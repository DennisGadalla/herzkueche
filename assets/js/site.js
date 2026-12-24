/* Sabines Herzküche – gemeinsames Verhalten der Design-Varianten.
   Alles hier ist Zugabe: Ohne JavaScript bleiben Inhalte, Bildlinks und das Formular benutzbar.
   Bewusst konservative Syntax, damit auch ältere Handys das Skript ausführen. */
(function () {
  "use strict";

  var doc = document;
  var REQUEST_TIMEOUT = 20000;
  var SWIPE_DISTANCE = 48;

  function $(selector, scope) { return (scope || doc).querySelector(selector); }
  function $$(selector, scope) { return Array.prototype.slice.call((scope || doc).querySelectorAll(selector)); }
  function on(node, type, handler, options) { if (node) node.addEventListener(type, handler, options || false); }

  function element(tag, className, label, text) {
    var node = doc.createElement(tag);
    node.className = className;
    if (label) node.setAttribute("aria-label", label);
    if (text) node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  }

  function initYear() {
    $$("[data-year]").forEach(function (node) { node.textContent = String(new Date().getFullYear()); });
  }

  /* Aufklappmenü (<details data-menu>): schließt nach Auswahl, Klick daneben und Escape. */
  function initMenu() {
    var menu = $("details[data-menu]");
    if (!menu) return;
    on(doc, "click", function (event) {
      if (menu.open && (!menu.contains(event.target) || event.target.closest("a"))) menu.open = false;
    });
    on(doc, "keydown", function (event) {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      $("summary", menu).focus();
    });
  }

  /* „… anfragen“ wählt das passende Anliegen vor; gesprungen wird über den normalen Anker. */
  function initTopics() {
    var select = $("[data-contact-form] select[name='anliegen']");
    if (!select) return;
    var field = select.closest("[data-topic-field]") || select;
    $$("[data-service-topic]").forEach(function (link) {
      on(link, "click", function () {
        select.value = link.getAttribute("data-service-topic");
        field.classList.remove("is-preset");
        void field.offsetWidth;
        field.classList.add("is-preset");
      });
    });
  }

  function localDate(date) {
    function pad(number) { return (number < 10 ? "0" : "") + number; }
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

  /* Anfrage ohne Seitenwechsel senden; schlägt das fehl, bleiben alle Eingaben erhalten. */
  function initContactForm() {
    var form = $("[data-contact-form]");
    if (!form) return;
    var date = $("input[type='date']", form);
    if (date) date.min = localDate(new Date());

    var success = $("[data-form-success]");
    var status = $("[data-form-status]", form);
    var button = $("button[type='submit']", form);
    if (!window.fetch || !window.FormData || !FormData.prototype.forEach || !success || !status || !button) return;

    var idleLabel = button.textContent;
    var sending = false;

    function setBusy(busy) {
      sending = busy;
      form.setAttribute("aria-busy", String(busy));
      button.setAttribute("aria-disabled", String(busy));
      button.textContent = busy ? button.getAttribute("data-busy-label") : idleLabel;
    }

    on(form, "submit", function (event) {
      event.preventDefault();
      if (sending) return;
      var data = {};
      var finished = false;
      new FormData(form).forEach(function (value, key) { data[key] = value; });
      data.subject = data.anliegen + " – Anfrage über Sabines Herzküche";
      status.hidden = true;
      setBusy(true);

      function finish(ok) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        setBusy(false);
        if (!ok) { status.hidden = false; return; }
        form.reset();
        form.hidden = true;
        success.hidden = false;
        success.focus();
        celebrate(success);
      }

      var timer = setTimeout(function () { finish(false); }, REQUEST_TIMEOUT);
      fetch(form.action, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(data)
      }).then(function (response) {
        return response.json().then(function (result) { finish(response.ok && result.success === true); });
      }).catch(function () { finish(false); });
    });

    on($("[data-form-again]", success), "click", function () {
      success.hidden = true;
      form.hidden = false;
      $("select", form).focus();
    });
  }

  /* Großansicht für a[data-lightbox="gruppe"]: Pfeile, Tastatur, Wischen, Zähler.
     Ohne <dialog>-Unterstützung öffnet der Link einfach das große Bild. */
  function initLightbox() {
    var links = $$("a[data-lightbox]");
    var dialog = element("dialog", "lightbox", "Bildansicht");
    if (!links.length || typeof dialog.showModal !== "function") return;

    var close = element("button", "lightbox__close", "Bildansicht schließen", "×");
    var caption = element("p", "lightbox__caption");
    var image = element("img", "lightbox__image");
    var previous = element("button", "lightbox__prev", "Vorheriges Bild", "‹");
    var next = element("button", "lightbox__next", "Nächstes Bild", "›");
    var group = [];
    var index = 0;
    var request = 0;
    var startX = 0;
    var startY = 0;

    [close, caption, image, previous, next].forEach(function (node) { dialog.appendChild(node); });
    doc.body.appendChild(dialog);

    function show(position) {
      index = (position + group.length) % group.length;
      var link = group[index];
      var thumb = $("img", link);
      var loader = new Image();
      var token = ++request;
      var parts = [];
      if (group.length > 1) parts.push((index + 1) + " / " + group.length);
      if (link.getAttribute("data-caption")) parts.push(link.getAttribute("data-caption"));
      caption.textContent = parts.join(" · ");
      image.alt = thumb ? thumb.alt : "";
      image.src = thumb ? (thumb.currentSrc || thumb.src) : link.href;
      dialog.classList.add("is-loading");
      loader.onload = loader.onerror = function () {
        if (token !== request) return;
        if (loader.naturalWidth) image.src = link.href;
        dialog.classList.remove("is-loading");
      };
      loader.src = link.href;
      if (group.length > 1) new Image().src = group[(index + 1) % group.length].href;
    }

    function step(direction) { if (group.length > 1) show(index + direction); }

    links.forEach(function (link) {
      on(link, "click", function (event) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
        event.preventDefault();
        var name = link.getAttribute("data-lightbox");
        group = links.filter(function (other) { return other.getAttribute("data-lightbox") === name; });
        previous.hidden = next.hidden = group.length < 2;
        show(group.indexOf(link));
        doc.documentElement.classList.add("has-lightbox");
        dialog.showModal();
      });
    });

    on(close, "click", function () { dialog.close(); });
    on(previous, "click", function () { step(-1); });
    on(next, "click", function () { step(1); });
    on(dialog, "click", function (event) { if (event.target === dialog) dialog.close(); });
    on(dialog, "keydown", function (event) {
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    });
    on(dialog, "touchstart", function (event) {
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    }, { passive: true });
    on(dialog, "touchend", function (event) {
      var x = event.changedTouches[0].clientX - startX;
      var y = event.changedTouches[0].clientY - startY;
      if (Math.abs(x) > SWIPE_DISTANCE && Math.abs(x) > Math.abs(y) * 1.5) step(x < 0 ? 1 : -1);
    }, { passive: true });
    on(dialog, "close", function () {
      doc.documentElement.classList.remove("has-lightbox");
      request += 1;
      if (group[index] && group[index].offsetParent) group[index].focus();
    });
  }

  /* Galerien zeigen zuerst zwölf Bilder (per CSS); der Knopf klappt den Rest auf. */
  function initGalleries() {
    $$("[data-gallery]").forEach(function (gallery) {
      var more = $("[data-gallery-more]", gallery);
      var hidden = $$(".thumbs li", gallery).filter(function (item) { return !item.offsetParent; });
      if (!more || !hidden.length) return;
      more.hidden = false;
      on(more, "click", function () {
        gallery.classList.add("is-open");
        more.hidden = true;
        $("a", hidden[0]).focus();
      });
    });
  }

  /* Anfrage-Knopf am unteren Rand: nur sichtbar, solange weder Einstieg noch Kontakt im Bild sind. */
  function initStickyCta() {
    var bar = $("[data-sticky-cta]");
    var zones = $$("[data-cta-zone]");
    if (!bar || !zones.length || !("IntersectionObserver" in window)) return;
    var inView = [];
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var at = inView.indexOf(entry.target);
        if (entry.isIntersecting && at < 0) inView.push(entry.target);
        if (!entry.isIntersecting && at >= 0) inView.splice(at, 1);
      });
      bar.classList.toggle("is-visible", inView.length === 0);
    });
    zones.forEach(function (zone) { observer.observe(zone); });
  }

  /* Vor/Zurück für waagerechte Bildleisten ([data-scroller] > [data-scroller-track]). */
  function initScrollers() {
    $$("[data-scroller]").forEach(function (scroller) {
      var track = $("[data-scroller-track]", scroller);
      $$("[data-scroller-step]", scroller).forEach(function (button) {
        button.hidden = false;
        on(button, "click", function () {
          var distance = track.clientWidth * 0.8 * Number(button.getAttribute("data-scroller-step"));
          if (track.scrollBy) track.scrollBy({ left: distance, behavior: "smooth" });
          else track.scrollLeft += distance;
        });
      });
    });
  }

  function calm() {
    return !window.matchMedia || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /* Einblenden beim Scrollen: Was einblendet, nennt jede Variante in <body data-motion="Selektoren">.
     Versteckt wird nur, was beim Laden unterhalb des Bildschirms liegt. Wer vorbeigescrollt ist, sieht alles. */
  function initMotion() {
    var selectors = doc.body.getAttribute("data-motion");
    if (!selectors || calm() || !window.IntersectionObserver) return;
    var fold = window.innerHeight;

    function settle(node) {
      node.classList.remove("will-reveal");
      node.style.animationDelay = "";
    }

    var observer = new IntersectionObserver(function (entries) {
      var step = 0;
      entries.forEach(function (entry) {
        var node = entry.target;
        if (!entry.isIntersecting) return;
        observer.unobserve(node);
        node.classList.add("is-inview");
        if (entry.boundingClientRect.bottom < 0) { settle(node); return; }
        node.style.animationDelay = Math.min(step, 6) * 70 + "ms";
        step += 1;
        on(node, "animationend", function (event) { if (event.target === node) settle(node); });
        setTimeout(function () { settle(node); }, 1800);
      });
    }, { rootMargin: "99999px 0px -10% 0px" });

    $$(selectors).forEach(function (node) {
      if (node.getBoundingClientRect().top < fold) { node.classList.add("is-inview"); return; }
      node.classList.add("will-reveal");
      observer.observe(node);
    });
    doc.documentElement.classList.add("has-motion");
  }

  /* Dankeschön nach dem Absenden: ein paar Herzen steigen auf und räumen sich selbst weg. */
  function celebrate(host) {
    if (calm()) return;
    var burst = element("span", "burst");
    burst.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 9; i += 1) {
      var piece = element("span", "burst__piece", "", "\u2665\uFE0E");
      piece.style.left = 6 + i * 11 + "%";
      piece.style.fontSize = 0.9 + (i * 7 % 5) * 0.16 + "rem";
      piece.style.animationDelay = (i * 5 % 4) * 110 + "ms";
      piece.style.setProperty("--drift", (i % 2 ? 14 : -14) + "px");
      burst.appendChild(piece);
    }
    host.appendChild(burst);
    setTimeout(function () { if (burst.parentNode) burst.parentNode.removeChild(burst); }, 2200);
  }

  [initYear, initMenu, initTopics, initContactForm, initLightbox, initGalleries, initStickyCta, initScrollers, initMotion]
    .forEach(function (init) {
      try { init(); } catch (error) { if (window.console) window.console.error(error); }
    });
})();

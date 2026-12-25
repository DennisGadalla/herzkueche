/* Browser-Audit der Website: jede Seite auf Handy, Tablet und Desktop, mit und ohne JavaScript.
   Aufruf:  node tests/site_audit.js                      (alles)
            ONLY=index/mobile node tests/site_audit.js    (eine Seite in einem Format)
            ONLY=extra node tests/site_audit.js           (nur die Sonderfälle am Ende)
   Das Formular wird nie wirklich abgeschickt – die Anfrage an Web3Forms wird abgefangen. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const axe = require("axe-core");
const { BASE, ROUTES, VIEWPORTS, none, open, scrollThrough, settled, covering } = require("./browser");

const OUT = path.join("artifacts", "site");
const ONLY = process.env.ONLY;
const GALLERY_TOTAL = 146;
const FORM_URL = "https://api.web3forms.com/submit";
const INQUIRY = { name: "Erika Beispiel", email: "erika@example.com", telefon: "0170 0000000", ort: "Recklinghausen", personenzahl: "8", message: "Testnachricht aus dem automatischen Audit." };

/* Einblenden beim Scrollen: Der sichtbare Einstieg wird nie versteckt, nach dem Scrollen ist alles da. */
async function checkMotion(page, label) {
  await page.waitForTimeout(500);
  const waiting = await page.evaluate(() => [...document.querySelectorAll(".will-reveal")]
    .filter((node) => node.offsetParent && getComputedStyle(node).opacity !== "1")
    .map((node) => {
      const box = node.getBoundingClientRect();
      return { name: `${node.tagName.toLowerCase()}.${node.className}`, inView: box.top < window.innerHeight && box.bottom > 0 };
    }));
  assert.ok(waiting.length >= 4, `${label}: kaum etwas zum Einblenden vorbereitet (${waiting.length})`);
  none(waiting.filter((item) => item.inView).map((item) => item.name), `${label}: sichtbarer Einstieg wird versteckt`);
}

async function checkLayout(page, label, problems) {
  await scrollThrough(page);
  const stuck = () => [...document.querySelectorAll(".will-reveal")].filter((node) => node.offsetParent).map((node) => `${node.tagName.toLowerCase()}.${node.className}`);
  await page.waitForFunction(() => ![...document.querySelectorAll(".will-reveal")].some((node) => node.offsetParent), null, { timeout: 4000 }).catch(() => {});
  none(await page.evaluate(stuck), `${label}: bleibt nach dem Scrollen unsichtbar`);
  const report = await page.evaluate(() => {
    const visible = (node) => {
      const box = node.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(node).visibility !== "hidden";
    };
    const describe = (node) => `${node.tagName.toLowerCase()}.${node.className || ""} „${(node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 30)}“`;
    const size = (node) => `${Math.round(node.getBoundingClientRect().width)}×${Math.round(node.getBoundingClientRect().height)}`;
    const controls = [...document.querySelectorAll("a, button, summary, select, textarea, input:not([type=hidden])")]
      .filter((node) => visible(node) && !node.closest(".botcheck, .skip-link"));
    const fields = [...document.querySelectorAll(".field input, .field select, .field textarea")].filter(visible);
    const tops = fields.map((node) => node.getBoundingClientRect().top);
    const images = [...document.images].filter((image) => image.offsetParent);
    const texts = [...document.querySelectorAll("h1, h2, h3, p, li, address, label, figcaption")].filter((node) => visible(node) && !node.closest(".botcheck"));
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cut: [...texts, ...controls].filter((node) => { // Abschnitte schneiden Überstehendes ab, dann wird die Seite selbst nicht breiter
        const box = node.getBoundingClientRect();
        return box.left < -1 || box.right > window.innerWidth + 1;
      }).map((node) => `${describe(node)} bis ${Math.round(node.getBoundingClientRect().right)}px`),
      broken: images.filter((image) => !image.naturalWidth).map((image) => image.getAttribute("src")),
      distorted: images.filter((image) => {
        const style = getComputedStyle(image);
        if (style.objectFit !== "fill") return false;
        const width = image.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const height = image.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        return Math.abs(width / height / (image.naturalWidth / image.naturalHeight) - 1) > 0.03;
      }).map((image) => `${image.getAttribute("src")} ${image.clientWidth}×${image.clientHeight}`),
      small: controls.filter((node) => {
        const box = node.getBoundingClientRect();
        if (getComputedStyle(node).display === "inline") return false; // Links im Fließtext (WCAG 2.5.8)
        return box.height < 43.5 || box.width < 43.5;
      }).map((node) => `${describe(node)} ${size(node)}`),
      tinyFields: fields.filter((node) => parseFloat(getComputedStyle(node).fontSize) < 16).map(describe),
      crooked: fields.filter((node, index) => tops.some((top) => Math.abs(top - tops[index]) > 1 && Math.abs(top - tops[index]) < 40)).map((node) => node.name),
      tinyText: [...document.querySelectorAll("p, li, a, span, small, label, figcaption")]
        .filter((node) => visible(node) && node.childElementCount === 0 && node.textContent.trim() && parseFloat(getComputedStyle(node).fontSize) < 12.5)
        .map(describe),
      shift: window.__shift,
    };
  });
  assert.ok(report.overflow <= 0, `${label}: Seite ist ${report.overflow}px breiter als der Bildschirm`);
  none(report.cut, `${label}: Inhalt ragt über den Bildschirmrand`);
  none(report.broken, `${label}: Bilder laden nicht`);
  none(report.distorted, `${label}: Bilder sind verzerrt`);
  none(report.small, `${label}: Bedienelemente kleiner als 44px`);
  none(report.tinyFields, `${label}: Formularschrift unter 16px (iOS zoomt)`);
  none(report.crooked, `${label}: Felder einer Zeile stehen nicht auf gleicher Höhe`);
  none(report.tinyText, `${label}: Schrift kleiner als 12.5px`);
  assert.ok(report.shift < 0.05, `${label}: Layout springt (CLS ${report.shift.toFixed(3)})`);
  none(problems, `${label}: Fehler in der Konsole oder beim Laden`);
}

async function checkAccessibility(page, label) {
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(() => window.axe.run(document, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    resultTypes: ["violations"],
  }));
  const serious = result.violations.filter((violation) => ["serious", "critical"].includes(violation.impact));
  none(serious.map((violation) => `${violation.id}: ${violation.help} → ${violation.nodes.slice(0, 4)
    .map((node) => `${node.target.join(" ")} (${node.any.map((check) => check.message).join(" ")})`.slice(0, 240)).join(" | ")}`), `${label}: schwere Barrieren`);
}

/* Mit der Tabulatortaste: zuerst „Zum Inhalt springen“, danach ist jede Station deutlich umrandet. */
async function checkKeyboard(page, label) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const stops = [];
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return {
        name: `${document.activeElement.tagName.toLowerCase()}.${document.activeElement.className} „${document.activeElement.textContent.trim().slice(0, 25)}“`,
        ringed: style.outlineStyle !== "none" && parseFloat(style.outlineWidth) >= 2 && !/rgba\(/.test(style.outlineColor),
      };
    }));
  }
  assert.match(stops[0].name, /skip-link/, `${label}: Tastatur beginnt nicht bei „Zum Inhalt springen“`);
  none(stops.filter((stop) => !stop.ringed).map((stop) => stop.name), `${label}: Tastaturfokus nicht sichtbar`);
}

async function fillInquiry(page) {
  for (const [name, value] of Object.entries(INQUIRY)) await page.fill(`[data-contact-form] [name="${name}"]`, value);
}

async function checkInquiry(page, label) {
  const requests = [];
  let reply = { status: 200, body: { success: true, message: "ok" } };
  let release = null;
  await page.route(FORM_URL, async (route) => {
    requests.push(route.request());
    await new Promise((resolve) => { release = resolve; });
    await route.fulfill({ status: reply.status, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  const form = page.locator("[data-contact-form]");
  const submit = form.locator("button[type=submit]");
  const success = page.locator("[data-form-success]");

  // Jeder „… anfragen“-Link wählt das Anliegen vor und führt zum Formular.
  for (const topic of ["Private Cooking", "Buffet", "Supperclub", "Kochkurs"]) {
    const service = page.locator(`[data-service-topic="${topic}"]`).first();
    await service.scrollIntoViewIfNeeded();
    await service.click();
    await settled(page);
    assert.equal(await form.locator("[name=anliegen]").inputValue(), topic, `${label}: Anliegen nicht vorgewählt`);
    const preset = await covering(page, "[data-contact-form] [name=anliegen]");
    assert.equal(preset, "", `${label}: vorgewähltes Anliegen nicht frei im Bild – ${preset}`);
  }

  // Leeres Formular und falsche E-Mail: der Browser hält die Anfrage zurück.
  await submit.click();
  await fillInquiry(page);
  await form.locator("[name=email]").fill("keine-adresse");
  await submit.click();
  await page.waitForTimeout(150);
  assert.equal(requests.length, 0, `${label}: unvollständiges Formular wurde gesendet`);

  // Fehlerfall: Eingaben bleiben stehen, der Hinweis nennt den direkten Weg.
  await fillInquiry(page);
  reply = { status: 500, body: { success: false } };
  await submit.click();
  await page.waitForFunction(() => document.querySelector("[data-contact-form]").getAttribute("aria-busy") === "true");
  assert.equal(await submit.getAttribute("aria-disabled"), "true", `${label}: Knopf während des Sendens nicht gesperrt`);
  assert.match(await submit.textContent(), /gesendet/, `${label}: kein Sende-Hinweis`);
  await submit.click({ force: true });
  release();
  await form.locator("[data-form-status]").waitFor({ state: "visible" });
  assert.equal(requests.length, 1, `${label}: Doppelklick sendet doppelt`);
  assert.equal(await form.locator("[name=name]").inputValue(), INQUIRY.name, `${label}: Eingaben nach Fehler verloren`);
  assert.equal(await form.locator('[data-form-status] a[href^="tel:"]').count(), 1, `${label}: Fehlerhinweis ohne Telefon`);
  assert.equal(await submit.getAttribute("aria-disabled"), "false", `${label}: Knopf bleibt gesperrt`);

  // Erfolgsfall: Bestätigung statt Formular, Inhalt vollständig übertragen.
  reply = { status: 200, body: { success: true, message: "ok" } };
  await settled(page); // die Klicks davor haben die Seite weich gescrollt – erst in Ruhe senden, wie ein Mensch es täte
  await submit.click();
  await page.waitForFunction(() => document.querySelector("[data-contact-form]").getAttribute("aria-busy") === "true");
  release();
  await success.waitFor({ state: "visible" });
  const sent = requests[1].postDataJSON();
  assert.equal(requests[1].headers()["content-type"], "application/json");
  assert.deepEqual({ ...sent, access_key: "x" }, {
    access_key: "x", subject: "Kochkurs – Anfrage über Sabines Herzküche", from_name: "Sabines Herzküche Website",
    anliegen: "Kochkurs", email: INQUIRY.email, name: INQUIRY.name, telefon: INQUIRY.telefon, datum: "",
    ort: INQUIRY.ort, personenzahl: INQUIRY.personenzahl, message: INQUIRY.message,
  }, `${label}: gesendete Daten`);
  assert.ok(sent.access_key.length > 20, `${label}: Schlüssel fehlt`);
  assert.ok(await form.isHidden(), `${label}: Formular bleibt nach Erfolg stehen`);
  assert.ok(await success.evaluate((node) => node === document.activeElement), `${label}: Bestätigung nicht fokussiert`);
  assert.ok(await success.locator(".burst__piece").count() >= 6, `${label}: keine Herzen nach dem Senden`);
  await page.waitForFunction(() => !document.querySelector(".burst"), null, { timeout: 5000 })
    .catch(() => assert.fail(`${label}: Herzen räumen sich nicht weg`));
  await settled(page);
  const thanks = await covering(page, "[data-form-success]");
  assert.equal(thanks, "", `${label}: Bestätigung nicht frei im Bild – ${thanks}`);
  await success.locator("[data-form-again]").click();
  assert.ok(await form.isVisible(), `${label}: Formular kommt nicht zurück`);
  assert.equal(await form.locator("[name=name]").inputValue(), "", `${label}: Formular nicht geleert`);
  await page.unroute(FORM_URL);
}

async function checkLightbox(page, label, selector, total) {
  const link = page.locator(selector).first();
  const large = await link.getAttribute("href");
  const loaded = [];
  page.on("request", (request) => loaded.push(request.url()));
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  assert.equal(loaded.filter((url) => url.endsWith(large)).length, 0, `${label}: großes Bild lädt schon vor dem Antippen`);
  await page.keyboard.press("Enter");
  const dialog = page.locator("dialog.lightbox");
  await dialog.waitFor({ state: "visible" });
  await page.waitForFunction((file) => document.querySelector(".lightbox__image").src.endsWith(file), large);
  const caption = () => page.locator(".lightbox__caption").textContent();
  if (total > 1) {
    assert.match(await caption(), new RegExp(`^1 / ${total}`), `${label}: Zähler`);
    await page.keyboard.press("ArrowRight");
    assert.match(await caption(), new RegExp(`^2 / ${total}`), `${label}: Pfeiltaste`);
    await page.locator(".lightbox__prev").click();
    await page.locator(".lightbox__prev").click();
    assert.match(await caption(), new RegExp(`^${total} / ${total}`), `${label}: Rundlauf`);
    await dialog.evaluate((node) => {
      const touch = (x) => [new Touch({ identifier: 1, target: node, clientX: x, clientY: 300 })];
      node.dispatchEvent(new TouchEvent("touchstart", { touches: touch(300), changedTouches: touch(300), bubbles: true }));
      node.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: touch(120), bubbles: true }));
    }).catch(() => page.keyboard.press("ArrowRight"));
    assert.match(await caption(), new RegExp(`^1 / ${total}`), `${label}: Wischen`);
  } else {
    assert.ok(await page.locator(".lightbox__next").isHidden(), `${label}: Pfeile bei Einzelbild`);
  }
  const viewport = page.viewportSize();
  const image = await page.locator(".lightbox__image").boundingBox();
  const stage = await dialog.boundingBox();
  assert.ok(image.x >= 0 && image.y >= 0 && image.x + image.width <= viewport.width + 1 && image.y + image.height <= viewport.height + 1, `${label}: Bild ragt aus dem Bildschirm`);
  assert.ok(stage.width >= viewport.width - 1 && stage.height >= viewport.height - 1, `${label}: Großansicht füllt den Bildschirm nicht`);
  none(await dialog.locator("button:visible").evaluateAll((buttons) => buttons
    .filter((button) => button.offsetWidth < 44 || button.offsetHeight < 44).map((button) => button.className)), `${label}: Knöpfe kleiner als 44px`);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => !document.documentElement.classList.contains("has-lightbox"), null, { timeout: 2000 })
    .catch(() => assert.fail(`${label}: Seite bleibt gesperrt`));
  assert.ok(await page.evaluate(() => document.activeElement.matches("a[data-lightbox]")), `${label}: Fokus kehrt nicht zurück`);
}

async function checkGallery(page, label) {
  const galleries = page.locator("[data-gallery]");
  let total = 0;
  for (let index = 0; index < await galleries.count(); index += 1) {
    const gallery = galleries.nth(index);
    const count = await gallery.locator(".thumbs li").count();
    total += count;
    const shown = () => gallery.locator(".thumbs li").evaluateAll((items) => items.filter((item) => item.offsetParent).length);
    assert.equal(await shown(), 12, `${label}: Galerie ${index + 1} zeigt anfangs nicht 12 Bilder`);
    const more = gallery.locator("[data-gallery-more]");
    assert.match(await more.textContent(), new RegExp(`Alle ${count} Bilder`), `${label}: Knopf nennt Anzahl nicht`);
    if (index === 0) await checkLightbox(page, `${label}/lightbox`, `#${await gallery.getAttribute("id")} a[data-lightbox]`, count);
    await more.click();
    assert.equal(await shown(), count, `${label}: Galerie ${index + 1} klappt nicht auf`);
    assert.ok(await more.isHidden(), `${label}: Knopf bleibt stehen`);
    assert.ok(await gallery.locator(".thumbs li").nth(12).locator("a").evaluate((node) => node === document.activeElement), `${label}: Fokus nicht beim ersten neuen Bild`);
  }
  assert.equal(total, GALLERY_TOTAL, `${label}: Bildanzahl`);
}

/* Kopfbereich: Logo hängt anfangs groß über den Rand, ohne Inhalt zu verdecken, und wird beim Scrollen klein. „Anfragen“ ist immer da. */
async function checkHeader(page, label) {
  const scrollTo = async (top) => { await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top); await page.waitForTimeout(450); };
  const measure = () => page.evaluate(() => {
    const badge = document.querySelector(".brand__badge").getBoundingClientRect();
    const hits = (node) => {
      const box = node.getBoundingClientRect();
      return box.width && box.left < badge.right + 8 && box.right > badge.left - 8 && box.top < badge.bottom + 8 && box.bottom > badge.top - 8; // 8px Luft
    };
    return {
      width: badge.width,
      hidden: [...document.querySelectorAll("main .note, main .label, main h1, main p, main a")].filter(hits).map((node) => node.textContent.trim().slice(0, 30)),
      logo: document.querySelector(".brand img").getBoundingClientRect().bottom - document.querySelector(".site-header").getBoundingClientRect().bottom,
      ask: document.querySelector(".site-header .btn").getBoundingClientRect().height,
    };
  });
  await scrollTo(0);
  const top = await measure();
  assert.ok(top.width >= 95, `${label}: Logo hängt nicht groß im Kopfbereich (${top.width}px)`);
  none(top.hidden, `${label}: Logo verdeckt oder berührt Inhalt`);
  assert.ok(top.ask >= 44, `${label}: Anfragen-Knopf fehlt im Kopfbereich`);
  await scrollTo(400);
  assert.ok((await measure()).logo <= 0, `${label}: Logo ragt beim Scrollen in den Text`);
  await scrollTo(0);
}

async function checkMenu(page, label) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const menu = page.locator("details[data-menu]");
  await menu.locator("summary").click();
  assert.ok(await menu.evaluate((node) => node.open), `${label}: Menü öffnet nicht`);
  await menu.locator("a").first().click();
  assert.equal(await menu.evaluate((node) => node.open), false, `${label}: Menü bleibt offen`);
  await settled(page);
  assert.equal(await covering(page, "#about .label"), "", `${label}: Menü führt nicht zum Abschnitt`);
}

/* Das Logo muss samt Schriftzug in seinem runden Schild liegen: gemessen an den sichtbaren Bildpunkten. */
async function checkLogoBadge(page, label, selector) {
  const air = await page.locator(selector).evaluate(async (badge) => {
    const image = badge.querySelector("img");
    image.loading = "eager";
    await image.decode();
    const canvas = document.createElement("canvas");
    const { naturalWidth: width, naturalHeight: height } = image;
    Object.assign(canvas, { width, height });
    const pen = canvas.getContext("2d");
    pen.drawImage(image, 0, 0);
    const { data } = pen.getImageData(0, 0, width, height);
    const centerX = badge.offsetWidth / 2 - (image.offsetLeft - badge.offsetLeft * (image.offsetParent !== badge));
    const centerY = badge.offsetHeight / 2 - (image.offsetTop - badge.offsetTop * (image.offsetParent !== badge));
    const scale = image.offsetWidth / width;
    let reach = 0;
    for (let i = 0; i < width * height; i += 1) {
      if (data[i * 4 + 3] > 60) reach = Math.max(reach, Math.hypot((i % width) * scale - centerX, Math.floor(i / width) * scale - centerY));
    }
    return Math.min(badge.offsetWidth, badge.offsetHeight) / 2 - reach;
  });
  assert.ok(air >= 5, `${label}: Logo in ${selector} ragt an den Rand seines Schilds (Abstand ${air.toFixed(1)}px)`);
}

/* Der Pfeil bei „Das bin ich!“ endet auf jedem Bildschirm direkt neben Sabines Kopf (Anteile des Fotos). */
async function checkHelloArrow(page, label) {
  const tip = await page.evaluate(() => {
    const line = document.querySelector("[data-hello-arrow]");
    const photo = document.querySelector(".polaroid--hero img").getBoundingClientRect();
    const end = line.getPointAtLength(line.getTotalLength()).matrixTransform(line.getScreenCTM());
    return { x: (end.x - photo.left) / photo.width, y: (end.y - photo.top) / photo.height };
  });
  assert.ok(tip.x > 0.26 && tip.x < 0.4 && tip.y > 0.1 && tip.y < 0.27, `${label}: Pfeil zeigt nicht auf Sabine ${JSON.stringify(tip)}`);
}

async function checkQuietPage(page, label) {
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.waitForTimeout(400);
  const gaps = await page.locator(".legal__back").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top - node.previousElementSibling.getBoundingClientRect().bottom));
  none(gaps.filter((gap) => gap < 32), `${label}: Knopf klebt am Text`);
}

async function checkPage(browser, name, viewport) {
  const label = `${name}/${viewport}`;
  const thorough = ["desktop", "mobile", "small"].includes(viewport);
  const { context, page, problems } = await open(browser, ROUTES[name], viewport);
  if (thorough && (name === "index" || name === "galerie")) await checkMotion(page, label);
  await checkLayout(page, label, problems);
  if (viewport === "desktop" || viewport === "mobile") {
    await page.screenshot({ path: path.join(OUT, `${name}-${viewport}.png`), fullPage: true });
    await checkAccessibility(page, label);
  }
  await checkHeader(page, label);
  await checkLogoBadge(page, label, ".brand__badge");
  await checkLogoBadge(page, label, ".site-footer__logo");
  if (name === "index") await checkHelloArrow(page, label);
  if (viewport === "desktop") await checkKeyboard(page, label);
  if (thorough && name === "index") {
    if (viewport !== "desktop") {
        await checkMenu(page, label);
    }
    await checkLightbox(page, `${label}/kostproben`, 'a[data-lightbox="kostproben"]', 6);
    await checkInquiry(page, label);
  }
  if (thorough && name === "galerie") {
    await checkGallery(page, label);
  }
  if (!["index", "galerie"].includes(name)) await checkQuietPage(page, label);
  none(problems.filter((problem) => !/web3forms|status of 500/.test(problem)), `${label}: Fehler nach der Bedienung`);
  await context.close();
}

/* Ohne JavaScript: alles sichtbar, nichts wartet auf ein Skript, das Formular schickt der Browser selbst ab. */
async function checkWithoutScript(browser, name) {
  const label = `${name}/ohne-js`;
  const { context, page } = await open(browser, ROUTES[name], "mobile", { javaScriptEnabled: false });
  await page.waitForTimeout(1800); // reine CSS-Einstiege dürfen ausspielen – danach muss alles sichtbar sein
  const report = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    thumbs: [...document.querySelectorAll(".thumbs li")].filter((item) => item.offsetParent).length,
    dead: [...document.querySelectorAll("[data-gallery-more], [data-form-again]")].filter((node) => node.offsetParent).length,
    hidden: [...document.querySelectorAll("main h1, main h2, main h3, main p, main li, main figure, main img, main a")].filter((node) => {
      const style = getComputedStyle(node);
      return !node.closest("[hidden]") && (style.opacity === "0" || style.visibility === "hidden");
    }).length,
  }));
  assert.ok(report.overflow <= 0, `${label}: zu breit`);
  assert.equal(report.dead + report.hidden, 0, `${label}: Elemente, die ohne Skript nichts tun oder unsichtbar bleiben ${JSON.stringify(report)}`);
  if (name === "galerie") assert.equal(report.thumbs, GALLERY_TOTAL, `${label}: nicht alle Bilder sichtbar`);
  if (name === "index") {
    await page.route(FORM_URL, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>abgefangen</title>" }));
    await fillInquiry(page);
    await page.selectOption("[name=anliegen]", "Buffet");
    const submit = page.locator("[data-contact-form] button[type=submit]"); // per Taste: Playwrights Klick wartet auf ein Skript, das hier nie läuft
    const [request] = await Promise.all([page.waitForRequest(FORM_URL), submit.press("Enter")]);
    const sent = Object.fromEntries(new URLSearchParams(request.postData()));
    assert.equal(request.method(), "POST", label);
    assert.ok(sent.access_key.length > 20 && sent.subject && sent.from_name, `${label}: Pflichtangaben für Web3Forms fehlen`);
    assert.deepEqual({ ...INQUIRY, anliegen: "Buffet" }, Object.fromEntries([...Object.keys(INQUIRY), "anliegen"].map((key) => [key, sent[key]])), `${label}: gesendete Daten`);
  }
  await context.close();
}

/* Früher hatte jede Galerie eine eigene Adresse; geteilte Links sollen weiter zum richtigen Album führen. */
async function checkOldGalleryLinks(browser) {
  for (const [query, target] of [["?g=Dining&t=Dining", "dining"], ["?g=Herzkueche", "herzkueche"], ["?g=Buffets&t=Alt", "buffets"]]) {
    const { context, page, problems } = await open(browser, `/galerie.html${query}`, "mobile");
    await settled(page);
    assert.equal(new URL(page.url()).search + new URL(page.url()).hash, `#${target}`, `${query}: Adresse`);
    assert.equal(await covering(page, `#${target}-title`), "", `${query}: Album nicht im Bild`);
    none(problems, query);
    await context.close();
  }
  const { context, page, problems } = await open(browser, "/galerie.html?g=GibtEsNicht", "mobile");
  assert.equal(await page.evaluate(() => window.scrollY), 0, "unbekanntes Album: Seite springt");
  none(problems, "unbekanntes Album");
  await context.close();
}

/* GitHub Pages zeigt 404.html unter jeder unbekannten Adresse – auch in Ordnern, die es nicht mehr gibt. */
async function checkLostVisitor(browser) {
  const lost = "/variante-3/index.html";
  const { context, page, problems } = await open(browser, lost, "mobile", {}, (tab) => tab.route(`**${lost}`, (route) => route.fulfill({
    status: 404, contentType: "text/html; charset=utf-8", body: fs.readFileSync(path.join(__dirname, "..", "404.html")),
  })));
  await scrollThrough(page);
  none(problems.filter((problem) => !problem.includes(lost) && !/status of 404/.test(problem)), "404-Seite im Unterordner: es fehlen Dateien");
  assert.equal(problems.length, 2, `404-Seite im Unterordner: nur die Seite selbst darf fehlen\n${problems.join("\n")}`);
  assert.ok(await page.evaluate(() => document.fonts.check('700 20px "Caveat"')), "404-Seite im Unterordner: Handschrift fehlt");
  await page.locator("main .btn--primary").click();
  await page.waitForURL(`${BASE}/`);
  await context.close();
}

/* Langsame Verbindung: Kommen die Schriften spät, darf der Text beim Wechsel nicht springen. */
async function checkSlowFonts(browser) {
  for (const [name, viewport] of [["index", "wide"], ["index", "mobile"], ["galerie", "wide"], ["galerie", "mobile"]]) {
    const { context, page } = await open(browser, ROUTES[name], viewport, {}, (tab) => tab.route("**/*.woff2", async (route) => {
      await new Promise((done) => setTimeout(done, 900));
      await route.continue();
    }));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    const shift = await page.evaluate(() => window.__shift);
    assert.ok(shift < 0.03, `${name}/${viewport}: Layout springt, wenn die Schriften spät laden (CLS ${shift.toFixed(3)})`);
    await context.close();
  }
}

/* Bewegung endet von selbst, und wer weniger Bewegung wünscht, bekommt keine. */
async function checkCalm(browser) {
  const running = () => document.getAnimations().filter((animation) => animation.playState === "running" && animation.effect && animation.effect.target)
    .map((animation) => `${animation.animationName || "Übergang"} an .${animation.effect.target.getAttribute("class") || animation.effect.target.tagName}`);
  const loops = await open(browser, "/", "desktop");
  await loops.page.waitForTimeout(6500);
  none(await loops.page.evaluate(running), "Bewegung läuft länger als fünf Sekunden");
  await loops.context.close();
  const calm = await open(browser, "/", "desktop", { reducedMotion: "reduce" });
  await calm.page.waitForTimeout(400);
  none(await calm.page.evaluate(running), "Animationen laufen trotz „Bewegung reduzieren“");
  assert.equal(await calm.page.locator(".will-reveal").count(), 0, "versteckt Inhalte trotz „Bewegung reduzieren“");
  await calm.context.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  let states = 0;
  try {
    for (const viewport of Object.keys(VIEWPORTS)) {
      for (const name of Object.keys(ROUTES)) {
        if (ONLY && ONLY !== `${name}/${viewport}`) continue;
        await checkPage(browser, name, viewport);
        states += 1;
      }
    }
    if (!ONLY || ONLY === "extra") {
      await checkWithoutScript(browser, "index");
      await checkWithoutScript(browser, "galerie");
      await checkOldGalleryLinks(browser);
      await checkLostVisitor(browser);
      await checkSlowFonts(browser);
      await checkCalm(browser);
      states += 6;
    }
    assert.ok(states, `ONLY=${ONLY} passt auf nichts`);
  } finally {
    await browser.close();
  }
  console.log(`Site audit PASS: ${states} Zustände geprüft`);
})().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

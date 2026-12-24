/* Browser-Audit für die Design-Varianten: jede Variante muss dieselbe Messlatte nehmen.
   Aufruf:  node tests/variants_audit.js            (alle Varianten)
            VARIANT=variante-2 node tests/variants_audit.js
   Das Formular wird nie wirklich abgeschickt – die Anfrage an Web3Forms wird abgefangen. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const axe = require("axe-core");

const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const OUT = path.join("artifacts", "variants");
const SRC = path.join(__dirname, "..", "tools", "variants-src");
const VARIANTS = fs.readdirSync(SRC).filter((name) => /^variante-\d+$/.test(name))
  .filter((name) => !process.env.VARIANT || name === process.env.VARIANT).sort();
const PAGES = ["index", "galerie", "impressum", "datenschutz"];
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1100 },
  mobile: { width: 390, height: 844 },
  small: { width: 320, height: 568 },
};
const GALLERY_TOTAL = 146;
const FORM_URL = "https://api.web3forms.com/submit";
const INQUIRY = { name: "Erika Beispiel", email: "erika@example.com", telefon: "0170 0000000", ort: "Recklinghausen", personenzahl: "8", message: "Testnachricht aus dem automatischen Audit." };

fs.mkdirSync(OUT, { recursive: true });

function none(list, message) {
  assert.equal(list.length, 0, `${message}:\n  ${list.join("\n  ")}`);
}

async function open(browser, variant, name, viewport, options = {}) {
  const context = await browser.newContext({ viewport: VIEWPORTS[viewport], hasTouch: viewport !== "desktop", ...options });
  const page = await context.newPage();
  const problems = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.on("response", (response) => { if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`); });
  await page.addInitScript(() => {
    window.__shift = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shift += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
    } catch (error) { /* ohne Layout-Shift-API keine Messung */ }
  });
  const response = await page.goto(`${BASE}/${variant}/${name}.html`, { waitUntil: "load" });
  assert.ok(response && response.ok(), `${variant}/${name}: Seite lädt nicht`);
  return { context, page, problems };
}

/* Scrollt die ganze Seite ab, damit nachgeladene Bilder geprüft werden können. */
async function scrollThrough(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 500) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(40);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForFunction(() => [...document.images].every((image) => image.complete || !image.offsetParent), null, { timeout: 15000 });
}

/* Läuft im Browser: Animationen, die noch laufen und in keinem anhaltbaren Laufband stecken. */
function endlessMotion() {
  return document.getAnimations()
    .filter((animation) => animation.playState === "running" && animation.effect && animation.effect.target)
    .filter((animation) => !(animation.effect.target.closest(".ticker") && document.querySelector(".ticker details, .ticker button")))
    .map((animation) => `${animation.animationName || "Übergang"} an .${animation.effect.target.getAttribute("class") || animation.effect.target.tagName}`);
}

/* Einblenden beim Scrollen: Der sichtbare Einstieg wird nie versteckt, nach dem Scrollen ist alles da. */
async function checkMotion(page, label) {
  await page.waitForTimeout(500);
  const hidden = () => page.evaluate(() => [...document.querySelectorAll(".will-reveal")]
    .filter((node) => node.offsetParent && getComputedStyle(node).opacity !== "1")
    .map((node) => {
      const box = node.getBoundingClientRect();
      return { name: `${node.tagName.toLowerCase()}.${node.className}`, inView: box.top < window.innerHeight && box.bottom > 0 };
    }));
  const waiting = await hidden();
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
      const style = getComputedStyle(node);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden";
    };
    const describe = (node) => `${node.tagName.toLowerCase()}.${node.className || ""} „${(node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 30)}“`;
    const controls = [...document.querySelectorAll("a, button, summary, select, textarea, input:not([type=hidden])")]
      .filter((node) => visible(node) && !node.closest(".botcheck, .skip-link"));
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      broken: [...document.images].filter((image) => image.offsetParent && !image.naturalWidth).map((image) => image.getAttribute("src")),
      small: controls.filter((node) => {
        const box = node.getBoundingClientRect();
        if (getComputedStyle(node).display === "inline") return false; // Links im Fließtext (WCAG 2.5.8)
        return box.height < 43.5 || box.width < 43.5;
      }).map((node) => `${describe(node)} ${Math.round(node.getBoundingClientRect().width)}×${Math.round(node.getBoundingClientRect().height)}`),
      tinyFields: [...document.querySelectorAll(".field input, .field select, .field textarea")]
        .filter((node) => parseFloat(getComputedStyle(node).fontSize) < 16).map(describe),
      tinyText: [...document.querySelectorAll("p, li, a, span, small, label, figcaption")]
        .filter((node) => visible(node) && node.childElementCount === 0 && node.textContent.trim() && parseFloat(getComputedStyle(node).fontSize) < 12.5 && !node.closest(".preview-bar"))
        .map(describe),
      shift: window.__shift,
    };
  });
  assert.ok(report.overflow <= 0, `${label}: Seite ist ${report.overflow}px breiter als der Bildschirm`);
  none(report.broken, `${label}: Bilder laden nicht`);
  none(report.small, `${label}: Bedienelemente kleiner als 44px`);
  none(report.tinyFields, `${label}: Formularschrift unter 16px (iOS zoomt)`);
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

/* Wartet, bis ein (weiches) Scrollen zur Ruhe gekommen ist. */
async function settled(page) {
  await page.evaluate(() => new Promise((resolve) => {
    let last = window.scrollY;
    let calm = 0;
    const timer = setInterval(() => {
      calm = window.scrollY === last ? calm + 1 : 0;
      last = window.scrollY;
      if (calm >= 3) { clearInterval(timer); resolve(); }
    }, 80);
  }));
}

/* Liegt das Element sichtbar im Bild – also auch nicht unter einer festen Kopfzeile? */
/* Leerer Text = frei sichtbar; sonst steht da, was darüber liegt oder wo das Element gelandet ist. */
async function covering(page, selector) {
  return page.evaluate((target) => {
    const node = document.querySelector(target);
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 20));
    if (hit && (node === hit || node.contains(hit))) return "";
    return hit ? `verdeckt von <${hit.tagName.toLowerCase()} class="${hit.getAttribute("class") || ""}">` : `außerhalb des Bildschirms (oben ${Math.round(box.top)} von ${innerHeight})`;
  }, selector);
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

  // Ein „… anfragen“-Link wählt das Anliegen vor und führt zum Formular.
  const service = page.locator('[data-service-topic="Kochkurs"]').first();
  await service.scrollIntoViewIfNeeded();
  await service.click();
  await settled(page);
  assert.equal(await form.locator("[name=anliegen]").inputValue(), "Kochkurs", `${label}: Anliegen nicht vorgewählt`);
  const preset = await covering(page, "[data-contact-form] [name=anliegen]");
  assert.equal(preset, "", `${label}: vorgewähltes Anliegen nicht frei im Bild – ${preset}`);

  // Leeres Formular: der Browser hält die Anfrage zurück.
  await submit.click();
  await page.waitForTimeout(150);
  assert.equal(requests.length, 0, `${label}: leeres Formular wurde gesendet`);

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
  assert.ok(await success.locator(".burst__piece").count() >= 6, `${label}: kein kleines Feuerwerk nach dem Senden`);
  await page.waitForFunction(() => !document.querySelector(".burst"), null, { timeout: 5000 })
    .catch(() => assert.fail(`${label}: Feuerwerk räumt sich nicht weg`));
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
  await link.scrollIntoViewIfNeeded();
  await link.click();
  const dialog = page.locator("dialog.lightbox");
  await dialog.waitFor({ state: "visible" });
  const large = await link.getAttribute("href");
  await page.waitForFunction((file) => document.querySelector(".lightbox__image").src.endsWith(file.replace(/^\.\.\//, "")), large);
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
  const box = await page.locator(".lightbox__image").boundingBox();
  const viewport = page.viewportSize();
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${label}: Bild ragt aus dem Bildschirm`);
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

async function checkMobileChrome(page, label) {
  const bar = page.locator("[data-sticky-cta]");
  const shown = () => bar.evaluate((node) => getComputedStyle(node).visibility === "visible" && node.classList.contains("is-visible"));
  if (await bar.count()) {
    assert.equal(await shown(), false, `${label}: Anfrage-Leiste überdeckt den Einstieg`);
    await page.evaluate(() => document.querySelector("#angebot").scrollIntoView());
    await page.waitForFunction(() => document.querySelector("[data-sticky-cta]").classList.contains("is-visible"));
    await page.evaluate(() => document.querySelector("#kontakt").scrollIntoView());
    await page.waitForFunction(() => !document.querySelector("[data-sticky-cta]").classList.contains("is-visible"));
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  const menu = page.locator("details[data-menu]");
  if (await menu.count() && await menu.locator("summary").isVisible()) {
    await menu.locator("summary").click();
    assert.ok(await menu.evaluate((node) => node.open), `${label}: Menü öffnet nicht`);
    await menu.locator("a").first().click();
    assert.equal(await menu.evaluate((node) => node.open), false, `${label}: Menü bleibt offen`);
  }
}

// Bildleisten zum Blättern: Sind Vor/Zurück-Knöpfe zu sehen, müssen sie die Leiste auch bewegen.
async function checkScrollers(page, label) {
  const scrollers = page.locator("[data-scroller]");
  for (let index = 0; index < await scrollers.count(); index += 1) {
    const track = await scrollers.nth(index).locator("[data-scroller-track]").elementHandle();
    assert.ok(await track.evaluate((node) => node.scrollWidth > node.clientWidth + 40), `${label}: Bildleiste ${index + 1} hat nichts zu blättern`);
    const forward = scrollers.nth(index).locator('[data-scroller-step="1"]');
    const back = scrollers.nth(index).locator('[data-scroller-step="-1"]');
    if (!(await forward.isVisible())) continue; // am Handy darf eine Variante allein aufs Wischen setzen
    await forward.click();
    await page.waitForFunction((node) => node.scrollLeft > 40, track, { timeout: 5000 })
      .catch(() => assert.fail(`${label}: „Weiter“ bewegt Bildleiste ${index + 1} nicht`));
    await page.waitForTimeout(700);
    const reached = await track.evaluate((node) => node.scrollLeft);
    await back.click();
    await page.waitForFunction(([node, from]) => node.scrollLeft < from - 40, [track, reached], { timeout: 5000 })
      .catch(() => assert.fail(`${label}: „Zurück“ bewegt Bildleiste ${index + 1} nicht`));
  }
}

async function shot(page, variant, name, viewport) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(OUT, `${variant}-${name}-${viewport}.png`), fullPage: true });
}

(async () => {
  assert.ok(VARIANTS.length, "Keine Variante gefunden");
  const browser = await chromium.launch({ headless: true });
  let states = 0;
  try {
    for (const variant of VARIANTS) {
      for (const viewport of Object.keys(VIEWPORTS)) {
        for (const name of PAGES) {
          if (process.env.ONLY && process.env.ONLY !== `${name}/${viewport}`) continue;
          const label = `${variant}/${name}/${viewport}`;
          const { context, page, problems } = await open(browser, variant, name, viewport);
          if ((name === "index" || name === "galerie") && viewport !== "tablet") await checkMotion(page, label);
          await checkLayout(page, label, problems);
          if (viewport === "desktop" || viewport === "mobile") {
            await shot(page, variant, name, viewport);
            await checkAccessibility(page, label);
          }
          if (name === "index" && viewport !== "tablet") {
            if (viewport !== "desktop") await checkMobileChrome(page, label);
            await checkScrollers(page, label);
            await checkLightbox(page, `${label}/zeitung`, 'a[data-lightbox="zeitung"]', 1);
            await checkInquiry(page, label);
          }
          if (name === "galerie" && viewport !== "tablet") await checkGallery(page, label);
          if (name === "impressum" || name === "datenschutz") {
            await page.evaluate(() => window.scrollTo(0, 300));
            await page.waitForTimeout(400);
            const pushy = await page.locator("[data-sticky-cta]").evaluateAll((nodes) => nodes.filter((node) => node.offsetParent || getComputedStyle(node).position === "fixed" && getComputedStyle(node).display !== "none").length);
            assert.equal(pushy, 0, `${label}: Anfrage-Leiste liegt über dem Rechtstext`);
          }
          none(problems.filter((problem) => !/web3forms|status of 500/.test(problem)), `${label}: Fehler nach der Bedienung`);
          await context.close();
          states += 1;
        }
      }

      // Ohne JavaScript: alles sichtbar, nichts wartet auf ein Skript.
      for (const name of ["index", "galerie"]) {
        const { context, page } = await open(browser, variant, name, "mobile", { javaScriptEnabled: false });
        await page.waitForTimeout(1800); // reine CSS-Einstiege (ohne Skript) dürfen ausspielen – danach muss alles sichtbar sein
        const report = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          thumbs: [...document.querySelectorAll(".thumbs li")].filter((item) => item.offsetParent).length,
          deadButtons: [...document.querySelectorAll("[data-gallery-more], [data-scroller-step], [data-form-again]")].filter((node) => node.offsetParent).length,
          sticky: [...document.querySelectorAll("[data-sticky-cta]")].filter((node) => node.offsetParent).length,
          form: document.querySelectorAll("form[data-contact-form][action^='https://api.web3forms.com']").length,
          hiddenText: [...document.querySelectorAll("main h1, main h2, main h3, main p, main li, main figure, main img, main a")].filter((node) => {
            const style = getComputedStyle(node);
            return !node.closest("[hidden]") && (style.opacity === "0" || style.visibility === "hidden");
          }).length,
        }));
        const label = `${variant}/${name}/ohne-js`;
        assert.ok(report.overflow <= 0, `${label}: zu breit`);
        assert.equal(report.deadButtons + report.sticky + report.hiddenText, 0, `${label}: Elemente, die ohne Skript nichts tun oder unsichtbar bleiben ${JSON.stringify(report)}`);
        if (name === "galerie") assert.equal(report.thumbs, GALLERY_TOTAL, `${label}: nicht alle Bilder sichtbar`);
        if (name === "index") assert.equal(report.form, 1, `${label}: Formular fehlt`);
        await context.close();
        states += 1;
      }

      // Dauerschleifen gibt es nur dort, wo man sie anhalten kann (Laufbänder mit Pause-Knopf).
      const loops = await open(browser, variant, "index", "desktop");
      await loops.page.waitForTimeout(6500);
      none(await loops.page.evaluate(endlessMotion), `${variant}: Bewegung läuft länger als fünf Sekunden und lässt sich nicht anhalten`);
      await loops.context.close();

      // Wer Bewegung reduziert haben möchte, bekommt keine laufenden Animationen.
      const calm = await open(browser, variant, "index", "desktop", { reducedMotion: "reduce" });
      await calm.page.waitForTimeout(400);
      const running = await calm.page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").length);
      assert.equal(running, 0, `${variant}: Animationen laufen trotz „Bewegung reduzieren“`);
      assert.equal(await calm.page.locator(".will-reveal").count(), 0, `${variant}: versteckt Inhalte trotz „Bewegung reduzieren“`);
      await calm.context.close();
      states += 1;
    }
  } finally {
    await browser.close();
  }
  console.log(`Variants audit PASS: ${VARIANTS.join(", ")} – ${states} Zustände geprüft`);
})().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});

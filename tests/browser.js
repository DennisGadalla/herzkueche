/* Gemeinsame Browser-Helfer für site_audit.js: Seiten öffnen, abscrollen, zur Ruhe kommen lassen. */
const assert = require("assert");

const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const ROUTES = { index: "/", galerie: "/galerie.html", impressum: "/impressum.html", datenschutz: "/datenschutz.html", 404: "/404.html" };
const VIEWPORTS = {
  wide: { width: 1920, height: 1080 },
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1100 },
  landscape: { width: 844, height: 390 },
  mobile: { width: 390, height: 844 },
  small: { width: 320, height: 568 },
};

function none(list, message) {
  assert.equal(list.length, 0, `${message}:\n  ${list.join("\n  ")}`);
}

/* Neue Seite samt Mitschrift aller Fehler; prepare(page) läuft vor dem Laden (z. B. um Anfragen abzufangen). */
async function open(browser, route, viewport, options = {}, prepare = null) {
  const touch = viewport !== "desktop" && viewport !== "wide";
  const context = await browser.newContext({ viewport: VIEWPORTS[viewport], hasTouch: touch, ...options });
  const page = await context.newPage();
  const problems = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(`console: ${message.text()}`); });
  page.on("pageerror", (error) => problems.push(`error: ${error.message}`));
  page.on("response", (response) => { if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`); });
  page.on("requestfailed", (request) => {
    if (request.failure().errorText !== "net::ERR_ABORTED") problems.push(`${request.failure().errorText} ${request.url()}`);
  });
  await page.addInitScript(() => {
    window.__shift = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__shift += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
    } catch (error) { /* ohne Layout-Shift-API keine Messung */ }
  });
  if (prepare) await prepare(page);
  await page.goto(BASE + route, { waitUntil: "load" });
  return { context, page, problems };
}

/* Scrollt die ganze Seite ab, damit nachgeladene Bilder geprüft werden können. */
async function scrollThrough(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 300) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), y);
    await page.waitForTimeout(30);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForFunction(() => [...document.images].every((image) => image.complete || !image.offsetParent), null, { timeout: 15000 });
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

module.exports = { BASE, ROUTES, VIEWPORTS, none, open, scrollThrough, settled, covering };

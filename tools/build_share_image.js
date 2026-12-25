// Erzeugt das Vorschaubild für geteilte Links (1200 × 630) im Aussehen der Website – mit ihren eigenen Stylesheets.
// Aufruf bei laufendem lokalen Server: node tools/build_share_image.js – danach python3 tools/build_site.py
const path = require("path");
const { chromium } = require("playwright");

const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const OUT = path.resolve(__dirname, "../assets/img/og/sabines-herzkueche.jpg");
const HTML = `<!doctype html><base href="${BASE}/">
<link rel="stylesheet" href="assets/css/base.css">
<link rel="stylesheet" href="assets/css/style.css">
<style>
*, *::before { animation: none !important; }
.hero { width: 1200px; height: 630px; padding: 34px 44px; }
.book { height: 100%; }
.book::after { display: none; }
.hero__text { display: flex; flex-direction: column; justify-content: center; padding: 0 28px 0 52px; }
.hero__text img { width: 128px; }
.hero h1 { margin: 16px 0 14px; font-size: 96px; line-height: .97; }
.hero__text p { font: 400 25px/1.5 var(--type); }
.hero__photos { display: flex; align-items: center; justify-content: center; padding: 0; }
.polaroid--hero { width: 350px; margin: 6px 0 0; }
.polaroid__photo { padding-top: 112%; }
.polaroid--hero figcaption { padding: 13px 0 15px; font-size: 38px; text-align: center; }
</style>
<div class="hero"><div class="book">
  <div class="book__page hero__text">
    <img src="assets/img/logo/logo.png" alt="">
    <h1>Kochen mit <span class="scribble">Herz</span> und Charakter</h1>
    <p>Private Cooking · Kochkurse<br>Buffets · Supperclubs</p>
  </div>
  <div class="book__page hero__photos">
    <figure class="polaroid polaroid--hero tape">
      <span class="polaroid__photo"><img src="assets/img/person/sabine-beim-anrichten.webp" alt=""></span>
      <figcaption>Sabine Gadalla</figcaption>
    </figure>
  </div>
</div></div>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(BASE + "/robots.txt"); // gleiche Herkunft wie die Schriften, sonst werden sie blockiert
  await page.setContent(HTML, { waitUntil: "networkidle" });
  const ready = await page.evaluate(() => document.fonts.ready.then(() => ['700 90px "Caveat"', '25px "Special Elite"'].every((font) => document.fonts.check(font))));
  if (!ready) throw new Error("Schriften nicht geladen");
  await page.screenshot({ path: OUT, type: "jpeg", quality: 84 });
  await browser.close();
  console.log(OUT);
})().catch((error) => { console.error(error); process.exitCode = 1; });

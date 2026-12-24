// Erzeugt das Vorschaubild für geteilte Links (1200 × 630) aus Logo, Schrift und Foto der Seite.
// Aufruf bei laufendem lokalen Server: node tools/build_share_image.js
const path = require("path");
const { chromium } = require("playwright");

const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const OUT = path.resolve(__dirname, "../assets/img/og/sabines-herzkueche.jpg");
const HTML = `<!doctype html><base href="${BASE}/"><style>
@font-face { font-family: Fraunces; src: url("assets/fonts/fraunces-soft-560.woff2") format("woff2"); }
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: #fffaf4; color: #2b211c; font-family: Fraunces, Georgia, serif; }
.text { position: absolute; top: 0; bottom: 0; left: 72px; width: 640px; display: flex; flex-direction: column; justify-content: center; }
.logo { display: block; width: 150px; }
h1 { margin: 36px 0 0; font-size: 76px; font-weight: 560; line-height: 1.06; letter-spacing: -.015em; }
p { margin: 28px 0 0; color: #ad4327; font-size: 30px; line-height: 1.4; }
.photo { position: absolute; top: 56px; right: 76px; width: 372px; height: 518px; }
.photo::before { content: ""; position: absolute; top: -14px; right: 14px; bottom: 14px; left: -14px; border: 2px solid #d85d38; border-radius: 200px 200px 22px 22px; }
.photo img { position: relative; width: 100%; height: 100%; border-radius: 200px 200px 22px 22px; object-fit: cover; object-position: 50% 28%; }
</style>
<div class="text">
  <img class="logo" src="assets/img/logo/logo.png" alt="">
  <h1>Kochen mit Herz und Charakter</h1>
  <p>Private Cooking · Kochkurse<br>Buffets · Supperclubs</p>
</div>
<div class="photo"><img src="assets/img/person/sabine-beim-anrichten.webp" alt=""></div>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.goto(BASE + "/robots.txt"); // gleiche Herkunft wie die Schrift, sonst wird sie blockiert
  await page.setContent(HTML, { waitUntil: "networkidle" });
  if (!(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('84px Fraunces'))))) throw new Error("Schrift nicht geladen");
  await page.screenshot({ path: OUT, type: "jpeg", quality: 84 });
  await browser.close();
  console.log(OUT);
})().catch((error) => { console.error(error); process.exitCode = 1; });

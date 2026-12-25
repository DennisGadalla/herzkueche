// Erzeugt die Vorschaubilder der Übersichtsseite (800 × 1000): Desktop-Ansicht mit Handy-Ansicht davor.
// Aufruf bei laufendem lokalen Server: node tools/build_variant_previews.js [variante-N]
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const BASE = process.env.SITE_URL || "http://127.0.0.1:4173";
const ROOT = path.resolve(__dirname, "..");
const VARIANTS = fs.readdirSync(path.join(ROOT, "tools/variants-src"))
  .filter((name) => /^variante-\d+$/.test(name) && (!process.argv[2] || name === process.argv[2])).sort();
const dataUrl = (buffer, type) => `data:image/${type};base64,${buffer.toString("base64")}`;

async function capture(browser, variant, viewport) {
  const page = await browser.newPage({ viewport, locale: "de-DE", reducedMotion: "reduce" });
  await page.goto(`${BASE}/${variant}/index.html`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: ".preview-bar, [data-sticky-cta] { display: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
  const image = await page.screenshot();
  await page.close();
  return dataUrl(image, "png");
}

(async () => {
  const browser = await chromium.launch();
  const stage = await browser.newPage({ viewport: { width: 800, height: 1000 } });
  for (const variant of VARIANTS) {
    const desktop = await capture(browser, variant, { width: 1440, height: 1620 });
    const phone = await capture(browser, variant, { width: 390, height: 780 });
    await stage.setContent(`<body style="margin:0;background:#ece6df">
      <img src="${desktop}" style="position:absolute;top:44px;left:44px;width:712px;border-radius:10px;box-shadow:0 14px 40px rgba(31,26,23,.22)">
      <img src="${phone}" style="position:absolute;right:28px;bottom:30px;width:250px;border:9px solid #1f1a17;border-radius:34px;box-shadow:0 18px 44px rgba(31,26,23,.38)">`);
    const webp = await stage.evaluate(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext("2d").drawImage(image, 0, 0);
      return canvas.toDataURL("image/webp", 0.82);
    }, dataUrl(await stage.screenshot(), "png"));
    const target = path.join(ROOT, "assets/img/varianten", `${variant}.webp`);
    fs.writeFileSync(target, Buffer.from(webp.split(",")[1], "base64"));
    console.log(target, Math.round(fs.statSync(target).size / 1024) + " KB");
  }
  await browser.close();
})().catch((error) => { console.error(error); process.exitCode = 1; });

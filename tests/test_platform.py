"""Was die Website über die einzelnen Seiten hinaus zusagt: Rechtliches, Auffindbarkeit, Bilddateien, Überwachung."""
import json
import re
import unittest

from site_pages import MANIFEST, ROOT, SITE, for_pages, image_numbers, page, read

GALLERIES = ROOT / "assets/img/galeries"


class LegalTest(unittest.TestCase):
    def test_privacy_notice_covers_hosting_form_and_rights(self):
        privacy = page("datenschutz").plain
        for needed in ("Datenschutzerklärung", "GitHub Pages", "Web3Forms", "Art. 6", "US-East", "Speicherdauer", "Betroffenenrechte"):
            self.assertIn(needed, privacy)

    def test_imprint_names_the_provider(self):
        imprint = page("impressum").plain
        for needed in ("§ 5 DDG", "Sabine Gadalla", "Franzstr. 25", "45661 Recklinghausen", "sabine.gadalla@web.de", "+49 172 3614800"):
            self.assertIn(needed, imprint)
        self.assertNotIn("TMG", imprint)


class DiscoveryTest(unittest.TestCase):
    def test_search_discovery_files_are_consistent(self):
        robots, sitemap = read("robots.txt"), read("sitemap.xml")
        self.assertIn(f"Sitemap: {SITE}sitemap.xml", robots)
        self.assertEqual(re.findall(r"<loc>([^<]+)</loc>", sitemap), [SITE], "nur die Startseite ist für die Suche gedacht")

    @for_pages("index")
    def test_link_previews_work_without_javascript(self, doc):
        content = {attrs.get("property") or attrs.get("name"): attrs.get("content") for attrs in doc.all("meta")}
        for needed in ("og:title", "og:description", "og:locale", "og:type", "twitter:card"):
            self.assertTrue(content.get(needed), needed)
        self.assertEqual(content["og:url"], SITE)
        self.assertRegex(content["og:image"], rf"^{re.escape(SITE)}assets/img/og/sabines-herzkueche\.jpg")

    @for_pages("index")
    def test_structured_data_describes_sabine(self, doc):
        person = json.loads(doc.structured_data)
        self.assertEqual((person["@type"], person["name"], person["url"]), ("Person", "Sabine Gadalla", SITE))
        self.assertTrue((ROOT / person["image"].removeprefix(SITE)).is_file())
        for profile in person["sameAs"]:
            self.assertIn(profile, doc.hrefs)
        self.assertEqual(len(person["sameAs"]), 2)


class GalleryFilesTest(unittest.TestCase):
    def test_manifest_lists_only_real_images(self):
        self.assertEqual({row["id"]: len(image_numbers(row)) for row in MANIFEST}, {"Buffets": 62, "Herzkueche": 46, "Dining": 38})
        for row in MANIFEST:
            numbers = image_numbers(row)
            self.assertEqual(len(numbers), len(set(numbers)))
            for number in numbers:
                self.assertTrue((GALLERIES / row["id"] / row["pattern"].replace("{}", str(number))).is_file(), f"{row['id']} {number}")
        dining = next(row for row in MANIFEST if row["id"] == "Dining")
        self.assertTrue(set(range(23, 33)).isdisjoint(image_numbers(dining)))

    def test_thumbnails_and_large_versions_are_light(self):
        for folder, limit in (("thumbs", 250_000), ("large", 700_000)):
            for row in MANIFEST:
                for number in image_numbers(row):
                    image = GALLERIES / folder / row["id"] / f"img-{number}.webp"
                    self.assertTrue(image.is_file(), str(image))
                    self.assertLess(image.stat().st_size, limit, str(image))

    def test_every_gallery_has_a_description_and_a_cover(self):
        for row in MANIFEST:
            self.assertTrue(row.get("description"))
            self.assertIn(row.get("cover"), image_numbers(row))


class MonitoringTest(unittest.TestCase):
    def test_daily_production_check_looks_for_things_the_site_really_has(self):
        """Sonst schlägt am nächsten Morgen die Überwachung an, obwohl die Seite in Ordnung ist."""
        script = read(".github/workflows/production-smoke.yml")
        for path in re.findall(r"\$BASE/([\w./-]*)", script):
            self.assertTrue((ROOT / (path or "index.html")).is_file(), path)
        fetched = dict(re.findall(r'(\w+)="\$\(curl [^\n]*"\$BASE/([\w.]*)[^"]*"\)"', script))
        checks = re.findall(r'grep -q "([^"]+)" <<<"\$(\w+)"', script)
        self.assertGreaterEqual(len(checks), 5)
        for text, variable in checks:
            self.assertIn(text, read(fetched[variable] or "index.html"))
        for needed in ("assets/css/base.css", "assets/css/style.css", "assets/js/site.js"):
            self.assertIn(needed, script)


if __name__ == "__main__":
    unittest.main()

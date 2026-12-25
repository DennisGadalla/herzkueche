"""Strukturtests der Seiten: Inhalte, Verträge (Formular, Galerie, Rechtstexte) und Kompatibilität."""
import re
import subprocess
import sys
import unittest

from site_pages import MANIFEST, PAGES, ROOT, SITE, for_pages, image_numbers, page, read, without_comments

STYLES = ("assets/css/base.css", "assets/css/style.css")
SCRIPT = "assets/js/site.js"
FORM_FIELDS = {
    "access_key", "subject", "from_name", "botcheck", "anliegen", "name", "email",
    "telefon", "datum", "ort", "personenzahl", "message",
}
SERVICES = {"Private Cooking": "Private Cooking", "Kochkurse": "Kochkurs", "Buffets": "Buffet", "Supperclubs": "Supperclub"}

# Was ältere Safari-/Android-Browser nicht verstehen, hat auf der Seite nichts zu suchen.
CSS_FORBIDDEN = {
    r"color-mix\(": "color-mix() fehlt vor Safari 16.2",
    r":has\(": ":has() fehlt in älteren Browsern",
    r"@container": "Container Queries fehlen vor Safari 16",
    r"@layer": "@layer fehlt vor Safari 15.4",
    r"backdrop-filter": "backdrop-filter ist teuer und uneinheitlich",
    r"\binset\s*:": "inset fehlt vor Safari 14.1 – top/right/bottom/left nutzen",
    r"(^|[{;\s])&": "CSS-Nesting fehlt vor Safari 16.5",
    r":is\(|:where\(": ":is()/:where() fehlen vor Safari 14",
    r"will-change|content-visibility|contain-intrinsic-size": "Projektregel",
    r"@import": "kein @import (blockiert das Rendern)",
    r"url\(\s*[\"']?(https?:)?//": "keine externen Ressourcen im CSS",
}
JS_FORBIDDEN = {
    r"\?\.": "Optional Chaining",
    r"\?\?": "Nullish Coalescing",
    r"localStorage|sessionStorage": "Projektregel: kein Web Storage",
    r"\"HEAD\"|ResizeObserver": "Projektregel: kein Abtasten von Dateien, keine Mess-Schleifen",
    r"\.replaceAll\(|\.at\(|structuredClone|Object\.fromEntries": "zu neue Laufzeit-API",
    r"innerHTML\s*\+?=": "kein innerHTML",
}


def local(doc, ref):
    """Verweis -> (Datei, Anker). Die 404-Seite erscheint unter beliebigen Adressen und verweist deshalb ab der Wurzel."""
    target, _, fragment = ref.partition("#")
    target = target.partition("?")[0]
    path = ROOT / target.lstrip("/") if target else doc.path
    return (path / "index.html" if path.is_dir() else path), fragment


def references(doc):
    for _, attrs in doc.tags:
        for ref in (attrs.get("href"), attrs.get("src")):
            if ref and not re.match(r"(https?:|mailto:|tel:)", ref):
                yield ref


class BuildTest(unittest.TestCase):
    def test_generated_pages_match_their_sources(self):
        result = subprocess.run([sys.executable, str(ROOT / "tools/build_site.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_only_one_design_is_left(self):
        leftovers = [path.name for path in ROOT.iterdir() if path.name.startswith("variant")]
        self.assertEqual(leftovers, [])
        for name in [f"{name}.html" for name in PAGES] + [*STYLES, SCRIPT]:
            with self.subTest(file=name):
                self.assertNotRegex(read(name), r"(?i)variante|entwurf|preview-bar|\{\{")

    def test_share_image_has_the_size_messengers_expect(self):
        data = (ROOT / "assets/img/og/sabines-herzkueche.jpg").read_bytes()
        self.assertLess(len(data), 250_000)
        at = 2
        while data[at + 1] not in (0xC0, 0xC1, 0xC2):  # bis zum Bildkopf (SOF) vorspulen
            at += 2 + int.from_bytes(data[at + 2:at + 4], "big")
        height, width = (int.from_bytes(data[at + offset:at + offset + 2], "big") for offset in (5, 7))
        self.assertEqual((width, height), (1200, 630))


class DocumentTest(unittest.TestCase):
    @for_pages(*PAGES)
    def test_document_basics(self, doc):
        self.assertEqual(doc.all("html")[0].get("lang"), "de")
        self.assertEqual(doc.all("meta", name="viewport")[0]["content"], "width=device-width, initial-scale=1")
        self.assertGreater(len(doc.title.strip()), 10)
        self.assertGreater(len(doc.all("meta", name="description")[0]["content"]), 50)
        self.assertEqual(len(doc.all("link", rel="icon")), 1)
        self.assertEqual(len(doc.all("link", rel="apple-touch-icon")), 1)

    @for_pages(*PAGES)
    def test_styles_and_script_change_their_address_with_their_content(self, doc):
        """Sonst zeigt der Zwischenspeicher nach einer Änderung minutenlang neue Seiten mit alten Farben."""
        styles = [attrs["href"] for attrs in doc.all("link", rel="stylesheet")]
        scripts = [attrs for attrs in doc.all("script") if "src" in attrs]
        self.assertEqual(len(scripts), 1)
        self.assertIn("defer", scripts[0])
        for ref, name in zip([*styles, scripts[0]["src"]], [*STYLES, SCRIPT], strict=True):
            self.assertRegex(ref, rf"^/?{re.escape(name)}\?v=[0-9a-f]{{8}}$")

    @for_pages(*PAGES)
    def test_markup_is_balanced_and_ids_are_unique(self, doc):
        self.assertEqual(doc.errors, [])
        self.assertEqual(len(doc.id_list), len(doc.ids))

    @for_pages(*PAGES)
    def test_only_the_homepage_is_offered_to_search_engines(self, doc):
        robots = " ".join(attrs["content"] for attrs in doc.all("meta", name="robots"))
        canonical = [attrs["href"] for attrs in doc.all("link", rel="canonical")]
        if doc.path.name == "index.html":
            self.assertNotIn("noindex", robots)
            self.assertEqual(canonical, [SITE])
        else:
            self.assertIn("noindex", robots)
            self.assertEqual(canonical, [])

    @for_pages(*PAGES)
    def test_landmarks_and_skip_link(self, doc):
        self.assertEqual(len(doc.all("h1")), 1)
        self.assertEqual(len(doc.all("main", id="main")), 1)
        self.assertEqual(len(doc.all("header")), 1)
        self.assertEqual(len(doc.all("footer")), 1)
        self.assertEqual(doc.all("a", class_="skip-link")[0]["href"], "#main")
        for nav in doc.all("nav"):
            self.assertTrue(nav.get("aria-label"), "nav braucht einen Namen")

    @for_pages(*PAGES)
    def test_heading_outline_has_no_gaps(self, doc):
        previous = 0
        for level, text in doc.headings:
            self.assertTrue(text.strip(), "leere Überschrift")
            self.assertLessEqual(level, previous + 1, f"Sprung auf h{level}: {text!r}")
            previous = level

    @for_pages(*PAGES)
    def test_local_references_resolve(self, doc):
        for ref in references(doc):
            if doc.path.name == "404.html":
                self.assertRegex(ref, r"^[/#]", "die 404-Seite erscheint auch unter tieferen Adressen")
            else:
                self.assertFalse(ref.startswith("/"), f"root-absoluter Pfad: {ref}")
            path, fragment = local(doc, ref)
            self.assertTrue(path.is_file(), f"fehlt: {ref}")
            if fragment and path.suffix == ".html":
                ids = doc.ids if path == doc.path else page(path.stem).ids
                self.assertIn(fragment, ids, f"Anker fehlt: {ref}")

    @for_pages(*PAGES)
    def test_images_reserve_space_describe_themselves_and_stay_light(self, doc):
        eager = 0
        for image in doc.all("img"):
            self.assertIn("alt", image, image.get("src"))
            self.assertTrue(image.get("width") and image.get("height"), image.get("src"))
            self.assertNotRegex(image["src"], r"img/(unused|events)/")
            self.assertLess(local(doc, image["src"])[0].stat().st_size, 250_000, image["src"])
            eager += image.get("loading") != "lazy"
        self.assertLessEqual(eager, 4, "nur Bilder im ersten Bildschirm dürfen sofort laden")

    @for_pages(*PAGES)
    def test_new_tabs_are_isolated(self, doc):
        for link in doc.all("a", target="_blank"):
            self.assertIn("noopener", link.get("rel", ""), link.get("href"))

    @for_pages(*PAGES)
    def test_every_page_leads_to_the_others(self, doc):
        reached = {(path.name, fragment) for path, fragment in (local(doc, ref) for ref in references(doc))}
        for needed in (("index.html", ""), ("galerie.html", ""), ("impressum.html", ""), ("datenschutz.html", ""),
                       ("index.html", "about"), ("index.html", "angebot"), ("index.html", "kontakt")):
            if needed != (doc.path.name, ""):
                self.assertIn(needed, reached)


class HomeTest(unittest.TestCase):
    @for_pages("index")
    def test_contact_facts(self, doc):
        for needed in ("tel:+491723614800", "mailto:sabine.gadalla@web.de",
                       "https://www.instagram.com/sabinethetasteallstars/",
                       "https://www.youtube.com/@sabinegadalla9102"):
            self.assertIn(needed, doc.hrefs)

    @for_pages("index")
    def test_story_keeps_the_real_credentials(self, doc):
        for needed in ("https://www.zdf.de/shows/die-kuechenschlacht-106", "https://www.sat1.de/archiv/the-taste",
                       "https://www.fbs-recklinghausen.de/", "https://kochschuleessen.de/", "https://kochmomente.de/"):
            self.assertIn(needed, doc.hrefs)
        for fact in ("Dozentin bei Kochmomente in Bochum", "Küchenschlacht", "The Taste", "Recklinghausen", "Schloss Schellenberg",
                     "2011", "2022", "2023", "2025", "Genuss ist mein Leben", "Kochen mit Herz und Charakter"):
            self.assertIn(fact, doc.plain)

    @for_pages("index")
    def test_known_section_addresses_keep_working(self, doc):
        sections = {attrs.get("id") for attrs in doc.all("section")}
        self.assertLessEqual({"about", "angebot", "impressionen", "kontakt"}, sections)

    @for_pages("index")
    def test_every_service_can_be_requested(self, doc):
        links = [attrs for _, attrs in doc.tags if "data-service-topic" in attrs]
        self.assertEqual({link["data-service-topic"] for link in links}, set(SERVICES.values()))
        self.assertEqual({link.get("href") for link in links}, {"#anfrage"}, "Anfrage-Links führen direkt zum Formular")
        self.assertLessEqual(set(SERVICES), {text.strip() for level, text in doc.headings if level == 3})
        options = {attrs.get("value") for attrs in doc.all("option")}
        self.assertLessEqual({*SERVICES.values(), "Allgemeine Anfrage"}, options)
        for cuisine in ("italienisch", "arabisch", "asiatisch", "indisch", "spanisch", "türkisch"):
            self.assertIn(cuisine, doc.plain.lower())

    @for_pages("index")
    def test_contact_form_contract(self, doc):
        form = [attrs for attrs in doc.all("form") if "data-contact-form" in attrs]
        self.assertEqual(len(form), 1)
        self.assertEqual(form[0]["action"], "https://api.web3forms.com/submit")
        self.assertEqual(form[0]["method"].upper(), "POST")
        controls = [attrs for tag, attrs in doc.tags if tag in ("input", "select", "textarea")]
        self.assertEqual({attrs.get("name") for attrs in controls}, FORM_FIELDS)
        self.assertRegex(doc.all("input", name="access_key")[0]["value"], r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        labelled = {attrs.get("for") for attrs in doc.all("label")}
        for control in controls:
            if control.get("type") != "hidden" and control.get("name") != "botcheck":
                self.assertIn(control.get("id"), labelled, control.get("name"))
        for name in ("anliegen", "name", "email", "message"):
            self.assertIn("required", [c for c in controls if c.get("name") == name][0])
        self.assertTrue(any("data-form-status" in attrs for _, attrs in doc.tags))
        self.assertTrue(any("data-form-success" in attrs for _, attrs in doc.tags))
        notice = doc.html.split('class="form-privacy', 1)[1].split("</p>", 1)[0]
        self.assertIn("Web3Forms", notice)
        self.assertIn('href="datenschutz.html"', notice)

    @for_pages("index")
    def test_gallery_teasers(self, doc):
        for gallery in MANIFEST:
            self.assertIn(f"galerie.html#{gallery['id'].lower()}", doc.hrefs)

    @for_pages("index")
    def test_removed_on_request(self, doc):
        self.assertNotIn("zeitung", doc.html.lower())
        self.assertNotRegex(doc.html, r'postcard__hello">\s*<img')

    @for_pages("index")
    def test_first_screen_image_is_prioritised(self, doc):
        hero = doc.all("img", fetchpriority="high")
        self.assertEqual(len(hero), 1)
        self.assertNotEqual(hero[0].get("loading"), "lazy")


class GalleryTest(unittest.TestCase):
    @for_pages("galerie")
    def test_every_gallery_image_is_linked_to_its_large_version(self, doc):
        for gallery in MANIFEST:
            key = gallery["id"].lower()
            self.assertIn(key, doc.ids)
            links = doc.all("a", **{"data-lightbox": key})
            self.assertEqual([link["href"] for link in links],
                             [f"assets/img/galeries/large/{gallery['id']}/img-{n}.webp" for n in image_numbers(gallery)])
        self.assertIn("Vielfältige Buffets", doc.plain)


class NotFoundTest(unittest.TestCase):
    @for_pages("404")
    def test_lost_visitors_find_their_way(self, doc):
        """Wer noch einen Link auf einen alten Entwurf hat, landet hier und kommt mit einem Tipp zur Startseite."""
        main = doc.html.split("<main", 1)[1].split("</main>", 1)[0]
        self.assertRegex(main, r'class="btn btn--primary" href="/"')
        self.assertIn('href="/galerie.html"', main)


class MotionTest(unittest.TestCase):
    """Bewegung ist Zugabe: Welche Elemente einblenden, sagt die Seite selbst – verstecken darf nur das Skript."""

    @for_pages("index", "galerie")
    def test_pages_name_what_scrolls_into_view(self, doc):
        selectors = [part for part in doc.all("body")[0].get("data-motion", "").split(",") if part.strip()]
        self.assertGreaterEqual(len(selectors), 3)

    def test_reveals_happen_only_through_script_classes(self):
        js = read(SCRIPT)
        for token in ("data-motion", "IntersectionObserver", "prefers-reduced-motion", "will-reveal", "is-inview", "burst__piece"):
            self.assertIn(token, js)
        css = without_comments(read("assets/css/base.css"))
        self.assertRegex(css, r"\.will-reveal\s*\{[^}]*opacity:\s*0")
        self.assertRegex(css, r"@keyframes reveal-up\s*\{\s*from\s*\{[^}]*\}\s*\}", "ohne Zielbild, damit gedrehte Elemente in ihrer Lage landen")
        for name in STYLES:
            self.assertNotRegex(without_comments(read(name)), r"\[data-motion[^{]*\{[^}]*opacity:\s*0", name)


class CompatibilityTest(unittest.TestCase):
    def stylesheets(self):
        for name in STYLES:
            yield name, without_comments(read(name))

    def test_css_avoids_features_older_phones_lack(self):
        for name, css in self.stylesheets():
            for pattern, reason in CSS_FORBIDDEN.items():
                with self.subTest(file=name, rule=reason):
                    self.assertIsNone(re.search(pattern, css, re.M), reason)

    def test_flex_layouts_do_not_rely_on_gap(self):
        for name, css in self.stylesheets():
            for block in re.findall(r"\{([^{}]*)\}", css):
                if re.search(r"display\s*:\s*(inline-)?flex", block):
                    with self.subTest(file=name, block=block.strip()[:60]):
                        self.assertNotRegex(block, r"(^|;|\s)(row-|column-)?gap\s*:", "flex-gap fehlt vor Safari 14.1")

    def test_fonts_are_local_light_and_swap(self):
        used = set()
        for name, css in self.stylesheets():
            for face in re.findall(r"@font-face\s*\{([^}]*)\}", css):
                with self.subTest(file=name, face=face.strip()[:40]):
                    if "url(" not in face:  # Ersatzschrift vom Gerät: lädt nichts, muss nur gleich breit laufen
                        self.assertRegex(face, r"src: local\(.*size-adjust: [\d.]+%")
                        continue
                    self.assertIn("font-display: swap", face)
                    font = (ROOT / name).parent / re.search(r'url\("([^"]+\.woff2)"\)', face).group(1)
                    self.assertTrue(font.is_file(), font)
                    self.assertLess(font.stat().st_size, 60_000, f"{font.name} ist zu groß")
                    used.add(font.name)
        shipped = {path.name for path in (ROOT / "assets/fonts").glob("*.woff2")}
        self.assertEqual(shipped, used, "jede ausgelieferte Schrift wird auch benutzt")
        self.assertEqual(len(list((ROOT / "assets/fonts").glob("*.txt"))), len(used), "je Schrift ein Lizenztext")

    def test_motion_respects_user_preference(self):
        base = read("assets/css/base.css")
        self.assertIn("prefers-reduced-motion: reduce", base)
        self.assertRegex(base, r"animation-duration:\s*0\.01ms\s*!important")

    def test_script_stays_conservative(self):
        js = re.sub(r"/\*.*?\*/|//[^\n]*", "", read(SCRIPT), flags=re.S)
        for pattern, reason in JS_FORBIDDEN.items():
            with self.subTest(rule=reason):
                self.assertIsNone(re.search(pattern, js), reason)

    def test_page_weight_budget(self):
        for name, limit in {"assets/css/style.css": 40_000, "assets/css/base.css": 12_000, SCRIPT: 16_000}.items():
            with self.subTest(file=name):
                self.assertLess((ROOT / name).stat().st_size, limit)


if __name__ == "__main__":
    unittest.main()

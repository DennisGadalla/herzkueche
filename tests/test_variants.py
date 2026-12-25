"""Strukturtests für die Design-Varianten unter /variante-N/.

Jede Variante muss dieselben Inhalte, Verträge (Formular, Galerie, Rechtstexte)
und Kompatibilitätsregeln erfüllen – nur Gestaltung und Aufbau dürfen abweichen.
"""
import json
import os
import re
import subprocess
import sys
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "tools/variants-src"
ALL_VARIANTS = sorted(path.name for path in SRC.glob("variante-*") if path.is_dir())
ONLY = os.environ.get("VARIANT")  # z. B. VARIANT=variante-2, um beim Bauen nur einen Entwurf zu prüfen
VARIANTS = [name for name in ALL_VARIANTS if not ONLY or name == ONLY]
PAGES = ("index", "galerie", "impressum", "datenschutz")
MANIFEST = json.loads((ROOT / "assets/img/galeries/galleries.json").read_text(encoding="utf-8"))["galleries"]
FORM_FIELDS = {
    "access_key", "subject", "from_name", "botcheck", "anliegen", "name", "email",
    "telefon", "datum", "ort", "personenzahl", "message",
}
SERVICE_TOPICS = {"Private Cooking", "Kochkurs", "Buffet", "Supperclub"}
VOID = {"img", "input", "br", "hr", "meta", "link", "source"}

# Was ältere Safari-/Android-Browser nicht verstehen, hat in den Varianten nichts zu suchen.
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
    r"\.replaceAll\(|\.at\(|structuredClone|Object\.fromEntries": "zu neue Laufzeit-API",
    r"innerHTML\s*\+?=": "kein innerHTML",
}


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__(convert_charrefs=True)
        self.path = path
        self.html = path.read_text(encoding="utf-8")
        self.tags = []
        self.headings = []
        self.text = []
        self.title = ""
        self._stack = []
        self.feed(self.html)
        self.ids = {attrs["id"] for _, attrs in self.tags if "id" in attrs}

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))
        if tag not in VOID:
            self._stack.append(tag)
        if re.fullmatch(r"h[1-6]", tag):
            self.headings.append([int(tag[1]), ""])

    def handle_endtag(self, tag):
        if tag in self._stack:
            while self._stack and self._stack.pop() != tag:
                pass

    def handle_data(self, data):
        if "script" in self._stack or "style" in self._stack:
            return
        if "title" in self._stack:
            self.title += data
        if any(re.fullmatch(r"h[1-6]", tag) for tag in self._stack) and self.headings:
            self.headings[-1][1] += data
        self.text.append(data)

    def all(self, tag, **wanted):
        return [attrs for name, attrs in self.tags
                if name == tag and all(attrs.get(key.rstrip("_")) == value for key, value in wanted.items())]

    @property
    def plain(self):
        return re.sub(r"\s+", " ", " ".join(self.text)).strip()


_cache = {}


def page(variant, name):
    key = (variant, name)
    if key not in _cache:
        _cache[key] = Page(ROOT / variant / f"{name}.html")
    return _cache[key]


def text_of(html):
    parser = HTMLParser(convert_charrefs=True)
    chunks = []
    parser.handle_data = chunks.append
    parser.feed(html)
    return re.sub(r"\s+", " ", " ".join(chunks)).strip()


def strip_comments(css):
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def for_pages(*names):
    """Führt einen Test für jede Variante und jede genannte Seite als eigenen Teiltest aus."""
    def decorate(check):
        def test(self):
            for variant in VARIANTS:
                for name in names:
                    with self.subTest(variant=variant, page=name):
                        check(self, variant, page(variant, name))
        test.__name__ = check.__name__
        return test
    return decorate


class BuildTest(unittest.TestCase):
    @unittest.skipIf(ONLY, "Vollständigkeit wird nur im Gesamtlauf geprüft")
    def test_four_concepts_exist(self):
        self.assertEqual(ALL_VARIANTS, ["variante-1", "variante-2", "variante-3", "variante-4"])

    def test_generated_pages_match_their_sources(self):
        result = subprocess.run([sys.executable, str(ROOT / "tools/build_variants.py"), "--check", *filter(None, [ONLY])],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    @unittest.skipIf(ONLY, "Übersicht wird nur im Gesamtlauf geprüft")
    def test_overview_links_every_variant_and_stays_out_of_search(self):
        overview = Page(ROOT / "varianten/index.html")
        hrefs = {attrs.get("href") for attrs in overview.all("a")}
        for variant in VARIANTS:
            self.assertIn(f"../{variant}/", hrefs)
        self.assertIn("noindex", overview.all("meta", name="robots")[0]["content"])
        self.assertEqual(len(overview.all("h1")), 1)
        for image in overview.all("img"):
            self.assertTrue((ROOT / "varianten" / image["src"]).resolve().is_file(), image["src"])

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
    def test_document_basics(self, variant, doc):
        self.assertEqual(doc.all("html")[0].get("lang"), "de")
        self.assertEqual(doc.all("meta", name="viewport")[0]["content"], "width=device-width, initial-scale=1")
        self.assertGreater(len(doc.title.strip()), 10)
        self.assertGreater(len(doc.all("meta", name="description")[0]["content"]), 50)
        self.assertIn("noindex", doc.all("meta", name="robots")[0]["content"])
        self.assertTrue(doc.all("meta", property="og:image"))
        stylesheets = [attrs["href"] for attrs in doc.all("link", rel="stylesheet")]
        self.assertEqual(stylesheets, ["../assets/css/base.css", "style.css"])
        scripts = doc.all("script", src="../assets/js/site.js")
        self.assertEqual(len(scripts), 1)
        self.assertIn("defer", scripts[0])
        self.assertEqual(len([s for s in doc.all("script") if "src" in s]), 1)

    @for_pages(*PAGES)
    def test_landmarks_and_skip_link(self, variant, doc):
        self.assertEqual(len(doc.all("h1")), 1)
        self.assertEqual(len(doc.all("main", id="main")), 1)
        self.assertEqual(len(doc.all("header")), 1)
        self.assertEqual(len(doc.all("footer")), 1)
        self.assertEqual(doc.all("a", class_="skip-link")[0]["href"], "#main")
        for nav in doc.all("nav"):
            self.assertTrue(nav.get("aria-label"), "nav braucht einen Namen")

    @for_pages(*PAGES)
    def test_heading_outline_has_no_gaps(self, variant, doc):
        previous = 0
        for level, text in doc.headings:
            self.assertTrue(text.strip(), "leere Überschrift")
            self.assertLessEqual(level, previous + 1, f"Sprung auf h{level}: {text!r}")
            previous = level

    @for_pages(*PAGES)
    def test_local_references_resolve(self, variant, doc):
        base = doc.path.parent
        for tag, attrs in doc.tags:
            refs = [attrs.get("href"), attrs.get("src")] if tag != "html" else []
            refs += [part.split()[0] for part in (attrs.get("srcset") or "").split(",") if part.strip()]
            for ref in filter(None, refs):
                if re.match(r"(https?:|mailto:|tel:)", ref):
                    continue
                self.assertFalse(ref.startswith("/"), f"root-absoluter Pfad: {ref}")
                target, _, fragment = ref.partition("#")
                path = (base / target) if target else doc.path
                if path.is_dir():
                    path = path / "index.html"
                self.assertTrue(path.is_file(), f"fehlt: {ref}")
                if fragment and path.suffix == ".html":
                    ids = doc.ids if path == doc.path else Page(path).ids
                    self.assertIn(fragment, ids, f"Anker fehlt: {ref}")

    @for_pages(*PAGES)
    def test_images_reserve_space_and_describe_themselves(self, variant, doc):
        eager = 0
        for image in doc.all("img"):
            self.assertIn("alt", image, image.get("src"))
            self.assertTrue(image.get("width") and image.get("height"), image.get("src"))
            self.assertNotIn("img/unused/", image["src"])
            eager += image.get("loading") != "lazy"
        self.assertLessEqual(eager, 4, "nur Bilder im ersten Bildschirm dürfen sofort laden")

    @for_pages(*PAGES)
    def test_new_tabs_are_isolated(self, variant, doc):
        for link in doc.all("a", target="_blank"):
            self.assertIn("noopener", link.get("rel", ""), link.get("href"))

    @for_pages(*PAGES)
    def test_footer_and_preview_bar_navigation(self, variant, doc):
        hrefs = [attrs.get("href", "") for attrs in doc.all("a")]
        for needed in ("impressum.html", "datenschutz.html", "../varianten/"):
            self.assertIn(needed, hrefs)
        others = [other for other in VARIANTS if other != variant]
        self.assertTrue(not others or any(href.startswith(f"../{other}/") for other in others for href in hrefs))


class HomeTest(unittest.TestCase):
    @for_pages("index")
    def test_contact_facts(self, variant, doc):
        hrefs = [attrs.get("href", "") for attrs in doc.all("a")]
        for needed in ("tel:+491723614800", "mailto:sabine.gadalla@web.de",
                       "https://www.instagram.com/sabinethetasteallstars/",
                       "https://www.youtube.com/@sabinegadalla9102"):
            self.assertIn(needed, hrefs)

    @for_pages("index")
    def test_story_keeps_the_real_credentials(self, variant, doc):
        hrefs = [attrs.get("href", "") for attrs in doc.all("a")]
        for needed in ("https://www.zdf.de/shows/die-kuechenschlacht-106", "https://www.sat1.de/archiv/the-taste",
                       "https://www.fbs-recklinghausen.de/", "https://kochschuleessen.de/"):
            self.assertIn(needed, hrefs)
        for fact in ("Küchenschlacht", "The Taste", "Recklinghausen", "Schloss Schellenberg",
                     "2011", "2022", "2023", "2025", "Genuss ist mein Leben", "Kochen mit Herz und Charakter"):
            self.assertIn(fact, doc.plain)

    @for_pages("index")
    def test_every_service_can_be_requested(self, variant, doc):
        links = [attrs for _, attrs in doc.tags if "data-service-topic" in attrs]
        self.assertEqual({link["data-service-topic"] for link in links}, SERVICE_TOPICS)
        self.assertEqual({link.get("href") for link in links}, {"#anfrage"}, "Anfrage-Links führen direkt zum Formular")
        options = {attrs.get("value") for attrs in doc.all("option")}
        self.assertLessEqual(SERVICE_TOPICS | {"Allgemeine Anfrage"}, options)
        for cuisine in ("italienisch", "arabisch", "asiatisch", "indisch", "spanisch", "türkisch"):
            self.assertIn(cuisine, doc.plain.lower())

    @for_pages("index")
    def test_contact_form_contract(self, variant, doc):
        live = Page(ROOT / "index.html").all("input", name="access_key")[0]["value"]
        form = [attrs for attrs in doc.all("form") if "data-contact-form" in attrs]
        self.assertEqual(len(form), 1)
        self.assertEqual(form[0]["action"], "https://api.web3forms.com/submit")
        self.assertEqual(form[0]["method"].upper(), "POST")
        controls = [attrs for tag, attrs in doc.tags if tag in ("input", "select", "textarea")]
        self.assertEqual({attrs.get("name") for attrs in controls}, FORM_FIELDS)
        self.assertEqual(doc.all("input", name="access_key")[0]["value"], live)
        labelled = {attrs.get("for") for attrs in doc.all("label")}
        for control in controls:
            if control.get("type") != "hidden" and control.get("name") != "botcheck":
                self.assertIn(control.get("id"), labelled, control.get("name"))
        for name in ("anliegen", "name", "email", "message"):
            self.assertIn("required", [c for c in controls if c.get("name") == name][0])
        self.assertTrue(any("data-form-status" in attrs for _, attrs in doc.tags))
        self.assertTrue(any("data-form-success" in attrs for _, attrs in doc.tags))
        self.assertIn("Web3Forms", doc.plain)

    @for_pages("index")
    def test_gallery_teasers_and_newspaper(self, variant, doc):
        hrefs = [attrs.get("href", "") for attrs in doc.all("a")]
        for gallery in MANIFEST:
            self.assertIn(f"galerie.html#{gallery['id'].lower()}", hrefs)
        self.assertTrue(any("kuechen-zeitung" in image["src"] for image in doc.all("img")))
        self.assertIn("KI-generierte Illustration", doc.plain)

    @for_pages("index")
    def test_first_screen_image_is_prioritised(self, variant, doc):
        hero = doc.all("img", fetchpriority="high")
        self.assertEqual(len(hero), 1)
        self.assertNotEqual(hero[0].get("loading"), "lazy")


class GalleryTest(unittest.TestCase):
    @for_pages("galerie")
    def test_every_gallery_image_is_linked_to_its_large_version(self, variant, doc):
        for gallery in MANIFEST:
            key = gallery["id"].lower()
            self.assertIn(key, doc.ids)
            links = doc.all("a", **{"data-lightbox": key})
            expected = sum(end - start + 1 for start, end in gallery["ranges"])
            self.assertEqual(len(links), expected, key)
            for link in links:
                self.assertIn(f"assets/img/galeries/large/{gallery['id']}/", link["href"])
        self.assertIn("Vielfältige Buffets", doc.plain)
        self.assertNotRegex(doc.plain, r"Vielfaeltige|Menues|Kueche\b")


class LegalTest(unittest.TestCase):
    @for_pages("impressum", "datenschutz")
    def test_legal_text_is_the_live_text(self, variant, doc):
        live = (ROOT / doc.path.name).read_text(encoding="utf-8")
        panel = re.search(r'<div class="legal-panel">(.*?)</div>', live, re.S).group(1)
        self.assertIn(text_of(re.sub(r'<span class="tag">.*?</span>', "", panel)), doc.plain)


class MotionTest(unittest.TestCase):
    """Bewegung ist Zugabe: Welche Elemente einblenden, sagt jede Variante selbst – verstecken darf nur das Skript."""

    @for_pages("index", "galerie")
    def test_pages_name_what_scrolls_into_view(self, variant, doc):
        selectors = [part for part in doc.all("body")[0].get("data-motion", "").split(",") if part.strip()]
        self.assertGreaterEqual(len(selectors), 3)

    def test_shared_layer_reveals_only_through_script_classes(self):
        js = (ROOT / "assets/js/site.js").read_text(encoding="utf-8")
        for token in ("data-motion", "IntersectionObserver", "prefers-reduced-motion", "will-reveal", "is-inview", "burst__piece"):
            self.assertIn(token, js)
        css = strip_comments((ROOT / "assets/css/base.css").read_text(encoding="utf-8"))
        self.assertRegex(css, r"\.will-reveal\s*\{[^}]*opacity:\s*0")
        self.assertRegex(css, r"@keyframes reveal-up\s*\{\s*from\s*\{[^}]*\}\s*\}", "ohne Zielbild, damit gedrehte Elemente in ihrer Lage landen")
        for name in ["assets/css/base.css"] + [f"{variant}/style.css" for variant in VARIANTS]:
            sheet = strip_comments((ROOT / name).read_text(encoding="utf-8"))
            self.assertNotRegex(sheet, r"\[data-motion[^{]*\{[^}]*opacity:\s*0", name)


class CompatibilityTest(unittest.TestCase):
    def stylesheets(self):
        yield ROOT / "assets/css/base.css"
        for variant in VARIANTS:
            yield ROOT / variant / "style.css"

    def test_css_avoids_features_older_phones_lack(self):
        for path in self.stylesheets():
            css = strip_comments(path.read_text(encoding="utf-8"))
            for pattern, reason in CSS_FORBIDDEN.items():
                with self.subTest(file=str(path.relative_to(ROOT)), rule=reason):
                    self.assertIsNone(re.search(pattern, css, re.M), reason)

    def test_flex_layouts_do_not_rely_on_gap(self):
        for path in self.stylesheets():
            css = strip_comments(path.read_text(encoding="utf-8"))
            for block in re.findall(r"\{([^{}]*)\}", css):
                if re.search(r"display\s*:\s*(inline-)?flex", block):
                    with self.subTest(file=str(path.relative_to(ROOT)), block=block.strip()[:60]):
                        self.assertNotRegex(block, r"(^|;|\s)(row-|column-)?gap\s*:", "flex-gap fehlt vor Safari 14.1")

    def test_fonts_are_local_and_swap(self):
        for path in self.stylesheets():
            css = strip_comments(path.read_text(encoding="utf-8"))
            for face in re.findall(r"@font-face\s*\{([^}]*)\}", css):
                with self.subTest(file=str(path.relative_to(ROOT))):
                    self.assertIn("font-display: swap", face)
                    source = re.search(r'url\("([^"]+\.woff2)"\)', face).group(1)
                    font = (path.parent / source).resolve()
                    self.assertTrue(font.is_file(), source)
                    self.assertLess(font.stat().st_size, 60_000, f"{source} ist zu groß")

    def test_motion_respects_user_preference(self):
        base = (ROOT / "assets/css/base.css").read_text(encoding="utf-8")
        self.assertIn("prefers-reduced-motion: reduce", base)
        self.assertRegex(base, r"animation-duration:\s*0\.01ms\s*!important")

    def test_shared_script_stays_conservative(self):
        js = (ROOT / "assets/js/site.js").read_text(encoding="utf-8")
        js = re.sub(r"/\*.*?\*/|//[^\n]*", "", js, flags=re.S)
        for pattern, reason in JS_FORBIDDEN.items():
            with self.subTest(rule=reason):
                self.assertIsNone(re.search(pattern, js), reason)

    def test_page_weight_budget(self):
        for variant in VARIANTS:
            with self.subTest(variant=variant):
                css = (ROOT / variant / "style.css").stat().st_size
                self.assertLess(css, 40_000)
        self.assertLess((ROOT / "assets/js/site.js").stat().st_size, 16_000)
        self.assertLess((ROOT / "assets/css/base.css").stat().st_size, 12_000)


if __name__ == "__main__":
    unittest.main()

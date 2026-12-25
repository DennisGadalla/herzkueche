"""Gemeinsame Helfer der Strukturtests: liest die Seiten ein und merkt sich Tags, Kennungen und Text."""
import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://www.sabines-herzkueche.de/"
PAGES = ("index", "galerie", "impressum", "datenschutz", "404")
MANIFEST = json.loads((ROOT / "assets/img/galeries/galleries.json").read_text(encoding="utf-8"))["galleries"]
VOID = {"base", "br", "hr", "img", "input", "link", "meta", "source"}


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__(convert_charrefs=True)
        self.path = path
        self.html = path.read_text(encoding="utf-8")
        self.tags = []
        self.headings = []
        self.text = []
        self.title = ""
        self.structured_data = ""
        self.errors = []
        self._stack = []
        self.feed(self.html)
        self.errors += [f"<{tag}> bleibt offen" for tag in self._stack]
        self.id_list = [attrs["id"] for _, attrs in self.tags if "id" in attrs]
        self.ids = set(self.id_list)

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))
        if tag not in VOID:
            self._stack.append(tag)
        if re.fullmatch(r"h[1-6]", tag):
            self.headings.append([int(tag[1]), ""])

    def handle_startendtag(self, tag, attrs):  # <path/> in SVGs: öffnet nichts
        self.tags.append((tag, dict(attrs)))

    def handle_endtag(self, tag):
        if self._stack and self._stack[-1] == tag:
            self._stack.pop()
        else:
            self.errors.append(f"</{tag}> passt nicht, offen ist {self._stack[-1:]}")

    def handle_data(self, data):
        if "script" in self._stack:
            if self.tags[-1][1].get("type") == "application/ld+json":
                self.structured_data += data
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
    def hrefs(self):
        return [attrs.get("href", "") for attrs in self.all("a")]

    @property
    def plain(self):
        return re.sub(r"\s+", " ", " ".join(self.text)).strip()


_cache = {}


def page(name):
    if name not in _cache:
        _cache[name] = Page(ROOT / f"{name}.html")
    return _cache[name]


def for_pages(*names):
    """Führt einen Test für jede genannte Seite als eigenen Teiltest aus."""
    def decorate(check):
        def test(self):
            for name in names:
                with self.subTest(page=name):
                    check(self, page(name))
        test.__name__ = check.__name__
        return test
    return decorate


def image_numbers(gallery):
    return [number for start, end in gallery["ranges"] for number in range(start, end + 1)]


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def without_comments(css):
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)

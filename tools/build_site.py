#!/usr/bin/env python3
"""Baut die Website aus ihren Vorlagen: tools/site-src/ -> index.html, galerie.html …

    python3 tools/build_site.py           alle Seiten bauen
    python3 tools/build_site.py --check   nur prüfen, ob die Seiten aktuell sind

Wo was steht:
    Texte               tools/site-src/pages/<Seite>.html
    Kontakt, Titel      tools/site-src/site.json
    Kopf, Fuß, Formular tools/site-src/parts/
    Aussehen, Verhalten assets/css/style.css (Grundlagen: base.css) und assets/js/site.js
    Galeriebilder       assets/img/galeries/galleries.json (große Fassungen: tools/build_images.py)

Vorlagen: {{name}} setzt einen Wert ein, {{> name}} bindet parts/name.html ein.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "tools/site-src"
INCLUDE = re.compile(r"\{\{>\s*([\w-]+)\s*\}\}")
VALUE = re.compile(r"\{\{\s*(\w+)\s*\}\}")
ASSETS = {"base_css": "assets/css/base.css", "style_css": "assets/css/style.css", "site_js": "assets/js/site.js",
          "share_image": "assets/img/og/sabines-herzkueche.jpg"}
THUMB = ('<li><a href="assets/img/galeries/large/{id}/img-{n}.webp" data-lightbox="{key}">'
         '<img src="assets/img/galeries/thumbs/{id}/img-{n}.webp" alt="{title}, Bild {i} von {count}" '
         'width="720" height="540" loading="lazy" decoding="async"></a></li>')


def read(path):
    return path.read_text(encoding="utf-8")


def part(name):
    path = SRC / f"parts/{name}.html"
    if not path.is_file():
        raise SystemExit(f"Baustein fehlt: parts/{name}.html")
    return read(path)


def render(text, values, depth=0):
    if depth > 8:
        raise SystemExit("Einbindungen sind zu tief verschachtelt")
    text = INCLUDE.sub(lambda match: render(part(match.group(1)), values, depth + 1), text)

    def value(match):
        if match.group(1) not in values:
            raise SystemExit(f"Unbekannter Platzhalter {match.group(0)}")
        return str(values[match.group(1)])

    return VALUE.sub(value, text)


def versioned(name):
    """Fingerabdruck an die Adresse hängen: Nach einer Änderung lädt jeder Besucher sofort die neue Datei."""
    content = (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
    return f"{name}?v={hashlib.sha256(content).hexdigest()[:8]}"


def from_root(html):
    """Die 404-Seite erscheint unter jeder unbekannten Adresse, ihre Verweise müssen deshalb ab der Wurzel gelten."""
    html = re.sub(r'\b(href|src)="\./', r'\1="/', html)
    return re.sub(r'\b(href|src)="(?![a-z]+:|[/#])', r'\1="/', html)


def gallery_values(values):
    """Galerien aus dem Manifest: Abschnitte, Sprungmarken und Zahlen für die Teaser der Startseite."""
    out, sections, chips = {}, [], []
    for gallery in json.loads(read(ROOT / "assets/img/galeries/galleries.json"))["galleries"]:
        key = gallery["id"].lower()
        numbers = [n for start, end in gallery["ranges"] for n in range(start, end + 1)]
        local = dict(values, key=key, title=gallery["title"], description=gallery["description"], count=len(numbers))
        local["thumbs"] = "\n".join(
            THUMB.format(id=gallery["id"], key=key, n=n, i=i, title=gallery["title"], count=len(numbers))
            for i, n in enumerate(numbers, 1))
        sections.append(render(part("gallery-section"), local))
        chips.append(f'<a href="#{key}">{gallery["title"]} <span>{len(numbers)}</span></a>')
        out[f"count_{key}"] = len(numbers)
        out[f"cover_{key}"] = f'assets/img/galeries/thumbs/{gallery["id"]}/img-{gallery["cover"]}.webp'
        out[f"about_{key}"] = gallery["description"]
    out.update(gallery_sections="\n".join(sections), gallery_chips="\n".join(chips))
    return out


def build():
    site = json.loads(read(SRC / "site.json"))
    pages = site.pop("pages")
    site.update({name: versioned(path) for name, path in ASSETS.items()})
    site.update(gallery_values(site))
    files = {}
    for page, meta in pages.items():
        at_home = page == "index"
        values = dict(site, page=page, page_title=meta["title"], page_description=meta["description"],
                      home="" if at_home else "./", brand_href="#top" if at_home else "./")
        values["search"] = render(part("search-visible" if at_home else "search-hidden"), values).strip()
        values["main"] = render(read(SRC / f"pages/{page}.html"), values).strip()
        html = render(part("layout"), values)
        files[f"{page}.html"] = from_root(html) if page == "404" else html
    return files


def main(arguments):
    files = build()
    stale = [name for name, content in files.items()
             if not (ROOT / name).is_file() or read(ROOT / name) != content]
    if "--check" in arguments:
        if stale:
            print("Nicht aktuell – bitte python3 tools/build_site.py ausführen:", *stale, sep="\n  ")
        return 1 if stale else 0
    for name in stale:
        (ROOT / name).write_text(files[name], encoding="utf-8")
    print(f"{len(files)} Seiten geprüft, {len(stale)} geschrieben.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

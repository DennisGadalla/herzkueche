#!/usr/bin/env python3
"""Baut die Design-Varianten: tools/variants-src/ -> /variante-N/ und /varianten/.

    python3 tools/build_variants.py              alles bauen
    python3 tools/build_variants.py variante-2   nur eine Variante bauen
    python3 tools/build_variants.py --check      prüfen, ob das Ergebnis aktuell ist

Vorlagen: {{name}} setzt einen Wert ein, {{> name}} bindet name.html ein – zuerst
aus dem Ordner der Variante, sonst aus shared/. Rechtstexte, Galeriebilder und der
Formular-Schlüssel kommen aus den Live-Dateien, damit es nur eine Quelle gibt.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "tools/variants-src"
PAGES = ("index", "galerie", "impressum", "datenschutz")
INCLUDE = re.compile(r"\{\{>\s*([\w-]+)\s*\}\}")
VALUE = re.compile(r"\{\{\s*(\w+)\s*\}\}")
THUMB = ('<li><a href="../assets/img/galeries/large/{id}/img-{n}.webp" data-lightbox="{key}">'
         '<img src="../assets/img/galeries/thumbs/{id}/img-{n}.webp" alt="{title}, Bild {i} von {count}" '
         'width="720" height="540" loading="lazy" decoding="async"></a></li>')
PRELOAD = '<link rel="preload" href="../assets/fonts/{}" as="font" type="font/woff2" crossorigin>'


def read(path):
    return path.read_text(encoding="utf-8")


def partial(name, variant):
    for folder in (SRC / variant, SRC / "shared"):
        if (folder / f"{name}.html").is_file():
            return read(folder / f"{name}.html")
    raise SystemExit(f"Baustein fehlt: {name}.html (für {variant})")


def render(text, values, variant, depth=0):
    if depth > 8:
        raise SystemExit(f"Einbindungen in {variant} sind zu tief verschachtelt")
    text = INCLUDE.sub(lambda match: render(partial(match.group(1), variant), values, variant, depth + 1), text)

    def value(match):
        if match.group(1) not in values:
            raise SystemExit(f"Unbekannter Platzhalter {match.group(0)} in {variant}")
        return str(values[match.group(1)])

    return VALUE.sub(value, text)


def legal_body(name):
    """Der Rechtstext der Live-Seite, ohne deren Rahmen."""
    panel = re.search(r'<div class="legal-panel">(.*?)</div>', read(ROOT / f"{name}.html"), re.S)
    if not panel:
        raise SystemExit(f"Rechtstext in {name}.html nicht gefunden")
    body = re.sub(r'<span class="tag">.*?</span>', "", panel.group(1))
    return re.sub(r"\s*/>", ">", body).strip()


def gallery_values(variant, values):
    """Galerien aus dem Manifest: Abschnitte, Sprungmarken und Zahlen für Teaser."""
    out, sections, chips = {}, [], []
    for gallery in json.loads(read(ROOT / "assets/img/galeries/galleries.json"))["galleries"]:
        key = gallery["id"].lower()
        numbers = [n for start, end in gallery["ranges"] for n in range(start, end + 1)]
        local = dict(values, key=key, title=gallery["title"], description=gallery["description"], count=len(numbers))
        local["thumbs"] = "\n".join(
            THUMB.format(id=gallery["id"], key=key, n=n, i=i, title=gallery["title"], count=len(numbers))
            for i, n in enumerate(numbers, 1))
        sections.append(render(partial("gallery-section", variant), local, variant))
        chips.append(f'<a href="#{key}">{gallery["title"]} <span>{len(numbers)}</span></a>')
        out[f"count_{key}"] = len(numbers)
        out[f"cover_{key}"] = f'../assets/img/galeries/thumbs/{gallery["id"]}/img-{gallery["cover"]}.webp'
        out[f"about_{key}"] = gallery["description"]
    out.update(gallery_sections="\n".join(sections), gallery_chips="\n".join(chips))
    return out


def variants():
    found = sorted(path.name for path in SRC.glob("variante-*") if (path / "meta.json").is_file())
    return {name: json.loads(read(SRC / name / "meta.json")) for name in found}


def build_variant(variant, metas):
    site = json.loads(read(SRC / "shared/site.json"))
    order = list(metas)
    position = order.index(variant)
    key = re.search(r'name="access_key" value="([^"]+)"', read(ROOT / "index.html")).group(1)
    files = {f"{variant}/style.css": read(SRC / variant / "style.css")}
    for page in PAGES:
        values = {k: v for k, v in site.items() if k != "pages"}
        values.update(metas[variant])
        values.update(
            variant=variant, page=page, web3forms_key=key,
            home="" if page == "index" else "index.html",
            page_file="" if page == "index" else f"{page}.html",
            page_title=site["pages"][page]["title"], page_description=site["pages"][page]["description"],
            variant_no=position + 1, variant_count=len(order),
            prev_variant=order[position - 1], next_variant=order[(position + 1) % len(order)],
            font_preloads="\n".join(PRELOAD.format(font) for font in metas[variant].get("preload_fonts", [])),
        )
        values.update(gallery_values(variant, values))
        if page in ("impressum", "datenschutz"):
            values["legal_body"] = legal_body(page)
        source = {"index": "home", "galerie": "galerie"}.get(page, "legal")
        values["main"] = render(partial(source, variant), values, variant)
        files[f"{variant}/{page}.html"] = render(partial("layout", variant), values, variant)
    return files


def build_overview(metas):
    card = read(SRC / "shared/overview-card.html")
    cards = "\n".join(render(card, dict(meta, variant=name, variant_no=number), "shared")
                      for number, (name, meta) in enumerate(metas.items(), 1))
    values = {"variant_cards": cards, "variant_count": len(metas)}
    return {"varianten/index.html": render(read(SRC / "shared/overview.html"), values, "shared"),
            "varianten/style.css": read(SRC / "shared/overview.css")}


def main(arguments):
    check = "--check" in arguments
    wanted = [argument for argument in arguments if not argument.startswith("--")]
    metas = variants()
    files = {} if wanted else build_overview(metas)
    for variant in metas:
        if not wanted or variant in wanted:
            files.update(build_variant(variant, metas))
    stale = [name for name, content in files.items()
             if not (ROOT / name).is_file() or read(ROOT / name) != content]
    if check:
        if stale:
            print("Nicht aktuell – bitte tools/build_variants.py ausführen:", *stale, sep="\n  ")
        return 1 if stale else 0
    for name in stale:
        (ROOT / name).parent.mkdir(parents=True, exist_ok=True)
        (ROOT / name).write_text(files[name], encoding="utf-8")
    print(f"{len(files)} Dateien geprüft, {len(stale)} geschrieben.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

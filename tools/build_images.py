#!/usr/bin/env python3
"""Erzeugt leichte Web-Fassungen aus den Originalbildern (Originale bleiben unberührt).

Aufruf:  python3 tools/build_images.py [--force]
Braucht: Pillow (pip install pillow)
"""
from pathlib import Path
import json
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
IMG = ROOT / "assets/img"
FORCE = "--force" in sys.argv
LARGE_EDGE = 1600  # Großansicht der Galerien: längste Kante in px

# Quadratische Zuschnitte für die Startseite: Name -> (Galerie, Bildnummer, Fokus x/y)
FOOD = {
    "tomatensuppe-garnelen": ("Dining", 38, (0.5, 0.45)),
    "spaghetti-garnelen": ("Herzkueche", 3, (0.5, 0.5)),
    "caprese-pesto": ("Buffets", 13, (0.5, 0.5)),
    "himbeer-dessert": ("Dining", 7, (0.5, 0.42)),
    "bunter-salat": ("Herzkueche", 41, (0.5, 0.5)),
    "paella": ("Buffets", 22, (0.5, 0.28)),  # höher angesetzt: unten rechts steht jemand im Bild
    "kaese-feigen": ("Buffets", 37, (0.5, 0.6)),
    "private-cooking": ("Dining", 18, (0.5, 0.5)),
    "kochkurs-ravioli": ("Herzkueche", 27, (0.5, 0.5)),
    "buffet-vielfalt": ("Buffets", 36, (0.5, 0.5)),
    "supperclub-tafel": ("Dining", 13, (0.5, 0.45)),
}


def is_fresh(target, source):
    return not FORCE and target.is_file() and target.stat().st_mtime >= source.stat().st_mtime


def load(path):
    return ImageOps.exif_transpose(Image.open(path))


def save_webp(image, target, quality):
    target.parent.mkdir(parents=True, exist_ok=True)
    image.save(target, "WEBP", quality=quality, method=6)


def resized(source, target, width, quality=80):
    if is_fresh(target, source):
        return
    image = load(source)
    scale = width / image.width
    if scale < 1:
        image = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
    save_webp(image if image.mode == "RGBA" else image.convert("RGB"), target, quality)


def cropped(source, target, size, focus, quality=72):
    if is_fresh(target, source):
        return
    save_webp(ImageOps.fit(load(source).convert("RGB"), size, Image.LANCZOS, centering=focus), target, quality)


def build_brand():
    logo = IMG / "logo/logo.png"
    resized(logo, IMG / "logo/logo-216.webp", width=216, quality=86)
    build_favicons(logo)


def build_favicons(logo):
    """Pfanne + Herz ohne Schriftzug und Kreisbogen, auf cremefarbenem Grund."""
    targets = {IMG / "logo/favicon-64.png": 64, IMG / "logo/apple-touch-icon.png": 180}
    if all(is_fresh(target, logo) for target in targets):
        return
    source = Image.open(logo).convert("RGBA")
    # Pfanne und Herz sind zusammenhängende Flächen: per Flood-Fill vom Schriftzug und Kreisbogen trennen.
    solid = source.getchannel("A").point(lambda value: 255 if value > 128 else 0)
    for seed in ((330, 345), (395, 200)):  # Pfannenboden, Herz
        ImageDraw.floodfill(solid, seed, 128)
    keep = solid.point(lambda value: 255 if value == 128 else 0).filter(ImageFilter.MaxFilter(5))
    source.putalpha(ImageChops.multiply(source.getchannel("A"), keep))
    emblem = source.crop(source.getbbox())
    for target, size in targets.items():
        canvas = Image.new("RGBA", (size * 4, size * 4), (255, 250, 244, 255))
        inner = round(size * 4 * 0.8)
        scaled = emblem.resize((inner, round(inner * emblem.height / emblem.width)), Image.LANCZOS)
        canvas.alpha_composite(scaled, ((canvas.width - scaled.width) // 2, (canvas.height - scaled.height) // 2))
        target.parent.mkdir(parents=True, exist_ok=True)
        canvas.resize((size, size), Image.LANCZOS).convert("RGB").save(target, "PNG", optimize=True)


def build_people():
    person = IMG / "person"
    for name in ("sabine-1", "sabine-3"):
        resized(person / f"{name}.jpg", person / f"{name}-760.webp", width=760, quality=80)
    resized(person / "sabine-4.jpg", person / "sabine-4-552.webp", width=552, quality=80)
    resized(person / "kuechen-zeitung.webp", person / "kuechen-zeitung-760.webp", width=760, quality=70)


def build_food():
    for slug, (gallery, number, focus) in FOOD.items():
        source = IMG / f"galeries/{gallery}/img-{number}.jpg"
        cropped(source, IMG / f"food/{slug}-480.webp", (480, 480), focus)


def build_gallery_large():
    manifest = json.loads((IMG / "galeries/galleries.json").read_text(encoding="utf-8"))
    for gallery in manifest["galleries"]:
        for start, end in gallery["ranges"]:
            for number in range(start, end + 1):
                source = IMG / f"galeries/{gallery['id']}/img-{number}.jpg"
                target = IMG / f"galeries/large/{gallery['id']}/img-{number}.webp"
                if is_fresh(target, source):
                    continue
                image = load(source).convert("RGB")
                image.thumbnail((LARGE_EDGE, LARGE_EDGE), Image.LANCZOS)
                save_webp(image, target, quality=72)


if __name__ == "__main__":
    build_brand()
    build_people()
    build_food()
    build_gallery_large()
    print("Bilder sind aktuell.")

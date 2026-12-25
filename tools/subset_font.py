#!/usr/bin/env python3
"""Schneidet eine (variable) Schrift auf den deutschen Zeichenvorrat zu und friert Achsen ein.

Aufruf:  python3 tools/subset_font.py QUELLE.woff2 ZIEL.woff2 [achse=wert ...]
Beispiel: python3 tools/subset_font.py fraunces-latin-full-normal.woff2 \\
              assets/fonts/fraunces-soft-560.woff2 wght=560 SOFT=100 WONK=0 opsz=40
Braucht: fonttools, brotli (pip install fonttools brotli)
"""
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

# Basis-Latein, Latin-1 (Umlaute, ß), typografische Zeichen: „ “ ” ‚ ‘ ’ – — … • · € ‹ › ✂ ♥ →
UNICODES = [*range(0x20, 0x7F), *range(0xA0, 0x100), 0x152, 0x153, 0x2013, 0x2014, 0x2018, 0x2019, 0x201A,
            0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x2039, 0x203A, 0x20AC, 0x2192, 0x2665, 0x2702]


def build(source, target, pins):
    font = TTFont(source)
    if pins and "fvar" in font:
        axes = {axis.axisTag for axis in font["fvar"].axes}
        font = instancer.instantiateVariableFont(font, {tag: value for tag, value in pins.items() if tag in axes})
    options = subset.Options()
    options.layout_features = ["kern", "liga", "locl", "mark", "mkmk", "ccmp"]
    options.name_IDs = [1, 2, 3, 4, 6, 13, 14]
    options.flavor = "woff2"
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=UNICODES)
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(target)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    build(sys.argv[1], sys.argv[2], {tag: float(value) for tag, value in (pin.split("=") for pin in sys.argv[3:])})
    print("geschrieben:", sys.argv[2])

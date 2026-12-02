"""Build the Quizby logo files: the "answer row" wordmark as real Inter Tight outlines, plus the bubble mark.

Usage: python logo.py <inter-tight variable woff2> <output folder>
"""
import math
import sys
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SLATE = "#263B52"
CREAM = "#FBF3D9"
VERMILION = "#F86137"
SKY = "#4EC1B4"
SHELL = "#FFFCF2"

WORD = "Quizby"
MARKED = 3  # the z
WEIGHT = 700
TRACKING = -0.02  # em, between letters
BUBBLE_R = 0.105  # em, to the middle of the ring
RING = 0.05  # em, ring stroke
GAP = 0.25  # em, from the baseline to the top of a bubble (clears the y's descender)

font_path, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
out_dir.mkdir(parents=True, exist_ok=True)

font = instancer.instantiateVariableFont(TTFont(font_path), {"wght": WEIGHT})
glyphs = font.getGlyphSet()
cmap = font.getBestCmap()
upm = font["head"].unitsPerEm
hmtx = font["hmtx"]

x = 0.0
letters = []  # (path, centre x)
top = 0.0
descent = 0.0  # how far a letter (the Q's tail) reaches below the baseline
left = None
right = 0.0
for ch in WORD:
    name = cmap[ord(ch)]
    pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
    glyphs[name].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
    bounds = BoundsPen(glyphs)
    glyphs[name].draw(bounds)
    xmin, ymin, xmax, ymax = bounds.bounds
    letters.append((pen.getCommands(), x + (xmin + xmax) / 2))
    top = max(top, ymax)
    descent = max(descent, -ymin)
    left = x + xmin if left is None else left
    right = x + xmax
    x += hmtx[name][0] + TRACKING * upm

r = BUBBLE_R * upm
ring = RING * upm
cy = GAP * upm + r + ring / 2
pad = ring
vb_x = left - pad
vb_y = -top - pad
vb_w = (right - left) + 2 * pad
vb_h = top + cy + r + ring / 2 + 2 * pad


def plain(ink: str, title: str = "Quizby") -> str:
    h = top + descent + 2 * pad
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb_x:.0f} {vb_y:.0f} {vb_w:.0f} {h:.0f}" role="img" aria-label="{title}">',
        f"<title>{title}</title>",
        f'<g fill="{ink}">',
    ]
    parts += [f'<path d="{d}"/>' for d, _ in letters]
    parts.append("</g></svg>")
    return "\n".join(parts) + "\n"


def wordmark(ink: str, marked_fill: str, title: str = "Quizby") -> str:
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb_x:.0f} {vb_y:.0f} {vb_w:.0f} {vb_h:.0f}" role="img" aria-label="{title}">',
        f"<title>{title}</title>",
        f'<g fill="{ink}">',
    ]
    parts += [f'<path d="{d}"/>' for d, _ in letters]
    parts.append("</g>")
    for i, (_, cx) in enumerate(letters):
        fill = marked_fill if i == MARKED else "none"
        parts.append(f'<circle cx="{cx:.0f}" cy="{cy:.0f}" r="{r:.0f}" fill="{fill}" stroke="{ink}" stroke-width="{ring:.0f}"/>')
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def bubble(size: int, ink: str, fill: str, ring_w: float, glint: str | None, tile: str | None = None, tile_r: float = 0) -> str:
    c = size / 2
    rr = size * (0.30 if tile else 0.5) - ring_w / 2
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" role="img" aria-label="Quizby">', "<title>Quizby</title>"]
    if tile:
        parts.append(f'<rect width="{size}" height="{size}" rx="{tile_r}" fill="{tile}"/>')
    parts.append(f'<circle cx="{c}" cy="{c}" r="{rr:.2f}" fill="{fill}" stroke="{ink}" stroke-width="{ring_w}"/>')
    if glint:
        gr = rr * 0.62
        a0, a1 = math.radians(200), math.radians(258)
        x0, y0 = c + gr * math.cos(a0), c + gr * math.sin(a0)
        x1, y1 = c + gr * math.cos(a1), c + gr * math.sin(a1)
        parts.append(f'<path d="M{x0:.2f} {y0:.2f} A{gr:.2f} {gr:.2f} 0 0 1 {x1:.2f} {y1:.2f}" fill="none" stroke="{glint}" stroke-width="{ring_w * 0.8:.2f}" stroke-linecap="round"/>')
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


files = {
    "quizby-logo.svg": wordmark(SLATE, VERMILION),
    "quizby-logo-inverse.svg": wordmark(CREAM, VERMILION),
    "quizby-logo-mono.svg": wordmark(SLATE, SLATE),
    "quizby-logo-mono-inverse.svg": wordmark(CREAM, CREAM),
    "quizby-wordmark-small.svg": plain(SLATE),
    "quizby-wordmark-small-inverse.svg": plain(CREAM),
    "quizby-mark.svg": bubble(64, SLATE, VERMILION, 6, SHELL),
    "quizby-mark-inverse.svg": bubble(64, CREAM, VERMILION, 6, SHELL),
    "favicon.svg": bubble(32, SLATE, VERMILION, 5, None),
    "app-icon.svg": bubble(512, SLATE, VERMILION, 34, SHELL, tile=SKY, tile_r=116),
}
for name, svg in files.items():
    (out_dir / name).write_text(svg, encoding="utf-8")
    print(name, len(svg))
print("viewBox", f"{vb_x:.0f} {vb_y:.0f} {vb_w:.0f} {vb_h:.0f}", "upm", upm, "ratio", round(vb_w / vb_h, 3))

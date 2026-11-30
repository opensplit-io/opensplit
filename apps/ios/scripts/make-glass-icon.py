#!/usr/bin/env python3
"""Builds the iOS app icon as an Icon Composer document: OpenSplit/AppIcon.icon.

    python3 scripts/make-glass-icon.py            (run from apps/ios)
    python3 scripts/make-glass-icon.py --preview  (also renders PNGs to $TMPDIR/opensplit-icon)
    python3 scripts/make-glass-icon.py --mark     (also writes the in-app BrandMark image)

The mark is a stylized banana, cut in two by a slanted gap (the "split"), on
pure black. It is drawn as separate layers so Liquid Glass lights each one:

  1. lines.svg   a thin ridge along each half, like the lines on a feather
  2. stem.svg    the stem and the dark tip
  3. left.svg / right.svg   the two halves, banana-yellow gradient glass
  4. rim.svg     the black tile with a yellow glow along its rounded edge

The approach (and the rim) follows diode's apple/scripts/make-glass-icon.py.
iOS renders the glass itself from this file: the moving specular edge, the
frosted depth, and the Dark, Clear and Tinted Home Screen styles. Older iOS
versions get flat images that Xcode makes from the same file at build time.

Every shape is plain filled polygons (no strokes, clips or filters), because
Icon Composer only takes simple SVG.
"""
import json
import math
import os
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent.parent
ICON = HERE / "OpenSplit" / "AppIcon.icon"
ASSETS = ICON / "Assets"
MARK_SET = HERE / "OpenSplit" / "Assets.xcassets" / "BrandMark.imageset"
ICTOOL = ("/Applications/Xcode.app/Contents/Applications/Icon Composer.app"
          "/Contents/Executables/ictool")

CANVAS = 1024
YELLOW_LIGHT = "#ffe45c"
YELLOW_DEEP = "#f5b300"
RIDGE = "#b98300"
STEM_LIGHT = "#8c7a25"
STEM_DARK = "#4a3f12"
TIP = "#3a2c10"
RIM_EDGE = "#9a760e"

Point = tuple[float, float]


# ------------------------------------------------------------------ geometry

def cubic(p0: Point, c1: Point, c2: Point, p3: Point, n: int) -> list[Point]:
    out = []
    for i in range(n):
        t = i / n
        u = 1 - t
        out.append((u**3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t**3 * p3[0],
                    u**3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t**3 * p3[1]))
    return out


# The banana lying like a smile (y down), drawn on the 1024 grid, then turned
# and fitted below. Outer = the long bottom edge, inner = the short top edge.
OUTER = (cubic((210, 410), (250, 650), (400, 770), (540, 770), 120)
         + cubic((540, 770), (700, 770), (820, 640), (836, 390), 120))
INNER = (cubic((808, 368), (780, 548), (672, 580), (540, 580), 120)
         + cubic((540, 580), (412, 580), (300, 520), (238, 392), 120))
LEFT_CAP = cubic((238, 392), (226, 380), (204, 392), (210, 410), 12)
OUTLINE = OUTER + [(836, 390)] + INNER + LEFT_CAP

# The cut: a slanted line through the middle; each half stops GAP/2 short of it.
CUT_POINT = (548, 676)
CUT_ANGLE = math.radians(14)
CUT_NORMAL = (math.cos(CUT_ANGLE), math.sin(CUT_ANGLE))
GAP = 30


def side(p: Point, offset: float) -> float:
    return (p[0] - CUT_POINT[0]) * CUT_NORMAL[0] + (p[1] - CUT_POINT[1]) * CUT_NORMAL[1] - offset


def clip(poly: list[Point], keep_left: bool, gap: float) -> list[Point]:
    """Sutherland-Hodgman against one half-plane (the cut crosses the banana once)."""
    offset = -gap / 2 if keep_left else gap / 2
    inside = (lambda p: side(p, offset) <= 0) if keep_left else (lambda p: side(p, offset) >= 0)
    out: list[Point] = []
    for i, cur in enumerate(poly):
        prev = poly[i - 1]
        a, b = side(prev, offset), side(cur, offset)
        if inside(cur):
            if not inside(prev):
                t = a / (a - b)
                out.append((prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])))
            out.append(cur)
        elif inside(prev):
            t = a / (a - b)
            out.append((prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])))
    return out


def ribbon(points: list[Point], width: float) -> list[Point]:
    """A thin filled band along a polyline, tapered to points at both ends."""
    left, right = [], []
    n = len(points)
    for i, p in enumerate(points):
        a = points[max(i - 1, 0)]
        b = points[min(i + 1, n - 1)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy) or 1
        nx, ny = -dy / length, dx / length
        w = width / 2 * math.sin(math.pi * i / (n - 1)) ** 0.6
        left.append((p[0] + nx * w, p[1] + ny * w))
        right.append((p[0] - nx * w, p[1] - ny * w))
    return left + right[::-1]


def ellipse(c: Point, rx: float, ry: float, angle: float, n: int = 28) -> list[Point]:
    ca, sa = math.cos(angle), math.sin(angle)
    return [(c[0] + rx * math.cos(t) * ca - ry * math.sin(t) * sa,
             c[1] + rx * math.cos(t) * sa + ry * math.sin(t) * ca)
            for t in (2 * math.pi * i / n for i in range(n))]


# Halves.
LEFT = clip(OUTLINE, True, GAP)
RIGHT = clip(OUTLINE, False, GAP)

# Ridge lines: a line a little above the middle of the banana, along its length.
outer_lr = OUTER
inner_lr = INNER[::-1]
MID = [(o[0] * 0.42 + i[0] * 0.58, o[1] * 0.42 + i[1] * 0.58)
       for o, i in zip(outer_lr[22:-22], inner_lr[22:-22])]
LINE_GAP = GAP + 60
mid_left = [p for p in MID if side(p, -LINE_GAP / 2) <= 0]
mid_right = [p for p in MID if side(p, LINE_GAP / 2) >= 0]
RIDGES = [ribbon(mid_left, 14), ribbon(mid_right, 14)]

# Stem at the right end (leaning back over the fruit), and the dark tip at the left end.
_d = (-0.05, -1.0)
_p = (1.0, -0.05)
_b = (822, 380)


def _at(along: float, across: float) -> Point:
    return (_b[0] + _d[0] * along + _p[0] * across, _b[1] + _d[1] * along + _p[1] * across)


STEM = [_at(0, -20), _at(0, 20), _at(70, 15), _at(84, 11), _at(88, 0), _at(84, -11), _at(70, -15)]
TIP_SHAPE = ellipse((216, 404), 18, 13, math.radians(-55))

# Turn the whole mark so it lies on a diagonal, then fit it: sized by its
# bounding box, centred on its area (a crescent's box is mostly empty).
TURN = math.radians(-32)
ALL = OUTLINE + STEM
SIZE = 650


def _turn(p: Point) -> Point:
    x, y = p[0] - 512, p[1] - 512
    return (x * math.cos(TURN) - y * math.sin(TURN), x * math.sin(TURN) + y * math.cos(TURN))


def _centroid(poly: list[Point]) -> Point:
    a = cx = cy = 0.0
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]
        cross = p[0] * q[1] - q[0] * p[1]
        a += cross
        cx += (p[0] + q[0]) * cross
        cy += (p[1] + q[1]) * cross
    return (cx / (3 * a), cy / (3 * a))


_turned = [_turn(p) for p in ALL]
_minx, _maxx = min(p[0] for p in _turned), max(p[0] for p in _turned)
_miny, _maxy = min(p[1] for p in _turned), max(p[1] for p in _turned)
_scale = SIZE / max(_maxx - _minx, _maxy - _miny)
_box = ((_minx + _maxx) / 2, (_miny + _maxy) / 2)
_area = _centroid([_turn(p) for p in OUTLINE])
# Halfway between the box centre and the area centre looks balanced.
_cx, _cy = (_box[0] + _area[0]) / 2, (_box[1] + _area[1]) / 2


def place(poly: list[Point]) -> str:
    pts = []
    for p in poly:
        x, y = _turn(p)
        pts.append(f"{512 + (x - _cx) * _scale:.1f},{512 + (y - _cy) * _scale:.1f}")
    return "M" + " L".join(pts) + " Z"


# ------------------------------------------------------------------ layers

def svg(body: str, defs: str = "") -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{CANVAS}" height="{CANVAS}" '
            f'viewBox="0 0 {CANVAS} {CANVAS}">'
            f'{"<defs>" + defs + "</defs>" if defs else ""}{body}</svg>\n')


# One gradient over the whole canvas, so the two halves read as one banana.
YELLOW = ('<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="250" y1="230" x2="780" y2="800">'
          f'<stop offset="0" stop-color="{YELLOW_LIGHT}"/><stop offset="1" stop-color="{YELLOW_DEEP}"/>'
          '</linearGradient>')
STEM_FILL = ('<linearGradient id="s" gradientUnits="userSpaceOnUse" x1="700" y1="150" x2="820" y2="330">'
             f'<stop offset="0" stop-color="{STEM_LIGHT}"/><stop offset="1" stop-color="{STEM_DARK}"/>'
             '</linearGradient>')


def rim_svg(edge: str = RIM_EDGE, depth: float = 120, steps: int = 36, corner: float = 232) -> str:
    """The tile: a yellow glow along the icon's edge, fading to black inside.

    Nested rounded rectangles of translucent black over the edge colour, so the
    glow follows the rounded edge evenly (diode's rim, in yellow).
    """
    alpha = 1 - 0.015 ** (1 / steps)
    rects = []
    for i in range(steps):
        inset = 3 + depth * (i / (steps - 1)) ** 1.5
        size = CANVAS - 2 * inset
        r = max(0.0, corner - inset * 0.9)
        rects.append(f'<rect x="{inset:.1f}" y="{inset:.1f}" width="{size:.1f}" height="{size:.1f}" '
                     f'rx="{r:.1f}" fill="#000000" fill-opacity="{alpha:.4f}"/>')
    return svg(f'<rect width="{CANVAS}" height="{CANVAS}" fill="{edge}"/>{"".join(rects)}')


LAYERS = {
    "left.svg": svg(f'<path fill="url(#g)" d="{place(LEFT)}"/>', YELLOW),
    "right.svg": svg(f'<path fill="url(#g)" d="{place(RIGHT)}"/>', YELLOW),
    "lines.svg": svg("".join(f'<path fill="{RIDGE}" d="{place(r)}"/>' for r in RIDGES)),
    "stem.svg": svg(f'<path fill="url(#s)" d="{place(STEM)}"/><path fill="{TIP}" d="{place(TIP_SHAPE)}"/>',
                    STEM_FILL),
    "rim.svg": rim_svg(),
}

BLACK = {"solid": "srgb:0.00000,0.00000,0.00000,1.00000"}

ICON_JSON = {
    "fill": BLACK,
    "fill-specializations": [{"appearance": "dark", "value": BLACK}],
    # Front to back.
    "groups": [
        {
            # The ridge lines: faint frosted glass on top of the fruit.
            "name": "Lines",
            "layers": [{"name": "Lines", "image-name": "lines.svg", "glass": True, "opacity": 0.55}],
            "lighting": "individual",
            "specular": True,
            "shadow": {"kind": "none", "opacity": 0},
            "translucency": {"enabled": True, "value": 0.4},
        },
        {
            "name": "Stem",
            "layers": [{"name": "Stem", "image-name": "stem.svg", "glass": True}],
            "lighting": "individual",
            "specular": True,
            "shadow": {"kind": "neutral", "opacity": 0.5},
            "translucency": {"enabled": True, "value": 0.15},
        },
        {
            # The two halves, lit separately so each catches its own rim of
            # light, and the gap between them reads as the split. Their
            # chromatic shadow throws a yellow glow onto the black.
            "name": "Banana",
            "layers": [
                {"name": "Left", "image-name": "left.svg", "glass": True},
                {"name": "Right", "image-name": "right.svg", "glass": True},
            ],
            "lighting": "individual",
            "specular": True,
            "shadow": {"kind": "layer-color", "opacity": 1},
            "translucency": {"enabled": True, "value": 0.2},
        },
        {
            "name": "Rim",
            "layers": [{"name": "Rim", "image-name": "rim.svg", "glass": True}],
            "lighting": "combined",
            "specular": True,
            "shadow": {"kind": "none", "opacity": 0},
            "translucency": {"enabled": False, "value": 0},
        },
    ],
    "supported-platforms": {"squares": "shared"},
}

RENDITIONS = ["Default", "Dark", "ClearLight", "ClearDark", "TintedLight", "TintedDark"]


def write() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    for old in ASSETS.glob("*.svg"):
        if old.name not in LAYERS:
            old.unlink()
    for name, body in LAYERS.items():
        (ASSETS / name).write_text(body)
    (ICON / "icon.json").write_text(json.dumps(ICON_JSON, indent=2) + "\n")
    print(f"wrote {ICON.relative_to(HERE)}")


def render(rendition: str, dest: pathlib.Path, size: int) -> None:
    args = [ICTOOL, str(ICON), "--export-image", "--output-file", str(dest),
            "--platform", "iOS", "--rendition", rendition,
            "--width", str(size), "--height", str(size), "--scale", "1"]
    if rendition.startswith("Tinted"):
        args += ["--tint-color", "0.13", "--tint-strength", "0.75"]
    subprocess.run(args, check=True, capture_output=True)


def preview() -> None:
    out = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / "opensplit-icon"
    out.mkdir(parents=True, exist_ok=True)
    for r in RENDITIONS:
        render(r, out / f"{r}.png", 1024)
        print(f"rendered {out / (r + '.png')}")


def mark() -> None:
    """The icon as a flat image, for the sign-in screen."""
    MARK_SET.mkdir(parents=True, exist_ok=True)
    for scale in (1, 2, 3):
        render("Dark", MARK_SET / f"mark@{scale}x.png", 96 * scale)
    (MARK_SET / "Contents.json").write_text(json.dumps({
        "images": [{"filename": f"mark@{s}x.png", "idiom": "universal", "scale": f"{s}x"} for s in (1, 2, 3)],
        "info": {"author": "xcode", "version": 1},
    }, indent=2) + "\n")
    print(f"wrote {MARK_SET.relative_to(HERE)}")


if __name__ == "__main__":
    write()
    if "--preview" in sys.argv:
        preview()
    if "--mark" in sys.argv:
        mark()

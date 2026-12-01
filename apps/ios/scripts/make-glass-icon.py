#!/usr/bin/env python3
"""Builds the iOS app icon as an Icon Composer document: OpenSplit/AppIcon.icon.

    python3 scripts/make-glass-icon.py            (run from apps/ios)
    python3 scripts/make-glass-icon.py --preview  (also renders PNGs to $TMPDIR/opensplit-icon)
    python3 scripts/make-glass-icon.py --mark     (also writes the in-app BrandMark image)
    python3 scripts/make-glass-icon.py --web      (also writes the web favicon and icons)
    python3 scripts/make-glass-icon.py --android  (also writes the Android launcher icon and mark)

The mark is a stylized banana on pure black, in the manner of the Robinhood
feather: one clean silhouette, one gradient, and hollow lines that cut it into
facets. The stem and the tip are cut off by the same hollow line, so the fruit
reads as "split". Layers, so Liquid Glass lights each one separately:

  1. body.svg   the fruit: yellow gradient, with tapered hollow ridge lines
  2. ends.svg   the stem and the tip, cut off by a thin gap
  3. rim.svg    the black tile with a yellow glow along its rounded edge

The shape is a curved spine with a half-width at every point along it (like
a brush stroke), so both edges stay smooth and the proportions are easy to
tune. Proportions come from simple banana outlines: about 4.2 times as long
as it is wide, widest a little past the middle, a blunt rounded tip, a narrow
neck, and a short stem that bends less than the fruit.

The approach (and the rim) follows diode's apple/scripts/make-glass-icon.py.
iOS renders the glass itself from this file: the moving specular edge, the
frosted depth, and the Dark, Clear and Tinted Home Screen styles.
Every shape is plain filled paths (no strokes, clips or filters), because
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
YELLOW_LIGHT = "#fff27a"
YELLOW_MID = "#ffd52e"
YELLOW_DEEP = "#f0a800"
STEM_LIGHT = "#a08a2a"
STEM_DARK = "#5a4a14"

Point = tuple[float, float]

# ------------------------------------------------------------------ the banana, in length units (spine = 1)

N = 600                 # samples along the spine
BODY_TURN = 96          # degrees the fruit bends from tip to neck
STEM_TURN = 8           # the stem bends much less
NECK = 0.83             # where the fruit ends and the stem begins (fraction of the spine)
WIDTH = 0.122           # half-width at the widest point
WIDEST = 0.56           # where along the fruit it is widest
STEM_W = 0.034          # half-width of the stem and of the blunt tip
GAP = 0.016             # width of every hollow line
TIP_CUT = 0.045         # where the dark tip is cut off
ROTATE = 11             # turn of the whole mark (degrees, clockwise): the stem at the top
SIZE = 666              # the mark's longer side on the 1024 canvas
NUDGE = (14, 14)        # optical centring on the 1024 canvas: right, down

# Hollow ridge lines: (position across the fruit, -1 inner edge .. +1 outer back,
# start and end along the spine, half-width).
RIDGES = [
    (0.30, 0.13, 0.76, GAP / 2),
    (-0.28, 0.24, 0.66, GAP / 2),
]


def half_width(t: float) -> float:
    """Half-width along the spine; t < 0 and t > 1 are the round end caps."""
    if t < 0:                                    # the tip: a round cap
        return STEM_W * math.sqrt(max(0.0, 1 - (t / STEM_W) ** 2))
    if t <= NECK:
        u = t / NECK
        b = 0.85                                 # how quickly it narrows into the neck
        a = WIDEST / (1 - WIDEST) * b            # puts the widest point at WIDEST
        peak = WIDEST ** a * (1 - WIDEST) ** b
        bulge = (u ** a) * ((1 - u) ** b) / peak
        return STEM_W + (WIDTH - STEM_W) * bulge
    if t <= 1:                                   # the stem, slightly thinner at its end
        v = (t - NECK) / (1 - NECK)
        return STEM_W * (1 - 0.12 * v)
    end = STEM_W * 0.88                          # the stem's end: a short round cap
    d = (t - 1) / (end * 0.6)
    return end * math.sqrt(max(0.0, 1 - d * d))


def heading_rate(t: float) -> float:
    """How fast the spine turns (radians per length unit) at t."""
    if t <= NECK:
        return math.radians(BODY_TURN) / NECK
    return math.radians(STEM_TURN) / (1 - NECK)


# The spine: integrate the heading from the tip. t runs a little past 0 and 1 for the caps.
T0, T1 = -STEM_W, 1 + STEM_W * 0.88 * 0.6
SPINE: list[tuple[float, Point, float]] = []     # (t, point, heading)
_x = _y = 0.0
_h = 0.0
_dt = (T1 - T0) / N
for _i in range(N + 1):
    _t = T0 + _i * _dt
    SPINE.append((_t, (_x, _y), _h))
    _h -= heading_rate(min(max(_t, 0.0), 1.0)) * _dt     # turn counterclockwise (y down)
    _x += math.cos(_h) * _dt
    _y += math.sin(_h) * _dt


def at(t: float, s: float) -> Point:
    """The point at spine position t, across-offset s (-1 inner .. +1 outer, of the half-width)."""
    i = min(N, max(0, round((t - T0) / _dt)))
    _, (x, y), h = SPINE[i]
    nx, ny = math.sin(h), -math.cos(h)           # unit normal, pointing to the outer back
    w = half_width(t) * s
    return (x - nx * w, y - ny * w)


def samples(ta: float, tb: float, n: int) -> list[float]:
    return [ta + (tb - ta) * i / n for i in range(n + 1)]


def piece(ta: float, tb: float) -> list[Point]:
    """The outline of the fruit between ta and tb: along the back, then the inner edge back."""
    n = max(8, int((tb - ta) / _dt))
    ts = samples(ta, tb, n)
    return [at(t, 1) for t in ts] + [at(t, -1) for t in reversed(ts)]


def slot(s0: float, ta: float, tb: float, half: float) -> list[Point]:
    """A hollow line along the fruit, tapered to points at both ends, constant width in the middle."""
    ts = samples(ta, tb, 160)
    upper, lower = [], []
    for t in ts:
        k = (t - ta) / (tb - ta)
        taper = min(1.0, math.sin(math.pi * k) * 2.2) ** 0.8
        ds = half * taper / half_width(t)
        upper.append(at(t, s0 + ds))
        lower.append(at(t, s0 - ds))
    return upper + list(reversed(lower))


g = GAP / 2
TIP = piece(T0, TIP_CUT - g)
BODY = piece(TIP_CUT + g, NECK - 0.015 - g)
STEM = piece(NECK - 0.015 + g, T1)
SLOTS = [slot(*r) for r in RIDGES]

# ------------------------------------------------------------------ placing it on the canvas

_rot = math.radians(ROTATE)


def _turn(p: Point) -> Point:
    return (p[0] * math.cos(_rot) - p[1] * math.sin(_rot), p[0] * math.sin(_rot) + p[1] * math.cos(_rot))


def _centroid(poly: list[Point]) -> Point:
    a = cx = cy = 0.0
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]
        cross = p[0] * q[1] - q[0] * p[1]
        a += cross
        cx += (p[0] + q[0]) * cross
        cy += (p[1] + q[1]) * cross
    return (cx / (3 * a), cy / (3 * a))


_all = [_turn(p) for p in TIP + BODY + STEM]
_minx, _maxx = min(p[0] for p in _all), max(p[0] for p in _all)
_miny, _maxy = min(p[1] for p in _all), max(p[1] for p in _all)
_scale = SIZE / max(_maxx - _minx, _maxy - _miny)
_box = ((_minx + _maxx) / 2, (_miny + _maxy) / 2)
_area = _centroid([_turn(p) for p in BODY])
# Halfway between the box centre and the area centre: a crescent's box is mostly empty.
_cx, _cy = (_box[0] * 0.55 + _area[0] * 0.45), (_box[1] * 0.55 + _area[1] * 0.45)


def canvas(p: Point) -> Point:
    x, y = _turn(p)
    return (512 + NUDGE[0] + (x - _cx) * _scale, 512 + NUDGE[1] + (y - _cy) * _scale)


def path(*polys: list[Point]) -> str:
    out = []
    for poly in polys:
        pts = [canvas(p) for p in poly]
        out.append("M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + " Z")
    return " ".join(out)


# ------------------------------------------------------------------ layers

def svg(body: str, defs: str = "") -> str:
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{CANVAS}" height="{CANVAS}" '
            f'viewBox="0 0 {CANVAS} {CANVAS}">'
            f'{"<defs>" + defs + "</defs>" if defs else ""}{body}</svg>\n')


def gradient(gid: str, a: Point, b: Point, stops: list[tuple[float, str]]) -> str:
    (x1, y1), (x2, y2) = canvas(a), canvas(b)
    return (f'<linearGradient id="{gid}" gradientUnits="userSpaceOnUse" '
            f'x1="{x1:.0f}" y1="{y1:.0f}" x2="{x2:.0f}" y2="{y2:.0f}">'
            + "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
            + '</linearGradient>')


# The fruit's gradient runs from its inner edge (light) across to its back (deep),
# at the widest point, so it reads as a rounded form.
_mid = WIDEST * NECK
BODY_FILL = gradient("g", at(_mid, -1.6), at(_mid, 1.2),
                     [(0, YELLOW_LIGHT), (0.45, YELLOW_MID), (1, YELLOW_DEEP)])
ENDS_FILL = gradient("s", at(1.0, -1.5), at(0.0, 1.5), [(0, STEM_LIGHT), (1, STEM_DARK)])


GLOW = "#ffc21a"        # the colour the tile glows


def rim_svg(color: str = GLOW, corner: float = 232) -> str:
    """The tile: black, lit from below in banana yellow (Bridge's and Robinhood's look).

    A medium light along the bottom quarter, brighter in the two bottom
    corners, rising a little way up the sides, and only a faint touch at the
    top corners. Nested rounded rectangles of translucent black then pull the
    light back to the rounded edge, because Icon Composer takes no SVG
    filters or masks. Port of glowBody() in bridge's
    packages/shared/src/logo/logoArt.ts.
    """
    S = CANVAS

    def stop(offset: float, opacity: float) -> str:
        return f'<stop offset="{offset}" stop-color="{color}" stop-opacity="{opacity:.3f}"/>'

    def radial(gid: str, cx: float, cy: float, r: float, o: float) -> str:
        return (f'<radialGradient id="{gid}" cx="{cx}" cy="{cy}" r="{r}" gradientUnits="userSpaceOnUse">'
                + stop(0, o) + stop(0.5, o * 0.35) + stop(1, 0) + '</radialGradient>')

    def oval(gid: str, cx: float, w: float, h: float, o: float) -> str:
        # A tall, narrow oval centred on a bottom corner: the light rising up a side.
        return (f'<radialGradient id="{gid}" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" '
                f'gradientTransform="matrix({w:.2f} 0 0 {h:.2f} {cx} {S})">'
                + stop(0, o) + stop(0.45, o * 0.45) + stop(1, 0) + '</radialGradient>')

    bottom = 0.26           # the medium light along the bottom edge
    rise = S * 0.30         # it fades out about a quarter of the way up
    defs = (f'<linearGradient id="bot" x1="0" y1="{S}" x2="0" y2="{S - rise:.1f}" gradientUnits="userSpaceOnUse">'
            + stop(0, bottom) + stop(0.45, bottom * 0.4) + stop(1, 0) + '</linearGradient>'
            + oval("sl", 0, S * 0.30, S * 0.62, 0.36)
            + oval("sr", S, S * 0.30, S * 0.62, 0.36)
            + radial("cbl", 0, S, 600, 0.95)
            + radial("cbr", S, S, 600, 0.95)
            + radial("tl", 0, 0, 420, 0.07)
            + radial("tr", S, 0, 420, 0.07))
    fills = "".join(f'<rect width="{S}" height="{S}" fill="url(#{g})"/>'
                    for g in ("bot", "sl", "sr", "cbl", "cbr", "tl", "tr"))
    steps, depth = 36, 165
    alpha = 1 - 0.17 ** (1 / steps)
    band = []
    for i in range(steps):
        inset = 2 + depth * (i / (steps - 1)) ** 1.6
        size = S - 2 * inset
        r = max(0.0, corner - inset * 0.9)
        band.append(f'<rect x="{inset:.1f}" y="{inset:.1f}" width="{size:.1f}" height="{size:.1f}" '
                    f'rx="{r:.1f}" fill="#000" fill-opacity="{alpha:.4f}"/>')
    return svg(f'<rect width="{S}" height="{S}" fill="#000"/>{fills}{"".join(band)}', defs)


LAYERS = {
    # The ridge lines are holes in the fruit (even-odd fill), so they are true hollows.
    "body.svg": svg(f'<path fill="url(#g)" fill-rule="evenodd" d="{path(BODY, *SLOTS)}"/>', BODY_FILL),
    "ends.svg": svg(f'<path fill="url(#s)" d="{path(STEM, TIP)}"/>', ENDS_FILL),
    "rim.svg": rim_svg(),
}

BLACK = {"solid": "srgb:0.00000,0.00000,0.00000,1.00000"}

ICON_JSON = {
    "fill": BLACK,
    "fill-specializations": [{"appearance": "dark", "value": BLACK}],
    # Front to back.
    "groups": [
        {
            # The fruit: yellow glass. Its chromatic shadow throws a yellow glow
            # onto the black, and the specular edge runs along the outline and
            # into every hollow line.
            "name": "Banana",
            "layers": [{"name": "Body", "image-name": "body.svg", "glass": True}],
            "lighting": "individual",
            "specular": True,
            "shadow": {"kind": "layer-color", "opacity": 1},
            "translucency": {"enabled": True, "value": 0.2},
        },
        {
            "name": "Ends",
            "layers": [{"name": "Ends", "image-name": "ends.svg", "glass": True}],
            "lighting": "individual",
            "specular": True,
            "shadow": {"kind": "neutral", "opacity": 0.5},
            "translucency": {"enabled": True, "value": 0.15},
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


WEB = HERE.parent / "web" / "public"
# The web's icons, rendered from this same document with the glass: the
# favicon, the iOS home screen icon, the PWA icons and the landing page image.
WEB_ICONS = [(64, "favicon-64.png"), (180, "apple-touch-icon.png"), (192, "icon-192.png"), (512, "icon-512.webp")]


def web() -> None:
    """The glass render as PNG, or WebP for the large one (a 512 PNG of the glass is ~800 KB).

    WebP needs cwebp (brew install webp).
    """
    for size, name in WEB_ICONS:
        dest = WEB / name
        if name.endswith(".webp"):
            tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / f"opensplit-{size}.png"
            render("Default", tmp, size)
            subprocess.run(["cwebp", "-quiet", "-q", "88", "-alpha_q", "100", str(tmp), "-o", str(dest)], check=True)
        else:
            render("Default", dest, size)
        print(f"wrote apps/web/public/{name}")


ANDROID_RES = HERE.parent / "android" / "app" / "src" / "main" / "res"
ANDROID_DENSITIES = [("mdpi", 1.0), ("hdpi", 1.5), ("xhdpi", 2.0), ("xxhdpi", 3.0), ("xxxhdpi", 4.0)]


def webp(rendition: str, dest: pathlib.Path, size: int) -> None:
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / f"opensplit-{size}-{dest.stem}.png"
    render(rendition, tmp, size)
    subprocess.run(["cwebp", "-quiet", "-q", "90", "-alpha_q", "100", str(tmp), "-o", str(dest)], check=True)


def android_path(*polys: list[Point]) -> str:
    """Path data on Android's 108 dp adaptive-icon grid: the 1024 tile is the visible 72 dp in the middle."""
    out = []
    for poly in polys:
        pts = [canvas(p) for p in poly]
        out.append("M" + " L".join(f"{18 + x * 72 / CANVAS:.2f},{18 + y * 72 / CANVAS:.2f}" for x, y in pts) + " Z")
    return " ".join(out)


def android() -> None:
    """The Android launcher icon and in-app mark, from this same document.

    An adaptive icon: a black background, and the glass render (banana, glow
    and rim) as the foreground, inset so the 1024 tile fills the visible 72 dp.
    The monochrome layer (Android 13 themed icons) is the banana's silhouette
    as a vector. Needs cwebp (brew install webp).
    """
    for name, scale in ANDROID_DENSITIES:
        folder = ANDROID_RES / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        webp("Default", folder / "ic_launcher_art.webp", round(72 * scale))
    drawable = ANDROID_RES / "drawable"
    drawable.mkdir(parents=True, exist_ok=True)
    (drawable / "ic_launcher_foreground.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Generated by apps/ios/scripts/make-glass-icon.py (android flag). Do not edit. -->\n"
        '<inset xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:drawable="@mipmap/ic_launcher_art"\n'
        '    android:inset="16.6667%" />\n')
    (drawable / "ic_launcher_monochrome.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Generated by apps/ios/scripts/make-glass-icon.py (android flag). Do not edit. -->\n"
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="108dp" android:height="108dp"\n'
        '    android:viewportWidth="108" android:viewportHeight="108">\n'
        f'    <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="{android_path(BODY, *SLOTS)}" />\n'
        f'    <path android:fillColor="#FFFFFFFF" android:pathData="{android_path(STEM, TIP)}" />\n'
        "</vector>\n")
    anydpi = ANDROID_RES / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    (anydpi / "ic_launcher.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Generated by apps/ios/scripts/make-glass-icon.py (android flag). Do not edit. -->\n"
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '    <background android:drawable="@color/ic_launcher_background" />\n'
        '    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n'
        '    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n'
        "</adaptive-icon>\n")
    nodpi = ANDROID_RES / "drawable-nodpi"
    nodpi.mkdir(parents=True, exist_ok=True)
    webp("Default", nodpi / "brand_mark.webp", 512)
    print("wrote the Android launcher icon and brand mark")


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
    if "--web" in sys.argv:
        web()
    if "--android" in sys.argv:
        android()

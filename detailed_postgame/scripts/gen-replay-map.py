"""Images for the MATCH REPLAY page (pak11): the dl_midtown blockout as height levels, the ground, the ziplines and
the nav icon. pg_replay.js stacks them as 3D panels (walls: many copies of a level's footprint at rising heights;
roofs: one panel per level at its top), so the map is real 3D at any camera angle without a custom shader: the
LAYERS mode (SHADER mode draws gen-replay-volume.py's layers with interiors).

Sources (tracked, so the build never needs test/):
  detailed_postgame/art/replay_levels.png  8-bit level per pixel (0 = street), 1024 x 1024 over the minimap square
                                           (world x, y in [-10752, 10752], row 0 = north). Made once from the 3D
                                           minimap's height field with --from-heights (the same clean blockout as
                                           test/minimap3d_shader/generate_city.py: BAND-unit levels, 9 x 9 median,
                                           each level closed and opened, pieces under MIN_PX dropped, nested).
                                           --open-indoors then takes the roofs off the rooms: every roofed piece of
                                           the stock minimap's walkable floor (alpha > 0.5, eroded INDOOR_ERODE px)
                                           becomes street, unless it touches a lane (LANE_KEEP_PX around a zipline)
                                           or a bridge buff (BRIDGE_KEEP): those are bridges and overpasses, decks
                                           one walks on, not rooms. Pieces under MIN_PX go (needs the stock minimap
                                           image; run it on the levels from --from-heights).
  detailed_postgame/art/replay_indoors.png the opened rooms (255), written by --open-indoors; rp_ground tints them.
  detailed_postgame/art/replay_lanes.json  zipline polylines (world x, y) and colours, from deadlock-api's map
                                           (https://api.deadlock-api.com/v1/assets/map); --fetch-lanes refreshes it.

Output: detailed_postgame/panorama/images/detailed_postgame/replay/*.png + .vtex (PNG passthrough, like the stock
Panorama images) and the REPLAY-ART block in scripts/detailed_postgame/pg_replay.js (each image's crop box, so a
small tower level loads a small texture).
  rp_wall_KK  level >= KK, white (pg_replay.js tints each copy with wash-color); anti-aliased
  rp_roof_KK  level == KK: roof colour, darker where taller neighbours close in, a white line where it drops to a
              lower level (the 3D minimap's look: dark blockout, white edges)
  rp_ground   the street plate inside the map outline, darker beside tall buildings, the opened rooms lighter
  rp_lanes    the three ziplines with a soft glow
  rp_nav      the nav button's icon: a replay arrow round a play triangle
Usage: py detailed_postgame/scripts/gen-replay-map.py [--from-heights] [--open-indoors] [--fetch-lanes]
"""
import json
import os
import re
import sys
import urllib.request

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
MODULE = os.path.dirname(HERE)
ROOT = os.path.dirname(MODULE)
ART = os.path.join(MODULE, "art")
OUT = os.path.join(MODULE, "panorama", "images", "detailed_postgame", "replay")
JS = os.path.join(MODULE, "panorama", "scripts", "detailed_postgame", "pg_replay.js")
HEIGHTS = os.path.join(ROOT, "test", "minimap3d_massing", "preview", "height_final_2048.npy")
LEVELS_PNG = os.path.join(ART, "replay_levels.png")
INDOORS_PNG = os.path.join(ART, "replay_indoors.png")
STOCK_MINIMAP = os.path.join(ROOT, ".tmp", "stockmm", "panorama", "images", "minimap", "base", "minimap_midtown_mid_psd.png")
INDOOR_ERODE = 3      # px (of 1024) kept as wall beside the walkable floor when a room is opened
LANE_KEEP_PX = 12     # a roofed walkable piece within this wide a line along a zipline is a bridge or an overpass
BRIDGE_KEEP = (((0.317, 0.4937), (0.683, 0.506)), 0.03)   # the bridge buffs (pg_replay.js BRIDGES), radius in map sides
LANES_JSON = os.path.join(ART, "replay_lanes.json")
SIZE = 1024
B0 = 10752.0          # half the minimap square, world units
BAND = 320.0          # world units per level
INDOOR = np.array([0.15, 0.16, 0.205])   # an opened room's floor
MIN_PX = 64           # smallest kept piece of a level, in 1024-px texels (16 at 512)
BASE_Y, BASE_FADE = 7300.0, 600.0

ROOF_LO = np.array([0.19, 0.21, 0.26])
ROOF_HI = np.array([0.31, 0.33, 0.39])
EDGE = np.array([0.92, 0.93, 0.96])
STREET = np.array([0.105, 0.115, 0.15])
AMBER = np.array([0.95, 0.62, 0.22])
SAPPHIRE = np.array([0.30, 0.52, 0.95])


def levels_from_heights():
    h2 = np.load(HEIGHTS).astype(np.float32)
    f = h2.shape[0] // SIZE
    h = h2.reshape(SIZE, f, SIZE, f).max(axis=(1, 3))
    lev = ndi.median_filter(np.round(h / BAND).astype(np.int32), size=9)
    sq = np.ones((9, 9), bool)
    keep, below = np.zeros_like(lev), None
    for k in range(1, lev.max() + 1):
        m = ndi.binary_opening(ndi.binary_closing(lev >= k, structure=sq), structure=sq)
        lab, n = ndi.label(m)
        if n:
            m = np.isin(lab, np.nonzero(ndi.sum(m, lab, index=np.arange(1, n + 1)) >= MIN_PX)[0] + 1)
        if below is not None:
            m &= below
        keep += m
        below = m
    os.makedirs(ART, exist_ok=True)
    Image.fromarray(keep.astype(np.uint8), "L").save(LEVELS_PNG)
    return keep


def fetch_lanes():
    req = urllib.request.Request("https://api.deadlock-api.com/v1/assets/map", headers={"User-Agent": "Mozilla/5.0"})
    data = json.loads(urllib.request.urlopen(req, timeout=60).read())
    lanes = []
    for z in data["zipline_paths"]:
        o = np.array(z["origin"], float)
        nodes = [o + np.array(p, float) for p in z["P0_points"]]
        tin = [np.array(p, float) for p in z["P1_points"]]
        tout = [np.array(p, float) for p in z["P2_points"]]
        pts = []
        for i in range(len(nodes) - 1):
            b0, b1, b2, b3 = nodes[i], nodes[i] + tout[i], nodes[i + 1] + tin[i + 1], nodes[i + 1]
            for t in np.linspace(0, 1, 12, endpoint=False):
                u = 1 - t
                pts.append(u ** 3 * b0 + 3 * u * u * t * b1 + 3 * u * t * t * b2 + t ** 3 * b3)
        pts.append(nodes[-1])
        lanes.append({"color": z["color"], "points": [[round(p[0]), round(p[1])] for p in pts]})
    os.makedirs(ART, exist_ok=True)
    with open(LANES_JSON, "w", encoding="utf-8") as fh:
        json.dump({"source": "https://api.deadlock-api.com/v1/assets/map zipline_paths", "lanes": lanes}, fh)
    return lanes


def open_indoors(lev):
    """Take the roofs off the rooms: level pixels on the stock minimap's walkable floor become street (the stock 2D
    minimap draws these as open floor; 47% of the jungle floor was roofed, docs/2026-12-19-panorama-custom-shader-
    research.md "Why the jungle does not stand out"). Writes the opened levels and the room mask to art/."""
    if not os.path.exists(STOCK_MINIMAP):
        raise SystemExit(f"--open-indoors needs the stock minimap image: {STOCK_MINIMAP}")
    sa = np.array(Image.open(STOCK_MINIMAP).convert("RGBA").resize((SIZE, SIZE), Image.BILINEAR))[..., 3] > 127
    walk = ndi.binary_erosion(sa, np.ones((2 * INDOOR_ERODE + 1,) * 2, bool))
    roofed = walk & (lev > 0)
    # decks over the lanes and at the bridge buffs stay (all of a piece that touches one): opened, 91% of the
    # buildings over the lanes and half of each bridge went (live 2026-12-20)
    keep_zone = Image.new("L", (SIZE, SIZE), 0)
    draw = ImageDraw.Draw(keep_zone)
    for lane in json.load(open(LANES_JSON))["lanes"]:
        draw.line([((x + B0) / (2 * B0) * SIZE, (B0 - y) / (2 * B0) * SIZE) for x, y in lane["points"]], fill=255, width=LANE_KEEP_PX)
    keep_zone = np.array(keep_zone) > 0
    yy, xx = (np.mgrid[0:SIZE, 0:SIZE] + 0.5) / SIZE
    for bu, bv in BRIDGE_KEEP[0]:
        keep_zone |= (xx - bu) ** 2 + (yy - bv) ** 2 < BRIDGE_KEEP[1] ** 2
    lab, _ = ndi.label(roofed)
    decks = np.isin(lab, np.unique(lab[keep_zone & roofed])[1:])
    rooms = roofed & ~decks
    walk = walk & ~decks
    out = np.where(walk, 0, lev)
    below = None
    keep = np.zeros_like(out)
    for k in range(1, int(out.max()) + 1):
        m = out >= k
        lab, n = ndi.label(m)
        if n:
            m = np.isin(lab, np.nonzero(ndi.sum(m, lab, index=np.arange(1, n + 1)) >= MIN_PX)[0] + 1)
        if below is not None:
            m &= below
        keep += m
        below = m
    Image.fromarray(keep.astype(np.uint8), "L").save(LEVELS_PNG)
    Image.fromarray((rooms * 255).astype(np.uint8), "L").save(INDOORS_PNG)
    print(f"opened {int(rooms.sum())} roofed texels of walkable floor; {int((keep > 0).sum())} building texels left")
    return keep


def aa(mask):
    """A level footprint with soft edges: drawn at 2x with rounded corners, then averaged down."""
    big = np.repeat(np.repeat(mask.astype(np.float32), 2, axis=0), 2, axis=1)
    big = ndi.gaussian_filter(big, 1.0) > 0.5
    return big.reshape(SIZE, 2, SIZE, 2).mean(axis=(1, 3))


def save(name, rgb, alpha):
    """Crop to the visible box, save PNG + .vtex; returns [x, y, w, h] in SIZE texels."""
    ys, xs = np.nonzero(alpha > 1 / 255)
    if not len(xs):
        raise SystemExit(f"{name}: empty")
    x0, x1, y0, y1 = max(xs.min() - 2, 0), min(xs.max() + 3, SIZE), max(ys.min() - 2, 0), min(ys.max() + 3, SIZE)
    rgba = np.dstack([np.clip(rgb, 0, 1), np.clip(alpha, 0, 1)])[y0:y1, x0:x1]
    Image.fromarray((rgba * 255).round().astype(np.uint8), "RGBA").save(os.path.join(OUT, f"{name}.png"), optimize=True)
    with open(os.path.join(OUT, f"{name}.vtex"), "w", encoding="utf-8", newline="\r\n") as fh:
        fh.write(VTEX.replace("@NAME@", name))
    return [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]


VTEX = """<!-- dmx encoding keyvalues2_noids 1 format vtex 1 -->
"CDmeVtex"
{
    "m_inputTextureArray" "element_array"
    [
        "CDmeInputTexture"
        {
            "m_name" "string" "InputTexture0"
            "m_fileName" "string" "panorama/images/detailed_postgame/replay/@NAME@.png"
            "m_colorSpace" "string" "srgb"
            "m_typeString" "string" "2D"
            "m_bPassThroughToCompiledVtex" "bool" "1"
            "m_imageProcessorArray" "element_array"
            [
                "CDmeImageProcessor"
                {
                    "m_algorithm" "string" "None"
                    "m_stringArg" "string" ""
                    "m_vFloat4Arg" "vector4" "0 0 0 0"
                }
            ]
        }
    ]
    "m_outputTypeString" "string" "2D"
    "m_outputFormat" "string" "BGRA8888"
    "m_outputClearColor" "vector4" "0 0 0 0"
    "m_nOutputMinDimension" "int" "0"
    "m_nOutputMaxDimension" "int" "0"
    "m_textureOutputChannelArray" "element_array"
    [
        "CDmeTextureOutputChannel"
        {
            "m_inputTextureArray" "string_array" [ "InputTexture0" ]
            "m_srcChannels" "string" "rgba"
            "m_dstChannels" "string" "rgba"
            "m_mipAlgorithm" "CDmeImageProcessor"
            {
                "m_algorithm" "string" "None"
                "m_stringArg" "string" ""
                "m_vFloat4Arg" "vector4" "0 0 0 0"
            }
            "m_outputColorSpace" "string" "srgb"
        }
    ]
    "m_vClamp" "vector3" "0 0 0"
    "m_bNoLod" "bool" "1"
}
"""


def nav_icon():
    s = 512
    img = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(img)
    c, r, w = s / 2, s * 0.36, s * 0.085
    # a ring open at the top left, its arrowhead pointing back (counter-clockwise: "replay")
    d.arc([c - r, c - r, c + r, c + r], start=-60, end=200, fill=255, width=int(w))
    a = np.radians(200)
    tip = (c + r * np.cos(a), c + r * np.sin(a))
    head = s * 0.16
    d.polygon([(tip[0] - head * 0.9, tip[1] + head * 0.15), (tip[0] + head * 0.75, tip[1] + head * 0.55),
               (tip[0] + head * 0.25, tip[1] - head * 0.95)], fill=255)
    t = s * 0.16
    d.polygon([(c - t * 0.55, c - t), (c - t * 0.55, c + t), (c + t * 0.95, c)], fill=255)
    return np.array(img.resize((128, 128), Image.LANCZOS), np.float32) / 255


def main():
    args = sys.argv[1:]
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if re.match(r"rp_(?!vol_).*\.(png|vtex)$", f):   # rp_vol_* are gen-replay-volume.py's
            os.remove(os.path.join(OUT, f))
    lev = levels_from_heights() if "--from-heights" in args else np.array(Image.open(LEVELS_PNG), np.int32)
    if "--open-indoors" in args:
        lev = open_indoors(lev)
    rooms = np.array(Image.open(INDOORS_PNG)) > 127 if os.path.exists(INDOORS_PNG) else np.zeros((SIZE, SIZE), bool)
    lanes = fetch_lanes() if "--fetch-lanes" in args or not os.path.exists(LANES_JSON) else json.load(open(LANES_JSON))["lanes"]
    top = int(lev.max())
    px = 2 * B0 / SIZE

    # team-base tint by row (north = Sapphire): -1 Amber .. +1 Sapphire, 0 between the bases
    v = (np.arange(SIZE) + 0.5) / SIZE
    wy = B0 - 2 * B0 * v
    tint = np.clip((wy - BASE_Y) / BASE_FADE, 0, 1) - np.clip((-wy - BASE_Y) / BASE_FADE, 0, 1)
    tint = np.repeat(tint[:, None], SIZE, axis=1)

    def team_tint(rgb, amount):
        t = tint[..., None]
        return rgb * (1 - amount * np.abs(t)) + amount * np.abs(t) * np.where(t > 0, SAPPHIRE, AMBER) * rgb.mean(axis=-1, keepdims=True) / 0.45

    # occlusion: how much higher the surroundings are (roofs and street shade)
    h = lev * BAND
    occ = np.zeros_like(h, dtype=np.float32)
    for rad, w in ((5, 0.6), (18, 0.4)):
        m = ndi.uniform_filter(h.astype(np.float32), size=2 * rad + 1)
        occ += w * np.clip((m - h) / 900.0, 0, 1)
    occ = np.clip(occ, 0, 1)

    boxes = {"size": SIZE, "band": BAND, "levels": top, "wall": [], "roof": []}
    for k in range(1, top + 1):
        body = lev >= k
        a_body = aa(body)
        boxes["wall"].append(save(f"rp_wall_{k:02d}", np.ones((SIZE, SIZE, 3)), a_body))
        roof = lev == k
        a_roof = np.clip(a_body - aa(lev >= k + 1), 0, 1) if k < top else a_body
        # white line where this roof drops to a lower level: within ~1.5 texels of the level's own outline
        d_out = ndi.distance_transform_edt(body)
        line = np.clip(2.0 - d_out, 0, 1) * (roof | (a_roof > 0))
        frac = (k - 1) / max(top - 1, 1)
        rgb = (ROOF_LO + (ROOF_HI - ROOF_LO) * frac)[None, None, :] * (1 - 0.35 * occ[..., None])
        rgb = team_tint(np.broadcast_to(rgb, (SIZE, SIZE, 3)).copy(), 0.35)
        rgb = rgb * (1 - line[..., None]) + EDGE * line[..., None]
        boxes["roof"].append(save(f"rp_roof_{k:02d}", rgb, a_roof))

    # ground: the map outline (stock art's walkable area or any building), street colour with shade near tall walls
    stock = STOCK_MINIMAP
    outline = (lev > 0) | rooms
    if os.path.exists(stock):
        sa = np.array(Image.open(stock).convert("RGBA").resize((SIZE, SIZE), Image.BILINEAR))[..., 3] > 40
        outline |= sa
    outline = ndi.binary_closing(outline, structure=np.ones((7, 7), bool), iterations=2)
    outline = ndi.binary_fill_holes(outline)
    g_alpha = aa(outline)
    floor = np.where(aa(rooms)[..., None] > 0.5, INDOOR, STREET) if rooms.any() else np.broadcast_to(STREET, (SIZE, SIZE, 3))
    g_rgb = floor * (1 - 0.45 * occ[..., None])
    g_rgb = team_tint(g_rgb, 0.45)
    boxes["ground"] = save("rp_ground", g_rgb, g_alpha)


    # ziplines: soft glow + bright core, in each lane's colour
    scale = 4
    big = Image.new("RGBA", (SIZE * scale, SIZE * scale), (0, 0, 0, 0))
    glow = Image.new("RGBA", (SIZE * scale, SIZE * scale), (0, 0, 0, 0))
    dc, dg = ImageDraw.Draw(big), ImageDraw.Draw(glow)
    for lane in lanes:
        col = tuple(int(lane["color"][i:i + 2], 16) for i in (1, 3, 5))
        pts = [((x + B0) / (2 * B0) * SIZE * scale, (B0 - y) / (2 * B0) * SIZE * scale) for x, y in lane["points"]]
        dg.line(pts, fill=col + (110,), width=int(5 * scale), joint="curve")
        dc.line(pts, fill=col + (255,), width=int(1.6 * scale), joint="curve")
    glow = glow.resize((SIZE, SIZE), Image.LANCZOS)
    g = np.array(glow, np.float32) / 255
    g[..., 3] = ndi.gaussian_filter(g[..., 3], 1.5)
    c = np.array(big.resize((SIZE, SIZE), Image.LANCZOS), np.float32) / 255
    a = c[..., 3:] + g[..., 3:] * (1 - c[..., 3:])
    rgb = (c[..., :3] * c[..., 3:] + g[..., :3] * g[..., 3:] * (1 - c[..., 3:])) / np.maximum(a, 1e-6)
    boxes["lanes"] = save("rp_lanes", rgb, a[..., 0])

    # the icon keeps its full 128 x 128 box (the nav item sizes it), so it is saved uncropped
    icon = nav_icon()
    Image.fromarray((np.dstack([np.ones((128, 128, 3)), icon]) * 255).round().astype(np.uint8), "RGBA").save(
        os.path.join(OUT, "rp_nav.png"), optimize=True)
    with open(os.path.join(OUT, "rp_nav.vtex"), "w", encoding="utf-8", newline="\r\n") as fh:
        fh.write(VTEX.replace("@NAME@", "rp_nav"))

    # the crop boxes into pg_replay.js
    block = ("  // REPLAY-ART:START (generated by detailed_postgame/scripts/gen-replay-map.py; do not edit)\r\n"
             f"  const ART = {json.dumps(boxes, separators=(',', ':'))};\r\n"
             "  // REPLAY-ART:END")
    src = open(JS, "rb").read().decode("utf-8")
    new, n = re.subn(r"  // REPLAY-ART:START.*?// REPLAY-ART:END", lambda m: block, src, flags=re.S)
    if n != 1:
        raise SystemExit("REPLAY-ART markers not found in pg_replay.js")
    open(JS, "wb").write(new.encode("utf-8"))
    sizes = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT) if f.endswith(".png"))
    print(f"levels 1..{top}; {len(os.listdir(OUT)) // 2} images, {sizes // 1024} KB of PNG; texels "
          f"{sum(b[2] * b[3] for b in boxes['wall'] + boxes['roof']) / 1e6:.1f} M in the level images")


if __name__ == "__main__":
    main()

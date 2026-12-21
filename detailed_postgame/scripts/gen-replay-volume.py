"""The MATCH REPLAY's 3D map with interiors (SHADER mode): dl_midtown's collision mesh as LAYERS world-height layers.

The first replay map (gen-replay-map.py --from-heights) kept one height per point, the top of each column, so the
floors under a roof, rooms, tunnels and the decks under a bridge were gone (user 2026-12-20: "I want to have the
players to have the vertical or the elevation of the player so that's why we need the buildings to have interior and
detailed"). This keeps them: the solid world collision groups are depth-peeled bottom-up in plan view (up to PEELS
surfaces per column, at PEEL_RES px), each column's solid spans come from the surfaces, and layer L is solid at a texel
when a span reaches into [Z0 + L x DZ, Z0 + (L + 1) x DZ). Overlapping hulls give runs of bottoms and tops that do not
pair up (the mid building's column: ground up -832, down -147, down -144, up -96, down 161, down 192, up 270), so a run
of down-facing surfaces enters solid once and a run of up-facing ones leaves it once (no nesting: counting filled
the room between -96 and 161); a top with no solid open below is a one-sided walkable plane, a THIN slab; a column
whose first surface faces up is solid below it (the ground); one still inside after the last surface ends at it.

Layers are cleaned (outside the playable outline cleared; smoothed, then pieces and holes under MIN_TEXELS dropped),
get the steep faces as thin walls (add_walls), are tidied across layers (tidy: diagonal-only texel contacts joined,
one-layer gaps in thin walls filled, ledges thinner than LEDGE texels beside the layer above raised into it; each of
those drew speckles or light lines on the walls, live 2026-12-20) and
packed one bit per layer into the ALPHA channel of seven textures at RES px, rp_vol_0..6: alpha bit k of texture t
is layer 7t + k (k 0..7: the last bit repeats the next texture's first layer). Panorama decodes a texture's RGB as sRGB but not its alpha, so the building shader
(scripts/shader/buildings.hlsl) reads exact bytes with one GatherAlpha: it ray-marches each layer's slab per screen
pixel and its sample loop must stay small (2,272 bytes). RGB is 0 (unused).

Input: maps/dl_midtown/world_physics.vmdl_c exported to .glb by Source2Viewer-CLI into .tmp/dlm/phys (as
test/minimap3d_massing/generate.py does; reused when present), and the stock minimap image for the playable outline.
Output: panorama/images/detailed_postgame/replay/rp_vol_0..6 (.png + .vtex), the REPLAY-VOL block in
pg_replay.js, previews in .tmp/replay_volume/ (cut_<z>.png: the layers cut at world height z, from above).
Usage: py detailed_postgame/scripts/gen-replay-volume.py [--deadlock F:/SteamLibrary/steamapps/common/Deadlock]
Needs: numpy, scipy, pillow, moderngl; Source2Viewer-CLI at .tmp/source2viewer-cli/ (only for the export).
"""
import argparse
import json
import os
import re
import struct
import subprocess
import sys

import moderngl
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
WORK = os.path.join(ROOT, ".tmp", "dlm")
PREVIEW = os.path.join(ROOT, ".tmp", "replay_volume")
MODULE = os.path.dirname(HERE)
IMG = os.path.join(MODULE, "panorama", "images", "detailed_postgame", "replay")
JS = os.path.join(MODULE, "panorama", "scripts", "detailed_postgame", "pg_replay.js")
STOCK_MINIMAP = os.path.join(ROOT, ".tmp", "stockmm", "panorama", "images", "minimap", "base", "minimap_midtown_mid_psd.png")
S2V = os.path.join(ROOT, ".tmp", "source2viewer-cli", "Source2Viewer-CLI.exe")
B0 = 10752.0          # citadel_minimap_boundary: x, y in [-10752, 10752]
RES = 2048             # texture side (1024 drew soft, stepped edges when zoomed in: "blurry", user 2026-12-20)
PEEL_RES = 2048        # peeled at the texture's size
PEELS = 40
# world z of layer 0's bottom, layer height, layer count (to 4339). The street (STREET_Z) sits in the middle of layer 11
# (199..314): with it near a layer's top, the ground a few units higher fell in the next layer and every kerb and slope
# cast a shadow.
Z0, DZ, LAYERS = -1066.0, 115.0, 47
# Packing: texture t holds layers 7t .. 7t + 7 as bits 0..7 of its ALPHA channel (RGB 0): its own seven and the next
# texture's first, so every layer's texture also has the layer above (the shader draws a roof's rim only where nothing
# stands on it). Alpha is the one channel Panorama does not sRGB-decode, so the shader reads exact bytes with one
# GatherAlpha (no channel select, no pow): it ray-marches each layer's slab and its sample loop must stay small.
PER_TEX = 7
TEXTURES = 7
# Each layer is smoothed (Gaussian SMOOTH texels, cut at one half: railings, posts, lamp poles and one-texel ragged
# edges go, corners round a little), then pieces under MIN_TEXELS go and holes under MIN_TEXELS fill (5 x the speckle
# of the first volume, user 2026-12-20: "the shader is too noisy").
SMOOTH = 2.0
LEDGE = 4              # tidy: tops narrower than this (texels, about 42 world units) beside the layer above are raised
LEDGE_NEAR = 3         # into it, when the layer above is within this many texels (3 / 2 left light lines, live)
MIN_TEXELS = 300       # about 180 x 180 world units
# Thin walls: a one-sided vertical plane (most building shells, rooms, glass, the pits' sides) has no area seen from
# above, so the plan-view peel never sees it: whole facades were missing (user 2026-12-20: "missing walls near the t1
# camps on the blue lane"). Every steep collision face at least WALL_MIN_H tall and WALL_MIN_LEN long on the map (lower
# ones are railings and kerbs, narrower ones posts) is drawn after the cleaning as a WALL_PX-texel line through the
# layers it spans.
WALL_STEEP = 0.3       # |normal z| under this: a wall
WALL_MIN_H = 120.0
WALL_MIN_LEN = 48.0
WALL_PX = 3            # about 31 world units
STREET_Z = 256.0       # the median ground on walkable floor: layers above the one holding it are drawn in roof colours
THIN = 16.0            # a lone up-facing surface (no solid open below it) is a slab this thick
# the solid world (test/minimap3d_massing/generate.py SOLID): "foliage" is the engine's name for the world's solids
SOLID = ["physics_group_foliage", "physics_window_glass", "physics_blocklight_blocklos_blocksound_solid_concrete"]
ZMIN, ZMAX = -4000.0, 12000.0

ap = argparse.ArgumentParser()
ap.add_argument("--deadlock", default="F:/SteamLibrary/steamapps/common/Deadlock")
ap.add_argument("--from-textures", action="store_true",
                help="read the layers back from the rp_vol textures (no export, no peel) and rewrite only the JS block")
args = ap.parse_args()


def load_triangles():
    glb = os.path.join(WORK, "phys", "maps", "dl_midtown", "world_physics_physics.glb")
    if not os.path.exists(glb):
        r = subprocess.run([S2V, "-i", os.path.join(args.deadlock, "game", "citadel", "maps", "dl_midtown.vpk"), "-f",
                            "maps/dl_midtown/world_physics.vmdl_c", "-o", os.path.join(WORK, "phys"),
                            "--gltf_export_format", "glb", "-q"], capture_output=True, text=True)
        if r.returncode:
            sys.exit(f"export failed:\n{r.stdout}\n{r.stderr}")
    raw = open(glb, "rb").read()
    jl = struct.unpack_from("<I", raw, 12)[0]
    gj = json.loads(raw[20:20 + jl])
    bl = struct.unpack_from("<I", raw, 20 + jl)[0]
    gbin = raw[20 + jl + 8:20 + jl + 8 + bl]
    ct = {5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    nc = {"SCALAR": 1, "VEC3": 3}

    def accessor(i):
        a = gj["accessors"][i]
        bv = gj["bufferViews"][a["bufferView"]]
        n = nc[a["type"]]
        arr = np.frombuffer(gbin, dtype=ct[a["componentType"]], count=a["count"] * n,
                            offset=bv.get("byteOffset", 0) + a.get("byteOffset", 0))
        return arr.reshape(a["count"], n) if n > 1 else arr

    tris = []
    for m in gj["meshes"]:
        if m["name"] in SOLID:
            for p in m["primitives"]:
                pos = accessor(p["attributes"]["POSITION"]).astype(np.float32)
                tris.append(pos[accessor(p["indices"]).astype(np.int64).reshape(-1, 3)])
    tri = np.concatenate(tris)
    tri = tri[(np.abs(tri[:, :, 0]).min(1) < B0 * 1.05) & (np.abs(tri[:, :, 1]).min(1) < B0 * 1.05)]
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-9
    return np.hstack([tri.reshape(-1, 3), np.repeat(fn, 3, axis=0)]).astype(np.float32), len(tri)


def layer_bits(verts):
    """Peel bottom-up at PEEL_RES and fold every closed solid span into per-layer bits (uint64 per texel)."""
    R = PEEL_RES
    ctx = moderngl.create_standalone_context()
    vbo = ctx.buffer(verts.tobytes())
    prog = ctx.program(vertex_shader=f"""
#version 330
in vec3 pos; in vec3 nrm; uniform float B; out float wz; out float nz; out vec2 uv;
void main() {{ wz = pos.z; nz = nrm.z; float d = (pos.z - ({ZMIN})) / ({ZMAX - ZMIN});
  gl_Position = vec4(pos.x / B, pos.y / B, d * 2.0 - 1.0, 1.0); uv = pos.xy / B * 0.5 + 0.5; }}""",
        fragment_shader="""
#version 330
in float wz; in float nz; in vec2 uv; uniform sampler2D prevz; uniform float eps; out vec4 o;
void main() { float pz = texture(prevz, uv).r; if (wz <= pz + eps) discard; o = vec4(wz, nz, 0, 1); }""")
    vao = ctx.vertex_array(prog, [(vbo, "3f 3f", "pos", "nrm")])
    prev = ctx.texture((R, R), 1, dtype="f4")
    prev.filter = (moderngl.NEAREST, moderngl.NEAREST)
    prev.write(np.full((R, R), -1e9, np.float32).tobytes())
    bits = np.zeros((R, R), np.uint64)
    inside = np.zeros((R, R), bool)
    start = np.full((R, R), np.nan, np.float32)
    highest = np.full((R, R), np.nan, np.float32)    # the highest surface seen so far
    last_up = np.zeros((R, R), bool)                 # the previous surface faced up (a run of tops)
    lone = 0                                          # tops with no solid open below (thin slabs)
    empty = 99999.0

    def mark(lo, hi, sel):
        """Set the bits of the layers that [lo, hi) reaches into, where sel."""
        a = np.clip(np.floor((lo - Z0) / DZ), 0, LAYERS)
        b = np.clip(np.ceil((hi - Z0) / DZ), 0, LAYERS)          # exclusive
        a, b = a.astype(np.int64), b.astype(np.int64)
        m = sel & (b > a)
        width = (b - a)[m].astype(np.uint64)
        bits[m] |= ((np.uint64(1) << width) - np.uint64(1)) << a[m].astype(np.uint64)

    for k in range(PEELS):
        col = ctx.texture((R, R), 2, dtype="f4")
        dep = ctx.depth_texture((R, R))
        fbo = ctx.framebuffer([col], dep)
        fbo.use()
        ctx.viewport = (0, 0, R, R)
        ctx.enable(moderngl.DEPTH_TEST)
        ctx.disable(moderngl.CULL_FACE)
        ctx.depth_func = "<"
        fbo.clear(empty, 0, 0, 1, depth=1.0)
        prog["B"].value = B0
        prog["eps"].value = 2.0
        prev.use(0)
        prog["prevz"].value = 0
        vao.render()
        r = np.frombuffer(col.read(), dtype=np.float32).reshape(R, R, 2).copy()
        hit = r[..., 0] < empty
        prev.write(np.where(hit, r[..., 0], 1e9).astype(np.float32).tobytes())
        for o in (col, dep, fbo):
            o.release()
        z, nz = r[::-1, :, 0], r[::-1, :, 1]
        hit = hit[::-1]
        ok = hit & (np.abs(nz) > 0.05)                    # vertical faces carry no span edge
        down, up = ok & (nz < 0), ok & (nz > 0)
        if k == 0:                                        # the ground: solid below a first up-facing surface
            ground = up.copy()
            mark(np.full((R, R), -1e9, np.float32), z, ground)
            last_up |= ground
            up = up & ~ground
        highest = np.where(hit, z, highest)
        enter = down & ~inside                            # the first of a run of bottoms
        start = np.where(enter, z, start)
        inside |= down
        leave = up & inside                               # the first top after solid: the span ends
        mark(start, z, leave & np.isfinite(start))
        alone = up & ~inside & ~last_up                   # a top with nothing open below and no top just before
        mark(z - THIN, z, alone)
        lone += int(alone.sum())
        inside &= ~up
        start = np.where(leave, np.nan, start)
        last_up = np.where(ok, up, last_up)
        if not hit.any():
            break
    # a solid still open after the last surface lost its top (the peel keeps one surface per height, so a top that
    # touches another surface can go): it ends at the column's highest surface
    still = inside & np.isfinite(start)
    mark(start, highest, still)
    print(f"peeled {k + 1} surfaces deep; {int(still.sum())} columns closed at their highest surface; "
          f"{lone} lone tops drawn as {THIN:.0f}-unit slabs")
    return bits


def to_layers(bits):
    """PEEL_RES bits -> LAYERS x RES x RES bool (a texel solid when any of its f x f is), cleaned."""
    f = PEEL_RES // RES
    small = np.zeros((RES, RES), np.uint64)
    for dy in range(f):
        for dx in range(f):
            small |= bits[dy::f, dx::f]
    sa = np.array(Image.open(STOCK_MINIMAP).convert("RGBA").resize((RES, RES), Image.BILINEAR))[..., 3]
    s = RES // 1024                     # kernels in 1024-texel units (about 21 world units)
    play = ndi.binary_fill_holes(ndi.binary_closing(sa > 40, np.ones((6 * s + 1,) * 2, bool), iterations=2))
    play = ndi.binary_dilation(play, np.ones((8 * s + 1,) * 2, bool))
    vol = np.zeros((LAYERS, RES, RES), bool)
    def keep_big(m):
        lab, n = ndi.label(m)
        return np.isin(lab, np.nonzero(ndi.sum(m, lab, index=np.arange(1, n + 1)) >= MIN_TEXELS)[0] + 1) if n else m

    for L in range(LAYERS):
        m = ((small >> np.uint64(L)) & np.uint64(1)).astype(bool) & play
        m = ndi.gaussian_filter(m.astype(np.float32), SMOOTH) > 0.5
        vol[L] = ~keep_big(~keep_big(m))
    return vol, play


def add_walls(vol, verts, play):
    """Draw the steep collision faces (thin walls) into the layers they span; returns how many faces."""
    from PIL import ImageDraw
    tri, fn = verts[:, :3].reshape(-1, 3, 3), verts[::3, 3:6]
    t = tri[np.abs(fn[:, 2]) < WALL_STEEP]
    zlo, zhi = t[:, :, 2].min(1), t[:, :, 2].max(1)
    xy = t[:, :, :2]
    edge = np.stack([np.linalg.norm(xy[:, i] - xy[:, (i + 1) % 3], axis=1) for i in range(3)], 1)
    k = edge.argmax(1)
    rows = np.arange(len(t))
    p0, p1 = xy[rows, k], xy[rows, (k + 1) % 3]          # the face's long side: its line on the map
    keep = np.nonzero((zhi - zlo >= WALL_MIN_H) & (edge.max(1) >= WALL_MIN_LEN))[0]
    a = np.clip(np.floor((zlo - Z0) / DZ), 0, LAYERS).astype(int)
    b = np.clip(np.ceil((zhi - Z0) / DZ), 0, LAYERS).astype(int)
    px = lambda p: ((p[:, 0] + B0) / (2 * B0) * RES, (B0 - p[:, 1]) / (2 * B0) * RES)   # noqa: E731 (row 0 north)
    (x0, y0), (x1, y1) = px(p0), px(p1)
    imgs = [Image.new("L", (RES, RES)) for _ in range(LAYERS)]
    draw = [ImageDraw.Draw(i) for i in imgs]
    for j in keep:
        seg = [(float(x0[j]), float(y0[j])), (float(x1[j]), float(y1[j]))]
        for L in range(a[j], b[j]):
            draw[L].line(seg, fill=255, width=WALL_PX)
    for L in range(LAYERS):
        vol[L] |= (np.array(imgs[L]) > 0) & play
    return len(keep)


def tidy(vol):
    """Clean the layers against one another (in place); returns the texels set by each step."""
    sq = np.ones((LEDGE, LEDGE), bool)
    near = np.ones((2 * LEDGE_NEAR + 1,) * 2, bool)
    n = {"diagonal": 0, "gap": 0, "ledge": 0}
    # a ray steps one texel at a time and slips between texels that touch only at a corner (dots along diagonal walls)
    for m in vol:
        a, b, c, d = m[:-1, :-1], m[:-1, 1:], m[1:, :-1], m[1:, 1:]
        p1, p2 = a & d & ~b & ~c, b & c & ~a & ~d
        n["diagonal"] += int(p1.sum() + p2.sum())
        m[:-1, 1:] |= p1
        m[:-1, :-1] |= p2
    # a thin wall missing in one layer between two that have it (a hole in the wall; a room's floor plan is wide and
    # stays open)
    for L in range(1, LAYERS - 1):
        gap = vol[L - 1] & vol[L + 1] & ~vol[L]
        gap &= ~ndi.binary_opening(gap, sq)
        n["gap"] += int(gap.sum())
        vol[L] |= gap
    # a top under LEDGE texels wide beside the layer above: a facade's jitter, not a roof (its rim drew a light line
    # across the wall). Bottom up, so a facade stepping by such ledges becomes one wall
    for L in range(LAYERS - 1):
        top = vol[L] & ~vol[L + 1]
        ledge = top & ~ndi.binary_opening(top, sq) & ndi.binary_dilation(vol[L + 1], near)
        n["ledge"] += int(ledge.sum())
        vol[L + 1] |= ledge
    return n


ZIP_TOL = 12.0         # world units: a cable's polyline stays this close to its curve
# guard boss name -> [team (0 the Hidden King, 1 the Archmother), kind, lane]; lanes by colour word (1 yellow, 4 blue,
# 6 purple = green on the minimap)
ZIP_GUARD = re.compile(r"^(boss_rebel_t1|rebels_t2_boss|rebels_watcher|boss_combine_t1|combine_t2_boss|combine_watcher)"
                       r"_(yellow|blue|purple)$")
ZIP_KIND = {"boss_rebel_t1": (0, "t1"), "rebels_t2_boss": (0, "t2"), "rebels_watcher": (0, "base"),
            "boss_combine_t1": (1, "t1"), "combine_t2_boss": (1, "t2"), "combine_watcher": (1, "base")}
ZIP_LANE = {"yellow": 1, "blue": 4, "purple": 6}


def load_ziplines():
    """The three lane cables (citadel_zipline_path [PR#]8785_Lane1/4/6 in the map's entity lump) as polylines.

    Nodes in path_Index order; between two nodes the cable is the cubic Bezier through the node, its out_tangent_local
    handle, the next node's in_tangent_local handle and the next node (Hammer's path handles: the sampled curve lies on
    the stock minimap's lane art). Each node span keeps its zipline control zone: the node's team (2 the Hidden King, 3
    the Archmother, 4 neutral between the Guardians) and the bosses that guard it (guard_boss_name, secondary_,
    tertiary_); a capturable team span without a guard takes the next guard toward the middle (the span behind a
    Walker goes with it). Returns [{lane, pts: [u, v, z, ...], zone: [zone per segment], zones: [[own, guards]]}] with
    own 0 / 1 / 2 (neutral) and guards [[team, kind, lane], ...]."""
    vents = os.path.join(WORK, "ents2", "maps", "dl_midtown", "entities", "default_ents.vents")
    if not os.path.exists(vents):
        r = subprocess.run([S2V, "-i", os.path.join(args.deadlock, "game", "citadel", "maps", "dl_midtown.vpk"), "-f",
                            "maps/dl_midtown/entities/default_ents.vents_c", "-o", os.path.join(WORK, "ents2"), "-d"],
                           capture_output=True, text=True)
        if r.returncode or not os.path.exists(vents):
            sys.exit(f"entity export failed:\n{r.stdout}\n{r.stderr}")
    ents = []
    for block in re.split(r"\n====\d+====\n", open(vents, encoding="utf-8", errors="replace").read()):
        if "citadel_zipline_path" not in block:
            continue
        e = {}
        for line in block.splitlines():
            m = re.match(r"^(\S+)\s+(.*)$", line)
            if m:
                v = m.group(2).strip()
                e[m.group(1)] = v[1:-1] if v.startswith('"') and v.endswith('"') else v
        ents.append(e)
    paths = {e["hammerUniqueId"]: e.get("targetname", "") for e in ents if e.get("classname") == "citadel_zipline_path"}
    nodes = {}
    for e in ents:
        if e.get("classname") == "citadel_zipline_path_node":
            nodes.setdefault(e["path_uniqueid"], []).append(e)
    vec = lambda s: np.array([float(x) for x in s.strip("[] ").replace(",", " ").split()])  # noqa: E731
    out = []
    for pid, name in paths.items():
        m = re.search(r"_Lane(\d)$", name)
        if not m or pid not in nodes:
            continue
        ns = sorted(nodes[pid], key=lambda n: int(n["path_Index"]))
        P = [vec(n["origin"]) for n in ns]
        own = [{"2": 0, "3": 1}.get(n["teamnumber"], 2) for n in ns]
        guards = []
        for n in ns:
            g = []
            for key in ("guard_boss_name", "secondary_guard_boss_name", "tertiary_guard_boss_name"):
                gm = ZIP_GUARD.match(re.sub(r"^\[PR#\]", "", n.get(key, "")))
                if gm:
                    g.append([*ZIP_KIND[gm.group(1)], ZIP_LANE[gm.group(2)]])
            guards.append(g)
        cap = [n.get("capturable") == "true" for n in ns]
        mid = [i for i, o in enumerate(own) if o == 2]
        for i in range(len(ns)):
            if cap[i] and own[i] < 2 and not guards[i]:
                step = 1 if mid and i < mid[0] else -1
                j = i + step
                while 0 <= j < len(ns) and not guards[j]:
                    j += step
                if 0 <= j < len(ns) and own[j] == own[i]:
                    guards[i] = guards[j]
        zones, zkey, pts, zone = [], {}, [P[0]], []
        for i in range(len(ns) - 1):
            key = json.dumps([own[i], guards[i] if cap[i] else []])
            if key not in zkey:
                zkey[key] = len(zones)
                zones.append(json.loads(key))
            c0, c1 = P[i] + vec(ns[i]["out_tangent_local"]), P[i + 1] + vec(ns[i + 1]["in_tangent_local"])
            seg = []

            def bez(t, p0=P[i], p1=P[i + 1], c0=c0, c1=c1):
                a = 1 - t
                return a ** 3 * p0 + 3 * a * a * t * c0 + 3 * a * t * t * c1 + t ** 3 * p1

            def rec(t0, t1, q0, q1, depth):
                tm = (t0 + t1) / 2
                qm = bez(tm)
                d = np.linalg.norm(np.cross(q1 - q0, q0 - qm)) / (np.linalg.norm(q1 - q0) + 1e-9)
                if depth < 12 and (d > ZIP_TOL or depth < 1):
                    rec(t0, tm, q0, qm, depth + 1)
                    rec(tm, t1, qm, q1, depth + 1)
                else:
                    seg.append(q1)
            rec(0.0, 1.0, P[i], P[i + 1], 0)
            pts += seg
            zone += [zkey[key]] * len(seg)
        flat = []
        for p in pts:
            flat += [round(0.5 + p[0] / (2 * B0), 5), round(0.5 - p[1] / (2 * B0), 5), int(round(p[2]))]
        out.append({"lane": int(m.group(1)), "pts": flat, "zone": zone, "zones": zones})
    return sorted(out, key=lambda z: z["lane"])


# The surfaces heroes stand on, for the replay's mid-air test (pg_replay.js groundUnder): the map in GROUND_N x GROUND_N
# cells (84 world units at 256), a layer solid in a cell when half its texels are; each cell lists the layers whose top
# is open (the street, a roof, a bridge deck), one GROUND_ABC character each, bottom to top. Row-major from the north-
# west corner (the textures' rows), cells split by ".", a run of equal cells written once with "*count".
GROUND_N = 256
GROUND_ABC = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKL"


def ground_grid(vol):
    f = RES // GROUND_N
    sol = vol.reshape(LAYERS, GROUND_N, f, GROUND_N, f).mean((2, 4)) >= 0.5
    tops = sol & ~np.concatenate([sol[1:], np.zeros((1, GROUND_N, GROUND_N), bool)], 0)
    assert LAYERS <= len(GROUND_ABC)
    cells = ["".join(GROUND_ABC[G] for G in np.nonzero(tops[:, r, c])[0])
             for r in range(GROUND_N) for c in range(GROUND_N)]
    out, i = [], 0
    while i < len(cells):
        j = i
        while j + 1 < len(cells) and cells[j + 1] == cells[i]:
            j += 1
        out.append(cells[i] + (f"*{j - i + 1}" if j > i else ""))
        i = j + 1
    return {"n": GROUND_N, "abc": GROUND_ABC, "rle": ".".join(out)}


def unpack():
    """The layers back from the rp_vol textures (pack's inverse)."""
    vol = np.zeros((LAYERS, RES, RES), bool)
    for t in range(TEXTURES):
        a = np.array(Image.open(os.path.join(IMG, f"rp_vol_{t}.png")))[..., 3]
        for k in range(PER_TEX):
            if PER_TEX * t + k < LAYERS:
                vol[PER_TEX * t + k] = (a >> k) & 1
    return vol


def pack(vol, t):
    """Texture t: alpha bit k = layer PER_TEX t + k (k 0..7); RGB 0."""
    rgba = np.zeros((RES, RES, 4), np.uint8)
    for k in range(8):
        L = PER_TEX * t + k
        if L < LAYERS:
            rgba[..., 3] |= (vol[L].astype(np.uint8) << k)
    return rgba


VTEX = None


def write_texture(name, rgba):
    global VTEX
    if VTEX is None:
        tpl = open(os.path.join(IMG, "rp_ground.vtex"), encoding="utf-8").read()
        VTEX = tpl.replace("rp_ground", "@NAME@")
    Image.fromarray(rgba, "RGBA").save(os.path.join(IMG, f"{name}.png"), optimize=True)
    with open(os.path.join(IMG, f"{name}.vtex"), "w", encoding="utf-8", newline="\r\n") as fh:
        fh.write(VTEX.replace("@NAME@", name).replace("\r\n", "\n"))


def cut_preview(vol, zc, path):
    """The layers cut at world height zc, from above: the highest solid layer under the cut, white where it drops."""
    Lc = int(np.clip((zc - Z0) // DZ, 0, LAYERS - 1))
    idx = np.where(vol[:Lc + 1].any(0), Lc - np.argmax(vol[:Lc + 1][::-1], axis=0), -1)
    v = np.clip(idx / (LAYERS - 1), 0, 1)
    rgb = np.stack([0.12 + 0.7 * v, 0.13 + 0.68 * v, 0.18 + 0.6 * v], -1)
    rgb[idx < 0] = (0.02, 0.02, 0.03)
    edge = np.zeros_like(idx, bool)
    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        edge |= np.roll(idx, (dy, dx), (0, 1)) < idx - 1
    rgb[edge] = (0.95, 0.95, 0.97)
    rgb[vol[Lc] & vol[min(Lc + 1, LAYERS - 1)]] = (0.75, 0.3, 0.22)      # solid cut by the plane
    Image.fromarray((np.clip(rgb, 0, 1) * 255).astype(np.uint8)).save(path)


def main():
    os.makedirs(PREVIEW, exist_ok=True)
    if args.from_textures:
        vol = unpack()
    else:
        verts, ntri = load_triangles()
        print(f"{ntri} solid triangles")
        vol, play = to_layers(layer_bits(verts))
        print(f"{add_walls(vol, verts, play)} steep faces drawn as walls")
        print("tidied:", tidy(vol))
    per = vol.reshape(LAYERS, -1).sum(1)
    print("solid texels per layer:", " ".join(f"{int(z0)}:{int(n)}" for z0, n in zip(Z0 + DZ * np.arange(LAYERS), per)))
    if not args.from_textures:
        for name in os.listdir(IMG):
            if re.match(r"rp_vol_.*\.(png|vtex)$", name):
                os.remove(os.path.join(IMG, name))
        for t in range(TEXTURES):
            write_texture(f"rp_vol_{t}", pack(vol, t))
    info = {"z0": Z0, "dz": DZ, "layers": LAYERS, "perTex": PER_TEX, "textures": TEXTURES, "tex": RES,
            "roof": int((STREET_Z - Z0) // DZ) + 1}
    assert PER_TEX * TEXTURES >= LAYERS and PER_TEX < 8, "every layer must have its texture and the layer above"
    zips = load_ziplines()
    print("ziplines:", ", ".join(f"lane {z['lane']} {len(z['pts']) // 3} points {len(z['zones'])} zones" for z in zips))
    block = ("  // REPLAY-VOL:START (generated by detailed_postgame/scripts/gen-replay-volume.py; do not edit)\r\n"
             f"  const VOL = {json.dumps(info, separators=(',', ':'))};\r\n"
             f"  const ZIPS = {json.dumps(zips, separators=(',', ':'))};\r\n"
             f"  const GROUND = {json.dumps(ground_grid(vol), separators=(',', ':'))};\r\n"
             "  // REPLAY-VOL:END")
    src = open(JS, "rb").read().decode("utf-8")
    if "// REPLAY-VOL:START" in src:
        src, n = re.subn(r"  // REPLAY-VOL:START.*?// REPLAY-VOL:END", lambda m: block, src, flags=re.S)
    else:
        src = src.replace("  // REPLAY-ART:END", "  // REPLAY-ART:END\r\n" + block, 1)
    open(JS, "wb").write(src.encode("utf-8"))
    for zc in (-600, 300, 800, 1300, 1800, 2600):
        cut_preview(vol, zc, os.path.join(PREVIEW, f"cut_{zc}.png"))
    print(f"rp_vol_0..{TEXTURES - 1} written; previews ->", PREVIEW)


if __name__ == "__main__":
    main()

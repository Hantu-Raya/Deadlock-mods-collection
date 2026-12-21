"""The MATCH REPLAY's 3D map with interiors (SHADER mode): dl_midtown's collision mesh as LAYERS world-height layers.

The first replay map (gen-replay-map.py --from-heights) kept one height per point, the top of each column, so the
floors under a roof, rooms, tunnels and the decks under a bridge were gone (user 2026-12-20: "I want to have the
players to have the vertical or the elevation of the player so that's why we need the buildings to have interior and
detailed"). This keeps them: the solid world collision groups are depth-peeled bottom-up in plan view (up to PEELS
surfaces per column, at PEEL_RES px), each column's solid spans come from the surfaces, and layer L is solid at a texel
when a span reaches into [Z0 + L x DZ, Z0 + (L + 1) x DZ). Overlapping hulls give runs of bottoms and tops that do not
pair up (the mid building's column: ground up -832, down -147, down -144, up -96, down 161, down 192, up 270), so a run
of down-facing surfaces enters solid once and a run of up-facing ones leaves it once (no nesting: counting filled
the room between -96 and 161); a top with no solid open below is a one-sided walkable plane, a THIN slab, also when
it comes right after another top (a deck laid over a pier's top: the mid bridge); a column
whose first surface faces up is solid below it (the ground); one still inside after the last surface ends at it.

Layers are cleaned (outside the playable outline cleared; smoothed, then pieces and holes under MIN_TEXELS dropped),
get the steep faces as thin walls (add_walls), are tidied across layers (tidy: diagonal-only texel contacts joined,
one-layer gaps in thin walls filled, ledges thinner than LEDGE texels beside the layer above raised into it; each of
those drew speckles or light lines on the walls, live 2026-12-20) and
packed one layer a texture, rp_vol_0..46 at OUT px (+ PAD on every side): red the layer's coverage (a distance to
its outline, 0.5 on it), green its value (how high it is solid), blue the light on its tops (see "Packing"). The
building shader (scripts/shader/buildings.hlsl) ray-marches each layer's slab per screen pixel with bilinear samples,
and its code must stay small (2,272 bytes a slot).

Input: maps/dl_midtown/world_physics.vmdl_c exported to .glb by Source2Viewer-CLI into .tmp/dlm/phys (as
test/minimap3d_massing/generate.py does; reused when present), and the stock minimap image for the playable outline.
Output: panorama/images/detailed_postgame/replay/rp_vol_0..46 (.png + .vtex), the REPLAY-VOL block in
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
# Packing (build 8, 2026-12-21): one texture a layer, OUT px over the map (the layers are made at RES and written
# smaller: a distance field keeps an outline straight between texels, so 0.75 of RES draws cleaner than RES did), alpha
# 255 (Panorama premultiplies RGB by alpha and decodes it as sRGB, so each byte is the sRGB encoding of the value the
# shader should read). Before: two layers a texture, each ONE value that was both the outline and the height, so a
# roof's edge was the contour of a bilinear blend from the height down to 0: square-cornered at the roof's own level
# and smooth only at the slab's bottom, which drew one hair per texel jog under every diagonal or round roof rim (user
# 2026-12-21: "pixel-steppy outlines", the comb). Now the outline and the height are apart:
# Red, the coverage: 0.5 + d / (2 COV_S), d the signed distance in OUT texels to the layer's outline, + inside. A
#   bilinear sample of a distance is exact on a straight edge at any angle (Green 2007, "Improved alpha-tested
#   magnification for vector textures and special effects"), so the shader's test "over 0.5" draws a straight edge,
#   and the distance is also how far the march may step. The outline is the 0.5 contour of the layer's mask blurred by
#   COV_SIGMA OUT texels (the distance from the blur: sigma sqrt(2) erfinv(2 g - 1), exact for a straight edge, good to
#   about 2.5 sigma). The mask is the layer's solid plus its virtual texels (a low ramp's foot, below: the ramp's zero
#   line is then found by its height inside the outline, not as a wall), with parts 2 to 3 texels thin grown by one
#   texel (thicken: add_walls' facades are WALL_PX wide, 2.2 OUT texels, and about 10 pieces a layer vanished and 80 to
#   110 broke up in the smaller texture; grown, none vanish; the grown outline is pulled back THIN_IN so a facade is
#   not drawn fat; a 1-texel speck is not grown).
# Green, the value: what the layer holds there and how high, with no outline in it (every top's value is spread past
#   the outline, so a hit at a roof's rim reads the roof's own height):
#   V_VIRTUAL  nothing, but the surface just under this layer meets a low ramp of this layer: just under V_BASE, so
#              the ramp runs down to the layer's bottom there (a slope that continues the layer below);
#   V_BASE + V_SPAN h  solid up to h of the layer's height (0 < h <= 1): its top is in this layer (a roof, the street,
#              a ramp), or the layer above stands on it only a little (the foot of a ramp);
#   V_COVER    solid, and the layer above stands on it.
#   Where the layer above stands on it the value climbs to V_COVER as a ramp over the covered part's own distance D
#   (cover_ramp), not as a jump from one texel to the next (whose bilinear contour had the same square corners):
#   a low top's face rises to VTOP over one texel and ends RAMP_IN of a texel under the wall above (its top edge
#   hidden); a top within RAMP_H of the layer's top has no face and the value passes VTOP .. VCOV (the shader's
#   highlight band) in the half texel before the wall's foot. Far from any top the value is V_COVER.
# Blue, the light (shade_value): half the factor a roof's colour is multiplied by, 0.5 on flat ground. A hillshade fixed
# on the map (user 2026-12-21, after a flat-coloured ramp "not a ramp looks like" and a light that turned with the
# camera) from the collision mesh's own face normals, which the peel records with every top: a ramp is one tone, a
# pitched roof two, a kerb's top none. (From differences of the smoothed heights, the first try the same day, the
# light was soft smears that did not follow the faces: live, "smudges and halos".) The factor is Lambert's n . l over
# its value on flat ground (Horn 1981, "Hill shading and the reflectance map") with its two terms weighted apart:
#   1 + SH_K x (the normal's horizontal part . the light's compass direction) - SH_D x (1 - the normal's z),
# the light in the north-west, the cartographic convention (Imhof, "Cartographic Relief Presentation": lit from the
# upper left, relief does not read inverted) with north up at the reset view; and the map's streets run north-south
# and east-west, so a diagonal light gives a ramp its tone either way along either (two lighter, two darker).
# Lambert's own weights for a light 45 degrees up are 1 and 1: a 28 degree ramp x 1.21 towards the light's side and
# x 0.55 away; SH_K, SH_D keep the two about as far from the street's tone. A slope under SH_DEAD is flat ground,
# exactly 0.5. A texel has one top at most in a texture's two layers (a top has nothing in the layer above it), so
# one channel serves both; a top the cleaning set takes the nearest face's normal (H_FILL texels, else flat); and
# each top's light is copied, not blurred, SH_SPREAD texels past the tops, so the shader's bilinear sample at an
# outline blends a roof's light with its own (no halo).
# Under the wall above the light falls to the walls' tone (cover_ramp), so the top of a face does not show lit under
# the overhang; each top's light is spread SH_SPREAD texels (the coverage's outline lies up to 2 texels past a top).
PER_TEX = 1
TEXTURES = 47
OUT = 1536                           # the textures' side over the map (RES x 0.75)
COV_S = 2.0                          # OUT texels of distance over half the coverage's range
COV_SIGMA = 1.0                      # OUT texels: the blur whose 0.5 contour is the outline
RAMP_H, RAMP_T = 0.7, 0.08           # a top's value from which (over RAMP_T) it counts as at the layer's top
RAMP_IN = 0.25                       # OUT texels a low top's face ends under the wall above
RAMP_OUT = 0.5                       # OUT texels before the wall's foot the band starts, for a top at the layer's top
THIN_IN = 0.35                       # OUT texels a grown part's outline is pulled back in (grown 0.75, so + 0.4 a side)
WALL_TONE = 0.09                     # 0.5 x gen-replay-shader.py W0: the light under a wall
# The textures are PAD texels wider than the map on every side (nothing there: coverage 0, the light 0.5). The game only
# draws a layer's panel over its texture, and the shader's march starts at the pixel and runs up the screen across the
# layer's slab, tan(tilt) x 8.2 texels: under a building nearer the map's edge than that, the pixels whose march would
# start outside the texture were never drawn, the upper layers lost their lower part there and the layers under them
# showed through: light dashes up a base's back towers at a steep tilt (user 2026-12-21, live at 76 degrees: the
# tower 18 texels from the south edge). PAD covers pg_replay.js PITCH_MAX (tan(76) x 8.21 = 33; the validator
# checks); the panel is laid out that much larger (pg_replay.js volPanel, VOL.pad).
PAD = 36
SH_AZ = 315.0                        # the light's compass direction: from the north-west (degrees clockwise from north)
SH_K, SH_D = 1.0, 0.4                # the weights: towards the light, and of the slope itself
SH_DEAD = 0.10                       # slope (rise over run) under which a top is flat ground
# the light is median-filtered over SH_MEDIAN texels: a roof's raised rim (a parapet, a kerb's slope: one or two
# texels) keeps the roof's light. To build 7 the outline's blend hid the rim texels; with the outline drawn where it is
# (build 8) every roof had a dark line along the rims that face away from the light and a light one along the others
SH_MEDIAN = 5
SH_MIN, SH_MAX = 0.6, 1.4            # the factor's range (half of it is the byte: at most 1)
SH_SPREAD = 4
V_VIRTUAL, V_BASE, V_SPAN, V_COVER = 0.49, 0.5, 0.4, 1.0
LOW = 0.25             # a top under this much of its layer over the layer below continues that surface (a ramp's foot)
H_SMOOTH = 1.0         # the heights are smoothed (masked Gaussian, texels): kerbs and peel noise, not ramps
H_FILL = 4             # a top with no measured height (set by the cleaning) takes the nearest one this close, else 1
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
    """Peel bottom-up at PEEL_RES and fold every closed solid span into per-layer bits (uint64 per texel); also each
    span's top in the layer that holds it (tops[L]: 1 + 254 x its height in L, the highest span's; 0 none) and that
    top's face normal (nrm[L]: 127 x its world x (east) and y (north), int8; 0 0 where the top is no face of its own)."""
    R = PEEL_RES
    ctx = moderngl.create_standalone_context()
    vbo = ctx.buffer(verts.tobytes())
    prog = ctx.program(vertex_shader=f"""
#version 330
in vec3 pos; in vec3 nrm; uniform float B; out float wz; out vec3 nz; out vec2 uv;
void main() {{ wz = pos.z; nz = nrm; float d = (pos.z - ({ZMIN})) / ({ZMAX - ZMIN});
  gl_Position = vec4(pos.x / B, pos.y / B, d * 2.0 - 1.0, 1.0); uv = pos.xy / B * 0.5 + 0.5; }}""",
        fragment_shader="""
#version 330
in float wz; in vec3 nz; in vec2 uv; uniform sampler2D prevz; uniform float eps; out vec4 o;
void main() { float pz = texture(prevz, uv).r; if (wz <= pz + eps) discard; o = vec4(wz, nz.z, nz.x, nz.y); }""")
    vao = ctx.vertex_array(prog, [(vbo, "3f 3f", "pos", "nrm")])
    prev = ctx.texture((R, R), 1, dtype="f4")
    prev.filter = (moderngl.NEAREST, moderngl.NEAREST)
    prev.write(np.full((R, R), -1e9, np.float32).tobytes())
    bits = np.zeros((R, R), np.uint64)
    tops = np.zeros((LAYERS, R, R), np.uint8)
    nrm = np.zeros((LAYERS, R, R, 2), np.int8)
    inside = np.zeros((R, R), bool)
    start = np.full((R, R), np.nan, np.float32)
    highest = np.full((R, R), np.nan, np.float32)    # the highest surface seen so far
    last_up = np.zeros((R, R), bool)                 # the previous surface faced up (a run of tops)
    lone = runs = 0                                   # tops with no solid open below (thin slabs); of them after a top
    empty = 99999.0

    def mark(lo, hi, sel, nxy=None):
        """Set the bits of the layers that [lo, hi) reaches into, where sel; nxy: the normal of the surface at hi."""
        a = np.clip(np.floor((lo - Z0) / DZ), 0, LAYERS)
        b = np.clip(np.ceil((hi - Z0) / DZ), 0, LAYERS)          # exclusive
        a, b = a.astype(np.int64), b.astype(np.int64)
        m = sel & (b > a)
        width = (b - a)[m].astype(np.uint64)
        bits[m] |= ((np.uint64(1) << width) - np.uint64(1)) << a[m].astype(np.uint64)
        ys, xs = np.nonzero(m)
        Lt = b[m] - 1
        h = np.clip((np.asarray(hi, np.float64)[m] - (Z0 + DZ * Lt)) / DZ, 0, 1)
        q = np.clip(np.rint(h * 254) + 1, 1, 255).astype(np.uint8)
        new = q >= tops[Lt, ys, xs]
        tops[Lt, ys, xs] = np.maximum(tops[Lt, ys, xs], q)
        Lt, ys, xs = Lt[new], ys[new], xs[new]
        nrm[Lt, ys, xs] = 0 if nxy is None else np.rint(127 * nxy[m][new]).astype(np.int8)

    for k in range(PEELS):
        col = ctx.texture((R, R), 4, dtype="f4")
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
        r = np.frombuffer(col.read(), dtype=np.float32).reshape(R, R, 4).copy()
        hit = r[..., 0] < empty
        prev.write(np.where(hit, r[..., 0], 1e9).astype(np.float32).tobytes())
        for o in (col, dep, fbo):
            o.release()
        z, nz, nxy = r[::-1, :, 0], r[::-1, :, 1], r[::-1, :, 2:]
        hit = hit[::-1]
        ok = hit & (np.abs(nz) > 0.05)                    # vertical faces carry no span edge
        down, up = ok & (nz < 0), ok & (nz > 0)
        if k == 0:                                        # the ground: solid below a first up-facing surface
            ground = up.copy()
            mark(np.full((R, R), -1e9, np.float32), z, ground, nxy)
            last_up |= ground
            up = up & ~ground
        highest = np.where(hit, z, highest)
        enter = down & ~inside                            # the first of a run of bottoms
        start = np.where(enter, z, start)
        inside |= down
        leave = up & inside                               # the first top after solid: the span ends
        mark(start, z, leave & np.isfinite(start), nxy)
        # a top with nothing open below: a one-sided plane, a THIN slab. Also one right after another top (a run of
        # tops): to 2026-12-21 those were dropped as an overlapping hull's second top, and with them every deck that
        # is a sheet over a lower top: the mid bridge's deck had two slots across it, where the deck (565, 596) lies
        # over a pier's top (384) with no bottom face between (user, live: "holes on the mid side bridge")
        alone = up & ~inside
        runs += int((alone & last_up).sum())
        mark(z - THIN, z, alone, nxy)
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
          f"{lone} lone tops drawn as {THIN:.0f}-unit slabs, {runs} of them right over another top")
    return bits, tops, nrm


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


def srgb_byte(v, up=False):
    """Linear 0..1 -> the sRGB byte Panorama decodes back to it (live 2026-12-21: the bytes as linear values drew
    every roof too low). up: the byte at or over the value (a top at its layer's top, V_BASE + V_SPAN, rounded to the
    byte under it, 0.896: 1 world unit under the layer above, and at a steep tilt the layer under a low slab showed
    through that slit as light dashes)."""
    v = np.clip(v, 0, 1)
    s = np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)
    return np.clip(np.ceil(s * 255 - 1e-3) if up else np.rint(s * 255), 0, 255).astype(np.uint8)


def unpack():
    """The layers back from the rp_vol textures (about: inside the coverage's outline where the value is at least
    V_BASE, resized to RES; a thickened wall comes back a texel wider)."""
    vol = np.zeros((LAYERS, RES, RES), bool)
    cut = int(srgb_byte(np.float32(V_VIRTUAL)))             # V_VIRTUAL's byte (186) is nothing; a solid's start at 188
    for L in range(LAYERS):
        rgb = Image.open(os.path.join(IMG, f"rp_vol_{L}.png")).convert("RGB").crop((PAD, PAD, PAD + OUT, PAD + OUT))
        rgb = np.asarray(rgb.resize((RES, RES), Image.BILINEAR))
        vol[L] = (rgb[..., 0] > cut + 1) & (rgb[..., 1] > cut)
    return vol


class Heights:
    """Per layer: its tops (solid here, nothing in the layer above) and their heights h in the layer (0..1], from the
    peel's span tops: a top the cleaning set takes the nearest measured one within H_FILL texels (else 1, the layer's
    top, as before), then they are smoothed over the tops (a masked Gaussian keeps a ramp's slope)."""

    def __init__(self, vol, tops, nrm=None):
        self.vol, self.tops, self.nrm, self.cache = vol, tops, nrm, {}

    def __call__(self, L):
        if L < 0 or L >= LAYERS:
            return np.zeros((RES, RES), bool), np.ones((RES, RES), np.float32)
        if L not in self.cache:
            vol = self.vol
            top = vol[L] & ~vol[L + 1] if L + 1 < LAYERS else vol[L].copy()
            raw = self.tops[L]
            have = (raw > 0) & vol[L]
            h = np.ones((RES, RES), np.float32)
            if have.any():
                d, (iy, ix) = ndi.distance_transform_edt(~have, return_indices=True)
                near = (raw[iy, ix].astype(np.float32) - 1) / 254
                h = np.where(d <= H_FILL, near, 1.0).astype(np.float32)
            m = top.astype(np.float32)
            w = ndi.gaussian_filter(m, H_SMOOTH)
            hs = ndi.gaussian_filter(h * m, H_SMOOTH) / np.maximum(w, 1e-6)
            h = np.where(top, np.clip(hs, 1 / 254, 1), 1).astype(np.float32)
            self.cache = {k: v for k, v in self.cache.items() if k >= L - 2}
            self.cache[L] = (top, h)
        return self.cache[L]


def layer_value(vol, H, L):
    """Layer L's value per texel (see Packing), linear 0..1."""
    own = vol[L]
    up = vol[L + 1] if L + 1 < LAYERS else np.zeros_like(own)
    top, h = H(L)
    top_up, h_up = H(L + 1)
    top_dn, h_dn = H(L - 1)
    covered = own & up & ~(top_up & (h_up < LOW))
    v = np.zeros((RES, RES), np.float32)
    low = top & (h < LOW)
    virtual = ~own & top_dn & (h_dn > 1 - LOW) & ndi.binary_dilation(low, np.ones((5, 5), bool))
    v[virtual] = V_VIRTUAL
    v[own] = V_BASE + V_SPAN * np.where(top, h, 1)[own]
    v[covered] = V_COVER
    return v


def shade_value(H, t):
    """Texture t's light per texel (see Packing), linear 0..1: 0.5 x the factor on its layer's tops."""
    lo = PER_TEX * t
    f = np.ones((RES, RES), np.float32)
    own = np.zeros((RES, RES), bool)
    az = np.radians(SH_AZ)
    for L in range(lo, min(lo + PER_TEX, LAYERS)):
        top, _ = H(L)
        have = (H.tops[L] > 0) & H.vol[L]                           # the peel's own tops: their faces' normals
        if not (top.any() and have.any()):
            continue
        d, (iy, ix) = ndi.distance_transform_edt(~have, return_indices=True)
        n = H.nrm[L][iy, ix].astype(np.float32) / 127               # a top the cleaning set: the nearest face's
        nz = np.sqrt(np.clip(1 - n[..., 0] ** 2 - n[..., 1] ** 2, 0, 1))
        lit = 1 + SH_K * (n[..., 0] * np.sin(az) + n[..., 1] * np.cos(az)) + SH_D * (nz - 1)
        flat = (d > H_FILL) | (np.hypot(n[..., 0], n[..., 1]) < SH_DEAD * np.maximum(nz, 1e-3))
        f[top] = np.where(flat, 1, np.clip(lit, SH_MIN, SH_MAX))[top]
        own |= top
    if own.any():
        f = ndi.median_filter(f, SH_MEDIAN)
        d, (iy, ix) = ndi.distance_transform_edt(~own, return_indices=True)
        f = np.where(d <= SH_SPREAD, f[iy, ix], 1)
    return (0.5 * f).astype(np.float32)


DIAMOND = ndi.iterate_structure(ndi.generate_binary_structure(2, 1), 2)


def thicken(mask):
    """The mask with its parts 2 to 3 texels thin (facades) grown by a texel; 1-texel specks stay as they are."""
    thin = mask & ~(ndi.binary_opening(mask, np.ones((4, 4), bool)) | ndi.binary_opening(mask, DIAMOND))
    thin &= ndi.binary_opening(mask, np.ones((2, 2), bool))
    return mask | ndi.binary_dilation(thin, ndi.generate_binary_structure(2, 1))


def distance(mask):
    """Signed distance in OUT texels (+ inside) to the 0.5 contour of the mask blurred by COV_SIGMA OUT texels."""
    from scipy import special
    sigma = COV_SIGMA * RES / OUT
    g = ndi.gaussian_filter(mask.astype(np.float32), sigma, mode="constant")
    return (COV_SIGMA * np.sqrt(2.0) * special.erfinv(np.clip(2.0 * g - 1.0, -0.99999, 0.99999))).astype(np.float32)


def small(a):
    """RES -> OUT (bilinear, the filter as wide as the step)."""
    return np.asarray(Image.fromarray(np.ascontiguousarray(a, np.float32), "F").resize((OUT, OUT), Image.BILINEAR))


def pack(vol, H, L):
    """Layer L's texture (see Packing): R coverage, G value, B light as sRGB bytes; alpha 255; PAD texels wider."""
    v = layer_value(vol, H, L)
    light = shade_value(H, L)
    mask = v > 0                                            # solid, and a ramp's foot (V_VIRTUAL)
    wide = np.zeros((OUT + 2 * PAD, OUT + 2 * PAD, 4), np.uint8)
    wide[..., 2] = srgb_byte(np.float32(0.5))
    wide[..., 3] = 255
    if not mask.any():
        return wide
    thick = thicken(mask)
    cover = v >= V_COVER
    top = mask & ~cover
    grown = thick & ~mask
    if grown.any():                                         # a grown texel is what the part it grew from is
        _, (iy, ix) = ndi.distance_transform_edt(~mask, return_indices=True)
        cover = cover | (grown & cover[iy, ix])
    far = np.ones(mask.shape, bool)
    h = np.full(mask.shape, V_BASE + V_SPAN, np.float32)
    if top.any():
        d, (iy, ix) = ndi.distance_transform_edt(~top, return_indices=True)
        far = d > 8 * RES / OUT
        # smoothed a texel: the nearest top's value changes in blocks, and a face's ramp over them drew ribs
        h = ndi.gaussian_filter(np.where(far, V_BASE + V_SPAN, v[iy, ix]).astype(np.float32), 1.0)
    val = h
    if cover.any():
        val, light = cover_ramp(h, distance(cover), light)
    val = np.where(far, V_COVER, val)
    val = np.where(ndi.distance_transform_edt(~thick) <= 4 * RES / OUT, val, 0)
    rgba = np.zeros((OUT, OUT, 4), np.uint8)
    d = distance(mask)
    if grown.any():
        d = np.maximum(d, distance(thick) - THIN_IN)
    rgba[..., 0] = srgb_byte(0.5 + small(d) / (2 * COV_S))
    rgba[..., 1] = srgb_byte(small(val), up=True)
    rgba[..., 2] = srgb_byte(small(light))
    rgba[..., 3] = 255
    wide[PAD:PAD + OUT, PAD:PAD + OUT] = rgba
    return wide


def cover_ramp(h, D, light):
    """The value and the light where the layer above stands on this one, from the nearest top's value h and the
    signed distance D (OUT texels, + under the layer above) to the covered part's outline (see Packing)."""
    t = np.clip((h - RAMP_H) / RAMP_T, 0, 1)                # 0 a low top (a face), 1 a top at the layer's top
    d0 = RAMP_IN - (RAMP_IN + RAMP_OUT) * t                 # where the value passes VTOP
    vtop = V_BASE + V_SPAN
    # past VTOP: 0.05 a texel for a top at the layer's top, so the band VTOP .. VCOV is the half texel before the
    # wall's foot and everything under the wall is over VCOV; 0.3 for a face (no band under the wall above: seen from
    # under the overhang at a steep tilt it was a light line along the top of the face)
    val = h + (vtop - h) * np.clip(D - d0 + 1, 0, 1) + np.clip((D - d0) * (0.3 - 0.25 * t), 0, V_COVER - vtop)
    # the light falls to the walls' tone from half a texel under the wall above: a solid the HEIGHT cut goes through is
    # dark top-down too, and the sliver of a covered top the perspective shows round a building in 2D is not
    rho = np.clip(D - 0.5, 0, 1)
    return val.astype(np.float32), (light * (1 - rho) + WALL_TONE * rho).astype(np.float32)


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
        bits, tops, nrm = layer_bits(verts)
        vol, play = to_layers(bits)
        del bits
        print(f"{add_walls(vol, verts, play)} steep faces drawn as walls")
        print("tidied:", tidy(vol))
    per = vol.reshape(LAYERS, -1).sum(1)
    print("solid texels per layer:", " ".join(f"{int(z0)}:{int(n)}" for z0, n in zip(Z0 + DZ * np.arange(LAYERS), per)))
    if not args.from_textures:
        for name in os.listdir(IMG):
            if re.match(r"rp_vol_.*\.(png|vtex)$", name):
                os.remove(os.path.join(IMG, name))
        H = Heights(vol, tops, nrm)
        for L in range(LAYERS):
            write_texture(f"rp_vol_{L}", pack(vol, H, L))
    info = {"z0": Z0, "dz": DZ, "layers": LAYERS, "perTex": PER_TEX, "textures": TEXTURES, "tex": OUT + 2 * PAD, "pad": PAD,
            "roof": int((STREET_Z - Z0) // DZ) + 1}
    assert PER_TEX == 1 and TEXTURES == LAYERS, "one texture a layer: coverage, value, light"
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

"""The MATCH REPLAY's 3D map with interiors: dl_midtown's collision mesh as LAYERS world-height layers.

The first replay map (removed 2026-12-22) kept one height per point, the top of each column, so the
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
Usage: py detailed_postgame/scripts/gen-replay-volume.py [--deadlock <...>/steamapps/common/Deadlock]
Square corners (2026-12-22): see square(). Needs about 8 GB of free memory.
Needs: numpy, scipy, pillow, moderngl, opencv-python; Source2Viewer-CLI at .tmp/source2viewer-cli/ (only for the export).
"""
import argparse
import json
import os
import re
import struct
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import cv2

import moderngl
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = HERE
while not os.path.isdir(os.path.join(ROOT, "detailed_postgame", "scripts")):
    ROOT = os.path.dirname(ROOT)
WORK = os.path.join(ROOT, ".tmp", "dlm")
PREVIEW = os.path.join(ROOT, ".tmp", "replay_volume")
MODULE = os.path.join(ROOT, "detailed_postgame")
MODULE_IMG = os.path.join(MODULE, "panorama", "images", "detailed_postgame", "replay")
# run from a copy anywhere else than detailed_postgame/scripts, the textures and the JS block go beside the script
INSTALLED = os.path.normcase(HERE) == os.path.normcase(os.path.join(MODULE, "scripts"))
IMG = MODULE_IMG if INSTALLED else os.path.join(HERE, "out")
JS = os.path.join(MODULE, "panorama", "scripts", "detailed_postgame", "pg_replay.js")
BLOCK = os.path.join(HERE, "block.js")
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

# Square corners (square()): the textures are today's, except at the convex right-angle corners and the small
# compact things (chimneys) of the outline the mesh's own geometry gives at SS px (outlines).
TILES = 3              # the outlines' peel: TILES x TILES tiles
SS = PEEL_RES * TILES  # 6144: 4 x OUT, 3 x RES; 3.5 world units a px
TRIM = 38.0
SNAP = 52.0
SNAP_CONTACT = 0.32
SNAP_SPECK = 150
GAP = 42.0             # a slot under this wide that one layer lacks is filled
CURVE_SIGMA = 4.0        # SS px (1 OUT texel): the blur whose 0.5 contour is the outline away from square corners
CORNER_NEAR, CORNER_LEG = 4, 20      # SS px along the outline: a square corner's legs (straight from 14 to 70 units)
CORNER_BEND = 1.6      # SS px: how far a leg may stray from its chord
CORNER_COS = 0.42      # |cos| of the angle between the legs: 65 to 115 degrees
CORNER_R = 10          # SS px round a square corner kept as it is
SMOOTHERS = 6          # layers smoothed at once
SLOPE = 0.3            # |horizontal part of the normal| over this: a sloped top
WALL_W = 31.0          # 2.2 OUT texels: a thinner distance ridge breaks up in the bilinear sample
WALL_REACH = 8.0       # a face is in a layer when it reaches this far into its slab
LINE_TOL = 30.0        # wall faces this close to a bigger one's plane are drawn on it (wall_lines)
LINE_DEG = 2.0         # and facing within this many degrees of it
LINE_GAP = 120.0       # and at most this far from it along the line and in height
SEAL = 38.0            # cracks narrower than this between walls and volumes close (a reflex corner's notch)
F = SS // OUT          # SS px per OUT texel
CORNER_W = 4.0         # OUT texels round a sharpened corner's tip that change
SMALL = 14.0           # OUT texels: a compact thing no bigger than this may be squared

ap = argparse.ArgumentParser()
ap.add_argument("--deadlock", help="the install folder (default: the installed Deadlock, found by tools/source2/where.js)")
ap.add_argument("--from-textures", action="store_true",
                help="read the layers back from the rp_vol textures (no export, no peel) and rewrite only the JS block")
args = ap.parse_args()
if not args.deadlock:
    args.deadlock = subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "tools", "source2", "where.js"), "dir"],
                                   capture_output=True, text=True, check=True).stdout.strip()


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


def layer_bits(verts, tile=None):
    """tile (i, j): only that tile of TILES x TILES (i from the west, j from the south), and only its bits.
    Peel bottom-up at PEEL_RES and fold every closed solid span into per-layer bits (uint64 per texel); also each
    span's top in the layer that holds it (tops[L]: 1 + 254 x its height in L, the highest span's; 0 none) and that
    top's face normal (nrm[L]: 127 x its world x (east) and y (north), int8; 0 0 where the top is no face of its own)."""
    R = PEEL_RES
    full = tile is None
    sc, ox, oy = (1, 0, 0) if full else (TILES, TILES - 1 - 2 * tile[0], TILES - 1 - 2 * tile[1])
    ctx = moderngl.create_standalone_context()
    vbo = ctx.buffer(verts.tobytes())
    prog = ctx.program(vertex_shader=f"""
#version 330
in vec3 pos; in vec3 nrm; uniform float B; uniform vec3 T; out float wz; out vec3 nz;
void main() {{ wz = pos.z; nz = nrm; float d = (pos.z - ({ZMIN})) / ({ZMAX - ZMIN});
  gl_Position = vec4(pos.xy / B * T.x + T.yz, d * 2.0 - 1.0, 1.0); }}""",
        fragment_shader="""
#version 330
in float wz; in vec3 nz; uniform sampler2D prevz; uniform float eps; out vec4 o;
void main() { float pz = texelFetch(prevz, ivec2(gl_FragCoord.xy), 0).r; if (wz <= pz + eps) discard; o = vec4(wz, nz.z, nz.x, nz.y); }""")
    vao = ctx.vertex_array(prog, [(vbo, "3f 3f", "pos", "nrm")])
    prev = ctx.texture((R, R), 1, dtype="f4")
    prev.filter = (moderngl.NEAREST, moderngl.NEAREST)
    prev.write(np.full((R, R), -1e9, np.float32).tobytes())
    bits = np.zeros((R, R), np.uint64)
    tops = np.zeros((LAYERS, R, R), np.uint8) if full else None
    nrm = np.zeros((LAYERS, R, R, 2), np.int8) if full else None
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
        if not full:
            return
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
        prog["T"].value = (sc, ox, oy)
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
    ctx.release()
    if full:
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
        tpl = open(os.path.join(MODULE_IMG, "rp_nav.vtex"), encoding="utf-8").read()
        VTEX = tpl.replace("rp_nav", "@NAME@")
    Image.fromarray(rgba, "RGBA").save(os.path.join(IMG, f"{name}.png"), optimize=True)
    with open(os.path.join(IMG, f"{name}.vtex"), "w", encoding="utf-8", newline="\r\n") as fh:
        fh.write(VTEX.replace("@NAME@", name).replace("\r\n", "\n"))


START = time.perf_counter()


def mark(what):
    print(f"[{time.perf_counter() - START:6.0f} s] {what}", flush=True)


def peel_outlines(verts):
    """SS x SS per-layer bits, row 0 north."""
    R = PEEL_RES
    bits = np.zeros((SS, SS), np.uint64)
    for j in range(TILES):
        for i in range(TILES):
            bits[SS - (j + 1) * R:SS - j * R, i * R:(i + 1) * R] = layer_bits(verts, (i, j))[0]
    return bits


def playable():
    """The playable outline (the stock minimap's alpha), SS px."""
    sa = np.array(Image.open(STOCK_MINIMAP).convert("RGBA").resize((RES, RES), Image.BILINEAR))[..., 3]
    s = RES // 1024                     # kernels in 1024-texel units (about 21 world units)
    play = ndi.binary_fill_holes(ndi.binary_closing(sa > 40, np.ones((6 * s + 1,) * 2, bool), iterations=2))
    play = ndi.binary_dilation(play, np.ones((8 * s + 1,) * 2, bool))
    return (cv2.resize(play.astype(np.float32), (SS, SS), interpolation=cv2.INTER_LINEAR) > 0.5).astype(np.uint8)


def wall_faces(verts):
    """The steep faces that are walls -> [n, 3, 3] points and [n, 2] horizontal unit normals."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    tri, fn = verts[:, :3].reshape(-1, 3, 3).astype(np.float64), verts[::3, 3:6].astype(np.float64)
    steep = (np.abs(fn[:, 2]) < WALL_STEEP) & (np.linalg.norm(fn, axis=1) > 0.5)
    t, f = tri[steep], fn[steep]
    n = f[:, :2] / np.linalg.norm(f[:, :2], axis=1, keepdims=True)
    # one face: the triangles that share an edge and a plane
    _, vid = np.unique(np.rint(t.reshape(-1, 3)).astype(np.int64), axis=0, return_inverse=True)
    vid = vid.reshape(-1, 3)
    edges = np.sort(np.concatenate([vid[:, [0, 1]], vid[:, [1, 2]], vid[:, [2, 0]]]), 1)
    owner = np.tile(np.arange(len(t)), 3)
    order = np.lexsort((edges[:, 1], edges[:, 0]))
    edges, owner = edges[order], owner[order]
    same = (edges[1:] == edges[:-1]).all(1)
    a, b = owner[:-1][same], owner[1:][same]
    flat = (f[a] * f[b]).sum(1) > 0.99995
    a, b = a[flat], b[flat]
    count, face = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(t), len(t))), directed=False)
    along = (np.stack([-n[:, 1], n[:, 0]], 1)[:, None] * t[:, :, :2]).sum(2)     # [n, 3] along the face's line
    zlo, zhi = np.full(count, np.inf), np.full(count, -np.inf)
    slo, shi = zlo.copy(), zhi.copy()
    np.minimum.at(zlo, face, t[:, :, 2].min(1))
    np.maximum.at(zhi, face, t[:, :, 2].max(1))
    np.minimum.at(slo, face, along.min(1))
    np.maximum.at(shi, face, along.max(1))
    keep = np.nonzero((zhi - zlo >= WALL_MIN_H) & (shi - slo >= WALL_MIN_LEN))[0]
    # per face: its direction and offset
    fnx = np.zeros((count, 2))
    np.add.at(fnx, face, n)
    fnx /= np.maximum(np.linalg.norm(fnx, axis=1, keepdims=True), 1e-9)
    off, num = np.zeros(count), np.zeros(count)
    np.add.at(off, face, (fnx[face] * t[:, :, :2].mean(1)).sum(1))
    np.add.at(num, face, 1)
    off /= num
    off = wall_lines(fnx, off, slo, shi, zlo, zhi, keep)
    use = np.zeros(count, bool)
    use[keep] = True
    sel = use[face]
    return t[sel], fnx[face][sel], off[face][sel]


def wall_lines(n, off, slo, shi, zlo, zhi, faces):
    """One wall, one line: the faces in order of size; each takes the offset of a bigger one that faces the same way
    (LINE_DEG), lies within LINE_TOL of it and meets it along the line and in height (LINE_GAP). Pilasters, sills
    and trim then draw on their wall's line."""
    off = off.copy()
    ang = np.degrees(np.arctan2(n[:, 1], n[:, 0]))
    size = (shi - slo) * (zhi - zlo)
    lines = {}                        # angle bin -> [[angle, offset, slo, shi, zlo, zhi, normal]]
    nbin = int(360 // LINE_DEG)
    moved = 0
    for f in faces[np.argsort(-size[faces], kind="stable")]:
        b = int((ang[f] % 360) // LINE_DEG)
        mid = (slo[f] + shi[f]) / 2 * np.array((-n[f, 1], n[f, 0])) + off[f] * n[f]     # the face's middle
        best, gap = None, LINE_TOL
        for k in (b - 1, b, b + 1):
            for ln in lines.get(k % nbin, ()):
                m = ln[6]
                if (ang[f] - ln[0] + 180) % 360 - 180 > LINE_DEG or (ang[f] - ln[0] + 180) % 360 - 180 < -LINE_DEG:
                    continue
                d = abs(mid @ m - ln[1])
                if d > gap:
                    continue
                s = mid @ np.array((-m[1], m[0]))
                half = (shi[f] - slo[f]) / 2
                if s + half < ln[2] - LINE_GAP or s - half > ln[3] + LINE_GAP:
                    continue
                if zhi[f] < ln[4] - LINE_GAP or zlo[f] > ln[5] + LINE_GAP:
                    continue
                best, gap = (ln, s, half), d
        if best is None:
            lines.setdefault(b, []).append([ang[f], off[f], slo[f], shi[f], zlo[f], zhi[f], n[f].copy()])
        else:
            ln, s, half = best
            n[f] = ln[6]
            off[f] = ln[1]
            ln[2], ln[3] = min(ln[2], s - half), max(ln[3], s + half)
            ln[4], ln[5] = min(ln[4], zlo[f]), max(ln[5], zhi[f])
            moved += 1
    print(f"{len(faces)} wall faces on {len(faces) - moved} lines")
    return off


def wall_masks(verts, play):
    """Yields (layer, SS mask of the walls in it, SS mask of the strip LINE_TOL outward of them): every face clipped to
    the layer's slab, a quad from its line WALL_W inward."""
    t, n, off = wall_faces(verts)
    print(f"{len(t)} steep triangles drawn as walls")
    u = np.stack([-n[:, 1], n[:, 0]], 1)
    s = (t[:, :, :2] * u[:, None]).sum(2)                       # along the line
    d = np.repeat(off[:, None], 3, 1)                           # the line's offset
    z = t[:, :, 2]
    zmin, zmax = z.min(1), z.max(1)
    ctx = moderngl.create_standalone_context()
    prog = ctx.program(vertex_shader=f"""
#version 330
in vec2 pos; void main() {{ gl_Position = vec4(pos / {B0}, 0.0, 1.0); }}""",
                       fragment_shader="""
#version 330
out vec4 o; void main() { o = vec4(1.0); }""")
    fbo = ctx.framebuffer([ctx.texture((SS, SS), 1)])
    fbo.use()
    def draw(quads):
        fbo.clear(0, 0, 0, 0)
        if quads is not None:
            vbo = ctx.buffer(quads.astype(np.float32).tobytes())
            vao = ctx.vertex_array(prog, [(vbo, "2f", "pos")])
            vao.render()
            vao.release()
            vbo.release()
        m = np.frombuffer(fbo.read(components=1, alignment=1), np.uint8).reshape(SS, SS)[::-1]
        return (m > 0).astype(np.uint8) & play

    for L in range(LAYERS):
        za, zb = Z0 + DZ * L, Z0 + DZ * (L + 1)
        sel = np.nonzero(np.minimum(zmax, zb) - np.maximum(zmin, za) >= WALL_REACH)[0]
        wall = strip = None
        if len(sel):
            zs, ss, ds = z[sel], s[sel], d[sel]
            pts_s, pts_d, ok = [ss], [ds], [(zs >= za) & (zs <= zb)]       # the corners inside the slab
            nxt = [1, 2, 0]
            for plane in (za, zb):                                          # and where the edges cross it
                dz = zs[:, nxt] - zs
                q = (plane - zs) / np.where(dz == 0, 1, dz)
                pts_s.append(ss + q * (ss[:, nxt] - ss))
                pts_d.append(ds + q * (ds[:, nxt] - ds))
                ok.append((dz != 0) & (q >= 0) & (q <= 1))
            ps, pd, ok = np.hstack(pts_s), np.hstack(pts_d), np.hstack(ok)
            lo = np.where(ok, ps, np.inf).min(1)
            hi = np.where(ok, ps, -np.inf).max(1)
            at = np.where(ok, pd, 0).sum(1) / ok.sum(1)
            corner = lambda a, b: n[sel] * b[:, None] + u[sel] * a[:, None]     # noqa: E731
            def quad(a, b):
                p0, p1 = corner(lo, at + a), corner(hi, at + a)
                p2, p3 = corner(hi, at + b), corner(lo, at + b)
                return np.stack([p0, p1, p2, p0, p2, p3], 1)
            wall, strip = quad(0, -WALL_W), quad(0, LINE_TOL + 4)
        yield L, draw(wall), draw(strip)
    ctx.release()


def box(units):
    """A square kernel about `units` world units wide (odd SS px)."""
    return np.ones((int(units / (2 * B0 / SS)) | 1,) * 2, np.uint8)


def drop_small(m, area):
    """m without the pieces under `area` px."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    keep = (st[:, cv2.CC_STAT_AREA] >= area).astype(np.uint8)
    keep[0] = 0
    return keep[lab]


def fill_small(m, area):
    """m with the holes under `area` px filled."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(1 - m, connectivity=4)
    fill = (st[:, cv2.CC_STAT_AREA] < area).astype(np.uint8)
    fill[0] = 0
    return m | fill[lab]


def footprint(m):
    """A layer's peeled solid, cleaned by size."""
    area = MIN_TEXELS * (SS // RES) ** 2
    m = fill_small(cv2.morphologyEx(m, cv2.MORPH_CLOSE, box(14)), area)
    k = box(TRIM)
    core = cv2.erode(m, k)                              # what is over TRIM wide, and back to its own edges
    m &= cv2.dilate(core, np.ones((k.shape[0] + 2,) * 2, np.uint8))
    return drop_small(m, area)


def jitter(diff, common):
    """The parts of diff that are strips under SNAP wide along the common solid."""
    k = box(SNAP)
    wide = cv2.dilate(cv2.morphologyEx(diff, cv2.MORPH_OPEN, k), np.ones((k.shape[0] + 2,) * 2, np.uint8))
    thin = diff & (1 - wide)
    n, lab, st, _ = cv2.connectedComponentsWithStats(thin, connectivity=8)
    idx = np.flatnonzero(thin)
    own = lab.ravel()[idx]
    border, contact = np.zeros(n), np.zeros(n)
    tf, cf = thin.ravel(), common.ravel()
    for off in (1, -1, SS, -SS):
        nb = np.clip(idx + off, 0, SS * SS - 1)
        out = tf[nb] == 0
        border += np.bincount(own[out], minlength=n)
        contact += np.bincount(own[out & (cf[nb] > 0)], minlength=n)
    keep = (contact >= SNAP_CONTACT * np.maximum(border, 1)) | ((st[:, cv2.CC_STAT_AREA] <= SNAP_SPECK) & (contact > 0))
    keep[0] = False
    return keep.astype(np.uint8)[lab]


def snap(m, ref, open_above=None):
    """m with its thin differences from ref taken away. open_above: where the layer below ends at a slope (a dome, a
    pitched roof, a ramp): nothing is added there, or the ring of a slope's outline would stand up as a wall."""
    common = m & ref
    add = ref & (1 - m)
    if open_above is not None:
        add &= 1 - open_above
    add = jitter(add, common)
    cut = jitter(m & (1 - ref), common)
    return (m | add) & (1 - cut)


class Stack:
    """LAYERS SS x SS 0/1 masks, kept as bits (uint8 ones would be 1.8 GB)."""

    def __init__(self):
        self.a = np.zeros((LAYERS, SS * SS // 8), np.uint8)

    def __getitem__(self, L):
        return np.unpackbits(self.a[L]).reshape(SS, SS)

    def __setitem__(self, L, m):
        self.a[L] = np.packbits(m)

    def __iter__(self):
        return (self[L] for L in range(LAYERS))


def sloped(tops, nrm, L):
    """SS mask: layer L's solid ends there at a slope."""
    if L < 0:
        return None
    n = nrm[L].astype(np.float32)
    return up((tops[L] > 0) & (np.hypot(n[..., 0], n[..., 1]) > 127 * SLOPE))


def up(mask):
    """RES bool -> SS uint8."""
    return np.repeat(np.repeat(mask.astype(np.uint8), SS // RES, 0), SS // RES, 1)


def square_corners(m, convex=False, r=CORNER_R):
    """SS mask of r round every square corner of m's outline (convex: only the outer outlines' outward corners): a point whose two legs, from CORNER_NEAR to
    CORNER_LEG px along the contour on either side, are both straight and meet near a right angle."""
    keep = np.zeros_like(m)
    near, far = CORNER_NEAR, CORNER_LEG
    for c in cv2.findContours(m, cv2.RETR_EXTERNAL if convex else cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
        if len(c) < 2 * far + 4:
            continue
        p = c[:, 0].astype(np.float32)
        ok, legs, ends = np.ones(len(p), bool), [], []
        for s in (-1, 1):
            a = np.roll(p, -s * near, 0)
            d = np.roll(p, -s * far, 0) - a
            d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
            for t in (near + (far - near) // 3, near + 2 * (far - near) // 3):
                q = np.roll(p, -s * t, 0) - a
                ok &= np.abs(q[:, 0] * d[:, 1] - q[:, 1] * d[:, 0]) <= CORNER_BEND
            legs.append(d)
            ends.append(np.roll(p, -s * far, 0))
        ok &= np.abs((legs[0] * legs[1]).sum(1)) < CORNER_COS
        if convex:                              # the chord between the legs' ends runs through solid
            mid = np.clip(np.rint((ends[0] + ends[1]) / 2).astype(int), 0, m.shape[0] - 1)
            ok &= m[mid[:, 1], mid[:, 0]] > 0
        for x, y in c[ok, 0]:
            cv2.circle(keep, (int(x), int(y)), r, 1, -1)
    return keep


def smooth(m):
    """m's outline without its stair steps (the collision hulls build curves and diagonals of small boxes, which drew
    as dark teeth up the walls): the 0.5 contour of the mask blurred by CURVE_SIGMA px, except round its square corners.
    The same neighbourhood gives the same outline, so layers that agree stay in line."""
    soft = (cv2.GaussianBlur(m.astype(np.float32), (0, 0), CURVE_SIGMA) > 0.5).astype(np.uint8)
    return np.where(square_corners(m) > 0, m, soft)


def outlines(bits, verts, tops, nrm):
    """The layers' solid at SS px (a Stack): footprints, walls, one line a wall."""
    play = playable()
    vol = Stack()
    hole = 400
    reach = box(2 * LINE_TOL + 12)
    for L, walls, strip in wall_masks(verts, play):
        m = footprint(((bits >> np.uint64(L)) & np.uint64(1)).astype(np.uint8) & play)
        # what sticks out past a wall's line and belongs to nothing wider out there: trim
        out = strip & (1 - walls)
        m &= (1 - out) | cv2.dilate(m & (1 - strip), reach)
        m |= walls
        vol[L] = fill_small(cv2.morphologyEx(m, cv2.MORPH_CLOSE, box(SEAL)), hole)
    mark("walls and footprints")
    # the majority of three layers: a one-layer moulding, ledge or gap in a wall
    below = vol[0]
    for L in range(1, LAYERS - 1):
        own, up = vol[L], vol[L + 1]
        flat = 1 - sloped(tops, nrm, L - 1)
        m = snap(own, (below & own) | (own & up) | (below & up), 1 - flat)
        # a slot in a wall that one layer lacks and the two round it have (a window band, a seam between volumes)
        gap = below & up & (1 - m) & flat
        vol[L] = m | (gap & (1 - cv2.morphologyEx(gap, cv2.MORPH_OPEN, box(GAP))))
        below = own
    # one line up a wall: the layer below's
    mark("three-layer snap")
    # a notch in a lower layer's line takes the line of the layer above (outward only, top down), or the next pass
    # would carry the notch up the wall
    above = vol[LAYERS - 1]
    for L in range(LAYERS - 2, -1, -1):
        own = vol[L]
        above = own | jitter(above & (1 - own) & (1 - sloped(tops, nrm, L - 1)) if L else above & (1 - own), own & above)
        vol[L] = above
    mark("notches filled from above")
    below = vol[0]
    for L in range(1, LAYERS):
        below = fill_small(drop_small(snap(vol[L], below, sloped(tops, nrm, L - 1)), SNAP_SPECK), SNAP_SPECK)
        vol[L] = below
    mark("snap up the walls")
    with ThreadPoolExecutor(SMOOTHERS) as pool:
        list(pool.map(lambda L: vol.__setitem__(L, smooth(vol[L])), range(LAYERS)))
    mark("outlines smoothed")
    return vol


def coverage_distance(m):
    """Signed distance in OUT texels (+ inside) from the OUT texels' centres to the outline of an SS mask: exact
    Euclidean distance at SS, the four SS px round each centre averaged."""
    f = SS // OUT
    if not m.any():
        return np.full((OUT, OUT), -100.0, np.float32)
    inside = cv2.distanceTransform(m, cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    d = cv2.distanceTransform(1 - m, cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    d = np.where(m > 0, inside - 0.5, 0.5 - d)
    a, b = f // 2 - 1, f // 2
    return (d[a::f, a::f] + d[a::f, b::f] + d[b::f, a::f] + d[b::f, b::f]) / (4 * f)

LIN = np.where(np.arange(256) / 255 <= 0.04045, np.arange(256) / 255 / 12.92,
               ((np.arange(256) / 255 + 0.055) / 1.055) ** 2.4).astype(np.float32)


def disk(r):
    k = int(round(r)) * 2 + 1
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))


def corners(new):
    """The convex near-right-angle corners of the SS mask's outer outlines, two straight legs each
    -> [(position in OUT texels (texel 0's centre is 0), [unit direction along each leg])]."""
    near, far = CORNER_NEAR, CORNER_LEG
    found = []
    for c in cv2.findContours(new, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]:
        if len(c) < 2 * far + 4:
            continue
        p = c[:, 0].astype(np.float32)
        ok, legs, ends = np.ones(len(p), bool), [], []
        for s in (-1, 1):
            a = np.roll(p, -s * near, 0)
            b = np.roll(p, -s * far, 0)
            d = b - a
            length = np.linalg.norm(d, axis=1, keepdims=True)
            ok &= length[:, 0] > (far - near) / 2        # not a contour that doubles back
            d /= np.maximum(length, 1e-6)
            for t in (near + (far - near) // 3, near + 2 * (far - near) // 3):
                q = np.roll(p, -s * t, 0) - a
                ok &= np.abs(q[:, 0] * d[:, 1] - q[:, 1] * d[:, 0]) <= CORNER_BEND
            legs.append(d)
            ends.append(b)
        ok &= np.abs((legs[0] * legs[1]).sum(1)) < CORNER_COS
        mid = np.clip(np.rint((ends[0] + ends[1]) / 2).astype(int), 0, SS - 1)
        ok &= new[mid[:, 1], mid[:, 0]] > 0          # convex: the chord between the legs runs through solid
        at = np.flatnonzero(ok)
        if not len(at):
            continue
        for run in np.split(at, np.flatnonzero(np.diff(at) > 3) + 1):
            k = run[len(run) // 2]
            found.append(((p[k] + 0.5) / F - 0.5, [legs[0][k], legs[1][k]]))
    return found


def sample(a, pts):
    """a at [n, 2] points (x, y), bilinear."""
    pts = np.clip(pts, 0, a.shape[0] - 1.001)
    i = pts.astype(int)
    f = pts - i
    x, y, fx, fy = i[:, 0], i[:, 1], f[:, 0], f[:, 1]
    return ((a[y, x] * (1 - fx) + a[y, x + 1] * fx) * (1 - fy)
            + (a[y + 1, x] * (1 - fx) + a[y + 1, x + 1] * fx) * fy)


def sharpen(do, new):
    """Today's distance with its own rounded corners made sharp where the mesh's outline has a square one: along each
    leg today's edge is found (a straight line, or the corner is left), and inside both lines is solid. Today's walls
    stay where they are; only a corner's tip is added."""
    d = do.copy()
    lab = cv2.connectedComponents((do > 0).astype(np.uint8), connectivity=8)[1]
    s = np.arange(-5.0, 5.01, 0.25)
    for c, legs in corners(new):
        if not (8 < c[0] < OUT - 9 and 8 < c[1] < OUT - 9):
            continue
        lines = []
        for u, v in (legs, legs[::-1]):
            n = -(v - u * (u @ v))                       # outward: away from the other leg
            n /= np.linalg.norm(n)
            off = []
            for t in np.arange(3.0, 7.6, 0.5):       # the rounding only pulls in: the outer run is the edge
                line = sample(do, c + u * t + n * s[:, None])
                cross = np.flatnonzero((line[:-1] > 0) & (line[1:] <= 0))
                if len(cross):
                    k = cross[np.argmin(np.abs(s[cross]))]
                    off.append(s[k] + 0.25 * line[k] / (line[k] - line[k + 1]))
            off = np.array(off)
            off = off[np.abs(off - np.median(off)) <= 0.4] if len(off) else off
            if len(off) < 4 or abs(np.median(off)) > 4.5:
                break
            lines.append((n, float(np.median(off))))
        if len(lines) < 2:
            continue
        (n1, o1), (n2, o2) = lines
        tip = c + np.linalg.solve(np.stack([n1, n2]), np.array([o1, o2], np.float32))
        # a rounded square corner is solid a little way in; a wide curve or a chamfer is not
        if sample(do, (tip - 1.3 * (n1 + n2))[None])[0] <= 0:
            continue
        x0, y0 = np.floor(tip - CORNER_W).astype(int)
        ys, xs = np.mgrid[y0:y0 + int(2 * CORNER_W) + 2, x0:x0 + int(2 * CORNER_W) + 2]
        if x0 < 0 or y0 < 0 or xs.max() >= OUT or ys.max() >= OUT:
            continue
        rel = np.stack([xs - c[0], ys - c[1]], -1)
        h = np.minimum(np.minimum(o1 - rel @ n1, o2 - rel @ n2), COV_S).astype(np.float32)
        own = do[ys, xs]
        add = (h > 0) & (own <= 0)
        if not add.any() or own[add].min() < -1.6 or add.sum() > 8:
            continue
        near = np.hypot(xs - tip[0], ys - tip[1]) <= CORNER_W
        grown = near & (h > own)
        joined = lab[ys, xs][cv2.dilate(add.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0]
        if len(np.unique(joined[joined > 0])) > 1:       # would close the gap between two things
            continue
        d[ys[grown], xs[grown]] = np.maximum(d[ys[grown], xs[grown]], h[grown])
    return d


def chimneys(old, new):
    """Today's small compact things whose new outline is a rectangle -> [(box, mask of the squared thing)]: the
    rectangle's direction and sides' ratio, today's centre and area (so no thinner), today's holes kept."""
    n, lab, st, cen = cv2.connectedComponentsWithStats(old, connectivity=8)
    out = []
    for i in range(1, n):
        x, y, w, h, _ = st[i]
        if not (3 * F <= max(w, h) <= SMALL * F) or x < 8 or y < 8 or x + w > SS - 8 or y + h > SS - 8:
            continue
        near = (slice(y - 8, y + h + 8), slice(x - 8, x + w + 8))
        own = (lab[near] == i).astype(np.uint8)
        outer = cv2.findContours(own, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0][0]
        full = cv2.drawContours(np.zeros_like(own), [outer], 0, 1, -1)
        area = int(full.sum())
        if area < 0.85 * cv2.contourArea(cv2.convexHull(outer)):
            continue
        inner = new[near] & cv2.dilate(full, disk(F // 2))
        parts = cv2.findContours(inner, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0]
        if len(parts) != 1:
            continue
        (cx, cy), (a, b), angle = cv2.minAreaRect(parts[0])
        got = cv2.contourArea(parts[0])
        if min(a, b) < 2 * F or got < 0.85 * a * b or not 0.3 * area <= got <= 1.3 * area or max(a, b) > 1.6 * min(a, b):
            continue
        mid = (float(cen[i][0] - x + 8), float(cen[i][1] - y + 8))
        if np.hypot(cx - mid[0], cy - mid[1]) > 1.5 * F:
            continue
        k = np.sqrt(area / (a * b))
        pts = np.rint(cv2.boxPoints((mid, (a * k, b * k), angle))).astype(np.int32)
        rect = cv2.fillPoly(np.zeros_like(own), [pts], 1)
        out.append((near, rect & (1 - (full & (1 - own)))))
    return out


def square(tex, new):
    """Today's layer texture with square corners where the SS mask `new` has them: only the coverage changes, and the
    value and light of the texels that become solid. Everything else is today's, byte for byte."""
    a = tex[PAD:PAD + OUT, PAD:PAD + OUT]
    do = (LIN[a[..., 0]] - 0.5) * 2 * COV_S                 # today's distance, from its texture
    old = (cv2.resize(do, (SS, SS), interpolation=cv2.INTER_LINEAR) > 0).astype(np.uint8)
    d = sharpen(do, new)
    pipes = chimneys(old, new)
    if pipes:
        sq, at = old.copy(), np.zeros((SS, SS), np.float32)
        for near, rect in pipes:
            sq[near] = (sq[near] & (1 - cv2.dilate(old[near], disk(1)))) | rect
            at[near] = 1
        at = cv2.resize(at, (OUT, OUT), interpolation=cv2.INTER_AREA) > 0.99
        d = np.where(at, np.clip(coverage_distance(sq), -COV_S, COV_S), d)
    changed = np.abs(d - do) > 0.02
    if not changed.any():
        return tex
    out = tex.copy()
    core = out[PAD:PAD + OUT, PAD:PAD + OUT]
    core[..., 0] = np.where(changed, srgb_byte(0.5 + d / (2 * COV_S)), a[..., 0])
    grown = changed & (d > -0.6) & (do <= 0)                # today had nothing: its nearest solid's value and light
    if grown.any() and (do > 0).any():
        iy, ix = ndi.distance_transform_edt(do <= 0, return_distances=False, return_indices=True)
        for ch in (1, 2):
            core[..., ch][grown] = a[..., ch][iy[grown], ix[grown]]
    return out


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
    os.makedirs(IMG, exist_ok=True)
    if args.from_textures:
        vol = unpack()
    else:
        verts, ntri = load_triangles()
        print(f"{ntri} solid triangles")
        bits, tops, nrm = layer_bits(verts)
        mark("peeled")
        vol, play = to_layers(bits)
        del bits
        print(f"{add_walls(vol, verts, play)} steep faces drawn as walls")
        print("tidied:", tidy(vol))
        mark("today's layers")
        ss = outlines(peel_outlines(verts), verts, tops, nrm)
        del verts
    per = vol.reshape(LAYERS, -1).sum(1)
    print("solid texels per layer:", " ".join(f"{int(z0)}:{int(n)}" for z0, n in zip(Z0 + DZ * np.arange(LAYERS), per)))
    if not args.from_textures:
        for name in os.listdir(IMG):
            if re.match(r"rp_vol_.*\.(png|vtex)$", name):
                os.remove(os.path.join(IMG, name))
        H = Heights(vol, tops, nrm)
        with ThreadPoolExecutor(3) as pool:       # H caches and is not thread-safe: pack in turn, square in threads
            jobs = []
            for L in range(LAYERS):
                tex = pack(vol, H, L)
                jobs.append(pool.submit(lambda t, L: write_texture(f"rp_vol_{L}", square(t, ss[L])), tex, L))
                if len(jobs) > 3:
                    jobs[-4].result()
            for j in jobs:
                j.result()
        mark("packed")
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
    if INSTALLED:
        src = open(JS, "rb").read().decode("utf-8")
        src, n = re.subn(r"  // REPLAY-VOL:START.*?// REPLAY-VOL:END", lambda m: block, src, flags=re.S)
        if n != 1:
            raise SystemExit("REPLAY-VOL markers not found in pg_replay.js")
        open(JS, "wb").write(src.encode("utf-8"))
    else:
        open(BLOCK, "wb").write((block + "\r\n").encode("utf-8"))
    for zc in (-600, 300, 800, 1300, 1800, 2600):
        cut_preview(vol, zc, os.path.join(PREVIEW, f"cut_{zc}.png"))
    print(f"rp_vol_0..{TEXTURES - 1} written; previews ->", PREVIEW)


if __name__ == "__main__":
    main()

"""The MATCH REPLAY's building shader for pak11: the game's Panorama pixel shader file with the `hue` blend mode's
textured variants replaced by scripts/shader/buildings.hlsl (each wall and roof panel of the replay's 3D stack cut and
shaded from rp_city's heights).

Output: detailed_postgame/raw/shaders/vfx/panorama_pc_50_ps.vcs, tracked and shipped as it is by
build_detailed_postgame.ps1 (the build does not compile shaders).

Rules (docs/2026-12-19-panorama-custom-shader-research.md, found live on build 6913):
  - every DXBC blob keeps its stock size (a different size breaks every Panorama draw);
  - the compressed frame must fit what the engine reads (Vcs.frame_budget);
  - an Image with `-s2-mix-blend-mode: X` uses the (X, D_TEXTURETYPE 1..3) variant.
The stock game CSS never uses blend modes 1-8, so their other variants become a plain alpha-over stub (frees
compressed space); blend mode 0 (every stock panel) stays byte-identical.

The patch is tied to one stock file: STOCK_MD5 (core/shaders_pc_dir.vpk, unchanged from build 6913 to 6915). After a
game update that changes it, this script refuses to run; update STOCK_MD5 and stock_combos.txt (Source2Viewer-CLI
--shader_list_combos of the new file) and rebuild, or the shipped file would replace a newer stock shader.
Needs the game installed (the stock file and the zstd dictionary in materialsystem2.dll) and d3dcompiler_47.dll.
Usage: py detailed_postgame/scripts/gen-replay-shader.py
"""
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "shader"))
import vcs_tool as vt  # noqa: E402

MODULE = os.path.dirname(HERE)
OUT = os.path.join(MODULE, "raw", "shaders", "vfx", "panorama_pc_50_ps.vcs")
GAME = os.environ.get("DEADLOCK_GAME", r"F:\SteamLibrary\steamapps\common\Deadlock\game")
SHADERS_VPK = os.path.join(GAME, "core", "shaders_pc_dir.vpk")
STOCK_PATH = "shaders/vfx/panorama_pc_50_ps.vcs"
STOCK_MD5 = "9f68f36bcb6cfe792c50a3de8a9cb59c"   # builds 6913 and 6915

# The layer textures (gen-replay-volume.py rp_vol_0..23, pg_replay.js VOL): VOL_TEX px over the map square (21,504
# world units), LAYERS layers of DZ world units, layer PT t + c in colour channel c of texture t. Layer GS is the first
# above the street (layer 11 holds the street at about 256) and the first in the roof colours; below it, street colour.
VOL_TEX, LAYERS, PT, GS = 2144, 47, 2, 12
VOL_PAD = 48                       # of VOL_TEX, on every side, is past the map (gen-replay-volume.py PAD, pg_replay.js VOL.pad)
MAP_TEX = VOL_TEX - 2 * VOL_PAD    # texels across the map square
DZ, WORLD = 115.0, 21504.0


# the replay's dark blockout (look B, the first pak11 shader, user's pick 2026-12-20) with its NPR highlights back (user
# 2026-12-20: "bring back the npr highlights"; the outlines on every layer edge in 2D were noise and stay off there)
TINT_M = (1.0, 0.2, -1.0)          # per unit of v: x 1.5 red, x 0.5 blue at the south edge, the other way in the north (0.8 read faint live)
ROOF_HI, STREET = (0.50, 0.47, 0.43), (0.24, 0.222, 0.199)      # sRGB: the top layer's roof, the street
V_BASE, V_SPAN = 0.5, 0.4          # gen-replay-volume.py V_BASE, V_SPAN (the validator compares VTOP and VSPAN below)
STREET_L = GS - 0.5                # the street's height in layers: the middle of layer GS - 1 (gen-replay-volume.py Z0)


def ramp(f):
    """The colour ramp's float3 literal: 2 f(street, slope per layer) per channel, linear. Twice: the shader multiplies
    by the light, 0.5 on flat ground (rp_vol_t's blue, gen-replay-volume.py shade_value)."""
    lo, hi = ([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] for c in (STREET, ROOF_HI))
    return "float3(%.6f,%.6f,%.6f)" % tuple(2 * f(a, (b - a) / (LAYERS - GS)) for a, b in zip(lo, hi))


LOOK = {
    # grey-brown, not blue (user 2026-12-20: "change the base world to grey brownish dark")
    # the street lifted from (0.135, 0.125, 0.112) and the walls darkened from 0.45 (user 2026-12-21: "the floor is too
    # dark to diff at the wall or the floor"): street and wall at street level were 1.00 : 1 to 1.14 : 1 in luminance;
    # the street stays dark enough for the Sapphire ring (#4D7FE0) at 3.0 : 1
    # The colour by true height, every layer (2026-12-21: below layer GS every layer was the street's flat colour, so
    # a ramp down to an underpass showed only its outline: user, the ramp "reads as 2 flat steps"): the street's
    # colour at the street, ROOF_HI's at the top of the top layer, the same slope under the street (black from about
    # 10 layers under it). With c = layer + 1 and s = the value / LAYERS (buildings.hlsl), the height in layers is
    # c - 1 + (s LAYERS - V_BASE) / V_SPAN and the colour SC + c SA + s SB
    "SA": ramp(lambda a, d: d), "SB": ramp(lambda a, d: d * LAYERS / V_SPAN),
    "SC": ramp(lambda a, d: a - d * (1 + V_BASE / V_SPAN + STREET_L)),
    # the rim is added to the roof: about the light cream (0.78, 0.75, 0.70) on a mid roof
    "EDGE": "float3(%.4f,%.4f,%.4f)" % tuple(0.7 * x for x in (0.5711, 0.5225, 0.4480)),
    # the teams' tint, x (v TINTM + TINTM0) with v 0 north .. 1 south: sapphire for the Archmother's north, amber for
    # the Hidden King's south (user 2026-12-20: "the gradient color of the 3d map of the arch mother and the hidden king")
    # (v = (uv.y VOL_TEX - VOL_PAD) / MAP_TEX: the texture is wider than the map)
    "TINTM": "float3(%.5f,%.5f,%.5f)" % tuple(x * VOL_TEX / MAP_TEX for x in TINT_M),
    "TINTM0": "float3(%.5f,%.5f,%.5f)" % tuple(1 - 0.5 * x - x * VOL_PAD / MAP_TEX for x in TINT_M),
    "W0": "0.18",                       # a wall: its layer's colour x W0 (linear; 0.45 before 2026-12-21)
    # a wall's dark fades in with the tilt: x max(1 - WK n, W0), n = tan(incidence) x SPP (full from about 10 degrees).
    # Top-down an outline's lean (under half a texel) is not a wall to see, and the test's texel back along the ray
    # drew a dark line under every roof (2026-12-21); a solid the HEIGHT cut goes through (over VCOV) stays W0
    "WK": "0.41",
    # highlight = the blend towards the layer above (VTOP .. VCOV, half a texel beside a full-height roof) x
    # saturate(screen px per texel x tan(incidence) x EK - EK0): none top-down, and it thins out with the zoom (under
    # a px a texel the RIM-px line of 2026-12-20 broke into dots: live 2026-12-21 with EK 4, EK0 0.3). Was EK 1.2,
    # EK0 0.5; now from 0.33 px a texel x tan(incidence), full from 1
    "EK": "1.5", "EK0": "0.5",
    "SPP": f"{DZ / WORLD * MAP_TEX:.4f}",  # samples per unit tan(incidence): one per texel across the slab
    # the layer values (gen-replay-volume.py V_*): solid from VBASE (the slab's bottom) to VTOP (its top), VCOV the
    # layer above on it; the rim's field ends under VLINE (V_VIRTUAL, 0.49, is inside: a ramp's foot draws no line)
    "VTOP": "0.9", "VBASE": "0.5", "VSPAN": "0.4", "VCOV": "0.95", "VLINE": "0.2",
    # a roof where the value a step back along the ray is within JUMP (a ramp's changes by under 0.04 a texel; an
    # outline's by 0.5 to 0.9)
    "JUMP": "0.15",
    # the same slope across the ray, measured over GO of a texel (the value is bilinear: its slope inside a texel is
    # exact; a wider probe paints a dark band inside a roof along one side)
    "GO": "0.25",
    # the march's step beside a solid, texels (one texel through empty space): the teeth along a wall's edge are one
    # step long, 0.75 px at 3 px a texel. Emulated on the real textures (.tmp/m1/emu.py, 2026-12-21): 8 to 10 % more
    # samples at a 50 degree tilt, 50 % more top-down (where a pixel takes under 2 a layer)
    # 0.125 since build 6 (was 0.25): at a quarter the light line along a wall's foot (a band 0.05 of value wide) was
    # dashed and the roof rims a little hairier (live 2026-12-21, zoom 10); an eighth costs 8 to 13 % more samples
    # again at a tilt (emulated over all panels: 622 -> 670 a pixel at 50 degrees, 1270 -> 1437 at 74)
    "HS": "0.125",
    # v1 carries (layer + 1) / LAYERS in the layer's channel (pg_replay.js volWash): the shader's values are x U
    "LAYERS": f"{LAYERS}.0", "U": "(1.0 / LAYERS)",
    "TEX": f"{VOL_TEX:.1f}",
}
HEAD = """
Texture2D t0 : register(t0); SamplerState s0 : register(s0);
Texture2D t5 : register(t5); SamplerState s1 : register(s1);
"""
# Panorama blends premultiplied (ONE, INV_SRC_ALPHA) and passes v1.rgb = wash-color x opacity (live probe 2026-12-19)
STUB = HEAD + "float4 main(float4 v0 : TEXCOORD0, float4 v1 : TEXCOORD1) : SV_Target0 { return t0.Sample(s0, v0.xy) * v1 + float4(0, 0, 0, v0.z * 0); }"
STUB_TT0 = HEAD + "float4 main(float4 v0 : TEXCOORD0, float4 v1 : TEXCOORD1) : SV_Target0 { return v1 + float4(0, 0, 0, v0.z * 0); }"


def stock_bytes():
    import vpk
    data = vpk.open(SHADERS_VPK).get_file(STOCK_PATH).read()
    if hashlib.md5(data).hexdigest() != STOCK_MD5:
        raise SystemExit(f"{STOCK_PATH} in {SHADERS_VPK} is not the stock file this patch was made for "
                         f"(md5 {hashlib.md5(data).hexdigest()}): see the docstring")
    return data


def main():
    tmp = os.path.join(MODULE, "raw", ".stock_panorama_pc_50_ps.vcs")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(tmp, "wb").write(stock_bytes())
    try:
        combos = vt.read_combos(os.path.join(HERE, "shader", "stock_combos.txt"))
        zd, _ = vt.load_dictionary(os.path.join(GAME, "bin", "win64", "materialsystem2.dll"))
        v = vt.Vcs(tmp, zd)
    finally:
        os.remove(tmp)
    sizes = [s for o, s in v.blobs()]
    src = open(os.environ.get("DPS_BUILDINGS_HLSL") or os.path.join(HERE, "shader", "buildings.hlsl"), encoding="utf-8").read()
    bld = vt.strip_to_core(vt.compile_hlsl(src, defines=LOOK)[0])
    stub = vt.strip_to_core(vt.compile_hlsl(STUB)[0])
    stub0 = vt.strip_to_core(vt.compile_hlsl(STUB_TT0)[0])
    rep, slots = {}, []
    for i, c in combos.items():
        if c["mode"] == 0:
            continue
        if c["mode"] == 8 and c["tt"] in (1, 2, 3) and c["blur"] == 0:
            code = bld
            slots.append(i)
        else:
            code = stub0 if c["tt"] == 0 else stub
        if len(code) != sizes[i] and len(code) + 12 > sizes[i]:
            raise SystemExit(f"variant {i} (mode {c['mode']} tt {c['tt']}): {len(code)} B does not fit {sizes[i]} B")
        rep[i] = vt.pad_to(code, sizes[i])
    data, frame = v.build(rep)
    open(OUT, "wb").write(data)
    print(f"buildings {len(bld)} B in hue slots {slots} ({sizes[slots[0]]} B each); frame {frame}/{v.frame_budget()} B; "
          f"{len(data)} B, md5 {hashlib.md5(data).hexdigest()} -> {OUT}")


if __name__ == "__main__":
    main()

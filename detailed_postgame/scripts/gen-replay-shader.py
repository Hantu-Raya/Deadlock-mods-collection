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

# The layer textures (gen-replay-volume.py rp_vol_0..6, pg_replay.js VOL): VOL_TEX px over the map square (21,504
# world units), LAYERS layers of DZ world units, alpha bit k of texture t = layer PT t + k (k 0..7). Layer GS is the first above the
# street (layer 11 holds the street at about 256) and the first in the roof colours; below it, street colour.
VOL_TEX, LAYERS, PT, GS = 2048, 47, 7, 12
DZ, WORLD = 115.0, 21504.0


def lin(c):
    """sRGB 0..1 -> linear, as an HLSL float3 literal."""
    f = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return "float3(%.4f,%.4f,%.4f)" % tuple(f)


# the replay's dark blockout (look B, the first pak11 shader, user's pick 2026-12-20) with its NPR highlights back (user
# 2026-12-20: "bring back the npr highlights"; the outlines on every layer edge in 2D were noise and stay off there)
TINT_M = (1.0, 0.2, -1.0)          # per unit of v: x 1.5 red, x 0.5 blue at the south edge, the other way in the north (0.8 read faint live)
LOOK = {
    # grey-brown, not blue (user 2026-12-20: "change the base world to grey brownish dark")
    # the street lifted from (0.135, 0.125, 0.112) and the walls darkened from 0.45 (user 2026-12-21: "the floor is too
    # dark to diff at the wall or the floor"): street and wall at street level were 1.00 : 1 to 1.14 : 1 in luminance;
    # the street stays dark enough for the Sapphire ring (#4D7FE0) at 3.0 : 1
    "ROOF_HI": lin((0.50, 0.47, 0.43)), "STREET": lin((0.24, 0.222, 0.199)),
    # the rim is added to the roof: about the light cream (0.78, 0.75, 0.70) on a mid roof
    "EDGE": "float3(%.4f,%.4f,%.4f)" % tuple(0.7 * x for x in (0.5711, 0.5225, 0.4480)),
    # the teams' tint, x (v TINTM + TINTM0) with v 0 north .. 1 south: sapphire for the Archmother's north, amber for
    # the Hidden King's south (user 2026-12-20: "the gradient color of the 3d map of the arch mother and the hidden king")
    "TINTM": "float3(%.4f,%.4f,%.4f)" % TINT_M,
    "TINTM0": "float3(%.4f,%.4f,%.4f)" % tuple(1 - 0.5 * x for x in TINT_M),
    "W0": "0.18",                       # a wall: its layer's colour x W0 (linear; 0.45 before 2026-12-21)
    # highlight = roof rim within RIM screen px of the drop x saturate(screen px per texel x tan(incidence) x EK - EK0):
    # none top-down. The slope is only known within a texel of the edge, so a line is at most a texel wide: under about
    # a screen px a texel it breaks into dots (live 2026-12-21 with EK 4, EK0 0.3: dotted at the reset view's 0.34 px a
    # texel). Was EK 1.2, EK0 0.5; now from 0.33 px a texel x tan(incidence), full from 1
    "RIM": "1.75", "EK": "1.5", "EK0": "0.5",
    "SPP": f"{DZ / WORLD * VOL_TEX:.4f}",  # samples per unit tan(incidence): one per texel across the slab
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

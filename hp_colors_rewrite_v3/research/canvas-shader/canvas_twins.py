"""The window rules exist twice: as DX11 tokens (canvas_shader.py) and as HLSL for Vulkan (canvas_window.hlsl). This
check draws both on the same canvases with D3D11 WARP and compares every pixel, so a change to one that is not made to
the other fails here.

    python canvas_twins.py [cases] [first seed]      prints each difference; exit code 1 if there is any

Both sides wrap one plain vertex and pixel shader: the DX11 side is patched with patch_vs and patch_ps, the other side
calls the HLSL parts. What it does not cover: Valve's shader around the rules and the SPIR-V linking (spirv-val and the
live check do).
"""
import random
import struct
import sys

import numpy as np

import canvas_checks as K
import canvas_shader as C
import canvas_vulkan as VK

TEX = 4
BASE = """
cbuffer view : register(b1) { float4 row_x, row_y, row_z, row_w; };
Texture2D<float4> canvas : register(t%d);
SamplerState s : register(s0);
struct Link { float3 at : TEXCOORD0; float4 uv : TEXCOORD1; };
""" % TEX
VERTEX = BASE + """
struct Out { FLAG at : TEXCOORD0; float4 uv : TEXCOORD1; float4 pos : SV_Position; };
#ifdef PART_GROW
#define main grow
#include_part
#undef main
#endif
Out vertex(float3 p : POSITION, float2 uv : TEXCOORD0) {
    Out o;
#ifdef PART_GROW
    float4 gp, gu;
    grow(p, uv, gp, gu);
    p = gp.xyz; uv = gu.xy;
    o.at = float4(p, gp.w);
#else
    o.at = p;
#endif
    o.uv = uv.xyxy;
    o.pos = float4(dot(row_x.xyz, p), dot(row_y.xyz, p), 0.5, 1.0 + dot(row_w.xy, p.xy));
    return o;
}
"""
PIXEL = BASE + """
#include_part
float4 pixel(FLAG at : TEXCOORD0, float4 uv : TEXCOORD1) : SV_Target {
#ifdef TWIN
    float4 w, sharp;
    window_rules(uv, at.w, w, sharp);
    uv = w;
#endif
    if (at.x + at.y + at.z > 1e9) discard;             // never true: Valve's shader reads all of these too
    if (uv.z > 1000.0) discard;
    if (uv.w > 1000.0) discard;
    float4 c = canvas.Sample(s, uv.xy);
#ifdef TWIN
    float4 colour;
    cubic_rules(c, uv.xy, sharp, colour);
    c = colour;
#endif
    return float4(c.rgb * c.a, c.a);
}
"""


def _numbers():
    num = lambda x: repr(float(x))
    return {"CANVAS_W": num(C.CANVAS[0]), "CANVAS_H": num(C.CANVAS[1]), "MARK_X0": num(C.MARK_X0), "MARK_Y": num(C.MARK_Y),
            "HIDE_FROM": num(C.HIDE_FROM), "QUAD_X": num(C.QUAD[0]), "QUAD_Y": num(C.QUAD[1]), "MAX_TEXELS": num(C.MAX_TEXELS),
            "SCALE_STEPS": num(C.SCALE_STEPS), "HIDDEN_CODE": num(C.HIDDEN_CODE)}


def _part(name, rename):
    """One part of canvas_window.hlsl for the D3D compiler, which has no select(): the same code, other spelling."""
    with open(VK.HLSL, encoding="utf-8") as f:
        text = f.read()
    start = text.index("#ifdef PART_%s\n" % name)
    body = text[text.index("\n", start) + 1:text.index("#endif", start)]
    return body.replace("void main(", "void %s(" % rename).replace("select(", "SELECT(").replace("Texture2D<float4> canvas;", "")


def _temps(blob, least=12):
    """The blob declaring at least `least` temps: patch_ps expects Valve's shader, which has them."""
    out = []
    for name, data in C.V.dxbc_chunks(blob):
        if name in ("SHEX", "SHDR"):
            w = list(struct.unpack("<%dI" % (len(data) // 4), data))
            for i, code, _ in C.walk(w):
                if code == C.DCL_TEMPS:
                    w[i + 1] = max(w[i + 1], least)
            data = struct.pack("<%dI" % len(w), *w)
        out.append((name, data))
    return C.V.dxbc_build(out)


def twins():
    """((DX11 vertex, pixel), (HLSL vertex, pixel)), all as DXBC."""
    numbers = _numbers()
    shared = "#define SELECT(a, b, c) ((a) ? (b) : (c))\n"
    compile_ = lambda src, entry, target, **d: C.V.compile_hlsl(src, entry, target, defines={**numbers, **d})[0]
    plain_v = compile_(VERTEX.replace("#include_part", ""), "vertex", "vs_5_0", FLAG="float3")
    plain_p = compile_(PIXEL.replace("#include_part", ""), "pixel", "ps_5_0", FLAG="float3")
    left = C.patch_vs(plain_v), C.patch_ps(_temps(plain_p), TEX)
    vertex = VERTEX.replace("#include_part", _part("GROW", "grow"))
    pixel = PIXEL.replace("#include_part", shared + _part("WINDOW", "window_rules") + _part("CUBIC", "cubic_rules"))
    right = (compile_(vertex, "vertex", "vs_5_0", FLAG="float4", PART_GROW="1"),
             compile_(pixel, "pixel", "ps_5_0", FLAG="float4", TWIN="1"))
    return left, right


def case(seed):
    """(description, canvas, arguments of render) of one random picture: every window a renderer can ask for, broken and
    faded markers, no marker, other texture sizes, near and far views, tilted quads and quads of another shape."""
    r = random.Random(seed)
    size = r.choice([(400, 420), (400, 420), (400, 420), (200, 210), (600, 630)])
    canvas = K.test_canvas(size)
    if r.random() < .5:
        canvas = np.random.default_rng(seed).integers(0, 256, (size[1], size[0], 4), dtype=np.uint8)
        canvas[int(size[1] * 206 / 210):] = 0
    kind = r.choice(["marker"] * 6 + ["none", "broken", "broken"])
    n, X, Y = r.choice([0, 0, r.randrange(32), r.randrange(17)]), r.randint(-512, 511), r.randint(-512, 511)
    if r.random() < .7:
        X, Y = r.randint(-300, 300), r.randint(-210, 210)
    if kind != "none":
        colours = [list(c) for c in C.marker_colors3(n, X, Y)]
        if kind == "broken":
            for _ in range(r.randint(1, 3)):             # often the white and the magenta block, which start and end it
                colours[r.choice([0, 10, r.randrange(11)])][r.randrange(3)] = r.choice([0, 40, 100, 128, 150, 200, 235, 255])
        canvas = K.marked(canvas, n, X, Y, fade=r.choice([1.0, 1.0, .6, .2, .05, .01]), colors=colours)
    options = {"view": r.choice([1.0, 1.5, 3.0, 5.0]), "size": r.choice([(300, 315), (597, 627), (411, 200), (90, 97)])}
    if r.random() < .3:
        options["tilt"] = (r.uniform(-.002, .002), r.uniform(-.002, .002))
    if r.random() < .1:
        options["aspect"] = r.choice([1.0, 1.3])         # not the canvas quad: both must leave it alone
    elif r.random() < .1:
        options["inset"] = r.choice([(.1, .002), (.002, .1)])                      # the canvas shape on another texture: the same
    return "seed %d %s n=%d X=%d Y=%d %s %s" % (seed, kind, n, X, Y, size, options), canvas, options


def compare(gpu, pair, seed, tolerance=2 / 255):
    """(description, pixels only one side draws, pixels whose colour differs, pixels drawn)"""
    text, canvas, options = case(seed)
    a, b = (K.render(gpu, vs, ps, canvas, TEX, **options) for vs, ps in pair)
    drawn_a, drawn_b = a[..., 3] > 0, b[..., 3] > 0
    both = drawn_a & drawn_b
    return text, int((drawn_a != drawn_b).sum()), int((np.abs(a - b).max(axis=2)[both] > tolerance).sum()), int(both.sum())


def main(argv):
    count, first = int(argv[0]) if argv else 300, int(argv[1]) if len(argv) > 1 else 1
    gpu, pair, bad, drawn, edge = K.Gpu(), twins(), 0, 0, 0
    for seed in range(first, first + count):
        text, border, colour, both = compare(gpu, pair, seed)
        drawn, edge = drawn + both, edge + border
        # The two compilers round differently: a pixel centre exactly on the window's edge may fall on either side.
        if colour or border > max(4, both // 1000):
            bad += 1
            print("DIFFERENT %s: %d pixels drawn by one side only, %d other colours, %d drawn" % (text, border, colour, both))
    print("%d cases, %d pixels drawn by both, %d on an edge drawn by one side only, %d cases differ" % (count, drawn, edge, bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

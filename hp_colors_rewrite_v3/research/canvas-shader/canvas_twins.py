"""The Vulkan parts, run offline: canvas_window.hlsl compiled by DXC (what canvas_vulkan.py links into Valve's module) is
turned back into HLSL by SPIRV-Cross and drawn on D3D11 WARP next to the same source compiled by fxc, on the same
canvases. Also: both halves are built from this one source with the same numbers, and the SPIR-V parts pass spirv-val.

    python canvas_twins.py [cases] [first seed]      prints each difference; exit code 1 if there is any

What it does not cover: Valve's shader around the parts and the linking (spirv-val checks the linked modules; only the
game runs them). SPIRV-Cross is the spirv-cross.dll of the Source 2 Viewer CLI in .tmp, or SPIRV_CROSS=<dll>; without
one, only the compile and validation checks run.
"""
import ctypes as C
import glob
import os
import struct
import sys

import numpy as np

import canvas_shader as S
import canvas_vulkan as VK

SEMANTIC_TYPES = {1: "uint4", 2: "int4", 3: "float4"}


def spirv_cross():
    """The SPIRV-Cross C library, or None."""
    paths = [os.environ.get("SPIRV_CROSS", "")] + sorted(glob.glob(os.path.join(VK.ROOT, ".tmp", "*", "spirv-cross.dll")))
    for p in paths:
        if p and os.path.isfile(p):
            return C.CDLL(p)
    return None


def to_hlsl(lib, spv):
    """Shader Model 5.0 HLSL of a SPIR-V module."""
    context, ir, compiler, options, text = C.c_void_p(), C.c_void_p(), C.c_void_p(), C.c_void_p(), C.c_char_p()
    ok = lambda result: result == 0 or sys.exit("SPIRV-Cross failed: %d" % result)
    lib.spvc_context_create.argtypes = [C.c_void_p]
    lib.spvc_context_parse_spirv.argtypes = [C.c_void_p, C.c_void_p, C.c_size_t, C.c_void_p]
    lib.spvc_context_create_compiler.argtypes = [C.c_void_p, C.c_int, C.c_void_p, C.c_int, C.c_void_p]
    lib.spvc_compiler_create_compiler_options.argtypes = [C.c_void_p, C.c_void_p]
    lib.spvc_compiler_options_set_uint.argtypes = [C.c_void_p, C.c_int, C.c_uint]
    lib.spvc_compiler_install_compiler_options.argtypes = [C.c_void_p, C.c_void_p]
    lib.spvc_compiler_compile.argtypes = [C.c_void_p, C.c_void_p]
    lib.spvc_context_destroy.argtypes = [C.c_void_p]
    words = (C.c_uint32 * (len(spv) // 4)).from_buffer_copy(spv)
    ok(lib.spvc_context_create(C.byref(context)))
    ok(lib.spvc_context_parse_spirv(context, words, len(words), C.byref(ir)))
    ok(lib.spvc_context_create_compiler(context, 2, ir, 1, C.byref(compiler)))        # HLSL, takes the IR
    ok(lib.spvc_compiler_create_compiler_options(compiler, C.byref(options)))
    ok(lib.spvc_compiler_options_set_uint(options, 0x4000000 | 13, 50))               # HLSL_SHADER_MODEL
    ok(lib.spvc_compiler_install_compiler_options(compiler, options))
    ok(lib.spvc_compiler_compile(compiler, C.byref(text)))
    out = text.value.decode()
    lib.spvc_context_destroy(context)
    return out


def feeder(part, corners):
    """A vertex shader that hands the part its inputs from a constant buffer, one register each: `corners` sets of them
    (1: a full-screen triangle; 4: a rectangle whose clip position is in one more register)."""
    inputs = [(name, index, kind, reg) for name, index, kind, reg, _, _ in S.signature(part, "ISGN") if not name.startswith("SV_")]
    inputs.sort(key=lambda e: e[3])
    assert [e[3] for e in inputs] == list(range(len(inputs))), inputs
    fields = "".join("    %s v%d : %s%d;\n" % (SEMANTIC_TYPES[kind], reg, name, index) for name, index, kind, reg in inputs)
    stride = len(inputs) + (corners > 1)
    body = "".join("    o.v%d = %s(data[at + %d]);\n" % (reg, "asfloat" if kind == 3 else "", reg) for _, _, kind, reg in inputs)
    if corners == 1:
        position = "float4(id == 1 ? 3 : -1, id == 2 ? 3 : -1, 0.5, 1)"
        at = "0"
    else:
        position = "asfloat(data[at + %d])" % len(inputs)
        at = "corner[id] * %d" % stride
    code = """cbuffer c : register(b0) { uint4 data[64]; };
struct Out {
%s    float4 pos : SV_Position;
};
static const uint corner[6] = { 0, 1, 3, 0, 3, 2 };
Out main(uint id : SV_VertexID) {
    Out o;
    uint at = %s;
%s    o.pos = %s;
    return o;
}
""" % (fields, at, body, position)
    return S.V.compile_hlsl(code, target="vs_5_0")[0], [reg for _, _, _, reg in inputs]


def run(gpu, vs, ps, constants, canvas, size, formats):
    """Draws the feeder's triangles with `ps` into targets of `formats`; returns their contents."""
    P, U = C.c_void_p, C.c_uint
    ctx = gpu.ctx
    arr = lambda *x: (P * len(x))(*x)
    cb = gpu.buffer(constants.ljust(1024, b"\0"), 4)
    view = gpu.canvas(canvas, 28)
    targets = []
    for k, fmt in enumerate(formats):
        tex = gpu.texture(*size, fmt, bind=0x20)
        targets.append((tex, gpu.view(tex, 9), gpu.texture(*size, fmt, bind=0, usage=3, cpu=0x20000), fmt))
    gpu.call(ctx, 110, [], ret=None)
    for _, rtv, _, _ in targets:
        gpu.call(ctx, 50, [P, P], rtv, (C.c_float * 4)(0, 0, 0, 0), ret=None)
    gpu.call(ctx, 33, [U, P, P], len(targets), arr(*[t[1] for t in targets]), None, ret=None)
    gpu.call(ctx, 44, [U, P], 1, (C.c_float * 6)(0, 0, size[0], size[1], 0, 1), ret=None)
    gpu.call(ctx, 43, [P], gpu.raster, ret=None)
    gpu.call(ctx, 24, [U], 4, ret=None)
    gpu.call(ctx, 11, [P, P, U], gpu.compiled(vs, 12), None, 0, ret=None)
    gpu.call(ctx, 9, [P, P, U], gpu.compiled(ps, 15), None, 0, ret=None)
    gpu.call(ctx, 7, [U, U, P], 0, 1, arr(cb), ret=None)
    gpu.call(ctx, 8, [U, U, P], 0, 1, arr(view), ret=None)
    gpu.call(ctx, 13, [U, U], 6 if len(formats) == 2 else 3, 0, ret=None)
    out = []
    for tex, rtv, staging, fmt in targets:
        out.append(gpu.read(tex, staging, size, np.uint32 if fmt == 3 else np.float32))
    gpu.call(ctx, 110, [], ret=None)
    for tex, rtv, staging, _ in targets:
        for obj in (rtv, staging, tex):
            gpu.free(obj)
    gpu.free(cb)
    return out


def parts(lib):
    """{"fxc": (vertex, pixel), "dxc": (vertex, pixel)} as pixel shaders of canvas_window.hlsl, and the SPIR-V."""
    spirv = [VK.compile_part(p) for p in ("VERTEX", "PIXEL")]
    for spv in spirv:
        VK.validate(spv)
    with open(S.HLSL, encoding="ascii") as f:
        source = f.read()
    out = {"fxc": [S.V.compile_hlsl(source, target="ps_5_0", defines=S.defines(p))[0] for p in ("VERTEX", "PIXEL")]}
    if lib:
        # unoptimized: fxc's optimizer fails on SPIRV-Cross's text of the vertex part ("negate modifier")
        out["dxc"] = [S.V.compile_hlsl(to_hlsl(lib, spv), target="ps_5_0", flags=4)[0] for spv in spirv]
    return out, spirv


def pipeline(gpu, compiled, canvas, box, size, sd=1.0, pitch=0.0, yaw=0.0, scale=1.0, scene=None):
    """One compiler's parts from the canvas to the picture: the vertex part for the four corners of the canvas quad (shrunk
    by sd, as the game draws it; scene: its transform and view constants, by default canvas_checks.Parallel(pitch, yaw,
    scale)), the pixel part over the rectangle they span, box in the canvas' css. Returns (the corners' 8 outputs, colour,
    spot)."""
    import canvas_checks as K
    scene = scene or K.Parallel(pitch, yaw, scale)
    constant = np.frombuffer(scene.cb1(), np.float32).reshape(29, 4)
    given_to = struct.unpack("<12f", scene.t0()) + tuple(float(v) for k in S.VIEW for v in constant[k])
    vertex, pixel = compiled
    vs, _ = feeder(vertex, 1)
    W, H = canvas.shape[1], canvas.shape[0]
    corners = []
    for cx, cy in ((-1, 1), (1, 1), (-1, -1), (1, -1)):
        u, v = 1 / W if cx < 0 else 1 - 1 / W, 1 / H if cy > 0 else 1 - 1 / H
        constants = struct.pack("<4f4f32f", cx * 100.0 * sd, cy * 105.0 * sd, 0, 0, u, v, 0, 0, *given_to)
        got = run(gpu, vs, vertex, constants, canvas, (1, 1), [2] * 6 + [3] * 2)
        corners.append(((cx * 100.0 * sd, cy * 105.0 * sd), (u, v), [g[0, 0] for g in got]))
    vs, registers = feeder(pixel, 4)
    data = b""
    left, top, width, height = box
    for pos, uv, (place, spot, q0, q1, q2, q3, r0, r1) in corners:
        given = [spot, place, q0, q1, q2, q3, r0, r1]               # A, B, C0..C5 of the pixel part
        middle = np.array(S.CANVAS) / 2                             # where the corner is drawn, not what it shows: a group turns
        css = middle + place[:2] / np.array(pos) * (np.array(uv) * S.CANVAS - middle)
        clip = np.array([(css[0] - left) / width * 2 - 1, 1 - (css[1] - top) / height * 2, 0.5, 1], np.float32)
        data += b"".join(np.asarray(given[r]).tobytes() for r in registers) + clip.tobytes()
    colour, spot = run(gpu, vs, pixel, data, canvas, size, [2, 2])
    return [out for _, _, out in corners], colour, spot


def cases(seed):
    """(description, canvas, box, size, view): random markers as canvas_checks draws them, with any mode, body, shrink and
    pitch, broken ones, hidden ones and none."""
    import canvas_checks as K
    rng = np.random.default_rng(seed)
    regions, code, box, size = K.random_case(seed)
    sd, body = float(rng.choice([1.0, 0.59, 0.4, rng.uniform(0.2, 1)])), K.any_body(seed)
    seen = dict(sd=sd, pitch=float(rng.uniform(-89, 89)), yaw=float(rng.uniform(0, 360)))
    regions = [r + (int(rng.integers(len(S.MODES))),) for r in regions]
    moved, _ = K.view([K.placed(r, sd, body, code, seen["pitch"], K.standing(regions)) for r in regions])
    box = (moved[0] + 0.3, moved[1] + 0.3, moved[2], moved[3])
    size = (min(int(moved[2]), 600), min(int(moved[3]), 600))
    kind = str(rng.choice(["marker"] * 6 + ["broken", "broken", "hidden", "none"]))
    canvas = K.picture(seed, int(rng.choice([400, 400, 200, 600])))
    if kind != "none":
        blocks = S.marker(regions, S.HIDDEN_CODE if kind == "hidden" else code, body=body)
        if kind == "broken":
            k = int(rng.integers(3, len(blocks)))
            blocks[k] = tuple((v + 1) % 4 for v in blocks[k])
        canvas = K.stamp(canvas, blocks, float(rng.choice([1.0, 1.0, 0.4, 0.05])))
    text = "seed %d %s, %d regions, code %d, sd %.2f, pitch %.0f, body %s, box %s %s" % (seed, kind, len(regions), code, sd,
                                                                                seen["pitch"], body, np.round(box), size)
    return text, canvas, box, size, seen


def check_twins(gpu, check, count=80, first=1):
    print("\nthe Vulkan parts (DXC) against the DX11 ones (fxc), one source")
    lib = spirv_cross()
    compiled, spirv = parts(lib)
    check(all(spv[:4] == VK.MAGIC for spv in spirv), "both parts of %s compile with DXC (%d and %d B of SPIR-V, the same "
          "defines as fxc) and pass spirv-val" % (os.path.basename(S.HLSL), len(spirv[0]), len(spirv[1])))
    if not lib:
        print("  skipped: no spirv-cross.dll, the SPIR-V parts were not run")
        return
    bad, drawn, moved, worst = [], 0, 0, 0.0
    for seed in range(first, first + count):
        text, canvas, box, size, seen = cases(seed)
        a_corners, a_colour, a_spot = pipeline(gpu, compiled["fxc"], canvas, box, size, **seen)
        b_corners, b_colour, b_spot = pipeline(gpu, compiled["dxc"], canvas, box, size, **seen)
        vertex = True
        for a, b in zip(a_corners, b_corners):
            vertex &= all(np.allclose(x, y, rtol=1e-5, atol=1e-4) for x, y in zip(a[:6], b[:6]))
            vertex &= all(np.array_equal(x, y) for x, y in zip(a[6:], b[6:]))
        # the two compilers round differently: a pixel centre exactly on an edge may fall on either side
        differ = (np.abs(a_colour - b_colour).max(axis=2) > 2 / 255) | (np.abs(a_spot - b_spot).max(axis=2) > 2 / 255)
        pixels = int((a_colour[..., 3] > 0).sum())
        drawn, moved = drawn + pixels, moved + (a_corners[0][0][3] > 0)
        if not vertex or differ.sum() > max(4, pixels // 500):
            bad.append((text, "vertex outputs differ" if not vertex else "%d pixels differ" % differ.sum()))
        worst = max(worst, differ.sum() / max(pixels, 1))
    check(not bad and drawn > 100000 and moved > count // 2,
          "%d canvases drawn with both (%d with a valid marker): vertex outputs equal, %d pixels drawn, at most %.4f %% of "
          "one case's pixels differ %s" % (count, moved, drawn, 100 * worst, bad[:3]))
    import canvas_checks as K
    K.mode_checks(lambda canvas, sd, box, size, **seen: pipeline(gpu, compiled["dxc"], canvas, box, size, sd, **seen)[1],
                  "Vulkan (the DXC parts through SPIRV-Cross, on WARP)", check)
    K.camera_checks(lambda canvas, camera, box, size: pipeline(gpu, compiled["dxc"], canvas, box, size, camera.sd,
                                                               scene=camera)[1],
                    "Vulkan (the DXC parts through SPIRV-Cross, on WARP)", check, views=60)
    v5_twins(gpu, lib, compiled["dxc"], check)


def v5_twins(gpu, lib, new, check):
    """The plain mode of the DXC parts against the version 5 ones, byte for byte (canvas_checks.V5)."""
    import canvas_checks as K
    source = os.path.join(K.V5, "canvas_window.hlsl")
    if not os.path.isfile(source):
        print("  skipped: no version 5 source at %s" % source)
        return
    mine, defines = S.HLSL, S.defines                # the version 5 vertex part takes no third input: it is fed, unread
    S.HLSL, S.defines = source, lambda part: {**defines(part), "HEAD": "7", "REGION": "9", "VERSION": "5"}
    try:
        old = parts(lib)[0]["dxc"]
    finally:
        S.HLSL, S.defines = mine, defines
    differ, drawn = [], 0
    for seed in range(40):
        regions, code, box, size = K.random_case(seed)
        picture = K.picture(seed)
        for sd in (1.0, 0.59, 0.4):
            a = pipeline(gpu, new, K.stamp(picture, S.marker(regions, code, body=K.any_body(seed))), box, size, sd)
            b = pipeline(gpu, old, K.stamp(picture, K.marker5(regions, code)), box, size, sd)
            drawn += int((a[1][..., 3] > 0).sum())
            # the clip position, uv and q0..r1 of the four corners, then the picture
            same = all(np.array_equal(x, y) for p, q in zip(a[0], b[0]) for x, y in zip(p, q))
            if not (same and K.same(a[1], b[1])):
                differ.append((seed, sd))
    check(not differ and drawn > 100000, "plain mode: 120 pictures and their vertex outputs byte equal to the version 5 "
          "DXC parts, %d pixels drawn %s" % (drawn, differ[:5]))


def main(argv):
    import canvas_checks as K
    ok = True

    def check(cond, text):
        nonlocal ok
        ok &= bool(cond)
        print(("  ok   " if cond else "  FAIL ") + text)
    check_twins(K.Panel(), check, int(argv[0]) if argv else 300, int(argv[1]) if len(argv) > 1 else 1)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

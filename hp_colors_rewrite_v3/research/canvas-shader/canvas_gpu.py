"""GPU time of the HP overlays on the hardware D3D11 adapter: timestamp queries around N overlay draws.
Run with: python canvas_gpu.py [out.json]. It builds the DX11 shaders in memory and writes nothing into vendor/.
It waits while deadlock.exe runs. Constants, formats and the sampler are the harness's, not the game's.

Cases: stock; ours without a marker (the default); one region (the whole canvas) moved; 4 regions far apart; 8 regions
spread over 750 x 600 css. All at s = 1, 1.03 screen px a css at 1080p and twice that at 2160p.
"""
import ctypes as C
import json
import struct
import subprocess
import sys
import time

import numpy as np

import canvas_shader as S
from canvas_checks import Gpu, content_canvas, stamp

WARM, BLOCK, ROUNDS = 20, 30, 8                      # warm-up and measured frames a block; blocks a case
REPEAT = 4     # times the whole set of overlays is drawn between the two timestamps (the GPU stays busy); divided out


def game_running():
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq deadlock.exe", "/NH"], capture_output=True, text=True).stdout
    return "deadlock.exe" in out.lower()


def wait_for_no_game():
    waited = 0
    while game_running():
        time.sleep(15)
        waited += 15
    return waited


# ---- the device ----------------------------------------------------------------------------------------------------
class Hardware(Gpu):
    def __init__(s):
        super().__init__(driver=1)

    def adapter(s):
        dxgi, adapter = C.c_void_p(), C.c_void_p()
        iid = (C.c_ubyte * 16)(*__import__("uuid").UUID("54ec77fa-1377-44e6-8c32-88fd5f44c84c").bytes_le)
        s.call(s.dev, 0, [C.c_void_p, C.c_void_p], iid, C.byref(dxgi))
        s.call(dxgi, 7, [C.c_void_p], C.byref(adapter))
        desc = C.create_string_buffer(512)
        s.call(adapter, 8, [C.c_void_p], desc)
        return desc.raw[:256].decode("utf-16-le").split("\0")[0]

    def create(s, index, desc):
        out = C.c_void_p()
        s.call(s.dev, index, [C.c_void_p, C.c_void_p], desc, C.byref(out))
        return out


class Scene:
    def __init__(s, gpu, shaders, canvases, tex):
        s.gpu, s.tex = gpu, tex
        ctx = gpu.ctx
        P, U = C.c_void_p, C.c_uint
        s.arr = lambda *x: (P * len(x))(*x)
        s.shaders = {k: (gpu.shader(v, 12), gpu.shader(p, 15)) for k, (v, p) in shaders.items()}
        s.canvases = {k: [gpu.view(gpu.texture(400, 420, 28, c.tobytes(), 1600)) for _ in range(40)]
                      for k, c in canvases.items()}
        vec = lambda n, **rows: b"".join(struct.pack("<4f", *rows.get("r%d" % i, (0, 0, 0, 0))) for i in range(n))
        s.vec = vec
        verts = b""
        for cx, cy in ((-1, 1), (1, 1), (1, -1), (-1, 1), (1, -1), (-1, -1)):
            u = 1 / 400 if cx < 0 else 1 - 1 / 400
            v = 1 / 420 if cy > 0 else 1 - 1 / 420
            verts += struct.pack("<3f2fI3f4f", cx * 100.0, cy * 105.0, 0, u, v, 0, 0, 0, -1, 1, 0, 0, 1)
        vbs = [gpu.buffer(verts, 1), gpu.buffer(struct.pack("<4II", 0, 0, 0, 0, 0) * 6, 1)]

        class Elem(C.Structure):
            _fields_ = [("name", C.c_char_p)] + [(n, C.c_uint) for n in ("index", "format", "slot", "offset", "cls", "step")]
        wanted = {("POSITION", 0): (6, 0, 0), ("TEXCOORD", 0): (16, 0, 12), ("NORMAL", 0): (6, 0, 24),
                  ("TANGENT", 0): (2, 0, 36), ("BLENDINDICES", 0): (3, 1, 0), ("TEXCOORD", 13): (42, 1, 16)}
        elems = (Elem * len(wanted))(*[Elem(n.encode(), i, f, sl, off, 0, 0) for (n, i), (f, sl, off) in wanted.items()])
        vsb = shaders["stock"][0]
        layout = P()
        gpu.call(gpu.dev, 11, [P, U, C.c_char_p, C.c_size_t, P], elems, len(wanted), vsb, len(vsb), C.byref(layout))
        sampler = gpu.create(23, struct.pack("<4IfII4fff", 0x15, 3, 3, 3, 0, 1, 1, 0, 0, 0, 0, 0, 1000))
        raster = gpu.create(22, struct.pack("<3Ii2f4I", 3, 1, 0, 0, 0, 0, 1, 0, 0, 0))
        target = struct.pack("<7iI", 1, 2, 6, 1, 2, 6, 1, 15)
        blend = gpu.create(20, struct.pack("<2i", 0, 0) + target * 8)
        depth = gpu.create(21, struct.pack("<3ii2B2x8i", 1, 0, 4, 0, 0, 0, 1, 1, 1, 8, 1, 1, 1, 8))
        t1 = gpu.buffer(struct.pack("<8I", 0xFFFFFFFF, 0, 0, 0, 0, 0, 0, 0), 8, 32)
        ones = gpu.view(gpu.texture(1, 1, 2, struct.pack("<4f", 1, 1, 1, 1), 16))
        cb_ps0 = gpu.buffer(vec(41, r12=(0, 0, 1, 0), r25=(1, 0, 0, 0), r26=(0, 1, 0, 0), r27=(0, 0, 1, 0),
                                r29=(1, 0, 0, 0), r30=(0, 1, 0, 0), r31=(0, 0, 1, 0), r40=(0, 0, 1, 0)), 4)
        cb_vs0, cb3, cb4 = gpu.buffer(vec(29), 4), gpu.buffer(vec(6), 4), gpu.buffer(vec(301), 4)
        one_ = lambda fn, slot, obj: gpu.call(ctx, fn, [U, U, P], slot, 1, s.arr(obj), ret=None)
        gpu.call(ctx, 17, [P], layout, ret=None)
        gpu.call(ctx, 18, [U, U, P, P, P], 0, 2, s.arr(*vbs), (U * 2)(52, 20), (U * 2)(0, 0), ret=None)
        gpu.call(ctx, 24, [U], 4, ret=None)
        gpu.call(ctx, 43, [P], raster, ret=None)
        gpu.call(ctx, 35, [P, P, U], blend, None, 0xFFFFFFFF, ret=None)
        gpu.call(ctx, 36, [P, U], depth, 0, ret=None)
        one_(7, 0, cb_vs0)
        one_(16, 0, cb_ps0)
        one_(16, 3, cb3)
        one_(16, 4, cb4)
        one_(25, 1, gpu.view(t1))                              # VS t0 is the object transform, set per overlay
        one_(8, 1, ones)
        one_(8, tex + 1, ones)
        for slot in range(6):
            one_(10, slot, sampler)
        s.one_ = one_
        s.queries = {kind: [gpu.create(24, struct.pack("<2I", q, 0)) for _ in range(WARM + BLOCK)]
                     for kind, q in (("d", 3), ("a", 2), ("b", 2))}
        s.stats = gpu.create(24, struct.pack("<2I", 4, 0))

    def layout(s, width, height, count, stacked):
        """The render target, the view constants and one object transform an overlay."""
        gpu, ctx, P, U = s.gpu, s.gpu.ctx, C.c_void_p, C.c_uint
        d = 1.03 * height / 1080                              # screen px a css: 206 x 216 at 1080p
        target = gpu.texture(width, height, 10, bind=0x20)    # RGBA16F
        depth = gpu.texture(width, height, 40, bind=0x40)     # D32F
        s.rtv, s.dsv = gpu.view(target, 9), gpu.view(depth, 10)
        cb1 = gpu.buffer(s.vec(29, r0=(2 * d / width, 0, 0, 0), r1=(0, 2 * d / height, 0, 0), r3=(0, 0, .5, 1),
                               r17=(0, 0, 0, 1)), 4)
        s.one_(7, 1, cb1)                                     # the object to clip rows, to both stages
        s.one_(16, 1, cb1)
        cols, rows = (4, 3) if count == 12 else (8, 5)
        s.transforms = []
        for i in range(count):
            x = 0.0 if stacked else ((i % cols + .5) / cols - .5) * width / d
            y = 0.0 if stacked else (.5 - (i // cols + .5) / rows) * height / d
            buf = gpu.buffer(struct.pack("<12f", 1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, 0), 8, 48)
            s.transforms.append(gpu.view(buf))
        gpu.call(ctx, 33, [U, P, P], 1, s.arr(s.rtv), s.dsv, ret=None)
        gpu.call(ctx, 44, [U, P], 1, (C.c_float * 6)(0, 0, width, height, 0, 1), ret=None)
        gpu.call(ctx, 53, [P, U, C.c_float, C.c_ubyte], s.dsv, 1, 1.0, 0, ret=None)

    def frame(s, case, shader, canvas):
        gpu, ctx, P, U = s.gpu, s.gpu.ctx, C.c_void_p, C.c_uint
        vs, ps = s.shaders[shader]
        gpu.call(ctx, 11, [P, P, U], vs, None, 0, ret=None)
        gpu.call(ctx, 9, [P, P, U], ps, None, 0, ret=None)
        for i, t in enumerate(s.transforms):
            s.one_(25, 0, t)
            s.one_(8, s.tex, s.canvases[canvas][i])
            s.one_(25, S.VERTEX_TEX, s.canvases[canvas][i])      # the canvas, to the vertex stage
            gpu.call(ctx, 13, [U, U], 6, 0, ret=None)

    def data(s, query, kind):
        out = kind()
        while s.gpu.call(s.gpu.ctx, 29, [C.c_void_p, C.c_void_p, C.c_uint, C.c_uint], query, C.byref(out),
                         C.sizeof(out), 0) != 0:
            pass
        return out

    def block(s, case, shader, canvas):
        """GPU ms of BLOCK frames after WARM warm-up frames, submitted back to back."""
        gpu, ctx, P = s.gpu, s.gpu.ctx, C.c_void_p
        q = s.queries
        for f in range(WARM + BLOCK):
            gpu.call(ctx, 50, [P, P], s.rtv, (C.c_float * 4)(.1, .1, .1, 1), ret=None)
            gpu.call(ctx, 27, [P], q["d"][f], ret=None)
            gpu.call(ctx, 28, [P], q["a"][f], ret=None)
            for _ in range(REPEAT):
                s.frame(case, shader, canvas)
            gpu.call(ctx, 28, [P], q["b"][f], ret=None)
            gpu.call(ctx, 28, [P], q["d"][f], ret=None)
        gpu.call(ctx, 111, [], ret=None)
        out = []

        class Disjoint(C.Structure):
            _fields_ = [("frequency", C.c_uint64), ("disjoint", C.c_int)]
        for f in range(WARM + BLOCK):
            d = s.data(q["d"][f], Disjoint)
            a, b = s.data(q["a"][f], C.c_uint64), s.data(q["b"][f], C.c_uint64)
            if f >= WARM and not d.disjoint:
                out.append((b.value - a.value) / d.frequency * 1000 / REPEAT)
        return out

    def invocations(s, case, shader, canvas):
        gpu, ctx, P = s.gpu, s.gpu.ctx, C.c_void_p
        gpu.call(ctx, 27, [P], s.stats, ret=None)
        s.frame(case, shader, canvas)
        gpu.call(ctx, 28, [P], s.stats, ret=None)
        return s.data(s.stats, C.c_uint64 * 11)[7]


# (X, Y, x, y, w, h, stretch): the pieces of content_canvas() are the name, the number, the bar, the lower line, rings, ...
CASES = {
    "stock": None,
    "no marker": None,
    "1 region moved": [(-60, -90, 0, 0, 200, 206, 0)],
    "4 far apart": [(-220, -160, 30, 6, 140, 16, 0), (300, -140, 24, 40, 154, 20, 0), (-200, 270, 48, 20, 106, 20, 0),
                    (290, 260, 30, 74, 72, 18, 0)],
    "8 over 750x600": [(-275, -195, 30, 6, 140, 16, 0), (335, -195, 24, 40, 154, 20, 0), (-275, 385, 48, 20, 106, 20, 0),
                       (403, 387, 30, 74, 72, 18, 0), (-275, 90, 38, 60, 100, 14, 0), (375, 90, 104, 72, 70, 22, 0),
                       (40, -195, 24, 40, 154, 20, 0), (30, 385, 48, 20, 106, 20, 0)],
}


def main(argv):
    rep = {}
    S.build(files=S.stock(), report=rep)
    sv, sp = rep["vs"]["patched"][0], rep["ps"]["patched"][0]
    tex = S.texture_register(rep["ps"]["stock"], sp[1][0], 0)
    shaders = {"stock": (sv[2][0], sp[2][0]), "ours": (sv[3][0], sp[3][0])}
    plain = content_canvas()
    canvases = {name: stamp(plain, S.marker(regions)) if regions else plain for name, regions in CASES.items()}
    cases = [(name, "stock" if name == "stock" else "ours", name) for name in CASES]
    gpu = Hardware()
    name = gpu.adapter()
    print("adapter: %s, feature level %x" % (name, gpu.level))
    scene = Scene(gpu, shaders, canvases, tex)
    result = {"adapter": name, "frames": BLOCK * ROUNDS, "scenarios": []}
    for width, height in ((1920, 1080), (3840, 2160)):
        for count in (12, 40):
            for stacked in (False, True):
                waited = wait_for_no_game()
                scene.layout(width, height, count, stacked)
                for case in cases:                            # one unmeasured pass brings the clocks up
                    scene.block(*case)
                got = {c[0]: [] for c in cases}
                interrupted = 0
                round_ = 0
                while round_ < ROUNDS:
                    waited += wait_for_no_game()
                    one_round = {}
                    for c in cases if round_ % 2 == 0 else cases[::-1]:
                        waited += wait_for_no_game()
                        one_round[c[0]] = scene.block(*c)
                    if game_running():                       # it started during the round: measure that round again
                        interrupted += 1
                        continue
                    for k, v in one_round.items():
                        got[k] += v
                    round_ += 1
                row = {"size": "%dx%d" % (width, height), "count": count, "stacked": stacked, "waited_s": waited,
                       "rounds_repeated": interrupted, "cases": {}}
                for c in cases:
                    v = np.array(got[c[0]])
                    row["cases"][c[0]] = {"median": float(np.median(v)), "p10": float(np.percentile(v, 10)),
                                          "p90": float(np.percentile(v, 90)), "frames": len(v),
                                          "ps_invocations": scene.invocations(*c)}
                result["scenarios"].append(row)
                print("%s, %d overlays, %s (waited %d s)" % (row["size"], count, "stacked" if stacked else "spread", waited))
                for k, v in row["cases"].items():
                    print("  %-16s %7.3f ms  [%.3f .. %.3f]  %6.2f M PS  n=%d"
                          % (k, v["median"], v["p10"], v["p90"], v["ps_invocations"] / 1e6, v["frames"]))
                sys.stdout.flush()
    if argv:
        with open(argv[0], "w") as f:
            json.dump(result, f, indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])

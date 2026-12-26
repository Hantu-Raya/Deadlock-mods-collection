"""Offline self-check of canvas_shader.py: container checks and D3D11 WARP renders of stock against patched.
Run with: python canvas_shader.py"""
import ctypes as C, hashlib, struct

from canvas_shader import (V, CANVAS, ENDIF, HIDE_FROM, IF, LD, MARK_X0, MAX_TEXELS, QUAD, RETC, STAGES, Vcs, _ps_window,
                           _cubic, build, instruction_count, marker_colors3, patch_ps, patch_vs, stock, texture_register,
                           walk)


# ---- offline self-check ------------------------------------------------------------------------------------------------
def _guid(t):
    import uuid
    return (C.c_ubyte * 16)(*uuid.UUID(t).bytes_le)


class Gpu:
    """A D3D11 WARP (software) device, enough to draw the stock and the patched world-panel quad."""

    def __init__(s):
        s.d3d = C.WinDLL("d3d11.dll")
        dev, ctx, level = C.c_void_p(), C.c_void_p(), C.c_uint()
        hr = s.d3d.D3D11CreateDevice(None, 5, None, 0, None, 0, 7, C.byref(dev), C.byref(level), C.byref(ctx))
        assert hr == 0, hex(hr & 0xFFFFFFFF)
        s.dev, s.ctx = dev, ctx
        s.made = []         # objects of the current draw, released after it

    def release(s):
        s.call(s.ctx, 110, [], ret=None)                     # ClearState
        for obj in s.made:
            s.call(obj, 2, [], ret=C.c_ulong)
        s.made.clear()
        s.call(s.ctx, 111, [], ret=None)                     # Flush

    @staticmethod
    def call(obj, index, types, *args, ret=C.c_long):
        vt = C.cast(obj, C.POINTER(C.POINTER(C.c_void_p))).contents
        r = C.WINFUNCTYPE(ret, C.c_void_p, *types)(vt[index])(obj, *args)
        if ret is C.c_long:
            assert r >= 0, ("D3D11 call failed", index, hex(r & 0xFFFFFFFF))
        return r

    def buffer(s, data, bind, stride=0):
        desc = (C.c_uint * 6)(len(data), 0, bind, 0, 0x40 if stride else 0, stride)
        init = (C.c_void_p * 2)(C.cast(C.c_char_p(data), C.c_void_p), None)
        out = C.c_void_p()
        s.call(s.dev, 3, [C.c_void_p] * 3, desc, init, C.byref(out))
        s.made.append(out)
        return out

    def texture(s, w, h, fmt, data=None, pitch=0, bind=8, usage=0, cpu=0):
        desc = (C.c_uint * 11)(w, h, 1, 1, fmt, 1, 0, usage, bind, cpu, 0)

        class Init(C.Structure):
            _fields_ = [("p", C.c_char_p), ("pitch", C.c_uint), ("slice", C.c_uint)]
        out = C.c_void_p()
        s.call(s.dev, 5, [C.c_void_p] * 3, desc, C.byref(Init(data, pitch, 0)) if data else None, C.byref(out))
        s.made.append(out)
        return out

    def mipped(s, levels, fmt):
        """A texture with the given RGBA8 mip chain (level 0 first)."""
        class Init(C.Structure):
            _fields_ = [("p", C.c_char_p), ("pitch", C.c_uint), ("slice", C.c_uint)]
        h, w = levels[0].shape[:2]
        desc = (C.c_uint * 11)(w, h, len(levels), 1, fmt, 1, 0, 0, 8, 0, 0)
        data = (Init * len(levels))(*[Init(a.tobytes(), a.shape[1] * 4, 0) for a in levels])
        out = C.c_void_p()
        s.call(s.dev, 5, [C.c_void_p] * 3, desc, data, C.byref(out))
        s.made.append(out)
        return out

    def view(s, resource, index=7):
        out = C.c_void_p()
        s.call(s.dev, index, [C.c_void_p] * 3, resource, None, C.byref(out))
        s.made.append(out)
        return out

    def shader(s, blob, index):
        out = C.c_void_p()
        s.call(s.dev, index, [C.c_void_p, C.c_size_t, C.c_void_p, C.c_void_p], blob, len(blob), None, C.byref(out))
        s.made.append(out)
        return out


def render(gpu, vs, ps, canvas, tex_reg, view=3.0, size=(600, 630), aspect=CANVAS[1] / CANVAS[0], fmt=28,
           mips=(), repeat=1, tilt=(0.0, 0.0), inset=None):
    """Draws the quad (stock half-size 100 x 100*aspect) into a float target that spans `view` stock quads each way,
    with a CPU-written quad exactly like client.dll's (uv inset one texel). Returns (h, w, 4) floats.
    fmt = DXGI format of the canvas (28 RGBA8, 29 RGBA8 sRGB); mips = canvas levels 1..; repeat = draws (timing).
    tilt = (a, b): clip w = 1 + a * x + b * y, a quad seen at an angle. inset = (across, down): the uv border instead of one texel."""
    import numpy as np
    W, H = canvas.shape[1], canvas.shape[0]
    hx, hy = 100.0, 100.0 * aspect
    verts = b""
    for cx, cy in ((-1, 1), (1, 1), (1, -1), (-1, 1), (1, -1), (-1, -1)):      # +y up = v 0
        du, dv = inset or (1 / W, 1 / H)
        u = du if cx < 0 else 1 - du
        v = dv if cy > 0 else 1 - dv
        verts += struct.pack("<3f2fI3f4f", cx * hx, cy * hy, 0, u, v, 0, 0, 0, -1, 1, 0, 0, 1)
    second = struct.pack("<4II", 0, 0, 0, 0, 0) * 6
    vec = lambda n, **rows: b"".join(struct.pack("<4f", *rows.get("r%d" % i, (0, 0, 0, 0))) for i in range(n))
    cb_vs0 = vec(29)
    cb1 = vec(29, r0=(1 / (hx * view), 0, 0, 0), r1=(0, 1 / (hy * view), 0, 0), r3=(*tilt, .5, 1), r17=(0, 0, 0, 1))
    cb_ps0 = vec(41, r12=(0, 0, 1, 0), r25=(1, 0, 0, 0), r26=(0, 1, 0, 0), r27=(0, 0, 1, 0), r29=(1, 0, 0, 0),
                 r30=(0, 1, 0, 0), r31=(0, 0, 1, 0), r40=(0, 0, 1, 0))
    cbs = [gpu.buffer(d, 4) for d in (cb_vs0, cb1, cb_ps0, vec(6), vec(301))]
    t0 = gpu.buffer(struct.pack("<12f", 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0), 8, 48)          # object transform
    t1 = gpu.buffer(struct.pack("<8I", 0xFFFFFFFF, 0, 0, 0, 0, 0, 0, 0), 8, 32)              # instance: white, transform 0
    vsh, psh = gpu.shader(vs, 12), gpu.shader(ps, 15)

    class Elem(C.Structure):
        _fields_ = [("name", C.c_char_p)] + [(n, C.c_uint) for n in ("index", "format", "slot", "offset", "cls", "step")]
    wanted = {("POSITION", 0): (6, 0, 0), ("TEXCOORD", 0): (16, 0, 12), ("NORMAL", 0): (6, 0, 24),
              ("TANGENT", 0): (2, 0, 36), ("BLENDINDICES", 0): (3, 1, 0), ("TEXCOORD", 13): (42, 1, 16)}
    elems = (Elem * len(wanted))(*[Elem(n.encode(), i, f, sl, off, 0, 0) for (n, i), (f, sl, off) in wanted.items()])
    layout = C.c_void_p()
    gpu.call(gpu.dev, 11, [C.c_void_p, C.c_uint, C.c_char_p, C.c_size_t, C.c_void_p], elems, len(wanted), vs, len(vs), C.byref(layout))
    gpu.made.append(layout)
    ctex = gpu.mipped([canvas, *mips], fmt) if mips else gpu.texture(W, H, fmt, canvas.tobytes(), W * 4)
    ones = gpu.texture(1, 1, 2, struct.pack("<4f", 1, 1, 1, 1), 16)
    target = gpu.texture(*size, 2, bind=0x20)
    staging = gpu.texture(*size, 2, bind=0, usage=3, cpu=0x20000)
    rtv = gpu.view(target, 9)
    sampler, raster = C.c_void_p(), C.c_void_p()
    sdesc = struct.pack("<4IfII4fff", 0x15, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 1000)
    gpu.call(gpu.dev, 23, [C.c_char_p, C.c_void_p], sdesc, C.byref(sampler))
    gpu.call(gpu.dev, 22, [C.c_char_p, C.c_void_p], struct.pack("<3Ii2f4I", 3, 1, 0, 0, 0, 0, 1, 0, 0, 0), C.byref(raster))
    gpu.made += [sampler, raster]
    ctx, P, U = gpu.ctx, C.c_void_p, C.c_uint
    arr = lambda *x: (P * len(x))(*x)
    one_ = lambda fn, slot, obj: gpu.call(ctx, fn, [U, U, P], slot, 1, arr(obj), ret=None)
    gpu.call(ctx, 50, [P, P], rtv, (C.c_float * 4)(0, 0, 0, 0), ret=None)
    gpu.call(ctx, 33, [U, P, P], 1, arr(rtv), None, ret=None)
    gpu.call(ctx, 44, [U, P], 1, (C.c_float * 6)(0, 0, size[0], size[1], 0, 1), ret=None)
    gpu.call(ctx, 43, [P], raster, ret=None)
    gpu.call(ctx, 17, [P], layout, ret=None)
    vbs = [gpu.buffer(verts, 1), gpu.buffer(second, 1)]
    gpu.call(ctx, 18, [U, U, P, P, P], 0, 2, arr(*vbs), (U * 2)(52, 20), (U * 2)(0, 0), ret=None)
    gpu.call(ctx, 24, [U], 4, ret=None)
    gpu.call(ctx, 11, [P, P, U], vsh, None, 0, ret=None)
    gpu.call(ctx, 9, [P, P, U], psh, None, 0, ret=None)
    one_(7, 0, cbs[0])
    one_(7, 1, cbs[1])
    one_(16, 0, cbs[2])
    one_(16, 1, cbs[1])
    one_(16, 3, cbs[3])
    one_(16, 4, cbs[4])
    one_(25, 0, gpu.view(t0))
    one_(25, 1, gpu.view(t1))
    one_views = {tex_reg: ctex, 1: ones, tex_reg + 1: ones}                  # colour, refract depth, tint mask
    for slot, res_ in one_views.items():
        one_(8, slot, gpu.view(res_))
    for slot in range(6):
        one_(10, slot, sampler)
    for _ in range(repeat):
        gpu.call(ctx, 13, [U, U], 6, 0, ret=None)
    gpu.call(ctx, 47, [P, P], staging, target, ret=None)

    class Mapped(C.Structure):
        _fields_ = [("p", C.c_void_p), ("pitch", C.c_uint), ("depth", C.c_uint)]
    m = Mapped()
    gpu.call(ctx, 14, [P, U, U, U, P], staging, 0, 1, 0, C.byref(m))
    raw = C.string_at(m.p, m.pitch * size[1])
    gpu.call(ctx, 15, [P, U], staging, 0, ret=None)
    gpu.release()
    return np.frombuffer(raw, np.float32).reshape(size[1], m.pitch // 16, 4)[:, :size[0]].copy()


def test_canvas(wsize=(400, 420)):
    """Straight-alpha RGBA8 canvas: smooth colours over the stock content area, nothing in the marker rows."""
    import numpy as np
    W, H = wsize
    y, x = np.mgrid[0:H, 0:W].astype(np.float64)
    a = np.zeros((H, W, 4), np.uint8)
    a[..., 0] = np.round(127 + 120 * np.sin(x / 23.0))
    a[..., 1] = np.round(127 + 120 * np.sin(y / 31.0))
    a[..., 2] = (x // 40 + y // 40) % 2 * 180 + 40
    a[..., 3] = 255
    a[int(H * 200 / 210):] = 0
    return a


def marked(canvas, n, X, Y, fade=1.0, colors=None, alpha_only=False):
    """The canvas with the marker blocks of (n, X, Y), or `colors`, drawn in it; fade scales alpha and, unless
    alpha_only, the colours."""
    c = canvas.copy()
    k = c.shape[1] / CANVAS[0]
    for i, rgb in enumerate(colors or marker_colors3(n, X, Y)):
        x0, x1 = int(round((MARK_X0 + 2 * i) * k)), int(round((MARK_X0 + 2 * i + 2) * k))
        px = [int(round(v * (1 if alpha_only else fade))) for v in rgb]
        c[int(round(208 * k)):int(round(210 * k)), x0:x1] = (*px, int(round(255 * fade)))
    return c


def expected(stock_img, canvas, n, X, Y, view, sharp=True):
    """What the window must show, from the canvas alone: the texels at the window uv (straight alpha in, premultiplied
    out, like the stock shader), bilinear or, where the sharp filter runs, Catmull-Rom clamped to the inner 2x2;
    nothing outside the inset. Returns (picture, pixels to compare, filter ran): the pixels away from the discard border
    and, where the filter runs, not on a texel centre, where the clamp's 2x2 cell is decided by rounding."""
    import numpy as np
    H, W = canvas.shape[:2]
    h, w = stock_img.shape[:2]
    s = 1 + n / 16
    px = ((np.arange(w) + .5) / w * 2 - 1) * view                            # stock-quad units, -1..1
    py = ((np.arange(h) + .5) / h * 2 - 1) * view
    u = (1 / W + (px + 1) / 2 * (1 - 2 / W) - X / CANVAS[0]) / s             # window uv (v grows downwards)
    v = (1 / H + (py + 1) / 2 * (1 - 2 / H) - Y / CANVAS[1]) / s
    u, v = np.meshgrid(u, v)
    inside = (u >= 1 / W) & (u <= 1 - 1 / W) & (v >= 1 / H) & (v < min(1 - 1 / H, HIDE_FROM / CANVAS[1]))
    tx, ty = u * W - .5, v * H - .5
    x0, y0 = np.floor(tx).astype(int), np.floor(ty).astype(int)
    fx, fy = (tx - x0)[..., None], (ty - y0)[..., None]
    c = canvas.astype(np.float64) / 255

    def texel(dy, dx):                                                       # outside the texture: 0, as `ld` reads
        yy, xx = y0 + dy, x0 + dx
        ok = (yy >= 0) & (yy < H) & (xx >= 0) & (xx < W)
        return c[np.clip(yy, 0, H - 1), np.clip(xx, 0, W - 1)] * ok[..., None]

    t = (texel(0, 0) * (1 - fx) + texel(0, 1) * fx) * (1 - fy) + (texel(1, 0) * (1 - fx) + texel(1, 1) * fx) * fy
    texels_a_pixel = max(view / w * (W - 2) / s, view / h * (H - 2) / s)
    ran = bool(sharp and n and texels_a_pixel <= MAX_TEXELS)
    if ran:
        weights = lambda f: (f * (-.5 + f * (1 - .5 * f)), 1 + f * f * (-2.5 + 1.5 * f),
                             f * (.5 + f * (2 - 1.5 * f)), f * f * (-.5 + .5 * f))
        wx, wy = weights(fx), weights(fy)
        cubic = sum(wy[j] * sum(wx[i] * texel(j - 1, i - 1) for i in range(4)) for j in range(4))
        inner = [texel(j, i) for j in (0, 1) for i in (0, 1)]
        t = np.clip(cubic, np.minimum.reduce(inner), np.maximum.reduce(inner))
    out = t.copy()
    out[..., :3] *= t[..., 3:]
    out[~inside] = 0
    edge = np.zeros(inside.shape, bool)                                      # pixels next to the discard border
    for ax in (0, 1):
        for d in (1, -1):
            edge |= inside != np.roll(inside, d, ax)
    if ran:
        edge |= (np.abs(tx - np.round(tx)) < .01) | (np.abs(ty - np.round(ty)) < .01)
    return out, ~edge, ran


def selftest():
    import numpy as np
    ok = True

    def check(cond, text):
        nonlocal ok
        ok &= bool(cond)
        print(("  ok   " if cond else "  FAIL ") + text)

    gpu_probe = Gpu()
    files = stock()
    zdict = V.load_dictionary()[0]
    print("stock files")
    for p, d in files.items():
        print("  %-46s %10d B  sha256 %s" % (p, len(d), hashlib.sha256(d).hexdigest()[:16]))
    rep, full_rep = {}, {}
    small = build(files=files, report=rep)
    build(files=files, shrink=False, report=full_rep)
    container_checks(gpu_probe, zdict, small, rep, full_rep, check)
    window_checks(gpu_probe, rep, check)

    print("\n" + ("ALL CHECKS PASSED" if ok else "SOME CHECKS FAILED"))
    return ok


def container_checks(gpu_probe, zdict, small, rep, full_rep, check):
    for stage in STAGES:
        sh = rep[stage]["stock"]
        print("\n%s: %d static combos, %d frames" % (stage, len(sh.ids), len(sh.entries)))
        for entry, ids, old, new in rep[stage]["patched"]:
            e = sh.entries[entry]
            fr = sh.new[entry][0]
            print("  patched frame %d (combos %s): file offset %d, stock %d B -> %d B uncompressed; new %d B -> %d B"
                  % (entry, ",".join(hex(i) for i in ids), sh.res + int(e["m_nOffs"]), int(e["m_nSize"]),
                     int(e["m_offs"][-1]), len(fr), sum(map(len, new))))
            sc = sh.combos[sh.ids.index(ids[0])]
            print("  dynamic combo -> blob: " + ", ".join("%d->%d" % (int(a), int(b)) for a, b in zip(sc["m_dynamicComboIDs"], sc["m_byteCodeIndex"])))
            off = 0
            for j, (a, b) in enumerate(zip(old, new)):
                print("    blob %2d  @%-6d %6d -> %6d B   %3d -> %3d instructions" %
                      (j, off, len(a), len(b), instruction_count(a), instruction_count(b)))
                off += len(a)
            for b in new:
                gpu_probe.shader(b, 12 if stage == "vs" else 15)
            check(True, "%d patched blobs accepted by D3D11 Create%sShader" % (len(new), "Vertex" if stage == "vs" else "Pixel"))
        print("  kept stock: frames %s; stubbed: %d" % (sorted(rep[stage]["kept"]), rep[stage]["stubbed"]))
        for label, r, shrink in (("shrunk", rep, True), ("full", full_rep, False)):
            data = r[stage]["bytes"]
            out = Vcs(data, zdict)
            patched = {x[0] for x in r[stage]["patched"]}
            kept = set(r[stage]["kept"]) if shrink else set(range(len(sh.entries))) - patched
            check(out.ids == sh.ids and len(out.entries) == len(sh.entries), "%s: combo tables kept (%d B file, %d B resource)" % (label, len(data), out.res))
            check(all(out.frame(k) == sh.frame(k) for k in kept), "%s: %d untouched frames byte-identical to stock" % (label, len(kept)))
            # untouched frames are identical bytes; the rewritten ones are opened and checked blob by blob
            bad, seen = 0, set()
            rewritten = sorted(set(range(len(out.entries))) - kept)
            for k in rewritten:
                key = out.frame(k), tuple(int(x) for x in out.entries[k]["m_offs"])
                if key in seen:
                    bl = None
                else:
                    seen.add(key)
                    bl = out.blobs(k)
                    bad += any(V.dxbc_checksum(b) != b[4:20] for b in set(bl))
                    md5 = [hashlib.md5(b).digest() for b in bl]
                    bad += md5 != [h["m_nHashChar"] for h in out.entries[k]["m_hash"]]
            check(bad == 0, "%s: %d rewritten frames open; m_offs, m_hash (MD5) and DXBC checksums agree" % (label, len(rewritten)))
            check(_strip(out.kv.root) == _strip(sh.kv.root), "%s: DATA equals stock except m_nOffs/m_nSize/m_offs/m_hash" % label)
    for p, d in small.items():
        print("  -> %-46s %9d B" % (p, len(d)))


def exit_costs():
    """(prologue instructions executed, texture loads) for each early return of the window shader, then for a drawn
    pixel with a marker and for one without (the block behind `if white block` skipped)."""
    ins = [code for _, code, _ in walk([0, 0] + _ps_window(10, 4, HIDE_FROM))]
    out, loads = [], 0
    for k, code in enumerate(ins):
        loads += code == LD
        if code == RETC:
            out.append((k + 1, loads))
    inner = [k for k, code in enumerate(ins) if code == IF][1]
    end = [k for k, code in enumerate(ins) if code == ENDIF][0]
    skipped = end - inner - 1
    return out, (len(ins), loads), (len(ins) - skipped, loads - ins[inner:end].count(LD))


def window_checks(gpu, rep, check):
    import numpy as np, time
    sv, sp = rep["vs"]["patched"][0], rep["ps"]["patched"][0]
    vs0, ps0, vsw, psw = sv[2][0], sp[2][0], sv[3][0], sp[3][0]
    tex = texture_register(rep["ps"]["stock"], sp[1][0], 0)
    late = patch_ps(ps0, tex, early=False)
    plain = test_canvas()
    rng = np.random.default_rng(1)
    noise = rng.integers(0, 256, (420, 400, 4), dtype=np.uint8)
    # The pixel shader is checked on a quad that ends inside the target or on its edge: past it WARP interpolates the uv up
    # to 0.03 texel off, with the stock pixel shader too. The shipped quad is checked at view 6, which holds all of it.
    shipped, vsw = vsw, patch_vs(vs0, (4.03, 3.02))
    view, size, one = 3.0, (1200, 1260), (1194, 1254)          # `one`: one target pixel = one canvas texel
    wide_one = (1990, 2090)                                    # the same at view 5
    whole = (2388, 2508)                                       # the same at view 6: logical -500..700 x -525..735

    def draw(ps, canvas, sz=size, vs=vsw, t=tex, v=view, **kw):
        return render(gpu, vs, ps, canvas, t, v, sz, **kw)

    def stock_draw(canvas, sz=size, t=tex, ps=ps0, v=view, **kw):
        return render(gpu, vs0, ps, canvas, t, v, sz, **kw)

    def same(a, b):
        return a.tobytes() == b.tobytes()

    def against_canvas(n, X, Y, canvas=plain, fade=1.0, sz=size, v=view, vs=vsw):
        c = marked(canvas, n, X, Y, fade)
        img = draw(psw, c, sz, vs=vs, v=v)
        want, solid, _ = expected(img, c, n, X, Y, v)
        err = np.abs(img - want).max(axis=2)[solid]
        return float(err.max()), float((err > .008).mean()), int((img[..., 3] > 0).sum())

    print("\nD3D11 WARP, VS quad growth %g x %g" % QUAD)
    # 1. no marker: the stock picture. The window pixel shader must equal the stock pixel shader bit for bit on the
    # same (grown) quad; against the stock QUAD only the rasteriser's interpolation of a larger quad can differ.
    sizes = [one, size, (933, 977), (517, 389), (301, 977), (150, 157)]
    ps_same, exact, covered, worst = 0, [], 0, {"smooth": 0.0, "noise": 0.0}
    for sz in sizes:
        for label, c in (("smooth", plain), ("noise", noise)):
            a, b, grown = stock_draw(c, sz), draw(psw, c, sz), draw(ps0, c, sz)
            drawn = np.abs(b).sum(axis=2) > 0
            ps_same += same(b[drawn], grown[drawn])
            covered += bool(((np.abs(a).sum(axis=2) > 0) == drawn).all())
            exact.append(same(a, b))
            worst[label] = max(worst[label], float(np.abs(a - b).max()))
    total = 2 * len(sizes)
    check(ps_same == total, "no marker: byte-equal to the STOCK pixel shader on the same grown quad, %d/%d renders" % (ps_same, total))
    check(exact[0] and exact[1], "no marker, 1 pixel = 1 texel: float32 target byte-equal to the stock shaders and quad")
    check(covered == total, "no marker: same pixels covered as the stock quad, %d/%d" % (covered, total))
    check(worst["smooth"] < .004 and worst["noise"] < .02,
          "no marker, other sizes: %d/%d renders byte-equal; grown-quad interpolation differs by at most %.4f (smooth "
          "canvas), %.4f (random noise)" % (sum(exact), total, worst["smooth"], worst["noise"]))
    check(all(same(draw(psw, c, whole, vs=shipped, v=6.0), stock_draw(c, whole, v=6.0)) for c in (plain, noise)),
          "no marker, the shipped quad (growth %g x %g), 1 pixel = 1 texel: byte-equal to the stock shaders and quad" % QUAD)

    # 2. invalid markers: wrong parity, each of the 27 data bits flipped, wrong reference or check block
    ref = stock_draw(marked(plain, 10, -40, 12), one)        # the blocks are canvas content to the stock shader
    good = marker_colors3(10, -40, 12)
    bad = 0
    total = 0
    for block in range(1, 10):
        for ch in range(3):
            colors = [list(x) for x in good]
            colors[block][ch] ^= 255
            c = marked(plain, 10, -40, 12, colors=[tuple(x) for x in colors])
            total += 1
            bad += not same(draw(psw, c, one), stock_draw(c, one))
    check(bad == 0, "each of %d flipped marker bits (parity and spare bit included) gives the stock picture byte for byte" % total)
    colors = [list(x) for x in good]
    colors[6][2] ^= 255                                      # spare set and parity "repaired": still invalid
    colors[2][2] ^= 255
    c = marked(plain, 10, -40, 12, colors=[tuple(x) for x in colors])
    check(same(draw(psw, c, one), stock_draw(c, one)), "spare bit set with matching parity: stock picture byte for byte")
    for block, rgb in ((0, (0, 0, 0)), (0, (255, 0, 0)), (10, (255, 255, 255)), (10, (0, 0, 255)), (10, (0, 0, 0))):
        colors = list(good)
        colors[block] = rgb
        c = marked(plain, 10, -40, 12, colors=colors)
        check(same(draw(psw, c, one), stock_draw(c, one)), "block %d = %s: stock picture byte for byte" % (block, rgb))
    check(not same(draw(psw, marked(plain, 10, -40, 12), one), ref), "control: the valid marker does change the picture")

    # 2b. the dead band: a channel between 1/4 and 3/4 of block 0's, or a tinted block 0, is no marker
    def tried(colors):
        c = marked(plain, 10, -40, 12, colors=[tuple(x) for x in colors])
        return draw(psw, c, one), stock_draw(c, one)
    bad, total = 0, 0
    for block in range(11):
        for ch in range(3):
            for level in (80, 128, 175):                     # .31, .50, .69 of 255
                colors = [list(x) for x in good]
                colors[block][ch] = level
                total += 1
                bad += not same(*tried(colors))
    check(bad == 0, "dead band: %d markers with one channel of one block at .31, .50 or .69 give the stock picture" % total)
    exact = draw(psw, marked(plain, 10, -40, 12), one)
    near_exact = [[204 if v else 51 for v in rgb] for rgb in good]
    near_exact[0] = [255, 255, 255]
    check(same(tried(near_exact)[0], exact), "high channels at .80 and low at .20 decode: byte-equal to the exact marker")
    tinted = [list(x) for x in good]
    tinted[0] = [255, 255, 200]
    check(same(tried(tinted)[0], exact), "block 0 channels within 1/4 of each other (255,255,200): still decodes")
    tinted[0] = [255, 255, 180]
    check(same(*tried(tinted)), "block 0 channels further apart (255,255,180): stock picture byte for byte")

    # 3. every scale code, at a density where the sharp filter runs for all of them and one where it starts at n = 10
    for sz, label in (((1800, 1890), "magnified"), ((500, 525), "filter from n = 4 up")):
        errs = [against_canvas(n, -60, -90, noise, sz=sz) for n in range(31)]
        check(all(e < .02 and f < .001 and drawn > 1000 for e, f, drawn in errs),
              "scale codes n = 0..30 at (-60,-90), %s, random-noise canvas, against the canvas: max error %.4f, min "
              "pixels drawn %d" % (label, max(e for e, _, _ in errs), min(d for _, _, d in errs)))
    for n, X, Y in ((31, 0, 0), (31, -60, -90), (31, 511, -512)):
        img = draw(psw, marked(plain, n, X, Y))
        check(img.max() == 0 and img.min() == 0, "n = 31 at (%d,%d): nothing drawn (max %g)" % (X, Y, img.max()))

    # 4. both ends of both ranges (beyond the quad, so on a test quad grown 12 times), then every bit on its own
    huge = patch_vs(vs0, (12.0, 12.0))
    errs = [against_canvas(30, X, Y, v=12.0, vs=huge) for X in (-512, 511) for Y in (-512, 511)]
    check(all(e < .02 and f < .001 and d > 100 for e, f, d in errs),
          "X, Y in {-512, 511}, n = 30 (4 renders, quad x12): max error %.4f, min pixels drawn %d"
          % (max(e for e, _, _ in errs), min(d for _, _, d in errs)))
    values = [0, 1, 2, 4, 8, 16, 32, 64, 128, 256, -512, -1, 511, 341, -342]
    errs = [against_canvas(30, X, Y, v=12.0, vs=huge) for X, Y in zip(values, values[::-1])]
    check(all(e < .02 and f < .001 and d > 100 for e, f, d in errs),
          "walking-one and alternating 10-bit values of X and Y (%d pairs): max error %.4f, min pixels drawn %d"
          % (len(values), max(e for e, _, _ in errs), min(d for _, _, d in errs)))

    # 4b. the reach: a window in each corner of logical -400..600 x -410..620 is complete on the shipped quad
    opaque = np.full((420, 400, 4), 255, np.uint8)
    narrow = patch_vs(vs0, (4.03, QUAD[1]))
    for n in (0, 16, 30):
        s = 1 + n / 16
        for X in (-400, int(600 - 200 * s)):
            for Y in (-410, int(620 - 206 * s)):
                c = marked(opaque, n, X, Y)
                img = draw(psw, c, whole, vs=shipped, v=6.0)
                want, solid, _ = expected(img, c, n, X, Y, 6.0)
                drawn, meant = img[..., 3] > 0, want[..., 3] > 0
                check(bool((drawn == meant)[solid].all()) and int(meant.sum()) > 10000,
                      "reach: n = %2d window at (%4d,%4d) is drawn whole (%d pixels)" % (n, X, Y, int(drawn.sum())))
    c = marked(opaque, 0, -400, 0)
    check(int((draw(psw, c, whole, vs=narrow, v=6.0)[..., 3] > 0).sum()) < int((draw(psw, c, whole, vs=shipped, v=6.0)[..., 3] > 0).sum()),
          "control: the previous width (growth 4.03) cuts the window at x = -400")

    # 5. s = 1, moved: texel-exact
    stock_noise = stock_draw(noise, wide_one, v=5.0)
    premul = lambda c: np.concatenate([(c[..., :3] / 255.0) * (c[..., 3:] / 255.0), c[..., 3:] / 255.0], axis=2)
    worst, shifted = 0.0, 0
    moves = [(-60, -90), (37, 111), (-1, -1), (1, 1), (-300, -210), (300, 210), (0, -60), (-137, 0)]

    def moved_exact(img, c, X, Y, ref):
        """(largest difference from the canvas texels, byte-equal to `ref` shifted by (2X, 2Y))"""
        j, i = np.mgrid[0:wide_one[1], 0:wide_one[0]]
        tx, ty = i - 795 - 2 * X, j - 835 - 2 * Y            # canvas texel under the pixel centre at view 5
        inside = (tx >= 1) & (tx <= 398) & (ty >= 1) & (ty <= 411)
        want = np.where(inside[..., None], premul(c)[np.clip(ty, 0, 419), np.clip(tx, 0, 399)], 0)
        both = inside & (j - 2 * Y >= 0) & (j - 2 * Y < wide_one[1]) & (i - 2 * X >= 0) & (i - 2 * X < wide_one[0])
        moved = ref[np.clip(j - 2 * Y, 0, wide_one[1] - 1), np.clip(i - 2 * X, 0, wide_one[0] - 1)]
        return float(np.abs(img - want).max()), same(img[both], moved[both]) and int(both.sum()) > 500

    for X, Y in moves:
        c = marked(noise, 0, X, Y)
        diff, equal = moved_exact(draw(psw, c, wide_one, v=5.0), c, X, Y, stock_noise)
        worst, shifted = max(worst, diff), shifted + equal
    check(worst < 1e-6, "s = 1 moved (%d positions, random-noise canvas, 1 pixel = 1 texel): every pixel is its canvas "
          "texel, max diff %.2g" % (len(moves), worst))
    check(shifted == len(moves), "... and byte-equal to the stock render shifted by 2X, 2Y pixels: %d/%d" % (shifted, len(moves)))

    # 6. fading: the marker decodes from the faded panel, the output is the same as with the opaque marker
    content = noise
    for fmt, label in ((28, "UNORM"), (29, "sRGB")):
        full = draw(psw, marked(content, 10, -40, 12), one, fmt=fmt)
        fades = (.75, .5, .3, .15, .03, 2 / 255, 1 / 255)
        eq = [same(draw(psw, marked(content, 10, -40, 12, f), one, fmt=fmt), full) for f in fades]
        eq.append(same(draw(psw, marked(content, 10, -40, 12, .03, alpha_only=True), one, fmt=fmt), full))
        check(all(eq), "fade on a %s canvas, marker alpha .75 .. 1/255 premultiplied and .03 straight: byte-equal to "
              "the opaque marker %d/%d" % (label, sum(eq), len(eq)))
    for f in (.5, .1, 1 / 255):
        c = np.round(plain * f).astype(np.uint8)
        e, frac, drawn = against_canvas(10, -40, 12, c, f)
        check(e < .02 and frac < .001 and drawn > 1000, "whole canvas at alpha %.4f: window decodes, max error %.5f" % (f, e))
    c = marked(plain, 10, -40, 12, 0.0)
    check(same(draw(psw, c, one), stock_draw(c, one)), "alpha 0 (nothing to read): stock picture byte for byte")

    # 7. other surfaces and the see-through blobs
    c = marked(plain, 31, 0, 0)
    check(same(render(gpu, vsw, psw, c, tex, view, size, aspect=1.2), render(gpu, vs0, ps0, c, tex, view, size, aspect=1.2)),
          "quad of another shape, even with an n = 31 marker: byte-equal to stock")
    for j in range(1, len(sp[2])):
        t = texture_register(rep["ps"]["stock"], sp[1][0], j)
        old, new = sp[2][j], sp[3][j]
        check(same(draw(new, plain, one, t=t), stock_draw(plain, one, t=t, ps=old)),
              "see-through blob %d, no marker: byte-equal to stock" % j)
        ref = stock_draw(noise, wide_one, t=t, ps=old, v=5.0)
        img = draw(new, marked(noise, 0, -60, -90), wide_one, t=t, v=5.0)
        _, equal = moved_exact(img, marked(noise, 0, -60, -90), -60, -90, ref)
        check(equal, "see-through blob %d, s = 1 moved: byte-equal to its stock render shifted" % j)
        c = marked(noise, 16, -40, 11)
        a, b = draw(new, c, t=t), draw(patch_ps(old, t, sampler=None), c, t=t)
        check(a[..., 3].max() > .5 and np.abs(a - b).max() > .02,
              "see-through blob %d, s = 2: the sharp filter runs (differs from bilinear by %.3f)" % (j, np.abs(a - b).max()))
        check(draw(new, marked(plain, 31, 0, 0), t=t).max() == 0, "see-through blob %d, n = 31: nothing drawn" % j)

    # 8. the early return never changes a pixel, also with derivatives in use (mip levels 1.. are solid red)
    mips = []
    for k in range(1, 9):
        m = np.zeros((max(1, 420 >> k), max(1, 400 >> k), 4), np.uint8)
        m[..., 0] = m[..., 3] = 255
        mips.append(m)
    cases = [None, (0, -60, -90), (0, 37, 111), (10, -40, 12), (30, -300, -210), (0, 255, -256), (16, 150, 200), (31, 0, 0)]
    eq, total, clean = 0, 0, 0
    for case in cases:
        c = plain if case is None else marked(plain, *case)
        for sz in (size, (517, 389), (150, 157), (61, 67)):
            total += 1
            eq += same(draw(psw, c, sz, mips=mips), draw(late, c, sz, mips=mips))
        big = (1800, 1890)                                   # magnified at every s: only level 0 may be read
        clean += same(draw(psw, c, big, mips=mips), draw(psw, c, big))
    check(eq == total, "early return vs discard only, mipped canvas, targets down to 61x67: byte-equal %d/%d" % (eq, total))
    tight = patch_ps(ps0, tex, margin=0.0)
    eq, total, caught = 0, 0, 0
    for tilt in ((0.0, 0.0), (.0015, -.001), (-.0012, .0016)):
        for case in cases:
            c = plain if case is None else marked(plain, *case)
            for sz in (size, (517, 389), (301, 311), (150, 157), (61, 67)):
                want = draw(late, c, sz, mips=mips, tilt=tilt)
                if tilt != (0.0, 0.0):
                    total += 1
                    eq += same(draw(psw, c, sz, mips=mips, tilt=tilt), want)
                caught += not same(draw(tight, c, sz, mips=mips, tilt=tilt), want)
    check(eq == total, "... the same on two tilted (perspective) quads: byte-equal %d/%d" % (eq, total))
    check(caught > 0, "control: with margin 0 the same comparison finds %d differing renders, so the margin is needed" % caught)
    check(clean == len(cases), "magnified, mipped canvas: no other mip level read at any window edge (%d/%d)" % (clean, len(cases)))

    # 9. cost
    exits, full_path, bare_path = exit_costs()
    for label, (k, ld) in zip(("far outside stock quad, no white block",
                               "far outside stock quad and window x",
                               "far outside what the full marker draws"), exits):
        print("  exit: %-42s after %3d prologue instructions, %2d ld" % (label, k, ld))
    print("  drawn pixel with a marker: %d prologue instructions, %d ld, then the stock shader" % full_path)
    print("  drawn pixel without one:   %d prologue instructions, %d ld, then the stock shader" % bare_path)
    out_code = [code for _, code, _ in walk([0, 0] + _cubic(12, tex, [0x00100046, 4])[0])]
    print("  sharp filter on top (s > 1 only): %d instructions, %d ld; its `if` costs one instruction otherwise"
          % (len(out_code), out_code.count(LD)))
    stock_count = [instruction_count(b) for b in sp[2]]
    print("  pixel shader instructions, stock -> patched: %s -> %s"
          % (stock_count, [instruction_count(b) for b in sp[3]]))

    # 10. edge contrast of the sharp filter
    import canvas_sharpness as sharpness
    rows = sharpness.measure(gpu, rep)
    print()
    sharpness.report(rows)
    on = [(got["shipped"], got["bilinear"]) for _, n, texels, got in rows if texels <= MAX_TEXELS]
    gains = [a[0] / b[0] - 1 for a, b in on]
    check(min(gains) >= .05, "sharp filter where it runs (%d of %d cases): edge contrast %+.1f %% .. %+.1f %% over bilinear"
          % (len(on), len(rows), 100 * min(gains), 100 * max(gains)))
    check(max(a[2] for a, _ in on) < 1e-3, "sharp filter: no pixel leaves the range of its 2x2 texels (worst %.5f)"
          % max(a[2] for a, _ in on))
    big, rep_n = (1600, 1680), 12

    def timed(vs, ps, canvas):
        ts = []
        for _ in range(5):
            t = time.perf_counter()
            render(gpu, vs, ps, canvas, tex, view, big, repeat=rep_n)
            ts.append(time.perf_counter() - t)
        return sorted(ts)[2] * 1000
    timed(vs0, ps0, plain)
    print("  WARP time, %d draws into %dx%d (CPU rasteriser: ratios only, not GPU cost)" % (rep_n, *big))
    for label, c in (("no marker", plain), ("marker, s = 1 moved", marked(plain, 0, -60, -90))):
        print("    %-22s stock quad %5.0f ms | grown quad: early return %5.0f ms, discard only %5.0f ms"
              % (label, timed(vs0, ps0, c), timed(vsw, psw, c), timed(vsw, late, c)))


def _strip(x):
    """KV3 tree without the fields a build rewrites."""
    if isinstance(x, dict):
        return {k: _strip(v) for k, v in x.items() if k not in ("m_nOffs", "m_nSize", "m_offs", "m_hash") or "m_nOffs" not in x}
    if isinstance(x, list):
        return [_strip(v) for v in x]
    return x

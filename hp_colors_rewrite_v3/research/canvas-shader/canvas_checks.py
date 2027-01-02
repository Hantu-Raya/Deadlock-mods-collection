"""Offline self-check of canvas_shader.py: container checks, D3D11 WARP renders of the patched shaders against stock and
against a numpy reference of the region rules, and the Vulkan half (canvas_twins.py). Run with: python canvas_shader.py"""
import ctypes as C
import hashlib
import os
import re
import struct

import numpy as np
from PIL import Image, ImageDraw, ImageFont

import canvas_shader as S
import canvas_twins
import canvas_vulkan as VK

CW, CH = S.CANVAS
RGBA8, SRGB8, FLOAT4, UINT4 = 28, 29, 2, 3
# Margins of the numbers below: a canvas texel is 1/255 = .0039.
TOLERANCE = 0.01


LIFT = 1024.0              # world height of the drawn quad's origin in Panel.draw

# ---- the device --------------------------------------------------------------------------------------------------------
class Gpu:
    """A D3D11 device (driver 5 = WARP, the software rasteriser; 1 = the hardware adapter)."""

    def __init__(s, driver=5):
        s.d3d = C.WinDLL("d3d11.dll")
        dev, ctx, level = C.c_void_p(), C.c_void_p(), C.c_uint()
        hr = s.d3d.D3D11CreateDevice(None, driver, None, 0, None, 0, 7, C.byref(dev), C.byref(level), C.byref(ctx))
        assert hr == 0, hex(hr & 0xFFFFFFFF)
        s.dev, s.ctx, s.level = dev, ctx, level.value

    @staticmethod
    def call(obj, index, types, *args, ret=C.c_long):
        vt = C.cast(obj, C.POINTER(C.POINTER(C.c_void_p))).contents
        r = C.WINFUNCTYPE(ret, C.c_void_p, *types)(vt[index])(obj, *args)
        if ret is C.c_long:
            assert r >= 0, ("D3D11 call failed", index, hex(r & 0xFFFFFFFF))
        return r

    def free(s, obj):
        s.call(obj, 2, [], ret=C.c_ulong)

    def buffer(s, data, bind, stride=0):
        desc = (C.c_uint * 6)(len(data), 0, bind, 0, 0x40 if stride else 0, stride)
        init = (C.c_void_p * 2)(C.cast(C.c_char_p(data), C.c_void_p), None)
        out = C.c_void_p()
        s.call(s.dev, 3, [C.c_void_p] * 3, desc, init, C.byref(out))
        return out

    def texture(s, w, h, fmt, data=None, pitch=0, bind=8, usage=0, cpu=0):
        desc = (C.c_uint * 11)(w, h, 1, 1, fmt, 1, 0, usage, bind, cpu, 0)

        class Init(C.Structure):
            _fields_ = [("p", C.c_char_p), ("pitch", C.c_uint), ("slice", C.c_uint)]
        out = C.c_void_p()
        s.call(s.dev, 5, [C.c_void_p] * 3, desc, C.byref(Init(data, pitch, 0)) if data else None, C.byref(out))
        return out

    def view(s, resource, index=7):
        out = C.c_void_p()
        s.call(s.dev, index, [C.c_void_p] * 3, resource, None, C.byref(out))
        return out

    def shader(s, blob, index):
        out = C.c_void_p()
        s.call(s.dev, index, [C.c_void_p, C.c_size_t, C.c_void_p, C.c_void_p], blob, len(blob), None, C.byref(out))
        return out

    def update(s, resource, data, pitch=0):
        s.call(s.ctx, 48, [C.c_void_p, C.c_uint, C.c_void_p, C.c_char_p, C.c_uint, C.c_uint], resource, 0, None, data, pitch, 0, ret=None)

    def state(s, kind, desc):
        out = C.c_void_p()
        s.call(s.dev, kind, [C.c_char_p, C.c_void_p], desc, C.byref(out))
        return out

    def read(s, target, staging, size, dtype):
        class Mapped(C.Structure):
            _fields_ = [("p", C.c_void_p), ("pitch", C.c_uint), ("depth", C.c_uint)]
        m = Mapped()
        s.call(s.ctx, 47, [C.c_void_p, C.c_void_p], staging, target, ret=None)
        s.call(s.ctx, 14, [C.c_void_p, C.c_uint, C.c_uint, C.c_uint, C.c_void_p], staging, 0, 1, 0, C.byref(m))
        raw = C.string_at(m.p, m.pitch * size[1])
        s.call(s.ctx, 15, [C.c_void_p, C.c_uint], staging, 0, ret=None)
        return np.frombuffer(raw, dtype).reshape(size[1], m.pitch // 16, 4)[:, :size[0]].copy()


class Panel(Gpu):
    """The world-panel draw: a flat quad written like client.dll's (uv inset one texel) with the canvas as g_tColor, into
    a float target that shows the canvas css box `box` = (left, top, width, height). The object-to-world transform turns
    the quad to face the view, world up = z, as the game's does."""

    def __init__(s, driver=5):
        super().__init__(driver)
        s.cache, s.canvases, s.targets = {}, {}, {}
        vec = lambda n, **rows: b"".join(struct.pack("<4f", *rows.get("r%d" % i, (0, 0, 0, 0))) for i in range(n))
        s.vec = vec
        cb_ps0 = vec(41, r12=(0, 0, 1, 0), r25=(1, 0, 0, 0), r26=(0, 1, 0, 0), r27=(0, 0, 1, 0), r29=(1, 0, 0, 0),
                     r30=(0, 1, 0, 0), r31=(0, 0, 1, 0), r40=(0, 0, 1, 0))
        s.cb_vs0, s.cb1, s.cb_ps0 = s.buffer(vec(29), 4), s.buffer(vec(29), 4), s.buffer(cb_ps0, 4)
        s.cb3, s.cb4 = s.buffer(vec(6), 4), s.buffer(vec(301), 4)
        s.t0 = s.buffer(bytes(48), 8, 48)                                       # object transform
        s.t1 = s.buffer(struct.pack("<8I", 0xFFFFFFFF, 0, 0, 0, 0, 0, 0, 0), 8, 32)     # instance: white, transform 0
        s.quad = s.buffer(bytes(6 * 52), 1)
        s.second = s.buffer(struct.pack("<4II", 0, 0, 0, 0, 0) * 6, 1)
        s.srv = {"t0": s.view(s.t0), "t1": s.view(s.t1), "ones": s.view(s.texture(1, 1, FLOAT4, struct.pack("<4f", 1, 1, 1, 1), 16))}
        s.sampler = s.state(23, struct.pack("<4IfII4fff", 0x15, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 1000))
        s.raster = s.state(22, struct.pack("<3Ii2f4I", 3, 1, 0, 0, 0, 0, 1, 0, 0, 0))

    def compiled(s, blob, index):
        if blob not in s.cache:
            s.cache[blob] = s.shader(blob, index)
        return s.cache[blob]

    def layout(s, vs):
        if ("layout", vs) not in s.cache:
            class Elem(C.Structure):
                _fields_ = [("name", C.c_char_p)] + [(n, C.c_uint) for n in ("index", "format", "slot", "offset", "cls", "step")]
            where = {("POSITION", 0): (6, 0, 0), ("TEXCOORD", 0): (16, 0, 12), ("NORMAL", 0): (6, 0, 24),
                     ("TANGENT", 0): (2, 0, 36), ("BLENDINDICES", 0): (3, 1, 0), ("TEXCOORD", 13): (42, 1, 16),
                     ("TEXCOORD", 3): (6, 0, 24), ("COLOR", 1): (2, 0, 36)}
            elems = []
            for name, index, kind, _, _, _ in S.signature(vs, "ISGN"):
                if not name.startswith("SV_"):
                    fmt, slot, offset = where[name, index]
                    if name == "NORMAL" and kind == 1:                       # a packed normal
                        fmt = 42
                    elems.append(Elem(name.encode(), index, fmt, slot, offset, 0, 0))
            out = C.c_void_p()
            s.call(s.dev, 11, [C.c_void_p, C.c_uint, C.c_char_p, C.c_size_t, C.c_void_p], (Elem * len(elems))(*elems), len(elems),
                   vs, len(vs), C.byref(out))
            s.cache["layout", vs] = out
        return s.cache["layout", vs]

    def canvas(s, pixels, fmt):
        h, w = pixels.shape[:2]
        if (w, h, fmt) not in s.canvases:
            tex = s.texture(w, h, fmt)
            s.canvases[w, h, fmt] = tex, s.view(tex)
        tex, view = s.canvases[w, h, fmt]
        s.update(tex, pixels.tobytes(), w * 4)
        return view

    def target(s, size, fmt):
        if (size, fmt) not in s.targets:
            if len(s.targets) >= 8:                  # the mode checks draw hundreds of sizes, up to 24 MB a target
                for tex, view, staging in s.targets.values():
                    for obj in (view, staging, tex):
                        s.free(obj)
                s.targets.clear()
            tex = s.texture(*size, fmt, bind=0x20)
            s.targets[size, fmt] = tex, s.view(tex, 9), s.texture(*size, fmt, bind=0, usage=3, cpu=0x20000)
        return s.targets[size, fmt]

    def draw(s, vs, ps, canvas, tex=4, box=(0.0, 0.0, CW, CH), size=(200, 210), fmt=RGBA8, shape=CH / CW, inset=None, tilt=(0.0, 0.0),
             sd=1.0, pitch=0.0, yaw=0.0, scale=1.0, scene=None):
        """(height, width, 4) floats. shape = quad height / width (the canvas quad: 210 / 200); inset = the uv border
        instead of one texel; tilt = (a, b): clip w = 1 + a * x + b * y, a quad seen at an angle; sd = the game's shrink
        of the quad; scene replaces box and the view angles. box stays in the canvas' css: at sd a css point c is drawn at
        centre + (c - centre) sd. pitch (down
        positive), yaw: degrees of the view the quad faces; scale: of the transform. The picture does not depend on them
        unless the shader reads them."""
        du, dv = inset or (1 / canvas.shape[1], 1 / canvas.shape[0])
        hx, hy = 100.0, 100.0 * shape
        verts = b""
        for cx, cy in ((-1, 1), (1, 1), (1, -1), (-1, 1), (1, -1), (-1, -1)):      # +y up = v 0
            u, v = du if cx < 0 else 1 - du, dv if cy > 0 else 1 - dv
            verts += struct.pack("<3f2fI3f4f", cx * hx * sd, cy * hy * sd, 0, u, v, 0, 0, 0, -1, 1, 0, 0, 1)
        # css = the canvas uv x (200, 210); the stock quad spans uv (du, dv)..(1 - du, 1 - dv)
        kx, ky = CW * (1 - 2 * du) / (2 * hx), CH * (1 - 2 * dv) / (2 * hy)           # css an object unit
        left, top, width, height = box
        if sd != 1.0:
            left, top = CW / 2 + (left - CW / 2) * sd, CH / 2 + (top - CH / 2) * sd
            width, height = width * sd, height * sd
        middle_x = (left + width / 2 - CW * du) / kx - hx
        middle_y = hy - (top + height / 2 - CH * dv) / ky
        s.update(s.quad, verts)
        if scene:                                           # a camera of its own (Camera): it decides what is in view
            s.update(s.t0, scene.t0())
            s.update(s.cb1, scene.cb1())
        else:
            right, up, back = facing(pitch, yaw)
            # With its constants zeroed the stock pixel shader returns NaN below world z = 0: the quad is drawn LIFT above the
            # view, which takes it off again (cb1[24], the offset added before the view-projection).
            lift = (0.0, 0.0, LIFT)
            # the view box's centring is in the projection, not the object: the shader reads the hero's offset from the
            # view's middle (aside) off the world position, and a parallel view has none
            s.update(s.t0, struct.pack("<12f", *(v for i in range(3) for v in
                                                 (right[i] * scale, up[i] * scale, back[i] * scale, lift[i]))))
            rows = {"r%d" % i: (right[i] * 2 * kx / width / scale, up[i] * 2 * ky / height / scale, 0, 0) for i in range(3)}
            shift = (tilt[0] - middle_x * 2 * kx / width, tilt[1] - middle_y * 2 * ky / height, .5, 1)
            s.update(s.cb1, s.vec(29, **rows, r3=shift, r17=(0, 0, 0, 1), r24=(0, 0, -LIFT, 0)))
        view, (target, rtv, staging) = s.canvas(canvas, fmt), s.target(size, FLOAT4)
        ctx, P, U = s.ctx, C.c_void_p, C.c_uint
        arr = lambda *x: (P * len(x))(*x)
        one = lambda fn, slot, obj: s.call(ctx, fn, [U, U, P], slot, 1, arr(obj), ret=None)
        s.call(ctx, 110, [], ret=None)                                               # ClearState
        s.call(ctx, 50, [P, P], rtv, (C.c_float * 4)(0, 0, 0, 0), ret=None)
        s.call(ctx, 33, [U, P, P], 1, arr(rtv), None, ret=None)
        s.call(ctx, 44, [U, P], 1, (C.c_float * 6)(0, 0, size[0], size[1], 0, 1), ret=None)
        s.call(ctx, 43, [P], s.raster, ret=None)
        s.call(ctx, 17, [P], s.layout(vs), ret=None)
        s.call(ctx, 18, [U, U, P, P, P], 0, 2, arr(s.quad, s.second), (U * 2)(52, 20), (U * 2)(0, 0), ret=None)
        s.call(ctx, 24, [U], 4, ret=None)
        s.call(ctx, 11, [P, P, U], s.compiled(vs, 12), None, 0, ret=None)
        s.call(ctx, 9, [P, P, U], s.compiled(ps, 15), None, 0, ret=None)
        one(7, 0, s.cb_vs0)
        one(7, 1, s.cb1)
        one(16, 0, s.cb_ps0)
        one(16, 1, s.cb1)
        one(16, 3, s.cb3)
        one(16, 4, s.cb4)
        one(25, 0, s.srv["t0"])
        one(25, 1, s.srv["t1"])
        one(25, S.VERTEX_TEX, view)                                                  # the canvas, to the vertex stage
        one(8, 1, s.srv["ones"])                                                     # refract depth
        one(8, tex, view)
        one(8, tex + 1, s.srv["ones"])                                               # tint mask
        for slot in range(6):
            one(10, slot, s.sampler)
        s.call(ctx, 13, [U, U], 6, 0, ret=None)
        return s.read(target, staging, size, np.float32)


def facing(pitch, yaw):
    """(right, up, back) in the world (x forward, y left, z up) of a quad that faces a view with this pitch (down
    positive) and yaw, in degrees: the columns of its object-to-world matrix."""
    p, y = np.radians(pitch), np.radians(yaw)
    cp, sp, cy, sy = float(np.cos(p)), float(np.sin(p)), float(np.cos(y)), float(np.sin(y))
    return (sy, -cy, 0.0), (sp * cy, sp * sy, cp), (-cp * cy, -cp * sy, sp)


# ---- pictures, markers and the reference --------------------------------------------------------------------------------
def vectors(n, **rows):
    """A constant buffer of n float4: rows r0.. by number, the others zero."""
    return b"".join(struct.pack("<4f", *rows.get("r%d" % i, (0, 0, 0, 0))) for i in range(n))


class Parallel:
    """Panel's view as the Vulkan twins need it: the object matrix and the view constants of a parallel projection that
    looks along the quad's own normal (canvas_checks.facing)."""

    def __init__(s, pitch=0.0, yaw=0.0, scale=1.0):
        s.right, s.up, s.back = facing(pitch, yaw)
        s.scale = scale

    def t0(s):
        return struct.pack("<12f", *(v * s.scale for i in range(3) for v in (s.right[i], s.up[i], s.back[i], 0.0)))

    def cb1(s):
        return vectors(29, **{"r%d" % k: (s.right[k], s.up[k], 0, 0) for k in range(3)}, r3=(0, 0, 0.5, 1))


def picture(seed, width=400, kind=None):
    """A straight RGBA8 canvas: "noise", "smooth", or "spots" (transparent with blobs, like a HUD); nothing in the marker rows."""
    rng = np.random.default_rng(seed)
    height = width * 210 // 200
    kind = kind or ("noise", "smooth", "spots")[seed % 3]
    y, x = np.mgrid[0:height, 0:width].astype(np.float64) * (400 / width)
    a = np.zeros((height, width, 4), np.uint8)
    if kind == "noise":
        a[:] = rng.integers(0, 256, a.shape)
    else:
        a[..., 0] = np.round(127 + 120 * np.sin(x / 23.0))
        a[..., 1] = np.round(127 + 120 * np.sin(y / 31.0))
        a[..., 2] = (x // 40 + y // 40) % 2 * 180 + 40
        a[..., 3] = 255
        if kind == "spots":
            hole = np.sin(x / 17.0) * np.sin(y / 19.0) < 0.1
            a[hole] = 0
    a[int(height * S.WINDOW["usableHeight"] / CH):] = 0
    return a


def stamp(canvas, blocks, fade=1.0, mode="all", left=S.MARK_X0):
    """The canvas with the marker blocks drawn in it from css column `left` on. fade scales the blocks: "all" channels (premultiplied), "alpha"
    only, or "light" = the colour in linear light and the alpha."""
    c, k = canvas.copy(), canvas.shape[1] / CW
    top, bottom = S.MARK_Y - S.MARK_SIZE / 2, S.MARK_Y + S.MARK_SIZE / 2
    for i, levels in enumerate(blocks):
        x0, x1 = (int(round((left + S.MARK_SIZE * j) * k)) for j in (i, i + 1))
        rgb = np.array(levels, np.float64) * 85
        if mode == "all":
            rgb = rgb * fade
        elif mode == "light":
            rgb = to_srgb(to_linear(rgb / 255) * fade) * 255
        c[int(round(top * k)):int(round(bottom * k)), x0:x1] = (*np.round(rgb).astype(np.uint8), round(255 * fade))
    return c


def to_linear(v):
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def to_srgb(v):
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 0) ** (1 / 2.4) - 0.055)


def reference(canvas, regions, code, box, size, fmt=RGBA8):
    """(picture, pixels to compare) of a valid marker, from the rules alone: every region puts its source rectangle at its
    place, magnified by s (and across by 1 + stretch / 16), the first one on top; texels are read with Catmull-Rom (a
    region with a mode: the Keys cubic, a = -1) over
    4 x 4 clamped to the inner 2 x 2, the colour above the opacity only as far as in one of those (bilinear when a screen pixel spans more than 2 s texels) and never outside the
    source; premultiplied "over"; the stock shader then multiplies the colour by alpha. Pixel centres are interpolated
    as D3D11 does it, over the drawn rectangle (1 css around the places) with its corners snapped to 1/256 pixel.
    Pixels on a region's edge, or where the clamp cell is decided by rounding, are not compared."""
    H, W = canvas.shape[:2]
    texture = canvas.astype(np.float64) / 255
    if fmt == SRGB8:
        texture[..., :3] = to_linear(texture[..., :3])
    pw, ph = size
    left, top, width, height = box
    around = places(regions, code)

    def centres(count, start, extent, low, high):
        a, b = (np.round((v - start) * count / extent * 256) / 256 for v in (low, high))
        return low + (np.arange(count) + .5 - a) * (high - low) / (b - a)
    X = centres(pw, left, width, around[0] - 1, around[2] + 1)
    Y = centres(ph, top, height, around[1] - 1, around[3] + 1)
    X, Y = np.meshgrid(X, Y)
    s = 1 + code / S.SCALE_STEPS
    texels = np.array([W / CW, H / CH])
    sharp = bool(np.all(np.array([width / pw, height / ph]) * texels <= S.MAX_TEXELS * s))
    out, solid = np.zeros((ph, pw, 4)), np.ones((ph, pw), bool)
    if code == S.HIDDEN_CODE:
        return out, solid
    near_x, near_y = 0.02 * width / pw, 0.02 * height / ph
    for place_x, place_y, x, y, w, h, stretch, *mode in regions:
        source, extent = np.array([x, y], float), np.maximum([w, h], 1).astype(float)
        across = extent[0] * s * (1 + stretch / S.STRETCH_STEPS)
        down = extent[1] * s
        qx, qy = (X - place_x) / across, (Y - place_y) / down
        inside = (qx > 0) & (qx < 1) & (qy > 0) & (qy < 1)
        edge_x = (np.abs(X - place_x) < near_x) | (np.abs(X - place_x - across) < near_x)
        edge_y = (np.abs(Y - place_y) < near_y) | (np.abs(Y - place_y - down) < near_y)
        solid &= ~((edge_x & (qy > -.01) & (qy < 1.01)) | (edge_y & (qx > -.01) & (qx < 1.01)))
        where = inside & (out[..., 3] < 0.998)
        at = source + np.stack([qx[where], qy[where]], axis=1) * extent
        lo, hi = source * texels, np.minimum((source + extent) * texels, [W, H]) - 1
        t = at * texels - 0.5
        first = np.floor(t)
        f = t - first
        if sharp and any(mode):
            weights = [f * (-1 + f * (2 - f)), 1 + f * f * (-2 + f), f * (1 + f * (1 - f)), f * f * (-1 + f)]
        elif sharp:
            weights = [f * (-.5 + f * (1 - .5 * f)), 1 + f * f * (-2.5 + 1.5 * f), f * (.5 + f * (2 - 1.5 * f)), f * f * (-.5 + .5 * f)]
        else:
            weights = [0 * f, 1 - f, f, 0 * f]
        total, inner = np.zeros((len(at), 4)), []
        for j in range(4):
            for i in range(4):
                p = np.minimum(np.maximum(first + (i - 1, j - 1), lo), hi).astype(int)
                c = texture[p[:, 1], p[:, 0]]
                total += c * (weights[i][:, 0] * weights[j][:, 1])[:, None]
                if i in (1, 2) and j in (1, 2):
                    inner.append(c)
        c = np.clip(total, np.minimum.reduce(inner), np.maximum.reduce(inner))
        added = np.maximum(np.maximum.reduce([v[:, :3] - v[:, 3:] for v in inner]), 0)
        c[:, :3] = np.minimum(c[:, :3], c[:, 3:] + added)
        out[where] += c * (1 - out[where][:, 3:])
        if sharp:
            unsure = (np.minimum(f, 1 - f) < 2e-3).any(axis=1)
            solid[where] &= ~unsure
    drawn = (out > 0).any(axis=2)
    out[..., :3] *= out[..., 3:]
    out[~drawn] = 0
    return out, solid


def places(regions, code):
    """(left, top, right, bottom) around every place."""
    s = 1 + code / S.SCALE_STEPS
    boxes = [(X, Y, X + max(w, 1) * s * (1 + st / S.STRETCH_STEPS), Y + max(h, 1) * s) for X, Y, x, y, w, h, st, *_ in regions]
    b = np.array(boxes)
    return b[:, 0].min(), b[:, 1].min(), b[:, 2].max(), b[:, 3].max()


def random_case(seed):
    """(regions, code, box, size): 1..8 regions with any scale code, stretch, places left of and above the canvas and
    over each other, some sources reaching past the canvas; a box around them at 0.3..4 css a pixel."""
    rng = np.random.default_rng(seed)
    code = int(rng.choice([0, 0, rng.integers(1, 17), rng.integers(1, 63)]))
    count = int(rng.integers(1, 9))
    cluster = rng.integers(-300, 300, 2)
    regions = []
    for _ in range(count):
        w, h = (int(v) * 2 for v in rng.integers(1, 61, 2))
        x, y = int(rng.integers(0, (200 - w) // 2 + 1)) * 2, int(rng.integers(0, (206 - h) // 2 + 1)) * 2
        if rng.random() < 0.05:                                            # past the canvas: only a broken script does this
            x, w = 2 * int(rng.integers(80, 100)), 2 * int(rng.integers(20, 60))
        X, Y = (int(v) for v in (cluster + rng.integers(-60, 60, 2) if rng.random() < 0.5 else rng.integers(-400, 500, 2)))
        stretch = int(rng.choice([0, 0, rng.integers(0, 16)]))
        regions.append((X, Y, x, y, w, h, stretch))
    l, t, r, b = places(regions, code)
    l, t, r, b = l - 4, t - 4, r + 4, b + 4
    css = max(float(rng.uniform(0.3, 2.5)), (r - l) / 420, (b - t) / 420)
    s = 1 + code / S.SCALE_STEPS
    if abs(css - s) < 0.02 * s:                                            # the sharp filter's threshold
        css *= 1.05
    size = (int(np.ceil((r - l) / css)), int(np.ceil((b - t) / css)))
    return regions, code, (float(l) + float(rng.uniform(0, css)), float(t) + float(rng.uniform(0, css)), size[0] * css, size[1] * css), size


# ---- the checks ----------------------------------------------------------------------------------------------------------
def same(a, b):
    return a.tobytes() == b.tobytes()


class Shaders:
    """Stock and patched DX11 blobs of a build report."""

    def __init__(s, rep):
        sv, sp = rep["vs"]["patched"][0], rep["ps"]["patched"][0]
        s.vs_all, s.ps_all = sv[2], sp[2]
        s.new_vs_all, s.new_ps_all = sv[3], sp[3]
        s.tex = [S.texture_register(rep["ps"]["stock"], sp[1][0], j) for j in range(len(sp[2]))]
        s.vs0, s.ps0, s.vs, s.ps = sv[2][0], sp[2][0], sv[3][0], sp[3][0]


def selftest():
    ok = True

    def check(cond, text):
        nonlocal ok
        ok &= bool(cond)
        print(("  ok   " if cond else "  FAIL ") + text, flush=True)

    files = S.stock()
    print("stock files")
    for p, d in files.items():
        print("  %-46s %10d B  sha256 %s" % (p, len(d), hashlib.sha256(d).hexdigest()[:16]))
    rep, full_rep, vk_rep = {}, {}, {}
    small = S.build(files=files, report=rep)
    S.build(files=files, shrink=False, report=full_rep)
    vulkan = VK.build_vulkan(report=vk_rep)
    gpu = Panel()
    shaders = Shaders(rep)
    container_checks(rep, full_rep, vk_rep, {**small, **vulkan}, check)
    blob_checks(gpu, shaders, vk_rep, check)
    stock_checks(gpu, shaders, check)
    region_checks(gpu, shaders, check)
    corruption_checks(gpu, shaders, check)
    fade_checks(gpu, shaders, check)
    quad_checks(gpu, shaders, check)
    mode_checks(lambda canvas, sd, box, size, **seen: gpu.draw(shaders.vs, shaders.ps, canvas, box=box, size=size, sd=sd,
                                                               tex=shaders.tex[0], **seen), "DX11 (D3D11 WARP)", check)
    quad_of_modes(gpu, shaders, check)

    def under(canvas, camera, box, size):
        camera.look(box)
        return gpu.draw(shaders.vs, shaders.ps, canvas, tex=shaders.tex[0], size=size, sd=camera.sd, scene=camera,
                        inset=(1e-7, 1e-7))                        # no uv inset: css x sd exactly
    lean_steps(check)
    capsule_checks(check)
    camera_checks(under, "DX11 (D3D11 WARP)", check, views=150)
    hero_checks(under, check)
    v5_checks(gpu, shaders, check)
    sharpness_checks(gpu, shaders, check)
    canvas_twins.check_twins(gpu, check)
    print("\n" + ("ALL CHECKS PASSED" if ok else "SOME CHECKS FAILED"))
    return ok


def differences(a, b, at=()):
    """Paths at which two KV3 trees differ; the byte-code bookkeeping a build rewrites is left out."""
    if isinstance(a, dict) and isinstance(b, dict):
        code = "m_nOffs" in a
        out = [] if a.keys() == b.keys() else [at]
        return out + [p for k in a.keys() & b.keys() if not (code and k in ("m_nOffs", "m_nSize", "m_offs", "m_hash"))
                      for p in differences(a[k], b[k], at + (k,))]
    if isinstance(a, list) and isinstance(b, list):
        out = [] if len(a) == len(b) else [at]
        return out + [p for i, (x, y) in enumerate(zip(a, b)) for p in differences(x, y, at + (i,))]
    return [] if a == b else [at]


def bound(sh, combo_id, vulkan):
    """Every dynamic combo of a vertex static combo lists the canvas (DX11: t4; Vulkan: dword IDX and the bindless table)."""
    sc = sh.combos[sh.ids.index(combo_id)]
    V = sh.kv.root["m_variableDescriptionArray"]
    arr = [int(x) for x in sc["m_dynamicComboVars"]]
    good = True
    for r in sc["m_dynamicComboVarsRef"]:
        first, count = int(r["m_indexAndRegisterOffsetStart"]), int(r["m_indexAndRegisterOffsetCount"])
        L = arr[first:first + count]
        colour = [x & 0xFFFF for x in L if V[x >> 16 & 0xFFF]["m_szName"] == "g_tColor"]
        good &= colour == [VK.IDX if vulkan else S.VERTEX_TEX] and (not vulkan or L.count(VK.BIND) == 1)
    return good and (not vulkan or int(sc["m_bStaticCB"]) == 0)


def container_checks(rep, full_rep, vk_rep, built, check):
    dx, vk = S.V.load_dictionary()[0], S.V.load_dictionary(dict_id=VK.DICT_ID)[0]
    for label, report, cls, zdict in (("DX11", rep, S.Vcs, dx), ("DX11 full", full_rep, S.Vcs, dx), ("Vulkan", vk_rep, VK.VcsVulkan, vk)):
        for stage, r in report.items():
            sh = r["stock"]
            print("\n%s %s: %d static combos, %d frames" % (label, stage, len(sh.ids), len(sh.entries)))
            out = cls(r["bytes"], zdict)
            patched = {x[0] for x in r["patched"]}
            for entry, ids, old, new in r["patched"]:
                print("  patched frame %d (combos %s): %d blobs, %d -> %d B uncompressed"
                      % (entry, ",".join(hex(i) for i in ids), len(new), sum(map(len, old)), sum(map(len, new))))
                check(out.blobs(entry) == new, "the written frame holds the patched blobs")
                if stage == "vs":
                    check(all(bound(out, i, label == "Vulkan") for i in ids), "every dynamic combo lists the canvas for the vertex stage")
            kept = set(r["kept"]) if label != "DX11 full" else set(range(len(sh.entries))) - patched
            check(out.ids == sh.ids and len(out.entries) == len(sh.entries), "combo tables kept (%d B file)" % len(r["bytes"]))
            check(all(out.frame(k) == sh.frame(k) for k in kept), "%d untouched frames byte-identical to stock" % len(kept))
            bad, seen = 0, set()
            for k in sorted(set(range(len(out.entries))) - kept):
                key = out.frame(k), tuple(int(x) for x in out.entries[k]["m_offs"])
                if key not in seen:
                    seen.add(key)
                    blobs = out.blobs(k)
                    if label != "Vulkan":
                        bad += any(S.V.dxbc_checksum(b) != b[4:20] for b in set(blobs))
                    bad += [hashlib.md5(b).digest() for b in blobs] != [h["m_nHashChar"] for h in out.entries[k]["m_hash"]]
            check(bad == 0, "the rewritten frames open; m_offs and m_hash (MD5)%s agree" % ("" if label == "Vulkan" else " and DXBC checksums"))
            stock_root = cls(sh.raw, zdict).kv.root
            changed = differences(out.kv.root, stock_root)
            if stage == "vs":
                patched_combos = {sh.ids.index(i) for x in r["patched"] for i in x[1]}
                allowed = lambda p: (p[0] == "m_variableDescriptionArray"
                                     and stock_root[p[0]][p[1]]["m_szName"] in ("g_tJitterMask", "g_tNprOutlineMask")) \
                    or (p[0] == "m_staticComboData" and p[1] in patched_combos)
                check(changed and all(map(allowed, changed)), "DATA differs from stock only in the renamed variables and the "
                      "patched combo's tables (%d fields)" % len(changed))
            else:
                check(not changed, "DATA equals stock except m_nOffs/m_nSize/m_offs/m_hash")
    print()
    for p, d in built.items():
        print("  -> %-52s %9d B" % (p, len(d)))


def blob_checks(gpu, sh, vk_rep, check):
    print("\nshader blobs")
    for j, (a, b) in enumerate(zip(sh.vs_all, sh.new_vs_all)):
        gpu.compiled(b, 12)
        print("  vertex %2d  %6d -> %6d B  %3d -> %3d instructions" % (j, len(a), len(b), S.instruction_count(a), S.instruction_count(b)))
    for j, (a, b) in enumerate(zip(sh.ps_all, sh.new_ps_all)):
        gpu.compiled(b, 15)
        print("  pixel  %2d  %6d -> %6d B  %3d -> %3d instructions" % (j, len(a), len(b), S.instruction_count(a), S.instruction_count(b)))
    check(len(sh.new_vs_all) == 16 and len(sh.new_ps_all) == 3, "D3D11 creates all %d vertex and %d pixel shaders" % (len(sh.new_vs_all), len(sh.new_ps_all)))
    bad = []
    for j, vs in enumerate(sh.new_vs_all):
        out = {(n, i): (kind, reg, mask) for n, i, kind, reg, mask, _ in S.signature(vs, "OSGN")}
        for k, ps in enumerate(sh.new_ps_all):
            for name, index, kind, reg, mask, _ in S.signature(ps, "ISGN"):
                if name != "TEXCOORD":
                    continue
                have = out.get((name, index))
                if not have or have[0] != kind or have[1] != reg or mask & ~have[2]:
                    bad.append((j, k, name, index))
        regs = [reg for _, _, _, reg, _, _ in S.signature(vs, "OSGN")]
        stock_regs = [reg for _, _, _, reg, _, _ in S.signature(sh.vs_all[j], "OSGN")]
        if len(set(regs)) != len(regs) or regs[:len(stock_regs)] != stock_regs or max(stock_regs) >= S.REGISTER:
            bad.append((j, "registers", regs))
    check(not bad, "every pixel input of every pair comes from a vertex output with the same semantic, register and type; "
          "no register used twice %s" % bad[:4])
    # every variant that reads a position draws the same rectangle; those that link with these pixel blobs the same picture
    # (the motion-vector variants keep their motion where these pixel shaders read the position)
    canvas = stamp(picture(1), S.marker([(-40, 12, 20, 30, 100, 60, 3), (90, 140, 0, 0, 60, 40, 0)], 9))
    box, size = (-60.0, -10.0, 340.0, 300.0), (340, 300)
    solid = S.V.compile_hlsl("float4 main() : SV_Target0 { return 1; }", target="ps_5_0")[0]
    area = gpu.draw(sh.vs, solid, canvas, box=box, size=size)
    want = gpu.draw(sh.vs, sh.ps, canvas, box=box, size=size)
    stock_want = gpu.draw(sh.vs0, sh.ps0, canvas, box=box, size=size)
    wrong, linked, placed, silent = [], [], [], []
    for j, (old, new) in enumerate(zip(sh.vs_all, sh.new_vs_all)):
        if not S.reroute_inputs(S.shex(old), {0: 0})[0]:
            silent.append(j)
            continue
        placed.append(j)
        if not same(gpu.draw(new, solid, canvas, box=box, size=size), area):
            wrong.append(j)
        if same(gpu.draw(old, sh.ps0, canvas, box=box, size=size), stock_want):
            linked.append(j)
            if not same(gpu.draw(new, sh.ps, canvas, box=box, size=size), want):
                wrong.append(j)
    check(not wrong and len(placed) == 12 and len(linked) > 1 and area.any(),
          "vertex variants %s draw variant 0's rectangle, %s also its picture byte for byte; %s read no position (flag 0 and "
          "zeros) %s" % (placed, linked, silent, wrong))
    for stage, locations, storage in (("vs", VK.LOCATIONS, "Output"), ("ps", VK.LOCATIONS, "Input")):
        for _, _, old, new in vk_rep[stage]["patched"]:
            found = [set(locations) <= set(VK.Module(VK.spirv_of(b)).locations(storage)) for b in new]
            free = [not set(locations) & set(VK.Module(VK.spirv_of(b)).locations(storage)) for b in old]
            for b in new:
                VK.validate(VK.spirv_of(b))
            check(all(found) and all(free), "Vulkan %s: %d modules pass spirv-val, locations %d..%d were free and are used"
                  % (stage, len(new), locations[0], locations[-1]))


def stock_checks(gpu, sh, check):
    """Without a valid marker the picture is stock, byte for byte."""
    print("\nwithout a marker (D3D11 WARP)")
    rng = np.random.default_rng(3)
    canvases = {"smooth": picture(0, kind="smooth"), "noise": picture(0, kind="noise"), "small": picture(2, 200),
                "noise marker rows": picture(1, kind="noise")}
    canvases["noise marker rows"][412:] = rng.integers(0, 256, (8, 400, 4))
    valid = stamp(picture(0, kind="noise"), S.marker([(-40, 12, 20, 30, 100, 60, 3)], 9))
    boxes = [((0.0, 0.0, CW, CH), (200, 210)), ((0.0, 0.0, CW, CH), (400, 420)), ((0.0, 0.0, CW, CH), (933, 977)),
             ((-100.0, -90.0, 420.0, 400.0), (317, 301))]
    total, equal, drawn = 0, 0, 0
    for name, canvas in canvases.items():
        for box, size in boxes:
            for fmt in (RGBA8, SRGB8):
                for tilt in ((0.0, 0.0), (.0015, -.001)):
                    j = total % len(sh.ps_all)
                    kw = dict(box=box, size=size, fmt=fmt, tilt=tilt, tex=sh.tex[j])
                    a, b = gpu.draw(sh.vs0, sh.ps_all[j], canvas, **kw), gpu.draw(sh.vs, sh.new_ps_all[j], canvas, **kw)
                    total, equal, drawn = total + 1, equal + same(a, b), drawn + (a[..., 3] > 0).any()
    check(equal == total and drawn == total, "4 canvases without a marker (random content, random marker rows) x 4 targets x "
          "RGBA8/sRGB x flat/tilted, over all pixel blobs: byte-equal to stock %d/%d" % (equal, total))
    total, equal = 0, 0
    shapes = {"400 x 240 quad": dict(shape=240 / 400), "square quad": dict(shape=1.0), "200 x 260 quad": dict(shape=1.3),
              "canvas shape, other uv": dict(inset=(.1, .002))}
    for name, shape in shapes.items():
        for canvas in (canvases["noise"], valid):
            for j in range(len(sh.ps_all)):
                kw = dict(box=(-60.0, -60.0, 320.0, 330.0), size=(320, 330), tex=sh.tex[j], **shape)
                a, b = gpu.draw(sh.vs0, sh.ps_all[j], canvas, **kw), gpu.draw(sh.vs, sh.new_ps_all[j], canvas, **kw)
                total, equal = total + 1, equal + same(a, b)
    check(equal == total, "other world-panel quads (%s), with and without a valid marker in the texture: byte-equal to stock "
          "%d/%d" % (", ".join(shapes), equal, total))
    control = not same(gpu.draw(sh.vs, sh.ps, valid), gpu.draw(sh.vs0, sh.ps0, valid))
    check(control, "control: the same marker on the canvas quad does change the picture")


def region_checks(gpu, sh, check):
    print("\nrandom markers against the numpy reference (D3D11 WARP)")
    worst, compared, drawn, bad, cases, over = 0.0, 0, 0, [], 240, 0
    sharp_cases, counts = 0, set()
    for seed in range(cases):
        regions, code, box, size = random_case(seed)
        width = (400, 400, 200, 600)[seed % 4] if seed % 7 else 400
        fmt = SRGB8 if seed % 5 == 0 else RGBA8
        j = seed % len(sh.ps_all)
        canvas = stamp(picture(seed, width), S.marker(regions, code))
        img = gpu.draw(sh.vs, sh.new_ps_all[j], canvas, box=box, size=size, fmt=fmt, tex=sh.tex[j])
        want, solid = reference(canvas, regions, code, box, size, fmt)
        err = np.abs(img - want).max(axis=2)[solid]
        worst, compared, drawn = max(worst, float(err.max())), compared + solid.sum(), drawn + (img[..., 3] > 0).sum()
        sharp_cases += bool(np.all(np.array([box[2] / size[0], box[3] / size[1]]) * width / CW <= S.MAX_TEXELS * (1 + code / 16)))
        counts.add(len(regions))
        # WARP may round a corner to the neighbouring 1/256 pixel: up to one texel's difference over 256, a texel a pixel
        limit = TOLERANCE + max(box[2] / size[0], box[3] / size[1]) * width / CW / 256
        over += int((err >= TOLERANCE).sum())
        if err.max() >= limit:
            bad.append((seed, float(err.max()), int((err >= limit).sum())))
    check(not bad and drawn > 100000 and counts == set(range(1, 9)),
          "%d random markers (1..8 regions, all scale codes, stretch, negative places, overlaps, sources past the canvas; "
          "%d with the sharp filter): max error %.5f over %d pixels (%d over %g, all within one rasteriser snap step), %d "
          "drawn %s" % (cases, sharp_cases, worst, compared, over, TOLERANCE, drawn, bad[:5]))
    # the first region is on top
    canvas = np.zeros((420, 400, 4), np.uint8)
    canvas[0:100, 0:100] = (255, 0, 0, 255)
    canvas[0:100, 100:200] = (0, 255, 0, 255)
    red, green = (20, 20, 0, 0, 40, 40, 0), (40, 40, 50, 0, 40, 40, 0)
    good = True
    for order, top in (((red, green), (1, 0, 0, 1)), ((green, red), (0, 1, 0, 1))):
        img = gpu.draw(sh.vs, sh.ps, stamp(canvas, S.marker(list(order))), box=(0.0, 0.0, CW, CH), size=(200, 210))
        good &= np.allclose(img[41:59, 41:59], top, atol=TOLERANCE) and np.allclose(img[21, 21], (1, 0, 0, 1), atol=TOLERANCE) \
            and np.allclose(img[79, 79], (0, 1, 0, 1), atol=TOLERANCE)
    eight = [(30 + 0 * k, 30, 50 if k else 0, 0, 40, 40, 0) for k in range(8)]
    img = gpu.draw(sh.vs, sh.ps, stamp(canvas, S.marker(eight)))
    good &= np.allclose(img[31:69, 31:69], (1, 0, 0, 1), atol=TOLERANCE)
    check(good, "the first region is on top (both orders, and 8 regions on one place show only the first)")
    # single pixels of a premultiplied picture: never brighter than opaque, though the colour is multiplied by alpha after us
    rng = np.random.default_rng(5)
    canvas = np.array([(0, 0, 0, 0), (0, 0, 0, 255), (255, 0, 0, 255), (255, 255, 255, 255)], np.uint8)[rng.integers(0, 4, (420, 400))]
    canvas[412:] = 0
    img = gpu.draw(sh.vs, sh.ps, stamp(canvas, S.marker([(0, 0, 0, 0, 200, 206, 0)])), box=(0.0, 0.0, 100.0, 100.0), size=(733, 733))
    excess = float((img[..., :3] - img[..., 3:] ** 2).max())
    check(excess < TOLERANCE, "single premultiplied pixels stay within their opacity: excess %.4f" % excess)
    hidden = 0
    for regions in ([red], [red, green] * 2, [(-900 + 230 * k, 30 * k, 0, 0, 200, 200, k) for k in range(8)]):
        for box in ((0.0, 0.0, CW, CH), (-1100.0, -1100.0, 2400.0, 2400.0)):
            img = gpu.draw(sh.vs, sh.ps, stamp(picture(1), S.marker(regions, S.HIDDEN_CODE)), box=box, size=(300, 300))
            hidden += not np.any(img)
    check(hidden == 6, "hidden code %d: nothing drawn, %d/6" % (S.HIDDEN_CODE, hidden))


def accepted(blocks):
    """Whether the decoding rule takes these block levels: the check over the head and as many regions as the head says
    (blocks past the marker are empty canvas) equals blocks 5, 6, and the version fits."""
    value = [c[0] | c[1] << 2 | c[2] << 4 for c in blocks] + [0] * 100
    head = value[3] | value[4] << 6
    check = 0
    for i in [3, 4] + list(range(7, S.MARK["head"] + S.MARK["region"] * ((head & 7) + 1))):
        check = (check * 5 + value[i] + 1) & 4095
    return check == (value[5] | value[6] << 6) and head >> 9 == S.VERSION


def collision_rate(markers):
    """Of every wrong value of the two head blocks of `markers` random markers: how many the rule still takes."""
    taken = total = 0
    for seed in range(markers):
        regions, code, _, _ = random_case(seed)
        blocks = S.marker(regions, code)
        for block in (3, 4):
            for v in range(64):
                levels = (v & 3, v >> 2 & 3, v >> 4 & 3)
                if levels != blocks[block]:
                    total += 1
                    taken += accepted(blocks[:block] + [levels] + blocks[block + 1:])
    return taken, total


def corruption_checks(gpu, sh, check):
    print("\nbroken markers (D3D11 WARP)")
    canvas = picture(5, kind="smooth")
    regions = [(30, 40, 0, 0, 80, 60, 0), (-20, 120, 100, 80, 60, 50, 4), (100, 10, 40, 120, 70, 40, 0)]
    good = S.marker(regions, 3)
    kw = dict(box=(0.0, 0.0, CW, 204.0), size=(100, 102))            # the marker rows are outside the box
    stock_img = gpu.draw(sh.vs0, sh.ps0, stamp(canvas, good), **kw)
    good_img = gpu.draw(sh.vs, sh.ps, stamp(canvas, good), **kw)
    check(not same(stock_img, good_img), "control: the whole marker changes the picture")

    def drawn(blocks):
        img = gpu.draw(sh.vs, sh.ps, stamp(canvas, blocks), **kw)
        return "stock" if same(img, stock_img) else "good" if same(img, good_img) else "other"
    level = lambda v: (v & 3, v >> 2 & 3, v >> 4 & 3)
    value = lambda c: c[0] | c[1] << 2 | c[2] << 4
    total, passed = 0, []
    for block in range(3, len(good)):
        for v in range(64):
            if v != value(good[block]):
                total += 1
                if drawn(good[:block] + [level(v)] + good[block + 1:]) != "stock":
                    passed.append((block, v))
    check(not passed, "every value of every single block of a 3-region marker (%d cases): stock %s" % (total, passed[:5]))
    total, passed, disagree = 0, [], []
    for seed in range(12):
        some, code, _, _ = random_case(1000 + seed)
        blocks = S.marker(some, code)
        for block in (3, 4):
            for v in range(64):
                if v != value(blocks[block]):
                    total += 1
                    broken = blocks[:block] + [level(v)] + blocks[block + 1:]
                    img = gpu.draw(sh.vs, sh.ps, stamp(canvas, broken), **kw)
                    took = not same(img, stock_img)
                    if took:
                        passed.append((seed, block, v))
                    if took != accepted(broken) and not (accepted(broken) and same(img, stock_img)):
                        disagree.append((seed, block, v))
    check(not disagree and len(passed) <= total // 500, "every value of the two head blocks of 12 other markers (%d cases): "
          "stock except %d the check itself lets through (a wrong region count changes what is summed) %s %s"
          % (total, len(passed), passed[:5], disagree[:5]))
    taken, of = collision_rate(3000)
    check(taken / of < 1 / 1000, "  note by the rule alone, over 3000 markers: %d of %d wrong head blocks pass (1 in %d); every "
          "other single block is always caught" % (taken, of, of // max(taken, 1)))
    outcomes = {"stock": 0, "good": 0, "other": 0}
    for block in range(3):
        for v in range(64):
            outcomes[drawn(good[:block] + [level(v)] + good[block + 1:])] += 1
    check(not outcomes["other"] and outcomes["stock"], "the three reference blocks as each of the 64 colours: %d stock, %d the "
          "right picture, %d anything else" % (outcomes["stock"], outcomes["good"], outcomes["other"]))
    rng = np.random.default_rng(7)
    outcomes = {"stock": 0, "good": 0, "other": 0}
    pairs = 3000
    for _ in range(pairs):
        a, b = rng.choice(np.arange(3, len(good)), 2, replace=False)
        blocks = list(good)
        for k in (a, b):
            blocks[k] = level(int((value(blocks[k]) + rng.integers(1, 64)) % 64))
        outcomes[drawn(blocks)] += 1
    check(outcomes["other"] <= pairs // 200, "%d random double corruptions: %d stock, %d right, %d other (a 12-bit check lets "
          "some through)" % (pairs, outcomes["stock"], outcomes["good"], outcomes["other"]))
    # the structural case: two neighbours in check order changed by +1 and -5 keep the check
    for block in range(7, len(good) - 1):
        if value(good[block]) < 63 and value(good[block + 1]) >= 5:
            blocks = list(good)
            blocks[block], blocks[block + 1] = level(value(good[block]) + 1), level(value(good[block + 1]) - 5)
            print("  note neighbouring blocks %d and %d changed by +1 and -5 keep the check: the picture is \"%s\""
                  % (block, block + 1, drawn(blocks)))
            break


def fade_checks(gpu, sh, check):
    print("\nfaded markers (D3D11 WARP)")
    canvas = picture(4, kind="smooth")
    regions, code = [(30, 40, 0, 0, 80, 60, 0), (60, 90, 100, 80, 60, 50, 4)], 5
    blocks = S.marker(regions, code)
    box, size = (0.0, 0.0, CW, 204.0), (100, 102)
    for fmt, label in ((RGBA8, "plain"), (SRGB8, "sRGB")):
        kw = dict(box=box, size=size, fmt=fmt)
        stock_img = gpu.draw(sh.vs0, sh.ps0, canvas, **kw)
        for mode in ("all", "light", "alpha"):
            decoded, wrong, lowest_all = [], [], None
            for step in range(255, -1, -1):
                f = step / 255
                c = stamp(canvas, blocks, f, mode)
                img = gpu.draw(sh.vs, sh.ps, c, **kw)
                if same(img, stock_img):
                    continue
                want, solid = reference(c, regions, code, box, size, fmt)
                if np.abs(img - want).max(axis=2)[solid].max() < TOLERANCE:
                    decoded.append(step)
                else:
                    wrong.append(step)
            whole = 256
            while whole - 1 in decoded:
                whole -= 1
            check(not wrong and whole <= 0.04 * 255 + 1, "%s canvas, marker faded (%s): right at every alpha from 255 down to "
                  "%d/255 (%.1f %%), below that right or stock (%d decode), never anything else %s"
                  % (label, {"all": "premultiplied", "light": "in linear light", "alpha": "alpha only"}[mode], whole,
                     100 * whole / 255, len([d for d in decoded if d < whole]), wrong[:5]))
    good = 0
    for f in (1.0, 0.5, 0.2, 0.1, 0.04):
        c = np.round(stamp(canvas, blocks) * f).astype(np.uint8)
        img = gpu.draw(sh.vs, sh.ps, c, box=box, size=size)
        want, solid = reference(c, regions, code, box, size)
        good += np.abs(img - want).max(axis=2)[solid].max() < TOLERANCE and img[..., 3].max() > f * 0.9
    check(good == 5, "the whole canvas faded to 100, 50, 20, 10 and 4 %%: the regions are drawn, %d/5" % good)


def quad_checks(gpu, sh, check):
    print("\nthe drawn quad (D3D11 WARP)")
    solid_ps = S.V.compile_hlsl("float4 main() : SV_Target0 { return 1; }", target="ps_5_0")[0]
    canvas_plain = picture(1)
    wrong, excess, area = 0, 0, 0
    for seed in range(60):
        regions, code, box, size = random_case(2000 + seed)
        img = gpu.draw(sh.vs, solid_ps, stamp(canvas_plain, S.marker(regions, code)), box=box, size=size)
        covered = img[..., 3] > 0.5
        l, t, r, b = places(regions, code)
        X = box[0] + (np.arange(size[0]) + .5) * box[2] / size[0]
        Y = box[1] + (np.arange(size[1]) + .5) * box[3] / size[1]
        X, Y = np.meshgrid(X, Y)
        near = 0.02 * box[2] / size[0]
        want = (X > l - 1) & (X < r + 1) & (Y > t - 1) & (Y < b + 1)
        unsure = (np.abs(X - l + 1) < near) | (np.abs(X - r - 1) < near) | (np.abs(Y - t + 1) < near) | (np.abs(Y - b - 1) < near)
        wrong += int(((covered != want) & ~unsure).sum())
        area += int(covered.sum())
        excess += int(covered.sum() - ((X > l) & (X < r) & (Y > t) & (Y < b)).sum())
    check(wrong == 0, "60 random markers: the rasterised area is the box around the places plus 1 css on each side, %d "
          "pixels differ (%d covered, %d of them in the 1 css rim)" % (wrong, area, excess))


# ---- the body and the modes ----------------------------------------------------------------------------------------------
PX = 4                                                      # picture pixels a canvas css px
PITCHES = (0, 30, 60, 85, -30, -60, -85)                    # degrees, down positive
QUARTERS = np.array([(255, 0, 0), (0, 255, 0), (0, 0, 255), (255, 255, 255)], np.uint8)      # NW NE SW SE
MIDDLE = np.array((CW / 2, CH / 2))
# (X, Y, x, y, w, h, stretch, mode): a plain region and the parts of a vertical layout on both sides
# (HT, H): how far down the head is, and from there the ground
BODIES = ((-32, 118), (0, 90), (13, 92), (31, 62))
SIX = [(*place, *source, 0, S.MODES[name]) for name, place, source in (
    ("plain", (-60, 20), (4, 168, 40, 30)), ("header", (40, 88), (40, 0, 120, 52)), ("left", (53, 112), (26, 56, 18, 18)),
    ("left", (53, 133), (4, 56, 18, 96)), ("right", (172, 133), (130, 56, 64, 100)), ("right", (129, 112), (60, 60, 18, 96)))]


F = S.FOLLOW                                                 # settings/window.json's numbers, angles in radians


def snapped(head):
    return np.floor(np.asarray(head) * 64 + 0.5) / 64


def column_scale(zoom):
    return min(max(zoom, S.LEAST_SCALE), S.MOST_SCALE)


def sided(name):
    """SIX as the script writes them: all plain, or a header and a column on one side."""
    sides = (S.MODES["left"], S.MODES["right"])
    return [r[:7] + (0 if name == "plain" else S.MODES[name] if r[7] in sides else S.MODES["header"],) for r in SIX]


def standing(regions):
    """None for plain regions; for a group on a hero the side its column stands on: -1 left, 1 right, 0 none."""
    modes = [r[7] if len(r) > 7 else S.MODES["plain"] for r in regions]
    sides = [{S.MODES["left"]: -1, S.MODES["right"]: 1}[m] for m in modes if m in (S.MODES["left"], S.MODES["right"])]
    return None if not any(modes) else sides[-1] if sides else 0


def placed(region, sd, body, code=0, pitch=0.0, side=None):
    """(left, top, right, bottom) on the screen, in canvas css, by the rules of canvas_window.hlsl's header, in Panel's
    parallel view, where nothing turns. side: standing() of all regions of the marker."""
    X, Y, _, _, w, h, stretch, *_ = region
    HT, W, D, H = body
    s = 1 + code / S.SCALE_STEPS
    at, size = np.array((X, Y), float), np.array((w * s * (1 + stretch / S.STRETCH_STEPS), h * s))
    if side is not None:
        p, zoom = np.radians(pitch), 1 / sd
        q, hang = column_scale(zoom), np.floor(F["hang"] * H + 0.5)
        middle = np.array((CW / 2, snapped(CH / 2 + (HT + hang - F["raise"] * H * float(smooth(0, 0.6, abs(np.sin(p))))) * np.cos(p) / sd)))
        pivot = middle - (0, (q + max(zoom - S.MOST_SCALE, 0)) * hang)
        if pitch:                      # no depth tells up from down here, and the shader takes it for a view from below
            pivot[1] = snapped(CH / 2 + HT * np.cos(p) / sd)
        at = pivot + q * (at - (CW / 2, CH / 2 + HT))
        at[0] += side * max(W * zoom - q * (W + D), 0)
        size = q * size
    return np.array((*at, *(at + size)))


def view(rects, pad=16):
    """(box, size): whole css px around rectangles and the canvas, PX pixels a css."""
    r = np.array(list(rects) + [(0, 0, CW, CH)])
    low, high = np.floor(r[:, :2].min(0)) - pad, np.ceil(r[:, 2:].max(0)) + pad
    box = (*low, *(high - low))
    return box, (int(box[2] * PX), int(box[3] * PX))


def quartered(region):
    """A canvas with this region's source in four colours, everything else transparent."""
    x, y, w, h = region[2:6]
    canvas = np.zeros((420, 400, 4), np.uint8)
    for k, colour in enumerate(QUARTERS):
        i, j = k & 1, k >> 1
        canvas[2 * y + j * h:2 * y + (j + 1) * h, 2 * x + i * w:2 * x + (i + 1) * w] = (*colour, 255)
    return canvas


def drawn_box(img, box):
    """(left, top, right, bottom) of what a picture of the css box draws, and whether it is one solid rectangle (inside its
    outermost pixels: an edge on pixel centres leaves those ragged)."""
    ys, xs = np.nonzero(img[..., 3] > 0)
    if not len(xs):
        return np.full(4, np.nan), False
    px, py = box[2] / img.shape[1], box[3] / img.shape[0]
    solid = bool((img[ys.min() + 1:ys.max(), xs.min() + 1:xs.max(), 3] > 0).all())
    return np.array((box[0] + xs.min() * px, box[1] + ys.min() * py, box[0] + (xs.max() + 1) * px, box[1] + (ys.max() + 1) * py)), solid


def quarters_in_place(img, box, want, source):
    """The source's quarters fill the rectangle's quarters, to 1 css px (where the source is magnified: 0.6 texel from
    the middle, nearer the filter blends the colours)."""
    px, py = box[2] / img.shape[1], box[3] / img.shape[0]
    mx, my = (want[0] + want[2]) / 2, (want[1] + want[3]) / 2
    ix, iy = np.maximum(1.0, 0.3 * (want[2:] - want[:2]) / source)
    for k, colour in enumerate(QUARTERS):
        for x in ((want[0] + ix, mx - ix) if not k & 1 else (mx + ix, want[2] - ix)):
            for y in ((want[1] + iy, my - iy) if not k >> 1 else (my + iy, want[3] - iy)):
                if not np.allclose(img[int((y - box[1]) / py), int((x - box[0]) / px), :3], colour / 255, atol=0.02):
                    return False
    return True


def mode_checks(draw, api, check):
    """draw(canvas, sd, box, size, **view) = the picture of the css box (view: pitch, yaw, scale of Panel.draw). Every
    region is drawn by itself (the others' sources are empty) and measured against placed()."""
    print("\nevery mode, %s" % api)

    def measured(regions, sd, body, code=0, **seen):
        wants = [placed(r, sd, body, code, seen.get("pitch", 0.0), standing(regions)) for r in regions]
        box, size = view(wants)
        blocks = S.marker(regions, code, body=body)
        worst, failed = 0.0, []
        for k, (region, want) in enumerate(zip(regions, wants)):
            img = draw(stamp(quartered(region), blocks), sd, box, size, **seen)
            got, solid = drawn_box(img, box)
            off = float(np.abs(got - want).max())
            worst = max(worst, off)
            if not (off <= 1.0 and solid and quarters_in_place(img, box, want, region[4:6])):
                failed.append((k, list(np.round(want, 2)), list(np.round(got, 2))))
        return worst, failed

    for sd in (1.0, 0.8, 0.59, 0.4):
        for HT, H in BODIES:
            for name in ("plain", "left", "right"):
                worst, failed = measured(sided(name), sd, (HT, 25, 0, H))
                check(not failed, "sd %-4g HT %3d W 25 D 0, %s: six parts within %.2f css of their rectangles %s" % (sd, HT, name, worst, failed[:2]))
    for pitch in PITCHES:
        for sd in (1.0, 0.59, 0.4):
            worst, failed = 0.0, []
            for HT, H in BODIES:
                off, bad = measured(SIX, sd, (HT, 25, 0, H), pitch=pitch, yaw=37.0)
                worst, failed = max(worst, off), failed + [(HT,) + b for b in bad]
            check(not failed, "parallel view, pitch %3d sd %-4g, four bodies: within %.2f css %s" % (pitch, sd, worst, failed[:2]))
    worst, failed = measured(SIX, 0.4, (13, 25, 0, 92), pitch=60.0, yaw=200.0, scale=0.37)
    check(not failed, "a transform scaled by 0.37, pitch 60: within %.2f css %s" % (worst, failed[:2]))
    for text, sd, body, code, regions in (
            ("D holds the columns (W zoom < W + D)", 0.59, (13, 25, 20, 92), 0, SIX),
            ("D takes part of the shift", 0.4, (13, 25, 12, 92), 0, SIX),
            ("scale 1.5, sideways stretch 5/16", 0.59, (13, 25, 0, 92), 8, [r[:6] + (5,) + r[7:] for r in SIX]),
            ("eight regions, sd 0.2, largest body", 0.2, (31, 63, 0, 126), 0,
             [(10 + 24 * k, 20 + 6 * k, 4 + 24 * k, 60, 20, 30, 0, k % 4) for k in range(8)])):
        worst, failed = measured(regions, sd, body, code)
        check(not failed, "%s: %d regions within %.2f css %s" % (text, len(regions), worst, failed[:2]))
    # A quarter of the canvas' texels a pixel: the bilinear read, the one a group and a plain region share.
    picture_, box, size = picture(3), (-40.0, -20.0, 280.0, 300.0), (140, 150)
    moved = draw(stamp(picture_, S.marker(SIX, body=(31, 63, 0, 126))), 1.0, box, size)
    still = draw(stamp(picture_, S.marker([r[:7] for r in SIX])), 1.0, box, size)
    check(same(moved, still) and np.any(still), "sd 1 seen level: all modes with a large body draw the plain picture, byte equal (bilinear)")


def quad_of_modes(gpu, sh, check):
    print("\nthe drawn quad with the modes (D3D11 WARP)")
    solid_ps = S.V.compile_hlsl("float4 main() : SV_Target0 { return 1; }", target="ps_5_0")[0]
    bad = []
    for sd in (1.0, 0.59, 0.4):
        for HT, H in BODIES:
            for pitch in PITCHES:
                wants = np.array([placed(r, sd, (HT, 25, 0, H), pitch=pitch, side=standing(SIX)) for r in SIX])
                rim = column_scale(1 / sd)                       # 1 css of the layout
                rim = np.array((*(wants[:, :2].min(0) - rim), *(wants[:, 2:].max(0) + rim)))
                box, size = view(wants)
                got, solid = drawn_box(gpu.draw(sh.vs, solid_ps, stamp(picture(1), S.marker(SIX, body=(HT, 25, 0, H))), box=box,
                                                size=size, sd=sd, pitch=pitch), box)
                if not (solid and np.abs(got - rim).max() <= 1.0):
                    bad.append((sd, HT, pitch, list(np.round(rim, 2)), list(got)))
    check(not bad, "sd 1, 0.59, 0.4 x four bodies x pitch 0, 30, 60, 85 down and up: the quad is the box around the "
          "moved and scaled regions + 1 css %s" % bad[:3])


# ---- the head under a perspective camera ---------------------------------------------------------------------------------
# A vertical layout at sd 1: (X, Y, x, y, w, h, stretch, mode) of header, ultimate, bar, status effects
HERO = (13, 92)                                             # Infernus: HT, H
PARTS = {side: [(40, 74, 40, 0, 120, 52, 0, S.MODES["header"])] + [(X, Y, *source, 0, S.MODES[side]) for X, Y, source in
                (((53 if side == "left" else 129), 72, (26, 56, 18, 18)), ((53 if side == "left" else 129), 101, (4, 56, 18, 64)),
                 ((-12 if side == "left" else 148), 101, (130, 56, 64, 64)))] for side in ("left", "right")}


class Camera:
    """A perspective view (horizontal field 100 degrees, 1920 x 1080) of a panel parallel to its image: pitch (down
    positive), where = -1, 0, 1 (left, middle, right of the screen), height the same from the bottom to the top, the hero
    `metres` away; sd follows the distance as the game's does. look() narrows the picture to a box of canvas css."""
    FX, FY = 1 / np.tan(np.radians(50)), 1 / np.tan(np.radians(50)) * 1920 / 1080
    EYE, UP = np.array((0.0, 0.0, 2000.0)), np.array((0.0, 0.0, 1.0))             # above world z 0, see LIFT

    def __init__(s, pitch, where, metres, height=0.0):
        p = np.radians(pitch)
        s.F, s.R, s.U = np.array((np.cos(p), 0, -np.sin(p))), np.array((0.0, -1, 0)), np.array((np.sin(p), 0, np.cos(p)))
        s.pitch, k, distance = pitch, 0.7 * where, metres * 39.37
        m = 0.8 * height
        s.d = distance / np.sqrt(1 + (k / s.FX) ** 2 + (m / s.FY) ** 2)
        s.O = s.EYE + s.d * s.F + k * s.d / s.FX * s.R + m * s.d / s.FY * s.U
        s.sd = 0.2 + 0.8 * min(1.0, distance / 800)
        s.ppc = s.FX * 960 * s.sd / s.d                                             # screen px a canvas css px
        s.window = (0.0, 0.0, 1920.0, 1080.0)                                      # screen px in the picture

    def screen(s, point):
        rel = point - s.EYE
        w = rel @ s.F
        return np.array(((s.FX * (rel @ s.R) / w + 1) * 960, (1 - s.FY * (rel @ s.U) / w) * 540))

    def css(s, px):
        return (px - s.screen(s.O)) / s.ppc + MIDDLE

    def zoom(s, HT, H):
        """eye / (sd w) of the body's middle, from the projected world point."""
        depth = max((s.O - (HT + H / 2) * s.UP - s.EYE) @ s.F, s.d / S.NEAR_SCALE)
        return float(s.d / (depth * s.sd))

    def look(s, box):
        corner = s.screen(s.O) + (np.array(box[:2]) - MIDDLE) * s.ppc
        s.window = (*corner, box[2] * s.ppc, box[3] * s.ppc)

    def t0(s):
        return struct.pack("<12f", *(v for i in range(3) for v in (s.R[i], s.U[i], -s.F[i], s.O[i])))

    def cb1(s):
        left, top, width, height = s.window
        sx, sy, cx, cy = 1920 / width, 1080 / height, (left + width / 2) / 960 - 1, 1 - (top + height / 2) / 540
        columns = [(s.FX * s.R[k], s.FY * s.U[k], 0.5 * s.F[k], s.F[k]) for k in range(3)]
        rows = {"r%d" % k: ((x - cx * w) * sx, (y - cy * w) * sy, z, w) for k, (x, y, z, w) in enumerate(columns)}
        return vectors(29, **rows, r17=(0, 0, 0, 1), r24=(*-s.EYE, 0))


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lean_rule(way_x, way_y, shows, elevation):  # way * shows = a
    """The group's angle from screen down, radians (positive: the lower end goes right), from the screen direction of the
    world's down through the head, the share of a vertical line's length the camera sees and the camera's elevation
    (degrees from level, down is positive)."""
    most, angle = F["leanMost"], np.arctan2(F["leanShare"] * way_x * shows, np.maximum(
        way_y * shows + F["upright"] + F["uprightUp"] * np.sin(np.radians(elevation)), 0.02))
    knee, big = 0.75 * most, np.abs(angle)
    big = np.where(big > knee, knee + (most - knee) * np.tanh(np.maximum(big - knee, 0) / (most - knee)), big)
    influence = 1 - smooth(F["leanFull"], F["leanNone"], np.radians(np.abs(elevation)))
    influence = influence + (1 - influence) * smooth(F["keepFrom"], F["keepFull"], np.abs(way_x * shows))
    return np.sign(angle) * big * influence * smooth(-0.95, -0.35, way_y) * smooth(0.05, 0.35, shows)


def vertical(camera, HT):
    """(a, depth): the screen direction of the world's down through the head, of length 1 seen level, from two projected
    world points; the head's depth, no nearer than the shader's K_MAX."""
    head = camera.O - HT * camera.UP
    depth = (head - camera.EYE) @ camera.F
    if depth < camera.d / S.NEAR_SCALE:
        head = head + camera.UP * (camera.d / S.NEAR_SCALE - depth) / (camera.UP @ camera.F)
        depth = camera.d / S.NEAR_SCALE
    return (camera.screen(head - 0.01 * camera.UP) - camera.screen(head)) / 0.01 * depth / (camera.FX * 960), depth


def camera_lean(camera, HT):
    """lean_rule() for the head of a hero under a Camera."""
    a, _ = vertical(camera, HT)
    shows = float(np.linalg.norm(a))
    return float(lean_rule(a[0] / max(shows, 1e-9), a[1] / max(shows, 1e-9), shows, camera.pitch))


def frame(camera, HT, W, D, H):
    """What the rules give a view: q, the axis (down, across), the pivot, and for each side the group's shift."""
    zoom, lean = camera.zoom(HT, H), camera_lean(camera, HT)
    q = column_scale(zoom)
    down = np.array((np.sin(lean), np.cos(lean)))
    across = np.array((down[1], -down[0]))

    def seen_at(z):
        """(css, depth) of the hero's axis z units under the panel's centre, no nearer than eye / nearScale."""
        point = camera.O - z * camera.UP
        near = camera.d / S.NEAR_SCALE - (point - camera.EYE) @ camera.F
        if near > 0:
            point = point + camera.UP * near / (camera.UP @ camera.F)
        return camera.css(camera.screen(point)), (point - camera.EYE) @ camera.F
    hang = np.floor(F["hang"] * H + 0.5)
    raised = F["raise"] * H * float(smooth(0, 0.6, abs(np.sin(np.radians(camera.pitch)))))
    centre = snapped(seen_at(HT + hang - raised)[0])
    rise = max(zoom - S.MOST_SCALE, 0) * hang
    if camera.pitch < 0:                                                        # seen from below: by the head itself
        rise = (centre - snapped(seen_at(HT)[0])) @ down - q * hang
    centre = centre - down * rise
    (one, depth1), (two, depth2) = seen_at(HT + 0.8 * W), seen_at(HT + H - 8)
    one, two = one - centre, two - centre
    thick = W * camera.d / camera.sd / np.array((depth1, depth2))
    ends = np.array((-1, 1)) * (q * hang + 0.3 * thick)
    part = np.clip((ends - one @ down) / max((two - one) @ down, 1e-3), 0, 1)
    shift = []
    for side in (-1, 1):
        reach, last = side * (one @ across) + thick[0], side * (two @ across) + thick[1]
        room = np.clip(np.max(reach + (last - reach) * part), 0.8 * W * zoom, F["widest"] * W * zoom)
        shift.append(side * max(np.floor((room - q * (W + D)) * 64 + 0.5) / 64, 0))
    return dict(q=q, zoom=zoom, lean=lean, down=down, across=across, pivot=centre - down * (q * hang), shift=shift)


def quad(region, seen, HT, side):
    """(top left, axis across, axis down, width, height) of a region of a group whose column stands on that side (0, 1)."""
    X, Y, _, _, w, h, stretch, _ = region
    x, y = seen["q"] * (np.array((X, Y)) - (CW / 2, CH / 2 + HT)) + (seen["shift"][side], 0)
    return seen["pivot"] + seen["across"] * x + seen["down"] * y, seen["across"], seen["down"], seen["q"] * w * (1 + stretch / S.STRETCH_STEPS), seen["q"] * h


def banded(region):
    """This region's source alone: white, its upper eighth red, its lower eighth blue."""
    x, y, w, h = region[2:6]
    canvas = np.zeros((420, 400, 4), np.uint8)
    canvas[2 * y:2 * (y + h), 2 * x:2 * (x + w)] = 255
    canvas[2 * y:2 * y + h // 4, 2 * x:2 * (x + w)] = (255, 0, 0, 255)
    canvas[2 * (y + h) - h // 4:2 * (y + h), 2 * x:2 * (x + w)] = (0, 0, 255, 255)
    return canvas


def drawn_bands(draw, camera, region, blocks, want):
    """(centre of the red band, of the blue band, area), canvas css, of a region drawn alone."""
    corner, across, down, w, h = want
    corners = np.array([corner + across * w * i + down * h * j for i in (0, 1) for j in (0, 1)])
    low, high = np.floor(corners.min(0)) - 4, np.ceil(corners.max(0)) + 4
    box = (*low, *(high - low))
    step = min(8.0, 1400 / max(box[2:]))
    img = draw(stamp(banded(region), blocks), camera, box, (int(box[2] * step), int(box[3] * step)))
    px, py = box[2] / img.shape[1], box[3] / img.shape[0]
    on = img[..., 3] > 0.5

    def middle(mask):
        ys, xs = np.nonzero(mask)
        return np.array((box[0] + (xs.mean() + 0.5) * px, box[1] + (ys.mean() + 0.5) * py)) if len(xs) else np.full(2, np.nan)
    red = on & (img[..., 0] > 0.9) & (img[..., 2] < 0.1)
    blue = on & (img[..., 2] > 0.9) & (img[..., 0] < 0.1)
    return middle(red), middle(blue), float(on.sum()) * px * py


def camera_checks(draw, api, check, views=None):
    """draw(canvas, camera, box, size) = the picture of the css box. Under the camera, every part drawn by itself: where the
    rules put it, turned as they say, q times its size; and, read off the pictures alone, in the group's own frame q
    times the layout's distance from every other part. Seen level, the bar is a fixed share of the hero's height."""
    print("\na perspective camera, %s" % api)
    HT, H = HERO
    worst = dict.fromkeys(("part", "area", "drift", "lean", "below"), 0.0)
    cases, shares, scales, leans, ends = 0, {}, [], [], []

    def one(side, D, camera):
        nonlocal cases
        regions, body = PARTS[side], (HT, 25, D, H)
        blocks, seen, middles = S.marker(regions, body=body), frame(camera, *body), []
        cases += 1
        scales.append(seen["q"])
        leans.append(np.degrees(seen["lean"]))
        for k, region in enumerate(regions):
            want = corner, across, down, w, h = quad(region, seen, HT, int(side == "right"))
            red, blue, area = drawn_bands(draw, camera, region, blocks, want)
            middle, band = corner + across * w / 2, (region[5] // 4) / 2 / region[5]        # band: its share of the height
            worst["part"] = max(worst["part"], *np.abs(red - (middle + down * h * band / 2)), *np.abs(blue - (middle + down * h * (1 - band / 2))))
            worst["area"] = max(worst["area"], abs(area / (w * h) - 1))
            middles.append((red + blue) / 2)
            if k == 2:                                                 # the bar: its direction, length and lower end
                along = (blue - red) / np.linalg.norm(blue - red)
                length = np.linalg.norm(blue - red) / (1 - band)
                bottom = blue + along * length * band / 2
        if camera.pitch < 0:                                           # seen from below, by the camera alone: along the bar
            head = camera.css(camera.screen(camera.O - HT * camera.UP))
            under = regions[2][1] + regions[2][5] / 2 - (CH / 2 + HT)
            worst["below"] = max(worst["below"], abs(((middles[2] - head) @ along) / seen["q"] - under))
        worst["lean"] = max(worst["lean"], abs(float(np.degrees(np.arctan2(along[0], along[1]) - seen["lean"]))))
        turn = np.array(((along[1], -along[0]), along))                 # the picture's own axis, not the rules'
        layout = np.array([(r[0] + r[4] * (1 + r[6] / S.STRETCH_STEPS) / 2, r[1] + r[5] / 2) for r in regions])
        apart = (np.array(middles) - middles[2]) @ turn.T / seen["q"] - (layout - layout[2])
        worst["drift"] = max(worst["drift"], float(np.abs(apart).max()))
        return seen, camera, length, bottom

    for side, D in (("left", 0), ("right", 12)):
        for pitch in (0, 35, 60, -35):
            for where in (-1, 0, 1):
                for metres in (1.5, 4, 8, 12, 25):
                    seen, camera, length, bottom = one(side, D, Camera(pitch, where, metres))
                    if pitch == 0 and S.LEAST_SCALE < seen["zoom"] < S.MOST_SCALE:
                        head_y, ground_y = (camera.css(camera.screen(camera.O - z * camera.UP))[1] for z in (HT, HT + H))
                        shares.setdefault((side, where), []).append((metres, length / (ground_y - head_y)))
                        ends.append((bottom[1] - head_y) / (ground_y - head_y))
    rng = np.random.default_rng(11)
    for n in range(views or 0):
        camera = Camera(float(rng.uniform(-88, 88)) if n % 3 else float(rng.choice((-1, 1)) * rng.uniform(72, 88)),
                        float(rng.uniform(-1.3, 1.3)) if n % 3 else float(rng.uniform(-0.25, 0.25)), float(rng.uniform(3, 20)))
        one(("left", "right")[n % 2], 0, camera)
    text = "%d views (pitch 0, 35, 60 down, 35 up and %d random to 88; both sides; 1.5..25 m)" % (cases, views or 0)
    check(worst["part"] <= 0.6 and worst["area"] <= 0.02 and min(scales) < 1 and max(scales) == S.MOST_SCALE,
          "%s: every part within %.3f css of the rules, its area q x q its own to %.2f %%; q %.2f..%.2f, lean %.1f..%.1f"
          % (text, worst["part"], 100 * worst["area"], min(scales), max(scales), min(leans), max(leans)))
    check(worst["lean"] <= 0.5 and max(map(abs, leans)) > 30, "the bar's angle is the rule's to %.3f degrees" % worst["lean"])
    check(worst["drift"] <= 0.6, "one group: in its own frame every part keeps the layout's distance from the bar to %.3f css of the layout" % worst["drift"])
    check(worst["below"] <= 0.6, "seen from below the bar stays by the head: as far under his head line as in the layout to %.3f css of it" % worst["below"])
    spread = max(max(v for _, v in rows) / min(v for _, v in rows) - 1 for rows in shares.values())
    check(spread <= 0.01 and all([m for m, _ in rows] == [8, 12, 25] for rows in shares.values()) and len(shares) == 6,
          "seen level, bar length / projected body height at 8, 12, 25 m (nearer, q is at its most): %.3f, the same within %.2f %%"
          % (shares[("left", 0)][0][1], 100 * spread))
    check(max(ends) - min(ends) <= 0.01, "seen level, the bar's lower end stays at %.3f..%.3f of the way from the head to the ground, "
          "at every distance" % (min(ends), max(ends)))
    # level, sd 1 (25 m), in the screen's middle: the marker's own layout, as beta 7 draws it
    differ, seen_px = [], 0
    for where in (0,):
        camera = Camera(0, where, 25)
        box = (-40.0, -20.0, 280.0, 300.0)
        for side, D in (("left", 0), ("right", 12)):
            regions = PARTS[side]
            hung = draw(stamp(picture(3), S.marker(regions, body=(HT, 25, D, H))), camera, box, (140, 150))   # bilinear
            flat = draw(stamp(picture(3), S.marker([r[:7] for r in regions])), camera, box, (140, 150))
            seen_px += int((flat[..., 3] > 0).sum())
            differ += [] if same(hung, flat) else [(where, side)]
    check(not differ and seen_px > 1000, "level, centred and sd 1 under the camera: the plain picture, byte equal (bilinear) %s" % differ)


def clear_space(camera, bar, HT, W, H):
    """css between a bar (corner, axes, width, height) and the hero's outline, a capsule; negative: he reaches into it."""
    corner, across, down, w, h = bar
    space = 1e9
    for z in np.linspace(HT + W, HT + H - W, 60):
        point = camera.O - z * camera.UP
        depth = (point - camera.EYE) @ camera.F
        if depth < camera.d / 2:
            continue
        rel = camera.css(camera.screen(point)) - corner
        u, v = float(np.clip(rel @ across, 0, w)), float(np.clip(rel @ down, 0, h))
        space = min(space, float(np.linalg.norm(rel - across * u - down * v)) - W * camera.d / (camera.sd * depth))
    return space


def hero_bodies():
    """(name, HT, W, H) of every hero the script knows (HERO_BODIES of the renderer)."""
    with open(os.path.join(S.PROJECT, "panorama", "scripts", "hp_colors_v3_renderer.js"), encoding="utf-8") as f:
        text = f.read()
    head = int(re.search(r"\bV_HEAD = (\d+)", text).group(1))
    listed = "".join(re.findall(r'"([^"]*)"', re.search(r"var HERO_BODIES = ([^;]*);", text).group(1)))
    return [(name, head, int(w), int(h)) for name, w, h in (entry.split(":") for entry in listed.split())]


def vertical_layout(rng, HT, W, D):
    """A vertical layout for this body: the bar where the script has it (14 x 56, 6 css outside the hero's half width and
    the clearance, from 13 css over the head), a header and two parts of the column anywhere around."""
    side = ("left", "right")[int(rng.integers(2))]
    x, y = int(CW) // 2, int(CH) // 2 + HT
    bar = (x - W - D - 20 if side == "left" else x + W + D + 6, y - 13, 4, 56, 14, 56, 0, S.MODES[side])
    others = []
    for mode, source in ((S.MODES["header"], (30, 0)), (S.MODES[side], (30, 60)), (S.MODES[side], (100, 60))):
        w, h = int(rng.integers(8, 31)) * 2, int(rng.integers(8, 29)) * 2         # its own source, so it is drawn alone
        others.append((x + int(rng.integers(-80, 50)), y + int(rng.integers(-70, 50)), *source, w, h, 0, mode))
    return side, [bar] + others


def measured_group(draw, camera, regions, blocks):
    """[(middle of a red band, of a blue band as far from the other end, area)] in canvas css of every region, drawn alone. The box to draw is
    found from a coarse picture of all of them, never from the rules."""
    middle = camera.css(camera.screen(camera.O))
    wide = (*(np.floor(middle) - 800), 1600.0, 1600.0)
    white = np.zeros((420, 400, 4), np.uint8)
    for r in regions:
        x, y, w, h = r[2:6]
        white[2 * y:2 * (y + h), 2 * x:2 * (x + w)] = 255
    ys, xs = np.nonzero(draw(stamp(white, blocks), camera, wide, (400, 400))[..., 3] > 0.5)
    if not len(xs):
        return None
    low = np.array((wide[0] + xs.min() * 4.0, wide[1] + ys.min() * 4.0)) - 8
    high = np.array((wide[0] + (xs.max() + 1) * 4.0, wide[1] + (ys.max() + 1) * 4.0)) + 8
    box = (*low, *(high - low))
    step = min(6.0, 800 / max(box[2:]))
    size = (int(box[2] * step), int(box[3] * step))
    px, py = box[2] / size[0], box[3] / size[1]

    def centre(weight):                                   # weighted: a band's filtered edge counts for what it shows
        ys, xs = np.nonzero(weight > 0.01)
        if not len(xs):
            return np.full(2, np.nan)
        k = weight[ys, xs]
        return np.array((box[0] + ((xs * k).sum() / k.sum() + 0.5) * px, box[1] + ((ys * k).sum() / k.sum() + 0.5) * py))
    out = []
    for r in regions:
        x, y, w, h = r[2:6]
        own = np.zeros((420, 400, 4), np.uint8)
        own[2 * y:2 * (y + h), 2 * x:2 * (x + w)] = 255
        # the bands lie inside the region: the ragged rows of a turned edge then cancel between a band's two sides
        own[2 * y + h // 4:2 * y + h // 2, 2 * x:2 * (x + w)] = (255, 0, 0, 255)
        own[2 * (y + h) - h // 2:2 * (y + h) - h // 4, 2 * x:2 * (x + w)] = (0, 0, 255, 255)
        img = draw(stamp(own, blocks), camera, box, size)
        on = img[..., 3] > 0.5
        out.append((centre(np.where(on, img[..., 0] - img[..., 1], 0)),          # red, and blue, against the white
                    centre(np.where(on, img[..., 2] - img[..., 1], 0)), float(on.sum()) * px * py))
    return out


def hero_checks(draw, check, views=240):
    """The rules of a vertical group on the drawn pictures alone, with no numpy copy of the shader's rule: one point, one
    scale and one turn carry all parts from their layout places; seen level or from below the layout's head point is at
    the hero's head along the group's axis; the bar stays beside the hero and does not cross him."""
    print("\nthe vertical group, read off the pictures (seed 27)")
    rng = np.random.default_rng(27)
    bodies = hero_bodies()
    worst = dict.fromkeys(("place", "turn", "area", "head"), (0.0, None))
    low_views, cross, far, leans, missing = 0, [], [], [], []

    def note(key, value, case):
        if not value <= worst[key][0]:
            worst[key] = (value, case)
    for n in range(views):
        name, HT, W, H = bodies[n % len(bodies)]
        D = int(rng.choice((0, 0, rng.integers(1, 21))))
        beside = n % 2 == 0                          # the views the bar must stay clear of him in, or any view at all
        pitch = float(rng.uniform(-50, 50) if beside else rng.uniform(-88, 88))
        pitch = 0.0 if n % 8 == 0 else pitch
        where = float(rng.uniform(-1.14, 1.14) if beside else rng.uniform(-1.4, 1.4))
        height = float(rng.uniform(-0.3, 0.3) if beside else rng.uniform(-1, 1))
        metres = float(rng.uniform(3, 12) if beside else rng.uniform(1.5, 25))
        camera = Camera(pitch, where, metres, height)
        side, regions = vertical_layout(rng, HT, W, D)
        case = "view %d, %s, D %d, %s, pitch %.1f where %.2f height %.2f %.1f m" % (n, name, D, side, pitch, where, height, metres)
        got = measured_group(draw, camera, regions, S.marker(regions, body=(HT, W, D, H)))
        if got is None or not all(np.isfinite((*r, *b)).all() for r, b, _ in got):
            missing.append(case)
            continue
        layout = np.array([(r[0] + r[4] / 2, r[1] + r[5] / 2) for r in regions]) - (CW / 2, CH / 2 + HT)
        centres = np.array([(r + b) / 2 for r, b, _ in got])
        a, c = layout - layout.mean(0), centres - centres.mean(0)
        cos, sin = float((a * c).sum()), float((a[:, 1] * c[:, 0] - a[:, 0] * c[:, 1]).sum())
        q, turn = np.hypot(cos, sin) / (a * a).sum(), np.arctan2(sin, cos)
        down = np.array((np.sin(turn), np.cos(turn)))
        across = np.array((down[1], -down[0]))
        carry = lambda v: q * (v[0] * across + v[1] * down)
        point = centres.mean(0) - carry(layout.mean(0))               # where the layout's head point is drawn
        for region, place, middle, (red, blue, area) in zip(regions, layout, centres, got):
            w, h = region[4:6]
            note("place", float(np.linalg.norm(middle - point - carry(place))), case)
            note("turn", float(np.linalg.norm(blue - red - down * q * (h - (h // 4 + h // 2) / 2))), case)    # between the bands
            note("area", abs(area / (q * q * w * h) - 1), case)
        # the hero: his head, no nearer than eye / nearScale along the world's up, and his feet
        head = camera.O - HT * camera.UP
        near = camera.d / S.NEAR_SCALE - (head - camera.EYE) @ camera.F
        if near > 0:
            head = head + camera.UP * near / (camera.UP @ camera.F)
        head = camera.css(camera.screen(head))
        if pitch <= 0:
            low_views += 1
            note("head", abs(float((point - head) @ down)), case)
        zoom = camera.zoom(HT, H)
        bar = (point + carry(layout[0] - np.array(regions[0][4:6]) / 2), across, down, q * regions[0][4], q * regions[0][5])
        space = clear_space(camera, bar, HT, W, H)
        if beside and space < 1e9:
            cross.append((-space, case))
            far.append((space / (W * zoom), case))
            feet = camera.O - (HT + H) * camera.UP
            if abs(pitch) <= 45 and near <= 0 and (feet - camera.EYE) @ camera.F > camera.d / S.NEAR_SCALE:
                axis = camera.css(camera.screen(feet)) - head                      # his own axis on the screen
                angle = np.arctan2(axis[0], axis[1])
                if abs(np.degrees(angle)) > 15:
                    leans.append((float(turn / angle), case))
    check(not missing, "%d views of every hero's body (%d), random vertical layouts: every part is drawn %s" % (views, len(bodies), missing[:1]))
    check(worst["place"][0] <= 0.5, "one group: every part at one point + one q x one turn of its layout place, to %.3f css (%s)" % worst["place"])
    check(worst["turn"][0] <= 0.6, "every part turned by that angle and q times as long, to %.3f css (%s)" % worst["turn"])
    check(worst["area"][0] <= 0.03, "every part q x q its own area, to %.4f (%s)" % worst["area"])
    check(worst["head"][0] <= 0.5, "seen level or from below (%d views) the layout's head point is drawn at the hero's head "
          "along the group's axis, to %.3f css (%s)" % (low_views, *worst["head"]))
    crossed, deepest = sum(v > 1.0 for v, _ in cross), max(cross, default=(0.0, None))
    check(len(cross) > 100 and crossed <= 0.02 * len(cross) and deepest[0] <= 6, "pitch to 50 down and up, 3..12 m: the bar "
          "crosses the hero by more than 1 css in %d of %d views, deepest %.1f css (%s)" % (crossed, len(cross), *deepest))
    distant = max(far, default=(0.0, None))
    check(distant[0] <= 2.5, "and stays by him: at most %.2f of his half widths off (%s)" % distant)
    low, high = min(leans, default=(0.0, None)), max(leans, default=(0.0, None))
    check(len(leans) > 10 and low[0] >= 0.3 and high[0] <= 1.0, "where his axis leans over 15 degrees on the screen, the group "
          "turns the same way, %.2f..%.2f of it, in %d views (lowest %s)" % (low[0], high[0], len(leans), low[1]))


def capsule_checks(check):
    """The rules' bar (14.4 css drawn, gap 6) against the hero as a capsule 2 W wide from head to feet: pitch to 50 down
    and up, hero to 0.8 of the half width, 3 to 12 m."""
    print("\nthe column beside a leaning hero")
    (HT, H), W, D = HERO, 25, 0
    views, crossed, deepest = 0, 0, 0.0
    for side, mode in (("left", S.MODES["left"]), ("right", S.MODES["right"])):
        bar = (55 if side == "left" else 131, 105, 4, 56, 14, 56, 0, mode)
        for pitch in range(-50, 51, 10):
            for x in (-0.8, -0.6, -0.4, -0.2, 0.0, 0.2, 0.4, 0.6, 0.8):
                for metres in (3, 5, 8, 12):
                    camera = Camera(pitch, (x if side == "left" else -x) / 0.7, metres)
                    seen = frame(camera, HT, W, D, H)
                    views += 1
                    worst = -clear_space(camera, quad(bar, seen, HT, int(side == "right")), HT, W, H)
                    crossed += worst > 1.0
                    deepest = max(deepest, worst, 0.0)
    check(crossed <= 0.02 * views and deepest <= 6, "the bar crosses the hero by more than 1 css in %d of %d views "
          "(%.1f %%), deepest %.1f css" % (crossed, views, 100 * crossed / views, deepest))
    # steeper: beside him, neither standing far off nor much behind him (straight from above he can still touch it)
    gaps = []
    for pitch in [p for p in range(-80, 81, 5) if abs(p) > 50]:
        for x in (-0.8, -0.6, -0.4, -0.2, 0.0, 0.2, 0.4, 0.6, 0.8):
            for metres in (3, 5, 8, 12):
                camera = Camera(pitch, x / 0.7, metres)
                seen = frame(camera, HT, W, D, H)
                space = clear_space(camera, quad(bar, seen, HT, 1), HT, W, H)
                if space < 1e9:                             # else he stands over the camera, no part of the outline is seen
                    gaps.append(space / (W * seen["zoom"]))
    gaps = np.array(gaps)
    check(np.mean(gaps > 1.0) <= 0.03 and np.mean(gaps < -0.25) <= 0.08, "steeper than 50: the space between bar and hero, in half "
          "widths of his: median %.2f, over 1 in %.1f %%, he covers over a quarter in %.1f %% of %d views"
          % (np.median(gaps), 100 * np.mean(gaps > 1.0), 100 * np.mean(gaps < -0.25), len(gaps)))


def lean_steps(check):
    """No jump of the lean, over everything a hero can be seen at: it depends on where the head is on the screen and on the
    pitch only (lean_rule and Camera: the drawn bar follows it, camera_checks)."""
    print("\nthe lean, over pitch and screen position")
    pitch = np.radians(np.arange(-89, 90, 1.0))[:, None, None]
    across = np.arange(0, 1.001, 0.02)[None, :, None] / Camera.FX        # 2 % of the half width
    up = np.arange(-1, 1.001, 0.02)[None, None, :] / Camera.FY           # 2 % of the half height
    x = -across * np.sin(pitch) * np.ones_like(up)
    y = (np.cos(pitch) + up * np.sin(pitch)) * np.ones_like(across)
    shows = np.hypot(x, y)
    elevation = np.degrees(pitch)
    lean = np.degrees(lean_rule(x / np.maximum(shows, 1e-9), y / np.maximum(shows, 1e-9), shows, elevation))
    steps = [float(np.abs(np.diff(lean, axis=axis)).max()) for axis in (0, 1, 2)]
    check(max(steps) <= 12, "largest step of the lean between neighbours: %.1f degrees for 1 degree of pitch, %.1f for 2 %% "
          "across, %.1f for 2 %% up (%d views, both halves mirrored)" % (*steps, lean.size))
    return lean


# ---- against the shipped version 5 ---------------------------------------------------------------------------------------
# A copy of vendor/canvas-shader as beta 6 shipped it (marker version 5), and its canvas_window.hlsl. Not in the
# repository: set HPV3_SHADER_V5 to compare.
V5 = os.environ.get("HPV3_SHADER_V5") or os.path.join(VK.ROOT, ".tmp", "vertical_lab", "shader", "v5")


V5_LEFT = 20.0                                               # where version 5 reads its marker


def marker5(regions, code=0):
    """The version 5 marker: no body blocks, 9 blocks a region."""
    blocks = []
    for X, Y, x, y, w, h, stretch in regions:
        bits = (X + S.ORIGIN) | (Y + S.ORIGIN) << 11 | stretch << 22
        bits |= (x // 2 | y // 2 << 7 | w // 2 << 14 | h // 2 << 21) << 26
        blocks += [bits >> 6 * k & 63 for k in range(9)]
    head = (len(regions) - 1) | code << 3 | 5 << 9
    symbols, check = [head & 63, head >> 6] + blocks, 0
    for v in symbols:
        check = (check * 5 + v + 1) & 4095
    level = lambda v: (v & 3, v >> 2 & 3, v >> 4 & 3)
    return [(3, 3, 3), (2, 2, 2), (1, 1, 1)] + [level(v) for v in symbols[:2] + [check & 63, check >> 6] + blocks]


def any_body(seed):
    ht, w, d, h = (int(v) for v in np.random.default_rng(seed).integers(0, 64, 4))
    return ht - S.HEIGHT_BIAS, w, d, h * S.BODY_STEP


def v5_checks(gpu, sh, check):
    print("\nagainst the shipped version 5 (D3D11 WARP)")
    if not os.path.isdir(V5):
        print("  skipped: no version 5 copy at %s" % V5)
        return
    old = {}
    for stage in ("vs", "ps"):
        with open(os.path.join(V5, "shaders", "vfx", "%s_pc_50_%s.vcs" % (S.NAME, stage)), "rb") as f:
            vcs = S.Vcs(f.read(), S.V.load_dictionary()[0])
        (entry, ids), = S.plan(vcs, stage)[0].items()
        old[stage] = vcs.blobs(entry)
    drawn, cases, differ, stock = 0, 0, [], []
    for seed in range(120):
        regions, code, box, size = random_case(seed)
        canvas = picture(seed)
        for sd in (1.0, 0.59, 0.4):
            j = cases % len(sh.ps_all)
            kw = dict(box=box, size=size, sd=sd, tex=sh.tex[j], pitch=PITCHES[seed % len(PITCHES)], yaw=13.0 * seed)
            new = gpu.draw(sh.vs, sh.new_ps_all[j], stamp(canvas, S.marker(regions, code, body=any_body(seed))), **kw)
            was = gpu.draw(old["vs"][0], old["ps"][j], stamp(canvas, marker5(regions, code), left=V5_LEFT), **kw)
            cases, drawn = cases + 1, drawn + int((new[..., 3] > 0).sum())
            if not same(new, was):
                differ.append((seed, sd))
            if not same(gpu.draw(sh.vs, sh.new_ps_all[j], stamp(canvas, marker5(regions, code), left=V5_LEFT), **kw),
                        gpu.draw(sh.vs0, sh.ps_all[j], stamp(canvas, marker5(regions, code), left=V5_LEFT), **kw)):
                stock.append((seed, sd))
    check(not differ and drawn > 100000, "plain mode: %d pictures (120 layouts of 1..8 regions x sd 1, 0.59, 0.4, any body "
          "and view) "
          "byte equal to version 5's, %d pixels drawn %s" % (cases, drawn, differ[:5]))
    check(not stock, "a version 5 marker under this shader: the stock picture, byte equal, %d cases %s" % (cases, stock[:5]))


def content():
    """HP-like content, 200 x 100 css at 32 px a css: numbers, a name, a segmented bar, outlines, rings."""
    m = 32
    img = Image.new("RGBA", (200 * m, 100 * m), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    px = lambda *v: [round(x * m) for x in v]
    font = lambda css: ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", round(css * m))
    text = lambda x, y, t, size, fill: d.text(px(x, y), t, font=font(size), fill=fill, stroke_width=round(.7 * m),
                                              stroke_fill=(10, 10, 10, 255))
    text(34.3, 8.2, "Lady Geist  Lv 27", 11, (255, 255, 255, 255))
    text(52.6, 22.7, "1874 / 2450", 14, (255, 240, 200, 255))
    text(40.1, 62.4, "+128  0:42  3.5s", 9, (140, 230, 255, 255))
    d.rectangle(px(26.4, 42.3, 174.2, 56.6), fill=(12, 12, 12, 255))
    d.rectangle(px(27.4, 43.3, 137.7, 55.6), fill=(220, 60, 50, 255))
    d.rectangle(px(137.7, 43.3, 173.2, 55.6), fill=(70, 30, 30, 255))
    for k in range(1, 12):
        x = 27.4 + 12.15 * k
        d.rectangle(px(x, 43.3, x + .9, 55.6), fill=(12, 12, 12, 255))
    for k in range(4):
        x = 34.2 + 17.3 * k
        d.ellipse(px(x, 76.3, x + 12.6, 88.9), outline=(240, 240, 240, 255), width=round(1.1 * m), fill=(60, 110, 200, 255))
    d.line(px(120.0, 92.0, 172.0, 74.0), fill=(255, 210, 60, 255), width=round(1.3 * m))
    return img


def content_canvas(width=400):
    """The canvas with content(), premultiplied, at width / 200 texels a css."""
    a = np.asarray(content(), np.float64) / 255
    a[..., :3] *= a[..., 3:]
    f = 32 * 200 // width
    h, w = a.shape[0] // f, a.shape[1] // f
    small = a[:h * f, :w * f].reshape(h, f, w, f, 4).mean(axis=(1, 3))
    out = np.zeros((width * 210 // 200, width, 4), np.uint8)
    out[:h, :w] = np.round(np.clip(small, 0, 1) * 255)
    return out


def contrast(img, ref):
    """Root mean square of img's luminance gradient where ref has an edge, over ref's."""
    lum = lambda x: x[..., :3] @ np.array([.299, .587, .114]) + (1 - x[..., 3]) * .35
    grad = lambda x: np.hypot(np.diff(x, axis=1)[:-1], np.diff(x, axis=0)[:, :-1])
    a, b = grad(lum(img)), grad(lum(ref))
    edge = b > .05
    return float(np.sqrt((a[edge] ** 2).mean() / (b[edge] ** 2).mean()))


def noise_canvas(seed):
    """A premultiplied canvas of random texels: no colour above its opacity, an edge at every texel."""
    rng = np.random.default_rng(seed)
    a = rng.integers(0, 256, (420, 400, 1))
    return np.concatenate([(rng.random((420, 400, 3)) * (a + 1)).astype(np.uint8), a.astype(np.uint8)], axis=2)


# screen px a css: the least edge contrast of an enlarged (plain, group's) region over stock's on noise_canvas(), which the
# cubic with a = -0.5 and with a = -1 reach (about 5 % above)
SHARPEST = {2.4: (1.30, 1.43), 4.0: (1.48, 1.62), 5.4: (1.26, 1.355), 7.8: (1.22, 1.30)}


def random_filter_checks(gpu, sh, check):
    rng = np.random.default_rng(31)
    worst, drawn = (0.0, None), 0
    for seed in range(60):                                    # premultiplied in: never brighter than opaque out
        regions, code, box, size = random_case(seed)
        if seed % 2:
            regions = [(*r, S.MODES["header"]) for r in regions]
        img = gpu.draw(sh.vs, sh.ps, stamp(noise_canvas(seed), S.marker(regions, code)), box=box, size=size)
        excess = float((img[..., :3] - img[..., 3:] ** 2).max())           # the stock code multiplies the colour by alpha
        drawn += int((img[..., 3] > 0).sum())
        if excess > worst[0]:
            worst = (excess, "seed %d" % seed)
    check(worst[0] < 2e-3 and drawn > 100000, "60 random markers, plain and group, over random premultiplied canvases: no "
          "pixel's colour above its opacity (%.5f %s)" % worst)
    low = {d: [9.0, 9.0] for d in SHARPEST}
    over = 0.0
    for seed in range(3):
        canvas = noise_canvas(100 + seed)
        x, y = 2 * int(rng.integers(0, 50)), 2 * int(rng.integers(0, 70))
        region = (x, y, x, y, 100, 60, 0)                                          # at its source: stock shows it there
        for density, floor in SHARPEST.items():
            size = (round(100 * density), round(60 * density))
            kw = dict(box=(float(x), float(y), 100.0, 60.0), size=size)
            stock_img = gpu.draw(sh.vs0, sh.ps0, canvas, **kw)
            for group, regions in enumerate(([region], [(*region, S.MODES["header"])])):
                img = gpu.draw(sh.vs, sh.ps, stamp(canvas, S.marker(regions)), **kw)
                low[density][group] = min(low[density][group], contrast(img, stock_img))
            # no pixel more (or less) opaque than the four texels around it
            u = x * 2 + (np.arange(size[0]) + .5) / size[0] * 200 - .5
            v = y * 2 + (np.arange(size[1]) + .5) / size[1] * 120 - .5
            i, j = np.floor(u).astype(int), np.floor(v).astype(int)
            alpha = canvas[..., 3] / 255
            four = np.stack([alpha[np.clip(j + b, 0, 419)][:, np.clip(i + a, 0, 399)] for a in (0, 1) for b in (0, 1)])
            over = max(over, float(np.maximum(img[..., 3] - four.max(0), four.min(0) - img[..., 3])[2:-2, 2:-2].max()))
    check(over < 2e-3, "a group's enlarged noise: no pixel's opacity outside its 2 x 2 texels' (%.5f)" % over)
    short = [(d, g, round(low[d][g], 3)) for d, floor in SHARPEST.items() for g in (0, 1) if low[d][g] < floor[g]]
    check(not short, "enlarged noise keeps its edge contrast, plain / group over stock: %s %s"
          % (", ".join("%g px/css %.2f / %.2f" % (d, *v) for d, v in low.items()), short))


def sharpness_checks(gpu, sh, check):
    print("\nmagnified, a region at s = 1 against stock (D3D11 WARP)")
    canvas = content_canvas()
    marked = stamp(canvas, S.marker([(0, 0, 0, 0, 200, 100, 0)]))
    gains, over = [], 0.0
    for density in (1.0, 1.5, 2.4, 4.0, 8.0):                      # screen pixels a css
        size = (round(200 * density), round(100 * density))
        kw = dict(box=(0.0, 0.0, 200.0, 100.0), size=size)
        stock_img, ours = gpu.draw(sh.vs0, sh.ps0, canvas, **kw), gpu.draw(sh.vs, sh.ps, marked, **kw)
        gains.append((density, contrast(ours, stock_img) - 1))
        # no drawn pixel leaves the range of the four texels around it
        u = (np.arange(size[0]) + .5) / size[0] * 400 - .5
        v = (np.arange(size[1]) + .5) / size[1] * 200 - .5
        x, y = np.floor(u).astype(int), np.floor(v).astype(int)
        c = canvas.astype(np.float64) / 255
        four = np.stack([c[np.clip(y + j, 0, 419)][:, np.clip(x + i, 0, 399)] for j in (0, 1) for i in (0, 1)])
        lo, hi = four.min(axis=0), four.max(axis=0)
        lo[..., :3] *= lo[..., 3:]
        hi[..., :3] *= hi[..., 3:]
        over = max(over, float(np.maximum(ours - hi, lo - ours)[1:-1, 1:-1].max()))
    text = ", ".join("%g px/css %+.1f %%" % (d, 100 * g) for d, g in gains)
    check(all(g >= -0.01 for _, g in gains), "edge contrast over stock: %s" % text)
    check(over < 2e-3, "no pixel leaves the range of its 2 x 2 texels (worst %.5f)" % over)
    # A group at sd 1 seen level with no body lies where its plain regions would; only the cubic differs.
    group = [(0, 0, 0, 0, 200, 100, 0, S.MODES["header"])]
    gains, worst = [], 0.0
    for density in (2.4, 4.0, 5.4, 7.8):                           # 5.4 and 7.8: a vertical bar at 8 m and 4 m, 2160p
        size = (round(200 * density), round(100 * density))
        box = (0.0, 0.0, 200.0, 100.0)
        kw = dict(box=box, size=size)
        plain = gpu.draw(sh.vs, sh.ps, marked, **kw)
        ours = gpu.draw(sh.vs, sh.ps, stamp(canvas, S.marker(group)), **kw)
        stock_img = gpu.draw(sh.vs0, sh.ps0, canvas, **kw)
        gains.append((density, contrast(ours, stock_img) / contrast(plain, stock_img) - 1))
        want, solid = reference(stamp(canvas, S.marker(group)), group, 0, box, size)
        worst = max(worst, float(np.abs(ours - want).max(axis=2)[solid].max()))
    text = ", ".join("%g px/css %+.1f %%" % (d, 100 * g) for d, g in gains)
    check(all(g > 0.01 for _, g in gains), "a group's edge contrast over a plain region's: %s" % text)
    check(worst < TOLERANCE + 7.8 / 2 / 256, "a group's picture against the rules (max error %.5f)" % worst)
    random_filter_checks(gpu, sh, check)

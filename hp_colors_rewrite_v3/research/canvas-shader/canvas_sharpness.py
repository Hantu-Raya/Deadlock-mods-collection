"""Edge contrast of a scaled window (s > 1) against the s = 1 picture, bilinear against sharper reconstructions, on
D3D11 WARP. Run with: python canvas_sharpness.py [--all]   (--all adds the rejected candidate and the ungated filter)

The content is HP-like (numbers, a name, a segmented bar, outlines, rings), rasterised with coverage anti-aliasing as
the layout would be: at 2 canvas texels per css for s = 1, and laid out at 1 / s (2 / s texels per stock css) for s.
"""
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from canvas_shader import (ADD, DIV, ENDIF, IF, MAD, NZ, ROUND_NI, SAMPLE, _TEX2D, build, dst, imm, marker_colors3, neg,
                           one, op, patch_ps, res, src, stock, texture_register)
from canvas_checks import Gpu, render

SATURATE = 0x2000
MASTER = 32                                   # master raster: pixels per stock css
FONT = "C:/Windows/Fonts/arialbd.ttf"
SCALES = (2, 13, 24)                          # n for s = 1.125, 1.8125, 2.5
DENSITIES = (1.0, 1.5, 2.4)                   # screen pixels per css


def master():
    """RGBA, 200 x 100 css at MASTER px / css."""
    img = Image.new("RGBA", (200 * MASTER, 100 * MASTER), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    px = lambda *v: [round(x * MASTER) for x in v]
    font = lambda css: ImageFont.truetype(FONT, round(css * MASTER))
    text = lambda x, y, t, size, fill: d.text(px(x, y), t, font=font(size), fill=fill, stroke_width=round(.7 * MASTER),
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
        d.ellipse(px(x, 76.3, x + 12.6, 88.9), outline=(240, 240, 240, 255), width=round(1.1 * MASTER),
                  fill=(60, 110, 200, 255))
    d.line(px(120.0, 92.0, 172.0, 74.0), fill=(255, 210, 60, 255), width=round(1.3 * MASTER))
    return np.asarray(img, np.float32) / 255


def canvas_for(m, n, premultiplied_canvas=False):
    """The 400 x 420 canvas with the content laid out at 1 / s: one texel covers 16 + n master pixels."""
    f = MASTER // 2 * (16 + n) // 16                       # master px a texel: (s / 2) css
    pm = m.copy()
    pm[..., :3] *= pm[..., 3:]
    h, w = pm.shape[0] // f, pm.shape[1] // f
    pad = np.zeros(((h + 1) * f, (w + 1) * f, 4), np.float32)
    pad[:pm.shape[0], :pm.shape[1]] = pm[:(h + 1) * f, :(w + 1) * f]
    small = pad.reshape(h + 1, f, w + 1, f, 4).mean(axis=(1, 3))
    if not premultiplied_canvas:
        small[..., :3] /= np.maximum(small[..., 3:], 1e-6)
    out = np.zeros((420, 400, 4), np.uint8)
    small = small[:420, :400]
    out[:small.shape[0], :small.shape[1]] = np.round(np.clip(small, 0, 1) * 255)
    if n:
        for i, rgb in enumerate(marker_colors3(n, 0, 0)):
            out[416:420, 178 + 4 * i:182 + 4 * i] = (*rgb, 255)
    return out


def sharp_bilinear(t, tex, uv):
    """The rejected cheaper candidate, as a sampler hook: one bilinear read at a uv whose texel fraction is steepened s times."""
    num, out, a = t - 1, t + 1, t + 2
    p = op(IF, one(t, "x"), flags=NZ)
    p += op(MAD, dst(a, "xy"), uv, src(t, "yzyy"), imm(-.5, -.5, 0.0, 0.0))
    p += op(ROUND_NI, dst(a, "zw"), src(a, "xxxy"))
    p += op(ADD, dst(a, "xy"), src(a, "xyxx"), neg(src(a, "zwzz")))
    p += op(MAD, dst(out, "x"), one(num, "x"), imm(1 / 16), imm(1.0))        # s
    p += op(ADD, dst(a, "xy"), src(a, "xyxx"), imm(-.5, -.5, 0.0, 0.0))
    p += op(MAD, dst(a, "xy"), src(a, "xyxx"), src(out, "xxxx"), imm(.5, .5, 0.0, 0.0), flags=SATURATE)
    p += op(ADD, dst(a, "xy"), src(a, "xyxx"), src(a, "zwzz"))
    p += op(ADD, dst(a, "xy"), src(a, "xyxx"), imm(.5, .5, 0.0, 0.0))
    p += op(DIV, dst(a, "xy"), src(a, "xyxx"), src(t, "yzyy"))
    p += op(SAMPLE, dst(out, "xyzw"), src(a, "xyxx"), res(tex), [0x00106000, 0], ext=_TEX2D)
    return p + op(ENDIF), out


def luminance(img):
    """Premultiplied target pixels over a mid-dark background."""
    return img[..., :3] @ np.array([.299, .587, .114], np.float32) + (1 - img[..., 3]) * .35


def contrast(img, ref):
    """(edge contrast against ref, rms error): root mean square of the gradient where ref has an edge."""
    a, b = luminance(img), luminance(ref)
    grad = lambda x: np.hypot(np.diff(x, axis=1)[:-1], np.diff(x, axis=0)[:, :-1])
    gb = grad(b)
    edge = gb > .05
    for axis in (0, 1):
        for step in (1, -1):
            edge |= np.roll(gb > .05, step, axis)
    ga = grad(a)
    return float(np.sqrt((ga[edge] ** 2).mean() / (gb[edge] ** 2).mean())), float(np.sqrt(((a - b) ** 2).mean()))


def overshoot(img, canvas, n, view=1.0):
    """How far any drawn pixel leaves the range of the four texels around it, premultiplied."""
    H, W = canvas.shape[:2]
    h, w = img.shape[:2]
    s = 1 + n / 16
    u = (1 / W + (((np.arange(w) + .5) / w * 2 - 1) * view + 1) / 2 * (1 - 2 / W)) / s
    v = (1 / H + (((np.arange(h) + .5) / h * 2 - 1) * view + 1) / 2 * (1 - 2 / H)) / s
    x, y = np.floor(u * W - .5).astype(int), np.floor(v * H - .5).astype(int)
    c = canvas.astype(np.float32) / 255
    near = np.stack([c[(y + dy) % H][:, (x + dx) % W] for dy in (0, 1) for dx in (0, 1)])
    lo, hi = near.min(axis=0), near.max(axis=0)
    lo[..., :3] *= lo[..., 3:]
    hi[..., :3] *= hi[..., 3:]
    inside = np.ix_(v < 1 - 1 / H, u < 1 - 1 / W)
    over = np.maximum(img - hi, lo - img)[inside]
    return max(0.0, float(over.max()))


def measure(gpu=None, rep=None, everything=False, premultiplied_canvas=False):
    """[(d, n, texels per pixel, {variant: (contrast, rmse, overshoot)})]"""
    gpu = gpu or Gpu()
    if rep is None:
        rep = {}
        build(files=stock(), report=rep)
    sv, sp = rep["vs"]["patched"][0], rep["ps"]["patched"][0]
    vs0, ps0, vsw = sv[2][0], sp[2][0], sv[3][0]
    tex = texture_register(rep["ps"]["stock"], sp[1][0], 0)
    variants = {"bilinear": patch_ps(ps0, tex, sampler=None), "shipped": sp[3][0]}
    if everything:
        variants["cubic, no gate"] = patch_ps(ps0, tex, max_texels=1e9)
        variants["sharp bilinear, no gate"] = patch_ps(ps0, tex, sampler=sharp_bilinear, max_texels=1e9)
    m = master()
    rows = []
    for d in DENSITIES:
        size = (round(200 * d), round(210 * d))
        ref = render(gpu, vs0, ps0, canvas_for(m, 0, premultiplied_canvas), tex, 1.0, size)
        for n in SCALES:
            c = canvas_for(m, n, premultiplied_canvas)
            got = {}
            for name, ps in variants.items():
                img = render(gpu, vsw, ps, c, tex, 1.0, size)
                got[name] = (*contrast(img, ref), overshoot(img, c, n))
            rows.append((d, n, 398 / size[0] / (1 + n / 16), got))
    return rows


def report(rows):
    names = list(rows[0][3])
    print("  edge contrast against the s = 1 picture | rms error against it | overshoot beyond the 2x2 texels")
    print("  %-4s %-7s %-7s " % ("d", "s", "texel/px") + "".join("%-26s" % k for k in names) + "gain")
    for d, n, texels, got in rows:
        cells = "".join("%.3f | %.4f | %.4f   " % got[k] for k in names)
        gain = got["shipped"][0] / got["bilinear"][0] - 1
        print("  %-4g %-7g %-7.2f " % (d, 1 + n / 16, texels) + cells + "%+.1f %%" % (100 * gain))


if __name__ == "__main__":
    report(measure(everything="--all" in sys.argv))

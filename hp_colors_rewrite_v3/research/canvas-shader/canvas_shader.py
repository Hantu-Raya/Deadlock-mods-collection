"""The private copy of pbr.vfx for the HP overlay's world panel (DX11; canvas_vulkan.py is the Vulkan half), and the
export of vendor/canvas-shader/.

The vertex shader grows the flat 200:210 quad; the pixel shader draws the canvas through a window it reads from marker
blocks in the canvas. Nothing is written under the game folder; the stock files are read from its VPKs.

    python canvas_shader.py export [dir]    write the window build and manifest.json (default: vendor/canvas-shader)
    python canvas_shader.py                 the offline self-check (canvas_checks.py, D3D11 WARP, Windows)

Needs lz4 and zstandard (the self-check also numpy and Pillow), an installed game, and
detailed_postgame/scripts/shader/vcs_tool.py.

    files = build()                         what ships: {path in the VPK: bytes}
    marker_colors3(n=10, X=-40, Y=12)       the eleven block colours the layout draws

Window: s = 1 + n / 16, the canvas picture's top left corner at logical css (X, Y), so
    uv = (uv_stock - (X / 200, Y / 210)) / s; n = 31 draws nothing. The quad reaches logical x -400..600, y -410..620.
Marker: eleven 2x2 css blocks in canvas rows 208..210, block i at x = 89 + 2i: 0 white, 1 n bits 0..2, 2 n bits 3, 4
    and parity (xor of all n, X, Y bits), 3-5 X bits 0..8, 6 X bit 9, Y bit 9, spare 0, 7-9 Y bits 0..8, 10 magenta.
    X and Y are 10-bit two's complement. Against the same channel of block 0, a channel is 1 above 3/4 and 0 below
    1/4; anything between, or a block 0 whose channels differ by more than 1/4, makes the marker invalid. Without a
    valid marker the picture is stock; with one css row 206 and everything below it is not drawn.
Sampling: s = 1 is the stock sample. s > 1, while a screen pixel spans at most MAX_TEXELS canvas texels, is a
    Catmull-Rom filter over 4x4 texels clamped to the minimum and maximum of the inner 2x2, on the texels as the stock
    sampler reads them (same alpha handling, no halo).
A pixel more than two pixels outside what will be drawn is discarded and returns at once: its whole 2x2 quad is
discarded then, so no surviving pixel takes a derivative from it.
"""
import collections, ctypes as C, hashlib, json, os, struct, sys
import lz4.block as LZ
import zstandard as Z

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "..", "detailed_postgame", "scripts", "shader"))
import vcs_tool as V  # noqa: E402  (dictionary, DXBC checksum and rebuild, d3dcompiler)

GAME = V.GAME.replace("\\", "/") + "/"
STAGES = {"vs": "shaders/vfx/pbr_pc_50_vs.vcs", "ps": "shaders/vfx/pbr_pc_50_ps.vcs"}
FEATURES = "shaders/vfx/pbr_pc_50_features.vcs"
MATERIAL = "dev/panorama_world_panel_default.vmat_c"
OUR_FEATURES = ("S_UNLIT", "S_TRANSLUCENT")          # the static combos F_UNLIT + F_TRANSLUCENT turn on
with open(os.path.join(HERE, "..", "..", "settings", "window.json"), encoding="utf-8") as _f:
    WINDOW = json.load(_f)                           # the window contract, shared with the renderer and stylesheets
CANVAS = tuple(map(float, WINDOW["canvas"]))
MARK_X0, MARK_Y = float(WINDOW["marker"]["left"]), float(WINDOW["marker"]["line"])                        # left edge of block 0, centre line of the blocks (css)
SCALE_STEPS, HIDDEN_CODE = float(WINDOW["scaleSteps"]), float(WINDOW["hiddenCode"])  # s = 1 + n / steps
HIDE_FROM = float(WINDOW["usableHeight"])                                    # canvas rows from here down are not shown while a marker is valid
# Quad growth (across, down) for logical -400..600 x -410..620. Exactly 5 x 4.905 would fall short: the game insets the
# quad's uv by one texel, so the stock quad spans only 0.5..199.5 x 0.5..209.5 css and needs at least
# 500 / 99.5 = 5.0251 across and 515 / 104.5 = 4.9282 down.
QUAD = (5.04, 4.94)
assert QUAD[0] * (CANVAS[0] / 2 - 0.5) >= max(CANVAS[0] / 2 - WINDOW["quad"]["left"], WINDOW["quad"]["right"] - CANVAS[0] / 2)
assert QUAD[1] * (CANVAS[1] / 2 - 0.5) >= max(CANVAS[1] / 2 - WINDOW["quad"]["top"], WINDOW["quad"]["bottom"] - CANVAS[1] / 2)
MAX_TEXELS = 2.0        # the sharp filter runs while a screen pixel spans at most this many canvas texels per axis
NAME = "hpv3_canvas"
VENDOR = os.path.join(HERE, "..", "..", "vendor", "canvas-shader")
COMMAND = "python hp_colors_rewrite_v3/research/canvas-shader/canvas_shader.py export"
STOCK_VPK = {FEATURES: "citadel/shaders_pc_dir.vpk", STAGES["vs"]: "citadel/shaders_pc_dir.vpk",
             STAGES["ps"]: "citadel/shaders_pc_dir.vpk", MATERIAL: "citadel/pak01_dir.vpk"}
f32 = lambda x: struct.unpack("<I", struct.pack("<f", x))[0]


# ---- game files ----------------------------------------------------------------------------------------------------
class Vpk:
    def __init__(s, path):
        s.path = path
        with open(path, "rb") as f:
            _, ver, s.tl = struct.unpack("<III", f.read(12))
            s.h = 28 if ver == 2 else 12
            f.seek(s.h)
            t = f.read(s.tl)
        s.e, i = {}, 0

        def rs():
            nonlocal i
            j = t.index(b"\0", i)
            x, i = t[i:j].decode("latin1"), j + 1
            return x
        while True:
            ext = rs()
            if not ext:
                break
            while True:
                d = rs()
                if not d:
                    break
                while True:
                    n = rs()
                    if not n:
                        break
                    _, pre, ar, o, ln, _ = struct.unpack_from("<IHHIIH", t, i)
                    i += 18
                    s.e[(d + "/" if d != " " else "") + n + "." + ext] = (ar, o, ln, t[i:i + pre])
                    i += pre

    def read(s, n):
        ar, o, ln, pre = s.e[n]
        with open(s.path if ar == 0x7FFF else s.path.replace("_dir.vpk", "_%03d.vpk" % ar), "rb") as f:
            f.seek(o + (s.h + s.tl if ar == 0x7FFF else 0))
            return pre + f.read(ln)


def stock():
    """{path: bytes} of the five stock files the build starts from."""
    sh, pak = Vpk(GAME + "citadel/shaders_pc_dir.vpk"), Vpk(GAME + "citadel/pak01_dir.vpk")
    out = {p: sh.read(p) for p in (FEATURES, *STAGES.values())}
    out[MATERIAL] = pak.read(MATERIAL)
    return out


# ---- KV3 v5 (the DATA block of a .vcs): read with the position of every number and byte string ------------------------
_HN = ["comp", "dict_frame", "c1", "c4", "c8", "ctypes", "cobj_arr", "utotal", "ctotal", "blocks", "blobbytes", "c2",
       "sizeblk", "u1", "z1", "u2", "z2", "c1b", "c2b", "c4b", "c8b", "unk13", "objb", "arrb", "unk16"]


class Int(int):
    pos = None          # (buffer 1 or 2, offset, struct format)


class Blob(bytes):
    pos = 0             # offset in the binary-blob buffer


_al = lambda n, a: (n + a - 1) // a * a


class Kv3:
    def __init__(s, d):
        s.d = d
        assert d[:4] == b"\x053VK", "DATA is not KV3 v5"
        s.h = h = dict(zip(_HN, struct.unpack_from("<%dI" % len(_HN), d, 20)))
        assert h["comp"] == 2, "DATA is not zstd-compressed"
        dz, p = Z.ZstdDecompressor(), 120
        s.b1 = dz.decompress(d[p:p + h["z1"]], max_output_size=h["u1"])
        p += h["z1"]
        s.b2 = dz.decompress(d[p:p + h["z2"]], max_output_size=h["u2"])
        p += h["z2"]
        s.tail = d[-4:]
        s.bb = dz.decompress(d[p:-4], max_output_size=h["blobbytes"]) if h["blocks"] else b""
        assert len(s.bb) == h["blobbytes"]
        s.root = s._walk()

    def _walk(s):
        h, b1, b2, bb = s.h, s.b1, s.b2, s.bb

        def streams(bi, buf, o, c1, c2, c4, c8):
            st = {"bi": bi, "buf": buf}
            st[1] = [o, o + c1]
            o += c1
            o = _al(o, 2) if c2 else o
            st[2] = [o, o + 2 * c2]
            o += 2 * c2
            o = _al(o, 4) if c4 else o
            st[4] = [o, o + 4 * c4]
            o += 4 * c4
            o = _al(o, 8) if c8 else o
            st[8] = [o, o + 8 * c8]
            return st, o + 8 * c8

        aux, _ = streams(1, b1, 0, h["c1"], h["c2"], h["c4"], h["c8"])
        lengths = iter(struct.unpack_from("<%di" % h["objb"], b2, 0))
        main, o = streams(2, b2, 4 * h["objb"], h["c1b"], h["c2b"], h["c4b"], h["c8b"])
        types = [o]
        o += h["ctypes"]
        sizes = iter(struct.unpack_from("<%di" % h["blocks"], b2, o))
        assert b2[o + 4 * h["blocks"]:o + 4 * h["blocks"] + 4] == b"\0\xdd\xee\xff"

        def take(st, w, fmt):
            o = st[w][0]
            st[w][0] = o + w
            assert o + w <= st[w][1], "KV3 stream overrun"
            return struct.unpack_from(fmt, st["buf"], o)[0], o

        def num(st, w, fmt):
            v, o = take(st, w, fmt)
            x = Int(v)
            x.pos = (st["bi"], o, fmt)
            return x

        count, _ = take(aux, 4, "<i")
        strs, p = [], aux[1][0]
        for _ in range(count):
            e = b1.index(b"\0", p)
            strs.append(b1[p:e].decode("utf-8", "replace"))
            p = e + 1
        blob_at = [0]
        const = {1: None, 13: True, 14: False, 15: 0, 16: 1, 17: 0.0, 18: 1.0, 26: 0, 27: 1}
        fixed = {3: (8, "<q"), 4: (8, "<Q"), 11: (4, "<i"), 12: (4, "<I"), 20: (2, "<h"), 21: (2, "<H"), 23: (1, "<B")}

        def rtype():
            t = b2[types[0]]
            types[0] += 1
            if t & 0x80:
                t &= 0x3F
                types[0] += 1
            return t

        def val(t, st, other):
            if t in const:
                return const[t]
            if t in fixed:
                return num(st, *fixed[t])
            if t == 2:
                return bool(take(st, 1, "<B")[0])
            if t == 5:
                return take(st, 8, "<d")[0]
            if t == 19:
                return take(st, 4, "<f")[0]
            if t == 6:
                i = take(st, 4, "<i")[0]
                return "" if i == -1 else strs[i]
            if t == 7:
                n = next(sizes)
                v = Blob(bb[blob_at[0]:blob_at[0] + n])
                v.pos = blob_at[0]
                blob_at[0] += n
                return v
            if t == 8:
                return [val(rtype(), st, other) for _ in range(take(st, 4, "<i")[0])]
            if t == 9:
                r = {}
                for _ in range(next(lengths)):
                    k = take(st, 4, "<i")[0]
                    r[strs[k] if k != -1 else ""] = val(rtype(), st, other)
                return r
            if t in (10, 24, 25):
                n = take(st, 4, "<i")[0] if t == 10 else take(st, 1, "<B")[0]
                sub = rtype()
                a, b = (other, st) if t == 25 else (st, other)
                return [val(sub, a, b) for _ in range(n)]
            raise ValueError("KV3 type %d" % t)

        root = val(rtype(), main, aux)
        assert blob_at[0] == len(bb) and main[4][0] == main[4][1] and aux[4][0] == aux[4][1], "KV3 not fully read"
        return root

    def pack(s, ints, blobs):
        """DATA bytes with numbers {Int: value} and byte strings {Blob: bytes of the same length} replaced."""
        buf = {1: bytearray(s.b1), 2: bytearray(s.b2)}
        for old, new in ints:
            if getattr(old, "pos", None) is None:    # stored as a constant type (0 or 1): the value cannot change
                assert int(old) == new, ("value is not patchable", int(old), new)
                continue
            bi, o, fmt = old.pos
            struct.pack_into(fmt, buf[bi], o, new)
        bb = bytearray(s.bb)
        for old, new in blobs:
            assert len(old) == len(new)
            bb[old.pos:old.pos + len(old)] = new
        cz = Z.ZstdCompressor(level=19)
        z1, z2 = cz.compress(bytes(buf[1])), cz.compress(bytes(buf[2]))
        zb = cz.compress(bytes(bb)) if s.h["blocks"] else b""
        head = bytearray(s.d[:120])
        for n, v in (("z1", len(z1)), ("z2", len(z2)), ("ctotal", len(z1) + len(z2) + len(zb))):
            struct.pack_into("<I", head, 20 + 4 * _HN.index(n), v)
        return bytes(head) + z1 + z2 + zb + s.tail


def _blocks(b):
    bo, bc = struct.unpack_from("<II", b, 8)
    out = []
    for k in range(bc):
        p = 8 + bo + 12 * k
        o, s = struct.unpack_from("<II", b, p + 4)
        out.append((b[p:p + 4].decode(), p + 4 + o, s))
    return out


def _swap_data(res, new_data):
    """The resource with another DATA block: block table, later blocks (16-aligned) and file size updated."""
    bl = _blocks(res)
    k = [x[0] for x in bl].index("DATA")
    o = bl[k][1]
    out = bytearray(res[:o] + new_data)
    tab = 8 + struct.unpack_from("<I", res, 8)[0]
    struct.pack_into("<I", out, tab + 12 * k + 8, len(new_data))
    for j, (_, oo, ss) in enumerate(bl):
        if oo > o:
            while len(out) % 16:
                out.append(0)
            struct.pack_into("<I", out, tab + 12 * j + 4, len(out) - (tab + 12 * j + 4))
            out += res[oo:oo + ss]
    struct.pack_into("<I", out, 0, len(out))
    return bytes(out)


# ---- the .vcs container ------------------------------------------------------------------------------------------------
class Vcs:
    """A resource (DATA: combo tables) followed by frames. m_byteCodeData[k] = {m_nOffs from the end of the resource,
    m_nSize, m_hash (MD5 of each blob), m_offs (blob starts in the decompressed frame, then its length)};
    a frame is int32 -3, uint32 usize, uint32 csize, zstd with Valve's dictionary."""

    def __init__(s, raw, zdict):
        s.raw, s.zdict = raw, zdict
        s.res = struct.unpack_from("<I", raw, 0)[0]
        name, o, n = _blocks(raw)[0]
        assert name == "DATA"
        s.kv = Kv3(raw[o:o + n])
        r = s.kv.root
        s.entries = r["m_byteCodeData"]
        s.ids = [int(x) for x in r["m_staticComboIDs"]]
        s.combos = r["m_staticComboData"]
        s.names = [x["m_szName"] for x in r["m_staticComboArray"]]
        s.mult = [int(x["m_nComboIndexValue"]) for x in r["m_staticComboArray"]]
        s.radix = [int(x["m_nMax"]) - int(x["m_nMin"]) + 1 for x in r["m_staticComboArray"]]
        s.feature = [int(x["m_iFeatureIndex"]) >= 0 for x in r["m_staticComboArray"]]
        s.new = {}          # entry -> (frame bytes, m_offs, hashes)

    def values(s, combo_id):
        return {n: combo_id // m % r for n, m, r in zip(s.names, s.mult, s.radix)}

    def select(s, want, modes):
        """{entry: [combo ids]} for the static combos whose feature switches are exactly `want`; modes=False also
        requires every S_MODE_* switch off (the Forward pass)."""
        out = collections.defaultdict(list)
        for i, cid in enumerate(s.ids):
            v = s.values(cid)
            if any(v[n] != (n in want) for n, f in zip(s.names, s.feature) if f and (n in v)):
                continue
            if not modes and any(v[n] for n in v if n.startswith("S_MODE_")):
                continue
            out[int(s.combos[i]["m_nByteCodeDataIdx"])].append(cid)
        return dict(out)

    def frame(s, k):
        """Stock bytes of frame k as they are in the file."""
        o, n = int(s.entries[k]["m_nOffs"]), int(s.entries[k]["m_nSize"])
        return s.raw[s.res + o:s.res + o + n]

    def blobs(s, k):
        fr, off = s.frame(k), [int(x) for x in s.entries[k]["m_offs"]]
        marker, usize, csize = struct.unpack_from("<iII", fr, 0)
        assert marker == -3 and csize + 12 == len(fr) and usize == off[-1], (k, marker, usize, csize, len(fr))
        data = Z.ZstdDecompressor(dict_data=s.zdict).decompress(fr[12:], max_output_size=usize)
        return [data[off[j]:off[j + 1]] for j in range(len(off) - 1)]

    def make_frame(s, blobs):
        data = b"".join(blobs)
        z = Z.ZstdCompressor(level=22, dict_data=s.zdict, write_content_size=True, write_dict_id=True,
                             write_checksum=False).compress(data)
        offs = [0]
        for b in blobs:
            offs.append(offs[-1] + len(b))
        return struct.pack("<iII", -3, len(data), len(z)) + z, offs, [hashlib.md5(b).digest() for b in blobs]

    def build(s):
        ints, hashes, body, at = [], [], bytearray(), {}
        for k, e in enumerate(s.entries):
            fr, offs, md5 = s.new.get(k) or (s.frame(k), None, None)
            key = fr if k in s.new else k
            if key not in at:
                at[key] = len(body)
                body += fr
            ints += [(e["m_nOffs"], at[key]), (e["m_nSize"], len(fr))]
            if offs:
                assert len(offs) == len(e["m_offs"]) and len(md5) == len(e["m_hash"])
                ints += list(zip(e["m_offs"], offs))
                hashes += [(h["m_nHashChar"], d) for h, d in zip(e["m_hash"], md5)]
        return _swap_data(s.raw[:s.res], s.kv.pack(ints, hashes)) + bytes(body)


# ---- DXBC shader tokens ------------------------------------------------------------------------------------------------
_C = {"x": 0, "y": 1, "z": 2, "w": 3}
ADD, AND, DISCARD, DIV, DP3, ENDIF, FTOI, IF, LD, LT, MAD, MIN, DCL_TEMPS = 0, 1, 13, 14, 16, 21, 27, 31, 45, 49, 50, 51, 104
MOV, MOVC, MUL, OR, RESINFO, XOR = 54, 55, 56, 60, 61, 87
EQ, NOT, RETC, DDX, DDY = 24, 59, 63, 122, 124                               # DDX, DDY: deriv_rt*_coarse
NZ = 0x40000
_TEX2D = (0x800000C2, 0x00155543)          # extended opcode: Texture2D, float4
IADD, ROUND_NI, SAMPLE, MAX, GE = 30, 65, 69, 52, 29


def _swz(s):
    s = s * 4 if len(s) == 1 else (s + s[-1] * 3)[:4]
    return sum(_C[c] << (2 * i) for i, c in enumerate(s))


def _mask(s):
    return sum(1 << _C[c] for c in s)


dst = lambda r, m: [0x00100002 | (_mask(m) << 4), r]
odst = lambda r, m: [0x00102002 | (_mask(m) << 4), r]
src = lambda r, s="xyzw": [0x00100006 | (_swz(s) << 4), r]
one = lambda r, c: [0x0010000A | (_C[c] << 4), r]
vin = lambda r, s="xyzw": [0x00101006 | (_swz(s) << 4), r]
res = lambda t: [0x00107E46, t]


def imm(*v):
    v = (list(v) * 4)[:4] if len(v) == 1 else (list(v) + [0, 0, 0])[:4]
    return [0x00004002] + [x & 0xFFFFFFFF if isinstance(x, int) else f32(x) for x in v]


neg = lambda o: [o[0] | 0x80000000, 0x41] + o[1:]
absv = lambda o: [o[0] | 0x80000000, 0x81] + o[1:]


def op(code, *operands, flags=0, ext=()):
    body = list(ext) + [t for o in operands for t in o]
    return [code | flags | ((1 + len(body)) << 24) | (0x80000000 if ext else 0)] + body


def walk(w):
    """[(start, opcode, length)] of a SHEX token list."""
    i, out = 2, []
    while i < len(w):
        code = w[i] & 0x7FF
        ln = w[i + 1] if code == 53 else (w[i] >> 24) & 0x7F
        out.append((i, code, ln))
        i += ln
    assert i == len(w)
    return out


is_dcl = lambda code: code == 53 or 88 <= code <= 106 or code >= 143 and code <= 162


def _operand(w, j, found):
    tok = w[j]
    at = j
    j += 1
    ext = tok >> 31
    while ext:
        ext = w[j] >> 31
        j += 1
    kind, ncomp = (tok >> 12) & 0xFF, tok & 3
    if kind in (4, 5):
        return j + (1 if ncomp == 1 else 4) * (2 if kind == 5 else 1)
    dims, first = (tok >> 20) & 3, None
    for d in range(dims):
        rep = (tok >> (22 + 3 * d)) & 7
        if rep in (0, 3):
            first = j if d == 0 and rep == 0 else first
            j += 1
        elif rep in (1, 4):
            j += 2
        if rep in (2, 3, 4):
            j = _operand(w, j, found)
    found.append((at, kind, dims, first))
    return j


def reroute_inputs(w, regs):
    """Make every read of input register v# in code (not declarations) read temp regs[#]; returns a count a register."""
    hits = collections.Counter()
    for i, code, ln in walk(w):
        if is_dcl(code):
            continue
        j = i + 1
        ext = w[i] >> 31
        while ext:
            ext = w[j] >> 31
            j += 1
        found = []
        while j < i + ln:
            j = _operand(w, j, found)
        assert j == i + ln, ("operand walk", code)
        for at, kind, dims, first in found:
            if kind == 1 and dims == 1 and first is not None and w[first] in regs:
                hits[w[first]] += 1
                w[at] &= ~(0xFF << 12)
                w[first] = regs[w[first]]
    return hits


def _sig(data, semantic, index, reg, mask, rw):
    """Signature chunk with the component mask of one element widened."""
    d = bytearray(data)
    for k in range(struct.unpack_from("<I", d, 0)[0]):
        p = 8 + 24 * k
        name_at, idx, _, _, r = struct.unpack_from("<IIIII", d, p)
        if d[name_at:d.index(b"\0", name_at)].decode() == semantic and idx == index:
            assert r == reg and d[p + 20] == 0x7, (semantic, index, r, d[p + 20])
            d[p + 20], d[p + 21] = mask, rw
            return bytes(d)
    raise KeyError(semantic)


def _edit(blob, sig, sig_args, edit_tokens):
    chunks = V.dxbc_chunks(blob)
    out = []
    for cc, d in chunks:
        if cc == sig:
            d = _sig(d, *sig_args)
        elif cc in ("SHEX", "SHDR"):
            w = list(struct.unpack("<%dI" % (len(d) // 4), d))
            w = edit_tokens(w)
            w[1] = len(w)
            d = struct.pack("<%dI" % len(w), *w)
        out.append((cc, d))
    return V.dxbc_build(out)


def _prologue(w, extra_temps, dcl_code, reg, build):
    """Widen the declaration of register `reg` to xyzw, add temps, put build(first new temp) before the first
    instruction. Returns (tokens before, prologue, tokens after, first new temp)."""
    base = None
    widened = 0
    first = None
    for i, code, ln in walk(w):
        if code == DCL_TEMPS:
            base = w[i + 1]
            w[i + 1] += extra_temps
        if code == dcl_code and w[i + 2] == reg:
            assert (w[i + 1] >> 4) & 0xF == 0x7, hex(w[i + 1])
            w[i + 1] |= 0x80
            widened += 1
        if not is_dcl(code) and first is None:
            first = i
    assert base is not None and widened == 1 and first is not None
    return w[:first], build(base), w[first:], base


def patch_vs(blob, k=QUAD, ratio=CANVAS[1] / CANVAS[0], tol=0.003, uvtol=0.02):
    """A flat quad of the canvas shape (|x| * ratio = |y|, uv in a corner) grows k = (across, down) times about its
    centre; its uv is extended to match, so it stays in stock-quad units, and o0.w = 1 flags it. Any other surface is
    multiplied by 1, keeps its uv and gets o0.w = 0. The D_CS_VERTEX_ANIMATION blobs never read the vertex position (a compute shader
    supplies it), which a world-panel quad cannot use: they only get o0.w = 0, so the pixel shader stays stock."""
    def code(n):
        pos, uv = n, n + 1
        p = []
        p += op(MUL, dst(0, "xy"), absv(vin(0, "xy")), imm(ratio, 1.0, 0.0, 0.0))
        p += op(ADD, dst(0, "x"), src(0, "x"), neg(src(0, "y")))
        p += op(MUL, dst(0, "z"), src(0, "y"), imm(tol))
        p += op(LT, dst(0, "z"), absv(src(0, "x")), src(0, "z"))
        p += op(ADD, dst(1, "xy"), vin(1, "xy"), imm(-.5, -.5, 0.0, 0.0))
        p += op(ADD, dst(1, "xy"), absv(src(1, "xy")), imm(-.5, -.5, 0.0, 0.0))
        p += op(LT, dst(1, "xy"), absv(src(1, "xy")), imm(uvtol, uvtol, 0.0, 0.0))
        p += op(AND, dst(0, "z"), src(0, "z"), src(1, "x"))
        p += op(AND, dst(0, "z"), src(0, "z"), src(1, "y"))                  # r0.z = this is the canvas quad
        p += op(MOVC, dst(1, "xyzw"), src(0, "zzzz"), imm(k[0], k[1], 1.0, 1.0), imm(1.0, 1.0, 1.0, 1.0))
        p += op(MUL, dst(pos, "xyzw"), vin(0, "xyz"), src(1, "xyzz"))
        p += op(ADD, dst(uv, "xy"), vin(1, "xy"), imm(-.5, -.5, 0.0, 0.0))
        p += op(MAD, dst(uv, "xy"), src(uv, "xy"), imm(k[0], k[1], 0.0, 0.0), imm(.5, .5, 0.0, 0.0))
        p += op(MOVC, dst(uv, "xy"), src(0, "z"), src(uv, "xy"), vin(1, "xy"))
        p += op(MOV, dst(uv, "zw"), src(uv, "xxxy"))
        p += op(AND, odst(0, "w"), src(0, "z"), imm(1.0))
        return p

    def tokens(w):
        if not reroute_inputs(list(w), {0: 0})[0]:
            head, pro, body, _ = _prologue(w, 0, 101, 0, lambda n: op(MOV, odst(0, "w"), imm(0.0)))
            return head + pro + body
        head, pro, body, n = _prologue(w, 2, 101, 0, code)                   # 101 = dcl_output
        tail = head + body
        hits = reroute_inputs(tail, {0: n, 1: n + 1})
        assert hits[0] >= 1 and hits[1] >= 1, hits
        return tail[:len(head)] + pro + tail[len(head):]
    return _edit(blob, "OSGN", ("TEXCOORD", 0, 0, 0xF, 0x0), tokens)


def _ps_window(n, tex, hide_from, early=True, margin=2.0, max_texels=MAX_TEXELS):
    """Prologue of the pixel shader. n = the uv temp, n + 1 = (n, X, Y), n + 2 = (sharp filter wanted, texture size),
    read by the filter at the stock sample. Reads go in three stages,
    and after each a pixel that is surely not drawn leaves (early=False keeps only the discard, for the self-check):
    1: more than `margin` pixels outside the stock quad and no white block 0; 2: also outside horizontally;
    3: outside what the full marker says. margin * fwidth >= one pixel, so the whole 2x2 quad is outside.
    Stages 2 and 3 only run when block 0 is white: without a marker a drawn pixel costs one read."""
    uv, num, sharp = n, n + 1, n + 2
    near, diff = n + 3, n + 4     # the filter's temps are free in the prologue: nearest any channel is to half
    assert n >= 10, n                                                        # r0..r9 are free here (nothing is live)
    col = lambda i: (MARK_X0 + 2 * i + 1) / CANVAS[0]                        # centre of block i
    p = []
    p += op(DDX, dst(9, "xy"), vin(1, "xyxx"))                               # before any branch
    p += op(DDY, dst(9, "zw"), vin(1, "xxxy"))
    p += op(ADD, dst(9, "xy"), absv(src(9, "xyxx")), absv(src(9, "zwzz")))   # r9.xy = fwidth in stock uv
    p += op(MUL, dst(9, "zw"), src(9, "xxxy"), imm(0.0, 0.0, margin, margin))     # r9.zw = margin in stock uv
    p += op(LT, dst(0, "x"), imm(.5), vin(0, "w"))
    p += op(MOV, dst(uv, "xyzw"), vin(1, "xyzw"))
    p += op(MOV, dst(sharp, "xyzw"), imm(0, 0, 0, 0))
    p += op(IF, one(0, "x"), flags=NZ)

    def leave(reg, comp):
        q = op(DISCARD, one(reg, comp), flags=NZ)
        return q + op(RETC, one(reg, comp), flags=NZ) if early else q

    p += op(RESINFO, dst(1, "xy"), [0x00004001, 0], res(tex), ext=_TEX2D)    # r1.xy = canvas texture size
    p += op(DIV, dst(1, "zw"), imm(1.0), src(1, "xxxy"))                     # r1.zw = inset = 1 / size
    p += op(ADD, dst(2, "xy"), imm(1.0, 1.0, 0.0, 0.0), neg(src(1, "zwzz")))      # r2.xy = 1 - inset
    p += op(ADD, dst(3, "xy"), src(1, "zwzz"), neg(src(9, "zwzz")))
    p += op(LT, dst(3, "xy"), vin(1, "xyxx"), src(3, "xyxx"))
    p += op(ADD, dst(3, "zw"), src(2, "xxxy"), src(9, "zzzw"))
    p += op(LT, dst(3, "zw"), src(3, "zzzw"), vin(1, "xxxy"))
    p += op(OR, dst(3, "xy"), src(3, "xyxx"), src(3, "zwzz"))
    p += op(OR, dst(0, "y"), src(3, "x"), src(3, "y"))                       # r0.y = far outside the stock quad
    p += op(MUL, dst(4, "xyzw"), src(1, "x"), imm(col(1), col(2), col(3), col(4)))
    p += op(FTOI, dst(4, "xyzw"), src(4))                                    # r4, r5 = columns of blocks 1..8 (9, 10 below)
    p += op(MUL, dst(5, "xyzw"), src(1, "x"), imm(col(5), col(6), col(7), col(8)))
    p += op(FTOI, dst(5, "xyzw"), src(5))
    p += op(MUL, dst(6, "xyzw"), src(1, "xyxx"), imm(col(0), MARK_Y / CANVAS[1], 0.0, 0.0))
    p += op(FTOI, dst(6, "xyzw"), src(6))                                    # r6 = (column, row, 0, mip 0)

    def load():
        return op(LD, dst(3, "xyzw"), src(6, "xyww"), res(tex), ext=_TEX2D)

    # stage 1: the white block
    p += load()
    p += op(MUL, dst(7, "xyz"), src(3, "xyzx"), imm(.5))                     # r7 = half of block 0, a channel
    p += op(MAX, dst(0, "z"), src(7, "x"), src(7, "y"))
    p += op(MAX, dst(0, "z"), src(0, "z"), src(7, "z"))
    p += op(MUL, dst(0, "z"), src(0, "z"), imm(.75))
    p += op(LT, dst(3, "xyz"), src(0, "zzzz"), src(7, "xyzx"))               # there, and its channels agree
    p += op(AND, dst(0, "w"), src(3, "x"), src(3, "y"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(3, "z"))                      # r0.w = a marker may be there
    p += op(NOT, dst(0, "z"), src(0, "w"))
    p += op(AND, dst(0, "z"), src(0, "z"), src(0, "y"))
    p += leave(0, "z")
    p += op(IF, one(0, "w"), flags=NZ)                                       # a marker may be there

    def distance(first_of_all=False):
        """near.xyz = the least distance of any block's channel from half of block 0's."""
        q = op(ADD, dst(diff, "xyz"), src(3, "xyzx"), neg(src(7, "xyzx")))
        if first_of_all:
            return q + op(MOV, dst(near, "xyz"), absv(src(diff, "xyzx")))
        return q + op(MIN, dst(near, "xyz"), src(near, "xyzx"), absv(src(diff, "xyzx")))

    def bits(column, weights, first_of_all=False):
        """Loads one block; r8.xyz collects the xor of all bits, r3.xyz = the bits times their weights."""
        q = op(MOV, dst(6, "x"), column) + load() + distance(first_of_all)
        q += op(LT, dst(3, "xyz"), src(7, "xyzx"), src(3, "xyzx"))
        q += op(MOV, dst(8, "xyz"), src(3, "xyzx")) if first_of_all else op(XOR, dst(8, "xyz"), src(8, "xyzx"), src(3, "xyzx"))
        return q + op(AND, dst(3, "xyz"), src(3, "xyzx"), imm(*weights, 0.0))

    def number(out, columns):
        """Bits 0..8 of a number from three blocks into num.<out>."""
        q = []
        for k, column in enumerate(columns):
            q += bits(column, [float(1 << (3 * k + b)) for b in range(3)])
            q += op(DP3, dst(0, "z"), src(3, "xyzx"), imm(1.0, 1.0, 1.0, 0.0))
            q += op(ADD, dst(num, out), src(num, out), src(0, "z")) if k else op(MOV, dst(num, out), src(0, "z"))
        return q

    def column(i):
        return op(MUL, dst(0, "z"), src(1, "x"), imm(col(i))) + op(FTOI, dst(6, "x"), src(0, "z"))

    # stage 2: n and X, then the horizontal reach of the window
    p += bits(one(4, "x"), (1.0, 2.0, 4.0), first_of_all=True)
    p += op(DP3, dst(num, "x"), src(3, "xyzx"), imm(1.0, 1.0, 1.0, 0.0))
    p += bits(one(4, "y"), (8.0, 16.0, 0.0))                                 # blue is the parity bit
    p += op(DP3, dst(0, "z"), src(3, "xyzx"), imm(1.0, 1.0, 1.0, 0.0))
    p += op(ADD, dst(num, "x"), src(num, "x"), src(0, "z"))                  # num.x = n
    p += number("y", [one(4, "z"), one(4, "w"), one(5, "x")])                # num.y = X bits 0..8
    p += op(MOV, dst(6, "x"), one(5, "y")) + load() + distance()             # block 6: the sign bits and a spare one
    p += op(LT, dst(3, "xyz"), src(7, "xyzx"), src(3, "xyzx"))
    p += op(XOR, dst(8, "xyz"), src(8, "xyzx"), src(3, "xyzx"))
    p += op(NOT, dst(0, "z"), src(3, "z"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(0, "z"))                      # the spare bit must be 0
    p += op(AND, dst(3, "xy"), src(3, "xyxx"), imm(-512.0, -512.0, 0.0, 0.0))    # bit 9 of X and of Y
    p += op(ADD, dst(num, "y"), src(num, "y"), src(3, "x"))
    p += op(MOV, dst(num, "w"), src(3, "y"))
    p += op(ADD, dst(2, "z"), src(num, "x"), imm(SCALE_STEPS))
    p += op(DIV, dst(2, "z"), imm(SCALE_STEPS), src(2, "z"))                        # r2.z = 1 / s, exactly 1 for n = 0
    p += op(MUL, dst(0, "z"), src(num, "y"), imm(1 / CANVAS[0]))
    p += op(ADD, dst(0, "z"), vin(1, "x"), neg(src(0, "z")))
    p += op(MUL, dst(uv, "x"), src(0, "z"), src(2, "z"))                     # window u
    p += op(MUL, dst(3, "x"), src(9, "x"), src(2, "z"))                      # margin in window uv
    p += op(ADD, dst(3, "y"), src(1, "z"), neg(src(3, "x")))
    p += op(LT, dst(3, "y"), src(uv, "x"), src(3, "y"))
    p += op(ADD, dst(3, "z"), src(2, "x"), src(3, "x"))
    p += op(LT, dst(3, "z"), src(3, "z"), src(uv, "x"))
    p += op(OR, dst(0, "z"), src(3, "y"), src(3, "z"))
    p += op(AND, dst(0, "z"), src(0, "z"), src(0, "y"))
    p += leave(0, "z")
    # stage 3: Y, the magenta block, parity
    p += number("z", [one(5, "z"), one(5, "w")])                             # num.z = Y bits 0..5
    p += column(9)
    p += load() + distance()
    p += op(LT, dst(3, "xyz"), src(7, "xyzx"), src(3, "xyzx"))
    p += op(XOR, dst(8, "xyz"), src(8, "xyzx"), src(3, "xyzx"))
    p += op(AND, dst(3, "xyz"), src(3, "xyzx"), imm(64.0, 128.0, 256.0, 0.0))
    p += op(DP3, dst(0, "z"), src(3, "xyzx"), imm(1.0, 1.0, 1.0, 0.0))
    p += op(ADD, dst(num, "z"), src(num, "z"), src(0, "z"))
    p += op(ADD, dst(num, "z"), src(num, "z"), src(num, "w"))                # num.z = Y
    p += column(10)
    p += load() + distance()
    p += op(LT, dst(3, "xyz"), src(7, "xyzx"), src(3, "xyzx"))
    p += op(NOT, dst(3, "y"), src(3, "y"))
    p += op(MUL, dst(diff, "xyz"), src(7, "xyzx"), imm(.5))                  # no channel within 1/4 of half
    p += op(LT, dst(diff, "xyz"), src(diff, "xyzx"), src(near, "xyzx"))
    p += op(AND, dst(3, "xyz"), src(3, "xyzx"), src(diff, "xyzx"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(3, "x"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(3, "y"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(3, "z"))
    p += op(XOR, dst(0, "z"), src(8, "x"), src(8, "y"))
    p += op(XOR, dst(0, "z"), src(0, "z"), src(8, "z"))
    p += op(NOT, dst(0, "z"), src(0, "z"))
    p += op(AND, dst(0, "w"), src(0, "w"), src(0, "z"))                      # r0.w = marker valid
    p += op(MUL, dst(0, "z"), src(num, "z"), imm(1 / CANVAS[1]))
    p += op(ADD, dst(0, "z"), vin(1, "y"), neg(src(0, "z")))
    p += op(MUL, dst(uv, "y"), src(0, "z"), src(2, "z"))                     # window v
    p += op(MIN, dst(2, "y"), src(2, "y"), imm(hide_from / CANVAS[1]))
    p += op(MUL, dst(3, "xy"), src(9, "xyxx"), src(2, "z"))
    p += op(ADD, dst(3, "zw"), src(1, "zzzw"), neg(src(3, "xxxy")))
    p += op(LT, dst(3, "zw"), src(uv, "xxxy"), src(3, "zzzw"))
    p += op(ADD, dst(4, "xy"), src(2, "xyxx"), src(3, "xyxx"))
    p += op(LT, dst(4, "xy"), src(4, "xyxx"), src(uv, "xyxx"))
    p += op(OR, dst(3, "zw"), src(3, "zzzw"), src(4, "xxxy"))
    p += op(OR, dst(3, "z"), src(3, "z"), src(3, "w"))                       # r3.z = far outside the window
    p += op(LT, dst(4, "xy"), src(uv, "xyxx"), src(1, "zwzz"))
    p += op(LT, dst(4, "z"), src(2, "x"), src(uv, "x"))
    p += op(GE, dst(4, "w"), src(uv, "y"), src(2, "y"))                      # the lower edge itself is not drawn
    p += op(OR, dst(4, "xy"), src(4, "xyxx"), src(4, "zwzz"))
    p += op(OR, dst(4, "x"), src(4, "x"), src(4, "y"))                       # r4.x = outside the window
    p += op(EQ, dst(3, "w"), src(num, "x"), imm(HIDDEN_CODE))                       # n = 31: nothing
    p += op(OR, dst(3, "z"), src(3, "z"), src(3, "w"))
    p += op(OR, dst(4, "x"), src(4, "x"), src(3, "w"))
    p += op(MOVC, dst(3, "z"), src(0, "w"), src(3, "z"), src(0, "y"))
    p += leave(3, "z")
    p += op(ENDIF)
    p += op(LT, dst(5, "xy"), vin(1, "xyxx"), src(1, "zwzz"))
    p += op(ADD, dst(5, "zw"), imm(0.0, 0.0, 1.0, 1.0), neg(src(1, "zzzw")))
    p += op(LT, dst(5, "zw"), src(5, "zzzw"), vin(1, "xxxy"))
    p += op(OR, dst(5, "xy"), src(5, "xyxx"), src(5, "zwzz"))
    p += op(OR, dst(5, "x"), src(5, "x"), src(5, "y"))                       # r5.x = outside the stock quad
    p += op(MOVC, dst(4, "x"), src(0, "w"), src(4, "x"), src(5, "x"))
    p += op(DISCARD, one(4, "x"), flags=NZ)
    p += op(MOVC, dst(uv, "xy"), src(0, "w"), src(uv, "xyxx"), vin(1, "xyxx"))    # no marker: the stock uv, bit for bit
    p += op(MOVC, dst(uv, "zw"), src(0, "w"), src(uv, "xxxy"), vin(1, "zzzw"))
    # sharp filter: a valid marker with s > 1, at most max_texels canvas texels a pixel
    p += op(MUL, dst(3, "xy"), src(9, "xyxx"), src(1, "xyxx"))
    p += op(MUL, dst(3, "xy"), src(3, "xyxx"), src(2, "zzzz"))               # r3.xy = texels a pixel
    p += op(LT, dst(3, "xy"), imm(max_texels, max_texels, 0.0, 0.0), src(3, "xyxx"))
    p += op(OR, dst(3, "x"), src(3, "x"), src(3, "y"))
    p += op(NOT, dst(3, "x"), src(3, "x"))
    p += op(LT, dst(3, "y"), imm(0.0), src(num, "x"))                        # n > 0 (only set with a marker)
    p += op(AND, dst(3, "x"), src(3, "x"), src(3, "y"))
    p += op(NOT, dst(3, "y"), src(4, "x"))                                   # a discarded pixel still runs on
    p += op(AND, dst(3, "x"), src(3, "x"), src(3, "y"))                      # but is not filtered
    p += op(AND, dst(sharp, "x"), src(3, "x"), src(0, "w"))
    p += op(MOV, dst(sharp, "yz"), src(1, "xxyx"))
    p += op(ENDIF)
    return p


def _cubic(t, tex, uv):
    """(code before the stock sample, result register): Catmull-Rom over 4x4 texels, clamped to the inner 2x2, at
    the sample's own address operand `uv`, run when t.x is set; t.yz = texture size. Uses temps t + 1 .. t + 11."""
    out, a, at, xs, ys, wx, wy, row, lo, hi, tx = range(t + 1, t + 12)
    p = []
    p += op(IF, one(t, "x"), flags=NZ)
    p += op(MAD, dst(a, "xy"), uv, src(t, "yzyy"), imm(-.5, -.5, 0.0, 0.0))  # texel space
    p += op(ROUND_NI, dst(a, "zw"), src(a, "xxxy"))
    p += op(ADD, dst(a, "xy"), src(a, "xyxx"), neg(src(a, "zwzz")))          # a.xy = fraction, a.zw = first inner texel
    p += op(FTOI, dst(at, "xy"), src(a, "zwzz"))
    p += op(IADD, dst(xs, "xyzw"), src(at, "xxxx"), imm(-1, 0, 1, 2))
    p += op(IADD, dst(ys, "xyzw"), src(at, "yyyy"), imm(-1, 0, 1, 2))
    for weights, c in ((wx, "x"), (wy, "y")):
        p += op(MAD, dst(weights, "xyzw"), src(a, c * 4), imm(-.5, 1.5, -1.5, .5), imm(1.0, -2.5, 2.0, -.5))
        p += op(MAD, dst(weights, "xyzw"), src(weights), src(a, c * 4), imm(-.5, 0.0, .5, 0.0))
        p += op(MAD, dst(weights, "xyzw"), src(weights), src(a, c * 4), imm(0.0, 1.0, 0.0, 0.0))
    p += op(MOV, dst(at, "xyzw"), imm(0, 0, 0, 0))                           # ld address: x, y, 0, mip 0
    for j, jc in enumerate("xyzw"):
        p += op(MOV, dst(at, "y"), one(ys, jc))
        for i, ic in enumerate("xyzw"):
            p += op(MOV, dst(at, "x"), one(xs, ic))
            p += op(LD, dst(tx, "xyzw"), src(at), res(tex), ext=_TEX2D)
            if i:
                p += op(MAD, dst(row, "xyzw"), src(tx), src(wx, ic * 4), src(row))
            else:
                p += op(MUL, dst(row, "xyzw"), src(tx), src(wx, ic * 4))
            if j in (1, 2) and i in (1, 2):
                if (j, i) == (1, 1):
                    p += op(MOV, dst(lo, "xyzw"), src(tx)) + op(MOV, dst(hi, "xyzw"), src(tx))
                else:
                    p += op(MIN, dst(lo, "xyzw"), src(lo), src(tx)) + op(MAX, dst(hi, "xyzw"), src(hi), src(tx))
        if j:
            p += op(MAD, dst(out, "xyzw"), src(row), src(wy, jc * 4), src(out))
        else:
            p += op(MUL, dst(out, "xyzw"), src(row), src(wy, jc * 4))
    p += op(MAX, dst(out, "xyzw"), src(out), src(lo))
    p += op(MIN, dst(out, "xyzw"), src(out), src(hi))
    p += op(ENDIF)
    return p, out


CUBIC_TEMPS = 12        # t (the flag) and the eleven of _cubic


def _replace_sample(w, tex, t, sampler):
    """Puts sampler(t, tex, address operand) before the one `sample` of texture `tex` and, after it, takes its result
    instead of the stock one when t.x is set."""
    found = []
    for i, code, ln in walk(w):
        if code != SAMPLE:
            continue
        j, ext = i + 1, w[i] >> 31
        while ext:
            ext = w[j] >> 31
            j += 1
        ends = [j]
        for _ in range(3):
            ends.append(_operand(w, ends[-1], []))
        if w[ends[2] + 1] == tex:
            found.append((i, ln, ends))
    assert len(found) == 1, ("samples of t%d" % tex, len(found))
    i, ln, ends = found[0]
    assert not w[i] & 0x2000, "saturating sample"
    dest, address, resource = (w[ends[k]:ends[k + 1]] for k in range(3))
    before, out = sampler(t, tex, list(address))
    swizzled = [0x00100006 | (resource[0] & 0xFF0), out]
    after = op(MOVC, list(dest), src(t, "xxxx"), swizzled, src(dest[1]))
    return w[:i] + before + w[i:i + ln] + after + w[i + ln:]


def patch_ps(blob, tex, hide_from=HIDE_FROM, early=True, margin=2.0, sampler=_cubic, max_texels=MAX_TEXELS):
    """tex = the t# of g_tColor in this blob. Flagged surfaces (v0.w) sample through the window; the rest is stock.
    early and margin (self-check variants of the early return) and sampler and max_texels (None = keep bilinear; the
    self-check's comparison) are not used by build()."""

    def tokens(w):
        assert any(c == 88 and w[i + 2] == tex and (w[i] >> 11) & 0x1F == 3 for i, c, _ in walk(w)), "no Texture2D at t%d" % tex
        head, pro, body, n = _prologue(w, 2 + CUBIC_TEMPS, 98, 0,            # 98 = dcl_input_ps
                                       lambda n: _ps_window(n, tex, hide_from, early, margin, max_texels))
        tail = head + body
        hits = reroute_inputs(tail, {1: n})
        assert hits[1] >= 3, hits
        if sampler:
            tail = _replace_sample(tail, tex, n + 2, sampler)
        return tail[:len(head)] + pro + tail[len(head):]
    return _edit(blob, "ISGN", ("TEXCOORD", 0, 0, 0xF, 0xF), tokens)


def instruction_count(blob):
    d = dict(V.dxbc_chunks(blob))["SHEX"]
    return sum(not is_dcl(c) for _, c, _ in walk(struct.unpack("<%dI" % (len(d) // 4), d)))


def marker_colors3(n, X, Y):
    """The eleven block colours (r, g, b in 0/255), left to right from css (89, 208), 2x2 css each.
    n = scale code (s = 1 + n / 16; 31 = draw nothing), X, Y = the window's top left corner in logical css."""
    n, X, Y = int(n), int(round(X)), int(round(Y))
    assert 0 <= n <= 31 and -512 <= X <= 511 and -512 <= Y <= 511, (n, X, Y)
    X, Y = X & 0x3FF, Y & 0x3FF
    parity = bin(n | X << 5 | Y << 15).count("1") & 1
    rgb = lambda *b: tuple(255 * (v & 1) for v in b)
    triple = lambda v, k: rgb(v >> 3 * k, v >> (3 * k + 1), v >> (3 * k + 2))
    return ([(255, 255, 255), triple(n, 0), rgb(n >> 3, n >> 4, parity)]
            + [triple(X, k) for k in range(3)] + [rgb(X >> 9, Y >> 9, 0)] + [triple(Y, k) for k in range(3)]
            + [(255, 0, 255)])


# ---- which combos ------------------------------------------------------------------------------------------------------
def texture_register(sh, combo_id, blob_index, name="g_tColor"):
    """t# of a texture variable in one blob of a static combo (from the combo's variable tables)."""
    sc = sh.combos[sh.ids.index(combo_id)]
    pos = [int(x) for x in sc["m_byteCodeIndex"]].index(blob_index)
    ref = sc["m_dynamicComboVarsRef"][pos]
    first, count = int(ref["m_indexAndRegisterOffsetStart"]), int(ref["m_indexAndRegisterOffsetCount"])
    variables = sh.kv.root["m_variableDescriptionArray"]
    regs = {int(x) & 0xFFFF for x in sc["m_dynamicComboVars"][first:first + count]
            if (int(x) >> 16) < len(variables) and variables[int(x) >> 16]["m_szName"] == name}
    assert len(regs) == 1, (name, regs)
    return regs.pop()


def stubs():
    """The smallest valid shaders, used for the static combos our material never asks for: they draw nothing."""
    vs = V.compile_hlsl("float4 main() : SV_Position { return 0; }", target="vs_5_0")[0]
    ps = V.compile_hlsl("void main() { discard; }", target="ps_5_0")[0]
    return {"vs": V.strip_to_core(vs), "ps": V.strip_to_core(ps)}


def material(stock_material, name):
    """The stock world-panel material with m_shaderName = <name>.vfx (KV3 v5 / LZ4 DATA block)."""
    old, new = b"pbr.vfx", name.encode() + b".vfx"
    o, n = [(o, n) for c, o, n in _blocks(stock_material) if c == "DATA"][0]
    d = stock_material[o:o + n]
    h = dict(zip(_HN, struct.unpack_from("<%dI" % len(_HN), d, 20)))
    assert h["comp"] == 1
    B = LZ.decompress(d[120:120 + h["z1"]], uncompressed_size=h["u1"])
    assert B.count(old + b"\0") == 1
    c1 = h["c1"]
    e4 = B[_al(c1, 4):_al(c1, 4) + 4 * h["c4"]]
    o8 = _al(_al(c1, 4) + 4 * h["c4"], 8)
    e8 = B[o8:o8 + 8 * h["c8"]]
    body = B[:c1].replace(old + b"\0", new + b"\0")
    nb = bytearray(body)
    nb += b"\0" * (_al(len(nb), 4) - len(nb)) + e4
    nb += b"\0" * (_al(len(nb), 8) - len(nb)) + e8
    z = LZ.compress(bytes(nb), mode="high_compression", compression=12, store_size=False)
    hd = bytearray(d[:120])
    for k, v in (("c1", len(body)), ("u1", len(nb)), ("z1", len(z)), ("utotal", len(nb) + h["u2"]), ("ctotal", len(z) + h["z2"])):
        struct.pack_into("<I", hd, 20 + 4 * _HN.index(k), v)
    return _swap_data(stock_material, bytes(hd) + z + d[120 + h["z1"]:])


def plan(sh, stage, want=OUR_FEATURES):
    """(entries to patch, entries to keep stock) for a stage."""
    want = set(want) & set(sh.names)
    patch = sh.select(want, modes=False)
    keep = sh.select(want, modes=True)
    assert len(patch) == 1, (stage, patch)
    return patch, {k: v for k, v in keep.items() if k not in patch}


def build(k=QUAD, name=NAME, shrink=True, hide_from=HIDE_FROM, files=None, report=None):
    """{path in the VPK: bytes}: the private shader (features, vs, ps, empty .ini) and the material that names it.

    k = how many times (across, down) the vertex shader grows the quad. shrink=False keeps every other frame byte
    for byte. report = a dict that receives what was patched."""
    files = files or stock()
    zdict = V.load_dictionary()[0]
    stub = stubs() if shrink else None
    out = {"shaders/vfx/%s.ini" % name: b"", "shaders/vfx/%s_pc_50_features.vcs" % name: files[FEATURES],
           MATERIAL: material(files[MATERIAL], name)}
    info = report if report is not None else {}
    for stage, path in STAGES.items():
        sh = Vcs(files[path], zdict)
        patch, keep = plan(sh, stage)
        rows = []
        for entry, ids in patch.items():
            old = sh.blobs(entry)
            if stage == "vs":
                new = [patch_vs(b, k) for b in old]
            else:
                new = [patch_ps(b, texture_register(sh, ids[0], j), hide_from) for j, b in enumerate(old)]
            sh.new[entry] = sh.make_frame(new)
            rows.append((entry, ids, old, new))
        stubbed = 0
        if shrink:
            made = {}
            for entry, e in enumerate(sh.entries):
                if entry in patch or entry in keep:
                    continue
                n = len(e["m_offs"]) - 1
                if n not in made:
                    made[n] = sh.make_frame([stub[stage]] * n)
                sh.new[entry] = made[n]
                stubbed += 1
        data = sh.build()
        out["shaders/vfx/%s_pc_50_%s.vcs" % (name, stage)] = data
        info[stage] = {"patched": rows, "kept": keep, "stubbed": stubbed, "stock": sh, "bytes": data}
    return out


def export(outdir=VENDOR):
    """Writes the window build (shrunk, DX11 and Vulkan) and manifest.json: sha256 of every file and of the stock inputs."""
    import canvas_vulkan
    files, vulkan = stock(), canvas_vulkan.stock_vulkan()
    out = {**build(files=files), **canvas_vulkan.build_vulkan(files=vulkan)}
    source = {**STOCK_VPK, **{p: canvas_vulkan.VPK for p in vulkan}}
    files = {**files, **vulkan}
    sha = lambda d: hashlib.sha256(d).hexdigest()
    with open(GAME + "citadel/steam.inf", encoding="utf-8-sig") as f:
        client = next(int(line.split("=")[1]) for line in f if line.startswith("ClientVersion="))
    manifest = {
        "regenerate": COMMAND,
        "clientVersion": client,
        "build": {"shader": NAME, "window": WINDOW, "quadGrowth": list(QUAD), "sharpFilterMaxTexels": MAX_TEXELS,
                  "shrink": True, "platform": "DX11 pc_50, Vulkan vulkan_50"},
        "files": [{"path": p, "size": len(d), "sha256": sha(d)} for p, d in sorted(out.items())],
        "stock": [{"vpk": source[p], "path": p, "size": len(d), "sha256": sha(d)} for p, d in sorted(files.items())],
    }
    for path, data in out.items():
        target = os.path.join(outdir, *path.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "wb") as f:
            f.write(data)
    with open(os.path.join(outdir, ".gitattributes"), "w", newline="\n") as f:
        f.write("# Compiled game files: no line-ending conversion (vendor/** is text eol=lf one level up).\n"
                "* -text\n")
    with open(os.path.join(outdir, "manifest.json"), "w", newline="\n") as f:
        f.write(json.dumps(manifest, indent=2) + "\n")
    return manifest


def main(argv):
    """export [dir], or the offline self-check. Returns the exit code."""
    if argv[:1] == ["export"]:
        for f in export(*argv[1:2])["files"]:
            print("%9d  %s  %s" % (f["size"], f["sha256"][:16], f["path"]))
        return 0
    import canvas_checks
    return 0 if canvas_checks.selftest() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

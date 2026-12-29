"""The private copy of pbr.vfx for the HP overlay's world panel (DX11; canvas_vulkan.py is the Vulkan half), and the
export of vendor/canvas-shader/.

The shader source is canvas_window.hlsl, one for both APIs. The vertex shader reads the marker the script draws into
the canvas and draws one rectangle around every region; the pixel shader puts the regions at their places. fxc builds
the two parts and they are spliced into Valve's bytecode; the vertex shader also gets the canvas in its resource
table. Nothing is written under the game folder; the stock files are read from its VPKs.

    python canvas_shader.py export [dir]    write the DX11 and Vulkan files and manifest.json (default: vendor/canvas-shader)
    python canvas_shader.py                 the offline self-check (canvas_checks.py, D3D11 WARP, Windows)

Needs lz4 and zstandard (the self-check also numpy and Pillow), an installed game, and
detailed_postgame/scripts/shader/vcs_tool.py; export also needs the tools canvas_vulkan.py names.

    files = build()                  the DX11 half of what ships: {path in the VPK: bytes}
    marker(regions, code, body=...)  the block colours of a marker: what the script draws

Marker (settings/window.json; canvas css px): blocks of size x size css in one line, left edge and centre line
marker.left / marker.line, four levels a channel (0, 85, 170, 255), 6 bits a block, red low. Blocks 0..2: white and
the greys 170 and 85; 3, 4: regions - 1 | scale code << 3 | version << 9; 5, 6: a 12-bit check of the head and region
blocks; then marker.region blocks a region: X + origin | (Y + origin) << 11 | stretch << 22, and x / 2 | y / 2 << 7
| w / 2 << 14 | h / 2 << 21. (X, Y) is the place on the screen, (x, y, w, h) the source; scale s = 1 + code /
scaleSteps, the region is w * s * (1 + stretch / stretchSteps) css wide; hiddenCode draws nothing. The first region
is on top. Without a valid marker the picture is stock.
"""
import collections, ctypes as C, hashlib, json, os, re, struct, sys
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
PROJECT = os.path.normpath(os.path.join(HERE, "..", ".."))
WINDOW_FILE = os.path.join(PROJECT, "settings", "window.json")
HLSL = os.path.join(HERE, "canvas_window.hlsl")
SOURCES = ("canvas_window.hlsl", "canvas_shader.py", "canvas_vulkan.py")     # what the manifest pins
CHECKED = SOURCES + ("canvas_checks.py", "canvas_twins.py")                   # what a full run of the checks covers


def read_window():
    with open(WINDOW_FILE, encoding="utf-8") as f:
        return json.load(f)


WINDOW = read_window()                               # the window contract, shared with the script and stylesheets
CANVAS = tuple(map(float, WINDOW["canvas"]))
MARK, REGIONS = WINDOW["marker"], WINDOW["regions"]
MARK_X0, MARK_Y, MARK_SIZE = float(MARK["left"]), float(MARK["line"]), float(MARK["size"])
SCALE_STEPS, HIDDEN_CODE, VERSION = float(WINDOW["scaleSteps"]), int(WINDOW["hiddenCode"]), int(WINDOW["version"])
ORIGIN, STRETCH_STEPS = int(REGIONS["origin"]), int(REGIONS["stretchSteps"])
HEIGHT_BIAS, BODY_STEP = int(WINDOW["body"]["heightBias"]), int(WINDOW["body"]["bodyStep"])      # units
LEAST_SCALE, MOST_SCALE = float(WINDOW["body"]["leastScale"]), float(WINDOW["body"]["mostScale"])  # of a hero's column
DEGREE = 0.017453292519943295
NEAR_SCALE = float(WINDOW["body"]["nearScale"])     # a point nearer than the panel is magnified at most this much
FOLLOW = {name: float(value) * (DEGREE if name in ("leanMost", "leanFull", "leanNone") else 1)     # how a group follows its hero, in radians
          for name, value in WINDOW["follow"].items()}
MODES = WINDOW["modes"]                              # name -> the value of a region's mode block
# What the block layout fixes: 3 bits of region count and eight interpolator slots, 11 bits a place, 4 a stretch, the
# head's version, check and body blocks, the 54 bits and the mode block of a region, and every block on the canvas.
assert REGIONS["most"] == 8 and ORIGIN == 1024 and STRETCH_STEPS == 16 and MARK["head"] == 11 and MARK["region"] == 10
assert MARK_X0 + MARK_SIZE * (MARK["head"] + MARK["region"] * REGIONS["most"]) <= CANVAS[0]
assert 0 < VERSION < 8 and 0 <= HIDDEN_CODE < 64 and 0 < LEAST_SCALE <= 1 <= MOST_SCALE
assert MODES == {"plain": 0, "header": 1, "left": 2, "right": 3}
MAX_TEXELS = 2.0        # the sharp filter runs while a screen pixel spans at most this many canvas texels per axis
NAME = "hpv3_canvas"
VENDOR = os.path.join(PROJECT, "vendor", "canvas-shader")
COMMAND = "python hp_colors_rewrite_v3/research/canvas-shader/canvas_shader.py export"
STOCK_VPK = {FEATURES: "citadel/shaders_pc_dir.vpk", STAGES["vs"]: "citadel/shaders_pc_dir.vpk",
             STAGES["ps"]: "citadel/shaders_pc_dir.vpk", MATERIAL: "citadel/pak01_dir.vpk"}


def marker(regions, code=0, version=VERSION, body=(0, 0, 0, 0)):
    """[(r, g, b) levels 0..3] of every block of a marker, left to right. regions = 1..8 of (X, Y, x, y, w, h, stretch
    [, mode]): place on the screen, source in the canvas (even css), stretch code, a value of MODES (none: plain).
    body = (HT, W, D, H) as canvas_window.hlsl names them; H a multiple of BODY_STEP."""
    assert 1 <= len(regions) <= REGIONS["most"] and 0 <= code < 64 and 0 <= version < 8
    HT, W, D, H = body
    fixed = [HT + HEIGHT_BIAS, W, D, H // BODY_STEP]
    assert not H % BODY_STEP and all(0 <= v < 64 for v in fixed), body
    blocks = []
    for X, Y, x, y, w, h, stretch, *rest in regions:
        mode, = rest or [MODES["plain"]]
        assert -ORIGIN <= X < ORIGIN and -ORIGIN <= Y < ORIGIN and 0 <= stretch < STRETCH_STEPS, (X, Y, stretch)
        assert all(0 <= v < 256 and not v % REGIONS["grid"] for v in (x, y, w, h)), (x, y, w, h)
        assert mode in MODES.values(), mode
        bits = (X + ORIGIN) | (Y + ORIGIN) << 11 | stretch << 22
        bits |= (x // 2 | y // 2 << 7 | w // 2 << 14 | h // 2 << 21) << 26
        blocks += [bits >> 6 * k & 63 for k in range(MARK["region"] - 1)] + [mode]
    head = (len(regions) - 1) | code << 3 | version << 9
    checked, check = [head & 63, head >> 6] + fixed + blocks, 0
    for v in checked:                                  # the check's order: blocks 3, 4, then 7 onwards
        check = (check * 5 + v + 1) & 4095
    level = lambda v: (v & 3, v >> 2 & 3, v >> 4 & 3)
    symbols = checked[:2] + [check & 63, check >> 6] + checked[2:]
    return [(3, 3, 3), (2, 2, 2), (1, 1, 1)] + [level(v) for v in symbols]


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
    """{path: bytes} of the stock files the DX11 build starts from."""
    sh, pak = Vpk(GAME + "citadel/shaders_pc_dir.vpk"), Vpk(GAME + "citadel/pak01_dir.vpk")
    out = {p: sh.read(p) for p in (FEATURES, *STAGES.values())}
    out[MATERIAL] = pak.read(MATERIAL)
    return out


# ---- KV3 v5 (the DATA block of a .vcs): read with the position of every number, byte string and field type ------------
_HN = ["comp", "dict_frame", "c1", "c4", "c8", "ctypes", "cobj_arr", "utotal", "ctotal", "blocks", "blobbytes", "c2",
       "sizeblk", "u1", "z1", "u2", "z2", "c1b", "c2b", "c4b", "c8b", "unk13", "objb", "arrb", "unk16"]
_CONSTANT_INT = {0: 26, 1: 27}      # KV3 types that are the integer itself


class Int(int):
    pos = None          # (buffer 1 or 2, offset, struct format)


class Blob(bytes):
    pos = 0             # offset in the binary-blob buffer


class Obj(dict):
    """A KV3 object that remembers, for each field, where its type byte is in buffer 2."""

    def __init__(s):
        super().__init__()
        s.typepos = {}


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
                r = Obj()
                for _ in range(next(lengths)):
                    k = take(st, 4, "<i")[0]
                    key = strs[k] if k != -1 else ""
                    r.typepos[key] = types[0]
                    r[key] = val(rtype(), st, other)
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

    def set_constant(s, obj, key, value):
        """Changes a field that is stored as the constant 0 or 1: the value is its type byte."""
        p, b = obj.typepos[key], bytearray(s.b2)
        assert b[p] & 0x3F == _CONSTANT_INT[int(obj[key])], (key, b[p])
        b[p] = b[p] & ~0x3F | _CONSTANT_INT[value]
        s.b2 = bytes(b)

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
        s.new = {}          # entry -> (frame, m_offs, m_hash)
        s.extra = []        # [(Int, value)]: changes of the combo tables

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
        marker_, usize, csize = struct.unpack_from("<iII", fr, 0)
        assert marker_ == -3 and csize + 12 == len(fr) and usize == off[-1], (k, marker_, usize, csize, len(fr))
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
        ints, hashes, body, at = list(s.extra), [], bytearray(), {}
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


# ---- the resource tables of a patched static combo ----------------------------------------------------------------------
def rename_in_place(kv, old, new, donor):
    """Renames old -> new (not longer); the freed bytes lengthen the unused name `donor`, so no offset moves."""
    b, o, n, d = kv.b1, old + b"\0", new + b"\0", donor + b"\0"
    assert b.count(o) == 1 and b.count(d) == 1 and len(n) <= len(o)
    kv.b1 = b.replace(o, n).replace(d, donor + b"_" * (len(o) - len(n)) + b"\0")
    assert len(kv.b1) == len(b)


def variable(sh, name, combo_id=None):
    """(index, description) of the first variable of a .vcs with this name; combo_id: of the one this static combo uses
    (a name can have several descriptions)."""
    V_ = sh.kv.root["m_variableDescriptionArray"]
    found = [k for k, v in enumerate(V_) if v["m_szName"] == name]
    if combo_id is not None:
        used = {int(x) >> 16 & 0xFFF for x in sh.combos[sh.ids.index(combo_id)]["m_dynamicComboVars"]}
        found = [k for k in found if k in used]
        assert len(found) == 1, (name, combo_id, found)
    assert found, name
    return found[0], V_[found[0]]


def combo_rows(sc, change):
    """[(Int, value)] that rewrite every dynamic combo's variable list (rows share lists) of static combo `sc` by
    change(list, first constant) -> (list, first constant)."""
    arr, new, at, ints = sc["m_dynamicComboVars"], [], {}, []
    for r in sc["m_dynamicComboVarsRef"]:
        s0, n0, f0 = (int(r[k]) for k in ("m_indexAndRegisterOffsetStart", "m_indexAndRegisterOffsetCount", "m_nFirstConstantElement"))
        L, f1 = change([int(x) for x in arr[s0:s0 + n0]], f0)
        L = tuple(L)
        if L not in at:
            at[L] = len(new)
            new += L
        ints += [(r["m_indexAndRegisterOffsetStart"], at[L]), (r["m_indexAndRegisterOffsetCount"], len(L)),
                 (r["m_nFirstConstantElement"], f1)]
    assert len(new) <= len(arr), (len(new), len(arr))
    return ints + [(arr[i], x) for i, x in enumerate(new)]


VERTEX_TEX = 4                      # t register of the canvas in every vertex blob (stock uses t0..t3)


def bind_canvas(sh, combo_id, like, reg=VERTEX_TEX):
    """Puts the material's colour texture (`like`: the pixel shader's description of g_tColor) into the resource table
    of a vertex static combo at t<reg>: the unused g_tJitterMask becomes g_tColor and joins every variable list. The
    combined list m_allVars keeps its length: the unused g_vTexCoord2ScaleByModelOrigin leaves it."""
    V_ = sh.kv.root["m_variableDescriptionArray"]
    k, var = variable(sh, "g_tJitterMask")
    rename_in_place(sh.kv, b"g_tJitterMask", b"g_tColor", b"g_tNprOutlineMask")
    fields = ("m_nContextStateAffectedByVariable", "m_nTypeSpecificBits", "m_outputTextureFormat")
    ints = [(var[f], int(like[f])) for f in fields]
    sc, entry = sh.combos[sh.ids.index(combo_id)], k << 16 | reg
    kind = lambda x: int(V_[x >> 16]["m_registerType"])

    def row(L, first_constant):
        c = next(i for i, x in enumerate(L) if kind(x) != 4)
        assert not any(x & 0xFFFF == reg for x in L[:c])
        return L[:c] + [entry] + L[c:], first_constant + 1
    ints += combo_rows(sc, row)
    every = sc["m_allVars"]
    A = [int(x) for x in every["m_indexAndRegisterOffsetArray"]]
    i = next(i for i, x in enumerate(A) if kind(x) == 4)
    drop = max(j for j, x in enumerate(A) if V_[x >> 16]["m_szName"] == "g_vTexCoord2ScaleByModelOrigin")
    B = A[:i] + [entry] + A[i:drop] + A[drop + 1:]
    ints += [(every["m_indexAndRegisterOffsetArray"][j], x) for j, x in enumerate(B)]
    ints.append((every["m_nFirstConstantElement"], int(every["m_nFirstConstantElement"]) + 1))
    sh.extra += ints


# ---- DXBC shader tokens ------------------------------------------------------------------------------------------------
_C = {"x": 0, "y": 1, "z": 2, "w": 3}
DCL_RESOURCE, DCL_INPUT, DCL_INPUT_PS, DCL_OUTPUT, DCL_TEMPS, DCL_STRUCTURED = 88, 95, 98, 101, 104, 162
ADD, MAD, MUL, DCL_CONSTANT_BUFFER = 0, 50, 56, 89
DP4, ENDIF, ENDLOOP, ENDSWITCH, IF, LOOP, SWITCH, LD_STRUCTURED = 17, 21, 22, 23, 31, 48, 76, 167
MOV, MOVC, RET, RETC, SAMPLE = 54, 55, 62, 63, 69
NZ = 0x40000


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


def imm(*v):
    v = (list(v) * 4)[:4] if len(v) == 1 else (list(v) + [0, 0, 0])[:4]
    f32 = lambda x: struct.unpack("<I", struct.pack("<f", x))[0]
    return [0x00004002] + [x & 0xFFFFFFFF if isinstance(x, int) else f32(x) for x in v]


def op(code, *operands, flags=0):
    body = [t for o in operands for t in o]
    return [code | flags | ((1 + len(body)) << 24)] + body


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


def _operands(w, i, ln):
    """[(token, operand kind, index dimensions, first index token or None)] of the instruction at i."""
    j, ext, found = i + 1, w[i] >> 31, []
    while ext:
        ext = w[j] >> 31
        j += 1
    while j < i + ln:
        j = _operand(w, j, found)
    assert j == i + ln, ("operand walk", w[i] & 0x7FF)
    return found


def reroute_inputs(w, regs):
    """Make every read of input register v# in code (not declarations) read temp regs[#]; returns a count a register."""
    hits = collections.Counter()
    for i, code, ln in walk(w):
        if is_dcl(code):
            continue
        for at, kind, dims, first in _operands(w, i, ln):
            if kind == 1 and dims == 1 and first is not None and w[first] in regs:
                hits[w[first]] += 1
                w[at] &= ~(0xFF << 12)
                w[first] = regs[w[first]]
    return hits


def _replace_sample(w, tex, take, instead):
    """After the one `sample` of texture `tex`: the result is temp `instead` (with the resource's swizzle) when temp
    take.x is set."""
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
    dest, resource = w[ends[0]:ends[1]], w[ends[2]:ends[3]]
    swizzled = [0x00100006 | (resource[0] & 0xFF0), instead]
    after = op(MOVC, list(dest), src(take, "xxxx"), swizzled, src(dest[1]))
    return w[:i + ln] + after + w[i + ln:]


def shex(blob):
    d = dict(V.dxbc_chunks(blob))["SHEX"]
    return list(struct.unpack("<%dI" % (len(d) // 4), d))


def instruction_count(blob):
    return sum(not is_dcl(c) for _, c, _ in walk(shex(blob)))


def signature(blob, chunk):
    """[(semantic, index, component type, register, mask, read/write mask)] of ISGN or OSGN."""
    d = dict(V.dxbc_chunks(blob))[chunk]
    out = []
    for k in range(struct.unpack_from("<I", d, 0)[0]):
        name, index, _, kind, reg, mask, rw = struct.unpack_from("<IIIIIBB", d, 8 + 24 * k)
        out.append((d[name:d.index(b"\0", name)].decode(), index, kind, reg, mask, rw))
    return out


# ---- the parts of canvas_window.hlsl, spliced into Valve's bytecode ---------------------------------------------------
# The parts' interpolators: o10..o15 / v10..v15. The motion-vector variants fill o5..o9 (TEXCOORD7, TEXCOORD8, position
# and clip distance), so both the register and the semantic index start above them.
REGISTER = 10
SEMANTIC = 9                        # TEXCOORD9..14
KINDS = (3, 3, 3, 3, 1, 1)          # their component types: four float4 (linear), two uint4 (flat)


def defines(part):
    """The numbers both compilers give canvas_window.hlsl."""
    num = lambda x: repr(float(x))
    return {"CANVAS_W": num(CANVAS[0]), "CANVAS_H": num(CANVAS[1]), "MARK_X0": num(MARK_X0), "MARK_Y": num(MARK_Y),
            "MARK_SIZE": num(MARK_SIZE), "HEAD": str(MARK["head"]), "REGION": str(MARK["region"]), "VERSION": str(VERSION),
            "SCALE_STEPS": num(SCALE_STEPS), "HIDDEN_CODE": str(HIDDEN_CODE), "ORIGIN": str(ORIGIN),
            "GRID": num(REGIONS["grid"]), "STRETCH_STEPS": num(STRETCH_STEPS), "MAX_TEXELS": num(MAX_TEXELS),
            "HEIGHT_BIAS": num(HEIGHT_BIAS), "BODY_STEP": num(BODY_STEP),
            "LEAST_SCALE": num(LEAST_SCALE), "MOST_SCALE": num(MOST_SCALE),
            "NEAR_SCALE": num(NEAR_SCALE), **{re.sub("(?=[A-Z])", "_", name).upper(): num(value) for name, value in FOLLOW.items()}, "PART_" + part: "1",
            **{"MODE_" + re.sub("(?=[A-Z])", "_", name).upper(): str(value) for name, value in MODES.items()}}


def compile_part(part):
    """DXBC of a part, by fxc: "VERTEX" as a vertex shader, "PIXEL" as a pixel shader."""
    with open(HLSL, encoding="ascii") as f:
        text = f.read()
    extra = {"DXBC_VERTEX": "1"} if part == "VERTEX" else {}
    return V.compile_hlsl(text, target="vs_5_0" if part == "VERTEX" else "ps_5_0", defines={**defines(part), **extra})[0]


def splice(part, base, inputs, outputs, tex):
    """A compiled part as tokens for another shader: its temps start at `base`; inputs/outputs {register: (operand
    kind, register)}, kind 0 temp, 1 input, 2 output; its one texture becomes t<tex>. Returns (tokens, temps used)."""
    w, temps, code = shex(part), 0, []
    for i, c, ln in walk(w):
        if c == DCL_TEMPS:
            temps = w[i + 1]
        if is_dcl(c):
            assert c in (88, 95, 96, 98, 101, 103, 104, 106), ("declaration", c)
            continue
        if c == RET:
            assert i + ln == len(w), "return inside"
            continue
        t = w[i:i + ln]
        for at, kind, dims, first in _operands(t, 0, ln):
            if kind == 0:
                t[first] += base
            elif kind in (1, 2):
                k, r = (inputs if kind == 1 else outputs)[t[first]]
                t[at], t[first] = t[at] & ~(0xFF << 12) | k << 12, r
            elif kind == 7:
                assert t[first] == 0
                t[first] = tex
            else:
                assert kind in (13, 14), ("operand kind", kind)
        code += t
    return code, temps


def add_elements(data, rw):
    """A signature chunk with the parts' TEXCOORDs at their registers."""
    n = struct.unpack_from("<I", data, 0)[0]
    els = [list(struct.unpack_from("<IIIIIBBH", data, 8 + 24 * k)) for k in range(n)]
    names = [data[e[0]:data.index(b"\0", e[0])].decode() for e in els]
    assert all(e[4] < REGISTER for e in els), "the parts' registers are taken"
    assert not any(n == "TEXCOORD" and SEMANTIC <= e[1] < SEMANTIC + len(KINDS) for n, e in zip(names, els)), "semantics taken"
    els += [[0, SEMANTIC + k, 0, kind, REGISTER + k, 0xF, rw, 0] for k, kind in enumerate(KINDS)]
    names += ["TEXCOORD"] * len(KINDS)
    base, pool, at = 8 + 24 * len(els), b"", {}
    for s in names:
        if s not in at:
            at[s] = base + len(pool)
            pool += s.encode() + b"\0"
    pool += b"\xab" * (-len(pool) % 4)
    out = struct.pack("<II", len(els), 8)
    for e, s in zip(els, names):
        out += struct.pack("<IIIIIBBH", at[s], *e[1:])
    return out + pool


def _widen(data, mask, rw):
    """Signature chunk with the masks of TEXCOORD0 (register 0, xyz) widened."""
    d = bytearray(data)
    for k in range(struct.unpack_from("<I", d, 0)[0]):
        p = 8 + 24 * k
        name, index, _, _, reg = struct.unpack_from("<IIIII", d, p)
        if d[name:d.index(b"\0", name)] == b"TEXCOORD" and index == 0:
            assert reg == 0 and d[p + 20] == 0x7, (reg, d[p + 20])
            d[p + 20], d[p + 21] = mask, rw
            return bytes(d)
    raise KeyError("TEXCOORD0")


def _rebuild(blob, chunk, signature_of, tokens_of):
    out = []
    for cc, d in V.dxbc_chunks(blob):
        if cc == chunk:
            d = signature_of(d)
        elif cc == "SHEX":
            w = tokens_of(list(struct.unpack("<%dI" % (len(d) // 4), d)))
            w[1] = len(w)
            d = struct.pack("<%dI" % len(w), *w)
        out.append((cc, d))
    return V.dxbc_build(out)


def _declare(w, dcl_code, new):
    """Widens the declaration of register 0 from xyz to xyzw and adds the declarations `new` before dcl_temps."""
    widened = 0
    for i, c, _ in walk(w):
        if c == dcl_code and w[i + 2] == 0:
            assert (w[i + 1] >> 4) & 0xF == 0x7, hex(w[i + 1])
            w[i + 1] |= 0x80
            widened += 1
    assert widened == 1
    at = next(i for i, c, _ in walk(w) if c == DCL_TEMPS)
    return w[:at] + new + w[at:]


def _temps(w):
    return next(w[i + 1] for i, c, _ in walk(w) if c == DCL_TEMPS)


def _set_temps(w, n):
    for i, c, _ in walk(w):
        if c == DCL_TEMPS:
            w[i + 1] = n


def object_rows(w):
    """(token index after the load, [temp of row x, y, z], temp of the world position): where the stock code loads the
    quad's object-to-world matrix, three rows of 16 bytes of the 48-byte transform buffer t0, and transforms the position
    by them."""
    assert any(c == DCL_STRUCTURED and w[i + 2:i + 4] == [0, 48] for i, c, _ in walk(w)), "no 48-byte structures at t0"

    def operands(i, count):
        j, ext = i + 1, w[i] >> 31
        while ext:
            ext = w[j] >> 31
            j += 1
        out = []
        for _ in range(count):
            end = _operand(w, j, [])
            out.append(w[j:end])
            j = end
        return out
    code = [(i, c, ln) for i, c, ln in walk(w) if not is_dcl(c)]
    loads = [k for k, (i, c, _) in enumerate(code) if c == LD_STRUCTURED and operands(i, 4)[3][1] == 0
             and (operands(i, 4)[3][0] >> 12) & 0xFF == 7]
    first = loads[0]
    assert loads[:3] == [first, first + 1, first + 2], "the first transform is not loaded in one piece"
    rows, index = [], operands(code[first][0], 4)[1]
    for row, k in enumerate(loads[:3]):
        dest, at, offset, resource = operands(code[k][0], 4)
        assert dest[0] == 0x001000F2 and at == index and offset == [0x00004001, 16 * row] and resource[0] == 0x00107E46, \
            ("transform row", row, dest, at, offset, resource)
        rows.append(dest[1])
    assert len(set(rows)) == 3, rows
    before = code[:first]
    assert sum(c in (IF, LOOP, SWITCH) for _, c, _ in before) == sum(c in (ENDIF, ENDLOOP, ENDSWITCH) for _, c, _ in before), \
        "the transform is loaded inside a branch"
    assert not any(kind == 1 and w[at] in (0, 1) for i, _, ln in code[:first + 3] for _, kind, _, at in _operands(w, i, ln)
                   if at is not None), "position or uv read before the transform"
    # mov rP.xyz, v0 ... dp4 r?.x, row x, rP (then y, z): the rows are the position's object-to-world matrix
    after = code[first + 3:]
    position = {operands(i, 2)[0][1] for i, c, _ in after if c == MOV and operands(i, 2)[0][0] == 0x00100072
                and operands(i, 2)[1][1:] == [0] and (operands(i, 2)[1][0] >> 12) & 0xFF == 1}
    world = set()
    for row, temp in enumerate(rows):
        for i, c, ln in after:
            found = operands(i, 3) if c == DP4 else None
            if found and found[1] == [0x00100E46, temp] and found[2][1] in position and found[0][0] == 0x00100002 | (1 << row) << 4:
                world.add(found[0][1])
                break
            written = _operands(w, i, ln)[:1]
            assert not any(kind == 0 and at is not None and w[at] == temp for _, kind, _, at in written), \
                ("transform row overwritten before the position uses it", row)
        else:
            raise AssertionError(("the position is not transformed by row", row))
    assert len(world) == 1, ("world position", world)
    i, _, ln = code[first + 2]
    return i + ln, rows, world.pop()


# cb1 = PerViewConstantBuffer_t: g_matWorldToProjection (four columns) and g_vWorldToCameraOffset, at these registers
VIEW = (0, 1, 2, 3, 24)
VIEW_LAYOUT = (r"cbuffer PerViewConstantBuffer_t\s*\n// \{[^}]*?float4x4 g_matWorldToProjection;\s*// Offset:\s+0 Size:\s+64"
               r"[^}]*?float4 g_vWorldToCameraOffset;\s*// Offset:\s+384 Size:\s+16")


def view_constants(blob, w, world):
    """Asserts that this blob keeps the two view constants where the part reads them: by name in its reflection, and by
    use - SV_Position is the world position in `world` plus cb1[24], times the columns cb1[0..3]."""
    text = V.disassemble(blob)
    assert re.search(VIEW_LAYOUT, text) and re.search(r"PerViewConstantBuffer_t\s+cbuffer\s+NA\s+NA\s+cb1\b", text), \
        "the per-view constant buffer is not laid out as expected"
    assert any(c == DCL_CONSTANT_BUFFER and w[i + 2:i + 4] and w[i + 2] == 1 and w[i + 3] > max(VIEW) for i, c, _ in walk(w)), \
        "cb1 is declared too short"
    out = [reg for name, _, _, reg, _, _ in signature(blob, "OSGN") if name == "SV_Position"]
    assert len(out) == 1, "SV_Position"
    code = [(i, c, ln, _operands(w, i, ln)) for i, c, ln in walk(w) if not is_dcl(c)]

    def constant(found):
        return [w[at + 1] for _, kind, dims, at in found if kind == 8 and dims == 2 and at is not None and w[at] == 1]
    # add rS, r<world>, cb1[24]
    sums = [k for k, (i, c, ln, found) in enumerate(code) if c == ADD and constant(found) == [24]
            and any(kind == 0 and w[at] == world for _, kind, _, at in found[1:])]
    assert sums, "the world position is not offset by cb1[24]"
    first = sums[0]
    offset_sum = w[code[first][3][0][3]]
    # mul/mad with cb1[k] and rS.kkkk for each column, the last of them writing SV_Position
    used, last = {}, None
    for i, c, ln, found in code[first + 1:]:
        column = constant(found)
        if c in (MUL, MAD) and len(column) == 1 and column[0] < 4:
            scalar = [token for token, kind, _, at in found[1:] if kind == 0 and w[at] == offset_sum]
            if scalar and column[0] not in used:
                used[column[0]] = (w[scalar[0]] >> 4) & 0xFF
                last = found[0]
                if len(used) == 4:
                    break
    assert used == {0: 0x00, 1: 0x55, 2: 0xAA, 3: 0xFF} and last[1] == 2 and w[last[3]] == out[0], \
        ("SV_Position is not world-to-projection from cb1[0..3]", used, last)


def patch_vs(blob, part, tex=VERTEX_TEX):
    """Part VERTEX inside the stock code, right after it has loaded the quad's object-to-world matrix: the stock code
    reads the part's position and uv instead of its own inputs; o0.w = the flag, o10..o15 = the regions. The part also
    gets the matrix and the view constants. The D_CS_VERTEX_ANIMATION blobs never read the vertex position (a compute
    shader supplies it), which a world-panel quad cannot use: they only write flag 0 and zeros."""
    def tokens(w):
        base = _temps(w)
        reads = reroute_inputs(list(w), {0: 0})[0]
        for i, c, _ in walk(w):
            if c == DCL_RESOURCE or c in (161, 162):
                assert w[i + 2] != tex, "t%d is taken" % tex
            if c == DCL_INPUT and w[i + 2] == 1 and reads:
                assert (w[i + 1] >> 4) & 0xF == 0x3, "the uv input is not float2"
        w = _declare(w, DCL_OUTPUT, [t for k in range(len(KINDS)) for t in (0x03000065, 0x001020F2, REGISTER + k)])
        first = next(i for i, c, _ in walk(w) if not is_dcl(c))
        if not reads:
            zeros = op(MOV, odst(0, "w"), imm(0.0))
            for k in range(len(KINDS)):
                zeros += op(MOV, odst(REGISTER + k, "xyzw"), imm(0, 0, 0, 0))
            return w[:first] + zeros + w[first:]
        place, spot, view = base, base + 1, base + 2
        load_end, rows, world = object_rows(w)
        view_constants(blob, w, world)
        # the part's inputs: position, uv, the three rows as loaded, the view constants in temps
        code, n = splice(part, view + len(VIEW), {0: (1, 0), 1: (1, 1), **{2 + k: (0, row) for k, row in enumerate(rows)},
                                                  **{5 + k: (0, view + k) for k in range(len(VIEW))}},
                         {0: (0, place), 1: (0, spot), **{2 + k: (2, REGISTER + k) for k in range(len(KINDS))}}, tex)
        code = [t for k, element in enumerate(VIEW) for t in op(MOV, dst(view + k, "xyzw"), [0x00208E46, 1, element])] + code
        hits = reroute_inputs(w, {0: place, 1: spot})
        assert hits[0] and hits[1]
        w = w[:load_end] + code + op(MOV, odst(0, "w"), src(place, "wwww")) + w[load_end:]
        _set_temps(w, view + len(VIEW) + n)
        # the canvas: dcl_resource_texture2d (float) t<tex>, after the other resources
        at = max(i + ln for i, c, ln in walk(w) if c in (DCL_RESOURCE, 161, 162))
        return w[:at] + [0x04001858, 0x00107000, tex, 0x00005555] + w[at:]
    return _rebuild(blob, "OSGN", lambda d: add_elements(_widen(d, 0xF, 0), 0), tokens)


def patch_ps(blob, tex, part):
    """tex = the t# of g_tColor in this blob. Part PIXEL in front of the stock code: where it says so, the stock code
    samples at the part's uv and the g_tColor sample is the part's colour; a pixel with nothing is discarded and returns."""
    def tokens(w):
        base = _temps(w)
        assert any(c == DCL_RESOURCE and w[i + 2] == tex and (w[i] >> 11) & 0x1F == 3 for i, c, _ in walk(w)), "no Texture2D at t%d" % tex
        dcls = []
        for k, kind in enumerate(KINDS):                    # dcl_input_ps linear / constant v#.xyzw
            dcls += [0x03001062 if kind == 3 else 0x03000862, 0x001010F2, REGISTER + k]
        w = _declare(w, DCL_INPUT_PS, dcls)
        first = next(i for i, c, _ in walk(w) if not is_dcl(c))
        colour, spot, uv = base, base + 1, base + 2
        code, n = splice(part, base + 3, {0: (1, 1), 1: (1, 0), **{2 + k: (1, REGISTER + k) for k in range(len(KINDS))}},
                         {0: (0, colour), 1: (0, spot)}, tex)
        hits = reroute_inputs(w, {1: uv})
        assert hits[1] >= 3, hits
        w = _replace_sample(w, tex, spot, colour)
        code += op(MOV, dst(uv, "xyzw"), vin(1, "xyzw"))
        code += op(MOVC, dst(uv, "xy"), src(spot, "xxxx"), src(spot, "yzyy"), vin(1, "xyxx"))
        code += op(RETC, one(spot, "w"), flags=NZ)
        w = w[:first] + code + w[first:]
        _set_temps(w, base + 3 + n)
        return w
    return _rebuild(blob, "ISGN", lambda d: add_elements(_widen(d, 0xF, 0xF), 0xF), tokens)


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


def colour_variable(sh):
    """The pixel shader's description of g_tColor, in the static combos our material uses."""
    ids = next(iter(plan(sh, "ps")[0].values()))
    found = [variable(sh, "g_tColor", i) for i in ids]
    assert len({k for k, _ in found}) == 1, found
    return found[0][1]


def build(name=NAME, shrink=True, files=None, report=None):
    """{path in the VPK: bytes}: the private DX11 shader (features, vs, ps, empty .ini) and the material that names it.

    shrink=False keeps every other frame byte for byte. report = a dict that receives what was patched."""
    files = files or stock()
    zdict = V.load_dictionary()[0]
    stub = stubs() if shrink else None
    out = {"shaders/vfx/%s.ini" % name: b"", "shaders/vfx/%s_pc_50_features.vcs" % name: files[FEATURES],
           MATERIAL: material(files[MATERIAL], name)}
    info = report if report is not None else {}
    parts = {"vs": compile_part("VERTEX"), "ps": compile_part("PIXEL")}
    shaders = {stage: Vcs(files[path], zdict) for stage, path in STAGES.items()}
    colour = colour_variable(shaders["ps"])
    for stage, sh in shaders.items():
        patch, keep = plan(sh, stage)
        rows = []
        for entry, ids in patch.items():
            old = sh.blobs(entry)
            if stage == "vs":
                new = [patch_vs(b, parts[stage]) for b in old]
                assert len(ids) == 1, ids
                bind_canvas(sh, ids[0], colour)
            else:
                new = [patch_ps(b, texture_register(sh, ids[0], j), parts[stage]) for j, b in enumerate(old)]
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


def source_hashes(names=SOURCES):
    """What the export was made from, besides window.json: sha256 of each source with LF line ends."""
    out = []
    for name in names:
        with open(os.path.join(HERE, name), "rb") as f:
            data = f.read().replace(b"\r\n", b"\n")
        out.append({"path": os.path.relpath(os.path.join(HERE, name), PROJECT).replace("\\", "/"),
                    "sha256": hashlib.sha256(data).hexdigest()})
    return out


def export(outdir=VENDOR):
    """Writes the window build (shrunk, DX11 and Vulkan) and manifest.json: sha256 of every file, of the sources and of
    the stock inputs."""
    import canvas_vulkan
    sources = source_hashes()
    files, vulkan = stock(), canvas_vulkan.stock_vulkan()
    out = {**build(files=files), **canvas_vulkan.build_vulkan(files=vulkan)}
    source = {**STOCK_VPK, **{p: canvas_vulkan.VPK for p in vulkan}}
    files = {**files, **vulkan}
    sha = lambda d: hashlib.sha256(d).hexdigest()
    with open(GAME + "citadel/steam.inf", encoding="utf-8-sig") as f:
        client = next(int(line.split("=")[1]) for line in f if line.startswith("ClientVersion="))
    assert read_window() == WINDOW and source_hashes() == sources, "window.json or a source changed during the export"
    manifest = {
        "regenerate": COMMAND,
        "clientVersion": client,
        "build": {"shader": NAME, "window": WINDOW, "sharpFilterMaxTexels": MAX_TEXELS, "shrink": True,
                  "platform": "DX11 pc_50, Vulkan vulkan_50", "sources": sources},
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
    before = source_hashes(CHECKED)
    if not canvas_checks.selftest():
        return 1
    assert read_window() == WINDOW and source_hashes(CHECKED) == before, "window.json or a source changed during the checks"
    with open(os.path.join(HERE, "checked.json"), "w", encoding="ascii", newline="\n") as f:    # tests/canvas-shader.test.js reads it
        f.write(json.dumps({"window": WINDOW, "sources": before}, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

"""The Vulkan half of the private canvas shader (canvas_shader.py holds the DX11 half, the contract and the export).

The logic is canvas_window.hlsl. DXC compiles each part to SPIR-V; link() adds it to Valve's module as one function:
its inputs and outputs become private variables, its texture becomes the module's own g_tColor, and types and
constants the module already has are shared. The rest of Valve's module, its bindings and the binding metadata after
it stay as they are.

    files = build_vulkan()      {path in the VPK: bytes}

Needs DXC (vcs_tool.DXC_URL, in .tmp/dxc) and SPIRV-Tools (spirv-as, spirv-dis, spirv-val; environment variable
SPIRV_TOOLS or .tmp/vk/spirv_tools/install/bin).
"""
import os
import re
import struct
import subprocess
import tempfile

import zstandard as Z

import canvas_shader as C

DICT_ID = 0x255DF362                # the zstd dictionary of the Vulkan files, also in materialsystem2.dll
VPK = "citadel/shaders_vulkan_dir.vpk"
FEATURES = "shaders/vfx/pbr_vulkan_50_features.vcs"
STAGES = {"vs": "shaders/vfx/pbr_vulkan_50_vs.vcs", "ps": "shaders/vfx/pbr_vulkan_50_ps.vcs"}
FLAG_LOCATION = 8                   # Valve's vertex shaders write locations 0..7
ROOT = os.path.normpath(os.path.join(C.HERE, "..", "..", ".."))
TOOLS = os.environ.get("SPIRV_TOOLS") or os.path.join(ROOT, ".tmp", "vk", "spirv_tools", "install", "bin")
DXC = os.environ.get("DXC") or os.path.join(ROOT, ".tmp", "dxc", "bin", "x64", "dxc.exe")
HLSL = os.path.join(C.HERE, "canvas_window.hlsl")
MAGIC = b"\x03\x02\x23\x07"


class VcsVulkan(C.Vcs):
    """C.Vcs with the Vulkan frame marker (-5). A blob is uint32 version 6, uint32 size, the SPIR-V, metadata."""
    MARKER = -5

    def blobs(s, k):
        fr, off = s.frame(k), [int(x) for x in s.entries[k]["m_offs"]]
        marker, usize, csize = struct.unpack_from("<iII", fr, 0)
        assert marker == s.MARKER and csize + 12 == len(fr) and usize == off[-1], (k, marker, usize, csize, len(fr))
        data = Z.ZstdDecompressor(dict_data=s.zdict).decompress(fr[12:], max_output_size=usize)
        return [data[off[j]:off[j + 1]] for j in range(len(off) - 1)]

    def make_frame(s, blobs):
        frame, offs, hashes = super().make_frame(blobs)
        return struct.pack("<i", s.MARKER) + frame[4:], offs, hashes


def spirv_of(blob):
    version, size = struct.unpack_from("<II", blob, 0)
    assert version == 6 and blob[8:12] == MAGIC and 8 + size <= len(blob), (version, size, len(blob))
    return blob[8:8 + size]


def with_spirv(blob, spv):
    return struct.pack("<II", 6, len(spv)) + spv + blob[8 + len(spirv_of(blob)):]


# ---- tools -------------------------------------------------------------------------------------------------------------
def _run(args):
    r = subprocess.run(args, capture_output=True, encoding="utf-8", errors="replace")
    return r.returncode, r.stdout + r.stderr


def _tool(name, data, *args, suffix=".spv", out=None):
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, "in" + suffix), os.path.join(tmp, "out")
        with open(src, "wb") as f:
            f.write(data)
        code, text = _run([os.path.join(TOOLS, name), *args, src] + (["-o", dst] if out else []))
        if code:
            raise RuntimeError("%s: %s" % (name, text[:1500]))
        if out:
            with open(dst, "rb") as f:
                return f.read()
        return text


def disassemble(spv):
    text = _tool("spirv-dis", spv, "--raw-id", "--no-indent", "--no-header", out=True).decode()
    return [line for line in text.replace("\r\n", "\n").split("\n") if line.strip()]


def assemble(lines):
    return _tool("spirv-as", "\n".join(lines).encode(), "--target-env", "vulkan1.2", "--preserve-numeric-ids",
                 suffix=".asm", out=True)


def validate(spv):
    """Raises unless the module is valid Vulkan 1.2 (Valve's own modules need the scalar block layout option)."""
    _tool("spirv-val", spv, "--target-env", "vulkan1.2", "--scalar-block-layout")


def compile_part(part, **defines):
    if not os.path.isfile(DXC):
        raise SystemExit("dxc.exe not found at %s: extract %s there or set DXC" % (DXC, C.V.DXC_URL))
    num = lambda x: repr(float(x))
    values = {"CANVAS_W": num(C.CANVAS[0]), "CANVAS_H": num(C.CANVAS[1]), "MARK_X0": num(C.MARK_X0),
              "MARK_Y": num(C.MARK_Y), "SCALE_STEPS": num(C.SCALE_STEPS), "HIDDEN_CODE": num(C.HIDDEN_CODE), "HIDE_FROM": num(C.HIDE_FROM), "QUAD_X": num(C.QUAD[0]),
              "QUAD_Y": num(C.QUAD[1]), "MAX_TEXELS": num(C.MAX_TEXELS), "PART_" + part: "1", **defines}
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "s.spv")
        args = [DXC, "-spirv", "-T", "ps_6_0", "-E", "main", "-HV", "2021", "-fspv-target-env=vulkan1.2", "-O3"]
        for k, v in values.items():
            args += ["-D", "%s=%s" % (k, v)]
        code, text = _run(args + ["-Fo", out, HLSL])
        if code:
            raise RuntimeError("dxc: " + text[:1500])
        with open(out, "rb") as f:
            return f.read()


# ---- linking -----------------------------------------------------------------------------------------------------------
ID = re.compile(r"%(\d+)")


class Module:
    """A stock module as lines of assembly with numeric ids."""

    def __init__(s, spv):
        s.spv, s.lines = spv, disassemble(spv)
        s.next = max(int(x) for line in s.lines for x in ID.findall(line)) + 1
        s.shared = {}
        for line in s.lines[:s.first_function()]:
            left, _, right = line.partition(" = ")
            if right and re.match(r"Op(Type|Constant|ExtInstImport)", right):
                s.shared.setdefault(right, left)

    def first_function(s):
        return next(i for i, line in enumerate(s.lines) if " = OpFunction " in line)

    def fresh(s):
        s.next += 1
        return "%%%d" % (s.next - 1)

    def index(s, pattern):
        """The one line that matches."""
        hits = [i for i, line in enumerate(s.lines) if re.search(pattern, line)]
        assert len(hits) == 1, (pattern, len(hits))
        return hits[0]

    def definition(s, name):
        return s.lines[s.index("^%s = " % re.escape(name))].partition(" = ")[2]

    def declare(s, right):
        """The id of a type, constant or variable; variables are always new, the others are shared."""
        if right in s.shared:
            return s.shared[right]
        name = s.fresh()
        s.lines.insert(s.first_function(), "%s = %s" % (name, right))
        if not right.startswith("OpVariable"):
            s.shared[right] = name
        return name

    def private(s, kind):
        """(new private variable, its value type) for "v2float", "v3float", "v4float" or "float"."""
        f = s.declare("OpTypeFloat 32")
        t = f if kind == "float" else s.declare("OpTypeVector %s %s" % (f, kind[1]))
        v = s.declare("OpVariable %s Private" % s.declare("OpTypePointer Private %s" % t))
        s.interface(v)
        return v, t

    def interface(s, v):
        i = s.index("^OpEntryPoint ")
        s.lines[i] += " " + v

    def link(s, part, names, texture=()):
        """Adds the part as a function. names = {the part's semantic: private variable}; texture = (code lines that
        end in the image pointer, its id): every load of the part's `canvas` runs them. Returns the function's id."""
        lines = disassemble(part)
        first = next(i for i, line in enumerate(lines) if " = OpFunction " in line)
        ids, canvas, entry = {}, None, None
        for line in lines[:first]:
            m = re.match(r'OpName (%\d+) "(?:in\.var\.|out\.var\.)?(\w+)"', line)
            if m and m.group(2) in names:
                ids[m.group(1)] = names[m.group(2)]
            elif m and m.group(2) == "canvas":
                canvas = m.group(1)
            if line.startswith("OpCapability ") and line not in s.lines:
                s.lines.insert(0, line)
            if line.startswith("OpEntryPoint "):
                entry = line.split()[2]
            assert not line.startswith("OpExtension"), line
        assert len(ids) == len(names) and (canvas is None) == (not texture), (names, ids, canvas)

        def rename(text):
            def one(m):
                if m.group(0) not in ids:
                    ids[m.group(0)] = s.fresh()
                return ids[m.group(0)]
            return ID.sub(one, text)

        for line in lines[:first]:
            left, _, right = line.partition(" = ")
            if not right or left in ids or left == canvas:
                continue
            if re.match(r"OpTypePointer UniformConstant ", right):
                continue
            right = re.sub(r"^(OpTypePointer|OpVariable %\d+) (Input|Output)\b", r"\1 Private", right)
            assert re.match(r"Op(Type|Constant|ExtInstImport|TypePointer Private|Undef|Variable %\d+ Private)", right), line
            right = rename(right)
            ids[left] = s.declare(right)
            if right.startswith("OpVariable"):
                s.interface(ids[left])
        for line in lines[first:]:
            m = re.match(r"(%%\d+) = OpLoad (%%\d+) %s$" % re.escape(canvas or "-"), line)
            if m:
                image, kind = rename(m.group(1)), rename(m.group(2))
                local = {}
                for code in texture[0]:
                    left = code.partition(" = ")[0]
                    local[left] = s.fresh()
                    s.lines.append(ID.sub(lambda x: local.get(x.group(0), x.group(0)), code))
                s.lines.append("%s = OpLoad %s %s" % (image, kind, local[texture[1]]))
            else:
                assert not canvas or canvas not in ID.sub(lambda x: x.group(0) + " ", line).split(), line
                s.lines.append(rename(line))
        return ids[entry]

    def call(s, function):
        return "%s = OpFunctionCall %s %s" % (s.fresh(), s.declare("OpTypeVoid"), function)

    def load(s, kind, v):
        """(code, id)"""
        name = s.fresh()
        return "%s = OpLoad %s %s" % (name, kind, v), name

    def finish(s):
        spv = assemble(s.lines)
        validate(spv)
        return spv


def _variable(m, location, storage):
    """(id, value type) of the variable at a location, or None."""
    for line in m.lines:
        hit = re.match(r"OpDecorate (%%\d+) Location %d$" % location, line)
        if hit:
            right = m.definition(hit.group(1)).split()
            if right[0] == "OpVariable" and right[2] == storage:
                return hit.group(1), m.definition(right[1]).split()[2]
    return None


def patch_vs(spv, part):
    """The vertex shader: part GROW on the position and the uv, and the flag at FLAG_LOCATION. The
    D_CS_VERTEX_ANIMATION variants do not read a position: they only write flag 0 (as on DX11)."""
    m = Module(spv)
    number = m.declare("OpTypeFloat 32")
    flag = m.declare("OpVariable %s Output" % m.declare("OpTypePointer Output %s" % number))
    m.interface(flag)
    m.lines.insert(m.index(r"^OpDecorate %\d+ BuiltIn Position$|^OpMemberDecorate %\d+ 0 BuiltIn Position$"),
                   "OpDecorate %s Location %d" % (flag, FLAG_LOCATION))
    assert not any(re.search(r"Location ([89]|1\d)$", line) for line in m.lines if flag + " " not in line)
    pos, uv = _variable(m, 0, "Input"), _variable(m, 1, "Input")
    v3, v2 = m.declare("OpTypeVector %s 3" % number), m.declare("OpTypeVector %s 2" % number)
    store = lambda value: "OpStore %s %s" % (flag, value)
    if pos is None:
        zero = m.declare("OpConstant %s 0" % number)
        m.lines.insert(m.index("^OpReturn$"), store(zero))
        return m.finish()
    assert pos[1] == v3 and uv[1] == v2, (pos, uv)
    (a, _), (b, _), (c, v4), (d, _) = m.private("v3float"), m.private("v2float"), m.private("v4float"), m.private("v4float")
    f = m.link(part, {"A": a, "B": b, "SV_Target0": c, "SV_Target1": d})
    code = []
    for source, kind, target in ((pos[0], v3, a), (uv[0], v2, b)):
        line, value = m.load(kind, source)
        code += [line, "OpStore %s %s" % (target, value)]
    code.append(m.call(f))
    line, whole = m.load(v4, c)
    w = m.fresh()
    code += [line, "%s = OpCompositeExtract %s %s 3" % (w, number, whole), store(w)]
    for (source, kind), out, parts in ((pos, c, "0 1 2"), (uv, d, "0 1")):
        i = m.index(r"OpLoad %s %s$" % (kind, source))
        name = m.lines[i].partition(" = ")[0]
        line, whole = m.load(v4, out)
        m.lines[i:i + 1] = [line, "%s = OpVectorShuffle %s %s %s %s" % (name, kind, whole, whole, parts)]
    i = next(j for j in range(m.first_function(), len(m.lines)) if " = OpLabel" in m.lines[j]) + 1
    while " = OpVariable " in m.lines[i]:
        i += 1
    m.lines[i:i] = code
    return m.finish()


def _colour_read(m, member):
    """(line of the image load's access chain, line of the sample, uv id) of the one g_tColor sample: the read whose
    index into the bindless image array is member `member` of the material's constants."""
    index = m.shared["OpConstant %s %d" % (m.shared["OpTypeInt 32 0"], member)]
    found = []
    for i, line in enumerate(m.lines):
        hit = re.match(r"%\d+ = OpImageSampleImplicitLod %\d+ (%\d+) (%\d+) None$", line)
        if not hit:
            continue
        image = m.definition(m.definition(hit.group(1)).split()[2]).split()[2]       # sampled image -> image -> pointer
        chain = m.definition(image).split()                                         # OpAccessChain type array index
        pointer = m.definition(chain[3]).split()[2]                                  # OpLoad uint pointer
        source = m.definition(pointer).split()                                      # OpAccessChain type block member
        if m.definition(source[2]).endswith(" Uniform") and source[3] == index \
                and re.search(r"OpDecorate %s Binding 0$" % source[2], "\n".join(m.lines), re.M):
            found.append((image, i, hit.group(2), pointer, chain, source, m.definition(chain[3])))
    assert len(found) == 1, found
    return found[0]


def patch_ps(spv, window, cubic, member):
    """The pixel shader: part WINDOW on the interpolated uv (the module loads it once), and part CUBIC on the result
    of its one g_tColor sample."""
    m = Module(spv)
    number = m.declare("OpTypeFloat 32")
    image, _, uv_id, pointer, chain, source, index_load = _colour_read(m, member)
    # the image pointer again, for the functions: member pointer, index, element pointer
    texture = (["%s = %s" % (pointer, " ".join(source)), "%s = %s" % (chain[3], index_load),
                "%s = %s" % (image, " ".join(chain))], image)
    flag = m.declare("OpVariable %s Input" % m.declare("OpTypePointer Input %s" % number))
    m.interface(flag)
    uv, v4 = _variable(m, 1, "Input")
    m.lines.insert(m.index(r"^OpDecorate %s Location 1$" % uv), "OpDecorate %s Location %d" % (flag, FLAG_LOCATION))
    assert m.definition(v4) == "OpTypeVector %s 4" % number
    v2 = m.declare("OpTypeVector %s 2" % number)
    (a, _), (b, _), (out, _), (sharp, _) = m.private("v4float"), m.private("float"), m.private("v4float"), m.private("v4float")
    (stock, _), (at, _), (colour, _) = m.private("v4float"), m.private("v2float"), m.private("v4float")
    fw = m.link(window, {"A": a, "B": b, "SV_Target0": out, "SV_Target1": sharp}, texture)
    fc = m.link(cubic, {"A": stock, "B": at, "C": sharp, "SV_Target0": colour}, texture)
    # the uv
    i = m.index(r"OpLoad %s %s$" % (v4, uv))
    name = m.lines[i].partition(" = ")[0]
    l0, x0 = m.load(v4, uv)
    l1, x1 = m.load(number, flag)
    m.lines[i:i + 1] = [l0, "OpStore %s %s" % (a, x0), l1, "OpStore %s %s" % (b, x1), m.call(fw),
                        "%s = OpLoad %s %s" % (name, v4, out)]
    # the sample
    i = _colour_read(m, member)[1]
    name = m.lines[i].partition(" = ")[0]
    raw = m.fresh()
    m.lines[i:i + 1] = [m.lines[i].replace(name + " = ", raw + " = ", 1), "OpStore %s %s" % (stock, raw),
                        "OpStore %s %s" % (at, uv_id), m.call(fc), "%s = OpLoad %s %s" % (name, v4, colour)]
    assert m.definition(uv_id).startswith("OpVectorShuffle %s " % v2)
    return m.finish()


def _member(sh, combo_id, blob_index):
    """The member of the material's constants that holds g_tColor's index. The variable table numbers the constants in
    dwords from 0x2D (g_tColor 0x33 is member 6)."""
    return C.texture_register(sh, combo_id, blob_index) - 0x2D


# ---- build -------------------------------------------------------------------------------------------------------------
def stock_vulkan():
    vpk = C.Vpk(C.GAME + VPK)
    return {p: vpk.read(p) for p in (FEATURES, *STAGES.values())}


def build_vulkan(name=C.NAME, shrink=True, files=None, report=None):
    """{path in the VPK: bytes}: features, vertex and pixel shader. shrink: every variant the canvas does not use gets
    the smallest variant of its stage (Valve's own code, never drawn here)."""
    files = files or stock_vulkan()
    zdict = C.V.load_dictionary(dict_id=DICT_ID)[0]
    grow, window, cubic = (compile_part(p) for p in ("GROW", "WINDOW", "CUBIC"))
    out = {"shaders/vfx/%s_vulkan_50_features.vcs" % name: files[FEATURES]}
    for stage, path in STAGES.items():
        sh = VcsVulkan(files[path], zdict)
        patch, keep = C.plan(sh, stage)
        rows = []
        for entry, ids in patch.items():
            old = sh.blobs(entry)
            new = []
            for j, blob in enumerate(old):
                spv = spirv_of(blob)
                spv = patch_vs(spv, grow) if stage == "vs" else patch_ps(spv, window, cubic, _member(sh, ids[0], j))
                new.append(with_spirv(blob, spv))
            sh.new[entry] = sh.make_frame(new)
            rows.append((entry, ids, old, new))
        if shrink:
            small, made = None, {}
            others = [k for k in range(len(sh.entries)) if k not in patch and k not in keep]
            for k in sorted(others, key=lambda k: int(sh.entries[k]["m_nSize"]))[:12]:
                for blob in sh.blobs(k):
                    small = blob if small is None or len(blob) < len(small) else small
            for k in others:
                n = len(sh.entries[k]["m_offs"]) - 1
                if n not in made:
                    made[n] = sh.make_frame([small] * n)
                sh.new[k] = made[n]
        out["shaders/vfx/%s_vulkan_50_%s.vcs" % (name, stage)] = data = sh.build()
        if report is not None:
            report[stage] = {"patched": rows, "kept": keep, "stock": sh, "bytes": data}
    return out

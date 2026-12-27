"""The Vulkan half of the private canvas shader (canvas_shader.py holds the DX11 half, the contract and the export).

The logic is canvas_window.hlsl, the same source as DX11. DXC compiles each part to SPIR-V; link() adds it to Valve's
module as one function: its inputs and outputs become private variables, its texture the shader's own g_tColor, and
types and constants the module already has are shared. The vertex module also gets the bindless image table, and the
vertex resource tables and binding metadata say so. The rest of Valve's module and metadata stays as it is.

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
LOCATION = 8                        # the parts' interpolators: 8 the flag, 9..14 the regions (stock uses 0..7)
LOCATIONS = range(LOCATION, LOCATION + 1 + len(C.KINDS))
IDX = 113                           # dword of the material's constants: the unused g_vTexCoord2ScaleByModelOrigin
BIND = 0x400F0010                   # variable table entry: set 4, the bindless Texture2D table
ROOT = os.path.normpath(os.path.join(C.HERE, "..", "..", ".."))
TOOLS = os.environ.get("SPIRV_TOOLS") or os.path.join(ROOT, ".tmp", "vk", "spirv_tools", "install", "bin")
DXC = os.environ.get("DXC") or os.path.join(ROOT, ".tmp", "dxc", "bin", "x64", "dxc.exe")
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


def tail_of(blob):
    """The binding metadata after the SPIR-V."""
    return blob[8 + len(spirv_of(blob)):]


def with_spirv(blob, spv, tail=None):
    return struct.pack("<II", 6, len(spv)) + spv + (tail_of(blob) if tail is None else tail)


def vk_tail(tail):
    """A vertex blob's metadata, saying that the module now uses the bindless image table (as Valve's textured vertex
    shader of static combo 10 does)."""
    t = bytearray(tail)
    p = bytes(t).rfind(bytes.fromhex("5c50542e0f"))
    assert p >= 85, "metadata layout changed"
    for at, value in ((-85, 0x80), (-76, 1), (-28, 1), (-24, 1)):
        assert t[p + at] == 0, ("metadata layout changed", at, t[p + at])
        t[p + at] = value
    return bytes(t)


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


def compile_part(part):
    """SPIR-V of a part, by DXC, as a pixel shader (both parts; link() only takes its function). HLSL 2018: the source's
    vector `?:` and `&&` are the fxc ones."""
    if not os.path.isfile(DXC):
        raise SystemExit("dxc.exe not found at %s: extract %s there or set DXC" % (DXC, C.V.DXC_URL))
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, "s.spv")
        args = [DXC, "-spirv", "-T", "ps_6_0", "-E", "main", "-HV", "2018", "-fspv-target-env=vulkan1.2", "-O3"]
        for k, v in C.defines(part).items():
            args += ["-D", "%s=%s" % (k, v)]
        code, text = _run(args + ["-Fo", out, C.HLSL])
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

    def entry_block(s):
        """(first line of the entry function's code after its variables, the line its first block ends at)."""
        entry = s.lines[s.index("^OpEntryPoint ")].split()[2]
        i = s.index("^%s = OpFunction " % re.escape(entry))
        i = next(j for j in range(i, len(s.lines)) if " = OpLabel" in s.lines[j]) + 1
        while " = OpVariable " in s.lines[i]:
            i += 1
        end = next(j for j in range(i, len(s.lines)) if re.match(r"Op(Branch|BranchConditional|Switch|Return|Kill)\b", s.lines[j]))
        return i, end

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

    def type(s, kind):
        """"float", "uint" or a vector of them such as "v4float"."""
        if kind.startswith("v"):
            return s.declare("OpTypeVector %s %s" % (s.type(kind[2:]), kind[1]))
        return s.declare({"float": "OpTypeFloat 32", "uint": "OpTypeInt 32 0", "bool": "OpTypeBool"}[kind])

    def variable(s, kind, storage):
        """A new variable of a type, listed in the entry point."""
        v = s.declare("OpVariable %s %s" % (s.declare("OpTypePointer %s %s" % (storage, s.type(kind))), storage))
        s.interface(v)
        return v

    def interface(s, v):
        i = s.index("^OpEntryPoint ")
        s.lines[i] += " " + v

    def locations(s, storage):
        """{location: variable} of the Input or Output variables."""
        out = {}
        for line in s.lines:
            hit = re.match(r"OpDecorate (%\d+) Location (\d+)$", line)
            if hit and s.definition(hit.group(1)).split()[2:3] == [storage]:
                out[int(hit.group(2))] = hit.group(1)
        return out

    def link(s, part, names, texture):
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
        assert len(ids) == len(names) and canvas, (names, ids, canvas)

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
            m = re.match(r"(%%\d+) = OpLoad (%%\d+) %s$" % re.escape(canvas), line)
            if m:
                image, kind = rename(m.group(1)), rename(m.group(2))
                local = {}
                for code in texture[0]:
                    local[code.partition(" = ")[0]] = s.fresh()
                    s.lines.append(ID.sub(lambda x: local.get(x.group(0), x.group(0)), code))
                s.lines.append("%s = OpLoad %s %s" % (image, kind, local[texture[1]]))
            else:
                assert canvas not in ID.sub(lambda x: x.group(0) + " ", line).split(), line
                s.lines.append(rename(line))
        return ids[entry]

    def call(s, function):
        return "%s = OpFunctionCall %s %s" % (s.fresh(), s.declare("OpTypeVoid"), function)

    def emit(s, code, kind, instruction):
        """Appends `id = instruction` of a result type to `code`; returns the id."""
        name = s.fresh()
        opcode, _, operands = instruction.partition(" ")
        code.append("%s = %s %s %s" % (name, opcode, s.type(kind), operands))
        return name

    def copy(s, code, kind, source, target):
        code.append("OpStore %s %s" % (target, s.emit(code, kind, "OpLoad %s" % source)))

    def finish(s):
        spv = assemble(s.lines)
        validate(spv)
        return spv


def _variable(m, location, storage):
    """(id, value type) of the variable at a location, or None."""
    v = m.locations(storage).get(location)
    return v and (v, m.definition(m.definition(v).split()[1]).split()[2])


def add_canvas_vk(m):
    """A vertex module gets the bindless image table (set 4, binding 46) and, in the material's constants, the canvas's
    index where the unused g_vTexCoord2ScaleByModelOrigin was (dword IDX; the stock code reads it as 0 instead).
    Returns link()'s texture."""
    constants = [v for v in (line.split()[1] for line in m.lines if re.match(r"OpDecorate %\d+ DescriptorSet 0$", line))
                 if "OpDecorate %s Binding 0" % v in m.lines and m.definition(v).endswith(" Uniform")]
    assert len(constants) == 1, constants
    block = constants[0]
    struct_ = m.definition(m.definition(block).split()[1]).split()[2]
    member = [int(x.split()[2]) for x in m.lines
              if x.startswith("OpMemberDecorate %s " % struct_) and x.endswith(" Offset %d" % (4 * IDX))]
    assert len(member) == 1, member
    member = member[0]
    u, v2f, image = m.type("uint"), m.type("v2float"), "OpTypeImage %s 2D 2 0 0 1 Unknown" % m.type("float")
    iu, ist = m.index("^%s = " % re.escape(u)), m.index("^%s = OpTypeStruct" % re.escape(struct_))
    if iu > ist:
        m.lines.insert(ist, m.lines.pop(iu))
        ist += 1
    parts = m.lines[ist].split(" ")
    assert member == len(parts) - 4 and parts[-1] == v2f, (member, parts)
    parts[-1] = u
    m.lines[ist] = " ".join(parts)
    chain = lambda c: r"OpAccessChain %%\d+ %s %s$" % (re.escape(block), re.escape(c))
    const = [c for c in (m.shared.get("OpConstant %s %d" % (m.shared.get(t, "-"), member))
                         for t in ("OpTypeInt 32 1", "OpTypeInt 32 0")) if c and any(re.search(chain(c), x) for x in m.lines)]
    assert len(const) == 1, const
    zero = m.declare("OpConstant %s 0" % m.type("float"))
    for x in [x for x in m.lines if re.search(chain(const[0]), x)]:
        n = x.split()[0]
        m.lines.remove(x)
        for i, y in enumerate(m.lines):
            if y.endswith("OpLoad %s %s" % (v2f, n)):
                m.lines[i] = "%s = OpCompositeConstruct %s %s %s" % (y.split()[0], v2f, zero, zero)
        assert not any(re.search(re.escape(n) + r"\b", y) for y in m.lines)
    img = m.declare(image)
    arr = m.declare("OpTypeArray %s %s" % (img, m.declare("OpConstant %s 65536" % u)))
    var = m.declare("OpVariable %s UniformConstant" % m.declare("OpTypePointer UniformConstant %s" % arr))
    m.interface(var)
    i = m.index(r"^OpDecorate %s DescriptorSet 0$" % re.escape(block))
    m.lines[i:i] = ["OpDecorate %s DescriptorSet 4" % var, "OpDecorate %s Binding 46" % var]
    pu, pi = m.declare("OpTypePointer Uniform %s" % u), m.declare("OpTypePointer UniformConstant %s" % img)
    a, b, c = m.fresh(), m.fresh(), m.fresh()
    return (["%s = OpAccessChain %s %s %s" % (a, pu, block, const[0]), "%s = OpLoad %s %s" % (b, u, a),
             "%s = OpAccessChain %s %s %s" % (c, pi, var, b)], c)


_KINDS = ["float"] + ["v4float" if k == 3 else "v4uint" for k in C.KINDS]      # of locations 8..14
_PRIVATE = ["v4float"] * 4 + ["v4uint"] * 2                                     # the parts' q0..q3, r0, r1


def _position_load(m, pos):
    """The id of the stock code's one load of the position input."""
    return m.lines[m.index(r"OpLoad %s %s$" % (pos[1], pos[0]))].partition(" = ")[0]


def _object_matrix(m, position):
    """(line of the load, id) of the object-to-world matrix the stock code transforms the position by: the first
    vector-times-matrix on (position, 1). It is a column-major float4 x 3 of the 48-byte transform buffer, so column k
    holds row k of the object-to-world matrix."""
    derived, matrix = {position}, None
    for line in m.lines[m.index("^%s = " % re.escape(position)) + 1:]:
        name, _, right = line.partition(" = ")
        words = right.split()
        if words[:1] in (["OpVectorShuffle"], ["OpCompositeConstruct"]) and derived & set(words[2:4]):
            derived.add(name)
        elif words[:1] == ["OpVectorTimesMatrix"] and words[2] in derived:
            matrix = words[3]
            break
    assert matrix, "the position is not multiplied by a matrix"
    load = m.definition(matrix).split()
    assert load[0] == "OpLoad" and m.definition(load[1]) == "OpTypeMatrix %s 3" % m.type("v4float"), load
    element = m.definition(m.definition(load[2]).split()[2]).split()          # OpAccessChain pointer buffer 0 i
    pointer = element[1]
    struct_id = m.definition(pointer).split()[2]
    assert m.definition(struct_id) == "OpTypeStruct %s" % load[1], m.definition(struct_id)
    for line in ("OpMemberDecorate %s 0 ColMajor" % struct_id, "OpMemberDecorate %s 0 MatrixStride 16" % struct_id,
                 "OpDecorate %s ArrayStride 48" % pointer):
        assert line in m.lines, line
    at = m.index("^%s = " % re.escape(matrix))
    merges = [hit.group(1) for hit in (re.match(r"Op(?:Selection|Loop)Merge (%\d+)", line) for line in m.lines[:at]) if hit]
    assert all(any(line == "%s = OpLabel" % label for line in m.lines[:at]) for label in merges), "loaded inside a branch"
    return at, matrix


def _view(m, object_matrix):
    """[(operands of an access chain, type)] of g_matWorldToProjection and g_vWorldToCameraOffset, traced back from the
    store of SV_Position: position = (world, 1) + offset, times the matrix, then y flipped; world = the object matrix
    on the position."""
    d = lambda i: m.definition(i).split()
    built = [line.split()[1] for line in m.lines if re.match(r"OpDecorate %\d+ BuiltIn Position$", line)]
    assert len(built) == 1, built
    value = m.lines[m.index(r"^OpStore %s %%" % built[0])].split()[2]
    while d(value)[0] == "OpCompositeInsert":                          # the y flip
        value = d(value)[3]
    assert d(value)[0] == "OpVectorTimesMatrix", d(value)
    _, _, vector, matrix = d(value)
    while d(vector)[0] == "OpVectorShuffle":
        vector = d(vector)[2]
    assert d(vector)[0] == "OpFAdd", d(vector)
    _, _, world, moved = d(vector)
    assert d(world)[0] == "OpCompositeConstruct" and d(d(world)[2])[0] == "OpVectorShuffle" \
        and d(d(d(world)[2])[2])[0] == "OpVectorTimesMatrix" and d(d(d(world)[2])[2])[3] == object_matrix, \
        "SV_Position is not made from the object matrix on the position"
    assert d(moved)[0] == "OpVectorTimesScalar", d(moved)
    four = m.type("v4float")
    out = []
    for load, offset, kind in ((d(matrix), 0, "OpTypeMatrix %s 4" % four), (d(d(moved)[2]), 384, None)):
        assert load[0] == "OpLoad" and (m.definition(load[1]) == kind if kind else load[1] == four), load
        chain = d(load[2])
        assert chain[0] == "OpAccessChain" and len(chain) == 4, chain
        _, pointer, variable, member = chain
        struct_id, number = d(d(variable)[1])[2], d(member)[2]
        decorated = ["Offset %d" % offset] + (["RowMajor", "MatrixStride 16"] if kind else [])
        for decoration in decorated:
            line = "OpMemberDecorate %s %s %s" % (struct_id, number, decoration)
            assert line in m.lines, "the per-view buffer is not laid out as expected: " + line
        out.append(((pointer, variable, member), load[1]))
    assert out[0][0][1] == out[1][0][1], "two buffers"
    return out


def patch_vs(spv, part):
    """The vertex shader: part VERTEX on the position, the uv, the object-to-world matrix and the view constants, right
    after the stock code has loaded the object matrix; its flag and regions at locations 8..14. The D_CS_VERTEX_ANIMATION
    variants do not read a position: they only write flag 0 and zeros. Returns (module, whether it reads the canvas)."""
    m = Module(spv)
    assert not set(LOCATIONS) & set(m.locations("Output")), "locations taken"
    outputs = [m.variable(kind, "Output") for kind in _KINDS]
    at = m.index(r"^OpDecorate %\d+ BuiltIn Position$|^OpMemberDecorate %\d+ 0 BuiltIn Position$")
    m.lines[at:at] = ["OpDecorate %s Location %d" % (v, LOCATION + k) for k, v in enumerate(outputs)]
    pos, uv = _variable(m, 0, "Input"), _variable(m, 1, "Input")
    if pos is None:
        zeros = [m.declare("OpConstant %s 0" % m.type("float"))] + [m.declare("OpConstantNull %s" % m.type(k)) for k in _KINDS[1:]]
        i = m.index("^OpReturn$")
        m.lines[i:i] = ["OpStore %s %s" % x for x in zip(outputs, zeros)]
        return m.finish(), False
    v2, v3 = m.type("v2float"), m.type("v3float")
    assert pos[1] == v3 and uv[1] == v2, (pos, uv)
    view = _view(m, _object_matrix(m, _position_load(m, pos))[1])
    texture = add_canvas_vk(m)
    a, b = m.variable("v3float", "Private"), m.variable("v2float", "Private")
    given = [m.variable("v4float", "Private") for _ in range(8)]        # the part's C..J
    results = [m.variable(kind, "Private") for kind in ["v4float", "v4float"] + _PRIVATE]
    function = m.link(part, {"A": a, "B": b, **dict(zip("CDEFGHIJ", given)),
                             **{"SV_Target%d" % k: v for k, v in enumerate(results)}}, texture)
    place, spot, regions = results[0], results[1], results[2:]
    # the stock code reads the part's position and uv
    reads = []
    for (source, kind), out, components in ((pos, place, "0 1 2"), (uv, spot, "0 1")):
        i = m.index(r"OpLoad %s %s$" % (kind, source))
        assert i >= m.entry_block()[0]
        name, code = m.lines[i].partition(" = ")[0], []
        reads.append(name)
        whole = m.emit(code, "v4float", "OpLoad %s" % out)
        m.lines[i:i + 1] = code + ["%s = OpVectorShuffle %s %s %s %s" % (name, kind, whole, whole, components)]
    _, matrix = _object_matrix(m, reads[0])
    code = []
    m.copy(code, "v3float", pos[0], a)
    m.copy(code, "v2float", uv[0], b)
    for k in range(3):                                       # column k of the object matrix is its row k
        code.append("OpStore %s %s" % (given[k], m.emit(code, "v4float", "OpCompositeExtract %s %d" % (matrix, k))))

    def load(chain, kind):
        pointer, value = m.fresh(), m.fresh()
        code.append("%s = OpAccessChain %s %s %s" % ((pointer,) + chain))
        code.append("%s = OpLoad %s %s" % (value, kind, pointer))
        return value
    projection, turned = load(*view[0]), m.fresh()
    code.append("%s = OpTranspose %s %s" % (turned, view[0][1], projection))     # its columns as DX11's cb1[0..3]
    for k in range(4):
        code.append("OpStore %s %s" % (given[3 + k], m.emit(code, "v4float", "OpCompositeExtract %s %d" % (turned, k))))
    code.append("OpStore %s %s" % (given[7], load(*view[1])))
    code.append(m.call(function))
    whole = m.emit(code, "v4float", "OpLoad %s" % place)
    code.append("OpStore %s %s" % (outputs[0], m.emit(code, "float", "OpCompositeExtract %s 3" % whole)))
    for kind, source, target in zip(_PRIVATE, regions, outputs[1:]):
        m.copy(code, kind, source, target)
    at, _ = _object_matrix(m, reads[0])                                 # the declarations above moved the lines
    assert all(m.index("^%s = " % re.escape(name)) > at for name in reads), "position or uv read before the transform"
    m.lines[at + 1:at + 1] = code
    return m.finish(), True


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


def patch_ps(spv, part, member):
    """The pixel shader: part PIXEL where the module loads its uv (once; its g_tColor sample follows, so derivatives are
    valid there). Where the part says so, the module samples at the part's uv and the result of its g_tColor sample is
    the part's colour; a pixel with nothing ends in the part (OpKill)."""
    m = Module(spv)
    image, _, uv_id, pointer, chain, source, index_load = _colour_read(m, member)
    # the image pointer again, for the function: member pointer, index, element pointer
    texture = (["%s = %s" % (pointer, " ".join(source)), "%s = %s" % (chain[3], index_load),
                "%s = %s" % (image, " ".join(chain))], image)
    assert not set(LOCATIONS) & set(m.locations("Input")), "locations taken"
    inputs = [m.variable(kind, "Input") for kind in _KINDS]
    uv, v4 = _variable(m, 1, "Input")
    assert v4 == m.type("v4float")
    at = m.index(r"^OpDecorate %s Location 1$" % uv)
    for k, (kind, v) in enumerate(zip(_KINDS, inputs)):
        m.lines[at:at] = ["OpDecorate %s Location %d" % (v, LOCATION + k)] + (["OpDecorate %s Flat" % v] if kind == "v4uint" else [])
    a, b = m.variable("v4float", "Private"), m.variable("v4float", "Private")
    regions = [m.variable(kind, "Private") for kind in _PRIVATE]
    colour, spot = m.variable("v4float", "Private"), m.variable("v4float", "Private")
    function = m.link(part, {"A": a, "B": b, **{"C%d" % k: v for k, v in enumerate(regions)},
                             "SV_Target0": colour, "SV_Target1": spot}, texture)
    zero = m.declare("OpConstant %s 0" % m.type("float"))
    # the uv
    i = m.index(r"OpLoad %s %s$" % (v4, uv))
    assert i < _colour_read(m, member)[1], "the sample comes before the uv"
    name, code = m.lines[i].partition(" = ")[0], []
    stock = m.emit(code, "v4float", "OpLoad %s" % uv)
    code.append("OpStore %s %s" % (a, stock))
    flag = m.emit(code, "float", "OpLoad %s" % inputs[0])
    code.append("OpStore %s %s" % (b, m.emit(code, "v4float", "OpCompositeConstruct %s %s %s %s" % (zero, zero, zero, flag))))
    for kind, source_, target in zip(_PRIVATE, inputs[1:], regions):
        m.copy(code, kind, source_, target)
    code.append(m.call(function))
    said = m.emit(code, "v4float", "OpLoad %s" % spot)
    code.append("%s = OpVectorShuffle %s %s %s 1 2 6 7" % (name, v4, said, stock))     # (spot.y, spot.z, uv.z, uv.w)
    m.lines[i:i + 1] = code
    # the sample
    i = _colour_read(m, member)[1]
    name = m.lines[i].partition(" = ")[0]
    raw, code = m.fresh(), [None]
    code[0] = m.lines[i].replace(name + " = ", raw + " = ", 1)
    said = m.emit(code, "v4float", "OpLoad %s" % spot)
    x = m.emit(code, "float", "OpCompositeExtract %s 0" % said)
    used = m.emit(code, "bool", "OpFOrdGreaterThan %s %s" % (x, m.declare("OpConstant %s 0.5" % m.type("float"))))
    used = m.emit(code, "v4bool", "OpCompositeConstruct %s %s %s %s" % (used, used, used, used))
    ours = m.emit(code, "v4float", "OpLoad %s" % colour)
    code.append("%s = OpSelect %s %s %s %s" % (name, v4, used, ours, raw))
    m.lines[i:i + 1] = code
    assert m.definition(uv_id).startswith("OpVectorShuffle %s " % m.type("v2float"))
    return m.finish()


def _member(sh, combo_id, blob_index):
    """The member of the material's constants that holds g_tColor's index. The variable table numbers the constants in
    dwords from 0x2D (g_tColor 0x33 is member 6)."""
    return C.texture_register(sh, combo_id, blob_index) - 0x2D


# ---- the resource tables of the vertex .vcs ------------------------------------------------------------------------------
def bind_canvas(sh, combo_id, like):
    """Puts the material's colour texture (`like`: the pixel shader's description of g_tColor) into the tables of a
    vertex static combo: g_tJitterMask becomes g_tColor at constant dword IDX, the bindless table is bound, and the
    combo's constant buffer is no longer static (the engine fills in the texture's index)."""
    V = sh.kv.root["m_variableDescriptionArray"]
    k, var = C.variable(sh, "g_tJitterMask")
    assert V[0xF]["m_szName"] == "g_bindless_Texture2D_float4"
    C.rename_in_place(sh.kv, b"g_tJitterMask", b"g_tColor", b"g_tNprOutlineMask")
    ints = [(var[f], int(like[f])) for f in ("m_nTypeSpecificBits", "m_outputTextureFormat")]
    name = lambda x: V[(x >> 16) & 0xFFF]["m_szName"]
    old = C.variable(sh, "g_vTexCoord2ScaleByModelOrigin")[0] << 16 | IDX

    def change(L, first_constant, combined=False):
        L = list(L)
        assert L.count(old) == 1
        L.remove(old)
        rest, consts = L[:first_constant], L[first_constant:]
        rest.insert(next(i for i, x in enumerate(rest) if name(x) == "PerViewConstantBuffer_t"), BIND)
        if combined:                                    # m_allVars keeps its length
            consts.remove(next(x for x in consts if name(x) == "g_vTexCoord2ScaleByModelU"))
        return rest + [k << 16 | IDX] + consts, first_constant + 1
    sc = sh.combos[sh.ids.index(combo_id)]
    ints += C.combo_rows(sc, change)
    every = sc["m_allVars"]
    A = [int(x) for x in every["m_indexAndRegisterOffsetArray"]]
    B, first_constant = change(A, int(every["m_nFirstConstantElement"]), True)
    assert len(A) == len(B)
    ints += [(every["m_indexAndRegisterOffsetArray"][j], x) for j, x in enumerate(B)]
    ints.append((every["m_nFirstConstantElement"], first_constant))
    sh.kv.set_constant(sc, "m_bStaticCB", 0)
    sh.extra += ints


# ---- build -------------------------------------------------------------------------------------------------------------
def stock_vulkan():
    vpk = C.Vpk(C.GAME + VPK)
    return {p: vpk.read(p) for p in (FEATURES, *STAGES.values())}


def build_vulkan(name=C.NAME, shrink=True, files=None, report=None):
    """{path in the VPK: bytes}: features, vertex and pixel shader. shrink: every variant the canvas does not use gets
    the smallest variant of its stage (Valve's own code, never drawn here)."""
    files = files or stock_vulkan()
    zdict = C.V.load_dictionary(dict_id=DICT_ID)[0]
    parts = {"vs": compile_part("VERTEX"), "ps": compile_part("PIXEL")}
    shaders = {stage: VcsVulkan(files[path], zdict) for stage, path in STAGES.items()}
    colour = C.colour_variable(shaders["ps"])
    out = {"shaders/vfx/%s_vulkan_50_features.vcs" % name: files[FEATURES]}
    for stage, sh in shaders.items():
        patch, keep = C.plan(sh, stage)
        rows = []
        for entry, ids in patch.items():
            old = sh.blobs(entry)
            new = []
            for j, blob in enumerate(old):
                if stage == "vs":
                    spv, reads = patch_vs(spirv_of(blob), parts[stage])
                    new.append(with_spirv(blob, spv, vk_tail(tail_of(blob)) if reads else None))
                else:
                    spv = patch_ps(spirv_of(blob), parts[stage], _member(sh, ids[0], j))
                    new.append(with_spirv(blob, spv))
            if stage == "vs":
                assert len(ids) == 1, ids
                bind_canvas(sh, ids[0], colour)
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

"""Read, patch and write the two Source 2 Panorama pixel-shader files: panorama_pc_50_ps.vcs (DX11, core/shaders_pc) and
panorama_vulkan_50_ps.vcs (Vulkan, core/shaders_vulkan).

Both (see docs/2026-12-19-panorama-custom-shader-research.md, "Build recipe"): a resource header (DATA + RED2), then an
int32 marker, uint32 uncompressed size, uint32 compressed size and one zstd frame compressed with one of Valve's
dictionaries, both inside game/bin/win64/materialsystem2.dll.
  DX11 (Vcs): marker -3, dictionary DID 0x2bc2fa87. The payload holds the DXBC blobs of the dynamic combos. Compiled
    with d3dcompiler_47 (ctypes), stripped, padded with a PRIV chunk to the stock size, DXBC checksum fixed.
  Vulkan (VcsVk): marker -5, dictionary DID 0x255df362; uint32 at offset 0 is the resource header's length. The payload
    is one record a dynamic combo, in the order of the DX11 blobs: uint32 version 6, uint32 SPIR-V size, the SPIR-V,
    binding metadata up to the next record. Compiled with DXC, padded with an OpSourceExtension to the stock size.

The Vulkan build needs dxc.exe (the DirectX Shader Compiler; d3dcompiler_47 writes no SPIR-V): extract DXC_URL below
into .tmp/dxc/ under the repository root, or set the environment variable DXC to the path of a dxc.exe.

After a game update that changes either stock file, see gen-replay-shader.py's docstring; a changed container shows
here as a missing dictionary, a wrong marker or record version, or a payload of another size.
"""
import ctypes, os, struct, subprocess, hashlib, tempfile
import zstandard

GAME = subprocess.run(["node", os.path.dirname(os.path.abspath(__file__)) + "/../../.." + "/tools/source2/where.js", "game"], capture_output=True, text=True, check=True).stdout.strip()
DLL = os.path.join(GAME, "bin", "win64", "materialsystem2.dll")
DICT_ID = 0x2BC2FA87        # DX11
VK_DICT_ID = 0x255DF362     # Vulkan


def read_combos(path=None):
    """{blob index: {"mode": D_DSTCOLOR_BLENDMODE, "tt": D_TEXTURETYPE, "blur": D_FAST_BLUR_SAMPLES}} from the
    Source2Viewer-CLI --shader_list_combos dump of the stock file (detailed_postgame/scripts/shader/stock_combos.txt)."""
    import re
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "stock_combos.txt")
    out = {}
    for line in open(path, encoding="utf-8").read().splitlines()[1:]:
        f = line.split("\t") + [""] * 6
        if not f[2].strip().isdigit():
            continue
        vals = {}
        for name, key in (("D_DSTCOLOR_BLENDMODE", "mode"), ("D_TEXTURETYPE", "tt"), ("D_FAST_BLUR_SAMPLES", "blur")):
            m = re.search(name + r"(=(\d+))?(?![A-Z_])", f[5])
            vals[key] = 0 if not m else int(m.group(2) or 1)
        out[int(f[2])] = vals
    return out


def load_dictionary(dll=DLL, dict_id=DICT_ID):
    data = open(dll, "rb").read()
    magic = b"\x37\xa4\x30\xec" + struct.pack("<I", dict_id)
    i = data.find(magic)
    if i < 0:
        raise RuntimeError(f"zstd dictionary 0x{dict_id:08x} not found in {dll}")
    return zstandard.ZstdCompressionDict(data[i:i + 65536]), i


class Vcs:
    def __init__(self, path, zdict):
        raw = open(path, "rb").read()
        self.path, self.raw, self.zdict = path, raw, zdict
        # the frame marker follows the resource; search for int32 -3
        self.hdr_len = raw.find(b"\xfd\xff\xff\xff", 32)
        usize, csize = struct.unpack_from("<II", raw, self.hdr_len + 4)
        self.usize, self.csize = usize, csize
        frame = raw[self.hdr_len + 12:self.hdr_len + 12 + csize]
        self.payload = zstandard.ZstdDecompressor(dict_data=zdict).decompress(frame, max_output_size=usize)
        assert len(self.payload) == usize, (len(self.payload), usize)
        self.tail = raw[self.hdr_len + 12 + csize:]

    def blobs(self):
        """[(offset, size)] of every DXBC blob in the payload, in order."""
        out, i, p = [], 0, self.payload
        while True:
            i = p.find(b"DXBC", i)
            if i < 0:
                return out
            size = struct.unpack_from("<I", p, i + 24)[0]
            out.append((i, size))
            i += size

    def frame_budget(self):
        """Compressed bytes the engine reads: DATA m_byteCodeData[0].m_nSize (6558 in build 6913) minus the 12-byte
        prefix. The resource ends at hdr_len and the frame data runs to the end of the stock file."""
        return len(self.raw) - self.hdr_len - 12

    def build(self, replace, keep_usize=True):
        """File bytes with blob i replaced by replace[i] (DXBC bytes). Keeps the uncompressed size and the file size
        of the stock file: the last replaced blob absorbs the slack as PRIV padding (zeros compress to nothing)."""
        blobs = [self.payload[o:o + s] for o, s in self.blobs()]
        new = [replace.get(i, b) for i, b in enumerate(blobs)]
        slack = self.usize - sum(len(b) for b in new) if keep_usize else 0
        if slack < 0:
            raise ValueError(f"payload {self.usize - slack} B exceeds stock {self.usize} B")
        last = max(replace)
        if slack:
            new[last] = pad_to(new[last], len(new[last]) + slack) if slack >= 12 else None
            if new[last] is None:
                raise ValueError("slack below 12 B; change a blob size")
        payload = b"".join(new)
        assert len(payload) == self.usize or not keep_usize
        frame = zstandard.ZstdCompressor(level=22, dict_data=self.zdict, write_content_size=True,
                                         write_dict_id=True, write_checksum=False).compress(payload)
        if len(frame) > self.frame_budget():
            raise ValueError(f"compressed frame {len(frame)} B exceeds the engine's {self.frame_budget()} B read")
        body = self.raw[:self.hdr_len] + struct.pack("<iII", -3, len(payload), len(frame)) + frame
        return body + b"\0" * (len(self.raw) - len(body)), len(frame)

    def pack(self, payload):
        """Bytes of a file with this payload; keeps the original file size if the frame fits (zero padded)."""
        frame = zstandard.ZstdCompressor(level=19, dict_data=self.zdict, write_content_size=True,
                                         write_dict_id=True, write_checksum=False).compress(payload)
        body = self.raw[:self.hdr_len] + struct.pack("<iII", -3, len(payload), len(frame)) + frame
        if len(body) <= len(self.raw):
            body += b"\0" * (len(self.raw) - len(body))
        return body


class VcsVk:
    """The Vulkan file, the counterpart of Vcs: records instead of DXBC blobs, and only their SPIR-V is replaced."""

    def __init__(self, path, zdict):
        raw = open(path, "rb").read()
        self.path, self.raw, self.zdict = path, raw, zdict
        self.hdr_len = struct.unpack_from("<I", raw, 0)[0]
        marker, self.usize, self.csize = struct.unpack_from("<iII", raw, self.hdr_len)
        if marker != -5:
            raise ValueError(f"marker {marker} after the {self.hdr_len} B header, not -5: {path}")
        frame = raw[self.hdr_len + 12:self.hdr_len + 12 + self.csize]
        self.payload = zstandard.ZstdDecompressor(dict_data=zdict).decompress(frame, max_output_size=self.usize)
        assert len(self.payload) == self.usize, (len(self.payload), self.usize)

    def records(self):
        """[(offset, size)] of every record's SPIR-V in the payload, in order."""
        out, i, p = [], 0, self.payload
        while True:
            i = p.find(b"\x03\x02\x23\x07", i)      # the SPIR-V magic, at record + 8
            if i < 0:
                return out
            version, size = struct.unpack_from("<II", p, i - 8)
            if version != 6:
                raise ValueError(f"record at {i - 8}: version {version}, not 6")
            out.append((i, size))
            i += size

    def frame_budget(self):
        """The stock frame's size: a larger one is not what the unchanged resource header describes."""
        return self.csize

    def build(self, replace):
        """(file bytes, frame size) with record i's SPIR-V replaced by replace[i], which must have the stock size
        (spirv_pad). Metadata, header and file size stay as in stock (zero padded)."""
        payload, records = bytearray(self.payload), self.records()
        for i, spv in replace.items():
            o, size = records[i]
            if len(spv) != size:
                raise ValueError(f"record {i}: SPIR-V of {len(spv)} B, stock {size} B")
            payload[o:o + size] = spv
        frame = zstandard.ZstdCompressor(level=22, dict_data=self.zdict, write_content_size=True,
                                         write_dict_id=True, write_checksum=False).compress(bytes(payload))
        if len(frame) > self.frame_budget():
            raise ValueError(f"compressed frame {len(frame)} B exceeds the stock frame's {self.frame_budget()} B")
        body = self.raw[:self.hdr_len] + struct.pack("<iII", -5, len(payload), len(frame)) + frame
        return body + b"\0" * (len(self.raw) - len(body)), len(frame)


# ---- SPIR-V -------------------------------------------------------------------------------------------------------
def spirv_pad(spv, size):
    """The module padded to `size` bytes with one OpSourceExtension of spaces (OpNop is not legal there), after the
    leading capability, extension, import, memory model, entry point and execution mode instructions."""
    extra = size - len(spv)
    if extra == 0:
        return spv
    if extra < 0:
        raise ValueError(f"SPIR-V {len(spv)} B does not fit in {size} B")
    words = extra // 4
    if extra % 4 or not 2 <= words <= 0xFFFF:       # an instruction of one word has no room for the string
        raise ValueError(f"cannot pad SPIR-V {len(spv)} B to {size} B with one instruction")
    at = 20                                         # past the module header
    while at < len(spv):
        first = struct.unpack_from("<I", spv, at)[0]
        if first & 0xFFFF not in (17, 10, 11, 14, 15, 16, 331):
            break
        at += 4 * (first >> 16)
    ins = struct.pack("<I", words << 16 | 4) + b" " * (4 * words - 5) + b"\0"
    return spv[:at] + ins + spv[at:]


# ---- DXC ----------------------------------------------------------------------------------------------------------
DXC_URL = "https://github.com/microsoft/DirectXShaderCompiler/releases/download/v1.10.2611/dxc_2026_11_26.zip"


def compile_spirv(src, defines=None):
    """SPIR-V of the HLSL pixel shader `src` (function main; the module's entry point is MainPs, as in the stock file:
    the engine may look it up by name)."""
    root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
    dxc = os.environ.get("DXC") or os.path.join(root, ".tmp", "dxc", "bin", "x64", "dxc.exe")
    if not os.path.isfile(dxc):
        raise SystemExit(f"dxc.exe not found at {dxc}: extract {DXC_URL} into {os.path.join(root, '.tmp', 'dxc')} "
                         "or set the environment variable DXC to the path of dxc.exe")
    with tempfile.TemporaryDirectory() as tmp:
        hlsl, out = os.path.join(tmp, "s.hlsl"), os.path.join(tmp, "s.spv")
        with open(hlsl, "w", encoding="utf-8") as f:
            f.write(src)
        args = [dxc, "-spirv", "-T", "ps_6_0", "-E", "main", "-fspv-entrypoint-name=MainPs",
                "-fspv-target-env=vulkan1.2", "-O3"]
        for name, val in (defines or {}).items():
            args += ["-D", f"{name}={val}"]
        run = subprocess.run(args + ["-Fo", out, hlsl], capture_output=True, encoding="utf-8", errors="replace")
        if run.returncode:
            raise RuntimeError(f"dxc failed ({run.returncode})\n{run.stderr}{run.stdout}")
        with open(out, "rb") as f:
            return f.read()


# ---- DXBC ---------------------------------------------------------------------------------------------------------
def dxbc_checksum(blob):
    """Microsoft's DXBC checksum: MD5 rounds over bytes 20..end with a custom final padding."""
    data = blob[20:]
    n = len(data)
    num_bits = n * 8
    full = n // 64 * 64
    rest = data[full:]
    md5 = _Md5()
    md5.update_blocks(data[:full])
    if len(rest) >= 56:
        block = rest + b"\x80" + b"\0" * (64 - len(rest) - 1)
        md5.update_blocks(block)
        block = struct.pack("<I", num_bits) + b"\0" * 56 + struct.pack("<I", (num_bits >> 2) | 1)
    else:
        block = struct.pack("<I", num_bits) + rest + b"\x80" + b"\0" * (64 - 4 - len(rest) - 1 - 4) + struct.pack("<I", (num_bits >> 2) | 1)
    md5.update_blocks(block)
    return struct.pack("<4I", *md5.state)


class _Md5:
    S = [7, 12, 17, 22] * 4 + [5, 9, 14, 20] * 4 + [4, 11, 16, 23] * 4 + [6, 10, 15, 21] * 4
    K = [int(abs(__import__("math").sin(i + 1)) * 2 ** 32) & 0xFFFFFFFF for i in range(64)]

    def __init__(self):
        self.state = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476]

    def update_blocks(self, data):
        for off in range(0, len(data), 64):
            m = struct.unpack_from("<16I", data, off)
            a, b, c, d = self.state
            for i in range(64):
                if i < 16:
                    f, g = (b & c) | (~b & d), i
                elif i < 32:
                    f, g = (d & b) | (~d & c), (5 * i + 1) % 16
                elif i < 48:
                    f, g = b ^ c ^ d, (3 * i + 5) % 16
                else:
                    f, g = c ^ (b | ~d), (7 * i) % 16
                f = (f + a + self.K[i] + m[g]) & 0xFFFFFFFF
                a, d, c = d, c, b
                b = (b + ((f << self.S[i]) | (f >> (32 - self.S[i])))) & 0xFFFFFFFF
            self.state = [(x + y) & 0xFFFFFFFF for x, y in zip(self.state, [a, b, c, d])]


def dxbc_chunks(blob):
    count = struct.unpack_from("<I", blob, 28)[0]
    offs = struct.unpack_from(f"<{count}I", blob, 32)
    return [(blob[o:o + 4].decode("latin1"), blob[o + 8:o + 8 + struct.unpack_from("<I", blob, o + 4)[0]]) for o in offs]


def dxbc_build(chunks):
    """DXBC bytes from [(fourcc, data)], with sizes and checksum filled in."""
    n = len(chunks)
    head = 32 + 4 * n
    offs, body = [], b""
    for cc, data in chunks:
        offs.append(head + len(body))
        body += cc.encode("latin1") + struct.pack("<I", len(data)) + data
    total = head + len(body)
    blob = b"DXBC" + b"\0" * 16 + struct.pack("<II", 1, total) + struct.pack("<I", n) + struct.pack(f"<{n}I", *offs) + body
    return blob[:4] + dxbc_checksum(blob) + blob[20:]


def pad_to(blob, size):
    """Add a zero PRIV chunk so the blob is exactly `size` bytes (needs size >= len + 12, or size == len)."""
    if len(blob) == size:
        return blob
    chunks = dxbc_chunks(blob)
    extra = size - len(blob) - 4 - 8     # one more offset entry and the chunk header
    if extra < 0:
        raise ValueError(f"blob {len(blob)} B does not fit in {size} B")
    out = dxbc_build(chunks + [("PRIV", b"\0" * extra)])
    assert len(out) == size
    return out


# ---- d3dcompiler_47 -----------------------------------------------------------------------------------------------
_d3d = ctypes.WinDLL(r"C:\Windows\System32\d3dcompiler_47.dll")


class _Blob(ctypes.Structure):
    pass


def _blob_bytes(p):
    vt = ctypes.cast(p, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    get_ptr = ctypes.WINFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p)(vt[3])
    get_size = ctypes.WINFUNCTYPE(ctypes.c_size_t, ctypes.c_void_p)(vt[4])
    release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vt[2])
    data = ctypes.string_at(get_ptr(p), get_size(p))
    release(p)
    return data


D3DCOMPILE_OPTIMIZATION_LEVEL3 = 1 << 15
D3DCOMPILE_SKIP_VALIDATION = 1 << 1


def compile_hlsl(src, entry="main", target="ps_5_0", flags=D3DCOMPILE_OPTIMIZATION_LEVEL3, defines=None):
    code = ctypes.c_void_p()
    errs = ctypes.c_void_p()
    macros = None
    if defines:
        arr = (ctypes.c_char_p * (2 * len(defines) + 2))()
        for k, (name, val) in enumerate(defines.items()):
            arr[2 * k], arr[2 * k + 1] = name.encode(), str(val).encode()
        macros = arr
    hr = _d3d.D3DCompile(src.encode(), len(src), b"m3t.hlsl", macros, None, entry.encode(), target.encode(),
                         flags, 0, ctypes.byref(code), ctypes.byref(errs))
    msg = _blob_bytes(errs).decode(errors="replace") if errs.value else ""
    if hr != 0:
        raise RuntimeError(f"D3DCompile failed 0x{hr & 0xFFFFFFFF:08x}\n{msg}")
    return _blob_bytes(code), msg


def strip_to_core(blob):
    """Keep only ISGN, OSGN and SHEX/SHDR (what CreatePixelShader needs), with a fresh checksum."""
    keep = [(cc, d) for cc, d in dxbc_chunks(blob) if cc in ("ISGN", "OSGN", "SHEX", "SHDR")]
    return dxbc_build(keep)


def disassemble(blob):
    out = ctypes.c_void_p()
    hr = _d3d.D3DDisassemble(blob, len(blob), 0, None, ctypes.byref(out))
    if hr != 0:
        raise RuntimeError(f"D3DDisassemble failed 0x{hr & 0xFFFFFFFF:08x}")
    return _blob_bytes(out).decode(errors="replace")

"""Deadlock live-broadcast and demo reader (standard library only).

Reads the Source 2 HTTP broadcast that Valve serves for live matches
(`http://dist1-<pop>.steamcontent.com/tv/<match_id>_<token>`) or a local `.dem`
file, and reports the `ActiveModifiers` string table as it changes.

Evidence for every format detail: docs/research/ENGINE.md, section
"Crowd control, demos and the live broadcast".

Usage as a library:

    src = BroadcastSource(url)            # or DemoSource(path)
    stream = ModifierStream(on_entry=cb)  # cb(tick, index, entry_or_None)
    for kind, tick, data in src.packets():
        stream.feed(kind, tick, data)

Run directly to print a summary of what a source carries:

    py broadcast.py --url http://dist1-ord1.steamcontent.com/tv/<id>_<token> --seconds 30
    py broadcast.py --demo path/to/match.dem --seconds 120
"""

from __future__ import annotations

import argparse
import gzip
import json
import mmap
import struct
import sys
import time
import urllib.error
import urllib.request
from collections import Counter

USER_AGENT = "observer-hud-cc-live/0.1"

# Demo commands (EDemoCommands); bit 64 marks a snappy-compressed body in .dem files.
DEM_STOP, DEM_PACKET, DEM_SIGNON_PACKET, DEM_FULL_PACKET = 0, 7, 8, 13
DEM_IS_COMPRESSED = 64

# Net messages used here (netmessages.proto).
NET_TICK = 4
SVC_CREATE_STRING_TABLE = 44
SVC_UPDATE_STRING_TABLE = 45
SVC_CLEAR_ALL_STRING_TABLES = 51

MODIFIER_TABLE = "ActiveModifiers"
ENTRY_ACTIVE, ENTRY_REMOVED = 1, 2
NULL_HANDLE = 16777215


# ---------------------------------------------------------------- low level


def uvarint(buf: bytes, pos: int) -> tuple[int, int]:
    result = shift = 0
    while True:
        byte = buf[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if byte < 0x80:
            return result, pos
        shift += 7


def pb_fields(buf: bytes):
    """Yield (field, wire_type, value) of a protobuf message without a schema."""
    pos, end = 0, len(buf)
    while pos < end:
        key, pos = uvarint(buf, pos)
        field, wire = key >> 3, key & 7
        if wire == 0:
            value, pos = uvarint(buf, pos)
        elif wire == 1:
            value = buf[pos:pos + 8]
            pos += 8
        elif wire == 2:
            size, pos = uvarint(buf, pos)
            value = buf[pos:pos + size]
            pos += size
        elif wire == 5:
            value = buf[pos:pos + 4]
            pos += 4
        else:
            raise ValueError(f"unsupported wire type {wire}")
        yield field, wire, value


def pb_dict(buf: bytes) -> dict:
    return {f: v for f, _, v in pb_fields(buf)}


def snappy_decompress(buf: bytes) -> bytes:
    """Raw (unframed) snappy, as used by .dem bodies and string-table data."""
    size, pos = uvarint(buf, 0)
    out = bytearray()
    end = len(buf)
    while pos < end:
        tag = buf[pos]
        pos += 1
        kind = tag & 3
        if kind == 0:
            length = tag >> 2
            if length >= 60:
                nbytes = length - 59
                length = int.from_bytes(buf[pos:pos + nbytes], "little")
                pos += nbytes
            length += 1
            out += buf[pos:pos + length]
            pos += length
            continue
        if kind == 1:
            length = ((tag >> 2) & 7) + 4
            offset = ((tag >> 5) << 8) | buf[pos]
            pos += 1
        elif kind == 2:
            length = (tag >> 2) + 1
            offset = int.from_bytes(buf[pos:pos + 2], "little")
            pos += 2
        else:
            length = (tag >> 2) + 1
            offset = int.from_bytes(buf[pos:pos + 4], "little")
            pos += 4
        start = len(out) - offset
        if offset >= length:
            out += out[start:start + length]
        else:
            for i in range(length):
                out.append(out[start + i])
    if len(out) != size:
        raise ValueError(f"snappy: expected {size} bytes, got {len(out)}")
    return bytes(out)


class BitReader:
    """Little-endian bit reader over bytes (Source 2 bitbuf order)."""

    __slots__ = ("buf", "pos", "end")

    def __init__(self, buf: bytes):
        self.buf = buf
        self.pos = 0
        self.end = len(buf) * 8

    def remaining(self) -> int:
        return self.end - self.pos

    def bits(self, n: int) -> int:
        if n == 0:
            return 0
        if self.pos + n > self.end:
            raise EOFError("bit reader overrun")
        index, shift = self.pos >> 3, self.pos & 7
        chunk = int.from_bytes(self.buf[index:index + ((shift + n + 7) >> 3)], "little")
        self.pos += n
        return (chunk >> shift) & ((1 << n) - 1)

    def flag(self) -> bool:
        return self.bits(1) == 1

    def ubitvar(self) -> int:
        value = self.bits(6)
        kind = value & 0x30
        if kind == 0x10:
            value = (value & 15) | (self.bits(4) << 4)
        elif kind == 0x20:
            value = (value & 15) | (self.bits(8) << 4)
        elif kind == 0x30:
            value = (value & 15) | (self.bits(28) << 4)
        return value

    def uvarint32(self) -> int:
        result = shift = 0
        while True:
            byte = self.bits(8)
            result |= (byte & 0x7F) << shift
            shift += 7
            if byte < 0x80 or shift >= 35:
                return result

    def read_bytes(self, n: int) -> bytes:
        if self.pos + n * 8 > self.end:
            raise EOFError("bit reader overrun")
        if self.pos & 7 == 0:
            index = self.pos >> 3
            self.pos += n * 8
            return self.buf[index:index + n]
        return self.bits(n * 8).to_bytes(n, "little")

    def cstring(self) -> bytes:
        out = bytearray()
        while True:
            byte = self.bits(8)
            if byte == 0:
                return bytes(out)
            out.append(byte)


def iter_net_messages(data: bytes, wanted: set[int] | None = None):
    """Split a packet body (bit-packed: ubitvar type, varint size, payload)."""
    reader = BitReader(data)
    while reader.remaining() >= 8:
        try:
            msg_type = reader.ubitvar()
            size = reader.uvarint32()
        except EOFError:
            return
        if reader.pos + size * 8 > reader.end:
            return
        if wanted is not None and msg_type not in wanted:
            reader.pos += size * 8
            continue
        yield msg_type, reader.read_bytes(size)


# ---------------------------------------------------------------- string tables


class StringTable:
    HISTORY = 32

    def __init__(self, name: str, flags: int, fixed_size: bool, size_bits: int, varint_bits: bool):
        self.name = name
        self.flags = flags
        self.fixed_size = fixed_size
        self.size_bits = size_bits
        self.varint_bits = varint_bits
        self.items: dict[int, tuple[bytes | None, bytes | None]] = {}

    def apply(self, data: bytes, num_entries: int):
        """Port of haste's StringTable::parse_update. Returns [(index, key, user_data)]."""
        reader = BitReader(data)
        index = -1
        history = [b""] * self.HISTORY
        history_pos = 0
        changed = []
        for _ in range(num_entries):
            index = index + 1 if reader.flag() else reader.uvarint32() + 1
            key = None
            if reader.flag():
                if reader.flag():
                    base = (history_pos & (self.HISTORY - 1)) if history_pos > self.HISTORY else 0
                    slot = (base + reader.bits(5)) & (self.HISTORY - 1)
                    keep = reader.bits(5)
                    key = history[slot][:keep] + reader.cstring()
                else:
                    key = reader.cstring()
                history[history_pos & (self.HISTORY - 1)] = key
                history_pos += 1
            user_data = None
            if reader.flag():
                if self.fixed_size:
                    user_data = reader.bits(self.size_bits).to_bytes((self.size_bits + 7) // 8, "little")
                else:
                    compressed = reader.flag() if (self.flags & 1) else False
                    size = reader.ubitvar() if self.varint_bits else reader.bits(17)
                    user_data = reader.read_bytes(size)
                    if compressed:
                        user_data = snappy_decompress(user_data)
            old_key, old_data = self.items.get(index, (None, None))
            self.items[index] = (key if key is not None else old_key, user_data if user_data is not None else old_data)
            changed.append((index, key, user_data))
        return changed


def decode_modifier(data: bytes) -> dict:
    """CModifierTableEntry (base_modifier.proto), the fields this tool uses."""
    entry = {"type": ENTRY_ACTIVE, "parent": NULL_HANDLE, "serial": 0, "modifier": 0, "stack": 0,
             "duration": -1.0, "caster": NULL_HANDLE, "ability": NULL_HANDLE, "ability_subclass": 0,
             "creation_time": 0.0, "last_applied_time": 0.0, "aura_provider": NULL_HANDLE, "in_aura_range": None}
    names = {1: "type", 2: "parent", 3: "serial", 4: "modifier", 5: "stack", 7: "last_applied_time",
             8: "duration", 9: "caster", 10: "ability", 12: "aura_provider", 13: "ability_subclass",
             14: "in_aura_range", 15: "creation_time"}
    for field, wire, value in pb_fields(data):
        name = names.get(field)
        if name is None:
            continue
        entry[name] = struct.unpack("<f", value)[0] if wire == 5 else value
    return entry


class ModifierStream:
    """Feeds packets, keeps string tables, reports ActiveModifiers changes.

    on_entry(tick, index, entry) gets a decoded entry, or None when the index is cleared.
    on_tick(tick) runs for every net_Tick.
    """

    WANTED = {NET_TICK, SVC_CREATE_STRING_TABLE, SVC_UPDATE_STRING_TABLE, SVC_CLEAR_ALL_STRING_TABLES}

    def __init__(self, on_entry=None, on_tick=None, on_message=None, wanted_extra: set[int] | None = None):
        self.on_entry = on_entry
        self.on_tick = on_tick
        self.on_message = on_message
        self.wanted = self.WANTED | (wanted_extra or set())
        self.tables: list[StringTable] = []
        self.tick = 0
        self.stats = Counter()

    def feed(self, kind: str, tick: int, data: bytes):
        if tick >= 0 and kind == "packet":
            self.tick = max(self.tick, tick)
        for msg_type, payload in iter_net_messages(data, self.wanted):
            self.stats[msg_type] += 1
            if msg_type == NET_TICK:
                fields = pb_dict(payload)
                if 1 in fields:
                    self.tick = fields[1]
                    if self.on_tick:
                        self.on_tick(self.tick)
            elif msg_type == SVC_CREATE_STRING_TABLE:
                self._create(payload)
            elif msg_type == SVC_UPDATE_STRING_TABLE:
                self._update(payload)
            elif msg_type == SVC_CLEAR_ALL_STRING_TABLES:
                self.tables = []
            elif self.on_message:
                self.on_message(self.tick, msg_type, payload)

    def _create(self, payload: bytes):
        f = pb_dict(payload)
        name = f.get(1, b"").decode("utf-8", "replace")
        table = StringTable(name, f.get(6, 0), bool(f.get(3, 0)), f.get(5, 0), bool(f.get(10, 0)))
        self.tables.append(table)
        data = f.get(7, b"")
        if f.get(9):
            data = snappy_decompress(data)
        self._emit(table, table.apply(data, f.get(2, 0)))

    def _update(self, payload: bytes):
        f = pb_dict(payload)
        table_id = f.get(1, -1)
        if not 0 <= table_id < len(self.tables):
            self.stats["update_unknown_table"] += 1
            return
        table = self.tables[table_id]
        self._emit(table, table.apply(f.get(3, b""), f.get(2, 0)))

    def _emit(self, table: StringTable, changed):
        if table.name != MODIFIER_TABLE or not self.on_entry:
            return
        for index, _key, data in changed:
            if data is None:
                continue
            self.stats["modifier_entries"] += 1
            self.on_entry(self.tick, index, decode_modifier(data) if data else None)


# ---------------------------------------------------------------- sources


def http_get(url: str, timeout: float = 20.0) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        body = response.read()
    return gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body


def broadcast_frames(blob: bytes):
    """Broadcast fragment frames: u8 cmd, u32 tick, u8 unknown, u32 size, body."""
    pos, end = 0, len(blob)
    while pos + 10 <= end:
        cmd = blob[pos]
        tick = struct.unpack_from("<I", blob, pos + 1)[0]
        size = struct.unpack_from("<I", blob, pos + 6)[0]
        yield cmd, tick, blob[pos + 10:pos + 10 + size]
        pos += 10 + size


class BroadcastSource:
    """Live broadcast. Default: start (signon), the sync keyframe (full), then deltas as they appear.

    from_start=True replays every delta from the signon instead of jumping to the keyframe, so
    totals cover the whole match even when joining late (the CDN keeps a live match's fragments;
    they 404 once it ends). Fragments behind the live edge are fetched `prefetch` at a time.
    save_dir keeps each decompressed fragment (start.bin, full_<n>.bin, delta_<n>.bin) for
    SavedBroadcastSource.
    """

    def __init__(self, url: str, log=print, give_up_after: float = 120.0, from_start: bool = False,
                 save_dir: str | None = None, prefetch: int = 8):
        self.url = url.rstrip("/")
        self.log = log
        self.give_up_after = give_up_after
        self.from_start = from_start
        self.save_dir = save_dir
        self.prefetch = max(1, prefetch)
        self.sync: dict = {}
        self.fragment = -1
        self.live_edge = -1
        self.ended = False

    def fetch_sync(self) -> dict:
        self.sync = json.loads(http_get(self.url + "/sync"))
        self.live_edge = max(self.live_edge, self.sync.get("fragment", -1))
        return self.sync

    def _fragment(self, number: int, kind: str) -> bytes:
        blob = http_get(f"{self.url}/{number}/{kind}")
        if self.save_dir:
            import os
            os.makedirs(self.save_dir, exist_ok=True)
            name = "start.bin" if kind == "start" else f"{kind}_{number}.bin"
            with open(os.path.join(self.save_dir, name), "wb") as handle:
                handle.write(blob)
        return blob

    def _try_delta(self, number: int) -> bytes | None:
        try:
            return self._fragment(number, "delta")
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            raise

    def _deltas(self):
        """Yield delta blobs in order: in parallel batches while behind, then one by one."""
        from concurrent.futures import ThreadPoolExecutor

        waited = 0.0
        with ThreadPoolExecutor(self.prefetch) as pool:
            while True:
                behind = self.live_edge - self.fragment
                if behind > 2 and self.prefetch > 1:
                    numbers = list(range(self.fragment, self.fragment + min(self.prefetch, behind - 1)))
                    blobs = list(pool.map(self._try_delta, numbers))
                else:
                    numbers, blobs = [self.fragment], [self._try_delta(self.fragment)]
                for number, blob in zip(numbers, blobs):
                    if blob is None:
                        break
                    waited = 0.0
                    yield blob
                    self.fragment = number + 1
                    if self.ended:
                        return
                else:
                    continue
                # the next fragment is not there yet
                if waited >= self.give_up_after:
                    self.log(f"[broadcast] no fragment {self.fragment} for {waited:.0f}s; stopping")
                    return
                time.sleep(1.0)
                waited += 1.0
                if int(waited) % 5 == 0:
                    try:
                        self.fetch_sync()
                    except urllib.error.HTTPError as error:
                        if error.code == 404:
                            self.log("[broadcast] sync gone: match over")
                            return
                        raise

    def packets(self):
        sync = self.fetch_sync()
        self.log(f"[broadcast] sync tick={sync.get('tick')} fragment={sync.get('fragment')} rtdelay={sync.get('rtdelay')}")
        signup = sync.get("signup_fragment", 0)
        for cmd, tick, body in broadcast_frames(self._fragment(signup, "start")):
            if cmd in (DEM_PACKET, DEM_SIGNON_PACKET):
                yield "signon", tick, body
        if self.from_start:
            self.fragment = signup
            if self._try_delta(signup) is None:
                self.fragment = signup + 1
            self.log(f"[broadcast] replaying from fragment {self.fragment} to the live edge {self.live_edge}")
        else:
            self.fragment = sync["fragment"]
            for cmd, tick, body in broadcast_frames(self._fragment(self.fragment, "full")):
                if cmd == DEM_PACKET:
                    yield "packet", tick, body
        for blob in self._deltas():
            for cmd, tick, body in broadcast_frames(blob):
                if cmd == DEM_PACKET:
                    yield "packet", tick, body
                elif cmd == DEM_STOP:
                    self.log("[broadcast] stop frame: match over")
                    self.ended = True


class SavedBroadcastSource:
    """Replays fragments saved by BroadcastSource(save_dir=…): start.bin, then deltas in order
    (or the first full_<n>.bin and the deltas from n when the recording did not start at 0)."""

    def __init__(self, folder: str):
        self.folder = folder

    def packets(self):
        import os
        import re as _re

        names = os.listdir(self.folder)
        deltas = sorted(int(m.group(1)) for n in names if (m := _re.fullmatch(r"delta_(\d+)\.bin", n)))
        fulls = sorted(int(m.group(1)) for n in names if (m := _re.fullmatch(r"full_(\d+)\.bin", n)))

        def read(name):
            with open(os.path.join(self.folder, name), "rb") as handle:
                return handle.read()

        for cmd, tick, body in broadcast_frames(read("start.bin")):
            if cmd in (DEM_PACKET, DEM_SIGNON_PACKET):
                yield "signon", tick, body
        first = deltas[0] if deltas else 0
        if fulls and first > 1:
            first = fulls[0]
            for cmd, tick, body in broadcast_frames(read(f"full_{first}.bin")):
                if cmd == DEM_PACKET:
                    yield "packet", tick, body
        for number in deltas:
            if number < first:
                continue
            for cmd, tick, body in broadcast_frames(read(f"delta_{number}.bin")):
                if cmd == DEM_PACKET:
                    yield "packet", tick, body


class DemoSource:
    """Local .dem file (PBDEMS2): varint cmd, varint tick, varint size, body; CDemoPacket.data = field 3."""

    def __init__(self, path: str):
        self.path = path

    def packets(self):
        with open(self.path, "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
            if data[:8] != b"PBDEMS2\x00":
                raise ValueError(f"{self.path}: not a Source 2 demo")
            pos, end = 16, len(data)
            while pos < end:
                cmd, pos = uvarint(data, pos)
                tick, pos = uvarint(data, pos)
                size, pos = uvarint(data, pos)
                body = data[pos:pos + size]
                pos += size
                compressed = cmd & DEM_IS_COMPRESSED
                cmd &= ~DEM_IS_COMPRESSED
                if cmd == DEM_STOP:
                    return
                if cmd not in (DEM_PACKET, DEM_SIGNON_PACKET):
                    continue
                if compressed:
                    body = snappy_decompress(body)
                packet = pb_dict(body).get(3, b"")
                yield ("signon" if cmd == DEM_SIGNON_PACKET else "packet"), (tick if tick != 0xFFFFFFFF else -1), packet


# ---------------------------------------------------------------- CLI


def open_source(url=None, demo=None, saved=None, from_start=False, save_dir=None, log=print):
    if url:
        return BroadcastSource(url, log=log, from_start=from_start, save_dir=save_dir)
    if saved:
        return SavedBroadcastSource(saved)
    return DemoSource(demo)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--url", help="broadcast URL (…/tv/<match_id>_<token>)")
    source.add_argument("--demo", help="path to a .dem file")
    source.add_argument("--saved", help="folder written by --save-dir")
    parser.add_argument("--seconds", type=float, default=30.0, help="game seconds to read after the first tick (0 = all)")
    parser.add_argument("--from-start", action="store_true", help="broadcast: replay every fragment from the signon")
    parser.add_argument("--save-dir", help="broadcast: keep the fragments here (a match recording)")
    args = parser.parse_args(argv)

    src = open_source(args.url, args.demo, args.saved, args.from_start, args.save_dir)
    entries = Counter()
    first = {"tick": None}

    def on_entry(tick, index, entry):
        entries["removed" if entry is None or entry["type"] == ENTRY_REMOVED else "active"] += 1

    stream = ModifierStream(on_entry=on_entry)
    for kind, tick, data in src.packets():
        stream.feed(kind, tick, data)
        if kind == "packet" and stream.tick:
            first["tick"] = first["tick"] or stream.tick
            if args.seconds and (stream.tick - first["tick"]) / 64.0 >= args.seconds:
                break
    print(json.dumps({"tables": [t.name for t in stream.tables], "first_tick": first["tick"], "last_tick": stream.tick,
                      "modifier_entries": dict(entries), "messages": {str(k): v for k, v in stream.stats.most_common()}}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())

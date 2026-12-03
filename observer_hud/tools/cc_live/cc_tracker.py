"""CC-by-source tracker: turns ActiveModifiers changes into CC time per caster, source and type.

Follows the server rule (server.dll 6895, docs/research/ENGINE.md):
  * a modifier counts while it is on an enemy hero, for each CC type its class grants
    (catalog `cc`), from the tick it appears until the tick it is removed;
  * per caster, victim and type, overlapping modifiers count once (union);
  * a caster on the victim's team never counts.
What the tracker cannot see: whether the victim really has the state (an unstoppable or
slow-immune hero still counts here), and casters that are summons rather than heroes.

Heroes are found from the abilities they own: an entry whose ability is bound to exactly one
hero (catalog `ability_hero`) names its caster's handle. A victim's handle is named once that
hero casts something of its own.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict, deque
from pathlib import Path

from broadcast import ENTRY_REMOVED, NULL_HANDLE

TICK_RATE = 64.0
CC_TYPES = ["stun", "sleep", "fear", "root", "tether", "silence", "disarm", "slow"]


def union_length(spans) -> float:
    total = 0.0
    end = None
    start = None
    for a, b in sorted(spans):
        if end is None or a > end:
            if end is not None:
                total += end - start
            start, end = a, b
        elif b > end:
            end = b
    if end is not None:
        total += end - start
    return total


class Catalog:
    def __init__(self, path: Path):
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        self.build = data.get("build")
        self.names = {int(k): v for k, v in data["names"].items()}
        self.modifiers = {int(k): v for k, v in data["modifiers"].items()}
        self.ability_hero = data["ability_hero"]
        self.heroes = {int(k): v for k, v in data["heroes"].items()}

    def ability_name(self, token: int) -> str | None:
        return self.names.get(token)

    def modifier(self, token: int) -> dict | None:
        return self.modifiers.get(token)


class CCTracker:
    """All times are game seconds (the clock of last_applied_time / creation_time). Ticks keep
    running through a pause while game time stops, so ticks are converted with an offset
    estimated from the entries themselves."""

    OFFSET_WINDOW_TICKS = 128

    def __init__(self, catalog: Catalog, keep_all: bool = False, feed_size: int = 40):
        self.catalog = catalog
        self.keep_all = keep_all          # also keep non-CC hero-to-hero modifiers (for validation)
        self.active: dict[int, dict] = {}  # string-table index -> open record
        self.closed: list[dict] = []
        self.handle_votes: dict[int, Counter] = defaultdict(Counter)
        self.teams: dict[int, int] = {}    # hero id -> team, when known
        self.tick = 0
        self.first_tick = None
        self.offsets: deque = deque()      # (tick, tick/64 - last_applied_time)
        self.offset = 0.0
        self.feed: deque = deque(maxlen=feed_size)
        self.stats = Counter()

    # ------------------------------------------------------------ clock

    def _observe_clock(self, tick: int, entry: dict):
        applied = entry["last_applied_time"] or entry["creation_time"]
        if not applied:
            return
        self.offsets.append((tick, tick / TICK_RATE - applied))
        while self.offsets and self.offsets[0][0] < tick - self.OFFSET_WINDOW_TICKS:
            self.offsets.popleft()
        # last_applied_time <= game time at arrival, so the smallest recent gap is the offset.
        self.offset = min(candidate for _, candidate in self.offsets)

    def game_time(self, tick: int | None = None) -> float:
        return (self.tick if tick is None else tick) / TICK_RATE - self.offset

    # ------------------------------------------------------------ input

    def set_teams(self, teams: dict[int, int]):
        self.teams = dict(teams)

    def on_tick(self, tick: int):
        self.tick = tick
        if self.first_tick is None:
            self.first_tick = tick

    def on_entry(self, tick: int, index: int, entry: dict | None):
        self.tick = max(self.tick, tick)
        if entry is None or entry["type"] == ENTRY_REMOVED:
            self._close(index, self.game_time(tick))
            return
        self._observe_clock(tick, entry)
        self._learn(entry)
        key = (entry["parent"], entry["serial"], entry["modifier"])
        current = self.active.get(index)
        # An aura's modifier stays in the table after the victim leaves the aura: in_aura_range = 0
        # with no duration means inactive; with a duration it is the linger, which counts to expiry.
        inactive = (entry.get("aura_provider", NULL_HANDLE) != NULL_HANDLE and entry.get("in_aura_range") == 0
                    and (entry["duration"] is None or entry["duration"] <= 0))
        if inactive:
            self._close(index, self.game_time(tick))
            return
        if current is not None:
            if current["key"] == key:
                current["expire"] = self._expiry(entry)  # refresh: same modifier re-applied
                return
            self._close(index, self.game_time(tick))
        if entry["caster"] in (NULL_HANDLE, entry["parent"]) or entry["parent"] == NULL_HANDLE:
            return
        info = self.catalog.modifier(entry["modifier"])
        cc = info["cc"] if info else []
        if not cc and not self.keep_all:
            self.stats["skipped_non_cc"] += 1
            return
        if info is None:
            self.stats["unknown_modifier"] += 1
        start = entry["last_applied_time"] or entry["creation_time"] or self.game_time(tick)
        record = {
            "key": key,
            "caster": entry["caster"],
            "parent": entry["parent"],
            "modifier": entry["modifier"],
            "source": self.catalog.ability_name(entry["ability_subclass"]) or (info or {}).get("ability") or "?",
            "cc": cc,
            "t0": start,
            "t1": None,
            "expire": self._expiry(entry),
            "duration": entry["duration"],
        }
        self.active[index] = record
        if cc:
            self.stats["cc_opened"] += 1
            self.feed.append(record)

    @staticmethod
    def _expiry(entry: dict) -> float | None:
        """When the modifier runs out on its own. The server sends REMOVED only for early removal
        (purge, death); an expiring modifier stays in the table until its index is reused."""
        if entry["duration"] is None or entry["duration"] <= 0:
            return None
        applied = entry["last_applied_time"] or entry["creation_time"]
        return applied + entry["duration"] if applied else None

    @staticmethod
    def _end(record: dict, now: float) -> float:
        end = now if record["t1"] is None else record["t1"]
        if record["expire"] is not None:
            end = min(end, record["expire"])
        return max(end, record["t0"])

    def _close(self, index: int, when: float):
        record = self.active.pop(index, None)
        if record is not None:
            record["t1"] = when
            self.closed.append(record)

    def _learn(self, entry: dict):
        ability = self.catalog.ability_name(entry["ability_subclass"])
        hero = self.catalog.ability_hero.get(ability) if ability else None
        if hero is not None and entry["caster"] != NULL_HANDLE:
            self.handle_votes[entry["caster"]][hero] += 1

    # ------------------------------------------------------------ output

    def hero_of(self, handle: int) -> int | None:
        votes = self.handle_votes.get(handle)
        return votes.most_common(1)[0][0] if votes else None

    def records(self):
        now = self.game_time()
        for record in self.closed:
            yield record, self._end(record, record["t1"])
        for record in self.active.values():
            yield record, self._end(record, now)

    def _valid(self, record):
        caster, victim = self.hero_of(record["caster"]), self.hero_of(record["parent"])
        if victim is None:
            return None, None, "victim_not_hero"
        if caster is None:
            return None, victim, "caster_unknown"
        if caster == victim:
            return None, None, "self"
        if self.teams and self.teams.get(caster) is not None and self.teams.get(caster) == self.teams.get(victim):
            return None, None, "same_team"
        return caster, victim, None

    def totals(self, include_non_cc: bool = False) -> dict:
        """Milliseconds of CC: per caster and type (server comparable), per caster, source and type,
        per victim and type. Unknown casters are reported under caster 0."""
        by_pair = defaultdict(list)       # (caster, victim, type) -> spans
        by_source = defaultdict(list)     # (caster, source, victim, type) -> spans
        by_modifier = defaultdict(list)   # (caster, modifier name, victim) -> spans (diagnostics)
        dropped = Counter()
        for record, end in self.records():
            caster, victim, why = self._valid(record)
            if why == "caster_unknown":
                caster = 0
            elif why:
                dropped[why] += 1
                continue
            span = (record["t0"], end)
            for cc_type in record["cc"]:
                by_pair[(caster, victim, cc_type)].append(span)
                by_source[(caster, record["source"], victim, cc_type)].append(span)
            if include_non_cc:
                info = self.catalog.modifier(record["modifier"])
                name = info["name"] if info else f"#{record['modifier']}"
                by_modifier[(caster, name, victim)].append(span)

        dealt = defaultdict(lambda: defaultdict(float))
        received = defaultdict(lambda: defaultdict(float))
        for (caster, victim, cc_type), spans in by_pair.items():
            ms = union_length(spans) * 1000.0
            dealt[caster][cc_type] += ms
            received[victim][cc_type] += ms
        sources = defaultdict(lambda: defaultdict(lambda: defaultdict(float)))
        for (caster, source, victim, cc_type), spans in by_source.items():
            sources[caster][source][cc_type] += union_length(spans) * 1000.0
        result = {
            "tick": self.tick,
            "game_time": self.game_time(),
            "dealt": {c: dict(t) for c, t in dealt.items()},
            "received": {v: dict(t) for v, t in received.items()},
            "sources": {c: {s: dict(t) for s, t in src.items()} for c, src in sources.items()},
            "dropped": dict(dropped),
            "handles": {h: self.hero_of(h) for h in self.handle_votes},
        }
        if include_non_cc:
            modifier_ms = defaultdict(float)
            for (caster, name, victim), spans in by_modifier.items():
                modifier_ms[(caster, name)] += union_length(spans) * 1000.0
            result["modifier_ms"] = modifier_ms
        return result

    def recent(self) -> list[dict]:
        now = self.game_time()
        out = []
        for record in reversed(self.feed):
            caster, victim, why = self._valid(record)
            if why and why != "caster_unknown":
                continue
            end = self._end(record, now)
            out.append({
                "caster": caster or 0,
                "victim": victim,
                "source": record["source"],
                "cc": record["cc"],
                "seconds": round(end - record["t0"], 2),
                "active": end >= now - 0.05,
                "age": round(now - record["t0"], 1),
            })
        return out

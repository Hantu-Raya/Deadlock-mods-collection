"""Check the tracker against Valve: replay a demo and compare CC per caster and type with
the match metadata's damage_matrix (Citadel_Graph_CrowdControl_*), which the server computed.

    py cc_validate.py --demo <match>.dem --metadata <match>-metadata.json [--catalog …] [--out report.json]
    py cc_validate.py --saved .tmp/cc_live/rec-<match> --metadata <match>-metadata.json

Prints one row per hero and type (ours, Valve's, difference) and, where they differ, the
caster's modifiers on enemy heroes that could explain it (unclassified ones first).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from collections import defaultdict
from pathlib import Path

from broadcast import ModifierStream, open_source
from cc_catalog import DEFAULT_OUT
from cc_tracker import CC_TYPES, Catalog, CCTracker

VALVE_TYPES = {f"Citadel_Graph_CrowdControl_{t.capitalize()}": t for t in CC_TYPES}


def valve_totals(metadata: dict) -> tuple[dict, dict]:
    info = metadata.get("match_info", metadata)
    slots = {p["player_slot"]: p for p in info["players"]}
    matrix = info["damage_matrix"]
    details = matrix["source_details"]
    names = details["source_name"]
    totals = defaultdict(lambda: defaultdict(float))
    for dealer in matrix["damage_dealers"]:
        hero = slots.get(dealer["dealer_player_slot"], {}).get("hero_id")
        for source in dealer["damage_sources"]:
            cc_type = VALVE_TYPES.get(names[source["source_details_index"]])
            if cc_type is None or hero is None:
                continue
            for target in source["damage_to_players"]:
                if target["damage"]:
                    totals[hero][cc_type] += target["damage"][-1]
    teams = {p["hero_id"]: p["team"] for p in info["players"]}
    return totals, teams


def main(argv=None):
    parser = argparse.ArgumentParser(description="Compare tracker CC totals with Valve's metadata.")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--demo", help=".dem file")
    source.add_argument("--saved", help="broadcast recording folder (broadcast.py --save-dir)")
    parser.add_argument("--metadata", required=True)
    parser.add_argument("--catalog", default=str(DEFAULT_OUT))
    parser.add_argument("--out", help="write the full report as JSON")
    parser.add_argument("--min-diff-ms", type=float, default=1500.0, help="differences below this are not explained")
    args = parser.parse_args(argv)

    catalog = Catalog(Path(args.catalog))
    metadata = json.loads(Path(args.metadata).read_text(encoding="utf-8"))
    valve, teams = valve_totals(metadata)

    tracker = CCTracker(catalog, keep_all=True)
    tracker.set_teams(teams)
    stream = ModifierStream(on_entry=tracker.on_entry, on_tick=tracker.on_tick)
    started = time.time()
    for kind, tick, data in open_source(demo=args.demo, saved=args.saved).packets():
        stream.feed(kind, tick, data)
    ours = tracker.totals(include_non_cc=True)
    elapsed = time.time() - started

    heroes = sorted(set(valve) | {h for h in ours["dealt"] if h})
    rows = []
    sum_ours = sum_valve = sum_abs = 0.0
    for hero in heroes:
        for cc_type in CC_TYPES:
            a = ours["dealt"].get(hero, {}).get(cc_type, 0.0)
            v = valve.get(hero, {}).get(cc_type, 0.0)
            if a == 0 and v == 0:
                continue
            rows.append({"hero": hero, "name": catalog.heroes.get(hero, str(hero)), "type": cc_type, "ours_ms": round(a), "valve_ms": round(v), "diff_ms": round(a - v)})
            sum_ours += a
            sum_valve += v
            sum_abs += abs(a - v)

    print(f"demo parsed in {elapsed:.0f}s; dropped: {ours['dropped']}; unknown caster ms: {json.dumps({k: round(v) for k, v in ours['dealt'].get(0, {}).items()})}")
    print(f"{'hero':<22}{'type':<9}{'ours s':>9}{'valve s':>9}{'diff s':>9}")
    for row in rows:
        flag = "" if abs(row["diff_ms"]) < args.min_diff_ms else "  <-"
        print(f"{row['name']:<22}{row['type']:<9}{row['ours_ms'] / 1000:>9.1f}{row['valve_ms'] / 1000:>9.1f}{row['diff_ms'] / 1000:>9.1f}{flag}")
    agreement = 1.0 - sum_abs / max(sum_valve, 1.0)
    print(f"total ours {sum_ours / 1000:.1f}s, valve {sum_valve / 1000:.1f}s, sum |diff| {sum_abs / 1000:.1f}s, agreement {agreement:.1%}")

    # Explain differences: the caster's modifiers on enemy heroes, by time.
    explain = {}
    by_caster = defaultdict(list)
    for (caster, name), ms in ours["modifier_ms"].items():
        by_caster[caster].append((ms, name))
    for row in rows:
        if abs(row["diff_ms"]) < args.min_diff_ms:
            continue
        candidates = []
        for ms, name in sorted(by_caster.get(row["hero"], []), reverse=True)[:25]:
            info = next((m for m in catalog.modifiers.values() if m["name"] == name), None)
            candidates.append({"modifier": name, "class": (info or {}).get("class"), "cc": (info or {}).get("cc"), "ms": round(ms)})
        explain[f"{row['name']}:{row['type']}"] = {"diff_ms": row["diff_ms"], "candidates": candidates}
    if args.out:
        Path(args.out).write_text(json.dumps({"rows": rows, "agreement": agreement, "explain": explain, "dropped": ours["dropped"],
                                              "stats": dict(tracker.stats)}, indent=1), encoding="utf-8")
        print(f"report: {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Build the CC catalog the tracker needs from the game's VData.

Output (JSON):
  names            token hash -> ability or modifier name
  modifiers        token hash -> {name, ability, class, cc: [types]}
  ability_hero     ability name -> hero id, for abilities bound to exactly one hero
  heroes           hero id -> codename

Modifier tokens are MurmurHash2 (seed 0x31415926) of the lowercased name. A modifier
record in modifiers.vdata is named by its key; a modifier embedded in an ability is named
by its path: "<ability>/<name>", or "<ability>/<parent modifier>/<name>" when it sits inside
another modifier, where each name is the `_my_subclass_name`, else the `_class`
(ENGINE.md, "Crowd control, demos and the live broadcast").

CC types follow the server rule (server.dll 6895, ENGINE.md): Stun, Sleep, Fear, Root,
Tether, Silence and Disarm come from the modifier's C++ class (`cc_classes.json`, a
reviewed map); Slow is counted when the modifier registers an ability property whose
m_eProvidedPropertyType is MODIFIER_VALUE_MOVEMENT_SPEED_SLOW_PERCENT with a value above
0, and only when the same modifier is not a Stun, Sleep, Fear or Root.

    py cc_catalog.py                          # decompile from the installed game into .tmp/cc_live/vdata
    py cc_catalog.py --vdata-dir .tmp/cc_probe  # reuse decompiled abilities/modifiers/heroes.vdata
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DEFAULT_OUT = REPO / ".tmp" / "cc_live" / "catalog.json"
CLASS_MAP = HERE / "cc_classes.json"

CC_TYPES = ["stun", "sleep", "fear", "root", "tether", "silence", "disarm", "slow"]
HARD_FOR_SLOW = {"stun", "sleep", "fear", "root"}
# server.dll 6895 bits (ENGINE.md): the state a modifier grants -> the CC type it counts as.
# Fear is the CCitadel_Modifier_Feared class, Slow a property; neither is a state.
STATE_TYPES = {
    "stun": "MODIFIER_STATE_STUNNED",
    "sleep": "MODIFIER_STATE_IS_ASLEEP",
    "root": "MODIFIER_STATE_IMMOBILIZED",
    "tether": "MODIFIER_STATE_CHAINED",
    "silence": "MODIFIER_STATE_SILENCED",
    "disarm": "MODIFIER_STATE_DISARMED",
}
SLOW_PROPERTY = "MODIFIER_VALUE_MOVEMENT_SPEED_SLOW_PERCENT"
AUTO_REGISTER = "m_vecAutoRegisterModifierValueFromAbilityPropertyName"


def murmur2(text: str, seed: int = 0x31415926) -> int:
    data = text.lower().encode()
    m = 0x5BD1E995
    h = (seed ^ len(data)) & 0xFFFFFFFF
    i = 0
    while len(data) - i >= 4:
        k = int.from_bytes(data[i:i + 4], "little")
        k = (k * m) & 0xFFFFFFFF
        k ^= k >> 24
        k = (k * m) & 0xFFFFFFFF
        h = (h * m) & 0xFFFFFFFF
        h ^= k
        i += 4
    rest = data[i:]
    if len(rest) == 3:
        h ^= rest[2] << 16
    if len(rest) >= 2:
        h ^= rest[1] << 8
    if len(rest) >= 1:
        h ^= rest[0]
        h = (h * m) & 0xFFFFFFFF
    h ^= h >> 13
    h = (h * m) & 0xFFFFFFFF
    h ^= h >> 15
    return h


def parse_vdata(text: str):
    """Line parser for decompiled KV3 VData (Source2Viewer output, tab indented).

    Returns (records, modifier_defs, ability_props):
      records        top-level record name -> its _class (or None)
      modifier_defs  [(record, field_key, class, subclass_name, autoregistered_property_names)]
      ability_props  record -> {property: (m_strValue, m_eProvidedPropertyType)}
    """
    records: dict[str, str | None] = {}
    defs = []
    props: dict[str, dict[str, tuple[str | None, str | None]]] = {}
    record = None
    stack: list[dict] = []
    pending = None
    for raw in text.splitlines():
        depth = len(raw) - len(raw.lstrip("\t"))
        line = raw.strip()
        if not line:
            continue
        if depth == 1 and re.fullmatch(r"\w+ =", line):
            record = line[:-2].strip()
            records[record] = None
            stack, pending = [], None
            continue
        if record is None:
            continue
        match = re.fullmatch(r"(\w+) =(?: subclass:)?", line)
        if match:
            pending = match.group(1)
            continue
        if line == "{":
            stack.append({"key": pending, "class": None, "sub": None, "value": None, "ptype": None, "auto": [], "states": ""})
            pending = None
            continue
        if line == "[":
            stack.append({"key": pending, "list": True, "items": []})
            pending = None
            continue
        if line in ("}", "},"):
            if not stack:
                continue
            node = stack.pop()
            if node.get("list"):
                continue
            if not stack:  # the record's own block
                records[record] = node["class"]
                continue
            parent = stack[-1]
            if node["class"] and node["class"].startswith("modifier_"):
                # a modifier nested in another modifier is named by the whole path
                ancestors = [n["sub"] or n["class"] for n in stack
                             if not n.get("list") and n.get("class") and n["class"].startswith("modifier_")]
                defs.append((record, node["key"], node["class"], node["sub"], node["auto"], ancestors, node["states"]))
            if parent.get("key") == "m_mapAbilityProperties" and node["value"] is not None:
                props.setdefault(record, {})[node["key"]] = (node["value"], node["ptype"])
            continue
        if line in ("]", "],"):
            if stack and stack[-1].get("list"):
                node = stack.pop()
                if node["key"] == AUTO_REGISTER and stack and not stack[-1].get("list"):
                    stack[-1]["auto"].extend(node["items"])
            continue
        if not stack:
            continue
        top = stack[-1]
        if top.get("list"):
            item = re.fullmatch(r'"([^"]*)",?', line)
            if item:
                top["items"].append(item.group(1))
            continue
        inline_list = re.fullmatch(r"(\w+) = \[(.*)\]", line)
        if inline_list:
            if inline_list.group(1) == AUTO_REGISTER:
                top["auto"].extend(re.findall(r'"([^"]*)"', inline_list.group(2)))
            continue
        kv = re.fullmatch(r'(\w+) = "([^"]*)"', line)
        if not kv:
            continue
        key, value = kv.groups()
        if key == "_class":
            top["class"] = value
        elif key == "_my_subclass_name":
            top["sub"] = value
        elif key == "m_strValue":
            top["value"] = value
        elif key == "m_eProvidedPropertyType":
            top["ptype"] = value
        elif key == "m_nEnabledStateMask":
            top["states"] = value
    return records, defs, props


def number(text: str | None) -> float:
    if not text:
        return 0.0
    match = re.match(r"-?\d+(?:\.\d+)?", text.strip())
    return float(match.group(0)) if match else 0.0


def load_class_map() -> dict[str, list[str]]:
    data = json.loads(CLASS_MAP.read_text(encoding="utf-8"))
    out: dict[str, list[str]] = {}
    for cc_type, classes in data["classes"].items():
        if cc_type not in CC_TYPES:
            raise ValueError(f"cc_classes.json: unknown type {cc_type}")
        for cls in classes:
            out.setdefault(cls, []).append(cc_type)
    return out


def build(vdata_dir: Path, server_dll: Path | None = None) -> dict:
    texts = {name: (vdata_dir / f"{name}.vdata").read_text(encoding="utf-8", errors="replace")
             for name in ("abilities", "modifiers", "heroes")}
    class_map = load_class_map()

    ab_records, ab_defs, ab_props = parse_vdata(texts["abilities"])
    mod_records, mod_defs, _ = parse_vdata(texts["modifiers"])

    names: dict[int, str] = {}
    modifiers: dict[int, dict] = {}
    for ability in ab_records:
        names[murmur2(ability)] = ability

    def add_modifier(name: str, ability: str | None, cls: str | None, slow: bool, states: str = ""):
        token = murmur2(name)
        granted = set(re.findall(r"MODIFIER_STATE_\w+", states or ""))
        cc = [t for t in CC_TYPES
              if t in class_map.get(cls or "", []) or (STATE_TYPES.get(t) and STATE_TYPES[t] in granted)]
        if slow and "slow" not in cc:
            cc.append("slow")
        if HARD_FOR_SLOW.intersection(cc) and "slow" in cc:
            cc.remove("slow")  # the server counts Slow only when Stun, Sleep, Fear and Root are clear
        if token in modifiers and modifiers[token]["name"] != name:
            print(f"warning: token collision {token}: {modifiers[token]['name']} / {name}", file=sys.stderr)
        modifiers[token] = {"name": name, "ability": ability, "class": cls, "cc": cc}
        names[token] = name

    for record, cls in mod_records.items():
        add_modifier(record, None, cls, False)
    for record, _key, cls, sub, _auto, ancestors, states in mod_defs:
        add_modifier("/".join([record, *ancestors, sub or cls]), None, cls, False, states)

    # A slow property counts when its base value is above 0 or an ability upgrade changes it
    # (Lash's Flog: EnemySlowPct is 0 until an upgrade); the server reads the live value.
    upgraded: dict[str, set[str]] = {}
    for block in re.finditer(r"^\t(\w+) =\s*\n\t\{(.*?)^\t\}", texts["abilities"], re.M | re.S):
        upgraded[block.group(1)] = set(re.findall(r'm_strPropertyName = "(\w+)"', block.group(2)))
    slow_props = {
        ability: {prop for prop, (value, ptype) in table.items()
                  if ptype == SLOW_PROPERTY and (number(value) > 0 or prop in upgraded.get(ability, set()))}
        for ability, table in ab_props.items()
    }
    for ability, _key, cls, sub, auto, ancestors, states in ab_defs:
        slow = bool(slow_props.get(ability, set()).intersection(auto))
        add_modifier("/".join([ability, *ancestors, sub or cls]), ability, cls, slow, states)

    # Modifiers the game code applies by name, with no VData record (melee push, stuns from code):
    # every "modifier_*" string in server.dll, named by itself, its class taken to be the name.
    if server_dll and server_dll.exists():
        blob = server_dll.read_bytes()
        for raw in set(re.findall(rb"\x00(modifier_[a-z0-9_]{3,80})\x00", blob)):
            name = raw.decode()
            if murmur2(name) not in modifiers:
                add_modifier(name, None, name, False)

    heroes: dict[int, str] = {}
    owners: dict[str, set[int]] = {}
    for block in re.finditer(r"^\t(hero_\w+) =\s*\n\t\{(.*?)^\t\}", texts["heroes"], re.M | re.S):
        hero_id = re.search(r"m_HeroID = (\d+)", block.group(2))
        if not hero_id or block.group(1) == "hero_base":
            continue
        hid = int(hero_id.group(1))
        heroes[hid] = block.group(1)
        for ability in re.findall(r'ESlot_\w+ = "(\w+)"', block.group(2)):
            owners.setdefault(ability, set()).add(hid)
    ability_hero = {ability: next(iter(ids)) for ability, ids in owners.items() if len(ids) == 1}

    steam_inf = {}
    return {
        "format": 1,
        "build": steam_inf.get("ClientVersion"),
        "names": {str(k): v for k, v in sorted(names.items())},
        "modifiers": {str(k): v for k, v in sorted(modifiers.items())},
        "ability_hero": dict(sorted(ability_hero.items())),
        "heroes": {str(k): v for k, v in sorted(heroes.items())},
        "counts": {
            "abilities": len(ab_records),
            "modifiers": len(modifiers),
            "cc_modifiers": sum(1 for m in modifiers.values() if m["cc"]),
            "slow_modifiers": sum(1 for m in modifiers.values() if "slow" in m["cc"]),
            "hero_abilities": len(ability_hero),
        },
    }


def find_tool(*candidates: str) -> str:
    for candidate in candidates:
        path = REPO / candidate
        if path.exists():
            return str(path)
    raise FileNotFoundError(f"none of {candidates} found under {REPO}")


def decompile_from_game(game_pak: Path, out_dir: Path):
    """Same pipeline as build_observer_hud.ps1 Export-VData: extract, strip RED2, Source2Viewer."""
    packer = find_tool("vpk cli/vpkeditcli.exe", "passive_items_mod/compiler/vpkeditcli.exe")
    viewer = find_tool(".tmp/vrf-cli-19.2/Source2Viewer-CLI.exe", ".tmp/source2viewer-cli/Source2Viewer-CLI.exe")
    strip = REPO / "dlf" / "scripts" / "strip_red2.py"
    raw = out_dir / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    for name in ("abilities", "modifiers", "heroes"):
        packed, stripped = raw / f"{name}.vdata_c", raw / f"{name}.nored.vdata_c"
        subprocess.run([packer, "--no-progress", "--extract", f"scripts/{name}.vdata_c", "--output", str(packed), str(game_pak)],
                       check=True, capture_output=True)
        subprocess.run([sys.executable, str(strip), str(packed), str(stripped)], check=True, capture_output=True)
        subprocess.run([viewer, "-i", str(stripped), "-o", str(out_dir / f"{name}.vdata"), "-d"], check=True, capture_output=True)


def default_game_pak() -> Path | None:
    for library in ("F:/SteamLibrary", "G:/SteamLibrary", "E:/SteamLibrary", "D:/steam", "C:/Program Files (x86)/Steam"):
        pak = Path(library) / "steamapps/common/Deadlock/game/citadel/pak01_dir.vpk"
        if pak.exists():
            return pak
    return None


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build the CC catalog from Deadlock VData.")
    parser.add_argument("--vdata-dir", type=Path, help="folder with decompiled abilities/modifiers/heroes.vdata")
    parser.add_argument("--game-pak", type=Path, help="pak01_dir.vpk to decompile from (default: installed game)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--server-dll", type=Path, help="server.dll for code-only modifier names (default: installed game)")
    args = parser.parse_args(argv)

    vdata_dir = args.vdata_dir
    if vdata_dir is None:
        pak = args.game_pak or default_game_pak()
        if pak is None:
            parser.error("no installed game found; pass --game-pak or --vdata-dir")
        vdata_dir = args.out.parent / "vdata"
        print(f"decompiling VData from {pak} into {vdata_dir}")
        decompile_from_game(pak, vdata_dir)
        steam_inf = pak.parent / "steam.inf"
    else:
        steam_inf = None

    server_dll = args.server_dll
    if server_dll is None:
        pak = args.game_pak or default_game_pak()
        server_dll = pak.parent / "bin" / "win64" / "server.dll" if pak else None
    catalog = build(vdata_dir, server_dll)
    if steam_inf and steam_inf.exists():
        catalog["build"] = dict(re.findall(r"^(\w+)=(.*)$", steam_inf.read_text(), re.M)).get("ClientVersion")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(catalog, indent=1), encoding="utf-8")
    print(f"wrote {args.out}: {json.dumps(catalog['counts'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

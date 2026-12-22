#!/usr/bin/env python3
"""Generate panorama/scripts/detailed_postgame/pg_replay_tables.js (RP_TABLES) from GameTracking-Deadlock vdata.

Format: .tmp/replay_v2/CONTRACT.md section 2.  Ids are MurmurHash2 (seed 0x31415926) of the UTF-8 key, the same
function the hpv2 relay uses for item ids.

  python gen-replay-tables.py            # read the cached D:/Deadlock-mods-collection/.tmp/gt/*.vdata
  python gen-replay-tables.py --fetch    # refresh the cache from GameTracking master (records commit + ClientVersion)
  python gen-replay-tables.py --gt DIR   # use another vdata directory

Appended fields (.tmp/re/cooldowns/CONTRACT.md section A; existing elements are unchanged):
  abilities[id] gets T = [castDelay, channel, onChannelEnd, betweenCharge, channelScalesWithDuration] (seconds, seconds,
    0/1, seconds, 0/1); T is omitted when all five are 0.  Base values only: level upgrades of AbilityChannelTime and
    AbilityCooldownBetweenCharge are ignored (storm_cloud, nikuman, self_vacuum, burrow, ult_combo, synth_pulse, nurse_fear
    change the channel; explosive_barrel, charged_shot, thumper_ability_1, viper_debuffdagger, punkgoat_ult change the
    between-charge cooldown).  Negative values (-1 = none) count as 0.  channelScalesWithDuration is 1 only when the
    channel property has a live duration scale function: scale_function_multi_stats listing ETechDuration, or
    scale_function_single_stat with ETechDuration and a nonzero m_flStatScale, and m_bFunctionDisabled not true; an empty
    _class, a disabled function or a zero scale gives 0.  A channel of 9999 is the vdata base ("until released").
  items[id] gets M = [cdr, itemCdr, ultCdr, durationPct, bonusCharges] summed over the item's properties whose
    m_eProvidedPropertyType is MODIFIER_VALUE_{COOLDOWN_REDUCTION_PERCENTAGE, ITEM_COOLDOWN_REDUCTION_PERCENTAGE,
    ULTIMATE_COOLDOWN_REDUCTION_PERCENTAGE, BONUS_ABILITY_DURATION_PERCENTAGE, BONUS_ABILITY_CHARGES}; M is omitted when
    all five are 0.  Left out as conditional: m_eStatsUsageFlags ConditionallyApplied / ConditionallyEnemyApplied, any
    m_eApplyFilter (OnlyIfImbued, OnlyIfHasCharges), and properties named Imbued*.

The cache directory also holds source.json ({"commit","client_version"}) written by --fetch; the header of a local
run reuses it ("unknown" when absent).  Output is deterministic: sorted keys, one compact record per line.
"""
import argparse
import json
import os
import re
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
MODULE = os.path.dirname(HERE)
REPO = os.path.dirname(MODULE)
OUT = os.path.join(MODULE, "panorama", "scripts", "detailed_postgame", "pg_replay_tables.js")
GT_DIR = os.path.join(REPO, ".tmp", "gt")

RAW = "https://raw.githubusercontent.com/SteamDatabase/GameTracking-Deadlock/master/"
FILES = {
    "heroes.vdata": "game/citadel/pak01_dir/scripts/heroes.vdata",
    "abilities.vdata": "game/citadel/pak01_dir/scripts/abilities.vdata",
    "steam.inf": "game/citadel/steam.inf",
}
API_COMMIT = "https://api.github.com/repos/SteamDatabase/GameTracking-Deadlock/commits/master"
NOT_HEROES = {"hero_base"}
NOT_PICKS = {"hero_targetdummy"}  # not a player's hero
SLOTS = {"EItemSlotType_WeaponMod": 0, "EItemSlotType_Armor": 1, "EItemSlotType_Tech": 2}
SEED = 0x31415926

# Hero-status priority (relay op st, pg_replay.js): tiers[id] = 1 for an ultimate (m_eAbilityType EAbilityType_Ultimate of a
# hero's fourth signature slot), 2 for a game-changing non-ultimate (the list below, from .tmp/debuff_probe2 REPORT.md
# section 3: hard crowd control, roots and snares, lockouts, forced movement); every other id is tier 3.  The cube
# (state 3) is tier 0 and is decided by the mod from the state, not from here.
GAME_CHANGING = [
    "ability_sleep_dagger", "ability_magician_animalhexarea", "ability_warden_lock_down", "ability_priest_knockback",
    "citadel_ability_static_charge", "ability_artist_tether", "upgrade_target_stun", "upgrade_mystical_piano",
    "ability_necro_zombiewall", "ability_priest_beartrap", "ability_chessmaster_forkpiece", "ability_bookworm_aoemagic",
    "ability_immobilize_trap", "upgrade_glitch", "upgrade_targeted_silence", "upgrade_focus_lens", "upgrade_haunting_scream",
    "upgrade_containment", "ability_unicorn_prismaticguard", "drifter_blood_blast", "citadel_ability_chrono_time_wall",
    "citadel_ability_hook", "ability_doorman_luggage_cart", "upgrade_phantom_strike", "upgrade_arctic_blast",
    "citadel_ability_melee_parry",
]


def murmur2(text, seed=SEED):
    """Port of murmur2() in .tmp/hpv2-store/dps/v1/index.html (MurmurHash2, 32 bit, UTF-8 bytes)."""
    data = text.encode("utf-8")
    m = 0x5BD1E995
    M = 0xFFFFFFFF
    n = len(data)
    h = (seed ^ n) & M
    i = 0
    while n - i >= 4:
        k = data[i] | data[i + 1] << 8 | data[i + 2] << 16 | data[i + 3] << 24
        k = (k * m) & M
        k ^= k >> 24
        k = (k * m) & M
        h = ((h * m) & M) ^ k
        i += 4
    rest = n - i
    if rest == 3:
        h ^= data[i + 2] << 16
    if rest >= 2:
        h ^= data[i + 1] << 8
    if rest >= 1:
        h ^= data[i]
        h = (h * m) & M
    h ^= h >> 13
    h = (h * m) & M
    h ^= h >> 15
    return h


def http_get(url, accept=None):
    req = urllib.request.Request(url, headers={"User-Agent": "gen-replay-tables", **({"Accept": accept} if accept else {})})
    with urllib.request.urlopen(req, timeout=120) as resp:
        return resp.read()


def fetch(gt_dir):
    os.makedirs(gt_dir, exist_ok=True)
    sha = http_get(API_COMMIT, "application/vnd.github.sha").decode().strip()
    # Pin every file to that commit so the three files and the sha agree.
    base = RAW.replace("/master/", "/" + sha + "/")
    for name, path in FILES.items():
        data = http_get(base + path)
        with open(os.path.join(gt_dir, name), "wb") as fh:
            fh.write(data)
        print(f"fetched {name} ({len(data)} bytes)")
    inf = open(os.path.join(gt_dir, "steam.inf"), encoding="utf8", errors="replace").read()
    version = (re.search(r"^ClientVersion=(\d+)", inf, re.M) or [None, "unknown"])[1]
    with open(os.path.join(gt_dir, "source.json"), "w", encoding="utf8") as fh:
        json.dump({"commit": sha, "client_version": version}, fh)
    return sha, version


def source_info(gt_dir):
    path = os.path.join(gt_dir, "source.json")
    if os.path.exists(path):
        info = json.load(open(path, encoding="utf8"))
        return info.get("commit", "unknown"), info.get("client_version", "unknown")
    inf = os.path.join(gt_dir, "steam.inf")
    if os.path.exists(inf):
        m = re.search(r"^ClientVersion=(\d+)", open(inf, encoding="utf8", errors="replace").read(), re.M)
        if m:
            return "unknown", m[1]
    return "unknown", "unknown"


def read_vdata(path):
    return open(path, encoding="utf8").read().replace("\r\n", "\n")


def records(text):
    # Observer HUD's split (stock_tables.py), with capitals allowed in a key (gunslinger_demonMark).
    parts = re.split(r"\n\t([A-Za-z0-9_]+) = \n", text)
    return dict(zip(parts[1::2], parts[2::2]))


def field(body, name):
    m = re.search(r"\n\t\t" + name + r" = ([^\n]+)", body)
    return m[1].strip().strip('"') if m else None


def record_icon(key, body):
    """Observer HUD record_icon: items (EAbilityType_Item / upgrade_) m_strShopIconLarge then m_strAbilityImage; abilities m_strAbilityImage."""
    find = lambda name: re.search(r"\n\t\t" + name + r' = panorama:"file://\{images\}/([a-z0-9_./-]+)"', body)
    if key.startswith("upgrade_") or re.search(r"\n\t\tm_eAbilityType = \"?EAbilityType_Item\b", body):
        found = find("m_strShopIconLarge") or find("m_strAbilityImage")
    else:
        found = find("m_strAbilityImage")
    return found[1] if found else ""


def prop_value(body, prop):
    """m_strValue of m_mapAbilityProperties.<prop> as a float (None when the property is absent)."""
    m = re.search(r"\n\t\t\t" + prop + r" = \n\t\t\t\{\n((?:\t\t\t\t[^\n]*\n|\n)*?)\t\t\t\}", body)
    if not m:
        return None
    v = re.search(r"m_strValue = \"?([-0-9.eE+]+)", m[1])
    return float(v[1]) if v else None


def number(text):
    return float(str(text).strip().strip('"'))


def ability_upgrades(body, prop_name="AbilityCooldown"):
    """[(bonus, type)] per m_vecAbilityUpgrades entry (tier 1..n), the entries of one property (AbilityCooldown)."""
    m = re.search(r"\n\t\tm_vecAbilityUpgrades = \n\t\t\[\n(.*?)\n\t\t\]\n", body, re.S)
    tiers = []
    if not m:
        return tiers
    for entry in re.split(r"\n\t\t\t\{\n", "\n" + m[1])[1:]:
        ups = []
        for prop in re.split(r"\n\t\t\t\t\t\{\n", entry)[1:]:
            name = re.search(r'm_strPropertyName = "([^"]+)"', prop)
            if name and name[1] == prop_name:
                bonus = re.search(r"m_strBonus = ([^\n]+)", prop)
                kind = re.search(r'm_eUpgradeType = "(\w+)"', prop)
                ups.append((number(bonus[1]), kind[1] if kind else "EAddToBase"))
        tiers.append(ups)
    return tiers


def cooldowns(body):
    base = prop_value(body, "AbilityCooldown") or 0.0
    tiers = ability_upgrades(body)
    out = []
    for n in range(4):
        cd = base
        for ups in tiers[:n]:
            for bonus, kind in ups:
                if kind == "EAddToBase":
                    cd += bonus
                elif kind == "EMultiplyBase":
                    cd *= bonus
                else:
                    raise SystemExit(f"unhandled AbilityCooldown upgrade type {kind}")
        out.append(round(max(cd, 0.0) + 1e-9, 1))
    return out


def charges_by_level(body):
    """AbilityCharges at levels 1..4 (base, then each upgrade tier's EAddToBase bonus: Ivy's Kudzu Bomb 1, 2, 2, 2);
    the base as one number when no tier changes it, 1 when the ability has no charges."""
    base = prop_value(body, "AbilityCharges")
    base = int(base) if base and base > 1 else 1
    out = []
    for n in range(4):
        c = base
        for ups in ability_upgrades(body, "AbilityCharges")[:n]:
            for bonus, kind in ups:
                if kind != "EAddToBase":
                    raise SystemExit(f"unhandled AbilityCharges upgrade type {kind}")
                c += int(bonus)
        out.append(max(c, 1))
    return base if len(set(out)) == 1 else out


def num(v):
    return str(int(v)) if v == int(v) else repr(v)


def prop_block(body, prop):
    m = re.search(r"\n\t\t\t" + prop + r" = \n\t\t\t\{\n((?:\t\t\t\t[^\n]*\n|\n)*?)\t\t\t\}", body)
    return m[1] if m else None


def positive(v):
    return v if v and v > 0 else 0


def channel_scales(body):
    blk = prop_block(body, "AbilityChannelTime")
    if blk is None or not positive(prop_value(body, "AbilityChannelTime")):
        return 0
    fn = re.search(r"m_subclassScaleFunction = subclass:\n\t+\{\n(.*?)\n\t{4}\}", blk, re.S)
    if not fn or re.search(r"m_bFunctionDisabled = true", fn[1]):
        return 0
    kind = re.search(r'_class = "(\w*)"', fn[1])
    kind = kind[1] if kind else ""
    if kind == "scale_function_multi_stats":
        return int("ETechDuration" in re.findall(r'"(E\w+)"', fn[1]))
    if kind == "scale_function_single_stat":
        typ = re.search(r'm_eSpecificStatScaleType = "(\w+)"', fn[1])
        scale = re.search(r"m_flStatScale = ([-0-9.eE+]+)", fn[1])
        return int(bool(typ and typ[1] == "ETechDuration" and (scale is None or float(scale[1]) != 0)))
    return 0


def ability_timing(body):
    """T = [castDelay, channel, onChannelEnd, betweenCharge, channelScalesWithDuration], or None when all are 0."""
    bits = field(body, "m_AbilityBehaviorsBits") or ""
    t = [
        positive(prop_value(body, "AbilityCastDelay")),
        positive(prop_value(body, "AbilityChannelTime")),
        int("CITADEL_ABILITY_BEHAVIOR_COOLDOWN_ON_CHANNEL_END" in bits),
        positive(prop_value(body, "AbilityCooldownBetweenCharge")),
        channel_scales(body),
    ]
    return t if any(t) else None


MODIFIERS = [
    "COOLDOWN_REDUCTION_PERCENTAGE",
    "ITEM_COOLDOWN_REDUCTION_PERCENTAGE",
    "ULTIMATE_COOLDOWN_REDUCTION_PERCENTAGE",
    "BONUS_ABILITY_DURATION_PERCENTAGE",
    "BONUS_ABILITY_CHARGES",
]


def item_modifiers(body):
    """M = [cdr, itemCdr, ultCdr, durationPct, bonusCharges] from the always-on properties, or None when all are 0."""
    m = re.search(r"\n\t\tm_mapAbilityProperties = \n\t\t\{\n(.*?)\n\t\t\}\n", body, re.S)
    out = [0.0] * 5
    for pm in re.finditer(r"(?:^|\n)\t\t\t(\w+) = \n\t\t\t\{\n(.*?)\n\t\t\t\}", m[1] if m else "", re.S):
        name, pb = pm[1], pm[2]
        kind = re.search(r'\n?\t\t\t\tm_eProvidedPropertyType = "MODIFIER_VALUE_(\w+)"', "\n" + pb)
        if not kind or kind[1] not in MODIFIERS:
            continue
        flags = re.search(r'm_eStatsUsageFlags = "(\w*)"', pb)
        if (flags and flags[1].startswith("Conditionally")) or "m_eApplyFilter" in pb or name.startswith("Imbued"):
            continue
        v = re.search(r'm_strValue = "?([-0-9.eE+]+)', pb)
        if v:
            out[MODIFIERS.index(kind[1])] += float(v[1])
    return out if any(out) else None


def build(gt_dir):
    heroes_text = read_vdata(os.path.join(gt_dir, "heroes.vdata"))
    abil = records(read_vdata(os.path.join(gt_dir, "abilities.vdata")))
    hero_rows, hero_ids, ability_rows, item_rows, tier_rows = {}, {}, {}, {}, {}
    seen, picks = {}, []

    def ident(key):
        i = murmur2(key)
        if seen.setdefault(i, key) != key:
            raise SystemExit(f"murmur2 collision {key} / {seen[i]}")
        return i

    for key, body in records(heroes_text).items():
        if not key.startswith("hero_") or key in NOT_HEROES:
            continue
        hid = field(body, "m_HeroID")
        sig = dict(re.findall(r'ESlot_Signature_(\d) = "([^"]+)"', body))
        if hid is None or sorted(sig) != ["1", "2", "3", "4"]:
            continue
        if field(body, "m_bPlayerSelectable") == "false" and field(body, "m_bDisabled") == "true":
            continue
        if int(hid) in hero_ids:
            raise SystemExit(f"duplicate hero id {hid}")
        hero_ids[int(hid)] = key
        if "true" not in (field(body, "m_bDisabled"), field(body, "m_bInDevelopment")) and key not in NOT_PICKS:
            picks.append(int(hid))
        ids = [ident(sig[str(n)]) for n in range(1, 5)]
        hero_rows[int(hid)] = ids
        for n in range(1, 5):
            ab = sig[str(n)]
            body_a = abil.get(ab)
            if body_a is None:
                print(f"warning: {key} {ab} has no abilities.vdata record", file=sys.stderr)
                continue
            ability_rows[ident(ab)] = (record_icon(ab, body_a), cooldowns(body_a), charges_by_level(body_a), ability_timing(body_a))
            if re.search(r"\n\t\tm_eAbilityType = \"?EAbilityType_Ultimate\b", body_a):
                tier_rows[ident(ab)] = 1

    for key, body in abil.items():
        if not key.startswith("upgrade_") or key == "upgrade_base":
            continue
        slot, tier = field(body, "m_eItemSlotType"), field(body, "m_iItemTier")
        if slot not in SLOTS or not tier or not tier.startswith("EModTier_"):
            continue
        cd = prop_value(body, "AbilityCooldown") or 0.0
        item_rows[ident(key)] = (record_icon(key, body), SLOTS[slot], int(tier[9:]), round(cd + 1e-9, 1), item_modifiers(body))

    for key in GAME_CHANGING:
        if key not in abil:
            raise SystemExit(f"game-changing ability {key} has no abilities.vdata record")
        tier_rows.setdefault(ident(key), 2)
    return hero_rows, ability_rows, item_rows, tier_rows, sorted(picks)


def render(hero_rows, ability_rows, item_rows, tier_rows, picks, commit, version):
    j = lambda v: json.dumps(v, separators=(",", ":"))
    L = [
        f"// Generated by detailed_postgame/scripts/gen-replay-tables.py from GameTracking-Deadlock {commit} (ClientVersion {version}):",
        "// heroes.vdata and abilities.vdata. Do not edit.",
        "// abilities[id] = [icon, cds[4], charges, T?]; charges: a number, or [l1, l2, l3, l4] when an upgrade adds charges (AbilityCharges",
        "//   EAddToBase); T = [castDelay, channel, onChannelEnd, betweenCharge, channelScalesWithDuration]",
        "//   (s, s, 0/1, s, 0/1), omitted when all 0. Base values only: level upgrades of AbilityChannelTime / AbilityCooldownBetweenCharge",
        "//   are ignored (they exist for storm_cloud, nikuman, self_vacuum, burrow, ult_combo, synth_pulse, nurse_fear; explosive_barrel,",
        "//   charged_shot, thumper_ability_1, viper_debuffdagger, punkgoat_ult). channelScalesWithDuration = 1 only for a live ETechDuration",
        "//   scale function (not disabled, nonzero scale; an empty _class counts as none). channel 9999 is the vdata base ('until released': charged_shot, fathom_lurkers_ambush, fencer_ultimate, unicorn_dazzlingorb).",
        "// items[id] = [icon, cat, tier, cd, M?]; M = [cdr, itemCdr, ultCdr, durationPct, bonusCharges] (percent, percent, percent, percent, count),",
        "//   omitted when all 0; always-on values only. Left out as conditional: ConditionallyApplied properties, any m_eApplyFilter",
        "//   (OnlyIfImbued: magic_tempo, imbued_ability, arcane_extension; OnlyIfHasCharges: rapid_recharge, omnicharge_pendant cdr),",
        "//   properties named Imbued* (shivas_bracelet, imbued_ability), arcane_surge duration, non_player_bonus_sacrifice charges.",
        "// tiers[id] = 1 an ultimate, 2 a game-changing non-ultimate (hero statuses' priority; GAME_CHANGING in the generator); any other id is 3.",
        "// picks = the released heroes (neither disabled nor in development): the replay's DUMMIES panel.",
        "var RP_TABLES = {",
        f"  build: {version if version.isdigit() else 0},",
        f"  picks: {j(picks)},",
        "  heroes: {",
        ",\n".join(f'    "{k}": {j([str(i) for i in v])}' for k, v in sorted(hero_rows.items())),
        "  },",
        "  abilities: {",
        ",\n".join(
            f'    "{k}": [{j(v[0])},[{",".join(num(c) for c in v[1])}],{j(v[2])}' + (f',[{",".join(num(c) for c in v[3])}]' if v[3] else "") + "]"
            for k, v in sorted(ability_rows.items())
        ),
        "  },",
        "  items: {",
        ",\n".join(
            f'    "{k}": [{j(v[0])},{v[1]},{v[2]},{num(v[3])}' + (f',[{",".join(num(c) for c in v[4])}]' if v[4] else "") + "]"
            for k, v in sorted(item_rows.items())
        ),
        "  },",
        "  tiers: {",
        ",\n".join(f'    "{k}": {v}' for k, v in sorted(tier_rows.items())),
        "  }",
        "};",
        "",
    ]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fetch", action="store_true", help="download GameTracking master into the cache first")
    ap.add_argument("--gt", default=GT_DIR, help="vdata cache directory")
    ap.add_argument("--out", default=OUT)
    args = ap.parse_args()
    commit, version = fetch(args.gt) if args.fetch else source_info(args.gt)
    heroes, abilities, items, tiers, picks = build(args.gt)
    if len(heroes) < 30 or len(abilities) < 100 or len(items) < 200:
        raise SystemExit(f"tables look wrong ({len(heroes)} heroes, {len(abilities)} abilities, {len(items)} items)")
    text = render(heroes, abilities, items, tiers, picks, commit, version)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf8", newline="\n") as fh:
        fh.write(text)
    print(f"{args.out}: {len(text.encode())} bytes; {len(heroes)} heroes, {len(abilities)} abilities, {len(items)} items, {len(tiers)} tiers; {commit} / {version}")


if __name__ == "__main__":
    main()

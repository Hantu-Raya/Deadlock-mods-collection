# Detailed Postgame (pak11)

Detailed Postgame is a post-game stats board for Deadlock, and a MATCH REPLAY page, on the stock post-game page. This page tells an agent what the mod does. The player-facing text is [../../README.md](../../README.md).

- This lane owns pak11, a standalone post-game stats board on the stock post-game Scoreboard screen: exact stats per player, souls by source, final items, MVP/Key Player slips and the soul lead graph. It is for any player and ships no VData.

It ships as `pak11` and overrides one stock file, `post_game/citadel_db_page_post_game_new.xml`. Its code is a fork of Observer HUD's Night Shift board (pak10) plus the MATCH REPLAY page, which only this mod has. Current `MOD_VERSION`: 4 (the replay is built on top of v4 and not released yet).

## What it does

- Exact numbers per player (souls, kills, deaths, assists, player damage, objective damage, healing with barriers); click a row name to swap the row to another stat of its kind, right click back; the choices are saved.
- Souls by source, final items in buy order with empty slots, locks and buy times on hover, MVP and Key Player slips, commend and Create Build on card hover.
- Header with team net worth, kills, game time, mode and match id (click copies the id).
- Soul lead graph with objective markers, peak and final leads; hovering it shows the whole board at that moment (the stat timeline).
- Damage breakdown (button or Ctrl+Shift+F8): damage by type per player under PLAYER DAMAGE.
- A footer toaster: the stock page's bottom controls hide while the board shows and pop in on hover.
- MATCH REPLAY: the whole match on a 3D (or 2D) map with every player's position, abilities and items, buildings, the mid-boss pit, rejuvenators, bridge buffs, trails, a kill feed from the demo, camera controls and a timeline.
- One look, Paper. A credit and donate strip at the bottom centre.

The details of each are in [SPEC.md](SPEC.md).

## Documents

- [CONTEXT.md](CONTEXT.md): terms.
- [SPEC.md](SPEC.md): behaviour.
- [DESIGN.md](DESIGN.md): the look rules of this mod, linked to the hackathon design documents.
- [TASTE.md](TASTE.md): the owner's taste notes for this board.
- [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md): why the scripts are the way they are, and the rules and mistakes learned live.
- [UPDATING.md](UPDATING.md): how to keep the mod working across Deadlock updates.
- [../ARCHITECTURE.md](../ARCHITECTURE.md): modules and data flow.
- [../BUILD.md](../BUILD.md): validator, build, generators, live checks.
- [../INSTALL.md](../INSTALL.md): install and pak numbering.
- [../reference/CATALOG.md](../reference/CATALOG.md): every file of the module.
- [../reference/MAP.md](../reference/MAP.md): status, known limits, version history.
- [../reference/LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md): what was seen in the running game.
- [../agents/](../agents/): how the agent skills use this module (issue tracker, triage labels, domain docs).

## Build

```powershell
node detailed_postgame/scripts/validate-detailed-postgame.js
powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1 -Install
```

See [BUILD.md](../BUILD.md).

## Layout

Paths are relative to the repository root.

```text
build_detailed_postgame.ps1   the build
detailed_postgame/            the mod
  AGENTS.md                   agent entry (short)
  README.md                   user-facing page
  panorama/                   layouts, scripts, styles, images (the pak)
  scripts/                    validator, generators, verify-timeline-live.js
  art/                        sources of the replay map
  live/ shots/ raw/           live logs, screenshots, tracked raw assets
  promo/                      store texts and promo images
  docs/
    agents/                   issue tracker, triage labels, domain docs
    guide/                    this page, CONTEXT, SPEC, DESIGN, TASTE, SCRIPT-DECISIONS, UPDATING
    reference/                CATALOG, MAP, LIVE-VERIFIED
    ARCHITECTURE.md BUILD.md INSTALL.md
```

## Other mods

When two paks in `addons` ship the same file, the game loads the one with the lower number. Observer HUD (pak10) and DLF (pak01) override the same post-game page and win over pak11; ShowRank does not clash. Never edit `observer_hud/` for this mod (the only exceptions are the board's own `pg_*` files and its validator, to keep the two boards in sync).

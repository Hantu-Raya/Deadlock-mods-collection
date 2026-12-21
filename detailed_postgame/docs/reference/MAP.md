# Map: Detailed Postgame

## Destination

Detailed Postgame is the standalone post-game stats board for any player, shipped as one pak, `pak11_dir.vpk`, plus a MATCH REPLAY page on the same stock post-game page. It is a fork of Observer HUD's Night Shift board without the observer extras. [SPEC.md](../guide/SPEC.md) describes the behaviour.

## Notes

- [CONTEXT.md](../guide/CONTEXT.md) defines the vocabulary and [SPEC.md](../guide/SPEC.md) the behaviour.
- [README.md](../../README.md) is the page for players. [DESIGN.md](../guide/DESIGN.md) and [TASTE.md](../guide/TASTE.md) hold the look rules. [UPDATING.md](../guide/UPDATING.md) covers what to do after a Deadlock update. [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md) holds the per-script decisions.
- [CATALOG.md](CATALOG.md) lists every file of the module. [LIVE-VERIFIED.md](LIVE-VERIFIED.md) is the table of what was seen in the running game.

## Status

`MOD_VERSION` is `4` (`pg_board.js`; the credit strip and the archive name read it). v4 was released 2026-12-10 (live build 6899, hash `2166464d`). MATCH REPLAY is built on top of v4 and not released: the dev build `69e8b46d` was seen live on build 6913, the shader build `4def81f1` the volume build v5 (`1674bc1c`, 3,179,881 B, 43 assets) and the v6 shader build (3,304,213 B, 46 assets) on build 6915, all on 2026-12-20, the dev build `95720389` (3,416,865 B, 46 assets; exact cooldowns, charges, troopers, drawing, settings menu, markers) on build 6915 and the dev build `5425dfbf` (3,420,536 B, 46 assets; heroes on the demo's paths, the metadata's inserted samples dropped) the dev build `676233cd` (3,421,807 B, 46 assets; the paths on a curve through their keys) the dev build `b2596a2f` (3,433,055 B, 46 assets; play bar icons, stock ability buttons, the start gate with BEGIN NOW!) the dev build `99bc8b46` (3,430,699 B, 46 assets; the feed top left, building portraits, no pips, thinner item edges) the dev build `e3b93ab1` (3,431,556 B, 46 assets; the urn carrier as on the game's minimap) and the newest dev build `7e5afbcd` (3,432,068 B, 46 assets; every hero's ring filled) on build 6916, both on 2026-12-21, with `MOD_VERSION` still 4. Every area below is covered by validator checks (VM) and, where marked, seen live.

| Area | Validator checks | Live |
|---|---|---|
| Board on the Scoreboard screen: header, columns, plates, exact stats, slips | VM (`board:` checks) | 2026-10-29, 2026-12-10 |
| Match id copy (`CitadelPostGameCopyMatchID`, `#NSCopyEntry` fallback) | VM | 2026-10-29 |
| Souls by source, final items, slots, locks | VM | 2026-11-23 |
| Item buy times through op `it` | VM against the real relay page | 2026-11-23 |
| Row stats, row hint, row pips, saved rows (`prefs`) | VM against the real relay page | 2026-11-23 |
| Stat timeline on the lead graph | VM | 2026-11-23 (`verify-timeline-live.js` E2E) |
| Lead graph: full width, end tag, souls axis (K labels) | VM | 2026-12-10 |
| Damage breakdown and Ctrl+Shift+F8 | VM (`board: the damage breakdown ...`) | 2026-12-10 |
| Footer toaster and foot zone | VM | 2026-12-10 |
| Credit strip | VM | 2026-11-13 |
| Standalone inventory, page override against the pin | `standalone:` check | |
| MATCH REPLAY: map (SHADER volume layers and LAYERS), interiors, hero heights, the HEIGHT cut, ziplines at height and pushed by the troopers, stock-size buttons, camera, playback, side panels (exact or estimated cooldowns, charge counters, item seconds), trails at the players' heights, feed, troopers, drawing, settings menu, play bar markers, heroes on the demo's paths (EV5) and the metadata's seconds without its inserted samples (RP3) | `replay:` checks against the real relay page (needs op `mp` v2 and `ev` v2; the paths need op `pt`), demo jobs mocked | 2026-12-20, paths 2026-12-21 |

See [LIVE-VERIFIED.md](LIVE-VERIFIED.md) for each row's evidence.

## Known limits

- Only one pak owns the post-game page. With pak01 (DLF) or pak10 (Observer HUD) also installed, their board shows (lower number wins).
- The validator proves source, not rendering or CSS behaviour: every visual change needs a live check.
- The stat timeline has 40 columns (the stock graphs; no per-minute data). Assists have no graph (final, dimmed on hover); healing over time has no barrier; Healing by Type is not the player's healing for every hero and is not used.
- Damage taken is read from the Damage from Players graph and reads 10-28 % above deadlock-api's `player_damage_taken`. Heal prevented, accuracy, last hits and similar are not readable in the client.
- The commend button shows only in a match the viewer played (`.CanCommendPlayers`).
- The late item-fill timing (names filled after the first read) was not seen live yet (2026-12-10).
- Purchase times, the replay's positions and demo events need deadlock-api and a match it already has; a very new match, or one whose demo Valve no longer keeps, shows a message or a quiet line instead.
- Replay: the paths come with the demo events (one job): until they arrive, and for a match without a demo, heroes move on the metadata's seconds (straight lines between them; a hero with many ability moves can be a second off between deaths). The paths add about 1.5-1.8 MB to the job's download and 370-520 KB of relay text.
- Replay: exact cooldowns and charges need the second demo job (relay op `ev` version 5/6). Its tables vary by match: 157672819 had 111 records, 151652821 only Mirage's ultimate. Whatever is missing is estimated (`~`). Left and right drags cannot be told apart in Panorama, so while drawing both draw and the middle drag turns. Metadata has no bridge pickup times (a buff is taken when a path passes within 260 units). deadlock-api's `objective_positions` sit about 0.05 map sides off, so building positions come from the demo's entities. The map costs about 70 MB of BGRA textures while open.
- The replay's map and its engine constraints (no mouse button on events, the wheel only through a scroll panel, no global key binds, 3D transforms flatten and clip children) are in [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#engine-facts).
- The default relay clone `D:/hpv2-store` is stale (2026-12-20): it lacks ops `mp` and `ev` (and `ev` v2, the heroes' heights), so the validator's `replay:` checks need `DPS_PREFS_PAGE` pointing at a current dps/v1 page (on this PC `.tmp/hpv2-store/dps/v1/index.html`; see [BUILD.md](../BUILD.md#check)).
- The BUILDINGS shader is DirectX 11 only (Vulkan does not read the `.vcs`, and a script cannot tell which renderer runs): on Vulkan the player switches BUILDINGS to LAYERS. While pak11 is installed it replaces the game's Panorama pixel shader file for every draw (blend mode 0 is byte-identical); after a game update the shipped file may be for the old build ([UPDATING.md](../guide/UPDATING.md#2b-the-stock-panorama-shader)).

## Picking the replay up again

Where the MATCH REPLAY work stands (2026-12-21) and what a new session needs:

- **State**: everything above is built, passes the validator (69 checks) and was seen live (LIVE-VERIFIED, newest row). pak11 is not released; `MOD_VERSION` is still 4.
- **Files**: `panorama/scripts/detailed_postgame/pg_replay.js` (the whole replay), `pg_replay_tables.js` (generated, `scripts/gen-replay-tables.py`), `panorama/layout/detailed_postgame/pg_replay.xml`, `panorama/styles/detailed_postgame/pg_replay.css`, and the replay checks in `scripts/validate-detailed-postgame.js` (`replay:`).
- **Relay page**: hpv2-store `dps/v1/index.html`. Edit it in the worktree `D:/hpv2-store-rift-koth` and push with `git push origin HEAD:main`. Its tests are in `.tmp/re/` ([BUILD.md](../BUILD.md#relay-tests)). After a push, `git pull` `.tmp/hpv2-store` and build with `DPS_PREFS_PAGE` pointing at it. Bump `?ev=N` in `PAGE_URL` when the page's ops change.
- **Live loop**: build with `build_detailed_postgame.ps1`, copy `dist/.../pak11_dir.vpk` to the game's `addons/` and restart the game. In VConsole, `disconnect` then `citadel_match_details 150434964` (Ivy, many charge abilities, troopers). Open the MATCH REPLAY tab (the last nav icon). Click the map once before pressing keys (key binds need the pad's focus). Helpers for windowed launch, VConsole and the log are in `.tmp/hm_live/live_helpers.py`.
- **Test matches**: 151652821 (zipline push, rifts), 157672819 (111 exact cooldown records), 150434964 (Ivy's Air Drop holds, troopers, charges), 144484186 (switching matches).
- **Git**: the replay, its generators and assets, the docs and the screenshots the docs cite are committed on `main` ("Detailed Postgame: MATCH REPLAY page ...", 2026-12-21), not pushed. The other debug screenshots in `shots/live/` stay untracked on purpose. The relay page is committed and pushed (hpv2-store `7d25259`: RP3, EV5 paths, CD on the version 7 job; `PAGE_URL` `?ev=7`). The paths work, the play bar icons, the stock ability buttons and the start gate are committed on `main` (2026-12-21), not pushed.
- **Open ideas, not asked yet**: release notes and `MOD_VERSION` 5 for the replay; move `.tmp/re` (the relay tests and fixtures) into the hpv2-store repository; trooper and drawing settings saved across sessions (the BUILDINGS choice already is).

## Version history

Release texts live in the repository's `docs/changelogs/` (ignored by git); the first line of each is quoted.

| Version | Date | What changed |
|---|---|---|
| fork | 2026-10-29 | Forked from Observer HUD's Night Shift board (commit 5b0c767) as a separate mod, pak11. First live run on build 6821 (match 121685912): board, stock team names, Steam names on plates, graph tooltip fixes, match id copy. User decision: take the board out as a separate mod. |
| (credit) | 2026-11-13 | Credit and donate strip (`#NSCredit`); the two boards are kept in sync both ways. |
| v2 | 2026-11-14 | Game mode in the header before the match id; commend button on card hover; Street Brawl fixes (fewer than 6 players next to the centre column, READING GRAPHS bar, 6v6 after Street Brawl); the full match id; TOTAL SOULS dropped when everybody ends on the same souls; SOULS BY SOURCE dropped when empty. (`docs/changelogs/2026-11-14_detailed_postgame_v2_builds.txt`) |
| v3 | 2026-11-23 | Stat timeline on the lead graph; best-value stars move with the hover; row stats (click a row name), row hint and row pips; item buy times (deadlock-api, once per match); the buy note under FINAL ITEMS; Create Build on card hover; healing counts barriers. (`docs/changelogs/2026-11-23_detailed_postgame_v3_builds.txt`, `promo/changelog_v3.md`) |
| v4 | 2026-12-10 | DAMAGE BREAKDOWN button and Ctrl+Shift+F8; Paper look only; the stock commend plate replaces the mod's torn masks (the board ships no image); the footer toaster; the lead graph uses its full width with the end tag past the right edge; the souls axis in K; plain Graphs-screen label style; item read retries and the item tooltip fix. (`docs/changelogs/2026-12-10_detailed_postgame_v4_builds.txt`) |
| MATCH REPLAY (dev) | 2026-12-20 | The MATCH REPLAY page (user request), then "v2" of it: abilities with levels and cooldowns, items on the side panels, the low-health flash, accurate buildings, rejuvenator and bridge buff timers, trails with twelve colours and a colour bar, a base-game kill feed from the demo events. Relay ops `mp` (v2) and `ev` (hpv2-store 5738333). Not released; `MOD_VERSION` still 4. |
| MATCH REPLAY v3 (dev) | 2026-12-20 | The building shader moves into pak11 (user: pak79 is retired; its POC approach now draws the replay's buildings). BUILDINGS SHADER / LAYERS switch (SHADER default, LAYERS for Vulkan); `rp_city` texture; the shader draws each of the 109 panels of the layers stack; open indoors (`--open-indoors`, so the jungle shows); building buttons and shrines in the stock minimap's sizes and frames; the pak grows to 40 assets with `raw/shaders/vfx/panorama_pc_50_ps.vcs`. Seen live on build 6915, pak11 `4def81f1`. Superseded the same day by v5: `rp_city` and the 109-panel SHADER stack are gone. Not released; `MOD_VERSION` still 4. Design history: [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#match-replay-v3). |
| MATCH REPLAY v4 (dev) | 2026-12-20 | First volume map: `dl_midtown`'s collision mesh as world-height layers (`gen-replay-volume.py`) so the buildings have interiors and heroes can stand at their height (user: "I want to have the players to have the vertical or the elevation of the player"). Seen live as `shots/live/20261220-replay7-vol-3d.png`: outlined and noisy, 1024 px textures, 3 panels per layer. Replaced the same day by v5 (user: "too noisy and blurry", "why the outlines"). Not released; `MOD_VERSION` still 4. Design history: [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#match-replay-v5). |
| MATCH REPLAY v5 (dev; history, superseded the same day by v6) | 2026-12-20 | The SHADER map is 47 volume layers in four 2048 px textures `rp_vol_0..3` (`rp_city` removed; 29 images, 43 assets), 239 panels (6 per layer above the street's base, `PITCH_MAX` 66); no outlines, roofs lighter with height, flat darker walls, a north-west drop shadow, a cut colour; ziplines at their real height (`ZIP_H` 750); heroes at their world height from op `ev` v2 (hpv2-store 26dd987); following a hero or the HEIGHT slider cuts the map; BUILDINGS and HEIGHT in a tools panel over the right team. Seen live on build 6915, pak11 `1674bc1c` (3,179,881 B). Not released; `MOD_VERSION` still 4. Design history: [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#match-replay-v5). |
| MATCH REPLAY v6 (dev; history, superseded the same day by v7) | 2026-12-20 | The SHADER map is 47 volume layers in seven 2048 px textures `rp_vol_0..6` with the bits in alpha (32 images, 46 assets), 48 bare Images (one per layer and the ziplines) instead of 239 panels, each marched per screen pixel by the building shader (2,240 B), each laid out texel for pixel (Panorama had shrunk the 2048 px textures to about 800 px): roof / wall rule, NPR rim, opaque hit and transparent miss, grey-brown palette; `add_walls` and `tidy()` clean the layers; free camera (`PITCH_MAX` 76, `ZOOM_MAX` 10); the bridge buff marker at the spawner entities' coordinates (-3936, 136, 912) and (3936, -128, 912) on the deck height. Seen live on build 6915 (shots `replay16`, `replay17`); pak11 3,304,213 B before the final live check, which the live-verified table records. Not released; `MOD_VERSION` still 4. Evidence: `.tmp/re/panorama/FINDINGS.md`, `.tmp/re/midtown/FINDINGS.md`. Design history: [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#match-replay-v6). |
| MATCH REPLAY v7 (dev) | 2026-12-20 | Lane cables at real 3D height (`ZIPS`) on one view-sized UICanvas over the 3D map (a canvas inside the `RPView` box draws nothing), glow, team-coloured core, hollow where no team can ride; drop line from a mid-air hero to the surface under him (`GROUND`, a 256 x 256 grid written by `gen-replay-volume.py`, which gains `--from-textures`); dying hero lingers 8 s with the skull; sapphire-north / amber-south tint in the building shader (`TINT_M` (1.0, 0.2, -1.0), code still 2,272 B); header mirrored about the clock with team net worth; rift (op `ev` v3: `RF`, `RP`, `NW`; hpv2-store 53dc08e) with a map icon, capture ring and the `#RPKoth` meter; Graphs nav icon fix. Seen live on build 6915 (shots `replay25-*`), pak11 `567ad83a` (3,369,888 B, 46 assets). Not released; `MOD_VERSION` still 4. Design history: [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#match-replay-v7). |

For the line-by-line v4 notes (what v4 left out of the Observer HUD fork) see [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md#fork-of-observer-huds-board).

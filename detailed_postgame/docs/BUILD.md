# Build and check

Run from the repository root (`D:/Deadlock-mods-collection`). The validator needs only Node. The build needs Deadlock, the Source 2 compiler (`sr2compiler`), `vpkeditcli`, Source2Viewer-CLI and 7-Zip (found by `scripts/source2_package_pipeline.ps1`). Launching Deadlock, installing and publishing are decisions for a person.

## Source boundaries

- Edit `detailed_postgame/panorama/`, `detailed_postgame/scripts/validate-detailed-postgame.js` and `build_detailed_postgame.ps1`. Never edit `_detailed_postgame_build/`, `dist/detailed_postgame/`, VPKs or archives. Of `observer_hud/`, edit only the board's own `pg_*` files and its validator, to keep the two boards in sync.

## Commands

```powershell
node detailed_postgame/scripts/validate-detailed-postgame.js
powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1            # validator + dist\detailed_postgame + dist\Detailed_Postgame_v<ver>_<yy.MM.dd>.7z
powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1 -Install   # also installs pak11 on this PC
node detailed_postgame/scripts/verify-timeline-live.js <metadata.json> [console.log|-] [label]   # live stat timeline E2E
py detailed_postgame/scripts/gen-replay-map.py [--from-heights] [--open-indoors] [--fetch-lanes]   # the replay map images (ground, lanes, nav, the LAYERS level images) + the REPLAY-ART block in pg_replay.js
py detailed_postgame/scripts/gen-replay-volume.py   # the SHADER map's volume textures rp_vol_0..46 (a layer each: outline distance, heights, light; about 6 minutes) + the REPLAY-VOL block in pg_replay.js (run before gen-replay-shader.py)
py detailed_postgame/scripts/gen-replay-shader.py   # raw/shaders/vfx/panorama_pc_50_ps.vcs (the building shader)
py detailed_postgame/scripts/gen-replay-tables.py [--fetch]                       # pg_replay_tables.js (hero abilities, ability and item records) from GameTracking vdata; --fetch after a game update
```

## Check

`node detailed_postgame/scripts/validate-detailed-postgame.js` is the whole check. What it is and does:

- The validator runs the board in the same synthetic dashboard VM as Observer HUD's (copied, not shared) and writes `.tmp/detailed-postgame-validate.json`. It proves no rendering or CSS behaviour. `DPS_CHECK=<text>` runs only matching checks.
- The replay checks (`replay:`) run `pg_replay.js` against the real dps/v1 page, which must have op `mp` v2 and op `ev` v2 (hpv2-store commit 26dd987: the eleventh demo query, every player's z once a second). A clone older than that fails them: the default `D:/hpv2-store` clone is stale, so run `DPS_PREFS_PAGE=<current dps/v1/index.html> node detailed_postgame/scripts/validate-detailed-postgame.js` (on this PC: `DPS_PREFS_PAGE=D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html`). They cover both BUILDINGS modes (SHADER: 48 leaves = 47 bare layer Images, each of its own `rp_vol_L`, plus the ziplines Image, wash values with the red channel set, such as `#280000` for layer 0, `#8a0000` for the street's layer 11 and `#ff0000` for layer 46; the layer panels `VOL.pad` texels wider than the map on every side; LAYERS: the level images, the choice kept) and the stock button sizes. The validator mocks deadlock-api's demo jobs (`web.demo` = the rows of the page's eleven `EV_QUERIES`, served as zstd ndjson; `replayDemo()` is the synthetic match's demo).
- The scripts ship unminified (no Closure step), so the validator tests the exact shipped source.
- `DPS_REAL_CD=<match>,<match>` (with `DPS_CHECK=none` to skip the checks; `DPS_REAL_STEP` seconds between samples, default 3) and `DPS_REAL_PENDING=<match>` run the real page and mod over recorded deadlock-api traffic (`.tmp/re/cooldowns/cdcheck/live.js <match>` records it into `cdcheck/cache`; `DPS_REAL_CACHE` moves it) and print `REALCD` / `REALPENDING` lines: every `~` ability, charge counter or item with the time it showed. A diagnosis, not a check.
- `DPS_PREFS_PAGE` (default `D:/hpv2-store/dps/v1/index.html`) is the relay page the validator loads. It stops with "the save page is missing" when the file does not exist (clone `Hantu-Raya/hpv2-store` there). The replay checks need a clone with op `mp` v2 and op `ev` v2 (hero heights): an older copy (the header comment of the `D:/hpv2-store` clone on this PC on 2026-12-20 lists only `hello`, `r`, `w`, `it`; it lacks op ev v2) fails them. Point `DPS_PREFS_PAGE` at a current copy (or `git pull` the clone): the full validator, 55 checks, passed on 2026-12-20 with `DPS_PREFS_PAGE=D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html`. This machine builds with `DPS_PREFS_PAGE=D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html`, a clone of hpv2-store main; `git pull` it after pushing the page.
- The check `replay shader: pak11 ships the patched Panorama pixel shader, and the script, the layer textures and the shader agree on their layout` proves that `raw/` holds the shader only, that the build ships it and compiles `rp_vol_0..46`, that the texture size, padding, layer count and packing (`VOL_TEX`, `VOL_PAD`, `LAYERS`, `PT`, `GS`, `COV_S` in `gen-replay-shader.py`, `PER_TEX`, `OUT`, `PAD`, `COV_S` and the `V_*` values in `gen-replay-volume.py`, `VOL` in `pg_replay.js`) agree, that the padding covers the march at `PITCH_MAX`, that coverage and value are sampled bilinearly in a ray-marched loop (the distance to the outline a step outside it, `HS` inside), that a wall is a hit that came in through the outline's side and a face one whose value climbs, that a roof takes the hillshade from the texture's blue, that thin facades are grown before the distance is taken, that every `rp_vol` texture is a 1608 px image tagged srgb (as the engine reads it; the bytes are sRGB-encoded for that), and that `.RPCityImg` (the class name of the shader Images, kept from the first version) uses `hue`. The validator has 69 checks.
- `DPS_CHECK=<text>` runs only the checks whose name contains the text (also named above). `DPS_ATTRIB=1` switches on the validator's attribution of native calls to their callers (for chasing the op budget below); neither is needed for the release gate, so run the full validator before a release.
- The op budget of the board (`BUDGET_BOARD`): at most 12 native calls a second while its page shows and nothing changes (the fit check reads the page width once per 1 s check), one visibility check a second while hidden.
- The validator also proves the pak inventory: the shipped tree is exactly the files listed in [CATALOG.md](reference/CATALOG.md), no file loads anything from `observer_hud/`, every include resolves, and the page override equals the pinned stock page plus the loader include and `#ReplayScreen` (against `observer_hud/stock-pin.json`).
- The `board: the damage breakdown ...` check ports Observer HUD's check of the same name and greps the shipped files for the removed names (`setLook`, `onPgConfig`, `OHPG1:cfg:`, `PG_ASK`, `PG_HELLO`).
- Validators only prove the source. Verify every visual change live before reporting it done.

## Build

`build_detailed_postgame.ps1` runs four steps:

1. `node --check` on every shipped script, then the validator.
2. Stage `detailed_postgame/panorama` into `_detailed_postgame_build/` (never edit it) and compile with the Source 2 compiler (`DOTNET_ROLL_FORWARD=Major` if unset). Then copy `detailed_postgame/raw/` into the compiled tree as it is (the `$raw` list: `shaders/vfx/panorama_pc_50_ps.vcs`; the build does not compile shaders and stops with "Missing raw/..." if the file is absent).
3. Pack `dist\detailed_postgame\game\citadel\addons\pak11_dir.vpk` and compare the packed tree with the exact asset list in the script (the list must equal the validator's and [CATALOG.md](reference/CATALOG.md)'s: change all three together). The replay's image list (`$images`) is 72 images, each compiled from a `.png` + `.vtex`: `rp_ground`, `rp_lanes`, `rp_nav`, `rp_vol_0..46`, `rp_roof_01..11`, `rp_wall_01..11`. The pak holds 86 assets in all (4 layouts, 6 scripts, 3 styles, 72 images and the raw shader; its size and md5 are in the live-verified table; v6 was 46 assets with 32 images, 3,304,213 B on 2026-12-20, md5 `2236d7313092365f5e605bf3776ca979`; v5 was 43 assets, 3,179,881 B, md5 `1674bc1c0971ddc53b75aa435a213b2f`, history).
4. Write `dist\Detailed_Postgame_v<ver>_<yy.MM.dd>.7z`, which holds only `pak11_dir.vpk`. `<ver>` is `MOD_VERSION` read from `pg_board.js`.

`-Install` also copies pak11 into the first Deadlock found in a usual Steam library, keeps a timestamped `.backup_*` of the pak it replaces, checks the installed hash, and warns when an installed lower-numbered pak also overrides the post-game page.

The scripts ship unminified (no Closure step), so the validator tests the exact shipped source.

## Generators

All generated files are checked in. Rerun them only for the reason given.

| Script | Writes | Run when |
|---|---|---|
| `py detailed_postgame/scripts/gen-replay-map.py [--from-heights] [--fetch-lanes]` | `panorama/images/detailed_postgame/replay/*.png` and `.vtex`, and the `REPLAY-ART` block in `pg_replay.js` | The map art changes. `--open-indoors` takes the roofs off the rooms: every level pixel on the stock minimap's walkable floor (`minimap_midtown_mid_psd.png` alpha > 0.5, eroded 3 px of 1024) becomes street and pieces under `MIN_PX` are dropped; it rewrites `art/replay_levels.png` and writes `art/replay_indoors.png`, and needs the stock minimap image at `.tmp/stockmm/panorama/images/minimap/base/minimap_midtown_mid_psd.png` (only for this flag). Sources: `art/replay_levels.png` (8-bit level per pixel, made once with `--from-heights`) and `art/replay_lanes.json` (zipline polylines; `--fetch-lanes` refreshes them from deadlock-api's map asset). |
| `py detailed_postgame/scripts/gen-replay-tables.py [--fetch]` | `pg_replay_tables.js` (`RP_TABLES`: hero abilities, ability and item records, and `tiers`: the ultimates and the `GAME_CHANGING` list the hero statuses are ordered by) from GameTracking vdata (`heroes.vdata`, `abilities.vdata`, `steam.inf`) | `--fetch` after a game update (refreshes the cache `.tmp/gt/` and records the GameTracking commit and `ClientVersion`); without it the cached files are read. `--gt DIR` uses another directory. Deterministic output: sorted keys, one compact record per line. |
| `py detailed_postgame/scripts/gen-replay-volume.py [--deadlock <Deadlock dir>]` | `panorama/images/detailed_postgame/replay/rp_vol_0..46` (`.png` + `.vtex`, 1608 x 1608: the map's 1536 texels plus 36 of padding on every side; a layer each, its outline as a distance in red, its value in green, the light in blue; 11.7 MB of PNG), the `REPLAY-VOL` block in `pg_replay.js`, previews in `.tmp/replay_volume/` (`cut_<z>.png`) | The SHADER map's geometry changes (a game update that moves `dl_midtown`, `Z0`, the layer height or the cleaning). Input: `maps/dl_midtown/world_physics.vmdl_c` from the installed game, exported to `.glb` by Source2Viewer-CLI into `.tmp/dlm/phys` (reused when present; the tool is expected at `.tmp/source2viewer-cli/Source2Viewer-CLI.exe`, only for the export), and the stock minimap image `.tmp/stockmm/panorama/images/minimap/base/minimap_midtown_mid_psd.png` (its alpha is the playable outline). Needs python `numpy`, `scipy`, `pillow`, `moderngl`. Run it before `gen-replay-shader.py`: the shader's constants (`VOL_TEX`, `VOL_PAD`, `LAYERS`, `PT`, `COV_S`) must equal the new `VOL` block, and the validator compares them. `gen-replay-map.py` is independent (it makes the LAYERS images, lanes, nav and ground). |
| `py detailed_postgame/scripts/gen-replay-shader.py` | `raw/shaders/vfx/panorama_pc_50_ps.vcs` (tracked, md5 `2dc9c9620ea5a065c9b75c8ce89b1211`, 12,640 B): the game's Panorama pixel shader with the `hue` blend mode's textured variants (17, 26, 35) replaced by `scripts/shader/buildings.hlsl` (the buildings code is 2,260 B, padded to the 2,272 B of those slots: a different size breaks every Panorama draw) | The shader changes, or the game's stock file changes (see [UPDATING.md](guide/UPDATING.md#2b-the-stock-panorama-shader)). Needs the game installed (the stock file in `core/shaders_pc_dir.vpk` and the zstd dictionary in `materialsystem2.dll`), `d3dcompiler_47.dll` and the python `vpk` module. It refuses to run when the stock file's md5 is not the expected one. |
| `node detailed_postgame/scripts/gen-item-names.js [--game <citadel dir>] [--page <index.html>] [--check <metadata.json>...]` | The item class names between the `ITEM-NAMES` markers of the relay page (`D:/hpv2-store/dps/v1/index.html`) | A patch adds items. Source: the game's `citadel_gc_mod_names` English file, every `upgrade_*` key. `--check` proves ids against saved metadata. |

The icon tables `pg_damage_icons.js` and `pg_item_icons.js` are not generated here: see [UPDATING.md](guide/UPDATING.md#3-icon-tables).

## Live checks

- Live acceptance: launching Deadlock needs the user's consent. Fully restart after replacing pak11, open a match (`citadel_match_details <id>` in VConsole), check the Scoreboard screen and `console.log` for `[DPS]` lines and errors, and record the client build and the pak11 hash.
- Live test loop: a pak change needs a game restart (no retail Panorama reload). Do not relaunch for anything else: in a running game `citadel_match_details <id>` (sent until `[DPS] board shown`) and the nav click load the replay with its demo events in about 6 s.
- Console lines use `[DPS]`. The `[DPS] data` lines are the E2E artifact (the replay's is `[DPS] data replay {match, dur, chunks, ms, players, deaths, objs}`).
- Timeline end to end: `node detailed_postgame/scripts/verify-timeline-live.js <metadata.json> [console.log|-] [label]` reads the newest `[DPS] data timeline` block from Deadlock's `console.log` and compares it with deadlock-api's metadata for the same match (deaths and kills exact from `death_details`; souls, damage, healing as running totals, within 3 % of the nearest column at each metadata snapshot). It writes `detailed_postgame/live/<match>[-<label>]-timeline-verify.json` and exits non-zero on any mismatch.
- Record the result in [LIVE-VERIFIED.md](reference/LIVE-VERIFIED.md): date, client build, pak11 hash, other paks, what was seen. Logs go to `live/`, screenshots to `shots/live/`.

## Relay tests

The dps/v1 page has its own tests outside the repo, under `D:/Deadlock-mods-collection/.tmp/re/` (git-ignored scratch). They run the real page in `node:vm` against deadlock-api jobs recorded in each folder's `fixtures/` and compare the reply text. Run all four after any page change (`cd` into the folder, `node <test>`; each prints `ALL ASSERTIONS PASSED`):

| Test | Checks |
|---|---|
| `rift/test-relay-ev3.js` | op `ev` versions 1 to 3 against the page before them, byte for byte |
| `zipline/test-relay-ev4.js` | version 4 (EV4, 16 queries, zipline nodes); versions 1 to 3 unchanged |
| `positions/test-relay-pt.js` | op `mp` version 3 (RP3: every path `duration_s` + 1 samples) and op `ev` version 7 (EV5, PT the paths: one job of 16 queries, query 10 the pawns' rows, within `PT_EPS` of the 8 Hz rows, in place and time with RP3) for 151652821 (its recorded version 7 job), 150434964 and 157672819; version 8 = version 6's CD2 |
| `cooldowns/test-relay-cd.js` | versions 5 (CD1) and 6 (CD2) against an independent reading of the recorded rows (`referenceCD`) for 157672819, 151652821 and 150434964 (Ivy's Air Drop: one window per cast); version 6's troopers decode back to every minimap row; versions 1 to 4 byte-identical to `fixtures/index.parent.html` |
| `debuff/test-relay-st.js <page> <match>` | op `st` (SP1) from the live deadlock-api (responses cached in `debuff/cache/`, so a second run is offline): asks op `ev` version 8, then `st`, prints the text. The probe comparison for 158203530 and 151652821 is in [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#match-replay-hero-statuses-op-st) |
| `debuff/test-relay-st2.js <page> <match> [out]`, `debuff/cmp_sp2.py out <match>` | op `st` with `v: 2` (SP2), same cache and harness as `test-relay-st.js`; `cmp_sp2.py` counts the relay's spans per state against the second probe's mask spans (`.tmp/debuff_probe2`, same bits, loaded from its cached ndjson: 158203530, 158209235, 158214162, 158188001, 158187090). With `v` absent `test-relay-st.js` must still print the SP1 text byte for byte (158203530: 3,378 characters) |

A change to the page's queries makes the recorded jobs stale. `GENQ=1 node test-relay-cd.js` writes the queries the page now posts (`cdw/cd_queries_<match>.json`, `cdw/cd6_queries_<match>.json`). Then `node record-job.js <match> fixtures/cd_<match> cdw/cd_queries_<match>.json` records each job from deadlock-api (about 15 to 70 s each). `live-texts.js <match>` fetches a real match's EV4 and CD texts through the page into `live/`.

## Working notes

- Observer HUD testing: its pak10 owns the post-game page over pak11, so test it alone and delete pak10 afterwards. Its build needs `-ToolsRoot D:\Deadlock-mods-collection` (vpkeditcli lives here) and overwrites its public release 7z in `dist\observer`; copy the original back from `dist\observer\old`.
- The user's other paks in `citadel\addons` vanished twice during a session (cause unknown, not our scripts). Their copies are in `C:\Users\Administrator\Desktop\work`; check the folder before and after testing and tell the user.
- Codex PR reviews can fail on its usage limit; then run the repo reviewer and fix what it finds before merging.
- Changelog: `docs/changelogs/<date>_detailed_postgame_v<N>_builds.txt` holds one line per change, `text, Category`, with exactly one comma per line; regenerate the `_discord.md` from it.
- Release texts: the mod descriptions are `promo/gamebanana.html` and `promo/discord.txt` (they stay where they are); the version changelog goes to `docs/changelogs/<date>_detailed_postgame_v<N>_builds.txt` and `_discord.md` in the repository's own `docs/` folder (ignored by git). Bump `MOD_VERSION` for a release ([SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#credit-strip-and-release)).

# Updating Detailed Postgame after a Deadlock update

A runbook for a new Deadlock build. Follow it from top to bottom. Commands run from the repository root. Installing, launching Deadlock and publishing are separate decisions for a person; nothing here posts anything. The board has no VData, so a patch cannot break it by moving values: only the stock post-game page, the stock graphs and tooltips it reads, the generated tables, the map, and the relay can move under it.

## 0. Setup

- The GameTracking clone is not needed: `gen-replay-tables.py --fetch` downloads three files from SteamDatabase/GameTracking-Deadlock master into `.tmp/gt/`.
- The relay clone is `D:/hpv2-store` (the validator reads `dps/v1/index.html`, or `DPS_PREFS_PAGE`). Pull it first.
- The installed game is under `<Steam library>/steamapps/common/Deadlock/game/citadel`; `gen-item-names.js --game` takes it.

## 1. Stock page override

The page override `post_game/citadel_db_page_post_game_new.xml` is the stock page plus our additions. The validator checks it against the pin in `observer_hud/stock-pin.json` (Observer HUD's GameTracking pin).

1. Run Observer HUD's update flow first (`py observer_hud/scripts/game-update.py`, then `refresh-stock.py`, see its own `UPDATING.md` in the hackathon repository): it moves the pin and the stock copy of the page.
2. If the stock `citadel_db_page_post_game_new.xml` changed, port the change into our override by hand: keep the `pg_loader.vjs_c` include and `#ReplayScreen` (after `#GraphsScreen`), and keep the Play Again flame `src` removed.
3. Run the validator. The check `standalone: only its own detailed_postgame files ... the page is the pinned stock page plus the loader and the replay screen` fails until the page matches the pin.

Other things the board reads from the stock page that a patch can rename: scoreboard row ids and the bound values (`STATS`, `BIND`), tooltip labels for Souls by Source (`SOURCES`), the graph tooltip rows and `#ColorBar`, `CitadelModIcon` / `CitadelModDetailsTooltip`, the footer ids (`.CarouselNav`, `#ReplayButton`, `FooterBarBR`), `CitadelPostGameCopyMatchID`. After a patch, always do the live check in [BUILD.md](../BUILD.md#live-checks).

## 2. Generated tables

- `py detailed_postgame/scripts/gen-replay-tables.py --fetch` rewrites `pg_replay_tables.js` (hero abilities, ability and item records) and records the GameTracking commit and `ClientVersion` in its header. Review the diff: new heroes and abilities show up here.
- `node detailed_postgame/scripts/gen-item-names.js` after a patch that adds items (it writes the class names into the relay page, which then needs a commit and a push to hpv2-store).
- `py detailed_postgame/scripts/gen-replay-map.py --fetch-lanes` only when the map or its ziplines changed; after a game update that moves `dl_midtown`'s geometry rerun `py detailed_postgame/scripts/gen-replay-volume.py` (the SHADER map's layers) and then `gen-replay-shader.py`, and check `ZIP_H` against deadlock-api's zipline heights. The building positions in `pg_replay.js` (`BUILDINGS`) came from one demo (match 151652821) and are changed by hand; the blockout levels come from `art/replay_levels.png`.
- The mid-boss and bridge buff timing constants in `pg_replay.js` come from `misc.vdata` (`neutral_camp_midboss`, `citadel_item_powerup_spawner`); re-check them when the patch notes mention the mid-boss, rejuvenator or bridge buffs.

## 2b. The stock Panorama shader

pak11 ships `raw/shaders/vfx/panorama_pc_50_ps.vcs`, built from the game's own file. It replaces the stock shader for every Panorama draw while pak11 is installed, so after a game update check it first.

1. Read the md5 of `shaders/vfx/panorama_pc_50_ps.vcs` in the game's `core/shaders_pc_dir.vpk`. The expected one is `9f68f36bcb6cfe792c50a3de8a9cb59c` (builds 6913 and 6915).
2. If it differs, `gen-replay-shader.py` refuses to run, and the shipped file is for the old build: shipping it would replace a newer stock shader for every Panorama draw. Update `STOCK_MD5` in the script and `scripts/shader/stock_combos.txt` (Source2Viewer-CLI `--shader_list_combos` of the new file), rerun `py detailed_postgame/scripts/gen-replay-shader.py`, rebuild, and check a Panorama screen and the replay live (SHADER and LAYERS).
3. Until a rebuilt pak11 ships, the installed one puts the old build's shader in place of the new one for every Panorama draw. Tell users to take pak11 out of `addons` until the update is out. The replay's LAYERS switch does not help: the engine loads the file whatever the mode.

## 3. Icon tables

`pg_damage_icons.js` and `pg_item_icons.js` are generated in `observer_hud` (`make-damage-icons.py`, `refresh-stock.py`) and copied here byte for byte. Never edit them here: regenerate in observer_hud, copy again, rerun both validators.

## 4. The relay page

The relay is hpv2-store's `dps/v1`. A game update changes it only for item names (step 2) or when deadlock-api changes its match metadata or demo query format (ops `it`, `mp`, `ev`). The replay's `hello` check says "THE REPLAY PAGE IS OUT OF DATE" when the page lacks `mp`. Observer HUD's board (pak10) uses the same page, so keep both working. Op contract: the comments of the relay page (`.tmp/replay_v2/CONTRACT.md` is the working text).

## 5. Gates

1. `node detailed_postgame/scripts/validate-detailed-postgame.js` passes.
2. `powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1` passes and the pak inventory matches.
3. The live check after a full restart: open a match, check the board, the stat timeline hover, an items hover, the footer toaster, the damage breakdown, and MATCH REPLAY with its demo events; run `verify-timeline-live.js` on one match. Record it in [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md).
4. Update [MAP.md](../reference/MAP.md) (status, changelog) and, for a release, `MOD_VERSION` and the texts named in [BUILD.md](../BUILD.md#working-notes).

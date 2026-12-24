# Updating Detailed Postgame after a Deadlock update

A runbook for a new Deadlock build. Do the sections and their steps in order. Run commands from `D:/Deadlock-mods-collection` in PowerShell unless a step says otherwise. Installing, launching Deadlock and publishing are separate decisions for a person, and nothing here posts anything.

The board has no VData, so a patch cannot break it by moving values. What can move under it: the stock post-game page, the stock graphs and tooltips it reads, the stock Panorama shader, the generated tables, the map and the relay.

## 0. Setup

1. Pull the relay worktree, which you edit:

   ```powershell
   git -C D:/hpv2-store-rift-koth pull --ff-only
   ```

2. Pull the validator's relay clone:

   ```powershell
   git -C D:/Deadlock-mods-collection/.tmp/hpv2-store pull --ff-only
   ```

3. Point the validator and the build at that clone:

   ```powershell
   $env:DPS_PREFS_PAGE = 'D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html'
   ```

The clone `D:/hpv2-store` is stale. Do not use it. A clone of GameTracking is not needed for the replay tables. Section 1's report does need one: `$env:GT_REPO`, by default `D:/tools/gt/GameTracking-Deadlock`.

## 1. Stock page override

The override `post_game/citadel_db_page_post_game_new.xml` is the stock page plus our additions. The validator checks it against the pin in `observer_hud/stock-pin.json`. The pin is moved by Observer HUD's update flow in the repository `D:/deadlock-night-shift-hackathon` (its `docs/guide/UPDATING.md`).

1. Get the report, from `D:/deadlock-night-shift-hackathon`:

   ```powershell
   py observer_hud/scripts/game-update.py
   ```

2. Refresh the stock copies and the pin, from the same folder. If the report has no `override-drift` finding:

   ```powershell
   py observer_hud/scripts/game-update.py --apply
   ```

   If it has one (a changed post-game page is one), `--apply` runs nothing. First port each drifted file into Observer HUD's override, then pin the new bases. Give the `--repo` and `--commit` that the report prints:

   ```powershell
   py observer_hud/scripts/refresh-stock.py --repo <clone> --commit <rev> --accept
   ```

3. Read the change to the stock page, from the same folder:

   ```powershell
   git diff -- observer_hud/stock/citadel_db_page_post_game_new.xml
   ```

4. If the page changed, port the change into our override by hand.
5. Keep the `pg_loader.vjs_c` include in the override.
6. Keep `#ReplayScreen` after `#GraphsScreen`.
7. Keep the Play Again flame `src` removed.
8. Copy the new pin into this repository:

   ```powershell
   Copy-Item D:/deadlock-night-shift-hackathon/observer_hud/stock-pin.json D:/Deadlock-mods-collection/observer_hud/stock-pin.json
   ```

`--apply` also refuses to run while other blocking findings are open. Follow that runbook for them.

A patch can also rename things the board reads from the stock page. Check these in the live check (step 5): scoreboard row ids and bound values (`STATS`, `BIND`), tooltip labels for Souls by Source (`SOURCES`), the graph tooltip rows and `#ColorBar`, `CitadelModIcon` and `CitadelModDetailsTooltip`, the footer ids (`.CarouselNav`, `#ReplayButton`, `FooterBarBR`) and `CitadelPostGameCopyMatchID`.

## 2. Generated tables and map

1. Regenerate the replay tables:

   ```powershell
   py detailed_postgame/scripts/gen-replay-tables.py --fetch
   ```

2. Review the diff of `pg_replay_tables.js`, where new heroes and abilities show up. Its header records the GameTracking commit and `ClientVersion`.
3. If the patch adds items, write their names into the relay worktree:

   ```powershell
   node detailed_postgame/scripts/gen-item-names.js --page D:/hpv2-store-rift-koth/dps/v1/index.html
   ```

4. If the geometry of `dl_midtown` or its lane cables changed, delete the old exports `.tmp/dlm/phys` and `.tmp/dlm/ents2` (the generator reuses them), then regenerate the map:

   ```powershell
   py detailed_postgame/scripts/gen-replay-volume.py
   ```

5. After step 4, regenerate the shader:

   ```powershell
   py detailed_postgame/scripts/gen-replay-shader.py
   ```

6. If buildings moved, edit `BUILDINGS` in `pg_replay_model.js` by hand. Its positions came from one demo (match 151652821).
7. If the patch notes mention the mid-boss, rejuvenator or bridge buffs, re-check their timing constants in `pg_replay_model.js` against `misc.vdata` (`neutral_camp_midboss`, `citadel_item_powerup_spawner`).
10. If the game's winter snow sheet changed, copy it again into `pg_snow.css`.

## 2b. The stock Panorama shader

pak11 ships two shader files in `raw/shaders/vfx/`, each built from the game's own file for one renderer. Each replaces that stock shader for every Panorama draw while pak11 is installed, so a file built for an old game build replaces a newer stock shader. Do steps 1 and 2 as soon as the update arrives.

| Renderer | File in `shaders/vfx/` | Stock package in `game/core` | Pinned md5 | Constant in `scripts/gen-replay-shader.py` |
|---|---|---|---|---|
| DirectX 11 | `panorama_pc_50_ps.vcs` | `shaders_pc_dir.vpk` | `9f68f36bcb6cfe792c50a3de8a9cb59c` (builds 6913 to 6942) | `STOCK_MD5` |
| Vulkan | `panorama_vulkan_50_ps.vcs` | `shaders_vulkan_dir.vpk` | `20682e2d6d21d9db638d6719a53f63d4` (build 6953) | `STOCK_VK_MD5` |

1. Read the md5 of both stock shaders:
   ```powershell
   py -c "import hashlib,vpk; [print(n, hashlib.md5(vpk.open(rf'F:\SteamLibrary\steamapps\common\Deadlock\game\core\shaders_{n}_dir.vpk')[f'shaders/vfx/panorama_{n}_50_ps.vcs'].read()).hexdigest()) for n in ('pc', 'vulkan')]"
   ```

2. If either differs from the table, tell users to take pak11 out of `addons` until the update is out. Then do steps 3 to 7.
3. Put each new md5 in its constant and in the table. For Vulkan, also update `VK_STOCK_MD5` in `tests/package.js`, and the file sizes that check reads if they changed.
4. Extract the new DirectX 11 stock file:

   ```powershell
   .tmp/source2viewer-cli/Source2Viewer-CLI.exe -i F:/SteamLibrary/steamapps/common/Deadlock/game/core/shaders_pc_dir.vpk -f shaders/vfx/panorama_pc_50_ps.vcs -o .tmp/shader_stock
   ```

5. List its combos, and replace `scripts/shader/stock_combos.txt` with the table. The Vulkan records are in the same order.

   ```powershell
   .tmp/source2viewer-cli/Source2Viewer-CLI.exe -i .tmp/shader_stock/shaders/vfx/panorama_pc_50_ps.vcs --shader_list_combos
   ```

6. If the Vulkan stock file changed, check with `spirv-dis` (SPIRV-Tools, not in the repository) that its variants still have the [slots and entry point](../../../docs/2026-12-19-panorama-custom-shader-research.md#the-vulkan-file) the generator uses. A new record version shows as an error from `vcs_tool.py`.
7. Regenerate both files (this needs [DXC](../BUILD.md#gen-replay-shaderpy)):

   ```powershell
   py detailed_postgame/scripts/gen-replay-shader.py
   ```

The rebuilt pak is checked on a Panorama screen and in the replay in section 5.

## 3. Icon tables

`pg_damage_icons.js` and `pg_item_icons.js` are generated in Observer HUD by `refresh-stock.py` (run by step 1.2), as `oh_damage_icons.js` and `oh_item_icons.js`. Never edit the copies here.

1. Copy the damage icons:

   ```powershell
   Copy-Item D:/deadlock-night-shift-hackathon/observer_hud/panorama/scripts/observer_hud/oh_damage_icons.js detailed_postgame/panorama/scripts/detailed_postgame/pg_damage_icons.js
   ```

2. Copy the item icons:

   ```powershell
   Copy-Item D:/deadlock-night-shift-hackathon/observer_hud/panorama/scripts/observer_hud/oh_item_icons.js detailed_postgame/panorama/scripts/detailed_postgame/pg_item_icons.js
   ```

## 4. The relay page

The relay is hpv2-store's `dps/v1` ([contract](../ARCHITECTURE.md#the-relay-and-deadlock-api)). A game update changes it only for item names (step 2.3), or when deadlock-api changes its match metadata or demo query format (ops `it`, `mp`, `ev`, `st`). The page is also used by Observer HUD builds that load `dps/v1`, so keep `r`, `w` and `it` working.

Skip this section if the page did not change.

1. If the page's ops changed, raise the number in `PAGE_URL` (`?ev=`) in `pg_replay_feed.js`.
2. Run the five [relay tests](../BUILD.md#relay-tests).
3. Stage the page:

   ```powershell
   git -C D:/hpv2-store-rift-koth add dps/v1/index.html
   ```

4. Commit it:

   ```powershell
   git -C D:/hpv2-store-rift-koth commit -m "dps/v1: update for the new game build"
   ```

5. Push it (publishing is a person's decision):

   ```powershell
   git -C D:/hpv2-store-rift-koth push origin HEAD:main
   ```

6. Pull the validator's clone:

   ```powershell
   git -C D:/Deadlock-mods-collection/.tmp/hpv2-store pull --ff-only
   ```

## 5. Gates

1. Run the validator:

   ```powershell
   node detailed_postgame/scripts/validate-detailed-postgame.js
   ```

2. Run the build, which also checks the pak inventory:

   ```powershell
   powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1
   ```

3. Do the [live checks](../BUILD.md#live-checks) with the user's consent.
4. Check the board.
5. Hover the stat timeline.
6. Hover a player's items.
7. Check the footer toaster.
8. Open the damage breakdown.
9. Open MATCH REPLAY and wait for its demo events.
10. Follow a hero behind a building: the hole shows him. Unfollow: it closes.
11. Run the [timeline check](../BUILD.md#timeline-end-to-end) on one match.
12. Record the result in [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md).
13. Update the status and changelog in [MAP.md](../reference/MAP.md).
14. For a release, bump `MOD_VERSION` and write the texts named in [BUILD.md](../BUILD.md#working-notes).

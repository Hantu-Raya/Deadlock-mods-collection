# Build and check

Run every command from the repository root (`D:/Deadlock-mods-collection`), in PowerShell. Launching Deadlock, installing and publishing are decisions for a person.

## Requirements

| Task | Needs |
|---|---|
| Check | Node, and a current copy of the relay page `dps/v1/index.html` |
| Build | The check's needs, plus the Source 2 compiler (`sr2compiler\New folder.exe`), `vpkeditcli.exe` (`vpk cli\`), Source2Viewer-CLI (`.tmp\vrf-cli-19.2\` or `.tmp\source2viewer-cli\`) and 7-Zip |
| `-Install` | A Deadlock in a usual Steam library folder |

The build finds these tools through `scripts/source2_package_pipeline.ps1` and its own candidate paths.

## Source boundaries

- Edit `detailed_postgame/panorama/`, `detailed_postgame/scripts/`, `detailed_postgame/tests/` and `build_detailed_postgame.ps1`.
- Never edit `_detailed_postgame_build/`, `dist/detailed_postgame/`, VPKs or archives.
- Of `observer_hud/`, edit only the board's own `pg_*` files and its validator, to keep the two boards in sync.

## Check

1. Point the validator at the current relay page:

   ```powershell
   $env:DPS_PREFS_PAGE = 'D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html'
   ```

2. Update that clone:

   ```powershell
   git -C D:/Deadlock-mods-collection/.tmp/hpv2-store pull
   ```

3. Run the validator:

   ```powershell
   node detailed_postgame/scripts/validate-detailed-postgame.js
   ```

A pass ends with `90 checks passed; artifact .tmp\detailed-postgame-validate.json` (about 37 s, 2026-12-24).

While you work, run one part by name. `board`, `replay` and `package` run a whole surface; a file name from [`tests/`](reference/CATALOG.md#checks-tests), such as `board-items`, runs that file:

   ```powershell
   node detailed_postgame/scripts/validate-detailed-postgame.js board-items
   ```

Run everything before a build or a commit.

The default page path, `D:/hpv2-store/dps/v1/index.html`, is a stale clone, so the replay checks fail without `DPS_PREFS_PAGE`. The validator stops with "the save page is missing" when the file does not exist (clone `Hantu-Raya/hpv2-store`).

### What the validator proves

- It is the whole check. It runs the board in the same synthetic dashboard VM as Observer HUD's (copied, not shared).
- It proves no rendering or CSS behaviour. Verify every visual change live before reporting it done.
- The scripts ship unminified (no Closure step), so it tests the exact shipped source.
- The `replay:` checks run `pg_replay.js` against the real relay page. They need a page whose ops include `cdd`, `sk` and `sh` (hpv2-store 56c2599 or later); the version 9 and stacks checks assert it.
- They mock deadlock-api's demo jobs (`web.demo` is the rows of the page's `EV_QUERIES` served as zstd ndjson, `replayDemo()` is the synthetic match's demo).
- They cover the map (47 bare layer Images, each of its own `rp_vol_L`, wash values `#28bb00` for layer 0, `#8abb00` for layer 11 and `#ffbb00` for layer 46 (green: the holes' map's shift), panels `VOL.pad` texels wider than the map on every side). They also check the stock button sizes.
- The check `replay shader: pak11 ships the patched Panorama pixel shader, and the script, the layer textures and the shader agree on their layout` proves:
  - `raw/` holds the shader only, and the build ships it and compiles `rp_vol_0..46`.
  - Texture size, padding, layer count and packing agree between `gen-replay-shader.py` (`VOL_TEX`, `VOL_PAD`, `LAYERS`, `PT`, `GS`, `COV_S`), `gen-replay-volume.py` (`PER_TEX`, `OUT`, `PAD`, `COV_S`, the `V_*` values) and `VOL` in `pg_replay.js`.
  - The padding covers the march at `PITCH_MAX`.
  - Coverage and value are sampled bilinearly in a ray-marched loop (the distance to the outline a step outside it, `HS` inside).
  - A wall is a hit that came in through the outline's side, a face is one whose value climbs, and a roof takes the hillshade from the texture's blue.
  - Thin facades are grown before the distance is taken.
  - Every `rp_vol` texture is a 1608 px image tagged srgb, and `.RPCityImg` uses `hue`.
- The `board: the damage breakdown ...` check ports Observer HUD's check of the same name and greps the shipped files for the removed names (`setLook`, `onPgConfig`, `OHPG1:cfg:`, `PG_ASK`, `PG_HELLO`).
- The board's op budget (`BUDGET_BOARD`): at most 13 native calls a second while its page shows and nothing changes (the fit check reads the page width once per 1 s check), one visibility check a second while hidden.
- The pak inventory: the shipped tree is exactly the files in [CATALOG.md](reference/CATALOG.md), nothing loads from `observer_hud/`, every include resolves, and the page override equals the pinned stock page plus the loader include and `#ReplayScreen`, minus the flame `src` (against `observer_hud/stock-pin.json`).

## Build

1. Set `DPS_PREFS_PAGE` as in [Check](#check), because the build runs the validator.
2. Run the build:

   ```powershell
   powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1
   ```

To build and also install pak11 on this PC, run this instead (needs the person's decision):

```powershell
powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1 -Install
```

`-Install` is the script's only switch.

### What the build does

1. Runs `node --check` on every shipped script, then the validator.
2. Stages `detailed_postgame/panorama` into `_detailed_postgame_build/` and compiles it with the Source 2 compiler (`DOTNET_ROLL_FORWARD=Major` if unset). Then copies the `$raw` list (`shaders/vfx/panorama_pc_50_ps.vcs` and `panorama_vulkan_50_ps.vcs`) from `detailed_postgame/raw/` as it is. The files are tracked, so the build needs no shader compiler. It stops with "Missing raw/..." if one is absent.
3. Packs `dist\detailed_postgame\game\citadel\addons\pak11_dir.vpk` and compares the packed tree with the asset list in the script.
4. Writes `dist\Detailed_Postgame_v<ver>_<yy.MM.dd>.7z`, which holds only `pak11_dir.vpk`. `<ver>` is `MOD_VERSION` from `pg_board.js`.

### Pak inventory

- The pak holds 91 assets: 4 layouts, 6 scripts, 4 styles, 75 images and the two raw shader files. Its size and md5 are in [LIVE-VERIFIED.md](reference/LIVE-VERIFIED.md).
- The 53 images (`$images`, each from a `.png` + `.vtex`) are `rp_nav`, `rp_hole`, `rp_blank`, `rp_ab_0`, `rp_ab_2`, `rp_ab_3` and `rp_vol_0..46`.
- The script's list, the validator's and CATALOG.md's must be equal. Change all three together.

### What `-Install` does

- Copies pak11 into the installed Deadlock (`Get-DeadlockAddonsPath`).
- Keeps a timestamped `.backup_*` of the pak it replaces.
- Checks the installed hash.
- Warns when an installed lower-numbered pak also overrides the post-game page.

## Environment variables

| Variable | Read by | Effect |
|---|---|---|
| `DPS_PREFS_PAGE` | validator | The relay page to load. Default `D:/hpv2-store/dps/v1/index.html` (stale) |
| `DPS_CHECK` | validator | Runs only the checks whose name contains the text. Run the full validator before a release |
| `DPS_ATTRIB` | validator | `1` prints the weighted cost per script function for each counted window (for chasing the op budget) |
| `DPS_REAL_CD` | validator | `<match>,<match>`: diagnosis over recorded deadlock-api traffic, prints `REALCD` lines (every `~` ability, charge counter or item with the time it showed) |
| `DPS_REAL_STEP` | validator | Seconds between samples for `DPS_REAL_CD` (default 3) |
| `DPS_REAL_PENDING` | validator | `<match>`: the same diagnosis while pending, prints `REALPENDING` lines |
| `DPS_REAL_CACHE` | validator | Moves the recording cache (default `.tmp/re/cooldowns/cdcheck/cache`) |
| `DOTNET_ROLL_FORWARD` | build | Set to `Major` if unset (the compiler targets .NET 9) |
| `DEADLOCK_DIR` | build, generators | The Deadlock install folder, when Steam's library list does not lead to it |
| `DPS_BUILDINGS_HLSL` | `gen-replay-shader.py` | Another HLSL source in place of `scripts/shader/buildings.hlsl` |
| `DXC` | `gen-replay-shader.py` | The path of `dxc.exe`. Unset: `.tmp/dxc/bin/x64/dxc.exe` |

The `DPS_REAL_*` modes are diagnoses, not checks. Record a match into the cache with `node .tmp/re/cooldowns/cdcheck/live.js <match>`, and add `DPS_CHECK=none` to skip the checks. Remove a variable you set with `Remove-Item Env:DPS_CHECK`.

## Generators

All generated files are checked in. Rerun a generator only for the reason given.

| Command | Writes | Run when |
|---|---|---|
| `py detailed_postgame/scripts/gen-replay-nav.py` | `rp_nav` (`.png` + `.vtex`) | The icon changes |
| `py detailed_postgame/scripts/gen-replay-hole.py` | `rp_hole.png`, `rp_blank.png` | The holes' rim changes (`POWER`) |
| `py detailed_postgame/scripts/gen-replay-ability.py` | `rp_ab_0.png`, `rp_ab_2.png`, `rp_ab_3.png` | The ability buttons' shape changes |
| `py detailed_postgame/scripts/gen-replay-volume.py [--deadlock <Deadlock dir>] [--from-textures]` | `rp_vol_0..46` (1608 x 1608, 11.7 MB of PNG), the `REPLAY-VOL` block (with `ZIPS`, the lane cables) in `pg_replay.js`, previews `.tmp/replay_volume/cut_<z>.png`. About 10 minutes, and several GB of memory | The map's geometry changes (a game update that moves `dl_midtown`, `Z0`, the layer height or the cleaning) |
| `py detailed_postgame/scripts/gen-replay-shader.py` | `raw/shaders/vfx/panorama_pc_50_ps.vcs` (md5 `52eab53503e1c968a5cea022278c4037`, 12,640 B) and `panorama_vulkan_50_ps.vcs` (md5 `e1b3b293b51bdd506c624c2857f1ed94`, 15,606 B) | The shader changes, or a stock file of the game changes ([UPDATING.md](guide/UPDATING.md#2b-the-stock-panorama-shader)) |
| `py detailed_postgame/scripts/gen-replay-tables.py [--fetch] [--gt <dir>] [--out <file>]` | `pg_replay_tables.js` (`RP_TABLES`: hero abilities, ability and item records, `tiers`) | After a game update, with `--fetch` |
| `node detailed_postgame/scripts/gen-item-names.js [--game <citadel dir>] [--page <index.html>] [--check <metadata.json>]` (repeat `--check` for each file) | The item class names between the `ITEM-NAMES` markers of the relay page | A patch adds items. Pass `--page`: the default is the stale clone |

The icon tables `pg_damage_icons.js` and `pg_item_icons.js` are not generated here ([UPDATING.md](guide/UPDATING.md#3-icon-tables)).

### gen-replay-nav.py

- Draws the nav button's icon. Python modules: `numpy`, `pillow`.

### gen-replay-volume.py

- Input: `maps/dl_midtown/world_physics.vmdl_c` from the installed game, exported to `.glb` into `.tmp/dlm/phys`, and the entity lump for the lane cables, exported into `.tmp/dlm/ents2`. An existing export is reused whatever the game build: delete both folders after a game update.
- The export needs `.tmp/source2viewer-cli/Source2Viewer-CLI.exe`.
- The stock minimap image above is the playable outline (its alpha).
- Python modules: `numpy`, `scipy`, `pillow`, `moderngl`, `opencv-python`.
- Run it before `gen-replay-shader.py`: the shader's constants (`VOL_TEX`, `VOL_PAD`, `LAYERS`, `PT`, `COV_S`) must equal the new `VOL` block.

### gen-replay-shader.py

- It replaces the `hue` blend mode's textured variants (17, 26, 35) of the game's two Panorama pixel shader files with `scripts/shader/buildings.hlsl`: `d3dcompiler_47` compiles it for DirectX 11, DXC for Vulkan (SPIR-V, target vulkan1.2).
- The DirectX 11 code is 2,272 B, exactly the size of those slots. A different size breaks every Panorama draw. The Vulkan sizes are in [the Vulkan file](../../docs/2026-12-19-panorama-custom-shader-research.md#the-vulkan-file).
- It needs the installed game (`core/shaders_pc_dir.vpk`, `core/shaders_vulkan_dir.vpk` and the zstd dictionaries in `materialsystem2.dll`), `d3dcompiler_47.dll`, DXC and the Python `vpk` and `zstandard` modules.
- DXC is not part of the repository. Extract release [v1.10.2611](https://github.com/microsoft/DirectXShaderCompiler/releases/download/v1.10.2611/dxc_2026_11_26.zip) of microsoft/DirectXShaderCompiler into `.tmp/dxc/`, or set [`DXC`](#environment-variables).
- It refuses to run when a stock file's md5 is not the expected one ([UPDATING.md](guide/UPDATING.md#2b-the-stock-panorama-shader)).

### gen-replay-tables.py

- It reads `heroes.vdata`, `abilities.vdata` and `steam.inf` from GameTracking.
- `--fetch` refreshes the cache `.tmp/gt/` and records the GameTracking commit and `ClientVersion`. Without it, the cached files are read.
- The output is deterministic: sorted keys, one compact record per line.

### gen-item-names.js

- Source: the game's `citadel_gc_mod_names` English file, every `upgrade_*` key.
- `--check` proves ids against saved metadata.

## Live checks

Launching Deadlock needs the user's consent. Another agent may be testing Observer HUD (pak10), so never close a running game that has its pak.

1. Get the user's consent to launch.
2. Close your own earlier game session, because a pak change needs a full restart (there is no retail Panorama reload).
3. Install the pak (`-Install`, above).
4. Launch the game:

   ```powershell
   C:/Users/Administrator/Desktop/dead.bat -res 1920x1080 -vconsole -insecure
   ```

5. Wait until the log shows `SIGNONSTATE_FULL`.
6. Open a match in VConsole:

   ```text
   citadel_match_details <id>
   ```

7. Check the Scoreboard screen.
8. Click the replay icon in the bottom nav.
9. Search `console.log` (`<Deadlock>\game\citadel\console.log`) for `[DPS]` lines and errors.
10. Record the date, client build, pak11 hash, other paks and what was seen in [LIVE-VERIFIED.md](reference/LIVE-VERIFIED.md).

- Switching to another match by console while the replay is open did not work on 2026-12-22. Relaunch for another match. Earlier notes ran `disconnect` before the next `citadel_match_details`, which was not tried that day.
- Click the map once before you press replay keys. Key binds fire only while the map's panel has the key focus.
- `.tmp/hm_live/live_helpers.py` has helpers for a windowed launch, VConsole, and the log.
- Send `citadel_match_details <id>` again until `[DPS] board shown` appears. The replay and its demo events then load in about 6 s.
- The `[DPS] data` lines are the end-to-end artifact. The replay's is `[DPS] data replay {match, dur, iv, chunks, chars, ms, players, deaths, objs}`.
- Put logs in `live/` and screenshots in `shots/live/`.

### Timeline end to end

```powershell
node detailed_postgame/scripts/verify-timeline-live.js <metadata.json> [console.log|-] [label]
```

- It reads the newest `[DPS] data timeline` block from `console.log` (default: the installed game's).
- It compares it with deadlock-api's metadata for the same match: deaths and kills exact from `death_details`, and souls, damage and healing as running totals within 3 % (or 30, if that is more) of the nearest column at each metadata snapshot.
- It writes `detailed_postgame/live/<match>[-<label>]-timeline-verify.json` and exits non-zero on any mismatch.

## Relay tests

The relay page's tests are outside the repository, under `.tmp/re/` (git-ignored scratch). They run the real page in `node:vm` against deadlock-api jobs recorded in each folder's `fixtures/` and compare the reply text. By default they read the worktree `D:/hpv2-store-rift-koth/dps/v1/index.html`.

After any page change, run all five of these. Each exits 0 and prints `ALL ASSERTIONS PASSED`, except `test-relay-pt.js`, which ends with `ok`.

```powershell
node .tmp/re/rift/test-relay-ev3.js
node .tmp/re/zipline/test-relay-ev4.js
node .tmp/re/positions/test-relay-pt.js
node .tmp/re/cooldowns/test-relay-cd.js
node .tmp/re/cooldowns/cdcheck/test-relay-v9.js
```

| Test | Checks |
|---|---|
| `rift/test-relay-ev3.js` | Op `ev` versions 1 to 3 against the page before them, byte for byte |
| `zipline/test-relay-ev4.js` | Version 4 (EV4, 16 queries, zipline nodes), with versions 1 to 3 unchanged |
| `positions/test-relay-pt.js` | Op `mp` version 3 (RP3: every path `duration_s` + 1 samples) and op `ev` version 7 (EV5, `PT` within `PT_EPS` of the 8 Hz rows, in place and time with RP3) for 151652821, 150434964 and 157672819. Version 8 equals version 6's CD2 |
| `cooldowns/test-relay-cd.js` | Versions 5 (CD1) and 6 (CD2) against an independent reading of the recorded rows (`referenceCD`) for 157672819, 151652821 and 150434964 (Ivy's Air Drop: one window per cast). Version 6's troopers decode back to every minimap row. Versions 1 to 4 are byte-identical to `fixtures/index.parent.html` |
| `cooldowns/cdcheck/test-relay-v9.js` | Version 9 against version 8 over the traffic recorded in `cdcheck/cache/` |

The two status tests read the live deadlock-api (responses cached in `debuff/cache/`, so a second run is offline):

```powershell
node .tmp/re/debuff/test-relay-st.js D:/hpv2-store-rift-koth/dps/v1/index.html <match>
node .tmp/re/debuff/test-relay-st2.js D:/hpv2-store-rift-koth/dps/v1/index.html <match> <out>
py .tmp/re/debuff/cmp_sp2.py <out> <match>
```

- `test-relay-st.js` asks op `ev` version 8, then `st`, and prints the SP1 text. Without `v` it must still print SP1 byte for byte (158203530: 3,378 characters).
- The probe comparison for 158203530 and 151652821 is in [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#probe-comparisons).
- `cmp_sp2.py` counts the relay's SP2 spans per state against the second probe's mask spans (`.tmp/debuff_probe2`, cached ndjson of 158203530, 158209235, 158214162, 158188001 and 158187090).

A change to the page's queries makes the recorded jobs stale. To record them again (about 15 to 70 s each):

1. Go to the test's folder:

   ```powershell
   Set-Location .tmp/re/cooldowns
   ```

2. Set `GENQ`:

   ```powershell
   $env:GENQ = '1'
   ```

3. Write the queries the page now posts (`cdw/cd_queries_<match>.json`, `cdw/cd6_queries_<match>.json`):

   ```powershell
   node test-relay-cd.js
   ```

4. Record each job:

   ```powershell
   node record-job.js <match> fixtures/cd_<match> cdw/cd_queries_<match>.json
   ```

5. Clear `GENQ`:

   ```powershell
   Remove-Item Env:GENQ
   ```

6. Return to the repository root:

   ```powershell
   Set-Location D:/Deadlock-mods-collection
   ```

`node live-texts.js <match>` (from `.tmp/re/cooldowns`) fetches a real match's EV4 and version 5 cooldown (CD1) texts through the page into `live/`.

## Working notes

- **Observer HUD testing**: its pak10 owns the post-game page over pak11, so test it alone and delete pak10 afterwards.
- **Observer HUD build**: `build_observer_hud.ps1` (repository `deadlock-night-shift-hackathon`) needs `-ToolsRoot D:\Deadlock-mods-collection` (`vpkeditcli` lives here). It overwrites its public release 7z in `dist\observer`, so copy the original back from `dist\observer\old`.
- **The user's other paks** in `citadel\addons` vanished twice during a session (cause unknown, not our scripts). Their copies are in `C:\Users\Administrator\Desktop\work`. Check the folder before and after testing and tell the user.
- **Codex PR reviews** can fail on its usage limit. Then run the repository reviewer and fix what it finds before merging.
- **Changelog**: `docs/changelogs/<date>_detailed_postgame_v<N>_builds.txt` (in the repository's `docs/`, ignored by git) holds one line per change, `text, Category`, with exactly one comma per line. Regenerate the `_discord.md` from it.
- **Release texts**: the mod descriptions are `promo/gamebanana.html` and `promo/discord.txt` with `promo/discord_2.txt` (two messages, each under Discord's 2,000 characters), and they stay there. Bump `MOD_VERSION` for a release ([SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#credit-strip-and-release)).

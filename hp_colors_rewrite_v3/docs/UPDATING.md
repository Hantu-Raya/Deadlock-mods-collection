# Updating after a Deadlock update

`doctor.js` warns when the installed `ClientVersion` differs from `game-data-pin.json`, and builds refuse without `--allow-pin-mismatch`.

## Rebase the v3 pin

`game-data-pin.json` names the SteamTracking commit, the game build and a hash for each file in `vendor/`: the unit-status stylesheet, `heroes.vdata`, `abilities.vdata`, the English hero names, and the Escape menu, unit-status overlay, top bar and status-effect layouts.

The two `.vdata` files are extracts: the fields `tools/game-data.js` and the tests read (`VDATA` in that file) and the blocks that lead to them, as the game's own lines. Their pin entries hold `upstreamSha256` (the full upstream file) and `sha256` (the committed extract). To read a new field, add it to `VDATA` and extract again from the full file at the pinned commit.

1. `node hp_colors_rewrite_v3/tools/game-data.js --check-upstream` lists which pinned files drifted at upstream HEAD. Any changed byte of a `.vdata` is drift; the line after it says whether the extract changes too.
2. Replace each drifted file with the upstream copy from `https://raw.githubusercontent.com/SteamTracking/GameTracking-Deadlock/<commit>/<upstream path>`, with LF line endings. Never rebuild stock files from memory.
   For a `.vdata`, save the upstream copy outside `vendor/` and write its extract there, from Git Bash (Windows PowerShell's `>` writes UTF-16): `node hp_colors_rewrite_v3/tools/game-data.js --extract .tmp/heroes.vdata > hp_colors_rewrite_v3/vendor/heroes.vdata`. It prints both hashes, and fails if a field it keeps is nowhere in the file (renamed upstream).
3. Set `commit`, `clientVersion` and each changed `sha256` and `upstreamSha256` in `game-data-pin.json`. If only `upstreamSha256` changed, the committed extract stays as it is.
4. `node hp_colors_rewrite_v3/tools/generate.js`. Layout and stylesheet patches match exact anchors and fail closed; fix the anchor in `tools/lib/stock-layouts.js` or `tools/game-data.js` after checking what changed.
5. Check the hero picker. Every shown hero needs a portrait and four ability images (`tests/game-data.test.js`); a missing one usually means the pin is older than the hero.
6. Run the steps in [After any rebase](#after-any-rebase).

## Rebase the QOLLOCK pin

The QOLLOCK lane pins one QOLLOCK release in `hp_colors_rewrite_v3_qollock/vendor/pin.json`: the zip, its `pak03_dir.vpk`, the composed Escape menu layout, the reviewed (`observed`) entries and the entries it must not ship (`absent`). The top bar is v3's own with the hero-name class.

1. Put the new zip in `.tmp/qollock-<version>/` and copy its VPK (`QOLLOCK.vpk`) there as `pak03_dir.vpk`.
2. Decompile the vendored layout with Source2Viewer (`-d`), normalize to LF, and update the pin's release, hashes and entries.
3. Review every changed `observed` entry before updating its hash. Check QOLLOCK's Escape menu, window API, own-HUD health scripts and styles, the `#TopBar` block in its `hud.xml`, and that no `absent` entry now ships. The menu learns the build from `$.HPColorsV3Build`, set by `hp_colors_v3_qollock_bridge.js`, not from a QOLLOCK panel.
4. `node hp_colors_rewrite_v3_qollock/tools/qollock.js`, then `--check`. The build decompiles the pak again and fails on any difference.

## ShowRank

After a change in ShowRank Barebones' Escape or top bar layouts, run `node hp_colors_rewrite_v3_showrank/tools/showrank.js`, then `--check`. The build also requires ShowRank's script in pak89 or `showrank_barebones_dir.vpk`.

## Refresh engine facts

`tools/lib/engine-facts.json` lists what the game DLLs register. Refresh it with the pin when the update changes Panorama.

1. `node hp_colors_rewrite_v3/tools/engine-facts.js --refresh --from <Deadlock folder>` prints the steps: `tools/research/extract.py` (Python 3 with `pefile`, `numpy`, `capstone`), then the method in [dll-tooling-findings](../research/dll-tooling-findings.md) with `tools/research/dllx.py`.
2. Update `engine-facts.json` and review new and removed names before committing.
3. `node hp_colors_rewrite_v3/tools/engine-facts.js --check`.

## After any rebase

1. `tools/test.js --all`, then `tools/build.js --project all --skip-deploy`.
2. Do the [live smoke](BUILD.md#live-smoke), including the facts below.
3. Note the new game build in [CHANGELOG](../CHANGELOG.md).

## Engine facts the tests cannot catch

A game update can change any of these while every test stays green. Check them in game. Evidence: [ENGINE](ENGINE.md), [LIVE-VERIFIED](LIVE-VERIFIED.md).

| Fact | Symptom if it changes or is broken |
| --- | --- |
| A long selector list fails at runtime ("Failed to parse selector") | The Escape menu does not load |
| `opacity-mask: none` does not cancel an earlier mask | Stock healthbar masks stay on V1 and OLD bars |
| Clearing a style alias or an empty inline value throws | Errors in the console; styles stay stuck after turning a setting off |
| Scene panels ignore scissor clipping | The preview hero spills over the menu controls |
| `<Slider>` sends `SliderValueChanged` and `SliderReleased`, not mouse events | Undo no longer restores a slider drag |
| `CopyStringToClipboard` throws in the Escape menu | COPY fails instead of using the text-entry fallback |
| Effect icon rules work only from the status-effect layout's own sheets | Status effect size sliders do nothing |
| The game deletes health line panels when the total drops | "Underlying panel is deleted!" and a bar loses its styles |
| `#TopBar .LocalPlayer .HeroName` and `#hud_signature` slot `Tier` classes | Hero presets and ability conditions stop working |
| Top bar `SoulsValue`, `GameTime` and the server bounty rules | The kill bounty pill disappears or shows a wrong number |
| `ShowEscapeMenu` sits on `#Hud` | The update badge never appears |
| Stock name and bar geometry | Text or bar clamps are off by a few pixels |

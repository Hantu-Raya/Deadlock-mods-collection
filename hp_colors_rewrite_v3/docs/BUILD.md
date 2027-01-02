# Build, test, release

Run commands from the collection root. Every tool takes `--help`. Use these tools rather than hand-run steps or one-off scripts. When you have done a step by hand twice, add it to a tool, with a test, and document it here.

## Prerequisites

| Needed for | What |
| --- | --- |
| Everything | Node.js |
| Compile | `sr2compiler/` with `pref.json` `directory` pointing at an installed Source 2 tools game (Dota 2 beta); .NET 9 (a newer runtime also works) |
| Pack and list | `vpk cli/vpkeditcli.exe` |
| Decompile and pin checks | `.tmp/vrf-cli-19.2/Source2Viewer-CLI.exe` (ValveResourceFormat 19.2, `cli-windows-x64.zip`). For stock decompiles use `.tmp/vrf-cli-21.2`: 19.2 fails on some stock panorama files ("Unknown KVType 26") |
| Release builds | `npx` can fetch the pinned Closure compiler (`tools/closure.js`) |
| QOLLOCK build | `.tmp/qollock-421/pak03_dir.vpk`, with the zip it came from; hashes in `hp_colors_rewrite_v3_qollock/vendor/pin.json` |
| ShowRank build | ShowRank Barebones' script in addons `pak89_dir.vpk` or in `showrank_barebones_dir.vpk` at the root |
| Store-page tests | A checkout at `D:/hpv2-store`; those tests are skipped without it |
| Installed version check | A Deadlock install, found through Steam or `DEADLOCK_DIR`; without it builds use the offline pin |

`.tmp/` inputs are not in git. Do not delete them. `doctor.js` checks most of these.

## Workflow

1. **Start:** `node hp_colors_rewrite_v3/tools/doctor.js`. Fix every FAIL before editing. A pin-mismatch WARN means the installed game differs from `game-data-pin.json`: say so in the hand-off, and build with `--allow-pin-mismatch` only when the user accepts it.
2. **Ticket:** `tools/ticket.js new --title "..."` writes `issues/NN-*.md`, numbered after the tickets in `_archive/hp_colors_rewrite_v3/issues/`. `--changelog` adds a CHANGELOG stub, `--spec-after <story>` a SPEC story stub. Do not number tickets by hand.
3. **New setting:** `tools/new-setting.js` (try `--dry-run` first). Do not hand-edit slots, `recordVersion` or `slotAdditions`. Work through the checklist it prints. A feature with several settings bumps the record once: pass `--same-version` for every setting after the first.
4. **Before a renderer, preview or menu change:** `tools/budgets.js --save .tmp/budgets-before.json`. Afterwards `--compare` it and put the deltas in the ticket. Raise a limit only on purpose, with the reason in the ticket.
5. **While editing:** keep `tools/dev.js` running, or run `tools/test.js` after each change. Write the failing test first.
6. **Before hand-off:** `tools/test.js --all`, `tools/engine-facts.js --check`, and the three generator `--check`s (`doctor.js` runs those).
7. **Builds:** only `tools/build.js`. A change to the menu, top bar or shared scripts needs `--project all`.
8. **After an in-game test:** `tools/logscan.js` checks the console log (exit 1 means errors). Quote its summary and the installed-pak line in the ticket and in [LIVE-VERIFIED](LIVE-VERIFIED.md).

Renderer, storage and menu tickets get a second-model review plus `code-review`; small tickets get `code-review`.

## Commands

All paths are under `hp_colors_rewrite_v3/`.

| Command | Does |
| --- | --- |
| `tools/doctor.js [--project p] [--only ids] [--fix-hints]` | Preflight |
| `tools/test.js [--files a,b] [--grep x] [--list] [--list-unmapped] [--all]` | Tests for changed files |
| `tools/dev.js [--once] [--build] [--no-write]` | Watch: regenerate, check, test |
| `tools/budgets.js [--save f] [--compare f] [--from tap]` | Counted budgets and headroom |
| `tools/engine-facts.js --check` | Every used CSS property, style key, `$` function, panel method and event exists in the engine |
| `tools/generate.js [--check]` | v3 generated files |
| `../hp_colors_rewrite_v3_qollock/tools/qollock.js [--check]` | QOLLOCK layouts |
| `../hp_colors_rewrite_v3_showrank/tools/showrank.js [--check]` | ShowRank layouts |
| `tools/build.js --project v3\|qollock\|showrank\|all --skip-deploy [--debug] [--allow-pin-mismatch]` | Release or debug pak |
| `tools/vpk-check.js list\|has\|diff\|hash <vpk>` or `--project p` | Inspect a pak, for example `has --project showrank HPColorsV3HPPercent` |
| `tools/logscan.js [--follow] [--only errors\|hpv3\|timing] [--file f]` | Console log |
| `tools/timing.js` | Where build and test time went |
| `node ../tools/clean.js` | Clutter report; deletes only with `--apply` |

## Test

`tools/test.js --all` runs the three lane suites, the same as:

```powershell
node --test hp_colors_rewrite_v3/tests/*.test.js
node --test hp_colors_rewrite_v3_qollock/tests/*.test.js
node --test hp_colors_rewrite_v3_showrank/tests/*.test.js
```

The v3 suite takes about two minutes. A staged build runs it and records a pass under `.build/suite-pass/<key>`, so the other lanes reuse it. `tools/suite-cache.js` hashes every input the suite reads; add new external inputs there. `HPV3_SUITE_CACHE=0` forces a run. While iterating, run the focused tests and one debug build; a staged build already runs the full suite.

### Writing tests

- Load the real scripts through the [Panorama VM adapter](../../scripts/hp-colors-panorama-test-adapter.js). Assert events, publications, records and panel effects, not source text. Only the package asset contract may assert source or asset text.
- Compare MockPanels by identity (`assert.ok(actual === expected)`). Deep equality serializes their cycles. Do not turn off test isolation to hide a hung runner.
- The adapter throws on a `$` function, panel method or event that is not in `tools/lib/engine-facts.json` (`HPV3_ADAPTER_STRICT=0` turns this off, `=full` also checks registered event names).

## Build

`tools/build.js` checks the pin, the generators and the type and lint gates (`node tools/gates/run.js hp_colors_rewrite_v3`, settings in `gates.json`), stages the scripts, runs the suites, compiles, packs and checks the exact asset set. Every lane is build-only and refuses to run without `--skip-deploy`. Output is `<lane>/.build/{release,debug}/pak02_dir.vpk`. Debug builds keep readable scripts and log `[HPV3]` lines; release builds are compiled by Closure, so reproduce a release stack trace with a debug build. Only one Source 2 compile runs at a time on the PC; a second one waits.

Record each pak with `vpk-check.js hash`, and prove a feature reached it with `vpk-check.js has`.

### Window edition

`node hp_colors_rewrite_v3/tools/build.js --project v3 --skip-deploy --canvas-window` builds `.build/release-window/pak02_dir.vpk`, beside the default pak. It adds the private shader and material of `vendor/canvas-shader/` (their stock inputs are compared first) and switches the renderer's `CANVAS_WINDOW` constant on; after the normal suite it runs `tests/canvas-window.test.js` on the re-staged scripts.

With `--project qollock` or `--project showrank` the same option builds that lane's window edition, `hp_colors_rewrite_v3_<lane>/.build/release-window/pak02_dir.vpk`. Neither the pinned QOLLOCK pak nor ShowRank's pak89 holds any of the shader files.

The shader has a DX11 and a Vulkan half; both are in the pak. The default pak has no shader and no material. Regenerating them needs DXC and SPIRV-Tools (paths in `research/canvas-shader/canvas_vulkan.py`).

**GPU cost** (measured 2026-12-26 on an RX 9070 outside the game, extra ms per frame against stock at 4K, 12 overlays):

| Layout | beta 3 | regions |
| --- | --- | --- |
| Default settings | +0.38 | +0.03 |
| Bar and ultimate far apart | +1.05 | +0.07 |
| Eight regions over 750 x 600 | not measured | +0.13 |

No weak graphics card was measured.

**Screen edge:** culling still follows the stock quad, so a moved HP vanishes early there.

Only a live test can prove it: the marker decodes and the shader draws the window; default settings look as before; parts past the stock canvas are drawn (position sliders in eight directions, bar width 316, long name); `actualxoffset` includes a frame's padding (a moved, scaled bar keeps its place); neutral and boss bars with a moved HP number keep the game's layout; more than six status icons shrink into the width of six (and six or fewer look as before); level and ultimate badges stay drawn at the ends of their offsets; no frame at an old place when a unit appears, dies or the overlay is reused; the shake is not cut; culling at the screen edges; frame time.

## Install

The user has standing approval for installing v3 after a successful build (root [AGENTS.md](../../AGENTS.md)). Launching or benchmarking the game still needs consent.

- The game must be closed. Back up the installed pak and compare hashes; `install` in `tools/source2/publish.js` does all three (`node tools/source2/publish.js <job.json>` with `{"install": {"file", "folder", "name"}}`).
- All three variants use pak02. Install one.
- QOLLOCK build: only next to QOLLOCK's own `pak03_dir.vpk`. Do not put it beside a different pak03 without the user's say-so.
- QOLLOCK 4.2.1 ships its pak as `QOLLOCK.vpk`. Install it as `pak03_dir.vpk`, beside our `pak02_dir.vpk`.
- ShowRank build: next to ShowRank Barebones as `pak89_dir.vpk`.
- After installing, fully restart the game. Record the game build and the installed hash.

## Release

1. Set `release` in `settings/record.json`: fixes bump the patch, player-visible features the minor. Add NEW tab items to `settings/news.json` for new features, regenerate, and update the release pin in `tests/news.test.js`.
2. Turn "Next release (in development)" in [CHANGELOG](../CHANGELOG.md) into the release entry. Write the upload patch notes to `docs/changelogs/<date>_hp_colors_v3_<x_y_z>.txt` and `_discord.md` at the repository root.
3. Run the hand-off checks, then release and debug builds with `--project all`.
4. Run the [live smoke](#live-smoke) with a debug build and record what you saw.
5. Archive each release pak as 7z with `pak02_dir.vpk` at the root: `dist/hp_colors_v3_<x_y_z>/hp_colors_v<xyz>.7z`, `_qollock.7z`, `_showrank.7z`, through `writeArchive` in `tools/source2/publish.js`. Never overwrite a posted archive.
6. The user uploads to GameBanana.
7. Only when the files can be downloaded: raise `hpv3` in `D:/hpv2-store/latest.json` and list each build's download link under `download.hpv3` as `normal`, `qollock` and `showrank`. A missing key hides DOWNLOAD for that build. Every older version then shows the update notice. Push only with the user's approval, then check the served file.

### Hosted page

The page source is `D:/hpv2-store/index.html`, outside pak02; `vendor/hpv2-store.pin.json` pins its script. Keep v2 storage and the other apps' keys working. Never push without the user's approval; local tests do not prove what is served. After pushing a page change, re-pin to the pushed commit with `published: true` and check the served script hash. The page must never write the title unasked; keep `lv` answered only on request.

## Live smoke

Each line is one result you must see. Record results, game version and pak hash in [LIVE-VERIFIED](LIVE-VERIFIED.md), with screenshots where they help. VM tests and builds do not count. CSS changes always need an in-game load plus `logscan.js`. A frame-rate claim needs a separately approved PresentMon A/B.

1. The Escape menu shows HP COLORS; it opens on BAR with the preview, and `logscan.js` exits 0.
2. An enemy bar color change shows in the preview and on world bars.
3. Turning HP Colors off makes world bars and the own HUD look like the game.
4. HP TEXT shows the number beside the bar; percent formats show a percent.
5. NAME colors and position apply to hero names.
6. Health lines, kill marker, stamina and low-HP pulse appear on bars.
7. Level, ultimate, pickups, rejuvenator, kill bounty and status effect sizes appear; the bounty pill matches the kill popup.
8. An opted-in neutral camp or objective changes color and keeps the game's layout.
9. A COLORBLIND switch changes the screen and is on again after a restart.
10. Undo returns a slider drag in one step; search finds and edits a setting.
11. PRESETS: save, apply, COPY and IMPORT work; a v2 code shows the v2 message; a mapped preset applies when the hero changes.
12. A rule applies after a real signature upgrade.
13. The footer shows SAVED; the change is still there after a restart.
14. NEW tab items open their page and flash their rows.
15. Own HUD: health color and the old shield bar behave.
16. QOLLOCK build: only one of QOL LOCK and HP COLORS is open at a time.
17. ShowRank build: ShowRank's Escape rows and top bar averages still work.

# Architecture

Rules a change must keep. Terms: [GLOSSARY](../GLOSSARY.md). Behaviour: [SPEC](SPEC.md). Engine facts: [ENGINE](ENGINE.md). Decisions: [adr/](adr/).

## Data flow

`settings/schema.json`, `settings/record.json`, `settings/news.json`, `settings/window.json` (the window contract, checked only) and the pinned game data in `vendor/` go through `tools/generate.js`, which writes the generated scripts, layouts and styles. The handwritten scripts in `panorama/scripts/` are the runtime. `tools/build.js` stages, tests, compiles and packs one pak02 per lane.

Never hand-edit generated files. `OUTPUTS` in `tools/generate.js` lists them: `generated/` (`defaults.json`, `slots.json`, `menu-rows.xml`), `hp_colors_v3_settings.js`, `hp_colors_v3_world_settings.js`, the layouts `hud_escape_menu`, `unit_status_overlay_v2`, `citadel_hud_top_bar`, `citadel_status_effect`, and the sheets `unit_status_v2.css` and `hp_colors_v3_status.css` in `panorama/styles/` (the latter's source is `tools/lib/status-sheet.js`). `hp_colors_v3_relay.xml` is handwritten.

## Runtime modules

Files are `panorama/scripts/hp_colors_v3_<name>.js`. Each attaches its interface to `$`.

| Module | Owns | Interface |
| --- | --- | --- |
| `settings` (generated) | The full settings contract: defaults, slots, types, controls, record version, release | `$.HPColorsV3Settings` |
| `world_settings` (generated) | Reads the settings message in world and top-bar contexts: checks what was sent and fills in the defaults | `$.HPColorsV3WorldSettings` |
| `codec` | Record format, versioned upgrades, share codes, size limits and the `SAVE_TOO_LARGE` text | `$.HPColorsV3Codec` (`RECORD`, `upgrade`, `checksum`, `encodeRecord`, `classifyRecord`); `$.HPColorsV3Sharing` (export and import of settings and bundle codes) |
| `storage` | Store-page bridge, CAS saving and merge, preset store, update check | `$.HPColorsV3StorageFactory.create`, `$.HPColorsV3Persistence.create`, `$.HPColorsV3Store` (`attach`, `retire`, `commit`, `getBundle`, preset and code actions) |
| `renderer` | World-bar facts, plan (one `plan…` function a bar part, all reading one frame), apply, leases and the paint scheduler | `$.HPColorsV3Renderer` (`facts`, `plan`, `start`, `stop`, `status`, `createPainter`, `onMessage`, `onState`, `refreshPickups`, `barFacts`, `setTimerFacts`; for the menu preview `sampleBox`, `headLine`, `drawsVertical`) |
| `preview` | The menu's sample bar, painted by `createPainter` | `$.HPColorsV3Preview` (`attach`, `open`, `close`, `setPage`, `setSide`, `setSettings`, `retire`, `inspect`) |
| `hud` | The player's own bottom-HUD bar: its colour and the old Separate shield bar | `$.HPColorsV3Hud.create({ root, hero })` returns `show(shared)`, `refresh()`, `retire()` |
| `menu` | The ESC editor, presets, hero routing, ability conditions, update notice, config publication | `$.HPColorsMenuBoot`, `$.HPColorsMenuToggle`, `$.HPColorsMenuCancel`, `$.HPColorsMenuIsOpen`, `$.HPColorsMenuPublisher` |
| `bridge` | Config relay between world contexts | `$.HPColorsV3Bridge` (`send`, `subscribe`, `emit`, `stop`, `MAGICS`) |
| `timers_world` | Per-bar pickup and ultimate sampling, facts for the renderer | `$.HPColorsV3Timers.stop` |
| `timers_hud` | Top-bar discovery, pickup artwork, ultimate and kill-bounty snapshots | Messages only; guards in `$.HPColorsV3TimersAuthority` and `$.HPColorsV3TimerRetirement` |
| `world_boot` | Starts the world scripts and names a missing one | None |

QOLLOCK adds `hp_colors_v3_qollock_bridge.js` in its own lane (see [Variants](#variants)).

## Include order

Set in `tools/lib/stock-layouts.js` (the relay layout is handwritten).

| Layout | Scripts in order |
| --- | --- |
| `hud_escape_menu` | `settings`, `codec`, `storage`, `renderer`, `preview`, `hud`, `menu` |
| `unit_status_overlay_v2` | `world_settings`, `bridge`, `renderer`, `timers_world`, `world_boot` |
| `citadel_hud_top_bar` | `world_settings`, `timers_hud` |
| `hp_colors_v3_relay` | `bridge` |
| `citadel_status_effect` | No scripts; adds `hp_colors_v3_status.css` |

The Escape menu also includes `hp_colors_v3_status.css`, for the preview sample.

Scripts read each other at call time, except `codec`, which reads the settings contract when it loads. The menu context loads the renderer without the bridge, so the renderer guards its bridge calls.

## Tool modules

| Tool | Owns |
| --- | --- |
| `build.js` | Lane builds: pin check, generator checks, staging, suites, compile, pack, asset contract |
| `generate.js`, `menu-layout.js` | Generated outputs; `menuParts()` is what the variant composers read |
| `stage-scripts.js` | Debug or release scripts (`HPV3_DEBUG` removal, Closure) |
| `game-data.js` | Pinned inputs: parsing, hash checks, upstream drift check |
| `doctor.js` | Build preflight |
| `test.js` | Which suites a changed file affects, worked out from what each suite loads |
| `dev.js` | Watch loop |
| `budgets.js` | Operation budgets: measured against `tests/budget-limits.js` |
| `engine-facts.js` | Checks used engine names against `lib/engine-facts.json` |
| `vpk-check.js` | List, search, compare and hash paks |
| `logscan.js` | Console log errors mapped to source |
| `timing.js` | Build and test times |
| `suite-cache.js` | Key for the cached suite pass |
| `new-setting.js` | New setting rows, slots, record version and NEW item |
| `ticket.js` | Next ticket, CHANGELOG and SPEC stubs |
| `research/*.py` | Engine-facts extraction from the game DLLs |

`tools/lib/`:

| Module | Owns |
| --- | --- |
| `projects.js` | The lane table (`LANES`) and each lane's pak contract |
| `cli.js`, `tap.js`, `run.js`, `output.js` | Flags, TAP output, running tests, writing or `--check`ing outputs |
| `pin.js`, `showrank-carrier.js` | Reading pin files; finding the pak that carries ShowRank's runtime |
| `schema.js`, `slot-contract.js`, `news.js` | Validating settings, slots and NEW items |
| `settings-scripts.js`, `stylesheets.js` | The settings scripts; the stylesheet engine limits |
| `status-sheet.js` | The source of `hp_colors_v3_status.css`: its hand-written rules and the icon size steps |
| `stock-layouts.js`, `layout-compose.js` | Stock layout patches; shared composer mechanics |
| `menu-markup.js`, `menu-rows.js`, `menu-buttons.js`, `menu-dialogs.js`, `menu-presets.js`, `menu-news.js`, `menu-preview.js` | Menu XML parts |

The compiler, packing, game discovery and publishing steps are shared by the repository: `tools/source2/` and `tools/closure.js`.

Outputs must stay byte-identical when code moves between generator modules.

**Adding a lane:** add one `lane()` row to `tools/lib/projects.js`, write the lane's composer, and update every tool header that lists the lanes (a test checks). `test.js --list-unmapped` lists source files no test rule covers; add a rule when you add a source file or tool.

## Variants

Both variants consume v3 one way. v3 never imports or stages a variant. Each composes its own Escape menu and top bar layouts and ships the v3 runtime.

| Lane | Composer | How it consumes v3 |
| --- | --- | --- |
| `hp_colors_rewrite_v3_qollock` | `tools/qollock.js` | Starts from the pinned QOLLOCK Escape menu (`vendor/pin.json`), applies `generate.menuParts()` with the QOLLOCK profile and adds `hp_colors_v3_qollock_bridge.js` after the menu script, which also names the build for the update notice. The top bar is v3's own with `HPColorsV3TimersHeroNames` on its root. QOLLOCK's pak03 keeps `hud.xml`, its HUD and its storage. |
| `hp_colors_rewrite_v3_showrank` | `tools/showrank.js` | Starts from v3's generated Escape menu and top bar and injects ShowRank Barebones' Escape hooks, party bridge, top bar panels and includes, read from `showrank_barebones/` by element id and include path. ShowRank's pak89 supplies its runtime. |

- `qollock.js --check` and `showrank.js --check` fail while their layouts are stale.
- The QOLLOCK build decompiles the pinned pak03 again and fails if a reviewed entry changed.
- A variant-only behaviour goes behind a seam the composer adds, plus a VM check that normal and ShowRank are unchanged.
- QOLLOCK and ShowRank together are untested and unsupported.
- The addons layout and install rules are in [BUILD](BUILD.md#install).

## State and authority

- Publisher epochs and revisions reject stale configuration. Scheduled callbacks check their generation.
- Hero routing and signature tiers belong to the menu watcher. World bars never scan for them; they get effective settings only.
- Saving: the codec owns the record; `encodeWithinCap` is the one save-size check. Storage takes no partial menu API and no injected schedule or log options. The codec throws on a contradictory contract.

### Renderer

- A named-constants block of plain locals at the top and a `PART REGISTRY` data table. `parts`, `statusScales`, `pickupKinds` and `defaults` are getters built on first read, so world bars never pay for them.
- `apply()` skips `applyTo` while `stateVersion` and the plan are unchanged. Bump `stateVersion` at every cache panel write and ledger change; a new cache field that `applyTo` reads must bump it.
- Restoration follows the [restoration contract](SPEC.md#renderer-restoration-contract).
- World settings rows are a flat 8-value table (key, side code, type code, low, high, step, options joined by `|`, default) and the world validator re-checks only changed fields. A new field type needs a type code in `settings-scripts.js`.

### Menu and preview

- `CONTROL_TYPES` holds one `ids(row)` per control type and `BASE_TYPE` the defaults; an unknown type throws at boot. The generator throws for an enum with more than four options (there is no dropdown).
- Clear the row-class cache where `panels` is replaced.
- Preview ancestry is memoized within one paint only. Renderer validity and per-axis UI scale are shared within one measurement only.
- Unrelated publications skip own-HUD resolution. The separate one-second watch still checks the full ancestry.

### Timers

- `timers_world` samples each world bar (every 3 s; ultimate facts every 1 s). `timers_hud` owns discovery (every 5 s), artwork and snapshots (ultimate, bounty and progress every 1 s).
- Never load HUD artwork code in world contexts. Keep the message and authority contract.
- Ring progress is separate from structure reconciliation. Recreating artwork clears its style and structure caches.
- Pending native restoration uses one card-lease registry per context and an independent, identity-guarded cleanup job, even when both timers are off. A replacement panel waits until parent, order and alignment are restored.

## CSS contract

- Engine limits, enforced by `tools/lib/stylesheets.js`: a rule's selector list at most 2,047 bytes including comments, one selector 256 characters, a value 4,095 bytes, `@define`, `@keyframes` and `@import` text 1,023 bytes. Unknown properties, unsupported at-rules and `+`/`~` fail.
- Project ceiling: 10 selectors and 1,024 selector characters per rule.
- No `opacity-mask: none`: remove the mask declaration. Clip scene panels through a layered parent.
- Owned colors are hex literals; `generate.js --check` rejects unresolved identifiers in color, border and shadow values.
- Owned transitions animate only `opacity`. The only other motion and shadow copies are the ones listed in [ENGINE](ENGINE.md#inherited-stock-control-styles). Do not add more.
- Passive panels are not hit-testable. Hidden surfaces are collapsed.

## Performance ceilings

Per bar per second: 300 active, 200 idle, 30 dormant operations, none with the master setting off (the bar stops its timer). Menu HUD and identity watch with no rules: 30 per second. Every limit is in `tests/budget-limits.js`: the tests assert from it and `tools/budgets.js` prints from it. These are synthetic counts, not FPS. Deeper carrier chains than the fixtures are not measured. Benchmarks are not shipped; write a new one under `.tmp/` when you need one.

Audit diagnostics (`boundaryValidityCalls`, `boundaryQueries`, scheduling and `MoveChild` calls) are separate from those counts. Use `tests/audit-performance.test.js` to compare preview gestures, own HUD, routing, boot, sync and row fan-out.

## Release and debug scripts

- Release staging compiles every script with Closure ADVANCED (`stage-scripts.js --minify`, pinned in `tools/closure.js`). Properties are never renamed, because every identifier-shaped word is declared as an extern. Named `$.Schedule` callbacks keep `fn.name`, which tests and stacks use to find jobs. The output must parse and keep every `$.Name` and UPPER_CASE string constant, and release builds run the suite on the compiled output.
- Logging, timing clocks and counters live in complete single-line `// HPV3_DEBUG ...;` statements. Release removes them; debug builds log `[HPV3]` lines.

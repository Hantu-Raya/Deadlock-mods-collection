# Repository Guidelines

## Project Overview

Deadlock Mods Collection is a Windows-first workspace for Source 2/Deadlock mods. Most active modules override Panorama HUD/UI assets; the abilities lane transforms large KV3/VData files. Source is compiled, packed into `pak*_dir.vpk`, and optionally deployed to Deadlock's `citadel/addons` directory.

Work in source directories only. Treat `*_compiled/`, Closure staging directories, pak staging trees, VPKs, `.7z` archives, and generated diagnostics as build output unless a task explicitly targets them.

## Architecture & Data Flow

### Panorama modules

The common flow is:

```text
panorama/{layout,scripts,styles,images}
  -> sr2compiler / resourcecompiler
  -> <module>_compiled
  -> vpkeditcli
  -> pakXX_dir.vpk
  -> Deadlock citadel/addons
```

- XML layouts are module entry points and the import seam: they include compiled `s2r://...vjs_c`/`vcss_c` assets and expose engine-fed panel IDs.
- Runtime JavaScript uses strict IIFEs and Source 2 globals (`$`, panels, `GameUI`, `Game`). There is no normal JS module graph.
- Cross-context communication uses `GameUI.CustomUIConfig()`, root/panel attributes, `ClientUI_FireOutput` JSON events, static stores, and observed stock chat rows.
- Runtime state lives in singleton `State`/`UI` objects. Renderers project state into panels; reducers or command handlers own transitions.
- `$.Schedule` drives polling, retries, and backoff in **seconds**. Long-lived loops use generation/token checks so stale callbacks stop safely.
- Engine APIs and panels race load order. Cache panel references, validate them before use, and guard volatile calls with `try/catch`.

Important lanes:

- **Poker/Bluff Deck**: `poker_escape_menu.js` owns deterministic engines, party/ready/progress/resume state, reducers, and rendering. `poker_chat_debug.js` polls stock `#ChatMessages` and bridges sender-stabilized rows. Chat is the synchronization authority; never replace it with an assumed network API or grant authority to `<unknown>`.
- **HP Colors full**: `anita_ui_core.js` owns ANITA UI, presets, persistence, and publishing; `healthbar_logic.js` consumes settings and paints stock unit-status overlays.
- **HP Colors minimal**: a runtime-only pak consumes a separate builder preset-store VPK through the static request/snapshot bridge. Do not add full-lane UI, persistence, convars, or runtime preset-store rescans.
- **HP Colors Rewrite**: `hp_colors_rewrite/` owns the canonical clean-room runtime. `hp_colors_rewrite_qollock/` adds package-derived QOLLOCK compatibility without forking canonical behavior; read `hp_colors_rewrite/AGENTS.md` before changing either lane.
- **HP Colors Rewrite v2**: `hp_colors_rewrite_v2/` is the canonical runtime; `hp_colors_rewrite_v2_qollock/` ships its own Escape-menu copy that must be refreshed whenever an `HPColors*` menu element changes. Rebuild and repack both variants before any release; read the release checklist in `hp_colors_rewrite_v2/AGENTS.md` first.
- **Topbar Rank/ShowRank**: layouts load `showrank_common.js` plus the combined topbar runtime. Guarded global wrappers bridge profile, player-list, topbar, and Escape contexts.
- **Topbar Status Buffs**: a healthbar publisher writes compact status snapshots; a topbar consumer renders them. It conflicts with other pak89 variants.
- **Abilities**: Python performs streaming/text-span transforms over huge VData inputs. Do not introduce a full parser; transforms may mutate inputs and wrappers restore baselines.

## Key Directories

- `poker/` — chat-authoritative Poker and Bluff Deck ESC-menu minigames; see `poker/AGENTS.md`, `poker/CONTEXT.md`, and `poker/codemap.md` first.
- `hp_colors/` — full ANITA UI and HP Colors runtime.
- `hp_colors_minimal/` — minimal pak97 runtime paired with a separate pak96 builder preset.
- `hp_colors_rewrite/`, `hp_colors_rewrite_qollock/` — canonical Rewrite source and its pak02 compatibility layer for an installed QOLLOCK pak03.
- `hp_colors_rewrite_v3/`, `hp_colors_rewrite_v3_qollock/`, `hp_colors_rewrite_v3_showrank/` — canonical HP Colors v3 and its downstream QOLLOCK and ShowRank pak02 variants; read [hp_colors_rewrite_v3/AGENTS.md](hp_colors_rewrite_v3/AGENTS.md) for source boundaries, variant builds and live-release gates.
- `hp_color_debug/`, `hp_colors_minimal*_debug/` — diagnostic variants; follow their local contracts instead of copying them into production lanes.
- `topbar_rank/`, `topbar_rank_no_missing/` — deprecated V40D merge of Top Bar Plus and ShowRank, kept for reference. `Show-rank-merger/` replaces it.
- `showrank/` — rank surfaces, topbar HUD, profile/player-list hooks, and build variants. Current combined code uses `showrank_common.js`; legacy `topbar_rank_rank_bridge.js` references are stale.
- `topbar_status_buffs/` — healthbar-to-topbar status-effect bridge.
- `test_hpv2/` — standalone pak04 pickup indicators; read `test_hpv2/AGENTS.md` before changing its runtime, relay layouts, or `build_test_hpv2.ps1`.
- `feeder_feed/` — pak08 FEEDER FEED tab in the damage report (kill-feed donors/recipients with server bounty and comeback math); read `feeder_feed/AGENTS.md` first.
- `dlf/` — pak01 DLF spectator HUD: the Deadlock Observer Mod rebased on current stock, the DLF broadcast banner above the top bar with an ESC-menu editor (saved through the hpv2-store `/dlf/` page), HPv2 top-bar pickup rings composed from the canonical HPv2 timer at build time, team-coloured debuff icons under each top-bar card for the listed ultimates (DEV poll settings in the ESC editor), and Observer HUD's post-game board (ported, header names from the DLF setup); read `dlf/AGENTS.md` first, then `dlf/SPEC.md` (behavior), `dlf/MAP.md` (status, changelog), `dlf/ENGINE.md` (engine evidence), `dlf/LIVE-VERIFIED.md` (live ledger, open checks) and `dlf/design.md` (banner and card geometry, VData and pickup build contract).
- `observer_hud/` — pak10 community-edition observer HUD for organiser-run tournaments, separate from DLF's league branding: two looks picked in its Escape-menu editor (Base Game+ Names, Night Desk with a soul lead graph), a private-lobby setup on the stock lobby page (team names, logos, series, click-a-name aliases, swap HUD sides; 0.3.0), injected as a header band and into the stock spectator top bar from `hud_spectate_bar.xml`, plus the ability status column with spectator VData and per-player purchase notices (DLF's, rewritten). It also owns the Night Shift post-game stats board (`pg_*`: the stock post-game Scoreboard screen restyled with exact stats, souls by source, final items and a soul lead graph, read offline from the stock page; never reparent stock rows, that is fatal). The old postgame_stats pak11 is retired; the new standalone fork is `detailed_postgame/`. Read `observer_hud/docs/memory/AGENTS.md` first (its docs are in `observer_hud/docs/`).
- `abilities_shiv_fork/` — local-only fork of the abilities pak03 (yesBehaviour) plus Shiv's dash camera (`node abilities_shiv_fork/build.js [stock|zoom|swoop] [nolag | lag=<s>] [keep] [--deploy]`); never edits `abilities/` or its archives; read its README.md.
- `detailed_postgame/` — pak11 Detailed Post Scoreboard Menu: a standalone fork of Observer HUD's post-game board for any player, without its observer extras (match cards, logos, aliases, hosted store page). Never edit `observer_hud/` for it. pak01 (DLF) and pak10 override the same page and win over it. Read `detailed_postgame/AGENTS.md` first: it indexes `detailed_postgame/docs/` (guide in `docs/guide/README.md`, build in `docs/BUILD.md`, files in `docs/reference/CATALOG.md`, live results in `docs/reference/LIVE-VERIFIED.md`). The module also has a MATCH REPLAY page (a pak11-only feature). Its local issue tracker is `detailed_postgame/.scratch/` (ignored by git).
- `old_main_menu/` — pak04 Old Main Menu: the Jul 2025 (build 5712) main menu on the current client, rebuilt from GameTracking sources plus the forked recreation's Heroes page, profile, party and queue-hero panels. Old images come from a Jul 2025 depot download, pinned by CRC in `assets.json`. Read `old_main_menu/AGENTS.md` and `RESEARCH.md` first.
- `fps/` — gameinfo/ConVar performance research; `fps/gameinfo_bench/` is the A/B benchmark harness. Read `fps/AGENTS.md` (ask before every benchmark launch; user hard limits) first.
- `buff_timer_virgin/`, `recent_purchase/`, `3d hud/` — independent Panorama HUD/shop overrides.
- `anitaui/`, `soul_timer/`, `self_hp/`, `passive_items_mod/` — Anita UI settings host, unsecured soul-drain countdown, self health bar override, and passive items driven by generated JS config.
- `abilities/scripts/` — mutable VData baselines and Python text transforms.
- `scripts/` — shared packaging helpers, HP codecs/contracts, VM adapters, and preset-store utilities.
- `sr2compiler/` — shipped Source 2 compiler wrapper, .NET runtime config, and Dota Workshop Tools preference.
- `vpk cli/` — repository-local VPK pack/list tooling candidate.
- `docs/` — workspace structure and API research. Use `docs/WORKSPACE_STRUCTURE.md` for source/archive layout.
- `test/`, `api_test/` — mixed fixtures, manual diagnostics, experiments, and a few buildable probes such as `test/qollite`; inspect the local wrapper before classifying a subtree.
- `_archive/` and generated siblings — historical or generated material, not default edit targets.

## Development Commands

There is no root package manifest or repo-wide command. Run the focused validator and wrapper for the module being changed.

PowerShell build scripts are being retired in favour of Node (2026-11-13). HP Colors v3 builds with `node hp_colors_rewrite_v3/tools/build.js --project v3|qollock|showrank|all --skip-deploy` (see `hp_colors_rewrite_v3/AGENTS.md`). The build scripts of mods untouched since before 2026-08-13 were deleted on the owner's instruction (full, minimal and debug HP Colors, Poker, ShowRank variants, topbar status buffs, 3D HUD heroes, jungle timer, old color blind, the fps ETW scripts and the packaging self-test); their sources and validators remain, and the scripts are recoverable from git history. Do not add new `.ps1` build scripts.

```powershell

# Poker / Bluff Deck
node poker/scripts/validate-ready-state.js
node poker/scripts/validate-poker-game.js
node poker/scripts/validate-bluff-deck-game.js

# Full HP Colors
node hp_colors/scripts/validate-schema.js
node hp_colors/scripts/validate-hero-selector.js
node hp_colors/scripts/validate-runtime-replay.js

# Minimal HP Colors
node hp_colors_minimal/scripts/validate-minimal.js
node --test hp_colors_minimal/scripts/validate-minimal.test.js

# Feeder Feed
node feeder_feed/scripts/validate-feeder-feed.js
powershell -ExecutionPolicy Bypass -File build_feeder_feed.ps1

# Observer HUD (pak10, community tournaments, with the post-game board)
node observer_hud/scripts/validate-observer-hud.js
powershell -ExecutionPolicy Bypass -File build_observer_hud.ps1
# Board E2E: citadel_match_details <id>, then node observer_hud/scripts/verify-postgame-live.js <metadata.json> - pak10

# Detailed Post Scoreboard Menu (pak11, standalone post-game board)
node detailed_postgame/scripts/validate-detailed-postgame.js
powershell -ExecutionPolicy Bypass -File build_detailed_postgame.ps1 -Install

# Old Main Menu (pak04, Jul 2025 main menu)
node old_main_menu/scripts/validate-old-main-menu.js
powershell -ExecutionPolicy Bypass -File build_old_main_menu.ps1

# DLF observer HUD (team names/scores in dlf/match.json)
node dlf/scripts/validate-dlf.js
powershell -ExecutionPolicy Bypass -File build_dlf.ps1

# HP Colors Rewrite + QOLLOCK compatibility
node --test scripts/validate-hp-colors-rewrite-qollock.test.js
powershell -ExecutionPolicy Bypass -File build_hp_colors_rewrite_qollock.ps1

# Topbar Rank / ShowRank
npm --prefix showrank test

# Repo hygiene: clutter report by category; deletes nothing unless --apply --category <name>
node tools/clean.js > .tmp/clean-report.md

# Other production wrappers
powershell -ExecutionPolicy Bypass -File build_buff_timer_virgin.ps1
powershell -ExecutionPolicy Bypass -File build_recent_purchase.ps1
node scripts/build-abilities.js
```

Use `node scripts/build-abilities.js --refresh-from-steam-tracking` only when intentionally refreshing upstream baselines. Prefer module wrappers over direct compiler/packer calls: wrappers encode staging, Closure transforms, required/forbidden asset checks, safe cleanup, archives, and deployment.

Run abilities transforms directly from `abilities/scripts/` with `py passive.py abilities2.vdata`, `py active.py abilities.vdata`, or `py active_no_behavior.py abilities.vdata` (batch wrappers: `passive.bat`, `active.bat`, `active_no_behavior.bat`). Respect required preprocess/postprocess steps for include blocks.

Multiple builds reuse pak slots, notably pak89, pak97, and pak98. Treat those outputs as mutually exclusive unless a wrapper explicitly combines them.

## Code Conventions & Common Patterns

- Follow the nearest module's `AGENTS.md`/`CONTEXT.md` and existing local style; do not create a second convention.
- Panorama JS usually uses two-space indentation, `UPPER_SNAKE_CASE` constants, and `camelCase` state/functions inside a strict IIFE:

  ```js
  (() => {
    "use strict";
  })();
  ```

- XML IDs are semantic/Pascal-style and act as runtime API. Keep XML IDs, JS lookup tables/global handlers, CSS classes, and validators synchronized.
- Cache panels at boot or first discovery. Avoid repeated full-tree scans in hot scheduled loops.
- Guard writes with change detection or render caches; do not repeatedly assign unchanged text, classes, attributes, or styles.
- Private state uses a `_prefix`; group panel refs as `const UI = { root: null, label: null };`.
- Guard panel access with `if (!panel?.IsValid?.()) return;`; retry boot with `if (!root?.IsValid?.()) return $.Schedule(0.5, boot);`.
- Poll adaptively (fast in combat, slow idle). Prefer squared distance over `Math.sqrt` in hot paths.
- Prefix debug logs with a per-module `[TAG]` (e.g. `[BT-P]`, `[ST-S]`, `[ERR]`).
- Use `visibility: collapse` to hide Panorama panels, `overflow: noclip` for overlays/glows, and `hittest="false"` for passive surfaces. Prefer supported Source 2 CSS such as `pre-transform-scale2d`; avoid browser-only CSS assumptions.
- Transition only `opacity` (no layout reflows). No `box-shadow` glows and no `clip-path` (use `style.clip`); never read `Image.src`. Use `s2r://` compiled paths in XML/CSS includes.
- Preserve stock binding IDs/classes when the engine populates them.
- Treat identity, session IDs, revisions, epochs, generations, and nonces as authority boundaries. Reject stale or mismatched state instead of guessing.
- Error handling differs by boundary: runtime panel/engine races are guarded and often logged; build scripts fail hard on missing inputs, unsafe paths, absent outputs, or VPK asset-contract violations.
- Source asset references use `.vtex`; packed VPKs contain `.vtex_c`.
- For lossless PNG texture compression with transparency and mip 0 only, read `docs/SOURCE2_LOSSLESS_TEXTURES.md` before changing the texture or its build settings.

## Important Files

- `README.md` — human-facing mod overview and loading guidance; wrappers and module docs are more authoritative for development.
- `docs/WORKSPACE_STRUCTURE.md` — source, generated-output, and archive layout.
- `CONTEXT-MAP.md` — index of available domain context documents.
- `scripts/source2_package_pipeline.ps1` — root-bounded cleanup, compiler handling, VPK packing/listing/assertions, and 7-Zip helpers.
- `scripts/hp-colors-validator-contract.js` — current shared HP schema/runtime validation contract; avoid duplicating setting counts in this guide.
- `scripts/hp-colors-panorama-test-adapter.js` — reusable Panorama VM/panel/scheduler harness.
- `scripts/hp-colors-preset-codec.js` — Node-side HP preset codec and compatibility logic.
- `sr2compiler/pref.json` — Dota Workshop Tools install preference.
- `sr2compiler/New folder.runtimeconfig.json` — compiler wrapper .NET runtime requirement.
- `build_*.ps1` — authoritative module-specific compile/package/deploy workflows.
- `abilities/scripts/abilities.vdata`, `abilities/scripts/abilities2.vdata` — large mutable ability inputs used by the main abilities build.
- `docs/apis.md` — Panorama API reference.
- `buff_timer_virgin/AGENTS.md` — advanced performance patterns; `sr2compiler/AGENTS.md` — legacy compiler behavior; `abilities/AGENTS.md` — VData constraints.
- `.agents/system-prompts/skill-init-claudemd-and-skill-setup-new-version.md` — `/init` flow for targeted agent-guide/skill setup updates.
- `.agents/skills/find-skills/SKILL.md` — skill discovery workflow; verify quality before recommending installs.
- `.agents/skills/refactor-pinned/SKILL.md` — behavior-preserving refactors: pin, small steps, old-vs-new equivalence (`HP_COLORS_REWRITE_SOURCE_ROOT`, `scripts/diff-vpk-entries.py`).
- `.agents/skills/optimize-measured/SKILL.md` — runtime/build optimization: baseline, one change per measurement, keep or revert (`scripts/measure-hp-colors-rewrite-v2-refactor.js`, `scripts/profile-hp-colors-rewrite-v2-reads.js`).

## Runtime/Tooling Preferences

- The automated workflow is moving from PowerShell to Node. HP Colors v3 (`hp_colors_rewrite_v3/tools/build.js`) and abilities (`scripts/build-abilities.js`) build through Node only; write new build, check and debug tooling in Node and reuse `hp_colors_rewrite_v3/tools/lib/toolchain.js` (compiler run with the .NET roll-forward, VPK pack and listing, 7-Zip, Deadlock install discovery) instead of adding `.ps1` files. When you touch a mod that still has a `.ps1` build, port it the way abilities was ported: prove the Node build produces byte-identical paks with `hp_colors_rewrite_v3/tools/vpk-check.js diff`, then delete the script.
- The maintained PowerShell wrappers (Buff Timer, Feeder Feed, Mercurial Magnum Notifier, Old Main Menu, ShowRank Barebones, Recent Purchase) find the game with `Get-DeadlockAddonsPath` in `scripts/source2_package_pipeline.ps1`: `$env:DEADLOCK_ADDONS`, then Steam's library list, then `<drive>:\SteamLibrary` on every drive, counting a library only when `game\citadel\steam.inf` exists (currently `F:\SteamLibrary`; `G:` holds only a stale `addons` folder). Node tools use `discoverDeadlock`. Deprecated wrappers (HP Colors v1/v2, topbar rank, standalone paks, test_hpv2, minimal Buff Timer) still default to `G:`; pass their game-path parameter explicitly. `Invoke-Source2Compiler` sets `DOTNET_ROLL_FORWARD=Major` for the compiler process when unset, because the compiler targets .NET 9 and writes nothing when only a newer runtime is installed. Paths commonly target Deadlock there and Dota Workshop Tools under `E:\SteamLibrary\steamapps\common\dota 2 beta`; build parameters/config are authoritative when local installs differ.
- Edit the HP preset builder only in `D:\web\hp-colors-preset-builder`; leave the Desktop sibling checkout untouched.
- Required tooling varies by wrapper: Node, PowerShell, .NET 9, Dota 2 Workshop Tools/resourcecompiler, `vpkeditcli.exe`, 7-Zip, and the Python launcher for abilities.
- There is no root package manager. Node validators run directly. Closure builds invoke `npx --yes google-closure-compiler`; do not assume dependencies are pinned locally.
- `sr2compiler/New folder.exe` may exit nonzero after successful redirected execution because its final `Console.ReadKey` cannot read stdin. Required compiled outputs plus the compiler's `0 failed` summary are the success signal.
- `scripts/source2_package_pipeline.ps1` may choose among configured VPK-tool candidates; do not hardcode a different tool path when the wrapper already resolves one.
- Never hand-edit compiled assets, VPKs, staging directories, or archives. Build wrappers may delete/recreate them.

## Testing & QA

- Most checks are direct Node scripts using `assert`, VM mocks, or Node's built-in `node:test`; there is no root Jest/Vitest setup and no repo-wide coverage target.
- Shared Node tests include `scripts/hp-colors-preset-codec.test.js`. ShowRank's local `package.json` provides its own chained `npm test`; this does not apply to the repository root.
- Static validators prove source/layout/style/token/asset contracts. VM validators prove behavior only inside synthetic Panorama mocks.
- After changing deployable JS/XML/CSS/images/VTex:
  1. run every focused validator for that module;
  2. run the module build (the Node build where one exists, otherwise its wrapper);
  3. confirm required compiled/VPK assets and forbidden raw assets;
  4. perform an in-game Panorama smoke test for rendering, timing, chat, or cross-client behavior: launch Deadlock with `-dev -tools`, open the Panorama debugger (`F7`) or VConsole (`F8`), run `panorama_reload_layout`, and confirm no script errors.
- Poker changes require all three Poker/Bluff validators (its build script `build_poker.ps1` was removed on 2026-11-13; restore it from git history or port it to Node before building); multiplayer/chat authority still requires a real multi-client smoke where relevant.
- HP Colors changes should pair schema checks with hero/runtime replay checks. Minimal lanes also run their `node --test` suites.
- FPS/convar recommendations require fresh ETW/PerfView evidence; do not rely on old traces.
- Use the shared tools instead of manual checks: `hp_colors_rewrite_v3/tools/vpk-check.js` to list, search, compare and hash any built `_dir.vpk`; `hp_colors_rewrite_v3/tools/logscan.js` to read the game's `console.log` after a session (errors mapped to source lines; it never launches or writes to the game); `hp_colors_rewrite_v3/tools/doctor.js` to check the compiler, .NET runtime and game install; `node tools/clean.js` to find clutter (it deletes nothing without `--apply --category <name>`, and never tracked or REVIEW items).
- Keep tests deterministic, isolated, and full-suite safe. Test observable transitions, authority boundaries, precedence, invalid/stale input, and real error paths—not source-text implementation details.
- Never write unit tests after you write code.
- Highly prefer E2E tests as the sole testing mechanism. Use them to verify complex features work. At the end of E2E tests, produce a verifiable and repeatable artifact.
- If you must test a system in isolation, first write down all the ways it could fail, then write the code.

## Agent Skills

- **Issue tracker**: issues are local markdown (the repo convention is `.scratch/<project>/`, such as `.scratch/hp_colors/` or `.scratch/showrank_barebones/`; v3 tickets are in `hp_colors_rewrite_v3/issues/` and `_archive/hp_colors_rewrite_v3/issues/`); external PRs are not a triage surface. See `docs/agents/issue-tracker.md`.
- **Triage labels**: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.
- **Domain docs**: multi-context layout; for HP Colors work read `hp_colors/CONTEXT.md`, for ShowRank Barebones work read `showrank_barebones/GLOSSARY.md`, and ADRs when present. See `docs/agents/domain.md`.

## Context-mode and Reasoning

- This repo uses context-mode MCP. Use `ctx_batch_execute` for analysis producing more than 20 lines of output and `ctx_search` for follow-ups; never pipe large outputs into context directly.
- Use the `sequentialthinking` MCP tool for non-trivial planning, debugging, and design decisions; skip it for trivial one-step requests.

## Cloned Dependency Source

Read-only dependency source repositories are available under
`.slim/clonedeps/repos/` for inspection. Do not edit these clones.

- `.slim/clonedeps/repos/GNOME__pango/` - GNOME Pango at `1.36.8`; inspect the exact Deadlock Pango/PangoFT2 ABI and compare later Windows cache changes.

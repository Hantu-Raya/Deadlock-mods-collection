# HP Colors v3: working here

[README](README.md): what the player gets. Repository rules: [root AGENTS.md](../AGENTS.md).

| Before you | Read |
| --- | --- |
| name something | [GLOSSARY](GLOSSARY.md) |
| change behaviour, saves or share codes | [SPEC](docs/SPEC.md), [ADRs](docs/adr/) |
| touch scripts, tools or variants | [ARCHITECTURE](docs/ARCHITECTURE.md) |
| change a function in `panorama/scripts` | its lines in [CODE-NOTES](docs/CODE-NOTES.md); new reasons go there, comments stay under 2.5% |
| change saves, settings ranges, the marker or a timer's clock | [INVARIANTS](docs/INVARIANTS.md) |
| write CSS or read a game panel | [ENGINE](docs/ENGINE.md) |
| build, test, release or take a ticket | [BUILD](docs/BUILD.md) |
| port a game update | [UPDATING](docs/UPDATING.md) |
| say something works in game | [LIVE-VERIFIED](docs/LIVE-VERIFIED.md) |

## Commands

From the collection root. Every tool takes `--help`. Use these tools, not hand-run steps.

```powershell
node hp_colors_rewrite_v3/tools/doctor.js      # preflight; fix every FAIL first
node hp_colors_rewrite_v3/tools/test.js        # tests for changed files; --all runs every lane
node hp_colors_rewrite_v3/tools/dev.js         # watch: regenerate and test
node hp_colors_rewrite_v3/tools/build.js --project all --skip-deploy
node hp_colors_rewrite_v3/tools/new-setting.js --help   # add a setting
node hp_colors_rewrite_v3/tools/ticket.js new --title "..."
```

## Rules that break the mod

Each names its test. Tests are in `tests/`.

- Never hand-edit generated files: `generated/`, `hp_colors_v3_settings.js`, `hp_colors_v3_world_settings.js`, `unit_status_v2.css`, `hp_colors_v3_status.css` (source: `tools/lib/status-sheet.js`) and the layouts `hud_escape_menu`, `unit_status_overlay_v2`, `citadel_hud_top_bar`, `citadel_status_effect`. `generator`
- Setting slots are append-only and retired slots are never reused. Add settings with `new-setting.js`. `generator`, `codec`
- A changed default bumps the record version and lists the changed slots, so old saves keep their meaning. `generator`, `codec`
- Save only to `hantu.hpcolors.v3/state` and `.prev`, only after the page offers `cas`, and never over a newer save. `storage`, `storage-two-writer.property`, `store-page`
- Releasing a bar restores captured stock values exactly. Clear with `null`, never `""`; clear alias styles through the base property. `renderer`
- At most 10 selectors and 1,024 selector characters per CSS rule. A long list compiled and then stopped the Escape menu loading. `generator`, `engine-facts`
- Never `opacity-mask: none`; delete the mask declaration instead. `generator`
- Owned transitions animate only `opacity` ([exceptions](docs/ENGINE.md#inherited-stock-control-styles)). `theme`, `preview`
- Reject stale publisher epochs, revisions and scheduled callbacks. `renderer`, `hero-routing`, `menu`
- World bars load only the world timer script; HUD artwork code stays in the top bar. `audit-tooling`
- Per bar per second: 300 active, 200 idle, 30 dormant operations. The menu's HUD watch: 30. Raise a limit only on purpose, with the reason in the ticket. `renderer`, `own-hud`
- Logging only in complete single-line `// HPV3_DEBUG ...;` statements. Release strips them. `stage-scripts`, `logging`
- A menu, top bar or shared script change reaches QOLLOCK and ShowRank: recompose both. v3 never imports a variant. `qollock.test.js`, `showrank.test.js`

## Also

- Run real scripts through the [VM adapter](../scripts/hp-colors-panorama-test-adapter.js). Assert behaviour, not source text. Compare MockPanels with `assert.ok(a === b)`; deep equality hangs on their cycles.
- Never edit `.build/`, `.tmp/`, compiled assets or VPKs. `vendor/` and pins change only in a reviewed rebase.
- Installing v3 has standing approval (root AGENTS.md). Launching or benchmarking the game needs the user's OK.
- Never push `D:/hpv2-store` without the user's approval.

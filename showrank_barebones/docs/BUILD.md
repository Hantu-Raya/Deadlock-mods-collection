# Build, check and release

Run every command from the collection root. Terms are in [GLOSSARY.md](../GLOSSARY.md).

## Check the source

```powershell
npm --prefix .\showrank_barebones run validate
```

`package.json` runs both runtime tests plus `node --check` on both editions. The wrapper repeats source validation, composes placeholders, runs ADVANCED and both tests against its minified runtime via `SHOWRANK_BAREBONES_RUNTIME`, then compiles and asserts exact source/compiled/VPK asset sets. The package must contain exactly eight compiled layouts, one runtime and one stylesheet. Source 2 Viewer inspects the VPK; installation checks Deadlock is closed and verifies the temporary copy's hash/asset set before replacement.

## Build an edition

| Command | Result |
| --- | --- |
| `.\build_showrank_barebones.ps1` | `showrank_barebones_dir.vpk`, the missing edition |
| `.\build_showrank_barebones.ps1 -NoMissing` | `showrank_barebones_no_missing_dir.vpk` |
| `.\build_showrank_barebones.ps1 -Both` | Both files, one after the other |

Prefix each command with `powershell -NoProfile -ExecutionPolicy Bypass -File`. These switches change a build:

- `-Install` replaces `citadel/addons/pak89_dir.vpk`. Close Deadlock first. It does not combine with `-Both`, because both editions install to pak89.
- `-Archive` also writes the release archive. It combines with `-Both`.
- `-KeepStaging` keeps `_showrank_barebones_build/` for inspection. It does not combine with `-Both`.
- `-Diagnostics` builds the probe version described under [Runtime cost](#runtime-cost).

Edit source and focused tests/build contracts only. Never hand-edit `_showrank_barebones_build/`, compiled siblings, VPKs or archives. The wrapper stages composed readable JS, Closure output and compiled assets under `_showrank_barebones_build/`; `-KeepStaging` retains them for inspection. Ignore stale `.worktrees/` checkpoints.

## How the no-missing edition is made

`scripts/showrank-barebones-editions.js` copies `panorama/` and drops every `[no-missing: cut begin]` ... `[no-missing: cut end]` line range. Wrap new missing-lane code, layout or CSS in such a region. The script fails if a name in its `FORBIDDEN_MARKERS` list survives. The reason for this design is in [ADR 0001](adr/0001-one-source-tree-for-both-editions.md).

## Release

1. Set the new version in `package.json` and in the credit label in `citadel_db_page_profile.xml`. The runtime test fails if they differ. Both editions use this version.
2. Run `build_showrank_barebones.ps1 -Both -Archive`. It writes `showrank_barebones_v<version>.7z` and `showrank_barebones_no_missing_v<version>.7z` in the collection root.
3. Install each edition and run the [live smoke](#live-smoke).
4. After the files are on GameBanana, update the pinned file ids and hashes in the Show-rank-merger repository. It accepts only the exact archives it pins.

## Live smoke

After installation, restart Deadlock for live smoke. Check profile card/dashboard rank identity, all three context actions, comparison filters/retry/navigation, Escape first-open population and close/reopen caching, player/team ranks and scoreboard visibility, early enemy-missing indicators/announcement and eight-minute cleanup. Exercise hideout-to-match transitions and stock queue/resume, kill-streak, midboss and hero-vote surfaces affected by the rebase at supported UI scales. Check Panorama/VConsole for script errors. VM tests do not load the XML or prove engine bindings, live rendering, load order or frame cost; never claim that smoke passed unless it was actually performed.

## Runtime cost

For runtime cost, run the runtime test with `SHOWRANK_CAPTURE_BASELINE=1`; each `captureBaseline` scenario prints one JSON line. Use `boundary` (calls the script makes, plus text/style/visible writes, `SetPanelEvent` and child reads) for cost; `panelCalls`/`queries` also count the mock's own traversal recursion (`visits`) and stay unchanged only so older budgets remain comparable. These are level-1 VM counts, not frame time. The `characterize.hidden-page-community` tests pin today's behavior on a hidden but still valid profile page: the VS COMMUNITY watcher and supporter ticker keep running (150 callbacks per hidden minute). A fix must flip those assertions deliberately.

Level-2 live counts come from `build_showrank_barebones.ps1 -Diagnostics`, which builds `showrank_barebones_diagnostics_dir.vpk` (probe injected by `scripts/showrank-barebones-diagnostics.js`; the production build refuses probe code). Installing it with `-Diagnostics -Install` replaces pak89 and needs the user's go. Read results with `node scripts/showrank-barebones-probe-report.js`, then reinstall the production build. The probe counts per script context (callbacks by delay, callback ms, DispatchEvent names, and calls of the listed helper functions), not every native call, and reports lazily every 10 s of activity.

# Repository Guidelines

Windows workspace for Deadlock (Source 2) mods. Most mods override Panorama HUD files; the abilities pak rewrites large VData files. Each mod compiles into one `pakNN_dir.vpk` for the game's `citadel/addons` folder.

Read the mod's own `AGENTS.md` before you touch it. For a new mod, or to restructure one, follow [MOD_STANDARD.md](MOD_STANDARD.md).

## Hard rules

- **Poker is read-only.** Do not change anything in `poker/` until the user says to work on it. A revision is planned.
- Edit source folders only. Compiled assets, `*_compiled/`, `*_closure/`, `*_terser/`, `.build/`, pak staging folders, VPKs and `.7z` files are build output; builds delete and recreate them.
- Never overwrite a posted release archive. Raise the version instead.
- Uploads and posts on GameBanana are the user's. Do not push `hpv2-store/latest.json` without approval.
- `dlf/`, `observer_hud/` and `yabuddy/` are private, ignored by git, and must not be published from here.
- Ask before every benchmark launch, and read the user's hard limits in `fps/AGENTS.md` first.
- Another agent may share the game. If `addons/pak01_dir.vpk` exists and the game is running, never close the game; wait until it exits. After your own test, always close it.
- Do not add `.ps1` build scripts. Write new build, check and debug tools in Node.

## Mods

| Folder | Pak | Build | Read first |
| --- | --- | --- | --- |
| `hp_colors_rewrite_v3/`, `_qollock`, `_showrank` | pak02 | `node hp_colors_rewrite_v3/tools/build.js --project v3\|qollock\|showrank\|all --skip-deploy` | its `AGENTS.md`, `GLOSSARY.md` |
| `abilities/` | pak02 to pak05 | `node scripts/build-abilities.js [--only pak03]` | its `AGENTS.md` |
| `abilities_shiv_fork/` | pak03 | `node abilities_shiv_fork/build.js [stock\|zoom\|swoop]` | its `README.md`; never edits `abilities/` |
| `old_main_menu/` | pak04 | `build_old_main_menu.ps1 -SkipDeploy` | its `AGENTS.md`, `RESEARCH.md` |
| `feeder_feed/` | pak08 | `build_feeder_feed.ps1 -SkipDeploy` | its `AGENTS.md` |
| `detailed_postgame/` | pak11 | `build_detailed_postgame.ps1`, with `DPS_PREFS_PAGE` set as in its `docs/BUILD.md` | its `AGENTS.md`, which indexes `docs/` |
| `snow_lite/` | pak45 | `py snow_lite/build.py` | the script |
| `profile_stats_community/` | pak80 | `build_profile_stats_community.ps1` | its `AGENTS.md`; shared with ShowRank |
| `recent_purchase/` | pak81 | `build_recent_purchase.ps1 -SkipDeploy` | its `AGENTS.md` |
| `showrank_barebones/`, `_no_missing` | pak89 | `build_showrank_barebones.ps1 -Both` | its `AGENTS.md` |
| `buff_timer_virgin/` | pak98 | `build_buff_timer_virgin.ps1 -SkipDeploy` | its `AGENTS.md` |
| `mercurial_magnum_notifier/` | pak99 | `build_mercurial_magnum_notifier.ps1 -SkipDeploy` | its `AGENTS.md` |
| `standalone/`, `standalone_redesign/` | pak06, pak07 | `build_standalone_paks.ps1 -SkipDeploy` | generated from the notifier |
| `Show-rank-merger/` | none | submodule; browser app that merges two VPKs | its `AGENTS.md` |
| `fps/` | none | gameinfo and ConVar research, benchmark harness | its `AGENTS.md` |
| `poker/` | none | read-only; its build script is in git history | its `AGENTS.md` |
| `dlf/` | pak01 | `build_dlf.ps1` | its `AGENTS.md` |
| `observer_hud/` | pak10 | build it in the repo below | its `docs/memory/AGENTS.md` |

`shiv_port/` and `gigawatt_v3_port/` are model ports with their own `build.ps1` and `README.md`.

**Observer HUD and DLF are developed in `D:/deadlock-night-shift-hackathon`.** The copies here can lag. That repo and `D:/web/custom-passive` use `sr2compiler/`, `vpk cli/`, `abilities/scripts/` and `.tmp/source2viewer-cli/` from this one, so do not move them.

**Pak conflicts.** Two paks in the same slot replace each other. Slots 02, 03 and 04 are each used by more than one mod. pak01 (DLF), pak10 (Observer HUD) and pak11 (Detailed Postgame) override the same post-game page, and the lower number wins. Leave `observer_hud/` alone when you work on Detailed Postgame, except for fixes to the shared `pg_*` board, which go to both.

**Removed mods.** The deprecated mods (HP Colors v1, v2 and minimal, Topbar Rank, the old timers, early experiments) were removed on 2026-12-23. Get one back with `git checkout deprecated-mods-20261223 -- "<folder>"`.

## How a mod is built

```text
panorama/{layout,scripts,styles,images} -> sr2compiler -> <staging>_compiled -> vpkeditcli -> pakNN_dir.vpk
```

- Use the mod's build, not the compiler or packer directly. It handles staging, Closure, asset checks and cleanup.
- Run PowerShell builds from the root with `powershell -NoProfile -ExecutionPolicy Bypass -File <script>`.
- **Installing.** Some builds install unless you pass `-SkipDeploy`; others need `-Install`, `-Deploy` or `--deploy`. The user has standing approval for installing HP Colors v3 and ShowRank Barebones after a successful build. Check that the game is closed, back up the installed pak, and compare hashes afterwards. For other mods, ask. Installing does not include launching the game. The abilities build writes dated `.7z` archives into `addons` even without deploying (Custom Passive's check reads them there); remove the ones your test builds make.
- Release archives and installs go through `writeArchive` and `install` in `tools/source2/publish.js` (PowerShell: `Write-ReleaseArchive`, `Install-Pak`). They refuse while Deadlock runs, back up a different installed pak, check hashes, and keep an older archive of the same name under another name.
- `sr2compiler/New folder.exe` can exit nonzero after a good compile. Success means the required outputs exist and it reports `0 failed`.
- Never write a path to the game into a script. Node tools find it with `findDeadlock`, PowerShell builds with `Get-DeadlockPath`, Python with `node tools/source2/where.js <what>`. `DEADLOCK_DIR` (the `...\common\Deadlock` folder) overrides all of them.
- Repeat HP Colors v3 builds are quick because a passing test suite is cached. If the suite fails, every build runs all of it again (about two minutes), so fix the failing test first.
- Only one compile may run at a time. The PowerShell pipeline takes a lock; Node builds do not.
- Node builds compile and pack through `tools/source2/` (`buildVpk` does it all; its header shows the call). PowerShell builds compile through it too (`Invoke-Source2Compiler`). Only one compile runs at a time on the PC; the next build waits. Its tests: `node --test tools/source2/source2.test.js`.
- Minify only through `tools/closure.js` (PowerShell: `Invoke-Closure`). It pins the Closure version. After raising it, compare every mod's pak with the one before.
- Porting a `.ps1` build to Node: reuse `tools/source2/`, prove the paks are byte-identical with `vpk-check.js diff`, then delete the script.
- Abilities: `--refresh-from-steam-tracking` only when you mean to update the baselines. The Python transforms edit text spans in huge files; do not add a full parser.
- Edit the HP preset web builder only in `D:\web\hp-colors-preset-builder`.

## Panorama code

- Scripts are strict IIFEs with no module graph. Match the nearest file's style: two-space indent, `UPPER_SNAKE_CASE` constants, `camelCase` functions.
- XML IDs are the runtime interface. Keep IDs, script lookups, CSS classes and validators in step, and keep stock IDs and classes that the engine fills in.
- Panels and engine calls race the load order. Cache panel references, check `panel?.IsValid?.()` before use, and stop old `$.Schedule` loops (seconds, not milliseconds) with a generation check.
- Write text, classes and styles only when they change. Exception: a value the engine also writes; never skip that write because it equals your own last one. Avoid full-tree scans in loops.
- Treat session IDs, revisions and nonces as authority. Reject stale state instead of guessing.
- Transition only `opacity`. Hide with `visibility: collapse`. No `box-shadow` glow and no `clip-path` (use `style.clip`). Never read `Image.src`. Reference compiled assets with `s2r://`, and textures as `.vtex`.
- For lossless textures with transparency, read `docs/SOURCE2_LOSSLESS_TEXTURES.md`. The API reference is `docs/apis.md`.

## Testing

- Run the mod's validators, then its build, then check the packed file list. Report source, tests, build, install and live game as separate results; a passing build is not an in-game check.
- New tests: prefer end-to-end checks that leave a repeatable artifact. Do not write unit tests after the code. If you must test one part alone, list how it can fail first, then write the code. Keep the existing suites passing.
- Test behavior, not source text.
- Live check: `-tools` does not start on the retail game. Launch with `-dev -condebug -vconsole -insecure`, then look for script errors in `console.log`, after checking that the log is from this session and names your pak. Restart the game after replacing a VPK. Helpers and traps: skill `deadlock-lessons`, `live-testing.md`.
- Performance claims need a fresh measurement.

## Tools

| Need | Tool |
| --- | --- |
| Type and lint gates of a mod; adding them to one | `node tools/gates/run.js <mod>`, [tools/gates/README.md](tools/gates/README.md) |
| Check compiler, .NET and game install | `node hp_colors_rewrite_v3/tools/doctor.js` |
| List, search, compare or hash a VPK | `node hp_colors_rewrite_v3/tools/vpk-check.js` |
| Read `console.log` after a session | `node hp_colors_rewrite_v3/tools/logscan.js` |
| Find clutter; deletes only with `--apply --category <name>` | `node tools/clean.js` |
| Engine, Panorama and live-test facts from earlier work | skill `deadlock-lessons` |

- `.tmp/` and `.scratch/` are ignored by git but not disposable: docs, validators and live-test helpers use parts of them. Check references before deleting.
- **Bulk judging** (jevify, `judge_batch`): the account allows 120 requests a minute and about 8 at once, shared by every session, so large `judge_batch` runs lose items to `429`. For more than about 100 items use `%load "scripts/agents/nace_judge.py"`, then `answers, stats = await judge_packed(items, questions, intent="...")`. Run nothing else in that kernel meanwhile, and check that `stats["failed"]` is empty. Pass `pack=1` when a question needs computing; packed answers can be confidently wrong.
- Read-only dependency sources are in `.slim/clonedeps/repos/` (GNOME Pango 1.36.8, Deadlock's version).

## Issues and domain docs

- Issues are local markdown in `.scratch/<project>/`; Detailed Postgame uses `detailed_postgame/.scratch/`. See `docs/agents/issue-tracker.md` and `docs/agents/triage-labels.md`.
- [CONTEXT-MAP.md](CONTEXT-MAP.md) lists each mod's glossary. See `docs/agents/domain.md`.

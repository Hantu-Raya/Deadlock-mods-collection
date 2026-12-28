# New Deadlock mod standard

Read this when you start a new mod or restructure an existing one. Read the [root AGENTS.md](AGENTS.md) first; this file only adds to it.
The rules come from the two best codebases here: ShowRank Barebones and the Night Shift Observer HUD.
Example paths start at the collection root. `NS/` means `D:/deadlock-night-shift-hackathon-init/`.

## Folder tree

```text
<mod>/
  AGENTS.md          read-before table, commands, rules that break the mod
  README.md          what the player gets
  GLOSSARY.md        one name per thing
  package.json       version, test, validate
  docs/              ARCHITECTURE.md, BUILD.md, UPDATING.md, adr/
  panorama/          layout/, scripts/ (entry only), styles/
  runtime/           one module per owner
  stock/             verbatim stock files and pin.json
  tests/             harness.js, one test file per module
  tools/build.js     validate, join, stage, compile, pack
```

## Modules

- Give each feature or state one owner module. Example: `showrank_barebones/runtime/rank.js`.
- List every module with what it owns and its interface. Example: `showrank_barebones/docs/ARCHITECTURE.md`.
- Put shared panel helpers and waiting code in one core module. Example: `showrank_barebones/runtime/core.js`.
- Give each screen surface one script context as owner. Example: `showrank_barebones/docs/adr/0005-one-owner-for-the-top-bar.md`.
- Choose what to install from the context panel type, in the entry only. Example: `showrank_barebones/panorama/scripts/showrank_barebones.js`.
- Write newer JavaScript and cut engine calls. Method and traps for converting an ES5 mod: `showrank_barebones/docs/adr/0006-newer-javascript-and-remembered-searches.md`. Lint that keeps ES5 out: `showrank_barebones/tests/lint.js`.

## Joining scripts

- Join modules at build time at explicit markers in the entry, so order and scope are visible. Example: `showrank_barebones/panorama/scripts/showrank_barebones.js`.
- Tests compose the runtime with the same code as the build. Example: `showrank_barebones/tests/harness.js`.
- Do not minify unless a measured need exists. Example: `NS/docs/BUILD.md`.
- If the build transforms code, rerun behaviour tests on the output. Example: `showrank_barebones/docs/BUILD.md`.

## Stock overrides

- Keep a verbatim copy of each overridden stock file. Example: `NS/observer_hud/stock/citadel_hud_top_bar.xml`.
- Pin the upstream commit, game build and a hash per copy. Example: `NS/observer_hud/stock-pin.json`.
- Force LF line endings on stock copies so their hashes hold. Example: `NS/.gitattributes`.
- Each override equals stock plus listed additions, and a check proves it. Example: `showrank_barebones/tests/stock-layouts.js`.
- With several edits or files, generate overrides from recipes anchored on stock lines. Example: `NS/observer_hud/overrides/citadel_db_page_private_lobby.json`.
- Stop the build when the installed game build differs from the pin. Example: `NS/build_observer_hud.ps1`.
- Prefix added panel IDs so they differ from stock. Example: `showrank_barebones/docs/UPDATING.md`.
- Write the steps: get new stock, reapply the listed additions, move the pin, validate, build, smoke. Example: `showrank_barebones/docs/UPDATING.md`.
- List engine facts that fake tests cannot detect, with the symptom of each change. Example: `showrank_barebones/docs/UPDATING.md`.

## Tests

- Load the real joined runtime into a fake engine and drive it through events, clock and panels. Example: `showrank_barebones/tests/harness.js`.
- Share one harness across test files. Example: `showrank_barebones/tests/harness.js`.
- Name each test file after its module. Example: `showrank_barebones/tests/rank.property.test.js`.
- Hide Node globals that Panorama lacks. Example: `showrank_barebones/tests/harness.js`.
- Random tests print a seed and can replay it. Example: `showrank_barebones/docs/BUILD.md`.
- Add the shared type and lint gates before the first module, and break each test once with `mutate.js`. Steps: `tools/gates/README.md`.
- `npm run validate` runs tests, syntax checks and the stock check. Example: `showrank_barebones/package.json`.
- A skipped check says so and is not reported as a pass. Example: `NS/docs/BUILD.md`.

## Docs

- `AGENTS.md` starts with a "Before you / Read" table. Example: `showrank_barebones/AGENTS.md`.
- List the rules that break the mod, each with its test. Example: `showrank_barebones/AGENTS.md`.
- Define terms once, with words to avoid. Example: `showrank_barebones/GLOSSARY.md`.
- Write an ADR when you reject a plausible design: choice, rejected options, consequences. Example: `showrank_barebones/docs/adr/0005-one-owner-for-the-top-bar.md`.
- For visual mods, keep confirmed taste apart from current values. Example: `showrank_barebones/docs/TASTE.md`, `showrank_barebones/docs/DESIGN.md`.
- Comment only behaviour forced by something you cannot change, in one or two lines. Example: `showrank_barebones/AGENTS.md`.
- Put design reasons in ADRs or ARCHITECTURE, not in code. Example: `showrank_barebones/docs/ARCHITECTURE.md`.

## Build and install

- One command validates, stages, compiles and packs. Write it in Node. Behaviour example: `showrank_barebones/docs/BUILD.md`.
- Fail when the packed file list differs from the expected list. Example: `NS/docs/BUILD.md`.
- Build output is rebuilt from scratch and git-ignored. Example: `NS/.gitignore`.
- A build never installs by itself. Installing takes an explicit flag, and the install rules in the root AGENTS.md say when to use it. Example: `build_showrank_barebones.ps1`.
- Document prerequisites, tool paths and the pak slot. Example: `NS/docs/BUILD.md`.
- Keep a live smoke list with one observable result per feature. Example: `showrank_barebones/docs/BUILD.md`.

## Releases

- Keep the version in one place, the package file; check any on-screen copy against it. Example: `showrank_barebones/package.json`.
- Archive as `<name>_v<version>.7z` holding only the `_dir.vpk`. Example: `showrank_barebones/docs/BUILD.md`.
- Write release steps: version, build, live smoke, upload, update downstream pins. Example: `showrank_barebones/docs/BUILD.md`.

## Do not copy

- New PowerShell builds, though both examples use them (`showrank_barebones/docs/BUILD.md`, `NS/build_observer_hud.ps1`).
- Script or validator files with thousands of lines (`NS/observer_hud/panorama/scripts/observer_hud/oh_host.js`, `NS/observer_hud/scripts/validate-observer-hud.js`).
- A doc entry per function, which must track the code (`NS/docs/guide/SCRIPT-DECISIONS.md`).
- Pointing agents at a decisions folder that does not exist (`NS/AGENTS.md`).
- A stock check that exits successfully when the game is missing (`showrank_barebones/tests/stock-layouts.js`).
- Hand-kept minifier name lists (`build_showrank_barebones.ps1`).
- Build parts spread into sibling folders without need (`scripts/showrank-barebones-editions.js`).

## Start a new mod

- [ ] Check "When not to follow this". Choose a folder name and a free pak slot.
- [ ] Write `<mod>/GLOSSARY.md` and `<mod>/AGENTS.md`; add the glossary to `CONTEXT-MAP.md`.
- [ ] Copy needed stock files into `<mod>/stock/` and write the pin.
- [ ] Write the module table in `<mod>/docs/ARCHITECTURE.md`.
- [ ] Write `<mod>/tests/harness.js`; write tests as root AGENTS.md says.
- [ ] Add the entry with markers, the modules, the `validate` script, then the build with stock guard and pack check.
- [ ] Write `<mod>/docs/BUILD.md` (smoke, release) and `<mod>/docs/UPDATING.md`.
- [ ] Run validate and build, install as the root AGENTS.md allows, then smoke in the game.

## When not to follow this

A tiny mod is one file: a single CSS, XML or script change with no state. Skip the runtime folder, joining, the glossary, ADRs and the extra docs.  
Keep: a README with install and update notes, the pinned stock copy, one build command and a live smoke.
Adopt the full layout when a second owner of state or a second script appears.

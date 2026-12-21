# AGENTS.md

Detailed Postgame: pak11, a standalone post-game stats board and MATCH REPLAY page for Deadlock's stock post-game screen, for any player. What it does: [docs/guide/README.md](docs/guide/README.md).

## Agent skills

### Issue tracker

Issues live as local markdown files under `detailed_postgame/.scratch/<feature>/` (ignored by git: `detailed_postgame/.gitignore`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage roles, each label equal to its role name. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: the glossary is `docs/guide/CONTEXT.md`, decisions go in `docs/adr/`. See `docs/agents/domain.md`.

## Comments

Minimal. The code explains itself; prose goes in the docs. A comment stays only if deleting it would let someone reading that one file break something: a non-obvious engine behaviour the code works around, a unit a name cannot carry, or a contract the code cannot show, in one line. Reasons, history and behaviour notes go to `docs/guide/SCRIPT-DECISIONS.md` (one bullet per function or constant), `docs/guide/DESIGN.md` or `docs/guide/SPEC.md`. Do not put design history in `pg_*.js` comments; `pg_board.js`, `pg_board.css` and the validator are CRLF (some lines LF): edit with exact-match replacements.

## Before you edit

- Edit only `detailed_postgame/panorama/`, `detailed_postgame/scripts/` and `build_detailed_postgame.ps1`. Never edit `_detailed_postgame_build/`, `dist/`, VPKs or archives. Never edit `observer_hud/` for this mod except the board's own `pg_*` files and its validator, to keep the two boards in sync. See `docs/BUILD.md#source-boundaries`.
- `pg_damage_icons.js` and `pg_item_icons.js` are generated in `observer_hud`: never edit them here.
- Verify every visual change live; launching Deadlock needs the user's consent. See `docs/BUILD.md#live-checks`.

## Picking up the work

A new session on MATCH REPLAY starts at `docs/reference/MAP.md#picking-the-replay-up-again`: the state, the files, the relay page and its tests, the live loop and the test matches.

## Documents

All paths are relative to `detailed_postgame/`.

- `README.md`: the user-facing page (GameBanana text source).
- `docs/guide/`: `README.md` (what the mod does), `CONTEXT.md` (terms), `SPEC.md` (behaviour), `SCRIPT-DECISIONS.md` (decisions per script, rules and mistakes), `DESIGN.md` and `TASTE.md` (look), `UPDATING.md` (after a game update).
- `docs/ARCHITECTURE.md` (modules, data flow, the relay), `docs/BUILD.md` (validator, build, generators, live checks), `docs/INSTALL.md`.
- `docs/reference/`: `CATALOG.md` (every file), `MAP.md` (status, limits, version history), `LIVE-VERIFIED.md` (what was seen in the game).
- `docs/agents/`: issue tracker, triage labels, domain docs.
- `promo/`: store texts and promo images; not documentation of the code.

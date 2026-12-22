# AGENTS.md

Detailed Postgame (pak11, v5) is a stats board and a MATCH REPLAY page on Deadlock's stock post-game page, for any player. It began as a fork of Observer HUD's board. MATCH REPLAY exists only here.

## Read for your task

Paths are relative to `detailed_postgame/`. Read the row that fits your task, not all of them.

| Task | Read |
|---|---|
| Continue work on MATCH REPLAY | `docs/reference/MAP.md#picking-up-the-work`, then the topic in `docs/guide/REPLAY-DECISIONS.md` |
| Change the board | the topic in `docs/guide/SCRIPT-DECISIONS.md` |
| Check what the mod should do | `docs/guide/SPEC.md` |
| Change how something looks | `docs/guide/DESIGN.md`, `docs/guide/TASTE.md` |
| Change data, the relay, or the shader pipeline | `docs/ARCHITECTURE.md` |
| Build, validate, or test in the game | `docs/BUILD.md` |
| Fix the mod after a Deadlock update | `docs/guide/UPDATING.md` |
| Name something | `docs/guide/CONTEXT.md` |
| Find a file | `docs/reference/CATALOG.md` |

## Boundaries

- Edit `panorama/`, `scripts/`, `docs/`, and `../build_detailed_postgame.ps1`. Build output is never edited: `../_detailed_postgame_build/`, `../dist/`, VPKs, archives.
- Generated files come from their generators: `pg_replay_tables.js`, the replay images, `raw/`, and the `REPLAY-ART` and `REPLAY-VOL` blocks in `pg_replay.js`. `pg_damage_icons.js` and `pg_item_icons.js` are generated in `observer_hud/` and copied here.
- Leave `observer_hud/` alone. The one exception is the board's own `pg_*` files and its validator, when a fix to shared board code goes into both forks (`docs/guide/SCRIPT-DECISIONS.md#fork-of-observer-huds-board`).
- `pg_board.js`, `pg_board.css`, and the validator mix CRLF and LF lines. Edit them with exact-match replacements.

## Before you call a change done

- The validator passes. It needs `DPS_PREFS_PAGE` set (`docs/BUILD.md#check`).
- A visual change has been seen in the running game. The validator cannot prove rendering.
- Launching Deadlock needs the user's consent. Another agent may be testing Observer HUD in the same game: if its pak10 is loaded, wait for the game to exit.
- What you saw in the game is a new row in `docs/reference/LIVE-VERIFIED.md`. Validator results do not go there.

## Where writing goes

- **Comments.** Keep one only if a reader of that file alone would break something without it: an engine behaviour the code works around, a unit, or a contract the code cannot show. One line.
- **Reasons.** `docs/guide/SCRIPT-DECISIONS.md` for the board, `docs/guide/REPLAY-DECISIONS.md` for MATCH REPLAY.
- **Behaviour.** `docs/guide/SPEC.md`. When behaviour changes, replace the old statement instead of adding a new one after it.
- Each fact has one home. Link to it from other documents.

## Agent skills

- **Issue tracker.** Local markdown files under `.scratch/<feature>/`, ignored by git. See `docs/agents/issue-tracker.md`.
- **Triage labels.** The five default roles, each label equal to its role name. See `docs/agents/triage-labels.md`.
- **Domain docs.** One context. The glossary is `docs/guide/CONTEXT.md`, and new decisions go in `docs/adr/`. See `docs/agents/domain.md`.

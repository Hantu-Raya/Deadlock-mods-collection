# Build, test, release

Run commands from the collection root.

## Build

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_showrank_barebones.ps1 -Both
```

No switch builds the missing edition; `-NoMissing` the other; `-Both` both.

- `-Archive`: also write `dist\showrank_barebones\<edition>_v<version>.7z`.
- `-Install`: replace `citadel\addons\pak89_dir.vpk`; close Deadlock first.
- `-KeepStaging`: keep `_showrank_barebones_build\`.
- `-AddonsPath`: use another addons folder.

`-Both` does not combine with `-Install`, `-NoMissing` or `-KeepStaging`.

The build validates, joins `runtime\*.js`, minifies (Closure ADVANCED), reruns the integration and community tests on that output (`SHOWRANK_BAREBONES_RUNTIME`; a renamed data key shows only there), packs and checks the files. `scripts\showrank-barebones-editions.js` derives the no-missing edition ([ADR 0001](adr/0001-one-source-tree-for-both-editions.md)) and rejects surviving missing-lane names.

## Tests

```powershell
npm --prefix .\showrank_barebones run validate
node --test .\showrank_barebones\tests\match.property.test.js
```

Property tests use random or exhaustive inputs, fake panels and a fake clock. Replay a printed seed with `$env:PROPERTY_SEED = '<n>'`, then `Remove-Item Env:PROPERTY_SEED`. They do not prove rendering.

The fake panels do only what we taught them. When Deadlock changes a panel by itself (moves rows, reuses a page, rebuilds a sensor), let the fake do it too, or the test passes while the game is wrong. Run a new regression test against the old code and see it fail.

`validate` runs every gate, and the build runs `validate` first: a failing gate means no pak. The tools are pinned; the first run downloads them.

| Gate | Alone | Checks |
| --- | --- | --- |
| Tests | `npm --prefix .\showrank_barebones test` | behaviour, and both editions' names |
| Oxlint | `node .\showrank_barebones\tests\lint.js` | undefined and unused names, complexity up to 15, newer syntax, comments |
| Types | `npm --prefix .\showrank_barebones run typecheck` | TypeScript 7.1.2 on `runtime\*.js`: a panel or page that can be null |
| ESLint | `npm --prefix .\showrank_barebones run eslint` | ESLint 10.17.0: nested ternaries, an empty `{}` used as a map, `setStyle` for `position` |

Types and ESLint are the shared [gates](../../tools/gates/README.md), set up in `gates.json`; `globals.d.ts` holds what this mod adds. Untyped parameters are allowed (`noImplicitAny` is off).

## Release

1. Set the version in `package.json` and the credit label in `citadel_db_page_profile.xml`.
2. Run the live smoke on each edition, on the commit you release. The gates miss what only the game does: the hero order bug of 1.2.1 passed all of them.
3. Build with `-Both -Archive`. An archive is never overwritten: a fix after this step needs a new version.
4. After the GameBanana upload, update the pinned file IDs and hashes in Show-rank-merger.

## Live smoke

Restart Deadlock; watch VConsole for script errors. Before you trust `console.log`, check that its first line is from this session and that it names `addons\pak89.vpk`; it is only written with `-condebug`.

- **Real hideout:** no top bar badge or spinner; Escape clicks nothing.
- **Match start:** badges and both averages appear; no spinner stays. Missing edition: tags and announcement work and end at 8:00 (not in a replay: a spectator sees every enemy). No-missing: neither appears.
- **Team swap:** in a custom lobby of 12, swap teams with the same players; each average stays under its own team's cards.
- **Equal names:** both stay blank until Escape, then each matches its own card.
- **Escape:** ranks and parties; close it mid-pass and reopen; no menu left behind.
- **Switch, both editions:** OFF hides badges, not averages; ON restores; survives a restart.
- **Hover sweep:** over many names, no card shows another player's data.
- **Reused profile page:** open several players in turn, including a private one; nothing carries over. Open one player twice in a row, then another: the heroes stay sorted by games and none overlap. Check Rank History, VS Community and match blocks.
- **Idle:** leave hideout, match, profile and Escape untouched; nothing flickers, reloads or logs.
- **Links:** player menu, scoreboard names. In a match, with the scoreboard open and the mouse free, a top bar name opens its player's profile; closing it returns to the match. Deadlock's own hover on the card still works.

### Without a second player

- **Most of it** works in a replay: `playdemo <id>`. Load one replay per game session: a second one took 16 GB, and the game and other programs ran out of memory.
- **A blank badge** in an old replay is right when the player has since changed their Steam name. Compare with the current names before you call it a bug.
- **Missing enemies** work on `map new_player_basics`, whose clock starts at 0:00. Wait the eight minutes: `host_timescale` speeds up the match clock but not `$.Schedule`, so the end comes late.

## A real match without the Watch page

Play the playcast of a running broadcast.

1. Start Deadlock with `-insecure` (remove it before normal play).
2. Pick a match and its `broadcast_url` from `https://api.deadlock-api.com/v1/matches/live/urls`. Or take a `match_id` from `/v1/matches/active` and request `/v1/matches/<match_id>/live/url` (6 new spectates an hour without an API key).
3. In the console: `playcast "<broadcast_url>"`.

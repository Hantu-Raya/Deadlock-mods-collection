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

`validate` runs every gate, and the build runs `validate` first: a failing gate means no pak. The tools are pinned; the first run downloads them.

| Gate | Alone | Checks |
| --- | --- | --- |
| Tests | `npm --prefix .\showrank_barebones test` | behaviour, and both editions' names |
| Oxlint | `node .\showrank_barebones\tests\lint.js` | undefined and unused names, complexity up to 15, newer syntax, comments |
| Types | `npm --prefix .\showrank_barebones run typecheck` | TypeScript 7.1.2 on `runtime\*.js`: a panel or page that can be null |
| ESLint | `npm --prefix .\showrank_barebones run eslint` | ESLint 10.17.0: nested ternaries, an empty `{}` used as a map |

Untyped parameters are allowed (`noImplicitAny` is off). `panorama.d.ts` describes the engine; "unverified" there means nobody has confirmed that signature in Deadlock.

## Release

1. Set the version in `package.json` and the credit label in `citadel_db_page_profile.xml`.
2. Build with `-Both -Archive`.
3. Install each edition and run the live smoke.
4. After the GameBanana upload, update the pinned file IDs and hashes in Show-rank-merger.

## Live smoke

Restart Deadlock; watch VConsole for script errors.

- **Real hideout:** no top bar badge or spinner; Escape clicks nothing.
- **Match start:** badges and both averages appear; no spinner stays. Missing edition: tags and announcement work and end at 8:00. No-missing: neither appears.
- **Team swap:** in a custom lobby of 12, swap teams with the same players; each average stays under its own team's cards.
- **Equal names:** both stay blank until Escape, then each matches its own card.
- **Escape:** ranks and parties; close it mid-pass and reopen; no menu left behind.
- **Switch, both editions:** OFF hides badges, not averages; ON restores; survives a restart.
- **Hover sweep:** over many names, no card shows another player's data.
- **Reused profile page:** open several players in turn, including a private one; nothing carries over. Check Rank History, VS Community and match blocks.
- **Idle:** leave hideout, match, profile and Escape untouched; nothing flickers, reloads or logs.
- **Links:** player menu, scoreboard names. In a match, with the scoreboard open and the mouse free, a top bar name opens its player's profile; closing it returns to the match. Deadlock's own hover on the card still works.

## A real match without the Watch page

Play the playcast of a running broadcast.

1. Start Deadlock with `-insecure` (remove it before normal play).
2. Pick a match and its `broadcast_url` from `https://api.deadlock-api.com/v1/matches/live/urls`. Or take a `match_id` from `/v1/matches/active` and request `/v1/matches/<match_id>/live/url` (6 new spectates an hour without an API key).
3. In the console: `playcast "<broadcast_url>"`.

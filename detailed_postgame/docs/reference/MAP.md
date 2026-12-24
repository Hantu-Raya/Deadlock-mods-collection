# Status, limits, and history

## Status

- `MOD_VERSION` is `5` (`pg_board.js`). The credit strip and the archive name read it.
- The v5 archive is `dist/Detailed_Postgame_v5_26.12.22.7z`. This repository does not record whether it has been uploaded. The last recorded release is v4, 2026-12-10, client build 6899, hash `2166464d`.
- The newest pak seen in the game is `31f13364` (14,821,653 B, client build 6916, 2026-12-22).
- The validator passes with 86 checks.
- The relay page is hpv2-store `56c2599`. `PAGE_URL` asks for `?ev=13`.

[LIVE-VERIFIED.md](LIVE-VERIFIED.md) holds the evidence for everything seen in the game.

### Not seen in the game yet

The validator covers these cases, but no live run has shown them:

- Hero statuses hex, chained, dragged, pulled down, and fear, and the estimated crow, disarm, and bleed.
- The status line that names the remaining cooldown estimates (match 151652821).
- The second and third request after a failed cooldown job.
- Item names that arrive after the first read of the final items (still unseen on 2026-12-10).

## Known limits

### Whole mod

- Only one pak owns the post-game page, and the lower number wins. With DLF (pak01) or Observer HUD (pak10) installed, their board shows.
- The validator proves source, not rendering or CSS. Check every visual change in the game.
- Purchase times, replay positions, and demo events need deadlock-api to have the match. A very new match shows a message. A match whose demo Valve no longer keeps shows a line that says what is missing.
- The default relay clone `D:/hpv2-store` is stale. Set `DPS_PREFS_PAGE` ([BUILD.md](../BUILD.md#check)).

### Board

- The stat timeline has 40 columns, from the stock graphs. There is no per-minute data.
- Assists have no graph. They show the final number, dimmed on hover. Healing over time has no barrier.
- Healing by Type is not the player's healing for every hero, so the board does not use it.
- Damage taken comes from the Damage from Players graph. It reads 10-28 % above deadlock-api's `player_damage_taken`.
- The client cannot read heal prevented, accuracy, last hits, and similar stats.
- The commend button shows only in a match the viewer played (`.CanCommendPlayers`).

### MATCH REPLAY

- Hero paths come with the demo events, in one job. Until they arrive, and in a match without a demo, heroes move in straight lines between the metadata's seconds. A hero with many movement abilities can then be a second off between deaths.
- The paths add about 1.5-1.8 MB to the job's download and 370-520 KB of relay text.
- Exact cooldowns and charges need the cooldown job. Coverage varies by demo: 158324973 has 122 records and 157672819 had 111, but 151652821 has rows for 3 of 561 cooldown tables, so 66 of its abilities and items stay estimated.
- Panorama cannot tell a left drag from a right drag. While you draw, both draw and the middle drag turns.
- The metadata has no bridge pickup times. Without the demo's, a buff counts as taken when a path passes within 260 units.
- deadlock-api's `objective_positions` are about 0.05 map sides off, so building positions come from the demo's entities.
- The map's textures take memory while it is open. The old figure of 70 MB predates the 47-texture volume. Uncompressed BGRA would now be about 486 MB, which is computed, not measured.
- The building shader, for DirectX 11 and Vulkan, is tested here on one GPU (AMD RX 9070, Windows, 2026-12-24). Users report that the map works on Vulkan with Intel graphics (models not recorded). NVIDIA and Linux are untested.
- MATCH REPLAY is slow on Vulkan: 10-14 frames a second where DirectX 11 runs at 60 (RX 9070). The game's own Scoreboard screen already falls to 24-28 there without the mod, and each of the 47 layers adds about 0.9 ms, with our shader or the stock one ([LIVE-VERIFIED.md](LIVE-VERIFIED.md), 2026-12-24). A lower HEIGHT draws fewer layers.
- pak11 replaces the game's Panorama pixel shader file of each renderer for every draw. Blend mode 0 is byte-identical. After a game update the shipped files may belong to the old build ([UPDATING.md](../guide/UPDATING.md)).
- One-pixel hairs under roof rims are not fixed.

The engine's own constraints are in [REPLAY-DECISIONS.md](../guide/REPLAY-DECISIONS.md).

## Picking up the work

1. Run the validator with `DPS_PREFS_PAGE` set ([BUILD.md](../BUILD.md#check)).
2. Read the topic you will change in [REPLAY-DECISIONS.md](../guide/REPLAY-DECISIONS.md) or [SCRIPT-DECISIONS.md](../guide/SCRIPT-DECISIONS.md).
3. For a relay change, edit hpv2-store `dps/v1/index.html` in the worktree `D:/hpv2-store-rift-koth`, and run the [relay tests](../BUILD.md#relay-tests).
4. Push the relay with `git push origin HEAD:main`, then `git pull` in `.tmp/hpv2-store`. Pushing needs the user's approval. Raise `?ev=N` in `PAGE_URL` when the page's ops change.
5. Build, install, and check in the game ([BUILD.md](../BUILD.md#live-checks)).

### Test matches

| Match | Use it for |
|---|---|
| 158203530 | Hero statuses (Mo & Krill and Viscous) |
| 158209235 | Sleep, at 22:25 |
| 158324973 | Exact cooldowns and charges of a newer hero (Artist) |
| 159367097 | Ability stacks: Vindicta's Assassinate (80 at the end), Bebop's Sticky Bomb (peaks at 120) |
| 151652821 | Almost no cooldown rows, zipline push, rifts |
| 157672819 | 111 exact cooldown records |
| 150434964 | Ivy's Air Drop holds, troopers, charges |
| 144484186 | Switching between matches |
| 121685912 | The board and the stat timeline |

### Ideas not requested yet

- Move the relay tests and fixtures from `.tmp/re` into the hpv2-store repository.
- Save the replay settings across sessions. BUILDINGS and SNOW last until the game closes.

## Version history

The release texts are in the repository's `docs/changelogs/`, which git ignores.

| Version | Date | What changed |
|---|---|---|
| Fork | 2026-10-29 | Forked from Observer HUD's Night Shift board (commit 5b0c767) as a separate mod, on the user's decision. First live run on build 6821, match 121685912. |
| v1 | 2026-11-13 | Credit and donate strip (`#NSCredit`). The two boards are kept in sync both ways. |
| v2 | 2026-11-14 | Game mode in the header, commend on card hover, Street Brawl fixes, the full match id. TOTAL SOULS hides when everybody ends on the same souls, and SOULS BY SOURCE hides when it is empty. |
| v3 | 2026-11-23 | Stat timeline on the lead graph, row stats with hint and pips, item buy times, Create Build on card hover, healing counts barriers. |
| v4 | 2026-12-10 | Damage breakdown, Paper look only, the stock commend plate in place of the mod's torn masks, footer toaster, full-width lead graph with a souls axis in K. |
| v5 | 2026-12-22 | MATCH REPLAY, with hero statuses, exact cooldowns, the stock flat look, and snow. |

MATCH REPLAY went through several map designs on 2026-12-20 and 2026-12-21 before the current volume. [REPLAY-DECISIONS.md](../guide/REPLAY-DECISIONS.md) records which ones failed and why.

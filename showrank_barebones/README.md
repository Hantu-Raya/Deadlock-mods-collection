# ShowRank Barebones

A Deadlock mod that shows player ranks in game and adds profile charts.

## What you get

- **Ranks** on the top bar, Escape player list, hover cards, player menus and profiles. In a match: the game's own rank where it has one, else the [deadlock-api](https://deadlock-api.com) estimate.
- **Team averages** while the scoreboard is open, in 6 v 6.
- **Only certain ranks.** A doubtful rank stays hidden. Opening Escape fills gaps by briefly opening player cards. While Steam is still loading names, two players with the same name can briefly get each other's rank.
- **Likely parties** in Escape: Steam friends on one team get matching coloured icons. It is a guess; no icons does not mean solo.
- **Hover card:** for players without Deadlock's own stats row, favorite hero, matches and kills.
- **Missing enemies**, first eight minutes: a `MISSING` portrait label and an announcement with hero icons.
- **Profile page:** `VS COMMUNITY`, `Rank History`, playstyle radar. If match history fails, up to nine recent matches still appear. Missing stats are filled from public match records.
- **Shortcuts:** StatLocker, Player Profile and Copy Account ID in player menus; clickable names on the post-game scoreboard and, while the scoreboard is open and the mouse is free, on the top bar.
- **Switch:** `Top bar rank icons` ON / OFF on profiles, remembered. Averages stay.

## Editions

| File | Missing enemies |
| --- | --- |
| `showrank_barebones_dir.vpk` | yes |
| `showrank_barebones_no_missing_dir.vpk` | no |

Install one: copy it to `Deadlock\game\citadel\addons` as `pak89_dir.vpk`.

## Privacy and web requests

Requests carry Steam account IDs, not names. The pages are on `hantu-raya.github.io` and read `api.deadlock-api.com`; both see your IP address.

| Request | When | Sends |
| --- | --- | --- |
| Rank images, from deadlock-api | a hover card (after a short rest), player menu or profile page; top bar and Escape only for ranks neither the game nor `ranks.html` gives | one account, or a team's six |
| `settings.html` (top bar switch) | when the in-game HUD loads, and around profile visits | your ON / OFF choice; no account |
| `ranks.html` | a match in which the game gives a player no rank, such as a private lobby | the accounts without a rank, at most 12 |
| `party.html` | Escape, once all 12 accounts are known | the 12 accounts, by team |
| `hero-totals.html` | a mouse resting on a name without stock stats; a profile without stock stats, and each hero you pick there | account, hero |
| `playstyle.html` | every profile page you open | account |
| `rank-history.html` | you open `Rank History`, or match history fails | account |
| `bridge.html` and a supporters strip | `VS COMMUNITY` opens (by click, or by itself when a player has no stats) | account and filters; the strip gets none |

StatLocker and x.com open only on click. Building: [docs/BUILD.md](docs/BUILD.md).

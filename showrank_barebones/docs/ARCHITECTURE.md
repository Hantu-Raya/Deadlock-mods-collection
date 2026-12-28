# Architecture

Rules that a change must keep. Terms: [GLOSSARY.md](../GLOSSARY.md). Layout changes against stock: [UPDATING.md](UPDATING.md).

## Modules

`panorama/scripts/showrank_barebones.js` is the entry: the build pastes `runtime/*.js` into it, with `../../scripts/viewed-profile-identity-policy.js` and, for the profile page, the script from `../../profile_stats_community/`. Newer JavaScript, built to ES2020 ([ADR 0006](adr/0006-newer-javascript-and-remembered-searches.md)).

| Module | Owns | Interface |
| --- | --- | --- |
| `core` | Panel helpers, remembered searches, the two waiting mechanisms | `findChild`, `firstByClass`, `observe`, `sense`, `attempt`, `setClass`, `setText`, `setStyle`, `setShown` |
| `rank` | Badge or rank image, load spinner, team average | `readBadge`, `showRank`, `showTeamAverage` |
| `bridge` | One HTML panel's requests and answers | `createBridge(panel, prefix, page, limits, answer)` → `open`, `close`, or `null` without a panel |
| `ranks` | Rank numbers from the service, for players Deadlock gives no rank | `createRankNumbers(root, answered)` → `ask`, `retry`, `waitsFor`, `forget` |
| `matching` | Which account is on which card | `matchPlayers(cards, players)` → an account or `""` per card |
| `match` | Player cards, match summary, ranks of one match | `ShowRankBarebonesCardAdded`; on the window root, `ShowRankBarebonesMatch`: `rankOf`, `seats`, `prove`, `retryRanks`, `changed` |
| `missing` | ENEMY MISSING state and alert | `installMissing(topbar)` → `cardAdded`, `reset` |
| `escape` | Escape rows, opening player cards | `installEscape`, `$.ShowRankBarebonesEscapeOpen` |
| `party` | Party stacks | `updateParty(root, seats, rows, readRows)`; `readRows` gives a late answer the rows of that moment. `escape` calls `party`, never the reverse |
| `profile` | Profile page, Rank History choice, top bar switch | `installProfile`, `installTopbarSwitch` |
| `history` | The nine match blocks | `createHistory(root)` → `update(page, matches)` |
| `totals` | Hero bars and All Time Stats | `createTotals(root, look)` → `update(page)` |
| `card` | Hover cards, player menu, scoreboard names | `installCard`, `installScoreboard` |

## What loads where

The entry picks by the context panel's type. Each window has its own script context; its handlers and `$.Schedule` calls die with it.

| Layout that includes the script | Installs |
| --- | --- |
| `citadel_hud_top_bar` | `match`, `missing`, the top bar switch |
| `hud_escape_menu` | `escape`, `party` |
| `citadel_db_page_profile` | `profile`, `history`, `totals`, VS Community |
| `profile_card` | `card` (the player menu contains this card) |
| `post_game/citadel_db_post_game_scoreboard_new` | scoreboard names |

Player cards (`citadel_hud_top_bar_player`) run no script of their own: their `onload` hands the card to the top bar ([ADR 0005](adr/0005-one-owner-for-the-top-bar.md)). Escape and hover cards reach the match through `windowRoot(panel).ShowRankBarebonesMatch`, which can be absent.

The ShowRank variant of HP Colors v3 (`hp_colors_rewrite_v3_showrank/`) also uses the Escape and top bar layouts and the built script. Rebuild it after changing them.

## Waiting

No loops poll ([ADR 0004](adr/0004-events-instead-of-polling.md)).

| | `observe(panel, look)` | `sense(panel, changed)` |
| --- | --- | --- |
| Engine event | `StyleClassesChanged` on the panel, also sent for changes below it | `PanelStyleChanged` on a hidden sensor |
| Use | State that Deadlock shows with classes. Calls within 0.05 s become one `look` | One ancestor class, named in CSS: the hideout, the Escape menu, a card's `HealthVisible` |

- Panorama has no event for text changes. `observe` sees new text only if a class changes with it.
- The event fires for our own class writes too. Write only on a change (`setClass`, `setText`), or `look` wakes itself for ever.
- Never observe a top bar card: the game changes classes below it about ten times a second.
- `PanelStyleChanged` bubbles, so a sensor's children must never restyle. Its CSS must depend on the class you want.
- A card that stays gets no `onload` for a new hero. `HeroImage` sends `ImageLoaded`, with the new name already set.

Other waits are one-shot time limits.

## Ranks

**Show a rank only while the current panels support it.** Recompute rows and cards from what is on screen; clear the image when the account is gone. A change of account, hero or name must drop what was shown.

Matching by name (`matching.js`, [every roster tested](../tests/matching.property.test.js)):

1. A card proven by an opened profile card (same card, hero and name) keeps that account.
2. Another card gets an account only when exactly one unproven player and one unproven card have its name. Upper and lower case may differ only when all 12 cards and all 12 players have a name, and an exact match goes first.
3. Anything else stays blank. Panel order is never evidence.
4. The test finds no wrong account when names differ; with equal names it covers only rosters where the summary or the cards have every name.

- `match` creates its own hidden `CitadelHudRankedPlayerSummary` for accounts, names and ranks ([ADR 0003](adr/0003-accounts-from-hidden-stock-panels.md)). Do not read the stock one: it is not always filled.
- A name Steam has not loaded shows as `...` and never updates, so `match` makes a new summary: after 0.4 s, doubling to at most 3 s in the first 120 s of retries and 16 s later. Test with players the PC has not seen.
- The rank is Deadlock's own badge (`RankedBadge.rank`, `.subRank`). A private lobby has none, so `ranks` asks the service once for the numbers, and the same badge is drawn with them. The spinner shows meanwhile. The service image, a finer picture with a tiny numeral, loads only when no number comes within 5 s. A team average needs 12 cards and the 6 accounts of that side. When a name has no match, they come from the summary's list of that team, only while the list agrees with every known card and at least one of them is on that side. A new card drops the lists.
- `TeamFriendly` is always team 1 and `TeamEnemy` team 2. Deadlock only gives them the class `friend` or `enemy`, and its CSS draws `friend` on the left. So the averages follow that class, not the ID. `ShowRankBarebonesTeamSensor`, made in `TeamScoreFriendly`, wakes them when the player swaps teams.
- The badge box is collapsed in the layout but reads `visible` as true. Use `setShown`; never test `visible`.
- An image keeps its old picture until the next one downloads: `setRankUrl` clears it first.
- Escape opens one player's card at a time and accepts it only if the card's account changed, the hero is on one top bar card, the summary has that account under the card's name, and no other card holds it. An unanswered row ends the pass, or a late card would prove the next row.
- Deadlock keeps a hidden hover card with its last player, and reuses it. Without `TooltipVisible` on the tooltip, show nothing and load nothing. Rank loads after 0.3 s on one name, stats after 0.45 s. The stats husk shows at once, but only while stats can still come: not during Deadlock's own `Loading` or `StatsActive`, nor in the 60 s pause after an error.

## Zero idle cost

A settled window has nothing scheduled. `match` cancels its timer and deletes the summary once every card has an account, or after 600 s of retries. `missing` schedules only the 8:00 end and its alert's steps. Keep it so: no repeating `$.Schedule`; wait for an event, with a one-shot limit.

## Build

- One source tree makes both editions ([ADR 0001](adr/0001-one-source-tree-for-both-editions.md)). `-NoMissing` (or `-Both -Archive`) drops the lines between `[no-missing: cut begin]` and `cut end` in `panorama/`. `runtime/` files are not cut: `missing.js` is included from inside a cut region. Missing-lane code belongs there; `FORBIDDEN_MARKERS` in `../../scripts/showrank-barebones-editions.js` checks the result.
- Closure ADVANCED renames what it may. Use quoted keys for bridge payload fields (`payload["kind"]`), and dotted names for what a layout calls.

## Bridge pages

Web pages from the `deadlock-stats-bridge` repository, loaded in hidden or visible `CitadelHTMLPanel`s, do what Panorama cannot: fetch data, draw charts, store a setting. **Released versions load the live pages**, so a deploy reaches them at once and must stay compatible.

A request is `<page>?protocol=1&request=<nonce>&...`. The answer is a title, or URL hash, of prefix plus JSON with `v: 1` and the same `request`; `kind: "progress"` keeps it open. A longer title than allowed is ignored; on timeout `answer(null)` runs.

| Page | Prefix | Title limit, time limit | Use |
| --- | --- | --- | --- |
| `settings.html` | `DLSET1:` | 512, 6 s | Top bar switch, the only setting; shared by HUD and profile through browser storage |
| `ranks.html` | `DLRANKS1:` | 512, 5 s | Rank numbers of up to 12 players; asked once per match, only for those without a rank from Deadlock; see the retry rule |
| `party.html` | `DLPARTY1:` | 2048, 20 s | Friend groups; asked once per full 6v6 roster; see the retry rule |
| `hero-totals.html` | `DLHEROT1:` | 2048, 25 s | Totals when Deadlock shows none, hover card stats (retry rule). A new hero needs a line in its `src/heroes.js` |
| `rank-history.html` | `DLRANKH1:` | 1024, 25 s | Chart, and match rows when stock history fails: keep the panel laid out (hide with `opacity`) |
| `playstyle.html` | `DLPLAY1:` | 1024, 25 s | Radar |

**Retry rule** for ranks, parties and hover card stats: after an error or a silent page, the next opening of the view asks again, but not within 60 s (`BRIDGE_RETRY_MS`). Nothing retries by itself. The top bar never closes, so opening Escape counts for its ranks; the service pictures stay up while they are asked again. A new match asks at once.

Stock profile numbers are never replaced. They follow the chosen hero, so only the first ones of a visit say whether a player has any. Move hero rows with `style.position` only: Deadlock rewrites them by child position, and a transform or margin breaks clicks. Write it on every pass and never through `setStyle`: Deadlock puts the rows back when a profile is opened again, and `setStyle` skips a value it wrote before (in 1.2.1 the heroes fell back to alphabetical order).

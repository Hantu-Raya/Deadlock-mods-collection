# Detailed Postgame v3: changes since v2

v2 = `dist/Detailed_Postgame_v2_26.11.14.7z` (the build on GameBanana before this update).
v3 = `MOD_VERSION = "3"` in `panorama/scripts/detailed_postgame/pg_board.js`.

## GameBanana update

Title: `v3: match timeline, row stats, item buy times`
Version: `3`

| Type | Change |
|---|---|
| Addition | Match timeline: hover the soul lead graph and the whole board shows that moment: every player's souls, kills, deaths, player and objective damage, healing, souls by source and items, plus team net worth, kills and the game time. A marker on the graph shows the time and the soul lead. Move off the graph to get the final board back. |
| Addition | The best-value highlights move to the leaders at the hovered moment. |
| Addition | Row stats: click a row name to swap it to another stat of its kind (right click goes back): souls/min; KDA; damage taken, taken per life; kill participation; damage per minute, per life, bullet, headshot, ability and melee damage; objective damage per minute; healing only, barriers. Choices are kept for the next match. |
| Addition | Hovering a row name shows a bar per stat it can show, the current one lit. A "CLICK A ROW NAME TO SWAP" hint shows until you first click one. |
| Addition | Item buy times: hover an item to see when it was bought (from deadlock-api.com, asked once per match on the first hover). A note under FINAL ITEMS says when the match is too new for deadlock-api or it could not be reached. |
| Addition | Create Build button on a player's card hover, next to commend: the game's own button that makes a build from that player's items. |
| Improvement | Final items line up in the order they were bought (once the buy times are in). Empty slots are drawn like the game's own. |
| Improvement | A lock shows on each extra item slot the team did not unlock (one more slot per enemy Walker killed). On a timeline moment, the locks follow the Walkers killed by then. Not shown in Street Brawl. |
| Adjustment | Healing now includes barriers, as Statlocker and deadlock-api count it. The game's own healing number also subtracts the player's self-damage. |
| Adjustment | Commend and Create Build float on the portrait corners while the card is hovered. |
| Adjustment | Web requests: the board now loads a small page from the mod's GitHub to keep your row choices (stored on your PC), and that page asks deadlock-api.com for purchase times. Everything else is still read from the game. |

## Discord update post

```
**Detailed Postgame v3** is out
- **Match timeline**: hover the soul lead graph and the whole board shows that moment. Souls, kills, deaths, damage, healing, souls by source, items and team totals, with the highlights on that moment's leaders.
- **Pick your stats**: click a row name for souls/min, KDA, damage taken, kill participation, damage per minute or per life, bullet, headshot, ability or melee damage, and more. Right click goes back. Your choices are kept.
- **Items**: buy order, empty slots like the game's, locks on extra slots not unlocked, and hover an item for its buy time.
- **Create Build** next to commend when you hover a player's card.
- Healing now includes barriers, like Statlocker and deadlock-api.

Buy times come from deadlock-api.com (asked once per match on your first hover). Row choices are saved by a small page from the mod's GitHub, kept on your PC.

Download: <https://gamebanana.com/mods/739947>
Support: <https://ko-fi.com/hantuaraya>
```

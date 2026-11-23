# Detailed Postgame v3: changes since v2

v2 = `dist/Detailed_Postgame_v2_26.11.14.7z` (the build on GameBanana before this update).
v3 = `MOD_VERSION = "3"` in `panorama/scripts/detailed_postgame/pg_board.js`.

## GameBanana update

Title: `v3: match timeline, row stats, item buy times`
Version: `3`

Bulk Add (Changelog > Bulk Add): one entry per line, `[Changelog Entry], [Type]`. Each line has exactly one comma, the
separator before the type, so the entries use semicolons instead.

```
Match timeline: hover the soul lead graph and the whole board shows that moment (souls; kills; deaths; damage; healing; souls by source; items; team net worth and kills; game time), Addition
A marker on the graph shows the hovered time and the soul lead; move off the graph to get the final board back, Addition
The best-value highlights move to the leaders at the hovered moment, Addition
Row stats: click a row name to swap it to another stat of its kind and right click to go back; your choices are kept for the next match, Addition
New row stats: souls/min; KDA; damage taken; taken per life; kill participation; damage per minute; damage per life; bullet / headshot / ability / melee damage; objective damage per minute; healing only; barriers, Addition
Hovering a row name shows a bar per stat it can show with the current one lit; a CLICK A ROW NAME TO SWAP hint shows until your first click, Addition
Item buy times: hover an item to see when it was bought (from deadlock-api.com; asked once per match on your first hover), Addition
A note under FINAL ITEMS says when a match is too new for deadlock-api or the site could not be reached, Addition
Create Build button on a player's card hover next to commend (the game's own button that makes a build from that player's items), Addition
Final items line up in the order they were bought once the buy times are in, Improvement
Empty item slots are drawn like the game's own empty slots, Improvement
A lock shows on each extra item slot the team did not unlock (one more per enemy Walker killed); on a timeline moment the locks follow the Walkers killed by then; not shown in Street Brawl, Improvement
Healing now includes barriers as Statlocker and deadlock-api count it (the game's own number also subtracts self-damage), Adjustment
Commend and Create Build float on the portrait corners while the card is hovered, Adjustment
The board now loads a small page from the mod's GitHub to keep your row choices (stored on your PC) and that page asks deadlock-api.com for purchase times; everything else is still read from the game, Adjustment
```

## Discord update post

Same format as the v2 post: a linked `# [Update]` heading, then `Type - entry.` lines with a blank line between.

```
# [Update](https://gamebanana.com/mods/739947)

Addition - Match timeline: hover the soul lead graph and the whole board shows that moment, with the time and the soul lead on the graph. Move off the graph to get the final board back.

Addition - The best-value highlights move to the leaders at the hovered moment.

Addition - Click a row name to swap it to another stat of its kind: souls/min, KDA, damage taken, kill participation, damage per minute or per life, bullet, headshot, ability and melee damage, healing only, barriers. Right click goes back. Your choices are kept.

Addition - Hovering a row name shows a bar per stat it can show, the current one lit.

Addition - Hover an item to see when it was bought (from deadlock-api.com, asked once per match on your first hover).

Addition - Hover a player's card to show the Create Build button next to commend.

Improvement - Final items line up in the order they were bought, and empty slots look like the game's own.

Improvement - A lock shows on each extra item slot the team did not unlock with a Walker kill.

Adjustment - Healing now includes barriers, as Statlocker and deadlock-api count it.

Adjustment - Row choices are saved by a small page from the mod's GitHub (kept on your PC), and buy times come from deadlock-api.com. Everything else is still read from the game.
```

# Detailed Postgame language

The vocabulary of the pak11 post-game stats board and its MATCH REPLAY page: the board, its columns and rows, the stat timeline, the relay and the replay's data and map. Behaviour is in [SPEC.md](SPEC.md).

## Product and roles

**Detailed Postgame**: The pak11 mod, shown as "Detailed Post Scoreboard Menu": a standalone board and MATCH REPLAY on the stock post-game page, for any player.
_Avoid_: DPS (that is only the console tag `[DPS]` and the relay's `DPS1:` prefix), the post-game mod, scoreboard mod

**Observer HUD board**: The Night Shift board that pak10 (Observer HUD) ships; this mod's board is a fork of it with the same `pg_*` file names.
_Avoid_: the other board, pak10 board

**Stock**: Valve's own panel, layout or value.

**Post-game page**: The stock `CitadelPostGameNew` page that opens a finished match. The **page override** is the mod's `post_game/citadel_db_page_post_game_new.xml`.
_Avoid_: end screen, results page

**Carousel / screen**: The post-game page is a carousel of screens (Scoreboard, Graphs and so on) with a nav row (arrows, dots, one nav item per screen). Our screens are `#ScoreboardScreen` (the board is loaded into it) and `#ReplayScreen`.

**Scoreboard screen**: The stock screen the board draws on.
_Avoid_: scoreboard (alone: it means the stock page)

**Page-nav row / footer**: The stock bottom row of the page: `.CarouselNav` (arrows and dots), `#ReplayButton` (the stock REPLAY / REPLAY EXPIRED), `#PlayAgainButton`.

## The board

**The board**: Our panel on the Scoreboard screen (host `NSHost`); everything with an `NS` prefix belongs to it.
_Avoid_: scoreboard (stock), overlay, HUD

**Frame (`NSFrame`)**: The board's fading frame.

**Paper**: The board's one look: torn-paper surfaces (`.NSPaper` and its kin) masked with the stock commend plate.
_Avoid_: torn masks, Clean look (Observer HUD's second look, not in this fork)

**Column**: One player's strip inside a stock scoreboard row, laid out by `pg_column.xml`; twelve of them, six per team.
_Avoid_: card, row (a row is a stat row)

**Plate (`NSPlate`)**: The name plate of a column, showing the player's Steam name.
_Avoid_: name tag, nameplate

**Portrait (`NSPortrait`)**: The hero art in a column, with the MVP / Key Player slip and the card-hover buttons (commend top left, Create Build top right).

**Slip**: The MVP or Key Player paper slip on a portrait.

**Row**: One horizontal stat line across all twelve columns, named by its **row name** in the label column (TOTAL SOULS, KILLS, DEATHS, ASSISTS, PLAYER DAMAGE, OBJECTIVE DAMAGE, HEALING). Seven rows (`STATS`).
_Avoid_: line, stat column

**Row family (`ROW_FAMILY`)**: The stats of one kind that a row can swap between, such as TOTAL SOULS and SOULS / MIN.
_Avoid_: preset, MORE menu (removed)

**Cell**: One value at a row and a column (`.NSCellValue`).

**Star / best-of-12**: The coloured highlight (`NSBest`, `NSBest_<key>`) on the highest value of a row among all 12 players. DEATHS is never starred.
_Avoid_: crown, MVP (MVP is the slip)

**Row hint**: `CLICK A ROW NAME TO SWAP` (`#NSRowHint`), shown over the row names until the player clicks one. **Row pips**: the bars (`#NSRowPips`) on a hovered row name's bottom border, one per stat of its family, the shown one lit.

**Souls by source**: Per player, the five biggest of Troopers, Neutrals, Breakables, Team Bonus, Enemy Kills, Objectives, Urn, Assists, Denies, in percent (`SOURCES`, read from the stock tooltip labels).

**Final items / slots**: The 12 stock item panels of a player, shown in **buy order**. A **flex slot** is a slot opened by killing an enemy Walker, a **blank cell** (`NSSlotCell`) an empty slot's frame and a **lock** (`NSSlotLock`) the mark on a slot the team did not unlock.

**Header**: The top of the board, with the team names, results and match totals and the match id (`#NSMatch`).

**Lead graph**: The soul lead graph (`NSGraph*`) of team net worth difference, with **objective markers**, **peak** tags, the **end tag** (the final lead) and the **souls axis**. The **over layer** (`#NSGraphOver`) holds the parts that hang past the frame.
_Avoid_: soul graph, net worth graph

**Hover chip / cursor**: What the lead graph shows at the mouse: the lead at that time. **Strips (`NSGraphStrips`)**: the hit strips over the graph, one per stock graph column.

**Stat timeline**: The whole board at an earlier moment, shown while hovering the lead graph.
_Avoid_: history, scrubber

**Timeline column**: One of the 40 columns of the stock Graphs screen; the unit of the stat timeline.

**Scan**: The board's one pass over the stock Graphs screen's graphs and tooltips to read the timeline's values.

**Untwin**: Telling apart players that share a colour in a graph tooltip.

**DAMAGE BREAKDOWN**: The second view of the board, listing each player's damage dealt by type.
_Avoid_: damage view, breakdown panel

**Footer toaster**: The hiding of the stock footer controls while the board is shown and their popping back on hover. The **foot zone** (`#NSFootZone`) is our strip along the bottom that takes that hover.
_Avoid_: footer hider, auto-hide

**Credit strip (`#NSCredit`)**: The `DETAILED POSTGAME V<MOD_VERSION> BY HANTURAYA | DONATE` line at the bottom centre; standalone only.

**Healing (board)**: Healing plus barriers, not the stock `{i:player_healing}`.

**Statlocker**: The third-party stats site whose Match Summary views the row stats follow.

## The relay (save page)

**The relay / save page**: The hosted page <https://hantu-raya.github.io/hpv2-store/dps/v1/>, loaded in a hidden `CitadelHTMLPanel`; the mod's only network access and the keeper of the saved rows.
_Avoid_: the server, the store, hosted store page (Observer HUD's card store), backend

**Op**: A request name on the relay: `hello`, `r`, `w`, `it`, `mp`, `ev` or `st`. `hello` also lists capability names such as `pt` and `st2`.

**`it`**: The op for one player's item purchase times.

**`mp`**: The op for the replay's positions, deaths, objectives, items and mid-boss kills.

**`ev`**: The op for the demo jobs: the demo events, then the exact cooldowns and troopers.

**`st`**: The op for the hero statuses job.

**RP1 / RP2 / RP3**: Versions of the decoded `mp` record.

**EV1 to EV5**: Versions of the decoded demo events (`ev`).

**CD1 / CD2**: The replies with the exact cooldowns and charges; CD2 adds the trooper tracks.

**SP1 / SP2**: Versions of the decoded hero status spans (`st`).

**Path**: A hero's positions from the demo, 8 a second, drawn as a smooth curve.

**Trooper tracks**: The troopers' positions over the match, sampled from the game's own minimap entity.

**Hello**: The relay's answer to `hello`: the list of what it can do.

**Item id**: MurmurHash2 (seed 0x31415926) of an item's class name.

**deadlock-api**: The public match-data API (`api.deadlock-api.com`): match metadata (`match_paths`, `death_details`, `objectives`, items) and demo query jobs.

**Metadata**: deadlock-api's match metadata for one match; a match that is too new has none yet.

**Demo**: The match's replay file that Valve still keeps.

## MATCH REPLAY

**MATCH REPLAY**: The page of our own `#ReplayScreen`, the last carousel screen, which replays the whole match on a map.
_Avoid_: replay mod, minimap, the stock REPLAY button (that one watches the match in game)

**Map**: The dl_midtown blockout, drawn from its collision mesh.
_Avoid_: minimap

**Building shader**: The Panorama pixel shader replaced in pak11 to draw the map's layers, one file for DirectX 11 and one for Vulkan.
_Avoid_: custom shader, pak79 shader (pak79 is retired)

**`rp_vol_0..46`**: The 47 textures that hold the map's volume, one layer each.

**Coverage**: The red channel of an `rp_vol_L`: a texel's distance inside or outside its layer's solid.
_Avoid_: alpha, mask, edge channel

**Layer (volume layer)**: One world-height band of the collision mesh, 115 units tall; there are 47.
_Avoid_: floor, level

**Highlight**: The light line on a roof along the foot of the wall standing on it.

**HEIGHT (cut)**: The world height above which the map is not drawn, set in the settings menu or by following a hero.

**Hole**: A see-through cone in the buildings round the followed hero, a dummy or (HOLES, ALL HEROES) every living hero.
_Avoid_: cut (that is HEIGHT)

**Dummy**: A hero button the player puts on the map from the DUMMIES panel, in either team's colour, on a floor; apart from the players' own buttons.
_Avoid_: coach button

**Holes' map (strip)**: The whole view squeezed into the top right corner (`HOLE_MAP`, `HOLE_X`), painted before the city and read back by the building shader; the header's shade hides it.

**Leaf (panel)**: One map-sized panel under `#RPView` with its own 3D transform chain; one per layer.
_Avoid_: tile, texture, layer (a layer is the volume's world-height band)

**View (`#RPView`)**: The perspective panel holding the leaves. **Marks (`#RPMarks`)** or **markers** are the upright panels for heroes, objectives, deaths and map times.
_Avoid_: icons, sprites

**Project (`project()`)**: The function that places a map point on the screen with the leaves' own maths.

**Camera**: The view's focus, height factor, yaw, pitch and zoom (`cam` now, `goal` target). The **pad** and **input** panels (`#RPPad`, `#RPInput`) take drags and the wheel.

**2D / 3D**: The flat north-up view and the tilted view with real building heights.

**Time track (`#RPTrack`, `#RPTicks`)**: The seek bar on the play bar that carries the play bar markers. **Speed**: how fast the replay plays, 1x to 64x.

**Side panels / rosters**: The two columns of players at the sides of the map.

**Skull**: The mark over the face of a hero who has just died.

**Low-health flash**: The stock `LowHealthFlash` behind a hero's face.

**Buildings**: Guardians, Walkers, Base Guardians, Shrines and Patrons.

**The pit**: The mid-boss pit at the middle of the map.

**Rejuvenator**: The mid-boss reward crystals.

**Rift**: The map objective teams capture for souls, shown on the map and as a meter under the clock.

**Bridge buffs**: The two powerup spawners on the bridges.

**Urn**: The carried objective.

**Soul bag**: A hero's dropped souls, in the feed (stolen ones marked).

**The feed**: The kill-feed style list of match events on the replay.
_Avoid_: log, event list

**Demo events**: The data read from the demo by the first `ev` job.

**Trails**: A player's path drawn on the map behind him for a set time.
_Avoid_: paths, tracks (the timeline is the track), ziplines (those are map lines)

**Settings menu**: The menu the burger button on the play bar opens (`#RPMenuBtn`, `#RPMenu`).

**Snow**: The falling flakes and snow piles on MATCH REPLAY.

**Play bar markers**: The marks on the time track for buildings, rejuvenators, urns and, on hover, deaths.

**Drawing (strokes)**: The coach's lines on the map (`#RPDraw`).

**Charge counter**: The charges left on a charge ability's icon (`.RPAbilChg`).

**Stacks**: The game's own count for an ability that grows through the match (Sticky Bomb, Assassinate), over its icon while the mouse is on it (`.RPAbilStk`).

**Colour bar**: The player's colour strip in a side panel; a click toggles his trail. Twelve colours, team-shaded (Amber warm, Sapphire cool), by a player's place in his team (slot order).
_Avoid_: player colour (alone: `#PlayerColor` is the stock graph button's colour)

**Shop tile colours**: The stock courage / fortitude / spirit colours (weapon, armor, tech tiles) used for the items in the side panels.

**Zipline**: A lane cable, drawn over the map at its real height from `art/replay_lanes.json`.

**Chunk**: A piece of a relay reply that fits the page title (at most 3,800 characters for the board).

## Engineering terms

**Write-on-change**: Every style, text and class write is checked against a cache first, so steady state makes no writes.

**Op budget**: The synthetic native calls per second the validator allows the board.

**Synthetic dashboard VM**: The validator's mock Panorama engine, the same as Observer HUD's (copied, not shared). It proves source, not rendering or CSS.

**Tokens**: The `@define oh*` colours in `pg_tokens.css`, same names as Observer HUD's `oh_tokens.css`.

**`[DPS]`**: The console tag of every log line.

**pak11**: This mod's pak (`pak11_dir.vpk`). The lower pak number wins when two paks hold the same file: pak01 (DLF) and pak10 (Observer HUD) beat it on the post-game page.

**Live**: Seen in the running game, recorded in [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md). VM and build evidence never count as live.

# Detailed Postgame spec

This file describes what the current source does (`MOD_VERSION` 5). [MAP.md](../reference/MAP.md) lists status, limits and the changelog; [CATALOG.md](../reference/CATALOG.md) lists the files. Terms are in [CONTEXT.md](CONTEXT.md). Reasons, dates and live evidence per function are in [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md) and, for MATCH REPLAY, [REPLAY-DECISIONS.md](REPLAY-DECISIONS.md).

## Purpose

A standalone post-game stats board on the stock post-game page, for any player: exact stats per player, souls by source, final items, MVP / Key Player slips and the soul lead graph; and a MATCH REPLAY page that replays the whole match on a 3D map. It ships no VData. It overrides three stock files: `post_game/citadel_db_page_post_game_new.xml` and, for the map, the Panorama pixel shader of each renderer, `shaders/vfx/panorama_pc_50_ps.vcs` (DirectX 11) and `shaders/vfx/panorama_vulkan_50_ps.vcs` (Vulkan). Everything the board shows is read from the stock page, except what the [relay](#the-relay) fetches.

## When the board shows

- The board is loaded into `#ScoreboardScreen` by `pg_loader.js`. It is shown while the page is visible and the Scoreboard screen is focused (frame `NSOn`).
- It wakes on `CitadelMatchDetailsUpdated` and `CitadelPostGameSelectScreenIndex`, plus one check a second that reads only `PageVisible` while hidden.
- While the board is built a progress bar names the step (`LOADING MATCH`, `READING GRAPHS n / 40`, `BUILDING BOARD`).
- Closing the page mid-hover restores the final board; closing it while the graphs are read drops the board so the next show reads them again.
- Another post-game board (pak01 DLF or pak10 Observer HUD) wins when installed: the lower pak number owns the page. See [INSTALL.md](../INSTALL.md#pak-numbering).

## Header

Stock team names (no aliases, no match cards), results, team net worth, kills, game time, game mode and the match id. A click on the match id (`#NSMatch`) copies it with the stock `CitadelPostGameCopyMatchID()`; if that throws, the laid-out `#NSCopyEntry` TextEntry is the fallback. Credit strip `DETAILED POSTGAME V5 BY HANTURAYA | DONATE` at the bottom centre (Ko-fi donate link; only the donate part is hittable). Notes: [pg_board.js](SCRIPT-DECISIONS.md#stock-panel-rules).

## Columns and plates

One column per player (six per team) with the hero art, a name plate (Steam name), the MVP / Key Player slips, the stock commend button (top left, only when the viewer played the match) and the stock Create Build button (top right) while the card is hovered. Stock rows are restyled in place; no stock child is reparented. Notes: [Card buttons, items and slots](SCRIPT-DECISIONS.md#card-buttons-items-and-slots).

## Rows and row stats

Seven rows: TOTAL SOULS, KILLS, DEATHS, ASSISTS, PLAYER DAMAGE, OBJECTIVE DAMAGE, HEALING (healing plus barriers). Exact numbers, with a star on the highest of 12 (DEATHS is never starred).

- A click on a row name turns the row through the stats of its kind; right click goes back:

| Row | Family (in click order) |
|---|---|
| TOTAL SOULS | SOULS / MIN |
| KILLS | KDA |
| DEATHS | DAMAGE TAKEN, TAKEN / LIFE |
| ASSISTS | KILL PARTICIPATION |
| PLAYER DAMAGE | DAMAGE / MIN, DAMAGE / LIFE, BULLET, HEADSHOT, ABILITY, MELEE DAMAGE |
| OBJECTIVE DAMAGE | OBJ. DAMAGE / MIN |
| HEALING | HEALING ONLY, BARRIERS |

- No stat is in two kinds. Per life divides by max(deaths, 1). Damage taken comes from the Damage from Players graph. Heal prevented, accuracy, last hits and the like are not readable in the client.
- The choices are saved through the relay (`prefs`), so they are kept across games. A save holding an old preset layout falls back, per row, to the row's scoreboard stat.
- Row hint `CLICK A ROW NAME TO SWAP` until the first click; row pips on hover; a stat the graphs never give reads `-` once no read is pending (`...` while one is); Street Brawl hides row 1 by slot.
- Notes: [Row stats](SCRIPT-DECISIONS.md#row-stats).

## Souls by source

Per player, the five biggest sources with their share in percent, out of Troopers, Neutrals, Breakables, Team Bonus, Enemy Kills, Objectives, Urn, Assists and Denies, read from the stock tooltip.

## Final items

- The stock 12 item slots per player, shown in buy order (stock order until the times are known), blank cells for empty slots, locks on the slots the team did not unlock. 9 slots are open, one more per enemy Walker killed. Slot unlocks are trusted only if nobody ends with more items than their team's slots, no Walker falls in the first minute and the mode is not Street Brawl.
- Buy times come from the relay's op `it`, asked on the first hover of the lead graph or of a player's items, cached per match for the session and retried after a minute on failure. `#NSBuyNote` says when the match is too new or deadlock-api was not reached.
- The item hover uses the stock tooltip; a first read that ran before names were filled is retried up to 5 times, 1 s apart.
- Notes: [Card buttons, items and slots](SCRIPT-DECISIONS.md#card-buttons-items-and-slots).

## Lead graph

The soul lead graph with objective markers, both teams' peak leads and the final lead. A peak is marked only if it is at least 1.5K (and 6 % of the graph's scale) and is not at the last point; a tie (under 50 souls) has no end tag. The plot spans the whole 1600 px background; the end tag hangs outside the right edge at the last point's height. The souls axis (labels in K: `20K`, `2.5K`, `0`) stands left of the paper. Hovering the graph shows a chip with the lead at the cursor and hides the end tag; it comes back with the final numbers. Notes: [Footer toaster and lead graph](SCRIPT-DECISIONS.md#footer-toaster-and-lead-graph).

## Stat timeline

Hovering the graph shows the whole board at that moment: souls, kills, deaths, damage and healing from the 40 stock graph columns, with the stars moved to that column's highest players. Assists have no graph: they stay final and dimmed while hovering, as do KDA, KILL PARTICIPATION, HEALING ONLY and BARRIERS; their row names read `(FINAL)`. Healing over time has no barrier, so its row reads HEALING (NO BARRIER) while hovering. Leaving restores the final board. Notes: [Stat timeline](SCRIPT-DECISIONS.md#stat-timeline). End-to-end check: `verify-timeline-live.js` ([BUILD.md](../BUILD.md#live-checks)).

## Damage breakdown

The DAMAGE BREAKDOWN button, or Ctrl+Shift+F8 (fixed, only on the Scoreboard screen), switches to a view that lists each player's damage dealt by type under PLAYER DAMAGE: gun, headshots, melee, abilities and items with their icons, largest first, at most 12 lines (the smallest folded into OTHER), bars on one scale for all 12 players. The ability and item icons are copies of Observer HUD's generated tables. Look rules: [DESIGN.md](DESIGN.md#damage-breakdown).

## Footer toaster

While the board is shown, the stock footer's arrows and dots and the REPLAY button hide and pop in like a toast when the mouse comes to the bottom of the board (slide up 28 px with an overshoot, fade in; slide down and fade out after a 0.5 s grace). They show for 5 s each time the board comes into view. Off the board the footer is stock again. `#PlayAgainButton` and `#NSCredit` are not touched. Notes: [Footer toaster](SCRIPT-DECISIONS.md#footer-toaster-and-lead-graph).

## The relay

All network goes through one hidden `CitadelHTMLPanel` per script: the hpv2-store page `dps/v1`. It keeps the board's row choices and fetches from deadlock-api. deadlock-api is asked only when a feature needs it (the first hover of the lead graph or of a player's items; opening MATCH REPLAY for a match). Item times are asked once per match per session; the replay's data is kept until another match opens. A failed or missing answer degrades to a message, never to a broken board. Requests, replies and formats: [ARCHITECTURE.md](../ARCHITECTURE.md#the-relay-and-deadlock-api).

## MATCH REPLAY

A carousel screen of our own, `#ReplayScreen`, after Graphs, with its own nav item (replay icon, tooltip "Match Replay"). Data, facts and engine limits: [REPLAY-DECISIONS.md](REPLAY-DECISIONS.md). Look: [DESIGN.md](DESIGN.md#match-replay-look).

### Opening and loading

- The first show of the screen for a match asks for it. The replay waits under one progress bar (positions, then the demo events, then the exact cooldowns and troopers) and starts on its own when all are in; a demo job that failed, or a match without a demo, counts as done.
- BEGIN NOW! appears once the positions are in and starts at once; what is still loading fills in while it plays (the line under the feed says what). PLAY does the same.
- Errors, each with TRY AGAIN: "DEADLOCK-API DOES NOT HAVE THIS MATCH'S POSITIONS YET. TRY AGAIN LATER", "DEADLOCK-API NOT REACHED. TRY AGAIN LATER" and "THE REPLAY PAGE IS OUT OF DATE. TRY AGAIN LATER". Showing the screen again more than 60 s after a failed load also asks again.
- Demo events that could not be read are asked again after 32, 60 and 120 s, then offer RETRY on the line under the feed.

### Map

- Every player moves on the dl_midtown blockout for the whole match, in 3D (tilted, real building heights) or 2D (flat, north up). Heroes stand at their world height (from the demo) on a map with interiors.
- Once the demo events are in, heroes move on their demo path (8 positions a second, on a smooth curve through its keys; a teleport jumps, it does not slide). Before that, and without a demo, they move in straight lines between the metadata's once-a-second positions.
- Hero buttons are filled with their team's colour and show health; a line drops to the ground under a hero high in the air. The urn's carrier (as the demo records it) has a gold ring and the urn at its lower right; a dropped urn lies on the map.
- A hero who dies stays where he fell, with a skull over his face, and fades out over 8 match seconds.
- Also on the map: Guardians, Walkers, Base Guardians, Shrines and Patrons, greyed out once destroyed; the ziplines (over the map at their real height), showing which team holds each stretch; the mid-boss pit with rejuvenator crystals and the time until the boss is back; both bridge buffs with the time to the next one (waiting exactly while the demo has the powerup active; without a demo, a guess from the paths); and the rift, from its 20 s warning, with its capture ring and each team's progress.
- Troopers are circles in their team's colour where the game's minimap has them, moving smoothly between samples (from the second demo job; none without it).
- Building marks are the size of the stock minimap's buttons and keep their size when zooming.
- HEIGHT cuts the map at a world height (ALL, at the right end, sets no cut). While HEIGHT is at ALL, following a hero cuts it 230 units above his feet. The ziplines are never cut.
- See-through holes open the buildings in front of every living hero and every dummy (HOLES: ALL HEROES, the default), or only of the followed hero and the dummies (FOLLOWED). A hole is centred on the button, starts above the hero's head, fades at its rim and is gone with him. 3D only.
- No item card shows over the replay. Cards open on the stats page only.
- The buildings draw on DirectX 11 and Vulkan ([tested hardware](../reference/MAP.md#known-limits)).

### Camera

- In 3D a left or right drag turns and tilts (from overhead down to near the street); in 2D it moves the map. A middle drag or W A S D moves, the wheel zooms at the cursor (on the followed hero while following), Q / E turn 30 degrees.
- 2D and 3D buttons on the play bar switch the view. R or RESET VIEW goes back to the whole map in the current view.
- A click on a player's side row follows him (zooming in if needed); a second click, or moving the map, stops following.
- A new match starts from the whole map.

### Playback

- Plays by itself at 8x once loaded. SPACE or the play button plays and pauses; the speed button steps from 1x to 64x and wraps to 1x. A click or drag on the time track seeks. Leaving the screen pauses.
- Above the map: the clock, both teams' kills and, from the demo events, their net worth at that moment, each team's name on one line. While a rift is up, its capture meter sits under the clock (time to opening, each team's progress, who secured it, or that it faded).
- **Play bar markers** sit on the side of the team each counts for (Amber's above the line, Sapphire's below): a building destroyed as the game's portrait of it in a ring of its owner's colour, a rejuvenator taken as the stock crystal and an urn delivered as the stock urn, each in a ring of the team's colour. Hovering the time track grows the whole bar upward and adds each death as the dead hero's face in his team's ring, further out on the killing team's side; without the hover, deaths are not shown. Rejuvenators and urns come from the demo events.

### Side panels

- Both teams' players with kills / deaths (and assists once the demo events are in), health, dimmed with the respawn seconds over the face while dead, the four abilities and the items owned at that moment, in buy order.
- Abilities look as the game's HUD draws them: light round buttons with the dark art, without the key numbers, dim until learned; the mouse on an ability that stacks shows its stacks at that second, no upgrade pips. From one upgrade the rim has the stock dashed ring, and it is notched with two and three upgrades.
- The stock low-health flash shows below 30 % health.

### Cooldowns

- Abilities and active items show the cooldown sweep and seconds; an item also flashes when used. While a hero casts or channels, the icon is lit with no sweep. Charge abilities show the charges left at the bottom right (red at 0).
- Cooldowns and charges are exact from the demo's cooldown tables. While those load, or are asked again (after 32 s and 60 s), nothing is shown for them, except an ultimate's cooldown once the demo events are in.
- When the demo events are in but exact data is not to be had (the demo lacks it, the relay page has no such job, or the job still fails after being asked again), they are estimated (from the casts, the level, the cooldown and duration items and the cast and channel time) and marked `~`. Without the demo events there are no casts, so no cooldowns show. The line under the feed then says why: `NO COOLDOWN DATA IN THIS DEMO FOR n ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE`, `EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE` or `THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE`. While the job is asked again it says `EXACT COOLDOWNS NOT REACHED · ASKING AGAIN IN 0:32 (1 / 2)`.

### Hero statuses

- Once the cooldowns are in, a third demo job gives every hero's statuses, with the applying ability and its caster where the demo names them. With a current relay page these are stun, silence, sleep, cube (Viscous's Restorative Goo), ability movement (can't use movement abilities: hooks, Lash's ultimate and ground strike), curse, root, hex, chained, Eternal Night, dragged (Luggage Cart), pulled down and fear, plus four **estimated** ones: blind (Sand Blast), crow (Crow Familiar), disarm (Tail Whack) and bleed (Serrated Knives). An older page gives only the first five. Slow is not shown.
- An estimated status starts when the game says so and lasts the ability's base duration (cut at the victim's death). It is marked: a fainter ring and a `~` on the map, a `~` before the seconds and a fainter chip on the side row.
- On the map a hero shows one main status. Order: cube first, then an ultimate's, then a game-changing ability's, then everything else; within a tier the one that disables most (stun, sleep, hex, fear, pulled down, dragged, curse, root, chained, silence, Eternal Night, ability movement, blind, disarm, crow, bleed), then the newest.
- The main status is a second ring in the state's colour (stun red, sleep violet, silence pink, ability movement teal), a glyph at the lower left and the applying ability's icon at the upper right, ringed in the applier's team colour. A cube is a pale blue square frame with the Cube ability's badge and no glyph. The button is drawn over the other heroes.
- A side row shows every active status as a chip under the abilities: the ability's icon (the state's glyph when the ability is unknown), the seconds left and a ring in the applier's team colour (grey when unknown); the main one first and larger; the right-hand team's strip is mirrored. Rows grow 20 px taller only once statuses have arrived.
- A dead hero shows none. Without the job (an older page, no demo, or a failure) nothing is shown and nothing changes.

### Feed

- Top left, the newest five rows, over the left team's panel: kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators (stolen ones marked), soul bags (stolen ones marked) and the urn picked up, dropped and returned (a return shows no souls).
- The full feed comes from the demo events. Without them it lists kills (no assists, ability or souls), buildings and the mid-boss from the metadata. The replay plays meanwhile, and a quiet line under the feed says what is missing (a match whose demo Valve no longer keeps has no demo events).

### Trails

- A click on a player's colour bar draws his path (twelve team-shaded colours) through his marker, at his height; the followed player's path is drawn too. TRAILS - / + sets how long it stays: 5 s to 5 min, or the whole match; 20 s by default.

### Dummies

- DUMMIES (play bar) opens a panel of every released hero and a team switch. A click puts the hero at the middle of the view, a drag anywhere, in the team's colour. The players' own buttons are never touched: the side rows only follow.
- A dummy stands on the floor under the mouse and stays while the replay plays or seeks. Drag it to move; T / G or its arrows step it through the floors; x, or a drop off the map, removes it; CLEAR removes all; another match clears them.

### Drawing

- For coaching: Z turns drawing on or off (the camera stays as it is), X picks the next of six colours, C takes the last stroke away while drawing, CLEAR removes all.
- While drawing, a left or right drag draws, a middle drag turns and tilts (moves in 2D), and W A S D, the wheel and Q / E work as usual.
- Strokes stay on the map where they were drawn when the camera moves or the replay seeks, and are cleared when another match opens.

### Settings

- The burger button at the play bar's right end opens a menu above it with TRAILS, BUILDINGS, HEIGHT, DRAW, SNOW and a key to the play bar's markers; the button or a press on the map closes it.
- **Snow**: falling snow behind the map and over the whole overlay (neither layer takes the mouse) and snow piles on the play bar, the settings menu, the status box and both team columns. SNOW (ON / OFF, on by default) turns it all off. The snow's style sheet ships with the mod; the flake picture is stock.
- The BUILDINGS and SNOW choices are kept for the game session.

### Lifetime

- The map is built on the first show of the screen and dropped when the page closes.
- The loaded match stays until another match opens. Opening another match clears the trails, the drawing and the follow.

## Logging

Every line starts with `[DPS]`. `[DPS] data` lines are the end-to-end artifact: `data timeline` (the board's timeline read) and `data replay {match, dur, iv, chunks, chars, ms, players, deaths, objs}`.

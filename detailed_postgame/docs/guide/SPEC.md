# Detailed Postgame spec

Status: v4 is built and installed as pak11; MATCH REPLAY (with the building shader, v3) is in development on top of it (`MOD_VERSION` is still 4). This file describes what the current source does. [MAP.md](../reference/MAP.md) lists status, limits and the changelog; [CATALOG.md](../reference/CATALOG.md) lists the files. Terms are in [CONTEXT.md](CONTEXT.md). Reasons, dates and live evidence per function are in [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md) (each section below links its notes).

## Purpose

A standalone post-game stats board on the stock post-game page, for any player: exact stats per player, souls by source, final items, MVP / Key Player slips and the soul lead graph; and a MATCH REPLAY page that replays the whole match on a 3D map. It ships no VData. It overrides only `post_game/citadel_db_page_post_game_new.xml`. Everything the board shows is read from the stock page, except what the [relay](#the-relay) fetches.

## When the board shows

- The board is loaded into `#ScoreboardScreen` by `pg_loader.js`. It is shown while the page is visible and the Scoreboard screen is focused (frame `NSOn`).
- It wakes on `CitadelMatchDetailsUpdated` and `CitadelPostGameSelectScreenIndex`, plus one check a second that reads only `PageVisible` while hidden.
- Closing the page mid-hover restores the final board; closing it while the graphs are read drops the board so the next show reads them again.
- Another post-game board (pak01 DLF or pak10 Observer HUD) wins when installed: the lower pak number owns the page. See [INSTALL.md](../INSTALL.md#pak-numbering).

## Header

Stock team names (no aliases, no match cards), results, team net worth, kills, game time, game mode and the match id. A click on the match id (`#NSMatch`) copies it with the stock `CitadelPostGameCopyMatchID()`; if that throws, the laid-out `#NSCopyEntry` TextEntry is the fallback. Credit strip `DETAILED POSTGAME V4 BY HANTURAYA | DONATE` at the bottom centre (Ko-fi donate link; only the donate part is hittable). Notes: [pg_board.js](SCRIPT-DECISIONS.md#stock-panel-rules).

## Columns and plates

One column per player (six per team) with the hero art, a name plate (Steam name), the MVP / Key Player slips, the stock commend button (top left, only when the viewer played the match) and the stock Create Build button (top right) while the card is hovered. Stock rows are restyled in place; no stock child is reparented. Notes: [Card buttons, items and slots](SCRIPT-DECISIONS.md#card-buttons-items-and-slots).

## Rows and row stats

Seven rows: TOTAL SOULS, KILLS, DEATHS, ASSISTS, PLAYER DAMAGE, OBJECTIVE DAMAGE, HEALING (healing plus barriers). Exact numbers, with a star on the best of 12.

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

Per player: Troopers, Neutrals, Breakables, Team Bonus, Enemy Kills, Objectives, Urn, Assists, Denies, read from the stock tooltip.

## Final items

- The stock 12 item slots per player, shown in buy order (stock order until the times are known), blank cells for empty slots, locks on the slots the team did not unlock. 9 slots are open, one more per enemy Walker killed. Slot unlocks are trusted only if nobody ends with more items than their team's slots, no Walker falls in the first minute and the mode is not Street Brawl.
- Buy times come from the relay's op `it`, asked on the first hover of the lead graph or of a player's items, cached per match for the session and retried after a minute on failure. `#NSBuyNote` says when the match is too new or deadlock-api was not reached.
- The item hover uses the stock tooltip; a first read that ran before names were filled is retried up to 5 times, 1 s apart.
- Notes: [Card buttons, items and slots](SCRIPT-DECISIONS.md#card-buttons-items-and-slots).

## Lead graph

The soul lead graph with objective markers, both teams' peak leads and the final lead. The plot spans the whole 1600 px background; the end tag hangs outside the right edge at the last point's height. The souls axis (labels in K: `20K`, `2.5K`, `0`) stands left of the paper. Hovering the graph shows a chip with the lead at the cursor and hides the end tag; it comes back with the final numbers. Notes: [Footer toaster and lead graph](SCRIPT-DECISIONS.md#footer-toaster-and-lead-graph).

## Stat timeline

Hovering the graph shows the whole board at that moment: souls, kills, deaths, damage and healing from the 40 stock graph columns, with the stars moved to that column's highest players. Assists have no graph: they stay final and dimmed while hovering. Healing over time has no barrier, so its row reads HEALING (NO BARRIER) while hovering. Leaving restores the final board. Notes: [Stat timeline](SCRIPT-DECISIONS.md#stat-timeline). End-to-end check: `verify-timeline-live.js` ([BUILD.md](../BUILD.md#live-checks)).

## Damage breakdown

The DAMAGE BREAKDOWN button, or Ctrl+Shift+F8 (fixed, only on the Scoreboard screen), switches to a view that lists each player's damage dealt by type under PLAYER DAMAGE: gun, headshots, melee and each ability with its icon, largest first, bars on one scale for all 12 players. The ability and item icons are copies of Observer HUD's generated tables. Look rules: [DESIGN.md](DESIGN.md#damage-breakdown).

## Footer toaster

While the board is shown, the stock footer's arrows and dots and the REPLAY button hide and pop in like a toast when the mouse comes to the bottom of the board (slide up 28 px with an overshoot, fade in; slide down and fade out after a 0.5 s grace). They show for 5 s when the board first appears. Off the board the footer is stock again. `#PlayAgainButton` and `#NSCredit` are not touched. Notes: [Footer toaster](SCRIPT-DECISIONS.md#footer-toaster-and-lead-graph).

## The relay

All network goes through one hidden `CitadelHTMLPanel`: the hpv2-store page `dps/v1`. Ops: `hello`, `r`, `w`, `it`, `mp`, `ev`, `st` (see [CONTEXT.md](CONTEXT.md#the-relay-save-page)). Replies come back in the page title in chunks. deadlock-api is asked for match metadata only when a feature needs it (first hover of the graph or a player's items; opening MATCH REPLAY for a match), once per match per session. A failed or missing answer degrades to a message, never to a broken board. Architecture: [ARCHITECTURE.md](../ARCHITECTURE.md#the-relay-and-deadlock-api).

## MATCH REPLAY

A new carousel screen `#ReplayScreen` after Graphs, with its own nav item (replay icon, tooltip "Match Replay").

- **Map**: every player moves on the dl_midtown blockout for the whole match, in 3D (tilted, real building heights) or 2D (flat, north up). Heroes stand at their world height (from the demo's player positions) on a map with real interiors. Heroes move on their demo path (8 positions a second, within 8 world units, on a smooth curve through its keys; a teleport jumps, it does not slide) once the demo events are in; before that, and without a demo, on the metadata's once-a-second positions in straight lines. Hero icons in rings filled with their team's colour, with health (the urn's carrier, as the demo records it on his pawn: his ring filled gold and the urn at its lower right, as on the game's minimap); skulls where players died; Guardians, Walkers, Base Guardians, Shrines and Patrons that grey out when destroyed; ziplines (at their real height in SHADER mode); the mid-boss pit with rejuvenator crystals and the time until it is back; both bridge buffs with the time to the next one (waiting exactly while the demo has the powerup active; without a demo, a guess from the paths).
- **Buildings**: the BUILDINGS switch in the settings menu (the burger button at the play bar's right end), SHADER (default, DirectX 11: the collision mesh as 47 layers, with interiors, no outlines, roofs lighter with height, a drop shadow) or LAYERS (for Vulkan: the level images, with the rooms open so the jungle shows); the choice is kept for the game session. HEIGHT, in the same menu, cuts the map at a world height (ALL at the right end cuts nothing); following a hero cuts it 230 units above his feet. SHADER mode only. Building marks are the size of the stock minimap's buttons and keep their size when zooming.
- **Camera**: drag with left or right button to turn and tilt (from overhead down to near the street; in 2D it moves), wheel to zoom at the cursor, middle drag or W A S D to move, Q / E to turn 30 degrees, R to reset.
- **Settings menu**: the burger button at the play bar's right end opens a menu above it with TRAILS, BUILDINGS, HEIGHT, DRAW, SNOW and a key to the play bar's markers; the button or a press on the map closes it.
- **Snow**: falling snow behind the map and over the whole overlay (the stock winter sheet's flakes; neither layer takes the mouse) and snow piles on the play bar, the settings menu, the status line and both team columns. The SNOW row of the settings menu (ON / OFF) turns it all off; the choice is kept for the game session and is on by default. Without the stock sheet (after the winter event) there is no snow and no SNOW row, and nothing else changes.
- **Drawing** (for coaching): Z turns it on or off (the camera stays as it is), X picks the next of six colours, C takes the last stroke away, CLEAR (in the menu) removes all. While drawing, a left or right drag draws, a middle drag turns and tilts (moves in 2D), and W A S D, the wheel and Q / E work as usual. Strokes stay on the map where they were drawn when the camera moves or the replay seeks, and they are cleared when another match opens.
- **Troopers**: every trooper as a circle in its team's colour where the game's minimap has it, a sample every 33 ticks, moving smoothly between samples (from the second demo job; none without it).
- **Playback**: plays by itself at 8x once loaded; SPACE plays or pauses; speed 1x to 64x; the clock and both teams' kills and net worth at that moment (each team's name on one line). A new match starts from the whole map.
- **Play bar markers**, on the side of the team each counts for (Amber's above the line, Sapphire's below): a building destroyed as the game's portrait of it (Guardian and Base Guardian, Walker, Shrine, Patron) in a ring of its owner's colour, a rejuvenator taken as the stock crystal and an urn delivered as the stock urn, each in a ring of the team's colour. Hovering the time track grows the whole bar upward (the track 34 to 84 px) and adds each death as the dead hero's face in his team's ring, further out on the killing team's side; hovering the rest of the bar does not, and without the hover deaths are not shown. Rejuvenators and urns come from the demo events.
- **Side panels**: both teams' players with kills / deaths / assists, health, respawn time (DEAD with the respawn time while dead), the four abilities as the game's HUD draws them (light round buttons with the dark art and the key number 1-4 under each, the rim notched with two and three upgrades, dim until learned, no upgrade pips, the cooldown sweep and seconds: exact from the demo's cooldown tables (the tables the demo has, found from its schema; nothing is shown while they load and a failed job is asked again after 32 s and 60 s), else, only when the match truly has no such data, estimated from the casts, the level, the cooldown and duration items and the cast and channel time, marked `~`; while casting or channelling the icon is lit with no sweep), the charges left on a charge ability (bottom right, red at 0, `~` when estimated), and the items owned at that moment, an active item with its cooldown sweep and seconds and a flash when used. A click follows the player. The stock low-health flash shows below 30 % health.
- **Hero statuses**: once the cooldowns are in, a third job (relay op `st`) gives every hero's STUN, SILENCE, SLEEP, CUBE (Viscous's Restorative Goo) and ABILITY-MOVEMENT spans (can't use movement abilities: hooks, Lash's ultimate and ground strike) with the applying ability and its caster where the demo names them. On the map the hero's button shows ONE main status, chosen by TIER (CUBE 0, an ULTIMATE's span 1, a game-changing ability's 2, everything else and every span with no known ability 3), then by how much the state disables (stun, sleep, hex, fear, pulled down, dragged, curse, root, chained, silence, Eternal Night, ability movement, then the estimated blind, disarm, crow, bleed), then the later start; the strip lists every active status in the same order (see the SP2 bullet below): a second ring round the hero's ring in the state's colour, the hero's button drawn over the others (stun red, sleep violet, silence pink, ability movement teal; the ring's own border keeps meaning follow, carry, low health), a glyph at the ring's lower left (the stock stun icon for a stun), and the applying ability's icon at its upper right ringed in the applier's team colour. A cube is a pale blue square frame with the Cube ability's badge and no glyph, and wins over a stun inside it. On a side row every active status is a chip under the abilities: the ability's icon (the state's glyph when the ability is unknown), the seconds left, a ring in the applier's team colour (grey when unknown); the main one first and larger; the right-hand team's strip is mirrored. A dead hero shows none. Rows are 20 px taller only once spans have arrived; without the op (an older page), without a demo, or when the job fails, nothing is shown and nothing changes (the log says why). Blind, slow, root, disarm and fear are not in the demo and are not shown.
- **Hero statuses, SP2 (relay op `st` version 2, hpv2-store `49ac2a4`)**: the mod asks `v: 2` when the hello lists `st2` (else `v: 1`) and decodes both `SP1` and `SP2`. SP2 adds, as base-36 state ids, 5 CURSE, 6 ROOT, 7 HEX, 8 CHAINED, 9 ETERNAL NIGHT, a DRAGGED (Luggage Cart), b PULLED DOWN, c FEAR, and four ESTIMATED states d BLIND (Sand Blast), e CROW (Crow Familiar), f DISARM (Tail Whack), g BLEED (Serrated Knives) whose start is the game's notify row and whose end is the ability's base duration (cut at the victim's death). An estimated span is marked: a fainter ring and a `~` beside the glyph on the map button, a `~` before the seconds and a fainter chip in the strip. Priority (`stOrder` in `pg_replay.js`): tier first (the cube 0; an ultimate 1; a game-changing non-ultimate 2, the generator's `GAME_CHANGING` list; the rest 3; `RP_TABLES.tiers` holds ids 1 and 2), then disable severity (`ST_SEV`: stun 0, sleep, hex, fear, pulled down, dragged, curse, root, chained, silence, Eternal Night, ability movement, blind, disarm, crow, bleed), then the newer start. So the cube beats an ultimate, an ultimate beats a plain stun (even one that began later), a game-changing sleep or root beats a plain stun or silence, and two spans of one tier fall back to the state that disables more. Glyphs are stock icons of the game's pack (`hud/modifiers/icon_stun|sleep|emp|immobilized|freeze|invisible|tether|toxic|disarm|bleed`, `icons/properties/condition_curse|immobilize|chain|knockdown|shock`, `hud/icons/skull`); a span with a known ability shows the ability's icon in the strip and as the button's badge instead, which is the only picture for hex, Eternal Night, fear and the estimated ones in practice (no stock hex, night or fear icon exists).
- **Trails**: a click on a player's colour bar draws his path (twelve team-shaded colours) through his marker, at his height; TRAILS - / + in the settings menu sets how long it stays (5 s to 5 min, or the whole match; 20 s default).
- **The feed** (top left, the newest five rows, over the left team's panel, which sits lower to make room): kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators (stolen ones marked), soul bags (stolen or recovered), the urn picked up, dropped and returned (the carrier read from his own pawn's state in the demo, never guessed; a return shows no souls, the demo does not give them). It comes from the demo events; the replay plays meanwhile and a quiet line under the feed says what is missing without them (a match whose demo Valve no longer keeps has none).
- **Lifetime**: the map is built on the first show of the screen and dropped when the page closes; the decoded match stays until another match opens.
- **Estimates are the last resort**: a `~` shows only for an ability, charge counter or active item that was cast and has no exact data in the demo, never while the exact cooldowns are still loading or being asked again (those show nothing). When any `~` can show, the line under the feed says why, once: `NO COOLDOWN DATA IN THIS DEMO FOR n ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE`, `EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE` or `THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE`; while the job is asked again, `EXACT COOLDOWNS NOT REACHED · ASKING AGAIN IN 0:32 (1 / 2)`.
- **Start**: the replay waits under one progress bar (positions, then the demo events, then the exact cooldowns and troopers) and starts on its own when all are in; a demo job that fails or a match without a demo counts as done. BEGIN NOW! appears once the positions are in and starts it at once; what is still loading fills in while it plays (the line under the feed says what). PLAY does the same.
- **Errors** (each with TRY AGAIN): "DEADLOCK-API DOES NOT HAVE THIS MATCH'S POSITIONS YET" (x 0), "DEADLOCK-API NOT REACHED" (network, timeout), "THE REPLAY PAGE IS OUT OF DATE" (hello lists no `mp`).
- Data, facts and engine limits: [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#pg_replayjs). Look: [DESIGN.md](DESIGN.md#match-replay-look).

## Logging

Every line starts with `[DPS]`. `[DPS] data` lines are the end-to-end artifact: `data timeline` (the board's timeline read) and `data replay {match, dur, chunks, ms, players, deaths, objs}`.

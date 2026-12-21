# Detailed Postgame language

The vocabulary of the pak11 post-game stats board and its MATCH REPLAY page: the board, its columns and rows, the stat timeline, the relay and the replay's data and map. Behaviour is in [SPEC.md](SPEC.md).

## Product and roles

**Detailed Postgame**: The pak11 mod, shown as "Detailed Post Scoreboard Menu" (the credit strip reads `DETAILED POSTGAME V4 BY HANTURAYA | DONATE`). A standalone board on the stock post-game page, for any player. It ships no VData.
_Avoid_: DPS (that is only the console tag `[DPS]` and the relay's `DPS1:` prefix), the post-game mod, scoreboard mod

**Observer HUD board**: The Night Shift board that pak10 (Observer HUD) ships; the board of this mod is a fork of it (same `pg_*` file names). Kept in sync both ways except for the differences listed in [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#fork-of-observer-huds-board).
_Avoid_: the other board, pak10 board

**Stock**: Valve's own panel, layout or value. Stock panels stay engine-owned: the board finds them by id and restyles them in place; it never reparents a stock scoreboard row child.

**Post-game page**: The stock `CitadelPostGameNew` page that opens a finished match (`citadel_match_details <id>` in VConsole opens it too). The mod overrides it as `post_game/citadel_db_page_post_game_new.xml`, the **page override**. Only one pak can own that page.
_Avoid_: end screen, results page

**Carousel / screen**: The post-game page is a carousel of screens (Scoreboard, Graphs and so on) with a nav row (arrows, dots, one nav item per screen). Our screens are `#ScoreboardScreen` (the board is loaded into it) and `#ReplayScreen`.

**Scoreboard screen**: The stock screen the board draws on. The board is shown only while this screen is focused and the page is visible.
_Avoid_: scoreboard (alone: it means the stock page)

**Page-nav row / footer**: The stock bottom row of the page: `.CarouselNav` (arrows and dots), `#ReplayButton` (the stock REPLAY / REPLAY EXPIRED), `#PlayAgainButton`.

## The board

**The board**: Our panel on the Scoreboard screen, host `NSHost`, loaded by `pg_loader.js` from `pg_board.xml`. Everything with an `NS` prefix belongs to it. Paper is its only look.
_Avoid_: scoreboard (stock), overlay, HUD

**Frame (`NSFrame`)**: The board's fading frame. A panel past its box inside the frame is laid out but never drawn (see [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#mistakes-not-to-repeat)).

**Paper**: The one look. Torn-paper surfaces (`.NSPaper` and its kin) masked with the stock commend plate. See [DESIGN.md](DESIGN.md).
_Avoid_: torn masks, Clean look (Observer HUD's second look, not in this fork)

**Column**: One player's strip, laid out by `pg_column.xml` inside the stock scoreboard row (the stock row children are restyled in place; our own panels are created inside them). 105 px wide, twelve of them, six per team.
_Avoid_: card, row (a row is a stat row)

**Plate (`NSPlate`)**: The name plate of a column (`#NSPlate`, in `pg_column.xml`): the player's Steam name (the stock team names are in the header; this fork has no aliases).
_Avoid_: name tag, nameplate

**Portrait (`NSPortrait`)**: The hero art in a column, with the MVP / Key Player slip and the card-hover buttons (commend top left, Create Build top right).

**Slip**: The MVP or Key Player paper slip on a portrait. Like every paper surface it is masked with the stock commend plate (`commend_bg`).

**Row**: One horizontal stat line across all twelve columns, named by its **row name** in the label column (TOTAL SOULS, KILLS, DEATHS, ASSISTS, PLAYER DAMAGE, OBJECTIVE DAMAGE, HEALING). Seven rows (`STATS`).
_Avoid_: line, stat column

**Row family (`ROW_FAMILY`)**: The stats of one kind that a row can swap to (souls: TOTAL SOULS, SOULS / MIN; kills: KILLS, KDA; ...). No stat is in two families, so no two rows show the same stat. A click on the row name turns the row to the next stat; right click goes back.
_Avoid_: preset, MORE menu (removed 2026-11-23)

**Cell**: One value at a row and a column (`.NSCellValue`).

**Star / best-of-12**: The coloured highlight (`NSBest`, `NSBest_<key>`) on the cell with the highest value of a row among all 12 players. On a hovered timeline column it moves to that column's highest players; assists keep the final ones. HEALING's star is the board's own (healing + barriers).
_Avoid_: crown, MVP (MVP is the slip)

**Row hint**: `CLICK A ROW NAME TO SWAP` (`#NSRowHint`), shown over the row names until the player clicks one. **Row pips**: the bars (`#NSRowPips`) on a hovered row name's bottom border, one per stat of its family, the shown one lit.

**Souls by source**: Per player, the souls split into Troopers, Neutrals, Breakables, Team Bonus, Enemy Kills, Objectives, Urn, Assists, Denies (`SOURCES`, read from the stock tooltip labels).

**Final items / slots**: The 12 stock `CitadelModIcon` panels of a row, empty slots included. 9 slots are open, one more per enemy Walker killed (**flex slots**, `Citadel_FlexSlotUnlockedSlot02-04`). A **blank cell** is an empty slot's frame (`NSSlotCell`); a **lock** (`NSSlotLock`) sits on the slots the team did not unlock. Items show in **buy order** once the relay has the times. `#NSBuyNote` says when it has not.

**Header**: The top of the board: stock team names, results, net worth, kills, game time, mode, and the match id (`#NSMatch`, click copies it).

**Lead graph**: The soul lead graph (`NSGraph*`): team net worth difference over the match, with **objective markers** (stems and marks from the stock lane objectives), both teams' **peak** tags, the **end tag** (`#NSGraphEnd`, the final lead) and the **souls axis** (`#NSGraphAxis`, labels in K). The end tag and axis live in the **over layer** (`#NSGraphOver`) because a panel past the fading frame is never drawn.
_Avoid_: soul graph, net worth graph

**Hover chip / cursor**: What the lead graph shows at the mouse: the lead at that time. **Strips (`NSGraphStrips`)**: the hit strips over the graph, one per stock graph column.

**Stat timeline**: The board at an earlier moment. After the scan, `scanTimeline` reads every stock graph column (40, evenly spaced; no per-minute data exists) and hovering a strip shows the whole board at that column; leaving restores the final board.
_Avoid_: history, scrubber

**Timeline column**: One of the 40 columns of the stock Graphs screen; the unit of the stat timeline.

**Scan**: The board's one pass over the stock Graphs screen's graphs and tooltips (player mode) to read souls, kills, deaths, damage and healing per column. A synthetic hover per column, with the tooltip closed after each.

**Untwin**: Telling apart players that share a colour in a graph tooltip (they are named only by their `#ColorBar` colour) by running totals and Souls by Source growth.

**DAMAGE BREAKDOWN**: The second view of the board (button `#NSViewBtn`, fixed key Ctrl+Shift+F8, only on the Scoreboard screen). Under PLAYER DAMAGE, each player's Damage Dealt by Type: gun, headshots, melee and each ability with its icon, largest first, bars on one scale for all 12 players. (`setView`, `renderDamage`, `onBreakdownKey`.)
_Avoid_: damage view, breakdown panel

**Footer toaster**: The behaviour that hides the stock footer controls while the board is shown and pops them in like a toast on hover (`foot*`: `footOn`, `footOff`, `footStrip`). **Foot zone (`#NSFootZone`)**: our 80 px hit strip along the bottom of the board root that takes the hover, because a hidden stock panel never gets `:hover`.
_Avoid_: footer hider, auto-hide

**Credit strip (`#NSCredit`)**: The `DETAILED POSTGAME V<MOD_VERSION> BY HANTURAYA | DONATE` line at the bottom centre. Only `#NSCreditDonate` is hittable. Standalone only: it is not in Observer HUD.

**Healing (board)**: Healing plus barriers (`healingWithBarriers`), as Statlocker and deadlock-api count it. Not the stock `{i:player_healing}`, which also subtracts self-damage.

**Statlocker**: The third-party stats site whose Match Summary views the row stats follow (user request 2026-11-23).

## The relay (save page)

**The relay / save page**: The hosted page <https://hantu-raya.github.io/hpv2-store/dps/v1/> (repo hpv2-store, `dps/v1/index.html`), loaded in a hidden `CitadelHTMLPanel`. Request in the URL fragment (`DPS1:` prefix), reply in the page title (`HTMLTitle`, cut by the game at 4096 characters; chunks of at most 3,800, the replay's 3,500). It keeps the row choices in `localStorage` (key `hantu.detailed_postgame.v1/prefs`, record `{"v":1,"rows":[7 stat keys],"clicked":true}` at most 512 characters) in Steam's CEF profile, and fetches from deadlock-api. The only network the mod uses.
_Avoid_: the server, the store, hosted store page (Observer HUD's card store), backend

**Op**: A request name on the relay: `hello` (lists the ops and versions), `r` (read the saved rows), `w` (write them; `c` = the record as text), `it` (one player's item purchases, `m` match id, `h` hero id), `mp` (the replay's positions and rows, chunked), `ev` (one deadlock-api demo query job).

**`it`**: Purchase times for one player's items, from deadlock-api match metadata; reply `[[item class name, bought s, sold s (0: kept)], ...]` in purchase order, `x = 0` when the match or hero is missing.

**`mp`**: The replay's per-second player positions, deaths, objectives (v2: item rows and mid-boss kills) in 3,500-character chunks in the title.

**`ev`**: The demo events job: ten queries (`EV_QUERIES`) run as deadlock-api demo jobs, answered as EV1.

**RP1**: The decoded replay record of op `mp` v1: every player's position once a second for the whole match, `death_details`, objectives.
**RP2**: RP1 plus every `items[]` row (`slot.t.id.upgradeId.sold.info`) and the mid-boss kills (op `mp` with `v: 2`).
**RP3**: RP2 with each path cut to its samples on the 1 s grid: the metadata inserts pairs of Ability samples off the grid (op `mp` with `v: 3`).
**EV5**: EV4 plus PT, every hero's **path** (op `ev` with `v: 7`).
**Path**: A hero's positions from the demo's pawn rows, 8 a second, kept as the keys a straight line between keys needs (within 8 units), drawn as a smooth curve through the keys; a cut key is a teleport or a gap (dead). The replay draws heroes on it once it is in, on the metadata's seconds before.
**EV1**: The decoded demo events of op `ev`: kills with assists, soul bags, rejuvenator rows, bosses, urn spawns / drops / pickups / carriers / returns, the bridge buffs' powerups, the cast dictionary and casts, ultimate cooldowns; times in match deciseconds. Contract text: `.tmp/replay_v2/CONTRACT.md`, kept in the page's comments.

**CD1 / CD2**: The replies of op `ev` versions 5 and 6, from a second deadlock-api job the page posts once the events are in. CD1 is the exact cooldown windows read with their ticks (`slot.kind.id.gap.len...`, base 36 deciseconds; kinds 0-3 abilities and the ultimate, 4-7 recharges, 9 active items, 13 item recharges) and the charges left (kinds 20-23). CD2 is `CD2|CD1 records|troopers` (op `tr`).

**Trooper tracks**: CD2's third part. One run of samples per trooper from `CCitadelTrooperMinimap` (the entity the game fills for its own minimap dots), a sample every 33 ticks, positions as minimap bytes (world = (byte + 0.5 - 128) x 84).

**Hello**: The relay's answer to `hello`. The replay refuses a page whose hello lists no `mp` ("THE REPLAY PAGE IS OUT OF DATE").

**Item id**: MurmurHash2 (seed 0x31415926) of an item's class name. `gen-item-names.js` writes the class names into the relay page between its `ITEM-NAMES` markers.

**deadlock-api**: The public match-data API (`api.deadlock-api.com`): match metadata (`match_paths`, `death_details`, `objectives`, items) and demo query jobs.

**Metadata**: deadlock-api's match metadata for one match; a match that is too new has none yet.

**Demo**: The match's replay file that Valve still keeps. Matches without one have no demo events.

## MATCH REPLAY

**MATCH REPLAY**: The page of our own `#ReplayScreen` (navclass `MatchReplay`, the last carousel screen, reached by the nav button with the `rp_nav` replay icon). Loaded from `pg_replay.xml` by `pg_loader.js` (host `RPHost`). Every player moves on a map for the whole match.
_Avoid_: replay mod, minimap, the stock REPLAY button (that one watches the match in game)

**Map**: The dl_midtown blockout. In SHADER mode it is the collision mesh as 47 volume layers (`gen-replay-volume.py`, below) and the ziplines, one bare `Image` each; in LAYERS mode 11 height levels (`gen-replay-map.py`). **Level**: one height band of the LAYERS blockout, with a wall mask and a roof image (`rp_wall_NN`, `rp_roof_NN`).
_Avoid_: minimap

**BUILDINGS / SHADER / LAYERS**: The switch for how the buildings are drawn, in the tools panel (not the control bar). **SHADER** (default): every layer is a bare `Image` of its own `rp_vol_L` drawn by the building shader. **LAYERS**: the level images (`rp_wall_NN` washed by height, `rp_roof_NN`), for Vulkan. The choice is kept for the game session (`GameUI.CustomUIConfig().pgReplayLayers`).
_Avoid_: shader toggle, quality

**Building shader**: The game's Panorama pixel shader file (`panorama_pc_50_ps.vcs`) with the `hue` blend mode's textured variants replaced by `scripts/shader/buildings.hlsl`; shipped in pak11 as `raw/shaders/vfx/panorama_pc_50_ps.vcs`. DirectX 11 only. A bare `Image` with `-s2-mix-blend-mode: hue` (`.RPCityImg`) uses it; its `wash-color` carries the parameters (`hexLinear`, sRGB-encoded so the shader gets linear values): red at (layer + 1) / 47, the other two 0. It marches each screen pixel through the layer's slab (opaque hit, transparent miss; a sample is solid inside the coverage's outline and under the value's height), colours a hit by its true height, lights a roof with the texture's hillshade and adds a highlight on a roof along the foot of the wall above; no drop shadow and no outlines. It is 2,260 B, padded to the 2,272 B of the slots it replaces.
_Avoid_: custom shader, pak79 shader (pak79 is retired)

**`rp_vol_0..46`**: The 47 textures that hold the SHADER map's volume, one layer each, 1608 x 1608: the map square's 1536 texels plus `PAD` 36 empty ones on every side (the layer panels are that much wider than the map, so the shader's march has panel under buildings at the map's edge). Red is the layer's **coverage**, 0.5 + the signed distance to its outline / 4 texels (over 0.5 inside): a distance stays a straight line between texels. Green is its **value** (0.49 nothing at a ramp's foot; 0.5 + 0.4 h solid up to h of the layer's height; climbing to 1.0 where the layer above stands on it), blue the roofs' light (a hillshade from the mesh's face normals, 0.5 on flat ground); alpha is 255. The bytes are sRGB-encoded because Panorama decodes RGB as sRGB. Made by `gen-replay-volume.py`; `VOL` in `pg_replay.js` describes them (`z0` -1066, `dz` 115, 47 layers, 1 per texture, 47 textures, `tex` 1608, `pad` 36). (Build 7 had 24 textures `rp_vol_0..23` with one value for outline and height, v6 seven alpha-bit textures `rp_vol_0..6`, v5 four RGB textures `rp_vol_0..3`; history in SCRIPT-DECISIONS.md.)

**Coverage**: The red channel of an `rp_vol_L`: how far a texel is inside (over 0.5) or outside its layer's outline, as a distance. The shader draws the outline where a bilinear sample passes 0.5 and steps by the distance outside it.
_Avoid_: alpha, mask, edge channel

**Layer (volume layer)**: One world-height band of the collision mesh, `[Z0 + 115 L, Z0 + 115 (L + 1))`, `Z0` = -1066 (the street, about 256, sits mid layer 11). 47 of them, at each texel empty or solid up to a height inside the layer, cleaned (smoothed; pieces and holes under `MIN_TEXELS` 300 texels dropped; steep walls added by `add_walls`; `tidy()`). Drawn as one bare Image each, which is a leaf, but a layer is not a leaf and not a LAYERS-mode level.
_Avoid_: floor, level (that is the LAYERS image)

**Slice** (v5 only, gone in v6): One of the 2 or 6 panels a layer was drawn with, the walls a stack of copies; the per-pixel slab march replaced them, so there is one Image per layer. History: SCRIPT-DECISIONS.md, MATCH REPLAY v5.

**Drop shadow** (v5 only, gone in v6): The v5 shader's shadow from a second Gather offset toward the north-west. v6 has the **NPR rim** instead: on a roof, within `RIM` 1.75 screen px of where it drops off, the `EDGE` colour, faded in with the tilt (none top-down, full from about zoom 4). Since 2026-12-21 the rim is the **highlight**: `EDGE` added on a roof along the foot of the wall standing on it.

**`ZIP_H`**: The ziplines Image's height in SHADER mode, 750 above the street (world 1006), set in the stack before layer 18 (layer 17's top is 1004). It is the zipline height from deadlock-api (medians 1008, 1024, 1248). In LAYERS mode they stay at `LANES_H` 100.

**HEIGHT (cut)**: The slider in the tools panel, and what following a hero does (230 above his feet): the map is cut at that world height (layers above it are not drawn), so the floor shows. ALL, at the right end, cuts nothing. SHADER mode only.

**Panel**: One map-sized panel of the stack, the same thing as a leaf. SHADER mode has 48 (47 layer Images and the ziplines), LAYERS mode 109 (ground, lanes, 96 wall panels, 11 roofs). Each SHADER Image is bare (no children) because Panorama draws a transformed Panel with children into its own render target and stretches it (`.tmp/re/panorama/FINDINGS.md`).

**Indoors / opened rooms**: Rooms inside the buildings whose roofs the map leaves off, so the jungle shows (`gen-replay-map.py --open-indoors`; `art/replay_indoors.png`; drawn in a lighter floor colour, `INDOOR`, on `rp_ground`).
_Avoid_: interiors, holes

**Leaf**: One map-sized panel under `#RPView` with its own full 3D transform chain. 48 of them in SHADER mode (47 layer Images and the ziplines), 109 in LAYERS mode: ground, ziplines, 96 wall copies, 11 roofs. In LAYERS mode walls are many copies of a footprint at rising heights.
_Avoid_: tile, texture, layer (a layer is the volume's world-height band; a leaf is one of its slices)

**View (`#RPView`)**: The perspective panel holding the leaves. **Marks (`#RPMarks`)** / **markers**: heroes, objectives, deaths and map times, upright panels placed by `project()` in a sibling after the view.
_Avoid_: icons, sprites

**Project (`project()`)**: The same maths as the leaves' transform chain, used to place markers.

**Camera**: `cam` (now) and `goal` (target): focus x, y on the map (0..1), height factor `hf` (0 in 2D), yaw, pitch (0 to `PITCH_MAX` 76 degrees) and zoom (`ZOOM_MIN` 0.6 to `ZOOM_MAX` 10). **Pad / input panels (`#RPPad`, `#RPInput`)**: the draggable pad that takes drags and the scroll panel whose offset is read as the wheel (zoom). **Pending / middle drag**: a press that moves for `PENDING_MS` with no `DragStart`.

**2D / 3D**: Flat north-up view or tilted view with real building heights (the tilt is capped at `PITCH_MAX` 76, where a slab's march still reaches the next layer).

**Timeline strip / track (`#RPTrack`, `#RPTicks`)**: The seek bar with every kill and objective as a tick. **Speed**: 1x to 64x; playing starts at 8x.

**Side panels / rosters**: Both teams' players at the sides: kills / deaths / assists, health, respawn time, the four abilities (dim until learned, cooldown: exact for the ultimate, an estimate marked `~` for the others), the items owned at that moment. A click follows the player.

**Skull**: The mark where a player died, shown for 8 match seconds. A dead player's marker hides and his row says DEAD with the respawn time.

**Low-health flash**: The stock `LowHealthFlash` below 30 % health, on a coin behind the face (map icon and side-panel face).

**Buildings**: Guardians, Walkers, Base Guardians (two per lane), Shrines and Patrons, at positions taken from the demo's entities (world = cell * 512 + vec - 32768). They grey out when destroyed.

**The pit**: The mid-boss pit (`CNPC_MidBoss` at world 0, 0). The mid-boss is back 420 s after a kill, 60 s less each time, never under 300.

**Rejuvenator**: The mid-boss reward crystals and the time until the pit's boss is back. Stolen ones are marked in the feed.

**Bridge buffs**: The two `CCitadel_PickupItemSpawner` buffs on the bridges: first at 5:00 and then every 5:00 (misc.vdata). With the demo, a buff waits exactly while its `CCitadel_Pickup_Modifier` is `m_bActive` (relay query 5, rows `b1` / `b0` in the urn part; on 151652821 on at 300, 600, ... s, off when taken, 0.1 s to 72 s later); who took it is not shown (the demo does not say). Without the demo (the metadata has no pickup times) a buff counts as taken when a player's path passes within 260 units of it, a guess. The spawners are `citadel_item_powerup_spawner` map entities at (-3936, 136, 912) and (3936, -128, 912) (`.tmp/re/midtown/FINDINGS.md`); the marker is drawn on the bridge deck (`BRIDGE_Z` [912, 895]).

**Urn**: The carried objective. A delete of `CCitadelItemPickupIdol` is a pickup; the carrier is the pawn whose `m_pModifierProp.m_bvEnabledStateMask` word 4 (1-based) bit 18 is set (relay query 5, `c<slot>` / `e<slot>.<how>`): set on the delete's tick, cleared on a drop (the urn is created again with team 2 / 3), at a `CCitadelIdolReturnTrigger` (a return, within 150 units; relay threshold 300) or, rarely, for no reason the demo gives. Never the nearest hero, and no souls for a return: the team-wide `CurrencyChangedEvent` source 3 bursts are NOT the urn (151652821: returned 654.7 s, first burst 799.5 s).

**Soul bag**: A hero's dropped souls, in the feed (stolen or recovered marked).

**The feed**: The base-game-style kill feed on the replay: kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators, soul bags, the urn. Built from EV1. A quiet line under the feed (`#RPEvStatus`) says what is missing without demo events.
_Avoid_: log, event list

**Demo events**: EV1 data. Automatic (no button): asked right after `mp` on the same loaded page.

**Trails**: A player's path drawn on the map with a lifetime (`#RPTrailLife`, TRAILS - / +: 5 s to 5 min, or the whole match; 20 s default, 0 = all). One turned panel per second with a gradient across its 6 px, plus a dot per second.

**Settings menu**: The menu the burger button at the play bar's right end opens (`#RPMenuBtn`, `#RPMenu`): TRAILS, BUILDINGS, HEIGHT, DRAW and the markers' key.

**Play bar markers**: The marks on the time track (`#RPTicks`, `buildTicks`): buildings destroyed (the game's portraits), rejuvenators taken and urns delivered (the stock icons), and deaths as the dead heroes' faces while the time track is hovered, each on the side of the team it counts for.

**Drawing (strokes)**: The coach's lines on the map (`#RPDraw`): Z on / off, X colour, C undo, CLEAR. A stroke is a list of street points, so it stays put as the camera moves.

**Charge counter**: The charges left on a charge ability's icon (`.RPAbilChg`), exact from CD1 kinds 20-23 or estimated (`~`).
_Avoid_: paths, tracks (the timeline is the track), ziplines (those are map lines)

**Colour bar**: The player's colour strip in a side panel; a click toggles his trail. Twelve colours, team-shaded (Amber warm, Sapphire cool), by a player's place in his team (slot order).
_Avoid_: player colour (alone: `#PlayerColor` is the stock graph button's colour)

**Shop tile colours**: The stock courage / fortitude / spirit colours (weapon, armor, tech tiles) used for the items in the side panels.

**Zipline**: A map line from `art/replay_lanes.json` (polylines in world x, y). Drawn at `ZIP_H` in SHADER mode, `LANES_H` in LAYERS mode.

**Chunk**: A piece of a relay reply that fits the title; the replay needs 32 chunks for a 30-minute match (live 0.4 to 0.9 s).

## Engineering terms

**Write-on-change**: Every style, text and class write is checked against a cache first, so steady state makes no writes.

**Op budget**: Synthetic native calls per second the validator allows (the `board:` budgets); the board wakes on `CitadelMatchDetailsUpdated` and `CitadelPostGameSelectScreenIndex`, with one check a second that reads only `PageVisible` while hidden.

**Synthetic dashboard VM**: The validator's mock Panorama engine, the same as Observer HUD's (copied, not shared). It proves source, not rendering or CSS.

**Tokens**: The `@define oh*` colours in `pg_tokens.css`, same names as Observer HUD's `oh_tokens.css`.

**`[DPS]`**: The console tag of every log line. `[DPS] data ...` lines are the E2E artifact (`data timeline`, `data replay {match, dur, chunks, ms, players, deaths, objs}`).

**pak11**: This mod's pak (`pak11_dir.vpk`). The lower pak number wins when two paks hold the same file: pak01 (DLF) and pak10 (Observer HUD) beat it on the post-game page.

**Live**: Seen in the running game, recorded in [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md). VM and build evidence never count as live.

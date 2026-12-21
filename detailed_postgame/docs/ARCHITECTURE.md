# Architecture

Detailed Postgame is a Panorama mod: XML layouts, CSS-like styles and JavaScript compiled into Deadlock's resource format and loaded from one VPK, `pak11_dir.vpk`. A mod cannot call the game's code. It can replace stock UI files, add its own, and its scripts can read and write panels. Everything here follows from that.

Paths are relative to `detailed_postgame/panorama/` unless they start with another folder. [CATALOG.md](reference/CATALOG.md) lists every file; [SPEC.md](guide/SPEC.md) specifies behaviour; [CONTEXT.md](guide/CONTEXT.md) defines the terms.

```mermaid
flowchart LR
  subgraph pak11
    P[post_game page override] --> LD[pg_loader.js]
    LD --> BX[pg_board.xml + pg_column.xml]
    LD --> RX[pg_replay.xml]
    BX --> BJ[pg_board.js]
    BJ --> IC[pg_damage_icons.js, pg_item_icons.js]
    RX --> RJ[pg_replay.js]
    RJ --> RT[pg_replay_tables.js]
  end
  S[stock post-game page and its graphs] --> P
  BJ <-- "DPS1 fragment / title" --> R[relay: hpv2-store dps/v1]
  RJ <-- "op mp, ev" --> R
  R --> API[deadlock-api.com]
```

## The page override

Panorama loads `panorama/layout/<name>.xml` from the first pak that has it. The mod ships exactly one stock path: `layout/post_game/citadel_db_page_post_game_new.xml`. It is the pinned stock page plus the `pg_loader.vjs_c` include and our own `#ReplayScreen` (after `#GraphsScreen`), minus the Play Again flame `src` (the loader sets it again with `SetMovie`). The validator checks the page against the pin in `observer_hud/stock-pin.json` (SHA-256 of the page with our additions taken out). When that pin moves, port the stock change into the override by hand ([UPDATING.md](guide/UPDATING.md)).

Every other pak path is under `detailed_postgame/` (layouts, scripts, styles, images), so pak10's files are never mixed in. Only one pak can own the page; see [INSTALL.md](INSTALL.md#pak-numbering). Notes: [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#citadel_db_page_post_game_newxml-the-page-override).

## Modules

| Module | Role |
|---|---|
| `scripts/detailed_postgame/pg_loader.js` | Runs in the page context. Loads `pg_board.xml` into `#ScoreboardScreen` (host `NSHost`) and `pg_replay.xml` into `#ReplayScreen` (host `RPHost`), and restores the Play Again flame video. |
| `layout/detailed_postgame/pg_board.xml`, `styles/.../pg_board.css`, `pg_tokens.css` | The board: header, label column, columns host, lead graph (frame, over layer, axis), credit strip, footer zone. |
| `layout/detailed_postgame/pg_column.xml` | One player's column: plate, portrait, cells, souls by source, damage list. Instanced twelve times inside the stock scoreboard rows. |
| `scripts/detailed_postgame/pg_board.js` | The board: scan of the stock page and graphs, rows and row stats, items and slots, lead graph, stat timeline, damage breakdown, footer toaster, relay client. |
| `pg_damage_icons.js`, `pg_item_icons.js` | Generated ability / item English name to icon tables, copied from Observer HUD byte for byte. |
| `layout/detailed_postgame/pg_replay.xml`, `styles/.../pg_replay.css` | The MATCH REPLAY page. |
| `scripts/detailed_postgame/pg_replay.js` | The replay: relay client for `mp` and `ev`, decoder (RP2, EV1), the 3D map as leaves, markers, camera and input, playback, side panels, trails, the feed. |
| `scripts/detailed_postgame/pg_replay_tables.js` | Generated `RP_TABLES`: hero abilities, ability and item records from GameTracking vdata (`gen-replay-tables.py`). |
| `images/detailed_postgame/replay/` | 32 generated map textures (`.png` + `.vtex` pairs): `rp_ground`, `rp_lanes`, `rp_nav`, the level images `rp_roof_01..11` and `rp_wall_01..11` (`gen-replay-map.py`) and the volume layers `rp_vol_0..6` (`gen-replay-volume.py`, alpha only). |
| `raw/shaders/vfx/panorama_pc_50_ps.vcs` | The building shader: the game's Panorama pixel shader with the `hue` blend mode's textured variants replaced (`gen-replay-shader.py`, `scripts/shader/buildings.hlsl`; 12,640 B file; the buildings code is 2,240 B, padded to the 2,272 B of each replaced slot). Copied into the pak by the build as it is. |

## Data flow: the board

1. `CitadelMatchDetailsUpdated` or `CitadelPostGameSelectScreenIndex` wakes the board. While hidden it checks `PageVisible` once a second.
2. The scan reads the stock scoreboard rows (bound values and the healing split), tooltips (souls by source, item names) and, on the Graphs screen, every graph column (the stat timeline). Stock panels are restyled in place; the board's own panels are created inside the rows from `pg_column.xml`.
3. The rows' saved stat choices and the item purchase times come from the relay: `r` and `w` for the rows, `it` for times (first hover of the lead graph or a player's items).
4. The footer toaster and the foot zone use inline styles and panel events on the page's own panels, because the board's stylesheet does not reach them.

## Data flow: MATCH REPLAY

1. The first show of `#ReplayScreen` builds the map under `#RPView` plus the markers layer `#RPMarks`: 48 leaves in SHADER mode (47 layer Images and the ziplines Image), 109 in LAYERS mode. Both BUILDINGS modes use the same 3D stack and camera; only the walls and roofs differ (below). The camera is a free orbit: pitch 0 to `PITCH_MAX` 76 degrees, zoom `ZOOM_MIN` 0.6 to `ZOOM_MAX` 10 (the wheel also works while paused).
2. `hello` on the relay must list `mp`. Op `mp` returns the match metadata in 3,500-character chunks in the title (live 0.4 to 0.9 s for 32 chunks): RP3 (`v: 3`, a page whose `hello` lists `pt`), each path cut to its samples on the 1 s grid, or RP2 (`v: 2`) on an older page.
3. Op `ev` then runs the events job on the same loaded page (no second metadata download). The replay asks for version 7 (version 4 on a page without op `pt`): EV5, from one deadlock-api demo job of 16 queries (deadlock-api's cap). It carries kills, soul bags, rejuvenators, bosses, the urn, casts, the controller's ultimate rows, every player's height once a second, rifts, net worth, the zipline nodes' owners and (EV5's PT) every hero's path from the pawns' rows 8 times a second, cut to the keys a straight line needs. EV4's job reads the same pawn table for the heights, so the paths cost no extra request. The replay plays on the metadata's seconds while it works and moves the heroes onto the paths when they arrive. It takes seconds for a demo deadlock-api has read before, and up to a few minutes otherwise.
4. Once the events are in, op `ev` version 8 (6 on a page without op `pt`, 5 without op `tr`) posts a second job on the same page: the cooldown tables of the players' abilities and items (1 to 2 queries, chosen through `CD_IDS`), plus `CCitadelTrooperMinimap` sampled every 33 ticks. The reply is CD2 (`CD2|records|troopers`; version 5 sends `CD1|records`), decoded by `decodeCd` and `decodeTroopers`. It gives exact cooldown windows read with their ticks (kinds 0-3 abilities and the ultimate, 4-7 recharges, 9 active items, 13 item recharges), charges left (kinds 20-23) and trooper tracks. Without it, cooldowns are estimated from the casts and `pg_replay_tables.js` (shown with `~`).
5. `pg_replay_tables.js` (generated by `scripts/gen-replay-tables.py`) turns ids into hero abilities, cooldowns per level, charges per level, cast timing and item modifiers. Positions of buildings come from the demo-derived table in `pg_replay.js`.
6. Closing the page drops the map (about 70 MB of BGRA textures); the decoded match stays until another match opens. The coach's drawing is cleared when another match opens.

Details and the evidence behind each choice: [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#pg_replayjs).

## How the buildings are drawn

- **SHADER** (default): the map is dl_midtown's collision mesh as 47 world-height layers (115 units each, `Z0` = -1066, so the street at about 256 sits mid layer 11), drawn as a stack of 48 leaves painted bottom to top: one layer per `Image` (`volPanel`), and one ziplines `Image` among them. Every layer is a **bare `Image`** of one of `rp_vol_0..6.vtex` with `-s2-mix-blend-mode: hue` (`.RPCityImg`), which makes Panorama use the building shader in `raw/`; a bare transformed Image is drawn straight to the screen per pixel, whereas a transformed Panel with children is rasterised into its own render target at layout size and then stretched (blurred when zoomed; 3x layout on 239 panels also lost the device). Evidence: `.tmp/re/panorama/FINDINGS.md`. See the data flow below.
- **LAYERS**: the level images (`rp_wall_NN` washed by height, `rp_roof_NN`), no shader. Use it on Vulkan: the shader file is read by DirectX 11 only, and a script cannot tell which renderer runs. The switch rebuilds the map. LAYERS is unchanged by the volume work: the level images, 109 leaves, the ziplines at `LANES_H` 100.
- **Indoors**: rooms are opened in the level data itself (`gen-replay-map.py --open-indoors`), so both modes show them; `rp_ground` draws them in a lighter floor colour.
- **Shipping**: the shader file replaces the stock Panorama pixel shader for every draw while pak11 is installed. Blend mode 0 (every stock panel) is byte-identical to stock; the other variants of modes 1-8 are a plain alpha-over stub (stock CSS uses none of them). Each DXBC blob must keep its stock size (2,272 bytes for each replaced `hue` variant; the v6 buildings code is 2,240 B plus a 12 B pad chunk; a different size breaks every Panorama draw), so the shader is small. Evidence and rules: [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#match-replay-v3) and the repository's `docs/2026-12-19-panorama-custom-shader-research.md`.

## The relay and deadlock-api

The relay is the hpv2-store page `dps/v1` (<https://hantu-raya.github.io/hpv2-store/dps/v1/>, local clone `D:/hpv2-store`), loaded in a hidden `CitadelHTMLPanel`. The board sends a request as `DPS1:` plus JSON in the URL fragment and reads the reply from the page title (the game cuts `HTMLTitle` at 4096 characters, so long replies are chunked). The page keeps the saved rows in `localStorage` (key `hantu.detailed_postgame.v1/prefs`, at most 512 characters) in Steam's CEF profile and is the only part that reaches the network, at `https://api.deadlock-api.com/v1/matches/` (15 s timeout). It also carries the item-name table (`ITEM_NAMES`, written by `gen-item-names.js`). The same page is used by Observer HUD's board (pak10), so a change to it must keep both boards working.

The paths need a relay whose `hello` lists `pt` (mp v3, ev v7 and v8, hpv2-store 2026-12-21); an older page still gives the replay on the metadata's seconds. The mod needs a relay with op `mp` v2 and op `ev` (hpv2-store commit 5738333, 2026-12-20). An older page makes the replay say "THE REPLAY PAGE IS OUT OF DATE". The exact cooldowns need op `cd` (version 5, 88a14db) and the troopers op `tr` (version 6, 98928f2, 2026-12-21). `hello` lists them (`r,w,it,mp,ev,cd,tr`), and the replay asks only for what the page lists. `pg_replay.js` loads the page as `dps/v1/?ev=6`. Bump that number whenever the page's ops change: CEF keeps a GitHub Pages page about 10 minutes, and an older cached page answers a new request badly.

Working on the page: edit the worktree `D:/hpv2-store-rift-koth` (branch `rift-koth`) and push it with `git push origin HEAD:main`. GitHub Pages serves main within a minute. Then `git pull` the validator's clone at `.tmp/hpv2-store` (the build reads it through `DPS_PREFS_PAGE`). A request for an older version must give the same text byte for byte: the relay tests in `.tmp/re/` check that ([BUILD.md](BUILD.md#relay-tests)).

### Data flow: the map's volume (SHADER)

1. `scripts/gen-replay-volume.py` reads the game's `maps/dl_midtown/world_physics.vmdl_c` (exported to `.glb` by Source2Viewer-CLI) and depth-peels the solid collision groups from below in plan view at 2048 px, so floors under roofs, rooms, tunnels and the decks under bridges are kept (one height per point, the first map, lost them, and a hero's elevation means nothing without them). Cleaning, in order: the playable outline clears everything outside it; each layer is smoothed (Gaussian, sigma `SMOOTH` 2 texels, cut at 0.5) and pieces and holes under 300 texels (`MIN_TEXELS`, about 180 x 180 world units) are dropped, which removes railings and posts; `add_walls` draws the steep collision faces (|normal z| < 0.3, at least 120 units tall, long side at least 48 units: 85,774 faces) 3 texels wide into every layer they span; `tidy()` joins diagonal-only texel contacts (4,841 texels), fills one-layer gaps in thin walls (58,992) and raises tops narrower than `LEDGE` 4 texels beside the layer above (within `LEDGE_NEAR` 3) into it, bottom up (608,370). `add_walls` exists because the facades are one-sided, zero-thickness vertical planes that a plan-view depth peel cannot see, although physics holds them (93 % of the render mesh's wall voxels below z 1700 are covered by the solid groups used; the render meshes add only trim and signs above about 1700): `.tmp/re/midtown/FINDINGS.md`. `tidy()` exists because the speckles, light lines and one-texel ledges it removes drew live on walls (replay16/17).
2. It packs the layers one bit each into the **alpha** channel of seven textures `rp_vol_0..6` (2048 x 2048; `PER_TEX` 7, `TEXTURES` 7): alpha bit k of texture t is layer 7t + k, k 0 to 7, and bit 7 repeats the next texture's first layer, so every layer has its own bit and the layer above it in the same texture. RGB is 0. Alpha, because Panorama decodes a texture's RGB as sRGB but not its alpha: the shader reads exact bytes with one `GatherAlpha`, with no decode workaround. It writes the `REPLAY-VOL` block in `pg_replay.js` (`VOL`: `z0`, `dz`, `layers`, `perTex`, `textures`, `tex`, `roof`).
3. `pg_replay.js` builds the layer Images from `VOL` and gives each the wash colour below. `scripts/shader/buildings.hlsl` (compiled into the pak's shader by `gen-replay-shader.py`, whose constants must equal `VOL`) marches each screen pixel through the layer's slab (below) and shades the hit. The validator compares `VOL`, the generators' constants and the shader.

**The wash encoding** (`wash-color`, sRGB-encoded in the script so the shader gets the linear values, `hexLinear`): `#00 gg bb`: red is 0 (unused); green g = the layer's colour, 0 at the street layer and below up to 1 at the top layer; blue b = (bit + 0.5) / 8, the layer's bit in its texture's alpha (layer 10 lives in `rp_vol_1`, bit 3, so b = 0.4375). The vertex shader receives CPU-projected clip x, y, w and interpolates perspective-correct (`.tmp/re/panorama/FINDINGS.md`).

**The per-pixel march** (`buildings.hlsl`). For each screen pixel and layer: tan(incidence) t from |ddy(uv)| / |ddx(uv)|; n = min(t x `SPP`, `NMAX` 48) texels, one sample per texel and the last on the slab's bottom (ceil(n) let 2 x 2 quads overshoot by different amounts: every other pixel covered, live),, `SPP` 10.9524 texels per unit tan; the march steps one texel per sample along -ddy(uv) down the layer's slab; each sample is one `GatherAlpha` at the centre of the 2 x 2 footprint, and it is solid when the bilinear weight of the layer's bit is above 0.5. A **roof** is sample 0 solid with the layer above's bilinear weight under 0.5; any other hit is a **wall**, the layer colour x `W0` 0.45. On roofs within `RIM` 1.75 screen px of the drop, the **NPR rim** (`EDGE`) is drawn: distance = (weight - 0.5) / |slope of the 2 x 2 texels| x px per texel, faded by saturate(t x px-per-texel x `EK` 1.2 - `EK0` 0.5), so none top-down and full from about zoom 4. A hit is opaque and a miss transparent. The layers paint bottom to top, so a higher layer's hit covers a lower one's.

**The look** is in [DESIGN.md](guide/DESIGN.md#buildings-look-shader). The shader has no team-base tint (it did not fit in the 2,260 B a replaced slot leaves next to the march); the earlier look's outlines were replaced by the NPR rim.

**One Image per layer.** The walls are not stacked copies of the footprint any more (v5 drew 6 panels per layer, 239 leaves, to hide the gaps a tilted stack shows): the shader marches the slab per pixel, so walls are solid from any pitch up to `PITCH_MAX` 76 (the march reaches the next layer up to 77 degrees), and a layer is one bare Image. Panorama keeps an Image's texture at the panel's own pixel size: a debug shader read `GetDimensions` back live (2026-12-20) as about 800 px for the 2048 px `rp_vol_t` in a 929 px layout at 1600 x 900, so the bit-packed alpha was averaged along every edge (speckles, white streaks) and the map blurred when zoomed; `texturewidth` / `textureheight` did not change it. Each volume Image (and the ziplines) is therefore laid out k = texture px / (map px x ui scale) times larger, texel for pixel, and `writeLeaves` moves it k times as far and scales it by zoom / k (`texK`); the fetched bits then matched the PNG exactly and isolated-pixel noise at zoom 4 fell from about 35,000 to 300 pixels. v5's panel-per-layer text is history in [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#match-replay-v5).

**Ziplines.** In SHADER mode the ziplines leaf sits at `ZIP_H` 750 above the street (world 1006), placed in the stack after layer 17's top (1004), where the zipline medians from deadlock-api's `zipline_paths` are (1008, 1024, 1248); at the old height of 100 the buildings hid 70 to 88 % of them. In LAYERS mode they stay at `LANES_H`.

**Ziplines.** In SHADER mode the ziplines leaf sits at `ZIP_H` 750 above the street (world 1006), placed in the stack after layer 17's top (1004), where the zipline medians from deadlock-api's `zipline_paths` are (1008, 1024, 1248); at the old height of 100 the buildings hid 70 to 88 % of them. In LAYERS mode they stay at `LANES_H`.

**The tools panel.** BUILDINGS (SHADER / LAYERS) and HEIGHT sit in `.RPMapTools`, a panel at the top right over the right team (404 px wide, `margin-top` 168 px), not in the control bar, so the bar's time track keeps its room. The bar holds play, speed, time, track, 2D, 3D, RESET VIEW and TRAILS.

## Fork of Observer HUD's board

The board is a fork of Observer HUD's Night Shift board (`observer_hud/panorama/**/observer_hud/pg_*`, forked 2026-10-29 from commit 5b0c767) and the two are kept in sync both ways by hand; the sync rules and the removed parts are in [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#fork-of-observer-huds-board). `pg_tokens.css`, the icon copies and the validator's synthetic dashboard VM come from there. The MATCH REPLAY page, the credit strip and the relay's replay ops are pak11 only.

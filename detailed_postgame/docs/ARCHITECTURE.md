# Architecture

Detailed Postgame is a Panorama mod: XML layouts, CSS-like styles and JavaScript compiled into Deadlock's resource format and loaded from one VPK, `pak11_dir.vpk`. A mod cannot call the game's code. It can replace stock UI files, add its own, and its scripts can read and write panels. Everything here follows from that.

Paths are relative to `detailed_postgame/panorama/` unless they start with another folder. [CATALOG.md](reference/CATALOG.md) lists every file, [SPEC.md](guide/SPEC.md) specifies behaviour and [CONTEXT.md](guide/CONTEXT.md) defines the terms.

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
    RJ --> RF[pg_replay_feed.js]
    RJ --> RM[pg_replay_model.js]
  end
  S[stock post-game page and its graphs] --> P
  BJ <-- "DPS1 fragment / title" --> R[relay: hpv2-store dps/v1]
  RF <-- "DPS1 fragment / title" --> R
  R --> API[deadlock-api.com]
```

## The page override

- Panorama loads `panorama/layout/<name>.xml` from the first pak that has it.
- The mod ships exactly one stock path: `layout/post_game/citadel_db_page_post_game_new.xml`.
- That file is the pinned stock page plus the `pg_loader.vjs_c` include and our own `#ReplayScreen` (after `#GraphsScreen`), minus the Play Again flame `src`. The loader sets the flame video again with `SetMovie`.
- The validator checks the page against the pin in `observer_hud/stock-pin.json` (SHA-256 of the page with our additions taken out). When the pin moves, port the stock change by hand ([UPDATING.md](guide/UPDATING.md)).
- Every other pak path is under `detailed_postgame/` (layouts, scripts, styles, images), so pak10's files are never mixed in. The exception is the raw shader files below.
- Only one pak can own the page ([INSTALL.md](INSTALL.md#pak-numbering)).
- Notes: [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#citadel_db_page_post_game_newxml-the-page-override).

## Modules

| Module | Role |
|---|---|
| `scripts/detailed_postgame/pg_loader.js` | Runs in the page context. Loads `pg_board.xml` into `#ScoreboardScreen` (host `NSHost`) and `pg_replay.xml` into `#ReplayScreen` (host `RPHost`). Restores the Play Again flame video. |
| `layout/detailed_postgame/pg_board.xml`, `styles/detailed_postgame/pg_board.css`, `pg_tokens.css` | The board: header, label column, columns host, lead graph (frame, over layer, axis), credit strip, footer zone. `pg_column.xml` and `pg_replay.xml` include `pg_tokens.css` too. |
| `layout/detailed_postgame/pg_column.xml` | One player's column: plate, portrait, cells, souls by source, damage list. Instanced twelve times inside the stock scoreboard rows. |
| `scripts/detailed_postgame/pg_board.js` | The board: scan of the stock page and graphs, rows and row stats, items and slots, lead graph, stat timeline, damage breakdown, footer toaster, relay client. |
| `pg_damage_icons.js`, `pg_item_icons.js` | Generated ability and item English name to icon tables, copied from Observer HUD ([UPDATING.md](guide/UPDATING.md#3-icon-tables)). |
| `layout/detailed_postgame/pg_replay.xml`, `styles/detailed_postgame/pg_replay.css` | The MATCH REPLAY page. |
| `styles/detailed_postgame/pg_snow.css` | A verbatim copy of the game's winter snow sheet, included by the replay page. |
| `scripts/detailed_postgame/pg_replay_feed.js` | The replay's data feed (`RPFeed`): the relay client and the four jobs over it (`mp`, `ev`, `cd`, `st`), with their polling, chunks, failures and retries. |
| `scripts/detailed_postgame/pg_replay_model.js` | The replay's match model (`RPModel`): decoders (RP, EV, CD, SP), what is worked out from them (levels, cooldowns, charges, feed, mid-boss, bridge buffs, urn, buildings, cable owners) and the match at any second. No panels, no clock. |
| `scripts/detailed_postgame/pg_replay.js` | The replay: the 3D map as leaves, lane cables, markers, camera and input, playback, side panels, trails, drawing, the feed. |
| `scripts/detailed_postgame/pg_replay_tables.js` | Generated `RP_TABLES`: hero abilities, ability and item records and status tiers from GameTracking vdata (`gen-replay-tables.py`). |
| `images/detailed_postgame/replay/` | 50 textures (`.png` + `.vtex` pairs): `rp_nav` (`gen-replay-nav.py`), `rp_hole` and `rp_blank` (the soft disc of a hole and a blank, `gen-replay-hole.py`) and `rp_vol_0..46` (`gen-replay-volume.py`). |
| `raw/shaders/vfx/panorama_pc_50_ps.vcs`, `panorama_vulkan_50_ps.vcs` | The building shader for DirectX 11 and Vulkan: the game's two Panorama pixel shader files with the textured variants of the `hue` blend mode replaced (`gen-replay-shader.py`, `scripts/shader/buildings.hlsl`). The build copies them into the pak as they are. |

## Data flow: the board

1. `CitadelMatchDetailsUpdated` or `CitadelPostGameSelectScreenIndex` wakes the board. While hidden it checks `PageVisible` once a second.
2. The scan reads the stock scoreboard rows (bound values and the healing split), the tooltips (souls by source, item names) and, on the Graphs screen, every graph column (the stat timeline).
3. The board restyles stock panels in place and creates its own panels inside the rows from `pg_column.xml`.
4. The relay supplies the saved stat choice of each row (ops `r` and `w`) and the item purchase times (op `it`, on the first hover of the lead graph or a player's items).
5. The footer toaster uses inline styles and panel events on the page's own panels, because the board's stylesheet does not reach them.

## Data flow: MATCH REPLAY

1. The first show of `#ReplayScreen` builds the map under `#RPView` and the markers layer `#RPMarks`.
   - The city has 47 leaves (one Image per layer). The holes' map is made before them.
   - The lane cables are one `UICanvas`, the first child of `#RPMarks`, so they draw on top of the map and under every marker.
   - The camera is a free orbit: pitch 0 to `PITCH_MAX` 76 degrees, zoom `ZOOM_MIN` 0.6 to `ZOOM_MAX` 10. The wheel also works while paused.
2. `hello` on the relay must list `mp`.
3. Op `mp` returns the match metadata as text in 3,500-character chunks in the page title (live 0.4 to 0.9 s for 32 chunks). A page whose `hello` lists `pt` sends RP3 (each path cut to its samples on the 1 s grid). An older page sends RP2.
4. Op `ev` runs the events job on the same loaded page, so there is no second metadata download.
   - The replay asks for version 7 (EV5), or version 4 (EV4) on a page without `pt`.
   - EV5 is one deadlock-api demo job of 16 queries (deadlock-api's cap): kills, soul bags, rejuvenators, bosses, the urn, casts, the controller's ultimate rows, every player's height once a second, rifts, net worth, the zipline nodes' owners and `PT`.
   - `PT` is every hero's path from the pawns' rows 8 times a second, cut to the keys a straight line needs. It reads the same pawn table as the heights of EV4, so the paths cost no extra request.
   - The replay plays on the metadata's seconds while the job works, and moves the heroes onto the paths when they arrive.
   - The job takes seconds for a demo deadlock-api has read before, and up to a few minutes otherwise.
5. The cooldowns job is a second op `ev` request on the same page.
   - It reads the cooldown tables of the players' abilities and items (1 to 2 queries, chosen through `CD_IDS` on the page) and `CCitadelTrooperMinimap` sampled every 33 ticks.
   - The mod asks for version 11 when `hello` lists `sh` (version 10 plus the shields), else 10 (`sk`, version 9 plus the ability stacks), else 9 (`cdd`), else 8 (`pt`), else 6 (`tr`), else 5.
   - Version 9 also discovers the tables the demo has. The discovery runs beside the events job (request field `d: 1`), and a third job reads any table of the players' ids that `CD_IDS` lacks.
   - `decodeCd` and `decodeTroopers` decode the reply. It gives exact cooldown windows read with their ticks (kinds 0 to 3 abilities and the ultimate, 4 to 7 recharges, 9 active items, 13 item recharges), charges left (kinds 20 to 23) and trooper tracks.
   - A failed cooldown job is asked again after 32 s and 60 s. Nothing is estimated while it is pending.
   - Only when the match has no such data, `pg_replay.js` estimates cooldowns from the casts and `pg_replay_tables.js`. Estimates show with `~`, and the line under the feed says so.
6. Op `st` posts the status job on the same page.
   - The page keeps the version 7 job, so a blank page would run the 16 queries again.
   - It reads the pawns' status bits, the notify rows with a status flag and the cube casts, on the events' clock and slots.
   - The mod asks `v: 2` (SP2) when `hello` lists `st2`. An older page answers SP1, which the same decoder reads ([REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#hero-statuses)).
   - `decodeSt` makes per-slot spans with a tier from `RP_TABLES.tiers`. `statusAt` picks a hero's active spans at the replay time, main first (tier, disable severity, newer start).
   - A page without `st`, a failed job or a match without a demo leaves the map and the rows as they are.
7. `pg_replay_tables.js` turns ids into hero abilities, cooldowns per level, charges per level, cast timing and item modifiers. Building positions come from the demo-derived `BUILDINGS` table in `pg_replay_model.js`.
8. Closing the page drops the map. The decoded match stays until another match opens, and the drawing and the dummies are cleared then.
   - Texture memory of the volume is 486 MB if the textures stay uncompressed RGBA (not measured; [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#textures-and-packing-final-build-8)).

Details and evidence for each choice: [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md).

## How the buildings are drawn

- The map is dl_midtown's collision mesh as 47 world-height layers, 115 units each, from `Z0` = -1066, so the street at about 256 sits in the middle of layer 11.
  - The layers are 47 leaves painted bottom to top, one per `Image` (`volPanel`).
  - Every layer is a bare `Image` of its own `rp_vol_L.vtex` with `-s2-mix-blend-mode: hue` (`.RPCityImg`), which makes Panorama use the building shader in `raw/`.
  - The Image must stay bare. A bare transformed Image is drawn straight to the screen per pixel. A transformed Panel with children is rasterised into its own render target at layout size and then stretched: blurred when zoomed, and 3x layout on 239 panels also lost the device. Evidence: `.tmp/re/panorama/FINDINGS.md`.
- **Lane cables**: `ZIPS`, the three zipline paths from the map's entity lump, drawn at their real height (user 2026-12-20: "make the ziplines also have elevation").
  - They draw on top of the map (user: "the lane should also render on top of the 3d map"). Drawn between the layers, stretches behind taller blocks went missing.
  - The HEIGHT cut and FOLLOW never cut them (user: "lanes should not get cut on the height follow").
- **Holes**: `writeHoles` paints a small map of the see-through holes at the top right, under the header's shade, before the city; every layer reads it back in the shader ([REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#see-through-holes)).
- **Controls**: TRAILS, HEIGHT, DRAW, HOLES and SNOW are in the settings menu (`#RPMenu`), opened by the burger button at the right end of the control bar. The bar holds play, speed, time, track, 2D, 3D, RESET VIEW and DUMMIES (`#RPDummies`: every hero of `RP_TABLES.picks`, put on the map in either team's colour by `coachAdd`).
- **Shipping**: pak11 holds one shader file per renderer, `panorama_pc_50_ps.vcs` for DirectX 11 and `panorama_vulkan_50_ps.vcs` for Vulkan, both from `buildings.hlsl`. Each replaces its renderer's stock Panorama pixel shader for every draw while pak11 is installed.
  - Blend mode 0 (every stock panel) is byte-identical to stock.
  - The other variants of modes 1 to 8 are a plain alpha-over stub. Stock CSS uses none of them.
  - Each DXBC blob must keep its stock size, or every Panorama draw breaks: 2,272 bytes for each replaced `hue` variant.
  - The buildings code is 2,272 B. The pad chunk needs 12 B, so the code may be up to 2,260 B or exactly 2,272. The shader must therefore stay small.
  - Each SPIR-V module of the Vulkan file keeps its stock size too ([the Vulkan file](../../docs/2026-12-19-panorama-custom-shader-research.md#the-vulkan-file)). Its guards in `buildings.hlsl` are in [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#vulkan).
  - Evidence and rules: [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#shipping-the-shader) and the repository's `docs/2026-12-19-panorama-custom-shader-research.md`.

### Data flow: the map's volume (shader)

```mermaid
flowchart LR
  W[world_physics.vmdl_c] -- Source2Viewer-CLI --> G[glb in .tmp/dlm/phys]
  G -- gen-replay-volume.py --> T[rp_vol_0..46 + VOL block in pg_replay.js]
  T --> J[pg_replay.js: one Image per layer, wash = layer number]
  H[buildings.hlsl] -- gen-replay-shader.py --> V[raw/shaders/vfx: one file per renderer]
  J --> D[screen: the shader marches each pixel]
  V --> D
```

1. `scripts/gen-replay-volume.py` reads the game's `maps/dl_midtown/world_physics.vmdl_c`, exported to `.glb` by Source2Viewer-CLI.
   - It depth-peels the solid collision groups from below in plan view at 2048 px, so floors under roofs, rooms, tunnels and the decks under bridges are kept. One height per point, the first map, lost them, and a hero's elevation means nothing without them.
   - A top that follows another top with no bottom face between them (a bridge deck lying on a pier) is kept as a slab `THIN` 16 units thick, like any lone up-facing plane. The peel dropped it until 2026-12-21, which left holes in the mid bridge.
   - With every top the peel records its height inside its layer and its face's normal.
   - Cleaning, in order: the playable outline clears every piece outside it, `add_walls` adds the render-mesh facades, `tidy()` removes speckles, light lines and one-texel ledges (they drew live on walls, replay16/17).
   - The facades are needed because they are one-sided, zero-thickness vertical planes that a plan-view depth peel cannot see, although physics holds them. The solid groups used cover 93 % of the render mesh's wall voxels below z 1700, and the render meshes add only trim and signs above about 1700 (`.tmp/re/midtown/FINDINGS.md`).
   - The tops' heights are smoothed (`H_SMOOTH` 1 texel, masked: kerbs and peel noise, not ramps). A top set by the cleaning takes the nearest measured height within `H_FILL` 4 texels, else its layer's full height.
2. It packs one layer a texture into 47 textures `rp_vol_0..46` (`PER_TEX` 1, `TEXTURES` 47), alpha 255.
   - Size: 1608 x 1608. `OUT` 1536 texels cover the map (0.75 of the 2048 the layers are made at), plus `PAD` 36 empty texels on every side.
3. **Red, the coverage**: 0.5 + d / (2 `COV_S`), where d is the signed distance in texels to the layer's outline (+ inside, `COV_S` 2).
   - The outline is the 0.5 contour of the layer's mask blurred by `COV_SIGMA` 1 texel. The distance is taken from the blur (sigma sqrt(2) erfinv(2 g - 1)).
   - A bilinear sample of a distance is exact on a straight edge at any angle. One value for outline and height drew a comb instead of a line.
   - The mask is the layer's solid plus the virtual texels at a ramp's foot.
   - Parts 2 to 3 texels thin (the `add_walls` facades) are grown by a texel and pulled back `THIN_IN` 0.35 (`thicken`), so they survive the smaller texture.
4. **Green, the value**, with no outline in it (every top's value is spread past the outline).
   - `V_VIRTUAL` 0.49 is nothing, at the foot of a low ramp.
   - `V_BASE` 0.5 + `V_SPAN` 0.4 x h is solid up to h of the layer's height.
   - `V_COVER` 1.0 is solid with the layer above standing on it.
   - Where the layer above stands on it, the value climbs as a ramp over the covered part's own distance (`cover_ramp`). A low top's face rises to 0.9 over one texel and ends `RAMP_IN` 0.25 under the wall above. A top at the layer's top passes 0.9 to 0.925 (the shader's highlight band) in the half texel before the wall's foot (`RAMP_OUT` 0.5).
   - The value's bytes are rounded up: a full top rounded down sat 1 world unit under the layer above, a slit at a steep tilt.
5. **Blue, the light**: half the factor a roof's colour is multiplied by (0.5 on flat ground).
   - It is a hillshade from the collision mesh's own face normals under a light fixed in the north-west (`SH_AZ` 315, weights `SH_K` 1.0 and `SH_D` 0.4, range 0.6 to 1.4, a slope under `SH_DEAD` 0.10 is flat).
   - It is median-filtered over 5 texels, copied `SH_SPREAD` 4 texels past each top, and falls to `WALL_TONE` 0.09 from half a texel under the wall above.
   - A roof's raised rim keeps the roof's light: with the outline drawn where it is, every rim was a dark or a light line.
6. Panorama decodes RGB as sRGB and premultiplies it by alpha, so every byte is the sRGB encoding of the value the shader should read.
7. The generator writes the `REPLAY-VOL` block in `pg_replay.js` (`VOL`: `z0`, `dz`, `layers`, `perTex`, `textures`, `tex`, `pad`, `roof`). `--from-textures` reads the layers back from the coverage and the value (approximately: a grown facade comes back a texel wider).
8. `pg_replay.js` builds the layer Images from `VOL` and gives each the wash colour below.
9. `scripts/shader/buildings.hlsl` (compiled into the pak's two shader files by `gen-replay-shader.py`, whose constants must equal `VOL`) marches each screen pixel through the layer's slab and shades the hit. The validator compares `VOL`, the generators' constants and the shader.

Earlier packings (one bit per layer in the alpha of seven textures, three layers a texture, two layers a texture with one value for outline and height) failed: [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#rejected-and-superseded-approaches).

**The wash encoding** (`wash-color`, sRGB-encoded in the script so the shader gets the linear values, `hexLinear`, `volWash`):

- The red channel carries (layer + 1) / 47 and the other two are 0.
- Layer 0 is `#280000`, the street's layer 11 is `#8a0000`, layer 46 is `#ff0000`.
- The shader takes the layer's number from the channels' sum, rounded (the wash is 8 bits of sRGB). A layer has its own texture, so there is no channel to pick.
- The vertex shader receives CPU-projected clip x, y, w and interpolates perspective-correct (`.tmp/re/panorama/FINDINGS.md`).

**The per-pixel march** (`buildings.hlsl`), for each screen pixel and layer:

- tan(incidence) comes from |ddy(uv)| / |ddx(uv)|. n = tan x `SPP` 8.2143 texels across the slab, with no cap (`PITCH_MAX` 76 keeps n under 33 at the centre of the view).
- The march runs along -ddy(uv) from the slab's top to its bottom, the last sample on the bottom. Each sample is one bilinear `SampleLevel` of coverage, value and light.
- At depth d into the slab (0 its top, 1 its bottom) a sample is solid when the coverage is at least 0.5 and the value reaches `VTOP` 0.9 - `VSPAN` 0.4 x d.
- Outside the outline the step is the distance to it x 0.9 (`SD2`, sphere tracing), so the march lands on the outline and takes about half the samples of build 7. Inside, the step is `HS` 0.125 of a texel.
- **Wall**: a hit whose previous sample was outside the outline came in through the side. It gets the height colour x `W0` 0.18.
- **Roof**: otherwise the hit came down onto a surface. It gets the height colour x the light, weighted by saturate(`JB` - `JA` x rise), where rise is the rise of the value from the previous sample to half a texel ahead (1 up to 0.045, 0 from 0.075).
- **Face**: a hit inside an outline whose value climbs (a setback under the layer above, a kerb) gets the walls' tone. So does a solid cut by HEIGHT (over `VCOV` 0.925).
- The walls' tone fades in with the tilt: every hit is at least saturate(1 - `WK` 0.5 x n) a roof. 2D therefore shows no dark slivers of walls away from the screen's centre and no face lines. A cut solid is dark there by its light.
- **Highlight**: on a roof in the band `VTOP` to `VCOV`, `EDGE` is added, x saturate(min(rise x `EJ` 50, screen px per texel x tan x `EK` 0.4)). There is none top-down, and none on a wall's foot seen edge-on (the value does not rise along the ray there).
- A hit is opaque and a miss is discarded. The layers paint bottom to top, so a higher layer's hit covers a lower one's.
- Known limits: an edge is hit or discard (one pixel of aliasing), and corners are rounded by about a texel (14 world units). Details: [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#the-march-and-the-look-final).

**The look** is in [DESIGN.md](guide/DESIGN.md#buildings-look-shader).

- The colour follows the true height through every layer (`SA`, `SB`, `SC` in `gen-replay-shader.py`): the street's colour at the street, darker under it, `ROOF_HI` at the top of the top layer.
- It is multiplied by the teams' tint along the map's north-south axis (`TINTM`, `TINTM0`: sapphire north, amber south). These map the padded texture's v back to the map's.

**One Image per layer.**

- The shader marches the slab per pixel, so walls are solid at any pitch up to `PITCH_MAX` 76. Stacking copies of the footprint to hide the gaps is not needed (it took 239 leaves).
- Panorama keeps an Image's texture at the panel's own pixel size. A debug shader read `GetDimensions` back live (2026-12-20) as about 800 px for the 2048 px `rp_vol_t` in a 929 px layout at 1600 x 900. Bit-packed alpha was therefore averaged along every edge (speckles, white streaks) and the map blurred when zoomed. `texturewidth` and `textureheight` did not change it.
- So each volume Image is laid out k = texture px / (map px x ui scale) times larger, texel for pixel, and `writeLeaves` moves it k times as far and scales it by zoom / k (`texK`). The fetched bits then matched the PNG exactly, and isolated-pixel noise at zoom 4 fell from about 35,000 to 300 pixels.
- The panel is the whole texture, so it is `VOL.pad` texels wider than the map on every side and centred (`volPanel`: side = map px x `tex` / (`tex` - 2 `pad`)).
- The padding is needed because the game draws a layer only over its panel, and the march starts up to tan(76) x 8.21 = 33 texels before what it hits. With the panel exactly the map (2048 px), a tower 18 texels from the south edge lost the lower part of its upper layers at a steep tilt, and the layers under them showed through as light dashes (live 2026-12-21; [REPLAY-DECISIONS.md](guide/REPLAY-DECISIONS.md#rejected-and-superseded-approaches)).

## The relay and deadlock-api

The relay is the hpv2-store page `dps/v1` (<https://hantu-raya.github.io/hpv2-store/dps/v1/>), loaded in a hidden `CitadelHTMLPanel`.

- A request is `DPS1:` plus JSON in the URL fragment. The reply is read from the page title.
- The game cuts `HTMLTitle` at 4096 characters. The replay's long replies are chunked; the board's are not ([reply sizes](#reply-sizes)).
- The page keeps the saved rows in `localStorage` (key `hantu.detailed_postgame.v1/prefs`, at most 512 characters) in Steam's CEF profile.
- The page is the only part that reaches the network: `https://api.deadlock-api.com/v1/matches/` (15 s timeout), its `demo/query` jobs and `demo/schema`.
- It also carries the item-name table (`ITEM_NAMES`, written by `gen-item-names.js`).

| Op | Current version | Returns | Asked by | Payload tag |
|---|---|---|---|---|
| `hello` | protocol 1 | `o: "ready"`, the protocol, the record size limit, the page URL and the list of ops and capabilities | board, replay | none (JSON) |
| `r` | none | the saved row record, or `x: 0` | board | none (JSON record, `v: 1`) |
| `w` | none | `ok` after storing the record sent in `c` | board | none (JSON) |
| `it` | none | one hero's purchases `[item class, bought s, sold s]` (0 = kept), or `x: 0`. A reply too long for a title keeps only the items held to the end | board | none (JSON) |
| `mp` | 3 (2 without `pt`) | the match metadata as replay text, in chunks: positions, deaths, objectives, and from RP2 every purchase and the mid-boss kills | replay | `RP3` (`RP2`) |
| `ev`, events | 7 (4 without `pt`) | demo events, hero heights, rifts, net worth, zipline node owners and, from version 7, hero paths, in chunks | replay | `EV5` (`EV4`) |
| `ev`, cooldowns | 9 (8, 6 or 5 on older pages) | exact cooldown windows, charges and, from version 6, trooper tracks, in chunks | replay | `CD2` (`CD1` for version 5) |
| `st` | 2 (1 without `st2`) | per-hero status spans with the applying ability and caster, in chunks | replay | `SP2` (`SP1`) |

- `hello` lists `r,w,it,mp,ev,cd,tr,pt,st,st2,cdd,sk,sh`. `cd`, `tr`, `pt`, `st2`, `cdd`, `sk` and `sh` are capabilities that select a version, not ops.
- The replay asks only for what the page lists.
- A page without `mp` makes the replay say "THE REPLAY PAGE IS OUT OF DATE".
- The full paths need a page that lists `pt` (hpv2-store, 2026-12-21). An older page still gives the replay on the metadata's seconds.
- Op history on hpv2-store: `mp` v2 and `ev` in commit 5738333, `cd` (version 5) in 88a14db, `tr` (version 6) in 98928f2, `pt` (`mp` v3, `ev` v7) in 7d25259, `st` in 1498b84, `st2` in 49ac2a4, `cdd` (version 9) in 2cba4b0 and f6887a3, `sk` (`ev` v10) in 313c69d, `sh` (`ev` v11) in 56c2599.
- A request for an older version must give the same text byte for byte. The relay tests check that ([BUILD.md](BUILD.md#relay-tests)).

**Page URL.** `pg_replay_feed.js` loads `dps/v1/?ev=13` (`PAGE_URL`). Bump that number whenever the page's ops change: CEF keeps a GitHub Pages page about 10 minutes, and an older cached page answers a new request badly. The board loads the same page without a query string (`PREFS_URL`).

**Observer HUD.** Board builds of Observer HUD that use `dps/v1` (the local `observer_hud/` copy in this repository does) share the page, so keep `r`, `w` and `it` compatible. Current Observer HUD source (repository `deadlock-night-shift-hackathon`) points its board at `observer-hud-store/board/`.

### Reply sizes

| Transport | Size | Rule |
|---|---|---|
| Board (`r`, `w`, `it`) | one title per reply, no chunks | The page's `MAX_TITLE` is 3,800 characters (`DPS1:` plus the JSON). Only `it` is checked against it: a longer reply drops the sold items and is not measured again. The saved record is at most 512 characters (`MAX_RECORD`) |
| Replay (`mp`, `ev`, `st`) | 3,500 characters of text per chunk (`REPLAY_CHUNK` for `mp`, `EV_CHUNK` for `ev` and `st`) | The request names the chunk `k`; the reply gives the count `n`, `k` and the text `d`. `pg_replay.js` asks for `k` = 0 to `n` - 1 and joins them. It waits 25 s for chunk 0 and 8 s for each later one |

### Record layouts

A payload is `|`-separated sections, and a list section holds `,`-separated records of `.`-separated fields. The page's encoders define them; the decoders are in `pg_replay.js`.

**RP2 and RP3** (`replayText`, `decode`), all numbers decimal:
`RP3|duration_s|interval_s|players|deaths|objectives|positions|buys|midboss`

| Section | Record |
|---|---|
| players | `slot.hero.team.account.n` (`n` = position samples) |
| deaths | `victim.t.killer.x.y` (seconds; `killer` -1 if the metadata names none; world units) |
| objectives | `id.team.t` |
| positions | no separators: 5 characters of the URL-safe base64 alphabet per sample, players in order: x (2), y (2, 0 = north edge), health 0 to 63 (0 = dead) |
| buys | `slot.t.id.upgradeId.sold.info` |
| midboss | `t.killed.claimed` (team 0 or 1, 9 = none) |

- A buys record is one `players[].items[]` row of the metadata, abilities and shop items alike, in metadata order: `t` is `game_time_s`, `id` is `item_id`, `upgradeId` is `upgrade_id`, `sold` is `sold_time_s` (0 = kept), `info` is `upgrade_info`. On an ability's rows the number of bits set in `info >> 16` is its level.
- RP3 differs from RP2 only in the positions: each path is cut to its samples on the 1 s grid.

**CD1** (`cdBuild`, `decodeCd`): `CD1|record,record,...`

- A window record is `slot.kind.id.gap.len.gap.len...`. `slot`, `kind` and `id` (the MurmurHash2 id) are decimal. `gap` and `len` are base 36, in match deciseconds. `gap` counts from the previous window's end (the first from 0), `len` is the window's length.
- `kind`: 0 to 2 ability slots 1 to 3, 3 the ultimate, 4 to 7 the recharges of slot `kind` - 4, 9 an active item, 13 an item's recharges.
- A charges record is `slot.kind.id.d0.n0.d1.n1...` with `kind` 20 to 23 (slot `kind` - 20): `d` is the time since the previous change (the first from 0), `n` the charges from then on, both base 36.
- The decoder keys a record by `slot.kind`, and by `slot.kind.id` for kinds 9 and 13.
- CD2 is `CD2|` + CD1's records + `|` + the trooper tracks. The client passes the records to `decodeCd` and the tracks to `decodeTroopers`.

**SP1 and SP2** (`stBuild`, `stBuild2`, `decodeSt`): `SP1|ids|records` or `SP2|ids|records`

- `ids` are the ability ids the records name, base 36.
- A record is `slot.state.start.dur.ab.caster`. Every field is base 36, so slots 10 to 12 are `a` to `c`.
- `start` and `dur` are match deciseconds. SP1's `start` is the time itself. SP2's is the gap from the same slot's previous record's start (the first from 0). `dur` is at least 1.
- `ab` is an index into `ids` and `caster` a slot. Both are empty when no ability was found, and `caster` also when it is unknown.

| State | SP1 and SP2 | State | SP2 only |
|---|---|---|---|
| `0` | stun | `5` to `9` | curse, root, hex, chained, Eternal Night |
| `1` | silence | `a`, `b`, `c` | dragged, pulled down, fear |
| `2` | sleep | `d`, `e` | blind, crow (estimated) |
| `3` | cube | `f`, `g` | disarm, bleed (estimated) |
| `4` | ability movement | | |

For an estimated state (13 to 16) the start is exact and the end is the ability's base duration, cut at the victim's death.

**Working on the page.**

1. Edit the worktree `D:/hpv2-store-rift-koth` (branch `rift-koth`).
2. Run the relay tests ([BUILD.md](BUILD.md#relay-tests)).
3. Push with `git -C D:/hpv2-store-rift-koth push origin HEAD:main`. GitHub Pages serves main within a minute.
4. Update the validator's clone with `git -C D:/Deadlock-mods-collection/.tmp/hpv2-store pull`.

The clone `D:/hpv2-store` is stale. Do not read the page from it.

## Fork of Observer HUD's board

- The board is a fork of Observer HUD's Night Shift board (`observer_hud/panorama/**/observer_hud/pg_*`, forked 2026-10-29 from commit 5b0c767).
- The two are kept in sync both ways by hand. The sync rules and the removed parts are in [SCRIPT-DECISIONS.md](guide/SCRIPT-DECISIONS.md#fork-of-observer-huds-board).
- `pg_tokens.css`, the icon copies and the validator's synthetic dashboard VM come from there.
- The MATCH REPLAY page, the credit strip and the relay's replay ops are pak11 only.

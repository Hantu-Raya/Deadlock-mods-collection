# MATCH REPLAY decisions and behaviour notes

Why `pg_replay.js` and what feeds it (`pg_replay_feed.js`, `pg_replay_model.js`, `pg_replay_tables.js`, `pg_replay.css`, `pg_snow.css`, the generators in `scripts/` and the relay page `dps/v1`) are the way they are. [SPEC.md](SPEC.md#match-replay) says what the screen does, [DESIGN.md](DESIGN.md#match-replay-look) holds the look rules, [ARCHITECTURE.md](../ARCHITECTURE.md#data-flow-match-replay) the data flow, and terms are in [CONTEXT.md](CONTEXT.md). The notes for the other scripts are in SCRIPT-DECISIONS.md.

Each topic gives the current rules and their reasons first, then one "Tried and rejected" table. A bullet starts with the symbol it belongs to where there is one: search for it. "Relay" is the `dps/v1` page in the `hpv2-store` repository. Dates, "user" quotes, `.tmp` evidence paths and pak hashes are those of the day each fact was found.

## Contents

- [Engine facts](#engine-facts)
- [Opening and lifetime](#opening-and-lifetime)
- [Demo jobs, retries and relay op versions](#demo-jobs-retries-and-relay-op-versions)
- [Positions and paths](#positions-and-paths)
- [Map, volume layers and shader](#map-volume-layers-and-shader)
- [HEIGHT cut and zipline cables](#height-cut-and-zipline-cables)
- [Camera and input](#camera-and-input)
- [Playback and play bar](#playback-and-play-bar)
- [Side panels](#side-panels)
- [Exact cooldowns](#exact-cooldowns)
- [Hero statuses](#hero-statuses)
- [Feed](#feed)
- [Objectives, rift, urn and troopers](#objectives-rift-urn-and-troopers)
- [Drawing](#drawing)
- [Settings](#settings)
- [Stock look and snow](#stock-look-and-snow)
- [Mistakes not to repeat](#mistakes-not-to-repeat)

## Engine facts

Live probe 2026-12-20, build 6913, post-game page; `.tmp`-only probe paks, never shipped. Facts found later carry their own date.

### Mouse, wheel and keys

- `onmousedown`, `DragStart`: mouse events carry no button. `onmousedown` / `onmouseup` fire for left, right and middle; `onactivate` and `oncontextmenu` never fired on a draggable pad.
- `SetDraggable(true)`: a left or right drag raises `DragStart` (about 150 ms in); a middle drag never does. So a press that moves for `PENDING_MS` 240 ms with no `DragStart` is a middle drag. How left and right were proved alike: [Drawing](#drawing).
- `$.MousePosition()` returns `{x, y}` in window px. A drag reads it each frame and converts with the view's `GetPositionWithinWindow()` and `actualuiscale_x`.
- `#RPInput`: the wheel raises no event; it only scrolls a scroll panel. `#RPInput` (`overflow: squish scroll`, an 8000 px child) is read as zoom from `scrolloffset_y` (offsets go up on wheel-up; smooth, 80 px a notch). A scroll while the mouse is down is ignored.
- `#RPMid.ScrollParentToMakePanelFit(1, false)` scrolls `#RPInput` back to the middle. The scroll lands a layout later, so the centre is read 0.3 s on and retried while it stays 0.
- `WHEEL_JUMP_PX` 600: a bigger jump of the scroll offset in one frame is a re-layout, never the wheel (opening another match moved it 3,333 px).
- `$.RegisterKeyBind(panel, "key_w", fn)` fires once per press (no repeat, no release) and only while that panel has the key focus, so the input panels get `SetAcceptsFocus(true)` and a press calls `SetFocus()`. No global binds: there is no unbind, and they would take the keys everywhere.

### 3D transforms, images and canvases

- `#RPView`: a panel with a 3D transform renders its children into one layer of its own size and clips them (the map was cut at the box). So every map piece is its own map-sized leaf under `#RPView` (`perspective`), each with the whole chain `translate3d(pan, height) scale3d(zoom) rotateZ(yaw) rotateX(pitch)`.
- `writeLeaves`, `project`: Panorama applies a transform list left to right, the reverse of CSS. `project()` is the same maths (checked live against in-plane markers). A leaf's `translate3d` z is world height and stays 3D, unlike z under a transformed parent.
- `#RPMarks`: markers live in this sibling after the view. Untransformed panels inside the perspective panel drew behind the leaves.
- `PERSP_K` 2.2: perspective distance = `PERSP_K` x map side x zoom, so zooming only magnifies and the near edge never reaches the eye.
- Leaf count: 150 full-map leaves with every transform rewritten each frame ran at 60 fps, and 239 did too (GPU 3 to 10 %). Now the city has 47 leaves.
- `volPanel`: a bare transformed `Image` is drawn straight to the screen per pixel, with CPU-projected clip x, y, w and perspective-correct interpolation. Evidence: `.tmp/re/panorama/FINDINGS.md`.
- `volPanel`: a transformed Panel with children is instead rasterised into its own render target (`panorama_rt_panel`) at layout size and then stretched, which blurred the zoomed map. A 3x layout on 239 such panels gave DXGI_ERROR_DEVICE_REMOVED.
- `texK`: Panorama keeps an Image's texture at the panel's own pixel size. A debug shader read `GetDimensions` back live (2026-12-20) as about 800 px for the 2048 px `rp_vol_t` in a 929 px layout at 1600 x 900; `texturewidth` / `textureheight` did not change it.
- `texK`, `writeLeaves`: so each volume Image is laid out k = texture px / (map px x ui scale) times larger, moved k times as far and scaled by zoom / k. Without it the bit-packed alpha was averaged along every edge (speckles, white streaks) and the zoomed map blurred.
- `texK` evidence: with it, fetched bits matched the PNG exactly and isolated-pixel noise at zoom 4 fell from about 35,000 to 300 pixels.
- `RPZipCanvas`: a UICanvas created inside the 3D `#RPView` box draws nothing (build 6915, live 2026-12-20): at 100 % it laid out 0 x 0; sized in px it laid out 1600 x 900 and was stroked, and still never appeared.
- `RPZipCanvas`: UICanvases between split map boxes did show, but stretches behind taller blocks went missing and the glow was resampled blocky. A view-sized canvas outside the view, under `#RPMarks`, draws on top of the 3D map at screen resolution.
- `CitadelHeroImage`: `heroimagestyle="minimap_icon"` with `SetHeroID` draws the minimap portrait.
- `navtooltip`: a literal value ("Match Replay") shows as written. C++ adds a nav item for any carousel screen with a `navclass`.
- Told where they matter: sRGB texture decoding ([map](#map-volume-layers-and-shader)), sibling draw order against `z-index` ([urn carrier](#side-panels)) and `:hover` not reaching a parent ([play bar](#playback-and-play-bar)).

The live test loop is in [BUILD.md](../BUILD.md#live-checks).

## Opening and lifetime

- `buildMap`, `dropMap`: the map is built on first show and dropped when the page closes, to free its textures: the volume textures are large (486 MB if they stay uncompressed RGBA, not measured).
- `reset`: the decoded match is kept until another match opens ([SPEC](SPEC.md#lifetime)).
- `gateUpdate`, `openGate`: the start gate exists by user request (2026-12-21): "before starting the replay it should have a progress bar to wait for all to be completed first but at some point there will be a button Begin now! to start it without waiting". `SPEED_START` then plays at 8x.
- `R.gate`: held from `load()` until the demo events are settled (done, no demo, failed or waiting to ask again) and, after them, the cooldowns' job (done, none or failed). A settled failure must not hold the screen.
- `#RPStatus`, one bar: positions 0-15 % by chunk (`GATE_POS`), the events' job to 70 % (`GATE_EV` 0.55 more), the cooldowns' job the rest. Within a job: asking 5 %, queued 12 %, reading the demo from 15 % toward 80 %, downloading 85-100 % by chunk.
- `CREEP_MS` (`pg_replay_feed.js`) 15 s: the "reading the demo" step creeps on this time constant (a 0.25 s tick keeps it moving), because deadlock-api's wait estimate is too rough.
- `#RPBegin`, `RPCanBegin`: BEGIN NOW! needs only the positions. The log names what opened the gate: `begin (begin now | play | all loaded)`. While gated the line under the feed stays empty, because the bar says it.
- `loadFailed`: the three errors are in [SPEC](SPEC.md#opening-and-loading). "THE REPLAY PAGE IS OUT OF DATE" means `hello` lists no `mp`; "no positions yet" is the reply x 0.
- `rp_nav`, `RPNavIconImg`: `pg_replay.js` writes the nav icon (`rp_nav`) inline on its own panel inside the stock icon. It never writes the stock icon's background.
- `RPNavIconImg`, why: writing `null` back to the stock background threw "Cannot set a property alias to undefined", so every watch failed and the replay never saw a new match (user: "when I'm on the new match details it does not refresh the match replay"). The match id is now checked first and the icon has its own try.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| `RPNavIcon`: a class on the stock icon, kept only on the MatchReplay carousel item and removed when the carousel reused the panel | The stock background had to be restored; the Graphs button had shown the replay icon, and restoring with `null` threw | "Cannot set a property alias to undefined" |

## Demo jobs, retries and relay op versions

User request 2026-12-20: abilities with levels and cooldowns and the items on the side panels, the low-health flash, accurate buildings, rejuvenator and bridge buff timers, trails with a lifetime and twelve colours with a colour bar, a base-game kill feed. Choices from the user's form: demo events automatic, ult cooldown exact and the rest estimated (superseded: [Exact cooldowns](#exact-cooldowns)), the stock flash below 30 %, trails toggled by the colour bar (20 s default, 0 = all), team-shaded colours, inventory at that moment, push the page when tested.

- `mp`: with `v: 2` it answers RP2 = RP1 + every `items[]` row (`slot.t.id.upgradeId.sold.info`) + the mid-boss kills. RP3 cuts the paths to the 1 s grid ([Positions](#positions-and-paths)).
- `ev`: runs one deadlock-api demo query job: kills with assists, soul bags, rejuvenator rows, bosses, urn, the cast dictionary and casts, ultimate cooldowns and later parts; times in match deciseconds. The first contract (versions 1 and 2) is the text of `.tmp/replay_v2/CONTRACT.md`, kept in the page's comments.
- `ev` after `mp`: it runs on the same loaded page, so there is no second metadata download. The replay plays while it works.
- `RPFeed` (`pg_replay_feed.js`) owns the relay and the jobs `mp`, `ev`, `cd` and `st`. `SPEC` holds what differs between them: the op, the version, the next job and the retry waits. `pg_replay.js` only decodes a text, applies it and reads `feed.jobs`.
- The board keeps its own relay client: `pg_board.js` is a fork of observer_hud's ([SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#fork-of-observer-huds-board)), so sharing one would split the forks.
- `RPModel` (`pg_replay_model.js`): `build(parts)` gives a match that never changes. A new part (or the exact cooldowns given up) makes a new match through `remodel` in `pg_replay.js`, the only place that sets `R.data`. The model keeps `players` and `feed` when the new part does not touch them, and `remodel` rebuilds the rows and the feed only when they are new. Before that, each reply picked its own rebuilds.
- `SPEC[...].v`, versions asked: `mp` `v` 3 with op `pt`, else 2. Events `ev` `v` 7 with `pt`, else 4. Cooldown job `ev` `v` 11 with `sh`, else 10 with `sk`, else 9 with `cdd`, else 8 with `pt`, else 6 with `tr`, else 5. `st` `v` 2 with `st2`, else 1.
- `ev` versions: 1 events (EV1; EV2 adds heights); 3 `RF`, `RP`, `NW`; 4 `ZN`; 5 cooldowns (CD1); 6 CD2 (troopers); 7 paths (EV5 PT); 8 CD2 on the version 7 job; 9 version 8 plus table discovery. A request newer than the page makes gets the newest it makes, not EV1.
- `PAGE_URL`: the URL carries the page version the script needs, now `dps/v1/?ev=13`, because GitHub Pages lets CEF keep the page 10 minutes and a cached older page answered a new request with deadlock-api's 400. Raise it with every page change the script depends on.
- Page URL so far: `?ev=5` before troopers, `?ev=6` troopers, then 7 paths, 8 urn carrier and bridge powerups in query 5, 9 op `st`, 10 `st` version 2, 11 `ev` version 9.
- Query cap: deadlock-api takes at most 16 queries a demo job (17 were a 400, "At most 16 queries per job"). The events' job is at the cap, so later data joins an existing query with `UNION ALL` or goes into another job.
- `UNION ALL`: version 4 posts EV3's spawner and announcement queries as one, with a column `k`, split back on the page (hpv2-store a71c355).
- `SPEC.ev.retry` 32, 60, 120 s: a failure on the way (network, deadlock-api busy or slow, page not answering) is retried; the page holds a failure 30 s. The status line counts down ("DEMO EVENTS NOT REACHED · ASKING AGAIN IN 0:24 (1 / 3)"), then offers RETRY.
- `SPEC.ev.retry`, why: after one "post network" failure a replay stayed without its demo events (user: "you need a refresher"). A page without demo events and "no demo" are final. The cooldown job has its own `SPEC.cd.retry` ([Exact cooldowns](#exact-cooldowns)).

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| No automatic retry of the events' job | One network failure cost the match its demo events | user: "you need a refresher" |
| One more query in the events' job | deadlock-api caps a job at 16 | 17 queries: 400 |

## Positions and paths

User request 2026-12-21: heroes should not teleport from one node to the next; more positions a second, without more deadlock-api calls. Research and measurements: `.tmp/re/positions/FINDINGS.md`; relay test `.tmp/re/positions/test-relay-pt.js`.

- Source: every player's position once a second for the whole match comes from deadlock-api's match metadata (`match_paths`, `death_details`, `objectives`) through the relay's op `mp`. It needs no demo, so the replay can start on it.
- `REPLAY_CHUNK` 3,500: `mp` returns the text in 3,500-character chunks in the page title, keeping each reply under the title limit. A 30-minute match was 32 chunks, live 0.4 to 0.9 s.
- `mpRegular`, RP3: a metadata path is one sample a second plus inserted pairs of `move_type` 1 (Ability) samples, before and after an ability move, off the grid (`n` = `duration_s` + 1 + the inserted ones; matched against the demo in 151652821, 150434964 and 157672819). The page drops them.
- `mpRegular`, how: deaths anchor the count (the first health 0 sample is second `game_time_s` + 1); between anchors the adjacent `move_type` 1 pairs with the shortest steps around them go first. Drawn error against the demo: p50 20-32 units, 0.02-2.4 % over 300.
- `evPt`, EV5 PT (op `ev` version 7): the pawns' alive rows every 8th tick (x, y in 4 units, z in 8), cut to the keys where a straight line from the key before, at the same time along it, would leave the path by more than `PT_EPS` 8 units.
- `evPt` size: 3.9-4.3 keys a live second, 4.7 characters a key, 370-520 KB of text for 31-40 minutes.
- `evPtHeights`: the query replaces EV4's query 10 (mean height per 32 ticks, same table), so the job stays 16 queries and one request. It cost 17 units (18 before) and downloads about 1.5-1.8 MB more zstd. Heights come from the same rows.
- `PT_TELEPORT` 625 units in 1/8 s (5000 u/s), or a gap of more than 2 steps, cuts the path. The board holds the key before when the cut is at most `PATH_HOLD` 0.25 s away (a teleport jumps), else draws nothing between (dead).
- `sampleAt`: the demo's path when the slot has one and t is inside it (a gap inside it is death: the rows are the alive ones), else the metadata's seconds. Health stays the metadata's. Trails take their whole-second points through `sampleAt`.
- `pathAt`, `pathTangent` (user 2026-12-21: "make the movement smoother with interpolation between the keys"): a cubic Hermite through the keys over time. A key's velocity is the Catmull-Rom chord from the key before to the key after (one-sided at a stretch's end), 0 where the two chords point apart.
- `PATH_TAN_MAX` 3: a key's speed is at most this times the slower chord. Against 151652821's 16 Hz rows: p50 1.9, p90 4.9, p99 11.7 units (straight lines 2.2, 5.9, 10.4) and speed within 70 u/s at p90 (104). Straight lines jumped 170 u/s on average at a key.
- `JUMP` 0.19 map sides as `|du| + |dv|` in one metadata second is a teleport, no sliding. Ziplines run up to 2800 units a second (up to 0.185); teleports are 4000 and more.
- `heroZ`: heroes stand at their world height, read from the demo's path; without paths from op `ev` v2's eleventh demo query, every player's z once a second (hpv2-store 26dd987; the log says `heights for N heroes`).

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Take every metadata sample as a second | Heroes fell later and later behind | Pocket 168 s behind at the end of 151652821; 54 % of drawn positions more than 300 units off |
| Uniform 4 samples a second | Worse than the cut keys at the same size | p99 29, max 233 (151652821, 16 Hz rows) |
| Cubic with the demo's velocity at 2 a second | Worse than the cut keys; two more numbers a key | p99 42 |
| Straight lines between keys | Velocity jumped at every key | 170 u/s average jump |
| Plain Catmull-Rom | Overshot at sharp turns | p99 13.7 |
| Per-axis monotone cubics | Bent diagonals | p99 17 |
| `JUMP` 0.11 | Ziplines counted as teleports, so the metadata path jumped on them | 0.185 map sides a second on a zipline |

## Map, volume layers and shader

The map is 47 world-height layers of the collision mesh, one bare `Image` each, drawn by `scripts/shader/buildings.hlsl`. [ARCHITECTURE.md](../ARCHITECTURE.md#data-flow-the-maps-volume-shader) describes the data flow and [DESIGN.md](DESIGN.md#buildings-look-shader) holds the look. Rejected approaches for this whole topic are in [one table](#rejected-and-superseded-approaches).

### Shipping the shader

- pak11: user 2026-12-20: "pak79 is deprecated and it's a POC so it needs to be in pak11", and "realistically only the pg is there no pak79". The shader ships in pak11 with the post-game page.
- pak79 is retired (out of the addons folder) and the in-match 3D minimap tilt went with it. Its built POC stays at `test/minimap3d_tilt/pak79_dir.vpk` (`test/` is untracked).
- `gen-replay-shader.py` makes the two files of `raw/shaders/vfx/` (DirectX 11 and Vulkan) from the stock ones, whose md5s it pins ([UPDATING.md](UPDATING.md#2b-the-stock-panorama-shader)). In both it replaces the `hue` blend mode's textured variants (17, 26, 35) with the buildings code; blend mode 0, every stock panel, stays byte-identical.
- LAYERS (11 height levels as wall and roof images, `gen-replay-map.py`, for Vulkan) and the BUILDINGS switch were removed 2026-12-22 (user: "the shader for layers will be deprecated so no need have holes or pictures or option to pick on buildings"). History: from then until 2026-12-24 the shader was DirectX 11 only and Vulkan had no map.
- Vulkan: user, 2026-12-24: fix the 3D map not working on Vulkan. pak11 ships a second shader file for it, compiled from the same `buildings.hlsl` ([Vulkan](#vulkan)). LAYERS stays removed.
- `volWash`: red = (layer + 1) / layers, sRGB-encoded (8 bits hold the 47 steps apart); green = `hole.up` / 8, the rows the holes' map is moved up.
- `OBJ_PX`, `PIT_PX`, `sizeTo`: building marks use the stock minimap's `.map_button` sizes and the stock shrine button ([DESIGN](DESIGN.md#buildings-look-shader)).

### Vulkan

Both shader files come from one source; `__spirv__` marks the Vulkan build in `buildings.hlsl`. The Vulkan file's container, sizes and slots are in [the shader research note](../../../docs/2026-12-19-panorama-custom-shader-research.md#the-vulkan-file). D3D guarantees two things that Vulkan does not:

- `dx`, `dy`: the derivatives are taken before the first `discard` (OpKill), which leaves later ones undefined.
- `n`: the march's length is capped at 1024 texels, so an infinite value cannot loop forever.

The holes' map is sampled, not loaded, so an out-of-range `Load` (0 only in D3D) no longer matters: the shader compares the row itself, on both renderers. The validator checks the derivatives and the row.

### Volume layers from the collision mesh

- `gen-replay-volume.py`: interiors need layers, not one height per point (user 2026-12-20: "I want to have the players to have the vertical or the elevation of the player so that's why we need the buildings to have interior and detailed").
- Peel: the solid collision groups of `maps/dl_midtown/world_physics.vmdl_c` (`physics_group_foliage`, `physics_window_glass`, `physics_blocklight_blocklos_blocksound_solid_concrete`) are depth-peeled bottom-up in plan view at 2048 px, up to 40 surfaces a column.
- Overlapping hulls: runs of down- and up-facing surfaces do not pair, so a run of down-facing ones enters solid once and a run of up-facing ones leaves once. Counting them nested them and filled a room.
- `THIN` 16 units: a lone up-facing top (no solid open below) is a slab this thick. A top that follows another top is kept the same way, or decks lying on a pier with no bottom face vanish (the mid bridge).
- `DZ` 115, `LAYERS` 47, `Z0` -1066: the street (about 256) sits mid layer 11 (199 to 314). With `Z0` -1100 every kerb fell into the next layer.
- `MIN_TEXELS` 300 (about 180 x 180 world units): outside the playable outline (the stock minimap's alpha) is cleared, layers are smoothed (Gaussian sigma 2 texels, cut at 0.5) so railings, posts and ragged edges go, and smaller pieces and holes are dropped or filled.
- `add_walls`: faces with `|normal z|` < 0.3, at least 120 units tall with a long side of at least 48, are drawn 3 texels wide into every layer they span (85,774 faces). Facades are one-sided zero-thickness vertical planes, invisible to a plan-view depth peel.
- `add_walls` source: physics already holds the facades (the groups used cover 93 % of render-mesh wall voxels at z < 1700); render meshes add only trim and signs above about 1700, so they are not used (`.tmp/re/midtown/FINDINGS.md`).
- `tidy`: 4,841 diagonal-only contacts joined, 58,992 one-layer gaps in thin walls filled, and 608,370 ledge tops raised into the layer above.
- `LEDGE` 4, `LEDGE_NEAR` 3: tops narrower than `LEDGE` texels within `LEDGE_NEAR` of the layer above are raised into it, because 1-2 texel ledges drew light lines across walls (`LEDGE` 3 still did).
- `thicken`: parts 2 to 3 texels thin grow by a texel and the outline is pulled back 0.35 texel. Without it 5 to 10 of 170 to 320 thin pieces a layer vanished and 44 to 114 broke up (layers 12, 14, 20, 30) at 0.75 resolution, where a 3-texel facade is 2.2.
- `thicken` result: none vanish, 8 to 26 lose some texels, solid area + 0.3 to 1.5 %.
- `GROUND`, `groundUnder(u, v, z)`: a 256 x 256 grid (84 world units a cell) of each cell's open layer tops (solid when half its texels are), run-length encoded in the REPLAY-VOL block. It takes the highest top at most one layer over z in the cell or the 8 around, half a layer down.
- `--from-textures`: `py detailed_postgame/scripts/gen-replay-volume.py --from-textures` rebuilds only the JS block (`VOL`, `ZIPS`, `GROUND`) from the `rp_vol_*` textures, in about 5 s with no export or peel.

### Textures and packing (final: build 8)

- `PT`, `rp_vol_0..46`: one layer a texture: red coverage, green value, blue light. Two layers a texture need five channels (two coverages, two values, the light).
- Coverage is a distance to the outline, apart from the height (2026-12-21). A distance is exact between texels on a straight edge (Green 2007), so the 0.5 contour is a line. One shared value left roof edges square-cornered and combed.
- RGB is decoded as sRGB by Panorama even with a linear vtex, and alpha premultiplies RGB. Alpha itself is not decoded. So a packing either tags the texture srgb and compensates, or uses alpha alone; alpha as a fourth channel beside RGB does not work.
- `OUT` 1536, `PAD` / `VOL_PAD` 36: textures are 1608 px, resolution 0.75 of the 2048 peel (`RES`; 1024 drew soft, stepped edges zoomed in: "blurry"). At 0.5 corners were visibly round and the highlight thick.
- Cost: 47 x 1608 x 1608 x 4 B is 486 MB if the textures stay uncompressed RGBA (not measured), against 864 MB at full size. The PNGs are 11.7 MB and 121 Mpx to decode (load time not measured). Compressed formats buy nothing: the pak is small because the PNGs pass through.
- `PITCH_MAX`, `PAD`: the march starts up to tan(tilt) x 11 texels of the 2048 px map before what it hits (44 at 76 degrees), and the game draws a layer only over its panel. So every texture has empty texels past the map and `volPanel` lays the panel out that much larger.
- A higher `PITCH_MAX` needs a wider `PAD`; the validator checks it.

### The march and the look (final)

- `buildings.hlsl`: outside the outline the step is the distance x 0.9 (sphere tracing); inside it is `HS`. A wall is a hit whose previous sample was outside.
- `HS` 0.125, `SPP` 8.2143 (one sample a texel of the 1536). The highlight's band is 0.05 of value wide, and quarter-texel steps jumped over it on some pixel columns (dashed lines).
- A face inside an outline is found by the value's rise from the previous sample to half a texel ahead. Ahead, because the foot of a face is flat behind it. The top of a face ends under the wall above, over `VCOV` 0.925.
- `VTOP` 0.9: the value's bytes are rounded up. A full top rounded down to the byte for 0.896, 1 world unit under the layer above, gave light dashes under a low slab at max tilt.
- `EK` 0.4, `EJ` 50: the highlight is gated by the rise along the ray (`EJ`), or a wall's foot seen edge-on draws a bright line up the screen. It fades with zoom because a line under about a screen pixel a texel breaks into dots.
- `WK` 0.5: the walls' tone fades in with the tilt. Without it 2D had a dark line round every building, the sliver of each wall the perspective shows away from the screen's centre.
- `SH_MEDIAN` 5: the light is median-filtered over 5 texels. A roof's raised rim (one or two texels of slope) was otherwise a dark line away from the light and a light one towards it.
- `SH_K` 1.0, `SH_D` 0.4: hillshade from the collision mesh's own face normals, recorded with every top in the peel, light from the north-west, Lambert's two terms weighted apart, range 0.6 to 1.4. Map evidence: `.tmp/replay_v6/FACTS.md`.
- Hillshade result: a ramp is one tone and flat ground exactly 0.5 (99.0 % of the light's texels). Each top's light is copied, not blurred, 2 texels outward.
- `W0` 0.18, `STREET` (0.24, 0.222, 0.199) sRGB: user 2026-12-21: "the floor is too dark to diff at the wall or the floor ... the glow at the wedge". Street to wall had been 1.00 : 1 to 1.14 : 1 in luminance and the live 3D view's median 0.0067.
- Street and walls, why both changed: no street, roof and `W0` search separated low walls from the street by 2.5 : 1 while keeping the Sapphire ring (#4D7FE0) at 3 : 1 on it. So the street was lifted, walls darkened (from x 0.45) and a light line added at each wall's foot. Sapphire is 3.0 : 1, Amber 4.7 : 1.
- The foot line reuses the roof rim's code (this layer's bit where the layer above's is not). Sources: Saito and Takahashi 1990, Luft, Colditz and Deussen 2006, Boucheny's eye-dome lighting (Kitware), WCAG 2.2 SC 1.4.11 (3 : 1 non-text); deadlock-replaylab's minimap also draws blocks lighter than streets.
- `ROOF_HI` (0.50, 0.47, 0.43) sRGB is the top layer's roof; the rim is about light cream (0.78, 0.75, 0.70) on a mid roof. Grey-brown, not blue (user 2026-12-20: "change the base world to grey brownish dark").
- Colour goes by true height through every layer, with the same slope under the street. A flat street colour below it left only a ramp's outline.
- `TINT_M` (1.0, 0.2, -1.0): team tint, sapphire north to amber south. (0.8, 0.15, -0.8) read faint live.
- NaN guard: the march length is the root of `|ddy|^2 / |ddx|^2 - 1`, which in perspective falls under 1 below the screen's centre when the camera is nearly top-down. The shader takes `abs` first, which gives a short march there.
- NaN guard, evidence: every layer missed and the lower screen was black with a noisy edge (user: "when looking at a certain angle down there doesn't render"; reproduced at tilt 1.6, zoom 2). Fixed in pak11 `a9d6362346a946952fe07c63b9026acd`.
- A solid the HEIGHT cut goes through (value over `VCOV`) is the walls' tone at a tilt and dark by its light top-down, so a cut face does not read as a roof.
- Cost of the current march, samples a pixel before → after the distance channel: 1,095 → 569 at max tilt, 507 → 275 (teeth), 604 → 324 (devcam), 203 → 102 (reset view), 114 → 97 (top-down, zoom 10).
- Known limits: one pixel of aliasing on every edge (hit or discard); corners rounded by about a texel (14 world units); the outline comes from the 2048 mask blurred, not from a finer peel; a few soft spots at a face's foot where the covered part's outline jogs.

### Shader budget

- Slot (DirectX 11): hue slots 17, 26 and 35 are each 2,272 B. Every replaced variant must keep its stock size or every Panorama draw breaks, and a padding entry needs 12 B, so the code is at most 2,260 B or exactly 2,272. Sizes 2,261 to 2,271 do not fit.
- The [Vulkan slots](../../../docs/2026-12-19-panorama-custom-shader-research.md#the-vulkan-file) have room to spare, so the DXBC slot limits what the shared source can hold.
- The current code is 2,272 B, exactly the slot: nothing can be added without removing something. The compressed frame must also fit what the engine reads (`frame_budget`).
- The foot line was paid for by `roof = i < c - 0.5` in place of `i == 0 && above < 0.5` (2,244 B, when the loop still was stepped differently).
- Savings used: the loop's carried values start from registers, not literals (32 B less each); `abs` costs a 4 B operand token, so the `SPP` scale moved into the root and the rim term's sign into its constant.

### Rejected and superseded approaches

**Tried and rejected.** "Emulator" is the numpy copy of the shader (`.tmp/m1/emu.py`); "GPU port" is the GLSL copy (`.tmp/m1/gpu_port.py`, one quad per layer panel; matched native 1600 x 900 grabs at pitch 50 and 76, median error 0, p90 1). Reports: `.tmp/m1/REPORT.md`, `.tmp/m1/b5_report.md`. The distance channel was prototyped in `.tmp/m1/p2.py`; the textures before it are in `.tmp/m1/b7_tex/`.

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| One height per point (first map) | Floors under roofs, rooms, tunnels and bridge decks were gone | user's interiors request, above |
| One ray-marched panel over a 1536 px texture, oblique lean from the tilt (the pak79 POC) | Lost levels 1-2 and tinted everything Amber: textures decode as sRGB. Fix then: store sRGB and tag srgb (round trip within 0.04 of a level, neutral tint 0.503) | `shots/live/20261220-replay3-shader-default.png`, `-2d-left-compare.png`; md5 `5720d552503752b56f47f9262ef11f5b` |
| `rp_city` panels: shader on each LAYERS panel with `-s2-mix-blend-mode: hue`, 109 panels, 2048 px without margin; R = height / 3520, G occlusion, B team tint, sRGB | Replaced by the volume. It was the answer to user 2026-12-20: "mix the layers and the shader together? since the layers is more sharper but I like the npr also I want the indoors so it's more detailed" | made by `gen-replay-map.py` then |
| Edge lines on every wall face | Painted every edge-on face white; a roof line of 2 texels was 0.75 px and broke up (then: 30 % toward white, real height steps only, 3.5 texels) | 39 % of wall edges, measured on the texture |
| First volume build: outlines | Outlined and noisy (user 2026-12-20: "too noisy and blurry", "why the outlines") | `shots/live/20261220-replay7-vol-3d.png` |
| One bit a layer in four sRGB RGB textures (`rp_vol_0..3`), decoded by `pow` and one `Gather` | Needed the sRGB workaround; three channels did not fit one decode | |
| NPR rim: on roofs within `RIM` 1.75 screen px of the drop, saturate(t x px a texel x `EK` 1.2 - `EK0` 0.5); walls = layer colour x `W0` 0.45; wash `#00 gg bb` (g = layer colour, b = (bit + 0.5) / 8) | Replaced by the foot-of-wall highlight and the darker `W0` | user: "the glow at the wedge" |
| Textures `rp_vol_0..23` (24 textures) | Replaced by one layer a texture, `rp_vol_0..46` | |
| Drop shadow from a second `Gather` toward the north-west; STREET (0.105, 0.115, 0.15) to ROOF_HI (0.45, 0.48, 0.55); walls x 0.45 flat; team-base tint dropped | Replaced by the NPR rim, then the hillshade. Shading walls by facing against a screen light speckled | |
| 1024 px textures | Soft, stepped edges zoomed in | "blurry" |
| Stacked footprint copies as walls, 3 per layer at pitch 72 | A feature thinner than spacing x tan(pitch) shows gaps: every wall under 118 units was striped | user screenshot 2026-12-20: "ugly when facing sideways ... blurry" |
| 6 copies per layer (2 for layers 0 to 10), `PITCH_MAX` 66, 239 leaves | Worked (gaps only under 44 units, 4 texels; 60 FPS) but the per-pixel march made copies unnecessary | verified live at max tilt from two sides |
| Per-pixel gap fill between two slices | 2,892 B against a 2,272 B slot | |
| Per-pixel march in one-texel steps (`SPP` 10.9524, NMAX 48), bits in the alpha of seven textures `rp_vol_0..6` (`PER_TEX` 7), `GatherAlpha` | Replaced by the value channel: with a bit a layer every surface was drawn at its layer's top. Offline, the march end matched the next layer within 0.1 texel at zoom 4 to 10 (1.8 at zoom 1) | user: a ramp "became like 2 steps block" |
| Edge blend from the hit's weight | Dimmed every sample step: dark scanlines on walls. A hit is opaque, a miss transparent | live |
| Highlight from `fwidth(roof)` | 2 x 2 quad derivatives: dashed and doubled lines. Use the 2 x 2 texels' own slope | live |
| Gather at the sample point | Fixed-point texel select disagreed with `floor()`: lines along the texel grid. Gather at the footprint's centre | live |
| `ceil(n)` steps | 2 x 2 quads overshot unequally; every other pixel was covered | live |
| `PITCH_MAX` 85 with NMAX 48 | Stripes past 77: the march no longer reached the next layer (there is no cap now; `PAD` covers it) | live |
| Value channel, three layers a texture, 16 textures: roof test only along the ray | A ray along an outline stayed in its blend and read as roof: light dashes down dark walls. An across-ray probe cut roof specks in walls from 110 to 5 per 10,000 px | debug colouring marked the dashes (50 degrees, 3 px a texel) |
| One-texel steps over that outline | Skipped corners, so a wall was copied per sample: combs. Fine steps next to anything | thin-line density 18.9 → 0.9 per 1,000 px |
| Sampling the previous march position instead of a texel back | Picket teeth that depend on the phase | emulator |
| `V_VIRTUAL` 0.27 | A ramp's foot blended 0.25 or more a texel, over JUMP: a wall-dark line across the ramp at every layer (now 0.49, just under `V_BASE`) | user: "reads as 2 flat steps" |
| Light by the slope along the view ray | Changed as the camera turned | |
| Colour falling faster under the street (2,252 B) | At 3x the ramp's foot merged with trench walls, and with a hillshade it added an opposing tone | |
| Hillshade from smoothed height differences (24 textures) | Soft smears that did not follow the faces | live: "smudges and halos" |
| Peel dropping a top that follows another top | Holes in the mid bridge: the deck (z 565, 596) lies on a pier top (384) with no bottom face. Keeping it as `THIN` changed 13.7 % of the top surface (12.4 % raised) and added 1.7 % solid texels | deck height continuous 564 to 612 west, 612 to 568 east (fell to 385 before) |
| Across-ray test classing every blend as wall | Dark spikes over roofs: the roof blends up to `V_COVER` at each jog. Wall only where the low side is not the layer's own solid | specks 2.2 to 5.2 per 10,000 px (88 to 110 before the probe) |
| `HS` 0.25 | Dashed highlight; 0.125 costs 8 to 13 % more samples at a tilt (622 → 670 at 50 degrees, 1,270 → 1,437 at 74) | emulated |
| Panel exactly the texture (no `PAD`) | Light streaks, split slabs, zigzag sides on the bases' back towers: the tower is 18 texels from the south edge. `PAD` 48 at 2144 px (24 textures, 441 MB against 384) fixed it | GPU port reproduces the grab; 1 % derivative noise changed nothing |
| Trusting the emulator near the map's edge | It computes a uv for every pixel, extending every panel without limit, so it missed the clipping. Use the GPU port | |
| Height and outline in one value | Comb under diagonal and round rims: a cusp and hair at every one-texel jog; 73 % of hair pixels had a jump right at JUMP (0.08 to 0.22 around 0.15). Step size is not the cause (444, 382, 349 hairs at 1/4, 1/8, 1/16 texel) | emulator |
| Soft blend between roof and wall tone; local slope instead of texel-back; JUMP 0.30 | Vertical streaks on walls; wavy, hatched rims; the same hair shifted. Hit refinement would need about 280 B with 48 free | emulator |
| Judging a face by the rise over the last step alone, or one texel back | Scallops on a steep face (1/8 texel); lower half of every face stayed lit | max tilt |
| Soft blend over a wide range | The same smeared gradient | |
| Growing 1-texel specks in `thicken`; growing without the part's covered state | Light scratches at a tilt; a ring of highlight round every thin wall | |
| Two layers a texture: one value shared by the pair; alpha as a fourth channel | A groove or lip within half a texel of every setback; still one channel short and alpha premultiplies RGB | |
| Cropping sparse layers | Every layer spans the map | |
| A higher hillshade light | A 28 degree ramp's bright side only about x 1.07 at 60 degrees | |
| Street and wall constants alone | No setting met both contrast targets | WCAG ratios above |
| `EK` 4, `EK0` 0.3; `EK` 1.5, `EK0` 0.5 | Dotted at the reset view; lines only from 0.33 px a texel x tan. `EK0` and the across-ray probe were later removed for code size, `VCOV` 0.95 → 0.925, `EK` 1.5 → 0.4 | live |

Earlier code sizes, for reading old notes: 2,168, 2,244, 2,240 (md5 `7efa2b287eba93f079b06c23343a1337`, compressed frame 4,826 of 6,546 B), 2,212 B.

### Square corners

- `square()` (2026-12-22, user: "keep working on the sharper textures"): the last step of `gen-replay-volume.py` squares chimneys (redrawn as a square of the same area) and the building corners whose two edges are straight enough to extend. The mesh's exact outline only says which are really square; all other texels stay as they were.
- Rejected: the exact outline everywhere. Curves and diagonals of the collision mesh are small boxes, so they came out as teeth; a round tower's small openings became light specks, and a window with a collision face became solid wall.

### See-through holes

- User 2026-12-22: a hero or button behind a wall is hidden, "so that why I have the dithering hole idea"; holes for the followed hero and the dummies, with a setting for all. The FOLLOW cut stays. Later that day: "make sure the hole is set to all heroes as default"; a choice lasts until the game closes.
- How: `writeHoles` paints the whole view squeezed into `HOLE_MAP` (0.35 x 0.043 of it) at the top right (`HOLE_X`), before the city; each layer samples its place there from t5 (what is painted so far) and is dropped, dithered, where its number passes green + red x noise. Red is 0 inside a hole and 1 outside, green the lowest layer opened (`HOLE_UP` over the feet; higher at the rim, so a hole is a cone). `HOLE_MAX` 24.
- Holes that stayed, speckled walls, half a city (user: "sometimes the hole will remain there for some reason"; live 2026-12-22). Two causes:
  - The game refreshes t5 only under the panel it is about to blend. Zoomed out, no layer reaches the strip, so they read an old copy. Fix: an Image in the city's blend exactly over the strip, made before the layers; it paints nothing.
  - The strip kept the city out by a painted guard, read from t5 too: one wrong read let the city in, and every later layer read that. Fix: the map is moved up `hole.up` rows, so the strip's own pixels read a row under 0, which the shader always takes as a hole.
- Smoother and 15 % bigger (user, 2026-12-24). A row of the strip is 23 pixels of a 900-row view and was read one at a time, so a rim was steps, and each layer began at a hard contour. Now the sampler blends the rows, a layer fades in from its own contour, and the disc climbs from its middle (`gen-replay-hole.py`, power 3): with a flat middle the hole pulsed (69 to 86 px) as its hero moved. `HOLE_PX`, `HOLE_R` and `HOLE_MAX_PX` were set by the visible hole, live: 1.15 x at the reset view, 1.13 x at zoom 10.
- 25 % bigger zoomed far out (user, 2026-12-24). Under zoom 2.5 a hole sat at its least radius (`HOLE_PX`), however small the city got. `holeGrow` multiplies the radius: 1.25 at `ZOOM_MIN`, 1.22 at the reset view, eased to 1 at `HOLE_FAR_Z` 2.5; closer is as before. Both radii grow about the hole's middle, so it stays on its button, and the shader is unchanged.
- Off centre (user, 2026-12-24): 17 to 19 px under the button. The game shrinks an Image's texture to the panel's size first, here 4 px high, and the disc's middle moved half a row; the hole also aimed at half the button's height. Now the Image keeps its 128 px and is scaled by its transform (as the layers, `texK`), and aims at the button's face. About 1 px off, still, playing and turning.
- The city missing left of a vertical line at some angles (user, 2026-12-24, a Street Brawl match): with a corrupted item's card open. The card has a blend of its own and is drawn into a small target first; its copy lands on the top left of t5, where the strip was. Refreshing the strip more often did not help. The strip is at the right end now, which a card does not reach.
- No item card over the replay (user, 2026-12-24). The other screens of the carousel only move aside at opacity 0 and still take the mouse, so they take none while the replay shows, and a card that is open is closed. What opened the cards was most likely the board's own item read ([SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md)): it is the only thing that opens one there, and a map drag disturbs it. The user's exact moment was not reproduced.
- The shader's budget is full (exactly 2,272 bytes): the roof highlight (EDGE) went for the holes.
- v0.zw is up to 80 px off across a tilted panel: the pixel comes from SV_Position.
- In one parent plain panels paint first, then blended ones in creation order; `MoveChildAfter` and z-index do not change it. A sibling container's paint is not in t5.
- Rejected: a tag between the layers, last frame's strip, a strip in the footer, a full-width strip (the title and ziplines leak in).

### Dummies

- User 2026-12-22: "a new button called dummies where you can add hero buttons dummies with color per team ... does not disturb the already assign player map buttons" and "will show all the buttons heroes that you can choose". They replaced copies dragged from the side rows.
- The heroes are `RP_TABLES.picks` (`gen-replay-tables.py`: neither disabled nor in development in heroes.vdata, 42 in build 6915).

## HEIGHT cut and zipline cables

- `CUT_ABOVE` 230: following a hero cuts the map this far above his feet, two layers, so his floor shows.
- `CUT_ALL` 0.95: past this share of the HEIGHT track nothing is cut (`cutHeight`, `applyCut`).
- `writeZips`: cables are never cut; the cut only hides map layers (user: "lanes should not get cut on the height follow").
- `ZIPS`, `RPZipCanvas`: cables sit at real 3D height from the map's entity lump, on one view-sized UICanvas, the first child of `#RPMarks`, so they draw over the map at screen resolution (user: "the lane should also render on top of the 3d map").
- Cable strokes, outermost first: a wide faint lane-colour glow, a narrower lane glow, a dark edge, a core in the controlling team's colour, a light centre.
- `offsetLine`: a stretch no team can ride (between the Guardians while both stand) is a hollow tube, two thin #E8E2D4 edges with nothing inside (user: "make it empty rather [than a] white fill"; pak11 `89cdc8d88baccc8b0a55e55a02425f6f`).
- `offsetLine`: only a rideable stretch glows (user: "both teams cannot even use the zip line so the glow of the zip line should be removed").
- `zipOwnersAt`, `zipDemo`, `ZN` (op `ev` version 4): ownership follows the troopers' push from the demo: every `CCitadelZipLineNode`'s lane, position and owner timeline (`m_iTeamNum` 2 Amber, 3 Sapphire, else nobody). Each stretch takes the owner of the node nearest its middle.
- `ZN` scale: 334 nodes and about 1,450 owner changes a lane in 151652821.
- `zipControl`, `guardDown`: without the demo, control comes from Guardian and Walker deaths (each cable's zones and guards).

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Cables at `LANES_H` 100 | Buildings hid them | 70 to 88 % hidden |
| All cables at one height, 750 above the street (world 1006, after layer 17's top at 1004) | Real cables differ in height | deadlock-api `zipline_paths` medians 1008, 1024, 1248 |
| Cable canvases inside or between the 3D map boxes | Drew nothing, or lost stretches and blurred ([Engine facts](#3d-transforms-images-and-canvases)) | live 2026-12-20 |
| White fill on an unrideable stretch | Read as a colour of its own | user: "make it empty rather [than a] white fill" |
| Ownership from Guardian and Walker deaths alone | Missed the troopers' push | user: "the zip line did not get updated when the minion is pushed" |

## Camera and input

- Free camera: from a Discord request: hold right click and drag to turn and tilt, wheel to zoom, and pan. A left drag does the same because Panorama cannot tell them apart.
- `writeHint`: the on-screen key list; the controls are in [SPEC](SPEC.md#camera). They change while drawing ([Drawing](#drawing)).
- `PITCH_3D` 50: the tilt 3D opens at and `setMode` returns to; 2D sets tilt and turn to 0.
- `PITCH_MAX` 76: the march has no cap and `PAD` covers it up to here. Raising it needs a wider `PAD` ([Textures](#textures-and-packing-final-build-8)).
- `ZOOM_MIN` 0.6, `ZOOM_MAX` 10: the layers are drawn per screen pixel, sharp at any zoom.
- `watch()` wakes the loop, so the wheel works while paused.
- `#RPMenu`: a press on the map closes the settings menu.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Right drag distinct from left drag | No event carries the button | [Drawing](#drawing) |
| `PITCH_MAX` 66 and 72 (stacked wall copies) | Gaps in walls seen from the side | [map table](#rejected-and-superseded-approaches) |

## Playback and play bar

- `SPEEDS` 1 to 64x, starting at `SPEED_START` 8x. The bar's controls and markers are in [SPEC](SPEC.md#playback).
- `buildTicks` (user: "the playbar markers should also [show] player died, rejuv claimed, buildings destroyed and urn deposited"): reads `data.feed`, built from the demo events when they are in, else from the metadata's deaths and objectives; it runs again once the events arrive. 150434964: 69 kills, 29 buildings, 6 rejuvenators, 3 urns.
- `RPLane0`, `RPLane1`: marks sit in two lanes next to the line, Amber above and Sapphire below, for the reason in this request.
- The request (user 2026-12-21: "the rejuv icon being claimed and the hero icon to mark their death and when on hover on the playbar it expands a bit to show the icon more clearly; when not on hover it will not show heroes icon to mark death, only the buildings (guardians, walkers, shrines and patrons) icon and rejuv").
- `.RPTick`: 15 px, 21 px while the bar is hovered. A building is the game's portrait (`npcs/tier_1_boss` to `tier_3_boss`, `patron`) with a 1 px ring in its owner's colour (`RPOwner<team>`); rejuvenator `rejuv_crystal` and urn `soul_jar_marker` are filled with the team's colour.
- `.RPTickKill`: the victim's `CitadelHeroImage` in his team's ring (`RPVictim<team>`), 19 px, 22 px out from the line, at opacity 0 until the bar is hovered. Deaths would crowd the bar otherwise.
- `wireTrack`, `RPBarHover`: the bar grows (104 px, track 84 px, `overflow: noclip`, nothing else moves) only while the time track is hovered. The class is set on the root from the track's `onmouseover` / `onmouseout` because a `:hover` on the track cannot reach the bar.
- Each mark is a sibling panel in its lane, not a child of a line, so nothing is clipped.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| `.RPBar:hover` to grow the bar | Also grew it over the buttons | live |
| Death faces shown by CSS `.RPTrack:hover` alone | A `:hover` on `.RPTrack` cannot reach the bar; the class is set from script | |
| Drawn shapes: kill 2 x 8 px tick, building 3 px line with a 9 px diamond, rejuvenator 11 px green ring, urn 10 px gold ring | Replaced by the game's icons at the user's request | user 2026-12-21, above |
| Stock minimap buttons (`boss_health*` frame and fill) as building marks | Not in the code now: `pg_replay.css` draws the portraits. Reason not recorded | `.RPTickObj` rules |
| `.RPMapTools`: BUILDINGS and HEIGHT in a panel over the right team (404 px, `margin-top` 168), to give the time track room | Replaced by the settings menu | [Settings](#settings) |

## Side panels

- `RPAbil`, `RPAbilRing`: abilities copy the stock button of `hud_abilities.css` (user 2026-12-21, a screenshot of the stock HUD: "the abilities on the side panel should be like the base game"): frame `rp_ab_0` (was `ability_frame_0.vsvg`) washed `keybindBGColor` #e8e4ea (`.ability_bg`), art at half the frame washed `offBlack` #10130D (`.ability_image`).
- Key number: removed (user 2026-12-24: "remove the abilities number binds 1-4", "make it bigger"). The icon took its room: 32 to 40 px, (items: below).
- Tab: the stock frames carry a tab under the disc for that number (user 2026-12-24: remove it). `rp_ab_0`, `rp_ab_2` and `rp_ab_3` are `ability_frame_0`, `_2` and `_3` drawn without it (`gen-replay-ability.py`); notches and teeth are the stock shapes.
- Stacks (user 2026-12-24: "abilities that can be stacked ... on hover will show the stacked"): `.RPAbilStk` covers the icon while the mouse is on it. No rule per hero: the game's counters (`CCitadelPlayerController` `m_vecBonusCounterAbilities` and `m_vecBonusCounterValues`, one row per change), sent by relay op `sk` as records of kind 30 + the ability slot. The same lists count items, which are left out. An ability the game does not count shows nothing.
- Which abilities have stacks: the eight that grow for good. Hunger (Drifter), Sticky Bomb, Assassinate, Guided Arrow, Combo (Mo & Krill), Bat Swarm, the Artist's Tether and Leech Therapy were in the counters, in matches with all 44 heroes. Stacks that run out (Haze's Fixation, debuffs on an enemy) are not.
- Shields (user 2026-12-24: their own blue turquoise bar, never in the health value): `RPRowSh` and `RPHeroSh`, a bar under the green one, its width the share of the hero's most health. The demo has a shield only where a hit reads it (`DamageEvent` `victim_shield_new`, null once it is gone; no other table and no metadata has one), sent by relay op `sh` as kind 40.
- `SHIELD_HOLD_S` 6: a reading holds until the next one, 6 s at the most. In 159366757 the next reading within 6 s was more often a shield than none, after 6 s the other way round. A shield nobody hits is not in the demo and does not show.
- Items: a hero can own 16 (17 for a moment). Three lines of six went under the status strip (user 2026-12-24: "some items are being burry at the bottom"), so a panel is 452 px wide for eight a line; past 16 the tiles are 20 px (`RPItemsMany`).
- The ability box is the one part of the kit with `hittest: "true"`: `mk` turns it off, and then `:hover` never matches (live 2026-12-24). It has no click of its own, so a click on it still follows the player.
- `RPTier1`, `RPTier2`, `RPTier3`: from one upgrade the stock dashed ring (`.ability_ring`: `ability_static_frame_border` washed `keybindBGColor` at 0.8), stacked under the notched `rp_ab_2` / `rp_ab_3` at two / three. Ring and rim show upgrades, so there are no pips.
- Ability states, stock values: not learned = frame at 18 %, art white at 20 % (`.Tier0.not_trained`). A cast or channel washes the frame #dab0ff (`.active .ability_bg`). The ultimate has no purple border because the stock one has none.
- `.RPItem`: 23 px tiles with a 1 px coloured edge and 21 px art (user 2026-12-21: "too blurry and the edge border too thick, reduce by like 45 %").
- `.RPTeam` `margin-top` 60: both team panels sit 96 px lower so the left one clears the feed.
- `RPActive`: active items show their seconds left and flash when used ([Exact cooldowns](#exact-cooldowns)). Inventory is that moment's.
- `LOW_HP` 0.3: the stock low-health flash.
- `RPDead`, `respawnIn`: a dead player's row dims and shows the seconds to respawn on the face.
- `SKULL_S` 8 s: the map button stays where he fell with the stock skull over the greyed face, fading (user: "the player button will have it linger and goes fade away same as the skull"), then hides until respawn.
- `AIR_H` 220: a drop line with a dark edge and a ring about 9 px across, only for a hero more than this over the surface under him (user: "don't make the hero buttons hover on the ground, rather when mid air you should have that line [to the] ground"; earlier: "it should point at the roof").
- `RPCarry`, `.RPHeroUrn` (user 2026-12-21, a stock minimap screenshot: "the urn when sticking to the map button player it should show like this and the circle should fill the bg"): the ring fills gold (#F5C518, border and background) behind the face, with `soul_jar_marker` at 24 px over its lower right.
- `MoveChildAfter`: the urn panel is the marker's last child and the carrier is moved after the other hero markers, so neighbours do not hide either. A CSS `z-index` did not change the order live.
- `.RPHeroRing`: every hero's ring is filled with his team's colour (`ohBoardAmber`, `ohBoardSapphire`) behind the face, grey #3b392f while dead, gold for the carrier (user: "I want all to be filled").
- `heroZ`, `HERO_H`: trails run at `heroZ(slot, s) - Z_REF + HERO_H` per point, the marker's height (user: "the trails should also follow the player buttons"). At street level a trail drifted 45 px from a player on a roof in 3D (validator case: slot 3 at 1500). In 2D height drops out (`cam.hf` 0).
- `PLAYER_COLORS`, `TRAIL_STEPS`: twelve team-shaded colours; default `TRAIL_START` 20 s; the step 0 is the whole match so far.
- `.RPTeamName`: header mirrored about the clock, [name][kills][net worth] | clock | [net worth][kills][name] (user: "move the archmother kills to the left"; "the pink box is the team net worth").
- `.RPTeamName` fit: `fill-parent-flow`, `white-space: nowrap`, `text-overflow: shrink`, aligned against the kills. It wrapped as "THE / ARCHMOTHER" once net worth passed $300K.
- `NW`: each team's net worth comes from the demo (EV3 `NW`, one sample per 5 s, eased between).

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Items 22 px with a 2 px edge and 18 px art | "too blurry and the edge border too thick" | user 2026-12-21 |
| `.RPTeam` `margin-top` -36 | The left panel crowded the feed | screenshots 2026-12-21 |
| CSS `z-index` to lift the carrier | Did not change the order | live |
| A pale glow round the carrier | Dropped with the stock flat look | [Stock look](#stock-look-and-snow) |
| Upgrade pips under the abilities; brightened art for a cast | Not how the stock HUD shows either | user's screenshot |

## Exact cooldowns

User, 2026-12-22: "eliminate `~` estimates wherever the demo has the real data". What shows when is in [SPEC](SPEC.md#cooldowns).

- `cdStart`, op `ev` version 5: a second deadlock-api job (1-2 queries over the players' ability and item tables, chosen from a static id → class map in the page) once the events are in, on the same page instance (hpv2-store 88a14db).
- Reply `CD1|slot.kind.id.gap.len...` (base 36 deciseconds; kind 0-2 abilities, 3 ultimate, 4-7 recharges, 9 active items). Coverage varies by demo (157672819: 111 records; 151652821: only Mirage's ultimate), so the estimate fills only what is missing.
- Discovery, op `ev` version 9 (hpv2-store `2cba4b0`, memoized in `f6887a3`): version 8's job plus the demo schema (`GET demo/schema?match_id=`, 1 s, cached a day) and one `SELECT DISTINCT table, m_nSubclassID WHERE delta_type = 'create'` query over every entity table with the ten cooldown columns.
- Discovery size: 561 tables, about 89 KB of SQL, 9-16 cost units, 10 KB of result, 16-34 s. A third job (1 query, 13-16 s) reads the tables of players' ids the first job did not.
- Discovery timing: the mod's first `ev` request carries `d: 1` when `hello` lists `cdd`, so it is in when the events are. Any trouble (no schema, 429, a failed job) leaves version 8's text; nothing waits on it; a no-demo answer is final.
- Version 8 and older answer byte for byte as before. Tests: `.tmp/re/cooldowns/test-relay-cd.js`, `check-replay-demo-cd.js`, `positions/test-relay-pt.js`, `rift`, `zipline`; `cdcheck/test-relay-v9.js` proves the added records on 6 matches and that version 8's are kept.
- `cdWindows`: windows are read with the rows' ticks (hpv2-store 98928f2). A row's state holds from its tick: a row after the running window's end starts a new window shown from that tick; a row inside it rescales, shifts or holds it. The query flags a row whose start moved or whose end went back to 0.
- `cdWindows`, why: Ivy's Air Drop in 150434964 sets 393.6 .. 493.6 at its cast at 423.6 (start dated back), and under damage the engine keeps it 3.5 s from ready, moving start and end every half second. Now: one window per cast (longest 103.6 s with holds) and 3-6 s windows for holds while ready.
- `m_flUltimateCooldownStart`: the ultimate comes from the controller's rows (every change, with ticks) for every hero, merged to one window per cast (151652821 had 238 overlapping rows). Without the CD job the untimed EV rows merge only up to the ultimate's longest cooldown + 5 s.
- `m_iRemainingCharges`: kinds 20..23 carry the count over time for an ability that ever holds 2 (red at 0; `~` when estimated from casts and vdata). The recharge sweeps only with none left, else the lockout shows.
- `gen-replay-tables.py` gives charges per level when an upgrade adds one (34 abilities, e.g. Kudzu Bomb 1, 2, 2, 2).
- Active items show seconds left and flash when used (user: "show ... the item cooldowns when used").
- `pg_replay_tables.js` (the estimate, used only without exact data): ability `T` = [cast delay, channel, cooldown from channel end, lockout between charges, channel scales with duration]; item `M` = [cooldown %, item cooldown %, ultimate cooldown %, duration %, bonus charges].
- Estimate maths: the level's cooldown x the reductions of items owned at the cast (multiplied; the ultimate's own too; active items by item cooldown reduction). Charge abilities recharge one at a time; bonus-charge items add charges.
- Estimate start: after the cast delay and, for the 11 abilities whose cooldown waits for the channel, after the channel (x duration items when it scales; a 9999 "until released" channel counts as unknown). The icon is lit with no sweep meanwhile (user: "the cooldown does not start [at the cast], only when casting is done").
- `R.data.estimated`: the estimate is the last resort and says so once; the status line names which of three causes applies (no table in the demo, job failed, old page).
- `cdPending()` (the model's `pending`): while the exact data is still coming (events in; job unasked, asked or waiting to ask), `cooldownAt`, `chargeCountAt` and `itemCooldownAt` return nothing for anything without exact data: no sweep, seconds, counter or `~`. Exact data keeps showing.
- `SPEC.cd.retry` 32, 60 s: the page holds a failure 30 s; nothing is estimated meanwhile; `nodemo`, a page without op cd and undecodable text are final. `cdSettled` counts a retry as settled, so the start gate does not wait for retries.
- `CD_IDS` / `CD_CLASSES` (id → entity class) are generated offline, so an ability added by a later build has no table until regenerated: Artist's Homing Projectile 836615329 (`CCitadel_Ability_Artist_HomingProjectile`), Siphon Bullets 1282141666 (`CCitadel_WeaponUpgrade_SiphonBullets`).
- `CD_IDS` coverage: 96 of the 183 ids in 158324973's demo are not in it, mostly melee, weapons and movement the players never own. The 561 cooldown tables are complete for the current build (schema of 5 matches: 1001 tables, the same 561 with `m_flCooldownStart`).
- Residual `~`: a demo with no rows for an ability's table (151652821: cooldown tables for only 3 of 561 classes); no demo (404); a page without op cd or cdd; a job failing 3 times (about 2 minutes). An entity that never changed its cooldown has no rows and shows nothing, which is exact.
- Demo facts (151652821 with a demo, 137998268 without): where ability entity tables are empty, only the ultimate is exact (controller `m_flUltimateCooldownStart/End`, curtime = game start + tick / 64, frozen in a pause). Other demos have the tables.
- `ImportantAbilityUsedEvent` lists every cast. An ability's level is `popcount(upgrade_info >> 16)` (rows can be missing).
- Checking: `DPS_REAL_CD=<matches>` in the validator runs the real relay page and mod over recorded deadlock-api traffic (`.tmp/re/cooldowns/cdcheck/live.js` records into `cache/`) and lists every `~` with ability or item and time, reading every 3 s. `DPS_REAL_PENDING=<match>` counts `~` while the job has not answered.

`~` after the load (abilities / charge counters / active items), before → after the fixes:

| Match | Before | After |
| --- | --- | --- |
| 158324973, 158324274, 158325513, 158320115 (all Artist, hero 86, Homing Projectile) | 1 / 1 / 0 | 0 / 0 / 0 |
| 158203530, 158325465 (Siphon Bullets missing from `CD_IDS` in 158203530 and 158324274) | 0 / 0 / 0 | 0 / 0 / 0 |
| 151652821 (no cooldown rows for 11 of 12 heroes, `.tmp/re/cooldowns/FINDINGS.md` 1) | 33 / 6 / 33 | 33 / 6 / 33, named on the line: 66 abilities or items |

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Exact cooldown for the ultimate only | Other demos hold ability and item tables | the CD job |
| A row starting before the previous end continues the window | Held cooldowns chained into one | 305.7 .. 518.3 and 676.6 .. 1149.8; user: "the ivy ultimate is 400+s when it's just 100s" |
| Never asking a failed cooldown job again | The match kept every estimate | |
| Showing `~` while the job ran | Every cast ability, counter and item showed `~` | 79 at five points of 158324973 and 90 of 158203530, now 0 |

Ruled out as causes: item cooldown tables, charge kinds (20..23, 13) and the ultimate's controller rows were all in the text (all 12 ultimates in every test match).

## Hero statuses

Behaviour, the states, priority and drawing are in [SPEC](SPEC.md#hero-statuses). Brief and probe (2026-12-21): `.tmp/debuff_brief.md`, `.tmp/debuff_probe_report.md`, raw rows and SQL in `.tmp/debuff_probe/`; second probe `.tmp/debuff_probe2/REPORT.md`, `REPORT_DETAIL.md` (7 matches, 71 units). A current page sends SP2 (seen live 2026-12-22, [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md)); SP1 is still decoded from an older page.

### Jobs, data and encoding

- `stStart`: statuses are a separate job because the events' job is at the 16-query cap. It is built on the version 7 job's clock and slots, on the same loaded page.
- `stStart` reuse: `evStart(mid, 7)`, `evXhr`, the poll loop, `cdStart` / `cdFetch` (a `kind: "st"` job takes `ST_QUERIES` and `stBuild`), `evCdReply` (its `op` names the reply) and the 3,500-character chunks.
- `stStart` order: asked after the cooldowns, on the same page, because a blanked page would run the 16-query job again.
- Relay: SP1 is hpv2-store `1498b84` (op `st`), SP2 `49ac2a4` (`v: 2`; `hello` `ops` adds `st2`). Both local copies, `D:/hpv2-store` (working tree only: 22 commits behind, with other uncommitted work) and `.tmp/hpv2-store`, carry the same page.
- Relay check: live <https://hantu-raya.github.io/hpv2-store/dps/v1/?ev=10> served it byte for byte once CR is dropped, and its SP2 for 158203530 equalled the committed page's.
- Tests in `.tmp/re/debuff/`: `test-relay-st.js` (runs the page in `node:vm` against the live deadlock-api, responses cached), `test-relay-st2.js <page> <match> [out]` (same harness with `v: 2`), `cmp_sp2.py out2_<match>.txt <match>` (relay spans against the probe's mask spans). The validator's SP2 priority checks use `replaySt2Job`.
- `m_pModifierProp__m_bvEnabledStateMask` (12 words of 32 bits): word 1 bit 20 stun, 17 silence; word 3 bit 17 asleep (bit 81); word 5 bit 1 cube (129); word 8 bit 1 ability movement (225). Probe flag agreement: stun 119 / 120, silence 36 / 36, sleep 13 / 13.
- `ST_N`, `ST2_CAST_NAMES`: SP2 is 3 queries: the state mask, every `AbilityNotifyEvent` row (no `status_impact > 0` filter, since Eternal Night's rows carry none) and the `ImportantAbilityUsedEvent` rows whose `ability_name` is in the cast list. One number per change, `1 << state`, keeps it to one column.
- SP2 bits, 13 flags: word 1: 20 stun, 17 silence, "15 and 17 and not 20" curse, "18 and (word 4) 116 and not 81 and not 20" root; word 3: 81 sleep, 92 hex; word 5: 129 cube; word 8: 225 ability movement, 240 chained, 250 Eternal Night; word 7: 214 pulled down; word 11: 342 dragged, 351 fear.
- `decodeSt`, `v`: exactly 2 gets SP2; absent, 1 or anything else gets SP1 byte for byte, because the first client sent the mp version (3) with every op, so `>= 2` would have broken it. The mod now sends 2 when `hello` lists `st2`, else 1.
- `decodeSt` check: SP1 for 158203530 is identical before and after (`cmp`), and the four older relay tests (`rift/test-relay-ev3`, `zipline/test-relay-ev4`, `positions/test-relay-pt`, `cooldowns/test-relay-cd`) pass when given this page (their default is `D:/hpv2-store-rift-koth`).
- SP2 encoding: `SP2|ids|records`, record `slot.state.gap.dur.ab.caster`, `state` one base-36 character: 0 stun, 1 silence, 2 sleep, 3 cube, 4 ability movement, 5 curse, 6 root, 7 hex, 8 chained, 9 Eternal Night, a dragged, b pulled down, c fear, d blind, e crow, f disarm, g bleed.
- SP2 `gap`: start as deciseconds after the same slot's previous start (the first from 0; records sorted by slot then start). Ids 13 to 16 (d to g) are the estimated ones, so there is no marker field.
- SP2 sizes: all at most 2 chunks: 158203530 307 spans, 4,070 characters (SP1: 242, 3,378); 158209235 3,570; 158187090 3,698; 158188001 3,749; 158214162 2,918.
- SP1 encoding: `SP1|ids|records`; `ids` are vdata ids of `RP_TABLES` (base 36, `,`); record `slot.state.start.dur.ab.caster` (slot 1 to 12, state 0 to 4, deciseconds in base 36, `ab` an index into `ids`, last two empty when unknown), sorted by slot and start. 151652821: 154 spans, 2,087 characters.
- SP1 attribution: notify flags that name a span's ability: stun 1, silence 8, sleep 4, ability movement 1 or 32; cube none. Two abilities at the start leave it unattributed (none in 158203530).
- Ability movement needs 1 or 32: Lash's ultimate carries the stun flag 1 and the Combo's victim row 33. On 158203530 flag 32 alone attributed 10 of 55 spans, 1 or 32 the probe's 20.
- SP1 drop rule: a stun or silence with no ability ending within 3 ticks of its victim's kill is the pre-death pattern {12, 15, 17, 20, 31, 115} and is dropped (1 of 127 stuns in 158203530). Pawns with no slot are skipped.
- SP2 attribution, first: a notify row on the victim at span start ± 1 tick from another unit whose flags fit: stun 1, silence 8, sleep 4, movement 1 or 32, curse 8 and 16 together, root 32, hex 16; Eternal Night and dragged any flags but only their own ability (Eternal Night's `status_impact` is null).
- Curse lookback: curse rows 24 and 26 are searched up to 30 ticks back, because Spirit Snare's row is its stun's, 17 or 20 ticks before the curse bits (29 of 31 curses in 158187090 name Snare).
- SP2 attribution, second: the nearest enemy cast of one of the state's abilities at most 96 ticks (1.5 s) before the start: cube; Cursed Relic (curse, silence); Silence Wave; Phantom Strike and Silver's net (pulled down, 41 of 56 in the probe); Spirit Lasso and Telekinesis (stun, movement).
- Cast rule, continued: Paradoxical Swap (movement), Chain Gang (chained, 39 of 42), Lurking Terrors (fear). The cube has no notify row: its ability and caster come from the `viscous_restorative_goo` cast at the same tick; the target is the pawn with the bit.
- SP2 drop: a stun, silence or curse still without an ability that ends within 3 ticks of the victim's death is dropped. A new state's span under 3 ticks is a flicker; SP1's states keep every span, as shipped.
- Estimated states: blind, slow and disarm are not in the mask (bits 8, 67, 14 never set in 7 matches), so blind (Sand Blast 2.5 s), crow (Crow Familiar 5 s), disarm (Tail Whack 2 s) and bleed (Serrated Knives 5 s) come from a notify row with `status_impact` bit 16 from another unit.
- Estimated timing: start is the row's tick (one row per application, latency at most 0.2 s); duration is the base (observed p50 within 10 % of base in 14 mask-verified abilities; levels add up to 1.5 to 2 s, early ends undetected), cut at death. Flag 16 is overloaded (hex, Tail Whack, Satchel, Revive), hence the whitelist. Rat Swarm is left out.
- `SPEC.st` has no retry: a failed job, a 404 (no demo) or a page without op `st` logs `no hero statuses: <why>`, sets nothing and never blocks the start gate (the gate waits for events and cooldowns only).

### Priority and drawing

- `ST_SEV`, `GAME_CHANGING`, `RP_TABLES.tiers`: per span the tier (cube 0, ultimate 1, game-changing non-ultimate 2, else 3), then severity, then the newer start (the user's rule). The button takes the first; the strip lists all in that order.
- Tier data: `m_eAbilityType` `EAbilityType_Ultimate` of each hero's fourth signature slot (65 ids) and the probe's game-changing list (26 ids, `GAME_CHANGING` in `gen-replay-tables.py`), written to `RP_TABLES.tiers` (91 ids). The cube is tier 0 by state, not by table.
- Severity: cube, stun, sleep or hex, curse, root, silence, ability movement and chain are the probe's order; hex, fear, pulled down, dragged and the estimated ones were placed by hand (the order is in [SPEC](SPEC.md#hero-statuses)).
- Cube is its own state: the hero cannot act although bits 20 and 21 are not set (66 of 66 cube spans have 149 NO_INCOMING_DAMAGE and none has 20). 14 of 66 overlap a stun applied inside it, so the button keeps the cube and the strip shows both.
- `RPHeroStRing`: a second ring round the hero's (50 px, 4 px border; rounded square for the cube), because the ring's border already means follow (white), carry (gold) and low health (red), and a status must not hide them.
- `.RPHero`: parts are placed by margins (`flow-children: none`; health bar at 42 px, urn at 16 px) and the ring, glyph (lower left) and ability badge (upper right, 22 px) are sized panels of their own. Live 2026-12-21 (158203530): a `box-shadow` halo did not show, and children of a zero-height holder drew nothing.
- `raiseHero`: a hero with a main status is drawn over the other buttons (after the last one raised; the urn carrier uses it too). Mo & Krill's Combo drags the victim under the caster, and a cube or stun at the mid-boss was hidden (live 2026-12-21).
- `.RPStRows .RPRow`: rows grow 20 px (to 108 px), only after spans arrive, because nothing under the abilities has room (row 88 px, kit 54, name line 20). Six rows plus margins end at about y 909 of 1080, the controls start about 940.
- SP2 glyphs (checked against `.tmp/pak01_paths_6913.txt`): curse `icons/properties/condition_curse` (violet), root `condition_immobilize` (green), chained `condition_chain` (silver), hex and pulled down `condition_knockdown` (yellow, brown), dragged `icon_tether` (brown: both are forced movement).
- SP2 glyphs, continued: Eternal Night `hud/modifiers/icon_invisible` (black ring, pale lavender glyph), fear `hud/icons/skull` (lime), blind `condition_shock` (yellow), crow `icon_toxic`, disarm `icon_disarm`, bleed `icon_bleed`.
- No stock hex, Eternal Night, fear or crow icon exists: those show the ability's icon when the span names one (hex 18 / 19, Eternal Night 25 / 25, estimated 100 %), else the table glyph.
- SP1 glyphs: stock `icon_stun`, `icon_sleep`, `icon_immobilized`, `icon_emp` (silence, a stand-in: no stock silence icon found) and `icon_freeze` (cube chip with no ability icon). An ability with no table icon (generic parry 664285540) shows the glyph.
- Estimated spans are marked because they are guesses: ring at 55 % opacity and `~` on the button; fainter chip and `~` before the seconds.

### Tried and rejected

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Statuses in the events' or cooldown request | 16-query cap; reloading the page would rerun the events' job | |
| Order by state only (cube, stun, sleep, silence, ability movement; later start wins within a state) | A plain stun outranked an ultimate; replaced by the user's tier rule | `ST_RANK` in SP1 |
| `box-shadow` halo; glyph and badge in a zero-height holder | Drew nothing | 158203530, live 2026-12-21 |
| Status colour on the ring's own border | Hides follow, carry and low health | |
| Eternal Night blue, hex orange, dragged yellow | Too close to the Sapphire and Amber rings and the carrier's gold | live 2026-12-21 |
| Version test `>= 2` | The first client sent 3 with every op | |
| Flag 32 alone for ability movement | Attributed 10 of 55 spans | 158203530 |
| Six columns, one a bit (the probe's query) | One packed number does the same | |
| Exact blind, slow, disarm from the mask | The bits are never set | 7 matches |

### Probe comparisons

SP1, 158203530 (the probe's spans file has 4 of the 8 states in the same shape): every one of the 242 spans has a probe span of the same state within 0.2 s, attribution, ability and caster the same. The probe numbers slots from 0 by its own entity order; the relay uses the metadata's `player_slot`. 151652821 (no Mo & Krill, no Viscous): 69 stun, 33 silence, 6 sleep, 46 ability movement, no cube, no Combo.

| State, 158203530 | SP1 / probe | SP1 attributed | SP2 relay / probe mask / matched | SP2 attributed |
| --- | --- | --- | --- | --- |
| stun | 126 / 127 (pre-death one dropped) | 108 / 126 | 126 / 127 / 126 | 114 / 126 |
| silence | 39 / 39 | 36 / 39 | 39 / 39 / 39 | 36 / 39 |
| sleep | 0 / 0 | | 0 / 0 / 0 | |
| cube | 22 / 22 | 22 / 22 | 22 / 22 / 22 | 22 / 22 |
| ability movement | 55 / 55 | 20 / 55 | 55 / 55 / 55 | 27 / 55 (cast rule + 7) |
| curse | | | 3 / 3 / 3 | 0 / 3 |
| root | | | 16 / 16 / 16 | 15 / 16 |
| Eternal Night | | | 25 / 25 / 25 | 25 / 25 |

"Matched" is same state, start within 0.2 s, length within 0.3 s. In 158203530 hex, chained, dragged, pulled down and fear are 0; estimated blind 21 (no probe equivalent), crow, disarm, bleed 0.

Other matches, relay / probe / matched:

- 158209235: stun 74 / 75 / 73, silence 64 / 69 / 64, sleep 13 / 13 / 13, cube 21 / 21 / 21, curse 20 / 21 / 20 (13 attributed), root 16 / 16 / 15, Eternal Night 15 / 15 / 14, blind 44.
- 158187090: stun 73 / 76 / 73, silence 59 / 64 / 59, curse 31 / 31 / 31 (29 attributed), root 46 / 46 / 46, hex 1, chained 5 / 5 / 4, dragged 15 / 15 / 15, pulled down 19 / 19 / 19, fear 1 (unattributed), disarm 13.
- 158188001 (its probe clock starts 68.9 s earlier, so starts are not comparable): hex 19 (18 attributed), chained 14 (13), curse 21 (13), pulled down 10 (10), sleep 13 (12).
- 158214162: stun 92 / 93 / 92, cube 23 / 23 / 23, Eternal Night 25 / 25 / 25, blind 18.
- Unattributed spans are mostly the pre-death pattern, Relic casts the data does not list (158203530's three curses: two heroes at 37:43, one at 39:22) and stuns with no notify row.

### Moments to check

Test moments for the priority order that [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md) does not record (match clock as the map shows it, 158203530 unless said):

| Time, victim | Expected | Tests |
| --- | --- | --- |
| 17:09.0, Mo & Krill (slot 8) | Bounce Pad stun (tier 3, 17:08.8 to 17:11.6) until Spirit Lasso's movement (tier 1), then strip Move, Stun | ultimate over plain stun |
| 35:25.5, Seven (slot 11) | Eternal Night (tier 1, from 35:22.8) over Knockdown (tier 2), strip Night, Stun | ultimate over game-changing |
| 19:21.6, Calico (slot 7) | Lasso's stun and movement both tier 1: stun first by severity, strip Stun, Move | severity tie-break |
| 36:31.0 to 36:33.2, Dynamo (slot 9) | Snap Trap root (tier 2) until 36:31.4, then Eternal Night, root stays in the strip | tier change |
| 20:57.7 to 20:58.7, Mo & Krill | root by Grasping Hands (Graves, tier 2) | root alone |
| 37:43.4 to 37:46.1, Mo & Krill (also Dynamo, and 39:22.1 to 39:24.8) | curse with no badge after a 0.3 s stun at 37:43.1, strip Curse, Silence | unattributed curse |
| 29:03.7 to 29:06.2, Venator (slot 1) | Sand Blast blind, faint yellow ring, `~`, chip from `~2.5`, nothing after (the live run saw him dead at 29:04) | estimated |
| 12:19.4 to 12:22.4, Venator | cube over Death Slam from 12:20.3, strip Cube, Stun, Move | cube over ultimate |
| 30:39.3 to 30:44.5, Viscous (slot 4) | cube over Combo's stun from 30:39.7 | cube over ultimate |
| 158209235, 22:25.5, slot 4 | Sleep Dagger (tier 2) over an unattributed stun, strip Sleep, Stun | sleep (none in 158203530) |

## Feed

- `FEED_ROWS` 5, `.RPFeed`: a base-game kill feed at the top left (`margin-top` 80, left-aligned; user 2026-12-21, screenshots).
- `buildFeed`: built from the demo events when in, else from the metadata's deaths and objectives.
- Buildings in the feed use the game's portraits (`npcs/tier_1_boss` Guardian and Base Guardian, `tier_2_boss` Walker, `tier_3_boss` Shrine, `patron`) in the team's ring; the map keeps the minimap's diamonds and arcs (user's choice).
- Status line: a quiet line under the feed says what is missing without the demo, so the replay can play meanwhile. It stays empty under the start gate.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| 7 rows | Too many for the space over the team panel | user 2026-12-21, screenshots |

## Objectives, rift, urn and troopers

### Buildings, mid-boss and bridge buffs

- `buildingDown`, `.RPDown`: destroyed buildings grey out.
- Building positions come from the demo's entities (world = cell * 512 + vec - 32768), because deadlock-api's `objective_positions` sit about 0.05 map sides off.
- `MIDBOSS_RESPAWN`: 420 s after a kill, 60 s less each time, never under 300 (verified). `mp` `v` 2 carries the kills.
- `BRIDGE_FIRST`, `BRIDGE_EVERY`: bridge buffs spawn at 5:00 and every 5:00 (misc.vdata).
- `BRIDGE_DEMO`, `b1`, `b0`: with the demo, `CCitadel_Pickup_Modifier.m_bActive` is on from each spawn (300, 600, ... s) until the buff is taken, and the board uses it. It is a third `UNION ALL` in the query, because of the cap. `BRIDGE_DEMO` 400 units pairs a powerup row with its spawner.
- `BRIDGE_TAKE` 260 units: without the demo, metadata has no pickup times, so a buff counts as taken when a path passes this close. It is only a guess: a buff was taken 0.1 s to 72 s after it appeared (151652821).
- `BRIDGES`, `BRIDGE_Z` [912, 895]: the marker is at the spawners' map-entity coordinates (`citadel_item_powerup_spawner` at (-3936, 136, 912) and (3936, -128, 912), `.tmp/re/midtown/FINDINGS.md`), on the deck (the collision mesh's up faces) plus hero height, not on the street below.

### Rift

- `RF`, `RP`, `NW`: op `ev` version 3 (hpv2-store origin/main 53dc08e, pushed 2026-12-20; a request without `v` 3 still gets EV1/EV2 byte for byte; a page without it answers EV1).
- `RF` holds the rifts (emerge, warning, open, first capture, give-up, end, site, reward, trailing team, winner, score time), `RP` each team's capture percent, capturers and blocked flag once a second, `NW` net worth per 5 s.
- `RIFT_R` 787.4 (`scripts/misc.vdata` `citadel_koth_cashin`): the stock icon (`s2r://panorama/images/minimap/minimap_icon_koth_png.vtex`) from the HUD warning (dim, time to opening), bright while open, in the scorer's colour once secured; a teal ground ring with each team's arc from north (Amber inside, Sapphire outside).
- `#RPKoth`, `RIFT_AFTER_S` 5: the meter under the clock in the stock `citadel_hud_koth` look: team percent bars growing away from the icon (a blocked one greyed), reward in souls, "RIFT OPENS IN m:ss" / "RIFT SECURED BY THE HIDDEN KING" / "... THE ARCHMOTHER" / "RIFT FADED"; hidden 5 s after the zone goes.

### Urn

- `urnTimeline`: the carrier is read from the demo's pawns, never inferred (user 2026-12-21: "fix the misinformation on the player has the urn picked but in reality he's not and fix any misinformation left").
- Carrier bit: `m_pModifierProp.m_bvEnabledStateMask` word 4 (1-based `array_element`) bit 18 is set exactly while a pawn carries the urn (query 5). 151652821, 150434964, 157672819, 18 carries: every set falls on an urn delete's tick.
- Every clear falls on a dropped urn's create (team 2 / 3) or near a `CCitadelIdolReturnTrigger` (2 per map, at (-6592, -8) and (6304, -96)), except 151652821 at 1368.6 s: no drop, no death, shown as the carry ending with no feed row.
- Return rule: observed returns are within 150 units of the trigger (40-130 measured); the relay counts a clear within 300 as a return.
- Urn part: `c<slot>` carry, `e<slot>.<how>` end (1 returned, 2 dropped, 0 neither), and `r<team>.0.0` is kept for a return so older boards end the carry. The board shows no carrier without `c` rows; a drop adds a feed row; a return adds no souls.
- `ReturnIdolEvent` exists but is empty in these demos. `.tmp/re/positions/test-relay-pt.js` asserts the carry sequence per match; the older EV1-4 / CD tests mask part 6 and query 5.

### Troopers

- `CCitadelTrooperMinimap`: op `ev` version 6 (CD2 = CD1 records \| troopers) adds one query to the CD job on the entity the game fills for its own minimap dots: 192 slots of byte x, y and flags (bit 2 in use, bit 0 Amber).
- Sampling: the last row of every 33 ticks (user chose "demo samples every 33 ticks" for "33/tick").
- Mapping: world = (byte + 0.5 - 128) x 84 (fitted on 360 `CNPC_Trooper` positions, 1.4 bytes off on average). Slots at the square's edge are parked and hidden.
- Encoding: one track a trooper, a character per sample (at most 3 bytes a move, else an escape). 150434964: 4662 samples, 2283 tracks, 272k characters, at most 52 at once. A page without op `tr` is asked for version 5.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Urn carrier = hero nearest when `CCitadelItemPickupIdol` is deleted; delivery = the team-wide `CurrencyChangedEvent` source 3 soul burst | Both were wrong | 151652821: slot 9 returned at 654.7 s, the first burst came at 799.5 s, so the board kept him carrying for 145 s |
| deadlock-api `objective_positions` for buildings | About 0.05 map sides off | |
| Path proximity for bridge buffs while the demo has the truth | A guess | 0.1 s to 72 s spread |

## Drawing

For coaching (user: "the ingame draw ... so the coach can uses it", "Z and X to toggle the drawing and colors", after CS2's radar). The keys are in [SPEC](SPEC.md#drawing).

- `draw`, `key_z`, `key_x`, `key_c`: while drawing, a left or right drag draws and the middle drag moves the camera (user: "middle to move the camera and the move keys to pan and the mouse to draw"), because a left and a right drag cannot be told apart in this Panorama (8 live probes 2026-12-21).
- Probe facts: mouse events carry no button. `DragStart`'s two arguments (the pad; callbacks with displayPanel, offsetX, offsetY, removePositionBeforeDrop) are the same for both. `onactivate` / `oncontextmenu` / `onmouseactivate` never fire on the pad, draggable or not, nor on a Button over it.
- `mouse_left` / `mouse_right` key binds (panorama.dll's key table) fire on the press only (args `["mouse", 0, null]`) and take it, so neither press nor release reaches the pad, even returning false. A global one (`""` context) blocked every click, Play included.
- A left drag sometimes drag-scrolls the wheel panel, not reliably.
- `PENDING_MS` 240, `DRAW_PENDING_MS` 320: a middle drag never raises `DragStart`, so a press moving this long without it is the middle button. While drawing it waits longer because a late `DragStart` was seen at 270 ms; if one still comes, the turn so far is undone and the drag draws from the press point.
- Strokes are map points on the street, projected from the press point with the camera of that moment, so they hold their place through turns, moves, zooms and seeks.
- `DRAW_COLORS` (6), `DRAW_STEP_PX` 5 (a new point every 5 px of travel), `DRAW_MAX_POINTS` 2400 (the oldest strokes go first).
- `setDrawing`: Z only rewrites the hint (`writeHint`); it must not touch the camera (user: "I dislike the camera change ... when on or off the drawing"). Live: pitch 71.6 kept through Z on and off.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Middle drag draws, left and right drags turn | Replaced by the user's choice above. This layout had itself been chosen after "I don't want [that] when drawing it will limit your camera into a fix position" | user |
| Telling left from right by events, drag arguments or mouse key binds | Impossible, or the bind swallows the press | 8 live probes 2026-12-21 |
| `setDrawing` calling `setMode` | Reset the tilt to `PITCH_3D` | user: "I dislike the camera change" |

## Settings

- `setMenu`, `#RPMenuBtn`: one burger menu (user: "the settings button should open a burger menu and it will have the trails building type and the drawing setting there") toggles `RPMenuOpen` on the root. Its contents are in [SPEC](SPEC.md#settings).
- `.RPMenuWrap`: a panel with the bar's width and place, so `#RPMenu` lines up with the bar's right edge at any window width. The hint hides while the menu is open (they share the spot).
- `shared`, `GameUI.CustomUIConfig()`: BUILDINGS (`pgReplayLayers`) and SNOW (`pgReplaySnow`) are kept in the game-wide object, so they outlive the page but not the game.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Floating tools panel over the right team; TRAILS on the bar | Replaced by the menu; the time track got TRAILS' room | user's burger menu request |

## Stock look and snow

User, 2026-12-22: "overhaul the ui first to fit the theme of the base game style ... add the snowflakes on the bg of the map and the whole overlay like the esc menu". Look: [DESIGN.md](DESIGN.md#match-replay-look).

- Chrome: grounds `#10130D` at `ee` / `aa` / `90`, no border or box shadow, radius 0 to 3 px (`.RPBar`, `.RPBtn`, `.RPIconBtn`, `.RPStatus`, `.RPMenu`, `.RPRow`, `.RPKothBar`, `.RPAbilChg`).
- Stock tokens: title tags (`.RPTitle`, `.RPMenuTitle`) orange with `skew( -3deg )`; text outlines `ohShadow3` / `ohShadow4`; rift fills flat `ohBoardAmber` / `ohBoardSapphire`; the drawing line keeps a hard 1 px outline.
- `world-blur`: the stock `gaussian(2,2,2)` as in Observer HUD; `ingameHudBlur` is not defined in this layout.
- Status chip: keeps its 2 px ring because the applier's team colour is data; an unknown applier is cream at 47 %. The urn's glow and the used item's halo were dropped.
- `pg_snow.css`: our verbatim copy of the stock `xmas_2026_snow.vcss` (build 6916, decompiled with Source2Viewer-CLI 21.2), included by `pg_replay.xml` and packed like the other sheets. It ships with the mod so the snow also outlives the winter event.
- `snow`, `setSnow`, `applySnow`: on by default (`shared().pgReplaySnow !== false`); `RPSnowShow` on the root while on. The flake picture is stock.
- `SNOW_TRIES`, `probeSnow`: the probe flake `#RPSnowProbe` gates nothing and only logs `snow: on (...), probe flake <w> px` once. It read 0.0 px live although the layers drew, so its size is no evidence.
- `.RPSnow`, `RPSnowShow`: the layers are a fixed structure in the XML, all `hittest="false"` and `hittestchildren="false"`, collapsed until `RPSnowShow`.
- `.RPSnowCaps`: the piles use `ignore-parent-flow` and `margin-top: -12px`, like the stock profile page's caps, so they add nothing to a panel's flow.
- CSS audit (jevify `judge_batch`, one unit per rule block, rubric in the parent's `.tmp/css_audit_rubric.json`; escalate minor / fails, top p < 0.7 or any bool >= 0.5). `pg_replay.css` before: 245 judged, 111 flagged (3 fails, 82 minor, 26 fits or na); box_hairline 39, big_radius 5, soft_shadow 4, white_grey_text 2.
- CSS audit after (2026-12-22): 243 judged (1 at-rule and 149 layout-only skipped), 77 flagged (2 fails, 54 minor, 21 fits or na); verdicts 168 fits / 54 minor / 19 na / 2 fails; box_hairline 34, big_radius 2, soft_shadow 0, white_grey_text 0, nonstock_font 0. With `pg_board.css` (48 flagged) the two files went from 159 to 125 flags.
- Judge errors are retried, not counted (each a Nace `every judge candidate failed`): 71 of 243 at default fan-out, 3 at concurrency 4 with retries 2, 0 at concurrency 2 (first audit: 143 / 4 / 0). The two rules changed last were judged again: both fit.
- Kept flags, statuses: 27 hero status marks, rings and badges and 17 chip glyphs (a status's own colour, user-verified data); 3 cube rules (the approved frame; 2 fails on box_hairline and big_radius); 3 chip rings and 5 hero rings (applier's team, carrier's gold, low health, dead grey).
- Kept flags, the rest: 6 play bar ticks and 4 feed rules (one team-colour border or wash each, which the judge does not see as data); 5 map washes (buildings' and rift's team colours).
- Kept flags, stock values: 3 ability rules (the frame and ring in `#e8e4ea`, cast wash `#dab0ff`, pinned by the validator); 3 shop tile colours (`courageColor`, `fortitudeColor`, `spiritColor`). No chrome panel is flagged.

**Tried and rejected**

| Approach | Why it failed | Evidence |
| --- | --- | --- |
| Rely on the post-game page's copy of the snow sheet | It never reaches the replay layout | live 2026-12-22 at 4K and 1080p: `snow: the stock sheet is not there, no snow` |
| `probeSnow` gating the snow on the flake's width | Reads 0.0 px while the snow draws | live |
| Borders, soft shadows, glows | Not the base game's look | user, 2026-12-22, above |

## Mistakes not to repeat

- Never put map pieces under a transformed parent: they are flattened and clipped.
- Never write a transform list in CSS order: Panorama applies it left to right.
- Never read a scroll-offset jump as the wheel: it is a re-layout.
- Never write `null` back to a stock panel's `backgroundImage`; draw on a panel of your own.
- Never infer what the demo records (urn carrier, buff pickup, zipline owner) when an entity field states it.
- Never add a query to the events' job; it is at deadlock-api's cap of 16.
- Never judge an edge or max-tilt artefact from the numpy emulator alone: it cannot show panel clipping.
- Run the validator with `DPS_PREFS_PAGE=D:/Deadlock-mods-collection/.tmp/hpv2-store/dps/v1/index.html`, the current relay page ([BUILD.md](../BUILD.md#check)): `D:/hpv2-store` is a stale clone. A check count or pak md5 in a note belongs to one build; recount before quoting.

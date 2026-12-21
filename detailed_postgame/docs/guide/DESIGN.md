# Design system

How the Detailed Postgame board and MATCH REPLAY page look. The look is the stock Deadlock post-game page's vocabulary (stock fonts, off-white on off-black, the stock commend plate as paper edge) plus the Night Shift board's paper surfaces. This module follows the hackathon repository's design documents (`D:/deadlock-night-shift-hackathon-init`, not part of this repo, so these are plain paths, not links):

- `docs/guide/DESIGN.md` (colour, type, shape and motion, stock painted assets; its section "Post-game board: clean look and damage breakdown" describes the Observer HUD board this one forks);
- `docs/guide/TASTE.md` (visual design principles: a line follows its shape, solid things are solid, no jagged edges, base-game assets only).

Only the differences and this module's own rules are written here. The user's own taste notes for this mod are in [TASTE.md](TASTE.md).

## Where this board follows the hackathon design

- Paper look only. Observer HUD's second look (Clean) and its editor-set look switch are not in this fork.
- Colours are `@define oh*` tokens in `pg_tokens.css`, the subset of Observer HUD's `oh_tokens.css` that `pg_board.css` uses, under the same names. Both board layouts (`pg_board.xml`, `pg_column.xml`) include it before `pg_board.css`. A colour used once stays a literal in `pg_board.css`; a colour used more than once goes into the tokens under Observer HUD's name. Opacity variants are named `A<n>` (the colour at n %). A define inside a define is not proven, so the shadows write the colour out.
- Faces are the stock family names (`ohFaceOracle`: VALVEOracle, Reaver; `ohFaceSans`: Radiance, Noto Sans; `ohFaceBlock`: VALVEPulp), because the board's layouts do not load `citadel_base_styles`.
- Base-game assets only. The board ships no image of its own; the replay's map images are generated (below).

## Paper

- Paper surfaces (`.NSPaper` and the other torn-paper panels) use the stock `s2r://panorama/images/post_game/commend_bg_psd.vtex` as a full-strength `opacity-mask` stretched to each surface. The `torn_head_l/r`, `torn_graph`, `torn_track` and `torn_award` PNG/vtex masks are gone, so the board ships no image of its own. Do not add a torn_* image back.

Do not give a panel a one-off mask; every paper surface takes the same `opacity-mask`.

## Damage breakdown

Same look as Observer HUD's board: one 44 px line per source (stock ability or item icon, value over name, a 3 px bar), at most 12 lines per player with the smallest folded into OTHER, every bar on one scale for all 12 players. Bar colours: gun `#F0A21E` (`ohSourceOrange`), ability `#A464E8` (literal in `pg_board.css`), melee `#E8302E` (`ohSourceRed`), item `#2CB8D0` (`ohSourceCyan`), other `#9A9A9A` (`ohBoardGrey`).

## Lead graph, axis and footer

- Numbers in K (`20K`, `+34.0K`, `PEAK +11.7K`), axis and time labels in the stock Graphs screen's plain style (Radiance, light grey `#CCCCCC`, no bold), 13 px.
- The plot fills its whole background (1588 px plot inside a 1600 px background); the end tag and axis sit outside it, in the over layer.
- The footer's arrows and REPLAY button are kept out of the way, not removed (toaster behaviour in [SPEC.md](SPEC.md#footer-toaster)).
- A panel that must hang past the fading frame goes into a layer of the board root; see the rules in [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#mistakes-not-to-repeat).

## MATCH REPLAY look

- Look (hackathon TASTE / DESIGN): stock art only (minimap boss buttons `boss_health*_psd`, `super_neutral_marker`, `rejuv_crystal`, `gold_crate_marker`, `soul_jar_marker`; the feed's `kill_feed/feed_killer_bg.vsvg`, `kill_feed_arrow`, `icon_soul`, `rejuvenator.vsvg`, lane icons; the building portraits `npcs/tier_1_boss`, `tier_2_boss`, `tier_3_boss`, `patron` in the feed and on the play bar; the stock ability buttons `hud/core/ability_frame_*.vsvg`; shop tile colours courage / fortitude / spirit). The low-health flash is the stock `LowHealthFlash` on a coin behind the face (a wash on the face hid who it was). Map times are HUD chips (`#00000090`) and their own marks, made after the heroes, so a fight at the pit hides no time. Trails are one turned panel per second with a gradient across its 6 px (soft edges) plus a dot per second (reads apart from the ziplines). Motion is opacity only, 0.2 s.

## MATCH REPLAY map

The map is generated, not drawn. SHADER mode (default): `gen-replay-volume.py` turns dl_midtown's collision mesh into 47 world-height layers (115 units each) in seven 2048 x 2048 alpha-bit textures `rp_vol_0..6`, so the buildings have rooms, floors, decks and solid facades (`add_walls`) and heroes can stand at their real height. `pg_replay.js` stacks 48 bare Images (one per layer, plus the ziplines) in 3D, each an `Image` of an `rp_vol_N` with `-s2-mix-blend-mode: hue` (`.RPCityImg`), drawn per screen pixel by the building shader in pak11 (DirectX 11 only). LAYERS mode (Vulkan) keeps the first version: `gen-replay-map.py` makes the blockout as 11 height levels (a wall mask and a roof image per level, `rp_wall_NN`, `rp_roof_NN`), 109 panels. Both modes share the ziplines and the nav icon (`rp_*`, 32 textures in all, PNG passthrough `.vtex`); only LAYERS uses `rp_ground`. No pak79 dependency (pak79 is retired). The camera is free: pitch up to 76 degrees (at 81 the layers came apart in stripes), zoom up to 10. Every volume Image is laid out texel for pixel (Panorama keeps an Image's texture at the panel's pixel size), which made the map sharp and clean when zoomed. The transform rules (never under a transformed parent, a list is applied left to right) are in [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#engine-facts).

### Buildings look (SHADER)

- Grey-brown palette (sRGB): STREET (0.135, 0.125, 0.112), roofs lighter with height up to ROOF_HI (0.50, 0.47, 0.43), and the NPR rim colour EDGE (0.78, 0.75, 0.70). Walls are one flat colour, the layer's colour x 0.45: darker than any roof, with no facing light on them. On a roof the NPR rim is a light line along the drop, within 1.75 screen px of it, fading in with the tilt (none top-down, full from about zoom 4), so a building's top edge reads at any zoom. A hit is opaque and a miss transparent, so there are no soft edges or outlines. No drop shadow, no cut colour, no team-base tint.
- Why: the first volume map was outlined and noisy. The user's words (2026-12-20): "too noisy and blurry", "why the outlines". The v6 live shots (replay16/17) showed what a soft look costs: an edge blend dimmed every march step into dark scanlines on walls, and the rim from quad derivatives was dashed and doubled, so v6 is opaque hit / transparent miss and measures the rim from the texels' own slope. Walls are flat because shading them by their facing against a light fixed to the screen speckled on the volume's slopes. 2048 px textures (was 1024) because the soft, stepped edges read as blurry when zoomed in. The walls are marched per pixel, not stacked as 6 copies per layer (the v5 answer to "ugly when facing sideways ... blurry"); bare Images so they are drawn per pixel, not stretched from a render target (see [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md#match-replay-v6), evidence `.tmp/re/panorama/FINDINGS.md`).
- Interiors exist because the user wanted the players' elevation to mean something: "I want to have the players to have the vertical or the elevation of the player so that's why we need the buildings to have interior and detailed". Following a hero cuts the map 230 units above his feet, so his floor shows. Facades are drawn by `add_walls` because the render meshes' walls are one-sided planes the depth peel cannot see (`.tmp/re/midtown/FINDINGS.md`).
- The tools panel (BUILDINGS, HEIGHT) is at the top right over the right team, not in the control bar, so the bar's time track keeps its room.
- Building buttons on the map are sized like the stock minimap's `.map_button` (`hud_minimap.css`): `boss_icon_t1` 40 px, `boss_icon_t2` 64, `boss_barracks_icon` 40, `boss_buildingzip` 32 (Shrine), `boss_icon_t3` 80, `mid_boss` 64, beside its 807 px map. The replay scales them by its map side / 807 at zoom 1 (`OBJ_PX`, `PIT_PX`, `sizeTo`), and like the stock ones they keep their size when zooming. Shrines use the stock shrine button (`boss_health_t2` frame and fill); the kill feed's Shrine icon is the same frame. Team washes are the stock `ColorTeam1` `#E7B659` (Amber) and `ColorTeam2` `#5B79E6` (Sapphire); Amber's Patron is turned 180 degrees like the stock `boss_icon_t3.team1`.

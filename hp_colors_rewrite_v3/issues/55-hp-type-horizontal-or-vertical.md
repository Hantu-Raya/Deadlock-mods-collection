# 55: HP type horizontal or vertical

**What to build:** A setting "HP type". Horizontal is today's look and the default. Vertical puts a tall bar on the left of the hero.

**Request:** the user, 2026-12-27, with a sketch: bar left of the enemy, status effects left of the bar, text at the top middle, sliders with fitting vertical defaults.

**Project:** normal v3 (`hp_colors_rewrite_v3`); every menu or schema change also reaches QOLLOCK and ShowRank.

**Status:** design chosen on a mockup (layout A) and proven in the game with a lab pack, 2026-12-27. Built for 3.8.0-beta.7 and checked in the game on DX11 and Vulkan; the points under "Still open" are not. Packed for testers as 3.8.0-beta.7: window edition `09e5e4e0`, QOLLOCK window edition `76a0c4d1`. 3.8.0-beta.8 changes how the bar behaves with the camera (see "Keeps its shape") and was checked in the game on DX11: window edition `e90cfa3b`, QOLLOCK window edition `bd8cc188`. 3.8.0-beta.9 ("Leans with the body"): window edition `307eb426`, QOLLOCK window edition `055c1ba0`. 3.8.0-beta.10 ("Same place on every hero"), built 2026-12-28 and not packed for testers yet: window edition `3ab9e2fc`, QOLLOCK window edition `1f2af8f5`.

## Decisions

- **Layout (user):** A. The mockup is `.tmp/hp_type_mockup/index.html` in the repository root (local, git-ignored); `source.html` holds the numbers. B (effects on the right) and C (bar above the head) were not chosen.
- **Sliders (user):** each type keeps its own values. Changing one type never moves the other. Colors and on/off settings stay common (proposal).
- **Places,** in css px, `head` = top of the hero, x = 100 is the hero's middle:

| Part | Place |
|---|---|
| Bar | beside the body with a 6 px gap, 14.4 px thick, 55 px long on every hero, its lower end at half the hero's height, fills from the bottom up (beta 7 to 9: 90% of the body's height, top at `head - 8`) |
| Stamina | centered, top at `head - 8`, so level with the bar's top |
| Level and HP number | one centered group, level first, above the stamina bar |
| Ultimate | straight above the bar, 24.5 px over its top, between name and number (17.5 px, level with the number, to beta 11), same size as the level badge |
| Name | centered, above the HP number |
| Status effects | down the left side of the bar from its top, 65% size, 4 px gap; a new column further left when the bar's length is used up |
| Kill marker | a line across the bar |

- **Tight space:** when the header is wider than the body (far away, short heroes) the whole left column moves out until it clears the level badge and the stamina bar. The ultimate stays above the bar.
- **Health lines and boxes:** the game's rule turned with the bar (250 HP small, 1000 HP across). OLD: 100-HP boxes, 10 a column, further columns away from the hero.
- **Slider names in Vertical:** Bar width is Bar length (px, from beta 10; % of the body before), Bar height is Bar thickness, Bar horizontal offset is Side gap to the enemy.
- **Setting:** `hpType` on page Bar, card General, after Bar style; `barSide` (Left default, Right; user, 2026-12-27) and ten own sliders. All enemy and ally apart, slots 292-315, record v26.

## Known limits

- The game draws the panel at `s = 0.2 + 0.8 * min(1, distance / 800 units)` of its size, so a bar at a fixed panel place leaves the body up close. The bar has to follow the body.
- Only the window edition can do that: its vertex shader sees the panel's drawn size and so can derive `s`. The standard edition stays horizontal only (user, 2026-12-27).
- Measured on one screenshot (`L2_2_test.png`): the panel's center is about 142 units above the ground for Infernus and 148 for Abrams; Infernus is about 107 units tall.

- Your own hero covers part of a bar left of the enemy up close: at 5 m the gun hides a small piece on Infernus and Rem, and the body hides the lower half on Mo & Krill. Nothing was covered at 8 m (Infernus) and 12 m (all four heroes tried). Any object in front of the bar hides it too, as with today's bar.

## Game proof

Lab pack `.tmp/vs_probe/out/v55_dir.vpk`, md5 `1bdaa841` in the last run, game build 6965, DX11 and Vulkan, RX 9070, 1280 x 720, hero testing. Parts, contract and evidence are in `.tmp/vertical_lab/` (git-ignored).

- [x] The native bar turned by `rotateZ(-90deg)` fills bottom to top. Health, lagging, damage, healing and bullet shield layers, lines and a kill marker all draw. A shield sits on top of the health.
- [x] The shader keeps the bar beside the body at 5, 12, 18 and 25 m. Marker version 6 carries the hero's body, and a mode for each region. DX11 and Vulkan agree within 1 px.
- [x] Status effects draw as a column left of the bar; three at once were seen. A second column was not seen.
- [x] Hero identity: the overlay's parent panel has the class `hero_<name>` (seen for 7 heroes), so a table per hero is possible.
- [x] The panel's center is about 142 units above the ground, so the head is near `142 - height`; places made this way fitted Infernus, Abrams, Mo & Krill, Rem, Wraith, Bebop and Billy by eye. One common value is wrong for short heroes: Rem's bar started far above her head.
- [x] The level badge and HP number must share one row panel. Moving them one by one made both vanish on every change.
- Not seen: stamina pips, OLD and V2, a moving or crouching enemy, a real match, NVIDIA or Intel cards, frame rate.

## Built

- **Problems from the lab copy, fixed:** the ultimate is centered on the drawn bar (within 0.5 px); the HP number has room for its outline; the target dummy, Rat King and short heroes have their own body height (`130 - HT`, dummy 103, Rat King 136); the drawn frame, not the native box, starts level with the stamina bar at every distance.
- **Camera tilt, beta 7 (replaced):** the shader projected the head distance with the panel's up axis and shortened the bar to no less than half when the camera looked down or up.
- **Keeps its shape, beta 8 (user, 2026-12-27, option 1 of two; the other was a bar that leans with the body):** the bar, the ultimate and the effects are one block that never leans and scales as a whole with the hero, between 0.5 and 3 (`leastScale`, `mostScale` in `settings/window.json`). The scale follows the distance to the middle of the body, not the camera's pitch. Name, level and HP number keep the game's own size. Source: a tester's mock-up of six views, where the bar is 65 to 75% of the hero's height at eye level from 10 m down to about 1 m, its thickness in proportion.
- **Leans with the body, beta 9 (tester and user, 2026-12-28; replaces "never leans"):** beta 8's bar kept its angle on the screen while the hero's body leans near the edge, so it crossed him looking down and stood apart looking up. The side column now hangs at the bar's middle beside the hero (his chest when the camera looks down or up) and leans with him, a little less than his body does. Nearly straight above or below it stands upright, except where he is far to the side. Its distance follows his outline, at most 1.35 of his half width. The constants are fitted to 21 bars the tester drew into pictures of the game; against 15 measurable ones the final build is off by 16 px (median, worst 37) in a 392 px wide picture and 6 degrees (worst 15); the first leaning build was off by 28 px (86) and 15 degrees (61). The numbers and the rule are in `canvas_window.hlsl`.
- **Real head, beta 8:** the block is placed at the hero's head projected with the camera (`g_matWorldToProjection`, `g_vWorldToCameraOffset`), so it stays with a hero at the side of the screen when the camera looks down or up. In beta 7 it drifted by up to 100 px there. Marker version 7; the tall modes are gone.
- **Debate with a second model:** the player's own HP text and name offsets do not move the column; two enlarged status effects are reserved, not six; critical growth is off on a vertical bar; the shake turns about the bar's top; the hero is part of the fast identity check.
- **Menu:** rows of the other type are grey, per side; the standard edition locks the 12 vertical rows ("Window edition only"). The preview shows Vertical.

- **Same place on every hero, beta 10 (tester and user, 2026-12-28):** the numbers for the head fitted only a game whose `gameinfo.gi` puts every panel at one height (`citadel_unit_status_offset_player_min_z` 128, `_z_offset_adjustment` -500), as on the user's PC since November. In the normal game the panel already hangs lower on short heroes, so the bar stood up to 60 units too low (Rem). Now HT and the way to the ground (H) come from the game's own formula, and Rat King's number is corrected. The bar ends at the waist and has one length (`verticalBarLength`, px, default 55; slots 316/317; the % setting is retired); `verticalLengthByHero` (off; 318/319) scales it with the hero, Abrams at the set length. The status column's height is the set length, so icons stand the same way on every hero.
- **Header at the bar's top, beta 10 (user, after the red, yellow and green sheet `persp/preview/beta8.png`):** where the bar starts over the head, name, level, number, stamina and tags go up with it (`rise`), so the ultimate is beside the name on Rem as on Abrams, at every distance. Marker version 1 again (three bits), 12 head blocks.
- **One rule for every hero, beta 11 (user, 2026-12-28; replaces the waist and the header steps of beta 10):** no hero has a place of its own any more. The bar starts at the panel's middle, where the game hangs its own health bar (16 units over the head bone), and ends 55 under it; name, level, number, stamina, tags and ultimate stand at its top, the same on every hero. A longer bar grows upward and takes the header with it; a shorter one (*Longer bar on taller heroes* on a small hero) keeps the header over the head and only the ultimate goes down with the bar. Only a size list stays (`HERO_BODIES`, name:W:H): W for the gap beside the body, H for *Longer bar on taller heroes* (Abrams at the set length). Rejected: the real waist per hero, because it needs 44 numbers; by the model data the one rule ends at the waist on Rem, Abrams and Dynamo, up to 17 units lower on others (Paige) and 28 higher on Rat King.
- **Text grows with the bar (user, 2026-12-29):** name, number, stamina and tags take the column's scale `q` instead of one fixed size, and `mostScale` goes from 3 to 2, so the bar stops growing nearer than about 7.6 m. Header and column hang on the same point, the head: nearer than `q` follows, the bar's top stays there and its lower end rises (before, the bar hung on the chest and the ultimate slid 55 css under the number at 3 m). So the marker lost its `rise` (11 head blocks). The header starts at the head line, 8 px lower, and the ultimate is 7 px higher, so it stands between name and number at every distance; a name too long for its place grows away from the ultimate (`nameShift`). The column makes room for the larger text: `GROWN_GAP` 9 css per step of `q` over 1 and `GROWN_LEAN` 20 times the lean's sideways part, both zero at `q` 1. Model, 176 layouts, pitch -25 to 35, 2.5 to 20 m: a text box in the column in 2 % of views, the ultimate 3 text px from the middle of name and number. Rejected: more room at every distance for long names, because the bar would stand far from the hero at 10 m.
- **One group, beta 13 (tester and user, 2026-12-29; replaces "leans with the body" of beta 9, the user saw both side by side):** the tester saw that number, name and bar change their places against each other with the view, so offsets a player sets mean nothing. Beta 12's header hung on the head, its column on the bar's middle, moved aside by the hero's outline and leaned. Now every part hangs on the head with one scale: `place = head + q (place - head at sd 1)`. The distance between two parts is `q` times the layout's at every view; what does not overlap in the menu never does in the game. Cost: the bar stands upright beside a leaning hero and covers part of him in 18 % of the council's views (beta 12: none), which was the reason for beta 9's lean. Tried and dropped: a bar that turns about its own top corner by up to 80 degrees (7,279 new overlaps in 33,264 views) or 8 degrees (none in the layouts, but some with own offsets). Marker unchanged.
- **Everything leans, beta 14 (tester and user, 2026-12-29; replaces beta 13's upright group):** beta 13's upright bar covered part of a leaning hero. The tester asked why the text could not lean as well: "as long as it stays in the right spot that should be fine". Now the group of beta 13 (one scale `q`, one set of distances) turns and moves as a whole, text included. It turns towards the hero's axis on the screen, but less (`leanShare`), at most `leanMost` degrees, and stands upright again seen from straight above or below. It moves out only as far as his outline needs. In the group's own turned frame every distance is `q` times the layout's (0.15 px at most, measured on the pictures); the bar crosses the hero in 0 of 792 views. The numbers are `follow` in `settings/window.json`, the rule is in the header of `canvas_window.hlsl`. The turn is made once, in the vertex part; the pixel part is beta 13's. GPU time of 12 overlays (RX 9070, `canvas_gpu.py`'s bench with a tilted camera): the default bar as before, a vertical bar as beta 13 and 1 to 6 % less than beta 12. A short cut for flat pixels in the filter was tried and left out: 7 to 9 % faster for a vertical bar up close, but 13 % slower for the default bar.
- **Name sideways, beta 14 (tester, 2026-12-29):** *Name horizontal offset (Vertical)*, 0 by default: the name stays over the head, and a player who wants it beside the ultimate moves it there. A long name still keeps clear of the ultimate first; the offset is added to that.
- **The text hangs on the bar, beta 15 (tester and user, 2026-12-29; replaces "over the head"):** in beta 14 the bar stood further out on a wide body while the text stayed over the head, so the number a player had put beside Abrams' bar stood on Rat King's. Now all text moves out with the bar: one layout for every hero, only its distance from him differs. The name is off the middle of Bebop, Rat King and Mo & Krill by 10, 15 and 26 px at the default gap, and of nobody else.
- **Grow left or right, beta 15 (tester and user, 2026-12-29):** *HP alignment (Vertical)* and *Name alignment (Vertical)*, Centered by default. A centered text of another length starts somewhere else; with Grow left or right one edge stays.
- **Seen from below, beta 15 (tester, 2026-12-29):** beta 14 hung the group on a point at the bar's middle and measured up from there, as if the hero were seen level. From below he is short on the screen, and at 3 m and 55 degrees the bar's lower end was 242 px over his head (1080p). Looking up, the group now hangs on the head itself; level and from above nothing changes. The lead's own shots, 5 m and 40 degrees, had shown a bar a little too high and were passed; the checks now measure it at every view from below.

## Still open

- [x] Preview right after switching the type: places were stale; fixed, and right in the game after four switches and a reopened menu (DX11).
- [x] Low-health pulse on a vertical bar below its threshold, left and right, with shake (DX11 and Vulkan).
- [ ] Six status effects at once, two of them enlarged: hero testing did not give that many; one enlarged effect beside others was seen.
- [ ] A sliding or crouching enemy. An enemy lifted into the air was seen: the layout follows.
- [ ] Panels reused between heroes: right body on the first paint in three cases, only one of them a true reuse.
- [x] Frame rate on one machine (RX 9070, 1280 x 720, four to five bars): on DX11 vertical costs 0.09 ms a frame more than horizontal (2.97 to 3.06 ms). Vulkan runs at 31 FPS there without any mod file; vertical adds 0.75 ms.
- [x] Vulkan in the game: beta 10 on Rat King, Rem, Abrams and Infernus, level camera. Beta 11 on Rem and Rat King.
- [x] Vulkan in the game with the camera looking steeply down or up: beta 17, Rem and Abrams, 40 degrees.
- [x] The damage shake moved the parts of a vertical bar by different amounts (yesdaddy, 2026-12-28 and 29). Beta 16: one piece; measured in the game at 3 degrees and 4 m, 1280 x 720: ultimate 24 to 3 px, HP number 21 to 6 px, bar 4 px before and after.
- [x] Settings a vertical bar ignored (yesdaddy, 2026-12-29), beta 16, record v30: name tilt, HP text tilt and ultimate size are shared by both types; own vertical offsets for ultimate (slots 326-327), dash charges (328-331), level (334-335) and pulse HP (336-337).
- [x] Beta 17 (yesdaddy, 2026-12-30): the ultimate's disc and the bar's outline were cut (a panel that turns or shakes cuts its children at its own box: 60 px of padding); rejuvenator, labels and bounty hung on the name and on each other's size (every part has its own place now, `V_USUAL`); long tilted names started lower (they turn about the edge they grow from).
- [ ] Beta 18 (yesdaddy, 2026-12-30, on beta 17): the kill-streak flame stood 8 px right of the ultimate and was cut by its region, a sliver showing in the next one (his screenshot, measured): centred by margin now, inside the ultimate's box. Rejuvenator, labels and bounty now shake with the bar (anchors move by position; label tilt turns the label). *Stamina tilt* (slots 342-343, record v32), both HP types. Tests only so far; in game still to check: the flame on a kill streak, the shake of the tags, `position` and `pre-transform-rotate2d` cleared with null on release, and that `pre-transform-rotate2d` turns about the panel's middle. yesdaddy on beta 18 (2027-01-01): flame, rejuvenator, labels and bounty "seem good".
- [ ] Beta 19 (yesdaddy, 2027-01-01, on beta 18): stamina tilt turned about a point above the charges, and stamina did not shake. The stock pips sit 25 px below their container's top and 1 px above its bottom, so `pre-transform-rotate2d` (about the container's middle) turned them about a point 12 px above them; `staminaTurnShift` puts them back. On a vertical bar the stamina moves into `HPColorsV3StaminaAnchor`, placed by position and shaking like the rejuvenator's. His report is the first sign from the game that `pre-transform-rotate2d` turns about the panel's middle. Live 2027-01-01 (lab, DX11, see LIVE-VERIFIED.md): the tilt pivot and the shake are right. Still to check: real dashes, Vulkan, and that the stamina goes back to the stage when the HP type changes in the game.
- [ ] Sharpness: within 8 m the shader enlarges a vertical bar up to 1.89 times as much as a horizontal one, because it grows with the hero (`mostScale` 2); equal beyond 20 m. Packing is not the cause. Beta 17 draws vertical parts with a sharper filter (+3.8 % contrast). Options left: less growth up close, or parts drawn larger in the canvas (s below 1).
- [ ] The game writes its own enemy color inline on the name and the bar (yellow with the enemy color option on this PC, seen without any of our files). When we give back a color we owned (friend turns enemy, mod switched off) the inline color is gone and the stylesheet's red shows. Only the practice tool changes teams; switching the mod off shows it until the game writes the color again.
- [x] The menu mixed the rows of both types (yesdaddy, 2026-12-28). Beta 17: rows the HP type or bar style rules out leave the list; search and NEW still reach them, greyed with their reason. His other two, text that follows the bar's lean and scale and a sideways offset for the name, are in beta 14.
- [ ] Players with their own `citadel_unit_status_offset_player_*` lines get a wrong height; whether the mod can detect them is not checked.
- [ ] Status effect icons at their new size: they grow with the bar, up to 3 times up close.
- [ ] A real match, NVIDIA and Intel cards.

## Data flow and performance

- World bars: every counted scenario stays at its beta 6 cost and limit; an active vertical bar makes 154 tree reads in 10 s (limit 180). Menu `syncAll`: 570 to 610 checks for 24 new controls, limit raised to 638.
- Longest settings code: 4,430 of 8,192 characters.

- 2027-01-02, user: status effects in one line that follows the bar length, closer together as in the game, or 2 x 2 by choice (*Status effect layout*, slots 344-345, record v33). Before, up to three columns with 4.6 px around each icon, sized by the number of children, hidden ones included.

## Acceptance

- [x] With Horizontal selected, every plan is the same as before (600 random configurations against beta 6; only the marker's version and body blocks differ).
- [x] Switching the type and back keeps each type's own values and the ally side (seen in the menu); saving and codes by tests.
- [x] Behavior covered by focused tests (renderer, preview, codec).
- [x] Counted per-bar ceilings hold (deltas above).
- [x] Generators current; QOLLOCK and ShowRank layouts recomposed (`tools/doctor.js`), `tools/test.js --all` green (1,231).
- [x] Builds: v3 and QOLLOCK window editions, ShowRank.
- [x] In game, DX11 and Vulkan: the real build at 5 and 12 m (Infernus) and 5 m (Mo & Krill, Rem, Abrams, target dummy), left and right, V1, V2 and OLD, camera level to 85 degrees down and 30 up; a console check for `Parsing error`, `FATAL` and `Uncaught` (`tools/logscan.js` exits 0; installed pak hash recorded).

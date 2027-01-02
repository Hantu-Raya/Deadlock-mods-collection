# Code notes

Why the runtime scripts are the way they are. The scripts hold only short warnings (at most 2.5% comments, a gate checks it); the reasons are here, by script and function. Moved from the comments of 3.8.0-beta.12 on 2026-12-29 without testing them again: dates in the text say when something was seen in the game. Engine facts with their evidence are in [ENGINE](ENGINE.md).

## hp_colors_v3_renderer.js

### Canvas window (window edition)

- Plane: "logical css" = coordinates of the stock canvas, x 0..200, y 0..210. Window `{s, x, y}`: the picture covers x..x+200s, y..y+210s and is drawn moved by the whole-HP position. Rows from 206s (`USABLE_HEIGHT`) hold the marker.
- `s = 1 + code / SCALE_STEPS`. `HIDDEN_CODE` (63) draws nothing; `WIDEST_CODE` (32) is the largest scale a layout may use.
- Parts too far apart for one sharp window are drawn from regions of the canvas (`shaderWindow`).
- `CANVAS_WINDOW` is the only edition switch. `tools/stage-scripts.js --canvas-window` turns it on by replacing the exact declaration line; the default build ships no shader.
- `FRAME_PAD_X/Y` 800: how far window frames reach past the stock canvas (world.css, menu.css).
- `tools/lib/window-contract.js` reads the constants with a regex over `var A = 1, B = -2` declarations and compares them with `settings/window.json`.
- `REACH`: the farthest the window edition may place a hero part: every slider's end at the default bar size (HP text moves further on a larger bar). `UNIT_REACH` is smaller because a unit's number shares one window with its stock bar; a wider reach would blur both.
- Only badges are clamped to the reach (`heldBadge`): they follow the bar's size. `REACH` already holds the ends of all other sliders together (tests/reach.test.js).
- `partBoxes` uses fixed worst cases (longest name, five-digit HP with barrier text, eight stamina charges, one status line), never a measured width, live class or live count, so the window changes only with settings or side. `sample`: the menu preview's name and HP are short.
- `sampleBox` (menu preview): box of everything the sample shows, with the bar's stock middle. For an upright sample (a hero and his most status icons) every upright side counts, so switching sides does not move the camera.
- Text placement: a text is an anchor point, the share of its width left of that point, its tilt and the stock place (ox, oy) about which the engine turns an offset sharing a transform with the tilt. `nameText`/`readoutText` are asked by the plan (measured geometry) and `contentBox` (stock geometry, widest sizes), so the window always fits what is drawn. `readoutText` prefix is `hpText`, or `pulseReadout` while the low-health pulse resizes it; same label, so never both.
- `textSpot` insets by what the tilt adds (`tilted` areas only). The inset is negative for a steep text: its turned box is narrower than the text is long.
- `writtenSpot`: with `turns` it writes the held spot itself (the saved look) unless its drawn place is past the area, then what draws at the held place. `to`: shift into the part's region. `level`: the panel is not turned itself, so it gets the drawn place.
- With percent shown, the tilt turns the whole row and its translation; a shorter text turned about its middle sits elsewhere, hence boxes for narrowest and widest. A tilted name's place also depends on its unknown width.
- `drawnArea`: boxes fit the widest text, so a narrower tilted one can end past its box; texts are held there rather than cut.
- A unit with fewer HP rows carries its name lower: boxes cover both ends whatever the live count. Anchored badges rise with HP rows and one row may lower them: boxes for one row and the most.
- `fitOrigin`: smallest window showing the box; the centred origin moves only as far as needed.
- A unit moves by the marker alone at s = 1 while its number stays on the canvas, so nothing can touch its stock bar. The tilted-shake room is not part of that fit test, so a stock-sized layout keeps the stock window.
- A layout too much for any window keeps the bar: the bar is never what gets lost.
- `shaderWindow` returns: `left`/`top` stage margins, `marker` for the shader, `move` whole-HP position, `to` (part to its place in the canvas), `areas` (texts), `stretch` (squeezes the bar), `flat` (same layout without regions, for the preview). Unit bars keep the game's layout.
- A vertical side is always drawn in regions (only they follow the body); null when the parts fit no canvas. Only a vertical window depends on the hero, hence the memo key.
- `windowMemo`: a bar asks for its window on every paint; the settings object is new with every revision.
- Default edition (`stageWindow`): the stage itself moves, cut at the canvas like every position setting.
- `pictureOf` (preview): how far the whole-HP position moves the picture, framed canvas padding, whether the canvas moves with it, and what of a box is then visible.

### Regions

- The shader draws up to `REGIONS_MOST` canvas rectangles, each at its own screen place, so gaps between parts cost no canvas and the picture stays stock-sharp. Decided from settings alone. [ENGINE: first region is in front]
- `frontToBack`: null when no order of whole groups shows every touching pair as the canvas would (a badge between a bar and its number cannot be drawn from a group holding those two).
- `groupings`: one group, two, ... one each; always joins the two that waste least canvas while keeping an order. `alone` joins nothing but counts for the order. Neighbours in the order can always be joined, so it only stops early with `alone`.
- `packed`: lowest free corner first, tried in four orders.
- The damage shake turns the motion frame about its stock pivot one way only (0 to -strength degrees), so where a part swings depends on where it was put: `placeGroups` finds the room by placing again.
- A vertical bar and all its parts turn about the bar's top right corner on the screen (`drawn.pivot`, the reserved room in `placeGroups` too): no point of the bar rises above rest, so no extra room at the top. The vertical bar is always its own region.
- Only a lone bar can be squeezed sideways (the shader stretches it back), so one wider than the canvas is also tried apart from the rest (`regionsFor`).
- Parts in different modes never merge: no fewer groups than modes.
- Status icons get room for their strongest pulse where the canvas has it, never at the cost of sharpness. Above the row every icon needs it; at the sides only the first and last of six; below, 20 px are free (.HideName).
- Sizes: `CRITICAL_GROWTH` 1.2 = stock pre-transform-scale2d of a critical enemy's bars. `ICON_PULSE` 8: the strongest pulse of a 30 px icon (1.3 x 1.15) passes its row by 7.4. `REGION_GAP` 3: room for outlines, icon pulses, the sharp filter.
- Coordinates (`regionWindow`): layout place L draws at (L - region corner) * stretch + screen corner. The canvas is s times smaller than the layout (root ui-scale), so the region corner in the layout is its canvas corner * s. `body` marks a vertical window: regions carry modes and the marker carries the body.
- Regions are ordered front to back. The native number is the value label elsewhere in the tree; a vertical side also has the badge row. A text stays in its part's box; the rest of the region is shake room.
- Modes (`MODE_*`): 0 stays where it is. Any other value in a marker makes all of its regions one group that scales, leans and moves with the hero, so a marker is all 0 or has no 0; left and right also say on which side of him the bar stands.

### Marker

- Constants (canvas px): block 0's left edge, centre line, block size, blocks before the first region, blocks per region. All in settings/window.json.
- `markerColors`: four levels a channel, 6 bits a block, low bits red. Order: white and two greys (what the levels look like on this surface); head (regions - 1, scale code, version); a check over all that follows; body (HT, W, D, H; zeros unless vertical); ten blocks a region: screen corner, stretch, canvas corner and size, mode. Shader and tests decode the same layout.
- Body: block 7 = HT + `HEIGHT_BIAS`, then W, D and H / `BODY_STEP`. D tops out at 63.
- Screen corners range -1024..1023; a part past that (never at default sizes) ends there.
- A block is two canvas px at every scale. The layout ships the empty marker panel; every block is made when first needed.
- Write order: blocks first, so if one cannot be made nothing is written and the next tick retries. A region picture without its marker means nothing: a panel that lost blocks is rewritten (`checkMarker`, against the number of blocks made, or a lost active one would hide behind the collapsed spare ones), and on failure the player gets the game's bar. A window already written with enough blocks is not re-checked before painting.

### Window writer

- Not leased: every value written is explicit, so a released or recycled bar gets stock ones back. `windowHeld` mirrors the panels; a copy on the root outlives script reinclusion (start reads it back). Only a change writes.
- `clearWindow` (stock ui-scale, stage margins, no marker) ends every release, recycle, empty plan and disable. It also runs after a failed release or claim, so the overlay is not left shifted or scaled.
- The window is written in the same synchronous call as the paint, so no frame shows parts and marker apart.
- The direct children of the stock root live in an owned stage, which the window and whole-HP position move.

### Vertical bar (window edition)

- Laid out for a full-size panel, canvas css px; x = 100 is the hero's middle, `BODY_PANEL_Y` the panel's. The game hangs the panel 16 units over the head bone. One rule for every hero: the bar starts at the panel's middle (where the game has its own), ends `V_BAR_END` under it; the text stands above.
- The game shrinks the panel up close but not the body: the shader scales header and column (bar, ultimate, status effects) with the body from the head line (`V_HEAD` below the middle) and leans and moves them as one group.
- `HERO_BODIES`: `name:W:H`, sizes only, world units of build 6965. W = body half width, H = head line to ground (even). No hero has a place of its own; unlisted gets `UNKNOWN_BODY`; `""` is a unit without a hero class (target dummy, `DUMMY_BODY`).
- `V_SCALE_BODY` 110: the H whose bar keeps its set length (Abrams). `V_ULT_RISE`: bar top to ultimate middle. `V_CLEAR`: column to header. `V_ICON_GAP`: bar to status icons. `V_GRID_WIDEST`: the 2 x 2 block's widest px.
- `head`: the middle of everything over the bar (name, number, stamina, tags). It is the hero's middle, x = 100, for a body of `V_USUAL_BODY` half width; where a wider body moves the bar out, it goes out as far, so every part is as far from the bar on every hero (Bebop 10 px, Rat King 15, Mo & Krill 26 at the default gap).
- Fill box: native px 6 to 75 along the frame, 0.5 below its middle. OLD boxes start 6.5 below the frame's middle and grow away from the hero.
- `verticalLayout` is the only place for vertical positions, at full size. `live` = current rows (0 = none), middle (fill middle below frame, native px), icons, HP text size; without it the widest case.
- Head rule: the header (name, level, number, stamina, tags) ends at the head with the ultimate beside its middle. The bar's lower end stays; a longer bar takes the header up. The bar's own offset does not count.
- The drawn bar (fill box or OLD boxes, with outline) has the set length `tall`; the panel ends some native px further at both ends. Its lower end is at the same place on every hero.
- Tight space: the column moves out until the ultimate clears the number row and the bar clears the stamina bar (never wider than that row). Computed from sizes only so the shader's D and every paint agree; the player's offsets are his own. The stamina bar keeps the number's share of the row while the number is hidden.
- `verticalChars`: longest HP number the side's settings can show (five digits with barrier text, then the percent), so none is cut. `verticalRow`: badge (enemy levels only, when shown) and number as one row; `ems` = number advance in font sizes (digits 0.6, `NARROW_EMS` for punctuation). `USUAL_HP`: what column and stamina bar allow for.
- Above the name: bounty pill and Rejuvenator side by side, CRITICAL-type tags above them. `name.free`: how far a name may reach toward the ultimate; a longer one grows away (`nameShift`). Stamina `width/height` is one charge, `cap` all of them; more charges are drawn smaller. `bar.x/y` is the turned panel's middle. With Grow left or right the player has chosen the edge, so the name does not move for the ultimate.
- Status effects: beside the bar from its top, without a gap, as the game's row has none. `live.icons` is the css height the shown icons take at 100% (`readEffects`: layout height over ui-scale, so it does not change with our own scale, and icons the game keeps hidden take none). One line: as wide as the largest set icon, shrunk to the set bar length, never below the room one icon needs, so icons stand the same on every hero. The icons are laid out at the set size and shrunk as a picture (`preTransformScale2d`, about the box's middle, moved back by `inX`/`inY`): a smaller ui-scale changes the whole-pixel icon heights we read, and three icons twitched between 89, 90 and 91 (live, 2027-01-02). A new icon waits for its layout with a height of 0: the last one stands. 2 x 2 (`verticalStatusLayout` grid): as wide as the two largest set icons plus 1 px against a rounded wrap, as high as wide; a third row shrinks it.
- One OLD row puts the ultimate nearest the hero, four furthest; the menu sample has one.
- `verticalBoxes`: widest each part can be, with its region mode; `sample` = the menu sample's icon count, without tags.
- Turning the bar: the fill runs bottom to top; the turn also turns the translation, so it is written turned back. Upright name is level, at the stock margin-top's 45. `weight` (0 grows right, 0.5 both ways, 1 left): the share of a text's width before its spot; the row and the name hang on that edge of the canvas, so their width need not be known. `row.x` leaves out the outline's room, so number and name end at the same line for the same offset. Upright labels keep outline room on all sides and take it back only between each other. Stamina charges (2 px margins) never pass the number row's width. Tilt does not apply to an upright HP number.
- Number and level badge share the readout row: number inserted first, badge before it.
- Only the window edition can draw an upright bar. Without HP number, the game's own number goes under the badge's row where ours would be.

### Surface (STAGE / WINDOW adapters)

- One interface, one adapter per edition: how far a part may go, how the picture moves, where it ends up. A part comes in where its settings ask and leaves where the surface can show it, within the drawn window's `reach`.
- STAGE: the game cuts at the canvas, which most parts may be pushed past. A unit's HP number stays on the canvas and on the moved stage.
- A panel above its parent's top edge is never shown, so without window frames the HP row and status row never move up past their place. The bounty pill stays inside the bar canvas (outside the parent's rect = not shown).
- WINDOW: every movable part stays whole inside the reach.

### Native-layer quirks

- `UNIT_ROW_PAD` 300 exceeds the largest turned offset hypot(200, 210), so the label always overlaps the readout row. UnitStatus ui-scale: neutral 0.8..1, objective 1..1.8.
- UnitStatus's 40 css box would not draw a number wholly outside it [ENGINE: child outside parent]: the readout row rebuilds that box at the unit's ui-scale and reaches past it, so offset 0 is the stock place and the bar is untouched. Frames above the row stay the whole stage (window edition: the quad). No slider end may lose the number.
- Unit HP number: "Always show" is a root class (world.css keeps unkillable hidden); a custom spot replaces stock rotateZ(-3deg), so offsets 0 and tilt -3 match stock. A label's size is measured, estimated while collapsed, capped at twice the estimate. The motion frame draws above the bar.
- Flow and vertical alignment of that row come from a class (world.css): aliases cannot be cleared from a lease. Horizontal alignment is leased, because a released hero's 'right' stays inline and would beat the class.
- Unit bars are never reparented into the motion frame: stock layout, ui-scale and motion stay; only colors are set. Camps and objectives have their own HP number options.
- Bar size is `uiScale`, not `pre-transform-scale2d`, which draws at stock size and stretches, blurring health lines and wide bar ends. ui-scale lays out from the top centre; a shift keeps the bar's centre. Sampled sizes give the unscaled layout back (margins are in parent css and the bar is centred across the stack, so centre x and top stay).
- A mask cannot be cancelled: V2 masks (`original` style, restored by one root class) sit on the primary container only while unoutlined. OLD draws 100-HP boxes once the line total is known (128 boxes cover the 50-line maximum).
- Lines: the engine draws floor(total/250) `#UnitHealthbarLines` children at 250k/total (max 50), so the last gives the HP+shield total. New lines report FLT_MAX until laid: prefer the inline percent.
- The engine deletes leased panels (those children, as the total drops) and calls on them throw: drop leases, rediscover next tick. Live-panel failures still throw. [ENGINE: health-layer lifetime]
- Layout offsets lag a scale or frame change by one pass (`holdGeometry`, `settleGeometry`).
- Opacity-0 (fading) panels report width 0: keep the last laid size; a never-laid panel reports 0 and waits. Before first layout the chain measures 0, so a hero bar is placed by the stock layout and the first paint is right. A never-laid row or name waits to be translated. An unlaid inner under OLD boxes (opacity 0) still has the fill's percent clip.
- Live clips carry padding (`"rect( 0.0%, 86.6%, 100.0%, 0.0%) "`).
- Layer visibility can change without the live clip changing.
- `client.dll` puts `hero_<name>` on the overlay's parent. Read for vertical bars only: a known name costs one class read a check; an unknown one is scanned at first, then every fifth check; a lost class means the panel was reused.
- Stamina: the game shows charges only after a dash (stock `.StaminaRecentlyUsed .StaminaPip`), class set on an ancestor (container, then window root; once one shows it, only that one is read). Low stamina counts only `.StaminaPip.PipEmpty`, what the game draws.
- Inline styles cannot use stylesheet macros (`offBlack` throws): `#10130D` is offBlack. `""` clears a captured native inline color while CSS owns state.
- The game writes the player's own enemy color (a game setting) inline on `#name` when a unit becomes an enemy; we record it as stock and give it back. Known gap: a bar that turns from friend to enemy while we already hold a record (a team change in hero testing) gets the stylesheet's red after our name color is switched on and off.
- Native line/stamina-icon identity classes are fixed for a panel's lifetime; depletion classes are live (CSS for shapes, polled for arrows).
- The status-effect row moves as a whole: one icon moved below its row is clipped. A line wider than six icons of the largest set size is scaled about its centre into that width (window edition). The game's row is as wide as the icons that take room, so hidden ones drop out. A column (hp_colors_v3_status.css classes) takes width/height in its own ui-scale.
- Status icon sizes: hp_colors_v3_status.css (via citadel_status_effect.xml and the Escape menu) scales icons by class; the script only sets root classes, never reads or writes an icon. Letters A..H pair by index with `abilities.vdata` m_strSmallIconCssClass (a test pins it).
- Status labels (CRITICAL, ASSASSINATE, UNKILLABLE): an owned full-canvas anchor moves, not the animated tag; at zero offsets and outside regions the native panel is untouched. Labels and anchors are looked up by id among the stage's direct children.
- Pickups are native StatusEffect panels (3 s cadence); clips and images stay engine-owned, size and gaps stay the game's (`pickupSize`/`pickupSpacing` size only top-bar icons). Stock CooldownOverlay is blank for pickups: the border art is given as a full track under the engine-clipped ring.
- Ult: the kill streak flame is drawn for a 20 px badge and the upright badge is smaller, so it scales; the ring is already a share of its badge. The flame is wider than its badge, and a child wider than its parent starts at the parent's left edge under `horizontal-align: center`, so world.css centres it with a left margin (-6 px, upright -8 px; beta 17 showed it 8 px off and cut by its region).
- Kill bounty pill: size via ui-scale (sharp), grows down from its top centre, tilt about its centre. Preview sample bounty: solo kill at 16:00, no comeback, enemy samples only.
- Shake: one root class swaps the motion frame's keyframes; strength 3 is the native wiggle (no class). Unit bars keep native motion.
- Upright shake of the tags, rejuvenator and bounty (`SWINGING_UPRIGHT`, `anchorAt`): the keyframes own `transform`, so their anchors move by `position` and a label's tilt is `pre-transform-rotate2d` on the label, which turns about its panel's middle (the anchor adds the difference to its text's middle). The stock tags stay still on a horizontal bar. On a vertical bar the stamina moves into its own full-canvas anchor (`HPColorsV3StaminaAnchor`) that is placed by `position` and shakes like the others. Stamina tilt is `pre-transform-rotate2d` too, so the offset in `transform` stays level; it turns the container about its middle, which lies 12 px above the pips' (stock `.StaminaPip` margins 25 px above, 1 px below), so `staminaTurnShift` moves the pips back (yesdaddy, beta 18).
- Neutral bars show only bar and damage delta (follows enemy side). Deferred damage (Shiv Bloodletting, Nurse Vapors): stock wash rgb(232, 127, 61) on every side.

### Style leases

- Ledger keys: a property name, `@parent` (reparent), `@class:<name>` (class toggle).
- Clear with null: `""` fails to parse for some properties (textShadow). Shorthand-backed longhands clear the shorthand and rewrite the siblings.
- `uiScale`: a value written on release would override the smaller scale the game gives trooper bars.
- `borderColor` is an alias of `border`; clearing it alone throws. `backgroundSize` is a layer alias of `backgroundImage`: clearing it alone throws and the read-back is not writable, so the layer is cleared whole. Owners write the layer together or own no image. With inline longhands `backgroundImage` reads back as the whole layer; only the image is writable.
- `EXPLICIT_STOCK`: released with values, not null. A null clear leaves a moved `#name` aligned in game; `horizontalAlign` cannot be cleared alone, so the HP row gets its stylesheet value (world.css, menu.css). A newly leased property needs an entry unless a null clear is proven (tests/canvas-window.test.js).
- A native setter may change the panel then throw: `restore()`/`claim()` forget `owner.value` before each call so the next paint rewrites. A pending lease is kept.
- `target = { root, parts, ledger, settle, rediscover }`.
- `applyTo` keeps module-level scratch (no per-paint allocation, never re-enters). The ledger index lasts until the ledger changes; owners are stamped from a random base so an older script's stamps never match.
- Leases are validated at the carrier check, not per property per paint; an invalid planned part outside the ledger makes the paint unclean, so it is retried.
- `stateVersion` covers what `applyTo` reads besides the plan (panel cache, ledger, root, settings). Unclean paints are not recorded; ownerless panels are re-read before a skip.
- Owned labels have no stock text to restore: written on change; a hidden pill keeps its last text.
- The `nameBase` max-width (fallback 170) is read once, at the first geometry sample, before ownership; a lease pending from an earlier instance holds the stock value, the inline style then being our own write.
- The debug build's log lines for races and rollbacks print the ledger part and panel (`annotate`).

### OLD boxes (BAR STYLE OLD)

- 10 boxes a row (1,000 HP), rows grow up, over four compress; layers clip rows like the engine's HP layers. Boxes are our own children, so write-only caches replace the ledger. `PIP_ROW_PX` is world.css. Over `flip` rows stack the other way (upright bar on the hero's right).
- A layer's rows are made on first use; each box keeps its column. Percent rows move only when the row count changes; rims place their px rows. Rims are solid px backers (box +/- thickness) under empty boxes, rewritten only on row-count change. The kill marker is a tick inside the box holding the threshold HP.
- A lost cache (reinclusion) must not leave a second set of boxes.
- Fractions are raw engine values times the line total, never shield-corrected health; HP snaps to 0.1 so clip float dust cannot light a box. `layerSpan` returns [left, right] fractions or null; spans are rounded to 1e-6.
- Only this primary's grid: a recycled primary keeps its own inactive.
- Anchored level/ult badges follow the grid's vertical centre. `badgeLift`: null without boxes (stock place); at default offsets badges sit at the middle of the visible boxes and the ultimate ends 1 px before the first; rows count as compressed over four; under the lowest boxes lie the grid's 2.5 px margin and its row gap (a fifth of the row).
- OLD releases line color/opacity (fallback gaps and boxes have their own look) and plans no line washes, so it skips the per-tick line recount.
- BAR STYLE is hero-only, so unit bars never sample the line total.

### Driver, ticks, lifecycle

- The file is evaluated once per health bar: tables are flat constants, `headerRe`, `heroTable`, preview vocabulary are built on first use.
- Polling: the game has no change event for panel classes or layout. `STAMINA_IDLE_CHARGES`: idle stamina reads stretch by (charges + 1) / 3.5 beyond the six-charge rate. `EFFECTS_IDLE_EVERY`: idle ticks between icon counts (200/s budget), and at once on waking.
- Only health/layer and bound-row extent signatures run at 0.15 s; geometry refreshes at 1.5 s plus one settling sample after a layout write. Low stamina follows the bar: every active tick, every other idle tick. The row height and inner width are re-read only when row/fill width, panel, settings or geometry sample changed. `probe()` already signs the input; only changed layer visibility re-signs. OLD total and feedback layers are read on paints, and any change moves the idle probe.
- `REQUEST_DELAYS`: start() sends the first request; delay 0 retries next frame if it could not.
- A failing read backs off to the dormant period: no fast arrival polling, nothing hidden. A pending stock lease survives; the next cold tick retries.
- `needsTick`: with the master off, nothing leased, no window held and nothing to rediscover the tick schedules nothing, and only a config message (or a timer fact that changes) wakes the bar. A deleted overlay is noticed at the next config message, so `onConfig` tears down on an invalid root.
- `invalidate` scopes: `facts` forces repaint; `probe` forgets the probe signature; `painted` is probe without repaint (lease release); `geometry` drops sampled geometry. Change events only.
- A cancelled or replaced callback delivered late fails the generation/ticket check before touching the job slot.
- The wall clock can be set back (time sync). `elapsed` counts a time in the future as long ago, so no gate waits the step out; `legacyTick` in the HUD does the same.
- `setTimerFacts` fast path: timer-only changes reuse the last health/layout facts (no second geometry poll, no shift of the 0.15 s scheduler) and keep the applied plan as the next tick's memo; `memoKey` leaves timer facts out and is shared by both paint paths.
- World timers view: one shared object with lazy getters. `barName` is upper-cased, `""` while unreadable or a {localization} token; `ultReadyVisible` null when the panel is gone; `pickups` is as of the last reconcile.
- Low stamina needs Custom stamina color; threshold 0 is off. Arrows always read charge states; shapes only for low stamina (CSS owns depletion). The structure walk runs every 3 s or at once when a read pip is gone; a new pip tree or low stamina just turned on reads all states at once so the first paint is right.
- Status line width follows every active tick. A replaced effects row (whole-row move target) is adopted on the 3 s pass.

### Classification and arrival

- `UNIT_TYPES`: first match wins, so a boss that is also a building keeps its own type. `neutral_vault` and `boss_tier3` (patron) have no floating HP bar and belong to no type. Boss kinds (objectives + midboss) on a player: never owned. A neutral camp uses the enemy side's config.
- A player's four nonneutral NPC tags never change ownership. Dormant bars probe kind tags every fifth check: late facts wake within 5 s, closed gates pay no extra calls (1 s player wake stays). With no open gate for a relation, kind cannot change ownership. Only objectives have a gate among other NPC kinds. Closed unit gates need no team, spectator or critical probes; relation and kind are still rechecked each second so a recycled bar wakes.
- `classifyWith` is pure over a class predicate so the preview classifies like world bars.
- Arrival: an overlay without its classes (fresh or recycled) is re-checked fast for `HIDE_MS`, drawing nothing (window edition, some side moved), then stock picture and normal polling. `gaveUp`: the grace passed without classes (dummy, pickup, spectated bar); not granted again until classified. An overlay newly taken by a hero gets the grace again. The first settings open a window too.
- A moved hero bar may be handed to another side or kind (neutrals keep enemy/friend): two class reads a tick notice it before the 1 s carrier check, each on the panel that last carried the class. A side holds if its tag is there and the other is not. Heroes skip the other tag's read (idle budget). A unit bar watches the tag it was classified by, and an objective its side. A vertical bar's hero class is part of who it is.

### Config, state, lifecycle

- Painter-visible state is shared with the menu preview: keyed by panel (WeakMap) or reset per painter, never by the world carrier; `classReads` resets only in `checkCarriers`.
- Show bounds is session-only view state beside the settings, never in them; only customized bars outline.
- Outlives the IIFE: `$.HPColorsV3RendererAuthority` (epoch floor, retired epochs), `root.HPColorsV3StockLedger`, `grid.HPColorsV3PipState`, the previous instance (stopped first). Never evict retired epochs: that reopens replay.
- `acceptsConfig` shares its rule with hp_colors_v3_timers_hud.js: keep the revision floor, refuse retired epochs; a restarted consumer may hydrate the current revision once, never an older one. The envelope is accepted in one place; consume the shared `accepted` record at once.
- The publisher owns the envelope header; other messages stay opaque even if a player name has the magic. Only a config message reads panel validity.
- `unaffected`: shared settings, own side (neutral reads enemy) and the other side's objective switch (classification reads both); unchanged sections are the same object. The running tick then only moves its key, so a revision alone does not repaint. `moves` holds every side, so every accepted configuration clears it.
- Teardown (also start's first step): stop scheduling, release panels (`checkCarriers` before `resetCache`), report "stopped", release the relay; release is guarded so native races cannot block cancellation or reinclusion.
- The stock-write ledger persists across stop/restart and reinclusion, not across dead roots. start() asks for config at once: with a synchronous relay an overlay with classes paints before its first frame. [ENGINE: not proven in game]

### Registry and preview

- `PART_DATA` row number = position, grouped by discovery step. `DISCOVER_READY` rows are checked first; `lineageValid` walks chain, optional, then valid-guarded rows; published `lin/ready/accessory` are positions in these lists. `findPart`: `held` supplies parents found so far.
- `LABEL_ANCHOR_KEY` etc. are in `STATUS_LABELS` order; `LABEL_BOXES` = stock places for the window union. `pickupClasses` are in bit order (class marks the icon; sample name builds preview ids and glyph). Plan keys in `derived` name lists of panels.
- `emptyPickups`/next-cache literals name every key to keep one object shape. Allocation and feedback belong to the primary inner, never UnitShieldbar.
- BAR FACTS (level number, stamina, pickups, ultimate timer, kill bounty, OLD signal, line children, status effect count): a new one gets its rule there, its line in `readFacts` and its read in the world's reconcile or tick. `preview-gathers-the-world-bars-facts.property` compares every Fact of both and fails on one it never varies. The differences it allows: the preview names its hero in the view; its row holds six icons at most, so it never measures a row; the world keeps the last level, stamina and icon count no rule wants, which nothing draws. Unit number framing (`g.unit`) is geometry, and only the world measures it.
- BAR FACTS: the world bar keeps its own timing, caches and part discovery and calls one rule and one reader a Fact; `createPainter` calls them all at once through `readFacts`, into `parts` where `probeInput` reads them (the OLD signal goes on the probe input itself). Its `source` is what the world bar gets from elsewhere: the timer facts (`pickupAllowed`, `ultimateAngle`, `bounty`), the ultimate art's id prefix and `longRow`.
- `readStamina`'s `held(read)`: the charge states of a low bar the caller has kept current for these pips, if any. `effectsWanted`: a vertical bar's column takes every icon; a row only matters when it can hold more than six (`longRow`).
- The ultimate and bounty rules skip the master switch: with HP Colors off the preview still builds the (collapsed) ultimate art. Nothing shows.
- `createPainter(canvas, parts, sample)`: caller supplies parts keys; `sample = { idPrefix, pickupAllowed, ultimateAngle, bounty, longRow, mirror }` (its stand-in for the timer facts, and whether its status row can pass six icons); `paint()` returns `{ facts, plan, writes, settle, painted, reason: off|unlaid|painted|unstyled }`. No world state, timers or listeners. The mirror is a preview-only replica: clip stays the signal; the same ledger owns colour/pulse and alias release. Only the preview's canvas is asked for the window class (the world root records what the window writer left). With the window class on `host`, frames span the padded quad.
- Inclusion only exports; `world_boot` starts the loop. `parts`/`statusScales`/`pickupKinds` are built on first read; `defaults` is read by tests only.

### Stock numbers and small placement rules

- `DEFAULT_*` are the schema defaults the planner compares against to see whether a row is still stock (tests/renderer-paint.test.js pins them).
- `STOCK_*` come from the game's unit-status panel (vendor/unit_status_v2.css): bar fill extent 79 x 18; canvas 200 x 210 when the live one reports 0; accessory centre line and padding; `STOCK_MOTION_ORIGIN` is the shake transform-origin numerator (percent of canvas height * 100), the pivot `PIVOT_X/Y`; `#name` max-width fallback 170. `ADOPTED_BAR_X/Y` is the stock hero bar centre in the motion frame; `STOCK_LEVEL/ULT` have height 0, so `y` is the centre.
- Extents: the bar reaches sideways, down and up (OLD rows stack upward); badge extents are (left, top, right, bottom) around centre, the kill streak flame hangs on the ultimate; `staminaExtent` is eight charges' half width and lower end (67 covers a hidden name); `largestIcons` counts a stock icon as 1; `include` rotates a part about its own centre.
- OLD rows grow up from the bar; the first keeps the native name spot. The default bar offset (-3.8) leaves the status row in place. A status label keeps its native place while its own offsets are 0; the ultimate badge until something moves it. `badgeCentre` uses the badge's native bounds and the bar's native width and centre height. `bountyMove` returns the pill's centre from canvas centre and its upper edge.
- Names: customized ones are level by CSS (`.WindowRoot #name`), NAME TILT rotates after the offset; label box and text grow the same way (stock `#name` centres both).
- HP number: an unknown team falls back to the bar colors; until health is known the number shows instead of the percent; the outline is drawn inside the label (room on every side); tilt rotates the adopted label only (0 stays level by CSS), except with the percent, where the row turns; the gap after the number scales with the font. The original game label stays in `InfoHealthContainer` (native show/fade) with the compact frame's 65 px top and centred width compensated.
- `teamColor` is "" for an unknown team so callers fall back; `ownUnit` is null while a camp or building type follows all camps / all objectives. The preview names a sample hero.

## hp_colors_v3_menu.js

### State, settings, publishing
- `conditionDraft`: strings are immutable snapshots, so later edits cannot alias an Undo record.
- Show bounds and colorblind view are not settings: no Undo step, store commit or code. Show bounds is kept on the top panel until the game restarts.
- Colorblind view drives full-screen convars (one weight per type) that are not archived (0 each game, no read-back). It is saved in the bundle and resent once per game; a game that already has a choice keeps it.
- `shownSide` mirrors the `HPC3SideAlly` class on the host; a reincluded menu inherits it.
- A reincluded menu inherits the retired instance's settings and route key (no cross-context cache: no `GameUI`), so a reload does not re-route over a hand-applied preset.
- Menu publisher `retire`: the HUD painter is retired first: its jobs have no generation check of their own.
- `send()` adds `showBounds` only while on: the default message is exactly the settings envelope.
- The preview follows edits while the save load still holds publication back. Nothing toggles before the first publication.
- A repeated world request for the same revision needs no preview or HUD repaint.
- The wall clock can be set back (time sync): the menu's publish throttles, identity discovery and the storage retry treat a far-future time as due. A config rebuilt under the same epoch continues its revision, or bars ignore it.
- Independently valid threshold rules may cross: `low < high` is re-enforced on the result.
- A new revision means some control's value changed: only control rows are compared, and every settings key has one.
- While the condition dialog is open every ability slot is read, so HUD-style outlines show live tiers.
- The HUD painter is refreshed during a pending cold load to release a previous context's wash.

### Identity and hero routing
- Identity watch, HudPainter and ShieldLane touch no menu panel. `hpc3_legacy_shield`: "1" owned, "2" released.
- Routing waits while a gesture, picker, condition editor or confirm dialog is open (closers call `resumeHeroRoute()`), and while a text field has focus, because applying rewrites half-typed text.
- The 1 s watch never copies the preset library unless the route calls for it, including when the store refuses preset edits.
- A new phase routes again even to the same hero and preset; the first phase after boot keeps the inherited key.

### Controls and rows
- Stock colour-slider ramp has black/white end caps; hex and picker values are never quantized.
- Lowercase `fill` is a stock selector (`.SecondaryButton.light.fill`); not proven unused, so kept.
- Native slider thumb children are not guaranteed at first boot (or in the VM).
- Only the window edition can stand a bar upright; the standard edition draws every bar horizontal, whatever a preset says.
- HP type picks one of two slider sets: an ability rule that switches it must keep both sets editable.
- A shared row is usable when either side qualifies and reports the side missing the least.
- A greyed row keeps its value. A condition rule alone shows the reset control (the way to remove it from a default-valued row). Reset with a rule resets value and rule as one Undo step.
- Keyboard slider steps may get no release event; focus loss completes the edit.
- The pre-edit snapshot copies the preset bundle, so it is built only when the edit records its own Undo step.
- Only explicit menu edits shake the preview sample; hydration, routing and Undo do not.
- Cancelling the picker over a dropped gesture publish must still publish: the dropped one may have held the restored value.

### Pages, search, NEW tab
- The `HPC3Open` class on the host is the only open state; read live. The `Searching` root class (not a JS flag) survives reinclusion.
- Filtering changes every row's geometry: scroll to the result headers, not a stale row offset.
- Hosted supporters strip: `SetIgnoreCursor` is optional and must not stop `SetURL`.
- NEW tab: no setting, Undo or code. Dismissals live in bundle `newsDismissed` (session only without a loaded store or on a refused save, and they survive reinclusion). Items also leave after `NEWS_DAYS`.
- The saved dismissal list is bounded and keeps only ids still in the news list. A boot still retrying a missing control reads it itself.
- The pressed X collapses with its item: focus goes to the next item, else the NEW tab.
- The other side's column is collapsed, so news targets a shared or current-side group.
- Collapsed pages keep stale heights (hence the multi-frame scroll).

### Updates, dialogs, clipboard
- Update notice: once per game session, after the fade-in, only while no dialog, picker or drag is active. Betas are never announced; a beta is older than its own release.
- "!" badge is checked when the Escape menu opens (`.ShowEscapeMenu` on `#Hud`); badge and notice share one request.
- DOWNLOAD: QOLLOCK is named by `$.HPColorsV3Build` (set by its bridge script, which loads after the menu, so it is read when the notice shows); ShowRank is detected by its party bridge panel; else normal. A build with no listed page gets no link. Only the mod's GameBanana page passes `store.isDownloadUrl`.
- `DIALOGS` entry fields: `isOpen`/`forget` = state and how to drop it (else the panel's `Open` class is the state); `focus` = opener to refocus; `closes` = closed before opening; `holdsRoute` = hero change waits; `quiet` = never busy; `close`/`escape` = extra work; `buttons` = leave like Escape. Closing refocuses only if it was open.

### Presets, bundles, codes
- Storage owns preset records; the menu owns only bounded presentation and keeps no copy of the applied preset.
- Preset list reconciles by id to keep scroll, tile and focus. The first All Heroes user preset hides the baked default. SAVE NEW's preset becomes the applied one.
- REPLACE ALL keeps this player's `newsDismissed` and `colorblind`, drops earlier Undo steps and leaves one restoring previous settings and rules (no preset) with the new hero routing.
- The code, not the paste box, decides what IMPORT does (settings applies, bundle appends). If both kinds fail, the first non-"wrong box" error is reported.
- A store warning written during import (e.g. newer-version code) is kept.
- Partial fake stores in tests rely on the `storeReady(method)` guards.

## hp_colors_v3_preview.js
- The sample is painted by the world renderer's own chain. Unlaid geometry polls at 4 Hz only while open.
- Unit camera: 57 px above, 26 below, 32.5 left, 10 right measured around the bar; zoom only goes down from 2x. `menu.test.js` checks the stage box.
- Canvas is centred by margins: a transformed root would clip noclip children.
- HERO stage is the live SHOW BOUNDS box (284x298 inner, 200x210 world canvas, k = 1.42). Scene-window white opacity-brush clips the render; `icon_mask03` vignettes.
- Above `HERO_ZOOM_WIDTH` px of bar width the camera pulls back by `HERO_ZOOM_WIDTH / width` about (142, 149.1) and the model scales with it.
- The camera never slides: the hero in the middle shows where a part is; a slide made a moved bar and a moved whole HP look the same (tester, 3.8.0-beta.2).
- Without the shader the game cuts at the canvas, so only what stays on it counts and HERO keeps 1:1. A framed window-edition canvas is padded; margins give the padding back.
- The scene panel scales by layout size/margins, not a transform (transform unproven on a scene render). Retire/rebind hands the model back at 1:1.
- Panorama reads `uiScale` back as "176.0% 176.0% 176.0%": compare with what was last written.
- Never retain panel topology or validity across paints.
- Critical health (client.dll `IsHealthCritical`): `health/max <= RemapValClamped(max, 1000, 2750, .20, .10)`, from Hero VData constructor defaults (heroes.vdata does not override).
- `citadel_unit_status_show_critical_state` defaults true on the descendant root.
- Sample mimics stock: delta layer spans new to previous HP on damage, healing old to new (fill held at old); `HasHealth` marks shown layers so BAR STYLE OLD mirrors them; stock UpdateTickBar draws a line per 250 HP, every fourth large, including max.
- Play changes only step targets; stock transitions/keyframes interpolate. Cancelling play also ends the edit-shake; a pending repaint must survive the cancel.
- A status is not active on the sample: show only the edited label, never synthesize gameplay classes.
- A still-valid pane of an older root is not "attached". Missing sample parts mark the pane unavailable.
- SHOW BOUNDS and sample team are session only; sides are Sapphire (enemy) and Amber (ally).

## hp_colors_v3_bridge.js
- `hpv3_config_request` carries every relayed message. The hidden `seq` makes texts unique, so the repeat check drops only re-fired activations.
- Each consumer caps sizes with its own literals: hud and menu layouts do not include this script.
- `hooks` is copy-on-write: unsubscribing during emit affects the next emit only.
- The world's one `ClientUI_FireOutput` listener (the renderer's) passes non-config messages to `emit`; subscribers filter by magic. The dialog consumes its own output.

## hp_colors_v3_world_boot.js
- `HPColorsV3Timers` is not required: it subscribes to the renderer.

## Storage, codec, HUD and timers

### Merge and persistence (storage)

- `sameData`: two saves are the same data when key order differs (another window or the codec builds objects in its own order), and a key set to `undefined` counts as absent.
- `stored`: compares bundles as a load would rebuild them (rule colors upper-cased, numbers on their steps), so an acknowledged draft equals the record it wrote.
- `keyUnion`: keys are old ones then new own ones (ids like `__proto__` count), so each preset is compared once.
- `yieldLanded`: our record is in `.prev` and current is no longer the record our write was conditional on (kept with each unacknowledged commit; an undo's own bytes can already sit in `.prev`), and our record was not that same record (a write that changes nothing leaves no trace), so it was current and whoever replaced it had read it. It cannot be told from a lost write, and is written again, if the other writer put that exact record back or wrote twice or more (`.prev` is one deep). The reverse also cannot: the other writer saved exactly our record and changed it before our lost write, which then counts as landed. Its setting edits count as delivered and are retired as an acknowledged write's are; later touches stay; presets and metadata keep the conservative overlap check.
- `mergeDraft`: before the first load ability conditions merge per cell like settings; after it, rules are one metadata key under the two-writer policy (ADR 0002).
- `mergeRuleCells`: rules stay an outstanding local edit only while they differ from what was just read.
- `preloadRules` / `preloadAllRules`: track ability-condition cells edited before the first load (cell to edit token); a settings import then supplies all of them.
- `unavailable` (persistence): a pending draft, or a save never loaded, is retried every 60 s; a panel that cannot navigate never loads.
- `validBundle`: returns the encoded record of a bundle that fits one save, or "" after reporting why not, and `flush` reuses it (`pendingRecord`) so the bundle is not encoded twice.

### Hosted store page protocol (storage)

- `send` / `exchangeMessage`: the request is the URL fragment `encodeURIComponent(JSON.stringify(request))`; `i` is unique per exchange and `r` names one read or write.
- `onReady`: ready requires our latest hello id, the page version, the exact HTTPS document URL (only the fragment may vary) and both `vkeys` and `cas` capabilities.
- `bridgeGeneration` / `INSTANCE`: request ids never repeat across incarnations, so a stale page read or a late reply to a retired bridge cannot match new work.
- `onUrl`: only our HTTPS page proves the browser accepted a navigation; a blank "created" event must not cancel the renavigate retry.
- `readKey`: a timed-out read is asked once more under a fresh id, because one slow reply at game start would otherwise block saving for the whole process.
- `latest`: pages that list the `latest` capability answer `lv` with the newest released version from the hosted `latest.json`; an older page cannot, so `pump` reports unsupported without sending.
- `isDownloadUrl`: the link opens in the external browser, so only the mod's own GameBanana page passes (a hacked manifest must not redirect); the menu uses the same test.

### Store facade and reinclusion (storage)

- File header: include order is settings, codec, storage, and collaborators are read at call time because tests and a reincluded script replace them whole.
- `menuApi`: `hp_colors_v3_menu.js`'s api carries every member called; it is null before attach and after retire, and the callers that can run then check it.
- `attachTo`: the status callbacks go through `menuApi` because the menu may be reincluded onto the same root after the controller started.
- `retire` / handoff: the previous incarnation stops writing and answering and hands over everything a reload must not lose; late callbacks see a stopped controller. A storage-only reinclusion has no menu boot, so it reattaches at once.
- `commitConfig`: the applied custom preset follows every edit; the baked Default never changes.
- `appliedPreset`: the applied preset lives only here ("" for none, the reserved id for the baked Default, plus whether hero routing chose it); a source the library no longer holds counts as none.
- `applyPreset`: an open edit is finished on the preset it was made in before another is applied (hero routing waits for it), and only heroes this build knows count for `sourceWasMapped`.
- `getRoute`: hero routing reads only the route each settled second, so the preset library is not copied.
- `importSettingsCode`: the store owns an import's one commit (a changed import commits through the menu edit, an equal one here); a retired menu that refuses the edit commits nothing.
- `latestRelease`: the update check is advisory and never touches settings or saves.

### Record format and share codes (codec)

- File header: `codec` reads the settings contract when it loads; `storage` and the menu read `$.HPColorsV3Codec.RECORD` and `SAVE_TOO_LARGE` at call time, and `RECORD` is the only owner of the limits.
- `UPGRADE_STEPS`: a default change bumps `recordVersion` and adds an upgrade step that keeps the old value of absent slots, and changed defaults are then always emitted. Slot-only additions adopt the shipped default.
- `copyJson` / `clone` (codec; the menu and storage call it): equals `JSON.parse(JSON.stringify(x))` without the text round trip, using JSON's own prototypes (they differ only when JSON is another realm's). Undefined or function top values, and values too deep to recurse, take the text path.
- `tables`: slot and control lookups are built once per contract table and the first match wins.
- `encode`: older JSON engines can leave lone UTF-16 surrogates unescaped, so they are escaped to stop UTF-8 encoding failing.
- `frame`: from `compactFromVersion` 6 the wire drops the pair brackets; runtime diffs and v1-5 records stay pairs.
- `sparse`: rounds on a one-level scratch copy so the caller's settings are not written.
- `expand`: an unknown slot is an error unless the record is newer, a retired slot is always skipped and a bad value is skipped only when newer. If cross-field rules reject a newer combination, compatible fields are kept and deferred ones retried, so threshold pairs are not rejected by application order.
- `retired` / `classify`: a removed setting's slots (`record.json` `retiredSlots`) are skipped in older records and never written; newer records skip that check.
- `futureEntry`: a record counts as newer-written when a slot is unknown here, or its value is rejected but of a plausible type.
- `sparseRules` / `expandRules`: ability rules use generated setting-cell slots and travel as sparse quadruples; a removed setting's cell is skipped, and a newer record's unknown cell is skipped after failing validation.
- `validateHeroRoutes`: hero keys come from game data, not the record version, so an unknown key (a newer game's hero or one gone from the catalog) is kept and never applied. `sourceWasMapped` may come with a null source but never with a missing one.
- `bundleRecord`: `newsDismissed` and `colorblind` are personal and stay out of shared bundle codes.
- `sharedBundle`: a pasted bundle keeps only the fields this build reads (preset names up to 48 characters, trimmed; for the baked Default only hidden state, name override and next user preset number), while the player's own save keeps unknown fields so a newer build's data survives.
- `pastedCode`: only the first code of a chat or web copy is kept (labels, quotes, line breaks, zero-width characters); the HPC3 checksum still rejects damage, and a v2 code (HPCR2, HPCRP1) gets its own message. Base64url never contains "." or whitespace, so a later "HPC3." starts another code.
- `classifyRecord`: a correctly framed save from a newer build is "newer", not corrupt.

### Own HUD health bar (hud)

- File header: the script loads before the menu script, which creates one painter per menu instance; `env.root()` is the menu root (the HUD is found from it) and `env.hero()` is the local hero key, "" while unknown.
- `show`: `HUD_KEYS` lists the settings that HUD work reads; a publish that changes none of them leaves the HUD alone. Only this menu writes the bar's wash.
- `show` / `paintHud`: OFF writes white because a cleared wash waits for a health update; HP Colors off, loading or an unknown team release with null. A refused release is retried by the watch.
- `retire`: cancels timers only; inline styles stay and the next context takes them over (the `hpc3_legacy_shield` attribute marks what it finds).
- `hudRoot`: does not use a top-panel shortcut, because the extra `IsValid` call is counted by the operation audit.
- `recoverHud`: QOLLOCK's Colored Healthbar may clear the wash; a painted wash that reads empty drops its cache so both colors are rewritten. Only empty counts, one style read per 1 s check.
- `resolveHud`: the whole parent chain is checked, so any replacement, move or detach re-resolves; a replaced bar must not keep the old wash, and a bar already owned keeps its write cache.
- `paintHud`: the identity watch runs every 1 s once the bar is known and 5 s while it is missing; while off or loading it runs only until a refused release lands. The watch is scheduled before `syncLegacy`, whose tick can repaint: the inner call then cancels it.

### Separate (old) shield bar (hud)

- ShieldLane: `#health_bar` draws lower/max and the game writes lower = h/D, where D = max(max HP, h + S + B + recent loss), so writing max = max HP / D draws h / max HP. Styles are inline and written on change.
- `LEGACY_RAT_KING`: the color must match `#ratking_armor_bar .ProgressBarMiddle` in stock `hud_health.css`.
- `LEGACY_RAT_KING_HERO`: `modifier_ratking_ratarmor` is the caster's own armour (`abilities.vdata` "ratking_armor_caster"), so only Rat King has it.
- `LEGACY_BARRIER_STYLE`: copies the pre-6711 `#shield_bar, #tech_shield_bar` rule (offBlack as hex); margin-right is 29px alone and 12px beside an active shield bar.
- `LEGACY_LAYOUT`: the recent heal/damage counters sit at 6711+ offsets past the old 115px box edge, so they get the 6710 offsets. Under a QOLLOCK healthbar theme this layout stays off.
- `LEGACY_QOL_HIDDEN`: QOLLOCK's Minecraft theme puts `#HealthBarContent` at opacity 0.0001, so the whole lane is off there.
- `LEGACY_OWNED`: margin longhands and `horizontalAlign` throw when cleared alone, so margins clear through `margin`.
- `LEGACY_FRAME`: a due scheduled callback runs once per frame, so 1/120 s means every frame up to 120 fps. Full class and text samples run every 50 ms while a shield max, barrier or corrected scale can change unseen, else every 100 ms.
- `legacyReset`: scale starts as NaN so the first tick writes `max` even over an earlier context's leftover, whose owned panels are reused.
- `scaleLegacy`: pending damage and heal bars draw only while their `pending*Active` class is set, so they follow every change then, else once per sample.
- `releaseLegacy`: hands back everything, an earlier context's too. Container mark "1" is normal and "2" is under a QOLLOCK theme (layout never written, so never released). A released unmarked container is cached so the 1 s watch skips it.
- `legacyTheme`: QOLLOCK adds `#currentHealthOverHearts` to every healthbar type; the ancestor theme class is read on each 1 s watch.
- `syncLegacy`: a HUD with a panel still missing is retried by the 1 s watch.
- `legacyLines`: owned health lines are spaced by max HP (the game spaces its lines by D): one per 250, a large one per 1000, rebuilt when max HP changes.
- `legacyTick`: with no shield points or barrier the ratking top equals h/D, and either appearing moves D or the top; h/D and (h+S)/D move whenever h, S or D does, and with a barrier the top (h+S+B)/D is read too.
- `legacyTick`: the stock HUD is built and removed as a whole, so one panel tells whether it is alive; owned panels die only with the HUD, and a failed write revalidates them on the next sample.
- `legacySample`: with the shield empty the game's shield number does not read as 0, so an owned "0" label stands in.
- `legacyBarScale` / `legacyTextHealth` / `legacyHealthScale`: D comes from the bars `UpdateBar` writes in one pass (shield points over shield span). Failing that, h comes from the HP text h+S+B, the health lower h/D and the top (h+S+B)/D read together, then D = h / lower. The HP text is read only when the bars cannot give D, once per sample.
- `legacyBarrier`: the Rat King barrier B (ratking top minus `shield_bar_2` top, times D) goes in the old spirit-shield pair, as B over its peak because no barrier max reaches the HUD. Only an estimate from the current callback's bars may raise the peak: cached HP-text health is older than the bars, and a health drop would leave the peak too high until the barrier ends.
- `legacyBarrierBar` / `legacyBarrierParts`: the game builds a `ProgressBarWithMiddle`'s Left/Middle/Right parts after creation, so they are colored once they exist.
- `legacyNumber`: while the shield has points the HP number shows health in an owned label and the game's label is faded, because a collapsed one stays lost. The game's mid/low classes follow health / max HP and can land a frame later, so the color is re-read for two ticks.
- `legacySchedule`: it runs every frame while the bar can change unseen (shield max, barrier, corrected scale, Rat King or unknown hero), else 10 times a second.
- `create` (returned `refresh`): before the first `show` it releases an earlier instance's styles.

### Topbar state and authority (timers_hud)

- `authority`: reinclusion keeps only authority, the match epoch and pending restoration leases. Retired epochs are one string per publisher and are never evicted, which would reopen replay. A fresh HUD starts its epoch at boot, so world bars that outlive the old HUD refuse a lower one.
- File state: each section alone writes its own state; `others` holds discovered cards with no row (no ultimate, or a pending lease), which still count souls.
- `heroNames`: opt-in through the `HPColorsV3TimersHeroNames` class on QOLLOCK's composed topbar root, so cards also answer to their hero name when no other card shows it. It covers world bars titled by `citadel_unit_status_hero_name_mode`.
- `requestConfig`: it is sent on the output channel itself (not `bridge.send`) with epoch "" and revision -1, the bridge's values for an absent epoch. This ladder counts failures per HUD; the renderer's counts differently.
- `receive`: the revision floor matches the renderer's: a fresh consumer may take the current revision once, and retired epochs and older revisions are never accepted. The first bounty snapshot waits one frame so world bars take the configuration first.
- `publishGate`: a new epoch starts when the match clock ran backwards, or when the epoch is dated after now (the computer's clock ran backwards).

### Topbar cadence and record lifetimes (timers_hud, timers_world)

- Producer and window pairs: bounty republish 5 s against a world window of 12 s; ultimate republish 2 s against 12 s; gate republished each 5 s discovery pass against 15 s (`timers_world.js` constants).
- `RECORD_TTL_MS`: 24 s is the pickup record lifetime (world republishes every 6 s), the pause history kept and the maximum progress sample age.
- `SOURCE_SILENT_MS`: a live world bar republishes within 9 s (3 s pass, 6 s republish), so one quiet for over 12 s is taken as gone and no longer makes its name ambiguous.
- `ULTIMATE_RATE_MIN_MS`: a config push samples between ticks, and a rate over less than one period would divide a clip step by milliseconds.
- `ultimateTick` / `worldFacts`: both sides cap extrapolation at 359.999 degrees because 360 itself means ready.
- Snapshot players: ultimate is `[player, angle, rate, hero?]` and bounty is `[player, souls, hero?]`; this wire format is frozen.

### Topbar artwork, discovery and bounty (timers_hud)

- `soloBounty`: a solo kill pays base + first-kill bonus + 0.3 of the comeback (70% of that goes to tick gold if you are richer than the victim team average). It uses float32 like `server.dll`, and non-default maps are gated off.
- `parseRounded`: a label gives a value and half its last unit ("50k" is 50000 plus or minus 500); `{s:gold}` can be full, comma-grouped or decimal k/m and anything else is unknown.
- `scores` / `bountyPlayers`: team net worth is rounded and a card's souls can exceed it, so each side's card sum is clamped into its team label's rounding.
- `bountyMatch` / `pickupNormal`: bounty counts hero testing (it pays by the server rules) and is off in tutorial, hideout and Street Brawl; `pickupNormal` excludes all four, which makes the pickup gate tell world bars to scan.
- `cardOf`: a card's souls label and team panel are fixed for its lifetime and revalidated before use.
- `bountyPlayers`: unknown souls never count as zero; spectating (no local card) means no side owns either team label and no first-kill or redirect applies.
- `bountyPlayers`: the team kills label can stay 0 for 22 s after the first kill, so an enemy card seen Dead also ends the first-kill bonus for the match.
- `bountyPlayers`: the bounty uses exact seconds plus 1 because the popup shows exact souls and the clock label trails server time.
- `bountyTick`: it samples every second because the base keeps rising (measured about 1.5 souls a second), and 2 s samples trailed the popup by 5.
- `discoverRows`: a pending card lease covers cooldown alignment even after its ultimate was restored or replaced.
- `renderRows`: two sources with one name fail closed, unless only one of them is still being heard from.
- `paintProgress`: angles are rounded to thousandths because a float remainder would be written in exponent notation; one pass a second while a ring shows also notices expiry, a renamed or dead card and an unpause.
- `retirement` / `retireRow`: retirement survives reinclusion so a replacement script finishes pending restorations; an unproven or deep parent chain never authorizes deletion, and native ownership is kept until restoration succeeds.
- `releaseArtwork`: with pickups off every card gets its stock tree back and a refused move keeps retrying as a lease; a panel is still valid for a frame after `DeleteAsync`.

### World bar timer facts (timers_world)

- File header: this script samples world bars and gives the renderer facts only; the topbar owns discovery and artwork.
- `MESSAGE_CAP`: the three topbar snapshots share one cap, above the HUD's largest (12 players whose two names have 256 characters).
- `barRead`: the renderer's view of this bar (name, ultimate-ready icon, pickup icons) is read where used, never cached.
- `follows`: a held stamp dated after now came from a clock that has since gone back and binds nothing.
- `matchesBar` / `local`: a snapshot player matches when either name is the bar title, which is the player or hero name; both local names are excluded.
- `publish`: a repeated null matters only to the pickup receiver, which drops it only while pickup timers are off; keeping the old `previous.at` lets the first null after switch-on go out at once.
- `receive`: only the scan gate is kept while inactive, so other bars do not parse the topbar's one-second snapshots.
- `receive`: in a snapshot either name may be "" (not unique on the topbar), never both, and no name appears twice.
- `receive`: an unchanged bounty for the shown name only refreshes freshness; the 3 s world tick still checks the name and a carrier change clears the value.

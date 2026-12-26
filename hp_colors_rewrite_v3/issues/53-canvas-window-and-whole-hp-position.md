# 53: Canvas window and whole HP position

**What to build:** Two sliders that move a hero's whole HP, and a window edition of the pak that can draw it outside the stock 200 x 210 canvas.

**Request:** The canvas window contract of 2026-12-25 and its review additions (`.tmp/vs_probe/research/`, background in `docs/2026-12-19-panorama-custom-shader-research.md`, "Movable window").

**Project:** normal v3 (`hp_colors_rewrite_v3`); every menu or schema change also reaches QOLLOCK and ShowRank.

**Status:** code and builds done; live checks are partial.

## Decisions

- **Settings:** `hpPositionX` / `hpPositionY`, Bar page, "Size and position" card, first rows, basic, side-aware, 0, step 1, +-200 and +-210. Slots 226-229, record v24.
- **NEW tab:** none.
- **Window choice:** `windowFor(config, side, canvasWindow)`, a function of settings and side only. Fixed worst-case sizes: name at its max width, `99999` HP with barrier text, eight stamina charges, two rows of six status icons.
- **Edition switch:** `var CANVAS_WINDOW` in the renderer; `tools/stage-scripts.js --canvas-window` turns it on, `tools/build.js --canvas-window` uses that and adds `vendor/canvas-shader/`.
- **Layout:** the stock root's children live in `#HPColorsV3Stage`; the SHOW BOUNDS rim and the marker are outside it. Window frames span the quad only while the root has `HPColorsV3Window`.
- **First paint:** the first config request is sent at script load (it waited 0.5 s), and the menu answers requests at most every 100 ms (was 500 ms).
- **Arrival:** for 0.5 s after an overlay's classes change and are incomplete, it is re-checked every 0.1 s; the window edition draws nothing meanwhile if a side moves its HP.

- **Status row:** the game's row is one centred line that never wraps. The window edition scales it into the room of six icons of the largest set size, by its own width, so hidden icons drop out.
- **Hold:** every hero part a setting can move is held whole inside one window (the largest is 575 x 592). Parts on the bar go equally far from it wherever it is (beta 2, tester report: with one fixed limit, bar and icon at the far left left the icon 2 px); the others go as far as that window allows.

## Known limits

- Neutral camps and objectives keep their stock bar: frames on it were tried and moved and squashed it in game (2026-12-25). Only their custom HP number is re-placed, held inside the canvas or, in the window edition, the reach.
- A moved hero bar holding both team tags at once (a unit changing hands) keeps the old place until the one-second class poll: reading the other tag every tick goes over the idle budget (203.4 / 205.6). A plain side change, and objectives, are seen in one tick.
- Idle operations per second, worst counted scenario (limit 200), default / window edition: 186.3 / 194.7, with a moved hero bar 197.7 / 199.9.
- GPU cost of the window edition (2026-12-26, quad 1000 x 1030, RX 9070, extra ms per frame against stock, 12 overlays): 1080p default +0.08, moved +0.10, 316 bar +0.15, largest scale +0.23; 4K default +0.38, moved +0.51, 316 bar +0.75, largest scale +0.99. The 800 x 630 quad of beta 1: 4K default +0.15, largest scale +0.78. No weak graphics card was measured.
- Window edition has a DX11 and a Vulkan shader (Vulkan added 2026-12-26).
- A whole-HP move gives way where a part would leave the shader's quad: a bar at -200 with its icon at the far left moves 13 px more to the left.
- With "Number / percent", the worst-case text shifts the window at default sizes (same size on screen).
- An overlay with a unit class the renderer does not know is hidden for 0.5 s after a spawn when a side moves its HP (window edition).
- Culling still follows the stock quad: a moved HP vanishes early at the screen edge.

## Data flow and performance

- No new per-tick panel call for a bar at default position. A moved hero bar adds two class reads a tick (recycle check).
- A fresh overlay without its classes is re-checked every 0.1 s for 0.5 s.
- Operation budgets (`budgets.js --compare`): every per-bar ceiling unchanged and held. `syncAll.boundaryValidityCalls` 392 -> 408 (eight new controls).
- Save bound: stringified characters per save 31000 -> 31600 (31429 measured; eight new keys).

## Acceptance

- [x] Behaviour tests: `tests/canvas-window.test.js`, codec v24 pins, release and history properties with the new sliders.
- [x] Counted per-bar ceilings hold.
- [x] Generators current; QOLLOCK and ShowRank layouts recomposed; their suites pass.
- [x] Normal v3 release build, default and window edition.
- [ ] QOLLOCK and ShowRank release builds.
- [ ] In game: the list in [BUILD](../docs/BUILD.md#window-edition), and `tools/logscan.js` exits 0.

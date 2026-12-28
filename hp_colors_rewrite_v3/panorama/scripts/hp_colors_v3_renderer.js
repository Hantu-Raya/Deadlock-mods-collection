(function () {
  "use strict";
  // Reinclusion step 1: stop the previous instance (its teardown() runs before anything below is evaluated).
  if ($.HPColorsV3Renderer) $.HPColorsV3Renderer.stop();
  var MAGIC = "HP_COLORS_V3_CONFIG";
  var /** @type {RegExp | null} */ headerRe = null; // built on the first message: world bars that never receive one never compile it
  // One shared empty plan; callers only read it.
  var EMPTY_PLAN = Object.freeze({ styles: Object.freeze({}), classes: Object.freeze({}), parents: Object.freeze({}) });
  function emptyPickups() { return { pickupIcons: /** @type {Array<Loose>} */ ([]), pickupInners: /** @type {Array<Loose>} */ ([]), pickupBorders: /** @type {Array<Loose>} */ ([]), pickupTracks: /** @type {Array<Loose>} */ ([]), pickupGlyphs: /** @type {Array<Loose>} */ ([]), pickupKinds: /** @type {Array<Loose>} */ ([]) }; }
  // A neutral camp uses the enemy side's config.
  function sideConfig(config, carrier) { return config.side[carrier.side === "neutral" ? "enemy" : carrier.side]; }
  // TUNING: plain locals (this file is evaluated once per health bar). The game has no change event for panel classes
  // or layout, so polling stays.
  var TICK_ACTIVE = 0.15;                 // tick period while a bar is painted (health/layer signatures only)
  var TICK_DORMANT = 1;                   // tick period while the bar is gated off (the 1 s player wake)
  var CARRIER_CHECK_MS = 1000;            // carrier lineage / class re-check
  var GEOMETRY_MS = 1500;                 // geometry refresh (plus one settling sample after a layout write)
  var FULL_PAINT_MS = 1500;               // idle repaint floor
  var PICKUPS_MS = 3000;                  // pickup structure walk
  var STAMINA_STRUCTURE_MS = 3000;        // low-stamina structure walk
  var STAMINA_IDLE_CHARGES = 3.5;         // idle stamina reads stretch by (charges + 1) / this beyond the six-charge rate
  var DORMANT_PROBE_EVERY = 5;            // every fifth dormant check probes kind tags on the existing ancestry
  var ANCESTRY_DEPTH = 12;                // carrier ancestry walk limit
  var MAX_PIPS = 128;                     // stamina pip cap
  var MAX_ENVELOPE = 64000;               // config envelope size limit
  var MAX_EPOCH = 128;                    // config epoch length limit
  var MAX_MEASUREMENT = 1000000;          // layout reads beyond this are engine garbage
  // Config request backoff. start() sends the first request itself; 0 retries on the next frame when it could not.
  var REQUEST_DELAYS = [0, 0.5, 1, 2, 4, 8];
  var REQUEST_FAILURE_LIMIT = 3;          // unanswered config requests before giving up
  // DEFAULTS: schema defaults the planner compares against to see whether a row is still stock (tests pin them).
  var DEFAULT_STAMINA_WIDTH = 11, DEFAULT_STAMINA_HEIGHT = 4.48, DEFAULT_NAME_SIZE = 14;
  var DEFAULT_NAME_OUTLINE = 5, DEFAULT_HP_TEXT_OUTLINE = 5, DEFAULT_BAR_OFFSET_Y = -3.8, DEFAULT_BADGE_OFFSET_X = 7.4, DEFAULT_BADGE_OFFSET_Y = -2.9;
  var DEFAULT_SHAKE_STRENGTH = 3, DEFAULT_LINE_OPACITY = 100;
  function schemaDefaults() {
    return { staminaWidth: DEFAULT_STAMINA_WIDTH, staminaHeight: DEFAULT_STAMINA_HEIGHT, nameSize: DEFAULT_NAME_SIZE,
      nameOutline: DEFAULT_NAME_OUTLINE, hpTextOutline: DEFAULT_HP_TEXT_OUTLINE, barOffsetY: DEFAULT_BAR_OFFSET_Y,
      damageShakeStrength: DEFAULT_SHAKE_STRENGTH, lineOpacity: DEFAULT_LINE_OPACITY };
  }
  // STOCK: sizes of the game's own unit-status panel (vendor/unit_status_v2.css) that the layout maths scales from.
  var STOCK_BAR_WIDTH = 79, STOCK_BAR_HEIGHT = 18;             // stock #HealthBar fill extent the bar width/height settings scale from
  var STOCK_CANVAS_WIDTH = 200, STOCK_CANVAS_HEIGHT = 210;     // stock overlay canvas used when the live canvas reports 0
  var STOCK_ACCESSORY_CENTER_Y = 85, STOCK_ACCESSORY_PAD = 14; // level/ult accessory placement: centre line and padding of the stock layout
  var STOCK_MOTION_ORIGIN = 8500;                              // shake transform-origin numerator (percent of canvas height * 100)
  var STOCK_NAME_MAX_WIDTH = 170;                              // stylesheet fallback for #name max-width
  // ====== CANVAS WINDOW: which part of the logical plane the canvas picture shows, and where it is drawn ======
  // Logical css = the coordinates of the stock canvas (x 0..200, y 0..210). Window { s, x, y }: the picture covers
  // logical x..x+200s, y..y+210s (rows from 206s hold the marker) and is drawn moved by the whole-HP position. Parts too
  // far apart for a sharp window are drawn from regions of the canvas instead (shaderWindow).
  // The one edition switch: tools/stage-scripts.js --canvas-window turns it on; the default build ships no shader.
  var CANVAS_WINDOW = false;
  var WINDOW_CLASS = "HPColorsV3Window", ID_STAGE = "HPColorsV3Stage", ID_MARKER = "HPColorsV3CanvasMarker";
  var FRAME_PAD_X = 800, FRAME_PAD_Y = 800;               // window frames reach this far past the stock canvas (world.css, menu.css)
  var USABLE_HEIGHT = 206, SCALE_STEPS = 16;              // s = 1 + code / SCALE_STEPS
  var HIDDEN_CODE = 63, WIDEST_CODE = 32;                 // HIDDEN_CODE draws nothing; the largest scale a layout may use
  // The marker (settings/window.json): block 0's left edge, the centre line, a block's size, the blocks before the first
  // region and those of one region, all in canvas px.
  var MARKER_LEFT = 16, MARKER_LINE = 209, MARKER_SIZE = 2, MARKER_HEAD = 11, MARKER_REGION = 10, MARKER_VERSION = 1;
  var REGIONS_MOST = 8, REGION_GRID = 2, REGION_ORIGIN = 1024, STRETCH_STEPS = 16;
  // The marker's body (settings/window.json): block 7 = HT + HEIGHT_BIAS, then W, D and H / BODY_STEP.
  var HEIGHT_BIAS = 32, BODY_STEP = 2, VERTICAL_REGIONS_MOST = 7;
  // A region's mode: how the shader moves it with the panel's shrink (0 stays).
  var MODE_PLAIN = 0, MODE_HEADER = 1, MODE_LEFT = 2, MODE_RIGHT = 3;
  // REACH: how far from the stock canvas the window edition may place a hero part: every slider's end at the default bar
  // size (HP text moves further on a larger bar). A unit's number shares one window with the unit's stock bar: a wider reach would blur both.
  var REACH = Object.freeze({ x0: -780, y0: -760, x1: 834, y1: 800, tilted: true });
  var UNIT_REACH = Object.freeze({ x0: -187, y0: -190, x1: 387, y1: 401, tilted: true });
  // A unit's HP number: its size in its own css when unlaid, and how far the readout row reaches past the UnitStatus box
  // (more than the largest turned offset, hypot(200, 210), so the label always overlaps the row).
  var UNIT_NUMBER_WIDTH = 70, UNIT_NUMBER_HEIGHT = 34, UNIT_ROW_PAD = 300;
  var UNIT_SCALES = Object.freeze({ neutral: [0.8, 1], objective: [1, 1.8] }); // UnitStatus ui-scale by unit class
  var ADOPTED_BAR_X = 106.5, ADOPTED_BAR_Y = 74;          // centre of the stock hero bar in the motion frame
  // The level and ultimate badges' stock boxes in the motion frame (height 0: `y` is the centre).
  var STOCK_LEVEL = Object.freeze({ x: 27, y: STOCK_ACCESSORY_CENTER_Y - STOCK_ACCESSORY_PAD / 2, width: 22, height: 0 });
  var STOCK_ULT = Object.freeze({ x: 50, y: STOCK_LEVEL.y, width: 20, height: 0 });
  var PIVOT_X = 100, PIVOT_Y = 85;                        // damage shake pivot (STOCK_MOTION_ORIGIN)
  var STATUS_ROW_ICONS = 6;                               // the game's status line: a wider one is scaled into six icons' room
  var EFFECTS_IDLE_EVERY = 10;                            // idle ticks between icon counts (window edition; 200/s budget)
  var HIDE_MS = 500, TICK_UNCLASSIFIED = 0.1;             // how long an overlay without its classes is re-checked fast
  var STILL = Object.freeze([0, 0]);
  var IDENTITY_WINDOW = Object.freeze({ framed: false, code: 0, s: 1, x: 0, y: 0, left: 0, top: 0, move: STILL, marker: null, reach: REACH });
  var HIDDEN_WINDOW = Object.freeze({ framed: false, code: HIDDEN_CODE, s: 1, x: 0, y: 0, left: 0, top: 0, move: STILL, marker: Object.freeze({ code: HIDDEN_CODE, regions: [[0, 0, 0, 0, STOCK_CANVAS_WIDTH, USABLE_HEIGHT, 0]] }) });
  function alignWeight(align) { return align === "left" ? 1 : align === "center" ? 0.5 : 0; }
  // Half extents of a box of half size hw x hh turned by `tilt` degrees about its centre.
  function turned(hw, hh, tilt) {
    var angle = (tilt || 0) * Math.PI / 180, c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    return [hw * c + hh * s, hw * s + hh * c];
  }
  // Measured 2026-12-25: a rotateZ in the same transform turns the translation, by (x, y) turned by `tilt` degrees.
  function spin(x, y, tilt) {
    var angle = (tilt || 0) * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
    return [x * c - y * s, x * s + y * c];
  }
  // The bar's reach from its centre: sideways, down, and up (OLD rows stack upwards).
  function barExtent(side, shared) {
    var edge = side.barOutlineEnabled ? side.barOutlineThickness : 0, sy = side.barHeight / STOCK_BAR_HEIGHT;
    var down = (STOCK_BAR_HEIGHT / 2 + edge) * sy;
    return { half: (STOCK_BAR_WIDTH / 2 + edge) * side.barWidth / STOCK_BAR_WIDTH, down: down,
      up: shared.barStyle === "old" ? down + (PIP_TALL_ROWS * PIP_ROW_PX - STOCK_BAR_HEIGHT + 1) * sy : down };
  }
  // Level and ultimate badges around their centre (left, top, right, bottom); the kill streak flame hangs on the ultimate.
  function badgeExtent(shared, prefix) {
    if (prefix === "level") return [11, 11, 11, 11];
    var grow = Math.max(1, shared.ultSize / 20), flame = shared.ultimateTimerEnabled ? grow : 1, half = Math.max(11 * grow, 16 * flame);
    return [half, Math.max(11 * grow, 7.5 + 22.5 * flame), half, Math.max(11 * grow, 22.5 * flame - 7.5)];
  }
  // ====== PLACEMENT: where each hero part is asked to be ======
  // The only place that says where a part goes. The plan asks with measured geometry and live sizes, contentBox with the
  // stock geometry and the widest sizes, so the window always fits what the plan draws.
  // A text: its anchor point (x, y), the share of its width left of that point, its tilt, and the stock place (ox, oy)
  // about which the engine turns an offset that shares a transform with the tilt.
  function nameText(side, shared, canvasWidth, rise) {
    var weight = alignWeight(side.nameAlign), room = Math.max(2, Math.ceil(side.nameOutline));
    return { x: canvasWidth / 2 + side.nameOffsetX + (2 * weight - 1) * room, y: 45 + (side.nameOffsetY - rise), weight: weight, room: room,
      oversizedCenter: true, tilt: shared.nameTilt, ox: weight * canvasWidth, oy: 45 };
  }
  // OLD rows grow up from the bar; the first keeps the native name spot.
  function nameRise(shared, rows, sy) { return shared.nameRiseWithPips && rows > 1 ? (rows - 1) * PIP_ROW_PX * sy : 0; }
  // The HP number; `prefix` is "hpText", or "pulseReadout" while the low-health pulse resizes it.
  function readoutText(side, prefix, barX, barY, canvasWidth) {
    var weight = alignWeight(side.hpTextAlign);
    return { x: barX + side.barOffsetX + 33.5 + side[prefix + "OffsetX"] * (side.barWidth / STOCK_BAR_WIDTH) + 2 * (weight - 1) * 4,
      y: barY + side.barOffsetY - 8 + side[prefix + "OffsetY"] * (side.barHeight / STOCK_BAR_HEIGHT), weight: weight, size: side[prefix + "Size"],
      oversizedCenter: false, tilt: side.hpTextTilt, ox: weight * canvasWidth, oy: 0 };
  }
  // The text's anchor point and top inside `area`, inset by what its tilt adds (`tilted` areas only).
  function textSpot(area, text, x, y, width, height) {
    // Negative for a steep text: its turned box is narrower than the text is long, and it must fit its own area.
    var ext = turned(width / 2, height / 2, area.tilted ? text.tilt : 0), dx = ext[0] - width / 2, dy = ext[1] - height / 2;
    return [anchor(x - area.x0 - dx, area.x1 - area.x0 - 2 * dx, width, text.weight, text.oversizedCenter) + area.x0 + dx,
      clamp(y, area.y0 + dy, area.y1 - height - dy)];
  }
  // Where a text whose offset turns with its tilt is then drawn, held inside the area like an unturned one.
  function drawnSpot(area, text, spot, width, height) {
    var by = spin(spot[0] - text.ox, spot[1] - text.oy, text.tilt);
    return textSpot(area, text, text.ox + by[0], text.oy + by[1], width, height);
  }
  // The offset to write. With `turns` that is the held spot itself (the saved look) unless its drawn place is past the
  // area, then what draws at the held place.
  // `to`: the way to its region, for the drawn text. `level`: this panel is not turned itself, so it goes to the drawn place.
  function writtenSpot(area, text, width, height, turns, to, level) {
    var spot = textSpot(turns && area.reach || area, text, text.x, text.y, width, height);
    if (!turns) return [spot[0] + to[0], spot[1] + to[1]];
    var by = spin(spot[0] - text.ox, spot[1] - text.oy, text.tilt), held = drawnSpot(area, text, spot, width, height);
    held = [held[0] + to[0], held[1] + to[1]];
    if (level) return held;
    if (Math.abs(held[0] - text.ox - by[0]) < 0.001 && Math.abs(held[1] - text.oy - by[1]) < 0.001) return spot;
    var back = spin(held[0] - text.ox, held[1] - text.oy, -text.tilt);
    return [text.ox + back[0], text.oy + back[1]];
  }
  // How far anchored badges move up and left beside OLD boxes (null: no boxes, stock place). At their default offsets
  // they sit at the middle of the visible boxes and the ultimate ends 1 px before the first one. `rows` as counted, over
  // four compress; under the lowest boxes lie the grid's 2.5 px margin and the gap of its row, a fifth of the row.
  function badgeLift(side, shared, rows, barHeight) {
    if (!rows || !shared.accessoryAnchorEnabled) return null;
    var sx = side.barWidth / STOCK_BAR_WIDTH, sy = side.barHeight / STOCK_BAR_HEIGHT, tall = Math.min(rows, PIP_TALL_ROWS) * PIP_ROW_PX;
    var discEnd = STOCK_ULT.x + (STOCK_ULT.width + shared.ultSize) / 2 + DEFAULT_BADGE_OFFSET_X + STOCK_BAR_WIDTH * (1 - sx) / 2;
    return { left: Math.max(0, discEnd + 1 - (ADOPTED_BAR_X - side.barWidth / 2 + PIP_GRID_LEFT * sx)),
      up: STOCK_LEVEL.y + DEFAULT_BADGE_OFFSET_Y - ADOPTED_BAR_Y + (tall / 2 + tall / rows / 10 - barHeight / 2 + 2.5) * sy };
  }
  // The centre of the level or ultimate badge, from its native `bounds` and the bar's native width and centre height.
  function badgeCentre(prefix, side, shared, bounds, barWidth, barY, lift) {
    var anchored = shared.accessoryAnchorEnabled, sx = side.barWidth / STOCK_BAR_WIDTH, sy = side.barHeight / STOCK_BAR_HEIGHT;
    var offsets = prefix === "level" ? side : shared, stockY = bounds.y + bounds.height / 2;
    return [bounds.x + barWidth * (1 - sx) / 2 + offsets[prefix + "OffsetX"] * (anchored ? 1 : sx) + (anchored ? side.barOffsetX : 0) - (lift ? lift.left : 0) + bounds.width / 2,
      (anchored ? stockY + side.barOffsetY - (lift ? lift.up : 0) : barY + (stockY - barY) * sy) + offsets[prefix + "OffsetY"] * (anchored ? 1 : sy)];
  }
  // The ultimate badge keeps its native place until something moves it.
  function ultMoved(side, shared, lift) {
    return !!(side.barWidth !== STOCK_BAR_WIDTH || side.barHeight !== STOCK_BAR_HEIGHT || lift || shared.ultOffsetX || shared.ultOffsetY ||
      shared.accessoryAnchorEnabled && (side.barOffsetX || side.barOffsetY));
  }
  // The status row's move; the default bar offset (schema barOffsetY -3.8) leaves it in place.
  function rowMove(side, shared) {
    var pickups = shared.pickupTimersEnabled;
    return [side.barOffsetX + (pickups ? shared.pickupOffsetX : 0),
      Math.round((side.barOffsetY - DEFAULT_BAR_OFFSET_Y + (pickups ? shared.pickupOffsetY : 0)) * 1000) / 1000];
  }
  // A status label's move, or null while its own offsets are 0 (it then keeps its native place).
  function labelMove(side, shared, key) {
    var x = shared[key + "OffsetX"], y = shared[key + "OffsetY"];
    return x || y ? [side.barOffsetX + x, side.barOffsetY + y] : null;
  }
  // The kill bounty pill's centre from the canvas centre, and its upper edge.
  function bountyMove(side, shared, barY, barHeight) {
    return [side.barOffsetX + shared.killBountyOffsetX,
      barY + side.barOffsetY + barHeight * (side.barHeight / STOCK_BAR_HEIGHT) / 2 + 3 + shared.killBountyOffsetY];
  }
  // The window edition keeps a badge whole inside its side's reach. No other part can leave it: REACH holds the ends of
  // all their sliders together (tests/reach.test.js), so only the badges, which follow the bar's size, are held.
  function heldBadge(reach, shared, prefix, at) {
    var ext = badgeExtent(shared, prefix);
    return [clamp(at[0], reach.x0 + ext[0], reach.x1 - ext[2]), clamp(at[1], reach.y0 + ext[1], reach.y1 - ext[3])];
  }
  // Eight charges' half width, and their lower end (67 covers a hidden name).
  function staminaExtent(side) {
    var arrow = side.staminaShape === "arrow";
    var width = arrow ? 8 * side.staminaWidth / DEFAULT_STAMINA_WIDTH : side.staminaWidth;
    var height = arrow ? 12 * side.staminaHeight / DEFAULT_STAMINA_HEIGHT : side.staminaHeight;
    return { half: 4 * (width + 2), bottom: 67 + Math.max(0, height - 12) };
  }
  // The two largest set status icon sizes, 1 for a stock one.
  function largestIcons(shared) {
    var first = 1, second = 1;
    for (var i = 0; i < STATUS_SCALE_KEYS.length; i++) {
      var size = Math.round(shared[STATUS_SCALE_KEYS[i]] / 10) / 10;
      if (size > first) { second = first; first = size; } else second = Math.max(second, size);
    }
    return [first, second];
  }
  // The status row is one line of at most six icons of the largest set size (more are scaled into that width).
  function statusIcon(shared) { return largestIcons(shared)[0]; }
  // Grows the box by a part, rotated about its own centre by `tilt` degrees, within the reach.
  function include(reach, box, x0, y0, x1, y1, tilt) {
    if (tilt) {
      var mx = (x0 + x1) / 2, my = (y0 + y1) / 2, ext = turned((x1 - x0) / 2, (y1 - y0) / 2, tilt);
      x0 = mx - ext[0]; x1 = mx + ext[0]; y0 = my - ext[1]; y1 = my + ext[1];
    }
    box.x0 = Math.min(box.x0, Math.max(reach.x0, x0)); box.y0 = Math.min(box.y0, Math.max(reach.y0, y0));
    box.x1 = Math.max(box.x1, Math.min(reach.x1, x1)); box.y1 = Math.max(box.y1, Math.min(reach.y1, y1));
  }
  // Everything one side's hero bar can show with these settings, a box a part, each held where the plan holds it. Fixed
  // worst-case sizes (longest name, five-digit HP with barrier text, eight stamina charges, one status line): never a
  // measured width, a live class or a live count, so the window only changes when the settings or the side do.
  // `sample`: the menu preview's name and HP are short.
  function partBoxes(config, sideName, sample) {
    var shared = config.shared, side = config.side[sideName], boxes = [], /** @type {Loose} */ box = null;
    function begin(part) { boxes.push(box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, parts: [part] }); }
    function add(x0, y0, x1, y1, tilt) { include(REACH, box, x0, y0, x1, y1, tilt); }
    function addText(text, width, height, turns) {
      var at = textSpot(REACH, text, text.x, text.y, width, height);
      if (turns) at = drawnSpot(REACH, text, at, width, height);
      add(at[0] - text.weight * width, at[1], at[0] + (1 - text.weight) * width, at[1] + height, text.tilt);
    }
    var sy = side.barHeight / STOCK_BAR_HEIGHT, rows = shared.barStyle === "old" ? PIP_TALL_ROWS : 0;
    if (side.barVisible || !side.barColorEnabled) {
      begin("bar");
      var bar = barExtent(side, shared), barX = ADOPTED_BAR_X + side.barOffsetX, barY = ADOPTED_BAR_Y + side.barOffsetY;
      // An enemy's bar grows by a fifth at critical health, about its own middle (world.css).
      var grow = sideName === "enemy" ? CRITICAL_GROWTH : 1;
      add(barX - bar.half * grow, barY - bar.up * grow, barX + bar.half * grow, barY + bar.down * grow);
    }
    if (side.nameVisible) {
      begin("name");
      var rise = nameRise(shared, rows, sy), nameHeight = Math.max(20, Math.ceil(side.nameSize * 1.5)) + 2;
      // A unit with fewer HP rows carries its name lower: both ends, whatever the live count. A tilted name's place
      // also depends on its width, unknown here: the narrowest and the widest.
      (rise ? [0, rise] : [0]).forEach(function (up) {
        var name = nameText(side, shared, STOCK_CANVAS_WIDTH, up), nameWidth = (sample ? Math.min(STOCK_NAME_MAX_WIDTH, 6 * side.nameSize) : STOCK_NAME_MAX_WIDTH) + 2 * (name.room - 2);
        if (name.tilt) addText(name, 0, nameHeight, true);
        addText(name, nameWidth, nameHeight, !!name.tilt);
      });
    }
    if (side.hpTextVisible) {
      var chars = side.hpTextFormat === "percent" ? 5 : (sample ? 4 : 11) + (side.hpTextFormat === "both" ? 7 : 0);
      (side.pulseEnabled && side.pulseReadoutModifiers ? ["hpText", "pulseReadout"] : ["hpText"]).forEach(function (prefix) {
        begin(prefix === "hpText" ? "value" : "pulse");    // the same label at two places: never both at once
        var text = readoutText(side, prefix, ADOPTED_BAR_X, ADOPTED_BAR_Y, STOCK_CANVAS_WIDTH);
        var width = Math.ceil(chars * 0.6 * text.size) + 2 * Math.ceil(side.hpTextOutline), height = Math.ceil(text.size * 1.4);
        // With the percent, the tilt turns the row and with it the row's translation. Turned about its middle, a shorter
        // text sits elsewhere: the narrowest and the widest.
        var turns = !!text.tilt && (side.hpTextFormat === "both" || side.hpTextFormat === "percent");
        if (text.tilt) addText(text, 0, height, turns);
        addText(text, width, height, turns);
      });
    } else if (sideName === "ally") {
      begin("native");                                      // the game's own number, shown while the ally takes damage
      add(56, 62, 142, 100);
    }
    // Anchored badges rise with the HP rows, one row may even lower them: unknown count, one row and the most.
    function badge(prefix, bounds) {
      begin(prefix);
      (rows && shared.accessoryAnchorEnabled ? [0, 1, rows] : [0]).forEach(function (count) {
        var lift = badgeLift(side, shared, count, STOCK_BAR_HEIGHT), ext = badgeExtent(shared, prefix);
        var at = prefix === "ult" && !ultMoved(side, shared, lift) ? [bounds.x + bounds.width / 2, bounds.y]
          : heldBadge(REACH, shared, prefix, badgeCentre(prefix, side, shared, bounds, STOCK_BAR_WIDTH, ADOPTED_BAR_Y, lift));
        add(at[0] - ext[0], at[1] - ext[1], at[0] + ext[2], at[1] + ext[3]);
      });
    }
    if (side.levelsVisible) badge("level", STOCK_LEVEL);
    badge("ult", STOCK_ULT);
    begin("stamina");
    var pips = staminaExtent(side), pipsX = 100 + side.staminaOffsetX;
    add(pipsX - pips.half, 30 + side.staminaOffsetY, pipsX + pips.half, pips.bottom + side.staminaOffsetY);
    begin("effects");
    var row = rowMove(side, shared), icon = statusIcon(shared), half = STATUS_ROW_ICONS * 15 * icon;
    add(100 + row[0] - half, row[1], 100 + row[0] + half, row[1] + 32 * icon + 20); // 20 lower under .HideName (citadel_status_effect.css); for the icons' pulse see ICON_PULSE
    STATUS_LABELS.forEach(function (key, index) {
      if (!shared[key + "IndicatorVisible"]) return;
      begin(key);
      var at = LABEL_BOXES[index], move = labelMove(side, shared, key) || STILL;
      add(at[0] + move[0], at[1] + move[1], at[2] + move[0], at[3] + move[1]);
    });
    begin("rejuv");
    var rejuvHalf = shared.rejuvSize / 2, rejuvX = 147 + shared.rejuvOffsetX, rejuvY = 68 + shared.rejuvOffsetY;
    add(rejuvX - rejuvHalf, rejuvY - rejuvHalf, rejuvX + rejuvHalf, rejuvY + rejuvHalf, shared.rejuvTilt);
    if (shared.killBountyEnabled && sideName === "enemy") {
      begin("bounty");
      var scale = shared.killBountySize / 17, bounty = bountyMove(side, shared, ADOPTED_BAR_Y, STOCK_BAR_HEIGHT);
      add(100 + bounty[0] - 40 * scale, bounty[1], 100 + bounty[0] + 40 * scale, bounty[1] + 24 * scale, shared.killBountyTilt);
    }
    return boxes.filter(function (part) { return part.x1 > part.x0; });
  }
  function joined(a, b) {
    return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), parts: a.parts.concat(b.parts), mode: a.mode };
  }
  // For the menu preview: the box of all its sample shows, with the bar's stock middle. Upright (a `hero` and his most
  // status `icons`) every upright side counts, so switching sides does not move the camera.
  function sampleBox(config, sideName, hero, icons) {
    var boxes = !hero ? partBoxes(config, sideName, true) : ["enemy", "ally"].reduce(function (all, name) {
      return config.side[name].hpType === "vertical" ? all.concat(verticalBoxes(config, name, hero, icons)) : all;
    }, /** @type {Loose[]} */ ([]));
    return boxes.reduce(joined, { x0: ADOPTED_BAR_X, y0: ADOPTED_BAR_Y, x1: ADOPTED_BAR_X, y1: ADOPTED_BAR_Y, parts: [] });
  }
  // ====== VERTICAL: an upright bar beside the hero's body (window edition) ======
  // Laid out for a panel at full size, in canvas css px; x = 100 is the hero's middle and BODY_PANEL_Y the panel's. The
  // game hangs the panel 16 units over the head bone, and one rule for every hero starts from there: the bar begins at the
  // panel's middle, where the game has its own bar, and ends V_BAR_END under it; the text stands above. The game shrinks
  // the panel up close but not the body: the shader scales the header and the column (bar, ultimate, status effects)
  // with the body from the head line and moves the header with the bar's top.
  var BODY_PANEL_Y = 105, V_BAR_END = 55;                 // the panel's middle on the canvas; from there down to the bar's lower end
  var V_HEAD = 12;                                        // units from the panel's middle down to the head line, where the header ends
  // name:W:H per hero, only sizes, in world units of build 6965: W the body's half width, H from the head line to the
  // ground (even). No hero has a place of its own. A hero who is not listed gets UNKNOWN_BODY.
  var DUMMY_BODY = Object.freeze({ ht: V_HEAD, w: 22, h: 82 }), UNKNOWN_BODY = Object.freeze({ ht: V_HEAD, w: 22, h: 90 });
  var HERO_BODIES = "inferno:25:92 gigawatt:19:80 hornet:16:82 ghost:12:92 atlas:30:110 wraith:24:90 forge:19:84 chrono:20:86 " +
    "dynamo:35:92 kelvin:33:88 haze:14:76 astro:25:80 bebop:42:98 nano:22:86 orion:15:78 krill:58:86 shiv:20:90 " +
    "tengu:21:68 warden:31:86 yamato:23:92 lash:31:90 viscous:34:88 synth:21:88 mirage:18:94 viper:24:82 " +
    "magician:26:90 vampirebat:16:84 drifter:29:96 priest:22:92 frank:30:102 bookworm:17:74 doorman:20:96 " +
    "punkgoat:21:96 necro:22:82 fencer:18:92 deadpack:25:104 familiar:19:64 werewolf:17:86 unicorn:24:80 " +
    "ratking:47:116 chessmaster:24:88 artist:18:86 nurse:15:96 baba:30:94";
  var /** @type {Loose} */ heroTable = null; // parsed on first use: this file runs once per health bar
  function heroes() {
    if (heroTable) return heroTable;
    heroTable = {};
    HERO_BODIES.split(" ").forEach(function (entry) {
      var part = entry.split(":");
      heroTable["hero_" + part[0]] = Object.freeze({ w: Number(part[1]), ht: V_HEAD, h: Number(part[2]) });
    });
    return heroTable;
  }
  // "" is a unit without a hero class (a target dummy).
  function heroBody(hero) { return hero ? heroes()[hero] || UNKNOWN_BODY : DUMMY_BODY; }
  var V_BADGE = 16, V_BADGE_GAP = 3;                      // level and ultimate badges; badge to number
  var V_ULT_RISE = 24.5, V_SCALE_BODY = 110;              // bar top to the ultimate's middle; the H whose bar keeps its set length (Abrams)
  var V_CLEAR = 3, V_ICON_GAP = 4;                        // column to header; bar to status icons
  var V_ICON_COLUMNS = 3, V_ICON_WIDEST = 150;            // status columns reserved, and their most canvas px
  var V_ICON_PX = 30, V_ICON_MARGIN = 4.6;                // a stock status icon in the column, and its margin
  // How many status icons a column box holds at `size`: the two `big` ones, each widening its column, and stock ones.
  function iconRoom(size, big, width, height) {
    var stock = size * (V_ICON_PX + V_ICON_MARGIN), first = size * big[0], second = size * big[1];
    function rows(room) { return Math.max(0, Math.floor(room / stock + 1e-6)); }
    if (first > height + 1e-6 || first > width + 1e-6) return 0;
    if (first + second > width + 1e-6) return first + second <= height + 1e-6 ? 2 + rows(height - first - second) : 1;
    var columns = Math.min(V_ICON_COLUMNS, 2 + Math.floor((width - first - second) / stock + 1e-6));
    return 2 + rows(height - first) + rows(height - second) + (columns - 2) * rows(height);
  }
  var INNER_MIDDLE = 0.5;                                 // native px the fill box sits below the frame's middle
  var INNER_START = 6, INNER_END = 75;                    // native px along the frame where the fill box starts and ends
  var PIP_BOTTOM = 6.5;                                   // OLD boxes start this far below the frame's middle
  var STAMINA_STOCK_TOP = 34;                             // canvas y of the stock stamina pips
  // The longest HP number the side's settings can show, as the horizontal window takes it: five digits with barrier text,
  // and the percent after it.
  function verticalChars(side, sample) { return side.hpTextFormat === "percent" ? 5 : (sample ? 4 : 11) + (side.hpTextFormat === "both" ? 7 : 0); }
  // Badge (enemy levels only, when they show) and number as one row: its width, height and the number's outline room.
  // `ems`: the number's advance in font sizes.
  function verticalRow(side, sideName, ems, size) {
    var room = Math.ceil(side.hpTextOutline), badge = sideName === "enemy" && side.levelsVisible ? V_BADGE : 0;
    var text = side.hpTextVisible ? Math.ceil(ems * size) + 2 * room : 0;
    return { room: room, width: badge + (badge && text ? V_BADGE_GAP : 0) + text,
      height: Math.max(text ? Math.ceil(size * 1.4) + 2 * room : 0, V_BADGE) };
  }
  // What the column and the stamina bar allow for: a five-character number, the percent's full text, or both.
  var USUAL_HP = { number: "1,385", percent: "100%", both: "1,385 / 100%" };
  var NARROW_EMS = { ",": 0.3, " ": 0.3, "/": 0.4, "%": 0.9 }; // digits are 0.6
  function textEms(text) {
    var ems = 0;
    for (var i = 0; i < text.length; i++) ems += NARROW_EMS[text.charAt(i)] || 0.6;
    return ems;
  }
  function usualRow(side, sideName) {
    var size = side.pulseEnabled && side.pulseReadoutModifiers ? Math.max(side.verticalHpTextSize, side.pulseReadoutSize) : side.verticalHpTextSize;
    return verticalRow(side, sideName, textEms(USUAL_HP[side.hpTextFormat]), size);
  }
  function staminaSize(side) {
    var arrow = side.staminaShape === "arrow";
    return { width: arrow ? 8 * side.staminaWidth / DEFAULT_STAMINA_WIDTH : side.staminaWidth,
      height: arrow ? 12 * side.staminaHeight / DEFAULT_STAMINA_HEIGHT : side.staminaHeight };
  }
  // The only place that says where a vertical side's parts go, at full size: the shader does the rest. `live` is what
  // the bar shows now, the widest case without it: rows (OLD box rows, 0 none),
  // middle (the fill's middle below the frame's, native px), icons (status icons), size (HP text size).
  function verticalLayout(config, sideName, hero, live) {
    var shared = config.shared, side = config.side[sideName], body = heroBody(hero);
    live = live || {};
    var right = side.barSide === "right", away = right ? 1 : -1, old = shared.barStyle === "old";
    var tall = side.verticalBarLength * (side.verticalLengthByHero ? body.h / V_SCALE_BODY : 1), thick = side.verticalThickness;
    var sy = thick / STOCK_BAR_HEIGHT;
    var edge = side.barOutlineEnabled ? side.barOutlineThickness : 0;
    var rows = live.rows !== undefined ? live.rows : old ? PIP_TALL_ROWS : 0;
    var middle = live.middle !== undefined ? live.middle : INNER_MIDDLE;
    // Across the upright bar, from the frame's middle, positive away from the hero. OLD boxes grow away.
    var drawn = rows ? away * (rows * PIP_ROW_PX / 2 - PIP_BOTTOM) * sy : middle * sy;
    var outer = Math.max(STOCK_BAR_HEIGHT / 2, rows ? rows * PIP_ROW_PX - PIP_BOTTOM + edge : 6 + INNER_MIDDLE + edge) * sy;
    var inner = Math.max(STOCK_BAR_HEIGHT / 2, (rows ? PIP_BOTTOM : 6 + INNER_MIDDLE) + edge) * sy;
    var ult = V_BADGE, ultHalf = badgeExtent(shared, "ult")[0] * V_BADGE / 20;
    // Tight space: the column moves out until the ultimate clears the number row and the bar the stamina bar, which is
    // never wider than that row. Sizes only, so the shader's D and every paint agree; the player's own offsets are his.
    var usual = usualRow(side, sideName), charge = staminaSize(side), gap = side.verticalGap;
    // The stamina bar keeps the number's share of the row while the number is hidden.
    var cap = usualRow(Object.assign({}, side, { hpTextVisible: true }), sideName).width;
    var nearest = old ? away * (PIP_ROW_PX / 2 - PIP_BOTTOM) * sy : INNER_MIDDLE * sy;
    var ultInner = body.w + gap + thick / 2 + away * nearest - ult / 2; // the ultimate's edge on the hero's side
    var push = Math.max(0, cap / 2 + V_CLEAR - (body.w + gap));
    if (usual.width) push = Math.max(push, usual.width / 2 + V_CLEAR - ultInner);
    var rowHeight = Math.max(usual.height, ult), nameHeight = Math.ceil(side.verticalNameSize * 1.5) + 2;
    // The header (name, level, number, stamina, tags) ends at the head, with the ultimate beside its middle. The bar's lower end
    // stays: a longer one takes the header up with it. The bar's own offset does not count.
    var header = BODY_PANEL_Y + V_HEAD - Math.max(0, tall - V_BAR_END);
    var line = header - 10 - rowHeight / 2 + side.verticalHpTextOffsetY, nameAt = header - 10 - rowHeight - nameHeight + side.verticalNameOffsetY;
    push = Math.min(63, Math.ceil(push));                  // the marker's D block holds no more
    var middleX = 100 + away * (body.w + gap + push + thick / 2);
    // The drawn bar (the fill box or the OLD boxes, with its outline) is `tall`, not the panel around it, which ends some
    // native px further at both ends. Its lower end is at the same place on every hero.
    var pipEnd = PIP_GRID_LEFT + PIP_GRID_WIDTH * ((PIPS_PER_ROW - 1) * 100 / PIPS_PER_ROW + PIP_WIDTH_PERCENT) / 100;
    var end = (old ? pipEnd : INNER_END) + edge;
    var length = STOCK_BAR_WIDTH * tall / (end - INNER_START + edge);
    var top = Math.round(BODY_PANEL_Y + V_BAR_END - tall + side.verticalOffsetY);
    var panelTop = top - (STOCK_BAR_WIDTH - end) * length / STOCK_BAR_WIDTH;
    var row = verticalRow(side, sideName, textEms(USUAL_HP[side.hpTextFormat]), live.size || side.verticalHpTextSize);
    // Above the name: bounty pill and Rejuvenator side by side, the CRITICAL-type tags above those.
    var above = nameAt - 2, scale = shared.killBountySize / 17, bounty = sideName === "enemy" && shared.killBountyEnabled;
    var rejuvHalf = shared.rejuvSize / 2;
    var labelBottom = above - Math.max(bounty ? 24 * scale : 0, shared.rejuvSize) - 2;
    var labels = STATUS_LABELS.map(function (key, index) {
      var at = LABEL_BOXES[index];
      return [100 - (at[0] + at[2]) / 2 + shared[key + "OffsetX"], labelBottom - at[3] + shared[key + "OffsetY"]];
    });
    // Status icons: a column outside the bar from its top, the next one further out. It reserves the two largest set
    // icons and stock ones for the rest, and shrinks whole when the icons still do not fit. Its height is the set bar
    // length, so the icons stand the same way on every hero.
    var size = side.verticalStatusSize / 100, big = largestIcons(shared).map(function (icon) { return V_ICON_PX * icon + V_ICON_MARGIN; });
    var stock = V_ICON_PX + V_ICON_MARGIN, pair = size * (big[0] + big[1]);
    var columns = pair > V_ICON_WIDEST ? 1 : Math.min(V_ICON_COLUMNS, 2 + Math.floor((V_ICON_WIDEST - pair) / (size * stock) + 1e-6));
    var boxWidth = columns === 1 ? size * big[0] : pair + (columns - 2) * size * stock, boxHeight = Math.max(side.verticalBarLength, size * big[0]);
    while (live.icons && size > 0.2 && iconRoom(size, big, boxWidth, boxHeight) < live.icons) size = Math.round((size - 0.05) * 100) / 100;
    var effectsX = right ? middleX + outer + V_ICON_GAP : middleX - outer - V_ICON_GAP - boxWidth;
    return { right: right, body: body, push: push,
      // x, y: the turned panel's middle.
      bar: { x: middleX, y: panelTop + length / 2, length: length, thickness: thick, top: top,
        x0: middleX - (right ? inner : outer), x1: middleX + (right ? outer : inner), y0: top, y1: top + tall },
      ult: { x: middleX + drawn, y: top - V_ULT_RISE, size: ult, half: ultHalf },
      row: { x: 100 + side.verticalHpTextOffsetX, y: line, width: row.width, height: row.height, room: row.room, top: line - row.height / 2 },
      // free: how far a name may reach towards the ultimate from the hero's middle; a longer one grows away from it.
      name: { x: 100, top: nameAt, height: nameHeight, free: Math.abs(middleX + drawn - 100) - ultHalf - V_CLEAR },
      // width, height: one charge. cap: all of them; more charges are drawn smaller.
      stamina: { x: 100, top: header - 8, width: charge.width, height: charge.height, cap: cap },
      effects: { x: effectsX, y: top, width: boxWidth, height: boxHeight, scale: size },
      bounty: { x: shared.killBountyOffsetX, top: above - 24 * scale + shared.killBountyOffsetY }, labels: labels,
      rejuv: { x: 100 + (bounty ? 40 * scale + 4 + rejuvHalf : 0) + shared.rejuvOffsetX, y: above - rejuvHalf + shared.rejuvOffsetY } };
  }
  // How far a name `width` wide moves away from the ultimate, so that it ends where it may.
  function nameShift(layout, width) { return (layout.right ? -1 : 1) * Math.max(0, width / 2 - layout.name.free); }
  // One OLD box row puts the ultimate nearest the hero, four furthest out; the menu's sample has one.
  function rowCounts(shared, sample) {
    if (shared.barStyle !== "old") return [0];
    return sample ? [1] : [1, PIP_TALL_ROWS];
  }
  // The part of the status box that `icons` stock icons fill, from the bar's side.
  function filledBy(layout, icons) {
    var fx = layout.effects, icon = fx.scale * (V_ICON_PX + V_ICON_MARGIN), down = Math.max(1, Math.floor(fx.height / icon));
    var width = Math.min(fx.width, Math.ceil(icons / down) * icon);
    return { x: layout.right ? fx.x : fx.x + fx.width - width, y: fx.y, width: width, height: Math.min(down, icons) * icon };
  }
  // The window's boxes: the widest each part can be, a box a part, each with its region mode. With `sample`, the most
  // status icons of the menu's sample: what that shows, without the tags.
  function verticalBoxes(config, sideName, hero, sample) {
    var shared = config.shared, side = config.side[sideName], boxes = [], /** @type {Loose} */ box = null;
    var column = side.barSide === "right" ? MODE_RIGHT : MODE_LEFT;
    function begin(part, mode) { boxes.push(box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, parts: [part], mode: mode }); }
    function add(x0, y0, x1, y1, tilt) { include(REACH, box, x0, y0, x1, y1, tilt); }
    function tags() {
      STATUS_LABELS.forEach(function (key, index) {
        if (!shared[key + "IndicatorVisible"]) return;
        begin(key, MODE_HEADER);
        var spot = LABEL_BOXES[index], move = at.labels[index];
        add(spot[0] + move[0], spot[1] + move[1], spot[2] + move[0], spot[3] + move[1]);
      });
      begin("rejuv", MODE_HEADER);
      var rejuv = shared.rejuvSize / 2;
      add(at.rejuv.x - rejuv, at.rejuv.y - rejuv, at.rejuv.x + rejuv, at.rejuv.y + rejuv, shared.rejuvTilt);
    }
    var layouts = rowCounts(shared, sample).map(function (rows) { return verticalLayout(config, sideName, hero, { rows: rows, icons: sample }); });
    var at = layouts[0];
    if (side.barVisible || !side.barColorEnabled) {
      begin("bar", column);
      layouts.forEach(function (l) { add(l.bar.x0, l.bar.y0, l.bar.x1, l.bar.y1); });
    }
    begin("ult", column);
    var ext = badgeExtent(shared, "ult"), k = V_BADGE / 20;
    layouts.forEach(function (l) { add(l.ult.x - ext[0] * k, l.ult.y - ext[1] * k, l.ult.x + ext[2] * k, l.ult.y + ext[3] * k); });
    begin("effects", column);
    layouts.forEach(function (l) { var fx = sample ? filledBy(l, sample) : l.effects; add(fx.x, fx.y, fx.x + fx.width, fx.y + fx.height); });
    if (side.nameVisible) {
      begin("name", MODE_HEADER);
      var room = Math.max(2, Math.ceil(side.nameOutline));
      var half = (sample ? Math.min(STOCK_NAME_MAX_WIDTH, 6 * side.verticalNameSize) : STOCK_NAME_MAX_WIDTH) / 2 + room - 2;
      layouts.forEach(function (l) {
        var near = Math.min(half, l.name.free), far = 2 * half - near;
        add(100 - (l.right ? far : near), l.name.top, 100 + (l.right ? near : far), l.name.top + l.name.height);
      });
    }
    var chars = verticalChars(side, sample);
    var sizes = [["value", side.verticalHpTextSize]];
    if (side.hpTextVisible && side.pulseEnabled && side.pulseReadoutModifiers) sizes.push(["pulse", side.pulseReadoutSize]);
    sizes.forEach(function (entry) {
      // The box holds the longest number there is (verticalChars), so none is ever cut.
      var row = verticalRow(side, sideName, chars * 0.6, entry[1]);
      if (!row.width) return;
      begin(entry[0], MODE_HEADER);
      var x = at.row.x;
      add(x - row.width / 2, at.row.y - row.height / 2, x + row.width / 2, at.row.y + row.height / 2);
    });
    if (!side.hpTextVisible && sideName === "ally") {
      begin("native", MODE_HEADER);                        // the game's own number, shown while the ally takes damage
      add(60, at.row.top, 140, at.row.top + 36);
    }
    begin("stamina", MODE_HEADER);
    add(100 - at.stamina.cap / 2, at.stamina.top - 1, 100 + at.stamina.cap / 2, at.stamina.top + at.stamina.height + 2);
    if (!sample) tags();
    if (shared.killBountyEnabled && sideName === "enemy") {
      begin("bounty", MODE_HEADER);
      var scale = shared.killBountySize / 17;
      add(100 + at.bounty.x - 40 * scale, at.bounty.top, 100 + at.bounty.x + 40 * scale, at.bounty.top + 24 * scale, shared.killBountyTilt);
    }
    return boxes.filter(function (part) { return part.x1 > part.x0; });
  }
  // ====== REGIONS: parts too far apart for one sharp window each get their own place in the canvas ======
  // The shader draws up to REGIONS_MOST rectangles of the canvas, each at its own place on the screen, so the gaps
  // between parts cost no canvas and the picture stays as sharp as stock. Decided from settings alone.
  var DRAW_ORDER = ["effects", "bar", "ult", "native", "level", "name", "value", "pulse", "stamina", "rejuv", "bounty", "critical", "assassinate", "unkillable"];
  var SWINGING = { bar: true, ult: true, level: true, name: true, native: true, value: true, pulse: true }; // turned by the damage shake
  var CRITICAL_GROWTH = 1.2;                               // stock pre-transform-scale2d of a critical enemy's bars
  var ICON_PULSE = 8;                                      // the strongest pulse of a 30 px status icon (1.3 x 1.15) passes its row by 7.4
  var REGION_GAP = 3;                                      // room around a part: outlines, icon pulses, the sharp filter
  // The groups from front to back, or null when no order of whole groups shows every touching pair of parts as the canvas
  // would: a badge between a bar and its number cannot be drawn from one group that holds those two.
  function frontToBack(groups, boxOf) {
    var over = groups.map(function (group, i) {
      return groups.map(function (other, j) {
        return i !== j && group.parts.some(function (a) { return other.parts.some(function (b) {
          var p = boxOf[a], q = boxOf[b];
          return DRAW_ORDER.indexOf(a) > DRAW_ORDER.indexOf(b) && p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
        }); });
      });
    }), left = groups.map(function (_, i) { return i; }), order = [];
    while (left.length) {
      var free = left.filter(function (i) { return !left.some(function (j) { return over[j][i]; }); });
      if (!free.length) return null;
      order.push(free[0]); left.splice(left.indexOf(free[0]), 1);
    }
    return order.map(function (i) { return groups[i]; });
  }
  // The parts in one group, two, ... one each, every set front to back: always the two joined that waste the least canvas
  // among those that keep an order. The box `alone` is joined to nothing, but counts for the order.
  function groupings(boxes, alone) {
    var groups = boxes.slice(), sets = [], boxOf = {};
    boxes.forEach(function (box) { boxOf[box.parts[0]] = box; });
    function size(box) { return (box.x1 - box.x0) * (box.y1 - box.y0); }
    for (sets[groups.length] = frontToBack(groups, boxOf); groups.length > 1; sets[groups.length] = frontToBack(groups, boxOf)) {
      var pairs = [];
      for (var i = 0; i < groups.length; i++) for (var j = i + 1; j < groups.length; j++) {
        if (groups[i] === alone || groups[j] === alone || groups[i].mode !== groups[j].mode || uprightBar(groups[i]) || uprightBar(groups[j])) continue;
        var both = joined(groups[i], groups[j]);
        pairs.push({ i: i, j: j, both: both, waste: size(both) - size(groups[i]) - size(groups[j]) });
      }
      pairs.sort(function (a, b) { return a.waste - b.waste || a.i - b.i || a.j - b.j; });
      var next = null;
      for (var p = 0; p < pairs.length && !next; p++) {
        var tried = groups.filter(function (_, index) { return index !== pairs[p].i && index !== pairs[p].j; }).concat([pairs[p].both]);
        if (frontToBack(tried, boxOf)) next = tried;
      }
      if (!next) break; // only with one part alone: neighbours in the order can always be joined
      groups = next;
    }
    return sets;
  }
  // Places for [width, height] rectangles in a canvas, or null: the lowest free corner first, tried in four orders.
  function packed(sizes, across, down) {
    var keys = [function (r) { return r[1]; }, function (r) { return r[0]; }, function (r) { return r[0] * r[1]; }, function (r) { return Math.max(r[0], r[1]); }];
    for (var k = 0; k < keys.length; k++) {
      var order = sizes.map(function (_, index) { return index; }), key = keys[k], placed = [], at = [];
      order.sort(function (a, b) { return key(sizes[b]) - key(sizes[a]) || a - b; });
      for (var o = 0; o < order.length; o++) {
        var w = sizes[order[o]][0], h = sizes[order[o]][1], xs = [0], ys = [0], /** @type {Loose} */ found = null;
        placed.forEach(function (r) { xs.push(r[2]); ys.push(r[3]); });
        for (var a = 0; a < xs.length; a++) for (var b = 0; b < ys.length; b++) {
          var x = xs[a], y = ys[b];
          if (x + w > across || y + h > down || found && (y > found[1] || y === found[1] && x >= found[0])) continue;
          if (placed.every(function (r) { return x + w <= r[0] || r[2] <= x || y + h <= r[1] || r[3] <= y; })) found = [x, y];
        }
        if (!found) break;
        placed.push([found[0], found[1], found[0] + w, found[1] + h]);
        at[order[o]] = found;
      }
      if (placed.length === sizes.length) return at;
    }
    return null;
  }
  // The vertical type's bar is always a region of its own: the shake turns about its corner.
  function uprightBar(group) { return !!group.mode && group.parts[0] === "bar"; }
  // Where the shake turns, on the canvas. A vertical window turns about the drawn bar's top right corner: no point of the
  // bar then rises above its rest, so its region needs no extra room at the top.
  function swingPivot(regions, s) {
    for (var i = 0; i < regions.length; i++) {
      var region = regions[i], group = region.group;
      if (uprightBar(group)) return [region.x * s + (group.x1 - region.X) / (1 + region.stretch / STRETCH_STEPS), region.y * s + group.y0 - region.Y];
    }
    return [PIVOT_X, PIVOT_Y];
  }
  // One grouping at one scale. The shake turns the motion frame about its stock pivot, one way only (0 to -strength
  // degrees), so where a part swings to depends on where it was put: the room for it is found by placing again.
  function placeGroups(groups, s, turn, pulse) {
    var across = STOCK_CANVAS_WIDTH / REGION_GRID, down = USABLE_HEIGHT / REGION_GRID, cos = Math.sqrt(1 - turn * turn);
    var room = groups.map(function (group) {               // left, top, right, bottom
      var icons = group.parts.indexOf("effects") >= 0, side = icons && pulse === "around" ? ICON_PULSE : REGION_GAP;
      return [side, icons && pulse ? ICON_PULSE : REGION_GAP, side, side];
    });
    for (var round = 0; round < 6; round++) {
      var total = 0, regions = groups.map(function (group, i) {
        var X = Math.floor(group.x0 - room[i][0]), Y = Math.floor(group.y0 - room[i][1]);
        var wide = group.x1 + room[i][2] - X, tall = group.y1 + room[i][3] - Y;
        // A bar wider than the canvas is squeezed sideways alone; the shader stretches it back.
        var stretch = group.parts.length === 1 && group.parts[0] === "bar" ? Math.max(0, Math.ceil((wide / (STOCK_CANVAS_WIDTH * s) - 1) * STRETCH_STEPS)) : 0;
        var region = { X: X, Y: Y, w: Math.ceil(wide / (s * (1 + stretch / STRETCH_STEPS)) / REGION_GRID), h: Math.ceil(tall / s / REGION_GRID), stretch: stretch, group: group };
        total += region.w > across || region.h > down || stretch >= STRETCH_STEPS ? Infinity : region.w * region.h;
        return region;
      });
      /** @type {Loose} */ var at = total <= across * down ? packed(regions.map(function (region) { return [region.w, region.h]; }), across, down) : null;
      if (!at) return null;
      var still = true;
      regions.forEach(function (region, i) {
        region.x = at[i][0] * REGION_GRID; region.y = at[i][1] * REGION_GRID; region.w *= REGION_GRID; region.h *= REGION_GRID;
      });
      var pivot = swingPivot(regions, s);
      regions.forEach(function (region, i) {
        var group = region.group;
        if (!turn || !group.parts.some(function (part) { return SWINGING[part]; })) return;
        // The part from the pivot, in the layout, then turned.
        var k = 1 + region.stretch / STRETCH_STEPS, x0 = region.x * s + (group.x0 - region.X) / k - pivot[0], x1 = x0 + (group.x1 - group.x0) / k;
        var y0 = region.y * s + group.y0 - region.Y - pivot[1], y1 = y0 + group.y1 - group.y0;
        var swept = [x0 - (x0 * cos + y0 * turn), y0 - (y0 * cos - x1 * turn), x1 * cos + y1 * turn - x1, y1 * cos - x0 * turn - y1];
        for (var edge = 0; edge < 4; edge++) {
          var need = REGION_GAP + swept[edge] * (edge % 2 ? 1 : k);
          if (need > room[i][edge] + 0.01) { still = false; room[i][edge] = need + 0.5; }
        }
      });
      if (still) return regions;
    }
    return null;
  }
  // The fewest groups (at most `fit`) at the smallest scale below `most`, or null. Only a bar on its own can be squeezed,
  // so one wider than the canvas is also tried apart from the other parts.
  function regionsFor(boxes, turn, most, fit) {
    var bar = boxes.filter(function (box) { return box.parts[0] === "bar" && box.x1 - box.x0 + 2 * REGION_GAP > STOCK_CANVAS_WIDTH; });
    var boxOf = {};
    boxes.forEach(function (box) { boxOf[box.parts[0]] = box; });
    // The status icons get room for their strongest pulse where the canvas has it, never at the cost of sharpness. Above the
    // row every icon needs it; at the sides only the first and last of six do, and below 20 px are free (.HideName).
    function placed(groups, s) {
      return placeGroups(groups, s, turn, "around") || placeGroups(groups, s, turn, "above") || placeGroups(groups, s, turn, "");
    }
    var sets = groupings(boxes), apart = bar.length ? groupings(boxes, bar[0]) : [];
    for (var code = 0; code < most; code++) for (var count = 1; count <= Math.min(fit || REGIONS_MOST, boxes.length); count++) {
      // Parts in different modes never merge, so there is no set with fewer groups than modes.
      var s = 1 + code / SCALE_STEPS, regions = sets[count] && placed(sets[count], s) || apart[count] && placed(apart[count], s);
      if (regions) return { code: code, regions: regions };
    }
    return null;
  }
  // What the window shows of the reach; for a part in a region that region. The boxes fit the widest text, so a narrower
  // tilted one can end past its box: texts are held here rather than cut.
  function drawnArea(drawn, part) {
    var own = drawn.areas && drawn.areas[part], reach = drawn.reach;
    return own || { tilted: true, reach: reach, x0: Math.max(reach.x0, drawn.x), y0: Math.max(reach.y0, drawn.y),
      x1: Math.min(reach.x1, drawn.x + STOCK_CANVAS_WIDTH * drawn.s), y1: Math.min(reach.y1, drawn.y + (drawn.marker ? USABLE_HEIGHT : STOCK_CANVAS_HEIGHT) * drawn.s) };
  }
  // The smallest window that shows the box: the preferred (centred) origin, moved only as far as the box needs.
  function fitOrigin(low, high, size, preferred) {
    var least = Math.ceil(high - size);
    return least > low ? Math.round((low + high - size) / 2) : clamp(Math.round(preferred), least, low);
  }
  // Where a unit's custom HP number can be, from settings alone: UnitStatus is 100 css wide at 65 css, times its ui-scale
  // (whether or not the engine scales that top margin too).
  // Layout rules measured 2026-12-25: a panel's own margins and translate use its PARENT's scale (k for the number,
  // 1 for UnitStatus's 65 top margin), its width, height and padding its own.
  function unitNumberBox(config, name, box) {
    var shared = config.shared, tilt = shared[name + "HpTilt"];
    UNIT_SCALES[name].forEach(function (k) {
      var by = spin(shared[name + "HpOffsetX"] * k, shared[name + "HpOffsetY"] * k, tilt);
      include(UNIT_REACH, box, 100 + (30 - UNIT_NUMBER_WIDTH) * k + by[0], 65 + k + by[1], 100 + 40 * k + by[0], 65 + (5 + UNIT_NUMBER_HEIGHT) * k + by[1], tilt);
    });
  }
  // The whole-HP position of a side (or unit kind: "neutral", "objective").
  function positionOf(config, name) {
    var from = config.side[name] || config.shared, prefix = config.side[name] ? "hp" : name;
    return [Math.round(from[prefix + "PositionX"] || 0), Math.round(from[prefix + "PositionY"] || 0)];
  }
  // The default edition: the stage itself moves, cut at the canvas like every other position setting.
  function stageWindow(config, name) {
    var move = positionOf(config, name);
    return move[0] || move[1] ? { framed: false, code: 0, s: 1, x: 0, y: 0, left: move[0], top: move[1], move: move, marker: null } : IDENTITY_WINDOW;
  }
  // The window edition. `left`/`top` are the stage margins, `marker` is what the shader reads, `move` the whole-HP
  // position. Unit bars keep the game's layout. A layout too wide for one sharp window is drawn in regions: `to` moves a
  // part to its place in the canvas, `areas` holds its texts, `stretch` squeezes the bar, and `flat` is the same
  // layout without them, for the menu preview.
  function shakeTurn(shared) { return shared.damageShakeEnabled ? Math.sin(shared.damageShakeStrength * Math.PI / 180) : 0; }
  // A vertical side is always drawn in regions: only they can follow the body. Null when the parts fit no canvas.
  function verticalWindow(config, name, hero, move) {
    var boxes = verticalBoxes(config, name, hero);
    var split = regionsFor(boxes, shakeTurn(config.shared), HIDDEN_CODE, VERTICAL_REGIONS_MOST);
    if (!split) return null;
    var layout = verticalLayout(config, name, hero);
    return regionWindow(split, boxes, move, { ht: layout.body.ht, w: layout.body.w, d: layout.push, h: layout.body.h });
  }
  function shaderWindow(config, name, hero) {
    var side = config.side[name], move = positionOf(config, name);
    if (side && side.hpType === "vertical") {
      var upright = verticalWindow(config, name, hero, move);
      if (upright) return upright;
    }
    /** @type {Loose} */ var boxes = side ? partBoxes(config, name) : null, box, turn = 0, reach = side ? REACH : UNIT_REACH;
    if (side) {
      box = boxes.reduce(joined);
      turn = shakeTurn(config.shared);
    } else {
      box = { x0: 0, y0: 0, x1: STOCK_CANVAS_WIDTH, y1: USABLE_HEIGHT };
      if (config.shared[name + "HpPositionEnabled"]) unitNumberBox(config, name, box);
    }
    var code = 0, x = 0, y = 0, moved = !!(move[0] || move[1]);
    // While its number stays on the canvas a unit moves by the marker alone, at s = 1: nothing can touch its stock bar.
    if (!(box.x0 >= 0 && box.y0 >= 0 && box.x1 <= STOCK_CANVAS_WIDTH && box.y1 <= (moved ? USABLE_HEIGHT : STOCK_CANVAS_HEIGHT))) {
      // Room for the tilted shake; not part of the fit test, so a stock-sized layout keeps the stock window.
      var spanX = Math.max(Math.abs(box.x0 - PIVOT_X), Math.abs(box.x1 - PIVOT_X)), spanY = Math.max(Math.abs(box.y0 - PIVOT_Y), Math.abs(box.y1 - PIVOT_Y));
      var x0 = Math.floor(Math.max(reach.x0, box.x0 - turn * spanY)), x1 = Math.ceil(Math.min(reach.x1, box.x1 + turn * spanY));
      var y0 = Math.floor(Math.max(reach.y0, box.y0 - turn * spanX)), y1 = Math.ceil(Math.min(reach.y1, box.y1 + turn * spanX));
      while (code < WIDEST_CODE && (STOCK_CANVAS_WIDTH * (1 + code / SCALE_STEPS) < x1 - x0 || USABLE_HEIGHT * (1 + code / SCALE_STEPS) < y1 - y0)) code++;
      var fits = STOCK_CANVAS_WIDTH * (1 + code / SCALE_STEPS) >= x1 - x0 && USABLE_HEIGHT * (1 + code / SCALE_STEPS) >= y1 - y0;
      var split = side && code ? regionsFor(boxes, turn, fits ? code : HIDDEN_CODE) : null;
      if (split) return regionWindow(split, boxes, move);
      var s = 1 + code / SCALE_STEPS;
      x = fitOrigin(x0, x1, STOCK_CANVAS_WIDTH * s, 100 - 100 * s);
      y = fitOrigin(y0, y1, USABLE_HEIGHT * s, 105 - 105 * s);
      // Too much for any window: the bar itself is never what gets lost.
      var bar = boxes && boxes.filter(function (part) { return part.parts[0] === "bar"; })[0];
      if (bar) {
        x = clamp(x, Math.ceil(bar.x1 - STOCK_CANVAS_WIDTH * s), Math.floor(bar.x0));
        y = clamp(y, Math.ceil(bar.y1 - USABLE_HEIGHT * s), Math.floor(bar.y0));
      }
    }
    var framed = code !== 0 || x !== 0 || y !== 0;
    return framed || moved ? { framed: framed, code: code, s: 1 + code / SCALE_STEPS, x: x, y: y, left: framed ? -x - FRAME_PAD_X : 0, top: framed ? -y - FRAME_PAD_Y : 0, move: move,
      marker: { code: code, regions: [[x + move[0], y + move[1], 0, 0, STOCK_CANVAS_WIDTH, USABLE_HEIGHT, 0]] }, reach: reach } : IDENTITY_WINDOW;
  }
  // In a region a place L of the layout is drawn at (L - region corner) * stretch + screen corner; the canvas itself is
  // s times smaller than the layout (the root's ui-scale), so the region's corner in the layout is its canvas corner * s.
  // `body` marks a vertical window: each region carries its mode, and the marker the body.
  function regionWindow(split, boxes, move, body) {
    var s = 1 + split.code / SCALE_STEPS, to = {}, areas = {}, stretch = 1;
    var regions = split.regions;                           // front to back: the shader puts the first on top
    regions.forEach(function (region) {
      var X = region.X, Y = region.Y, k = 1 + region.stretch / STRETCH_STEPS, left = region.x * s, top = region.y * s;
      region.group.parts.forEach(function (part) {
        // The native number is the value label elsewhere in the tree; a vertical side also has the badge row.
        to[part === "native" && !body ? "value" : part] = [left - X, top - Y];
      });
      if (!region.stretch) return;
      var middle = (region.group.x0 + region.group.x1) / 2;
      stretch = k; to.bar = [left + (middle - X) / k - middle, top - Y];
    });
    // A text stays in its part's own box; the rest of the region is room for the shake.
    boxes.forEach(function (box) {
      areas[box.parts[0]] = { tilted: true, reach: REACH, x0: Math.max(REACH.x0, box.x0 - 2), y0: Math.max(REACH.y0, box.y0 - 2),
        x1: Math.min(REACH.x1, box.x1 + 2), y1: Math.min(REACH.y1, box.y1 + 2) };
    });
    var base = { framed: true, x: 0, y: 0, left: -FRAME_PAD_X, top: -FRAME_PAD_Y, move: move, reach: REACH };
    if (body) { base.vertical = true; base.pivot = swingPivot(split.regions, s); }
    // The marker holds screen corners of -1024..1023: a part past that (never at the default sizes) ends there.
    var marker = { code: split.code, regions: regions.map(function (region) {
      var out = [clamp(region.X + move[0], -REGION_ORIGIN, REGION_ORIGIN - 1), clamp(region.Y + move[1], -REGION_ORIGIN, REGION_ORIGIN - 1), region.x, region.y, region.w, region.h, region.stretch];
      if (body) out.push(region.group.mode);
      return out;
    }) };
    return Object.assign({ code: split.code, s: s, to: to, areas: areas, stretch: stretch,
      flat: Object.assign({ code: 0, s: 1, marker: null, areas: areas }, base),
      marker: Object.assign(marker, body) }, base);
  }
  // A bar asks for its window on every paint; the settings object is new with every revision.
  var windowMemo = new WeakMap();
  function drawnFor(config, name, hero) {
    var known = windowMemo.get(config), side = config.side[name];
    if (!known) windowMemo.set(config, known = {});
    // Only a vertical window hangs on the hero's body.
    var key = hero && side && side.hpType === "vertical" ? name + " " + hero : name;
    return known[key] || (known[key] = windowFor(config, name, undefined, hero));
  }
  // ====== SURFACE: what an edition draws on ======
  // How far a part may go, how the picture is moved and where it ends up: one interface, one adapter per edition. A part
  // comes in where its settings ask for it and leaves where the surface can show it, within the drawn window's `reach`.
  // STAGE, the default edition: the game cuts at the canvas, which most parts may be pushed past.
  var STAGE = {
    framing: false, windowFor: stageWindow,
    textArea: function (drawn, w, h) { return { tilted: false, x0: 0, y0: 0, x1: w, y1: h }; },
    // A unit's HP number stays on the canvas and on the moved stage.
    numberArea: function (drawn) {
      var x = drawn ? drawn.left : 0, y = drawn ? drawn.top : 0;
      return { x0: Math.max(0, -x), y0: Math.max(0, -y), x1: Math.min(STOCK_CANVAS_WIDTH, STOCK_CANVAS_WIDTH - x), y1: Math.min(STOCK_CANVAS_HEIGHT, STOCK_CANVAS_HEIGHT - y) };
    },
    badge: function (reach, shared, prefix, at) { return at; },
    // A panel above its parent's top edge is never shown, so without window frames the row never moves up past its place.
    row: function (x, y, w) { return [clamp(x, -w / 2, w / 2), Math.max(0, y)]; },
    rowRoom: function () { return 0; },
    // The pill stays inside the bar canvas (a panel outside its parent's rect is never shown).
    bounty: function (shared, x, top, w, h) {
      var scale = shared.killBountySize / 17;
      return [clamp(x, 34 * scale - w / 2, w / 2 - 34 * scale), clamp(top, 0, h - 24 * scale)];
    },
    shown: function (box) { return { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(STOCK_CANVAS_WIDTH, box.x1), y1: Math.min(STOCK_CANVAS_HEIGHT, box.y1) }; }
  };
  // WINDOW, the shader edition: every part a setting can move stays whole inside the reach.
  var WINDOW = {
    framing: true, windowFor: shaderWindow, badge: heldBadge,
    textArea: function (drawn, w, h, part) { return drawnArea(drawn, part); },
    numberArea: function (drawn) { return drawn ? drawnArea(drawn) : STAGE.numberArea(drawn); },
    row: function (x, y) { return [x, y]; },
    // The width a longer status line is scaled into.
    rowRoom: function (shared) { return STATUS_ROW_ICONS * 30 * statusIcon(shared); },
    bounty: function (shared, x, top) { return [x, top]; }, shown: function (box) { return box; }
  };
  var EDITION = CANVAS_WINDOW ? WINDOW : STAGE;
  // Pure: settings and side (or unit kind) in, window out.
  function windowFor(config, name, surface, hero) { return config && config.shared.enabled ? (surface || EDITION).windowFor(config, name, hero) : IDENTITY_WINDOW; }
  // For the menu preview: how far the whole-HP position moves the picture, a framed canvas's padding, whether the
  // canvas itself moves with it, and what of a box is then visible.
  function pictureOf(drawn) {
    var x = drawn ? drawn.move[0] : 0, y = drawn ? drawn.move[1] : 0, framed = !!drawn && drawn.framed;
    return { x: x, y: y, padX: framed ? FRAME_PAD_X : 0, padY: framed ? FRAME_PAD_Y : 0, canvasMoves: EDITION.framing,
      shown: function (box) { return EDITION.shown({ x0: box.x0 + x, y0: box.y0 + y, x1: box.x1 + x, y1: box.y1 + y }); } };
  }
  // The marker's block colours (settings/window.json): four levels a channel, 6 bits a block, low
  // bits red. White and two greys (what the levels look like on this surface), the head (regions - 1, scale code,
  // version), a check over all that follows, the body (HT, W, D, H; zeros unless vertical), then ten blocks a region: the
  // screen corner, the stretch, the canvas corner and size, the mode. The shader and the tests decode the same layout.
  function markerColors(marker) {
    var bits = [], check = 0;
    function put(value, count) { for (var i = 0; i < count; i++) bits.push(value >> i & 1); }
    put(marker.regions.length - 1, 3); put(marker.code, 6); put(MARKER_VERSION, 3);
    put((marker.ht || 0) + HEIGHT_BIAS, 6); put(marker.w || 0, 6); put(marker.d || 0, 6); put((marker.h || 0) / BODY_STEP, 6);
    marker.regions.forEach(function (r) {
      put(r[0] + REGION_ORIGIN, 11); put(r[1] + REGION_ORIGIN, 11); put(r[6], 4);
      for (var i = 2; i < 6; i++) put(r[i] / REGION_GRID, 7);
      put(r[7] || MODE_PLAIN, 6);
    });
    var symbols = [];
    for (var i = 0; i < bits.length; i += 6) symbols.push(bits[i] | bits[i + 1] << 1 | bits[i + 2] << 2 | bits[i + 3] << 3 | bits[i + 4] << 4 | bits[i + 5] << 5);
    symbols.forEach(function (symbol) { check = check * 5 + symbol + 1 & 4095; });
    symbols.splice(2, 0, check & 63, check >> 6);
    return [63, 42, 21].concat(symbols).map(function (symbol) {
      return "rgb(" + (symbol & 3) * 85 + ", " + (symbol >> 2 & 3) * 85 + ", " + (symbol >> 4 & 3) * 85 + ")";
    });
  }
  // LEASE ledger pseudo-keys: a style lease keys by property name, a reparent lease "@parent", a class toggle
  // "@class:<name>".
  var LEASE_PARENT = "@parent", LEASE_CLASS = "@class:", LEASE_CORE_CLASS = LEASE_CLASS + "HPColorsV3Core";
  // PAINTER-VISIBLE STATE is shared with the menu preview: keyed by panel (WeakMap) or reset per painter, never by
  // the world carrier. classReads resets only in checkCarriers.
  var /** @type {Panel | null} */ root = null, /** @type {Panel | null} */ stage = null, carriers = [], ancestry = [], /** @type {Loose} */ cache = null, /** @type {Loose} */ cachedFacts = null, /** @type {Loose} */ memo = null;
  var stateVersion = 0, appliedPlan = null, appliedVersion = -1;   // apply() skip key (see apply)
  var /** @type {Loose} */ settings = null, revision = -1, epoch = "", lastRaw = "", ledger = [], carrierSignature = "", /** @type {Loose} */ kind = null;
  // SHOW BOUNDS: session-only view state that travels beside the settings, never inside them.
  var showBounds = false;
  var /** @type {number | null} */ job = null, jobTicket = 0, /** @type {number | null} */ requestJob = null, /** @type {Loose} */ handlerId = null, generation = 0, running = false;
  // Outlives this IIFE: $.HPColorsV3RendererAuthority (epoch floor, retired epochs), root.HPColorsV3StockLedger,
  // grid.HPColorsV3PipState and the previous instance. Never evict retired epochs: that reopens replay.
  var authority = $.HPColorsV3RendererAuthority || { epoch: "", revision: -1, retired: [] };
  $.HPColorsV3RendererAuthority = authority;
  var retiredEpochs = authority.retired;
  var requestAttempt = 0, requestFailures = 0, lastProbe = "", lastFull = -Infinity, lastCarrierCheck = -Infinity;
  var /** @type {Loose} */ geometry = null, lastGeometry = -Infinity, settleGeometry = false, dormantChecks = 0, rediscover = false, effectIdleTicks = 0;
  var classReads = new WeakMap(), classSources = {}, staminaIdleTicks = 0;
  // HPV3_DEBUG var loggedCarrierDepth = new WeakMap();
  var lastConfigKey = "";
  // HPV3_DEBUG var timingAt = 0, timingTicks = 0, timingMs = 0;
  // HPV3_DEBUG var debugLastName = "", debugTeamLogged = "", debugTeam = "", debugStamina = "", debugColors = "", debugAllyAt = -1, debugAllySeen = false, debugAllyNone = false, debugCostAt = 0, debugCostTicks = 0, debugFastTicks = 0, debugFastSkipped = 0, debugFastReads = 0, debugCostPaints = 0, debugCostMs = 0;
  // HPV3_DEBUG function debugName() { debugLastName = cache && valid(cache.name) && cache.name.text || "?"; return debugLastName; };
  // HPV3_DEBUG function debugClasses(panel) { return valid(panel) ? ["StaminaPip", "PipEmpty", "StaminaRecentlyUsed", "StaminaRecentlyDepleted"].filter(function (name) { return panel.BHasClass(name); }).join(",") : "missing"; };
  var status = { started: false, state: "stopped", revision: -1, epoch: "", plansComputed: 0, fullPaints: 0 };
  var playerClasses = ["player", "CLASS_PLAYER"];
  var objectiveClasses = ["building", "CLASS_DESTROYABLE_BUILDING", "boss_tier1", "boss_tier2", "boss_tier3", "boss_barracks", "barracks", "neutral_vault"];
  var npcClasses = ["creature", "minion", "CLASS_TROOPER", "CLASS_TROOPER_BOSS", "neutral_weak", "neutral_normal", "neutral_strong", "midboss"];
  // Boss kinds: objectives plus the midboss. A player carrying one is never owned (classify).
  var bossClasses = objectiveClasses.concat(["midboss"]);
  var neutralClasses = ["team_neutral", "neutral_weak", "neutral_normal", "neutral_strong", "neutral_vault"];
  // Settings prefix of a unit type and its carrier classes; the first match wins, so a boss that is also a building
  // keeps its own type. neutral_vault and boss_tier3 (the patron) have no floating HP bar in the
  // game and belong to no type.
  var UNIT_TYPES = { neutral: [["smallCamp", ["neutral_weak"]], ["mediumCamp", ["neutral_normal"]], ["largeCamp", ["neutral_strong"]]],
    objective: [["guardian", ["boss_tier1"]], ["walker", ["boss_tier2"]], ["baseGuardian", ["boss_barracks", "barracks"]],
      ["shrine", ["building", "CLASS_DESTROYABLE_BUILDING"]]] };
  function unitType(kindName, anyOf) {
    var types = UNIT_TYPES[kindName];
    for (var i = 0; i < types.length; i++) if (anyOf(types[i][1])) return types[i][0];
    return "";
  }
  var stockClasses = ["health_critical", "ShowCriticalState"];
  var allClasses = playerClasses.concat(objectiveClasses, npcClasses, neutralClasses, ["enemy", "friend", "LocalPlayer", "team1", "team2", "spectating"], stockClasses);
  var fonts = { default: "Retail Demo, Noto Sans, sans-serif", oracle: "VALVEOracle, Reaver, sans-serif", pulp: "VALVEPulp, Noto Sans, sans-serif" };
  var accessoryBounds = new WeakMap(), hiddenLayers = new WeakMap();
  var laidSizes = new WeakMap(), nameBases = new WeakMap();
  // Native line/stamina-icon identity classes are fixed for a panel's lifetime; mutable depletion classes stay live
  // in CSS (shapes) or are polled (arrows).
  var childKinds = new WeakMap();
  var pickupEntries = new WeakMap(), lastPickups = -Infinity, textWrites = new WeakMap();
  var stateHooks = [], timerFacts = { pickupAllowed: true, ultimateAngle: null, bounty: null };
  // Compared field by field on every tick; no key string is built.
  var notified = { active: /** @type {Loose} */ (null), source: /** @type {Loose} */ (null), epoch: /** @type {Loose} */ (null), revision: /** @type {Loose} */ (null), signature: /** @type {Loose} */ (null), parts: /** @type {Loose} */ (null) };
  // ====== DRIVER STATE: timer hooks, tick scheduling, config authority ======
  function timerSource() {
    for (var i = 0; i < carriers.length; i++) {
      var reads = classReads.get(carriers[i]);
      if (carriers[i].id && reads && (reads[playerClasses[0]] === true || reads[playerClasses[1]] === true)) return String(carriers[i].id);
    }
    return "";
  }
  function timerActive() {
    return !!(running && status.state !== "dormant" && settings && settings.shared.enabled && kind && kind.eligible && kind.kind === "player");
  }
  function timerState() { return { settings: settings, active: timerActive(), parts: cache, source: timerSource() }; }
  // Runs on every tick: the state record is built only when something changed.
  function notifyTimers() {
    var active = timerActive(), source = timerSource();
    if (active === notified.active && source === notified.source && epoch === notified.epoch && revision === notified.revision &&
        carrierSignature === notified.signature && cache === notified.parts) return;
    notified.active = active; notified.source = source; notified.epoch = epoch; notified.revision = revision;
    notified.signature = carrierSignature; notified.parts = cache;
    var state = { settings: settings, active: active, parts: cache, source: source };
    stateHooks.slice().forEach(function (fn) { fn(state); });
  }
  // The world timers' view of one bar: getters read only what the sampler asks for; one shared object.
  var /** @type {Loose} */ barParts = null, barPickups = { icons: null, kinds: null, borders: null };
  var barView = {
    // The bar title (the player or hero name), upper-cased; "" while unreadable or still a {localization} token.
    get barName() {
      var panel = barParts && barParts.name, text = valid(panel) ? panel.text : "";
      return typeof text === "string" && text.charAt(0) !== "{" ? text.trim().toUpperCase() : "";
    },
    // The ultimate-ready icon's visibility; null when the panel is gone.
    get ultReadyVisible() {
      var panel = barParts && barParts.ultReady;
      return valid(panel) ? panel.visible : null;
    },
    // The pickup icons with their kind bits and border panels, as of the last reconcile (refreshPickups).
    get pickups() {
      barPickups.icons = barParts.pickupIcons; barPickups.kinds = barParts.pickupKinds; barPickups.borders = barParts.pickupBorders;
      return barPickups;
    }
  };
  function barFacts(state) { barParts = state.parts; return barView; }
  function bountyParts(parts) {
    if (valid(parts.bountyAnchor) && valid(parts.bountyPill) && valid(parts.bountyValue)) return;
    parts.bountyAnchor = valid(root) ? stageOf().FindChild(ID_BOUNTY_ANCHOR) : null;
    parts.bountyPill = valid(parts.bountyAnchor) ? parts.bountyAnchor.FindChild(ID_BOUNTY_PILL) : null;
    parts.bountyValue = valid(parts.bountyAnchor) ? parts.bountyAnchor.FindChildTraverse(ID_BOUNTY_VALUE) : null;
    parts.bountyLooked = true; stateVersion++;
  }
  function setTimerFacts(next) {
    var bounty = Number.isSafeInteger(next.bounty) && next.bounty >= 0 ? next.bounty : null;
    if (timerFacts.pickupAllowed === next.pickupAllowed && timerFacts.ultimateAngle === next.ultimateAngle && timerFacts.bounty === bounty) return;
    var gateChanged = timerFacts.pickupAllowed !== next.pickupAllowed, ultimateChanged = timerFacts.ultimateAngle !== next.ultimateAngle;
    if (gateChanged) lastPickups = -Infinity;
    stateVersion++;
    timerFacts = { pickupAllowed: next.pickupAllowed, ultimateAngle: next.ultimateAngle, bounty: bounty };
    if (cache) { cache.ultimateAngle = next.ultimateAngle; cache.bounty = bounty; }
    if (cache && bounty !== null && settings && settings.shared.killBountyEnabled) bountyParts(cache);
    // Timer-only changes reuse the last health/layout facts: no second geometry poll, no shift of the 0.15s scheduler.
    if (!gateChanged && running && cachedFacts && settings && cache && (!ultimateChanged || valid(cache.ultimateOverlay))) {
      var current = Object.assign({}, cachedFacts, { ultimateAngle: next.ultimateAngle, bounty: bounty });
      // The plan just applied is the next tick's plan too (the memo key leaves timer facts out), so keep it.
      try { memo = null; apply(memoisedPlan(current)); cachedFacts = current; return; }
      catch (error) { /* Pending leases retry through the normal guarded paint. */ }
    }
    invalidate("facts");
    if (running) scheduleTick(0, generation);
  }
  // Reset scopes: "facts" also forces a repaint; "probe" forgets the probe signature; "painted" is probe without a
  // repaint (lease release); "geometry" drops sampled geometry. Only on change events.
  function invalidate(scope) {
    cachedFacts = null; memo = null; stateVersion++;
    if (scope !== "painted") lastFull = -Infinity;
    if (scope === "probe" || scope === "painted") lastProbe = "";
    else if (scope === "geometry") { geometry = null; lastGeometry = -Infinity; }
  }
  // A canceled or replaced callback delivered late fails the generation/ticket check before touching the job slot.
  function scheduleTick(delay, token) {
    cancelTick();
    var ticket = jobTicket;
    job = $.Schedule(delay, function rendererTick() {
      if (ticket !== jobTicket) return;
      job = null; jobTicket++;
      tick(token, false);
    });
  }
  function cancelTick() {
    if (job) $.CancelScheduled(job);
    job = null; jobTicket++;
  }
  // Shared rule with hp_colors_v3_timers_hud.js: retain the current revision floor and refuse retired epochs.
  function acceptsConfig(nextEpoch, nextRevision) {
    // A restarted consumer may hydrate the current revision once, never an older one.
    if (nextEpoch === authority.epoch) return nextRevision > authority.revision || !settings && nextRevision === authority.revision;
    return retiredEpochs.indexOf(nextEpoch) < 0;
  }
  // The one place a config envelope is accepted (shape, epoch/revision, settings). Returns the shared `accepted`
  // record or null; consume it at once.
  var accepted = { settings: /** @type {Loose} */ (null), epoch: "", revision: -1, showBounds: false };
  function acceptConfig(raw) {
    var data = JSON.parse(raw);
    if (!data || data.magic !== MAGIC || typeof data.epoch !== "string" || !data.epoch || data.epoch.length > MAX_EPOCH ||
        !Number.isSafeInteger(data.revision) || data.revision < 0 || !acceptsConfig(data.epoch, data.revision)) return null;
    var next = $.HPColorsV3WorldSettings.accept(data);
    if (!next) return null;
    accepted.settings = next; accepted.epoch = data.epoch; accepted.revision = data.revision;
    accepted.showBounds = data.showBounds === true;
    return accepted;
  }
  function retireEpoch(nextEpoch) {
    if (!authority.epoch || authority.epoch === nextEpoch || retiredEpochs.indexOf(authority.epoch) >= 0) return;
    retiredEpochs.push(authority.epoch);
  }
  // ====== PANEL HELPERS: runtime artwork / child snapshots / valid / class reads ======
  function ultimateArtwork(parts, prefix) {
    if (!valid(parts.ultBackground)) return;
    if (valid(parts.ultimateOverlay) && valid(parts.ultimateDark) && valid(parts.ultimateFill) && parts.ultimateOverlay.GetParent() === parts.ultBackground) return;
    var overlayId = prefix + SUFFIX_ULT_OVERLAY, darkId = prefix + SUFFIX_ULT_DARK, fillId = prefix + SUFFIX_ULT_FILL;
    parts.ultimateOverlay = parts.ultBackground.FindChild(overlayId) ||
      $.CreatePanel("Panel", parts.ultBackground, overlayId);
    parts.ultimateOverlay.AddClass("HPColorsV3UltimateOverlay");
    parts.ultimateOverlay.hittest = parts.ultimateOverlay.hittestchildren = false;
    parts.ultimateOverlay.style.visibility = "collapse";
    parts.ultimateDark = parts.ultimateOverlay.FindChild(darkId) || $.CreatePanel("Image", parts.ultimateOverlay, darkId);
    parts.ultimateFill = parts.ultimateOverlay.FindChild(fillId) || $.CreatePanel("Image", parts.ultimateOverlay, fillId);
    [parts.ultimateDark, parts.ultimateFill].forEach(function (panel) {
      panel.AddClass("HPColorsV3UltimateArtwork"); panel.hittest = false;
      panel.SetImage("s2r://panorama/images/hpv3/ultimate_progress.vsvg");
    });
    stateVersion++;
  }
  function childrenOfKind(parent, names) {
    var children = valid(parent) ? parent.Children() : [], previous = childKinds.get(parent);
    var key = names.join("|");
    if (previous && previous.key === key && children.length === previous.children.length &&
        children.every(function (panel, i) { return panel === previous.children[i]; })) return previous.parts;
    var parts = children.filter(function (panel) {
      return names.some(function (name) { return panel.BHasClass(name); });
    });
    if (parent) childKinds.set(parent, { key: key, children: children, parts: parts });
    return parts;
  }

  /** @type {PanelGuard} */ function valid(panel) {
    try { return !!panel && panel.IsValid(); } catch (error) { return false; }
  }
  function has(panel, name) {
    var reads = classReads.get(panel);
    if (!reads) { reads = Object.create(null); classReads.set(panel, reads); }
    if (Object.prototype.hasOwnProperty.call(reads, name)) return reads[name];
    var value = panel.BHasClass(name);
    reads[name] = value;
    return value;
  }
  function any(names) {
    var key = names.join("|"), source = classSources[key];
    if (source && valid(source.panel) && carriers.indexOf(source.panel) >= 0 && has(source.panel, source.name)) return true;
    for (var p = 0; p < carriers.length; p++)
      for (var n = 0; n < names.length; n++) if (has(carriers[p], names[n])) {
        classSources[key] = { panel: carriers[p], name: names[n] }; return true;
      }
    delete classSources[key];
    return false;
  }
  // PART REGISTRY: every panel the renderer touches. The script is evaluated once per bar, so world tables are flat
  // constant arrays and menu-only views are built on first read.
  var WORLD_PREFIX = "HPColorsV3";
  var PIP_PARTS = ["Outline", "Empty", "Shield", "Armor", "Fill", "Healing", "Delta", "KillMarker"];
  var STATUS_LABELS = Object.freeze(["critical", "assassinate", "unkillable"]);
  // Ids/keys the world code reads by name, in STATUS_LABELS order for the three label arrays.
  var LABEL_ANCHOR_KEY = ["criticalAnchor", "assassinateAnchor", "unkillableAnchor"];
  // Stock places of CRITICAL, ASSASSINATE and UNKILLABLE (x0, y0, x1, y1), for the window union.
  var LABEL_BOXES = [[42, 80, 118, 107], [60, 86, 130, 108], [75, 72, 145, 95]];
  var LABEL_ANCHOR_ID = ["HPColorsV3CriticalAnchor", "HPColorsV3AssassinateAnchor", "HPColorsV3UnkillableAnchor"];
  var LABEL_NATIVE_ID = ["CriticalIndicator", "AssassinateIndicator", "UnkillableIndicator"];
  var ID_KILLSTREAK = "KillStreakIndicator", ID_REJUV = "RejuvenatorActive";
  var ID_BOUNTY_ANCHOR = "HPColorsV3BountyAnchor", ID_BOUNTY_PILL = "HPColorsV3Bounty", ID_BOUNTY_VALUE = "HPColorsV3BountyValue";
  var SUFFIX_ULT_OVERLAY = "UltimateOverlay", SUFFIX_ULT_DARK = "UltimateDark", SUFFIX_ULT_FILL = "UltimateFill";
  // PART_DATA: ROW_COLUMNS values per row, grouped by discovery step; row number = position. Columns: key, id, parents x2,
  // find (FIND_NAMES), flags (1 guarded, 2 owned, 4 no preview, 8 held, 16 orNull, 32 local), parentClass, cls, reparent.
  var ROW_COLUMNS = 9, CHAIN_END = 10, STOCK_END = 27, GRID_END = 36, ULT_END = 38;
  /** @type {Array<Loose>} */ var PART_DATA = [
    "motion", "HPColorsV3MotionFrame", "root", "", 0, 3, "", "", "",
    "readout", "HPColorsV3Readout", "motion", "", 0, 39, "", "", "",
    "anchor", "HPColorsV3ReadoutAnchor", "readout", "", 0, 3, "", "", "",
    "row", "HPColorsV3ReadoutRow", "anchor", "", 0, 3, "", "", "",
    "status", "UnitStatus", "root", "motion", 0, 1, "", "", "",
    "info", "InfoHealthContainer", "status", "", 0, 1, "", "", "",
    "stack", "UnitHealthbarsContainer", "info", "", 0, 1, "", "", "",
    "primary", "UnitHealthbar", "stack", "", 0, 1, "", "", "",
    "inner", "UnitHealthbarInner", "primary", "", 0, 1, "UnitHealthbarContainer", "", "",
    "fill", "unit_healthbar_lagging", "inner", "", 0, 1, "", "", "",
    "shield", "unit_healthbar_bullet_shield", "inner", "", 0, 0, "", "", "",
    "armor", "unit_healthbar_ratking_armor", "inner", "", 0, 0, "", "", "",
    "deferred", "unit_healthbar_deferred", "inner", "", 0, 4, "", "", "",
    "healing", "unit_healthbar_healing", "inner", "", 0, 0, "", "", "",
    "delta", "unit_healthbar_delta", "inner", "", 0, 0, "", "", "",
    "lines", "UnitHealthbarLines", "primary", "", 0, 0, "", "", "",
    "outline", "HPColorsV3BarOutline", "primary", "", 0, 2, "", "", "",
    "value", "UnitHealthbarValue", "info", "row", 0, 0, "", "", "",
    "hpPercent", "HPColorsV3HPPercent", "row", "", 0, 6, "", "", "",
    "name", "name", "root", "motion", 0, 0, "", "", "",
    "killMarker", "HPColorsV3KillMarker", "primary", "", 0, 2, "", "", "",
    "level", "HPColorsV3Level", "info", "row", 0, 2, "", "", "",
    "levelLabel", "unit_level_label", "info", "row", 1, 0, "", "", "level",
    "ult", "", "info", "", 2, 16, "", "unit_info_panel", "",
    "pulseOverlay", "HPColorsV3PulseOverlay", "inner", "", 0, 2, "", "", "",
    "rejuvAnchor", "HPColorsV3RejuvenatorAnchor", "root", "", 0, 2, "", "", "",
    "effects", "StatusEffects", "root", "", 0, 16, "", "", "",
    "pipGrid", "HPColorsV3PipGrid", "primary", "", 0, 2, "", "", "",
    "pipOutline", "HPColorsV3PipOutline", "pipGrid", "", 0, 3, "", "", "",
    "pipEmpty", "HPColorsV3PipEmpty", "pipGrid", "", 0, 3, "", "", "",
    "pipShield", "HPColorsV3PipShield", "pipGrid", "", 0, 3, "", "", "",
    "pipArmor", "HPColorsV3PipArmor", "pipGrid", "", 0, 3, "", "", "",
    "pipFill", "HPColorsV3PipFill", "pipGrid", "", 0, 3, "", "", "",
    "pipHealing", "HPColorsV3PipHealing", "pipGrid", "", 0, 3, "", "", "",
    "pipDelta", "HPColorsV3PipDelta", "pipGrid", "", 0, 3, "", "", "",
    "pipKillMarker", "HPColorsV3PipKillMarker", "pipGrid", "", 0, 3, "", "", "",
    "ultBackground", "unit_info_bg", "ult", "", 0, 1, "", "", "",
    "ultReady", "unit_ult_ready_icon", "ultBackground", "", 0, 1, "", "", "",
    "ultimateOverlay", "HPColorsV3UltimateOverlay", "ultBackground", "", 3, 14, "", "", ""
  ];
  // Row numbers in read order: discover() checks DISCOVER_READY first; lineageValid() walks chain, optional, then
  // valid-guarded rows. The published table's lin/ready/accessory are positions in these lists.
  var DISCOVER_READY = [4, 5, 6, 7, 8, 9, 0, 2, 3];
  var LINEAGE_CHAIN = [4, 5, 6, 7, 8, 9], LINEAGE_OPTIONAL = [17, 19], LINEAGE_VALID = [10, 11, 0, 2, 3, 16];
  var ACCESSORIES = [21, 22, 23, 36, 37, 38, 25];
  // Status sizes in class-letter order A..H: setting and game icon class (abilities.vdata m_strSmallIconCssClass).
  // status.css pairs by "ABCDEFGH"[index] (a test pins it).
  var STATUS_SCALE_KEYS = ["statusScaleFixation", "statusScaleMalice", "statusScaleScrewjab", "statusScaleDjinnsMark", "statusScaleSerratedKnives",
    "statusScaleBarrage", "statusScalePulseGrenade", "statusScaleArcticBeam"];
  // World pickups in bit order: the native class that marks the icon and the sample name the preview builds its ids and glyph from.
  var pickupClasses = ["gunpower_pickup", "movement_pickup", "casting_pickup", "survival_pickup"];
  var pickupColors = ["pickupGunColor", "pickupMovementColor", "pickupSpiritColor", "pickupSurvivalColor"];
  // ---- Menu-preview vocabulary, published on $.HPColorsV3Renderer behind getters: built on first read, so world bars never build it. ----
  var /** @type {Loose} */ publishedParts = null, /** @type {Loose} */ publishedScales = null, /** @type {Loose} */ publishedPickups = null;
  function publishedPartTable() {
    if (publishedParts) return publishedParts;
    var rows = [], i, o, k, FIND_NAMES = ["child", "traverse", "class", "runtime", "native", "derived"];
    function full(fields) {
      return Object.assign({ key: "", id: "", suffix: "", parents: [], find: "child", at: 0, owned: false, preview: true,
        lineage: "", lin: 0, ready: 0, accessory: 0, cls: "" }, fields);
    }
    var byRow = {};
    for (i = 0; i * ROW_COLUMNS < PART_DATA.length; i++) {
      o = i * ROW_COLUMNS;
      var flags = PART_DATA[o + 5], find = FIND_NAMES[PART_DATA[o + 4]];
      var def = full({ key: PART_DATA[o], id: PART_DATA[o + 1], suffix: find === "runtime" ? PART_DATA[o + 1].slice(WORLD_PREFIX.length) : "",
        parents: PART_DATA[o + 3] ? [PART_DATA[o + 2], PART_DATA[o + 3]] : [PART_DATA[o + 2]], find: find,
        at: i < CHAIN_END ? 1 : i < STOCK_END ? 2 : i < GRID_END ? 3 : i < ULT_END ? 4 : 0,
        owned: (flags & 2) !== 0, preview: (flags & 4) === 0, cls: PART_DATA[o + 7] });
      rows.push(def); byRow[i] = def;
    }
    for (k = 0; k < DISCOVER_READY.length; k++) byRow[DISCOVER_READY[k]].ready = k + 1;
    var lin = 1, lineages = [LINEAGE_CHAIN, LINEAGE_OPTIONAL, LINEAGE_VALID], names = ["chain", "optional", "valid"];
    for (k = 0; k < 3; k++) for (i = 0; i < lineages[k].length; i++) { byRow[lineages[k][i]].lineage = names[k]; byRow[lineages[k][i]].lin = lin++; }
    for (k = 0; k < ACCESSORIES.length; k++) byRow[ACCESSORIES[k]].accessory = k + 1;
    var extra = [
      full({ key: "root", find: "derived", preview: false }),
      full({ key: "stamina", id: "StaminaContainer", parents: ["root"], find: "native" }),
      full({ key: "pickupContainer", id: "StatusEffectContainer", parents: ["effects"], find: "traverse" }),
      full({ key: "killStreak", id: ID_KILLSTREAK, parents: ["ult"], find: "native" }),
      full({ key: "rejuv", id: ID_REJUV, parents: ["rejuvAnchor"], find: "native" })];
    for (i = 0; i < 3; i++) {
      extra.push(full({ key: STATUS_LABELS[i], id: LABEL_NATIVE_ID[i], parents: [LABEL_ANCHOR_KEY[i]], find: "native" }),
        full({ key: LABEL_ANCHOR_KEY[i], id: LABEL_ANCHOR_ID[i], parents: ["root"], find: "runtime", owned: true, suffix: LABEL_ANCHOR_ID[i].slice(WORLD_PREFIX.length) }));
    }
    extra.push(
      full({ key: "bountyAnchor", id: ID_BOUNTY_ANCHOR, parents: ["root"], find: "runtime", owned: true, suffix: ID_BOUNTY_ANCHOR.slice(WORLD_PREFIX.length) }),
      full({ key: "bountyPill", id: ID_BOUNTY_PILL, parents: ["bountyAnchor"], find: "runtime", owned: true, suffix: ID_BOUNTY_PILL.slice(WORLD_PREFIX.length) }),
      full({ key: "bountyValue", id: ID_BOUNTY_VALUE, parents: ["bountyAnchor"], find: "runtime", owned: true, suffix: ID_BOUNTY_VALUE.slice(WORLD_PREFIX.length) }),
      full({ key: "ultimateDark", id: WORLD_PREFIX + SUFFIX_ULT_DARK, parents: ["ultimateOverlay"], find: "runtime", owned: true, preview: false, suffix: SUFFIX_ULT_DARK }),
      full({ key: "ultimateFill", id: WORLD_PREFIX + SUFFIX_ULT_FILL, parents: ["ultimateOverlay"], find: "runtime", owned: true, preview: false, suffix: SUFFIX_ULT_FILL }));
    // Plan keys that name a derived list of panels rather than one panel (applyTo spreads them).
    var derived = ["lineWash", "pickupIcons", "pickupInners", "pickupBorders", "pickupTracks", "pickupGlyphs", "pickupKinds", "staminaIcons", "staminaEmpty", "staminaPips"];
    for (i = 0; i < derived.length; i++) extra.push(full({ key: derived[i], parents: ["root"], find: "derived", preview: false }));
    rows = rows.concat(extra);
    for (i = 0; i < rows.length; i++) Object.freeze(rows[i]);
    return (publishedParts = Object.freeze(rows));
  }
  function publishedScaleTable() {
    if (publishedScales) return publishedScales;
    var list = [], STATUS_SCALE_ICONS = ["fixated", "blood_shard", "modifier_viper_debuffdagger", "sand_phantom_passive_victim", "shiv_dagger", "pocket_damage_amp",
      "chrono_pulse_grenade", "freezing_buildup"];
    for (var i = 0; i < STATUS_SCALE_KEYS.length; i++) list.push(Object.freeze({ key: STATUS_SCALE_KEYS[i], icon: STATUS_SCALE_ICONS[i], letter: "ABCDEFGH".charAt(i) }));
    return (publishedScales = Object.freeze(list));
  }
  function publishedPickupTable() {
    if (publishedPickups) return publishedPickups;
    var list = [], PICKUP_NAMES = ["Gun", "Movement", "Spirit", "Survival"];
    for (var i = 0; i < PICKUP_NAMES.length; i++) list.push(Object.freeze({ cls: pickupClasses[i], name: PICKUP_NAMES[i], icon: PICKUP_NAMES[i].toLowerCase() }));
    return (publishedPickups = Object.freeze(list));
  }
  // A status label sits at its stock place while it is shown and not offset (no anchor panel is needed).
  function labelAtDefault(shared, key) { return shared[key + "IndicatorVisible"] && !shared[key + "OffsetX"] && !shared[key + "OffsetY"]; }
  // Shared by discover: `row` is the PART_DATA row number and `held` supplies the parents found so far.
  function findPart(row, held) {
    var o = row * ROW_COLUMNS, flags = PART_DATA[o + 5], parentClass = PART_DATA[o + 6], find = PART_DATA[o + 4], id = PART_DATA[o + 1];
    var panel = null;
    for (var i = 0; i < 2 && !panel; i++) {
      var parent = PART_DATA[o + 2 + i];
      if (parent === "") break;
      var holder = parent === "root" ? stageOf() : held[parent];
      if ((flags & 1) && parent !== "root" && !valid(holder)) { panel = null; continue; }
      if (parentClass && !holder.BHasClass(parentClass)) { panel = null; continue; }
      panel = find === 2 ? holder.Children().filter(function (child) { return child.BHasClass(PART_DATA[o + 7]); })[0]
        : find === 1 ? holder.FindChildTraverse(id) : holder.FindChild(id);
    }
    return (flags & 16) ? panel || null : panel;
  }
  // ====== DISCOVERY: carrier lineage and class classification ======
  function discoverCarriers() {
    carriers = []; ancestry = []; classSources = {};
    for (var panel = root, depth = 0; valid(panel) && depth < ANCESTRY_DEPTH; depth++) {
      var parent = panel.GetParent();
      ancestry.push({ panel: panel, parent: parent });
      if (allClasses.some(function (name) { return has(panel, name); })) carriers.push(panel);
      panel = parent;
    }
  }
  function carriersValid() {
    return ancestry.length && ancestry.every(function (entry) { return valid(entry.panel) && entry.panel.GetParent() === entry.parent; });
  }
  function criticalOutline(config, side) {
    var value = config && config.side[side];
    return !value || value.barOutlineEnabled && !value.barOutlineCustomColor;
  }
  function openUnitClasses(config) {
    if (!config || !config.shared.enabled) return [];
    return (config.side.enemy.objectiveEnabled || config.side.ally.objectiveEnabled ? objectiveClasses : []).concat(
      config.shared.neutralEnabled ? npcClasses : []);
  }
  function wakeCarriers() {
    var openKinds = openUnitClasses(settings);
    var eligible = settings && settings.shared.enabled && kind && kind.eligible;
    // A player's four nonneutral NPC tags never change ownership. Dormant bars probe kind tags every fifth check, so
    // late facts wake in <=5s and closed gates pay no extra calls (the 1s player wake stays).
    if (status.state === "dormant" && openKinds.length) dormantChecks++;
    else dormantChecks = 0;
    var wake;
    if (eligible) wake = kind && kind.kind === "player" ? allClasses.filter(function (name) {
      var at = npcClasses.indexOf(name);
      return at < 0 || at > 3;
    }) : allClasses;
    else if (kind && kind.kind === "player" && kind.side === "unknown") wake = playerClasses.concat(["enemy", "friend"]);
    else wake = playerClasses.concat(dormantChecks && dormantChecks % DORMANT_PROBE_EVERY === 0 ? openKinds
      : openKinds.length ? ["enemy", "friend"].concat(neutralClasses.slice(0, 4)) : []);
    if (!criticalOutline(settings, kind && kind.side)) wake = wake.filter(function (name) {
      return name !== "health_critical" && name !== "ShowCriticalState";
    });
    for (var i = 0; i < ancestry.length; i++) {
      var panel = ancestry[i].panel;
      if (carriers.indexOf(panel) < 0 && wake.some(function (name) { return has(panel, name); })) carriers.push(panel);
    }
  }
  // Pure over a class predicate so the menu preview classifies exactly like world bars.
  function classifyWith(anyOf, enabled, owned, config) {
    var player = anyOf(["player"]) || anyOf(["CLASS_PLAYER"]);
    // Closed gates with no inline restoration need only a cheap player wake-up probe.
    if (!player && !owned && !anyOf(openUnitClasses(config))) return { signature: "nonplayer", kind: "unknown", eligible: false };
    var neutral = anyOf(["team_neutral"]) || (enabled && anyOf(neutralClasses.slice(1)));
    var enemy = anyOf(["enemy"]), friend = anyOf(["friend"]);
    var local = player && enabled && anyOf(["LocalPlayer"]);
    var side = neutral ? "neutral" : friend ? "ally" : enemy ? "enemy" : "unknown";
    // With no open gate for this relation, kind cannot change ownership.
    if (!player && config && (neutral ? !config.shared.neutralEnabled : !config.side[side] ||
        !config.side[side].objectiveEnabled))
      return { signature: ["closed", neutral, enemy, friend].join("|"), kind: "unknown", side: side, eligible: false };
    var boss = enabled && anyOf(bossClasses);
    var objective = boss && anyOf(objectiveClasses);
    var npc = !objective && (!player || boss) && anyOf(npcClasses);
    var unitKind = objective ? "objective" : player ? "player" : npc ? "npc" : "unknown";
    var eligible = unitKind !== "unknown" && !local && !(player && npc);
    if (neutral) eligible = eligible && unitKind === "npc" && !!(config && config.shared.neutralEnabled);
    else {
      eligible = eligible && enemy !== friend;
      // Only objectives have a gate here; other NPC bars are never customized.
      if (unitKind !== "player") eligible = eligible && unitKind === "objective" && !!(config && config.side[side] &&
        config.side[side].objectiveEnabled);
    }
    // Closed unit gates need no team, spectator or critical probes; relation and kind still recheck each second so a
    // recycled bar wakes.
    if (unitKind !== "player" && !eligible) return { signature: [unitKind, neutral, enemy, friend, local].join("|"),
      kind: unitKind, side: side, eligible: false };
    var team1 = anyOf(["team1"]), team2 = anyOf(["team2"]), spectating = anyOf(["spectating"]);
    var team = team1 !== team2 ? team1 ? "team1" : "team2" : "unknown";
    eligible = eligible && !(team1 && team2);
    var flags = {};
    if (enabled && eligible && criticalOutline(config, side)) stockClasses.forEach(function (name) { flags[name] = anyOf([name]); });
    var unit = unitKind === "player" || !eligible ? "" : unitType(neutral ? "neutral" : "objective", anyOf);
    var base = [unitKind, boss, neutral, enemy, friend, !!local, team1, team2, spectating, eligible, unit].join("|");
    return { signature: base + "|" + JSON.stringify(flags), base: base, flags: flags,
      enemy: enemy, friend: friend, spectating: spectating,
      kind: unitKind, side: side, team: team, unit: unit,
      eligible: eligible };
  }
  function classify() {
    return classifyWith(any, settings && settings.shared.enabled, ledger.some(function (owner) { return owner.owned; }), settings);
  }
  function lineageParent(row) {
    var o = row * ROW_COLUMNS, parent = cache[PART_DATA[o]].GetParent();
    for (var i = 0; i < 2 && PART_DATA[o + 2 + i] !== ""; i++) if (parent === (PART_DATA[o + 2 + i] === "root" ? stageOf() : cache[PART_DATA[o + 2 + i]])) return true;
    return false;
  }
  function lineageValid() {
    if (!cache) return false;
    var i, panel;
    for (i = 0; i < LINEAGE_CHAIN.length; i++) if (!valid(cache[PART_DATA[LINEAGE_CHAIN[i] * ROW_COLUMNS]])) return false;
    for (i = 0; i < LINEAGE_CHAIN.length; i++) if (!lineageParent(LINEAGE_CHAIN[i])) return false;
    for (i = 0; i < LINEAGE_OPTIONAL.length; i++) {
      panel = cache[PART_DATA[LINEAGE_OPTIONAL[i] * ROW_COLUMNS]];
      if (!panel) continue;
      if (!valid(panel) || !lineageParent(LINEAGE_OPTIONAL[i])) return false;
    }
    for (i = 0; i < LINEAGE_VALID.length; i++) {
      panel = cache[PART_DATA[LINEAGE_VALID[i] * ROW_COLUMNS]];
      if (panel && !valid(panel)) return false;
    }
    return true;
  }
  // The direct children of the stock root live in the owned stage, which the window and the whole-HP position move.
  function stageOf() { return /** @type {Panel} */ (stage || root); }
  function discover() {
    stage = (/** @type {Panel} */ (root)).FindChild(ID_STAGE) || root;
    var found = { motion: null, readout: null, anchor: null, row: null, status: null, info: null, stack: null, primary: null, inner: null, fill: null }, i;
    for (i = 0; i < CHAIN_END; i++) found[PART_DATA[i * ROW_COLUMNS]] = findPart(i, found);
    for (i = 0; i < DISCOVER_READY.length; i++) if (!valid(found[PART_DATA[DISCOVER_READY[i] * ROW_COLUMNS]])) return false;
    // Allocation and feedback belong to the PRIMARY inner, never UnitShieldbar. The cache literal names every key
    // (baseline order first) to keep one object shape: later code only assigns.
    var next = { status: null, info: null, stack: null, primary: null, inner: null, fill: null, motion: null, anchor: null, row: null,
      shield: null, armor: null, deferred: null, healing: null, delta: null, lines: null, outline: null, value: null, hpPercent: null,
      name: null, killMarker: null, lineChildren: [], level: null, levelLabel: null, levelNumber: 0, ult: null,
      stamina: null, staminaIcons: [], staminaEmpty: [], staminaPips: [], staminaShown: false, staminaGate: "", staminaLowOn: false, staminaChecked: -Infinity, staminaStale: false, pulseOverlay: null,
      killStreak: null, rejuv: null, rejuvAnchor: null, effects: null,
      pickupIcons: [], pickupInners: [], pickupBorders: [], pickupTracks: [], pickupGlyphs: [], pickupKinds: [],
      pipGrid: null, pipOutline: null, pipEmpty: null, pipShield: null, pipArmor: null, pipFill: null, pipHealing: null, pipDelta: null, pipKillMarker: null,
      ultBackground: null, ultReady: null,
      critical: null, criticalAnchor: null, assassinate: null, assassinateAnchor: null, unkillable: null, unkillableAnchor: null,
      nativeLineCount: null, effectRow: null, effectWidth: 0, ultimateAngle: null, bounty: null, bountyAnchor: null, bountyPill: null, bountyValue: null, bountyLooked: false,
      ultimateOverlay: null, ultimateDark: null, ultimateFill: null };
    for (i = 0; i < CHAIN_END; i++) if (!(PART_DATA[i * ROW_COLUMNS + 5] & 32)) next[PART_DATA[i * ROW_COLUMNS]] = found[PART_DATA[i * ROW_COLUMNS]];
    for (i = CHAIN_END; i < STOCK_END; i++) next[PART_DATA[i * ROW_COLUMNS]] = findPart(i, next);
    cache = next; stateVersion++;
    // BAR STYLE OLD grid of THIS primary only: a recycled primary keeps its own grid inactive.
    for (i = STOCK_END; i < GRID_END; i++) cache[PART_DATA[i * ROW_COLUMNS]] = findPart(i, cache);
    cachedFacts = null; memo = null; geometry = null; lastGeometry = -Infinity;
    reconcileLines();
    reconcileLevel();
    for (i = GRID_END; i < ULT_END; i++) cache[PART_DATA[i * ROW_COLUMNS]] = findPart(i, cache);
    reconcileStamina();
    reconcileNativeIndicators();
    reconcileEffectRow();
    reconcilePickups();
    return true;
  }
  function lineChildren(parts) {
    return childrenOfKind(parts.lines, ["line_small", "line_large"]);
  }
  // The panel holding the game's status icons (window edition), looked up at discovery and on the carrier check.
  function reconcileEffectRow() {
    if (!EDITION.framing || !cache || !kind || kind.kind !== "player" || valid(cache.effectRow)) return;
    cache.effectRow = valid(cache.effects) ? cache.effects.FindChild("StatusEffectContainer") : null;
  }
  // The width of a crowded status line (more than six children), in css px; 0 otherwise. The game's row is as wide as
  // the icons that take room, so hidden ones drop out of it. A vertical column counts its icons instead.
  function crowdedWidth() {
    var row = cache.effectRow;
    if (!row) return 0;
    try {
      var count = row.GetChildCount();
      if (verticalBar(kind)) return count;
      return count > STATUS_ROW_ICONS ? Math.round(css(row, "actuallayoutwidth")) : 0;
    } catch (error) { cache.effectRow = null; return 0; }
  }
  // Is this carrier's bar upright? Only the window edition can draw one.
  function verticalBar(carrier) {
    var side = carrier && carrier.kind === "player" && settings && settings.side[carrier.side];
    return !!(EDITION.framing && side && side.hpType === "vertical");
  }
  // client.dll puts hero_<name> on the overlay's parent. Read for a vertical bar only: a known name costs one class read
  // a check; a unit without one (a target dummy) is scanned at first, then every fifth check.
  var heroName = "", heroMisses = 0;
  function readHero(next) {
    var panel = ancestry.length > 1 ? ancestry[1].panel : null;
    if (!next.eligible || !verticalBar(next) || !valid(panel)) return "";
    // A known class that is gone means the panel was reused: scan again at once.
    if (heroName) { if (has(panel, heroName)) return heroName; heroName = ""; heroMisses = 0; }
    if (heroMisses++ > 2 && heroMisses % 5) return "";
    for (var names = Object.keys(heroes()), i = 0; i < names.length && !heroName; i++) if (has(panel, names[i])) heroName = names[i];
    if (heroName) heroMisses = 0;
    return heroName;
  }
  // ====== RECONCILE: native line / level / accessory / pickup / stamina parts ======
  function reconcileLines() {
    if (!cache || !settings || !settings.shared.enabled || !kind || !kind.eligible) return;
    if (!valid(cache.lines) || cache.lines.GetParent() !== cache.primary) {
      var container = cache.primary.FindChild("UnitHealthbarLines");
      if (container !== cache.lines) {
        cache.lines = container; cache.lineChildren = []; stateVersion++; lastProbe = ""; lastFull = -Infinity;
      }
    }
    var side = sideConfig(settings, kind);
    var next = side && side.linesVisible && side.lineColorEnabled && kind.side !== "neutral" && !kind.spectating ? lineChildren(cache) : [];
    if (childKinds.has(cache.lines)) cache.nativeLineCount = childKinds.get(cache.lines).children.length;
    if (next.length !== cache.lineChildren.length || next.some(function (panel, i) { return panel !== cache.lineChildren[i]; })) {
      cache.lineChildren = next; stateVersion++; lastProbe = ""; lastFull = -Infinity;
    }
  }
  function levelNumber(panel) {
    var text = valid(panel) ? String(panel.text || "") : "";
    return text.charAt(0) === "{" ? 0 : Number(text.replace(/\D/g, ""));
  }
  function reconcileLevel() {
    if (!cache || !settings || !settings.shared.enabled || !kind || !kind.eligible || kind.kind !== "player" || kind.side !== "enemy" || !settings.side.enemy.levelsVisible) return;
    var number = levelNumber(cache.levelLabel);
    if (number !== cache.levelNumber) { cache.levelNumber = number; lastProbe = ""; lastFull = -Infinity; }
  }
  function reconcileAccessories() {
    if (!cache || !settings || !settings.shared.enabled || !kind || !kind.eligible || kind.kind !== "player") return;
    var changed = false;
    for (var i = 0; i < ACCESSORIES.length; i++) {
      var o = ACCESSORIES[i] * ROW_COLUMNS, key = PART_DATA[o], current = cache[key];
      if ((PART_DATA[o + 5] & 8) && !current) continue;
      var parentKey = PART_DATA[o + 8] || PART_DATA[o + 2], id = PART_DATA[o + 4] === 2 ? "" : PART_DATA[o + 1];
      var parent = parentKey === "root" ? stageOf() : cache[parentKey];
      // A vertical bar holds its level badge in the readout row.
      if (valid(current) && (current.GetParent() === parent || PART_DATA[o + 3] && current.GetParent() === cache[PART_DATA[o + 3]])) continue;
      var panel = !valid(parent) ? null : id ? parent.FindChild(id)
        : parent.Children().filter(function (child) { return child.BHasClass(PART_DATA[o + 7]); })[0] || null;
      if (panel !== current) { cache[key] = panel; changed = true; stateVersion++; }
    }
    if (changed) { geometry = null; invalidate("probe"); }
  }
  var statusScaleSource = null, statusScaleClasses = [];
  function reconcileNativeIndicators() {
    if (!cache || !settings || !settings.shared.enabled || !kind || !kind.eligible || kind.kind !== "player") return;
    var entries = [["killStreak", ID_KILLSTREAK, cache.ult], ["rejuv", ID_REJUV, cache.rejuvAnchor]];
    // A label at its stock place is left alone, unless it is drawn from a region.
    var /** @type {Array<Panel> | null} */ labelChildren = null, moving = !!(EDITION.framing && settings.side[kind.side] && drawnFor(settings, kind.side).to);
    for (var labelIndex = 0; labelIndex < 3; labelIndex++) {
      var key = STATUS_LABELS[labelIndex];
      if (!cache[key] && !moving && labelAtDefault(settings.shared, key)) continue;
      // One native child snapshot resolves all three label/anchor pairs, including replacements.
      if (!labelChildren) labelChildren = stageOf().Children();
      var anchorId = LABEL_ANCHOR_ID[labelIndex], nativeId = LABEL_NATIVE_ID[labelIndex], anchorKey = LABEL_ANCHOR_KEY[labelIndex];
      stateVersion++;
      cache[anchorKey] = labelChildren.filter(function (panel) { return panel.id === anchorId; })[0] || null;
      var native = labelChildren.filter(function (panel) { return panel.id === nativeId; })[0] || null;
      entries.push([key, nativeId, cache[anchorKey], native]);
    }
    entries.forEach(function (entry) {
      var current = cache[entry[0]], native = entry.length > 3 ? entry[3] : stageOf().FindChild(entry[1]);
      var parent = valid(current) ? current.GetParent() : null;
      var adopted = parent && ledger.some(function (owner) { return owner.panel === current && owner.key === LEASE_PARENT && owner.owned && owner.value === parent; });
      var next = native || (parent && (parent === entry[2] || adopted) ? current : null);
      if (next !== current) {
        cache[entry[0]] = next; stateVersion++; invalidate("facts");
      }
    });
  }
  // World pickups are native StatusEffect panels, sampled on the 3s cadence; clips and images stay engine-owned.
  function pickupParts(container, samples) {
    var result = emptyPickups();
    if (!valid(container)) return result;
    pickupClasses.forEach(function (name, bit) {
      container.FindChildrenWithClassTraverse(name).forEach(function (panel) {
        if (panel.visible === false) return;
        var entry = pickupEntries.get(panel);
        if (!entry || entry.id !== panel.id) {
          entry = samples && samples.filter(function (sample) { return sample.icon === panel; })[0] || {};
          entry.id = panel.id; pickupEntries.set(panel, entry);
        }
        if (!entry.inner || !valid(entry.inner) || !valid(entry.border) || !valid(entry.track) || entry.glyphs.some(function (glyph) { return !valid(glyph); })) {
          entry.inner = panel.FindChildTraverse("StatusEffectInner");
          entry.border = panel.FindChildTraverse("StatusEffectsBorder");
          entry.track = panel.FindChildTraverse("StatusEffectCooldownOverlay");
          entry.glyphs = panel.FindChildrenWithClassTraverse("statusEffectImage");
          var image = panel.FindChildTraverse("StatusEffectImage");
          if (valid(image) && entry.glyphs.indexOf(image) < 0) entry.glyphs.push(image);
        }
        result.pickupIcons.push(panel); result.pickupInners.push(entry.inner); result.pickupBorders.push(entry.border);
        result.pickupTracks.push(entry.track);
        result.pickupKinds.push(bit);
        Array.prototype.push.apply(result.pickupGlyphs, entry.glyphs);
      });
    });
    return result;
  }
  function reconcilePickups() {
    if (!cache) return;
    var effects = stageOf().FindChild("StatusEffects");
    // The whole-row move (styles.effects) targets this panel: a replaced row is adopted on this 3 s pass.
    if ((valid(effects) ? effects : null) !== cache.effects) {
      cache.effects = valid(effects) ? effects : null; stateVersion++; invalidate("facts");
    }
    var container = valid(effects) ? effects.FindChildTraverse("StatusEffectContainer") : null;
    var next = kind && kind.kind === "player" && kind.eligible && settings && settings.shared.pickupTimersEnabled && timerFacts.pickupAllowed ? pickupParts(container)
      : emptyPickups();
    var changed = Object.keys(next).some(function (key) {
      return next[key].length !== cache[key].length || next[key].some(function (value, i) { return value !== cache[key][i]; });
    });
    if (changed) {
      Object.keys(next).forEach(function (key) { cache[key] = next[key]; });
      stateVersion++; invalidate("facts");
    }
    lastPickups = Date.now();
  }
  function staminaWanted(carrier, config) {
    if (!config || !config.shared.enabled || !carrier || !carrier.eligible || carrier.kind !== "player" ||
        (carrier.side !== "enemy" && carrier.side !== "ally")) return false;
    var side = config.side[carrier.side];
    return side.staminaColorEnabled || side.staminaShape !== "arrow" || side.staminaWidth !== DEFAULT_STAMINA_WIDTH || side.staminaHeight !== DEFAULT_STAMINA_HEIGHT ||
      side.staminaOffsetX !== 0 || side.staminaOffsetY !== 0 || EDITION.framing && !!drawnFor(config, carrier.side, carrier.hero).to;
  }
  // Low stamina needs Custom stamina color; threshold 0 is off.
  function staminaLow(carrier, config) {
    return staminaWanted(carrier, config) && config.side[carrier.side].staminaColorEnabled && config.side[carrier.side].staminaLowThreshold > 0;
  }
  // Arrows always read their charge states. Shapes read them only for low stamina; otherwise CSS owns depletion.
  function staminaProbe(carrier, config) {
    return config.side[carrier.side].staminaShape === "arrow" || staminaLow(carrier, config);
  }
  function staminaParts(container, probe) {
    var icons = [], empty = [], pips = [];
    function collect(parent) {
      var children = valid(parent) ? parent.Children() : [], previous = childKinds.get(parent);
      var same = previous && previous.key === "stamina" && children.length === previous.children.length &&
        children.every(function (panel, i) { return panel === previous.children[i]; });
      var matches = same ? previous.parts : children.map(function (panel) { return panel.BHasClass("StaminaPipIcon"); });
      if (parent && !same) childKinds.set(parent, { key: "stamina", children: children, parts: matches });
      children.forEach(function (panel, i) {
        if (!matches[i]) { collect(panel); return; }
        icons.push(panel); pips.push(parent);
        empty.push(probe && ["PipEmpty", "StaminaRecentlyUsed", "StaminaRecentlyDepleted"].some(function (name) {
          return panel.BHasClass(name) || parent.BHasClass(name);
        }));
      });
    }
    if (valid(container)) collect(container);
    return { icons: icons, empty: empty, pips: pips };
  }
  function keepStamina(container, next) {
    cache.stamina = container; cache.staminaIcons = next.icons; cache.staminaEmpty = next.empty; cache.staminaPips = next.pips;
    stateVersion++; invalidate("probe");
  }
  // Low stamina counts only stock's empty marker `.StaminaPip.PipEmpty` (what the game draws). Pips are already
  // valid here (sampleStamina or the preview painter).
  function pipEmpties(pips) {
    return pips.map(function (pip) { return pip.BHasClass("PipEmpty"); });
  }
  // The game shows charges only after a dash (stock `.StaminaRecentlyUsed .StaminaPip`), set on an ancestor: check the
  // container, then the window root; once one shows it, only that one.
  function staminaShowing(container) {
    if (cache && cache.staminaGate) return (cache.staminaGate === "root" ? root : container).BHasClass("StaminaRecentlyUsed");
    var found = container.BHasClass("StaminaRecentlyUsed") ? "container" : (/** @type {Panel} */ (root)).BHasClass("StaminaRecentlyUsed") ? "root" : "";
    if (found && cache) cache.staminaGate = found;
    return !!found;
  }
  function reconcileStamina() {
    if (!cache || !staminaWanted(kind, settings)) return;
    var low = staminaLow(kind, settings);
    // The structure walk (container, pips, icons) runs every 3 s like pickups, or at once when a read pip is gone.
    if (low && cache.staminaLowOn && valid(cache.stamina) && !cache.staminaStale && Date.now() - cache.staminaChecked < STAMINA_STRUCTURE_MS) return;
    var container = stageOf().FindChild("StaminaContainer");
    var next = staminaParts(container, staminaProbe(kind, settings) && !low);
    var same = cache.stamina === container && next.icons.length === cache.staminaIcons.length &&
      next.icons.every(function (panel, i) { return panel === cache.staminaIcons[i] && next.pips[i] === cache.staminaPips[i]; });
    if (!same) cache.staminaGate = "";
    // A new pip tree, or low stamina just turned on, reads every state at once, so its first paint has the right color.
    if (low) next.empty = same && cache.staminaLowOn ? cache.staminaEmpty : pipEmpties(next.pips);
    cache.staminaLowOn = low; cache.staminaChecked = Date.now(); cache.staminaStale = false;
    if (!same || next.empty.some(function (value, i) { return value !== cache.staminaEmpty[i]; })) keepStamina(container, next);
  }
  // Low stamina at bar cadence: one show check and one PipEmpty read per pip; hidden charges are not read.
  function sampleStamina() {
    if (!valid(cache.stamina) || !cache.staminaPips.length) return;
    var shown = staminaShowing(cache.stamina);
    cache.staminaShown = shown;
    // HPV3_DEBUG debugFastTicks++; if (!shown) debugFastSkipped++; else debugFastReads += cache.staminaPips.length;
    if (!shown) return;
    if (!cache.staminaPips.every(valid)) { cache.staminaStale = true; rediscover = true; return; }
    var empty = pipEmpties(cache.staminaPips);
    if (empty.some(function (value, i) { return value !== cache.staminaEmpty[i]; }))
      keepStamina(cache.stamina, { icons: cache.staminaIcons, pips: cache.staminaPips, empty: empty });
  }
  // ====== SAMPLING: geometry and layer probes read from the live panels ======
  function measurement(panel) { return { valid: valid(panel) }; }
  function css(panel, key, axis, sample) {
    sample = sample || measurement(panel);
    if (!sample.valid) return 0;
    axis = axis || "x";
    if (sample[axis] === undefined) sample[axis] = Number(panel["actualuiscale_" + axis]);
    var scale = sample[axis];
    if (!(scale > 0)) {
      if (sample.x === undefined) sample.x = Number(panel.actualuiscale_x);
      scale = sample.x;
    }
    var value = Number(panel[key]);
    var result = value / scale;
    return Number.isFinite(result) && Math.abs(result) < MAX_MEASUREMENT && scale > 0 ? result : 0;
  }
  function dimensions(panel) {
    var sample = measurement(panel);
    return { width: css(panel, "actuallayoutwidth", "x", sample), height: css(panel, "actuallayoutheight", "y", sample),
      x: css(panel, "actualxoffset", "x", sample), y: css(panel, "actualyoffset", "y", sample) };
  }
  // Stock full-canvas origins: capture extent only when all contributors are laid; keep the size across our writes.
  function accessory(panel, g, left) {
    if (!valid(panel)) return null;
    var size = accessoryBounds.get(panel);
    if (!size && g.stack.width > 0 && g.stack.height > 0 && g.primary.width > 0 && g.primary.height > 0) {
      var measured = dimensions(panel);
      if (measured.width > 0 && measured.height > 0) { size = measured; accessoryBounds.set(panel, size); }
    }
    return size ? { width: size.width, height: size.height,
      x: left + (g.canvas.width - STOCK_CANVAS_WIDTH) / 2, y: STOCK_ACCESSORY_CENTER_Y - (size.height + STOCK_ACCESSORY_PAD) / 2 } : null;
  }
  // Opacity-0 (fading) panels report width 0: keep the last laid size; a never-laid panel reports 0 and waits.
  function laid(panel, sample, width) {
    sample = sample || measurement(panel);
    var size = { width: width === undefined ? css(panel, "actuallayoutwidth", "x", sample) : width, height: css(panel, "actuallayoutheight", "y", sample) };
    if (size.width > 0 && size.height > 0) laidSizes.set(panel, size);
    else if (panel && laidSizes.has(panel)) size = laidSizes.get(panel);
    return size;
  }
  // The inline #name max-width (170 stylesheet fallback) is read once, at the first geometry sample, which precedes
  // ownership.
  function nameBase(panel) {
    if (!panel) return STOCK_NAME_MAX_WIDTH;
    // A lease still pending from an earlier instance holds the stock value; the inline style is then our own write.
    var held = nameBases.has(panel) ? null : ledger.filter(function (owner) { return owner.panel === panel && owner.key === "maxWidth"; })[0];
    if (!nameBases.has(panel)) nameBases.set(panel, held ? parseFloat(String(held.stock)) : valid(panel) ? parseFloat(String(panel.style.maxWidth || "")) : NaN);
    var value = nameBases.get(panel);
    return Number.isFinite(value) ? value : STOCK_NAME_MAX_WIDTH;
  }
  // UnitStatus in stage css, its ui-scale `k`, and the HP number's own scale `j` and size: measured, so a moved number is
  // placed by what the game laid out.
  function unitBox(stage, parts, framed) {
    var status = parts.status, value = parts.value, base = valid(stage) ? Number(stage.actualuiscale_x) : 0;
    if (!(base > 0) || !valid(status) || !valid(value)) return null;
    function read(panel, key) { return Math.round(Number(panel[key]) / base * 100) / 100 || 0; }
    var box = { k: read(status, "actualuiscale_x"), j: read(value, "actualuiscale_x"),
      x: read(status, "actualxoffset") - (framed ? FRAME_PAD_X : 0), y: read(status, "actualyoffset") - (framed ? FRAME_PAD_Y : 0),
      w: read(status, "actuallayoutwidth"), h: read(status, "actuallayoutheight"),
      vw: read(value, "actuallayoutwidth"), vh: read(value, "actuallayoutheight") };
    return box.k > 0 && box.w > 0 && box.h > 0 ? box : null;
  }
  // `host` carries the window class: with it the frames span the quad, padded, so the canvas is the stock size and the
  // outermost offset includes the padding.
  function geometryOf(canvas, parts, host, unit) {
    // The world root records what the window writer left on it; only the preview's canvas is asked for the class.
    var framed = EDITION.framing && (host === root ? !!(windowHeld && windowHeld.framed) : valid(host) && host.BHasClass(WINDOW_CLASS));
    var canvasSample = measurement(canvas), statusSample = measurement(parts.status), infoSample = measurement(parts.info);
    var g = { canvas: framed ? { width: STOCK_CANVAS_WIDTH, height: STOCK_CANVAS_HEIGHT }
        : { width: css(canvas, "actuallayoutwidth", "x", canvasSample), height: css(canvas, "actuallayoutheight", "y", canvasSample) },
      status: { x: css(parts.status, "actualxoffset", "x", statusSample) - (framed ? FRAME_PAD_X : 0),
        y: css(parts.status, "actualyoffset", "y", statusSample) - (framed ? FRAME_PAD_Y : 0) },
      info: { x: css(parts.info, "actualxoffset", "x", infoSample), y: css(parts.info, "actualyoffset", "y", infoSample) },
      stack: dimensions(parts.stack), primary: dimensions(parts.primary), inner: dimensions(parts.inner),
      name: laid(parts.name) };
    // The bar size is the bar panel's own ui-scale (styles.primary): give back the unscaled layout. Its margins are in its
    // parent's css and it is centred across the stack, so its centre does not move sideways and its top stays.
    if (g.primary.width > 0 && g.stack.width > 0) { // both measured just now, so both panels are valid
      var barX = Number(parts.primary.actualuiscale_x) / Number(parts.stack.actualuiscale_x);
      g.primary.x = g.primary.x * barX + g.primary.width * (barX - 1) / 2;
      g.primary.y *= Number(parts.primary.actualuiscale_y) / Number(parts.stack.actualuiscale_y);
    }
    g.name = { width: g.name.width, height: g.name.height, maxWidth: nameBase(parts.name) };
    g.level = accessory(parts.level, g, 27);
    g.ult = accessory(parts.ult, g, 50);
    if (unit) g.unit = unitBox(canvas, parts, framed);
    return g;
  }
  function sampleGeometry() {
    // Offsets lag a scale or frame change by one layout pass; `settleGeometry` stays set, so the next tick samples.
    if (holdGeometry > 0 && geometry) { holdGeometry--; return; }
    var next = geometryOf(stageOf(), cache, root, !!kind && kind.kind !== "player");
    if (!geometry || next.inner.width > 0) geometry = next;
    lastGeometry = Date.now(); settleGeometry = false;
  }
  // checked: the caller read IsValid for this panel earlier in the same synchronous tick (the engine cannot delete it since).
  function signal(panel, layer, checked) {
    // Live clips carry padding ("rect( 0.0%, 86.6%, 100.0%, 0.0%) "); trim.
    var input = { clip: String(panel.style.clip || "").trim(), width: "", transform: "", preScale: "" };
    var percentOnly = percentRect(input) !== null;
    if (!percentOnly) {
      input.width = String(panel.style.width || "").trim();
      input.transform = String(panel.style.transform || "").trim();
      input.preScale = String(panel.style.preTransformScale2d || "").trim();
    }
    var sample = percentOnly && layer ? null : checked ? { valid: true } : measurement(panel);
    input.fillWidth = sample ? css(panel, "actuallayoutwidth", "x", sample) : 0;
    input.x = sample ? css(panel, "actualxoffset", "x", sample) : 0;
    return input;
  }
  function layerSignal(panel) {
    if (!valid(panel) || !panel.BHasClass("HasHealth")) return null;
    var input = signal(panel, true);
    input.hidden = hiddenLayers.get(panel) || false;
    return input;
  }
  // Layer visibility can change without the live clip: refresh on full paint or a changed probe. Returns whether any
  // layer's hidden state changed.
  function refreshLayerVisibility(input, parts, keys) {
    var changed = false;
    (keys || ["shield", "armor", "healing", "delta"]).forEach(function (key) {
      var signal = key === "shield" || key === "armor" ? input[key] : input.old && input.old[key];
      if (!signal) return;
      var panel = parts[key], hidden = String(panel.style.visibility || "") === "collapse" || panel.visible === false;
      if (signal.hidden !== hidden) changed = true;
      hiddenLayers.set(panel, hidden); signal.hidden = hidden;
    });
    return changed;
  }
  function signProbe(input) {
    // The signed fields in probeInput's order, then the old-bar sample; ultimateAngle, bounty and signature stay out.
    input.signature = JSON.stringify({ fill: input.fill, innerWidth: input.innerWidth, shield: input.shield, armor: input.armor,
      geometry: input.geometry, level: input.level, stamina: input.stamina, pickups: input.pickups, effects: input.effects, row: input.row, old: input.old });
    return input;
  }
  // BAR STYLE OLD: the engine draws floor(total/250) #UnitHealthbarLines at 250k/total (max 50), so the last line
  // gives the HP+shield total. New lines report FLT_MAX until laid: prefer the inline percent.
  function oldSignal(parts) {
    var lines = lineChildren(parts), last = lines.length ? lines[lines.length - 1] : null;
    var match = /^(\d+(?:\.\d+)?)%/.exec(last ? String(last.style.position || "").trim() : "");
    var width = 100, x = match ? Number(match[1]) : NaN, count = lines.length;
    if (!(x > 0)) { width = count ? css(parts.lines, "actuallayoutwidth", "x") : 0; x = last ? css(last, "actualxoffset", "x") : NaN; }
    if (!(width > 0 && x > 0)) count = x = width = 0;
    return { count: count, x: x, width: width, healing: layerSignal(parts.healing), delta: layerSignal(parts.delta) };
  }
  // A world bar's probe re-reads the HP row's height and the bar's inner width only when something observable changed:
  // the row's or fill's width, the panel, the settings, or a new geometry sample (at most 1.5 s apart).
  var /** @type {Loose} */ rowHeld = null, /** @type {Loose} */ innerHeld = null;
  function probeStamp() { return epoch + "|" + revision + "|" + lastGeometry; }
  function rowSize(panel) {
    var sample = measurement(panel), width = css(panel, "actuallayoutwidth", "x", sample), stamp = probeStamp();
    if (rowHeld && rowHeld.panel === panel && rowHeld.stamp === stamp && rowHeld.size.width === width) return rowHeld.size;
    var size = laid(panel, sample, width);
    rowHeld = width > 0 && size.height > 0 ? { panel: panel, stamp: stamp, size: size } : null;
    return size;
  }
  function innerWidth(panel, fillWidth) {
    var stamp = probeStamp();
    if (innerHeld && innerHeld.panel === panel && innerHeld.stamp === stamp && innerHeld.fill === fillWidth) return innerHeld.width;
    var width = css(panel, "actuallayoutwidth");
    innerHeld = width > 0 && fillWidth > 0 ? { panel: panel, stamp: stamp, fill: fillWidth, width: width } : null;
    return width;
  }
  // The unsigned probe input; callers attach the old-bar sample and refresh layer visibility as they need, then signProbe it.
  function probeInput(parts, sampled, fillChecked) {
    var fill = signal(parts.fill, false, fillChecked);
    var input = { fill: fill, innerWidth: fillChecked ? innerWidth(parts.inner, fill.fillWidth) : css(parts.inner, "actuallayoutwidth"),
      shield: layerSignal(parts.shield), armor: layerSignal(parts.armor), geometry: sampled, level: parts.levelNumber || 0, stamina: parts.staminaEmpty || [],
      pickups: parts.pickupKinds || [], effects: parts.effectWidth || 0, ultimateAngle: parts.ultimateAngle === undefined ? null : parts.ultimateAngle,
      bounty: Number.isSafeInteger(parts.bounty) ? parts.bounty : null,
      row: fillChecked ? rowSize(parts.row) : laid(parts.row) };
    return input;
  }
  function oldWanted(config, carrier) {
    // BAR STYLE is hero-only (unit bars keep the stock bar), so unit bars never sample the line total.
    return !!(config && config.shared.enabled && config.shared.barStyle === "old" && carrier && carrier.eligible && carrier.kind === "player");
  }
  function probe() { return signProbe(probeInput(cache, geometry, true)); }
  function length(value, width) {
    var match = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%)$/i.exec(value);
    if (!match) return null;
    var number = Number(match[1]);
    return match[2] === "%" ? number / 100 : width > 0 ? number / width : null;
  }
  function edges(input) {
    var clip = /^rect\s*\(([^)]*)\)$/i.exec(input.clip);
    return clip ? clip[1].trim().split(/\s*,\s*|\s+/) : [];
  }
  function fraction(input, innerWidth) {
    var value = innerWidth > 0 ? input.fillWidth / innerWidth : Infinity;
    if (input.x < 0 && innerWidth > 0) value = Math.min(value, (input.fillWidth + input.x) / innerWidth);
    var rect = edges(input);
    if (rect.length === 4) {
      var values = rect.map(function (edge) { return length(edge, input.fillWidth); });
      if (values.every(function (v) { return v !== null; })) value = Math.min(value, values[1] - values[3]);
    }
    var width = length(input.width, innerWidth);
    if (width !== null) value = Math.min(value, width);
    var scales = /\bscale(?:X)?\(\s*([+-]?(?:\d+\.?\d*|\.\d+))/gi, match;
    while ((match = scales.exec(input.transform))) value = Math.min(value, Number(match[1]));
    if (input.preScale.trim()) value = Math.min(value, Number(input.preScale.split(/[,\s]+/)[0]));
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  }
  function percentRect(input) {
    var rect = edges(input);
    return rect.length === 4 && !input.width && !input.transform && !input.preScale &&
      rect.every(function (edge) { return /^[+-]?[\d.]+%$/.test(edge); }) ? rect : null;
  }
  // [left, right] fractions of the bar total, or null when the layer shows nothing.
  function layerSpan(input, innerWidth) {
    if (!input || input.hidden) return null;
    var rect = percentRect(input);
    if (rect) {
      var left = Math.max(0, Math.min(1, parseFloat(rect[3]) / 100)), right = Math.max(0, Math.min(1, parseFloat(rect[1]) / 100));
      return parseFloat(rect[2]) > parseFloat(rect[0]) && right > left ? [left, right] : null;
    }
    var span = fraction(input, innerWidth);
    if (!(span > 0)) return null;
    var x = innerWidth > 0 && input.x > 0 ? input.x / innerWidth : 0;
    var clipLeft = edges(input).length === 4 ? length(edges(input)[3], input.fillWidth) : null;
    var start = x + (clipLeft === null ? 0 : clipLeft);
    return [start, start + span];
  }
  function layerRight(input, innerWidth) {
    var span = layerSpan(input, innerWidth);
    return span ? span[1] : -1;
  }
  function oldFacts(input) {
    if (!input.old) return null;
    var old = input.old, spans = {};
    [["shield", input.shield], ["armor", input.armor], ["healing", old.healing], ["delta", old.delta]].forEach(function (entry) {
      var span = layerSpan(entry[1], input.innerWidth);
      // 1e-6 steps; the plan converts with the current line total.
      spans[entry[0]] = span ? [Math.round(span[0] * 1e6) / 1e6, Math.round(span[1] * 1e6) / 1e6] : null;
    });
    return { total: old.count ? old.count * 250 * old.width / old.x : 0, spans: spans, clipped: !!percentRect(input.fill) };
  }
  function factsFrom(carrier, input, signature) {
    var fill = fraction(input.fill, input.innerWidth);
    var excluded = Math.max(0, Math.min(1, Math.max(layerRight(input.shield, input.innerWidth), layerRight(input.armor, input.innerWidth))) - fill);
    var health = fill / Math.max(fill, 1 - excluded);
    return Object.freeze({ signature: signature, eligible: carrier.eligible, kind: carrier.kind, side: carrier.side, team: carrier.team, unit: carrier.unit || "",
      hero: carrier.hero || "",
      flags: carrier.flags, enemy: carrier.enemy, friend: carrier.friend, spectating: carrier.spectating,
      geometry: input.geometry, row: input.row, level: input.level, stamina: input.stamina, pickups: input.pickups, effects: input.effects,
      ultimateAngle: input.ultimateAngle, bounty: input.bounty === undefined ? null : input.bounty,
      fraction: Number.isFinite(health) ? Math.max(0, Math.min(1, health)) : 0, fillCoverage: fill, laid: input.innerWidth > 0, old: oldFacts(input) });
  }
  function facts(input) {
    if (!cache || !kind) return { eligible: false, signature: "missing" };
    input = input || probe();
    var signature = carrierSignature + "|" + input.signature;
    if (!cachedFacts || cachedFacts.signature !== signature) cachedFacts = factsFrom(kind, input, signature);
    return cachedFacts;
  }
  function mix(left, right, amount) {
    var result = "#";
    for (var i = 1; i < 7; i += 2) {
      var a = parseInt(left.slice(i, i + 2), 16), b = parseInt(right.slice(i, i + 2), 16);
      result += ("0" + Math.round(a + (b - a) * amount).toString(16)).slice(-2);
    }
    return result;
  }
  // ====== MODEL: pure plan of one bar from facts + settings (no driver state) ======
  function pixels(value) { return String(Math.round(value * 1000000) / 1000000) + "px"; }
  function percent(scale) { return Math.round(scale * 1000000) / 10000 + "%"; }
  function translation(x, y) { return "translate3d(" + pixels(x) + ", " + pixels(y) + ", 0px)"; }
  function clamp(value, low, high) { return Math.max(low, Math.min(Math.max(low, high), value)); }
  function anchor(value, size, extent, weight, oversizedCenter) {
    return extent > size ? oversizedCenter ? (size - extent) / 2 + weight * extent : weight * extent : clamp(value, weight * extent, size - (1 - weight) * extent);
  }
  // Editable Amber/Sapphire colors; "" when the team is unknown so callers fall back.
  function teamColor(config, team) {
    return team === "team1" ? config.shared.teamAmberColor : team === "team2" ? config.shared.teamSapphireColor : "";
  }
  function bands(input, config, side, prefix, highColor) {
    return healthBand(input, config, side[prefix + "Mode"] === "fixed", side[prefix + "Low"], side[prefix + "Mid"], highColor || side[prefix + "High"]);
  }
  function healthBand(input, config, fixed, lowColor, midColor, highColor) {
    var percent = Math.floor(input.fraction * 100), low = config.shared.lowThreshold, high = config.shared.highThreshold;
    return percent <= low ? lowColor : fixed ? percent <= high ? midColor : highColor
      : percent <= high ? mix(lowColor, midColor, (percent - low) / Math.max(1, high - low))
        : mix(midColor, highColor, (percent - high) / Math.max(1, 100 - high));
  }
  // The settings of a camp's or building's own type, or null while it follows all camps / all objectives.
  function ownUnit(input, config, side) {
    var from = input.side === "neutral" ? config.shared : side;
    return input.unit && from[input.unit + "Own"] ? { high: from[input.unit + "High"], mid: from[input.unit + "Mid"], low: from[input.unit + "Low"],
      lines: from[input.unit + "LineOpacity"] } : null;
  }
  function neutralFill(input, config, own) {
    var shared = config.shared, mode = shared.neutralColorMode, high = own ? own.high : shared.neutralColor;
    return mode === "single" ? high : healthBand(input, config, mode === "fixed", own ? own.low : shared.neutralColorLow, own ? own.mid : shared.neutralColorMid, high);
  }
  function outlineColor(input) {
    return input.enemy && input.flags.health_critical && input.flags.ShowCriticalState ? "#2F0404"
      : input.enemy || input.side === "neutral" ? "#10130D" : input.friend ? "#042517"
        : input.team === "team1" ? "#937600" : input.team === "team2" ? "#4156A0" : "#10130D";
  }
  function pulseClasses(intensity, overlay) {
    return { HPColorsV3Pulse: !overlay, HPColorsV3ColorPulse: !!overlay,
      HPColorsV3PulseSubtle: intensity === 0, HPColorsV3PulseIntense: intensity === 2 };
  }
  // ==== What a paint draws, one function a bar part. Each reads the frame `c` and adds its own styles, classes, parents
  // and texts to it; what a part hands on to a later one it sets on `c` at its end. ====
  // The drawn window, the places in it and the measured bar.
  function planFrame(input, config, view) {
    var player = input.kind === "player", neutral = input.side === "neutral";
    var side = sideConfig(config, input), g = input.geometry, row = input.row;
    var known = input.side === "enemy" || input.side === "ally", surface = player && !known ? STAGE : EDITION;
    // The drawn window first: how far the parts may go hangs on it.
    var unitHp = player ? "" : neutral ? "neutral" : "objective";
    // The preview names a sample hero.
    var hero = input.hero || view && view.hero || "";
    var drawn = !player ? drawnFor(config, unitHp) : known ? drawnFor(config, input.side, hero) : null;
    if (drawn && drawn.flat && view && view.flat) drawn = drawn.flat;
    var upright = player && !!drawn && !!drawn.vertical;
    var reach = drawn ? drawn.reach : null, places = drawn && drawn.to;
    // Where a part goes from its place on the screen when it is drawn from a region of its own.
    function to(part) { return places && places[part] || STILL; }
    // Unit bars (objectives, neutral camps) keep the game's layout and take only colors; everything that moves, sizes,
    // styles or reparents below is hero-only. Camps and objectives have their own HP number options.
    var colorsEnabled = !player || side.barColorEnabled;
    var w = g.canvas.width || STOCK_CANVAS_WIDTH, h = g.canvas.height || STOCK_CANVAS_HEIGHT;
    var sx = side.barWidth / STOCK_BAR_WIDTH, sy = side.barHeight / STOCK_BAR_HEIGHT;
    // Before the first layout the chain measures 0: place a hero bar by the stock layout, so the first paint is right.
    var measured = !player || g.primary.width > 0, barHeight = measured ? g.primary.height : STOCK_BAR_HEIGHT;
    var cx = measured ? g.status.x + g.info.x + g.stack.x + g.primary.x + g.primary.width / 2 : ADOPTED_BAR_X;
    var cy = measured ? g.status.y + g.info.y + g.stack.y + g.primary.y + g.primary.height / 2 : ADOPTED_BAR_Y;
    // ui-scale lays the bar out larger from its top centre; the shift keeps its own centre in place.
    var tx = side.barOffsetX, ty = side.barOffsetY + barHeight / 2 * (1 - sy);
    var framed = !!drawn && drawn.framed;
    return { shared: config.shared, player, neutral, side, g, row, surface, unitHp, hero, drawn, upright, reach, places, to, colorsEnabled, w, h, sx, sy, measured,
      barHeight, cx, cy, tx, ty, framed, input, config, view, styles: { outline: {} }, texts: {},
      parents: player ? { status: "motion", name: "motion" } : {} };
  }
  // The bar's health colour, the OLD boxes' count, the vertical layout and the low HP pulse.
  function planHealth(c) {
    var { side, config, input, player, neutral, g, colorsEnabled, upright, hero, barHeight, surface, reach, cy, to, shared } = c;
    var highColor = side.barColorTeamHigh && teamColor(config, input.team) || side.barColorHigh;
    var own = player ? null : ownUnit(input, config, side);
    var color = neutral ? neutralFill(input, config, own) : own ? healthBand(input, config, side.barColorMode === "fixed", own.low, own.mid, own.high)
      : bands(input, config, side, "barColor", highColor);
    // BAR STYLE V2 (value "original") restores the stock masks through one root class; OLD draws 100-HP boxes once the
    // line total is known (128 boxes cover the 50-line maximum).
    var style = player ? shared.barStyle : "none", old = style === "old", total = old && input.old ? input.old.total : 0;
    var pipCount = total > 0 ? Math.max(0, Math.ceil(total / PIP_HP - 0.05)) : 0;
    if (pipCount > MAX_PIPS || !(g.primary.width > 0)) pipCount = 0;
    var pipRows = pipCount ? Math.min(Math.ceil(pipCount / PIPS_PER_ROW), PIP_TALL_ROWS) : 0;
    var /** @type {Loose} */ V = null; // the vertical layout; the places below come from it instead of the horizontal settings
    // An unlaid inner under OLD boxes (opacity 0) still has the fill's percent clip.
    var healthKnown = input.laid || !!(pipCount && input.old.clipped);
    // Unit bars pulse only the bar; player surfaces also pulse and resize HP text.
    var bandColor = color, lowPulse = !neutral && side.pulseEnabled && healthKnown && Math.floor(input.fraction * 100) <= side.pulseThreshold;
    var barPulse = lowPulse && colorsEnabled, textPulse = player && lowPulse && side.hpTextVisible && side.pulseReadout;
    var pulseModifiers = player && lowPulse && side.hpTextVisible && side.pulseReadoutModifiers;
    if (upright) V = verticalLayout(config, input.side, hero, { rows: pipRows, icons: input.effects,
      // The fill box's middle below the frame's: the drawn bar's middle, under the ultimate.
      middle: g.inner.height > 0 && g.primary.height > 0 ? g.inner.y + g.inner.height / 2 - g.primary.height / 2 : undefined,
      size: pulseModifiers ? side.pulseReadoutSize : side.verticalHpTextSize });
    var pulseHidden = !!(barPulse && side.pulseHideBar); // the ally side has no such row
    var duration = (60 / side.pulseBpm).toFixed(3) + "s";
    if (barPulse && side.pulseColorEnabled && side.pulseColorMode === "fixed") color = side.pulseColor;
    // Anchored level/ultimate badges follow the grid's vertical centre, not the hidden bar's.
    var gridLift = badgeLift(side, shared, Math.ceil(pipCount / PIPS_PER_ROW), barHeight);
    var badgeAt = function (prefix, bounds) {
      var at = surface.badge(reach, shared, prefix, badgeCentre(prefix, side, shared, bounds, g.primary.width, cy, gridLift));
      return { marginLeft: pixels(at[0] + to(prefix)[0] - bounds.width / 2), marginTop: pixels(at[1] + to(prefix)[1] - bounds.height / 2) };
    };
    Object.assign(c, { own, color, style, old, total, pipCount, pipRows, V, healthKnown, bandColor, barPulse, textPulse, pulseModifiers, pulseHidden,
      duration, gridLift, badgeAt });
  }
  // The bar: size and place, and the point the whole frame shakes about.
  function planBar({ upright, styles, sx, places, drawn, sy, tx, to, ty, V, cx, cy, barHeight, framed, h, w }) {
    // Unit bars are never reparented into the motion frame (stock layout, ui-scale and motion stay); only colors are set.
    // ui-scale, not pre-transform-scale2d: that draws the bar at its stock size first and stretches the picture, which
    // blurs the health lines and the ends of a wide bar.
    if (!upright) styles.primary = { uiScaleX: percent(sx / (places ? drawn.stretch : 1)), uiScaleY: percent(sy), transform: translation(tx + to("bar")[0], ty + to("bar")[1]) };
    else {
      var thickness = V.bar.thickness / STOCK_BAR_HEIGHT;
      var dx = V.bar.x + to("bar")[0] - cx, dy = V.bar.y + to("bar")[1] - cy + barHeight / 2 * (1 - thickness);
      // Turned about its middle, the fill runs bottom to top. The turn also turns the translation: write it turned back.
      styles.primary = { uiScaleX: percent(V.bar.length / STOCK_BAR_WIDTH), uiScaleY: percent(thickness), transform: translation(-dy, dx) + " rotateZ(-90deg)" };
    }
    var pivot = framed ? (STOCK_MOTION_ORIGIN + 100 * FRAME_PAD_Y) / (h + 2 * FRAME_PAD_Y) : STOCK_MOTION_ORIGIN / h, turnX = 50;
    // A vertical window turns about its bar's top (swingPivot), in percent of the motion frame.
    if (framed && drawn.pivot) {
      turnX = Math.round((drawn.pivot[0] + FRAME_PAD_X) / (w + 2 * FRAME_PAD_X) * 100 * 1000000) / 1000000;
      pivot = (drawn.pivot[1] + FRAME_PAD_Y) * 100 / (h + 2 * FRAME_PAD_Y);
    }
    styles.motion = { transformOrigin: turnX + "% " + String(Math.round(pivot * 1000000) / 1000000) + "%" };
  }
  // The root classes the stylesheet reads.
  function planClasses(c) {
    var { player, colorsEnabled, side, pulseHidden, old, input, framed, upright, V, style, view, pipCount, shared } = c;
    var classes = { root: { HPColorsV3Core: true, HPColorsV3Layout: player, HPColorsV3BarColored: player && colorsEnabled,
      HPColorsV3BarHidden: player && colorsEnabled && (!side.barVisible || pulseHidden), HPColorsV3Outline: player && side.barOutlineEnabled && !old,
      HPColorsV3HPText: player && side.hpTextVisible, HPColorsV3HPHidden: player && !side.hpTextVisible && input.side === "enemy",
      HPColorsV3NameHidden: player && !side.nameVisible, HPColorsV3BarLines: player, HPColorsV3LinesHidden: player && !side.linesVisible && !old } };
    if (framed) classes.root[WINDOW_CLASS] = true;
    if (upright) {
      classes.root.HPColorsV3Vertical = true;
      if (V.right) classes.root.HPColorsV3VerticalRight = true;
    }
    // V2 masks: the primary container only while unoutlined (a mask cannot be cancelled).
    if (style === "original") { classes.root.HPColorsV3BarMask = true; classes.root.HPColorsV3BarMaskPrimary = !side.barOutlineEnabled; }
    if (old) classes.root.HPColorsV3BarOld = true;
    // SHOW BOUNDS: only customized bars outline their canvas.
    if (view && view.showBounds === true) classes.root.HPColorsV3Bounds = true;
    if (pipCount) { classes.root.HPColorsV3BarPips = true; classes.pipGrid = { HPColorsV3PipGridActive: true }; }
    // Damage shake: one root class swaps the motion frame's keyframes; strength 3 is the native wiggle (no class).
    // Unit bars keep the native motion.
    if (player && !shared.damageShakeEnabled) classes.root.HPColorsV3ShakeOff = true;
    else if (player && shared.damageShakeStrength !== DEFAULT_SHAKE_STRENGTH) classes.root["HPColorsV3Shake" + shared.damageShakeStrength] = true;
    c.classes = classes;
  }
  // Status icons larger than stock.
  function planStatusSizes({ classes, shared }) {
    // hp_colors_v3_status.css (via citadel_status_effect.xml) scales the game's icon by class; the script only sets these
    // root classes and never reads or writes a native icon.
    if (statusScaleSource !== shared) {
      statusScaleSource = shared; statusScaleClasses = [];
      for (var fx = 0; fx < STATUS_SCALE_KEYS.length; fx++) {
        var fxScale = Math.round(shared[STATUS_SCALE_KEYS[fx]] / 10) * 10;
        if (fxScale > 100 && fxScale <= 250) statusScaleClasses.push("HPColorsV3Fx" + "ABCDEFGH".charAt(fx) + fxScale);
      }
    }
    for (var fxClass = 0; fxClass < statusScaleClasses.length; fxClass++) classes.root[statusScaleClasses[fxClass]] = true;
    if (statusScaleClasses.length > 0) classes.root.HPColorsV3FxOn = true;
  }
  function pulse({ side, styles, classes, duration }, part) {
    classes[part] = pulseClasses(side.pulseIntensity, false);
    Object.assign(styles[part], { animationDuration: duration, animationName: "" });
  }
  // Colors of the fill and its layers, and the low HP pulse of the bar.
  function planColors(c) {
    var { colorsEnabled, styles, color, side, neutral, barPulse, duration, classes, input } = c;
    if (colorsEnabled) {
      styles.fill = { washColor: color };
      // Neutral bars show only the bar and damage delta (it follows the enemy side); healing and shields stay stock.
      styles.delta = { washColor: side.barDeltaColor };
      if (!neutral) {
        styles.healing = { washColor: side.barHealingColor };
        styles.shield = { backgroundColor: side.barShieldColor }; styles.armor = { backgroundColor: side.barArmorColor };
        // Deferred damage (Shiv Bloodletting, Nurse Vapors): stock wash rgb(232, 127, 61) on every side.
        styles.deferred = { washColor: side.barDeferredColor };
      }
    }
    if (barPulse) {
      pulse(c, "fill");
      if (side.pulseColorEnabled && side.pulseColorMode === "gradient") {
        classes.pulseOverlay = pulseClasses(side.pulseIntensity, true);
        styles.pulseOverlay = { washColor: side.pulseColor, animationDuration: duration,
          clip: "rect(0%, " + Math.max(0, input.fillCoverage * 100) + "%, 100%, 0%)" };
      }
    }
  }
  function planLines({ player, side, input, old, styles, own }) {
    // OLD releases line color/opacity: the fallback gaps and the boxes have their own look.
    if (player && side.linesVisible && !input.spectating && !old) {
      if (side.lineOpacity !== DEFAULT_LINE_OPACITY) styles.lines = { opacity: String(side.lineOpacity / 100) };
      if (side.lineColorEnabled) styles.lineWash = { washColor: side.lineColor };
    }
    if (own && own.lines !== DEFAULT_LINE_OPACITY && !input.spectating) styles.lines = { opacity: String(own.lines / 100) };
  }
  // The kill marker on the bar; OLD draws its own.
  function planKillMarker(c) {
    var { player, side, pulseHidden, pipCount, g, classes, styles } = c;
    var markerGate = player && side.barColorEnabled && side.barVisible && !pulseHidden && side.killMarkerEnabled;
    var markerWanted = markerGate && !pipCount && g.inner.width > 0;
    classes.root.HPColorsV3KillMarker = !!markerWanted;
    if (markerWanted) {
      var markerWidth = Math.min(g.inner.width, Math.max(1, side.killMarkerWidth));
      var markerX = clamp(g.inner.x + g.inner.width * side.killMarkerThreshold / 100 - markerWidth / 2,
        g.inner.x, g.inner.x + g.inner.width - markerWidth);
      styles.killMarker = { width: pixels(markerWidth), marginLeft: pixels(markerX), backgroundColor: side.killMarkerColor };
    }
    c.markerGate = markerGate;
  }
  // BAR STYLE OLD: the 100-HP boxes.
  function planOldBoxes(c) {
    var { pipCount, total, styles, input, upright, V, side, markerGate } = c;
    var /** @type {Loose} */ oldPlan = null;
    if (pipCount) {
      // Raw engine fractions times the line total, never the shield-corrected health; HP snaps to 0.1 so clip float dust
      // cannot light a box.
      var hpOf = function (value) { return Math.round(value * total * 10) / 10; };
      var layerColor = function (part, key) { return styles[part] && styles[part][key] || ""; };
      oldPlan = { count: pipCount, max: total, hp: hpOf(input.fillCoverage),
        fill: styles.fill ? styles.fill.washColor : "", layers: [], outline: null, marker: null };
      [["shield", "backgroundColor"], ["armor", "backgroundColor"], ["healing", "washColor"], ["delta", "washColor"]].forEach(function (entry) {
        var span = input.old.spans[entry[0]];
        oldPlan.layers.push({ left: span ? hpOf(span[0]) : -1, right: span ? hpOf(span[1]) : -1, color: layerColor(entry[0], entry[1]) });
      });
      if (upright && V.right) oldPlan.flip = true;
      if (side.barOutlineEnabled) oldPlan.outline = { thickness: side.barOutlineThickness, opacity: String(side.barOutlineOpacity / 100),
        color: side.barOutlineCustomColor ? side.barOutlineColor : outlineColor(input) };
      if (markerGate) oldPlan.marker = { hp: total * side.killMarkerThreshold / 100, width: Math.max(1, side.killMarkerWidth), color: side.killMarkerColor };
    }
    c.oldPlan = oldPlan;
  }
  // CRITICAL, ASSASSINATE and UNKILLABLE.
  function planTags({ styles, side, places, parents, upright, V, to, shared }) {
    // Move an owned full-canvas anchor, not the native animated tag; zero offsets leave the native panel untouched.
    STATUS_LABELS.forEach(function (key, index) {
      if (!shared[key + "IndicatorVisible"]) styles[key] = { visibility: "collapse" };
      /** @type {Loose} */ var move = labelMove(side, shared, key);
      if (move || places) {
        parents[key] = key + "Anchor";
        move = upright ? V.labels[index] : move || STILL;
        styles[key + "Anchor"] = { transform: translation(move[0] + to(key)[0], move[1] + to(key)[1]) };
      }
    });
  }
  function planLevel(c) {
    var { side, input, classes, styles, upright, parents, g, badgeAt } = c;
    var levelShown = side.levelsVisible && input.level > 0;
    classes.root.HPColorsV3Level = !!levelShown;
    if (levelShown) {
      var tierColor = input.level >= 35 ? "#8b0000" : input.level >= 27 ? "#e53935" : input.level >= 19 ? "#ff8c00" : input.level >= 11 ? "#f0d000"
        : input.team === "team2" ? "#5B79E6" : "#E7B659";
      styles.level = { border: "2px solid " + tierColor };
      if (upright) parents.level = { parent: "row", before: side.hpTextVisible ? "value" : "hpPercent" };
      else if (g.level) Object.assign(styles.level, badgeAt("level", g.level));
    }
    c.levelShown = levelShown;
  }
  // The ultimate badge and the kill streak flame on it.
  function planUlt(c) {
    var { upright, places, side, gridLift, classes, styles, V, to, g, badgeAt, pulseHidden, color, parents, shared } = c;
    /** @type {boolean | undefined} */ var ultPlaced = upright || !!places || ultMoved(side, shared, gridLift);
    classes.root.HPColorsV3UltPlaced = ultPlaced;
    if (upright) styles.ult = { marginLeft: pixels(V.ult.x + to("ult")[0] - V.ult.size / 2), marginTop: pixels(V.ult.y + to("ult")[1] - V.ult.size / 2) };
    else if (ultPlaced && g.ult) styles.ult = badgeAt("ult", g.ult);
    if (shared.ultimateTimerEnabled) styles.ultBackground = { preTransformScale2d: String(shared.ultSize / 20) };
    if (side.barColorEnabled) {
      styles.ultBackground = styles.ultBackground || {};
      styles.ultBackground.opacity = !side.barVisible || pulseHidden ? "0.01" : "1";
    }
    if (shared.ultMode === "custom" || side.barColorEnabled)
      styles.ultReady = { washColor: shared.ultMode === "custom" ? shared.ultCustom : color };
    parents.killStreak = { parent: "ult", before: "ultBackground" };
    classes.ult = { HPColorsV3KillStreakOwner: true };
    classes.killStreak = { HPColorsV3KillStreakAdopted: true };
    // The flame is drawn for a 20 px badge and the upright one is smaller. (The ring is a share of its badge already.)
    var streak = (shared.ultimateTimerEnabled ? shared.ultSize / 20 : 1) * (upright ? V.ult.size / 20 : 1);
    if (shared.ultimateTimerEnabled || upright) styles.killStreak = { preTransformScale2d: String(streak) };
    c.ultPlaced = ultPlaced;
  }
  // The progress ring of an ultimate on cooldown.
  function planUltRing({ input, classes, styles, side, color, shared }) {
    var angle = input.ultimateAngle;
    classes.root.HPColorsV3UltimateProgress = shared.ultimateTimerEnabled && angle !== null && angle !== undefined;
    if (classes.root.HPColorsV3UltimateProgress) {
      var mode = shared.ultimateTimerColorMode;
      var progressColor = mode === "follow" ? "#FFFFFF" : mode === "fixed" ?
        shared.ultimateTimerUnavailableColor : mix(shared.ultimateTimerUnavailableColor, shared.ultimateTimerAvailableColor, angle / 360);
      styles.ultimateOverlay = { visibility: "visible", washColor: mode === "follow" ? shared.ultMode === "custom" ? shared.ultCustom :
        side.barColorEnabled ? color : "#FFFFFF" : "#FFFFFF" };
      styles.ultimateFill = { washColor: progressColor, clip: "radial(50% 50%, 0deg, " + angle + "deg)" };
      styles.ultimateDark = { washColor: progressColor, brightness: String(Math.max(0, 1 - shared.ultimateTimerDarkness / 100)) };
    }
  }
  function planEffects({ upright, classes, V, styles, to, side, surface, w, input, shared }) {
    // The whole native status-effect row moves with the bar (a single icon moved below its row is clipped). A panel above
    // its parent's top edge is never shown, so without window frames it never moves up past its native place.
    // A line wider than six icons of the largest set size is scaled about its centre into that width (window edition).
    if (upright) {
      // A column (hp_colors_v3_status.css, by these classes). Width and height are in the panel's own ui-scale.
      classes.effects = { HPColorsV3FxColumn: true, HPColorsV3FxColumnRight: V.right };
      var column = V.effects;
      styles.effects = { uiScaleX: percent(column.scale), uiScaleY: percent(column.scale), width: pixels(column.width / column.scale),
        height: pixels(column.height / column.scale), transform: translation(column.x + to("effects")[0], column.y + to("effects")[1]) };
    } else {
      var effectsMove = rowMove(side, shared), effectsX = effectsMove[0], effectsY = effectsMove[1];
      var rowAt = surface.row(effectsX, effectsY, w);
      rowAt = [rowAt[0] + to("effects")[0], rowAt[1] + to("effects")[1]];
      var lineRoom = input.effects ? surface.rowRoom(shared) : 0, crowded = lineRoom > 0 && input.effects > lineRoom;
      if (rowAt[0] || rowAt[1]) styles.effects = { transform: translation(rowAt[0], rowAt[1]) };
      if (crowded) (styles.effects || (styles.effects = {})).preTransformScale2d = String(Math.round(lineRoom / input.effects * 1000000) / 1000000);
    }
  }
  function planRejuv({ parents, upright, V, styles, to, shared }) {
    parents.rejuv = "rejuvAnchor";
    var rejuvAt = upright ? [V.rejuv.x - 147, V.rejuv.y - 68] : [shared.rejuvOffsetX, shared.rejuvOffsetY];
    styles.rejuvAnchor = { transform: translation(rejuvAt[0] + to("rejuv")[0], rejuvAt[1] + to("rejuv")[1]) };
    styles.rejuv = { transform: "rotateZ(" + shared.rejuvTilt + "deg)",
      preTransformScale2d: String(Math.round(shared.rejuvSize / 24 * 1000000) / 1000000) };
  }
  function planBounty({ input, classes, side, cy, barHeight, upright, V, surface, w, h, styles, to, texts, shared }) {
    // The kill bounty pill stays inside the bar canvas (a panel outside its parent's rect is never shown).
    if (shared.killBountyEnabled && input.enemy && Number.isSafeInteger(input.bounty) && input.bounty >= 0) {
      classes.root.HPColorsV3KillBounty = true;
      // Size scales the pill by ui-scale (stays sharp), growing down from its top centre; tilt is about its centre.
      var bountyScale = shared.killBountySize / 17;
      var bountyMoved = bountyMove(side, shared, cy, barHeight), bountyLeft = bountyMoved[0], bountyTop = bountyMoved[1];
      var bountyAt = upright ? [V.bounty.x, V.bounty.top] : surface.bounty(shared, bountyLeft, bountyTop, w, h);
      styles.bountyAnchor = { transform: translation(bountyAt[0] + to("bounty")[0], bountyAt[1] + to("bounty")[1]) };
      styles.bountyPill = {};
      if (bountyScale !== 1) styles.bountyPill.uiScale = Math.round(bountyScale * 1000) / 10 + "%";
      if (shared.killBountyTilt) styles.bountyPill.transform = "rotateZ(" + shared.killBountyTilt + "deg)";
      texts.bountyValue = String(input.bounty).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
  }
  // The pickup timers among the status effects.
  function planPickups({ styles, input, shared }) {
    if (shared.pickupTimersEnabled) {
      // Pickups keep the game's status-effect size and gaps; pickupSize and pickupSpacing size only the top-bar icons.
      styles.pickupBorders = { washColor: "#FFEFD7" };
      styles.pickupInners = (input.pickups || []).map(function (bit) { return { washColor: shared[pickupColors[bit]] }; });
      // Stock CooldownOverlay is blank for pickups: give it the border art as a full track under the engine-clipped ring.
      styles.pickupTracks = (input.pickups || []).map(function (bit) {
        return { washColor: mix("#000000", shared[pickupColors[bit]], 1 - shared.pickupBackgroundDarkness / 100).toUpperCase(),
          backgroundImage: 'url("s2r://panorama/images/hud/world_space/status_border.vsvg")',
          backgroundTextureSize: "48px", backgroundSize: "100%", zIndex: "-3", clip: "none" };
      });
      styles.pickupGlyphs = { washColor: shared.pickupGlyphColor };
    }
  }
  function planStamina({ input, config, side, classes, styles, upright, to, V, places }) {
    if (staminaWanted(input, config)) {
      var shaped = side.staminaShape !== "arrow", widthOwned = side.staminaWidth !== DEFAULT_STAMINA_WIDTH, heightOwned = side.staminaHeight !== DEFAULT_STAMINA_HEIGHT;
      var colored = side.staminaColorEnabled, charges = input.stamina || [];
      var fillColor = colored && side.staminaColorMode === "team" && teamColor(config, input.team) || side.staminaColor;
      var filled = charges.filter(function (empty) { return !empty; }).length;
      var lowStamina = colored && side.staminaLowThreshold > 0 && charges.length > 0 && filled <= side.staminaLowThreshold;
      var chargeColor = lowStamina ? side.staminaLowColor : fillColor;
      classes.stamina = { HPColorsV3StaminaCircle: side.staminaShape === "circle", HPColorsV3StaminaBox: side.staminaShape === "box" };
      styles.stamina = {};
      if (upright) styles.stamina.transform = translation(to("stamina")[0], V.stamina.top - STAMINA_STOCK_TOP + to("stamina")[1]);
      else if (places || side.staminaOffsetX || side.staminaOffsetY)
        styles.stamina.transform = translation(side.staminaOffsetX + to("stamina")[0], side.staminaOffsetY + to("stamina")[1]);
      if (colored) styles.stamina.washColor = shaped ? chargeColor : "#FFFFFF";
      styles.staminaIcons = charges.map(function (empty) {
        var icon = {};
        if (widthOwned || !shaped && heightOwned) icon.width = pixels(shaped ? side.staminaWidth : 8 * side.staminaWidth / DEFAULT_STAMINA_WIDTH);
        if (heightOwned || !shaped && widthOwned) icon.height = pixels(shaped ? side.staminaHeight : 12 * side.staminaHeight / DEFAULT_STAMINA_HEIGHT);
        if (!shaped && (widthOwned || heightOwned)) icon.backgroundSize = "100% 100%";
        if (shaped) {
          // "" clears captured native inline colors while CSS owns state.
          icon.backgroundColor = "";
          icon.borderColor = "#FFFFFF";
          icon.washColor = "#FFFFFF";
        // Inline styles cannot use stylesheet macros ("offBlack" throws): #10130D is offBlack.
        } else if (colored) icon.washColor = empty ? "#10130D" : chargeColor;
        return icon;
      });
      // Upright, the charges (2 px margins between) never pass the number row's width.
      var fit = upright && charges.length ? Math.max(0.1, (V.stamina.cap / charges.length - 2) / V.stamina.width) : 1;
      if (fit < 1) styles.staminaIcons.forEach(function (icon) {
        icon.width = pixels(V.stamina.width * fit); icon.height = pixels(V.stamina.height * fit);
        if (!shaped) icon.backgroundSize = "100% 100%";
      });
    }
  }
  function planOutline({ player, side, old, styles, input, g }) {
    if (player && side.barOutlineEnabled && !old) {
      var rim = side.barOutlineThickness;
      styles.outline.backgroundColor = side.barOutlineCustomColor ? side.barOutlineColor : outlineColor(input);
      styles.outline.opacity = String(side.barOutlineOpacity / 100);
      styles.outline.width = pixels(g.inner.width + 2 * rim);
      styles.outline.height = pixels(g.inner.height + 2 * rim);
      styles.outline.transform = translation(g.inner.x - rim, g.inner.y - rim);
    }
  }
  function planNumber(c) {
    var { healthKnown, side, upright, parents, config, input, bandColor, pulseModifiers, cx, cy, w, surface, drawn, h, row, to, V, styles, framed, textPulse } = c;
    // The percent is the bar's health fraction, in an owned label after the number; until it is known the number shows.
    var hpPercent = healthKnown && (side.hpTextFormat === "both" || side.hpTextFormat === "percent");
    if (!upright) parents.value = hpPercent ? { parent: "row", before: "hpPercent" } : "row";
    // An unknown team falls back to the bar colors.
    var hpTeam = side.hpTextColorMode === "team" && teamColor(config, input.team);
    var hpColor = hpTeam || (side.hpTextColorMode === "custom"
      ? bands(input, config, side, "hpText", side.hpTextTeamHigh && teamColor(config, input.team)) : bandColor);
    var room = Math.ceil(side.hpTextOutline), align = upright ? "center" : side.hpTextAlign;
    var readout = readoutText(side, pulseModifiers ? "pulseReadout" : "hpText", cx, cy, w), q = readout.weight;
    var place = pulseModifiers ? "pulse" : "value", spot = writtenSpot(surface.textArea(drawn, w, h, place), readout, row.width, row.height,
      !!side.hpTextTilt && (side.hpTextFormat === "both" || side.hpTextFormat === "percent"), to(place), !hpPercent);
    var x = spot[0], y = spot[1];
    if (upright) { x = V.row.x + to(place)[0]; y = V.row.top + to(place)[1]; q = 0.5; }
    styles.anchor = { width: pixels(framed ? w + 2 * FRAME_PAD_X : w), height: pixels(framed ? h + 2 * FRAME_PAD_Y : h) };
    styles.row = { horizontalAlign: align === "left" ? "right" : align === "center" ? "center" : "left" };
    // A row never laid has no extent to clamp; placement waits for its first laid sample.
    if (upright || row.width > 0 && row.height > 0) styles.row.transform = translation(x - q * w, y);
    var hpSize = !upright ? readout.size : pulseModifiers ? side.pulseReadoutSize : side.verticalHpTextSize;
    styles.value = { washColor: hpColor, fontFamily: fonts[side.hpTextFont], fontSize: pixels(hpSize),
      padding: "0px " + pixels(room), marginLeft: pixels(-room), marginRight: pixels(-room) };
    if (upright) {
      // The outline is drawn inside the label: room on every side, none taken back.
      styles.value.padding = pixels(room);
      delete styles.value.marginLeft; delete styles.value.marginRight;
    }
    if (side.hpTextOutline !== DEFAULT_HP_TEXT_OUTLINE) styles.value.textShadow = "0px 0px 0px " + side.hpTextOutline + " #10130D";
    // Tilt rotates the adopted label only; the row keeps the geometry translate. 0 stays level (CSS).
    var hpTilt = upright ? 0 : side.hpTextTilt;
    if (hpTilt) styles.value.transform = "rotateZ(" + hpTilt + "deg)";
    if (textPulse) pulse(c, "value");
    if (hpPercent) planPercent(c, hpColor, hpSize, room, hpTilt);
  }
  // The percent after the number, or alone.
  function planPercent(c, hpColor, hpSize, room, hpTilt) {
    var { side, input, styles, classes, texts, upright, textPulse } = c;
    var percentOnly = side.hpTextFormat === "percent", percentValue = Math.round(input.fraction * 100);
    percentValue = Math.max(input.fraction > 0 ? 1 : 0, Math.min(100, percentValue));
    classes.root.HPColorsV3HPPercent = true;
    classes.root.HPColorsV3HPPercentOnly = percentOnly;
    texts.hpPercent = (percentOnly ? "" : "/ ") + percentValue + "%";
    // Same look as the number; the gap after it scales with the font. Tilt turns the whole row so both read as one line.
    styles.hpPercent = { washColor: hpColor, fontFamily: styles.value.fontFamily, fontSize: styles.value.fontSize,
      padding: styles.value.padding, marginLeft: pixels((percentOnly ? 0 : Math.round(0.3 * hpSize)) - room), marginRight: pixels(-room) };
    // Upright the labels keep their room on all sides and only take it back between each other.
    if (upright) { styles.hpPercent.marginLeft = pixels(percentOnly ? 0 : Math.round(0.3 * hpSize) - 2 * room); delete styles.hpPercent.marginRight; }
    if (styles.value.textShadow) styles.hpPercent.textShadow = styles.value.textShadow;
    if (hpTilt) {
      delete styles.value.transform;
      if (styles.row.transform) styles.row.transform += " rotateZ(" + hpTilt + "deg)";
    }
    if (textPulse) pulse(c, "hpPercent");
  }
  // The game's own number of a hero whose HP number is off.
  function planNativeNumber({ styles, classes, upright, to, input, w, h, V }) {
    // The original label stays in InfoHealthContainer (native show/fade); compensate the compact frame's 65px top and
    // centred width.
    if (!upright) { styles.value = { marginTop: pixels(66 + to("value")[1]), marginRight: pixels((input.friend ? 20 : 10) + (w - 100) / 2 - to("value")[0]) }; return; }
    // Under the badge's row, where the vertical number would be. The row is placed for the badge alone, too.
    styles.value = { marginTop: pixels(V.row.top + to("native")[1]), marginRight: pixels(30 + (w - 100) / 2 - to("native")[0]) };
    if (!classes.root.HPColorsV3Level) return;
    styles.anchor = { width: pixels(w + 2 * FRAME_PAD_X), height: pixels(h + 2 * FRAME_PAD_Y) };
    styles.row = { horizontalAlign: "center", transform: translation(V.row.x + to("value")[0] - w / 2, V.row.top + to("value")[1]) };
  }
  // The HP number of a camp or an objective at its own spot.
  function planUnitNumber({ unitHp, g, surface, drawn, input, parents, classes, styles, shared }) {
    // Unit HP number: Always show is a root class (world.css keeps unkillable hidden); a custom spot replaces stock
    // rotateZ(-3deg), so offsets 0 and tilt -3 match stock.
    var offX = shared[unitHp + "HpOffsetX"], offY = shared[unitHp + "HpOffsetY"];
    var tilt = shared[unitHp + "HpTilt"], unit = g.unit;
    if (unit) {
      // The 40 css UnitStatus box would not draw a number wholly outside it: the readout row rebuilds that box at the
      // unit's ui-scale and reaches past it, so offset 0 is the stock place and the bar is not touched. The frames
      // above the row stay the whole stage (window edition: the quad), so the number overlaps every ancestor.
      // No slider end may lose it: inside the reach (window edition), else the canvas and the stage.
      var k = unit.k, j = unit.j || k, boss = k > 1.5;
      // The label's size (its own scale), or an estimate while it is collapsed; never more than twice that.
      var vw = Math.min(unit.vw || UNIT_NUMBER_WIDTH * j, 2 * UNIT_NUMBER_WIDTH * j);
      var vh = Math.min(unit.vh || UNIT_NUMBER_HEIGHT * j, 2 * UNIT_NUMBER_HEIGHT * j);
      var half = turned(vw / 2, vh / 2, tilt);
      var area = surface.numberArea(drawn);
      var centreX = unit.x + unit.w - (boss ? 15 : input.friend ? 20 : 10) * k - vw / 2;
      var centreY = unit.y + (boss ? 5 : 1) * k + vh / 2;
      var by = spin(offX * k, offY * k, tilt);
      var keptX = clamp(by[0], area.x0 + half[0] - centreX, area.x1 - half[0] - centreX);
      var keptY = clamp(by[1], area.y0 + half[1] - centreY, area.y1 - half[1] - centreY);
      if (keptX !== by[0] || keptY !== by[1]) {
        var back = spin(keptX / k, keptY / k, -tilt);
        offX = Math.round(back[0] * 1000) / 1000; offY = Math.round(back[1] * 1000) / 1000;
      }
      parents.value = "row";
      classes.root.HPColorsV3UnitNumber = true; // the motion frame is drawn above the bar
      // Flow and vertical alignment are the class's (world.css): aliases cannot be cleared from a lease. The sideways
      // alignment is leased, because a hero's released 'right' stays inline and would beat the class.
      styles.row = { horizontalAlign: "left", uiScale: Math.round(unit.k * 1000) / 10 + "%", padding: pixels(UNIT_ROW_PAD), width: pixels(unit.w / unit.k + 2 * UNIT_ROW_PAD),
        height: pixels(unit.h / unit.k + 2 * UNIT_ROW_PAD), marginLeft: pixels(unit.x - UNIT_ROW_PAD * unit.k),
        marginTop: pixels(unit.y - UNIT_ROW_PAD * unit.k) };
    }
    styles.value = { transform: translation(offX, offY) + " rotateZ(" + tilt + "deg)" };
  }
  function planName({ player, config, pipRows, sy, side, w, surface, drawn, h, g, to, upright, places, styles, V, input, shared }) {
    var rise = player ? nameRise(shared, pipRows, sy) : 0, nameOffsetY = side.nameOffsetY - rise;
    var name = nameText(side, shared, w, rise), nameRoom = name.room, weight = name.weight, nameAlign = side.nameAlign;
    var nameAt = writtenSpot(surface.textArea(drawn, w, h, "name"), name, g.name.width, g.name.height, !!(name.tilt && g.name.width > 0 && g.name.height > 0), to("name"));
    var nameX = nameAt[0], nameY = nameAt[1] - 45;
    // Customized names are level by CSS (`.WindowRoot #name`); NAME TILT rotates after the offset.
    var nameTilt = shared.nameTilt, nameRotation = nameTilt ? "rotateZ(" + nameTilt + "deg)" : "";
    if (player && side.nameVisible && (upright || places || side.nameAlign !== "center" || side.nameOffsetX || nameOffsetY || nameTilt ||
        side.nameColorEnabled || side.nameSize !== DEFAULT_NAME_SIZE || side.nameOutline !== DEFAULT_NAME_OUTLINE)) {
      // The label box and its text grow the same way (stock #name centres both).
      var nameGrowth = upright || nameAlign === "center" ? "center" : nameAlign === "left" ? "right" : "left";
      var nameSize = upright ? side.verticalNameSize : side.nameSize;
      styles.name = { padding: "2px " + pixels(nameRoom) + " 0px " + pixels(nameRoom), maxWidth: pixels((Number.isFinite(g.name.maxWidth) ? g.name.maxWidth : STOCK_NAME_MAX_WIDTH) + 2 * (nameRoom - 2)),
        horizontalAlign: nameGrowth, textAlign: nameGrowth };
      if (nameSize !== DEFAULT_NAME_SIZE) {
        styles.name.fontSize = pixels(nameSize); styles.name.maxHeight = pixels(Math.ceil(nameSize * 1.5));
      }
      // Upright, the name is level and centred at the stock margin-top's 45.
      if (upright) styles.name.transform = translation(to("name")[0] + nameShift(V, g.name.width), V.name.top - 45 + to("name")[1]);
      // A name never laid has no extent to clamp; its translate waits for the first laid sample.
      else if ((places || nameAlign !== "center" || side.nameOffsetX || nameOffsetY) && g.name.width > 0 && g.name.height > 0)
        styles.name.transform = translation(nameX - weight * w, nameY) + (nameRotation ? " " + nameRotation : "");
      else if (nameRotation) styles.name.transform = nameRotation;
      if (side.nameColorEnabled) styles.name.color = (side.nameColorMode === "team" && teamColor(config, input.team) || side.nameColor) + (input.spectating ? "80" : "");
      if (side.nameOutline !== DEFAULT_NAME_OUTLINE) styles.name.textShadow = "0px 0px 0px " + side.nameOutline + " #10130Dee";
    }
  }
  function plan(input, config, view) {
    if (!config || !config.shared.enabled || !input.eligible || !input.geometry || !sideConfig(config, input)) return EMPTY_PLAN;
    var /** @type {Loose} */ c = planFrame(input, config, view), numberShown = c.side.hpTextVisible, g = c.g;
    planHealth(c);
    if (c.player) planBar(c);
    planClasses(c);
    if (c.player) planStatusSizes(c);
    // Upright, the number and the level badge share the readout row; the number goes in first, the badge before it.
    if (c.upright && numberShown) c.parents.value = { parent: "row", before: "hpPercent" };
    planColors(c); planLines(c); planKillMarker(c); planOldBoxes(c);
    if (c.player) { planTags(c); planLevel(c); planUlt(c); planUltRing(c); planEffects(c); planRejuv(c); planBounty(c); planPickups(c); planStamina(c); }
    planOutline(c);
    if (c.player) (numberShown ? planNumber : planNativeNumber)(c);
    else if (config.shared[c.unitHp + "HpPositionEnabled"]) planUnitNumber(c);
    c.classes.root.HPColorsV3UnitHPAlways = !!c.unitHp && config.shared[c.unitHp + "HpTextMode"] === "always";
    planName(c);
    return { styles: c.styles, classes: c.classes, parents: c.parents, texts: c.texts, old: c.oldPlan, window: c.drawn,
      settle: !!(!c.measured || !c.upright && (c.levelShown && !g.level || c.ultPlaced && !g.ult)) };
  }
  // The memo key both paint paths (tick's memoisedPlan and the timer-fact fast path in setTimerFacts) use; timer facts are not in it.
  function memoKey(input) { return input.signature + "|" + epoch + "|" + revision + "|" + showBounds; }
  function memoisedPlan(input) {
    var key = memoKey(input);
    if (!memo || memo.key !== key) { memo = { key: key, value: plan(input, settings, { showBounds: showBounds }) }; status.plansComputed++; }
    return memo.value;
  }
  // ==== LEASE: style property table, write-if-changed, restore, claim and apply of the ledger ====
  // Assigning "" fails to parse for some properties (textShadow): clear with null; shorthand-backed longhands clear
  // the shorthand and rewrite the siblings.
  var STYLE_ALIASES = {
    margin: ["marginTop", "marginRight", "marginBottom", "marginLeft"],
    // A value written on release would override the smaller scale the game gives trooper bars.
    uiScale: ["uiScaleX", "uiScaleY"],
    font: ["fontFamily", "fontSize", "fontStyle", "fontWeight", "fontStretch"],
    animation: ["animationName", "animationDuration", "animationTimingFunction", "animationDelay",
      "animationIterationCount", "animationDirection", "animationFillMode", "animationFrameTime"],
    // borderColor is an alias of border; clearing it alone throws.
    border: ["borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
      "borderTopStyle", "borderRightStyle", "borderBottomStyle", "borderLeftStyle"],
    // backgroundSize is a layer alias of backgroundImage: clearing it alone throws and the read-back is not writable,
    // so the layer is cleared whole. Owners write the layer together or own no image.
    backgroundImage: [],
  };
  // Released with these, not null: a null clear leaves a moved #name aligned in game; horizontalAlign cannot be cleared
  // alone, so the HP row gets its stylesheet value (world.css, menu.css). A style property new to the leases needs an
  // entry here unless a null clear is proven for it (tests/canvas-window.test.js).
  var EXPLICIT_STOCK = { name: { horizontalAlign: "center", textAlign: "center" }, row: { horizontalAlign: "right", uiScale: "100%" } };
  function aliasBase(key) {
    if (/^margin(Top|Right|Bottom|Left)$/.test(key)) return "margin";
    if (key === "uiScaleX" || key === "uiScaleY") return "uiScale";
    if (key === "fontSize" || key === "fontFamily") return "font";
    if (key === "animationDuration" || key === "animationName") return "animation";
    if (key === "borderColor") return "border";
    if (key === "backgroundPosition" || key === "backgroundSize" || key === "backgroundTextureSize" || key === "backgroundRepeat") return "backgroundImage";
    return "";
  }
  function writeStyle(panel, key, value) {
    try {
      var base = value === "" ? aliasBase(key) : "";
      if (base) {
        var keep = STYLE_ALIASES[base].map(function (sibling) { return sibling === key ? "" : String(panel.style[sibling] || ""); });
        panel.style[base] = null;
        STYLE_ALIASES[base].forEach(function (sibling, i) { if (keep[i] !== "") panel.style[sibling] = keep[i]; });
      } else panel.style[key] = value === "" ? null : value;
    } catch (/** @type {Loose} */ error) {
      throw new Error(String(error && error.message || error) + " (" + key + "=" + JSON.stringify(value) + ")");
    }
  }
  // BAR STYLE OLD grid: 10 boxes per row (1,000 HP), rows grow up, over four compress; layers clip rows like the
  // engine's HP layers. Boxes are our own children: write-only caches replace the ledger.
  var PIP_HP = 100, PIPS_PER_ROW = 10, ROW_HP = 1000, PIP_ROW_PX = 6, PIP_TALL_ROWS = 4, PIP_WIDTH_PERCENT = 8.5, PIP_GRID_LEFT = 6, PIP_GRID_WIDTH = 70; // px, world.css
  var PIP_LAYERS = ["Shield", "Armor", "Healing", "Delta"];
  var EMPTY_CLIP = "rect(0%, 0%, 100%, 0%)";
  function oldBoxPosition(index, rows, hp, flip) {
    var row = Math.floor(index / PIPS_PER_ROW);
    return (index % PIPS_PER_ROW * 100 / PIPS_PER_ROW + PIP_WIDTH_PERCENT * hp / PIP_HP).toFixed(3) + "% " +
      ((flip ? row : rows - 1 - row) * 100 / rows).toFixed(3) + "% 0px";
  }
  // Percent of a row's width at hp HP into that row: whole boxes plus the share of the next.
  function rowX(hp) {
    if (!(hp > 0)) return 0;
    if (hp >= ROW_HP) return 100;
    var column = Math.floor(hp / PIP_HP);
    return column * 100 / PIPS_PER_ROW + PIP_WIDTH_PERCENT * (hp - column * PIP_HP) / PIP_HP;
  }
  function pipReady(parts) {
    return valid(parts.pipGrid) && PIP_PARTS.every(function (name) { return !!parts["pip" + name]; });
  }
  function paintOld(parts, old) {
    if (!old || !pipReady(parts)) return 0;
    var writes = 0, grid = parts.pipGrid, state = grid.HPColorsV3PipState;
    function put(panel, applied, key, value) {
      if (applied[key] === value) return;
      applied[key] = undefined; writeStyle(panel, key, value); applied[key] = value; writes++;
    }
    function create(parent, className) {
      var panel = $.CreatePanel("Panel", parent, "");
      panel.hittest = false; panel.AddClass(className); return panel;
    }
    if (!state || state.empty !== parts.pipEmpty) {
      // A lost cache (script reinclusion) must not leave an orphaned second set of boxes.
      PIP_PARTS.forEach(function (name) { if (name !== "KillMarker") parts["pip" + name].RemoveAndDeleteChildren(); });
      state = grid.HPColorsV3PipState = { empty: parts.pipEmpty, layers: {}, applied: {}, grid: {}, layout: "", spans: {}, outline: "", marker: "" };
      PIP_PARTS.forEach(function (name) { state.applied[name] = {}; });
    }
    // `flip`: rows stack the other way, for an upright bar on the hero's right.
    var flip = !!old.flip, count = old.count, rows = Math.ceil(count / PIPS_PER_ROW), layout = count + ":" + old.max + (flip ? ":flip" : "");
    function above(r) { return flip ? r : rows - 1 - r; }
    if (!!state.flip !== flip) {
      state.flip = flip;
      for (var made in state.layers) state.layers[made].shown = -1;
    }
    // A layer's rows are created on first use; each box keeps its column for life.
    function layer(name, wanted, rim) {
      var entry = state.layers[name];
      if (!entry) { if (!wanted) return null; entry = state.layers[name] = { rows: [], shown: -1 }; }
      while (entry.rows.length < rows) {
        var row = { panel: create(parts["pip" + name], "HPColorsV3PipRow"), applied: {}, boxes: /** @type {Array<Loose>} */ ([]) };
        for (var c = 0; c < PIPS_PER_ROW; c++) {
          var item = { panel: create(row.panel, rim ? "HPColorsV3PipOutlineBox" : "HPColorsV3Pip"), applied: {} };
          if (!rim) put(item.panel, item.applied, "position", (c * 100 / PIPS_PER_ROW).toFixed(3) + "% 0px 0px");
          row.boxes.push(item);
        }
        entry.rows.push(row);
      }
      // Percent rows move only when the row count changes; rims place their px rows themselves.
      if (!rim && entry.shown !== rows) {
        entry.rows.forEach(function (row, r) {
          put(row.panel, row.applied, "visibility", r < rows ? "visible" : "collapse");
          if (r >= rows) return;
          put(row.panel, row.applied, "position", "0px " + (above(r) * 100 / rows).toFixed(3) + "% 0px");
          put(row.panel, row.applied, "height", (100 / rows).toFixed(3) + "%");
        });
        entry.shown = rows;
      }
      return entry;
    }
    // Show [left, right) HP of the grid total: one clip per row, written only when it moves.
    function clip(name, entry, left, right) {
      var key = layout + ":" + left + ":" + right;
      if (!entry || state.spans[name] === key) return;
      var none = !(right - left > 0.05);
      for (var r = 0; r < rows; r++) {
        var row = entry.rows[r], a = none ? 0 : rowX(left - r * ROW_HP), b = none ? 0 : rowX(right - r * ROW_HP);
        put(row.panel, row.applied, "clip", b - a > 1e-9 ? "rect(0%, " + b.toFixed(3) + "%, 100%, " + a.toFixed(3) + "%)" : EMPTY_CLIP);
      }
      state.spans[name] = key;
    }
    var empty = layer("Empty", true), fill = layer("Fill", true);
    if (state.layout !== layout) {
      put(grid, state.grid, "height", Math.min(rows, PIP_TALL_ROWS) * PIP_ROW_PX + "px");
      for (var r = 0; r < rows; r++) for (var c = 0; c < PIPS_PER_ROW; c++) {
        var index = r * PIPS_PER_ROW + c, item = empty.rows[r].boxes[c], shown = index < count;
        put(item.panel, item.applied, "visibility", shown ? "visible" : "collapse");
        if (shown) put(item.panel, item.applied, "width", (PIP_WIDTH_PERCENT * Math.min(PIP_HP, old.max - index * PIP_HP) / PIP_HP).toFixed(3) + "%");
      }
      state.layout = layout;
    }
    put(parts.pipFill, state.applied.Fill, "washColor", old.fill);
    clip("Fill", fill, 0, old.hp);
    PIP_LAYERS.forEach(function (name, l) {
      var span = old.layers[l], entry = layer(name, span.right - span.left > 0.05);
      if (!entry) return;
      put(parts["pip" + name], state.applied[name], "washColor", span.color);
      clip(name, entry, span.left, span.right);
    });
    // Rims are solid px backers (box ± thickness) under the empty boxes; only a row-count change rewrites them.
    var rim = old.outline, outlineKey = rim ? [layout, rim.thickness, rim.opacity, rim.color].join("|") : "off";
    if (state.outline !== outlineKey) {
      put(parts.pipOutline, state.applied.Outline, "visibility", rim ? "visible" : "collapse");
      if (rim) {
        put(parts.pipOutline, state.applied.Outline, "opacity", rim.opacity);
        var rims = layer("Outline", true, true), t = rim.thickness;
        var rowStep = Math.min(rows, PIP_TALL_ROWS) * PIP_ROW_PX / rows, columnStep = PIP_GRID_WIDTH / PIPS_PER_ROW;
        var hpWidth = PIP_GRID_WIDTH * PIP_WIDTH_PERCENT / 100 / PIP_HP;
        rims.rows.forEach(function (row, r) {
          put(row.panel, row.applied, "visibility", r < rows ? "visible" : "collapse");
          if (r >= rows) return;
          put(row.panel, row.applied, "position", "0px " + pixels(rowStep * above(r) - t) + " 0px");
          put(row.panel, row.applied, "height", pixels(rowStep * 0.8 + 2 * t));
          row.boxes.forEach(function (item, c) {
            var index = r * PIPS_PER_ROW + c, shown = index < count;
            put(item.panel, item.applied, "visibility", shown ? "visible" : "collapse");
            if (!shown) return;
            put(item.panel, item.applied, "position", pixels(columnStep * c - t) + " 0px 0px");
            put(item.panel, item.applied, "width", pixels(hpWidth * Math.min(PIP_HP, old.max - index * PIP_HP) + 2 * t));
            put(item.panel, item.applied, "backgroundColor", rim.color);
          });
        });
      }
      state.outline = outlineKey;
    }
    // Kill marker: a vertical tick at the threshold HP inside the box holding it.
    var mark = old.marker, markerKey = mark ? [layout, mark.hp, mark.width, mark.color].join("|") : "off";
    if (state.marker !== markerKey) {
      var marker = parts.pipKillMarker, applied = state.applied.KillMarker;
      put(marker, applied, "visibility", mark ? "visible" : "collapse");
      if (mark) {
        var at = Math.max(0, Math.min(count - 1, Math.floor(mark.hp / PIP_HP)));
        var inside = Math.max(0, Math.min(Math.min(PIP_HP, old.max - at * PIP_HP), mark.hp - at * PIP_HP));
        put(marker, applied, "position", oldBoxPosition(at, rows, inside, flip));
        put(marker, applied, "height", (80 / rows).toFixed(3) + "%");
        put(marker, applied, "width", pixels(mark.width));
        put(marker, applied, "marginLeft", pixels(-mark.width / 2));
        put(marker, applied, "backgroundColor", mark.color);
      }
      state.marker = markerKey;
    }
    return writes;
  }
  // target = { root, parts, ledger, settle, rediscover }. A native setter may change the panel then throw, so
  // restore() and claim() forget owner.value before each call and the next paint writes again.
  function restore(owner) {
    if (owner.key === LEASE_PARENT) {
      if (!valid(owner.stockParent)) return false;
      if (owner.owned || owner.value !== owner.stockParent) {
        owner.value = undefined;
        owner.panel.SetParent(owner.stockParent);
        if (owner.panel.GetParent() !== owner.stockParent) throw new Error("Native parent restoration rejected");
        if (valid(owner.stockNext) && owner.stockNext.GetParent() === owner.stockParent) owner.stockParent.MoveChildBefore(owner.panel, owner.stockNext);
        else if (valid(owner.stockPrevious) && owner.stockPrevious.GetParent() === owner.stockParent) owner.stockParent.MoveChildAfter(owner.panel, owner.stockPrevious);
        owner.value = owner.stockParent;
      }
    } else if (owner.key.indexOf(LEASE_CLASS) === 0) {
      if (owner.owned || owner.value !== owner.stockClass) {
        owner.value = undefined;
        owner.panel.SetHasClass(owner.key.slice(LEASE_CLASS.length), owner.stockClass); owner.value = owner.stockClass;
      }
    } else {
      var value = owner.captured ? owner.stock : "";
      if (owner.owned || owner.value !== value) { owner.value = undefined; writeStyle(owner.panel, owner.key, value); owner.value = value; }
    }
    owner.owned = false;
    return true;
  }
  // applyTo keeps scratch state at module level (no per-paint allocation; it never re-enters). The ledger index lasts
  // until the ledger changes; owners are stamped per call from a random base so an older script's never match.
  var applyStamp = 0, /** @type {Loose} */ applyIndexes = null, applyClean = true, wantCount = 0, /** @type {Loose} */ wantPanel = null, /** @type {Loose} */ wantKey = null, /** @type {Loose} */ wantPart = null, /** @type {Loose} */ wantValue = null, /** @type {Loose} */ wantBefore = null;
  var applyWatch = [], /** @type {Loose} */ appliedWatch = null, /** @type {Loose} */ applyIndex = null, /** @type {Loose} */ applyDead = null, /** @type {Loose} */ classKeys = null, NONE = [];
  function ledgerIndex(list) {
    if (!applyIndexes) {
      applyIndexes = new WeakMap(); classKeys = Object.create(null); applyStamp = Math.floor(Math.random() * 1e9) * 1e3;
      wantPanel = []; wantKey = []; wantPart = []; wantValue = []; wantBefore = [];
    }
    var entry = applyIndexes.get(list);
    if (entry && entry.len === list.length) return entry;
    var map = new Map();
    for (var i = 0; i < list.length; i++) {
      var owner = list[i], keys = map.get(owner.panel);
      if (!keys) map.set(owner.panel, keys = new Map());
      keys.set(owner.key, owner);
    }
    entry = { len: list.length, map: map };
    applyIndexes.set(list, entry);
    return entry;
  }
  function dropIndex(list) { if (applyIndexes) applyIndexes.delete(list); }
  function want(panel, key, part, value, before) {
    var i = wantCount++;
    wantPanel[i] = panel; wantKey[i] = key; wantPart[i] = part; wantValue[i] = value; wantBefore[i] = before;
    var keys = applyIndex.get(panel), owner = keys && keys.get(key);
    if (owner) owner.seen = applyStamp;
  }
  // Leases are validated at the carrier check, not per property per paint; an invalid planned part outside the ledger
  // makes the paint unclean, so it is retried.
  function available(panel) {
    if (!panel) return false;
    if (applyIndex.has(panel)) return true;
    if (valid(panel)) { applyWatch.push(panel); return true; }
    applyClean = false;
    return false;
  }
  function wantStyles(panel, styles, part) {
    if (!available(panel)) return;
    if (styles === undefined || styles === null) Object.keys(styles);
    for (var key in styles) want(panel, key, part, styles[key]);
  }
  // The engine deletes leased panels (UnitHealthbarLines children as the bar total drops) and calls on them throw:
  // drop their leases and rediscover next tick. Live-panel failures still throw.
  function panelName(panel) {
    try { return panel.id || "(anonymous)"; } catch (error) { return "(unreadable)"; }
  }
  function deleted(target, panel, part, key, error) { // oxlint-disable-line no-unused-vars -- the debug build's log line reads all of them
    if (valid(panel)) return false;
    if (!applyDead) applyDead = new Set();
    if (!applyDead.has(panel)) {
      applyDead.add(panel); target.rediscover = true;
      // HPV3_DEBUG $.Msg("[HPV3] renderer dropped deleted panel part=" + part + " key=" + key + " id=" + panelName(panel) + ": " + String(error));
    }
    return true;
  }
  // The race and rollback debug lines print this, naming the ledger part and panel.
  function annotate(error, part, panel) {
    return new Error(String(error && error.message || error) + " part=" + part + " id=" + panelName(panel));
  }
  function prune(list) {
    if (!applyDead) return;
    for (var j = list.length - 1; j >= 0; j--) if (applyDead.has(list[j].panel)) list.splice(j, 1);
    dropIndex(list); stateVersion++;
  }
  function claim(target, list, entry, panel, key, part, value, before) {
    var keys = entry.map.get(panel), owner = keys && keys.get(key), written = 0;
    if (!owner) {
      owner = { panel: panel, key: key, part: part, value: undefined, owned: false };
      if (key === LEASE_PARENT) {
        owner.stockParent = panel.GetParent();
        if (!valid(owner.stockParent)) throw new Error("Native parent unavailable");
        var siblings = owner.stockParent.Children(), siblingIndex = siblings.indexOf(panel);
        owner.stockNext = siblings[siblingIndex + 1] || null;
        owner.stockPrevious = siblings[siblingIndex - 1] || null;
      } else if (key.indexOf(LEASE_CLASS) === 0) {
        owner.stockClass = panel.BHasClass(key.slice(LEASE_CLASS.length));
      } else {
        var captured = panel.style[key], explicit = EXPLICIT_STOCK[part];
        // A panel with inline layer longhands reads backgroundImage back as the whole layer; only the image is writable.
        if (key === "backgroundImage" && typeof captured === "string") captured = captured.replace(/\s+\/\s.*$/, "");
        owner.captured = captured !== undefined && captured !== null && captured !== "";
        owner.stock = owner.captured ? captured : "";
        if (!owner.captured && explicit && explicit[key]) { owner.captured = true; owner.stock = explicit[key]; }
      }
      list.push(owner); stateVersion++;
      entry.len++;
      if (!keys) entry.map.set(panel, keys = new Map());
      keys.set(key, owner);
    }
    if (!owner.owned || owner.value !== value || owner.before !== before) {
      // Keep a pending lease even if the native setter mutates and then throws.
      owner.owned = true; owner.value = undefined;
      if (key === LEASE_PARENT) {
        panel.SetParent(value);
        if (panel.GetParent() !== value) throw new Error("Native adoption rejected");
        if (valid(before)) value.MoveChildBefore(panel, before);
        owner.before = before;
      } else if (key.indexOf(LEASE_CLASS) === 0) {
        panel.SetHasClass(key.slice(LEASE_CLASS.length), value);
        if (key === LEASE_CORE_CLASS) target.settle = true;
      } else {
        writeStyle(panel, key, value);
        if (part === "name" && /^(fontSize|padding|maxWidth|maxHeight)$/.test(key)) target.settle = true;
      }
      owner.value = value; written = 1;
    }
    owner.owned = true;
    return written;
  }
  function applyTo(target, next) {
    var writes = 0, /** @type {Loose} */ releaseError = null, parts = target.parts, ledger = target.ledger, part, name, list, i;
    if (next.settle) target.settle = true;
    var entry = ledgerIndex(ledger), stamp = ++applyStamp;
    applyIndex = entry.map; applyDead = null; applyClean = true; wantCount = 0; applyWatch.length = 0;
    var parents = next.parents, styles = next.styles, classes = next.classes;
    for (part in parents) {
      var placement = parents[part], panel = parts && parts[part];
      var parent = parts && parts[typeof placement === "string" ? placement : placement.parent];
      var before = typeof placement === "string" ? null : parts && parts[placement.before];
      if (available(panel) && available(parent) && (!before || available(before))) want(panel, LEASE_PARENT, part, parent, before);
    }
    for (part in styles) {
      var spec = styles[part], arrayed = Array.isArray(spec);
      list = part === "lineWash" ? parts && parts.lineChildren || NONE : parts && parts[part];
      if (Array.isArray(list)) for (i = 0; i < list.length; i++) wantStyles(list[i], arrayed ? spec[i] : spec, part);
      else wantStyles(list, arrayed ? spec[0] : spec, part);
    }
    for (part in classes) {
      var host = part === "root" ? target.root : parts && parts[part];
      if (!available(host)) continue;
      var toggles = classes[part];
      for (name in toggles) want(host, classKeys[name] || (classKeys[name] = LEASE_CLASS + name), part, toggles[name]);
    }
    for (i = ledger.length - 1; i >= 0; i--) {
      var owner = ledger[i];
      if (owner.seen !== stamp) {
        if (!owner.owned || (applyDead && applyDead.has(owner.panel))) continue;
        try { if (restore(owner)) writes++; } catch (error) {
          if (!deleted(target, owner.panel, owner.part, owner.key, error)) releaseError = releaseError || annotate(error, owner.part, owner.panel);
        }
      }
    }
    if (releaseError) { prune(ledger); throw releaseError; }
    for (i = 0; i < wantCount; i++) {
      var held = wantPanel[i];
      if (applyDead && applyDead.has(held)) continue;
      try { writes += claim(target, ledger, entry, held, wantKey[i], wantPart[i], wantValue[i], wantBefore[i]); } catch (error) {
        if (!deleted(target, held, wantPart[i], wantKey[i], error)) { prune(ledger); throw annotate(error, wantPart[i], held); }
      }
    }
    prune(ledger);
    if (applyDead) applyClean = false;
    if (next.old && parts) writes += paintOld(parts, next.old);
    // Owned labels only (no stock text to restore): write on change; a hidden pill keeps its last text.
    var texts = next.texts;
    if (texts) for (part in texts) {
      var label = parts && parts[part], value = texts[part];
      if (!label || textWrites.get(label) === value) continue;
      if (!valid(label)) { applyClean = false; continue; }
      label.text = value; textWrites.set(label, value); writes++;
    }
    return writes;
  }
  // stateVersion covers what applyTo reads besides the plan: bump it on panel cache, ledger, root or settings changes
  // (plain facts change the plan object). Unclean paints are not recorded; ownerless panels are re-read before a skip.
  function recordWatch() {
    appliedWatch = null;
    for (var i = 0; i < applyWatch.length; i++) {
      if (applyIndex.has(applyWatch[i]) || (appliedWatch && appliedWatch.indexOf(applyWatch[i]) >= 0)) continue;
      (appliedWatch || (appliedWatch = [])).push(applyWatch[i]);
    }
  }
  function watchAlive() {
    if (appliedWatch) for (var i = 0; i < appliedWatch.length; i++) if (!valid(appliedWatch[i])) return false;
    return true;
  }
  // ====== CANVAS WINDOW WRITER: the root's ui-scale, the stage margins and the marker ======
  // Not leased: every value written is explicit, so a released or recycled bar gets stock ones back. What is on the
  // panels is kept on the root (it outlives a script reinclusion); only a change writes.
  // `windowHeld` is what is on the panels; a copy on the root outlives a script reinclusion (start reads it back).
  var windowWanted = null, hiding = false, holdGeometry = 0, /** @type {Loose} */ windowHeld = null;
  // The layout has one region's blocks; the rest are made when a window first needs them.
  function makeBlocks(block, marker) {
    var made = 0, count = MARKER_HEAD + MARKER_REGION * marker.regions.length;
    for (var have = block.GetChildCount(); have + made < count; made++) {
      var extra = $.CreatePanel("Panel", block, "");
      extra.AddClass("HPColorsV3MarkerBlock"); extra.hittest = false;
    }
    return made;
  }
  function writeWindow() {
    if (!valid(root)) return 0;
    var next = hiding ? HIDDEN_WINDOW : windowWanted || IDENTITY_WINDOW, /** @type {Loose} */ marker = next.marker;
    var key = !marker && !next.left && !next.top && next.s === 1 ? ""
      : [next.s, next.left, next.top, marker ? marker.code + "," + marker.regions.join(";") + "," + marker.ht + "," + marker.w + "," + marker.d + "," + marker.h : ""].join("|");
    var held = windowHeld || { key: "", s: 1, framed: false, marked: false, shifted: false }, shifted = !!(next.left || next.top);
    if (held.key === key) return 0;
    var writes = 0, stage = root.FindChild(ID_STAGE), block = root.FindChild(ID_MARKER);
    function set(panel, name, value) { panel.style[name] = value; writes++; }
    // The blocks first: when one cannot be made nothing is written, and the next tick tries again.
    var colors = marker ? markerColors(marker) : [], boxes = [];
    if (valid(block) && (marker || held.marked)) { if (marker) writes += makeBlocks(block, marker); boxes = block.Children(); }
    if (held.s !== next.s) set(root, "uiScale", next.s === 1 ? "100%" : (100 / next.s).toFixed(4) + "%");
    if (held.s !== next.s || held.framed !== next.framed) { holdGeometry = 1; settleGeometry = true; }
    if (valid(stage) && (shifted || held.shifted)) { set(stage, "marginLeft", pixels(next.left)); set(stage, "marginTop", pixels(next.top)); }
    if (valid(block) && (marker || held.marked)) {
      if (marker) {
        for (var i = 0; i < boxes.length; i++) {
          if (i >= colors.length) { set(boxes[i], "visibility", "collapse"); continue; }
          if (i >= MARKER_HEAD + MARKER_REGION) set(boxes[i], "visibility", "visible");
          // Two canvas px a block, constant on the surface for every scale.
          set(boxes[i], "width", pixels(MARKER_SIZE * next.s)); set(boxes[i], "height", pixels(MARKER_SIZE * next.s));
          set(boxes[i], "marginLeft", pixels((MARKER_LEFT + MARKER_SIZE * i) * next.s)); set(boxes[i], "marginTop", pixels((MARKER_LINE - MARKER_SIZE / 2) * next.s));
          set(boxes[i], "backgroundColor", colors[i]);
        }
      }
      set(block, "visibility", marker ? "visible" : "collapse");
    }
    windowHeld = root.HPColorsV3Window = { key: key, s: next.s, framed: next.framed, marked: !!marker, shifted: shifted, blocks: colors.length };
    // HPV3_DEBUG if (marker && next.vertical) $.Msg("[HPV3] marker hero=" + (kind && kind.hero || "-") + " ht=" + marker.ht + " w=" + marker.w);
    return writes;
  }
  // A picture packed into regions means nothing without its marker: one that lost blocks is written again.
  function checkMarker() {
    if (!windowHeld || !windowHeld.marked || !valid(root)) return;
    var block = root.FindChild(ID_MARKER);
    if (!valid(block) || block.GetChildCount() < windowHeld.blocks) windowHeld = Object.assign({}, windowHeld, { key: "lost" });
  }
  // Stock ui-scale, stage margins and no marker: every release, recycle, empty plan and disable ends here.
  function clearWindow() {
    hiding = false; windowWanted = null;
    return writeWindow();
  }
  // ====== ARRIVAL: an overlay whose classes are not there yet (fresh, or recycled between units) ======
  // `gaveUp`: the grace passed without the classes (a dummy, a pickup, a spectated bar); it is not granted again until
  // the overlay has been classified.
  var arrivalUntil = 0, gaveUp = false, /** @type {Array<string> | null} */ unitTags = null, /** @type {Loose} */ moves = null;
  // Is any bar drawn somewhere else than stock (a hero side, or a unit kind that is switched on)? Cached until the
  // settings change.
  function anySideMoved() {
    if (moves === null) {
      var names = ["enemy", "ally"];
      if (settings.shared.neutralEnabled) names.push("neutral");
      if (settings.side.enemy.objectiveEnabled || settings.side.ally.objectiveEnabled) names.push("objective");
      moves = names.reduce(function (found, name) {
        var drawn = drawnFor(settings, name);
        return { marker: found.marker || !!drawn.marker, any: found.any || !!(drawn.marker || drawn.left || drawn.top) };
      }, { marker: false, any: false });
    }
    return moves;
  }
  // A hero needs its relation too; any other unit needs one unit tag. Read only while an arrival is open.
  function classesArrived() {
    if (kind.kind === "player" && kind.enemy !== kind.friend) return true;
    var tags = kind.kind === "player" ? [] : unitTags || (unitTags = neutralClasses.concat(objectiveClasses, npcClasses));
    return ancestry.some(function (entry) { return valid(entry.panel) && tags.some(function (name) { return entry.panel.BHasClass(name); }); });
  }
  // Open for HIDE_MS after the classes change: re-check fast, and draw nothing (window edition, some side moved) instead
  // of the old or stock place. Then the stock picture, and normal polling.
  function watchArrival() {
    if (arrivalUntil) {
      if (classesArrived()) arrivalUntil = 0;
      else if (Date.now() >= arrivalUntil) { arrivalUntil = 0; gaveUp = true; }
    }
    hiding = !!arrivalUntil && anySideMoved().marker;
  }
  // A moved hero bar may be handed to another side or kind (neutrals keep enemy/friend): two class reads a tick notice it
  // before the 1 s carrier check, each on the panel that carried the class last.
  var /** @type {Panel | null} */ relationAt = null, /** @type {Panel | null} */ heroAt = null, heroClass = "player";
  function carried(name, previous) {
    if (previous && valid(previous) && previous.BHasClass(name)) return previous;
    for (var i = 0; i < carriers.length; i++) if (carriers[i] !== previous && valid(carriers[i]) && carriers[i].BHasClass(name)) return carriers[i];
    return null;
  }
  function sideTag() {
    relationAt = carried(kind.side === "ally" ? "friend" : "enemy", relationAt);
    return relationAt;
  }
  // Its side still holds: the tag is there and the other one is not (both at once is a bar changing hands).
  function sideHeld() {
    return !!sideTag() && !(/** @type {Panel} */ (relationAt)).BHasClass(kind.side === "ally" ? "enemy" : "friend");
  }
  // A unit bar may be handed to a hero, another kind or another side: the tag it was classified by, and for an
  // objective its side.
  var /** @type {Panel | null} */ tagAt = null, tagClass = "";
  function unitHeld() {
    var tags = kind.side === "neutral" ? neutralClasses : objectiveClasses;
    var tagged = tags.indexOf(tagClass) >= 0 && !!(tagAt = carried(tagClass, tagAt));
    for (var i = 0; i < tags.length && !tagged; i++) if ((tagAt = carried(tags[i], null))) { tagClass = tags[i]; tagged = true; }
    return tagged && (kind.side === "neutral" || sideHeld());
  }
  // Heroes skip the other tag's read (idle budget): a bar holding both waits for the one-second class poll.
  function relationHeld() {
    if (!sideTag()) return false;
    heroAt = carried(heroClass, heroAt);
    if (!heroAt) { heroClass = heroClass === "player" ? "CLASS_PLAYER" : "player"; heroAt = carried(heroClass, null); }
    // A vertical bar hangs on the hero's body: its hero class is part of who it is.
    return !!heroAt && (!kind.hero || ancestry.length > 1 && ancestry[1].panel.BHasClass(kind.hero));
  }
  function apply(next) {
    if (next === appliedPlan && appliedVersion === stateVersion && watchAlive()) {
      if (next.settle) settleGeometry = true;
      return 0;
    }
    appliedPlan = null;
    // Before any part moves: parts packed into regions mean nothing without their marker. A failure here gives the game's bar.
    // A window already written with enough blocks needs no look: checkMarker notices lost ones.
    var marker = next.window && next.window.marker, block = marker && marker.regions.length > 1 &&
      !(windowHeld && windowHeld.blocks >= MARKER_HEAD + MARKER_REGION * marker.regions.length) ? (/** @type {Panel} */ (root)).FindChild(ID_MARKER) : null;
    if (valid(block)) makeBlocks(block, marker);
    var target = { root: root, parts: cache, ledger: ledger, settle: false, rediscover: false };
    try {
      var writes = applyTo(target, next);
      windowWanted = next.window || null;
      if (applyClean && !target.rediscover) { appliedPlan = next; appliedVersion = stateVersion; recordWatch(); }
      return writes;
    } catch (error) {
      // A release or claim that fails must not leave the overlay shifted or scaled.
      clearWindow();
      throw error;
    } finally {
      if (target.settle) settleGeometry = true;
      // A deleted leased panel may have a replacement: rediscover parts on the next tick.
      if (target.rediscover) { rediscover = true; lastProbe = ""; lastFull = -Infinity; }
    }
  }
  // ====== DRIVER: cache reset, carrier check, tick, config bus, start / stop ======
  function resetCache() {
    apply(EMPTY_PLAN); clearWindow(); cache = null; stateVersion++; cachedFacts = null; memo = null; geometry = null; settleGeometry = false;
    lastProbe = ""; lastConfigKey = ""; lastGeometry = -Infinity; holdGeometry = 0;
  }
  function checkCarriers() {
    checkMarker();
    classReads = new WeakMap();
    var validity = new Map();
    for (var i = ledger.length - 1; i >= 0; i--) {
      var panel = ledger[i].panel;
      if (!validity.has(panel)) validity.set(panel, valid(panel));
      if (!validity.get(panel)) { ledger.splice(i, 1); dropIndex(ledger); stateVersion++; }
    }
    var changedLineage = !carriersValid();
    if (changedLineage) { heroMisses = 0; discoverCarriers(); }
    else wakeCarriers();
    // HPV3_DEBUG carriers.forEach(function (panel) { if (!loggedCarrierDepth.has(panel)) { loggedCarrierDepth.set(panel, true); $.Msg("[HPV3] renderer carrier depth=" + (ancestry.map(function (entry) { return entry.panel; }).indexOf(panel) + 1) + " ancestry=" + ancestry.length + " id=" + (panel.id || "(anonymous)")); } });
    var next = classify();
    next.hero = readHero(next);
    if (next.hero) next.signature += "|" + next.hero;
    if (next.signature !== carrierSignature || changedLineage) {
      var release = changedLineage || !kind || next.base !== kind.base || next.eligible !== kind.eligible;
      // An overlay newly taken by a hero gets the grace again, whatever it was before.
      var becameHero = next.kind === "player" && (!kind || kind.kind !== "player");
      kind = next; carrierSignature = next.signature; invalidate("painted");
      if (release) { apply(EMPTY_PLAN); geometry = null; lastGeometry = -Infinity; }
      if (settings && settings.shared.enabled) {
        if (gaveUp && (becameHero || classesArrived())) gaveUp = false;
        if (!gaveUp && !arrivalUntil) arrivalUntil = Date.now() + HIDE_MS;
      }
      // HPV3_DEBUG $.Msg("[HPV3] renderer carrier changed: " + kind.kind + "/" + kind.side);
    } else kind = next;
    // HPV3_DEBUG if (kind.kind === "player" && kind.eligible) { var debugTeamLine = kind.side + " " + kind.team; var debugKnown = debugLastName && debugLastName !== "?"; if (debugTeamLine !== debugTeam || (debugKnown && debugTeamLogged.indexOf("? ") === 0)) { var debugTeamFull = (debugKnown ? debugLastName : debugName()) + " " + debugTeamLine; debugTeam = debugTeamLine; if (debugTeamFull !== debugTeamLogged) { debugTeamLogged = debugTeamFull; $.Msg("[HPV3] team " + debugTeamFull); } } };
    if (cache && settings && settings.shared.enabled && kind.eligible && !lineageValid()) resetCache();
    lastCarrierCheck = Date.now(); rediscover = false;
    reconcileLines();
    reconcileAccessories();
    reconcileLevel();
    reconcileStamina();
    reconcileNativeIndicators();
    reconcileEffectRow();
  }
  function tick(token, force) {
    if (!running || token !== generation) return;
    if (!valid(root)) { teardown(); return; }
    // HPV3_DEBUG var began = Date.now();
    try {
      var recycled = !arrivalUntil && kind && kind.eligible && settings && settings.shared.enabled &&
        Date.now() - lastCarrierCheck < CARRIER_CHECK_MS && anySideMoved().any && !(kind.kind === "player" ? relationHeld() : unitHeld());
      if (recycled) heroMisses = 0;
      if (force || rediscover || arrivalUntil || recycled || Date.now() - lastCarrierCheck >= CARRIER_CHECK_MS || !ancestry.length) checkCarriers();
      if (settings && settings.shared.enabled && kind) watchArrival();
      else { arrivalUntil = 0; hiding = false; }
      if (!settings || !settings.shared.enabled || !kind || !kind.eligible) {
        apply(EMPTY_PLAN); status.state = "dormant"; return;
      }
      if (!cache && !discover()) { status.state = "dormant"; return; }
      if (!valid(cache.fill)) { status.state = "dormant"; return; }
      var lineSide = sideConfig(settings, kind);
      // OLD plans no line washes, so it skips this per-tick recount (the 1s carrier check remains).
      if (kind.side !== "neutral" && lineSide.linesVisible && lineSide.lineColorEnabled && !kind.spectating && settings.shared.barStyle !== "old" &&
          valid(cache.lines) && cache.lines.GetChildCount() !== cache.nativeLineCount) reconcileLines();
      if (force || Date.now() - lastPickups >= PICKUPS_MS) reconcilePickups();
      cache.ultimateAngle = timerFacts.ultimateAngle; cache.bounty = timerFacts.bounty;
      // The status line's width follows every active tick; an idle bar reads it every tenth one, and at once when it wakes.
      var counting = EDITION.framing && kind.kind === "player";
      if (counting && (status.state !== "idle" || ++effectIdleTicks % EFFECTS_IDLE_EVERY === 0)) cache.effectWidth = crowdedWidth();
      if (kind.kind === "player" && settings.shared.ultimateTimerEnabled && cache.ultimateAngle !== null &&
          (!valid(cache.ultimateOverlay) || !valid(cache.ultimateDark) || !valid(cache.ultimateFill))) ultimateArtwork(cache, WORLD_PREFIX);
      if (kind.kind === "player" && settings.shared.killBountyEnabled && cache.bounty !== null && !cache.bountyLooked) bountyParts(cache);
      // Only health/layer and bound-row extent signatures run at 0.15s; geometry refreshes at 1.5s, plus one settling
      // sample after a layout write.
      if (!geometry || settleGeometry || force || Date.now() - lastGeometry >= GEOMETRY_MS) sampleGeometry();
      // Low stamina follows the bar: every 0.15 s tick while active; idle every other tick, stretched past six charges to
      // the six-charge read rate.
      if (cache.stamina && staminaLow(kind, settings) && (status.state !== "idle" ||
          ++staminaIdleTicks % Math.max(2, Math.ceil((cache.staminaPips.length + 1) / STAMINA_IDLE_CHARGES)) === 0)) sampleStamina();
      var input = probe(), changed = input.signature !== lastProbe, configKey = epoch + "|" + revision, probed = input.signature;
      if (counting && changed && status.state === "idle") { input.effects = cache.effectWidth = crowdedWidth(); probed = signProbe(input).signature; }
      if (status.state !== "idle" || changed || configKey !== lastConfigKey || Date.now() - lastFull >= FULL_PAINT_MS) {
        // probe() already signed the input; only a changed layer visibility needs a new signature.
        if (refreshLayerVisibility(input, cache)) signProbe(input);
        changed = input.signature !== lastProbe; probed = input.signature;
        // The OLD line total and feedback layers are read on paints only: any change to them moves the idle probe too.
        if (oldWanted(settings, kind)) { input.old = oldSignal(cache); refreshLayerVisibility(input, cache, ["healing", "delta"]); signProbe(input); }
        var current = facts(input); apply(memoisedPlan(current)); status.fullPaints++;
        // HPV3_DEBUG var debugSide = kind.kind === "player" && settings.side[kind.side], debugWanted = !!debugSide && staminaWanted(kind, settings), debugFilled = current.stamina.filter(function (empty) { return !empty; }).length, debugLow = debugWanted && staminaLow(kind, settings) && current.stamina.length > 0 && debugFilled <= debugSide.staminaLowThreshold;
        // HPV3_DEBUG if (debugWanted) { var debugStaminaLine = kind.side + " " + debugFilled + "/" + current.stamina.length + " threshold " + debugSide.staminaLowThreshold + " " + (debugLow ? "low" : "high") + " " + (cache.staminaShown ? "shown" : "hidden"); if (debugStaminaLine !== debugStamina) { debugStamina = debugStaminaLine; $.Msg("[HPV3] stamina " + debugName() + " " + debugStaminaLine); } };
        // HPV3_DEBUG if (debugSide) { var debugHp = !debugSide.hpTextVisible ? "off" : debugSide.hpTextColorMode === "team" ? (teamColor(settings, kind.team) ? "team" : "bar-fallback") : debugSide.hpTextColorMode === "custom" ? (debugSide.hpTextTeamHigh && teamColor(settings, kind.team) ? "own+teamhigh" : "own") : "bar"; var debugSt = !debugWanted || !debugSide.staminaColorEnabled ? "stock" : debugLow ? "low" : debugSide.staminaColorMode === "team" ? (teamColor(settings, kind.team) ? "team" : "own-fallback") : "own"; var debugColorLine = kind.side + " hp=" + debugHp + " stamina=" + debugSt; if (debugColorLine !== debugColors) { debugColors = debugColorLine; $.Msg("[HPV3] colors " + debugName() + " " + debugColorLine); } };
        // HPV3_DEBUG if (debugSide && kind.side === "ally" && !debugAllySeen) { var debugAllyBox = stageOf().FindChild("StaminaContainer"), debugAllyPips = valid(debugAllyBox) ? debugAllyBox.GetChildCount() : 0; if (debugAllyAt < 0) debugAllyAt = Date.now(); if (debugAllyPips && (debugAllyBox.BHasClass("StaminaRecentlyUsed") || root.BHasClass("StaminaRecentlyUsed"))) { debugAllySeen = true; $.Msg("[HPV3] ally stamina seen " + debugName() + " pips=" + debugAllyPips); } else if (!debugAllyNone && Date.now() - debugAllyAt >= 60000) { debugAllyNone = true; $.Msg("[HPV3] ally stamina none " + debugName() + " after 60s pips=" + debugAllyPips + " shown=false"); } };
        // HPV3_DEBUG debugCostPaints++;
        lastFull = Date.now(); lastConfigKey = configKey;
        status.state = changed ? "active" : "idle";
      }
      lastProbe = probed;
    } catch (error) {
      // A failing read backs off to the dormant period: no fast arrival polling, nothing hidden.
      status.state = "dormant"; arrivalUntil = 0; hiding = false;
      invalidate("painted"); geometry = null;
      try { apply(EMPTY_PLAN); } catch (restoreError) {
        // The pending stock lease survives; the next cold tick retries it.
        settleGeometry = true;
        // HPV3_DEBUG $.Msg("[HPV3] renderer rollback pending: " + String(restoreError));
      }
      // HPV3_DEBUG $.Msg("[HPV3] renderer race: " + String(error));
    } finally {
      // HPV3_DEBUG timingTicks++; timingMs += Date.now() - began;
      // HPV3_DEBUG debugCostTicks++; debugCostMs += Date.now() - began;
      // HPV3_DEBUG if (Date.now() - debugCostAt >= 10000) { var debugSeconds = Math.max(1, Date.now() - debugCostAt) / 1000, debugRate = function (value) { return Math.round(value / debugSeconds * 10) / 10; }; if (cache && staminaWanted(kind, settings)) $.Msg("[HPV3] stamina cost " + (debugLastName || debugName()) + " " + kind.side + " reads/s=" + debugRate(debugFastReads) + " skipped/s=" + debugRate(debugFastSkipped) + " ticks/s=" + debugRate(debugCostTicks) + " paints=" + debugCostPaints + " ms=" + debugCostMs + (staminaLow(kind, settings) ? " gate=" + (cache.staminaGate || "none") + " pip0=" + debugClasses(cache.staminaPips[0]) + " icon0=" + debugClasses(cache.staminaIcons[0]) : " low=off")); debugCostAt = Date.now(); debugCostTicks = 0; debugFastTicks = 0; debugFastSkipped = 0; debugFastReads = 0; debugCostPaints = 0; debugCostMs = 0; };
      // HPV3_DEBUG if (Date.now() - timingAt >= 5000) { $.Msg("[HPV3] renderer timing ticks=" + timingTicks + " ms=" + timingMs + " paints=" + status.fullPaints + " state=" + status.state); timingAt = Date.now(); timingTicks = 0; timingMs = 0; };
      // The same synchronous call as the paint, so no frame shows the parts at one window and the marker at another.
      try { writeWindow(); } catch (failed) { rediscover = true; }
      if (running && valid(root)) scheduleTick(arrivalUntil ? TICK_UNCLASSIFIED : status.state === "dormant" ? TICK_DORMANT : TICK_ACTIVE, token);
      notifyTimers();
    }
  }
  // True when `next` leaves this bar's inputs alone: shared settings, its own side (a neutral reads the enemy side)
  // and the other side's objective switch (classification reads both). An unchanged section is the same object.
  function unaffected(before, next) {
    var side = kind && (kind.side === "ally" ? "ally" : kind.side === "enemy" || kind.side === "neutral" ? "enemy" : "");
    if (!side) return false;
    var other = side === "ally" ? "enemy" : "ally";
    return next.shared === before.shared && next.side[side] === before.side[side] && next.side[other].objectiveEnabled === before.side[other].objectiveEnabled;
  }
  function onConfig(raw) {
    if (!running || typeof raw !== "string") return;
    // The config publisher owns this envelope header; other messages stay opaque even if a player name has the magic.
    if (!(headerRe || (headerRe = new RegExp('^\\s*\\{\\s*"magic"\\s*:\\s*"' + MAGIC + '"\\s*[,}]'))).test(raw)) {
      // The validity read waits until a config message needs state; the timers subscriber ignores a dead panel itself.
      if ($.HPColorsV3Bridge) $.HPColorsV3Bridge.emit(raw);
      return;
    }
    if (!valid(root) || raw === lastRaw || raw.length > MAX_ENVELOPE) return;
    try {
      var next = acceptConfig(raw);
      if (!next) return;
      retireEpoch(next.epoch);
      var same = settings && next.showBounds === showBounds && unaffected(settings, next.settings), oldKey = epoch + "|" + revision;
      if (!same) { stateVersion++; moves = null; }
      // The first settings open an arrival window too: the classes may still be on their way.
      if (!settings && next.settings.shared.enabled) arrivalUntil = Date.now() + HIDE_MS;
      settings = next.settings; revision = next.revision; epoch = next.epoch; lastRaw = raw; showBounds = next.showBounds;
      authority.epoch = epoch; authority.revision = revision;
      status.revision = revision; status.epoch = epoch;
      if (requestJob) $.CancelScheduled(requestJob);
      requestJob = null;
      // The running tick carries on; only the key it compares moves, so the revision alone does not repaint.
      if (same) { if (lastConfigKey === oldKey) lastConfigKey = epoch + "|" + revision; return; }
      cancelTick(); tick(generation, true);
    } catch (error) {
      // HPV3_DEBUG $.Msg("[HPV3] config ignored: " + String(error));
    }
  }
  function sendRequest() {
    var bridge = $.HPColorsV3Bridge;
    return !!bridge && bridge.send({ magic: bridge.MAGICS.CONFIG_REQUEST, epoch: epoch || "", revision: revision });
  }
  function requestConfig(token) {
    if (!running || token !== generation || revision >= 0 || requestFailures >= REQUEST_FAILURE_LIMIT || !valid(root)) return;
    requestJob = $.Schedule(REQUEST_DELAYS[Math.min(requestAttempt, REQUEST_DELAYS.length - 1)], function () {
      requestJob = null;
      if (!running || token !== generation || revision >= 0 || !valid(root)) return;
      requestAttempt++;
      requestFailures = sendRequest() ? 0 : requestFailures + 1; requestConfig(token);
    });
  }
  // Teardown (also start()'s first step): stop scheduling, release panels (checkCarriers before resetCache), report
  // "stopped", release the relay. Release is guarded so teardown races cannot block cancellation.
  function teardown() {
    running = false; generation++; stateVersion++;
    cancelTick();
    if (requestJob) $.CancelScheduled(requestJob);
    requestJob = null;
    if (handlerId !== null) $.UnregisterForUnhandledEvent("ClientUI_FireOutput", handlerId);
    handlerId = null;
    try { if (valid(root)) checkCarriers(); resetCache(); } catch (error) {
      // Native teardown races must not prevent cancellation or script reinclusion.
      cache = null; stateVersion++; invalidate("painted"); geometry = null; lastConfigKey = "";
      // HPV3_DEBUG $.Msg("[HPV3] renderer stop release pending: " + String(error));
    }
    carriers = []; ancestry = []; kind = null; settings = null; revision = -1; epoch = ""; lastRaw = ""; carrierSignature = ""; showBounds = false;
    arrivalUntil = 0; gaveUp = false; moves = null; stage = null; windowMemo = new WeakMap(); rowHeld = innerHeld = null; relationAt = heroAt = tagAt = null;
    classReads = new WeakMap(); classSources = {};
    status.started = false; status.state = "stopped"; status.revision = -1; status.epoch = "";
    notifyTimers();
    if ($.HPColorsV3Bridge) $.HPColorsV3Bridge.stop();
  }
  function start() {
    var context = $.GetContextPanel();
    if (!valid(context) || (running && root === context)) return;
    teardown(); root = context;
    // Persist explicit stock writes across stop/restart and script reinclusion, not across dead roots.
    ledger = root.HPColorsV3StockLedger || []; root.HPColorsV3StockLedger = ledger; stateVersion++;
    status.started = true;
    running = true; requestAttempt = 0; requestFailures = 0; lastCarrierCheck = -Infinity; dormantChecks = 0;
    // HPV3_DEBUG timingAt = Date.now(); timingTicks = 0; timingMs = 0; debugCostAt = Date.now();
    handlerId = $.RegisterForUnhandledEvent("ClientUI_FireOutput", onConfig);
    root.SetAttributeString("hpv3_renderer_boot", "ready");
    // HPV3_DEBUG $.Msg("[HPV3] renderer boot " + $.HPColorsV3WorldSettings.version);
    stage = root.FindChild(ID_STAGE) || root;
    windowHeld = root.HPColorsV3Window || null;
    tick(generation, true);
    // Ask at once: if the relay round trip is synchronous, an overlay with its classes is painted before its first frame.
    if (sendRequest()) requestAttempt = 1; else requestFailures = 1;
    requestConfig(generation);
  }
  // ==== PREVIEW: the menu painter over the same chain; no world state, timers or listeners ====
  // parts: keys the caller supplies; sample: { idPrefix, ultimateAngle, bounty, mirror }. paint() returns { facts,
  // plan, writes, settle, painted, reason: off | unlaid | painted | unstyled }.
  function createPainter(canvas, parts, sample) {
    var target = { root: canvas, parts: parts, ledger: /** @type {Array<Loose>} */ ([]), settle: false, rediscover: false };
    sample = sample || { idPrefix: "", ultimateAngle: null, bounty: null, mirror: "" };
    return {
      paint: function (classes, config, view) {
        for (var i = target.ledger.length - 1; i >= 0; i--) if (!valid(target.ledger[i].panel)) { target.ledger.splice(i, 1); dropIndex(target.ledger); }
        var anyOf = function (names) {
          for (var i = 0; i < names.length; i++) if (classes.indexOf(names[i]) >= 0) return true;
          return false;
        };
        var carrier = classifyWith(anyOf, !!(config && config.shared.enabled), target.ledger.some(function (owner) { return owner.owned; }), config);
        target.settle = false;
        parts.lineChildren = lineChildren(parts);
        parts.levelNumber = config && config.shared.enabled && carrier.eligible && carrier.kind === "player" && carrier.side === "enemy" && config.side.enemy.levelsVisible
          ? levelNumber(parts.levelLabel) : 0;
        var staminaOn = staminaWanted(carrier, config), staminaLowOn = staminaOn && staminaLow(carrier, config);
        var stamina = staminaOn ? staminaParts(parts.stamina, staminaProbe(carrier, config) && !staminaLowOn) : { icons: [], empty: [] };
        if (staminaLowOn) stamina.empty = pipEmpties(stamina.pips);
        parts.staminaIcons = stamina.icons; parts.staminaEmpty = stamina.empty;
        var pickups = config && config.shared.enabled && carrier.eligible && carrier.kind === "player" && config.shared.pickupTimersEnabled
          ? pickupParts(parts.pickupContainer, parts.pickupSamples) : emptyPickups();
        Object.keys(pickups).forEach(function (key) { parts[key] = pickups[key]; });
        parts.ultimateAngle = carrier.eligible && carrier.kind === "player" && config && config.shared.ultimateTimerEnabled ? sample.ultimateAngle : null;
        if (parts.ultimateAngle !== null) ultimateArtwork(parts, sample.idPrefix);
        // The sample's fixed bounty (a solo kill at 16:00, no comeback); enemy samples only.
        parts.bounty = carrier.eligible && carrier.kind === "player" && config && config.shared.killBountyEnabled ? sample.bounty : null;
        var input = probeInput(parts, geometryOf(canvas, parts, canvas));
        if (oldWanted(config, carrier)) input.old = oldSignal(parts);
        refreshLayerVisibility(input, parts);
        signProbe(input);
        var current = factsFrom(carrier, input, carrier.signature + "|" + input.signature);
        /** @type {Loose} */ var next = plan(current, config, Object.assign({ flat: true }, view));   // places as they look on the screen
        // Preview-only visual replica: clip remains the signal; the same ledger owns color/pulse and alias release.
        if (sample.mirror && parts[sample.mirror]) {
          if (next.styles.fill) next.styles[sample.mirror] = next.styles.fill;
          if (next.classes.fill) next.classes[sample.mirror] = next.classes.fill;
        }
        var writes = applyTo(target, next);
        var painted = next !== EMPTY_PLAN;
        return { facts: current, plan: next, writes: writes, settle: target.settle, painted: painted,
          reason: !config || !config.shared.enabled ? "off" : !current.laid ? "unlaid" : painted ? "painted" : "unstyled" };
      },
      release: function () { target.settle = false; return applyTo(target, EMPTY_PLAN); },
      owned: function () { return target.ledger.filter(function (owner) { return owner.owned; }).length; }
    };
  }
  // Inclusion exports only. The separate world_boot include starts the world loop.
  $.HPColorsV3Renderer = { unitTypes: UNIT_TYPES, facts: facts, plan: plan, start: start, stop: teardown, status: status, createPainter: createPainter,
    onMessage: function (fn) { return $.HPColorsV3Bridge ? $.HPColorsV3Bridge.subscribe(fn) : function () {}; },
    onState: function (fn) {
      stateHooks.push(fn);
      fn(timerState());
      return function () { var i = stateHooks.indexOf(fn); if (i >= 0) stateHooks.splice(i, 1); };
    },
    refreshPickups: reconcilePickups, barFacts: barFacts, pictureOf: pictureOf, markerColors: markerColors, sampleBox: sampleBox, headLine: BODY_PANEL_Y + V_HEAD, drawsVertical: EDITION.framing,
    verticalLayout: verticalLayout, verticalBoxes: verticalBoxes,
    windowFor: function (config, name, shader, hero) { return windowFor(config, name, shader ? WINDOW : STAGE, hero); },
    setTimerFacts: setTimerFacts,
    // parts / statusScales / pickupKinds are built on first read (menu preview only); defaults is read by tests only.
    statusLabels: STATUS_LABELS, labelAtDefault: labelAtDefault,
    get parts() { return publishedPartTable(); }, get statusScales() { return publishedScaleTable(); }, get pickupKinds() { return publishedPickupTable(); },
    get defaults() { return schemaDefaults(); } };
})();

(function () {
  "use strict";
  // Menu preview: a fake unit-status tree (HPColorsPreview ids) painted by the world renderer's own chain
  // ($.HPColorsV3Renderer.createPainter). Unlaid geometry polls at 4 Hz only while the preview is open.
  var SAMPLE = { idPrefix: "HPColorsPreview", ultimateAngle: 180, bounty: 1250, mirror: "visualFill" };
  // Parts only the sample tree has (the painter's canvas, the effect-size sample, the fill mirror); every other key is a renderer part.
  var PREVIEW_ONLY = ["canvas", "fx", "visualFill"];
  var PARTS = {
    canvas: "HPColorsPreviewCanvas", name: "HPColorsPreviewName", motion: "HPColorsPreviewMotion",
    anchor: "HPColorsPreviewReadoutAnchor", row: "HPColorsPreviewReadoutLine", status: "HPColorsPreviewUnitStatus",
    info: "HPColorsPreviewInfo", stack: "HPColorsPreviewBars", primary: "HPColorsPreviewBar", inner: "HPColorsPreviewBarInner",
    fill: "HPColorsPreviewBarFill", healing: "HPColorsPreviewBarHealing", shield: "HPColorsPreviewBarShield",
    visualFill: "HPColorsPreviewBarVisualFill",
    armor: "HPColorsPreviewBarArmor", delta: "HPColorsPreviewBarDelta", lines: "HPColorsPreviewBarLines",
    outline: "HPColorsPreviewBarOutline", value: "HPColorsPreviewHpText", killMarker: "HPColorsPreviewKillMarker",
    level: "HPColorsPreviewLevel", levelLabel: "HPColorsPreviewLevelLabel", ult: "HPColorsPreviewUltPanel",
    ultBackground: "HPColorsPreviewUltBackground", ultReady: "HPColorsPreviewUltReady", stamina: "HPColorsPreviewStamina",
    pulseOverlay: "HPColorsPreviewPulseOverlay", pickupContainer: "HPColorsPreviewPickups", effects: "HPColorsPreviewPickups", fx: "HPColorsPreviewFx",
    killStreak: "HPColorsPreviewKillStreak", rejuvAnchor: "HPColorsPreviewRejuvenatorAnchor", rejuv: "HPColorsPreviewRejuvenator",
    critical: "HPColorsPreviewCriticalIndicator", criticalAnchor: "HPColorsPreviewCriticalAnchor",
    assassinate: "HPColorsPreviewAssassinateIndicator", assassinateAnchor: "HPColorsPreviewAssassinateAnchor",
    unkillable: "HPColorsPreviewUnkillableIndicator", unkillableAnchor: "HPColorsPreviewUnkillableAnchor",
    bountyAnchor: "HPColorsPreviewBountyAnchor", bountyPill: "HPColorsPreviewBounty", bountyValue: "HPColorsPreviewBountyValue",
    pipGrid: "HPColorsPreviewPipGrid", pipOutline: "HPColorsPreviewPipOutline", pipEmpty: "HPColorsPreviewPipEmpty",
    pipShield: "HPColorsPreviewPipShield", pipArmor: "HPColorsPreviewPipArmor", pipFill: "HPColorsPreviewPipFill",
    pipHealing: "HPColorsPreviewPipHealing", pipDelta: "HPColorsPreviewPipDelta", pipKillMarker: "HPColorsPreviewPipKillMarker"
  };
  var UI = {
    title: "HPColorsPreviewTitle", sideEnemy: "HPColorsPreviewSideOptionEnemy", sideAlly: "HPColorsPreviewSideOptionAlly",
    teamAmber: "HPColorsPreviewTeamOptionAmber", teamSapphire: "HPColorsPreviewTeamOptionSapphire",
    kindObjective: "HPColorsPreviewKindOptionObjective", kindNeutral: "HPColorsPreviewKindOptionNeutral",
    health: "HPColorsPreviewHealthValue", slider: "HPColorsPreviewHealthSlider", play: "HPColorsPreviewPlay",
    playLabel: "HPColorsPreviewPlayLabel", status: "HPColorsPreviewStatus", scale: "HPColorsPreviewScale"
  };
  // Carrier classes the world unit-status root would carry for each sample.
  var KINDS = {
    hero: { title: "HERO", classes: ["player", "CLASS_PLAYER"], maxHp: 1000, css: "HPC3PreviewKindHero",
      names: { enemy: "Infernus", ally: "Infernus" } }, // matches the Infernus scene model
    neutral: { title: "NEUTRAL CAMP", classes: ["neutral_normal", "team_neutral"], maxHp: 600, css: "HPC3PreviewKindNeutral", names: { enemy: "", ally: "" } },
    objective: { title: "OBJECTIVE", classes: ["building", "CLASS_DESTROYABLE_BUILDING", "boss_tier1"], maxHp: 4000,
      css: "HPC3PreviewKindObjective", names: { enemy: "", ally: "" } }
  };
  // The unit type the sample shows: the one whose settings were edited last. Keys are the renderer's unitTypes.
  var UNIT_TITLES = { smallCamp: "SMALL CAMP", mediumCamp: "MEDIUM CAMP", largeCamp: "LARGE CAMP", guardian: "GUARDIAN", walker: "WALKER",
    baseGuardian: "BASE GUARDIAN", shrine: "SHRINE" };
  var UNIT_SETTINGS = ["Own", "High", "Mid", "Low", "LineOpacity"];
  var SEQUENCE = [90, 72, 45, 20, 8, 28, 52, 78, 100];
  var STEP_SECONDS = 0.45;
  var SETTLE_SECONDS = 0.1;
  var UNLAID_SECONDS = 0.25;
  var SETTLE_LIMIT = 5;
  // Unit-kind camera: the stage content box is 284x278 (menu.css .HPC3PreviewStage, checked by menu.test.js).
  // Measured px around the bar: 57 above, 26 below, 32.5 left, 10 right. Zoom only goes down from 2x.
  var UNIT_CAMERA = (function () {
    var STAGE_W = 284, STAGE_H = 278, STAGE_PAD = 8, MAX_ZOOM = 2, MIN_ZOOM = 0.4, BAR_CX = 100, BAR_CY = 74;
    var left = BAR_CX - 79 / 2 - 32.5, right = BAR_CX + 79 / 2 + 10, top = BAR_CY - 18 / 2 - 57, bottom = BAR_CY + 18 / 2 + 26;
    var zoom = Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (STAGE_W - 2 * STAGE_PAD) / (right - left), (STAGE_H - 2 * STAGE_PAD) / (bottom - top))) * 100) / 100;
    // The scale wrapper is top-left aligned; canvas margins centre it (a transformed root would clip noclip children).
    function place(z, cx, cy) {
      return { zoom: Math.round(z * 100) + "%", left: Math.round((STAGE_W / (2 * z) - cx) * 10) / 10 + "px",
        top: Math.round((STAGE_H / (2 * z) - cy) * 10) / 10 + "px" };
    }
    var cx = (left + right) / 2, cy = (top + bottom) / 2, camera = place(zoom, cx, cy);
    camera.box = { x0: left, y0: top, x1: right, y1: bottom };
    // The same centre, pulled back until `box` is in the stage.
    camera.holding = function (box) {
      var fit = Math.min(zoom, STAGE_W / 2 / Math.max(1, cx - box.x0, box.x1 - cx), STAGE_H / 2 / Math.max(1, cy - box.y0, box.y1 - cy));
      return fit < zoom ? place(Math.floor(fit * 100) / 100, cx, cy) : camera;
    };
    return camera;
  })();
  // HERO stage = live SHOW BOUNDS box: menu.css's 284x298 inner box is the 200x210 world canvas at k = 284/200.
  // The scene window's white opacity-brush clips the render; icon_mask03 vignettes scene and backdrop together.
  var HERO_ZOOM = "142%", HERO_K = 1.42;
  // Above HERO_ZOOM_WIDTH px of bar width the camera pulls back by f = HERO_ZOOM_WIDTH / width about the canvas
  // centre (stage px 142, 149.1); the model scales with it. HERO_MODEL is the static CSS geometry (stage px).
  var HERO_ZOOM_WIDTH = 136.7, HERO_ANCHOR_X = 100 * HERO_K, HERO_ANCHOR_Y = 105 * HERO_K;
  var HERO_MODEL = { width: 316.8, height: 364.5, left: -15.8, top: 78.8 }; // menu.css: 10% higher, 10% wider camera
  // pre-transform-scale2d scales about the centre (transform-origin is ignored), so a matching translateX keeps the
  // fill left-anchored; both transition together.
  var INNER_W = 69, visualKey = "";
  // A vertical bar hangs on the hero's body: the scene's hero, full size. Its hat tops out at
  // canvas y HERO_HAT_TOP (menu.css framing) while the layout's head is at 105 + body.ht, so the model moves down to it.
  var PREVIEW_HERO = "hero_inferno", HERO_HAT_TOP = 130.6;
  var UPRIGHT_ICONS = 6, ICON_PITCH = 34.6; // the sample's most status icons; one icon and its gap at 100%
  var cameraZoom = "", cameraLeft = "", cameraTop = "", /** @type {Panel | null} */ heroModel = null, modelZoom = HERO_ZOOM;

  var /** @type {Panel | null} */ pane = null, /** @type {Loose} */ parts = null, /** @type {Loose} */ ui = null, /** @type {Loose} */ painter = null, /** @type {Loose} */ settings = null;
  var touch = []; // parts a paint proves valid: { key, label }, built at attach from the renderer's part table
  // SHOW BOUNDS: session view state from the menu, painted by the same plan as world bars.
  var view = { showBounds: false };
  var available = false, isOpen = false, retired = false, syncing = false;
  var page = "Bar", unitKind = "neutral", kind = "hero", side = "enemy";
  var unitSample = { neutral: "mediumCamp", objective: "guardian" };
  // Session-only sample team: enemy Sapphire, ally Amber, restored on side change; never saved, coded or undone.
  var SIDE_TEAMS = { enemy: "team2", ally: "team1" }, team = SIDE_TEAMS.enemy;
  var hp = 75, shown = 75, from = 75, playing = false, playIndex = 0, feedback = "", layersShown = false;
  var settleTries = 0;
  // The canvas gained or lost its window frames and the game has not laid them out yet (next frame). Measuring now would
  // mix the old layout with the new class, placing parts a frame padding (800px) off, so paints wait for the settle.
  var reframing = false;
  // Play, layout-settle and edit-shake each own one scheduled job. A slot's generation token makes a stale callback a no-op.
  function slot() { return { generation: 0, job: /** @type {number | null} */ (null) }; }
  var playSlot = slot(), settleSlot = slot(), shakeSlot = slot();
  var /** @type {Loose} */ last = null, statusText = "", tickMaxHp = 0, /** @type {Panel | null} */ tickRoot = null;
  var readoutLayoutKey = "";
  var sampleLabel = "", sampleFx = "", /** @type {string | null} */ paintedFx = "";

  // Reinclusion: the previous instance stops scheduling before this one binds the same panels.
  var previous = $.HPColorsV3Preview;
  if (previous && typeof previous.retire === "function") {
    try { previous.retire(); } catch (error) { /* Old context already gone. */ }
  }

  /** @type {PanelGuard} */ function valid(panel) {
    try { return !!panel && panel.IsValid(); } catch (error) { return false; }
  }
  function setText(panel, text) { if (valid(panel) && panel.text !== text) panel.text = text; }
  function setClass(panel, name, on) { if (valid(panel) && panel.BHasClass(name) !== on) panel.SetHasClass(name, on); }

  // A (re)resolved tree starts with no write/layout caches: they describe what was written to the old panels.
  function resetResolved() {
    cameraZoom = ""; cameraLeft = ""; cameraTop = ""; visualKey = ""; readoutLayoutKey = ""; settleTries = 0; paintedFx = null;
  }

  // The menu's boot walk already collected every id; a tree walk only answers for what that map lacks.
  function locate(scope, id, lookup) {
    var found = lookup ? lookup(id) : null;
    return valid(found) ? found : scope.FindChildTraverse(id);
  }
  function resolve(root, lookup) {
    var nextPane = valid(root) ? locate(root, "HPColorsPreview", lookup) : null;
    if (!valid(nextPane)) return false;
    pane = nextPane;
    var found = {}, controls = {}, key;
    for (key in PARTS) {
      found[key] = locate(pane, PARTS[key], lookup);
      if (!valid(found[key])) return false;
    }
    for (key in UI) {
      controls[key] = locate(pane, UI[key], lookup);
      if (!valid(controls[key])) return false;
    }
    parts = found; ui = controls;
    parts.hpPercent = parts.row.FindChild("HPColorsPreviewHpPercent") || null;
    resetResolved();
    // Optional: without the scene panel the preview still works; the CSS geometry is the 1:1 state.
    var nextModel = locate(pane, "HPColorsPreviewHeroModel", lookup);
    if (nextModel !== heroModel) {
      // Hand a surviving old model back at its static 1:1 geometry; the new one starts there.
      try { heroCamera(HERO_ZOOM); } catch (error) { /* Old tree gone. */ }
      heroModel = nextModel; modelZoom = HERO_ZOOM;
    }
    var pickupKinds = $.HPColorsV3Renderer && $.HPColorsV3Renderer.pickupKinds;
    parts.pickupSamples = !pickupKinds ? [] : parts.pickupContainer.Children().filter(function (icon) { return icon.BHasClass("HPC3PreviewPickup"); }).map(function (icon, i) {
      var name = pickupKinds[i].name;
      var inner = icon.FindChild("HPColorsPreviewPickup" + name + "Inner"), border = icon.FindChild("HPColorsPreviewPickup" + name + "Border");
      var track = icon.FindChild("HPColorsPreviewPickup" + name + "Track");
      var glyph = icon.FindChild("HPColorsPreviewPickup" + name + "Glyph");
      glyph.SetImage("s2r://panorama/images/hud/icons/powerup_" + pickupKinds[i].icon + ".vsvg");
      return { icon: icon, bit: i, inner: inner, border: border, track: track, glyphs: [glyph] };
    });
    return true;
  }
  function partsValid() {
    // A paint proves each shared ancestor once. Never retain topology/validity across paints.
    var nodes = [], distances = [];
    function distance(node, depth) {
      var index = nodes.indexOf(node);
      if (index >= 0) return distances[index];
      if (depth >= 40 || !valid(node)) return -1;
      var value = node === pane ? 0 : distance(node.GetParent(), depth + 1);
      value = value < 0 ? -1 : node === pane ? 0 : value + 1;
      nodes.push(node); distances.push(value); return value;
    }
    for (var i = 0; i < touch.length; i++) {
      var key = touch[i].key, labelKey = touch[i].label;
      if (labelKey && settings && $.HPColorsV3Renderer.labelAtDefault(settings.shared, labelKey)) continue;
      var steps = distance(parts[key], 0);
      if (steps < 0 || steps >= 40) return false;
    }
    return true;
  }

  function isCritical() {
    // client.dll IsHealthCritical: health/maxHealth <= RemapValClamped(maxHealth, 1000, 2750, .20, .10), from the Hero
    // VData constructor defaults (heroes.vdata does not override them).
    var maxHp = KINDS[kind].maxHp, threshold = 0.20 - Math.max(0, Math.min(1, (maxHp - 1000) / 1750)) * 0.10;
    return shown / 100 <= threshold;
  }
  // Writes the sample-state classes on the menu pane and canvas (the only panel classes this file writes).
  function writeSampleMarks() {
    setClass(pane, "health_critical", isCritical());
    var statusLabels = $.HPColorsV3Renderer.statusLabels;
    statusLabels.forEach(function (key) {
      setClass(pane, "HPC3PreviewSample" + key, kind === "hero" && settings && settings.shared.enabled && sampleLabel === key);
    });
    // The effect whose size was edited last joins the status row; its class picks the icon and the size rule.
    setClass(pane, "HPC3PreviewSampleFx", kind === "hero" && !!settings && settings.shared.enabled && sampleFx !== "");
    if (parts.fx && paintedFx !== sampleFx) {
      $.HPColorsV3Renderer.statusScales.forEach(function (entry) { setClass(parts.fx, entry.icon, sampleFx === entry.key); });
      paintedFx = sampleFx;
    }
    // The engine's citadel_unit_status_show_critical_state defaults true on the descendant root.
    setClass(parts.canvas, "ShowCriticalState", true);
  }
  function kindClasses() {
    if (kind === "hero") return KINDS.hero.classes;
    var type = $.HPColorsV3Renderer.unitTypes[kind].filter(function (entry) { return entry[0] === unitSample[kind]; })[0];
    return type[1].concat(kind === "neutral" ? ["team_neutral"] : []);
  }
  // The type whose settings differ between two settings objects, as [kind, type], or null.
  function editedUnit(before, after) {
    var types = $.HPColorsV3Renderer.unitTypes, /** @type {Array<Loose> | null} */ found = null;
    Object.keys(types || {}).forEach(function (name) {
      types[name].forEach(function (entry) {
        UNIT_SETTINGS.forEach(function (suffix) {
          var key = entry[0] + suffix;
          if (name === "neutral" ? before.shared[key] !== after.shared[key] : before.side[side][key] !== after.side[side][key]) found = [name, entry[0]];
        });
      });
    });
    return found;
  }
  // The carrier-class list for painter.paint; pure data, no panel calls.
  function classes() {
    var list = kindClasses().concat([side === "enemy" ? "enemy" : "friend", team,
      side === "enemy" ? "ShowHealthValue" : "ShowAllyHealthValue"]);
    list.push("ShowCriticalState");
    if (isCritical()) list.push("health_critical");
    // Damage steps show the readout the way the stock bar does while the local player deals damage.
    if (feedback === "Damage") {
      list.push("active_damage");
      if (side === "enemy") list.push("active_damage_by_local_player");
    }
    return list;
  }
  function paint() {
    if (!available || !isOpen || retired) return;
    if (!partsValid()) { disable("Preview unavailable: sample bar is missing"); return; }
    if (reframing) { if (!settleSlot.job) settle(SETTLE_SECONDS); return; }
    try {
      var wasFramed = parts.canvas.BHasClass("HPColorsV3Window");
      // Healing holds the fill at the old value while the heal layer covers old -> new (stock order).
      span(parts.fill, 0, feedback === "Healing" ? from : shown);
      writeLayers();
      writeMotion();
      setText(parts.value, String(Math.round(KINDS[kind].maxHp * shown / 100)));
      setText(ui.health, shown + "%");
      writeSampleMarks();
      last = painter.paint(classes(), settings, kind === "hero" ? { showBounds: view.showBounds, hero: PREVIEW_HERO } : view);
      camera();
      // HPV3_DEBUG $.Msg("[HPV3] preview hpTextOffsetX=" + (settings && settings.side[side].hpTextOffsetX) + " hpTextAlign=" + (settings && settings.side[side].hpTextAlign) + " geometry=" + JSON.stringify(last.facts.geometry) + " row=" + JSON.stringify(last.facts.row) + " plannedRow=" + (last.plan.styles.row && last.plan.styles.row.transform));
      // Native adoption/font changes settle after paint; do not keep a zero-width row as final geometry.
      var valueStyle = last.plan.styles.value || {}, nameStyle = last.plan.styles.name || {};
      var rootClasses = last.plan.classes.root || {}, customRow = last.plan.parents.value === "row";
      var nextReadoutKey = JSON.stringify([kind, side, cameraZoom, customRow, parts.value.text,
        valueStyle.fontFamily, valueStyle.fontSize, valueStyle.padding, valueStyle.marginLeft, valueStyle.marginRight,
        nameStyle.fontSize, nameStyle.padding, nameStyle.maxWidth, nameStyle.maxHeight,
        rootClasses.HPColorsV3Core, rootClasses.HPColorsV3NameHidden, rootClasses.HPColorsV3Level, rootClasses.HPColorsV3UltPlaced,
        rootClasses.HPColorsV3Window, rootClasses.HPColorsV3Vertical, rootClasses.HPColorsV3VerticalRight]);
      var readoutChanged = nextReadoutKey !== readoutLayoutKey;
      var rowUnlaid = customRow && !(last.facts.row.width > 0 && last.facts.row.height > 0);
      readoutLayoutKey = nextReadoutKey;
      if (readoutChanged) settleTries = 0;
      reframing = parts.canvas.BHasClass("HPColorsV3Window") !== wasFramed;
      if (reframing) settle(SETTLE_SECONDS);
      else if (!last.facts.laid) settle(UNLAID_SECONDS);
      else if ((last.settle || readoutChanged || rowUnlaid) && settleTries < SETTLE_LIMIT) {
        settleTries++;
        settle(SETTLE_SECONDS);
      } else if (!last.settle && !readoutChanged && !rowUnlaid) settleTries = 0;
    } catch (error) {
      last = null;
      // HPV3_DEBUG $.Msg("[HPV3] preview paint failed: " + error);
    }
    updateStatus();
  }
  function setStyle(panel, key, value) { if (valid(panel) && panel.style[key] !== value) panel.style[key] = value; }
  // Unit kinds zoom out as the bar grows or moves (never past 2x), offsets widening the box symmetrically; HERO
  // keeps the 1:1 mapping up to HERO_ZOOM_WIDTH, then pulls back with the model.
  // The whole-HP position moves the sample canvas (never the marker or ui-scale). In the window edition the camera pulls
  // back until every part of the sample is in view, whichever setting moved it. It never slides: the hero in the middle is
  // what shows where a part is, and a slide made a moved bar and a moved whole HP look the same (tester, 3.8.0-beta.2).
  // Without the shader the game cuts at the canvas, so only what stays on it counts, and HERO keeps 1:1, where the stage
  // is the canvas. A framed window-edition canvas is padded, so its margins give the padding back.
  var STILL = { x: 0, y: 0, padX: 0, padY: 0, canvasMoves: false, shown: function (box) { return box; } }; // no renderer yet
  // Where the hero sample can be, from the settings of its side; kept until those change (paints also come from Play).
  var /** @type {Loose} */ boxOf = null, boxSide = "", /** @type {Loose} */ box = null;
  function sampleBox(renderer) {
    if (boxOf !== settings || boxSide !== side) { box = renderer.contentBox(settings, side, true); boxOf = settings; boxSide = side; }
    return box;
  }
  // The canvas box of every upright side's bar, header and status column, so switching sides does not move the camera.
  function uprightBox(renderer) {
    var shared = settings.shared, out = { x0: 100, y0: 105, x1: 100, y1: 105, head: 0 };
    var hold = function (x0, y0, x1, y1) {
      out.x0 = Math.min(out.x0, x0); out.y0 = Math.min(out.y0, y0); out.x1 = Math.max(out.x1, x1); out.y1 = Math.max(out.y1, y1);
    };
    ["enemy", "ally"].forEach(function (name) {
      var own = settings.side[name];
      if (own.hpType !== "vertical") return;
      var at = renderer.verticalLayout(settings, name, PREVIEW_HERO, { rows: shared.barStyle === "old" ? 1 : 0, icons: UPRIGHT_ICONS });
      out.head = 105 + at.body.ht;
      hold(at.bar.x0, at.bar.y0, at.bar.x1, at.bar.y1);
      hold(at.ult.x - at.ult.size / 2, at.ult.y - at.ult.size / 2, at.ult.x + at.ult.size / 2, at.ult.y + at.ult.size / 2);
      hold(at.row.x - at.row.width / 2, at.row.top, at.row.x + at.row.width / 2, at.row.top + at.row.height);
      var nameHalf = own.verticalNameSize * 2.6;
      if (own.nameVisible) hold(at.name.x - nameHalf, at.name.top, at.name.x + nameHalf, at.name.top + at.name.height);
      var charges = 2 * (at.stamina.width + 2);
      hold(at.stamina.x - charges, at.stamina.top, at.stamina.x + charges, at.stamina.top + at.stamina.height);
      // Only the columns the sample's icons fill, counted from the bar's side.
      var fx = at.effects, pitch = fx.scale * ICON_PITCH, down = Math.max(1, Math.floor(fx.height / pitch));
      var wide = Math.min(fx.width, Math.ceil(UPRIGHT_ICONS / down) * pitch), left = at.right ? fx.x : fx.x + fx.width - wide;
      hold(left, fx.y, left + wide, fx.y + Math.min(down, UPRIGHT_ICONS) * pitch);
      if (name === "enemy" && shared.killBountyEnabled) hold(100, at.bounty.top, 100, at.bounty.top);
    });
    return out;
  }
  function camera() {
    var zoomText = HERO_ZOOM, leftText = "0px", topText = "0px";
    var renderer = $.HPColorsV3Renderer, picture = renderer ? renderer.pictureOf(last && last.plan.window) : STILL, moved = picture.x || picture.y;
    if (kind === "hero") {
      var heroSide = settings && settings.shared && settings.shared.enabled && last && last.facts.eligible ? settings.side[side] : null;
      var upright = !!heroSide && !!(last.plan.classes.root || {}).HPColorsV3Vertical;
      var tall = upright ? uprightBox(renderer) : null;
      var f = heroSide && !upright ? Math.min(1, HERO_ZOOM_WIDTH / heroSide.barWidth) : 1;
      if (heroSide && !picture.canvasMoves && moved) f = 1;
      if (heroSide && picture.canvasMoves) {
        // At 1:1 the stage shows the canvas: 100 each side of its middle, 105 above and below.
        var at = picture.shown(tall || sampleBox(renderer));
        f = Math.min(f, 100 / Math.max(1, 100 - at.x0, at.x1 - 100), 105 / Math.max(1, 105 - at.y0, at.y1 - 105));
      }
      if (f < 1) {
        var k = Math.round(HERO_K * f * 1000) / 1000; // one-decimal percent; geometry follows the written k
        zoomText = Math.round(k * 1000) / 10 + "%";
        leftText = Math.round((HERO_ANCHOR_X / k - 100) * 10) / 10 + "px";
        topText = Math.round((HERO_ANCHOR_Y / k - 105) * 10) / 10 + "px";
      }
      heroCamera(zoomText, tall ? tall.head - HERO_HAT_TOP : 0);
    } else {
      var unit = moved ? UNIT_CAMERA.holding(picture.shown(UNIT_CAMERA.box)) : UNIT_CAMERA;
      zoomText = unit.zoom; leftText = unit.left; topText = unit.top;
    }
    if (picture.x || picture.padX) leftText = Math.round((parseFloat(leftText) + picture.x - picture.padX) * 10) / 10 + "px";
    if (picture.y || picture.padY) topText = Math.round((parseFloat(topText) + picture.y - picture.padY) * 10) / 10 + "px";
    // The SHOW BOUNDS rim stays with the canvas the game keeps in place.
    var rimX = picture.canvasMoves ? 0 : -picture.x, rimY = picture.canvasMoves ? 0 : -picture.y, rimAt = rimX + "," + rimY;
    // Looked up only while moved (or moved back), so an unmoved preview pays no panel call for it.
    if (rimAt !== (parts.canvas.HPColorsV3Rim || "0,0")) {
      var rim = parts.canvas.FindChild("HPColorsPreviewCanvasBounds");
      setStyle(rim, "marginLeft", rimX + "px"); setStyle(rim, "marginTop", rimY + "px");
      parts.canvas.HPColorsV3Rim = rimAt;
    }
    // Panorama reads uiScale back as "176.0% 176.0% 176.0%", so compare against what we last wrote.
    if (zoomText !== cameraZoom) { ui.scale.style.uiScale = zoomText; cameraZoom = zoomText; }
    if (leftText !== cameraLeft) { parts.canvas.style.marginLeft = leftText; cameraLeft = leftText; }
    if (topText !== cameraTop) { parts.canvas.style.marginTop = topText; cameraTop = topText; }
  }
  // The scene panel scales by layout size/margins, not a transform (unproven on a scene render).
  // `drop` moves the model down by that many canvas px (vertical bar).
  function heroCamera(zoomText, drop) {
    var key = drop ? zoomText + " " + drop : zoomText;
    if (key === modelZoom || !valid(heroModel)) return;
    var g = parseFloat(zoomText) / 100 / HERO_K, round = function (value) { return Math.round(value * 10) / 10 + "px"; };
    heroModel.style.width = round(HERO_MODEL.width * g);
    heroModel.style.height = round(HERO_MODEL.height * g);
    heroModel.style.marginLeft = round(HERO_ANCHOR_X + (HERO_MODEL.left - HERO_ANCHOR_X) * g);
    heroModel.style.marginTop = round(HERO_ANCHOR_Y + (HERO_MODEL.top - HERO_ANCHOR_Y + (drop || 0) * HERO_K) * g);
    modelZoom = key;
  }
  function span(panel, left, right) {
    setStyle(panel, "width", "100%");
    setStyle(panel, "clip", "rect(0%, " + right + "%, 100%, " + left + "%)");
  }
  // Play: the delta layer spans new -> previous HP on damage, healing old -> new on heal. HasHealth marks a shown
  // layer like the engine does, so BAR STYLE OLD mirrors it into its boxes.
  function writeLayers() {
    if (feedback === "Damage") span(parts.delta, shown, from); else if (layersShown) setStyle(parts.delta, "width", "0%");
    if (feedback === "Healing") span(parts.healing, from, shown); else if (layersShown) setStyle(parts.healing, "width", "0%");
    setClass(parts.delta, "HasHealth", feedback === "Damage");
    setClass(parts.healing, "HasHealth", feedback === "Healing");
    layersShown = feedback === "Damage" || feedback === "Healing";
  }
  // Only step targets change in JS. Stock transform transitions/opacity keyframes do all interpolation.
  function writeMotion() {
    setClass(pane, "HPC3PreviewPlaying", playing);
    var phase = playIndex % 2 ? "A" : "B";
    ["Damage", "Heal"].forEach(function (name) {
      ["A", "B"].forEach(function (suffix) {
        setClass(pane, "HPC3Preview" + name + suffix, playing && phase === suffix && feedback === (name === "Heal" ? "Healing" : name));
      });
    });
    var f = (feedback === "Healing" ? from : shown) / 100, key = String(f);
    if (key !== visualKey) {
      parts.visualFill.style.preTransformScale2d = String(f) + ", 1";
      parts.visualFill.style.transform = "translateX(" + Math.round(-(1 - f) * INNER_W / 2 * 100) / 100 + "px)";
      visualKey = key;
    }
  }
  function updateStatus() {
    var detail = !last ? "Preview unavailable"
      : last.reason === "off" ? "HP Colors is off: stock look"
        : last.reason === "unlaid" ? "Waiting for layout"
          : last.reason === "painted" ? "Your settings" : kind !== "hero" ? "Turn on Customize " +
            (kind === "neutral" ? "neutral camps" : "objective bars") + " to style this bar" : "Stock look";
    statusText = (feedback || (playing ? "Playing" : "Ready")) + " · " + detail;
    setText(ui.status, statusText);
    setClass(ui.play, "Playing", playing);
    setText(ui.playLabel, playing ? "STOP" : "PLAY DAMAGE / HEAL");
  }
  function writeTicks() {
    var maxHp = KINDS[kind].maxHp;
    if (tickMaxHp === maxHp && tickRoot === parts.lines) return;
    parts.lines.RemoveAndDeleteChildren();
    // Stock UpdateTickBar: one line per 250 HP, every fourth large, including the max-HP endpoint.
    for (var k = 1; k <= Math.floor(maxHp / 250); k++) {
      var line = $.CreatePanel("Panel", parts.lines, "HPColorsPreviewBarTick" + k);
      line.AddClass(k % 4 ? "HPC3PreviewTickSmall" : "HPC3PreviewTickLarge");
      line.AddClass(k % 4 ? "line_small" : "line_large");
      line.hittest = false;
      line.style.position = String(250 * k / maxHp * 100) + "% 0px 0px";
    }
    tickMaxHp = maxHp; tickRoot = parts.lines;
  }
  function writeChrome() {
    for (var name in KINDS) setClass(pane, KINDS[name].css, name === kind);
    setClass(pane, "HPC3PreviewSideEnemy", side === "enemy");
    setClass(pane, "HPC3PreviewSideAlly", side === "ally");
    setClass(pane, "HPC3PreviewUnitsPage", page === "Units");
    setClass(ui.sideEnemy, "Selected", side === "enemy");
    setClass(ui.sideAlly, "Selected", side === "ally");
    setClass(ui.sideEnemy, "fill", side === "enemy");
    setClass(ui.sideAlly, "fill", side === "ally");
    setClass(ui.teamAmber, "Selected", team === "team1");
    setClass(ui.teamSapphire, "Selected", team === "team2");
    setClass(ui.teamAmber, "fill", team === "team1");
    setClass(ui.teamSapphire, "fill", team === "team2");
    setClass(ui.kindObjective, "Selected", unitKind === "objective");
    setClass(ui.kindNeutral, "Selected", unitKind === "neutral");
    setClass(ui.kindObjective, "fill", unitKind === "objective");
    setClass(ui.kindNeutral, "fill", unitKind === "neutral");
    setText(parts.name, KINDS[kind].names[side]);
    writeTicks();
    setText(ui.title, (kind === "hero" ? KINDS.hero.title : UNIT_TITLES[unitSample[kind]]) + (kind === "neutral" ? "" : " · " + (side === "enemy" ? "ENEMY" : "ALLY")));
  }

  // ---- Play, edit-shake and layout debounce have independent slots and stale-callback guards.
  function cancel() {
    // Any cancel of play also ends the edit-shake (also: a settings change with shake off, close, page/side/kind change).
    cancelShake();
    cancelSlot(playSlot);
    cancelSettle();
    playing = false; feedback = ""; shown = hp; from = hp; settleTries = 0;
    if (layersShown && parts) { setStyle(parts.delta, "width", "0%"); setStyle(parts.healing, "width", "0%"); }
    layersShown = false;
    if (parts) {
      writeMotion();
      span(parts.fill, 0, hp);
    }
  }
  function cancelSlot(target) {
    target.generation++;
    if (target.job) { try { $.CancelScheduled(target.job); } catch (error) { /* Already ran. */ } }
    target.job = null;
  }
  // A stale callback must not clear the current slot; `guarded` ones also stop once closed or retired.
  // Job functions keep their names: tests find the jobs by them.
  function fires(target, token, guarded) {
    if (token !== target.generation) return false;
    target.job = null;
    return !guarded || !(retired || !isOpen || !valid(pane));
  }
  function cancelShake() {
    cancelSlot(shakeSlot);
    setClass(pane, "HPC3PreviewShakeEdit", false);
  }
  function shakeOnEdit() {
    cancelShake();
    if (!available || !isOpen || retired || playing || !settings || !settings.shared.damageShakeEnabled) return;
    setClass(pane, "HPC3PreviewShakeEdit", true);
    var token = shakeSlot.generation;
    shakeSlot.job = $.Schedule(3, function previewShakeEnd() {
      if (fires(shakeSlot, token, false)) setClass(pane, "HPC3PreviewShakeEdit", false);
    });
  }
  function cancelSettle() { cancelSlot(settleSlot); }
  function settle(delay) {
    cancelSettle();
    var token = settleSlot.generation;
    settleSlot.job = $.Schedule(delay, function previewSettle() { if (fires(settleSlot, token, true)) { reframing = false; paint(); } });
  }
  function schedule(delay, fn) {
    var token = playSlot.generation;
    playSlot.job = $.Schedule(delay, function previewStep() { if (fires(playSlot, token, true)) fn(); });
  }
  function step() {
    var value = SEQUENCE[playIndex++];
    feedback = value < shown ? "Damage" : "Healing";
    from = shown; shown = value;
    schedule(STEP_SECONDS, playIndex < SEQUENCE.length ? step : finish);
    paint();
  }
  function finish() {
    playing = false; feedback = ""; shown = hp; from = hp;
    paint();
  }
  function togglePlay() {
    if (!available || !isOpen || retired) return;
    var wasPlaying = playing;
    cancel();
    if (wasPlaying) { paint(); return; }
    playing = true; playIndex = 0;
    step();
  }
  function onSlider() {
    if (syncing || !available || retired) return;
    var raw = Number(ui.slider.value);
    if (!Number.isFinite(raw)) return;
    var value = Math.round(Math.max(0, Math.min(100, raw)));
    // Echoes of our own writes carry the current value; real input differs.
    if (value === hp) return;
    cancel();
    hp = value; shown = value;
    paint();
  }
  function kindFor(name) { return name === "Units" ? unitKind : "hero"; }
  function change(update) {
    if (!available || retired) return;
    // A repaint still owed (the menu reselects the page in the same frame as an edit) must survive the cancel.
    var owed = !!settleSlot.job;
    cancel();
    update();
    writeChrome();
    paint();
    if (owed && isOpen && !settleSlot.job) settle(SETTLE_SECONDS);
  }
  function bind(panel, eventName, handler) { panel.SetPanelEvent(eventName, handler); }

  // Side, team and unit kind are driven by the preview's own buttons (team and unit kind only from there).
  function setSide(name) {
    if ((name !== "enemy" && name !== "ally") || name === side) return;
    change(function () { side = name; team = SIDE_TEAMS[name]; });
  }
  function setTeam(name) {
    if ((name !== "team1" && name !== "team2") || name === team) return;
    change(function () { team = name; });
  }
  function setUnitKind(name) {
    if ((name !== "objective" && name !== "neutral") || name === unitKind) return;
    change(function () { unitKind = name; kind = kindFor(page); });
  }

  $.HPColorsV3Preview = {
    attach: function (root, initial, lookup) {
      if (retired) return false;
      var renderer = $.HPColorsV3Renderer;
      // Early out only for the pane of this root: a still-valid pane of another (older) root is not attached here.
      var rootPane = valid(root) ? locate(root, "HPColorsPreview", lookup) : null;
      if (available && valid(pane) && rootPane === pane && partsValid()) return true;
      if (!resolve(root, lookup)) {
        // Missing sample parts: mark whatever pane exists so it does not pose as a working preview.
        available = false;
        if (valid(root)) setClass(root.FindChildTraverse("HPColorsPreview"), "HPC3PreviewUnavailable", true);
        return false;
      }
      cancel();
      if (painter) { try { painter.release(); } catch (error) { /* Old tree gone. */ } }
      painter = null;
      try { painter = renderer && typeof renderer.createPainter === "function" ? renderer.createPainter(parts.canvas, parts, SAMPLE) : null; } catch (error) { painter = null; }
      if (!painter) { disable("Preview unavailable: renderer not loaded"); return false; }
      touch = PREVIEW_ONLY.concat((renderer.parts || []).filter(function (def) { return def.preview && def.find !== "derived"; }).map(function (def) { return def.key; }))
        .map(function (key) { return { key: key, label: renderer.statusLabels.indexOf(key.replace(/Anchor$/, "")) >= 0 ? key.replace(/Anchor$/, "") : "" }; });
      setClass(pane, "HPC3PreviewUnavailable", false);
      if (initial) settings = initial;
      available = true;
      syncing = true;
      try { ui.slider.min = 0; ui.slider.max = 100; ui.slider.increment = 1; ui.slider.value = hp; } finally { syncing = false; }
      bind(ui.slider, "onvaluechanged", onSlider);
      bind(ui.play, "onactivate", togglePlay);
      bind(ui.sideEnemy, "onactivate", function () { setSide("enemy"); });
      bind(ui.sideAlly, "onactivate", function () { setSide("ally"); });
      bind(ui.teamAmber, "onactivate", function () { setTeam("team1"); });
      bind(ui.teamSapphire, "onactivate", function () { setTeam("team2"); });
      bind(ui.kindObjective, "onactivate", function () { setUnitKind("objective"); });
      bind(ui.kindNeutral, "onactivate", function () { setUnitKind("neutral"); });
      writeChrome();
      paint();
      return true;
    },
    open: function () {
      if (!available || retired) return;
      isOpen = true;
      paint();
    },
    close: function () {
      cancel();
      isOpen = false;
    },
    setPage: function (name) { change(function () { sampleLabel = ""; sampleFx = ""; page = name; kind = kindFor(page); }); },
    setSide: setSide,
    // Settings edits repaint in place. options carries session-only SHOW BOUNDS and `shake` (a user edit): shake
    // after the repaint, which reads the new damageShakeEnabled.
    setSettings: function (next, nextView) {
      try {
        // A status is not normally active on this sample: show only the edited label; never synthesize gameplay classes.
        var shared = $.HPColorsV3Renderer;
        if (settings && next && shared && shared.statusLabels) shared.statusLabels.forEach(function (key) {
          if (["IndicatorVisible", "OffsetX", "OffsetY"].some(function (suffix) { return settings.shared[key + suffix] !== next.shared[key + suffix]; }))
            sampleLabel = key;
        });
        if (settings && next && shared && shared.statusScales) shared.statusScales.forEach(function (entry) {
          if (settings.shared[entry.key] !== next.shared[entry.key]) sampleFx = entry.key;
        });
        var unit = settings && next && page === "Units" ? editedUnit(settings, next) : null;
        settings = next;
        if (unit && (unitKind !== unit[0] || unitSample[unit[0]] !== unit[1])) {
          unitKind = unit[0]; unitSample[unitKind] = unit[1]; kind = kindFor(page);
          if (available && !retired) writeChrome();
        }
        if (!settings || !settings.shared.damageShakeEnabled) cancelShake();
        if (nextView && typeof nextView === "object") view = { showBounds: nextView.showBounds === true };
        if (available && isOpen && !retired) paint();
      } finally {
        // Fires even when paint threw.
        if (nextView && nextView.shake === true) shakeOnEdit();
      }
    },
    retire: function () {
      cancel();
      // Hand the tree back in stock state: the next instance starts a fresh ownership ledger.
      if (painter) { try { painter.release(); } catch (error) { /* Old tree gone. */ } }
      // The next instance assumes the static CSS (1:1) geometry, so hand a zoomed-out model back at 1:1.
      try { heroCamera(HERO_ZOOM); } catch (error) { /* Old tree gone. */ }
      retired = true; isOpen = false; available = false;
    },
    inspect: function () {
      return { available: available, open: isOpen, playing: playing, page: page, kind: kind, side: side, team: team, hp: hp, shown: shown,
        scheduled: !!playSlot.job || !!settleSlot.job || !!shakeSlot.job, generation: playSlot.generation, owned: painter ? painter.owned() : 0, status: statusText,
        painted: !!last && last.painted, facts: last && last.facts };
    }
  };
  function disable(reason) {
    cancel();
    available = false;
    setClass(pane, "HPC3PreviewUnavailable", true);
    if (ui) setText(ui.status, reason);
    statusText = reason;
  }
})();

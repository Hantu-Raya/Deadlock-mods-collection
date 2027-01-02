(function () {
  "use strict";
  // The sample's stand-in for the timer facts, and its status row: six icons at most.
  var SAMPLE = { idPrefix: "HPColorsPreview", pickupAllowed: true, ultimateAngle: 180, bounty: 1250, longRow: false, mirror: "visualFill" };
  var PREVIEW_ONLY = ["canvas", "fx", "visualFill"];
  var PARTS = {
    canvas: "HPColorsPreviewCanvas", name: "HPColorsPreviewName", motion: "HPColorsPreviewMotion", nameFrame: "HPColorsPreviewMotion",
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
    staminaAnchor: "HPColorsPreviewStaminaAnchor",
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
  var KINDS = {
    hero: { title: "HERO", classes: ["player", "CLASS_PLAYER"], maxHp: 1000, css: "HPC3PreviewKindHero",
      names: { enemy: "Infernus", ally: "Infernus" } },
    neutral: { title: "NEUTRAL CAMP", classes: ["neutral_normal", "team_neutral"], maxHp: 600, css: "HPC3PreviewKindNeutral", names: { enemy: "", ally: "" } },
    objective: { title: "OBJECTIVE", classes: ["building", "CLASS_DESTROYABLE_BUILDING", "boss_tier1"], maxHp: 4000,
      css: "HPC3PreviewKindObjective", names: { enemy: "", ally: "" } }
  };
  var UNIT_TITLES = { smallCamp: "SMALL CAMP", mediumCamp: "MEDIUM CAMP", largeCamp: "LARGE CAMP", guardian: "GUARDIAN", walker: "WALKER",
    baseGuardian: "BASE GUARDIAN", shrine: "SHRINE" };
  var UNIT_SETTINGS = ["Own", "High", "Mid", "Low", "LineOpacity"];
  var SEQUENCE = [90, 72, 45, 20, 8, 28, 52, 78, 100];
  var STEP_SECONDS = 0.45;
  var SETTLE_SECONDS = 0.1;
  var UNLAID_SECONDS = 0.25;
  var SETTLE_LIMIT = 5;
  // The stage box must match menu.css .HPC3PreviewStage.
  var UNIT_CAMERA = (function () {
    var STAGE_W = 284, STAGE_H = 278, STAGE_PAD = 8, MAX_ZOOM = 2, MIN_ZOOM = 0.4, BAR_CX = 100, BAR_CY = 74;
    var left = BAR_CX - 79 / 2 - 32.5, right = BAR_CX + 79 / 2 + 10, top = BAR_CY - 18 / 2 - 57, bottom = BAR_CY + 18 / 2 + 26;
    var zoom = Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (STAGE_W - 2 * STAGE_PAD) / (right - left), (STAGE_H - 2 * STAGE_PAD) / (bottom - top))) * 100) / 100;
    function place(z, cx, cy) {
      return { zoom: Math.round(z * 100) + "%", left: Math.round((STAGE_W / (2 * z) - cx) * 10) / 10 + "px",
        top: Math.round((STAGE_H / (2 * z) - cy) * 10) / 10 + "px" };
    }
    var cx = (left + right) / 2, cy = (top + bottom) / 2, camera = place(zoom, cx, cy);
    camera.box = { x0: left, y0: top, x1: right, y1: bottom };
    camera.holding = function (box) {
      var fit = Math.min(zoom, STAGE_W / 2 / Math.max(1, cx - box.x0, box.x1 - cx), STAGE_H / 2 / Math.max(1, cy - box.y0, box.y1 - cy));
      return fit < zoom ? place(Math.floor(fit * 100) / 100, cx, cy) : camera;
    };
    return camera;
  })();
  // HERO_* numbers copy menu.css geometry: change them together.
  var HERO_ZOOM = "142%", HERO_K = 1.42;
  var HERO_ZOOM_WIDTH = 136.7, HERO_ANCHOR_X = 100 * HERO_K, HERO_ANCHOR_Y = 105 * HERO_K;
  var HERO_MODEL = { width: 316.8, height: 364.5, left: -15.8, top: 78.8 };
  // transform-origin is ignored, so translateX keeps the fill left-anchored.
  var INNER_W = 69, visualKey = "";
  var PREVIEW_HERO = "hero_inferno", HERO_HAT_TOP = 130.6;
  var UPRIGHT_ICONS = 6;
  var cameraZoom = "", cameraLeft = "", cameraTop = "", /** @type {Panel | null} */ heroModel = null, modelZoom = HERO_ZOOM;

  var /** @type {Panel | null} */ pane = null, /** @type {Loose} */ parts = null, /** @type {Loose} */ ui = null, /** @type {Loose} */ painter = null, /** @type {Loose} */ settings = null;
  var touch = [];
  var view = { showBounds: false };
  var available = false, isOpen = false, retired = false, syncing = false;
  var page = "Bar", unitKind = "neutral", kind = "hero", side = "enemy";
  var unitSample = { neutral: "mediumCamp", objective: "guardian" };
  var SIDE_TEAMS = { enemy: "team2", ally: "team1" }, team = SIDE_TEAMS.enemy;
  var hp = 75, shown = 75, from = 75, playing = false, playIndex = 0, feedback = "", layersShown = false;
  var settleTries = 0;
  // Measuring before the game lays out new window frames puts parts 800px off.
  var reframing = false;
  function slot() { return { generation: 0, job: /** @type {number | null} */ (null) }; }
  var playSlot = slot(), settleSlot = slot(), shakeSlot = slot();
  var /** @type {Loose} */ last = null, statusText = "", tickMaxHp = 0, /** @type {Panel | null} */ tickRoot = null;
  var readoutLayoutKey = "";
  var sampleLabel = "", sampleFx = "", /** @type {string | null} */ paintedFx = "";

  var previous = $.HPColorsV3Preview;
  if (previous && typeof previous.retire === "function") {
    try { previous.retire(); } catch (error) {}
  }

  /** @type {PanelGuard} */ function valid(panel) {
    try { return !!panel && panel.IsValid(); } catch (error) { return false; }
  }
  function setText(panel, text) { if (valid(panel) && panel.text !== text) panel.text = text; }
  function setClass(panel, name, on) { if (valid(panel) && panel.BHasClass(name) !== on) panel.SetHasClass(name, on); }

  function resetResolved() {
    cameraZoom = ""; cameraLeft = ""; cameraTop = ""; visualKey = ""; readoutLayoutKey = ""; settleTries = 0; paintedFx = null;
  }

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
    var nextModel = locate(pane, "HPColorsPreviewHeroModel", lookup);
    if (nextModel !== heroModel) {
      try { heroCamera(HERO_ZOOM); } catch (error) {}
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
    var maxHp = KINDS[kind].maxHp, threshold = 0.20 - Math.max(0, Math.min(1, (maxHp - 1000) / 1750)) * 0.10;
    return shown / 100 <= threshold;
  }
  function writeSampleMarks() {
    setClass(pane, "health_critical", isCritical());
    var statusLabels = $.HPColorsV3Renderer.statusLabels;
    statusLabels.forEach(function (key) {
      setClass(pane, "HPC3PreviewSample" + key, kind === "hero" && settings && settings.shared.enabled && sampleLabel === key);
    });
    setClass(pane, "HPC3PreviewSampleFx", kind === "hero" && !!settings && settings.shared.enabled && sampleFx !== "");
    if (parts.fx && paintedFx !== sampleFx) {
      $.HPColorsV3Renderer.statusScales.forEach(function (entry) { setClass(parts.fx, entry.icon, sampleFx === entry.key); });
      paintedFx = sampleFx;
    }
    setClass(parts.canvas, "ShowCriticalState", true);
  }
  function kindClasses() {
    if (kind === "hero") return KINDS.hero.classes;
    var type = $.HPColorsV3Renderer.unitTypes[kind].filter(function (entry) { return entry[0] === unitSample[kind]; })[0];
    return type[1].concat(kind === "neutral" ? ["team_neutral"] : []);
  }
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
  function classes() {
    var list = kindClasses().concat([side === "enemy" ? "enemy" : "friend", team,
      side === "enemy" ? "ShowHealthValue" : "ShowAllyHealthValue"]);
    list.push("ShowCriticalState");
    if (isCritical()) list.push("health_critical");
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
      span(parts.fill, 0, feedback === "Healing" ? from : shown);
      writeLayers();
      writeMotion();
      setText(parts.value, String(Math.round(KINDS[kind].maxHp * shown / 100)));
      setText(ui.health, shown + "%");
      writeSampleMarks();
      last = painter.paint(classes(), settings, kind === "hero" ? { showBounds: view.showBounds, hero: PREVIEW_HERO } : view);
      camera();
      // HPV3_DEBUG $.Msg("[HPV3] preview hpTextOffsetX=" + (settings && settings.side[side].hpTextOffsetX) + " hpTextAlign=" + (settings && settings.side[side].hpTextAlign) + " geometry=" + JSON.stringify(last.facts.geometry) + " row=" + JSON.stringify(last.facts.row) + " plannedRow=" + (last.plan.styles.row && last.plan.styles.row.transform));
      // A font change settles after paint: never keep a zero-width row.
      var valueStyle = last.plan.styles.value || {}, nameStyle = last.plan.styles.name || {};
      var rootClasses = last.plan.classes.root || {}, customRow = last.plan.parents.value === "row";
      var nextReadoutKey = JSON.stringify([kind, side, cameraZoom, customRow, parts.value.text, sampleFx, last.facts.effects, last.plan.classes.effects,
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
  var STILL = { x: 0, y: 0, padX: 0, padY: 0, canvasMoves: false, shown: function (box) { return box; } };
  var /** @type {Loose} */ boxOf = null, boxFor = "", /** @type {Loose} */ box = null;
  function sampleBox(renderer, upright) {
    var what = side + upright;
    if (boxOf !== settings || boxFor !== what) { box = renderer.sampleBox(settings, side, upright ? PREVIEW_HERO : "", UPRIGHT_ICONS); boxOf = settings; boxFor = what; }
    return box;
  }
  function camera() {
    var zoomText = HERO_ZOOM, leftText = "0px", topText = "0px";
    var renderer = $.HPColorsV3Renderer, picture = renderer ? renderer.pictureOf(last && last.plan.window) : STILL, moved = picture.x || picture.y;
    if (kind === "hero") {
      var heroSide = settings && settings.shared && settings.shared.enabled && last && last.facts.eligible ? settings.side[side] : null;
      var upright = !!heroSide && !!(last.plan.classes.root || {}).HPColorsV3Vertical;
      var f = heroSide && !upright ? Math.min(1, HERO_ZOOM_WIDTH / heroSide.barWidth) : 1;
      if (heroSide && !picture.canvasMoves && moved) f = 1;
      if (heroSide && picture.canvasMoves) {
        var at = picture.shown(sampleBox(renderer, upright));
        f = Math.min(f, 100 / Math.max(1, 100 - at.x0, at.x1 - 100), 105 / Math.max(1, 105 - at.y0, at.y1 - 105));
      }
      if (f < 1) {
        var k = Math.round(HERO_K * f * 1000) / 1000;
        zoomText = Math.round(k * 1000) / 10 + "%";
        leftText = Math.round((HERO_ANCHOR_X / k - 100) * 10) / 10 + "px";
        topText = Math.round((HERO_ANCHOR_Y / k - 105) * 10) / 10 + "px";
      }
      heroCamera(zoomText, upright ? renderer.headLine - HERO_HAT_TOP : 0);
    } else {
      var unit = moved ? UNIT_CAMERA.holding(picture.shown(UNIT_CAMERA.box)) : UNIT_CAMERA;
      zoomText = unit.zoom; leftText = unit.left; topText = unit.top;
    }
    if (picture.x || picture.padX) leftText = Math.round((parseFloat(leftText) + picture.x - picture.padX) * 10) / 10 + "px";
    if (picture.y || picture.padY) topText = Math.round((parseFloat(topText) + picture.y - picture.padY) * 10) / 10 + "px";
    var rimX = picture.canvasMoves ? 0 : -picture.x, rimY = picture.canvasMoves ? 0 : -picture.y, rimAt = rimX + "," + rimY;
    if (rimAt !== (parts.canvas.HPColorsV3Rim || "0,0")) {
      var rim = parts.canvas.FindChild("HPColorsPreviewCanvasBounds");
      setStyle(rim, "marginLeft", rimX + "px"); setStyle(rim, "marginTop", rimY + "px");
      parts.canvas.HPColorsV3Rim = rimAt;
    }
    if (zoomText !== cameraZoom) { ui.scale.style.uiScale = zoomText; cameraZoom = zoomText; }
    if (leftText !== cameraLeft) { parts.canvas.style.marginLeft = leftText; cameraLeft = leftText; }
    if (topText !== cameraTop) { parts.canvas.style.marginTop = topText; cameraTop = topText; }
  }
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
  function writeLayers() {
    if (feedback === "Damage") span(parts.delta, shown, from); else if (layersShown) setStyle(parts.delta, "width", "0%");
    if (feedback === "Healing") span(parts.healing, from, shown); else if (layersShown) setStyle(parts.healing, "width", "0%");
    setClass(parts.delta, "HasHealth", feedback === "Damage");
    setClass(parts.healing, "HasHealth", feedback === "Healing");
    layersShown = feedback === "Damage" || feedback === "Healing";
  }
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

  function cancel() {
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
    if (target.job) { try { $.CancelScheduled(target.job); } catch (error) {} }
    target.job = null;
  }
  // Do not rename job functions: tests find the jobs by name.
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
    if (value === hp) return;
    cancel();
    hp = value; shown = value;
    paint();
  }
  function kindFor(name) { return name === "Units" ? unitKind : "hero"; }
  function chooseSamples(next, renderer) {
    if (!settings || !next || !renderer) return;
    var before = settings.shared, after = next.shared, labels = renderer.statusLabels || [];
    labels.forEach(function (key) {
      if (["IndicatorVisible", "OffsetX", "OffsetY"].some(function (suffix) { return before[key + suffix] !== after[key + suffix]; })) sampleLabel = key;
    });
    if (before.labelSize !== after.labelSize || before.labelTilt !== after.labelTilt) {
      var shown = labels.filter(function (key) { return after[key + "IndicatorVisible"]; });
      if (shown.indexOf(sampleLabel) < 0) sampleLabel = shown[0] || "";
    }
    (renderer.statusScales || []).forEach(function (entry) {
      if (before[entry.key] !== after[entry.key]) sampleFx = entry.key;
    });
  }
  function change(update) {
    if (!available || retired) return;
    var owed = !!settleSlot.job;
    cancel();
    update();
    writeChrome();
    paint();
    if (owed && isOpen && !settleSlot.job) settle(SETTLE_SECONDS);
  }
  function bind(panel, eventName, handler) { panel.SetPanelEvent(eventName, handler); }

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
      var rootPane = valid(root) ? locate(root, "HPColorsPreview", lookup) : null;
      if (available && valid(pane) && rootPane === pane && partsValid()) return true;
      if (!resolve(root, lookup)) {
        available = false;
        if (valid(root)) setClass(root.FindChildTraverse("HPColorsPreview"), "HPC3PreviewUnavailable", true);
        return false;
      }
      cancel();
      if (painter) { try { painter.release(); } catch (error) {} }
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
    setSettings: function (next, nextView) {
      try {
        chooseSamples(next, $.HPColorsV3Renderer);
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
        if (nextView && nextView.shake === true) shakeOnEdit();
      }
    },
    retire: function () {
      cancel();
      if (painter) { try { painter.release(); } catch (error) {} }
      try { heroCamera(HERO_ZOOM); } catch (error) {}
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

(function () {
  "use strict";
  // ESC menu: rows are generated statically; this binds them to the settings, publishes, and keeps fold, search and
  // page state local.
  /** @type {Panel | null} */ var activeRoot = null;
  /** @type {number | null} */ var pending = null;
  var generation = 0;
  var retryCount = 0;
  /** @type {Loose} */ var config = null;
  /** @type {Loose} */ var contractRef = null;
  // heroKeys: upper-case hero name or name token -> hero key (matched against the HUD name label); heroByKey: hero key -> contract hero record.
  var heroKeys = Object.create(null), heroByKey = Object.create(null);
  var rowCells = new Map();
  var /** @type {Loose} */ effectiveSettings = null, lastPublishedRevision = -1;
  var ABILITY_SLOTS = 4, MAX_TIER = 3, SIDES = ["enemy", "ally"], UNDO_LIMIT = 40, THRESHOLD_GAP = 1;
  // A new world bar draws the stock look until its request is answered, so answers wait at most 100 ms.
  var GESTURE_PUBLISH_MS = 50, ANSWER_THROTTLE_MS = 100;
  // One value per ability slot: ABILITY_SLOTS and MAX_TIER must equal codec RECORD slotRange[1] and tierRange[1].
  function slotArray(value) { var slots = []; for (var i = 0; i < ABILITY_SLOTS; i++) slots.push(value); return slots; }
  var tiers = slotArray(-1), requiredSlots = slotArray(false), ruleRows = {};
  var /** @type {Panel | null} */ signature = null, /** @type {Panel | null} */ abilityOwner = null, /** @type {Array<Panel | null>} */ abilityPanels = slotArray(null);
  // HPV3_DEBUG var matchedRules = "";
  var panels = Object.create(null);
  var hueThumbs = Object.create(null);
  var bound = Object.create(null);
  var ready = false;
  // HPV3_DEBUG var lastMissing = "";
  /** @type {Loose} */ var handlerId = null;
  var pageIndex = -1;
  var syncing = false;
  /** @type {Panel | null} */ var storeRoot = null;
  var codeStatusWrites = 0;
  var codeStatusText = "";
  var saveResetAvailable = false;
  /** @type {Loose} */ var searchWords = null;
  var publisherEpoch = "";
  /** @type {number | null} */ var answerJob = null;
  /** @type {number | null} */ var publishJob = null;
  /** @type {number | null} */ var loadFallback = null;
  var publicationResolved = false;
  var lastPublishedAt = -Infinity;
  var retired = false;
  var supporterOpenCount = 0;
  /** @type {Loose} */ var inherited = null;
  // Strings are immutable snapshots: later edits cannot alias an Undo record.
  /** @type {Loose} */ var conditionDraft = null;
  var conditionImages = [];
  var history = [];
  /** @type {Loose} */ var gesture = null;
  /** @type {Loose} */ var picker = null;
  var pickerSeeding = false;
  /** @type {Panel | null} */ var nativeHex = null;
  /** @type {Panel | null} */ var nativeBound = null;
  /** @type {string | null} */ var resetPage = null;
  var deletePreset = "";
  /** @type {Loose} */ var bundleReplacement = null;
  // Record limits and the reserved baked id: the codec owns them; read when used.
  function limits() { return $.HPColorsV3Codec.RECORD; }
  // Literal copy of codec RECORD.reservedPresetId: tests boot the menu without the codec.
  var DEFAULT_PRESET_ID = "baked_default", DEFAULT_PRESET_NAME = "Rewrite Default";
  var UNUSABLE_CODE = "That code holds settings this version cannot use.";
  // Outbound addresses: the hosted supporters strip (its page, opened inside the menu) and the donation page.
  var LINKS = { supporters: "https://hantu-raya.github.io/hp-colors-preset-builder/supporters-strip-v3/", donate: "https://ko-fi.com/hantuaraya" };
  var selectedPresetId = DEFAULT_PRESET_ID, presetTiles = [], librarySignature = "", selectedName = "", tileSerial = 0;
  var heroPicker = "", heroTiles = [];
  var revealPresetId = "";
  var routedKey = "";
  var routePending = false;
  var identity = { generation: 0, epoch: 0, job: /** @type {number | null} */ (null), phase: "", hero: "", candidate: "", samples: 0,
    root: /** @type {Panel | null} */ (null), hud: /** @type {Panel | null} */ (null), topBar: /** @type {Panel | null} */ (null), clock: /** @type {Panel | null} */ (null), card: /** @type {Panel | null} */ (null), label: /** @type {Panel | null} */ (null), discoverAt: 0 };
  // SHOW BOUNDS: session view state sent beside the settings, never saved, coded or undone; kept on the top panel, so
  // a reloaded menu keeps it until the game restarts.
  var BOUNDS_ATTR = "hpv3_show_bounds";
  var showBounds = false;
  // The side shown (JS mirror of the HPC3SideAlly class on the host; written beside the class in selectSide, read here).
  var shownSide = "enemy";
  // COLORBLIND VIEW drives the game's full-screen convars (one weight per type): not archived, 0 each game, no
  // read-back. Kept on the top panel and saved in the bundle (never in codes or presets), resent once per game.
  var COLORBLIND_TYPES = ["Protanopia", "Deuteranopia", "Tritanopia"];
  var COLORBLIND_ATTR = "hpv3_colorblind_", COLORBLIND_SESSION_ATTR = "hpv3_colorblind_session";
  var colorblind = {};
  // The own bottom-HUD bar (hp_colors_v3_hud.js).
  var hudPainter = $.HPColorsV3Hud.create({
    root: function () { return activeRoot; },
    hero: function () { return identity.hero; }
  });

  // Reinclusion: the previous instance must stop publishing and retrying, or a queued answer would rebroadcast a
  // retired epoch. Its settings carry over.
  var previous = $.HPColorsMenuPublisher;
  if (previous && typeof previous.retire === "function") {
    try { inherited = previous.retire(); } catch (error) { inherited = null; }
  }
  $.HPColorsMenuPublisher = {
    retire: function () {
      retired = true;
      generation++;
      stopIdentityWatch();
      previewOpen(false);
      setSupporterStripOpen(false);
      // The next instance starts without any of their state, so it would never close these.
      DIALOGS.forEach(function (entry) { if (entry.forget) leaveDialog(entry.panel, "", false); });
      stopUpdateCheck(); resetEscapeWatch();
      endNewsFlash(); newsNav++;
      if (pending) $.CancelScheduled(pending);
      if (answerJob) $.CancelScheduled(answerJob);
      if (publishJob) $.CancelScheduled(publishJob);
      if (loadFallback) $.CancelScheduled(loadFallback);
      hudPainter.retire();
      publishJob = null; loadFallback = null;
      pending = null; answerJob = null;
      if (handlerId !== null) {
        try { $.UnregisterForUnhandledEvent("ClientUI_FireOutput", handlerId); } catch (error) { /* Context already gone. */ }
        handlerId = null;
      }
      return config ? { settings: clone(config.settings), rules: clone(config.rules), routedKey: routedKey, newsSession: Object.keys(newsSession) } : null;
    },
  };

  /** @type {PanelGuard} */ function valid(panel) {
    try { return !!panel && panel.IsValid(); } catch (error) { return false; }
  }
  function clone(value) {
    if (jsonSkipped(value)) return JSON.parse(JSON.stringify(value));
    // Too deep to recurse: the text round trip decides.
    try { return copyJson(value); } catch (error) { if (error instanceof RangeError) return JSON.parse(JSON.stringify(value)); throw error; }
  }
  // JSON round-trip copy/compare without the text (flat settings maps copy key by key); sameJson(a, b) iff the JSON
  // texts are equal. OBJECT_PROTO/ARRAY_PROTO: the prototypes JSON.parse hands out (another realm's may differ).
  var OBJECT_PROTO = Object.getPrototypeOf(JSON.parse("{}")), ARRAY_PROTO = Object.getPrototypeOf(JSON.parse("[]"));
  var LITERAL_OBJECT = Object.getPrototypeOf({}), LITERAL_ARRAY = Object.getPrototypeOf([]);
  function jsonSkipped(item) { var kind = typeof item; return kind === "undefined" || kind === "function" || kind === "symbol"; }
  function copyJson(value) {
    if (value === null || typeof value !== "object") return typeof value === "number" ? (isFinite(value) ? value || 0 : null) : value;
    var out, item, key, i;
    if (Array.isArray(value)) {
      out = [];
      if (ARRAY_PROTO !== LITERAL_ARRAY) Object.setPrototypeOf(out, ARRAY_PROTO);
      for (i = 0; i < value.length; i++) out[i] = jsonSkipped(value[i]) ? null : copyJson(value[i]);
      return out;
    }
    out = OBJECT_PROTO === LITERAL_OBJECT ? {} : Object.create(OBJECT_PROTO);
    var keys = Object.keys(value);
    for (i = 0; i < keys.length; i++) {
      key = keys[i]; item = value[key];
      if (jsonSkipped(item)) continue;
      if (key === "__proto__") Object.defineProperty(out, key, { value: copyJson(item), writable: true, enumerable: true, configurable: true });
      else out[key] = copyJson(item);
    }
    return out;
  }
  function sameJson(a, b) {
    if (a === b) return true;
    var aObject = a !== null && typeof a === "object", bObject = b !== null && typeof b === "object";
    if (!aObject || !bObject) {
      if (aObject || bObject) return false;
      return (typeof a === "number" && !isFinite(a) ? null : a) === (typeof b === "number" && !isFinite(b) ? null : b);
    }
    var aArray = Array.isArray(a);
    if (aArray !== Array.isArray(b)) return false;
    var i, j, aKeys, bKeys;
    if (aArray) {
      if (a.length !== b.length) return false;
      for (i = 0; i < a.length; i++) if (!sameJson(jsonSkipped(a[i]) ? null : a[i], jsonSkipped(b[i]) ? null : b[i])) return false;
      return true;
    }
    aKeys = Object.keys(a); bKeys = Object.keys(b); j = 0;
    for (i = 0; i < aKeys.length; i++) {
      if (jsonSkipped(a[aKeys[i]])) continue;
      while (j < bKeys.length && jsonSkipped(b[bKeys[j]])) j++;
      if (j >= bKeys.length || bKeys[j] !== aKeys[i] || !sameJson(a[aKeys[i]], b[bKeys[j]])) return false;
      j++;
    }
    while (j < bKeys.length && jsonSkipped(b[bKeys[j]])) j++;
    return j === bKeys.length;
  }
  function sameJsonSafe(a, b) {
    try { return sameJson(a, b); } catch (error) { if (error instanceof RangeError) return JSON.stringify(a) === JSON.stringify(b); throw error; }
  }
  function valuesFor(settings, row) { return row.side === "shared" ? settings.shared : settings.side[row.side]; }
  // `booting`: only inside boot's synchronous bind/sync pass, over just-collected panels, is validity not rechecked.
  var booting = false;
  function panel(id) { var found = panels[id]; return booting ? found || null : valid(found) ? found : null; }
  function store() { var value = $.HPColorsV3Store; return value && typeof value === "object" ? value : null; }
  // The applied preset is the store's; the menu keeps no copy.
  function applied() {
    var target = store();
    return target && typeof target.getApplied === "function" ? target.getApplied() : { id: "", mapped: false };
  }
  // The store when it is present, hydrated and (when named) has `method`; partial fake stores in tests rely on the guards.
  function storeReady(method) {
    var target = store();
    return target && (!method || typeof target[method] === "function") && typeof target.isHydrated === "function" && target.isHydrated() ? target : null;
  }
  function trigger(target, className) {
    if (!valid(target)) return;
    if (typeof target.TriggerClass === "function") { target.TriggerClass(className); return; }
    var token = generation, repeated = target.BHasClass(className);
    target.RemoveClass(className);
    if (!repeated) target.AddClass(className);
    else $.Schedule(0, function () { if (!retired && token === generation && valid(target)) target.AddClass(className); });
  }
  function mark(id, name, value) {
    var target = panel(id);
    if (target && target.BHasClass(name) !== value) target.SetHasClass(name, value);
  }
  function scrollTo(target) {
    if (valid(target) && typeof target.ScrollParentToMakePanelFit === "function") {
      try { target.ScrollParentToMakePanelFit(1, false); } catch (error) { /* Optional native scrolling. */ }
    }
  }
  function tooltip(target, text, uncached) {
    if (!valid(target)) return;
    if (!uncached) {
      var key = target.id + "\ntooltip";
      if (bound[key] === target) return;
      bound[key] = target;
    }
    target.SetPanelEvent("onmouseover", function () { $.DispatchEvent("UIShowTextTooltip", target, typeof text === "function" ? text() : text); });
    target.SetPanelEvent("onfocus", function () { $.DispatchEvent("UIShowTextTooltip", target, typeof text === "function" ? text() : text); });
    target.SetPanelEvent("onmouseout", function () { $.DispatchEvent("UIHideTextTooltip", target); });
    target.SetPanelEvent("onblur", function () { $.DispatchEvent("UIHideTextTooltip", target); });
  }
  function passive(type, parent, id, className, text) {
    var child = $.CreatePanel(type, parent, id); child.hittest = false;
    if (className) child.AddClass(className);
    if (text !== undefined) child.text = text;
    return child;
  }
  // Preview bar: its own script. Calls are guarded and failures swallowed: the preview is optional.
  function previewApi() { return $.HPColorsV3Preview || null; }
  function previewAttach(root, initial) {
    var target = previewApi();
    try { return !!target && typeof target.attach === "function" && target.attach(root, initial, function (id) { return panels[id]; }); } catch (error) { return false; }
  }
  function previewOpen(open) {
    var target = previewApi();
    try { if (target) { if (open) target.open(); else target.close(); } } catch (error) { /* Optional chrome. */ }
  }
  function previewSetPage(name) {
    var target = previewApi();
    try { if (target) target.setPage(name); } catch (error) { /* Optional chrome. */ }
  }
  function previewSetSide(name) {
    var target = previewApi();
    try { if (target) target.setSide(name); } catch (error) { /* Optional chrome. */ }
  }
  // `shake` marks an explicit menu edit: the sample shakes after the repaint.
  function previewSetSettings(shake) {
    var target = previewApi();
    try { if (target) target.setSettings(effectiveSettings, { showBounds: showBounds, shake: shake }); } catch (error) { /* Optional chrome. */ }
  }
  function syncPreview() {
    if (!previewAttach(host(), effectiveSettings)) return;
    previewSetPage(contractRef.menu.pages[pageIndex].name);
    previewSetSide(shownSide);
    previewSetSettings(false);
    if (menuIsOpen()) previewOpen(true);
  }

  function publish() {
    if (!config || retired) return;
    // The preview is local: it follows edits while the save load still holds publication back.
    if (!publicationResolved) { if (ready) previewSetSettings(false); return; }
    if (lastPublishedRevision === config.revision) return;
    send();
    if (ready) previewSetSettings(false);
    hudPainter.show(effectiveSettings.shared);
  }
  // The Escape-menu context has no GameUI global, so publishing is event-only. showBounds is added only while on, so the
  // default message is exactly the settings envelope.
  function send() {
    var packed = contractRef.pack(effectiveSettings);
    var message = { magic: config.magic, epoch: config.epoch, revision: config.revision, layout: packed.layout, changed: packed.changed };
    if (showBounds) message.showBounds = true;
    $.DispatchEvent("ClientUI_FireOutput", JSON.stringify(message));
    lastPublishedRevision = config.revision;
    lastPublishedAt = Date.now();
  }
  // Answers to a world request: the same revision again needs no preview or HUD repaint.
  function resend() {
    if (lastPublishedRevision === config.revision) send();
    else publish();
  }
  function resolvePublication() {
    if (retired || !config) return;
    if (loadFallback) $.CancelScheduled(loadFallback);
    loadFallback = null;
    publicationResolved = true;
    publish();
  }
  function cancelGesturePublish() {
    if (publishJob) $.CancelScheduled(publishJob);
    publishJob = null;
  }
  function gesturePublish() {
    if (!publicationResolved || publishJob) return;
    var remaining = GESTURE_PUBLISH_MS - (Date.now() - lastPublishedAt);
    if (remaining <= 0) { publish(); return; }
    var token = generation;
    publishJob = $.Schedule(remaining / 1000, function () {
      publishJob = null;
      if (!retired && token === generation && gesture && valid(activeRoot)) publish();
    });
  }
  function answer(raw) {
    if (retired || !publicationResolved || !valid(activeRoot) || !config || typeof raw !== "string" || raw.length > 512 || raw.indexOf("HPV3_CONFIG_REQUEST") < 0) return;
    try {
      var request = JSON.parse(raw);
      if (request.magic !== "HPV3_CONFIG_REQUEST" || typeof request.epoch !== "string" || request.epoch.length > 128 ||
          !Number.isSafeInteger(request.revision) || request.revision < -1 ||
          (request.epoch === config.epoch && request.revision >= config.revision)) return;
      var remaining = ANSWER_THROTTLE_MS - (Date.now() - lastPublishedAt);
      if (remaining <= 0) {
        if (answerJob) $.CancelScheduled(answerJob);
        answerJob = null;
        resend();
      } else if (!answerJob) {
        var token = generation;
        answerJob = $.Schedule(remaining / 1000, function () {
          answerJob = null;
          if (!retired && token === generation && valid(activeRoot)) resend();
        });
      }
    } catch (error) { /* Unrelated or malformed world event. */ }
  }
  function resolveEffective() {
    var next = copyJson(config.settings);
    // HPV3_DEBUG var matched = [], unmatched = [];
    Object.keys(config.rules).forEach(function (cell) {
      var row = ruleRows[cell], rule = config.rules[cell];
      if (!row) return;
      if (tiers[rule.slot - 1] >= rule.minTier) valuesFor(next, row)[row.key] = rule.value;
      // HPV3_DEBUG (tiers[rule.slot - 1] >= rule.minTier ? matched : unmatched).push(cell);
    });
    // Independently valid threshold rules may cross; preserve the same low < high invariant.
    next.shared.lowThreshold = Math.min(next.shared.lowThreshold, next.shared.highThreshold - THRESHOLD_GAP);
    // HPV3_DEBUG var observation = matched.join(",") + "|" + unmatched.join(",");
    // HPV3_DEBUG if (observation !== matchedRules) { matchedRules = observation; $.Msg("[HPV3] rules matched " + matched.join(",") + " unmatched " + unmatched.join(",")); };
    if (sameJsonSafe(next, effectiveSettings)) return false;
    if (effectiveSettings !== null) config.revision++;
    effectiveSettings = next;
    return true;
  }
  function replace(settings, rules) {
    config.settings = settings;
    if (rules !== undefined) config.rules = clone(rules);
    syncNavDots();
    var required = slotArray(false);
    Object.keys(config.rules).forEach(function (cell) { required[config.rules[cell].slot - 1] = true; });
    required.forEach(function (needed, index) { if (!needed || !requiredSlots[index]) tiers[index] = -1; });
    requiredSlots = required;
    resolveEffective();
  }
  // The ability signature panels are gone or stale: forget them so the next sample looks them up again.
  function deadSignature() { signature = null; abilityOwner = null; abilityPanels = slotArray(null); }
  function clearTiers() {
    // HPV3_DEBUG var changed = tiers.some(function (tier) { return tier !== -1; });
    tiers = slotArray(-1);
    // HPV3_DEBUG if (changed) $.Msg("[HPV3] tiers " + tiers.join(","));
    deadSignature();
    if (config && resolveEffective()) publish();
    syncAbilitySlots();
  }
  function sampleTiers() {
    // While the condition dialog is open, every slot is read so the HUD-style outlines show live tiers.
    var wanted = conditionDraft ? slotArray(true) : requiredSlots;
    if (!wanted.some(Boolean)) return;
    var next = slotArray(-1);
    if (identity.phase === "active" && !identityClasses()("spec_mode")) {
      if (!valid(signature)) {
        signature = (validOnce(identity.hud) ? identity.hud : /** @type {Panel} */ (identity.root)).FindChildTraverse("hud_signature");
        abilityOwner = null; abilityPanels = slotArray(null);
      }
      if (!valid(abilityOwner) || !valid(signature) || abilityOwner.GetParent() !== signature) {
        abilityOwner = valid(signature) ? signature.FindChildTraverse("abilities") : null;
        abilityPanels = slotArray(null);
      }
      wanted.forEach(function (needed, index) {
        if (!needed) return;
        var slot = abilityPanels[index];
        if (!valid(slot) || slot.GetParent() !== abilityOwner) {
          slot = valid(abilityOwner) ? abilityOwner.FindChild("slot_signature_" + (index + 1)) : null;
          abilityPanels[index] = slot;
        }
        if (valid(slot)) for (var tier = MAX_TIER; tier >= 0; tier--) if (slot.BHasClass("Tier" + tier)) { next[index] = tier; break; }
      });
    }
    if (JSON.stringify(next) === JSON.stringify(tiers)) return;
    tiers = next;
    syncAbilitySlots();
    // HPV3_DEBUG $.Msg("[HPV3] tiers " + tiers.join(","));
    if (resolveEffective()) publish();
  }
  function notifyStore() {
    var target = store();
    if (!target || typeof target.commit !== "function") return;
    try { target.commit(config); } catch (error) {
      // HPV3_DEBUG $.Msg("[HPV3] store commit failed: " + error);
    }
  }

  // SHOW BOUNDS: a view toggle, not a setting (no Undo, no store commit); walks at most 32 parents to the top panel.
  function topPanel() {
    /** @type {Panel | null} */ var top = null;
    for (var node = activeRoot, depth = 0; valid(node) && depth < 32; depth++) { top = node; node = node.GetParent(); }
    return top;
  }
  function syncBounds() {
    if (panel("HPColorsShowBoundsToggle")) panel("HPColorsShowBoundsToggle").SetHasClass("Checked", showBounds);
  }
  function toggleBounds() {
    // Nothing toggles before the first publication (a cold load is still pending).
    if (retired || !config || !publicationResolved) return;
    showBounds = !showBounds;
    var top = topPanel();
    if (top) top.SetAttributeString(BOUNDS_ATTR, showBounds ? "1" : "0");
    syncBounds();
    replace(config.settings); // Monotonic revision only; the settings and their history are untouched.
    config.revision++;
    publish();
  }
  // ---- COLORBLIND VIEW: game commands, not settings (no publication or Undo entry; saved as bundle metadata) ----
  function syncColorblind() {
    COLORBLIND_TYPES.forEach(function (type) {
      var toggle = panel("HPColorsColorblind" + type + "Toggle");
      if (toggle) toggle.SetHasClass("Checked", colorblind[type] === true);
    });
  }
  function readColorblind() {
    var top = topPanel();
    COLORBLIND_TYPES.forEach(function (type) {
      colorblind[type] = !!top && top.GetAttributeString(COLORBLIND_ATTR + type.toLowerCase(), "") === "1";
    });
  }
  // The saved list holds known lowercase type names only; anything else is ignored, not trusted.
  function savedColorblind(bundle) {
    var saved = bundle && bundle.colorblind, result = {};
    if (Array.isArray(saved) && saved.length <= 8) COLORBLIND_TYPES.forEach(function (type) {
      if (saved.indexOf(type.toLowerCase()) >= 0) result[type] = true;
    });
    return result;
  }
  function colorblindList(state) {
    return COLORBLIND_TYPES.filter(function (type) { return state[type] === true; }).map(function (type) { return type.toLowerCase(); });
  }
  function saveColorblind() {
    var target = retired ? null : storeReady("replaceBundle");
    if (retired || !target || typeof target.canEditPresets === "function" && !target.canEditPresets()) return;
    var bundle = presetBundle(), list = colorblindList(colorblind);
    if (JSON.stringify(bundle.colorblind) === JSON.stringify(list.length ? list : undefined)) return;
    if (list.length) bundle.colorblind = list; else delete bundle.colorblind;
    try { target.replaceBundle(bundle); } catch (error) {
      // HPV3_DEBUG $.Msg("[HPV3] colorblind save refused: " + error);
    }
  }
  function sendColorblind(type, next) {
    var command = "r_colorblindsim_fullscreen_weight_" + type.toLowerCase() + (next ? " 1" : " 0");
    try { $.DispatchEvent("CitadelConCommand", command); } catch (error) {
      // HPV3_DEBUG $.Msg("[HPV3] colorblind command refused: " + command + " " + error);
      return false;
    }
    // HPV3_DEBUG $.Msg("[HPV3] colorblind command " + command);
    colorblind[type] = next;
    var top = topPanel();
    if (top) {
      top.SetAttributeString(COLORBLIND_ATTR + type.toLowerCase(), next ? "1" : "0");
      top.SetAttributeString(COLORBLIND_SESSION_ATTR, "1");
    }
    return true;
  }
  function toggleColorblind(type) {
    if (retired || !sendColorblind(type, colorblind[type] !== true)) return;
    syncColorblind();
    saveColorblind();
  }
  // The first load in a game sends the saved types; a game that already has a choice keeps it and saves it if new.
  function restoreColorblind() {
    var top = topPanel();
    if (retired || !top) return;
    var saved = savedColorblind(presetBundle());
    if (top.GetAttributeString(COLORBLIND_SESSION_ATTR, "") === "1") {
      if (colorblindList(saved).join() === colorblindList(colorblind).join()) return;
      // The load is still finishing here and refuses bundle writes; save on the next frame.
      var token = generation;
      $.Schedule(0, function () { if (!retired && token === generation) saveColorblind(); });
      return;
    }
    top.SetAttributeString(COLORBLIND_SESSION_ATTR, "1");
    COLORBLIND_TYPES.forEach(function (type) { if (saved[type] && colorblind[type] !== true) sendColorblind(type, true); });
    syncColorblind();
  }
  function bindColorblind(type) {
    var id = "HPColorsColorblind" + type + "Toggle", target = panel(id);
    // A reloaded menu replaces the switches; an old panel must never send a command.
    on(id, "onactivate", function () { if (panel(id) === target) toggleColorblind(type); });
  }

  // ==== Identity: game-HUD scraper. Identity, HudPainter and ShieldLane touch no menu panel. retire() keeps inline ====
  // styles; the next context recovers them (hpc3_legacy_shield: "1" owned, "2" released).
  function stopIdentityWatch() {
    identity.generation++;
    if (identity.job) $.CancelScheduled(identity.job);
    identity.job = null;
  }
  function clearIdentityRefs() {
    identity.hud = null; identity.topBar = null; identity.clock = null; identity.card = null; identity.label = null;
    identity.discoverAt = 0;
    deadSignature();
  }
  // Within one identity poll (synchronous) a panel proven valid is not asked again; the memo empties when it ends.
  var inPoll = false, vSeen = [];
  /** @type {PanelGuard} */ function validOnce(candidate) {
    if (!inPoll) return valid(candidate);
    if (!candidate) return false;
    for (var i = 0; i < vSeen.length; i++) if (vSeen[i] === candidate) return true;
    if (!valid(candidate)) return false;
    vSeen.push(candidate);
    return true;
  }
  function identityRefs() {
    var root = topPanel();
    if (identity.root !== root) { identity.root = root; clearIdentityRefs(); }
    if (!validOnce(root)) return false;
    if ((!validOnce(identity.hud) || !validOnce(identity.topBar)) && Date.now() >= identity.discoverAt) {
      if (!validOnce(identity.hud)) identity.hud = root.id === "Hud" ? root : root.FindChildTraverse("Hud");
      if (!validOnce(identity.topBar)) {
        identity.topBar = (validOnce(identity.hud) ? identity.hud : root).FindChildTraverse("TopBar");
        identity.clock = null; identity.card = null; identity.label = null;
      }
      identity.discoverAt = Date.now() + 5000;
    }
    return true;
  }
  function identityClasses() {
    var root = validOnce(identity.root) ? identity.root : null;
    var second = identity.hud !== root && validOnce(identity.hud) ? identity.hud : null;
    return function (name) { return !!(root && root.BHasClass(name) || second && second.BHasClass(name)); };
  }
  function identityPhase() {
    var identityClass = identityClasses();
    if (identityClass("connectedToHideout")) return "hideout";
    if (identityClass("GameStatePostGame") || identityClass("GameStatePostGamePlayOfTheGame")) return "postgame";
    if (identityClass("GameStatePreGame") || identityClass("GameStatePreGameWait") || identityClass("GameStatePreGameHeroDraft")) return "lobby";
    if (validOnce(identity.topBar) && !validOnce(identity.clock)) {
      identity.clock = identity.topBar.FindChildTraverse("GameTime");
      if (!validOnce(identity.clock)) identity.clock = identity.topBar.FindChildrenWithClassTraverse("GameTime")[0];
    }
    var text = validOnce(identity.clock) ? String(identity.clock.text || "").trim() : "";
    var negative = text.charAt(0) === "-";
    if (negative) text = text.slice(1);
    var parts = text.split(":"), seconds = 0;
    if (parts.length < 2 || parts.length > 3) return "transitioning";
    for (var i = 0; i < parts.length; i++) {
      if (!/^\d+$/.test(parts[i])) return "transitioning";
      seconds = seconds * 60 + Number(parts[i]);
    }
    return !negative || seconds === 0 ? "active" : "transitioning";
  }
  function localHero() {
    if (!validOnce(identity.topBar)) return "";
    if (!validOnce(identity.card) || !identity.card.BHasClass("LocalPlayer") || !validOnce(identity.label)) {
      identity.card = null; identity.label = null;
      var cards = identity.topBar.FindChildrenWithClassTraverse("LocalPlayer");
      for (var i = 0; i < cards.length; i++) {
        var container = cards[i].FindChildTraverse("PlayerNameNWContainer");
        var labels = valid(container) ? container.FindChildrenWithClassTraverse("HeroName") : [];
        if (!valid(labels[0])) continue;
        identity.card = cards[i]; identity.label = labels[0]; break;
      }
    }
    var text = validOnce(identity.label) ? String(identity.label.text || "").trim().replace(/\s+/g, " ").toUpperCase() : "";
    return heroKeys[text] || "";
  }
  var /** @type {string | null} */ shownIdentity = null, /** @type {Object | null} */ shownIdentityPanels = null;
  function renderIdentity() {
    var text = identity.phase === "hideout" ? "IN HIDEOUT" : identity.hero ? identity.hero : identity.candidate ? "DETECTING HERO" : "NO HERO DETECTED";
    if (identity.hero && identity.phase !== "hideout") {
      var known = heroByKey[identity.hero]; if (known) text = known.name.toUpperCase();
    }
    // The text last written to the label (nothing else writes it); the label is looked up again when the panels
    // are collected anew (`panels` is replaced then).
    if (shownIdentity !== text || shownIdentityPanels !== panels) {
      var label = panel("HPColorsHeroIdentityLabel");
      if (label && label.text !== text) label.text = text;
      if (label) { shownIdentity = text; shownIdentityPanels = panels; }
    }
    syncAbilitySlots();
  }
  // Routing waits while a gesture, picker, condition editor or confirm dialog is open; closers call resumeHeroRoute().
  function heroRouteBlocked() { return !!gesture || DIALOGS.some(function (entry) { return entry.holdsRoute && dialogOpen(entry); }); }
  function applyHeroRoute(watch, epoch) {
    if (retired || watch !== identity.generation || epoch !== identity.epoch || !publicationResolved) return;
    if (heroRouteBlocked()) { routePending = true; return; }
    routePending = false;
    if (identity.phase !== "hideout" && (identity.phase !== "active" || !identity.hero)) return;
    var target = storeReady();
    if (!target) return;
    // The route alone decides whether to act: the 1 s watch never copies the preset library for nothing.
    var route = typeof target.getRoute === "function" ? target.getRoute() : presetBundle(), map = route.heroPresets || {};
    var mapped = identity.phase === "active" && Object.prototype.hasOwnProperty.call(map, identity.hero);
    var id = mapped ? map[identity.hero] : route.heroDefault || null;
    var now = applied();
    if (id === null && now.mapped) id = DEFAULT_PRESET_ID;
    // A route fires once per hero, phase or route target, so a preset applied by hand (Default included) stays until one
    // of those changes.
    var key = identity.phase + "\u0001" + identity.hero + "\u0001" + (id || "");
    if (key === routedKey) return;
    // A store that refuses preset edits refuses every route: ask again next sample without copying the library.
    if (typeof target.canEditPresets === "function" && !target.canEditPresets()) return;
    // Applying rewrites the fields, half-typed text included: the watch asks again until the focus leaves.
    if (id !== null && id !== now.id && menuIsOpen() && textEntryFocused()) return;
    routedKey = key;
    if (id === null || id === now.id) {
      // HPV3_DEBUG if (applyHeroRoute.skipped !== (id || "none")) $.Msg("[HPV3] route skipped " + (applyHeroRoute.skipped = id || "none"));
      return;
    }
    var preset = id === DEFAULT_PRESET_ID ? { id: id, settings: contractRef.defaults } :
      presetBundle().presets.filter(function (item) { return item.id === id; })[0];
    if (!preset) return;
    try {
      target.applyPreset(preset, true, mapped);
      // HPV3_DEBUG applyHeroRoute.skipped = null; $.Msg("[HPV3] route applied " + id);
    } catch (error) {
      routedKey = ""; // retried on the next sample
      // HPV3_DEBUG $.Msg("[HPV3] route refused: " + error);
    }
  }
  function resumeHeroRoute() {
    if (!routePending || heroRouteBlocked()) return;
    var watch = identity.generation, epoch = identity.epoch;
    routePending = false;
    $.Schedule(0, function () { applyHeroRoute(watch, epoch); });
  }
  function scheduleIdentity(watch, epoch, delay) {
    if (retired || watch !== identity.generation || epoch !== identity.epoch) return;
    identity.job = $.Schedule(delay, function identityWatch() { pollIdentity(watch, epoch); });
  }
  function pollIdentity(watch, epoch) {
    if (retired || watch !== identity.generation || epoch !== identity.epoch || !valid(activeRoot)) return;
    identity.job = null;
    inPoll = true; vSeen.length = 0;
    try {
      identityRefs();
      watchEscape();
      var phase = identityPhase(), heroChanged = false;
      if (phase !== identity.phase) {
        // A new phase routes again, even to the same hero and preset; the first phase after boot keeps the inherited key.
        if (identity.phase) routedKey = "";
        identity.phase = phase; identity.epoch++; identity.candidate = ""; identity.samples = 0;
        clearTiers();
        if (phase !== "active") identity.hero = "";
        clearIdentityRefs();
        // HPV3_DEBUG $.Msg("[HPV3] lifecycle " + phase + " epoch " + identity.epoch);
        renderIdentity();
        applyHeroRoute(watch, identity.epoch);
        scheduleIdentity(watch, identity.epoch, 0);
        return;
      }
      if (phase === "active") {
        var hero = localHero();
        if (hero !== identity.candidate) { identity.candidate = hero; identity.samples = 1; }
        else identity.samples++;
        if (identity.samples >= 2 && identity.hero !== hero) {
          identity.hero = hero;
          clearTiers();
          heroChanged = true;
          // HPV3_DEBUG $.Msg("[HPV3] hero " + (hero || "cleared"));
        }
      }
      renderIdentity();
      applyHeroRoute(watch, epoch);
      if (!heroChanged) sampleTiers();
    } catch (error) {
      clearIdentityRefs();
      // HPV3_DEBUG $.Msg("[HPV3] identity unavailable: " + error);
    } finally { inPoll = false; vSeen.length = 0; }
    scheduleIdentity(watch, epoch, identity.phase === "active" || identity.phase === "transitioning" ? 1 : 5);
  }
  function startIdentityWatch() {
    stopIdentityWatch();
    identity.epoch++; identity.phase = ""; identity.hero = ""; identity.candidate = ""; identity.samples = 0;
    clearTiers();
    clearIdentityRefs();
    scheduleIdentity(identity.generation, identity.epoch, 0);
  }

  // ---- Value normalisation (schema bounds/step; thresholds keep low < high) ----
  function decimals(step) { var text = String(step); return text.indexOf(".") < 0 ? 0 : text.length - text.indexOf(".") - 1; }
  // thresholds: the settings whose low/high pair clamps the value, or null for a condition value (no pair).
  function normalizeNumber(row, raw, thresholds) {
    if (raw === null || raw === undefined || !String(raw).trim()) return null;
    var value = Number(raw);
    if (!Number.isFinite(value)) return null;
    var min = row.bounds[0], max = row.bounds[1];
    value = min + Math.round((Math.max(min, Math.min(max, value)) - min) / row.step) * row.step;
    value = Number(Math.min(max, value).toFixed(decimals(row.step)));
    if (row.key === "lowThreshold" && thresholds && thresholds.shared.highThreshold !== undefined) value = Math.min(value, thresholds.shared.highThreshold - THRESHOLD_GAP);
    if (row.key === "highThreshold" && thresholds && thresholds.shared.lowThreshold !== undefined) value = Math.max(value, thresholds.shared.lowThreshold + THRESHOLD_GAP);
    return value;
  }
  function normalizeColor(raw) {
    var text = String(raw === undefined || raw === null ? "" : raw).trim();
    if (text.charAt(0) !== "#") text = "#" + text;
    return /^#[0-9a-f]{6}$/i.test(text) ? text.toUpperCase() : null;
  }
  // Stock colour-slider ramp with black/white end caps; hex/picker values are never quantized.
  /** @type {Array<Loose>} */ var HUE_STOPS = [[0, [0, 0, 0]], [0.08, [255, 0, 0]], [0.22, [255, 255, 0]],
    [0.36, [0, 255, 0]], [0.5, [0, 255, 255]], [0.64, [0, 0, 255]],
    [0.78, [255, 0, 255]], [0.92, [255, 0, 0]], [1, [255, 255, 255]]];
  function hueToHex(t) {
    if (!Number.isFinite(t)) return null;
    t = Math.max(0, Math.min(1, t));
    for (var i = 1; i < HUE_STOPS.length; i++) {
      var a = HUE_STOPS[i - 1], b = HUE_STOPS[i];
      if (t > b[0]) continue;
      var k = (t - a[0]) / (b[0] - a[0]);
      return "#" + a[1].map(function (v, j) {
        var hex = Math.round(v + (b[1][j] - v) * k + 1e-9).toString(16);
        return hex.length < 2 ? "0" + hex : hex;
      }).join("").toUpperCase();
    }
    return "#FFFFFF";
  }
  function hexToHue(hex) {
    var c = [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
    var best = 0, distance = Infinity;
    // Exact projection onto each straight ramp segment.
    for (var i = 1; i < HUE_STOPS.length; i++) {
      var a = HUE_STOPS[i - 1], b = HUE_STOPS[i], dot = 0, length = 0;
      for (var j = 0; j < 3; j++) { var d = b[1][j] - a[1][j]; dot += (c[j] - a[1][j]) * d; length += d * d; }
      var k = Math.max(0, Math.min(1, dot / length)), error = 0;
      for (var n = 0; n < 3; n++) { var delta = c[n] - a[1][n] - (b[1][n] - a[1][n]) * k; error += delta * delta; }
      if (error < distance) { distance = error; best = a[0] + (b[0] - a[0]) * k; }
    }
    return best;
  }

  // ---- Ability conditions: one isolated draft, authored rules share the ordinary history ----
  function cellFor(row) {
    return rowCells.get(row);
  }
  function syncAbilitySlots() {
    if (!conditionDraft) return;
    var hero = heroByKey[identity.hero];
    for (var slot = 1; slot <= ABILITY_SLOTS; slot++) {
      var prefix = "HPColorsConditionSlot" + slot, image = panel(prefix + "Image");
      var path = hero && hero.abilities && hero.abilities[slot - 1] || null;
      var cached = conditionImages[slot - 1];
      if (!cached || cached.panel !== image || cached.path !== path) {
        if (path && image) image.SetImage(path);
        conditionImages[slot - 1] = { panel: image, path: path };
      }
      if (panel(prefix)) {
        panel(prefix).SetHasClass("HasIcon", !!path);
        panel(prefix).SetHasClass("Unavailable", tiers[slot - 1] === -1);
        // Stock tier art shows the required tier on the selected slot and the live tier elsewhere.
        var shown = slot === conditionDraft.rule.slot ? conditionDraft.rule.minTier : tiers[slot - 1];
        for (var tier = 1; tier <= MAX_TIER; tier++) {
          panel(prefix).SetHasClass("ShowTier" + tier, shown === tier);
        }
      }
    }
  }
  function syncCondition() {
    if (!conditionDraft) return;
    var draft = conditionDraft, row = draft.row, rule = draft.rule;
    syncAbilitySlots();
    for (var slot = 1; slot <= ABILITY_SLOTS; slot++) {
      panel("HPColorsConditionSlot" + slot).SetHasClass("Checked", slot === rule.slot);
      setLabel("HPColorsConditionSlot" + slot + "Label", slot === rule.slot ? "TIER " + rule.minTier + "+" : "");
    }
    var ordinary = valuesFor(config.settings, row)[row.key];
    var equal = controlType(row).equal(rule.value, ordinary);
    panel("HPColorsConditionApplyButton").enabled = draft.valid && !equal;
    panel("HPColorsConditionRemoveButton").enabled = !!config.rules[draft.cell];
    panel("HPColorsConditionBooleanToggle").SetHasClass("Checked", rule.value === true);
    if (row.type === "enum") panel("HPColorsConditionOptions").Children().forEach(function (button, index) {
      button.SetHasClass("Checked", row.options[index].value === rule.value);
      // Lowercase "fill" is a stock selector (.SecondaryButton.light.fill); not proven unused, so kept.
      button.SetHasClass("fill", row.options[index].value === rule.value);
    });
    if (row.type === "color") panel("HPColorsConditionSwatch").style.backgroundColor = rule.value;
    setLabel("HPColorsConditionStatus", !draft.valid ? "Enter a valid " + row.type + " value." :
      equal ? "Choose a different value from the ordinary setting." : row.type === "boolean" ? rule.value ? "ON" : "OFF" : "Only Apply changes this rule.");
  }
  function changeCondition(value) {
    if (!conditionDraft || syncing) return;
    conditionDraft.valid = value !== null && contractRef.validateValue(conditionDraft.row, value);
    if (conditionDraft.valid) conditionDraft.rule.value = value;
    syncCondition();
  }
  function readConditionEditor(rejectedCommit) {
    if (!conditionDraft) return;
    var row = conditionDraft.row;
    var type = controlType(row), edited = type.readEditor(row);
    if (edited !== undefined) changeCondition(edited);
    if (rejectedCommit === true && !conditionDraft.valid) trigger(panel(type.field), "HPC3NegativeShake");
  }
  function closeCondition() {
    if (!conditionDraft) return;
    if (picker && picker.owner === CONDITION_PICKER) closePicker(true);
    var row = conditionDraft.row;
    conditionDraft = null;
    leaveDialog("HPColorsConditionDialog", row.conditionId, true);
    resumeHeroRoute();
  }
  function openCondition(row) {
    if (!rowActive(row)) return;
    closeBefore("condition");
    var cell = cellFor(row), rule = config.rules[cell];
    conditionDraft = { row: row, cell: cell, valid: true, rule: rule ? clone(rule) :
      { slot: 1, minTier: 1, value: valuesFor(config.settings, row)[row.key] } };
    setLabel("HPColorsConditionTitle", "CONDITION");
    setLabel("HPColorsConditionSubtitle", ((row.name || row.key) + " · " + row.side).toUpperCase());
    // The editors in CONTROL_TYPES order (boolean, enum, number, color); only the row's own type shows.
    for (var name in CONTROL_TYPES) panel("HPColorsCondition" + CONTROL_TYPES[name].editor).SetHasClass("HPC3Hidden", row.type !== name);
    var options = panel("HPColorsConditionOptions"); options.RemoveAndDeleteChildren();
    if (row.type === "enum") row.options.forEach(function (option, index) {
      var button = $.CreatePanel("Button", options, "HPColorsConditionOption" + index);
      button.AddClass("InputButton"); button.AddClass("Fill"); button.AddClass("HPC3DialogButton"); button.AddClass("HPC3ConditionSlot");
      passive("Panel", passive("Panel", button, "", "Bottom"), "", "Background");
      passive("Panel", passive("Panel", button, "", "Top"), "", "Background");
      passive("Label", passive("Panel", button, "", "Content"), "", "", option.label.toUpperCase());
      button.SetPanelEvent("onactivate", function () { if (!retired && valid(button) && conditionDraft && conditionDraft.row === row) changeCondition(option.value); });
    });
    syncing = true;
    try {
      var value = conditionDraft.rule.value;
      controlType(row).seedEditor(row, value);
    } finally { syncing = false; }
    syncCondition();
    sampleTiers();
    panel("HPColorsConditionDialog").AddClass("Open");
    panel("HPColorsConditionSlot" + conditionDraft.rule.slot).SetFocus();
  }
  function applyCondition(remove) {
    if (!conditionDraft || retired) return;
    if (!remove) {
      readConditionEditor();
      if (!conditionDraft.valid || !panel("HPColorsConditionApplyButton").enabled) return;
    }
    var draft = conditionDraft, rules = clone(config.rules);
    if (remove) delete rules[draft.cell]; else rules[draft.cell] = clone(draft.rule);
    closeCondition();
    editSettings(config.settings, rules);
  }
  function bindConditions() {
    for (var slot = 1; slot <= ABILITY_SLOTS; slot++) (function (number) {
      on("HPColorsConditionSlot" + number, "onactivate", function () {
        if (!conditionDraft) return;
        if (conditionDraft.rule.slot === number) conditionDraft.rule.minTier = conditionDraft.rule.minTier % MAX_TIER + 1;
        else conditionDraft.rule.slot = number;
        syncCondition();
      });
      on("HPColorsConditionSlot" + number, "onmouseover", function () {
        $.DispatchEvent("UIShowTextTooltip", panel("HPColorsConditionSlot" + number),
          "Signature ability " + number + " · Click the selected ability to cycle the required tier.");
      });
      on("HPColorsConditionSlot" + number, "onmouseout", function () { $.DispatchEvent("UIHideTextTooltip", panel("HPColorsConditionSlot" + number)); });
    })(slot);
    on("HPColorsConditionBooleanToggle", "onactivate", function () { if (conditionDraft) changeCondition(!conditionDraft.rule.value); });
    ["ontextentrychange", "ontextentrysubmit", "onblur"].forEach(function (event) {
      on("HPColorsConditionHex", event, function () { readConditionEditor(event !== "ontextentrychange"); });
      on("HPColorsConditionNumberEntry", event, function () {
        if (syncing) return;
        readConditionEditor(event !== "ontextentrychange");
        if (conditionDraft && conditionDraft.valid) {
          syncing = true;
          try { panel("HPColorsConditionNumberSlider").value = conditionDraft.rule.value; } finally { syncing = false; }
        }
      });
    });
    on("HPColorsConditionNumberSlider", "onvaluechanged", function () {
      if (!conditionDraft || syncing) return;
      changeCondition(normalizeNumber(conditionDraft.row, panel("HPColorsConditionNumberSlider").value, null));
      panel("HPColorsConditionNumberEntry").text = String(conditionDraft.rule.value);
    });
    on("HPColorsConditionSwatch", "onactivate", function () {
      readConditionEditor();
      if (conditionDraft && conditionDraft.valid) openPicker(conditionDraft.row, CONDITION_PICKER);
    });
    on("HPColorsConditionApplyButton", "onactivate", function () { applyCondition(false); });
    on("HPColorsConditionRemoveButton", "onactivate", function () { applyCondition(true); });
  }

  // ---- Model -> controls. Per control type: editor = condition editor suffix, field = entry a rejected value shakes ----
  // Last class state written per row/page/group id (only sync, showPage, selectGroup write these), so same-value writes
  // are skipped. Cleared with `panels`; a missing panel is not remembered.
  var shownRow = {};
  function rowClass(id, name, on) {
    var shown = shownRow[id];
    if (shown && shown[name] === on) return;
    var target = panel(id);
    if (!target) return;
    target.SetHasClass(name, on);
    if (!shown) shown = shownRow[id] = {};
    shown[name] = on;
  }
  var CONTROL_TYPES = {
    boolean: {
      editor: "BooleanToggle",
      ids: function (row) { return [row.toggleId, row.resetId, row.conditionId]; },
      sync: function (row, value) {
        rowClass(row.toggleId, "Checked", value === true);
      },
      bind: function (row) {
        on(row.toggleId, "onactivate", function () { commit(row, valuesFor(config.settings, row)[row.key] !== true); });
      }
    },
    enum: {
      editor: "Options",
      ids: function (row) { return [row.resetId, row.conditionId].concat(row.options.map(function (option) { return option.id; })); },
      sync: function (row, value) {
        for (var i = 0; i < row.options.length; i++) {
          rowClass(row.options[i].id, "Selected", row.options[i].value === value);
        }
      },
      bind: function (row) {
        row.options.forEach(function (option) {
          on(option.id, "onactivate", function () { commit(row, option.value); });
        });
      }
    },
    number: {
      editor: "Number",
      ids: function (row) { return [row.sliderId, row.entryId, row.resetId, row.conditionId]; },
      resetValue: function (row) { return normalizeNumber(row, row.default, config.settings); },
      readEditor: function (row) { return normalizeNumber(row, panel("HPColorsConditionNumberEntry").text, null); },
      seedEditor: function (row, value) {
        var slider = panel("HPColorsConditionNumberSlider");
        slider.min = row.bounds[0]; slider.max = row.bounds[1]; slider.increment = row.step; slider.value = value;
        panel("HPColorsConditionNumberEntry").text = String(value);
        setLabel("HPColorsConditionNumberUnit", row.unit.toUpperCase());
      },
      sync: function (row, value) {
        var target = panel(row.entryId); if (target) target.text = String(value);
        target = panel(row.sliderId); if (target) target.value = value;
      },
      bind: function (row) {
        var slider = panel(row.sliderId);
        if (slider && bound[row.sliderId + "\nrange"] !== slider) {
          bound[row.sliderId + "\nrange"] = slider;
          syncing = true;
          try { slider.min = row.bounds[0]; slider.max = row.bounds[1]; slider.increment = row.step; } finally { syncing = false; }
        }
        var entry = function () {
          if (!panel(row.entryId)) return;
          var value = normalizeNumber(row, panel(row.entryId).text, config.settings);
          if (value === null) trigger(panel(row.entryId), "HPC3NegativeShake");
          commit(row, value);
        };
        on(row.entryId, "ontextentrysubmit", entry);
        on(row.entryId, "onblur", entry);
        bindSliderGesture(row, row.sliderId, function () {
          commit(row, normalizeNumber(row, panel(row.sliderId).value, config.settings));
        });
      }
    },
    color: {
      editor: "Color", field: "HPColorsConditionHex",
      ids: function (row) { return [row.hexId, row.hueId, row.swatchId, row.resetId, row.conditionId]; },
      equal: function (a, b) { return normalizeColor(a) === normalizeColor(b); },
      readEditor: function () { return normalizeColor(panel("HPColorsConditionHex").text); },
      seedEditor: function (row, value) { panel("HPColorsConditionHex").text = value; },
      sync: function (row, value, hueEdit) {
        var target = panel(row.hexId); if (target) target.text = value;
        target = panel(row.swatchId); if (target) target.style.backgroundColor = value;
        var hue = panel(row.hueId);
        if (hue) {
          // A hue edit retains its actual ramp position (red occurs at both 80 and 920).
          if (!hueEdit) hue.value = hexToHue(value) * 1000;
          // Native children are not guaranteed to exist at first boot (or in the VM).
          var cached = hueThumbs[row.hueId], thumb;
          if (cached && cached.slider === hue && valid(cached.thumb)) thumb = cached.thumb;
          else {
            thumb = typeof hue.FindChildTraverse === "function" ? hue.FindChildTraverse("SliderThumb") : null;
            if (!valid(thumb)) thumb = null;
            hueThumbs[row.hueId] = { slider: hue, thumb: thumb };
          }
          if (thumb) thumb.style.backgroundColor = value;
        }
      },
      bind: function (row) {
        var hex = function () {
          if (!panel(row.hexId)) return;
          var value = normalizeColor(panel(row.hexId).text);
          if (value === null) trigger(panel(row.hexId), "HPC3NegativeShake");
          commit(row, value);
        };
        on(row.hexId, "ontextentrysubmit", hex);
        on(row.hexId, "onblur", hex);
        on(row.swatchId, "onactivate", function () { openPicker(row, ROW_PICKER); });
        var hue = panel(row.hueId);
        if (hue && bound[row.hueId + "\nrange"] !== hue) {
          bound[row.hueId + "\nrange"] = hue;
          syncing = true;
          try { hue.min = 0; hue.max = 1000; hue.increment = 1; } finally { syncing = false; }
        }
        bindSliderGesture(row, row.hueId, function () {
          commit(row, hueToHex(Number(panel(row.hueId).value) / 1000), true);
        });
      }
    }
  };
  // Members a type leaves out (boolean/enum have no editor to read or seed) default here, once at boot.
  var BASE_TYPE = {
    field: "HPColorsConditionNumberEntry",
    equal: function (a, b) { return a === b; },
    resetValue: function (row) { return row.default; },
    readEditor: function () { return undefined; },
    seedEditor: function () {}
  };
  for (var typeName in CONTROL_TYPES) {
    for (var member in BASE_TYPE) if (!CONTROL_TYPES[typeName][member]) CONTROL_TYPES[typeName][member] = BASE_TYPE[member];
  }
  function controlType(row) { return CONTROL_TYPES[row.type]; }
  function sync(row, hueEdit) {
    if (!config) return;
    var value = valuesFor(config.settings, row)[row.key];
    syncing = true;
    try {
      controlType(row).sync(row, value, hueEdit);
      rowClass(row.rowId, "Changed", value !== row.default);
      // A rule alone also shows the reset control: it is how the rule is removed from a default-valued row.
      rowClass(row.rowId, "Ruled", !!config.rules[cellFor(row)]);
      rowClass(row.conditionId, "Marked", !!config.rules[cellFor(row)]);
    } finally { syncing = false; }
  }
  function syncAll() {
    for (var i = 0; i < contractRef.controls.length; i++) sync(contractRef.controls[i]);
    syncRequirements();
  }
  // ---- Dependent rows: a row whose switch or mode is off greys out and takes no input ----
  // shownActive is what each row last showed; cleared whenever the panels are collected again.
  var requirementRows = {}, requirementKeys = {}, shownActive = {};
  // The rows with a condition and, parallel to them, the ids of the panels each greys.
  var requirementList = [], requirementIds = [];
  // Only the window edition can stand a bar upright; the renderer this menu loads is its own edition's.
  var WINDOW_ONLY = "Window edition only", /** @type {boolean | null} */ uprightDrawn = null;
  function drawsVertical() {
    if (uprightDrawn === null) {
      var renderer = $.HPColorsV3Renderer;
      uprightDrawn = !!(renderer && renderer.pictureOf && renderer.pictureOf(null).canvasMoves);
    }
    return uprightDrawn;
  }
  // The words of every unmet condition for one side; a met switch passes on its own row's missing words.
  function conditionMissing(condition, side) {
    if (condition.any) {
      return condition.any.some(function (inner) { return !conditionMissing(inner, side).length; }) ? [] : [condition.text];
    }
    // The standard edition draws every bar horizontal, whatever a preset says.
    if (condition.key === "hpType" && !drawsVertical()) return condition.is.indexOf("horizontal") >= 0 ? [] : [WINDOW_ONLY];
    var holder = condition.shared ? config.settings.shared : config.settings.side[side];
    var target = requirementRows[condition.key + "|" + (condition.shared ? "shared" : side)];
    function holds(value) {
      return condition.is ? condition.is.indexOf(value) >= 0 : condition.above !== undefined ? value > condition.above : value === true;
    }
    var held = holds(holder ? holder[condition.key] : undefined);
    // HP type picks one of two sets of sliders: an ability rule that switches it must keep both sets editable.
    if (!held && condition.key === "hpType" && target) {
      var rule = config.rules[cellFor(target)];
      held = !!rule && holds(rule.value);
    }
    if (!held) return [condition.text];
    return target ? missing(target) : [];
  }
  // A shared row is usable when either side qualifies, so it reports the side missing the least.
  function missing(row) {
    if (row.key === "hpType" && !drawsVertical()) return [WINDOW_ONLY];
    if (!row.requires || !config) return [];
    /** @type {Loose} */ var best = null;
    (row.side === "shared" ? SIDES : [row.side]).forEach(function (side) {
      var list = [];
      row.requires.forEach(function (condition) {
        conditionMissing(condition, side).forEach(function (text) { if (list.indexOf(text) < 0) list.push(text); });
      });
      if (!best || list.length < best.length) best = list;
    });
    return best;
  }
  function rowActive(row) { return missing(row).length === 0; }
  function rowHelp(row) {
    var list = missing(row);
    if (!list.length) return row.help;
    if (list.indexOf(WINDOW_ONLY) >= 0) return WINDOW_ONLY + ". " + row.help.replace(WINDOW_ONLY + ".", "").trim();
    var text = list.join(" and ");
    return text.charAt(0).toUpperCase() + text.slice(1) + " to change this. " + row.help;
  }
  // Pure settings reads per row; panels are touched only when a row's state changes (or the panels are new).
  function syncRequirements() {
    if (!contractRef || !config) return;
    for (var i = 0; i < requirementList.length; i++) {
      var row = requirementList[i], active = rowActive(row);
      if (shownActive[row.rowId] === active) continue;
      var target = panel(row.rowId);
      if (!target) continue;
      shownActive[row.rowId] = active;
      target.SetHasClass("HPC3RowDisabled", !active);
      var ids = requirementIds[i];
      for (var j = 0; j < ids.length; j++) { var control = panel(ids[j]); if (control) control.enabled = active; }
    }
  }
  // Last HasCond/Changed state per nav dot ("id\nclass"), written only here and cleared with `panels`; a missing dot
  // is not remembered.
  var shownNav = {};
  function markNav(id, name, value) {
    var key = id + "\n" + name;
    if (shownNav[key] === value) return;
    var target = panel(id);
    if (!target) return;
    if (target.BHasClass(name) !== value) target.SetHasClass(name, value);
    shownNav[key] = value;
  }
  function syncNavDots() {
    if (!contractRef || !config) return;
    var pages = {}, changedPages = {}, changedGroups = {};
    Object.keys(config.rules).forEach(function (cell) {
      if (ruleRows[cell]) pages[ruleRows[cell].page] = true;
    });
    // Mutation-only pass over authored settings, never effective conditions or watcher ticks.
    contractRef.controls.forEach(function (row) {
      if (valuesFor(config.settings, row)[row.key] === row.default) return;
      changedPages[row.page] = true;
      changedGroups[row.page + "\n" + row.group] = true;
    });
    contractRef.menu.pages.forEach(function (page) {
      markNav(page.navId, "HasCond", pages[page.name] === true);
      markNav(page.navId, "Changed", changedPages[page.name] === true);
    });
    contractRef.menu.groups.forEach(function (group) {
      markNav(group.subNavId, "Changed", changedGroups[group.page + "\n" + group.name] === true);
    });
  }

  function syncUndo() { if (panel("HPColorsUndoButton")) panel("HPColorsUndoButton").enabled = history.length > 0; }
  // The bundle fields an Undo step carries besides the settings (hero routing).
  var BUNDLE_UNDO_KEYS = ["heroPresets", "heroDefault"];
  // `was`: the applied preset the step returns to, when the store has moved on already.
  function historySnapshot(was) {
    var bundle = presetBundle(), metadata = {}, source = was || applied();
    BUNDLE_UNDO_KEYS.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(bundle, key)) metadata[key] = clone(bundle[key]);
    });
    return JSON.stringify({ settings: config.settings, rules: config.rules, metadata: metadata, sourcePresetId: source.id, sourceWasMapped: source.mapped });
  }
  function restoreHistory(raw) {
    var state = JSON.parse(raw), bundle = presetBundle(), target = store(), changed = false;
    var ids = bundle.presets.map(function (preset) { return preset.id; }); ids.push(DEFAULT_PRESET_ID);
    // metadata null (the step across a REPLACE ALL): the current hero routing stays.
    var routing = state.metadata;
    if (routing) {
      if (routing.heroPresets) Object.keys(routing.heroPresets).forEach(function (hero) {
        if (ids.indexOf(routing.heroPresets[hero]) < 0) delete routing.heroPresets[hero];
      });
      if (routing.heroDefault && ids.indexOf(routing.heroDefault) < 0) routing.heroDefault = null;
      BUNDLE_UNDO_KEYS.forEach(function (key) {
        if (JSON.stringify(bundle[key]) !== JSON.stringify(routing[key])) changed = true;
        if (Object.prototype.hasOwnProperty.call(routing, key)) bundle[key] = routing[key]; else delete bundle[key];
      });
    }
    if (state.sourcePresetId && ids.indexOf(state.sourcePresetId) < 0) { state.sourcePresetId = ""; state.sourceWasMapped = false; }
    if (state.sourcePresetId || Object.prototype.hasOwnProperty.call(bundle, "sourcePresetId")) {
      if (bundle.sourcePresetId !== (state.sourcePresetId || null) || bundle.sourceWasMapped !== state.sourceWasMapped) changed = true;
      bundle.sourcePresetId = state.sourcePresetId || null; bundle.sourceWasMapped = state.sourceWasMapped;
    }
    if (changed && target && typeof target.replaceBundle === "function") {
      bundle.settings = state.settings;
      if (Object.keys(state.rules || {}).length) bundle.rules = state.rules; else delete bundle.rules;
      try { if (!target.replaceBundle(bundle)) return false; }
      catch (/** @type {Loose} */ error) { presetStatus(String(error.message || error), true); return false; }
    }
    return applySettings(state.settings, state.rules || {});
  }
  function record(before) {
    if (before === historySnapshot()) return;
    history.push(before);
    if (history.length > UNDO_LIMIT) history.shift();
    syncUndo();
  }
  function gestureKey(row) { return row.side + ":" + row.key; }
  function beginGesture(key) {
    endGesture();
    gesture = { key: key, before: historySnapshot() };
  }
  // Drops the gesture without publishing, recording or restoring anything.
  function abandonGesture() {
    gesture = null;
    cancelGesturePublish();
  }
  function endGesture() {
    if (!gesture) return;
    var before = gesture.before;
    abandonGesture();
    publish(); // Final value also wins when the drag returned to its opening value.
    if (before !== historySnapshot()) {
      record(before);
      notifyStore();
    }
    resumeHeroRoute();
  }
  function clearHistory() {
    history = [];
    syncUndo();
  }
  function hydrateSettings(settings) {
    if (retired || !contractRef || !contractRef.validate(settings)) return false;
    var bundle = presetBundle();
    abandonGesture();
    var row = picker && picker.row;
    picker = null; // Do not commit a draft or restore its pre-load opening value.
    if (panel("HPColorsPickerDialog")) panel("HPColorsPickerDialog").RemoveClass("Open");
    closeCondition();
    clearHistory();
    if (row && panel(row.swatchId)) panel(row.swatchId).SetFocus();
    replace(clone(settings), bundle.rules || {});
    syncAll();
    resolvePublication();
    restoreColorblind();
    return true;
  }
  // Only explicit menu edits shake the preview sample; hydration, routing and Undo use applySettings directly.
  function previewShakeEdit(previous) {
    var before = previous.shared, after = effectiveSettings.shared;
    if (before.damageShakeEnabled === after.damageShakeEnabled && before.damageShakeStrength === after.damageShakeStrength) return;
    previewSetSettings(true);
  }
  function editSettings(settings, rules) {
    if (!contractRef.validate(settings) || JSON.stringify(settings) === JSON.stringify(config.settings) &&
        (rules === undefined || JSON.stringify(rules) === JSON.stringify(config.rules))) return false;
    closePicker(false);
    endGesture();
    var before = historySnapshot();
    var previousEffective = effectiveSettings;
    if (!applySettings(settings, rules)) return false;
    previewShakeEdit(previousEffective);
    record(before);
    notifyStore();
    return true;
  }
  function undo() {
    closeFor(EDITOR_CLOSES);
    if (!history.length) return;
    if (!restoreHistory(history[history.length - 1])) return;
    history.pop();
    syncUndo();
    notifyStore();
  }
  // ---- Controls -> model ----
  function commit(row, value, hueEdit) {
    if (retired) return false;
    if (!config || value === null || value === undefined) { sync(row); return false; }
    // A greyed row keeps its value: whatever its controls received is put back.
    if (!rowActive(row)) { sync(row, hueEdit); return false; }
    var next = copyJson(config.settings);
    var values = valuesFor(next, row);
    if (values[row.key] === value) { sync(row, hueEdit); return false; }
    values[row.key] = value;
    if (!contractRef.validate(next)) { sync(row); return false; }
    // The pre-edit snapshot (a copy of the preset bundle) is built only when this edit records its own undo step; one
    // inside the same row's open gesture uses the gesture's `before`.
    var before = gesture && gesture.key === gestureKey(row) ? null : historySnapshot();
    var previousEffective = effectiveSettings;
    if (gesture && gesture.key !== gestureKey(row)) endGesture();
    replace(next);
    if (!gesture) record(before);
    sync(row, hueEdit);
    // Only a key some condition reads can change which rows are greyed.
    if (requirementKeys[row.key]) syncRequirements();
    // The preview follows the column being edited.
    if (row.side === "enemy" || row.side === "ally") previewSetSide(row.side);
    previewShakeEdit(previousEffective);
    if (gesture) gesturePublish();
    else { publish(); notifyStore(); }
    return true;
  }
  function applySettings(settings, rules) {
    if (retired || !config || !contractRef || !contractRef.validate(settings)) return false;
    replace(clone(settings), rules);
    syncAll();
    if (ready && panel("HPColorsPresetList")) syncPresetSelection(presetBundle());
    publish();
    return true;
  }
  function finishEdits() { closeFor(["picker", "gesture"]); }
  // The store calls this after it took the preset; `was` is what was applied before.
  function applyPresetSettings(settings, rules, automatic, was) {
    var /** @type {string | null} */ before = null, now = applied();
    if (!automatic) before = historySnapshot(was);
    if (JSON.stringify(settings) === JSON.stringify(config.settings) && JSON.stringify(rules || {}) === JSON.stringify(config.rules) &&
        was.id === now.id && was.mapped === now.mapped) return;
    if (!applySettings(settings, rules || {})) return;
    if (!automatic) { record(before); notifyStore(); }
    if (ready && panel("HPColorsPresetList")) syncPresetSelection(presetBundle());
  }

  function on(id, eventName, handler) {
    var target = panel(id);
    if (!target) return;
    var key = id + "\n" + eventName;
    if (bound[key] === target) return;
    bound[key] = target;
    target.SetPanelEvent(eventName, handler);
  }
  function bindSliderGesture(row, id, change) {
    var rowKey = gestureKey(row);
    on(id, "onvaluechanged", function () {
      if (syncing || !panel(id)) return;
      if (!rowActive(row)) { sync(row); return; }
      closePicker(false);
      if (!gesture || gesture.key !== rowKey) beginGesture(rowKey);
      change();
    });
    var target = panel(id), key = id + "\nSliderReleased";
    if (target && bound[key] !== target) {
      bound[key] = target;
      $.RegisterEventHandler("SliderReleased", target, function () {
        if (!retired && panel(id) === target && gesture && gesture.key === rowKey) endGesture();
      });
    }
    // Keyboard steps may have no release event; focus loss still completes their edit.
    on(id, "onblur", function () { if (gesture && gesture.key === rowKey) endGesture(); });
  }
  function bindControl(row) {
    on(row.rowId, "onmouseover", function () { $.DispatchEvent("UIShowTextTooltip", panel(row.rowId), rowHelp(row)); });
    on(row.rowId, "onmouseout", function () { $.DispatchEvent("UIHideTextTooltip", panel(row.rowId)); });
    on(row.resetId, "onactivate", function () {
      closeFor(EDITOR_CLOSES);
      var cell = cellFor(row), value = controlType(row).resetValue(row);
      // A row with a condition rule resets value and rule together as one undo step; a greyed row's controls are put back.
      if (!config || !config.rules[cell] || !rowActive(row)) { commit(row, value); return; }
      var next = clone(config.settings), rules = clone(config.rules);
      valuesFor(next, row)[row.key] = value;
      delete rules[cell];
      editSettings(next, rules);
    });
    on(row.resetId, "onmouseover", function () {
      // The other threshold can hold a reset off the default: name what it will give.
      var value = controlType(row).resetValue(row);
      $.DispatchEvent("UIShowTextTooltip", panel(row.resetId), "Reset " + row.name + " to " +
        (value === row.default ? "default" : value + ", as close to " + row.default + " as the other threshold allows"));
    });
    on(row.resetId, "onmouseout", function () { $.DispatchEvent("UIHideTextTooltip", panel(row.resetId)); });
    on(row.conditionId, "onactivate", function () { if (!retired) openCondition(row); });
    on(row.conditionId, "onmouseover", function () { $.DispatchEvent("UIShowTextTooltip", panel(row.conditionId), "Ability condition · " + row.name); });
    on(row.conditionId, "onmouseout", function () { $.DispatchEvent("UIHideTextTooltip", panel(row.conditionId)); });
    controlType(row).bind(row);
  }

  // ---- Pages, folds and search: menu-local, never touch config or the store ----
  // Presets refreshes its library on show; New carries the news list.
  var PAGE_PRESETS = "Presets", PAGE_NEW = "New";
  function pageIndexOf(name) {
    var pages = contractRef.menu.pages;
    for (var i = 0; i < pages.length; i++) if (pages[i].name === name) return i;
    return -1;
  }
  function host() { return panel(contractRef.menu.rootId); }
  // The open state is the class HPC3Open on the host; read live, never cached.
  function menuIsOpen() { var root = host(); return !!root && root.BHasClass("HPC3Open"); }
  function syncFoldCounts() {
    var root = host(), searching = root.BHasClass("Searching"), side = shownSide;
    contractRef.menu.folds.forEach(function (fold) {
      var count = fold.rows.filter(function (row) {
        var written = searching && shownRow[row.id];
        if (written && typeof written["SearchMiss"] === "boolean") return !written["SearchMiss"];
        var target = panel(row.id);
        return target && (searching ? !target.BHasClass("SearchMiss") : row.side === "shared" || fold.singleSide || row.side === side);
      }).length;
      var label = panel(fold.labelId), text = fold.level.toUpperCase() + " · " + count;
      if (label && label.text !== text) label.text = text;
    });
  }
  function selectSide(side) {
    var root = host();
    if (!root || retired) return;
    closeFor(EDITOR_CLOSES);
    root.SetHasClass("HPC3SideAlly", side === "ally");
    shownSide = side === "ally" ? "ally" : "enemy";
    contractRef.menu.groups.forEach(function (group) {
      (group.sides || []).forEach(function (tab) {
        var target = panel(tab.id);
        if (target) { target.SetHasClass("Selected", tab.side === side); target.SetHasClass("fill", tab.side === side); }
      });
    });
    if (ready) previewSetSide(side);
    syncFoldCounts();
  }
  function showPage(index) {
    var pages = contractRef.menu.pages;
    pageIndex = index;
    closeFor(PAGE_CLOSES);
    for (var i = 0; i < pages.length; i++) {
      rowClass(pages[i].id, "Active", i === index);
      rowClass(pages[i].navId, "Selected", i === index);
      rowClass(pages[i].subNavId, "Selected", i === index);
    }
    var title = panel("HPColorsPageTitle"), description = panel("HPColorsPageDescription"), resetButton = panel("HPColorsResetPageButton");
    if (title) title.text = pages[index].title;
    if (description) description.text = pages[index].description;
    if (resetButton) resetButton.enabled = contractRef.controls.some(function (row) { return row.page === pages[index].name; });
    if (pages[index].name === PAGE_PRESETS) refreshPresets();
    if (ready) previewSetPage(pages[index].name);
  }
  function selectGroup(group) {
    contractRef.menu.groups.forEach(function (entry) {
      rowClass(entry.id, "Active", entry === group);
      rowClass(entry.subNavId, "Selected", entry === group);
    });
  }
  // Nav tab and SHARE: a plain page change that clears search and the highlighted group first.
  function goToPage(index) { clearSearch(); selectGroup(null); showPage(index); }
  function activateGroup(group) {
    clearSearch();
    showPage(pageIndexOf(group.page));
    selectGroup(group);
    var card = panel(group.id);
    scrollTo(card);
    var title = card && card.FindChildrenWithClassTraverse("HPC3CardTitle")[0];
    trigger(title, "HPC3SearchLanding");
  }
  // Group, page and single-row resets send every row to its default and drop its condition rule.
  function resetRows(next, rules, page, group) {
    contractRef.controls.forEach(function (row) {
      if (row.page === page && (group === undefined || row.group === group)) {
        valuesFor(next, row)[row.key] = row.default;
        delete rules[cellFor(row)];
      }
    });
  }
  function resetGroup(group) {
    closeFor(EDITOR_CLOSES);
    var next = clone(config.settings), rules = clone(config.rules);
    resetRows(next, rules, group.page, group.name);
    editSettings(next, rules);
  }
  function words(text) { return String(text).toLowerCase().split(/[^a-z0-9#%]+/).filter(Boolean); }
  function searchText(row) {
    return [row.name, row.help, row.group, (row.options || []).map(function (option) { return option.label; }).join(" "), row.keywords || "", row.side].join(" ");
  }
  function applySearch(raw) {
    var root = host();
    if (!root) return;
    var terms = words(raw);
    var searching = terms.length > 0;
    // Clearing a clear search leaves only the scroll reset; the root class, not a JS flag, survives reinclusion.
    if (!searching && !root.BHasClass("Searching")) {
      var clean = panel("HPColorsSettingsList");
      if (valid(clean) && typeof clean.ScrollToTop === "function") clean.ScrollToTop();
      return;
    }
    var rows = contractRef.controls;
    if (!searchWords) searchWords = rows.map(function (row) { return words(searchText(row)); });
    var matched = Object.create(null);
    var count = 0;
    for (var i = 0; i < rows.length; i++) {
      var hit = searching && terms.every(function (term) {
        return searchWords[i].some(function (word) { return word.indexOf(term) === 0; });
      });
      if (hit) { matched[rows[i].rowId] = true; count++; }
      rowClass(rows[i].rowId, "SearchMiss", searching && !hit);
    }
    var containers = contractRef.menu.containers;
    for (var j = 0; j < containers.length; j++) {
      var any = containers[j].rows.some(function (id) { return matched[id] === true; });
      rowClass(containers[j].id, "SearchMiss", searching && !any);
    }
    root.SetHasClass("Searching", searching);
    root.SetHasClass("NoResults", searching && count === 0);
    syncFoldCounts();
    // Filtering changes every row's geometry. Start at the result headers, not a stale first-row offset.
    var list = panel("HPColorsSettingsList");
    if (valid(list) && typeof list.ScrollToTop === "function") list.ScrollToTop();
    if (searching && count) {
      var first = rows.filter(function (row) { return matched[row.rowId]; })[0];
      var group = contractRef.menu.groups.filter(function (entry) { return entry.page === first.page && entry.name === first.group; })[0];
      var card = group && panel(group.id);
      trigger(card && card.FindChildrenWithClassTraverse("HPC3CardTitle")[0], "HPC3SearchLanding");
    }
  }
  function clearSearch() {
    var field = panel("HPColorsSearchField");
    if (field && field.text) field.text = "";
    applySearch("");
    if (panel("HPColorsCloseButton")) panel("HPColorsCloseButton").SetFocus();
  }
  function setSupporterStripOpen(open) {
    var strip = panel("HPColorsSupporterStrip");
    if (!strip) return;
    strip.RemoveClass("Open");
    if (open) {
      if (retired || !menuIsOpen()) return;
      try { if (typeof strip.SetIgnoreCursor === "function") strip.SetIgnoreCursor(true); } catch (error) { /* Optional: a throw here must not skip the SetURL below. */ }
    }
    try {
      if (typeof strip.SetURL !== "function") return;
      var url = open ? LINKS.supporters + "?v=" +
        encodeURIComponent(publisherEpoch + ":" + ++supporterOpenCount) : "about:blank";
      if (strip.SetURL(url) !== false && open) strip.AddClass("Open");
    } catch (error) { /* Optional hosted strip: the editor works without it. */ }
  }
  function setMenuOpen(open) {
    var root = host();
    if (!root) return;
    if (!open) {
      closeFor(MENU_CLOSES);
      clearHistory();
      clearSearch(); root.RemoveClass("SaveResetConfirming");
    }
    root.SetHasClass("HPC3Open", open);
    setSupporterStripOpen(open);
    if (open) startUpdateCheck(); else stopUpdateCheck();
    if (open) syncNews(); else { newsNav++; endNewsFlash(); }
    previewOpen(open);
  }

  // ---- NEW tab: no setting, Undo or code. Dismissed ids live in the bundle's newsDismissed; items also leave after ----
  // NEWS_DAYS. Without a loaded store a dismissal lasts this session.
  var NEWS_DAYS = 30, NEWS_FLASH_SEC = 1.2, newsSession = Object.create(null), newsFlash = [], /** @type {number | null} */ newsFlashJob = null, newsNav = 0;
  // Session-only dismissals (no store, or a refused save) survive script reinclusion.
  if (inherited && Array.isArray(inherited.newsSession)) inherited.newsSession.slice(0, 64).forEach(function (id) { if (typeof id === "string") newsSession[id] = true; });
  // The saved list is read from the bundle refreshPresets already loads (storage refreshes after every write/load).
  var newsSavedIds = [];
  function readNewsSaved(bundle) {
    var saved = bundle && bundle.newsDismissed;
    // A bounded list of short ids only; anything else is ignored, not trusted.
    newsSavedIds = !Array.isArray(saved) || saved.length > 64 || saved.some(function (id) { return typeof id !== "string" || id.length > limits().nameMax; }) ? [] : saved;
  }
  function newsDismissed() {
    var gone = Object.create(null);
    newsSavedIds.forEach(function (id) { gone[id] = true; });
    Object.keys(newsSession).forEach(function (id) { gone[id] = true; });
    return gone;
  }
  function newsShowing() {
    if (!contractRef || !contractRef.menu.news) return [];
    var gone = newsDismissed(), now = Date.now();
    return contractRef.menu.news.filter(function (item) { return !gone[item.id] && now < item.date + NEWS_DAYS * 86400000; });
  }
  function syncNews() {
    if (!contractRef || !contractRef.menu.news || retired) return [];
    var showing = newsShowing(), rows = Object.create(null), pages = Object.create(null);
    showing.forEach(function (item) { pages[item.page] = true; item.rowIds.forEach(function (id) { rows[id] = true; }); });
    contractRef.menu.news.forEach(function (item) {
      mark(item.itemId, "Gone", showing.indexOf(item) < 0);
      item.rowIds.forEach(function (id) { mark(id, "IsNew", rows[id] === true); });
    });
    contractRef.menu.pages.forEach(function (page) {
      mark(page.navId, "HasNew", page.name === PAGE_NEW ? showing.length > 0 : pages[page.name] === true);
      if (page.name === PAGE_NEW) mark(page.id, "NoNews", !showing.length);
    });
    // Sub-nav entries of showing items' target groups; the generator lists each item's entries.
    var groups = Object.create(null);
    showing.forEach(function (item) { item.subNavIds.forEach(function (id) { groups[id] = true; }); });
    contractRef.menu.news.forEach(function (item) { item.subNavIds.forEach(function (id) { mark(id, "HasNew", groups[id] === true); }); });
    return showing;
  }
  function dismissNews(ids) {
    ids.forEach(function (id) { newsSession[id] = true; });
    var target = retired ? null : storeReady("replaceBundle");
    if (!retired && target) {
      var gone = newsDismissed(), bundle = presetBundle();
      // Only ids still in the list are kept, so the saved list stays as short as the list itself.
      bundle.newsDismissed = contractRef.menu.news.filter(function (item) { return gone[item.id]; }).map(function (item) { return item.id; });
      try { target.replaceBundle(bundle); } catch (error) { /* The session dismissal still applies. */ }
    }
    // The pressed X collapses with its item: keep focus in the list (next item), else on the NEW tab.
    var next = syncNews()[0], focus = panel(next ? next.buttonId : "HPColorsNavNewButton");
    if (focus) focus.SetFocus();
  }
  function endNewsFlash() {
    if (newsFlashJob) { try { $.CancelScheduled(newsFlashJob); } catch (error) { /* Engine: CancelScheduled throws for a handle that already fired. */ } }
    newsFlashJob = null;
    newsFlash.forEach(function (id) { if (panel(id)) panel(id).RemoveClass("NewFlash"); });
    newsFlash = [];
  }
  // A page collapsed until this click has no layout yet (collapsed pages keep stale heights), so scroll on every frame
  // of a short window; once the row fits, a repeat is a no-op.
  var NEWS_SCROLL_FRAMES = 10;
  function scrollAfterLayout(target) {
    // Closing the menu, another item, a page change or reinclusion drops the pending scroll.
    var token = generation, page = pageIndex, nav = newsNav, left = NEWS_SCROLL_FRAMES;
    $.Schedule(0, function newsScroll() {
      if (retired || token !== generation || nav !== newsNav || page !== pageIndex || !valid(target) || !menuIsOpen()) return;
      if (target.actuallayoutheight > 0) scrollTo(target);
      if (--left > 0) $.Schedule(0, newsScroll);
      else scrollTo(target);
    });
  }
  function openNews(item) {
    newsNav++;
    clearSearch(); endNewsFlash();
    showPage(pageIndexOf(item.page));
    if (!item.rowIds.length) { selectGroup(null); return; }
    var targets = contractRef.controls.filter(function (row) { return item.rowIds.indexOf(row.rowId) >= 0; });
    var sides = targets.map(function (row) { return row.side; });
    if (sides.length && sides.every(function (side) { return side === "ally"; })) selectSide("ally");
    else if (sides.length && sides.every(function (side) { return side === "enemy"; })) selectSide("enemy");
    // The other side's column is collapsed, so group and scroll follow a shared or current-side target.
    var side = shownSide;
    var shown = targets.filter(function (row) { return row.side === "shared" || row.side === side; })[0];
    var first = shown ? shown.rowId : item.rowIds[0];
    contractRef.menu.folds.forEach(function (fold) {
      if (fold.rows.some(function (row) { return item.rowIds.indexOf(row.id) >= 0; }) && panel(fold.id)) panel(fold.id).AddClass("Open");
    });
    var group = contractRef.menu.groups.filter(function (entry) {
      return contractRef.menu.containers.some(function (box) { return box.id === entry.id && box.rows.indexOf(first) >= 0; });
    })[0];
    selectGroup(group || null);
    scrollAfterLayout(panel(first));
    newsFlash = item.rowIds.slice();
    newsFlash.forEach(function (id) { if (panel(id)) panel(id).AddClass("NewFlash"); });
    var token = generation;
    newsFlashJob = $.Schedule(NEWS_FLASH_SEC, function newsFlashEnd() { newsFlashJob = null; if (token === generation && !retired) endNewsFlash(); });
  }

  // ---- Dialogs: one entry each, with everything about it ----
  // Closing drops "Open" and, only if it was open, refocuses the opener.
  function leaveDialog(dialogId, focusId, wasOpen) {
    var dialog = panel(dialogId);
    if (dialog) dialog.RemoveClass("Open");
    if (wasOpen && panel(focusId)) panel(focusId).SetFocus();
  }
  // In Escape order: it closes the first open one.
  //   isOpen, forget   the dialog's state and how to drop it; without them its panel's "Open" class is the state
  //   focus            the opener that gets the focus back
  //   closes           what opening it closes first; the order is observable (the last focus target wins)
  //   holdsRoute       a hero change waits while it is open
  //   quiet            never counts as busy
  //   close, escape    a dialog that has more to do when it closes, or when Escape or its Cancel leaves it
  //   buttons          what leaves it like Escape does
  var DIALOGS = [
    { id: "update", panel: "HPColorsUpdateDialog", quiet: true, buttons: DISMISS("HPColorsUpdate") },
    { id: "credits", panel: "HPColorsCreditsDialog", focus: "HPColorsPreviewCreditsButton", buttons: DISMISS("HPColorsCredits") },
    { id: "feedback", panel: "HPColorsFeedbackDialog", focus: "HPColorsPreviewFeedbackButton", buttons: DISMISS("HPColorsFeedback") },
    { id: "picker", panel: "HPColorsPickerDialog", closes: ["credits", "feedback", "picker"], holdsRoute: true,
      isOpen: function () { return !!picker; }, forget: function () { picker = null; }, close: closePicker, escape: function () { closePicker(true); },
      buttons: ["HPColorsPickerCancelButton", "HPColorsPickerEscClose"] },
    { id: "condition", panel: "HPColorsConditionDialog", closes: ["credits", "feedback", "condition", "picker", "gesture"], holdsRoute: true,
      isOpen: function () { return !!conditionDraft; }, forget: function () { conditionDraft = null; }, close: closeCondition,
      buttons: ["HPColorsConditionCancelButton", "HPColorsConditionEscClose"] },
    { id: "hero", panel: "HPColorsHeroDialog", focus: "HPColorsPresetSelectedHeroesButton", closes: ["credits", "feedback", "picker", "gesture"],
      isOpen: function () { return !!heroPicker; }, forget: function () { heroPicker = ""; }, buttons: ["HPColorsHeroCloseButton", "HPColorsHeroEscClose"] },
    { id: "reset", panel: "HPColorsResetPageDialog", focus: "HPColorsResetPageButton", closes: ["credits", "feedback", "picker", "gesture", "condition"], holdsRoute: true,
      isOpen: function () { return resetPage !== null; }, forget: function () { resetPage = null; }, buttons: ["HPColorsResetPageCancelButton", "HPColorsResetPageEscClose"] },
    { id: "delete", panel: "HPColorsPresetDeleteDialog", focus: "HPColorsPresetSelectedDeleteButton", closes: ["credits", "feedback"], holdsRoute: true,
      isOpen: function () { return !!deletePreset; }, forget: function () { deletePreset = ""; }, buttons: ["HPColorsPresetDeleteCancelButton", "HPColorsPresetDeleteEscClose"] },
    { id: "bundle", panel: "HPColorsBundleReplaceDialog", focus: "HPColorsBundleReplaceButton", closes: ["credits", "feedback", "bundle"], holdsRoute: true,
      isOpen: function () { return !!bundleReplacement; }, forget: function () { bundleReplacement = null; },
      buttons: ["HPColorsBundleReplaceCancelButton", "HPColorsBundleReplaceEscClose"] },
  ];
  // The same for what is not a dialog; "gesture" is a slider drag in progress.
  var EDITOR_CLOSES = ["picker", "condition", "gesture"];
  var PAGE_CLOSES = ["picker", "condition", "gesture", "reset", "delete", "bundle", "hero", "credits", "feedback"];
  var MENU_CLOSES = ["picker", "gesture", "reset", "delete", "condition", "bundle", "hero", "credits", "feedback"];
  function DISMISS(prefix) { return [prefix + "CloseButton", prefix + "EscClose", prefix + "Backdrop"]; }
  function dialog(id) { return DIALOGS.filter(function (entry) { return entry.id === id; })[0]; }
  function dialogOpen(entry) {
    if (entry.isOpen) return entry.isOpen();
    var target = panel(entry.panel);
    return !!target && target.BHasClass("Open");
  }
  function closeDialog(id, viaEscape) {
    var entry = dialog(id);
    if (viaEscape && entry.escape) return entry.escape();
    if (entry.close) return entry.close();
    var wasOpen = dialogOpen(entry);
    if (!wasOpen && !entry.isOpen) return;
    if (entry.forget) entry.forget();
    leaveDialog(entry.panel, entry.focus || "", wasOpen);
    if (entry.holdsRoute) resumeHeroRoute();
  }
  function closeFor(ids) { for (var i = 0; i < ids.length; i++) if (ids[i] === "gesture") endGesture(); else closeDialog(ids[i]); }
  // Closes what the dialog closes first, then the opener fills it and shows it.
  function closeBefore(id) { closeFor(dialog(id).closes); }
  function bindDialogs() {
    DIALOGS.forEach(function (entry) {
      entry.buttons.forEach(function (button) { on(button, "onactivate", function () { closeDialog(entry.id, true); }); });
    });
  }

  // ---- Update notice: advisory. A newer release warns once per game session, after the fade-in and only while no ----
  // dialog, picker or drag is active.
  var UPDATE_DELAY_SEC = 0.5, UPDATE_PENDING_RETRY_SEC = 2, UPDATE_PENDING_RETRIES = 5, UPDATE_IDLE_RETRY_SEC = 1;
  var updateOpen = 0, /** @type {number | null} */ updateJob = null, /** @type {string | null} */ updateUrl = null;
  function releaseParts(text) {
    var match = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(text));
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
  }
  function isNewerRelease(latest, current) {
    // A beta (3.8.0-beta.1) is older than its own release; only releases are announced.
    var beta = /^(.*)-beta\.\d{1,4}$/.exec(String(current)), a = releaseParts(latest), b = releaseParts(beta ? beta[1] : current);
    if (!a || !b) return false;
    for (var i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return !!beta;
  }
  function updateLater(seconds, step) {
    if (updateJob) $.CancelScheduled(updateJob);
    updateJob = $.Schedule(seconds, function updateCheck() { updateJob = null; step(); });
  }
  // ---- ESC-menu "!" badge while a newer release exists, checked when the Escape menu opens (#EscapeMenu shows under ----
  // .ShowEscapeMenu on #Hud); the identity watch reads that class.
  var badge = { shown: false, ask: 0 };
  function resetEscapeWatch() { badge.ask++; badge.shown = false; }
  function watchEscape() {
    var shown = validOnce(identity.hud) && identity.hud.BHasClass("ShowEscapeMenu");
    if (shown && !badge.shown) askBadge(++badge.ask, 0);
    badge.shown = shown;
  }
  // One lv request for badge and notice: current() says if the answer is still wanted, again(n) retries a pending one,
  // found(result) gets a version.
  function askLatestRelease(current, tries, again, found) {
    var target = store();
    if (!current() || !target || typeof target.latestRelease !== "function") return;
    try {
      target.latestRelease(function (result) {
        if (!current() || !result || result.ok !== true) return;
        if (!result.version) {
          if (result.pending && tries < UPDATE_PENDING_RETRIES) again(tries + 1);
          return;
        }
        found(result);
      });
    } catch (error) { /* Advisory: the editor works without it. */ }
  }
  function askBadge(ask, tries) {
    askLatestRelease(function () { return !retired && ask === badge.ask; }, tries,
      function (next) { $.Schedule(UPDATE_PENDING_RETRY_SEC, function () { askBadge(ask, next); }); },
      function (result) {
        var button = panel("HPColorsMenuButton");
        if (button) button.SetHasClass("HPC3UpdateAvailable", isNewerRelease(result.version, contractRef.release));
      });
  }
  function stopUpdateCheck() {
    updateOpen++;
    if (updateJob) { $.CancelScheduled(updateJob); updateJob = null; }
    closeDialog("update");
  }
  function startUpdateCheck() {
    var open = ++updateOpen, target = store();
    if (!target || typeof target.latestRelease !== "function") return;
    updateLater(UPDATE_DELAY_SEC, function () { askLatest(open, 0); });
  }
  function updateCurrent(open) { return !retired && open === updateOpen && menuIsOpen(); }
  function askLatest(open, tries) {
    askLatestRelease(function () { return updateCurrent(open); }, tries,
      function (next) { updateLater(UPDATE_PENDING_RETRY_SEC, function () { askLatest(open, next); }); },
      function (result) {
        var notified = $.HPColorsV3UpdateNotified || ($.HPColorsV3UpdateNotified = {});
        if (notified[result.version] || !isNewerRelease(result.version, contractRef.release)) return;
        showUpdateWhenIdle(open, result.version, result.downloads);
      });
  }
  // Every TextEntry of the menu layout carries one of these classes.
  var TEXT_ENTRY_CLASSES = ["HPC3NumberEntry", "HPC3Hex", "HPC3SearchField", "HPC3PresetName", "HPC3CodeEntry", "HPC3FeedbackEntry"];
  // A focused field holds typing that is not committed yet: a dialog taking focus would blur and commit it.
  function textEntryFocused() {
    return valid(activeRoot) && TEXT_ENTRY_CLASSES.some(function (name) {
      return (/** @type {Panel} */ (activeRoot)).FindChildrenWithClassTraverse(name).some(function (entry) {
        return typeof entry.BHasKeyFocus === "function" && entry.BHasKeyFocus();
      });
    });
  }
  function dialogBusy() {
    if (gesture) return true;
    function busy(entry) { return !entry.quiet && dialogOpen(entry); }
    // Panel lookups run only when no state flag already said busy.
    return DIALOGS.some(function (entry) { return entry.isOpen && busy(entry); }) || DIALOGS.some(function (entry) { return !entry.isOpen && busy(entry); }) || textEntryFocused();
  }
  // The build is detected by its bridge panel (QOLLOCK storage, ShowRank party); no link for this build: no DOWNLOAD.
  // Only the mod's own GameBanana page passes (store.isDownloadUrl).
  function updateDownload(downloads) {
    var build = panel("QOLStorageBridge") ? "qollock" : panel("ShowRankBarebonesPartyBridge") ? "showrank" : "normal";
    var url = downloads && Object.prototype.hasOwnProperty.call(downloads, build) ? downloads[build] : null;
    var target = store();
    return typeof url === "string" && target && typeof target.isDownloadUrl === "function" && target.isDownloadUrl(url) ? url : null;
  }
  function showUpdateWhenIdle(open, version, downloads) {
    if (!updateCurrent(open)) return;
    if (dialogBusy()) return updateLater(UPDATE_IDLE_RETRY_SEC, function () { showUpdateWhenIdle(open, version, downloads); });
    var dialog = panel("HPColorsUpdateDialog"), text = panel("HPColorsUpdateText");
    if (!dialog || !text) return;
    $.HPColorsV3UpdateNotified[version] = true;
    updateUrl = updateDownload(downloads);
    text.text = "HP Colors v" + version + " is out. You have v" + contractRef.release + ". " +
      (updateUrl ? "Press DOWNLOAD to open its GameBanana page." : "Download the new version from the mod page to get the latest fixes.");
    dialog.SetHasClass("HPC3HasDownload", !!updateUrl);
    dialog.AddClass("Open");
    if (panel("HPColorsUpdateCloseButton")) panel("HPColorsUpdateCloseButton").SetFocus();
  }
  function openUpdateDownload() {
    var dialog = panel("HPColorsUpdateDialog"), url = updateUrl;
    if (retired || !url || !dialog || !dialog.BHasClass("Open")) return;
    try {
      if (typeof $.DispatchEvent === "function") $.DispatchEvent("ExternalBrowserGoToURL", url);
    } catch (error) { /* The external browser is optional. */ }
    closeDialog("update");
  }
  function openCredits() {
    closeFor(PAGE_CLOSES);
    [["Yesdaddy", "hero_chessmaster"], ["Razorrzr", "hero_lash"]].forEach(function (entry) {
      var hero = heroByKey[entry[1]];
      panel("HPColorsCredits" + entry[0] + "Portrait").SetImage(hero && hero.portrait || "s2r://panorama/images/control_icons/no_hero_png.vtex");
    });
    panel("HPColorsCreditsDialog").AddClass("Open");
    panel("HPColorsCreditsCloseButton").SetFocus();
  }
  // FEEDBACK dialog: the underlined name copies the Discord username and stays readable when copying fails.
  var FEEDBACK_DISCORD = "hanturaya101";
  function openFeedback() {
    closeFor(PAGE_CLOSES);
    setLabel("HPColorsFeedbackStatus", "Click the name to copy it.");
    panel("HPColorsFeedbackDialog").AddClass("Open");
    panel("HPColorsFeedbackCloseButton").SetFocus();
  }
  // The Escape menu throws "Invalid number of arguments" on CopyStringToClipboard, so the text goes through a
  // TextEntry carrier; `refocus` takes focus back.
  function copyText(text, entry, refocus) {
    var copied = false;
    try { copied = $.DispatchEvent("CopyStringToClipboard", text) !== false; } catch (error) { /* Live: throws here. */ }
    if (copied || !entry) return copied;
    try {
      entry.text = text;
      entry.SetFocus();
      entry.SelectAll();
      copied = $.DispatchEvent("TextEntryCopyToClipboard", entry) !== false;
    } catch (error) { /* The caller reports it. */ }
    if (refocus) refocus.SetFocus();
    return copied;
  }
  function copyFeedback() {
    var dialog = panel("HPColorsFeedbackDialog");
    if (retired || !dialog || !dialog.BHasClass("Open")) return;
    var copied = copyText(FEEDBACK_DISCORD, panel("HPColorsFeedbackNameEntry"), panel("HPColorsFeedbackNameButton"));
    setLabel("HPColorsFeedbackStatus", copied ? "Copied " + FEEDBACK_DISCORD + ". Paste it in Discord's Add Friend." : "Could not copy. Add " + FEEDBACK_DISCORD + " on Discord.");
  }

  // ---- Schema-owned page reset: includes folded rows and both sides ----
  function requestReset() {
    closeBefore("reset");
    var page = contractRef.menu.pages[pageIndex].name;
    var rows = contractRef.controls.filter(function (row) { return row.page === page; });
    if (!rows.length) return;
    resetPage = page;
    var hidden = [], seen = Object.create(null);
    rows.forEach(function (row) {
      if (row.level === "advanced" && !seen[row.key]) { seen[row.key] = true; hidden.push(row.name || row.key); }
    });
    var sides = [];
    if (rows.some(function (row) { return row.side === "enemy"; })) sides.push("enemy");
    if (rows.some(function (row) { return row.side === "ally"; })) sides.push("ally");
    var message = "Reset " + page + (sides.length ? " for " + sides.join(" and ") : "");
    if (rows.some(function (row) { return row.side === "shared"; })) message += ", including shared settings";
    message += " and hidden Advanced settings";
    var listed = [];
    for (var i = 0; i < hidden.length; i++) {
      if ((message + ": " + listed.concat([hidden[i]]).join(", ")).length > 520) break;
      listed.push(hidden[i]);
    }
    message += listed.length ? ": " + listed.join(", ") : hidden.length ? "" : " (none on this page)";
    if (listed.length < hidden.length) message += "; +" + (hidden.length - listed.length) + " more Advanced settings (also reset)";
    setLabel("HPColorsResetPageMessage", message + "?");
    panel("HPColorsResetPageDialog").AddClass("Open");
    if (panel("HPColorsResetPageCancelButton")) panel("HPColorsResetPageCancelButton").SetFocus();
  }
  function confirmReset() {
    if (resetPage === null) return;
    var page = resetPage, next = clone(config.settings), rules = clone(config.rules);
    closeDialog("reset");
    resetRows(next, rules, page);
    editSettings(next, rules);
  }

  // ---- Stock picker bridge: seed HexValue, suppress its seed event, validate RGB ----
  function seedPicker() {
    if (!picker || !valid(nativeHex)) return;
    pickerSeeding = true;
    try { nativeHex.text = picker.color.slice(1); $.DispatchEvent("TextEntryChanged", nativeHex); }
    catch (error) { nativeHex = null; }
    finally { pickerSeeding = false; }
  }
  function changePicker(color) {
    if (retired || pickerSeeding || !picker || color === null) return;
    picker.color = color;
    picker.owner.set(picker, color);
    if (panel("HPColorsPickerHex")) panel("HPColorsPickerHex").text = color;
  }
  function closePicker(cancel) {
    if (!picker) return;
    if (cancel !== true && panel("HPColorsPickerHex")) changePicker(normalizeColor(panel("HPColorsPickerHex").text));
    var closing = picker;
    picker = null;
    if (cancel === true) closing.owner.cancel(closing, closing.openingColor); else closing.owner.done(closing);
    leaveDialog("HPColorsPickerDialog", closing.owner.focusId(closing), true);
    resumeHeroRoute();
  }
  // The opener supplies allowed(row), begin(row) -> opening colour, set(p, color), cancel(p, opening) without recording,
  // done(p) and focusId(p).
  var ROW_PICKER = {
    allowed: function (row) { return rowActive(row); },
    begin: function (row) { closeCondition(); beginGesture(gestureKey(row)); return valuesFor(config.settings, row)[row.key]; },
    set: function (p, color) { commit(p.row, color); },
    cancel: function (p, openingColor) {
      var row = p.row;
      abandonGesture();
      var next = clone(config.settings);
      if (valuesFor(next, row)[row.key] !== openingColor) {
        valuesFor(next, row)[row.key] = openingColor;
        applySettings(next); notifyStore();
      }
      // The dropped gesture publish may have held the value that is already back in the menu.
      else publish();
    },
    done: function () { endGesture(); },
    focusId: function (p) { return p.row.swatchId; }
  };
  // The condition dialog's colour editor: it edits the draft rule value only and records no Undo entry.
  var CONDITION_PICKER = {
    allowed: function () { return true; },
    begin: function () { return conditionDraft.rule.value; },
    set: function (p, color) { changeCondition(color); panel("HPColorsConditionHex").text = color; },
    cancel: function (p, openingColor) { changeCondition(openingColor); panel("HPColorsConditionHex").text = openingColor; },
    done: function () {},
    focusId: function () { return "HPColorsConditionSwatch"; }
  };
  function openPicker(row, owner) {
    if (!owner.allowed(row)) return;
    closeBefore("picker");
    var color = owner.begin(row);
    picker = { row: row, owner: owner, color: color, openingColor: color };
    setLabel("HPColorsPickerTitle", (row.name || row.key) + " · " + row.side);
    setLabel("HPColorsPickerStatus", valid(nativeHex) ? "Escape restores the opening color." : "Native picker unavailable; use hex entry. Escape restores the opening color.");
    panel("HPColorsPickerHex").text = picker.color;
    panel("HPColorsPickerDialog").AddClass("Open");
    seedPicker();
    (valid(nativeHex) ? nativeHex : panel("HPColorsPickerHex")).SetFocus();
  }
  function rejectPickerHex(entry) {
    trigger(entry, "HPC3NegativeShake"); setLabel("HPColorsPickerStatus", "Enter a valid hex color.", "error");
  }
  function bindPicker() {
    on("HPColorsPickerDoneButton", "onactivate", function () {
      var entry = panel("HPColorsPickerHex");
      if (picker && entry && normalizeColor(entry.text) === null) {
        rejectPickerHex(entry); return;
      }
      closePicker(false);
    });
    var hex = function () {
      if (!picker || !panel("HPColorsPickerHex")) return;
      var color = normalizeColor(panel("HPColorsPickerHex").text);
      if (color !== null) { changePicker(color); seedPicker(); }
      else rejectPickerHex(panel("HPColorsPickerHex"));
    };
    on("HPColorsPickerHex", "ontextentrysubmit", hex);
    on("HPColorsPickerHex", "onblur", hex);
    var native = panel("HPColorsNativePicker");
    if (nativeBound === native && valid(nativeHex)) return;
    nativeHex = null;
    try {
      if (native) nativeHex = native.FindChildTraverse("HexValue");
      if (!valid(nativeHex)) throw new Error("missing HexValue");
      $.RegisterEventHandler("CitadelColorPickerColorChanged", native, function (red, green, blue) {
        var channels = [red, green, blue], color = "#";
        for (var i = 0; i < channels.length; i++) {
          var byte = Number(channels[i]);
          if (!Number.isFinite(byte) || byte < 0 || byte > 255 || Math.floor(byte) !== byte) return;
          color += ("0" + byte.toString(16)).slice(-2).toUpperCase();
        }
        changePicker(color);
      });
      nativeBound = native;
      native.RemoveClass("HPC3Hidden");
    } catch (error) {
      nativeHex = null;
      if (native) native.AddClass("HPC3Hidden");
    }
  }

  // ---- Preset library: storage owns records, menu owns only bounded presentation ----
  function presetBundle() {
    var target = store();
    if (!target || typeof target.getBundle !== "function") return { settings: clone(config.settings), presets: [] };
    return target.getBundle(config.settings);
  }
  function presetStatus(text, error) { setLabel("HPColorsPresetStatus", text, error ? "error" : "ok"); }
  function mutatePresets(change, withHistory) {
    var target = retired ? null : storeReady("replaceBundle");
    if (retired || !target) {
      presetStatus("Wait for the preset library to load; saving may be unavailable.", true); return false;
    }
    try {
      var before = withHistory ? historySnapshot() : null;
      var bundle = presetBundle();
      if (change(bundle) === false) return false;
      if (bundle.presets.length > limits().maxPresets) throw new Error("At most " + limits().maxPresets + " presets can be saved.");
      if (target.replaceBundle(bundle) !== true) throw new Error("Preset save refused; nothing changed.");
      if (withHistory) record(before);
      presetStatus("Preset library updated.", false);
      return true;
    } catch (/** @type {Loose} */ error) { presetStatus(String(error.message || error), true); return false; }
  }

  function renderHeroPicker(searchChanged) {
    if (!heroPicker || !panel("HPColorsHeroList")) return;
    var bundle = presetBundle(), presets = bundle.presets;
    var preset = heroPicker === DEFAULT_PRESET_ID ? { name: defaultName(bundle) } :
      presets.filter(function (item) { return item.id === heroPicker; })[0];
    if (!preset) { closeDialog("hero"); return; }
    setLabel("HPColorsHeroTitleLabel", "HEROES · " + preset.name);
    var search = String(panel("HPColorsHeroSearchField").text || "").trim().toUpperCase();
    var list = panel("HPColorsHeroList"), count = 0, first = null;
    list.SetHasClass("HeroSearchActive", !!search);
    heroTiles.forEach(function (item) {
      var match = !search || (item.hero ? item.hero.name + " " + item.hero.key : "Default for unassigned heroes").toUpperCase().indexOf(search) >= 0;
      item.tile.SetHasClass("HeroSearchMatch", match);
      if (!searchChanged) {
        var owner = item.hero ? (bundle.heroPresets || {})[item.hero.key] : bundle.heroDefault;
        item.tile.SetHasClass("SelectedHero", owner === heroPicker);
        item.tile.SetHasClass("Checked", owner === heroPicker);
        item.tile.SetHasClass("AssignedElsewhere", !!item.hero && !!owner && owner !== heroPicker);
        var other = presets.filter(function (entry) { return entry.id === owner; })[0];
        item.ownerName = owner === DEFAULT_PRESET_ID ? defaultName(bundle) : other ? other.name : "";
      }
      if (item.hero && match) { count++; if (!first) first = item.tile; }
    });
    setLabel("HPColorsHeroMatchCount", count + " / " + (heroTiles.length - 1) + " heroes" + (count ? "" : " · No matching heroes"));
    if (searchChanged && search && first) scrollTo(first);
  }
  function openHeroPicker(id) {
    closeBefore("hero");
    heroPicker = id;
    panel("HPColorsHeroSearchField").text = "";
    var list = panel("HPColorsHeroList"); list.RemoveAndDeleteChildren(); heroTiles = [];
    var heroes = contractRef.heroes.filter(function (hero) {
      // Released heroes can stay development-flagged upstream, so only disabled or testing-flagged heroes are hidden.
      return !hero.disabled && !hero.needsTesting && !hero.limitedTesting;
    }).sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
    [/** @type {Loose} */ (null)].concat(heroes).forEach(function (hero, index) {
      var prefix = hero ? "HPColorsHeroItem" + (index - 1) : "HPColorsHeroDefault";
      var tile = $.CreatePanel("Button", list, prefix + "Toggle"); tile.AddClass("HPC3HeroTile");
      tile.SetAttributeString("hpv3_hero_key", hero ? hero.key : "");
      passive("Panel", tile, "", "HPC3HeroCircle");
      var image = passive("Image", tile, "", "HPC3HeroPortrait");
      image.SetImage(hero ? hero.portrait || "s2r://panorama/images/control_icons/no_hero_png.vtex" : "s2r://panorama/images/icons/icon_gear.vsvg");
      if (!hero) image.AddClass("HPC3HeroGear");
      var anchor = passive("Panel", tile, "", "HPC3HeroAssignedAnchor");
      passive("Panel", anchor, "", "HPC3HeroAssignedDot");
      passive("Label", tile, "", "HPC3HeroName", hero ? hero.name : "Default");
      passive("Label", tile, "", "HPC3HeroCheck", "✓");
      var item = { tile: tile, hero: hero, ownerName: "" }; heroTiles.push(item);
      tooltip(tile, function () {
        return (hero ? hero.name : "Default for unassigned heroes") +
          (tile.BHasClass("AssignedElsewhere") ? " · Assigned to " + item.ownerName : "");
      }, true);
      tile.SetPanelEvent("onactivate", function () {
        if (!heroPicker || !valid(tile) || retired) return;
        if (!hero) { toggleHeroDefault(heroPicker); return; }
        mutatePresets(function (next) {
          if (!next.heroPresets) next.heroPresets = {};
          if (next.heroPresets[hero.key] === heroPicker) delete next.heroPresets[hero.key];
          else next.heroPresets[hero.key] = heroPicker;
        }, true);
      });
    });
    renderHeroPicker();
    panel("HPColorsHeroDialog").AddClass("Open");
    panel("HPColorsHeroSearchField").SetFocus();
  }
  function toggleHeroDefault(id) {
    mutatePresets(function (bundle) { bundle.heroDefault = bundle.heroDefault === id ? null : id; }, true);
  }
  function hideBakedDefault(bundle) {
    if (!Array.isArray(bundle.hiddenBakedPresetIds)) bundle.hiddenBakedPresetIds = [];
    if (bundle.hiddenBakedPresetIds.indexOf(DEFAULT_PRESET_ID) < 0) bundle.hiddenBakedPresetIds.push(DEFAULT_PRESET_ID);
  }
  // Applies a preset through the store when it offers applyPreset, else as a plain settings edit.
  function applyThroughStore(preset) {
    var target = store();
    try {
      if (target && typeof target.applyPreset === "function") target.applyPreset(preset);
      else editSettings(preset.settings);
    } catch (/** @type {Loose} */ error) { presetStatus(String(error.message || error), true); }
  }
  function defaultName(bundle) {
    var name = bundle.bakedPresetNameOverrides && bundle.bakedPresetNameOverrides[DEFAULT_PRESET_ID];
    return typeof name === "string" && name.trim() && name.trim().length <= limits().nameMax ? name.trim() : DEFAULT_PRESET_NAME;
  }
  function presetName(raw) {
    var name = String(raw || "").trim();
    if (!name || name.length > limits().nameMax) throw new Error("Preset names must contain 1–" + limits().nameMax + " characters.");
    return name;
  }
  function createPreset(bundle, settings, name) {
    if (bundle.presets.length >= limits().maxPresets) throw new Error("At most " + limits().maxPresets + " presets can be saved.");
    var number = Number(bundle.nextUserPresetNumber);
    if (!Number.isSafeInteger(number) || number < 1 || number >= Number.MAX_SAFE_INTEGER - 128) number = 1;
    var names = bundle.presets.map(function (preset) { return preset.name.toUpperCase(); });
    names.push(defaultName(bundle).toUpperCase());
    var ids = bundle.presets.map(function (preset) { return preset.id; });
    while (ids.indexOf("user-" + number) >= 0 || (!name && names.indexOf("PRESET " + number) >= 0)) number++;
    bundle.presets.push({ id: "user-" + number, name: name ? presetName(name) : "PRESET " + number, settings: clone(settings) });
    var added = bundle.presets[bundle.presets.length - 1];
    if (Object.prototype.hasOwnProperty.call(bundle, "rules")) added.rules = clone(bundle.rules);
    bundle.nextUserPresetNumber = number + 1;
  }
  function copyPreset(preset) {
    try {
      var bundle = preset ? { settings: clone(preset.settings), presets: [clone(preset)] }
        : { settings: clone(contractRef.defaults), presets: [{ id: "default-copy", name: defaultName(presetBundle()), settings: clone(contractRef.defaults) }] };
      var result = $.HPColorsV3Sharing.exportBundleCode(bundle);
      if (!result.ok) throw new Error(result.message);
      // The bundle code box is the carrier, and holds the code for a manual copy when both routes fail.
      var entry = panel("HPColorsBundleCodeEntry");
      if (copyText(result.code, entry, null)) presetStatus("Preset code copied.", false);
      else if (entry) presetStatus("The preset code is in the Bundle code box; copy it manually.", false);
      else throw new Error("Preset code could not be copied.");
    } catch (/** @type {Loose} */ error) { presetStatus(String(error.message || error), true); }
  }
  function libraryAction(id, action, value) {
    if (action === "apply" || action === "copy") {
      var source = presetBundle().presets.filter(function (preset) { return preset.id === id; })[0];
      if (action === "copy") { if (source) copyPreset(source); return; }
      if (source && contractRef.validate(source.settings)) {
        applyThroughStore(source);
      }
      return;
    }
    mutatePresets(function (bundle) {
      var index = bundle.presets.map(function (preset) { return preset.id; }).indexOf(id);
      if (index < 0) throw new Error("That preset no longer exists.");
      var preset = bundle.presets[index];
      if (action === "rename") preset.name = presetName(value);
      else if (action === "delete") {
        bundle.presets.splice(index, 1);
        Object.keys(bundle.heroPresets || {}).forEach(function (hero) { if (bundle.heroPresets[hero] === id) delete bundle.heroPresets[hero]; });
        if (bundle.heroDefault === id) bundle.heroDefault = null;
        if (bundle.sourcePresetId === id) { bundle.sourcePresetId = null; bundle.sourceWasMapped = false; }
      }
      else {
        var other = index + value;
        if (other < 0 || other >= bundle.presets.length) return false;
        bundle.presets[index] = bundle.presets[other]; bundle.presets[other] = preset;
        revealPresetId = id;
      }
    });
  }
  function requestDelete(preset) {
    closeBefore("delete");
    deletePreset = preset.id;
    setLabel("HPColorsPresetDeleteMessage", 'Delete "' + preset.name + '"? This removes the saved preset, not the settings on screen.');
    panel("HPColorsPresetDeleteDialog").AddClass("Open");
    panel("HPColorsPresetDeleteCancelButton").SetFocus();
  }
  function requestBundleReplacement() {
    closeBefore("bundle");
    var target = store(), entry = panel("HPColorsBundleCodeEntry");
    if (!target || typeof target.decodeBundleCode !== "function" || !entry) { setCodeStatus("Bundle replacement is unavailable.", "error"); return; }
    try {
      var text = String(entry.text || "").trim();
      if (!text) throw new Error("Paste a bundle code first.");
      var found = decodeCode(target, "Bundle", text);
      if (found.kind !== "Bundle") throw new Error("This is a settings code. Press IMPORT to apply it; REPLACE ALL needs a bundle code.");
      var next = found.decoded;
      if (!next || !contractRef.validate(next.settings)) throw new Error(UNUSABLE_CODE);
      closePicker(false); endGesture();
      bundleReplacement = clone(next);
      setLabel("HPColorsBundleReplaceMessage", "Restore this bundle's active settings and metadata? This overwrites ALL " + presetBundle().presets.length + " saved presets, including any that another window added, with this bundle's " + next.presets.length + " presets. This cannot be undone for the library.");
      panel("HPColorsBundleReplaceDialog").AddClass("Open");
      panel("HPColorsBundleReplaceCancelButton").SetFocus();
    } catch (/** @type {Loose} */ error) { trigger(entry, "HPC3NegativeShake"); setCodeStatus(String(error.message || error), "error"); }
  }
  function confirmBundleReplacement() {
    if (!bundleReplacement) return;
    // An edit still open would otherwise record a step naming the replaced library after history is dropped.
    closeFor(EDITOR_CLOSES);
    var next = bundleReplacement, before = historySnapshot(), target = store(), current = presetBundle();
    closeDialog("bundle");
    // NEW-tab dismissals and the colorblind choice are personal: a replaced bundle keeps this player's.
    ["newsDismissed", "colorblind"].forEach(function (key) {
      if (current[key] !== undefined) next[key] = current[key]; else delete next[key];
    });
    try {
      if (!contractRef.validate(next.settings)) throw new Error("Invalid bundle settings.");
      // The second argument says the player confirmed REPLACE ALL; no other caller passes it.
      if (!target || typeof target.replaceBundle !== "function" || !target.replaceBundle(next, true)) throw new Error("Bundle replacement refused; nothing changed.");
      syncPresetSelection(presetBundle());
      // Earlier undo steps name the replaced library and are dropped; the one left restores the previous settings and
      // rules (no preset) and keeps the new hero routing.
      var previous = JSON.parse(before);
      clearHistory();
      if (JSON.stringify([previous.settings, previous.rules]) !== JSON.stringify([config.settings, config.rules]))
        record(JSON.stringify({ settings: previous.settings, rules: previous.rules, metadata: null, sourcePresetId: "", sourceWasMapped: false }));
      setCodeStatus("Bundle replaced.", "ok");
    } catch (/** @type {Loose} */ error) { setCodeStatus(String(error.message || error), "error"); }
  }
  function selectedPreset(bundle) {
    return selectedPresetId === DEFAULT_PRESET_ID ? { id: DEFAULT_PRESET_ID, name: defaultName(bundle), settings: contractRef.defaults } :
      bundle.presets.filter(function (item) { return item.id === selectedPresetId; })[0];
  }
  function syncPresetSelection(bundle) {
    var selected = selectedPreset(bundle), baked = selectedPresetId === DEFAULT_PRESET_ID, source = applied().id;
    presetTiles.forEach(function (item) {
      item.tile.SetHasClass("Selected", item.id === selectedPresetId);
      item.tile.SetHasClass("Applied", item.id === source);
      item.tile.SetHasClass("HeroDefault", item.id === bundle.heroDefault);
    });
    var name = selected ? selected.id + "\n" + selected.name : "";
    if (selectedName !== name) {
      selectedName = name;
      panel("HPColorsPresetSelectedNameEntry").text = selected ? selected.name : "";
    }
    panel("HPColorsPresetSelectedNameEntry").enabled = !!selected;
    var index = bundle.presets.map(function (item) { return item.id; }).indexOf(selectedPresetId);
    ["Apply", "Rename", "Copy", "Delete", "Heroes", "Default"].forEach(function (role) {
      panel("HPColorsPresetSelected" + role + "Button").enabled = !!selected;
    });
    panel("HPColorsPresetSelectedUpButton").enabled = !baked && index > 0;
    panel("HPColorsPresetSelectedDownButton").enabled = !baked && index >= 0 && index < bundle.presets.length - 1;
    var toggle = panel("HPColorsPresetSelectedDefaultButton");
    toggle.SetHasClass("Checked", !!selected && bundle.heroDefault === selectedPresetId);
    var remove = panel("HPColorsPresetSelectedDeleteButton");
    remove.SetAttributeString("tooltip", baked ? "HIDE" : "DELETE");
    remove.FindChildrenWithClassTraverse("HPC3Glyph")[0].SetImage("s2r://panorama/images/icons/" + (baked ? "icon_eye_disabled.vsvg" : "delete_trash.vsvg"));
  }
  function selectPreset(id) {
    selectedPresetId = id;
    syncPresetSelection(presetBundle());
  }
  function refreshPresets() {
    var bundle = config && !retired ? presetBundle() : null;
    if (bundle) readNewsSaved(bundle);
    syncNews();
    if (!bundle || !contractRef || !panel("HPColorsPresetList")) return;
    closeDialog("delete"); closeDialog("bundle");
    var rows = bundle.presets;
    var hidden = Array.isArray(bundle.hiddenBakedPresetIds) && bundle.hiddenBakedPresetIds.indexOf(DEFAULT_PRESET_ID) >= 0;
    panel("HPColorsPresetDefault").SetHasClass("HPC3Hidden", hidden);
    setLabel("HPColorsPresetDefaultNameLabel", defaultName(bundle));
    setLabel("HPColorsPresetLibraryHeading", "LIBRARY · " + rows.length + "/" + limits().maxPresets);
    panel("HPColorsPresetRestoreButton").enabled = hidden;
    if (!selectedPreset(bundle) || selectedPresetId === DEFAULT_PRESET_ID && hidden) selectedPresetId = rows.length ? rows[0].id : hidden ? "" : DEFAULT_PRESET_ID;
    var libraryKey = JSON.stringify(rows.map(function (item) { return [item.id, item.name]; }));
    var changed = libraryKey !== librarySignature;
    if (changed) {
      librarySignature = libraryKey;
      // Reconcile by id, not index: rename/reorder preserves the scroll container, tile and focus.
      var list = panel("HPColorsPresetList");
      var previousTiles = presetTiles.length ? presetTiles.slice(1) : list.Children().filter(function (tile) {
        return !!tile.GetAttributeString("hpv3_preset_id", "");
      }).map(function (tile) { return { id: tile.GetAttributeString("hpv3_preset_id", ""), tile: tile }; });
      presetTiles = [{ id: DEFAULT_PRESET_ID, tile: panel("HPColorsPresetDefault") }];
      rows.forEach(function (preset, index) {
        var existing = previousTiles.filter(function (item) { return item.id === preset.id && valid(item.tile); })[0];
        var tile = existing && existing.tile;
        if (!tile) {
          var tileId;
          do { tileId = "HPColorsPresetItem" + (++tileSerial); } while (list.FindChild(tileId));
          tile = $.CreatePanel("Button", list, tileId);
        }
        if (!existing) {
          tile.AddClass("HPC3PresetTile"); tile.SetAttributeString("hpv3_preset_id", preset.id);
          var face = passive("Panel", tile, "", "HPC3PresetTileFace");
          passive("Label", face, "", "HPC3PresetTileName", preset.name);
          passive("Image", tile, "", "HPC3PresetSource").SetImage("s2r://panorama/images/icons/icon_checkmark.vsvg");
          passive("Image", tile, "", "HPC3PresetDefaultMark").SetImage("s2r://panorama/images/icons/icon_star_white.vsvg");
        }
        tile.SetPanelEvent("onactivate", function () { if (!retired && valid(tile)) selectPreset(preset.id); });
        tooltip(tile, function () { return tile.FindChildrenWithClassTraverse("HPC3PresetTileName")[0].text; }, true);
        tile.FindChildrenWithClassTraverse("HPC3PresetTileName")[0].text = preset.name;
        // Always a child: the Default tile, the earlier rows' tiles and this one are children and preset ids are unique.
        var before = list.Children()[index + 1];
        if (before !== tile) list.MoveChildBefore(tile, before);
        presetTiles.push({ id: preset.id, tile: tile });
      });
      previousTiles.forEach(function (item) {
        if (!rows.some(function (preset) { return preset.id === item.id; }) && valid(item.tile)) {
          delete panels[item.tile.id];
          item.tile.DeleteAsync(0);
        }
      });
    }
    syncPresetSelection(bundle);
    if (changed && revealPresetId) {
      var moved = presetTiles.filter(function (item) { return item.id === revealPresetId; })[0];
      if (moved) scrollTo(moved.tile);
    }
    revealPresetId = "";
    renderHeroPicker();
  }
  function selectedAction(action) {
    var bundle = presetBundle(), preset = selectedPreset(bundle);
    if (!preset) return;
    var baked = preset.id === DEFAULT_PRESET_ID, entry = panel("HPColorsPresetSelectedNameEntry");
    if (action === "heroes") { openHeroPicker(preset.id); return; }
    if (action === "default") { toggleHeroDefault(preset.id); return; }
    if (action === "delete") {
      if (!baked) { requestDelete(preset); return; }
      mutatePresets(function (next) {
        hideBakedDefault(next);
      });
      return;
    }
    if (!baked) { libraryAction(preset.id, action === "up" || action === "down" ? "move" : action, action === "up" ? -1 : action === "down" ? 1 : entry.text); return; }
    if (action === "copy") { copyPreset(null); return; }
    if (action === "rename") {
      mutatePresets(function (next) {
        var name = presetName(entry.text);
        if (!next.bakedPresetNameOverrides || typeof next.bakedPresetNameOverrides !== "object" || Array.isArray(next.bakedPresetNameOverrides)) next.bakedPresetNameOverrides = {};
        if (name === DEFAULT_PRESET_NAME) delete next.bakedPresetNameOverrides[DEFAULT_PRESET_ID];
        else next.bakedPresetNameOverrides[DEFAULT_PRESET_ID] = name;
      });
    } else if (action === "apply") {
      applyThroughStore({ id: DEFAULT_PRESET_ID, settings: contractRef.defaults });
    }
  }
  // Enter in the preset-name entry is a deliberate no-op: only SAVE NEW saves (a stray Enter must not).
  function noopSubmit() {}
  function bindPresets() {
    on("HPColorsPresetDefault", "onactivate", function () { selectPreset(DEFAULT_PRESET_ID); });
    tooltip(panel("HPColorsPresetDefault"), function () { return defaultName(presetBundle()); });
    ["Apply", "Rename", "Up", "Down", "Copy", "Delete", "Heroes", "Default"].forEach(function (role) {
      var target = panel("HPColorsPresetSelected" + role + "Button");
      if (!target) return;
      on(target.id, "onactivate", function () { if (!retired && target.enabled) selectedAction(role.toLowerCase()); });
    });
    on("HPColorsHeroSearchField", "ontextentrychange", function () { renderHeroPicker(true); });
    on("HPColorsPresetSaveButton", "onactivate", function () {
      var addedId = "";
      if (mutatePresets(function (bundle) {
        createPreset(bundle, config.settings, panel("HPColorsPresetNameEntry").text.trim());
        addedId = bundle.presets[bundle.presets.length - 1].id;
        // The first All Heroes user preset hides the baked default.
        hideBakedDefault(bundle);
        // The new preset holds the current settings, so it becomes the applied one and takes later edits.
        bundle.sourcePresetId = addedId; bundle.sourceWasMapped = false;
      })) {
        panel("HPColorsPresetNameEntry").text = "";
        selectPreset(addedId);
        var added = presetTiles.filter(function (item) { return item.id === addedId; })[0];
        if (added) scrollTo(added.tile);
      }
    });
    on("HPColorsPresetNameEntry", "ontextentrysubmit", noopSubmit);
    on("HPColorsPresetDeleteConfirmButton", "onactivate", function () {
      var id = deletePreset;
      closeDialog("delete");
      if (id) libraryAction(id, "delete");
    });
    on("HPColorsPresetRestoreButton", "onactivate", function () {
      if (mutatePresets(function (bundle) { bundle.hiddenBakedPresetIds = []; })) selectPreset(DEFAULT_PRESET_ID);
    });
  }

  // ---- Unreadable-save recovery: offered only when the store reports it; needs a second click ----
  function applySaveReset() {
    var root = host();
    if (!root) return;
    root.SetHasClass("SaveResetAvailable", saveResetAvailable);
    root.RemoveClass("SaveResetConfirming");
  }
  function setSaveResetAvailable(available) {
    saveResetAvailable = available === true;
    if (contractRef) applySaveReset();
  }
  function confirmSaveReset() {
    var root = host();
    var target = store();
    if (!root || !saveResetAvailable || !root.BHasClass("SaveResetConfirming")) return;
    root.RemoveClass("SaveResetConfirming");
    if (!target || typeof target.resetUnreadableSave !== "function") return;
    var done = false;
    try { done = target.resetUnreadableSave(true) === true; } catch (error) {
      // HPV3_DEBUG $.Msg("[HPV3] save reset failed: " + error);
    }
    if (done) setSaveResetAvailable(false);
  }

  // ---- Status labels and share codes (hooks on $.HPColorsV3Store) ----
  function setLabel(id, text, tone) {
    var label = panel(id);
    if (!label) return;
    label.text = String(text === undefined || text === null ? "" : text);
    label.SetHasClass("ToneOk", tone === "ok");
    label.SetHasClass("ToneBusy", tone === "busy");
    label.SetHasClass("ToneError", tone === "error");
  }
  function setCodeStatus(text, tone) {
    codeStatusWrites++;
    codeStatusText = String(text === undefined || text === null ? "" : text);
    setLabel("HPColorsCodeStatus", text, tone);
  }
  var menuApi = {
    getRoot: function () { return activeRoot; },
    getSettings: function () { return config ? clone(config.settings) : null; },
    getRules: function () { return config ? clone(config.rules) : {}; },
    applySettings: applySettings,
    editSettings: editSettings,
    applyPresetSettings: applyPresetSettings,
    finishEdits: finishEdits,
    hydrateSettings: hydrateSettings,
    setSaveStatus: function (text, tone) {
      setLabel("HPColorsSaveStatus", text, tone);
      if (!publicationResolved && String(text).indexOf("UNAVAILABLE") === 0) resolvePublication();
    },
    setCodeStatus: setCodeStatus,
    setSaveResetAvailable: setSaveResetAvailable,
    refreshPresets: refreshPresets,
  };
  // Either paste box takes either code kind: its own first; if both fail, report the first error that is not a
  // kind mismatch.
  var WRONG_KIND = "Use the matching settings or bundle paste box for this code.";
  function decodeCode(target, kind, text) {
    var kinds = [kind, kind === "Settings" ? "Bundle" : "Settings"], errors = [];
    for (var i = 0; i < kinds.length; i++) {
      var decoder = target["decode" + kinds[i] + "Code"];
      if (typeof decoder !== "function") continue;
      try { return { kind: kinds[i], decoded: decoder(text) }; } catch (error) { errors.push(error); }
    }
    var useful = errors.filter(function (error) { return !error || error.message !== WRONG_KIND; });
    throw useful[0] || errors[0] || new Error("Share code validation is unavailable; nothing changed.");
  }
  function codeAction(kind, action) {
    var target = store();
    var method = (action === "copy" ? "export" : "import") + kind + "Code";
    var entry = panel("HPColors" + kind + "CodeEntry");
    if (!target || typeof target[method] !== "function" || !entry || !config) {
      if (action !== "copy") trigger(entry, "HPC3NegativeShake");
      setCodeStatus("Share codes are unavailable.", "error"); return;
    }
    var noun = kind === "Settings" ? "Settings code" : "Bundle code";
    try {
      if (action === "copy") {
        var code = String(target[method](clone(config.settings)));
        entry.text = code;
        var copied = copyText(code, entry, null);
        setCodeStatus(copied ? noun + " copied." : "Code is in the box; copy it manually.", copied ? "ok" : "");
        return;
      }
      var text = String(entry.text || "").trim();
      if (!text) { $.DispatchEvent("TextEntryInsertFromClipboard", entry); text = String(entry.text || "").trim(); }
      if (!text) { trigger(entry, "HPC3NegativeShake"); setCodeStatus("Paste a code first.", "error"); return; }
      var writes = codeStatusWrites;
      // The code, not the box, decides what IMPORT does: a settings code applies, a bundle appends presets.
      var found = decodeCode(target, kind, text);
      kind = found.kind; noun = kind === "Settings" ? "Settings code" : "Bundle code"; method = "import" + kind + "Code";
      var candidate = kind === "Bundle" ? found.decoded && found.decoded.settings : found.decoded;
      if (!contractRef.validate(candidate)) throw new Error(UNUSABLE_CODE);
      if (typeof target[method] !== "function") throw new Error("Share codes are unavailable.");
      var settings = target[method](text);
      if (settings) {
        if (!contractRef.validate(settings)) { trigger(entry, "HPC3NegativeShake"); setCodeStatus(UNUSABLE_CODE, "error"); return; }
        if (kind !== "Bundle") editSettings(settings);
      }
      // Keep a warning the store wrote during import (for example a newer-version code).
      if (codeStatusWrites === writes || !codeStatusText) setCodeStatus(kind === "Bundle" ? "Presets imported." : noun + " imported.", "ok");
    } catch (/** @type {Loose} */ error) {
      // HPV3_DEBUG $.Msg("[HPV3] code " + kind + " " + action + " failed: " + error + " stack=" + String(error && error.stack || "").split("\n").slice(0, 4).join(" | "));
      setCodeStatus(error && error.message ? String(error.message) : "That code could not be read.", "error");
      if (action !== "copy") trigger(entry, "HPC3NegativeShake");
    }
  }

  // CLOSE button, ESC button and backdrop of an informational dialog all just close it.
  function bindChrome() {
    (/** @type {Panel} */ (activeRoot)).FindChildrenWithClassTraverse("HPC3GlyphButton").forEach(function (target) {
      tooltip(target, function () { return target.GetAttributeString("tooltip", ""); });
    });
    on("HPColorsUndoButton", "onactivate", undo);
    on("HPColorsShowBoundsToggle", "onactivate", toggleBounds);
    COLORBLIND_TYPES.forEach(bindColorblind);
    on("HPColorsPreviewCreditsButton", "onactivate", openCredits);
    on("HPColorsPreviewDonateButton", "onactivate", function () {
      if (retired) return;
      try {
        if (typeof $.DispatchEvent === "function") $.DispatchEvent("ExternalBrowserGoToURL", LINKS.donate);
      } catch (error) { /* The external browser is optional. */ }
    });
    on("HPColorsPreviewFeedbackButton", "onactivate", openFeedback);
    on("HPColorsFeedbackNameButton", "onactivate", copyFeedback);
    bindDialogs();
    on("HPColorsUpdateDownloadButton", "onactivate", openUpdateDownload);
    on("HPColorsResetPageButton", "onactivate", requestReset);
    on("HPColorsResetPageConfirmButton", "onactivate", confirmReset);
    on("HPColorsBundleReplaceButton", "onactivate", requestBundleReplacement);
    on("HPColorsBundleReplaceConfirmButton", "onactivate", confirmBundleReplacement);
    bindPicker();
    bindConditions();
    bindPresets();
    var menu = contractRef.menu;
    menu.pages.forEach(function (page, index) {
      on(page.navId, "onactivate", function () { goToPage(index); });
    });
    (menu.news || []).forEach(function (item) {
      on(item.buttonId, "onactivate", function () { openNews(item); });
      on(item.dismissId, "onactivate", function () { dismissNews([item.id]); });
    });
    on("HPColorsNewClearAllButton", "onactivate", function () { dismissNews(newsShowing().map(function (item) { return item.id; })); });
    on("HPColorsShareButton", "onactivate", function () {
      goToPage(pageIndexOf(PAGE_PRESETS));
    });
    menu.groups.forEach(function (group) {
      on(group.subNavId, "onactivate", function () { activateGroup(group); });
      on(group.resetId, "onactivate", function () { resetGroup(group); });
      (group.sides || []).forEach(function (tab) { on(tab.id, "onactivate", function () { selectSide(tab.side); }); });
      on(group.id, "onmouseover", function () {
        if (panel(group.id) && !panel(group.id).BHasClass("Active")) selectGroup(null);
      });
    });
    menu.folds.forEach(function (fold) {
      on(fold.toggleId, "onactivate", function () { if (panel(fold.id)) panel(fold.id).ToggleClass("Open"); });
    });
    on("HPColorsSearchField", "ontextentrychange", function () {
      if (menuIsOpen() && panel("HPColorsSearchField")) applySearch(panel("HPColorsSearchField").text);
    });
    on("HPColorsCloseButton", "onactivate", function () { setMenuOpen(false); });
    on("HPColorsResetSaveButton", "onactivate", function () { if (host() && saveResetAvailable) host().ToggleClass("SaveResetConfirming"); });
    on("HPColorsResetSaveConfirmButton", "onactivate", confirmSaveReset);
    ["Settings", "Bundle"].forEach(function (kind) {
      on("HPColors" + kind + "CopyButton", "onactivate", function () { codeAction(kind, "copy"); });
      on("HPColors" + kind + "ImportButton", "onactivate", function () { codeAction(kind, "import"); });
    });
  }

  // One walk per boot attempt instead of a FindChildTraverse per id.
  function collect(parent, found) {
    var children = parent.Children();
    // The one validity check per panel: inside boot's synchronous pass a `found` panel is trusted without re-asking.
    for (var i = 0; i < children.length; i++) {
      if (!valid(children[i])) continue;
      if (children[i].id) found[children[i].id] = children[i];
      collect(children[i], found);
    }
  }

  function boot() {
    var root = $.GetContextPanel();
    if (retired || !valid(root)) return;
    if (activeRoot !== root) {
      if (pending) $.CancelScheduled(pending);
      stopIdentityWatch(); resetEscapeWatch();
      setSupporterStripOpen(false);
      activeRoot = root;
      pending = null;
      generation++;
      retryCount = 0;
      panels = Object.create(null); shownNav = {}; shownRow = {};
      hueThumbs = Object.create(null);
      conditionImages = [];
      presetTiles = []; heroTiles = []; librarySignature = ""; selectedName = "";
      bound = Object.create(null);
      gesture = null; DIALOGS.forEach(function (entry) { if (entry.forget) entry.forget(); });
      nativeHex = null; nativeBound = null;
      ready = false;
      // HPV3_DEBUG lastMissing = "";
      if (answerJob) $.CancelScheduled(answerJob);
      answerJob = null;
      cancelGesturePublish();
      if (loadFallback) $.CancelScheduled(loadFallback);
      loadFallback = null;
      clearHistory();
      publisherEpoch = Date.now().toString(36) + ":" + Math.random().toString(36).slice(2);
      lastPublishedAt = -Infinity;
      hudPainter.retire();
      var top = topPanel();
      showBounds = !!top && top.GetAttributeString(BOUNDS_ATTR, "") === "1";
      readColorblind();
    }
    var contract = $.HPColorsV3Settings;
    if (contract && (contractRef !== contract || !config || config.epoch !== publisherEpoch)) {
      // No cross-context process cache exists here (no GameUI); warm reloads use the retired instance's settings.
      var initial = inherited && contract.validate(inherited.settings) ? inherited.settings
        : config && contractRef === contract && contract.validate(config.settings) ? config.settings : contract.defaults;
      publicationResolved = !!(inherited && contract.validate(inherited.settings) || !store());
      // The route key travels too: a reload must not re-route over a preset applied by hand.
      if (inherited) routedKey = inherited.routedKey || "";
      config = { magic: contract.magic, epoch: publisherEpoch, revision: 0, settings: clone(initial), rules: clone(inherited && inherited.rules || config && config.rules || {}) };
      contractRef = contract;
      heroKeys = Object.create(null); heroByKey = Object.create(null);
      contract.heroes.forEach(function (hero) {
        heroByKey[hero.key] = hero;
        [hero.name, hero.nameToken].forEach(function (name) {
          var token = name.toUpperCase(); if (!heroKeys[token]) heroKeys[token] = hero.key;
        });
      });
      ruleRows = {}; rowCells = new Map(); requirementRows = {};
      requirementList = []; requirementIds = [];
      requirementKeys = {};
      // One pass over the controls: key|side -> row (unique in the contract).
      contract.controls.forEach(function (row) {
        requirementRows[row.key + "|" + row.side] = row;
        if (row.requires || row.key === "hpType" && !drawsVertical()) {
          requirementList.push(row);
          requirementIds.push(controlType(row).ids(row).filter(Boolean));
        }
        (row.requires || []).forEach(function readKeys(condition) {
          if (condition.any) condition.any.forEach(readKeys); else requirementKeys[condition.key] = true;
        });
      });
      contract.slots.forEach(function (slot) {
        ruleRows[slot.slot] = requirementRows[slot.setting + "|" + slot.side];
        rowCells.set(ruleRows[slot.slot], slot.slot);
      });
      effectiveSettings = null; lastPublishedRevision = -1;
      replace(config.settings, config.rules);
      inherited = null;
      searchWords = null;
      if (publicationResolved) publish();
      else if (!loadFallback) {
        var loadToken = generation;
        loadFallback = $.Schedule(30, function () {
          loadFallback = null;
          if (!retired && loadToken === generation && valid(activeRoot)) resolvePublication();
        });
      }
    }
    if (handlerId === null) handlerId = $.RegisterForUnhandledEvent("ClientUI_FireOutput", answer);
    if (ready) return;
    var missingIds = [];
    if (!contract) missingIds.push("HPColorsV3Settings");
    else {
      var found = Object.create(null);
      collect(root, found);
      panels = found; shownActive = {}; shownNav = {}; shownRow = {};
      // A reincluded menu inherits the side class of the old context: the mirror starts from it.
      shownSide = found[contract.menu.rootId] && found[contract.menu.rootId].BHasClass("HPC3SideAlly") ? "ally" : "enemy";
      contract.ids.forEach(function (id) { if (id !== "HPColorsNativePicker" && !found[id]) missingIds.push(id); });
      booting = true;
      try {
        bindChrome();
        for (var i = 0; i < contract.controls.length; i++) {
          bindControl(contract.controls[i]);
          sync(contract.controls[i]);
        }
        syncRequirements();
      } finally { booting = false; }
      if (pageIndex < 0) pageIndex = contract.menu.startPage || 0;
      showPage(pageIndex);
      // refreshPresets (which keeps the saved list) waits for a complete boot; a boot that is still retrying
      // a missing control reads the list here.
      if (config) readNewsSaved(presetBundle());
      syncNews();
      syncNavDots();
      selectSide(shownSide);
    }
    if (!missingIds.length) {
      ready = true;
      host().SetAttributeString("hpv3_boot", "ready");
      applySaveReset();
      syncUndo();
      refreshPresets();
      syncBounds(); syncColorblind();
      syncPreview();
      if (menuIsOpen()) setSupporterStripOpen(true);
      // Releases a previous context's HUD wash while a cold load is still pending.
      hudPainter.refresh();
      var target = store();
      if (target && typeof target.attach === "function" && storeRoot !== root) {
        storeRoot = root;
        try { target.attach(menuApi); } catch (error) {
          // HPV3_DEBUG $.Msg("[HPV3] store attach failed: " + error);
        }
      }
      renderIdentity();
      startIdentityWatch();
      // HPV3_DEBUG $.Msg("[HPV3] menu boot " + contractRef.version);
      return;
    }
    // HPV3_DEBUG var missingKey = missingIds.join(", ");
    // HPV3_DEBUG if (missingKey !== lastMissing) { lastMissing = missingKey; $.Msg("[HPV3] menu missing controls: " + missingKey); };
    if (!pending && retryCount < 6) {
      var token = generation;
      pending = $.Schedule(Math.min(0.1 * Math.pow(2, retryCount), 2), function menuRetry() {
        if (token !== generation) return;
        pending = null;
        if (valid(root)) boot();
      });
      retryCount++;
    }
  }

  $.HPColorsMenuBoot = boot;
  // Read by the QOLLOCK bridge: false until the contract is loaded, then the live HPC3Open state.
  $.HPColorsMenuIsOpen = function () { return !!contractRef && menuIsOpen(); };
  $.HPColorsMenuToggle = function () {
    if (!valid(activeRoot) || !contractRef || !host()) return;
    setMenuOpen(!menuIsOpen());
  };
  // ESC closes the first open dialog, else clears the search, else closes the editor; only a closed editor returns false so stock resume runs.
  $.HPColorsMenuCancel = function () {
    if (!valid(activeRoot) || !contractRef || !host()) return false;
    var root = host();
    if (!root.BHasClass("HPC3Open")) return false;
    for (var i = 0; i < DIALOGS.length; i++) if (dialogOpen(DIALOGS[i])) { closeDialog(DIALOGS[i].id, true); return true; }
    if (root.BHasClass("Searching")) clearSearch();
    else setMenuOpen(false);
    return true;
  };
})();

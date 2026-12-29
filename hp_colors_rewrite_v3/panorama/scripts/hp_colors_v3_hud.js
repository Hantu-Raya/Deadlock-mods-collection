(function () {
  "use strict";
  /** @type {PanelGuard} */ function valid(panel) {
    try { return !!panel && panel.IsValid(); } catch (error) { return false; }
  }
  function passive(type, parent, id, className, text) {
    var child = $.CreatePanel(type, parent, id); child.hittest = false;
    if (className) child.AddClass(className);
    if (text !== undefined) child.text = text;
    return child;
  }
  function create(env) {
    var /** @type {Loose} */ shared = null, shownKey = "";
    var HUD_TEXTURE = 'url("s2r://panorama/images/hud/healthbar/healthbar_fill_texture_png.vtex")';
    var HUD_WHITE = "#FFFFFF";
    var HUD_PROPS = ["backgroundImage", "backgroundColor", "washColor"];
    var hud = { root: /** @type {Panel | null} */ (null), chain: /** @type {Loose} */ (null), container: /** @type {Panel | null} */ (null), owner: /** @type {Loose} */ (null), stale: /** @type {Array<Loose>} */ ([]), job: /** @type {number | null} */ (null) };
    // Add every setting that paintHud or legacyWanted reads.
    var HUD_KEYS = ["enabled", "hudHealthColorMode", "hudHealthColor", "teamAmberColor", "teamSapphireColor", "hudShieldStyle"];
    // A cleared wash waits for a health update, so OFF writes white.
    function show(next) {
      var key = "";
      for (var i = 0; i < HUD_KEYS.length; i++) { var value = next[HUD_KEYS[i]]; key += (i ? ":" : "") + (value == null ? "" : value); }
      shared = next;
      if (key !== shownKey) { shownKey = key; paintHud(); }
    }
    function retire() {
      if (hud.job) $.CancelScheduled(hud.job);
      if (legacy.job) $.CancelScheduled(legacy.job);
      hud.job = null; legacy.job = null;
      shared = null; shownKey = "";
    }
    function hudRoot() {
      /** @type {Panel | null} */ var top = null;
      for (var node = env.root(), depth = 0; valid(node) && depth < 32; depth++) {
        if (node.id === "Hud") return node;
        top = node; node = node.GetParent();
      }
      return valid(top) ? top.FindChildTraverse("Hud") : null;
    }
    function writeHud(owner, property, value) {
      if (!owner || owner.styles[property] === value || !valid(owner.panel)) return;
      try { owner.panel.style[property] = value; owner.styles[property] = value; }
      catch (error) {
        delete owner.styles[property];
        // HPV3_DEBUG $.Msg("[HPV3] HUD health write failed for " + property + ": " + error);
      }
    }
    function releaseHud(owner) { HUD_PROPS.forEach(function (property) { writeHud(owner, property, null); }); }
    function recoverHud(owner) {
      if (!owner || owner.styles.washColor == null) return;
      var now = owner.panel.style.washColor;
      if (now === null || now === undefined || String(now) === "") { delete owner.styles.washColor; delete owner.styles.backgroundColor; }
    }
    function releasePending(owner) {
      return !!owner && valid(owner.panel) && HUD_PROPS.some(function (property) { return owner.styles[property] !== null; });
    }
    function retryStale() {
      hud.stale = hud.stale.filter(function (owner) { releaseHud(owner); return releasePending(owner); });
    }
    function resolveHud() {
      var chain = hud.chain, intact = !!chain && valid(hud.root);
      for (var i = 0; intact && i < chain.length; i++) intact = valid(chain[i].panel) && chain[i].panel.GetParent() === chain[i].parent;
      if (intact) return true;
      releaseHud(hud.owner);
      if (releasePending(hud.owner)) hud.stale.push(hud.owner);
      hud.chain = null; hud.container = null; hud.owner = null;
      hud.root = hudRoot();
      if (!valid(hud.root)) return false;
      var container = hud.root.FindChildTraverse("health_and_abilities_container");
      var bars = valid(container) ? container.FindChildTraverse("hud_health_bars") : null;
      var bar = valid(bars) ? bars.FindChildTraverse("health_bar") : null;
      var left = valid(bar) ? bar.FindChildTraverse("health_bar_Left") : null;
      if (!valid(left) || left.GetParent() !== bar) return false;
      var links = [];
      for (var /** @type {Panel | null} */ node = left; valid(node) && node !== hud.root && links.length < 32; node = node.GetParent()) links.push({ panel: node, parent: node.GetParent() });
      if (!links.length || links[links.length - 1].parent !== hud.root) return false;
      links.push({ panel: hud.root, parent: hud.root.GetParent() });
      var owner = null;
      hud.stale = hud.stale.filter(function (entry) { if (entry.panel !== left) return true; owner = entry; return false; });
      hud.chain = links; hud.container = container; hud.owner = owner || { panel: left, styles: {} };
      return true;
    }
    function paintHud() {
      if (hud.job) { $.CancelScheduled(hud.job); hud.job = null; }
      var live = !!shared && shared.enabled === true;
      retryStale();
      var found = resolveHud(), /** @type {string | null} */ color = null;
      if (found && live) {
        var mode = shared.hudHealthColorMode;
        if (mode === "custom") color = shared.hudHealthColor;
        else if (mode === "team") {
          var team1 = (/** @type {Panel} */ (hud.container)).BHasClass("team1"), team2 = (/** @type {Panel} */ (hud.container)).BHasClass("team2");
          if (team1 !== team2) color = team1 ? shared.teamAmberColor : shared.teamSapphireColor;
        } else color = HUD_WHITE;
      }
      if (color) {
        recoverHud(hud.owner);
        writeHud(hud.owner, "backgroundImage", HUD_TEXTURE);
        writeHud(hud.owner, "backgroundColor", HUD_WHITE);
        writeHud(hud.owner, "washColor", color);
      } else releaseHud(hud.owner);
      syncLegacy(found);
      var refusedRelease = hud.stale.length > 0 || (!color && releasePending(hud.owner));
      if (!live && !refusedRelease) return;
      hud.job = $.Schedule(live && !found ? 5 : 1, function hudWatch() {
        hud.job = null;
        if (valid(env.root())) paintHud();
      });
    }

    // D = max(max HP, h+shield+barrier+recent loss); the game writes lower = h/D.
    var LEGACY_ATTR = "hpc3_legacy_shield";
    var LEGACY_OWN = { label: "HPColorsLegacyHealthLabel", zero: "HPColorsLegacyShieldZero", lines: "HPColorsLegacyLines",
      barrier: "HPColorsLegacyBarrier", barrierNumber: "HPColorsLegacyBarrierNumber" };
    var LEGACY_RAT_KING = "#C8A165";
    var LEGACY_RAT_KING_HERO = "hero_ratking";
    var LEGACY_BARRIER_STYLE = { backgroundColor: "rgba(0, 0, 0, 0.6)", border: "2px solid #10130D", borderRadius: "3px",
      ignoreParentFlow: "true", horizontalAlign: "right", transform: "rotateZ(12deg)", marginTop: "30px" };
    var /** @type {Array<Loose>} */ LEGACY_LAYOUT = [["regen", { width: "115px", horizontalAlign: "right", marginTop: "5px", marginRight: "10px" }],
      ["healCounters", { marginLeft: "35px", marginTop: "30px" }], ["damageCounters", { marginLeft: "35px", marginTop: "160px" }],
      ["box", { marginRight: "10px" }], ["numbers", { marginRight: "23px", visibility: "visible" }],
      ["shieldLeft", { backgroundColor: "#4BDC68" }]];
    var LEGACY_QOL_THEMES = ["minimalist_healthbar_active", "fg_healthbar_active", "klutz_healthbar_active",
      "budhud_healthbar_active", "minecraft_healthbar_active"];
    var LEGACY_QOL_HIDDEN = "minecraft_healthbar_active";
    // Margin longhands and horizontalAlign throw when cleared alone.
    var LEGACY_OWNED = [["regen", "width"], ["regen", "margin"], ["regen", "horizontalAlign"], ["healCounters", "margin"], ["damageCounters", "margin"], ["box", "margin"],
      ["numbers", "margin"], ["numbers", "visibility"], ["shieldLeft", "backgroundColor"], ["shield", "visibility", "collapse"],
      ["merged", "visibility", "visible"], ["armor", "visibility"], ["lines", "visibility", "visible"], ["current", "opacity", "1"],
      ["bulletBox", "visibility"], ["bullet", "opacity", "1"], ["techBox", "visibility", "collapse"], ["tech", "opacity", "1"]];
    // A due job runs once per frame: 1/120 means every frame up to 120 fps.
    var LEGACY_FRAME = 1 / 120;
    var LEGACY_SAMPLE_FAST_MS = 50, LEGACY_SAMPLE_SLOW_MS = 100, LEGACY_IDLE_S = 0.1;
    var LEGACY_SCALED = ["health", "damage", "heal"];
    var legacy = { job: /** @type {number | null} */ (null), container: /** @type {Panel | null} */ (null), p: /** @type {Loose} */ (null), styles: {}, scale: 1, scaled: {}, read: /** @type {Loose} */ (null), fullAt: NaN, qolFor: /** @type {Panel | null} */ (null), qol: false, themed: false,
      label: /** @type {Panel | null} */ (null), zero: /** @type {Panel | null} */ (null), lines: /** @type {Panel | null} */ (null), linesMax: NaN, text: "", colorKey: "", colorTicks: 0,
      barrierBar: /** @type {Panel | null} */ (null), barrierParts: false, barrierNumber: /** @type {Panel | null} */ (null), barrierPeak: 0, barrierFill: NaN, barrierText: "", revalidate: false };
    function legacyWanted() {
      return !!shared && shared.enabled === true && shared.hudShieldStyle === "separate";
    }
    function legacyReset(container, p) {
      legacy.container = container; legacy.p = p; legacy.styles = {}; legacy.scale = p ? NaN : 1; legacy.scaled = {};
      legacy.read = null; legacy.fullAt = NaN; legacy.text = ""; legacy.colorKey = ""; legacy.linesMax = NaN;
      legacy.label = p ? p.box.FindChildTraverse(LEGACY_OWN.label) : null;
      legacy.zero = p ? p.bulletBox.FindChildTraverse(LEGACY_OWN.zero) : null;
      legacy.lines = p ? legacySibling(p.lines, true) : null;
      legacy.barrierBar = p ? legacyOwnBarrier(p) : null; legacy.barrierParts = false;
      legacy.barrierNumber = p && p.techBox ? p.techBox.FindChildTraverse(LEGACY_OWN.barrierNumber) : null;
      legacy.barrierPeak = 0; legacy.barrierFill = NaN; legacy.barrierText = "";
    }
    function legacyOwnBarrier(p) {
      var list = valid(p.shield) && valid(p.shield.GetParent()) ? p.shield.GetParent().Children() : [];
      for (var i = 0; i < list.length; i++) if (list[i].BHasClass(LEGACY_OWN.barrier)) return list[i];
      return null;
    }
    function legacyPanels(container) {
      if (!valid(container)) return null;
      var bars = container.FindChildTraverse("hud_health_bars"), regen = container.FindChildTraverse("HealthRegenAndTotal");
      var byId = function (parent, id) { return valid(parent) ? parent.FindChildTraverse(id) : null; };
      var byClass = function (parent, name) {
        var list = valid(parent) ? parent.FindChildrenWithClassTraverse(name) : [];
        for (var i = 0; i < list.length; i++) if (list[i].id !== LEGACY_OWN.label && list[i].id !== LEGACY_OWN.zero && list[i].id !== LEGACY_OWN.barrierNumber) return list[i];
        return null;
      };
      var p = { bars: bars, regen: regen, health: byId(bars, "health_bar"), damage: byId(bars, "pending_incoming_damage"),
        heal: byId(bars, "pending_incoming_heal"), merged: byId(bars, "shield_bar_2"), armor: byId(bars, "ratking_armor_bar"), shield: byId(bars, "shield_bar"),
        shieldLeft: byId(bars, "shield_bar_Left"), lines: legacySibling(byId(bars, "healthLines"), false),
        numbers: byClass(regen, "shieldNumbersContainer"), box: byClass(regen, "healthContainer"), bulletBox: byId(regen, "BulletShieldNumbers") };
      p.bullet = byClass(p.bulletBox, "progress_bar_current"); p.bulletMax = byClass(p.bulletBox, "progress_bar_max");
      p.current = byClass(p.box, "currentHealthLabel"); p.total = byClass(p.box, "totalHealthLabel");
      for (var key in p) if (!valid(p[key])) return null;
      p.techBox = byId(regen, "TechShieldNumbers"); p.tech = byClass(p.techBox, "progress_bar_current");
      if (!valid(p.techBox) || !valid(p.tech)) p.techBox = p.tech = null;
      p.healCounters = byId(regen, "RecentHealContainer"); p.damageCounters = byId(regen, "RecentDamageContainer");
      return p;
    }
    function legacySibling(lines, own) {
      var list = valid(lines) && valid(lines.GetParent()) ? (/** @type {Panel} */ (lines.GetParent())).Children() : [];
      for (var i = 0; i < list.length; i++) if (list[i].id === "healthLines" && list[i].BHasClass(LEGACY_OWN.lines) === own) return list[i];
      return null;
    }
    function legacyStyle(panel, id, property, value) {
      if (legacy.styles[id] === value || !valid(panel)) return;
      try { panel.style[property] = value; legacy.styles[id] = value; }
      catch (error) {
        delete legacy.styles[id];
        // HPV3_DEBUG $.Msg("[HPV3] legacy shield write failed: " + id + " " + error);
      }
    }
    function writeLegacy(key, property, value) { legacyStyle(legacy.p[key], key + "." + property, property, value); }
    function showLegacy(id, panel, shown) { legacyStyle(panel, id + ".visibility", "visibility", shown ? "visible" : "collapse"); }
    function scaleLegacy(k, all) {
      legacy.scale = k;
      for (var i = 0; i < LEGACY_SCALED.length; i++) {
        var key = LEGACY_SCALED[i];
        if (legacy.scaled[key] === k || i > 0 && !all) continue;
        try { legacy.p[key].max = k; legacy.scaled[key] = k; } catch (error) { legacy.scaled[key] = NaN; }
      }
    }
    /** @type {Panel | null} */ var legacyIdleFor = null;
    function releaseLegacy(container) {
      if (legacy.job) { $.CancelScheduled(legacy.job); legacy.job = null; }
      if (container !== null && legacyIdleFor === container && !legacy.p) return;
      var mark = valid(container) ? container.GetAttributeString(LEGACY_ATTR, "") : "";
      var p = legacy.p && legacy.container === container ? legacy.p : null;
      if (!p && mark !== "") p = legacyPanels(container);
      if (p) {
        LEGACY_OWNED.forEach(function (entry) {
          var panel = p[entry[0]], property = entry[1];
          if (!valid(panel) || mark === "2" && LEGACY_LAYOUT.some(function (layout) { return layout[0] === entry[0]; })) return;
          try {
            if (entry[2]) panel.style[property] = entry[2];
            panel.style[property] = property === "horizontalAlign" ? "center" : null;
          }
          catch (error) {
            // HPV3_DEBUG $.Msg("[HPV3] legacy shield release failed: " + entry[0] + "." + property + " " + error);
          }
        });
        LEGACY_SCALED.forEach(function (key) { if (valid(p[key])) try { p[key].max = 1; } catch (error) {} });
        [valid(p.box) ? p.box.FindChildTraverse(LEGACY_OWN.label) : null, valid(p.bulletBox) ? p.bulletBox.FindChildTraverse(LEGACY_OWN.zero) : null,
          legacySibling(p.lines, true), legacyOwnBarrier(p), valid(p.techBox) ? p.techBox.FindChildTraverse(LEGACY_OWN.barrierNumber) : null].forEach(function (panel) {
          if (valid(panel)) try { panel.style.visibility = "collapse"; } catch (error) {}
        });
        if (valid(container)) container.SetAttributeString(LEGACY_ATTR, "");
      }
      legacyReset(null, null);
      legacyIdleFor = !p && mark === "" && valid(container) ? container : null;
    }
    function legacyTheme(container) {
      if (legacy.qolFor !== container) { legacy.qolFor = container; legacy.qol = !!container.FindChildTraverse("currentHealthOverHearts"); }
      if (!legacy.qol) return "";
      for (var i = 0; i < LEGACY_QOL_THEMES.length; i++) if (container.BAscendantHasClass(LEGACY_QOL_THEMES[i])) return LEGACY_QOL_THEMES[i];
      return "";
    }
    function syncLegacy(found) {
      var container = found ? hud.container : null;
      if (legacy.container && legacy.container !== container) releaseLegacy(legacy.container);
      if (!valid(container)) return;
      var theme = legacyWanted() ? legacyTheme(container) : null;
      if (theme === null || theme === LEGACY_QOL_HIDDEN) { releaseLegacy(container); return; }
      if (legacy.p && legacy.themed !== (theme !== "")) releaseLegacy(container);
      if (!legacy.p) {
        var p = legacyPanels(container);
        if (!p) return;
        legacyReset(container, p);
        legacyIdleFor = null;
        legacy.themed = theme !== "";
        container.SetAttributeString(LEGACY_ATTR, legacy.themed ? "2" : "1");
        if (!legacy.themed) LEGACY_LAYOUT.forEach(function (entry) { for (var property in entry[1]) writeLegacy(entry[0], property, entry[1][property]); });
      }
      if (!legacy.job) legacyTick();
    }
    function legacyInt(text) { var match = /^\s*(?:\/\s*)?(\d+)\s*$/.exec(String(text)); return match ? Number(match[1]) : NaN; }
    function forgetLegacy(id) { delete legacy.styles[id + ".visibility"]; delete legacy.styles[id + ".color"]; delete legacy.styles[id + ".marginRight"]; }
    function legacyOwnLabel(parent, id, className, over, text) {
      var label = passive("Label", parent, id, className, text); label.style.visibility = "collapse";
      try { label.style.ignoreParentFlow = "true"; } catch (error) {}
      parent.MoveChildAfter(label, over);
      forgetLegacy(id);
      return label;
    }
    function legacyLines(max) {
      var game = legacy.p.lines;
      if (!legacy.lines) {
        legacy.lines = passive("Panel", game.GetParent(), "healthLines", LEGACY_OWN.lines);
        game.GetParent().MoveChildAfter(legacy.lines, game);
        legacy.linesMax = NaN; forgetLegacy("ownLines");
      }
      if (legacy.linesMax !== max) {
        legacy.linesMax = max;
        legacy.lines.RemoveAndDeleteChildren();
        var count = Math.floor(max / 250);
        for (var i = 1; i <= (count > 50 ? 0 : count); i++) {
          passive("Panel", legacy.lines, "", i * 250 % 1000 === 0 ? "line_large" : "line_small").style.position = "0px " + (100 * (1 - i * 250 / max)).toFixed(3) + "% 0px";
        }
      }
      return legacy.lines;
    }
    function legacyTick() {
      legacy.job = null;
      if (!legacyWanted() || !legacy.p) return;
      var p = legacy.p, r = legacy.read, now = Date.now(), lower = NaN, upper = NaN, top = NaN, points = NaN;
      var full = !r || !(now - legacy.fullAt < (r.capacity || r.barrier || legacy.scale !== 1 ? LEGACY_SAMPLE_FAST_MS : LEGACY_SAMPLE_SLOW_MS));
      try {
        if (r && !r.barrier && !(r.shieldValue > 0)) {
          lower = Number(p.health.lowervalue); top = Number(p.armor.uppervalue);
          if (!full && lower === r.lower && top === r.top) return legacySchedule();
          upper = Number(p.merged.uppervalue);
          if (top !== lower) full = true;
        } else {
          lower = Number(p.health.lowervalue); upper = Number(p.merged.uppervalue);
          if (r && r.barrier) top = Number(p.armor.uppervalue);
          if (!full && lower === r.lower && upper === r.upper && (!r.barrier || top === r.top)) return legacySchedule();
        }
        points = Number(p.shield.lowervalue);
      }
      catch (error) {}
      if (full) {
        if (!valid(p.health)) { var gone = legacy.container; releaseLegacy(gone); paintHud(); return; }
        r = legacySample(p, now, points);
      }
      r.lower = lower; r.upper = upper; r.top = top; r.shieldValue = points;
      try { legacyApply(p, r, full); } catch (error) { legacy.fullAt = NaN; r.lower = NaN; legacy.revalidate = true; }
      legacySchedule();
    }
    function legacySample(p, now, shieldValue) {
      var r = legacy.read || (legacy.read = {});
      legacy.fullAt = now;
      if (legacy.revalidate) {
        legacy.revalidate = false;
        if (legacy.label && !valid(legacy.label)) legacy.label = null;
        if (legacy.zero && !valid(legacy.zero)) legacy.zero = null;
        if (legacy.lines && !valid(legacy.lines)) { legacy.lines = null; legacy.linesMax = NaN; }
        if (legacy.barrierBar && !valid(legacy.barrierBar)) { legacy.barrierBar = null; legacy.barrierParts = false; }
        if (legacy.barrierNumber && !valid(legacy.barrierNumber)) legacy.barrierNumber = null;
      }
      if (legacy.barrierBar && !legacy.barrierParts) legacyBarrierParts();
      r.capacity = p.bars.BHasClass("shieldActive");
      r.barrier = p.bars.BHasClass("ratKingArmorActive");
      writeLegacy("shield", "visibility", r.capacity ? "visible" : "collapse");
      writeLegacy("merged", "visibility", "collapse");
      writeLegacy("armor", "visibility", "collapse");
      writeLegacy("bulletBox", "visibility", r.capacity ? "visible" : null);
      r.pending = r.shieldMax = r.textHealth = undefined;
      r.max = r.capacity || r.barrier || legacy.scale !== 1 ? legacyInt(p.total.text) : NaN;
      var zero = r.capacity && !(shieldValue > 0) && legacyInt(p.bullet.text) !== 0;
      if (zero && !legacy.zero) legacy.zero = legacyOwnLabel(p.bulletBox, LEGACY_OWN.zero, "progress_bar_current", p.bullet, "0");
      showLegacy(LEGACY_OWN.zero, legacy.zero, zero);
      writeLegacy("bullet", "opacity", zero ? "0" : "1");
      return r;
    }
    function legacyBarScale(lower, upper, points) { var span = upper - lower; return points > 0 && span > 0 ? points / span : NaN; }
    function legacyTextHealth(total, lower, top) { return total > 0 && top > 0 ? Math.round(total * lower / top) : NaN; }
    function legacyHealthScale(health, lower) { return health > 0 && lower > 0 ? health / lower : NaN; }
    function legacyCorrection(out, lower, scale, max) {
      var health = NaN, k = 1;
      if (scale > 0) { health = Math.round(lower * scale); k = max / scale; }
      if (!(health >= 0) || health > max) { health = NaN; k = 1; }
      else if (!(k > 0 && k <= 2) || Math.abs(k - 1) < 0.002) k = 1;
      out.health = health; out.k = k;
      return out;
    }
    function legacyPending(p, r, k) {
      if (r.pending === undefined && (legacy.scaled.damage !== k || legacy.scaled.heal !== k))
        r.pending = p.bars.BHasClass("pendingIncomingDamageActive") || p.bars.BHasClass("pendingIncomingHealActive");
      return r.pending === true;
    }
    function legacyApply(p, r, full) {
      var shieldUp = r.capacity && r.shieldValue > 0, scale = NaN, fresh = true;
      r.health = NaN; r.k = 1;
      if (r.max > 0 && (r.capacity || r.barrier || legacy.scale !== 1)) {
        if (shieldUp && r.shieldMax === undefined) r.shieldMax = legacyInt(p.bulletMax.text);
        scale = legacyBarScale(r.lower, r.upper, shieldUp ? r.shieldValue * r.shieldMax : 0);
        if (!(scale > 0)) {
          fresh = r.textHealth === undefined;
          if (fresh) {
            if (!r.barrier) r.top = shieldUp ? Number(p.armor.uppervalue) : r.lower;
            r.textHealth = legacyTextHealth(legacyInt(p.current.text), r.lower, r.top);
          }
          scale = legacyHealthScale(r.textHealth, r.lower);
        }
        legacyCorrection(r, r.lower, scale, r.max);
      }
      var k = r.k, corrected = k !== 1;
      // HPV3_DEBUG if (corrected !== (legacy.scale !== 1)) $.Msg("[HPV3] legacy shield scale " + k.toFixed(3) + " health " + r.health + "/" + r.max + " lower " + r.lower.toFixed(3) + " shield " + r.shieldValue + " barrier " + r.barrier);
      scaleLegacy(k, full || legacyPending(p, r, k));
      writeLegacy("lines", "visibility", corrected ? "collapse" : "visible");
      showLegacy("ownLines", corrected ? legacyLines(r.max) : legacy.lines, corrected);
      legacyNumber(p, (shieldUp || r.barrier) && r.health >= 0, r.health, r.max);
      legacyBarrier(p, r, r.barrier && r.health >= 0 ? Math.round((r.top - r.upper) * scale) : NaN, fresh);
    }
    function legacyBarrier(p, r, points, fresh) {
      var shown = points >= 0;
      if (shown) {
        if (fresh) legacy.barrierPeak = Math.max(legacy.barrierPeak, points);
        var bar = legacyBarrierBar(p), fill = legacy.barrierPeak > 0 ? Math.min(1, points / legacy.barrierPeak) : 0;
        if (legacy.barrierFill !== fill) { bar.lowervalue = fill; bar.uppervalue = fill; legacy.barrierFill = fill; }
        legacyStyle(bar, "ownBarrier.marginRight", "marginRight", r.capacity ? "12px" : "29px");
      } else legacy.barrierPeak = 0;
      showLegacy("ownBarrier", legacy.barrierBar, shown);
      if (!p.techBox) return;
      if (shown && !legacy.barrierNumber) {
        legacy.barrierNumber = legacyOwnLabel(p.techBox, LEGACY_OWN.barrierNumber, "progress_bar_current", p.tech); legacy.barrierText = "";
      }
      if (shown) {
        var text = String(points);
        if (legacy.barrierText !== text) { (/** @type {Panel} */ (legacy.barrierNumber)).text = text; legacy.barrierText = text; }
        legacyStyle(legacy.barrierNumber, LEGACY_OWN.barrierNumber + ".color", "color", LEGACY_RAT_KING);
      }
      showLegacy(LEGACY_OWN.barrierNumber, legacy.barrierNumber, shown);
      writeLegacy("techBox", "visibility", shown ? "visible" : null);
      writeLegacy("tech", "opacity", shown ? "0" : "1");
    }
    function legacyBarrierBar(p) {
      if (!legacy.barrierBar) {
        var parent = p.shield.GetParent(), bar = $.CreatePanel("ProgressBarWithMiddle", parent, "tech_shield_bar", { vertical: "true", "class": "small_progress_bar" });
        bar.AddClass("small_progress_bar"); bar.AddClass(LEGACY_OWN.barrier); bar.hittest = false;
        parent.MoveChildBefore(bar, p.shield);
        for (var property in LEGACY_BARRIER_STYLE) try { bar.style[property] = LEGACY_BARRIER_STYLE[property]; } catch (error) {}
        bar.style.visibility = "collapse";
        legacy.barrierBar = bar; legacy.barrierFill = NaN;
        forgetLegacy("ownBarrier");
        legacyBarrierParts();
      }
      return legacy.barrierBar;
    }
    function legacyBarrierParts() {
      var parts = { ProgressBarLeft: LEGACY_RAT_KING, ProgressBarMiddle: "rgba(0, 0, 0, 0)", ProgressBarRight: "rgba(0, 0, 0, 0)" }, found = 0;
      for (var name in parts) {
        var part = (/** @type {Panel} */ (legacy.barrierBar)).FindChildrenWithClassTraverse(name)[0];
        if (valid(part)) { part.style.backgroundColor = parts[name]; found++; }
      }
      legacy.barrierParts = found === 3;
    }
    // Fade the game's HP number: collapsed, it stays lost.
    function legacyNumber(p, number, health, max) {
      if (number && !legacy.label) { legacy.label = legacyOwnLabel(p.box, LEGACY_OWN.label, "currentHealthLabel", p.current); legacy.text = ""; }
      var label = legacy.label;
      if (number) {
        var text = String(health), colorId = LEGACY_OWN.label + ".color", colorKey = text + "/" + max;
        if (legacy.text !== text) { (/** @type {Panel} */ (label)).text = text; legacy.text = text; }
        if (legacy.colorKey !== colorKey || legacy.styles[LEGACY_OWN.label + ".visibility"] !== "visible") { legacy.colorKey = colorKey; legacy.colorTicks = 2; }
        if (legacy.colorTicks > 0) {
          legacy.colorTicks = Math.max(0, legacy.colorTicks - 1);
          legacyStyle(label, colorId, "color", p.current.BAscendantHasClass("localPlayerLowHealth") ? "#FF5656" :
            p.current.BAscendantHasClass("localPlayerMidHealth") ? "#DDFF56" : "#FFEFD7");
        }
      }
      showLegacy(LEGACY_OWN.label, label, number);
      // HPV3_DEBUG if (number !== (legacy.styles["current.opacity"] === "0")) $.Msg("[HPV3] legacy shield number " + (number ? "owned " + health : "game") + " game text=" + p.current.text + " shield text=" + p.bullet.text);
      writeLegacy("current", "opacity", number ? "0" : "1");
    }
    function legacySchedule() {
      var r = legacy.read, hero = env.hero();
      var watch = !r || r.capacity || r.barrier || legacy.scale !== 1 || hero === "" || hero === LEGACY_RAT_KING_HERO;
      legacy.job = $.Schedule(watch ? LEGACY_FRAME : LEGACY_IDLE_S, function legacyShieldTick() { legacyTick(); });
    }
    return { show: show, refresh: paintHud, retire: retire };
  }

  $.HPColorsV3Hud = { create: create };
})();

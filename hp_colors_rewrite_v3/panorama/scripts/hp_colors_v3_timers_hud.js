(function () {
  "use strict";
  // Topbar authority, pickup artwork and ultimate snapshots; no world-bar sampler.
  if ($.HPColorsV3Timers) $.HPColorsV3Timers.stop();
  var context = $.GetContextPanel(), /** @type {Loose} */ config = null, stopped = false, /** @type {Loose} */ listener = null;
  // Opt-in (QOLLOCK's composed topbar root carries the class): cards also answer to their hero name.
  var heroNames = context.BHasClass("HPColorsV3TimersHeroNames");
  // Shared state: jobs, config, since (match epoch), rows, others, records, paused. Each section alone writes its own
  // state. others holds the discovered cards with no row (no ultimate, or a pending lease): they still count souls.
  var jobs = {}, rows = [], others = [], records = Object.create(null), localLabels = [];
  // Reinclusion keeps only authority, the match epoch and pending restoration leases. Retired epochs are one string per
  // publisher; evicting any would reopen replay. A fresh HUD starts its epoch at boot: world bars that outlive the old
  // HUD refuse a lower one.
  var authority = $.HPColorsV3TimersAuthority || { epoch: "", revision: -1, retired: [], since: Date.now(), lastClock: null };
  $.HPColorsV3TimersAuthority = authority;
  var since = authority.since;
  var retiredEpochs = authority.retired, follower = { attempt: 0 }, ultimate = { last: /** @type {Loose} */ (null), lastAt: -Infinity };
  var /** @type {Panel | null} */ pausePanel = null, paused = false, pauses = [];
  var bounty = { key: "", at: -Infinity, enemyDied: false, deathSince: -1 };
  var /** @type {Panel | null} */ clockLabel = null, cardParts = new WeakMap(), /** @type {Loose} */ scoreLabels = null;
  // CADENCE (s for $.Schedule, ms for Date.now): the world (timers_world.js) accepts each snapshot for longer than
  // its period here.
  var BOUNTY_SAMPLE_S = 1, BOUNTY_REPUBLISH_MS = 5000;     // world BOUNTY_WINDOW_MS 12000
  var ULTIMATE_SAMPLE_S = 1, ULTIMATE_REPUBLISH_MS = 2000; // world ULTIMATE_WINDOW_MS 12000
  var DISCOVERY_S = 5;                                     // gate republished each pass; world GATE_WINDOW_MS 15000
  var PROGRESS_S = 1, REQUEST_LADDER_S = [0.5, 1, 2, 4, 8];
  // 24 s: pickup record lifetime (the world republishes every 6 s), pause history kept and max progress sample age.
  var RECORD_TTL_MS = 24000, PAUSE_HISTORY_MS = 24000, PROGRESS_AGE_MS = 24000;
  // A live world bar republishes within 9 s (world pass 3 s, republish 6 s); one quieter than this is taken for gone
  // and no longer makes its name ambiguous.
  var SOURCE_SILENT_MS = 12000;
  // A config push samples between ticks: a rate over under one period would divide a clip step by milliseconds.
  var ULTIMATE_RATE_MIN_MS = ULTIMATE_SAMPLE_S * 1000;
  var ULT_CORRECTION_DEG = 15; // world extrapolates the same 359.999 ceiling
  // Ultimate snapshot players: [player, angle, rate, hero?]; bounty snapshot players: [player, souls, hero?].
  var ULT_PLAYER = 0, ULT_ANGLE = 1, ULT_RATE = 2, ULT_HERO = 3;
  var colors = ["pickupGunColor", "pickupMovementColor", "pickupSpiritColor", "pickupSurvivalColor"];
  var images = ["gun", "movement", "spirit", "survival"];
  /** @type {PanelGuard} */ function valid(panel) { try { return !!panel && panel.IsValid(); } catch (error) { return false; } }
  function name(panel) {
    var text = valid(panel) ? panel.text : "";
    return typeof text === "string" && text.charAt(0) !== "{" ? text.trim().toUpperCase() : "";
  }
  function enabled(key) { return !!(config && config.shared.enabled && config.shared[key]); }
  function anyTimerEnabled() { return enabled("pickupTimersEnabled") || enabled("ultimateTimerEnabled") || enabled("killBountyEnabled"); }
  function schedule(key, delay, fn) {
    if (jobs[key] || stopped) return;
    var ticket = $.Schedule(delay, function () {
      if (jobs[key] !== ticket) return;
      delete jobs[key]; if (!stopped) fn();
    });
    jobs[key] = ticket;
  }
  function cancel(key) { if (jobs[key]) $.CancelScheduled(jobs[key]); delete jobs[key]; }
  function fresh(at, limit, now) { return typeof at === "number" && Number.isFinite(at) && at <= now && now - at < limit; }
  function radial(raw, low, high) {
    var match = /^radial\(\s*50(?:\.0+)?%\s+50(?:\.0+)?%\s*,\s*0(?:\.0+)?deg\s*,\s*(-?\d+(?:\.\d+)?)deg\s*\)$/.exec(String(raw || ""));
    var value = match ? Number(match[1]) : NaN;
    return Number.isFinite(value) && value >= low && value <= high ? value : null;
  }
  function topRoot() {
    var root = context;
    for (var i = 0; i < 24; i++) { var p = root.GetParent(); if (!valid(p)) return root; root = p; }
    return root;
  }
  function updatePause(now) {
    var next = valid(pausePanel) && pausePanel.BAscendantHasClass("gameIsPaused");
    if (next && !paused) pauses.push({ start: now, end: null });
    if (!next && paused) pauses[pauses.length - 1].end = now;
    paused = !!next;
    pauses = pauses.filter(function (p) { return p.end === null || now - p.end <= PAUSE_HISTORY_MS; });
  }
  // ==== BountyFormula: kill bounty (state: bounty; server.dll soloBounty) ====
  // Solo kill pays base + first-kill bonus + 0.3 comeback (70% of it to tick gold if you are richer than the victim
  // team average). Float32 like the server; non-default maps are gated off.
  var f = Math.fround;
  function soloBounty(seconds, k) {
    var base = Math.trunc(f(f(200) + f(f(Math.max(0, Math.min(1, f(f(seconds) / f(2400))))) * f(2000))));
    var scaled = Math.ceil(f(f(base) * f(1.25)));
    var team = 1, difficulty = 1, winning = false, victimTeam = k.victimTeam, killerTeam = k.killerTeam;
    if (killerTeam && victimTeam > killerTeam && victimTeam - killerTeam > 1500) team = f(f(f(2.268) * f(f(f(victimTeam) / f(killerTeam)) - 1)) + 1);
    var avg = Math.trunc(killerTeam / Math.max(1, k.killers));
    if (avg && k.victim > avg && avg > 1250) { winning = victimTeam < killerTeam; difficulty = f(f(f(2.484) * f(f(f(k.victim) / f(avg)) - 1)) + 1); }
    var mult = f(difficulty * team), cap = Math.floor(seconds / 60) >= 8 ? 7 : 5, capped = mult > cap;
    if (capped) mult = cap;
    if (!capped && !winning && mult > 1) mult = f(mult + f(0.15));
    var comeback = mult === 1 ? 0 : Math.trunc(f(f(Math.trunc(f(scaled * mult)) - scaled) * f(0.4)));
    var portion = Math.trunc(f(f(0.3) * f(comeback)));
    var rich = k.self !== null && k.self > Math.trunc(victimTeam / Math.max(1, k.victims));
    var redirected = rich ? Math.min(portion, Math.trunc(f(f(portion) * f(0.7)))) : 0;
    return scaled + (k.firstKill ? 125 : 0) + portion - redirected;
  }
  // A label's value and half its last unit: "50k" 50000 +-500, "2.1k" 2100 +-50, "1,483" exact.
  function parseRounded(text) {
    var t = typeof text === "string" ? text.replace(/<[^>]*>/g, "").trim().toLowerCase() : "";
    if (/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(t)) return { value: Number(t.replace(/,/g, "")), tol: 0 };
    var m = /^(\d+)(?:\.(\d+))?([km])$/.exec(t);
    if (!m) return null;
    var unit = m[3] === "k" ? 1000 : 1000000;
    return { value: Math.round(Number(m[1] + "." + (m[2] || "0")) * unit), tol: unit / Math.pow(10, m[2] ? m[2].length : 0) / 2 };
  }
  // Full integers, comma-grouped or decimal k/m ({s:gold}); anything else is unknown.
  function parseSouls(text) {
    var r = parseRounded(text);
    return r && Number.isSafeInteger(r.value) && r.value >= 0 ? r.value : null;
  }
  // {s:team_networth} is rounded ("50k") and card {s:gold} can exceed net worth, so a side's card sum is kept
  // inside its team label's rounding. Looked up once, revalidated before use.
  function scores() {
    var live = !!scoreLabels && [scoreLabels.friendly, scoreLabels.enemy, scoreLabels.kills].every(valid);
    if (!live) {
      var label = function (id) { var p = context.FindChildTraverse(id); return valid(p) ? p.FindChildrenWithClassTraverse("ScoreLabel")[0] || null : null; };
      scoreLabels = { friendly: label("TeamScoreFriendly"), enemy: label("TeamScoreEnemy"), kills: context.FindChildrenWithClassTraverse("FriendlyKills")[0] || null };
    }
    return { friendly: live || valid(scoreLabels.friendly) ? parseRounded(scoreLabels.friendly.text) : null,
      enemy: live || valid(scoreLabels.enemy) ? parseRounded(scoreLabels.enemy.text) : null,
      kills: live || valid(scoreLabels.kills) ? parseSouls(scoreLabels.kills.text) : null };
  }
  function bounded(sum, label) { return label ? Math.max(label.value - label.tol, Math.min(label.value + label.tol, sum)) : sum; }
  function clockSeconds() {
    var clockOk = valid(clockLabel);
    if (!clockOk) { clockLabel = context.FindChildTraverse("GameTime"); clockOk = valid(clockLabel); }
    var text = clockOk ? String((/** @type {Panel} */ (clockLabel)).text || "").replace(/<[^>]+>/g, "").trim() : "";
    var match = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(text);
    return match && Number(match[3]) < 60 && (!match[1] || Number(match[2]) < 60) ? Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null;
  }
  // bountyMatch counts hero testing (it pays by the server rules); the pickup gate treats it as scan-everything.
  // Tutorial, hideout and Street Brawl stay off for both.
  function bountyMatch() {
    var testing = context.BAscendantHasClass("connectedToHeroTesting");
    return (testing || context.BAscendantHasClass("isDefaultMap")) && !["connectedToTutorial", "connectedToHideout", "gamemode_streetbrawl"].some(function (c) { return context.BAscendantHasClass(c); });
  }
  function pickupNormal() {
    return context.BAscendantHasClass("isDefaultMap") && !["connectedToHeroTesting", "connectedToTutorial", "connectedToHideout", "gamemode_streetbrawl"].some(function (c) { return context.BAscendantHasClass(c); });
  }
  // A card's souls label and team panel are fixed for its lifetime; both are revalidated before use.
  function cardOf(owner) {
    var parts = cardParts.get(owner), live = !!parts && valid(parts.souls);
    if (!live || !valid(parts.team)) {
      var team = owner.GetParent();
      for (var i = 0; i < 8 && valid(team) && (team.paneltype || team.type) !== "CitadelHudTopBarTeam"; i++) team = team.GetParent();
      parts = { souls: owner.FindChildTraverse("SoulsValue"), team: valid(team) && (team.paneltype || team.type) === "CitadelHudTopBarTeam" ? team : null };
      cardParts.set(owner, parts); live = valid(parts.souls);
    }
    return live && parts.team ? { souls: parseSouls(parts.souls.text), team: parts.team } : null;
  }
  function bountyPlayers() {
    var seconds = clockSeconds();
    if (seconds === null || !bountyMatch()) return [];
    // Exact seconds: the popup shows exact souls, and the base moves about 2 souls a second.
    var sides = [], /** @type {number | null} */ self = null, cards = rows.map(function (row) { return /** @type {Loose} */ ({ row: row, owner: row.owner }); })
      .concat(localLabels.map(function (entry) { return { owner: entry.owner, local: true }; }))
      .concat(others.map(function (owner) { return { owner: owner }; }));
    for (var i = 0; i < cards.length; i++) {
      /** @type {Loose} */ var card = valid(cards[i].owner) ? cardOf(cards[i].owner) : null;
      if (!card || card.souls === null) return []; // Unknown souls never count as zero.
      var side = sides.filter(function (s) { return s.team === card.team; })[0];
      if (!side) { if (sides.length === 2) return []; side = { team: card.team, total: 0, count: 0, friendly: false }; sides.push(side); }
      side.total += card.souls; side.count++; cards[i].souls = card.souls; cards[i].side = side;
      if (cards[i].local && localLabels.length === 1) { self = card.souls; side.friendly = true; }
    }
    if (sides.length !== 2) return [];
    // Spectating (no local card): no side owns either label, and nobody's first kill or redirect applies.
    var score = scores(), known = sides.some(function (s) { return s.friendly; });
    sides.forEach(function (s) { s.nw = known ? bounded(s.total, s.friendly ? score.friendly : score.enemy) : s.total; });
    // The 125 first-kill bonus is the killer's own first kill. The team kills label can stay 0 for 22 s after it, so an
    // enemy card seen Dead also ends it this match.
    if (bounty.deathSince !== since) { bounty.deathSince = since; bounty.enemyDied = false; }
    if (known && !bounty.enemyDied) bounty.enemyDied = cards.some(function (c) { return !c.side.friendly && c.owner.BHasClass("Dead"); });
    var firstKill = self !== null && score.kills === 0 && !bounty.enemyDied;
    var scan = counts(), players = [];
    cards.forEach(function (card) {
      if (!card.row) return;
      var player = card.row.observedName, hero = card.row.observedHero; player = scan.unique(player) ? player : ""; hero = scan.unique(hero) && hero !== player ? hero : "";
      if (!player && !hero) return;
      var killers = sides[0] === card.side ? sides[1] : sides[0], mine = known && !card.side.friendly;
      // The clock label trails server time by about a second: a kill at label 3:40 pays the 3:41 bounty.
      var value = soloBounty(/** @type {number} */ (seconds) + 1, { victim: card.souls, victimTeam: card.side.nw, victims: card.side.count,
        killerTeam: killers.nw, killers: killers.count, self: mine ? self : null, firstKill: mine && firstKill });
      players.push(heroNames ? [player, value, hero] : [player, value]);
    });
    return players;
  }
  function bountyTick() {
    if (!valid(context)) { stop(); return; }
    if (!enabled("killBountyEnabled")) return;
    try {
      var now = Date.now(), players = bountyPlayers(), key = since + ":" + JSON.stringify(players);
      if (players.length <= 12 && (key !== bounty.key || now < bounty.at || now - bounty.at >= BOUNTY_REPUBLISH_MS)) {
        $.DispatchEvent("ClientUI_FireOutput", JSON.stringify({ magic: "HPV3_BOUNTY_SNAPSHOT", since: since, at: now, players: players }));
        // HPV3_DEBUG if (key !== bounty.key) { var ds = scores(); $.Msg("[HPV3] bounty snapshot clock=" + clockSeconds() + " teamNW=" + JSON.stringify([ds.friendly, ds.enemy]) + " kills=" + ds.kills + " players=" + JSON.stringify(players)); };
        bounty.key = key; bounty.at = now;
      }
    } catch (error) { /* Topbar races retry on the next sample. */ }
    // One-second samples: the base rises about 1.5 souls a second, and 2 s samples trail the popup by 5.
    schedule("bounty", BOUNTY_SAMPLE_S, bountyTick);
  }
  // ==== RowDiscovery (shared by every section: topbar cards and local labels) ====
  // With heroNames a world bar titled with the hero name (citadel_unit_status_hero_name_mode) still finds its card,
  // only when no other card shows that name.
  function heroLabel(owner) {
    if (!heroNames) return null;
    var found = owner.FindChildrenWithClassTraverse("HeroName");
    return found.length === 1 ? found[0] : null;
  }
  function counts() {
    var holders = Object.create(null), local = "", localHero = "";
    function add(key, entry) { if (!key) return; var list = holders[key] || (holders[key] = []); if (list.indexOf(entry) < 0) list.push(entry); }
    function unique(key) { return !!key && key.length <= 256 && !!holders[key] && holders[key].length === 1; }
    localLabels.forEach(function (entry) { add(name(entry.label), entry); add(name(entry.hero), entry); });
    if (localLabels.length === 1) { local = name(localLabels[0].label); localHero = name(localLabels[0].hero); }
    rows.forEach(function (row) { row.observedName = name(row.label); row.observedHero = name(row.hero); add(row.observedName, row); add(row.observedHero, row); });
    return { unique: unique, local: unique(local) ? local : "", localHero: unique(localHero) ? localHero : "" };
  }
  function discoverRows() {
    cleanupRows();
    var next = []; localLabels = []; others = [];
    context.FindChildrenWithClassTraverse("PlayerName").forEach(function (label) {
      if (!valid(label)) return;
      var owner = label.GetParent();
      while (valid(owner) && owner !== context && (owner.paneltype || owner.type) !== "CitadelHudTopBarPlayer") owner = owner.GetParent();
      if (!valid(owner) || owner === context) return;
      if (owner.BHasClass("LocalPlayer")) { localLabels.push({ label: label, hero: heroLabel(owner), owner: owner }); return; }
      var native = owner.FindChildTraverse("UltimateStatus");
      // A pending card lease includes cooldown alignment even after its ultimate was restored/replaced.
      if (!valid(native) || retiredRows.some(function (r) { return r.owner === owner; })) { others.push(owner); return; }
      var row = rows.filter(function (r) { return r.label === label && r.ultimate === native; })[0];
      if (row && !valid(row.hero)) row.hero = heroLabel(owner);
      var hero = row ? null : heroLabel(owner);
      next.push(row || { label: label, hero: hero, owner: owner, ultimate: native, mask: 0, name: name(label), heroName: name(hero), after: 0, cache: {}, models: [] });
    });
    rows.forEach(function (row) { if (next.indexOf(row) < 0 && !retireRow(row) && retiredRows.indexOf(row) < 0) retiredRows.push(row); });
    cleanupRows();
    rows = next.filter(function (row) {
      var leased = retiredRows.some(function (old) { return old.owner === row.owner; });
      if (leased) others.push(row.owner);
      return !leased;
    });
  }
  // ======== PickupArtwork: card artwork, extrapolated progress and pause history (state: rows, records, pauses) ========
  function style(row, panel, key, value) {
    if (!panel) return;
    var map = row.cache[panel.id] || (row.cache[panel.id] = {}), text = value === null ? null : String(value);
    if (map[key] !== text && valid(panel)) { panel.style[key] = text; map[key] = text; }
  }
  function makeIcons(row) {
    row.cache = {}; row.structure = ""; row.progressKey = "";
    var parent = row.ultimate.GetParent(); row.parent = parent;
    var siblings = parent.Children(), index = siblings.indexOf(row.ultimate); row.next = siblings[index + 1]; row.previous = siblings[index - 1];
    row.cooldown = parent.FindChildTraverse("UltimateCooldownTextShown") || parent.FindChildTraverse("te_UltimateCooldownTextShown");
    // horizontalAlign cannot be cleared alone: release to the captured value or "left".
    row.align = valid(row.cooldown) ? row.cooldown.style.horizontalAlign || "left" : "left";
    row.container = $.CreatePanel("Panel", parent, "HPColorsV3PickupIndicators"); row.container.hittest = row.container.hittestchildren = false;
    row.left = $.CreatePanel("Panel", row.container, "HPColorsV3PickupLeft"); row.right = $.CreatePanel("Panel", row.container, "HPColorsV3PickupRight"); row.icons = [];
    for (var bit = 0; bit < 4; bit++) {
      var icon = $.CreatePanel("Panel", row.left, "HPColorsV3Pickup" + bit), ring = $.CreatePanel("Panel", icon, "HPColorsV3Pickup" + bit + "Progress"), glyph = $.CreatePanel("Image", icon, "HPColorsV3Pickup" + bit + "Glyph");
      icon.hittest = ring.hittest = glyph.hittest = false;
      glyph.SetImage("s2r://panorama/images/hud/icons/powerup_" + images[bit] + ".vsvg"); row.icons.push({ icon: icon, ring: ring, glyph: glyph });
      style(row, icon, "flowChildren", "none"); style(row, icon, "borderRadius", "50%"); style(row, icon, "border", "1px solid #111111"); style(row, icon, "overflow", "noclip");
      style(row, ring, "horizontalAlign", "left"); style(row, ring, "verticalAlign", "top"); style(row, ring, "margin", "0px"); style(row, ring, "position", "0px 0px 0px");
      style(row, ring, "borderRadius", "50%"); style(row, ring, "backgroundImage", 'url("s2r://panorama/images/masks/no_mask_png.vtex")'); style(row, ring, "backgroundSize", "100%");
      style(row, ring, "transitionDuration", "0s"); style(row, ring, "zIndex", "1"); style(row, glyph, "zIndex", "2");
      style(row, glyph, "horizontalAlign", "center"); style(row, glyph, "verticalAlign", "center");
    }
  }
  function angleAt(model, now) {
    var elapsed = Math.max(0, now - model.at);
    pauses.forEach(function (p) { elapsed -= Math.max(0, Math.min(now, p.end === null ? now : p.end) - Math.max(model.at, p.start)); });
    return Math.min(0, model.angle + model.rate * Math.max(0, elapsed) / 1000);
  }
  function unavailable(row, now) {
    var next = row.observedName, hero = row.observedHero, blocked = !next && !hero || row.owner.BHasClass("Dead") || row.owner.BHasClass("Disconnected");
    var changed = next !== row.name || hero !== row.heroName;
    if (changed || blocked || row.blocked) row.after = now;
    row.name = next; row.heroName = hero; row.blocked = blocked;
    return blocked || changed;
  }
  function moveBefore(parent, child, before) {
    var siblings = parent.Children();
    if (siblings.indexOf(child) !== siblings.indexOf(before) - 1) parent.MoveChildBefore(child, before);
  }
  function moveAfter(parent, child, after) {
    var siblings = parent.Children();
    if (siblings.indexOf(child) !== siblings.indexOf(after) + 1) parent.MoveChildAfter(child, after);
  }
  function render(row, record) {
    var mask = enabled("pickupTimersEnabled") && record ? record.mask : 0;
    if (!mask) {
      if (row.container && valid(row.ultimate) && valid(row.parent)) {
        if (row.ultimate.GetParent() === row.container) { row.restoring = true; row.ultimate.SetParent(row.parent); }
        if (row.restoring && row.ultimate.GetParent() === row.parent) {
          if (valid(row.next) && row.next.GetParent() === row.parent) row.parent.MoveChildBefore(row.ultimate, row.next);
          else if (valid(row.previous) && row.previous.GetParent() === row.parent) row.parent.MoveChildAfter(row.ultimate, row.previous);
          else if (valid(row.container)) row.parent.MoveChildBefore(row.ultimate, row.container);
          row.restoring = false;
        }
      }
      style(row, row.cooldown, "horizontalAlign", row.align || "left");
      if (valid(row.container)) {
        style(row, row.container, "visibility", "collapse");
        (row.icons || []).forEach(function (item) { style(row, item.ring, "visibility", "collapse"); });
      }
      row.mask = 0; row.models = []; row.structure = ""; row.progressKey = ""; return;
    }
    if (!valid(row.container)) makeIcons(row);
    var cfg = config.shared, structure = [mask, cfg.pickupSize, cfg.pickupSpacing, cfg.pickupOffsetX, cfg.pickupOffsetY,
      cfg.pickupBackgroundDarkness, cfg.pickupGlyphColor].concat(colors.map(function (key) { return cfg[key]; })).join(":");
    var parent = row.ultimate.GetParent();
    if (row.structure !== structure || parent !== row.container) {
      if (parent !== row.container) { moveBefore(row.parent, row.container, row.ultimate); row.ultimate.SetParent(row.container); }
      moveBefore(row.container, row.left, row.ultimate); moveAfter(row.container, row.right, row.ultimate);
      style(row, row.container, "visibility", "visible"); style(row, row.cooldown, "horizontalAlign", "center");
      [row.container, row.left, row.right].forEach(function (panel) { style(row, panel, "flowChildren", "right"); style(row, panel, "height", "fit-children"); style(row, panel, "overflow", "noclip"); });
      style(row, row.container, "horizontalAlign", "center"); style(row, row.container, "width", "fit-children");
      var bits = [0, 1, 2, 3].filter(function (bit) { return mask & (1 << bit); }), half = Math.ceil(bits.length / 2);
      var wingWidth = half * (cfg.pickupSize + 2 * cfg.pickupSpacing) + "px";
      [row.left, row.right].forEach(function (wing) { style(row, wing, "width", wingWidth); style(row, wing, "transform", "translateX(" + cfg.pickupOffsetX + "px) translateY(" + cfg.pickupOffsetY + "px)"); });
      var previousLeft = null, previousRight = null;
      row.icons.forEach(function (item, bit) {
        var rank = bits.indexOf(bit), wing = rank < half ? row.left : row.right;
        if (item.icon.GetParent() !== wing) item.icon.SetParent(wing);
        var previous = wing === row.left ? previousLeft : previousRight;
        if (previous) moveAfter(wing, item.icon, previous);
        if (wing === row.left) previousLeft = item.icon; else previousRight = item.icon;
        style(row, item.icon, "visibility", rank >= 0 ? "visible" : "collapse");
        var color = cfg[colors[bit]], value = parseInt(color.slice(1), 16), brightness = 1 - cfg.pickupBackgroundDarkness / 100;
        var background = "#" + [16, 8, 0].map(function (shift) { return ("0" + Math.round((value >> shift & 255) * brightness).toString(16)).slice(-2); }).join("").toUpperCase();
        style(row, item.icon, "backgroundColor", background); style(row, item.icon, "width", cfg.pickupSize + "px"); style(row, item.icon, "height", cfg.pickupSize + "px"); style(row, item.icon, "margin", "0px " + cfg.pickupSpacing + "px");
        style(row, item.glyph, "width", Math.round(cfg.pickupSize * 14 / 22) + "px"); style(row, item.glyph, "height", Math.round(cfg.pickupSize * 14 / 22) + "px"); style(row, item.glyph, "washColor", cfg.pickupGlyphColor);
        style(row, item.ring, "width", cfg.pickupSize - 2 + "px"); style(row, item.ring, "height", cfg.pickupSize - 2 + "px"); style(row, item.ring, "washColor", color);
      });
      row.structure = structure;
    }
    row.mask = mask; row.models = record.progress;
    paintProgress(row);
  }
  function paintProgress(row) {
    // Thousandths of a degree: a float remainder such as -1.1e-16 would be written in exponent notation.
    var now = Date.now(), angles = row.models.map(function (model) { return model ? Math.round(angleAt(model, now) * 1000) / 1000 : null; });
    var key = row.mask + ":" + angles.join(":");
    // One pass a second while a ring shows: expiry, a renamed or dead card and an unpause are all noticed by it.
    schedule("progress", PROGRESS_S, progressTick);
    if (row.progressKey === key) return;
    row.icons.forEach(function (item, bit) {
      var model = row.models[bit];
      style(row, item.ring, "visibility", model && row.mask & (1 << bit) ? "visible" : "collapse");
      if (model) style(row, item.ring, "clip", "radial(50% 50%, 0deg, " + angles[bit] + "deg)");
    });
    row.progressKey = key;
  }
  function renderRows(known) {
    var now = Date.now(), scan = known || counts(), units = Object.create(null), heard = Object.create(null);
    function claim(map, r) { map[r.name] = Object.prototype.hasOwnProperty.call(map, r.name) ? false : r; }
    Object.keys(records).forEach(function (key) {
      var r = records[key]; if (!fresh(r.at, RECORD_TTL_MS + 1, now)) { delete records[key]; return; }
      if (!r.name) return;
      claim(units, r);
      if (now - r.sentAt < SOURCE_SILENT_MS) claim(heard, r);
    });
    // Two sources of one name fail closed, unless only one of them is still being heard from.
    for (var live in heard) units[live] = heard[live];
    rows.forEach(function (row) {
      var blocked = unavailable(row, now), byName = scan.unique(row.name) ? units[row.name] : undefined, byHero = scan.unique(row.heroName) ? units[row.heroName] : undefined;
      var record = byName === false || byHero === false || byName && byHero && byName !== byHero ? null : byName || byHero;
      render(row, !blocked && record && record.at >= row.after ? record : null);
    });
  }
  function progressTick() {
    if (!valid(context)) { stop(); return; }
    if (!enabled("pickupTimersEnabled")) return;
    try { updatePause(Date.now()); renderRows(); }
    catch (error) { schedule("progress", PROGRESS_S, progressTick); }
  }
  // ======== Gate: scan gate publisher (state: gateState) ========
  function publishGate(scan) {
    var seconds = clockSeconds(), now = Date.now();
    // A new epoch when the match clock ran backwards; an epoch dated after now means the computer's clock did.
    if (seconds !== null && authority.lastClock !== null && seconds < authority.lastClock || since > now) { since = authority.since = now; records = Object.create(null); ultimate.last = null; rows.forEach(function (r) { r.sample = null; }); }
    if (seconds !== null) authority.lastClock = seconds;
    var normal = pickupNormal();
    var gate = { magic: "HPV3_PICKUP_SCAN_GATE", scan: !normal || seconds === null || seconds >= 300, localName: scan.local, since: since, at: now };
    if (heroNames) gate.localHero = scan.localHero;
    $.DispatchEvent("ClientUI_FireOutput", JSON.stringify(gate));
  }
  function discoveryTick() {
    if (!valid(context)) { stop(); return; }
    if (!anyTimerEnabled()) return;
    try {
      discoverRows();
      if (!valid(pausePanel)) pausePanel = topRoot().FindChildTraverse("PausedGameContainer");
      updatePause(Date.now()); var scan = counts(); publishGate(scan);
      if (enabled("pickupTimersEnabled")) renderRows(scan);
    } catch (error) { /* Discovery races retry on the same cadence. */ }
    schedule("discovery", DISCOVERY_S, discoveryTick);
  }
  // ======== UltimatePublisher: native ultimate samples (state: ultimate) ========
  function ultimateTick() {
    if (!valid(context)) { stop(); return; }
    if (!enabled("ultimateTimerEnabled")) return;
    try {
      updatePause(Date.now());
      var now = Date.now(), scan = counts(), players = [], states = [], correction = false;
      rows.forEach(function sampleUltimate(r) {
        var player = r.observedName, hero = r.observedHero; player = scan.unique(player) ? player : ""; hero = scan.unique(hero) && hero !== player ? hero : "";
        var n = player + "\u0001" + hero; if (!player && !hero || r.owner.BHasClass("Dead") || r.owner.BHasClass("Disconnected")) { r.sample = null; return; }
        var unlocked = r.owner.BHasClass("UltimateUnlocked"), ready = unlocked && r.owner.BHasClass("UltimateCooldownReady");
        if (!valid(r.radial)) r.radial = r.ultimate.FindChildTraverse("UltimateStatusBG");
        var angle = !unlocked ? 0 : ready ? 360 : valid(r.radial) ? radial(r.radial.style.clip, 0, 360) : null;
        var p = r.sample, charging = !paused && unlocked && angle !== null && angle < 360 && p && p.name === n && p.since === since && p.unlocked && p.angle !== null && p.angle < 360 && angle >= p.angle && now >= p.at, rate = 0;
        if (charging && now - p.at < ULTIMATE_RATE_MIN_MS) rate = p.rate; // Too short to measure: p stays the baseline.
        else {
          if (charging) rate = Math.round(Math.min(360, (/** @type {number} */ (angle) - p.angle) * 1000 / (now - p.at)) * 100) / 100;
          r.sample = { name: n, angle: angle, at: now, unlocked: unlocked, since: since, rate: rate };
        }
        if (angle === null) return;
        var state = unlocked ? ready ? 2 : 1 : 0;
        if (heroNames) { players.push([player, angle, rate, hero]); /* [ULT_PLAYER..ULT_HERO] */ states.push([player, hero, state]); }
        else { players.push([player, angle, rate]); states.push([player, state]); }
        var sent = ultimate.last && ultimate.last.players.filter(function (entry) { return entry[ULT_PLAYER] === player && (entry[ULT_HERO] || "") === hero; })[0];
        if (sent && ((sent[ULT_RATE] === 0) !== (rate === 0) || Math.abs(angle - Math.min(sent[ULT_ANGLE] === 360 ? 360 : 359.999, sent[ULT_ANGLE] + sent[ULT_RATE] * (now - ultimate.lastAt) / 1000)) >= ULT_CORRECTION_DEG)) correction = true;
      });
      var key = since + ":" + JSON.stringify(states);
      if (players.length <= 12 && (!ultimate.last || key !== ultimate.last.key || correction || now < ultimate.lastAt || now - ultimate.lastAt >= ULTIMATE_REPUBLISH_MS)) {
        $.DispatchEvent("ClientUI_FireOutput", JSON.stringify({ magic: "HPV3_ULTIMATE_SNAPSHOT", since: since, at: now, players: players }));
        ultimate.last = { key: key, players: players }; ultimate.lastAt = now;
      }
    } catch (error) { /* Native cooldown races retry on the next sample. */ }
    schedule("ultimate", ULTIMATE_SAMPLE_S, ultimateTick);
  }
  // ==== ConfigFollower: request ladder, config acceptance and pickup snapshots (state: follower, authority) ====
  function validProgress(progress, mask, at) {
    return Array.isArray(progress) && progress.length === 4 && progress.every(function validProgressEntry(p, bit) {
      return p === null || p && mask & (1 << bit) && typeof p.angle === "number" && Number.isFinite(p.angle) && p.angle >= -360 && p.angle <= 0 &&
        typeof p.rate === "number" && Number.isFinite(p.rate) && p.rate >= 0 && p.rate <= 360 && typeof p.at === "number" && Number.isFinite(p.at) && p.at >= 0 && p.at <= at && at - p.at <= PROGRESS_AGE_MS;
    });
  }
  function requestConfig() {
    if (config || stopped) return;
    if (!valid(context)) { stop(); return; }
    // Sent on the output channel itself (not bridge.send) with epoch "" and revision -1, the bridge's values for an
    // absent epoch. This ladder counts failures per HUD; the renderer's counts differently.
    try { $.DispatchEvent("ClientUI_FireOutput", JSON.stringify({ magic: "HPV3_CONFIG_REQUEST", epoch: "", revision: -1 })); }
    catch (error) { /* Delivery may race HUD attachment; the bounded cadence retries. */ }
    if (!config) schedule("request", REQUEST_LADDER_S[Math.min(follower.attempt++, REQUEST_LADDER_S.length - 1)], requestConfig);
  }
  function receive(raw) {
    if (stopped || typeof raw !== "string" || raw.length > 64000) return;
    if (raw.indexOf("HPV3_PICKUP_SNAPSHOT") < 0 && raw.indexOf("HP_COLORS_V3_CONFIG") < 0) return;
    if (!valid(context)) return;
    try {
      var m = JSON.parse(raw), now = Date.now();
      if (m.magic === "HP_COLORS_V3_CONFIG") {
        // Match the renderer's revision floor: a fresh consumer may take the current revision once; retired epochs and
        // older revisions are never accepted.
        if (typeof m.epoch !== "string" || !m.epoch || m.epoch.length > 128 || !Number.isSafeInteger(m.revision) || m.revision < 0 ||
            (m.epoch === authority.epoch ? m.revision < authority.revision || config && m.revision === authority.revision : retiredEpochs.indexOf(m.epoch) >= 0)) return;
        var next = $.HPColorsV3WorldSettings.accept(m);
        if (!next) return;
        cancel("request");
        if (m.epoch !== authority.epoch) {
          if (authority.epoch && retiredEpochs.indexOf(authority.epoch) < 0) retiredEpochs.push(authority.epoch);
          records = Object.create(null); ultimate.last = null;
        }
        config = next;
        authority.epoch = m.epoch; authority.revision = m.revision;
        if (!enabled("pickupTimersEnabled")) { records = Object.create(null); cancel("progress"); releaseArtwork(); }
        if (!enabled("ultimateTimerEnabled")) { cancel("ultimate"); ultimate.last = null; rows.forEach(function (r) { r.sample = null; }); }
        if (!enabled("killBountyEnabled")) { cancel("bounty"); bounty.key = ""; }
        if (anyTimerEnabled()) {
          discoveryTick(); if (enabled("ultimateTimerEnabled")) ultimateTick();
          // Next frame: world bars must take this configuration before the first bounty snapshot.
          if (enabled("killBountyEnabled")) { cancel("bounty"); bounty.key = ""; schedule("bounty", 0, bountyTick); }
        } else cancel("discovery");
        return;
      }
      if (m.magic !== "HPV3_PICKUP_SNAPSHOT" || !enabled("pickupTimersEnabled") || typeof m.source !== "string" || !m.source || m.source.length > 256 || typeof m.instance !== "string" || !m.instance || m.instance.length > 200 || !Number.isSafeInteger(m.seq) || m.seq < 1 || !fresh(m.at, RECORD_TTL_MS + 1, now) || m.at < since) return;
      var previous = records[m.source], record = m.record;
      if (previous && (m.at < previous.sentAt || m.instance === previous.instance && m.seq <= previous.seq)) return;
      if (record !== null && (!record || typeof record.name !== "string" || !record.name.trim() || record.name.length > 256 || typeof record.mask !== "number" || record.mask !== (record.mask & 15) || !fresh(record.at, RECORD_TTL_MS + 1, now) || record.at < since || record.at > m.at || previous && record.at < previous.at || !validProgress(record.progress, record.mask, record.at))) return;
      records[m.source] = { name: record ? record.name.trim().toUpperCase() : "", mask: record ? record.mask : 0, at: record ? record.at : m.at, progress: record ? record.progress : null, sentAt: m.at, instance: m.instance, seq: m.seq };
      updatePause(now); renderRows();
    } catch (error) { /* Untrusted transport is fail-closed; races retry at the next native sample. */ }
  }
  // ==== PickupArtwork retirement: restores native ultimates before deleting artwork (state: retirement) ====
  // Survives reinclusion so a replacement script finishes pending restorations.
  var retirement = $.HPColorsV3TimerRetirement || { rows: [], job: null };
  $.HPColorsV3TimerRetirement = retirement;
  var retiredRows = retirement.rows;
  function retireRow(row) {
    try {
      render(row, null);
      if (row.restoring && valid(row.ultimate)) return false;
      var node = valid(row.ultimate) ? row.ultimate.GetParent() : null, depth = 0;
      for (; node && depth < 24; node = node.GetParent(), depth++) {
        if (node === row.container || !valid(node)) return false;
      }
      if (node) return false; // An unproven/deep chain cannot authorize deletion.
      if (valid(row.container)) {
        var native = row.container.FindChildTraverse("UltimateStatus");
        if (valid(native)) {
          if (!valid(row.parent)) return false;
          native.SetParent(row.parent);
          if (native.GetParent() !== row.parent) return false;
        }
        row.container.DeleteAsync(0);
      }
      return true;
    } catch (error) { return false; } // Retain native ownership until restoration succeeds.
  }
  function cleanupRows() {
    for (var i = retiredRows.length - 1; i >= 0; i--) if (retireRow(retiredRows[i])) retiredRows.splice(i, 1);
    if (!retiredRows.length && retirement.job) { $.CancelScheduled(retirement.job); retirement.job = null; }
    if (retiredRows.length && !retirement.job) {
      var ticket = $.Schedule(1, function retryRetirements() {
        if (retirement.job !== ticket) return;
        retirement.job = null; cleanupRows();
      });
      retirement.job = ticket;
    }
  }
  // Pickups off: every card gets its stock tree back, and a refused move keeps retrying as a lease.
  function releaseArtwork() {
    rows = rows.filter(function (row) {
      if (!row.container) return true;
      if (!retireRow(row)) { retiredRows.push(row); return false; }
      row.container = null; // DeleteAsync leaves it valid for a frame.
      return true;
    });
    cleanupRows();
  }
  function stop() {
    if (stopped) return;
    stopped = true; Object.keys(jobs).forEach(cancel);
    if (listener !== null) $.UnregisterForUnhandledEvent("ClientUI_FireOutput", listener);
    rows.forEach(function (row) { if (retiredRows.indexOf(row) < 0) retiredRows.push(row); });
    rows = []; cleanupRows();
  }
  $.HPColorsV3Timers = { stop: stop };
  listener = $.RegisterForUnhandledEvent("ClientUI_FireOutput", receive);
  requestConfig();
})();

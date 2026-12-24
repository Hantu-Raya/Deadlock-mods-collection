// Detailed Post Scoreboard Menu (pak11): the Night Shift post-game stats board, forked from
// observer_hud/panorama/scripts/observer_hud/pg_board.js without the observer extras (match cards,
// team logos, organiser, aliases, the hosted store page). Shared board logic is kept textually identical in both forks (synced both ways); edit both.
// Loaded into #ScoreboardScreen by pg_loader.js. scan reads the stock page offline ({i:...} labels for row values, the graph tooltip
// column by column, Lane Stats); render draws the board. The tooltip opens with DispatchPanelEvent on a graph column (ENGINE.md:
// CitadelShowPostGameGraphsTooltip has no JS factory). Logs [DPS] lines to console.log; the [DPS] data lines are the E2E artifact.
(() => {
  "use strict";

  const TAG = "[DPS]";
  // STANDALONE ONLY (pak11): credit + donate strip under the stock page nav; observer_hud has its own branding and none of this.
  const MOD_VERSION = "5";
  const CREDIT_TEXT = `DETAILED POSTGAME V${MOD_VERSION} BY HANTURAYA`;
  const DONATE_URL = "https://ko-fi.com/hantuaraya";
  // Checks run at once on CitadelMatchDetailsUpdated and CitadelPostGameSelectScreenIndex, otherwise once a second; while hidden
  // only PageVisible is read (live: reopening a loaded match sent no event).
  const FLOOR_S = 1;
  const BURST_S = 0.1;
  const MATCH_WAKE_MS = 5000;
  const SCREEN_WAKE_MS = 1000;
  const INTRO_RESET_MS = 1000;
  const LOADING_MAX_MS = 30000; // stop showing "loading" after this (a failed load shows the stock error)
  const SCAN_FROM = 0.2;
  const TIP_ID = "PostGameGraphTooltip";
  const COLUMN = "file://{resources}/layout/detailed_postgame/pg_column.xml";
  const FRAME_TRIES = 12;
  const ctx = $.GetContextPanel();
  if (typeof ctx.NSStop === "function") ctx.NSStop();
  let stopped = false;
  let matchListener = null;
  ctx.NSStop = () => {
    stopped = true;
    try { if (board.hovered) unhover(); } catch (e) { /* page gone */ }
    try { itemsLeft(true); } catch (e) { /* page gone */ }
    if (matchListener !== null) {
      try { $.UnregisterForUnhandledEvent("CitadelMatchDetailsUpdated", matchListener); } catch (e) { /* already gone */ }
      matchListener = null;
    }
    // A reloaded script loses this run's memory: its columns go first or the next run stacks beside them.
    try { teardown(); } catch (e) { /* page gone */ }
    try { prefsRelay.close(); } catch (e) { /* page gone */ }
  };

  // [key, bound value, stock award class]; the label column in pg_board.xml is in the same order.
  const STATS = [
    ["souls", "{i:net_worth}", "AwardSouls"],
    ["kills", "{i:player_kills}", "AwardKills"],
    ["deaths", "{i:player_deaths}", ""],
    ["assists", "{i:player_assists}", "AwardAssists"],
    ["pdmg", "{i:player_dmg}", "AwardPlayerDmg"],
    ["odmg", "{i:obj_dmg}", "AwardObjDmg"],
    ["heal", "{i:player_healing}", "AwardHealing"] // healing + barrier, like stock
  ];
  // Then the scoreboard's healing split (its healing tooltip; SUPPORT section), empty when unbound.
  const BIND = STATS.map((s) => s[1]).concat(["{i:hero_id}", "{s:match_id}", "{s:match_minutes}", "{s:match_seconds}",
    "{i:player_healing_healing}", "{i:player_healing_barriering}"]).join("|");
  const BIND_PARTS = STATS.length + 6;
  // Stock tooltip label -> [css key, display name].
  const SOURCES = {
    "Troopers": ["troopers", "Troopers"],
    "Haunts": ["neutrals", "Neutrals"],
    "Breakable Pickups": ["breakables", "Breakables"],
    "Team Catch-Up": ["bonus", "Team Bonus"],
    "Enemy Kills": ["kills", "Enemy Kills"],
    "Objectives": ["objectives", "Objectives"],
    "Urn": ["urn", "Urn"],
    "Kill Assists": ["assists", "Assists"],
    "Denies": ["denies", "Denies"]
  };
  const LANE_TIERS = [["LaneStatTier1", "tier1"], ["LaneStatTier2", "tier2"], ["LaneStatBarracks", "base"]];
  // Layout numbers shared with pg_board.css (change both): GRAPH_H and the 1600 px plot = .NSGraphPlot; G.chartW =
  // .NSGraphMid; the 105 px column = .NSColumn/.NSPaper/.NSPortrait; 702 px team and 196 px gutter (layoutScoreboard) =
  // .NSHeadSide/.NSTeam and .NSHeadCentre/.NSLabels/.NSProgress.
  const GRAPH_H = 112;
  const AXIS_W = 56; // the souls axis column left of the paper (.NSGraphAxis), AXIS_GAP px from it; fits in geometry.over
  const AXIS_GAP = 8;
  const AXIS_LABEL_H = 16; // .NSAxisLabel height
  // col / team / gutter: column, a team's six columns (6 px margins), label column; itemGap / itemRow: item margin and row pitch
  // (fitGraph); chartW: the lead's x range (the plot's 1600 px less a 12 px inner pad); plotW / tagX: the plot's width and the end tag's left edge (just outside it); over: how far the tag reaches past the frame (4 px gap + its width, about 80 px at 15 px bold: estimated, check live); tickMax: the end time label's last left edge; line / glow / fill: [team 1, team 2], the fill pre-mixed into the plot. OH also has a
  // second, Clean look here (a DEV TEST page picks it); this fork is Paper only (detailed_postgame/AGENTS.md).
  const GEO = {
    paper: { col: 105, team: 702, gutter: 196, chartW: 1588, plotW: 1600, tagX: 1604, over: 84, tickMax: 1538, line: ["FFB23A", "86A9FF"], glow: ["E8920C", "4D7FE0"],
      fill: [["#3F2E12FF", "#684610FF"], ["#232A38FF", "#2D3F61FF"]], pen: 3, itemGap: "0px 1px 1px 0px", itemRow: 34.75 }
  };
  const geometry = GEO.paper;
  // Width the board needs: 1600 plus the end tag's overhang (geometry.over) and 8 px margin per side; narrower screens scale (fitWrite).
  // The board is centred, so both sides count.
  const fitNeed = () => 2 * geometry.team + geometry.gutter + 2 * (geometry.over + 8);
  const FIT_FROM = 22; // the frame's margin-top (px, not scaled by the frame's own ui-scale)
  const HAIR = 2; // the thinnest canvas stroke: at least one full screen pixel down to 720p (UI scale 0.67)
  // Objective drop lines are panels in #NSGraphStems, outside the paper's mask. STEM_END = .NSGraphStems height (plot 112 + ticks 18
  // + 4 into the icon).
  const STEM_END = 134;

  const ok = (p) => !!(p && p.IsValid && p.IsValid());
  const log = (msg) => $.Msg(`${TAG} ${msg}`);
  const logged = new Set();
  const logOnce = (key, msg) => { if (!logged.has(key)) { logged.add(key); log(msg); } };
  // E2E artifact: one console line per item, because console.log cuts a $.Msg near 2 KB (live: the souls array ran into the next
  // line). verify-timeline-live.js reads the newest block.
  const logData = (kind, items) => {
    log(`data ${kind} begin ${items.length}`);
    for (const item of items) log(`data ${kind} + ${JSON.stringify(item)}`);
  };
  const num = (text) => { const n = parseInt(String(text).replace(/[^0-9-]/g, ""), 10); return Number.isFinite(n) ? n : 0; };
  // "27:51", "1:02:03" or "-0:05" -> seconds; null for anything else (oh_state.js parseClock).
  const parseClock = (text) => {
    const match = /^\s*(-?)(\d+):(\d{2})(?::(\d{2}))?\s*$/.exec(String(text || ""));
    if (!match) return null;
    const parts = match[4] === undefined ? [0, +match[2], +match[3]] : [+match[2], +match[3], +match[4]];
    const seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
    return match[1] ? -seconds : seconds;
  };
  const secs = (text) => { const s = parseClock(text); return s === null ? -1 : s; };
  const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const fmtK = (v) => `${(v / 1000).toFixed(1)}K`;

  const UI = {
    page: null, screen: null, scoreboard: null, graphs: null, tip: null,
    names: [null, null], results: [null, null], worth: [null, null], kills: [null, null],
    clock: null, match: null, mode: null, soulsLabel: null, frame: null,
    viewBtn: null,
    graph: null, draw: null, canvas: null, marks: null, peaks: [null, null], end: null, ticks: null, events: null, stems: null,
    top: null, bottom: null, axis: null,
    hover: null, strips: null, cursor: null, cursorDot: null, chip: null, // stat timeline
    rowLabels: [], rowHint: null, pips: null, buyNote: null,
    progress: null, progressFill: null, progressText: null, progressStep: null,
    credit: null, creditDonate: null // standalone-only credit strip
  };
  const board = {
    key: "",
    pipSlot: -1,
    walkers: null,
    flex: false,
    namesGen: -1,
    gen: 0,
    rescan: null, // a scan to run again (retryScan): { m, gen, attempt, at }
    stockHidden: [], // stock labels hidden by show(): opacity 0 and no hit testing until teardown
    cols: [], // per player row: { hero, column, souls, plate, nameBlock, items, delay }
    focused: false,
    blurAt: 0,
    introShown: false,
    introToken: 0, // bumps on every entrance change; a stale scheduled item fade-in does nothing
    hovered: null, // the graph column the scan last hovered (its stock onmouseout closes the tooltip)
    sig: "",
    bound: null,
    loadingSince: 0,
    progressGen: 0,
    hooked: null, // the page whose screen-pick event wakes the board
    loop: 0,
    burstUntil: 0,
    scanning: 0, // gen of the scan in progress (0: none); the tooltip stays muted while it runs
    graphScale: 0,
    fitScale: 1,
    fitOn: false,
    fitLogged: 1,
    revealToken: 0,
    tagOn: false, // the end tag may show (board shown); see showEndTag
    tagToken: 0,
    graphDraws: [],
    matchId: "", // the shown match's id (copied by a click on #NSMatch)
    mode: "",
    copyToken: 0,
    head: null, // the header's final texts and each team's heroes: { worth: [2], kills: [2], clock, heroes: [2][] }
    finalSouls: new Map(), // hero -> the scan's souls-by-source tooltip at the end
    timeline: null, // the stat timeline: { n, times, by: hero -> { <key>: [n], src: [n] }, heroes }
    graphYOf: null,
    leadAt: new Map(),
    duration: 0,
    hoverCol: -1, // the graph column under the mouse (-1: none, final numbers shown)
    hoverToken: 0,
    rows: STATS.map(([key]) => key), // the seven rows' stat keys ("" = empty row); kept for the next match and saved
    view: "stats", // "stats" or "damage" (the damage breakdown, setView); kept for the next match, not saved
    matchDur: 0
  };


  function findPage() {
    let p = ctx;
    while (ok(p) && p.paneltype !== "CitadelPostGameNew") p = p.GetParent();
    return ok(p) ? p : null;
  }

  let rootCache = null; // the window root outlives a dead context panel: teardown can still reach the tooltip layer
  function windowRoot() {
    if (!ok(ctx)) return rootCache;
    let p = ctx;
    while (ok(p) && ok(p.GetParent())) p = p.GetParent();
    if (ok(p)) rootCache = p;
    return p;
  }

  // UI field -> the layout's panel id. The per-team fields (arrays of two) take the team number, 1 or 2, after their id.
  const PANEL_IDS = { clock: "NSClock", match: "NSMatch", mode: "NSMode", soulsLabel: "NSSoulsLabel", labels: "NSLabels",
    graph: "NSGraph", draw: "NSGraphDraw", canvas: "NSGraphCanvas", marks: "NSGraphMarks", end: "NSGraphEnd", ticks: "NSGraphTicks",
    events: "NSGraphEvents", stems: "NSGraphStems", top: "NSGraphTop", bottom: "NSGraphBottom", axis: "NSGraphAxis",
    hover: "NSGraphHover", strips: "NSGraphStrips", cursor: "NSGraphCursor", cursorDot: "NSGraphCursorDot",
    chip: "NSGraphChip", rowHint: "NSRowHint", buyNote: "NSBuyNote", progress: "NSProgress", progressFill: "NSProgressFill",
    progressText: "NSProgressText", progressStep: "NSProgressStep", frame: "NSFrame", viewBtn: "NSViewBtn" };
  const TEAM_IDS = { names: "NSTeamName", results: "NSResult", worth: "NSWorth", kills: "NSKills", peaks: "NSGraphPeak" };
  function bindUI() {
    for (const key of Object.keys(PANEL_IDS)) UI[key] = ctx.FindChildTraverse(PANEL_IDS[key]);
    for (const key of Object.keys(TEAM_IDS)) for (const i of [1, 2]) UI[key][i - 1] = ctx.FindChildTraverse(`${TEAM_IDS[key]}${i}`);
    const rowLabels = ctx.FindChildTraverse("NSRowLabels");
    UI.rowLabels = ok(rowLabels) ? rowLabels.Children() : [];
    if (ok(UI.match)) UI.match.SetPanelEvent("onactivate", copyMatchId);
    if (ok(UI.viewBtn)) UI.viewBtn.SetPanelEvent("onactivate", () => setView(board.view === "damage" ? "stats" : "damage"));
    setView(board.view);
    // standalone-only credit strip: the text carries the version, only the donate label takes clicks
    UI.credit = ctx.FindChildTraverse("NSCredit");
    UI.creditDonate = ctx.FindChildTraverse("NSCreditDonate");
    const creditText = ctx.FindChildTraverse("NSCreditText");
    if (ok(creditText)) creditText.text = CREDIT_TEXT;
    if (ok(UI.creditDonate)) UI.creditDonate.SetPanelEvent("onactivate", openDonate);
  }

  // ---------- credit strip (standalone only) ----------
  // The strip follows the frame: NSOn with the board, NSIntro with its entrance (that also makes the donate label hittable).
  function openDonate() {
    try { $.DispatchEvent("ExternalBrowserGoToURL", DONATE_URL); } catch (e) { log(`donate link: ${e}`); }
  }
  function creditSet(on, intro) {
    const p = UI.credit;
    if (!ok(p)) return;
    if (on) p.AddClass("NSOn"); else p.RemoveClass("NSOn");
    if (intro) p.AddClass("NSIntro"); else p.RemoveClass("NSIntro");
  }

  // ---------- footer toaster --------
  // The stock page footer (.CarouselNav = screen arrows + dots, #ReplayButton) covers the bottom of the board. While the board is shown
  // (built, Scoreboard screen focused, page visible) both are hidden by default and pop in like a toast while the mouse is on them; when the
  // board first shows they pop in for FOOT_INTRO_S and leave, so the player learns they are there. Off the board nothing of it is left:
  // every inline style written here is written back to its stock value. Stock panels are restyled in place, never reparented. Inline styles + panel events (not a
  // stylesheet in the page override): the page override is pinned and a wrong include breaks the whole page. An opacity-0 panel still
  // hit-tests (so the hidden nav takes the hover), FooterBar / FooterBarMid are hittest=false and never get :hover, and an ancestor of
  // a hovered panel has :hover (BHasHoverStyle). The events sit on the nav and on #ReplayButton's parent (FooterBarBR: the stock
  // button's own events, e.g. a tooltip, stay untouched). One scheduled check per transition, no polling.
  const FOOT_INTRO_S = 5;
  const FOOT_GRACE_S = 0.5;
  const FOOT_IN_S = 0.4;
  const FOOT_OUT_S = 0.3;
  const FOOT_DROP_PX = 28; // small: if the hit box follows the transform, the hidden nav must still be partly on screen to take the hover
  const FOOT_POP = "cubic-bezier( 0.3, 1.6, 0.5, 1 )"; // overshoots: the same curve as the stylesheet's NSStamp
  const FOOT_STOCK = { transitionProperty: "none", transitionDuration: "0s", transitionTimingFunction: "ease", opacity: "1", transform: "none" };
  const foot = { on: false, shown: false, token: 0, nav: null, replay: null, zone: null, strip: null, hooked: [] };
  // Live 2026-12-10 (pak11 86d7a653): neither the hidden nav nor FooterBarBR took the hover (opacity 0 or the transform moved their hit
  // box), so an own transparent strip (#NSFootZone, footStrip) takes it where the hidden panels were; once they show, the mouse is on
  // them instead (FooterBar is drawn over the board).
  function footFind() {
    if (!ok(UI.page)) return false;
    if (!ok(foot.nav)) {
      const dots = UI.page.FindChildTraverse("CarouselNavItems");
      foot.nav = ok(dots) ? dots.GetParent() : null;
    }
    if (!ok(foot.replay)) {
      foot.replay = UI.page.FindChildTraverse("ReplayButton");
      foot.zone = ok(foot.replay) ? foot.replay.GetParent() : null;
    }
    return ok(foot.nav) || ok(foot.replay);
  }
  function footHeld() {
    return [foot.nav, foot.zone, foot.strip].some((p) => ok(p) && p.BHasHoverStyle());
  }
  // Both panels move together. The transition is written before the target so the change animates.
  function footMove(show, instant) {
    foot.shown = show;
    const how = instant ? { transitionDuration: "0s" }
      : show ? { transitionDuration: `${FOOT_IN_S}s`, transitionTimingFunction: FOOT_POP }
        : { transitionDuration: `${FOOT_OUT_S}s`, transitionTimingFunction: "ease-in" };
    const to = show ? { opacity: "1", transform: "translateY( 0px )" } : { opacity: "0", transform: `translateY( ${FOOT_DROP_PX}px )` };
    for (const p of [foot.nav, foot.replay]) css(p, { transitionProperty: "opacity, transform", ...how, ...to });
  }
  // Back to stock with explicit values, never null: a null write leaves opacity 0 hidden live (the OH validator's stuckHidden rule). The
  // transition goes first, so the panel does not animate back.
  function footClear(panel) {
    css(panel, FOOT_STOCK);
  }
  // The mouse left (or the intro ran out): hide unless the mouse is on one of them again.
  function footSettle(token) {
    if (stopped || !foot.on || token !== foot.token || footHeld()) return;
    footMove(false, false);
  }
  function footOver() {
    if (stopped || !foot.on) return;
    foot.token++;
    if (!foot.shown) footMove(true, false);
  }
  function footOut() {
    if (stopped || !foot.on) return;
    const token = ++foot.token;
    $.Schedule(FOOT_GRACE_S, () => footSettle(token));
  }
  // The strip: own, full width, FOOT_STRIP_PX high at the bottom of the board root (the ScoreboardScreen, drawn under FooterBar), before
  // the credit strip so DONATE stays on top. Live 2026-12-10 (pak11 c4a60139): a strip made in the page's own container took no hover.
  const FOOT_STRIP_PX = 80;
  function footStrip() {
    if (ok(foot.strip)) return foot.strip;
    const root = ok(UI.frame) ? UI.frame.GetParent() : null; // NSBoard
    if (!ok(root)) return null;
    const strip = $.CreatePanel("Panel", root, "NSFootZone");
    strip.hittest = true;
    css(strip, { width: "100%", height: `${FOOT_STRIP_PX}px`, verticalAlign: "bottom" });
    if (ok(UI.credit) && UI.credit.GetParent() === root) root.MoveChildBefore(strip, UI.credit);
    foot.strip = strip;
    return strip;
  }
  function footOn() {
    if (foot.on || !footFind()) return;
    const strip = footStrip();
    if (ok(strip)) { strip.visible = true; strip.hittest = true; }
    for (const p of [foot.nav, foot.zone, strip]) {
      if (!ok(p) || foot.hooked.includes(p)) continue;
      p.SetPanelEvent("onmouseover", footOver);
      p.SetPanelEvent("onmouseout", footOut);
      foot.hooked.push(p);
    }
    foot.on = true;
    const token = ++foot.token;
    footMove(false, true);
    $.Schedule(0.05, () => {
      if (stopped || !foot.on || token !== foot.token) return;
      footMove(true, false);
      $.Schedule(FOOT_INTRO_S, () => footSettle(token));
    });
    log("footer: hidden on the board, shown on hover");
  }
  function footOff() {
    if (!foot.on) return;
    foot.on = false;
    foot.shown = false;
    foot.token++;
    footClear(foot.nav);
    footClear(foot.replay);
    if (ok(foot.strip)) { foot.strip.hittest = false; foot.strip.visible = false; }
  }

  // ---------- progress bar ----------
  // null fraction = indeterminate (a CSS loop runs). The fill scales on X (transform only, transition in CSS).
  let lastFill = -1;
  function setFill(f) {
    if (f === lastFill || !ok(UI.progressFill)) return;
    lastFill = f;
    UI.progressFill.style.transform = `scale3d(${Math.max(0.001, f)}, 1, 1)`;
  }

  function progress(fraction, label, step) {
    if (!ok(UI.progress)) return;
    board.progressGen++;
    ctx.AddClass("NSBusy");
    UI.progress.RemoveClass("NSDone");
    UI.progress.SetHasClass("NSIndeterminate", fraction === null);
    if (fraction !== null) setFill(Math.round(Math.max(0, Math.min(1, fraction)) * 100) / 100);
    setText(UI.progressText, label);
    setText(UI.progressStep, step || "");
  }

  function progressDone() {
    if (!ok(UI.progress)) return;
    progress(1, "MATCH READ", "");
    UI.progress.AddClass("NSDone");
    const gen = board.progressGen;
    $.Schedule(0.95, () => { if (!stopped && gen === board.progressGen) progressHide(); });
  }

  function progressHide() {
    board.progressGen++;
    ctx.RemoveClass("NSBusy");
    if (ok(UI.progress)) UI.progress.RemoveClass("NSDone");
    setFill(0);
  }

  function loading() {
    if (!board.loadingSince) board.loadingSince = Date.now();
    if (Date.now() - board.loadingSince < LOADING_MAX_MS) progress(null, "LOADING MATCH", "");
    else progressHide();
  }


  // Row values come from a hidden label bound to the row's own dialog variables (exact numbers; stock text is "18k"); it resolves
  // in the frame it is created (probe 1).
  function readRow(row) {
    let holder = row.FindChild("NSBinds");
    if (!ok(holder)) {
      holder = $.CreatePanel("Panel", row, "NSBinds", { hittest: "false" });
      holder.style.width = "0px";
      holder.style.height = "0px";
      holder.style.opacity = "0";
      $.CreatePanel("Label", holder, "NSBind", { text: BIND, hittest: "false" });
    }
    const label = holder.FindChild("NSBind");
    const parts = ok(label) ? String(label.text).split("|") : [];
    if (parts.length !== BIND_PARTS || parts.some((p) => p.indexOf("{") >= 0)) return null;
    const v = { row, text: {}, value: {}, award: {}, hero: num(parts[STATS.length]), account: "" };
    STATS.forEach(([key, , award], i) => {
      v.text[key] = parts[i];
      v.value[key] = num(parts[i]);
      v.award[key] = !!award && row.BHasClass(award);
    });
    v.matchId = parts[STATS.length + 1];
    v.duration = num(parts[STATS.length + 2]) * 60 + num(parts[STATS.length + 3]);
    v.split = { healing: num(parts[STATS.length + 4]), barrier: num(parts[STATS.length + 5]) };
    // Stock MVP marks: MVP_Rank1 = MVP (mvp_trophy), MVP_Rank2/3 = Key Player (key_player_trophy).
    v.mvp = row.BHasClass("MVP_Rank1") ? 1 : row.BHasClass("MVP_Rank2") ? 2 : row.BHasClass("MVP_Rank3") ? 3 : 0;
    const name = row.FindChildTraverse("PlayerName");
    try { v.account = ok(name) ? String(name.accountid || "") : ""; } catch (e) { v.account = ""; }
    return v;
  }

  function readTeam(index) {
    const team = UI.scoreboard.FindChildTraverse(`Team${index}`);
    const players = ok(team) ? team.FindChildTraverse("TeamPlayers") : null;
    if (!ok(players)) return null;
    const rows = [];
    let totals = null;
    for (const row of players.Children()) {
      const v = readRow(row);
      if (!v) return null;
      if (row.BHasClass("TotalsRow")) totals = v;
      else if (v.hero > 0) rows.push(v);
      else return null;
    }
    if (!totals || rows.length === 0) return null;
    return { win: team.BHasClass("IsWinningTeam"), rows, totals };
  }

  function readMatch() {
    const teams = [readTeam(1), readTeam(2)];
    if (!teams[0] || !teams[1]) return null;
    healingWithBarriers(teams);
    const first = teams[0].rows[0];
    return { id: first.matchId, duration: first.duration, teams };
  }
  // HEALING is healing + barriers. The stock {i:player_healing} also subtracts self-damage (match 137998268: Shiv 4,544 - 1,833 = 2,711),
  // so its AwardHealing star is recomputed here (ties all starred, none when nobody healed).
  function healingWithBarriers(teams) {
    const players = teams[0].rows.concat(teams[1].rows);
    const like = players.map((player) => player.text.souls).find((t) => /\d[^\d]\d{3}/.test(t)) || "";
    for (const player of players.concat([teams[0].totals, teams[1].totals])) {
      player.value.heal = player.split.healing + player.split.barrier;
      player.text.heal = fmtLike(like, player.value.heal);
    }
    const top = Math.max(...players.map((player) => player.value.heal));
    for (const player of players) player.award.heal = top > 0 && player.value.heal === top;
  }

  const matchKey = (match) => `${match.id}:${match.teams.map((t) => t.rows.map((player) => player.hero).join(",")).join("/")}`;


  function setText(label, text) {
    if (ok(label) && label.text !== text) label.text = text;
  }
  // The team 1 / team 2 pair of classes `prefix`Team1 / `prefix`Team2, for side 0 / 1 (-1: neither).
  const teamClass = (panel, prefix, side) => { panel.SetHasClass(`${prefix}Team1`, side === 0); panel.SetHasClass(`${prefix}Team2`, side === 1); };
  // Keeps one class `prefix`<key> on a panel while holder[field] remembers the key it shows (a falsy key shows none).
  const swapClass = (panel, prefix, holder, field, key) => {
    if (holder[field] === key) return;
    if (holder[field]) panel.RemoveClass(prefix + holder[field]);
    if (key) panel.AddClass(prefix + key);
    holder[field] = key;
  };

  function renderHeader(match) {
    const anyWin = match.teams[0].win || match.teams[1].win;
    match.teams.forEach((t, i) => {
      setText(UI.names[i], $.Localize(`#Citadel_Team${i + 1}_Name`));
      setText(UI.results[i], anyWin ? (t.win ? "VICTORY" : "DEFEAT") : "");
      if (ok(UI.results[i])) {
        UI.results[i].SetHasClass("NSWin", anyWin && t.win);
        UI.results[i].SetHasClass("NSLoss", anyWin && !t.win);
      }
      setText(UI.worth[i], fmtK(t.totals.value.souls));
      setText(UI.kills[i], String(t.totals.value.kills));
    });
    setText(UI.clock, clock(match.duration));
    board.head = { worth: UI.worth.map((l) => (ok(l) ? l.text : "")), kills: UI.kills.map((l) => (ok(l) ? l.text : "")), clock: clock(match.duration),
      heroes: match.teams.map((t) => t.rows.map((player) => player.hero)) };
    board.matchId = String(match.id || "");
    board.matchDur = match.duration;
    board.copyToken++; // a pending "copied" label is replaced by this match's
    board.mode = "";
    setText(UI.mode, "");
    readMode();
    setText(UI.match, matchLine());
    if (ok(UI.match)) UI.match.RemoveClass("NSCopied");
  }

  // The game mode comes from the hidden stock .MatchMode label ({s:match_mode}); an unbound label reads as nothing.
  function matchLine() {
    return `MATCH ${board.matchId}`;
  }
  function readMode() {
    if (stopped || !ok(UI.screen)) return;
    let mode = "";
    for (const kid of UI.screen.Children()) {
      if (!kid.BHasClass("MatchMode")) continue;
      const t = labelText(kid);
      if (t && !t.includes("{") && !t.startsWith("#")) mode = t.toUpperCase();
    }
    if (!mode || mode === board.mode) return;
    board.mode = mode;
    log(`mode: ${mode}`);
    setText(UI.mode, mode);
  }

  // The stock action CitadelPostGameCopyMatchID() copies the uint64 match id as decimal text (Plat_SetClipboardText; client.dll 6821
  // 0x181b2bcb0). If dispatching throws, a laid-out TextEntry with the id is selected and copied (TextEntryCopyToClipboard;
  // CopyStringToClipboard threw in the Escape menu).
  const COPIED_S = 1.5;
  function copyByEntry(text) {
    const entry = ctx.FindChildTraverse("NSCopyEntry"); // laid out from the start (pg_board.xml)
    if (!ok(entry)) return false;
    let copied = false;
    try {
      entry.text = text;
      entry.SetFocus();
      entry.SelectAll();
      copied = $.DispatchEvent("TextEntryCopyToClipboard", entry) !== false;
    } catch (e) { copied = false; }
    try { $.DispatchEvent("DropInputFocus", entry); } catch (e) { /* focus stays */ }
    return copied;
  }
  function copyMatchId() {
    if (stopped || !board.matchId || !ok(UI.match)) return;
    let route = "";
    try {
      $.DispatchEvent("CitadelPostGameCopyMatchID", UI.match);
      route = "stock";
    } catch (e) { route = ""; }
    if (!route && copyByEntry(board.matchId)) route = "entry";
    log(`match id ${route ? `copied (${route})` : "not copied"}`);
    const token = ++board.copyToken;
    setText(UI.match, route ? "MATCH ID COPIED" : matchLine());
    UI.match.SetHasClass("NSCopied", !!route);
    $.Schedule(COPIED_S, () => {
      if (stopped || token !== board.copyToken || !ok(UI.match)) return;
      setText(UI.match, matchLine());
      UI.match.RemoveClass("NSCopied");
    });
  }

  // Stock panels are restyled in place, never reparented: C++ looks row children up by id later and a missing one is fatal (live
  // 2026-10-25: "FATAL ERROR: Unable to find child 'ItemsContainer'"). Reordering within one parent is safe (#CopyBuildButton, live 2026-11-23).
  function css(panel, styles) {
    if (!ok(panel)) return;
    for (const key of Object.keys(styles)) panel.style[key] = styles[key];
  }
  const hide = (panel) => css(panel, { visibility: "collapse" });
  // What every restyled stock box starts from: it hugs its children, has no padding and clips nothing.
  const BOX = { height: "fit-children", padding: "0px", overflow: "noclip" };
  // Stock labels hidden with opacity 0 (#MatchID, .MatchMode) still take hover and click and show the "Copy match ID" tooltip over
  // empty space, so hit testing goes off with them; teardown restores both.
  function stockHit(panel, on) {
    if (!ok(panel)) return;
    try { panel.hittest = on; panel.hittestchildren = on; } catch (e) { /* property missing: opacity alone */ }
  }
  function stockHide(panel) {
    css(panel, { opacity: "0" });
    stockHit(panel, false);
    if (!board.stockHidden.includes(panel)) board.stockHidden.push(panel);
  }
  function stockRestore() {
    for (const panel of board.stockHidden) {
      css(panel, { opacity: "1" });
      stockHit(panel, true);
    }
    board.stockHidden = [];
  }

  // The 700 px body fits 4 rows of final items; each further row of 3 icons runs into the lead graph (fitGraph moves it down, capped above
  // the stock bottom controls: Back / page dots / Watch Replay).
  const ITEM_PER_ROW = 3;
  const ITEMS_ROOM_PX = 164;
  const ITEMS_CLEAR_PX = 6;
  const GRAPH_GAP_PX = 8; // the stylesheet's .NSGraph margin-top
  const GRAPH_PUSH_MAX_PX = 26;
  const itemCounts = () => board.cols.map((col) => (ok(col.items) ? col.items.GetChildCount() : 0));
  function recountItems() {
    if (!board.itemCounts || !board.cols.length) return;
    board.itemAt = ((board.itemAt || 0) + 1) % board.cols.length;
    let n = -1;
    try { n = board.cols[board.itemAt].items.GetChildCount(); } catch (e) { return; }
    if (n !== board.itemCounts[board.itemAt]) fitGraph();
  }
  function fitGraph() {
    if (!ok(UI.graph)) return;
    const counts = itemCounts();
    board.itemCounts = counts;
    const most = Math.max(0, ...counts);
    const rows = Math.ceil(most / ITEM_PER_ROW);
    const push = Math.min(GRAPH_PUSH_MAX_PX, Math.max(0, Math.ceil(rows * geometry.itemRow + ITEMS_CLEAR_PX - ITEMS_ROOM_PX)));
    css(UI.graph, { marginTop: `${GRAPH_GAP_PX + push}px` });
    log(`items: ${most} max, ${rows} rows, graph pushed ${push}px, per column ${counts.join(",")}`);
  }

  function labelText(panel) {
    if (!ok(panel)) return "";
    if (typeof panel.text === "string" && panel.text.trim()) return panel.text.trim();
    for (const kid of panel.Children()) {
      const t = labelText(kid);
      if (t) return t;
    }
    return "";
  }

  // Rows start at y 130. Stock draws .ScoreboardScrollContainer translateY(80px) below its box; the translation is removed and its 80 px
  // added to the margin, since the bottom 80 px of the rows outside the scoreboard's box took no hover (live 2026-10-25: 3rd and 4th
  // item rows). Heights are fit-children: stock heights clip the taller columns.
  const STOCK_SHIFT = 80;
  const ROWS_TOP = 49 + STOCK_SHIFT;
  // Rows' top under the fit. A panel's own margin is not scaled by its own ui-scale, so the scoreboard's margin-top is written by hand:
  // the frame's 22 px stays, the rest (ROWS_TOP - FIT_FROM) shrinks with s.
  const fitTop = (s) => Number((FIT_FROM + (ROWS_TOP - FIT_FROM) * s).toFixed(2));
  const fitUi = (s) => (s < 1 ? `${(s * 100).toFixed(1)}%` : "100%");
  function fitWidth() {
    const w = Number(ctx.actuallayoutwidth);
    const k = Number(ctx.actualuiscale_x);
    return w > 0 && k > 0 ? w / k : 0;
  }
  // ui-scale is a layout scale: the 1600 px panels become 1600 * s. pre-transform-scale2d clipped both panels at the page
  // width before the transform (live 2026-11-13, build 6861). Written on the frame and the scoreboard; factor 1 writes 100%.
  function fitWrite(s) {
    if (s < 1) board.fitOn = true; else if (!board.fitOn) return;
    for (const p of [UI.frame, UI.scoreboard]) css(p, { uiScale: fitUi(s) });
    css(UI.scoreboard, { marginTop: `${fitTop(s)}px` });
    if (s >= 1) board.fitOn = false;
    if (board.tagOn) endTagSoon(); // the frame's scale moved the graph: place the tag again
  }
  function fitBoard() {
    const w = fitWidth();
    if (!(w > 0)) return;
    // A new page width at the same scale still moves the centred graph: place the tag and the axis again.
    if (w !== board.fitWidthSeen) { board.fitWidthSeen = w; if (board.tagOn) endTagSoon(); }
    const s = Math.min(1, Math.floor((w / fitNeed()) * 1000) / 1000);
    if (s === board.fitScale) return;
    board.fitScale = s;
    fitWrite(s);
    if (s === board.fitLogged) return;
    board.fitLogged = s;
    log(`fit: width ${Math.round(w)}, scale ${s}`);
  }
  function layoutScoreboard() {
    const sb = UI.scoreboard;
    const width = `${2 * geometry.team + geometry.gutter}px`;
    css(sb, {
      ...BOX,
      width,
      horizontalAlign: "center",
      verticalAlign: "top",
      marginTop: `${fitTop(board.fitScale)}px`,
      marginBottom: "0px",
      uiScale: fitUi(board.fitScale)
    });
    const inner = sb.GetChild(0);
    css(inner, { ...BOX, width, flowChildren: "right", margin: "0px", transform: "none" });
    hide(sb.FindChildTraverse("MatchInfoContainer"));
    for (const i of [1, 2]) {
      const team = sb.FindChildTraverse(`Team${i}`);
      css(team, {
        ...BOX,
        width: `${geometry.team}px`,
        flowChildren: "down",
        margin: "0px",
        backgroundColor: "#00000000"
      });
      if (i === 2) css(team, { marginLeft: `${geometry.gutter}px` });
      hide(ok(team) ? team.FindChildTraverse("TeamTableHeader") : null);
      const players = ok(team) ? team.FindChildTraverse("TeamPlayers") : null;
      css(players, {
        ...BOX,
        width: "fit-children",
        flowChildren: "right",
        horizontalAlign: i === 1 ? "right" : "left",
        margin: "0px"
      });
    }
  }

  // Player name: our own CitadelUserName (live: shows the account name); the stock name block (which ShowRank may extend) is the fallback.
  function renderName(plate, player, nameBlock, main, column) {
    let own = null;
    try {
      own = $.CreatePanel("CitadelUserName", plate, "", { accountid: player.account, hittest: "false" });
    } catch (e) {
      own = null;
    }
    $.Schedule(1.0, () => {
      if (stopped || !ok(plate)) return;
      if (ok(own) && labelText(own)) return;
      if (!ok(nameBlock)) { logOnce("name:none", "names: no name for a row"); return; }
      hide(plate);
      css(nameBlock, { visibility: "visible", width: "105px", height: "36px", backgroundColor: "#1c1d22", margin: "0px" });
      main.MoveChildBefore(column, nameBlock);
      logOnce("name:stock", `names: own CitadelUserName empty; showing the stock name ("${labelText(nameBlock)}")`);
    });
  }

  // CitadelModIcon is 51 px (3 px padding + 45 px art) with overflow noclip: forcing a smaller size let neighbours draw over the art
  // (live: "half cropped"), so scale: no padding, the 45 px container at ui-scale 75% = 33.75 px, three across in 105 px.
  function styleItems(items) {
    // Stock gives ItemsContainer a parent-relative height: 0 inside a fit-children row (live: nothing showed).
    css(items, {
      ...BOX,
      width: `${geometry.col + 3}px`,
      margin: "6px 0px 0px 0px",
      uiScale: "100%",
      flowChildren: "right-wrap",
      horizontalAlign: "left",
      verticalAlign: "top",
      visibility: "visible"
    });
    // Stock icons are vertical-align: center, which stacks every wrapped row on the middle one.
    for (const icon of items.Children()) {
      css(icon, {
        width: "45px",
        height: "45px",
        padding: "0px",
        uiScale: "75%",
        margin: geometry.itemGap,
        verticalAlign: "top",
        horizontalAlign: "left",
        opacity: "1",
        saturation: "1"
      });
    }
    items.SetPanelEvent("onmouseover", () => hoverItems(items));
    items.SetPanelEvent("onmouseout", () => unhoverItems(items));
  }

  // Live (client 6819, 2026-10-26): the stock "#ItemsContainer CitadelModIcon:hover" scales an item 1.5x and later siblings draw over it.
  // A short poll finds the hovered item (BHasHoverStyle; the stock ItemsContainer gets onmouseover/onmouseout) and an inline z-index lifts
  // it and its ancestors up to the scoreboard.
  const HOVER_S = 0.02;
  const HOVER = { items: null, icon: null, chain: [], token: 0 };
  function lift(panel, on) {
    if (ok(panel)) panel.style.zIndex = on ? "1" : "0";
  }
  function hoverItems(items) {
    if (stopped || HOVER.items === items) return;
    unhoverItems(HOVER.items);
    HOVER.items = items;
    HOVER.chain = [];
    wantBuys();
    for (let p = items; ok(p) && p !== UI.scoreboard; p = p.GetParent()) HOVER.chain.push(p);
    for (const p of HOVER.chain) lift(p, true);
    pollHover(++HOVER.token);
  }
  function pollHover(token) {
    if (stopped || token !== HOVER.token) return;
    const items = HOVER.items;
    if (!ok(items) || !items.BHasHoverStyle()) { unhoverItems(items); return; }
    let hovered = null;
    for (const icon of items.Children()) if (icon.BHasHoverStyle()) { hovered = icon; break; }
    if (hovered !== HOVER.icon) {
      lift(HOVER.icon, false);
      buyLabel(HOVER.icon, false);
      lift(hovered, true);
      buyLabel(hovered, true);
      HOVER.icon = hovered;
    }
    $.Schedule(HOVER_S, () => pollHover(token));
  }
  // The stock item tooltip (CitadelModDetailsTooltip) opens on the icon's native onmouseover and closes on its onmouseout. When the page hides,
  // the screen changes or the dashboard goes away under the mouse no onmouseout comes and it stays up into the next game. Closed the stock way
  // (the same DispatchPanelEvent the scan's `out` uses), then TooltipVisible dropped as hideTip does for the graph tooltip.
  function closeItemTip(icon) {
    try { if (ok(icon)) $.DispatchEvent("DispatchPanelEvent", icon, "onmouseout"); } catch (e) { /* the icon is gone */ }
    try {
      const tip = windowRoot().FindChildTraverse("CitadelModDetailsTooltip");
      if (ok(tip) && tip.BHasClass(TIP_SHOWN)) tip.RemoveClass(TIP_SHOWN);
    } catch (e) { /* no tooltip layer */ }
  }
  // force: also when no board hover is known (stop, page gone); the hidden-page check stays free (no tree walk) otherwise.
  function itemsLeft(force) {
    if (HOVER.items) unhoverItems(HOVER.items, true); else if (force) closeItemTip(null);
  }
  // abnormal: the mouse did not leave through onmouseout (page hide, blur, stop, teardown); a normal mouseout must not touch the shared tooltip
  // (the next icon's mouseover may already have opened it again).
  function unhoverItems(items, abnormal) {
    if (!items || HOVER.items !== items) return;
    HOVER.token++;
    if (abnormal) closeItemTip(HOVER.icon);
    lift(HOVER.icon, false);
    buyLabel(HOVER.icon, false);
    for (const p of HOVER.chain) lift(p, false);
    HOVER.items = null;
    HOVER.icon = null;
    HOVER.chain = [];
  }

  // ---------- commend and create build ----------
  // The stock commend button lives in the row's first child, .CommendContainer (citadel_db_post_game_scoreboard_new.xml); it is never
  // reparented. The stock "Create Build" button (#CopyBuildButton, the .PlayerRow's last child; C++ makes a local unpublished build from
  // the player's purchases) is moved to the front of its own parent, never reparented. Stock CSS decides whether it exists:
  // .CanCommendPlayers on the page; none for bots, the local player or a commended player (stock commended icon instead).
  const COMMEND_POLL_S = 0.1;
  const CORNER_BUTTON = { width: "28px", height: "28px", verticalAlign: "top", backgroundColor: "#10130Dcc", borderRadius: "50%",
    backgroundPosition: "50% 50%", backgroundRepeat: "no-repeat", preTransformScale2d: "1" };
  const COMMEND = { row: null, token: 0 };
  const commendBox = (row) => (ok(row) ? row.Children().find((k) => k.BHasClass("CommendContainer")) : null);
  function commendShown(row, on) {
    const box = commendBox(row);
    if (ok(box)) css(box.FindChildTraverse("CommendPlayerButton"), { opacity: on ? "1" : "0" });
    if (ok(row)) css(row.FindChildTraverse("CopyBuildButton"), { opacity: on ? "1" : "0" });
  }
  // main: the row's .PlayerRow (the button's parent); column: the board's column, already first in main.
  function placeCopyBuild(main, column) {
    const button = main.FindChild("CopyBuildButton");
    if (!ok(button) || !ok(column)) return;
    main.MoveChildBefore(button, column);
    css(button, { ...CORNER_BUTTON, visibility: "visible", horizontalAlign: "right", margin: "4px 4px -32px 0px", backgroundSize: "14px 18px",
      washColor: "#FFEFD7", zIndex: "2", opacity: "0", transitionProperty: "opacity, brightness", transitionDuration: "0.15s" });
  }
  function placeCommend(row) {
    const box = commendBox(row);
    if (!ok(box)) return;
    css(box, { width: "105px", height: "56px", margin: "0px 0px -56px 0px", padding: "0px", zIndex: "2", overflow: "noclip", visibility: "visible" });
    // Commend (or the stock "commended" badge) and Create Build share one look; the stock local-player caret (#LocalPlayerIdentifier) is hidden.
    for (const kid of box.Children()) {
      if (kid.id === "LocalPlayerIdentifier") { hide(kid); continue; }
      css(kid, { ...CORNER_BUTTON, horizontalAlign: "left", margin: "4px 0px 0px 4px" });
    }
    css(box.FindChildTraverse("CommendPlayerButton"), {
      opacity: "0",
      transitionProperty: "opacity, brightness, pre-transform-scale2d",
      transitionDuration: "0.15s"
    });
    row.SetPanelEvent("onmouseover", () => hoverCommend(row));
  }
  function hoverCommend(row) {
    if (stopped || COMMEND.row === row) return;
    commendShown(COMMEND.row, false);
    COMMEND.row = row;
    commendShown(row, true);
    pollCommend(++COMMEND.token);
  }
  function pollCommend(token) {
    if (stopped || token !== COMMEND.token) return;
    if (ok(COMMEND.row) && COMMEND.row.BHasHoverStyle()) { $.Schedule(COMMEND_POLL_S, () => pollCommend(token)); return; }
    commendShown(COMMEND.row, false);
    COMMEND.row = null;
    COMMEND.token++;
  }

  function decorateRow(player, teamIndex, index, loss) {
    const row = player.row;
    const items = row.FindChildTraverse("ItemsContainer");
    const main = ok(items) ? items.GetParent() : null;
    if (!ok(main)) throw new Error("row without ItemsContainer");
    // visible: C++ reuses rows across matches, and the last match's totals row (hidden by the board) can come back as a player row.
    css(row, {
      ...BOX,
      width: `${geometry.col}px`,
      margin: "0px 6px",
      flowChildren: "down",
      backgroundColor: "#00000000",
      backgroundImage: "none",
      visibility: "visible"
    });
    for (const kid of row.Children()) if (!ok(kid.FindChildTraverse("ItemsContainer")) && kid.id !== "NSBinds" && !kid.BHasClass("CommendContainer")) hide(kid);
    placeCommend(row);
    css(main, {
      ...BOX,
      width: `${geometry.col}px`,
      flowChildren: "down",
      margin: "0px",
      backgroundColor: "#00000000"
    });
    let nameBlock = null;
    for (const kid of main.Children()) {
      if (kid.id === "ItemsContainer") continue;
      if (!nameBlock && (kid.id === "PlayerName" || ok(kid.FindChildTraverse("PlayerName")))) nameBlock = kid;
      hide(kid);
    }
    styleItems(items);

    // Script-created panels under a stock row take the scoreboard's stylesheets (live), so the column is our own layout.
    const column = $.CreatePanel("Panel", main, "", { hittest: "false" });
    if (!column.BLoadLayout(COLUMN, false, false)) throw new Error(`could not load ${COLUMN}`);
    column.AddClass(`NSColumnTeam${teamIndex + 1}`);
    column.AddClass(`NSCol${index + 1}`);
    if (loss) column.AddClass("NSLoss");
    if (player.mvp === 1) column.AddClass("NSMVP");
    else if (player.mvp) column.AddClass("NSKey");
    if (player.mvp) {
      setText(column.FindChildTraverse("NSAwardText"), player.mvp === 1 ? "MVP" : "KEY PLAYER");
    }
    main.MoveChildBefore(column, items);
    placeCopyBuild(main, column);
    for (const id of ["NSPortrait", "NSPortraitLoss", "NSPortraitCard"]) {
      const portrait = column.FindChildTraverse(id);
      if (ok(portrait)) portrait.SetHeroID(player.hero);
    }
    const cells = column.FindChildTraverse("NSCells");
    const cellOf = {};
    STATS.forEach(([key], i) => {
      const cell = $.CreatePanel("Panel", cells, "", { class: "NSCell", hittest: "false" });
      cell.AddClass(`NSCell_${key}`);
      cell.AddClass(`NSSlot${i}`); // the row, whatever stat it shows (Street Brawl drops row 1 by its slot)
      if (i % 2) cell.AddClass("NSOdd");
      if (player.award[key]) { cell.AddClass("NSBest"); cell.AddClass(`NSBest_${key}`); }
      cellOf[key] = [cell, $.CreatePanel("Label", cell, "", { class: "NSCellValue", text: player.text[key], hittest: "false" })];
    });
    renderName(column.FindChildTraverse("NSPlate"), player, nameBlock, main, column);
    const delay = 0.10 + 0.05 * (teamIndex === 0 ? 5 - index : index);
    const entry = {
      hero: player.hero, row, main, column,
      souls: column.FindChildTraverse("NSSouls"),
      dmg: column.FindChildTraverse("NSDmgList"),
      dmgLines: null,
      plate: column.FindChildTraverse("NSPlate"),
      nameBlock, items, delay,
      cells: cellOf, text: player.text, award: player.award, value: player.value, split: player.split, teamIndex, teamKills: 0, srcLines: null,
      slots: STATS.map(([key]) => cellOf[key]),
      slotKey: STATS.map(([key]) => key),
      slotStar: STATS.map(([key]) => (player.award[key] ? key : ""))
    };
    board.cols.push(entry);
    css(items, { opacity: "0", transitionProperty: "opacity", transitionDuration: "0.3s", transitionTimingFunction: "ease-out" });
  }

  // The stock items fade by an inline transition, shown after their column (live: a transition-delay written with the
  // opacity was ignored and the items popped in first).
  function itemsShown(col, on) {
    if (!on) { css(col.items, { opacity: "0" }); return; }
    const token = board.introToken;
    $.Schedule(col.delay + 0.12, () => { if (!stopped && token === board.introToken) css(col.items, { opacity: "1" }); });
  }

  // Entrance animations start a frame after the panels are laid out (a trigger class, never a base-rule animation).
  function trigger(panels, cls) {
    const gen = board.gen;
    $.Schedule(0, () => {
      if (stopped || gen !== board.gen) return;
      for (const p of panels) if (ok(p)) p.AddClass(cls);
    });
  }

  // A row with nothing to say in this game is dropped (pg_board.css: NSNoTotal, NSNoSouls).
  function dropRow(cls, on) {
    if (ok(UI.labels)) UI.labels.SetHasClass(cls, on);
    for (const col of board.cols) if (ok(col.column)) col.column.SetHasClass(cls, on);
  }

  function renderSouls(byHero, final = false) {
    let any = false;
    const shown = [];
    for (const col of board.cols) {
      const data = byHero.get(col.hero);
      if (!ok(col.souls)) continue;
      col.souls.RemoveClass("NSShow");
      col.souls.RemoveClass("NSStatic");
      col.souls.RemoveClass("NSSoulsFinal");
      fillSouls(col, data ? data.rows : []);
      if (!data) continue;
      any = true;
      shown.push(col.souls);
    }
    if (final) board.finalSouls = byHero;
    if (ok(UI.soulsLabel)) UI.soulsLabel.SetHasClass("NSEmpty", !any);
    dropRow("NSNoSouls", final && !any);
    trigger(shown, "NSShow");
  }

  // A column's five source lines are pooled and refilled (also by the stat timeline); NSR<i> staggers the arrival stroke (CSS).
  function fillSouls(col, rows) {
    if (!ok(col.souls)) return;
    if (!col.srcLines) {
      col.srcLines = [];
      for (let i = 0; i < 5; i++) {
        const line = $.CreatePanel("Panel", col.souls, "", { class: `NSSrc NSR${i}`, hittest: "false" });
        const bar = $.CreatePanel("Panel", line, "", { class: "NSSrcBar", hittest: "false" });
        const name = $.CreatePanel("Label", line, "", { class: "NSSrcName", text: "", hittest: "false" });
        const pct = $.CreatePanel("Label", line, "", { class: "NSSrcPct", text: "", hittest: "false" });
        col.srcLines.push({ line, bar, name, pct, key: "" });
      }
    }
    const top = (rows || []).slice().sort((a, b) => b.value - a.value).slice(0, 5);
    col.srcLines.forEach((l, i) => {
      const s = top[i];
      l.line.SetHasClass("NSOff", !s);
      if (!s) return;
      const [key, name] = SOURCES[s.name] || ["other", s.name];
      swapClass(l.line, "NSSrc_", l, "key", key);
      l.bar.style.width = `${Math.max(0, Math.min(100, s.pct)).toFixed(1)}%`;
      setText(l.name, name);
      setText(l.pct, `${s.pct}%`);
    });
  }

  // ---------- soul lead graph ----------
  // The lead (team 1 minus team 2) is one monotone cubic line on a UICanvas (client.dll 6819 ui_canvas.cpp, static RE: ClearJS(color),
  // DrawSoftLinePointsJS(nPoints, [x0, y0, x1, y1, ...], thickness, softness, color); a colour that does not parse draws white).
  const PAD_Y = 12;
  const STEP_X = 3;
  // [outer, inner] area colours: the team colour mixed 18 % / 38 % into the plot's paper (#1A1813).
  const REVEAL_MS = 900;
  const graphX = (t, duration) => Math.max(0, Math.min(1, t / duration)) * geometry.chartW;
  function graphScale(maxAbs) {
    const unit = maxAbs > 20000 ? 5000 : maxAbs > 8000 ? 2000 : 1000;
    return Math.max(unit, Math.ceil(maxAbs * 1.08 / unit) * unit);
  }
  // Fritsch-Carlson monotone cubic through knots (xs[i], ys[i]), xs strictly increasing: f(x) passes through every knot
  // and stays within its interval's y values. Outside the knots it holds the end value; one knot is constant; none gives
  // NaN. (Observer HUD shares this one function with its HUD graph; this fork has no shared state file, so the board holds it.)
  function monotone(xs, ys) {
    const n = xs.length;
    if (n < 1) return () => NaN;
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    const m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
    }
    return (x) => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
      const h = xs[hi] - xs[lo];
      const t = (x - xs[lo]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[lo] + (t3 - 2 * t2 + t) * h * m[lo] + (-2 * t3 + 3 * t2) * ys[hi] + (t3 - t2) * h * m[hi];
    };
  }
  function stroke(points, thickness, softness, color) {
    if (points.length >= 4) board.graphDraws.push({ points, thickness, softness, color });
  }
  function paint(cutoff) {
    if (!ok(UI.canvas)) return;
    UI.canvas.ClearJS("#00000000");
    for (const d of board.graphDraws) {
      let pts = d.points;
      if (cutoff < geometry.chartW + 100) {
        pts = [];
        for (let i = 0; i < d.points.length; i += 2) {
          const x = d.points[i];
          const y = d.points[i + 1];
          if (x <= cutoff) { pts.push(x, y); continue; }
          const n = pts.length;
          if (n >= 2 && pts[n - 2] < cutoff) pts.push(cutoff, pts[n - 1] + (y - pts[n - 1]) * (cutoff - pts[n - 2]) / (x - pts[n - 2]));
          break;
        }
      }
      if (pts.length >= 4) UI.canvas.DrawSoftLinePointsJS(pts.length / 2, pts, d.thickness, d.softness, d.color);
    }
  }
  // [{ side: 0 | 1, pts: [[x, y], ...] }]: the line split where it crosses zero (side 0 = team 1 ahead).
  function leadRuns(samples, zero) {
    const runs = [];
    let run = null;
    for (const [x, y] of samples) {
      const side = y < zero - 1e-6 ? 0 : y > zero + 1e-6 ? 1 : -1;
      if (!run) { run = { side, pts: [[x, y]] }; continue; }
      if (side < 0 || side === run.side) { run.pts.push([x, y]); continue; }
      if (run.side < 0) { run.side = side; run.pts.push([x, y]); continue; }
      const [px, py] = run.pts[run.pts.length - 1];
      const cx = py === zero ? px : px + (zero - py) * (x - px) / (y - py);
      if (py !== zero) run.pts.push([cx, zero]);
      runs.push(run);
      run = { side, pts: [[cx, zero], [x, y]] };
    }
    if (run && run.side >= 0) runs.push(run);
    return runs;
  }
  function renderGraph(series, events, duration) {
    if (!ok(UI.graph) || !ok(UI.canvas)) return;
    board.graphArgs = [series, events, duration];
    const pts = series.filter((p) => p.t > 0 && p.t <= duration + 1).sort((p, q) => p.t - q.t);
    if (pts.length < 5 || duration <= 0) {
      UI.graph.RemoveClass("NSOn");
      board.graphScale = 0; // no graph: no tag and no axis (showEndTag)
      if (ok(UI.axis)) UI.axis.RemoveAndDeleteChildren();
      overOpacity(false);
      return;
    }
    const zero = GRAPH_H / 2;
    const half = zero - PAD_Y;
    const scale = graphScale(Math.max(1000, ...pts.map((p) => Math.abs(p.a - p.b))));
    const yOf = (lead) => zero - (lead / scale) * half;
    // Knots in pixels from the game start (lead 0); a repeated time keeps its last reading.
    const xs = [0];
    const ys = [zero];
    for (const p of pts) {
      const x = graphX(p.t, duration);
      if (x <= xs[xs.length - 1]) { if (x === xs[xs.length - 1] && xs.length > 1) ys[ys.length - 1] = yOf(p.a - p.b); continue; }
      xs.push(x);
      ys.push(yOf(p.a - p.b));
    }
    const curve = monotone(xs, ys);
    const endX = xs[xs.length - 1];
    const sampleXs = xs.slice();
    for (let x = STEP_X; x < endX; x += STEP_X) sampleXs.push(x);
    sampleXs.sort((a, b) => a - b);
    const samples = [];
    for (const x of sampleXs) if (!samples.length || x - samples[samples.length - 1][0] > 0.25 || xs.includes(x)) samples.push([x, curve(x)]);
    const runs = leadRuns(samples, zero);
    log(`graph: chart ${geometry.chartW}x${GRAPH_H}, zero ${zero}, half ${half}, scale ${scale}, ${xs.length - 1} points, ${runs.length} run(s)`);

    board.graphDraws = [];
    // The area: the team colour pre-mixed with the plot's dark paper, opaque (live: translucent strokes stacked into stripes
    // where neighbours overlap).
    for (const run of runs) {
      const outer = [];
      const inner = [];
      run.pts.forEach(([x, y], i) => {
        const near = y + (zero - y) * 0.45;
        if (i % 2) { outer.push(x, y, x, zero); inner.push(x, y, x, near); } else { outer.push(x, zero, x, y); inner.push(x, near, x, y); }
      });
      stroke(outer, STEP_X + 0.6, 0.4, geometry.fill[run.side][0]);
      stroke(inner, STEP_X + 0.6, 0.4, geometry.fill[run.side][1]);
    }
    // Guides: half and full scale, one hairline per five minutes, each HAIR px: the UI scale at 900p is 0.83, so a 1 px stroke drops out or
    // shows depending on where it lands between pixels (live 2026-10-29: the 5:00 guide, a half-scale guide and most objective drop lines were
    // missing).
    for (const f of [-1, -0.5, 0.5, 1]) {
      stroke([0, zero - f * half, geometry.chartW, zero - f * half], HAIR, 0.5, f === 0.5 || f === -0.5 ? "#FFEFD70A" : "#FFEFD712");
    }
    for (let t = 300; t < duration; t += 300) stroke([graphX(t, duration), 2, graphX(t, duration), GRAPH_H - 2], HAIR, 0.5, "#FFEFD70A");
    const objs = events.map((e) => { const x = graphX(e.t, duration); return { e, x, y: curve(Math.min(x, endX)) }; });
    for (const run of runs) {
      const flat = [];
      for (const [x, y] of run.pts) flat.push(x, y);
      if (geometry.glow) stroke(flat, 9, 7, `#${geometry.glow[run.side]}48`);
      stroke(flat, geometry.pen, 1, `#${geometry.line[run.side]}FF`);
    }

    UI.marks.RemoveAndDeleteChildren();
    const dot = (cls, x, y, size) => {
      const ring = $.CreatePanel("Panel", UI.marks, "", { class: cls, hittest: "false" });
      ring.style.marginLeft = `${(x - size / 2).toFixed(1)}px`;
      ring.style.marginTop = `${(y - size / 2).toFixed(1)}px`;
      $.CreatePanel("Panel", ring, "", { class: "NSGraphDotCore", hittest: "false" });
      return ring;
    };
    for (const o of objs) dot(`NSGraphObj ${o.e.killer === 2 ? "NSObjTeam2" : "NSObjTeam1"}`, o.x, o.y, 10);
    const leads = pts.map((p) => ({ t: p.t, l: p.a - p.b }));
    [1, -1].forEach((sign, side) => {
      const label = UI.peaks[side];
      const best = leads.reduce((b, p) => (sign * p.l > sign * b.l ? p : b), { t: 0, l: 0 });
      const atEnd = best.t === leads[leads.length - 1].t;
      const show = !atEnd && sign * best.l >= Math.max(1500, 0.06 * scale);
      if (ok(label)) label.SetHasClass("NSOn", show);
      if (!show || !ok(label)) return;
      const x = graphX(best.t, duration);
      const y = yOf(best.l);
      dot(`NSGraphPeakDot NSPeakDotTeam${side + 1}`, x, y, 10);
      setText(label, `PEAK +${fmtK(Math.abs(best.l))}   ${clock(best.t)}`);
      let top = side === 0 ? y - 24 : y + 8;
      if (top < 2 || top > GRAPH_H - 18) top = side === 0 ? y + 8 : y - 24;
      label.style.marginLeft = `${Math.max(4, Math.min(geometry.chartW - 144, x - 70)).toFixed(1)}px`;
      label.style.marginTop = `${Math.max(2, Math.min(GRAPH_H - 18, top)).toFixed(1)}px`;
    });
    const last = leads[leads.length - 1];
    const lastY = ys[ys.length - 1];
    const lastSide = last.l < 0 ? 1 : 0;
    dot(`NSGraphEndDot NSPeakDotTeam${lastSide + 1}`, endX, lastY, 10);
    const pillY = Math.max(11, Math.min(GRAPH_H - 11, lastY));
    const tied = fmtK(Math.abs(last.l)) === "0.0K"; // a dead heat (under 50 souls apart, exactly 0 included): no leader, no end pill
    if (!tied && endX + 5 < geometry.plotW) stroke([endX + 5, lastY, geometry.plotW, pillY], HAIR, 0.5, `#${(geometry.glow || geometry.line)[lastSide]}70`);
    if (ok(UI.end)) {
      UI.end.SetHasClass("NSOff", tied);
      setText(UI.end, `+${fmtK(Math.abs(last.l))}`);
      teamClass(UI.end, "NSEnd", lastSide);
      board.endY = pillY; // placeEndTag puts the tag at this height, just past the paper's right edge
    }
    // The souls axis, like the stock Graphs screen's: souls in K at the guides (full and half scale each way, and the even line; user: "in k like 20k"), right
    // aligned in #NSGraphAxis, a column in the board root's layer just left of the paper (placed with the end tag: placeEndTag).
    if (ok(UI.axis)) {
      UI.axis.RemoveAndDeleteChildren();
      for (const f of [1, 0.5, 0, -0.5, -1]) {
        const n = Math.round(Math.abs(f) * scale);
        const v = n === 0 ? "0" : n % 1000 ? `${(n / 1000).toFixed(1)}K` : `${n / 1000}K`;
        const label = $.CreatePanel("Label", UI.axis, "", { class: `NSAxisLabel${f > 0 ? " NSAxisTeam1" : f < 0 ? " NSAxisTeam2" : ""}`, text: v, hittest: "false" });
        label.style.marginTop = `${(zero - f * half - AXIS_LABEL_H / 2).toFixed(1)}px`;
      }
    }
    board.graphScale = scale;
    board.graphYOf = yOf;
    board.leadAt = new Map(pts.map((p) => [p.t, p.a - p.b]));
    board.duration = duration;
    renderGraphCaptions();

    UI.ticks.RemoveAndDeleteChildren();
    for (let t = 0; t <= duration - 60; t += 300) {
      const tick = $.CreatePanel("Label", UI.ticks, "", { class: "NSTick", text: clock(t), hittest: "false" });
      tick.style.marginLeft = `${Math.max(0, Math.min(geometry.chartW - 60, graphX(t, duration) - 30)).toFixed(1)}px`;
    }
    const endTick = $.CreatePanel("Label", UI.ticks, "", { class: "NSTick NSTickEnd", text: clock(duration), hittest: "false" });
    endTick.style.marginLeft = `${Math.min(geometry.chartW - 30, geometry.tickMax)}px`; // centred on the end, kept on the background
    UI.events.RemoveAndDeleteChildren();
    if (ok(UI.stems)) UI.stems.RemoveAndDeleteChildren();
    for (const o of objs) {
      const e = o.e;
      const cls = `NSEvent ${e.tier === "tier1" ? "NSEvTier1" : e.tier === "tier2" ? "NSEvTier2" : "NSEvBase"} ${e.killer === 2 ? "NSEvTeam2" : "NSEvTeam1"}`;
      const icon = $.CreatePanel("Panel", UI.events, "", { class: cls, hittest: "false" });
      const left = Math.max(0, Math.min(geometry.chartW - 26, o.x - (e.tier === "base" ? 13 : 11)));
      icon.AddClass(`NSW${Math.min(7, Math.floor(8 * left / geometry.chartW))}`);
      icon.style.marginLeft = `${left.toFixed(1)}px`;
      if (ok(UI.stems)) {
        const stem = $.CreatePanel("Panel", UI.stems, "", { class: `NSStem NSW${Math.min(7, Math.floor(8 * left / geometry.chartW))}`, hittest: "false" });
        const top = Math.min(STEM_END - 4, o.y + 7);
        stem.style.marginLeft = `${(Math.max(1, Math.min(geometry.chartW - 1, o.x)) - HAIR / 2).toFixed(1)}px`;
        stem.style.marginTop = `${top.toFixed(1)}px`;
        stem.style.height = `${(STEM_END - top).toFixed(1)}px`;
      }
    }
    UI.graph.RemoveClass("NSShow");
    UI.graph.AddClass("NSOn");
    trigger([UI.graph], "NSShow");
    reveal();
  }
  function renderGraphCaptions() {
    if (!board.graphScale) return;
    const name = (i) => String(ok(UI.names[i]) ? UI.names[i].text || "" : "").toUpperCase();
    setText(UI.top, `${name(0)} AHEAD`);
    setText(UI.bottom, `${name(1)} AHEAD`);
  }
  // The final-lead tag hangs past the paper's right edge. Live 2026-12-10 (pak11): a tag past the graph's 1600 px box was laid out but
  // never drawn (a margin left it no width; a transform drew nothing: the fading frame and graph draw only inside their own box), so it
  // lives in #NSGraphOver, a full-screen layer of the board root, and is placed from the graph's window position each time it shows.
  function placeEndTag() {
    if (!ok(UI.end) || !ok(UI.draw)) return false;
    const layer = UI.end.GetParent();
    const d = UI.draw.GetPositionWithinWindow();
    const r = ok(layer) ? layer.GetPositionWithinWindow() : null;
    const w = UI.draw.actuallayoutwidth;
    if (!d || !r || !Number.isFinite(d.x) || !Number.isFinite(r.x) || !(w > 0)) return false;
    const s = layer.actualuiscale_x || 1; // window px per layout px of the layer
    const k = w / (geometry.plotW * s); // the frame's fit against the layer
    css(UI.end, { marginLeft: `${((d.x - r.x) / s + geometry.tagX * k).toFixed(1)}px`,
      marginTop: `${((d.y - r.y) / s + ((board.endY || 11) - 11) * k).toFixed(1)}px`, uiScale: `${(k * 100).toFixed(1)}%` });
    css(UI.axis, { marginLeft: `${((d.x - r.x) / s - (AXIS_W + AXIS_GAP) * k).toFixed(1)}px`, marginTop: `${((d.y - r.y) / s).toFixed(1)}px`,
      uiScale: `${(k * 100).toFixed(1)}%` });
    return true;
  }
  // Shown only while the board is shown (tagOn: frame NSOn on the focused Scoreboard screen, page visible), the reveal is done and
  // the stats view is up: the layer is outside the frame, so the frame's own states no longer hide it. A placement that finds no
  // layout yet (the graph just shown) retries a few times.
  // The tag and the souls axis share the layer and show together, except while the graph is hovered: the hover chip names the lead at
  // the cursor, so the final-lead tag steps aside (user 2026-12-10: "does not overload the information"); the axis stays.
  function overOpacity(on) {
    if (ok(UI.axis)) UI.axis.style.opacity = on ? "1" : "0";
    if (ok(UI.end)) UI.end.style.opacity = on && board.hoverCol < 0 ? "1" : "0";
  }
  function showEndTag(retry) {
    if (!ok(UI.end)) return;
    const want = board.tagOn && !board.revealing && board.view !== "damage" && board.graphScale > 0;
    const placed = want && placeEndTag();
    overOpacity(placed);
    if (want && !placed && (retry || 0) < 4) {
      const token = board.tagToken;
      $.Schedule(0.25, () => { if (!stopped && token === board.tagToken) showEndTag((retry || 0) + 1); });
    }
  }
  function endTagSoon() {
    const token = ++board.tagToken;
    $.Schedule(0.1, () => { if (!stopped && token === board.tagToken) showEndTag(0); });
  }
  function endTagOn(on) {
    if (on === board.tagOn) return;
    board.tagOn = on;
    if (on) endTagSoon();
    else { board.tagToken++; overOpacity(false); }
  }
  // Draw in from the left: canvas strokes are repainted up to a growing x (a panel clip does not reach a UICanvas, live
  // 2026-10-26); dots and labels (#NSGraphDraw, outside the torn mask) are wiped in with a stepped clip.
  function reveal() {
    if (!ok(UI.draw)) return;
    const token = ++board.revealToken;
    const t0 = Date.now();
    const step = () => {
      if (stopped || token !== board.revealToken || !ok(UI.draw)) return;
      const f = Math.min(1, (Date.now() - t0) / REVEAL_MS);
      const e = 1 - Math.pow(1 - f, 3);
      paint(f >= 1 ? Infinity : e * (geometry.plotW + 8));
      // Done: no clip at all. rect( 0%, 100%, 100%, 0% ) is the panel's own box.
      UI.draw.style.clip = f >= 1 ? "none" : `rect( 0%, ${(e * 100).toFixed(2)}%, 100%, 0% )`;
      if (f >= 1) { board.revealing = false; showEndTag(); }
      if (f < 1) $.Schedule(1 / 60, step);
    };
    paint(0);
    UI.draw.style.clip = "rect( 0%, 0%, 100%, 0% )";
    board.revealing = true;
    overOpacity(false);
    $.Schedule(1 / 60, step);
  }

  // The save page (dps/v1): a hidden CitadelHTMLPanel made only when there is something to ask or write: request in the URL hash, reply
  // in the page title. Exchange: hello (a few tries, the third from a blank page; then give up), each queued op in turn (r: read the
  // saved rows; w: write them; it: deadlock-api item times), then about:blank. Replies match by request id. Spec: id (the wrap is `${id}Wrap`, same classes), url, prefix, v, helloTries, helloS, opS(op), ask, stale(op),
  // fill(op, message), answer(op, reply), giveUp(r) (before the reset; may return a function to run after).
  function relay(spec) {
    const r = { panel: null, handlerSet: false, phase: "idle", gen: 0, seq: 0, id: "", tries: 0, queue: [], cur: null };
    const stale = spec.stale || (() => false);
    function panelOf() {
      if (ok(r.panel)) return r.panel;
      const wrap = $.CreatePanel("Panel", ctx, `${spec.id}Wrap`, { class: `${spec.id}Wrap`, hittest: "false" });
      r.panel = $.CreatePanel("CitadelHTMLPanel", wrap, spec.id, { class: spec.id, hittest: "false", acceptsfocus: "false" });
      r.handlerSet = false;
      return r.panel;
    }
    function send(message) {
      const panel = panelOf();
      if (!r.handlerSet) {
        r.handlerSet = true;
        $.RegisterEventHandler("HTMLTitle", panel, onTitle);
      }
      panel.SetURL(`${spec.url}#${encodeURIComponent(JSON.stringify(message))}`);
    }
    function blank() {
      if (ok(r.panel)) r.panel.SetURL("about:blank");
    }
    r.start = () => {
      r.phase = "hello";
      r.tries = 0;
      hello(++r.gen);
    };
    r.op = (op) => {
      r.queue.push(op);
      if (r.phase !== "idle") return;
      if (spec.ask) log(spec.ask);
      r.start();
    };
    function hello(gen) {
      if (stopped || gen !== r.gen || r.phase !== "hello") return;
      if (r.tries >= spec.helloTries) { giveUp(); return; }
      try {
        // The second visit starts from a blank page: a lost first load never answers a changed fragment.
        if (r.tries === 2) blank();
        r.tries++;
        r.id = `h${++r.seq}`;
        send({ i: r.id, o: "hello" });
      } catch (e) {
        giveUp();
        return;
      }
      $.Schedule(spec.helloS, () => hello(gen));
    }
    function next() {
      while (r.queue.length && stale(r.queue[0])) r.queue.shift();
      const op = r.queue.shift();
      if (!op) { done(); return; }
      const gen = ++r.gen;
      r.phase = "op";
      r.cur = op;
      r.id = `${op.o}${++r.seq}`;
      const message = { i: r.id, o: op.o };
      spec.fill(op, message);
      try {
        send(message);
      } catch (e) {
        giveUp();
        return;
      }
      $.Schedule(spec.opS(op), () => { if (!stopped && gen === r.gen && r.phase === "op") giveUp(); });
    }
    function done() {
      r.gen++;
      r.phase = "idle";
      r.id = "";
      r.cur = null;
      try { blank(); } catch (e) { /* the panel is gone */ }
    }
    function giveUp() {
      const after = spec.giveUp(r);
      done();
      if (after) after();
    }
    function onTitle(panelOrTitle, eventTitle) {
      if (stopped) return;
      const title = eventTitle !== undefined ? eventTitle : panelOrTitle;
      if (typeof title !== "string" || title.indexOf(spec.prefix) !== 0) return;
      let reply = null;
      try { reply = JSON.parse(title.slice(spec.prefix.length)); } catch (e) { return; }
      if (!reply || typeof reply !== "object" || reply.i !== r.id) return; // late, duplicate or foreign
      if (reply.o === "ready" && r.phase === "hello") {
        if (typeof reply.h !== "string" || reply.h.split("#")[0] !== spec.url || reply.v !== spec.v || reply.ok !== true) { giveUp(); return; }
        next();
        return;
      }
      const op = r.cur;
      if (r.phase !== "op" || !op || reply.o !== op.o) return;
      spec.answer(op, reply);
      next();
    }
    r.close = () => {
      if (!ok(r.panel)) return;
      const wrap = r.panel.GetParent();
      (ok(wrap) && wrap.id === `${spec.id}Wrap` ? wrap : r.panel).DeleteAsync(0);
      r.panel = null;
    };
    return r;
  }

  // ---------- show / teardown ----------

  // The entrance. Off the Scoreboard screen the board waits hidden: the frame without NSIntro (opacity 0),
  // the columns without NSIn (opacity 0), the stock items transparent. It plays when the screen is focused
  // and is re-armed only after the screen has been away INTRO_RESET_MS, so nothing on screen is ever hidden
  // to replay it (user 2026-10-26: the contents showed, vanished, then revealed).
  function playIntro() {
    board.introShown = true;
    board.introToken++;
    const souls = board.cols.map((col) => col.souls).filter((p) => ok(p) && p.GetChildCount() > 0);
    for (const p of souls) p.RemoveClass("NSShow");
    const graphOn = ok(UI.graph) && UI.graph.BHasClass("NSOn");
    if (graphOn) UI.graph.RemoveClass("NSShow");
    trigger([UI.frame], "NSIntro");
    trigger([UI.credit], "NSIntro");
    trigger(board.cols.map((col) => col.column), "NSIn");
    trigger(souls, "NSShow");
    if (graphOn) { trigger([UI.graph], "NSShow"); reveal(); }
    for (const col of board.cols) itemsShown(col, true);
  }

  function resetIntro() {
    board.introShown = false;
    board.introToken++;
    if (ok(UI.frame)) UI.frame.RemoveClass("NSIntro");
    if (ok(UI.credit)) UI.credit.RemoveClass("NSIntro");
    for (const col of board.cols) {
      if (ok(col.column)) col.column.RemoveClass("NSIn");
      itemsShown(col, false);
    }
  }

  function show(match) {
    UI.frame.AddClass("NSOn");
    if (ok(UI.credit)) UI.credit.AddClass("NSOn");
    board.introShown = false;
    if (UI.screen.BHasClass("Focused")) playIntro();
    for (const kid of UI.screen.Children()) {
      if (kid.id === "MatchID" || kid.BHasClass("MatchMode")) stockHide(kid);
    }
    readMode();
    for (const s of [1.0, 3.0]) $.Schedule(s, readMode);
    log(`board shown: match ${match.id}, ${match.teams[0].rows.length}v${match.teams[1].rows.length}, ${clock(match.duration)}`);
    prefsLoad();
    // Stock shows the commend buttons only with .CanCommendPlayers (the viewer played this match).
    const canCommend = ok(UI.scoreboard) && (UI.scoreboard.BHasClass("CanCommendPlayers") || UI.scoreboard.BAscendantHasClass("CanCommendPlayers"));
    log(`commend: ${canCommend ? "offered" : "not offered (stock: only in a match you played)"}`);
  }

  // C++ reuses the stock rows when another match opens (live: items changed under a stale board), so the board deletes its
  // own columns; the rows' inline styles stay valid.
  function teardown() {
    board.gen++;
    LAYER.token++;
    layerBack();
    board.scanning = 0; // a scan of the old match never reports back, so it must not hold the retry
    if (board.hovered) unhover();
    itemsLeft(false);
    if (ok(UI.frame)) { UI.frame.RemoveClass("NSOn"); UI.frame.RemoveClass("NSIntro"); }
    creditSet(false, false);
    footOff();
    if (ok(foot.strip)) foot.strip.DeleteAsync(0);
    foot.strip = null;
    for (const col of board.cols) {
      if (ok(col.column)) col.column.DeleteAsync(0);
      css(col.items, { transitionDuration: "0s", opacity: "1", visibility: "visible" });
      slotsClear(col);
    }
    board.introShown = false;
    board.introToken++;
    board.cols = [];
    stockRestore();
    if (ok(UI.graph)) { UI.graph.RemoveClass("NSOn"); UI.graph.RemoveClass("NSShow"); }
    css(UI.graph, { marginTop: `${GRAPH_GAP_PX}px` });
    board.graphScale = 0;
    board.graphArgs = null;
    board.fitScale = 1;
    fitWrite(1);
    board.revealToken++;
    board.revealing = false;
    endTagOn(false);
    board.graphDraws = [];
    if (ok(UI.canvas)) UI.canvas.ClearJS("#00000000");
    if (ok(UI.marks)) UI.marks.RemoveAndDeleteChildren();
    timelineClear();
    board.walkers = null;
    board.flex = false;
    buyNote("");
  }

  function build(match) {
    teardown();
    renderHeader(match);
    layoutScoreboard();
    fitBoard();
    const anyWin = match.teams[0].win || match.teams[1].win;
    match.teams.forEach((t, i) => {
      t.rows.forEach((player, index) => decorateRow(player, i, index, anyWin && !t.win));
      hide(t.totals.row);
    });
    for (const col of board.cols) col.teamKills = match.teams[col.teamIndex].totals.value.kills;
    wireRows();
    paintCells(-1);
    const souls = match.teams.flatMap((t) => t.rows.map((player) => player.value.souls));
    const sameTotal = souls.length > 1 && souls.every((v) => v === souls[0]);
    dropRow("NSNoTotal", sameTotal);
    board.sameTotal = sameTotal;
    setView(board.view);
    fitGraph();
    progress(SCAN_FROM, "BUILDING BOARD", "");
    renderSouls(new Map());
    show(match);
    logData("rows", match.teams.map((t) => ({
      win: t.win,
      totals: t.totals.value,
      rows: t.rows.map((player) => ({ hero: player.hero, account: player.account, mvp: player.mvp, ...player.value }))
    })));
    scan(match);
  }


  // ---------- scan: stock graph tooltip and Lane Stats ----------

  function tooltip() {
    if (ok(UI.tip)) return UI.tip;
    const tip = windowRoot().FindChildTraverse(TIP_ID);
    UI.tip = ok(tip) ? tip : null;
    return UI.tip;
  }

  function tipTokens() {
    const tip = tooltip();
    if (!tip || !tip.visible) return [];
    const out = [];
    const walk = (p) => {
      if (!ok(p) || !p.visible) return;
      if (p.paneltype === "Label") {
        const t = String(p.text || "").replace(/\s+/g, " ").trim();
        if (t) out.push(t);
      }
      for (const kid of p.Children()) walk(kid);
    };
    walk(tip);
    return out;
  }

  // "27:51 | Troopers | 15,441 | (64%) | ... | 23,944" -> { time, rows: [{name, value, pct}], total }
  // allowEmpty: a column with nothing yet ("0:35 | 0": no damage at all) reads as no rows.
  function readTip(allowEmpty = false) {
    const tokens = tipTokens();
    if (!tokens.length) return null;
    const time = secs(tokens[0]);
    if (time < 0) return null;
    const rest = tokens.slice(1);
    let total = null;
    if (rest.length % 3 === 1) total = num(rest.pop());
    if (rest.length % 3 !== 0 || (rest.length === 0 && !allowEmpty)) return null;
    const rows = [];
    for (let i = 0; i < rest.length; i += 3) rows.push({ name: rest[i], value: num(rest[i + 1]), pct: num(rest[i + 2]) });
    return { time, rows, total, sig: tokens.join("|") };
  }

  // Player-mode general graphs (Souls Collected, Kills, Deaths, Healing) put every player in one tooltip, largest first, a player at 0
  // left out, nobody named: rows are the stock PlayerRow snippet (citadel_tooltip_graph_playernetworth.xml: .Row, #HeroImage,
  // .ValueLabel). #HeroImage has no heroid (live 2026-11-23, client 6864, match 121685912,
  // detailed_postgame/live/20261123-tooltip-rows-probe-6864.log), so the hero comes from #ColorBar's inline background-color = the
  // player's colour, as on #PlayerColor (colorHero). -> { time, rows: [{hero, value, color}], sig }; hero 0 when neither tells. Kills at
  // 6:32 listed 7 of 12 players.
  function readTipHeroes(colorHero) {
    const tip = tooltip();
    if (!tip || !tip.visible) return null;
    let time = -1;
    const rows = [];
    const kidText = (p, cls) => {
      for (const kid of p.Children()) if (kid.BHasClass(cls)) return labelText(kid);
      return "";
    };
    const walk = (p) => {
      if (!ok(p) || !p.visible) return;
      if (p.BHasClass("Row")) {
        if (p.BHasClass("MatchTime")) time = secs(labelText(p));
        else if (!p.BHasClass("LabelRow")) {
          const image = p.FindChildTraverse("HeroImage");
          let hero = 0;
          try { hero = Number(image && image.heroid) || 0; } catch (e) { hero = 0; }
          const bar = p.FindChildTraverse("ColorBar");
          const color = ok(bar) ? String(bar.style.backgroundColor || "").toUpperCase() : "";
          if (!hero && colorHero) hero = colorHero.get(color) || 0;
          rows.push({ hero, value: num(kidText(p, "ValueLabel")), color });
        }
        return;
      }
      for (const kid of p.Children()) walk(kid);
    };
    walk(tip);
    if (time < 0) time = secs(tipTokens()[0] || "");
    if (time < 0) return null;
    return { time, rows, sig: `${time}|${rows.map((entry) => `${entry.hero}:${entry.value}`).join("|")}` };
  }

  // A tooltip whose rows name no one (Damage from Players: one row per enemy hero) -> { time, rows: [], total, sig }; the
  // last label is the total, a column with nothing yet ("0:35") reads 0.
  function readTipTotal() {
    const tokens = tipTokens();
    if (!tokens.length) return null;
    const time = secs(tokens[0]);
    if (time < 0) return null;
    return { time, rows: [], total: tokens.length > 1 ? num(tokens[tokens.length - 1]) : 0, sig: tokens.join("|") };
  }

  function columns() {
    const canvas = UI.graphs.FindChildTraverse("Graph");
    return ok(canvas) ? canvas.Children() : [];
  }

  // The stock tooltip (tooltip_base: .TooltipContainer opacity 0, .TooltipVisible opacity 1, 0.175 s fade) is toggled by the
  // TooltipVisible class: the native column mouseover sets it, the mouseout clears it (client.dll 6821 0x181a9faf0, 0x18232c8c0;
  // .scratch/m1_research/notes.md). The board never writes the tooltip's opacity: an inline one beats the class rule. Each scan hover
  // drops TooltipVisible in the same turn (rows stay readable, no fade); the last hover is closed by the stock onmouseout.
  const TIP_SHOWN = "TooltipVisible";
  function hideTip() {
    const tip = tooltip();
    if (tip && tip.BHasClass(TIP_SHOWN)) tip.RemoveClass(TIP_SHOWN);
  }
  function unhover() {
    const col = board.hovered;
    board.hovered = null;
    try { if (ok(col)) $.DispatchEvent("DispatchPanelEvent", col, "onmouseout"); } catch (e) { /* hidden below */ }
    hideTip();
  }

  function hover(index) {
    const cols = columns();
    const col = cols[index < 0 ? cols.length + index : index];
    if (!ok(col)) return;
    $.DispatchEvent("DispatchPanelEvent", col, "onmouseover");
    board.hovered = col;
    hideTip();
  }

  const graphType = (n) => {
    const dd = UI.graphs.FindChildTraverse("TypeDropDown");
    if (ok(dd)) dd.SetSelected(`type_${n}`);
  };
  const asTeam = (on) => $.DispatchEvent("CitadelGraphShowAsTeam", UI.graphs, on ? 1 : 0);
  const pick = (n) => $.DispatchEvent("CitadelMatchDetailsGraphClickPlayer", UI.graphs, n);

  // Runs jobs in order. Each job acts, then checks at once; an unsatisfied check is retried each frame and the act repeated
  // every other frame. At most `budget` acts a frame (the stat timeline's ~1,100 hovers would otherwise land in one frame).
  function runJobs(gen, jobs, done, onStep, budget = Infinity) {
    const stats = { frames: 0, retries: 0, failed: 0, t0: Date.now() };
    let i = 0;
    const next = () => {
      let acts = 0;
      while (!stopped && gen === board.gen && i < jobs.length) {
        const job = jobs[i];
        if (onStep) onStep(i, jobs.length);
        if (job.skip && job.skip()) { i++; continue; }
        if (acts++ >= budget) {
          $.Schedule(0, () => { if (!stopped && gen === board.gen) { stats.frames++; next(); } });
          return;
        }
        try { job.act(); } catch (e) { logOnce(`act:${e}`, `scan act failed: ${e}`); }
        if (!attempt(job, 0)) return;
      }
      if (!stopped && gen === board.gen) done(stats);
    };
    const attempt = (job, tries) => {
      let result = null;
      try { result = job.check(tries); } catch (e) { result = null; }
      if (result !== null) { job.take(result); i++; return true; }
      if (tries >= (job.max || FRAME_TRIES)) { stats.failed++; if (job.fail) job.fail(); i++; return true; }
      stats.retries++;
      $.Schedule(0, () => {
        if (stopped || gen !== board.gen) return;
        stats.frames++;
        if (tries % 2 === 1) { try { job.act(); } catch (e) { /* logged on first act */ } }
        if (attempt(job, tries + 1)) next();
      });
      return false;
    };
    next();
  }

  function heroOfButton(n) {
    const btn = UI.graphs.FindChildTraverse(`PlayerButton${n}`);
    let found = 0;
    const walk = (p, depth) => {
      if (found || !ok(p) || depth > 5) return;
      let h = 0;
      try { h = Number(p.heroid) || 0; } catch (e) { h = 0; }
      if (h > 0) { found = h; return; }
      for (const kid of p.Children()) walk(kid, depth + 1);
    };
    walk(btn, 0);
    return found;
  }

  // The stock Graphs page is viewer-relative: left is the viewer's side (seen 2026-11-13, client 6861: #TeamCtnLeft /
  // #LeftPlayers held team 2 while the board's columns keep team 1 left). Heroes under a panel: every panel exposing a numeric
  // heroid, same walk as heroOfButton.
  function heroesUnder(root) {
    const found = [];
    const walk = (p, depth) => {
      if (!ok(p) || depth > 6) return;
      let h = 0;
      try { h = Number(p.heroid) || 0; } catch (e) { h = 0; }
      if (h > 0) { found.push(h); return; }
      for (const kid of p.Children()) walk(kid, depth + 1);
    };
    walk(root, 0);
    return found;
  }

  function teamOfHeroes(match, heroes) {
    let team = -1;
    for (const h of heroes) {
      const of = [0, 1].filter((i) => match.teams[i].rows.some((player) => player.hero === h));
      if (of.length !== 1 || (team >= 0 && team !== of[0])) return -1;
      team = of[0];
    }
    return team;
  }

  // Which team is on the left of the Graphs page for the lane shown (picked button n): (a) the lane's #LeftPlayers /
  // #RightPlayers hero images, (b) else the picked button under #TeamCtnLeft / #TeamCtnRight and its hero's team, (c) else -1:
  // never a guess.
  function graphLeftTeam(match, n, buttonHero) {
    const lh = heroesUnder(UI.graphs.FindChildTraverse("LeftPlayers"));
    const rh = heroesUnder(UI.graphs.FindChildTraverse("RightPlayers"));
    const lt = teamOfHeroes(match, lh);
    const rt = teamOfHeroes(match, rh);
    if (lt >= 0 && (rt < 0 ? !rh.length : rt !== lt)) return { team: lt, how: "lane heroes", heroes: lh };
    if (lt < 0 && rt >= 0 && !lh.length) return { team: 1 - rt, how: "lane heroes", heroes: match.teams[1 - rt].rows.map((player) => player.hero) };
    let side = "";
    for (let p = UI.graphs.FindChildTraverse(`PlayerButton${n}`), d = 0; ok(p) && !side && d < 8; p = p.GetParent(), d++) {
      if (p.id === "TeamCtnLeft") side = "left";
      else if (p.id === "TeamCtnRight") side = "right";
    }
    const bt = teamOfHeroes(match, buttonHero[n] ? [buttonHero[n]] : []);
    if (side && bt >= 0) {
      const team = side === "left" ? bt : 1 - bt;
      return { team, how: "picked button", heroes: match.teams[team].rows.map((player) => player.hero) };
    }
    return {
      team: -1,
      how: `none (lane heroes ${lh.join(",") || "-"}|${rh.join(",") || "-"}, button ${n} hero ${buttonHero[n] || 0} ${side || "in no team container"})`,
      heroes: lh
    };
  }

  function laneSig() {
    const parts = [];
    for (const [id] of LANE_TIERS.concat([["LaneStatKills"], ["LaneStatNetWorth"]])) {
      const panel = UI.graphs.FindChildTraverse(id);
      if (!ok(panel)) return null;
      const labels = [];
      const walk = (p) => { if (!ok(p)) return; if (p.paneltype === "Label") labels.push(String(p.text || "").trim()); for (const k of p.Children()) walk(k); };
      walk(panel);
      parts.push(labels);
    }
    return parts;
  }

  // A repeated game in the same private lobby reuses the page and rows, and the stock Graphs data can arrive after them, so a scan
  // may find no graph or the last match's. The lead check names tooltip rows only against this match's totals, so such a scan reads no
  // lead; the 1 s safety check (step) reruns it, up to SCAN_RETRIES times (no timers of its own). Lane Stats has no such check: without
  // a lead read, its times are not trusted.
  const SCAN_RETRIES = 8;
  function retryScan(match, gen, attempt, why) {
    if (attempt >= SCAN_RETRIES) return false;
    log(`scan: ${why}; again on the next check (${attempt + 1}/${SCAN_RETRIES})`);
    board.rescan = { m: match, gen, attempt: attempt + 1, at: Date.now() + 1000 }; // bursts check every 0.1 s: wait 1 s
    return true;
  }

  function scan(match, attempt = 0) {
    const gen = board.gen;
    const canvas = UI.graphs ? UI.graphs.FindChildTraverse("Graph") : null;
    const count = ok(canvas) ? canvas.GetChildCount() : 0;
    if (!count) {
      if (!retryScan(match, gen, attempt, "no graph columns")) {
        log("scan: no graph columns");
        progressDone();
        paintCells(board.hoverCol);
        renderDamage();
        scanItemNames(gen);
      }
      return;
    }
    board.scanning = gen;
    const totals = [match.teams[0].totals.value.souls, match.teams[1].totals.value.souls];
    const series = [];
    const souls = new Map();
    const events = [];
    const lanes = [];
    let teamNames = null; // tooltip row name -> team index, from the last column's exact totals
    let rowsNamed = false; // false: tied totals and no stock team name told the tooltip rows apart
    let prevSig = "";
    let lastPoint = null;
    const times = new Array(count).fill(-1);
    const jobs = [];
    const setup = (fn) => ({ act: fn, check: () => true, take: () => {} });

    // 1. Soul lead: Souls Collected, team mode, last column first (equal to the totals rows, which names the two tooltip rows).
    const teamJob = (index) => ({
      act: () => hover(index),
      check: () => {
        const tip = readTip();
        if (!tip || tip.rows.length !== 2 || tip.sig === prevSig) return null;
        if (!teamNames) {
          // The last column equals the totals rows give or take a few souls (live, demo 121685912: 171,451 against 171,452), so the
          // closer pairing names the two tooltip rows.
          const [r0, r1] = tip.rows;
          const keep = Math.abs(r0.value - totals[0]) + Math.abs(r1.value - totals[1]);
          const swap = Math.abs(r0.value - totals[1]) + Math.abs(r1.value - totals[0]);
          const tolerance = Math.max(50, 0.005 * (totals[0] + totals[1]));
          if (r0.name === r1.name || Math.min(keep, swap) > tolerance) return null;
          if (keep !== swap) {
            teamNames = keep < swap ? new Map([[r0.name, 0], [r1.name, 1]]) : new Map([[r0.name, 1], [r1.name, 0]]);
            rowsNamed = true;
          } else {
            // Tied totals cannot name the rows (Street Brawl, match 136872372: all 8 players end on 22,400; the scan read no lead and retried 8
            // times). The graph is still this match's. The stock team names can name them; else the order stays unknown and the lead is drawn
            // only when it is 0 at every column.
            const stock = [0, 1].map((i) => String($.Localize(`#Citadel_Team${i + 1}_Name`)).toUpperCase());
            const i0 = stock.indexOf(String(r0.name).toUpperCase());
            const i1 = stock.indexOf(String(r1.name).toUpperCase());
            rowsNamed = i0 >= 0 && i1 >= 0 && i0 !== i1;
            teamNames = rowsNamed ? new Map([[r0.name, i0], [r1.name, i1]]) : new Map([[r0.name, 0], [r1.name, 1]]);
          }
        }
        if (!teamNames.has(tip.rows[0].name) || !teamNames.has(tip.rows[1].name)) return null;
        return tip;
      },
      take: (tip) => {
        prevSig = tip.sig;
        const v = [0, 0];
        for (const entry of tip.rows) v[teamNames.get(entry.name)] = entry.value;
        const point = { t: tip.time, a: v[0], b: v[1] };
        times[index < 0 ? count - 1 : index] = tip.time;
        if (index < 0) lastPoint = point;
        else series.push(point);
      },
      fail: () => logOnce(`team:${index}`, `scan: team column ${index} unread (${tipTokens().join("|").slice(0, 120)})`)
    });
    jobs.push(setup(() => { graphType(0); asTeam(true); }));
    jobs.push(teamJob(-1));
    for (let colIndex = 0; colIndex < count - 1; colIndex++) jobs.push(teamJob(colIndex));
    jobs.push(setup(() => { if (lastPoint) series.push(lastPoint); }));

    // 2. Which player each graph button is: its hero image, else its Souls Collected at the end (equals one row's net worth).
    const lastTime = () => (lastPoint ? lastPoint.t : match.duration);
    const buttonHero = Array.from({ length: 13 }, (_, n) => (n ? heroOfButton(n) : 0));
    const rows = match.teams[0].rows.concat(match.teams[1].rows);
    const buttons = Math.min(12, rows.length);
    const playerTip = (tries, wantTeamRows) => {
      const tip = readTip();
      if (!tip || tip.time !== lastTime()) return null;
      if (teamNames && tip.rows.some((entry) => teamNames.has(entry.name)) !== wantTeamRows) return null;
      if (tip.sig === prevSig && tries < 4) return null;
      return tip;
    };
    if (buttonHero.slice(1, buttons + 1).some((h) => !h)) {
      jobs.push(setup(() => { graphType(0); asTeam(false); }));
      for (let n = 1; n <= buttons; n++) {
        jobs.push({
          skip: () => buttonHero[n] > 0,
          act: () => { pick(n); hover(-1); },
          check: (tries) => {
            const tip = playerTip(tries, false);
            return tip && tip.rows.length === 1 ? tip : null;
          },
          take: (tip) => {
            prevSig = tip.sig;
            const match = rows.filter((player) => player.value.souls === tip.rows[0].value);
            if (match.length === 1) buttonHero[n] = match[0].hero;
          },
          fail: () => logOnce(`map:${n}`, `scan: button ${n} unmapped (${tipTokens().join("|").slice(0, 120)})`)
        });
      }
    }

    jobs.push(setup(() => { graphType(graphTypeId(TL_SOURCES)); asTeam(false); }));
    for (let n = 1; n <= buttons; n++) {
      jobs.push({
        skip: () => !buttonHero[n],
        act: () => { pick(n); hover(-1); },
        check: (tries) => playerTip(tries, false),
        take: (tip) => { prevSig = tip.sig; souls.set(buttonHero[n], tip); },
        fail: () => logOnce(`souls:${n}`, `scan: souls for button ${n} (hero ${buttonHero[n]}) unread`)
      });
    }

    // 4. Lane Stats: one lane per pick until three; the panel is read a frame after the pick so a stale lane is never taken for a new one.
    let prevLane = "";
    jobs.push(setup(() => graphType(12)));
    for (let n = 1; n <= buttons; n++) {
      jobs.push({
        skip: () => lanes.length >= 3,
        act: () => pick(n),
        check: (tries) => {
          if (tries === 0) return null;
          const sig = laneSig();
          if (!sig) return null;
          const flat = JSON.stringify(sig);
          if (flat === prevLane && tries < 3) return null;
          return { sig, flat };
        },
        take: ({ sig, flat }) => {
          prevLane = flat;
          if (!lanes.some((l) => l.flat === flat)) lanes.push({ flat, sig, button: n, side: graphLeftTeam(match, n, buttonHero) });
        }
      });
    }

    jobs.push(setup(() => { graphType(0); asTeam(true); }));

    log(`scan: ${jobs.length} steps, ${count} columns, button heroes ${buttonHero.slice(1).join(",")}`);
    runJobs(gen, jobs, (stats) => {
      board.scanning = 0;
      unhover();
      // No last column matched this match's totals: the graph is missing or still the last match's.
      if (!lastPoint && retryScan(match, gen, attempt, "the graph is not this match's yet")) return;
      // Nothing read from such a graph is trusted: no objectives and no souls by source.
      if (!lastPoint) {
        lanes.length = 0;
        souls.clear();
      }
      if (lastPoint && !rowsNamed && series.some((p) => p.a !== p.b)) {
        log(`scan: tied totals and tooltip rows ${Array.from(teamNames.keys()).join("|")} not the stock team names: the lead is not drawn`);
        series.length = 0;
      }
      for (const lane of lanes) {
        const side = lane.side;
        if (side.team < 0) {
          log(`scan: lane ${lane.button}: left team unknown, objectives dropped: ${side.how}`);
          continue;
        }
        log(`scan: lane ${lane.button}: left team ${side.team + 1} by ${side.how}, left heroes ${side.heroes.join(",")}`);
        LANE_TIERS.forEach(([, tier], i) => {
          const labels = lane.sig[i];
          // [left team's structure, tier name, right team's structure]: a time on the left is the LEFT team's structure falling, so the
          // right team took it. The left team is read per lane (graphLeftTeam): the page is viewer-relative (seen 2026-11-13, client 6861).
          const owner = side.team + 1;
          const killer = 3 - owner;
          const left = secs(labels[0]);
          const right = secs(labels[labels.length - 1]);
          for (const [t, own, kill] of [[left, owner, killer], [right, killer, owner]]) if (t >= 0) events.push({ t, tier, owner: own, killer: kill });
        });
      }
      events.sort((a, b) => a.t - b.t);
      log(`scan done in ${Date.now() - stats.t0} ms, ${stats.frames} frames, ${stats.retries} retries, ${stats.failed} failed: ` +
        `${series.length} lead points, ${souls.size} souls, ${lanes.length} lanes, ${events.length} objectives`);
      logData("series", series);
      logData("souls", Array.from(souls, ([hero, tip]) => ({ hero, total: tip.total, rows: tip.rows })));
      logData("events", events);
      // Walkers (lane tier 2) each team killed, for the extra slots (checkFlex); only from this match's graph.
      board.walkers = lastPoint && lanes.length
        ? [1, 2].map((team) => events
          .filter((e) => e.tier === "tier2" && e.killer === team)
          .map((e) => e.t)
          .sort((a, b) => a - b))
        : null;
      renderSouls(souls, true);
      renderGraph(series, events, match.duration);
      progressDone();
      if (lastPoint && board.graphScale) scanTimeline(match, gen, times, buttonHero, souls);
      if (!board.scanning && !board.rescan) {
        paintCells(board.hoverCol);
        renderDamage();
        scanItemNames(gen);
      }
    }, (i, total) => progress(SCAN_FROM + (1 - SCAN_FROM) * (i / total), "READING GRAPHS", `${i + 1} / ${total}`));
  }

  // ---------- stat timeline: the board's numbers at a graph column ----------
  // The stock graphs have 40 even columns (121685912, 23:47: one per ~36 s); the hover snaps to them. Sources (live 2026-11-23, client 6864,
  // detailed_postgame/live/20261123-graph-probe-6864.log):
  //   Souls Collected, Kills, Deaths, Healing, player mode: one tooltip for all players, named by colour (readTipHeroes);
  //   Damage Breakdown, per picked player: "Enemy Players" = player damage, "Objectives" = objective damage (both equal the scoreboard at
  //   the last column); Souls by Source, per picked player.
  // Healing by Type is unused: its total differed from the player's healing (hero 84: 5,349 against 865; verify-timeline-live.js,
  // 2026-11-23). Assists have no stock graph. The Healing graph lacks the scoreboard's barrier (hero 87: 22,671 + 1,214 = 23,885), so
  // hovered healing is the graph's at every column.
  const TL_KEYS = ["souls", "kills", "deaths", "pdmg", "odmg", "heal"];
  // [key, graph type label token, English label, the type id seen live (6864)]
  const TL_GENERAL = [
    ["souls", "#Citadel_GraphType_NetWorth", "Souls Collected", 0],
    ["kills", "#Citadel_GraphType_Kills", "Kills", 1],
    ["deaths", "#Citadel_GraphType_Deaths", "Deaths", 2],
    ["heal", "#Citadel_GraphType_Healing", "Healing", 6]
  ];
  const TL_SOURCES = ["#Citadel_GraphType_SoulsBySource", "Souls by Source", 4];
  const TL_DAMAGE = ["#Citadel_GraphType_DamageBreakdown", "Damage Breakdown", 5];
  const TL_DTYPE = ["#Citadel_GraphType_DamageType", "Damage Dealt by Type", 7];
  const TL_TAKEN = ["#Citadel_GraphType_DamageTaken", "Damage from Players", 11];
  const TL_BUDGET = 24; // timeline hovers a frame (~2,100 in all for 12 players and 40 columns)
  const RESTORE_S = 0.05; // the mouse left a strip: the final numbers come back unless it entered another
  const loc = (token, english) => {
    const s = String($.Localize(token) || "");
    return s && !s.startsWith("#") ? s : english;
  };
  // 22095 written like the scoreboard's own text for that cell ("22,095").
  const fmtLike = (text, v) => {
    const sep = /\d([^\d])\d{3}(?!\d)/.exec(String(text || ""));
    return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, sep ? sep[1] : ",");
  };

  // A graph type's id by its dropdown label (the ids are the engine's and may move), else the id seen live.
  function graphTypeId([token, english, fallback]) {
    const want = loc(token, english).toUpperCase();
    try {
      const dd = UI.graphs.FindChildTraverse("TypeDropDown");
      const menu = ok(dd) && typeof dd.AccessDropDownMenu === "function" ? dd.AccessDropDownMenu() : null;
      if (ok(menu)) {
        for (const o of menu.Children()) {
          const id = /^type_(\d+)$/.exec(String(o.id || ""));
          if (id && labelText(o).toUpperCase() === want) return Number(id[1]);
        }
      }
    } catch (e) { /* no menu: the live id */ }
    return fallback;
  }

  // Players sharing a colour ("twins"; live 6864, match 121685912: heroes 86 and 87, 18 and 84) leave the general graphs' rows unnamed; their
  // values are put back from the last column (the scoreboard) towards the first (running totals: none may exceed the next column's), the
  // order chosen by the guide. Deaths have no per-player graph: twins on one total may swap (logged).
  // values: [n] -> sorted group values at column n (null: unread); end: final values per hero; guide(h, c): per-player growth
  // measure or null; slack: allowed rise above the next column. -> { at: hero -> [n], guessed }.
  function untwin(group, values, end, guide, slack = 0) {
    const n = values.length;
    const at = new Map(group.map((h) => [h, new Array(n).fill(null)]));
    for (const h of group) at.get(h)[n - 1] = end.get(h);
    let guessed = 0;
    const perms = (list) => (list.length <= 1 ? [list] : list.flatMap((x, i) => perms(list.slice(0, i).concat(list.slice(i + 1))).map((p) => [x].concat(p))));
    for (let colIndex = n - 2; colIndex >= 0; colIndex--) {
      const vals = values[colIndex];
      if (!vals || group.some((h) => at.get(h)[colIndex + 1] === null)) continue;
      const next = (h) => at.get(h)[colIndex + 1];
      const orders = (group.length <= 4 ? perms(vals) : [vals]).filter((p) => group.every((h, i) => p[i] <= next(h) + slack));
      if (!orders.length) continue;
      const steps = group.map((h) => { const g0 = guide(h, colIndex); const g1 = guide(h, colIndex + 1); return g0 !== null && g1 !== null ? g1 - g0 : null; });
      const guideSum = steps.every((x) => x !== null) ? steps.reduce((s, x) => s + x, 0) : 0;
      const scale = guideSum > 0 ? (group.reduce((s, h) => s + next(h), 0) - vals.reduce((s, x) => s + x, 0)) / guideSum : 0;
      const cost = (p) => group.reduce((s, h, i) => {
        const want = scale ? steps[i] * scale : 0;
        let swaps = 0;
        group.forEach((h2, k) => { if (k > i && (p[i] - p[k]) * (next(h) - next(h2)) < 0) swaps++; });
        return s + Math.pow(next(h) - p[i] - want, 2) + 1e-6 * swaps;
      }, 0);
      const costs = orders.map(cost);
      const best = costs.indexOf(Math.min(...costs));
      if (new Set(orders.map((p) => p.join(","))).size > 1) guessed++;
      group.forEach((h, i) => { at.get(h)[colIndex] = orders[best][i]; });
    }
    return { at, guessed };
  }

  // Reads every column of the general graphs (all players at once) and the per-player graphs (one pick per player) after the main scan.
  // Each graph is first checked at its last column against what it must show, so a switch landing a frame late is never read as the new
  // graph; a graph that never matches is left out.
  function scanTimeline(match, gen, times, buttonHero, finalSouls) {
    const n = times.length;
    const rows = match.teams[0].rows.concat(match.teams[1].rows);
    const heroes = rows.map((player) => player.hero);
    if (n < 2 || times.some((t) => t < 0) || new Set(heroes).size !== heroes.length) {
      log(`timeline: not read (${n} columns, ${times.filter((t) => t < 0).length} without a time, ${heroes.length} players, ${new Set(heroes).size} heroes)`);
      return;
    }
    const final = new Map(rows.map((player) => [player.hero, player.value]));
    // Player colour -> heroes, from the graph buttons (#PlayerColor's inline colour, the button's hero badge).
    const byColor = new Map();
    const noColor = [];
    for (let b = 1; b <= 12; b++) {
      const button = UI.graphs.FindChildTraverse(`PlayerButton${b}`);
      if (!ok(button)) continue;
      const swatch = button.FindChildTraverse("PlayerColor");
      const color = ok(swatch) ? String(swatch.style.backgroundColor || "").toUpperCase() : "";
      if (color && final.has(buttonHero[b])) byColor.set(color, (byColor.get(color) || []).concat([buttonHero[b]]));
      else noColor.push(b);
    }
    const colorHero = new Map(Array.from(byColor).filter(([, hs]) => hs.length === 1).map(([color, hs]) => [color, hs[0]]));
    const twins = Array.from(byColor).filter(([, hs]) => hs.length > 1); // [colour, heroes]
    const by = new Map(heroes.map((h) => {
      const p = { src: new Array(n).fill(null), dtype: new Array(n).fill(null), taken: new Array(n).fill(null) };
      for (const k of TL_KEYS) p[k] = new Array(n).fill(null);
      return [h, p];
    }));
    const twinVals = new Map(TL_GENERAL.map(([key]) => [key, new Map(twins.map(([color]) => [color, new Array(n).fill(null)]))]));
    const last = n - 1;
    const ready = new Set();
    const failed = [];
    const endSigs = []; // each checked graph's last-column tooltip: a later graph's must differ
    const jobs = [];
    const setup = (fn) => ({ act: fn, check: () => true, take: () => {} });
    const twinOf = new Map(twins); // colour -> its heroes
    const isTwin = new Set(twins.flatMap(([, hs]) => hs));
    const known = (tip) => tip.rows.every((entry) => final.has(entry.hero) || twinOf.has(entry.color));
    const valueOf = (tip, h) => { const entry = tip.rows.find((x) => x.hero === h); return entry ? entry.value : 0; };
    const twinValues = (tip, color) => {
      const vals = tip.rows.filter((entry) => !entry.hero && entry.color === color).map((entry) => entry.value);
      while (vals.length < twinOf.get(color).length) vals.push(0);
      return vals.sort((a, b) => b - a);
    };
    const near = (v, want) => Math.abs(v - want) <= Math.max(50, 0.005 * want);
    const same = { souls: near, kills: (v, w) => v === w, deaths: (v, w) => v === w };
    // The last column against the scoreboard: named players one by one, twins as a set. Healing has no exact match (the
    // scoreboard adds barrier): a tooltip no earlier graph showed, a frame after the switch.
    const atEnd = (key, tip, tries) => (key === "heal" ? tries >= 1 && !endSigs.includes(tip.sig) :
      heroes.every((h) => isTwin.has(h) || same[key](valueOf(tip, h), final.get(h)[key])) &&
      twins.every(([color, hs]) => {
        const want = hs.map((h) => final.get(h)[key]).sort((a, b) => b - a);
        return twinValues(tip, color).every((v, i) => same[key](v, want[i]));
      }));
    const unread = (tag) => {
      failed.push(tag);
      const tip = readTipHeroes(colorHero);
      const tipRows = tip ? ` rows ${tip.rows.map((entry) => `${entry.hero}${entry.color}`).join(",")}` : "";
      logOnce(`tl:${tag}`, `timeline: ${tag} unread (${tipTokens().join("|").slice(0, 160)}${tipRows})`);
    };

    for (const [key, ...type] of TL_GENERAL) {
      const id = graphTypeId(type);
      jobs.push(setup(() => { graphType(id); asTeam(false); }));
      jobs.push({
        act: () => hover(-1),
        check: (tries) => {
          const tip = readTipHeroes(colorHero);
          return tip && tip.time === times[last] && known(tip) && atEnd(key, tip, tries) ? tip : null;
        },
        take: (tip) => {
          endSigs.push(tip.sig);
          ready.add(key);
          for (const [color] of twins) twinVals.get(key).get(color)[last] = twinValues(tip, color);
          // Healing keeps the graph's own last column (no barrier, like every other column of it); twins' in untwin.
          if (key === "heal") for (const h of heroes) if (!isTwin.has(h)) by.get(h).heal[last] = valueOf(tip, h);
        },
        fail: () => unread(key)
      });
      for (let colIndex = 0; colIndex < last; colIndex++) {
        jobs.push({
          skip: () => !ready.has(key),
          act: () => hover(colIndex),
          check: () => {
            const tip = readTipHeroes(colorHero);
            return tip && tip.time === times[colIndex] && known(tip) ? tip : null;
          },
          take: (tip) => {
            for (const h of heroes) if (!isTwin.has(h)) by.get(h)[key][colIndex] = valueOf(tip, h);
            for (const [color] of twins) twinVals.get(key).get(color)[colIndex] = twinValues(tip, color);
          },
          fail: () => unread(`${key}@${colIndex}`)
        });
      }
    }

    // One pick per graph button (buttonHero: the main scan's button -> hero), its last column checked first.
    const buttons = Math.min(12, rows.length);
    // The pick is asserted again with every column and must hold at the end (last column's tooltip as first checked, no total
    // below the one before): live 2026-11-23 the last columns of one pick read another player's (hero 12's damage turned into hero
    // 86's at 20:12). A drifting player is read once more, then left out (final, dimmed).
    // read: the tooltip reader (readTip; Damage from Players rows name no one: readTipTotal).
    const perPlayer = (name, type, check, take, total, clear, read = () => readTip(true)) => {
      const id = graphTypeId(type);
      jobs.push(setup(() => { graphType(id); asTeam(false); }));
      for (let b = 1; b <= buttons; b++) {
        const hero = buttonHero[b];
        if (!final.has(hero)) continue;
        const tag = `${name}:${b}`;
        const round = (attempt) => {
          let endSig = "";
          let prev = -1;
          let drift = "";
          const list = [{
            act: () => { pick(b); hover(-1); },
            check: (tries) => {
              if (tries) hover(-1);
              const tip = read();
              return tip && tip.time === times[last] && check(tip, hero, tries) ? tip : null;
            },
            take: (tip) => { endSig = tip.sig; endSigs.push(tip.sig); ready.add(tag); take(by.get(hero), last, tip); },
            fail: () => unread(tag)
          }];
          for (let colIndex = 0; colIndex < last; colIndex++) {
            list.push({
              skip: () => !ready.has(tag) || !!drift,
              act: () => { pick(b); hover(colIndex); },
              check: () => {
                const tip = read();
                return tip && tip.time === times[colIndex] ? tip : null;
              },
              take: (tip) => {
                const v = total(tip);
                if (v < prev) { drift = `${times[colIndex]} s: ${prev} -> ${v}`; return; }
                prev = v;
                take(by.get(hero), colIndex, tip);
              },
              fail: () => unread(`${tag}@${colIndex}`)
            });
          }
          const confirm = {
            skip: () => !ready.has(tag),
            act: () => { pick(b); hover(-1); },
            check: () => {
              const tip = read();
              return tip && tip.time === times[last] ? tip : null;
            },
            take: (tip) => {
              if (!drift && tip.sig !== endSig) drift = "the last column changed";
              if (!drift) return;
              ready.delete(tag);
              if (attempt < 1) {
                log(`timeline: ${tag} (hero ${hero}) drifted (${drift}); read again`);
                jobs.splice(jobs.indexOf(confirm) + 1, 0, ...round(attempt + 1));
              } else {
                failed.push(`${tag} drifted`);
                logOnce(`tl:${tag}:drift`, `timeline: ${tag} (hero ${hero}) drifted again (${drift}); left out`);
                clear(by.get(hero));
              }
            },
            fail: () => unread(`${tag}@end`)
          };
          list.push(confirm);
          return list;
        };
        jobs.push(...round(0));
      }
    };
    // No exact match at the end: a tooltip no earlier graph or pick showed (an unlanded pick still shows the last player's),
    // or the same one after a few frames (two players with the same numbers).
    const fresh = (tip, tries) => !endSigs.includes(tip.sig) || tries >= 6;
    const sum = (tip) => (tip.total !== null ? tip.total : tip.rows.reduce((s, entry) => s + entry.value, 0));
    perPlayer("src", TL_SOURCES, (tip, hero, tries) => {
      const want = finalSouls.get(hero);
      return want ? tip.sig === want.sig : fresh(tip, tries);
    }, (p, colIndex, tip) => { p.src[colIndex] = tip.rows; }, sum, (p) => p.src.fill(null));
    const PLAYERS = loc("#Citadel_Graph_Damage_Player", "Enemy Players");
    const BOSS = loc("#Citadel_Graph_Damage_Boss", "Objectives");
    const dmg = (tip, label) => { const entry = tip.rows.find((x) => x.name === label); return entry ? entry.value : 0; };
    perPlayer("dmg", TL_DAMAGE, (tip, hero) => dmg(tip, PLAYERS) === final.get(hero).pdmg && dmg(tip, BOSS) === final.get(hero).odmg,
      (p, colIndex, tip) => {
        p.pdmg[colIndex] = dmg(tip, PLAYERS);
        p.odmg[colIndex] = dmg(tip, BOSS);
      },
      sum,
      (p) => {
        p.pdmg.fill(null);
        p.odmg.fill(null);
      });
    // Damage Dealt by Type (DAMAGE TYPES): its total is the player damage, exactly.
    perPlayer("dtype", TL_DTYPE, (tip, hero) => sum(tip) === final.get(hero).pdmg, (p, colIndex, tip) => { p.dtype[colIndex] = tip.rows; }, sum,
      (p) => p.dtype.fill(null));
    // Damage from Players (COMBAT): one nameless row per enemy hero; the total is what the player took from them.
    perPlayer("taken", TL_TAKEN, (tip, hero, tries) => fresh(tip, tries), (p, colIndex, tip) => { p.taken[colIndex] = tip.total; }, (tip) => tip.total,
      (p) => p.taken.fill(null), readTipTotal);

    jobs.push(setup(() => { graphType(0); asTeam(true); }));

    board.scanning = gen;
    log(`timeline: ${jobs.length} steps, ${n} columns, ${heroes.length} players, ${colorHero.size} player colours` +
      `${twins.length ? `, shared by ${twins.map(([, hs]) => hs.join("+")).join(" ")}` : ""}${noColor.length ? `, none on button ${noColor.join(",")}` : ""}`);
    runJobs(gen, jobs, (stats) => {
      board.scanning = 0;
      unhover();
      // The last column is the scoreboard's exact final numbers; healing the graph's when read (the scoreboard adds barrier).
      for (const h of heroes) {
        const p = by.get(h);
        for (const k of TL_KEYS) if (k !== "heal" || !ready.has("heal")) p[k][last] = final.get(h)[k];
        const end = finalSouls.get(h);
        if (end) p.src[last] = end.rows;
      }
      const srcOf = (h, colIndex, name = "") => {
        const src = by.get(h).src[colIndex];
        return src ? src.filter((entry) => !name || entry.name === name).reduce((s, entry) => s + entry.value, 0) : null;
      };
      // Twins: their general values are put back on each player (untwin). Guides: souls follow Souls by Source, kills Enemy Kills
      // souls; deaths and healing have none.
      const guides = { souls: (h, colIndex) => srcOf(h, colIndex), kills: (h, colIndex) => srcOf(h, colIndex, "Enemy Kills") };
      let guessed = 0;
      for (const [key] of TL_GENERAL) {
        if (!ready.has(key)) continue;
        for (const [color, group] of twins) {
          const values = twinVals.get(key).get(color);
          const guide = guides[key] || (() => null);
          // The scoreboard's healing adds barrier: the graph's own last values, larger to the larger scoreboard number.
          let end = new Map(group.map((h) => [h, final.get(h)[key]]));
          if (key === "heal" && values[last]) {
            const rank = group.slice().sort((x, y) => final.get(y).heal - final.get(x).heal);
            end = new Map(rank.map((h, i) => [h, values[last][i]]));
          }
          values[last] = null;
          const out = untwin(group, values, end, guide, key === "souls" ? 50 : 0);
          for (const h of group) out.at.get(h).forEach((v, colIndex) => { if (colIndex < last || key === "heal") by.get(h)[key][colIndex] = v; });
          guessed += out.guessed;
        }
      }
      const full = (k) => heroes.filter((h) => by.get(h)[k].every((v) => v !== null)).length;
      const counts = TL_KEYS.concat(["src", "dtype", "taken"]).map((k) => `${k} ${full(k)}/${heroes.length}`).join(", ");
      const twinNote = twins.length ? `; ${guessed} twin column(s) ordered by growth` : "";
      log(`timeline done in ${Date.now() - stats.t0} ms, ${stats.frames} frames, ${stats.retries} retries, ${failed.length} failed: ` +
        `${counts}${twinNote}`);
      // Per column: [hero, souls, kills, deaths, pdmg, odmg, heal, souls by source total, damage taken] per player (null: not read).
      logData("timeline", times.map((t, colIndex) => ({
        t,
        p: heroes.map((h) => [h, ...TL_KEYS.map((k) => by.get(h)[k][colIndex]), srcOf(h, colIndex), by.get(h).taken[colIndex]])
      })));
      board.timeline = { n, times: times.slice(), by, heroes, healRead: ready.has("heal") };
      timelineStrips();
      paintCells(board.hoverCol);
      renderDamage();
      scanItemNames(gen);
    }, null, TL_BUDGET);
  }

  // One hit strip per graph column over the lead graph, from halfway to the previous column to halfway to the next (the
  // last runs on under the final-lead pill).
  function timelineStrips() {
    const timeline = board.timeline;
    if (!timeline || !ok(UI.strips) || !board.graphScale || !(board.duration > 0)) return;
    UI.strips.RemoveAndDeleteChildren();
    const xs = timeline.times.map((t) => graphX(t, board.duration));
    xs.forEach((x, colIndex) => {
      const left = colIndex ? (xs[colIndex - 1] + x) / 2 : 0;
      const right = colIndex < xs.length - 1 ? (x + xs[colIndex + 1]) / 2 : 1600;
      const strip = $.CreatePanel("Panel", UI.strips, "", { class: "NSGraphStrip", hittest: "true" });
      strip.style.marginLeft = `${left.toFixed(1)}px`;
      strip.style.width = `${Math.max(1, right - left).toFixed(1)}px`;
      strip.SetPanelEvent("onmouseover", () => hoverAt(colIndex));
      strip.SetPanelEvent("onmouseout", () => leaveAt(colIndex));
    });
    log(`timeline: ${xs.length} hover strips`);
  }

  // Each of the seven rows shows one stat of its kind (ROW_FAMILY). Damage taken is from the Damage from Players graph, before mitigation,
  // so above deadlock-api's player_damage_taken (24,369 against 21,095). Player damage splits by Damage Dealt by Type: bullet (headshots
  // included), headshot (Gun Damage - Crit), ability (the rest), melee. Heal prevented, accuracy, last hits and the like are only in the
  // match metadata, which no script reads (live probe: detailed_postgame/live/20261123-row-variables-probe-6864.log).
  // key -> [row label, star colour (pg_board.css NSBest_<key>), over time (false: final only, dimmed on a hover)]
  const KEY_INFO = {
    souls: ["TOTAL SOULS", "souls", true], kills: ["KILLS", "kills", true], deaths: ["DEATHS", "deaths", true],
    assists: ["ASSISTS", "assists", false], pdmg: ["PLAYER DAMAGE", "pdmg", true], odmg: ["OBJECTIVE DAMAGE", "odmg", true],
    heal: ["HEALING", "heal", true],
    kda: ["KDA", "kills", false], kp: ["KILL PARTICIPATION", "assists", false], dpm: ["DAMAGE / MIN", "pdmg", true],
    spm: ["SOULS / MIN", "souls", true], dpl: ["DAMAGE / LIFE", "pdmg", true], tpl: ["TAKEN / LIFE", "odmg", true],
    taken: ["DAMAGE TAKEN", "odmg", true], bullet: ["BULLET DAMAGE", "pdmg", true], crit: ["HEADSHOT DAMAGE", "kills", true],
    melee: ["MELEE DAMAGE", "assists", true], ability: ["ABILITY DAMAGE", "pdmg", true], odpm: ["OBJ. DAMAGE / MIN", "odmg", true],
    healing: ["HEALING ONLY", "heal", false], barrier: ["BARRIERS", "heal", false]
  };
  const BASE_AWARD = Object.fromEntries(STATS.map(([key, , award]) => [key, !!award]));
  const ROW_FAMILY = [
    ["souls", "spm"],
    ["kills", "kda"],
    ["deaths", "taken", "tpl"],
    ["assists", "kp"],
    ["pdmg", "dpm", "dpl", "bullet", "crit", "ability", "melee"],
    ["odmg", "odpm"],
    ["heal", "healing", "barrier"]
  ];
  const perMin = (v, t) => (v === null || v === undefined || !(t > 0) ? null : v / (t / 60));
  const perLife = (v, d) => (v === null || v === undefined || d === null || d === undefined ? null : v / Math.max(1, d));
  // Damage Dealt by Type rows -> { bullet, crit, melee, ability } (melee by its English name: other clients count it as ability).
  function damageTypes(rows) {
    if (!rows) return null;
    const gun = loc("#Citadel_Graph_WeaponDamage", "Gun Damage");
    const crit = loc("#Citadel_Graph_WeaponDamageCrit", "Gun Damage - Crit");
    const out = { bullet: 0, crit: 0, melee: 0, ability: 0 };
    let all = 0;
    for (const entry of rows) {
      all += entry.value;
      if (entry.name === gun) out.bullet += entry.value;
      else if (entry.name === crit) { out.crit += entry.value; out.bullet += entry.value; }
      else if (/melee/i.test(entry.name)) out.melee += entry.value;
    }
    out.ability = all - out.bullet - out.melee;
    return out;
  }
  function statAt(col, key, colIndex) {
    const timeline = board.timeline;
    const p = timeline ? timeline.by.get(col.hero) : null;
    const at = colIndex < 0 && timeline ? timeline.n - 1 : colIndex;
    const v = (k) => {
      if (colIndex < 0) return col.value[k];
      const a = p && p[k] ? p[k][colIndex] : null;
      return a === undefined ? null : a;
    };
    const time = colIndex < 0 ? board.matchDur : timeline.times[colIndex];
    const taken = () => (p && at >= 0 ? p.taken[at] : null);
    switch (key) {
      case "kda": return colIndex < 0 ? (v("kills") + v("assists")) / Math.max(1, v("deaths")) : null;
      case "kp": return colIndex < 0 && col.teamKills > 0 ? (v("kills") + v("assists")) / col.teamKills : null;
      case "dpm": return perMin(v("pdmg"), time);
      case "spm": return perMin(v("souls"), time);
      case "odpm": return perMin(v("odmg"), time);
      case "dpl": return perLife(v("pdmg"), v("deaths"));
      case "taken": return taken();
      case "tpl": return perLife(taken(), v("deaths"));
      case "bullet": case "crit": case "melee": case "ability": {
        const split = p && at >= 0 ? damageTypes(p.dtype[at]) : null;
        return split ? split[key] : null;
      }
      case "healing": return colIndex < 0 ? col.split.healing : null;
      case "barrier": return colIndex < 0 ? col.split.barrier : null;
      default: return v(key);
    }
  }
  // A value the graphs have not given: "..." while a graph read is running or due again, then "-" (it never comes: no lead
  // graph, an unread graph, a team with no kills).
  const graphsPending = () => !!board.scanning || !!(board.rescan && board.rescan.gen === board.gen);
  function fmtStat(col, key, v) {
    if (v === null || v === undefined) return graphsPending() ? "..." : "-";
    if (key === "kda") return v.toFixed(2);
    if (key === "kp") return `${(v * 100).toFixed(1)}%`;
    return fmtLike(col.text.souls, v);
  }
  function paintCells(colIndex) {
    const hovering = colIndex >= 0;
    STATS.forEach((_, slot) => {
      const key = board.rows[slot];
      const label = UI.rowLabels[slot];
      if (ok(label)) label.SetHasClass("NSRowLabelEmpty", !key);
      if (!key) {
        for (const col of board.cols) paintSlot(col, slot, "", "", false, false, "");
        setText(label, "+ ADD STAT");
        if (ok(label)) label.RemoveClass("NSRowLabelNote");
        return;
      }
      const base = Object.prototype.hasOwnProperty.call(BASE_AWARD, key);
      const [name, colour, overTime] = KEY_INFO[key];
      const vals = board.cols.map((col) => statAt(col, key, colIndex));
      const finals = hovering ? board.cols.map((col) => statAt(col, key, -1)) : vals;
      const top = (list) => (list.some((x) => x === null || x === undefined) ? null : Math.max(...list));
      // Stars: base at the end keeps the scoreboard's own; a moment with a missing value keeps the final ones.
      const starsOf = (list) => { const t = top(list); return t !== null && t > 0 ? list.map((x) => x === t) : null; };
      let stars = null;
      if (!base || BASE_AWARD[key]) {
        if (base && (!hovering || top(vals) === null)) stars = board.cols.map((col) => !!col.award[key]);
        else stars = starsOf(top(vals) === null ? finals : vals);
      }
      board.cols.forEach((col, i) => {
        const missing = hovering && (vals[i] === null || vals[i] === undefined);
        const text = base && (!hovering || missing) ? col.text[key] : fmtStat(col, key, missing ? finals[i] : vals[i]);
        paintSlot(col, slot, key, text, missing, !!(stars && stars[i]), colour);
      });
      let caption = name;
      // The Healing graph has no barrier; when it was not read the hover shows the final (with barrier) numbers.
      if (hovering && base && key === "heal" && board.timeline && board.timeline.healRead) caption = "HEALING (NO BARRIER)";
      else if (hovering && (!overTime || vals.every((x) => x === null || x === undefined))) caption = `${name} (FINAL)`;
      setText(label, caption);
      if (ok(label)) label.SetHasClass("NSRowLabelNote", caption.length > 16);
    });
  }
  function paintSlot(col, slot, key, text, dim, star, colour) {
    const [cell, label] = col.slots[slot] || [];
    if (!ok(cell)) return;
    swapClass(cell, "NSCell_", col.slotKey, slot, key);
    setText(label, text);
    cell.SetHasClass("NSCellFinal", dim);
    const had = col.slotStar[slot];
    if (had && (!star || had !== colour)) { cell.RemoveClass(`NSBest_${had}`); col.slotStar[slot] = ""; }
    cell.SetHasClass("NSBest", star);
    if (star && col.slotStar[slot] !== colour) { cell.AddClass(`NSBest_${colour}`); col.slotStar[slot] = colour; }
  }
  function wireRows() {
    UI.rowLabels.forEach((label, slot) => {
      if (!ok(label) || label.BHasClass("NSCycle")) return;
      label.AddClass("NSCycle");
      label.SetPanelEvent("onactivate", () => cycleRow(slot, 1));
      label.SetPanelEvent("oncontextmenu", () => cycleRow(slot, -1));
      label.SetPanelEvent("onmouseover", () => rowPips(slot));
      label.SetPanelEvent("onmouseout", () => { if (board.pipSlot === slot) rowPips(-1); });
    });
  }
  // #NSRowPips (one strip, out of flow) moves to the hovered row; slot -1 hides it.
  const ROW_H = 38; // .NSRowLabel height
  function rowPips(slot) {
    board.pipSlot = slot;
    const family = slot >= 0 ? ROW_FAMILY[slot] : null;
    const host = family && ok(UI.rowLabels[slot]) ? UI.rowLabels[slot].GetParent() : null;
    if (!ok(UI.pips)) {
      if (!ok(host)) return;
      UI.pips = $.CreatePanel("Panel", host, "NSRowPips", { class: "NSRowPips", hittest: "false" });
    }
    UI.pips.SetHasClass("NSRowPipsOn", !!family);
    if (!family) return;
    while (UI.pips.GetChildCount() < family.length) $.CreatePanel("Panel", UI.pips, "", { class: "NSRowPip", hittest: "false" });
    UI.pips.Children().forEach((pip, i) => {
      pip.SetHasClass("NSRowPipShown", i < family.length);
      pip.SetHasClass("NSRowPipOn", i < family.length && family[i] === board.rows[slot]);
    });
    const row = slot - (slot > 0 && ok(UI.labels) && UI.labels.BHasClass("NSNoTotal") ? 1 : 0);
    UI.pips.style.y = `${(row + 1) * ROW_H - 3}px`;
  }
  function cycleRow(slot, dir) {
    const family = ROW_FAMILY[slot];
    if (stopped || !family) return;
    const at = family.indexOf(board.rows[slot]);
    const next = family[((at < 0 ? 0 : at + dir) + family.length) % family.length];
    if (next === board.rows[slot]) return;
    const rows = board.rows.slice();
    rows[slot] = next;
    log(`row ${slot + 1}: ${next}`);
    prefsStore.clicked = true;
    rowHint();
    setRows(rows, true);
    if (board.pipSlot === slot) rowPips(slot);
  }
  // #NSRowHint: hidden until the save page has answered or given up.
  function rowHint() {
    if (ok(UI.rowHint)) UI.rowHint.SetHasClass("NSRowHintOn", prefsStore.asked && !prefsStore.clicked);
  }
  function setRows(rows, byUser) {
    if (rows.join(",") === board.rows.join(",")) return;
    if (byUser && prefsStore.read !== "done") rows.forEach((key, slot) => { if (key !== board.rows[slot]) prefsStore.touched.add(slot); });
    board.rows = rows;
    if (byUser) prefsSave();
    paintCells(board.hoverCol);
  }

  // ---------- damage breakdown ----------
  // Under each PLAYER DAMAGE total: the stock Damage Dealt by Type graph's last column (rows add up to the player damage exactly). Icons by
  // English name: OH_DAMAGE_ICONS (pg_damage_icons.js), OH_ITEM_ICONS (pg_item_icons.js), both copied from Observer HUD; no match, no icon.
  const DMG_LINES = 12;
  const DMG_ICONS = [typeof OH_DAMAGE_ICONS === "object" && OH_DAMAGE_ICONS ? OH_DAMAGE_ICONS : {},
    typeof OH_ITEM_ICONS === "object" && OH_ITEM_ICONS ? OH_ITEM_ICONS : {}];
  const owns = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
  const dmgIcon = (name) => {
    for (const table of DMG_ICONS) if (owns(table, name)) return `file://{images}/${table[name]}.psd`;
    return "";
  };
  // A token the game left unlocalised (VAMPIREBAT_LOVEBITES_FLATDAMAGE) reads as words.
  const dmgName = (name) => (/^[A-Z0-9_]+$/.test(name) && name.includes("_") ? name.replace(/_/g, " ") : name);
  function dmgKind(name) {
    if (name === loc("#Citadel_Graph_WeaponDamage", "Gun Damage") || name === loc("#Citadel_Graph_WeaponDamageCrit", "Gun Damage - Crit")) return "gun";
    if (/melee/i.test(name)) return "melee";
    return owns(DMG_ICONS[1], name) ? "item" : "ability";
  }
  // One player's tooltip rows -> the lines to show; past DMG_LINES the rest is one OTHER line.
  function dmgLines(rows) {
    const list = rows.filter((line) => line.value > 0).sort((a, b) => b.value - a.value);
    if (list.length <= DMG_LINES) return list;
    const rest = list.slice(DMG_LINES - 1);
    return list.slice(0, DMG_LINES - 1).concat([{ name: `OTHER (${rest.length})`, value: rest.reduce((s, line) => s + line.value, 0), other: true }]);
  }
  function renderDamage() {
    if (board.view !== "damage") return;
    const timeline = board.timeline;
    const lists = board.cols.map((col) => {
      const p = timeline ? timeline.by.get(col.hero) : null;
      const rows = p ? p.dtype[timeline.n - 1] : null;
      return rows ? dmgLines(rows) : null;
    });
    const top = Math.max(1, ...lists.flatMap((l) => (l || []).map((line) => line.value)));
    board.cols.forEach((col, i) => fillDamage(col, lists[i], top));
    log(`damage: ${lists.filter(Boolean).length}/${board.cols.length} players, largest line ${top}`);
  }
  // One column: the PLAYER DAMAGE total (its stock best-of-12 star), then the pooled lines.
  function fillDamage(col, lines, top) {
    if (!ok(col.dmg)) return;
    const box = col.dmg.GetParent();
    const total = box.FindChildTraverse("NSDmgTotal");
    setText(box.FindChildTraverse("NSDmgTotalValue"), col.text.pdmg);
    if (ok(total)) { total.SetHasClass("NSBest", !!col.award.pdmg); total.SetHasClass("NSBest_pdmg", !!col.award.pdmg); }
    setText(box.FindChildTraverse("NSDmgNote"), lines ? "" : graphsPending() ? "READING GRAPHS..." : "NO DAMAGE GRAPH");
    if (!col.dmgLines) col.dmgLines = [];
    while (col.dmgLines.length < (lines ? lines.length : 0)) {
      // [icon | value over name], the bar under both (DESIGN.md: icons 32 px, text 12 px at least).
      const line = $.CreatePanel("Panel", col.dmg, "", { class: "NSDmgLine", hittest: "false" });
      const head = $.CreatePanel("Panel", line, "", { class: "NSDmgHead", hittest: "false" });
      const icon = $.CreatePanel("Image", head, "", { class: "NSDmgIcon", scaling: "stretch-to-fit-preserve-aspect", hittest: "false" });
      const text = $.CreatePanel("Panel", head, "", { class: "NSDmgText", hittest: "false" });
      const value = $.CreatePanel("Label", text, "", { class: "NSDmgValue", text: "", hittest: "false" });
      const name = $.CreatePanel("Label", text, "", { class: "NSDmgName", text: "", hittest: "false" });
      const track = $.CreatePanel("Panel", line, "", { class: "NSDmgTrack", hittest: "false" });
      const bar = $.CreatePanel("Panel", track, "", { class: "NSDmgBar", hittest: "false" });
      col.dmgLines.push({ line, icon, value, name, bar, kind: "", src: "" });
    }
    col.dmgLines.forEach((l, i) => {
      const line = lines ? lines[i] : null;
      l.line.SetHasClass("NSOff", !line);
      if (!line) return;
      const kind = line.other ? "other" : dmgKind(line.name);
      swapClass(l.line, "NSDmg_", l, "kind", kind);
      const src = line.other ? "" : dmgIcon(line.name);
      if (l.src !== src) { l.src = src; if (src) l.icon.SetImage(src); }
      l.line.SetHasClass("NSDmgNoIcon", !src);
      setText(l.value, fmtLike(col.text.pdmg, line.value));
      setText(l.name, dmgName(line.name));
      l.bar.style.width = `${(100 * line.value / top).toFixed(1)}%`;
    });
  }
  function setView(view) {
    board.view = view === "damage" ? "damage" : "stats";
    const on = board.view === "damage";
    ctx.SetHasClass("NSDamageView", on);
    for (const col of board.cols) {
      if (ok(col.column)) col.column.SetHasClass("NSDmgOn", on);
      css(col.items, { visibility: on ? "collapse" : "visible" });
    }
    setText(UI.viewBtn, on ? "SHOW STATS" : "DAMAGE BREAKDOWN");
    if (on && board.hoverCol >= 0) restoreFinal();
    renderDamage();
    if (board.tagOn) endTagSoon(); // back on the stats: the graph is laid out again
  }

  // ---------- damage breakdown key (STANDALONE: fixed) ----------
  // Ctrl+Shift+F8 flips the board between its stats and the damage breakdown, like the DAMAGE BREAKDOWN button. Observer HUD takes the
  // key from its editor (and may turn it off); this fork has no editor, so it is fixed. The bind is plain Panorama in the dashboard
  // context this script runs in: $.RegisterKeyBind("", "mod_ctrl+mod_shift+key_f8", fn). A bind is global and has no unbind
  // (docs/research/shortcut_RE.md); binding the key again replaces its handler, so a reloaded script takes it over, and a stale
  // handler returns at once on `stopped`. Not F10: Ctrl+Shift+F10 never reached Panorama (live 2026-12-04, the hotkey probe).
  const BREAKDOWN_KEY = "mod_ctrl+mod_shift+key_f8";
  const BREAKDOWN_KEY_NAME = "Ctrl+Shift+F8";
  function bindBreakdownKey() {
    try {
      $.RegisterKeyBind("", BREAKDOWN_KEY, onBreakdownKey);
      log(`shortcut: ${BREAKDOWN_KEY_NAME} bound`);
    } catch (e) {
      log(`shortcut: ${BREAKDOWN_KEY_NAME} not bound (${e})`);
    }
  }
  // Every press is logged, with why it was ignored.
  function onBreakdownKey() {
    if (stopped) return;
    let why = "";
    if (!board.key) why = "no board";
    else if (!ok(UI.page) || !UI.page.BHasClass("PageVisible")) why = "page closed";
    else if (!ok(UI.screen) || !UI.screen.BHasClass("Focused")) why = "not the Scoreboard screen";
    if (why) {
      log(`shortcut: ignored (${why})`);
      return;
    }
    setView(board.view === "damage" ? "stats" : "damage");
    log(`shortcut: ${board.view}`);
  }

  // ---------- saved rows ----------
  // The seven row keys live in the hpv2-store page dps/v1 (Steam's CEF localStorage on this PC), reached like the HUD's store (hidden
  // CitadelHTMLPanel; URL fragment out, page title in, prefix DPS1:). Read on show and row click until answered; a row changed before the
  // answer keeps the change. Written PREFS_SAVE_S after the last change, never before a read was answered (it would overwrite the saved
  // rows). No answer: keep the rows, log it.
  const PREFS_URL = "https://hantu-raya.github.io/hpv2-store/dps/v1/";
  const PREFS_PREFIX = "DPS1:";
  const PREFS_HELLO_S = 2; // greeted at 0, 2, 4 and 6 s (the third from a blank page: a lost first load never answers)
  const PREFS_HELLO_TRIES = 4;
  const PREFS_OP_S = 4;
  const PREFS_SAVE_S = 1;
  // read: "" (not asked), "asking", "done" (answered: rows or nothing saved). touched: rows changed by a click before then.
  const prefsStore = { read: "",
    touched: new Set(), saveToken: 0, asked: false, clicked: false };
  // A saved row keeps its stat when the stat is of that row's kind, else shows the row's scoreboard stat (an older save could
  // hold a preset's layout).
  const cleanRows = (raw) => {
    if (!Array.isArray(raw) || raw.length !== STATS.length) return null;
    return raw.map((key, slot) => (ROW_FAMILY[slot].includes(key) ? key : ROW_FAMILY[slot][0]));
  };
  const prefsRelay = relay({
    id: "NSPrefs", url: PREFS_URL, prefix: PREFS_PREFIX, v: 1, helloTries: PREFS_HELLO_TRIES, helloS: PREFS_HELLO_S,
    opS: (op) => (op.o === "it" ? BUY_IT_S : PREFS_OP_S),
    stale: (op) => op.gen !== undefined && op.gen !== board.gen, // drop an old match's queued requests
    fill(op, message) {
      if (op.o === "w") message.c = op.c;
      if (op.o === "it") { message.m = op.m; message.h = op.h; }
    },
    giveUp(r) {
      log("prefs: no answer from the save page");
      if (BUY.state === "asking") buyFailed("the save page did not answer", "ITEM TIMES: DEADLOCK-API NOT REACHED. TRY AGAIN LATER");
      prefsStore.asked = true; // no answer: the hint shows, unless a row was clicked this session
      rowHint();
      r.queue = [];
      if (prefsStore.read === "asking") prefsStore.read = "";
    },
    answer(op, reply) {
      if (op.o === "r") {
        let rows = null;
        let record = null;
        if (reply.ok === true && reply.x === 1) { try { record = JSON.parse(reply.v); rows = cleanRows(record.rows); } catch (e) { rows = null; } }
        // A row was clicked in an earlier session: the save says so (clicked, written since 2026-11-23), or its rows are not the
        // scoreboard's (an older save).
        if (rows && (record.clicked === true || rows.join(",") !== STATS.map(([key]) => key).join(","))) prefsStore.clicked = true;
        prefsStore.asked = true;
        rowHint();
        const kept = Array.from(prefsStore.touched).sort();
        prefsStore.read = "done";
        prefsStore.touched.clear();
        if (rows) setRows(rows.map((key, slot) => (kept.includes(slot) ? board.rows[slot] : key)), false);
        const saved = rows ? `rows ${rows.map((key) => key || "-").join(",")}` : "nothing saved";
        const keptNote = kept.length ? ` (row ${kept.map((i) => i + 1).join(", ")} changed meanwhile: kept)` : "";
        log(`prefs: ${saved}${keptNote}`);
        if (kept.length) prefsSave();
      } else if (op.o === "it") onBuyReply(op, reply);
      else if (op.o === "w") log(`prefs: ${reply.ok === true ? "saved" : `not saved (${reply.e || "?"})`}`);
    }
  });
  function prefsLoad() {
    if (prefsStore.read) return;
    prefsStore.read = "asking";
    prefsRelay.op({ o: "r" });
  }
  function prefsSave() {
    const token = ++prefsStore.saveToken;
    $.Schedule(PREFS_SAVE_S, () => {
      if (stopped || token !== prefsStore.saveToken) return;
      if (prefsStore.read !== "done") { prefsLoad(); return; } // its answer saves the clicked rows over the saved ones
      prefsRelay.queue = prefsRelay.queue.filter((op) => op.o !== "w");
      prefsRelay.op({ o: "w", c: JSON.stringify({ v: 1, rows: board.rows, clicked: prefsStore.clicked }) });
    });
  }

  // ---------- final item slots: names, extra-slot locks and purchase times ----------
  // The stock row always holds 12 CitadelModIcon panels, empty slots included, with no item id or name (probe 2026-11-23,
  // detailed_postgame/live/20261123-item-icons-probe-6864.log). Hovering one shows the stock CitadelModDetailsTooltip with the name first,
  // a frame later; an empty slot has no category class (isWeapon, isArmor, isTech) and is not hovered, so after the graphs are read the
  // board hovers each icon for a frame (TooltipManager layer at opacity 0) and reads its name. 9 slots are open from the start, one more
  // per enemy Walker the team kills (Citadel_FlexSlotUnlockedSlot02-04), read from the lead graph's lane objectives (tier 2). Purchase
  // times need deadlock-api: asked via the save page (dps/v1, op "it") on the first lead-graph or items hover, once per match per session,
  // retried after BUY_RETRY_MS.
  const ITEM_SLOTS = 12;
  const FLEX_SLOTS = 3;
  const LOCK_ICON = "s2r://panorama/images/upgrades/lock_icon_psd.vtex";
  const BUY_IT_S = 20; // per player; the page's own request gives up at 15 s
  const BUY_TIP_FRAMES = 3; // frames to wait for an icon's name in the tooltip
  const BUY_TAIL_S = 0.5; // the tooltip layer stays hidden this long after the last hover (the stock hide lags)
  const BUY_RETRY_MS = 60000;
  // Styled inline: the board's stylesheet does not reach the stock scoreboard's panels (live 2026-11-23). noclip: a longer time
  // ("1:02:03") draws past the icon's edges instead of an ellipsis.
  const BUY_LABEL = { horizontalAlign: "center", verticalAlign: "bottom", marginBottom: "2px", padding: "1px 2px", borderRadius: "3px",
    backgroundColor: "#10130Ddd", color: "#FFEFD7", fontSize: "14px", fontWeight: "bold", letterSpacing: "0px", textOverflow: "noclip",
    zIndex: "10", visibility: "collapse" };
  // opacity inline as on the stock icons (styleItems): stock rules may fade the container's children.
  // A blank cell is drawn in the stock icon (first, full size, shown only on a blank cell): the game rebuilds ItemsContainer's children
  // and drops any it did not make; a 0 px box with noclip drew nothing (live 2026-11-23).
  const CELL_BOX = { width: "100%", height: "100%", visibility: "collapse" };
  const CELL_STYLE = { width: "100%", height: "100%", backgroundColor: "#0000004d", border: "1px solid #FFEFD733", borderRadius: "3px" };
  const LOCK_IMG = { width: "55%", height: "55%", horizontalAlign: "center", verticalAlign: "center", opacity: "0.6" };
  const BUY = { gen: -1, state: "", wait: 0, by: new Map(), failed: "", missing: 0, at: 0, names: new Map(), cache: new Map() };
  // A read is bad when no slot named an item or a slot with an item class got no name: the stock rows had not filled in yet (or the tooltip
  // missed). A read that names no more items than the one before is final (Street Brawl: two items of one name stay unread, and the cards are
  // hidden while it reads). Bounded retries from the existing check loop (retryItems in step), no polling of its own; a CitadelMatchDetailsUpdated resets them.
  const ITEM_RETRIES = 5;
  const ITEM_RETRY_MS = 1000;
  const ITEMS = { gen: -1, tries: 0, at: 0, suspect: false, bad: false, busy: -1, named: 0 };
  function itemsCheck(gen, bad, named = 0) {
    if (ITEMS.gen !== gen) { ITEMS.gen = gen; ITEMS.tries = 0; ITEMS.named = 0; }
    ITEMS.bad = bad;
    ITEMS.suspect = bad && ITEMS.tries < ITEM_RETRIES && !(named > 0 && named === ITEMS.named);
    ITEMS.named = named;
    ITEMS.at = Date.now() + ITEM_RETRY_MS;
  }
  function retryItems() {
    if (!ITEMS.suspect || stopped || ITEMS.gen !== board.gen || board.scanning || ITEMS.busy === board.gen || Date.now() < ITEMS.at) return;
    ITEMS.suspect = false;
    ITEMS.tries++;
    log(`slots: item read was empty or incomplete; reading again (${ITEMS.tries}/${ITEM_RETRIES})`);
    board.namesGen = -1;
    scanItemNames(board.gen);
  }
  const LAYER = { token: 0, panel: null };
  function layerBack() { if (ok(LAYER.panel)) LAYER.panel.style.opacity = "1"; }
  const itemIcons = (col) => (ok(col.items) ? col.items.Children().filter((p) => ok(p) && p.paneltype === "CitadelModIcon") : []);
  const emptySlot = (icon) => !icon.BHasClass("isWeapon") && !icon.BHasClass("isArmor") && !icon.BHasClass("isTech");

  // An item's name in the player's language (cached; the class name itself when the game has no such token).
  function itemName(cls) {
    if (!BUY.names.has(cls)) BUY.names.set(cls, loc(`#${cls}`, cls).trim().toLowerCase());
    return BUY.names.get(cls);
  }
  function itemTipName() {
    const tip = windowRoot().FindChildTraverse("CitadelModDetailsTooltip");
    if (!ok(tip) || !tip.visible) return "";
    let first = "";
    const walk = (p) => {
      if (first || !ok(p) || !p.visible) return;
      if (p.paneltype === "Label") {
        const t = String(p.text || "").trim();
        if (t) { first = t; return; }
      }
      for (const kid of p.Children()) walk(kid);
    };
    walk(tip);
    return first;
  }
  // MATCH REPLAY shows (pg_replay.js): the item read waits. It opens every item's card; a map drag loses their mouseouts, the read
  // comes out empty and is repeated, and a card could stay over the map (user 2026-12-24, a Street Brawl match).
  function replayShows() {
    if (!ok(replayScreen) && ok(UI.page)) replayScreen = UI.page.FindChildTraverse("ReplayScreen");
    return ok(replayScreen) && replayScreen.BHasClass("Focused");
  }
  let replayScreen = null;
  const REPLAY_WAIT_S = 0.25;
  function scanItemNames(gen) {
    if (stopped || gen !== board.gen || board.namesGen === gen || ITEMS.busy === gen) return;
    const list = [];
    for (const col of board.cols) {
      itemIcons(col).forEach((icon, i) => list.push({ col, icon, first: i === 0, name: "" }));
    }
    if (!list.length) { itemsCheck(gen, true); return; }
    ITEMS.busy = gen;
    let layer = null;
    const tok = ++LAYER.token; // a newer scan or a teardown cancels this scan's delayed restore
    const hideLayer = () => {
      if (!ok(layer)) layer = windowRoot().FindChildTraverse("TooltipManager");
      if (ok(layer)) { layer.style.opacity = "0"; LAYER.panel = layer; }
    };
    hideLayer();
    const layerAtStart = ok(layer);
    const t0 = Date.now();
    let at = 0;
    let wait = 0;
    let frames = 0;
    let waiting = false;
    let prev = "";
    let seen = new Set();
    const out = (e) => { try { $.DispatchEvent("DispatchPanelEvent", e.icon, "onmouseout"); } catch (err) { /* the icon is gone */ } };
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      try { finish(); } finally {
        if (ITEMS.busy === gen) ITEMS.busy = -1;
        // Back to 1, not null: live, opacity 0 then null leaves a panel hidden (observer_hud validator, stuckHidden).
        $.Schedule(BUY_TAIL_S, () => {
          if (LAYER.token !== tok) return;
          if (!HOVER.items) closeItemTip(null); // a card whose mouseout was lost would show with the layer
          layerBack();
        });
      }
    };
    const finish = () => {
      if (stopped || gen !== board.gen) return;
      // The old maps stay until this read is whole: a teardown during the scan still finds them (slotsClear).
      const fresh = new Map(board.cols.map((col) => [col, new Map()]));
      for (const e of list) if (fresh.has(e.col)) fresh.get(e.col).set(e.icon, e.name);
      for (const [col, map] of fresh) { col.iconNames = map; col.stockOrder = Array.from(map.keys()); } // put back on teardown
      board.namesGen = gen;
      const named = list.filter((e) => e.name).length;
      log(`slots: ${named} items, ${list.length - named} empty, read in ${Date.now() - t0} ms, ${frames} frames` +
        `${layerAtStart ? "" : ok(layer) ? ", tooltip layer found late" : ", no tooltip layer to hide"}`);
      itemsCheck(gen, named === 0 || list.some((e) => ok(e.icon) && !e.name && !emptySlot(e.icon)), named);
      checkFlex();
      applyBuys();
      paintSlots(board.hoverCol);
    };
    const read = () => {
      try { readStep(); } catch (err) { logOnce(`items:${err}`, `slots: read failed: ${err}`); done(); }
    };
    const readStep = () => {
      if (stopped || gen !== board.gen) { out(list[at]); done(); return; }
      if (replayShows()) { next(); return; }
      frames++;
      wait++;
      if (!ok(layer)) hideLayer();
      const name = itemTipName();
      // A new name, or the same one once BUY_TIP_FRAMES passed (two players may own the item read last).
      if ((!name || name === prev) && wait < BUY_TIP_FRAMES) { $.Schedule(0, read); return; }
      list[at].name = name && !seen.has(name) ? name : "";
      if (name) prev = name;
      if (list[at].name) seen.add(list[at].name);
      out(list[at]);
      at++;
      next();
    };
    const next = () => {
      try { nextStep(); } catch (err) { logOnce(`items:${err}`, `slots: read failed: ${err}`); done(); }
    };
    const nextStep = () => {
      if (stopped || gen !== board.gen || at >= list.length) { done(); return; }
      if (replayShows()) {
        closeItemTip(list[at].icon);
        layerBack();
        waiting = true;
        $.Schedule(REPLAY_WAIT_S, next);
        return;
      }
      if (waiting) { waiting = false; hideLayer(); }
      if (!ok(list[at].icon)) { at++; next(); return; }
      if (list[at].first) seen = new Set();
      if (emptySlot(list[at].icon)) { at++; next(); return; }
      wait = 0;
      try { $.DispatchEvent("DispatchPanelEvent", list[at].icon, "onmouseover"); } catch (err) { at++; next(); return; }
      $.Schedule(0, read);
    };
    next();
  }
  // The locks follow the Walker kills only when the end agrees: nobody owns more items than their team's slots.
  function checkFlex() {
    board.flex = false;
    const W = board.walkers;
    if (!W) { log("slots: no lane objectives read: no extra-slot locks"); return; }
    // Street Brawl (every player on the same souls) has its own rules, and its lane objectives read as Walkers at 0:01 (live
    // 136872372); no real Walker falls in the first minute.
    if (board.sameTotal) { log("slots: Street Brawl: no extra-slot locks"); return; }
    if (W.some((w) => w.some((t) => t < 60))) { log("slots: a Walker in the first minute: the lane objectives are not trusted, no locks"); return; }
    for (const col of board.cols) {
      const owned = Array.from(col.iconNames.values()).filter(Boolean).length;
      const open = ITEM_SLOTS - FLEX_SLOTS + Math.min(FLEX_SLOTS, W[col.teamIndex].length);
      if (owned > open) {
        log(`slots: hero ${col.hero} ends with ${owned} items, more than ${open} slots: the Walker kills are not trusted, no locks`);
        return;
      }
    }
    board.flex = true;
    const openPerTeam = W.map((w) => Math.min(FLEX_SLOTS, w.length)).join("/");
    const walkerTimes = W.map((w) => w.map(clock).join(",") || "-").join(" / ");
    log(`slots: extra slots open at the end ${openPerTeam} (Walkers at ${walkerTimes})`);
  }
  function paintSlots(colIndex) {
    if (board.namesGen !== board.gen) return;
    const timeline = board.timeline;
    const time = colIndex >= 0 && timeline ? timeline.times[colIndex] : Infinity;
    for (const col of board.cols) {
      if (!col.iconNames) continue;
      const cells = Array.from(col.iconNames).filter(([icon]) => ok(icon)).map(([icon, name], i) => {
        const bought = col.buyAt ? col.buyAt.get(icon) : undefined;
        return { icon, i, t: bought === undefined ? Infinity : bought, on: (!!name || !emptySlot(icon)) && !(bought > time) };
      });
      const shown = cells.filter((e) => e.on).sort((a, b) => a.t - b.t || a.i - b.i);
      const blanks = cells.filter((e) => !e.on).map((e) => e.icon);
      for (const e of cells) css(e.icon.FindChild("modIconContainer"), { opacity: e.on ? "1" : "0" });
      placeIcons(col, shown.map((e) => e.icon).concat(blanks));
      const open = board.flex ? Math.min(FLEX_SLOTS, board.walkers[col.teamIndex].filter((t) => t <= time).length) : FLEX_SLOTS;
      const locked = new Set(blanks.slice(Math.max(0, blanks.length - (FLEX_SLOTS - open))));
      for (const e of cells) slotCell(e.icon, !e.on, locked.has(e.icon));
    }
  }
  function placeIcons(col, icons) {
    if (!ok(col.items) || (col.placed && col.placed.length === icons.length && col.placed.every((p, i) => p === icons[i]))) return;
    icons.forEach((icon, i) => {
      const at = col.items.GetChild(i);
      if (ok(at) && at !== icon) col.items.MoveChildBefore(icon, at);
    });
    col.placed = icons;
  }
  function slotCell(icon, blank, locked) {
    let box = icon.FindChild("NSSlotCell");
    if (!blank && !ok(box)) return;
    if (!ok(box)) {
      box = $.CreatePanel("Panel", icon, "NSSlotCell", { hittest: "false" });
      css(box, CELL_BOX);
      const cell = $.CreatePanel("Panel", box, "", { hittest: "false" });
      css(cell, CELL_STYLE);
      const img = $.CreatePanel("Image", cell, "NSSlotLock", { src: LOCK_ICON, scaling: "stretch-to-fit-preserve-aspect", hittest: "false" });
      if (typeof img.SetImage === "function") img.SetImage(LOCK_ICON);
      css(img, LOCK_IMG);
      const first = icon.GetChild(0);
      if (ok(first) && first !== box) icon.MoveChildBefore(box, first);
    }
    css(box, { visibility: blank ? "visible" : "collapse" });
    css(box.FindChildTraverse("NSSlotLock"), { visibility: locked ? "visible" : "collapse" });
  }

  function buyNote(text) {
    setText(UI.buyNote, text);
    if (ok(UI.buyNote)) UI.buyNote.SetHasClass("NSBuyNoteOn", !!text);
  }
  // On the first hover of the lead graph or of a player's items: the purchase times, once per match per session.
  function wantBuys() {
    if (stopped || !board.key || !/^\d{1,12}$/.test(board.matchId)) return;
    if (BUY.gen === board.gen && (BUY.state === "asking" || BUY.state === "done" || (BUY.state === "failed" && Date.now() - BUY.at < BUY_RETRY_MS))) return;
    BUY.gen = board.gen;
    BUY.at = Date.now();
    const cached = BUY.cache.get(board.matchId);
    if (cached) {
      BUY.by = cached;
      BUY.state = "done";
      applyBuys();
      return;
    }
    const heroes = board.cols.map((col) => col.hero).filter((h) => h > 0);
    if (!heroes.length) return;
    BUY.state = "asking";
    BUY.wait = heroes.length;
    BUY.by = new Map();
    BUY.failed = "";
    BUY.missing = 0;
    buyNote("ITEM TIMES: ASKING DEADLOCK-API...");
    for (const h of heroes) prefsRelay.op({ o: "it", m: board.matchId, h, gen: board.gen });
  }
  function buyFailed(why, note) {
    BUY.state = "failed";
    BUY.at = Date.now();
    log(`buys: no purchase history (${why})`);
    buyNote(note);
  }
  function onBuyReply(op, reply) {
    if (op.gen !== board.gen || BUY.gen !== op.gen || BUY.state !== "asking") return;
    if (reply.ok === true && reply.x === 1 && Array.isArray(reply.v)) {
      const isBuy = (r) => Array.isArray(r) && typeof r[0] === "string" && r[0].length < 80 && Number.isFinite(r[1]) && Number.isFinite(r[2]);
      BUY.by.set(op.h, reply.v.filter(isBuy));
    } else if (reply.ok === true && reply.x === 0) BUY.missing++;
    else BUY.failed = String(reply.e || "?").slice(0, 40);
    if (--BUY.wait > 0) return;
    if (!BUY.by.size) {
      if (BUY.failed) buyFailed(`deadlock-api: ${BUY.failed}`, "ITEM TIMES: DEADLOCK-API NOT REACHED. TRY AGAIN LATER");
      else buyFailed("deadlock-api does not have this match yet", "ITEM TIMES: THIS MATCH IS TOO NEW FOR DEADLOCK-API. TRY AGAIN LATER");
      return;
    }
    BUY.state = "done";
    BUY.cache.set(board.matchId, BUY.by);
    buyNote("");
    applyBuys();
  }
  // Each named icon's purchase: the last time it was bought and kept (deadlock-api lists every purchase in order).
  function applyBuys() {
    if (stopped || board.namesGen !== board.gen || BUY.gen !== board.gen || BUY.state !== "done") return;
    let named = 0;
    let timed = 0;
    for (const col of board.cols) {
      col.buyAt = new Map();
      for (const [icon, name] of col.iconNames || []) {
        if (!name || !ok(icon)) continue;
        named++;
        let t = -1;
        for (const [cls, bought, sold] of BUY.by.get(col.hero) || []) if (!sold && itemName(cls) === name.toLowerCase()) t = Math.max(t, bought);
        if (t < 0) continue;
        timed++;
        col.buyAt.set(icon, t);
        // Inside the icon's own stack (modIconContainer: its children overlap; the icon flows its own down).
        const host = icon.FindChildTraverse("modIconContainer") || icon;
        let label = host.FindChild("NSBuyTime");
        if (!ok(label)) {
          label = $.CreatePanel("Label", host, "NSBuyTime", { text: "", hittest: "false" });
          css(label, BUY_LABEL);
        }
        label.text = clock(t);
        (col.buyLabels = col.buyLabels || []).push(label);
      }
    }
    log(`buys: ${timed}/${named} items timed`);
    paintSlots(board.hoverCol);
  }
  function buyLabel(icon, on) {
    if (!ok(icon)) return;
    const host = icon.FindChildTraverse("modIconContainer") || icon;
    css(host.FindChild("NSBuyTime"), { visibility: on ? "visible" : "collapse" });
  }
  function slotsClear(col) {
    if (col.stockOrder) { col.placed = null; placeIcons(col, col.stockOrder.filter(ok)); }
    for (const p of col.buyLabels || []) if (ok(p)) p.DeleteAsync(0);
    col.buyLabels = [];
    for (const icon of new Set([...(col.iconNames || new Map()).keys(), ...(col.stockOrder || [])])) {
      if (!ok(icon)) continue;
      css(icon.FindChild("modIconContainer"), { opacity: "1" });
      const cell = icon.FindChild("NSSlotCell");
      if (ok(cell)) cell.DeleteAsync(0);
    }
  }

  function hoverAt(colIndex) {
    const timeline = board.timeline;
    if (stopped || !timeline || colIndex < 0 || colIndex >= timeline.n) return;
    board.hoverCol = colIndex;
    board.hoverToken++;
    paintCells(colIndex);
    paintSlots(colIndex);
    wantBuys();
    for (const col of board.cols) {
      const p = timeline.by.get(col.hero);
      if (ok(col.column)) col.column.AddClass("NSAtTime");
      if (ok(col.souls)) {
        const src = p ? p.src[colIndex] : null;
        const end = board.finalSouls.get(col.hero);
        col.souls.AddClass("NSStatic");
        col.souls.SetHasClass("NSSoulsFinal", !src && !!end);
        fillSouls(col, src || (end ? end.rows : []));
      }
    }
    if (board.head) {
      [0, 1].forEach((i) => {
        // Team sums from the players; the last column keeps the totals rows (the graphs can be a soul off).
        const sum = (key) => {
          if (colIndex === timeline.n - 1) return null;
          let s = 0;
          for (const h of board.head.heroes[i]) {
            const v = timeline.by.has(h) ? timeline.by.get(h)[key][colIndex] : null;
            if (v === null) return null;
            s += v;
          }
          return s;
        };
        const worth = sum("souls");
        const kills = sum("kills");
        setText(UI.worth[i], worth === null ? board.head.worth[i] : fmtK(worth));
        setText(UI.kills[i], kills === null ? board.head.kills[i] : String(kills));
      });
    }
    const t = timeline.times[colIndex];
    setText(UI.clock, clock(t));
    if (ok(UI.frame)) UI.frame.AddClass("NSAtTime");
    const x = graphX(t, board.duration);
    css(UI.cursor, { marginLeft: `${(x - 1).toFixed(1)}px` });
    const lead = board.leadAt.get(t);
    const side = lead === undefined || fmtK(Math.abs(lead)) === "0.0K" ? -1 : lead > 0 ? 0 : 1;
    if (ok(UI.cursorDot)) {
      UI.cursorDot.SetHasClass("NSNoLead", lead === undefined || !board.graphYOf);
      teamClass(UI.cursorDot, "NSPeakDot", side);
      if (lead !== undefined && board.graphYOf) {
        css(UI.cursorDot, { marginLeft: `${(x - 6).toFixed(1)}px`, marginTop: `${(board.graphYOf(lead) - 6).toFixed(1)}px` });
      }
    }
    if (ok(UI.chip)) {
      setText(UI.chip, lead === undefined ? clock(t) : side < 0 ? `${clock(t)}  EVEN` : `${clock(t)}  +${fmtK(Math.abs(lead))}`);
      teamClass(UI.chip, "NSChip", side);
      const CHIP_W = 112; // .NSGraphChip width
      const left = x + 8 + CHIP_W <= geometry.chartW ? x + 8 : x - 8 - CHIP_W;
      css(UI.chip, { marginLeft: `${Math.max(0, left).toFixed(1)}px` });
    }
    if (ok(UI.hover)) UI.hover.AddClass("NSHoverOn");
    if (ok(UI.end)) UI.end.style.opacity = "0"; // the chip has the lead at the cursor: no final-lead tag beside it
  }

  function leaveAt(colIndex) {
    if (board.hoverCol !== colIndex) return;
    board.hoverCol = -1;
    const token = ++board.hoverToken;
    $.Schedule(RESTORE_S, () => { if (!stopped && token === board.hoverToken && board.hoverCol < 0) restoreFinal(); });
  }

  function restoreFinal() {
    board.hoverCol = -1;
    if (board.tagOn) endTagSoon(); // the final-lead tag comes back with the final numbers
    paintCells(-1);
    paintSlots(-1);
    for (const col of board.cols) {
      if (ok(col.column)) col.column.RemoveClass("NSAtTime");
      if (ok(col.souls) && col.souls.BHasClass("NSStatic")) {
        const end = board.finalSouls.get(col.hero);
        col.souls.RemoveClass("NSSoulsFinal");
        fillSouls(col, end ? end.rows : []);
      }
    }
    if (board.head) {
      [0, 1].forEach((i) => { setText(UI.worth[i], board.head.worth[i]); setText(UI.kills[i], board.head.kills[i]); });
      setText(UI.clock, board.head.clock);
    }
    if (ok(UI.frame)) UI.frame.RemoveClass("NSAtTime");
    if (ok(UI.hover)) UI.hover.RemoveClass("NSHoverOn");
  }

  function timelineClear() {
    if (board.hoverCol >= 0 || (ok(UI.hover) && UI.hover.BHasClass("NSHoverOn"))) restoreFinal();
    board.hoverToken++;
    board.timeline = null;
    board.finalSouls = new Map();
    board.leadAt = new Map();
    board.graphYOf = null;
    board.duration = 0;
    if (ok(UI.strips)) UI.strips.RemoveAndDeleteChildren();
  }

  // ---------- loop ----------

  function step() {
    if (!ok(UI.page)) {
      if (board.key || HOVER.items) itemsLeft(true);
      UI.page = findPage();
      if (!ok(UI.page)) return false;
      UI.screen = UI.page.FindChildTraverse("ScoreboardScreen");
      UI.scoreboard = UI.page.FindChildTraverse("Scoreboard");
      UI.graphs = UI.page.FindChildTraverse("Graphs");
    }
    if (board.hooked !== UI.page) {
      board.hooked = UI.page;
      // A screen pick (live: the index, 3 = Scoreboard) is a page event, not an unhandled one.
      $.RegisterEventHandler("CitadelPostGameSelectScreenIndex", UI.page, () => { if (!stopped) wake(SCREEN_WAKE_MS); });
    }
    if (!ok(UI.scoreboard) || !ok(UI.graphs) || !ok(UI.screen)) return false;
    if (!UI.page.BHasClass("PageVisible")) {
      footOff();
      endTagOn(false);
      itemsLeft(); // closed with the mouse on an item: no onmouseout comes
      if (board.loadingSince) { board.loadingSince = 0; progressHide(); }
      // Closed with the mouse on the lead graph: no onmouseout comes, so the final numbers come back here.
      if (board.hoverCol >= 0) restoreFinal();
      // Closed while the graphs are read: a hidden graph reads nothing, so the scan would finish with no values and the same
      // match never scans again. Drop the board; the next show rebuilds and rereads it.
      if (board.key && board.scanning && board.scanning === board.gen) {
        log("scan: the page closed before the graphs were read; read again on the next show");
        teardown();
        board.key = "";
      }
      return false;
    }
    fitBoard();
    const focused = UI.screen.BHasClass("Focused");
    if (!focused && board.focused) board.blurAt = Date.now();
    board.focused = focused;
    if (!focused && HOVER.items) unhoverItems(HOVER.items, true);
    const shown = focused && ok(UI.frame) && UI.frame.BHasClass("NSOn");
    if (shown) footOn(); else footOff();
    endTagOn(shown);
    if (!focused && board.hoverCol >= 0) restoreFinal();
    if (board.key && focused && !board.introShown) playIntro();
    if (board.key && !focused && board.introShown && Date.now() - board.blurAt >= INTRO_RESET_MS) resetIntro();
    // A graph tooltip shown off the Graphs screen is left over (the carousel moved while the mouse was on the graph; or an interrupted
    // scan): hide it the stock way. On the Graphs screen the stock owns it.
    if (ok(UI.tip) && board.scanning !== board.gen && UI.tip.BHasClass(TIP_SHOWN)) {
      const graphsShown = ok(UI.graphs.GetParent()) && UI.graphs.GetParent().BHasClass("Focused");
      if (!graphsShown) hideTip();
    }
    const again = board.rescan;
    if (again && (again.gen !== board.gen || (!board.scanning && Date.now() >= again.at))) {
      board.rescan = null;
      if (again.gen === board.gen) scan(again.m, again.attempt);
    }
    // Item icons can arrive after the build: one column is recounted per check.
    if (board.key) recountItems();
    // Steady state: the first row's bound label still reads what the board was built from. Rows are reused across matches, so
    // panel identity is not enough.
    if (board.key && ok(board.bound) && String(board.bound.text) === board.sig) { retryItems(); return true; }
    const match = readMatch();
    if (!match) { loading(); return true; }
    board.bound = match.teams[0].rows[0].row.FindChild("NSBinds").FindChild("NSBind");
    board.sig = String(board.bound.text);
    const key = matchKey(match);
    if (key === board.key) { if (board.loadingSince) { board.loadingSince = 0; progressHide(); } retryItems(); return true; }
    board.key = key;
    board.loadingSince = 0;
    build(match);
    return true;
  }

  function tick() {
    if (stopped) return;
    if (!ok(ctx)) {
      try { ctx.NSStop(); } catch (e) { stopped = true; }
      return;
    }
    try {
      step();
    } catch (e) {
      logOnce(`tick:${e}`, `tick failed: ${e}`);
    }
    const token = ++board.loop;
    $.Schedule(Date.now() < board.burstUntil ? BURST_S : FLOOR_S, () => { if (token === board.loop) tick(); });
  }

  // An event checks at once and then every BURST_S for ms; a pending check is superseded.
  function wake(ms) {
    board.burstUntil = Math.max(board.burstUntil, Date.now() + ms);
    tick();
  }

  bindUI();
  // Ctrl+Shift+F8 (BREAKDOWN_KEY), bound once here. Observer HUD's ability path owns Ctrl+Shift+F9 and F11 (another pak, never this one).
  bindBreakdownKey();
  log("board loaded");
  // Arrives about 0.5 s after citadel_match_details, also while the page is hidden (live P4).
  matchListener = $.RegisterForUnhandledEvent("CitadelMatchDetailsUpdated", () => {
    if (stopped) return;
    // Stock item data can land after the first read: a bad read gets another go at once (retry count reset).
    if (ITEMS.bad && ITEMS.gen === board.gen) { ITEMS.tries = 0; ITEMS.suspect = true; ITEMS.at = 0; }
    wake(MATCH_WAKE_MS);
  });
  wake(MATCH_WAKE_MS); // the page layout loads for a match
})();

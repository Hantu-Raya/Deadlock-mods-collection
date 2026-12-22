// Fixtures for the board checks: a stock post-game page with a match on it, and helpers to drive it.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { MockPanel, createPanoramaHarness, createVmContext, runInVm } = require("../../scripts/hp-colors-panorama-test-adapter.js");
const { read, parseLayout, enUS, itemTooltip, ITEM_LOC, script, lastRun, WORLDS, instantiate, loadInto, findAll,
  MODULE } = require("./harness.js");

// ---------------------------------------------------------------- post-game board (dashboard context)
// The board runs in the dashboard, in the post-game page override: pg_loader.js in CitadelPostGameNew
// loads pg_board.xml (and pg_board.js) into #NSHost in #ScoreboardScreen. The engine side is modelled
// from live (client 6819, 2026-10-25; ENGINE.md "Post-game page"):
//  - the page layout loads on the first citadel_match_details; CitadelMatchDetailsUpdated arrives as an
//    unhandled event about 0.5 s later, and CitadelPostGameSelectScreenIndex as a page event when a
//    screen is picked; the dashboard sets PageVisible on the shown page;
//  - C++ clones the scoreboard rows (six players and a TotalsRow per team) and reuses them when the
//    next match opens; a label's {i:...}/{s:...} parts resolve from the row's (or page's) dialog
//    variables in the same frame, integers comma-formatted;
//  - the graph's columns are not modelled (no scan here; verify-postgame-live.js covers it live).
//
// How the board can fail, each with a check below:
//  1. it polls while nobody looks at the page (cost while hidden) or too often while shown;
//  2. it misses the match (an event before the page shows, a load without an event) or builds twice;
//  3. a reused row set keeps the old match on screen;
//  4. a layout reload leaves two loops or two match listeners;
//  5. the entrance replays late when the Scoreboard screen is picked.
const PG = {
  page: parseLayout(read("panorama/layout/post_game/citadel_db_page_post_game_new.xml")),
  board: parseLayout(read("panorama/layout/detailed_postgame/pg_board.xml")),
  column: parseLayout(read("panorama/layout/detailed_postgame/pg_column.xml"))
};
const PG_SCREENS = ["Team1Screen", "Team2Screen", "ScoreboardScreen", "GraphsScreen"];
const PG_HEROES = [[1, 2, 3, 4, 6, 7], [8, 10, 11, 12, 13, 14]];
const PG_STATS = ["net_worth", "player_kills", "player_deaths", "player_assists", "player_dmg", "obj_dmg", "player_healing",
  "player_healing_healing", "player_healing_barriering"]; // the last two: the scoreboard's healing split (SUPPORT)
function pgMatch(id, { swap = false, win = 1 } = {}) {
  const teams = PG_HEROES.map((heroes, t) => heroes.map((hero, k) => ({
    hero: swap ? PG_HEROES[1 - t][k] : hero, account: String(100000 + (id % 1000) * 20 + t * 6 + k),
    net_worth: 20000 + 1000 * k + 77 * t + (id % 97), player_kills: k + t, player_deaths: 6 - k, player_assists: 10 + k,
    player_dmg: 15000 + 500 * k, obj_dmg: 3000 + 100 * k, player_healing: 2000 + 50 * k,
    player_healing_healing: 2000 - 50 * k, player_healing_barriering: 100 * k
  })));
  return { id: String(id), minutes: 31, seconds: 7, win, teams };
}
// A label text as the engine resolves it: every {s:key} / {i:key} part from the nearest ancestor that
// has the dialog variable; an unresolved part stays as written.
function bindAll(label, value) {
  let literal = String(value);
  Object.defineProperty(label, "__text", { configurable: true, enumerable: false,
    get: () => literal.replace(/\{([si]):(\w+)\}/g, (all, kind, key) => {
      let owner = label.parent;
      while (owner && !(owner.__dialog && key in owner.__dialog)) owner = owner.parent;
      if (!owner) return all;
      return kind === "i" ? enUS(Number(owner.__dialog[key])) : String(owner.__dialog[key]);
    }),
    set: (next) => { literal = String(next); } });
  return label;
}
// graph (optional): the stock graph's 40 columns and its tooltip in team mode, as live (client 6819):
// hovering a column through DispatchPanelEvent shows PostGameGraphTooltip under the dashboard root with
// "m:ss | <team> | <souls> | (<pct>%) | <team> | ... | <total>", Archmother (team 2) first. Live
// (demo 121685912) the last column read 171,451 against a totals row of 171,452.
function boardWorld({ visible = true, graph = null, names = true, disk = null, offline = false, api = {} } = {}) {
  const harness = createPanoramaHarness({ now: 7000000, rootWidth: 1600, rootHeight: 900 });
  lastRun.logs = harness.logs;
  const bus = [];
  let nextId = 1;
  const dollar = (panel) => ({
    GetContextPanel: () => panel,
    CreatePanel: (type, parent, id, props = {}) => {
      const created = new MockPanel(type, parent, id);
      for (const [key, value] of Object.entries(props)) {
        if (key === "class") created.classes = String(value).split(/\s+/).filter(Boolean);
        else if (key === "text") bindAll(created, value);
        else created.attributes[key] = String(value);
      }
      // The engine's CitadelUserName makes one Label with the account's name (live).
      if (names && type === "CitadelUserName" && props.accountid) new MockPanel("Label", created, "").__text = `Persona ${props.accountid}`;
      return created;
    },
    Schedule: (delay, fn) => harness.scheduler.schedule(delay, () => { frameCheck(); fn(); }),
    RegisterForUnhandledEvent: (name, fn) => { bus.push({ id: nextId, name, fn }); return nextId++; },
    UnregisterForUnhandledEvent: (name, id) => {
      const index = bus.findIndex((entry) => entry.id === id);
      if (index >= 0) bus.splice(index, 1);
    },
    // A key registered again replaces its handler (docs/research/shortcut_RE.md, probe 2026-12-04).
    RegisterKeyBind: (context, key, fn) => { (harness.keys = harness.keys || {})[key] = fn; },
    // Panel event handlers add up (a reloaded script's old handler stays registered).
    RegisterEventHandler: (name, target, fn) => {
      target.__handlers = target.__handlers || {};
      (target.__handlers[name] = target.__handlers[name] || []).push(fn);
    },
    DispatchEvent: (name, ...args) => {
      if (name === "ClientUI_FireOutput") fired.push(String(args[0]));
      if (name === "DispatchPanelEvent" && args[0] && args[0].paneltype === "CitadelModIcon") { itemTip.hover(args[0], args[1]); return true; }
      if (graph && name === "DispatchPanelEvent" && args[1] === "onmouseover") showTip(args[0]);
      // The native column mouseout hides the tooltip: TooltipVisible off (client.dll 6821 0x181a98620).
      if (graph && name === "DispatchPanelEvent" && args[1] === "onmouseout" && tip && graphCanvas && graphCanvas.children.includes(args[0])) tip.classes.delete("TooltipVisible");
      if (name === "ExternalBrowserGoToURL") copy.urls.push(args[0]);
      if (name === "CitadelPostGameCopyMatchID") { if (copy.stockThrows) throw new Error("Event arguments could not be parsed"); copy.stock.push(args[0]); }
      if (name === "TextEntryCopyToClipboard") copy.entry.push({ text: String(args[0].text), selected: !!args[0].allSelected, focused: !!args[0].focused });
      if (graph && graph.lanes && name === "CitadelMatchDetailsGraphClickPlayer") showLane(args[0], args[1]);
      if (graph && graph.timeline && name === "CitadelGraphShowAsTeam") gstate.change({ team: !!args[1] });
      if (graph && graph.timeline && name === "CitadelMatchDetailsGraphClickPlayer") gstate.change({ pick: Number(args[1]) });
      return true;
    },
    Localize: (token) => ({ "#Citadel_Team1_Name": "Hidden King", "#Citadel_Team2_Name": "Archmother", ...ITEM_LOC })[token] || token,
    Msg: (message) => harness.logs.push(String(message))
  });
  const runIn = (panel, files) => {
    const context = createVmContext(harness, { globals: { $: dollar(panel) } });
    for (const [name, source] of files) runInVm(source, context, name);
    return context;
  };
  MockPanel.prototype.BLoadLayout = function (file) {
    if (file === "file://{resources}/layout/detailed_postgame/pg_board.xml") {
      loadInto(this, PG.board);
      Object.assign(this, { actuallayoutwidth: 1920, actualuiscale_x: 1 }); // a 16:9 page, as the engine reports it (the fit check sets others)
      runIn(this, [["pg_damage_icons.js", script("pg_damage_icons.js")], ["pg_item_icons.js", script("pg_item_icons.js")], ["pg_board.js", script("pg_board.js")]]);
      return true;
    }
    if (file === "file://{resources}/layout/detailed_postgame/pg_column.xml") {
      loadInto(this, PG.column);
      return true;
    }
    return false;
  };
  const dash = new MockPanel("CitadelDashboardRoot", { operationCounts: harness.operationCounts, findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts, eventSetCounter: harness.eventSetCounter });
  dash.__web = { disk: disk || {}, offline, harness, api };
  const itemTip = itemTooltip(dash, harness);
  WORLDS.push(dash);
  const page = instantiate(PG.page, dash);
  if (visible) page.AddClass("PageVisible");
  const scoreboard = page.FindChildTraverse("Scoreboard");
  // Graph model: columns under MatchDetailsGraphs#Graphs, one tooltip panel created on the first hover.
  // Stock tooltip_base (6821): .TooltipContainer { opacity: 0 } and .TooltipVisible { opacity: 1 }; the
  // native show adds TooltipVisible, the native hide removes it. An inline opacity beats both rules.
  const tipLog = { opaqueFrames: 0, shows: 0 };
  const copy = { stock: [], entry: [], stockThrows: false, urls: [] };
  let tip = null;
  // Timeline mock (graph.timeline): what the stock graph shows (type, team mode, picked button), and the
  // tooltip each graph gives at column c, shaped like citadel_tooltip_graph_playernetworth.xml (6864 probe).
  // graph.timeline(player, f, key) -> the player's value at fraction f (default: the final value * f, healing
  // without barrier ending at 90 %). Buttons are PlayerButton<k+1> = the k-th player, team 1 first.
  const gstate = {
    shown: { type: 0, team: true, pick: 1 }, want: null, wait: 0, typeOf: {},
    change(part) {
      const want = Object.assign({}, this.want || this.shown, part);
      if (JSON.stringify(want) === JSON.stringify(this.want || this.shown)) return; // the same pick again changes nothing
      this.want = want;
      this.wait = graph.lag || 0;
      if (!this.wait) { this.shown = this.want; this.want = null; }
    },
    frame() {
      if (this.want && --this.wait <= 0) { this.shown = this.want; this.want = null; }
    }
  };
  const statKey = { souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg", heal: "player_healing" };
  const valueAt = (p, f, key) => {
    if (graph.timeline !== true) return graph.timeline(p, f, key);
    const end = key === "heal" ? Math.round(p[statKey.heal] * 0.9) : p[statKey[key]];
    return Math.round(end * f);
  };
  // Live 6864 (match 121685912): buttons 4 and 7, 8 and 11 had the same colour; so do players 3 and 6, 7 and 10 here.
  const playerColor = (k) => `#${(0x30 + 16 * ({ 6: 3, 10: 7 }[k] ?? k)).toString(16)}4B85FF`.toUpperCase();
  // Damage from Players: 5,000 plus 2,000 a death at the end, growing evenly.
  const mockTaken = (p, f) => Math.round((5000 + 2000 * p.player_deaths) * f);
  // Souls by Source: kill souls follow the kills (300 a kill), the sources add up to all but ~3 % of the souls
  // (live 121685912: 21,408 of 22,095), the rest from haunts.
  const mockSources = (p, f) => {
    const souls = valueAt(p, f, "souls");
    const kills = Math.min(300 * valueAt(p, f, "kills"), Math.round(souls * 0.3));
    return [["Troopers", Math.round(souls * 0.6)], ["Enemy Kills", kills], ["Haunts", Math.round(souls * 0.97) - Math.round(souls * 0.6) - kills]];
  };
  const timelineTip = (c, count) => {
    const f = (c + 1) / count;
    const t = Math.round(f * graph.duration);
    const players = shownMatch ? shownMatch.teams.flat() : [];
    const row = (cls) => { const r = new MockPanel("Panel", tip, ""); r.classes.add("Row"); for (const k of cls) r.classes.add(k); return r; };
    const label = (parent, cls, text) => { const l = new MockPanel("Label", parent, ""); if (cls) l.classes.add(cls); l.__text = text; return l; };
    label(row(["MatchTime"]), "", `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    const general = { "Souls Collected": "souls", Kills: "kills", Deaths: "deaths", Healing: "heal" }[gstate.typeOf[gstate.shown.type]];
    let named = [];
    if (general) {
      const vals = players.map((p, k) => ({ k, hero: p.hero, v: valueAt(p, f, general) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v);
      const sum = vals.reduce((s, x) => s + x.v, 0);
      for (const x of vals) {
        const r = row([]);
        // Live (6864 probe2): the row's hero image has no heroid; its colour bar carries the player's colour.
        new MockPanel("Panel", r, "ColorBar").style.backgroundColor = playerColor(x.k);
        new MockPanel("CitadelHeroImage", r, "HeroImage").heroid = graph.rowHeroIds ? x.hero : 0;
        label(r, "ValueLabel", enUS(x.v));
        label(r, "PctLabel", `${Math.round(100 * x.v / sum)}%`);
      }
      label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(sum));
      return;
    }
    const type = gstate.typeOf[gstate.shown.type];
    // graph.drift: once, a hover on column `col` or later (not the last) with button `pick` picked switches the pick to `to`
    // (live 2026-11-23: the last columns of hero 12's damage read hero 86's).
    const d = graph.drift;
    if (d && !d.done && type === d.type && gstate.shown.pick === d.pick && c >= d.col && c < count - 1) { d.done = true; gstate.shown = Object.assign({}, gstate.shown, { pick: d.to }); }
    const p = players[gstate.shown.pick - 1];
    if (!p) return;
    if (type === "Souls by Source") {
      named = mockSources(p, f);
    } else if (type === "Damage Dealt by Type") {
      // gun, headshots, melee and one ability: adds up to the player damage, as live
      const dmg = valueAt(p, f, "pdmg");
      const gun = Math.round(dmg * 0.4), crit = Math.round(dmg * 0.1), melee = Math.round(dmg * 0.1);
      named = [["Gun Damage", gun], ["Gun Damage - Crit", crit], ["Melee", melee], ["Singularity", dmg - gun - crit - melee]];
    } else if (type === "Damage from Players") {
      // one nameless row per enemy hero (live: hero images only), then the total
      const taken = mockTaken(p, f);
      const parts = [Math.round(taken * 0.5), Math.round(taken * 0.3)];
      parts.push(taken - parts[0] - parts[1]);
      for (const x of parts.filter((x) => x > 0)) {
        const r = row([]);
        new MockPanel("CitadelHeroImage", r, "HeroImage").heroid = 0;
        label(r, "ValueLabel", enUS(x));
        label(r, "PctLabel", `${Math.round(100 * x / taken)}%`);
      }
      label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(taken));
      return;
    } else if (type === "Healing by Type") {
      const heal = valueAt(p, f, "heal");
      named = [["Melee Lifesteal", Math.round(heal * 0.6)], ["Restorative Shot", heal - Math.round(heal * 0.6)]];
    } else if (type === "Damage Breakdown") {
      named = [["Troopers", Math.round(valueAt(p, f, "pdmg") * 1.5)], ["Enemy Players", valueAt(p, f, "pdmg")], ["Objectives", valueAt(p, f, "odmg")]];
    }
    named = named.filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]);
    const sum = named.reduce((s, [, x]) => s + x, 0);
    for (const [name, x] of named) {
      const r = row(["LabelRow"]);
      new MockPanel("Panel", r, "ColorBar");
      label(r, "ValueName", name);
      label(r, "ValueLabel", enUS(x));
      label(r, "PctLabel", `(${Math.round(100 * x / sum)}%)`);
    }
    label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(sum));
  };
  const showTip = (col) => {
    const cols = graphCanvas ? graphCanvas.children : [];
    const c = cols.indexOf(col);
    if (c < 0) return;
    if (!tip) { tip = new MockPanel("CitadelTooltipGraphPlayerNetWorth", dash, "PostGameGraphTooltip"); tip.classes.add("TooltipContainer"); }
    tip.visible = true;
    tip.classes.add("TooltipVisible");
    tipLog.shows++;
    for (const kid of tip.children.slice()) kid.DeleteAsync();
    if (graph.timeline && !(gstate.shown.type === 0 && gstate.shown.team)) { timelineTip(c, cols.length); return; }
    const f = (c + 1) / cols.length;
    const t = Math.round(f * graph.duration);
    // graph.values(f) -> [team 1, team 2] souls at fraction f (default: straight lines to the totals).
    const [a, b] = graph.values ? graph.values(f) : [Math.round(graph.souls[0] * f), Math.round(graph.souls[1] * f)];
    const label = (text) => { new MockPanel("Label", tip, "").__text = text; };
    label(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    // graph.tipNames = [team 2 row, team 1 row] (default the stock team names).
    const [n2, n1] = graph.tipNames || ["Archmother", "Hidden King"];
    for (const [name, v] of [[n2, b], [n1, a]]) {
      label(name);
      label(enUS(v));
      label(`(${Math.round(100 * v / (a + b))}%)`);
    }
    label(enUS(a + b));
  };
  // Lane Stats (graph type 12): picking a player shows that player's lane (three lanes, by button);
  // graph.lanes[lane] = [[team 1 tier 1 falls, team 2 tier 1 falls], [tier 2], [barracks]] in seconds, -1 = stands.
  // The stock page is viewer-relative (seen 2026-11-13, client 6861): graph.left = the team number on the left
  // (default 1; 2 = team 2 left, the labels mirror with it). graph.sides = what tells the script which side
  // that is: "lane" (default; hero images in #LeftPlayers / #RightPlayers), "button" (only the PlayerButton<n>
  // heroids under #TeamCtnLeft / #TeamCtnRight) or "none" (no hero ids anywhere).
  let shownMatch = null;
  const showSides = (graphs, n, li) => {
    const left = graph.left || 1;
    const sides = graph.sides || "lane";
    for (const id of ["LeftPlayers", "RightPlayers"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    const lp = new MockPanel("Panel", graphs, "LeftPlayers");
    const rp = new MockPanel("Panel", graphs, "RightPlayers");
    if (!shownMatch || sides !== "lane") return;
    [[lp, left - 1], [rp, 2 - left]].forEach(([ctn, t]) => {
      for (const k of [li % 3, li % 3 + 3]) {
        const snippet = new MockPanel("Panel", ctn, "");
        const image = new MockPanel("CitadelHeroImage", snippet, "HeroImage");
        image.heroid = shownMatch.teams[t][k].hero;
      }
    });
  };
  // "button": the stock graph buttons sit under #TeamCtnLeft / #TeamCtnRight with their hero ids, from the fill on.
  const showButtons = (graphs, m) => {
    if ((graph.sides || "lane") !== "button") return;
    for (const id of ["TeamCtnLeft", "TeamCtnRight"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    const cl = new MockPanel("Panel", graphs, "TeamCtnLeft");
    const cr = new MockPanel("Panel", graphs, "TeamCtnRight");
    m.teams.flat().forEach((p, k) => {
      const team = Math.floor(k / m.teams[0].length) + 1;
      const wrap = new MockPanel("Panel", team === (graph.left || 1) ? cl : cr, "");
      const button = new MockPanel("Button", wrap, `PlayerButton${k + 1}`);
      new MockPanel("CitadelHeroImage", button, "HeroImage").heroid = p.hero;
      // The player's colour swatch (live 6864: #PlayerColor with an inline background-color, as the tooltip's #ColorBar).
      new MockPanel("Panel", button, "PlayerColor").style.backgroundColor = playerColor(k);
    });
  };
  const showLane = (graphs, n) => {
    const li = (Number(n) - 1) % graph.lanes.length;
    const lane = graph.lanes[li];
    const mmss = (t) => (t < 0 ? "-" : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    for (const id of ["LaneStatTier1", "LaneStatTier2", "LaneStatBarracks", "LaneStatKills", "LaneStatNetWorth"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    showSides(graphs, n, li);
    const [lt, rt] = graph.left === 2 ? [1, 0] : [0, 1];
    ["LaneStatTier1", "LaneStatTier2", "LaneStatBarracks"].forEach((id, i) => {
      const panel = new MockPanel("Panel", graphs, id);
      for (const text of [mmss(lane[i][lt]), id, mmss(lane[i][rt])]) { const l = new MockPanel("Label", panel, ""); l.text = text; }
    });
    for (const id of ["LaneStatKills", "LaneStatNetWorth"]) { const l = new MockPanel("Label", new MockPanel("Panel", graphs, id), ""); l.text = `${id} ${n}`; }
  };
  // A frame boundary while the scan runs: the tooltip must not be drawn (user report 2026-10-25).
  let scanning = false;
  const frameCheck = () => {
    gstate.frame();
    const has = (prefix) => harness.logs.some((l) => l.startsWith(prefix));
    // The scan, then the stat timeline, hover the graph; neither may draw the tooltip.
    scanning = has("[DPS] board shown") && (!has("[DPS] scan done") || (has("[DPS] timeline: ") && !has("[DPS] timeline done")));
    if (scanning && tipDrawn()) tipLog.opaqueFrames++;
  };
  // What the player sees: the inline opacity if one was written, else the stock classes.
  const tipDrawn = () => !!tip && tip.visible && (tip.style.opacity !== undefined && tip.style.opacity !== null && String(tip.style.opacity) !== ""
    ? String(tip.style.opacity) !== "0" : tip.classes.has("TooltipVisible"));
  let graphCanvas = null;
  if (graph) {
    graphCanvas = new MockPanel("Panel", page.FindChildTraverse("Graphs"), "Graph");
    for (let i = 0; i < 40; i++) new MockPanel("Panel", graphCanvas, "");
  }
  if (graph && graph.timeline) {
    // The type dropdown (live 6864 order and ids unless graph.typeIds renames them: label -> id) and its
    // section headers (no id). SetSelected switches the shown graph graph.lag frames later (0: at once).
    const graphs = page.FindChildTraverse("Graphs");
    const dd = new MockPanel("DropDown", graphs, "TypeDropDown");
    const ids = Object.assign({ "Souls Collected": 0, "Souls per Minute": 3, Kills: 1, Deaths: 2, Healing: 6, "Lane Stats": 12,
      "Souls by Source": 4, "Damage Breakdown": 5, "Damage Dealt by Type": 7, "Healing by Type": 8, "Damage to Players": 10,
      "Damage from Players": 11 }, graph.typeIds || {});
    for (const [label, id] of [["General", null]].concat(Object.entries(ids))) new MockPanel("Label", dd, id === null ? "" : `type_${id}`).__text = label;
    dd.SetSelected = function (id) { this.selected = this.FindChildTraverse(id); gstate.change({ type: Number(String(id).replace("type_", "")) }); };
    gstate.typeOf = Object.fromEntries(Object.entries(ids).map(([label, id]) => [id, label]));
  }
  // The stock rows, cloned once by C++ and reused for the next match.
  const fill = (m) => {
    shownMatch = m;
    if (graph) showButtons(page.FindChildTraverse("Graphs"), m);
    page.__dialog = { match_id: m.id, match_minutes: m.minutes, match_seconds: String(m.seconds).padStart(2, "0") };
    if (!scoreboard.children.length) {
      // Stock CSS (6819): .ScoreboardScrollContainer { overflow: scroll squish; transform: translateY(80px); }
      const inner = new MockPanel("Panel", scoreboard, "");
      inner.classes.add("ScoreboardScrollContainer");
      new MockPanel("Panel", inner, "MatchInfoContainer");
      for (const t of [1, 2]) {
        const team = new MockPanel("Panel", inner, `Team${t}`);
        new MockPanel("Panel", team, "TeamTableHeader");
        const players = new MockPanel("Panel", team, "TeamPlayers");
        for (let k = 0; k < 7; k++) {
          const row = new MockPanel("Panel", players, "");
          // Stock: the first row child is .CommendContainer with #CommendPlayerButton.
          const commend = new MockPanel("Panel", row, "");
          commend.classes.add("CommendContainer");
          new MockPanel("Button", commend, "CommendPlayerButton");
          new MockPanel("Panel", commend, "LocalPlayerIdentifier"); // stock caret on your own card
          new MockPanel("Panel", row, "StatCells");
          const main = new MockPanel("Panel", row, "PlayerInfo");
          if (k === 6) { row.classes.add("TotalsRow"); continue; }
          new MockPanel("Label", new MockPanel("CitadelUserName", main, "PlayerName"), "");
          const items = new MockPanel("Panel", main, "ItemsContainer");
          new MockPanel("Button", main, "CopyBuildButton"); // stock "Create Build", the row's last child
          for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items, "");
        }
      }
    }
    for (const t of [1, 2]) {
      const team = scoreboard.FindChildTraverse(`Team${t}`);
      if (m.win === t) team.classes.add("IsWinningTeam");
      else team.classes.delete("IsWinningTeam");
      const rows = team.FindChildTraverse("TeamPlayers").children;
      const players = m.teams[t - 1];
      players.forEach((p, k) => {
        rows[k].__dialog = Object.assign({ hero_id: p.hero }, Object.fromEntries(PG_STATS.map((key) => [key, p[key]])));
        const name = rows[k].FindChildTraverse("PlayerName");
        name.accountid = p.account;
        // p.items: the final items' names, in the stock icon order (the item tooltip mock shows them).
        rows[k].FindChildTraverse("ItemsContainer").children.forEach((icon, i) => {
          icon.__itemName = (p.items || [])[i] || "";
          if (icon.__itemName) icon.classes.add("isWeapon"); else icon.classes.delete("isWeapon"); // stock: an empty slot has no category
          if (!icon.FindChild("modIconContainer")) new MockPanel("Panel", icon, "modIconContainer"); // stock: its children overlap
        });
        name.children[0].__text = `Persona ${p.account}`;
      });
      rows[6].__dialog = Object.assign({ hero_id: 0 }, Object.fromEntries(PG_STATS.map((key) => [key, players.reduce((s, p) => s + p[key], 0)])));
    }
  };
  const fire = (name, ...args) => { for (const entry of bus.slice()) if (entry.name === name) entry.fn(...args); };
  const pageEvent = (name, ...args) => { for (const fn of ((page.__handlers || {})[name] || []).slice()) fn(...args); };
  // The carousel focuses the picked screen, then the page gets the screen index (live: 3 = Scoreboard).
  const selectScreen = (id) => {
    for (const screen of PG_SCREENS) page.FindChildTraverse(screen).classes[screen === id ? "add" : "delete"]("Focused");
    pageEvent("CitadelPostGameSelectScreenIndex", PG_SCREENS.indexOf(id) + 1);
  };
  const boardHost = () => page.FindChildTraverse("ScoreboardScreen").FindChild("NSHost");
  const shown = () => harness.logs.filter((line) => line.startsWith("[DPS] board shown")).length;
  const columns = () => findAll(scoreboard, "Panel").filter((p) => p.valid && (p.classes.has("NSColumnTeam1") || p.classes.has("NSColumnTeam2")));
  return { harness, page, scoreboard, bus, fill, fire, selectScreen, boardHost, shown, columns, tipLog, itemTip, web: dash.__web,
    tip: () => tip, tipDrawn, copy,
    // The player's own mouse on graph column c, and leaving it: the stock column events.
    userHover: (c) => showTip(graphCanvas.children[c]),
    userLeave: () => { if (tip) tip.classes.delete("TooltipVisible"); },
    boot: () => runIn(page, [["pg_loader.js", script("pg_loader.js")]]),
    reload: () => runIn(boardHost(), [["pg_damage_icons.js", script("pg_damage_icons.js")], ["pg_item_icons.js", script("pg_item_icons.js")], ["pg_board.js", script("pg_board.js")]]),
    dash,
    advance: (ms) => harness.scheduler.runFor(ms, 1e6),
    text: (id) => boardHost().FindChildTraverse(id).__text };
}

const present = (w, m) => { w.fill(m); w.fire("CitadelMatchDetailsUpdated", m.id); w.advance(300); };
const noBoardErrors = (w) => !w.harness.logs.some((line) => /tick failed/i.test(line));

const SHIPPED = (() => {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(path.join(MODULE, "panorama"), full).replace(/\\/g, "/"));
    }
  };
  walk(path.join(MODULE, "panorama"));
  return out.sort();
})();

// Stat timeline (user 2026-11-23): hovering the lead graph shows the board at that graph column. The mock
// tooltips follow the live 6864 probe (detailed_postgame/live/20261123-graph-probe-6864.log): general graphs list every player
// by colour bar only (0 left out; 20261123-tooltip-rows-probe-6864.log), Souls by Source and Damage Breakdown are per picked button.
// world: items (p, k) => sets p.items (the icons' names), api (m) => deadlock-api's matches, apiDown.
function timelineWorld(extra = {}, world = {}) {
  const m = pgMatch(121685912);
  if (world.items) m.teams.flat().forEach(world.items);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const duration = m.minutes * 60 + m.seconds;
  const w = boardWorld({ graph: Object.assign({ duration, souls: totals, timeline: true, sides: "button", lag: 1,
    // other ids than the live ones: the board must find each graph by its dropdown label
    typeIds: { Kills: 21, Deaths: 22, Healing: 23, "Souls by Source": 24, "Damage Breakdown": 25, "Healing by Type": 26 } }, extra), api: world.api ? world.api(m) : {} });
  if (world.apiDown) w.web.apiDown = true;
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const players = m.teams.flat();
  const cols = w.columns();
  const cell = (k, key) => {
    const box = findAll(cols[k], "Panel").find((p) => p.classes.has(`NSCell_${key}`));
    return { box, text: box.children[0].__text };
  };
  const strips = () => w.boardHost().FindChildTraverse("NSGraphStrips").children;
  const timeAt = (c) => Math.round(((c + 1) / 40) * duration);
  const clockOf = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  const srcNames = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSSrc") && !p.classes.has("NSOff"))
    .map((p) => p.children[1].__text);
  return { m, w, players, cols, cell, strips, timeAt, clockOf, srcNames, duration };
}

module.exports = { pgMatch, boardWorld, bindAll, present, noBoardErrors, timelineWorld, SHIPPED };

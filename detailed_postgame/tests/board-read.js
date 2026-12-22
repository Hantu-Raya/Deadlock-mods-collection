// The board reads the stock page: building per match, the graph scan, retries, and what it costs.
"use strict";

const assert = require("node:assert/strict");
const { MockPanel } = require("../../scripts/hp-colors-panorama-test-adapter.js");
const { deq, check, enUS, boardCss, results, BUDGET_BOARD, counted, per, total, weighted, reset } = require("./harness.js");
const { pgMatch, boardWorld, noBoardErrors } = require("./board-world.js");

check("board: the scan reads the lead with a totals row a few souls off, and the tooltip is never drawn while it runs", () => {
  const m = pgMatch(121685912);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  // Live (demo 121685912): the graph's last column was 1 soul under the Sapphire totals row.
  const w = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls: [totals[0], totals[1] - 1] } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "scan finished");
  const series = w.harness.logs.filter((l) => l.startsWith("[DPS] data series + "));
  assert.ok(series.length >= 30, `lead points: ${series.length}`);
  assert.ok(w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn"), "lead graph shown");
  assert.ok(w.tipLog.shows > 0, "the scan hovered the graph");
  assert.equal(w.tipLog.opaqueFrames, 0, "tooltip drawn during the scan");
  // How it failed (user report 2026-10-29): the board wrote the tooltip's inline opacity ("1" on the Graphs
  // screen), which beats the stock .TooltipContainer opacity 0, so the contents stayed drawn after the mouse
  // left the graph; and the scan's synthetic hover was never closed. The board must never write it.
  const opacityWrites = () => (w.tip().__styleWrites || []).filter((x) => x.property === "opacity");
  deq(opacityWrites(), [], "no inline opacity on the stock tooltip");
  assert.ok(!w.tipDrawn(), "nothing drawn after the scan");
  // The Graphs screen without a hover shows nothing; a hover shows it, leaving the graph hides it.
  w.selectScreen("GraphsScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "Graphs screen, no hover: no tooltip");
  w.userHover(12);
  w.advance(1500);
  assert.ok(w.tipDrawn(), "hovering a column shows it (the board leaves the stock alone)");
  w.userLeave();
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "leaving the graph hides it");
  // A hover left open when the carousel moves (user report 2026-10-26) is hidden off the Graphs screen.
  w.userHover(30);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "hidden over the scoreboard");
  w.selectScreen("GraphsScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "and not back without a hover");
  w.userHover(5);
  w.advance(1500);
  assert.ok(w.tipDrawn(), "a new hover still shows it");
  deq(opacityWrites(), [], "still no inline opacity");
});

check("board: the Play Again flame is put back even when the board cannot load", () => {
  const w = boardWorld();
  const fx = w.page.FindChildTraverse("PlayButtonFX");
  assert.ok(fx, "the page has #PlayButtonFX");
  const movies = [];
  fx.SetMovie = (src) => movies.push(src);
  fx.Play = () => movies.push("play");
  const load = MockPanel.prototype.BLoadLayout;
  MockPanel.prototype.BLoadLayout = () => false; // the board layout fails to load
  try {
    w.boot();
    w.advance(1000);
  } finally {
    MockPanel.prototype.BLoadLayout = load;
  }
  deq(movies, ["file://{resources}/videos/pick_screen/play_btn_grn_flame.webm", "play"], "the flame plays");
});

check("board: builds when the match loads, again for the next match on the reused rows, never twice for one", () => {
  const w = boardWorld();
  w.boot();
  w.advance(2000);
  // No rows yet: the indeterminate LOADING MATCH bar.
  assert.ok(w.boardHost().BHasClass("NSBusy") && w.boardHost().FindChildTraverse("NSProgress").BHasClass("NSIndeterminate"), "loading bar");
  assert.equal(w.shown(), 0);
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(300);
  assert.equal(w.shown(), 1, "built within 0.3 s of the match event");
  assert.equal(w.text("NSMatch"), `MATCH ${a.id}`);
  assert.equal(w.columns().length, 12);
  // Exact values through the bound label (stock rows show "21k").
  const first = w.columns()[0].FindChildrenWithClassTraverse("NSCellValue")[0];
  assert.equal(first.__text, enUS(a.teams[0][0].net_worth));
  // Live 2026-10-25 (user): items in the 3rd and 4th icon rows could not be hovered. The stock scroll
  // container is drawn translateY(80px) below its box, and the scoreboard's box (fit to the untranslated
  // rows) ends 80 px above the drawn rows, so hover never reaches their bottom 80 px. The rows must be laid
  // out where they are drawn, at the same height as before (stock margin 49 + 80 + 1 measured = 130).
  const shift = String(w.scoreboard.children[0].style.transform || "") === "none" ? 0 : 80;
  assert.equal(shift, 0, "the stock scroll container is not translated");
  assert.equal(parseInt(w.scoreboard.style.marginTop, 10) + shift, 129, "the rows stay at the same height");
  w.advance(5000);
  assert.equal(w.shown(), 1, "one build per match");
  // The next match on the same rows (C++ reuses them).
  const b = pgMatch(121880956, { swap: true, win: 2 });
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(300);
  assert.equal(w.shown(), 2);
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`);
  assert.equal(w.columns().length, 12, "the old match's columns are gone");
  // A load that brings no event is still found by the safety check within its second.
  const c = pgMatch(121999999);
  w.fill(c);
  w.advance(1100);
  assert.equal(w.shown(), 3, "found without an event");
  assert.equal(w.text("NSMatch"), `MATCH ${c.id}`);
});

check("board: the next game in the same lobby waits for its own graph; the last game's graph is never drawn", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  // Another game: other souls (thousands apart, as real games are) and another length.
  b.teams[0].forEach((p, k) => { p.net_worth += 2500 + 300 * k; });
  b.minutes = 26;
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const graph = { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]] };
  const w = boardWorld({ graph });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  const eventTimes = (from) => w.harness.logs.slice(from).filter((l) => l.startsWith("[DPS] data events + "))
    .map((l) => JSON.parse(l.slice("[DPS] data events + ".length)).t);
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(30000);
  assert.equal(done().length, 1);
  assert.match(done()[0], /: [1-9]\d* lead points, .* [1-9]\d* objectives$/, "game 1 read");
  // Game 2: its rows, but the Graphs data is still game 1's for a few seconds.
  const from = w.harness.logs.length;
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(4000);
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`, "the rows are game 2's");
  assert.equal(done().length, 1, "no scan settled on game 1's graph");
  assert.ok(w.harness.logs.some((l) => l.includes("the graph is not this match's yet")), "it waits");
  graph.duration = b.minutes * 60 + b.seconds;
  graph.souls = sum(b);
  graph.lanes = [[[400, 900], [-1, -1], [-1, -1]]];
  w.advance(30000);
  assert.equal(done().length, 2, "read once game 2's graph is there");
  assert.match(done()[1], /: [1-9]\d* lead points, .* [1-9]\d* objectives$/, "game 2's lead and objectives");
  const times = eventTimes(from);
  assert.ok(times.includes(400) && times.includes(900) && !times.includes(300), `game 2's objectives only (${times})`);
  assert.ok(w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn"), "lead graph shown");
});

check("board: a graph that never becomes this match's gives no lead, no objectives and no souls by source", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  b.teams[0].forEach((p, k) => { p.net_worth += 2500 + 300 * k; });
  // The same length as game 1: the stale graph's last column sits at game 2's end time.
  b.minutes = a.minutes;
  b.seconds = a.seconds;
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const w = boardWorld({ graph: { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]] } });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(30000);
  assert.equal(done().length, 1);
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(120000);
  assert.equal(done().length, 2, "the retries ran out and the scan settled");
  assert.match(done()[1], /: 0 lead points, 0 souls, 0 lanes, 0 objectives$/, `nothing of game 1 is shown for game 2: ${done()[1]}`);
  assert.ok(w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoSouls"), "no souls by source at all drops the row");
  // While a scan runs the row stays (souls arrive at its end): the build puts it back.
  const before = done().length;
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  assert.equal(done().length, before, "the next scan is still running");
  assert.ok(!w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoSouls"), "the row is back while the next scan runs");
});

check("board: a scan cut short by the next match does not block the graph retry (fix 1)", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  let stall = true; // the tooltip shows the wrong totals: game 1's first scan step waits for a frame
  const graph = { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]],
    values: (f) => (stall ? [1, 1] : [Math.round(graph.souls[0] * f), Math.round(graph.souls[1] * f)]) };
  const w = boardWorld({ graph });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  assert.equal(done().length, 0, "game 1's scan is still running");
  // Game 2 opens while the Graphs page has no columns yet: its scan finds none and waits to retry.
  const canvas = w.page.FindChildTraverse("Graph");
  const kids = canvas.children.slice();
  canvas.children.length = 0;
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(500);
  canvas.children.push(...kids);
  stall = false;
  graph.duration = b.minutes * 60 + b.seconds;
  graph.souls = sum(b);
  w.advance(30000);
  assert.equal(done().length, 1, "the retry ran once the columns came: game 2's scan settled");
});

check("board: the scan only steps through the graph buttons that exist, and a tied end shows no lead pill (fixes 3, 9)", () => {
  const steps = (m) => {
    const souls = m.teams.map((t) => t.reduce((s, p) => s + p.net_worth, 0));
    const w = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls, lanes: [[[300, -1], [-1, -1], [-1, -1]]] } });
    w.boot();
    w.fill(m);
    // A smaller game: the stock page has only as many player rows as players.
    for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(m.teams[t - 1].length, 6 - m.teams[t - 1].length);
    w.fire("CitadelMatchDetailsUpdated", m.id);
    w.advance(60000);
    const line = w.harness.logs.find((l) => /scan: \d+ steps/.test(l));
    assert.ok(line, "the scan ran");
    return { n: Number(/scan: (\d+) steps/.exec(line)[1]), w };
  };
  const full = pgMatch(121917141);
  const small = pgMatch(121917141);
  small.teams = small.teams.map((t) => t.slice(0, 3));
  const nFull = steps(full).n;
  const nSmall = steps(small).n;
  assert.ok(nFull - nSmall >= 12, `6 players take fewer steps than 12 (${nSmall} against ${nFull})`);
  const pill = (w) => w.boardHost().FindChildTraverse("NSGraphEnd");
  assert.equal(pill(steps(full).w).classes.has("NSOff"), false, "a lead shows the pill");
  const tied = pgMatch(121917141);
  tied.teams[1].forEach((p, k) => { p.net_worth = tied.teams[0][k].net_worth; });
  tied.teams[1][5].net_worth += 30; // 30 souls apart at the end (the pairing needs a difference): it prints +0.0K
  const even = steps(tied);
  assert.equal(pill(even.w).classes.has("NSOff"), true, "a tied end hides the pill");
});

check("board: tied totals (Street Brawl 136872372: all 8 players end on 22,400) read in one scan, no retry loop; an unnamed lead is drawn only when flat", () => {
  const run = ({ swing, tipNames }) => {
    const m = pgMatch(136872372);
    m.minutes = 7;
    m.seconds = 26;
    m.teams = m.teams.map((t) => t.slice(0, 4));
    m.teams.forEach((t) => t.forEach((p) => { p.net_worth = 22400; }));
    const end = 4 * 22400;
    // swing: team 1 leads by up to 3,000 mid-game; the end is tied either way.
    const values = (f) => {
      const lead = swing ? Math.round(3000 * Math.sin(Math.PI * f)) : 0;
      return [Math.round(end * f) + lead, Math.round(end * f)];
    };
    const w = boardWorld({ graph: { duration: 446, souls: [end, end], values, tipNames, lanes: [[[-1, -1], [-1, -1], [-1, -1]]] } });
    w.boot();
    w.fill(m);
    for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(4, 2);
    w.fire("CitadelMatchDetailsUpdated", m.id);
    w.advance(60000);
    const logs = w.harness.logs;
    const done = logs.filter((l) => l.startsWith("[DPS] scan done"));
    assert.equal(logs.filter((l) => /scan: \d+ steps/.test(l)).length, 1, `one scan, no retries: ${logs.filter((l) => l.includes("again on the next check")).join(" / ")}`);
    assert.equal(done.length, 1, "the scan settled");
    const series = logs.filter((l) => l.startsWith("[DPS] data series + ")).map((l) => JSON.parse(l.slice("[DPS] data series + ".length)));
    const graphOn = w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn");
    const align = [1, 2].map((t) => String(w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").style.horizontalAlign));
    const columns = [];
    const walk = (p) => { if (p.classes && p.classes.has("NSColumn")) columns.push(p); for (const k of p.children || []) walk(k); };
    walk(w.scoreboard);
    const totalHidden = w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoTotal") && columns.length === 8 && columns.every((c) => c.classes.has("NSNoTotal"));
    return { done: done[0], series, logs, graphOn, align, totalHidden };
  };
  const flat = run({ swing: false, tipNames: ["Team B", "Team A"] });
  assert.match(flat.done, /: 40 lead points/, flat.done);
  assert.ok(flat.series.every((p) => p.a === p.b), "a flat lead");
  assert.equal(flat.graphOn, true, "the graph stays with a lead of 0 everywhere (user 2026-11-14)");
  assert.ok(flat.totalHidden, "every player on 22,400: the total souls row and label are dropped");
  // Dropped by its slot, not its stat: row 1 may show SOULS / MIN (a saved row), which says as little (review 2026-11-23).
  assert.ok(/\.NSColumn\.NSNoTotal \.NSSlot0\s*[,{]/.test(boardCss()) && !/NSNoTotal \.NSCell_souls/.test(boardCss()), "the row-1 cell is hidden by slot");
  assert.deepEqual(flat.align, ["right", "left"], "4 columns a side hug the label column");
  const named = run({ swing: true });
  assert.match(named.done, /: 40 lead points/, named.done);
  assert.ok(named.series.some((p) => p.a - p.b > 1000) && named.series.every((p) => p.a >= p.b), "the stock team names name the rows: team 1 leads");
  assert.equal(named.graphOn, true, "a real lead is drawn");
  const unnamed = run({ swing: true, tipNames: ["Team B", "Team A"] });
  assert.match(unnamed.done, /: 0 lead points/, unnamed.done);
  assert.ok(unnamed.logs.some((l) => l.includes("the lead is not drawn")), "says why");
});

check("board: cheap while hidden, little while shown; a reopen without events, an early event and a screen pick are found", () => {
  const w = boardWorld({ visible: false });
  w.boot();
  // The match event can come before the page shows (live: event +0.5 s, page found +1.1 s).
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(600);
  assert.equal(w.shown(), 0, "nothing built while hidden");
  w.page.AddClass("PageVisible");
  w.advance(300);
  assert.equal(w.shown(), 1, "built within 0.3 s of the page showing after an event");
  w.advance(10000);
  w.advance(8000); // an item read that found nothing (this world has no items) is read again up to 5 times, 1 s apart: let those pass
  // Shown and built, nothing changing.
  reset(w);
  let stop = counted(w.harness);
  w.advance(10000);
  const shownOps = per(stop(), 10);
  console.log(`   board shown ${weighted(shownOps)} us/s, ${total(shownOps)} calls/s ${JSON.stringify(shownOps)}`);
  assert.equal((shownOps.textWrites || 0) + (shownOps.styleWrites || 0) + (shownOps.classWrites || 0), 0, "no writes while nothing changes");
  assert.ok(total(shownOps) <= BUDGET_BOARD.calls, `board shown: ${total(shownOps)} calls/s`);
  assert.ok(weighted(shownOps) <= BUDGET_BOARD.us, `board shown: ${weighted(shownOps)} us/s`);
  // The entrance never hides a board that is on screen (user 2026-10-26: "you can see the contents pop
  // first, then it hidden and reveal"). Built off screen, the board waits hidden (frame without NSIntro,
  // columns without NSIn, the stock items transparent); picking the Scoreboard screen plays the entrance at
  // once, at any phase of the safety check. Leaving it resets the entrance only once the carousel has moved
  // it away (1 s), and a quick return keeps it shown.
  const frame = w.boardHost().FindChildTraverse("NSFrame");
  const boardCols = w.columns();
  const items = boardCols.map((c) => c.GetParent().FindChild("ItemsContainer"));
  const hiddenNow = () => !frame.BHasClass("NSIntro") && boardCols.every((c) => !c.BHasClass("NSIn")) && items.every((p) => String(p.style.opacity) === "0");
  const shownNow = () => frame.BHasClass("NSIntro") && boardCols.every((c) => c.BHasClass("NSIn")) && items.every((p) => String(p.style.opacity) === "1");
  assert.equal(boardCols.length, 12, "12 columns");
  assert.ok(hiddenNow(), "built with no screen focused: the board waits hidden");
  let flashes = 0;
  let shownAt = -1;
  const scoreboardFocused = () => w.page.FindChildTraverse("ScoreboardScreen").BHasClass("Focused");
  for (const p of [frame, ...boardCols]) {
    const removeClass = p.RemoveClass;
    p.RemoveClass = function (cls) { if ((cls === "NSIntro" || cls === "NSIn") && this.BHasClass(cls) && scoreboardFocused()) flashes++; return removeClass.call(this, cls); };
    const addClass = p.AddClass;
    p.AddClass = function (cls) { if (p === frame && cls === "NSIntro" && shownAt < 0) shownAt = w.harness.now; return addClass.call(this, cls); };
  }
  for (const phase of [0, 350, 700]) {
    w.selectScreen("Team1Screen");
    w.advance(3000 + phase);
    assert.ok(hiddenNow(), `off screen for 3 s: reset to hidden (phase ${phase})`);
    shownAt = -1;
    const pickedAt = w.harness.now;
    w.selectScreen("ScoreboardScreen");
    w.advance(1500);
    assert.ok(shownAt >= 0 && shownAt - pickedAt <= 200, `entrance played ${shownAt - pickedAt} ms after the pick (phase ${phase})`);
    assert.ok(shownNow(), "board shown after the entrance");
  }
  w.selectScreen("Team1Screen");
  w.advance(500);
  assert.ok(shownNow(), "still shown while the carousel moves it away");
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.ok(shownNow(), "a quick return keeps the board shown");
  assert.equal(flashes, 0, "nothing on the focused Scoreboard screen was hidden after it showed");
  // Hidden: one cheap visibility check per second. Live (pak10 1c5ff983, 2026-10-25) reopening a match
  // this session had already loaded brought no CitadelMatchDetailsUpdated, and picking the Scoreboard
  // screen then woke nothing: a board that slept while hidden showed the previous match.
  w.page.RemoveClass("PageVisible");
  w.advance(6000);
  reset(w);
  stop = counted(w.harness);
  w.advance(10000);
  const hiddenOps = per(stop(), 10);
  console.log(`   board hidden ${weighted(hiddenOps)} us/s, ${total(hiddenOps)} calls/s ${JSON.stringify(hiddenOps)}`);
  assert.equal((hiddenOps.textWrites || 0) + (hiddenOps.styleWrites || 0) + (hiddenOps.classWrites || 0), 0, "no writes while hidden");
  assert.ok(weighted(hiddenOps) <= BUDGET_BOARD.hiddenUs, `board hidden: ${weighted(hiddenOps)} us/s`);
  results.board = { shown: shownOps, shownUs: weighted(shownOps), shownCalls: total(shownOps), hidden: hiddenOps, hiddenUs: weighted(hiddenOps) };
  // A cached match reopened: the rows change and the page shows, with no event at all.
  const b = pgMatch(121880956, { swap: true });
  w.fill(b);
  w.page.AddClass("PageVisible");
  w.advance(1100);
  assert.equal(w.shown(), 2, "the reopened match is built within a second of the page showing");
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`);
  // And the next match's event still acts at once.
  const c = pgMatch(121999999);
  w.fill(c);
  w.fire("CitadelMatchDetailsUpdated", c.id);
  w.advance(300);
  assert.equal(w.shown(), 3, "built within 0.3 s of the match event");
});

check("board: a layout reload keeps one loop and one match listener", () => {
  const w = boardWorld();
  w.boot();
  w.reload();
  assert.equal(w.bus.filter((entry) => entry.name === "CitadelMatchDetailsUpdated").length, 1, "one match listener");
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  // Settled: the scans and the one-off asks to the save page (the rows, then each player's item purchases) are done.
  w.advance(40000);
  assert.equal(w.shown(), 1, "one build");
  reset(w);
  const stop = counted(w.harness);
  w.advance(10000);
  const ops = per(stop(), 10);
  assert.ok((ops.schedules || 0) <= 1.1, `one 1 s loop: ${ops.schedules} schedules/s`);
});

check("board: a Street Brawl game then a 6v6 shows all 12 players when the old totals row is reused as a player row", () => {
  // User 2026-11-14: after a 4v4 Street Brawl a ranked 6v6 showed 5 columns a side. The 4v4 totals row
  // (hidden by the board) came back as player row 5, still hidden by the board's inline style.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const brawl = pgMatch(136872372);
  brawl.teams = brawl.teams.map((t) => t.slice(0, 4));
  w.fill(brawl);
  const players = (t) => w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers");
  for (const t of [1, 2]) players(t).children.splice(4, 2); // 4 players + totals
  w.fire("CitadelMatchDetailsUpdated", brawl.id);
  w.advance(30000);
  assert.equal(w.columns().length, 8, "the 4v4 board");
  // C++ reuses the 5 rows for the 6v6: the old totals row becomes player 5, two rows are added.
  const playerRow = (parent) => {
    const row = new MockPanel("Panel", parent, "");
    const commend = new MockPanel("Panel", row, "");
    commend.classes.add("CommendContainer");
    new MockPanel("Button", commend, "CommendPlayerButton");
    new MockPanel("Panel", row, "StatCells");
    const main = new MockPanel("Panel", row, "PlayerInfo");
    return { row, main };
  };
  for (const t of [1, 2]) {
    const old = players(t).children[4];
    old.classes.delete("TotalsRow");
    const main = old.FindChildTraverse("PlayerInfo");
    new MockPanel("Label", new MockPanel("CitadelUserName", main, "PlayerName"), "");
    const items = new MockPanel("Panel", main, "ItemsContainer");
    for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items, "");
    const sixth = playerRow(players(t));
    new MockPanel("Label", new MockPanel("CitadelUserName", sixth.main, "PlayerName"), "");
    const items6 = new MockPanel("Panel", sixth.main, "ItemsContainer");
    for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items6, "");
    playerRow(players(t)).row.classes.add("TotalsRow");
  }
  const ranked = pgMatch(132833001);
  w.fill(ranked);
  w.fire("CitadelMatchDetailsUpdated", ranked.id);
  w.advance(30000);
  assert.equal(w.columns().length, 12, "12 columns");
  for (const t of [1, 2]) {
    const rows = players(t).children;
    const shown = rows.filter((r) => !r.classes.has("TotalsRow") && String(r.style.visibility) !== "collapse");
    assert.equal(shown.length, 6, `team ${t}: 6 player rows drawn (${rows.map((r) => String(r.style.visibility)).join(",")})`);
    assert.equal(String(rows.find((r) => r.classes.has("TotalsRow")).style.visibility), "collapse", "the new totals row is hidden");
  }
  assert.ok(noBoardErrors(w));
});

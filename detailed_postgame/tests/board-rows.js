// The board's stat rows: the lead graph's hover timeline, row choices and healing.
"use strict";

const assert = require("node:assert/strict");
const { deq, enUS, check, boardCss, findAll } = require("./harness.js");
const { timelineWorld, pgMatch, boardWorld, present } = require("./board-world.js");

check("board: hovering the lead graph shows every column's souls, kills, deaths, damage, healing and sources; assists stay final; leaving restores", () => {
  const { w, players, cols, cell, strips, timeAt, clockOf, srcNames } = timelineWorld();
  const logs = w.harness.logs;
  const done = logs.find((l) => l.startsWith("[DPS] timeline done"));
  assert.ok(done, `timeline finished: ${logs.filter((l) => l.includes("timeline")).slice(0, 6).join(" / ")}`);
  assert.match(done, / 0 failed: souls 12\/12, kills 12\/12, deaths 12\/12, pdmg 12\/12, odmg 12\/12, heal 12\/12, src 12\/12, dtype 12\/12, taken 12\/12; \d+ twin column\(s\) ordered by growth$/);
  assert.ok(logs.some((l) => /^\[DPS\] timeline: \d+ steps, 40 columns, 12 players, 8 player colours, shared by \d+\+\d+ \d+\+\d+$/.test(l)), "two shared colours");
  // Every column, every player, every stat (the data lines are the live E2E artifact), twins included.
  const data = logs.filter((l) => l.startsWith("[DPS] data timeline + ")).map((l) => JSON.parse(l.slice("[DPS] data timeline + ".length)));
  assert.equal(data.length, 40, "one data line per column");
  const keys = ["net_worth", "player_kills", "player_deaths", "player_dmg", "obj_dmg", "player_healing"];
  // Players 3 and 6, 7 and 10 share a colour (as live): their souls and kills are put back by their own Souls by
  // Source growth, exactly; their deaths and healing (no per-player guide) may swap within the pair, never leave it.
  const twin = { 3: 6, 6: 3, 7: 10, 10: 7 };
  data.forEach((col, c) => {
    assert.equal(col.t, timeAt(c), `time of column ${c}`);
    // The last column is the scoreboard's, but healing stays the graph's (no barrier) there too.
    const want = (p) => keys.map((key) => (c === 39 && key !== "player_healing" ? p[key] : Math.round((key === "player_healing" ? Math.round(p[key] * 0.9) : p[key]) * ((c + 1) / 40))));
    players.forEach((p, k) => {
      const got = col.p[k].slice(0, 7); // [hero, six stats]; the 8th is the souls-by-source total
      if (!(k in twin)) { deq(got, [p.hero, ...want(p)], `column ${c} player ${k}`); return; }
      deq(got.filter((_, i) => i !== 3 && i !== 6), [p.hero, ...want(p)].filter((_, i) => i !== 3 && i !== 6), `column ${c} twin ${k} (all but deaths, healing)`);
      for (const i of [3, 6]) deq([got[i], col.p[twin[k]][i]].sort(), [want(p)[i - 1], want(players[twin[k]])[i - 1]].sort(), `column ${c} twin ${k} stat ${i} as a pair`);
    });
  });
  assert.equal(w.tipLog.opaqueFrames, 0, "tooltip never drawn while the timeline is read");
  assert.ok(!w.tipDrawn(), "nothing drawn after the timeline");
  // The stock graph is put back the way it opens: Souls Collected, by team.
  assert.equal(w.page.FindChildTraverse("TypeDropDown").GetSelected().id, "type_0");
  assert.equal(strips().length, 40, "one hit strip per graph column");
  assert.ok(strips().every((s) => s.attributes.hittest === "true"), "the strips take the mouse");
  const final = cols.map((_, k) => Object.fromEntries(["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"].map((key) => [key, cell(k, key).text])));
  const finalSrc = cols.map((_, k) => srcNames(k));
  const head = () => ["NSWorth1", "NSKills1", "NSWorth2", "NSKills2", "NSClock"].map((id) => w.text(id));
  const finalHead = head();
  const fmt = (v) => enUS(v);
  const fmtK = (v) => `${(v / 1000).toFixed(1)}K`;

  // Column 19 of 40 (f = 0.5): every value the graphs gave at that moment.
  const c = 19;
  strips()[c].events.onmouseover();
  players.forEach((p, k) => {
    assert.equal(cell(k, "souls").text, fmt(Math.round(p.net_worth * 0.5)), `souls ${k}`);
    assert.equal(cell(k, "kills").text, String(Math.round(p.player_kills * 0.5)), `kills ${k}`);
    if (![3, 6, 7, 10].includes(k)) assert.equal(cell(k, "deaths").text, String(Math.round(p.player_deaths * 0.5)), `deaths ${k}`);
    assert.equal(cell(k, "pdmg").text, fmt(Math.round(p.player_dmg * 0.5)), `player damage ${k}`);
    assert.equal(cell(k, "odmg").text, fmt(Math.round(p.obj_dmg * 0.5)), `objective damage ${k}`);
    if (![3, 6, 7, 10].includes(k)) assert.equal(cell(k, "heal").text, fmt(Math.round(Math.round(p.player_healing * 0.9) * 0.5)), `healing ${k}`);
    assert.equal(cell(k, "assists").text, final[k].assists, `assists stay final ${k}`);
    assert.ok(cell(k, "assists").box.classes.has("NSCellFinal"), `assists dimmed ${k}`);
    assert.ok(!cell(k, "kills").box.classes.has("NSCellFinal"), `kills not dimmed ${k}`);
    const souls = Math.round(p.net_worth * 0.5);
    const kills = Math.min(300 * Math.round(p.player_kills * 0.5), Math.round(souls * 0.3));
    const src = [["Troopers", Math.round(souls * 0.6)], ["Enemy Kills", kills], ["Neutrals", Math.round(souls * 0.97) - Math.round(souls * 0.6) - kills]];
    deq(srcNames(k), src.filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]).map(([name]) => name), `sources at the column ${k}`);
    assert.ok(cols[k].classes.has("NSAtTime"), "the column reads as a past moment");
  });
  const half = (key, t) => players.filter((_, k) => (t === 0 ? k < 6 : k >= 6)).reduce((s, p) => s + Math.round(p[key] * 0.5), 0);
  deq(head(), [fmtK(half("net_worth", 0)), String(half("player_kills", 0)), fmtK(half("net_worth", 1)), String(half("player_kills", 1)), clockOf(timeAt(c))]);
  assert.equal(w.text("NSLabelAssists"), "ASSISTS (FINAL)");
  const hover = w.boardHost().FindChildTraverse("NSGraphHover");
  assert.ok(hover.classes.has("NSHoverOn"), "cursor shown");
  assert.ok(w.text("NSGraphChip").startsWith(clockOf(timeAt(c))), `chip: ${w.text("NSGraphChip")}`);

  // Strip to strip: the old one's mouseout never flashes the final numbers in between.
  strips()[c].events.onmouseout();
  strips()[c + 1].events.onmouseover();
  w.advance(200);
  assert.equal(w.text("NSClock"), clockOf(timeAt(c + 1)), "next column shown");
  assert.ok(hover.classes.has("NSHoverOn"));

  // The last column is the scoreboard's exact final numbers (only assists dimmed); healing the graph's, as labelled.
  strips()[c + 1].events.onmouseout();
  strips()[39].events.onmouseover();
  players.forEach((p, k) => {
    for (const key of ["souls", "kills", "deaths", "pdmg", "odmg"]) assert.equal(cell(k, key).text, final[k][key], `last column ${key} ${k}`);
    assert.equal(cell(k, "heal").text, fmt(Math.round(p.player_healing * 0.9)), `last column healing without barrier ${k}`);
  });
  assert.equal(w.text("NSLabelHeal"), "HEALING (NO BARRIER)");
  deq(head().slice(0, 4), finalHead.slice(0, 4), "last column: the totals rows");

  // Leaving the graph brings everything back.
  strips()[39].events.onmouseout();
  w.advance(200);
  cols.forEach((_, k) => {
    for (const key of Object.keys(final[k])) {
      assert.equal(cell(k, key).text, final[k][key], `restored ${key} ${k}`);
      assert.ok(!cell(k, key).box.classes.has("NSCellFinal"), `undimmed ${key} ${k}`);
    }
    deq(srcNames(k), finalSrc[k], `final sources ${k}`);
    assert.ok(!cols[k].classes.has("NSAtTime"));
  });
  deq(head(), finalHead, "header restored");
  assert.equal(w.text("NSLabelAssists"), "ASSISTS");
  assert.equal(w.text("NSLabelHeal"), "HEALING");
  assert.ok(!hover.classes.has("NSHoverOn"), "cursor hidden");
});

check("board: a graph that never matches the scoreboard is left out of the timeline: its cells stay final and dimmed, the rest still move", () => {
  // Kills that never reach the scoreboard's numbers (another match's graph, a late switch that never lands).
  const { w, players, cell, strips } = timelineWorld({
    timeline: (p, f, key) => (key === "kills" ? Math.round((p.player_kills + 1) * f) : Math.round((key === "heal" ? Math.round(p.player_healing * 0.9) : p[{ souls: "net_worth", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg" }[key]]) * f))
  });
  const done = w.harness.logs.find((l) => l.startsWith("[DPS] timeline done"));
  assert.match(done, /souls 12\/12, kills 0\/12, deaths 12\/12/);
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] timeline: kills unread")), "the unread graph is logged");
  const finalKills = players.map((_, k) => cell(k, "kills").text);
  strips()[19].events.onmouseover();
  players.forEach((p, k) => {
    assert.equal(cell(k, "kills").text, finalKills[k], `kills stay final ${k}`);
    assert.ok(cell(k, "kills").box.classes.has("NSCellFinal"), `kills dimmed ${k}`);
    assert.equal(cell(k, "deaths").text, String(Math.round(p.player_deaths * 0.5)), `deaths still move ${k}`);
  });
});

check("board: a pick that drifts to another player mid-read is caught (a total going down, or a changed last column) and read again", () => {
  const { w, players } = timelineWorld({ drift: { type: "Damage Breakdown", pick: 12, col: 34, to: 4 } });
  const logs = w.harness.logs;
  assert.ok(logs.some((l) => /^\[DPS\] timeline: dmg:12 \(hero \d+\) drifted \(.*\); read again$/.test(l)), "drift logged and read again");
  assert.match(logs.find((l) => l.startsWith("[DPS] timeline done")), / 0 failed: .*pdmg 12\/12, odmg 12\/12/);
  const data = logs.filter((l) => l.startsWith("[DPS] data timeline + ")).map((l) => JSON.parse(l.slice("[DPS] data timeline + ".length)));
  data.forEach((col, c) => {
    const p = players[11];
    const f = (c + 1) / 40;
    const want = c === 39 ? [p.player_dmg, p.obj_dmg] : [Math.round(p.player_dmg * f), Math.round(p.obj_dmg * f)];
    deq(col.p[11].slice(4, 6), want, `player 12's damage at column ${c}`);
  });
});

check("board: on a hovered column the best-of-12 bursts go to that moment's highest players in their stat colours; leaving puts the final ones back", () => {
  const field = { souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg" };
  const end = (key, p) => (key === "heal" ? Math.round(p.player_healing * 0.9) : p[field[key]]);
  const first = pgMatch(121685912).teams[0][0].hero; // timelineWorld's match
  // Player 0 leads souls mid-game (a 3,750-soul bump at the half, gone at the end); every other stat grows evenly.
  const { w, players, cols, cell, strips } = timelineWorld({
    timeline: (p, f, key) => Math.round(end(key, p) * f + (key === "souls" && p.hero === first ? 15000 * f * (1 - f) : 0))
  });
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] timeline done")), "timeline read");
  const best = (k, key) => cell(k, key).box.classes.has("NSBest") && cell(k, key).box.classes.has(`NSBest_${key}`);
  const bests = (key) => players.map((_, k) => best(k, key));
  const finals = Object.fromEntries(["souls", "kills", "assists", "pdmg", "odmg", "heal"].map((key) => [key, bests(key)]));
  assert.ok(!finals.souls[0], "player 0 is not the final souls best");
  strips()[19].events.onmouseover();
  const shown = (k, key) => Number(cell(k, key).text.replace(/,/g, ""));
  for (const key of ["souls", "kills", "pdmg", "odmg", "heal"]) {
    const top = Math.max(...players.map((_, k) => shown(k, key)));
    deq(bests(key), players.map((_, k) => top > 0 && shown(k, key) === top), `${key} bursts on the column's highest`);
  }
  assert.ok(best(0, "souls"), "player 0 leads souls at the half and gets the burst");
  deq(bests("assists"), finals.assists, "assists keep the final bursts");
  assert.ok(!cols.some((c) => findAll(c, "Panel").some((p) => p.classes.has("NSCell_deaths") && p.classes.has("NSBest"))), "deaths never get one");
  // The hovered numbers keep their colours: no rule tints every value at a hovered time over the stat colours.
  assert.ok(!/\.NSAtTime\s+\.NSCellValue/.test(boardCss()), "no blanket colour on hovered values");
  // Deaths read as bright as every other row (user 2026-11-23: "fix the death numbers being faded").
  assert.ok(!/\.NSCell_deaths[^{]*\{[^}]*opacity/.test(boardCss()), "deaths are not dimmed");
  strips()[19].events.onmouseout();
  w.advance(200);
  for (const key of Object.keys(finals)) deq(bests(key), finals[key], `final ${key} bursts back`);
});

check("board: HEALING is healing + barriers like Statlocker, not the stock number net of self-damage; its star follows", () => {
  // User 2026-11-23, match 137998268: the stock HEALING read 2,711 for Shiv (4,544 healed, 1,833 self-damage) under
  // a HEALING ONLY row of 4,544.
  const m = pgMatch(121917141);
  const shiv = m.teams[0][2];
  shiv.player_healing_healing = 9000;
  shiv.player_healing = shiv.player_healing_healing + shiv.player_healing_barriering - 8000; // the stock number
  const w = boardWorld();
  w.boot();
  present(w, m);
  w.advance(20000);
  const players = m.teams[0].concat(m.teams[1]);
  const heal = (p) => p.player_healing_healing + p.player_healing_barriering;
  const top = Math.max(...players.map(heal));
  players.forEach((p, k) => {
    const cell = findAll(w.columns()[k], "Panel").filter((c) => c.classes.has("NSCell"))[6];
    assert.equal(cell.children[0].__text, enUS(heal(p)), `healing + barriers ${k}`);
    assert.equal(cell.classes.has("NSBest"), heal(p) === top, `the star on the most healing + barriers ${k}`);
  });
  assert.equal(heal(shiv), top, "the self-damage player heals the most");
});

check("board: a click on a row name turns that row through the stats of its kind (from the scoreboard and the graphs), on a hover too; a full turn gives the scoreboard back", () => {
  // User 2026-11-23: a GameBanana request for Statlocker's "Match Summary" views; then "based on the per level and
  // if it's suitable on that level" and no MORE menu ("it will be confusing").
  const { w, m, players, cols, cell, strips, duration } = timelineWorld();
  const host = w.boardHost();
  assert.ok(!host.FindChildTraverse("NSMore") && !host.FindChildTraverse("NSSections"), "no MORE menu");
  const rowLabels = () => host.FindChildTraverse("NSRowLabels").children;
  const labels = () => rowLabels().map((l) => l.__text);
  const show = (slot, name) => {
    for (let n = 0; n < 10 && labels()[slot] !== name; n++) rowLabels()[slot].events.onactivate();
    assert.equal(labels()[slot], name, `row ${slot}`);
  };
  const slots = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSCell"));
  const text = (k, key) => cell(k, key).text;
  const star = (k, key) => cell(k, key).box.classes.has("NSBest");
  const fmt = (v) => enUS(Math.round(v));
  const num = (s) => Number(String(s).replace(/,/g, ""));
  const team = (k) => (k < 6 ? 0 : 1);
  const teamKills = [0, 1].map((t) => m.teams[t].reduce((s, p) => s + p.player_kills, 0));
  const baseText = players.map((_, k) => slots(k).map((c) => c.children[0].__text));
  const baseStars = players.map((_, k) => slots(k).map((c) => c.classes.has("NSBest")));
  const bestOf = (key, value) => {
    const all = players.map(value);
    const top = Math.max(...all);
    players.forEach((_, k) => assert.equal(star(k, key), all[k] === top, `${key} star on the highest, player ${k}`));
  };

  // Each row turns through its own kind only and comes back to its scoreboard stat; a right click goes back.
  const BASE = ["TOTAL SOULS", "KILLS", "DEATHS", "ASSISTS", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"];
  const KINDS = [
    ["SOULS / MIN"],
    ["KDA"],
    ["DAMAGE TAKEN", "TAKEN / LIFE"],
    ["KILL PARTICIPATION"],
    ["DAMAGE / MIN", "DAMAGE / LIFE", "BULLET DAMAGE", "HEADSHOT DAMAGE", "ABILITY DAMAGE", "MELEE DAMAGE"],
    ["OBJ. DAMAGE / MIN"],
    ["HEALING ONLY", "BARRIERS"]
  ];
  deq(labels(), BASE);
  KINDS.forEach((names, slot) => {
    const seen = names.concat([BASE[slot]]).map(() => (rowLabels()[slot].events.onactivate(), labels()[slot]));
    deq(seen, names.concat([BASE[slot]]), `row ${slot} turns through its kind`);
    rowLabels()[slot].events.oncontextmenu();
    assert.equal(labels()[slot], names[names.length - 1], `row ${slot}: a right click goes back`);
    rowLabels()[slot].events.onactivate();
  });
  deq(labels(), BASE);

  // Hovering a row name shows its kind as bars at the bottom middle of its border, the shown stat lit (user 2026-11-23).
  const pips = () => host.FindChildTraverse("NSRowPips");
  const lit = () => pips().children.filter((p) => p.classes.has("NSRowPipShown")).map((p) => (p.classes.has("NSRowPipOn") ? 1 : 0));
  rowLabels()[2].events.onmouseover();
  assert.ok(pips().classes.has("NSRowPipsOn") && pips().parent === host.FindChildTraverse("NSRowLabels"), "the bars show in the row-name column");
  deq(lit(), [1, 0, 0], "DEATHS: three stats, the first shown");
  assert.equal(pips().style.y, `${3 * 38 - 3}px`, "on row 3's bottom border");
  rowLabels()[2].events.onactivate();
  deq(lit(), [0, 1, 0], "a click moves the lit bar");
  rowLabels()[2].events.oncontextmenu();
  rowLabels()[4].events.onmouseover(); // straight onto another row: its out comes after the next row's over
  rowLabels()[2].events.onmouseout();
  deq(lit(), [1, 0, 0, 0, 0, 0, 0], "PLAYER DAMAGE: seven stats");
  assert.equal(pips().style.y, `${5 * 38 - 3}px`);
  rowLabels()[4].events.onmouseout();
  assert.ok(!pips().classes.has("NSRowPipsOn"), "gone when the mouse leaves");

  // The rates and shares.
  show(0, "SOULS / MIN"); show(1, "KDA"); show(3, "KILL PARTICIPATION"); show(4, "DAMAGE / MIN"); show(5, "OBJ. DAMAGE / MIN");
  assert.ok(players.every((_, k) => slots(k)[0].classes.has("NSSlot0") && !slots(k)[0].classes.has("NSCell_souls")), "row 1 keeps its slot class");
  players.forEach((p, k) => {
    assert.equal(text(k, "kda"), ((p.player_kills + p.player_assists) / Math.max(1, p.player_deaths)).toFixed(2), `KDA ${k}`);
    assert.equal(text(k, "kp"), `${(100 * (p.player_kills + p.player_assists) / teamKills[team(k)]).toFixed(1)}%`, `KP ${k}`);
    assert.equal(text(k, "dpm"), fmt(p.player_dmg / (duration / 60)), `damage / min ${k}`);
    assert.equal(text(k, "spm"), fmt(p.net_worth / (duration / 60)), `souls / min ${k}`);
    assert.equal(text(k, "odpm"), fmt(num(baseText[k][5]) / (duration / 60)), `objective damage / min ${k}`);
  });
  bestOf("dpm", (p) => p.player_dmg);

  // Per life and damage taken, at the end and at the half (the graphs' values then, read per player every column).
  show(2, "DAMAGE TAKEN"); show(4, "DAMAGE / LIFE");
  players.forEach((p, k) => {
    assert.equal(text(k, "dpl"), fmt(p.player_dmg / Math.max(1, p.player_deaths)), `damage / life ${k}`);
    assert.equal(text(k, "taken"), fmt(5000 + 2000 * p.player_deaths), `damage taken ${k}`); // the mock's Damage from Players
  });
  bestOf("taken", (p) => 5000 + 2000 * p.player_deaths);
  strips()[19].events.onmouseover();
  deq([labels()[2], labels()[4]], ["DAMAGE TAKEN", "DAMAGE / LIFE"], "both move over time");
  players.forEach((p, k) => {
    assert.equal(text(k, "taken"), fmt(Math.round((5000 + 2000 * p.player_deaths) * 0.5)), `damage taken at the half ${k}`);
    assert.ok(!cell(k, "taken").box.classes.has("NSCellFinal"));
    if ([3, 6, 7, 10].includes(k)) return; // twins' deaths may swap within the pair
    assert.equal(text(k, "dpl"), fmt(Math.round(p.player_dmg * 0.5) / Math.max(1, Math.round(p.player_deaths * 0.5))), `damage / life at the half ${k}`);
  });
  strips()[19].events.onmouseout();
  w.advance(200);
  show(2, "TAKEN / LIFE");
  players.forEach((p, k) => assert.equal(text(k, "tpl"), fmt((5000 + 2000 * p.player_deaths) / Math.max(1, p.player_deaths)), `taken / life ${k}`));

  // Damage types, one at a time in the player damage row.
  players.forEach((p, k) => {
    const d = p.player_dmg, gun = Math.round(d * 0.4), crit = Math.round(d * 0.1), melee = Math.round(d * 0.1);
    const want = { "BULLET DAMAGE": ["bullet", gun + crit], "HEADSHOT DAMAGE": ["crit", crit], "ABILITY DAMAGE": ["ability", d - gun - crit - melee], "MELEE DAMAGE": ["melee", melee] };
    for (const [name, [key, value]] of Object.entries(want)) {
      show(4, name);
      assert.equal(text(k, key), fmt(value), `${key} ${k}`);
    }
  });

  // Healing and barriers: no graph over time, so final and dimmed on a hover.
  show(6, "HEALING ONLY");
  players.forEach((p, k) => assert.equal(text(k, "healing"), fmt(p.player_healing_healing), `healing ${k}`));
  show(6, "BARRIERS");
  players.forEach((p, k) => assert.equal(text(k, "barrier"), p.player_healing_barriering ? fmt(p.player_healing_barriering) : "0", `barriers ${k}`));
  strips()[19].events.onmouseover();
  assert.equal(labels()[6], "BARRIERS (FINAL)", "no graph over time: final, dimmed");
  players.forEach((p, k) => assert.ok(cell(k, "barrier").box.classes.has("NSCellFinal"), `barriers dimmed ${k}`));
  strips()[19].events.onmouseout();
  w.advance(200);

  BASE.forEach((name, slot) => show(slot, name));
  players.forEach((_, k) => {
    deq(slots(k).map((c) => c.children[0].__text), baseText[k], `the scoreboard's own texts back ${k}`);
    deq(slots(k).map((c) => c.classes.has("NSBest")), baseStars[k], `the scoreboard's stars back ${k}`);
  });
  assert.ok(w.harness.logs.some((l) => l === "[DPS] row 7: barrier"), "a change is logged");
});

check("board: a click on a row name changes that row (right click: back); the rows come back after a restart from the save page", () => {
  // User 2026-11-23: change each row with a persistent save ("fine to use web").
  const disk = {};
  const world = (opts = {}) => {
    const w = boardWorld(Object.assign({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk }, opts));
    w.boot();
    present(w, pgMatch(121917141));
    w.advance(20000);
    return w;
  };
  const labels = (w) => w.boardHost().FindChildTraverse("NSRowLabels").children;
  const names = (w) => labels(w).map((l) => l.__text);
  const BASE = ["TOTAL SOULS", "KILLS", "DEATHS", "ASSISTS", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"];
  // "CLICK A ROW NAME TO SWAP" until a row name was clicked, in this session or an earlier one (user 2026-11-23).
  const hint = (w) => w.boardHost().FindChildTraverse("NSRowHint").classes.has("NSRowHintOn");
  const a = world();
  assert.ok(a.harness.logs.includes("[DPS] prefs: nothing saved"), "first run: nothing saved yet");
  assert.ok(hint(a), "never clicked: the hint shows");
  deq(names(a), BASE);
  assert.ok(labels(a).every((l) => l.classes.has("NSCycle") && typeof l.events.onactivate === "function" && typeof l.events.oncontextmenu === "function"));
  labels(a)[0].events.onactivate();
  assert.equal(names(a)[0], "SOULS / MIN", "TOTAL SOULS -> SOULS / MIN");
  assert.ok(!hint(a), "one click: the hint goes");
  labels(a)[0].events.oncontextmenu();
  assert.equal(names(a)[0], "TOTAL SOULS", "right click: back");
  labels(a)[2].events.onactivate();
  labels(a)[2].events.onactivate();
  assert.equal(names(a)[2], "TAKEN / LIFE", "DEATHS -> DAMAGE TAKEN -> TAKEN / LIFE");
  labels(a)[1].events.onactivate();
  labels(a)[3].events.onactivate();
  const cells = (w, k) => findAll(w.columns()[k], "Panel").filter((p) => p.classes.has("NSCell")).map((c) => c.children[0].__text);
  const p0 = pgMatch(121917141).teams[0][0];
  assert.equal(cells(a, 0)[1], ((p0.player_kills + p0.player_assists) / Math.max(1, p0.player_deaths)).toFixed(2), "the row shows its new stat");
  a.advance(3000);
  assert.ok(a.harness.logs.includes("[DPS] prefs: saved"), "saved a second after the last change");
  deq(JSON.parse(a.web.disk["hantu.detailed_postgame.v1/prefs"]), { v: 1, rows: ["souls", "kda", "tpl", "kp", "pdmg", "odmg", "heal"], clicked: true });

  // A game restart: the same disk, a new board.
  const b = world();
  deq(names(b), ["TOTAL SOULS", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"], "the saved rows came back");
  assert.ok(b.harness.logs.includes("[DPS] prefs: rows souls,kda,tpl,kp,pdmg,odmg,heal"));
  assert.ok(!hint(b), "clicked in an earlier session: no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"], clicked: true });
  assert.ok(!hint(world()), "clicked, then turned back to the scoreboard's rows: still no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kda", "deaths", "assists", "pdmg", "odmg", "heal"] });
  assert.ok(!hint(world()), "an older save (no clicked) with a changed row: no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"] });
  assert.ok(hint(world()), "an older save of the scoreboard's rows: the hint");

  // An older save (the MORE menu's presets put any stat on any row): a stat of another kind shows the row's own.
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["spm", "kp", "taken", "", "dpm", "heal", ""] });
  const o = world();
  deq(names(o), ["SOULS / MIN", "KILLS", "DAMAGE TAKEN", "ASSISTS", "DAMAGE / MIN", "OBJECTIVE DAMAGE", "HEALING"], "each row keeps only a stat of its kind");

  // A record the page does not accept is never applied; no answer at all leaves the scoreboard's rows and the board working.
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["kda", "kda", "", "", "", "", ""] });
  const c = world();
  deq(names(c), BASE, "a bad record is ignored");
  assert.ok(c.harness.logs.includes("[DPS] prefs: nothing saved"));
  const d = world({ disk: {}, offline: true });
  deq(names(d), BASE);
  assert.ok(d.harness.logs.includes("[DPS] prefs: no answer from the save page"));
  assert.ok(hint(d), "no answer: the hint shows");
  assert.ok(d.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "the board works without the page");
});

check("board: a row the graphs never give says \"-\" (Street Brawl whose player graphs gave nothing, a team with no kills), not a \"...\" that never ends", () => {
  // Review 2026-11-23.
  const KEY = "hantu.detailed_postgame.v1/prefs";
  const cellsOf = (w, k) => findAll(w.columns()[k], "Panel").filter((p) => p.classes.has("NSCell")).map((c) => c.children[0].__text);
  const m = pgMatch(136872372);
  m.minutes = 7;
  m.seconds = 26;
  m.teams = m.teams.map((t) => t.slice(0, 4));
  m.teams.forEach((t) => t.forEach((p) => { p.net_worth = 22400; }));
  m.teams[0].forEach((p) => { p.player_kills = 0; p.player_assists = 0; });
  const end = 4 * 22400;
  const disk = { [KEY]: JSON.stringify({ v: 1, rows: ["souls", "kills", "taken", "kp", "bullet", "odmg", "heal"] }) };
  const w = boardWorld({ disk, graph: { duration: 446, souls: [end, end], values: (f) => [Math.round(end * f) + Math.round(3000 * Math.sin(Math.PI * f)), Math.round(end * f)], lanes: [[[-1, -1], [-1, -1], [-1, -1]]] } });
  w.boot();
  w.fill(m);
  for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(4, 2);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(60000);
  assert.match(w.harness.logs.find((l) => l.startsWith("[DPS] timeline done")) || "", /dtype 0\/8, taken 0\/8/, "the per-player graphs gave nothing");
  // Street Brawl has its own slot rules (its lane objectives read as Walkers at 0:01 live): no extra-slot locks.
  assert.ok(!w.harness.logs.some((l) => l.includes("extra slots open")), "no locks in Street Brawl");
  for (let k = 0; k < 8; k++) {
    const cells = cellsOf(w, k);
    deq([cells[2], cells[4]], ["-", "-"], `damage taken and bullet damage ${k}`);
    if (k < 4) assert.equal(cells[3], "-", `kill participation of a team with no kills ${k}`);
    else assert.match(cells[3], /^\d+\.\d%$/, `the other team's kill participation ${k}`);
  }
  // Every player on the same souls: row 1 is dropped, so a hovered row's bars sit one row higher.
  const host = w.boardHost();
  assert.ok(host.FindChildTraverse("NSLabels").BHasClass("NSNoTotal"));
  const rowLabels = host.FindChildTraverse("NSRowLabels").children;
  rowLabels[1].events.onmouseover();
  assert.equal(host.FindChildTraverse("NSRowPips").style.y, `${38 - 3}px`, "KILLS is the first row shown: its bottom border");
  rowLabels[1].events.onmouseout();
  rowLabels[6].events.onmouseover();
  assert.equal(host.FindChildTraverse("NSRowPips").style.y, `${6 * 38 - 3}px`, "HEALING, the sixth row shown");
});

check("board: closing the page with the mouse on the lead graph brings the final numbers back; closing it while the graphs are read reads them again on the next show", () => {
  // Review 2026-11-23: no onmouseout arrives when the page closes; a scan on a hidden page reads nothing.
  const { w, strips } = timelineWorld();
  w.advance(30000);
  const souls = () => findAll(w.columns()[0], "Panel").filter((p) => p.classes.has("NSCell"))[0].children[0].__text;
  const final = { clock: w.text("NSClock"), souls: souls() };
  strips()[10].events.onmouseover();
  assert.notEqual(w.text("NSClock"), final.clock, "hovering shows the moment");
  w.page.RemoveClass("PageVisible");
  w.advance(10000);
  w.page.AddClass("PageVisible");
  w.advance(10000);
  deq({ clock: w.text("NSClock"), souls: souls() }, final, "the final board after reopening");
  assert.ok(!w.boardHost().FindChildTraverse("NSFrame").BHasClass("NSAtTime"));

  const m = pgMatch(121685912);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const v = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls: totals, timeline: true, sides: "button", lag: 1 } });
  // A frame takes 16 ms, as live (the mock runs $.Schedule(0) chains at once, so the page could never close mid-read).
  const schedule = v.harness.scheduler.schedule.bind(v.harness.scheduler);
  v.harness.scheduler.schedule = (delay, fn) => schedule(Math.max(Number(delay) || 0, 0.016), fn);
  v.boot();
  v.fill(m);
  v.fire("CitadelMatchDetailsUpdated", m.id);
  for (let t = 0; t < 60000 && !v.harness.logs.some((l) => /\[DPS\] timeline: \d+ steps/.test(l)); t += 50) v.advance(50);
  assert.ok(!v.harness.logs.some((l) => l.startsWith("[DPS] timeline done")), "closed during the timeline read");
  v.page.RemoveClass("PageVisible");
  v.advance(30000);
  assert.ok(v.harness.logs.includes("[DPS] scan: the page closed before the graphs were read; read again on the next show"));
  v.page.AddClass("PageVisible");
  v.advance(60000);
  const done = v.harness.logs.filter((l) => l.startsWith("[DPS] timeline done"));
  assert.equal(done.length, 1, "one timeline, after reopening");
  assert.equal(v.harness.logs.filter((l) => /^\[DPS\] timeline: \d+ steps/.test(l)).length, 2, "the cut read, and a whole one after reopening");
  assert.match(done[0], / 0 failed: souls 12\/12, kills 12\/12, deaths 12\/12, pdmg 12\/12/);
});

check("board: HEALING (NO BARRIER) only over the Healing graph's values; unread, the hover says the numbers are final", () => {
  // Review 2026-11-23: the caption showed over the final numbers, barrier included, when that graph was not read.
  const { w, strips } = timelineWorld({ timeline: (p, f, key) => Math.round(p[{ souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg", heal: "player_deaths" }[key]] * f) });
  w.advance(30000);
  assert.match(w.harness.logs.find((l) => l.startsWith("[DPS] timeline done")), /heal 0\/12/, "the Healing graph was not read");
  const label = () => w.boardHost().FindChildTraverse("NSRowLabels").children[6].__text;
  strips()[10].events.onmouseover();
  assert.equal(label(), "HEALING (FINAL)");
  strips()[10].events.onmouseout();
  strips()[39].events.onmouseover();
  assert.equal(label(), "HEALING", "the last column: the final numbers");
  strips()[39].events.onmouseout();
  w.advance(200);
  const good = timelineWorld();
  good.strips()[10].events.onmouseover();
  assert.equal(good.w.boardHost().FindChildTraverse("NSRowLabels").children[6].__text, "HEALING (NO BARRIER)", "read: the graph's own");
});

check("board: a row clicked before the save page answers keeps its change and the other rows still come back; a page that never answered is asked again and is never written over before it does", () => {
  // Review 2026-11-23: one click before the answer replaced all seven saved rows; one slow first load lost them for
  // the session and the next click saved the scoreboard's stats over them.
  const KEY = "hantu.detailed_postgame.v1/prefs";
  const saved = ["spm", "kda", "tpl", "kp", "dpm", "odpm", "healing"];
  const names = (w) => w.boardHost().FindChildTraverse("NSRowLabels").children.map((l) => l.__text);
  const said = (w) => w.harness.logs.filter((l) => l.startsWith("[DPS] prefs:"));

  const disk = { [KEY]: JSON.stringify({ v: 1, rows: saved }) };
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk });
  w.boot();
  const m = pgMatch(121917141);
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  for (let t = 0; t < 3000 && !w.harness.logs.some((l) => l.startsWith("[DPS] board shown")); t += 5) w.advance(5);
  assert.deepEqual(said(w), [], "shown before the answer");
  assert.ok(!w.boardHost().FindChildTraverse("NSRowHint").classes.has("NSRowHintOn"), "no hint before the answer (it would flash for a player who knows)");
  w.boardHost().FindChildTraverse("NSRowLabels").children[3].events.onactivate(); // ASSISTS -> KILL PARTICIPATION
  w.advance(20000);
  deq(names(w), ["SOULS / MIN", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "DAMAGE / MIN", "OBJ. DAMAGE / MIN", "HEALING ONLY"], "the saved rows, and the click");
  assert.ok(said(w).includes("[DPS] prefs: rows spm,kda,tpl,kp,dpm,odpm,healing (row 4 changed meanwhile: kept)"), said(w).join(" / "));
  deq(JSON.parse(disk[KEY]).rows, saved, "saved as shown");

  const disk2 = { [KEY]: JSON.stringify({ v: 1, rows: saved }) };
  const v = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk: disk2, offline: true });
  v.boot();
  present(v, pgMatch(121917141));
  v.advance(20000);
  assert.ok(said(v).includes("[DPS] prefs: no answer from the save page"));
  v.boardHost().FindChildTraverse("NSRowLabels").children[0].events.onactivate(); // TOTAL SOULS -> SOULS / MIN, page still down
  v.advance(20000);
  deq(JSON.parse(disk2[KEY]).rows, saved, "nothing written while the page never answered");
  v.web.offline = false;
  present(v, pgMatch(121917142));
  v.advance(30000);
  deq(names(v), ["SOULS / MIN", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "DAMAGE / MIN", "OBJ. DAMAGE / MIN", "HEALING ONLY"], "asked again on the next board: the saved rows");
  deq(JSON.parse(disk2[KEY]).rows, saved, "row 1's click and the saved row agree");
});

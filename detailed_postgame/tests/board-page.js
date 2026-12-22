// The board's page: surfaces, header, lead graph, commend button, damage breakdown, footer and sizes.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { MODULE, read, cssBody, check, boardCss, deq, findAll, enUS } = require("./harness.js");
const { pgMatch, bindAll, boardWorld, present, noBoardErrors, SHIPPED, timelineWorld } = require("./board-world.js");

check("board: torn paper surfaces use the stock commend plate as a full-strength mask stretched to each surface, no faint frame or light border is left", () => {
  // User 2026-10-26: dark edges around the header plates and the graph, and nothing looked like torn paper.
  // opacity-mask reads alpha (live); the stock rough_edge masks have alpha 255 everywhere and masked nothing.
  // How it could fail: a partial-strength mask leaves a faint frame; a surface is not stretched to its box; a
  // light rim comes back (user 2026-10-26: "I hate this light brown border"); an image of our own comes back
  // (user 2026-12-05: base-game images only; the stock post_game/commend_bg_psd has its rough edge in alpha).
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const column = read("panorama/layout/detailed_postgame/pg_column.xml");
  for (const m of css.matchAll(/opacity-mask:\s*url\("s2r:\/\/panorama\/images\/([\w/]+)\.vtex"\)\s*([\d.]+)?/g)) {
    if (m[1] === "post_game/hero_logo_mask_psd") continue; // the wordmark's diagonal fade, meant to be partial
    assert.equal(m[2] === undefined ? 1 : Number(m[2]), 1, `${m[1]} is used at full strength`);
  }
  const body = (sel) => {
    const found = cssBody(css, sel);
    assert.ok(found, `${sel} has a rule`);
    return found;
  };
  const px = (sel, prop) => Number(new RegExp(`(?:^|[\\s;])${prop}:\\s*(\\d+)px`).exec(body(sel))[1]);
  // [surface rule, the rule that sets its opacity-mask-scale]
  const surfaces = [
    [".NSHeadLeft", ".NSHeadSide"],
    [".NSHeadRight", ".NSHeadSide"],
    [".NSAward", ".NSAward"],
    [".NSGraphPlot", ".NSGraphPlot"],
    [".NSProgressTrack", ".NSProgressTrack"]
  ];
  for (const [sel, scaleSel] of surfaces) {
    assert.match(body(sel), /opacity-mask:\s*url\("s2r:\/\/panorama\/images\/post_game\/commend_bg_psd\.vtex"\)\s*1;/, `${sel} uses the stock commend plate`);
    const scaled = new RegExp(`\\n${scaleSel.replace(".", "\\.")}(?:,[^{]*)?\\s*\\{[^}]*opacity-mask-scale:\\s*100% 100%;`).test(css) ||
      new RegExp(`,\\s*${scaleSel.replace(".", "\\.")}\\s*\\{[^}]*opacity-mask-scale:\\s*100% 100%;`).test(css);
    assert.ok(scaled, `${sel}: the plate is stretched to the surface (opacity-mask-scale 100% 100% on ${scaleSel})`);
  }
  assert.doesNotMatch(css, /images\/detailed_postgame\/torn_/, "no torn mask of our own is left");
  const imageDir = path.join(MODULE, "panorama", "images", "detailed_postgame");
  assert.ok(!fs.existsSync(imageDir) || !fs.readdirSync(imageDir).some((f) => /^torn_/.test(f)), "no torn mask image is shipped");
  assert.ok(!/opacity-mask/.test(body(".NSPaper")), ".NSPaper (the stat columns) is not torn (user 2026-10-26)");
  for (const [name, text] of [["pg_board.css", css], ["pg_board.xml", board], ["pg_column.xml", column]]) assert.ok(!/TornRim|_rim\.vtex/.test(text), `${name}: no light rim over the tears`);
  // Objective drop lines: one panel each, outside the paper, ending 4 px into the icons (user 2026-10-29).
  {
    const js = read("panorama/scripts/detailed_postgame/pg_board.js");
    const end = Number(/const STEM_END = (\d+);/.exec(js)[1]);
    assert.equal(px(".NSGraphStems", "height"), end, ".NSGraphStems is STEM_END tall");
    assert.equal(end, px(".NSGraphPlot", "height") + px(".NSGraphTicks", "height") + 4, "the stems reach 4 px into the icons");
  }
  // Nothing that reaches past the paper may be cut (user 2026-11-13: drop lines below the paper and the final-lead
  // pill past its right edge were missing): the plot's opacity-mask cuts all its children to the torn paper, and a
  // panel's own box clips (rect( 0%, 100%, 100%, 0% ) is that box), so the marks are a noclip sibling of the plot
  // and the wipe ends with no clip.
  {
    const xml = read("panorama/layout/detailed_postgame/pg_board.xml");
    const js = read("panorama/scripts/detailed_postgame/pg_board.js");
    const plotAt = xml.indexOf('<Panel id="NSGraphPlot"');
    const drawAt = xml.indexOf('<Panel id="NSGraphDraw"');
    assert.ok(plotAt >= 0 && drawAt > plotAt, "NSGraphDraw follows NSGraphPlot in the layout");
    const plotXml = xml.slice(plotAt, drawAt);
    const opens = (plotXml.match(/<Panel\b(?:[^>]*[^\/>])?>/g) || []).length;
    assert.equal(opens, (plotXml.match(/<\/Panel>/g) || []).length, "NSGraphPlot is closed before NSGraphDraw: the marks are not inside the masked paper");
    assert.ok(plotXml.includes('id="NSGraphCanvas"'), "the line canvas stays on the masked paper");
    const drawXml = xml.slice(drawAt, xml.indexOf("</Panel>\n\t\t\t\t<!--", drawAt));
    for (const id of ["NSGraphMarks", "NSGraphPeak1", "NSGraphPeak2"]) assert.ok(drawXml.includes(`id="${id}"`), `${id} is in NSGraphDraw`);
    // The end tag hangs past the paper: in its own unclipped layer, not in NSGraphDraw (its wipe clip cut it off live, 2026-12-10).
    assert.ok(!drawXml.includes('id="NSGraphEnd"'), "NSGraphEnd is not in the wiped NSGraphDraw");
    assert.match(read("panorama/layout/detailed_postgame/pg_board.xml"), /<Panel class="NSBoard"[^>]*>[^]*?<Panel id="NSGraphOver" class="NSGraphOver"[^>]*>\s*<Panel id="NSGraphAxis"[^>]*\/>\s*<Label id="NSGraphEnd"[^]*<Panel id="NSFrame"/, "NSGraphEnd is in NSGraphOver, a layer of the board root (not in the fading frame)");
    assert.match(body(".NSGraphOver"), /width:\s*100%;\s*height:\s*100%;/, "NSGraphOver covers the board root");
    assert.ok(/opacity-mask:/.test(body(".NSGraphPlot")), "(the plot is the masked panel)");
    assert.ok(!/opacity-mask:/.test(body(".NSGraphDraw")), "NSGraphDraw has no mask");
    for (const sel of [".NSGraph", ".NSGraphDraw", ".NSGraphStems"]) assert.match(body(sel), /overflow:\s*noclip;/, `${sel} does not clip what passes its box`);
    assert.match(body(".NSGraphDraw"), /ignore-parent-flow:\s*true;/, "NSGraphDraw lies over the plot");
    assert.equal(px(".NSGraphDraw", "width"), px(".NSGraphPlot", "width"), "NSGraphDraw is as wide as the plot");
    assert.equal(px(".NSGraphDraw", "height"), px(".NSGraphPlot", "height"), "NSGraphDraw is as tall as the plot");
    assert.ok(/style\.clip = f >= 1 \? "none" :/.test(js), "the wipe ends with clip none");
    assert.ok(!/f >= 1 \? "rect/.test(js), "no full-box clip is left after the wipe");
  }
});

check("board: ids the scripts look up exist in their layouts; classes they set have rules", () => {
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const column = read("panorama/layout/detailed_postgame/pg_column.xml");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = boardCss();
  const idsIn = (xml) => new Set([...xml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const boardIds = idsIn(board);
  const used = new Set();
  for (const m of js.matchAll(/ctx\.FindChildTraverse\([`"]([A-Za-z0-9]+)(\$\{i\})?/g)) {
    if (m[2]) for (const i of [1, 2]) used.add(`${m[1]}${i}`);
    else used.add(m[1]);
  }
  // bindUI binds the ids named in the PANEL_IDS / TEAM_IDS tables (team ids take 1 and 2 after them).
  const tableIds = (name) => [...(js.match(new RegExp(`const ${name} = \\{([^}]*)\\}`)) || [, ""])[1].matchAll(/: "([A-Za-z0-9]+)"/g)].map((m) => m[1]);
  assert.ok(tableIds("PANEL_IDS").length >= 25 && tableIds("TEAM_IDS").length >= 5, "board id tables not parsed");
  for (const id of tableIds("PANEL_IDS")) used.add(id);
  for (const id of tableIds("TEAM_IDS")) for (const i of [1, 2]) used.add(`${id}${i}`);
  assert.ok(used.size >= 12, `only ${used.size} board lookups parsed`);
  for (const id of used) assert.ok(boardIds.has(id), `#${id} missing from pg_board.xml`);
  const columnIds = idsIn(column);
  const columnUsed = [...js.matchAll(/column\.FindChildTraverse\("([A-Za-z0-9]+)"\)/g)].map((m) => m[1]);
  assert.ok(columnUsed.length >= 4, `only ${columnUsed.length} column lookups parsed`);
  for (const id of columnUsed) assert.ok(columnIds.has(id), `#${id} missing from pg_column.xml`);
  // Panels created under a stock row take the scoreboard's sheets (live), so the column layout includes ours.
  for (const xml of [board, column]) assert.ok(xml.includes("s2r://panorama/styles/detailed_postgame/pg_board.vcss_c"), "board stylesheet included");
  assert.match(read("panorama/scripts/detailed_postgame/pg_loader.js"), /"file:\/\/\{resources\}\/layout\/detailed_postgame\/pg_board\.xml"/);
  assert.match(js, /"file:\/\/\{resources\}\/layout\/detailed_postgame\/pg_column\.xml"/);
  const rules = new Set([...css.matchAll(/\.([A-Za-z][A-Za-z0-9_]*)/g)].map((m) => m[1]));
  const set = new Set();
  for (const m of js.matchAll(/class: "([^"$]+)"/g)) m[1].split(/\s+/).forEach((c) => set.add(c));
  for (const m of js.matchAll(/(?:AddClass|SetHasClass|RemoveClass)\("([A-Za-z0-9_]+)"/g)) set.add(m[1]);
  for (const m of js.matchAll(/teamClass\([^,]+, "([A-Za-z0-9]+)"/g)) set.add(`${m[1]}Team1`).add(`${m[1]}Team2`);
  for (const key of ["souls", "kills", "assists", "pdmg", "odmg", "heal"]) set.add(`NSBest_${key}`);
  for (const key of ["troopers", "neutrals", "breakables", "bonus", "kills", "objectives", "urn", "assists", "denies"]) set.add(`NSSrc_${key}`);
  for (const c of set) assert.ok(rules.has(c), `.${c} has no rule in pg_board.css`);
});

check("board: the header shows the stock game mode on its own line over the match id, also when it binds late; an unbound label shows the id alone", () => {
  // User 2026-11-14: Standard / Ranked was not shown (the board hides the stock .MatchMode label).
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const modes = () => w.page.FindChildTraverse("ScoreboardScreen").Children().filter((k) => k.BHasClass("MatchMode"));
  const m = pgMatch(121917141);
  present(w, m);
  assert.equal(w.text("NSMatch"), "MATCH 121917141", "unbound {s:match_mode}: the id alone");
  assert.equal(w.text("NSMode"), "", "and no mode line");
  for (const k of modes()) bindAll(k, "{s:match_mode}");
  w.page.__dialog.match_mode = "Ranked";
  w.advance(4000);
  // The mode on its own line over the id (one line was cut with an ellipsis, user 2026-11-23).
  deq([w.text("NSMode"), w.text("NSMatch")], ["RANKED", "MATCH 121917141"], "a late bind is picked up");
  const n = pgMatch(121880956, { swap: true, win: 2 });
  present(w, n);
  w.page.__dialog.match_mode = "Standard";
  w.advance(4000);
  deq([w.text("NSMode"), w.text("NSMatch")], ["STANDARD", "MATCH 121880956"], "the next match shows its own mode");
});

check("board: the soul lead is one smooth line over a soft area on a canvas, coloured by who leads, with objective dots on the line, both peaks and the final lead", () => {
  // User 2026-10-26: "reimagine the graph and don't make this bars".
  // How it could fail: bars come back; the line misses a scanned point or swings past it between points
  // (an overshoot invents a lead nobody had); a lead change is drawn in one colour or leaves a gap at zero;
  // a point is NaN or off the canvas; a dot, peak or final-lead label sits away from the line or names the
  // wrong side; the captions miss the header's team names or keep stale ones; the reveal never finishes.
  const m = pgMatch(121685912);
  const T = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  // Team 1 ahead for the first half (peak +12.5K), team 2 for the second (peak -12.5K); the totals decide the end.
  // A two-column fight spike at 30-33 % tests that the line does not swing past the points around it.
  const bump = (f) => Math.round(6250 * Math.sin(2 * Math.PI * f)) + (f > 0.29 && f < 0.335 ? 2500 : 0);
  const duration = m.minutes * 60 + m.seconds;
  const lanes = [[[300, 520], [700, -1], [-1, -1]], [[410, 600], [800, 1200], [-1, 1300]], [[350, -1], [-1, -1], [-1, -1]]];
  const w = boardWorld({ graph: { duration, souls: T, values: (f) => [Math.round(T[0] * f) + bump(f), Math.round(T[1] * f) - bump(f)], lanes } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const host = w.boardHost();
  const canvas = host.FindChildTraverse("NSGraphCanvas");
  assert.ok(canvas && canvas.paneltype === "UICanvas", "drawn on a UICanvas");
  const geoLine = w.harness.logs.find((l) => l.startsWith("[DPS] graph: chart ")) || "";
  const geo = /chart (\d+)x(\d+), zero (\d+), half (\d+), scale (\d+)/.exec(geoLine);
  assert.ok(geo, `geometry logged: ${geoLine}`);
  const [W, H, Z, HALF, SCALE] = geo.slice(1).map(Number);
  const logged = (kind) => w.harness.logs.filter((l) => l.startsWith(`[DPS] data ${kind} + `)).map((l) => JSON.parse(l.slice(`[DPS] data ${kind} + `.length)));
  const lead = logged("series").map((p) => ({ x: p.t / duration * W, y: Z - (p.a - p.b) / SCALE * HALF, l: p.a - p.b }));
  assert.ok(lead.length >= 30 && lead.some((p) => p.l > 0) && lead.some((p) => p.l < 0), "the test lead changes sides");
  const draws = canvas.__draws || [];
  for (const d of draws) {
    assert.equal(d.pts.length, d.n * 2, "nPoints matches the array");
    assert.ok(d.pts.every(Number.isFinite), "finite points");
    for (let i = 0; i < d.pts.length; i += 2) assert.ok(d.pts[i] >= -0.5 && d.pts[i] <= 1600.5 && d.pts[i + 1] >= -0.5 && d.pts[i + 1] <= H + 0.5, `on the canvas: ${d.pts[i]},${d.pts[i + 1]}`);
    assert.match(String(d.color), /^#[0-9A-F]{8}$/i, "colours are #RRGGBBAA");
  }
  const team = (color) => { const n = parseInt(color.slice(1, 7), 16); return ((n >> 16) & 255) > (n & 255) ? 1 : 2; };
  // The area is drawn as zig-zags (every point pair shares its x); the line is the thin opaque polyline.
  const zigzag = (d) => { for (let i = 0; i + 2 < d.pts.length; i += 4) if (d.pts[i] !== d.pts[i + 2]) return false; return d.n >= 4; };
  // Amber (team 1 ahead) stays above zero, blue below; the runs meet at zero.
  const lines = draws.filter((d) => d.thickness <= 4 && /FF$/i.test(d.color) && d.n > 2 && !zigzag(d));
  assert.ok(lines.some((d) => team(d.color) === 1) && lines.some((d) => team(d.color) === 2), "both colours");
  for (const d of lines) for (let i = 1; i < d.pts.length; i += 2) assert.ok(team(d.color) === 1 ? d.pts[i] <= Z + 0.6 : d.pts[i] >= Z - 0.6, "a run stays on its side of zero");
  assert.ok(lines.some((d) => Math.abs(d.pts[1] - Z) < 0.6 && d.pts[0] > 1) && lines.some((d) => Math.abs(d.pts[d.pts.length - 1] - Z) < 0.6 && d.pts[d.pts.length - 2] < W - 1), "the runs meet at zero where the lead changes sides");
  const all = [];
  for (const d of lines) for (let i = 0; i < d.pts.length; i += 2) all.push([d.pts[i], d.pts[i + 1]]);
  all.sort((p, q) => p[0] - q[0]);
  const yAt = (x) => {
    const k = all.findIndex((p) => p[0] >= x);
    if (k <= 0) return all[Math.max(0, k)][1];
    const [x0, y0] = all[k - 1];
    const [x1, y1] = all[k];
    return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  };
  for (const p of lead) assert.ok(Math.abs(yAt(p.x) - p.y) <= 1.5, `through (${p.x.toFixed(1)}, ${p.y.toFixed(1)}): ${yAt(p.x).toFixed(1)}`);
  const knots = [{ x: 0, y: Z }].concat(lead);
  for (let i = 1; i < knots.length; i++) {
    const lo = Math.min(knots[i - 1].y, knots[i].y) - 0.6;
    const hi = Math.max(knots[i - 1].y, knots[i].y) + 0.6;
    for (const [x, y] of all) if (x > knots[i - 1].x + 0.01 && x < knots[i].x - 0.01) assert.ok(y >= lo && y <= hi, `no swing past the points between ${i - 1} and ${i} (${y.toFixed(1)} outside ${lo.toFixed(1)}..${hi.toFixed(1)})`);
  }
  // The soft area under the line, in both colours.
  const fills = draws.filter(zigzag);
  assert.ok(fills.some((d) => team(d.color) === 1) && fills.some((d) => team(d.color) === 2), "the area under the line in both colours");
  // Objective dots sit on the line in the colour of the team that took the objective.
  const events = logged("events");
  assert.ok(events.length >= 8, `objectives read: ${events.length}`);
  const px = (p, key) => parseFloat(String(p.style[key] || "0"));
  const dots = findAll(host, "Panel").filter((p) => p.valid && p.classes.has("NSGraphObj"));
  assert.equal(dots.length, events.length, "one dot per objective");
  events.forEach((e, i) => {
    const dot = dots[i];
    const cx = px(dot, "marginLeft") + 5;
    const cy = px(dot, "marginTop") + 5;
    assert.ok(Math.abs(cx - e.t / duration * W) <= 1.5 && Math.abs(cy - yAt(cx)) <= 2, `objective ${i} on the line`);
    assert.ok(dot.classes.has(e.killer === 2 ? "NSObjTeam2" : "NSObjTeam1"), `objective ${i} in the taker's colour`);
  });
  // Peaks and the final lead.
  const text = (p) => String(p.__text ?? p.text ?? "");
  const best = (sign) => lead.reduce((b, p) => (sign * p.l > sign * b.l ? p : b), { l: 0 });
  for (const [sign, side] of [[1, 1], [-1, 2]]) {
    const peak = host.FindChildTraverse(`NSGraphPeak${side}`);
    assert.ok(peak && peak.classes.has("NSOn"), `team ${side} peak shown`);
    assert.ok(text(peak).includes(`+${(Math.abs(best(sign).l) / 1000).toFixed(1)}K`), `team ${side} peak value: ${text(peak)}`);
  }
  const last = lead[lead.length - 1];
  const end = host.FindChildTraverse("NSGraphEnd");
  assert.equal(text(end), `+${(Math.abs(last.l) / 1000).toFixed(1)}K`, "the final lead");
  assert.ok(end.classes.has(last.l < 0 ? "NSEndTeam2" : "NSEndTeam1"), "in the leader's colour");
  // Placed in the board root's layer from the graph's window position (placeEndTag; the harness has no layout): level with the line's end.
  assert.match(read("panorama/scripts/detailed_postgame/pg_board.js"), /board\.endY = pillY;[^]*marginTop: `\$\{\(\(d\.y - r\.y\) \/ s \+ \(\(board\.endY \|\| 11\) - 11\) \* k\)/, "level with the line's end");
  // The souls axis (user 2026-12-10, like the stock Graphs screen): plain souls at the guides, full and half scale each way and 0.
  const axisText = host.FindChildTraverse("NSGraphAxis").Children().map(text);
  const num = (t) => Number(t.replace(/K$/, "")) * 1000;
  assert.ok(axisText.length === 5 && axisText[2] === "0" && axisText[0] === axisText[4] && axisText[1] === axisText[3], `the axis: ${axisText}`);
  assert.ok(axisText.slice(0, 2).every((t) => /^\d+(\.\d)?K$/.test(t)) && num(axisText[0]) === 2 * num(axisText[1]) && num(axisText[0]) >= Math.abs(last.l), `souls in K (user: "in k like 20k"), the full scale on top: ${axisText}`);
  // Captions name the header's teams.
  assert.ok(text(host.FindChildTraverse("NSGraphTop")).includes("HIDDEN KING") && text(host.FindChildTraverse("NSGraphBottom")).includes("ARCHMOTHER"), "captions from the header");
  // No match cards here: a forged Observer HUD handoff (OHM1 on ClientUI_FireOutput) changes nothing.
  w.fire("ClientUI_FireOutput", `OHM1:${JSON.stringify({ a: m.teams[0].map((p) => Number(p.account)), b: m.teams[1].map((p) => Number(p.account)), t: [["Night Owls", "NOW", ""], ["Brass Saints", "BRS", ""]], r: ["", ""], w: 0, id: "", at: 7000 })}`);
  w.advance(500);
  assert.ok(text(host.FindChildTraverse("NSGraphTop")).includes("HIDDEN KING") && text(host.FindChildTraverse("NSGraphBottom")).includes("ARCHMOTHER"), "captions keep the stock names");
  // The reveal finishes.
  assert.equal(String(host.FindChildTraverse("NSGraphDraw").style.clip), "none", "fully revealed: no clip");
  // How it failed live (2026-10-29, 1600x900): 1 px strokes are 0.83 screen px at UI scale 0.83 and drop out
  // by sub-pixel position (the 5:00 guide and most objective drop lines were missing). Nothing under 2 px.
  const painted = host.FindChildTraverse("NSGraphCanvas").__draws || [];
  assert.ok(painted.length >= 10, `strokes painted: ${painted.length}`);
  const thin = painted.filter((d) => d.thickness < 2);
  deq(thin.map((d) => `${d.thickness}px ${d.color}`), [], "every canvas stroke is at least 2 px");
  // The drop lines (user 2026-10-29: the canvas part and the part below the paper did not match): none on the
  // canvas; one panel per objective from 7 px under its dot to 4 px into its icon, centred on the dot.
  deq(painted.filter((d) => d.color === "#FFEFD722").map((d) => d.pts), [], "no drop line on the canvas");
  const stems = host.FindChildTraverse("NSGraphStems").children.filter((c) => c.valid);
  const icons = host.FindChildTraverse("NSGraphEvents").children.filter((c) => c.valid);
  const objDots = host.FindChildTraverse("NSGraphMarks").children.filter((c) => c.valid && c.classes.has("NSGraphObj"));
  assert.ok(icons.length >= 5 && stems.length === icons.length && objDots.length === icons.length, `stems ${stems.length}, icons ${icons.length}, dots ${objDots.length}`);
  for (const d of objDots) {
    const cx = px(d, "marginLeft") + 5;
    const cy = px(d, "marginTop") + 5;
    const stem = stems.find((st) => Math.abs(px(st, "marginLeft") + 1 - cx) < 0.6);
    assert.ok(stem, `a stem under the dot at x ${cx}`);
    assert.ok(Math.abs(px(stem, "marginTop") - (cy + 7)) < 0.6, `stem starts under its dot: ${px(stem, "marginTop")} vs ${cy + 7}`);
    assert.ok(Math.abs(px(stem, "marginTop") + px(stem, "height") - 134) < 0.6, "stem ends 4 px into the icon");
  }
  assert.ok(noBoardErrors(w));
});

check("board: the stock commend button stays in its row, floats over the card and shows only while the card is hovered", () => {
  // User 2026-11-14: the board hid the row's .CommendContainer with the other stock row children.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const row = rows[0];
  const box = row.children.find((k) => k.classes.has("CommendContainer"));
  const button = box.FindChildTraverse("CommendPlayerButton");
  assert.equal(box.GetParent(), row, "never reparented");
  assert.notEqual(String(box.style.visibility), "collapse", "the container is not hidden");
  assert.equal(String(box.style.margin), "0px 0px -56px 0px", "it takes no room in the column");
  assert.equal(String(button.style.opacity), "0", "hidden until the card is hovered");
  assert.equal(String(button.style.horizontalAlign), "left", "commend at the portrait's top left (user 2026-11-23)");
  assert.equal(String(box.FindChildTraverse("LocalPlayerIdentifier").style.visibility), "collapse", "no stock local-player caret on the card");
  // The stock Create Build button: in its own parent, moved before the board's column, top right, hidden until hovered.
  const build = row.FindChildTraverse("CopyBuildButton");
  const main = row.FindChildTraverse("ItemsContainer").GetParent();
  assert.equal(build.GetParent(), main, "Create Build never reparented");
  const column = main.children.find((k) => k.classes.has("NSColumnTeam1"));
  assert.equal(main.children.indexOf(build), main.children.indexOf(column) - 1, "just before the column, over the portrait");
  deq([String(build.style.visibility), String(build.style.horizontalAlign), String(build.style.margin), String(build.style.opacity)],
    ["visible", "right", "4px 4px -32px 0px", "0"], "top right, no room taken, hidden until hovered");
  // Symmetric with commend: the same 28 px round button, 4 px in from its corner (user 2026-11-23).
  deq([build.style.width, build.style.height, button.style.width, button.style.height, button.style.margin, String(button.style.horizontalAlign)],
    ["28px", "28px", "28px", "28px", "4px 0px 0px 4px", "left"], "same size, mirrored inset");
  assert.equal(typeof row.events.onmouseover, "function", "the card listens for the mouse");
  let reads = 0;
  row.BHasHoverStyle = function () { reads++; return !!this.hovered; };
  row.hovered = true;
  row.events.onmouseover();
  w.advance(300);
  assert.equal(String(button.style.opacity), "1", "shown while the card is hovered");
  assert.equal(String(build.style.opacity), "1", "Create Build shown with it");
  rows[1].hovered = true;
  row.hovered = false;
  rows[1].BHasHoverStyle = function () { return !!this.hovered; };
  rows[1].events.onmouseover();
  const other = rows[1].children.find((k) => k.classes.has("CommendContainer")).FindChildTraverse("CommendPlayerButton");
  deq([String(button.style.opacity), String(other.style.opacity)], ["0", "1"], "the mouse moved to the next card");
  rows[1].hovered = false;
  w.advance(300);
  assert.equal(String(other.style.opacity), "0", "hidden once the mouse left");
  assert.equal(String(build.style.opacity), "0", "Create Build hidden on the other card");
  const after = reads;
  w.advance(5000);
  assert.equal(reads, after, "nothing is polled once the mouse left");
  assert.ok(noBoardErrors(w));
});

check("copy: a click on the header match id copies it the stock way, says so, and comes back; a failing stock route falls back to a selected TextEntry", () => {
  // How it could fail: the label takes no click (hittest off, or an ancestor blocks children); the stock event
  // does not reach the page; the feedback
  // stays, or an old timer overwrites a newer match; a throwing route leaves nothing copied or claims success.
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  assert.match(board, /<Label id="NSMatch"[^>]*hittest="true"[^>]*onmouseover="UIShowTextTooltip\( #Citadel_PostGame_CopyMatchID \)"[^>]*onmouseout="UIHideTextTooltip\(\)"/);
  assert.ok(!/hittestchildren="false"/.test(board), "no ancestor blocks the label");
  assert.match(board, /<TextEntry id="NSCopyEntry" class="NSCopyEntry" hittest="false"/);
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const a = pgMatch(121685912);
  present(w, a);
  w.advance(20000);
  const label = w.boardHost().FindChildTraverse("NSMatch");
  assert.equal(w.text("NSMatch"), "MATCH 121685912");
  assert.equal(typeof label.events.onactivate, "function", "the label has a click handler");
  label.events.onactivate();
  // The page callback copies the page's match id; the source only anchors the stock feedback (0x181b2bcb0).
  deq(w.copy.stock.map((p) => p === label), [true], "CitadelPostGameCopyMatchID from #NSMatch");
  deq(w.copy.entry, [], "no fallback needed");
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED");
  assert.ok(label.BHasClass("NSCopied"));
  w.advance(1000);
  label.events.onactivate(); // a second click restarts the feedback
  w.advance(1000);
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED", "the first click's timer does not end the second's");
  w.advance(1000);
  assert.equal(w.text("NSMatch"), "MATCH 121685912");
  assert.ok(!label.BHasClass("NSCopied"));
  // The next match on the reused rows while "copied" shows: its own id, no stale restore.
  label.events.onactivate();
  const b = pgMatch(121917141, { swap: true, win: 2 });
  present(w, b);
  w.advance(3000);
  assert.equal(w.text("NSMatch"), "MATCH 121917141");
  assert.ok(!label.BHasClass("NSCopied"));
  // A throwing stock route: the id goes through the selected TextEntry instead.
  w.copy.stockThrows = true;
  label.events.onactivate();
  deq(w.copy.entry, [{ text: "121917141", selected: true, focused: true }], "fallback copies the bare id");
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED");
  assert.ok(w.harness.logs.some((l) => l === "[DPS] match id copied (entry)"));
  assert.ok(noBoardErrors(w));
});

check("board: objective owners follow the page's own left team (viewer-relative, seen 2026-11-13 on 6861); no side information drops the lanes", () => {
  // How it could fail: the left label is taken for team 1 again (every owner mirrored when team 2 is on the left),
  // or sides are guessed when neither the lane heroes nor the picked button say which team is on the left.
  const run = (extra) => {
    const a = pgMatch(121685912);
    const souls = a.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
    const graph = Object.assign({ duration: a.minutes * 60 + a.seconds, souls, lanes: [[[478, 700], [-1, -1], [-1, -1]]] }, extra);
    const w = boardWorld({ graph });
    w.boot();
    w.fill(a);
    w.fire("CitadelMatchDetailsUpdated", a.id);
    w.advance(30000);
    const tag = "[DPS] data events + ";
    const events = w.harness.logs.filter((l) => l.startsWith(tag)).map((l) => JSON.parse(l.slice(tag.length)));
    return { events, logs: w.harness.logs.filter((l) => l.startsWith("[DPS] scan: lane ")) };
  };
  // The mock lane says team 1's structure falls at 478 and team 2's at 700, whichever side the page shows team 1 on.
  const right = [{ t: 478, tier: "Tier 1", owner: 1, killer: 2 }, { t: 700, tier: "Tier 1", owner: 2, killer: 1 }];
  // The mock repeats one lane for every pick, so each event comes once per lane read.
  const same = (events) => assert.deepEqual([...new Set(events.map((e) => `${e.t}:${e.owner}:${e.killer}`))], right.map((e) => `${e.t}:${e.owner}:${e.killer}`));
  const t1 = run({ left: 1 });
  same(t1.events);
  assert.match(t1.logs[0], /left team 1 by lane heroes, left heroes \d+,\d+$/, t1.logs.join("|"));
  const t2 = run({ left: 2 });
  same(t2.events);
  assert.match(t2.logs[0], /left team 2 by lane heroes, left heroes \d+,\d+$/, t2.logs.join("|"));
  const b2 = run({ left: 2, sides: "button" });
  same(b2.events);
  assert.match(b2.logs[0], /left team 2 by picked button, left heroes (\d+,){5}\d+$/, b2.logs.join("|"));
  same(run({ left: 1, sides: "button" }).events);
  const none = run({ left: 2, sides: "none" });
  assert.equal(none.events.length, 0, "no side information: no objectives drawn");
  assert.match(none.logs[0], /left team unknown, objectives dropped: none \(/, none.logs.join("|"));
});

check("board: a screen narrower than 1784 px (1600 + the end tag's 84 px overhang and 8 px, both sides) sets one ui-scale on the frame and the stock scoreboard (never a transform); 16:9, 16:10 and 21:9 write nothing; width 0 retries; teardown resets", () => {
  // How it could fail: a wide screen gets a ui-scale or a transform (the board moves); the transform approach comes back (it clips at the page width); 4:3 or 5:4 scales only one of the two subtrees
  // (rows and header drift apart); the factor is read before the layout exists and sticks; a resize is never seen;
  // the scale outlives teardown; a rebuild (next match) drops the ui-scale; the log line repeats on every 1 s check.
  const fits = (w) => w.harness.logs.filter((l) => /fit: width/.test(l));
  const subjects = (w) => [w.boardHost().FindChildTraverse("NSFrame"), w.scoreboard];
  const size = (w, virtual, uiScale = 1) => Object.assign(w.boardHost(), { actuallayoutwidth: virtual * uiScale, actualuiscale_x: uiScale });
  const noTransform = (p) => ["preTransformScale2d", "transformOrigin"].forEach((k) => assert.equal(p.style[k], undefined, `no ${k} on ${p.id || p.type}`));
  const untouched = (w) => subjects(w).forEach((p) => {
    assert.ok([undefined, "", "100%"].includes(p.style.uiScale), `no ui-scale on ${p.id || p.type}: ${p.style.uiScale}`);
    noTransform(p);
  });
  for (const width of [1920, 1784, 2560]) {
    const w = boardWorld();
    w.boot();
    size(w, width, 1);
    present(w, pgMatch(121685912));
    w.advance(5000);
    assert.equal(w.shown(), 1, "built");
    untouched(w);
    assert.equal(String(w.scoreboard.style.marginTop), "129px", `${width}: the rows stay where they were`);
    assert.equal(fits(w).length, 0, `${width}: no fit line`);
  }
  for (const [width, factor, top, uiScale] of [[1728, "0.968", "125.58px", 1], [1440, "0.807", "108.35px", 1], [1350, "0.756", "102.89px", 1], [1440, "0.807", "108.35px", 2]]) {
    const w = boardWorld();
    w.boot();
    size(w, width, uiScale);
    present(w, pgMatch(121685912));
    w.advance(5000);
    const pct = `${(Number(factor) * 100).toFixed(1)}%`;
    subjects(w).forEach((p) => {
      assert.equal(p.style.uiScale, pct, `${width}: one ui-scale on ${p.id || p.type}`);
      noTransform(p);
    });
    assert.equal(String(w.scoreboard.style.marginTop), top, `${width}: the scoreboard starts where the scaled frame's rows start`);
    deq(fits(w).map((l) => l.replace(/^\[\w+\] /, "")), [`fit: width ${width}, scale ${factor}`], "one line, not one per check");
    w.advance(5000);
    assert.equal(fits(w).length, 1, "an unchanged factor logs and writes nothing again");
    // The next match rebuilds the board: layoutScoreboard and the teardown reset must not leave 100% behind.
    present(w, pgMatch(121685913));
    w.advance(5000);
    subjects(w).forEach((p) => {
      assert.equal(p.style.uiScale, pct, `${width}: a rebuild keeps the ui-scale on ${p.id || p.type}`);
      noTransform(p);
    });
    assert.equal(String(w.scoreboard.style.marginTop), top, `${width}: a rebuild keeps the margin`);
    assert.equal(fits(w).length, 1, "a rebuild logs no second line");
  }
  const w = boardWorld();
  w.boot();
  size(w, 0, 1);
  present(w, pgMatch(121685912));
  w.advance(5000);
  untouched(w);
  assert.equal(fits(w).length, 0, "width 0 writes nothing");
  size(w, 1440, 1);
  w.advance(1100);
  subjects(w).forEach((p) => assert.equal(p.style.uiScale, "80.7%", "the 1 s check retried"));
  size(w, 1920, 1);
  w.advance(1100);
  untouched(w);
  assert.equal(String(w.scoreboard.style.marginTop), "129px", "a resize back to 16:9 restores the margin");
  size(w, 1350, 1);
  w.advance(1100);
  subjects(w).forEach((p) => assert.equal(p.style.uiScale, "75.6%", "a resize is seen"));
  assert.equal(fits(w).length, 3, "one line per change");
  w.boardHost().NSStop();
  untouched(w);
  assert.equal(String(w.scoreboard.style.marginTop), "129px", "teardown resets the margin");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.ok(/board\.fitScale = 1;\s*fitWrite\(1\);/.test(js), "teardown resets the factor");
  assert.ok(noBoardErrors(w));
});

check("board: the damage breakdown lists each player's Damage Dealt by Type under the PLAYER DAMAGE total (largest first, bars on one scale for all 12, icons by name) in place of the stats; the key is fixed Ctrl+Shift+F8 and the look is Paper only", () => {
  // Ported from observer_hud's check of the same name, minus its editor-set look and key (this fork has neither).
  const { w, players, cols } = timelineWorld();
  const host = w.boardHost();
  const btn = host.FindChildTraverse("NSViewBtn");
  const items = (k) => cols[k].parent.FindChildTraverse("ItemsContainer");
  assert.equal(btn.__text, "DAMAGE BREAKDOWN");
  assert.ok(!cols[0].classes.has("NSDmgOn") && items(0).style.visibility !== "collapse", "the stats show first");
  btn.events.onactivate();
  assert.ok(host.classes.has("NSDamageView") && cols.every((c) => c.classes.has("NSDmgOn")), "the board and every column switch");
  assert.ok(cols.every((c, k) => items(k).style.visibility === "collapse"), "the stock item grid gives the list its room");
  assert.equal(btn.__text, "SHOW STATS");
  const lines = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSDmgLine") && !p.classes.has("NSOff"));
  const label = (line, cls) => findAll(line, "Label").find((l) => l.classes.has(cls)).__text;
  const num = (t) => Number(String(t).replace(/,/g, ""));
  let top = 0;
  players.forEach((p, k) => {
    const ls = lines(k);
    assert.equal(ls.length, 4, `player ${k}: gun, headshots, melee and one ability`);
    const values = ls.map((l) => num(label(l, "NSDmgValue")));
    deq(values, values.slice().sort((x, y) => y - x), `player ${k}: largest first`);
    assert.equal(values.reduce((a, v) => a + v, 0), p.player_dmg, `player ${k}: the lines add up to PLAYER DAMAGE`);
    assert.equal(findAll(cols[k], "Label").find((l) => l.id === "NSDmgTotalValue").__text, enUS(p.player_dmg), "the total over the list");
    top = Math.max(top, ...values);
  });
  // One scale: each bar is its line over the board's largest single line.
  players.forEach((_, k) => lines(k).forEach((l) => {
    const bar = findAll(l, "Panel").find((x) => x.classes.has("NSDmgBar"));
    assert.equal(bar.style.width, `${(100 * num(label(l, "NSDmgValue")) / top).toFixed(1)}%`);
  }));
  const gun = lines(0).find((l) => label(l, "NSDmgName") === "Gun Damage");
  assert.ok(gun.classes.has("NSDmg_gun") && findAll(gun, "Image")[0].src === "file://{images}/hud/abilities/weapon_damage.psd", "gun damage: its class and the stock icon");
  const melee = lines(0).find((l) => label(l, "NSDmgName") === "Melee");
  assert.ok(melee.classes.has("NSDmg_melee"));
  const ability = lines(0).find((l) => label(l, "NSDmgName") === "Singularity");
  assert.ok(ability.classes.has("NSDmg_ability") && !ability.classes.has("NSDmgNoIcon") && findAll(ability, "Image")[0].src === "file://{images}/hud/abilities/sumo/sumo_vacuum.psd", "an ability: its icon by English name");
  btn.events.onactivate();
  assert.ok(!host.classes.has("NSDamageView") && cols.every((c, k) => !c.classes.has("NSDmgOn") && items(k).style.visibility === "visible"), "back to the stats");

  // The fixed key: Ctrl+Shift+F8, the only bind, only while the Scoreboard screen of an open page shows.
  deq(Object.keys(w.harness.keys || {}), ["mod_ctrl+mod_shift+key_f8"], "the one fixed shortcut is bound, no other");
  assert.ok(w.harness.logs.includes("[DPS] shortcut: Ctrl+Shift+F8 bound"));
  const key = w.harness.keys["mod_ctrl+mod_shift+key_f8"];
  w.selectScreen("ScoreboardScreen");
  key();
  assert.ok(host.classes.has("NSDamageView") && btn.__text === "SHOW STATS", "the key opens the breakdown");
  key();
  assert.ok(!host.classes.has("NSDamageView"), "and closes it");
  w.selectScreen("GraphsScreen");
  key();
  assert.ok(!host.classes.has("NSDamageView"), "another post-game screen: the key does nothing");
  assert.ok(w.harness.logs.includes("[DPS] shortcut: ignored (not the Scoreboard screen)"), "and says why");

  // Paper only: no look switch, no editor config is read (the HUD's OHPG1:cfg: relay is not here), the Clean look never applies.
  assert.ok(!host.FindChildTraverse("NSLookBtn"), "no look switch on the board");
  w.fire("ClientUI_FireOutput", `OHPG1:cfg:${JSON.stringify({ look: "clean", key: "mod_ctrl+key_k" })}`);
  w.advance(3000);
  assert.ok(!host.classes.has("NSClean") && cols.every((c) => !c.classes.has("NSClean")), "no Clean look, whatever is sent");
  deq(Object.keys(w.harness.keys), ["mod_ctrl+mod_shift+key_f8"], "and the key stays fixed");
  assert.equal(w.scoreboard.FindChildTraverse("Team1").style.width, "702px", "Paper: 105 px columns, 702 px team");
  // No removed identifier is left in the scripts, styles or layouts.
  const gone = /setLook|onPgConfig|PG_ASK|PG_HELLO|NSLookBtn|NSClean|OHState|OHPG1|\bcardStore\b|CARD_STORE/;
  for (const f of SHIPPED.filter((x) => /\.(js|css|xml)$/.test(x))) {
    const t = read(`panorama/${f}`);
    const m = t.match(gone);
    assert.ok(!m, `${f}: ${m && m[0]} is removed`);
  }
  assert.ok(noBoardErrors(w));
});

check("board: the stock footer nav and REPLAY button are hidden on the board, pop in on hover and for 5 s when the board first shows, and are exactly stock off the board", () => {
  // How it could fail: they stay over the bottom of the board; the hidden nav cannot be hovered (hit testing off, or the events on a panel that never gets the hover);
  // the intro never ends or never starts again on a screen switch; the mouse leaving hides at once (no grace) or while the mouse is still on a child; an inline
  // style outlives the board (other screens, page hidden, teardown); the stock REPLAY button's own events are replaced; the loop polls per frame.
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.match(js, /const FOOT_INTRO_S = 5;/, "5 s intro");
  assert.match(js, /function footClear\(panel\) \{\s*css\(panel, FOOT_STOCK\);/, "restored with explicit stock values, not null");
  assert.match(js, /FOOT_POP = "cubic-bezier\( 0\.3, 1\.6, 0\.5, 1 \)"/, "a pop with overshoot");
  assert.ok(/footMove\(show, instant\)[^]*?transitionProperty: "opacity, transform", \.\.\.how, \.\.\.to/.test(js), "the transition is written before the target");
  const footSrc = js.slice(js.indexOf("// ---------- footer toaster"), js.indexOf("// ---------- progress bar"));
  assert.ok(!/(?<!strip)\.hittest\s*=|hittest:|stockHit/.test(footSrc), "the stock panels keep hit testing (only the own strip's is written)");
  // Live 2026-12-10: the hidden nav took no hover, so an own strip under FooterBar takes it (created before FooterBar, removed at teardown).
  assert.match(footSrc, /root\.MoveChildBefore\(strip, UI\.credit\)/, "the strip sits in the board under the credit strip");
  assert.match(js, /if \(ok\(foot\.strip\)\) foot\.strip\.DeleteAsync\(0\);/, "the strip goes at teardown");
  const KEYS = ["opacity", "transform", "transitionProperty", "transitionDuration", "transitionTimingFunction"];
  const w = boardWorld();
  w.boot();
  const nav = w.page.FindChildTraverse("CarouselNavItems").GetParent();
  const replay = w.page.FindChildTraverse("ReplayButton");
  const zone = replay.GetParent();
  assert.ok(nav.BHasClass("CarouselNav") && zone.BHasClass("FooterBarBR"), "the panels are the page override's");
  // Stock = never written, or written back with the stock value (explicit, not null: a null write leaves opacity 0 hidden live).
  const STOCKV = { opacity: "1", transform: "none", transitionProperty: "none", transitionDuration: "0s", transitionTimingFunction: "ease" };
  const stock = (p) => KEYS.forEach((k) => assert.ok([undefined, "", STOCKV[k]].includes(String(p.style[k]) === "undefined" ? undefined : String(p.style[k])), `${p.id || p.classes}: stock ${k}: ${p.style[k]}`));
  const shown = (p) => String(p.style.opacity) === "1" && p.style.transform === "translateY( 0px )";
  const hidden = (p) => String(p.style.opacity) === "0" && p.style.transform === "translateY( 28px )";
  const both = (f, why) => { assert.ok(f(nav), `nav: ${why}`); assert.ok(f(replay), `replay: ${why}`); };
  const events = () => ({ nav: Object.keys(nav.events).sort(), zone: Object.keys(zone.events).sort(), replay: Object.keys(replay.events).sort() });
  stock(nav); stock(replay);
  assert.deepEqual(events().replay, [], "the stock button's events are not touched");
  present(w, pgMatch(121685912));
  w.advance(5000);
  assert.equal(w.shown(), 1, "built");
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.equal(nav.hittest, true);
  assert.equal(replay.hittest, true);
  both(shown, "the intro shows them");
  assert.equal(nav.style.transitionTimingFunction, "cubic-bezier( 0.3, 1.6, 0.5, 1 )", "the pop overshoots");
  assert.deepEqual(events().replay, [], "still no event on the stock button");
  assert.equal(typeof nav.events.onmouseover, "function");
  assert.equal(typeof zone.events.onmouseout, "function");
  w.advance(2000);
  both(shown, "still shown 3.5 s in");
  w.advance(2500);
  both(hidden, "hidden after the 5 s intro");
  // hover in: both come back, the mouse leaves: after the grace, not at once
  nav.hovered = true; nav.events.onmouseover();
  w.advance(100);
  both(shown, "hover on the hidden nav shows both");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(300);
  both(shown, "grace: not hidden at once");
  nav.hovered = true; nav.events.onmouseover();
  w.advance(1000);
  both(shown, "the mouse came back inside the grace: they stay");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(1000);
  both(hidden, "hidden after the grace");
  assert.equal(replay.style.transitionTimingFunction, "ease-in", "slides out without the overshoot");
  zone.hovered = true; zone.events.onmouseover();
  w.advance(100);
  both(shown, "hover on the REPLAY side shows both");
  zone.events.onmouseout(); // a mouseout while a child still holds the hover (zone.hovered stays true): stays
  w.advance(2000);
  both(shown, "a mouseout with the mouse still on it does not hide");
  zone.hovered = false; zone.events.onmouseout();
  w.advance(1000);
  both(hidden, "hidden");
  // hover during the intro cancels the pending hide; leaving starts a fresh one
  w.selectScreen("GraphsScreen");
  w.advance(3000);
  stock(nav); stock(replay);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  both(shown, "back on the Scoreboard screen: the intro again");
  nav.hovered = true; nav.events.onmouseover();
  w.advance(6000);
  both(shown, "hovered through the intro: stays");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(1000);
  both(hidden, "and goes after the mouse leaves");
  // off the board everything is stock, and a late event does nothing
  w.selectScreen("GraphsScreen");
  w.advance(3000);
  stock(nav); stock(replay);
  nav.events.onmouseover();
  w.advance(500);
  stock(nav); stock(replay);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  both(shown, "intro");
  w.page.RemoveClass("PageVisible");
  w.advance(1500);
  stock(nav); stock(replay);
  w.page.AddClass("PageVisible");
  w.advance(1500);
  both(shown, "page shown again: the intro");
  w.advance(6000);
  both(hidden, "hidden");
  w.boardHost().NSStop();
  stock(nav); stock(replay);
  assert.ok(noBoardErrors(w));
  // no polling: a hidden footer on a quiet board costs only the 1 s check
  const w2 = boardWorld();
  w2.boot();
  present(w2, pgMatch(121685912));
  w2.selectScreen("ScoreboardScreen");
  w2.advance(9000);
  const nav2 = w2.page.FindChildTraverse("CarouselNavItems").GetParent();
  assert.equal(String(nav2.style.opacity), "0", "hidden");
  const before = w2.harness.operationCounts.schedules;
  w2.advance(10000);
  const used = w2.harness.operationCounts.schedules - before;
  assert.ok(used <= 14, `a hidden footer on a quiet board schedules only the 1 s check (${used} in 10 s)`);
});

check("board: the lead plot spans to the background's right edge (12 px inner pad) and the end tag hangs outside it at the last point's height, never clipped", () => {
  // How it could fail: the plot stops short of the background again (dead space); the tag moves back inside it; the tag is cut by an ancestor's clip; the time axis
  // end label or an objective icon leaves the background; the board is not widened for the tag's overhang (the screen's edge cuts it).
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  const geo = /paper: \{[^}]*?chartW: (\d+), plotW: (\d+), tagX: (\d+),/.exec(js);
  assert.ok(geo, "geometry numbers");
  const [chartW, plotW, tagX] = geo.slice(1).map(Number);
  const rule = (sel) => [...css.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/\./g, "\\.")}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]).join("\n");
  const cssPx = (sel, prop) => Number((new RegExp(`(?:^|[\\s;])${prop}:\\s*(\\d+)px`).exec(rule(sel)) || [])[1]);
  assert.equal(cssPx(".NSGraphPlot", "width"), 1600, "the background is 1600 px");
  assert.equal(plotW, 1600);
  assert.equal(chartW, plotW - 12, "a 12 px inner pad");
  assert.equal(cssPx(".NSGraphMid", "width"), chartW, "the mid guide spans the plot");
  assert.ok(tagX >= plotW && tagX - plotW <= 8, "the tag starts at the background's right edge");
  assert.match(js, /function placeEndTag\(\)/);
  assert.ok(!/geometry\.chartW \+ 8/.test(js) && !/chartW \+ 96/.test(js), "nothing still leaves room for the tag inside the plot");
  assert.match(js, /over: 84,/);
  assert.match(js, /2 \* \(geometry\.over \+ 8\)/, "the board is widened for the overhang");
  // overflow: the tag's own layer and its parent are noclip; no ancestor up to the board clips
  assert.match(rule(".NSGraphDraw"), /overflow: noclip/);
  assert.match(rule(".NSGraph"), /overflow: noclip/);
  for (const sel of [".NSBoard", ".NSFrame"]) assert.doesNotMatch(rule(sel), /overflow:\s*(?:clip|scroll)/, `${sel} does not clip`);
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  // Live 2026-12-10: past the graph's box the tag was laid out but not drawn (the fading frame draws only inside its box), so it is in a
  // layer of the board root, before the frame, and placed from the graph's window position.
  assert.ok(/<Panel id="NSGraphOver"[^>]*>\s*<Panel id="NSGraphAxis"[^>]*\/>\s*<Label id="NSGraphEnd"[^]*<Panel id="NSFrame"/.test(board), "the tag is in the board root's layer, outside the fading frame");
  const m = pgMatch(121685912);
  m.minutes = 30;
  m.seconds = 57;
  const T = m.teams.map((t) => t.reduce((s, p) => s + p.net_worth, 0));
  const lanes = [[[300, 520], [700, -1], [-1, -1]], [[410, 600], [800, 1200], [-1, 1300]], [[350, -1], [-1, -1], [-1, -1]]];
  const w = boardWorld({ graph: { duration: 30 * 60 + 57, souls: T, lanes } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const host = w.boardHost();
  const canvas = host.FindChildTraverse("NSGraphCanvas");
  const xs = (canvas.__draws || []).flatMap((d) => d.pts.filter((_, i) => i % 2 === 0));
  assert.ok(xs.length > 20, "the plot is drawn");
  const guides = (canvas.__draws || []).filter((d) => d.n === 2 && d.pts[0] === 0);
  assert.ok(guides.length >= 4 && guides.every((d) => d.pts[2] === chartW), "the scale guides span the plot");
  assert.ok(Math.max(...xs) >= chartW && Math.max(...xs) <= plotW, `the lines reach ${chartW} and stay on the background (max ${Math.max(...xs)})`);
  const end = host.FindChildTraverse("NSGraphEnd");
  assert.match(js, /marginLeft: `\$\{\(\(d\.x - r\.x\) \/ s \+ geometry\.tagX \* k\)/, "the tag sits outside the background (tagX past the plot, scaled with the frame)");
  // Review 2026-12-10: the layer is outside the frame, so the tag shows only while the board is shown, after the reveal, in the stats
  // view; it is hidden off the board and at teardown, and placed again after a fit change and on the way back from the damage view.
  assert.match(js, /const want = board\.tagOn && !board\.revealing && board\.view !== "damage" && board\.graphScale > 0;/, "the tag shows only on the shown board, after the reveal, in the stats view");
  assert.match(js, /if \(!UI\.page\.BHasClass\("PageVisible"\)\) \{\s*footOff\(\);\s*endTagOn\(false\);/, "hidden with the page");
  assert.match(js, /if \(shown\) footOn\(\); else footOff\(\);\s*endTagOn\(shown\);/, "follows the board's shown state");
  assert.match(js, /function teardown\(\) \{[^]*?board\.revealToken\+\+;\s*board\.revealing = false;\s*endTagOn\(false\);/, "teardown hides it and ends the reveal state");
  assert.match(js, /function fitWrite\(s\) \{[^}]*?\}[^]*?if \(board\.tagOn\) endTagSoon\(\);/, "placed again after a fit change");
  assert.match(js, /function setView\(view\) \{[^]*?renderDamage\(\);\s*if \(board\.tagOn\) endTagSoon\(\);/, "placed again on the way back from the damage view");
  // User 2026-12-10: hovering the graph hides the final-lead tag (the chip shows the lead at the cursor); leaving brings it back.
  assert.match(js, /if \(ok\(UI\.hover\)\) UI\.hover\.AddClass\("NSHoverOn"\);\s*if \(ok\(UI\.end\)\) UI\.end\.style\.opacity = "0";/, "hover hides the tag");
  assert.match(js, /function restoreFinal\(\) \{\s*board\.hoverCol = -1;\s*if \(board\.tagOn\) endTagSoon\(\);/, "leaving brings it back");
  assert.match(js, /if \(ok\(UI\.end\)\) UI\.end\.style\.opacity = on && board\.hoverCol < 0 \? "1" : "0";/, "a re-show while hovering keeps it hidden");
  const marks = host.FindChildTraverse("NSGraphMarks").Children();
  const dot = marks.filter((p) => p.BHasClass("NSGraphEndDot"))[0];
  assert.ok(dot, "the end dot");
  const dotX = parseFloat(dot.style.marginLeft) + 5;
  const dotY = parseFloat(dot.style.marginTop) + 5;
  assert.ok(Math.abs(dotX - chartW) < 0.6, `the last point is at the plot's end (${dotX})`);
  assert.ok(end, "the tag");
  const ticks = host.FindChildTraverse("NSGraphTicks").Children();
  const endTick = ticks.find((p) => p.BHasClass("NSTickEnd"));
  assert.equal(endTick.__text, "30:57", "the end time label");
  assert.ok(parseFloat(endTick.style.marginLeft) + 60 <= plotW, "the end time label stays on the background");
  for (const icon of host.FindChildTraverse("NSGraphEvents").Children()) assert.ok(parseFloat(icon.style.marginLeft) + 26 <= chartW + 0.01, "an objective icon stays on the plot");
  for (const stem of host.FindChildTraverse("NSGraphStems").Children()) assert.ok(parseFloat(stem.style.marginLeft) <= chartW, "a drop line stays on the plot");
  assert.ok(noBoardErrors(w));
});

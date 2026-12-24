// The board's item cells: tooltips, late icons, slots and more than 12 items.
"use strict";

const assert = require("node:assert/strict");
const { MockPanel } = require("../../scripts/hp-colors-panorama-test-adapter.js");
const { deq, check, itemId, read } = require("./harness.js");
const { pgMatch, boardWorld, present, noBoardErrors, timelineWorld } = require("./board-world.js");

check("board: a hovered item is drawn over its neighbours and the next players' items; it drops back when the mouse leaves", () => {
  // Live (client 6819, 2026-10-26): the stock :hover scales an item 1.5x; later siblings (the next item, the
  // next wrapped row, the next player's column) drew over it. ItemsContainer gets onmouseover/onmouseout when
  // any of its items is hovered, BHasHoverStyle names the item and an inline z-index lifts it.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  w.selectScreen("ScoreboardScreen"); // the board unhovers items when its screen is not the focused one
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const items = rows[0].FindChildTraverse("ItemsContainer");
  const icons = items.children;
  const z = (p) => String(p.style.zIndex ?? "");
  const chain = [];
  for (let p = items; p && p !== w.scoreboard; p = p.GetParent()) chain.push(p);
  assert.equal(typeof items.events.onmouseover, "function", "the items listen for the mouse");
  icons[2].hovered = true;
  items.hovered = true;
  items.events.onmouseover();
  w.advance(100);
  assert.equal(z(icons[2]), "1", "the hovered item is above the other items");
  assert.ok(icons.every((p, i) => i === 2 || z(p) !== "1"), "only that item");
  for (const p of chain) assert.equal(z(p), "1", `${p.id || p.paneltype} is above its siblings (the next players' items)`);
  icons[2].hovered = false;
  icons[4].hovered = true;
  w.advance(100);
  deq([z(icons[4]), z(icons[2])], ["1", "0"], "the mouse moved to another item of the same player");
  let reads = 0;
  for (const icon of icons) icon.BHasHoverStyle = function () { reads++; return !!this.hovered; };
  icons[4].hovered = false;
  items.hovered = false;
  items.events.onmouseout();
  w.advance(100);
  assert.ok(icons.every((p) => z(p) !== "1") && chain.every((p) => z(p) === "0"), "all back down");
  const after = reads;
  w.advance(5000);
  assert.equal(reads, after, "nothing is polled once the mouse left");
  assert.ok(noBoardErrors(w));
});

check("board: an item read that finds the stock icons empty (data not there yet) is read again, bounded, and fills; a slot with an item class and no tooltip name still shows", () => {
  const slotLogs = (w) => w.harness.logs.filter((l) => /^\[DPS\] slots: \d+ items/.test(l));
  const first = (w) => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer").children;
  // The stock rows come empty for good: 1 read + 5 retries, then it stops (no polling loop).
  const empty = boardWorld();
  empty.boot();
  empty.advance(1000);
  present(empty, pgMatch(121685912));
  empty.advance(60000);
  const reads = slotLogs(empty).length;
  assert.ok(reads >= 2 && reads <= 6, `bounded retries, ${reads} reads`);
  empty.advance(30000);
  assert.equal(slotLogs(empty).length, reads, "no more reads once the retries are spent");
  assert.ok(empty.harness.logs.some((l) => /slots: item read was empty or incomplete; reading again \(1\/5\)/.test(l)), "retry logged");
  assert.ok(noBoardErrors(empty));
  // The stock data lands after the first read: the next retry fills the slots.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  for (let i = 0; i < 80 && !slotLogs(w).length; i++) w.advance(500);
  assert.match(slotLogs(w)[0], /slots: 0 items/, "first read: the stock rows are empty");
  const icons = first(w).slice(); // the board reorders the live list
  const named = ["Restorative Shot", "Healbane", "Close Quarters"];
  named.forEach((name, i) => { icons[i].__itemName = name; icons[i].classes.add("isWeapon"); });
  icons[5].classes.add("isWeapon"); // an item class but no name in the tooltip
  w.advance(2500);
  assert.match(slotLogs(w)[1], /slots: 3 items, 105 empty/, slotLogs(w).join(" / "));
  const shown = (icon) => icon.FindChild("modIconContainer").style.opacity;
  assert.ok([0, 1, 2, 5].every((i) => shown(icons[i]) === "1"), "named items and the item-class slot show");
  assert.ok([3, 4, 6].every((i) => shown(icons[i]) === "0"), "empty slots are blank cells");
  const n = slotLogs(w).length;
  w.advance(20000);
  assert.ok(slotLogs(w).length <= n + 5, "still bounded while a slot stays unnamed");
  assert.ok(noBoardErrors(w));
});

check("board: the stock item tooltip is closed the stock way (onmouseout, TooltipVisible off) when the page hides, the screen changes or the board stops with the mouse on an item", () => {
  const scenario = (name, leave) => {
    const w = boardWorld();
    w.boot();
    w.advance(1000);
    present(w, pgMatch(121685912));
    w.advance(3000);
    w.selectScreen("ScoreboardScreen");
    const items = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
    const icons = items.children;
    const outs = [];
    const hover = w.itemTip.hover;
    w.itemTip.hover = (icon, event) => { if (event === "onmouseout") outs.push(icon); hover(icon, event); };
    icons[2].hovered = true;
    items.hovered = true;
    items.events.onmouseover();
    w.advance(100);
    assert.equal(String(icons[2].style.zIndex), "1", `${name}: hovered`);
    // The stock tooltip is up (the native hover shows it).
    const tip = w.itemTip.layer().FindChild("CitadelModDetailsTooltip") || new MockPanel("Panel", w.itemTip.layer(), "CitadelModDetailsTooltip");
    tip.classes.add("TooltipVisible");
    leave(w);
    w.advance(1100); // the mouse never leaves in the mock: no onmouseout comes by itself
    assert.ok(outs.includes(icons[2]), `${name}: onmouseout dispatched on the hovered item`);
    assert.ok(!tip.classes.has("TooltipVisible"), `${name}: the tooltip is hidden`);
    assert.notEqual(String(icons[2].style.zIndex), "1", `${name}: the lift is dropped`);
    assert.ok(noBoardErrors(w), name);
  };
  scenario("page hidden", (w) => w.page.RemoveClass("PageVisible"));
  scenario("screen change", (w) => w.selectScreen("GraphsScreen"));
  scenario("stopped", (w) => w.boardHost().NSStop());
});

// A world whose first item read came back with 3 named items and one item-class slot with no name (a bad read: another is pending).
function badReadWorld() {
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  const logs = () => w.harness.logs.filter((l) => /^\[DPS\] slots: \d+ items/.test(l));
  for (let i = 0; i < 80 && !logs().length; i++) w.advance(500);
  const icons = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer").children.slice();
  ["Restorative Shot", "Healbane", "Close Quarters"].forEach((name, i) => { icons[i].__itemName = name; icons[i].classes.add("isWeapon"); });
  icons[5].classes.add("isWeapon");
  const n = logs().length;
  for (let i = 0; i < 60 && logs().length === n; i++) w.advance(100);
  assert.equal(logs().length, n + 1, "the bad read is in");
  return { w, icons, logs };
}

check("board: a match event while a retry read is pending never strands slot cells: a teardown mid-read still restores every icon, and the tooltip layer comes back", () => {
  const { w, icons } = badReadWorld();
  assert.ok(icons.some((icon) => icon.FindChild("NSSlotCell")), "blank cells are painted after the bad read");
  w.fire("CitadelMatchDetailsUpdated", 121685912); // the forced retry starts at once (the read is in flight)
  const layer = w.itemTip.layer();
  assert.equal(layer.style.opacity, "0", "the retry hides the tooltip layer while it reads");
  w.boardHost().NSStop(); // teardown before the read is done
  assert.equal(layer.style.opacity, "1", "stop brings the tooltip layer back");
  w.advance(2000);
  assert.equal(layer.style.opacity, "1", "and nothing hides it again");
  for (const icon of icons) {
    assert.equal(icon.FindChild("modIconContainer").style.opacity, "1", "icon art restored");
    const cell = icon.FindChild("NSSlotCell");
    assert.ok(!cell || !cell.IsValid || !cell.IsValid() || cell.deleted, "no slot cell left on the stock icon");
  }
  assert.ok(noBoardErrors(w));
});

check("board: the tooltip layer's delayed restore belongs to its own read: a newer read cancels an older restore", () => {
  const { w, logs } = badReadWorld();
  const layer = w.itemTip.layer();
  const writes = [];
  let current = layer.style.opacity;
  Object.defineProperty(layer.style, "opacity", { get: () => current, set: (x) => { current = x; writes.push([w.harness.now, x]); }, configurable: true });
  w.advance(100);
  const before = logs().length;
  w.fire("CitadelMatchDetailsUpdated", 121685912); // the next read starts inside the old read's 0.5 s restore window
  w.advance(3000);
  assert.ok(logs().length > before, "the forced read ran");
  assert.ok(writes.some(([, x]) => x === "0"), "the layer was hidden");
  let hiddenAt = -1;
  for (const [t, x] of writes) {
    if (x === "0") hiddenAt = t;
    else assert.ok(t >= hiddenAt + 500, `a restore came inside the newest read's 0.5 s tail: ${JSON.stringify(writes)}`);
  }
  w.advance(1000);
  w.boardHost().NSStop();
  assert.equal(layer.style.opacity, "1", "restored in the end");
});

check("board: a normal item mouseout leaves the shared tooltip alone (the next icon's mouseover may have opened it); only abnormal exits close it", () => {
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  w.selectScreen("ScoreboardScreen");
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const a = rows[0].FindChildTraverse("ItemsContainer");
  const b = rows[1].FindChildTraverse("ItemsContainer");
  const outs = [];
  const hover = w.itemTip.hover;
  w.itemTip.hover = (icon, event) => { if (event === "onmouseout") outs.push(icon); hover(icon, event); };
  const tip = w.itemTip.layer().FindChild("CitadelModDetailsTooltip") || new MockPanel("Panel", w.itemTip.layer(), "CitadelModDetailsTooltip");
  a.children[1].hovered = true;
  a.hovered = true;
  a.events.onmouseover();
  w.advance(100);
  // The mouse sweeps to the next grid: its mouseover opens the tooltip, then the old grid's mouseout comes.
  tip.classes.add("TooltipVisible");
  a.children[1].hovered = false;
  a.hovered = false;
  a.events.onmouseout();
  w.advance(100);
  assert.equal(outs.length, 0, "no extra onmouseout from the board on a normal mouseout");
  assert.ok(tip.classes.has("TooltipVisible"), "the new tooltip stays");
  b.children[0].hovered = true;
  b.hovered = true;
  b.events.onmouseover();
  w.advance(100);
  w.page.RemoveClass("PageVisible");
  w.advance(1100);
  assert.ok(!tip.classes.has("TooltipVisible"), "closed when the page hides");
  assert.equal(outs.length, 1, "one onmouseout, on the hovered icon");
});

check("board: each player's 12 item cells as in game (items, empty slots, a lock per extra slot the team's Walker kills had not opened); buy times from deadlock-api only once asked; a graph hover leaves out what was not bought yet", () => {
  // User 2026-11-23: buy times ("check on deadlockapi"), extra-slot locks from the graph's Walker kills ("3 slot
  // conditional"), items not bought yet left out, no time on empty slots, the API only when needed, and a note
  // when the match is too new for deadlock-api.
  // Five bought items, one with no purchase record, three empty slots (the stock tooltip keeps the last name).
  const NAMES = ["Restorative Shot", "Healbane", "Close Quarters", "Berserker", "Decay", "Extra Stamina", "", "", ""];
  const buys = [["upgrade_medic_bullets", 64, 0], ["upgrade_close_range", 260, 1029], ["upgrade_rupture", 632, 0], ["upgrade_healbane", 632, 0],
    ["upgrade_close_range", 1100, 0], ["upgrade_berserker", 1681, 0]];
  const metadata = (m, skip) => ({ match_info: { players: m.teams.flat().filter((p) => p.hero !== skip).map((p) => ({ hero_id: p.hero,
    items: [{ item_id: 2460791803, game_time_s: 13, sold_time_s: 0 }].concat(buys.map(([cls, t, sold]) => ({ item_id: itemId(cls), game_time_s: t, sold_time_s: sold }))) })) } });
  // Walkers: team 2 kills one in each lane (8:20, 15:00, 20:00), team 1 one (11:40).
  const lanes = [[[-1, -1], [500, 700], [-1, -1]], [[-1, -1], [900, -1], [-1, -1]], [[-1, -1], [1200, -1], [-1, -1]]];
  // Player 2 starts with an empty slot: the last player's item still shows in the tooltip there.
  const world = (api, more = {}) => timelineWorld({ lanes }, Object.assign({ items: (p, i) => { p.items = i === 1 ? [""].concat(NAMES.slice(0, 8)) : NAMES.slice(); }, api }, more));
  const { m, w, strips, timeAt } = world((m) => ({ [m.id]: metadata(m, m.teams[0][3].hero) }));
  w.advance(30000);
  const logs = w.harness.logs;
  const said = (re) => logs.some((l) => re.test(l));
  assert.ok(said(/^\[DPS\] slots: 72 items, 36 empty, read in \d+ ms, \d+ frames$/), logs.filter((l) => /slots|scan done/.test(l)).join(" / "));
  assert.ok(logs.includes("[DPS] slots: extra slots open at the end 1/3 (Walkers at 11:40 / 8:20,15:00,20:00)"), logs.filter((l) => /slots/.test(l)).join(" / "));
  assert.ok(!(w.web.apiCalls || []).length, "deadlock-api is not asked before a hover");
  assert.ok(w.itemTip.shows >= 72 && w.itemTip.frames === 0, `the item tooltip never showed on screen (${w.itemTip.frames} of ${w.itemTip.shows})`);
  assert.equal(w.itemTip.layer().style.opacity, "1", "the tooltip layer is back");
  const items = (t, k) => w.scoreboard.FindChildTraverse(`Team${t + 1}`).FindChildTraverse("TeamPlayers").children[k].FindChildTraverse("ItemsContainer");
  // The stock icons stay in place as the cells (the game drops any other child of ItemsContainer): an item, a blank
  // cell (its own stack faded), or a blank cell with a lock.
  // A blank cell shows the empty-slot frame (#NSSlotCell); a locked one the lock in it.
  const cells = (t, k) => items(t, k).children.map((icon) => {
    const frame = icon.FindChild("NSSlotCell");
    if (icon.FindChild("modIconContainer").style.opacity !== "0") {
      assert.ok(!frame || frame.style.visibility === "collapse", "an item has no empty-slot frame");
      return icon.__itemName || "?";
    }
    assert.ok(frame && frame.style.visibility === "visible", "a blank cell is drawn as an empty slot");
    return frame.FindChildTraverse("NSSlotLock").style.visibility === "visible" ? "LOCK" : "-";
  });
  const six = NAMES.slice(0, 6);
  deq(cells(0, 0), six.concat(["-", "LOCK", "LOCK"]), "team 1 opened one extra slot: the last two empty slots are locked");
  deq(cells(1, 0), six.concat(["-", "-", "-"]), "team 2 opened all three");
  deq(cells(0, 1), six.concat(["-", "LOCK", "LOCK"]), "an empty first slot is not taken for the last player's item; the items first");
  assert.equal(items(0, 0).children[8].GetChild(0).id, "NSSlotCell", "the frame sits first in the icon, under its own stack");
  assert.ok(read("panorama/scripts/detailed_postgame/pg_board.js").includes('"s2r://panorama/images/upgrades/lock_icon_psd.vtex"'), "the stock item lock");

  // The first hover asks deadlock-api (once for all twelve players); the times arrive while hovering.
  w.selectScreen("ScoreboardScreen"); // the lead graph is hovered on the Scoreboard screen
  assert.equal(timeAt(19), 934);
  strips()[19].events.onmouseover();
  assert.equal(w.text("NSBuyNote"), "ITEM TIMES: ASKING DEADLOCK-API...");
  w.advance(3000);
  assert.equal(w.web.apiCalls.length, 1, "one fetch for the twelve players");
  assert.ok(!w.boardHost().FindChildTraverse("NSBuyNote").classes.has("NSBuyNoteOn"), "the note goes once the times are in");
  assert.ok(logs.includes("[DPS] buys: 55/72 items timed"), logs.filter((l) => /buys/.test(l)).join(" / "));
  // At 15:34: Close Quarters (18:20) and Berserker (28:01) not bought yet; team 1 had one Walker, team 2 two.
  // In the order bought (no time: after the timed ones), then the blank cells, the locks last (user 2026-11-23).
  deq(cells(0, 0), ["Restorative Shot", "Healbane", "Decay", "Extra Stamina", "-", "-", "-", "LOCK", "LOCK"], "not bought yet: blank; the locks on the last blank cells");
  deq(cells(1, 0), ["Restorative Shot", "Healbane", "Decay", "Extra Stamina", "-", "-", "-", "-", "LOCK"]);
  strips()[19].events.onmouseout();
  w.advance(200);
  deq(cells(0, 0), ["Restorative Shot", "Healbane", "Decay", "Close Quarters", "Berserker", "Extra Stamina", "-", "LOCK", "LOCK"], "the end again, in the order bought");
  const label = (icon) => icon.FindChild("modIconContainer").FindChild("NSBuyTime");
  const times = (t, k) => items(t, k).children.filter((p) => p.paneltype === "CitadelModIcon").map((icon) => (label(icon) ? label(icon).text : ""));
  deq(times(0, 0), ["1:04", "10:32", "10:32", "18:20", "28:01", "", "", "", ""], "kept items: the last purchase, in that order; no time on empty slots");
  deq(times(0, 3), Array(9).fill(""), "a player deadlock-api does not list: no times");
  // "17:23" was cut to "17..." in a 45 px icon shown at 75 % (user 2026-11-23): small enough to fit, never an ellipsis.
  const firstLabel = label(items(0, 0).children.find((p) => p.paneltype === "CitadelModIcon"));
  assert.ok(parseFloat(firstLabel.style.fontSize) <= 14 && firstLabel.style.textOverflow === "noclip", "buy time fits its icon: 14 px, noclip");
  // Shown on the hovered icon only, by the item hover poll.
  const box = items(0, 0);
  const icons = box.children.filter((p) => p.paneltype === "CitadelModIcon");
  assert.ok(icons.every((icon) => !label(icon) || label(icon).style.visibility === "collapse"), "hidden until hovered");
  icons[2].hovered = true;
  box.hovered = true;
  box.events.onmouseover();
  w.advance(100);
  deq(icons.slice(0, 5).map((icon) => label(icon).style.visibility), ["collapse", "collapse", "visible", "collapse", "collapse"], "the hovered icon's time");
  icons[2].hovered = false;
  box.hovered = false;
  w.advance(100);
  assert.equal(label(icons[2]).style.visibility, "collapse", "gone when the mouse leaves");

  // Another match on the same rows, then this one again: nothing left over, no second fetch.
  present(w, pgMatch(121917141));
  w.advance(1000);
  deq(times(0, 0), Array(9).fill(""), "the stock icons are reused: no old times");
  assert.ok(w.harness.logs.includes("[DPS] slots: 0 items, 108 empty, read in 0 ms, 0 frames"), "the new match's own icons read (no items in it)");
  deq(cells(0, 0), ["-", "-", "-", "-", "-", "-", "-", "LOCK", "LOCK"], "its own cells, nothing of the last match's");
  present(w, m);
  w.advance(30000);
  strips()[19].events.onmouseover();
  w.advance(3000);
  assert.equal(w.web.apiCalls.length, 1, "the same match again: the times from this session, not deadlock-api");
  strips()[19].events.onmouseout();

  // Too new for deadlock-api: said under FINAL ITEMS, asked again after a minute.
  const fresh = world(() => ({}));
  fresh.w.advance(30000);
  fresh.w.selectScreen("ScoreboardScreen");
  fresh.strips()[10].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.text("NSBuyNote"), "ITEM TIMES: THIS MATCH IS TOO NEW FOR DEADLOCK-API. TRY AGAIN LATER");
  assert.ok(fresh.w.boardHost().FindChildTraverse("NSBuyNote").classes.has("NSBuyNoteOn"));
  assert.ok(fresh.w.harness.logs.includes("[DPS] buys: no purchase history (deadlock-api does not have this match yet)"));
  fresh.strips()[10].events.onmouseout();
  fresh.strips()[11].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.web.apiCalls.length, 1, "not again within a minute");
  fresh.strips()[11].events.onmouseout();
  fresh.w.advance(60000);
  fresh.strips()[12].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.web.apiCalls.length, 2, "asked again after a minute");
  // No network: said too; one failed fetch is not tried again for each player.
  const down = world(() => ({}), { apiDown: true });
  down.w.advance(30000);
  down.w.selectScreen("ScoreboardScreen");
  down.strips()[10].events.onmouseover();
  down.w.advance(3000);
  assert.equal(down.w.text("NSBuyNote"), "ITEM TIMES: DEADLOCK-API NOT REACHED. TRY AGAIN LATER");
  assert.equal(down.w.web.apiCalls.length, 1);
});

check("board: the item count is taken again when icons arrive after the build, once per change, with the per-column counts", () => {
  // How it could fail: fitGraph counts at build time only, so icons the stock rows get later never push the graph;
  // or it runs on every safety check and floods the log.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const first = () => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
  const margin = () => String(w.boardHost().FindChildTraverse("NSGraph").style.marginTop);
  const fits = () => w.harness.logs.filter((l) => l.startsWith("[DPS] items: "));
  present(w, pgMatch(121685912));
  w.advance(5000);
  assert.equal(margin(), "8px");
  const n = fits().length;
  assert.match(fits()[n - 1], /^\[DPS\] items: 9 max, 3 rows, graph pushed 0px, per column (\d+,){11}\d+$/, fits()[n - 1]);
  w.advance(5000);
  assert.equal(fits().length, n, "an unchanged count logs nothing more");
  for (let i = 0; i < 6; i++) new MockPanel("CitadelModIcon", first(), ""); // 15 items: 5 rows, no new match
  w.advance(15000); // one column per check
  assert.equal(margin(), "24px", "the late icons pushed the graph");
  assert.equal(fits().length, n + 1, "one line for the change");
  assert.match(fits()[n], /items: 15 max, 5 rows, graph pushed 16px, per column 15,/, fits()[n]);
  w.advance(5000);
  assert.equal(fits().length, n + 1, "and no more until it changes again");
});

check("board: more than 12 final items push the lead graph down (capped), and teardown resets it; stock match id labels lose hit testing and get it back", () => {
  // How it could fail: a 5th or 6th item row runs into the graph; the push stays after a smaller match; the hidden
  // stock #MatchID still takes hover (tooltip over empty space) or is never restored; the header copy needs it.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const graph = () => w.boardHost().FindChildTraverse("NSGraph");
  const stock = () => w.page.FindChildTraverse("ScoreboardScreen").Children().filter((k) => k.id === "MatchID" || k.BHasClass("MatchMode"));
  const items = () => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
  const margin = () => String(graph().style.marginTop);
  present(w, pgMatch(121685912));
  w.advance(20000);
  assert.equal(margin(), "8px", "9 items (3 rows): the graph keeps its 8 px margin");
  const labels = stock();
  assert.ok(labels.length > 0, "the stock page has match id labels to hide");
  const hits = labels.map(() => []);
  labels.forEach((k, i) => {
    let value = k.hittest;
    Object.defineProperty(k, "hittest", { get: () => value, set: (v) => { value = v; hits[i].push(v); }, configurable: true });
  });
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 12 items: 4 rows still fit
  present(w, pgMatch(121917141, { swap: true, win: 2 }));
  w.advance(3000);
  assert.equal(margin(), "8px", "12 items (4 rows) fit above the graph");
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 15 items: 5 rows
  present(w, pgMatch(121685912));
  w.advance(3000);
  assert.equal(margin(), "24px", "15 items (5 rows): 8 px + 16 px");
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 18 items: 6 rows
  present(w, pgMatch(121917141, { swap: true, win: 2 }));
  w.advance(3000);
  assert.equal(margin(), "34px", "18 items (6 rows): 8 px + the 26 px cap");
  labels.forEach((k, i) => {
    assert.equal(String(k.style.opacity), "0", "a stock label is invisible");
    assert.equal(k.hittest, false, "and takes no hover or click");
    assert.ok(hits[i].includes(true) && hits[i][hits[i].length - 1] === false, "teardown gave hit testing back before show() took it again");
  });
  const label = w.boardHost().FindChildTraverse("NSMatch");
  label.events.onactivate();
  deq(w.copy.stock.map((p) => p === label), [true], "the header copy does not depend on the stock label");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.match(js, /function stockRestore\(\)[^]*?opacity: "1"[^]*?stockHit\(panel, true\)/, "teardown restores opacity and hit testing");
  assert.ok(/board\.cols = \[\];\s*stockRestore\(\);/.test(js) && /marginTop: `\$\{GRAPH_GAP_PX\}px`/.test(js), "teardown restores the labels and the graph margin");
  assert.ok(noBoardErrors(w));
});

check("board: the item read opens no card while MATCH REPLAY shows, and finishes once it is left", () => {
  // How it could fail: the read goes on under the replay (a map drag loses the cards' mouseouts: a card stays over the map, the read
  // comes out empty and repeats, user 2026-12-24); the tooltip layer stays hidden under the replay; the read never resumes.
  const NAMES = ["Restorative Shot", "Healbane", "Close Quarters", "Berserker", "Decay", "Extra Stamina", "", "", ""];
  const { w } = timelineWorld({}, { items: (p) => { p.items = NAMES.slice(); } });
  const replay = w.page.FindChildTraverse("ReplayScreen");
  // the world is read once by now; a reload of the board reads it again
  const from = w.harness.logs.length, before = w.itemTip.shows;
  const read = () => w.harness.logs.slice(from).filter((l) => /^\[DPS\] slots: \d+ items, /.test(l));
  // the replay opens at the tenth card
  const hover = w.itemTip.hover;
  let cards = 0;
  w.itemTip.hover = (icon, event) => {
    if (event === "onmouseover" && ++cards === 10) replay.AddClass("Focused");
    hover(icon, event);
  };
  w.reload();
  w.advance(20000);
  assert.ok(cards === 10 && !read().length, `the read stopped at the tenth card: ${cards}`);
  const shows = w.itemTip.shows;
  w.advance(20000);
  assert.equal(w.itemTip.shows, shows, "no card opens under the replay");
  assert.equal(w.itemTip.layer().style.opacity, "1", "the replay's own tooltips show");
  assert.equal(read().length, 0, "the read waits");
  replay.RemoveClass("Focused");
  w.advance(20000);
  assert.match(read()[0] || "", /slots: 72 items, 36 empty/, "and is whole afterwards");
  assert.equal(w.itemTip.frames, 0, "no card was seen on screen");
  assert.equal(w.itemTip.layer().style.opacity, "1", "the tooltip layer is back");
});

check("board: an item read that names nothing new is not repeated (Street Brawl: two items of one name)", () => {
  // How it could fail: a slot that can never be read makes the board read all of them five more times, with every item card hidden
  // meanwhile (about 50 s in a Street Brawl match, 2026-12-24); or a read that did improve is not tried again.
  const { w } = timelineWorld({}, { items: (p) => { p.items = ["Healbane", "Healbane", "Decay", "", "", "", "", "", ""]; } });
  w.advance(60000);
  const reads = w.harness.logs.filter((l) => /^\[DPS\] slots: \d+ items, /.test(l));
  assert.equal(reads.length, 2, `read once more, then left: ${reads.length}`);
});

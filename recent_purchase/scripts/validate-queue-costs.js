// Runs recent_purchase_queue_costs.js (readable or Closure output) inside a mock
// quickbuy HUD and checks what the player sees: TOTAL and each item's remaining souls.
// Usage: node validate-queue-costs.js [script.js]   (default: readable source)
//
// Failure modes covered:
// - Closure renames a property that is written by string key (costs read as 0, labels never written)
// - queue order reversed (wrong item receives the remaining souls)
// - recipe component not deducted, or deducted from an earlier item
// - planned sell credit leaking into per-item remaining souls
// - gold label missing (must count as 0 souls, not crash)
// - tick loop dying after the first run, or rewriting unchanged text every tick
// - stale numbers after souls arrive, the queue changes, or the game rebuilds an entry or the soul counter
// - chat: a click that sends nothing, erases an unsent draft, posts to all chat (in any language) or sends twice
"use strict";
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const scriptPath = path.resolve(process.argv[2] || path.join(__dirname, "../panorama/scripts/recent_purchase_queue_costs.js"));
const source = fs.readFileSync(scriptPath, "utf8");

let writes = 0;
function panel(id, opts = {}, children = []) {
  const p = {
    id, classes: opts.classes || [], style: {}, parent: null, children, events: {},
    _text: opts.text === undefined ? "" : String(opts.text),
    get text() { return this._text; },
    set text(v) { writes++; this._text = String(v); },
    IsValid() { return !this.dead; },
    GetParent() { return this.parent; },
    GetChildCount() { return this.children.length; },
    GetChild(i) { return this.children[i] || null; },
    BHasClass(c) { return this.classes.includes(c); },
    // As in Deadlock 6965: "onactivate" lets a panel take the keyboard focus, and fires only while it may.
    SetPanelEvent(name, fn) { this.events[name] = fn; if (/activate$/.test(name)) this.acceptsFocus = true; },
    SetAcceptsFocus(on) { this.acceptsFocus = on; },
    FindChildTraverse(want) {
      for (const c of this.children) {
        if (c.id === want) return c;
        const hit = c.FindChildTraverse(want);
        if (hit) return hit;
      }
      return null;
    },
  };
  for (const c of children) c.parent = p;
  return p;
}

// What a mouse click runs in the game.
const clickHandler = (p) => p.events.onmouseactivate || (p.acceptsFocus && p.events.onactivate) || null;

// A row starts the way the layout file makes it, before the script has seen it.
const entryLayout = fs.readFileSync(path.join(__dirname, "..", "panorama", "layout", "hud_quickbuy_entry.xml"), "utf8");
function modLabel(id, text) {
  const label = panel(id, { text });
  const tag = entryLayout.match(new RegExp(`<Label id="${id}"[^>]*>`))[0];
  label.style.visibility = (tag.match(/visibility: (\w+)/) || [])[1] || "visible";
  return label;
}

function entry(name, cost) {
  return panel("", { classes: ["QuickbuyItem"] }, [
    panel("ModName", { text: name }),
    panel("ModCost", { text: cost }),
    panel("goldIcon"),
    modLabel("RecentPurchaseCostDivider", " / "),
    modLabel("RecentPurchaseDeficitLabel", "0"),
  ]);
}

// Item names from citadel_gc_mod_names_<language>.txt, client 6965. The game returns an unknown token unchanged.
const NAMES = {
  english: {
    upgrade_sprint_booster: "Sprint Boots",
    upgrade_health: "Extra Health",
    upgrade_cloaking_device_active: "Shadow Weave",
    upgrade_healing_booster: "Healing Booster",
    upgrade_titan_round: "Titanic Magazine",
    upgrade_clip_size: "Extended Magazine",
    upgrade_rapid_rounds: "Rapid Rounds",
    upgrade_blitz_bullets: "Swift Striker",
    upgrade_burst_fire: "Burst Fire",
  },
  german: {
    upgrade_titan_round: "Riesiges Magazin",
    upgrade_clip_size: "Erweitertes Magazin",
    upgrade_crushing_fists: "Zermalmende Fäuste",
    upgrade_melee_charge: "Nahkampf\u00adansturm",
  },
  russian: {
    upgrade_titan_round: "Титанический магазин",
    upgrade_clip_size: "Увеличенный магазин",
    upgrade_crushing_fists: "Сокрушительные кулаки",
    upgrade_melee_charge: "Удар с зарядом",
  },
  schinese: {
    upgrade_titan_round: "巨型弹匣",
    upgrade_clip_size: "扩容弹匣",
    upgrade_crushing_fists: "粉碎重拳",
    upgrade_melee_charge: "近战蓄力",
  },
  indonesian: {
    upgrade_spellslinger_headshots: "Pencabik Spirit",
    upgrade_tech_defense_shredders: "Pencabik Spirit",
  },
};
const localize = (language) => (token) => NAMES[language][token.slice(1)] || token;

function run({ gold, queue, sell = [], language = "english" }) {
  const total = panel("RecentPurchaseTotalCostLabel", { text: "0" });
  const queuePanel = panel("QuickbuyQueue", {}, queue.map(([n, c]) => entry(n, c)));
  const ctx = panel("HudQuickbuy", {}, [
    panel("QuickBuyQueueContainer", {}, [panel("", {}, [total]), panel("QuickbuySellQueue", {}, sell.map(([n, c]) => entry(n, c))), queuePanel]),
  ]);
  const hudChildren = [ctx];
  if (gold !== null) hudChildren.unshift(panel("CurrentGoldAmount", {}, [panel("hudCurGoldLabel", { text: gold })]));
  panel("Hud", {}, hudChildren);

  let pending = [];
  const sandbox = {
    $: {
      Schedule(_delay, fn) { pending.push(fn); },
      GetContextPanel() { return ctx; },
      DispatchEvent() {},
      Localize: localize(language),
    },
  };
  vm.runInNewContext(source, sandbox, { filename: scriptPath });
  const tick = () => { const q = pending; pending = []; q.forEach((fn) => fn()); };
  tick();
  assert.ok(pending.length > 0, "tick loop must reschedule itself");

  const rows = queuePanel.children.map((e) => {
    const deficit = e.FindChildTraverse("RecentPurchaseDeficitLabel");
    return { name: e.FindChildTraverse("ModName").text, remaining: deficit.text, color: deficit.style.color, hasChat: !!clickHandler(deficit) };
  });
  writes = 0;
  tick();
  return { total: total.text, rows, repeatWrites: writes };
}

const results = {};

// Screenshot case: 650 souls, nothing affordable in full.
results.screenshot = run({ gold: "650", queue: [["Sprint Boots", "800"], ["Counterspell", "3,200"], ["Metal Skin", "3,200"]] });
assert.strictEqual(results.screenshot.total, "7200");
assert.deepStrictEqual(results.screenshot.rows.map((r) => r.remaining), ["-150", "-3,200", "-3,200"]);
assert.ok(results.screenshot.rows.every((r) => r.color === "#d64259" && r.hasChat));
assert.strictEqual(results.screenshot.repeatWrites, 0, "unchanged state must not rewrite labels");

// Souls fill the queue top to bottom; covered items show 0 in the owned colour.
results.order = run({ gold: "4,500", queue: [["Sprint Boots", "800"], ["Counterspell", "3,200"], ["Metal Skin", "3,200"]] });
assert.deepStrictEqual(results.order.rows.map((r) => r.remaining), ["0", "0", "-2,700"]);
assert.strictEqual(results.order.rows[0].color, "#66ffd9");

// Recipe: Shadow Weave consumes the earlier Sprint Boots; a component queued after does not count.
results.recipe = run({ gold: "0", queue: [["Sprint Boots", "800"], ["Shadow Weave", "3,200"], ["Sprint Boots", "800"]] });
assert.strictEqual(results.recipe.total, "4000");
assert.deepStrictEqual(results.recipe.rows.map((r) => r.remaining), ["-800", "-2,400", "-800"]);

// Healing Booster has no component since client 6828 (Oct 30 2026): a queued Extra Regen does not lower its cost.
results.noRecipe = run({ gold: "0", queue: [["Extra Regen", "800"], ["Healing Booster", "1,600"]] });
assert.strictEqual(results.noRecipe.total, "2400");
assert.deepStrictEqual(results.noRecipe.rows.map((r) => r.remaining), ["-800", "-1,600"]);

// A component queued after its upgrade is bought later, so it takes nothing off. As seen in game, client 6965.
results.componentAfter = run({ gold: "0", queue: [["Titanic Magazine", "1,600"], ["Extended Magazine", "800"]] });
assert.strictEqual(results.componentAfter.total, "2400");
assert.deepStrictEqual(results.componentAfter.rows.map((r) => r.remaining), ["-1,600", "-800"]);

// One queued component pays for one upgrade, not for both.
results.componentOnce = run({ gold: "0", queue: [["Rapid Rounds", "800"], ["Swift Striker", "1,600"], ["Burst Fire", "3,200"]] });
assert.strictEqual(results.componentOnce.total, "4800");
assert.deepStrictEqual(results.componentOnce.rows.map((r) => r.remaining), ["-800", "-800", "-3,200"]);

// Discounts follow the item, not its English name.
for (const language of ["german", "russian", "schinese"]) {
  const [upgrade, component, fists, charge] = Object.values(NAMES[language]);
  const r = run({ gold: "0", language, queue: [[component, "800"], [upgrade, "1,600"], [charge, "1,600"], [fists, "6,400"]] });
  assert.deepStrictEqual(r.rows.map((row) => row.remaining), ["-800", "-800", "-1,600", "-4,800"], language);
  assert.strictEqual(r.total, "8000", language);
}

// Indonesian gives Spirit Rend and its component the same name; a component queued second must keep its price.
const [twin] = Object.values(NAMES.indonesian);
assert.strictEqual(run({ gold: "0", language: "indonesian", queue: [[twin, "1,600"], [twin, "3,200"]] }).total, "3200");
assert.strictEqual(run({ gold: "0", language: "indonesian", queue: [[twin, "3,200"], [twin, "1,600"]] }).total, "4800");

// Planned sells lower TOTAL only; their souls are not spendable yet.
results.sell = run({ gold: "650", queue: [["Sprint Boots", "800"]], sell: [["Extra Health", "800"]] });
assert.strictEqual(results.sell.total, "400");
assert.deepStrictEqual(results.sell.rows.map((r) => r.remaining), ["-150"]);

// No gold label: treated as 0 souls.
results.noGold = run({ gold: null, queue: [["Sprint Boots", "800"]] });
assert.deepStrictEqual(results.noGold.rows.map((r) => r.remaining), ["-800"]);

// --- A live HUD: the queue changes between ticks, and there is a chat box -------
// The fake game opens the box on `say_chat_team` and writes the team label `switchAfter` callback rounds later;
// until then the box keeps the label it had. `words` are the client language's two labels.
const ENGLISH = { all: "To (ALL):", team: "To (ALLIES):" };
const GERMAN = { all: "An (ALLE):", team: "An (VERB\u00dcNDETE):" };
const NEED = "#d64259", OWNED = "#66ffd9";

// What the game does by itself: it swaps a panel's children for new ones, and the old ones stop being valid.
function replace(parent, old, fresh) {
  parent.children[parent.children.indexOf(old)] = fresh;
  fresh.parent = parent;
  const drop = (p) => { p.dead = true; p.children.forEach(drop); };
  drop(old);
}
function add(parent, child) { parent.children.push(child); child.parent = parent; }
const child = (p, id) => p.FindChildTraverse(id);

function liveHud({ words = ENGLISH, label: labelText = words.all, localized = words.all, draft = "", switchAfter = 0,
  queue = [["Sprint Boots", "800"]], gold = "650", ready = true } = {}) {
  const label = panel("ChatTargetLabel", { text: labelText });
  const input = panel("ChatInput", { text: draft });
  const queuePanel = panel("QuickbuyQueue", {}, queue.map(([n, c]) => entry(n, c)));
  const sellPanel = panel("QuickbuySellQueue", {});
  const total = panel("RecentPurchaseTotalCostLabel", { text: "0" });
  const ctx = panel("HudQuickbuy", {}, [total, sellPanel, queuePanel]);
  const goldPanel = panel("CurrentGoldAmount", {}, [panel("hudCurGoldLabel", { text: gold })]);
  const chat = panel("Chat", {}, ready ? [panel("ChatControls", {}, [label, input])] : []);
  const hud = panel("Hud", {}, [goldPanel, ctx, chat]);

  const sent = [], commands = [];
  let pending = [], rounds = -1, now = 100000;
  const sandbox = {
    Date: { now: () => now },
    $: {
      Schedule(_delay, fn) { pending.push(fn); },
      GetContextPanel() { return ctx; },
      Localize(token) { return token === "#citadel_chat_placeholder" ? localized : localize("english")(token); },
      DispatchEvent(event, arg) {
        if (event === "CitadelConCommand") { commands.push(arg); rounds = switchAfter; }
        if (event === "CitadelChatInputSubmitted") sent.push({ to: label.text, text: arg.text });
      },
    },
  };
  vm.runInNewContext(source, sandbox, { filename: scriptPath });
  const step = () => {
    if (rounds === 0) label.text = words.team;
    if (rounds >= 0) rounds--;
    const q = pending; pending = []; q.forEach((fn) => fn());
  };
  const settle = () => { for (let i = 0; i < 12; i++) step(); };
  settle();
  const rows = () => queuePanel.children.map((e) => child(e, "RecentPurchaseDeficitLabel").text);
  return {
    sent, commands, input, label, total, hud, goldPanel, queuePanel, sellPanel, settle, step, rows,
    row: (i) => queuePanel.children[i],
    gold(text) { child(goldPanel, "hudCurGoldLabel").text = text; settle(); },
    click(i = 0) {
      const onactivate = clickHandler(child(queuePanel.children[i], "RecentPurchaseDeficitLabel"));
      if (onactivate) onactivate();
      settle();
    },
    wait(ms) { now += ms; },
    pending: () => pending.length,
  };
}
const colours = (row) => [
  child(row, "RecentPurchaseDeficitLabel").style.color, child(row, "ModCost").style.color, child(row, "goldIcon").style.washColor,
];
const TWO = [["Sprint Boots", "800"], ["Counterspell", "3,200"]];

const cases = {
  // The queue between ticks
  "souls arrive: numbers, colours and the chat message follow"() {
    const hud = liveHud();
    assert.deepStrictEqual(colours(hud.row(0)), [NEED, NEED, NEED]);
    hud.gold("700");
    assert.deepStrictEqual(hud.rows(), ["-100"]);
    hud.click();
    assert.strictEqual(hud.sent[0].text, "Need 100 more for Sprint Boots");
    hud.gold("800");
    assert.deepStrictEqual(hud.rows(), ["0"]);
    assert.deepStrictEqual(colours(hud.row(0)), [OWNED, OWNED, OWNED]);
    hud.wait(1000);
    hud.click();
    assert.strictEqual(hud.sent.length, 1, "a covered item has nothing to say");
  },
  "a reordered queue moves the souls to the new first item"() {
    const hud = liveHud({ queue: TWO, gold: "1,000" });
    assert.deepStrictEqual(hud.rows(), ["0", "-3,000"]);
    hud.queuePanel.children.reverse();
    hud.settle();
    assert.deepStrictEqual(hud.rows(), ["-2,200", "-800"]);
  },
  "a removed last item leaves the total, and an empty queue reads 0"() {
    const hud = liveHud({ queue: TWO });
    hud.queuePanel.children.pop();
    hud.settle();
    assert.strictEqual(hud.total.text, "800");
    hud.queuePanel.children.pop();
    hud.settle();
    assert.strictEqual(hud.total.text, "0");
  },
  "a reused entry is read again when only its name changes"() {
    const hud = liveHud({ queue: TWO, gold: "0" });
    child(hud.row(1), "ModName").text = "Shadow Weave";
    hud.settle();
    assert.deepStrictEqual(hud.rows(), ["-800", "-2,400"]);
  },
  "a reused entry is read again when only its cost changes"() {
    const hud = liveHud();
    child(hud.row(0), "ModCost").text = "1,600";
    hud.settle();
    assert.deepStrictEqual(hud.rows(), ["-950"]);
    assert.strictEqual(hud.total.text, "1600");
  },
  "an item queued for sale later lowers TOTAL"() {
    const hud = liveHud();
    add(hud.sellPanel, entry("Extra Health", "800"));
    hud.settle();
    assert.strictEqual(hud.total.text, "400");
    assert.deepStrictEqual(hud.rows(), ["-150"]);
  },
  "a clickable cost never takes the focus, so Esc still closes the shop"() {
    const hud = liveHud();
    replace(hud.row(0), child(hud.row(0), "RecentPurchaseDeficitLabel"), panel("RecentPurchaseDeficitLabel", { text: "0" }));
    hud.settle();
    const label = child(hud.row(0), "RecentPurchaseDeficitLabel");
    assert.strictEqual(label.acceptsFocus, false);
    assert.ok(clickHandler(label), "and still answers a click");
  },
  "a row marked for sell shows no remaining cost, a queued row does"() {
    const hud = liveHud();
    add(hud.sellPanel, entry("Extra Health", "800"));
    hud.settle();
    for (const id of ["RecentPurchaseCostDivider", "RecentPurchaseDeficitLabel"]) {
      assert.strictEqual(child(hud.sellPanel.children[0], id).style.visibility, "collapse", `sell row ${id}`);
      assert.strictEqual(child(hud.row(0), id).style.visibility, "visible", `queued row ${id}`);
    }
  },
  "rebuilt mod labels are filled, coloured and clickable"() {
    const hud = liveHud();
    for (const id of ["RecentPurchaseDeficitLabel", "RecentPurchaseCostDivider", "goldIcon"]) {
      replace(hud.row(0), child(hud.row(0), id), panel(id, { text: "0" }));
    }
    hud.settle();
    assert.deepStrictEqual(hud.rows(), ["-150"]);
    assert.strictEqual(child(hud.row(0), "goldIcon").style.washColor, NEED);
    assert.strictEqual(child(hud.row(0), "RecentPurchaseCostDivider").style.color, "#d8d0c088");
    hud.click();
    assert.strictEqual(hud.sent.length, 1);
  },
  "rebuilt name and cost labels are read"() {
    const hud = liveHud();
    replace(hud.row(0), child(hud.row(0), "ModName"), panel("ModName", { text: "Sprint Boots" }));
    replace(hud.row(0), child(hud.row(0), "ModCost"), panel("ModCost", { text: "800" }));
    hud.settle();
    assert.strictEqual(child(hud.row(0), "ModCost").style.color, NEED);
  },
  "a rebuilt soul counter is found again"() {
    const hud = liveHud();
    replace(hud.hud, hud.goldPanel, panel("CurrentGoldAmount", {}, [panel("hudCurGoldLabel", { text: "750" })]));
    hud.settle();
    assert.deepStrictEqual(hud.rows(), ["-50"]);
  },

  // Team chat
  "a click sends the missing souls to team chat and empties the box"() {
    const hud = liveHud();
    hud.click();
    assert.deepStrictEqual(hud.commands, ["say_chat_team"]);
    assert.deepStrictEqual(hud.sent, [{ to: ENGLISH.team, text: "Need 150 more for Sprint Boots" }]);
    assert.strictEqual(hud.input.text, "");
  },
  "an unsent draft stays in the box and nothing is sent"() {
    const hud = liveHud({ draft: "gank mid" });
    hud.click();
    assert.strictEqual(hud.input.text, "gank mid");
    assert.deepStrictEqual(hud.sent, []);
  },
  "waits for the box to leave all chat"() {
    const hud = liveHud({ switchAfter: 3 });
    hud.click();
    assert.deepStrictEqual(hud.sent.map((m) => m.to), [ENGLISH.team]);
  },
  "one team reading is not enough"() {
    const hud = liveHud({ label: ENGLISH.team, switchAfter: 999 });
    const onactivate = clickHandler(child(hud.row(0), "RecentPurchaseDeficitLabel"));
    onactivate();
    hud.step();
    hud.label.text = ENGLISH.all;
    hud.settle();
    assert.deepStrictEqual(hud.sent, []);
  },
  "German: a box that stays on all chat gets nothing"() {
    const hud = liveHud({ words: GERMAN, switchAfter: 999 });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
  },
  "German: team chat still works"() {
    const hud = liveHud({ words: GERMAN, switchAfter: 3 });
    hud.click();
    assert.deepStrictEqual(hud.sent.map((m) => m.to), [GERMAN.team]);
  },
  '"(ALL)" is refused even when the game cannot translate the placeholder'() {
    const hud = liveHud({ localized: "#citadel_chat_placeholder", switchAfter: 999 });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
  },
  "a box that has no label text yet gets nothing"() {
    for (const label of ["", "#citadel_chat_placeholder"]) {
      const hud = liveHud({ label, localized: ENGLISH.all, switchAfter: 999 });
      hud.click();
      assert.deepStrictEqual(hud.sent, [], JSON.stringify(label));
    }
  },
  "quotes and semicolons never reach the box"() {
    const hud = liveHud({ queue: [['Sprint "Boots";quit', "800"]] });
    hud.click();
    assert.strictEqual(hud.sent[0].text, "Need 150 more for Sprint Boots quit");
  },
  "a second click within a second is ignored"() {
    const hud = liveHud();
    hud.click();
    hud.wait(999);
    hud.click();
    assert.strictEqual(hud.sent.length, 1);
    hud.wait(1);
    hud.click();
    assert.strictEqual(hud.sent.length, 2);
  },
  "no chat box: the click is dropped and the queue keeps updating"() {
    const hud = liveHud({ ready: false });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
    assert.strictEqual(hud.pending(), 1, "only the tick loop is left waiting");
  },
};

const failures = [];
for (const [title, check] of Object.entries(cases)) {
  try { check(); } catch (error) { failures.push(`${title}: ${error.message.split("\n")[0]}`); }
}
assert.deepStrictEqual(failures, [], `live HUD:\n${failures.join("\n")}`);

console.log(JSON.stringify({ script: path.basename(scriptPath), ok: true, live: Object.keys(cases).length, results }));

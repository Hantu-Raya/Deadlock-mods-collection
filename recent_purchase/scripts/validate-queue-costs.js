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
    IsValid() { return true; },
    GetParent() { return this.parent; },
    GetChildCount() { return this.children.length; },
    GetChild(i) { return this.children[i] || null; },
    BHasClass(c) { return this.classes.includes(c); },
    SetPanelEvent(name, fn) { this.events[name] = fn; },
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

function entry(name, cost) {
  return panel("", { classes: ["QuickbuyItem"] }, [
    panel("ModName", { text: name }),
    panel("ModCost", { text: cost }),
    panel("goldIcon"),
    panel("RecentPurchaseCostDivider", { text: " / " }),
    panel("RecentPurchaseDeficitLabel", { text: "0" }),
  ]);
}

function run({ gold, queue, sell = [] }) {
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
    },
  };
  vm.runInNewContext(source, sandbox, { filename: scriptPath });
  const tick = () => { const q = pending; pending = []; q.forEach((fn) => fn()); };
  tick();
  assert.ok(pending.length > 0, "tick loop must reschedule itself");

  const rows = queuePanel.children.map((e) => {
    const deficit = e.FindChildTraverse("RecentPurchaseDeficitLabel");
    return { name: e.FindChildTraverse("ModName").text, remaining: deficit.text, color: deficit.style.color, hasChat: typeof deficit.events.onactivate === "function" };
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

// Planned sells lower TOTAL only; their souls are not spendable yet.
results.sell = run({ gold: "650", queue: [["Sprint Boots", "800"]], sell: [["Extra Health", "800"]] });
assert.strictEqual(results.sell.total, "400");
assert.deepStrictEqual(results.sell.rows.map((r) => r.remaining), ["-150"]);

// No gold label: treated as 0 souls.
results.noGold = run({ gold: null, queue: [["Sprint Boots", "800"]] });
assert.deepStrictEqual(results.noGold.rows.map((r) => r.remaining), ["-800"]);

// --- Team chat ------------------------------------------------------------------
// A HUD with a chat box. The fake game opens it on `say_chat_team` and writes the team label `switchAfter` callback
// rounds later; until then the box keeps the label it had. `words` are the client language's two labels.
const ENGLISH = { all: "To (ALL):", team: "To (ALLIES):" };
const GERMAN = { all: "An (ALLE):", team: "An (VERB\u00dcNDETE):" };

function chatHud({ words = ENGLISH, draft = "", switchAfter = 0, name = "Sprint Boots", gold = "650", ready = true } = {}) {
  const label = panel("ChatTargetLabel", { text: words.all });
  const input = panel("ChatInput", { text: draft });
  const queuePanel = panel("QuickbuyQueue", {}, [entry(name, "800")]);
  const total = panel("RecentPurchaseTotalCostLabel", { text: "0" });
  const ctx = panel("HudQuickbuy", {}, [total, queuePanel]);
  const chat = panel("Chat", {}, ready ? [panel("ChatControls", {}, [label, input])] : []);
  panel("Hud", {}, [panel("CurrentGoldAmount", {}, [panel("hudCurGoldLabel", { text: gold })]), ctx, chat]);

  const sent = [], commands = [];
  let pending = [], rounds = -1, now = 100000;
  const sandbox = {
    Date: { now: () => now },
    $: {
      Schedule(_delay, fn) { pending.push(fn); },
      GetContextPanel() { return ctx; },
      Localize(token) { return token === "#citadel_chat_placeholder" ? words.all : token; },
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
  const deficit = queuePanel.children[0].FindChildTraverse("RecentPurchaseDeficitLabel");
  return {
    sent, commands, input, label, deficit, settle,
    click() { if (deficit.events.onactivate) deficit.events.onactivate(); settle(); },
    wait(ms) { now += ms; },
    pending: () => pending.length,
  };
}

const chatCases = {
  "a click sends the missing souls to team chat and empties the box"() {
    const hud = chatHud();
    hud.click();
    assert.deepStrictEqual(hud.commands, ["say_chat_team"]);
    assert.deepStrictEqual(hud.sent, [{ to: ENGLISH.team, text: "Need 150 more for Sprint Boots" }]);
    assert.strictEqual(hud.input.text, "");
  },
  "an unsent draft stays in the box and nothing is sent"() {
    const hud = chatHud({ draft: "gank mid" });
    hud.click();
    assert.strictEqual(hud.input.text, "gank mid");
    assert.deepStrictEqual(hud.sent, []);
  },
  "waits for the box to leave all chat"() {
    const hud = chatHud({ switchAfter: 3 });
    hud.click();
    assert.deepStrictEqual(hud.sent.map((m) => m.to), [ENGLISH.team]);
  },
  "English: a box that stays on all chat gets nothing"() {
    const hud = chatHud({ switchAfter: 999 });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
  },
  "German: a box that stays on all chat gets nothing"() {
    const hud = chatHud({ words: GERMAN, switchAfter: 999 });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
  },
  "German: team chat still works"() {
    const hud = chatHud({ words: GERMAN, switchAfter: 3 });
    hud.click();
    assert.deepStrictEqual(hud.sent.map((m) => m.to), [GERMAN.team]);
  },
  "quotes and semicolons never reach the box"() {
    const hud = chatHud({ name: 'Sprint "Boots";quit' });
    hud.click();
    assert.strictEqual(hud.sent[0].text, "Need 150 more for Sprint Boots quit");
  },
  "a second click within a second is ignored"() {
    const hud = chatHud();
    hud.click();
    hud.wait(999);
    hud.click();
    assert.strictEqual(hud.sent.length, 1);
    hud.wait(1);
    hud.click();
    assert.strictEqual(hud.sent.length, 2);
  },
  "no chat box: the click is dropped and the queue keeps updating"() {
    const hud = chatHud({ ready: false });
    hud.click();
    assert.deepStrictEqual(hud.sent, []);
    assert.strictEqual(hud.pending(), 1, "only the tick loop is left waiting");
  },
  "a covered item has nothing to say"() {
    const hud = chatHud({ gold: "800" });
    hud.click();
    assert.deepStrictEqual(hud.commands, []);
  },
};

const failures = [];
for (const [title, check] of Object.entries(chatCases)) {
  try { check(); } catch (error) { failures.push(`${title}: ${error.message.split("\n")[0]}`); }
}
assert.deepStrictEqual(failures, [], `team chat:\n${failures.join("\n")}`);

console.log(JSON.stringify({ script: path.basename(scriptPath), ok: true, chat: Object.keys(chatCases).length, results }));

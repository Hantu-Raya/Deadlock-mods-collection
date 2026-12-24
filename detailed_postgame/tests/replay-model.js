// MATCH REPLAY: the match model (pg_replay_model.js) on its own: texts in, values out. No page, no panels, no clock.
"use strict";

const assert = require("node:assert/strict");
const vm = require("node:vm");
const { script, check, read } = require("./harness.js");

// Two heroes, one a side. Hero 1's ability "a" cools 20 s, his ultimate "u" 100 s; "c" holds 2 charges of 10 s each.
// Item "i" cools 30 s; item "r" cuts ability cooldowns by half.
const TABLES = {
  heroes: { 1: ["a", "b", "c", "u"], 2: ["b", "a", "c", "u"] },
  abilities: { a: ["a.png", [20, 20, 20, 20], 1], b: ["b.png", [0, 0, 0, 0], 1], c: ["c.png", [10, 10, 10, 10], 2, [0, 0, 0, 0, 0]],
    u: ["u.png", [100, 100, 100, 100], 1] },
  items: { i: ["i.png", 0, 1, 30], r: ["r.png", 1, 1, 0, [50, 0, 0, 0, 0]] },
  tiers: { 7: 1, 8: 2 }, // status abilities: 7 an ultimate, 8 game-changing, any other ordinary
};
// (no $, no panel and no Date.now in this context: a model that reached for the page would throw)
function newModel() {
  const box = { Date: undefined };
  vm.createContext(box);
  vm.runInContext(script("pg_replay_model.js"), box, "pg_replay_model.js");
  return box.RPModel({ tables: TABLES, zips: [], log: (s) => assert.fail(`the model logged: ${s}`) });
}
const same = (a, b, why) => assert.equal(JSON.stringify(a), JSON.stringify(b), why);

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const DUR = 400;
// a hero's samples, one a second: he stands still, dead (health 0) from `from` to `to`
const stand = (x, y, from, to) => Array.from({ length: DUR + 1 }, (_, s) => {
  const at = (v) => { const n = Math.round(v * 4095); return B64[n >> 6] + B64[n & 63]; };
  return at(x) + at(y) + B64[s >= from && s < to ? 0 : 63];
}).join("");
const LEVEL = (n) => ((1 << n) - 1) << 16;
// slot 1 learns a, c and u at 10 s (a's second level at 200 s), buys i at 20 s and r at 150 s; slot 7 dies at 100 s
const mpText = ["RP2", DUR, 1, `1.1.0.11.${DUR + 1},7.2.1.22.${DUR + 1}`, "7.100.1.0.0", "",
  stand(0.25, 0.5, 0, 0) + stand(0.75, 0.5, 100, 120),
  [`1.10.a.0.0.${LEVEL(1)}`, `1.200.a.0.0.${LEVEL(2)}`, `1.10.c.0.0.${LEVEL(1)}`, `1.10.u.0.0.${LEVEL(1)}`, "1.20.i.0.0.0", "1.150.r.0.0.0"].join(","),
  ""].join("|");
// a cast at 50 and (with item r) at 160 s, c at 60 and 62 s, i at 70 s; the kill with an assist from nobody; the mid-boss at 200 s
const DICT = ["a", "c", "i"];
const evText = ["EV1", "0", "1000.7.1..300.0.1", "", "", "2000.8.0..1.0", "3000.s.0.0,3100.p.0.0", DICT.join(","),
  "500.1.0,600.1.1,620.1.1,700.1.2,1600.1.0", "1.900.1900"].join("|");
const b36 = (n) => n.toString(36);
const cdText = (records) => `CD1|${records}`;

function parts(model) {
  const mp = model.decode.mp(mpText), ev = model.decode.ev(evText);
  assert.ok(mp && ev, "the fixtures decode");
  return { mp, ev };
}

check("replay model: levels, deaths, respawns, kills and what a hero owns come out as values at any second", () => {
  // How it could fail: a level follows the count of rows instead of the mask, a sold or not yet bought item shows, a dead hero
  // keeps a place on the map, or the respawn and the score are off by a sample.
  const model = newModel(), { mp } = parts(model);
  const m = model.build({ mp });
  const [one, seven] = [m.bySlot.get(1), m.bySlot.get(7)];
  same([9, 10, 199, 200].map((t) => m.rowAt(one, t).abilities.map((a) => a.level)), [[0, 0, 0, 0], [1, 0, 1, 1], [1, 0, 1, 1], [2, 0, 1, 1]], "levels");
  same([19, 20, 150].map((t) => m.rowAt(one, t).items.map((x) => x.it.id)), [[], ["i"], ["i", "r"]], "the items owned");
  assert.equal(Math.round(m.sampleAt(one, 5).u * 100), 25, "where he stands");
  assert.equal(m.sampleAt(seven, 105), null, "dead: nowhere");
  same([99, 100, 110, 120].map((t) => m.rowAt(seven, t).respawn), [0, 20, 10, 0], "the seconds to his respawn");
  same([99, 100].map((t) => m.scoreAt(t)), [[0, 0], [1, 0]], "the score");
  same([m.lastDeath(7, 105, 8).t, m.lastDeath(7, 108, 8), m.lastDeath(1, 105, 8)], [100, null, null], "the skull's time");
  assert.equal(m.rowAt(one, 100).assists, null, "no assists without the demo");
  assert.equal(m.rowAt(one, 100).kills, 1, "his kill");
});

check("replay model: nothing is estimated while the exact cooldowns are awaited; then the estimate, or the demo's own windows", () => {
  // How it could fail: a pending match shows a guess that jumps later, the estimate ignores the cooldown items owned at the cast,
  // an exact window is taken for an estimate, or a charge ability shows a cooldown with a charge left.
  const model = newModel(), p = parts(model);
  const row = (m, t) => m.rowAt(m.bySlot.get(1), t);
  const cool = (m, i, t) => { const c = row(m, t).abilities[i].cooldown; return c && [Math.round(c.rem * 10) / 10, c.exact]; };
  const waiting = model.build({ ...p, pending: true });
  same([cool(waiting, 0, 55), row(waiting, 63).abilities[2].charges, row(waiting, 75).items[0].cooldown], [null, null, null], "pending: no guess");
  same(cool(waiting, 3, 100), [90, true], "the ultimate is exact without them");
  const guess = model.build(p);
  assert.equal(guess.estimated, 3, "a, c and i have no exact cooldown");
  same([cool(guess, 0, 55), cool(guess, 0, 70), cool(guess, 0, 165)], [[15, false], null, [5, false]], "20 s from the cast, 10 s with item r");
  same([59, 61, 63, 71].map((t) => row(guess, t).abilities[2].charges.n), [2, 1, 0, 1], "the charges left");
  same([cool(guess, 2, 61), cool(guess, 2, 63)], [null, [7, false]], "a cooldown only with none left");
  assert.equal(Math.round(row(guess, 75).items[0].cooldown.rem), 25, "the item's");
  assert.equal(row(guess, 75).items[0].usedAt, 70, "when it was used");
  const cd = model.decode.cd(cdText(`1.0.a.${b36(500)}.${b36(80)}`));
  const exact = model.build({ ...p, cd });
  same([cool(exact, 0, 55), cool(exact, 0, 60), cool(exact, 0, 165)], [[3, true], null, null], "the demo's window, and no guess beside it");
  assert.equal(exact.estimated, 2, "a is no estimate now");
});

check("replay model: an ability's stacks at t, only for the abilities the game counts them for", () => {
  // How it could fail: the count is a step late or early, one that goes down (Leech Therapy) keeps its peak, a stacking ability has
  // no count before its first stack, or an ability that never stacks shows a 0.
  const model = newModel(), p = parts(model);
  const cd = model.decode.cd(cdText(`1.30.a.${b36(500)}.${b36(4)}.${b36(100)}.${b36(80)}.${b36(50)}.${b36(78)}`));
  const m = model.build({ ...p, cd });
  const stacks = (i, t) => m.rowAt(m.bySlot.get(1), t).abilities[i].stacks;
  same([49, 50, 59.9, 60, 65].map((t) => stacks(0, t)), [0, 4, 4, 80, 78], "from each change on");
  assert.equal(stacks(1, 65), -1, "no counter, no number");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(css, /\.RPAbilStk \{[^}]*visibility: collapse;/, "hidden until the mouse is on the ability");
  assert.match(css, /\.RPAbil\.RPHasStk:hover \.RPAbilStk \{ visibility: visible; \}/);
});

check("replay model: the mid-boss, the bridge buffs and the urn at t", () => {
  // How it could fail: the mid-boss comes back at a fixed time, a buff nobody took stays up or its next time is after the match's
  // end, or the urn is on the ground after it was taken.
  const model = newModel(), p = parts(model);
  const m = model.build(p);
  same([199, 201, 620].map((t) => { const x = m.midbossAt(t); return [x.up, x.back]; }), [[true, 0], [false, 620], [true, 0]], "420 s after its first kill");
  same([m.bridgeAt(0, 100), m.bridgeAt(0, 301).up], [{ up: false, next: 300 }, true], "a buff from 5:00");
  same([299, 305, 311].map((t) => !!m.urnAt(t)), [false, true, false], "the urn on the ground");
  assert.ok(m.feed.every((e, i, list) => !i || list[i - 1].t <= e.t), "the feed is in time's order");
});

check("replay model: a match never changes; a new part makes a new match that shares what the part does not touch", () => {
  // How it could fail: a late part writes on the players a page already drew from (the old match changes under it), or every part
  // makes new players and a new feed (the page rebuilds its rows and the feed flickers).
  const model = newModel(), p = parts(model);
  const first = model.build({ mp: p.mp }), before = JSON.stringify([first.players, first.feed]);
  const events = model.build({ ...p, pending: true });
  assert.equal(JSON.stringify([first.players, first.feed]), before, "the first match is as it was");
  assert.ok(events.players !== first.players && events.feed !== first.feed, "the events change the players and the feed");
  const cooled = model.build({ ...p, cd: model.decode.cd(cdText(`1.0.a.${b36(500)}.${b36(80)}`)) });
  assert.ok(cooled.players !== events.players && cooled.feed === events.feed, "the cooldowns change the players only");
  assert.equal(events.players[0].abil[0].cd, null, "and not the match before");
  assert.ok(model.build(p).pending === false && model.build(p).players === model.build(p).players, "the same parts, the same players");
});

check("replay model: the main status is the cube, then an ultimate's, then a game-changing ability's, then the most disabling, then the latest", () => {
  // How it could fail: a plain stun hides a cube or an ultimate's slow, or two equal ones flip with the order in the text.
  const model = newModel(), { mp } = parts(model);
  // SP1 records: slot.state.start.dur.ability.caster; the abilities 7 (ultimate), 8 (game-changing), 9 (ordinary)
  const main = (...spans) => {
    const st = model.decode.st(`SP1|7,8,9|${spans.map(([s, from, ab]) => `1.${s}.${b36(from * 10)}.${b36(100)}.${ab}.7`).join(",")}`);
    const m = model.build({ mp, st });
    assert.ok(m.hasStatuses);
    const x = m.statusAt(1, 5.5)[0];
    return [x.s, x.ab, x.from];
  };
  const STUN = 0, SILENCE = 1, CUBE = 3, MOVE = 4;
  same(main([STUN, 1, 0], [CUBE, 2, 2]), [CUBE, "9", 2], "a cube over an ultimate's stun, whatever its ability");
  same(main([STUN, 1, 2], [MOVE, 2, 0]), [MOVE, "7", 2], "an ultimate's slow over a plain stun");
  same(main([STUN, 1, 2], [SILENCE, 2, 1]), [SILENCE, "8", 2], "game-changing over ordinary");
  same(main([SILENCE, 3, 2], [STUN, 1, 2]), [STUN, "9", 1], "the more disabling of one tier");
  same(main([STUN, 1, 2], [STUN, 4, 2]), [STUN, "9", 4], "the later of two alike");
  same(model.build({ mp }).statusAt(1, 5), [], "none without the job");
});

check("replay model: a text that is not one decodes to null, one from an older page to \"none\", and an empty match answers", () => {
  // How it could fail: a cut or foreign text throws inside the feed (the job hangs), an old page's reply counts as a failure, or
  // the map asks a match that is not there yet.
  const model = newModel();
  for (const name of ["mp", "ev", "st"]) for (const text of ["", "XX9|", "RP2|x"]) assert.equal(model.decode[name](text), null, `${name} ${text}`);
  assert.equal(model.decode.mp(mpText.replace(/.\|([^|]*)\|$/, "|$1|")), null, "positions a character short");
  assert.equal(model.decode.cd("EV4|0"), "none", "the events' text again: a page from before the cooldowns");
  const m = model.empty;
  same([m.midbossAt(500).up, m.bridgeAt(1, 400), m.urnAt(5), m.riftAt(5), m.netWorthAt(5), m.buildingDown(0, 500), m.troopersAt(5), m.zipOwnersAt(5).own],
    [true, { up: false, next: -1 }, null, null, null, false, null, []], "nothing happened in it");
});

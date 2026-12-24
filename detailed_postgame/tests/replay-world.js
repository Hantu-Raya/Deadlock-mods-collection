// Fixtures for the MATCH REPLAY checks: match metadata, demo events and cooldowns, and helpers to read the page.
"use strict";

const assert = require("node:assert/strict");
const vm = require("node:vm");
const { MockPanel, createPanoramaHarness, createVmContext, runInVm } = require("../../scripts/hp-colors-panorama-test-adapter.js");
const { PREFS_URL, PAGE_SCRIPTS, read, script, lastRun, WORLDS, parseLayout, loadInto, findAll } = require("./harness.js");

// ---------------------------------------------------------------- MATCH REPLAY page (pg_replay.js)
// The replay runs in the same synthetic page as the board: pg_replay.xml loaded into #ReplayScreen of a mock
// CitadelPostGameNew, the real dps/v1 page behind the fake CEF panel (op "mp") and deadlock-api metadata made here.
// Engine facts from the live probe (2026-12-20, build 6913): $.MousePosition gives window px; a left or right drag
// raises DragStart, a middle drag never does; the wheel only scrolls a scroll panel; a key bind on a panel fires
// while it has the key focus (the adapter's SetFocus sets .focused). $.Schedule(0) runs on the next frame (1/60 s
// here, or the loop would spin in place).
// One panel has the key focus at a time, as in the engine (the shared adapter's SetFocus only sets .focused): the
// drawing's RPKeys takes it from the pad and gives it back.
{
  let focusedPanel = null;
  MockPanel.prototype.SetFocus = function () {
    if (focusedPanel && focusedPanel !== this) focusedPanel.focused = false;
    this.focused = true;
    focusedPanel = this;
  };
}
for (const [name, fn] of [["SetDraggable", function (on) { this.draggable = !!on; }],
  ["SetAcceptsFocus", function (on) { this.acceptsFocus = !!on; }],
  ["ScrollParentToMakePanelFit", function () { const p = this.GetParent() && this.GetParent().GetParent(); if (p) p.scrolloffset_y = -3333; }]]) {
  if (typeof MockPanel.prototype[name] !== "function") MockPanel.prototype[name] = fn;
}
// A short match made here: 12 players on circles (one turn per 120 s), slot 1 dead from 100 s to 119 s (killed
// by slot 7 at 99 s), Amber's lane-1 Guardian (objective 1) down at 150 s. Positions are in deadlock-api's
// format (each path its own box, 0..16383).
function replayMeta() {
  const dur = 240, n = dur + 1;
  const players = [], paths = [];
  for (let i = 0; i < 12; i++) {
    const slot = i + 1, team = i < 6 ? 0 : 1;
    const xs = [], ys = [], health = [];
    for (let s = 0; s < n; s++) {
      const a = 2 * Math.PI * s / 120 + i;
      xs.push(-3000 + i * 500 + 1500 * Math.cos(a));
      ys.push((team ? 4000 : -4000) + 1500 * Math.sin(a));
      health.push(slot === 1 && s >= 100 && s < 120 ? 0 : slot === 2 && s >= 50 && s < 60 ? 20 : 100 - (s % 50));
    }
    const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    paths.push({ player_slot: slot, x_min: box[0], x_max: box[1], y_min: box[2], y_max: box[3],
      x_pos: xs.map((x) => Math.round((x - box[0]) / (box[1] - box[0]) * 16383)),
      y_pos: ys.map((y) => Math.round((y - box[2]) / (box[3] - box[2]) * 16383)), health, combat_type: [], move_type: [] });
    players.push({ player_slot: slot, hero_id: [1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14][i], team, account_id: 1000 + slot,
      items: slot === 5 ? REPLAY_SLOT5_ITEMS : [],
      death_details: slot === 1 ? [{ game_time_s: 99, killer_player_slot: 7, death_pos: { x: xs[99], y: ys[99], z: 0 } }] : [] });
  }
  return { match_info: { duration_s: dur, players, objectives: [{ team_objective_id: 1, team: 0, destroyed_time_s: 150 },
    { team_objective_id: 3, team: 1, destroyed_time_s: 0 }], mid_boss: [{ team_killed: 0, team_claimed: 0, destroyed_time_s: 128 }],
  match_paths: { version: 1, interval_s: 1, x_resolution: 16383, y_resolution: 16383, paths } } };
}
// Slot 5 is Abrams (hero 6; RP_TABLES heroes 6 = Siphon Life 4072270083, Shoulder Charge, Infernal Resilience,
// Seismic Impact 509856396): Siphon Life unlocked at 10 s and at level 3 from 40 s (upgrade_info >> 16 = the mask
// (1 << level) - 1; the level-2 row is missing, as real metadata sometimes has), Seismic Impact at 60 s; Cold Front (1976391348, spirit) bought at 20 s and sold at 200 s.
const REPLAY_SLOT5_ITEMS = [
  { game_time_s: 10, item_id: 4072270083, upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 },
  { game_time_s: 40, item_id: 4072270083, upgrade_id: 77, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 7 << 16 },
  { game_time_s: 60, item_id: 509856396, upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 },
  { game_time_s: 20, item_id: 1976391348, upgrade_id: 1, sold_time_s: 200, flags: 0, imbued_ability_id: 0, upgrade_info: 0 }];
// The synthetic match's world position of a slot at s seconds (replayMeta's circles).
function replayWorldPos(slot, s) {
  const i = slot - 1, a = 2 * Math.PI * s / 120 + i;
  return [-3000 + i * 500 + 1500 * Math.cos(a), (i < 6 ? -4000 : 4000) + 1500 * Math.sin(a)];
}
// The synthetic match's rift and team net worth, as the rows of the page's EV3_QUERIES 11..15 (EV3): one rift at the
// east site, spawner at 60 s, warning at 120 s, open at 140 s; Amber captures from 150 s (25 % at 155 s, 75 % at
// 165 s), Sapphire to 30 % and blocked from 165 s; Amber scores at 170 s (1482 souls), the zone goes at 173 s. Net
// worth per 5 s bucket b: Amber 600 + 40 b, Sapphire 500 + 30 b.
const EV3_TICK = 64;
const EV3_GIVEUP = 3.4e38;

function replayDemoEv3(GST, durationSeconds) {
  if (typeof GST !== "number" || !isFinite(GST)) throw new Error("replayDemoEv3: GST must be a number");
  const duration = typeof durationSeconds === "number" ? durationSeconds : 1800;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const f7 = (x) => Math.round(x * 1e7) / 1e7; // float32-like precision as in the real rows

  // 11: game rules, one row per second of the open window
  const q11 = [];
  for (let s = 140; s <= 173; s++) {
    const scored = s >= 170;
    q11.push({
      s,
      p0: f7(clamp01((s - 150) / 20)),
      p1: f7(0.3 * clamp01((s - 155) / 10)),
      c0: s >= 150 && s <= 170 ? 2 : 0,
      c1: s >= 155 && s <= 170 ? 1 : 0,
      b0: 0,
      b1: s >= 165 ? 1 : 0,
      sc: scored ? 2 : -1,
      ts: scored ? GST + 170 : 0,
      tc: s >= 150 ? GST + 150 : GST + 140,
      tg: s >= 150 ? GST + 210 : EV3_GIVEUP,
      tt: 3,
      tb: 34,
      ag: 1482
    });
  }

  // 12: the capture zone entity: create (open), the update that disables it, delete
  const zoneAt = (tick, dt, dis) => ({ tick, e: 3205, dt, cx: 78, cy: 64, cz: 64, vx: 480, vy: 0, vz: 420, dis });
  const q12 = [
    zoneAt(140 * EV3_TICK, "create", false),
    zoneAt(170 * EV3_TICK, "update", true),
    { tick: 173 * EV3_TICK, e: 3205, dt: "delete" }
  ];
  // 13: the spawner (created 60 s, deleted when the zone opens)
  const q13 = [
    { tick: 60 * EV3_TICK, e: 3570, dt: "create" },
    { tick: 140 * EV3_TICK, e: 3570, dt: "delete" }
  ];
  // 14: the HUD announcement
  const q14 = [{ tick: 120 * EV3_TICK }];

  // 15: team net worth per 5 s bucket (tick / 320), summed over a team's six controllers
  const q15 = [];
  const buckets = Math.floor(duration / 5);
  const split = (total, n) => { const a = []; for (let i = 0; i < n; i++) a.push(Math.floor(total / n) + (i < total % n ? 1 : 0)); return a; };
  for (let b = 0; b < buckets; b++) {
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    q15.push({ b, tm: 2, nw: sum(split(600 + 40 * b, 6)), n: 6 });
    q15.push({ b, tm: 3, nw: sum(split(500 + 30 * b, 6)), n: 6 });
    q15.push({ b, tm: 1, nw: 0, n: 4 });
  }
  return [q11, q12, q13, q14, q15];
}
// The synthetic match's zipline nodes, as the rows of the page's query 16 (EV4 ZN): four nodes per lane at the cable's
// points 0, 1/3, 2/3 and the end; lane 1: Amber, Amber, nobody, Sapphire from 0 s, node 2 Amber at 120 s, node 3 at
// 180 s; lanes 4 and 6: Amber, Amber, Sapphire, Sapphire throughout.
const EV4_TICK = 64;
// ZIPS point index and [u, v, z] per lane, then the world position the page sees (rounded): see check-replay-demo-ev4.js
const EV4_POINTS = {
  1: [[0, 0.55664, -0.00149, 1524, 1218, 10784], [64, 0.23988, 0.27687, 1022, -5594, 4798], [128, 0.17144, 0.64378, 946, -7065, -3092], [192, 0.43155, 1.00177, 1472, -1472, -10790]],
  4: [[0, 0.44048, 1.00102, 1472, -1280, -10774], [38, 0.46637, 0.63969, 1030, -723, -3004], [76, 0.52495, 0.36424, 1025, 537, 2919], [114, 0.55952, -0.00149, 1524, 1280, 10784]],
  6: [[0, 0.4494, 1.00177, 1472, -1088, -10790], [65, 0.76623, 0.68184, 903, 5725, -3910], [131, 0.81845, 0.29762, 960, 6848, 4352], [196, 0.56203, -0.00223, 1520, 1334, 10800]]
};
const EV4_FIRST_ENTITY = { 1: 2701, 4: 2721, 6: 2741 }; // ascending along the cable
// m_iTeamNum of each node at the start, per lane; lane 1 changes: [second, node, m_iTeamNum]
const EV4_START = { 1: [2, 2, 0, 3], 4: [2, 2, 3, 3], 6: [2, 2, 3, 3] };
const EV4_CHANGES = [[120, 2, 2], [180, 3, 2]];

function replayDemoEv4(GST) {
  if (typeof GST !== "number" || !isFinite(GST)) throw new Error("replayDemoEv4: GST must be a number");
  const rows = [];
  for (const lane of [1, 4, 6]) {
    EV4_POINTS[lane].forEach((p, k) => rows.push({ tick: 0, e: EV4_FIRST_ENTITY[lane] + k, tm: EV4_START[lane][k], ln: lane, x: p[4] + 0.0, y: p[5] + 0.0, z: p[3] + 0.0 }));
  }
  for (const [sec, node, tm] of EV4_CHANGES) {
    const p = EV4_POINTS[1][node];
    rows.push({ tick: sec * EV4_TICK, e: EV4_FIRST_ENTITY[1] + node, tm, ln: 1, x: p[4] + 0.0, y: p[5] + 0.0, z: p[3] + 0.0 });
  }
  return rows;
}

// The synthetic match's cooldown job (op ev version 5, the page's CD query; all rows in its first result): slot 5's
// Siphon Life 90-104 s, rescaled at 95 s to 90.5-105 s (one window, 90-105 s), and 150-170 s; its ultimate 100-160 s;
// Cold Front (an active item) 30-62 s. Slot 12's Explosive Barrel (2 charges, 7.5 s between them, 28 s each): 2 from
// 60 s, cast at 100 s (1 left, recharging to 128 s) and 110 s (none), 1 back at 128 s (the next to 156 s), 2 at 156 s.
// Classes from the page's own id -> table map. (.tmp/re/cooldowns/replay-demo-cd.js)
function replayCdJob() {
  const GST = 47.671875;
  const d = vm.runInNewContext(/var CD_CLASSES[\s\S]*?var CD_IDS = "[^"]*";/.exec(PAGE_SCRIPTS[PREFS_URL])[0] + "; ({ CD_CLASSES, CD_IDS })");
  const cls = {};
  for (const p of d.CD_IDS.split(",")) { const q = p.split("."); cls[parseInt(q[0], 36)] = d.CD_CLASSES[parseInt(q[1], 36)]; }
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  const rows = [];
  const emit = (e, id, list) => list.forEach(([t, s, x, f]) => rows.push({ c: cls[id], tick: Math.round(t * 64), e, o: (5 << 14) | 105,
    u: hex(id), s: GST + s, x: GST + x, rs: 0, rx: 0, f }));
  emit(3001, 4072270083, [[90, 90, 104, 1], [95, 90.5, 105, 1], [150, 150, 170, 1]]);
  emit(3002, 509856396, [[100, 100, 159, 1], [101, 100.5, 160, 1]]);
  emit(3003, 1976391348, [[30, 30, 62, 1]]);
  const keg = 1235098866;
  for (const [t, n, s, x, rs, rx, f] of [[60, 2, 0, 0, 0, 0, 1], [100, 1, 100, 107.5, 100, 128, 1], [110, 0, 110, 117.5, 100, 128, 1],
    [128, 1, 110, 117.5, 128, 156, 0], [156, 2, 110, 117.5, 128, 156, 0]]) {
    rows.push({ c: cls[keg] || "CCitadel_Ability_ExplosiveBarrel", tick: Math.round(t * 64), e: 3004, o: (5 << 14) | 112, u: hex(keg),
      s: s ? GST + s : 0, x: x ? GST + x : 0, n, rs: rs ? GST + rs : 0, rx: rx ? GST + rx : 0, f });
  }
  rows.sort((a, b) => a.tick - b.tick);
  const job = Array.from({ length: 8 }, (_, i) => (i === 0 ? rows : []));
  job.tr = replayTroopers();
  return job;
}
// The minimap's troopers (CCitadelTrooperMinimap, the page's trooper query: a row every 33 ticks, 192 slots of x, y,
// flags; bit 2 in use, bit 0 Amber; a byte at the square's edge is parked): an Amber trooper (slot 0) walking east
// from byte 60, 100 a byte a sample from 50 s to 80 s; a Sapphire one (slot 1) standing at 150, 150 from 60 s to 70 s;
// slot 2 parked at 110, 2 the whole time (never shown).
function replayTroopers() {
  const out = [];
  for (let tick = 32; tick < 240 * 64; tick += 33) {
    const t = tick / 64, x = new Array(192).fill(0), y = new Array(192).fill(0), f = new Array(192).fill(0);
    if (t >= 50 && t < 80) { x[0] = 60 + Math.floor((tick - 50 * 64) / 33); y[0] = 100; f[0] = 5; }
    if (t >= 60 && t < 70) { x[1] = 150; y[1] = 150; f[1] = 4; }
    x[2] = 110; y[2] = 2; f[2] = 5;
    out.push({ tick, x, y, f });
  }
  return out;
}
// Its demo, as the rows of the page's ten EV_QUERIES: controller of slot s = entity 20 + s, account 1000 + s; pawn =
// entity 100 + s, handle (5 << 14) | (100 + s). Game start (curtime at tick 0) 47.671875 s, no pause.
// Kill: slot 1 by slot 7 at 99.4 s (the metadata says 99), slot 8 assists, 500 souls, first blood, slot 7's first
// ability. Soul bags: slot 2 recovers slot 1's at 120 s; slot 8 steals slot 1's at 125 s. Mid-boss: slot 3 at 128 s;
// rejuvenators: slot 3 at 130 s, slot 9 steals one at 131 s. Guardian (Amber lane 1) by slot 9 at 150 s. Urn: spawns
// at 140 s where slot 2 is at 145 s, gone at 145 s (slot 2 picks it up), Amber delivers it at 200 s (247 each).
// Casts: slot 5's Siphon Life at 90 s. Slot 5's ultimate cooldown 100 s to 160 s. Heights (EV2, half-second buckets):
// everyone at the street (256) for 240 s, slot 3 up at 1500 from 100 s to 140 s.
function replayDemo() {
  const GST = 47.671875;
  const h = (s) => (5 << 14) | (100 + s);
  const tk = (t) => Math.round(t * 64);
  const urn = replayWorldPos(2, 145), back = replayWorldPos(2, 200);
  const cell = (x) => Math.floor((x + 32768) / 512);
  const urnRow = { e: 900, tm: 4, cx: cell(urn[0]), cy: cell(urn[1]), vx: urn[0] + 32768 - cell(urn[0]) * 512, vy: urn[1] + 32768 - cell(urn[1]) * 512 };
  const rows = [
    [{ tick: tk(99.4), v: 101, a: 107, s: [108], ab: 3133377790, g: 500, fb: true }],
    [{ tick: tk(120), p: h(2), o: h(1), g: 300 }, { tick: tk(125), p: h(8), o: h(1), g: 450 }],
    [{ tick: tk(130), p: h(3), ty: 4, ut: 2, kt: 2 }, { tick: tk(131), p: h(9), ty: 4, ut: 3, kt: 2 }],
    [{ tick: tk(128), tm: 4, mk: null, c: 8, k: 103, g: 0 }, { tick: tk(150), tm: 2, mk: 1, c: 5, k: 109, g: 1375 }],
    [Object.assign({ tick: tk(140), dt: "create" }, urnRow), { tick: tk(145), e: 900, dt: "delete" }],
    // 5: slot 2's pawn (102) carries the urn from its pickup at 145 s to 200 s, where it stands on a return point
    [{ tick: 0, e: 1927, c: -1, x: back[0], y: back[1] }, { tick: tk(145), e: 102, c: 1, x: urn[0], y: urn[1] },
      { tick: tk(200), e: 102, c: 0, x: back[0], y: back[1] }],
    [{ tick: tk(90), p: h(5), c: h(5), n: "citadel_ability_bull_heal" }],
    Array.from({ length: 12 }, (_, i) => ({ e: 21 + i, acc: 1001 + i, hp: h(i + 1) })),
    [{ tick: tk(100), e: 25, s: GST + 100, en: GST + 160 }],
    [{ tick: 0, pa: false, pt: 0, gst: GST }],
    Array.from({ length: 12 * 480 }, (_, i) => {
      const s = 1 + Math.floor(i / 480), b = i % 480;
      return { e: 100 + s, b, z: s === 3 && b >= 200 && b < 280 ? 1500 : 256 };
    }),
    ...replayDemoEv3(GST, 240),
    replayDemoEv4(GST)
  ];
  rows.pt = replayDemoPaths();
  return rows;
}
// The synthetic demo's paths, as the rows of the version 7 job's query 10 (EV7_PT): every 8th tick of every alive
// pawn (100 + slot) on replayMeta's circles, x y in 4 units and z in 8, slot 3 up at 1504 from 100 s to 140 s (Z's
// 1500 on the grid), slot 1 dead from its kill at 99.4 s to 120 s. Between the metadata's seconds slot 6 sidesteps
// 400 units east from 20.25 s to 20.75 s, and slot 4 teleports 3000 units east at 30.5 s and back at 40 s.
const RP_DODGE = 400, RP_TELEPORT = 3000;
function replayDemoPaths() {
  const out = [];
  for (let slot = 1; slot <= 12; slot++) {
    for (let t = 0; t <= 240 * 8; t++) {
      const s = t / 8;
      if (slot === 1 && s >= 99.4 && s < 120) continue;
      const [x, y] = replayWorldPos(slot, s);
      const dx = slot === 6 && s >= 20.25 && s < 20.75 ? RP_DODGE : slot === 4 && s >= 30.5 && s < 40 ? RP_TELEPORT : 0;
      out.push({ t, e: 100 + slot, x: Math.round((x + dx) / 4), y: Math.round(y / 4), z: Math.round((slot === 3 && s >= 100 && s < 140 ? 1500 : 256) / 8) });
    }
  }
  return out;
}
// The status job (op st) of the synthetic match: pawn 100 + slot. Slot 2 stunned 30-33 s with no ability (a blind row 30 s
// carries no stun flag), slot 3 cubed 50-56 s by slot 4 and stunned 52-54 s inside it, slot 5 hit by Mo & Krill's Combo
// (slot 8) 80-82.4 s, slot 6 silenced 100-103 s by slot 7, slot 7 asleep 120-125 s with ability movement 121-123 s,
// slot 1 stunned 98 s to its death at 99.4 s (the pre-death pattern: dropped) and a non-hero pawn (never shown).
function replayStJob() {
  const tk = (t) => Math.round(t * 64);
  const h = (s) => (5 << 14) | (100 + s);
  return [
    [{ tick: tk(10), e: 999, s: 1 }, { tick: tk(12), e: 999, s: 0 }, { tick: tk(30), e: 102, s: 1 }, { tick: tk(33), e: 102, s: 0 },
      { tick: tk(50), e: 103, s: 8 }, { tick: tk(52), e: 103, s: 9 }, { tick: tk(54), e: 103, s: 8 }, { tick: tk(56), e: 103, s: 0 },
      { tick: tk(80), e: 105, s: 1 }, { tick: tk(82.4), e: 105, s: 0 }, { tick: tk(98), e: 101, s: 1 }, { tick: tk(99.4), e: 101, s: 0 },
      { tick: tk(100), e: 106, s: 2 }, { tick: tk(103), e: 106, s: 0 }, { tick: tk(120), e: 107, s: 4 }, { tick: tk(121), e: 107, s: 20 },
      { tick: tk(123), e: 107, s: 4 }, { tick: tk(125), e: 107, s: 0 }],
    [{ tick: tk(30), v: h(2), a: h(9), ab: 1235098866, si: 16 }, { tick: tk(80), v: h(5), a: h(8), ab: 1917840730, si: 33 },
      { tick: tk(100), v: h(6), a: h(7), ab: 1074714947, si: 8 }],
    [{ tick: tk(50), p: h(4), c: h(4), n: "viscous_restorative_goo" }]
  ];
}
// The SP2 status job: every state the page now emits, one victim each, in the same synthetic match (pawn 100 + slot; slots 1
// to 6 Amber, 7 to 12 Sapphire). Mask words are the state flags (1 stun, 2 silence, 4 sleep, 8 cube, 16 move, 32 curse,
// 64 root, 128 hex, 256 chained, 512 Eternal Night, 1024 dragged, 2048 pulled down, 4096 fear). Slot 2: Eternal Night
// (an ultimate) 30-38 s with a stun by a plain ability 32-34 s; slot 3: the cube 50-56 s over Eternal Night 48-58 s;
// slot 4: sleep by Sleep Dagger (game-changing) 70-73 s with a plain stun 71-72 s; slot 5: a plain silence 90-95 s with a
// plain stun 92-94 s; slot 6: Apollo's curse (and the silence that goes with it) 100-102 s; slot 7 root 110-112 s (Grasping
// Hands); slot 8 hex 120-122 s; slot 9 chained 130-133 s (named by Chain Gang's cast only); slot 10 dragged 140-141.5 s
// (Luggage Cart); slot 11 pulled down 150-152 s and slot 12 feared 160-162.5 s (casts only); then the ESTIMATED ones from
// notify rows with flag 16: Sand Blast on slot 1 at 170 s (2.5 s), Crow Familiar on slot 2 at 175 s (5 s), Tail Whack on
// slot 3 at 185 s (2 s), Serrated Knives on slot 4 at 190 s (5 s).
const ST2_IDS = { night: 1168182161, ground: 3561817145, sleep: 2948410412, barrel: 1235098866, apollo: 494112189, hands: 2001589780,
  hex: 2142213586, cart: 1719512318, sand: 1914797280, crow: 2048438176, tail: 3117047651, knives: 2460791803 };
function replaySt2Job() {
  const tk = (t) => Math.round(t * 64);
  const h = (s) => (5 << 14) | (100 + s);
  const S = (t, slot, s) => ({ tick: tk(t), e: 100 + slot, s });
  const N = (t, v, a, ab, si) => ({ tick: tk(t), v: h(v), a: h(a), ab, si });
  const C = (t, slot, name) => ({ tick: tk(t), p: h(slot), c: h(slot), n: name });
  return [
    [S(30, 2, 512), S(32, 2, 513), S(34, 2, 512), S(38, 2, 0), S(48, 3, 512), S(50, 3, 520), S(56, 3, 512), S(58, 3, 0),
      S(70, 4, 4), S(71, 4, 5), S(72, 4, 4), S(73, 4, 0), S(90, 5, 2), S(92, 5, 3), S(94, 5, 2), S(95, 5, 0), S(100, 6, 34), S(102, 6, 0),
      S(110, 7, 64), S(112, 7, 0), S(120, 8, 128), S(122, 8, 0), S(130, 9, 256), S(133, 9, 0), S(140, 10, 1024), S(141.5, 10, 0),
      S(150, 11, 2048), S(152, 11, 0), S(160, 12, 4096), S(162.5, 12, 0)],
    [N(30, 2, 9, ST2_IDS.night, null), N(32, 2, 8, ST2_IDS.ground, 1), N(48, 3, 10, ST2_IDS.night, null), N(70, 4, 10, ST2_IDS.sleep, 4),
      N(71, 4, 11, ST2_IDS.ground, 1), N(90, 5, 7, ST2_IDS.barrel, 8), N(92, 5, 8, ST2_IDS.ground, 1), N(100, 6, 7, ST2_IDS.apollo, 24),
      N(110, 7, 3, ST2_IDS.hands, 32), N(120, 8, 2, ST2_IDS.hex, 16), N(140, 10, 1, ST2_IDS.cart, 32),
      N(170, 1, 8, ST2_IDS.sand, 16), N(175, 2, 9, ST2_IDS.crow, 16), N(185, 3, 10, ST2_IDS.tail, 16), N(190, 4, 11, ST2_IDS.knives, 16)],
    [C(50, 4, "viscous_restorative_goo"), C(129.5, 4, "ability_punkgoat_tether"), C(149.5, 5, "ability_werewolf_netshot"),
      C(159.8, 6, "ability_nurse_fear")]
  ];
}
const REPLAY_ID = "200000001";
function replayWorld({ api = { [REPLAY_ID]: replayMeta() }, apiDown = false, demo = null, cdJob = null, stJob = null, real = null } = {}) {
  const harness = createPanoramaHarness({ rootWidth: 1920, rootHeight: 1080 });
  // the shared adapter drops the options a panel is made with; keep them, as board-world.js does (hittest is read by a check)
  const create = harness.$.CreatePanel;
  harness.$.CreatePanel = (type, parent, id, props) => {
    const panel = create(type, parent, id);
    for (const [key, value] of Object.entries(props || {})) if (key !== "class" && key !== "text") panel.attributes[key] = String(value);
    return panel;
  };
  WORLDS.push(harness.root);
  const web = { disk: {}, api, apiDown, harness, apiDelay: 300, demo, cdJob, stJob, real };
  harness.root.__web = web;
  const pg = new MockPanel("CitadelPostGameNew", harness.root, "PostGamePage");
  pg.AddClass("PageVisible");
  const nav = new MockPanel("Panel", pg, "CarouselNavItems");
  const navItem = new MockPanel("Panel", nav, "");
  navItem.AddClass("CarouselNavItem");
  navItem.AddClass("MatchReplay");
  const navIcon = new MockPanel("Panel", navItem, "");
  navIcon.AddClass("Icon");
  const screen = new MockPanel("Panel", pg, "ReplayScreen");
  const host = new MockPanel("Panel", screen, "RPHost");
  loadInto(host, parseLayout(read("panorama/layout/detailed_postgame/pg_replay.xml")));
  const f = (id) => host.FindChildTraverse(id);
  f("RPView").actuallayoutwidth = 1920;
  f("RPView").actuallayoutheight = 1080;
  f("RPTrack").actuallayoutwidth = 800;
  f("RPBind").__text = real ? String(real) : REPLAY_ID;
  harness.contextPanel = host;
  const keys = {};
  const mouse = { x: 960, y: 540 };
  const schedule = harness.$.Schedule;
  harness.$.Schedule = (delay, fn) => schedule(Number(delay) > 0 ? delay : 1 / 60, fn);
  harness.$.MousePosition = () => ({ x: mouse.x, y: mouse.y });
  harness.$.RegisterKeyBind = (panel, key, fn) => { (keys[key] = keys[key] || []).push({ panel, fn }); };
  harness.$.Localize = (token) => ({ "#Citadel_Team1_Name": "The Hidden King", "#Citadel_Team2_Name": "The Archmother" })[token] || token;
  // pg_replay.xml includes the generated tables, the data feed and the match model first, in the same context
  const vmContext = createVmContext(harness);
  runInVm(script("pg_replay_tables.js"), vmContext, "pg_replay_tables.js");
  runInVm(script("pg_replay_feed.js"), vmContext, "pg_replay_feed.js");
  runInVm(script("pg_replay_model.js"), vmContext, "pg_replay_model.js");
  runInVm(script("pg_replay.js"), vmContext, "pg_replay.js");
  lastRun.logs = harness.logs;
  const advance = (ms) => harness.scheduler.runFor(ms, 100000);
  const show = () => { screen.AddClass("Focused"); advance(6000); }; // (past the start gate when there is no demo: its answer comes on the second poll)
  const leaves = () => f("RPView").children.filter((l) => l.classes.has("RPLeaf"));
  // the camera, read back from the bottom layer's transform (Panorama applies the list left to right)
  const camera = () => {
    const m = /^translate3d\( (-?[\d.]+)px, (-?[\d.]+)px, (-?[\d.]+)px \) scale3d\( ([\d.]+), [\d.]+, [\d.]+ \) rotateZ\( (-?[\d.]+)deg \) rotateX\( ([\d.]+)deg \)$/
      .exec(String(leaves()[0].style.transform));
    assert.ok(m, `bottom layer transform: ${leaves()[0].style.transform}`);
    // a leaf laid out k times the map (texel for pixel) moves k times as far and is scaled by zoom / k
    const k = Math.max(1, (parseFloat(leaves()[0].style.width) || RP_M * RP_VOL_SPAN) / (RP_M * RP_VOL_SPAN));
    return { tx: +(m[1] / k).toFixed(2), ty: +(m[2] / k).toFixed(2), z: +(m[4] * k).toFixed(4), yaw: +m[5], pitch: +m[6] };
  };
  const press = (key) => { for (const { panel, fn } of keys[key] || []) if (panel.focused) { fn(); return; } assert.fail(`no focused panel took ${key}`); };
  return { harness, web, pg, screen, host, f, keys, mouse, advance, show, leaves, camera, press, navIcon, logs: harness.logs };
}
// the map side and centre the script uses (MAP_FILL 0.86 of the shorter side of a 1920 x 1080 view)
const RP_M = 1080 * 0.86;
const rpMarker = (panel) => ({ x: parseFloat(panel.style.x), y: parseFloat(panel.style.y), shown: panel.style.visibility !== "collapse" });

// the map's leaves (pg_replay.js volPanel): one bare Image per layer (47, bottom to top)
const RP_VOL_PANELS = 47;
const RP_VOL_SPAN = 1608 / 1536;

// the status line of a world that loaded: empty, or only the note that "~" marks an estimate (no cooldown job in the world, or no table for an ability)
const onlyEstimateNote = (text, why) => assert.match(text, /^(|EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE|THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE|NO COOLDOWN DATA IN THIS DEMO FOR \d+ ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE)$/, why);
// helpers for the side panels, the feed and the map marks of a replay world
const rpRows = (w, team) => findAll(w.f(team ? "RPTeam2" : "RPTeam1"), "Button").filter((b) => b.classes.has("RPRow"));
const rpRow = (w, slot) => {
  const meta = replayMeta().match_info.players.find((p) => p.player_slot === slot);
  return rpRows(w, meta.team)[(slot - 1) % 6];
};
const rpLabels = (panel, cls) => findAll(panel, "Label").filter((l) => l.classes.has(cls));
const rpPanels = (panel, cls) => findAll(panel, "Panel").filter((p) => p.classes.has(cls));
const rpSeek = (w, t, dur = 240) => { w.mouse.x = 800 * t / dur; w.f("RPTrack").events.onmousedown(); w.f("RPTrack").events.onmouseup(); w.advance(500); };

module.exports = { replayMeta, REPLAY_ID, replayWorld, RP_M, rpMarker, RP_VOL_PANELS, RP_VOL_SPAN, replayCdJob, replayDemo,
  rpPanels, rpRow, rpSeek, replayWorldPos, RP_DODGE, RP_TELEPORT, onlyEstimateNote, rpLabels, replayStJob,
  replaySt2Job, ST2_IDS, rpRows };

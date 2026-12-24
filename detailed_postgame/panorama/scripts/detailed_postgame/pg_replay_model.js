// Detailed Post Scoreboard Menu (pak11): the MATCH REPLAY's match model. pg_replay.xml includes it before pg_replay.js, in
// the same context. It turns the relay's texts into values, works out what they do not say (levels, cooldowns, charges,
// the feed, the mid-boss, the bridge buffs, the urn, the buildings, the cables' owners) and answers what the match looked
// like at any second. It touches no panel, no clock and no state of the page: the same parts give the same match.
//
// RPModel({ tables, zips, log }) -> { decode, build(parts), empty, lanes, BUILDINGS, BRIDGES, WORLD, JUMP }
//   tables: RP_TABLES. zips: the lane cables (pg_replay.js ZIPS). lanes: the same, a record each.
//   decode: { mp, ev, cd, st }: a job's text (pg_replay_feed.js) -> its value, null when it does not decode, or "none"
//   build({ mp, ev, cd, st, pending }) -> a match. mp is a must, the others may be missing. pending: the exact cooldowns are
//     still coming, so nothing is estimated yet. A match never changes: a new part, a new match. What the new part does not
//     touch is the same object as in the match before (players, feed), so the page can tell what to draw again.
//   empty: a match with nobody in it, for the map before the positions are in
// A match:
//   dur, iv, deaths, players, bySlot (Map slot -> player), teamOf(slot), feed, pending, hasStatuses
//   estimated: how many abilities and items were cast but have no exact cooldown
//   takes, urn: the bridge buffs taken (per bridge) and the urn's spans; midKills: the mid-boss kills' times
//   at t (match seconds): sampleAt(player, t), heroZ(slot, t), rowAt(player, t), statusAt(slot, t), lastDeath(slot, t, within),
//     scoreAt(t), netWorthAt(t), midbossAt(t), bridgeAt(bridge, t), urnAt(t), riftAt(t), buildingDown(building, t),
//     zipOwnersAt(t), troopersAt(t)
var RPModel = function (options) {
  "use strict";

  const { tables: TABLES, zips, log } = options;
  const WORLD = 21504; // the minimap square's side, world units
  const JUMP = 0.19; // |du| + |dv| (map sides) in one metadata second: more is a teleport, no sliding between the two
  const RIFT_AFTER_S = 5; // a rift's result stays this long after its zone's end
  // Buildings on the map, where the game puts them: the first create of each CNPC_TrooperBoss (Guardian),
  // CNPC_Boss_Tier2 (Walker), CNPC_BarrackBoss (Base Guardian, two per lane), CCitadel_Destroyable_Building (Shrine)
  // and CNPC_Boss_Tier3 (Patron) in match 151652821's demo (world = cell * 512 + vec - 32768; u = 0.5 + x / WORLD,
  // v = 0.5 - y / WORLD). deadlock-api's objective_positions sit about 0.05 map sides off, so they are not used.
  // [owner team, kind, team_objective_id, u, v, lane]. Ids by lane: 1 (yellow) 1 5 12, 4 (blue) 3 7 14, 6 (green) 4 8 15;
  // Shrines 10 11, Patron 9 (0 = its core, the match's end). Ids from BossKilledEvent.objective_mask_change.
  const BUILDINGS = [
    [0, "t1", 1, 0.119, 0.5863, 1], [0, "t1", 3, 0.5, 0.5833, 4], [0, "t1", 4, 0.8274, 0.5923, 6],
    [1, "t1", 1, 0.1726, 0.4077, 1], [1, "t1", 3, 0.5, 0.4167, 4], [1, "t1", 4, 0.878, 0.4137, 6],
    [0, "t2", 5, 0.2083, 0.7202, 1], [0, "t2", 7, 0.4401, 0.6615, 4], [0, "t2", 8, 0.7617, 0.7353, 6],
    [1, "t2", 5, 0.2481, 0.2664, 1], [1, "t2", 7, 0.5599, 0.3385, 4], [1, "t2", 8, 0.7997, 0.2779, 6],
    [0, "base", 12, 0.3586, 0.7974, 1], [0, "base", 12, 0.3586, 0.8142, 1], [0, "base", 14, 0.4501, 0.7536, 4],
    [0, "base", 14, 0.4308, 0.7538, 4], [0, "base", 15, 0.5223, 0.7974, 6], [0, "base", 15, 0.5223, 0.8142, 6],
    [1, "base", 12, 0.4777, 0.2026, 1], [1, "base", 12, 0.4777, 0.1843, 1], [1, "base", 14, 0.5696, 0.2464, 4],
    [1, "base", 14, 0.5495, 0.2464, 4], [1, "base", 15, 0.6414, 0.2026, 6], [1, "base", 15, 0.6414, 0.1843, 6],
    [0, "shrine", 10, 0.5139, 0.8504, 0], [0, "shrine", 11, 0.367, 0.8504, 0],
    [1, "shrine", 10, 0.4881, 0.1496, 0], [1, "shrine", 11, 0.631, 0.1496, 0],
    [0, "titan", 9, 0.4405, 0.8736, 0], [1, "titan", 9, 0.5595, 0.1257, 0]
  ];
  // BossKilledEvent.entity_killed_class -> kind (match 151652821); 8 is the mid-boss
  const BOSS_CLASS = { 5: "t1", 29: "t2", 30: "base", 28: "shrine", 31: "titan" };
  // The two bridge buff spawners (CCitadel_PickupItemSpawner).
  const BRIDGES = [[0.317, 0.4937], [0.683, 0.506]];
  // misc.vdata neutral_camp_midboss: spawns at 0:00, back 420 s after a kill, 60 s less each time, never under 300
  // (match 151652821: killed 21:42, back 28:42; killed 29:41, back 35:41). citadel_item_powerup_spawner: first at
  // 5:00, then every 300 s from the clock (not from the pickup).
  const MIDBOSS_RESPAWN = (k) => Math.max(300, 420 - 60 * k); // k = kills before this one
  const BRIDGE_FIRST = 300, BRIDGE_EVERY = 300;
  const BRIDGE_TAKE = 260 / WORLD; // a hero this close to a waiting buff takes it (metadata has no pickup times)
  const BRIDGE_DEMO = 400 / WORLD; // a demo powerup this close to a bridge spawner is its buff (they sit 1-10 units apart)
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const B64V = new Int8Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) B64V[B64.charCodeAt(i)] = i;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // per cable: its points (u, v, world z) and its stretches' zones
  const lanes = zips.map((z) => ({ lane: z.lane, pts: z.pts, n: z.pts.length / 3, zone: z.zone, zones: z.zones }));

  // ---------- the relay's texts ----------
  // RP1|duration|interval|players|deaths|objectives|positions (see dps/v1 replayText)
  function decode(text) {
    const parts = String(text).split("|");
    const v2 = parts.length === 9 && (parts[0] === "RP2" || parts[0] === "RP3");
    if (!v2 && (parts.length !== 7 || parts[0] !== "RP1")) return null;
    const dur = Number(parts[1]), iv = Number(parts[2]) || 1;
    const players = parts[3].split(",").filter(Boolean).map((s) => {
      const f = s.split(".").map(Number);
      return { slot: f[0], hero: f[1], team: f[2] === 1 ? 1 : 0, account: f[3], n: f[4] | 0 };
    });
    if (!players.length || !(dur > 0)) return null;
    const pos = parts[6];
    let off = 0;
    for (const p of players) {
      if (off + p.n * 5 > pos.length) return null;
      p.x = new Float32Array(p.n);
      p.y = new Float32Array(p.n);
      p.hp = new Uint8Array(p.n);
      for (let s = 0; s < p.n; s++, off += 5) {
        const a = B64V[pos.charCodeAt(off)], b = B64V[pos.charCodeAt(off + 1)], c = B64V[pos.charCodeAt(off + 2)],
          d = B64V[pos.charCodeAt(off + 3)], h = B64V[pos.charCodeAt(off + 4)];
        if ((a | b | c | d | h) < 0) return null;
        p.x[s] = (a * 64 + b) / 4095;
        p.y[s] = (c * 64 + d) / 4095;
        p.hp[s] = h;
      }
      p.deaths = [];
      p.kills = [];
      p.runs = []; // [dead from s, alive again at s]
      let from = -1;
      for (let s = 0; s < p.n; s++) {
        if (!p.hp[s] && from < 0) from = s;
        if (p.hp[s] && from >= 0) { p.runs.push([from * iv, s * iv]); from = -1; }
      }
      if (from >= 0) p.runs.push([from * iv, Infinity]);
    }
    if (off !== pos.length) return null;
    const bySlot = new Map(players.map((p) => [p.slot, p]));
    const deaths = parts[4].split(",").filter(Boolean).map((s) => {
      const f = s.split(".").map(Number);
      return { victim: f[0], t: f[1], killer: f[2], u: 0.5 + f[3] / WORLD, v: 0.5 - f[4] / WORLD };
    }).filter((d) => bySlot.has(d.victim)).sort((a, b) => a.t - b.t);
    for (const d of deaths) {
      bySlot.get(d.victim).deaths.push(d.t);
      if (bySlot.has(d.killer) && d.killer !== d.victim) bySlot.get(d.killer).kills.push(d.t);
      d.team = bySlot.get(d.victim).team;
    }
    const objs = parts[5].split(",").filter(Boolean).map((s) => {
      const f = s.split(".").map(Number);
      return { id: f[0], team: f[1], t: f[2] };
    });
    players.sort((a, b) => a.team - b.team || a.slot - b.slot);
    // RP2: every items[] row (abilities and shop items) and the mid-boss kills
    for (const p of players) p.buys = [];
    const midboss = [];
    if (v2) {
      for (const s of parts[7].split(",")) {
        if (!s) continue;
        const f = s.split(".");
        const p = bySlot.get(Number(f[0]));
        if (p) p.buys.push({ t: Number(f[1]), id: f[2], up: f[3], sold: Number(f[4]) || 0, info: Number(f[5]) || 0 });
      }
      for (const s of parts[8].split(",")) {
        if (!s) continue;
        const f = s.split(".").map(Number);
        midboss.push({ t: f[0], killed: f[1], claimed: f[2] });
      }
      midboss.sort((a, b) => a.t - b.t);
    }
    return { dur, iv, players, deaths, objs, bySlot, midboss, v2 };
  }
  // EV1|calib|kills|bags|rejuv|bosses|urn|dict|casts|ults (dps/v1 op ev); times are match deciseconds. EV2 adds |Z:
  // the heroes' heights, slot.s0.samples (2 base-36 digits a match second from s0: z = (value - 400) x 16). EV3 adds
  // |RF|RP|NW: the rifts (n.emerge.warn.open.start.giveup.end.x.y.z.reward.trailTeam.trailGold.win.winT.disabled, -1
  // for a time that never came), their capture state a second (n.s0.samples, 7 characters a second: each team's percent
  // in 2 base-36 digits, each team's capturers in 1, flags 1 Amber blocked / 2 Sapphire / 3 both) and each team's net
  // worth per 5 s (team.i0.samples, 4 base-36 digits a sample from bucket i0).
  function decodeEv(text) {
    const parts = String(text).split("|");
    const v5 = parts.length === 16 && parts[0] === "EV5";
    const v4 = v5 || (parts.length === 15 && parts[0] === "EV4");
    const v3 = v4 || (parts.length === 14 && parts[0] === "EV3");
    const v2 = v3 || (parts.length === 11 && parts[0] === "EV2");
    if (!v2 && (parts.length !== 10 || parts[0] !== "EV1")) return null;
    const rows = (s) => s.split(",").filter(Boolean).map((r) => r.split("."));
    const n = Number;
    const slotOf = (c) => parseInt(c, 36);
    try {
      const kills = rows(parts[2]).map((f) => ({ t: n(f[0]) / 10, victim: n(f[1]), killer: n(f[2]),
        assists: (f[3] || "").split("").map(slotOf).filter((s) => s >= 1 && s <= 12), gold: n(f[4]) || 0, ability: f[5] || "0",
        fb: f[6] === "1" }));
      const bags = rows(parts[3]).map((f) => ({ t: n(f[0]) / 10, picker: n(f[1]), owner: n(f[2]), gold: n(f[3]) || 0 }));
      const rejuv = rows(parts[4]).map((f) => ({ t: n(f[0]) / 10, slot: n(f[1]), type: n(f[2]), team: n(f[3]), killTeam: n(f[4]) }));
      const bosses = rows(parts[5]).map((f) => ({ t: n(f[0]) / 10, cls: n(f[1]), team: n(f[2]), mask: f[3] === "" ? -1 : n(f[3]),
        killer: n(f[4]), gold: n(f[5]) || 0 }));
      const urn = rows(parts[6]).map((f) => ({ t: n(f[0]) / 10, kind: f[1], x: n(f[2]), y: n(f[3]),
        u: 0.5 + n(f[2]) / WORLD, v: 0.5 - n(f[3]) / WORLD }));
      const dict = parts[7].split(",").filter(Boolean);
      const casts = rows(parts[8]).map((f) => ({ t: n(f[0]) / 10, slot: n(f[1]), id: dict[n(f[2])] || "0" }));
      const ults = rows(parts[9]).map((f) => ({ slot: n(f[0]), s: n(f[1]) / 10, e: n(f[2]) / 10 })).filter((u) => u.e > u.s);
      for (const list of [kills, bags, rejuv, bosses, urn, casts]) list.sort((a, b) => a.t - b.t);
      const heights = new Map();
      if (v2) {
        for (const f of rows(parts[10])) {
          const s = f[2] || "", z = new Float32Array(s.length >> 1);
          for (let i = 0; i < z.length; i++) z[i] = (parseInt(s.substr(2 * i, 2), 36) - 400) * 16;
          if (z.length) heights.set(n(f[0]), { s0: n(f[1]), z });
        }
      }
      const rifts = [];
      let nw = null;
      if (v3) {
        const tm = (x) => (n(x) < 0 ? -1 : n(x) / 10);
        for (const f of rows(parts[11])) {
          rifts.push({ n: n(f[0]), emerge: tm(f[1]), warn: tm(f[2]), open: tm(f[3]), start: tm(f[4]), end: tm(f[6]),
            z: n(f[9]), u: 0.5 + n(f[7]) / WORLD, v: 0.5 - n(f[8]) / WORLD, reward: n(f[10]) || 0, win: n(f[13]),
            winT: tm(f[14]), s0: -1, prog: "" });
        }
        for (const f of rows(parts[12])) {
          const r = rifts.find((q) => q.n === n(f[0]));
          if (r && f[2] && f[2].length % 7 === 0) { r.s0 = n(f[1]); r.prog = f[2]; }
        }
        const teams = [null, null];
        for (const f of rows(parts[13])) if ((f[0] === "0" || f[0] === "1") && f[2] && f[2].length % 4 === 0) teams[n(f[0])] = { i0: n(f[1]), s: f[2] };
        if (teams[0] && teams[1]) nw = teams;
      }
      // EV4 |ZN: the zipline nodes, lane.node.x.y.z then (match deciseconds, owner 0 / 1 / 2 nobody) pairs
      const zn = [];
      if (v4) {
        for (const f of rows(parts[14])) {
          if (f.length < 7) continue;
          const tl = [];
          for (let k = 5; k + 1 < f.length; k += 2) tl.push([n(f[k]) / 10, clamp(n(f[k + 1]), 0, 2)]);
          zn.push({ lane: n(f[0]), node: n(f[1]), x: n(f[2]), y: n(f[3]), z: n(f[4]), tl });
        }
      }
      return { calib: parts[1], kills, bags, rejuv, bosses, urn, dict, casts, ults, heights, rifts, nw, zn,
        paths: v5 ? decodePaths(parts[15]) : null };
    } catch (e) {
      log(`EV1 decode: ${e}`);
      return null;
    }
  }
  // EV5 |PT: per slot "slot.keys", varints of 5 bits (32 = more follows) in the B64 alphabet: the first key t, zz(x),
  // zz(y), zz(z), each next dt * 2 + cut, zz(dx), zz(dy), zz(dz); t in 1/8 s, x y in 4 world units, z in 8; cut: no
  // line from the key before. -> Map slot -> { t (s), u, v (map), z (world), cut }
  function decodePaths(section) {
    const out = new Map();
    for (const rec of section.split(",")) {
      const dot = rec.indexOf(".");
      if (dot < 1) continue;
      const nums = [];
      let val = 0, mul = 1;
      for (let i = dot + 1; i < rec.length; i++) {
        const d = B64V[rec.charCodeAt(i)];
        if (!(d >= 0)) { nums.length = 0; break; }
        val += (d & 31) * mul;
        if (d & 32) mul *= 32; else { nums.push(val); val = 0; mul = 1; }
      }
      const n = nums.length >> 2;
      if (!n || nums.length % 4) continue;
      const tr = { t: new Float64Array(n), u: new Float32Array(n), v: new Float32Array(n), z: new Float32Array(n), cut: new Uint8Array(n) };
      const zz = (x) => (x % 2 ? -(x + 1) / 2 : x / 2);
      let t = 0, x = 0, y = 0, z = 0;
      for (let k = 0; k < n; k++) {
        const a = nums[4 * k];
        if (k) { t += Math.floor(a / 2); tr.cut[k] = a % 2; } else { t = a; tr.cut[k] = 1; }
        x += zz(nums[4 * k + 1]); y += zz(nums[4 * k + 2]); z += zz(nums[4 * k + 3]);
        tr.t[k] = t / 8;
        tr.u[k] = 0.5 + x * 4 / WORLD;
        tr.v[k] = 0.5 - y * 4 / WORLD;
        tr.z[k] = z * 8;
      }
      out.set(Number(rec.slice(0, dot)), tr);
    }
    return out;
  }
  // the exact cooldowns, CD2|records|troopers or CD1|records; another text is from a page before them (the estimate stays)
  function decodeCooldowns(text) {
    const parts = text.split("|");
    if (!(parts[0] === "CD1" && parts.length === 2) && !(parts[0] === "CD2" && parts.length === 3)) return "none";
    const cd = decodeCd(`CD1|${parts[1]}`);
    return cd && { cd, troopers: parts.length === 3 ? decodeTroopers(parts[2]) : null };
  }
  // CD1|slot.kind.id.d0.l0.d1.l1...: per record the windows in match deciseconds, base 36, d the gap from the window
  // before's end (the first: from 0), l the length; kind 0..2 ability slots, 3 the ultimate, 4..7 those slots'
  // recharges, 9 an active item (keyed with its id), 13 an item's recharges. -> Map key -> [{ s, e }] in seconds.
  // Kind 20..23 (ability slot kind - 20, hpv2-store page of 2026-12-21): the charges left, slot.kind.id.d0.n0.d1.n1...
  // (d the time from the change before, n the charges from then on) -> [{ t, n }].
  // Kind 30..33 (ability slot kind - 30, relay op sk), the same shape: the stacks the game counts for the ability
  // (m_vecBonusCounterValues: Sticky Bomb, Assassinate...). Kind 40 (relay op sh): his shield, in thousandths of his most health.
  function decodeCd(text) {
    const parts = String(text).split("|");
    if (parts.length !== 2 || parts[0] !== "CD1") return null;
    const map = new Map();
    try {
      for (const rec of parts[1].split(",").filter(Boolean)) {
        const f = rec.split(".");
        const slot = Number(f[0]), kind = Number(f[1]), id = f[2];
        if (!(slot >= 1 && slot <= 12) || !(kind >= 0)) continue;
        if ((kind >= 20 && kind <= 23) || (kind >= 30 && kind <= 33) || kind === 40) {
          const steps = [];
          let at = 0;
          for (let k = 3; k + 1 < f.length; k += 2) {
            at += parseInt(f[k], 36);
            const n = parseInt(f[k + 1], 36);
            if (n >= 0) steps.push({ t: at / 10, n });
          }
          map.set(`${slot}.${kind}`, steps);
          continue;
        }
        const wins = [];
        let end = 0;
        for (let k = 3; k + 1 < f.length; k += 2) {
          const s = end + parseInt(f[k], 36), e = s + parseInt(f[k + 1], 36);
          if (!(e > s)) continue;
          wins.push({ s: s / 10, e: e / 10 });
          end = e;
        }
        map.set(kind === 9 || kind === 13 ? `${slot}.${kind}.${id}` : `${slot}.${kind}`, wins);
      }
    } catch (e) {
      log(`CD decode: ${e}`);
      return null;
    }
    return map;
  }
  // the game's minimap dots -> { times, tracks: [{ k0, n, team, xs, ys }] }: a track's samples from times[k0] on
  function decodeTroopers(text) {
    try {
      const items = String(text).split(",");
      const head = items[0].split(".");
      if (head.length !== 2) return null;
      const times = [parseInt(head[0], 36) / 10];
      let at = parseInt(head[0], 36);
      for (let i = 0; i < head[1].length;) {
        let d;
        if (head[1][i] === "_") { const j = head[1].indexOf("_", i + 1); d = parseInt(head[1].slice(i + 1, j), 36); i = j + 1; }
        else { d = parseInt(head[1][i], 36); i++; }
        at += d;
        times.push(at / 10);
      }
      const tracks = [];
      for (let q = 1; q < items.length; q++) {
        const f = items[q].split(".");
        if (f.length !== 5) continue;
        const k0 = parseInt(f[0], 36), team = Number(f[1]), m = f[4];
        const xs = [parseInt(f[2], 36)], ys = [parseInt(f[3], 36)];
        for (let i = 0; i < m.length;) {
          let x = xs[xs.length - 1], y = ys[ys.length - 1];
          if (m[i] === "_") { x += B64V[m.charCodeAt(i + 1)] - 32; y += B64V[m.charCodeAt(i + 2)] - 32; i += 3; }
          else { const v = B64V[m.charCodeAt(i)]; x += Math.floor(v / 7) - 3; y += (v % 7) - 3; i++; }
          xs.push(x);
          ys.push(y);
        }
        if (k0 >= 0 && k0 + xs.length <= times.length) tracks.push({ k0, n: xs.length, team, xs, ys });
      }
      return { times, tracks };
    } catch (e) {
      log(`troopers decode: ${e}`);
      return null;
    }
  }
  // SP1|ids|records and SP2|ids|records (dps/v1 op st, version 1 and 2): ids = ability ids in base 36; records
  // "slot.state.start.dur.ab.caster", times in match deciseconds (base 36), ab an index into ids and caster a slot (both
  // empty when no ability was found). SP1: state 0 stun, 1 silence, 2 sleep, 3 cube, 4 ability movement, start the start.
  // SP2: the state in base 36 (5 curse, 6 root, 7 hex, 8 chained, 9 eternal night, a dragged, b pulled down, c fear, d blind,
  // e crow, f disarm, g bleed; d to g are ESTIMATED: their start is exact, their end the ability's base duration) and the
  // start a gap from the same slot's previous record's start (the first from 0).
  // -> { count, abil: [id], bySlot: Map slot -> [{ s, from, to, ab, by, tier, est }] } with times in seconds, ab the ability id
  // ("" for none), by the caster's slot (0 for none), tier 0 cube, 1 ultimate, 2 game-changing, 3 other; sorted by from.
  function decodeSt(text) {
    const parts = String(text).split("|");
    const v2 = parts[0] === "SP2";
    if (parts.length !== 3 || (parts[0] !== "SP1" && !v2)) return null;
    try {
      const abil = parts[1].split(",").filter(Boolean).map((x) => String(parseInt(x, 36)));
      const bySlot = new Map(), prev = new Map();
      let count = 0;
      for (const rec of parts[2].split(",")) {
        if (!rec) continue;
        const f = rec.split(".");
        const slot = parseInt(f[0], 36), s = v2 ? parseInt(f[1], 36) : Number(f[1]), dur = parseInt(f[3], 36) / 10;
        let from = parseInt(f[2], 36) / 10;
        if (v2) { from += prev.get(slot) || 0; prev.set(slot, from); }
        if (!(slot >= 1 && slot <= 12) || !(s >= 0 && s < (v2 ? ST_N : ST_N_SP1)) || !(from >= 0) || !(dur > 0)) continue;
        const ab = f[4] !== "" && f[4] !== undefined ? abil[parseInt(f[4], 36)] || "" : "";
        const by = f[5] ? parseInt(f[5], 36) || 0 : 0;
        if (!bySlot.has(slot)) bySlot.set(slot, []);
        bySlot.get(slot).push({ s, from, to: from + dur, ab, by, tier: stTier(s, ab), est: s >= ST_EST });
        count++;
      }
      for (const list of bySlot.values()) list.sort((a, b) => a.from - b.from || a.to - b.to);
      return { count, abil, bySlot };
    } catch (e) {
      return null;
    }
  }
  const ST_N_SP1 = 5, ST_N = 17, ST_EST = 13;
  const ST_NONE = [];
  // by state: 0 most disabling (stun, sleep, hex, fear, pulled down, dragged, curse, root, chained, silence, eternal night,
  // ability movement, then the estimated blind, disarm, crow, bleed)
  const ST_SEV = [0, 9, 1, 0, 11, 6, 7, 2, 8, 10, 5, 4, 3, 12, 14, 13, 15];
  // TIER: the cube 0, an ultimate 1, a game-changing ability 2 (RP_TABLES.tiers, the span's ability), the rest 3
  const stTier = (s, ab) => (s === 3 ? 0 : (TABLES.tiers && TABLES.tiers[ab]) || 3);
  // the main status first: the tier, then how much the state disables (ST_SEV), then the later start. So an ultimate's slow
  // beats a plain stun, and a cube beats everything.
  const stOrder = (a, b) => a.tier - b.tier || ST_SEV[a.s] - ST_SEV[b.s] || b.from - a.from;

  // ---------- lists in time ----------
  const countTo = (list, t) => { let n = 0; for (const x of list) if (x <= t) n++; return n; };
  const lastAtOrBefore = (list, t) => { let r = -1; for (const x of list) { if (x <= t) r = x; else break; } return r; };
  // the place of the last entry of a sorted list at or before t (key(entry) = its time), by halves: a real match has thousands;
  // -1 for none
  function atOrBefore(list, t, key) {
    let lo = 0, hi = list.length - 1, k = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (key(list[mid]) <= t) { k = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return k;
  }
  // the step series [{ t, n }] (CD1 kind 20..23) at t, or -1 before its first step
  function stepAt(steps, t) {
    let n = -1;
    for (const s of steps) { if (s.t > t) break; n = s.n; }
    return n;
  }
  // a window list [{ s, e }] (sorted) -> the one holding t, as a cooldown, or null
  function inWindows(wins, t, exact) {
    if (!wins) return null;
    for (const w of wins) {
      if (w.s > t) break;
      if (t < w.e) return { rem: w.e - t, frac: (w.e - t) / (w.e - w.s), exact };
    }
    return null;
  }
  const popcount = (n) => { let c = 0; for (let x = n >>> 0; x; x >>>= 1) c += x & 1; return c; };

  // ---------- where a hero is ----------
  // the demo's path of a slot at t: [u, v, z] on a curve through the keys around t, the key before a cut held until
  // the cut (a teleport), null outside the path or in a gap (dead)
  const PATH_HOLD = 0.25; // s: a cut this close after its key is a teleport, a longer one a gap
  const PATH_TAN_MAX = 3; // a key's speed: at most this x the slower of its two chords
  // the path's velocity at key k, world units a second [x, y, z]
  function pathTangent(tr, k) {
    const n = tr.t.length;
    const prev = k > 0 && !tr.cut[k] ? k - 1 : -1, next = k + 1 < n && !tr.cut[k + 1] ? k + 1 : -1;
    const chord = (a, b) => {
      const h = tr.t[b] - tr.t[a];
      return [(tr.u[b] - tr.u[a]) * WORLD / h, -(tr.v[b] - tr.v[a]) * WORLD / h, (tr.z[b] - tr.z[a]) / h];
    };
    if (prev < 0 && next < 0) return [0, 0, 0];
    if (prev < 0) return chord(k, next);
    if (next < 0) return chord(prev, k);
    const a = chord(prev, k), b = chord(k, next);
    if (a[0] * b[0] + a[1] * b[1] <= 0) return [0, 0, 0];
    const m = chord(prev, next);
    const cap = PATH_TAN_MAX * Math.min(Math.hypot(a[0], a[1], a[2]), Math.hypot(b[0], b[1], b[2]));
    const len = Math.hypot(m[0], m[1], m[2]);
    return len > cap ? m.map((x) => x * cap / len) : m;
  }
  // the paths of a match: { sampleAt, heroZ }
  function motion(data, ev) {
    function pathAt(slot, t) {
      const tr = ev && ev.paths ? ev.paths.get(slot) : null;
      if (!tr) return null;
      const n = tr.t.length;
      if (t < tr.t[0] || t > tr.t[n - 1]) return null;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (tr.t[mid] <= t) lo = mid; else hi = mid; }
      if (tr.t[lo] > t) return null;
      const j = Math.min(lo + 1, n - 1);
      if (j === lo || t === tr.t[lo]) return [tr.u[lo], tr.v[lo], tr.z[lo]];
      if (tr.cut[j]) return tr.t[j] - tr.t[lo] > PATH_HOLD ? null : [tr.u[lo], tr.v[lo], tr.z[lo]];
      const h = tr.t[j] - tr.t[lo], s = (t - tr.t[lo]) / h, s2 = s * s, s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1, h10 = (s3 - 2 * s2 + s) * h, h01 = 3 * s2 - 2 * s3, h11 = (s3 - s2) * h;
      const m0 = pathTangent(tr, lo), m1 = pathTangent(tr, j);
      return [tr.u[lo] * h00 + tr.u[j] * h01 + (m0[0] * h10 + m1[0] * h11) / WORLD,
        tr.v[lo] * h00 + tr.v[j] * h01 - (m0[1] * h10 + m1[1] * h11) / WORLD,
        tr.z[lo] * h00 + tr.z[j] * h01 + m0[2] * h10 + m1[2] * h11];
    }
    // a hero's world height at match time t (the demo's path, else its heights once a second eased between), or null
    // without the demo's
    function heroZ(slot, t) {
      const at = pathAt(slot, t);
      if (at) return at[2];
      const hz = ev && ev.heights ? ev.heights.get(slot) : null;
      if (!hz) return null;
      const i = clamp(t - hz.s0, 0, hz.z.length - 1), k = Math.floor(i), f = i - k;
      return k + 1 < hz.z.length ? hz.z[k] + (hz.z[k + 1] - hz.z[k]) * f : hz.z[k];
    }
    // a player at match second t: { u, v, hp (0..1) } or null while dead / before the path starts. The demo's path (8
    // keys a second where needed) when it has him, else the metadata's samples, a second apart.
    function sampleAt(p, t) {
      const s = t / data.iv;
      if (s < 0 || p.n < 1) return null;
      let i = Math.floor(s);
      if (i >= p.n - 1) i = p.n - 1;
      const tr = ev && ev.paths ? ev.paths.get(p.slot) : null;
      if (tr && t >= tr.t[0] && t <= tr.t[tr.t.length - 1]) {
        // inside the demo's path a gap is death (its rows are the alive ones)
        const at = pathAt(p.slot, t);
        return at ? { u: at[0], v: at[1], hp: (p.hp[i] || p.hp[Math.min(p.n - 1, i + 1)] || 63) / 63 } : null;
      }
      if (!p.hp[i]) return null;
      let j = Math.min(i + 1, p.n - 1);
      let f = Math.min(s - i, 1);
      if (!p.hp[j] || Math.abs(p.x[j] - p.x[i]) + Math.abs(p.y[j] - p.y[i]) > JUMP) { j = i; f = 0; }
      return { u: p.x[i] + (p.x[j] - p.x[i]) * f, v: p.y[i] + (p.y[j] - p.y[i]) * f, hp: p.hp[i] / 63 };
    }
    return { sampleAt, heroZ };
  }
  function respawnIn(p, t) {
    for (const [a, b] of p.runs) if (t >= a && t < b) return b - t;
    return 0;
  }

  // ---------- abilities and items ----------
  // the players of a match, each with what he learned, bought and cast: { players, bySlot, estimated }
  function derive(data, ev, exact) {
    const place = [0, 0];
    const players = data.players.map((base) => {
      const ids = TABLES.heroes[String(base.hero)] || [];
      const abil = [0, 1, 2, 3].map((i) => {
        const id = ids[i] || "";
        const rec = TABLES.abilities[id] || null;
        // an ability's items[] rows: upgrade_info >> 16 is the mask (1 << level) - 1 (level 1 = unlocked, 4 = all three
        // upgrades); a row can be missing, so the level is the mask's, not a count of rows
        const steps = base.buys.filter((b) => b.id === id).map((b) => [b.t, popcount(b.info >>> 16)]).sort((a, b) => a[0] - b[0]);
        // T: [cast delay, channel, cooldown from the channel's end, lockout between charges, channel x duration bonus]
        const T = rec && Array.isArray(rec[3]) ? rec[3] : [0, 0, 0, 0, 0];
        // charges: a number, or [l1..l4] when an upgrade adds charges (gen-replay-tables.py)
        return { id, img: rec ? rec[0] : "", cds: rec ? rec[1] : [0, 0, 0, 0], charges: rec ? rec[2] : 1, T, steps, casts: [], cd: null, rc: null,
          chg: null };
      });
      const items = base.buys.filter((b) => TABLES.items[b.id]).map((b) => {
        const r = TABLES.items[b.id];
        // M: [cooldown reduction %, item cooldown reduction %, ultimate cooldown reduction %, ability duration %, bonus charges]
        return { id: b.id, t: b.t, sold: b.sold, img: r[0], cat: r[1], tier: r[2], cd: r[3], M: Array.isArray(r[4]) ? r[4] : null, casts: [], cdw: null };
      }).sort((a, b) => a.cat - b.cat || a.t - b.t);
      return Object.assign({}, base, { color: base.team * 6 + Math.min(5, place[base.team]++), abil, items, ults: [] });
    });
    const bySlot = new Map(players.map((p) => [p.slot, p]));
    if (ev) {
      for (const c of ev.casts) {
        const p = bySlot.get(c.slot);
        if (!p) continue;
        const a = p.abil.find((x) => x.id === c.id);
        if (a) a.casts.push(c.t);
        else for (const it of p.items) if (it.id === c.id) it.casts.push(c.t);
      }
      for (const u of ev.ults) { const p = bySlot.get(u.slot); if (p) p.ults.push([u.s, u.e]); }
      for (const p of players) p.ults = cdWindows(p.ults, Math.max(...p.abil[3].cds));
    }
    // the exact windows (relay op ev version 5, CD): per ability slot, its recharges, per active item
    if (exact) {
      for (const p of players) {
        p.abil.forEach((a, i) => {
          a.cd = exact.get(`${p.slot}.${i}`) || null;
          a.rc = exact.get(`${p.slot}.${i + 4}`) || null;
          a.chg = exact.get(`${p.slot}.${i + 20}`) || null;
          a.stk = exact.get(`${p.slot}.${i + 30}`) || null;
        });
        p.shield = exact.get(`${p.slot}.40`) || null;
        for (const it of p.items) it.cdw = exact.get(`${p.slot}.9.${it.id}`) || null;
      }
    }
    // cast, but no exact cooldown (the demo has no table for it, or no cooldown job answered): it shows the estimate, and
    // the status line counts them
    let estimated = 0;
    for (const p of players) {
      p.abil.forEach((a, i) => { if (a.casts.length && !(a.cd || a.rc || a.chg) && !(i === 3 && p.ults.length) && a.cds.some((c) => c > 0)) estimated++; });
      for (const it of p.items) if (it.casts.length && !it.cdw && it.cd > 0) estimated++;
    }
    return { players, bySlot, estimated };
  }
  // The controller's ultimate rows (EV, no ticks) -> cooldown windows, used only without CD1 kind 3: a row starting at
  // or after the previous end is a new cast, the rows between rescale it; a merge never outgrows the longest cooldown + 5 s.
  function cdWindows(rows, longest) {
    const out = [];
    const cap = longest > 0 ? longest + 5 : Infinity;
    let prevE = null;
    for (const [s, e] of rows) {
      if (!(e > s)) continue;
      const last = out[out.length - 1];
      if (prevE === null || s >= prevE - 0.01) out.push({ s, e });
      else if (e - last.s <= cap) last.e = e;
      else out.push({ s: Math.max(s, last.e), e });
      prevE = e;
    }
    return out.filter((w) => w.e > w.s);
  }
  // an ability's level (0 = not learned, 1..4) at t
  function levelAt(a, t) {
    let lv = 0;
    for (const [at, l] of a.steps) { if (at > t) break; if (l > lv) lv = l; }
    return Math.min(lv, 4);
  }
  // the items a player owns at t (bought at or before, not sold yet)
  function ownedAt(pl, t) {
    return pl.items.filter((it) => it.t <= t && !(it.sold > 0 && it.sold <= t));
  }
  // the vdata's modifiers of the items owned at t: [cooldown x, item cooldown x, ultimate cooldown x, duration x, + charges]
  function modsAt(pl, t) {
    let cdr = 1, icdr = 1, ucdr = 1, dur = 0, ch = 0;
    for (const it of ownedAt(pl, t)) {
      const M = it.M;
      if (!M) continue;
      cdr *= 1 - (M[0] || 0) / 100;
      icdr *= 1 - (M[1] || 0) / 100;
      ucdr *= 1 - (M[2] || 0) / 100;
      dur += M[3] || 0;
      ch += M[4] || 0;
    }
    return [cdr, icdr, ucdr, 1 + dur / 100, ch];
  }
  // the charges an ability holds at its level at t: the vdata's (an upgrade can add one) + the bonus charge items; 1 = none
  function chargesMax(pl, a, t) {
    const lv = clamp(levelAt(a, t), 1, 4);
    const c = Array.isArray(a.charges) ? a.charges[lv - 1] || 1 : a.charges || 1;
    return c > 1 ? c + modsAt(pl, t)[4] : 1;
  }
  // a charge ability at t from its casts: { avail, cool, lock }: the charges left, the recharge under way as a cooldown
  // (null when full), the lockout between charges (T[3]) as a cooldown or null. len: the reduced cooldown (estimate),
  // or from the exact recharge windows when given.
  function chargesAt(pl, a, t, max, len0) {
    let avail = max, end = null, lock = null, len = len0 || 0;
    const step = (to) => {
      while (end !== null && end <= to) {
        avail++;
        end = avail < max ? end + len : null;
      }
    };
    for (const tc of a.casts) {
      if (tc > t) break;
      if (!len0) {
        const lv = clamp(levelAt(a, tc) - 1, 0, 3), m = modsAt(pl, tc);
        len = (a.cds[lv] || 0) * m[0];
      }
      if (!(len > 0)) continue;
      step(tc);
      if (avail > 0) avail--;
      if (end === null) end = tc + len;
      const bc = a.T[3] || 0;
      lock = bc > 0 ? { s: tc, e: tc + bc } : null;
    }
    step(t);
    const cool = avail === 0 && end !== null ? { rem: end - t, frac: (end - t) / len, exact: false } : null;
    const lk = lock && t < lock.e ? { rem: lock.e - t, frac: (lock.e - t) / (lock.e - lock.s), exact: false } : null;
    return { avail, cool, lock: lk };
  }
  // when an active item was last used at or before t: its last cast (the events), or the start of its last exact window
  function itemUsedAt(it, t) {
    let u = lastAtOrBefore(it.casts, t);
    if (it.cdw) for (const w of it.cdw) { if (w.s > t) break; if (w.s > u) u = w.s; }
    return u;
  }

  // ---------- the match's timelines ----------
  const OBJ_KIND = { 1: "t1", 3: "t1", 4: "t1", 5: "t2", 7: "t2", 8: "t2", 9: "titan", 0: "titan", 10: "shrine", 11: "shrine",
    12: "base", 14: "base", 15: "base" };
  const OBJ_LANE = { 1: 1, 5: 1, 12: 1, 3: 4, 7: 4, 14: 4, 4: 6, 8: 6, 15: 6 };
  const teamOf = (data, slot) => { const p = data.bySlot.get(slot); return p ? p.team : -1; };
  function buildFeed(data, ev) {
    const rows = [];
    if (ev && ev.kills.length) {
      for (const k of ev.kills) rows.push({ t: k.t, kind: "kill", killer: k.killer, victim: k.victim, assists: k.assists,
        gold: k.gold, ability: k.ability, fb: k.fb });
    } else {
      for (const d of data.deaths) rows.push({ t: d.t, kind: "kill", killer: d.killer !== d.victim ? d.killer : 0, victim: d.victim,
        assists: [], gold: 0, ability: "0", fb: false });
    }
    const evObjs = ev ? ev.bosses.filter((b) => BOSS_CLASS[b.cls]) : [];
    if (evObjs.length) {
      for (const b of evObjs) rows.push({ t: b.t, kind: "obj", obj: BOSS_CLASS[b.cls], team: b.team, lane: OBJ_LANE[b.mask] || 0,
        killer: b.killer, gold: b.gold });
    } else {
      for (const o of data.objs) if (o.t > 0 && o.id !== 0 && OBJ_KIND[o.id])
        rows.push({ t: o.t, kind: "obj", obj: OBJ_KIND[o.id], team: o.team, lane: OBJ_LANE[o.id] || 0, killer: 0, gold: 0 });
    }
    const evMid = ev ? ev.bosses.filter((b) => b.cls === 8) : [];
    if (evMid.length) for (const b of evMid) rows.push({ t: b.t, kind: "mid", killer: b.killer, team: teamOf(data, b.killer) });
    else for (const m of data.midboss) rows.push({ t: m.t, kind: "mid", killer: 0, team: m.killed });
    if (ev) {
      for (const j of ev.rejuv) if (j.type === 4) rows.push({ t: j.t, kind: "rejuv", slot: j.slot, stolen: j.team !== j.killTeam && j.killTeam <= 1 });
      for (const b of ev.bags) rows.push({ t: b.t, kind: "bag", picker: b.picker, owner: b.owner, gold: b.gold,
        stolen: teamOf(data, b.picker) !== teamOf(data, b.owner) });
    }
    // (urnTimeline adds the urn rows and sorts again)
    return rows.sort((a, b) => a.t - b.t);
  }
  function midbossTimeline(data, ev) {
    const evMid = ev ? ev.bosses.filter((b) => b.cls === 8).map((b) => b.t) : [];
    const kills = evMid.length ? evMid : data.midboss.map((m) => m.t);
    const back = kills.map((t, k) => t + MIDBOSS_RESPAWN(k));
    // rejuvenator crystals: the claims (RejuvStatus type 4) after each kill, until the next spawn
    const claims = kills.map((t, k) => (ev ? ev.rejuv.filter((j) => j.type === 4 && j.t >= t && j.t < back[k]).map((j) => j.t) : []));
    return { kills, back, claims };
  }
  // A buff waits on each bridge from 5:00, every 5:00 (citadel_item_powerup_spawner). With the demo: exactly while its
  // powerup is active ("b1" / "b0" rows within BRIDGE_DEMO of the spawner; who took it is not shown, the demo does not
  // say). Without the demo (the metadata has no pickup times) it is a guess: taken when a hero's path first passes
  // within BRIDGE_TAKE of the spawner after it spawned.
  function bridgeTimeline(data, uv, ev) {
    const takes = []; // [spawn, taken, slot]
    if (ev) {
      let on = -1;
      for (const e of ev.urn) {
        if ((e.kind !== "b1" && e.kind !== "b0") || Math.hypot(e.u - uv[0], e.v - uv[1]) > BRIDGE_DEMO) continue;
        if (e.kind === "b1" && on < 0) on = e.t;
        else if (e.kind === "b0" && on >= 0) { takes.push([on, e.t, 0]); on = -1; }
      }
      if (on >= 0) takes.push([on, Infinity, 0]);
      if (takes.length) return { uv, takes, demo: true };
    }
    for (let T = BRIDGE_FIRST; T < data.dur; T += BRIDGE_EVERY) {
      if (takes.length && takes[takes.length - 1][1] > T) continue; // still waiting from an earlier spawn
      let best = Infinity, who = 0;
      for (const p of data.players) {
        const iv = data.iv;
        for (let s = Math.floor(T / iv); s < p.n - 1 && s * iv < best; s++) {
          if (!p.hp[s] || !p.hp[s + 1]) continue;
          const ax = p.x[s], ay = p.y[s], bx = p.x[s + 1], by = p.y[s + 1];
          if (Math.abs(bx - ax) + Math.abs(by - ay) > JUMP) continue;
          const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
          const f = L > 0 ? clamp(((uv[0] - ax) * dx + (uv[1] - ay) * dy) / L, 0, 1) : 0;
          if (Math.hypot(ax + dx * f - uv[0], ay + dy * f - uv[1]) < BRIDGE_TAKE) {
            const when = Math.max(T, (s + f) * iv);
            if (when < best) { best = when; who = p.slot; }
            break;
          }
        }
      }
      takes.push([T, best, who]);
    }
    return { uv, takes };
  }
  // The urn (demo only): on the ground from a spawn ("s") or a drop ("d0" / "d1") until its entity is deleted ("p"); carried
  // from "c<slot>" (the carrier's own pawn flag, set on the delete's tick) to "e<slot>.<how>" (how 1 returned, 2 dropped,
  // 0 ended for a reason the demo does not give). Nothing is inferred: without "c" rows nobody is shown carrying it, and a
  // return names its carrier only from "e" (the older "r" row is ignored). -> [{ from, to, u, v, carrier }] (0 = ground)
  function urnTimeline(data, ev, feed) {
    const spans = [];
    if (!ev) return spans;
    let ground = null, carried = null;
    const endGround = (t) => { if (ground) { spans.push(Object.assign(ground, { to: t })); ground = null; } };
    const endCarry = (t) => { if (carried) { spans.push(Object.assign(carried, { to: t })); carried = null; } };
    const slotIn = (k) => { const s = Number(k.slice(1)); return s >= 1 && s <= 12 ? s : 0; };
    for (const e of ev.urn) {
      const k = e.kind || "";
      if (k === "s" || k === "d0" || k === "d1") {
        endGround(e.t);
        endCarry(e.t);
        ground = { from: e.t, u: e.u, v: e.v, carrier: 0 };
      } else if (k === "p") {
        endGround(e.t);
      } else if (/^c\d+$/.test(k)) {
        const who = slotIn(k);
        endGround(e.t);
        endCarry(e.t);
        if (who) {
          carried = { from: e.t, u: e.u, v: e.v, carrier: who };
          feed.push({ t: e.t, kind: "urnTake", slot: who });
        }
      } else if (/^e\d+$/.test(k)) {
        const who = slotIn(k);
        if (carried && carried.carrier === who) endCarry(e.t);
        if (who && e.x === 1) feed.push({ t: e.t, kind: "urnReturn", slot: who, team: teamOf(data, who), gold: 0 });
        else if (who && e.x === 2) feed.push({ t: e.t, kind: "urnDrop", slot: who });
      }
    }
    endGround(Infinity);
    endCarry(Infinity);
    feed.sort((a, b) => a.t - b.t);
    return spans;
  }
  // when each BUILDINGS entry went down (Infinity = standing). Base Guardians come in pairs under one objective id: with
  // the demo the first kill goes to the one nearer its killer; without it both fall at the metadata time.
  function buildingDowns(data, ev, sampleAt) {
    const down = BUILDINGS.map(() => Infinity);
    BUILDINGS.forEach(([team, kind, id], i) => {
      for (const o of data.objs) if (o.id === id && o.team === team && o.t > 0) down[i] = o.t;
    });
    const evBase = ev ? ev.bosses.filter((b) => b.cls === 30 && b.mask >= 0) : [];
    const groups = new Map();
    for (const b of evBase) {
      const k = `${b.team}.${b.mask}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(b);
    }
    for (const kills of groups.values()) {
      const pair = BUILDINGS.map((x, i) => i).filter((i) => BUILDINGS[i][1] === "base" && BUILDINGS[i][2] === kills[0].mask && BUILDINGS[i][0] === kills[0].team);
      if (pair.length !== 2) continue;
      const first = kills[0];
      const killer = data.bySlot.get(first.killer);
      const s = killer ? sampleAt(killer, first.t) : null;
      const [a, c] = pair;
      const nearA = !s || Math.hypot(BUILDINGS[a][3] - s.u, BUILDINGS[a][4] - s.v) <= Math.hypot(BUILDINGS[c][3] - s.u, BUILDINGS[c][4] - s.v);
      down[nearA ? a : c] = first.t;
      down[nearA ? c : a] = kills.length > 1 ? kills[1].t : Infinity;
    }
    return down;
  }
  // The demo's zipline nodes (EV4 ZN) matched to the cables: per cable, for each stretch the node nearest its middle
  // (world units, height included) and the node's owner timeline. null without them.
  function zipDemo(ev) {
    if (!ev || !ev.zn || !ev.zn.length || !lanes.length) return null;
    const map = { seg: [], times: [] };
    for (const l of lanes) {
      const nodes = ev.zn.filter((nd) => nd.lane === l.lane);
      const seg = new Array(l.n - 1).fill(null);
      if (nodes.length) {
        for (let i = 0; i + 1 < l.n; i++) {
          const x = ((l.pts[3 * i] + l.pts[3 * i + 3]) / 2 - 0.5) * WORLD, y = (0.5 - (l.pts[3 * i + 1] + l.pts[3 * i + 4]) / 2) * WORLD;
          const z = (l.pts[3 * i + 2] + l.pts[3 * i + 5]) / 2;
          let best = null, bd = Infinity;
          for (const nd of nodes) {
            const d = (nd.x - x) ** 2 + (nd.y - y) ** 2 + (nd.z - z) ** 2;
            if (d < bd) { bd = d; best = nd; }
          }
          seg[i] = best;
        }
      }
      map.seg.push(seg);
    }
    for (const nd of ev.zn) for (const [T] of nd.tl) map.times.push(T);
    map.times.sort((a, b) => a - b);
    return map;
  }

  // ---------- a match ----------
  // the last result of each step, kept while what it was made from is the same
  const kept = {};
  function keep(name, from, make) {
    const k = kept[name];
    if (k && k.from.every((x, i) => x === from[i])) return k.value;
    kept[name] = { from, value: make() };
    return kept[name].value;
  }
  function build({ mp, ev = null, cd = null, st = null, pending = false }) {
    const exact = cd ? cd.cd : null, troopers = cd ? cd.troopers : null;
    const { sampleAt, heroZ, feed, mid, bridges, urn, bdown, nodes } = keep("timeline", [mp, ev], () => {
      const m = motion(mp, ev), rows = buildFeed(mp, ev), spans = urnTimeline(mp, ev, rows);
      return { sampleAt: m.sampleAt, heroZ: m.heroZ, feed: rows, urn: spans, mid: midbossTimeline(mp, ev),
        bridges: BRIDGES.map((uv) => bridgeTimeline(mp, uv, ev)), bdown: buildingDowns(mp, ev, m.sampleAt), nodes: zipDemo(ev) };
    });
    const { players, bySlot, estimated } = keep("players", [mp, ev, exact], () => derive(mp, ev, exact));

    // the statuses of a hero active at t, the main one first (stOrder)
    function statusAt(slot, t) {
      const list = st && st.bySlot.get(slot);
      if (!list) return ST_NONE;
      let out = null;
      for (const x of list) {
        if (x.from > t) break;
        if (t < x.to) (out || (out = [])).push(x);
      }
      if (!out) return ST_NONE;
      if (out.length > 1) out.sort(stOrder);
      return out;
    }
    // a hero's shield at t as a share of his most health, on its own (never part of hp). The demo reads it only when it is hit, so a
    // reading holds until the next one, SHIELD_HOLD_S at the most: after that long it was gone more often than not (159366757).
    const SHIELD_HOLD_S = 6;
    function shieldAt(pl, t) {
      let last = null;
      for (const s of pl.shield || []) { if (s.t > t) break; last = s; }
      return last && t - last.t <= SHIELD_HOLD_S ? last.n / 1000 : 0;
    }
    // the stacks of an ability the game counts them for (0 before the first), -1 for any other
    const stacksAt = (a, t) => (a.stk ? Math.max(0, stepAt(a.stk, t)) : -1);
    // the charge counter at t: { n, exact } for an ability holding 2+ charges then (CD1 kind 20..23, else estimated), or null
    function chargeCountAt(pl, a, t) {
      const max = chargesMax(pl, a, t);
      if (a.chg) {
        const n = stepAt(a.chg, t);
        if (n < 0) return null;
        const seen = a.chg.some((s) => s.t <= t && s.n >= 2);
        return max > 1 || seen ? { n, exact: true } : null;
      }
      if (max <= 1) return null;
      if (a.cd || a.rc) return null; // exact windows but no counts (a page from before them): no guess
      if (pending) return null;
      const lv = clamp(levelAt(a, t) - 1, 0, 3);
      if (!(a.cds[lv] > 0)) return null;
      return { n: chargesAt(pl, a, t, max).avail, exact: false };
    }
    // The cooldown at t: { rem, frac, exact, active } or null; active: cast, channelling, the cooldown not started yet.
    // Exact when the demo has it (relay op ev version 5, CD): the abilities from their cooldown tables (with the charges
    // left and the recharges for charge abilities), the ultimate from the controller's rows read with their ticks (else
    // the EV rows merged per cast). Else estimated from the game
    // files (user 2026-12-20: "if the player has a cooldown or duration increase the ability cooldown should be applied,
    // but ... the cooldown does not start [at the cast], only when casting is done"): the base cooldown of the level it
    // had at the cast x the cooldown reductions of the items owned then (the ultimate's own too), starting after the cast
    // delay and, for an ability whose cooldown waits for its channel, after the channel (longer with ability duration
    // items when the channel scales with it); charges: one recharge at a time, each the reduced cooldown, the short
    // lockout between charges shown, the full sweep only once none are left.
    function cooldownAt(pl, a, i, t) {
      // exact (the demo's ability tables through the relay's CD job; the ultimate from the controller's rows with their
      // ticks): with the charges left known, the recharge only shows with none left, else the lockout between charges
      if (a.cd || a.rc || a.chg) {
        const lock = inWindows(a.cd, t, true);
        if (a.chg) {
          const n = stepAt(a.chg, t);
          return n === 0 ? inWindows(a.rc, t, true) || lock : lock;
        }
        const charges = chargesMax(pl, a, t);
        if (lock || charges <= 1) return lock;
        const left = chargesAt(pl, a, t, charges);
        return left.avail > 0 ? null : inWindows(a.rc, t, true) || left.cool;
      }
      if (i === 3 && pl.ults.length) return inWindows(pl.ults, t, true);
      if (pending) return null;
      const tc = lastAtOrBefore(a.casts, t);
      const charges = chargesMax(pl, a, t);
      if (tc < 0) return null;
      const lv = clamp(levelAt(a, tc) - 1, 0, 3);
      const base = a.cds[lv];
      if (!(base > 0)) return null;
      const m = modsAt(pl, tc);
      const len = base * m[0] * (i === 3 ? m[2] : 1);
      if (charges > 1) {
        const left = chargesAt(pl, a, t, charges, len);
        if (left.lock) return left.lock;
        return left.avail > 0 ? null : left.cool;
      }
      const T = a.T;
      // (a channel the vdata gives as 9999 lasts until released: its length is unknown, the cast delay only)
      const chan = T[2] && T[1] > 0 && T[1] < 300 ? T[1] * (T[4] ? m[3] : 1) : 0;
      const startAt = tc + (T[0] || 0) + chan;
      if (t < startAt) return { rem: startAt + len - t, frac: 1, exact: false, active: true };
      if (startAt + len <= t) return null;
      return { rem: startAt + len - t, frac: (startAt + len - t) / len, exact: false };
    }
    // an active item's cooldown at t: the demo's windows, else the last cast + its cooldown x the item cooldown reductions
    function itemCooldownAt(pl, it, t) {
      if (it.cdw) return inWindows(it.cdw, t, true);
      if (!(it.cd > 0) || pending) return null;
      const tc = lastAtOrBefore(it.casts, t);
      if (tc < 0) return null;
      const len = it.cd * modsAt(pl, tc)[1];
      return tc + len > t ? { rem: tc + len - t, frac: (tc + len - t) / len, exact: false } : null;
    }
    // everything the side panel says of a player at t. at: where he is (sampleAt), null while dead; assists: null without
    // the demo; abilities, by slot: { level, cooldown, charges, stacks, castAt }; items, the ones he owns, by category and time:
    // { it, cooldown, usedAt }. castAt and usedAt: the last time, -1 for never
    function rowAt(pl, t) {
      const at = sampleAt(pl, t);
      let assists = null;
      if (ev) {
        assists = 0;
        for (const k of ev.kills) { if (k.t > t) break; for (const slot of k.assists) if (slot === pl.slot) assists++; }
      }
      return {
        at, assists,
        kills: countTo(pl.kills, t),
        deaths: countTo(pl.deaths, t),
        respawn: at ? 0 : respawnIn(pl, t),
        statuses: at ? statusAt(pl.slot, t) : ST_NONE,
        abilities: pl.abil.map((a, i) => {
          const level = levelAt(a, t);
          return { level, cooldown: level > 0 ? cooldownAt(pl, a, i, t) : null, charges: level > 0 ? chargeCountAt(pl, a, t) : null,
            stacks: level > 0 ? stacksAt(a, t) : -1,
            castAt: lastAtOrBefore(a.casts, t) };
        }),
        items: ownedAt(pl, t).map((it) => ({ it, cooldown: itemCooldownAt(pl, it, t), usedAt: itemUsedAt(it, t) })),
      };
    }

    // the latest death of a hero at or before t, at most `within` seconds ago, or null
    function lastDeath(slot, t, within) {
      let best = null;
      for (const d of mp.deaths) if (d.victim === slot && d.t <= t && t - d.t < within && (!best || d.t > best.t)) best = d;
      return best;
    }
    // [the Hidden King's, the Archmother's] kills at t
    function scoreAt(t) {
      const kills = [0, 0];
      for (const d of mp.deaths) if (d.t <= t) kills[1 - d.team]++;
      return kills;
    }
    // [the Hidden King's, the Archmother's] net worth at t: the demo's team sums (EV3 NW, a sample per 5 s, eased
    // between), or null without them
    function netWorthAt(t) {
      const nw = ev && ev.nw;
      if (!nw) return null;
      return nw.map((s) => {
        const m = s.s.length / 4, b = t / 5 - s.i0;
        if (m < 1 || b < 0) return 0;
        const at = (i) => parseInt(s.s.substr(4 * clamp(i, 0, m - 1), 4), 36) || 0;
        const k = Math.floor(b), f = b - k;
        return k + 1 < m ? at(k) + (at(k + 1) - at(k)) * f : at(m - 1);
      });
    }
    // the mid-boss at t: { up, back: when it is back (while it is down), left: the rejuvenator crystals still to claim }
    function midbossAt(t) {
      let k = -1;
      for (let i = 0; i < mid.kills.length; i++) if (mid.kills[i] <= t) k = i;
      if (k < 0 || t >= mid.back[k]) return { up: true, back: 0, left: 0 };
      const claims = mid.claims[k];
      const left = claims.length ? claims.filter((c) => c > t).length : !ev && t < mid.kills[k] + 10 ? 1 : 0;
      return { up: false, back: mid.back[k], left };
    }
    // a bridge's buff at t: { up: it waits there, next: when the next one spawns, or -1 for none before the end }
    function bridgeAt(b, t) {
      if (bridges[b].takes.some(([T, taken]) => T <= t && t < taken)) return { up: true, next: -1 };
      const next = t < BRIDGE_FIRST ? BRIDGE_FIRST : BRIDGE_FIRST + BRIDGE_EVERY * Math.ceil((t - BRIDGE_FIRST + 0.001) / BRIDGE_EVERY);
      return { up: false, next: next < mp.dur ? next : -1 };
    }
    // the urn at t: its span { from, to, u, v, carrier (a slot, 0 on the ground) }, or null
    const urnAt = (t) => urn.find((s) => t >= s.from && t < s.to) || null;
    // The rift at t (EV3): the one whose window (its HUD warning, 20 s before it opens, to its zone's end, or the match's
    // end for one the demo left open, plus RIFT_AFTER_S for the result) holds t, with that second's capture state
    // (eased to the next second): { r, phase "warn" | "open" | "won" | "gone", pct [Amber, Sapphire], cap, blocked },
    // or null
    function riftAt(t) {
      const rifts = ev && ev.rifts;
      if (!rifts || !rifts.length) return null;
      for (const r of rifts) {
        const from = r.warn >= 0 ? r.warn : r.open, to = r.end >= 0 ? r.end : mp.dur;
        if (r.open < 0 || from < 0 || t < from || t >= to + RIFT_AFTER_S) continue;
        let pct = [0, 0], cap = [0, 0], blocked = 0;
        const m = r.prog.length / 7;
        if (m > 0 && t >= r.s0) {
          const i = Math.min(Math.floor(t - r.s0), m - 1), j = Math.min(i + 1, m - 1), f = Math.min(1, t - r.s0 - i);
          const p = (k, a) => clamp(parseInt(r.prog.substr(7 * k + 2 * a, 2), 36) || 0, 0, 100);
          pct = [0, 1].map((a) => p(i, a) + (p(j, a) - p(i, a)) * f);
          cap = [0, 1].map((a) => parseInt(r.prog[7 * i + 4 + a], 36) || 0);
          blocked = +r.prog[7 * i + 6] || 0;
        }
        const won = r.win < 2 && r.winT >= 0 && t >= r.winT;
        const phase = t < r.open ? "warn" : won ? "won" : t >= to ? "gone" : "open";
        return { r, phase, pct, cap, blocked };
      }
      return null;
    }
    // a building (its place in BUILDINGS) is down at t
    const buildingDown = (i, t) => t >= bdown[i];
    // a cable zone's guard [team, kind, lane] is down: its building (a base pair: both)
    function guardDown(g, t) {
      let any = false;
      for (let i = 0; i < BUILDINGS.length; i++) {
        const b = BUILDINGS[i];
        if (b[0] !== g[0] || b[1] !== g[1] || b[5] !== g[2]) continue;
        if (!buildingDown(i, t)) return false;
        any = true;
      }
      return any;
    }
    // who controls each zone of each cable at t: 0 the Hidden King, 1 the Archmother, 2 nobody (between the Guardians
    // while both stand). A team's stretch goes to the enemy once one of its guards falls; the middle goes to the team
    // whose Guardian still stands.
    function zipControl(t) {
      return lanes.map((l) => l.zones.map(([own, guards]) => {
        if (own < 2) return guards.some((g) => guardDown(g, t)) ? 1 - own : own;
        const d0 = guards.some((g) => g[0] === 0 && guardDown(g, t)), d1 = guards.some((g) => g[0] === 1 && guardDown(g, t));
        return d0 && !d1 ? 1 : d1 && !d0 ? 0 : 2;
      }));
    }
    // who can ride each stretch of each cable at t (0 the Hidden King, 1 the Archmother, 2 nobody), and a key that
    // changes only when that does: { own: per cable, key }. The demo's node owners when it has them (the push of the
    // troopers, user 2026-12-20: "the zip line did not get updated when the minion is pushed"), else the Guardians' and
    // Walkers' deaths (zipControl); a cable the demo has no nodes for falls back too
    let ownT = -1, own = null;
    function zipOwnersAt(t) {
      if (own && ownT === t) return own;
      const ctl = zipControl(t);
      const by = lanes.map((l, li) => {
        const out = new Int8Array(Math.max(0, l.n - 1));
        const seg = nodes ? nodes.seg[li] : null;
        for (let i = 0; i + 1 < l.n; i++) {
          const nd = seg && seg[i];
          if (nd) {
            const k = atOrBefore(nd.tl, t, (p) => p[0]);
            out[i] = nd.tl.length ? nd.tl[Math.max(k, 0)][1] : 2;
          } else out[i] = ctl[li][l.zone[i]];
        }
        return out;
      });
      const n = nodes ? atOrBefore(nodes.times, t, (T) => T) + 1 : 0;
      ownT = t;
      own = { own: by, key: `${nodes ? `d${n}` : "b"}|${ctl.map((z) => z.join("")).join(",")}` };
      return own;
    }
    // the troopers at t, eased between the samples: [{ u, v, team }], or null when the match has none
    function troopersAt(t) {
      if (!troopers) return null;
      const { times, tracks } = troopers, out = [];
      const k = atOrBefore(times, t, (x) => x);
      if (k < 0) return out;
      const span = k + 1 < times.length ? times[k + 1] - times[k] : 0;
      const f = span > 0 ? clamp((t - times[k]) / span, 0, 1) : 0;
      for (const tr of tracks) {
        const i = k - tr.k0;
        if (i < 0 || i >= tr.n) continue;
        let x = tr.xs[i], y = tr.ys[i];
        if (i + 1 < tr.n) { x += (tr.xs[i + 1] - x) * f; y += (tr.ys[i + 1] - y) * f; }
        // byte -> the minimap square: world = (byte + 0.5 - 128) x 84 (the page's trBuild)
        out.push({ u: (x + 0.5) / 256, v: 1 - (y + 0.5) / 256, team: tr.team });
      }
      return out;
    }

    return { dur: mp.dur, iv: mp.iv, deaths: mp.deaths, players, bySlot, teamOf: (slot) => teamOf(mp, slot), feed, pending, estimated,
      hasStatuses: !!st, takes: bridges.map((b) => b.takes), urn, midKills: mid.kills,
      sampleAt, shieldAt, heroZ, rowAt, statusAt, lastDeath, scoreAt, netWorthAt, midbossAt, bridgeAt, urnAt, riftAt, buildingDown,
      zipOwnersAt, troopersAt };
  }

  const nobody = { dur: 0, iv: 1, players: [], deaths: [], objs: [], bySlot: new Map(), midboss: [] };
  return { decode: { mp: decode, ev: decodeEv, cd: decodeCooldowns, st: decodeSt }, build, empty: build({ mp: nobody }), lanes,
    BUILDINGS, BRIDGES, WORLD, JUMP };
};

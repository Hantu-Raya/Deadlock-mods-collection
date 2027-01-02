'use strict';
// No timer outlives its lifetime. The ultimate arc, the bounty pill and the pickup ring are gone within their window
// after their source's last sample, however the computer clock jumps and whatever the scripts do meanwhile, and each
// side keeps one wake loop. Seeded cases print their seed; PROP_SEED=<seed> replays one.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { setup } = require('./timers-fixture');
const { random, seeds } = require('./seeded');

// Lifetimes from docs/CODE-NOTES.md; the slack is one pass of the script that ends them (world 3 s, topbar 1 s).
const LIMIT = { arc: 12000 + 3300, pill: 12000 + 3300, ring: 24000 + 1300 };
const TODAY = 1.8e12;                                    // a real date: times before 1970 are refused

function match() {
  const f = setup({ noTopBoot: true });
  f.offset = 0;
  for (const side of [f.top, f.world, f.menu]) {
    const Base = side.context.Date;
    side.context.Date = class extends Base { static now() { return TODAY + side.harness.now - f.offset; } };
  }
  const ctx = f.top.harness.contextPanel;
  for (const [card, team, souls] of [[f.remote, 'TeamEnemy', '12k'], [f.local, 'TeamFriendly', '5,000']]) {
    card.team = new MockPanel('CitadelHudTopBarTeam', ctx, team);
    card.owner.SetParent(card.team);
    new MockPanel('Label', card.owner, 'SoulsValue').text = souls;
  }
  // Every callback either side asked for: its delay, and the ones it cancelled (the engine may still run those late).
  f.delays = []; f.cancelled = [];
  for (const h of [f.top.harness, f.h]) {
    const schedule = h.$.Schedule, cancel = h.$.CancelScheduled;
    h.$.Schedule = (delay, fn) => { f.delays.push(delay); return schedule(delay, fn); };
    h.$.CancelScheduled = job => { if (h.scheduler.jobs.includes(job)) f.cancelled.push(job); return cancel(job); };
  }
  // Real (monotonic) time of the newest sample that reached each side, read off the wire.
  f.fed = { arc: 0, pill: 0, ring: 0 };
  const watch = (h, fn) => h.handlerEntries.push({ channel: 'ClientUI_FireOutput', fn: raw => fn(JSON.parse(raw)) });
  watch(f.h, m => {
    if (m.magic === 'HPV3_PICKUP_SCAN_GATE') f.heard = true;
    const named = Array.isArray(m.players) && m.players.some(p => p[0] === 'REMOTE');
    if (named && m.magic === 'HPV3_ULTIMATE_SNAPSHOT') f.fed.arc = f.h.now;
    if (named && m.magic === 'HPV3_BOUNTY_SNAPSHOT') f.fed.pill = f.h.now;
  });
  watch(f.top.harness, m => {
    if (m.magic === 'HPV3_PICKUP_SNAPSHOT' && m.record && m.record.mask & 1) f.fed.ring = f.h.now;
  });
  f.top.includeScripts();
  f.edit('killBountyEnabled', true);
  f.advance(12000);
  return f;
}

function shown(f) {
  const overlay = f.r.FindChildTraverse('HPColorsV3UltimateOverlay');
  let ring = f.remote.owner.FindChildTraverse('HPColorsV3Pickup0Progress');
  let drawn = !!ring && ring.style.visibility === 'visible' && f.remote.owner.GetParent() === f.remote.team;
  for (; drawn && ring; ring = ring.GetParent()) if (ring.style.visibility === 'collapse') drawn = false;
  return { arc: !!overlay && overlay.style.visibility === 'visible', pill: f.r.BHasClass('HPColorsV3KillBounty'), ring: drawn };
}

const jobs = f => ({ topbar: f.top.harness.scheduler.jobs.length, world: f.h.scheduler.jobs.length });

// Time passes in half seconds; at every stop nothing may be older than its window.
function pass(f, ms, where) {
  for (let left = ms; left > 0; left -= 500) {
    f.advance(Math.min(500, left));
    const now = shown(f);
    for (const key of Object.keys(LIMIT)) {
      if (!now[key]) continue;
      const age = f.h.now - f.fed[key];
      assert.ok(age < LIMIT[key], `the ${key} is still shown ${age} ms after its last sample: ${where()}`);
    }
  }
}

// A clock set back stamps every held sample in the future: it ends within a pass, so its age counts from the jump.
function clockBack(f, ms) {
  f.offset += ms;
  f.heard = false;
  for (const key of Object.keys(f.fed)) f.fed[key] = f.h.now;
}

function faults(f, rng, ops) {
  const native = f.h.root.BHasClass, limbo = new MockPanel('Panel', null, 'limbo');
  const send = { topbar: f.top.harness.$.DispatchEvent, world: f.world.harness.$.DispatchEvent };
  const source = (side, on) => {
    const h = side === 'topbar' ? f.top.harness : f.world.harness;
    h.$.DispatchEvent = on ? send[side] : () => true;
    ops.push(`${side} ${on ? 'talks' : 'falls silent'}`);
  };
  const card = on => { f.remote.owner.SetParent(on ? f.remote.team : limbo); ops.push(on ? 'card back' : 'card removed'); };
  const carrier = on => {
    f.h.root.BHasClass = on ? native : () => { throw new Error('native class race'); };
    ops.push(on ? 'carrier reads again' : 'carrier class reads throw');
  };
  const back = ms => { clockBack(f, ms); ops.push(`clock back ${ms}`); };
  const jump = () => rng() < 0.5 ? 500 + rng.int(8000) : 20000 + rng.int(3600000);
  const late = () => {
    if (!f.cancelled.length) return;
    // The newest cancelled callbacks are the ones whose loop is still alive under the same name.
    const taken = f.cancelled.splice(Math.max(0, f.cancelled.length - 1 - rng.int(6)), 3);
    for (const job of taken) job.fn();
    ops.push(`${taken.length} cancelled callbacks run late`);
  };
  const edit = () => {
    const key = rng.pick(['pickupTimersEnabled', 'ultimateTimerEnabled', 'killBountyEnabled']);
    f.edit(key, false); f.advance(rng.int(1500)); f.edit(key, true);
    ops.push(`${key} off and on`);
  };
  const step = () => rng.pick([
    () => ops.push('wait'),
    () => back(jump()),
    // Not covered: the clock set back and forward again with no gate reaching the bar in between. The bar keeps the
    // newer `since` and refuses the topbar until it changes, so its arc and pill stay off (never stuck on).
    () => { if (!f.heard) return; const ms = jump(); f.offset -= ms; ops.push(`clock forward ${ms}`); },
    () => source(rng.pick(['topbar', 'world']), rng() < 0.4),
    () => card(rng() < 0.5),
    () => carrier(rng() < 0.5),
    () => { const side = rng.pick(['top', 'world']); f[side].includeScripts(); ops.push(`${side} re-included`); },
    () => { f.remote.radial.style.clip = `radial(50% 50%, 0deg, ${90 + rng.int(200)}deg)`; ops.push('ultimate charges'); },
    edit, late, late,
  ])();
  const heal = () => { source('topbar', true); source('world', true); card(true); carrier(true); };
  return { step, heal, source, back, edit, late, jump };
}

test('no arc, ring or pill outlives its window, and each side keeps one wake loop', () => {
  const calm = match(), usual = jobs(calm), seen = { arc: 0, pill: 0, ring: 0 };
  for (const seed of seeds(10)) {
    const rng = random(seed), f = match(), ops = [], where = () => `seed ${seed}: ${ops.join(', ')}`;
    const fault = faults(f, rng, ops);
    for (let i = 0; i < 12; i++) { fault.step(); pass(f, 200 + rng.int(3500), where); }

    // Everything mends: the timers come back and no loop was lost or doubled.
    fault.heal(); fault.edit(); pass(f, 20000, where);
    fault.late(); fault.late(); pass(f, 20000, where);
    assert.deepEqual(jobs(f), usual, 'pending callbacks, ' + where());
    const live = shown(f);
    for (const key of Object.keys(seen)) { if (live[key]) seen[key]++; assert.ok(live[key], `the ${key} is back, ${where()}`); }

    // Then both sources stop for good, with the clock set back before it, after it, both or neither.
    if (rng() < 0.5) { fault.back(fault.jump()); pass(f, 200 + rng.int(3000), where); }
    fault.source('topbar', false); fault.source('world', false);
    pass(f, 200 + rng.int(3000), where);
    if (rng() < 0.7) fault.back(fault.jump());
    pass(f, 30000, where);
    assert.deepEqual(shown(f), { arc: false, pill: false, ring: false }, where());

    const early = f.delays.filter(delay => delay !== 0 && !(delay >= 0.1));
    assert.deepEqual(early.slice(0, 3), [], 'a retry sooner than any pass, ' + where());
  }
});

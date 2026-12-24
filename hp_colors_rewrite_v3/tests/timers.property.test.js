'use strict';
// Property test of two topbar HUD timer outputs under seeded random sequences of ticks, configuration pushes at
// random moments, pauses and hero swaps.
//  - The published ultimate charge rate never exceeds what the native clip shows. The clip here steps once a
//    second of game time (frozen while paused), so a sample interval of at least one step period reads less than
//    twice the true rate, and exactly the true rate while only ticks and configuration pushes happen.
//  - Pickup ring angles are written in plain decimal, within 0.001 degrees of the extrapolated angle.
// A failure prints its seed. HPV3_TIMERS_SEED=<seed> replays that one sequence.
const assert = require('node:assert/strict');
const test = require('node:test');
const { latestPublishedConfig } = require('./boot-layout');
const { setup, evidence } = require('./timers-fixture');

const replay = process.env.HPV3_TIMERS_SEED ? Number(process.env.HPV3_TIMERS_SEED) : null;
const seeds = count => replay === null ? Array.from({ length: count }, (_, i) => i + 1) : [replay];
function random(seed) { // mulberry32
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6D2B79F5 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  next.int = n => Math.floor(next() * n);
  return next;
}
function replayable(seed, run) {
  try { run(seed); }
  catch (error) {
    console.error(`timers property failed: replay with HPV3_TIMERS_SEED=${seed}`);
    error.message = `seed ${seed} (HPV3_TIMERS_SEED=${seed}): ${error.message}`;
    throw error;
  } finally { evidence.length = 0; }
}
// A booted HUD plus the two inputs both properties share: a menu edit (the next revision) and the game pause.
function match() {
  const f = setup(), config = latestPublishedConfig(f.menu.harness);
  let revision = config.revision;
  const pauses = [];
  const paused = () => pauses.length > 0 && pauses[pauses.length - 1].end === null;
  return {
    f, pauses, paused,
    push() { f.broadcast(JSON.stringify({ ...config, revision: ++revision })); },
    togglePause() {
      if (paused()) { pauses[pauses.length - 1].end = f.h.now; f.top.harness.root.RemoveClass('gameIsPaused'); }
      else { pauses.push({ start: f.h.now, end: null }); f.top.harness.root.AddClass('gameIsPaused'); }
    },
  };
}

function ultimateCase(seed) {
  const rng = random(seed), steady = seed % 2 === 0, m = match(), f = m.f;
  f.world.harness.$.HPColorsV3Renderer.stop(); // Only the topbar publisher is under test.
  const rate = 1 + rng.int(5), published = [];
  let game = 0, from = 0, base = 90, phase = rng.int(1000), names = 0, seen = f.traffic.length;
  // phase < 1000 keeps the clip at the fixture's 90 degrees until the first step.
  const angle = () => base + rate * Math.floor((game - from + phase) / 1000);
  const paint = () => { f.remote.radial.style.clip = `radial(50% 50%, 0deg, ${angle()}deg)`; };
  function check() {
    for (const message of f.traffic.slice(seen)) {
      if (message.magic !== 'HPV3_ULTIMATE_SNAPSHOT') continue;
      for (const [, sentAngle, sentRate] of message.players) {
        const where = `published rate ${sentRate} (angle ${sentAngle}, at ${message.at}); true rate ${rate}`;
        if (steady) assert.ok(sentRate === 0 || sentRate === rate, where);
        else assert.ok(sentRate >= 0 && sentRate < 2 * rate, where);
        if (m.paused() || sentAngle === 0 || sentAngle === 360) assert.equal(sentRate, 0, 'frozen clip: ' + where);
        published.push(sentRate);
      }
    }
    seen = f.traffic.length;
  }
  function advance(ms) {
    while (ms > 0) {
      const step = m.paused() ? ms : Math.min(ms, 1000 - (game - from + phase) % 1000);
      f.advance(step); check(); // Jobs due on a step boundary read the clip from before the step.
      if (!m.paused()) { game += step; paint(); }
      ms -= step;
    }
  }
  const toggleClass = name => f.remote.owner.SetHasClass(name, !f.remote.owner.BHasClass(name));
  for (let i = 0; i < 120; i++) {
    advance(1 + rng.int(300));
    const op = rng();
    if (op < 0.5) { m.push(); check(); }
    else if (steady) continue;
    else if (op < 0.55) m.togglePause();
    else if (op < 0.58) { f.remote.label.text = 'SWAP' + ++names; base = rng.int(60); from = game; phase = rng.int(1000); paint(); }
    else if (op < 0.61) toggleClass('UltimateUnlocked');
    else if (op < 0.64) toggleClass('UltimateCooldownReady');
  }
  if (steady) assert.ok(published.includes(rate), 'the true rate was never published');
}

function ringCase(seed) {
  const rng = random(seed), m = match(), f = m.f;
  f.advance(30000); // Samples may be up to 24 s old, and a sample time cannot be negative.
  f.world.harness.$.HPColorsV3Timers.stop(); // Only this test publishes pickup snapshots.
  let names = 0, seq = 0, rings = null;
  const written = [], plain = /^radial\(50% 50%, 0deg, (-?\d+(?:\.\d+)?)deg\)$/;
  // A name the world carrier never published; the push lets the HUD observe it before any record arrives.
  const swap = () => { f.remote.label.text = 'RING' + ++names; m.push(); };
  swap();
  function progress(now) {
    const kind = rng();
    if (kind < 0.5) { // The decimal product cancels out: float error leaves about -1e-16.
      const rate = (1 + rng.int(3000)) / 1000, seconds = 1 + rng.int(24);
      return { angle: -Math.round(rate * seconds * 1000) / 1000, rate, at: now - seconds * 1000 };
    }
    if (kind < 0.7) return { angle: -(1 + rng.int(9)) * 10 ** -(7 + rng.int(12)), rate: 0, at: now };
    return { angle: -rng() * 360, rate: rng.int(15000) / 1000, at: now - rng.int(24001) };
  }
  function expected(model, now) {
    let elapsed = now - model.at;
    for (const p of m.pauses) elapsed -= Math.max(0, Math.min(now, p.end === null ? now : p.end) - Math.max(model.at, p.start));
    return Math.min(0, model.angle + model.rate * Math.max(0, elapsed) / 1000);
  }
  function snapshot() {
    const now = f.h.now, mask = 1 + rng.int(15);
    const models = [0, 1, 2, 3].map(bit => mask & 1 << bit ? progress(now) : null);
    f.broadcast(JSON.stringify({ magic: 'HPV3_PICKUP_SNAPSHOT', source: 'property', instance: 'property', seq: ++seq, at: now,
      record: { name: f.remote.label.text, mask, at: now, progress: models } }));
    if (!rings) {
      rings = [0, 1, 2, 3].map(bit => f.remote.owner.FindChildTraverse(`HPColorsV3Pickup${bit}Progress`));
      for (const ring of rings) {
        assert.ok(ring, 'pickup rings were not built');
        if (ring.style.clip) written.push(ring.style.clip); // The first paint's text; unpainted rings have none.
        const bag = ring.style, recorded = new Proxy(bag, { set(target, key, value) { if (key === 'clip') written.push(value); target[key] = value; return true; } });
        Object.defineProperty(ring, 'style', { configurable: true, get: () => recorded });
      }
    }
    models.forEach((model, bit) => {
      if (!model) return;
      assert.equal(rings[bit].style.visibility, 'visible', 'ring ' + bit + ' of mask ' + mask);
      const match = plain.exec(rings[bit].style.clip), sent = JSON.stringify(model) + ' at now ' + now;
      assert.ok(match, `ring text ${rings[bit].style.clip} for ${sent}`);
      assert.ok(Math.abs(Number(match[1]) - expected(model, now)) <= 0.001, `ring shows ${match[1]}, expected ${expected(model, now)} for ${sent}`);
    });
  }
  for (let i = 0; i < 80; i++) {
    f.advance(1 + rng.int(1500));
    const op = rng();
    if (op < 0.65) snapshot();
    else if (op < 0.8) m.push();
    else if (op < 0.9) { m.togglePause(); m.push(); } // The push samples the pause at the moment it changes.
    else if (op < 0.94) swap();
    for (const clip of written.splice(0)) assert.ok(plain.test(clip), 'ring text written by a repaint: ' + clip);
  }
  assert.ok(rings, 'no snapshot was published');
}

test('ultimate charge rate never exceeds the native rate across configuration pushes, pauses and hero swaps', () => {
  for (const seed of seeds(12)) replayable(seed, ultimateCase);
});

test('pickup ring angles are always plain decimal and match the extrapolated angle', () => {
  for (const seed of seeds(5)) replayable(seed, ringCase);
});

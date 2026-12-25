'use strict';
// Property test of v3's own record upgrades. For every record version from the first to the current one, a seeded
// random save holds values in the slots that version had. It checks that:
//   (a) loading gives those values, and the current defaults for later slots;
//   (b) random v2pending, v2scopes and v2conditions data changes nothing and never throws;
//   (c) decode, encode, decode is stable, and the re-encoded save is flat, sparse and at the current version.
// A failure prints its seed. PROP_SEED=<seed> replays that one case.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { Worker, isMainThread, workerData } = require('node:worker_threads');
const { createPanoramaHarness, createVmContext, sourceRoot } = require('./boot-layout');

const CASES_PER_VERSION = 20;
// The versions also loaded through the real menu; 6 is the first flat ("compact") wire.
const MENU_VERSIONS = [1, 5, 6, 14];
const SEED_STEP = 100000; // seed = version * SEED_STEP + case number
const V2_KEYS = ['v2pending', 'v2scopes', 'v2conditions'];
const WORKERS = 6;

// The adapter's globals on a context whose global is an ordinary object (older Node: a contextified one). On a
// contextified global every Math, JSON or $ access goes through an interceptor, which doubled the codec's time.
const harness = createPanoramaHarness();
const context = vm.createContext(vm.constants?.DONT_CONTEXTIFY);
Object.assign(context, createVmContext(harness));
for (const file of ['settings', 'codec']) vm.runInContext(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context, { filename: `hp_colors_v3_${file}.js` });
const codec = harness.$.HPColorsV3Codec, sharing = harness.$.HPColorsV3Sharing, contract = harness.$.HPColorsV3Settings;
const plain = value => JSON.parse(JSON.stringify(value));
const controls = new Map(contract.controls.map(row => [row.side + '/' + row.key, row]));
const rowOf = slot => controls.get(slot.side + '/' + slot.setting);
const DEFAULTS = JSON.stringify(contract.defaults);
// Worked out once per version, not for every settings block of every case.
const perVersion = work => { const seen = new Map(); return version => seen.get(version) || seen.set(version, work(version)).get(version); };
const slotsOf = perVersion(version => {
  const later = new Set(contract.slotAdditions.filter(change => change.version > version).flatMap(change => Array.from(change.slots)));
  return Array.from(contract.slots).filter(slot => !later.has(slot.slot));
});
// Removed settings that a save of this version may still hold; every reader skips them.
const retiredOf = perVersion(version => Array.from(contract.retiredSlots).filter(id =>
  contract.slotAdditions.some(change => change.version <= version && Array.from(change.slots).includes(id))));

function random(seed) { // mulberry32
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = n => Math.floor(next() * n);
  next.pick = list => list[next.int(list.length)];
  next.chance = p => next() < p;
  return next;
}

function value(rng, row) {
  if (row.type === 'boolean') return rng.chance(0.5);
  if (row.type === 'color') return '#' + rng.int(0x1000000).toString(16).padStart(6, '0').toUpperCase();
  if (row.type === 'enum') return rng.pick(Array.from(row.options)).value;
  assert.equal(row.type, 'number', 'a new control type needs a generator here');
  const decimals = (String(row.step).split('.')[1] || '').length;
  const steps = Math.floor((row.bounds[1] - row.bounds[0]) / row.step + 1e-9);
  return Number((row.bounds[0] + rng.int(steps + 1) * row.step).toFixed(decimals));
}

// One settings block: its wire pairs, and the settings a load must give.
function block(rng, version) {
  for (;;) {
    const wire = [], settings = JSON.parse(DEFAULTS), density = rng();
    for (const slot of slotsOf(version)) {
      if (!rng.chance(density)) continue;
      const chosen = value(rng, rowOf(slot));
      wire.push(slot.slot, chosen);
      (slot.side === 'shared' ? settings.shared : settings.side[slot.side])[slot.setting] = chosen;
    }
    for (const id of retiredOf(version)) if (rng.chance(0.3)) wire.push(id, rng.chance(0.5));
    if (contract.validate(settings)) return { wire, settings }; // e.g. low threshold below high
  }
}

function conditions(rng, version) {
  const wire = [], rules = {};
  if (rng.chance(0.5)) return { wire, rules };
  for (const slot of slotsOf(version)) {
    if (!rng.chance(0.04)) continue;
    const rule = { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: value(rng, rowOf(slot)) };
    wire.push(slot.slot, rule.slot, rule.minTier, rule.value);
    rules[slot.slot] = rule;
  }
  return { wire, rules };
}

function generate(rng, version) {
  const active = block(rng, version), activeRules = conditions(rng, version);
  // Records before version 6 carry [slot, value] pairs; later ones a flat list.
  const wireOf = flat => version >= codec.RECORD.compactFromVersion ? flat : Array.from({ length: flat.length / 2 }, (_, i) => flat.slice(2 * i, 2 * i + 2));
  const record = { v: version, k: 'bundle', d: wireOf(active.wire), p: [] };
  const bundle = { settings: active.settings, presets: [] };
  if (activeRules.wire.length) { record.c = activeRules.wire; bundle.rules = activeRules.rules; }
  for (let i = 0, count = rng.int(4); i < count; i++) {
    const own = block(rng, version), ownRules = conditions(rng, version);
    const item = { id: 'user-' + (i + 1), name: 'Preset ' + (i + 1), d: wireOf(own.wire) };
    const preset = { id: item.id, name: item.name, settings: own.settings };
    if (ownRules.wire.length) { item.c = ownRules.wire; preset.rules = ownRules.rules; }
    record.p.push(item); bundle.presets.push(preset);
  }
  return { record, bundle };
}

const V2_NAMES = ['pipsVisible', 'enemyKillMarkerWidth', 'rejuvScale', 'ultimateTimerSize', 'widthScale', 'barMask', 'nameTilt',
  'enemyLow', 'readoutFormat', 'hudHealthColor', 'settings', 'conditions', 'constructor', 'unknown_key'];
function junk(rng, depth = 0) {
  switch (rng.int(depth > 2 ? 5 : 8)) {
    case 0: return null;
    case 1: return rng.chance(0.5);
    case 2: return rng.pick([0, -1, 5, 30, 150, 200, 1e9, 2.3]);
    case 3: return rng.pick(['', 'circle', '#ABCDEF', 'retired', 'HPCR2']);
    case 4: return {};
    case 5: return Array.from({ length: rng.int(3) }, () => junk(rng, depth + 1));
    case 6: return { slot: rng.int(6), minTier: rng.int(6), value: junk(rng, depth + 1) };
    default: return Object.fromEntries(Array.from({ length: 1 + rng.int(4) }, () => [rng.pick(V2_NAMES), junk(rng, depth + 1)]));
  }
}
// A copy of the record with v2 fields on the bundle metadata and on presets.
function withV2(rng, record) {
  const dirty = plain(record);
  const items = [dirty.b = {}, ...dirty.p];
  const forced = [rng.int(items.length), rng.pick(V2_KEYS)];
  items.forEach((item, at) => {
    for (const key of V2_KEYS) if (rng.chance(0.6) || (at === forced[0] && key === forced[1])) item[key] = junk(rng);
  });
  return dirty;
}
const withoutV2 = bundle => {
  const copy = plain(bundle);
  for (const item of [copy, ...copy.presets]) for (const key of V2_KEYS) delete item[key];
  return copy;
};
// A record's checksum and payload. The store's HPV2S1 and the share code's HPC3 differ only in the tag in front,
// so each record is framed once for both readers.
function frame(record) {
  const payload = Buffer.from(JSON.stringify(record)).toString('base64url');
  return `${codec.checksum(payload)}.${payload}`;
}
function load(framed) {
  const result = codec.classifyRecord('HPV2S1.' + framed);
  assert.equal(result.kind, 'valid', result.message);
  return plain({ settings: result.settings, rules: result.rules, bundle: result.bundle });
}
function share(framed) {
  const result = sharing.importBundleCode('HPC3.' + framed);
  assert.equal(result.ok, true, result.message);
  return plain(result.bundle);
}
// Decode, encode, decode: the second decode gives the first bundle, and re-encoding it gives the same bytes.
function stable(first) {
  const encoded = codec.encodeRecord(plain(first));
  const second = codec.classifyRecord(encoded);
  assert.equal(second.kind, 'valid', second.message);
  assert.deepEqual(plain(second.bundle), first);
  assert.equal(codec.encodeRecord(plain(second.bundle)), encoded);
  const wire = JSON.parse(Buffer.from(encoded.split('.')[2], 'base64url').toString('utf8'));
  assert.equal(wire.v, contract.recordVersion);
  for (const diff of [wire.d, ...wire.p.map(item => item.d)]) for (let i = 0; i < diff.length; i += 2) {
    const slot = contract.slots.find(each => each.slot === diff[i]);
    assert.ok(slot && diff[i + 1] !== codec.valuesOf(contract.defaults, slot)[slot.setting], 'a default or a stray pair was written: ' + diff.slice(i, i + 2));
  }
}

function check(seed) {
  const version = Math.floor(seed / SEED_STEP), rng = random(seed);
  const { record, bundle } = generate(rng, version);
  // (a)
  const framed = frame(record), clean = load(framed);
  assert.deepEqual(clean.settings, bundle.settings);
  assert.deepEqual(clean.rules, bundle.rules || {});
  assert.deepEqual(clean.bundle, bundle);
  const shared = share(framed);
  assert.deepEqual(shared, bundle);
  // (b)
  const dirty = frame(withV2(rng, record)), loaded = load(dirty);
  assert.deepEqual(loaded.settings, clean.settings);
  assert.deepEqual(loaded.rules, clean.rules);
  assert.deepEqual(withoutV2(loaded.bundle), clean.bundle);
  assert.deepEqual(share(dirty), shared, 'a pasted bundle drops the v2 fields');
  // (c)
  stable(clean.bundle);
  stable(loaded.bundle);
  const exported = sharing.exportSettingsCode(plain(clean.settings), plain(clean.rules));
  if (exported.ok) { // a settings code is capped at 4,096 characters
    const again = sharing.importSettingsCode(exported.code);
    assert.equal(again.ok, true, again.message);
    assert.deepEqual(plain(again.settings), clean.settings);
    assert.deepEqual(plain(again.rules), clean.rules);
  }
}

function replayable(seed, run) {
  try { run(); }
  catch (error) {
    console.error(`record-upgrade property failed: replay with PROP_SEED=${seed}`);
    error.message = `seed ${seed} (PROP_SEED=${seed}): ${error.message}`;
    throw error;
  }
}

assert.equal(contract.defaultChanges.length, 0, 'a changed default needs its old value in this test');
const replay = process.env.PROP_SEED ? Number(process.env.PROP_SEED) : null;
const versions = replay === null
  ? Array.from({ length: contract.recordVersion }, (_, i) => i + 1)
  : [Math.floor(replay / SEED_STEP)];
const seedsOf = version => replay === null ? Array.from({ length: CASES_PER_VERSION }, (_, i) => version * SEED_STEP + i) : [replay];
const checkVersion = version => { for (const seed of seedsOf(version)) replayable(seed, () => check(seed)); };

// This file again as a worker: one version's cases; a failed case is the worker's error. Its stdout is dropped (only
// an empty test summary, because boot-layout loads node:test); the replay line of a failed case is on stderr.
const inWorker = version => new Promise((resolve, reject) => {
  const worker = new Worker(__filename, { workerData: version, stdout: true })
    .once('error', reject)
    .once('exit', code => code ? reject(new Error(`v${version} worker exited with ${code}`)) : resolve());
  worker.stdout.resume();
});
// The first records test starts every version, at most WORKERS at a time; each test awaits its own.
let jobs = null;
function checked(version) {
  if (!jobs) {
    const lanes = Array.from({ length: WORKERS }, () => Promise.resolve());
    jobs = new Map(versions.map((each, index) => {
      const job = lanes[index % WORKERS].then(() => inWorker(each));
      lanes[index % WORKERS] = job.catch(() => {}); // the version's own test reports it
      return [each, job];
    }));
  }
  return jobs.get(version);
}

function register() {
  const { profile, launch, CURRENT } = require('./storage-fixture');
  for (const version of versions) {
    test(`v${version} records load their values, ignore v2 fields and re-encode stably`, () => checked(version));
    // The same through the real menu, store page and restart.
    if (replay === null && version !== contract.recordVersion && !MENU_VERSIONS.includes(version)) continue;
    test(`a v${version} save with v2 fields loads in the menu and survives an edit and restart`, () => {
      const seed = seedsOf(version)[0];
      replayable(seed, () => {
        const rng = random(seed), { record, bundle } = generate(rng, version);
        const input = 'HPV2S1.' + frame(withV2(rng, record));
        const disk = profile({ [CURRENT]: input });
        const first = launch(disk); first.run(5000);
        const loaded = first.harness.$.HPColorsV3Store.getBundle();
        assert.deepEqual(withoutV2(loaded), bundle);
        // Through the store: the menu's own colour field is disabled in some of these random states.
        loaded.settings.side.enemy.barColorLow = '#123456';
        first.harness.$.HPColorsV3Store.replaceBundle(loaded); first.run(5000);
        assert.equal(first.status(), 'Saved');
        const again = launch(disk); again.run(5000);
        const want = plain(bundle); want.settings.side.enemy.barColorLow = '#123456';
        assert.deepEqual(withoutV2(again.harness.$.HPColorsV3Store.getBundle()), want);
      });
    });
  }
}

if (isMainThread) register(); else checkVersion(workerData);

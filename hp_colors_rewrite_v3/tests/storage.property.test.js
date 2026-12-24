'use strict';
// Seeded property tests of what a save keeps and when it may refuse.
//  1. load(save(x)) equals x, unknown hero keys and unknown fields included. A preset id that is not a string and a
//     hero map that is not an object are still refused, on save and on load.
//  2. A load, edit, save cycle keeps hero keys this build does not know, and routing and the hero list ignore them.
// A failure prints its seed. PROP_SEED=<seed> runs every property with that one seed.
// HPV3_SOURCE_ROOT points at another copy of the mod.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot } = require('./boot-layout');
const { profile, launch, CURRENT } = require('./storage-fixture');
const { installTopBarIdentityTree } = require('../../scripts/hp-colors-panorama-test-adapter');

const harness = createPanoramaHarness();
const context = createVmContext(harness);
for (const file of ['settings', 'codec']) runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context);
const codec = harness.$.HPColorsV3Codec, contract = harness.$.HPColorsV3Settings;
const plain = value => JSON.parse(JSON.stringify(value));
const controls = new Map(contract.controls.map(row => [row.side + '/' + row.key, row]));
const slots = Array.from(contract.slots);
const rowOf = slot => controls.get(slot.side + '/' + slot.setting);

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
function property(name, first, cases, run) {
  test(name, () => {
    const replay = process.env.PROP_SEED;
    const seeds = replay ? [Number(replay)] : Array.from({ length: cases }, (_, index) => first + index);
    for (const seed of seeds) {
      try { run(random(seed), seed); }
      catch (error) {
        console.error(`property "${name}" failed: replay with PROP_SEED=${seed}`);
        error.message = `PROP_SEED=${seed}: ${error.message}`;
        throw error;
      }
    }
  });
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
function settingsOf(rng) {
  const settings = plain(contract.defaults);
  for (let i = rng.int(12); i > 0; i--) {
    const slot = rng.pick(slots), candidate = plain(settings);
    codec.valuesOf(candidate, slot)[slot.setting] = value(rng, rowOf(slot));
    if (contract.validate(candidate)) Object.assign(settings, candidate);
  }
  return settings;
}
function rulesOf(rng) {
  const rules = {};
  for (let i = rng.int(4); i > 0; i--) {
    const slot = rng.pick(slots);
    rules[slot.slot] = { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: value(rng, rowOf(slot)) };
  }
  return rules;
}
function anything(rng, depth = 0) {
  const kind = rng.int(depth < 2 ? 6 : 4);
  if (kind === 0) return rng.chance(0.5);
  if (kind === 1) return rng.int(1e6) - 500000;
  if (kind === 2) return rng.pick(['', 'x', 'é ✓', 'HPC3.', '"quoted"\n', 'hero_inferno']);
  if (kind === 3) return null;
  const items = Array.from({ length: rng.int(3) }, () => anything(rng, depth + 1));
  return kind === 4 ? items : Object.fromEntries(items.map((item, index) => ['k' + index, item]));
}
const HEROES = Array.from(contract.heroes, hero => hero.key);
const UNKNOWN_HEROES = ['hero_not_yet_in_the_game', 'hero_gone_from_the_catalog', 'hero_2'];
function bundleOf(rng, unknownHeroes = true) {
  const presets = Array.from({ length: rng.int(5) }, (_, index) => {
    const preset = { id: 'user-' + (index + 1), name: 'P' + rng.int(100), settings: settingsOf(rng) };
    const rules = rulesOf(rng);
    if (Object.keys(rules).length) preset.rules = rules;
    if (rng.chance(0.3)) preset.hidden = rng.chance(0.5);
    if (rng.chance(0.5)) preset['future' + rng.int(9)] = anything(rng);
    return preset;
  });
  const bundle = { settings: settingsOf(rng), presets };
  const rules = rulesOf(rng);
  if (Object.keys(rules).length) bundle.rules = rules;
  const ids = ['baked_default', ...presets.map(preset => preset.id)];
  const heroPresets = {};
  for (let i = rng.int(3); i > 0; i--) heroPresets[rng.pick(HEROES)] = rng.pick(ids);
  for (let i = unknownHeroes ? 1 + rng.int(2) : 0; i > 0; i--) heroPresets[rng.pick(UNKNOWN_HEROES)] = rng.pick(ids);
  bundle.heroPresets = heroPresets;
  if (rng.chance(0.5)) bundle.heroDefault = rng.chance(0.3) ? null : rng.pick(ids);
  if (rng.chance(0.5)) { bundle.sourcePresetId = rng.pick(ids); bundle.sourceWasMapped = rng.chance(0.5); }
  if (rng.chance(0.3)) bundle.nextUserPresetNumber = 1 + rng.int(20);
  for (let i = rng.int(3); i > 0; i--) bundle['future' + rng.int(9)] = anything(rng);
  return bundle;
}

property('load(save(x)) equals x, unknown hero keys and unknown fields included', 100, 150, rng => {
  const bundle = bundleOf(rng);
  const record = codec.encodeRecord(bundle);
  const loaded = codec.classifyRecord(record);
  assert.equal(loaded.kind, 'valid', loaded.message);
  assert.deepEqual(plain(loaded.bundle), plain(bundle));
  assert.equal(codec.encodeRecord(loaded.bundle), record);
});

// The record with its JSON body changed, under a fresh checksum: what another writer could store.
function tampered(record, change) {
  const body = JSON.parse(Buffer.from(record.split('.')[2], 'base64url').toString('utf8'));
  change(body);
  const payload = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  return 'HPV2S1.' + codec.checksum(payload) + '.' + payload;
}
property('a preset id that is not a string and a hero map that is not an object are still refused', 1000, 40, rng => {
  const bundle = bundleOf(rng, false), record = codec.encodeRecord(bundle);
  const bad = rng.pick([
    { heroPresets: { [rng.pick(UNKNOWN_HEROES)]: rng.pick([1, null, true, {}]) } },
    { heroPresets: { [rng.pick(HEROES)]: rng.pick([1, null, true, {}]) } },
    { heroPresets: rng.pick([[], null, 'hero_inferno', 3]) },
  ]);
  assert.throws(() => codec.encodeRecord({ ...bundle, ...bad }), /hero preset/i, JSON.stringify(bad));
  assert.equal(codec.classifyRecord(tampered(record, body => { Object.assign(body.b, plain(bad)); })).kind, 'corrupt', JSON.stringify(bad));
});

// ---- The real menu over the real hosted page ----
function session(disk, options) {
  const m = launch(disk, options);
  const api = m.harness.$, find = id => { const panel = m.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event = 'onactivate') => { const handler = find(id).events[event]; assert.equal(typeof handler, 'function', id + ' ' + event); handler(); };
  const bundle = () => plain(api.HPColorsV3Store.getBundle());
  return { ...m, find, fire, bundle, store: () => api.HPColorsV3Store };
}
const selectOne = m => m.fire(m.find('HPColorsPresetList').Children().find(tile => tile.GetAttributeString('hpv3_preset_id', '') === 'user-1').id);

property('a load, edit, save cycle keeps unknown hero keys; routing and the hero list ignore them', 2000, 2, rng => {
  const defaults = plain(contract.defaults), low = '#123456';
  const preset = { id: 'user-1', name: 'One', settings: plain(defaults) };
  preset.settings.side.enemy.barColorLow = low;
  const unknown = { [UNKNOWN_HEROES[rng.int(3)]]: 'user-1' };
  const saved = { settings: plain(preset.settings), presets: [preset], heroPresets: { ...unknown, hero_gigawatt: 'user-1' }, sourcePresetId: 'user-1', sourceWasMapped: false };
  const disk = profile({ [CURRENT]: codec.encodeRecord(saved) });
  let m = session(disk);
  const tree = installTopBarIdentityTree(m.harness, { heroName: '' });
  m.run(3000);
  assert.match(m.status(), /^Saved/);
  assert.deepEqual(m.bundle().heroPresets, saved.heroPresets);
  // A preset mapped only to an unknown key is not "mapped": a hero without a route keeps it.
  // A route applies it as told; a player's pick counts as mapped when a hero this build knows routes to it.
  for (const [automatic, routed, routes, mapped] of [[true, true, {}, true], [true, false, { hero_inferno: 'user-1' }, false],
    [false, true, { hero_inferno: 'user-1' }, true], [false, true, {}, false]]) {
    m.store().replaceBundle({ ...m.bundle(), heroPresets: { ...unknown, ...routes } });
    m.store().applyPreset(m.bundle().presets[0], automatic, routed);
    assert.equal(m.bundle().sourceWasMapped, mapped, JSON.stringify([automatic, routed, routes]));
  }
  tree.setHeroName('Abrams'); m.run(4000);
  assert.equal(m.bundle().sourcePresetId, 'user-1');
  selectOne(m);
  m.fire('HPColorsPresetSelectedHeroesButton');
  assert.equal(m.find('HPColorsHeroDialog').BHasClass('Open'), true);
  m.fire('HPColorsHeroCloseButton');
  m.edit('#ABCDEF'); m.run(4000);
  assert.match(m.status(), /^Saved/);
  m = session(disk); m.run(3000);
  assert.deepEqual(m.bundle().heroPresets, unknown);
  assert.equal(m.settings().side.enemy.barColorLow, '#ABCDEF');
  // Deleting the preset drops every route to it, the unknown ones too, and still saves.
  selectOne(m);
  m.fire('HPColorsPresetSelectedDeleteButton'); m.fire('HPColorsPresetDeleteConfirmButton'); m.run(4000);
  assert.match(m.status(), /^Saved/);
  assert.deepEqual(plain(codec.classifyRecord(disk.disk.get(CURRENT)).bundle.heroPresets), {});
});

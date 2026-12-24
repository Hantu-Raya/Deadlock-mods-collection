'use strict';
// Seeded property tests of what a save keeps and when it may refuse.
//  1. load(save(x)) equals x, unknown hero keys and unknown fields included. A preset id that is not a string and a
//     hero map that is not an object are still refused, on save and on load.
//  2. A load, edit, save cycle keeps hero keys this build does not know, and routing and the hero list ignore them.
//  3. One writer alone never reaches CONFLICT, across edits and conditions set before the load, settings imports,
//     lost replies, script reloads and restarts. The save then holds the player's cells over the older saved ones.
// A failure prints its seed. HPV3_STORAGE_SEED=<seed> runs every property with that one seed.
// HPV3_SOURCE_ROOT points at another copy of the mod.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot, loadLayout } = require('./boot-layout');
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
    const replay = process.env.HPV3_STORAGE_SEED;
    const seeds = replay ? [Number(replay)] : Array.from({ length: cases }, (_, index) => first + index);
    for (const seed of seeds) {
      try { run(random(seed), seed); }
      catch (error) {
        console.error(`property "${name}" failed: replay with HPV3_STORAGE_SEED=${seed}`);
        error.message = `HPV3_STORAGE_SEED=${seed}: ${error.message}`;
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
const POOL = [['barColorLow', 'enemy'], ['barColorMid', 'ally'], ['barWidth', 'enemy'], ['barColorHigh', 'enemy'], ['barVisible', 'enemy']];
function session(disk, options) {
  const m = launch(disk, options);
  const api = m.harness.$, find = id => { const panel = m.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event = 'onactivate') => { const handler = find(id).events[event]; assert.equal(typeof handler, 'function', id + ' ' + event); handler(); };
  const row = (key, side) => api.HPColorsV3Settings.controls.find(item => item.key === key && item.side === side);
  const cell = (key, side) => api.HPColorsV3Settings.slots.find(slot => slot.setting === key && slot.side === side).slot;
  const bundle = () => plain(api.HPColorsV3Store.getBundle());
  return { ...m, find, fire, row, cell, bundle, store: () => api.HPColorsV3Store };
}
const pooled = (settings, [key, side]) => settings.side[side][key];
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
  m.store().replaceBundle({ ...m.bundle(), heroPresets: { ...unknown } });
  m.store().applyPreset(m.bundle().presets[0]);
  assert.equal(m.bundle().sourceWasMapped, false);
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

// Conditions are read from the menu's own draft controls, so an edit goes through the same commit as a player's.
function setCondition(m, rng, key, side) {
  const row = m.row(key, side);
  m.fire(row.conditionId);
  if (!m.find('HPColorsConditionDialog').BHasClass('Open')) return; // greyed row
  if (rng.chance(0.25) && m.find('HPColorsConditionRemoveButton').enabled) { m.fire('HPColorsConditionRemoveButton'); }
  else {
    const slot = 'HPColorsConditionSlot' + (1 + rng.int(4));
    for (let i = 1 + rng.int(3); i > 0; i--) m.fire(slot);
    if (row.type === 'color') { m.find('HPColorsConditionHex').text = value(rng, row); m.fire('HPColorsConditionHex', 'ontextentrysubmit'); }
    else if (row.type === 'number') { m.find('HPColorsConditionNumberEntry').text = String(value(rng, row)); m.fire('HPColorsConditionNumberEntry', 'ontextentrysubmit'); }
    else m.fire('HPColorsConditionBooleanToggle');
    if (m.find('HPColorsConditionApplyButton').enabled) m.fire('HPColorsConditionApplyButton');
  }
  if (m.find('HPColorsConditionDialog').BHasClass('Open')) m.fire('HPColorsConditionCancelButton');
}
function setting(m, rng, key, side) {
  const row = m.row(key, side);
  const id = row.type === 'color' ? row.hexId : row.entryId;
  m.find(id).text = String(value(rng, row));
  m.fire(id, 'ontextentrysubmit');
}
function importSettings(m, rng) {
  const settings = plain(contract.defaults), rules = {};
  for (const [key, side] of POOL) {
    if (rng.chance(0.4)) settings.side[side][key] = value(rng, m.row(key, side));
    if (rng.chance(0.3)) rules[m.cell(key, side)] = { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: value(rng, m.row(key, side)) };
  }
  const code = m.harness.$.HPColorsV3Sharing.exportSettingsCode(settings, rules);
  assert.equal(code.ok, true, code.message);
  m.find('HPColorsSettingsCodeEntry').text = code.code;
  m.fire('HPColorsSettingsImportButton');
  return { settings, rules };
}

property('one writer alone never reaches CONFLICT and every edit, made before or after the load, is saved', 3000, 8, rng => {
  // The older save: values and conditions on some of the pool's cells.
  const row = (key, side) => controls.get(side + '/' + key), cell = (key, side) => slots.find(slot => slot.setting === key && slot.side === side).slot;
  const saved = { settings: plain(contract.defaults), presets: [], heroPresets: { hero_inferno: 'baked_default' } };
  const rules = {};
  for (const [key, side] of POOL) {
    if (key !== 'barVisible' && rng.chance(0.5)) saved.settings.side[side][key] = value(rng, row(key, side));
    if (rng.chance(0.5)) rules[cell(key, side)] = { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: value(rng, row(key, side)) };
  }
  if (Object.keys(rules).length) saved.rules = rules;
  const disk = profile(rng.chance(0.15) ? {} : { [CURRENT]: codec.encodeRecord(saved) });
  const stored = disk.disk.has(CURRENT);

  // What the save must hold: the stored values, under every cell the player touched.
  const expected = { settings: plain((stored ? saved : { settings: contract.defaults }).settings), rules: plain(stored && saved.rules || {}) };
  const log = [];
  const slow = () => ({ navLatencySec: rng.pick([0.5, 2, 6, 12]), deadUntilSec: rng.chance(0.2) ? 45 : 0 });
  let m = session(disk, slow()), page = m.page;
  const check = step => assert.doesNotMatch(m.status(), /CONFLICT/, step + ' after ' + log.join(', '));

  const act = () => {
    const [key, side] = rng.pick(POOL);
    const kind = key === 'barVisible' ? 'condition' : rng.pick(['setting', 'setting', 'condition', 'condition', 'import']);
    const before = { settings: m.settings(), rules: m.bundle().rules || {} };
    log.push(kind + ' ' + side + '.' + key);
    if (kind === 'import') {
      const imported = importSettings(m, rng);
      expected.settings = imported.settings; expected.rules = plain(imported.rules);
      return;
    }
    if (kind === 'setting') setting(m, rng, key, side); else setCondition(m, rng, key, side);
    const after = { settings: m.settings(), rules: m.bundle().rules || {} };
    for (const at of POOL) {
      if (pooled(after.settings, at) !== pooled(before.settings, at)) expected.settings.side[at[1]][at[0]] = pooled(after.settings, at);
      const id = m.cell(...at);
      if (JSON.stringify(after.rules[id]) === JSON.stringify(before.rules[id])) continue;
      if (after.rules[id]) expected.rules[id] = after.rules[id]; else delete expected.rules[id];
    }
  };
  const drain = () => {
    page.options.dropTitle = null;
    m.run(150000);
    check('drain');
  };

  for (let step = 10 + rng.int(14); step > 0; step--) {
    const turn = rng();
    if (turn < 0.6) act();
    else if (turn < 0.66) { log.push('reload scripts'); page = m.reload(slow()); }
    else if (turn < 0.72) { log.push('restart'); drain(); m = session(disk, slow()); page = m.page; }
    else if (turn < 0.78) {
      // Replies get lost for a while: the writer must not take its own commit for another writer's.
      log.push('lost replies');
      page.options.dropTitle = () => rng.chance(0.5);
    }
    const wait = rng.pick([0, 0, 100, 700, 3000, 9000, 20000]);
    if (wait) { log.push(wait + 'ms'); m.run(wait); }
    check('step');
  }
  drain();
  // A load that failed with nothing to save stays UNAVAILABLE; anything still unsaved shows in the checks below.
  assert.match(m.status(), /^(Saved|UNAVAILABLE$)/, log.join(', '));
  if (!disk.disk.has(CURRENT)) return; // nothing was ever edited on an empty profile
  const read = plain(codec.classifyRecord(disk.disk.get(CURRENT)).bundle);
  for (const at of POOL) assert.equal(pooled(read.settings, at), pooled(expected.settings, at), at.join(' ') + ' after ' + log.join(', '));
  assert.deepEqual(read.rules || {}, expected.rules, 'conditions after ' + log.join(', '));
  if (stored) assert.deepEqual(read.heroPresets, saved.heroPresets);
});

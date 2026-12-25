'use strict';
// The real Escape menu over the real hosted page: transport defects, menu save controls and budgets. What survives
// two writers, reinclusions, outages and imports is in the storage-*.property.test.js files.
const assert = require('node:assert/strict');
const test = require('node:test');
const { profile, launch, CURRENT, PREVIOUS } = require('./storage-fixture');
const { loadLayout } = require('./boot-layout');

const clone = value => JSON.parse(JSON.stringify(value));
const find = (f, id) => { const panel = f.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
const press = (f, id) => find(f, id).events.onactivate();
const paste = (f, kind, code) => { find(f, 'HPColors' + kind + 'CodeEntry').text = code; press(f, 'HPColors' + kind + 'ImportButton'); };
const store = f => f.harness.$.HPColorsV3Store;
const saved = (f, p) => f.codec.classifyRecord(p.disk.get(CURRENT)).bundle;
const low = (f, p) => saved(f, p).settings.side.enemy.barColorLow;
// The first lost reply of a kind: an acknowledgement or a read.
const dropFirst = text => { let dropped = false; return title => !dropped && title.includes(text) && (dropped = true); };
const persistence = (f, onStatus = () => {}) => {
  const controller = f.harness.$.HPColorsV3Persistence.create({
    bridge: f.harness.$.HPColorsV3StorageFactory.create({ panel: find(f, 'HPColorsV3StorePanel') }), onLoad() {}, onStatus });
  controller.start(); f.run(2000);
  return controller;
};
const manyPresets = (f, color) => {
  const settings = clone(f.settings()); settings.side.enemy.barColorLow = color;
  return { settings, presets: Array.from({ length: 40 }, (_, i) => ({ id: String(i), name: '雪'.repeat(30), settings: f.settings() })) };
};

test('real menu edits persist to v3 keys across disk-backed restarts and rotate previous', t => {
  const baseline = launch(profile()); baseline.run(2000);
  const p = profile({ [CURRENT]: baseline.codec.encodeRecord({ settings: baseline.settings(), presets: [] }),
    'hantu.hpcolors.v2/state': 'v2-data', 'hantu.hpcolors.v2/state.prev': 'v2-backup', qollock_settings: 'keep' });
  const first = launch(p, { navLatencySec: 3 }); first.run(2000);
  assert.equal(first.status(), 'LOADING');
  first.run(2000);
  assert.equal(first.status(), 'Saved'); first.edit('#112233');
  assert.equal(first.status(), 'SAVING'); first.run(3000); assert.equal(first.status(), 'Saved');
  const original = p.disk.get(CURRENT);
  const second = launch(p); second.run(2000);
  assert.equal(second.settings().side.enemy.barColorLow, '#112233');
  second.edit('#445566'); second.run(3000);
  assert.equal(p.disk.get(PREVIOUS), original);
  const third = launch(p); third.run(2000); assert.equal(third.settings().side.enemy.barColorLow, '#445566');
  assert.deepEqual(['hantu.hpcolors.v2/state', 'hantu.hpcolors.v2/state.prev', 'qollock_settings'].map(key => p.disk.get(key)), ['v2-data', 'v2-backup', 'keep']);
  for (const fixture of [first, second, third]) assert.ok(fixture.page.requests.every(r => r.o !== 'w' || r.k === CURRENT) && !fixture.page.requests.some(r => /v2/.test(r.k)));
  if (process.env.HPV3_DEBUG === '1') {
    for (const event of ['[HPV3] store read part', '[HPV3] store write part', '[HPV3] save Saved']) assert.ok(first.harness.logs.some(line => line.startsWith(event)), event);
  } else {
    t.diagnostic('debug log assertions not run: HPV3_DEBUG is not 1 (release and staged runs strip the log lines); asserting silence instead');
    assert.deepEqual(first.harness.logs, []);
  }
});

test('a page that cannot be trusted or read fails closed: UNAVAILABLE, nothing written', () => {
  for (const [label, options, reads] of [
    ['no vkeys', { noVkeys: true }, 0], ['no compare-at-commit', { capabilities: ['vkeys'] }, 0], ['offline', { commit: false }, 0],
    ['wrong protocol', { protocolVersion: 2 }, 0], ['untrusted page', { readyHref: 'https://evil.invalid/' }, 0],
    ['stale hello id', { mutateReply(message) { if (message.o === 'ready') message.i = 'stale'; } }, 0],
    ['failed reads', { dropTitle: title => title.includes('"o":"r"') }],
  ]) {
    const p = profile(), f = launch(p, options); f.edit('#010203'); f.run(40000);
    assert.equal(f.status(), 'UNAVAILABLE', label); assert.equal(f.page.writes, 0, label); assert.equal(p.disk.has(CURRENT), false, label);
    if (reads === 0) assert.equal(f.page.reads, 0, label);
  }
  // Without its reply handlers the store gives up at once, not after the ready timeout.
  const f = launch(profile(), { boot() {
    const boot = loadLayout('hud_escape_menu.xml'), register = boot.harness.$.RegisterEventHandler;
    boot.harness.$.RegisterEventHandler = (name, ...rest) => { if (name === 'HTMLTitle') throw new Error('engine'); return register(name, ...rest); };
    return boot;
  } });
  f.run(2000);
  assert.equal(f.status(), 'UNAVAILABLE', 'registration failed');
});

test('a write whose reply is unusable is retried a few times, never reported saved, and keeps the current record', () => {
  const seed = launch(profile()); seed.run(2000);
  const original = seed.codec.encodeRecord({ settings: seed.settings(), presets: [] });
  for (const [label, options] of [
    ['stale request id', { mutateReply(message) { if (message.o === 'w') message.i = 'stale'; } }],
    ['wrong chunk count', { mutateReply(message) { if (message.o === 'w') message.n += 1; } }],
    ['negative acknowledgement', { mutateReply(message) { if (message.o === 'w') message.ok = false; } }],
    ['quota', { quotaChars: 1 }],
  ]) {
    const p = profile({ [CURRENT]: original }), f = launch(p, options); f.run(2000); f.edit('#445566'); f.run(40000);
    assert.equal(f.status(), 'UNAVAILABLE', label); assert.ok(f.page.writes > 1 && f.page.writes <= 4, label + ': ' + f.page.writes);
    if (label === 'quota') assert.equal(p.disk.get(CURRENT), original);
  }
});

test('a lost navigation is asked again, and a blank page event does not prove readiness', () => {
  const f = launch(profile(), { deadUntilSec: 6, blankAtSec: 1 });
  f.run(12000); f.edit('#654321'); f.run(3000);
  assert.equal(f.status(), 'Saved'); assert.ok(f.page.urls.length >= 2);
});

test('a lost read reply is asked once more; stale duplicate replies cannot advance chunks', () => {
  const p = profile(), f = launch(p, { echoLatencySec: null, duplicateReplies: true, dropTitle: dropFirst('"o":"r"') });
  f.run(8000); f.edit('#654321'); f.run(3000);
  assert.equal(f.status(), 'Saved'); assert.equal(low(f, p), '#654321');
  assert.ok(f.page.reads >= 3, 'the current read is retried under a fresh id');
});

test('a later edit supersedes a multi-chunk write in flight, and both commits rotate', () => {
  const p = profile(), f = launch(p, { replyLatencySec: 0.3, echoLatencySec: null }); f.run(3000);
  store(f).replaceBundle(manyPresets(f, '#112233')); f.run(900);
  assert.equal(p.disk.has(CURRENT), false, 'the first write is still in flight');
  f.edit('#445566'); f.run(15000);
  assert.equal(low(f, p), '#445566');
  assert.equal(f.codec.classifyRecord(p.disk.get(PREVIOUS)).bundle.settings.side.enemy.barColorLow, '#112233');
});

test('a newer record in either slot closes writing; a newer current never falls back to the older backup', () => {
  const seed = launch(profile()); seed.run(2000);
  const payload = Buffer.from(JSON.stringify({ v: seed.harness.$.HPColorsV3Settings.recordVersion + 1, k: 'future-format' })).toString('base64url');
  const newer = `HPV2S1.${seed.codec.checksum(payload)}.${payload}`, older = seed.codec.encodeRecord({ settings: seed.settings(), presets: [] });
  for (const [current, previous] of [[newer, older], ['corrupt', newer]]) {
    const p = profile({ [CURRENT]: current, [PREVIOUS]: previous }), f = launch(p); f.run(2000); f.edit('#654321'); f.run(5000);
    assert.equal(f.status(), 'Save from a newer version'); assert.equal(f.page.writes, 0);
    assert.deepEqual([p.disk.get(CURRENT), p.disk.get(PREVIOUS)], [current, previous]);
  }
});

test('a disposed controller cancels its pending save', () => {
  const f = launch(profile()); f.run(2000);
  const controller = persistence(f);
  controller.change({ settings: f.settings(), presets: [] }); controller.dispose(); f.run(10000);
  assert.equal(f.page.writes, 0);
});

test('a bundle the save cannot hold leaves the previous pending bundle to be written', () => {
  const p = profile(), f = launch(p); f.run(2000);
  let status = '';
  const controller = persistence(f, text => { status = text; });
  const valid = { settings: clone(f.settings()), presets: [] }; valid.settings.side.enemy.barColorLow = '#123456';
  controller.change(valid);
  controller.change({ settings: valid.settings, presets: [{ id: 'bad', settings: valid.settings }] }, 'bundle');
  assert.match(status, /preset|names|settings/i); f.run(3000);
  assert.equal(low(f, p), '#123456');
});

test('unreadable records are replaced only after the two-step reset', () => {
  const p = profile({ [CURRENT]: 'bad', [PREVIOUS]: 'also bad' }), f = launch(p); f.run(2000); f.edit('#123456');
  press(f, 'HPColorsResetSaveButton'); f.run(2000);
  assert.equal(f.page.writes, 0);
  press(f, 'HPColorsResetSaveConfirmButton'); f.run(5000);
  assert.equal(f.status(), 'Saved'); assert.equal(low(f, p), '#123456');
});

test('two additions that together pass 128 presets are refused until one is taken back', () => {
  const seed = launch(profile()); seed.run(2000);
  const full = { settings: seed.settings(), presets: Array.from({ length: 127 }, (_, i) => ({ id: 'p' + i, name: 'p' + i, settings: seed.settings() })) };
  const p = profile({ [CURRENT]: seed.codec.encodeRecord(full) }), f = launch(p); f.run(2500);
  const add = (bundle, id) => ({ ...bundle, presets: [...bundle.presets, { id, name: id, settings: bundle.settings }] });
  const mine = add(store(f).getBundle(), 'local'), theirs = f.codec.encodeRecord(add(saved(f, p), 'remote'));
  store(f).replaceBundle(mine); p.disk.set(CURRENT, theirs); f.run(5000);
  assert.match(f.status(), /preset limits; export your draft/);
  assert.equal(p.disk.get(CURRENT), theirs);
  assert.equal(store(f).getBundle().presets.at(-1).id, 'local');
  mine.presets.pop(); store(f).replaceBundle(mine); f.run(5000);
  assert.equal(f.status(), 'Saved; merged a change saved elsewhere');
  assert.equal(saved(f, p).presets.length, 128);
  assert.equal(saved(f, p).presets.at(-1).id, 'remote');
});

// User report 2026-10-17: this settings code pasted into PRESET / BUNDLE CODE was refused.
test('the reported settings code imports from the bundle box, saves, and Undo restores', () => {
  const code = 'HPC3.1c943aec.eyJ2IjoxMywiayI6InNldHRpbmdzIiwiZCI6WzYsdHJ1ZSw0OSwiY3VzdG9tIiw1NSwiI0ZGRkZGRiIsNjksdHJ1ZSw3MSwiI0ZGRkZGRiIsMTA0LHRydWUsMTA1LCIjRjVGRjAwIiwxNjAsZmFsc2UsMTY3LGZhbHNlLDE3MCxmYWxzZSwxNzMsZmFsc2VdfQ';
  const p = profile(), f = launch(p); f.run(2000);
  const before = JSON.stringify(f.settings());
  assert.equal(f.settings().shared.damageShakeEnabled, true);
  paste(f, 'Bundle', code);
  assert.equal(find(f, 'HPColorsCodeStatus').text, 'Settings code imported.');
  assert.equal(f.settings().shared.damageShakeEnabled, false);
  press(f, 'HPColorsUndoButton');
  assert.equal(JSON.stringify(f.settings()), before);
  paste(f, 'Bundle', code); f.run(5000);
  const restarted = launch(p); restarted.run(2000);
  assert.equal(restarted.settings().shared.damageShakeEnabled, false);
});

test('each COPY button gives a code its IMPORT takes; an oversize bundle leaves the entry alone', () => {
  const p = profile(), f = launch(p); f.run(2000);
  f.edit('#112233'); press(f, 'HPColorsSettingsCopyButton');
  const code = find(f, 'HPColorsSettingsCodeEntry').text;
  f.edit('#AABBCC'); paste(f, 'Settings', code);
  assert.equal(f.settings().side.enemy.barColorLow, '#112233');
  press(f, 'HPColorsBundleCopyButton');
  assert.ok(find(f, 'HPColorsBundleCodeEntry').text.startsWith('HPC3.'));
  p.disk.set(CURRENT, f.codec.encodeRecord({ settings: f.settings(), presets: Array.from({ length: 32 }, (_, i) => ({ id: String(i), name: 'x'.repeat(1000), settings: f.settings() })) }));
  const full = launch(p); full.run(4000);
  find(full, 'HPColorsBundleCodeEntry').text = 'keep existing text';
  press(full, 'HPColorsBundleCopyButton');
  assert.equal(find(full, 'HPColorsBundleCodeEntry').text, 'keep existing text');
  assert.match(find(full, 'HPColorsCodeStatus').text, /32,768|fewer/);
});

test('preset names, order and the default preset survive restarts and a bundle import', () => {
  const p = profile(), first = launch(p); first.run(2000);
  const presets = require('./preset-controls').presetControls(id => find(first, id), id => press(first, id));
  const save = name => { find(first, 'HPColorsPresetNameEntry').text = name; press(first, 'HPColorsPresetSaveButton'); };
  save('First'); first.edit('#112233'); save('Second');
  presets.select(0).text = '  Renamed  '; press(first, 'HPColorsPresetSelectedRenameButton');
  presets.preset(0, 'Down');
  press(first, 'HPColorsPresetRestoreButton');
  presets.select('baked_default').text = 'Stock look'; press(first, 'HPColorsPresetSelectedRenameButton');
  presets.preset('baked_default', 'Delete');
  press(first, 'HPColorsBundleCopyButton');
  const copied = first.harness.$.HPColorsV3Sharing.importBundleCode(find(first, 'HPColorsBundleCodeEntry').text);
  const shape = bundle => [Array.from(bundle.presets, preset => preset.name), bundle.bakedPresetNameOverrides.baked_default, Array.from(bundle.hiddenBakedPresetIds)];
  assert.deepEqual(shape(copied.bundle), [['Second', 'Renamed'], 'Stock look', ['baked_default']]);
  first.run(5000); assert.equal(first.status(), 'Saved');
  const labels = f => find(f, 'HPColorsPresetList').FindChildrenWithClassTraverse('HPC3PresetTileName').map(label => label.text);
  const second = launch(p); second.run(2000);
  assert.deepEqual(labels(second), ['Stock look', 'Second', 'Renamed']);
  assert.equal(find(second, 'HPColorsPresetDefault').BHasClass('HPC3Hidden'), true);
  assert.equal(find(second, 'HPColorsPresetDefaultNameLabel').text, 'Stock look');
  const incoming = store(second).getBundle();
  incoming.presets[0].name = 'Imported without changing settings';
  paste(second, 'Bundle', second.harness.$.HPColorsV3Sharing.exportBundleCode(incoming).code); second.run(5000);
  const third = launch(p); third.run(2000);
  assert.deepEqual(labels(third), ['Stock look', 'Second', 'Renamed', 'Imported without changing settings', 'Renamed']);
});

test('saving a preset waits for the load and refuses a nearly full save with a visible message', () => {
  const p = profile(), seed = launch(p); seed.run(2000);
  const bundle = { settings: seed.settings(), presets: [], retained: '' };
  // Padding that leaves less room than one preset needs (base64 grows by 4/3).
  bundle.retained = 'x'.repeat(Math.floor((191940 - seed.codec.encodeRecord(bundle).length) * 3 / 4));
  const original = seed.codec.encodeRecord(bundle); p.disk.set(CURRENT, original);
  assert.ok(original.length > 191800 && original.length <= 192000, String(original.length));
  const f = launch(p, { navLatencySec: 3, replyLatencySec: 0.01, echoLatencySec: null });
  press(f, 'HPColorsPresetSaveButton');
  assert.match(find(f, 'HPColorsPresetStatus').text, /load/i);
  f.run(5000); // more than 60 chunks to read after the delayed navigation
  assert.equal(store(f).isHydrated(), true);
  press(f, 'HPColorsPresetSaveButton');
  assert.match(find(f, 'HPColorsPresetStatus').text, /192,000/);
  assert.equal(store(f).getBundle().presets.length, 0);
  f.run(5000);
  assert.equal(f.page.writes, 0); assert.equal(p.disk.get(CURRENT), original);
});

// Perf pass: a save of a 30-preset library used to deep-copy and stringify the whole bundle ~185 times.
test('saving a 30-preset library keeps JSON text work bounded', t => {
  const p = profile(), f = launch(p); f.run(5000);
  const defaults = clone(f.harness.$.HPColorsV3Settings.defaults);
  const presets = Array.from({ length: 30 }, (_, i) => {
    const settings = clone(defaults);
    settings.side.enemy.barColorLow = '#' + (0x100000 + i * 4099).toString(16).slice(0, 6).padStart(6, '0');
    settings.shared.lowThreshold = 10 + (i % 30); settings.side.ally.barWidth = 100 + (i % 40);
    return { id: 'P' + i, name: 'Preset ' + i, settings };
  });
  store(f).replaceBundle({ settings: defaults, presets, heroPresets: { hero_inferno: 'P1' }, heroDefault: 'P2' });
  f.run(8000);
  const stringify = JSON.stringify, parse = JSON.parse; let calls = 0, chars = 0, parses = 0, parsed = 0;
  JSON.stringify = function (...args) { const out = stringify.apply(this, args); calls++; chars += typeof out === 'string' ? out.length : 0; return out; };
  JSON.parse = function (text, ...rest) { parses++; parsed += String(text).length; return parse.call(this, text, ...rest); };
  try { f.edit('#123456'); f.run(8000); } finally { JSON.stringify = stringify; JSON.parse = parse; }
  t.diagnostic('save of 30 presets: stringify ' + calls + ' calls / ' + chars + ' chars, parse ' + parses + ' calls / ' + parsed + ' chars');
  assert.ok(calls <= 9, 'stringify calls per save: ' + calls);
  // Record v24 adds the Whole HP position keys to every published settings message (31429 measured with the unit ones).
  assert.ok(chars <= 31600, 'stringified characters per save: ' + chars);
  assert.ok(parses <= 5 && parsed <= 5700, 'parse calls / characters per save: ' + parses + ' / ' + parsed);
  assert.equal(saved(f, p).presets.length, 30);
});

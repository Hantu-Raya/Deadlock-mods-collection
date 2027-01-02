'use strict';
// Facts of the wire format. What the codec does with arbitrary input is in storage-codec.property.test.js, and record
// upgrades from every version are in record-upgrade.property.test.js.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot } = require('./boot-layout');
function boot() {
  const harness = createPanoramaHarness();
  const context = createVmContext(harness);
  for (const file of ['settings', 'codec']) runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context);
  return { codec: harness.$.HPColorsV3Codec, sharing: harness.$.HPColorsV3Sharing,
    settings: JSON.parse(JSON.stringify(harness.$.HPColorsV3Settings.defaults)), contract: harness.$.HPColorsV3Settings };
}
const plain = value => JSON.parse(JSON.stringify(value));
function frame(codec, body, tag = 'HPC3') {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${tag}.${codec.checksum(payload)}.${payload}`;
}
const raw = code => JSON.parse(Buffer.from(code.split('.')[2], 'base64url').toString());

test('settings and durable records use the same versioned, sparse, flat slots', () => {
  const { codec, sharing, settings, contract } = boot();
  assert.deepEqual(raw(sharing.exportSettingsCode(settings).code), { v: contract.recordVersion, k: 'settings', d: [] });
  settings.side.enemy.barColorLow = '#123456'; settings.side.ally.barColorEnabled = true;
  settings.shared.lowThreshold = 0; settings.shared.highThreshold = 100;
  const code = sharing.exportSettingsCode(settings);
  assert.deepEqual(raw(code.code).d, [1, true, 3, '#123456', 7, 0, 8, 100]);
  assert.deepEqual(plain(sharing.importSettingsCode(code.code).settings), settings);
  const save = codec.encodeRecord({ settings, presets: [] });
  assert.ok(save.startsWith('HPV2S1.'));
  assert.deepEqual(plain(codec.classifyRecord(save).bundle.settings), settings);
});

// Slot ids are permanent: a saved or shared code names them. [slot, key, default] by the version that added them.
const SLOTS = [
  [13, [167, 'criticalIndicatorVisible', true], [168, 'criticalOffsetX', 0], [169, 'criticalOffsetY', 0], [170, 'assassinateIndicatorVisible', true],
    [171, 'assassinateOffsetX', 0], [172, 'assassinateOffsetY', 0], [173, 'unkillableIndicatorVisible', true], [174, 'unkillableOffsetX', 0], [175, 'unkillableOffsetY', 0]],
  [14, [176, 'teamAmberColor', '#E7B659'], [177, 'teamSapphireColor', '#5B79E6'], [178, 'enemyHpTextTeamHigh', false], [180, 'allyStaminaColorEnabled', false],
    [181, 'allyStaminaColor', '#FD4949'], [186, 'allyStaminaShape', 'arrow'], [187, 'enemyStaminaColorMode', 'custom'], [190, 'allyStaminaLowThreshold', 0], [192, 'allyStaminaLowColor', '#FFE55B']],
  [16, [196, 'enemyNameColorMode', 'custom'], [197, 'allyNameColorMode', 'custom']],
  [17, [199, 'neutralHpTextMode', 'default'], [200, 'neutralHpPositionEnabled', false], [201, 'neutralHpOffsetX', 0], [202, 'neutralHpOffsetY', 0], [203, 'neutralHpTilt', -3]],
  [18, [204, 'objectiveHpTextMode', 'default'], [205, 'objectiveHpPositionEnabled', false], [206, 'objectiveHpOffsetX', 0], [207, 'objectiveHpOffsetY', 0], [208, 'objectiveHpTilt', -3]],
  [19, [209, 'killBountyEnabled', false], [210, 'killBountyOffsetX', 0], [211, 'killBountyOffsetY', 0]],
  [20, [212, 'enemyBarDeferredColor', '#E87F3D'], [213, 'allyBarDeferredColor', '#E87F3D']],
  [21, [214, 'killBountySize', 17], [215, 'killBountyTilt', 0]],
  [22, [216, 'enemyHpTextFormat', 'number'], [217, 'allyHpTextFormat', 'number']],
  [23, ...['Fixation', 'Malice', 'Screwjab', 'DjinnsMark', 'SerratedKnives', 'Barrage', 'PulseGrenade', 'ArcticBeam']
    .map((name, i) => [218 + i, 'statusScale' + name, 100])],
  [24, [226, 'enemyHpPositionX', 0], [227, 'allyHpPositionX', 0], [228, 'enemyHpPositionY', 0], [229, 'allyHpPositionY', 0]],
  [25, [234, 'neutralColorMode', 'single'], [237, 'smallCampOwn', false], [241, 'smallCampLineOpacity', 100], [252, 'enemyGuardianOwn', false], [291, 'allyShrineLineOpacity', 100]],
  [26, [292, 'enemyHpType', 'horizontal'], [293, 'allyHpType', 'horizontal'], [294, 'enemyBarSide', 'left'], [295, 'allyBarSide', 'left'],
    [298, 'enemyVerticalThickness', 14.4], [299, 'allyVerticalThickness', 14.4],
    [300, 'enemyVerticalGap', 6], [301, 'allyVerticalGap', 6], [302, 'enemyVerticalOffsetY', 0], [303, 'allyVerticalOffsetY', 0],
    [304, 'enemyVerticalStatusSize', 65], [305, 'allyVerticalStatusSize', 65], [306, 'enemyVerticalNameSize', 14], [307, 'allyVerticalNameSize', 14],
    [308, 'enemyVerticalNameOffsetY', 0], [309, 'allyVerticalNameOffsetY', 0], [310, 'enemyVerticalHpTextSize', 14.5], [311, 'allyVerticalHpTextSize', 14.5],
    [312, 'enemyVerticalHpTextOffsetX', 0], [313, 'allyVerticalHpTextOffsetX', 0], [314, 'enemyVerticalHpTextOffsetY', 0], [315, 'allyVerticalHpTextOffsetY', 0]],
  [27, [316, 'enemyVerticalBarLength', 55], [317, 'allyVerticalBarLength', 55], [318, 'enemyVerticalLengthByHero', false], [319, 'allyVerticalLengthByHero', false]],
  [32, [342, 'enemyStaminaTilt', 0], [343, 'allyStaminaTilt', 0]],
  [33, [344, 'enemyVerticalStatusLayout', 'line'], [345, 'allyVerticalStatusLayout', 'line']],
];
test('record v13 to v33: each pinned slot keeps its id, key and default', () => {
  const { codec, contract } = boot();
  for (const [version, ...slots] of SLOTS) {
    assert.ok(contract.recordVersion >= version);
    for (const [id, key, value] of slots) {
      const slot = contract.slots.find(each => each.slot === id);
      assert.deepEqual([slot?.key, slot && codec.valuesOf(contract.defaults, slot)[slot.setting]], [key, value], 'slot ' + id);
      assert.ok(contract.slotAdditions.some(change => change.version === version && Array.from(change.slots).includes(id)), `slot ${id} belongs to v${version}`);
    }
  }
});

// 2026-10-28/29: "Low color on empty charges" (193/194), Customize NPCs (152/153) and a test build's camp look (198)
// were removed; 2026-12-28 the vertical bar's length in percent of the hero (296/297). Retired slots are skipped on read (not newer, not refused), conditions included, and never written.
test('retired slots are dropped on read and never written', () => {
  const { codec, sharing, contract } = boot();
  assert.deepEqual(Array.from(contract.retiredSlots), [193, 194, 152, 153, 198, 296, 297]);
  assert.equal(contract.slots.some(slot => contract.retiredSlots.includes(slot.slot)), false);
  const imported = sharing.importSettingsCode(frame(codec, { v: 14, k: 'settings', d: [189, 1, 193, false, 194, true, 152, true, 198, 'color'], c: [193, 1, 1, true, 189, 2, 2, 3] }));
  assert.ok(imported.ok, imported.message);
  assert.equal(imported.newer, false, 'a retired slot is not newer data');
  assert.deepEqual(Object.keys(plain(imported.rules)), ['189']);
  assert.deepEqual(raw(sharing.exportSettingsCode(imported.settings).code).d, [189, 1]);
});

test('newer settings reject only the incompatible known values, thresholds included', () => {
  const { codec } = boot();
  const d = [[2, 'future mode'], [3, '#112233'], [7, 90], [8, 20]];
  const saved = codec.classifyRecord(frame(codec, { v: 2, k: 'bundle', d, p: [{ id: 'one', name: 'One', d: d.slice(0, 2) }] }, 'HPV2S1'));
  assert.equal(saved.kind, 'newer');
  assert.equal(saved.bundle.settings.side.enemy.barColorLow, '#112233');
  assert.equal(saved.bundle.settings.side.enemy.barColorMode, 'gradient');
  assert.equal(saved.bundle.presets[0].settings.side.enemy.barColorLow, '#112233');
  assert.ok(saved.bundle.settings.shared.lowThreshold < saved.bundle.settings.shared.highThreshold);
});

test('upgrade hook applies ordered absent-slot old defaults before validation', () => {
  const { codec } = boot();
  const upgraded = codec.upgrade({ v: 1, k: 'settings', d: [] }, 3, {
    2: record => { record.d.push([3, '#101010']); return record; },
    3: record => { record.d.push([7, 0]); return record; },
  });
  assert.equal(upgraded.v, 3);
  assert.deepEqual(plain(upgraded.d), [[3, '#101010'], [7, 0]]);
  assert.throws(() => codec.upgrade({ v: 1, d: [] }, 2, {}), /upgrade/i);
});

test('changed-default slots are explicit forever, including preset diffs, without an old baseline', () => {
  const newer = boot(), old = boot();
  newer.contract.recordVersion = old.contract.recordVersion + 1;
  newer.contract.defaultChanges = [{ version: newer.contract.recordVersion, slots: [3] }];
  newer.contract.defaults.side.enemy.barColorLow = '#112233';
  const settings = plain(newer.contract.defaults);
  const code = newer.sharing.exportSettingsCode(settings);
  assert.deepEqual(raw(code.code).d, [3, '#112233']);
  const imported = old.sharing.importSettingsCode(code.code);
  assert.equal(imported.settings.side.enemy.barColorLow, '#112233');
  assert.match(imported.message, /settings may differ/);
  const saved = raw(newer.codec.encodeRecord({ settings, presets: [{ id: 'one', name: 'One', settings }] }));
  assert.deepEqual([saved.d, saved.p[0].d], [[3, '#112233'], [3, '#112233']]);
  newer.contract.recordVersion++;
  assert.deepEqual(raw(newer.sharing.exportSettingsCode(settings).code).d, [3, '#112233']);
});

test('record limits are frozen, and an export over them fails visibly rather than truncates', () => {
  const { codec, sharing, settings, contract } = boot();
  assert.ok(Object.isFrozen(codec.RECORD) && Object.isFrozen(codec.RECORD.slotRange) && Object.isFrozen(codec.RECORD.tierRange));
  assert.deepEqual(plain(codec.RECORD), { maxChars: 192000, settingsCodeChars: 8192, bundleCodeChars: 32768, maxPresets: 128, nameMax: 48,
    slotRange: [1, 4], tierRange: [1, 3], reservedPresetId: 'baked_default', compactFromVersion: 6 });
  for (const slot of contract.slots) assert.equal(codec.valuesOf(settings, slot), slot.side === 'shared' ? settings.shared : settings.side[slot.side]);
  const big = { settings, presets: Array.from({ length: 128 }, (_, i) => ({ id: String(i), name: 'x'.repeat(300), settings })) };
  const result = sharing.exportBundleCode(big);
  assert.equal(result.ok, false);
  assert.match(result.message, /32,768|fewer/i);
  big.presets.push({ id: '129', name: 'one more', settings });
  assert.match(sharing.exportBundleCode(big).message, /128/);
});

test('the reserved preset id is refused in a save and becomes a fresh id on import that no incoming preset has', () => {
  const { codec, sharing, settings } = boot();
  assert.throws(() => codec.encodeRecord({ settings, presets: [{ id: 'baked_default', name: 'Copy', settings }] }), /reserved/i);
  const copy = id => sharing.importBundleCode(sharing.exportBundleCode({ settings, presets: id }).code).bundle.presets;
  const first = copy([{ id: 'baked_default', name: 'Copy', settings }])[0];
  const again = copy([{ id: 'baked_default', name: 'Copy again', settings }, first]);
  assert.deepEqual([again[1].id, again[0].id === first.id, again[0].id === 'baked_default'], [first.id, false, false]);
});

test('exports snap step-grid floating-point noise; a snapped threshold collision fails whole', () => {
  const { codec, sharing, settings } = boot();
  settings.side.enemy.killMarkerWidth = 0.1 * 3;
  settings.shared.pickupOffsetX = 17.000000000000004;
  const exported = sharing.exportSettingsCode(settings);
  const imported = sharing.importSettingsCode(exported.code).settings;
  const restored = codec.classifyRecord(codec.encodeRecord({ settings, presets: [{ id: 'one', name: 'One', settings }] })).bundle.presets[0].settings;
  for (const each of [imported, restored]) assert.deepEqual([each.side.enemy.killMarkerWidth, each.shared.pickupOffsetX], [0.3, 17]);
  assert.equal(raw(exported.code).d.includes(93), false, 'default-width noise does not take a slot');
  settings.shared.lowThreshold = 64.999999999999; settings.shared.highThreshold = 65;
  assert.equal(sharing.exportSettingsCode(settings).ok, false);
  assert.throws(() => codec.encodeRecord({ settings, presets: [] }), /Invalid settings/);
  assert.equal(settings.shared.lowThreshold, 64.999999999999, 'validation never mutates the caller');
});

// The text-free structural copy recurses; very deep metadata must behave as the JSON round trip does.
test('deeply nested unknown bundle metadata encodes, and past the engine stack throws RangeError', () => {
  const { codec, settings } = boot();
  const nest = n => { let d = null; for (let i = 0; i < n; i++) d = { a: d }; return d; };
  const record = n => codec.encodeRecord({ settings, presets: [], zzDeep: nest(n) });
  assert.equal(codec.classifyRecord(record(1000)).bundle.zzDeep.a.a.a !== undefined, true);
  for (const n of [4000, 50000]) assert.throws(() => record(n), RangeError, 'depth ' + n);
});

test('the worst textual value of every shipped slot still fits one settings code', () => {
  const { contract, sharing, settings } = boot();
  const longest = texts => texts.reduce((a, b) => Buffer.byteLength(b) > Buffer.byteLength(a) ? b : a, '');
  const valueText = row => row.type === 'boolean' ? 'false' : row.type === 'color' ? '"#FFFFFF"'
    : row.type === 'enum' ? longest(row.options.map(option => JSON.stringify(option.value)))
      : longest(Array.from({ length: Math.floor((row.bounds[1] - row.bounds[0]) / row.step + 1e-8) + 1 },
        (_, i) => JSON.stringify(Number((row.bounds[0] + i * row.step).toFixed((String(row.step).split('.')[1] || '').length)))));
  const entries = contract.slots.map(slot => slot.slot + ',' + valueText(contract.controls.find(row => row.side === slot.side && row.key === slot.setting)));
  const wire = '{"v":' + contract.recordVersion + ',"k":"settings","d":[' + entries.join(',') + ']}';
  const upper = 14 + Math.ceil(Buffer.byteLength(wire) / 3) * 4;
  assert.ok(upper <= 8192, 'worst-case shipped settings code bound: ' + upper);
  // A decimal slot whose longest text is not an endpoint encodes and round-trips.
  contract.controls.push({ key: 'decimalProbe', side: 'shared', type: 'number', bounds: [-100, 100], step: 0.1 });
  contract.slots.push({ slot: 999, setting: 'decimalProbe', side: 'shared', type: 'number' });
  contract.defaults.shared.decimalProbe = 0;
  settings.shared.decimalProbe = -99.9;
  assert.equal(sharing.importSettingsCode(sharing.exportSettingsCode(settings).code).settings.shared.decimalProbe, -99.9);
});

// A record that breaks one rule of the format is refused as a whole; the same record without the break reads.
test('every malformed version, rule or preset identity is refused', () => {
  const { codec, sharing, settings, contract } = boot();
  const cell = contract.slots.find(slot => slot.key === 'enemyBarColorLow').slot;
  const rule = { slot: 1, minTier: 1, value: '#123456' };
  const preset = (id, name) => ({ id, name, settings });
  const good = { settings, presets: [preset('a', 'A')], rules: { [cell]: rule } };
  assert.equal(codec.classifyRecord(codec.encodeRecord(good)).kind, 'valid');
  const broken = {
    'extra rule key': { ...good, rules: { [cell]: { ...rule, more: 1 } } },
    'rule cell not a number': { ...good, rules: { x: rule } },
    'rule of a cell no setting has': { ...good, rules: { 9999: rule } },
    'ability slot not whole': { ...good, rules: { [cell]: { ...rule, slot: 1.5 } } },
    'ability slot above range': { ...good, rules: { [cell]: { ...rule, slot: 5 } } },
    'tier not whole': { ...good, rules: { [cell]: { ...rule, minTier: 1.5 } } },
    'tier below range': { ...good, rules: { [cell]: { ...rule, minTier: 0 } } },
    'tier above range': { ...good, rules: { [cell]: { ...rule, minTier: 4 } } },
    'rule value of another type': { ...good, rules: { [cell]: { ...rule, value: true } } },
    'preset without id': { ...good, presets: [{ name: 'A', settings }] },
    'preset with an empty id': { ...good, presets: [preset('', 'A')] },
    'preset with a number id': { ...good, presets: [preset(7, 'A')] },
    'two presets with one id': { ...good, presets: [preset('a', 'A'), preset('a', 'B')] },
    'preset with a number name': { ...good, presets: [preset('a', 7)] },
  };
  for (const [name, bundle] of Object.entries(broken)) assert.throws(() => codec.encodeRecord(bundle), /Invalid/, name);
  const wire = () => ({ v: contract.recordVersion, k: 'bundle', d: [], p: [], c: [cell, 1, 1, '#123456'] });
  for (const [name, mutate] of Object.entries({
    'version zero': record => { record.v = 0; },
    'version not whole': record => { record.v = 1.5; },
    'version as text': record => { record.v = '24'; },
    'the same rule cell twice': record => { record.c.push(cell, 2, 2, '#654321'); },
    'a rule cut short': record => { record.c.pop(); },
  })) {
    const record = wire();
    assert.equal(codec.classifyRecord(frame(codec, record, 'HPV2S1')).kind, 'valid');
    mutate(record);
    assert.equal(codec.classifyRecord(frame(codec, record, 'HPV2S1')).kind, 'corrupt', name);
  }
  const code = { v: contract.recordVersion, k: 'settings', d: [], c: [cell, 1, 1, '#123456', cell, 2, 2, '#654321'] };
  assert.equal(sharing.importSettingsCode(frame(codec, code)).ok, false);
});

test('a newer record keeps a threshold pair that is only valid once both are applied', () => {
  const { codec, contract } = boot();
  const low = contract.slots.find(slot => slot.key === 'lowThreshold').slot;
  const high = contract.slots.find(slot => slot.key === 'highThreshold').slot;
  const read = codec.classifyRecord(frame(codec, { v: contract.recordVersion + 1, k: 'bundle', d: [low, 70, high, 80, 9999, 1], p: [] }, 'HPV2S1'));
  assert.equal(read.kind, 'newer');
  assert.deepEqual([read.bundle.settings.shared.lowThreshold, read.bundle.settings.shared.highThreshold], [70, 80]);
});

test('the copy used everywhere equals a JSON round trip', () => {
  const { codec } = boot();
  const value = { a: undefined, b: () => 1, c: [undefined, -0, NaN, Infinity, { d: null }], e: 'x', f: { g: undefined, h: 0 } };
  const copy = codec.clone(value);
  assert.deepEqual(plain(copy), JSON.parse(JSON.stringify(value)));
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(JSON.parse(JSON.stringify(value))).sort());
  assert.deepEqual(Object.keys(copy.f), ['h']);
});

test('record v29: a beta 14 save keeps its text centered; the growth of name and HP number is written only when changed, per side', () => {
  const { codec, sharing, settings } = boot();
  const old = sharing.importSettingsCode(frame(codec, { v: 28, k: 'settings', d: [292, 'vertical', 320, -80] }));
  const want = plain(settings);
  want.side.enemy.hpType = 'vertical'; want.side.enemy.verticalNameOffsetX = -80;
  assert.deepEqual([old.ok, old.newer, plain(old.settings)], [true, false, want]);
  assert.deepEqual(['enemy', 'ally'].flatMap(side => [want.side[side].verticalHpTextAlign, want.side[side].verticalNameAlign]), Array(4).fill('center'));
  assert.deepEqual(raw(sharing.exportSettingsCode(old.settings).code).d, [292, 'vertical', 320, -80]);
  const changed = plain(settings);
  changed.side.enemy.verticalHpTextAlign = 'right'; changed.side.ally.verticalNameAlign = 'left';
  const code = sharing.exportSettingsCode(changed).code;
  assert.deepEqual(raw(code).d, [322, 'right', 325, 'left']);
  assert.deepEqual(plain(sharing.importSettingsCode(code).settings), changed);
});

test('record v28: a beta 13 save keeps the name in the middle; its sideways offset is written only when changed, per side', () => {
  const { codec, sharing, settings } = boot();
  const old = sharing.importSettingsCode(frame(codec, { v: 27, k: 'settings', d: [292, 'vertical', 316, 70] }));
  const want = plain(settings);
  want.side.enemy.hpType = 'vertical'; want.side.enemy.verticalBarLength = 70;
  assert.deepEqual([old.ok, old.newer, plain(old.settings)], [true, false, want]);
  assert.deepEqual([want.side.enemy.verticalNameOffsetX, want.side.ally.verticalNameOffsetX], [0, 0]);
  assert.deepEqual(raw(sharing.exportSettingsCode(old.settings).code).d, [292, 'vertical', 316, 70]);
  const changed = plain(settings);
  changed.side.enemy.verticalNameOffsetX = -80; changed.side.ally.verticalNameOffsetX = 35;
  const code = sharing.exportSettingsCode(changed).code;
  assert.deepEqual(raw(code).d, [320, -80, 321, 35]);
  assert.deepEqual(plain(sharing.importSettingsCode(code).settings), changed);
});

test('record v27: a length saved in percent is dropped, the length in pixels and its switch read back per side', () => {
  const { codec, sharing, settings } = boot();
  const old = sharing.importSettingsCode(frame(codec, { v: 26, k: 'settings', d: [292, 'vertical', 296, 120, 297, 40, 298, 20] }));
  const want = plain(settings);
  want.side.enemy.hpType = 'vertical'; want.side.enemy.verticalThickness = 20;
  assert.deepEqual([old.ok, old.newer, plain(old.settings)], [true, false, want], 'beta 9: everything but the length stays');
  assert.deepEqual([old.settings.side.enemy.verticalBarLength, old.settings.side.enemy.verticalLengthByHero], [55, false]);
  assert.deepEqual(raw(sharing.exportSettingsCode(old.settings).code).d, [292, 'vertical', 298, 20]);
  const changed = plain(settings);
  changed.side.enemy.verticalBarLength = 70; changed.side.ally.verticalLengthByHero = true;
  const code = sharing.exportSettingsCode(changed).code;
  assert.deepEqual(raw(code).d, [316, 70, 319, true]);
  assert.deepEqual(plain(sharing.importSettingsCode(code).settings), changed);
});

test('record v26: beta 6 saves, presets and codes stay horizontal; a beta 7 code reads back per side', () => {
  const { codec, sharing, settings, contract } = boot();
  const d = [3, '#123456', 27, 30];
  const old = plain(settings);
  old.side.enemy.barColorLow = '#123456'; old.side.enemy.barHeight = 30;
  const single = sharing.importSettingsCode(frame(codec, { v: 25, k: 'settings', d }));
  assert.deepEqual([single.ok, single.newer, plain(single.settings)], [true, false, old]);
  const save = codec.classifyRecord(frame(codec, { v: 25, k: 'bundle', d, p: [{ id: 'one', name: 'One', d }] }, 'HPV2S1'));
  assert.equal(save.kind, 'valid');
  assert.deepEqual([plain(save.bundle.settings), plain(save.bundle.presets[0].settings)], [old, old]);
  const shared = sharing.importBundleCode(frame(codec, { v: 25, k: 'bundle', d: [], p: [{ id: 'one', name: 'One', d }] }));
  assert.ok(shared.ok, shared.message);
  assert.deepEqual(plain(shared.bundle.presets[0].settings), old);
  assert.deepEqual([old.side.enemy.hpType, old.side.ally.hpType], ['horizontal', 'horizontal']);

  settings.side.enemy.hpType = 'vertical'; settings.side.enemy.barSide = 'right'; settings.side.enemy.verticalGap = -60;
  const cell = contract.slots.find(slot => slot.key === 'enemyHpType').slot;
  const rules = { [cell]: { slot: 1, minTier: 2, value: 'horizontal' } };
  const code = sharing.exportSettingsCode(settings, rules);
  assert.deepEqual(raw(code.code).d, [292, 'vertical', 294, 'right', 300, -60]);
  const read = sharing.importSettingsCode(code.code);
  assert.deepEqual([read.ok, read.newer, plain(read.settings), plain(read.rules)], [true, false, plain(settings), rules]);
});

'use strict';
// Properties of what the codec accepts from outside: newer records stay readable and are marked newer; damaged or
// foreign text is refused in words a player understands; a chat-wrapped code is still its code; a pasted bundle keeps
// only what docs/SPEC.md lists; only the mod's own download page is a download link.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot } = require('./boot-layout');
const property = require('./storage-property');

const harness = createPanoramaHarness(), context = createVmContext(harness);
for (const file of ['settings', 'codec', 'storage'])
  runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context);
const codec = harness.$.HPColorsV3Codec, sharing = harness.$.HPColorsV3Sharing, contract = harness.$.HPColorsV3Settings;
const clone = value => value === undefined ? value : JSON.parse(JSON.stringify(value));
const same = (actual, expected, what) => assert.deepEqual(clone(actual), clone(expected), what);
const rowOf = slot => contract.controls.find(row => row.side === slot.side && row.key === slot.setting);
const at = (settings, slot) => codec.valuesOf(settings, slot)[slot.setting];
const framed = (body, tag = 'HPC3', payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64url')) =>
  `${tag}.${codec.checksum(payload)}.${payload}`;

// A few changed cells, as [slot, value] pairs and as the settings they give.
function changes(rng) {
  const settings = clone(contract.defaults), pairs = [], used = new Set();
  for (let i = rng.int(5); i >= 0; i--) {
    const slot = rng.pick(contract.slots), row = rowOf(slot);
    if (used.has(slot.slot) || /Threshold$/.test(row.key)) continue;
    used.add(slot.slot);
    const value = row.type === 'boolean' ? !at(settings, slot) : row.type === 'color' ? '#' + (0x100000 + rng.int(0xEFFFFF)).toString(16).toUpperCase()
      : row.type === 'enum' ? rng.pick(row.options).value : row.bounds[rng.int(2)];
    codec.valuesOf(settings, slot)[slot.setting] = value;
    pairs.push([slot.slot, value]);
  }
  return { settings, pairs };
}
const nameFrom = rng => Array.from({ length: rng.int(8) }, () => rng.pick(['a', ' ', '"', '\\', '.', 'é', '雪', '🦊', 'HPC3.', 'HPCR2', '\n'])).join('');

property('a record with a setting this build cannot use is newer, keeps the rest and says so', 120, rng => {
  const { settings, pairs } = changes(rng), free = slot => !pairs.some(pair => pair[0] === slot.slot);
  const number = contract.slots.find(slot => free(slot) && rowOf(slot).type === 'number' && !/Threshold$/.test(slot.setting));
  const enumeration = contract.slots.find(slot => free(slot) && rowOf(slot).type === 'enum');
  const later = rng.chance(0.3);
  const extra = rng.pick([[9999, true], [5000 + rng.int(100), 'x'], [number.slot, rowOf(number).bounds[1] + 1000], [enumeration.slot, 'a later option']]);
  const body = { v: contract.recordVersion + (later ? 1 : 0), d: [...pairs, extra].flat() };
  const saved = codec.classifyRecord(framed({ ...body, k: 'bundle', p: [{ id: 'one', name: 'One', d: extra }] }, 'HPV2S1'));
  assert.equal(saved.kind, 'newer', saved.message);
  same(saved.bundle.settings, settings, 'known values');
  const imported = sharing.importSettingsCode(framed({ ...body, k: 'settings' }));
  assert.ok(imported.ok, imported.message);
  assert.match(imported.message, /newer version/);
  same(imported.settings, settings);
  // A newer build's record is protected even when its whole body is unknown.
  assert.equal(codec.classifyRecord(framed({ v: contract.recordVersion + 1, k: rng.pick(['future', 'bundle']), d: 'x' }, 'HPV2S1')).kind, 'newer');
});

const ENGINE_WORDS = /URI|Unexpected|JSON|TypeError|Error:|position|token|undefined|Cannot read/i;
property('damaged and foreign input is refused in a player\'s words', 150, rng => {
  const good = sharing.exportSettingsCode(changes(rng).settings).code, i = 14 + rng.int(good.length - 14);
  const bad = rng.pick([
    () => good.slice(0, i), () => good.slice(0, i) + (good[i] === 'A' ? 'B' : 'A') + good.slice(i + 1), () => good.slice(0, i) + '!' + good.slice(i),
    () => good.replace(/\.[0-9a-f]{8}\./, '.00000000.'), () => framed(null, 'HPC3', '_w'), () => framed(null, 'HPC3', ''),
    () => framed(rng.pick(['', '{', 'null', '7', '"text"', '{"v":1', 'not json'])), () => rng.pick([null, undefined, {}, 42, []]),
    () => framed({ v: rng.pick([0, 1.5, '3', null]), k: 'settings', d: [] }),
    () => framed({ v: contract.recordVersion, k: rng.pick(['bundle', 'other']), d: [], p: [] }),
    () => framed({ v: contract.recordVersion, k: 'settings', d: rng.pick([[[3, '#010203'], [3, '#123456']], [[-1, true]], [[3, 'red']], [[7, 90], [8, 20]],
      [139], [139, 64, 146], [139, 64, 139, 32], [139, false], [139, [[1, 2]]], 'x', {}, [null], [[1]]]) }),
  ])();
  const result = sharing.importSettingsCode(bad);
  assert.equal(result.ok, false, 'accepted ' + String(bad).slice(0, 80));
  assert.ok(result.message && !ENGINE_WORDS.test(result.message), result.message);
});

// Older JSON engines leave a lone UTF-16 surrogate unescaped; the code must still carry it.
property('any name round-trips, lone surrogates included, even on a legacy JSON engine', 40, rng => {
  const name = nameFrom(rng) + rng.pick(['\ud800', '\udfff', '\udc00x', 'x\udbff', '']) + 'n';
  const bundle = { settings: clone(contract.defaults), presets: [{ id: 'one', name: name.slice(-40).trim(), settings: clone(contract.defaults) }] };
  const modern = context.JSON;
  context.JSON = { parse: JSON.parse, stringify: value => JSON.stringify(value).replace(/\\u(d[89a-f][0-9a-f]{2})/g, (all, hex) => String.fromCharCode(parseInt(hex, 16))) };
  try {
    const exported = sharing.exportBundleCode(bundle);
    assert.ok(exported.ok, exported.message);
    assert.equal(sharing.importBundleCode(exported.code).bundle.presets[0].name, bundle.presets[0].name);
  } finally { context.JSON = modern; }
});

property('chat wrapping does not change a code; a v2 code is named as one, wrapped or not', 120, rng => {
  const { settings } = changes(rng), bundle = rng.chance(0.5);
  const code = bundle ? sharing.exportBundleCode({ settings, presets: [{ id: 'one', name: 'One', settings }] }).code : sharing.exportSettingsCode(settings).code;
  const read = text => sharing[bundle ? 'importBundleCode' : 'importSettingsCode'](text);
  // A break between "HPC3" and its "." is the one place that is not repaired, so inserts start after "HPC3.".
  const insert = text => { const i = 5 + rng.int(code.length - 5); return code.slice(0, i) + text + code.slice(i); };
  let wrapped = rng.chance(0.5) ? insert(rng.pick(['\n', ' ', '\r\n  ', '\u200b', '\u200d', '\ufeff', '\u2060', '\t'])) : code;
  wrapped = rng.pick(['', 'code: ', 'here: ', '`', '```\n', '"', '> ', 'My look = ']) + wrapped + rng.pick(['', '.', ',', '`', '\n```', '"', '!', ' ' + code]);
  const result = read(wrapped);
  assert.ok(result.ok, JSON.stringify(wrapped.slice(0, 60)) + ': ' + result.message);
  same(bundle ? result.bundle.settings : result.settings, settings);
  const v2 = rng.pick(['', 'code: ', '`', '"']) + rng.pick(['HPCR2', 'HPCRP1', 'hpcr2 ']) + rng.pick(['{"v":[]}', '[]', '{', '{"records":[]}', 'x'.repeat(40000)]);
  same(read(v2), { ok: false, message: 'This is an HP Colors v2 code; v3 cannot read it.' });
});

// docs/SPEC.md "Storage contract": the fields a pasted bundle keeps.
property('a pasted bundle keeps only the listed fields and names of 1-48 characters; an own save keeps everything', 120, rng => {
  const junk = () => rng.pick(['x'.repeat(rng.pick([1, 1000])), 7, true, null, [1, [2]], { nested: { x: 1 } }]);
  const name = () => rng.pick([nameFrom(rng), 'N'.repeat(rng.pick([47, 48, 49, 2000])), '  Padded  ', '', '   ', ' ' + 'n'.repeat(47) + ' ']);
  const some = object => Object.fromEntries(Object.entries(object).filter(() => rng.chance(0.6)));
  const presets = Array.from({ length: 1 + rng.int(3) }, (_, i) => ({ id: 'p' + i, name: rng.chance(0.7) ? 'P' + i : name(), d: [],
    ...some({ hidden: rng.pick([true, false, 'yes', 1]), tracker: junk(), constructor: junk() }) }));
  const extra = some({ heroPresets: { [contract.heroes[0].key]: 'p0' }, heroDefault: rng.pick(['p0', null]), sourcePresetId: 'p0', sourceWasMapped: rng.chance(0.5),
    hiddenBakedPresetIds: rng.pick([['baked_default', 'x'.repeat(1000)], ['other'], 'x']), routing: junk(), tracker: junk(),
    bakedPresetNameOverrides: rng.pick([{ baked_default: name(), other: junk() }, 'x', ['a']]), nextUserPresetNumber: rng.pick([1, 7, 0, 1.5, '3', 2 ** 60]) });
  if (extra.sourceWasMapped && !('sourcePresetId' in extra)) delete extra.sourceWasMapped;
  const record = { v: contract.recordVersion, k: 'bundle', d: [], p: presets, b: extra };
  const result = sharing.importBundleCode(framed(record));
  if (presets.some(item => !item.name.trim() || item.name.length > 48)) {
    assert.equal(result.ok, false, 'a bad name got in');
    assert.match(result.message, /preset names/);
  } else {
    assert.ok(result.ok, result.message);
    const settings = contract.defaults;
    const expected = { settings, presets: presets.map(item => ({ id: item.id, name: item.name.trim(), settings,
      ...typeof item.hidden === 'boolean' ? { hidden: item.hidden } : {} })) };
    for (const key of ['heroPresets', 'heroDefault', 'sourcePresetId', 'sourceWasMapped']) if (key in extra) expected[key] = extra[key];
    if (Array.isArray(extra.hiddenBakedPresetIds)) expected.hiddenBakedPresetIds = extra.hiddenBakedPresetIds.filter(id => id === 'baked_default');
    const baked = extra.bakedPresetNameOverrides?.baked_default;
    if (baked?.trim() && baked.length <= 48) expected.bakedPresetNameOverrides = { baked_default: baked.trim() };
    if (Number.isSafeInteger(extra.nextUserPresetNumber) && extra.nextUserPresetNumber >= 1) expected.nextUserPresetNumber = extra.nextUserPresetNumber;
    same(result.bundle, expected);
    const real = { ...expected.presets[0], rules: { [contract.slots[0].slot]: { slot: 1, minTier: 2, value: !at(settings, contract.slots[0]) } } };
    same(sharing.importBundleCode(sharing.exportBundleCode({ settings, presets: [real] }).code).bundle.presets[0], real, 'conditions are a preset field');
  }
  const own = codec.classifyRecord(framed(record, 'HPV2S1'));
  assert.equal(own.kind, 'valid', own.message);
  same(own.bundle.presets.map(item => [item.name, item.tracker, item.hidden]), presets.map(item => [item.name, item.tracker, item.hidden]));
  same(own.bundle.routing, extra.routing);
});

// A reincluded settings script brings new tables; the codec must not keep answering from the ones it saw first.
property('codes follow the contract tables in use', 6, rng => {
  const row = rng.pick(contract.controls.filter(each => each.type === 'enum' && each.side === 'shared'));
  const gone = rng.pick(row.options.filter(option => option.value !== contract.defaults.shared[row.key])).value;
  const settings = clone(contract.defaults);
  settings.shared[row.key] = gone;
  const code = sharing.exportSettingsCode(settings).code;
  assert.ok(sharing.importSettingsCode(code).ok);
  harness.$.HPColorsV3Settings = { ...contract, controls: contract.controls.map(each => each === row ? { ...row, options: row.options.filter(option => option.value !== gone) } : each) };
  // An option the tables no longer have is skipped like a newer build's value.
  try { assert.equal(sharing.importSettingsCode(code).settings.shared[row.key], contract.defaults.shared[row.key], row.key + ' still accepts ' + gone); }
  finally { harness.$.HPColorsV3Settings = contract; }
});

// The link opens in the player's external browser, so a hacked latest.json must not be able to choose the page.
property('only the mod\'s own download page is a download link', 200, rng => {
  const page = 'https://gamebanana.com/mods/download/603113';
  const tail = rng.pick(['', '#FileInfo_' + rng.int(10 ** rng.int(9)), '#FileInfo_123456789012', '#FileInfo_1234567890123', '#FileInfo_', '#other',
    '/', '?x=1', '1', '/../../mods/1', '@evil.example', '\n', ' ']);
  const head = rng.pick([page, page, page, page.replace('603113', '603114'), page.replace('https', 'http'), page.replace('.com', '.com.evil.example'),
    'https://gamebanana.com/mods/603113', 'https://gamebanana.com/tools/download/603113', 'javascript:' + page, ' ' + page, page.toUpperCase()]);
  const url = rng.chance(0.05) ? rng.pick([null, undefined, 603113, {}]) : head + tail;
  const own = typeof url === 'string' && url.startsWith(page) && /^(#FileInfo_\d{1,12})?$/.test(url.slice(page.length));
  assert.equal(harness.$.HPColorsV3Store.isDownloadUrl(url), own, String(url));
});

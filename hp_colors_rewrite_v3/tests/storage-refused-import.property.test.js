'use strict';
// Property: in the real Escape menu a refused import changes nothing (settings, library, metadata, disk), and an
// accepted one does exactly what the code says, whichever box it was pasted into and however chat wrapped it.
const assert = require('node:assert/strict');
const { profile, launch, CURRENT, PREVIOUS } = require('./storage-fixture');
const { loadLayout } = require('./boot-layout');
const property = require('./storage-property');

const clone = value => JSON.parse(JSON.stringify(value));
// Labels, quotes, backticks, punctuation, line breaks and zero-width characters, as chat and web pages add them.
const WRAPS = [c => c, c => 'code: ' + c, c => '`' + c + '`', c => '```\n' + c + '\n```', c => '"' + c + '"', c => c + '.',
  c => c.slice(0, 40) + '\n' + c.slice(40), c => c.slice(0, 40) + '\u200b' + c.slice(40)];
const V2 = ['HPCR2{"v":[[39,false]],"c":{},"hpv2":{"v":1,"values":[],"conditions":{}}}', 'HPCR2[]', 'HPCR2 ' + 'x'.repeat(40000),
  'HPCRP1{"records":[{"id":"user_0001","kind":"user","name":"Bar style","mode":"all","heroes":[],"values":[],"conditions":null}]}'];
const V2_MESSAGE = 'This is an HP Colors v2 code; v3 cannot read it.';
const KINDS = ['settings', 'bundle', 'empty', 'damaged', 'v2', 'replace', 'unreadable-settings', 'equal', 'settings', 'bundle', 'no-decoder'];

function open(p, options) {
  const f = launch(p, options), $ = f.harness.$, real = $.HPColorsV3Store;
  const m = { ...f, $, real, commits: 0, find: id => f.harness.contextPanel.FindChildTraverse(id) };
  // The menu reaches the store through this global, so its commits and decoders can be counted and replaced.
  m.stub = (changes = {}) => { $.HPColorsV3Store = { ...real, commit(config) { m.commits++; return real.commit(config); }, ...changes }; };
  m.stub();
  m.press = id => m.find(id).events.onactivate();
  m.paste = (box, text, button = 'Import') => {
    m.find('HPColorsCodeStatus').text = '';
    m.find('HPColors' + box + 'CodeEntry').text = text;
    m.press('HPColors' + box + button + 'Button');
    return { text: m.find('HPColorsCodeStatus').text, error: m.find('HPColorsCodeStatus').BHasClass('ToneError') };
  };
  m.state = () => clone([f.settings(), real.getBundle(), p.disk.get(CURRENT) || null, p.disk.get(PREVIOUS) || null]);
  return m;
}
const same = (actual, expected, what) => assert.ok(JSON.stringify(actual) === JSON.stringify(expected), what);

const preset = (m, id, name, color) => {
  const settings = clone(m.$.HPColorsV3Settings.defaults);
  settings.side.enemy.barColorLow = color;
  return { id, name, settings };
};
// A code of each kind, with what IMPORT must do with it.
function codeOf(rng, m, kind) {
  const color = rng.pick(['#112233', '#445566', '#778899']), sharing = m.$.HPColorsV3Sharing;
  const current = clone(m.real.getBundle().settings);
  if (kind === 'settings' || kind === 'equal') {
    if (kind === 'settings') current.side.enemy.barColorLow = current.side.enemy.barColorLow === color ? '#ABCDEF' : color;
    return { kind, settings: current, code: sharing.exportSettingsCode(current, m.real.getBundle().rules).code };
  }
  const count = kind === 'empty' ? 0 : 1 + rng.int(3);
  const presets = Array.from({ length: count }, (_, i) => preset(m, i === 0 && rng.chance(0.5) ? 'baked_default' : 'p' + i, 'Friend ' + i, color));
  const cell = m.$.HPColorsV3Settings.slots.find(slot => slot.setting === 'barColorLow' && slot.side === 'ally').slot;
  for (const item of presets) if (rng.chance(0.5)) item.rules = { [cell]: { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: color } };
  return { kind, presets, code: sharing.exportBundleCode({ settings: preset(m, 'x', 'x', color).settings, presets,
    bakedPresetNameOverrides: { baked_default: 'Theirs' } }).code };
}
// What a preset holds apart from its id.
const contents = presets => presets.map(item => [item.name, item.settings, item.rules || null]);
const damage = code => { const at = code.length - 20; return code.slice(0, at) + (code[at] === 'A' ? 'B' : 'A') + code.slice(at + 1); };

function ready(rng, seed) {
  const p = profile(), m = open(p);
  m.run(2000);
  const library = m.real.getBundle();
  library.presets = Array.from({ length: rng.int(4) }, (_, i) => preset(m, 'p' + i, 'Mine ' + i, '#010203'));
  library.bakedPresetNameOverrides = { baked_default: 'Stock' };
  m.real.replaceBundle(library);
  m.run(2000);
  for (let step = 0; step < 6; step++) {
    const box = rng.pick(['Settings', 'Bundle']), wrap = rng.pick(WRAPS);
    const kind = KINDS[(seed * 6 + step) % KINDS.length];
    const what = `step ${step}: ${kind} in ${box}`;
    const made = codeOf(rng, m, ['settings', 'equal', 'empty'].includes(kind) ? kind : kind === 'unreadable-settings' ? rng.pick(['settings', 'bundle']) : 'bundle');
    const before = m.state(), writes = m.page.writes;
    m.commits = 0;
    const refused = (status, message) => {
      assert.ok(status.error, what + ' was not refused: ' + status.text);
      if (message) assert.match(status.text, message, what);
      m.run(1200);
      same(m.state(), before, what + ' changed something');
      assert.equal(m.page.writes, writes, what + ' wrote');
      assert.equal(m.commits, 0, what + ' committed');
    };
    if (kind === 'v2') refused(m.paste(box, wrap(rng.pick(V2)), rng.chance(0.3) && box === 'Bundle' ? 'Replace' : 'Import'), new RegExp('^' + V2_MESSAGE));
    else if (kind === 'damaged') refused(m.paste(box, wrap(damage(made.code))));
    else if (kind === 'empty') {
      const status = m.paste(box, wrap(made.code));
      assert.doesNotMatch(status.text, /imported/i, what);
      refused(status, /REPLACE ALL.*active settings.*metadata/);
    } else if (kind === 'unreadable-settings') {
      // A decoder that hands the menu settings it cannot use: nothing may be imported first.
      const spoil = settings => { const copy = clone(settings); copy.side.enemy.barColorLow = 'bad'; return copy; };
      m.stub({ decodeSettingsCode: code => spoil(m.real.decodeSettingsCode(code)),
        decodeBundleCode: code => { const bundle = m.real.decodeBundleCode(code); return { ...bundle, settings: spoil(bundle.settings) }; } });
      refused(m.paste(box, wrap(made.code)));
      m.stub();
    } else if (kind === 'no-decoder') {
      m.stub({ decodeSettingsCode: undefined, decodeBundleCode: undefined });
      refused(m.paste(box, wrap(made.code)), /validation.*unavailable/i);
      m.stub();
    } else if (kind === 'replace') {
      // REPLACE ALL takes a bundle code, asks first, and Cancel writes nothing.
      const settingsCode = codeOf(rng, m, 'settings').code;
      refused(m.paste('Bundle', wrap(settingsCode), 'Replace'), /settings code.*IMPORT/);
      m.paste('Bundle', wrap(made.code), 'Replace');
      assert.ok(m.find('HPColorsBundleReplaceDialog').BHasClass('Open'), what);
      assert.match(m.find('HPColorsBundleReplaceMessage').text, /active settings.*metadata.*overwrites.*saved presets.*another window/i);
      const confirm = rng.chance(0.5);
      m.press('HPColorsBundleReplace' + (confirm ? 'Confirm' : 'Cancel') + 'Button');
      same(m.state()[2], before[2], what + ': restored before the save debounce');
      m.run(1500);
      if (!confirm) { same(m.state(), before, what + ': Cancel changed something'); continue; }
      const restored = m.real.getBundle();
      same(contents(restored.presets), contents(made.presets), what + ': replaced library');
      assert.ok(restored.presets.every((item, i) => made.presets[i].id === 'baked_default' ? item.id !== 'baked_default' : item.id === made.presets[i].id), what + ': ids');
      same(restored.bakedPresetNameOverrides, { baked_default: 'Theirs' }, what + ': replaced metadata');
      same(restored.settings.side.enemy.barColorLow, made.presets[0].settings.side.enemy.barColorLow, what + ': replaced settings');
      assert.equal(m.status(), 'Saved', what);
      assert.equal(p.disk.get(PREVIOUS), before[2], what + ': the replaced record is the backup');
    } else {
      const status = m.paste(box, wrap(made.code));
      assert.ok(!status.error, `${what} was refused: ${status.text}`);
      m.run(1500);
      assert.equal(m.status(), 'Saved', what);
      const after = m.real.getBundle(), expected = clone(before[1]);
      if (kind === 'bundle') {
        assert.match(status.text, /^Presets imported; active settings and metadata unchanged\. Use REPLACE ALL/, what);
        const added = after.presets.slice(expected.presets.length);
        same(contents(added), contents(made.presets), what + ': appended');
        const ids = after.presets.map(item => item.id);
        assert.ok(new Set(ids).size === ids.length && added.every(item => item.id !== 'baked_default' && !/^p\d$/.test(item.id)), what + ': ids ' + ids);
        expected.presets.push(...added);
      } else {
        expected.settings = made.settings;
        assert.equal(m.commits, kind === 'settings' ? 1 : 0, what + ': menu commits');
      }
      same(after, expected, what + ': anything else changed');
      // The disk holds what the menu holds.
      same(m.codec.classifyRecord(p.disk.get(CURRENT)).bundle.presets.length, expected.presets.length, what + ': disk');
      same(m.codec.classifyRecord(p.disk.get(CURRENT)).bundle.settings, expected.settings, what + ': disk settings');
    }
  }
}

// A library that cannot take the import: still loading, unreadable, from a newer version, or full.
function closed(rng, state) {
  const p = profile(), seed = open(p);
  seed.run(2000);
  const settings = seed.real.getBundle().settings;
  const incoming = count => seed.$.HPColorsV3Sharing.exportBundleCode({ settings, presets:
    Array.from({ length: count }, (_, i) => preset(seed, 'f' + i, 'x'.repeat(48), '#112233')) }).code;
  const library = { settings, presets: [preset(seed, 'mine', 'Mine', '#010203')] };
  if (state === 'count') library.presets = Array.from({ length: 128 - rng.int(2) }, (_, i) => preset(seed, 'm' + i, 'M' + i, '#010203'));
  if (state === 'size') library.padding = 'x'.repeat(141000);
  let record = seed.codec.encodeRecord(library);
  if (state === 'newer') {
    const payload = Buffer.from(JSON.stringify({ v: 999, k: 'bundle', d: [], p: [] })).toString('base64url');
    record = `HPV2S1.${seed.codec.checksum(payload)}.${payload}`;
  }
  p.disk.set(CURRENT, state === 'unreadable' ? 'broken' : record);
  // The menu boots on the day its first NEW item appeared, so the item is listed.
  const item = seed.$.HPColorsV3Settings.menu.news[0];
  const m = open(p, { navLatencySec: state === 'loading' ? 3 : 0.8, replyLatencySec: 0.01, echoLatencySec: null,
    boot: () => loadLayout('hud_escape_menu.xml', { harnessOptions: { now: item.date } }) });
  m.run(state === 'loading' ? 100 : 2500);
  const before = m.state();
  const code = incoming(state === 'count' ? 2 + rng.int(3) : state === 'size' ? 40 : 1);
  const status = m.paste(rng.pick(['Settings', 'Bundle']), rng.pick(WRAPS)(code));
  assert.ok(status.error, state + ' accepted: ' + status.text);
  assert.match(status.text, { loading: /loading/i, unreadable: /reset/i, newer: /newer version/i, count: /128/, size: /192,000/ }[state], state + ': ' + status.text);
  same(m.state().slice(0, 2), before.slice(0, 2), state + ': library changed');
  same(m.state().slice(2), before.slice(2), state + ': disk changed');
  if (['loading', 'unreadable', 'newer'].includes(state)) {
    // A NEW-tab dismissal the save cannot take lasts the session, script reinclusion included.
    m.press(item.itemId + 'DismissButton');
    m.includeScripts(); m.onload();
  }
  m.run(state === 'loading' ? 6000 : 1500);
  if (state !== 'count' && state !== 'size') assert.ok(m.find(item.itemId).BHasClass('Gone'), state + ': a session dismissal came back');
  if (state !== 'loading') assert.equal(m.page.writes, 0, state + ' wrote');
  else same(m.$.HPColorsV3Store.getBundle().presets.map(each => each.id), ['mine'], 'after the load');
}

// A menu that has retired refuses the edit, so the store commits nothing either, conditions included.
function retired(rng) {
  const p = profile();
  let api;
  const m = open(p, { boot() {
    const boot = loadLayout('hud_escape_menu.xml'), include = boot.includeScripts;
    boot.includeScripts = () => { include(); const store = boot.harness.$.HPColorsV3Store;
      boot.harness.$.HPColorsV3Store = { ...store, attach(value) { api = value; return store.attach(value); } }; };
    return boot;
  } });
  m.run(3000);
  const cell = m.$.HPColorsV3Settings.slots.find(slot => slot.setting === 'barColorLow' && slot.side === 'enemy').slot;
  const settings = api.getSettings();
  if (rng.chance(0.5)) settings.side.enemy.barColorLow = '#123456';
  const code = m.$.HPColorsV3Sharing.exportSettingsCode(settings, { [cell]: { slot: 1, minTier: 1, value: '#123456' } }).code;
  m.$.HPColorsMenuPublisher.retire();
  const before = m.state();
  m.real.importSettingsCode(code);
  m.run(3000);
  same(m.state(), before, 'a retired menu committed an import');
}

property('a refused import changes nothing; an accepted one does what its code says, once', 10, (rng, seed) => {
  const states = ['loading', 'unreadable', 'newer', 'count', 'size'];
  if (seed % 10 < 4) ready(rng, seed % 10);
  else if (seed % 10 < 9) closed(rng, states[seed % 10 - 4]);
  else retired(rng);
});

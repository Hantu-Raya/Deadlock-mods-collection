'use strict';
// Property: two writers of one save never lose work silently (docs/SPEC.md, "Storage contract"). Writer A is the real
// settings, codec and store scripts over the real hosted page, under a stand-in menu; the other writer changes the disk.
// The expected outcome is a small model: the entities A changed since the last record it knows to be its own.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot, MockPanel } = require('./boot-layout');
const { installCefBridge, CURRENT, PREVIOUS } = require('./storage-fixture');
const property = require('./storage-property');

const SOURCES = Object.fromEntries(['settings', 'codec', 'storage'].map(name =>
  [name, fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${name}.js`), 'utf8')]));
const clone = value => JSON.parse(JSON.stringify(value));
const canon = value => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value)
  ? '[' + value.map(canon) + ']' : '{' + Object.keys(value).sort().map(key => key + ':' + canon(value[key])) + '}';

function writer(disk, options = {}) {
  const harness = createPanoramaHarness(), context = createVmContext(harness);
  const load = name => runInVm(SOURCES[name], context, `hp_colors_v3_${name}.js`);
  load('settings'); load('codec');
  const panel = new MockPanel('HTML', harness.root, 'HPColorsV3StorePanel');
  const page = installCefBridge(harness, disk, panel, { replyLatencySec: 0.3, echoLatencySec: null, ...options });
  const contract = harness.$.HPColorsV3Settings, store = () => harness.$.HPColorsV3Store;
  const w = { harness, contract, page, panel, store, status: '', seen: new Set(), encodes: 0, draft: { settings: clone(contract.defaults), rules: {} } };
  const codec = harness.$.HPColorsV3Codec;
  harness.$.HPColorsV3Codec = { ...codec, encodeRecord(bundle) { w.encodes++; return codec.encodeRecord(bundle); } };
  w.codec = codec;
  const attach = () => {
    const root = { IsValid: () => true, FindChildTraverse: () => panel };
    const apply = (settings, rules) => { w.draft = clone({ settings, rules: rules || {} }); return true; };
    store().attach({
      getRoot: () => root, getSettings: () => clone(w.draft.settings), getRules: () => clone(w.draft.rules),
      refreshPresets() {}, setCodeStatus() {}, setSaveResetAvailable() {}, setSaveStatus(text) { w.status = text; w.seen.add(text); },
      hydrateSettings: settings => apply(settings, store().getBundle().rules), applySettings: apply,
      editSettings(settings, rules) {
        if (canon([settings, rules || {}]) === canon([w.draft.settings, w.draft.rules])) return false;
        apply(settings, rules); store().commit(clone(w.draft)); return true;
      },
    });
  };
  load('storage'); attach();
  w.run = ms => harness.scheduler.runFor(ms, 20000);
  // A reloaded storage script hands the session over itself; a recreated layout attaches a new root.
  w.reinclude = relayout => { if (relayout) attach(); else load('storage'); };
  w.bundle = () => clone(store().getBundle());
  // A menu edit: the draft changes first, then the store hears of it.
  w.commit = (settings, rules = {}) => { w.draft = clone({ settings, rules }); store().commit(clone(w.draft)); };
  return w;
}


// ---- The records the other writer stores, and what a bundle holds ----
const tools = writer({ disk: new Map() }), contract = tools.contract, codec = tools.codec;
const encode = bundle => codec.encodeRecord(bundle);
const decode = record => clone(codec.classifyRecord(record).bundle);
const frame = body => {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `HPV2S1.${codec.checksum(payload)}.${payload}`;
};
// Newer either by version or, at this version, by a slot this build does not know.
const newerRecord = rng => frame(rng.chance(0.5) ? { v: contract.recordVersion + 1, k: rng.pick(['bundle', 'other']), d: [], p: [] }
  : { v: contract.recordVersion, k: 'bundle', d: [9999, true], p: [] });
const SLOTS = [['barColorLow', 'enemy', ['#112233', '#445566', '#778899']], ['barColorMid', 'ally', ['#0A0B0C', '#AABBCC', '#DDEEFF']],
  ['barWidth', 'enemy', [110, 120, 130]], ['lowThreshold', 'shared', [10, 12, 14]]].map(([key, side, values]) =>
  ({ key, side, values, slot: contract.slots.find(slot => slot.setting === key && slot.side === side).slot }));
const settingsOf = (settings, { side }) => side === 'shared' ? settings.shared : settings.side[side];
const preset = (id, settings = contract.defaults) => ({ id, name: id, settings: clone(settings) });
const baseBundle = () => ({ settings: clone(contract.defaults), presets: ['p0', 'p1', 'p2'].map(id => preset(id)), heroDefault: null });
function atoms(bundle) {
  const out = new Map();
  for (const slot of contract.slots) out.set('slot ' + slot.slot, codec.valuesOf(bundle.settings, slot)[slot.setting]);
  for (const item of bundle.presets) out.set('preset ' + item.id, canon(item));
  for (const [key, value] of Object.entries(bundle)) if (key !== 'settings' && key !== 'presets') out.set('metadata ' + key, canon(value));
  return out;
}
const ids = bundle => bundle.presets.map(item => item.id);
const reordered = (a, b) => ids(a).filter(id => ids(b).includes(id)) + '' !== ids(b).filter(id => ids(a).includes(id)) + '';
function changedKeys(before, after) {
  const a = atoms(before), b = atoms(after);
  const keys = new Set([...a.keys(), ...b.keys()].filter(key => a.get(key) !== b.get(key)));
  if (reordered(before, after)) keys.add('preset order');
  return keys;
}
const sameBundle = (actual, expected, what) => {
  assert.deepEqual([...changedKeys(expected, actual)], [], what + ': entities that differ');
  assert.deepEqual(ids(actual), ids(expected), what + ': preset order');
};

// ---- Edits, as pure changes of a bundle ----
function edit(rng, bundle, tag, only) {
  const next = clone(bundle), at = rng.int(next.presets.length || 1);
  const kinds = next.presets.length ? ['slot', 'add', 'meta', 'route', 'rules', 'rename', 'delete', 'recolor', 'swap'] : ['slot', 'add', 'meta'];
  const kind = only || rng.pick(kinds);
  if (kind === 'route') next.heroDefault = next.heroDefault ? null : 'baked_default';
  else if (kind === 'rules') next.rules = { ...next.rules, [SLOTS[0].slot]: { slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: rng.pick(SLOTS[0].values) } };
  else if (kind === 'slot') {
    const slot = rng.pick(SLOTS), values = settingsOf(next.settings, slot);
    values[slot.key] = rng.pick(slot.values.filter(value => value !== values[slot.key]));
  } else if (kind === 'add') next.presets.push(preset(tag));
  else if (kind === 'meta') {
    next.bakedPresetNameOverrides = { baked_default: tag };
    // A bundle operation may change the look too; the menu must show it.
    if (rng.chance(0.5)) next.settings.side.enemy.barColorLow = next.settings.side.enemy.barColorLow === '#010203' ? '#040506' : '#010203';
  }
  else if (kind === 'rename') next.presets[at].name = tag;
  else if (kind === 'recolor') next.presets[at].settings.side.enemy.barColorHigh = next.presets[at].settings.side.enemy.barColorHigh === '#010203' ? '#040506' : '#010203';
  else if (kind === 'delete') next.presets.splice(at, 1);
  else if (next.presets.length > 1) { const i = at % (next.presets.length - 1); [next.presets[i], next.presets[i + 1]] = [next.presets[i + 1], next.presets[i]]; }
  else next.presets.push(preset(tag));
  return next;
}
// The same change made through the menu facade: a slot edit, a settings-code IMPORT, or a preset operation.
function apply(rng, w, before, after) {
  const slotOnly = canon({ ...after, settings: 0 }) === canon({ ...before, settings: 0 });
  if (!slotOnly) return assert.equal(w.store().replaceBundle(clone(after)), true);
  if (canon(after.settings) === canon(before.settings)) return;
  if (rng.chance(0.3)) return w.store().importSettingsCode(w.harness.$.HPColorsV3Sharing.exportSettingsCode(after.settings, after.rules).code);
  w.commit(after.settings, after.rules);
}

// What the page and the store may never do, whatever happened.
function invariants(w, disk) {
  for (const event of ['HTMLTitle', 'HTMLURLChanged'])
    assert.equal(w.harness.handlerEntries.filter(entry => entry.panel === w.panel && entry.eventName === event).length, 1, event + ' handlers');
  const requests = w.page.requests;
  assert.equal(new Set(requests.map(r => r.i)).size, requests.length, 'a request id was used twice');
  assert.ok(requests.every(r => r.o !== 'd' && (r.o !== 'w' || r.k === CURRENT)), 'a delete or a write outside the current key');
}
function quiet(w, disk) {
  const writes = w.page.writes, current = disk.disk.get(CURRENT);
  w.run(130000);
  assert.equal(w.page.writes, writes, 'a settled refusal keeps writing');
  assert.equal(disk.disk.get(CURRENT), current);
}

// ---- Scenario 1: a save races the other writer, across lost replies, reloads and outages ----
const FATES = ['acked', 'lost', 'inflight', 'chunked'], OTHERS = ['none', 'disjoint', 'overlap', 'echo', 'newer', 'damaged'];
function race(rng, index) {
  // 72 consecutive indices walk every fate, other writer and reinclusion count.
  const fate = FATES[index % 4], other = OTHERS[(index >> 2) % 6], reinclusions = (index + Math.floor(index / 24)) % 3;
  const disk = { disk: new Map([[CURRENT, encode(baseBundle())]]) }, w = writer(disk);
  w.run(2500);
  const base = w.bundle();
  // E1: a change whose commit A knows of, or does not.
  let e1 = edit(rng, base, 'a1', rng.pick(['rename', 'delete', 'add', 'meta', 'route', 'rules', 'swap', 'slot', 'slot']));
  // A route for a hero this build does not know is kept as data; a long one makes the commit span chunks.
  if (fate === 'chunked') e1.heroPresets = { ['hero_' + 'z'.repeat(3000)]: 'baked_default' };
  let dropped = fate !== 'lost';
  w.page.options.dropTitle = title => !dropped && title.includes('"d":1') && (dropped = true);
  apply(rng, w, base, e1);
  w.run(fate === 'acked' ? 4000 : fate === 'lost' ? 1500 : 600);
  if (fate === 'chunked') {
    assert.ok(w.page.requests.some(r => r.o === 'w' && r.n > 1), 'E1 spans chunks');
    assert.deepEqual(ids(decode(disk.disk.get(CURRENT))), ids(base), 'the chunked commit is still incomplete');
  }
  else sameBundle(decode(disk.disk.get(CURRENT)), e1, 'E1 reached the disk');
  // A reinclusion before the acknowledgement arrives leaves A not knowing whether E1 landed.
  const knows = fate === 'acked' || fate === 'inflight' && !reinclusions;
  // E2: a later change, sometimes back to what A started from (an undo).
  const undo = rng.chance(0.3);
  const e2 = undo ? clone(base) : rng.chance(fate === 'acked' ? 0.9 : 0.7) ? edit(rng, e1, 'a2') : clone(e1);
  apply(rng, w, e1, e2);
  const local = w.bundle();
  sameBundle(local, e2, 'the draft after two edits');
  const known = knows ? e1 : base;
  const touched = new Set([...knows ? [] : changedKeys(base, e1), ...changedKeys(e1, local)]);

  // The other writer.
  let remote = null;
  const stored = decode(disk.disk.get(CURRENT));
  const store = record => { disk.disk.set(PREVIOUS, disk.disk.get(CURRENT)); disk.disk.set(CURRENT, record); };
  if (other === 'disjoint' || other === 'damaged') {
    remote = clone(stored);
    for (let i = rng.int(3) + 1, tries = 0; i > 0 && tries < 40; tries++) {
      const candidate = edit(rng, remote, 'b' + tries);
      if ([...changedKeys(remote, candidate)].some(key => !key.startsWith('slot ') && touched.has(key))) continue;
      remote = candidate; i--;
    }
    // Additions and deletions are no reorder, so the other writer's new order stays.
    if (!touched.has('preset order') && rng.chance(0.5)) remote.presets.reverse();
    // A cell whose edit was acknowledged is no longer A's: the other writer's later value must stay.
    for (const slot of SLOTS) if (knows && !touched.has('slot ' + slot.slot) && changedKeys(base, e1).has('slot ' + slot.slot))
      settingsOf(remote.settings, slot)[slot.key] = slot.values.find(value => value !== settingsOf(e1.settings, slot)[slot.key]);
  } else if (other === 'overlap') {
    remote = clone(stored);
    const entity = [...touched].find(key => key.startsWith('preset p') || key.startsWith('metadata '));
    if (entity === 'preset order') remote.presets.reverse();
    else if (entity === 'metadata heroDefault') remote.heroDefault = remote.heroDefault ? null : 'baked_default';
    else if (entity === 'metadata rules') remote.rules = { [SLOTS[0].slot]: { slot: 4, minTier: 3, value: SLOTS[0].values[2] } };
    else if (entity?.startsWith('metadata ')) remote.bakedPresetNameOverrides = { baked_default: 'theirs' };
    else if (entity) {
      const item = remote.presets.find(p => 'preset ' + p.id === entity) || (remote.presets.push(preset(entity.slice(7))), remote.presets.at(-1));
      item.name = 'theirs';
    }
    remote.presets.push(preset('b-over'));
  } else if (other === 'echo') {
    // The other writer makes the very change E1 made, and one of its own.
    remote = clone(e1); remote.presets.push(preset('b-echo'));
  }
  if (other === 'newer') store(newerRecord(rng));
  else if (other === 'damaged') { disk.disk.set(PREVIOUS, encode(remote)); disk.disk.set(CURRENT, 'damaged'); }
  else if (remote) store(encode(remote));
  const theirs = disk.disk.get(CURRENT);

  // Reloads and outages while A settles.
  for (let i = 0; i < reinclusions; i++) { if (i) w.run(350); w.reinclude(rng.chance(0.5)); }
  if (rng.chance(0.2)) w.page.reloadPage();
  if (rng.chance(0.25)) {
    w.page.options.dropTitle = title => title.includes('"o":"r"');
    w.run(40000);
    w.page.options.dropTitle = null;
  }
  w.run(110000);
  invariants(w, disk);
  const trace = `${fate}, ${other}, ${reinclusions} reinclusions${undo ? ', undo' : ''}, touched ${[...touched].slice(0, 6).join(' | ')}: ${w.status}`;

  if (!touched.size) { // Everything A did is already durable: nothing to say, and nothing to write.
    assert.equal(disk.disk.get(CURRENT), theirs, trace);
    return;
  }
  if (other === 'newer') {
    assert.equal(disk.disk.get(CURRENT), theirs, 'newer record overwritten; ' + trace);
    assert.equal(w.status, 'Save from a newer version', trace);
    sameBundle(w.bundle(), local, 'the draft stays for export; ' + trace);
    assert.throws(() => w.store().replaceBundle(w.bundle()), /newer version/);
    w.commit(edit(rng, local, 'late', 'slot').settings);
    const draft = w.bundle();
    w.reinclude(rng.chance(0.5));
    w.run(5000);
    sameBundle(w.bundle(), draft, 'a read-only draft survives reinclusion; ' + trace);
    return quiet(w, disk);
  }
  // Nobody else wrote: whatever is on disk is A's own commit, known or not.
  if (other === 'none') remote = stored;
  const mine = atoms(known), found = atoms(remote);
  const overlaps = other === 'none' ? [] : [...touched].filter(key => key === 'preset order' ? reordered(known, remote)
    : !key.startsWith('slot ') && mine.get(key) !== found.get(key));
  if (overlaps.length) {
    assert.equal(disk.disk.get(CURRENT), theirs, 'refusal writes nothing over the other writer; ' + trace);
    assert.match(w.status, /^CONFLICT: .*local draft not saved; export your draft with Bundle COPY; .*REPLACE ALL/, trace);
    for (const key of overlaps) assert.ok(w.status.includes(key), 'status does not name ' + key + '; ' + trace);
    sameBundle(w.bundle(), local, 'the whole draft stays; ' + trace);
    sameBundle(clone(w.store().decodeBundleCode(w.store().exportBundleCode(w.draft.settings))), local, 'export of the draft');
    return quiet(w, disk);
  }
  // No overlap: the other writer's record, with exactly what A touched laid over it.
  const merged = clone(remote);
  for (const slot of contract.slots) if (touched.has('slot ' + slot.slot))
    codec.valuesOf(merged.settings, slot)[slot.setting] = codec.valuesOf(local.settings, slot)[slot.setting];
  for (const key of touched) {
    if (key.startsWith('preset ') && key !== 'preset order') {
      const id = key.slice(7), mine = local.presets.find(p => p.id === id), i = merged.presets.findIndex(p => p.id === id);
      if (!mine) { if (i >= 0) merged.presets.splice(i, 1); }
      else if (i >= 0) merged.presets[i] = mine;
      else merged.presets.push(mine);
    } else if (key.startsWith('metadata ')) {
      const name = key.slice(9);
      if (local[name] === undefined) delete merged[name]; else merged[name] = local[name];
    }
  }
  if (touched.has('preset order')) {
    const rank = id => { const at = ids(local).indexOf(id); return at < 0 ? local.presets.length : at; };
    merged.presets.sort((a, b) => rank(a.id) - rank(b.id));
  }
  assert.match(w.status, other === 'none' ? /^Saved$/ : /^Saved; merged a change saved elsewhere$/, trace);
  const saved = decode(disk.disk.get(CURRENT));
  assert.deepEqual([...changedKeys(merged, saved)].filter(key => key !== 'preset order'), [], 'disk after ' + trace);
  // Presets the other writer's record already had keep its order unless A reordered; an addition may sit anywhere.
  const kept = bundle => ids(bundle).filter(id => ids(remote).includes(id) && ids(merged).includes(id));
  assert.deepEqual(kept(saved), kept(merged), 'preset order after ' + trace);
  sameBundle(w.bundle(), saved, 'menu after ' + trace);
  assert.notEqual(codec.classifyRecord(disk.disk.get(PREVIOUS)).kind, 'corrupt', 'backup after ' + trace);
}

// ---- Scenario 2: edits before the saved settings have loaded ----
// Values and ability conditions merge per cell, the player's edit winning on the cells they touched.
function boot(rng) {
  const saved = baseBundle();
  for (const slot of SLOTS) settingsOf(saved.settings, slot)[slot.key] = slot.values[0];
  const rule = slot => ({ slot: 1 + rng.int(4), minTier: 1 + rng.int(3), value: rng.pick(slot.values) });
  const conditions = () => Object.fromEntries(SLOTS.filter(() => rng.chance(0.5)).map(slot => [slot.slot, rule(slot)]));
  const older = conditions();
  if (Object.keys(older).length) saved.rules = older;
  // A reserved preset id is repaired on load; the unrepaired bytes must not become the backup.
  const reserved = rng.chance(0.25), backup = encode(baseBundle());
  const record = reserved ? frame({ v: contract.recordVersion, k: 'bundle', d: [3, '#123456'], p: [{ id: 'baked_default', name: 'Copied', d: [] }] }) : encode(saved);
  const disk = { disk: new Map([[CURRENT, record], [PREVIOUS, backup]]) };
  const w = writer(disk, { navLatencySec: rng.pick([0.5, 2, 6]) });
  const expected = reserved ? decode(record) : clone(saved);
  w.run(rng.pick([0, 700, 900, 1200]));
  const hydrated = w.store().isHydrated(), writes = w.page.writes;
  const imported = !reserved && rng.chance(0.5);
  if (imported) {
    const settings = clone(contract.defaults), slot = rng.pick(SLOTS), rules = conditions();
    if (rng.chance(0.5)) settingsOf(settings, slot)[slot.key] = slot.values[1];
    w.store().importSettingsCode(w.harness.$.HPColorsV3Sharing.exportSettingsCode(settings, rules).code);
    expected.settings = settings; expected.rules = rules;
  } else {
    // Also a change back to the default, which still overrides the saved value.
    for (let i = 1 + rng.int(3); i > 0; i--) {
      const slot = rng.pick(SLOTS), settings = clone(w.draft.settings);
      if (rng.chance(0.4)) {
        const rules = clone(w.draft.rules);
        rules[slot.slot] = rule(slot);
        w.commit(settings, rules);
        // Sometimes taken back again: the cell then holds no condition, whatever the save had there.
        if (rng.chance(0.3)) { delete rules[slot.slot]; w.commit(settings, rules); }
        expected.rules = { ...expected.rules };
        if (rules[slot.slot]) expected.rules[slot.slot] = rules[slot.slot]; else delete expected.rules[slot.slot];
        continue;
      }
      settingsOf(settings, slot)[slot.key] = slot.values[1 + rng.int(2)];
      w.commit(settings, w.draft.rules);
      if (!hydrated && rng.chance(0.3)) {
        settingsOf(settings, slot)[slot.key] = settingsOf(contract.defaults, slot)[slot.key];
        w.commit(settings, w.draft.rules);
      }
      settingsOf(expected.settings, slot)[slot.key] = settingsOf(settings, slot)[slot.key];
    }
  }
  if (!hydrated) assert.equal(w.page.writes, writes, 'a write before the load finished');
  for (let i = rng.int(3); i > 0; i--) { w.reinclude(rng.chance(0.5)); w.run(rng.pick([0, 300, 1500])); }
  w.run(20000);
  invariants(w, disk);
  assert.match(w.status, /^Saved/);
  if (expected.rules && !Object.keys(expected.rules).length) delete expected.rules;
  if (imported && !hydrated) assert.ok(w.seen.has('Saved; settings import replaced all saved settings'), 'the replacement was not announced');
  if (reserved) {
    expected.presets[0].id = w.bundle().presets[0].id; // the repair assigns a fresh id
    assert.notEqual(expected.presets[0].id, 'baked_default');
  }
  sameBundle(decode(disk.disk.get(CURRENT)), expected, 'disk');
  sameBundle(w.bundle(), expected, 'menu');
  if (reserved) assert.equal(disk.disk.get(PREVIOUS), backup, 'repaired bytes were rotated into the backup');

  // The same player, still alone, loads the save again (a reloaded script, a recreated layout or page) and edits on,
  // before or after that load has finished: nobody else wrote, so nothing is ever a conflict.
  for (let round = 1 + rng.int(3); round > 0; round--) {
    if (rng.chance(0.5)) w.reinclude(rng.chance(0.5)); else w.page.reloadPage();
    w.run(rng.pick([0, 300, 3000]));
    const slot = rng.pick(SLOTS), settings = clone(w.draft.settings), rules = clone(w.draft.rules);
    if (rng.chance(0.5)) rules[slot.slot] = rule(slot);
    else if (rng.chance(0.5)) delete rules[slot.slot];
    else settingsOf(settings, slot)[slot.key] = rng.pick(slot.values);
    w.commit(settings, rules);
    expected.settings = clone(settings);
    if (Object.keys(rules).length) expected.rules = clone(rules); else delete expected.rules;
    w.run(rng.pick([0, 700, 20000]));
  }
  w.run(130000);
  invariants(w, disk);
  assert.deepEqual([...w.seen].filter(text => /CONFLICT|UNAVAILABLE/.test(text)), [], 'a lone player was refused');
  sameBundle(decode(disk.disk.get(CURRENT)), expected, 'disk after the second load');
  sameBundle(w.bundle(), expected, 'menu after the second load');
  // What a reloaded script would inherit: every edit made before the load is merged, none is still marked as pending one.
  const session = w.store().retire().session;
  assert.deepEqual([session.hydrated, session.preloadRules, session.preloadAllRules], [true, {}, 0], 'pre-load marks kept');
}

// ---- Scenario 3: both records unreadable; only a confirmed reset, against those bytes, may replace them ----
function unreadable(rng, seed) {
  const disk = { disk: new Map([[CURRENT, 'bad'], [PREVIOUS, 'also bad']]) }, w = writer(disk, { replyLatencySec: 0.05 });
  w.run(2500);
  assert.match(w.status, /unreadable; confirm reset/);
  const mine = clone(w.draft.settings);
  mine.side.enemy.barColorLow = '#112233';
  w.commit(mine);
  assert.equal(w.store().resetUnreadableSave(false), false);
  w.run(20000);
  assert.equal(w.page.writes, 0, 'written without confirmation');
  const theirs = { ...baseBundle(), presets: [preset('theirs')] }, junk = 'also junk';
  const meanwhile = [null, junk, encode(theirs), newerRecord(rng)][(seed >> 4) % 4];
  const early = meanwhile !== junk && rng.chance(0.5);
  if (meanwhile && early) disk.disk.set(CURRENT, meanwhile);
  w.store().resetUnreadableSave(true);
  w.run(350);
  if (meanwhile && !early) disk.disk.set(CURRENT, meanwhile);
  const reincluded = rng.chance(0.6);
  if (reincluded) w.reinclude(rng.chance(0.5));
  w.run(60000);
  invariants(w, disk);
  assert.equal(disk.disk.get(PREVIOUS), 'also bad', 'corrupt bytes never rotate');
  if (!meanwhile) {
    assert.equal(w.status, 'Saved');
    sameBundle(decode(disk.disk.get(CURRENT)), { settings: mine, presets: [] }, 'reset');
    return;
  }
  assert.equal(disk.disk.get(CURRENT), meanwhile, 'the stale reset replaced a repaired record');
  if (meanwhile === junk) {
    // The confirmation belonged to the old bytes. A later repair keeps the draft and merges it.
    assert.match(w.status, /unreadable; confirm reset/);
    disk.disk.set(CURRENT, encode(theirs));
    w.reinclude(rng.chance(0.5));
    w.run(20000);
    theirs.settings.side.enemy.barColorLow = mine.side.enemy.barColorLow;
    sameBundle(decode(disk.disk.get(CURRENT)), theirs, 'disk after the repair');
    assert.match(w.status, /^Saved/);
    return;
  }
  // A reincluded store loads the repaired record again, so its status says only that nothing is outstanding.
  assert.match(w.status, codec.classifyRecord(meanwhile).kind === 'newer' ? /^Save from a newer version$/
    : reincluded ? /^Saved/ : /^Saved data changed; reset cancelled$/);
}

// ---- Scenario 4: storage stops working for a while; the draft is saved once it works again ----
function outage(rng) {
  const disk = { disk: new Map([[CURRENT, encode(baseBundle())]]) }, w = writer(disk);
  w.run(2500);
  const before = disk.disk.get(CURRENT), base = w.bundle();
  const fault = rng.pick([
    { dropTitle: title => title.includes('"o":"w"') }, { dropTitle: title => title.includes('"o":"r"') || title.includes('"o":"w"') },
    { quotaChars: 0 }, { capabilities: ['vkeys'] },
  ]);
  if (fault.capabilities) w.page.reloadPage();
  Object.assign(w.page.options, fault);
  const local = edit(rng, base, 'mine', rng.pick(['add', 'rename', 'slot', 'meta']));
  apply(rng, w, base, local);
  // A missing capability is only seen by a page that says hello again.
  if (fault.capabilities) {
    w.reinclude(true);
    w.run(5000);
    assert.equal(w.status, 'UNAVAILABLE', 'an incompatible page is given up at once, not after a timeout');
  }
  w.run(45000);
  assert.equal(w.status, 'UNAVAILABLE', Object.keys(fault) + '');
  // Lost replies may hide a commit; otherwise nothing was stored.
  if (disk.disk.get(CURRENT) !== before) sameBundle(decode(disk.disk.get(CURRENT)), local, 'disk during the outage');
  Object.assign(w.page.options, { dropTitle: null, quotaChars: Infinity, capabilities: ['vkeys', 'cas', 'latest'] });
  if (fault.capabilities) w.page.reloadPage();
  // With or without another edit.
  let expected = local;
  if (rng.chance(0.5)) { expected = edit(rng, local, 'more', 'slot'); apply(rng, w, local, expected); }
  w.run(90000);
  invariants(w, disk);
  assert.equal(w.status, 'Saved');
  sameBundle(decode(disk.disk.get(CURRENT)), expected, 'disk after the outage');
}

property('two writers of one save never lose work silently', 96, (rng, seed) => {
  // Three seeds in four race the other writer; the rest start before the load, over an unreadable save or in an outage.
  if (seed % 4 < 3) return race(rng, seed - (seed >> 2));
  return [boot, unreadable, boot, outage][(seed >> 2) % 4](rng, seed);
});

// Each exchange has its own timeout: a save of many chunks may take far longer than one. Events may name the panel or not.
property('a save of many chunks is written once and read back over a slow page', 1, () => {
  const disk = { disk: new Map() }, w = writer(disk), route = w.panel.events;
  for (const name of ['HTMLTitle', 'HTMLURLChanged']) { const handler = route[name]; route[name] = (...args) => handler(args.at(-1)); }
  w.run(2500);
  const bundle = { ...w.bundle(), heroPresets: { ['hero_' + 'z'.repeat(60000)]: 'baked_default' } };
  w.store().replaceBundle(clone(bundle));
  w.run(20000);
  assert.equal(w.status, 'Saved');
  const writes = w.page.requests.filter(request => request.o === 'w');
  assert.ok(writes.length > 17 && writes.length === writes[0].n, writes.length + ' chunk writes');
  const again = writer(disk);
  again.run(20000);
  sameBundle(again.bundle(), bundle, 'read back');
});

// Every slider tick once encoded the whole preset library, and a preset change encoded it twice.
property('a settings edit is encoded only by its write; a preset change is checked and written from one encoding', 3, rng => {
  const disk = { disk: new Map([[CURRENT, encode(baseBundle())]]) }, w = writer(disk, { replyLatencySec: 0.05 });
  w.run(2500);
  for (let step = 0; step < 6; step++) {
    const kind = rng.pick(['slot', 'add', 'rename', 'meta']), before = w.bundle(), count = 1 + rng.int(4);
    w.encodes = 0;
    let next = before;
    for (let i = 0; i < count; i++) {
      const after = edit(rng, next, `s${step}-${i}`, kind);
      apply({ chance: () => false }, w, next, after); next = after;
    }
    assert.equal(w.encodes, kind === 'slot' ? 0 : count, kind + ' before the write');
    w.run(3000);
    assert.equal(w.status, 'Saved');
    assert.equal(w.encodes, kind === 'slot' ? 1 : count, kind + ' after the write');
  }
});

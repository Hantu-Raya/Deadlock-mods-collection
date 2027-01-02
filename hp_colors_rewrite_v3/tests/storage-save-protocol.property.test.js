'use strict';
// Properties of the save protocol (docs/SPEC.md, "Storage contract"), over the model of storage-model.js: an
// acknowledged edit is never lost, a newer-version save is never overwritten, one window alone never reaches CONFLICT,
// the backup holds the replaced record, no state stops saving without saying so, and a refused draft is left through
// the confirmed REPLACE ALL and only through it.
const assert = require('node:assert/strict');
const test = require('node:test');
const model = require('./storage-model');
const configs = require('./storage-model-configs');
const { CURRENT, PREVIOUS, launch, profile } = require('./storage-fixture');
const { propRng, seeds } = require('./seeded');

const { codec, contract, decoded } = model;
const CELL = contract.slots.find(slot => slot.key === 'enemyBarColorLow').slot;
const clone = value => JSON.parse(JSON.stringify(value));

// Depth per scenario: the suite's share of the exploration (HPV3_MODEL_DEPTH raises it for a deeper run).
const DEPTH = { shared: 6, preset: 5, replace: 4, single: 4, cold: 6, late: 5, newer: 5 };
for (const [name, config] of Object.entries(configs)) {
  test(`model: every ${name} state up to depth ${process.env.HPV3_MODEL_DEPTH || DEPTH[name]} keeps the save protocol`, () => {
    const result = model.explore(config, { depth: Number(process.env.HPV3_MODEL_DEPTH) || DEPTH[name], stopAt: 1 });
    assert.deepEqual(result.violations.map(v => `${v.violation} after ${v.path.join(' ')}`), []);
    assert.equal(result.truncated, false);
    if (name === 'preset' || name === 'replace') assert.ok(result.recoveries > 0, 'no refused draft was reached');
  });
}

// ---------------------------------------------------------------- scenarios
function world(seed = {}, names = ['A'], extra = {}) {
  return model.boot({ seed, contexts: Object.fromEntries(names.map(name => [name, { edits: [] }])), ...extra });
}
function edit(c, change, mode = '', confirmed) {
  const draft = clone(c.draft);
  change(draft);
  c.draft = draft;
  return c.store.change(clone(draft), mode, undefined, confirmed);
}
const low = value => draft => { draft.settings.side.enemy.barColorLow = value; };
const rename = value => draft => { draft.presets.find(preset => preset.id === 'p0').name = value; };
// Another window, or another machine state, replaces the current record.
function foreign(w, change) {
  const bundle = clone(decoded(w.disk.get(CURRENT)));
  change(bundle);
  const record = codec.encodeRecord(bundle);
  w.disk.set(CURRENT, record);
  return record;
}
// Only this window's messages and timers, until it has nothing left to do within `seconds`.
function drive(w, c, seconds = 20) {
  const until = c.now + seconds * 1000;
  for (let step = 0; step < 200; step++) {
    if (c.requests.length) model.deliverRequest(w, c);
    else if (c.replies.length) model.deliverReply(c, false);
    else if (c.timers.some(timer => timer.due <= until)) model.fireTimer(c);
    else return;
  }
  assert.fail('the window never went quiet: ' + c.status);
}
// The pending write reaches the page and is committed; the acknowledgement is lost and the exchange times out.
function loseAcknowledgement(w, c) {
  model.fireTimer(c);
  while (c.requests.length) model.deliverRequest(w, c);
  c.replies.length = 0;
  model.fireTimer(c);
}
const onDisk = w => decoded(w.disk.get(CURRENT));

test('a save the player already has never reads as a change made elsewhere (key order, rule color case, step noise)', () => {
  const variants = {
    'hidden flag added by the menu after settings': draft => { draft.presets[0].hidden = true; },
    'lower-case condition color from an imported code': draft => { draft.rules = { [CELL]: { slot: 1, minTier: 1, value: '#abcdef' } }; },
    'preset number one float step off': draft => { draft.presets[0].settings.shared.lowThreshold += 1e-10; },
  };
  for (const [name, variant] of Object.entries(variants)) {
    const w = world(), A = w.contexts.A;
    edit(A, variant, 'bundle');
    model.complete(w);
    assert.equal(A.status, 'Saved', name);
    foreign(w, bundle => { bundle.settings.side.ally.barColorLow = '#0000AA'; });
    edit(A, draft => {
      rename('MINE')(draft);
      if (draft.rules) draft.rules[CELL].minTier = 2;
    }, 'bundle');
    model.complete(w);
    assert.equal(A.status, 'Saved; merged a change saved elsewhere', name);
    assert.equal(onDisk(w).presets[0].name, 'MINE', name);
    assert.equal(onDisk(w).settings.side.ally.barColorLow, '#0000AA', name);
  }
});

test('an edit after a lost acknowledgement still moves the record it replaces into the backup', () => {
  const w = world(), A = w.contexts.A;
  edit(A, low('#000001'));
  loseAcknowledgement(w, A);
  const first = w.disk.get(CURRENT);
  edit(A, low('#000002'));
  model.complete(w);
  assert.equal(A.status, 'Saved');
  assert.equal(onDisk(w).settings.side.enemy.barColorLow, '#000002');
  assert.equal(w.disk.get(PREVIOUS), first);
});

test('a write that landed is not replayed, even when the other window put our old value back', () => {
  const LOW = contract.defaults.side.enemy.barColorLow, ALLY = contract.defaults.side.ally.barColorLow;
  for (const reloadFirst of [false, true]) for (const unsent of [false, true]) {
    const name = `reloadFirst=${reloadFirst} unsent=${unsent}`;
    // A page that is down keeps A's load waiting, so A reads the save only after B's write landed.
    const w = model.boot({ seed: {}, contexts: { A: { edits: [], pageDown: reloadFirst }, B: { edits: [] } } }), { A, B } = w.contexts;
    edit(B, low('#00000B'));
    loseAcknowledgement(w, B);
    if (unsent) edit(B, draft => { draft.settings.side.ally.barColorLow = '#0000BB'; });
    if (reloadFirst) {
      drive(w, A);
      assert.equal(A.draft.settings.side.enemy.barColorLow, '#00000B', name + ': A sees what B wrote');
    } else edit(A, low('#00000C'));
    edit(A, low(LOW));
    edit(A, draft => { draft.settings.side.enemy.barColorHigh = '#0000AA'; });
    drive(w, A);
    assert.match(A.status, /^Saved/, name);
    model.complete(w);
    for (const [who, settings] of [['disk', onDisk(w).settings], ['B', B.draft.settings]]) {
      assert.equal(settings.side.enemy.barColorLow, LOW, name + ' ' + who);
      assert.equal(settings.side.enemy.barColorHigh, '#0000AA', name + ' ' + who);
      assert.equal(settings.side.ally.barColorLow, unsent ? '#0000BB' : ALLY, name + ' ' + who);
    }
    assert.match(A.status, /^Saved/, name);
    assert.match(B.status, /^Saved/, name);
  }
});

test('an undo whose write never reached the page is written again, not taken for landed because .prev holds it', () => {
  const HIGH = '#0000AA';
  for (const later of [false, true]) {
    const w = world(), A = w.contexts.A;
    edit(A, low('#000001'));
    model.complete(w);
    const before = w.disk.get(CURRENT);
    edit(A, low('#000002'));
    model.complete(w);
    edit(A, low('#000001'));
    // The undo and every retry of it are lost before the page, so the next thing this window does is read.
    for (let step = 0; step < 40 && A.status !== 'UNAVAILABLE'; step++) { model.fireTimer(A); A.requests.length = 0; }
    assert.equal(A.status, 'UNAVAILABLE');
    assert.equal(w.disk.get(PREVIOUS), before, 'the backup is byte for byte what the undo writes');
    if (later) edit(A, draft => { draft.settings.side.enemy.barColorHigh = HIGH; });
    model.complete(w);
    assert.equal(A.status, 'Saved', 'later=' + later);
    assert.equal(onDisk(w).settings.side.enemy.barColorLow, '#000001', 'later=' + later);
    assert.equal(onDisk(w).settings.side.enemy.barColorHigh, later ? HIGH : contract.defaults.side.enemy.barColorHigh);
    assert.equal(A.draft.settings.side.enemy.barColorLow, '#000001', 'later=' + later);
  }
});

// Random edits, undos and reloads of one or two windows, with writes acknowledged, lost before the page, or lost after
// the commit. A window that says Saved has its last edit of every slot on disk, unless another window saved a new edit
// of that slot over it. Three cases are left out, because the disk is the same as after another history. A window writes
// its saved edits again when the other puts back, byte for byte, a record this window had already written over, or saves
// twice or more before this window reads. A lost write counts as delivered when the other window had already saved
// exactly the record it carried.
const SLOTS = [['enemy', 'barColorLow'], ['enemy', 'barColorHigh'], ['ally', 'barColorLow']];
const slotOf = (bundle, [side, key]) => bundle.settings.side[side][key];
const isWrite = url => JSON.parse(decodeURIComponent(url.slice(url.indexOf('#') + 1))).o === 'w';

function randomRun(seed, windows) {
  const r = propRng(seed), names = ['A', 'B'].slice(0, windows), w = world({}, names), log = [];
  const state = Object.fromEntries(names.map(name => [name, { last: new Map(), undo: [] }]));
  const writtenOver = new Set(), foreignSince = Object.fromEntries(names.map(name => [name, 0]));
  const fromOthers = Object.fromEntries(names.map(name => [name, new Set()]));
  // A commit by window `writer`: which edits it delivered, and whose saved edit it rightly replaced.
  function landed(writer, fromRecord, toRecord) {
    const from = decoded(fromRecord), to = decoded(toRecord), again = writtenOver.has(writer + fromRecord) || foreignSince[writer] >= 2;
    writtenOver.add(writer + fromRecord);
    for (const name of names) foreignSince[name] = name === writer ? 0 : foreignSince[name] + 1;
    for (const name of names) if (name !== writer) fromOthers[name].add(toRecord);
    SLOTS.forEach((slot, index) => {
      const mine = state[writer].last.get(index), value = slotOf(to, slot), old = slotOf(from, slot);
      for (const other of names.filter(name => name !== writer)) {
        const theirs = state[other].last.get(index);
        if (theirs && old === theirs.value && value !== old && mine && mine.value === value && (mine.fresh || again)) theirs.replaced = true;
      }
      if (mine && mine.value === value) mine.fresh = false;
    });
  }
  // One message or timer of window `c`; false when it has nothing to do within 20 s.
  function step(c, lose) {
    if (c.requests.length) {
      if (lose === 'before' && isWrite(c.requests[0])) { c.requests.shift(); model.fireTimer(c); return 'lost'; }
      const write = isWrite(c.requests[0]), before = w.disk.get(CURRENT);
      model.deliverRequest(w, c);
      if (write && w.disk.get(CURRENT) !== before) {
        landed(c.name, before, w.disk.get(CURRENT));
        if (lose === 'after') { c.replies.length = 0; model.fireTimer(c); return 'lost'; }
      }
    } else if (c.replies.length) model.deliverReply(c, false);
    else if (c.timers.some(timer => timer.due <= c.now + 20000)) model.fireTimer(c);
    else return false;
    return true;
  }
  function run(c, lose) {
    for (let count = 0; count < 200; count++) { const done = step(c, lose); if (done !== true) return; }
    assert.fail(`seed ${seed}: ${c.name} never went quiet after ${log.join(' ')}`);
  }
  function settle() {
    for (let round = 0; round < 20; round++) {
      let busy = false;
      for (const name of names) {
        const c = w.contexts[name];
        if (c.requests.length || c.replies.length || c.timers.some(timer => timer.due <= c.now + 20000)) { busy = true; run(c); }
      }
      if (!busy) return;
    }
    assert.fail(`seed ${seed}: never settled after ${log.join(' ')}`);
  }
  function check() {
    const disk = decoded(w.disk.get(CURRENT));
    for (const name of names) {
      const c = w.contexts[name];
      if (c.tone !== 'ok' || !/^Saved/.test(c.status) || c.requests.length || c.replies.length) continue;
      for (const [index, mine] of state[name].last) {
        if (!mine.replaced) assert.equal(slotOf(disk, SLOTS[index]), mine.value,
          `seed ${seed}: ${name} says "${c.status}" without its ${SLOTS[index].join('.')} after ${log.join(' ')}`);
      }
    }
  }
  function change(name, index, value, remember) {
    const c = w.contexts[name], [side, key] = SLOTS[index], old = slotOf(c.draft, SLOTS[index]);
    if (old === value) return false;
    if (remember) state[name].undo.push([index, old]);
    state[name].last.set(index, { value, fresh: true, replaced: false });
    edit(c, draft => { draft.settings.side[side][key] = value; });
    if (fromOthers[name].has(codec.encodeRecord(c.draft)))
      for (const mine of state[name].last.values()) if (mine.fresh) mine.replaced = true;
    return true;
  }
  for (let round = 0; round < 24; round++) {
    const name = names[r(names.length)], c = w.contexts[name], op = r(10);
    let changed = false;
    if (op < 5) {
      const index = r(SLOTS.length), value = ['#000001', '#000002', contract.defaults.side[SLOTS[index][0]][SLOTS[index][1]]][r(3)];
      changed = change(name, index, value, true);
      log.push(`${name}:edit(${index},${value})`);
    } else if (op < 8 && state[name].undo.length) {
      const [index, value] = state[name].undo.pop();
      changed = change(name, index, value, false);
      log.push(`${name}:undo(${index},${value})`);
    } else if (op === 8) {
      model.apply(w, name + ':menuReload');
      log.push(name + ':reload');
    }
    const outcome = ['saved', 'before', 'after', 'pending'][r(4)];
    if (changed) log.push(outcome);
    if (outcome !== 'pending') run(c, outcome === 'saved' ? undefined : outcome);
    if (r(3) === 0) { settle(); log.push('settle'); }
    check();
  }
  settle();
  check();
}

test('PROP one and two windows: a window that says Saved has its last edits, whatever writes were lost', () => {
  for (const seed of [...seeds(30), 151]) for (const windows of [1, 2]) randomRun(seed, windows);
});

test('an undo back to the very record the window last read is not taken for landed when its write is lost', () => {
  const w = world({}, ['A', 'B']), { A, B } = w.contexts, read = w.disk.get(CURRENT);
  const loseWrite = () => { model.fireTimer(A); A.requests.length = 0; model.fireTimer(A); };
  edit(B, low('#00000B'));
  drive(w, B); // A has not seen it
  edit(A, low('#000001'));
  loseWrite();
  edit(A, low(contract.defaults.side.enemy.barColorLow)); // A's whole save is again the record it read
  loseWrite();
  assert.equal(w.disk.get(PREVIOUS), read);
  model.complete(w);
  assert.equal(A.status.slice(0, 5), 'Saved');
  assert.equal(onDisk(w).settings.side.enemy.barColorLow, contract.defaults.side.enemy.barColorLow);
});

test('a lost write that never landed is still saved over the other window\'s change', () => {
  const w = world({}, ['A', 'B']), { A, B } = w.contexts;
  edit(B, low('#00000B'));
  model.fireTimer(B);
  B.requests.length = 0; // the write never reaches the page
  model.fireTimer(B);
  edit(A, draft => { draft.settings.side.enemy.barColorHigh = '#0000AA'; });
  drive(w, A);
  assert.match(A.status, /^Saved/);
  model.complete(w);
  assert.equal(onDisk(w).settings.side.enemy.barColorLow, '#00000B');
  assert.equal(onDisk(w).settings.side.enemy.barColorHigh, '#0000AA');
  assert.match(B.status, /^Saved/);
});

test('a wall clock set back does not hold the retry of an unavailable save for as long as the step', () => {
  for (const back of [1000, 60000, 3600000]) {
    const w = world(), A = w.contexts.A;
    edit(A, low('#000001'));
    for (let step = 0; step < 40 && A.status !== 'UNAVAILABLE'; step++) { model.fireTimer(A); A.requests.length = 0; }
    assert.equal(A.status, 'UNAVAILABLE');
    A.now -= back;
    edit(A, low('#000002'));
    drive(w, A);
    assert.equal(A.status, 'Saved', `clock ${back} ms back`);
    assert.equal(onDisk(w).settings.side.enemy.barColorLow, '#000002');
  }
});

test('a write that landed and was then replaced by the other window is not replayed over it', () => {
  for (const unsent of [false, true]) {
    const w = world({}, ['A', 'B']), { A, B } = w.contexts;
    edit(B, low('#00000B'));
    loseAcknowledgement(w, B);
    if (unsent) edit(B, draft => { draft.settings.side.enemy.barColorHigh = '#0000BB'; });
    edit(A, low('#00000A'));
    drive(w, A);
    assert.match(A.status, /^Saved/);
    model.complete(w);
    assert.equal(onDisk(w).settings.side.enemy.barColorLow, '#00000A', 'unsent=' + unsent);
    assert.equal(onDisk(w).settings.side.enemy.barColorHigh, unsent ? '#0000BB' : contract.defaults.side.enemy.barColorHigh);
    assert.equal(B.draft.settings.side.enemy.barColorLow, '#00000A', 'B shows what is saved');
    assert.match(B.status, /^Saved/);
  }
});

test('an older save shown because the newest is unreadable is announced, at load and with the first write', () => {
  for (const broken of ['HPV2S1.00000000.e30', undefined]) {
    const w = world({}, ['A'], { loaded: false }), A = w.contexts.A;
    w.disk.set(PREVIOUS, w.disk.get(CURRENT));
    if (broken) w.disk.set(CURRENT, broken); else w.disk.delete(CURRENT);
    model.complete(w);
    assert.equal(A.tone, 'error');
    assert.match(A.status, /restored the one before it/);
    edit(A, low('#000004'));
    model.complete(w);
    assert.match(A.status, /restored the one before it/);
    edit(A, low('#000005'));
    model.complete(w);
    assert.equal(A.status, 'Saved');
  }
});

test('a save that could not be loaded at first is loaded once the page answers, without any edit', () => {
  const w = world({}, ['A'], { loaded: false }), A = w.contexts.A;
  foreignName(w, 'KEPT');
  A.pageDown = true;
  for (let step = 0; step < 20 && A.status !== 'UNAVAILABLE'; step++) {
    A.requests.length = 0;
    model.fireTimer(A);
  }
  assert.equal(A.status, 'UNAVAILABLE');
  model.complete(w);
  assert.equal(A.store.isHydrated(), true);
  assert.equal(A.draft.presets[0].name, 'KEPT');
  assert.equal(A.status, 'Saved');
});
function foreignName(w, name) { foreign(w, bundle => rename(name)(bundle)); }

// A and B rename the same preset: B is saved first, A is refused.
function refused(extra) {
  const w = world({}, ['A', 'B']), { A, B } = w.contexts;
  edit(B, rename('THEIRS'), 'bundle');
  drive(w, B);
  edit(A, rename('MINE'), 'bundle');
  if (extra) edit(A, extra, 'bundle');
  drive(w, A);
  assert.match(A.status, /^CONFLICT: preset p0 changed elsewhere; local draft not saved; .*REPLACE ALL/);
  return { w, A, B, theirs: w.disk.get(CURRENT) };
}
// What the menu does after the dialog: the pasted Bundle COPY of the draft replaces everything.
function replaceAll(c) {
  const code = model.sharing.exportBundleCode(c.draft);
  assert.equal(code.ok, true);
  c.draft = clone(model.sharing.importBundleCode(code.code).bundle);
  return c.store.change(clone(c.draft), 'bundle', undefined, true);
}

test('a refused draft never touches the other window until REPLACE ALL, and keeps saying so', () => {
  const { w, A, theirs } = refused();
  for (let i = 1; i <= 3; i++) {
    edit(A, low('#00010' + i));
    model.complete(w);
    assert.match(A.status, /^CONFLICT/);
    assert.equal(A.tone, 'error');
    assert.equal(w.disk.get(CURRENT), theirs);
  }
  // The undo step the menu takes after a REPLACE ALL, and every other bundle write, carry no confirmation.
  edit(A, rename('MINE AGAIN'), 'bundle');
  model.complete(w);
  assert.equal(w.disk.get(CURRENT), theirs);
});

test('confirmed REPLACE ALL saves the refused draft and keeps the replaced record as the backup, reload or not', () => {
  for (const reload of [false, true]) {
    const { w, A, theirs } = refused();
    if (reload) {
      const session = A.store.snapshot();
      A.store.dispose();
      A.store = A.$.HPColorsV3Persistence.create({ panel: A.panel, session,
        onLoad: bundle => { A.draft = clone(bundle); }, onStatus: (text, tone) => { A.status = text; A.tone = tone; } });
      A.store.start();
      model.complete(w);
      assert.match(A.status, /^CONFLICT/);
    }
    assert.equal(replaceAll(A), true);
    model.complete(w);
    assert.equal(A.status, 'Saved');
    assert.equal(onDisk(w).presets[0].name, 'MINE');
    assert.equal(w.disk.get(PREVIOUS), theirs);
    edit(A, low('#000006'));
    model.complete(w);
    assert.equal(A.status, 'Saved');
  }
});

test('REPLACE ALL that another window overtakes is refused once, leaves that write alone and can be confirmed again', () => {
  const { w, A } = refused();
  replaceAll(A);
  // A reads the record it was told to replace, then the other window writes before A's write arrives.
  const writing = () => A.requests.some(url => decodeURIComponent(url).includes('"o":"w"'));
  for (let step = 0; step < 50 && !writing(); step++) {
    if (A.requests.length) model.deliverRequest(w, A);
    else if (A.replies.length) model.deliverReply(A, false);
    else model.fireTimer(A);
  }
  assert.equal(writing(), true);
  const newest = foreign(w, rename('THEIRS 2'));
  model.complete(w);
  assert.match(A.status, /^CONFLICT: the save changed elsewhere/);
  assert.equal(w.disk.get(CURRENT), newest);
  edit(A, low('#000007'));
  model.complete(w);
  assert.match(A.status, /^CONFLICT/, 'the confirmation was spent');
  assert.equal(w.disk.get(CURRENT), newest);
  replaceAll(A);
  model.complete(w);
  assert.equal(A.status, 'Saved');
  assert.equal(onDisk(w).presets[0].name, 'MINE');
  assert.equal(w.disk.get(PREVIOUS), newest);
});

test('REPLACE ALL also leaves a draft that no longer fits the saved settings, and is no confirmation before a refusal', () => {
  const w = world(), A = w.contexts.A;
  foreign(w, bundle => { bundle.settings.shared.highThreshold = 44; });
  const theirs = w.disk.get(CURRENT);
  edit(A, draft => { draft.settings.shared.lowThreshold = 46; }, '', true);
  model.complete(w);
  assert.match(A.status, /^UNAVAILABLE: edits conflict .*REPLACE ALL/);
  assert.equal(w.disk.get(CURRENT), theirs);
  replaceAll(A);
  model.complete(w);
  assert.equal(A.status, 'Saved');
  assert.equal(onDisk(w).settings.shared.lowThreshold, 46);
  assert.equal(w.disk.get(PREVIOUS), theirs);
});

test('the refusal names Bundle COPY only when the draft fits one code', () => {
  const w = world({ wide: true }), A = w.contexts.A;
  edit(A, draft => {
    const wide = draft.presets[0].settings;
    for (let i = 2; i < 42; i++) draft.presets.push({ id: 'w' + i, name: 'W' + i, settings: clone(wide) });
  }, 'bundle');
  model.complete(w);
  foreign(w, rename('THEIRS'));
  edit(A, rename('MINE'), 'bundle');
  model.complete(w);
  assert.equal(model.sharing.exportBundleCode(A.draft).ok, false);
  assert.match(A.status, /^CONFLICT: preset p0 .*too large for one Bundle COPY/);
  assert.doesNotMatch(A.status, /export your draft with Bundle COPY/);
});

test('the bridge refuses to write before a read said what is there, and to reset what it could read', () => {
  const w = world({}, ['A'], { loaded: false }), A = w.contexts.A;
  A.store.dispose();
  A.requests.length = 0;
  const bridge = A.$.HPColorsV3StorageFactory.create({ panel: A.panel });
  const bundle = model.seedBundle();
  const refusals = [];
  assert.equal(bridge.allowReset(true), false);
  bridge.save(bundle, result => refusals.push(result.error));
  bridge.start();
  let loaded = null;
  bridge.load(result => { loaded = result.kind; });
  bridge.save(bundle, result => refusals.push(result.error));
  model.complete(w);
  assert.deepEqual(refusals, ['not_loaded', 'not_loaded']);
  assert.equal(loaded, 'valid');
  assert.equal(bridge.allowReset(true), false);
});

test('a record of several parts loads and saves although all parts together take longer than one timeout', () => {
  const bundle = model.seedBundle({ wide: true });
  for (let i = 2; i < 12; i++) bundle.presets.push({ id: 'w' + i, name: 'W' + i, settings: clone(bundle.presets[0].settings) });
  const record = codec.encodeRecord(bundle);
  assert.ok(record.length > 6000);
  const disk = profile({ [CURRENT]: record });
  const f = launch(disk, { replyLatencySec: 2, echoLatencySec: null });
  f.run(40000);
  assert.equal(f.status(), 'Saved');
  f.edit('#010203');
  f.run(40000);
  assert.equal(f.status(), 'Saved');
  assert.equal(codec.classifyRecord(disk.disk.get(CURRENT)).bundle.settings.side.enemy.barColorLow, '#010203');
});

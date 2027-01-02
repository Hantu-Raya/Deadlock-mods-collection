'use strict';
// BOUNDED exploration of the real persistence controller (hp_colors_v3_storage.js) against a bridge that may answer
// anything: every order of { edit, timer fires, load answers (6 kinds), save answers (4 kinds) }.
// The free bridge answers more than the real one can, so a rule that holds here holds for the real bridge to the same depth.
// Rules checked after every event:
//   A1 at most one scheduled job of the controller is pending (never two save or retry timers)
//   A2 a load and a save are never outstanding together
//   A3 the bridge is never disposed or recreated while a save is outstanding (so no possibly-committed write is forgotten)
//   A4 save() is only called after a load answered valid or absent (or a confirmed reset), never after newer / error / corrupt
//   A5 onLoad never runs twice for one load answer
// Run: node explore-persistence.js [depth=5]    depth 5 is exhaustive in a few seconds; then a wider search that
// visits each distinct flag state once (not exhaustive) runs until no new flag state appears.
const { bare, check, done } = require('./lib');
const DEPTH = Number(process.argv[2]) || 5;
const LOADS = ['valid', 'own', 'absent', 'newer', 'corrupt', 'error'], SAVES = ['ok', 'conflict', 'timeout', 'too_large'];
const base = bare(['settings', 'codec']);
const settingsContract = base.$.HPColorsV3Settings, codec = base.$.HPColorsV3Codec, sharing = base.$.HPColorsV3Sharing;
const storageSource = require('./lib').src('storage');
const vm = require('node:vm');
const row = settingsContract.controls.find(r => r.type === 'number' && r.side === 'enemy');

function run(path) {
  const jobs = [], violations = [];
  const $ = { Msg() {}, HPColorsV3Settings: settingsContract, HPColorsV3Codec: codec, HPColorsV3Sharing: sharing,
    Schedule(delay, fn) { const job = { fn, delay }; jobs.push(job); return job; },
    CancelScheduled(job) { const i = jobs.indexOf(job); if (i >= 0) jobs.splice(i, 1); } };
  vm.runInContext(storageSource, vm.createContext({ $, console, Date, JSON, Object, Math, Array, Number, String, Error, RangeError }), { filename: 'storage.js' });
  let generation = 0, edits = 0;
  function bridge() {
    const self = { id: ++generation, load: null, save: null, ok: false, disposed: false, match: 'none', lastSaved: null };
    const api = {
      start() { return true; },
      load(cb) { if (self.load) violations.push('two loads'); self.load = cb; self.ok = false; },
      save(bundle, cb, token) {
        if (!self.ok) violations.push('A4 save() before a usable load');
        if (self.save) violations.push('two saves');
        self.save = { cb, token, bundle };
      },
      dispose() { if (self.save) violations.push('A3 dispose with a save outstanding'); self.disposed = true; self.load = null; },
      snapshot() { return { currentMatch: self.match, unacked: [] }; },
      recreate() { if (self.save) violations.push('A3 recreate with a save outstanding'); current = bridge(); return current.api; },
      latest() {}, allowReset() { self.ok = true; return true; },
    };
    self.api = api; return self;
  }
  let current = bridge(), loads = 0, onLoads = 0, statuses = [];
  const controller = $.HPColorsV3Persistence.create({ bridge: current.api, panel: { IsValid: () => true, SetURL() {} },
    onStatus: text => statuses.push(text), onLoad: () => { onLoads++; } });
  controller.start();
  const bundleNow = () => { const b = { settings: JSON.parse(JSON.stringify(settingsContract.defaults)), presets: [] }; b.settings.side.enemy[row.key] = row.bounds[0] + row.step * (++edits % 5); return b; };
  const enabled = () => {
    const out = ['edit'];
    if (jobs.length) out.push('timer');
    if (current.load) for (const kind of LOADS) out.push('load:' + kind);
    if (current.save) for (const kind of SAVES) out.push('save:' + kind);
    return out;
  };
  const step = event => {
    if (event === 'edit') controller.change(bundleNow(), '');
    else if (event === 'timer') { const job = jobs.shift(); job.fn(); }
    else if (event.startsWith('load:')) {
      const kind = event.slice(5), cb = current.load; current.load = null; loads++; const before = onLoads;
      const stored = { settings: JSON.parse(JSON.stringify(settingsContract.defaults)), presets: [] };
      current.match = 'm' + loads; current.ok = kind === 'valid' || kind === 'own' || kind === 'absent';
      if (kind === 'valid') cb({ kind: 'valid', bundle: stored, match: current.match });
      else if (kind === 'own') cb({ kind: 'valid', bundle: current.lastSaved || stored, match: current.match, own: true, ownToken: current.lastToken || 0 });
      else if (kind === 'absent') cb({ kind: 'absent', match: 'none' });
      else if (kind === 'newer') cb({ kind: 'newer', bundle: stored, match: current.match });
      else if (kind === 'corrupt') cb({ kind: 'corrupt', match: current.match });
      else cb({ kind: 'error', error: 'timeout' });
      if (onLoads - before > 1) violations.push('A5 onLoad ran ' + (onLoads - before) + ' times for one answer');
    } else {
      const kind = event.slice(5), save = current.save; current.save = null;
      current.lastSaved = save.bundle; current.lastToken = save.token;
      if (kind === 'conflict') current.ok = false;
      save.cb(kind === 'ok' ? { ok: true } : { ok: false, error: kind, message: 'x' });
    }
    if (jobs.length > 1) violations.push('A1 ' + jobs.length + ' controller jobs pending');
    if (current.load && current.save) violations.push('A2 load and save outstanding together');
  };
  for (const event of path) { step(event); if (violations.length) break; }
  const snap = controller.snapshot();
  const key = [snap.hydrated, snap.blocked, !!snap.replacing, snap.conflicted, snap.conflicts, snap.resetPending, !!snap.pending, Math.min(snap.serial, 2),
    Object.keys(snap.touched).length > 0, !!current.load, !!current.save, jobs.length, jobs[0] ? jobs[0].delay >= 60 ? 'poll' : 'soon' : '', statuses[statuses.length - 1] || ''].join('|');
  return { violations, enabled: violations.length ? [] : enabled(), key };
}

// 1) exhaustive to DEPTH
let paths = 0, found = [];
(function walk(path) {
  const result = run(path); paths++;
  if (result.violations.length) { if (found.length < 5) found.push(path.join(' > ') + '  =>  ' + result.violations.join(', ')); return; }
  if (path.length < DEPTH) for (const event of result.enabled) walk(path.concat(event));
})([]);
check('exhaustive: every event order up to depth ' + DEPTH + ' keeps A1..A5', !found.length, paths + ' paths' + (found.length ? '; first: ' + found[0] : ''));
for (const line of found.slice(1)) console.log('     also: ' + line);

// 2) one path per distinct flag state, breadth first, until nothing new (evidence of saturation, not a proof)
const seen = new Map([[run([]).key, []]]); let frontier = [[]], level = 0, lastNew = 0, visited = 1, wide = [];
while (frontier.length && level < 40 && visited < 6000) {
  const next = []; level++;
  for (const path of frontier) for (const event of run(path).enabled) {
    const longer = path.concat(event), result = run(longer);
    if (result.violations.length) { if (wide.length < 5) wide.push(longer.join(' > ') + '  =>  ' + result.violations.join(', ')); continue; }
    if (!seen.has(result.key)) { seen.set(result.key, longer); next.push(longer); lastNew = level; visited++; }
  }
  frontier = next;
}
check('wide search: ' + seen.size + ' distinct flag states, the last new one at depth ' + lastNew + (frontier.length ? ' (stopped at the limit, not saturated)' : ' (saturated)') + ', keeps A1..A5', !wide.length, wide[0] || '');
for (const line of wide.slice(1)) console.log('     also: ' + line);
done('explore-persistence depth ' + DEPTH);

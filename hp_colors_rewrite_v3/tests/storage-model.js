'use strict';
// Explicit-state model of the save protocol (docs/SPEC.md, "Storage contract"). Every transition runs the real
// settings, codec and storage scripts and the real vendored page; this file only chooses what happens next: which
// context edits, which message the page or a context receives, loses or receives twice, which timer fires, when a page
// or a menu reloads, and when a newer build writes. A state is reached by replaying its action path from boot.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sourceRoot } = require('./boot-layout');
const { CURRENT, PREVIOUS } = require('./storage-fixture');

const authored = path.resolve(__dirname, '..');
const read = (relative, root = sourceRoot) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const script = (name, root) => read(`panorama/scripts/hp_colors_v3_${name}.js`, root);
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

// Read-only hooks for the state hash, inserted before the two frozen interfaces of the storage script. They need
// source text, so the search always runs the authored script; a build's staged one may be minified, and the scenarios
// (boot without a search) run that one as it ships.
function hook(source, anchor, code) {
  if (source.split(anchor).length !== 2) throw new Error('storage-model: anchor not unique: ' + anchor);
  return source.replace(anchor, () => code + anchor);
}
let hookedSource = script('storage', authored);
hookedSource = hook(hookedSource, 'return Object.freeze({\n      start: start,',
  '$.__bridge = function () { return [started, ready, unavailable, loaded, newerSave, unreadable, latestSupported,' +
  ' urlSeen, !!helloId, helloId, active && [active.op, active.key, active.part, active.total, active.match, active.messageId,' +
  ' active.record], queue.map(function (r) { return [r.op, r.key, r.record]; })]; };\n    ');
hookedSource = hook(hookedSource, 'return Object.freeze({\n      start: function ()',
  '$.__persist = function () { return [loading, gate, readonly, corrupt, inFlight, started, stopped, retries,' +
  ' Math.max(0, retryAt - Date.now()), timer !== null]; };\n    ');

const factory = (source, ...names) => new Function(...names, source);
const settingsScript = factory(script('settings'), '$', 'Date', 'Math');
const codecScript = factory(script('codec'), '$', 'Date', 'Math');
const storageScript = factory(script('storage'), '$', 'Date', 'Math');
const hookedStorageScript = factory(hookedSource, '$', 'Date', 'Math');
// fetch is shadowed: Node's own would queue a rejected request per page load, and a synchronous search never drains them.
const pageScript = factory(read('vendor/hpv2-store.js', authored), 'window', 'location', 'document', 'localStorage', 'fetch');

const base = {};
settingsScript(base, Date, Math);
codecScript(base, Date, Math);
const codec = base.HPColorsV3Codec, contract = base.HPColorsV3Settings;

// ---------------------------------------------------------------- entities an edit can change
const ENTITY = {
  low: {
    read: bundle => bundle.settings.side.enemy.barColorLow,
    write: (draft, value) => { draft.settings.side.enemy.barColorLow = value; },
  },
  high: {
    read: bundle => bundle.settings.side.enemy.barColorHigh,
    write: (draft, value) => { draft.settings.side.enemy.barColorHigh = value; },
  },
  name: {
    preset: true,
    read: bundle => (bundle.presets.find(preset => preset.id === 'p0') || {}).name,
    write: (draft, value) => { draft.presets.find(preset => preset.id === 'p0').name = value; },
  },
  remove: {
    preset: true,
    read: bundle => bundle.presets.some(preset => preset.id === 'p1') ? 'kept' : 'removed',
    write: draft => { draft.presets = draft.presets.filter(preset => preset.id !== 'p1'); },
  },
  rule: {
    read: bundle => ((bundle.rules || {})[RULE_CELL] || {}).value,
    write: (draft, value) => { draft.rules = Object.assign({}, draft.rules, { [RULE_CELL]: { slot: 1, minTier: 1, value } }); },
  },
};
const RULE_CELL = String(contract.slots.find(slot => slot.key === 'enemyBarColorLow').slot);
const color = (context, index) => '#' + (context === 'A' ? 'A' : 'B') + String(index).padStart(5, '0');

function seedBundle(options = {}) {
  const preset = (id, name) => ({ id, name, settings: clone(contract.defaults) });
  const bundle = { settings: clone(contract.defaults), presets: [preset('p0', 'ZERO'), preset('p1', 'ONE')] };
  if (options.rule) bundle.rules = { [RULE_CELL]: { slot: 1, minTier: 1, value: '#123456' } };
  if (options.wide) bundle.presets[0].settings = wideSettings();
  return bundle;
}
// Every color changed: one preset record then spans two page chunks.
function wideSettings() {
  const settings = clone(contract.defaults);
  let n = 0;
  for (const row of contract.controls) {
    if (row.type !== 'color') continue;
    const target = row.side === 'shared' ? settings.shared : settings.side[row.side];
    target[row.key] = '#' + (0x100000 + ++n).toString(16).toUpperCase();
  }
  return settings;
}

const frame = wire => {
  const payload = Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
  return 'HPV2S1.' + codec.checksum(payload) + '.' + payload;
};
const unframe = record => JSON.parse(Buffer.from(record.split('.')[2], 'base64url').toString('utf8'));
function decoded(record) {
  if (record === undefined) return null;
  const result = codec.classifyRecord(record);
  return result.kind === 'valid' ? result.bundle : null;
}

// ---------------------------------------------------------------- one world
function world(config, searched) {
  const disk = new Map();
  if (config.seed !== null) disk.set(CURRENT, codec.encodeRecord(seedBundle(config.seed || {})));
  const w = {
    disk, searched, newer: null, violations: [], history: {}, overwritten: {}, contexts: {},
    used: { loseRequest: 0, loseReply: 0, duplicate: 0, pageReload: 0, menuReload: 0, newer: 0, replaceAll: 0 },
  };
  for (const [name, spec] of Object.entries(config.contexts)) w.contexts[name] = context(w, name, spec);
  return w;
}

function record(w, violation) { if (!w.violations.includes(violation)) w.violations.push(violation); }

// Called for every change of the current record, whoever made it.
function noteChange(w, before, after, writer) {
  if (w.newer !== null && after !== w.newer) record(w, 'P2 a newer-version save was overwritten');
  if (writer && before !== undefined && decoded(before) && w.disk.get(PREVIOUS) !== before)
    record(w, 'P4 the backup does not hold the record the last write replaced');
  const from = decoded(before), to = decoded(after);
  if (!to) return;
  for (const [key, entity] of Object.entries(ENTITY)) {
    const previous = from ? entity.read(from) : undefined, next = entity.read(to);
    if (previous === next) continue;
    if (previous !== undefined) (w.overwritten[key] = w.overwritten[key] || []).push(previous);
    // A confirmed REPLACE ALL restores what its window shows, older values included.
    if (next !== undefined && (w.overwritten[key] || []).includes(next) && !(writer && writer.confirmed))
      record(w, `P1 ${key} went back to the overwritten value ${next}`);
    (w.history[key] = w.history[key] || []).push(next);
  }
}

function context(w, name, spec) {
  const c = {
    name, spec, now: 1000, timers: [], handle: 0, requests: [], replies: [], handlers: {}, page: null,
    pageDown: spec.pageDown === true, status: '', tone: '', edits: {}, done: 0, store: null, $: null,
    draft: { settings: clone(contract.defaults), presets: [] },
  };
  c.FakeDate = { now: () => c.now };
  c.math = Object.create(Math);
  c.math.random = () => name === 'A' ? 0.25 : 0.75;
  c.panel = {
    IsValid: () => true,
    SetURL(url) { c.requests.push(url); },
  };
  c.$ = {
    Msg() {}, HPColorsV3Codec: codec, HPColorsV3Settings: contract, HPColorsV3Sharing: base.HPColorsV3Sharing,
    Schedule(seconds, callback) { c.timers.push({ handle: ++c.handle, due: c.now + seconds * 1000, callback }); return c.handle; },
    CancelScheduled(handle) {
      const index = c.timers.findIndex(timer => timer.handle === handle);
      if (index < 0) throw new Error('gone');
      c.timers.splice(index, 1);
    },
    RegisterEventHandler(event, panel, callback) { c.handlers[event] = callback; },
  };
  (w.searched ? hookedStorageScript : storageScript)(c.$, c.FakeDate, c.math);
  attach(w, c, undefined);
  return c;
}

function attach(w, c, session) {
  c.store = c.$.HPColorsV3Persistence.create({
    panel: c.panel, session,
    onLoad: bundle => { c.draft = clone(bundle); },
    onStatus: (text, tone) => {
      c.status = text; c.tone = tone;
      if (tone === 'ok') acknowledged(w, c);
      if (w.oneWriter && /^CONFLICT|edits conflict/.test(text)) record(w, 'P3 one writer alone reached ' + text.slice(0, 40));
    },
    onResetAvailable() {},
  });
  c.store.start();
}

function reloadMenu(w, c) {
  const session = c.store.snapshot();
  c.store.dispose();
  attach(w, c, session);
}

// "Saved": every value this context last set has been on disk.
function acknowledged(w, c) {
  for (const [key, value] of Object.entries(c.edits))
    if (!(w.history[key] || []).includes(value))
      record(w, `P1 ${c.name} shows "${c.status.slice(0, 40)}" but its ${key}=${value} never reached the disk`);
}

function loadPage(w, c, url) {
  const location = { href: url, hash: new URL(url).hash };
  const page = { location, handle: null };
  const window = { addEventListener: (event, callback) => { page.handle = callback; } };
  const document = { set title(value) { c.replies.push(value); } };
  const localStorage = {
    getItem: key => w.disk.has(key) ? w.disk.get(key) : null,
    setItem: (key, value) => {
      const before = w.disk.get(CURRENT);
      w.disk.set(key, String(value));
      if (key === CURRENT && before !== value) noteChange(w, before, value, c);
    },
    removeItem: () => record(w, 'the v3 bridge deleted a key'),
  };
  c.page = page;
  pageScript(window, location, document, localStorage);
}

function deliverRequest(w, c) {
  const url = c.requests.shift();
  if (!c.page) {
    if (c.handlers.HTMLURLChanged) c.handlers.HTMLURLChanged(c.panel, url);
    return loadPage(w, c, url);
  }
  c.page.location.href = url;
  c.page.location.hash = new URL(url).hash;
  if (c.handlers.HTMLURLChanged) c.handlers.HTMLURLChanged(c.panel, url);
  c.page.handle();
}
function deliverReply(c, keep) {
  const title = keep ? c.replies[0] : c.replies.shift();
  c.handlers.HTMLTitle(c.panel, title);
}
function earliest(c) {
  let best = null;
  for (const timer of c.timers) if (!best || timer.due < best.due) best = timer;
  return best;
}
function fireTimer(c) {
  const timer = earliest(c);
  c.timers.splice(c.timers.indexOf(timer), 1);
  c.now = Math.max(c.now, timer.due);
  timer.callback();
}

const refused = c => /^CONFLICT|edits conflict/.test(c.status);
// Bundle COPY of the draft, pasted back into the Bundle box and confirmed with REPLACE ALL. False when the draft does
// not fit one code.
function replaceAll(c) {
  const code = base.HPColorsV3Sharing.exportBundleCode(c.draft);
  if (!code.ok) return false;
  c.draft = clone(base.HPColorsV3Sharing.importBundleCode(code.code).bundle);
  c.confirmed = true;
  c.store.change(clone(c.draft), 'bundle', undefined, true);
  return true;
}

function canEdit(c) {
  const next = c.spec.edits[c.done];
  if (!next) return false;
  return !ENTITY[next].preset || (c.store.presetEditError() === '' && c.draft.presets.length === 2);
}
function edit(c) {
  const key = c.spec.edits[c.done++], entity = ENTITY[key];
  const draft = clone(c.draft);
  const value = key === 'name' ? `${c.name}-${c.done}` : key === 'remove' ? 'removed' : color(c.name, c.done);
  entity.write(draft, value);
  c.draft = draft;
  if (c.store.change(clone(draft), entity.preset ? 'bundle' : '')) c.edits[key] = value;
}

// A newer build (one record version on, with a slot this build has never heard of) writes and rotates the backup.
function newerWrite(w) {
  const current = w.disk.get(CURRENT), wire = current ? unframe(current) : { v: 0, k: 'bundle', d: [], p: [] };
  wire.v = contract.recordVersion + 1;
  wire.d = wire.d.concat([9000, 1]);
  const next = frame(wire);
  if (current) w.disk.set(PREVIOUS, current);
  w.disk.set(CURRENT, next);
  w.newer = next;
}

// ---------------------------------------------------------------- actions
function actions(w, config) {
  const list = [], budget = config.budget || {};
  const spare = fault => w.used[fault] < (budget[fault] || 0);
  for (const c of Object.values(w.contexts)) {
    if (canEdit(c)) list.push(c.name + ':edit');
    if (c.requests.length) {
      list.push(c.name + ':request');
      if (!c.pageDown && spare('loseRequest')) list.push(c.name + ':loseRequest');
    }
    if (c.replies.length) {
      list.push(c.name + ':reply');
      if (spare('loseReply')) list.push(c.name + ':loseReply');
      if (spare('duplicate')) list.push(c.name + ':duplicate');
    }
    if (c.timers.length) list.push(c.name + ':timer');
    if (c.page && spare('pageReload')) list.push(c.name + ':pageReload');
    if (spare('menuReload')) list.push(c.name + ':menuReload');
    if (c.pageDown) list.push(c.name + ':pageUp');
    if (refused(c) && spare('replaceAll')) list.push(c.name + ':replaceAll');
  }
  if (w.newer === null && spare('newer')) list.push('env:newer');
  return list;
}

function apply(w, action) {
  const [name, kind] = action.split(':');
  if (kind === 'newer') { w.used.newer++; return newerWrite(w); }
  const c = w.contexts[name];
  if (kind === 'edit') edit(c);
  else if (kind === 'request') { if (c.pageDown) c.requests.shift(); else deliverRequest(w, c); }
  else if (kind === 'loseRequest') { w.used.loseRequest++; c.requests.shift(); }
  else if (kind === 'reply') deliverReply(c, false);
  else if (kind === 'loseReply') { w.used.loseReply++; c.replies.shift(); }
  else if (kind === 'duplicate') { w.used.duplicate++; deliverReply(c, true); }
  else if (kind === 'timer') fireTimer(c);
  // A reload runs the page script again over the address it shows: the last request runs a second time.
  else if (kind === 'pageReload') { w.used.pageReload++; loadPage(w, c, c.page.location.href); }
  else if (kind === 'menuReload') { w.used.menuReload++; reloadMenu(w, c); }
  else if (kind === 'pageUp') c.pageDown = false;
  else if (kind === 'replaceAll') { w.used.replaceAll++; replaceAll(c); }
  else throw new Error('unknown action ' + action);
}

// Fair completion: from here on the page is up, nothing is lost, and every message and timer is eventually handled.
function complete(w, limit = 400) {
  for (const c of Object.values(w.contexts)) c.pageDown = false;
  const all = Object.values(w.contexts);
  for (let step = 0; step < limit; step++) {
    const asking = all.find(c => c.requests.length);
    if (asking) { deliverRequest(w, asking); continue; }
    const answering = all.find(c => c.replies.length);
    if (answering) { deliverReply(answering, false); continue; }
    let next = null;
    for (const c of all) {
      const timer = earliest(c);
      if (timer && (!next || timer.due - c.now < next.wait)) next = { c, wait: timer.due - c.now };
    }
    if (!next) return true;
    fireTimer(next.c);
  }
  return false;
}

// Properties of the quiescent state a fair run ends in.
function quiescent(w) {
  const before = w.violations.length;
  if (!complete(w)) record(w, 'P5 the protocol never went quiet');
  for (const c of Object.values(w.contexts)) {
    const unsaved = Object.entries(c.edits).filter(([key, value]) => !(w.history[key] || []).includes(value));
    if (c.tone === 'busy') record(w, `P5 ${c.name} is stuck on "${c.status}"`);
    if (unsaved.length && c.tone !== 'error')
      record(w, `P5 ${c.name} stopped saving ${unsaved.map(([key]) => key)} while showing "${c.status}" (${c.tone})`);
    if (w.newer === null && !c.store.isHydrated() && (c.tone !== 'error' || c.status === 'UNAVAILABLE'))
      record(w, `P6 ${c.name} never loaded the save although the page answers now ("${c.status}")`);
  }
  if (w.newer === null) for (const c of Object.values(w.contexts)) {
    if (refused(c) && c.store.isHydrated()) recovery(w, c);
    // REPLACE ALL needs a loaded save: a refusal before that would have no way out.
    else if (refused(c)) record(w, `P7 ${c.name} was refused before the save loaded ("${c.status.slice(0, 40)}")`);
  }
  return w.violations.slice(before);
}

// From a refused draft: an ordinary edit leaves the save alone and says so; the confirmed REPLACE ALL saves and keeps
// the replaced record as the backup.
function recovery(w, c) {
  w.recoveries = (w.recoveries || 0) + 1;
  const theirs = w.disk.get(CURRENT), draft = clone(c.draft);
  ENTITY.high.write(draft, color(c.name, 900));
  c.draft = draft;
  c.store.change(clone(draft), '');
  complete(w);
  if (w.disk.get(CURRENT) !== theirs) record(w, `P7 an ordinary edit after CONFLICT changed the save`);
  if (c.tone !== 'error') record(w, `P7 the refused draft is shown as "${c.status}" (${c.tone})`);
  if (!replaceAll(c)) return record(w, 'P7 the refused draft does not fit Bundle COPY');
  complete(w);
  const saved = decoded(w.disk.get(CURRENT));
  if (c.tone !== 'ok' || !saved || JSON.stringify(saved.presets.map(p => [p.id, p.name])) !==
      JSON.stringify(c.draft.presets.map(p => [p.id, p.name])) || saved.settings.side.enemy.barColorHigh !== color(c.name, 900))
    record(w, `P7 COPY then confirmed REPLACE ALL did not save ("${c.status}")`);
  else if (w.disk.get(PREVIOUS) !== theirs) record(w, 'P7 the replaced record is not the backup');
}

// Message ids, sequence numbers and clocks differ between equal states: rename ids by first appearance.
function stateKey(w) {
  const contexts = Object.values(w.contexts).map(c => [
    c.store.snapshot(), c.$.__persist(), c.$.__bridge(),
    c.timers.map(timer => timer.due - c.now),
    c.requests.map(url => decodeURIComponent(url.slice(url.indexOf('#') + 1))),
    c.replies.map(title => title.replace(/,"q":\d+/, '')),
    c.draft, c.status, c.tone, c.edits, c.done, c.pageDown,
    c.page && decodeURIComponent(c.page.location.hash.slice(1)),
  ]);
  // The properties only ask whether a value was ever saved or overwritten, never in which order.
  const sets = values => Object.keys(values).sort().map(key => [key, [...new Set(values[key])].sort()]);
  const text = JSON.stringify([w.disk.get(CURRENT), w.disk.get(PREVIOUS), w.newer, sets(w.history), sets(w.overwritten),
    w.used, contexts]);
  const names = new Map();
  return crypto.createHash('md5').update(text.replace(/v3-[a-z0-9]+\.\d+-\d+/g, id => {
    if (!names.has(id)) names.set(id, '#' + names.size);
    return names.get(id);
  })).digest('base64');
}

function boot(config, searched = false) {
  const w = world(config, searched);
  w.oneWriter = Object.keys(config.contexts).length === 1;
  if (config.loaded !== false) {
    // Contexts whose page answers have loaded the save before the explored part starts.
    const all = Object.values(w.contexts).filter(c => !c.pageDown);
    for (let step = 0; step < 60 && all.some(c => c.requests.length || c.replies.length); step++) {
      const asking = all.find(c => c.requests.length);
      if (asking) deliverRequest(w, asking); else deliverReply(all.find(c => c.replies.length), false);
    }
  }
  return w;
}

function replay(config, actionPath) {
  const w = boot(config, true);
  for (const action of actionPath) apply(w, action);
  return w;
}

// Breadth first, so the first path found for a violation is a shortest one. Every state up to `depth` actions is
// visited once (equal state hashes are one state); each new state is also completed fairly and checked. The claim of a
// run is "no violation within `depth` complete levels": states still in `frontier` were checked, not expanded.
function explore(config, { depth, maxStates = Infinity, stopAt = Infinity, onLevel } = {}) {
  const seen = new Map(), violations = new Map();
  const note = (list, actionPath, fair) => {
    for (const violation of list) {
      const kind = violation.replace(/#?[AB]0+\d|[AB]-\d/g, '*');
      if (!violations.has(kind)) violations.set(kind, { violation, path: actionPath, fair });
    }
  };
  const start = boot(config, true);
  seen.set(stateKey(start), 0);
  let frontier = [[]], reached = 0, transitions = 0, truncated = false, recoveries = 0;
  for (let level = 1; level <= depth && frontier.length && violations.size < stopAt; level++) {
    const next = [];
    for (const actionPath of frontier) {
      const enabled = actions(replay(config, actionPath), config);
      for (const action of enabled) {
        const childPath = actionPath.concat(action);
        const child = replay(config, childPath);
        transitions++;
        note(child.violations, childPath, false);
        const key = stateKey(child);
        if (seen.has(key)) continue;
        seen.set(key, level);
        if (!child.violations.length) {
          next.push(childPath);
          note(quiescent(child), childPath, true);
          recoveries += child.recoveries || 0;
        }
        if (seen.size >= maxStates) { truncated = true; break; }
      }
      if (truncated) break;
    }
    if (truncated) break;
    frontier = next;
    reached = level;
    if (onLevel) onLevel({ depth: level, states: seen.size, transitions, frontier: next.length, recoveries,
      violations: [...violations.values()].map(v => `${v.violation} after ${v.path.join(' ')}`) });
  }
  return { states: seen.size, transitions, depth: reached, truncated, frontier: frontier.length, recoveries,
    violations: [...violations.values()] };
}

module.exports = { explore, boot, replay, quiescent, actions, apply, complete, deliverRequest, deliverReply, fireTimer,
  seedBundle, decoded, frame, unframe, codec, contract, sharing: base.HPColorsV3Sharing, ENTITY };

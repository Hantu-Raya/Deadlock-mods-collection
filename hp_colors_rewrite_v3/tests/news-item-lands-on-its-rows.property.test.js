'use strict';
// Rule news-item-lands-on-its-rows (news.test.js "ticket 36/39b" scroll examples). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, runInVm, sourceRoot } = require('./boot-layout');
const { computed } = require('./style-cascade');

const root = path.resolve(__dirname, '..');
const news = JSON.parse(fs.readFileSync(path.join(root, 'settings/news.json'), 'utf8'));
const record = JSON.parse(fs.readFileSync(path.join(root, 'settings/record.json'), 'utf8'));
const schema = JSON.parse(fs.readFileSync(path.join(root, 'settings/schema.json'), 'utf8'));
const pascal = text => String(text).replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^./, c => c.toUpperCase());
const copy = value => JSON.parse(JSON.stringify(value));
const dateOf = item => Date.parse(item.date + 'T00:00:00Z');
const sidesOf = row => row.side === 'side-aware' ? ['enemy', 'ally'] : [row.side];
const targetRows = item => item.targets.flatMap(target => {
  const row = schema.find(entry => entry.key === target.key);
  return (target.side ? [target.side] : sidesOf(row)).map(side => 'HPColors' + pascal(row.key) + (side === 'shared' ? '' : pascal(side)) + 'Row');
});
const pageOf = item => item.page || schema.find(entry => entry.key === item.targets[0].key).page;
const itemId = item => 'HPColorsNewItem' + pascal(item.id);

function menu(options = {}) {
  const b = loadLayout('hud_escape_menu.xml', { harnessOptions: { now: options.now === undefined ? dateOf(news[0]) : options.now } });
  if (options.missing) b.harness.contextPanel.FindChildTraverse(options.missing).valid = false;
  b.includeScripts();
  const h = b.harness; let api, hydrated = options.hydrated !== false;
  let bundle = { settings: copy(h.$.HPColorsV3Settings.defaults), presets: [], ...options.bundle };
  const commits = [];
  h.$.HPColorsV3Store = {
    attach(value) { api = value; (api.hydrateSettings || api.applySettings)(bundle.settings); },
    commit(config) { bundle.settings = copy(config.settings); commits.push('settings'); },
    getBundle() { return copy(bundle); }, isHydrated() { return hydrated; },
    replaceBundle(next) { bundle = copy(next); commits.push('bundle'); api.refreshPresets(); return true; },
    exportBundleCode(settings) { const result = h.$.HPColorsV3Sharing.exportBundleCode({ ...bundle, settings }); if (!result.ok) throw new Error(result.message); return result.code; },
    decodeBundleCode(text) { const result = h.$.HPColorsV3Sharing.importBundleCode(text); if (!result.ok) throw new Error(result.message); return result.bundle; },
  };
  b.onload(); h.$.HPColorsMenuToggle();
  const find = id => { const p = h.contextPanel.FindChildTraverse(id); assert.ok(p, id); return p; };
  const activate = id => { const fn = find(id).events.onactivate; assert.equal(typeof fn, 'function', id); fn(); };
  const shown = item => !find(itemId(item)).BHasClass('Gone');
  const reinclude = () => { runInVm(fs.readFileSync(path.join(sourceRoot, 'panorama/scripts/hp_colors_v3_menu.js'), 'utf8'), b.context); b.onload(); };
  return { b, h, find, activate, shown, commits, reinclude, bundle: () => copy(bundle), hydrate: value => { hydrated = value; } };
}

// Exhaustive: every NEW item x its page visited before or not x the side the player is viewing. The four cases of
// one item share a boot: booting costs more than the cases.
const cases = item => ['fresh', 'visited'].flatMap(visit => ['Enemy', 'Ally'].map(view => ({ visit, view, name: item.id + '/' + visit + '/' + view })));
test('PROP news: activating any item lands on one visible target row after its page has a layout', () => {
  for (const item of news) {
    const replay = process.env.PROP_CASE;
    if (replay && !replay.startsWith(item.id + '/')) continue;
    const m = menu();
    const page = () => m.find('HPColorsPage' + pascal(pageOf(item)));
    const runNext = m.h.scheduler.runNext.bind(m.h.scheduler);
    for (const { visit, view, name } of cases(item)) { try {
      m.h.scheduler.runNext = runNext;
      m.activate('HPColorsCardBarColorsSide' + view + 'Button');
      // A page shown before keeps its rows' old heights; a page never shown reports none until a later frame.
      if (visit === 'visited' && item.targets.length) { m.activate('HPColorsNavNewButton'); m.activate(itemId(item) + 'Button'); m.h.scheduler.runFor(2500); }
      let frames = 0, shownAt = -1, phase = 'click', reads = 0, read = 0;
      m.h.scheduler.runNext = () => { frames++; if (shownAt < 0 && page().BHasClass('Active')) shownAt = frames; return runNext(); };
      const scrolled = [];
      const laidOut = () => page().BHasClass('Active') && shownAt >= 0 && frames > shownAt;
      for (const id of targetRows(item)) {
        const row = m.find(id);
        // Jobs run one at a time here, so "laid out" also waits for a second look: the first read sees no layout.
        Object.defineProperty(row, 'actuallayoutheight', { configurable: true, get: () => (read = visit === 'visited' || laidOut() && reads++ > 0 ? 52 : 0) });
        row.ScrollParentToMakePanelFit = () => scrolled.push({ id, phase, landed: laidOut() && frames > shownAt + 1, height: read });
      }
      m.activate('HPColorsNavNewButton'); shownAt = -1;
      m.activate(itemId(item) + 'Button'); phase = 'later';
      const flashing = targetRows(item).filter(id => m.find(id).BHasClass('NewFlash'));
      assert.deepEqual(flashing, targetRows(item), 'every target row flashes');
      m.h.scheduler.runFor(2500);
      assert.deepEqual(targetRows(item).filter(id => m.find(id).BHasClass('NewFlash')), [], 'the flash ends');
      assert.equal(page().BHasClass('Active'), true, 'opens the item\'s page');
      if (!item.targets.length) continue;
      assert.ok(scrolled.length >= 1, 'scrolls');
      assert.equal(new Set(scrolled.map(entry => entry.id)).size, 1, 'one row');
      assert.ok(scrolled.every(entry => entry.phase === 'later' && entry.height > 0), 'never in the click frame, never without a layout');
      assert.ok(scrolled.at(-1).landed, 'the last scroll happens after the page was laid out again');
      const row = m.find(scrolled[0].id);
      let card = row; while (card && !card.BHasClass('HPC3Card')) card = card.GetParent();
      assert.ok(card && card.BHasClass('Active'), 'selects the target card');
      for (let panel = row; panel && panel !== m.h.contextPanel; panel = panel.GetParent()) assert.notEqual(computed(panel, 'visibility'), 'collapse', 'target visible: ' + (panel.id || panel.classes.join('.')));
      // A mixed-side item keeps the side being viewed and lands on it.
      if (targetRows(item).some(id => /EnemyRow$/.test(id)) && targetRows(item).some(id => /AllyRow$/.test(id))) {
        assert.equal(m.find('HPColorsMenuHost').BHasClass('HPC3SideAlly'), view === 'Ally', 'keeps the current side');
        assert.ok(!(view === 'Ally' ? /EnemyRow$/ : /AllyRow$/).test(scrolled[0].id), 'lands on the viewed side: ' + scrolled[0].id);
      }
    } catch (error) { throw new Error('case ' + name + ' (replay: PROP_CASE=' + name + '): ' + error.message.slice(0, 900), { cause: error }); }
      if (replay === name) break;
    }
  }
});

// Rule news-state-survives-navigation-and-reinclusion.
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const withRows = news.filter(item => item.targets.length);

test('PROP news state: a pending scroll belongs to the latest click and dies with any other navigation', () => {
  for (const seed of seeds(3)) { const LOG = []; try {
    const r = propRng(seed), m = menu(), scrolled = [];
    for (const id of new Set(withRows.flatMap(targetRows))) m.find(id).ScrollParentToMakePanelFit = () => scrolled.push(id);
    for (let step = 0; step < 14; step++) {
      const item = withRows[r(withRows.length)];
      if (!m.h.$.HPColorsMenuIsOpen()) m.h.$.HPColorsMenuToggle();
      m.activate('HPColorsNavNewButton'); m.activate(itemId(item) + 'Button');
      const wait = r(4), stop = ['close', 'page', 'item', 'reinclude', 'none'][r(5)];
      LOG.push(item.id + '+' + wait + stop);
      for (let i = 0; i < wait; i++) m.h.scheduler.runNext();
      let latest = targetRows(item);
      if (stop === 'close') m.h.$.HPColorsMenuToggle();
      else if (stop === 'page') m.activate(pageOf(item) === 'Units' ? 'HPColorsNavBarButton' : 'HPColorsNavUnitsButton');
      else if (stop === 'reinclude') m.reinclude();
      else if (stop === 'item') {
        const others = withRows.filter(other => !targetRows(other).some(id => latest.includes(id)));
        const other = others[r(others.length)];
        m.activate('HPColorsNavNewButton'); m.activate(itemId(other) + 'Button'); latest = targetRows(other);
      }
      scrolled.length = 0; m.h.scheduler.runFor(2500);
      const where = LOG.join(' ');
      if (stop === 'item' || stop === 'none') assert.deepEqual(scrolled.filter(id => !latest.includes(id)), [], 'only the latest item scrolls: ' + where);
      else assert.deepEqual(scrolled, [], 'no scroll after ' + stop + ': ' + where);
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

test('PROP news state: dismissals keep focus in the list and hold while the menu is still booting', () => {
  const controls = ['HPColorsBarColorEnabledEnemyToggle', 'HPColorsLowThresholdSlider', 'HPColorsUndoButton'];
  for (const seed of seeds(3)) { try {
    const r = propRng(seed), saved = news.filter(() => r(3) === 0).map(item => item.id);
    const m = menu({ bundle: { newsDismissed: saved }, missing: controls[seed % 3] });
    const gone = new Set(saved);
    const check = where => assert.deepEqual(news.filter(item => !m.shown(item)).map(item => item.id), news.filter(item => gone.has(item.id)).map(item => item.id), where);
    check('seed ' + seed + ': saved dismissals apply during a retrying boot');
    let focused = null;
    for (const item of news) m.find(itemId(item) + 'Button').SetFocus = () => { focused = item.id; };
    m.find('HPColorsNavNewButton').SetFocus = () => { focused = 'NEW tab'; };
    for (let left = news.filter(item => !gone.has(item.id)); left.length; left = news.filter(item => !gone.has(item.id))) {
      const item = left[r(left.length)];
      focused = null;
      if (left.length > 2 && r(12) === 0) { m.activate('HPColorsNewClearAllButton'); left.forEach(other => gone.add(other.id)); }
      else { m.activate(itemId(item) + 'DismissButton'); gone.add(item.id); }
      check('seed ' + seed + ' after ' + item.id);
      const next = news.find(other => !gone.has(other.id));
      assert.equal(focused, next ? next.id : 'NEW tab', 'seed ' + seed + ': focus after dismissing ' + item.id);
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

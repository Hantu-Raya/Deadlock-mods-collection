'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, runInVm, sourceRoot } = require('./boot-layout');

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
  // An item leaves the NEW tab 30 days after its date: by default a day on which every item still shows.
  const b = loadLayout('hud_escape_menu.xml', { harnessOptions: { now: options.now === undefined ? Math.min(...news.map(dateOf)) : options.now } });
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

module.exports = { root, news, record, schema, pascal, copy, dateOf, sidesOf, targetRows, pageOf, itemId, menu };

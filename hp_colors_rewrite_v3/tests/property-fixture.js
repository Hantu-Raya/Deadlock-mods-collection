'use strict';
// Shared by the preview property files: a booted Escape menu, the menu's own controls, and seeded choices.
const assert = require('node:assert/strict');
const { loadLayout, runInVm, latestPublishedConfig } = require('./boot-layout');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const COLORS = ['#102030', '#A0B0C0', '#FF0080', '#00FF00', '#123456', '#FEDCBA'];

function booted({ beforeScripts, beforeOnload } = {}) {
  const boot = loadLayout('hud_escape_menu.xml');
  const h = boot.harness, cache = new Map(); // The ESC tree is large and its panels live as long as the menu.
  const find = id => { let panel = cache.get(id); if (!panel || !panel.IsValid()) { panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); cache.set(id, panel); } return panel; };
  if (beforeScripts) beforeScripts(find);
  boot.includeScripts();
  if (beforeOnload) beforeOnload(h);
  boot.onload();
  return {
    boot, h, find,
    fire: (id, event = 'onactivate') => { const panel = find(id); assert.equal(typeof panel.events[event], 'function', id + ' ' + event); panel.events[event](); },
    preview: () => h.$.HPColorsV3Preview.inspect(),
    settings: () => latestPublishedConfig(h).settings,
    open: () => runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), boot.context),
    cancel: () => runInVm(boot.panelNode.attrs.oncancel, boot.context),
    jobs: name => h.scheduler.jobs.filter(job => job.fn && job.fn.name === name),
    pending: () => h.scheduler.jobs.filter(job => job.fn && /^preview(Step|Settle)$/.test(job.fn.name)),
  };
}
function randomValue(r, row) {
  if (row.type === 'boolean') return r(2) === 1;
  if (row.type === 'color') return COLORS[r(COLORS.length)];
  if (row.type === 'enum') return row.options[r(row.options.length)].value;
  const [min, max] = row.bounds, step = row.step || 1;
  return Math.round((min + step * r(Math.floor((max - min) / step) + 1)) * 100) / 100;
}
// The menu's own controls, so an edit takes the path a player's does.
function edit(m, row, value) {
  if (row.type === 'boolean') { if (m.find(row.toggleId).BHasClass('Checked') !== value) m.fire(row.toggleId); }
  else if (row.type === 'enum' && row.kind === 'segment') m.fire(row.options.find(o => o.value === value).id);
  else if (row.type === 'enum') { const list = m.find(row.id); list.SetSelected(list.FindDropDownMenuChild(row.options.find(o => o.value === value).id)); m.fire(row.id, 'oninputsubmit'); }
  else { const id = row.type === 'color' ? row.hexId : row.entryId; m.find(id).text = String(value); m.fire(id, 'ontextentrysubmit'); }
}
module.exports = { seeds, propRng, COLORS, booted, randomValue, edit };

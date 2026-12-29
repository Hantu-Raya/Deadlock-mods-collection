'use strict';
// PROP: a reset of a row, a group or a page puts exactly its rows back to their default and takes their ability
// conditions with them; every other value and condition stays.
// Past bug: resetting one row left its ability condition, so the reset value changed again at the ability's tier.
const test = require('node:test');
const assert = require('node:assert/strict');
const { profile, launch } = require('./storage-fixture');
const { loadLayout } = require('./boot-layout');
const { MockPanel } = require('../../scripts/hp-colors-panorama-test-adapter');
const { seeds, random, clone } = require('./seeded');

function booted() {
  const m = launch(profile(), { boot: () => {
    const fixture = loadLayout('hud_escape_menu.xml');
    new MockPanel('HexValue', fixture.harness.contextPanel.FindChildTraverse('HPColorsNativePicker'));
    return fixture;
  } });
  m.run(3000);
  const cache = new Map();
  const find = id => { let panel = cache.get(id); if (!panel || !panel.IsValid()) { panel = m.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); cache.set(id, panel); } return panel; };
  const fire = (id, event = 'onactivate') => { const fn = find(id).events[event]; assert.equal(typeof fn, 'function', id + ':' + event); fn(); };
  const contract = m.harness.$.HPColorsV3Settings, saved = () => clone(m.harness.$.HPColorsV3Store.getBundle());
  return { find, fire, saved, rows: Array.from(contract.controls), slots: Array.from(contract.slots), menu: contract.menu };
}
const valueOf = (settings, row) => (row.side === 'shared' ? settings.shared : settings.side[row.side])[row.key];
function other(r, row, value) {
  if (row.type === 'boolean') return value !== true;
  if (row.type === 'color') return r.pick(['#102030', '#A0B0C0', '#FF0080', '#00FF00'].filter(color => color !== value));
  if (row.type === 'enum') return r.pick(Array.from(row.options, o => o.value).filter(v => v !== value));
  return r.pick([row.bounds[0], row.bounds[1], row.default].filter(v => v !== value));
}
// A value through the row's own control, or an ability condition through its dialog.
function set(m, r, row, condition) {
  const value = other(r, row, valueOf(m.saved().settings, row));
  if (condition) m.fire(row.conditionId);
  if (row.type === 'boolean') m.fire(condition ? 'HPColorsConditionBooleanToggle' : row.toggleId);
  else if (row.type === 'enum') {
    const at = Array.from(row.options, o => o.value).indexOf(value);
    if (condition) m.fire('HPColorsConditionOption' + at);
    else if (row.kind === 'segment') m.fire(row.options[at].id);
    else { const list = m.find(row.id); list.SetSelected(list.FindDropDownMenuChild(row.options[at].id)); m.fire(row.id, 'oninputsubmit'); }
  } else {
    const field = condition ? (row.type === 'color' ? 'HPColorsConditionHex' : 'HPColorsConditionNumberEntry') : row.type === 'color' ? row.hexId : row.entryId;
    m.find(field).text = String(value); m.fire(field, 'ontextentrysubmit');
  }
  if (condition) m.fire(m.find('HPColorsConditionApplyButton').enabled ? 'HPColorsConditionApplyButton' : 'HPColorsConditionCancelButton');
}
// What the player loses or keeps: the rows with a condition and every value (the two thresholds hang on each other).
function state(m) {
  const bundle = m.saved(), cell = row => m.slots.find(slot => slot.side === row.side && slot.setting === row.key).slot;
  return m.rows.map(row => ({ row, rule: (bundle.rules || {})[cell(row)], value: /Threshold$/.test(row.key) ? null : valueOf(bundle.settings, row) }));
}

test('PROP reset: a row, group or page reset takes the values and conditions of its own rows and no others', () => {
  const taken = { row: 0, group: 0, page: 0 };
  for (const seed of seeds(3)) {
    const r = random(seed), m = booted();
    // A few groups of one seed, so a reset often meets rows that were changed.
    const groups = Array.from({ length: 3 }, () => r.pick(Array.from(m.menu.groups))), pool = m.rows.filter(row => groups.some(g => g.page === row.page && g.name === row.group));
    for (let step = 0; step < 70; step++) {
      const live = pool.filter(row => m.find(row.resetId).enabled !== false), action = r.int(10);
      if (action < 7) { if (live.length) set(m, r, r.pick(live), action < 4); continue; }
      const before = state(m), ruled = before.filter(entry => entry.rule && live.includes(entry.row));
      let kind, scope, note;
      if (action === 7) {
        const row = ruled.length && r.chance(0.8) ? r.pick(ruled).row : live.length && r.pick(live);
        if (!row) continue;
        kind = 'row'; scope = [row]; note = `${row.side} ${row.key}`; m.fire(row.resetId);
      } else if (action === 8) {
        const group = r.pick(groups);
        kind = 'group'; scope = m.rows.filter(row => row.page === group.page && row.group === group.name); note = `${group.page} / ${group.name}`; m.fire(group.resetId);
      } else {
        const picked = r.pick(groups).page, page = m.menu.pages.find(p => p.name === picked);
        kind = 'page'; scope = m.rows.filter(row => row.page === page.name); note = page.name;
        m.fire(page.navId); m.fire('HPColorsResetPageButton'); m.fire('HPColorsResetPageConfirmButton');
      }
      const what = `seed ${seed} step ${step} reset of the ${kind} ${note}:`;
      state(m).forEach((entry, i) => {
        const row = entry.row, name = `${what} ${row.side} ${row.key}`;
        if (!scope.includes(row)) { assert.deepEqual([entry.value, entry.rule], [before[i].value, before[i].rule], name + ' is not part of it'); return; }
        assert.equal(entry.rule, undefined, name + ' kept its ability condition');
        if (entry.value !== null) assert.equal(entry.value, row.default, name + ' is not at its default');
        assert.ok(!m.find(row.conditionId).BHasClass('Marked'), name + ' is still marked as conditional');
        if (before[i].rule) taken[kind]++;
      });
    }
  }
  for (const kind of Object.keys(taken)) assert.ok(taken[kind] > 3 || process.env.PROP_SEED, `${kind} resets met conditions: ${taken[kind]}`);
});

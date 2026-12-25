'use strict';
// The editor's Undo history against a small model, over the native event order: sliders report value, release and
// blur; moving focus blurs; hydration can arrive at any time. One gesture is one Undo step, a cancelled picker
// none, and a restored save or a closed editor leaves no step behind. Typed values publish on blur.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout, latestPublishedConfig } = require('./boot-layout');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const copy = value => JSON.parse(JSON.stringify(value));

function editor() {
  const boot = loadLayout('hud_escape_menu.xml'), h = boot.harness;
  let focused = null;
  const patch = panel => {
    panel.SetFocus = () => {
      const previous = focused;
      if (previous === panel) return;
      focused = panel;
      if (previous && previous.events.onblur) previous.events.onblur();
      if (panel.events.onfocus) panel.events.onfocus();
    };
    panel.Children().forEach(patch);
  };
  patch(h.contextPanel);
  const create = h.$.CreatePanel;
  h.$.CreatePanel = (...args) => { const panel = create(...args); patch(panel); return panel; };
  boot.includeScripts();
  let api;
  h.$.HPColorsV3Store = { attach(value) { api = value; value.hydrateSettings(value.getSettings()); }, commit() {}, resetUnreadableSave: () => true };
  boot.onload(); h.$.HPColorsMenuToggle();
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const click = id => { const panel = find(id); assert.equal(typeof panel.events.onactivate, 'function', id); panel.SetFocus(); panel.events.onactivate(); };
  return { h, boot, api, find, click, contract: h.$.HPColorsV3Settings, settings: () => copy(latestPublishedConfig(h).settings) };
}
const sideOf = (settings, row) => row.side === 'shared' ? settings.shared : settings.side[row.side];
const CHOSEN = [['barColorLow', 'enemy'], ['barColorMid', 'enemy'], ['barWidth', 'enemy'], ['lowThreshold', 'shared']];

test('PROP history: each gesture is one Undo step, whatever order slider, picker and focus events arrive in', () => {
  for (const seed of seeds(4)) { const LOG = []; try {
    const r = propRng(seed), m = editor();
    const rows = CHOSEN.map(([key, side]) => m.contract.controls.find(row => row.key === key && row.side === side));
    const colors = rows.filter(row => row.type === 'color');
    const sliderOf = row => m.find(row.sliderId || row.hueId), fieldOf = row => m.find(row.entryId || row.hexId);
    const shown = row => row.type === 'color' ? fieldOf(row).text : Number(fieldOf(row).text);
    let model = m.settings(), history = [], gesture = null, picker = null;
    const value = row => sideOf(model, row)[row.key];
    const set = (row, next) => { sideOf(model, row)[row.key] = next; };
    const record = before => { if (before !== JSON.stringify(model)) history.push(before); };
    const end = () => { if (!gesture) return; const before = gesture.before; gesture = null; record(before); };
    const begin = row => { end(); gesture = { row, before: JSON.stringify(model) }; };
    const commit = (row, next) => {
      if (gesture && gesture.row !== row) end();
      const before = gesture ? null : JSON.stringify(model);
      set(row, next);
      if (!gesture) record(before);
    };
    const donePicker = () => { if (picker) { picker = null; end(); } };
    const color = () => '#' + (0x202020 + r(0xC0) * 0x010000 + r(0xC0) * 0x0100 + r(0xC0)).toString(16).toUpperCase();
    for (let step = 0; step < 40; step++) {
      const row = rows[r(rows.length)];
      // With the picker up, favour what can still reach it: its picks, another field's late blur, and Escape.
      const op = picker && r(3) ? ['pick', 'type', 'leave', 'blur', 'escape'][r(5)] :
        ['slide', 'slide', 'slide', 'release', 'blur', 'blur', 'type', 'leave', 'open', 'open', 'pick', 'done', 'undo', 'close', 'hydrate', 'page'][r(16)];
      LOG.push(op + ':' + row.key);
      if (op === 'slide') { // The native value event; a slider drag sends no mouse events.
        donePicker(); if (!gesture || gesture.row !== row) begin(row);
        // Now and then the drag comes back to the value it opened with: that gesture must leave no step.
        sliderOf(row).value = row.type === 'color' ? 1 + r(999) : !r(3) ? sideOf(JSON.parse(gesture.before), row)[row.key] :
          row.key === 'barWidth' ? 100 + r(100) : 1 + r(40);
        commit(row, shown(row));
      } else if (op === 'release' || op === 'blur') {
        if (gesture && gesture.row === row) end();
        if (op === 'release') m.h.releaseSlider(sliderOf(row)); else sliderOf(row).events.onblur();
      } else if ((op === 'type' || op === 'leave') && !(picker && picker.row === row)) { // Enter, or focus moving on.
        const next = row.type === 'color' ? color() : row.key === 'barWidth' ? 100 + r(100) : 1 + r(40);
        fieldOf(row).text = String(next); commit(row, next); fieldOf(row).events[op === 'type' ? 'ontextentrysubmit' : 'onblur']();
      } else if (op === 'open') {
        const target = colors[r(colors.length)]; donePicker(); begin(target); picker = { row: target, opening: value(target) };
        m.click(target.swatchId);
      } else if (op === 'pick' && picker) {
        const next = color(); m.find('HPColorsPickerHex').text = next; commit(picker.row, next); m.find('HPColorsPickerHex').events.onblur();
      } else if (op === 'done' && picker) { donePicker(); m.click('HPColorsPickerDoneButton'); }
      else if (op === 'escape' && picker) {
        gesture = null; set(picker.row, picker.opening); picker = null;
        assert.equal(m.h.$.HPColorsMenuCancel(), true, 'Escape is consumed by the picker');
      } else if (op === 'undo') { donePicker(); end(); if (history.length) model = JSON.parse(history.pop()); m.click('HPColorsUndoButton'); }
      else if (op === 'close') { donePicker(); end(); history = []; m.click('HPColorsCloseButton'); m.h.$.HPColorsMenuToggle(); }
      else if (op === 'page') { donePicker(); end(); m.click(['HPColorsNavBarButton', 'HPColorsNavHPTextButton'][r(2)]); }
      else if (op === 'hydrate') { // The save arrives: nothing from before may come back.
        gesture = null; picker = null; history = []; set(row, row.type === 'color' ? color() : row.key === 'barWidth' ? 100 + r(100) : 1 + r(40));
        assert.equal(m.api.hydrateSettings(copy(model)), true);
      }
      m.h.scheduler.runFor(600);
      const where = 'step ' + step + ' ' + LOG.join(' ');
      assert.deepEqual(m.settings(), model, where);
      assert.equal(m.find('HPColorsUndoButton').enabled, history.length > 0, where + ': Undo');
      assert.equal(m.find('HPColorsPickerDialog').BHasClass('Open'), !!picker, where + ': picker');
      assert.equal(m.h.$.HPColorsMenuIsOpen(), true, where);
    }
    // Unwinding the history reproduces every step.
    donePicker(); end();
    while (history.length) { model = JSON.parse(history.pop()); m.click('HPColorsUndoButton'); m.h.scheduler.runFor(600); assert.deepEqual(m.settings(), model, 'unwind ' + LOG.join(' ')); }
    assert.equal(m.find('HPColorsUndoButton').enabled, false);
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

test('PROP input: every typed number and hex field publishes when focus leaves it; only the root handles Escape', () => {
  const m = editor(), h = m.h;
  const fields = m.contract.controls.filter(row => (row.type === 'number' || row.type === 'color') && !m.find(row.rowId).BHasClass('HPC3RowDisabled'));
  assert.ok(fields.length > 40, String(fields.length));
  for (const row of fields) {
    const field = m.find(row.entryId || row.hexId), before = sideOf(m.settings(), row)[row.key];
    const next = row.type === 'color' ? (before === '#123456' ? '#654321' : '#123456') : before + (row.step || 1) <= row.bounds[1] ? before + (row.step || 1) : before - (row.step || 1);
    field.text = String(next); field.events.onblur(); h.scheduler.runFor(600);
    assert.notEqual(sideOf(m.settings(), row)[row.key], before, row.rowId + ' published on blur');
    const sent = h.dispatches.length; field.events.onblur(); h.scheduler.runFor(600);
    assert.equal(h.dispatches.slice(sent).filter(event => event[0] === 'ClientUI_FireOutput').length, 0, row.rowId + ': an unchanged blur is silent');
  }
  let cancelling = 0;
  (function walk(panel) {
    assert.equal(panel.events.onfocuslost, undefined, panel.id + ': Panorama never fires onfocuslost');
    assert.equal(panel.events.oncancel, undefined, panel.id + ': cancel is routed by the root only');
    if (panel.GetAttributeString('oncancel', '')) cancelling++;
    panel.Children().forEach(walk);
  })(h.contextPanel);
  assert.equal(cancelling, 1);
});

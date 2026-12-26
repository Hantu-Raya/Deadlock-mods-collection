'use strict';
// The editor's Undo history against a small model, over the native event order: sliders report value, release and
// blur; moving focus blurs; hydration can arrive at any time. One gesture is one Undo step, a cancelled picker
// none, and a restored save or a closed editor leaves no step behind. Typed values publish on blur. Over the hosted
// store page, Undo is also the exact inverse of preset, code, reset, condition and route histories, and the saved
// record, HUD, preview and controls agree after every step.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { loadLayout, createPanoramaHarness, createVmContext, runInVm, sourceRoot, latestPublishedConfig } = require('./boot-layout');
const { launch, profile, CURRENT } = require('./storage-fixture');
const { installTopBarIdentityTree } = require('../../scripts/hp-colors-panorama-test-adapter');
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

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ?
  Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

// ---- The same history over the hosted store page, with the preset library, codes and hero routes ----
// Settings and codec alone, to write the profile a session boots from and to read back what it saved.
const tools = createPanoramaHarness(), toolsContext = createVmContext(tools);
for (const file of ['settings', 'codec']) runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), toolsContext);
const codec = tools.$.HPColorsV3Codec;

// The focus moves like the game's: SetFocus blurs the previous panel.
function savedFocus(h) {
  let focused = null;
  const patch = panel => {
    panel.BHasKeyFocus = () => focused === panel;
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
}
// One booted game over the profile: real layout, menu, preview and hosted store page.
function savedEditor(disk) {
  let api = null, previewed = null;
  const m = launch(disk, { boot() {
    const fixture = loadLayout('hud_escape_menu.xml'), h = fixture.harness, include = fixture.includeScripts;
    savedFocus(h);
    let store;
    Object.defineProperty(h.$, 'HPColorsV3Store', { configurable: true, get: () => store,
      set: real => { store = Object.freeze({ ...real, attach(value) { api = value; real.attach(value); } }); } });
    fixture.includeScripts = () => {
      include();
      const preview = h.$.HPColorsV3Preview, set = preview.setSettings;
      preview.setSettings = (next, view) => { previewed = copy(next); return set(next, view); };
    };
    return fixture;
  } });
  const h = m.harness, tree = installTopBarIdentityTree(h, { heroName: '' });
  m.run(3000);
  h.$.HPColorsMenuToggle();
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const click = id => { const panel = find(id); assert.equal(typeof panel.events.onactivate, 'function', id); panel.SetFocus(); panel.events.onactivate(); };
  return { h, run: m.run, tree, find, click, api: () => api, previewed: () => previewed, contract: h.$.HPColorsV3Settings,
    settings: () => copy(latestPublishedConfig(h).settings), bundle: () => copy(h.$.HPColorsV3Store.getBundle()),
    saved: () => copy(codec.classifyRecord(disk.disk.get(CURRENT)).bundle),
    code: bundle => h.$.HPColorsV3Sharing.exportBundleCode(bundle).code };
}
const HERO_KEYS = ['hero_inferno', 'hero_gigawatt', 'hero_atlas'];
const BAKED = 'baked_default';

test('PROP history (saved library): any history of edits, dialogs, presets, codes and hero routes keeps Undo its exact inverse and record, HUD, preview and controls equal', () => {
  const seen = {};
  // Five seeds that together reach every kind of history, in under 3 s; PROP_SEEDS=n runs 1..n instead.
  const own = !process.env.PROP_SEED && !process.env.PROP_SEEDS;
  for (const seed of own ? [1, 4, 8, 9, 10] : seeds(5)) { const LOG = []; try {
    const r = propRng(seed), pick = list => list[r(list.length)];
    const color = () => '#' + (0x202020 + r(0xC0) * 0x010000 + r(0xC0) * 0x0100 + r(0xC0)).toString(16).toUpperCase();
    const contract = tools.$.HPColorsV3Settings, defaults = copy(contract.defaults);
    const rowOf = (key, side) => contract.controls.find(row => row.key === key && row.side === side);
    const rows = CHOSEN.map(([key, side]) => rowOf(key, side)), colors = rows.filter(row => row.type === 'color');
    const cellOf = row => String(contract.slots.find(slot => slot.setting === row.key && slot.side === row.side).slot);
    const heroName = key => contract.heroes.find(hero => hero.key === key).name;
    const coloured = () => { const settings = copy(defaults); settings.side.enemy.barColorLow = color(); return settings; };
    const preset = (id, settings) => ({ id, name: 'P ' + id, settings, rules: {} });
    const first = preset('user-1', coloured());
    const disk = profile({ [CURRENT]: codec.encodeRecord({ settings: first.settings, presets: [first, preset('user-2', coloured())],
      sourcePresetId: 'user-1', nextUserPresetNumber: 3, heroPresets: { hero_inferno: 'user-2' } }) });

    // The model: what the player has (live), what each Undo step brings back, and the routing watch.
    const model = { settings: copy(first.settings), rules: {}, presets: [first, preset('user-2', null)], source: 'user-1', mapped: false,
      heroPresets: { hero_inferno: 'user-2' }, heroDefault: null };
    let m = savedEditor(disk);
    model.presets = m.bundle().presets.map(item => ({ rules: {}, ...item }));
    let history = [], gesture = null, picker = null, hero = '', routedKey = '';
    const snapshot = () => copy({ settings: model.settings, rules: model.rules, routing: { heroPresets: model.heroPresets, heroDefault: model.heroDefault },
      source: model.source, mapped: model.mapped });
    const record = before => { if (!same(before, snapshot())) history.push(before); if (history.length > 40) history.shift(); };
    const applied = () => model.presets.find(item => item.id === model.source);
    // The applied custom preset follows every committed edit; the baked Default never changes.
    const write = () => { const item = applied(); if (item) { item.settings = copy(model.settings); item.rules = copy(model.rules); } };
    const end = () => { if (!gesture) return; const before = gesture.before; gesture = null; if (!same(before, snapshot())) { record(before); write(); } };
    const begin = row => { end(); gesture = { row, before: snapshot() }; };
    const value = row => sideOf(model.settings, row)[row.key];
    const commit = (row, next) => {
      if (gesture && gesture.row !== row) end();
      if (value(row) === next) return;
      const before = gesture ? null : snapshot();
      sideOf(model.settings, row)[row.key] = next;
      if (!gesture) { record(before); write(); }
    };
    const edit = (settings, rules) => {
      if (same(settings, model.settings) && same(rules, model.rules)) return;
      end();
      const before = snapshot();
      model.settings = copy(settings); model.rules = copy(rules);
      record(before); write();
    };
    const donePicker = () => { if (picker) { picker = null; end(); } };
    // A click on anything behind no dialog first leaves the picker (its DONE) and ends a drag (focus moves).
    const leaveEditor = () => {
      if (picker) { picker = null; m.click('HPColorsPickerDoneButton'); }
      else if (gesture) m.h.releaseSlider(m.find(gesture.row.sliderId || gesture.row.hueId));
      end();
    };
    const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const mappedKnown = id => HERO_KEYS.some(key => model.heroPresets[key] === id);
    const load = (id, mapped) => {
      const item = id === BAKED ? { settings: defaults, rules: {} } : model.presets.find(entry => entry.id === id);
      model.settings = copy(item.settings); model.rules = copy(item.rules || {}); model.source = id; model.mapped = mapped;
    };
    const route = () => {
      if (gesture || picker || !hero) return;
      const mapped = own(model.heroPresets, hero);
      let id = mapped ? model.heroPresets[hero] : model.heroDefault;
      if (!id && model.mapped) id = BAKED;
      const key = hero + '|' + (id || '');
      if (key === routedKey) return;
      routedKey = key;
      if (id && id !== model.source) { load(id, mapped); seen.routed = true; }
      route(); // The watch samples every second: the route it just took changes the next key.
    };
    const restore = state => {
      const ids = model.presets.map(item => item.id).concat(BAKED);
      if (state.routing) {
        model.heroPresets = Object.fromEntries(Object.entries(state.routing.heroPresets).filter(([, id]) => ids.includes(id)));
        model.heroDefault = ids.includes(state.routing.heroDefault) ? state.routing.heroDefault : null;
      }
      const kept = !state.source || ids.includes(state.source);
      model.source = kept ? state.source : null; model.mapped = kept && state.mapped;
      model.settings = copy(state.settings); model.rules = copy(state.rules);
      write();
    };
    const tile = id => id === BAKED ? m.find('HPColorsPresetDefault') :
      m.find('HPColorsPresetList').Children().find(child => child.GetAttributeString('hpv3_preset_id', '') === id);
    const select = id => { m.click('HPColorsNavPresetsButton'); m.click(tile(id).id); };
    const someUser = () => model.presets.length ? pick(model.presets).id : null;
    const leaveDialog = (confirm, cancel) => {
      const how = pick(['confirm', 'confirm', 'cancel', 'escape']);
      LOG.push(how);
      if (how === 'escape') assert.equal(m.h.$.HPColorsMenuCancel(), true); else m.click(how === 'cancel' ? cancel : confirm);
      return how === 'confirm';
    };

    const OPS = {
      slide() { // The native value event; a slider drag sends no mouse events.
        const row = pick(rows), slider = m.find(row.sliderId || row.hueId);
        donePicker(); if (!gesture || gesture.row !== row) begin(row);
        // Now and then the drag comes back to the value it opened with: that gesture must leave no step.
        slider.value = row.type === 'color' ? 1 + r(999) : !r(3) ? sideOf(gesture.before.settings, row)[row.key] :
          row.key === 'barWidth' ? 100 + r(100) : 1 + r(40);
        commit(row, row.type === 'color' ? m.find(row.hexId).text : Number(m.find(row.entryId).text));
      },
      release() { const row = gesture ? gesture.row : pick(rows), slider = m.find(row.sliderId || row.hueId);
        if (gesture && gesture.row === row) end(); if (r(2)) m.h.releaseSlider(slider); else slider.events.onblur(); },
      type() { // Enter, or focus moving on.
        const row = pick(rows); if (picker && picker.row === row) return;
        const next = row.type === 'color' ? color() : row.key === 'barWidth' ? 100 + r(100) : 1 + r(40);
        const field = m.find(row.entryId || row.hexId);
        field.text = String(next); commit(row, next); field.events[r(2) ? 'ontextentrysubmit' : 'onblur']();
      },
      open() { const row = pick(colors); donePicker(); begin(row); picker = { row, opening: value(row) }; m.click(row.swatchId); },
      pick() { if (!picker) return; const next = color(); m.find('HPColorsPickerHex').text = next; commit(picker.row, next); m.find('HPColorsPickerHex').events.onblur(); },
      done() { if (!picker) return; donePicker(); m.click('HPColorsPickerDoneButton'); },
      escape() {
        if (!picker) return;
        gesture = null; sideOf(model.settings, picker.row)[picker.row.key] = picker.opening; picker = null; write();
        assert.equal(m.h.$.HPColorsMenuCancel(), true, 'Escape is consumed by the picker');
      },
      undo() { leaveEditor(); const had = history.length; if (had) restore(history.pop()); m.click('HPColorsUndoButton'); if (had) seen.undone = true; },
      resetRow() {
        leaveEditor();
        const row = pick(rows), cell = cellOf(row);
        const next = row.key === 'lowThreshold' ? Math.min(row.default, model.settings.shared.highThreshold - 1) : row.default;
        if (model.rules[cell]) {
          const settings = copy(model.settings), rules = copy(model.rules);
          sideOf(settings, row)[row.key] = next; delete rules[cell];
          edit(settings, rules);
        } else commit(row, next);
        m.click(row.resetId);
      },
      resetPage() {
        leaveEditor(); m.click('HPColorsNavBarButton'); m.click('HPColorsResetPageButton');
        if (!leaveDialog('HPColorsResetPageConfirmButton', 'HPColorsResetPageCancelButton')) return;
        const settings = copy(model.settings), rules = copy(model.rules);
        for (const row of contract.controls) if (row.page === 'Bar') {
          sideOf(settings, row)[row.key] = row.default;
          const slot = contract.slots.find(item => item.setting === row.key && item.side === row.side);
          if (slot) delete rules[String(slot.slot)];
        }
        edit(settings, rules); seen.pageReset = true;
      },
      condition() {
        leaveEditor();
        const row = pick(rows), cell = cellOf(row);
        m.click(row.conditionId);
        const draft = model.rules[cell] ? copy(model.rules[cell]) : { slot: 1, minTier: 1, value: value(row) };
        for (let i = 1 + r(3), slot = 1 + r(4); i > 0; i--) {
          m.click('HPColorsConditionSlot' + slot);
          if (draft.slot === slot) draft.minTier = draft.minTier % 3 + 1; else draft.slot = slot;
        }
        const rules = copy(model.rules), how = r(4);
        if (how === 0 && model.rules[cell]) { delete rules[cell]; m.click('HPColorsConditionRemoveButton'); edit(model.settings, rules); LOG.push('remove'); return; }
        const next = row.type === 'color' ? color() : row.key === 'barWidth' ? 100 + r(100) : 1 + r(40);
        const entry = m.find(row.type === 'color' ? 'HPColorsConditionHex' : 'HPColorsConditionNumberEntry');
        entry.text = String(next); entry.events.ontextentrysubmit(); draft.value = next;
        if (how === 1 || next === value(row)) { m.click('HPColorsConditionCancelButton'); return; }
        rules[cell] = draft; m.click('HPColorsConditionApplyButton'); edit(model.settings, rules); seen.ruled = true;
      },
      apply() {
        leaveEditor();
        const id = !r(5) && m.bundle().hiddenBakedPresetIds === undefined ? BAKED : someUser();
        if (!id) return;
        select(id); m.click('HPColorsPresetSelectedApplyButton');
        const before = snapshot(); load(id, mappedKnown(id)); record(before);
      },
      saveNew() {
        leaveEditor(); if (model.presets.length >= 5) return;
        m.click('HPColorsNavPresetsButton'); m.click('HPColorsPresetSaveButton');
        const added = m.bundle().presets.at(-1);
        assert.equal(model.presets.some(item => item.id === added.id), false, 'a new id');
        model.presets.push({ id: added.id, name: added.name, settings: copy(model.settings), rules: copy(model.rules) });
        model.source = added.id; model.mapped = false;
      },
      remove() {
        leaveEditor(); const id = someUser(); if (!id) return;
        select(id); m.click('HPColorsPresetSelectedDeleteButton');
        if (!leaveDialog('HPColorsPresetDeleteConfirmButton', 'HPColorsPresetDeleteCancelButton')) return;
        model.presets = model.presets.filter(item => item.id !== id);
        for (const key of Object.keys(model.heroPresets)) if (model.heroPresets[key] === id) delete model.heroPresets[key];
        if (model.heroDefault === id) model.heroDefault = null;
        if (model.source === id) { model.source = null; model.mapped = false; }
        seen.removed = true;
      },
      assign() {
        leaveEditor(); const id = someUser(); if (!id) return;
        select(id); m.click('HPColorsPresetSelectedHeroesButton');
        const key = pick([...HERO_KEYS, null]);
        const before = snapshot();
        if (key) {
          m.click(m.find('HPColorsHeroList').Children().find(item => item.GetAttributeString('hpv3_hero_key', '') === key).id);
          if (model.heroPresets[key] === id) delete model.heroPresets[key]; else model.heroPresets[key] = id;
        } else {
          m.click('HPColorsHeroDefaultToggle');
          model.heroDefault = model.heroDefault === id ? null : id;
        }
        record(before); m.click('HPColorsHeroCloseButton');
      },
      pasteSettings() {
        leaveEditor();
        const settings = coloured(); settings.side.enemy.barWidth = 100 + r(100);
        m.click('HPColorsNavPresetsButton');
        m.find('HPColorsSettingsCodeEntry').text = m.h.$.HPColorsV3Sharing.exportSettingsCode(settings).code;
        m.click('HPColorsSettingsImportButton');
        edit(settings, {});
      },
      appendBundle() {
        leaveEditor(); if (!model.presets.length || model.presets.length >= 5) return;
        const source = pick(model.presets), settings = coloured();
        m.click('HPColorsNavPresetsButton');
        m.find('HPColorsBundleCodeEntry').text = m.code({ settings, presets: [{ id: source.id, name: source.name, settings }] });
        m.click('HPColorsBundleImportButton');
        const added = m.bundle().presets.at(-1);
        assert.equal(model.presets.some(item => item.id === added.id), false, 'an imported preset takes a new id');
        model.presets.push({ id: added.id, name: source.name, settings, rules: {} });
      },
      replaceAll() {
        leaveEditor();
        const own = preset('user-1', coloured()), other = preset('user-' + (2 + r(3)), coloured());
        const next = { settings: copy(own.settings), presets: [own, other], sourcePresetId: r(2) ? 'user-1' : undefined,
          heroPresets: { hero_gigawatt: other.id }, nextUserPresetNumber: 6 };
        if (!next.sourcePresetId) { next.settings = coloured(); delete next.sourcePresetId; }
        m.click('HPColorsNavPresetsButton');
        m.find('HPColorsBundleCodeEntry').text = m.code(next);
        m.click('HPColorsBundleReplaceButton');
        if (!leaveDialog('HPColorsBundleReplaceConfirmButton', 'HPColorsBundleReplaceCancelButton')) return;
        const before = snapshot();
        Object.assign(model, { settings: copy(next.settings), rules: {}, presets: copy(next.presets), source: next.sourcePresetId || null,
          mapped: false, heroPresets: copy(next.heroPresets), heroDefault: null });
        history = [];
        if (!same([before.settings, before.rules], [model.settings, model.rules]))
          history.push({ settings: before.settings, rules: before.rules, routing: null, source: null, mapped: false });
        seen.replaced = true;
      },
      hero() { hero = pick(['', ...HERO_KEYS]); m.tree.setHeroName(hero ? heroName(hero) : ''); },
      page() { leaveEditor(); m.click(pick(['HPColorsNavBarButton', 'HPColorsNavHPTextButton', 'HPColorsNavPresetsButton'])); },
      close() { leaveEditor(); history = []; m.click('HPColorsCloseButton'); m.h.$.HPColorsMenuToggle(); },
      lateSave() { // The save arrives again: the drag or picker session is dropped and nothing from before may come back.
        if (gesture) { restore(gesture.before); gesture = null; } picker = null; history = [];
        assert.equal(m.api().hydrateSettings(copy(model.settings)), true);
      },
      restart() {
        leaveEditor(); m.run(8000); m = savedEditor(disk); history = []; routedKey = '';
        m.tree.setHeroName(hero ? heroName(hero) : '');
        seen.restarted = true;
      },
    };
    const WEIGHTS = { slide: 6, release: 3, type: 5, open: 3, pick: 3, done: 1, escape: 1, undo: 6, resetRow: 2, resetPage: 2,
      condition: 3, apply: 3, saveNew: 2, remove: 2, assign: 3, pasteSettings: 1, appendBundle: 1, replaceAll: 1, hero: 4, page: 1, close: 1, lateSave: 1, restart: 1 };
    const bag = Object.entries(WEIGHTS).flatMap(([name, weight]) => Array(weight).fill(name));

    const check = where => {
      const bundle = m.saved(), live = gesture ? gesture.before : model;
      assert.deepEqual(m.settings(), model.settings, where + ': HUD');
      assert.deepEqual(m.previewed(), model.settings, where + ': preview');
      assert.deepEqual(stable([bundle.settings, bundle.rules || {}, bundle.sourcePresetId || null, bundle.heroPresets || {}, bundle.heroDefault || null]),
        stable([live.settings, live.rules, live.source, model.heroPresets, model.heroDefault]), where + ': saved record');
      assert.deepEqual(stable(bundle.presets.map(item => [item.id, item.settings, item.rules || {}])),
        stable(model.presets.map(item => [item.id, item.settings, item.rules || {}])), where + ': saved presets');
      assert.equal(m.find('HPColorsUndoButton').enabled, history.length > 0, where + ': Undo');
      assert.equal(m.find('HPColorsPickerDialog').BHasClass('Open'), !!picker, where + ': picker');
      for (const row of rows) {
        assert.equal(row.type === 'color' ? m.find(row.hexId).text : Number(m.find(row.entryId).text), value(row), where + ': ' + row.key);
        if (row.sliderId) assert.equal(Number(m.find(row.sliderId).value), value(row), where + ': ' + row.key + ' slider');
        assert.equal(m.find(row.rowId).BHasClass('Changed'), value(row) !== row.default, where + ': ' + row.key + ' Changed');
        assert.equal(m.find(row.conditionId).BHasClass('Marked'), !!model.rules[cellOf(row)], where + ': ' + row.key + ' condition mark');
      }
      for (const id of [BAKED, ...model.presets.map(item => item.id)])
        assert.equal(tile(id).BHasClass('Applied'), id === model.source, where + ': applied mark of ' + id);
    };
    for (let step = 0; step < 60; step++) {
      // With the picker up, favour what can still reach it: its picks, another field's late blur, and Escape.
      const op = picker && r(3) ? pick(['pick', 'type', 'release', 'escape', 'hero']) : pick(bag);
      LOG.push(op);
      OPS[op]();
      m.run(3000);
      route();
      check('step ' + step + ' ' + LOG.join(' '));
    }
    // Unwinding the history reproduces every step.
    leaveEditor(); m.run(3000); route();
    while (history.length) { restore(history.pop()); m.click('HPColorsUndoButton'); m.run(3000); route(); check('unwind ' + LOG.join(' ')); }
    assert.equal(m.find('HPColorsUndoButton').enabled, false);
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); }
  }
  if (own) assert.deepEqual(Object.keys(seen).sort(), ['pageReset', 'removed', 'replaced', 'restarted', 'routed', 'ruled', 'undone'], 'every kind of history was reached');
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

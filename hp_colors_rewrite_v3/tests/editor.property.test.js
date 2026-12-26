'use strict';
// Seeded property tests of the editor, driven through its real controls over the real hosted store page:
//  1. A long random session: no action changes a preset other than the applied one or the one acted on; the HUD
//     holds the menu's settings plus the matched conditions; Undo never alters the library; a restart loads what
//     was saved, unknown hero keys and unknown fields included; one writer never reaches CONFLICT.
//  2. Undo after REPLACE ALL brings back the previous settings attached to no preset and leaves the new library
//     and its hero routing alone.
//  3. A hero change never closes or retargets an open confirmation; the route runs once it closes.
//  4. After Cancel or Escape in the colour picker the HUD holds what the menu holds.
//  5. The update notice waits for a focused text field: nothing typed is committed by it.
//  6. A hero change waits for a focused text field too: a route never overwrites what is being typed.
//  7. An edit made before the save loads shows in the preview at once and publishes nothing.
//  8. A threshold's reset control names the value it will give: the other threshold can hold it off its default.
// A failure prints its seed. HPV3_EDITOR_SEED=<seed> runs every property with that one seed.
// HPV3_SOURCE_ROOT points at another copy of the mod.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot, latestPublishedConfig } = require('./boot-layout');
const { profile, launch, CURRENT } = require('./storage-fixture');
const { installTopBarIdentityTree, MockPanel } = require('../../scripts/hp-colors-panorama-test-adapter');

const harness = createPanoramaHarness();
const context = createVmContext(harness);
for (const file of ['settings', 'codec']) runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context);
const codec = harness.$.HPColorsV3Codec, contract = harness.$.HPColorsV3Settings;
const plain = value => JSON.parse(JSON.stringify(value));
const slots = new Map(Array.from(contract.slots, slot => [String(slot.slot), slot]));
const control = (key, side) => contract.controls.find(row => row.key === key && row.side === side);
const heroes = Array.from(contract.heroes);
const heroName = key => heroes.find(hero => hero.key === key).name;
const RELEASE = require('../settings/record.json').release;

function random(seed) { // mulberry32
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = n => Math.floor(next() * n);
  next.pick = list => list[next.int(list.length)];
  next.chance = p => next() < p;
  return next;
}
function property(name, first, cases, run) {
  test(name, () => {
    const replay = process.env.HPV3_EDITOR_SEED;
    const seeds = replay ? [Number(replay)] : Array.from({ length: cases }, (_, index) => first + index);
    for (const seed of seeds) {
      try { run(random(seed)); }
      catch (error) {
        console.error(`property "${name}" failed: replay with HPV3_EDITOR_SEED=${seed}`);
        error.message = `HPV3_EDITOR_SEED=${seed}: ${error.message}`;
        throw error;
      }
    }
  });
}

const COLORS = ['#112233', '#445566', '#FD4949', '#00FF00', '#ABCDEF'];
const HEX = [['barColorLow', 'enemy'], ['barColorMid', 'enemy']];
const NUMBERS = [['barWidth', 'enemy'], ['lowThreshold', 'shared'], ['highThreshold', 'shared']];
const SLIDERS = [['barWidth', 'enemy'], ['lowThreshold', 'shared']];
const number = (rng, row) => Math.round(row.bounds[0] + rng() * (row.bounds[1] - row.bounds[0]));
const settingsWith = color => { const settings = plain(contract.defaults); settings.side.enemy.barColorLow = color; return settings; };
const presetOf = (id, color) => ({ id, name: 'Preset ' + id, settings: settingsWith(color) });

// The shared mock does not model focus: moving it blurs the panel that had it, as the game does.
function focusModel(h) {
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
    for (const child of panel.children) patch(child);
  };
  patch(h.contextPanel);
  const create = h.$.CreatePanel;
  h.$.CreatePanel = (...args) => { const panel = create(...args); patch(panel); return panel; };
}

// One booted game over the profile, with the controls a player has.
function session(disk, options) {
  const m = launch(disk, options), h = m.harness;
  focusModel(h);
  const tree = installTopBarIdentityTree(h, { heroName: '' });
  const signature = tree.hud.add(new MockPanel('hud_signature'));
  const owner = signature.add(new MockPanel('abilities'));
  const abilities = [1, 2, 3, 4].map(n => owner.add(new MockPanel('slot_signature_' + n)));
  const tiers = [-1, -1, -1, -1];
  m.run(3000);
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  // A click takes focus, then activates.
  const click = id => { const panel = find(id); assert.equal(typeof panel.events.onactivate, 'function', id); panel.SetFocus(); panel.events.onactivate(); };
  const type = (id, text) => { const panel = find(id); panel.SetFocus(); panel.text = String(text); };
  const submit = (id, text) => { type(id, text); find(id).events.ontextentrysubmit(); };
  const store = () => h.$.HPColorsV3Store;
  const bundle = () => plain(store().getBundle());
  const open = id => find(id).BHasClass('Open');
  const s = {
    ...m, h, tree, find, click, type, submit, store, bundle, open,
    published: () => plain(latestPublishedConfig(h).settings),
    // What the HUD must hold: the menu's settings with every condition whose ability tier is reached.
    effective() {
      const { settings, rules = {} } = bundle();
      for (const [cell, rule] of Object.entries(rules)) {
        const slot = slots.get(cell);
        if (tiers[rule.slot - 1] >= rule.minTier) codec.valuesOf(settings, slot)[slot.setting] = rule.value;
      }
      settings.shared.lowThreshold = Math.min(settings.shared.lowThreshold, settings.shared.highThreshold - 1);
      return settings;
    },
    setTier(slot, tier) { tiers[slot] = tier; for (let n = 0; n <= 3; n++) abilities[slot].SetHasClass('Tier' + n, n === tier); },
    showMenu() { if (!h.$.HPColorsMenuIsOpen()) h.$.HPColorsMenuToggle(); },
    select(id) {
      const tile = id === 'baked_default' ? find('HPColorsPresetDefault') :
        find('HPColorsPresetList').Children().find(child => child.GetAttributeString('hpv3_preset_id', '') === id);
      assert.ok(tile, 'preset tile ' + id); click(tile.id);
    },
    apply(id) { s.select(id); click('HPColorsPresetSelectedApplyButton'); },
    page(name) { click('HPColorsNav' + name + 'Button'); },
    bundleCode(source) { const result = h.$.HPColorsV3Sharing.exportBundleCode(source); assert.equal(result.ok, true, result.message); return result.code; },
    requestReplace(source) { type('HPColorsBundleCodeEntry', s.bundleCode(source)); click('HPColorsBundleReplaceButton'); },
    undoEnabled: () => find('HPColorsUndoButton').enabled !== false,
    undo() { click('HPColorsUndoButton'); },
  };
  return s;
}
const library = bundle => bundle.presets.map(preset => [preset.id, preset.name]);
const content = preset => JSON.stringify([preset.settings, preset.rules || {}]);
const contents = bundle => new Map(bundle.presets.map(preset => [preset.id, content(preset)]));
const routes = bundle => [bundle.heroPresets || {}, bundle.heroDefault || null];

// ---- 1. The long session ----
const EDITS = {
  hex(s, rng) { s.submit(control(...rng.pick(HEX)).hexId, rng.pick(COLORS)); },
  number(s, rng) { const row = control(...rng.pick(NUMBERS)); s.submit(row.entryId, number(rng, row)); },
  slider(s, rng) {
    const row = control(...rng.pick(SLIDERS)), slider = s.find(row.sliderId);
    slider.SetFocus();
    for (let i = 1 + rng.int(3); i > 0; i--) { slider.value = number(rng, row); s.run(rng.pick([0, 10, 80])); }
    s.h.releaseSlider(slider);
  },
  toggle(s) { s.click(control('barVisible', 'enemy').id); },
  picker(s, rng) {
    const [key, side] = rng.pick(HEX), row = control(key, side), opening = s.bundle().settings.side[side][key];
    s.click(row.swatchId);
    if (!s.open('HPColorsPickerDialog')) return; // greyed row
    for (let i = 1 + rng.int(4); i > 0; i--) {
      s.submit('HPColorsPickerHex', rng.chance(0.5) ? opening : rng.pick(COLORS));
      s.run(rng.pick([0, 10, 30, 80]));
    }
    const leave = rng.pick(['done', 'cancel', 'escape']);
    if (leave === 'escape') s.h.$.HPColorsMenuCancel();
    else s.click(leave === 'done' ? 'HPColorsPickerDoneButton' : 'HPColorsPickerCancelButton');
  },
  condition(s, rng) {
    const row = control(...rng.pick([...HEX, ...NUMBERS.slice(0, 1), ['barVisible', 'enemy']]));
    s.click(row.conditionId);
    if (!s.open('HPColorsConditionDialog')) return;
    if (rng.chance(0.3) && s.find('HPColorsConditionRemoveButton').enabled) s.click('HPColorsConditionRemoveButton');
    else {
      for (let i = 1 + rng.int(3), slot = 1 + rng.int(4); i > 0; i--) s.click('HPColorsConditionSlot' + slot);
      if (row.type === 'color') s.submit('HPColorsConditionHex', rng.pick(COLORS));
      else if (row.type === 'number') s.submit('HPColorsConditionNumberEntry', number(rng, row));
      else s.click('HPColorsConditionBooleanToggle');
      if (s.find('HPColorsConditionApplyButton').enabled) s.click('HPColorsConditionApplyButton');
    }
    if (s.open('HPColorsConditionDialog')) s.click('HPColorsConditionCancelButton');
  },
  tier(s, rng) { s.setTier(rng.int(4), rng.int(5) - 1); },
  settingsImport(s, rng) {
    const settings = settingsWith(rng.pick(COLORS));
    s.type('HPColorsSettingsCodeEntry', s.h.$.HPColorsV3Sharing.exportSettingsCode(settings).code);
    s.click('HPColorsSettingsImportButton');
  },
  hero(s, rng) { s.tree.setHeroName(rng.pick(['', heroName('hero_inferno'), heroName('hero_gigawatt'), heroName('hero_atlas')])); s.run(3000); },
};
const userPreset = (s, rng) => { const presets = s.bundle().presets; return presets.length ? rng.pick(presets).id : null; };
// Each returns the preset it acted on, if any.
const LIBRARY = {
  apply(s, rng) { const id = userPreset(s, rng) || 'baked_default'; s.apply(rng.chance(0.2) ? 'baked_default' : id); },
  saveNew(s) { if (s.bundle().presets.length < 4) s.click('HPColorsPresetSaveButton'); },
  rename(s, rng) {
    const id = userPreset(s, rng);
    if (!id) return null;
    s.select(id); s.type('HPColorsPresetSelectedNameEntry', 'Name ' + rng.int(100)); s.click('HPColorsPresetSelectedRenameButton');
    return id;
  },
  remove(s, rng) {
    const id = userPreset(s, rng);
    if (!id) return null;
    s.select(id); s.click('HPColorsPresetSelectedDeleteButton');
    s.click(rng.chance(0.7) ? 'HPColorsPresetDeleteConfirmButton' : 'HPColorsPresetDeleteCancelButton');
    return id;
  },
  assignHero(s, rng) {
    const id = userPreset(s, rng);
    if (!id) return null;
    s.select(id); s.click('HPColorsPresetSelectedHeroesButton');
    const key = rng.pick(['hero_inferno', 'hero_gigawatt', 'hero_atlas']);
    s.click(s.find('HPColorsHeroList').Children().find(tile => tile.GetAttributeString('hpv3_hero_key', '') === key).id);
    s.click('HPColorsHeroCloseButton');
    return id;
  },
  bundleImport(s, rng) {
    const presets = s.bundle().presets;
    if (!presets.length || presets.length >= 5) return;
    s.type('HPColorsBundleCodeEntry', s.bundleCode({ settings: settingsWith(rng.pick(COLORS)), presets: [rng.pick(presets)] }));
    s.click('HPColorsBundleImportButton');
  },
};

property('a long session keeps other presets, the HUD, Undo, the saved bytes and the single writer consistent', 100, 4, rng => {
  const seeded = {
    settings: settingsWith('#112233'),
    presets: [{ ...presetOf('user-1', '#112233'), futureNote: { from: 'a newer build' } }, presetOf('user-2', '#445566')],
    heroPresets: { hero_inferno: 'user-1', hero_not_yet_in_the_game: 'user-2' },
    sourcePresetId: 'user-1', sourceWasMapped: true, nextUserPresetNumber: 3, futureMeta: [1, 'two'],
  };
  const disk = profile({ [CURRENT]: codec.encodeRecord(seeded) });
  let s = session(disk);
  s.showMenu(); s.page('Presets');
  const backups = [plain(seeded)];
  const log = [];
  // Every content each preset has had in the current library: Undo may only go back to one of those.
  let had = new Map();
  const remember = () => { for (const [id, value] of contents(s.bundle())) had.set(id, (had.get(id) || new Set()).add(value)); };
  remember();
  const undo = () => {
    const before = s.bundle();
    if (!s.undoEnabled()) return false;
    s.undo();
    const after = s.bundle();
    assert.deepEqual(library(after), library(before), 'Undo changed the library after ' + log.join(', '));
    for (const [id, value] of contents(after)) assert.ok(had.get(id).has(value), 'Undo gave ' + id + ' a content it never had, after ' + log.join(', '));
    return true;
  };

  for (let step = 0; step < 45; step++) {
    const turn = rng(), before = s.bundle(), was = contents(before);
    let acted = null, replaced = false;
    if (turn < 0.45) { const name = rng.pick(Object.keys(EDITS)); log.push(name); EDITS[name](s, rng); }
    else if (turn < 0.62) { const name = rng.pick(Object.keys(LIBRARY)); log.push(name); acted = LIBRARY[name](s, rng); }
    else if (turn < 0.76) { log.push('undo'); undo(); }
    else if (turn < 0.80) { log.push('backup'); backups.push(before); }
    else if (turn < 0.88) {
      log.push('replace all');
      const next = plain(rng.pick(backups));
      for (const preset of next.presets) if (rng.chance(0.5)) Object.assign(preset, { settings: settingsWith(rng.pick(COLORS)) }, { rules: {} });
      const own = next.presets.find(preset => preset.id === next.sourcePresetId);
      if (own) { next.settings = plain(own.settings); next.rules = plain(own.rules || {}); }
      s.requestReplace(next);
      s.click('HPColorsBundleReplaceConfirmButton');
      replaced = true;
      had = new Map(); remember();
      if (rng.chance(0.6)) {
        const kept = s.bundle();
        if (undo()) {
          log.push('undo it');
          const after = s.bundle();
          assert.deepEqual([after.settings, after.rules, after.sourcePresetId || null], [before.settings, before.rules, null], 'Undo of REPLACE ALL after ' + log.join(', '));
          assert.deepEqual(after.presets, kept.presets, log.join(', '));
          assert.deepEqual(routes(after), routes(kept), log.join(', '));
        }
      }
    } else if (turn < 0.94) {
      log.push('close and reopen');
      s.click('HPColorsCloseButton'); s.run(rng.pick([0, 500, 2000])); s.showMenu(); s.page('Presets');
    } else {
      log.push('restart');
      s.tree.setHeroName(''); s.run(20000);
      assert.match(s.status(), /^Saved/, log.join(', '));
      const saved = s.bundle();
      s = session(disk); s.showMenu(); s.page('Presets');
      assert.deepEqual(s.bundle(), saved, 'load(save(x)) after ' + log.join(', '));
    }
    // The applied preset right after the action: a route can apply another one during the settle.
    const applied = s.bundle().sourcePresetId;
    s.run(1200);
    const after = s.bundle();
    if (!replaced) {
      const allowed = [acted, before.sourcePresetId, applied, after.sourcePresetId];
      for (const [id, value] of contents(after))
        if (was.has(id) && was.get(id) !== value) assert.ok(allowed.includes(id), 'changed another preset ' + id + ' after ' + log.join(', '));
    }
    remember();
    assert.deepEqual(s.published(), s.effective(), 'HUD differs after ' + log.join(', '));
    assert.doesNotMatch(s.status(), /CONFLICT/, log.join(', '));
  }
});

// ---- 2. REPLACE ALL then Undo ----
property('Undo after REPLACE ALL restores the settings on no preset and leaves the new library and routing alone', 200, 3, rng => {
  const disk = profile({ [CURRENT]: codec.encodeRecord({ settings: settingsWith('#112233'),
    presets: [presetOf('user-1', '#112233'), presetOf('user-2', '#445566')], heroPresets: { hero_inferno: 'user-1' } }) });
  const s = session(disk);
  s.showMenu(); s.page('Presets');
  for (let round = 0; round < 3; round++) {
    const current = s.bundle();
    if (current.presets.length) s.apply(rng.pick(current.presets).id);
    for (let i = rng.int(3); i > 0; i--) EDITS[rng.pick(['hex', 'number', 'condition'])](s, rng);
    const before = s.bundle();
    // The player's own backup reuses ids; another library shares some of them.
    const next = rng.chance(0.5) ? plain(before) : {
      settings: settingsWith(rng.pick(COLORS)), presets: [presetOf('user-1', rng.pick(COLORS)), presetOf('user-' + (2 + rng.int(3)), rng.pick(COLORS))],
      heroPresets: { hero_gigawatt: 'user-1' }, heroDefault: 'user-1',
    };
    if (rng.chance(0.5)) { const id = rng.pick(next.presets).id; next.sourcePresetId = id; next.settings = plain(next.presets.find(preset => preset.id === id).settings); }
    for (const preset of next.presets) if (preset.id === next.sourcePresetId) next.rules = plain(preset.rules || {});
    if (rng.chance(0.5)) EDITS.hex(s, rng);
    const previous = s.bundle();
    s.requestReplace(next);
    s.click('HPColorsBundleReplaceConfirmButton');
    const replaced = s.bundle();
    for (let presses = 0; s.undoEnabled(); presses++) {
      assert.ok(presses < 1, 'history from before the replacement is dropped');
      s.undo();
      const after = s.bundle();
      assert.deepEqual(after.presets, replaced.presets, 'Undo altered the new library');
      assert.deepEqual(routes(after), routes(replaced), 'Undo altered the new routing');
      assert.deepEqual([after.settings, after.rules, after.sourcePresetId || null], [previous.settings, previous.rules, null]);
      // An edit after it is its own step and touches no preset.
      EDITS.hex(s, rng);
      assert.deepEqual(s.bundle().presets, replaced.presets);
      s.undo();
    }
    s.run(3000);
    assert.deepEqual(s.published(), s.effective());
  }
});

// ---- 3. Routing and confirmations ----
const CONFIRMS = {
  reset: { dialog: 'HPColorsResetPageDialog', open: s => { s.page('Bar'); s.click('HPColorsResetPageButton'); }, confirm: 'HPColorsResetPageConfirmButton', cancel: 'HPColorsResetPageCancelButton' },
  delete: { dialog: 'HPColorsPresetDeleteDialog', open: (s, rng) => { s.page('Presets'); s.select(rng.pick(s.bundle().presets).id); s.click('HPColorsPresetSelectedDeleteButton'); },
    confirm: 'HPColorsPresetDeleteConfirmButton', cancel: 'HPColorsPresetDeleteCancelButton' },
  replace: { dialog: 'HPColorsBundleReplaceDialog', open: s => { s.page('Presets'); s.requestReplace(s.bundle()); },
    confirm: 'HPColorsBundleReplaceConfirmButton', cancel: 'HPColorsBundleReplaceCancelButton' },
};
property('a hero change waits while a confirmation is open, then routes; CONFIRM acts on what it named', 300, 3, rng => {
  const mapped = { hero_inferno: 'user-1', hero_gigawatt: 'user-2' };
  const disk = profile({ [CURRENT]: codec.encodeRecord({ settings: settingsWith('#112233'),
    presets: [presetOf('user-1', '#112233'), presetOf('user-2', '#445566'), presetOf('user-3', '#00FF00'), presetOf('user-4', '#ABCDEF'), presetOf('user-5', '#778899'), presetOf('user-6', '#998877')],
    heroPresets: mapped }) });
  const s = session(disk);
  s.showMenu();
  let hero = 'hero_inferno';
  s.tree.setHeroName(heroName(hero)); s.run(3000);
  for (let round = 0; round < 4; round++) {
    const name = rng.pick(Object.keys(CONFIRMS)), dialog = CONFIRMS[name];
    dialog.open(s, rng);
    assert.ok(s.open(dialog.dialog), name + ' opens');
    const before = s.bundle();
    hero = hero === 'hero_inferno' ? 'hero_gigawatt' : 'hero_inferno';
    s.tree.setHeroName(heroName(hero)); s.run(3000 + rng.int(3000));
    assert.ok(s.open(dialog.dialog), name + ': the route closed the confirmation');
    assert.deepEqual(s.bundle(), before, name + ': the route retargeted the confirmation');
    const leave = rng.pick(['confirm', 'confirm', 'cancel', 'escape']);
    if (leave === 'escape') s.h.$.HPColorsMenuCancel(); else s.click(dialog[leave]);
    const closed = s.bundle();
    if (leave === 'confirm' && name === 'reset') {
      for (const [id, value] of contents(closed)) if (id !== before.sourcePresetId) assert.equal(value, contents(before).get(id), 'reset changed ' + id);
    }
    s.run(3000);
    const after = s.bundle(), target = (after.heroPresets || {})[hero] || after.heroDefault;
    if (target) assert.equal(after.sourcePresetId, target, name + ' ' + leave + ': the route runs once the dialog closes');
    assert.deepEqual(after.presets, closed.presets, 'a route changed a preset');
    assert.deepEqual(s.published(), s.effective());
  }
});

// ---- 4. Colour picker Cancel ----
property('after Cancel or Escape in the colour picker the HUD holds what the menu holds', 400, 2, rng => {
  const s = session(profile());
  s.showMenu();
  for (let round = 0; round < 40; round++) {
    const [key, side] = rng.pick(HEX), row = control(key, side), opening = s.bundle().settings.side[side][key];
    s.click(row.swatchId);
    assert.ok(s.open('HPColorsPickerDialog'), key + ' opens the picker');
    for (let i = 2 + rng.int(3); i > 0; i--) {
      s.submit('HPColorsPickerHex', i === 1 && rng.chance(0.6) ? opening : rng.pick(COLORS));
      s.run(rng.pick([0, 10, 20, 100]));
    }
    if (rng.chance(0.5)) s.h.$.HPColorsMenuCancel(); else s.click('HPColorsPickerCancelButton');
    assert.equal(s.bundle().settings.side[side][key], opening);
    s.run(200);
    assert.deepEqual(s.published(), s.effective(), 'round ' + round);
    if (rng.chance(0.3)) EDITS.hex(s, rng);
  }
});

// ---- 5. The update notice and typing ----
const FIELDS = [
  ['Bar', () => control('barWidth', 'enemy').entryId, '1'],
  ['Bar', () => control('barColorLow', 'enemy').hexId, '#12'],
  ['Bar', () => control('lowThreshold', 'shared').entryId, '7'],
  ['Presets', () => 'HPColorsPresetNameEntry', 'half a na'],
  ['Presets', () => 'HPColorsBundleCodeEntry', 'HPC3.00'],
  ['Bar', () => 'HPColorsSearchField', 'wid'],
];
property('an update notice never opens over a focused text field and nothing typed is committed by it', 500, 6, rng => {
  const newer = RELEASE.split('-')[0].replace(/^\d+/, major => String(Number(major) + 1));
  const s = session(profile(), { latest: { status: 200, body: { hpv3: newer }, delaySec: rng.pick([0.1, 1, 3]) } });
  s.showMenu();
  const [page, field, partial] = rng.pick(FIELDS), id = field();
  s.page(page);
  s.type(id, partial);
  const before = s.bundle();
  s.run(2000 + rng.int(8000));
  assert.equal(s.open('HPColorsUpdateDialog'), false, id + ': the notice opened while the player was typing');
  assert.deepEqual(s.bundle(), before, id + ': typed text was committed');
  assert.equal(s.find(id).text, partial);
  // It is only postponed: once the focus leaves the field the notice comes.
  s.find('HPColorsUndoButton').SetFocus();
  s.run(10000);
  assert.equal(s.open('HPColorsUpdateDialog'), true, id + ': the notice never came');
});

// ---- 6. Routing and typing ----
property('a hero change never overwrites what is being typed; it routes once the focus leaves', 600, 4, rng => {
  const s = session(profile({ [CURRENT]: codec.encodeRecord({ settings: settingsWith('#112233'),
    presets: [presetOf('user-1', '#112233'), presetOf('user-2', '#445566')], heroPresets: { hero_inferno: 'user-2' },
    sourcePresetId: 'user-1', nextUserPresetNumber: 3 }) }));
  s.showMenu();
  const [page, field, partial] = FIELDS[rng.int(3)], id = field(); // The row entries, which a route rewrites.
  s.page(page);
  s.type(id, partial);
  const before = s.bundle();
  s.tree.setHeroName(heroName('hero_inferno'));
  s.run(3000 + rng.int(6000));
  assert.equal(s.find(id).text, partial, id + ': the route overwrote typed text');
  assert.equal(s.bundle().sourcePresetId, 'user-1', id + ': the route did not wait');
  s.find('HPColorsUndoButton').SetFocus();
  s.run(6000);
  const after = s.bundle();
  assert.equal(after.sourcePresetId, 'user-2', id + ': the route runs once the focus leaves');
  assert.deepEqual(after.presets[1], before.presets[1], id + ': the typed text reached the routed preset');
});

// ---- 7. Editing before the load ----
property('an edit made before the save loads shows in the preview at once and publishes nothing', 700, 1, rng => {
  const s = session(profile(), { navLatencySec: 8 });
  s.showMenu();
  s.find('HPColorsPreviewHealthSlider').value = 10; // Low health: the fill shows the low colour.
  const fill = () => { const style = s.find('HPColorsPreviewBarFill').style; return style.washColor || style.backgroundColor; };
  for (let i = 0; i < 3; i++) {
    const color = rng.pick(COLORS.filter(entry => entry !== fill()));
    s.submit(control('barColorLow', 'enemy').hexId, color);
    assert.equal(fill(), color, 'the preview kept the old colour');
  }
  assert.equal(s.h.dispatches.filter(event => event[0] === 'ClientUI_FireOutput').length, 0, 'published before the load');
});

// ---- 8. What a reset control says ----
property('a threshold reset control says the value it will give', 800, 1, rng => {
  const s = session(profile());
  s.showMenu();
  const dispatch = s.h.$.DispatchEvent;
  let told = '';
  s.h.$.DispatchEvent = (name, ...args) => { if (name === 'UIShowTextTooltip') told = args[1]; return dispatch(name, ...args); };
  const low = control('lowThreshold', 'shared'), high = control('highThreshold', 'shared');
  let limited = 0;
  for (let round = 0; round < 12; round++) {
    for (const row of rng.chance(0.5) ? [low, high] : [high, low]) s.submit(row.entryId, number(rng, row));
    const row = rng.pick([low, high]);
    s.find(row.resetId).events.onmouseover();
    s.click(row.resetId);
    const got = s.bundle().settings.shared[row.key];
    if (got !== row.default) limited++;
    const says = / to (default|\d+)/.exec(told);
    assert.ok(says, told);
    assert.equal(says[1] === 'default' ? row.default : Number(says[1]), got, told + ' but gave ' + got);
  }
  assert.ok(limited > 0, 'no reset was limited by the other threshold');
});

// HP type in the menu (window edition): which rows of the bar pages each type leaves usable, and the thirteen number
// rows of beta 16 from slider to save, share code, reset and preview. A `todo` test states a known defect as the
// behaviour wanted; it starts passing when the defect is fixed.
'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, latestPublishedConfig } = require('./boot-layout');
const { booted } = require('./preview-fixture');
const { profile, launch } = require('./storage-fixture');
const { computed } = require('./style-cascade');
const { windowRenderer } = require('./boot-layout');

const root = path.resolve(__dirname, '..');
const schema = JSON.parse(fs.readFileSync(path.join(root, 'settings/schema.json'), 'utf8'));
const renderer = windowRenderer();
const windowEdition = { transformScript: (file, source) => file.includes('hp_colors_v3_renderer') ? renderer : source };

const PAGES = ['Bar', 'HP Text', 'Name', 'Indicators', 'Icons'];
const SIDES = ['enemy', 'ally'];
const rows = schema.filter(row => PAGES.includes(row.page));
const sidesOf = row => row.side === 'side-aware' ? SIDES : [row.side];
const rowOf = key => schema.find(row => row.key === key);
const pascal = text => text[0].toUpperCase() + text.slice(1);
const rowId = (key, side) => 'HPColors' + pascal(key) + (side === 'shared' ? '' : pascal(side)) + 'Row';
const clone = value => JSON.parse(JSON.stringify(value));

const HORIZONTAL_ONLY = ['barWidth', 'barHeight', 'barOffsetX', 'barOffsetY', 'hpTextSize', 'hpTextOffsetX', 'hpTextOffsetY', 'hpTextAlign',
  'nameSize', 'nameOffsetX', 'nameOffsetY', 'nameAlign', 'nameRiseWithPips', 'staminaOffsetX', 'staminaOffsetY', 'pulseReadoutOffsetX',
  'pulseReadoutOffsetY', 'levelOffsetX', 'levelOffsetY', 'ultOffsetX', 'ultOffsetY', 'accessoryAnchorEnabled'];
const VERTICAL_ONLY = ['barSide', 'verticalBarLength', 'verticalLengthByHero', 'verticalThickness', 'verticalGap', 'verticalOffsetY',
  'verticalStatusOffsetX', 'verticalStatusOffsetY', 'verticalStatusSize', 'verticalStatusLayout', 'verticalHpTextSize', 'verticalHpTextOffsetX',
  'verticalHpTextOffsetY', 'verticalHpTextAlign', 'verticalNameSize', 'verticalNameOffsetX', 'verticalNameOffsetY', 'verticalNameAlign',
  'verticalStaminaOffsetX', 'verticalStaminaOffsetY',
  'verticalPulseReadoutOffsetX', 'verticalPulseReadoutOffsetY', 'verticalLevelOffsetX', 'verticalLevelOffsetY', 'verticalUltOffsetX',
  'verticalUltOffsetY'];

// The thirteen: a value per side that is neither the default nor the other side's.
const TEN_AND_THREE = {
  verticalUltOffsetX: [31], verticalUltOffsetY: [-27], verticalLevelOffsetX: [23], verticalLevelOffsetY: [-19],
  verticalStaminaOffsetX: [17, -13], verticalStaminaOffsetY: [29, -21], verticalPulseReadoutOffsetX: [33], verticalPulseReadoutOffsetY: [-25],
  labelSize: [160], labelTilt: [25], nameTilt: [15], hpTextTilt: [12, -18], ultSize: [32],
};
const cases = Object.entries(TEN_AND_THREE).flatMap(([key, values]) =>
  sidesOf(rowOf(key)).map((side, index) => ({ key, side, value: values[index], name: key + ' ' + side })));

// Every switch and mode on, so that nothing but HP type greys a row out. Bar style stays V1: its line rows need it.
function everythingOn(settings, types, more = {}) {
  const next = clone(settings);
  for (const [holder, side] of [[next.shared, 'shared'], [next.side.enemy, 'enemy'], [next.side.ally, 'ally']]) {
    for (const row of schema) if (row.type === 'boolean' && row.key in holder && sidesOf(row).includes(side)) holder[row.key] = true;
  }
  for (const side of SIDES) Object.assign(next.side[side], { hpType: types[side], hpTextColorMode: 'custom', staminaLowThreshold: 2 });
  Object.assign(next.shared, { ultMode: 'custom', ultimateTimerColorMode: 'gradient', hudHealthColorMode: 'custom' }, more);
  return next;
}
const storedValue = (settings, item) => item.side === 'shared' ? settings.shared[item.key] : settings.side[item.side][item.key];
const controlOf = (harness, key, side) => harness.$.HPColorsV3Settings.controls.find(row => row.key === key && row.side === side);
const finder = harness => id => {
  const panel = harness.contextPanel.FindChildTraverse(id);
  assert.ok(panel, id);
  return panel;
};
const activate = (find, id) => find(id).events.onactivate();
function slide(harness, control, value) {
  const slider = finder(harness)(control.sliderId);
  slider.value = value;
  slider.events.onvaluechanged();
  harness.releaseSlider(slider);
}
// Through the rows' own controls, so that each step is an edit that is saved.
function verticalByClicks(harness) {
  const find = finder(harness);
  for (const side of SIDES) activate(find, controlOf(harness, 'hpType', side).options.find(option => option.value === 'vertical').id);
  // Ally HP text is off by default; the pulse readout rows wait for the low-health readout's own size and place.
  for (const [key, side] of [['hpTextVisible', 'ally'], ['pulseEnabled', 'enemy'], ['pulseReadout', 'enemy'], ['pulseReadoutModifiers', 'enemy']]) {
    if (latestPublishedConfig(harness).settings.side[side][key] !== true) activate(find, controlOf(harness, key, side).toggleId);
  }
}

// ====== 1. WHICH ROWS ARE USABLE ======

test('the two lists name every row the schema ties to an HP type', () => {
  const tied = type => rows.filter(row => (row.requires || []).some(c => c.key === 'hpType' && c.is.join() === type)).map(row => row.key).sort();
  assert.deepEqual(tied('horizontal'), [...HORIZONTAL_ONLY].sort());
  assert.deepEqual(tied('vertical'), [...VERTICAL_ONLY].sort());
});

test('with everything switched on, only the other HP type\'s rows are greyed out, on each side', () => {
  const m = booted(windowEdition);
  m.open();
  const greyed = side => rows.filter(row => sidesOf(row).includes(side))
    .filter(row => m.find(rowId(row.key, side)).BHasClass('HPC3RowDisabled')).map(row => row.key).sort();
  const otherType = type => type === 'vertical' ? HORIZONTAL_ONLY : VERTICAL_ONLY;
  for (const [enemy, ally] of [['vertical', 'vertical'], ['horizontal', 'horizontal'], ['vertical', 'horizontal'], ['horizontal', 'vertical']]) {
    const types = { enemy, ally }, label = enemy + '/' + ally;
    assert.equal(m.api().applySettings(everythingOn(m.settings(), types)), true, label);
    for (const side of SIDES) {
      // Names rise with OLD boxes only, and this bar is V1.
      const want = rows.filter(row => row.side !== 'shared' && sidesOf(row).includes(side) && otherType(types[side]).includes(row.key))
        .map(row => row.key).sort();
      assert.deepEqual(greyed(side), want, label + ' ' + side);
    }
    // A row for both sides is greyed only when neither side has its type.
    const shared = rows.filter(row => row.side === 'shared'
      && ((row.key === 'nameRiseWithPips') || (enemy === ally && otherType(enemy).includes(row.key)))).map(row => row.key).sort();
    assert.deepEqual(greyed('shared'), shared, label + ' shared');
  }
  for (const [type, off] of [['vertical', true], ['horizontal', false]]) {
    m.api().applySettings(everythingOn(m.settings(), { enemy: type, ally: type }, { barStyle: 'old' }));
    assert.equal(m.find(rowId('nameRiseWithPips', 'shared')).BHasClass('HPC3RowDisabled'), off, 'OLD boxes, ' + type);
  }
});

// Rows that are usable on a vertical bar and leave the bar over the hero as it was, whatever else is set.
function deadOnVertical() {
  const m = booted(windowEdition);
  m.open();
  const api = m.h.$.HPColorsV3Renderer, facts = clone(m.preview().facts);
  // One HP share in each colour band, the low one with every dash spent.
  const inputs = SIDES.flatMap(side => ['team1', 'team2'].flatMap(team => [[0.95, 1, 0, [false, false, false]], [0.75, 19, 6, [false, false, true]],
    [0.45, 27, 20, [false, true, true]], [0.05, 40, 0, [true, true, true]]]
    .map(([fraction, level, effects, stamina]) => Object.assign(clone(facts), { side, team, enemy: side === 'enemy', friend: side === 'ally',
      fraction, fillCoverage: fraction, level, effects, stamina, bounty: 1234, hero: 'hero_inferno',
      flags: { health_critical: fraction < 0.1, ShowCriticalState: true } }))));
  const base = everythingOn(m.settings(), { enemy: 'vertical', ally: 'vertical' });
  for (const side of SIDES) Object.assign(base.side[side], { pulseThreshold: 40, staminaColorMode: 'fixed' });
  const variants = [{}, { shared: { barStyle: 'old' } }, { shared: { barStyle: 'original' }, side: { barOutlineEnabled: false } },
    { shared: { ultMode: 'hero' }, side: { hpTextFormat: 'both', barColorMode: 'gradient', staminaColorMode: 'team', nameColorMode: 'team',
      pulseColorMode: 'fixed' } }, { side: { pulseEnabled: false, hpTextColorMode: 'team' } },
    { side: { barColorTeamHigh: false, hpTextTeamHigh: false } }].map(change => {
    const next = clone(base);
    Object.assign(next.shared, change.shared);
    for (const side of SIDES) for (const [key, value] of Object.entries(change.side || {})) if (key in next.side[side]) next.side[side][key] = value;
    return next;
  });
  const drawn = (settings, input) => {
    const plan = api.plan(clone(input), settings, { hero: 'hero_inferno' }), window = plan.window;
    return JSON.stringify([plan.styles, plan.classes, plan.parents, plan.texts, plan.old, window && [window.move, window.to]]);
  };
  const before = variants.map(settings => inputs.map(input => drawn(settings, input)));
  const others = (row, value) => row.type === 'boolean' ? [!value] : row.type === 'color' ? ['#123456']
    : row.type === 'enum' ? row.options.map(option => option.value).filter(option => option !== value)
      : [...row.bounds, Math.min(row.bounds[1], value + 7 * row.step)].filter(next => next !== value);
  const acts = (row, side) => variants.some((settings, at) => others(row, storedValue(settings, { key: row.key, side })).some(value => {
    const next = clone(settings);
    (side === 'shared' ? next.shared : next.side[side])[row.key] = value;
    return inputs.some((input, index) => (side === 'shared' || input.side === side) && drawn(next, input) !== before[at][index]);
  }));
  // These draw on the player's own HUD or the top bar; over a hero they do nothing to a vertical bar.
  const elsewhere = ['hudHealthColorMode', 'hudHealthColor', 'hudShieldStyle', 'pickupSize', 'pickupSpacing', 'pickupOffsetX', 'pickupOffsetY'];
  return [...new Set(rows.filter(row => row.key !== 'hpType' && !elsewhere.includes(row.key) && !HORIZONTAL_ONLY.includes(row.key))
    .filter(row => sidesOf(row).some(side => !acts(row, side))).map(row => row.key))].sort();
}
test('every row that is usable on a vertical bar changes what is drawn over the hero, or draws elsewhere', () => {
  assert.deepEqual(deadOnVertical(), []);
  for (const key of ['pickupOffsetX', 'pickupOffsetY']) assert.match(rowOf(key).help, /vertical bar has its own status effect offsets/, key);
});

function greyedWith(key, change) {
  const m = booted(windowEdition);
  m.open();
  const next = everythingOn(m.settings(), { enemy: 'vertical', ally: 'vertical' });
  change(next);
  assert.equal(m.api().applySettings(next), true);
  return m.find(rowId(key, 'shared')).BHasClass('HPC3RowDisabled');
}
test('Name tilt is greyed out only while neither side shows a name', () => {
  assert.equal(greyedWith('nameTilt', next => { for (const side of SIDES) next.side[side].nameVisible = false; }), true);
  assert.equal(greyedWith('nameTilt', next => { next.side.enemy.nameVisible = false; }), false);
});
for (const key of ['labelSize', 'labelTilt']) {
  test(key + ' is greyed out only while all three labels are hidden', () => {
    const hide = labels => next => { for (const label of labels) next.shared[label + 'IndicatorVisible'] = false; };
    assert.equal(greyedWith(key, hide(['critical', 'assassinate', 'unkillable'])), true);
    assert.equal(greyedWith(key, hide(['critical', 'assassinate'])), false);
  });
}

// ====== ROWS THE BAR TYPE OR STYLE RULES OUT LEAVE THE LIST ======

const gone = (m, key, side = 'enemy') => computed(m.find(rowId(key, side)), 'visibility') === 'collapse';
const greyedOut = (m, key, side = 'enemy') => m.find(rowId(key, side)).BHasClass('HPC3RowDisabled');
const hiddenRows = m => rows.flatMap(row => sidesOf(row).filter(side => gone(m, row.key, side)).map(side => row.key + ' ' + side)).sort();
function ruledOut(types, style) {
  const excluded = (key, side) => (types[side] === 'vertical' ? HORIZONTAL_ONLY : VERTICAL_ONLY).includes(key)
    || key === 'nameRiseWithPips' && style !== 'old' || key === 'linesVisible' && style === 'old';
  return rows.flatMap(row => sidesOf(row)
    .filter(side => (side === 'shared' ? SIDES : [side]).every(each => excluded(row.key, each)))
    .map(side => row.key + ' ' + side)).sort();
}
function opened(options = windowEdition) {
  const m = booted(options);
  m.open();
  return m;
}
const set = (m, types, more) => assert.equal(m.api().applySettings(everythingOn(m.settings(), types, more)), true);
const pickType = (m, side, type) => activate(m.find, controlOf(m.h, 'hpType', side).options.find(option => option.value === type).id);
const searchFor = (m, text) => {
  m.find('HPColorsSearchField').text = text;
  m.find('HPColorsSearchField').events.ontextentrychange();
};
const tooltip = (m, key, side) => {
  m.find(rowId(key, side)).events.onmouseover();
  return m.h.dispatches.filter(event => event[0] === 'UIShowTextTooltip').at(-1)[2];
};
const HORIZONTAL = { enemy: 'horizontal', ally: 'horizontal' }, VERTICAL = { enemy: 'vertical', ally: 'vertical' };

test('a row the HP type or bar style rules out leaves the list, on each side by itself', () => {
  const m = opened();
  for (const types of [HORIZONTAL, VERTICAL, { enemy: 'vertical', ally: 'horizontal' }, { enemy: 'horizontal', ally: 'vertical' }]) {
    for (const barStyle of ['none', 'old']) {
      set(m, types, { barStyle });
      assert.deepEqual(hiddenRows(m), ruledOut(types, barStyle), types.enemy + '/' + types.ally + ' ' + barStyle);
    }
  }
});

test('a row greyed out for a switch that is off stays in the list', () => {
  const m = opened();
  assert.equal(greyedOut(m, 'hpTextFormat', 'ally'), true);
  assert.equal(gone(m, 'hpTextFormat', 'ally'), false);
  // Ruled out by the type as well as by the switch: the type decides.
  assert.equal(gone(m, 'verticalHpTextOffsetX', 'ally'), true);
  for (const key of ['hpType', 'barStyle']) assert.equal(gone(m, key, key === 'barStyle' ? 'shared' : 'ally'), false, key);
});

test('rows come back at once by hand, by undo and by reset', () => {
  const m = opened();
  const shows = (type, note) => {
    assert.equal(gone(m, 'verticalGap'), type !== 'vertical', note);
    assert.equal(gone(m, 'barWidth'), type !== 'horizontal', note);
    assert.equal(gone(m, 'verticalGap', 'ally'), true, note + ': the other side keeps its own');
  };
  shows('horizontal', 'at the start');
  pickType(m, 'enemy', 'vertical');
  shows('vertical', 'by hand');
  activate(m.find, 'HPColorsUndoButton');
  shows('horizontal', 'undo');
  pickType(m, 'enemy', 'vertical');
  activate(m.find, controlOf(m.h, 'hpType', 'enemy').resetId);
  shows('horizontal', 'reset');
});

test('rows come back with an imported code', () => {
  const from = storeMenu(profile()), to = storeMenu(profile());
  const click = (menu, id) => activate(finder(menu.harness), id);
  click(from, controlOf(from.harness, 'hpType', 'enemy').options.find(option => option.value === 'vertical').id);
  click(from, 'HPColorsSettingsCopyButton');
  const row = finder(to.harness)(rowId('verticalGap', 'enemy'));
  assert.equal(row.BHasClass('HPC3TypeHidden'), true);
  finder(to.harness)('HPColorsSettingsCodeEntry').text = finder(from.harness)('HPColorsSettingsCodeEntry').text;
  click(to, 'HPColorsSettingsImportButton');
  assert.equal(row.BHasClass('HPC3TypeHidden'), false);
});

test('a hero rule on HP type keeps both types\' rows in the list', () => {
  const m = opened(), type = controlOf(m.h, 'hpType', 'enemy');
  for (const id of [type.conditionId, 'HPColorsConditionOption1', 'HPColorsConditionApplyButton']) activate(m.find, id);
  assert.deepEqual([gone(m, 'verticalGap'), gone(m, 'barWidth')], [false, false]);
  assert.equal(gone(m, 'verticalGap', 'ally'), true);
  for (const id of [type.conditionId, 'HPColorsConditionRemoveButton']) activate(m.find, id);
  assert.deepEqual([gone(m, 'verticalGap'), gone(m, 'barWidth')], [true, false]);
});

test('search shows a row that left the list, greyed with its reason, until the search changes', () => {
  const m = opened();
  searchFor(m, 'side gap');
  assert.deepEqual([gone(m, 'verticalGap'), greyedOut(m, 'verticalGap')], [false, true]);
  assert.match(tooltip(m, 'verticalGap', 'enemy'), /^Set HP type to Vertical to change this\./);
  assert.equal(gone(m, 'barSide'), true, 'a ruled-out row that does not match stays away');
  searchFor(m, 'name size');
  assert.equal(gone(m, 'verticalGap'), true);
  searchFor(m, '');
  assert.equal(gone(m, 'verticalGap'), true);
  assert.equal(gone(m, 'verticalNameSize'), true);
});

test('the NEW tab shows a row that left the list, until the page or the search changes', () => {
  const m = opened();
  set(m, { enemy: 'horizontal', ally: 'vertical' });
  const menu = m.h.$.HPColorsV3Settings.menu, item = menu.news.find(entry => entry.id === 'ally-stamina');
  const nav = name => menu.pages.find(page => page.name === name).navId;
  const follow = () => { activate(m.find, nav('New')); activate(m.find, item.buttonId); };
  assert.equal(gone(m, 'staminaOffsetX', 'ally'), true);
  follow();
  assert.deepEqual([gone(m, 'staminaOffsetX', 'ally'), greyedOut(m, 'staminaOffsetX', 'ally')], [false, true]);
  assert.equal(gone(m, 'barWidth', 'ally'), true, 'only the rows the item names');
  activate(m.find, nav('Name'));
  activate(m.find, nav('Indicators'));
  assert.equal(gone(m, 'staminaOffsetX', 'ally'), true, 'after leaving the page');
  follow();
  searchFor(m, 'side gap');
  searchFor(m, '');
  assert.equal(gone(m, 'staminaOffsetX', 'ally'), true, 'after a search');
});

test('in the standard edition the vertical rows leave the list, and HP type stays with its reason', () => {
  const m = opened({});
  assert.deepEqual(hiddenRows(m), ruledOut(HORIZONTAL, 'none'));
  assert.deepEqual([gone(m, 'hpType'), greyedOut(m, 'hpType')], [false, true]);
  searchFor(m, 'side gap');
  assert.equal(gone(m, 'verticalGap'), false);
  assert.match(tooltip(m, 'verticalGap', 'enemy'), /^Window edition only\./);
});

test('an empty section goes too, no card or fold is left empty, and the fold counts the rows it shows', () => {
  const m = opened(), menu = m.h.$.HPColorsV3Settings.menu;
  const anchor = menu.containers.find(box => box.rows.length === 1 && box.rows[0] === rowId('accessoryAnchorEnabled', 'shared'));
  for (const types of [HORIZONTAL, VERTICAL, { enemy: 'vertical', ally: 'horizontal' }]) {
    for (const barStyle of ['none', 'old']) {
      set(m, types, { barStyle });
      assert.equal(m.find(anchor.id).BHasClass('HPC3TypeHidden'), types.enemy === 'vertical' && types.ally === 'vertical');
      for (const side of SIDES) {
        activate(m.find, menu.groups.flatMap(group => group.sides || []).find(tab => tab.side === side).id);
        for (const fold of menu.folds) {
          const shown = fold.rows.filter(row => (row.side === 'shared' || fold.singleSide || row.side === side)
            && !m.find(row.id).BHasClass('HPC3TypeHidden')).length;
          assert.ok(shown > 0, fold.id + ' ' + side);
          assert.equal(m.find(fold.labelId).text, fold.level.toUpperCase() + ' · ' + shown);
        }
      }
    }
  }
});

// Beta 18 and 19 hid PRESETS, NEW and COLORBLIND, which hold no setting rows, once a type or style had changed.
test('every page of the menu can be seen when it is opened, whatever the HP types and the bar style', () => {
  const m = opened(), menu = m.h.$.HPColorsV3Settings.menu;
  for (const types of [HORIZONTAL, VERTICAL, { enemy: 'vertical', ally: 'horizontal' }, HORIZONTAL]) {
    for (const barStyle of ['none', 'old', 'original']) {
      set(m, types, { barStyle });
      for (const page of menu.pages) {
        activate(m.find, page.navId);
        const body = m.find(page.id), note = page.name + ' ' + types.enemy + '/' + types.ally + ' ' + barStyle;
        assert.equal(computed(body, 'visibility'), 'visible', note);
        assert.ok(body.Children().some(child => computed(child, 'visibility') !== 'collapse'), note + ': nothing on it');
      }
    }
  }
});

// ====== 2. THE THIRTEEN NUMBER ROWS ======

const storeMenu = storeProfile => {
  const fx = launch(storeProfile, { boot: () => loadLayout('hud_escape_menu.xml', windowEdition) });
  fx.run(3000);
  return fx;
};
const check = (settings, want, note) => {
  for (const item of cases) assert.equal(storedValue(settings, item), want(item), note + ': ' + item.name);
};

test('each of the thirteen: the slider stores it, a reload keeps it, a share code carries it, reset restores it', () => {
  const stored = profile(), first = storeMenu(stored), harness = first.harness;
  verticalByClicks(harness);
  for (const item of cases) {
    const control = controlOf(harness, item.key, item.side);
    assert.notEqual(item.value, control.default, item.name);
    assert.equal(finder(harness)(control.rowId).BHasClass('HPC3RowDisabled'), false, item.name + ' usable');
    slide(harness, control, item.value);
    assert.equal(storedValue(latestPublishedConfig(harness).settings, item), item.value, 'published: ' + item.name);
  }
  check(first.settings(), item => item.value, 'stored');
  first.run(10000);

  const second = storeMenu(stored), reloaded = second.harness;
  check(latestPublishedConfig(reloaded).settings, item => item.value, 'after a reload');
  for (const item of cases) {
    const control = controlOf(reloaded, item.key, item.side);
    assert.equal(Number(finder(reloaded)(control.sliderId).value), item.value, 'slider after a reload: ' + item.name);
    assert.equal(Number(finder(reloaded)(control.entryId).text), item.value, 'field after a reload: ' + item.name);
  }

  activate(finder(reloaded), 'HPColorsSettingsCopyButton');
  const code = finder(reloaded)('HPColorsSettingsCodeEntry').text;
  assert.ok(code.length > 0, 'a share code');
  const other = storeMenu(profile()), imported = other.harness;
  check(latestPublishedConfig(imported).settings, item => controlOf(imported, item.key, item.side).default, 'a fresh menu');
  finder(imported)('HPColorsSettingsCodeEntry').text = code;
  activate(finder(imported), 'HPColorsSettingsImportButton');
  check(latestPublishedConfig(imported).settings, item => item.value, 'imported');

  for (const item of cases) activate(finder(reloaded), controlOf(reloaded, item.key, item.side).resetId);
  const defaults = item => controlOf(reloaded, item.key, item.side).default;
  check(latestPublishedConfig(reloaded).settings, defaults, 'reset');
  second.run(10000);
  check(storeMenu(stored).settings(), defaults, 'reset and reloaded');
});

// The panels each row is meant to change.
const PAINTS = {
  verticalUltOffsetX: ['UltPanel'], verticalUltOffsetY: ['UltPanel'], verticalLevelOffsetX: ['Level'], verticalLevelOffsetY: ['Level'],
  verticalStaminaOffsetX: ['StaminaAnchor'], verticalStaminaOffsetY: ['StaminaAnchor'], verticalPulseReadoutOffsetX: ['ReadoutLine'],
  verticalPulseReadoutOffsetY: ['ReadoutLine'], labelSize: ['CriticalIndicator', 'AssassinateIndicator', 'UnkillableIndicator'],
  labelTilt: ['CriticalIndicator', 'AssassinateIndicator', 'UnkillableIndicator'], nameTilt: ['Name'], hpTextTilt: ['HpText'],
  ultSize: ['UltBackground'],
};
const painted = (m, part) => {
  const panel = m.find('HPColorsPreview' + part), style = {};
  for (const [name, value] of Object.entries(panel.style)) if (typeof value !== 'function' && value != null && value !== '') style[name] = String(value);
  return JSON.stringify([panel.GetParent().id, style]);
};
function previewMenu(types = { enemy: 'vertical', ally: 'vertical' }) {
  const m = booted(windowEdition);
  m.open();
  if (types.enemy === 'vertical' && types.ally === 'vertical') verticalByClicks(m.h);
  else m.api().applySettings(everythingOn(m.settings(), types));
  m.h.scheduler.runFor(1500);
  return m;
}
function slideInPreview(m, item) {
  slide(m.h, controlOf(m.h, item.key, item.side), item.value);
  m.h.scheduler.runFor(1500);
}

test('each of the thirteen changes its panel of the preview\'s vertical bar', () => {
  const m = previewMenu();
  for (const item of cases) {
    if (item.side !== 'shared') activate(m.find, 'HPColorsPreviewSideOption' + pascal(item.side));
    // The pulse readout's own place shows below the pulse threshold only.
    m.slider(item.key.startsWith('verticalPulseReadout') ? 5 : 75);
    m.h.scheduler.runFor(1500);
    assert.equal(m.find('HPColorsPreviewCanvas').BHasClass('HPColorsV3Vertical'), true, item.name);
    const before = PAINTS[item.key].map(part => painted(m, part));
    slideInPreview(m, item);
    PAINTS[item.key].forEach((part, index) => assert.notEqual(painted(m, part), before[index], item.name + ': ' + part));
  }
});

const shownLabels = m => ['Critical', 'Assassinate', 'Unkillable']
  .filter(label => computed(m.find('HPColorsPreview' + label + 'Indicator'), 'visibility') === 'visible');
for (const key of ['labelSize', 'labelTilt']) {
  test(key + ': the preview shows a label to judge it by', () => {
    const m = previewMenu();
    assert.deepEqual(shownLabels(m), [], 'no label at this health');
    slideInPreview(m, cases.find(item => item.key === key));
    assert.deepEqual(shownLabels(m), ['Critical']);
    const hidden = previewMenu();
    activate(hidden.find, controlOf(hidden.h, 'criticalIndicatorVisible', 'shared').toggleId);
    hidden.h.scheduler.runFor(1500);
    slideInPreview(hidden, cases.find(item => item.key === key));
    assert.deepEqual(shownLabels(hidden), ['Assassinate'], 'the first label that is switched on');
  });
}

for (const [key, types, shows] of [['verticalUltOffsetX', { enemy: 'horizontal', ally: 'vertical' }, 'ally'],
  ['ultOffsetX', { enemy: 'vertical', ally: 'horizontal' }, 'ally'], ['verticalUltOffsetX', { enemy: 'vertical', ally: 'horizontal' }, 'enemy']]) {
  test(key + ' with ' + types.enemy + ' enemies and ' + types.ally + ' allies: the preview shows the side it moves', () => {
    const m = previewMenu(types);
    activate(m.find, 'HPColorsPreviewSideOption' + pascal(shows === 'ally' ? 'enemy' : 'ally'));
    m.h.scheduler.runFor(1500);
    const before = painted(m, 'UltPanel');
    slideInPreview(m, { key, side: 'shared', value: 40 });
    assert.equal(m.preview().side, shows);
    assert.notEqual(painted(m, 'UltPanel'), before);
  });
}
test('a row for both sides leaves the preview\'s side alone when both sides take it', () => {
  const m = previewMenu();
  for (const side of ['Ally', 'Enemy']) {
    activate(m.find, 'HPColorsPreviewSideOption' + side);
    slideInPreview(m, { key: 'verticalUltOffsetX', side: 'shared', value: side === 'Ally' ? 40 : 50 });
    assert.equal(m.preview().side, side.toLowerCase());
  }
});

test('the preview\'s name is in the frame that shakes on a hero, and leaves it on a unit', () => {
  for (const type of ['vertical', 'horizontal']) {
    const m = previewMenu({ enemy: type, ally: type });
    assert.equal(m.find('HPColorsPreviewName').GetParent().id, 'HPColorsPreviewMotion', type);
    activate(m.find, 'HPColorsNavUnitsButton');
    m.h.scheduler.runFor(1500);
    assert.equal(m.find('HPColorsPreviewName').GetParent().id, 'HPColorsPreviewCanvas', type + ' then Units');
  }
});

test('a turned preview bar has room around it for its thickest outline', () => {
  for (const type of ['horizontal', 'vertical']) {
    const m = booted({ ...windowEdition, previewLayout: 'engine' });
    const run = () => { for (let at = 0; at < 2000; at += 20) { m.relayout(); m.h.scheduler.runFor(20); } };
    m.open();
    m.api().applySettings(everythingOn(m.settings(), { enemy: type, ally: type }));
    run();
    slide(m.h, controlOf(m.h, 'barOutlineThickness', 'enemy'), 10);
    run();
    const bar = m.find('HPColorsPreviewBar'), px = name => parseFloat(computed(bar, name));
    assert.deepEqual([px('marginLeft'), px('marginTop') + px('height') / 2], [13, 74], type);
    if (type === 'horizontal') continue;
    const outline = m.find('HPColorsPreviewBarOutline').style, width = parseFloat(outline.width), height = parseFloat(outline.height);
    assert.ok(width > 79 && width <= px('width') && height > 18 && height <= px('height'), 'outline ' + width + ' by ' + height);
    const [x, y] = outline.transform.match(/-?[\d.]+px/g).map(parseFloat);
    // The bar's inside is 69 by 12, at 6 and 3.5 of its content box.
    assert.deepEqual([x + width / 2, y + height / 2], [40.5, 9.5], 'the outline stays around the inside');
  }
});

test('a vertical preview bar does not grow at critical health', () => {
  for (const [type, grown] of [['vertical', '1'], ['horizontal', '1.2']]) {
    const m = previewMenu({ enemy: type, ally: type });
    m.slider(5);
    m.h.scheduler.runFor(1500);
    assert.equal(computed(m.find('HPColorsPreviewBar'), 'preTransformScale2d'), grown, type);
  }
});

test('Stamina width still widens the dashes of a vertical bar at its upper end', () => {
    const m = previewMenu();
    activate(m.find, 'HPColorsPreviewSideOptionAlly');
    activate(m.find, controlOf(m.h, 'staminaShape', 'ally').options.find(option => option.value === 'box').id);
    const width = value => {
      slide(m.h, controlOf(m.h, 'staminaWidth', 'ally'), value);
      m.h.scheduler.runFor(1500);
      return parseFloat(m.find('HPColorsPreviewStaminaIcon1').style.width);
    };
    const narrower = width(18);
    assert.ok(width(22) > narrower, 'width at 22 and at 18');
  });

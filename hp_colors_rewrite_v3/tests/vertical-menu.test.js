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
const { enableCanvasWindow } = require('../tools/stage-scripts');

const root = path.resolve(__dirname, '..');
const schema = JSON.parse(fs.readFileSync(path.join(root, 'settings/schema.json'), 'utf8'));
// From the source: a staged renderer has its window switch folded away.
const renderer = enableCanvasWindow(fs.readFileSync(path.join(root, 'panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'));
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
  'verticalStatusOffsetX', 'verticalStatusOffsetY', 'verticalStatusSize', 'verticalHpTextSize', 'verticalHpTextOffsetX', 'verticalHpTextOffsetY', 'verticalHpTextAlign', 'verticalNameSize',
  'verticalNameOffsetX', 'verticalNameOffsetY', 'verticalNameAlign', 'verticalStaminaOffsetX', 'verticalStaminaOffsetY',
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
  // These draw on the player's own HUD or the top bar, never over a hero.
  const elsewhere = ['hudHealthColorMode', 'hudHealthColor', 'hudShieldStyle', 'pickupSize', 'pickupSpacing'];
  return [...new Set(rows.filter(row => row.key !== 'hpType' && !elsewhere.includes(row.key) && !HORIZONTAL_ONLY.includes(row.key))
    .filter(row => sidesOf(row).some(side => !acts(row, side))).map(row => row.key))].sort();
}
let dead = null;
const deadRows = () => dead || (dead = deadOnVertical());
const KNOWN_DEAD = ['pickupOffsetX', 'pickupOffsetY'];

test('every other row that is usable on a vertical bar changes what is drawn over the hero', () => {
  assert.deepEqual(deadRows().filter(key => !KNOWN_DEAD.includes(key)), []);
});

test('no row that is usable on a vertical bar leaves it unchanged',
  { todo: 'the status row offsets move a horizontal bar\'s icons only (and the top bar\'s pickups), and are not greyed out' }, () => {
    assert.deepEqual(deadRows(), []);
  });

function greyedWith(key, change) {
  const m = booted(windowEdition);
  m.open();
  const next = everythingOn(m.settings(), { enemy: 'vertical', ally: 'vertical' });
  change(next);
  assert.equal(m.api().applySettings(next), true);
  return m.find(rowId(key, 'shared')).BHasClass('HPC3RowDisabled');
}
test('Name tilt is greyed out while neither side shows a name', { todo: 'nameTilt has no requires' }, () => {
  assert.equal(greyedWith('nameTilt', next => { for (const side of SIDES) next.side[side].nameVisible = false; }), true);
});
for (const key of ['labelSize', 'labelTilt']) {
  test(key + ' is greyed out while all three labels are hidden', { todo: key + ' has no requires' }, () => {
    assert.equal(greyedWith(key, next => {
      for (const label of ['critical', 'assassinate', 'unkillable']) next.shared[label + 'IndicatorVisible'] = false;
    }), true);
  });
}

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
  verticalStaminaOffsetX: ['Stamina'], verticalStaminaOffsetY: ['Stamina'], verticalPulseReadoutOffsetX: ['ReadoutLine'],
  verticalPulseReadoutOffsetY: ['ReadoutLine'], labelSize: ['CriticalIndicator', 'AssassinateIndicator', 'UnkillableIndicator'],
  labelTilt: ['CriticalAnchor', 'AssassinateAnchor', 'UnkillableAnchor'], nameTilt: ['Name'], hpTextTilt: ['HpText'],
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

for (const key of ['labelSize', 'labelTilt']) {
  test(key + ': the preview shows a label to judge it by',
    { todo: 'only a label\'s offset or visibility rows put a sample label in the preview' }, () => {
      const m = previewMenu();
      slideInPreview(m, cases.find(item => item.key === key));
      assert.ok(['Critical', 'Assassinate', 'Unkillable']
        .some(label => computed(m.find('HPColorsPreview' + label + 'Indicator'), 'visibility') !== 'collapse'
          && computed(m.find('HPColorsPreview' + label + 'Indicator'), 'visibility') !== undefined));
    });
}

for (const [key, types] of [['verticalUltOffsetX', { enemy: 'horizontal', ally: 'vertical' }],
  ['ultOffsetX', { enemy: 'vertical', ally: 'horizontal' }]]) {
  test(key + ' with one side of each type: the preview shows the side it moves',
    { todo: 'a row for both sides leaves the preview on the side it was showing' }, () => {
      const m = previewMenu(types), before = painted(m, 'UltPanel'), side = m.preview().side;
      slideInPreview(m, { key, side: 'shared', value: 40 });
      assert.notEqual(m.preview().side, side);
      assert.notEqual(painted(m, 'UltPanel'), before);
    });
}

test('Stamina width still widens the dashes of a vertical bar at its upper end',
  { todo: 'dashes are shrunk whole to fit the bar\'s column: past that, a wider setting only makes them flatter' }, () => {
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

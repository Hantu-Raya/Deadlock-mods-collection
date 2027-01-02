'use strict';
// A greyed row must really do nothing (user, 2026-11-02: rows were greyed or editable regardless of whether
// they changed the bars). For several setting mixes, every row the menu greys is changed to another valid
// value and the world renderer plan is recomputed for hero, objective and neutral camp bars on both sides
// at low, middle and high health: no greyed row may change any bar that would be customized.
// Ways this can fail: a requirement that greys a row the HP number, objective bars or neutral camps still
// use; a plan sample that skips a bar kind or health band; a unit bar sampled while its gate is closed (the
// carrier would leave it stock, so it must count as unchanged).
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout, latestPublishedConfig, runInVm, windowRenderer } = require('./boot-layout');

function booted() {
  const boot = loadLayout('hud_escape_menu.xml');
  boot.includeScripts();
  const h = boot.harness;
  let menuApi;
  const store = h.$.HPColorsV3Store;
  h.$.HPColorsV3Store = { ...store, attach(api) { menuApi = api; return store.attach(api); } };
  boot.onload();
  const find = id => h.contextPanel.FindChildTraverse(id);
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), boot.context);
  const slider = find('HPColorsPreviewHealthSlider'); slider.value = 10; slider.events.onvaluechanged();
  return { h, find, api: () => menuApi, facts: () => h.$.HPColorsV3Preview.inspect().facts };
}

const clone = value => JSON.parse(JSON.stringify(value));
function other(row, value) {
  if (row.type === 'boolean') return !value;
  if (row.type === 'enum') return row.options.map(option => option.value).find(option => option !== value);
  if (row.type === 'color') return value === '#123456' ? '#654321' : '#123456';
  const step = (row.step || 1) * 5, [low, high] = row.bounds;
  return value + step <= high ? value + step : value - step >= low ? value - step : value === low ? high : low;
}
const MIXES = {
  defaults: settings => settings,
  allyNumber: settings => { settings.side.ally.hpTextVisible = true; return settings; },
  old: settings => { settings.shared.barStyle = 'old'; return settings; },
  colorsOff: settings => {
    for (const side of ['enemy', 'ally']) Object.assign(settings.side[side], { barColorEnabled: false, hpTextVisible: false });
    return settings;
  },
  colorsOffUnits: settings => {
    for (const side of ['enemy', 'ally']) Object.assign(settings.side[side], { barColorEnabled: false, hpTextVisible: false, objectiveEnabled: true });
    settings.shared.neutralEnabled = true; return settings;
  },
  numberPulse: settings => {
    for (const side of ['enemy', 'ally']) Object.assign(settings.side[side], { barColorEnabled: false, hpTextVisible: true, pulseEnabled: true, pulseReadout: true, pulseColorEnabled: true });
    return settings;
  },
};

test('a greyed row never changes a customized hero, objective or neutral camp bar', () => {
  const m = booted();
  const contract = m.h.$.HPColorsV3Settings, base = m.facts();
  const samples = [];
  for (const fraction of [0.1, 0.5, 0.9]) {
    const health = { ...base, fraction, fillCoverage: fraction };
    samples.push({ ...health, kind: 'player', side: 'enemy', enemy: true, friend: false, ultimateAngle: 180, bounty: 1234 });
    samples.push({ ...health, kind: 'player', side: 'ally', enemy: false, friend: true, ultimateAngle: 180 });
    samples.push({ ...health, kind: 'building', side: 'enemy', enemy: true, friend: false });
    samples.push({ ...health, kind: 'building', side: 'ally', enemy: false, friend: true });
    samples.push({ ...health, kind: 'neutral', side: 'neutral', enemy: false, friend: false });
  }
  // The carrier leaves a unit bar stock while its gate is closed (renderer carrier eligibility).
  const customized = (input, settings) => input.kind === 'player' ||
    (input.side === 'neutral' ? settings.shared.neutralEnabled : settings.side[input.side].objectiveEnabled);
  const bars = settings => samples.map(input =>
    customized(input, settings) ? JSON.stringify(m.h.$.HPColorsV3Renderer.plan(input, settings)) : 'stock');
  const leaks = [];
  let greyed = 0;
  for (const [name, mix] of Object.entries(MIXES)) {
    m.api().applySettings(mix(clone(contract.defaults)), {});
    const settings = clone(latestPublishedConfig(m.h).settings), before = bars(settings).join('\n');
    for (const row of contract.controls) {
      if (!m.find(row.rowId).BHasClass('HPC3RowDisabled')) continue;
      greyed++;
      const changed = clone(settings), holder = row.side === 'shared' ? changed.shared : changed.side[row.side];
      holder[row.key] = other(row, holder[row.key]);
      if (bars(changed).join('\n') !== before) leaks.push(name + ': ' + row.key + ' (' + row.side + ')');
    }
  }
  assert.ok(greyed > 100, 'the mixes grey many rows (' + greyed + ')');
  assert.deepEqual(leaks, []);
});

// The same rule both ways, on random menu states: a row that is listed and not greyed changes some customized bar for
// some value, and a greyed or hidden row changes none. Also true straight after boot, before any edit, with or without
// a settings store (bugs N62, B027). PROP_SEED=<seed> replays one state.
const { booted: windowBoot } = require('./preview-fixture');
const { profile, launch } = require('./storage-fixture');
const { random, seeds, rowValue } = require('./seeded');

// The window edition packs the parts into one canvas and the shader moves each back by its packing offset. Planning without
// the offsets gives painted places, so that a row which only repacks the canvas does not count as changing the bar.
const packed = windowRenderer();
const renderer = packed.replace('return places && places[part] || STILL;', 'return STILL;');
assert.notEqual(renderer, packed, 'the packing offset of the renderer');
const windowEdition = { transformScript: (file, source) => file.includes('hp_colors_v3_renderer') ? renderer : source };
// Rows whose effect is on something else than the bar over a unit: the player's own HUD and the top bar.
const ELSEWHERE = /^(hud|pickup(Size|Spacing|OffsetX|OffsetY)$|team(Amber|Sapphire)Color$)/;
// A switch may show only through a row it unlocks, at a value that row can take.
const UNLOCKS = { pulseEnabled: ['pulseReadout', true], pulseReadoutModifiers: ['pulseReadoutSize', 24] };
const LABELS = ['critical', 'assassinate', 'unkillable'];
// The two known exceptions, greyed rows that still move parts: only through room the layout keeps for something it does
// not draw (the badge at its set size with ultimate progress off, a hidden HP number on a vertical bar). A usable row
// would tell the standard edition, which has no Vertical, to set HP type to Vertical.
const ROOM_ONLY = {
  ultSize: settings => !settings.shared.ultimateTimerEnabled,
  hpTextFormat: (settings, side) => settings.side[side].hpType === 'vertical' && !settings.side[side].hpTextVisible,
};
const UNITS = { objective: ['', 'guardian', 'walker', 'baseGuardian', 'shrine'], npc: ['', 'smallCamp', 'mediumCamp', 'largeCamp'] };

// Bars of every kind, side and team: above the high threshold, in the middle, low, and low enough to pulse.
function samples(base) {
  const list = [];
  const states = [[0.95, 1, 0, [false, false, false]], [0.45, 27, 20, [false, true, true]], [0.2, 33, 3, [false, true, true]],
    [0.05, 40, 0, [true, true, true]]];
  for (const [fraction, level, effects, stamina] of states) {
    const health = { ...base, fraction, fillCoverage: fraction, level, effects, stamina, bounty: 1234, ultimateAngle: 180,
      hero: 'hero_inferno', flags: { health_critical: fraction < 0.1, ShowCriticalState: true } };
    for (const side of ['enemy', 'ally']) {
      const own = { ...health, side, enemy: side === 'enemy', friend: side === 'ally' };
      for (const team of ['team1', 'team2', 'unknown']) list.push({ ...own, team });
      for (const unit of UNITS.objective) list.push({ ...own, kind: 'objective', unit, team: 'team2' });
      list.push({ ...own, kind: 'objective', unit: '', team: 'unknown' });
    }
    for (const unit of UNITS.npc) list.push({ ...health, kind: 'npc', unit, side: 'neutral', enemy: false, friend: false, team: 'unknown' });
  }
  for (const input of list) {
    if (input.kind !== 'player') input.geometry = { ...input.geometry, unit: { k: 1, j: 1, x: 20, y: 10, w: 100, h: 12, vw: 30, vh: 14 } };
  }
  return list;
}

const values = (row, value) => row.type === 'boolean' ? [!value] : row.type === 'color' ? ['#123456', '#FEDCBA']
  : row.type === 'enum' ? row.options.map(option => option.value).filter(option => option !== value)
    : [...row.bounds, Math.min(row.bounds[1], value + 7 * row.step)].filter(next => next !== value);

// Every row of `harness` against what the renderer plans for the settings that menu publishes.
function wrongRows(harness, inputs, only = /./) {
  const api = harness.$.HPColorsV3Renderer, settings = clone(latestPublishedConfig(harness).settings);
  const painted = (config, input) => {
    // A unit bar behind a closed gate stays stock.
    if (input.kind !== 'player' && !(input.side === 'neutral' ? config.shared.neutralEnabled : config.side[input.side].objectiveEnabled)) return 'stock';
    // The bar level stands in for the max HP the OLD boxes count.
    const old = { total: input.level > 20 ? 2600 : 1000, clipped: true, spans: { shield: null, armor: null, healing: null, delta: null } };
    const plan = api.plan(config.shared.barStyle === 'old' ? { ...input, old } : input, config), styles = { ...plan.styles }, parents = { ...plan.parents };
    // A hidden label is placed all the same; nothing of that is painted.
    for (const name of LABELS) {
      if (!styles[name] || styles[name].visibility !== 'collapse') continue;
      styles[name] = 'collapse'; delete styles[name + 'Anchor']; delete parents[name];
    }
    return JSON.stringify([styles, plan.classes, parents, plan.texts, plan.old, plan.window && plan.window.move]);
  };
  const plain = inputs.map(input => painted(settings, input));
  const wrong = [];
  for (const row of harness.$.HPColorsV3Settings.controls.filter(control => only.test(control.key))) {
    const panel = harness.contextPanel.FindChildTraverse(row.rowId);
    assert.ok(panel, row.rowId);
    const usable = !panel.BHasClass('HPC3RowDisabled') && !panel.BHasClass('HPC3TypeHidden');
    if (usable && ELSEWHERE.test(row.key)) continue;
    if (!usable && ROOM_ONLY[row.key] && ROOM_ONLY[row.key](settings, row.side)) continue;
    // Camps flash the enemy's delta color; the row of either side stays usable for them.
    if (usable && row.key === 'barDeltaColor' && settings.shared.neutralEnabled) continue;
    const holder = config => row.side === 'shared' ? config.shared : config.side[row.side];
    const differs = (next, before) => inputs.some((input, at) =>
      // A bar of unknown team falls back to the row's own color: enough to justify a usable row, not to condemn a greyed one.
      (row.side === 'shared' || input.side === row.side) && (usable || input.kind === 'npc' || input.team !== 'unknown') &&
      painted(next, input) !== before[at]);
    const acts = values(row, holder(settings)[row.key]).some(value => {
      const next = clone(settings);
      holder(next)[row.key] = value;
      if (differs(next, plain)) return true;
      if (!usable || !(row.key in UNLOCKS)) return false;
      const unlocked = clone(settings), [child, childValue] = UNLOCKS[row.key];
      holder(unlocked)[child] = holder(next)[child] = childValue;
      return differs(next, inputs.map(input => painted(unlocked, input)));
    });
    if (acts !== usable) wrong.push(`${row.key} (${row.side}) is ${usable ? 'usable and changes no bar' : 'greyed and changes a bar'}`);
  }
  return wrong;
}

// A random state of every switch, mode and color (no two colors alike by default); numbers keep their defaults.
function randomSwitches(rng, harness) {
  const next = clone(harness.$.HPColorsV3Settings.defaults);
  for (const row of harness.$.HPColorsV3Settings.controls) {
    if (row.type === 'number') continue;
    const holder = row.side === 'shared' ? next.shared : next.side[row.side];
    holder[row.key] = row.type === 'boolean' ? rng.chance(0.7) : rowValue(rng, row);
  }
  next.shared.enabled = true;
  // Pulsing starts under the low band, so a pulse color does not cover every low-health color.
  for (const side of ['enemy', 'ally']) next.side[side].pulseThreshold = 10;
  return next;
}

// Random switches and modes clicked and saved, then the menu booted again: nothing is edited after the load.
function savedBoot(rng) {
  const f = launch(profile(), { boot: () => loadLayout('hud_escape_menu.xml', windowEdition) });
  f.run(2000);
  const click = id => { const panel = f.harness.contextPanel.FindChildTraverse(id); if (panel.enabled !== false) panel.events.onactivate(); };
  for (const row of f.harness.$.HPColorsV3Settings.controls) {
    if (row.key === 'enabled' || !rng.chance(0.4)) continue;
    if (row.type === 'boolean') click(row.toggleId);
    else if (row.type === 'enum') click(rng.pick(Array.from(row.options)).id);
  }
  f.run(5000);
  const edited = JSON.stringify(f.settings());
  f.reload(); f.run(3000);
  assert.equal(JSON.stringify(f.settings()), edited, 'the save loaded');
  return f.harness;
}

test('the rows listed and usable are the rows with an effect, from boot and in any state', () => {
  const m = windowBoot(windowEdition);
  m.open();
  const inputs = samples(m.preview().facts);
  const bare = loadLayout('hud_escape_menu.xml', { ...windowEdition, skipScripts: ['hp_colors_v3_storage'] });
  bare.includeScripts(); bare.onload();
  assert.deepEqual(wrongRows(bare.harness, inputs), [], 'after a boot with no settings store');
  assert.deepEqual(wrongRows(savedBoot(random(1)), inputs), [], 'after a boot that loads a save');
  for (const seed of seeds(3)) {
    m.api().applySettings(randomSwitches(random(seed), m.h), {});
    assert.deepEqual(wrongRows(m.h, inputs), [], 'seed ' + seed);
  }
});

// States whose rows once disagreed with the bar; the random states above rarely hit them all.
const vertical = s => { s.side.enemy.hpType = s.side.ally.hpType = 'vertical'; };
const FOUND = {
  'low-health size and place while the number does not pulse': () => {},
  'low-health size and place with bar colors off': s => {
    Object.assign(s.side.enemy, { barColorEnabled: false, objectiveEnabled: false, pulseReadoutModifiers: true });
  },
  'HP number rows on a vertical bar with the number hidden': s => { vertical(s); s.side.enemy.hpTextVisible = false; },
  'names rise with OLD boxes while no horizontal bar shows a name': s => {
    s.shared.barStyle = 'old'; s.side.enemy.nameVisible = false; s.side.ally.hpType = 'vertical';
  },
  'pulse hiding while the bar is hidden': s => { s.side.enemy.barVisible = false; },
};
const FOUND_ROWS = /pulseReadout|verticalPulse|pulseThreshold|pulseHideBar|verticalHpText|nameRise/;
test('no row is greyed with an effect or usable without one in the states that once broke it', () => {
  const m = windowBoot(windowEdition);
  m.open();
  const inputs = samples(m.preview().facts), found = {};
  for (const [name, change] of Object.entries(FOUND)) {
    const next = clone(m.h.$.HPColorsV3Settings.defaults);
    change(next);
    m.api().applySettings(next, {});
    found[name] = wrongRows(m.h, inputs, FOUND_ROWS);
  }
  assert.deepEqual(found, Object.fromEntries(Object.keys(FOUND).map(name => [name, []])));
});

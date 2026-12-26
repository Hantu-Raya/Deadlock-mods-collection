'use strict';
// Colors and line opacity per camp size and building type (record v25): every type reads only its own settings, on its own
// side, and follows all camps / all objectives while "Own colors" is off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, network, mountMenu, editMenu } = require('./renderer-fixture');
const { booted } = require('./preview-fixture');

const CAMPS = { smallCamp: 'neutral_weak', mediumCamp: 'neutral_normal', largeCamp: 'neutral_strong' };
const BUILDINGS = { guardian: ['boss_tier1', 'building'], walker: ['boss_tier2', 'building'], patron: ['boss_tier3'], baseGuardian: ['boss_barracks'],
  shrine: ['building', 'CLASS_DESTROYABLE_BUILDING'] };
const same = (got, want, note) => assert.equal(String(got || '').toUpperCase(), want, note);

// One bar of these classes under these settings ('enemy.x' / 'ally.x' for a side), at a health percentage.
function unit(classes, settings, health = 100) {
  const net = network();
  mountMenu(net, {});
  for (const [key, value] of Object.entries(settings)) {
    const [side, name] = key.includes('.') ? key.split('.') : [undefined, key];
    editMenu(net.menu, name, value, side);
  }
  net.advance(500);
  const fx = fixture({ network: net, classes });
  fx.setHealth(health);
  fx.advance(3000);
  return fx;
}
const camp = (type, settings, health) => unit(['team_neutral', CAMPS[type], 'creature', 'enemy'], { neutralEnabled: true, ...settings }, health);
const building = (type, side, settings, health) => unit([...BUILDINGS[type], side === 'enemy' ? 'enemy' : 'friend'],
  { [side + '.objectiveEnabled']: true, [side + '.barColorMode']: 'fixed', ...settings }, health);

test('camps: each size takes its own color and line opacity, the others keep the shared one', () => {
  for (const type of Object.keys(CAMPS)) {
    const settings = { neutralColor: '#111111', [type + 'Own']: true, [type + 'High']: '#ABCDEF', [type + 'LineOpacity']: 20 };
    for (const other of Object.keys(CAMPS)) {
      const fx = camp(other, settings);
      same(fx.fill.style.washColor, other === type ? '#ABCDEF' : '#111111', `${type} set, ${other} shown`);
      same(fx.lines.style.opacity, other === type ? '0.2' : '', `${type} set, ${other} lines`);
    }
  }
});
test('camps: One color ignores health, Fixed colors changes at the thresholds, Health gradient mixes', () => {
  const colors = { smallCampOwn: true, smallCampHigh: '#00FF00', smallCampMid: '#0000FF', smallCampLow: '#FF0000', neutralColor: '#00AA00', neutralColorMid: '#0000AA', neutralColorLow: '#AA0000' };
  for (const [type, high, mid, low] of [['smallCamp', '#00FF00', '#0000FF', '#FF0000'], ['largeCamp', '#00AA00', '#0000AA', '#AA0000']]) {
    for (const health of [100, 50, 10]) same(camp(type, colors, health).fill.style.washColor, high, `${type} one color at ${health}`);
    // The mode first: the menu greys the middle and low colors while there is one color.
    const fixed = { neutralColorMode: 'fixed', ...colors };
    [[100, high], [50, mid], [10, low]].forEach(([health, color]) => same(camp(type, fixed, health).fill.style.washColor, color, `${type} fixed at ${health}`));
    const mixed = camp(type, { neutralColorMode: 'gradient', ...colors }, 80).fill.style.washColor.toUpperCase();
    assert.ok(![high, mid, low].includes(mixed), `${type} gradient at 80: ${mixed}`);
  }
});
test('objectives: each building takes its own colors on its own side only', () => {
  for (const type of Object.keys(BUILDINGS)) for (const side of ['enemy', 'ally']) {
    const other = side === 'enemy' ? 'ally' : 'enemy';
    const settings = { [other + '.objectiveEnabled']: true, [other + '.barColorMode']: 'fixed', [side + '.barColorHigh']: '#111111', [other + '.barColorHigh']: '#222222',
      [side + '.' + type + 'Own']: true, [side + '.' + type + 'High']: '#ABCDEF', [side + '.' + type + 'Low']: '#FEDCBA', [side + '.' + type + 'LineOpacity']: 0 };
    for (const shown of Object.keys(BUILDINGS)) same(building(shown, side, settings).fill.style.washColor, shown === type ? '#ABCDEF' : '#111111', `${side} ${type} set, ${shown} shown`);
    const fx = building(type, side, settings, 10);
    same(fx.fill.style.washColor, '#FEDCBA', `${side} ${type} low`);
    same(fx.lines.style.opacity, '0', `${side} ${type} lines`);
    same(building(type, other, settings).fill.style.washColor, '#222222', `${side} ${type} set, the other side`);
  }
});
test('a type\'s settings never touch heroes, and do nothing while the camp or objective switch is off', () => {
  const settings = { smallCampOwn: true, smallCampHigh: '#ABCDEF', smallCampLineOpacity: 0, 'enemy.guardianOwn': true, 'enemy.guardianHigh': '#ABCDEF', 'enemy.guardianLineOpacity': 0 };
  for (const classes of [['player', 'enemy'], ['team_neutral', 'neutral_weak', 'creature', 'enemy'], ['boss_tier1', 'enemy']]) {
    const fx = unit(classes, settings);
    assert.notEqual(String(fx.fill.style.washColor || '').toUpperCase(), '#ABCDEF', classes.join(' '));
    assert.notEqual(fx.lines.style.opacity, '0', classes.join(' '));
  }
});
test('a bar the game reuses for another type takes that type\'s colors', () => {
  const fx = camp('smallCamp', { neutralColor: '#111111', smallCampOwn: true, smallCampHigh: '#ABCDEF', smallCampLineOpacity: 20, largeCampOwn: true, largeCampHigh: '#123456' });
  same(fx.fill.style.washColor, '#ABCDEF');
  fx.h.root.classes = ['team_neutral', 'neutral_strong', 'creature', 'enemy'];
  fx.advance(2500);
  same(fx.fill.style.washColor, '#123456', 'large camp');
  assert.ok(!['0.2'].includes(fx.lines.style.opacity), 'the small camp\'s line opacity is gone');
});
test('the menu preview shows the unit type whose settings were edited last, with its colors', () => {
  const m = booted();
  m.open();
  const preview = m.h.$.HPColorsV3Preview, title = () => m.find('HPColorsPreviewTitle').text;
  let settings = JSON.parse(JSON.stringify(m.settings()));
  const set = change => { settings = JSON.parse(JSON.stringify(settings)); change(settings); preview.setSettings(settings); };
  preview.setSettings(settings); preview.setPage('Units'); preview.setSide('enemy');
  set(s => { s.shared.neutralEnabled = true; s.shared.largeCampOwn = true; s.shared.largeCampHigh = '#ABCDEF'; });
  assert.equal(title(), 'LARGE CAMP');
  same(m.fill().washColor, '#ABCDEF');
  set(s => { const e = s.side.enemy; e.objectiveEnabled = true; e.barColorMode = 'fixed'; e.patronOwn = true; e.patronHigh = e.patronMid = '#123456'; });
  assert.equal(title(), 'PATRON \u00b7 ENEMY');
  same(m.fill().washColor, '#123456');
  preview.setPage('Bar');
  assert.match(title(), /^HERO/);
});

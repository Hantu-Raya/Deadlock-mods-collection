'use strict';
// The settings message between the menu, the health bars and the top bar: the contract's pack() and the world script's
// accept() are its only two ends. Whatever settings the menu holds arrive exactly, only changes travel, and a damaged
// message or one of another build is refused, never misread.
const assert = require('node:assert/strict');
const test = require('node:test');
const { fromWire } = require('./boot-layout');
const { seeded, publisher, randomSettings } = require('./renderer-property');

const pub = publisher(), contract = pub.menu.harness.$.HPColorsV3Settings, world = pub.stock.h.$.HPColorsV3WorldSettings;
const plain = value => JSON.parse(JSON.stringify(value));
const defaults = plain(contract.defaults);
const travel = settings => JSON.parse(JSON.stringify({ magic: 'HP_COLORS_V3_CONFIG', epoch: 'e', revision: 1, ...contract.pack(settings) }));

test('PROP settings message: any settings arrive exactly, and only what differs from the defaults travels', () => {
  assert.deepEqual(plain(contract.pack(defaults).changed), [], 'default settings send nothing');
  seeded(60, rng => {
    const settings = randomSettings(rng, pub, []), message = travel(settings);
    assert.deepEqual(plain(world.accept(message)), settings);
    assert.deepEqual(fromWire(message, contract).settings, settings, 'a second, independent reader agrees');
    const differing = contract.controls.filter(row => (row.side === 'shared' ? settings.shared : settings.side[row.side])[row.key] !== row.default).length;
    assert.equal(message.changed.length, 2 * differing);
  });
  // Every row on its own: the row numbers of both ends agree.
  for (const [index, control] of contract.controls.entries()) seeded(1, rng => {
    let settings = defaults;
    for (let i = 0; i < 20 && JSON.stringify(settings) === JSON.stringify(defaults); i++) settings = pub.change(rng, defaults, control, control.side);
    const message = travel(settings);
    if (message.changed.length) assert.equal(message.changed[0], index, control.key);
    assert.deepEqual(plain(world.accept(message)), settings, control.side + '.' + control.key);
  });
});

test('PROP settings message: a section is the same object again exactly while nothing in it changes', () => {
  assert.equal(contract.validate(defaults), true, 'the defaults, which no message carries, are valid');
  seeded(20, rng => {
    let settings = randomSettings(rng, pub, []), before = world.accept(travel(settings));
    for (let step = 0; step < 12; step++) {
      const next = rng.chance(0.2) ? settings : pub.change(rng, settings, rng.pick(contract.controls), rng.pick(['enemy', 'ally'])), after = world.accept(travel(next));
      for (const [name, old, now, was, is] of [['shared', before.shared, after.shared, settings.shared, next.shared],
        ...['enemy', 'ally'].map(side => [side, before.side[side], after.side[side], settings.side[side], next.side[side]])]) {
        assert.equal(old === now, JSON.stringify(was) === JSON.stringify(is), `step ${step}: ${name}`);
        assert.deepEqual(plain(old), was, `step ${step}: ${name} of the earlier message is untouched`);
      }
      settings = next; before = after;
    }
  });
});

test('PROP settings message: a damaged message or another build\'s is refused', () => {
  const rows = contract.controls.length, color = contract.controls.findIndex(row => row.key === 'barColorLow' && row.side === 'enemy');
  const good = { layout: contract.wireLayout, changed: [color, '#123456'] };
  assert.equal(world.accept(good).side.enemy.barColorLow, '#123456');
  for (const [name, bad] of Object.entries({
    'another layout': { layout: '00000000' }, 'no layout': { layout: undefined }, 'no list': { changed: undefined }, 'list is an object': { changed: { 0: color, 1: '#123456', length: 2 } },
    'odd length': { changed: [color] }, 'row past the end': { changed: [rows, '#123456'] }, 'negative row': { changed: [-1, '#123456'] }, 'fractional row': { changed: [color + 0.5, '#123456'] },
    'row as text': { changed: [String(color), '#123456'] }, 'wrong type': { changed: [color, 7] }, 'bad color': { changed: [color, 'red'] }, 'null value': { changed: [color, null] },
    'whole settings (the old shape)': { layout: undefined, changed: undefined, settings: defaults },
  })) assert.equal(world.accept({ ...good, ...bad }), null, name);
  assert.deepEqual(plain(world.accept({ ...good, changed: [] })), defaults, 'a refused message leaves nothing behind');
});

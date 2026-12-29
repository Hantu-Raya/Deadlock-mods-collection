'use strict';
// PROP: when the newest save cannot be read and the one before it is loaded in its place, the status line says so,
// also when the player already changed something while it loaded. A readable newest save gets no such word.
// Past bug: the older save came back without a word.
const test = require('node:test');
const assert = require('node:assert/strict');
const { profile, launch, CURRENT, PREVIOUS } = require('./storage-fixture');
const { seeds, random, clone } = require('./seeded');

const TOLD = /last save was unreadable.*restored the one before/i;
const color = r => '#' + (0x100000 + r.int(0xEFFFFF)).toString(16).toUpperCase();

// A stored text no version of the mod can read.
function damaged(r, codec, record) {
  const framed = body => { const payload = Buffer.from(body).toString('base64url'); return `HPV2S1.${codec.checksum(payload)}.${payload}`; };
  const at = 1 + r.int(record.length - 1);
  return r.pick([
    () => record.slice(0, at),
    () => record.slice(0, at) + (record[at] === '!' ? '?' : '!') + record.slice(at + 1),
    () => framed('{"v":1,"k":"bundle","d":[' + r.int(1000)),
    () => framed(JSON.stringify({ v: 27, k: 'bundle', d: [r.int(80), 'nothing'], p: [] })),
    () => 'x'.repeat(at % 50),
  ])();
}

test('PROP storage: falling back to the save before is told, and only then', () => {
  let told = 0, silent = 0;
  const first = launch(profile());
  first.run(3000);
  const { codec } = first, start = clone(first.settings());
  for (const seed of seeds(18)) {
    const r = random(seed), made = hue => {
      const settings = clone(start);
      settings.side.enemy.barColorMid = hue;
      return codec.encodeRecord({ settings, presets: [] });
    };
    const hues = [color(r), color(r)], records = hues.map(made);
    const state = () => r.pick(['good', 'damaged', 'damaged', 'absent']);
    const newest = state(), before = state(), disk = {};
    for (const [key, what, record] of [[CURRENT, newest, records[0]], [PREVIOUS, before, records[1]]])
      if (what !== 'absent') disk[key] = what === 'good' ? record : damaged(r, codec, record);
    const early = r.chance(0.4), m = launch(profile(disk), { navLatencySec: r.pick([0.1, 0.8]) });
    if (early) m.edit(color(r));
    m.run(3500);
    const note = `seed ${seed}: newest ${newest}, the one before ${before}${early ? ', edited while loading' : ''}; status "${m.status()}"`;
    const fellBack = newest !== 'good' && before === 'good';
    if (fellBack) {
      assert.equal(m.settings().side.enemy.barColorMid, hues[1], note + ' the save before is loaded');
      assert.match(m.status(), TOLD, note);
      told++;
    } else {
      if (newest === 'good') assert.equal(m.settings().side.enemy.barColorMid, hues[0], note + ' the newest save is loaded');
      assert.doesNotMatch(m.status(), TOLD, note);
      silent++;
    }
  }
  assert.ok(told > 3 && silent > 3 || process.env.PROP_SEED, `both outcomes were tried: ${told}, ${silent}`);
});

'use strict';
// PROP: a share code refused as too long names the limit it is held to: whatever the player has set, every code the mod
// makes is at most that long, codes right up to it are made and can be pasted back.
// Past bug: a settings code was refused with "exceeds 4,096 characters" while codes of 8,192 were made.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createPanoramaHarness, createVmContext, runInVm, sourceRoot } = require('./boot-layout');
const { seeds, random, clone } = require('./seeded');

const harness = createPanoramaHarness(), context = createVmContext(harness);
for (const file of ['settings', 'codec']) runInVm(fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8'), context);
const sharing = harness.$.HPColorsV3Sharing, contract = harness.$.HPColorsV3Settings;
const defaults = clone(contract.defaults), controls = clone(contract.controls), slots = clone(contract.slots);
const cells = slots.map(slot => [slot.slot, controls.find(row => row.side === slot.side && row.key === slot.setting)]).filter(cell => cell[1]);

function value(r, row) {
  if (row.type === 'boolean') return r.chance(0.5);
  if (row.type === 'color') return '#' + (0x100000 + r.int(0xEFFFFF)).toString(16).toUpperCase();
  if (row.type === 'enum') return r.pick(row.options).value;
  return r.pick(row.bounds);
}
// Ability conditions on `count` different rows, in a random order: adding one more only adds to the code.
function conditions(r, count = cells.length) {
  const left = cells.slice(), out = [];
  while (out.length < count && left.length) {
    const [cell, row] = left.splice(r.int(left.length), 1)[0];
    out.push([cell, { slot: 1 + r.int(4), minTier: 1 + r.int(3), value: value(r, row) }]);
  }
  return out;
}
// Most rows moved off their default, so a code with many conditions passes the limit. Thresholds hang on each other.
function changed(r) {
  const settings = clone(defaults);
  for (const [, row] of cells) if (!/Threshold$/.test(row.key)) (row.side === 'shared' ? settings.shared : settings.side[row.side])[row.key] = value(r, row);
  return settings;
}
// The most of something that still gives a code, and the refusal for one more.
function edge(make, most, what) {
  let low = 0, high = most;
  assert.equal(make(0).ok, true, what + ' the smallest code');
  assert.equal(make(most).ok, false, what + ' the largest one is too long');
  while (high - low > 1) { const middle = (low + high) >> 1; if (make(middle).ok) low = middle; else high = middle; }
  return { longest: make(low).code, refused: make(high) };
}
// `step` is more than what one more piece adds, so the longest code made lies less than that under the real limit.
function honest({ longest, refused }, step, paste, what) {
  const named = /exceeds ([\d,]+) characters/.exec(refused.message);
  assert.ok(named, `${what} the refusal names a limit: ${refused.message}`);
  const limit = Number(named[1].replace(/,/g, ''));
  assert.ok(longest.length <= limit, `${what} a code of ${longest.length} characters was made, the message says at most ${limit}`);
  assert.ok(longest.length > limit - step, `${what} refused beyond ${longest.length} characters, the message says ${limit}`);
  assert.equal(paste(longest).ok, true, what + ' the longest code pastes back');
}

test('PROP codes: a settings or bundle code that is too long names the limit codes are held to', () => {
  for (const seed of seeds(6)) {
    const r = random(seed), all = conditions(r), own = changed(r);
    honest(edge(count => sharing.exportSettingsCode(clone(own), Object.fromEntries(all.slice(0, count))), all.length, `seed ${seed} settings:`),
      64, code => sharing.importSettingsCode(code), `seed ${seed} settings:`);
    const size = 20 + r.int(40), presets = Array.from({ length: 128 }, (_, i) =>
      ({ id: 'p' + i, name: 'Preset ' + i, settings: clone(defaults), rules: Object.fromEntries(conditions(r, size)) }));
    honest(edge(count => sharing.exportBundleCode({ settings: clone(defaults), rules: {}, presets: presets.slice(0, count) }), 128, `seed ${seed} bundle:`),
      size * 40 + 200, code => sharing.importBundleCode(code), `seed ${seed} bundle:`);
  }
});

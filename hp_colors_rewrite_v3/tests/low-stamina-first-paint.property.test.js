'use strict';
// PROP: when low stamina coloring begins (custom color turned on, threshold raised from 0), the first paint already
// shows the low color on a low bar, whether the game shows the charges or not.
// Past bug: turning on the custom stamina color showed a low bar in its normal color first.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, engineStamina } = require('./renderer-fixture');
const { seeds, random } = require('./seeded');

const NORMAL = '#123456', LOW = '#ABCDEF';

test('PROP stamina: the first paint of a low bar already has the low color', () => {
  let low = 0, full = 0;
  for (const seed of seeds(3)) {
    const r = random(seed), fx = fixture({ prepare: engineStamina }), { stamina, staminaPips: pips } = fx.parts;
    for (const { pip, icon } of pips) for (const name of ['PipEmpty', 'StaminaRecentlyUsed', 'StaminaRecentlyDepleted']) { pip.RemoveClass(name); icon.RemoveClass(name); }
    fx.edit('staminaColorEnabled', true); fx.edit('staminaLowThreshold', 1); fx.edit('staminaColor', NORMAL); fx.edit('staminaLowColor', LOW); fx.advance(1800);
    for (let round = 0; round < 40; round++) {
      // Coloring of low stamina off in one of its two ways, then the charges change, then it begins again.
      const threshold = 1 + r.int(3), shape = r.pick(['arrow', 'circle', 'box']);
      const off = r.chance(0.6) ? 'color' : 'threshold';
      // The threshold row takes input only while the color is on.
      fx.edit('staminaColorEnabled', true); fx.edit('staminaLowThreshold', off === 'threshold' ? 0 : threshold); fx.edit('staminaShape', shape);
      if (off === 'color') fx.edit('staminaColorEnabled', false);
      const empty = pips.map(() => r.chance(0.6));
      pips.forEach(({ pip }, i) => pip.SetHasClass('PipEmpty', empty[i]));
      stamina.SetHasClass('StaminaRecentlyUsed', r.chance(0.3));
      fx.advance(r.pick([0, 100, 400, 1500]));
      if (off === 'color') fx.edit('staminaColorEnabled', true); else fx.edit('staminaLowThreshold', threshold);
      const filled = empty.filter(spent => !spent).length, expected = filled <= threshold ? LOW : NORMAL;
      const what = `seed ${seed} round ${round}: ${filled} of 4 charges, threshold ${threshold}, ${shape}, turned on by the ${off}:`;
      // Arrows carry the color per charge, circles and boxes on their row.
      if (shape === 'arrow') pips.forEach(({ icon }, i) => { if (!empty[i]) assert.equal(icon.style.washColor, expected, `${what} charge ${i}`); });
      else assert.equal(stamina.style.washColor, expected, what + ' row');
      if (filled <= threshold) low++; else full++;
    }
  }
  assert.ok(low > 30 && full > 5 || process.env.PROP_SEED, `low and full bars were tried: ${low}, ${full}`);
});

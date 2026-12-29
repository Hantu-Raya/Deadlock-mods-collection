'use strict';
// PROP: after any settings code is pasted and imported, the preview goes on painting: its sample charges show the
// imported stamina colors of the side it shows, and the next edit shows too.
// Past bug: the preview failed after importing an enemy stamina color.
const test = require('node:test');
const assert = require('node:assert/strict');
const { booted } = require('./preview-fixture');
const { seeds, random, clone } = require('./seeded');

const color = r => '#' + (0x100000 + r.int(0xEFFFFF)).toString(16).toUpperCase();
// Some rows off their default; the stamina rows of both sides more often than the rest.
function pasted(r, contract) {
  const settings = clone(contract.defaults), share = r.pick([0.05, 0.3, 0.9]);
  for (const row of contract.controls) {
    if (/^(high|low)Threshold$/.test(row.key) || !(r.chance(share) || /^stamina(Color|Low|Shape)/.test(row.key) && r.chance(0.7))) continue;
    (row.side === 'shared' ? settings.shared : settings.side[row.side])[row.key] = row.type === 'boolean' ? r.chance(0.6)
      : row.type === 'color' ? color(r) : row.type === 'enum' ? r.pick(Array.from(row.options)).value : r.pick(Array.from(row.bounds).concat(row.default));
  }
  settings.shared.enabled = true;
  return settings;
}
// The sample's charges, two full and one spent, as the settings color them.
function showsStamina(m, settings, what) {
  const { side, team } = m.preview(), own = settings.side[side];
  if (!own.staminaColorEnabled) return false;
  const row = m.find('HPColorsPreviewStamina'), pips = Array.from(row.Children()), full = pips.filter(pip => !pip.BHasClass('PipEmpty'));
  const low = own.staminaLowThreshold > 0 && full.length <= own.staminaLowThreshold;
  const expected = low ? own.staminaLowColor : own.staminaColorMode === 'team' ? settings.shared[team === 'team1' ? 'teamAmberColor' : 'teamSapphireColor'] : own.staminaColor;
  if (own.staminaShape === 'arrow') full.forEach((pip, i) => assert.equal(pip.Children()[0].style.washColor, expected, `${what} charge ${i}`));
  else assert.equal(row.style.washColor, expected, what + ' charge row');
  return true;
}

test('PROP preview: any imported settings code leaves the preview painting them', () => {
  const checked = { enemy: 0, ally: 0 };
  for (const seed of seeds(4)) {
    const r = random(seed), m = booted({});
    m.open(); m.h.scheduler.runFor(3000, 20000);
    const contract = m.h.$.HPColorsV3Settings, sharing = m.h.$.HPColorsV3Sharing;
    const sides = Array.from(contract.menu.groups).find(group => group.sides && group.sides.length).sides;
    for (let round = 0; round < 30; round++) {
      if (r.chance(0.3)) m.fire(r.pick(Array.from(sides)).id, 'onactivate');
      const settings = pasted(r, contract), code = sharing.exportSettingsCode(settings);
      assert.equal(code.ok, true, code.message);
      m.find('HPColorsSettingsCodeEntry').text = code.code;
      m.fire('HPColorsSettingsImportButton', 'onactivate');
      m.h.scheduler.runFor(r.pick([100, 1000]), 20000);
      const { side } = m.preview(), what = `seed ${seed} round ${round}, ${side} preview:`;
      assert.equal(m.find('HPColorsCodeStatus').text, 'Settings code imported.', what);
      assert.equal(m.preview().painted, true, what + ' the preview stopped painting');
      if (showsStamina(m, settings, what)) checked[side]++;
      // The next edit still reaches it.
      const toggle = contract.controls.find(row => row.key === 'staminaColorEnabled' && row.side === side), own = settings.side[side];
      if (!own.staminaColorEnabled) { m.fire(toggle.toggleId, 'onactivate'); own.staminaColorEnabled = true; }
      const field = contract.controls.find(row => row.key === 'staminaColor' && row.side === side);
      own.staminaColor = color(r); m.submit(field.hexId, own.staminaColor);
      m.h.scheduler.runFor(100, 20000);
      showsStamina(m, settings, what + ' after an edit');
    }
  }
  assert.ok(checked.enemy > 10 && checked.ally > 3 || process.env.PROP_SEED, 'both sides showed imported colors: ' + JSON.stringify(checked));
});

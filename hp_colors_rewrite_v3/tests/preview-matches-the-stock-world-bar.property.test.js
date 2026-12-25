'use strict';
// Rule preview-equals-world, with expected values that do not come from the runtime: the stock world unit-status tree
// styled by the stock sheets alone (no mod script), and the live-measured facts in docs/ENGINE.md ("Unit status row and
// sizes"): a 32 px status row at the canvas top with 30 px icons on its floor, no .healthbar_border panel, and the
// 13 px primary-bar inset that puts the bar 6.5 px right of the name. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout } = require('./boot-layout');
const { seeds, propRng, booted } = require('./property-fixture');
const { computed } = require('./style-cascade');
const { modelPreviewLayout } = require('./preview-layout');

const MACROS = { offwhite: '#ffefd7', offblack: '#10130d' };
const colour = value => value === undefined ? value : String(value).toLowerCase().replace(/offwhite|offblack/g, name => MACROS[name]);
const CARRIER = {
  enemy: ['CLASS_PLAYER', 'player', 'enemy', 'team2', 'ShowHealthValue'],
  ally: ['CLASS_PLAYER', 'player', 'friend', 'team1', 'ShowAllyHealthValue'],
  neutral: ['neutral_normal', 'team_neutral', 'ShowHealthValue'],
};

// Canvas-relative horizontal centre in layout px.
function centre(m, id) {
  const canvas = m.find('HPColorsPreviewCanvas');
  let x = m.find(id).actuallayoutwidth / 2;
  for (let node = m.find(id); node !== canvas; node = node.GetParent()) x += node.actualxoffset;
  return x / canvas.actualuiscale_x;
}
function allPanels(panel) { return [panel, ...panel.children.flatMap(allPanels)]; }

test('PROP preview vs stock: number tint, damage gate, name casing, bar inset, status row and no border frame', () => {
  const world = loadLayout('unit_status_overlay_v2.xml'), carrier = world.harness.root;
  const stockHp = world.harness.contextPanel.FindChildTraverse('UnitHealthbarValue'), stockName = world.harness.contextPanel.FindChildTraverse('name');
  const seen = { native: 0, damage: 0, centred: 0 };
  for (const seed of seeds(12)) { const LOG = [];
    try {
      const r = propRng(seed), m = booted();
      modelPreviewLayout(m, 1); m.open();
      let side = 'enemy', unit = false, enabled = true, custom = { enemy: true, ally: false };
      const where = () => `seed ${seed}: ${LOG.join(' ; ')}`;
      const check = () => {
        const state = m.preview(), kind = unit ? 'neutral' : side;
        const damage = state.status.startsWith('Damage');
        carrier.classes = [...CARRIER[kind], ...(damage ? ['active_damage', ...(kind === 'enemy' ? ['active_damage_by_local_player'] : [])] : [])];
        const hp = m.find('HPColorsPreviewHpText'), name = m.find('HPColorsPreviewName');
        // Stock facts of the whole pane.
        assert.equal(allPanels(m.find('HPColorsPreview')).filter(panel => panel.BHasClass('healthbar_border')).length, 0, where() + ': the world bar has no border frame');
        assert.equal(computed(name, 'textTransform'), computed(stockName, 'textTransform'), where() + ': name casing');
        if (!unit) assert.equal(name.text, 'Infernus', where() + ': the hero name keeps its own casing');
        // The number: tinted by relation; released to stock it also follows the stock gate and timing.
        const native = !enabled || kind === 'ally' && !custom.ally;
        if (!enabled || !custom[side] || unit) assert.equal(colour(computed(hp, 'washColor')), colour(computed(stockHp, 'washColor')), where() + ': HP number tint');
        if (native && !unit) {
          seen.native++; if (damage) seen.damage++;
          for (const key of ['visibility', 'opacity']) assert.equal(computed(hp, key), computed(stockHp, key), where() + ': native HP ' + key);
          if (damage) assert.equal(computed(hp, 'transitionDelay'), computed(stockHp, 'transitionDelay'), where() + ': native HP linger');
          assert.equal(colour(computed(name, 'color')), colour(computed(stockName, 'color')), where() + ': stock name colour') ;
        }
        if (unit) return;
        // The live game box: 32 px at the canvas top, stock 30 px icons standing on its floor, with an ordinary debuff.
        const row = m.find('HPColorsPreviewPickups'), debuff = m.find('HPColorsPreviewEffect');
        assert.ok(row.GetParent() === m.find('HPColorsPreviewCanvas'), where());
        assert.deepEqual([computed(row, 'height'), computed(row, 'visibility'), computed(row, 'marginTop') || '0px', computed(row, 'verticalAlign') || 'top'],
          ['32px', 'visible', '0px', 'top'], where() + ': status row box');
        assert.deepEqual([computed(debuff, 'width'), computed(debuff, 'height'), computed(debuff, 'verticalAlign'), computed(debuff, 'visibility') || 'visible'],
          ['30px', '30px', 'bottom', 'visible'], where() + ': debuff sample');
        assert.match(computed(m.find('HPColorsPreviewEffectGlyph'), 'backgroundImage'), /icon_toxic/, where());
        assert.equal(m.find('HPColorsPreviewEffectStacks').text, '3', where());
        for (const icon of row.Children().filter(child => child.BHasClass('HPC3PreviewPickup'))) assert.equal(computed(icon, 'verticalAlign'), 'bottom', where() + ': ' + icon.id);
        if (m.preview().shown <= 25) return; // The stock critical state moves the bar.
        seen.centred++;
        assert.ok(Math.abs(centre(m, 'HPColorsPreviewBar') - centre(m, 'HPColorsPreviewName') - 6.5) < 0.51,
          where() + ': bar centre ' + centre(m, 'HPColorsPreviewBar') + ', name ' + centre(m, 'HPColorsPreviewName'));
      };
      for (let step = 0; step < 14; step++) {
        const op = r(9);
        if (op === 0 && !unit) { side = side === 'enemy' ? 'ally' : 'enemy'; LOG.push('side ' + side); m.fire('HPColorsPreviewSideOption' + (side === 'enemy' ? 'Enemy' : 'Ally')); }
        else if (op === 1) { unit = !unit; LOG.push(unit ? 'units' : 'bar'); m.fire(unit ? 'HPColorsNavUnitsButton' : 'HPColorsNavBarButton'); }
        else if (op === 2) { enabled = !enabled; LOG.push('enabled ' + enabled); m.fire('HPColorsEnabledToggle'); }
        else if (op === 3) { const which = r(2) ? 'enemy' : 'ally'; custom[which] = !custom[which]; LOG.push(which + ' custom HP ' + custom[which]); m.fire('HPColorsHpTextVisible' + (which === 'enemy' ? 'Enemy' : 'Ally') + 'Toggle'); side = m.preview().side; }
        else if (op === 4) { const value = r(101); LOG.push('hp ' + value); m.find('HPColorsPreviewHealthSlider').value = value; m.fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); }
        else if (op === 5) { LOG.push('pickup size'); m.find('HPColorsPickupSizeEntry').text = String(20 + r(20)); m.fire('HPColorsPickupSizeEntry', 'ontextentrysubmit'); }
        else { if (!m.preview().playing) { LOG.push('play'); m.fire('HPColorsPreviewPlay'); } m.h.scheduler.runFor(450 * r(3)); LOG.push('step'); }
        check();
      }
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); } }
  if (!process.env.PROP_SEED) assert.ok(seen.native > 20 && seen.damage > 5 && seen.centred > 40, JSON.stringify(seen));
});

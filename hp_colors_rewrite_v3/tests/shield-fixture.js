'use strict';
const assert = require('node:assert/strict');
const { MockPanel, installTopBarIdentityTree } = require('./boot-layout');

// Ticket 41: the recent heal/damage counters sit in #HealthRegenAndTotal at 6711+ offsets (165px/160px) made
// for its 250px width; inside the old 115px box they start past its right edge, so they go back to 6710's.
// Heal keeps that spot with a shield or barrier up too: right of the damage it was cut at the health area's
// edge live on 6819, also with `overflow: noclip` on its container.
const OLD_COUNTERS = {
  RecentHealContainer: { marginLeft: '35px', marginTop: '30px' },
  RecentDamageContainer: { marginLeft: '35px', marginTop: '160px' },
};
// Stock 6796 HUD: hud_health_container.xml hosting hud_health.xml (CitadelHudHealth #hud_health_bars).
function hudTree(f, options = {}) {
  // A native ProgressBarWithMiddle builds its Left/Middle/Right children (classes ProgressBarLeft...);
  // the mock does not, so CreatePanel adds them here and records the creation properties.
  if (!f.harness.$.__bars) {
    const create = f.harness.$.CreatePanel; f.harness.$.__bars = [];
    f.harness.$.CreatePanel = (type, parent, id, props) => {
      const panel = create(type, parent, id, props);
      if (type === 'ProgressBarWithMiddle') {
        panel.__props = props || {}; panel.lowervalue = 0; panel.uppervalue = 0; panel.max = 1; f.harness.$.__bars.push(panel);
        for (const part of ['Left', 'Middle', 'Right']) new MockPanel('Panel', panel, id + '_' + part).AddClass('ProgressBar' + part);
      }
      return panel;
    };
  }
  // options.hero: a top bar naming the local hero (identity watch), with the health HUD under its Hud.
  const hud = options.hero ? installTopBarIdentityTree(f.harness, { heroName: options.hero }).hud : new MockPanel('Panel', f.harness.root, 'Hud');
  const middle = new MockPanel('Panel', hud, 'HudMiddle');
  const container = new MockPanel('Panel', middle, 'health_and_abilities_container'); container.AddClass('team1');
  const content = new MockPanel('Panel', container, 'HealthBarContent');
  const bars = new MockPanel('Panel', content, 'hud_health_bars');
  const line = new MockPanel('Panel', bars, ''); line.AddClass('health_bar_line');
  const border = new MockPanel('Panel', line, ''); border.AddClass('health_bar_border');
  const progress = id => { const bar = new MockPanel('ProgressBarWithMiddle', border, id); bar.lowervalue = 1; bar.uppervalue = 1; bar.max = 1;
    new MockPanel('Panel', bar, id + '_Left'); new MockPanel('Panel', bar, id + '_Middle'); new MockPanel('Panel', bar, id + '_Right'); return bar; };
  const health = progress('health_bar'), damage = progress('pending_incoming_damage'), heal = progress('pending_incoming_heal');
  const merged = progress('shield_bar_2'), barrier = progress('ratking_armor_bar');
  const lines = new MockPanel('Panel', border, 'healthLines');
  const shield = new MockPanel('ProgressBarWithMiddle', bars, 'shield_bar'); shield.max = 1;
  const shieldLeft = new MockPanel('Panel', shield, 'shield_bar_Left');
  const regen = new MockPanel('Panel', content, 'HealthRegenAndTotal');
  // options.noCounters: a HUD without the recent heal/damage counters (they are optional to the lane).
  const healCounters = options.noCounters ? null : new MockPanel('Panel', regen, 'RecentHealContainer');
  const damageCounters = options.noCounters ? null : new MockPanel('Panel', regen, 'RecentDamageContainer');
  if (healCounters) { healCounters.AddClass('recentHealCounters'); damageCounters.AddClass('recentDamageCounters'); }
  const numbers = new MockPanel('Panel', regen, ''); numbers.AddClass('shieldNumbersContainer');
  const bullet = new MockPanel('Panel', numbers, 'BulletShieldNumbers');
  const bulletCurrent = new MockPanel('Label', bullet, ''); bulletCurrent.AddClass('progress_bar_current');
  const bulletMax = new MockPanel('Label', bullet, ''); bulletMax.AddClass('progress_bar_max');
  // The spirit (tech) shield numbers stay in the 6711+ layout but nothing feeds them.
  const tech = new MockPanel('Panel', numbers, 'TechShieldNumbers'); tech.AddClass('shield_bar_numbers');
  const techCurrent = new MockPanel('Label', tech, ''); techCurrent.AddClass('progress_bar_current');
  new MockPanel('Label', tech, '').AddClass('progress_bar_max');
  const box = new MockPanel('Panel', regen, ''); box.AddClass('healthContainer');
  new MockPanel('Panel', box, '').AddClass('healthBacker');
  const current = new MockPanel('Label', box, ''); current.AddClass('currentHealthLabel');
  const total = new MockPanel('Label', box, ''); total.AddClass('totalHealthLabel');
  if (options.qollock) new MockPanel('Label', box, 'currentHealthOverHearts');
  if (options.theme) hud.AddClass(options.theme);
  const h = { hud, container, bars, health, damage, heal, merged, barrier, lines, shield, shieldLeft, regen, healCounters, damageCounters, numbers, bullet, bulletCurrent, bulletMax, tech, techCurrent, box, current, total };
  // What CitadelHudHealth / CitadelHudHealthContainer write each update (IDA: sub_181E5CBC0, UpdateBar
  // 0x181C0DE30, sub_181C095D0). UpdateBar writes the bars together: health lower = h/D, shield_bar_2
  // h/D..(h+S)/D, old shield_bar S/Smax. Labels come from other updaters, so `stale` keeps the old texts.
  // HasBulletShield and BulletShieldBroken follow the shield max (sub_181C6C280): an empty shield keeps HasBulletShield.
  h.engine = ({ H, M, S = 0, B = 0, cap = S, lost = 0, text, maxText, bulletText, stale = false }) => {
    const D = Math.max(M, H + S + B + lost);
    health.lowervalue = H / D; damage.lowervalue = H / D; heal.lowervalue = H / D; merged.lowervalue = H / D; merged.uppervalue = (H + S) / D;
    shield.lowervalue = cap > 0 ? S / cap : 0;
    barrier.lowervalue = (H + S) / D; barrier.uppervalue = (H + S + B) / D; // UpdateBar 0x181C0E290..: (h+S)/D..(h+S+B)/D
    if (!stale) { current.text = text || String(H + S + B); total.text = maxText || '/ ' + M; bulletCurrent.text = bulletText === undefined ? String(S) : bulletText; bulletMax.text = '/ ' + cap; }
    bars.SetHasClass('shieldActive', cap > 0); bars.SetHasClass('ratKingArmorActive', B > 0); container.SetHasClass('HasBulletShield', cap > 0); container.SetHasClass('BulletShieldBroken', cap > 0 && S === 0);
    container.SetHasClass('localPlayerMidHealth', H / M <= 0.6 && H / M > 0.3); container.SetHasClass('localPlayerLowHealth', H / M <= 0.3);
  };
  h.engine({ H: 1020, M: 1020 });
  return h;
}
const contract = f => f.harness.$.HPColorsV3Settings;
const find = (f, id) => { const panel = f.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
const row = f => contract(f).controls.find(r => r.key === 'hudShieldStyle');
const setStyle = (f, value) => find(f, row(f).options.find(o => o.value === value).id).events.onactivate();
const master = f => find(f, contract(f).controls.find(r => r.key === 'enabled').toggleId).events.onactivate();
const legacyJobs = f => f.harness.scheduler.jobs.filter(job => job.fn && job.fn.name === 'legacyShieldTick');
const OWN_LABEL = 'HPColorsLegacyHealthLabel';
const own = h => h.box.FindChildTraverse(OWN_LABEL);
const ownZero = h => h.bullet.FindChildTraverse('HPColorsLegacyShieldZero');
const ownBarrier = h => h.shield.GetParent().Children().find(child => child.id === 'tech_shield_bar') || null;
const ownBarrierNumber = h => h.tech.FindChildTraverse('HPColorsLegacyBarrierNumber');
const ownLines = h => h.lines.GetParent().Children().find(child => child !== h.lines && child.id === 'healthLines') || null;
// UpdateTickBar (0x181C74D60, lambda 0x181C773F0, 0x181BD50E0): a line every 250 (line_small_amt) up to
// D, line_large on multiples of 1000, none above 50 lines, at position y = 100 * (1 - v / D) %.
function expectTicks(panel, M) {
  const lines = panel.Children(), count = Math.floor(M / 250);
  assert.equal(lines.length, count, 'one line every 250 of max HP');
  lines.forEach((line, i) => {
    const v = 250 * (i + 1);
    assert.ok(line.BHasClass(v % 1000 === 0 ? 'line_large' : 'line_small'), 'line ' + v);
    assert.equal(line.style.position, '0px ' + (100 * (1 - v / M)).toFixed(3) + '% 0px', 'line ' + v);
  });
}
const fill = h => h.health.lowervalue / h.health.max;
const shown = panel => !!panel && panel.style.visibility !== 'collapse' && String(panel.style.opacity) !== '0';
function allWrites(h) { return ['container', 'bars', 'health', 'damage', 'heal', 'merged', 'barrier', 'lines', 'shield', 'shieldLeft', 'regen', 'healCounters', 'damageCounters', 'numbers', 'box', 'current', 'total']
  .reduce((sum, key) => sum + (h[key] ? h[key].__styleWrites.length : 0), 0); }
const counterStyles = h => Object.keys(OLD_COUNTERS).map(id => [id, id === 'RecentHealContainer' ? h.healCounters : h.damageCounters]);
function expectOldCounters(h) {
  for (const [id, panel] of counterStyles(h))
    for (const [property, value] of Object.entries(OLD_COUNTERS[id])) assert.equal(panel.style[property], value, id + ' ' + property);
}

module.exports = { OWN_LABEL, OLD_COUNTERS, hudTree, contract, find, row, setStyle, master, legacyJobs, own, ownZero, ownBarrier, ownBarrierNumber, ownLines, expectTicks, fill, shown, allWrites, counterStyles, expectOldCounters };

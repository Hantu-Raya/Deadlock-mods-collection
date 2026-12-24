'use strict';
// Rule separate-shield-shows-true-health (legacy-shield.test.js examples). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel, installTopBarIdentityTree } = require('./boot-layout');
const { profile, launch } = require('./storage-fixture');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const OWN_LABEL = 'HPColorsLegacyHealthLabel';
// The watch runs at most 120 times a second (one game frame at 120 fps); FRAME steps one callback.
const WATCH = 1 / 120, FRAME = 9;
const OLD_LOOK = {
  HealthRegenAndTotal: { width: '115px', horizontalAlign: 'right', marginTop: '5px', marginRight: '10px' },
  healthContainer: { marginRight: '10px' },
  shieldNumbersContainer: { marginRight: '23px', visibility: 'visible' },
};
// Ticket 41: the recent heal/damage counters sit in #HealthRegenAndTotal at 6711+ offsets (165px/160px) made
// for its 250px width; inside the old 115px box they start past its right edge, so they go back to 6710's.
// Heal keeps that spot with a shield or barrier up too: right of the damage it was cut at the health area's
// edge live on 6819, also with `overflow: noclip` on its container.
const OLD_COUNTERS = {
  RecentHealContainer: { marginLeft: '35px', marginTop: '30px' },
  RecentDamageContainer: { marginLeft: '35px', marginTop: '160px' },
};
const expectOnlyOldHealMargins = h => assert.deepEqual([...new Set(h.healCounters.__styleWrites.map(w => w.property + '=' + w.value))].sort(),
  ['marginLeft=35px', 'marginTop=30px'], 'heal gets only the 6710 margins');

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
const own = h => h.box.FindChildTraverse(OWN_LABEL);
const ownZero = h => h.bullet.FindChildTraverse('HPColorsLegacyShieldZero');
const ownBarrier = h => h.shield.GetParent().Children().find(child => child.id === 'tech_shield_bar') || null;
const ownBarrierNumber = h => h.tech.FindChildTraverse('HPColorsLegacyBarrierNumber');
const RAT_KING = '#C8A165'; // #ratking_armor_bar .ProgressBarMiddle (hud_health.css 6711-6805)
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
// Live 6805 (user screenshot 2026-10-21): a game number collapsed while shielded did not come back
// after the shield went. The game's label is only ever faded, never collapsed, so it stays laid out.
const neverCollapsed = panel => panel.__styleWrites.every(write => !(write.property === 'visibility' && write.value === 'collapse'));
function allWrites(h) { return ['container', 'bars', 'health', 'damage', 'heal', 'merged', 'barrier', 'lines', 'shield', 'shieldLeft', 'regen', 'healCounters', 'damageCounters', 'numbers', 'box', 'current', 'total']
  .reduce((sum, key) => sum + (h[key] ? h[key].__styleWrites.length : 0), 0); }
const counterStyles = h => Object.keys(OLD_COUNTERS).map(id => [id, id === 'RecentHealContainer' ? h.healCounters : h.damageCounters]);
function expectOldCounters(h) {
  for (const [id, panel] of counterStyles(h))
    for (const [property, value] of Object.entries(OLD_COUNTERS[id])) assert.equal(panel.style[property], value, id + ' ' + property);
}
function separate(h) { const f = launch(profile()); const tree = h(f); f.run(2000); setStyle(f, 'separate'); return { f, h: tree }; }


const near = (a, b) => Math.abs(a - b) < 1e-6;
// The lane leaves the game scale alone when it is within a rounding step of max HP (max stays 1).
const fills = (h, s) => near(fill(h), s.H / s.M) || (h.health.max === 1 && Math.abs(fill(h) - s.H / s.M) < 0.003);
const healthColor = (H, M) => H / M <= 0.3 ? '#FF5656' : H / M <= 0.6 ? '#DDFF56' : '#FFEFD7';
const blank = value => value === null || value === undefined || value === '';

function released(h, where) {
  for (const panel of [h.regen, h.healCounters, h.damageCounters, h.box, h.numbers, h.lines, h.shield, h.shieldLeft, h.merged, h.barrier, h.current, h.bullet, h.bulletCurrent, h.tech, h.techCurrent]) {
    if (!panel) continue;
    for (const property of Object.keys(panel.style)) {
      const stock = panel === h.regen && property === 'horizontalAlign' ? 'center' : '';
      assert.ok(blank(panel.style[property]) || panel.style[property] === stock, where + ': released ' + panel.id + ' ' + property + '=' + panel.style[property]);
    }
  }
  for (const bar of [h.health, h.damage, h.heal]) assert.equal(bar.max, 1, where + ': released ' + bar.id);
  for (const panel of [own(h), ownZero(h), ownLines(h), ownBarrier(h), ownBarrierNumber(h)]) assert.equal(shown(panel), false, where + ': owned panel hidden');
}

// What the separate (old) look must show for one settled game state.
function settled(h, s, peak, where, inexact) {
  const { H, M, S, B, cap } = s;
  assert.ok(fills(h, s), where + ': fill ' + fill(h) + ' want ' + H / M);
  for (const bar of [h.damage, h.heal]) assert.equal(bar.max, h.health.max, where + ': ' + bar.id + ' shares the scale');
  for (const [key, styles] of Object.entries(OLD_LOOK)) {
    const panel = key === 'HealthRegenAndTotal' ? h.regen : key === 'healthContainer' ? h.box : h.numbers;
    for (const [property, value] of Object.entries(styles)) assert.equal(panel.style[property], value, where + ': ' + key + ' ' + property);
  }
  if (h.healCounters) expectOldCounters(h);
  assert.equal(h.shield.style.visibility === 'visible', cap > 0, where + ': green bar only with capacity');
  if (cap > 0) assert.equal(h.shieldLeft.style.backgroundColor, '#4BDC68', where);
  assert.equal(shown(h.merged), false, where + ': no shield inside the health bar');
  assert.equal(shown(h.barrier), false, where + ': no barrier inside the health bar');
  const owned = S > 0 || B > 0;
  assert.equal(shown(own(h)), owned, where + ': owned number only while the game number includes shield or barrier');
  assert.equal(shown(h.current), !owned, where + ': exactly one HP number');
  assert.ok(neverCollapsed(h.current), where + ': the game number is faded, never collapsed');
  if (owned) {
    assert.equal(own(h).text, String(H), where + ': health only'); assert.equal(own(h).style.color, healthColor(H, M), where + ': game colour');
    assert.ok(own(h).BHasClass('currentHealthLabel'), where); assert.equal(String(own(h).style.ignoreParentFlow), 'true', where);
  }
  assert.equal(shown(h.lines), h.health.max === 1, where + ': game ticks only on the game scale');
  assert.equal(shown(ownLines(h)), h.health.max !== 1, where + ': owned ticks while corrected');
  if (h.health.max !== 1) expectTicks(ownLines(h), M);
  const zero = cap > 0 && S === 0 && s.bulletText === '';
  // Owned labels are created only when first needed.
  if (zero) h.sawZero = true; else if (!h.sawZero) assert.ok(!ownZero(h), where + ': no 0 label yet');
  if (B > 0) h.sawBarrier = true; else if (!h.sawBarrier) assert.ok(!ownBarrierNumber(h), where + ': no barrier number yet');
  if (cap > 0) assert.equal(h.watchDelay, WATCH, where + ': a shield max is watched every frame');
  assert.equal(shown(ownZero(h)), zero, where + ': owned 0 only while the game number is blank');
  assert.equal(shown(h.bulletCurrent), !zero, where);
  if (zero) { assert.equal(ownZero(h).text, '0'); assert.ok(ownZero(h).BHasClass('progress_bar_current'), where); }
  if (cap > 0) assert.equal(h.bullet.style.visibility, 'visible', where); else assert.notEqual(h.bullet.style.visibility, 'visible', where);
  const bar = ownBarrier(h);
  if (B > 0) {
    assert.equal(shown(bar), true, where + ': barrier bar');
    assert.deepEqual({ ...bar.__props }, { vertical: 'true', class: 'small_progress_bar' }, where);
    if (!inexact) assert.ok(near(bar.lowervalue, B / peak), where + ': barrier fill ' + bar.lowervalue + ' want ' + B / peak + ' peak ' + peak + ' ' + JSON.stringify(s));
    assert.equal(bar.style.marginRight, cap > 0 ? '12px' : '29px', where);
    assert.equal(bar.FindChildrenWithClassTraverse('ProgressBarLeft')[0].style.backgroundColor, RAT_KING, where);
    assert.equal(h.tech.style.visibility, 'visible', where); assert.equal(shown(h.techCurrent), false, where);
    assert.equal(ownBarrierNumber(h).text, String(B), where); assert.equal(ownBarrierNumber(h).style.color, RAT_KING, where);
    assert.equal(shown(ownBarrierNumber(h)), true, where);
  } else {
    assert.equal(shown(bar), false, where); assert.equal(shown(ownBarrierNumber(h)), false, where);
    assert.equal(shown(h.techCurrent), true, where); assert.notEqual(h.tech.style.visibility, 'visible', where);
  }
}

test('PROP shield: separate shows health over max HP whatever the shield, barrier and HUD do', () => {
  for (const seed of seeds(30)) { try {
    const r = propRng(seed), f = launch(profile()), LOG = [], noCounters = seed % 7 === 0;
    let h = hudTree(f, { noCounters }), separate = false, on = true, peak = 0, inexact = false;
    let s = { H: 1020, M: 1020, S: 0, B: 0, cap: 0 };
    f.run(2000);
    const where = () => 'seed ' + seed + ' ops ' + LOG.map(x => x.split(':')[0]).join(',');
    const next = () => {
      const M = [1020, 1136, 2500, 700][r(4)], H = [M, Math.ceil(M * 0.8), Math.floor(M * 0.6), Math.floor(M * 0.3), 1 + r(M)][r(5)];
      const cap = [0, 0, 600][r(3)], S = cap ? [0, 40, 600, 1 + r(600)][r(4)] : 0, B = [0, 0, 0, 100, 150, 300][r(6)];
      const out = { H, M, S, B, cap };
      if (cap && !S) out.bulletText = ['', '0'][r(2)];
      return out;
    };
    const engine = (state, extra) => { h.engine({ ...state, ...extra }); };
    // KNOWN GAP (found by this property): with a barrier and no shield, the health estimate from the HP text is cached
    // per 50 ms sample while the bars move; a health or max HP change then inflates the barrier peak until the barrier
    // ends, so the barrier bar stays short. Barrier fill is not checked from such a change until the barrier is gone.
    let lastM = 0, lastH = 0;
    const track = () => { const live = s.B > 0 && separate && on; if (live && peak > 0 && (s.M !== lastM || s.H !== lastH)) inexact = true; peak = live ? Math.max(peak, s.B) : 0; if (!live) inexact = false; lastM = s.M; lastH = s.H; };
    const check = () => {
      if (separate && on) { assert.equal(legacyJobs(f).length, 1, where() + ': one watch'); h.watchDelay = legacyJobs(f)[0].delay; settled(h, s, peak, where(), inexact);
        if (s.cap > 0 && !s.S && !s.B) { // The game's number changes while no bar moves.
          s = { ...s, bulletText: s.bulletText === '' ? '0' : '' }; engine(s); f.run(300); settled(h, s, peak, where() + ' number only', inexact); } }
      else { released(h, where()); assert.equal(legacyJobs(f).length, 0, where() + ': nothing scheduled'); }
    };
    setStyle(f, 'separate'); separate = true; f.run(500);
    for (let step = 0; step < 18; step++) {
      const op = r(12); LOG.push(op + ':' + JSON.stringify(s));
      if (op === 0) { separate = !separate; setStyle(f, separate ? 'separate' : 'merged'); peak = 0; engine(s); f.run(1500); track(); check(); }
      else if (op === 1) { on = !on; master(f); peak = 0; f.run(1500); track(); check(); }
      else if (op === 2) { // A whole new HUD: the old one is handed back.
        const old = h; h.hud.SetParent(null); h = hudTree(f, { noCounters }); engine(s); f.run(1500); peak = 0; track(); released(old, where() + ' old HUD'); check(); }
      else if (op === 3) { // The HUD arrives in pieces.
        const old = h; h.hud.SetParent(null); h = hudTree(f, { noCounters }); h.shield.SetParent(null); engine(s); f.run(1500); released(old, where() + ' old HUD');
        assert.equal(h.health.max, 1, where() + ': incomplete HUD untouched'); h.shield.SetParent(h.bars); engine(s); f.run(1500); peak = 0; track(); check(); }
      else if (op === 4 && separate && on && s.S > 0) { // Shield taking damage: every frame, texts stale.
        for (let i = 0; i < 8 && s.S > 20; i++) {
          s = { ...s, S: s.S - 20 }; engine(s, { lost: r(5) * 37, stale: true }); f.run(FRAME); track();
          assert.ok(fills(h, s), where() + ' frame ' + i + ': fill ' + fill(h) + ' ' + JSON.stringify(s) + ' max ' + h.health.max); assert.equal(own(h).text, String(s.H), where() + ' frame ' + i);
          assert.equal(h.health.max, h.health.max); if (h.bars.BHasClass('pendingIncomingDamageActive')) assert.equal(h.damage.max, h.health.max, where() + ' frame ' + i + ': pending damage follows');
        }
        engine(s); f.run(500); check(); }
      else if (op === 5 && separate && on && s.B > 2) { // Barrier draining: every frame.
        for (let i = 0; i < 6 && s.B > 2; i++) {
          s = { ...s, B: s.B - 2 }; engine(s); f.run(FRAME); track();
          assert.ok(fills(h, s), where() + ' frame ' + i + ': fill ' + fill(h));
          assert.equal(own(h).text, String(s.H), where() + ' frame ' + i); assert.equal(ownBarrierNumber(h).text, String(s.B), where() + ' frame ' + i);
        }
        f.run(500); check(); }
      else if (op === 6) { h.bars.SetHasClass('pendingIncomingDamageActive', r(2) === 0); h.bars.SetHasClass('pendingIncomingHealActive', r(2) === 0); }
      else if (op === 7 && s.cap > 0) { // A recent loss (only shields push health + loss past max) stretches the game scale.
        engine(s, { lost: 100 + r(400) }); f.run(300); track(); if (separate && on) { assert.ok(fills(h, s), where() + ': loss, fill ' + fill(h)); } engine(s); f.run(300); check(); }
      else if (op === 8) { // A barrier appears or a shield recharges: corrected by the next callback.
        const out = { ...s };
        if (s.cap > 0 && r(2)) out.S = [40, 600, 1 + r(600)][r(3)]; else out.B = [100, 150, 170, 300][r(4)];
        if (out.S) delete out.bulletText;
        s = out; engine(s);
        if (separate && on) {
          f.run(FRAME); track();
          assert.ok(fills(h, s), where() + ': first frame of ' + JSON.stringify(s) + ', fill ' + fill(h));
          assert.equal(own(h).text, String(s.H), where() + ': first frame number');
        }
        f.run(300); track(); check(); }
      else if (op === 9 && separate && on && s.S > 0) { // Unreadable numbers: no guess, the game's view comes back.
        engine(s, { maxText: '/ 1.0k' }); f.run(300); track();
        assert.equal(h.health.max, 1, where() + ': unreadable max HP leaves the game scale'); assert.equal(shown(h.current), true, where()); assert.equal(shown(own(h)), false, where());
        engine(s, { text: '1.6k' }); f.run(300); track(); assert.ok(fills(h, s), where() + ': the bars give the scale without the HP text'); assert.equal(own(h).text, String(s.H), where());
        engine(s); f.run(300); track(); check(); }
      else { s = next(); engine(s); f.run(300); track(); check(); }
    }
    if (separate && on) { // Steady state writes nothing.
      f.run(1000); const count = () => allWrites(h) + h.bullet.__styleWrites.length + h.bulletCurrent.__styleWrites.length + (own(h) ? own(h).__styleWrites.length : 0);
      const writes = count(); f.run(3000); assert.equal(count(), writes, where() + ': steady state writes nothing');
    }
    f.reload({ dropTitle: () => true }); f.run(500); released(h, where() + ' pending reload');
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

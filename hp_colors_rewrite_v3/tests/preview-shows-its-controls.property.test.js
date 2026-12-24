'use strict';
// Rule preview-shows-its-controls: after any sequence of preview controls, menu edits and elapsed time, the sample shows
// exactly the state a small model of the controls predicts. The model is written from the preview's own contract
// (PLAY runs nine steps 0.45 s apart, damage holds the old value in the delta layer, healing holds the fill at the old
// value, one tick per 250 HP), never read back from the preview script. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { seeds, propRng, booted, randomValue, edit } = require('./property-fixture');
const { computed } = require('./style-cascade');

const STEPS = [90, 72, 45, 20, 8, 28, 52, 78, 100], STEP_MS = 450, INNER_WIDTH = 69;
const SIDE_TEAM = { enemy: 'team2', ally: 'team1' };
const MAX_HP = { hero: 1000, neutral: 600, objective: 4000 };
const TITLE = { hero: 'HERO', neutral: 'NEUTRAL CAMP', objective: 'OBJECTIVE' };
const PAGES = ['Bar', 'HPText', 'Name', 'Indicators', 'Units'];
// Rows whose values reach the preview: colours, text, stamina (every shape), style, shake and the master switch.
const EDITED = ['barStyle', 'barColorEnabled', 'barColorMode', 'barColorLow', 'barColorMid', 'barColorHigh', 'nameColorEnabled', 'nameColor',
  'nameVisible', 'hpTextVisible', 'hpTextFormat', 'hpTextSize', 'nameSize', 'staminaColorEnabled', 'staminaShape', 'staminaColor',
  'staminaColorMode', 'lowThreshold', 'highThreshold', 'damageShakeEnabled', 'enabled'];


function run(seed, LOG) {
  const r = propRng(seed), m = booted();
  m.open();
  const rows = m.h.$.HPColorsV3Settings.controls.filter(row => EDITED.includes(row.key));
  assert.equal(new Set(rows.map(row => row.key)).size, EDITED.length, 'every edited row exists');
  // The model: what the player chose. hp is read once; everything else follows from the actions.
  const s = { open: true, page: 'Bar', side: 'enemy', team: SIDE_TEAM.enemy, unit: 'neutral', hp: m.preview().hp, playing: false, index: 0, due: 0, shown: 0, from: 0, feedback: '' };
  s.shown = s.from = s.hp;
  const kind = () => s.page === 'Units' ? s.unit : 'hero';
  const stop = () => { s.playing = false; s.feedback = ''; s.shown = s.from = s.hp; };
  const step = () => { const value = STEPS[s.index++]; s.feedback = value < s.shown ? 'Damage' : 'Healing'; s.from = s.shown; s.shown = value; s.due += STEP_MS; };
  const advance = ms => {
    const until = m.h.now + ms;
    while (s.playing && s.due <= until) { if (s.index < STEPS.length) step(); else stop(); }
    m.h.scheduler.runFor(ms);
  };
  const setSide = side => { if (side !== s.side) { stop(); s.side = side; s.team = SIDE_TEAM[side]; } };
  const where = () => `seed ${seed}: ${LOG.join(' ; ')}`;
  const seen = { colored: 0, played: 0 };

  const check = () => {
    assert.equal(m.jobs('previewStep').length, s.playing ? 1 : 0, where() + ': play jobs');
    if (!s.open) { assert.equal(m.jobs('previewSettle').length, 0, where() + ': a closed preview keeps no work'); return; }
    const settings = m.settings(), maxHp = MAX_HP[kind()], style = id => m.find('HPColorsPreview' + id).style;
    assert.doesNotMatch(m.preview().status, /unavailable/i, where());
    assert.equal(m.preview().painted || m.preview().facts.reason !== 'painted', true, where());
    const held = s.feedback === 'Healing' ? s.from : s.shown;
    assert.equal(style('BarFill').clip, `rect(0%, ${held}%, 100%, 0%)`, where() + ': fill');
    for (const [id, on, left, right] of [['BarDelta', s.feedback === 'Damage', s.shown, s.from], ['BarHealing', s.feedback === 'Healing', s.from, s.shown]]) {
      const layer = m.find('HPColorsPreview' + id);
      assert.equal(layer.BHasClass('HasHealth'), on, where() + `: ${id} marked`);
      if (on) { assert.equal(layer.style.width, '100%', where()); assert.equal(layer.style.clip, `rect(0%, ${right}%, 100%, ${left}%)`, where() + `: ${id} span`); }
      else assert.ok(!layer.style.width || layer.style.width === '0%', where() + `: ${id} cleared, width ${layer.style.width}`);
    }
    assert.equal(style('BarVisualFill').preTransformScale2d, `${held / 100}, 1`, where() + ': visual fill');
    assert.equal(style('BarVisualFill').transform, `translateX(${Math.round(-(1 - held / 100) * INNER_WIDTH / 2 * 100) / 100}px)`, where());
    assert.equal(m.find('HPColorsPreviewHpText').text, String(Math.round(maxHp * s.shown / 100)), where() + ': HP number');
    assert.equal(m.find('HPColorsPreviewHealthValue').text, s.shown + '%', where() + ': health label');
    // The stock tick bar: one line per 250 HP of the sample's max HP, every fourth one large.
    const ticks = m.find('HPColorsPreviewBarLines').Children();
    const percent = value => Math.round(value * 1000) / 1000;
    assert.deepEqual(ticks.map(line => [percent(parseFloat(line.style.position)), line.BHasClass('line_large')]),
      Array.from({ length: Math.floor(maxHp / 250) }, (_, i) => [percent(25000 * (i + 1) / maxHp), (i + 1) % 4 === 0]), where() + ': ticks');
    assert.equal(m.find('HPColorsPreviewName').text, kind() === 'hero' ? 'Infernus' : '', where() + ': name');
    assert.equal(m.find('HPColorsPreviewTitle').text, TITLE[kind()] + (kind() === 'neutral' ? '' : ' \u00b7 ' + s.side.toUpperCase()), where() + ': title');
    for (const [id, on] of [['SideOptionEnemy', s.side === 'enemy'], ['SideOptionAlly', s.side === 'ally'], ['TeamOptionAmber', s.team === 'team1'],
      ['TeamOptionSapphire', s.team === 'team2'], ['KindOptionNeutral', s.unit === 'neutral'], ['KindOptionObjective', s.unit === 'objective']]) {
      const pill = m.find('HPColorsPreview' + id);
      assert.deepEqual([pill.BHasClass('Selected'), pill.BHasClass('fill')], [on, on], where() + `: ${id} pill`);
    }
    for (const [name, on] of [['SideEnemy', s.side === 'enemy'], ['SideAlly', s.side === 'ally'], ['UnitsPage', s.page === 'Units'],
      ['KindHero', kind() === 'hero'], ['KindNeutral', kind() === 'neutral'], ['KindObjective', kind() === 'objective'], ['Playing', s.playing]])
      assert.equal(m.find('HPColorsPreview').BHasClass('HPC3Preview' + name), on, where() + `: HPC3Preview${name}`);
    assert.equal(m.find('HPColorsPreviewPlayLabel').text, s.playing ? 'STOP' : 'PLAY DAMAGE / HEAL', where());
    assert.equal(m.find('HPColorsPreviewPlay').BHasClass('Playing'), s.playing, where());
    assert.ok(m.preview().status.startsWith((s.feedback || (s.playing ? 'Playing' : 'Ready')) + ' \u00b7 '), where() + ': status ' + m.preview().status);
    assert.equal(m.find('HPColorsPreviewStatus').text, m.preview().status, where() + ': status label');
    const slider = m.find('HPColorsPreviewHealthSlider');
    assert.deepEqual([slider.min, slider.max, slider.increment], [0, 100, 1], where() + ': native 0-100 input');
    // Kind pills belong to the Units page; neutral camps have no side or team to pick.
    const shown = id => computed(m.find(id).GetParent(), 'visibility') !== 'collapse';
    assert.equal(shown('HPColorsPreviewKindOptionNeutral'), s.page === 'Units', where() + ': kind pills');
    assert.equal(shown('HPColorsPreviewSideOptionEnemy'), kind() !== 'neutral', where() + ': side pills');
    assert.equal(shown('HPColorsPreviewTeamOptionAmber'), kind() !== 'neutral', where() + ': team pills');
    // Fixed tier colours are the player's own choice: low at or below the low threshold, mid up to the high one.
    const side = settings.side[s.side], low = settings.shared.lowThreshold, high = settings.shared.highThreshold;
    if (kind() === 'hero' && settings.shared.enabled && side.barColorEnabled && side.barColorMode === 'fixed' && !side.barColorTeamHigh &&
      settings.shared.barStyle !== 'old' && Math.abs(held - low) > 1 && Math.abs(held - high) > 1) {
      seen.colored++;
      assert.equal(style('BarFill').washColor, held <= low ? side.barColorLow : held <= high ? side.barColorMid : side.barColorHigh, where() + ': tier colour');
    }
    if (kind() === 'hero' && settings.shared.enabled && side.nameVisible && side.nameColorEnabled && side.nameColorMode === 'custom')
      assert.equal(style('Name').color, side.nameColor, where() + ': chosen name colour');
    if (!settings.shared.enabled) assert.ok(!style('BarFill').washColor && !style('Name').color, where() + ': master off shows the stock look');
  };

  check();
  for (let i = 0; i < 45; i++) {
    const op = r(16), before = m.pending();
    let waited = false;
    if (op === 0) { const value = r(12) ? r(101) : NaN; LOG.push('slider ' + value); m.find('HPColorsPreviewHealthSlider').value = value; m.fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); if (Number.isFinite(value) && value !== s.hp) { stop(); s.hp = s.shown = s.from = value; } }
    else if (op <= 2) { LOG.push('play'); if (!s.open) m.fire('HPColorsPreviewPlay'); else { const was = s.playing; stop(); m.fire('HPColorsPreviewPlay'); if (!was) { s.playing = true; s.index = 0; s.due = m.h.now; step(); seen.played++; } } }
    else if (op === 3) { const side = r(2) ? 'enemy' : 'ally'; LOG.push('side ' + side); m.fire('HPColorsPreviewSideOption' + (side === 'enemy' ? 'Enemy' : 'Ally')); setSide(side); }
    else if (op === 4) { const team = r(2) ? 'team1' : 'team2'; LOG.push('team ' + team); m.fire('HPColorsPreviewTeamOption' + (team === 'team1' ? 'Amber' : 'Sapphire')); if (team !== s.team) { stop(); s.team = team; } }
    else if (op === 5 && s.open) { s.page = PAGES[r(PAGES.length)]; LOG.push('page ' + s.page); m.fire('HPColorsNav' + s.page + 'Button'); stop(); }
    else if (op === 6 && s.open && s.page === 'Units') { const unit = r(2) ? 'neutral' : 'objective'; LOG.push('kind ' + unit); m.fire('HPColorsPreviewKindOption' + (unit === 'neutral' ? 'Neutral' : 'Objective')); if (unit !== s.unit) { stop(); s.unit = unit; } }
    else if (op === 7) { if (r(3)) continue; s.open = !s.open; LOG.push(s.open ? 'open' : 'close'); if (s.open) m.open(); else { m.cancel(); stop(); } }
    else if (op >= 8 && op <= 10 && s.open) {
      const row = rows[r(rows.length)], value = randomValue(r, row);
      LOG.push(row.side + '.' + row.key + '=' + value);
      const read = () => row.side === 'shared' ? null : m.settings().side[row.side][row.key], before = read();
      edit(m, row, value);
      if (read() !== before) setSide(row.side); // a changed side row shows that side
    } else { const ms = [1, 90, 450, 451, 900, 1300, 4100][r(7)] + r(3); LOG.push('wait ' + ms); advance(ms); waited = true; }
    check();
    // A callback the engine had already queued when it was cancelled must do nothing.
    if (!waited) for (const job of before) if (!m.pending().includes(job)) { LOG.push('stale ' + job.fn.name); job.fn(); check(); }
  }
  return seen;
}

test('PROP preview controls: fill, feedback layers, numbers, ticks, pills and colours follow the model', () => {
  const total = { colored: 0, played: 0 };
  for (const seed of seeds(24)) { const LOG = [];
    try { const seen = run(seed, LOG); total.colored += seen.colored; total.played += seen.played; }
    catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); } }
  if (!process.env.PROP_SEED) assert.ok(total.colored > 20 && total.played > 20, JSON.stringify(total));
});

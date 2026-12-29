'use strict';
// Rule world-state-is-a-function-of-settings-and-native-facts: what one settled bar must show, stated from the settings
// and the native facts (not from the renderer's plan). renderer-history.property.test.js adds the history half.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { computed } = require('./style-cascade');
const { fixture, position } = require('./renderer-fixture');
const { layOut } = require('./renderer-layout-model');
const { enableCanvasWindow } = require('../tools/stage-scripts');
const { replay, seeded, publisher, randomSettings, randomFacts, applyFacts, addClasses, engine, OBJECTIVES, BOSSES, NPCS, NEUTRALS } = require('./renderer-property');
const { frame } = require('../settings/window.json'), PAD = [-frame.left, -frame.top]; // a window frame's padding

const { net: world, menu, config, controls, publish, stock, change } = publisher();
const OFTEN = ['barColorEnabled', 'barColorTeamHigh', 'barStyle', 'barVisible', 'pulseEnabled', 'pulseThreshold', 'pulseColorEnabled', 'pulseColorMode',
  'pulseHideBar', 'pulseReadout', 'hpTextVisible', 'hpTextColorMode', 'nameVisible', 'nameColorEnabled', 'linesVisible', 'killMarkerEnabled',
  'barOutlineEnabled', 'barOffsetX', 'barOffsetY', 'hpPositionX', 'hpPositionY', 'neutralEnabled', 'objectiveEnabled', 'staminaColorEnabled', 'staminaShape', 'staminaLowThreshold',
  'pickupTimersEnabled', 'pickupOffsetX', 'pickupOffsetY', 'levelsVisible', 'ultMode', 'accessoryAnchorEnabled', 'damageShakeEnabled', 'damageShakeStrength',
  'lineColorEnabled', 'lineOpacity', 'killMarkerWidth', 'killMarkerThreshold', 'barOutlineThickness', 'barOutlineOpacity', 'hpTextOutline', 'hpTextFont', 'hpTextTilt',
  'nameOutline', 'nameSize', 'criticalIndicatorVisible', 'criticalOffsetX', 'assassinateOffsetY', 'unkillableOffsetX', 'rejuvTilt', 'rejuvSize', 'rejuvOffsetX', 'pickupBackgroundDarkness', 'ultSize', 'ultimateTimerEnabled',
  'neutralColorMode', ...['smallCamp', 'mediumCamp', 'largeCamp', 'guardian', 'walker', 'baseGuardian', 'shrine'].flatMap(type => [type + 'Own', type + 'LineOpacity']),
  'neutralHpPositionEnabled', 'neutralHpOffsetX', 'neutralHpTextMode', 'objectiveHpPositionEnabled', 'objectiveHpTilt', 'objectiveHpTextMode'];

// ---- The model ----
function carrier(classes, settings) {
  const any = names => names.some(name => classes.includes(name));
  const player = any(['player', 'CLASS_PLAYER']), neutral = any(['team_neutral', ...NEUTRALS]);
  const enemy = classes.includes('enemy'), friend = classes.includes('friend');
  const kind = any(OBJECTIVES) ? 'objective' : (!player || any(BOSSES)) && any(NPCS) ? 'npc' : player ? 'player' : 'unknown';
  const side = neutral ? 'neutral' : friend ? 'ally' : enemy ? 'enemy' : 'unknown';
  let eligible = kind !== 'unknown' && !(player && classes.includes('LocalPlayer')) && !(player && any(NPCS) && (any(BOSSES))) &&
    !(classes.includes('team1') && classes.includes('team2'));
  eligible = eligible && (neutral ? kind === 'npc' && settings.shared.neutralEnabled
    : enemy !== friend && (kind === 'player' || kind === 'objective' && settings.side[side].objectiveEnabled));
  const team = classes.includes('team1') === classes.includes('team2') ? null : classes.includes('team1') ? 'teamAmberColor' : 'teamSapphireColor';
  return { kind, side, player: kind === 'player', neutral: side === 'neutral', enemy, friend, team: team && settings.shared[team],
    eligible: settings.shared.enabled && eligible };
}
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) + (parseInt(b.slice(i, i + 2), 16) - parseInt(a.slice(i, i + 2), 16)) * t)
  .toString(16).padStart(2, '0')).join('');
// The camp size or building type of a bar and, with its Own colors on, its settings. The first matching class decides;
// neutral_vault and the patron (boss_tier3) have no floating bar and no type.
const UNIT_TYPES = { neutral: { smallCamp: ['neutral_weak'], mediumCamp: ['neutral_normal'], largeCamp: ['neutral_strong'] },
  objective: { guardian: ['boss_tier1'], walker: ['boss_tier2'], baseGuardian: ['boss_barracks', 'barracks'], shrine: ['building', 'CLASS_DESTROYABLE_BUILDING'] } };
function ownUnit(c, classes, from) {
  const types = c.player ? {} : UNIT_TYPES[c.neutral ? 'neutral' : 'objective'];
  const type = Object.keys(types).find(name => types[name].some(cls => classes.includes(cls)));
  return type && from[type + 'Own'] ? { High: from[type + 'High'], Mid: from[type + 'Mid'], Low: from[type + 'Low'], lines: from[type + 'LineOpacity'] } : null;
}
function band(percent, shared, side, prefix, high) {
  const low = side[prefix + 'Low'], mid = side[prefix + 'Mid'], top = high || side[prefix + 'High'], { lowThreshold: l, highThreshold: h } = shared;
  if (percent <= l) return low;
  if (side[prefix + 'Mode'] === 'fixed') return percent <= h ? mid : top;
  return percent <= h ? mix(low, mid, (percent - l) / Math.max(1, h - l)) : mix(mid, top, (percent - h) / Math.max(1, 100 - h));
}
const clamp = (v, low, high) => Math.max(low, Math.min(Math.max(low, high), v));
const px = v => Math.round(v * 1e6) / 1e6 + 'px';
const blank = v => v === undefined || v === null ? '' : String(v);

function expectModel(fx, facts, settings, note) {
  const is = (actual, expected, what) => assert.equal(blank(actual).toUpperCase(), blank(expected).toUpperCase(), `${what} (${note})`);
  const flag = (panel, name, expected) => assert.equal(panel.BHasClass(name), !!expected, `${name} on ${panel.id} (${note})`);
  const { shared } = settings, classes = [...facts.classes, ...(facts.criticalState ? ['ShowCriticalState'] : [])];
  const c = carrier(classes, settings), [w, h] = facts.canvas;
  addClasses(stock.h.root, facts.classes); stock.root.SetHasClass('ShowCriticalState', facts.criticalState);
  if (!c.eligible) {
    flag(fx.root, 'HPColorsV3Core', false);
    assert.ok(!fx.root.HPColorsV3StockLedger.some(owner => owner.owned), `nothing owned (${note})`);
    for (const key of ['fill', 'delta', 'healing']) is(fx[key].style.washColor, '', key + ' stock');
    assert.ok(fx.status.GetParent() === fx.stage && fx.value.GetParent() === fx.info && fx.name.GetParent() === fx.stage, `stock tree (${note})`);
    return 'stock';
  }
  const s = settings.side[c.neutral ? 'enemy' : c.side], player = c.player, colors = !player || s.barColorEnabled;
  const fill = facts.health / 100, right = span => span && !span[2] && span[1] > span[0] ? span[1] / 100 : 0;
  const excluded = clamp(Math.max(right(facts.shield), right(facts.armor)) - fill, 0, 1);
  const health = fill / Math.max(fill, 1 - excluded), percent = Math.floor(health * 100);
  const low = !c.neutral && s.pulseEnabled && percent <= s.pulseThreshold, barPulse = low && colors;
  const hidden = player && colors && (!s.barVisible || barPulse && s.pulseHideBar);
  const own = ownUnit(c, classes, c.neutral ? shared : s);
  const bandColor = own ? band(percent, shared, { ...own, Mode: s.barColorMode }, '') : band(percent, shared, s, 'barColor', s.barColorTeamHigh && c.team);
  const camp = { ...(own || { High: shared.neutralColor, Mid: shared.neutralColorMid, Low: shared.neutralColorLow }), Mode: shared.neutralColorMode };
  const campColor = camp.Mode === 'single' ? camp.High : band(percent, shared, camp, '');
  const color = barPulse && s.pulseColorEnabled && s.pulseColorMode === 'fixed' ? s.pulseColor : bandColor;
  is(fx.fill.style.washColor, colors ? c.neutral ? campColor : color : '', 'fill');
  is(fx.delta.style.washColor, colors ? s.barDeltaColor : '', 'delta');
  const full = colors && !c.neutral;
  is(fx.healing.style.washColor, full ? s.barHealingColor : '', 'healing');
  is(fx.parts.deferred.style.washColor, full ? s.barDeferredColor : '', 'deferred');
  is(fx.shield.style.backgroundColor, full ? s.barShieldColor : '', 'shield');
  is(fx.armor.style.backgroundColor, full ? s.barArmorColor : '', 'armor');
  const old = player && shared.barStyle === 'old';
  flag(fx.root, 'HPColorsV3Core', true);
  flag(fx.root, 'HPColorsV3BarColored', player && colors);
  flag(fx.root, 'HPColorsV3BarHidden', hidden);
  flag(fx.root, 'HPColorsV3HPText', player && s.hpTextVisible);
  flag(fx.root, 'HPColorsV3HPHidden', player && !s.hpTextVisible && c.side === 'enemy');
  flag(fx.root, 'HPColorsV3NameHidden', player && !s.nameVisible);
  flag(fx.root, 'HPColorsV3LinesHidden', player && !s.linesVisible && !old);
  flag(fx.root, 'HPColorsV3BarOld', old);
  flag(fx.root, 'HPColorsV3BarMask', player && shared.barStyle === 'original');
  flag(fx.root, 'HPColorsV3Outline', player && s.barOutlineEnabled && !old);
  flag(fx.root, 'HPColorsV3KillMarker', player && s.barColorEnabled && s.barVisible && !hidden && s.killMarkerEnabled);
  if (hidden) assert.ok(Number(computed(fx.primary, 'opacity')) > 0, `a hidden bar keeps its native updates (${note})`);
  // Custom pulse outranks the native critical-state fill animation; without one the fill has no pulse class.
  flag(fx.fill, 'HPColorsV3Pulse', barPulse);
  if (barPulse) is(computed(fx.fill, 'animationName'), 'HPColorsV3Pulse' + ['Subtle', 'Medium', 'Intense'][s.pulseIntensity], 'pulse animation');
  flag(fx.value, 'HPColorsV3Pulse', player && low && s.hpTextVisible && s.pulseReadout);
  if (barPulse && s.pulseColorEnabled && s.pulseColorMode === 'gradient') flag(fx.root.FindChildTraverse('HPColorsV3PulseOverlay'), 'HPColorsV3ColorPulse', true);
  is(fx.duplicate.style.washColor, '#aabbcc', 'the separate shield bar is never styled');
  // Damage shake strength and off are hero-only; 3 is the game's own wiggle.
  const shake = !player ? [] : !shared.damageShakeEnabled ? ['HPColorsV3ShakeOff'] : shared.damageShakeStrength !== 3 ? ['HPColorsV3Shake' + shared.damageShakeStrength] : [];
  assert.deepEqual([...fx.root.classes].filter(name => name.startsWith('HPColorsV3Shake')), shake, `shake (${note})`);
  is(fx.name.style.visibility, '', 'name visibility stays native');
  const lineColor = player && s.linesVisible && !classes.includes('spectating') && !old;
  is(fx.lines.style.opacity, lineColor && s.lineOpacity !== 100 ? String(s.lineOpacity / 100) :
    own && own.lines !== 100 && !classes.includes('spectating') ? String(own.lines / 100) : '', 'line opacity');
  for (const line of fx.parts.engineLines) is(line.style.washColor, lineColor && s.lineColorEnabled && !c.neutral ? s.lineColor : '', 'line colour');
  is(fx.parts.otherLine.style.washColor, '#654321', 'only line panels are washed');
  if (barPulse) {
    is(fx.fill.style.animationDuration, (60 / s.pulseBpm).toFixed(3) + 's', 'pulse speed');
    if (s.pulseColorEnabled && s.pulseColorMode === 'gradient') {
      const overlay = fx.root.FindChildTraverse('HPColorsV3PulseOverlay');
      assert.equal(overlay.style.washColor, s.pulseColor, note);
      assert.equal(overlay.style.clip, `rect(0%, ${fill * 100}%, 100%, 0%)`, 'the gradient pulse covers the fill ' + note);
    }
  }
  is(computed(fx.name, 'visibility'), player && !s.nameVisible ? 'collapse' : computed(stock.name, 'visibility'), 'name shown');
  if (!player) { // unit bars keep the game's layout: colours only
    // A custom unit HP number spot moves only the number, into the readout row.
    const spot = shared[(c.neutral ? 'neutral' : 'objective') + 'HpPositionEnabled'];
    assert.ok(fx.status.GetParent() === fx.stage && fx.value.GetParent() === (spot ? fx.row : fx.info), `unit bar keeps the stock tree (${note})`);
    is((fx.primary.style.uiScaleX || '') + (fx.primary.style.uiScale || ''), '', 'unit scale');
    is(fx.value.style.washColor, '', 'unit HP number colour');
    // Camps and objectives have their own HP number: a custom spot and Always show.
    const unit = c.neutral ? 'neutral' : 'objective';
    // On a canvas wider than the game's 200 css the stock spot itself can reach past the stage: there the number is held inside.
    const held = shared[unit + 'HpPositionEnabled'] && fx.root.actuallayoutwidth / fx.root.actualuiscale_x > 200;
    if (held) assert.ok((fx.value.style.transform || '').endsWith(`rotateZ(${shared[unit + 'HpTilt']}deg)`), 'unit HP number tilt ' + note);
    else if (shared[unit + 'HpPositionEnabled'] && !String(fx.value.style.transform).startsWith(`translate3d(${px(shared[unit + 'HpOffsetX'])}, ${px(shared[unit + 'HpOffsetY'])},`)) {
      // A number that its own spot or the moved bar would take out of the drawn area is held inside: by no more than both ask, tilt unchanged.
      const at = /^translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0px\) rotateZ\((-?[\d.]+)deg\)$/.exec(fx.value.style.transform);
      assert.ok(at && Number(at[3]) === shared[unit + 'HpTilt'], 'held unit HP number ' + note);
      const asked = Math.hypot(shared[unit + 'HpOffsetX'], shared[unit + 'HpOffsetY']) + Math.hypot(shared[unit + 'PositionX'], shared[unit + 'PositionY']);
      assert.ok(Math.hypot(at[1], at[2]) <= asked + 1, `held unit HP number ${at[0]} (${note})`);
    } else is(fx.value.style.transform, shared[unit + 'HpPositionEnabled']
      ? `translate3d(${px(shared[unit + 'HpOffsetX'])}, ${px(shared[unit + 'HpOffsetY'])}, 0px) rotateZ(${shared[unit + 'HpTilt']}deg)` : '', 'unit HP number spot');
    flag(fx.root, 'HPColorsV3UnitHPAlways', shared[unit + 'HpTextMode'] === 'always');
    if (shared[unit + 'HpTextMode'] === 'always') {
      is(computed(fx.value, 'visibility'), classes.includes('unkillable') ? 'collapse' : 'visible', 'unit HP number always shown');
      is(computed(fx.value, 'opacity'), '1', 'unit HP number always opaque');
    }
    return 'unit';
  }
  flag(fx.root, 'HPColorsV3UnitHPAlways', false);
  const sx = s.barWidth / 79, sy = s.barHeight / 18, team = c.team;
  for (const [axis, scale] of [['X', sx], ['Y', sy]]) assert.ok(Math.abs(parseFloat(fx.primary.style['uiScale' + axis]) / 100 - scale) < 1e-5, 'bar scale ' + axis);
  // Hero line stylesheet: the container fills the bar, large lines full height, small ones 8px; hidden lines collapse.
  const [large, small] = [fx.parts.engineLines[3], fx.parts.engineLines[0]];
  if (shared.barStyle === 'none') // V2 and OLD have their own line boxes
    assert.deepEqual([computed(fx.lines, 'height'), computed(fx.lines, 'marginTop'), computed(large, 'height'), computed(small, 'height')], ['100%', '0px', '100%', '8px'], 'line sizes ' + note);
  if (!s.linesVisible && !old) is(computed(fx.lines, 'visibility'), 'collapse', 'hidden lines');
  const marked = s.barColorEnabled && s.barVisible && !hidden && s.killMarkerEnabled, marker = fx.primary.FindChild('HPColorsV3KillMarker');
  if (marked) is(computed(marker, 'height'), '100%', 'kill marker spans the bar');
  if (marked) { // the native fill is 69px wide from x 6
    const width = Math.min(69, Math.max(1, s.killMarkerWidth));
    assert.deepEqual([marker.style.width, marker.style.marginLeft, marker.style.backgroundColor],
      [px(width), px(clamp(6 + 69 * s.killMarkerThreshold / 100 - width / 2, 6, 75 - width)), s.killMarkerColor], 'kill marker ' + note);
  }
  if (s.barOutlineEnabled && !old) assert.deepEqual([fx.outline.style.width, fx.outline.style.height, fx.outline.style.opacity],
    [px(69 + 2 * s.barOutlineThickness), px(12 + 2 * s.barOutlineThickness), String(s.barOutlineOpacity / 100)], 'outline size ' + note);
  // Status labels move by their offsets (with the bar) or keep their native place.
  for (const [key, id] of [['critical', 'CriticalIndicator'], ['assassinate', 'AssassinateIndicator'], ['unkillable', 'UnkillableIndicator']]) {
    const label = fx.root.FindChildTraverse(id), x = shared[key + 'OffsetX'], y = shared[key + 'OffsetY'];
    is(label.style.visibility, shared[key + 'IndicatorVisible'] ? '' : 'collapse', key + ' label');
    if (shared.labelSize !== 100 || shared.labelTilt) assert.ok(/Anchor$/.test(label.GetParent().id), `${key} label turns and grows in its anchor (${note})`);
    else if (x || y) is(label.GetParent().style.transform, `translate3d(${px(s.barOffsetX + x)}, ${px(s.barOffsetY + y)}, 0px)`, key + ' label spot');
    else assert.ok(label.GetParent() === fx.stage, `${key} label stays native (${note})`);
  }
  const rejuv = fx.root.FindChildTraverse('RejuvenatorActive');
  is(rejuv.style.transform, `rotateZ(${shared.rejuvTilt}deg)`, 'rejuvenator tilt');
  is(rejuv.style.preTransformScale2d, String(Math.round(shared.rejuvSize / 24 * 1e6) / 1e6), 'rejuvenator size');
  is(rejuv.GetParent().style.transform, `translate3d(${px(shared.rejuvOffsetX)}, ${px(shared.rejuvOffsetY)}, 0px)`, 'rejuvenator spot');
  assert.ok(fx.status.GetParent() === fx.motion && fx.name.GetParent() === fx.nameFrame, `hero frame (${note})`);
  if (s.hpTextVisible) {
    assert.ok(fx.value.GetParent() === fx.row, `HP text adopted (${note})`);
    const own = s.hpTextColorMode === 'custom' ? band(percent, shared, s, 'hpText', s.hpTextTeamHigh && team) : bandColor;
    is(fx.value.style.washColor, s.hpTextColorMode === 'team' && team || own, 'HP text colour');
    const modified = low && s.pulseReadoutModifiers, room = Math.ceil(s.hpTextOutline);
    const fonts = { default: 'Retail Demo, Noto Sans, sans-serif', oracle: 'VALVEOracle, Reaver, sans-serif', pulp: 'VALVEPulp, Noto Sans, sans-serif' };
    assert.deepEqual([fx.value.style.fontFamily, fx.value.style.fontSize, fx.value.style.padding],
      [fonts[s.hpTextFont], px(modified ? s.pulseReadoutSize : s.hpTextSize), '0px ' + px(room)], 'HP text look ' + note);
    is(fx.value.style.textShadow, s.hpTextOutline !== 5 ? `0px 0px 0px ${s.hpTextOutline} #10130D` : '', 'HP text outline');
    if (!s.hpTextTilt) is(computed(fx.value, 'transform'), 'none', 'adopted HP text is level');
    if (s.hpTextFormat === 'number') is(fx.value.style.transform, s.hpTextTilt ? `rotateZ(${s.hpTextTilt}deg)` : '', 'HP text tilt');
  } else {
    assert.ok(fx.value.GetParent() === fx.info, `HP text native (${note})`);
    is(fx.value.style.marginRight, px((c.friend ? 20 : 10) + (w - 100) / 2), 'native HP number spot');
    for (const key of ['visibility', 'opacity']) is(computed(fx.value, key), c.side === 'enemy' && key === 'visibility' ? 'collapse' : computed(stock.value, key), 'native HP number ' + key);
  }
  const named = s.nameVisible;
  is(fx.name.style.textShadow, named && s.nameOutline !== 5 ? `0px 0px 0px ${s.nameOutline} #10130Dee` : '', 'name outline');
  is(fx.name.style.fontSize, named && s.nameSize !== 14 ? px(s.nameSize) : '', 'name size');
  const styled = named && (s.nameAlign !== 'center' || s.nameOffsetX || s.nameOffsetY || shared.nameTilt || s.nameColorEnabled || s.nameSize !== 14 || s.nameOutline !== 5);
  const glyphRoom = px(Math.max(2, Math.ceil(s.nameOutline)));
  is(fx.name.style.padding, styled ? `2px ${glyphRoom} 0px ${glyphRoom}` : '', 'name glyph room');
  is(fx.name.style.color, s.nameVisible && s.nameColorEnabled ? (s.nameColorMode === 'team' && team || s.nameColor) + (classes.includes('spectating') ? '80' : '') : '', 'name colour');
  const critical = c.enemy && classes.includes('health_critical') && facts.criticalState;
  if (s.barOutlineEnabled && !old) is(fx.outline.style.backgroundColor, s.barOutlineCustomColor ? s.barOutlineColor
    : critical ? '#2F0404' : c.enemy ? '#10130D' : '#042517', 'outline colour');
  const level = c.side === 'enemy' && s.levelsVisible && facts.level > 0;
  flag(fx.root, 'HPColorsV3Level', level);
  is(fx.parts.level.style.border, level ? '2px solid ' + (facts.level >= 35 ? '#8b0000' : facts.level >= 27 ? '#e53935' : facts.level >= 19 ? '#ff8c00'
    : facts.level >= 11 ? '#f0d000' : team && classes.includes('team2') ? '#5B79E6' : '#E7B659') : '', 'level rim');
  // Accessory badges keep their stock left edge (level 27px, ultimate 50px on a 200px canvas) under scale and offsets.
  const anchored = shared.accessoryAnchorEnabled, spot = (left, offset) => px(left + (w - 200) / 2 + 79 * (1 - sx) / 2 + offset * (anchored ? 1 : sx) + (anchored ? s.barOffsetX : 0));
  if (level) is(fx.parts.level.style.marginLeft, spot(27, s.levelOffsetX), 'level spot');
  if (sx !== 1 || sy !== 1 || shared.ultOffsetX || shared.ultOffsetY || anchored && (s.barOffsetX || s.barOffsetY))
    is(fx.parts.ult.style.marginLeft, spot(50, shared.ultOffsetX), 'ultimate spot');
  is(computed(fx.primary, 'opacity') || '', hidden ? '0.01' : colors ? '1' : computed(stock.primary, 'opacity') || '', 'bar opacity');
  flag(fx.root.FindChildTraverse('KillStreakIndicator'), 'HPColorsV3KillStreakAdopted', true);
  is(fx.root.FindChildTraverse('KillStreakIndicator').style.preTransformScale2d, shared.ultimateTimerEnabled ? String(shared.ultSize / 20) : '0.8', 'flame scale');
  is(fx.parts.ultReady.style.washColor, shared.ultMode === 'custom' ? shared.ultCustom : s.barColorEnabled ? color : '', 'ultimate ready colour');
  // The whole status row moves with the bar, stays in the canvas and never above its native place.
  const pickups = shared.pickupTimersEnabled, ex = s.barOffsetX + (pickups ? shared.pickupOffsetX : 0);
  const ey = Math.round((s.barOffsetY + 3.8 + (pickups ? shared.pickupOffsetY : 0)) * 1000) / 1000;
  is(fx.parts.effects.style.transform, ex || ey > 0 ? `translate3d(${px(clamp(ex, -w / 2, w / 2))}, ${px(Math.max(0, ey))}, 0px)` : '', 'status row');
  const colorKeys = ['pickupGunColor', 'pickupMovementColor', 'pickupSpiritColor', 'pickupSurvivalColor'];
  fx.parts.pickups.forEach(({ icon, inner, glyph }, i) => {
    assert.deepEqual([icon.style.width, icon.style.height, icon.style.margin], ['19px', '21px', '1px 2px'], `pickups keep the game size (${note})`);
    is(inner.style.washColor, pickups ? shared[colorKeys[i]] : '#AABBCC', 'pickup disc');
    is(glyph.style.washColor, pickups ? shared.pickupGlyphColor : '#112233', 'pickup glyph');
  });
  fx.parts.pickups.forEach(({ icon, border, track }, i) => {
    is(border.style.washColor, pickups ? '#FFEFD7' : '#ABCDEF', 'pickup border');
    assert.deepEqual([icon.style.transform, border.style.clip], ['rotateZ(3deg)', 'radial(50% 50%, 0deg, 123deg)'], 'the engine keeps the icon spot and progress ' + note);
    if (pickups) assert.deepEqual([track.style.washColor, track.style.clip, track.style.zIndex, String(track.style.backgroundImage).split('  /')[0], track.style.backgroundSize, track.style.backgroundTextureSize],
      [mix('#000000', shared[colorKeys[i]], 1 - shared.pickupBackgroundDarkness / 100).toUpperCase(), 'none', '-3',
        'url("s2r://panorama/images/hud/world_space/status_border.vsvg")', '100%', '48px'], 'a full pickup track under the engine ring ' + note);
  });
  // Stamina: low counts only the game's empty marker; arrows otherwise read all three spent marks; shapes use CSS.
  const shaped = s.staminaShape !== 'arrow', colored = s.staminaColorEnabled;
  const wanted = colored || shaped || s.staminaWidth !== 11 || s.staminaHeight !== 4.48 || s.staminaOffsetX || s.staminaOffsetY;
  if (!wanted) { is(fx.parts.stamina.style.washColor, '', 'stamina stock'); return 'hero'; }
  const lowMode = colored && s.staminaLowThreshold > 0, marks = facts.pips.map(({ pip, icon }) => [...pip, ...icon]);
  const empty = lowMode ? facts.pips.map(({ pip }) => pip.includes('PipEmpty')) : marks.map(list => !shaped && list.length > 0);
  const charge = lowMode && empty.filter(spent => !spent).length <= s.staminaLowThreshold ? s.staminaLowColor
    : s.staminaColorMode === 'team' && team || s.staminaColor;
  is(fx.parts.stamina.style.washColor, colored ? shaped ? charge : '#FFFFFF' : '', 'stamina wash');
  fx.parts.staminaPips.forEach(({ icon }, i) => {
    if (shaped) { // the stylesheet answers the game's spent marks at once
      is(computed(icon, 'backgroundColor'), marks[i].length ? '#000000' : '#FFFFFF', 'shaped depletion ' + i);
      icon.AddClass('PipEmpty'); is(computed(icon, 'backgroundColor'), '#000000', 'spent at once ' + i); icon.RemoveClass('PipEmpty');
      addClasses(icon, ['StaminaPipIcon', ...facts.pips[i].icon]);
    }
    else is(icon.style.washColor, colored ? empty[i] ? '#10130D' : charge : '', 'arrow ' + i);
  });
  return 'hero';
}

// Every value the bar leases is one the engine can take: class toggles are booleans, styles hold no broken number.
const BROKEN = /NaN|Infinity|undefined|null|\de[+-]?\d/;
function writable(fx, note) {
  for (const lease of fx.root.HPColorsV3StockLedger) {
    if (!lease.owned) continue;
    if (lease.key.startsWith('@class:')) assert.equal(typeof lease.value, 'boolean', `${note}: ${lease.key} ${lease.value}`);
    else if (lease.key !== '@parent') assert.doesNotMatch(String(lease.value).replace(/#[0-9a-f]{6,8}/gi, '#'), BROKEN, `${note}: ${lease.key}`);
  }
}

test('PROP world: a settled bar shows what the settings and native facts say', () => {
  const seen = {};
  seeded(120, rng => {
    const settings = randomSettings(rng, { config, controls, change }, OFTEN), facts = randomFacts(rng);
    const fx = fixture({ network: world, classes: [], prepare: engine });
    fx.resize(...facts.canvas); applyFacts(fx, facts);
    const showBounds = rng.chance(0.3), note = facts.classes.join(' ') + ' hp ' + facts.health;
    const angle = () => fx.h.$.HPColorsV3Renderer.setTimerFacts({ pickupAllowed: true, ultimateAngle: rng.int(361), bounty: null });
    angle(); publish(settings, showBounds); world.advance(2000);
    const got = expectModel(fx, facts, settings, note);
    writable(fx, note);
    // A timer-only update repaints the ultimate art and nothing else.
    angle();
    expectModel(fx, facts, settings, note + ' after a timer update');
    assert.equal(fx.root.BHasClass('HPColorsV3Bounds'), showBounds && got !== 'stock', 'SHOW BOUNDS ' + note);
    assert.equal(fx.root.BHasClass('HPColorsV3UltimateProgress'), got === 'hero' && settings.shared.ultimateTimerEnabled, 'ultimate progress ' + note);
    // A hero whose relation, team or critical state changes is repainted within two one-second class checks (a critical
    // class first matters once the new side is known).
    if (got === 'hero') {
      const relation = facts.classes.includes('enemy') ? 'friend' : 'enemy', team = rng.pick([[], ['team1'], ['team2']]);
      facts.classes = ['player', relation, ...team, ...facts.classes.filter(name => name === 'health_critical')]; facts.criticalState = rng.chance(0.7);
      applyFacts(fx, facts);
      for (let tick = 0; tick < 15; tick++) { world.advance(150); assert.ok(fx.root.BHasClass('HPColorsV3Core'), 'a class change never flashes the stock bar: ' + note); }
      expectModel(fx, facts, settings, note + ', now ' + facts.classes.join(' '));
    }
    seen[got] = (seen[got] || 0) + 1; world.worlds.length = 0;
  });
  if (replay === null) assert.ok(seen.hero > 20 && seen.unit > 5 && seen.stock > 10, 'every outcome is generated: ' + JSON.stringify(seen));
});

test('PROP world: a low pulsing hero of either side leases only values the engine takes', () => {
  seeded(40, rng => {
    const settings = randomSettings(rng, { config, controls, change }, OFTEN), side = rng.pick(['enemy', 'ally']);
    settings.shared.enabled = true;
    Object.assign(settings.side[side], { barColorEnabled: true, pulseEnabled: true, pulseThreshold: 100 });
    const fx = fixture({ network: world, classes: ['player', side === 'ally' ? 'friend' : 'enemy'], prepare: engine });
    publish(settings); world.advance(2000);
    writable(fx, side);
    world.worlds.length = 0;
  });
});

// A menu painter asked before the settings have loaded.
test('PROP world: a painter without settings paints nothing and says off', () => {
  const fx = fixture({ network: world, classes: [] });
  const painter = fx.h.$.HPColorsV3Renderer.createPainter(fx.root, Object.assign({}, fx.parts));
  for (const classes of [['player', 'enemy'], ['player', 'friend'], ['team_neutral', 'neutral_weak'], []]) {
    assert.equal(painter.paint(classes, null).reason, 'off', classes.join(' '));
    assert.equal(painter.owned(), 0);
  }
});

test('PROP world: a boss kind class on the bar or above it stops the damage wiggle at once', () => {
  const settings = structuredClone(config.settings);
  for (const kind of BOSSES) for (const where of ['root', 'parent']) for (const damage of ['root', 'parent']) {
    const fx = fixture({ network: world, classes: ['player', 'enemy'] }), at = { root: fx.root, parent: fx.h.root };
    settings.shared.damageShakeStrength = damage === 'root' ? 7 : 3;
    at[damage].AddClass('active_damage'); publish(settings); world.advance(600);
    const note = `${kind} on ${where}, damage on ${damage}`;
    assert.equal(computed(fx.motion, 'animationName'), damage === 'root' ? 'HPColorsV3Shake7' : 'active_damage_wiggle', note);
    at[where].AddClass(kind);
    assert.equal(computed(fx.motion, 'animationName'), 'none', note);
    assert.equal(computed(fx.motion, 'preTransformScale2d'), '1', note);
    world.worlds.length = 0;
  }
});

test('PROP world: a critical-state change repaints the outline at the next one-second class check', () => {
  const fx = fixture({ network: world, classes: ['player', 'enemy'] });
  fx.root.AddClass('ShowCriticalState'); publish(config.settings); world.advance(1800);
  for (let turn = 0; turn < 8; turn++) {
    const critical = turn % 2 === 0;
    fx.h.root.SetHasClass('health_critical', critical); world.advance(1150);
    assert.equal(fx.outline.style.backgroundColor, critical ? '#2F0404' : '#10130D', 'turn ' + turn);
  }
  world.worlds.length = 0;
});

// ---- Bar size: the layout model closes the loop ----
// The game measures what the renderer wrote, so a size that feeds back runs away; renderer-layout-model.js lays the
// tree out from the styles. The window edition is the repo's renderer with its switch on, as canvas-window.test.js has it.
const STAGED_WINDOW = process.env.HPV3_CANVAS_WINDOW === '1';
const windowSource = STAGED_WINDOW ? undefined : (relative, source) => relative.endsWith('hp_colors_v3_renderer.js')
  ? enableCanvasWindow(fs.readFileSync(path.join(__dirname, '..', 'panorama/scripts/hp_colors_v3_renderer.js'), 'utf8')) : source;

function styles(root) {
  const out = [];
  (function walk(panel, at) {
    for (const key of Object.keys(panel.style)) {
      const value = panel.style[key];
      if (value !== null && value !== undefined && value !== '') out.push([at + ' ' + key, String(value)]);
    }
    panel.children.forEach((child, i) => walk(child, at + '/' + (child.id || i)));
  })(root, 'root');
  return new Map(out);
}
const NUMBER = /-?\d+(?:\.\d+)?/g;
function samePlacement(got, want, note) {
  assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort(), note);
  for (const [at, value] of got) {
    const other = want.get(at);
    if (value === other) continue;
    const a = value.match(NUMBER) || [], b = other.match(NUMBER) || [];
    assert.ok(value.replace(NUMBER, '#') === other.replace(NUMBER, '#') && a.every((n, i) => Math.abs(n - b[i]) < 0.001), `${note}: ${at} ${value} -> ${other}`);
  }
}

// Where a box of the layout is on the screen: drawn from the one region of the window that holds it whole (the marker's
// values, [screen x, y, canvas x, y, w, h, sideways stretch]; canvas-window.test.js decodes the marker itself).
function onScreen(drawn, box, note) {
  if (!drawn || !drawn.marker) return box;
  const s = drawn.s, at = [(box[0] - drawn.x) / s, (box[1] - drawn.y) / s, (box[2] - drawn.x) / s, (box[3] - drawn.y) / s];
  const own = drawn.marker.regions.filter(r => at[0] >= r[2] - 0.3 && at[1] >= r[3] - 0.3 && at[2] <= r[2] + r[4] + 0.3 && at[3] <= r[3] + r[5] + 0.3);
  assert.equal(own.length, 1, `${note}: whole in one region ${at.map(v => v.toFixed(1))} ${JSON.stringify(drawn.marker.regions)}`);
  const [X, Y, x, y, , , stretch] = own[0], k = 1 + stretch / 16;
  return [X + (at[0] - x) * s * k, Y + (at[1] - y) * s, X + (at[2] - x) * s * k, Y + (at[3] - y) * s];
}
for (const window of STAGED_WINDOW ? [true] : [false, true]) {
  test(`PROP bar size (${window ? 'window' : 'default'} edition): one paint places a sharp bar at the set size and spot, whatever size it had`, () => {
    const fx = fixture({ network: world, transformScript: window ? windowSource : undefined, classes: ['player', 'enemy'] });
    const base = structuredClone(config.settings);
    Object.assign(base.side.enemy, { barVisible: true, barColorEnabled: true, hpTextVisible: true, hpTextFormat: 'number', hpTextTilt: 0,
      hpTextOffsetX: 0, hpTextOffsetY: 0, levelsVisible: true });
    try {
      publish(base);
      seeded(100, rng => {
        const settings = structuredClone(base), side = settings.side.enemy;
        const between = (low, high, step) => Math.round((low + rng.int(Math.round((high - low) / step) + 1) * step) * 100) / 100;
        Object.assign(side, { barWidth: between(47.4, 316, 0.01), barHeight: between(10.8, 72, 0.01), barOffsetX: between(-200, 200, 0.1),
          barOffsetY: between(-150, 150, 0.1), barOutlineEnabled: rng.chance(0.5), barOutlineThickness: between(0.5, 10, 0.5), hpTextAlign: rng.pick(['left', 'center', 'right']) });
        settings.shared.barStyle = rng.pick(['none', 'original', 'old']);
        settings.shared.accessoryAnchorEnabled = rng.chance(0.5);
        assert.equal(menu.harness.$.HPColorsV3Settings.validate(settings), true);
        const { barWidth, barHeight, barOffsetX, barOffsetY } = side, note = `bar ${barWidth}x${barHeight} at ${barOffsetX},${barOffsetY}`;
        layOut(fx); publish(settings);
        const first = styles(fx.root);
        layOut(fx); fx.advance(1700);
        samePlacement(first, styles(fx.root), note + ', next sample');
        layOut(fx); fx.advance(1700);
        samePlacement(first, styles(fx.root), note + ', the sample after');

        // Sharp: laid out at its size, never a stretched picture of the stock-sized bar.
        for (let panel = fx.inner; panel; panel = panel.GetParent()) assert.ok(!panel.style.preTransformScale2d, note + ': stretched ' + panel.id);
        layOut(fx);
        const css = fx.stack.actualuiscale_x, framed = fx.root.BHasClass('HPColorsV3Window') ? PAD : [0, 0];
        const [tx, ty] = position(fx.primary.style.transform);
        const chain = [fx.primary, fx.stack, fx.info, fx.status];
        const left = chain.reduce((sum, panel) => sum + panel.actualxoffset, 0) / css - framed[0] + tx;
        const top = chain.reduce((sum, panel) => sum + panel.actualyoffset, 0) / css - framed[1] + ty;
        const laid = [left, top, left + fx.primary.actuallayoutwidth / css, top + fx.primary.actuallayoutheight / css];
        // In a region the shader draws the bar elsewhere, and stretches one wider than the canvas back to its width.
        const drawn = window ? fx.api.windowFor(settings, 'enemy', true) : null;
        const shown = onScreen(drawn, laid, note), width = shown[2] - shown[0], height = shown[3] - shown[1];
        // Only a bar about as wide as the canvas or wider is squeezed, counted with its outline, the shake's room and the fifth
        // an enemy's bar grows at critical health.
        if (width / (laid[2] - laid[0]) > 1.001) assert.ok(1.2 * barWidth * (1 + 2 * side.barOutlineThickness / 79) + 40 > 200 * drawn.s, note + ': squeezed although it fits the canvas');
        // No edition holds a bar back: in the window edition even the widest one is drawn whole at every offset.
        for (const [got, want, what] of [[width, barWidth, 'width'], [height, barHeight, 'height'],
          [shown[0] + width / 2, 106.5 + barOffsetX, 'centre x'], [shown[1] + height / 2, 74 + barOffsetY, 'centre y']]) {
          assert.ok(Math.abs(got - want) < 0.01, `${note}: ${what} ${got}, not ${want}`);
        }
        // The HP number hangs off the measured bar, so it shows whether the measurement was read back right.
        const [rowX, rowY] = position(fx.row.style.transform), q = { left: 1, center: 0.5, right: 0 }[side.hpTextAlign];
        const rowWidth = fx.row.actuallayoutwidth / css, rowHeight = fx.row.actuallayoutheight / css;
        const anchorX = 106.5 + barOffsetX + 33.5 + 8 * (q - 1), rowLeft = anchorX - q * rowWidth, wantY = 74 + barOffsetY - 8;
        // The row sits at its align side of the 200 wide canvas; the translation is measured from there.
        const number = onScreen(drawn, [q * 200 - q * rowWidth + rowX, rowY, q * 200 - q * rowWidth + rowX + rowWidth, rowY + rowHeight], note + ', HP number');
        // The default edition keeps the number on the canvas; the window edition has it at its place at every offset.
        // RENDERER (minor): in a region the number is held inside the height reserved for its text, 1.4 x its size. This
        // model's row is taller (25 css for 21), so the number can sit that much higher.
        const short = window ? Math.max(0, rowHeight - Math.ceil(side.hpTextSize * 1.4)) : 0;
        const inX = rowLeft >= 0 && rowLeft + rowWidth <= 200, inY = wantY >= 0 && wantY + rowHeight <= 210;
        if (window || inX) assert.ok(Math.abs(number[0] - rowLeft) < 0.01, `${note}: HP number x ${number[0]}, not ${rowLeft}`);
        if (window || inY) assert.ok(number[1] - wantY < 0.01 && wantY - number[1] < short + 0.01, `${note}: HP number y ${number[1]}, not ${wantY}`);
      });
    } finally { fx.api.stop(); }
  });
}

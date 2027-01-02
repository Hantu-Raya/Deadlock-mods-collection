'use strict';
// Rule preview-equals-world, with expected values that do not come from the runtime: the stock world unit-status tree
// styled by the stock sheets alone (no mod script), and the live-measured facts in docs/ENGINE.md ("Unit status row and
// sizes"): a 32 px status row at the canvas top with 30 px icons on its floor, no .healthbar_border panel, and the
// 13 px primary-bar inset that puts the bar 6.5 px right of the name.
// Rule preview-shows-the-world-bar, with the world bar as the expected value: the same settings draw every part both trees
// have at the same place, size and turn, with the same room in a turned panel and the same damage shake, and the menu's
// camera leaves the hero in the middle. Past bugs: the camera followed the bar; the preview did not shake the name or
// show moved labels. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout, MockPanel } = require('./boot-layout');
const { seeds, propRng, booted, randomValue } = require('./property-fixture');
const { computed } = require('./style-cascade');
const { modelPreviewLayout } = require('./preview-layout');
const preview = require('./preview-fixture');
const { fixture, engineStamina } = require('./renderer-fixture');
const { publisher } = require('./renderer-property');
const { decode } = require('./marker-fixture');
const { random } = require('./seeded');
const { windowRenderer } = require('./boot-layout');
const { frame } = require('../settings/window.json');

const WINDOW = windowRenderer();
const windowed = (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? WINDOW : text;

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

// ====== THE PREVIEW AGAINST THE WORLD BAR ======
const px = value => parseFloat(value || '0');
const moved = panel => { const found = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(panel.style.transform || ''); return found ? [Number(found[1]), Number(found[2])] : [0, 0]; };
const turnOf = panel => Number(/rotateZ\((-?[\d.]+)deg\)/.exec(panel.style.transform || '')?.[1] || 0);
const shift = ([x0, y0, x1, y1], [x, y]) => [x0 + x, y0 + y, x1 + x, y1 + y];
const spin = ([x, y], degrees) => { const a = degrees * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
const WEIGHT = { right: 1, center: 0.5, left: 0 };
const shown = panel => { for (let at = panel; at; at = at.GetParent()) if (computed(at, 'visibility') === 'collapse') return false; return true; };
const symbol = color => { const [red, green, blue] = color.match(/\d+/g).map(Number); return red / 85 | green / 85 << 2 | blue / 85 << 4; };
// Where the shader draws a box of the world bar's layout: the window's marker, decoded.
function screen(bar, box) {
  const block = bar.root.FindChild('HPColorsV3CanvasMarker');
  if (!block || block.style.visibility !== 'visible') return box;
  const colors = block.Children().filter((child, i) => i < 21 || child.style.visibility === 'visible').map(child => child.style.backgroundColor);
  const s = 1 + ((symbol(colors[3]) | symbol(colors[4]) << 6) >> 3 & 63) / 16, framed = bar.root.BHasClass('HPColorsV3Window');
  const x = framed ? frame.left - px(bar.stage.style.marginLeft) : 0, y = framed ? frame.top - px(bar.stage.style.marginTop) : 0;
  const at = [(box[0] - x) / s, (box[1] - y) / s, (box[2] - x) / s, (box[3] - y) / s];
  for (const [i, g] of decode(colors).regions.entries()) {
    if (at[0] < g.x - 0.3 || at[1] < g.y - 0.3 || at[2] > g.x + g.w + 0.3 || at[3] > g.y + g.h + 0.3) continue;
    let bits = 0;
    for (let k = 4; k >= 0; k--) bits = bits * 64 + symbol(colors[11 + 10 * i + k]);
    const k = 1 + (Math.floor(bits / 2 ** 22) & 15) / 16;
    return [g.X + (at[0] - g.x) * s * k, g.Y + (at[1] - g.y) * s, g.X + (at[2] - g.x) * s * k, g.Y + (at[3] - g.y) * s];
  }
  return null;
}
// Where a horizontal tree's styles put each part, in canvas css. Both trees: the stock sizes of the game's overlay.
const travelled = panel => spin(moved(panel), turnOf(panel));
function label(tree, name, box) {
  const panel = tree.parts[name];
  return panel.GetParent() === tree.stage ? box : shift(box, travelled(panel.GetParent()));
}
const BOXES = {
  status: tree => shift([10, 0, 190, 32], moved(tree.parts.status)),
  primary(tree) {
    const panel = tree.parts.primary, sx = px(panel.style.uiScaleX || '100') / 100, sy = px(panel.style.uiScaleY || '100') / 100, [x, y] = moved(panel);
    return [106.5 - 39.5 * sx + x, 65 + y, 106.5 + 39.5 * sx + x, 65 + 18 * sy + y];
  },
  ult: tree => badge(tree.parts.ult, 20),
  level: tree => badge(tree.parts.level, 21),
  name: tree => text(tree.parts.name, tree.sizes.name, 45),
  row: tree => text(tree.parts.row, tree.sizes.row, 0),
  rejuv: tree => shift([146, 67, 148, 69], travelled(tree.parts.rejuv.GetParent())),
  // The middle of each status label's stock box: its size follows the label size.
  critical: tree => label(tree, 'critical', [79, 92.5, 81, 94.5]),
  assassinate: tree => label(tree, 'assassinate', [94, 96, 96, 98]),
  unkillable: tree => label(tree, 'unkillable', [109, 82.5, 111, 84.5]),
};
// A text's anchor, a 2 px box on the middle of the edge it is aligned to, moved as its turned transform draws it. (Its
// extent follows the font, which the mock has none of.)
function text(panel, { height }, top) {
  const [x, y] = travelled(panel), weight = WEIGHT[panel.style.horizontalAlign || 'center'];
  const left = x + weight * 200 - 2 * weight, middle = top + y + height / 2;
  return [left, middle - 1, left + 2, middle + 1];
}
// A badge the plan leaves at its stock margins has none written.
function badge(panel, size) {
  if (!panel.style.marginLeft) return null;
  const x = px(panel.style.marginLeft), y = px(panel.style.marginTop);
  return [x, y, x + size, y + size];
}
// The damage shakes on a panel and every panel around it.
function shakes(panel) {
  const names = [];
  for (let at = panel; at; at = at.GetParent()) {
    const name = computed(at, 'animationName');
    if (/active_damage_wiggle|HPColorsV3Shake/.test(name || '')) names.push(name);
  }
  return names;
}
const LABELS = ['critical', 'assassinate', 'unkillable'];
// Part: [the world bar's panel, the preview's].
const PARTS = { name: ['name', 'Name'], stack: ['UnitHealthbarsContainer', 'Bars'], primary: ['UnitHealthbar', 'Bar'], outline: ['HPColorsV3BarOutline', 'BarOutline'],
  row: ['HPColorsV3ReadoutRow', 'ReadoutLine'], value: ['UnitHealthbarValue', 'HpText'], level: ['HPColorsV3Level', 'Level'], ult: [null, 'UltPanel'],
  ultBackground: ['unit_info_bg', 'UltBackground'], flame: ['KillStreakIndicator', 'KillStreak'], stamina: ['StaminaContainer', 'Stamina'],
  status: ['StatusEffects', 'Pickups'], rejuv: ['RejuvenatorActive', 'Rejuvenator'], critical: ['CriticalIndicator', 'CriticalIndicator'],
  assassinate: ['AssassinateIndicator', 'AssassinateIndicator'], unkillable: ['UnkillableIndicator', 'UnkillableIndicator'] };
// What the plan writes for size, turn and clip, and what a sheet gives a turned panel for room.
const WRITTEN = ['uiScaleX', 'uiScaleY', 'preTransformScale2d', 'preTransformRotate2d', 'width', 'height', 'clip'];
const ROOM = { primary: ['width', 'height', 'padding'], ult: ['width', 'height', 'padding'], flame: ['width', 'height', 'horizontalAlign', 'marginLeft', 'marginTop'] };
const KEYS = ['hpType', 'barSide', 'barOffsetX', 'barOffsetY', 'barWidth', 'barHeight', 'verticalThickness', 'verticalBarLength', 'barOutlineEnabled', 'barOutlineThickness',
  'levelOffsetX', 'levelOffsetY', 'nameOffsetX', 'nameOffsetY', 'nameAlign', 'nameTilt', 'hpTextOffsetX', 'hpTextOffsetY', 'hpTextAlign', 'hpTextTilt', 'hpTextFormat',
  'ultOffsetX', 'ultOffsetY', 'ultSize', 'ultimateTimerEnabled', 'rejuvOffsetX', 'rejuvOffsetY', 'pickupOffsetX', 'pickupOffsetY', 'staminaOffsetX', 'staminaOffsetY',
  'staminaTilt', 'labelTilt', 'labelSize', 'hpPositionX', 'hpPositionY', ...LABELS.flatMap(key => [key + 'IndicatorVisible', key + 'OffsetX', key + 'OffsetY'])];

// One menu preview and one world bar of the same hero, both on the window edition.
function pair() {
  const published = publisher();
  const bar = fixture({ network: published.net, transformScript: windowed, prepare: engineStamina,
    classes: ['player', 'CLASS_PLAYER', 'enemy', 'team2', 'ShowHealthValue', 'ShowCriticalState', 'hero_inferno'] });
  const m = preview.booted({ transformScript: windowed, previewLayout: 'engine' });
  m.open();
  m.h.scheduler.runFor(2000, 10000);
  const api = m.h.$.HPColorsV3Preview, canvas = m.find('HPColorsPreviewCanvas');
  const world = { stage: bar.stage, root: bar.root, parts: {}, sizes: {} }, sample = { stage: canvas, parts: {}, sizes: {} };
  const find = () => {
    for (const [part, [theirs, ours]] of Object.entries(PARTS)) {
      world.parts[part] = part === 'ult' ? bar.ult : bar.root.FindChildTraverse(theirs);
      sample.parts[part] = m.find('HPColorsPreview' + ours);
    }
  };
  // A window frame's padding moves the measured offset of its child, as the engine does.
  for (const [key, pad] of [['actualxoffset', -frame.left], ['actualyoffset', -frame.top]]) {
    const padding = () => bar.root.BHasClass('HPColorsV3Window') ? pad * 2 : 0;
    let base = bar.status[key], own = bar.primary[key];
    Object.defineProperty(bar.primary, key, { configurable: true, set: next => { own = next; }, get: () => own + (bar.status.GetParent() === bar.stage ? 0 : padding()) });
    Object.defineProperty(bar.status, key, { configurable: true, set: next => { base = next; }, get: () => base + (bar.status.GetParent() === bar.stage ? padding() : 0) });
  }
  // The engine measures a panel at its css size and lays its children inside its padding (a turned bar's room).
  const inner = bar.primary.FindChild('UnitHealthbarInner'), css = key => { const value = computed(bar.primary, key); return /px$/.test(value || '') ? parseFloat(value) : undefined; };
  for (const [panel, key, value] of [[bar.primary, 'actuallayoutwidth', () => css('width')], [bar.primary, 'actuallayoutheight', () => css('height')],
    [inner, 'actualxoffset', () => 6 + (css('padding') || 0)], [inner, 'actualyoffset', () => 3.5 + (css('padding') || 0)]]) {
    let own = panel[key];
    Object.defineProperty(panel, key, { configurable: true, set: next => { own = next; }, get: () => value() === undefined ? own : value() * panel.actualuiscale_x });
  }
  // The world bar holds as many status icons as the sample row.
  const row = new MockPanel('Panel', bar.stage.FindChild('StatusEffects'), 'StatusEffectContainer');
  bar.advance(1700);
  return {
    m, bar, canvas, world, preview: sample,
    show(settings) {
      published.publish(settings);
      bar.advance(400);
      api.setSettings(settings);
      // A changed window frame repaints a layout pass later.
      for (let pass = 0; pass < 3; pass++) { m.relayout(); m.jobs().forEach(job => { const fn = job.fn; job.fn = null; fn(); }); api.setSettings(settings); }
      // The world bar measures its texts and counts its status icons as the preview does.
      const facts = api.inspect().facts;
      while (row.children.length < facts.effects) new MockPanel('Panel', row, 'FactEffect' + row.children.length);
      row.actuallayoutwidth = row.children.length * 46;
      for (const [part, panel] of [['name', bar.name], ['row', bar.row]]) {
        const size = facts[part] && facts[part].width > 0 ? facts[part] : { width: panel.actuallayoutwidth / 2, height: panel.actuallayoutheight / 2 };
        panel.actuallayoutwidth = size.width * 2; panel.actuallayoutheight = size.height * 2;
        world.sizes[part] = sample.sizes[part] = size;
      }
      bar.setHealth(75);
      // New revision: the bar reads its measurements again.
      published.publish(settings);
      bar.advance(900);
      find();
    },
    controls: published.controls, config: published.config,
  };
}
// Each key with chance `share`, at any value its menu row allows, the slider's ends as common as the rest.
function draw(rng, t, share) {
  const settings = structuredClone(t.config.settings), r = n => rng.int(n), changed = {};
  for (const key of KEYS) {
    if (!rng.chance(share)) continue;
    const row = t.controls.find(control => control.key === key && (control.side === 'enemy' || control.side === 'shared'));
    assert.ok(row, key);
    const value = row.bounds && rng.chance(0.35) ? row.bounds[r(2)] : randomValue(r, row);
    changed[key] = (row.side === 'shared' ? settings.shared : settings.side.enemy)[key] = value;
  }
  settings.shared.damageShakeEnabled = changed.damageShakeEnabled = rng.chance(0.85);
  settings.shared.damageShakeStrength = changed.damageShakeStrength = 1 + r(10);
  return { settings, changed };
}

test('PROP preview vs world: every part both have is laid, turned and shaken as on the world bar', () => {
  const t = pair(), seen = { places: 0, labels: 0, moved: 0, shaken: 0, vertical: 0, anchored: new Set() };
  t.bar.h.root.AddClass('active_damage');
  for (const seed of seeds(3)) {
    const rng = random(seed);
    for (let round = 0; round < 8; round++) {
      const { settings, changed } = draw(rng, t, rng.pick([0.2, 0.45]));
      const trigger = rng.pick(['HPC3PreviewShakeEdit', 'HPC3PreviewDamageA']), sampled = rng.pick(LABELS);
      settings.side.enemy.hpType = changed.hpType = rng.chance(0.3) ? 'vertical' : 'horizontal';
      // One status label on and moved: the one the sample shows.
      for (const [key, value] of [[sampled + 'IndicatorVisible', true], [sampled + 'OffsetX', rng.int(401) - 200], [sampled + 'OffsetY', rng.int(421) - 210]]) settings.shared[key] = changed[key] = value;
      t.show(settings);
      for (const name of ['HPC3PreviewShakeEdit', 'HPC3PreviewDamageA']) t.m.find('HPColorsPreview').SetHasClass(name, name === trigger);
      const vertical = settings.side.enemy.hpType === 'vertical', where = `seed ${seed} round ${round} ${trigger} ${JSON.stringify(changed)}`;
      if (vertical) seen.vertical++;
      for (const part of Object.keys(PARTS)) {
        const theirs = t.world.parts[part], ours = t.preview.parts[part], label = LABELS.includes(part);
        // The preview shows one status label at a time; the game shows a label, and the Rejuvenator icon, only while its
        // state lasts, but places and shakes it always.
        if (!shown(ours) || (label ? !settings.shared[part + 'IndicatorVisible'] : part !== 'rejuv' && !shown(theirs))) continue;
        if (label) seen.labels++;
        // The window may draw a wide bar or a large row stretched: their size is checked as drawn, by the box below.
        for (const key of WRITTEN) {
          if (BOXES[part] && /^uiScale|^width$|^height$/.test(key)) continue;
          assert.equal(ours.style[key] || '', theirs.style[key] || '', `${where}: ${part} ${key}`);
        }
        assert.equal(turnOf(ours), turnOf(theirs), `${where}: ${part} turn`);
        for (const key of ROOM[part] || []) assert.equal(computed(ours, key) || '', computed(theirs, key) || '', `${where}: ${part} sheet ${key}`);
        // The Vertical sample leaves a label nobody moved at its stock spot, outside the bar's layout.
        if (vertical && label && !settings.shared[part + 'OffsetX'] && !settings.shared[part + 'OffsetY']) continue;
        const game = shakes(theirs);
        assert.deepEqual(shakes(ours), game, `${where}: ${part} shake`);
        if (game.length) seen.shaken++;
        if (game.length && vertical) seen.anchored.add(label ? 'label' : part);
        // Vertical parts are turned about their own panels, so only the horizontal bar's boxes are placed here.
        if (vertical || !BOXES[part]) continue;
        const mine = BOXES[part](t.preview), packed = BOXES[part](t.world);
        if (!mine || !packed) { assert.equal(mine, packed, `${where}: ${part} is placed in one tree only`); continue; }
        const drawnAt = screen(t.bar, packed);
        assert.ok(drawnAt, `${where}: the world bar's ${part} is not drawn`);
        // The whole-HP position moves the preview's canvas, not the parts on it.
        const whole = [settings.side.enemy.hpPositionX, settings.side.enemy.hpPositionY], real = shift(drawnAt, [-whole[0], -whole[1]]);
        assert.ok(mine.every((value, i) => Math.abs(value - real[i]) < 0.6), `${where}: ${part} at ${mine.map(Math.round)}, in the game at ${real.map(Math.round)}`);
        seen.places++;
        if (label && moved(theirs.GetParent()).some(Boolean)) seen.moved++;
      }
    }
  }
  if (!process.env.PROP_SEED) assert.ok(seen.places > 100 && seen.labels > 10 && seen.moved > 8 && seen.shaken > 130 && seen.vertical > 3, JSON.stringify(seen));
  if (!process.env.PROP_SEED) for (const part of ['stamina', 'rejuv', 'label']) assert.ok(seen.anchored.has(part), 'never shaken on a Vertical bar: ' + part);
});

test('PROP preview camera: the hero stays in the middle and the bar is as far from him as in the game', () => {
  const t = pair(), wrapper = t.canvas.GetParent(), hero = t.m.find('HPColorsPreviewHeroModel'), seen = { zoomed: 0, far: 0 };
  // menu.css: the stock camera is 142 %, the model's box stands 0.6 px right of the middle and its top 70.3 above the
  // canvas point (100, 105) the panel hangs over; the box scales about that point with the camera.
  const STOCK = 1.42, OFF = 142.6 - 142, RISE = 105 * STOCK - 78.8;
  for (const seed of seeds(3)) {
    const rng = random(seed);
    for (let round = 0; round < 6; round++) {
      const { settings, changed } = draw(rng, t, 0.15);
      Object.assign(settings.side.enemy, { hpType: 'horizontal', barOffsetX: rng.pick([-200, 200, rng.int(401) - 200]), barOffsetY: rng.pick([-210, 210, rng.int(421) - 210]) });
      settings.shared.enabled = true;
      t.show(settings);
      const where = `seed ${seed} round ${round} ${JSON.stringify({ ...changed, ...settings.side.enemy.barOffsetX && { barOffsetX: settings.side.enemy.barOffsetX }, barOffsetY: settings.side.enemy.barOffsetY })}`;
      const zoom = (px(wrapper.style.uiScale) || 100 * STOCK) / 100, g = zoom / STOCK;
      if (g < 0.999) seen.zoomed++;
      // Stage px of a canvas point, and of the hero's place in the picture.
      const pad = t.canvas.BHasClass('HPColorsV3Window') ? [-frame.left, -frame.top] : [0, 0];
      const onStage = (x, y) => [zoom * (px(t.canvas.style.marginLeft) + pad[0] + x), zoom * (px(t.canvas.style.marginTop) + pad[1] + y)];
      const model = hero.style.width ? [px(hero.style.marginLeft) + px(hero.style.width) / 2 - OFF * g, px(hero.style.marginTop) + RISE * g]
        : [142, 105 * STOCK];
      const box = BOXES.primary(t.preview), at = onStage((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
      const real = screen(t.bar, BOXES.primary(t.world));
      const want = [zoom * ((real[0] + real[2]) / 2 - 100), zoom * ((real[1] + real[3]) / 2 - 105)];
      assert.ok(Math.abs(model[0] - 142) < 0.3, `${where}: the hero left the middle, to ${model[0]}`);
      assert.ok(Math.abs(at[0] - model[0] - want[0]) < 1 && Math.abs(at[1] - model[1] - want[1]) < 1,
        `${where}: the bar is ${[at[0] - model[0], at[1] - model[1]].map(Math.round)} from the hero, in the game ${want.map(Math.round)}`);
      if (Math.abs(settings.side.enemy.barOffsetX) > 100) seen.far++;
    }
  }
  assert.ok(process.env.PROP_SEED || seen.zoomed > 5 && seen.far > 5, JSON.stringify(seen));
});

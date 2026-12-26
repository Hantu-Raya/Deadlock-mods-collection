'use strict';
// The canvas window, the whole-HP position and the marker, through real world bars. build.js also runs this file
// against the staged window edition (HPV3_CANVAS_WINDOW=1). Panels hold cycles: compare them with assert.ok(a === b).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, network, mountMenu, editMenu, engineStamina } = require('./renderer-fixture');
const { runInVm, MockPanel } = require('./boot-layout');
const { computed } = require('./style-cascade');
const { enableCanvasWindow } = require('../tools/stage-scripts');
const { seeded } = require('./renderer-property');

const STAGED_WINDOW = process.env.HPV3_CANVAS_WINDOW === '1';
const RENDERER = 'panorama/scripts/hp_colors_v3_renderer.js';
const { sourceRoot, latestPublishedConfig } = require('./boot-layout');
// The window edition of the source renderer (the staged window tree already is one).
const WINDOW = STAGED_WINDOW ? undefined : (relative, source) => relative.endsWith('hp_colors_v3_renderer.js')
  ? enableCanvasWindow(fs.readFileSync(path.join(__dirname, '..', RENDERER), 'utf8')) : source;
const shaderless = STAGED_WINDOW ? 'the staged tree is the window edition' : false;
const { quad } = require('../settings/window.json');
const QUAD = { x0: quad.left, y0: quad.top, x1: quad.right, y1: quad.bottom }, PAD = [-quad.left, -quad.top]; // the drawn quad, and a window frame's padding

// Settings are set in the menu before the world bar loads; `frames` models how a padded window frame moves the
// measured offset of its child, as the engine does (status, info, stack: 0; a hero's bar inside the padded stack: +pad).
function bar({ settings = {}, window = true, net = network(), ...options } = {}) {
  const transformScript = window ? WINDOW : undefined;
  if (!net.menu) mountMenu(net, { transformScript });
  for (const [key, value] of Object.entries(settings)) {
    if (key.includes('.')) { const [side, name] = key.split('.'); editMenu(net.menu, name, value, side); }
    else editMenu(net.menu, key, value);
  }
  // A unit spawns long after the last edit: the menu answers it at once (it throttles answers to one per 100 ms).
  net.advance(500);
  const fx = fixture({ network: net, transformScript, ...options });
  // Frame padding as the engine lays it in the window frames.
  for (const [key, pad] of [['actualxoffset', PAD[0]], ['actualyoffset', PAD[1]]]) {
    const padding = () => !fx.root.BHasClass('HPColorsV3Window') ? 0 : pad * 2;
    // A unit's UnitStatus stays in the stage, so its offset holds the stage frame's padding (a hero's is reparented).
    const status = fx.status;
    let base = status[key], bare = fx.primary[key];
    Object.defineProperty(fx.primary, key, { configurable: true, set: value => { bare = value; },
      get: () => bare + (status.GetParent() === fx.stage ? 0 : padding()) });
    Object.defineProperty(status, key, { configurable: true, set: value => { base = value; },
      get: () => base + (status.GetParent() === fx.stage ? padding() : 0) });
  }
  fx.marker = fx.root.FindChild('HPColorsV3CanvasMarker');
  return fx;
}
const px = value => parseFloat(value || '0');
// An independent reader of the shader's marker (contract v2): eleven blocks of 0/255 channels, written from the
// contract's words, not from the renderer.
function decode(fx) {
  if (fx.marker.style.visibility !== 'visible') return null;
  const blocks = fx.marker.Children();
  assert.equal(blocks.length, 11);
  const bits = blocks.map(block => {
    const match = /^rgb\((0|255), (0|255), (0|255)\)$/.exec(block.style.backgroundColor);
    assert.ok(match, 'opaque 0/255 channels: ' + block.style.backgroundColor);
    return match.slice(1).map(channel => channel === '255' ? 1 : 0);
  });
  assert.deepEqual([bits[0], bits[10]], [[1, 1, 1], [1, 0, 1]], 'white and magenta sentinels');
  const three = i => bits[i][0] + 2 * bits[i][1] + 4 * bits[i][2];
  const n = three(1) + 8 * bits[2][0] + 16 * bits[2][1];
  // Blocks 3..5: X bits 0..8; block 6: X bit 9, Y bit 9, spare 0; blocks 7..9: Y bits 0..8.
  const rawX = three(3) + 8 * three(4) + 64 * three(5) + 512 * bits[6][0], rawY = three(7) + 8 * three(8) + 64 * three(9) + 512 * bits[6][1];
  assert.equal(bits[6][2], 0, 'spare bit');
  const ones = [n, rawX, rawY].join() && [n, rawX, rawY].reduce((sum, value) => sum + value.toString(2).replace(/0/g, '').length, 0);
  assert.equal(bits[2][2], ones % 2, 'parity of n, X and Y');
  const signed = value => value >= 512 ? value - 1024 : value;
  const s = n === 31 ? 1 : 1 + n / 16;
  blocks.forEach((block, i) => {
    // Constant canvas px for every scale: the root is scaled by 1/s.
    assert.ok(Math.abs(px(block.style.width) / s - 2) < 1e-5 && Math.abs(px(block.style.height) / s - 2) < 1e-5, 'block size');
    assert.ok(Math.abs(px(block.style.marginLeft) / s - (89 + 2 * i)) < 1e-5 && Math.abs(px(block.style.marginTop) / s - 208) < 1e-5, 'block place');
  });
  return { n, x: signed(rawX), y: signed(rawY), s };
}
// The drawn window in unmoved logical css, as the shader and the layout show it.
function visible(fx) {
  const marker = decode(fx);
  if (!marker) return { x0: 0, y0: 0, x1: 200, y1: 210, marker };
  assert.notEqual(marker.n, 31, 'a classified bar is drawn');
  const framed = fx.root.BHasClass('HPColorsV3Window');
  const x = framed ? -px(fx.stage.style.marginLeft) - PAD[0] : 0, y = framed ? -px(fx.stage.style.marginTop) - PAD[1] : 0;
  if (marker.n) assert.ok(Math.abs(100 / px(fx.root.style.uiScale) - marker.s) < 1e-4, 'ui-scale is 100/s %');
  else assert.ok(['', '100%', undefined].includes(fx.root.style.uiScale), 'unscaled at s = 1');
  return { x0: x, y0: y, x1: x + 200 * marker.s, y1: y + 206 * marker.s, marker };
}
function moved(panel) {
  const match = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(panel.style.transform || '');
  return match ? [Number(match[1]), Number(match[2])] : null;
}
const shift = ([x0, y0, x1, y1], by) => by ? [x0 + by[0], y0 + by[1], x1 + by[0], y1 + by[1]] : [x0, y0, x1, y1];
// Measured 2026-12-25: a rotateZ in the same transform turns the translation.
const spin = ([x, y], degrees) => {
  const a = degrees * Math.PI / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};
// Where the engine draws a panel's translation, in the parent's css.
function drawnShift(panel) {
  const at = moved(panel), turn = /rotateZ\((-?[\d.]+)deg\)/.exec(panel.style.transform || '');
  return at && spin(at, turn ? Number(turn[1]) : 0);
}
// Where the painted styles put each part, in logical css, from the stock sizes of the game's own overlay.
const BOXES = {
  bar(fx) {
    // The bar panel scales itself (79 x 18): it stays centred on 106.5 and its top on 65, both in its parent's css.
    const sx = parseFloat(fx.primary.style.uiScaleX) / 100, sy = parseFloat(fx.primary.style.uiScaleY) / 100, [tx, ty] = moved(fx.primary);
    return [106.5 - 39.5 * sx + tx, 65 + ty, 106.5 + 39.5 * sx + tx, 65 + 18 * sy + ty];
  },
  name(fx) {
    const at = drawnShift(fx.name), width = 50;
    if (!at) return [100 - width / 2, 45, 100 + width / 2, 61];
    const weight = { right: 1, center: 0.5, left: 0 }[fx.name.style.horizontalAlign];
    const left = at[0] + weight * 200 - weight * width;
    return [left, 45 + at[1], left + width, 61 + at[1]];
  },
  hpText(fx) {
    const at = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
    const left = at[0] + q * 200 - q * 28;
    return [left, at[1], left + 28, at[1] + 23];
  },
  level(fx) { return [px(fx.level.style.marginLeft), px(fx.level.style.marginTop), px(fx.level.style.marginLeft) + 21, px(fx.level.style.marginTop) + 21]; },
  ult(fx) {
    if (!fx.ult.style.marginLeft) return [50, 68, 70, 88];
    const x = px(fx.ult.style.marginLeft), y = px(fx.ult.style.marginTop);
    return [x, y, x + 20, y + 20];
  },
  status(fx) { return shift([10, 0, 190, 32], moved(fx.stage.FindChild('StatusEffects'))); },
  rejuv(fx) { return shift([135, 56, 159, 80], moved(fx.root.FindChildTraverse('RejuvenatorActive').GetParent())); },
  critical(fx) { return label(fx, 'Critical', [42, 80, 118, 107]); },
  assassinate(fx) { return label(fx, 'Assassinate', [60, 86, 130, 108]); },
  unkillable(fx) { return label(fx, 'Unkillable', [75, 72, 145, 95]); },
  bounty(fx) {
    const at = moved(fx.stage.FindChild('HPColorsV3BountyAnchor'));
    const scale = px(fx.stage.FindChild('HPColorsV3BountyAnchor').FindChild('HPColorsV3Bounty').style.uiScale || '100%') / 100;
    return [100 + at[0] - 34 * scale, at[1], 100 + at[0] + 34 * scale, at[1] + 24 * scale];
  },
};
function label(fx, name, box) {
  const native = fx.root.FindChildTraverse(name + 'Indicator'), parent = native.GetParent();
  return parent === fx.stage ? box : shift(box, moved(parent));
}
function assertShown(fx, names, note) {
  const window = visible(fx);
  // The window may hang out of the quad; its contents may not. The marker moves them by X - x, Y - y.
  const by = window.marker ? [window.marker.x - window.x0, window.marker.y - window.y0] : [0, 0];
  for (const name of names) {
    const [x0, y0, x1, y1] = BOXES[name](fx);
    // What the quad itself can never hold is not the window's to show.
    const want = [Math.max(x0, QUAD.x0 + 13), Math.max(y0, QUAD.y0 + 20), Math.min(x1, QUAD.x1 - 13), Math.min(y1, QUAD.y1 - 19)];
    if (want[0] >= want[2] || want[1] >= want[3]) continue;
    assert.ok(want[0] >= window.x0 - 0.5 && want[1] >= window.y0 - 0.5 && want[2] <= window.x1 + 0.5 && want[3] <= window.y1 + 0.5,
      `${note}: ${name} ${JSON.stringify([x0, y0, x1, y1])} is outside ${JSON.stringify(window)}`);
    if (by[0]) assert.ok(want[0] + by[0] >= QUAD.x0 - 0.5 && want[2] + by[0] <= QUAD.x1 + 0.5, `${note}: ${name} moved by ${by[0]} leaves the quad`);
    if (by[1]) assert.ok(want[1] + by[1] >= QUAD.y0 - 0.5 && want[3] + by[1] <= QUAD.y1 + 0.5, `${note}: ${name} moved by ${by[1]} leaves the quad`);
  }
}
const stockWindow = (fx, note) => {
  assert.ok(['', undefined, '100%'].includes(fx.root.style.uiScale), note + ': ui-scale');
  for (const key of ['marginLeft', 'marginTop']) assert.ok(['', undefined, '0px'].includes(fx.stage.style[key]), note + ': stage ' + key);
  assert.notEqual(fx.marker.style.visibility, 'visible', note + ': no marker');
  assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, note + ': no frames');
};
const settle = fx => { fx.advance(1700); fx.advance(1700); };

test('window edition at default settings: no marker, stage margins, ui-scale or frames, and the same paint as the shaderless edition', () => {
  for (const classes of [['player', 'enemy'], ['player', 'friend']]) {
    const fx = bar({ classes });
    settle(fx);
    stockWindow(fx, classes.join());
    assert.equal(fx.stage.style.marginLeft, undefined, 'never written');
    if (STAGED_WINDOW) continue;
    const stock = bar({ classes, window: false });
    settle(stock);
    for (const key of ['stack', 'row', 'value', 'name', 'level', 'ult', 'motion', 'outline', 'anchor', 'fill']) {
      assert.deepEqual({ ...fx[key].style }, { ...stock[key].style }, classes.join() + ' ' + key);
    }
  }
});

const SLIDERS = {
  'enemy.barOffsetX': ['bar', 'level', 'ult'], 'enemy.barOffsetY': ['bar', 'status', 'level', 'ult', 'hpText'],
  'enemy.barWidth': ['bar', 'level', 'ult'], 'enemy.barHeight': ['bar'],
  'enemy.nameOffsetX': ['name'], 'enemy.nameOffsetY': ['name'],
  'enemy.hpTextOffsetX': ['hpText'], 'enemy.hpTextOffsetY': ['hpText'],
  'enemy.levelOffsetX': ['level'], 'enemy.levelOffsetY': ['level'], ultOffsetX: ['ult'], ultOffsetY: ['ult'],
  criticalOffsetX: ['critical'], criticalOffsetY: ['critical'], assassinateOffsetX: ['assassinate'], assassinateOffsetY: ['assassinate'],
  unkillableOffsetX: ['unkillable'], unkillableOffsetY: ['unkillable'], rejuvOffsetX: ['rejuv'], rejuvOffsetY: ['rejuv'],
  killBountyOffsetX: ['bounty'], killBountyOffsetY: ['bounty'], killBountySize: ['bounty'],
  pickupOffsetX: ['status'], pickupOffsetY: ['status'],
  'enemy.hpPositionX': ['bar', 'hpText'], 'enemy.hpPositionY': ['bar', 'hpText'],
};
for (const [setting, parts] of Object.entries(SLIDERS)) {
  test('window edition: ' + setting + ' at both ends keeps ' + parts.join(', ') + ' inside the drawn window', () => {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const [side, key] = setting.includes('.') ? setting.split('.') : ['enemy', setting];
    const row = net.menu.harness.$.HPColorsV3Settings.controls.find(control => control.key === key && (control.side === side || control.side === 'shared'));
    const [low, high] = row.bounds;
    const fx = bar({ net, settings: { killBountyEnabled: true, pickupTimersEnabled: true } });
    for (const value of [low, high]) {
      editMenu(net.menu, key, value, side);
      settle(fx);
      fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: null, bounty: 1250 });
      fx.advance(160);
      assertShown(fx, parts, setting + '=' + value);
      // The whole-HP position is applied to the drawn window only, clamped to the quad.
      if (key.startsWith('hpPosition')) {
        assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, 'no relayout');
        assert.deepEqual([decode(fx).x, decode(fx).y], key === 'hpPositionX' ? [value, 0] : [0, value]);
      }
    }
  });
}

test('window edition: the scale is the smallest sixteenth step that holds the parts, and s = 1 shifts instead of scaling', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  editMenu(net.menu, 'damageShakeEnabled', false);
  const fx = bar({ net });
  // Only the rejuvenator leaves the stock union: its left edge is 147 + offset - 13.2 (24 px tilted 6 degrees), the
  // right edge stays the status row's 190.
  let previous = 0;
  for (let offset = 0; offset >= -200; offset -= 10) {
    editMenu(net.menu, 'rejuvOffsetX', offset);
    settle(fx);
    const left = Math.floor(147 + offset - 13.2), width = 190 - Math.min(10, left);
    const marker = decode(fx);
    if (left >= 0) { assert.equal(marker, null, 'fits the stock canvas: ' + offset); continue; }
    const n = Math.max(0, Math.ceil((width / 200 - 1) * 16));
    assert.equal(marker.n, n, 'scale code at ' + offset);
    assert.ok(marker.n >= previous, 'monotonic');
    previous = marker.n;
    assert.ok(visible(fx).x0 <= left && visible(fx).x1 >= 190, 'holds both edges at ' + offset);
  }
  assert.equal(previous, 5);
});

test('window edition: health, name widths and stamina never change the window after the first paint', () => {
  const fx = bar({ settings: { rejuvOffsetX: -200, 'enemy.hpPositionX': 40 } });
  const written = () => JSON.stringify([fx.root.style.uiScale, fx.stage.style.marginLeft, fx.stage.style.marginTop, decode(fx)]);
  const first = written();
  assert.ok(decode(fx).n > 0, 'painted at script load');
  for (let step = 0; step < 60; step++) {
    fx.setHealth(100 - step);
    fx.measure(fx.name, 30 + (step * 37) % 140, 16);
    if (step % 7 === 0) fx.h.root.classes = step % 14 ? ['player', 'enemy', 'health_critical'] : ['player', 'enemy', 'active_damage'];
    fx.advance(150);
    assert.equal(written(), first, 'step ' + step);
    assert.equal(fx.root.BHasClass('HPColorsV3Window'), true);
  }
});

test('window edition: the marker decodes to the scale and drawn corner of random settings', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const fx = bar({ net });
  let seed = 7;
  const next = (low, high) => low + (seed = (seed * 48271) % 2147483647) % (high - low + 1);
  const codes = new Set();
  for (let round = 0; round < 25; round++) {
    const moveX = next(-200, 200), moveY = next(-210, 210);
    editMenu(net.menu, 'hpPositionX', moveX); editMenu(net.menu, 'hpPositionY', moveY);
    editMenu(net.menu, 'rejuvOffsetX', next(-200, 200)); editMenu(net.menu, 'rejuvOffsetY', next(-210, 210));
    settle(fx);
    const window = visible(fx), marker = window.marker;
    if (!marker) continue;
    codes.add(marker.n);
    // The move is the setting's, cut only where the parts would leave the quad (the status row reaches 10..190).
    const px = marker.x - window.x0, py = marker.y - window.y0;
    for (const [moved, asked] of [[px, moveX], [py, moveY]]) {
      assert.ok(moved === asked || Math.abs(moved) < Math.abs(asked) && moved * asked >= 0, `moved ${moved} of ${asked}`);
    }
    assertShown(fx, ['bar', 'status', 'rejuv'], `move ${moveX},${moveY}`);
  }
  assert.ok(codes.size > 3, 'several scales: ' + [...codes]);
});

test('window edition: a bar with its classes at load is painted and marked before any scheduled work', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 120 } });
  assert.deepEqual([decode(fx).x, decode(fx).y, decode(fx).n], [120, 0, 0]);
  assert.equal(fx.status.GetParent() === fx.motion, true, 'adopted in the same call');
});

test('window edition: classes arriving late hide the bar (code 31) and are taken over within a fast tick', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 120 }, classes: [] });
  assert.equal(decode(fx).n, 31, 'nothing drawn while unclassified');
  fx.advance(250);
  assert.equal(decode(fx).n, 31);
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(100);
  assert.deepEqual([decode(fx).n, decode(fx).x], [0, 120]);
});

test('window edition: classes that never arrive give the stock picture after half a second; all-identity settings never hide', () => {
  const hidden = bar({ settings: { 'ally.hpPositionY': 60 }, classes: [] });
  hidden.advance(450);
  assert.equal(decode(hidden).n, 31);
  hidden.advance(100);
  stockWindow(hidden, 'after 0.5 s');
  hidden.advance(5000);
  stockWindow(hidden, 'later');
  const identity = bar({ classes: [] });
  for (let time = 0; time < 10; time++) { identity.advance(100); stockWindow(identity, 'identity ' + time); }
});

test('window edition: a recycled overlay rewrites the window within one active tick and hides while its classes are gone', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 100, 'ally.hpPositionX': -100 } });
  fx.advance(600);
  assert.equal(decode(fx).x, 100);
  fx.h.root.classes = ['player', 'friend'];
  fx.advance(160);
  assert.equal(decode(fx).x, -100, 'enemy to ally');
  fx.h.root.classes = [];
  fx.advance(160);
  assert.equal(decode(fx).n, 31, 'no old or stock place while unclassified');
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(100);
  assert.equal(decode(fx).x, 100);
  fx.h.root.classes = ['team_neutral', 'neutral_weak', 'creature'];
  fx.advance(160);
  stockWindow(fx, 'a neutral camp takes the overlay');
});

test('window edition: mod off, a stopped renderer and an ineligible unit restore the stock layout and remove the marker', () => {
  const release = {
    'mod off': fx => { fx.edit('enabled', false); fx.advance(200); },
    stop: fx => fx.api.stop(),
    'local player': fx => { fx.h.root.classes = ['player', 'friend', 'LocalPlayer']; fx.advance(2000); },
  };
  for (const [how, act] of Object.entries(release)) {
    const fx = bar({ settings: { rejuvOffsetX: -200, 'enemy.hpPositionY': 90, 'ally.hpPositionY': 90 } });
    fx.advance(600);
    assert.ok(decode(fx).n > 0, how);
    act(fx);
    assert.equal(fx.root.style.uiScale, '100%', how);
    assert.deepEqual([fx.stage.style.marginLeft, fx.stage.style.marginTop, fx.marker.style.visibility], ['0px', '0px', 'collapse'], how);
    assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, how);
  }
});

test('shaderless edition: the whole-HP position moves the stage, with no marker, ui-scale or frames', { skip: shaderless }, () => {
  const fx = bar({ window: false, settings: { 'enemy.hpPositionX': -150, 'enemy.hpPositionY': 180, 'ally.hpPositionX': 30, rejuvOffsetX: -200 } });
  settle(fx);
  const stage = () => [fx.stage.style.marginLeft, fx.stage.style.marginTop];
  assert.deepEqual(stage(), ['-150px', '180px']);
  assert.notEqual(fx.marker.style.visibility, 'visible');
  assert.equal(fx.root.style.uiScale, undefined);
  assert.equal(fx.root.BHasClass('HPColorsV3Window'), false);
  fx.h.root.classes = ['player', 'friend'];
  fx.advance(160);
  assert.deepEqual(stage(), ['30px', '0px'], 'recycled to an ally');
  fx.edit('enabled', false); fx.advance(200);
  assert.deepEqual(stage(), ['0px', '0px']);
});

test('an idle bar whose side flips at the same health has the new window within one tick', () => {
  const cases = [
    ['window edition, whole HP moved', true, { 'enemy.hpPositionX': 100, 'ally.hpPositionX': -100 }, fx => decode(fx).x, 100, -100],
    ['window edition, only the frames differ', true, { 'enemy.levelOffsetX': -300 }, fx => fx.root.BHasClass('HPColorsV3Window'), true, false],
    ['shaderless edition', false, { 'enemy.hpPositionX': 100, 'ally.hpPositionX': -100 }, fx => fx.stage.style.marginLeft, '100px', '-100px'],
  ];
  for (const [name, window, settings, read, before, after] of cases) {
    if (!window && STAGED_WINDOW) continue;
    const fx = bar({ window, settings });
    fx.advance(5000);
    assert.equal(fx.api.status.state, 'idle', name);
    assert.equal(read(fx), before, name);
    fx.h.root.classes = ['player', 'friend'];
    fx.advance(160);
    assert.equal(read(fx), after, name);
    fx.h.root.classes = ['player', 'enemy'];
    fx.advance(160);
    assert.equal(read(fx), before, name + ', and back');
    // A reused overlay: a neutral camp, then a hero again, whose side flips.
    fx.h.root.classes = ['team_neutral', 'neutral_weak', 'creature', 'enemy'];
    fx.advance(2500);
    fx.h.root.classes = ['player', 'enemy'];
    fx.advance(2500);
    assert.equal(read(fx), before, name + ', reused');
    fx.h.root.classes = ['player', 'friend'];
    fx.advance(160);
    assert.equal(read(fx), after, name + ', reused');
  }
});

test('shaderless edition: a late or recycled bar is never hidden', { skip: shaderless }, () => {
  const fx = bar({ window: false, settings: { 'enemy.hpPositionX': 100 }, classes: [] });
  fx.advance(100);
  assert.notEqual(fx.marker.style.visibility, 'visible');
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(100);
  assert.equal(fx.stage.style.marginLeft, '100px');
});

test('the preview shows the moved HP without marker or ui-scale on the sample, framed only in the window edition', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    const net = network(), transformScript = window ? WINDOW : undefined;
    const menu = mountMenu(net, { transformScript });
    const root = menu.harness.contextPanel, find = id => root.FindChildTraverse(id);
    runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), menu.context);
    menu.harness.scheduler.runFor(2000, 10000);
    const canvas = find('HPColorsPreviewCanvas'), rim = find('HPColorsPreviewCanvasBounds');
    // Where canvas x 100 lands on the stage, 142 being its middle: the camera may zoom, the move stays 40 canvas px.
    const centre = () => (px(canvas.GetParent().style.uiScale) / 100 || 1.42) *
      (px(canvas.style.marginLeft) + (canvas.BHasClass('HPColorsV3Window') ? PAD[0] : 0) + 100) - 142;
    editMenu(menu, 'hpPositionX', 40); menu.harness.scheduler.runFor(2000, 10000);
    const moved = centre() / (px(canvas.GetParent().style.uiScale) / 100 || 1.42);
    assert.ok(Math.abs(moved - 40) < 0.2, 'the sample moves with the setting: ' + moved);
    editMenu(menu, 'hpPositionX', 0); menu.harness.scheduler.runFor(2000, 10000);
    assert.ok(Math.abs(centre()) < 0.2, 'and back');
    editMenu(menu, 'hpPositionX', 40); menu.harness.scheduler.runFor(2000, 10000);
    assert.equal(px(rim.style.marginLeft), window ? 0 : -40, 'the canvas rim stays with the shaderless canvas');
    editMenu(menu, 'rejuvOffsetX', -200); menu.harness.scheduler.runFor(2000, 10000);
    assert.equal(canvas.BHasClass('HPColorsV3Window'), window, 'frames only where the game can draw outside the canvas');
    assert.equal(canvas.style.uiScale, undefined);
  }
});

test('window edition: the widest bar takes the full whole-HP move, and a part near the quad\'s edge stops it there', () => {
  const fx = bar({ settings: { 'enemy.barWidth': 316, 'enemy.hpPositionY': -210 } });
  settle(fx);
  const moved = () => { const window = visible(fx); return [window.marker.x - window.x0, window.marker.y - window.y0]; };
  assert.deepEqual(moved(), [0, -210], 'the full move up');
  for (const x of [-200, 200]) {
    fx.edit('hpPositionX', x); settle(fx);
    assert.deepEqual(moved(), [x, -210]);
    assertShown(fx, ['bar', 'level', 'ult', 'status'], 'x ' + x);
  }
  fx.edit('barOffsetX', -200); fx.edit('hpPositionX', -200); settle(fx);
  assert.ok(moved()[0] < 0 && moved()[0] > -200, 'moved ' + moved()[0] + ' of -200');
  assertShown(fx, ['bar', 'level', 'ult', 'status'], 'bar and whole HP at the left');
});

const UNITS = {
  'neutral camp': { classes: ['team_neutral', 'neutral_strong', 'creature', 'enemy'], kind: 'neutral', gate: { neutralEnabled: true } },
  walker: { classes: ['building', 'boss_tier2', 'enemy'], kind: 'objective', gate: { 'enemy.objectiveEnabled': true } },
};
for (const [unit, { classes, kind, gate }] of Object.entries(UNITS)) {
  test('window edition: a ' + unit + ' keeps its stock bar however far its HP number is moved; only the number moves', () => {
    const fx = bar({ classes, settings: { ...gate, [kind + 'HpPositionEnabled']: true, [kind + 'HpOffsetX']: 120, [kind + 'HpOffsetY']: -190 } });
    settle(fx);
    // The number leaves the stock canvas, so the window includes it.
    assert.ok(decode(fx).y < 0, 'windowed around the number');
    const status = fx.stage.FindChild('UnitStatus'), stock = bar({ classes, window: false, settings: gate });
    settle(stock);
    assert.ok(status.GetParent() === fx.stage && fx.value.GetParent() === fx.row, 'stock bar, number in the row');
    assert.match(fx.value.style.transform, /translate3d\(120px, -190px, 0px\)/);
    const info = status.FindChild('InfoHealthContainer'), stockStatus = stock.stage.FindChild('UnitStatus');
    for (const [panel, was] of [[status, stockStatus], [info, stockStatus.FindChild('InfoHealthContainer')],
      [info.FindChild('UnitHealthbarsContainer'), stockStatus.FindChild('InfoHealthContainer').FindChild('UnitHealthbarsContainer')]]) {
      for (const key of ['width', 'height', 'marginLeft', 'marginTop', 'padding', 'uiScale', 'horizontalAlign', 'transformOrigin']) {
        assert.equal(computed(panel, key), computed(was, key), unit + ' ' + panel.id + ' ' + key);
      }
    }
  });
}

// The status row of a world bar, styled by the sheets of the row's own layout.
function statusRow(fx) {
  const xml = fs.readFileSync(path.join(sourceRoot, 'panorama/layout/citadel_status_effect.xml'), 'utf8');
  const row = fx.stage.FindChild('StatusEffects');
  row.HPColorsV3Sheets = [...xml.matchAll(/panorama\/styles\/([\w-]+)\.vcss_c/g)].map(match => 'panorama/styles/' + match[1] + '.css');
  return new MockPanel('Panel', row, 'StatusEffectContainer');
}

// The engine's row is as wide as the icons that take room in it (30 css px each, at the icon's own size).
const lay = (container, size = 30) => {
  container.actualuiscale_x = container.actualuiscale_y = 2;
  container.actuallayoutwidth = container.Children().filter(icon => icon.visible !== false).length * size * 2;
};
const icons = (container, count, size) => {
  while (container.GetChildCount() > count) container.Children()[count].DeleteAsync(0);
  while (container.GetChildCount() < count) new MockPanel('Panel', container, 'Effect' + container.GetChildCount()).AddClass('fixated');
  lay(container, size);
};

test('window edition: up to six status icons are untouched; a wider line is scaled into the room of six, without moving the window', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 30 } });
  const container = statusRow(fx), row = fx.stage.FindChild('StatusEffects');
  settle(fx);
  const written = () => JSON.stringify([fx.root.style.uiScale, fx.stage.style.marginLeft, fx.stage.style.marginTop, decode(fx)]);
  const first = written(), stock = JSON.stringify({ ...row.style });
  for (const [count, scale] of [[1, undefined], [6, undefined], [7, '0.857143'], [9, '0.666667'], [18, '0.333333'], [6, undefined], [0, undefined]]) {
    icons(container, count);
    fx.advance(1510); // an idle bar reads the row every tenth tick
    if (scale) assert.equal(row.style.preTransformScale2d, scale, count + ' icons');
    else {
      assert.ok(!row.style.preTransformScale2d, count + ' icons are not scaled');
      if (count) assert.equal(JSON.stringify({ ...row.style, preTransformScale2d: undefined }), stock, count + ' icons look as before');
    }
    assert.equal(written(), first, count + ' icons');
  }
  icons(container, 9); fx.advance(1510);
  fx.edit('enabled', false); fx.advance(200);
  assert.ok(!row.style.preTransformScale2d, 'released');
});

test('window edition: enlarged icons have their own room, and a crowded line still fits inside the window', () => {
  const fx = bar({ settings: { statusScaleFixation: 250 } });
  const container = statusRow(fx), row = fx.stage.FindChild('StatusEffects');
  settle(fx);
  icons(container, 9); fx.advance(1510);
  assert.ok(!row.style.preTransformScale2d, 'nine small icons fit the room of six large ones');
  icons(container, 9, 75); fx.advance(1510);
  assert.equal(row.style.preTransformScale2d, '0.666667');
  const window = visible(fx);
  assert.ok(window.x0 <= 100 - 225 && window.x1 >= 100 + 225 && window.y0 <= 0 && window.y1 >= 80, JSON.stringify(window));
});

test('window edition: icons that arrive as an idle bar wakes are scaled in the same paint', () => {
  const fx = bar({});
  const container = statusRow(fx), row = fx.stage.FindChild('StatusEffects');
  settle(fx); fx.advance(3000);
  icons(container, 9); fx.setHealth(40);
  fx.advance(150);
  assert.equal(row.style.preTransformScale2d, '0.666667');
});

test('shaderless edition: a crowded status line is the game\'s own', { skip: shaderless }, () => {
  const fx = bar({ window: false });
  const container = statusRow(fx);
  icons(container, 9);
  settle(fx);
  assert.ok(!fx.stage.FindChild('StatusEffects').style.preTransformScale2d);
});

// Every part a bar can show, whole, in unmoved logical css (stock sizes of the game's overlay and the mod's parts).
const PARTS = {
  bar: BOXES.bar, name: BOXES.name, hpText: BOXES.hpText, status: BOXES.status, critical: BOXES.critical,
  assassinate: BOXES.assassinate, unkillable: BOXES.unkillable,
  level(fx) { const x = px(fx.level.style.marginLeft) + 10.5, y = px(fx.level.style.marginTop) + 10.5; return [x - 11, y - 11, x + 11, y + 11]; },
  ult(fx) {
    const x = fx.ult.style.marginLeft ? px(fx.ult.style.marginLeft) + 10 : 60, y = fx.ult.style.marginTop ? px(fx.ult.style.marginTop) + 10 : 78;
    return [x - 16, y - 30, x + 16, y + 15]; // badge and the kill streak flame
  },
  rejuv(fx) { return shift([134.5, 55.5, 159.5, 80.5], moved(fx.root.FindChildTraverse('RejuvenatorActive').GetParent())); },
  stamina(fx) { return shift([60, 30, 140, 67], moved(fx.stamina)); },
  bounty(fx) {
    const at = moved(fx.stage.FindChild('HPColorsV3BountyAnchor'));
    return [60 + at[0], at[1], 140 + at[0], at[1] + 24];
  },
};
function assertHeld(fx, note) {
  const window = visible(fx);
  const by = window.marker ? [window.marker.x - window.x0, window.marker.y - window.y0] : [0, 0];
  for (const [name, box] of Object.entries(PARTS)) {
    const [x0, y0, x1, y1] = box(fx);
    const where = `${note}: ${name} ${JSON.stringify([x0, y0, x1, y1].map(Math.round))}`;
    assert.ok(x0 >= window.x0 - 1 && y0 >= window.y0 - 1 && x1 <= window.x1 + 1 && y1 <= window.y1 + 1, where + ' outside the window ' + JSON.stringify(window));
    assert.ok(x0 + by[0] >= QUAD.x0 - 1 && y0 + by[1] >= QUAD.y0 - 1 && x1 + by[0] <= QUAD.x1 + 1 && y1 + by[1] <= QUAD.y1 + 1,
      where + ' moved by ' + by + ' outside the quad');
  }
}
const OFFSETS = ['barOffsetX', 'barOffsetY', 'barWidth', 'barHeight', 'nameOffsetX', 'nameOffsetY', 'hpTextOffsetX', 'hpTextOffsetY',
  'pulseReadoutOffsetX', 'pulseReadoutOffsetY', 'levelOffsetX', 'levelOffsetY', 'ultOffsetX', 'ultOffsetY', 'staminaOffsetX', 'staminaOffsetY',
  'criticalOffsetX', 'criticalOffsetY', 'assassinateOffsetX', 'assassinateOffsetY', 'unkillableOffsetX', 'unkillableOffsetY',
  'rejuvOffsetX', 'rejuvOffsetY', 'pickupOffsetX', 'pickupOffsetY', 'killBountyOffsetX', 'killBountyOffsetY', 'hpPositionX', 'hpPositionY'];

test('the offset sweep covers every offset and position setting of a hero bar', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const all = net.menu.harness.$.HPColorsV3Settings.controls.map(control => control.key)
    .filter(key => /(Offset|Position)[XY]$/.test(key) && !/^(neutral|objective)/.test(key));
  assert.deepEqual([...new Set(all)].filter(key => !OFFSETS.includes(key)), []);
});

for (const key of OFFSETS) {
  test('window edition: ' + key + ' at both ends keeps every part whole, drawn and inside the quad', () => {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const controls = net.menu.harness.$.HPColorsV3Settings.controls;
    const side = controls.some(control => control.key === key && control.side === 'enemy') ? 'enemy' : 'shared';
    const settings = { killBountyEnabled: true, pickupTimersEnabled: true };
    if (key.startsWith('pulseReadout')) Object.assign(settings, { 'enemy.pulseEnabled': true, 'enemy.pulseReadoutModifiers': true, 'enemy.pulseThreshold': 100 });
    if (key.startsWith('stamina')) settings['enemy.staminaColorEnabled'] = true;
    const fx = bar({ net, settings, prepare: (parts, h) => engineStamina(parts, h) });
    fx.stamina = fx.stage.FindChild('StaminaContainer');
    const [low, high] = controls.find(control => control.key === key && (control.side === side || control.side === 'shared')).bounds;
    for (const value of [low, high]) {
      editMenu(net.menu, key, value, side === 'shared' ? 'enemy' : side);
      settle(fx);
      fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: null, bounty: 1250 });
      fx.advance(160);
      assertHeld(fx, key + '=' + value);
    }
  });
}

test('window edition: extremes set together, the widest bar included, still keep every part whole', () => {
  for (const pick of [i => 0, i => 1, i => i % 2, i => (i >> 1) % 2]) {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const controls = net.menu.harness.$.HPColorsV3Settings.controls;
    const settings = { killBountyEnabled: true, pickupTimersEnabled: true, 'enemy.staminaColorEnabled': true, 'enemy.barWidth': 316, 'enemy.barHeight': 72,
      ultimateTimerEnabled: true, ultSize: 48 };
    OFFSETS.forEach((key, index) => {
      const control = controls.find(each => each.key === key && (each.side === 'enemy' || each.side === 'shared'));
      if (!/^bar(Width|Height)$/.test(key) && !/^pulse/.test(key)) settings[control.side === 'shared' ? key : 'enemy.' + key] = control.bounds[pick(index)];
    });
    const ultMax = controls.find(each => each.key === 'ultSize').bounds[1];
    settings.ultSize = Math.min(settings.ultSize, ultMax);
    const fx = bar({ net, settings, prepare: (parts, h) => engineStamina(parts, h) });
    fx.stamina = fx.stage.FindChild('StaminaContainer');
    settle(fx);
    fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: 90, bounty: 1250 });
    fx.advance(160);
    const grow = settings.ultSize / 20;
    const flame = PARTS.ult;
    PARTS.ult = () => { const [x0, y0, x1, y1] = flame(fx), x = (x0 + x1) / 2, y = y0 + 30; return [x - 16 * grow, y - 7.5 - 22.5 * grow, x + 16 * grow, y - 7.5 + 22.5 * grow]; };
    try { assertHeld(fx, 'pick ' + pick.toString()); } finally { PARTS.ult = flame; }
  }
});

// Every slider anywhere in its range, together: each part a setting can move or grow is whole inside the drawn window.
const turnedRect = ([x0, y0, x1, y1], degrees) => {
  const a = (degrees || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, w = hw * c + hh * s, h = hw * s + hh * c;
  return [x - w, y - h, x + w, y + h];
};
const RANDOM_ROWS = ['barWidth', 'barHeight', 'barOutlineThickness', 'nameSize', 'nameTilt', 'hpTextSize', 'hpTextTilt', 'rejuvSize', 'rejuvTilt',
  'killBountySize', 'killBountyTilt', 'ultSize', 'staminaWidth', 'staminaHeight', 'staminaShape', 'accessoryAnchorEnabled', 'ultimateTimerEnabled',
  'barStyle', 'barOutlineEnabled', 'nameAlign', 'hpTextAlign'];
test('PROP window: any combination of settings keeps every part whole, drawn and inside the quad', () => {
  const net = network(), menu = mountMenu(net, { transformScript: WINDOW }), config = latestPublishedConfig(menu.harness);
  const controls = menu.harness.$.HPColorsV3Settings.controls.filter(control => control.side !== 'ally');
  const fx = bar({ net, prepare: (parts, h) => engineStamina(parts, h) });
  fx.stamina = fx.stage.FindChild('StaminaContainer');
  let revision = config.revision + 1000;
  seeded(300, rng => {
    const settings = structuredClone(config.settings), side = settings.side.enemy, shared = settings.shared;
    for (const control of controls) {
      if (!OFFSETS.includes(control.key) && !RANDOM_ROWS.includes(control.key)) continue;
      const values = control.side === 'shared' ? shared : side;
      if (control.type === 'boolean') values[control.key] = rng.chance(0.5);
      else if (control.type === 'enum') values[control.key] = rng.pick(control.options).value;
      else {
        const [low, high] = control.bounds, steps = Math.round((high - low) / control.step);
        values[control.key] = Math.round((low + (rng.chance(0.3) ? rng.pick([0, steps]) : rng.int(steps + 1)) * control.step) * 100) / 100;
      }
    }
    Object.assign(shared, { killBountyEnabled: true, pickupTimersEnabled: true });
    Object.assign(side, { barVisible: true, nameVisible: true, hpTextVisible: true, hpTextFormat: 'number', levelsVisible: true, staminaColorEnabled: true,
      pulseEnabled: false });
    // Any name up to the widest the game lays out, and any number up to five digits of its font.
    const nameWidth = 20 + rng.int(151), rowWidth = (1 + rng.int(3)) * side.hpTextSize;
    fx.measure(fx.name, nameWidth, Math.max(20, side.nameSize * 1.4));
    fx.measure(fx.row, rowWidth, 1.3 * side.hpTextSize);
    net.broadcast(JSON.stringify({ ...config, revision: ++revision, settings }));
    fx.advance(160);
    // Applied at once; the next advance would let the world timers take the sample bounty away again.
    fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: null, bounty: 1250 });
    const window = visible(fx), by = window.marker ? [window.marker.x - window.x0, window.marker.y - window.y0] : [0, 0];
    const edge = side.barOutlineEnabled ? side.barOutlineThickness : 0, sx = side.barWidth / 79, sy = side.barHeight / 18;
    const [bx0, by0, bx1, by1] = BOXES.bar(fx);
    const nameAt = drawnShift(fx.name), nameWeight = { right: 1, center: 0.5, left: 0 }[fx.name.style.horizontalAlign] ?? 0.5;
    const nameHeight = Math.max(20, side.nameSize * 1.4);
    const nameLeft = nameAt ? nameAt[0] + nameWeight * 200 - nameWeight * nameWidth : 100 - nameWidth / 2, nameTop = 45 + (nameAt ? nameAt[1] : 0);
    const rowAt = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
    const rowLeft = rowAt[0] + q * 200 - q * rowWidth;
    const rejuv = shift([147, 68, 147, 68], moved(fx.root.FindChildTraverse('RejuvenatorActive').GetParent())), half = shared.rejuvSize / 2;
    const pill = shared.killBountySize / 17, bounty = moved(fx.stage.FindChild('HPColorsV3BountyAnchor'));
    const grow = shared.ultimateTimerEnabled ? shared.ultSize / 20 : 1;
    const [ux0, uy0, ux1, uy1] = PARTS.ult(fx), ux = (ux0 + ux1) / 2, uy = uy0 + 30;
    const arrow = side.staminaShape === 'arrow', pipWidth = arrow ? 8 * side.staminaWidth / 11 : side.staminaWidth;
    const pipHeight = arrow ? 12 * side.staminaHeight / 4.48 : side.staminaHeight, pips = 4 * (pipWidth + 2);
    const boxes = {
      bar: [bx0 - edge * sx, by0 - edge * sy, bx1 + edge * sx, by1 + edge * sy],
      name: turnedRect([nameLeft, nameTop, nameLeft + nameWidth, nameTop + nameHeight], shared.nameTilt),
      hpText: turnedRect([rowLeft, rowAt[1], rowLeft + rowWidth, rowAt[1] + 1.3 * side.hpTextSize], side.hpTextTilt),
      level: PARTS.level(fx), ult: [ux - 16 * grow, uy - 7.5 - 22.5 * grow, ux + 16 * grow, uy - 7.5 + 22.5 * grow],
      stamina: shift([100 - pips, 30, 100 + pips, 67 + Math.max(0, pipHeight - 12)], moved(fx.stamina)),
      status: PARTS.status(fx), critical: PARTS.critical(fx), assassinate: PARTS.assassinate(fx), unkillable: PARTS.unkillable(fx),
      rejuv: turnedRect([rejuv[0] - half, rejuv[1] - half, rejuv[2] + half, rejuv[3] + half], shared.rejuvTilt),
      bounty: turnedRect([100 + bounty[0] - 40 * pill, bounty[1], 100 + bounty[0] + 40 * pill, bounty[1] + 24 * pill], shared.killBountyTilt),
    };
    for (const [name, [x0, y0, x1, y1]] of Object.entries(boxes)) {
      const where = `${name} ${JSON.stringify([x0, y0, x1, y1].map(Math.round))} of ${JSON.stringify(window)}`;
      assert.ok(x0 >= window.x0 - 1 && y0 >= window.y0 - 1 && x1 <= window.x1 + 1 && y1 <= window.y1 + 1, where + ': outside the window');
      assert.ok(x0 + by[0] >= QUAD.x0 - 1 && y0 + by[1] >= QUAD.y0 - 1 && x1 + by[0] <= QUAD.x1 + 1 && y1 + by[1] <= QUAD.y1 + 1,
        where + ' moved by ' + by + ': outside the quad');
    }
  });
});

// The window is sized for a 70 px wide camp number; the game's is narrower (49 x 33 at full scale, live 2026-12-25).
test('PROP window: a turned camp number narrower than the window assumed stays whole and inside the quad', () => {
  const net = network(), config = latestPublishedConfig(mountMenu(net, { transformScript: WINDOW }).harness);
  const api = bar({ net }).api;
  seeded(400, rng => {
    const settings = structuredClone(config.settings), shared = settings.shared, between = (low, high) => low + rng.int(high - low + 1);
    Object.assign(shared, { neutralEnabled: true, neutralHpPositionEnabled: true, neutralHpOffsetX: between(-200, 200),
      neutralHpOffsetY: between(-210, 210), neutralHpTilt: between(-360, 360), neutralPositionX: between(-200, 200), neutralPositionY: between(-210, 210) });
    const k = rng.pick([0.8, 1]), vw = 49 * k, vh = 33 * k, unit = { k, j: k, x: 100 - 50 * k, y: 65, w: 100 * k, h: 40 * k, vw, vh };
    const box = { x: 0, y: 0, width: 100, height: 40 }, none = { width: 0, height: 0 };
    const geometry = { canvas: { width: 200, height: 210 }, status: box, info: box, stack: box, primary: box, inner: box, name: none, unit };
    const plan = api.plan({ eligible: true, kind: 'npc', side: 'neutral', geometry, row: none, flags: {}, fraction: 0.5, fillCoverage: 0.5,
      laid: true, level: 0, stamina: [], pickups: [] }, settings, null);
    const window = plan.window || { x: 0, y: 0, s: 1, marker: null };
    const [, x, y, tilt] = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0px\) rotateZ\((-?[\d.]+)deg\)/.exec(plan.styles.value.transform).map(Number);
    // The label sits 10 px inside the unit box's right edge; its offset is turned by the tilt, in the unit's scale.
    const by = spin([x * k, y * k], tilt), cx = unit.x + unit.w - 10 * k - vw / 2 + by[0], cy = unit.y + k + vh / 2 + by[1];
    const [x0, y0, x1, y1] = turnedRect([cx - vw / 2, cy - vh / 2, cx + vw / 2, cy + vh / 2], tilt);
    const px = window.marker ? window.marker.x - window.x : 0, py = window.marker ? window.marker.y - window.y : 0;
    const where = JSON.stringify([x0, y0, x1, y1].map(Math.round)) + ' of ' + JSON.stringify(window);
    assert.ok(x0 >= window.x - 1 && y0 >= window.y - 1 && x1 <= window.x + 200 * window.s + 1 && y1 <= window.y + (window.marker ? 206 : 210) * window.s + 1,
      where + ': outside the window');
    assert.ok(x0 + px >= QUAD.x0 - 1 && y0 + py >= QUAD.y0 - 1 && x1 + px <= QUAD.x1 + 1 && y1 + py <= QUAD.y1 + 1, where + ': outside the quad');
  });
});

test('window edition: combat content (status icons, barrier text, critical label, bounty) never changes s, x or y', () => {
  for (const classes of [['player', 'enemy'], ['player', 'friend']]) {
    for (const settings of [{}, { statusScaleFixation: 250, killBountyEnabled: true, 'enemy.barWidth': 316, 'ally.hpPositionY': -90 }]) {
      const fx = bar({ classes, settings });
      const container = statusRow(fx);
      settle(fx);
      const written = () => JSON.stringify([fx.root.style.uiScale, fx.stage.style.marginLeft, fx.stage.style.marginTop, decode(fx)]);
      const first = written();
      for (let step = 1; step <= 9; step++) {
        icons(container, step);
        fx.shield.style.clip = `rect( 0.0%, ${10 * step}%, 100.0%, 0.0%) `;
        fx.value.text = String(99999 - step) + ' +9999';
        fx.measure(fx.row, 28 + 12 * step, 23);
        fx.h.root.classes = step % 2 ? [...classes, 'health_critical', 'ShowCriticalState', 'active_damage'] : [...classes];
        fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: 40 * step, bounty: 1000 * step });
        fx.advance(700);
        assert.equal(written(), first, classes[1] + ' step ' + step);
      }
    }
  }
});

test('a pooled hero overlay handed to a neutral or another kind drops the moved window in its first tick', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    for (const next of [['team_neutral', 'neutral_weak', 'creature', 'enemy'], ['building', 'boss_tier2', 'enemy'], ['enemy', 'CLASS_TROOPER']]) {
      const fx = bar({ window, settings: { 'enemy.hpPositionX': 100, 'enemy.levelOffsetX': -300 } });
      fx.advance(5000);
      const moved = () => window ? decode(fx) !== null : fx.stage.style.marginLeft === '100px';
      assert.equal(moved(), true, 'moved hero');
      fx.h.root.classes = next; // same health, same layers
      fx.advance(160);
      assert.equal(moved(), false, (window ? 'window' : 'shaderless') + ' ' + next.join());
    }
  }
});

test('window edition: unlisted overlays are blanked for one grace at most, not again when their classes change', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 100 }, classes: ['dummy_target'] });
  assert.equal(decode(fx).n, 31);
  for (let time = 100; time <= 500; time += 100) { fx.h.root.classes = time % 200 ? ['dummy_target', 'enemy'] : ['dummy_target', 'spectating']; fx.advance(100); }
  fx.advance(100);
  for (let step = 0; step < 30; step++) {
    fx.h.root.classes = [['dummy_target'], ['dummy_target', 'friend'], ['pickup', 'spectating', 'team1'], []][step % 4];
    fx.advance(400);
    stockWindow(fx, 'step ' + step);
  }
  // Once it has been a classified unit, a later unit whose classes are late gets its own grace.
  fx.h.root.classes = ['player', 'enemy']; fx.advance(1100);
  assert.equal(decode(fx).x, 100);
  fx.h.root.classes = []; fx.advance(160);
  assert.equal(decode(fx).n, 31);
});

test('a moved bar at rest writes no window styles', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 100 } });
  fx.advance(5000);
  const writes = fx.h.operationCounts.styleWrites || 0;
  fx.advance(5000);
  assert.equal(fx.h.operationCounts.styleWrites || 0, writes);
});

test('window edition: hidden and expiring icons do not keep a crowded row small', () => {
  const fx = bar({});
  const container = statusRow(fx), row = fx.stage.FindChild('StatusEffects');
  settle(fx);
  icons(container, 10); fx.advance(1600);
  assert.equal(row.style.preTransformScale2d, '0.6');
  for (const icon of container.Children().slice(7)) icon.visible = false;
  lay(container); fx.advance(1600);
  assert.equal(row.style.preTransformScale2d, '0.857143', 'seven shown');
  for (const icon of container.Children().slice(5)) icon.visible = false;
  lay(container); fx.advance(1600);
  assert.ok(!row.style.preTransformScale2d, 'five shown: full size');
});

const MOVED_UNITS = {
  neutral: { classes: ['team_neutral', 'neutral_weak', 'creature', 'enemy'], on: { neutralEnabled: true }, move: { neutralPositionX: -150, neutralPositionY: 180 } },
  objective: { classes: ['building', 'boss_tier2', 'enemy'], on: { 'enemy.objectiveEnabled': true }, move: { objectivePositionX: -150, objectivePositionY: 180 } },
};
test('a moved unit moves by the picture alone, and a hero taking its overlay drops it within a tick', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    for (const [name, unit] of Object.entries(MOVED_UNITS)) {
      const fx = bar({ window, classes: unit.classes, settings: { ...unit.on, ...unit.move } });
      settle(fx);
      const note = name + (window ? ' window' : ' shaderless');
      assert.equal(fx.root.style.uiScale || '100%', '100%', note);
      assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, note);
      if (window) {
        const drawn = decode(fx);
        assert.deepEqual([drawn.n, drawn.x, drawn.y], [0, -150, 180], note);
        assert.deepEqual([px(fx.stage.style.marginLeft), px(fx.stage.style.marginTop)], [0, 0], note);
      } else assert.deepEqual([fx.stage.style.marginLeft, fx.stage.style.marginTop], ['-150px', '180px'], note);
      fx.h.root.classes = ['player', 'enemy'];
      fx.advance(160);
      if (window) assert.equal(decode(fx), null, note + ' recycled');
      else assert.deepEqual([px(fx.stage.style.marginLeft), px(fx.stage.style.marginTop)], [0, 0], note + ' recycled');
    }
    const off = bar({ window, classes: MOVED_UNITS.neutral.classes, settings: { neutralEnabled: false, ...MOVED_UNITS.neutral.move } });
    settle(off);
    assert.equal(px(off.stage.style.marginLeft), 0);
    if (window) assert.equal(decode(off), null, 'switched off');
  }
});

test('window edition: an overlay that gave up gets its grace again when a hero with late classes takes it', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 100 }, classes: ['dummy_target'] });
  fx.advance(1000);
  stockWindow(fx, 'gave up');
  fx.h.root.classes = ['player']; // a hero whose relation is late
  let hidden = false;
  for (let step = 0; step < 15 && !hidden; step++) { fx.advance(100); hidden = decode(fx)?.n === 31; }
  assert.equal(hidden, true, 'hidden again');
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(1100);
  assert.equal(decode(fx).x, 100);
});

test('window edition: the marker carries both ends of its 10-bit X and Y', () => {
  const fx = bar({});
  const read = (x, y, code) => {
    const colors = fx.api.markerColors({ code, x, y });
    fx.marker.style.visibility = 'visible';
    fx.marker.Children().forEach((block, i) => Object.assign(block.style, { backgroundColor: colors[i],
      width: 2 * (1 + code / 16) + 'px', height: 2 * (1 + code / 16) + 'px',
      marginLeft: (89 + 2 * i) * (1 + code / 16) + 'px', marginTop: 208 * (1 + code / 16) + 'px' }));
    return decode(fx);
  };
  for (const [x, y] of [[-512, -512], [511, 511], [-512, 511], [511, -512], [-300, 420], [500, -210], [0, 0], [-1, -1], [256, -257]]) {
    for (const code of [0, 7, 30]) {
      const got = read(x, y, code);
      assert.deepEqual([got.n, got.x, got.y], [code, x, y], x + ',' + y);
    }
  }
});

test('window edition: the widest bar moves the full way at every position end, with all its badges', () => {
  for (const [x, y] of [[-200, 0], [200, 0], [0, -210], [0, 210], [-200, -210], [200, 210]]) {
    const fx = bar({ settings: { 'enemy.barWidth': 316, 'enemy.barHeight': 22, 'enemy.hpPositionX': x, 'enemy.hpPositionY': y } });
    settle(fx);
    const window = visible(fx), note = x + ',' + y;
    assert.deepEqual([window.marker.x - window.x0, window.marker.y - window.y0], [x, y], note + ': the full move');
    assertShown(fx, ['bar', 'level', 'ult', 'status'], note);
  }
});

// ====== UNIT HP NUMBER ======
// Logical boxes of the number and of every panel above it, from the styles and the frames of world.css.
const UNIT_KINDS = {
  'neutral weak': { classes: ['team_neutral', 'neutral_weak', 'creature', 'enemy'], kind: 'neutral', k: 0.8, gate: { neutralEnabled: true } },
  'neutral strong': { classes: ['team_neutral', 'neutral_strong', 'creature', 'enemy'], kind: 'neutral', k: 1, gate: { neutralEnabled: true } },
  guardian: { classes: ['boss_tier1', 'enemy'], kind: 'objective', k: 1.8, gate: { 'enemy.objectiveEnabled': true } },
  shrine: { classes: ['building', 'CLASS_DESTROYABLE_BUILDING', 'enemy'], kind: 'objective', k: 1.8, gate: { 'enemy.objectiveEnabled': true } },
  'small building': { classes: ['CLASS_DESTROYABLE_BUILDING', 'friend'], kind: 'objective', k: 1, gate: { 'ally.objectiveEnabled': true } },
};
function unitBar({ classes, kind, k, gate }, window, x, y) {
  const fx = bar({ window, classes, settings: { ...gate, [kind + 'HpPositionEnabled']: true, [kind + 'HpOffsetX']: x, [kind + 'HpOffsetY']: y } });
  // UnitStatus as the game lays it (measured): 100 x 40 at its ui-scale, centred, its 65 top margin not scaled; the
  // label 52 x 32.5 of its own css, at 70 % of the unit's scale on bosses and buildings.
  const rect = { x: 100 - 50 * k, y: 65, w: 100 * k, h: 40 * k }, j = k > 1.5 ? 0.7 * k : k;
  for (const [key, at, pad] of [['actualxoffset', rect.x, PAD[0]], ['actualyoffset', rect.y, PAD[1]]]) {
    Object.defineProperty(fx.status, key, { configurable: true, set() {}, get: () => (at + (fx.root.BHasClass('HPColorsV3Window') ? pad : 0)) * 2 });
  }
  Object.assign(fx.status, { actualuiscale_x: 2 * k, actualuiscale_y: 2 * k, actuallayoutwidth: rect.w * 2, actuallayoutheight: rect.h * 2 });
  Object.assign(fx.value, { actualuiscale_x: 2 * j, actualuiscale_y: 2 * j, actuallayoutwidth: 104 * j, actuallayoutheight: 65 * j });
  settle(fx);
  return { fx, rect, j };
}
// The layout rules, measured: a panel's own margins and translate use its parent's scale (the row's margins: 1; the
// label's: the row's k), width, height and padding its own.
function numberBoxes({ fx, rect, j }, k) {
  const row = fx.row.style, framed = fx.root.BHasClass('HPColorsV3Window');
  const frame = framed ? [QUAD.x0, QUAD.y0, QUAD.x1, QUAD.y1] : [0, 0, 200, 210];
  const left = px(row.marginLeft), top = px(row.marginTop), pad = px(row.padding) * k;
  const rowBox = [left, top, left + px(row.width) * k, top + px(row.height) * k];
  const content = [left + pad, top + pad];
  const right = content[0] + rect.w - (k > 1.5 ? 15 : fx.h.root.BHasClass('friend') ? 20 : 10) * k;
  const labelTop = content[1] + (k > 1.5 ? 5 : 1) * k;
  const [dx, dy] = drawnShift(fx.value).map(part => part * k);
  return { rect, frame, row: rowBox, content, label: [right - 52 * j + dx, labelTop + dy, right + dx, labelTop + 32.5 * j + dy] };
}
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
for (const [name, unit] of Object.entries(UNIT_KINDS)) {
  test('a ' + name + ' custom HP number is at its stock place above the bar, and inside the window and every ancestor at each offset end', () => {
    for (const window of STAGED_WINDOW ? [true] : [true, false]) {
      for (const [x, y] of [[0, 0], [-200, 0], [200, 0], [0, -210], [0, 210], [-200, -210], [200, 210], [120, -190], [120, -150]]) {
        const laid = unitBar(unit, window, x, y), { fx } = laid, note = `${name} ${window ? 'window' : 'shaderless'} ${x},${y}`;
        assert.ok(fx.value.GetParent() === fx.row && fx.status.GetParent() === fx.stage, note + ': only the number moves');
        // Paint order: the motion frame comes before the bar in the tree, so it is lifted above it, for units only.
        assert.equal(computed(fx.motion, 'zIndex'), '30', note + ': number above the bar');
        const boxes = numberBoxes(laid, unit.k), { rect } = laid;
        // The row rebuilds the stock UnitStatus box, so offset 0 is the stock place.
        assert.ok(Math.abs(boxes.content[0] - rect.x) < 0.1 && Math.abs(boxes.content[1] - rect.y) < 0.1, note + ': stock place ' + boxes.content);
        if (!x && !y) assert.deepEqual(moved(fx.value), [0, 0], note);
        if (!window) {
          // The default edition keeps the number on the canvas, whatever the slider end.
          assert.ok(boxes.label[0] >= -1 && boxes.label[1] >= -1 && boxes.label[2] <= 201 && boxes.label[3] <= 211,
            note + ': off the canvas ' + boxes.label.map(Math.round));
          continue;
        }
        // The frames between the stage and the row keep their CSS size: nothing inline cuts them back.
        for (const frame of [fx.anchor, fx.anchor.GetParent(), fx.motion]) {
          for (const key of ['width', 'height', 'marginLeft', 'marginTop', 'uiScale']) assert.ok(!frame.style[key], `${note}: ${frame.id} ${key}`);
        }
        const shown = visible(fx);
        assert.ok(boxes.label[0] >= shown.x0 - 1 && boxes.label[1] >= shown.y0 - 1 && boxes.label[2] <= shown.x1 + 1 && boxes.label[3] <= shown.y1 + 1,
          note + ': label ' + boxes.label.map(Math.round) + ' outside the window ' + JSON.stringify(shown));
        for (const [ancestor, box] of [['row', boxes.row], ['frames', boxes.frame]]) assert.ok(overlaps(boxes.label, box), note + ': label outside ' + ancestor);
      }
    }
  });
}

// Live readings of 2026-12-25 (surface px = 2 per css): a building, ui-scale 180 %, tilt -3.
test('the unit number model matches the live readings', () => {
  const k = 1.8, close = (got, want, slack, note) => got.forEach((value, i) => assert.ok(Math.abs(value - want[i]) <= slack, `${note}: ${got} ${want}`));
  const laid = unitBar(UNIT_KINDS.shrine, true, 0, 0), { fx } = laid;
  // The row's rule: margin = stock box origin - padding x k. With the 260 padding of the live pack it read -509,-448
  // when the margins were divided by k, and -916,-806 by the rule.
  const row = pad => [(10 - pad * k) * 2, (65 - pad * k) * 2];
  close(row(260), [-916, -806], 0.1, 'row by the rule');
  close([(10 / k - 260) * 2, (65 / k - 260) * 2], [-509, -448], 0.7, 'row the old way');
  close([px(fx.row.style.marginLeft) * 2, px(fx.row.style.marginTop) * 2], row(px(fx.row.style.padding)), 0.1, 'row');
  // The label at stock: its corner, turned about its centre.
  const [x0, y0, x1, y1] = numberBoxes(laid, k).label, centre = [(x0 + x1) / 2, (y0 + y1) / 2];
  const corner = spin([x0 - centre[0], y0 - centre[1]], -3).map((part, i) => (part + centre[i]) * 2);
  close(corner, [192.9, 151.5], 0.7, 'label corner');
  // Offsets +20,-30 and +120,-190 shifted it by these (css).
  for (const [x, y, want] of [[20, -30, [33.3, -56.4]], [120, -190, [197.4, -352.8]]]) {
    close(spin([x, y], -3).map(part => part * k), want, 1.2, 'shift ' + x + ',' + y);
  }
  const far = unitBar(UNIT_KINDS.shrine, true, 20, -30);
  close(drawnShift(far.fx.value).map(part => part * k), [33.3, -56.4], 1.2, 'written shift');
});

test('window edition: a tilted name with its offset turned is inside the window', () => {
  for (const [align, tilt] of [['left', 30], ['right', -30], ['center', 60]]) {
    const fx = bar({ settings: { 'enemy.nameAlign': align, nameTilt: tilt, 'enemy.nameOffsetX': -150, 'enemy.nameOffsetY': -60 } });
    settle(fx);
    assertShown(fx, ['name'], align + ' ' + tilt);
  }
});

test('the raised motion frame is for units with their own HP number only', () => {
  const hero = bar({ settings: { 'enemy.hpPositionX': 100, neutralHpPositionEnabled: true, objectiveHpPositionEnabled: true } });
  settle(hero);
  assert.equal(hero.root.BHasClass('HPColorsV3UnitNumber'), false);
  assert.notEqual(computed(hero.motion, 'zIndex'), '30');
  const { fx } = unitBar(UNIT_KINDS.guardian, true, 0, 0);
  fx.h.root.classes = ['player', 'enemy'];
  settle(fx);
  assert.equal(fx.root.BHasClass('HPColorsV3UnitNumber'), false, 'recycled to a hero');
});

test('window edition: margins and marker come from one set of whole numbers inside 10 bits, at both ends of every position setting', () => {
  const net = network(); mountMenu(net, { transformScript: WINDOW });
  const fx = bar({ net }), base = net.menu.harness.$.HPColorsV3Settings;
  const bounds = key => base.controls.find(control => control.key === key).bounds;
  const keys = OFFSETS.filter(key => base.controls.some(control => control.key === key));
  const config = () => JSON.parse(JSON.stringify(base.defaults));
  const put = (settings, key, value) => { (key in settings.side.enemy ? settings.side.enemy : settings.shared)[key] = value; };
  const moves = [[0, 0], [-200, -210], [200, 210], [-200, 210], [200, -210], [-2.5, -0.5], [2.5, 0.5]];
  for (const key of keys) {
    for (const value of bounds(key)) {
      for (const [mx, my] of moves) {
        const settings = config();
        Object.assign(settings.side.enemy, { barWidth: 316, barHeight: 22, levelsVisible: true });
        put(settings, key, value);
        if (!/^hpPosition/.test(key)) { settings.side.enemy.hpPositionX = mx; settings.side.enemy.hpPositionY = my; }
        const got = fx.api.windowFor(settings, 'enemy', true), note = `${key} ${value} moved ${mx},${my}`;
        const marker = got.marker || { x: 0, y: 0 };
        for (const number of [got.x, got.y, got.left, got.top, marker.x, marker.y]) assert.ok(Number.isInteger(number), note + ': whole ' + number);
        assert.ok(marker.x >= -512 && marker.x <= 511 && marker.y >= -512 && marker.y <= 511, note + ': ' + marker.x + ',' + marker.y);
        if (got.framed) assert.ok(got.left === -got.x - PAD[0] && got.top === -got.y - PAD[1], note + ': margins from the origin');
        else assert.ok(got.x === 0 && got.y === 0, note);
        // The move is what the marker shows beyond the origin: never more than asked, Math.round of the setting.
        const asked = [Math.round(settings.side.enemy.hpPositionX) || 0, Math.round(settings.side.enemy.hpPositionY) || 0];
        const drawn = [marker.x - got.x, marker.y - got.y];
        for (let axis = 0; axis < 2; axis++) {
          assert.ok(Math.abs(drawn[axis]) <= Math.abs(asked[axis]) && drawn[axis] * asked[axis] >= 0, `${note}: drawn ${drawn} of ${asked}`);
        }
        if (key === 'hpPositionX' && !my) assert.equal(drawn[0], value, note + ': a 316 bar moves the whole way');
        if (key === 'hpPositionY' && !mx) assert.equal(drawn[1], value, note + ': the whole way');
      }
    }
  }
});

// ====== RESTORE PATHS ======
// Cleared with null: proven by releases shipped builds already make, or through their base property (margin, font,
// animation, border, uiScale). Anything else must be restored by writing a value (EXPLICIT_STOCK or the captured inline one).
const NULL_CLEARABLE = ['animationDuration', 'animationName', 'backgroundColor', 'border', 'brightness', 'clip', 'fontFamily', 'fontSize',
  'height', 'marginLeft', 'marginRight', 'marginTop', 'opacity', 'padding', 'preTransformScale2d', 'textShadow', 'transform',
  'transformOrigin', 'uiScaleX', 'uiScaleY', 'visibility', 'washColor', 'width'];
test('every style the renderer leases has a valid restore path', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const all = {};
  for (const control of net.menu.harness.$.HPColorsV3Settings.controls) {
    const last = control.options && control.options[control.options.length - 1];
    const value = control.bounds ? control.bounds[1] : last !== undefined ? last.value ?? last
      : typeof control.default === 'boolean' ? !control.default : /color/i.test(control.key) ? '#123456' : null;
    if (value !== null) all[control.side === 'shared' || !control.side ? control.key : control.side + '.' + control.key] = value;
  }
  Object.assign(all, { enabled: true, neutralEnabled: true, 'enemy.objectiveEnabled': true, 'ally.objectiveEnabled': true,
    'enemy.hpTextVisible': true, 'ally.hpTextVisible': true, 'enemy.hpTextFormat': 'both', 'enemy.barColorEnabled': true,
    'enemy.pulseThreshold': 100, barStyle: 'original' });
  const leased = new Set();
  for (const [classes, extra] of [[['player', 'enemy'], {}], [['player', 'enemy'], { barStyle: 'old', 'enemy.pulseEnabled': false }],
    [['player', 'friend'], {}], [['team_neutral', 'neutral_weak', 'enemy'], {}], [['building', 'boss_tier2', 'enemy'], {}]]) {
    const fx = bar({ classes, settings: { ...all, ...extra } });
    fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: 90, bounty: 1250 });
    settle(fx);
    for (const owner of fx.root.HPColorsV3StockLedger) {
      if (owner.key.startsWith('@')) continue;
      leased.add(owner.key);
      const bountySize = owner.key === 'uiScale' && owner.panel.id === 'HPColorsV3Bounty';
      assert.ok(owner.captured && owner.stock !== '' || bountySize || NULL_CLEARABLE.includes(owner.key),
        `${owner.panel.id} ${owner.key} (${classes.join(' ')}) has no restore path`);
    }
  }
  assert.ok(leased.size > 15 && leased.has('uiScale') && leased.has('padding'), 'the sweep leased styles: ' + leased.size);
});

// A later setting is painted: the overlay is not stuck.
function repaints(fx, kind, note) {
  fx.edit(kind + 'PositionX', 40); settle(fx);
  assert.notEqual(fx.api.status.state, 'dormant', note);
  const marker = decode(fx);
  assert.equal(marker ? marker.x + (fx.root.BHasClass('HPColorsV3Window') ? px(fx.stage.style.marginLeft) + PAD[0] : 0) : px(fx.stage.style.marginLeft), 40, note + ': repainted');
}
const RELEASE_UNITS = {
  'neutral camp': { classes: ['team_neutral', 'neutral_weak', 'creature', 'enemy'], kind: 'neutral', gate: { neutralEnabled: true } },
  building: { classes: ['building', 'boss_tier2', 'enemy'], kind: 'objective', gate: { 'enemy.objectiveEnabled': true } },
};
const overlayState = fx => JSON.stringify([fx.root.style.uiScale || '100%', px(fx.stage.style.marginLeft), px(fx.stage.style.marginTop),
  decode(fx), fx.value.GetParent() === fx.row, fx.root.BHasClass('HPColorsV3Window'), fx.root.BHasClass('HPColorsV3UnitNumber'),
  fx.row.style.uiScale || '100%', ...['width', 'height', 'padding', 'marginTop', 'flowChildren', 'verticalAlign'].map(key => fx.row.style[key] || '')]);
for (const [name, { classes, kind, gate }] of Object.entries(RELEASE_UNITS)) {
  test('a ' + name + ' with its own HP number and position is handed back cleanly', () => {
    const settings = { ...gate, [kind + 'HpPositionEnabled']: true, [kind + 'HpOffsetX']: 120, [kind + 'PositionX']: -90 };
    for (const window of STAGED_WINDOW ? [true] : [true, false]) {
      const make = (changes = {}, as = classes) => { const fx = bar({ window, classes: as, settings: { ...settings, ...changes } }); settle(fx); return fx; };
      const note = name + (window ? ' window' : ' shaderless');
      const off = make();
      assert.equal(off.value.GetParent() === off.row, true, note);
      off.edit(kind + 'HpPositionEnabled', false); settle(off);
      assert.notEqual(off.api.status.state, 'dormant', note + ': option off');
      assert.ok(off.value.GetParent() !== off.row, note + ': number handed back');
      assert.equal(overlayState(off), overlayState(make({ [kind + 'HpPositionEnabled']: false })), note + ': option off');
      repaints(off, kind, note + ': option off');
      const disabled = make();
      disabled.edit('enabled', false); settle(disabled);
      assert.equal(disabled.root.style.uiScale || '100%', '100%', note);
      assert.deepEqual([px(disabled.stage.style.marginLeft), px(disabled.stage.style.marginTop)], [0, 0], note + ': mod off');
      assert.notEqual(disabled.marker.style.visibility, 'visible', note);
      assert.ok(disabled.value.GetParent() !== disabled.row, note);
      assert.equal(disabled.root.HPColorsV3StockLedger.some(owner => owner.owned), false, note + ': nothing left leased');
      disabled.edit('enabled', true); settle(disabled);
      assert.equal(overlayState(disabled), overlayState(make()), note + ': on again');
      const reused = make(), before = overlayState(reused);
      reused.h.root.classes = ['player', 'enemy']; settle(reused);
      assert.notEqual(reused.api.status.state, 'dormant', note + ': hero');
      assert.equal(reused.root.BHasClass('HPColorsV3UnitNumber'), false, note);
      assert.equal(reused.root.style.uiScale || '100%', '100%', note + ': hero scale');
      assert.equal(decode(reused), null, note + ': hero marker');
      assert.deepEqual([px(reused.stage.style.marginLeft), px(reused.stage.style.marginTop)], [0, 0], note + ': hero stage');
      assert.ok(reused.primary.style.transform, note + ': the hero is painted');
      reused.h.root.classes = classes; settle(reused);
      assert.equal(overlayState(reused), before, note + ': and back');
      repaints(reused, kind, note + ': and back');
    }
  });
}

test('a restore that throws still leaves no overlay shifted or scaled', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    for (const settings of [{ 'enemy.hpPositionX': 100, 'enemy.levelOffsetX': -300 }, { neutralEnabled: true, neutralPositionX: -90, neutralHpPositionEnabled: true, neutralHpOffsetX: 120 }]) {
      const hero = 'enemy.hpPositionX' in settings;
      const fx = bar({ window, classes: hero ? ['player', 'enemy'] : RELEASE_UNITS['neutral camp'].classes, settings });
      settle(fx);
      const style = fx.row.style;
      fx.row.style = new Proxy(style, { set(target, key, value) { if (!value) throw new Error('refused ' + String(key)); target[key] = value; return true; } });
      fx.edit('enabled', false); settle(fx);
      const note = (window ? 'window ' : 'shaderless ') + Object.keys(settings)[0];
      assert.equal(fx.root.style.uiScale || '100%', '100%', note);
      assert.deepEqual([px(fx.stage.style.marginLeft), px(fx.stage.style.marginTop)], [0, 0], note);
      assert.notEqual(fx.marker.style.visibility, 'visible', note);
    }
  }
});

// The engine drops a child that lies wholly outside its parent's box, noclip or not (ENGINE.md): one stock-sized frame
// above the bar and a far bar is gone while its badges stay (seen live 2026-12-26, every bar style).
test('window edition: every frame around a hero bar spans the quad, so a bar at its far offsets is drawn', () => {
  for (const barStyle of ['none', 'original', 'old']) for (const [x, y] of [[-200, -210], [200, 210]]) {
    const fx = bar({ settings: { barStyle, 'enemy.barWidth': 200, 'enemy.barOffsetX': x, 'enemy.barOffsetY': y } });
    settle(fx);
    const seen = [];
    for (let frame = fx.primary.GetParent(); frame && frame !== fx.root; frame = frame.GetParent()) {
      seen.push(frame.id);
      assert.deepEqual(['width', 'height', 'horizontalAlign', 'verticalAlign'].map(key => computed(frame, key)), ['1000px', '1030px', 'left', 'top'],
        barStyle + ' ' + x + ' ' + y + ' ' + frame.id);
    }
    assert.ok(seen.includes('UnitHealthbarsContainer') && seen.includes('HPColorsV3MotionFrame'), seen.join());
    // Side padding would push every bar wider than the padded box to the right (seen live 2026-12-26).
    assert.equal(computed(fx.stack, 'padding'), '410px 0px 410px 0px', 'the bars centre on the stock middle');
  }
});

// ====== TILT, OLD ROWS, SIDE CHANGES ======
// Bounding box of a w x h box at (x, y) turned about its own centre.
function turnedBox(x, y, w, h, degrees) {
  const a = degrees * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const hw = (w * c + h * s) / 2, hh = (w * s + h * c) / 2;
  return [x + w / 2 - hw, y + h / 2 - hh, x + w / 2 + hw, y + h / 2 + hh];
}
const TILTED = {
  // Row and name boxes as the fixture lays them (28 x 23, 50 x 16), where the engine draws them.
  row(fx, tilt) {
    const at = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
    return turnedBox(q * 200 - q * 28 + at[0], at[1], 28, 23, tilt);
  },
  name(fx, tilt) {
    const at = drawnShift(fx.name), weight = { right: 1, center: 0.5, left: 0 }[fx.name.style.horizontalAlign];
    return turnedBox(weight * 200 - weight * 50 + at[0], 45 + at[1], 50, 16, tilt);
  },
};
const holds = (fx, box, note) => {
  const shown = visible(fx);
  assert.ok(box[0] >= shown.x0 - 0.6 && box[1] >= shown.y0 - 0.6 && box[2] <= shown.x1 + 0.6 && box[3] <= shown.y1 + 0.6,
    note + ': ' + box.map(Math.round) + ' outside ' + JSON.stringify([shown.x0, shown.y0, shown.x1, shown.y1].map(Math.round)));
};

test('a tilted HP row or name with a large offset is held where the engine draws it, not where the offset points', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    for (const [part, settings, tilt] of [
      ['row', { 'enemy.hpTextFormat': 'both', 'enemy.hpTextOffsetY': 350, 'enemy.hpTextTilt': 180 }, 180],
      ['row', { 'enemy.hpTextFormat': 'percent', 'enemy.hpTextOffsetY': 300, 'enemy.hpTextTilt': 135 }, 135],
      ['name', { 'enemy.nameOffsetX': 200, 'enemy.nameOffsetY': 210, nameTilt: 135 }, 135],
      ['name', { 'enemy.nameOffsetX': -200, 'enemy.nameOffsetY': -210, nameTilt: -100 }, -100],
      ['name', { 'enemy.nameAlign': 'left', 'enemy.nameOffsetY': 150, nameTilt: 90 }, 90],
    ]) {
      const fx = bar({ window, settings });
      settle(fx);
      const note = (window ? 'window ' : 'shaderless ') + part + ' ' + JSON.stringify(settings);
      // The default edition holds the drawn place like an untilted one (turned corners may graze the edge, as ever).
      const box = TILTED[part](fx, window ? tilt : 0);
      if (window) holds(fx, box, note);
      else assert.ok(box[0] >= -0.6 && box[1] >= -0.6 && box[2] <= 200.6 && box[3] <= 210.6, note + ': off the canvas ' + box.map(Math.round));
    }
  }
});

test('a tilted part inside the area keeps the offset it had: the saved look', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    const written = tilt => {
      const fx = bar({ window, settings: { 'enemy.hpTextFormat': 'both', 'enemy.hpTextOffsetX': -20, 'enemy.hpTextOffsetY': 12, 'enemy.hpTextTilt': tilt,
        'enemy.nameOffsetX': 15, 'enemy.nameOffsetY': 20, nameTilt: tilt } });
      settle(fx);
      return [moved(fx.row), moved(fx.name)];
    };
    assert.deepEqual(written(12), written(0), window ? 'window' : 'shaderless');
  }
});

test('window edition: OLD keeps the name inside at every HP row count, without reading the count', () => {
  for (const height of [36, 72]) {
    const fx = bar({ settings: { barStyle: 'old', nameRiseWithPips: true, 'enemy.barHeight': height, 'enemy.nameOffsetY': 210 } });
    settle(fx);
    // No line total is known: the name is not lifted.
    assertShown(fx, ['name'], 'unlifted, height ' + height);
    const shown = visible(fx), rise = 3 * 6 * height / 18;
    assert.ok(shown.y0 <= 45 + 210 - rise + 0.5, 'and lifted by four rows, height ' + height);
  }
});

test('window edition: OLD keeps the anchored badges inside at every HP row count', () => {
  const fx = bar({ settings: { barStyle: 'old', accessoryAnchorEnabled: true, 'enemy.barHeight': 72, 'enemy.levelOffsetY': 200, ultOffsetY: 200 } });
  settle(fx);
  assertShown(fx, ['level', 'ult'], 'unlifted');
});

const flips = [
  ['a moved objective changes to a side that is off', ['building', 'boss_tier2', 'enemy'], ['building', 'boss_tier2', 'friend'],
    { 'enemy.objectiveEnabled': true, 'ally.objectiveEnabled': false, objectivePositionX: -150 }],
  ['a moved objective holds both sides at once', ['building', 'boss_tier2', 'enemy'], ['building', 'boss_tier2', 'enemy', 'friend'],
    { 'enemy.objectiveEnabled': true, objectivePositionX: -150 }],
  // Known delay (ticket 53): a hero holding both tags waits for the one-second class poll.
  ['a moved hero holds both sides at once', ['player', 'enemy'], ['player', 'enemy', 'friend'], { 'enemy.hpPositionX': 100 }, 1100],
];
for (const [name, from, to, settings, wait = 160] of flips) {
  test(name + ': the old place is gone within ' + (wait === 160 ? 'one tick' : 'the class poll'), () => {
    for (const window of STAGED_WINDOW ? [true] : [true, false]) {
      const fx = bar({ window, classes: from, settings });
      fx.advance(5000);
      const at = () => window ? decode(fx) && decode(fx).n !== 31 ? decode(fx).x : 0 : px(fx.stage.style.marginLeft);
      const before = at();
      assert.notEqual(before, 0, 'moved');
      fx.h.root.classes = to;
      fx.advance(wait);
      assert.equal(at(), 0, window ? 'window' : 'shaderless');
      fx.h.root.classes = from; fx.advance(2500);
      assert.equal(at(), before, 'and back');
    }
  });
}

test('an unmoved unit taken by a moved hero is placed within one tick', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    const fx = bar({ window, classes: RELEASE_UNITS['neutral camp'].classes, settings: { neutralEnabled: true, 'enemy.hpPositionX': 100 } });
    fx.advance(5000);
    fx.h.root.classes = ['player', 'enemy'];
    fx.advance(160);
    assert.equal(window ? decode(fx).x : px(fx.stage.style.marginLeft), 100);
  }
});

// ====== DISTANCE FROM THE BAR (tester report, 3.8.0-beta.1) ======
// Bar and icon shared one limit: with the bar at its far left the icon could only move 2 px further.
const FAR = { ultOffsetX: [-333.4, 333.4], ultOffsetY: [-350, 350], levelOffsetX: [-333.4, 333.4], levelOffsetY: [-350, 350] };
test('window edition: an anchored badge gets equally far from the bar wherever the bar is', () => {
  for (const [key, ends] of Object.entries(FAR)) for (const end of ends) {
    const axis = key.endsWith('X') ? 0 : 1, part = key.startsWith('ult') ? 'ult' : 'level', gaps = [];
    const fx = bar({ settings: { 'enemy.barHeight': 23.04, ultSize: 29, 'enemy.levelsVisible': true } });
    fx.edit(key, end);
    for (const at of axis ? [0, -210, -100, 100, 210] : [0, -200, -100, 100, 200]) {
      fx.edit(axis ? 'barOffsetY' : 'barOffsetX', at); settle(fx);
      gaps.push(BOXES[part](fx)[axis] - BOXES.bar(fx)[axis]);
      assertShown(fx, ['bar', part], `${key} ${end}, bar at ${at}`);
    }
    for (const gap of gaps) assert.ok(Math.abs(gap - gaps[0]) < 0.6, `${key} ${end}: the gap changes with the bar: ${gaps.map(value => value.toFixed(1))}`);
  }
});

test('window edition: what hangs on the bar keeps its place for a name pushed the other way', () => {
  const gap = settings => {
    const fx = bar({ settings: { ultOffsetX: -333.4, ...settings } });
    settle(fx); assertShown(fx, ['bar', 'ult', 'name'], JSON.stringify(settings));
    return BOXES.ult(fx)[0] - BOXES.bar(fx)[0];
  };
  const alone = gap({ 'enemy.barOffsetX': -200 });
  assert.ok(Math.abs(gap({ 'enemy.barOffsetX': -200, 'enemy.nameOffsetX': 200 }) - alone) < 0.6);
});

test('window edition: an unanchored badge does not follow the bar\'s reach', () => {
  const fx = bar({ settings: { accessoryAnchorEnabled: false, ultOffsetX: 100 } });
  settle(fx);
  const before = BOXES.ult(fx)[0];
  fx.edit('barOffsetX', -200); settle(fx);
  assert.ok(Math.abs(BOXES.ult(fx)[0] - before) < 0.6, 'it stays where it was');
  assertShown(fx, ['bar', 'ult'], 'unanchored');
});

// ====== PREVIEW CAMERA ======
// Stock places of the sample's parts in canvas css (research/layout_extents.md): status row, level, ultimate, name,
// bar, stamina and the HP number.
const SAMPLE = { hero: [[10, 0, 190, 32], [27, 67, 48, 88], [50, 68, 70, 88], [75, 45, 125, 61], [60, 65, 140, 83], [80, 34, 120, 46], [125, 66, 155, 96]],
  unit: [[28, 8, 149.5, 109]] };
function preview(window) {
  const net = network(), menu = mountMenu(net, { transformScript: window ? WINDOW : undefined });
  const root = menu.harness.contextPanel, find = id => root.FindChildTraverse(id);
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), menu.context);
  const run = () => menu.harness.scheduler.runFor(2000, 10000);
  run();
  const canvas = find('HPColorsPreviewCanvas'), wrapper = canvas.GetParent();
  // Each part's box on the stage: the wrapper's zoom over the canvas margins and its frame padding.
  const onStage = boxes => {
    const zoom = px(wrapper.style.uiScale) / 100 || 1.42, framed = canvas.BHasClass('HPColorsV3Window') ? PAD : [0, 0];
    const x = px(canvas.style.marginLeft) + framed[0], y = px(canvas.style.marginTop) + framed[1];
    return boxes.map(([x0, y0, x1, y1]) => [zoom * (x + x0), zoom * (y + y0), zoom * (x + x1), zoom * (y + y1)]);
  };
  const look = () => JSON.stringify([wrapper.style.uiScale, canvas.style.marginLeft, canvas.style.marginTop]);
  return { menu, run, canvas, wrapper, onStage, look, set: (key, value) => { editMenu(menu, key, value); run(); } };
}
const ENDS = [[-200, 0], [200, 0], [0, -210], [0, 210], [-200, -210], [200, 210], [-80, -100], [0, -100]];

test('window edition preview: every frame around the sample bar reaches past the stock canvas like the world bar\'s', () => {
  for (const barStyle of ['none', 'old']) {
    const view = preview(true);
    for (const [key, value] of [['barStyle', barStyle], ['barWidth', 200], ['barOffsetX', 200], ['barOffsetY', 210]]) view.set(key, value);
    const seen = [];
    for (let frame = view.canvas.FindChildTraverse('HPColorsPreviewBar').GetParent(); frame && frame !== view.wrapper; frame = frame.GetParent()) {
      seen.push(frame.id);
      assert.ok(px(computed(frame, 'width')) >= 600 && computed(frame, 'height') === '1030px', barStyle + ' ' + frame.id + ' ' + computed(frame, 'width'));
    }
    assert.ok(seen.includes('HPColorsPreviewBars'), seen.join());
    assert.equal(computed(view.canvas.FindChildTraverse('HPColorsPreviewBars'), 'padding'), '410px 0px 410px 0px');
  }
});

test('window edition preview: every whole-HP position end keeps the sample in the stage', () => {
  const view = preview(true), stock = view.look();
  for (const [x, y] of ENDS) {
    view.set('hpPositionX', x); view.set('hpPositionY', y);
    for (const box of view.onStage(SAMPLE.hero)) {
      assert.ok(box[0] >= -1 && box[1] >= -1 && box[2] <= 285 && box[3] <= 299, `${x},${y}: ${box.map(Math.round)} leaves the 284 x 298 stage`);
    }
  }
  view.set('hpPositionX', 0); view.set('hpPositionY', 0);
  assert.equal(view.look(), stock, 'the default camera is unchanged');
});

test('window edition preview: unit position ends keep the unit sample in the stage', () => {
  for (const [page, kind] of [['Units', 'neutral'], ['Units', 'objective']]) {
    const view = preview(true), api = view.menu.harness.$.HPColorsV3Preview;
    view.set('neutralEnabled', true);
    api.setPage(page); view.run();
    if (kind === 'objective') { view.menu.harness.contextPanel.FindChildTraverse('HPColorsPreviewKindOptionObjective').events.onactivate(); view.run(); }
    const stock = view.look();
    for (const [x, y] of ENDS) {
      view.set(kind + 'PositionX', x); view.set(kind + 'PositionY', y);
      for (const box of view.onStage(SAMPLE.unit)) {
        assert.ok(box[0] >= -1 && box[1] >= -1 && box[2] <= 285 && box[3] <= 279, `${kind} ${x},${y}: ${box.map(Math.round)} leaves the 284 x 278 stage`);
      }
    }
    view.set(kind + 'PositionX', 0); view.set(kind + 'PositionY', 0);
    assert.equal(view.look(), stock, kind + ': the default camera is unchanged');
  }
});

test('window edition preview: the camera pulls back for a moved bar or icon, so both stay in view, and returns', () => {
  const view = preview(true), stock = view.look(), zoom = () => px(view.wrapper.style.uiScale) || 142;
  const find = id => view.canvas.FindChildTraverse(id), ult = find('HPColorsPreviewUltPanel');
  const parts = () => {
    const x = px(ult.style.marginLeft) + ult.actuallayoutwidth / 2, y = px(ult.style.marginTop) + ult.actuallayoutheight / 2;
    return { bar: BOXES.bar({ primary: find('HPColorsPreviewBar') }), ult: [x - 10, y - 10, x + 10, y + 10] };
  };
  for (const [barX, barY, ultX, ultY] of [[-200, 1.9, -3, 1.1], [-200, 1.9, -333.4, 1.1], [0, 1.9, -333.4, 1.1], [200, 210, 333.4, 350], [0, -210, 7.4, -350]]) {
    for (const [key, value] of [['barOffsetX', barX], ['barOffsetY', barY], ['ultOffsetX', ultX], ['ultOffsetY', ultY]]) view.set(key, value);
    const note = [barX, barY, ultX, ultY].join();
    assert.ok(zoom() < 142, note + ': zoomed out');
    for (const [name, box] of Object.entries(parts())) {
      const [at] = view.onStage([box]);
      assert.ok(at[0] >= -1 && at[1] >= -1 && at[2] <= 285 && at[3] <= 299, `${note}: ${name} ${at.map(Math.round)} leaves the 284 x 298 stage`);
    }
  }
  for (const [key, value] of [['barOffsetX', 0], ['barOffsetY', -3.8], ['ultOffsetX', 7.4], ['ultOffsetY', -2.9]]) view.set(key, value);
  assert.equal(view.look(), stock, 'the default camera is back');
});

// Tester report, 3.8.0-beta.2: past half size the camera also slid, so a bar at -200 looked the same with and without a
// whole HP at -200, and the hero left the picture.
test('window edition preview: the hero stays in the middle and every bar is as far from him as in the game', () => {
  const view = preview(true), hero = view.menu.harness.contextPanel.FindChildTraverse('HPColorsPreviewHeroModel').style, looks = new Map();
  let rest = null; // the unmoved bar, seen and real: the two fixtures lay it at slightly different heights
  for (const wholeX of [0, -200, 200]) for (const barX of [0, -100, -200, 200]) for (const [wholeY, barY] of [[0, -3.8], [-210, 210], [210, -210]]) {
    const moves = { hpPositionX: wholeX, hpPositionY: wholeY, barOffsetX: barX, barOffsetY: barY }, note = JSON.stringify(moves);
    for (const [key, value] of Object.entries(moves)) view.set(key, value);
    const zoom = (px(view.wrapper.style.uiScale) || 142) / 100, box = BOXES.bar({ primary: view.canvas.FindChildTraverse('HPColorsPreviewBar') });
    const [at] = view.onStage([box]), seen = [(at[0] + at[2]) / 2 / zoom - 100 * 1.42 / zoom, (at[1] + at[3]) / 2 / zoom - 105 * 1.42 / zoom];
    if (hero.width) assert.ok(Math.abs(px(hero.marginLeft) + px(hero.width) / 2 - 142 - 0.6 * zoom / 1.42) < 0.2, note + ': the hero left the middle');
    const fx = bar({ settings: Object.fromEntries(Object.entries(moves).map(([key, value]) => ['enemy.' + key, value])) });
    settle(fx);
    const window = visible(fx), by = window.marker ? [window.marker.x - window.x0, window.marker.y - window.y0] : [0, 0], real = BOXES.bar(fx);
    const want = [(real[0] + real[2]) / 2 + by[0] - 100, (real[1] + real[3]) / 2 + by[1] - 105];
    rest = rest || [seen[0] - want[0], seen[1] - want[1]];
    assert.ok(Math.abs(rest[0]) < 0.6 && Math.abs(rest[1]) < 2, 'unmoved: ' + rest);
    assert.ok(Math.abs(seen[0] - want[0] - rest[0]) < 0.6 && Math.abs(seen[1] - want[1] - rest[1]) < 0.6, `${note}: bar ${seen.map(n => n.toFixed(1))} from the hero, in the game ${want.map(n => n.toFixed(1))}`);
    looks.set(note, at.map(Math.round).join());
  }
  assert.notEqual(looks.get(JSON.stringify({ hpPositionX: -200, hpPositionY: 0, barOffsetX: -200, barOffsetY: -3.8 })),
    looks.get(JSON.stringify({ hpPositionX: 0, hpPositionY: 0, barOffsetX: -200, barOffsetY: -3.8 })), 'the two moves together look different from one');
});

test('shaderless preview: a moved hero keeps the 1:1 stage, which is the canvas the game cuts at', { skip: shaderless }, () => {
  const view = preview(false);
  for (const width of [79, 316]) {
    view.set('barWidth', width);
    for (const [x, y] of ENDS) {
      view.set('hpPositionX', x); view.set('hpPositionY', y);
      assert.ok(['', undefined, '142%'].includes(view.wrapper.style.uiScale), `${x},${y}: ${view.wrapper.style.uiScale}`);
      assert.deepEqual([px(view.canvas.style.marginLeft), px(view.canvas.style.marginTop)], [x, y], 'the sample moves against the stage');
    }
  }
});

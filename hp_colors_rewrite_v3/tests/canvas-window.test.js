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
const { frame } = require('../settings/window.json');
const PAD = [-frame.left, -frame.top]; // a window frame's padding
// How far from the stock canvas a unit's number may go (the renderer's UNIT_REACH).
const UNIT_REACH = { x0: -187, y0: -190, x1: 387, y1: 401 };
// The reference: the same renderer with no regions and one window big enough for any layout. It never packs or
// squeezes anything, so where it writes a part, moved by the whole-HP position, is where the settings ask for it.
function oneWindow() {
  let source = enableCanvasWindow(fs.readFileSync(path.join(__dirname, '..', RENDERER), 'utf8'));
  for (const [from, to] of [['side && code ? regionsFor(boxes, turn, fits ? code : HIDDEN_CODE) : null', 'null'],
    ['SCALE_STEPS = 16', 'SCALE_STEPS = 8'], ['WIDEST_CODE = 32', 'WIDEST_CODE = 62']]) {
    assert.equal(source.split(from).length, 2, 'the reference renderer needs: ' + from);
    source = source.replace(from, to);
  }
  return source;
}
const ONE_WINDOW = (relative, source) => relative.endsWith('hp_colors_v3_renderer.js') ? oneWindow() : source;

// Settings are set in the menu before the world bar loads. `reference` adds fx.ref, a bar of the reference renderer on
// the same network: it gets every later edit too.
function bar({ settings = {}, window = true, net = network(), reference = false, ...options } = {}) {
  const transformScript = window ? WINDOW : undefined;
  if (!net.menu) mountMenu(net, { transformScript });
  for (const [key, value] of Object.entries(settings)) {
    if (key.includes('.')) { const [side, name] = key.split('.'); editMenu(net.menu, name, value, side); }
    else editMenu(net.menu, key, value);
  }
  // A unit spawns long after the last edit: the menu answers it at once (it throttles answers to one per 100 ms).
  net.advance(500);
  const fx = overlay(net, transformScript, options);
  if (reference) fx.ref = overlay(net, ONE_WINDOW, options);
  return fx;
}
// `frames` models how a padded window frame moves the measured offset of its child, as the engine does (status, info,
// stack: 0; a hero's bar inside the padded stack: +pad).
function overlay(net, transformScript, options) {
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
// An independent reader of the shader's marker (contract v6), written from the contract's words, not from the renderer:
// four levels a channel, 6 bits a block, low bits red; white and two greys, the head, a check, the body (all horizontal
// layouts: HT 0, W 0, D 0, H 0), ten blocks a region (the last its mode, 0).
function decode(fx) {
  if (fx.marker.style.visibility !== 'visible') return null;
  const blocks = fx.marker.Children().filter((block, i) => i < 21 || block.style.visibility === 'visible');
  const symbols = blocks.map(block => {
    const match = /^rgb\((0|85|170|255), (0|85|170|255), (0|85|170|255)\)$/.exec(block.style.backgroundColor);
    assert.ok(match, 'opaque channels at four levels: ' + block.style.backgroundColor);
    return match[1] / 85 + 4 * match[2] / 85 + 16 * match[3] / 85;
  });
  assert.deepEqual(symbols.slice(0, 3), [63, 42, 21], 'white and the two greys');
  const head = symbols[3] + 64 * symbols[4], count = head % 8 + 1, code = (head >> 3) % 64;
  assert.equal(head >> 9, 1, 'version');
  assert.equal(blocks.length, 11 + 10 * Math.max(1, count), 'no blocks without a region');
  let check = 0;
  for (const symbol of [symbols[3], symbols[4], ...symbols.slice(7)]) check = (check * 5 + symbol + 1) % 4096;
  assert.equal(symbols[5] + 64 * symbols[6], check, 'check');
  assert.deepEqual(symbols.slice(7, 11), [32, 0, 0, 0], 'an empty body');
  const s = code === 63 ? 1 : 1 + code / 16;
  blocks.forEach((block, i) => {
    // Constant canvas px for every scale: the root is scaled by 1/s.
    assert.ok(Math.abs(px(block.style.width) / s - 2) < 1e-5 && Math.abs(px(block.style.height) / s - 2) < 1e-5, 'block size');
    assert.ok(Math.abs(px(block.style.marginLeft) / s - (16 + 2 * i)) < 1e-5 && Math.abs(px(block.style.marginTop) / s - 208) < 1e-5, 'block place');
  });
  const regions = [];
  for (let i = 0; i < count; i++) {
    assert.equal(symbols[20 + 10 * i], 0, 'a region that stays');
    let bits = symbols.slice(11 + 10 * i, 20 + 10 * i).reduce((sum, symbol, k) => sum + BigInt(symbol) * 64n ** BigInt(k), 0n);
    const take = n => { const value = Number(bits % 2n ** BigInt(n)); bits /= 2n ** BigInt(n); return value; };
    const X = take(11) - 1024, Y = take(11) - 1024, k = 1 + take(4) / 16, [x, y, w, h] = [take(7), take(7), take(7), take(7)].map(value => 2 * value);
    assert.ok(w > 0 && h > 0 && x + w <= 200 && y + h <= 206, 'a region inside the canvas, above the marker: ' + [x, y, w, h]);
    for (const other of regions) assert.ok(x + w <= other.x || other.x + other.w <= x || y + h <= other.y || other.y + other.h <= y, 'regions share no canvas');
    regions.push({ X, Y, x, y, w, h, k });
  }
  return { code, s, regions };
}
// What the shader draws: the marker, and `place` from a box in the layout's css to the same box on the screen (canvas css
// of the unmoved bar). The box must lie whole in one region.
function visible(fx) {
  const marker = decode(fx);
  // Without a marker the game shows its own canvas: a part has to be whole in it.
  const stock = (box, note = '') => {
    assert.ok(box[0] >= -0.3 && box[1] >= -0.3 && box[2] <= 200.3 && box[3] <= 210.3, `${note} on the stock canvas: ${box.map(v => v.toFixed(1))}`);
    return box;
  };
  if (!marker) return { marker, s: 1, regions: [], x0: 0, y0: 0, x1: 200, y1: 210, place: stock };
  assert.notEqual(marker.code, 63, 'a classified bar is drawn');
  const { s, regions } = marker, framed = fx.root.BHasClass('HPColorsV3Window');
  const x = framed ? -px(fx.stage.style.marginLeft) - PAD[0] : 0, y = framed ? -px(fx.stage.style.marginTop) - PAD[1] : 0;
  if (marker.code) assert.ok(Math.abs(100 / px(fx.root.style.uiScale) - s) < 1e-4, 'ui-scale is 100/s %');
  else assert.ok(['', '100%', undefined].includes(fx.root.style.uiScale), 'unscaled at s = 1');
  const regionOf = ([x0, y0, x1, y1], note = '') => {
    const at = [(x0 - x) / s, (y0 - y) / s, (x1 - x) / s, (y1 - y) / s];
    const own = regions.filter(r => at[0] >= r.x - 0.3 && at[1] >= r.y - 0.3 && at[2] <= r.x + r.w + 0.3 && at[3] <= r.y + r.h + 0.3);
    assert.equal(own.length, 1, `${note} lies whole in one region: ${at.map(v => v.toFixed(1))} in ${JSON.stringify(regions)}`);
    return [own[0], at];
  };
  const place = (box, note) => {
    const [r, at] = regionOf(box, note);
    return [r.X + (at[0] - r.x) * s * r.k, r.Y + (at[1] - r.y) * s, r.X + (at[2] - r.x) * s * r.k, r.Y + (at[3] - r.y) * s];
  };
  return { marker, s, regions, x0: x, y0: y, x1: x + 200 * s, y1: y + 206 * s, place, regionOf };
}
// The whole-HP position the published settings ask for, in canvas css.
function askedMove(fx, side = 'enemy') {
  const settings = latestPublishedConfig(fx.net.menu.harness).settings.side[side];
  return [Math.round(settings.hpPositionX), Math.round(settings.hpPositionY)];
}
function near(got, want, note, slack = 0.6) {
  assert.ok(got.every((value, i) => Math.abs(value - want[i]) <= slack), `${note}: at ${got.map(v => v.toFixed(1))}, asked ${want.map(v => v.toFixed(1))}`);
}
// How far from the stock canvas a hero part may go (the renderer's REACH).
const REACH = [-780, -760, 834, 800];
// A name or HP number that the reference holds at the reach: in a region it is held at the region's edge instead, which
// the widest text and the shake's room put further out. It may then lie up to 120 px nearer to what the settings ask.
function nearText(got, reference, move, note) {
  for (let i = 0; i < 4; i++) {
    const axis = i % 2, low = reference[axis] <= REACH[axis] + 0.6, high = reference[axis + 2] >= REACH[axis + 2] - 0.6;
    const off = got[i] - reference[i] - move[axis];
    assert.ok(off >= (low ? -120 : -0.6) && off <= (high ? 120 : 0.6),
      `${note}: at ${got.map(v => v.toFixed(1))}, asked ${shift(reference, move).map(v => v.toFixed(1))}`);
  }
}
const nearPart = (name, got, reference, move, note) => name === 'name' || name === 'hpText'
  ? nearText(got, reference, move, note) : near(got, shift(reference, move), note);
// The single window's screen corner: with one region over the whole canvas, the whole-HP position and the window origin.
function corner(fx) {
  const marker = decode(fx);
  assert.equal(marker.regions.length, 1, 'one window');
  return [marker.regions[0].X, marker.regions[0].Y];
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
// Every named part whole in one region, and on the screen where the reference renderer puts it.
function assertShown(fx, names, note, move = askedMove(fx)) {
  const shown = visible(fx);
  for (const name of names) {
    near(shown.place(BOXES[name](fx), `${note}: ${name}`), shift(BOXES[name](fx.ref), move), `${note}: ${name} on the screen`);
  }
}
const bounty = (fx, ultimateAngle = null) => {
  for (const each of [fx, fx.ref]) each?.api.setTimerFacts({ pickupAllowed: true, ultimateAngle, bounty: 1250 });
};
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
  test('window edition: ' + setting + ' at both ends keeps ' + parts.join(', ') + ' whole in one region, where asked', () => {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const [side, key] = setting.includes('.') ? setting.split('.') : ['enemy', setting];
    const row = net.menu.harness.$.HPColorsV3Settings.controls.find(control => control.key === key && (control.side === side || control.side === 'shared'));
    const [low, high] = row.bounds;
    const fx = bar({ net, reference: true, settings: { killBountyEnabled: true, pickupTimersEnabled: true } });
    for (const value of [low, high]) {
      editMenu(net.menu, key, value, side);
      settle(fx);
      bounty(fx);
      fx.advance(160);
      assertShown(fx, parts, setting + '=' + value);
      // A whole-HP move alone is one window moved by the marker: no relayout, the full way.
      if (key.startsWith('hpPosition')) {
        assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, 'no relayout');
        assert.deepEqual(corner(fx), key === 'hpPositionX' ? [value, 0] : [0, value]);
      }
    }
  });
}

test('window edition: a part pushed off the canvas stays at s = 1, in one window while that holds it sharp, else in regions', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  editMenu(net.menu, 'damageShakeEnabled', false);
  const fx = bar({ net, reference: true });
  const seen = new Set();
  // Only the rejuvenator leaves the stock union, to the left: first by less than the canvas has to spare.
  for (let offset = 0; offset >= -200; offset -= 2) {
    editMenu(net.menu, 'rejuvOffsetX', offset);
    settle(fx);
    const marker = decode(fx);
    assertShown(fx, ['bar', 'status', 'rejuv'], 'rejuvenator ' + offset);
    if (!marker) { seen.add('stock'); continue; }
    assert.equal(marker.code, 0, 'sharp at ' + offset);
    if (marker.regions.length > 1) { seen.add('regions'); continue; }
    // s = 1 shifts instead of scaling: the frames move the layout right, the marker draws it back.
    seen.add('shifted');
    assert.ok(marker.regions[0].X < 0 && !seen.has('regions'), 'one window, shifted, at ' + offset);
  }
  assert.deepEqual([...seen], ['stock', 'shifted', 'regions']);
});

test('window edition: health, name widths and stamina never change the window after the first paint', () => {
  const fx = bar({ settings: { rejuvOffsetX: -200, 'enemy.hpPositionX': 40 } });
  const written = () => JSON.stringify([fx.root.style.uiScale, fx.stage.style.marginLeft, fx.stage.style.marginTop, decode(fx)]);
  const first = written();
  assert.ok(decode(fx).regions.length > 1, 'painted at script load');
  for (let step = 0; step < 60; step++) {
    fx.setHealth(100 - step);
    fx.measure(fx.name, 30 + (step * 37) % 140, 16);
    if (step % 7 === 0) fx.h.root.classes = step % 14 ? ['player', 'enemy', 'health_critical'] : ['player', 'enemy', 'active_damage'];
    fx.advance(150);
    assert.equal(written(), first, 'step ' + step);
    assert.equal(fx.root.BHasClass('HPColorsV3Window'), true);
  }
});

test('window edition: random settings are drawn moved by exactly the whole-HP position, in one window or in regions', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const fx = bar({ net, reference: true });
  let seed = 7;
  const next = (low, high) => low + (seed = (seed * 48271) % 2147483647) % (high - low + 1);
  const kinds = new Set();
  for (let round = 0; round < 25; round++) {
    const moveX = next(-200, 200), moveY = next(-210, 210);
    editMenu(net.menu, 'hpPositionX', moveX); editMenu(net.menu, 'hpPositionY', moveY);
    // Every third round the move alone.
    editMenu(net.menu, 'rejuvOffsetX', round % 3 ? next(-200, 200) : 0); editMenu(net.menu, 'rejuvOffsetY', round % 3 ? next(-210, 210) : 0);
    settle(fx);
    kinds.add(Math.min(2, decode(fx)?.regions.length || 0));
    if (!(round % 3)) assert.deepEqual(corner(fx), [moveX, moveY], 'the move alone');
    assertShown(fx, ['bar', 'status', 'rejuv'], `move ${moveX},${moveY}`, [moveX, moveY]);
  }
  assert.ok(kinds.has(1) && kinds.has(2), 'both kinds of layout: ' + [...kinds]);
});

test('window edition: a bar with its classes at load is painted and marked before any scheduled work', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 120 } });
  assert.deepEqual([...corner(fx), decode(fx).code], [120, 0, 0]);
  assert.equal(fx.status.GetParent() === fx.motion, true, 'adopted in the same call');
});

test('window edition: classes arriving late hide the bar (code 63) and are taken over within a fast tick', () => {
  const fx = bar({ settings: { 'enemy.hpPositionX': 120 }, classes: [] });
  assert.equal(decode(fx).code, 63, 'nothing drawn while unclassified');
  fx.advance(250);
  assert.equal(decode(fx).code, 63);
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(100);
  assert.deepEqual([decode(fx).code, corner(fx)[0]], [0, 120]);
});

test('window edition: classes that never arrive give the stock picture after half a second; all-identity settings never hide', () => {
  const hidden = bar({ settings: { 'ally.hpPositionY': 60 }, classes: [] });
  hidden.advance(450);
  assert.equal(decode(hidden).code, 63);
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
  assert.equal(corner(fx)[0], 100);
  fx.h.root.classes = ['player', 'friend'];
  fx.advance(160);
  assert.equal(corner(fx)[0], -100, 'enemy to ally');
  fx.h.root.classes = [];
  fx.advance(160);
  assert.equal(decode(fx).code, 63, 'no old or stock place while unclassified');
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(100);
  assert.equal(corner(fx)[0], 100);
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
    const fx = bar({ settings: { rejuvOffsetX: -200, 'enemy.hpPositionY': 90, 'ally.hpPositionY': 90, 'enemy.barWidth': 316, 'enemy.barHeight': 72,
      'ally.barWidth': 316, 'ally.barHeight': 72 } });
    fx.advance(600);
    assert.ok(decode(fx).regions.length > 1 && decode(fx).code > 0, how);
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
    ['window edition, whole HP moved', true, { 'enemy.hpPositionX': 100, 'ally.hpPositionX': -100 }, fx => corner(fx)[0], 100, -100],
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

test('window edition: the widest bar takes the full whole-HP move, also with the bar itself at the same end', () => {
  const fx = bar({ reference: true, settings: { 'enemy.barWidth': 316, 'enemy.hpPositionY': -210 } });
  settle(fx);
  assertShown(fx, ['bar', 'level', 'ult', 'status'], 'the full move up', [0, -210]);
  for (const x of [-200, 200]) {
    fx.edit('hpPositionX', x); fx.edit('barOffsetX', 0); settle(fx);
    assertShown(fx, ['bar', 'level', 'ult', 'status'], 'x ' + x, [x, -210]);
    const alone = visible(fx).place(BOXES.bar(fx));
    fx.edit('barOffsetX', x); settle(fx);
    near(visible(fx).place(BOXES.bar(fx)), shift(alone, [x, 0]), 'bar and whole HP at ' + x);
    assertShown(fx, ['bar', 'level', 'ult', 'status'], 'bar and whole HP at ' + x, [x, -210]);
  }
});

const UNITS = {
  'neutral camp': { classes: ['team_neutral', 'neutral_strong', 'creature', 'enemy'], kind: 'neutral', gate: { neutralEnabled: true } },
  walker: { classes: ['building', 'boss_tier2', 'enemy'], kind: 'objective', gate: { 'enemy.objectiveEnabled': true } },
};
for (const [unit, { classes, kind, gate }] of Object.entries(UNITS)) {
  test('window edition: a ' + unit + ' keeps its stock bar however far its HP number is moved; only the number moves', () => {
    const fx = bar({ classes, settings: { ...gate, [kind + 'HpPositionEnabled']: true, [kind + 'HpOffsetX']: 120, [kind + 'HpOffsetY']: -190 } });
    settle(fx);
    // The number leaves the stock canvas, so the one window of a unit includes it.
    assert.ok(corner(fx)[1] < 0, 'windowed around the number');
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
  // Six icons of the largest size, 75 px each and 80 high, centred on the canvas, at the row's stock place.
  near(visible(fx).place(shift([100 - 225, 0, 100 + 225, 80], moved(row)), 'status row'), [-125, 0, 325, 80], 'status row');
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
// Every part of PARTS whole in one region: where each is on the screen.
function screens(fx, note) {
  const shown = visible(fx);
  return Object.fromEntries(Object.entries(PARTS).map(([name, box]) => [name, shown.place(box(fx), `${note}: ${name}`)]));
}
const publishedSettings = net => latestPublishedConfig(net.menu.harness).settings;
// What each offset means on the screen: how far it carries which part (canvas css), however the renderer draws it.
function travel(from, to) {
  const s = to.side.enemy, h = to.shared, s0 = from.side.enemy, h0 = from.shared;
  const side = key => s[key] - s0[key], shared = key => h[key] - h0[key];
  // The bar's place carries the number, badges, status row, bounty and moved labels.
  const ox = side('barOffsetX'), oy = side('barOffsetY'), wider = side('barWidth'), taller = side('barHeight');
  // The HP number's own offsets are in stock-bar units: they grow with the bar.
  const text = s.pulseEnabled && s.pulseReadoutModifiers ? 'pulseReadout' : 'hpText';
  const grown = (axis, size, stock) => (s[text + 'Offset' + axis] * s[size] - s0[text + 'Offset' + axis] * s0[size]) / stock;
  // A label keeps its native place until its own offset is set, then hangs on the bar.
  const label = key => h[key + 'OffsetX'] || h[key + 'OffsetY'] ? [s.barOffsetX + h[key + 'OffsetX'], s.barOffsetY + h[key + 'OffsetY']] : [0, 0];
  const shifts = {
    bar: [ox, oy],
    // Badges stay left of the bar: a wider bar's left end is further out.
    level: [ox - wider / 2 + side('levelOffsetX'), oy + side('levelOffsetY')],
    ult: [ox - wider / 2 + shared('ultOffsetX'), oy + shared('ultOffsetY')],
    name: [side('nameOffsetX'), side('nameOffsetY')],
    hpText: [ox + grown('X', 'barWidth', 79), oy + grown('Y', 'barHeight', 18)],
    status: [ox + shared('pickupOffsetX'), oy + shared('pickupOffsetY')],
    stamina: [side('staminaOffsetX'), side('staminaOffsetY')],
    critical: label('critical'), assassinate: label('assassinate'), unkillable: label('unkillable'),
    rejuv: [shared('rejuvOffsetX'), shared('rejuvOffsetY')],
    bounty: [ox + shared('killBountyOffsetX'), oy + taller / 2 + shared('killBountyOffsetY')],
  };
  const move = [side('hpPositionX'), side('hpPositionY')];
  return Object.fromEntries(Object.entries(shifts).map(([name, [x, y]]) => [name, [x + move[0], y + move[1]]]));
}
// Where the settings `to` ask for each part, from where the layout of `from` had it.
function askedScreens(before, from, to) {
  const shifts = travel(from, to);
  return Object.fromEntries(Object.entries(before).map(([name, box]) => {
    const want = shift(box, shifts[name]);
    if (name !== 'bar') return [name, want];
    // The bar is also sized by its settings, about its centre.
    const x = (want[0] + want[2]) / 2, y = (want[1] + want[3]) / 2, w = to.side.enemy.barWidth / 2, h = to.side.enemy.barHeight / 2;
    return [name, [x - w, y - h, x + w, y + h]];
  }));
}
const OFFSETS = ['barOffsetX', 'barOffsetY', 'barWidth', 'barHeight', 'nameOffsetX', 'nameOffsetY', 'hpTextOffsetX', 'hpTextOffsetY',
  'pulseReadoutOffsetX', 'pulseReadoutOffsetY', 'levelOffsetX', 'levelOffsetY', 'ultOffsetX', 'ultOffsetY', 'staminaOffsetX', 'staminaOffsetY',
  'criticalOffsetX', 'criticalOffsetY', 'assassinateOffsetX', 'assassinateOffsetY', 'unkillableOffsetX', 'unkillableOffsetY',
  'rejuvOffsetX', 'rejuvOffsetY', 'pickupOffsetX', 'pickupOffsetY', 'killBountyOffsetX', 'killBountyOffsetY', 'hpPositionX', 'hpPositionY'];
// A hero bar that shows every part of PARTS.
function fullBar({ net = network(), settings = {}, ...options } = {}) {
  const fx = bar({ net, settings: { killBountyEnabled: true, pickupTimersEnabled: true, 'enemy.staminaColorEnabled': true, ...settings },
    prepare: (parts, h) => engineStamina(parts, h), ...options });
  for (const each of [fx, fx.ref]) if (each) each.stamina = each.stage.FindChild('StaminaContainer');
  settle(fx);
  bounty(fx);
  fx.advance(160);
  return fx;
}

test('the offset sweep covers every offset and position setting of a hero bar', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const all = net.menu.harness.$.HPColorsV3Settings.controls.map(control => control.key)
    // A vertical bar's own offsets move nothing while the bar is horizontal: vertical.test.js sweeps them.
    .filter(key => /(Offset|Position)[XY]$/.test(key) && !/^(neutral|objective|vertical)/.test(key));
  assert.deepEqual([...new Set(all)].filter(key => !OFFSETS.includes(key)), []);
});

for (const key of OFFSETS) {
  test('window edition: ' + key + ' at both ends takes its part the whole way, every part whole in one region', () => {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const controls = net.menu.harness.$.HPColorsV3Settings.controls;
    const side = controls.some(control => control.key === key && control.side === 'enemy') ? 'enemy' : 'shared';
    const pulse = key.startsWith('pulseReadout') ? { 'enemy.pulseEnabled': true, 'enemy.pulseReadoutModifiers': true, 'enemy.pulseThreshold': 100 } : {};
    const fx = fullBar({ net, settings: pulse });
    const from = publishedSettings(net), before = screens(fx, 'default');
    const [low, high] = controls.find(control => control.key === key && (control.side === side || control.side === 'shared')).bounds;
    for (const value of [low, high]) {
      editMenu(net.menu, key, value, side === 'shared' ? 'enemy' : side);
      settle(fx);
      bounty(fx);
      fx.advance(160);
      const got = screens(fx, key + '=' + value), want = askedScreens(before, from, publishedSettings(net));
      for (const name of Object.keys(PARTS)) near(got[name], want[name], `${key}=${value}: ${name}`);
    }
  });
}

// Every offset and the whole-HP position at an end at once; `pick(i)` is the end (0 low, 1 high) of the i-th setting.
function atEnds(pick) {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const fx = fullBar({ net }), from = publishedSettings(net), before = screens(fx, 'default');
  const controls = net.menu.harness.$.HPColorsV3Settings.controls;
  OFFSETS.forEach((key, index) => {
    if (/^(bar(Width|Height)$|pulse)/.test(key)) return;
    const control = controls.find(each => each.key === key && (each.side === 'enemy' || each.side === 'shared'));
    editMenu(net.menu, key, control.bounds[pick(index)], 'enemy');
  });
  settle(fx);
  bounty(fx);
  fx.advance(160);
  const settings = publishedSettings(net);
  return { fx, settings, got: screens(fx, 'ends'), want: askedScreens(before, from, settings) };
}
const ENDS_TOGETHER = { 'left and up': () => 0, 'right and down': () => 1, 'x low, y high': i => i % 2, 'mixed': i => (i >> 1) % 2 };
for (const [name, pick] of Object.entries(ENDS_TOGETHER)) {
  test('window edition: every offset and the whole HP at an end together (' + name + ') still take each part the whole way', () => {
    const { got, want, settings } = atEnds(pick), side = settings.side.enemy;
    // RENDERER: with the bar and the HP number both at the right end the number stops at the reach (see the next test).
    const held = side.barOffsetX === 200 && side.hpTextOffsetX === 334;
    for (const part of Object.keys(PARTS)) {
      if (part === 'hpText' && held) assert.ok(Math.abs(got[part][1] - want[part][1]) <= 0.6, name + ': HP number y');
      else near(got[part], want[part], `${name}: ${part}`);
    }
  });
}
test('window edition: the HP number goes the whole way right with the bar at its right end', () => {
  const net = network();
  mountMenu(net, { transformScript: WINDOW });
  const fx = fullBar({ net }), from = publishedSettings(net), before = screens(fx, 'default');
  fx.edit('barOffsetX', 200); fx.edit('hpTextOffsetX', 334);
  settle(fx);
  bounty(fx);
  fx.advance(160);
  near(screens(fx, 'right').hpText, askedScreens(before, from, publishedSettings(net)).hpText, 'HP number');
});

test('window edition: extremes set together, the widest bar included, still keep every part whole and where asked', () => {
  for (const pick of [() => 0, () => 1, i => i % 2, i => (i >> 1) % 2]) {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const controls = net.menu.harness.$.HPColorsV3Settings.controls;
    const settings = { 'enemy.barWidth': 316, 'enemy.barHeight': 72, ultimateTimerEnabled: true };
    OFFSETS.forEach((key, index) => {
      const control = controls.find(each => each.key === key && (each.side === 'enemy' || each.side === 'shared'));
      if (!/^bar(Width|Height)$/.test(key) && !/^pulse/.test(key)) settings[control.side === 'shared' ? key : 'enemy.' + key] = control.bounds[pick(index)];
    });
    settings.ultSize = controls.find(each => each.key === 'ultSize').bounds[1];
    const fx = fullBar({ net, settings, reference: true });
    bounty(fx, 90);
    const grow = settings.ultSize / 20;
    const ult = each => { const [x0, y0, x1] = PARTS.ult(each), x = (x0 + x1) / 2, y = y0 + 30; return [x - 16 * grow, y - 7.5 - 22.5 * grow, x + 16 * grow, y - 7.5 + 22.5 * grow]; };
    const boxes = { ...PARTS, ult }, shown = visible(fx), move = askedMove(fx);
    for (const [name, box] of Object.entries(boxes)) {
      nearPart(name, shown.place(box(fx), 'pick ' + pick + ': ' + name), box(fx.ref), move, 'pick ' + pick + ': ' + name);
    }
  }
});

// Every slider anywhere in its range, together: each part a setting can move or grow is whole in one region.
const turnedRect = ([x0, y0, x1, y1], degrees) => {
  const a = (degrees || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), hw = (x1 - x0) / 2, hh = (y1 - y0) / 2;
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, w = hw * c + hh * s, h = hw * s + hh * c;
  return [x - w, y - h, x + w, y + h];
};
const RANDOM_ROWS = ['barWidth', 'barHeight', 'barOutlineThickness', 'nameSize', 'nameTilt', 'hpTextSize', 'hpTextTilt', 'rejuvSize', 'rejuvTilt',
  'killBountySize', 'killBountyTilt', 'ultSize', 'staminaWidth', 'staminaHeight', 'staminaShape', 'accessoryAnchorEnabled', 'ultimateTimerEnabled',
  'barStyle', 'barOutlineEnabled', 'nameAlign', 'hpTextAlign', 'damageShakeEnabled', 'damageShakeStrength'];
// A random hero layout (offsets, sizes, tilts, shake, whole-HP position, kill bounty), and the widths the game lays out
// for its name (any up to the widest) and its number (up to five digits of its font).
function randomLayout(rng, controls, base) {
  const settings = structuredClone(base), side = settings.side.enemy, shared = settings.shared;
  for (const control of controls) {
    if (control.side === 'ally' || !OFFSETS.includes(control.key) && !RANDOM_ROWS.includes(control.key)) continue;
    const values = control.side === 'shared' ? shared : side;
    if (control.type === 'boolean') values[control.key] = rng.chance(0.5);
    else if (control.type === 'enum') values[control.key] = rng.pick(control.options).value;
    else {
      const [low, high] = control.bounds, steps = Math.round((high - low) / control.step);
      // Offsets rest at their default now and then, so that layouts with few parts apart also appear.
      values[control.key] = rng.chance(0.25) && OFFSETS.includes(control.key) || /^(name|hpText)Tilt$/.test(control.key) && rng.chance(0.5) ? control.default
        : Math.round((low + (rng.chance(0.3) ? rng.pick([0, steps]) : rng.int(steps + 1)) * control.step) * 100) / 100;
    }
  }
  Object.assign(shared, { killBountyEnabled: true, pickupTimersEnabled: true });
  Object.assign(side, { barVisible: true, nameVisible: true, hpTextVisible: true, hpTextFormat: 'number', levelsVisible: true, staminaColorEnabled: true,
    pulseEnabled: false });
  return { settings, nameWidth: 20 + rng.int(151), rowWidth: (1 + rng.int(3)) * side.hpTextSize };
}
// Every part's painted box in the layout's css, at the sizes the settings and the measured texts give it.
function paintedBoxes(fx, { settings, nameWidth, rowWidth }) {
  const side = settings.side.enemy, shared = settings.shared;
  const edge = side.barOutlineEnabled ? side.barOutlineThickness : 0;
  const sx = parseFloat(fx.primary.style.uiScaleX) / 100, sy = parseFloat(fx.primary.style.uiScaleY) / 100;
  const [bx0, by0, bx1, by1] = BOXES.bar(fx);
  const nameAt = drawnShift(fx.name), nameWeight = { right: 1, center: 0.5, left: 0 }[fx.name.style.horizontalAlign] ?? 0.5;
  const nameHeight = Math.max(20, side.nameSize * 1.4);
  const nameLeft = nameAt ? nameAt[0] + nameWeight * 200 - nameWeight * nameWidth : 100 - nameWidth / 2, nameTop = 45 + (nameAt ? nameAt[1] : 0);
  const rowAt = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
  const rowLeft = rowAt[0] + q * 200 - q * rowWidth;
  const rejuv = shift([147, 68, 147, 68], moved(fx.root.FindChildTraverse('RejuvenatorActive').GetParent())), half = shared.rejuvSize / 2;
  const pill = shared.killBountySize / 17, bountyAt = moved(fx.stage.FindChild('HPColorsV3BountyAnchor'));
  const grow = shared.ultimateTimerEnabled ? shared.ultSize / 20 : 1;
  const [ux0, uy0, ux1] = PARTS.ult(fx), ux = (ux0 + ux1) / 2, uy = uy0 + 30;
  const arrow = side.staminaShape === 'arrow', pipWidth = arrow ? 8 * side.staminaWidth / 11 : side.staminaWidth;
  const pipHeight = arrow ? 12 * side.staminaHeight / 4.48 : side.staminaHeight, pips = 4 * (pipWidth + 2);
  return {
    bar: [bx0 - edge * sx, by0 - edge * sy, bx1 + edge * sx, by1 + edge * sy],
    name: turnedRect([nameLeft, nameTop, nameLeft + nameWidth, nameTop + nameHeight], shared.nameTilt),
    hpText: turnedRect([rowLeft, rowAt[1], rowLeft + rowWidth, rowAt[1] + 1.3 * side.hpTextSize], side.hpTextTilt),
    level: PARTS.level(fx), ult: [ux - 16 * grow, uy - 7.5 - 22.5 * grow, ux + 16 * grow, uy - 7.5 + 22.5 * grow],
    stamina: shift([100 - pips, 30, 100 + pips, 67 + Math.max(0, pipHeight - 12)], moved(fx.stamina)),
    status: PARTS.status(fx), critical: PARTS.critical(fx), assassinate: PARTS.assassinate(fx), unkillable: PARTS.unkillable(fx),
    rejuv: turnedRect([rejuv[0] - half, rejuv[1] - half, rejuv[2] + half, rejuv[3] + half], shared.rejuvTilt),
    bounty: turnedRect([100 + bountyAt[0] - 40 * pill, bountyAt[1], 100 + bountyAt[0] + 40 * pill, bountyAt[1] + 24 * pill], shared.killBountyTilt),
  };
}
// One bar (and its reference) that random layouts are published to, past the menu.
function randomBar(reference) {
  const net = network(), menu = mountMenu(net, { transformScript: WINDOW }), config = latestPublishedConfig(menu.harness);
  const controls = menu.harness.$.HPColorsV3Settings.controls;
  const fx = fullBar({ net, reference });
  let revision = config.revision + 1000;
  const show = layout => {
    const side = layout.settings.side.enemy;
    for (const each of [fx, fx.ref]) {
      if (!each) continue;
      each.measure(each.name, layout.nameWidth, Math.max(20, side.nameSize * 1.4));
      each.measure(each.row, layout.rowWidth, 1.3 * side.hpTextSize);
    }
    net.broadcast(JSON.stringify({ ...config, revision: ++revision, settings: layout.settings }));
    fx.advance(160);
    // Applied at once; the next advance would let the world timers take the sample bounty away again.
    bounty(fx);
  };
  return { fx, controls, base: config.settings, show };
}
const tiltedText = (name, settings) => name === 'name' && !!settings.shared.nameTilt || name === 'hpText' && !!settings.side.enemy.hpTextTilt;
test('PROP window: any settings put every part whole in one region, on the screen where asked', () => {
  const { fx, controls, base, show } = randomBar(true);
  const layouts = { one: 0, many: 0, most: 0, shaken: new Set() };
  seeded(300, rng => {
    const layout = randomLayout(rng, controls, base), side = layout.settings.side.enemy;
    show(layout);
    // decode() also checks that regions never share canvas and stay above the marker's rows.
    const shown = visible(fx), move = [Math.round(side.hpPositionX), Math.round(side.hpPositionY)];
    const got = paintedBoxes(fx, layout), want = paintedBoxes(fx.ref, layout);
    for (const name of Object.keys(got)) {
      const note = `${name} at ${JSON.stringify(got[name].map(Math.round))}`, at = shown.place(got[name], note);
      nearPart(name, at, want[name], move, note);
    }
    layouts[shown.regions.length > 1 ? 'many' : 'one']++;
    layouts.most = Math.max(layouts.most, shown.regions.length);
    if (layout.settings.shared.damageShakeEnabled) layouts.shaken.add(layout.settings.shared.damageShakeStrength);
  });
  assert.ok(layouts.many > 200 && layouts.most >= 6 && layouts.shaken.size === 10,
    JSON.stringify({ ...layouts, shaken: [...layouts.shaken] }));
});

// The damage shake turns the motion frame from 0 to -strength degrees about canvas place 100, 85 of the layout.
function swept([x0, y0, x1, y1], strength) {
  const out = [x0, y0, x1, y1];
  for (let step = 0; step <= 40; step++) {
    for (const [x, y] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
      const [dx, dy] = spin([x - 100, y - 85], -strength * step / 40), px = 100 + dx, py = 85 + dy;
      out[0] = Math.min(out[0], px); out[1] = Math.min(out[1], py); out[2] = Math.max(out[2], px); out[3] = Math.max(out[3], py);
    }
  }
  return out;
}
test('window edition: at every shake strength each swinging part stays inside its region for the whole swing', () => {
  const { fx, controls, base, show } = randomBar(false);
  const panels = () => ({ bar: fx.primary, name: fx.name, level: fx.level, ult: fx.ult, hpText: fx.row, status: fx.stage.FindChild('StatusEffects') ||
    fx.motion.FindChildTraverse('StatusEffects'), stamina: fx.stamina, critical: fx.root.FindChildTraverse('CriticalIndicator'),
    rejuv: fx.root.FindChildTraverse('RejuvenatorActive'), bounty: fx.root.FindChildTraverse('HPColorsV3BountyAnchor') });
  const swings = panel => { for (let at = panel; at; at = at.GetParent()) if (at === fx.motion) return true; return false; };
  let trial = 0, regions = 0;
  seeded(200, rng => {
    const layout = randomLayout(rng, controls, base), strength = 1 + trial++ % 10;
    Object.assign(layout.settings.shared, { damageShakeEnabled: true, damageShakeStrength: strength });
    show(layout);
    const shown = visible(fx), boxes = paintedBoxes(fx, layout);
    // The frame really turns about that place.
    const origin = parseFloat(fx.motion.style.transformOrigin.split(' ')[1]) / 100;
    const at = fx.root.BHasClass('HPColorsV3Window') ? origin * (frame.bottom - frame.top) + frame.top : origin * 210;
    assert.ok(Math.abs(at - 85) < 0.01, 'pivot ' + at);
    const turning = Object.entries(panels()).filter(([, panel]) => swings(panel)).map(([name]) => name);
    for (const name of ['bar', 'name', 'level', 'ult', 'hpText']) assert.ok(turning.includes(name), 'in the motion frame: ' + name);
    for (const name of turning) {
      const note = `strength ${strength}: swung ${name}`, still = shown.place(boxes[name], name);
      const all = shown.place(swept(boxes[name], strength), note);
      assert.ok(all[0] <= still[0] + 0.3 && all[1] <= still[1] + 0.3 && all[2] >= still[2] - 0.3 && all[3] >= still[3] - 0.3, note + ': another region');
    }
    if (shown.regions.length > 1) regions++;
  });
  assert.ok(regions > 120, 'layouts in regions: ' + regions);
});

test('window edition: a number held at the reach swings inside its region', () => {
  const fx = bar({ settings: { 'enemy.barWidth': 316, 'enemy.hpTextOffsetX': 334, damageShakeStrength: 10 } });
  settle(fx);
  const [x, y] = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
  const box = [q * 200 - q * 28 + x, y, q * 200 - q * 28 + x + 28, y + 23];
  visible(fx).place(box, 'still');
  visible(fx).place(swept(box, 10), 'swung');
});

test('window edition: the window of a random layout is worked out in under 5 ms on average', () => {
  const { fx, controls, base } = randomBar(false);
  const layouts = [];
  seeded(300, rng => layouts.push(randomLayout(rng, controls, base).settings));
  let many = 0, each = Infinity;
  // The fastest of three passes: one pass is up to twice as slow while the machine does other work.
  for (let pass = 0; pass < 3; pass++) {
    many = 0;
    const start = performance.now();
    for (const settings of layouts) many += (fx.api.windowFor(settings, 'enemy', true).marker?.regions.length > 1);
    each = Math.min(each, (performance.now() - start) / layouts.length);
  }
  assert.ok(many > 200, 'layouts in regions: ' + many);
  assert.ok(each < 5, each.toFixed(2) + ' ms a layout');
});

// Sharpness floors: parts far apart are drawn from regions at the stock resolution.
const SHARP = {
  'bar at -200': { 'enemy.barOffsetX': -200 },
  'bar at -200, ultimate and level at the far left': { 'enemy.barOffsetX': -200, ultOffsetX: -333.4, 'enemy.levelOffsetX': -333.4 },
  'HP number at the left end': { 'enemy.hpTextOffsetX': -334 }, 'HP number at the right end': { 'enemy.hpTextOffsetX': 334 },
  'HP number at the top end': { 'enemy.hpTextOffsetY': -350 }, 'HP number at the bottom end': { 'enemy.hpTextOffsetY': 350 },
  'ultimate at the left end': { ultOffsetX: -333.4 }, 'ultimate at the right end': { ultOffsetX: 333.4 },
  'ultimate at the top end': { ultOffsetY: -350 }, 'ultimate at the bottom end': { ultOffsetY: 350 },
};
// The bar takes the status row along, and that row needs 20 px more for the game's .HideName: one step.
const SHARP_CODE = { 'bar at -200': 1, 'bar at -200, ultimate and level at the far left': 1 };
for (const [name, settings] of Object.entries(SHARP)) {
  const most = SHARP_CODE[name] || 0;
  test('window edition: ' + name + ' is drawn at scale code ' + most, () => {
    const fx = bar({ reference: true, settings });
    settle(fx);
    assert.equal(visible(fx).marker?.code ?? 0, most);
    assertShown(fx, ['bar', 'level', 'ult', 'hpText'], name);
  });
}
test('window edition: the widest and tallest bar, with room to grow at critical health, is scaled by 1.375 at most', () => {
  const fx = bar({ reference: true, settings: { 'enemy.barWidth': 316, 'enemy.barHeight': 72 } });
  settle(fx);
  assert.ok(visible(fx).s <= 1.375, 'scale ' + visible(fx).s);
  assertShown(fx, ['bar', 'level', 'ult', 'name'], 'widest bar');
});

// The order the overlay's own tree and stylesheets paint these panels in: at the first common parent the lower z-index
// first, then the earlier child.
function painted(panels) {
  const chain = panel => { const list = []; for (let at = panel; at; at = at.GetParent()) list.unshift(at); return list; };
  const layer = panel => Number(computed(panel, 'zIndex')) || 0;
  return Object.keys(panels).sort((a, b) => {
    const p = chain(panels[a]), q = chain(panels[b]);
    let i = 0;
    while (p[i] && p[i] === q[i]) i++;
    assert.ok(p[i] && q[i], a + ' and ' + b + ' are not inside each other');
    return layer(p[i]) - layer(q[i]) || p[i].GetParent().Children().indexOf(p[i]) - p[i].GetParent().Children().indexOf(q[i]);
  });
}
test('window edition: the draw order of the parts is the one of the real overlay', () => {
  // The project's own source: the staged scripts a build tests are minified and have lost the name.
  const source = fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8');
  const order = JSON.parse(/var DRAW_ORDER = (\[[^\]]+\]);/.exec(source)[1]);
  const find = (fx, id) => fx.root.FindChildTraverse(id);
  const parts = fx => ({ effects: find(fx, 'StatusEffects'), bar: fx.primary, ult: fx.ult, name: fx.name, stamina: find(fx, 'StaminaContainer'), rejuv: find(fx, 'RejuvenatorActive'),
    critical: find(fx, 'CriticalIndicator'), assassinate: find(fx, 'AssassinateIndicator'), unkillable: find(fx, 'UnkillableIndicator') });
  const enemy = bar({ settings: { killBountyEnabled: true, rejuvOffsetX: -200, criticalOffsetX: 100, assassinateOffsetX: 100, unkillableOffsetX: 100 } });
  bounty(enemy); settle(enemy);
  const own = painted({ ...parts(enemy), level: enemy.level, value: enemy.value, bounty: find(enemy, 'HPColorsV3BountyAnchor') });
  assert.deepEqual(order.filter(part => part !== 'native' && part !== 'pulse'), own, 'an enemy with the mod\'s HP number');
  assert.equal(order.indexOf('pulse'), order.indexOf('value') + 1, 'the pulse place holds the same label');
  // An ally without the mod's number: the game's own label stays where the game has it.
  const ally = bar({ classes: ['player', 'friend'], settings: { 'ally.hpTextVisible': false, rejuvOffsetX: -200 } });
  settle(ally);
  const native = painted({ ...parts(ally), native: ally.value });
  assert.deepEqual(order.filter(part => native.includes(part)), native, 'an ally with the game\'s HP number');
});
test('window edition: the game\'s own HP number of an ally is drawn at its place, whole through the damage shake', () => {
  const box = [56, 62, 142, 100];                          // the label at its stock margins, 66 px from the top and 70 px from the right
  for (const strength of [3, 10]) for (const settings of [{ rejuvOffsetX: -200 }, { 'ally.nameAlign': 'left', rejuvOffsetX: 200 },
    { 'ally.nameOffsetY': -200, criticalOffsetX: 200 }, { rejuvOffsetX: 200, rejuvOffsetY: 200, assassinateOffsetX: -200 }]) {
    const fx = bar({ classes: ['player', 'friend'], settings: { 'ally.hpTextVisible': false, damageShakeEnabled: true, damageShakeStrength: strength, ...settings } });
    settle(fx);
    const shown = visible(fx), note = JSON.stringify(settings) + ' shake ' + strength;
    assert.ok(shown.regions.length > 1, note);
    const packed = shift(box, [70 - px(fx.value.style.marginRight), px(fx.value.style.marginTop) - 66]);
    near(shown.place(packed, note), box, note);
    const home = shown.regionOf(packed, note)[0];
    for (const angle of [-strength, strength]) {           // the motion frame turns about (100, 85)
      const corners = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => spin([packed[i] - 100, packed[j] - 85], angle));
      const xs = corners.map(c => c[0] + 100), ys = corners.map(c => c[1] + 85);
      const turned = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      assert.equal(shown.regionOf(turned, note + ' turned ' + angle)[0], home, note);
    }
  }
});
test('window edition: status icons have 8 px for their strongest pulse where the canvas has room', () => {
  const fx = bar({ settings: { rejuvOffsetX: -200 } });
  settle(fx);
  const [x0, y0, x1, y1] = BOXES.status(fx);
  visible(fx).place([x0 - 7.4, y0 - 7.4, x1 + 7.4, y1 + 7.4], 'nurse leech pulse');
  // A tight layout: at least above the icons, where each of them needs it.
  const tight = bar({ settings: { 'enemy.barOffsetX': -200, ultOffsetX: -333.4 } });
  settle(tight);
  const row = BOXES.status(tight);
  visible(tight).place([row[0], row[1] - 7.4, row[2], row[3]], 'nurse leech pulse above the row');
});
test('window edition: percent text has room for the five digits shown before the health is known', () => {
  const fx = bar({ settings: { 'enemy.hpTextFormat': 'percent', 'enemy.hpTextSize': 32, 'enemy.hpTextOffsetX': -334, 'enemy.hpTextOutline': 0, 'enemy.hpTextTilt': 0 } });
  settle(fx);
  const at = drawnShift(fx.row), q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign], width = 5 * 0.6 * 32;
  visible(fx).place([at[0] + q * (200 - width), at[1], at[0] + q * (200 - width) + width, at[1] + 1.4 * 32], '99999 at size 32');
});
// Back to front; the test above holds this order against the real overlay.
const LAYERS = ['status', 'bar', 'ult', 'level', 'name', 'hpText', 'rejuv', 'critical', 'assassinate', 'unkillable'];
test('window edition: parts that overlap on the screen are stacked as on one canvas, whichever regions hold them', () => {
  let seed = 20261226;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const range = { 'enemy.barOffset': 60, 'enemy.nameOffset': 90, 'enemy.hpTextOffset': 90, 'enemy.levelOffset': 90, ultOffset: 90, rejuvOffset: 90,
    criticalOffset: 90, pickupOffset: 60 };
  let compared = 0;
  for (let step = 0; step < 60; step++) {
    const settings = { rejuvOffsetX: step % 2 ? 200 : -200 };
    for (const [key, most] of Object.entries(range)) if (random() < 0.5) for (const axis of 'XY') settings[key + axis] = Math.round((2 * random() - 1) * most);
    if (step % 5 === 0) Object.assign(settings, { 'enemy.barWidth': 316, 'enemy.barHeight': 72 });
    const fx = bar({ settings });
    settle(fx);
    const shown = visible(fx);
    if (!shown.regions.length) continue;
    const parts = LAYERS.map(name => {
      const box = BOXES[name](fx);
      return { name, region: shown.regions.indexOf(shown.regionOf(box, name)[0]), at: shown.place(box, name) };
    });
    parts.forEach((under, i) => parts.slice(i + 1).forEach(over => {
      const [a, b] = [under.at, over.at];
      // A text panel is up to 2 px taller than its line: only an overlap past the regions' gap of 3 px can show.
      if (under.region === over.region || Math.min(a[2], b[2]) - Math.max(a[0], b[0]) < 3 || Math.min(a[3], b[3]) - Math.max(a[1], b[1]) < 3) return;
      compared++;
      assert.ok(over.region < under.region, `${over.name} over ${under.name}: ${JSON.stringify(settings)}`);
    }));
  }
  assert.ok(compared > 20, 'overlapping parts in different regions: ' + compared);
});
test('window edition: an enemy bar has room to grow by a fifth at critical health', () => {
  for (const settings of [{ rejuvOffsetX: -200 }, { 'enemy.barOffsetX': -200 }, { 'enemy.barOffsetY': -200 }, { 'enemy.barWidth': 316, 'enemy.barHeight': 72 },
    { 'enemy.barOffsetX': 12 }, { 'enemy.barOffsetY': -50 }]) {
    const fx = bar({ settings });
    settle(fx);
    const [x0, y0, x1, y1] = BOXES.bar(fx), dx = (x1 - x0) / 10, dy = (y1 - y0) / 10;
    visible(fx).place([x0 - dx, y0 - dy, x1 + dx, y1 + dy], 'critical bar ' + JSON.stringify(settings));
  }
});
test('at critical health a customized hero bar grows about its own middle, on every canvas, in the world and in the menu preview', () => {
  const outer = new MockPanel('Panel', null, 'carrier'), scale = panel => computed(panel, 'preTransformScale2d');
  for (const [carrier, ids] of [['player enemy', ['HPColorsV3MotionFrame', 'UnitHealthbarsContainer', 'UnitHealthbar']],
    ['HPC3PreviewKindHero HPC3PreviewSideEnemy', ['HPColorsPreviewMotion', 'HPColorsPreviewBars', 'HPColorsPreviewBar']]]) {
    // The mod off (the game's own growth), the stock canvas and a window.
    for (const [state, stack, bar] of [['', '1.2', undefined], ['HPColorsV3Core HPColorsV3Layout', '1', '1.2'], ['HPColorsV3Core HPColorsV3Layout HPColorsV3Window', '1', '1.2']]) {
      const top = new MockPanel('Panel', outer, ''), canvas = new MockPanel('Panel', top, ids[0].includes('Preview') ? 'HPColorsPreviewCanvas' : '');
      for (const name of (carrier + ' health_critical').split(' ')) top.AddClass(name);
      for (const name of ('WindowRoot ShowCriticalState ' + state).trim().split(' ')) canvas.AddClass(name);
      const panels = ids.reduce((list, id) => list.concat(new MockPanel('Panel', list.at(-1) || canvas, id)), []);
      assert.deepEqual([scale(panels[1]), scale(panels[2])], [stack, bar], ids[1] + ' ' + (state || 'mod off'));
    }
  }
});
test('window edition: the status row has room for the 20 px of .HideName', () => {
  for (const settings of [{ rejuvOffsetX: -200 }, { pickupTimersEnabled: true, pickupOffsetY: 180 }, { pickupTimersEnabled: true, pickupOffsetX: -200 }]) {
    const fx = bar({ settings });
    settle(fx);
    visible(fx).place(shift(BOXES.status(fx), [0, 20]), 'row without a name ' + JSON.stringify(settings));
  }
});
const SPLIT = { 'enemy.barOffsetX': -200, rejuvOffsetX: 200 };
test('window edition: a marker that lost blocks is written again', () => {
  const fx = bar({ settings: SPLIT });
  settle(fx);
  const before = decode(fx);
  assert.ok(before.regions.length > 1);
  fx.marker.Children().at(-1).DeleteAsync(0);
  fx.advance(1700);
  assert.deepEqual(decode(fx), before);
});
test('window edition: a block that cannot be made gives the game\'s own bar, never parts without their marker, and a later tick makes it', () => {
  const fx = bar({ settings: {} });
  settle(fx);
  const make = fx.h.$.CreatePanel;
  let failed = 0;
  fx.h.$.CreatePanel = (...args) => {
    if (args[1] === fx.marker) { failed++; throw new Error('no panel'); }
    return make(...args);
  };
  for (const [key, value] of Object.entries(SPLIT)) fx.edit(key.replace('enemy.', ''), value);
  fx.advance(600);
  assert.ok(failed > 0, 'the marker needed blocks');
  assert.notEqual(fx.marker.style.visibility, 'visible', 'no marker without its blocks');
  assert.ok(['', undefined, '100%'].includes(fx.root.style.uiScale), 'no scale without its marker');
  assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, 'no frames without the marker');
  assert.ok(['', undefined, null, 'none'].includes(fx.primary.style.transform), 'the bar is not at a packed place: ' + fx.primary.style.transform);
  fx.h.$.CreatePanel = make;
  fx.advance(1700);
  assert.ok(decode(fx).regions.length > 1);
});

test('window edition: a one-region marker whose blocks cannot be made leaves the parts unmoved', () => {
  const fx = bar({ settings: {} });
  settle(fx);
  const make = fx.h.$.CreatePanel;
  let failed = 0;
  fx.h.$.CreatePanel = (...args) => {
    if (args[1] === fx.marker) { failed++; throw new Error('no panel'); }
    return make(...args);
  };
  fx.edit('barOffsetY', -100);
  fx.advance(600);
  assert.ok(failed > 0, 'the marker needed blocks');
  assert.notEqual(fx.marker.style.visibility, 'visible', 'no marker without its blocks');
  assert.equal(fx.root.BHasClass('HPColorsV3Window'), false, 'no frames without the marker');
  assert.ok(['', undefined, null, 'none'].includes(fx.primary.style.transform), 'the bar is not at a packed place: ' + fx.primary.style.transform);
  fx.h.$.CreatePanel = make;
  fx.advance(1700);
  assert.equal(decode(fx).regions.length, 1);
  assert.ok(fx.root.BHasClass('HPColorsV3Window'), 'one framed window');
});

test('window edition: a change to only the other side\'s movement reaches an overlay reused for that side, both ways', () => {
  const fx = bar();
  settle(fx);
  const blanked = () => {
    let seen = false;
    for (let time = 0; time < 1500; time += 50) { fx.advance(50); seen = decode(fx)?.code === 63 || seen; }
    return seen;
  };
  const reuse = classes => { fx.h.root.classes = classes; settle(fx); };
  // The ally side starts to move while this overlay shows an enemy that does not.
  fx.edit('hpPositionY', 40, 'ally'); fx.advance(200);
  fx.h.root.classes = [];
  assert.equal(blanked(), true, 'an overlay without classes is hidden: one side moves');
  reuse(['player', 'friend']);
  assert.deepEqual(corner(fx), [0, 40]);
  // And stops again while the overlay shows an enemy.
  reuse(['player', 'enemy']);
  assert.equal(decode(fx), null);
  fx.edit('hpPositionY', 0, 'ally'); fx.advance(200);
  fx.h.root.classes = [];
  assert.equal(blanked(), false, 'nothing to hide: no side moves');
  reuse(['player', 'friend']);
  assert.equal(decode(fx), null);
});

// Everything a region layout touches on the game's own panels: place in the tree and inline styles.
const UNSET = { marginLeft: '0px', marginTop: '0px', uiScale: '100%', transform: 'none', preTransformScale2d: '1, 1' };
function nativeState(fx) {
  const find = id => fx.root.FindChildTraverse(id);
  const panels = { root: fx.root, stage: fx.stage, motion: fx.motion, bar: fx.primary, name: fx.name, level: fx.level, ult: fx.ult, value: fx.value,
    row: fx.row, stamina: fx.stamina, status: find('StatusEffects'), rejuv: find('RejuvenatorActive'), critical: find('CriticalIndicator'),
    assassinate: find('AssassinateIndicator'), unkillable: find('UnkillableIndicator') };
  return Object.fromEntries(Object.entries(panels).map(([name, panel]) => [name, {
    parent: panel.GetParent() && (panel.GetParent().id || panel.GetParent().paneltype),
    styles: Object.entries(panel.style).filter(([key, value]) => value !== null && value !== undefined && value !== '' && value !== UNSET[key] &&
      !(name === 'name' && /^(horizontal|text)Align$/.test(key) && value === 'center'))
      .map(([key, value]) => key + ': ' + value).sort(),
  }]));
}
const APART = { rejuvOffsetX: -200, rejuvOffsetY: -210, ultOffsetX: 333.4, 'enemy.levelOffsetY': 350, 'enemy.nameOffsetX': -200, 'enemy.nameOffsetY': 210,
  'enemy.staminaOffsetX': 200, 'enemy.staminaOffsetY': -210, criticalOffsetX: -200, assassinateOffsetY: 210, unkillableOffsetX: 200, 'enemy.barOffsetY': -210 };
test('window edition: from many regions to few or none, the extra marker blocks collapse and every native part is restored', () => {
  const rest = Object.fromEntries(Object.keys(APART).map(key => [key, key === 'enemy.barOffsetY' ? -3.8 : /ult|level/.test(key) ? key.endsWith('X') ? 7.4 : -2.9 : 0]));
  const make = settings => fullBar({ settings: { 'enemy.staminaColorEnabled': false, ...settings } });
  const fx = make(APART);
  const set = changes => {
    for (const [key, value] of Object.entries(changes)) fx.edit(key.replace('enemy.', ''), value);
    settle(fx); bounty(fx); fx.advance(160);
  };
  const lit = () => fx.marker.Children().filter(block => block.style.visibility !== 'collapse').length;
  const many = decode(fx).regions.length;
  assert.ok(many >= 6 && lit() === 11 + 10 * many, `many regions: ${many}, ${lit()} blocks`);
  // Few: only the rejuvenator stays away.
  set({ ...rest, rejuvOffsetX: -200 });
  const few = decode(fx).regions.length;
  assert.ok(few > 1 && few < many, 'few regions: ' + few);
  assert.equal(lit(), 11 + 10 * few, 'extra blocks collapsed');
  assert.ok(fx.marker.Children().length >= 11 + 10 * many, 'the blocks are kept');
  // None: everything back to default.
  set({ rejuvOffsetX: 0 });
  assert.equal(decode(fx), null, 'no marker');
  assert.deepEqual(nativeState(fx), nativeState(make({})), 'as a bar that never had regions');
  // Straight from many regions to one window (a whole-HP move) and to the mod switched off.
  set(APART);
  set({ ...rest, 'enemy.hpPositionX': 60 });
  assert.equal(decode(fx).regions.length, 1);
  assert.equal(lit(), 21, 'one region has its 21 blocks');
  assert.deepEqual(nativeState(fx), nativeState(make({ 'enemy.hpPositionX': 60 })), 'moved, as a bar that never had regions');
  set(APART);
  fx.edit('enabled', false); settle(fx);
  assert.equal(fx.marker.style.visibility, 'collapse');
  const off = make(APART);
  off.edit('enabled', false); settle(off);
  assert.deepEqual(nativeState(fx), nativeState(off), 'mod off');
  assert.equal(fx.root.HPColorsV3StockLedger.some(owner => owner.owned), false, 'nothing left leased');
});

// The window is sized for a 70 px wide camp number; the game's is narrower (49 x 33 at full scale, live 2026-12-25).
test('PROP window: a turned camp number narrower than the window assumed stays whole in its window, where asked', () => {
  const net = network(), config = latestPublishedConfig(mountMenu(net, { transformScript: WINDOW }).harness);
  const api = bar({ net }).api;
  let exact = 0;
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
    const at = (offX, offY) => {
      const by = spin([offX * k, offY * k], tilt), cx = unit.x + unit.w - 10 * k - vw / 2 + by[0], cy = unit.y + k + vh / 2 + by[1];
      return turnedRect([cx - vw / 2, cy - vh / 2, cx + vw / 2, cy + vh / 2], tilt);
    };
    const [x0, y0, x1, y1] = at(x, y), want = at(shared.neutralHpOffsetX, shared.neutralHpOffsetY);
    const where = JSON.stringify([x0, y0, x1, y1].map(Math.round)) + ' of ' + JSON.stringify(window);
    // A unit has one window over the whole canvas: on the screen it is the layout moved by the whole-HP position.
    if (window.marker) assert.equal(JSON.stringify(window.marker.regions), JSON.stringify([[window.x + shared.neutralPositionX, window.y + shared.neutralPositionY, 0, 0, 200, 206, 0]]), where);
    else assert.deepEqual([shared.neutralPositionX, shared.neutralPositionY], [0, 0], where + ': moved without a marker');
    assert.ok(x0 >= window.x - 1 && y0 >= window.y - 1 && x1 <= window.x + 200 * window.s + 1 && y1 <= window.y + (window.marker ? 206 : 210) * window.s + 1,
      where + ': outside the window');
    assert.ok(x0 >= UNIT_REACH.x0 - 1 && y0 >= UNIT_REACH.y0 - 1 && x1 <= UNIT_REACH.x1 + 1 && y1 <= UNIT_REACH.y1 + 1, where + ': outside the reach');
    // Within the reach the number is where the offsets ask: exactly, or (the window is sized for a wider number, whose
    // turned box is centred elsewhere) held at the window's edge, at most 16 px short.
    if (want[0] >= UNIT_REACH.x0 && want[1] >= UNIT_REACH.y0 && want[2] <= UNIT_REACH.x1 && want[3] <= UNIT_REACH.y1) {
      if (x === shared.neutralHpOffsetX && y === shared.neutralHpOffsetY) exact++;
      else assert.ok(Math.hypot(x0 - want[0], y0 - want[1]) <= 16 && (Math.abs(x0 - window.x) < 0.6 || Math.abs(y0 - window.y) < 0.6 ||
        Math.abs(x1 - window.x - 200 * window.s) < 0.6 || Math.abs(y1 - window.y - (window.marker ? 206 : 210) * window.s) < 0.6), where + ': not where asked ' + want.map(Math.round));
    }
  });
  assert.ok(exact > 200, 'numbers exactly where asked: ' + exact);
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
  assert.equal(decode(fx).code, 63);
  for (let time = 100; time <= 500; time += 100) { fx.h.root.classes = time % 200 ? ['dummy_target', 'enemy'] : ['dummy_target', 'spectating']; fx.advance(100); }
  fx.advance(100);
  for (let step = 0; step < 30; step++) {
    fx.h.root.classes = [['dummy_target'], ['dummy_target', 'friend'], ['pickup', 'spectating', 'team1'], []][step % 4];
    fx.advance(400);
    stockWindow(fx, 'step ' + step);
  }
  // Once it has been a classified unit, a later unit whose classes are late gets its own grace.
  fx.h.root.classes = ['player', 'enemy']; fx.advance(1100);
  assert.equal(corner(fx)[0], 100);
  fx.h.root.classes = []; fx.advance(160);
  assert.equal(decode(fx).code, 63);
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
        assert.equal(drawn.code, 0, note);
        assert.deepEqual(corner(fx), [-150, 180], note);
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
  for (let step = 0; step < 15 && !hidden; step++) { fx.advance(100); hidden = decode(fx)?.code === 63; }
  assert.equal(hidden, true, 'hidden again');
  fx.h.root.classes = ['player', 'enemy'];
  fx.advance(1100);
  assert.equal(corner(fx)[0], 100);
});

test('window edition: the marker carries every screen corner, stretch, canvas rectangle, region count and code', () => {
  const fx = bar({});
  const read = (code, regions) => {
    const colors = fx.api.markerColors({ code, regions }), s = code === 63 ? 1 : 1 + code / 16;
    while (fx.marker.GetChildCount() < colors.length) new MockPanel('Panel', fx.marker, '');
    fx.marker.style.visibility = 'visible';
    fx.marker.Children().forEach((block, i) => Object.assign(block.style, i < colors.length ? { visibility: 'visible', backgroundColor: colors[i],
      width: 2 * s + 'px', height: 2 * s + 'px', marginLeft: (16 + 2 * i) * s + 'px', marginTop: 208 * s + 'px' } : { visibility: 'collapse' }));
    return decode(fx);
  };
  const ends = [-1024, -781, -1, 0, 1, 512, 1000, 1023];
  for (let count = 1; count <= 8; count++) {
    for (const [round, code] of [0, 1, 16, 32, 63].entries()) {
      // One region over the whole canvas, else two columns of four rows that together reach its last row.
      const regions = Array.from({ length: count }, (_, i) => {
        const [x, y, w, h] = count === 1 ? [0, 0, 200, 206] : [100 * (i % 2), [0, 2, 104, 204][i >> 1], 100, [2, 102, 100, 2][i >> 1]];
        return [ends[(i + round) % 8], ends[(i + round * 3 + 5) % 8], x, y, w, h, (i * 5 + round * 7) % 16];
      });
      const got = read(code, regions);
      assert.deepEqual([got.code, got.regions.map(r => [r.X, r.Y, r.x, r.y, r.w, r.h, Math.round((r.k - 1) * 16)])], [code, regions], count + ' regions, code ' + code);
    }
  }
});

test('window edition: the widest bar moves the full way at every position end, with all its badges', () => {
  for (const [x, y] of [[-200, 0], [200, 0], [0, -210], [0, 210], [-200, -210], [200, 210]]) {
    const fx = bar({ reference: true, settings: { 'enemy.barWidth': 316, 'enemy.barHeight': 22, 'enemy.hpPositionX': x, 'enemy.hpPositionY': y } });
    settle(fx);
    assertShown(fx, ['bar', 'level', 'ult', 'status'], x + ',' + y, [x, y]);
  }
});

// Found by fuzzing: each region's screen corner is an 11-bit field (-1024..1023). The damage shake's room above a part
// at the top of the reach, plus the whole-HP move up, goes past it; the field wraps and that region is drawn off screen.
test('window edition: the shake room and the whole-HP move together stay inside the marker\'s screen range', () => {
  const fx = bar({ settings: { damageShakeStrength: 10, 'enemy.hpPositionY': -210, 'enemy.barHeight': 72, 'enemy.barOffsetY': -210, 'enemy.hpTextOffsetY': -163 } });
  settle(fx);
  const asked = fx.api.windowFor(publishedSettings(fx.net), 'enemy', true).marker.regions;
  assert.deepEqual(decode(fx).regions.map(r => [r.X, r.Y]), Array.from(asked, r => [r[0], r[1]]), 'the marker says what the renderer meant');
});

// ====== THE HP NUMBER'S SECOND PLACE ======
// While HP is low the number may move to its own pulse offsets. Found in review: both places counted as one part, so a far
// pulse offset fitted no region and the last-resort window left the whole bar out.
const PULSING = { 'enemy.pulseEnabled': true, 'enemy.pulseReadout': true, 'enemy.pulseReadoutModifiers': true };
test('window edition: a far pulse number keeps the bar and both of its places whole and sharp', () => {
  for (const [name, code, settings] of [
    ['default bar, far left', 0, { pulseReadoutOffsetX: -334 }], ['default bar, far right', 0, { pulseReadoutOffsetX: 334 }],
    ['tall bar, far up', 0, { 'enemy.barHeight': 72, pulseReadoutOffsetY: -350 }],
    ['widest bar at its right end', 5, { 'enemy.barWidth': 316, 'enemy.barOffsetX': 200, pulseReadoutOffsetX: -334 }],
  ]) {
    const fx = bar({ reference: true, settings: { ...PULSING, ...settings } });
    for (const health of [100, 10]) {
      for (const each of [fx, fx.ref]) each.setHealth(health);
      settle(fx); settle(fx.ref); fx.advance(1200);
      const shown = visible(fx), move = askedMove(fx);
      assert.ok(shown.marker.code <= code, `${name}: scale code ${shown.marker.code}`);
      near(shown.place(BOXES.bar(fx), name), shift(BOXES.bar(fx.ref), move), `${name} at ${health} % HP: bar`);
      nearText(shown.place(BOXES.hpText(fx), name), BOXES.hpText(fx.ref), move, `${name} at ${health} % HP: number`);
    }
  }
});
test('window edition: any pulse, tilt and size settings keep the bar whole', () => {
  const { fx, controls, base, show } = randomBar(false);
  const rows = controls.filter(control => /^pulseReadout(Offset[XY]|Size|Tilt)$/.test(control.key));
  assert.ok(rows.length >= 3, 'pulse rows ' + rows.map(row => row.key));
  seeded(150, rng => {
    const layout = randomLayout(rng, controls, base), { enemy } = layout.settings.side;
    Object.assign(enemy, { pulseEnabled: true, pulseReadout: true, pulseReadoutModifiers: true, hpTextFormat: rng.pick(['number', 'both', 'percent']) });
    for (const row of rows) (row.side === 'shared' ? layout.settings.shared : enemy)[row.key] = rng.pick([row.bounds[0], row.bounds[1], Math.round((row.bounds[0] + row.bounds[1]) / 2)]);
    show(layout);
    visible(fx).place(BOXES.bar(fx), 'bar');
  });
});
test('window edition: a layout that fits no window at all still shows the whole bar', { skip: shaderless }, () => {
  const off = 'side && code ? regionsFor(boxes, turn, fits ? code : HIDDEN_CODE) : null';
  const noRegions = (relative, source) => {
    const text = WINDOW ? WINDOW(relative, source) : source;
    return relative.endsWith('hp_colors_v3_renderer.js') ? text.replace(off, 'null') : text;
  };
  for (const [barX, ultX] of [[200, -333.4], [-200, 333.4]]) for (const barY of [-210, 210]) {
    const net = network();
    mountMenu(net, { transformScript: WINDOW });
    const settings = { 'enemy.barOffsetX': barX, 'enemy.barOffsetY': barY, ultOffsetX: ultX, 'enemy.nameOffsetY': -barY, 'enemy.hpPositionX': barX };
    const fx = bar({ net, settings, transformScript: noRegions });
    settle(fx);
    assert.equal(visible(fx).regions.length, 1, 'one window');
    visible(fx).place(BOXES.bar(fx), 'bar');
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
  const frames = framed ? [frame.left, frame.top, frame.right, frame.bottom] : [0, 0, 200, 210];
  const left = px(row.marginLeft), top = px(row.marginTop), pad = px(row.padding) * k;
  const rowBox = [left, top, left + px(row.width) * k, top + px(row.height) * k];
  const content = [left + pad, top + pad];
  const right = content[0] + rect.w - (k > 1.5 ? 15 : fx.h.root.BHasClass('friend') ? 20 : 10) * k;
  const labelTop = content[1] + (k > 1.5 ? 5 : 1) * k;
  const [dx, dy] = drawnShift(fx.value).map(part => part * k);
  return { rect, frame: frames, row: rowBox, content, label: [right - 52 * j + dx, labelTop + dy, right + dx, labelTop + 32.5 * j + dy] };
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
        // Whole in the one window, and on the screen at its own place: no whole-HP position here.
        near(visible(fx).place(boxes.label, note + ': label'), boxes.label, note + ': label on the screen');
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

test('window edition: a tilted name with its offset turned is whole in one region', () => {
  for (const [align, tilt] of [['left', 30], ['right', -30], ['center', 60]]) {
    const fx = bar({ settings: { 'enemy.nameAlign': align, nameTilt: tilt, 'enemy.nameOffsetX': -150, 'enemy.nameOffsetY': -60 } });
    settle(fx);
    visible(fx).place(BOXES.name(fx), align + ' ' + tilt);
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

test('window edition: margins and marker are whole numbers, and the whole-HP position moves every region by exactly that much', () => {
  const net = network(); mountMenu(net, { transformScript: WINDOW });
  const fx = bar({ net }), base = net.menu.harness.$.HPColorsV3Settings;
  const bounds = key => base.controls.find(control => control.key === key).bounds;
  const keys = OFFSETS.filter(key => base.controls.some(control => control.key === key));
  const config = () => JSON.parse(JSON.stringify(base.defaults));
  const put = (settings, key, value) => { (key in settings.side.enemy ? settings.side.enemy : settings.shared)[key] = value; };
  const moves = [[-200, -210], [200, 210], [-200, 210], [200, -210], [-2.5, -0.5], [2.5, 0.5]];
  // Every region on the screen, from a window as the renderer gives it.
  const regions = got => got.marker ? got.marker.regions : [[0, 0, 0, 0, 200, 206, 0]];
  let many = 0;
  for (const key of keys) {
    if (/^hpPosition/.test(key)) continue;
    for (const value of bounds(key)) {
      for (const wide of [false, true]) {
        const settings = config();
        Object.assign(settings.side.enemy, wide ? { barWidth: 316, barHeight: 22 } : {}, { levelsVisible: true });
        put(settings, key, value);
        const still = fx.api.windowFor(settings, 'enemy', true);
        for (const [mx, my] of moves) {
          Object.assign(settings.side.enemy, { hpPositionX: mx, hpPositionY: my });
          const got = fx.api.windowFor(settings, 'enemy', true), note = `${key} ${value} moved ${mx},${my}`, asked = [Math.round(mx), Math.round(my)];
          for (const number of [got.x, got.y, got.left, got.top, ...got.marker.regions.flat()]) assert.ok(Number.isInteger(number), note + ': whole ' + number);
          if (got.framed) assert.ok(got.left === -got.x - PAD[0] && got.top === -got.y - PAD[1], note + ': margins from the origin');
          else assert.ok(got.x === 0 && got.y === 0, note);
          for (const [X, Y, x, y, w, h] of got.marker.regions) {
            assert.ok(X >= -1024 && X <= 1023 && Y >= -1024 && Y <= 1023, note + ': screen corner ' + X + ',' + Y);
            assert.ok([x, y, w, h].every(v => v % 2 === 0) && x >= 0 && y >= 0 && x + w <= 200 && y + h <= 206, note + ': canvas ' + [x, y, w, h]);
          }
          // The move is what the marker shows: never cut.
          assert.equal(JSON.stringify(got.marker.regions), JSON.stringify(regions(still).map(([X, Y, ...rest]) => [X + asked[0], Y + asked[1], ...rest])), note);
          if (got.marker.regions.length > 1) many++;
        }
      }
    }
  }
  assert.ok(many > 100, 'layouts in regions: ' + many);
});

// ====== RESTORE PATHS ======
// Cleared with null: proven by releases shipped builds already make, or through their base property (margin, font,
// animation, border, uiScale). Anything else must be restored by writing a value (EXPLICIT_STOCK or the captured inline one).
const NULL_CLEARABLE = ['animationDuration', 'animationName', 'backgroundColor', 'border', 'brightness', 'clip', 'fontFamily', 'fontSize',
  // position and preTransformRotate2d (beta 18): null like transform; the release in the game is still to be seen.
  'height', 'marginLeft', 'marginRight', 'marginTop', 'opacity', 'padding', 'position', 'preTransformRotate2d', 'preTransformScale2d', 'textShadow', 'transform',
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
  assert.equal(marker ? marker.regions[0].X + (fx.root.BHasClass('HPColorsV3Window') ? px(fx.stage.style.marginLeft) + PAD[0] : 0) : px(fx.stage.style.marginLeft), 40, note + ': repainted');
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
test('window edition: every frame around a hero bar spans the window frame, so a bar at its far offsets is drawn', () => {
  for (const barStyle of ['none', 'original', 'old']) for (const [x, y] of [[-200, -210], [200, 210]]) {
    const fx = bar({ settings: { barStyle, 'enemy.barWidth': 200, 'enemy.barOffsetX': x, 'enemy.barOffsetY': y } });
    settle(fx);
    const seen = [];
    for (let panel = fx.primary.GetParent(); panel && panel !== fx.root; panel = panel.GetParent()) {
      seen.push(panel.id);
      assert.deepEqual(['width', 'height', 'horizontalAlign', 'verticalAlign'].map(key => computed(panel, key)), ['1800px', '1810px', 'left', 'top'],
        barStyle + ' ' + x + ' ' + y + ' ' + panel.id);
    }
    assert.ok(seen.includes('UnitHealthbarsContainer') && seen.includes('HPColorsV3MotionFrame'), seen.join());
    // Side padding would push every bar wider than the padded box to the right (seen live 2026-12-26).
    assert.equal(computed(fx.stack, 'padding'), '800px 0px 800px 0px', 'the bars centre on the stock middle');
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
// The drawn corner of a tilted part, in the layout's css, is its untilted offset turned about its stock place.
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
      if (window) visible(fx).place(box, note);
      else assert.ok(box[0] >= -0.6 && box[1] >= -0.6 && box[2] <= 200.6 && box[3] <= 210.6, note + ': off the canvas ' + box.map(Math.round));
    }
  }
});

test('a tilted part inside the area keeps the offset it had: the saved look', () => {
  for (const window of STAGED_WINDOW ? [true] : [true, false]) {
    const make = tilt => {
      const fx = bar({ window, settings: { 'enemy.hpTextFormat': 'both', 'enemy.hpTextOffsetX': -20, 'enemy.hpTextOffsetY': 12, 'enemy.hpTextTilt': tilt,
        'enemy.nameOffsetX': 15, 'enemy.nameOffsetY': 20, nameTilt: tilt } });
      settle(fx);
      return fx;
    };
    if (!window) {
      const written = tilt => { const fx = make(tilt); return [moved(fx.row), moved(fx.name)]; };
      assert.deepEqual(written(12), written(0), 'shaderless');
      continue;
    }
    // In regions the written offsets differ per layout; the saved look is the place on the screen: the tilt turns the
    // offset about the part's stock place (row: the canvas corner of its align side; name: its stock top centre).
    const spots = fx => {
      const q = { right: 1, center: 0.5, left: 0 }[fx.row.style.horizontalAlign];
      const spot = (panel, [ox, oy]) => { const [x, y] = drawnShift(panel); return visible(fx).place([ox + x, oy + y, ox + x, oy + y], 'anchor').slice(0, 2); };
      return [[[q * 200, 0], spot(fx.row, [q * 200, 0])], [[100, 45], spot(fx.name, [100, 45])]];
    };
    const level = spots(make(0)), tilted = spots(make(12));
    level.forEach(([[ox, oy], [x, y]], i) => {
      const [dx, dy] = spin([x - ox, y - oy], 12);
      near(tilted[i][1], [ox + dx, oy + dy], ['row', 'name'][i]);
    });
  }
});

// RENDERER: the plan holds a tilted text's UNTURNED anchor inside the drawn area before turning it, so a large offset
// lands short. Regions make the area tight: 5 degrees with offset X 200 is 5 px off, 180 degrees with X -45 23 px.
for (const [name, settings, offset, tilt] of [['name, 5 degrees', { nameTilt: 5, 'enemy.nameOffsetX': 200 }, [200, 0], 5],
  ['name, 180 degrees', { nameTilt: 180, 'enemy.nameOffsetX': -45 }, [-45, 0], 180]]) {
  test('window edition: a tilted text is drawn at its offset turned (' + name + ')', () => {
    const fx = bar({ settings });
    settle(fx);
    const [x, y] = drawnShift(fx.name), [dx, dy] = spin(offset, tilt);
    near(visible(fx).place([100 + x, 45 + y, 100 + x, 45 + y], 'anchor').slice(0, 2), [100 + dx, 45 + dy], name);
  });
}
// RENDERER: the part box of a tilted number is the turned box of the longest text about ITS centre; a real, shorter
// number turns about another point, falls outside and is held at its region's edge.
for (const [tilt, offset] of [[45, -100], [90, -100]]) {
  test('window edition: a number tilted ' + tilt + ' degrees is drawn in regions where one window draws it', () => {
    const fx = bar({ reference: true, settings: { 'enemy.hpTextTilt': tilt, 'enemy.hpTextOffsetX': offset } });
    settle(fx);
    assertShown(fx, ['hpText'], 'tilt ' + tilt);
  });
}
test('window edition: a tilted percent HP number is drawn at its offset turned', () => {
  const at = (tilt, offset) => {
    const fx = bar({ settings: { 'enemy.hpTextFormat': 'percent', 'enemy.hpTextTilt': tilt, 'enemy.hpTextOffsetX': offset } });
    settle(fx);
    const [x, y] = drawnShift(fx.row);
    return visible(fx).place([200 + x, y, 200 + x, y], 'anchor').slice(0, 2);
  };
  const [x, y] = at(0, -200), [dx, dy] = spin([x - 200, y], 180);
  near(at(180, -200), [200 + dx, dy], 'HP number');
});

test('window edition: OLD keeps the name inside at every HP row count, without reading the count', () => {
  for (const height of [36, 72]) {
    const fx = bar({ reference: true, settings: { barStyle: 'old', nameRiseWithPips: true, 'enemy.barHeight': height, 'enemy.nameOffsetY': 210 } });
    settle(fx);
    // No line total is known: the name is not lifted.
    assertShown(fx, ['name'], 'unlifted, height ' + height);
    // And where four rows would lift it: whole in the same region.
    const rise = 3 * 6 * height / 18;
    visible(fx).place(shift(BOXES.name(fx), [0, -rise]), 'lifted by four rows, height ' + height);
  }
});

test('window edition: OLD keeps the anchored badges inside at every HP row count', () => {
  const fx = bar({ reference: true, settings: { barStyle: 'old', accessoryAnchorEnabled: true, 'enemy.barHeight': 72, 'enemy.levelOffsetY': 200, ultOffsetY: 200 } });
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
      const at = () => window ? decode(fx) && decode(fx).code !== 63 ? corner(fx)[0] : 0 : px(fx.stage.style.marginLeft);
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
    assert.equal(window ? corner(fx)[0] : px(fx.stage.style.marginLeft), 100);
  }
});

// ====== DISTANCE FROM THE BAR (tester report, 3.8.0-beta.1) ======
// Bar and icon shared one limit: with the bar at its far left the icon could only move 2 px further.
const FAR = { ultOffsetX: [-333.4, 333.4], ultOffsetY: [-350, 350], levelOffsetX: [-333.4, 333.4], levelOffsetY: [-350, 350] };
test('window edition: an anchored badge gets equally far from the bar wherever the bar is', () => {
  for (const [key, ends] of Object.entries(FAR)) for (const end of ends) {
    const axis = key.endsWith('X') ? 0 : 1, part = key.startsWith('ult') ? 'ult' : 'level', gaps = [];
    const fx = bar({ reference: true, settings: { 'enemy.barHeight': 23.04, ultSize: 29, 'enemy.levelsVisible': true } });
    fx.edit(key, end);
    for (const at of axis ? [0, -210, -100, 100, 210] : [0, -200, -100, 100, 200]) {
      fx.edit(axis ? 'barOffsetY' : 'barOffsetX', at); settle(fx);
      gaps.push(visible(fx).place(BOXES[part](fx), part)[axis] - visible(fx).place(BOXES.bar(fx), 'bar')[axis]);
      assertShown(fx, ['bar', part], `${key} ${end}, bar at ${at}`);
    }
    for (const gap of gaps) assert.ok(Math.abs(gap - gaps[0]) < 0.6, `${key} ${end}: the gap changes with the bar: ${gaps.map(value => value.toFixed(1))}`);
  }
});

test('window edition: what hangs on the bar keeps its place for a name pushed the other way', () => {
  const gap = settings => {
    const fx = bar({ reference: true, settings: { ultOffsetX: -333.4, ...settings } });
    settle(fx); assertShown(fx, ['bar', 'ult', 'name'], JSON.stringify(settings));
    return visible(fx).place(BOXES.ult(fx))[0] - visible(fx).place(BOXES.bar(fx))[0];
  };
  const alone = gap({ 'enemy.barOffsetX': -200 });
  assert.ok(Math.abs(gap({ 'enemy.barOffsetX': -200, 'enemy.nameOffsetX': 200 }) - alone) < 0.6);
});

test('window edition: an unanchored badge does not follow the bar\'s reach', () => {
  const fx = bar({ reference: true, settings: { accessoryAnchorEnabled: false, ultOffsetX: 100 } });
  settle(fx);
  const before = visible(fx).place(BOXES.ult(fx))[0];
  fx.edit('barOffsetX', -200); settle(fx);
  assert.ok(Math.abs(visible(fx).place(BOXES.ult(fx))[0] - before) < 0.6, 'it stays where it was');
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
      assert.ok(px(computed(frame, 'width')) >= 600 && computed(frame, 'height') === '1810px', barStyle + ' ' + frame.id + ' ' + computed(frame, 'width'));
    }
    assert.ok(seen.includes('HPColorsPreviewBars'), seen.join());
    assert.equal(computed(view.canvas.FindChildTraverse('HPColorsPreviewBars'), 'padding'), '800px 0px 800px 0px');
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
    const real = visible(fx).place(BOXES.bar(fx), note);
    const want = [(real[0] + real[2]) / 2 - 100, (real[1] + real[3]) / 2 - 105];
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

'use strict';
// PROP (window edition): wherever the settings put the parts of a hero bar, each is drawn whole and where it belongs, in
// the overlay's order, with its room. Past bugs: icon pulse cut, an ally's own number off its place, wrong draw order, the
// critical bar off its place, one limit for bar and ultimate, a tilted name or HP row off the canvas (default edition),
// a far bar cut by a stock-sized frame, outline and disc cut by a turned panel, the kill-streak flame off its badge.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, network, mountMenu, engineStamina, engineLines } = require('./renderer-fixture');
const { latestPublishedConfig, sourceRoot } = require('./boot-layout');
const { computed, painted } = require('./style-cascade');
const { decode } = require('./marker-fixture');
const { randomValue } = require('./property-fixture');
const { random, seeds } = require('./seeded');
const { windowRenderer } = require('./boot-layout');
const { frame } = require('../settings/window.json');

const SOURCE = fs.readFileSync(path.join(sourceRoot, 'panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'), WINDOW = windowRenderer();
const WINDOW_EDITION = (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? WINDOW : text;
const DEFAULT_EDITION = (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? SOURCE : text;

// A world hero bar; fx.show(changes) publishes the stock settings with changes ('enemy.key', or a shared 'key').
function world(classes = ['player', 'enemy'], edition = WINDOW_EDITION) {
  const net = network(), menu = mountMenu(net, { transformScript: edition }), published = latestPublishedConfig(menu.harness);
  const fx = fixture({ network: net, transformScript: edition, classes, prepare: engineStamina });
  // A window frame's padding moves the measured offset of its child, as the engine does.
  for (const [key, pad] of [['actualxoffset', -frame.left], ['actualyoffset', -frame.top]]) {
    const padding = () => fx.root.BHasClass('HPColorsV3Window') ? pad * 2 : 0;
    let base = fx.status[key], bare = fx.primary[key];
    Object.defineProperty(fx.primary, key, { configurable: true, set: value => { bare = value; }, get: () => bare + (fx.status.GetParent() === fx.stage ? 0 : padding()) });
    Object.defineProperty(fx.status, key, { configurable: true, set: value => { base = value; }, get: () => base + (fx.status.GetParent() === fx.stage ? padding() : 0) });
  }
  fx.controls = menu.harness.$.HPColorsV3Settings.controls;
  let revision = published.revision + 1000;
  fx.show = changes => {
    const settings = structuredClone(published.settings);
    for (const [key, value] of Object.entries(changes)) {
      const [name, side] = key.split('.').reverse();
      (side ? settings.side[side] : settings.shared)[name] = value;
    }
    net.broadcast(JSON.stringify({ ...published, revision: ++revision, settings }));
    fx.advance(160);
    assert.equal(fx.api.status.revision, revision, 'the settings were taken: ' + JSON.stringify(changes));
    fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: null, bounty: 1250 });
  };
  fx.advance(1700);
  return fx;
}
// Each key with chance `share`, at any value its menu row allows.
function draw(r, fx, keys, share) {
  const changes = {};
  for (const key of keys) {
    if (!r.chance(share)) continue;
    const [name, side = 'shared'] = key.split('.').reverse();
    const row = fx.controls.find(control => control.key === name && control.side === side);
    assert.ok(row, key);
    changes[key] = randomValue(r.int, row);
  }
  return changes;
}

const symbol = color => { const [red, green, blue] = color.match(/\d+/g).map(Number); return red / 85 | green / 85 << 2 | blue / 85 << 4; };
// The marker as the shader reads it, with each region's stretch and the scale code.
function marker(fx) {
  const block = fx.root.FindChild('HPColorsV3CanvasMarker');
  if (!block || block.style.visibility !== 'visible') return null;
  const colors = block.Children().filter((child, i) => i < 21 || child.style.visibility === 'visible').map(child => child.style.backgroundColor);
  const seen = decode(colors), at = i => symbol(colors[i]);
  seen.code = (at(3) | at(4) << 6) >> 3 & 63;
  seen.regions.forEach((region, i) => {
    let bits = 0;
    for (let k = 4; k >= 0; k--) bits = bits * 64 + at(11 + 10 * i + k);
    region.k = 1 + (Math.floor(bits / 2 ** 22) & 15) / 16;
  });
  return seen;
}
const px = value => parseFloat(value || '0');
// Where a box of the layout is on the screen, and in which region it lies whole (the first is drawn on top).
function screen(fx, box) {
  const seen = marker(fx);
  if (!seen) return box[0] >= -0.3 && box[1] >= -0.3 && box[2] <= 200.3 && box[3] <= 210.3 ? { at: box, region: 0 } : null;
  assert.notEqual(seen.code, 63, 'a classified bar is drawn');
  const s = 1 + seen.code / 16, framed = fx.root.BHasClass('HPColorsV3Window');
  const x = framed ? frame.left - px(fx.stage.style.marginLeft) : 0, y = framed ? frame.top - px(fx.stage.style.marginTop) : 0;
  const at = [(box[0] - x) / s, (box[1] - y) / s, (box[2] - x) / s, (box[3] - y) / s];
  const own = seen.regions.map((region, i) => [region, i]).filter(([g]) => at[0] >= g.x - 0.3 && at[1] >= g.y - 0.3 && at[2] <= g.x + g.w + 0.3 && at[3] <= g.y + g.h + 0.3);
  if (own.length !== 1) return null;
  const [g, index] = own[0];
  return { region: index, at: [g.X + (at[0] - g.x) * s * g.k, g.Y + (at[1] - g.y) * s, g.X + (at[2] - g.x) * s * g.k, g.Y + (at[3] - g.y) * s] };
}
function whole(fx, box, note) {
  const found = screen(fx, box);
  assert.ok(found, `${note}: ${box.map(v => v.toFixed(1))} is not whole in one region of ${JSON.stringify(marker(fx)?.regions)}`);
  return found;
}
const moved = panel => { const found = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(panel.style.transform || ''); return found ? [Number(found[1]), Number(found[2])] : [0, 0]; };
const shift = ([x0, y0, x1, y1], [x, y]) => [x0 + x, y0 + y, x1 + x, y1 + y];
const spin = ([x, y], degrees) => { const a = degrees * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
const near = (got, want) => got.every((value, i) => Math.abs(value - want[i]) <= 0.6);
const WEIGHT = { right: 1, center: 0.5, left: 0 };
// Where the engine draws a turned panel's translation.
const drawn = panel => spin(moved(panel), Number(/rotateZ\((-?[\d.]+)deg\)/.exec(panel.style.transform || '')?.[1] || 0));
function label(fx, name, box) {
  const native = fx.root.FindChildTraverse(name + 'Indicator');
  return native.GetParent() === fx.stage ? box : shift(box, moved(native.GetParent()));
}
// Where the painted styles put each part, in layout css, from the stock sizes of the game's overlay.
const BOXES = {
  status: fx => shift([10, 0, 190, 32], moved(fx.root.FindChildTraverse('StatusEffects'))),
  bar(fx) {
    const sx = parseFloat(fx.primary.style.uiScaleX || '100') / 100, sy = parseFloat(fx.primary.style.uiScaleY || '100') / 100, [x, y] = moved(fx.primary);
    return [106.5 - 39.5 * sx + x, 65 + y, 106.5 + 39.5 * sx + x, 65 + 18 * sy + y];
  },
  ult(fx) {
    const x = fx.ult.style.marginLeft ? px(fx.ult.style.marginLeft) : 50, y = fx.ult.style.marginLeft ? px(fx.ult.style.marginTop) : 68;
    return [x, y, x + 20, y + 20];
  },
  level: fx => [px(fx.level.style.marginLeft), px(fx.level.style.marginTop), px(fx.level.style.marginLeft) + 21, px(fx.level.style.marginTop) + 21],
  name(fx) { const [x, y] = drawn(fx.name), left = x + WEIGHT[fx.name.style.horizontalAlign] * 150; return [left, 45 + y, left + 50, 61 + y]; },
  hpText(fx) { const [x, y] = drawn(fx.row), left = x + WEIGHT[fx.row.style.horizontalAlign] * 172; return [left, y, left + 28, y + 23]; },
  rejuv: fx => shift([135, 56, 159, 80], moved(fx.root.FindChildTraverse('RejuvenatorActive').GetParent())),
  critical: fx => label(fx, 'Critical', [42, 80, 118, 107]),
  assassinate: fx => label(fx, 'Assassinate', [60, 86, 130, 108]),
  unkillable: fx => label(fx, 'Unkillable', [75, 72, 145, 95]),
  // The game's own HP number of an ally, at its stock margins: 66 px from the top, 70 px from the right.
  native: fx => fx.value.style.marginRight ? shift([56, 62, 142, 100], [70 - px(fx.value.style.marginRight), px(fx.value.style.marginTop) - 66]) : [56, 62, 142, 100],
};

test('PROP window: status icons have room for their pulse, all round when their row is lifted clear, above even on a full canvas', () => {
  const PULSE = 7.4; // the strongest pulse of a 30 px icon (1.3 x 1.15) passes its row by this much
  const fx = world();
  const row = note => {
    const [x0, y0, x1, y1] = BOXES.status(fx);
    whole(fx, [x0, y0, x1, y1], note);
    return { above: !!screen(fx, [x0, y0 - PULSE, x1, y1]), around: !!screen(fx, [x0 - PULSE, y0 - PULSE, x1 + PULSE, y1]) };
  };
  const MANY = ['enemy.barOffsetX', 'enemy.barOffsetY', 'enemy.barWidth', 'enemy.barHeight', 'enemy.nameOffsetX', 'enemy.nameOffsetY', 'enemy.hpTextOffsetX',
    'enemy.hpTextOffsetY', 'ultOffsetX', 'ultOffsetY', 'rejuvOffsetX', 'rejuvOffsetY', 'pickupOffsetX', 'pickupOffsetY', 'criticalOffsetX'];
  let alone = 0, full = 0, above = 0;
  fx.show({ pickupTimersEnabled: true, rejuvOffsetX: -139, rejuvOffsetY: -42 });
  assert.ok(marker(fx).regions.length === 1 && row('one window').above, 'one window for everything has the pulse\'s room too');
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 100; round++) {
      // The row lifted 30 px or more over its stock place with nothing else moved: the canvas is free around it.
      const one = round % 3 === 0;
      const changes = { pickupTimersEnabled: true, ...one ? { pickupOffsetX: r.int(401) - 200, pickupOffsetY: -30 - r.int(71) } : draw(r, fx, MANY, r.pick([0.15, 0.35, 0.7])) };
      fx.show(changes);
      if (!marker(fx)) continue;
      const note = `seed ${seed} round ${round} ${JSON.stringify(changes)}`, room = row(note);
      // Past bug: a layout that cannot be split gets one window for everything; with rejuvOffsetX -139, rejuvOffsetY -42 it
      // started 7 px above the row, 0.4 px short, though canvas was free below.
      if (one) {
        alone++; assert.ok(room.around, note + ': no room for the pulse around the lifted row');
        continue;
      }
      full++;
      if (room.above) above++;
    }
  }
  // Every icon needs the room above, only the outer two beside it: a full canvas still gives most rows the room above.
  assert.ok(alone > 50 && full > 80 && above > 0.75 * full, JSON.stringify({ alone, full, above }));
});

test('PROP window: an ally\'s own HP number is drawn at its place, moved only with the whole HP, whole through the damage shake', () => {
  const fx = world(['player', 'friend']);
  const KEYS = ['ally.barOffsetX', 'ally.barOffsetY', 'ally.barWidth', 'ally.barHeight', 'ally.nameOffsetX', 'ally.nameOffsetY', 'ally.nameAlign', 'ally.staminaOffsetY',
    'rejuvOffsetX', 'rejuvOffsetY', 'criticalOffsetX', 'criticalOffsetY', 'assassinateOffsetX', 'ultOffsetX', 'ultOffsetY', 'ally.hpPositionX', 'ally.hpPositionY'];
  let split = 0;
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 36; round++) {
      const strength = 1 + r.int(10);
      const changes = { 'ally.hpTextVisible': false, damageShakeEnabled: true, damageShakeStrength: strength, ...draw(r, fx, KEYS, r.pick([0.2, 0.5])) };
      fx.show(changes);
      const note = `seed ${seed} round ${round} ${JSON.stringify(changes)}`, packed = BOXES.native(fx), shown = whole(fx, packed, note);
      const want = shift([56, 62, 142, 100], [changes['ally.hpPositionX'] || 0, changes['ally.hpPositionY'] || 0]);
      assert.ok(near(shown.at, want), `${note}: the number is at ${shown.at.map(Math.round)}, its place is ${want}`);
      if (marker(fx)?.regions.length > 1) split++;
      for (const angle of [-strength / 2, -strength]) { // the motion frame turns from 0 to -strength about 100, 85
        const corners = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => spin([packed[i] - 100, packed[j] - 85], angle));
        const xs = corners.map(c => c[0] + 100), ys = corners.map(c => c[1] + 85);
        assert.equal(whole(fx, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], `${note} turned ${angle}`).region, shown.region, note);
      }
    }
  }
  assert.ok(split > 20, 'layouts with several regions: ' + split);
});

test('PROP window: parts that overlap on the screen are stacked as the overlay\'s own tree paints them, whichever regions hold them', () => {
  const compared = {};
  for (const [side, classes, number] of [['enemy', ['player', 'enemy'], 'hpText'], ['ally', ['player', 'friend'], 'native']]) {
    const fx = world(classes), find = id => fx.root.FindChildTraverse(id);
    const own = number === 'native' ? { 'ally.hpTextVisible': false } : {};
    fx.show(own);
    const panels = { status: find('StatusEffects'), bar: fx.primary, ult: fx.ult, name: fx.name, [number]: fx.value, rejuv: find('RejuvenatorActive'),
      critical: find('CriticalIndicator'), assassinate: find('AssassinateIndicator'), unkillable: find('UnkillableIndicator') };
    if (side === 'enemy') panels.level = fx.level;
    const order = painted(panels);
    const KEYS = ['barOffsetX', 'barOffsetY', 'nameOffsetX', 'nameOffsetY'].map(key => `${side}.${key}`).concat('ultOffsetX', 'ultOffsetY', 'rejuvOffsetX',
      'rejuvOffsetY', 'criticalOffsetX', 'criticalOffsetY', 'pickupOffsetX', 'pickupOffsetY');
    for (const seed of seeds(3)) {
      const r = random(seed);
      for (let round = 0; round < 36; round++) {
        const changes = { pickupTimersEnabled: true, ...own };
        // Near the bar, so that parts meet; a far Rejuvenator or a wide bar splits the canvas into regions.
        for (const key of KEYS) if (r.chance(0.5)) changes[key] = Math.round((2 * r() - 1) * 90);
        if (r.chance(0.5)) changes.rejuvOffsetX = r.chance(0.5) ? 200 : -200;
        if (r.chance(0.2)) Object.assign(changes, { [`${side}.barWidth`]: 316, [`${side}.barHeight`]: 72 });
        fx.show(changes);
        if (!marker(fx)) continue;
        const note = `seed ${seed} round ${round} ${side} ${JSON.stringify(changes)}`;
        const parts = order.map(name => ({ name, ...whole(fx, BOXES[name](fx), `${note} ${name}`) }));
        parts.forEach((under, i) => parts.slice(i + 1).forEach(over => {
          const [a, b] = [under.at, over.at];
          // A text panel is up to 2 px taller than its line: only an overlap past the regions' gap of 3 px can show.
          if (under.region === over.region || Math.min(a[2], b[2]) - Math.max(a[0], b[0]) < 3 || Math.min(a[3], b[3]) - Math.max(a[1], b[1]) < 3) return;
          compared[side] = (compared[side] || 0) + 1;
          assert.ok(over.region < under.region, `${note}: ${over.name} is drawn under ${under.name}, the overlay paints it over`);
        }));
      }
    }
  }
  assert.ok(compared.enemy > 20 && compared.ally > 20, 'overlapping parts in different regions: ' + JSON.stringify(compared));
});

test('PROP window: at critical health an enemy bar grows about its own middle, whole, whatever its size and place', () => {
  const fx = world(['player', 'enemy', 'health_critical']);
  fx.root.AddClass('ShowCriticalState');
  const KEYS = ['enemy.barOffsetX', 'enemy.barOffsetY', 'enemy.barWidth', 'enemy.barHeight', 'enemy.nameOffsetY', 'ultOffsetX', 'rejuvOffsetX', 'rejuvOffsetY',
    'enemy.hpPositionX', 'enemy.hpPositionY'];
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 45; round++) {
      const changes = draw(r, fx, KEYS, r.pick([0.2, 0.6]));
      fx.show(changes);
      const note = `seed ${seed} round ${round} ${JSON.stringify(changes)}`;
      // The large frame around the bar must not grow: that moves the bar away by the frame's own middle.
      assert.deepEqual([computed(fx.stack, 'preTransformScale2d'), computed(fx.primary, 'preTransformScale2d')], ['1', '1.2'], note);
      const [x0, y0, x1, y1] = BOXES.bar(fx), dx = (x1 - x0) / 10, dy = (y1 - y0) / 10;
      // A bar that is wider than the stock canvas where it stands has no window to grow in.
      if (marker(fx)) whole(fx, [x0 - dx, y0 - dy, x1 + dx, y1 + dy], note + ' grown bar');
    }
  }
});

test('PROP window: the bar goes exactly where asked, and the level and ultimate icons on it keep their distance to it', () => {
  const fx = world();
  const KEYS = ['enemy.barWidth', 'enemy.barHeight', 'enemy.levelOffsetX', 'enemy.levelOffsetY', 'ultOffsetX', 'ultOffsetY', 'ultSize', 'barStyle'];
  const centre = part => { const [x0, y0, x1, y1] = whole(fx, BOXES[part](fx), part).at; return [(x0 + x1) / 2, (y0 + y1) / 2]; };
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 28; round++) {
      const base = { accessoryAnchorEnabled: true, 'enemy.levelsVisible': true, ...draw(r, fx, KEYS, 0.6) };
      const places = [0, 1].map(() => [r.int(401) - 200, r.int(421) - 210]);
      const [from, to] = places.map(([x, y]) => {
        fx.show({ ...base, 'enemy.barOffsetX': x, 'enemy.barOffsetY': y });
        return { bar: centre('bar'), level: centre('level'), ult: centre('ult') };
      });
      const note = `seed ${seed} round ${round} ${JSON.stringify(base)} bar ${JSON.stringify(places)}`;
      for (const axis of [0, 1]) {
        const step = places[1][axis] - places[0][axis];
        for (const part of ['bar', 'level', 'ult']) {
          assert.ok(Math.abs(to[part][axis] - from[part][axis] - step) < 0.6, `${note}: ${part} moved ${(to[part][axis] - from[part][axis]).toFixed(1)}, asked ${step}`);
        }
      }
    }
  }
});

// ====== NOTHING IS CUT ======
// Any value the row allows, with the slider's ends as common as the rest.
function pushed(r, fx, keys, share) {
  const changes = draw(r, fx, keys, share);
  for (const key of Object.keys(changes)) {
    const [name, side = 'shared'] = key.split('.').reverse(), { bounds } = fx.controls.find(row => row.key === name && row.side === side);
    if (bounds && r.chance(0.35)) changes[key] = bounds[r.int(2)];
  }
  return changes;
}
const inside = (box, [x0, y0, x1, y1]) => box[0] >= x0 - 0.3 && box[1] >= y0 - 0.3 && box[2] <= x1 + 0.3 && box[3] <= y1 + 0.3;
const grow = ([x0, y0, x1, y1], by) => [x0 - by, y0 - by, x1 + by, y1 + by];
const cssPx = (panel, key) => { const value = computed(panel, key); return /px$/.test(value || '') ? parseFloat(value) : undefined; };
// The smallest box around `box` turned by `angle` about (px, py).
function turned(box, angle, [px0, py0]) {
  const corners = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => spin([box[i] - px0, box[j] - py0], angle));
  const xs = corners.map(c => c[0] + px0), ys = corners.map(c => c[1] + py0);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
// A name or HP row of any length where the engine draws it: aligned in the canvas, turned about its own middle.
function textBox(panel, width, top, height, tilt) {
  const [x, y] = drawn(panel), left = x + WEIGHT[panel.style.horizontalAlign] * (200 - width), box = [left, top + y, left + width, top + y + height];
  return tilt ? turned(box, tilt, [left + width / 2, top + y + height / 2]) : box;
}
// The flame as the engine lays it in the badge's content box (`badge` wide): a child wider than its parent is not
// centred by horizontal-align (ENGINE facts, beta 17), and its scale is about its own middle.
function flameBox(flame, badge) {
  const width = cssPx(flame, 'width'), height = cssPx(flame, 'height'), k = parseFloat(flame.style.preTransformScale2d || '1');
  const margin = cssPx(flame, 'marginLeft') || 0, centred = computed(flame, 'horizontalAlign') === 'center' && width <= badge;
  const x = (centred ? (badge - width) / 2 + margin : margin) + width / 2, y = (cssPx(flame, 'marginTop') || 0) + height / 2;
  return [x - width * k / 2, y - height * k / 2, x + width * k / 2, y + height * k / 2];
}

test('PROP window: no frame above a hero part cuts it, and it stays whole in one region at rest and at the shake ends', () => {
  const fx = world(['player', 'enemy', 'has_killstreak']);
  const KEYS = ['enemy.barOffsetX', 'enemy.barOffsetY', 'enemy.barWidth', 'enemy.barHeight', 'enemy.levelOffsetX', 'enemy.levelOffsetY', 'enemy.nameOffsetX',
    'enemy.nameOffsetY', 'enemy.nameAlign', 'enemy.hpTextOffsetX', 'enemy.hpTextOffsetY', 'enemy.hpTextAlign', 'enemy.hpPositionX', 'enemy.hpPositionY', 'ultOffsetX',
    'ultOffsetY', 'ultSize', 'rejuvOffsetX', 'rejuvOffsetY', 'criticalOffsetX', 'criticalOffsetY'];
  const PARTS = { bar: () => fx.primary, ult: () => fx.ult, level: () => fx.level, name: () => fx.name, hpText: () => fx.row, flame: () => fx.ult.FindChild('KillStreakIndicator') };
  let far = 0, shaken = 0;
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 40; round++) {
      const strength = r.pick([1, 3, 10, 1 + r.int(10)]);
      const changes = { damageShakeEnabled: true, damageShakeStrength: strength, ultimateTimerEnabled: r.chance(0.7),
        'enemy.hpTextFormat': r.pick(['number', 'both', 'percent']), ...pushed(r, fx, KEYS, r.pick([0.2, 0.5])) };
      // Any name length up to the stock 170 px limit, and a tilt on the name and the HP row. (The HP row's width follows
      // its font, which the mock has none of.)
      const long = { name: 20 + r.int(151), row: 28 }, tilts = { name: 0, hpText: 0 };
      if (r.chance(0.4)) tilts.name = changes.nameTilt = r.int(721) - 360;
      if (r.chance(0.4)) tilts.hpText = changes['enemy.hpTextTilt'] = r.int(721) - 360;
      fx.name.actuallayoutwidth = long.name * 2;
      fx.show(changes);
      if (!marker(fx)) continue;
      const note = `seed ${seed} round ${round} ${JSON.stringify(changes)} name ${long.name} px`;
      for (const [part, panelOf] of Object.entries(PARTS)) {
        const panel = panelOf();
        const ult = part === 'flame' && BOXES.ult(fx);
        let box = ult ? shift(flameBox(panel, ult[2] - ult[0]), [ult[0], ult[1]]) : part === 'name' ? textBox(fx.name, long.name, 45, 16, tilts.name)
          : part === 'hpText' ? textBox(fx.row, long.row, 0, 23, tilts.hpText) : BOXES[part](fx);
        const frames = [];
        for (let up = panel.GetParent(); up && up !== fx.root; up = up.GetParent()) if (up !== fx.ult) frames.push(up);
        const moving = frames.some(up => up.id === 'HPColorsV3MotionFrame');
        // The motion frame turns from 0 to -strength about 100, 85.
        for (const angle of moving ? [0, -strength] : [0]) {
          const drawnBox = angle ? turned(box, angle, [100, 85]) : box;
          if (angle) shaken++;
          whole(fx, drawnBox, `${note} ${part} turned ${angle}`);
          // A child wholly outside its parent is not drawn and a shaking one cuts at its own box: every frame spans the part.
          for (const up of frames) {
            // A frame wider than the canvas spans from 800 px before it; any other stands on the canvas at its own size.
            const width = cssPx(up, 'width') ?? 200, height = cssPx(up, 'height') ?? 210, x = width > 200 ? frame.left : 0, y = height > 210 ? frame.top : 0;
            const own = [x, y, x + width, y + height];
            assert.ok(inside(drawnBox, own), `${note}: ${part} at ${drawnBox.map(Math.round)} is cut by ${up.id} at ${own}`);
          }
          if (drawnBox[2] < 0 || drawnBox[0] > 200 || drawnBox[3] < 0 || drawnBox[1] > 210) far++;
        }
      }
    }
  }
  assert.ok(far > 40 && shaken > 200, JSON.stringify({ far, shaken }));
});

test('PROP window: a turned or shaking panel has room for all drawn past its content, and the flame stands whole over its badge', () => {
  const fx = world(['player', 'enemy', 'hero_inferno', 'has_killstreak']);
  const inner = fx.primary.FindChild('UnitHealthbarInner'), flame = () => fx.ult.FindChild('KillStreakIndicator');
  // The engine measures a panel at its css size and lays its children inside its padding.
  for (const [panel, key, value] of [[fx.primary, 'actuallayoutwidth', () => cssPx(fx.primary, 'width')], [fx.primary, 'actuallayoutheight', () => cssPx(fx.primary, 'height')],
    [inner, 'actualxoffset', () => 6 + (cssPx(fx.primary, 'padding') || 0)], [inner, 'actualyoffset', () => 3.5 + (cssPx(fx.primary, 'padding') || 0)]]) {
    let own = panel[key];
    Object.defineProperty(panel, key, { configurable: true, set: next => { own = next; }, get: () => value() === undefined ? own : value() * panel.actualuiscale_x });
  }
  engineLines(fx, 3000);
  const seen = { vertical: 0, outline: 0, grid: 0, flame: 0 };
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 32; round++) {
      const hpType = r.chance(0.7) ? 'vertical' : 'horizontal';
      const changes = { 'enemy.hpType': hpType, barStyle: r.pick(['none', 'original', 'old']), ultimateTimerEnabled: r.chance(0.6), ultSize: r.pick([5, 20, 40, 5 + r.int(36)]),
        'enemy.barOutlineEnabled': r.chance(0.8), 'enemy.barOutlineThickness': r.pick([0.5, 10, (1 + r.int(20)) / 2]),
        ...pushed(r, fx, ['enemy.barSide', 'enemy.verticalThickness', 'enemy.verticalBarLength', 'verticalUltOffsetX', 'verticalUltOffsetY', 'ultOffsetX', 'ultOffsetY'], 0.3) };
      fx.show(changes);
      if (!marker(fx)) continue;
      const note = `seed ${seed} round ${round} ${JSON.stringify(changes)}`, upright = hpType === 'vertical';
      const pad = cssPx(fx.ult, 'padding') || 0, size = cssPx(fx.ult, 'width') ?? 20, badge = size - 2 * pad;
      const streak = flameBox(flame(), badge), middle = (streak[0] + streak[2]) / 2;
      assert.ok(Math.abs(middle - badge / 2) < 0.5, `${note}: the flame's middle is at ${middle}, the badge's at ${badge / 2}`);
      // The badge's content box on the canvas, and what is drawn in it: the disc scaled about its middle, and the flame.
      const at = upright ? [px(fx.ult.style.marginLeft) + pad, px(fx.ult.style.marginTop) + pad] : BOXES.ult(fx);
      const disc = grow([0, 0, badge, badge], badge * (parseFloat(fx.ult.FindChild('unit_info_bg').style.preTransformScale2d || '1') - 1) / 2);
      for (const [name, box] of [['disc', disc], ['flame', streak]]) whole(fx, shift(box, [at[0], at[1]]), `${note}: ${name}`);
      seen.flame++;
      if (!upright) continue;
      seen.vertical++;
      // Past bug (beta 17): a turned or shaking panel cuts its children at its own box.
      const room = (panel, name, box, own) => assert.ok(inside(box, own), `${note}: ${name} at ${box.map(v => v.toFixed(1))} is cut by its panel's box ${own}`);
      for (const [name, box] of [['disc', disc], ['flame', streak]]) room(fx.ult, name, shift(box, [pad, pad]), [0, 0, size, size]);
      const edge = cssPx(fx.primary, 'padding') || 0, width = cssPx(fx.primary, 'width') ?? 79, height = cssPx(fx.primary, 'height') ?? 18;
      const outline = fx.primary.FindChild('HPColorsV3BarOutline').style, grid = fx.primary.FindChild('HPColorsV3PipGrid');
      if (changes['enemy.barOutlineEnabled'] && changes.barStyle !== 'old') {
        const [x, y] = moved({ style: outline });
        seen.outline++;
        room(fx.primary, 'outline', shift([0, 0, px(outline.width), px(outline.height)], [edge + x, edge + y]), [0, 0, width, height]);
      }
      if (grid && grid.BHasClass('HPColorsV3PipGridActive')) {
        // The OLD boxes stand on the fill box's floor (hang from its top on the right side), ringed by the outline.
        const tall = px(grid.style.height), left = edge + cssPx(grid, 'marginLeft'), rim = changes['enemy.barOutlineEnabled'] ? changes['enemy.barOutlineThickness'] : 0;
        const top = computed(grid, 'verticalAlign') === 'top' ? edge + cssPx(grid, 'marginTop') : height - edge - cssPx(grid, 'marginBottom') - tall;
        seen.grid++;
        room(fx.primary, 'OLD boxes', grow([left, top, left + cssPx(grid, 'width'), top + tall], rim), [0, 0, width, height]);
      }
    }
  }
  assert.ok(seen.vertical > 40 && seen.outline > 20 && seen.grid > 10 && seen.flame > 60, JSON.stringify(seen));
});

test('PROP default edition: a tilted name or HP row is held on the canvas where the engine draws it, whatever its offset', () => {
  const fx = world(['player', 'enemy'], DEFAULT_EDITION);
  const KEYS = ['enemy.nameOffsetX', 'enemy.nameOffsetY', 'enemy.nameAlign', 'enemy.hpTextOffsetX', 'enemy.hpTextOffsetY', 'enemy.hpTextAlign'];
  for (const seed of seeds(3)) {
    const r = random(seed);
    for (let round = 0; round < 36; round++) {
      const changes = { 'enemy.hpTextFormat': r.pick(['both', 'percent']), 'enemy.hpTextTilt': r.int(721) - 360, nameTilt: r.int(721) - 360, ...draw(r, fx, KEYS, 0.7) };
      fx.show(changes);
      // The turned corners may graze the edge; the box at its drawn place may not leave the canvas.
      for (const part of ['name', 'hpText']) assert.ok(screen(fx, BOXES[part](fx)), `seed ${seed} round ${round} ${part} ${JSON.stringify(changes)}: off the canvas at ${BOXES[part](fx).map(Math.round)}`);
    }
  }
});

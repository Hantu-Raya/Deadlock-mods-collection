'use strict';
// PROP (window edition), on the painted overlay tree and its stylesheets: the damage shake turns a vertical bar and
// everything on it about one point by one angle, and a tilted name, HP number and dash charges stay where they were.
// Past bugs: each part shook about its own point; tags, rejuvenator, bounty and stamina did not shake; long tilted
// names started lower than short ones; the dash charges turned about a point above them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, network, mountMenu, engineStamina, enginePickups } = require('./renderer-fixture');
const { latestPublishedConfig, sourceRoot } = require('./boot-layout');
const { computed, keyframes } = require('./style-cascade');
const { decode } = require('./marker-fixture');
const { random, seeds, rowValue } = require('./seeded');
const { windowRenderer } = require('./boot-layout');
const SCHEMA = require('../settings/schema.json');
const { frame } = require('../settings/window.json');

// The window edition: the standard one has no Vertical.
const source = (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? windowRenderer() : text;
// The game's states that show every part a hero bar has, and the damage that shakes it.
const SHOWN = ['active_damage', 'has_killstreak', 'has_ultimate', 'has_rejuv', 'health_critical', 'health_assassinate',
  'health_low_target', 'StaminaRecentlyUsed', 'ShowHealthValue', 'ShowAllyHealthValue'];
const SIDES = ['enemy', 'ally'];
const HEROES = ['', 'hero_inferno', 'hero_atlas', 'hero_krill', 'hero_ratking', 'hero_familiar', 'hero_newcomer'];
// Not a hero bar's rows.
const ROWS = SCHEMA.filter(row => !/^(neutral|smallCamp|mediumCamp|largeCamp|objective|guardian|walker|baseGuardian|shrine|hud|enabled$|hpType$)/.test(row.key));

// ====== WORLD ======
const net = network(), menu = mountMenu(net, { transformScript: source }), published = latestPublishedConfig(menu.harness);
const fx = fixture({ network: net, transformScript: source, classes: ['player', 'enemy'], prepare(parts, h) { engineStamina(parts, h); enginePickups(parts, h); } });
// A window frame's padding moves the measured offset of its child, as the engine does.
for (const [key, pad] of [['actualxoffset', -frame.left], ['actualyoffset', -frame.top]]) {
  const padding = () => fx.root.BHasClass('HPColorsV3Window') ? pad * 2 : 0;
  let base = fx.status[key], bare = fx.primary[key];
  Object.defineProperty(fx.primary, key, { configurable: true, set: value => { bare = value; }, get: () => bare + (fx.status.GetParent() === fx.stage ? 0 : padding()) });
  Object.defineProperty(fx.status, key, { configurable: true, set: value => { base = value; }, get: () => base + (fx.status.GetParent() === fx.stage ? padding() : 0) });
}
fx.advance(1700);
const percent = () => fx.row.FindChild('HPColorsV3HPPercent') || fx.value.GetParent().FindChild('HPColorsV3HPPercent');
// Two classes sit nearer than the root: the critical label's is inside the panel with health_critical, and an
// unkillable root would hide the HP number.
for (const [anchor, name] of [['HPColorsV3CriticalAnchor', 'ShowCriticalState'], ['HPColorsV3UnkillableAnchor', 'unkillable']]) fx.stage.FindChild(anchor).AddClass(name);
let revision = published.revision + 1000;
function show(settings, side, hero) {
  // The percent is as wide as the number beside it.
  if (percent()) fx.measure(percent(), fx.value.actuallayoutwidth / fx.value.actualuiscale_x, 15);
  fx.h.root.classes = ['player', side === 'enemy' ? 'enemy' : 'friend', ...(hero ? [hero] : []), ...SHOWN];
  net.broadcast(JSON.stringify({ ...published, revision: ++revision, settings }));
  fx.advance(1700);
  assert.equal(fx.api.status.revision, revision, 'the settings were taken');
  fx.api.setTimerFacts({ pickupAllowed: true, ultimateAngle: 90, bounty: 1250 });
  fx.advance(160);
  // The number's row grows with what it holds, a moved level's room included, and the renderer measures it.
  const row = box(fx.row);
  fx.measure(fx.row, row.w, row.h);
  fx.advance(1700);
}
// Rows off their defaults with chance `share`, over the whole range of each, then `force`d ones ('side.key' or 'key').
function draw(rng, share, force) {
  const settings = structuredClone(published.settings);
  const holders = row => row.side === 'shared' ? [settings.shared] : (row.side === 'enemy' ? ['enemy'] : SIDES).map(name => settings.side[name]);
  for (const row of ROWS) for (const holder of holders(row)) if (rng.chance(share)) holder[row.key] = rowValue(rng, row);
  settings.shared.enabled = true;
  // The world refuses thresholds that cross.
  if (settings.shared.lowThreshold >= settings.shared.highThreshold) Object.assign(settings.shared, { lowThreshold: published.settings.shared.lowThreshold, highThreshold: published.settings.shared.highThreshold });
  for (const [key, value] of Object.entries(force)) for (const holder of holders(SCHEMA.find(row => row.key === key))) holder[key] = value;
  return settings;
}

// ====== THE PAINTED TREE ======
// A small layout engine for the panels the renderer places: margins, padding, position, alignment and sizes from the
// cascade, then each panel's own turn and transform. A panel with no set size is as large as what it holds.
const px = value => /^-?[\d.]+(px)?$/.test(value || '') ? parseFloat(value) : 0;
const sides = value => { const [top, right = top, bottom = top, left = right] = (value || '0px').split(/\s+/).map(parseFloat); return { top, right, bottom, left }; };
const rotate = (x, y, degrees) => { const a = degrees * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
// A panel with no set size holds its children: side by side or stacked as they flow, else over each other.
function content(panel, axis, flows) {
  const [lead, trail] = axis ? ['marginTop', 'marginBottom'] : ['marginLeft', 'marginRight'];
  const each = panel.children.filter(child => computed(child, 'visibility') !== 'collapse')
    .map(child => size(child)[axis] + px(computed(child, lead)) + px(computed(child, trail)));
  return String(computed(panel, 'flowChildren') || '').startsWith(flows) ? each.reduce((sum, n) => sum + n, 0) : Math.max(0, ...each);
}
// Width, height and padding, in the panel's own ui-scale; margins are in its parent's (docs/ENGINE.md).
// A text is as large as the renderer measured it.
const text = panel => panel === fx.name || panel === fx.value || panel.id === 'HPColorsV3HPPercent';
function size(panel) {
  const pad = sides(computed(panel, 'padding'));
  const [sx, sy] = ['uiScaleX', 'uiScaleY'].map(key => parseFloat(computed(panel, key) || '100%') / 100);
  Object.assign(pad, { left: pad.left * sx, right: pad.right * sx, top: pad.top * sy, bottom: pad.bottom * sy });
  const [w, h] = text(panel) ? [panel.actuallayoutwidth / panel.actualuiscale_x, panel.actuallayoutheight / panel.actualuiscale_y]
    : [px(computed(panel, 'width')) * sx || pad.left + pad.right + content(panel, 0, 'right'),
      px(computed(panel, 'height')) * sy || pad.top + pad.bottom + content(panel, 1, 'down')];
  return Object.assign([w, h], { pad });
}
function box(panel) {
  const own = size(panel), { pad } = own;
  if (panel === fx.stage) return { x: 0, y: 0, w: px(computed(panel, 'width')) || 200, h: 210, pad };
  const up = box(panel.parent);
  const [w, h] = [['width', up.w - up.pad.left - up.pad.right], ['height', up.h - up.pad.top - up.pad.bottom]].map(([key, room], axis) => {
    const set = computed(panel, key);
    return /%$/.test(set || '') && !text(panel) ? parseFloat(set) / 100 * room : own[axis];
  });
  const margin = { left: px(computed(panel, 'marginLeft')), top: px(computed(panel, 'marginTop')) };
  const [dx, dy] = (computed(panel, 'position') || '0px 0px').split(' ').map(px);
  const along = (align, room, size, lead) => align === 'center' || align === 'middle' ? (room - size - lead) / 2 + lead : align === 'right' || align === 'bottom' ? room - size : lead;
  // The game's sheet writes some alignments as the `align` shorthand.
  const [across, down] = (computed(panel, 'align') || '').split(/\s+/);
  return { x: up.pad.left + along(computed(panel, 'horizontalAlign') || across, up.w - up.pad.left - up.pad.right, w, margin.left) + dx,
    y: up.pad.top + along(computed(panel, 'verticalAlign') || down, up.h - up.pad.top - up.pad.bottom, h, margin.top) + dy, w, h, pad };
}
const originIn = (panel, own) => { const [x, y] = (computed(panel, 'transformOrigin') || '50% 50%').split(' ').map(parseFloat); return [x / 100 * own.w, y / 100 * own.h]; };
// A point of `panel` on the stage's parent, as the panels above it place, turn and move it. Panorama turns a
// translation by the rotateZ of the same transform (docs/ENGINE.md).
function place(panel, point) {
  let [x, y] = point;
  for (let node = panel; node !== fx.stage; node = node.parent) {
    const own = box(node), pre = px(String(computed(node, 'preTransformRotate2d') || '').replace('deg', ''));
    if (pre) { const [a, b] = rotate(x - own.w / 2, y - own.h / 2, pre); x = own.w / 2 + a; y = own.h / 2 + b; }
    const transform = computed(node, 'transform') || '';
    const moved = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(transform), turned = /rotateZ\(([-\d.]+)deg/.exec(transform);
    if (moved || turned) {
      const [ox, oy] = originIn(node, own);
      const [a, b] = rotate(x - ox + (moved ? +moved[1] : 0), y - oy + (moved ? +moved[2] : 0), turned ? +turned[1] : 0);
      x = ox + a; y = oy + b;
    }
    x += own.x; y += own.y;
  }
  return [x + px(fx.stage.style.marginLeft), y + px(fx.stage.style.marginTop)];
}
// The shader's regions, from the marker blocks; none when the window is the game's own canvas.
function regions() {
  const block = fx.root.FindChild('HPColorsV3CanvasMarker');
  if (!block || block.style.visibility !== 'visible') return null;
  const marker = decode(block.Children().filter((child, i) => i < 21 || child.style.visibility === 'visible').map(child => child.style.backgroundColor));
  const s = 100 / parseFloat(fx.root.style.uiScale || '100%');
  return marker.regions.map(region => ({ left: region.x * s, top: region.y * s, right: (region.x + region.w) * s, bottom: (region.y + region.h) * s,
    x: region.x * s - region.X, y: region.y * s - region.Y }));
}
const holding = (list, [x, y]) => list.filter(g => x >= g.left - 0.5 && x <= g.right + 0.5 && y >= g.top - 0.5 && y <= g.bottom + 0.5);
// Where a painted part of `turning` is drawn: the middle of the panel of `turning` that holds it, or of the leaf itself
// when that has a size of its own that no scaled panel around it changes (a dash charge, low in its container).
function middleOf(leaf, turning) {
  let panel = leaf, scaled = false;
  for (let node = leaf; node !== turning; node = node.parent) scaled ||= !!computed(node, 'uiScaleX');
  if (scaled || !['width', 'height'].every(key => /px$/.test(computed(leaf, key) || ''))) while (panel !== turning && panel.parent !== turning) panel = panel.parent;
  const own = box(panel);
  return place(panel, [own.w / 2, own.h / 2]);
}
const collapsed = panel => { for (let node = panel; node !== fx.stage; node = node.parent) if (computed(node, 'visibility') === 'collapse') return true; return false; };
const leaves = panel => collapsed(panel) ? [] : panel.children.length ? panel.children.flatMap(leaves) : [panel];
const label = panel => panel.id || (panel.parent.id ? panel.parent.id + ' > ' : '') + (panel.classes.join('.') || panel.paneltype);

// ====== SHAKE ======
const SHAKE = /^(active_damage_wiggle|HPColorsV3Shake\d+)$/;
// Found from the painted tree, so a new part is held to the rule. The status icons are the game's own column, which
// shakes on neither HP type.
function painted() {
  const effects = fx.stage.FindChild('StatusEffects');
  return fx.stage.children.filter(child => child !== effects).flatMap(leaves);
}
test('the damage shake turns every painted part of a vertical bar about one point by one angle', () => {
  const all = seeds(60), shakers = new Set();
  let bars = 0, packed = 0;
  for (const seed of all) {
    const rng = random(seed), side = rng.pick(SIDES), hero = rng.pick(HEROES), strength = 1 + seed % 10;
    const settings = draw(rng, rng.pick([0.15, 0.4]), { hpType: 'vertical', damageShakeEnabled: true, damageShakeStrength: strength, barVisible: true,
      levelsVisible: true, hpTextVisible: true, nameVisible: true, criticalIndicatorVisible: true, assassinateIndicatorVisible: true,
      unkillableIndicatorVisible: true, killBountyEnabled: true, ultimateTimerEnabled: true });
    fx.measure(fx.name, 20 + rng.int(150), 16);
    show(settings, side, hero);
    // Parts too far apart for the canvas leave the bar horizontal.
    if (!fx.root.BHasClass('HPColorsV3Vertical')) continue;
    bars++;
    const note = `seed ${seed}: ${side} ${hero || 'dummy'}, strength ${strength}`, list = regions(), found = new Map(), still = [];
    assert.ok(list, note + ': a vertical bar has its marker');
    for (const leaf of painted()) {
      const moving = [];
      for (let node = leaf; node !== fx.stage; node = node.parent) if (SHAKE.test(computed(node, 'animationName') || '')) moving.push(node);
      if (moving.length !== 1) { still.push(`${label(leaf)} (${moving.length} shakes)`); continue; }
      if (!found.has(moving[0])) found.set(moving[0], []);
      found.get(moving[0]).push(leaf);
    }
    assert.deepEqual(still, [], note + ': painted parts that do not shake once');
    // Where each shaking panel's origin is on the screen, for every region its parts lie in.
    let common = null;
    for (const [panel, inside] of found) {
      const name = computed(panel, 'animationName');
      shakers.add(panel.id || label(panel));
      assert.equal(name, strength === 3 ? 'active_damage_wiggle' : 'HPColorsV3Shake' + strength, `${note}: ${label(panel)}`);
      assert.match(keyframes(name).stops['50%'].transform, new RegExp(`^rotateZ\\(-?${strength}deg\\)`), name);
      assert.ok(!panel.style.transform, `${note}: ${label(panel)} loses its own transform to the shake`);
      const origin = place(panel, originIn(panel, box(panel)));
      const at = inside.flatMap(leaf => holding(list, middleOf(leaf, panel)))
        .map(g => [origin[0] - g.x, origin[1] - g.y]);
      assert.ok(at.length, `${note}: nothing of ${label(panel)} lies in the canvas`);
      const agreed = (common || at).filter(point => at.some(other => Math.abs(other[0] - point[0]) < 0.05 && Math.abs(other[1] - point[1]) < 0.05));
      assert.ok(agreed.length, `${note}: ${label(panel)} turns about ${at[0].map(n => n.toFixed(1))}, the parts before it about ${common && common[0].map(n => n.toFixed(1))}`);
      common = agreed;
      if (holding(list, middleOf(inside[0], panel)).some(g => Math.hypot(g.x, g.y) > 1)) packed++;
    }
  }
  assert.ok(process.env.PROP_SEED || bars > all.length * 0.75 && packed > 100 && shakers.size >= 10,
    `${bars} bars, ${packed} parts drawn away from their place, shaking panels: ${[...shakers].join(' ')}`);
});

// ====== TILT ======
// The point of each text that stays: the edge it grows from, and the middle of the dash charges. The stock pips sit
// low in their container (unit_status_v2.css, .StaminaPip margins), so their middle is below its middle.
const STOCK = fs.readFileSync(path.join(sourceRoot, 'panorama/styles/unit_status_v2.css'), 'utf8');
const [, above, below] = /\n\.StaminaPip\s*\{[^}]*margin:\s*([\d.]+)px\s+[\d.]+px\s+([\d.]+)px/.exec(STOCK).map(Number);
const DROP = (above - below) / 2;
const GROWS = { left: 1, center: 0.5, right: 0 };
function fixedPoints(settings, side, hpType) {
  const own = settings.side[side], vertical = hpType === 'vertical', stamina = fx.stage.FindChildTraverse('StaminaContainer');
  const width = panel => box(panel).w, charges = box(stamina), points = { stamina: [stamina, [charges.w / 2, charges.h / 2 + DROP]] };
  // On a horizontal bar a tilt turns the offset of a name that grows from an edge, and of a number with a percent, along
  // with it (SPEC, "the tilt turns the offset"): those two have no fixed point.
  if (vertical || own.nameAlign === 'center') points.name = [fx.name, [width(fx.name) * (vertical ? GROWS[own.verticalNameAlign] : 0.5), 8]];
  const grows = GROWS[vertical ? own.verticalHpTextAlign : own.hpTextAlign];
  // A row with a percent turns as one; a number alone turns itself, about its middle on a horizontal bar.
  if (own.hpTextFormat !== 'number') { if (vertical) points.number = [fx.row, [width(fx.row) * grows, box(fx.row).h / 2]]; }
  else points.number = [fx.value, [width(fx.value) * (vertical ? grows : 0.5), 7.5]];
  const list = regions();
  return Object.fromEntries(Object.entries(points).map(([name, [panel, point]]) => {
    assert.ok(!collapsed(panel), name + ' is painted');
    const at = place(panel, point);
    if (!list) return [name, at];
    // The nearest region: a point that has left its own still reads as moved.
    const away = g => Math.hypot(Math.max(g.left - at[0], 0, at[0] - g.right), Math.max(g.top - at[1], 0, at[1] - g.bottom));
    const g = list.reduce((best, region) => away(region) < away(best) ? region : best);
    return [name, [at[0] - g.x, at[1] - g.y]];
  }));
}
test('a tilted name, HP number and dash charges stay where they are, whatever the tilt and the length of the text', () => {
  const all = seeds(80), wrong = [], held = { name: 0, number: 0, stamina: 0 };
  for (const seed of all) {
    const rng = random(seed), side = rng.pick(SIDES), hero = rng.pick(HEROES), hpType = seed % 2 ? 'vertical' : 'horizontal';
    const tilt = rng.pick([-90, 45, 180, rng.int(721) - 360]) || 30;
    const tilts = { nameTilt: 0, hpTextTilt: 0, staminaTilt: 0 };
    const own = { hpType, nameVisible: true, hpTextVisible: true, staminaColorEnabled: true, barStyle: rng.pick(['none', 'original']),
      // Places at the ends of their sliders are held inside the canvas, and a moved level pads the row.
      verticalLevelOffsetX: 0, verticalLevelOffsetY: 0, levelsVisible: false, barOffsetX: 0, barOffsetY: 0, nameOffsetX: 0, nameOffsetY: 0, hpTextOffsetX: 0, hpTextOffsetY: 0,
      nameAlign: rng.pick(['left', 'center', 'right']), hpTextAlign: rng.pick(['left', 'center', 'right']), hpTextFormat: rng.pick(['number', 'both', 'percent']),
      verticalNameAlign: rng.pick(['left', 'center', 'right']), verticalHpTextAlign: rng.pick(['left', 'center', 'right']) };
    const level = draw(rng, 0, { ...own, ...tilts }), tilted = draw(random(seed), 0, { ...own, nameTilt: tilt, hpTextTilt: tilt, staminaTilt: tilt });
    // A name of 1 to 32 characters, which the game shrinks to fit its 170 px, and a number.
    const widths = { name: Math.min(170, 10 + 8 * (1 + rng.int(32))), value: 12 + 7 * (1 + rng.int(9)) };
    fx.measure(fx.name, widths.name, 16); fx.measure(fx.value, widths.value, 15);
    const painting = settings => { show(settings, side, hero); assert.equal(fx.root.BHasClass('HPColorsV3Vertical'), hpType === 'vertical', `seed ${seed}`); return fixedPoints(settings, side, hpType); };
    const before = painting(level), after = painting(tilted);
    for (const name of Object.keys(before)) {
      held[name]++;
      const by = [after[name][0] - before[name][0], after[name][1] - before[name][1]];
      if (Math.hypot(...by) > 0.05) wrong.push(`seed ${seed}: ${name} at tilt ${tilt} moves by ${by.map(n => n.toFixed(1))} (${hpType} ${side} ${hero || 'dummy'}, ` +
        `align ${hpType === 'vertical' ? own.verticalNameAlign + '/' + own.verticalHpTextAlign : own.nameAlign + '/' + own.hpTextAlign}, ${own.hpTextFormat}, widths ${widths.name}/${widths.value})`);
    }
  }
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} points moved`);
  assert.ok(process.env.PROP_SEED || Object.values(held).every(count => count > all.length / 5), JSON.stringify(held));
});

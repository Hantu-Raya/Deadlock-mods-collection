// HP type Vertical: the places the pure layout gives, the window's regions and marker, and a world bar that takes them
// and gives them back.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture, editMenu, engineLines } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { windowRenderer } = require('./boot-layout');
const { decode } = require('./marker-fixture');
const { computed } = require('./style-cascade');

const VERTICAL = { hpType: 'vertical', barSide: 'left', verticalBarLength: 55, verticalLengthByHero: false, verticalThickness: 14.4, verticalGap: 6, verticalOffsetY: 0,
  verticalStatusSize: 65, verticalNameSize: 14, verticalNameOffsetX: 0, verticalNameOffsetY: 0, verticalNameAlign: 'center', verticalHpTextAlign: 'center', verticalHpTextSize: 14.5, verticalHpTextOffsetX: 0, verticalHpTextOffsetY: 0 };
// name: [HT, W, H]: the head line under the panel's middle is the same for all; "" is a unit without a hero class.
const BODIES = { '': [12, 22, 82], hero_inferno: [12, 25, 92], hero_atlas: [12, 30, 110], hero_krill: [12, 58, 86], hero_ratking: [12, 47, 116],
  hero_familiar: [12, 19, 64], hero_newcomer: [12, 22, 90] };
const BAR_END = 160; // the panel's middle (105) and 55 more
const SLIDERS = {
  defaults: {},
  least: { verticalBarLength: 20, verticalThickness: 6, verticalGap: -60, verticalOffsetY: -210, verticalStatusSize: 30, verticalNameSize: 8,
    verticalNameOffsetX: -200, verticalNameOffsetY: -210, verticalHpTextSize: 7, verticalHpTextOffsetX: -200, verticalHpTextOffsetY: -210 },
  most: { verticalBarLength: 130, verticalLengthByHero: true, verticalThickness: 40, verticalGap: 120, verticalOffsetY: 210, verticalStatusSize: 250, verticalNameSize: 40,
    verticalNameOffsetX: 200, verticalNameOffsetY: 210, verticalHpTextSize: 32, verticalHpTextOffsetX: 200, verticalHpTextOffsetY: 210 },
};
const near = (actual, expected, note) => assert.ok(Math.abs(actual - expected) < 0.01, `${note}: ${actual} is not ${expected}`);
const clone = value => JSON.parse(JSON.stringify(value));

// The window edition with Vertical forced on both sides: `$.vertical` in a world replaces what is forced, null forces
// nothing. The keys reach the renderer as settings do, with each accepted config.
function source(relative, text) {
  if (!relative.endsWith('hp_colors_v3_renderer.js')) return text;
  const from = 'settings = next.settings;';
  const window = windowRenderer();
  assert.equal(window.split(from).length, 2, 'one place takes the settings');
  return window.replace(from, `settings = (function (accepted, forced) {
    if (forced === null) return accepted;
    forced = forced || ${JSON.stringify(VERTICAL)};
    return Object.assign({}, accepted, { side: { enemy: Object.assign({}, accepted.side.enemy, forced), ally: Object.assign({}, accepted.side.ally, forced) } });
  })(next.settings, $.vertical);`);
}
const world = (classes = ['player', 'enemy', 'hero_inferno']) => {
  const fx = fixture({ classes, transformScript: source });
  fx.advance(1700); fx.advance(1700);
  return fx;
};
const base = world();
const PUBLISHED = latestPublishedConfig(base.net.menu.harness).settings;
const api = base.api;
function config(side = {}, shared = {}) {
  const made = clone(PUBLISHED);
  Object.assign(made.shared, shared);
  for (const name of ['enemy', 'ally']) Object.assign(made.side[name], VERTICAL, side);
  return made;
}

test('the bar, the header and the status column stand where the body says, on both sides', () => {
  for (const [hero, [ht, w, h]] of Object.entries(BODIES)) for (const barSide of ['left', 'right']) for (const [name, sliders] of Object.entries(SLIDERS)) {
    const settings = config({ barSide, ...sliders }), side = settings.side.enemy, note = [hero, barSide, name].join(' ');
    const layout = api.verticalLayout(settings, 'enemy', hero), away = barSide === 'right' ? 1 : -1, head = 105 + ht;
    assert.deepEqual([layout.body.ht, layout.body.w, layout.body.h], [ht, w, h], note);
    const tall = side.verticalBarLength * (side.verticalLengthByHero ? h / 110 : 1);
    near(layout.bar.y1 - layout.bar.y0, tall, note + ' drawn length');
    // The frame's edge on the hero's side is W + gap + push from the middle; the lower end is in one place.
    near(away * (layout.bar.x - 100), w + side.verticalGap + layout.push + side.verticalThickness / 2, note + ' x');
    near(layout.bar.top, Math.round(BAR_END - tall + side.verticalOffsetY), note + ' top');
    // The header stands at the bar's top; only a bar longer than the default takes it further up.
    near(layout.stamina.top, head - Math.max(0, tall - 55) - 8, note + ' stamina');
    assert.ok(layout.row.y - side.verticalHpTextOffsetY < layout.stamina.top, note + ' the number is above the stamina bar');
    if (!side.verticalNameOffsetY) assert.ok(layout.name.top + layout.name.height <= layout.stamina.top, note + ' the name is above it');
    near(layout.ult.y, layout.bar.top - 24.5, note + ' the ultimate goes with the bar');
    const outside = away > 0 ? layout.effects.x - layout.bar.x : layout.bar.x - (layout.effects.x + layout.effects.width);
    assert.ok(outside > 0 || Math.abs(layout.effects.x) >= 180, note + ' icons outside the bar');
    near(layout.effects.y, layout.bar.top, note + ' icons start at the bar top');
  }
});

test('the bar is as long as set on every hero, or grows with him, and the icons stand the same way either way', () => {
  for (const verticalLengthByHero of [false, true]) for (const verticalBarLength of [30, 55, 100]) for (const icons of [1, 4]) {
    const settings = config({ verticalBarLength, verticalLengthByHero }), at = hero => api.verticalLayout(settings, 'enemy', hero, { icons });
    const note = [verticalLengthByHero, verticalBarLength, icons].join(' '), abrams = at('hero_atlas');
    near(abrams.bar.y1 - abrams.bar.y0, verticalBarLength, note + ' the set length is that of Abrams');
    for (const [hero, body] of Object.entries(BODIES)) {
      const layout = at(hero), length = layout.bar.y1 - layout.bar.y0;
      near(length, verticalBarLength * (verticalLengthByHero ? body[2] / 110 : 1), `${note} ${hero}`);
      assert.ok(Math.abs(layout.bar.y1 - BAR_END) <= 0.51, `${note} ${hero} ends where all do`);
      assert.deepEqual([layout.effects.scale, layout.effects.width, layout.effects.height], [abrams.effects.scale, abrams.effects.width, abrams.effects.height], `${note} ${hero} icons`);
    }
  }
});

test('nothing overlaps at full size, whatever the body, the side, the style and the length of the name', () => {
  for (const hero of Object.keys(BODIES)) for (const barSide of ['left', 'right']) for (const barStyle of ['none', 'original', 'old']) for (const wide of [40, 90, 174]) {
    const settings = config({ barSide, hpTextFormat: barStyle === 'none' ? 'number' : 'both' }, { barStyle, killBountyEnabled: true });
    const rows = barStyle === 'old' ? 4 : 0, at = api.verticalLayout(settings, 'enemy', hero, { rows }), charge = at.stamina;
    const nameAt = at.name.x + (at.right ? -1 : 1) * Math.max(0, wide / 2 - at.name.free);
    const boxes = {
      bar: [at.bar.x0, at.bar.y0, at.bar.x1, at.bar.y1],
      ult: [at.ult.x - 8, at.ult.y - 8, at.ult.x + 8, at.ult.y + 8],
      row: [at.row.x - at.row.width / 2, at.row.y - at.row.height / 2, at.row.x + at.row.width / 2, at.row.y + at.row.height / 2],
      name: [nameAt - wide / 2, at.name.top, nameAt + wide / 2, at.name.top + at.name.height],
      stamina: [charge.x - charge.cap / 2, charge.top, charge.x + charge.cap / 2, charge.top + charge.height],
      icons: [at.effects.x, at.effects.y, at.effects.x + at.effects.width, at.effects.y + at.effects.height],
      bounty: [100 + at.bounty.x - 40, at.bounty.top, 100 + at.bounty.x + 40, at.bounty.top + 24],
      rejuv: [at.rejuv.x - 12, at.rejuv.y - 12, at.rejuv.x + 12, at.rejuv.y + 12],
    };
    const names = Object.keys(boxes);
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      const a = boxes[names[i]], b = boxes[names[j]];
      assert.ok(!(a[0] < b[2] - 0.01 && b[0] < a[2] - 0.01 && a[1] < b[3] - 0.01 && b[1] < a[3] - 0.01), `${hero} ${barSide} ${barStyle}: ${names[i]} over ${names[j]}`);
    }
  }
});

test('every vertical window is at most eight regions, each in its part’s mode, inside the canvas, with the body in the marker', () => {
  for (const hero of Object.keys(BODIES)) for (const barSide of ['left', 'right']) for (const [name, sliders] of Object.entries(SLIDERS))
    for (const barStyle of ['none', 'old']) {
      const settings = config({ barSide, ...sliders }, { barStyle }), note = [hero, barSide, name, barStyle].join(' ');
      const drawn = api.windowFor(settings, 'enemy', true, hero);
      assert.ok(drawn.vertical && drawn.flat.vertical, note + ' is drawn upright');
      const marker = decode(api.markerColors(drawn.marker));
      assert.deepEqual([marker.version, marker.ht, marker.w, marker.h], [1, ...BODIES[hero].slice(0, 3)], note);
      const at = api.verticalLayout(settings, 'enemy', hero);
      assert.equal(marker.d, Math.min(63, at.push), note);
      assert.ok(marker.regions.length <= 8, note);
      const column = barSide === 'right' ? 3 : 2;
      for (const region of marker.regions) {
        assert.ok([1, column].includes(region.mode), `${note} mode ${region.mode}`);
        assert.ok(region.x + region.w <= 200 && region.y + region.h <= 206, note + ' inside the canvas');
      }
      assert.ok(marker.regions.some(region => region.mode === column), note + ' the bar moves with the hero\'s side');
      // Each part's box, moved to its place in the canvas, lies inside one region of its mode: the number with its
      // outline and the badge are never cut.
      for (const box of api.verticalBoxes(settings, 'enemy', hero)) {
        const part = box.parts[0], to = drawn.to[part], s = drawn.s;
        const moved = [box.x0 + to[0], box.y0 + to[1], box.x1 + to[0], box.y1 + to[1]];
        assert.ok(marker.regions.some(r => r.mode === box.mode && moved[0] >= r.x * s - 0.01 && moved[1] >= r.y * s - 0.01 &&
          moved[2] <= (r.x + r.w) * s + 0.01 && moved[3] <= (r.y + r.h) * s + 0.01), `${note} ${part} is cut`);
      }
    }
});

test('a horizontal marker carries an empty body and ignores the hero', () => {
  const settings = config({ hpType: 'horizontal', barOffsetX: -300 });
  const drawn = api.windowFor(settings, 'enemy', true, 'hero_inferno'), marker = decode(api.markerColors(drawn.marker));
  assert.deepEqual([marker.version, marker.ht, marker.w, marker.d, marker.h, marker.regions[0].mode], [1, 0, 0, 0, 0, 0]);
  assert.equal(drawn.vertical, undefined);
  assert.deepEqual(api.windowFor(settings, 'enemy', true), drawn);
  assert.equal(api.windowFor(config(), 'enemy', false, 'hero_inferno').marker, null, 'the standard edition has no Vertical');
});

// Where a plan draws the bar's fill, from what it writes and the panels it measured.
function drawnFill(facts, plan) {
  const g = facts.geometry, style = plan.styles.primary;
  const [wx, wy] = style.transform.match(/translate3d\(([-\d.]+)px, ([-\d.]+)px/).slice(1).map(Number);
  assert.ok(style.transform.endsWith('rotateZ(-90deg)'));
  const sx = parseFloat(style.uiScaleX) / 100, sy = parseFloat(style.uiScaleY) / 100;
  // The turn takes (x, y) to (y, -x), and the translation with it.
  const x = g.status.x + g.info.x + g.stack.x + g.primary.x + g.primary.width / 2 + wy;
  const y = g.status.y + g.info.y + g.stack.y + g.primary.y + g.primary.height / 2 - wx - (g.primary.height / 2 + 60) * (1 - sy);
  return { x, y, sx, sy, middle: x + (g.inner.y + g.inner.height / 2 - g.primary.height / 2) * sy };
}

test('the ultimate is centred over the drawn bar in every style, thickness and side', () => {
  const facts = api.facts();
  assert.equal(facts.hero, 'hero_inferno');
  for (const barSide of ['left', 'right']) for (const verticalThickness of [6, 14.4, 40]) for (const barStyle of ['none', 'original', 'old']) {
    const settings = config({ barSide, verticalThickness }, { barStyle }), note = [barSide, verticalThickness, barStyle].join(' ');
    // 2,500 HP: three OLD box rows.
    const input = barStyle === 'old' ? { ...facts, old: { total: 2500, spans: { shield: null, armor: null, healing: null, delta: null }, clipped: true } } : facts;
    const plan = api.plan(input, settings, { flat: true }), fill = drawnFill(facts, plan);
    const layout = api.verticalLayout(settings, 'enemy', 'hero_inferno');
    near(fill.x, layout.bar.x, note + ' bar x'); near(fill.y, layout.bar.y, note + ' bar y');
    near(fill.sx * 79, layout.bar.length, note + ' length'); near(fill.sy * 18, verticalThickness, note + ' thickness');
    const ult = parseFloat(plan.styles.ult.marginLeft) + 60 + 8, away = barSide === 'right' ? 1 : -1;
    // OLD boxes: 6 px a row from 2.5 px above the frame's lower edge (turned: its right edge), mirrored on the right.
    near(ult, barStyle === 'old' ? fill.x + away * (3 * 3 - 6.5) * fill.sy : fill.middle, note);
    assert.equal(!!(plan.old && plan.old.flip), barStyle === 'old' && barSide === 'right', note + ': OLD columns grow away from the hero');
    assert.equal(plan.classes.root.HPColorsV3VerticalRight, barSide === 'right' ? true : undefined, note);
  }
});

test('the drawn bar, not the panel around it, has the set length and starts at the top', () => {
  const facts = api.facts();
  // Native px along the bar: the fill box runs from 6 to 75 of the panel's 79, the ten OLD boxes to 74.95, plus the outline.
  for (const barStyle of ['none', 'original', 'old']) for (const barOutlineThickness of [0, 1, 6]) {
    const settings = config({ barOutlineThickness, barOutlineEnabled: barOutlineThickness > 0 }, { barStyle }), note = [barStyle, barOutlineThickness].join(' ');
    const input = barStyle === 'old' ? { ...facts, old: { total: 2500, spans: { shield: null, armor: null, healing: null, delta: null }, clipped: true } } : facts;
    const fill = drawnFill(facts, api.plan(input, settings, { flat: true })), layout = api.verticalLayout(settings, 'enemy', 'hero_inferno');
    const edge = barOutlineThickness, end = (barStyle === 'old' ? 74.95 : 75) + edge;
    // Turned, native 0 is at the bottom of the screen.
    const screenY = native => fill.y - (native - 39.5) * fill.sx;
    near(screenY(end), layout.bar.top, note + ' top');
    near(screenY(6 - edge) - screenY(end), settings.side.enemy.verticalBarLength, note + ' length');
  }
});

test('upright, the kill streak flame keeps its size against the smaller badge', () => {
  const facts = api.facts();
  for (const ultimateTimerEnabled of [true, false]) for (const ultSize of [10, 20, 30]) for (const [hpType, badge] of [['horizontal', 20], ['vertical', 16]]) {
    const { killStreak } = api.plan(facts, config({ hpType }, { ultimateTimerEnabled, ultSize }), { flat: true }).styles;
    const scale = killStreak ? Number(killStreak.preTransformScale2d) : 1;
    near(scale, (ultimateTimerEnabled ? ultSize / 20 : 1) * badge / 20, [hpType, ultSize, ultimateTimerEnabled].join(' '));
  }
});

test('upright, the percent stands as close to the number as it does in the horizontal window', () => {
  const facts = api.facts();
  const sideways = value => parseFloat(String(value).split(' ').at(-1));
  for (const hpType of ['horizontal', 'vertical']) for (const hpTextOutline of [1, 4]) {
    const { value, hpPercent } = api.plan(facts, config({ hpType, hpTextFormat: 'both', hpTextOutline }), { flat: true }).styles;
    const gap = sideways(value.padding) + (parseFloat(value.marginRight) || 0) + parseFloat(hpPercent.marginLeft) + sideways(hpPercent.padding);
    near(gap, Math.round(0.3 * parseFloat(value.fontSize)), hpType + ' ' + hpTextOutline);
  }
});

// Screen y of a point of a part, as the shader draws it at shrink sd, seen level: header and side column scale with the
// hero about the head line, which stands HT / sd below the middle.
const { mostScale: MOST_SCALE } = require('../settings/window.json').body, scaleAt = sd => Math.min(1 / sd, MOST_SCALE);
function onScreen(drawn, marker, box, y, sd) {
  const part = box.parts[0], to = drawn.to[part], s = drawn.s;
  const cx = (box.x0 + box.x1) / 2 + to[0], region = marker.regions.find(r => r.mode === box.mode && cx >= r.x * s && cx <= (r.x + r.w) * s &&
    y + to[1] >= r.y * s - 0.01 && y + to[1] <= (r.y + r.h) * s);
  assert.ok(region, part + ' has its region');
  const Y = region.Y + (y + to[1]) - region.y * s;
  if (!region.mode) return Y;
  const hung = marker.ht, q = scaleAt(sd);
  return 105 + hung / sd + q * (Y - 105 - hung);
}

test('the bar ends in one place under the panel, and bar and ultimate keep their proportions, at every shrink', () => {
  for (const hero of Object.keys(BODIES)) for (const barSide of ['left', 'right']) for (const barStyle of ['none', 'old'])
    for (const barOutlineThickness of [2, 10]) {
      const settings = config({ barSide, barOutlineThickness }, { barStyle }), note = [hero, barSide, barStyle, barOutlineThickness].join(' ');
      const drawn = api.windowFor(settings, 'enemy', true, hero), marker = decode(api.markerColors(drawn.marker));
      const layout = api.verticalLayout(settings, 'enemy', hero), boxes = api.verticalBoxes(settings, 'enemy', hero);
      const box = part => boxes.find(b => b.parts[0] === part);
      const at = sd => [onScreen(drawn, marker, box('bar'), layout.bar.top, sd), onScreen(drawn, marker, box('ult'), layout.ult.y + 8, sd),
        onScreen(drawn, marker, box('bar'), layout.bar.y1, sd)];
      const [bar, ult, end] = at(1);
      for (const sd of [0.8, 0.59, 0.4, 0.2]) {
        const [barThen, ultThen, endThen] = at(sd), q = scaleAt(sd);
        // 55 world units, wherever the shader may still scale freely.
        if (q * sd > 0.999) near((endThen - 105) * sd, 55, `${note} sd ${sd} end`);
        near(barThen - ultThen, q * (bar - ult), `${note} sd ${sd} ultimate`);
        near(endThen - barThen, q * (end - bar), `${note} sd ${sd} length`);
      }
    }
});

test('every part stands in the same place on every hero, at every distance', () => {
  for (const verticalBarLength of [55, 90]) for (const sd of [1, 0.8, 0.59, 0.4]) {
    const settings = config({ verticalBarLength });
    // World units from the middle of the number row up to the middle of the ultimate, and from the bar's top to the row's end.
    const seen = hero => {
      const drawn = api.windowFor(settings, 'enemy', true, hero), marker = decode(api.markerColors(drawn.marker));
      const layout = api.verticalLayout(settings, 'enemy', hero), boxes = api.verticalBoxes(settings, 'enemy', hero), box = part => boxes.find(b => b.parts[0] === part);
      const row = onScreen(drawn, marker, box('value'), layout.row.y, sd);
      return [row - onScreen(drawn, marker, box('ult'), layout.ult.y, sd), row - onScreen(drawn, marker, box('bar'), layout.bar.top, sd)].map(css => css * sd);
    };
    const abrams = seen('hero_atlas');
    for (const hero of Object.keys(BODIES)) seen(hero).forEach((value, i) => near(value, abrams[i], `${hero || 'dummy'} length ${verticalBarLength} sd ${sd}`));
  }
});

// Default settings (enemy): how far the column moves out, [left, right] for V1 and V2, then for OLD. The level and number
// row is 69 wide ("1,385" at 14.5 px with its outline room, and the badge); the stamina bar is never wider.
const PUSH = { hero_inferno: [[8, 7], [11, 11]], hero_atlas: [[3, 2], [6, 6]], hero_familiar: [[14, 13], [17, 17]],
  hero_krill: [[0, 0], [0, 0]], '': [[11, 10], [14, 14]] };

test('with default settings the column stays beside the body, moving out only as far as the level and number row needs', () => {
  for (const [hero, [plain, boxes]] of Object.entries(PUSH)) for (const [barStyle, want] of [['none', plain], ['original', plain], ['old', boxes]]) {
    const got = ['left', 'right'].map(barSide => api.verticalLayout(config({ barSide }, { barStyle }), 'enemy', hero).push);
    assert.deepEqual(got, want, `${hero || 'dummy'} ${barStyle}`);
  }
  const push = side => api.verticalLayout(config(side), 'enemy', 'hero_inferno').push;
  assert.ok(push({ hpTextFormat: 'percent' }) <= push({}), '100% is no wider than 1,385');
  assert.ok(push({ hpTextFormat: 'both' }) > push({}) + 20, '1,385 / 100% is');
  assert.equal(push({ verticalStatusSize: 250 }), push({}), 'status icons never count');
  assert.equal(push({ verticalNameSize: 40 }), push({}), 'a name above the ultimate does not count');
  // The player's own offsets move only what they name.
  for (const offsets of [{ verticalNameOffsetX: 40 }, { verticalNameOffsetX: -40 }, { verticalNameOffsetY: 24 }, { verticalHpTextOffsetX: 40 }, { verticalHpTextOffsetX: -40 }, { verticalHpTextOffsetY: 30 }])
    assert.equal(push(offsets), push({}), JSON.stringify(offsets));
});

test('the column never goes further out than the marker can say, and the size of a text does not move it', () => {
  for (const verticalHpTextSize of [7, 14.5, 40]) {
    const settings = config({ hpTextFormat: 'both', verticalHpTextSize }), layout = api.verticalLayout(settings, 'enemy', 'hero_inferno');
    assert.equal(layout.push, 35);
    assert.equal(decode(api.markerColors(api.windowFor(settings, 'enemy', true, 'hero_inferno').marker)).d, 35);
  }
});

test('like the game\u2019s own bar, the size of one part moves no other part', () => {
  const on = [{ killBountyEnabled: true, ultimateTimerEnabled: true }, { levelsVisible: true, pulseEnabled: true, pulseReadoutModifiers: true }];
  // [setting, is shared, values, parts it may move]
  const sizes = [['verticalHpTextSize', 0, [7, 32], []], ['pulseReadoutSize', 0, [7, 32], []], ['hpTextOutline', 0, [2, 8], ['row']], ['levelsVisible', 0, [false], ['row']], ['verticalNameSize', 0, [8, 40], ['name']],
    ['verticalNameOffsetY', 0, [-90, 90], ['name']], ['verticalHpTextOffsetY', 0, [-90, 90], ['row']], ['verticalStatusSize', 0, [30, 250], ['effects']], ['rejuvSize', 1, [10, 48], []], ['killBountySize', 1, [10, 30], ['bounty']],
    ['ultSize', 1, [5, 40], []], ['labelSize', 1, [50, 200], ['labels']], ['verticalGap', 0, [-60, 120], ['bar', 'ult', 'effects']], ['verticalOffsetY', 0, [-90, 90], ['bar', 'ult', 'effects']]];
  const at = settings => { const l = api.verticalLayout(settings, 'enemy', 'hero_atlas');
    return { bar: [l.bar.x, l.bar.y], ult: [l.ult.x, l.ult.y], row: [l.row.x, l.row.y], name: [l.name.x, l.name.top], stamina: [l.stamina.x, l.stamina.top], effects: [l.effects.x, l.effects.y], bounty: [l.bounty.x, l.bounty.top], rejuv: [l.rejuv.x, l.rejuv.y], labels: l.labels.flat() }; };
  for (const barSide of ['left', 'right']) {
    const still = at(config({ barSide, ...on[1] }, on[0]));
    for (const [key, shared, values, may] of sizes) for (const value of values) {
      const moved = at(config({ barSide, ...on[1], ...(shared ? {} : { [key]: value }) }, { ...on[0], ...(shared ? { [key]: value } : {}) }));
      for (const part of Object.keys(still)) if (!may.includes(part)) moved[part].forEach((x, i) => near(x, still[part][i], `${barSide} ${key} ${value} moves ${part}`));
    }
  }
});

// `icons` is the height the icons take at 100%: n stock icons are 30n in a line and 30 per pair in the block.
test('one line of status effects is as long as its icons, at most the bar; 2 x 2 is a square block that keeps the set size for four', () => {
  const effects = (side, icons, scales = {}) => api.verticalLayout(config(side, scales), 'enemy', 'hero_inferno', { icons }).effects;
  for (const barSide of ['left', 'right']) for (const verticalBarLength of [20, 55, 96, 130]) for (const verticalStatusSize of [30, 65, 90, 250]) {
    const side = { barSide, verticalBarLength, verticalStatusSize }, set = verticalStatusSize / 100;
    for (let n = 1; n <= 9; n++) {
      const note = JSON.stringify({ ...side, n }), line = effects(side, 30 * n), room = Math.max(verticalBarLength, 30 * set);
      const drawn = box => box.scale * box.shrink;
      assert.equal(line.scale, set, note + ' laid out at the set size, which is what the next reading measures');
      assert.ok(30 * n * drawn(line) <= room + 1e-9, note + ' longer than the bar');
      near(drawn(line), Math.min(set, room / (30 * n)), note + ' no smaller than it must be');
      near(line.width, 30 * drawn(line), note + ' one icon wide');
      const grid = effects({ ...side, verticalStatusLayout: 'grid' }, 30 * Math.ceil(n / 2)), most = Math.min(set, 150 / 61);
      if (n <= 4) near(drawn(grid), most, note + ' four keep their size in the block');
      assert.ok(30 * Math.ceil(n / 2) * drawn(grid) <= 61 * most + 1e-9 && grid.width <= 150 + 1e-9, note + ' the block stays in its room');
      // Shrunk about the middle of its laid-out box, the picture's corner at the bar's top stays where it was.
      for (const [box, tall] of [[line, 30 * n], [grid, 30 * Math.ceil(n / 2)]]) {
        near(box.inX, (box.boxWidth * box.scale - box.width) / 2, note + ' moved back sideways');
        near(box.inY, tall * box.scale * (1 - box.shrink) / 2, note + ' moved back up');
      }
      // Both hang on the bar: the edge next to it does not move when the icons shrink.
      for (const [box, full] of [[line, effects(side, 0)], [grid, effects({ ...side, verticalStatusLayout: 'grid' }, 0)]]) {
        near(barSide === 'left' ? box.x + box.width : box.x, barSide === 'left' ? full.x + full.width : full.x, note + ' beside the bar');
        assert.ok(box.width <= full.width + 1e-9 && box.height <= full.height + 1e-9, note + ' inside the room the window keeps');
      }
    }
  }
  near(effects({}, 0, { statusScaleFixation: 250 }).width, 75 * 0.65, 'a line is as wide as its largest icon');
  near(effects({ verticalStatusLayout: 'grid' }, 0, { statusScaleFixation: 250, statusScaleMalice: 200 }).width, 136 * 0.65, 'the block holds the two largest side by side');
});

test('in Vertical the critical growth of the turned bar is off', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'panorama', 'styles', 'hp_colors_v3_world.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const held = new Set(['enemy', 'health_critical', 'ShowCriticalState', 'WindowRoot', 'HPColorsV3Layout', 'HPColorsV3Core', 'HPColorsV3Vertical']);
  let best = -1, scale = null;
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const value = /pre-transform-scale2d:\s*([\d.]+)/.exec(body);
    if (!value) continue;
    for (const selector of selectors.split(',')) {
      if (!/#HPColorsV3MotionFrame #UnitHealthbar\s*$/.test(selector)) continue;
      const classes = selector.match(/\.[\w-]+/g) || [], rank = (selector.match(/#/g) || []).length * 100 + classes.length;
      if (classes.every(name => held.has(name.slice(1))) && rank >= best) { best = rank; scale = value[1]; }
    }
  }
  assert.equal(scale, '1');
});

// Each part of a vertical bar turns in its own frame. FRAME: the panel that turns and the box its origin is a percentage of.
const FRAME = { bar: 'stack', name: 'nameFrame', value: 'anchor', pulse: 'anchor', ult: 'ult', rejuv: 'rejuvAnchor', bounty: 'bountyAnchor',
  critical: 'criticalAnchor', assassinate: 'assassinateAnchor', unkillable: 'unkillableAnchor', stamina: 'staminaAnchor' };
function originOf(plan, part, layout) {
  const style = plan.styles[FRAME[part]], [x, y] = style.transformOrigin.split(' ').map(parseFloat);
  // An anchor's frame moved by its position (yesdaddy, 2026-12-30: tags, rejuvenator and bounty shake too; 2027-01-01: stamina).
  const [px, py] = style.position ? style.position.split(' ').map(parseFloat) : [0, 0];
  if (part !== 'ult') return [x * 18 - 800 + px, y * 18.1 - 800 + py];
  const box = layout.ult.size + 120;
  return [parseFloat(plan.styles.ult.marginLeft) + x / 100 * box, parseFloat(plan.styles.ult.marginTop) + y / 100 * box];
}
test('the damage shake moves every part as one piece, about the bar\u2019s top, and cuts nothing', () => {
  let packed = 0;
  for (const hero of Object.keys(BODIES)) for (const barSide of ['left', 'right']) for (const barStyle of ['none', 'old'])
    for (const [damageShakeStrength, sliders] of [[3, {}], [10, {}], [3, { verticalHpTextOffsetX: 98, verticalNameOffsetX: -60, verticalNameOffsetY: -90 }]]) {
      const settings = config({ barSide, ...sliders }, { barStyle, damageShakeStrength, damageShakeEnabled: true, killBountyEnabled: true,
        criticalIndicatorVisible: true, assassinateIndicatorVisible: true, unkillableIndicatorVisible: true, labelTilt: 20 }), note = [hero, barSide, barStyle, damageShakeStrength].join(' ');
      const drawn = api.windowFor(settings, 'enemy', true, hero), marker = decode(api.markerColors(drawn.marker)), boxes = api.verticalBoxes(settings, 'enemy', hero);
      const plan = api.plan({ ...api.facts(), hero, bounty: 1500 }, settings), layout = api.verticalLayout(settings, 'enemy', hero), s = drawn.s;
      const angle = damageShakeStrength * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
      const turned = (x, y, [px, py]) => [px + (x - px) * cos + (y - py) * sin, py - (x - px) * sin + (y - py) * cos];
      const bar = boxes.find(box => box.parts[0] === 'bar'), top = [bar.x1, bar.y0];
      for (const part of ['bar', 'name', 'value', 'ult', 'rejuv', 'bounty', 'critical', 'assassinate', 'unkillable', 'stamina']) {
        const box = boxes.find(entry => entry.parts[0] === part), to = drawn.to[part];
        assert.ok(box && plan.styles[FRAME[part]], `${note} ${part} is drawn`);
        const origin = originOf(plan, part, layout);
        assert.equal(plan.classes[FRAME[part]].HPColorsV3Swing, true, `${note} ${part} shakes`);
        if (Math.hypot(to[0] - drawn.to.bar[0], to[1] - drawn.to.bar[1]) > 1) packed++;
        const midX = (box.x0 + box.x1) / 2 + to[0], midY = (box.y0 + box.y1) / 2 + to[1];
        const region = marker.regions.find(r => r.mode === box.mode && midX >= r.x * s && midX <= (r.x + r.w) * s && midY >= r.y * s && midY <= (r.y + r.h) * s);
        for (const x of [box.x0, box.x1]) for (const y of [box.y0, box.y1]) {
          const inCanvas = turned(x + to[0], y + to[1], origin), onScreen = [inCanvas[0] - to[0], inCanvas[1] - to[1]], whole = turned(x, y, top);
          near(onScreen[0], whole[0], `${note} ${part} sideways`); near(onScreen[1], whole[1], `${note} ${part} up and down`);
          assert.ok(inCanvas[0] >= region.x * s - 0.01 && inCanvas[0] <= (region.x + region.w) * s + 0.01 &&
            inCanvas[1] >= region.y * s - 0.01 && inCanvas[1] <= (region.y + region.h) * s + 0.01, `${note} ${part} is cut`);
          if (part === 'bar') assert.ok(onScreen[1] >= top[1] - 0.01, note + ' the bar rises');
        }
      }
    }
  assert.ok(packed > 100, 'parts lie elsewhere in the canvas than on the screen: ' + packed);
});

test('a vertical bar\u2019s frame stands still while its parts shake, at the strength of the setting; without a bar the point stays', () => {
  const fx = world(), wiggle = panel => computed(panel, 'animationName') || 'none';
  fx.h.root.classes = ['player', 'enemy', 'hero_inferno', 'active_damage'];
  fx.advance(1700);
  const anchors = ['HPColorsV3RejuvenatorAnchor', 'HPColorsV3CriticalAnchor', 'HPColorsV3AssassinateAnchor', 'HPColorsV3UnkillableAnchor', 'HPColorsV3StaminaAnchor'].map(id => fx.stage.FindChild(id));
  const parts = ['stack', 'nameFrame', 'anchor'].map(key => fx[key]).concat(fx.ult, anchors);
  anchors.forEach((anchor, i) => assert.ok(anchor, 'anchor ' + i));
  assert.ok(anchors[4].FindChild('StaminaContainer'), 'the stamina shakes in its anchor');
  assert.equal(wiggle(fx.motion), 'none');
  for (const panel of parts) assert.equal(wiggle(panel), 'active_damage_wiggle', panel.id || 'ultimate');
  for (const [key, value, expected] of [['damageShakeStrength', 10, 'HPColorsV3Shake10'], ['damageShakeEnabled', false, 'none']]) {
    editMenu(fx.net.menu, key, value);
    fx.advance(1700);
    for (const panel of parts) assert.equal(wiggle(panel), expected, key + ' ' + (panel.id || 'ultimate'));
    assert.equal(wiggle(fx.motion), 'none');
  }
  const hidden = config({ barVisible: false, barColorEnabled: true }), shown = config();
  assert.deepEqual(api.windowFor(hidden, 'enemy', true, 'hero_inferno').pivot.map(Math.round), api.windowFor(shown, 'enemy', true, 'hero_inferno').pivot.map(Math.round));
});

test('a panel reused for another hero takes the new body on the next tick', () => {
  const fx = world();
  const read = () => decode(fx.root.FindChild('HPColorsV3CanvasMarker').Children().filter(block => block.style.visibility !== 'collapse').map(block => block.style.backgroundColor));
  for (const hero of ['hero_familiar', 'hero_atlas']) {
    fx.h.root.classes = ['player', 'enemy', hero];
    fx.advance(200);
    assert.deepEqual([read().ht, read().w, read().h], BODIES[hero].slice(0, 3), hero);
  }
});

test('more stamina charges than the number row holds are drawn smaller', () => {
  const facts = api.facts(), settings = config();
  const cap = api.verticalLayout(settings, 'enemy', 'hero_inferno').stamina.cap;
  assert.equal(cap, 69);
  for (const [count, shrunk] of [[3, false], [6, false], [8, true], [12, true]]) {
    const plan = api.plan({ ...facts, stamina: Array(count).fill(false) }, settings, { flat: true });
    const widths = plan.styles.staminaIcons.map(icon => icon.width === undefined ? 8 : parseFloat(icon.width));
    assert.equal(widths[0] < 8, shrunk, `${count} charges`);
    assert.ok(count * (widths[0] + 2) <= cap + 0.01, `${count} charges stay within the row`);
  }
});

test('the name goes sideways exactly as far as its slider says, and takes nothing with it', () => {
  const facts = api.facts(), x = plan => Number(plan.styles.name.transform.match(/translate3d\(([-\d.]+)px/)[1]);
  for (const barSide of ['left', 'right']) for (const width of [40, 174]) {
    const seen = { ...facts, geometry: { ...facts.geometry, name: { ...facts.geometry.name, width, height: 16 } } };
    const drawn = verticalNameOffsetX => api.plan(seen, config({ barSide, verticalNameOffsetX }), { flat: true });
    const still = drawn(0), at = api.verticalLayout(config({ barSide }), 'enemy', 'hero_inferno');
    near(x(still), (at.right ? -1 : 1) * Math.max(0, width / 2 - at.name.free), `${barSide} ${width}: in the middle, a long name clear of the ultimate`);
    for (const offset of [-200, -80, 35, 200]) {
      const moved = drawn(offset), note = `${barSide} ${width} ${offset}`;
      near(x(moved) - x(still), offset, note);
      const rest = plan => ({ ...plan.styles, name: { ...plan.styles.name, transform: null } });
      assert.deepEqual(rest(moved), rest(still), note + ': nothing else');
      const areas = by => api.windowFor(config({ barSide, verticalNameOffsetX: by }), 'enemy', true, 'hero_inferno').areas;
      const from = areas(0), to = areas(offset);
      for (const part of Object.keys(from)) near(to[part].x0 - from[part].x0, part === 'name' ? offset : 0, `${note} ${part} on the screen`);
    }
  }
});

test('name and HP number are as far from the bar on every hero, also on the widest', () => {
  for (const barSide of ['left', 'right']) for (const verticalGap of [0, 6, 40]) {
    const from = hero => { const at = api.verticalLayout(config({ barSide, verticalGap, verticalHpTextOffsetX: 98 }), 'enemy', hero);
      return [at.name.x, at.row.x, at.stamina.x, at.rejuv.x, at.ult.x, at.effects.x].map(x => x - at.bar.x); };
    for (const hero of Object.keys(BODIES)) from(hero).forEach((x, i) => near(x, from('hero_inferno')[i], `${barSide} ${verticalGap} ${hero} ${i}`));
  }
  for (const hero of ['hero_inferno', 'hero_atlas', 'hero_familiar', '']) assert.equal(api.verticalLayout(config(), 'enemy', hero).head, 100, hero + ' has the name over his head');
});

test('Grow left and right hold one edge of name and HP number, whatever their length', () => {
  const facts = api.facts(), x = style => Number(style.transform.match(/translate3d\(([-\d.]+)px/)[1]);
  const side = { barSide: 'right', levelsVisible: false, verticalNameOffsetX: 60, verticalHpTextOffsetX: 60 };
  for (const [align, inCanvas, edge] of [['right', 'left', 0], ['left', 'right', 1], ['center', 'center', 0.5]]) for (const width of [40, 174]) {
    const seen = { ...facts, geometry: { ...facts.geometry, name: { ...facts.geometry.name, width, height: 16 } } };
    const settings = config({ ...side, verticalNameAlign: align, verticalHpTextAlign: align });
    const { styles } = api.plan(seen, settings, { flat: true }), at = api.verticalLayout(settings, 'enemy', 'hero_inferno');
    assert.deepEqual([styles.name.horizontalAlign, styles.name.textAlign, styles.row.horizontalAlign], [inCanvas, inCanvas, inCanvas], align);
    // The panel hangs on the canvas edge it is aligned to; the text ends its outline's room before the panel does.
    const room = parseFloat(styles.name.padding.split(' ')[1]), shift = edge === 0.5 ? -Math.max(0, width / 2 - at.name.free) : 0;
    near(x(styles.name) + edge * 200 + (1 - 2 * edge) * room, 160 + shift, `${align} ${width}: the name's edge`);
    near(x(styles.row) + edge * 200 + (1 - 2 * edge) * at.row.room, 160, `${align}: the number's edge`);
    const areas = api.windowFor(settings, 'enemy', true, 'hero_inferno').areas;
    if (align === 'right') assert.ok(areas.name.x0 <= 160 && areas.name.x0 > 150 && areas.value.x0 <= 160 && areas.value.x0 > 150, 'drawn from the edge on');
    if (align === 'left') assert.ok(areas.name.x1 >= 160 && areas.name.x1 < 170 && areas.value.x1 >= 160 && areas.value.x1 < 170, 'drawn up to the edge');
  }
});

test('a world bar turns, groups badge and number, columns its icons, and gives everything back', () => {
  const fx = world(), effects = fx.stage.FindChild('StatusEffects'), level = fx.level, value = fx.value;
  assert.ok(fx.root.BHasClass('HPColorsV3Vertical') && fx.root.BHasClass('HPColorsV3Window'));
  assert.ok(fx.primary.style.transform.endsWith('rotateZ(-90deg)'));
  assert.ok(effects.BHasClass('HPColorsV3FxColumn') && !effects.BHasClass('HPColorsV3FxColumnRight'));
  assert.equal(effects.style.uiScaleX, '65%');
  assert.ok(value.GetParent() === fx.row && level.GetParent() === fx.row, 'both in the readout row');
  assert.ok(fx.row.children.indexOf(level) < fx.row.children.indexOf(value), 'badge before number');
  assert.equal(value.style.marginLeft, undefined, 'the label keeps its outline room');
  assert.ok(parseFloat(value.style.padding) >= 5);
  const marker = fx.root.FindChild('HPColorsV3CanvasMarker');
  const read = () => decode(marker.Children().filter(block => block.style.visibility !== 'collapse').map(block => block.style.backgroundColor));
  assert.deepEqual([read().ht, read().w, read().h], BODIES.hero_inferno.slice(0, 3));
  // Another hero takes the overlay: the window follows its body.
  fx.h.root.classes = ['player', 'enemy', 'hero_familiar'];
  fx.advance(1700); fx.advance(1700);
  assert.deepEqual([read().ht, read().w, read().h], BODIES.hero_familiar.slice(0, 3));
  // Back to Horizontal with the same overlay.
  fx.h.$.vertical = null;
  fx.edit('barStyle', 'original'); fx.advance(1700); fx.advance(1700);
  assert.ok(!fx.root.BHasClass('HPColorsV3Vertical'));
  assert.ok(value.GetParent() === fx.row && level.GetParent() === fx.info);
  assert.ok(fx.stage.FindChild('StaminaContainer'), 'the stamina is back on the stage, out of its anchor');
  assert.ok(!effects.BHasClass('HPColorsV3FxColumn'));
  for (const key of ['uiScaleX', 'width', 'height', 'transform']) assert.ok(!effects.style[key], 'icons ' + key);
  assert.ok(!/rotateZ\(-90deg\)/.test(fx.primary.style.transform || ''));
  // And released: the stock parents, no inline leftovers.
  fx.h.$.vertical = undefined;
  fx.edit('barStyle', 'none'); fx.advance(1700);
  assert.ok(level.GetParent() === fx.row);
  fx.edit('enabled', false); fx.advance(1700);
  assert.ok(value.GetParent() === fx.info && level.GetParent() === fx.info && fx.name.GetParent() === fx.stage);
  for (const [panel, keys] of [[fx.primary, ['transform', 'uiScaleX', 'uiScaleY']], [effects, ['transform', 'uiScaleX', 'uiScaleY', 'width', 'height']],
    [fx.ult, ['marginLeft', 'marginTop']], [level, ['border', 'marginLeft']], [value, ['padding', 'transform']]])
    for (const key of keys) assert.ok(!panel.style[key], `${panel.id || 'panel'} ${key} left as ${panel.style[key]}`);
  for (const name of ['HPColorsV3Vertical', 'HPColorsV3VerticalRight', 'HPColorsV3Window']) assert.ok(!fx.root.BHasClass(name), name);
});

test('OLD box rows stack the other way for a bar on the right', () => {
  for (const [barSide, first] of [['left', 2 / 3], ['right', 0]]) {
    const fx = fixture({ classes: ['player', 'enemy', 'hero_inferno'], transformScript: source });
    fx.h.$.vertical = { ...VERTICAL, barSide };
    engineLines(fx, 2500); fx.advance(1800);
    fx.edit('barStyle', 'old'); fx.advance(1700); fx.advance(1700);
    const rows = fx.primary.FindChild('HPColorsV3PipGrid').FindChild('HPColorsV3PipEmpty').children;
    assert.equal(rows.length, 3);
    // Row 0 (the first 1,000 HP) is the one beside the hero: the grid's lower edge on the left, its upper on the right.
    near(parseFloat(rows[0].style.position.split(/\s+/)[1]), first * 100, barSide);
  }
});

test('the number row moves by exactly its own offsets, and nothing else of the layout does', () => {
  const place = (x, y) => {
    const settings = config({ verticalHpTextOffsetX: x, verticalHpTextOffsetY: y }), layout = api.verticalLayout(settings, 'enemy', 'hero_atlas');
    const box = api.verticalBoxes(settings, 'enemy', 'hero_atlas').find(entry => entry.parts[0] === 'value');
    return { row: [layout.row.x, layout.row.y], box: [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2], rest: JSON.stringify([layout.bar, layout.ult, layout.name, layout.stamina, layout.effects]) };
  };
  const still = place(0, 0);
  for (const [x, y] of [[40, 0], [-75, 0], [0, 60], [-200, -210], [200, 210]]) {
    const moved = place(x, y);
    for (const part of ['row', 'box']) { near(moved[part][0] - still[part][0], x, `${part} across`); near(moved[part][1] - still[part][1], y, `${part} down`); }
    assert.equal(moved.rest, still.rest, 'the other parts stay');
  }
});

// Where a panel's middle lies after its transform: rotateZ turns the translation too (measured in the game).
function middle(style, x, y) {
  const [, dx, dy] = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(style.transform).map(Number), tilt = Number((/rotateZ\(([-\d.]+)deg/.exec(style.transform) || [])[1] || 0) * Math.PI / 180;
  return [x + dx * Math.cos(tilt) - dy * Math.sin(tilt), y + dx * Math.sin(tilt) + dy * Math.cos(tilt)];
}
test('each vertical offset moves its own part, exactly as far as it says, and nothing else', () => {
  const facts = { ...api.facts(), level: 7 }, read = (side, shared, hp) => {
    const settings = config({ levelsVisible: true, ...side }, shared), input = hp ? { ...facts, fraction: hp } : facts;
    const plan = api.plan(input, settings), to = api.windowFor(settings, 'enemy', true, 'hero_inferno').to, { styles } = plan, row = middle(styles.row, 0, 0);
    // A moved level widens the row by its padding on all sides, in a frame without its 800 px of padding.
    assert.equal(styles.anchor.padding, styles.row.padding && '0px');
    const pad = parseFloat(styles.row.padding || '0'), wide = pad ? 800 - pad : 0, level = styles.level.transform ? middle(styles.level, 0, 0) : [0, 0], pulse = hp ? to.pulse : to.value;
    row[0] -= { left: wide, center: 0, right: -wide }[styles.row.horizontalAlign]; row[1] -= wide;
    const staminaAt = styles.staminaAnchor.position.split(' ').map(parseFloat);
    return { ult: [parseFloat(styles.ult.marginLeft) - to.ult[0], parseFloat(styles.ult.marginTop) - to.ult[1]], stamina: [staminaAt[0] - to.stamina[0], staminaAt[1] - to.stamina[1]],
      number: [row[0] - pulse[0], row[1] - pulse[1]], level: [row[0] - pulse[0] + level[0], row[1] - pulse[1] + level[1]], name: middle(styles.name, -to.name[0], -to.name[1]) };
  };
  const pulse = { pulseEnabled: true, pulseReadoutModifiers: true, pulseThreshold: 50, pulseReadout: true };
  for (const [keys, moved, hp] of [['verticalUltOffset', ['ult']], ['verticalStaminaOffset', ['stamina']], ['verticalLevelOffset', ['level']], ['verticalPulseReadoutOffset', ['number', 'level'], 0.2]])
    for (const verticalHpTextAlign of ['left', 'center', 'right']) for (const [x, y] of [[35, -20], [-200, 210]]) {
      const own = { ...pulse, verticalHpTextAlign }, still = read(own, {}, hp), change = { [keys + 'X']: x, [keys + 'Y']: y }, after = read({ ...own, ...change }, change, hp);
      for (const part of Object.keys(still)) for (const axis of [0, 1]) near(after[part][axis] - still[part][axis], moved.includes(part) ? [x, y][axis] : 0, `${keys} ${x} ${y}: ${part} ${axis}`);
    }
});
test('a tilt turns name, HP number and labels in their place, and the canvas keeps room for them', () => {
  const facts = api.facts();
  for (const hero of ['hero_inferno', 'hero_krill']) for (const barSide of ['left', 'right']) for (const align of ['left', 'center', 'right']) for (const tilt of [-5, 25, 90]) {
    const make = turn => config({ barSide, hpTextFormat: 'both', verticalNameAlign: align, verticalHpTextAlign: align, hpTextTilt: turn }, { nameTilt: turn, labelTilt: turn, labelSize: 150 });
    const level = make(0), settings = make(tilt), note = [hero, barSide, align, tilt].join(' ');
    const seen = at => api.windowFor(at, 'enemy', true, hero), drawn = seen(settings), marker = decode(api.markerColors(drawn.marker)), s = drawn.s;
    assert.ok(drawn.vertical, note);
    for (const width of [30, 174]) {
      const input = { ...facts, hero, geometry: { ...facts.geometry, name: { ...facts.geometry.name, width, height: 18 } } };
      const plan = at => api.plan(input, at).styles, grows = { left: 0, center: 0.5, right: 1 }[plan(settings).name.horizontalAlign], x = 200 * grows;
      const now = middle(plan(settings).name, x, 45 + 9), before = middle(plan(level).name, x, 45 + 9), to = drawn.to.name, from = seen(level).to.name;
      near(now[0] - to[0], before[0] - from[0], note + ' name x'); near(now[1] - to[1], before[1] - from[1], note + ' name y');
      // The edge the text grows from stays, so a long name starts where a short one does (yesdaddy, 2026-12-30).
      assert.equal(plan(settings).name.transformOrigin, grows * 100 + '% 50%', note);
      const a = tilt * Math.PI / 180, corners = [-grows * width, (1 - grows) * width].flatMap(cx => [-9, 9].map(cy => [now[0] + cx * Math.cos(a) - cy * Math.sin(a), now[1] + cx * Math.sin(a) + cy * Math.cos(a)]));
      assert.ok(marker.regions.some(r => corners.every(([cx, cy]) => cx >= r.x * s && cx <= (r.x + r.w) * s && cy >= r.y * s && cy <= (r.y + r.h) * s)), note + ' name is cut at ' + width);
      // The label turns about its panel's middle (x 85), its text's middle lies 7.5 px left of that at 150 %:
      // the anchor makes up the difference, so the text's middle stays where the level label's is.
      const label = plan(settings).criticalAnchor, flat = plan(level).criticalAnchor, apart = -7.5;
      assert.equal(label.transform, undefined, note + ': the shake owns the anchor\'s transform');
      assert.equal(plan(settings).critical.preTransformRotate2d, tilt + 'deg', note);
      const [lx, ly] = label.position.split(' ').map(parseFloat), [fx, fy] = flat.position.split(' ').map(parseFloat);
      const t = drawn.to.critical, f = seen(level).to.critical;
      near(lx - t[0] + apart * Math.cos(a), fx - f[0] + apart, note + ' label x'); near(ly - t[1] + apart * Math.sin(a), fy - f[1], note + ' label y');
      near(middle(plan(settings).row, 0, 0)[0] - drawn.to.value[0], middle(plan(level).row, 0, 0)[0] - seen(level).to.value[0], note + ' row x');
    }
  }
});
test('the parts at the ends of all their sliders at once still get a vertical bar', () => {
  for (const hero of Object.keys(BODIES)) for (const barSide of ['left', 'right']) for (const sign of [-1, 1]) for (const tilt of [0, 45]) {
    const ends = Object.fromEntries(['verticalUltOffset', 'verticalStaminaOffset', 'verticalLevelOffset', 'verticalPulseReadoutOffset'].flatMap((key, i) => [[key + 'X', (i % 2 ? sign : -sign) * 200], [key + 'Y', sign * 210]]));
    const settings = config({ ...(sign > 0 ? SLIDERS.most : SLIDERS.least), barSide, levelsVisible: true, pulseEnabled: true, pulseReadoutModifiers: true, hpTextTilt: tilt, ...ends }, { ...ends, nameTilt: tilt, labelTilt: tilt, labelSize: 200, ultSize: 40 });
    assert.ok(api.windowFor(settings, 'enemy', true, hero).vertical, [hero, barSide, sign, tilt].join(' '));
  }
});
// Beta 17 (yesdaddy, 2026-12-30): the flame stood 8 px right of the badge, past the ultimate's region, and a sliver of it
// showed in the next region. A 32 px flame in a 16 px badge is not centred by horizontal-align; its margin centres it.
test('the kill-streak flame stands over the middle of the upright badge, inside the ultimate\u2019s part of the canvas', () => {
  const fx = world(), flame = fx.ult.FindChild('KillStreakIndicator');
  assert.ok(flame.GetParent() === fx.ult, 'adopted into the badge');
  fx.h.root.AddClass('has_killstreak');
  const k = parseFloat(flame.style.preTransformScale2d), content = 16;
  const left = -content / 2 + parseFloat(computed(flame, 'marginLeft')), top = -content / 2 + parseFloat(computed(flame, 'marginTop'));
  const middle = [left + 16, top + 22.5], half = [16 * k, 22.5 * k];
  near(middle[0], 0, 'flame across');
  const settings = config(), layout = api.verticalLayout(settings, 'enemy', 'hero_inferno');
  const box = api.verticalBoxes(settings, 'enemy', 'hero_inferno').find(entry => entry.parts[0] === 'ult');
  const drawn = [layout.ult.x + middle[0] - half[0], layout.ult.y + middle[1] - half[1], layout.ult.x + middle[0] + half[0], layout.ult.y + middle[1] + half[1]];
  assert.ok(drawn[0] >= box.x0 - 0.01 && drawn[1] >= box.y0 - 0.01 && drawn[2] <= box.x1 + 0.01 && drawn[3] <= box.y1 + 0.01,
    `flame ${drawn.map(v => v.toFixed(2))} in ult box ${[box.x0, box.y0, box.x1, box.y1].map(v => v.toFixed(2))}`);
});
// yesdaddy, 2026-12-30: "Stamina also doesn't have a tilt setting". 2027-01-01, on beta 18: "Stamina seems to rotate around a
// point above the actual indicator rather than the center of it": the stock pips sit at the bottom of their container.
test('stamina tilt turns the dash charges about their middle, keeps their place, and the canvas has room for them', () => {
  const facts = { ...api.facts(), stamina: [false, false, true] };
  const stock = fs.readFileSync(path.join(__dirname, '..', 'panorama', 'styles', 'unit_status_v2.css'), 'utf8');
  const [, above, , below] = /\n\.StaminaPip\s*\{[^}]*margin:\s*([\d.]+)px\s+([\d.]+)px\s+([\d.]+)px/.exec(stock).map(Number);
  const drop = (above - below) / 2;
  assert.ok(drop > 5, 'the stock pips lie below their container\u2019s middle: ' + drop);
  for (const hpType of ['horizontal', 'vertical']) for (const tilt of [0, 30, -90]) {
    const flat = config({ hpType }), turned = config({ hpType, staminaTilt: tilt }), note = hpType + ' ' + tilt;
    const style = api.plan(facts, turned).styles.stamina || {};
    assert.equal(style.preTransformRotate2d, tilt ? tilt + 'deg' : undefined, note);
    // Where the pips' middle is drawn on the screen: pre-transform-rotate2d turns the container about its own middle,
    // then its translation and its anchor's position move it; the canvas offset of a packed part is taken off.
    const pips = (c, angle) => {
      const styles = api.plan(facts, c).styles, s = styles.stamina || {}, anchor = styles.staminaAnchor || {};
      const to = (api.windowFor(c, 'enemy', true, facts.hero || '').to || {}).stamina || [0, 0];
      const [, x, y] = (/translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(s.transform || '') || [0, 0, 0]).map(Number);
      const [px, py] = anchor.position ? anchor.position.split(' ').map(parseFloat) : [0, 0], a = angle * Math.PI / 180;
      return [x + px - to[0] - drop * Math.sin(a), y + py - to[1] + drop * Math.cos(a)];
    };
    const [sx, sy] = pips(turned, tilt), [lx, ly] = pips(flat, 0);
    near(sx, lx, note + ': the charges stay in place, across'); near(sy, ly, note + ': the charges stay in place, down');
    if (hpType !== 'vertical') continue;
    const at = api.verticalLayout(turned, 'enemy', 'hero_inferno').stamina, box = api.verticalBoxes(turned, 'enemy', 'hero_inferno').find(entry => entry.parts[0] === 'stamina');
    const a = tilt * Math.PI / 180, mx = at.x, my = at.top + at.height / 2;
    for (const cx of [-at.cap / 2, at.cap / 2]) for (const cy of [-at.height / 2, at.height / 2]) {
      const x = mx + cx * Math.cos(a) - cy * Math.sin(a), y = my + cx * Math.sin(a) + cy * Math.cos(a);
      assert.ok(x >= box.x0 - 0.01 && x <= box.x1 + 0.01 && y >= box.y0 - 0.01 && y <= box.y1 + 0.01, `${note}: corner ${x.toFixed(1)},${y.toFixed(1)} is cut`);
    }
  }
});
test('panels that turn or shake have room for what is drawn past their box', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', 'panorama', 'styles', file), 'utf8').replace(/\s+/g, ' ');
  const bar = /width: 199px; height: 138px; padding: 60px; margin-top: 5px;/, badge = /width: 136px; height: 136px; padding: 60px;/;
  for (const file of ['hp_colors_v3_world.css', 'hp_colors_v3_menu.css']) { assert.match(read(file), bar, file); assert.match(read(file), badge, file); }
});
test('the native HP number, shown when ours is off, keeps the other parts where they are', () => {
  for (const barSide of ['left', 'right']) for (const hero of Object.keys(BODIES)) {
    const at = hpTextVisible => { const l = api.verticalLayout(config({ barSide, hpTextVisible }), 'ally', hero); return [l.bar.x, l.bar.y, l.name.x, l.name.top, l.stamina.top, l.rejuv.y, ...l.labels.flat()]; };
    assert.deepEqual(at(false), at(true), barSide + ' ' + hero);
    const l = api.verticalLayout(config({ barSide, hpTextVisible: false }), 'ally', hero);
    assert.ok(l.native >= l.name.top + l.name.height - 1 && l.native + 30 <= l.stamina.top + 1, 'the number stands between the name and the dash charges');
  }
});

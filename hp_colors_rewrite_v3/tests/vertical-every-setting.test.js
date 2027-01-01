// HP type Vertical against settings/schema.json: every row of a hero bar, with its `requires` met and the part it styles
// in the facts, changes what a vertical bar draws; a horizontal-only row changes nothing; and each vertical offset
// moves its own part only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { fixture } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { enableCanvasWindow } = require('../tools/stage-scripts');
const { decode } = require('./marker-fixture');
const SCHEMA = require('../settings/schema.json');

const RENDERER = 'panorama/scripts/hp_colors_v3_renderer.js';
const VERTICAL = { hpType: 'vertical', barSide: 'left', verticalBarLength: 55, verticalLengthByHero: false, verticalThickness: 14.4, verticalGap: 6, verticalOffsetY: 0,
  verticalStatusSize: 65, verticalNameSize: 14, verticalNameOffsetX: 0, verticalNameOffsetY: 0, verticalNameAlign: 'center', verticalHpTextAlign: 'center', verticalHpTextSize: 14.5, verticalHpTextOffsetX: 0, verticalHpTextOffsetY: 0 };
const SIDES = ['enemy', 'ally'], HERO = 'hero_inferno';
const clone = value => JSON.parse(JSON.stringify(value));

// The window edition: the standard one has no Vertical.
function source(relative, text) {
  return relative.endsWith('hp_colors_v3_renderer.js') ? enableCanvasWindow(fs.readFileSync(path.join(__dirname, '..', RENDERER), 'utf8')) : text;
}
const fx = fixture({ classes: ['player', 'enemy', HERO], transformScript: source });
fx.advance(1700); fx.advance(1700);
const api = fx.api;
const PUBLISHED = latestPublishedConfig(fx.net.menu.harness).settings;
function config(side = {}, shared = {}) {
  const made = clone(PUBLISHED);
  Object.assign(made.shared, shared);
  for (const name of SIDES) Object.assign(made.side[name], VERTICAL, side);
  return made;
}

// ====== ROWS ======
const EXCLUDED = [
  [/^(neutral|smallCamp|mediumCamp|largeCamp)/, 'neutral camps, not a hero bar'],
  [/^(objective|guardian|walker|baseGuardian|shrine)/, 'objectives, not a hero bar'],
  [/^hud/, 'the player\'s own HUD, drawn by hp_colors_v3_hud.js'],
  [/^pickup(Size|Spacing)$/, 'top bar pickup icons, drawn by hp_colors_v3_timers_hud.js'],
];
const ROWS = SCHEMA.filter(row => !EXCLUDED.some(([pattern]) => pattern.test(row.key)));
const BY_KEY = Object.fromEntries(SCHEMA.map(row => [row.key, row]));
const horizontalOnly = row => (row.requires || []).some(need => need.key === 'hpType' && !need.is.includes('vertical'));
// Rows a vertical bar offers that change nothing on it. Each is a defect: the menu lets the player move the control.
const NO_EFFECT = {
  pickupOffsetX: 'the vertical icon column does not read it; only the top bar\'s pickup icons move',
  pickupOffsetY: 'the vertical icon column does not read it; only the top bar\'s pickup icons move',
};
// What a row's part needs besides its `requires`.
const TEAM_COLOURED = { nameColorEnabled: true, nameColorMode: 'team' };
// At the default size and offsets the low-health number is where the usual one is.
const CONTEXT = { teamAmberColor: TEAM_COLOURED, teamSapphireColor: TEAM_COLOURED, pulseReadoutModifiers: { pulseReadoutSize: 24 } };

const holders = (settings, row) => row.side === 'shared' ? [settings.shared] : (row.side === 'enemy' ? ['enemy'] : SIDES).map(name => settings.side[name]);
// Meets every condition but the HP type, which stays vertical. Of alternatives, the first.
function meet(settings, requires = []) {
  for (const need of requires.map(entry => entry.any ? entry.any[0] : entry)) {
    if (need.key === 'hpType') continue;
    const row = BY_KEY[need.key];
    meet(settings, row.requires);
    for (const holder of holders(settings, row)) {
      if (need.is) { if (!need.is.includes(holder[need.key])) holder[need.key] = need.is[0]; }
      else if (need.above !== undefined) { if (!(holder[need.key] > need.above)) holder[need.key] = need.above + 2; }
      else holder[need.key] = true;
    }
  }
}
// Values clearly unlike `current`: the other choices, another colour, or three quarters of the way to the far bound.
function others(row, current) {
  if (row.type === 'boolean') return [!current];
  if (row.type === 'color') return [current === '#123456' ? '#654321' : '#123456'];
  if (row.type === 'enum') return row.options.map(option => option.value).filter(value => value !== current);
  const [least, most] = row.bounds, far = most - current >= current - least ? most : least;
  return [Math.round(Math.round((current + 0.75 * (far - current)) / row.step) * row.step * 1000) / 1000];
}

// ====== FACTS ======
// Every part exists: level, dash charges (one full), status effects, pickups, kill bounty, ultimate ready and charging,
// shields and the other layers with the OLD boxes' total, both teams, and health on each side of every threshold.
const FACTS = api.facts();
const OLD = { total: 2500, spans: { shield: [0.5, 0.6], armor: [0.6, 0.7], healing: [0.2, 0.3], delta: [0.3, 0.4] }, clipped: true };
const STATES = [[1, 360, false], [0.8, 360, false], [0.5, 180, false], [0.2, 180, true]];
function scenes(sideName) {
  return ['team1', 'team2'].flatMap(team => STATES.map(([fraction, ultimateAngle, critical]) => ({ ...FACTS, side: sideName, enemy: sideName === 'enemy', friend: sideName === 'ally', team,
    flags: { health_critical: critical, ShowCriticalState: critical }, fraction, fillCoverage: fraction, ultimateAngle,
    level: 10, stamina: [false, true, true], pickups: [0, 1, 2, 3], effects: 4, bounty: 1500, old: OLD })));
}
const SCENES = Object.fromEntries(SIDES.map(name => [name, scenes(name)]));

function middle(style, x, y) {
  // A vertical bar's anchors move by position: the shake owns their transform.
  const moved = /^([-\d.]+)px ([-\d.]+)px/.exec(style.position || '');
  if (moved) return [x + Number(moved[1]), y + Number(moved[2])];
  const [, dx, dy] = /translate3d\(([-\d.]+)px, ([-\d.]+)px/.exec(style.transform).map(Number), tilt = Number((/rotateZ\(([-\d.]+)deg/.exec(style.transform) || [])[1] || 0) * Math.PI / 180;
  return [x + dx * Math.cos(tilt) - dy * Math.sin(tilt), y + dx * Math.sin(tilt) + dy * Math.cos(tilt)];
}
// The panels a plan places by a translation, and the window's name for each.
const PLACED = { primary: 'bar', effects: 'effects', name: 'name', staminaAnchor: 'stamina', row: 'value', rejuvAnchor: 'rejuv', bountyAnchor: 'bounty',
  criticalAnchor: 'critical', assassinateAnchor: 'assassinate', unkillableAnchor: 'unkillable' };
// A class that is off and one that is not named are the same, as is an empty style.
const drawnOnly = value => JSON.parse(JSON.stringify(value === undefined ? null : value, (_, at) =>
  at === false || at && typeof at === 'object' && !Array.isArray(at) && !Object.keys(at).length ? undefined : at));
const plans = (settings, sideName) => SCENES[sideName].map(scene => {
  const { styles, classes, texts, old } = api.plan(scene, settings);
  return { styles, classes, texts, old };
});
// Everything the plan and the window say about one side.
const look = (settings, sideName) => drawnOnly({ window: api.windowFor(settings, sideName, true, HERO), plans: plans(settings, sideName) });
// What the player sees of it. The window packs parts into its canvas by shifting them (`to`) and the shader puts them
// back, so a shift alone is no change: each place is taken less its shift. `move` is where the whole bar goes.
function seen(settings, sideName) {
  const { to, move } = api.windowFor(settings, sideName, true, HERO), side = settings.side[sideName];
  return drawnOnly({ move, plans: plans(settings, sideName).map((plan, i) => {
    const styles = clone(plan.styles);
    for (const style of Object.values(styles)) delete style.transformOrigin;
    if (!to) return { ...plan, styles };
    const pulsing = side.pulseEnabled && side.pulseReadoutModifiers && side.hpTextVisible && Math.floor(SCENES[sideName][i].fraction * 100) <= side.pulseThreshold;
    for (const [key, part] of Object.entries(PLACED)) {
      const style = styles[key], shift = to[key === 'row' && pulsing ? 'pulse' : part];
      if (!style || !style.transform || !shift) continue;
      style.at = middle(style, -shift[0], -shift[1]).map(n => Math.round(n * 100));
      style.transform = style.transform.replace(/translate3d\([^)]*\)/, '');
    }
    if (styles.ult && to.ult) styles.ult = [parseFloat(styles.ult.marginLeft) - to.ult[0], parseFloat(styles.ult.marginTop) - to.ult[1]].map(n => Math.round(n * 100));
    // The game's own number, which a side with the HP number off keeps, is placed by margins.
    if (styles.value && !styles.value.washColor && to.native)
      styles.value = [parseFloat(styles.value.marginTop) - to.native[1], parseFloat(styles.value.marginRight) + to.native[0]].map(n => Math.round(n * 100));
    return { ...plan, styles };
  }) });
}

function baseFor(row, barStyle) {
  const settings = config(CONTEXT[row.key], barStyle ? { barStyle } : {});
  meet(settings, row.requires);
  return settings;
}
// The sides that differ, as `view` sees them, after `row` alone takes `value` in one holder, or in all with `which` undefined.
function changedSides(view, row, base, value, which) {
  const settings = clone(base);
  holders(settings, row).forEach((holder, i) => { if (which === undefined || i === which) holder[row.key] = value; });
  return SIDES.filter(name => !isDeepStrictEqual(view(settings, name), view(base, name)));
}

test('the facts draw a vertical bar on both sides', () => {
  for (const name of SIDES) {
    const settings = config({ barColorEnabled: true });
    assert.ok(api.windowFor(settings, name, true, HERO).vertical, name);
    for (const scene of SCENES[name]) assert.match(api.plan(scene, settings).styles.primary.transform, /rotateZ\(-90deg\)$/, name);
  }
});

test('every hero bar row that a vertical bar offers changes what it draws, on each side it has', () => {
  const wrong = [];
  for (const row of ROWS.filter(row => !horizontalOnly(row) && !NO_EFFECT[row.key])) {
    const base = baseFor(row);
    holders(base, row).forEach((holder, i) => {
      for (const value of others(row, holder[row.key])) {
        const changed = changedSides(seen, row, base, value, i), note = `${row.key}=${value}`;
        if (row.side === 'shared') { if (!changed.length) wrong.push(`${note}: nothing changes`); continue; }
        if (!changed.includes(SIDES[i])) wrong.push(`${note}: nothing changes for the ${SIDES[i]}`);
        if (changedSides(look, row, base, value, i).includes(SIDES[1 - i])) wrong.push(`${note} for the ${SIDES[i]}: changes the ${SIDES[1 - i]} too`);
      }
    });
  }
  assert.deepEqual(wrong, []);
});

test('a row for a horizontal bar, and a row listed as without effect, change nothing on a vertical one', () => {
  const wrong = new Set();
  assert.deepEqual(Object.keys(NO_EFFECT).filter(key => !ROWS.includes(BY_KEY[key])), [], 'listed rows are rows walked');
  for (const row of ROWS.filter(row => horizontalOnly(row) || NO_EFFECT[row.key]))
    for (const barStyle of ['none', 'old']) {
      // A row's own `requires` wins over the style asked for.
      const base = baseFor(row, barStyle), flat = clone(base);
      for (const name of SIDES) flat.side[name].hpType = 'horizontal';
      for (const value of others(row, holders(base, row)[0][row.key])) {
        const changed = changedSides(look, row, base, value);
        if (changed.length) wrong.add(`${row.key}=${value} (${base.shared.barStyle}): changes the ${changed.join(' and ')}`);
        // The same value and facts do show on a horizontal bar, so the silence above is the vertical bar's.
        if (!changedSides(look, row, flat, value).length) wrong.add(`${row.key}=${value} (${base.shared.barStyle}): nothing on a horizontal bar either`);
      }
    }
  assert.deepEqual([...wrong], []);
});

// The shader takes these from the marker: the plan says nothing of them.
test('the bar position moves every region of the vertical window, by what it says', () => {
  for (const [axis, key] of ['hpPositionX', 'hpPositionY'].entries()) for (const name of SIDES) {
    const regions = settings => decode(api.markerColors(api.windowFor(settings, name, true, HERO).marker)).regions;
    const still = regions(config()), moved = regions(config({ [key]: 90 }));
    assert.deepEqual(moved, still.map(region => ({ ...region, [axis ? 'Y' : 'X']: region[axis ? 'Y' : 'X'] + 90 })), `${name} ${key}`);
  }
});

// ====== OFFSETS ======
// Where each part stands on the screen: its place in the plan less the shift that packs it into the canvas.
function places(settings, sideName) {
  const scene = SCENES[sideName][0], { styles } = api.plan(scene, settings), { to } = api.windowFor(settings, sideName, true, HERO);
  const at = (style, part) => middle(style, -to[part][0], -to[part][1]);
  // A moved level pads its row, in a frame that then drops its own 800 px of padding.
  const pad = parseFloat(styles.row.padding || '0'), wide = pad ? 800 - pad : 0, row = middle(styles.row, -to.value[0], -to.value[1]);
  row[0] -= { left: wide, center: 0, right: -wide }[styles.row.horizontalAlign]; row[1] -= wide;
  const found = { bar: at(styles.primary, 'bar'), effects: at(styles.effects, 'effects'), name: at(styles.name, 'name'), stamina: at(styles.staminaAnchor, 'stamina'),
    ult: [parseFloat(styles.ult.marginLeft) - to.ult[0], parseFloat(styles.ult.marginTop) - to.ult[1]], number: row,
    critical: at(styles.criticalAnchor, 'critical'), assassinate: at(styles.assassinateAnchor, 'assassinate'), unkillable: at(styles.unkillableAnchor, 'unkillable'),
    rejuv: at(styles.rejuvAnchor, 'rejuv') };
  // The level leads the number's row; its own offset moves it within the row.
  if (styles.level) {
    const by = styles.level.transform ? middle(styles.level, 0, 0) : [0, 0];
    found.level = [row[0] + by[0], row[1] + by[1]];
  }
  if (styles.bountyAnchor) found.bounty = at(styles.bountyAnchor, 'bounty');
  return found;
}
// The level rides the number's row, so the number takes it along. The rejuvenator, the status labels and the kill
// bounty must stay when the name moves: with `above` in verticalLayout following verticalNameOffsetY they do not.
const OFFSETS = { verticalNameOffset: ['name'], verticalHpTextOffset: ['number', 'level'], verticalUltOffset: ['ult'], verticalLevelOffset: ['level'],
  verticalStaminaOffset: ['stamina'], criticalOffset: ['critical'], assassinateOffset: ['assassinate'], unkillableOffset: ['unkillable'], rejuvOffset: ['rejuv'], killBountyOffset: ['bounty'] };
for (const [stem, moved] of Object.entries(OFFSETS)) for (const [axis, letter] of ['X', 'Y'].entries()) {
  const key = stem + letter;
  test(`${key} moves ${moved.join(' and ')} by what it says, and nothing else`, () => {
    const row = BY_KEY[key], wrong = [];
    for (const barSide of ['left', 'right']) for (const barStyle of ['none', 'old']) for (const delta of [37, -53]) {
      // The ally's number is off by default.
      const settings = config({ barSide, hpTextVisible: true }, { barStyle, killBountyEnabled: true }), changed = clone(settings);
      for (const holder of holders(changed, row)) holder[key] += delta;
      for (const sideName of row.side === 'enemy' || stem === 'killBountyOffset' ? ['enemy'] : SIDES) {
        const before = places(settings, sideName), after = places(changed, sideName);
        for (const part of moved) if (sideName === 'enemy' || part !== 'level') assert.ok(before[part], `${sideName} has no ${part}`);
        for (const part of Object.keys(before)) {
          const by = [after[part][0] - before[part][0], after[part][1] - before[part][1]], want = [0, 0];
          if (moved.includes(part)) want[axis] = delta;
          if (Math.abs(by[0] - want[0]) > 0.01 || Math.abs(by[1] - want[1]) > 0.01)
            wrong.push(`${sideName} ${barSide} ${barStyle} ${delta}: ${part} moved ${by.map(n => Math.round(n * 100) / 100)}, not ${want}`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });
}

// HP type Vertical against settings/schema.json: every row of a hero bar, with its `requires` met and the part it styles
// in the facts, changes what a vertical bar draws; a horizontal-only row changes nothing; and each vertical offset
// moves its own part only. PROP: from any settings, a row changes its own parts only, and they carry the new value.
// Past bugs: a vertical bar ignored a tilt or a size; the size or place of one part moved others; the gap stopped working.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { fixture } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { windowRenderer } = require('./boot-layout');
const { decode } = require('./marker-fixture');
const { random, seeds, rowValue } = require('./seeded');
const SCHEMA = require('../settings/schema.json');

const VERTICAL = { hpType: 'vertical', barSide: 'left', verticalBarLength: 55, verticalLengthByHero: false, verticalThickness: 14.4, verticalGap: 6, verticalOffsetY: 0,
  verticalStatusSize: 65, verticalNameSize: 14, verticalNameOffsetX: 0, verticalNameOffsetY: 0, verticalNameAlign: 'center', verticalHpTextAlign: 'center', verticalHpTextSize: 14.5, verticalHpTextOffsetX: 0, verticalHpTextOffsetY: 0 };
const SIDES = ['enemy', 'ally'], HERO = 'hero_inferno';
const clone = value => JSON.parse(JSON.stringify(value));

// The window edition: the standard one has no Vertical.
function source(relative, text) {
  return relative.endsWith('hp_colors_v3_renderer.js') ? windowRenderer() : text;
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
const plans = (settings, sideName, hero = HERO, facts = SCENES[sideName]) => facts.map(scene => {
  const { styles, classes, texts, old } = api.plan({ ...scene, hero }, settings);
  return { styles, classes, texts, old };
});
// Everything the plan and the window say about one side.
const look = (settings, sideName) => drawnOnly({ window: api.windowFor(settings, sideName, true, HERO), plans: plans(settings, sideName) });
// What the player sees of it. The window packs parts into its canvas by shifting them (`to`) and the shader puts them
// back, so a shift alone is no change: each place is taken less its shift. `move` is where the whole bar goes.
function seen(settings, sideName, hero = HERO, facts = SCENES[sideName]) {
  const { to, move } = api.windowFor(settings, sideName, true, hero), side = settings.side[sideName];
  return drawnOnly({ move, plans: plans(settings, sideName, hero, facts).map((plan, i) => {
    const styles = clone(plan.styles);
    for (const style of Object.values(styles)) delete style.transformOrigin;
    if (!to) return { ...plan, styles };
    const pulsing = side.pulseEnabled && side.pulseReadoutModifiers && side.hpTextVisible && Math.floor(facts[i].fraction * 100) <= side.pulseThreshold;
    for (const [key, part] of Object.entries(PLACED)) {
      const style = styles[key], shift = to[key === 'row' && pulsing ? 'pulse' : part];
      if (!style || !(style.transform || style.position) || !shift) continue;
      style.at = middle(style, -shift[0], -shift[1]).map(n => Math.round(n * 100));
      delete style.position;
      if (style.transform) style.transform = style.transform.replace(/translate3d\([^)]*\)/, '');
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

// ====== OWNERSHIP ======
// A part is a key the plan styles, classes or writes. Each belongs to one owner; a part without one fails.
const OWNERS = {
  window: /^move$/,
  bar: /^(primary|outline|lines|lineWash|fill|delta|healing|shield|armor|deferred|killMarker|old|pulseOverlay|pipGrid|motion|stack)$|^class:(fill|pulseOverlay|pipGrid):|^class:root:HPColorsV3(Core|Layout|Window|Bounds|Bar|Outline|LinesHidden|KillMarker|Vertical)/,
  ult: /^(ult|ultBackground|ultReady|ultimateOverlay|ultimateFill|ultimateDark|killStreak)$|^class:(ult|killStreak):|^class:root:HPColorsV3(Ultimate|UltPlaced)/,
  number: /^(anchor|row|value|hpPercent)$|^class:(value|hpPercent|anchor):|^class:root:HPColorsV3HP|^text:hpPercent$/,
  level: /^level$|^class:root:HPColorsV3Level$/,
  name: /^(name|nameFrame)$|^class:root:HPColorsV3NameHidden$/,
  effects: /^effects$|^class:effects:|^class:root:HPColorsV3Fx/,
  pickups: /^pickup/,
  stamina: /^(stamina|staminaAnchor|staminaIcons)$|^class:stamina:/,
  rejuv: /^(rejuv|rejuvAnchor)$/,
  bounty: /^(bountyAnchor|bountyPill)$|^class:bountyAnchor:|^class:root:HPColorsV3KillBounty$|^text:bountyValue$/,
  critical: /^(critical|criticalAnchor)$|^class:criticalAnchor:/,
  assassinate: /^(assassinate|assassinateAnchor)$|^class:assassinateAnchor:/,
  unkillable: /^(unkillable|unkillableAnchor)$|^class:unkillableAnchor:/,
  shake: /^class:root:HPColorsV3Shake/,
};
const LABELS = ['critical', 'assassinate', 'unkillable'];
// Rows that may move a name only because a long centred one makes way for the ultimate.
const CENTRED_ONLY = /^(verticalGap|verticalThickness|ultSize|ultimateTimerEnabled)$/;
// The rows a vertical bar offers, by what they may change. The first match counts; a row without one fails.
// Everything: the row changes the column's own shape (a longer bar lifts the header, a wider number moves it out).
const MAY = [
  [/^(enabled|hpType|barSide|barStyle|hpTextFormat|verticalBarLength|verticalLengthByHero)$/, Object.keys(OWNERS)],
  [/^damageShake/, ['shake']],
  [/^hpPosition/, ['window']],
  // The header stays where it is while the bar, and what stands beside it, moves.
  [/^verticalOffsetY$/, ['bar', 'ult', 'effects']],
  // These move the ultimate toward or away from a long centred name, which then keeps clear of it.
  [/^vertical(Gap|Thickness)$/, ['bar', 'ult', 'effects', 'name']],
  [/^barOutline(Enabled|Thickness)$/, ['bar', 'effects']],
  [/^(barOutline|barArmor|barDelta|barHealing|barDeferred|barShield|lineColor|lineOpacity|linesVisible|killMarker)/, ['bar']],
  [/^(barColor|barVisible|pulseEnabled|pulseThreshold|pulseBpm|pulseColor|pulseHideBar|pulseIntensity|highThreshold|midThreshold|lowThreshold)/, ['bar', 'ult', 'number']],
  [/^(pulseReadout|verticalPulseReadout|verticalHpText)/, ['number']],
  // The level stands in the number's row.
  [/^(hpText|levelsVisible|verticalLevelOffset)/, ['number', 'level']],
  [/^(nameColor|nameOutline|nameVisible|nameTilt|verticalName)/, ['name']],
  // The ultimate's size, which the timer row turns on; a long centred name keeps clear of it.
  [/^(ultSize|ultimateTimerEnabled)$/, ['ult', 'name']],
  [/^(ult|verticalUlt)/, ['ult']],
  [/^(statusScale|verticalStatus)/, ['effects']],
  [/^pickup(?!Offset)/, ['pickups']],
  [/^(stamina|verticalStamina)/, ['stamina']],
  [/^rejuv/, ['rejuv']],
  // The rejuvenator stands beside the bounty.
  [/^killBountyEnabled$/, ['bounty', 'rejuv']],
  [/^killBounty/, ['bounty']],
  [/^label/, LABELS],
  ...LABELS.map(name => [new RegExp('^' + name), [name]]),
  [/^team(Amber|Sapphire)Color$/, ['bar', 'ult', 'number', 'name', 'stamina']],
];
// What a row's own part shows for the new value, in one scene of the changed plan.
const shows = (part, key, text) => (after, value) => after[part] && after[part][key] !== undefined && text(value) !== null ? [after[part][key], new RegExp(text(value))] : null;
const turns = (part, key) => (after, value) => value && after[part] ? [String(after[part] && after[part][key]), new RegExp(`(^|rotateZ\\()${value}deg`)] : null;
const px = value => `^${value}px$`, ratio = per => value => `^${Math.round(value / per * 1000000) / 1000000}$`;
const CARRIES = {
  nameTilt: turns('name', 'transform'),
  hpTextTilt: (after, value) => value ? [[after.value, after.row].map(style => style && style.transform).join(' '), new RegExp(`rotateZ\\(${value}deg`)] : null,
  labelTilt: turns('critical', 'preTransformRotate2d'),
  rejuvTilt: turns('rejuv', 'transform'),
  killBountyTilt: turns('bountyPill', 'transform'),
  staminaTilt: turns('stamina', 'preTransformRotate2d'),
  rejuvSize: shows('rejuv', 'preTransformScale2d', ratio(24)),
  ultSize: shows('ultBackground', 'preTransformScale2d', ratio(20)),
  labelSize: shows('critical', 'uiScaleX', value => value !== 100 ? `^${value}%$` : null),
  verticalNameSize: shows('name', 'fontSize', px),
  // A low pulse with its own readout takes that readout's size.
  verticalHpTextSize: (after, value, side) => side.pulseEnabled && side.pulseReadoutModifiers ? null : shows('value', 'fontSize', px)(after, value),
};
const number = value => parseFloat(value || '0');
// A window that packs nothing leaves the plan's own place.
const spot = style => style.at ? style.at.map(n => n / 100) : middle(style, 0, 0);
// A size or place of the bar follows its row in proportion, whatever the other settings are.
const BAR_CARRIES = {
  verticalThickness: (before, after, from, to) => [number(after.uiScaleY) / number(before.uiScaleY), to / from, 0.001],
  verticalBarLength: (before, after, from, to) => [number(after.uiScaleX) / number(before.uiScaleX), to / from, 0.001],
  verticalGap: (before, after, from, to, right) => [spot(after)[0] - spot(before)[0], (right ? 1 : -1) * (to - from), 0.05],
  verticalOffsetY: (before, after, from, to) => [spot(after)[1] - spot(before)[1], to - from, 1.05],
};
// Equal but for rounding: places are in hundredths, and a style's numbers to a hundredth.
const NUMBERS = /-?\d+(?:\.\d+)?/g;
function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1.5;
  if (typeof a === 'string' && typeof b === 'string') {
    const one = a.match(NUMBERS) || [], two = b.match(NUMBERS) || [];
    return a.replace(NUMBERS, '#') === b.replace(NUMBERS, '#') && one.every((n, i) => Math.abs(n - two[i]) <= 0.011);
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => same(a[key], b[key]));
}
// One scene of `seen` as parts.
function parts({ styles = {}, classes = {}, texts = {}, old }) {
  const found = { ...styles };
  for (const [part, toggles] of Object.entries(classes)) for (const [name, on] of Object.entries(toggles)) found[name === 'HPColorsV3Swing' ? part + ':swing' : `class:${part}:${name}`] = on;
  for (const [part, text] of Object.entries(texts)) found['text:' + part] = text;
  if (old) found.old = old;
  return found;
}
const HEROES = ['', 'hero_inferno', 'hero_atlas', 'hero_krill', 'hero_ratking', 'hero_familiar', 'hero_newcomer'];
const WALKED = ROWS.filter(row => row.key !== 'hpType' && row.key !== 'enabled');
// Every row twice, and the rows that set a size four times more: only their largest values push other parts.
const SIZES = WALKED.filter(row => row.type === 'number' && /(Size|Outline|Thickness)$/.test(row.key));
const DRAWS = [...WALKED, ...WALKED, ...SIZES, ...SIZES, ...SIZES, ...SIZES];

test('from any settings, one row changes only its own parts, and they carry its new value', () => {
  const wrong = [];
  let cases = 0, unfit = 0;
  for (const seed of seeds(DRAWS.length)) {
    const rng = random(seed), row = DRAWS[(seed - 1) % DRAWS.length], settings = config({}, {});
    const share = rng.pick([0.1, 0.6]);
    for (const other of ROWS) for (const holder of holders(settings, other)) if (rng.chance(share)) holder[other.key] = rowValue(rng, other);
    for (const name of SIDES) settings.side[name].hpType = 'vertical';
    settings.shared.enabled = true;
    meet(settings, row.requires);
    const sideName = row.side === 'enemy' ? 'enemy' : rng.pick(SIDES), hero = rng.pick(HEROES), changed = clone(settings);
    // A size or a place shows what it pushes at the ends of its slider.
    const holder = row.side === 'shared' ? changed.shared : changed.side[sideName], from = holder[row.key];
    const to = row.type === 'number' && rng.chance(0.5) ? rng.pick(row.bounds) : rowValue(rng, row);
    if (from === to) continue;
    holder[row.key] = to;
    // Parts too far apart for the canvas leave the bar horizontal: the cut-off rules cover that.
    if (![settings, changed].every(at => api.windowFor(at, sideName, true, hero).vertical)) { unfit++; continue; }
    cases++;
    const may = horizontalOnly(row) || NO_EFFECT[row.key] ? [] : (MAY.find(([pattern]) => pattern.test(row.key)) || [])[1];
    const note = `seed ${seed}: ${row.key} ${from} -> ${to}, ${sideName} ${hero || 'dummy'}`;
    if (!may) { wrong.push(`${note}: the row has no entry in MAY`); continue; }
    // Full health of one team and critical health of the other: the shields, the critical flag and the low pulse.
    const facts = [SCENES[sideName][0], SCENES[sideName][SCENES[sideName].length - 1]];
    const before = seen(settings, sideName, hero, facts), after = seen(changed, sideName, hero, facts), strays = new Set();
    for (const [i, plan] of after.plans.entries()) {
      const was = parts(before.plans[i]), is = parts(plan);
      was.move = before.move; is.move = after.move;
      for (const part of new Set([...Object.keys(was), ...Object.keys(is)])) {
        const owner = Object.keys(OWNERS).find(name => OWNERS[name].test(part.replace(/:swing$/, '')));
        if (!owner) strays.add(`${part} has no owner`);
        else if ((!may.includes(owner) || owner === 'name' && CENTRED_ONLY.test(row.key) && settings.side[sideName].verticalNameAlign !== 'center')
          && !same(was[part], is[part])) strays.add(`${part} (${owner}) changes`);
      }
      const carried = CARRIES[row.key] && CARRIES[row.key](is, to, changed.side[sideName]);
      if (carried && !carried[1].test(String(carried[0]))) strays.add(`the part shows ${carried[0]}, not ${carried[1]}`);
      if (BAR_CARRIES[row.key] && was.primary && is.primary) {
        const [got, want, within] = BAR_CARRIES[row.key](was.primary, is.primary, from, to, settings.side[sideName].barSide === 'right');
        if (!(Math.abs(got - want) <= within)) strays.add(`the bar follows by ${got}, not ${want}`);
      }
    }
    if (strays.size) wrong.push(`${note}: ${[...strays].join(', ')}`);
  }
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} of ${cases} cases`);
  assert.ok(process.env.PROP_SEED || cases > DRAWS.length * 0.75 && unfit < cases / 4, `${cases} cases drawn, ${unfit} do not fit`);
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

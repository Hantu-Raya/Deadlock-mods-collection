'use strict';
// The window edition's reach holds the ends of all sliders together, so the renderer holds only the badges back. This
// proves it from the schema's bounds: a place only grows or shrinks with each slider it reads, so if every combination of
// slider ends stays inside, everything between does too. It fails when somebody widens a slider or grows a part.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { enableCanvasWindow } = require('../tools/stage-scripts');

// From the source, not the staged script: the switch is gone from a minified one.
const WINDOW = enableCanvasWindow(fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'));
const base = fixture({ classes: ['player', 'enemy', 'hero_krill'], transformScript: (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? WINDOW : text });
const api = base.api, menu = base.net.menu.harness, PUBLISHED = latestPublishedConfig(menu).settings;
const ROWS = Array.from(menu.$.HPColorsV3Settings.controls);
const rowOf = key => ROWS.find(row => row.key === key && row.side !== 'ally') || assert.fail('no setting ' + key);
const ends = key => { const row = rowOf(key); return row.type === 'boolean' ? [true, false] : row.type === 'enum' ? row.options.map(option => option.value) : [...new Set([...row.bounds])]; };

function* corners(keys, shared = {}, side = {}) {
  const config = structuredClone(PUBLISHED);
  Object.assign(config.shared, shared); Object.assign(config.side.enemy, side);
  yield* (function* choose(index) {
    if (index === keys.length) { yield config; return; }
    const target = rowOf(keys[index]).side === 'shared' ? config.shared : config.side.enemy;
    for (const value of ends(keys[index])) { target[keys[index]] = value; yield* choose(index + 1); }
  })(0);
}
const inside = (box, reach) => box.x0 > reach.x0 && box.y0 > reach.y0 && box.x1 < reach.x1 && box.y1 < reach.y1;
// The biggest status icons, and every label on.
const BIG = Object.fromEntries(ROWS.filter(row => row.side === 'shared' && row.type === 'number' && /^statusScale/.test(row.key)).map(row => [row.key, row.bounds[1]]));
assert.ok(Object.keys(BIG).length >= 8, 'the icon size settings are found by name');
const LABELS = ['critical', 'assassinate', 'unkillable'];

const HORIZONTAL = {
  bar: ['barOffsetX', 'barOffsetY', 'barWidth', 'barHeight', 'barOutlineEnabled', 'barOutlineThickness', 'barStyle'],
  stamina: ['barOffsetX', 'staminaOffsetX', 'staminaOffsetY', 'staminaWidth', 'staminaHeight', 'staminaShape'],
  effects: ['barOffsetX', 'barOffsetY', 'pickupTimersEnabled', 'pickupOffsetX', 'pickupOffsetY'],
  rejuv: ['barOffsetX', 'rejuvOffsetX', 'rejuvOffsetY', 'rejuvSize', 'rejuvTilt'],
  bounty: ['barOffsetX', 'barOffsetY', 'barHeight', 'killBountyOffsetX', 'killBountyOffsetY', 'killBountySize', 'killBountyTilt'],
  ...Object.fromEntries(LABELS.map(key => [key, ['barOffsetX', 'barOffsetY', key + 'OffsetX', key + 'OffsetY']]))
};
test('no slider end takes a horizontal part to the edge of the reach', () => {
  for (const [part, keys] of Object.entries(HORIZONTAL)) {
    let seen = 0;
    for (const config of corners(keys, { ...BIG, killBountyEnabled: true }, { hpType: 'horizontal' })) {
      const drawn = api.windowFor(config, 'enemy', true, ''), area = drawn.areas && drawn.areas[part];
      if (!area) continue;
      seen++;
      assert.ok(inside(area, drawn.reach), `${part} ${JSON.stringify([area, keys.map(key => [key, (rowOf(key).side === 'shared' ? config.shared : config.side.enemy)[key]])])}`);
    }
    assert.ok(seen > 0, part + ' was never drawn on its own');
  }
});

// The text stands out with the bar: on a wide hero its place depends on the side and the gap.
const OUT = ['barSide', 'verticalGap'], SHARED_KEYS = [...OUT, 'verticalBarLength', 'verticalLengthByHero', 'verticalNameOffsetY', 'verticalNameSize'];
const VERTICAL = {
  bar: ['barSide', 'verticalGap', 'verticalThickness', 'verticalBarLength', 'verticalLengthByHero', 'verticalOffsetY', 'barOutlineThickness', 'barStyle'],
  effects: ['barSide', 'verticalGap', 'verticalThickness', 'verticalBarLength', 'verticalOffsetY', 'barOutlineThickness', 'barStyle', 'verticalStatusSize'],
  value: [...OUT, 'verticalHpTextAlign', 'verticalHpTextOffsetX', 'verticalHpTextOffsetY', 'verticalHpTextSize', 'verticalBarLength', 'verticalLengthByHero'],
  name: [...SHARED_KEYS, 'verticalNameAlign', 'verticalNameOffsetX', 'verticalHpTextSize'],
  stamina: [...OUT, 'verticalBarLength', 'verticalLengthByHero', 'staminaWidth', 'staminaHeight', 'staminaShape'],
  bounty: [...SHARED_KEYS, 'killBountyOffsetX', 'killBountyOffsetY', 'killBountySize', 'killBountyTilt'],
  rejuv: [...SHARED_KEYS, 'rejuvOffsetX', 'rejuvOffsetY', 'rejuvSize'],
  ...Object.fromEntries(LABELS.map(key => [key, [...SHARED_KEYS, key + 'OffsetX', key + 'OffsetY']]))
};
test('no slider end takes a vertical part to the edge of the reach', () => {
  const reach = api.windowFor(PUBLISHED, 'enemy', true, '').reach;
  for (const hero of ['hero_krill', 'hero_familiar', 'hero_ratking']) for (const [part, keys] of Object.entries(VERTICAL)) {
    let seen = 0;
    for (const config of corners(keys, { ...BIG, killBountyEnabled: true }, { hpType: 'vertical' })) {
      const box = api.verticalBoxes(config, 'enemy', hero).find(entry => entry.parts[0] === part);
      if (!box) continue;
      seen++;
      assert.ok(inside(box, reach), `${hero} ${part} ${JSON.stringify([box, keys.map(key => [key, (rowOf(key).side === 'shared' ? config.shared : config.side.enemy)[key]])])}`);
    }
    assert.ok(seen > 0, part + ' was never drawn');
  }
});

// Without the window's own frame a panel above its parent's top edge is never shown.
test('default edition: the status row never goes above its native place or further aside than half the canvas', () => {
  const stage = fixture({ classes: ['player', 'enemy', 'hero_krill'] });
  stage.advance(1700); stage.advance(1700);
  const facts = stage.api.facts();
  let moved = 0;
  for (const config of corners(['barOffsetX', 'barOffsetY', 'pickupTimersEnabled', 'pickupOffsetX', 'pickupOffsetY'])) {
    const effects = stage.api.plan(facts, config, null).styles.effects, at = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(effects && effects.transform || '');
    if (!at) continue;
    moved++;
    assert.ok(Math.abs(Number(at[1])) <= facts.geometry.canvas.width / 2 && Number(at[2]) >= 0, effects.transform);
  }
  assert.ok(moved > 0, 'the row was moved');
});

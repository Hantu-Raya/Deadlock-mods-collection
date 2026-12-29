'use strict';
// PROP: whatever the settings and the hero, the shader reads back exactly what the script meant, and the regions lie
// inside the canvas without touching. A value too big for its bits would be cut without a sign and move a part. The parts
// of a vertical bar lean as one group, so all of its regions belong to the group, and none of a horizontal one does.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { seeds, propRng } = require('./property-fixture');
const { decode } = require('./marker-fixture');
const { enableCanvasWindow } = require('../tools/stage-scripts');
const { canvas: [WIDE], usableHeight: HIGH, modes: MODES } = require('../settings/window.json');

const SOURCE = fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'), WINDOW = enableCanvasWindow(SOURCE);
const base = fixture({ classes: ['player', 'enemy', 'hero_krill'], transformScript: (relative, text) => relative.endsWith('hp_colors_v3_renderer.js') ? WINDOW : text });
const menu = base.net.menu.harness, PUBLISHED = latestPublishedConfig(menu).settings, ROWS = Array.from(menu.$.HPColorsV3Settings.controls);
const HEROES = Array.from(menu.$.HPColorsV3Settings.heroes, hero => hero.key.startsWith('hero_') ? hero.key : 'hero_' + hero.key).concat('', 'hero_newcomer');

test('PROP marker: the shader reads every region and body value back, and no region touches another', () => {
  let read = 0;
  const groups = { horizontal: 0, vertical: 0 };
  for (const seed of seeds(6)) {
    const next = propRng(seed), pick = list => list[next(list.length)];
    for (let round = 0; round < 250; round++) {
      const config = structuredClone(PUBLISHED), share = pick([2, 10, 40, 100]);
      for (const row of ROWS) if (next(100) < share) {
        const value = row.type === 'boolean' ? next(2) === 1 : row.type === 'enum' ? pick(row.options).value : row.type === 'number' ? (next(3) ? pick(row.bounds) : row.default) : row.default;
        (row.side === 'shared' ? config.shared : config.side[row.side])[row.key] = value;
      }
      config.shared.enabled = true;
      const side = pick(['enemy', 'ally']), hero = pick(HEROES), note = `seed ${seed} round ${round} ${side} ${hero}`;
      config.side[side].hpType = pick(['horizontal', 'vertical']);
      const { marker } = base.api.windowFor(config, side, true, hero);
      if (!marker) continue;
      read++;
      const seen = decode(base.api.markerColors(marker));
      for (const key of ['ht', 'w', 'd', 'h']) assert.equal(seen[key], marker[key] || 0, `${note} ${key}`);
      const group = seen.regions.filter(region => region.mode !== MODES.plain).length;
      assert.equal(group, seen.h > 0 ? seen.regions.length : 0, `${note}: ${group} of ${seen.regions.length} regions lean with the hero, height ${seen.h}`);
      groups[group ? 'vertical' : 'horizontal']++;
      marker.regions.forEach((region, index) => {
        const [X, Y, x, y, w, h, , mode] = region, got = seen.regions[index];
        assert.deepEqual([got.X, got.Y, got.x, got.y, got.w, got.h, got.mode], [X, Y, x, y, w, h, mode || 0], `${note} region ${index}`);
        assert.ok(x >= 0 && y >= 0 && x + w <= WIDE && y + h <= HIGH, `${note} region ${index} is outside the canvas`);
        for (const [, , x2, y2, w2, h2] of marker.regions.slice(0, index)) assert.ok(x >= x2 + w2 || x2 >= x + w || y >= y2 + h2 || y2 >= y + h, `${note} region ${index} touches another`);
      });
    }
  }
  assert.ok(read > 500, 'most rounds draw in regions: ' + read);
  assert.ok(groups.horizontal > 100 && groups.vertical > 100, 'both kinds of bar: ' + JSON.stringify(groups));
});

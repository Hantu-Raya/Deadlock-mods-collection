'use strict';
// The menu preview and the game read the same number of status effects, so a vertical bar's effects have the same size in
// both (after beta 12: the preview counted none and drew four or more at full size). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { fixture } = require('./renderer-fixture');
const { MockPanel, runInVm } = require('./boot-layout');
const { seeds, random } = require('./seeded');
const { enableCanvasWindow } = require('../tools/stage-scripts');

const WINDOW = enableCanvasWindow(fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'));
const windowed = (name, source) => name.endsWith('hp_colors_v3_renderer.js') ? WINDOW : source;

test('PROP a vertical bar shows its status effects as large in the menu preview as in the game', () => {
  let shrunk = 0;
  for (const seed of seeds(12)) {
    const rng = random(seed), bar = fixture({ classes: ['player', 'enemy', 'hero_inferno'], transformScript: windowed });
    const menu = bar.net.menu, find = id => menu.harness.contextPanel.FindChildTraverse(id), world = bar.stage.FindChild('StatusEffects');
    runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), menu.context);
    const shown = find('HPColorsPreviewPickups'), row = new MockPanel('Panel', world, 'StatusEffectContainer');
    for (let i = 0; i < shown.GetChildCount(); i++) new MockPanel('Panel', row, 'Effect' + i).AddClass('fixated');
    bar.edit('hpType', 'vertical', 'enemy');
    for (let step = 0; step < 4; step++) {
      const edits = { verticalStatusSize: (8 + rng.int(23)) * 5, verticalBarLength: 20 + rng.int(111), barSide: rng.pick(['left', 'right']) };
      for (const [key, value] of Object.entries(edits)) bar.edit(key, value, 'enemy');
      bar.advance(2500);
      const where = 'seed ' + seed + ' ' + JSON.stringify(edits);
      assert.ok(world.style.uiScaleX, where + ': the game drew no effects');
      assert.equal(shown.style.uiScaleX, world.style.uiScaleX, where);
      if (parseFloat(world.style.uiScaleX) < edits.verticalStatusSize) shrunk++;
    }
  }
  assert.ok(shrunk > 3, 'the crowded column was hardly tried: ' + shrunk);
});

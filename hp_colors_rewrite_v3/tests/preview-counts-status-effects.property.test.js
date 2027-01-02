'use strict';
// The menu preview and the game measure the status effects of a vertical bar the same way, so they have the same size in
// both (after beta 12: the preview counted none and drew four or more at full size), and only icons that are shown count:
// the game keeps hidden ones in its row. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { fixture } = require('./renderer-fixture');
const { MockPanel, runInVm, latestPublishedConfig, windowRenderer } = require('./boot-layout');
const { seeds, random } = require('./seeded');

const WINDOW = windowRenderer();
const windowed = (name, source) => name.endsWith('hp_colors_v3_renderer.js') ? WINDOW : source;

// The engine's height of a row of 30 px icons, at the ui-scale of the last layout: one below the other, or two a row, each
// a whole number of screen pixels (live 6969: 117 at 1.3, 111 at 1.222, 108 at 1.208 for three). A size taken from that
// height must not change it again: three icons twitched between 89, 90 and 91 (user, 2027-01-02).
function lay(row, box, drawn) {
  const own = box.style.uiScaleY ? parseFloat(box.style.uiScaleY) / 100 : 1, icons = drawn.shown;
  row.actualuiscale_y = drawn.screen * own;
  row.actuallayoutheight = Math.round(30 * row.actualuiscale_y) * (box.BHasClass('HPColorsV3FxGrid') ? Math.ceil(icons / 2) : icons);
}
const sizeOf = panel => parseFloat(panel.style.uiScaleX) / 100 * Number(panel.style.preTransformScale2d || 1);

test('PROP a vertical bar shows its status effects as large in the menu preview as in the game, and no longer than the bar', () => {
  const seen = { shrunk: 0, full: 0, grid: 0, hidden: 0 };
  for (const seed of seeds(12)) {
    const rng = random(seed), bar = fixture({ classes: ['player', 'enemy', 'hero_inferno'], transformScript: windowed });
    const menu = bar.net.menu, find = id => menu.harness.contextPanel.FindChildTraverse(id), world = bar.stage.FindChild('StatusEffects');
    runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), menu.context);
    const shown = find('HPColorsPreviewPickups'), row = new MockPanel('Panel', world, 'StatusEffectContainer');
    for (let i = 0; i < 9; i++) new MockPanel('Panel', row, 'Effect' + i).AddClass('fixated');
    bar.edit('hpType', 'vertical', 'enemy');
    for (let step = 0; step < 4; step++) {
      const drawn = { shown: 1 + rng.int(7), screen: rng.pick([0.87, 1.3, 2, 2.67]) };
      row.Children().forEach((icon, i) => { icon.visible = i < drawn.shown; });
      const edits = { verticalStatusSize: (8 + rng.int(23)) * 5, verticalBarLength: 20 + rng.int(111), barSide: rng.pick(['left', 'right']),
        verticalStatusLayout: rng.pick(['line', 'line', 'grid']) };
      for (const [key, value] of Object.entries(edits)) bar.edit(key, value, 'enemy');
      // A layout pass follows each paint; the size must come to rest and stay.
      const sizes = [];
      for (let pass = 0; pass < 6; pass++) {
        lay(row, world, drawn); lay(shown, shown, drawn);
        bar.advance(1600);
        menu.harness.$.HPColorsV3Preview.setSettings(latestPublishedConfig(menu.harness).settings);
        sizes.push(sizeOf(world));
      }
      const where = 'seed ' + seed + ' ' + JSON.stringify({ ...edits, ...drawn });
      assert.ok(world.style.uiScaleX, where + ': the game drew no effects');
      assert.equal(new Set(sizes.slice(2)).size, 1, where + ': the size does not settle: ' + sizes);
      assert.equal(sizeOf(shown), sizeOf(world), where);
      // While a new icon waits for its layout the engine reports no height (live 6969): no flash to the set size.
      row.actuallayoutheight = 0; bar.setHealth(40 + step);
      for (let tick = 0; tick < 6; tick++) { bar.advance(150); assert.equal(sizeOf(world), sizes.at(-1), where + ': flashes while an icon arrives'); }
      const scale = sizeOf(world), grid = edits.verticalStatusLayout === 'grid';
      // As tall as the engine lays it, rounded pixels included.
      const tall = scale * 30 * (grid ? Math.ceil(drawn.shown / 2) : drawn.shown);
      if (!grid) assert.ok(tall <= Math.max(edits.verticalBarLength, 30 * edits.verticalStatusSize / 100) * 1.03, where + ': longer than the bar');
      if (scale < edits.verticalStatusSize / 100) seen.shrunk++; else seen.full++;
      if (grid) seen.grid++;
      if (drawn.shown < 4) seen.hidden++;
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 3, what + ' was hardly tried: ' + times);
});

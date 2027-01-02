'use strict';
// Ticket 55: in Vertical the status row is a column beside the bar. The renderer only puts HPColorsV3FxColumn
// (+ HPColorsV3FxColumnRight, HPColorsV3FxGrid) on #StatusEffects; the status sheet does the rest. Ways this can fail:
// the sheet changes a row without the class; FxOn or .HideName rules beat the column; the right side is not mirrored;
// a per-effect size is lost; a gap the game does not have; the rules sit where the status layout does not include them.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { MockPanel, sourceRoot } = require('./boot-layout');
const { computed } = require('./style-cascade');

const KEYS = ['flowChildren', 'horizontalAlign', 'verticalAlign', 'width', 'height', 'minHeight', 'margin', 'overflow', 'uiScale'];

function row(...classes) {
  const xml = fs.readFileSync(path.join(sourceRoot, 'panorama/layout/citadel_status_effect.xml'), 'utf8');
  const sheets = [...xml.matchAll(/styles\/([\w-]+)\.vcss_c/g)].map(match => 'panorama/styles/' + match[1] + '.css');
  const root = new MockPanel('Panel', null, ''); root.AddClass('WindowRoot'); root.AddClass('HideName');
  const box = new MockPanel('CitadelStatusEffect', root, 'StatusEffects'); box.HPColorsV3Sheets = sheets;
  const list = new MockPanel('Panel', box, 'StatusEffectContainer');
  const icon = new MockPanel('Panel', list, ''); icon.AddClass('statusEffect'); icon.AddClass('fixated');
  for (const name of classes) (/^HPColorsV3Fx(Column|Grid)/.test(name) ? box : root).AddClass(name);
  return { box, list, icon };
}
const styles = f => [f.box, f.list, f.icon].map(panel => KEYS.map(key => computed(panel, key)));

test('without the column class the row is untouched', () => {
  const plain = row(), bare = row();
  bare.box.HPColorsV3Sheets = null;
  assert.deepEqual(styles(plain), styles(bare));
  assert.deepEqual(styles(row('HPColorsV3FxColumnRight', 'HPColorsV3FxGrid')), styles(plain), 'the side and grid classes alone do nothing');
  const sized = row('HPColorsV3FxOn', 'HPColorsV3FxA150');
  assert.equal(computed(sized.box, 'height'), 'fit-children');
  assert.equal(computed(sized.box, 'minHeight'), '32px');
  assert.equal(computed(sized.icon, 'uiScale'), '150%');
});

const COLUMN = 'HPColorsV3FxColumn', RIGHT = 'HPColorsV3FxColumnRight', GRID = 'HPColorsV3FxGrid';
for (const [side, classes, flow, align] of [
  ['left, one line', [COLUMN], 'down', 'right'], ['right, one line', [COLUMN, RIGHT], 'down', 'left'],
  ['left, 2 x 2', [COLUMN, GRID], 'left-wrap', 'right'], ['right, 2 x 2', [COLUMN, RIGHT, GRID], 'right-wrap', 'left']]) {
  test(`${side}: filled from the bar outwards and down, without a gap as in the game, sizes kept`, () => {
    const f = row(...classes, 'HPColorsV3FxOn', 'HPColorsV3FxA150');
    assert.equal(computed(f.list, 'flowChildren'), flow);
    assert.equal(computed(f.icon, 'horizontalAlign'), align);
    assert.equal(parseFloat(computed(f.icon, 'margin') || '0'), 0, 'the game has no margin between icons');
    assert.equal(computed(f.icon, 'verticalAlign'), 'top');
    assert.equal(computed(f.icon, 'uiScale'), '150%', 'the per-effect size still applies');
    assert.equal(computed(f.box, 'height'), 'fit-children');
    assert.equal(computed(f.list, 'height'), 'fit-children', 'the renderer reads the height the shown icons take');
    assert.equal(computed(f.list, 'width'), '100%', 'the renderer\'s width makes the block wrap');
    assert.equal(computed(f.box, 'minHeight'), '0px');
    assert.equal(computed(f.box, 'margin'), '0px', '.HideName cannot push the column down');
    assert.equal(computed(f.box, 'uiScale') || '', '', 'the scale is the renderer\'s');
  });
}

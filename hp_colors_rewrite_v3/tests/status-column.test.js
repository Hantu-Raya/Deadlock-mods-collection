'use strict';
// Ticket 55: in Vertical the status row is a column beside the bar. The renderer only puts HPColorsV3FxColumn
// (+ HPColorsV3FxColumnRight) on #StatusEffects; the status sheet does the rest. Ways this can fail: the sheet
// changes a row without the class; FxOn or .HideName rules beat the column; the right side is not mirrored;
// a per-effect size is lost; the rules sit where the status layout does not include them.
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
  for (const name of classes) (name.startsWith('HPColorsV3FxColumn') ? box : root).AddClass(name);
  return { box, list, icon };
}
const styles = f => [f.box, f.list, f.icon].map(panel => KEYS.map(key => computed(panel, key)));

test('without the column class the row is untouched', () => {
  const plain = row(), bare = row();
  bare.box.HPColorsV3Sheets = null;
  assert.deepEqual(styles(plain), styles(bare));
  assert.deepEqual(styles(row('HPColorsV3FxColumnRight')), styles(plain), 'the side class alone does nothing');
  const sized = row('HPColorsV3FxOn', 'HPColorsV3FxA150');
  assert.equal(computed(sized.box, 'height'), 'fit-children');
  assert.equal(computed(sized.box, 'minHeight'), '32px');
  assert.equal(computed(sized.icon, 'uiScale'), '150%');
});

for (const [side, classes, flow, align, margin] of [
  ['left', ['HPColorsV3FxColumn'], 'down-wrap-left', 'right', '0px 0px 4.6px 4.6px'],
  ['right', ['HPColorsV3FxColumn', 'HPColorsV3FxColumnRight'], 'down-wrap', 'left', '0px 4.6px 4.6px 0px']]) {
  test(`${side} bar: a top-anchored column that wraps away from the hero, sizes kept`, () => {
    const f = row(...classes, 'HPColorsV3FxOn', 'HPColorsV3FxA150');
    assert.equal(computed(f.list, 'flowChildren'), flow);
    assert.equal(computed(f.list, 'horizontalAlign'), align);
    assert.equal(computed(f.icon, 'margin'), margin);
    assert.equal(computed(f.icon, 'verticalAlign'), 'top');
    assert.equal(computed(f.icon, 'uiScale'), '150%', 'the per-effect size still applies');
    assert.equal(computed(f.box, 'height'), '100px', 'FxOn must not let the box grow: it would never wrap');
    assert.equal(computed(f.list, 'height'), '100%');
    assert.equal(computed(f.box, 'minHeight'), '0px');
    assert.equal(computed(f.box, 'margin'), '0px', '.HideName cannot push the column down');
    assert.equal(computed(f.box, 'uiScale') || '', '', 'the scale is the renderer\'s');
  });
}

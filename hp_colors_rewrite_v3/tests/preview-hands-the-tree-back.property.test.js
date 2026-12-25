'use strict';
// Rules release-restores-native and "a preview that cannot attach says so". The expected tree is the preview pane as the
// layout declares it, read before any script runs: after random edits, a script reload leaves no painter style, class or
// parent behind. Only what the preview script itself writes (sample text, layer clips, camera) is excluded.
// Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { runInVm, sourceRoot } = require('./boot-layout');
const { seeds, propRng, booted, randomValue, edit } = require('./property-fixture');

const PREVIEW_SCRIPT = fs.readFileSync(path.join(sourceRoot, 'panorama/scripts/hp_colors_v3_preview.js'), 'utf8');
// Inline styles the preview script writes itself: the sample's own state, rewritten by the next instance.
const OWN_STYLES = {
  HPColorsPreviewBarFill: ['width', 'clip'], HPColorsPreviewBarDelta: ['width', 'clip'], HPColorsPreviewBarHealing: ['width', 'clip'],
  HPColorsPreviewBarVisualFill: ['preTransformScale2d', 'transform'], HPColorsPreviewCanvas: ['marginLeft', 'marginTop'], HPColorsPreviewCanvasBounds: ['marginLeft', 'marginTop'],
  HPColorsPreviewScale: ['uiScale'], HPColorsPreviewHeroModel: ['width', 'height', 'marginLeft', 'marginTop'],
};
// The painter releases these with the stock value written out, because Panorama cannot clear them.
const EXPLICIT_STOCK = { HPColorsPreviewName: { horizontalAlign: 'center', textAlign: 'center' }, HPColorsPreviewReadoutLine: { horizontalAlign: 'right' } };
const OWN_CLASS = /^(HPC3Preview.*|Selected|fill|Playing|health_critical|ShowCriticalState|HasHealth)$/;
const PAGES = ['Bar', 'HPText', 'Name', 'Indicators', 'Units'];


// The pane as the layout declares it, read before any script runs.
function pristineBoot() {
  const pristine = [];
  const m = booted({ beforeScripts: find => (function walk(panel) { pristine.push({ panel, parent: panel.GetParent(), children: [...panel.children], classes: [...panel.classes].filter(name => !OWN_CLASS.test(name)).sort(), style: { ...panel.style } }); panel.children.forEach(walk); })(find('HPColorsPreview')) });
  return Object.assign(m, { pristine });
}
function assertStock(m, where) {
  for (const { panel, parent, children, classes, style } of m.pristine) {
    const id = panel.id, own = OWN_STYLES[id] || [], explicit = EXPLICIT_STOCK[id] || {};
    // The OLD bar style's box grid is the mod's own artwork: inert once its Active class is gone, repainted before use.
    if (/^HPColorsPreviewPip/.test(id)) { assert.ok(!panel.BHasClass('HPColorsV3PipGridActive'), `${where}: ${id} still shown`); continue; }
    assert.ok(panel.IsValid() && panel.GetParent() === parent, `${where}: ${id} is back under its layout parent`);
    assert.deepEqual(panel.children.filter(child => children.includes(child)).map(child => child.id), children.map(child => child.id), `${where}: ${id} child order`);
    // The effect-size sample's icon class is the script's own too.
    if (id !== 'HPColorsPreviewFx') assert.deepEqual([...panel.classes].filter(name => !OWN_CLASS.test(name)).sort(), classes, `${where}: ${id} classes`);
    for (const key of new Set([...Object.keys(panel.style), ...Object.keys(style)])) {
      if (own.includes(key)) continue;
      const value = panel.style[key] || '', was = style[key] || '';
      assert.ok(value === was || value === explicit[key], `${where}: ${id}.${key} is ${JSON.stringify(value)}, the layout has ${JSON.stringify(was)}`);
    }
  }
}

test('PROP preview release: a script reload after any edits leaves the tree as the layout declares it', () => {
  for (const seed of seeds(10)) { const LOG = [];
    try {
      const r = propRng(seed), m = pristineBoot();
      m.open();
      const rows = m.h.$.HPColorsV3Settings.controls.filter(row => ['boolean', 'color', 'enum', 'number'].includes(row.type) &&
        !row.key.startsWith('hud') && ['Bar', 'HP Text', 'Name', 'Indicators', 'Icons', 'Units'].includes(row.page));
      for (let round = 0; round < 2; round++) {
        for (let i = 0; i < 30; i++) {
          const op = r(10);
          if (op === 0) { const page = PAGES[r(PAGES.length)]; LOG.push('page ' + page); m.fire('HPColorsNav' + page + 'Button'); }
          else if (op === 1) { const side = r(2) ? 'Enemy' : 'Ally'; LOG.push('side ' + side); m.fire('HPColorsPreviewSideOption' + side); }
          else if (op === 2) { LOG.push('play'); m.fire('HPColorsPreviewPlay'); m.h.scheduler.runFor(r(3000)); }
          else if (op === 3) { const value = r(101); LOG.push('hp ' + value); m.find('HPColorsPreviewHealthSlider').value = value; m.fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); }
          else { const row = rows[r(rows.length)], value = randomValue(r, row); LOG.push(row.side + '.' + row.key + '=' + value); edit(m, row, value); }
        }
        m.h.scheduler.runFor(r(1500));
        const where = `seed ${seed} round ${round}: ${LOG.slice(-12).join(' ; ')}`;
        const settings = m.settings();
        LOG.push('reload');
        runInVm(PREVIEW_SCRIPT, m.boot.context, 'preview-reload.js');
        assertStock(m, where);
        assert.equal(m.pending().length, 0, where + ': the retired instance left work');
        assert.equal(m.h.$.HPColorsV3Preview.attach(m.find('HPColorsMenuHost'), settings), true, where);
        m.h.$.HPColorsV3Preview.open();
        assert.equal(m.preview().available, true, where);
        assert.doesNotMatch(m.preview().status, /unavailable/i, where);
      }
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); } }
});

function assertUnavailable(m, where) {
  assert.equal(m.find('HPColorsPreview').BHasClass('HPC3PreviewUnavailable'), true, where + ': the pane is marked');
  assert.equal(m.preview().available, false, where);
  assert.equal(m.pending().length, 0, where + ': nothing scheduled');
  const play = m.h.contextPanel.FindChildTraverse('HPColorsPreviewPlay'); // It may be the missing part.
  if (play && typeof play.events.onactivate === 'function') play.events.onactivate();
  assert.equal(m.preview().playing, false, where + ': PLAY does nothing');
}

test('PROP preview attach: without a painter or with any sample part gone, the pane says it is unavailable and stays idle', () => {
  const noPainter = booted({ beforeOnload: h => { h.$.HPColorsV3Renderer = { plan() {} }; } });
  // Without a painter the script never binds PLAY, so only the marks and the menu's own boot are checked.
  assert.equal(noPainter.find('HPColorsPreview').BHasClass('HPC3PreviewUnavailable'), true);
  assert.match(noPainter.find('HPColorsPreviewStatus').text, /unavailable/i);
  assert.equal(noPainter.preview().available, false);
  assert.equal(noPainter.find('HPColorsMenuHost').GetAttributeString('hpv3_boot', ''), 'ready', 'the menu still boots');

  // Every part the script's two id tables name.
  const parts = [...new Set([...PREVIEW_SCRIPT.matchAll(/:\s*"(HPColorsPreview[A-Za-z]+)"/g)].map(match => match[1]))];
  assert.ok(parts.length > 50, String(parts.length));
  for (const seed of seeds(8)) {
    const r = propRng(seed), m = booted();
    m.open();
    const present = parts.filter(id => m.h.contextPanel.FindChildTraverse(id));
    const missing = present[r(present.length)], where = `seed ${seed} (PROP_SEED=${seed}): ${missing} gone before a reload`;
    runInVm(PREVIEW_SCRIPT, m.boot.context, 'preview-reload.js');
    m.find(missing).valid = false;
    assert.equal(m.h.$.HPColorsV3Preview.attach(m.find('HPColorsMenuHost'), m.settings()), false, where);
    assertUnavailable(m, where);
  }
  // A part that vanishes under the open preview is caught by its next paint.
  for (const [index, missing] of ['HPColorsPreviewName', 'HPColorsPreviewBar', 'HPColorsPreviewBarFill', 'HPColorsPreviewBarInner'].entries()) {
    const m = booted(), where = missing + ' gone while open';
    m.open();
    m.find(missing).valid = false;
    m.find('HPColorsPreviewHealthSlider').value = 40 + index; m.fire('HPColorsPreviewHealthSlider', 'onvaluechanged');
    assertUnavailable(m, where);
  }
});

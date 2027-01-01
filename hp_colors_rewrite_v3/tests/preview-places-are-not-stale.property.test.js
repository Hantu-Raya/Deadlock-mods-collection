'use strict';
// The menu preview keeps no part at an old place: after any edits, HP type and side switches, page reselects in the same
// frame and close/reopen, once the game has laid out, every part sits where a freshly opened preview of the same settings
// puts it (past bug: places were stale right after switching the HP type). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { booted } = require('./preview-fixture');
const { computed } = require('./style-cascade');
const { seeds, propRng, randomValue } = require('./property-fixture');
const { enableCanvasWindow } = require('../tools/stage-scripts');

const WINDOW = enableCanvasWindow(fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'));
// The window edition, in a game that lays panels out on the next frame.
const menu = () => booted({ previewLayout: 'engine',
  transformScript: (name, source) => name.endsWith('hp_colors_v3_renderer.js') ? WINDOW : source });

function settle(m, where) {
  for (let frame = 0; frame < 40 && (frame < 2 || m.jobs().length); frame++) { m.relayout(); m.h.scheduler.runFor(110); }
  assert.equal(m.jobs().length, 0, where + ': the preview never comes to rest');
}
// What the player sees of the sample: every shown panel's parent and styles, the camera and the hero.
function places(m) {
  const out = new Map();
  (function walk(panel) {
    if (computed(panel, 'visibility') === 'collapse') return;
    out.set(panel.id + ' parent', panel.GetParent().id);
    for (const [key, value] of Object.entries(panel.style))
      if (typeof value !== 'function' && value != null && value !== '' && !/Align$/.test(key)) out.set(panel.id + ' ' + key, String(value));
    // A released alignment is either written back or left to the sheet.
    for (const key of ['horizontalAlign', 'verticalAlign']) out.set(panel.id + ' ' + key, String(computed(panel, key) || ''));
    panel.children.forEach(walk);
  })(m.find('HPColorsPreviewCanvas'));
  for (const key of ['width', 'height', 'marginLeft', 'marginTop']) out.set('hero ' + key, String(parseFloat(computed(m.find('HPColorsPreviewHeroModel'), key))));
  out.set('camera zoom', String(computed(m.find('HPColorsPreviewScale'), 'uiScale')));
  return out;
}
const reselect = m => m.fire('HPColorsSubNavBarSizeAndPositionButton', 'onactivate');
const pick = (m, side) => m.fire('HPColorsPreviewSideOption' + (side === 'enemy' ? 'Enemy' : 'Ally'), 'onactivate');

function history(seed) {
  const r = propRng(seed), log = [], m = menu();
  m.open(); settle(m, 'seed ' + seed);
  // Status rows also choose which sample status is shown, which is history on purpose.
  const renderer = m.h.$.HPColorsV3Renderer, sample = new Set(Array.from(renderer.statusScales, entry => entry.key));
  for (const key of renderer.statusLabels) for (const suffix of ['IndicatorVisible', 'OffsetX', 'OffsetY']) sample.add(key + suffix);
  // Label size and tilt pick a sample label too (preview chooseSamples).
  sample.add('labelSize'); sample.add('labelTilt');
  const rows = Array.from(m.h.$.HPColorsV3Settings.controls).filter(row => row.type !== 'color' && row.key !== 'enabled' && !sample.has(row.key));
  let side = 'enemy';
  for (let step = 0; step < 5; step++) {
    let settings = m.settings();
    for (let i = r(4); i > 0; i--) {
      const row = rows[r(rows.length)], value = randomValue(r, row);
      (row.side === 'shared' ? settings.shared : settings.side[row.side])[row.key] = value;
      log.push(row.side + '.' + row.key + '=' + value);
    }
    m.api().applySettings(settings);
    if (r(2)) { reselect(m); log.push('reselect'); }
    if (r(2)) { settle(m, 'seed ' + seed); log.push('wait'); }
    if (r(4)) {
      settings = m.settings();
      const own = settings.side[r(3) ? side : side === 'enemy' ? 'ally' : 'enemy'];
      own.hpType = own.hpType === 'vertical' ? 'horizontal' : 'vertical';
      log.push('type ' + (own === settings.side.enemy ? 'enemy' : 'ally') + '=' + own.hpType);
      m.api().applySettings(settings);
    }
    const then = r(5); // same frame as the switch
    if (then === 1 || then === 2) { reselect(m); log.push('reselect'); }
    else if (then === 3) { side = side === 'enemy' ? 'ally' : 'enemy'; pick(m, side); log.push('side ' + side); }
    else if (then === 4) { m.cancel(); m.open(); reselect(m); log.push('close, open, reselect'); }
    const where = `seed ${seed} step ${step} after ${log.slice(-7).join(' ; ')}`;
    settle(m, where);
    const fresh = menu();
    fresh.api().applySettings(m.settings()); fresh.open();
    if (side === 'ally') pick(fresh, side);
    settle(fresh, where);
    const got = places(m), want = places(fresh);
    const stale = [...new Set([...want.keys(), ...got.keys()])].filter(key => got.get(key) !== want.get(key));
    assert.ok(!stale.length, `${where}\n  stale: ${stale.slice(0, 4).map(key => `${key} ${got.get(key)}, fresh ${want.get(key)}`).join(' | ')}`);
  }
}

test('PROP preview places: after any switches the sample sits where a freshly opened preview puts it', () => {
  for (const seed of seeds(3)) {
    try { history(seed); }
    catch (error) { throw new Error(`seed ${seed} (replay: PROP_SEED=${seed}): ${error.message.slice(0, 900)}`, { cause: error }); }
  }
});

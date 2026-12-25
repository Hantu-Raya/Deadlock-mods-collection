'use strict';
// Rule preview-camera-follows-active-width (preview.test.js "ticket 22c zoom-out" examples). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, runInVm, sourceRoot, latestPublishedConfig } = require('./boot-layout');
const { computed } = require('./style-cascade');
const { modelPreviewLayout } = require('./preview-layout');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
function booted(options = {}) {
  const boot = loadLayout('hud_escape_menu.xml', options);
  boot.includeScripts();
  const h = boot.harness;
  let menuApi;
  const store = h.$.HPColorsV3Store;
  h.$.HPColorsV3Store = { ...store, attach(api) { menuApi = api; return store.attach(api); } };
  boot.onload();
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event) => { const panel = find(id); assert.equal(typeof panel.events[event], 'function', id + ' ' + event); panel.events[event](); };
  const m = {
    boot, h, find, fire,
    api: () => menuApi,
    pane: () => find('HPColorsPreview'),
    preview: () => h.$.HPColorsV3Preview.inspect(),
    settings: () => latestPublishedConfig(h).settings,
    open: () => runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), boot.context),
    cancel: () => runInVm(boot.panelNode.attrs.oncancel, boot.context),
    slider: value => { find('HPColorsPreviewHealthSlider').value = value; fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); },
    play: () => fire('HPColorsPreviewPlay', 'onactivate'),
    submit: (id, text) => { find(id).text = String(text); fire(id, 'ontextentrysubmit'); },
    fill: () => find('HPColorsPreviewBarFill').style,
    jobs: () => h.scheduler.jobs.filter(job => job.fn && ['previewStep', 'previewSettle'].includes(job.fn.name)),
    playJobs: () => h.scheduler.jobs.filter(job => job.fn && job.fn.name === 'previewStep'),
  };
  if (options.previewLayout) modelPreviewLayout(m, options.baseUiScale || 1);
  return m;
}

// The canvas (200x210) maps onto the stage at K; above 136.7 px of bar the camera pulls back about the head anchor,
// canvas point (100, 105) = stage point (142, 149.1), so the bar keeps its on-stage width.
const K = 1.42, ZOOM_WIDTH = 136.7, ANCHOR = { x: 142, y: 149.1 }, MODEL = { width: 316.8, height: 364.5, marginLeft: -15.8, marginTop: 78.8 };
const MODEL_KEYS = Object.keys(MODEL);
const near = (a, b, tolerance, where) => assert.ok(Math.abs(a - b) <= tolerance, where + ': ' + a + ' want ' + b);

test('PROP preview camera: zoom, anchor and model follow the previewed side width and nothing else', () => {
  for (const seed of seeds(30)) { try {
    const r = propRng(seed), m = booted({ previewLayout: true }), LOG = [];
    m.open();
    let open = true, enabled = true, side = 'enemy', unit = false, width = { enemy: 116.92, ally: 116.92 };
    let model = m.find('HPColorsPreviewHeroModel'), wrapper = m.find('HPColorsPreviewScale'), canvas = m.find('HPColorsPreviewCanvas');
    const where = () => 'seed ' + seed + ' ' + LOG.join(' ; ');
    const px = (panel, key) => parseFloat(computed(panel, key));
    const writes = () => [model.styleWrites.length, wrapper.styleWrites.filter(w => w.property === 'uiScale').length,
      canvas.styleWrites.filter(w => w.property === 'marginLeft' || w.property === 'marginTop').length];
    const geometry = () => [computed(wrapper, 'uiScale'), computed(canvas, 'marginLeft'), computed(canvas, 'marginTop'), ...MODEL_KEYS.map(key => computed(model, key))].join();
    const check = () => {
      assert.equal(computed(model, 'visibility'), open && !unit ? 'visible' : 'collapse', where() + ': the scene shows only for an open HERO preview');
      if (unit || !open) return;
      const f = enabled ? Math.min(1, ZOOM_WIDTH / width[side]) : 1, k = px(wrapper, 'uiScale') / 100;
      near(k, K * f, 0.001, where() + ' scale');
      near((px(canvas, 'marginLeft') + 100) * k, ANCHOR.x, 0.2, where() + ' anchor x');
      near((px(canvas, 'marginTop') + 105) * k, ANCHOR.y, 0.2, where() + ' anchor y');
      const g = k / K;
      near(px(model, 'width'), MODEL.width * g, 0.3, where() + ' model width'); near(px(model, 'height'), MODEL.height * g, 0.3, where() + ' model height');
      near(px(model, 'marginLeft'), ANCHOR.x + (MODEL.marginLeft - ANCHOR.x) * g, 0.3, where() + ' model left');
      near(px(model, 'marginTop'), ANCHOR.y + (MODEL.marginTop - ANCHOR.y) * g, 0.3, where() + ' model top');
      if (f === 1) { assert.equal(computed(wrapper, 'uiScale'), '142%', where()); assert.equal(px(canvas, 'marginLeft'), 0, where()); assert.equal(px(canvas, 'marginTop'), 0, where()); }
    };
    check();
    for (let step = 0; step < 14; step++) {
      const op = r(10), before = geometry(), was = writes();
      let quiet = false; // HP, play and a repeated width leave the camera alone
      if (op < 3) { const target = ['enemy', 'ally'][r(2)], next = [50, 116.92, 136.7, 137, 200, 316][r(6)]; LOG.push(target + ' width ' + next); quiet = target === side && next === width[target]; if (enabled) { m.submit('HPColorsBarWidth' + (target === 'enemy' ? 'Enemy' : 'Ally') + 'Entry', next); width[target] = next; } }
      else if (op === 3 && open) { side = ['enemy', 'ally'][r(2)]; LOG.push('side ' + side); m.fire('HPColorsPreviewSideOption' + (side === 'enemy' ? 'Enemy' : 'Ally'), 'onactivate'); }
      else if (op === 4 && open) { unit = !unit; LOG.push(unit ? 'units' : 'hero');
        if (unit) { m.fire('HPColorsNavUnitsButton', 'onactivate'); m.fire('HPColorsPreviewKindOption' + ['Neutral', 'Objective'][r(2)], 'onactivate'); } else m.fire('HPColorsNavBarButton', 'onactivate'); }
      else if (op === 5) { open = !open; LOG.push(open ? 'open' : 'close'); if (open) m.open(); else m.cancel(); }
      else if (op === 6 && open) { enabled = !enabled; LOG.push('enabled ' + enabled); m.fire('HPColorsEnabledToggle', 'onactivate'); }
      else if (op === 7 && open) { LOG.push('hp'); quiet = true; m.slider(1 + r(100)); }
      else if (op === 8 && open && !unit) { LOG.push('play'); quiet = true; m.play(); m.h.scheduler.runFor(r(3000)); }
      else if (op === 9 && open && !unit && r(2)) { LOG.push('reinclude');
        runInVm(fs.readFileSync(path.join(sourceRoot, 'panorama/scripts/hp_colors_v3_preview.js'), 'utf8'), m.boot.context, 'preview-reinclude.js');
        assert.deepEqual(MODEL_KEYS.map(key => parseFloat(computed(model, key))), Object.values(MODEL), where() + ': the retired preview hands the model back at 1:1');
        assert.equal(m.h.$.HPColorsV3Preview.attach(m.find('HPColorsMenuHost'), m.settings()), true); m.h.$.HPColorsV3Preview.open(); side = m.preview().side; }
      else continue;
      m.h.scheduler.runFor(1000);
      if (open) side = m.preview().side; // editing a side's row switches the preview to it
      check();
      if (quiet) { assert.equal(geometry(), before, where() + ': camera moved'); assert.deepEqual(writes(), was, where() + ': unchanged camera rewritten'); }
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1200), { cause: error }); } }
});

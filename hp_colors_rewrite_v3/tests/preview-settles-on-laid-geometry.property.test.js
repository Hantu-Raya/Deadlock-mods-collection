'use strict';
// Rule unlaid-geometry-keeps-last-and-recovers (menu preview). The engine here lays text out a random few frames after
// a font or size write and may leave the pane unlaid for a while. Whatever the order of edits, PLAY and waits, the
// preview ends up painted from what the engine has laid now, then stops working; while unlaid it polls at most four
// times a second, and close or a reload cancels the poll. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { runInVm, sourceRoot } = require('./boot-layout');
const { seeds, propRng, COLORS, booted, randomValue, edit } = require('./property-fixture');
const { modelPreviewLayout } = require('./preview-layout');
const FAMILY_WIDTH = font => [...String(font || '')].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 7;

function laidLate() {
  const m = booted(), { h, find } = m;
  m.unlaid = false;
  modelPreviewLayout(m, 1);
  // A style written at time t is laid out at t + lag; until then the engine reports the size from before.
  m.lag = 0;
  function late(panel, key) {
    const writes = [{ at: -Infinity, value: panel.style[key] }];
    Object.defineProperty(panel.style, key, { configurable: true, enumerable: true,
      get: () => writes[writes.length - 1].value, set: value => writes.push({ at: h.now, value }) });
    return () => { let laid = writes[0].value; for (const write of writes) if (write.at + m.lag <= h.now) laid = write.value; return laid; };
  }
  const name = find('HPColorsPreviewName'), value = find('HPColorsPreviewHpText'), row = find('HPColorsPreviewReadoutLine');
  const nameSize = late(name, 'fontSize'), valueSize = late(value, 'fontSize'), valueFont = late(value, 'fontFamily');
  m.rowLaidAt = -Infinity; // until then the engine has not measured the readout row
  m.laid = {
    name: () => ({ width: (parseFloat(nameSize()) || 14) * 4, height: (parseFloat(nameSize()) || 14) + 6 }),
    row: () => h.now < m.rowLaidAt ? { width: 0, height: 0 } : { width: (parseFloat(valueSize()) || 16) * 2 + FAMILY_WIDTH(valueFont()), height: (parseFloat(valueSize()) || 16) + 8 },
  };
  for (const [panel, size] of [[name, m.laid.name], [row, m.laid.row]]) for (const axis of ['width', 'height'])
    Object.defineProperty(panel, 'actuallayout' + axis, { configurable: true, get: () => size()[axis] * panel.actualuiscale_x });
  const canvas = find('HPColorsPreviewCanvas');
  (function walk(panel) {
    for (const axis of ['width', 'height']) {
      const inner = Object.getOwnPropertyDescriptor(panel, 'actuallayout' + axis);
      if (inner) Object.defineProperty(panel, 'actuallayout' + axis, { configurable: true, get: () => m.unlaid ? 0 : inner.get.call(panel) });
    }
    panel.children.forEach(walk);
  })(canvas);
  return m;
}
const near = (a, b, where) => assert.ok(Math.abs(a - b) < 0.01, `${where}: ${a}, laid ${b}`);

function assertSettled(m, where) {
  assert.equal(m.jobs('previewSettle').length, 0, where + ': a settled preview keeps no poll');
  const facts = m.preview().facts;
  assert.equal(facts.laid, true, where);
  const name = m.find('HPColorsPreviewName');
  if (name.style.visibility !== 'collapse') for (const axis of ['width', 'height']) near(facts.geometry.name[axis], m.laid.name()[axis], where + ': name ' + axis);
  if (m.find('HPColorsPreviewHpText').GetParent() === m.find('HPColorsPreviewReadoutLine'))
    for (const axis of ['width', 'height']) near(facts.row[axis], m.laid.row()[axis], where + ': readout ' + axis);
}
// Polls while nothing is laid: counted as distinct scheduled settle jobs over a quiet window.
function assertSlowPoll(m, ms, where) {
  const seen = new Set();
  for (let elapsed = 0; elapsed < ms; elapsed += 25) { m.h.scheduler.runFor(25); m.jobs('previewSettle').forEach(job => seen.add(job)); }
  assert.ok(seen.size <= Math.ceil(ms / 250) + 1, `${where}: ${seen.size} unlaid polls in ${ms} ms`);
  assert.equal(m.jobs('previewSettle').length, 1, where + ': still waiting for layout');
}

test('PROP preview settle: after any edits, PLAY and unlaid spells it is painted from the current layout and idle', () => {
  for (const seed of seeds(8)) { const LOG = [];
    try {
      const r = propRng(seed), m = laidLate();
      m.open(); m.h.scheduler.runFor(1000);
      const rows = m.h.$.HPColorsV3Settings.controls.filter(row => row.side !== 'ally' &&
        ['hpTextSize', 'hpTextFont', 'hpTextFormat', 'hpTextVisible', 'nameSize', 'barColorHigh', 'nameColor', 'barWidth'].includes(row.key));
      const rowOf = key => rows.find(row => row.key === key);
      for (let round = 0; round < 4; round++) {
        m.lag = r(91); LOG.push('lag ' + m.lag);
        for (let i = 0, burst = 1 + r(9); i < burst; i++) {
          const op = r(10);
          if (op === 0) { LOG.push('play'); m.fire('HPColorsPreviewPlay'); }
          else if (op === 1) { LOG.push('rapid name sizes'); for (let size = 0; size < 8; size++) { edit(m, rowOf('nameSize'), rowOf('nameSize').bounds[0] + size + (round % 2)); m.h.scheduler.runFor(10); } }
          else if (op === 2) { // a settings push without view options
            const config = m.settings(); config.side.enemy.hpTextSize = rowOf('hpTextSize').bounds[0] + r(8); LOG.push('push size ' + config.side.enemy.hpTextSize); m.h.$.HPColorsV3Preview.setSettings(config); }
          else { const row = rows[r(rows.length)], value = randomValue(r, row); LOG.push(row.key + '=' + value); edit(m, row, value); }
          const wait = [0, 5, 10, 30, 60, 99, 120, 400][r(8)]; LOG.push('wait ' + wait); m.h.scheduler.runFor(wait);
        }
        if (m.preview().playing) { m.fire('HPColorsPreviewPlay'); LOG.push('stop'); }
        m.h.scheduler.runFor(1500);
        const where = `seed ${seed} round ${round}: ${LOG.slice(-10).join(' ; ')}`;
        assertSettled(m, where);
        // A colour moves nothing: painted once, no retry.
        edit(m, rowOf('barColorHigh'), '#111111'); m.h.scheduler.runFor(1500); // the menu's settings replace any direct push
        edit(m, rowOf('barColorHigh'), '#222222');
        assert.equal(m.jobs('previewSettle').length, 0, where + ': a colour edit scheduled a retry');
      }
      // A row the engine has not measured yet at the first paint: picked up by a later retry; one it never measures
      // is tried a few times, then left alone.
      for (const wait of [r(380), Infinity]) {
        const fresh = laidLate(), tried = new Set();
        fresh.rowLaidAt = fresh.h.now + wait; fresh.open();
        for (let elapsed = 0; elapsed < 2000; elapsed += 20) { fresh.h.scheduler.runFor(20); fresh.jobs('previewSettle').forEach(job => tried.add(job)); }
        const where = `seed ${seed}: row measured after ${wait} ms, ${tried.size} retries`;
        assert.equal(fresh.jobs('previewSettle').length, 0, where);
        assert.ok(tried.size <= 6, where);
        if (Number.isFinite(wait)) assertSettled(fresh, where);
      }
      // Unlaid for longer than any retry cap: slow poll, then recovery without further input.
      m.unlaid = true;
      const rows2 = rows.filter(row => row.key === 'hpTextSize' || row.key === 'nameSize');
      for (const row of rows2) edit(m, row, randomValue(r, row));
      assertSlowPoll(m, 2000 + r(4000), 'seed ' + seed);
      m.unlaid = false; m.h.scheduler.runFor(1500);
      assertSettled(m, `seed ${seed}: recovered after unlaid`);
      // Close or reload while waiting: the pending poll is gone and a callback already queued does nothing.
      m.unlaid = true; m.find('HPColorsPreviewHealthSlider').value = 40 + r(9); m.fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); m.h.scheduler.runFor(400);
      const stale = m.jobs('previewSettle')[0];
      assert.ok(stale, 'seed ' + seed + ': polling before the stop');
      if (seed % 2) m.cancel();
      else runInVm(fs.readFileSync(path.join(sourceRoot, 'panorama/scripts/hp_colors_v3_preview.js'), 'utf8'), m.boot.context, 'preview-reload.js');
      assert.equal(m.jobs('previewSettle').length, 0, 'seed ' + seed + ': cancelled');
      const writes = () => [...m.find('HPColorsPreviewCanvas').children, m.find('HPColorsPreviewReadoutLine')].reduce((sum, panel) => sum + panel.styleWrites.length, 0);
      const before = writes();
      m.unlaid = false; stale.fn(); m.h.scheduler.runFor(2000);
      assert.equal(writes(), before, 'seed ' + seed + ': a stale callback repainted');
      assert.equal(m.jobs('previewSettle').length, 0, 'seed ' + seed);
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); } }
});

'use strict';
// Rules unlaid-geometry-keeps-last-and-recovers and retired-epoch-never-applies, on one hero bar.
const assert = require('node:assert/strict');
const test = require('node:test');
const { network, fixture, position } = require('./renderer-fixture');
const { seeded, publisher } = require('./renderer-property');

const { net, config, publish } = publisher();
const clamp = (v, low, high) => Math.max(low, Math.min(Math.max(low, high), v));
const close = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-3, `${what}: ${actual}, expected ${expected}`);

// The engine reports width 0 for a fading or not yet laid panel. The name and the HP row are placed from their last
// laid size: their anchor point (left, centre or right edge) stays at its spot inside the canvas, a name wider than the
// canvas is centred, and nothing moves or is released while a panel is unlaid.
test('PROP geometry: unlaid samples keep the last placement and laid ones place inside the canvas', () => {
  seeded(20, rng => {
    const settings = structuredClone(config.settings), s = settings.side.enemy;
    s.nameAlign = rng.pick(['left', 'center', 'right']); s.hpTextAlign = rng.pick(['left', 'center', 'right']);
    s.nameOffsetX = rng.pick([0, rng.int(201) - 100]); s.nameOffsetY = rng.pick([0, rng.int(41) - 20]);
    s.hpTextOffsetX = rng.int(61) - 30; s.hpTextOffsetY = rng.int(41) - 20; s.barOffsetX = rng.pick([0, rng.int(41) - 20]);
    s.hpTextVisible = true; s.nameSize = rng.pick([14, 18]); s.nameOutline = rng.pick([5, 7.5]);
    const size = { name: [50, 16], row: [28, 23] }, laid = { name: null, row: null };
    const unlaid = { name: rng.chance(0.4), row: rng.chance(0.4), inner: false };
    // The first paint follows the config at script load, so an unlaid panel is unlaid before the scripts run.
    const fx = fixture({ network: net, prepare: parts => { for (const key of ['name', 'row']) if (unlaid[key]) parts[key].actuallayoutwidth = 0; } });
    const measure = () => {
      for (const key of ['name', 'row']) fx.measure(fx[key], unlaid[key] ? 0 : size[key][0], size[key][1]);
      fx.inner.actuallayoutwidth = unlaid.inner ? 0 : 138;
    };
    measure(); publish(settings); net.advance(1700);
    const seen = {};
    for (const key of ['name', 'row']) if (!unlaid[key]) seen[key] = laid[key] = size[key];
    for (let step = 0; step < 5; step++) {
      for (const key of ['name', 'row']) {
        if (rng.chance(0.4)) size[key] = [rng.pick([20 + rng.int(150), 20 + rng.int(150), 210 + rng.int(80)]), size[key][1]];
        unlaid[key] = rng.chance(0.35);
      }
      unlaid.inner = step > 0 && fx.outline.style.width !== undefined && rng.chance(0.3);
      measure(); net.advance(1700);
      // Each panel remembers its last laid size; an unlaid bar keeps the whole last geometry sample, the name included,
      // while the HP row is read on every probe.
      for (const key of ['name', 'row']) if (!unlaid[key]) seen[key] = size[key];
      laid.row = seen.row; if (!unlaid.inner) laid.name = seen.name;
      const note = `step ${step}: ${JSON.stringify({ size, unlaid, align: [s.nameAlign, s.hpTextAlign], x: s.nameOffsetX })}`;
      assert.notEqual(fx.api.status.state, 'dormant', 'ownership is kept ' + note);
      assert.ok(fx.value.GetParent() === fx.row && fx.name.GetParent() === fx.nameFrame, 'stays adopted ' + note);
      for (const panel of [fx.name, fx.row, fx.outline, fx.stack]) assert.doesNotMatch(JSON.stringify(panel.style), /NaN|Infinity|undefined/, note);
      assert.equal(fx.outline.style.width, '71px', 'the outline keeps the last laid bar width ' + note);
      // Name: the box is left/centre/right aligned by the stylesheet in the direction the text grows, then translated.
      const q = { left: 1, center: 0.5, right: 0 };
      if (laid.name && (s.nameAlign !== 'center' || s.nameOffsetX || s.nameOffsetY)) {
        const w = 200, extent = laid.name[0], room = Math.max(2, Math.ceil(s.nameOutline)), f = q[s.nameAlign];
        const native = { left: w - extent, center: (w - extent) / 2, right: 0 }[s.nameAlign];
        const left = native + position(fx.name.style.transform)[0];
        close(left, extent > w ? (w - extent) / 2 : clamp(w / 2 + s.nameOffsetX + (2 * f - 1) * room - f * extent, 0, w - extent), 'name box ' + note);
      }
      if (laid.row) { // HP row: the same anchor rule around the bar centre, 33.5px right of it.
        const w = 200, [rw, rh] = laid.row, f = q[s.hpTextAlign], sx = s.barWidth / 79, sy = s.barHeight / 18;
        const [x, y] = position(fx.row.style.transform);
        const native = { left: w - rw, center: (w - rw) / 2, right: 0 }[s.hpTextAlign];
        const want = w / 2 + 6.5 + s.barOffsetX + 33.5 + s.hpTextOffsetX * sx + 8 * (f - 1);
        close(native + x, clamp(want, f * rw, w - (1 - f) * rw) - f * rw, 'HP row box ' + note);
        close(y, clamp(74 + s.barOffsetY - 8 + s.hpTextOffsetY * sy, 0, 210 - rh), 'HP row height ' + note);
      } else assert.ok(!fx.row.style.transform, 'a row never laid is not placed ' + note);
      if (fx.name.style.horizontalAlign) assert.equal(fx.name.style.horizontalAlign, { left: 'right', center: 'center', right: 'left' }[s.nameAlign], note);
      // Laid again, health paints on the next 0.15s tick.
      fx.inner.actuallayoutwidth = 138; fx.setHealth(step % 2 ? 50 : 10); net.advance(150);
      assert.equal(fx.fill.style.washColor, step % 2 ? '#fe681b' : '#FD4949', 'health follows ' + note);
      if (!laid.name) assert.ok(!String(fx.name.style.transform || '').includes('translate3d'), 'a name never laid is not placed ' + note);
    }
    net.worlds.length = 0;
  });
});

// A config envelope applies when it is newer within the current publisher epoch, or opens an epoch never retired.
// A retired epoch never paints again; a restarted renderer may take the current revision once more.
test('PROP epoch: any envelope order paints exactly what the newest accepted publisher said', () => {
  // No menu on this network: the envelopes below are the only publishers.
  const alone = network(); alone.menu = { harness: { handlerEntries: [], scheduler: { runFor() {} } } };
  seeded(30, rng => {
    const fx = fixture({ network: alone }); fx.setHealth(0);
    const api = () => fx.h.$.HPColorsV3Renderer;
    const retired = new Set(), history = [];
    let epoch = '', rev = -1, color = null;
    for (let step = 0; step < 24; step++) {
      if (rng.chance(0.1)) {
        if (rng.chance(0.5)) { api().stop(); api().start(); } else fx.boot.includeScripts();
        color = null; history.push('restart');
      }
      const e = rng.pick(['A', 'B', 'C', 'D']), r = rng.int(6), paint = '#' + (0x101010 + step * 0x050301).toString(16).toUpperCase();
      const settings = structuredClone(config.settings); settings.side.enemy.barColorLow = paint;
      alone.broadcast(JSON.stringify({ magic: config.magic, epoch: e, revision: r, settings }));
      history.push(e + r);
      if (e === epoch ? r > rev || color === null && r === rev : !retired.has(e)) {
        if (epoch && epoch !== e) retired.add(epoch);
        epoch = e; rev = r; color = paint;
      }
      alone.advance(1100);
      assert.equal(fx.fill.style.washColor || null, color, `after ${history.join(' ')}`);
    }
    alone.worlds.length = 0;
  });
});

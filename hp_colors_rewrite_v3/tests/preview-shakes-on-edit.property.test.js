'use strict';
// Turning Shake on, or changing its strength, shakes the preview sample for 3 s, whatever native call fails while the
// sample is repainted (past bug: the edit shake did not fire when the repaint threw). The menu swallows that error, so
// the shake is all the player sees. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { seeds, propRng, booted, randomValue, edit } = require('./property-fixture');
const { computed } = require('./style-cascade');

const OWN = 'HPC3PreviewShakeEdit'; // the shake's own write: failing that one is not a repaint failure

// A menu whose preview panels fail one native call during a push that asks for a shake.
function faultyMenu() {
  let armed = false, countdown = 0, calls = 0;
  const native = () => { if (!armed) return; calls++; if (countdown > 0 && --countdown === 0) throw new Error('injected native failure'); };
  function instrument(panel) {
    for (const method of ['SetHasClass', 'BHasClass', 'GetParent', 'FindChild']) {
      const call = panel[method].bind(panel);
      panel[method] = (...args) => { if (args[0] !== OWN) native(); return call(...args); };
    }
    const style = new Proxy(panel.style, { set(target, key, value) { native(); target[key] = value; return true; } });
    Object.defineProperty(panel, 'style', { configurable: true, get: () => style });
    let text = panel.text;
    Object.defineProperty(panel, 'text', { configurable: true, get: () => text, set(value) { native(); text = value; } });
  }
  const m = booted({ beforeScripts(find) { (function walk(panel) { panel.children.slice().forEach(walk); instrument(panel); })(find('HPColorsPreview')); } });
  const api = m.h.$.HPColorsV3Preview, push = api.setSettings;
  let failed = 0, reach = 40;
  api.setSettings = (next, view) => {
    armed = !!(view && view.shake); calls = 0;
    try { return push.call(api, next, view); }
    catch (error) { failed++; throw error; }
    finally { if (armed) reach = Math.max(1, calls); armed = false; }
  };
  return Object.assign(m, {
    // Fails the `at`-th native call of the next push; `reach` is how many the last one made.
    fail: at => { countdown = at; }, reach: () => reach, failed: () => failed,
  });
}

function history(seed) {
  const r = propRng(seed), log = [], m = faultyMenu();
  m.open(); m.h.scheduler.runFor(1000);
  const rows = Array.from(m.h.$.HPColorsV3Settings.controls);
  const row = key => rows.find(each => each.key === key);
  const other = ['barWidth', 'barHeight', 'barColorHigh', 'hpTextSize', 'nameVisible', 'lineOpacity'].map(row);
  const motion = m.find('HPColorsPreviewMotion');
  const shaking = () => !['', 'none', undefined].includes(computed(motion, 'animationName'));
  for (let step = 0; step < 24; step++) {
    const op = r(8), before = m.settings().shared;
    if (op === 0) { const side = r(2) ? 'Enemy' : 'Ally'; m.fire('HPColorsPreviewSideOption' + side); log.push('side ' + side); continue; }
    if (op === 1) { const next = other[r(other.length)], value = randomValue(r, next); edit(m, next, value); log.push(next.key + '=' + value); continue; }
    m.h.scheduler.runFor(3100);
    assert.ok(!shaking(), `seed ${seed} step ${step}: still shaking 3 s later, after ${log.slice(-5).join(' ; ')}`);
    const key = before.damageShakeEnabled && op < 6 ? 'damageShakeStrength' : 'damageShakeEnabled';
    const value = key === 'damageShakeEnabled' ? !before[key] : 1 + (before[key] - 1 + 1 + r(9)) % 10;
    const at = r(3) ? 1 + r(m.reach()) : 0;
    m.fail(at); edit(m, row(key), value); m.fail(0);
    log.push(key + '=' + value + (at ? ` (native call ${at} of the repaint fails)` : ''));
    const where = `seed ${seed} step ${step} after ${log.slice(-5).join(' ; ')}`;
    assert.equal(m.settings().shared[key], value, where + ': the edit itself');
    assert.equal(shaking(), m.settings().shared.damageShakeEnabled, where + ': preview shake');
  }
  return m.failed();
}

test('PROP preview shake: an edit of Shake shakes the sample even when its repaint fails', () => {
  let failed = 0;
  for (const seed of seeds(8)) {
    try { failed += history(seed); }
    catch (error) { throw new Error(`seed ${seed} (replay: PROP_SEED=${seed}): ${error.message.slice(0, 900)}`, { cause: error }); }
  }
  if (!process.env.PROP_SEED) assert.ok(failed > 10, 'repaints that failed: ' + failed);
});

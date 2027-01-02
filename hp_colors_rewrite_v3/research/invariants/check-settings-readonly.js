'use strict';
// BOUNDED check of "nothing in a world context writes into an accepted settings section".
// world_settings.js hands the SAME section object to every later revision whose section did not change, and the renderer
// skips its repaint when the section object is the same (unaffected()). A write into a section would change every later
// revision without a repaint. Here each section is wrapped in a Proxy that records writes, then every settings row is
// moved once, on two bases (defaults; every switch on), for a hero of each side, an objective and a camp.
// Run: node check-settings-readonly.js
const path = require('node:path');
const { LANE, src, check, done } = require('./lib');
const { fixture } = require(path.join(LANE, 'tests/renderer-fixture.js'));

const RECORDER = 'return { sent: sent, values: new Proxy(values, { ' +
  'set: function (t, k, v) { ($.__writes || ($.__writes = [])).push(String(k)); t[k] = v; return true; }, ' +
  'deleteProperty: function (t, k) { ($.__writes || ($.__writes = [])).push("delete " + String(k)); delete t[k]; return true; }, ' +
  'defineProperty: function (t, k, d) { ($.__writes || ($.__writes = [])).push("define " + String(k)); return Reflect.defineProperty(t, k, d); } }) };';
function recording(relative, text) {
  if (!relative.endsWith('hp_colors_v3_world_settings.js')) return text;
  const out = text.replace('return { sent: sent, values: values };', RECORDER);
  if (out === text) throw new Error('recorder pattern');
  return out;
}
let messages = 0, writes = [], painted = 0;
for (const classes of [['player', 'enemy'], ['player', 'friend'], ['building', 'enemy', 'boss_tier1'], ['creature', 'team_neutral', 'neutral_normal']]) {
  const fx = fixture({ classes, transformScript: recording });
  fx.advance(1600);
  const c = fx.menu.harness.$.HPColorsV3Settings;
  const other = row => {
    if (row.type === 'boolean') return !row.default;
    if (row.type === 'color') return row.default === '#123456' ? '#654321' : '#123456';
    if (row.type === 'enum') return row.options.find(o => o.value !== row.default).value;
    const dec = (String(row.step).split('.')[1] || '').length, up = Number((row.default + row.step).toFixed(dec));
    return up <= row.bounds[1] ? up : Number((row.default - row.step).toFixed(dec));
  };
  let revision = 0;
  for (const base of ['defaults', 'switches on']) {
    const on = [];
    if (base !== 'defaults') c.controls.forEach((row, index) => { if (row.type === 'boolean' && row.default === false && !/^hide|Hide/.test(row.key)) on.push(index, true); });
    c.controls.forEach((row, index) => {
      const changed = on.filter((_, i) => on[i - (i % 2)] !== index).concat([index, other(row)]);
      const before = fx.api.status.fullPaints;
      fx.net.broadcast(JSON.stringify({ magic: c.magic, epoch: 'sweep-' + classes.join('-'), revision: revision++, layout: c.wireLayout, changed }));
      fx.advance(200); messages++;
      if (fx.api.status.revision !== revision - 1) throw new Error('message refused: ' + row.key + ' ' + JSON.stringify(other(row)));
      painted += fx.api.status.fullPaints - before;
    });
  }
  writes = writes.concat((fx.h.$.__writes || []).map(key => classes.join('+') + ': ' + key));
  if (classes[1] === 'team_neutral') { // control: the recorder does see a write
    let held = null; fx.api.onState(state => { held = state.settings; })();
    held.shared.enabled = held.shared.enabled;
    check('control: a deliberate write is recorded', (fx.h.$.__writes || []).join() === 'enabled');
  }
}
check('no write into an accepted settings section in ' + messages + ' revisions (4 kinds of bar x 2 bases x 337 rows)', !writes.length, painted + ' paints; ' + writes.slice(0, 5).join(', '));
// The text of every script that reads accepted settings in a world or top bar context: no assignment through them.
const assign = /\b(?:settings|config|cfg|next\.settings)\.(?:shared|side)(?:\.[A-Za-z_]\w*|\[[^\]]+\])+\s*(?:=(?!=)|\+=|-=|\+\+|--)/g;
for (const name of ['renderer', 'timers_world', 'timers_hud']) {
  const found = src(name).match(assign) || [];
  check('text of ' + name + '.js: no assignment through settings.shared / settings.side', !found.length, found.slice(0, 3).join(' | '));
}
done('check-settings-readonly (bounded)');

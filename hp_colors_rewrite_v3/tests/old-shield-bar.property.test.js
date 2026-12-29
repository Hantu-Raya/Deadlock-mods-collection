'use strict';
// PROP old shield bar: with it chosen, it runs on the stock HUD and on QOLLOCK's (all but the theme that draws the bars
// invisible), and the recent heal and damage numbers always keep their room inside the health box.
// Past bugs: it never ran on QOLLOCK; its narrower box left the heal and damage numbers past the right edge.
const test = require('node:test');
const assert = require('node:assert/strict');
const { profile, launch } = require('./storage-fixture');
const { hudTree, setStyle, master, fill } = require('./shield-fixture');
const { seeds, random } = require('./seeded');

// The game's own place, in its stylesheets: a 250px box with the counters 165px and 160px from its left.
const STOCK_WIDTH = 250, STOCK_LEFT = { healCounters: 165, damageCounters: 160 };
// Every layout the game has shipped leaves a counter at least this much to the box's right edge (115 - 35).
const ROOM = 80;
const HIDDEN = 'minecraft_healthbar_active';
const THEMES = ['minimalist_healthbar_active', 'fg_healthbar_active', 'klutz_healthbar_active', 'budhud_healthbar_active', HIDDEN];
const written = (panel, key, stock) => panel.style[key] ? parseFloat(panel.style[key]) : stock;

test('PROP old shield bar: it runs on every HUD, and the heal and damage numbers stay inside the health box', () => {
  const ran = { stock: 0, qollock: 0, themed: 0, off: 0 };
  for (const seed of seeds(8)) {
    const r = random(seed), f = launch(profile());
    f.run(2000);
    let h, state, qollock = r.chance(0.5), separate = true, on = true, log = [];
    const engine = next => { state = next; h.engine(state); };
    // A rebuilt HUD is the other kind, so one game meets both.
    const mount = () => { qollock = !qollock; h = hudTree(f, { qollock }); state = { H: 1020, M: 1020, cap: 0 }; };
    mount(); setStyle(f, 'separate');
    for (let step = 0; step < 24; step++) {
      // HP Colors off does not stay for long, so most steps meet the bar in use.
      const what = !on && r.chance(0.7) ? 'master' : r.pick(['engine', 'engine', 'engine', 'engine', 'style', 'master', 'rebuild', 'rebuild', 'theme', 'theme', 'theme']);
      if (what === 'engine') {
        const cap = r.chance(0.6) ? 600 : 0;
        engine({ H: 1 + r.int(2000), M: 2000, S: cap ? r.int(600) : 0, B: r.chance(0.3) ? 1 + r.int(400) : 0, cap });
      } else if (what === 'style') { separate = r.chance(0.8); setStyle(f, separate ? 'separate' : 'merged'); }
      else if (what === 'master') { on = !on; master(f); }
      else if (what === 'rebuild') { h.hud.SetParent(null); mount(); }
      // QOLLOCK has one health bar type at a time: none, or one of its themes.
      else if (qollock) { const next = r.pick([...THEMES, HIDDEN, '', '', '']); for (const theme of THEMES) h.container.SetHasClass(theme, theme === next); }
      f.run(r.pick([1500, 3000]));
      log.push(what);
      const note = `seed ${seed} step ${step}${qollock ? ' QOLLOCK' : ''} (${log.join(' ')}):`;
      const theme = qollock && THEMES.find(name => h.container.BHasClass(name)), active = on && separate && theme !== HIDDEN;
      if (active) {
        assert.equal(h.shield.style.visibility, state.cap ? 'visible' : 'collapse', note + ' the old shield bar');
        assert.equal(h.merged.style.visibility, 'collapse', note + ' the shield part inside the health bar');
        if (state.cap) assert.ok(Math.abs(fill(h) - state.H / state.M) < 0.003, `${note} the health bar fills ${fill(h)}, health is ${state.H / state.M}`);
        ran[theme ? 'themed' : qollock ? 'qollock' : 'stock']++;
      } else {
        assert.ok(h.shield.style.visibility !== 'visible' && h.merged.style.visibility !== 'collapse', note + ' the game has its own bar back');
        ran.off++;
      }
      const width = written(h.regen, 'width', STOCK_WIDTH);
      for (const [counter, stock] of Object.entries(STOCK_LEFT)) {
        const left = written(h[counter], 'marginLeft', stock);
        assert.ok(width - left >= ROOM, `${note} ${counter} start ${left}px into a ${width}px box`);
      }
    }
  }
  assert.ok(Object.values(ran).every(count => count > 5) || process.env.PROP_SEED, 'every kind of HUD was tried: ' + JSON.stringify(ran));
});

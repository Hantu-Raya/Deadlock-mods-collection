'use strict';
// Rule own-hud-wash-tracks-mode-and-bar (own-hud.test.js examples). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { profile, launch } = require('./storage-fixture');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const TEXTURE = 'url("s2r://panorama/images/hud/healthbar/healthbar_fill_texture_png.vtex")';
const PROPS = ['backgroundImage', 'backgroundColor', 'washColor'];
const WHITE = [TEXTURE, '#FFFFFF', '#FFFFFF'], STOCK = ['', '', ''];

// The engine HUD is reached from the Escape menu's top panel by id; its bar is found by traversal.
function hudTree(f, team = 'team1', leftover, existing) {
  const hud = existing || new MockPanel('Panel', f.harness.root, 'Hud');
  const middle = new MockPanel('Panel', hud, 'HudMiddle');
  const container = new MockPanel('Panel', middle, 'health_and_abilities_container');
  if (team) container.AddClass(team);
  const wrapper = new MockPanel('Panel', container, 'HealthWrapper');
  const bars = new MockPanel('Panel', wrapper, 'hud_health_bars');
  const bar = new MockPanel('Panel', bars, 'health_bar');
  const right = new MockPanel('Panel', bar, 'health_bar_Right');
  const left = new MockPanel('Panel', bar, 'health_bar_Left');
  // A unit-status-like panel inside the HUD that must never be touched.
  const decoy = new MockPanel('Panel', hud, 'unit_healthbar_lagging');
  if (leftover) Object.assign(left.style, leftover);
  for (const panel of [hud, container, bars, bar, right, left, decoy]) panel.__styleWrites.length = 0;
  return { hud, container, wrapper, bars, bar, right, left, decoy };
}
function look(panel) { return PROPS.map(key => panel.style[key] || ''); }
function contract(f) { return f.harness.$.HPColorsV3Settings; }
function find(f, id) { const panel = f.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; }
function setMode(f, value) {
  const row = contract(f).controls.find(r => r.key === 'hudHealthColorMode');
  find(f, row.options.find(o => o.value === value).id).events.onactivate();
}
function setHex(f, key, value) {
  const entry = find(f, contract(f).controls.find(r => r.key === key).hexId);
  entry.text = value; entry.events.ontextentrysubmit();
}
function master(f) { find(f, contract(f).controls.find(r => r.key === 'enabled').toggleId).events.onactivate(); }
function hudJobs(f) { return f.harness.scheduler.jobs.filter(job => job.fn && job.fn.name === 'hudWatch'); }
function rejectOnce(panel, property) {
  const original = panel.style; let rejected = 0;
  panel.style = new Proxy(original, { set(target, key, value) {
    if (key === property && value === null && !rejected) { rejected++; throw new Error('native setter rejected'); }
    target[key] = value; return true;
  } });
  return () => rejected;
}
test('PROP ownhud: any HUD history settles to the mode colour on the live bar only', () => {
  const TEAM = { team1: '#E7B659', team2: '#5B79E6' };
  // A boot costs more than the game it plays: each seed boots once and plays four games on it in a row.
  for (const seed of seeds(8)) { try {
    { // A pending load paints nothing and releases an earlier context's leftovers.
      const rp = propRng(seed + 1000), pending = launch(profile(), { dropTitle: () => true });
      const left = { backgroundImage: TEXTURE, backgroundColor: '#FFFFFF', washColor: '#123456' };
      for (const key of PROPS) if (!rp(3)) delete left[key];
      const old = hudTree(pending, ['team1', 'team2', ''][rp(3)], left);
      pending.reload({ dropTitle: () => true }); pending.run([500, 3000][rp(2)]);
      assert.notEqual(pending.status(), 'Saved'); assert.deepEqual(look(old.left), STOCK, 'pending load'); assert.equal(hudJobs(pending).length, 0, 'no watch while loading');
    }
    const armed = new Map(); const LOG = []; const r = propRng(seed), f = launch(profile()), bars = [], others = [];
    let h = null, shell = null, on = true, mode = 'off', custom = '#FFFF00';
    const mount = existing => { const t = ['team1', 'team2', ''][r(4) % 3]; h = hudTree(f, t, undefined, existing); bars.push(h.left); others.push(h.hud, h.container, h.bars, h.bar, h.right, h.decoy); shell = null; };
    const fresh = () => { h.left = new MockPanel('Panel', h.bar, 'health_bar_Left'); bars.push(h.left); };
    const want = () => { if (!on || !h) return STOCK; if (mode === 'custom') return [TEXTURE, '#FFFFFF', custom]; if (mode === 'off') return WHITE;
      const a = h.container.BHasClass('team1'), b = h.container.BHasClass('team2'); return a !== b ? [TEXTURE, '#FFFFFF', TEAM[a ? 'team1' : 'team2']] : STOCK; };
    // A bar that was replaced or detached is handed back within one 1 s check.
    const handedBack = old => { if (armed.has(old)) return; f.run(1100); assert.deepEqual(look(old), STOCK, 'replaced bar released within one check, ' + LOG.join(' | ')); };
    if (r(3)) mount();
    f.run([0, 500, 3000][r(3)]); f.run(2000);
    for (let game = 0; game < 4; game++) {
    if (game && h && r(2)) { const old = h.left; h.hud.SetParent(null); h = null; handedBack(old); }
    for (let step = 0; step < 16; step++) {
      const was = [mode, custom, on].join(); const op = r(11); LOG.push(op + (h ? '' : '-') + ':' + mode + ':' + custom + ':' + on);
      if (op === 0) { mode = ['off', 'team', 'custom'][r(3)]; setMode(f, mode); }
      else if (op === 1) { if (mode !== 'custom') { mode = 'custom'; setMode(f, mode); } if (!on) { on = true; master(f); } custom = ['#445566', '#12AB34', '#0A0B0C'][r(3)]; setHex(f, 'hudHealthColor', custom); }
      else if (op === 2) { on = !on; master(f); }
      else if (!h) { if (!shell && r(2)) { shell = new MockPanel('Panel', f.harness.root, 'Hud'); f.run(r(2) ? 0 : 3000); } else mount(shell || undefined); }
      else if (op === 3) { const c = ['team1', 'team2'][r(2)]; if (h.container.BHasClass(c)) h.container.RemoveClass(c); else h.container.AddClass(c); }
      else if (op === 4) { h.left.DeleteAsync(0); fresh(); }
      else if (op === 5) { const old = h.left; old.SetParent(h.hud); fresh(); handedBack(old); }
      else if (op === 6) { const old = h.left; h.hud.SetParent(null); h = null; if (r(2)) mount(); handedBack(old); }
      else if (op === 7) h.bars.SetParent(new MockPanel('Panel', h.container, 'Wrap' + game + '_' + step));
      else if (op === 8) { if (!armed.has(h.left)) armed.set(h.left, rejectOnce(h.left, PROPS[r(3)])); }
      else if (op === 9 && (!armed.has(h.left) || armed.get(h.left)())) { f.run(8000); const expected = want(); if (expected !== STOCK) { h.left.style.washColor = 'rgb(225, 0, 0)'; f.run(3000); assert.equal(h.left.style.washColor, 'rgb(225, 0, 0)', 'seed ' + seed + ': foreign colour left alone'); h.left.style.washColor = null; if (r(2)) h.left.style.backgroundColor = null; f.run(1000); assert.deepEqual(look(h.left), expected, 'seed ' + seed + ': cleared wash repainted'); } }
      else { h.left.DeleteAsync(0); f.run(r(2) ? 0 : 5000); fresh(); }
      // A settings edit paints at once, without waiting for the 1 s watch.
      if (was !== [mode, custom, on].join() && h && !armed.has(h.left)) assert.deepEqual(look(h.left), want(), 'seed ' + seed + ': edit paints at once, ' + LOG.join(' | '));
      if (r(2)) f.run([100, 1000, 5000][r(3)]);
    }
    if (h && on && seed % 3 === 0 && !armed.has(h.left)) { f.run(8000); rejectOnce(h.left, PROPS[r(3)]); on = false; master(f); }
    f.run(15000);
    const where = 'seed ' + seed + ' mode ' + mode + ' on ' + on + ' ' + LOG.join(' | ') + ' hex=' + f.settings().shared.hudHealthColor;
    if (h) assert.deepEqual(look(h.left), want(), where);
    for (const bar of bars) if ((!h || bar !== h.left) && bar.IsValid()) assert.deepEqual(look(bar), STOCK, where + ': old bar released');
    for (const panel of others) assert.equal(panel.__styleWrites.length, 0, where + ': only the left fill is written');
    for (const bar of bars) assert.ok(bar.__styleWrites.every(w => PROPS.includes(w.property) && w.value !== ''), where + ': three properties, never ""');
    if (!on) assert.equal(hudJobs(f).length, 0, where + ': no watch while off'); else assert.equal(hudJobs(f).length, 1, where + ': one watch');
    const writes = bars.reduce((n, b) => n + b.__styleWrites.length, 0); f.run(10000);
    assert.equal(bars.reduce((n, b) => n + b.__styleWrites.length, 0), writes, where + ': steady state writes nothing');
    if (h) for (const next of ['off', 'team', 'custom']) { mode = next; setMode(f, mode); f.run(1000); assert.deepEqual(look(h.left), want(), 'seed ' + seed + ': final ' + mode + ' on ' + on); }
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message, { cause: error }); } }
});

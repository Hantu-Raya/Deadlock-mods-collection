'use strict';
// Rule hero-route-fires-once-and-respects-manual. A route fires once per hero, phase or route target, so whatever
// the player does by hand stays until one of those changes; edits go into the applied custom preset only.
const assert = require('node:assert/strict');
const test = require('node:test');
const { profile, launch, CURRENT } = require('./storage-fixture');
const { installTopBarIdentityTree } = require('../../scripts/hp-colors-panorama-test-adapter');
const { latestPublishedConfig } = require('./boot-layout');
const { clone: copy, propRng, seeds } = require('./seeded');
const BAKED = 'baked_default';
const HEROES = ['Infernus', 'Seven', 'Vindicta'], MAP = { hero_inferno: 'A', hero_gigawatt: 'B' };
const MAPPED = { Infernus: 'A', Seven: 'B' };

function setup(bundle) {
  const disk = profile(), m = launch(disk), h = m.harness;
  const tree = installTopBarIdentityTree(h, { heroName: '' }); m.run(3000);
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event = 'onactivate') => { const fn = find(id).events[event]; assert.equal(typeof fn, 'function', id); fn(); };
  const defaults = copy(h.$.HPColorsV3Settings.defaults);
  const preset = (id, color) => { const settings = copy(defaults); settings.side.enemy.barColorLow = color; return { id, name: id, settings }; };
  const colors = { A: '#112233', B: '#445566', C: '#778899' };
  h.$.HPColorsV3Store.replaceBundle({ settings: defaults, presets: Object.entries(colors).map(([id, color]) => preset(id, color)), heroPresets: MAP, ...bundle });
  return { ...m, h, tree, disk, find, fire, defaults, colors, bundle: () => copy(h.$.HPColorsV3Store.getBundle()) };
}

test('PROP route: a wall clock set back does not delay finding a late top bar', () => {
  for (const seed of seeds(4)) {
    const r = propRng(seed), m = launch(profile()), h = m.harness, Clock = m.context.Date;
    let back = 0;
    m.context.Date = class extends Clock { static now() { return Clock.now() - back; } };
    m.run(3000); // no top bar yet: the menu waits before it looks again
    const settings = copy(h.$.HPColorsV3Settings.defaults);
    settings.side.enemy.barColorLow = '#112233';
    h.$.HPColorsV3Store.replaceBundle({ settings: copy(h.$.HPColorsV3Settings.defaults), presets: ['A', 'B'].map(id => ({ id, name: id, settings })), heroPresets: MAP });
    back = 10000 + r(3600000);
    installTopBarIdentityTree(h, { heroName: 'Infernus' }); m.run(9000);
    assert.equal(h.$.HPColorsV3Store.getBundle().settings.side.enemy.barColorLow, '#112233', `seed ${seed}: clock ${back} ms back`);
  }
});

test('PROP route: manual presets and edits stay until the hero, phase or route changes', () => {
  for (const seed of seeds(6)) { const LOG = []; try {
    const r = propRng(seed), heroDefault = [null, 'C', 'C'][r(3)], m = setup({ heroDefault });
    const base = m.defaults.side.enemy.barColorLow, presets = { ...m.colors };
    let hero = null, source = '', wasMapped = false, routed = '', color = base, saves = 0;
    const route = () => {
      if (!hero) return;
      const mapped = !!MAPPED[hero];
      let id = mapped ? MAPPED[hero] : heroDefault;
      if (id === null && wasMapped) id = BAKED;
      const key = hero + '|' + id;
      if (key === routed) return;
      routed = key;
      if (id === null || id === source) return;
      color = id === BAKED ? base : presets[id]; source = id; wasMapped = mapped;
    };
    const open = () => { if (!m.h.$.HPColorsMenuIsOpen()) m.h.$.HPColorsMenuToggle(); m.fire('HPColorsNavPresetsButton'); };
    const tile = id => id === BAKED ? m.find('HPColorsPresetDefault') :
      m.find('HPColorsPresetList').Children().find(child => child.GetAttributeString('hpv3_preset_id', '') === id);
    for (let step = 0; step < 16; step++) {
      // Every save is followed by an edit: the new preset has to be the one that takes it.
      const op = LOG.at(-1) === 'save' ? 'edit' : ['hero', 'hero', 'apply', 'apply', 'edit', 'phase', 'reload', 'save'][r(8)];
      LOG.push(op);
      if (op === 'hero') { hero = HEROES[r(3)]; m.tree.setHeroName(hero); m.run(3000); route(); }
      else if (op === 'apply') { // The baked Default hides after the first SAVE NEW.
        const id = Object.keys(presets).concat(saves ? [] : [BAKED])[r(Object.keys(presets).length + (saves ? 0 : 1))];
        LOG.push(id); open(); m.fire(tile(id).id); m.fire('HPColorsPresetSelectedApplyButton');
        color = id === BAKED ? base : presets[id]; source = id; wasMapped = false; m.run(3000);
      } else if (op === 'edit') {
        color = '#' + (0xA00000 + seed * 256 + step).toString(16).toUpperCase(); open();
        m.find('HPColorsBarColorLowEnemyHex').text = color; m.fire('HPColorsBarColorLowEnemyHex', 'ontextentrysubmit');
        if (presets[source] !== undefined) presets[source] = color;
        m.run(3000);
      } else if (op === 'phase') {
        if (r(2)) { m.tree.hud.AddClass('GameStatePreGame'); m.run(3000); m.tree.hud.RemoveClass('GameStatePreGame'); }
        else { m.tree.setGameTime('-0:30'); m.run(3000); m.tree.setGameTime('0:05'); }
        m.run(6000); routed = ''; route();
      } else if (op === 'reload') { m.includeScripts(); m.onload(); m.run(3000); route(); }
      else if (saves < 3) {
        open(); m.find('HPColorsPresetNameEntry').text = 'Saved ' + saves++; m.fire('HPColorsPresetSaveButton'); m.run(3000);
        source = m.bundle().presets.at(-1).id; presets[source] = color; wasMapped = false;
      }
      const where = 'step ' + step + ' ' + LOG.join(',') + ' hero ' + hero + ' default ' + heroDefault;
      const want = copy(m.defaults); want.side.enemy.barColorLow = color;
      assert.deepEqual(copy(latestPublishedConfig(m.h).settings), want, where + ': HUD settings');
      assert.deepEqual(Object.fromEntries(m.bundle().presets.map(p => [p.id, p.settings.side.enemy.barColorLow])), presets, where + ': preset library');
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

test('PROP route: a store that refuses preset edits is not asked for a library copy every second', () => {
  const made = setup({}); made.run(8000);
  const parts = made.disk.disk.get(CURRENT).split('.');
  const body = JSON.parse(Buffer.from(parts[2], 'base64url').toString()); body.v = made.h.$.HPColorsV3Settings.recordVersion + 1;
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  made.disk.disk.set(CURRENT, 'HPV2S1.' + made.codec.checksum(payload) + '.' + payload);
  const m = launch(made.disk), tree = installTopBarIdentityTree(m.harness, { heroName: HEROES[0] }); m.run(3000);
  assert.equal(m.status(), 'Save from a newer version');
  const real = m.harness.$.HPColorsV3Store; let copies = 0;
  m.harness.$.HPColorsV3Store = { ...real, getBundle: (...args) => { copies++; return real.getBundle(...args); } };
  const r = propRng(Number(process.env.PROP_SEED) || 1);
  for (let step = 0; step < 6; step++) {
    const hero = HEROES[r(3)]; tree.setHeroName(hero); copies = 0; m.run(10000);
    assert.ok(copies <= 1, 'step ' + step + ' ' + hero + ': library copied ' + copies + ' times in 10 s');
  }
});

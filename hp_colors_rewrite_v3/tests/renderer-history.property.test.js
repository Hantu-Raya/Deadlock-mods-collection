'use strict';
// Rule world-state-is-a-function-of-settings-and-native-facts, history half: a bar that lived through changes (settings,
// classes on itself or an ancestor, deleted and replaced engine panels, restarts, timer updates) shows what a fresh bar
// with the final settings and facts shows. It also never rolls back over a panel the engine deleted.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { fixture, network, mountMenu, editMenu, deleteLive } = require('./renderer-fixture');
const { random, seeds } = require('./seeded');
const { seeded, publisher, randomSettings, randomClasses, randomFacts, applyFacts, addClasses, engine } = require('./renderer-property');

// The computer clock can be set back (time sync, the player). No bar may wait it out.
test('PROP world: after the computer clock jumps back, a live bar, a reused overlay and a new bar still follow', () => {
  for (const seed of seeds(6)) {
    const r = random(seed), net = network(), menu = mountMenu(net), skew = { ms: 0 };
    const set = (key, value, side) => editMenu(menu, key, value, side);
    for (const [side, color] of [['enemy', '#FF0000'], ['ally', '#0000FF']]) {
      set('barColorEnabled', true, side); set('barColorMode', 'fixed', side);
      for (const key of ['barColorLow', 'barColorMid', 'barColorHigh']) set(key, color, side);
    }
    set('hpTextVisible', true, 'enemy'); set('hpTextColorMode', 'team', 'enemy');
    const setBack = context => { const Clock = context.Date; context.Date = class extends Clock { static now() { return Clock.now() - skew.ms; } }; };
    const live = fixture({ network: net }), reused = fixture({ network: net });
    for (const context of [menu.context, live.boot.context, reused.boot.context]) setBack(context);
    net.advance(1500);
    const steps = 2 + r.int(6), jump = r.int(steps), back = 60000 + r.int(3600000), note = `seed ${seed}: ${back} ms back at step ${jump}`;
    for (let step = 0; step < steps; step++) {
      if (step === jump) skew.ms = back;
      live.setHealth(20 + r.int(70)); net.advance(r.int(2000));
    }
    live.h.root.AddClass('team2'); reused.h.root.classes = ['player', 'friend'];
    const fresh = fixture({ network: net });
    net.advance(2500);
    assert.equal(live.value.style.washColor.toUpperCase(), '#5B79E6', 'live bar, ' + note);
    assert.equal(reused.fill.style.washColor, '#0000FF', 'reused overlay, ' + note);
    assert.equal(fresh.fill.style.washColor, '#FF0000', 'new bar, ' + note);
  }
});

const { net: world, config, controls, publish, change } = publisher();
const OFTEN = ['barColorEnabled', 'barStyle', 'barVisible', 'pulseEnabled', 'hpTextVisible', 'nameVisible', 'barOffsetX', 'barOffsetY', 'neutralEnabled',
  'objectiveEnabled', 'staminaColorEnabled', 'staminaShape', 'pickupTimersEnabled', 'levelsVisible', 'killBountyEnabled', 'ultimateTimerEnabled', 'hpPositionX', 'hpPositionY'];
const blank = v => v === undefined || v === null ? '' : String(v);

// Everything the mod can change on one bar, with blank and released values folded together.
function shown(fx) {
  const out = {};
  const panels = { root: fx.root, fill: fx.fill, delta: fx.delta, healing: fx.healing, shield: fx.shield, armor: fx.armor, value: fx.value, name: fx.name,
    stack: fx.stack, status: fx.status, motion: fx.motion, row: fx.row, outline: fx.outline, effects: fx.parts.effects,
    level: fx.parts.level, ult: fx.parts.ult, ultReady: fx.parts.ultReady, ultBackground: fx.parts.ultBackground, stamina: fx.parts.stamina };
  fx.lines.Children().forEach((line, i) => { panels['line' + i] = line; });
  fx.parts.staminaPips.forEach(({ icon }, i) => { panels['icon' + i] = icon; });
  for (const [name, panel] of Object.entries(panels)) {
    const styles = {};
    for (const [key, value] of Object.entries(panel.style)) {
      // Fill/layer clips are the engine's; the explicit stock alignments stay after a release.
      if (blank(value) === '' || key === 'clip' || name === 'name' && value === 'center' || name === 'row' && value === 'right') continue;
      styles[key] = String(value);
    }
    out[name] = { styles, parent: panel.GetParent() && panel.GetParent().id, classes: [...panel.classes].filter(c => c.startsWith('HPColorsV3')).sort() };
  }
  const bounds = fx.root.FindChildTraverse('HPColorsV3BountyValue');
  out.bounty = fx.root.BHasClass('HPColorsV3KillBounty') ? bounds && bounds.text : null;
  return out;
}

test('PROP world: after any history the bar equals a fresh bar with the final settings and facts', () => {
  seeded(12, rng => {
    let settings = randomSettings(rng, { config, controls, change }, OFTEN), facts = { ...randomFacts(rng), classes: ['player', 'enemy'] }, ultimate = null;
    let lines = [0, 1, 2, 3, 4, 5].map(i => 'Line' + i); // the engine's line panels
    const above = [], history = [];
    const build = () => {
      let higher;
      const fx = fixture({ network: world, classes: [], prepare(parts, h) {
        engine(parts, h); higher = new MockPanel('Higher', { operationCounts: h.operationCounts }); higher.add(h.root);
        parts.lines.RemoveAndDeleteChildren();
        for (const id of lines) new MockPanel('Panel', parts.lines, id).AddClass('line_small');
      } });
      fx.higher = higher; return fx;
    };
    const fx = build();
    const set = () => { fx.resize(...facts.canvas); applyFacts(fx, facts); addClasses(fx.higher, above); };
    const timers = bar => { if (ultimate !== null) bar.h.$.HPColorsV3Renderer.setTimerFacts({ pickupAllowed: true, ultimateAngle: ultimate, bounty: 1200 }); };
    const toggle = () => publish(settings, rng.chance(0.5));
    set(); publish(settings); world.advance(1800);
    for (let step = 0; step < 7; step++) {
      const op = rng.int(9);
      history.push(op);
      if (op === 0) { // some rows change
        for (let i = 0; i < 6; i++) { const control = rng.pick(controls); settings = change(rng, settings, control, rng.pick(['enemy', 'ally'])); }
        settings.shared.enabled = !rng.chance(0.1); toggle();
      } else if (op === 1) { facts = { ...randomFacts(rng), canvas: facts.canvas }; applyFacts(fx, facts); }
      else if (op === 2) { // the kind or relation is only visible on a higher ancestor
        const next = randomClasses(rng); facts = { ...facts, classes: rng.chance(0.5) ? [] : next };
        above.length = 0; above.push(...next); applyFacts(fx, facts); addClasses(fx.higher, above);
      } else if (op === 3 && lines.length) { // the engine deletes a washed line between ticks: nothing else may change
        settings = structuredClone(settings); settings.side.enemy.linesVisible = settings.side.enemy.lineColorEnabled = true;
        publish(settings); world.advance(6000);
        const look = () => [!!fx.fill.style.washColor, fx.primary.style.uiScaleX, fx.value.GetParent().id];
        const before = look();
        const doomed = rng.pick(lines); lines = lines.filter(id => id !== doomed);
        deleteLive(fx.lines.FindChild(doomed), { count: 0 });
        fx.setHealth(facts.health > 50 ? facts.health - 30 : facts.health + 30);
        for (let tick = 0; tick < 4; tick++) { world.advance(150); assert.deepEqual(look(), before, `a deleted line never rolls the bar back (ops ${history})`); }
        applyFacts(fx, facts);
      } else if (op === 4) { // the engine replaces the status row, which a moved bar takes along
        settings = structuredClone(settings); settings.side.enemy.barOffsetX = settings.side.ally.barOffsetX = 1 + rng.int(30); publish(settings);
        fx.stage.FindChild('StatusEffects').DeleteAsync(0);
        const row = new MockPanel('Panel', fx.stage, 'StatusEffects');
        new MockPanel('Panel', row, 'StatusEffectContainer');
        fx.parts.effects = row;
      } else if (op === 5) { // a restarted or reincluded renderer gets the current settings from the menu again
        if (rng.chance(0.5)) { fx.h.$.HPColorsV3Renderer.stop(); fx.h.$.HPColorsV3Renderer.start(); } else fx.boot.includeScripts();
        publish(settings);
      }
      else if (op === 6) { ultimate = rng.int(361); timers(fx); }
      else if (op === 8) { lines.push('Late' + step); new MockPanel('Panel', fx.lines, 'Late' + step).AddClass('line_small'); } // the engine adds a line
      else if (op === 7) { toggle(); ultimate = rng.int(361); timers(fx); }
      world.advance(rng.pick([50, 200, 1200, 3200]));
    }
    publish(settings); world.advance(6000); timers(fx);
    const fresh = build();
    fresh.resize(...facts.canvas); applyFacts(fresh, facts); addClasses(fresh.higher, above);
    publish(settings); world.advance(6000); timers(fresh);
    const got = shown(fx), want = shown(fresh);
    for (const name of Object.keys(want)) assert.deepEqual(got[name], want[name], `${name} after ops ${history}`);
    world.worlds.length = 0;
  });
});

// A bar skips the repaint for a settings message that changes nothing it reads. Every row on every kind of bar: a
// forced repaint afterwards finds nothing left to change, and a row of the other side costs a hero bar no paint.
test('PROP world: changing any one setting shows at once on every kind of bar, and only the bars that read it repaint', () => {
  const kinds = { 'enemy hero': ['player', 'enemy'], 'ally hero': ['player', 'friend'], neutral: ['team_neutral', 'neutral_weak', 'creature', 'enemy'],
    'enemy guardian': ['boss_tier1', 'building', 'enemy'], 'ally guardian': ['boss_tier1', 'building', 'friend'], trooper: ['minion', 'enemy'] };
  let skipped = 0;
  for (const [kind, classes] of Object.entries(kinds)) seeded(2, rng => {
    let settings = randomSettings(rng, { config, controls, change }, OFTEN);
    settings.shared.enabled = true;
    const fx = fixture({ network: world, classes: [], prepare: engine });
    applyFacts(fx, { ...randomFacts(rng), classes }); publish(settings); world.advance(1800);
    // The world timer script owns these facts and replaces them at its next pass (which a repaint can set off): hold its
    // writes to the sample values, so the ultimate and bounty paint paths are checked against one set of facts.
    const renderer = fx.h.$.HPColorsV3Renderer, tell = renderer.setTimerFacts;
    renderer.setTimerFacts = () => tell({ pickupAllowed: true, ultimateAngle: 90, bounty: 1200 });
    renderer.setTimerFacts(); world.advance(400);
    for (const control of controls) for (const side of control.side === 'shared' ? ['shared'] : ['enemy', 'ally']) {
      let next = settings;
      for (let i = 0; i < 6 && JSON.stringify(next) === JSON.stringify(settings); i++) next = change(rng, settings, control, side);
      if (next === settings) continue;
      const note = `${kind}: ${side}.${control.key}`, paints = fx.api.status.fullPaints;
      publish(next); const after = fx.api.status.fullPaints, seen = shown(fx);
      publish(next, true); publish(next, false);
      assert.deepEqual(seen, shown(fx), note);
      const other = kind === 'enemy hero' ? 'ally' : kind === 'ally hero' ? 'enemy' : '';
      if (side === other && control.key !== 'objectiveEnabled') { assert.equal(after, paints, note + ' repainted a bar that does not read it'); skipped++; }
      if (control.key !== 'enabled') settings = next; else { publish(settings); world.advance(400); }
    }
    deleteLive(fx.root);
  });
  assert.ok(skipped > 40, 'other-side rows were tried: ' + skipped);
});

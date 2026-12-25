'use strict';
// Rule world-state-is-a-function-of-settings-and-native-facts, history half: a bar that lived through changes (settings,
// classes on itself or an ancestor, deleted and replaced engine panels, restarts, timer updates) shows what a fresh bar
// with the final settings and facts shows. It also never rolls back over a panel the engine deleted.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { fixture, deleteLive } = require('./renderer-fixture');
const { seeded, publisher, randomSettings, randomClasses, randomFacts, applyFacts, addClasses, engine } = require('./renderer-property');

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
        const look = () => [!!fx.fill.style.washColor, fx.stack.style.preTransformScale2d, fx.value.GetParent().id];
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

'use strict';
// Property test of the renderer's stock lease (claim/restore) when native setters throw. Seeded random sequences of
// configuration pushes, health and relation changes and ticks run while every panel setter may throw, before or
// after it changed the panel. After every step the lease never claims a value the panel does not have:
// owner.value is undefined (unknown, so the next paint writes) or what the panel reads back. Once the faults stop,
// turning the mod off gives every leased property its stock value again.
// A failure prints its seed. PROP_SEED=<seed> replays that one sequence.
const assert = require('node:assert/strict');
const test = require('node:test');
const { latestPublishedConfig } = require('./boot-layout');
const { setup, evidence } = require('./timers-fixture');

const FAULT_RATE = 0.03;
// A timer reading repaints outside the tick, where no rollback follows a throw; it writes little, so it fails more often.
const READING_FAULT_RATE = 0.2;
const replay = process.env.PROP_SEED ? Number(process.env.PROP_SEED) : null;
const { random, seeds } = require('./seeded');

function read(panel, key) {
  let value = panel.style[key];
  // A panel with background layer longhands reads the whole layer back; only the image part is leased.
  if (key === 'backgroundImage' && typeof value === 'string') value = value.replace(/\s+\/\s.*$/, '');
  return value === undefined || value === null ? '' : String(value);
}
// What the panel has under a lease key, and a lease's cached or stock value in the same form.
function actual(owner) {
  if (owner.key === '@parent') return owner.panel.GetParent();
  if (owner.key.startsWith('@class:')) return owner.panel.BHasClass(owner.key.slice('@class:'.length));
  return read(owner.panel, owner.key);
}
const comparable = (owner, value) => owner.key.startsWith('@') ? value : value === null ? '' : String(value);
const stockOf = owner => owner.key === '@parent' ? owner.stockParent : owner.key.startsWith('@class:') ? owner.stockClass : owner.captured ? owner.stock : '';
const describe = owner => `${owner.part} "${owner.panel.id}" ${owner.key}`;
const shown = value => value && value.id !== undefined ? `panel "${value.id}"` : JSON.stringify(value);

function leaseCase(seed) {
  const rng = random(seed), f = setup({ noTopBoot: true });
  const config = latestPublishedConfig(f.menu.harness), controls = f.menu.harness.$.HPColorsV3Settings.controls;
  const validate = f.menu.harness.$.HPColorsV3Settings.validate;
  let settings = JSON.parse(JSON.stringify(config.settings)), revision = config.revision, armed = false, rate = FAULT_RATE, injected = 0;

  function native(apply) {
    if (!armed || rng() >= rate) return apply();
    injected++;
    if (rng() < 0.5) apply(); // Half the faults change the panel first, half do not.
    throw new Error('injected native failure');
  }
  function instrument(panel) {
    const bag = panel.style;
    const style = new Proxy(bag, { set(target, key, value) { native(() => { target[key] = value; }); return true; } });
    Object.defineProperty(panel, 'style', { configurable: true, get: () => style });
    for (const method of ['SetParent', 'SetHasClass', 'MoveChildBefore', 'MoveChildAfter']) {
      const call = panel[method].bind(panel);
      panel[method] = (...args) => native(() => call(...args));
    }
  }
  (function walk(panel) { panel.children.slice().forEach(walk); instrument(panel); })(f.h.root);
  const create = f.h.$.CreatePanel;
  f.h.$.CreatePanel = (...args) => { const panel = create(...args); instrument(panel); return panel; };

  function faulty(run) {
    armed = true;
    try { run(); }
    catch (error) { if (!String(error.message).includes('injected native failure')) throw error; }
    finally { armed = false; }
  }
  // Ultimate and bounty readings come and go between two paints.
  function readings(step) {
    for (let count = 1 + rng.int(4); count > 0; count--) {
      const facts = { pickupAllowed: true, ultimateAngle: rng() < 0.5 ? null : 1 + rng.int(358), bounty: rng() < 0.5 ? null : rng.int(900) };
      rate = READING_FAULT_RATE; faulty(() => f.h.$.HPColorsV3Renderer.setTimerFacts(facts)); rate = FAULT_RATE;
      claims(step);
    }
  }
  function mutate() {
    for (let count = 1 + rng.int(6); count > 0; count--) {
      const control = controls[rng.int(controls.length)];
      const next = JSON.parse(JSON.stringify(settings));
      const values = control.side === 'shared' ? next.shared : next.side[control.side];
      if (control.type === 'boolean') values[control.key] = !values[control.key];
      else if (control.type === 'enum') values[control.key] = control.options[rng.int(control.options.length)].value;
      else if (control.type === 'color') values[control.key] = '#' + rng.int(0x1000000).toString(16).padStart(6, '0').toUpperCase();
      else if (control.type === 'number') {
        const [low, high] = control.bounds, step = control.step;
        values[control.key] = Math.round((low + rng.int(Math.round((high - low) / step) + 1) * step) * 1000) / 1000;
      }
      if (validate(next)) settings = next;
    }
  }
  const publish = () => f.broadcast(JSON.stringify({ ...config, revision: ++revision, settings }));
  const ledger = () => f.r.HPColorsV3StockLedger.filter(owner => owner.panel.IsValid());
  function claims(step) {
    for (const owner of ledger()) {
      if (owner.value === undefined) continue;
      const has = actual(owner), says = comparable(owner, owner.value);
      if (has !== says) assert.fail(`step ${step}: the lease claims ${shown(says)} for ${describe(owner)} but the panel has ${shown(has)}`);
    }
  }

  const fill = f.r.FindChildTraverse('UnitHealthbar').FindChild('UnitHealthbarInner').FindChild('unit_healthbar_lagging');
  f.advance(1000);
  for (let step = 0; step < 30; step++) {
    const op = rng();
    if (op < 0.55) { mutate(); settings.shared.enabled = rng() < 0.8; faulty(publish); }
    else if (op < 0.7) fill.style.clip = `rect(0%, ${rng.int(101)}%, 100%, 0%)`;
    else if (op < 0.8) f.h.root.classes = ['CLASS_PLAYER', rng() < 0.5 ? 'enemy' : 'friend'];
    claims(step);
    readings(step);
    faulty(() => f.advance(50 + rng.int(1000)));
    claims(step);
  }
  f.advance(20000);
  claims('settled');
  settings.shared.enabled = false; publish(); f.advance(5000);
  claims('off');
  for (const owner of ledger()) {
    const has = actual(owner), stock = comparable(owner, stockOf(owner));
    if (has !== stock) assert.fail(`mod off: ${describe(owner)} is ${shown(has)}, stock is ${shown(stock)}`);
  }
  return injected;
}

test('the stock lease never claims a value the panel does not have when native setters throw', () => {
  let thrown = 0;
  for (const seed of seeds(16)) {
    try { thrown += leaseCase(seed); }
    catch (error) {
      console.error(`renderer lease property failed: replay with PROP_SEED=${seed}`);
      error.message = `seed ${seed} (PROP_SEED=${seed}): ${error.message}`;
      throw error;
    } finally { evidence.length = 0; }
  }
  if (replay === null) assert.ok(thrown > 0, 'no setter threw');
});

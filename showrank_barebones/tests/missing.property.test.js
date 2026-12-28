'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Panel, createGame, property } = require('./harness');

const EXPIRED = 'ShowRankBarebonesMissingWindowExpired';
const STATES = ['HealthVisible', 'Dead', 'Disconnected'];
const HEROES = [1, 2, 3, 4, 6, 7, 8, 72];

function setup() {
  const game = createGame({ modules: ['core', 'missing'] });
  const hud = game.window();
  const topbar = hud.add(new Panel('CitadelHudTopBar', { id: 'TopBar' }));
  const toasts = topbar.add(new Panel('Panel', { id: 'ShowRankBarebonesNotificationRoot' }));
  const clock = topbar.add(new Panel('Label', { id: 'GameTime' }));
  const $ = game.run(topbar);
  $.CreatePanelWithProperties = (type, parent, id, properties) => Object.assign($.CreatePanel(type, parent, id), { attributes: properties });
  const missing = game.scope(topbar).installMissing(topbar);

  function card(hero, classes = []) {
    const badge = new Panel('CitadelHeroBadge', { id: 'HeroBadge' });
    badge.heroid = hero;
    const indicator = new Panel('Panel', { id: 'ShowRankBarebonesMissingIndicator' });
    const panel = topbar.add(new Panel('CitadelHudTopBarPlayer', { classes, children: [badge, indicator] }));
    indicator.styledBy = [panel, ...STATES, EXPIRED];
    missing.cardAdded(panel);
    return panel;
  }

  const toast = () => toasts.GetChild(0);
  const shown = () => (toast() && !toast().BHasClass('ShowRankBarebonesToastExpired')
    ? toast().GetChild(1).Children().map((icon) => icon.heroid)
    : []);

  return { game, $, hud, topbar, toasts, clock, missing, card, toast, shown };
}

function reference(world) {
  const model = { cards: [], now: 0, end: null, changed: 0 };

  model.look = () => {
    if (model.cards.some((card) => card.listed && !card.panel.IsValid())) model.changed = model.now;
    model.cards = model.cards.filter((card) => card.panel.IsValid());
    const clock = /^(-)?(\d+):(\d\d)$/.exec(world.clock.text);
    let time = null;
    if (clock && !world.hud.BHasClass('connectedToHideout')) time = clock[1] ? 0 : clock[2] * 60 + Number(clock[3]);
    const open = time !== null && time < 480;
    for (const card of model.cards) {
      const has = (name) => card.panel.BHasClass(name);
      const wasListed = card.listed;
      card.expired = time !== null && !open;
      const out = has('Dead') || has('Disconnected');
      if (!open || has('HealthVisible') || out) card.listed = false;
      if (world.hud.BHasClass('connectedToHideout')) {
        card.seen = false;
      } else if (has('HealthVisible')) {
        card.seen = true;
      } else if (!out && card.seen) {
        card.seen = false;
        card.listed = open;
      }
      if (card.listed !== wasListed) model.changed = model.now;
    }
    if (open && model.end === null) model.end = model.now + 480 - time;
  };

  model.advance = (dt) => {
    const target = model.now + dt;
    world.game.advance(dt);
    while (model.end !== null && model.end <= target + 1e-6) {
      model.now = model.end;
      model.end = null;
      model.look();
    }
    model.now = target;
  };

  model.heroes = () => [...new Set(model.cards.filter((card) => card.listed).map((card) => card.hero))].sort((a, b) => a - b);
  return model;
}

function clockText(random) {
  if (random.bool(0.1)) return random.pick(['', 'PAUSED', '-0:30', '8:00', '41:07']);
  const time = random.bool(0.2) ? 470 + random.int(20) : random.int(470);
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
}

property('B13 B14 B20 B21 B24: the toast lists exactly the heroes the reference model lists, after every event', 1500, (random) => {
  const world = setup();
  const model = reference(world);
  world.clock.text = random.bool(0.8) ? '1:00' : clockText(random);

  const add = (hero) => {
    const classes = STATES.filter((name) => random.bool(name === 'HealthVisible' ? 0.6 : 0.1));
    const entry = { panel: world.card(hero, classes), hero, seen: false, listed: false, expired: false };
    model.cards.push(entry);
    model.look();
  };
  for (let count = 1 + random.int(6); count > 0; count -= 1) add(random.pick(HEROES));

  const pick = () => random.pick(model.cards.filter((card) => card.panel.IsValid()));
  const events = {
    state: () => {
      const card = pick();
      if (!card) return;
      const name = random.pick(['HealthVisible', 'HealthVisible', 'HealthVisible', 'Dead', 'Disconnected']);
      card.panel.SetHasClass(name, !card.panel.BHasClass(name));
      model.look();
    },
    delete: () => {
      const card = pick();
      if (card) card.panel.remove();
    },
    rebuild: () => {
      const card = pick();
      if (!card) return;
      card.panel.remove();
      add(card.hero);
    },
    join: () => add(random.pick(HEROES)),
    reannounce: () => {
      const card = pick();
      if (!card) return;
      world.missing.cardAdded(card.panel);
      model.look();
    },
    clock: () => { world.clock.text = clockText(random); },
    wait: () => model.advance(random.pick([0.01, 0.03, 0.4, 1, 3, 30, 200, 500])),
    newMatch: () => {
      if (random.bool()) world.hud.SetHasClass('connectedToHideout', random.bool(0.3));
      world.clock.text = clockText(random);
      if (random.bool()) model.cards.forEach((card) => card.panel.remove());
      for (const card of model.cards) {
        card.seen = false;
        card.listed = false;
      }
      world.missing.reset();
      model.look();
      while (model.cards.length < 3) add(random.pick(HEROES));
    },
    hideout: () => world.hud.SetHasClass('connectedToHideout', !world.hud.BHasClass('connectedToHideout')),
  };
  const names = ['state', 'state', 'state', 'state', 'state', 'state', ...Object.keys(events)];
  const history = [];

  for (let step = 0; step < 60; step += 1) {
    const name = random.pick(names);
    history.push(name);
    events[name]();
    const trace = () => history.join(' ');
    const listed = world.shown().slice().sort((a, b) => a - b);
    assert.deepStrictEqual(listed, model.heroes(), trace());
    for (const card of model.cards.filter((entry) => entry.panel.IsValid())) {
      assert.strictEqual(card.panel.BHasClass(EXPIRED), card.expired, trace());
    }
    if (random.bool(0.15)) {
      do model.advance(5); while (model.now - model.changed < 4);
      assert.strictEqual(world.game.pending(), model.end === null ? 0 : 1, `pending after quiet: ${trace()}`);
      assert.strictEqual(world.toasts.GetChildCount(), model.heroes().length ? 1 : 0, trace());
      if (world.toast()) {
        assert(world.toast().BHasClass('ShowRankBarebonesToastVisible'), trace());
        assert(world.toast().BHasClass('ShowRankBarebonesToastAged'), trace());
      }
    }
  }

  world.clock.text = '8:00';
  model.advance(1000);
  assert.strictEqual(world.game.pending(), 0);
});

function match(...heroes) {
  const world = setup();
  world.clock.text = '1:00';
  world.cards = heroes.map((hero) => world.card(hero, ['HealthVisible']));
  world.hide = (index) => world.cards[index].RemoveClass('HealthVisible');
  world.see = (index) => world.cards[index].AddClass('HealthVisible');
  return world;
}

const toastClasses = (world) => ['Visible', 'Aged', 'Expired'].filter((name) => world.toast().BHasClass(`ShowRankBarebonesToast${name}`));

property('toast: same panel, classes and texts, revealed after 0.03 s, aged after 3 s, removed 0.4 s after the last hero', 1, () => {
  const world = match(7, 13);
  world.hide(0);
  const toast = world.toast();
  assert.strictEqual(toast.id, 'ShowRankBarebonesMissingToast');
  assert(toast.BHasClass('GenericAnnouncement'));
  assert.strictEqual(toast.hittest, false);
  assert.strictEqual(toast.GetChild(0).text, 'ENEMY MISSING');
  assert(toast.GetChild(0).BHasClass('AnnouncementTitle'));
  assert(toast.GetChild(1).BHasClass('ShowRankBarebonesMissingToastIcons'));
  const [icon] = toast.GetChild(1).Children();
  assert.strictEqual(icon.paneltype, 'CitadelHeroImage');
  assert.strictEqual(icon.attributes.heroimagestyle, 'small');
  assert.strictEqual(icon.heroid, 7);
  assert(icon.BHasClass('ShowRankBarebonesMissingToastIcon'));
  world.game.advance(0.02);
  assert.deepStrictEqual(toastClasses(world), []);
  world.game.advance(0.01);
  assert.deepStrictEqual(toastClasses(world), ['Visible']);
  world.game.advance(2.96);
  assert.deepStrictEqual(toastClasses(world), ['Visible']);
  world.game.advance(0.01);
  assert.deepStrictEqual(toastClasses(world), ['Visible', 'Aged']);
  world.see(0);
  assert.deepStrictEqual(toastClasses(world), ['Visible', 'Expired']);
  world.game.advance(0.39);
  assert.strictEqual(world.toast(), toast);
  world.game.advance(0.01);
  assert.strictEqual(world.toast(), null);
});

property('toast: one for all heroes in the order they vanished, and every new sighting makes it prominent again', 1, () => {
  const world = match(7, 13);
  world.hide(1);
  world.game.advance(2);
  world.hide(0);
  assert.strictEqual(world.toasts.GetChildCount(), 1);
  assert.deepStrictEqual(world.shown(), [13, 7]);
  world.game.advance(2);
  assert.deepStrictEqual(toastClasses(world), ['Visible'], 'the second hero restarts the 3 s');
  world.game.advance(1);
  world.see(1);
  assert.deepStrictEqual(world.shown(), [7]);
  assert.deepStrictEqual(toastClasses(world), ['Visible', 'Aged'], 'a hero leaving does not raise it');
  world.hide(1);
  assert.deepStrictEqual(toastClasses(world), ['Visible']);
  world.game.advance(3);
  const twin = world.card(7, ['HealthVisible']);
  twin.RemoveClass('HealthVisible');
  assert.deepStrictEqual(world.shown(), [7, 13]);
  assert.deepStrictEqual(toastClasses(world), ['Visible'], 'a listed hero sighted again raises it');
  twin.DeleteAsync(0);
  world.see(0);
  world.see(1);
  world.game.advance(0.2);
  world.hide(0);
  world.game.advance(1);
  assert.deepStrictEqual(world.shown(), [7], 'a sighting during the removal keeps the toast');
  assert.deepStrictEqual(toastClasses(world), ['Visible']);
});

property('a hero who vanished by dying is listed once he is alive and still unseen', 1, () => {
  const world = match(7);
  world.cards[0].AddClass('Dead');
  world.hide(0);
  assert.deepStrictEqual(world.shown(), []);
  world.cards[0].RemoveClass('Dead');
  assert.deepStrictEqual(world.shown(), [7]);
});

property('before the first clock text the tag stays and nothing is listed or pending', 1, () => {
  const world = setup();
  const card = world.card(7, ['HealthVisible']);
  card.RemoveClass('HealthVisible');
  assert.deepStrictEqual(world.shown(), []);
  assert(!card.BHasClass(EXPIRED));
  assert.strictEqual(world.game.pending(), 0);
});

property('an enemy seen before the clock is readable is listed when he vanishes under a readable clock', 1, () => {
  const world = setup();
  const [stays, early] = [7, 13].map((hero) => world.card(hero, ['HealthVisible']));
  early.RemoveClass('HealthVisible');
  world.clock.text = '1:00';
  stays.RemoveClass('HealthVisible');
  assert.deepStrictEqual(world.shown(), [7]);
});

property('B24: at 8:00 the one timer ends the window on every card, after pauses and the pre-game countdown too', 200, (random) => {
  const world = setup();
  world.clock.text = '-0:30';
  const cards = HEROES.map((hero) => world.card(hero, ['HealthVisible']));
  cards[0].RemoveClass('HealthVisible');
  let time = -30;
  while (time < 480) {
    assert(cards.every((card) => !card.BHasClass(EXPIRED)));
    world.game.advance(3.5);
    assert.strictEqual(world.game.pending(), 1);
    const wait = 1 + random.int(100);
    if (!random.bool(0.3)) {
      time = Math.min(480, time + wait);
      world.clock.text = time < 0 ? `-0:${String(-time).padStart(2, '0')}` : `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`;
    }
    world.game.advance(wait);
  }
  world.game.advance(600);
  assert(cards.every((card) => card.BHasClass(EXPIRED)));
  assert.deepStrictEqual(world.shown(), []);
  assert.strictEqual(world.game.pending(), 0);
});

property('each sensed state changes the style of the missing tag whatever the other states are', 1, () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'panorama', 'styles', 'showrank_barebones_topbar.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const selector of selectors.split(',').map((text) => text.trim())) {
      const match = /^(?:CitadelHudTopBarPlayer(\S*) )?#ShowRankBarebonesMissingIndicator$/.exec(selector);
      if (!match) continue;
      const conditions = [...(match[1] || '').matchAll(/(:not\()?\.(\w+)\)?/g)].map(([, not, name]) => ({ name, on: !not }));
      const values = body.split(';').map((line) => line.split(':').map((part) => part.trim()))
        .filter((pair) => pair.length === 2 && pair.join(':') !== 'wash-color:none');
      rules.push({ conditions, values });
    }
  }
  rules.sort((a, b) => a.conditions.length - b.conditions.length);
  const style = (classes) => Object.fromEntries(rules
    .filter((rule) => rule.conditions.every(({ name, on }) => classes.has(name) === on))
    .flatMap((rule) => rule.values));
  for (let bits = 0; bits < 16; bits += 1) {
    const classes = new Set([...STATES, EXPIRED].filter((name, index) => bits & (1 << index)));
    for (const name of STATES) {
      const flipped = new Set(classes);
      if (!flipped.delete(name)) flipped.add(name);
      assert.notDeepStrictEqual(style(flipped), style(classes), `${name} with ${[...classes]}`);
    }
  }
});

// One engine call of the toast fails. The game deletes a panel only at the next frame, so deletion is delayed here too.
function failToast(world, type, member) {
  const create = world.$.CreatePanel;
  const state = { armed: true, fired: false };
  const fail = () => {
    state.armed = false;
    state.fired = true;
    throw new Error(`${type} ${member} failed`);
  };
  world.$.CreatePanel = (...args) => {
    const hit = state.armed && args[0] === type && (type !== 'Panel' || args[2] === state.id);
    if (hit && member === 'create') fail();
    const panel = create(...args);
    panel.DeleteAsync = () => world.game.engineTimer(0.001, () => panel.remove());
    if (!hit) return panel;
    if (member === 'text' || member === 'hittest') Object.defineProperty(panel, member, { set: fail, get: () => '' });
    else panel[member] = fail;
    return panel;
  };
  return state;
}

const TOAST_STEPS = [
  ...['create', 'AddClass', 'hittest'].map((member) => ['Panel', member, 'ShowRankBarebonesMissingToast']),
  ...['create', 'AddClass', 'text'].map((member) => ['Label', member]),
  ...['create', 'AddClass'].map((member) => ['Panel', member, '']),
];

property('B07: a toast that fails while it is built leaves nothing that a later alert reuses', 300, (random) => {
  const world = setup();
  world.clock.text = '1:00';
  const cards = [1, 2, 3].map((hero) => world.card(hero, ['HealthVisible']));
  const [type, member, id] = random.pick(TOAST_STEPS);
  failToast(world, type, member).id = id;
  cards[0].RemoveClass('HealthVisible');
  const next = random.pick(['same frame', 'later', 'all back']);
  if (next !== 'same frame') {
    world.game.advance(1);
    assert.equal(world.toasts.GetChildCount(), 0, `${type} ${member}: a half built toast stayed`);
  }
  if (next === 'all back') {
    cards[0].AddClass('HealthVisible');
    world.game.advance(1);
  }
  cards[1].RemoveClass('HealthVisible');
  world.game.advance(1);
  const toasts = world.toasts.Children();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].GetChild(0).text, 'ENEMY MISSING');
  assert.deepEqual(toasts[0].GetChild(1).Children().map((icon) => icon.heroid), next === 'all back' ? [2] : [1, 2]);
  assert.ok(toasts[0].BHasClass('ShowRankBarebonesToastVisible'));
});

property('B07: a toast built without a new hero is revealed too', 50, (random) => {
  const world = setup();
  world.clock.text = '1:00';
  const cards = [1, 2].map((hero) => world.card(hero, ['HealthVisible']));
  const failure = failToast(world, 'Label', random.pick(['create', 'text']));
  cards.forEach((card) => {
    failure.armed = true;
    card.RemoveClass('HealthVisible');
  });
  world.game.advance(1);
  assert.equal(world.toasts.GetChildCount(), 0);
  failure.armed = false;
  cards[random.int(2)].AddClass('HealthVisible');
  world.game.advance(1);
  assert.ok(world.toast().BHasClass('ShowRankBarebonesToastVisible'));
});

property('B08: a hero icon that fails costs neither the other icons nor the alert', 300, (random) => {
  const world = setup();
  world.clock.text = '1:00';
  const heroes = random.shuffle(HEROES).slice(0, 2 + random.int(5));
  const cards = heroes.map((hero) => world.card(hero, ['HealthVisible']));
  const bad = random.pick(heroes);
  const member = random.pick(['create', 'AddClass', 'SetHeroID']);
  const create = world.$.CreatePanelWithProperties;
  let icons = 0;
  world.$.CreatePanelWithProperties = (...args) => {
    const failing = heroes[icons] === bad;
    icons += 1;
    if (failing && member === 'create') throw new Error('icon create failed');
    const icon = create(...args);
    if (failing) icon[member] = () => { throw new Error(`icon ${member} failed`); };
    return icon;
  };
  // The last card to go missing rebuilds the icons of all of them.
  cards.forEach((card) => {
    icons = 0;
    card.RemoveClass('HealthVisible');
  });
  world.game.advance(1);
  assert.deepEqual(world.shown().filter(Boolean), heroes.filter((hero) => hero !== bad));
  assert.ok(world.toast().BHasClass('ShowRankBarebonesToastVisible'));
});

property('a card without its hero badge is announced for nobody and breaks no other card', 1, () => {
  const world = setup();
  world.clock.text = '5:00';
  const cards = [world.card(1, ['HealthVisible']), world.card(2, ['HealthVisible'])];
  cards[0].FindChildTraverse('HeroBadge').remove();
  cards.forEach((card) => card.RemoveClass('HealthVisible'));
  world.game.advance(1);
  assert.deepEqual(world.shown(), [2]);
});

property('a card announced again is watched once, and a rebuilt sensor is watched anew', 1, () => {
  const world = setup();
  world.clock.text = '5:00';
  const card = world.card(1, ['HealthVisible']);
  const before = world.game.stats().handlers;
  for (let again = 0; again < 5; again += 1) world.missing.cardAdded(card);
  assert.equal(world.game.stats().handlers, before, 'no second handler on the same sensor');

  card.FindChildTraverse('ShowRankBarebonesMissingIndicator').remove();
  const sensor = card.add(new Panel('Panel', { id: 'ShowRankBarebonesMissingIndicator' }));
  sensor.styledBy = [card, ...STATES, EXPIRED];
  world.missing.cardAdded(card);
  assert.equal(world.game.stats().handlers, before + 1);
  card.RemoveClass('HealthVisible');
  world.game.advance(1);
  assert.deepEqual(world.shown(), [1]);
});

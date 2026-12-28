'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const CARD = 'ShowRankBarebonesProfileCard';

function buildRow(bar) {
  const badge = new Panel('CitadelHeroBadge', { id: 'HeroBadge' });
  const label = new Panel('Label', { classes: ['PlayerName'], text: bar.name });
  const image = new Panel('Image', { id: 'ShowRankBarebonesPlayerListRankImage' });
  const main = new Panel('Panel', { id: 'MainContents', children: [badge, label, image] });
  const row = new Panel('CitadelPlayersListEntry', { classes: ['ShowRankBarebonesPlayerRow'], children: [main] });
  badge.heroid = bar.heroId;
  Object.assign(row, { badge, label, image, main });
  return row;
}

function buildCard() {
  const account = new Panel('Label', { id: 'ShowRankBarebonesAccount' });
  const card = new Panel('CitadelProfileCard', { classes: [CARD], children: [account] });
  card.label = account;
  return card;
}

function openPlayerMenu(hud) {
  const card = buildCard();
  hud.add(new Panel('CitadelContextMenuPlayer', { children: [card] }));
  return card;
}

function shown(image) {
  const match = image.visible && /players\/(\d+)\/rank/.exec(image.images[image.images.length - 1] || '');
  return match ? match[1] : '';
}

function world(random, { delay, sharedCard = random.bool(), bots = true, size } = {}) {
  const game = createGame({ modules: ['core', 'rank', 'bridge', 'escape', 'party'] });
  const hud = game.window();
  const menu = hud.add(new Panel('CitadelHudEscapeMenu'));
  const tab = menu.add(new Panel('TabButton', { id: 'PlayersTab' }));
  const list = menu.add(new Panel('CitadelPlayersList', { id: 'PlayersList' }));
  const stockCard = openPlayerMenu(hud);
  menu.add(new Panel('Panel', { id: 'ShowRankBarebonesEscapeSensor' })).styledBy = [hud, 'ShowEscapeMenu'];
  const state = { bars: [], summary: {}, rows: [], listener: null, heroes: 0, serial: 1000, activations: 0, wrong: [] };
  const answer = delay || (() => (random.bool(0.6) ? random.int(40) / 100 : random.int(500) / 100));

  function loadMatch() {
    const names = ['anna', 'bert', 'cleo', 'dora'];
    state.summary = {};
    state.bars = [];
    const count = size || 2 + random.int(6);
    for (let index = 0; index < count; index += 1) {
      state.heroes += 1;
      state.serial += 1;
      const bot = bots && random.bool(0.08);
      const bar = {
        heroId: state.heroes, name: random.pick(names), side: index % 2 ? 'enemy' : 'friendly',
        truth: bot ? '' : String(state.serial), account: '', rank: null,
      };
      if (!bot) state.summary[bar.truth] = bar.name;
      if (!bot && random.bool(0.3)) bar.account = bar.truth;
      state.bars.push(bar);
    }
    state.rows.forEach((row) => row.DeleteAsync());
    state.rows = random.shuffle(state.bars).map((bar) => list.add(buildRow(bar)));
    state.rows.forEach(wire);
  }

  function wire(row) {
    row.main.panelEvents.onactivate = () => {
      const bar = state.bars.find((candidate) => candidate.heroId === row.badge.heroid);
      state.activations += 1;
      assert.ok(!bar.account, 'a row whose account is known was activated');
      let card = stockCard;
      if (!sharedCard) {
        card = openPlayerMenu(hud);
        card.GetParent().contextMenu = true;
      }
      const seconds = answer(bar);
      if (bar.truth) game.engineTimer(seconds, () => { card.label.text = bar.truth; });
    };
  }

  const dispatched = game.dispatched;
  dispatched.push = (event) => {
    if (event.name === 'DismissAllContextMenus') hud.Children().filter((child) => child.contextMenu).forEach((child) => child.remove());
    return Array.prototype.push.call(dispatched, event);
  };

  hud.ShowRankBarebonesMatch = {
    rankOf: () => null,
    players: () => state.bars.map(({ heroId, name, side, account, rank }) => ({ heroId, name, side, account, rank })),
    prove(heroId, account) {
      const bars = state.bars.filter((bar) => bar.heroId === heroId);
      if (bars.length !== 1 || state.summary[account] !== bars[0].name || state.bars.some((bar) => bar.account === account)) return false;
      if (bars[0].truth !== account) state.wrong.push(`hero ${heroId} took ${account}`);
      bars[0].account = account;
      if (state.listener) state.listener();
      return true;
    },
    retryRanks() { state.rankRetries = (state.rankRetries || 0) + 1; },
    changed(listener) { state.listener = listener; },
  };

  loadMatch();
  const $ = game.run(menu);
  const touch = (panel) => panel.SetHasClass('Touched', !panel.BHasClass('Touched'));
  return {
    game, $, menu, hud, state, tab, list, stockCard,
    open() {
      hud.AddClass('ShowEscapeMenu');
      $.ShowRankBarebonesEscapeOpen();
    },
    hover() { $.ShowRankBarebonesEscapeOpen(); },
    close() { hud.RemoveClass('ShowEscapeMenu'); },
    stranger() {
      const card = hud.add(buildCard());
      const others = state.bars.filter((bar) => bar.account).map((bar) => bar.account);
      card.label.text = others.length && random.bool() ? random.pick(others) : String(9e8 + random.int(1000));
    },
    rebind() {
      const first = random.pick(state.rows);
      const second = random.pick(state.rows);
      const hero = first.badge.heroid;
      const name = first.label.text;
      first.badge.heroid = second.badge.heroid;
      first.label.text = second.label.text;
      second.badge.heroid = hero;
      second.label.text = name;
      touch(first);
    },
    newMatch() {
      loadMatch();
      if (state.listener) state.listener();
      touch(list);
    },
    contextMenus: () => hud.Children().filter((child) => child.contextMenu).length,
    check() {
      assert.deepEqual(state.wrong, []);
      for (const row of state.rows) {
        const bar = state.bars.find((candidate) => candidate.heroId === row.badge.heroid);
        assert.ok(shown(row.image) === '' || shown(row.image) === bar.account, `row of hero ${bar.heroId} shows ${shown(row.image)}`);
      }
    },
  };
}

function play(random, test, steps) {
  for (let step = 0; step < steps; step += 1) {
    const action = random.int(12);
    if (action === 0) test.close();
    else if (action === 1) test.open();
    else if (action === 2) test.stranger();
    else if (action === 3) test.rebind();
    else if (action === 4 && random.bool(0.3)) test.newMatch();
    else if (action === 5) test.hover();
    test.game.advance(random.pick([0, 0.02, 0.06, 0.2, 0.7, 1.2, 3]));
    assert.deepEqual(test.state.wrong, []);
    if (test.hud.BHasClass('ShowEscapeMenu')) {
      test.hover();
      test.game.advance(0.06);
      test.check();
    }
  }
}

property('I20 I21 I22 I25 I26 E1-E9: no row and no proof ever carries a wrong account', 1500, (random) => {
  const test = world(random);
  test.open();
  play(random, test, 30);
});

property('the menu opening and closing alone starts and ends a pass, and every opening in a match shows the Players tab', 300, (random) => {
  const test = world(random, { delay: () => 0, bots: false });
  if (random.bool()) test.state.bars.forEach((bar) => { bar.account = bar.truth; });
  const openings = 1 + random.int(4);
  for (let opening = 1; opening <= openings; opening += 1) {
    test.hud.AddClass('ShowEscapeMenu');
    test.game.advance(30);
    test.hover();
    test.game.advance(1);
    assert.equal(test.game.dispatched.filter((event) => event.args[0] === test.tab).length, opening);
    assert.ok(test.state.bars.every((bar) => bar.account === bar.truth));
    test.close();
    test.game.advance(1);
    assert.equal(test.game.pending(), 0);
  }
});

property('I22: with prompt answers every human row is ranked in one opening, and only unknown rows are activated', 200, (random) => {
  const test = world(random, { delay: () => random.int(100) / 100, sharedCard: false, bots: false });
  const unknown = test.state.bars.filter((bar) => !bar.account).length;
  test.open();
  test.game.advance(30);
  assert.equal(test.state.activations, unknown);
  for (const row of test.state.rows) {
    const bar = test.state.bars.find((candidate) => candidate.heroId === row.badge.heroid);
    assert.equal(shown(row.image), bar.truth);
  }
  assert.equal(test.contextMenus(), 0);
});

property('E1: a row that does not answer in time ends the pass of this opening', 300, (random) => {
  const test = world(random, { delay: () => 1.2 + random.int(380) / 100 });
  test.open();
  for (let step = 0; step < 20; step += 1) {
    test.hover();
    test.game.advance(random.int(100) / 100);
  }
  test.game.advance(30);
  assert.ok(test.state.activations <= 1);
  assert.equal(test.game.pending(), 0);
  assert.equal(test.contextMenus(), 0);
  test.check();
});

property('I20: after the menu closes a pass is over: nothing pending, no context menu, no further activation', 500, (random) => {
  const test = world(random);
  test.open();
  play(random, test, 8);
  test.close();
  const activations = test.state.activations;
  test.game.advance(30);
  assert.equal(test.game.pending(), 0);
  assert.equal(test.contextMenus(), 0);
  assert.equal(test.state.activations, activations);
});

property('I21: a card that already showed an account before the row was activated proves nothing', 300, (random) => {
  const test = world(random, { delay: () => 3, sharedCard: false, bots: false });
  const unknown = test.state.bars.filter((bar) => !bar.account);
  unknown.forEach((bar) => {
    openPlayerMenu(test.hud).label.text = bar.truth;
  });
  test.open();
  test.game.advance(2);
  assert.ok(unknown.every((bar) => !bar.account));
});

property('I26: a row whose hero two cards or no card shows carries no rank', 300, (random) => {
  const test = world(random, { delay: () => 0 });
  test.open();
  test.game.advance(30);
  const [first, second] = test.state.bars;
  second.heroId = first.heroId;
  test.state.rows[random.int(test.state.rows.length)].badge.heroid = 999;
  test.hover();
  for (const row of test.state.rows) {
    if (row.badge.heroid === first.heroId || row.badge.heroid === 999) assert.equal(shown(row.image), '');
  }
});

property('I20: a menu closed during a pass starts a new pass when it opens again', 300, (random) => {
  const test = world(random, { delay: () => 5, bots: false });
  if (test.state.bars.every((bar) => bar.account)) return;
  test.open();
  test.game.advance(0.06 + random.int(50) / 100);
  test.close();
  test.game.advance(30);
  const activations = test.state.activations;
  test.open();
  test.game.advance(30);
  assert.equal(test.state.activations, activations + 1);
});

property('in the hideout known rows are ranked, the Players tab stays shut and no row is activated; a running probe ends', 300, (random) => {
  const test = world(random, { delay: () => 3, bots: false });
  const late = random.bool();
  if (!late) test.hud.AddClass('connectedToHideout');
  test.open();
  if (late) {
    test.game.advance(0.06 + random.int(90) / 100);
    test.hud.AddClass('connectedToHideout');
  }
  const activations = test.state.activations;
  const events = test.game.dispatched.length;
  test.game.advance(1);
  test.hover();
  test.game.advance(30);
  assert.equal(test.state.activations, activations);
  assert.ok(test.game.dispatched.slice(events).every((event) => event.name !== 'Activated'));
  assert.equal(test.game.pending(), 0);
  assert.equal(test.contextMenus(), 0);
  if (!late) {
    assert.equal(test.game.dispatched.filter((event) => event.name === 'Activated').length, 0);
    for (const row of test.state.rows) {
      assert.equal(shown(row.image), test.state.bars.find((bar) => bar.heroId === row.badge.heroid).account);
    }
  }
});

property('I21: a hover card shown while a row is probed proves nothing, even with the account of a namesake', 300, (random) => {
  const test = world(random, { delay: () => 3, bots: false });
  const unknown = test.state.bars.filter((bar) => !bar.account);
  test.open();
  test.game.advance(0.06 + random.int(40) / 100);
  unknown.forEach((bar) => {
    test.hud.add(buildCard()).label.text = bar.truth;
  });
  test.game.advance(1.5);
  assert.ok(unknown.every((bar) => !bar.account));
});

property('I26: an open menu goes quiet once every pass has ended', 300, (random) => {
  const test = world(random);
  test.open();
  test.game.advance(60);
  assert.equal(test.game.pending(), 0);
  assert.equal(test.contextMenus(), 0);
  test.check();
});

// DispatchEvent and SetURL are the calls of this path that can throw. An escaping error fails these tests.
property('B04: a DispatchEvent that throws costs one pass, and the next opening ranks every row', 500, (random) => {
  const test = world(random, { delay: () => 0, bots: false });
  const dispatch = test.$.DispatchEvent;
  // A full pass makes the Players tab call and three or four calls per row.
  let left = random.int(4 * test.state.bars.length);
  test.$.DispatchEvent = (...args) => {
    if (left === 0) {
      left = -1;
      throw new Error(`DispatchEvent ${args[0]} failed`);
    }
    left -= 1;
    dispatch(...args);
  };
  test.open();
  test.game.advance(30);
  test.check();
  test.close();
  test.game.advance(30);
  test.open();
  test.game.advance(30);
  test.check();
  assert.ok(test.state.bars.every((bar) => bar.account === bar.truth), 'a row stayed without its rank');
  assert.equal(test.game.pending(), 0);
});

property('B04: a party page that cannot load costs no rank', 100, (random) => {
  const test = world(random, { delay: () => 0, bots: false, size: 12 });
  const panel = test.menu.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesPartyBridge' }));
  let loads = 0;
  panel.SetURL = () => {
    loads += 1;
    throw new Error('SetURL failed');
  };
  test.state.bars.forEach((bar) => { bar.account = bar.truth; });
  test.open();
  test.game.advance(30);
  assert.ok(loads > 0);
  for (const row of test.state.rows) assert.equal(shown(row.image), test.state.bars.find((bar) => bar.heroId === row.badge.heroid).truth);
  assert.equal(test.game.dispatched.filter((event) => event.name === 'Activated').length, 1, 'the Players tab was not shown');
});

property('a silent row named like an object key waits its turn like any other at the next opening', 100, (random) => {
  const test = world(random, { delay: () => 0.05, bots: false, size: 2, sharedCard: true });
  const [silent, other] = test.state.rows.map((row) => test.state.bars.find((bar) => bar.heroId === row.badge.heroid));
  Object.assign(silent, { name: random.pick(['__proto__', 'constructor', 'toString']), truth: '', account: '' });
  Object.assign(other, { name: 'anna', account: '' });
  test.state.rows[0].label.text = silent.name;
  test.state.summary = { [other.truth]: 'anna' };
  for (let opening = 0; opening < 2; opening += 1) {
    test.open();
    test.game.advance(5);
    test.close();
    test.game.advance(1);
  }
  assert.equal(other.account, other.truth);
  test.check();
});

property('every opening lets the top bar retry failed ranks once', 50, (random) => {
  const test = world(random);
  const openings = 1 + random.int(4);
  for (let opening = 0; opening < openings; opening += 1) {
    test.open();
    test.hover();
    test.game.advance(3);
    test.close();
    test.game.advance(1);
  }
  assert.equal(test.state.rankRetries, openings);
});

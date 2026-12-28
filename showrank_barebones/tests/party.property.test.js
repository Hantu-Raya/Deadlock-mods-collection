'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

function world(random) {
  const game = createGame({ modules: ['core', 'rank', 'bridge', 'escape', 'party'] });
  const hud = game.window();
  const menu = hud.add(new Panel('CitadelHudEscapeMenu'));
  menu.add(new Panel('TabButton', { id: 'PlayersTab' }));
  const list = menu.add(new Panel('CitadelPlayersList', { id: 'PlayersList' }));
  const bridge = menu.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesPartyBridge' }));
  menu.add(new Panel('Panel', { id: 'ShowRankBarebonesEscapeSensor' })).styledBy = [hud, 'ShowEscapeMenu'];
  const state = { bars: [], rows: [], serial: 1000, listener: null };

  function newMatch() {
    state.bars = Array.from({ length: 12 }, (_, index) => {
      state.serial += 1;
      return { heroId: index + 1, name: `p${index}`, side: index < 6 ? 'friendly' : 'enemy', account: String(state.serial), rank: null };
    });
    state.rows.forEach((row) => row.DeleteAsync());
    state.rows = random.shuffle(state.bars).map((bar) => {
      const badge = new Panel('CitadelHeroBadge', { id: 'HeroBadge' });
      badge.heroid = bar.heroId;
      const stack = new Panel('Panel', { id: 'ShowRankBarebonesPartyStack' });
      const row = new Panel('CitadelPlayersListEntry', { classes: ['ShowRankBarebonesPlayerRow'], children: [badge, stack] });
      Object.assign(row, { badge, stack });
      return list.add(row);
    });
  }

  hud.ShowRankBarebonesMatch = {
    rankOf: () => null,
    seats: () => state.bars.map((bar) => ({ ...bar })),
    prove: () => false,
    retryRanks() {},
    changed(listener) { state.listener = listener; },
  };
  newMatch();
  const $ = game.run(menu);
  return {
    game, hud, list, state, bridge,
    open() {
      hud.AddClass('ShowEscapeMenu');
      $.ShowRankBarebonesEscapeOpen();
    },
    close() { hud.RemoveClass('ShowEscapeMenu'); },
    change(edit) {
      edit();
      if (state.listener) state.listener();
      game.advance(0.1);
    },
    newMatch,
    requests: () => bridge.urls.filter((url) => url.includes('party.html')),
    answer(groups, request = /request=([^&]+)/.exec(this.requests().pop())[1]) {
      bridge.title(`DLPARTY1:${JSON.stringify({ v: 1, request, kind: 'ok', groups })}`);
    },
    markers() {
      return new Map(state.rows.map((row) => {
        const bar = state.bars.find((candidate) => candidate.heroId === row.badge.heroid);
        const classes = [...row.stack.classes];
        const color = classes.find((name) => name.startsWith('ShowRankBarebonesPartyColor'));
        const size = 2 + classes.filter((name) => name.startsWith('ShowRankBarebonesPartyAtLeast')).length;
        return [bar.account, row.stack.BHasClass('ShowRankBarebonesPartyActive') ? `${size}:${color.slice(-1)}` : ''];
      }));
    },
  };
}

// The retry limit reads Date.now, which the game clock does not move.
const withClock = (body) => (random) => {
  const real = Date.now;
  const clock = { now: 1e12 };
  Date.now = () => clock.now;
  try {
    body(random, clock);
  } finally {
    Date.now = real;
  }
};

function randomGroups(random, bars) {
  return ['friendly', 'enemy'].flatMap((side) => {
    const accounts = random.shuffle(bars.filter((bar) => bar.side === side).map((bar) => Number(bar.account)));
    const groups = [];
    while (accounts.length >= 2 && random.bool(0.7)) groups.push(accounts.splice(0, 2 + random.int(accounts.length - 1)));
    return groups;
  });
}

function expected(groups, bars) {
  const sorted = groups.map((group) => group.slice().sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  return new Map(bars.map((bar) => {
    const index = sorted.findIndex((group) => group.includes(Number(bar.account)));
    return [bar.account, index < 0 ? '' : `${sorted[index].length}:${index % 6}`];
  }));
}

const unmarked = (markers) => [...markers.values()].every((marker) => marker === '');

property('party: every row shows the group of its own account, after any reopen and rebinding, with one request', 300, (random) => {
  const test = world(random);
  test.open();
  const groups = randomGroups(random, test.state.bars);
  test.answer(random.shuffle(groups));
  for (let step = 0; step < 15; step += 1) {
    if (random.bool(0.2)) {
      test.close();
      test.game.advance(random.int(300) / 100);
      test.open();
    } else {
      test.change(() => {
        const first = random.pick(test.state.rows);
        const second = random.pick(test.state.rows);
        [first.badge.heroid, second.badge.heroid] = [second.badge.heroid, first.badge.heroid];
      });
    }
    assert.deepEqual(test.markers(), expected(groups, test.state.bars));
  }
  assert.equal(test.requests().length, 1);
});

property('party: a new match drops the old markers and asks once; a late answer of the old match marks nothing', 300, (random) => {
  const test = world(random);
  test.open();
  const oldGroups = [test.state.bars.slice(0, 2).map((bar) => Number(bar.account))];
  const oldRequest = /request=([^&]+)/.exec(test.requests()[0])[1];
  const answered = random.bool();
  if (answered) test.answer(oldGroups);
  test.change(test.newMatch);
  assert.ok(unmarked(test.markers()));
  test.answer(oldGroups, oldRequest);
  assert.ok(unmarked(test.markers()));
  const groups = randomGroups(random, test.state.bars);
  test.answer(groups);
  assert.deepEqual(test.markers(), expected(groups, test.state.bars));
  assert.equal(test.requests().length, 2);
});

property('party: markers leave while an account is unknown or the teams differ, and no old group survives', 300, (random) => {
  const test = world(random);
  test.open();
  const bars = test.state.bars;
  const groups = [[Number(bars[0].account), Number(bars[1].account)]];
  test.answer(groups);
  const hidden = random.pick(bars);
  const account = hidden.account;
  test.change(() => { hidden.account = ''; });
  assert.ok(unmarked(test.markers()));
  test.change(() => { hidden.account = account; });
  assert.deepEqual(test.markers(), expected(groups, bars));
  assert.equal(test.requests().length, 1);
  test.change(() => { [bars[0].side, bars[11].side] = [bars[11].side, bars[0].side]; });
  assert.ok(unmarked(test.markers()));
  assert.equal(test.requests().length, 2);
});

property('party: no request and no marker until all twelve accounts are known', 300, (random) => {
  const test = world(random);
  const hidden = random.pick(test.state.bars);
  const account = hidden.account;
  hidden.account = '';
  test.open();
  test.game.advance(5);
  assert.equal(test.requests().length, 0);
  assert.ok(unmarked(test.markers()));
  test.change(() => { hidden.account = account; });
  assert.equal(test.requests().length, 1);
});

property('party: a failed or unanswered lookup is asked again at the first opening after a minute, until one succeeds', 300, withClock((random, clock) => {
  const test = world(random);
  const groups = randomGroups(random, test.state.bars);
  const failures = 1 + random.int(3);
  for (let opening = 1; opening <= failures; opening += 1) {
    test.open();
    test.game.advance(1);
    assert.equal(test.requests().length, opening);
    if (random.bool()) test.answer('none');
    else test.game.advance(30);
    test.change(() => {});
    test.open();
    assert.equal(test.requests().length, opening);
    assert.ok(unmarked(test.markers()));
    test.close();
    clock.now += 59000;
    test.open();
    assert.equal(test.requests().length, opening, 'not within a minute');
    test.close();
    clock.now += 1000;
  }
  test.open();
  test.answer(groups);
  test.close();
  test.open();
  test.game.advance(30);
  assert.equal(test.requests().length, failures + 1);
  assert.deepEqual(test.markers(), expected(groups, test.state.bars));
}));

property('party: groups that are not disjoint, one team and 2 to 6 known accounts mark nothing', 400, (random) => {
  const test = world(random);
  test.open();
  const side = (name) => test.state.bars.filter((bar) => bar.side === name).map((bar) => Number(bar.account));
  const [a, b, c] = side('friendly');
  const [x] = side('enemy');
  const bad = random.pick([
    [[a, x]],
    [[a, b], [b, c]],
    [[a, a]],
    [[a]],
    [side('friendly').concat(x)],
    [[a, 5]],
    [[String(a), String(b)]],
    'none',
  ]);
  test.answer(Array.isArray(bad) && random.bool() ? [side('enemy').slice(0, 2), ...bad] : bad);
  assert.ok(unmarked(test.markers()));
});

property('party: an unanswered request leaves no marker and nothing pending', 100, (random) => {
  const test = world(random);
  test.open();
  test.game.advance(30 + random.int(30));
  assert.ok(unmarked(test.markers()));
  assert.equal(test.game.pending(), 0);
  assert.equal(test.requests().length, 1);
});

property('party: malformed groups are refused, no groups is a valid answer', 1, () => {
  const game = createGame({ modules: ['core', 'rank', 'bridge', 'escape', 'party'] });
  const scope = game.scope(game.window());
  scope.partySides = { 1: 'friendly', 2: 'friendly', 3: 'enemy', 4: 'enemy' };
  for (const bad of [null, undefined, 5, {}, 'none', [null], [[]], [5], [[1, null]], [[1, [2]]], [[NaN, 1]], [[1, 2], null], Array(7).fill([1, 2])]) {
    assert.equal(scope.readPartyGroups(bad), null, JSON.stringify(bad));
  }
  assert.equal(JSON.stringify(scope.readPartyGroups([])), '[]');
  assert.equal(JSON.stringify(scope.readPartyGroups([[4, 3], [2, 1]])), '[["1","2"],["3","4"]]');
});

property('party: a new match asks at once, also within a minute of a failure', 50, withClock((random) => {
  const test = world(random);
  test.open();
  test.answer('none');
  test.close();
  test.newMatch();
  test.open();
  assert.equal(test.requests().length, 2);
}));

property('party: works without the escape module, and an answer marks the rows of that moment', 1, () => {
  const game = createGame({ modules: ['core', 'bridge', 'party'] });
  const root = game.window();
  const page = root.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesPartyBridge' }));
  const { updateParty } = game.scope(root);
  const seats = Array.from({ length: 12 }, (_, index) => ({ account: String(index + 1), side: index < 6 ? 'friendly' : 'enemy' }));
  const row = (seat) => {
    const stack = new Panel('Panel', { id: 'ShowRankBarebonesPartyStack' });
    return { stack, seat, panel: root.add(new Panel('Panel', { children: [stack] })) };
  };
  const old = seats.map(row);
  let rows = old;
  updateParty(root, seats, rows, () => rows);
  rows = [...seats].reverse().map(row);
  const request = /request=([^&]+)/.exec(page.urls.at(-1))[1];
  page.title(`DLPARTY1:${JSON.stringify({ v: 1, request, kind: 'ok', groups: [[1, 2]] })}`);
  const marked = (list) => list.filter(({ stack }) => stack.BHasClass('ShowRankBarebonesPartyActive')).map(({ seat }) => seat.account).sort();
  assert.deepEqual(marked(rows), ['1', '2']);
  assert.deepEqual(marked(old), []);
});

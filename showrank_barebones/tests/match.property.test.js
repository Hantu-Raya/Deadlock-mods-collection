'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const MODULES = ['core', 'rank', 'bridge', 'ranks', 'matching', 'match'];
const HIDEOUT = 'connectedToHideout';

function createWorld(random, { size = 6, duplicates = 0, unranked = 0 } = {}) {
  const game = createGame({ modules: MODULES });
  const hud = game.window();
  const world = { game, hud, size, summaries: 0, account: 100, hero: 1, names: 0, roster: [], seats: [], hidden: new Set(),
    requests: [], service: random.pick(['ready', 'error']), delay: 0.05 };

  world.newName = () => `name${world.names += 1}`;
  world.newPerson = (team) => {
    world.account += 1;
    const number = world.account - 101;
    const twin = world.roster.length && random.bool(duplicates) ? random.pick(world.roster) : null;
    const rank = { rank: 1 + (Math.floor(number / 6) % 11), subRank: 1 + (number % 6) };
    return {
      account: String(world.account),
      name: twin ? twin.name : world.newName(),
      team,
      rank: random.bool(unranked) ? null : rank,
      serviceRank: rank,
      cardLoaded: true,
      steamLoaded: true,
    };
  };
  world.newRoster = () => {
    world.roster = [];
    world.hidden = new Set();
    for (let index = 0; index < 2 * size; index += 1) world.roster.push(world.newPerson(index < size ? 1 : 2));
  };

  world.numbers = (accounts) => world.roster.filter((one) => accounts.includes(one.account))
    .map((one) => [Number(one.account), one.serviceRank.rank, one.serviceRank.subRank]);
  // The ranks page of the stats site. It may still answer after the mod has left it.
  world.servePage = (panel) => {
    const load = panel.SetURL.bind(panel);
    world.page = panel;
    panel.SetURL = (url) => {
      load(url);
      if (url === 'about:blank') return;
      const query = new URL(url).searchParams;
      const accounts = query.get('accounts').split(',');
      world.requests.push(accounts);
      if (world.service === 'silent') return;
      const answer = world.service === 'error' ? { kind: 'error', code: 'upstream_error' } : { kind: 'ready', ranks: world.numbers(accounts) };
      game.engineTimer(world.delay, () => panel.IsValid()
        && panel.title(`DLRANKS1:${JSON.stringify({ v: 1, request: query.get('request'), ...answer })}`));
    };
    return panel;
  };

  world.loadContext = () => {
    if (world.topbar) world.topbar.remove();
    const sensor = new Panel('Panel', { id: 'ShowRankBarebonesMatchSensor' });
    sensor.styledBy = [hud, HIDEOUT];
    const averages = ['Friendly', 'Enemy'].map((side) => new Panel('Image', { id: `ShowRankBarebonesAverage${side}Image` }));
    averages.forEach((image) => { image.visible = false; });
    const teams = ['TeamFriendly', 'TeamEnemy'].map((id) => new Panel('CitadelHudTopBarTeam', { id }));
    const score = new Panel('Panel', { id: 'TeamScoreFriendly', classes: ['team1'] });
    world.topbar = hud.add(new Panel('CitadelHudTopBar', { children: [sensor, score, ...averages, ...teams] }));
    world.score = score;
    world.averages = averages;
    world.teams = teams;
    const $ = game.run(world.topbar);
    world.topbar.FindChildTraverse('ShowRankBarebonesTeamSensor').styledBy = [score, 'team2'];
    const create = $.CreatePanel;
    $.CreatePanel = (...args) => {
      const summary = create(...args);
      if (args[0] === 'CitadelHTMLPanel') return world.servePage(summary);
      world.summaries += 1;
      game.engineTimer(0.1, () => {
        if (!summary.IsValid()) return;
        for (const team of [1, 2]) {
          const list = summary.add(new Panel('Panel', { id: `Team${team}Players` }));
          for (const person of world.roster.filter((one) => one.team === team && !world.hidden.has(one))) {
            const label = new Panel('Label', { text: person.steamLoaded ? person.name : '...' });
            const user = new Panel('CitadelUserName', { id: 'UserName', children: [label] });
            user.accountid = Number(person.account);
            const badge = new Panel('CitadelRankedBadge', { id: 'RankedBadge' });
            Object.assign(badge, person.rank || { rank: 0, subRank: 0 });
            list.add(new Panel('Panel', { children: [user, badge] }));
          }
        }
        summary.AddClass('Filled');
      });
      return summary;
    };
  };

  world.api = () => hud.ShowRankBarebonesMatch;

  world.occupy = (seat, person) => {
    seat.person = person;
    seat.card.label.text = !person ? `Bot ${world.hero}` : person.cardLoaded ? person.oldName || person.name : '';
    seat.card.badge.heroid = world.hero += 1;
    seat.card.heroImage.loaded();
  };
  world.addCard = (person, slot = world.roster.indexOf(person)) => {
    const label = new Panel('Label', { id: 'ShowRankBarebonesTopbarPlayerName' });
    const link = new Panel('Label', { classes: ['PlayerName'] });
    const status = new Panel('Panel', { id: 'StatusRow' });
    const details = new Panel('Panel', { id: 'PlayerDetailsContainer', children: [status] });
    const heroImage = new Panel('CitadelHeroImage', { id: 'HeroImage' });
    const badge = new Panel('CitadelHeroBadge', { id: 'HeroBadge', children: [heroImage] });
    const image = new Panel('Image', { id: 'ShowRankBarebonesTopbarRankImage' });
    const stock = new Panel('CitadelRankedBadgeMini', { children: [new Panel('Label', { classes: ['Subrank'] })] });
    const box = new Panel('Panel', { id: 'ShowRankBarebonesTopbarRankImageBadge', children: [stock] });
    const spinner = new Panel('Panel', { id: 'ShowRankBarebonesTopbarRankSpinner' });
    image.visible = box.visible = spinner.visible = false;
    const card = new Panel('CitadelHudTopBarPlayer', { id: `TopBarPlayer${slot}`, children: [label, badge, image, box, spinner, details, link] });
    Object.assign(card, { label, link, details, status, badge, heroImage, image, box, stock, spinner });
    world.teams[slot < size ? 0 : 1].add(card);
    const seat = { card, slot, person };
    card.label.text = person && person.cardLoaded ? person.oldName || person.name : '';
    card.badge.heroid = 0;
    world.seats.push(seat);
    world.topbar.ShowRankBarebonesCardAdded(card);
    world.occupy(seat, person);
    return seat;
  };
  world.removeCard = (seat) => {
    seat.card.remove();
    world.seats.splice(world.seats.indexOf(seat), 1);
  };
  world.unbuilt = () => world.roster.filter((person) => !person.gone && !world.seats.some((seat) => seat.person === person));
  world.start = () => random.shuffle(world.unbuilt()).forEach((person) => world.addCard(person));
  world.enterHideout = () => {
    hud.AddClass(HIDEOUT);
    world.seats.slice(4).forEach(world.removeCard);
  };
  // The class may leave the Hud before or after the cards have their new players.
  world.leaveHideout = (classLast = random.bool()) => {
    if (!classLast) hud.RemoveClass(HIDEOUT);
    world.newRoster();
    // Cards of the hideout stay, with no announcement; they get their new player a moment later.
    const reused = world.seats.map((seat) => [seat, world.roster[seat.slot]]);
    game.advance(random.pick([0, 0.07, 0.3]));
    reused.forEach(([seat, person]) => world.occupy(seat, person));
    world.start();
    if (classLast) {
      game.advance(random.pick([0.2, 5]));
      world.check('before the hideout class leaves');
      hud.RemoveClass(HIDEOUT);
    }
  };

  // Deadlock draws the team with the class "enemy" on the right. The panels keep their teams.
  world.playFor = (team) => random.shuffle([
    () => world.teams.forEach((panel, index) => {
      panel.SetHasClass('friend', index + 1 === team);
      panel.SetHasClass('enemy', index + 1 !== team);
    }),
    () => {
      world.score.SetHasClass('team1', team === 1);
      world.score.SetHasClass('team2', team === 2);
    },
  ]).forEach((change) => change());

  world.shown = (card) => {
    if (card.box.visible) {
      const holders = world.roster.filter(({ serviceRank }) => serviceRank.rank === card.stock.rank && serviceRank.subRank === card.stock.subRank);
      return holders.length === 1 ? holders[0].account : `badge ${card.stock.rank}.${card.stock.subRank}`;
    }
    return card.image.visible ? /players\/(\d+)\//.exec(card.image.images.at(-1))[1] : '';
  };
  world.linked = (card) => card.link.BHasClass('ShowRankBarebonesTopbarLink');
  world.click = (card) => {
    game.dispatched.length = 0;
    card.link.panelEvents.onactivate();
    return game.dispatched.map(({ name, args }) => `${name} ${args.join(' ')}`);
  };
  world.checkClick = (seat, step) => {
    const opened = world.click(seat.card);
    if (!opened.length) return;
    assert.ok(!hud.BHasClass(HIDEOUT), `${step}: a click in the hideout`);
    assert.deepEqual(opened, [`CitadelShowProfilePageForAccount ${seat.person && seat.person.account}`], `${step}: another player's profile`);
  };
  world.check = (step) => {
    for (const seat of world.seats) {
      const account = world.shown(seat.card);
      // A known player whose rank is still on its way is a link already, with the spinner in place of the rank.
      const waiting = !account && world.linked(seat.card) && seat.card.spinner.visible;
      assert.equal(world.linked(seat.card), !!account || waiting, `${step}: ${seat.card.id} is a link exactly while its player is known`);
      world.checkClick(seat, step);
      if (!account) continue;
      assert.ok(!hud.BHasClass(HIDEOUT), `${step}: a rank in the hideout`);
      assert.equal(account, seat.person && seat.person.account, `${step}: ${seat.card.id} shows the rank of another player`);
    }
  };
  world.unique = (seat) => !!seat.person && seat.person.cardLoaded
    && world.seats.filter((other) => other.card.label.text === seat.person.name).length === 1
    && world.roster.filter((person) => person.name === seat.person.name).length === 1;
  world.assertRanked = (step) => {
    for (const seat of world.seats) {
      if (world.unique(seat)) assert.equal(world.shown(seat.card), seat.person.account, `${step}: ${seat.card.id} has no rank`);
    }
  };

  world.newRoster();
  world.loadContext();
  return world;
}

const EVENTS = {
  add: (world, random) => {
    const waiting = world.unbuilt();
    if (waiting.length) world.addCard(random.pick(waiting));
  },
  delete: (world, random) => {
    if (world.seats.length) world.removeCard(random.pick(world.seats));
  },
  heroSwap: (world, random) => {
    if (world.seats.length) {
      const seat = random.pick(world.seats);
      world.occupy(seat, seat.person);
    }
  },
  nameLoad: (world, random) => {
    const person = random.pick(world.roster);
    person.steamLoaded = true;
    person.cardLoaded = true;
    for (const seat of world.seats) if (seat.person === person) seat.card.label.text = person.name;
  },
  rename: (world, random) => {
    const seat = world.seats.length && random.pick(world.seats);
    if (!seat || !seat.person || !seat.person.cardLoaded) return;
    seat.person.name = world.newName();
    seat.card.label.text = seat.person.name;
  },
  bot: (world, random) => {
    if (!world.seats.length) return;
    const seat = random.pick(world.seats);
    if (seat.person) seat.person.gone = true;
    world.occupy(seat, null);
  },
  leaver: (world, random) => {
    if (!world.seats.length) return;
    const seat = random.pick(world.seats);
    if (seat.person) seat.person.gone = true;
    world.removeCard(seat);
  },
  newMatch: (world, random) => {
    world.seats.slice().forEach(world.removeCard);
    world.newRoster();
    random.shuffle(world.unbuilt()).slice(0, 1 + random.int(2 * world.size)).forEach((person) => world.addCard(person));
  },
  hideout: (world, random) => {
    world.enterHideout();
    world.game.advance(random.pick([0.1, 1]));
    world.check('in the hideout');
    world.leaveHideout();
  },
  contextReload: (world) => {
    const before = world.seats;
    world.seats = [];
    world.loadContext();
    before.forEach((seat) => world.addCard(seat.person, seat.slot));
  },
  prove: (world, random) => {
    const seat = world.seats.length && random.pick(world.seats);
    if (seat && seat.person) world.api().prove(seat.card.badge.heroid, seat.person.account);
  },
  summaryChange: (world) => {
    const summary = world.topbar.FindChildTraverse('ShowRankBarebonesMatchSummary');
    if (summary) summary.SetHasClass('Updated', !summary.BHasClass('Updated'));
  },
};

property('I07 I08 I09 I10 I11 I12 I13 I14 I15 I24 I27 B18 B19 B20 B21 B22: every rank shown after a look belongs to the player on that card, in any order of events', 600, (random) => {
  const duplicates = random.pick([0, 0, 0.2, 0.6]);
  const world = createWorld(random, { size: random.pick([6, 6, 4, 2]), duplicates, unranked: random.pick([0, 0.3]) });
  for (const person of world.roster) {
    person.cardLoaded = random.bool(0.8);
    person.steamLoaded = duplicates > 0 || random.bool(0.85);
  }
  if (!duplicates && random.bool(0.2)) world.roster.forEach((person) => { if (random.bool(0.2)) world.hidden.add(person); });
  random.shuffle(world.unbuilt()).slice(0, random.int(2 * world.size + 1)).forEach((person) => world.addCard(person));
  const log = [];
  for (let step = 0; step < 40; step += 1) {
    const name = random.pick(Object.keys(EVENTS));
    log.push(name);
    EVENTS[name](world, random);
    world.game.advance(random.pick([0.06, 0.2, 0.5, 2, 20]));
    world.check(log.join(' '));
  }
});

property('a click on a top bar name opens the player on that card now, and a name without a known player opens nothing', 200, (random) => {
  const world = createWorld(random, { duplicates: random.pick([0, 0.3]) });
  world.start();
  world.game.advance(1);
  for (const seat of world.seats) {
    const { details, status } = seat.card;
    assert.deepEqual([details.hittest, status.hittest, status.hittestchildren], [false, false, false], 'the hero box covers the name');
    if (world.unique(seat)) assert.deepEqual(world.click(seat.card), [`CitadelShowProfilePageForAccount ${seat.person.account}`]);
    assert.equal(world.click(seat.card).length, world.linked(seat.card) ? 1 : 0);
  }
  // The card has its new player, but the runtime has not looked yet.
  const [one, two] = random.shuffle(world.seats);
  const people = [one.person, two.person];
  world.occupy(one, people[1]);
  world.occupy(two, people[0]);
  world.checkClick(one, 'swapped');
  world.checkClick(two, 'swapped');
  world.occupy(one, null);
  assert.deepEqual(world.click(one.card), []);
  world.enterHideout();
  world.game.advance(1);
  world.seats.forEach((seat) => {
    assert.ok(!world.linked(seat.card));
    assert.deepEqual(world.click(seat.card), []);
  });
});

property('B18 B19 B22: clearly unique loaded names have their rank within 1 s, and then nothing is pending', 400, (random) => {
  const world = createWorld(random, { size: random.pick([6, 4]), duplicates: random.pick([0, 0.2]) });
  for (const person of random.shuffle(world.roster)) {
    world.addCard(person);
    world.game.advance(random.pick([0, 0.01, 0.3, 3]));
  }
  world.game.advance(1);
  world.check('start');
  world.assertRanked('start');
  if (world.seats.every(world.unique)) {
    assert.equal(world.game.pending(), 0);
    const before = world.game.callbacks();
    world.game.advance(700);
    assert.equal(world.game.callbacks(), before);
  }
  world.game.advance(700);
  assert.equal(world.game.pending(), 0);
});

property('B27 B22: a name that loads late on a card or in the summary still gets its rank', 300, (random) => {
  const world = createWorld(random);
  const late = random.shuffle(world.roster).slice(0, 1 + random.int(4));
  for (const person of late) {
    person.cardLoaded = random.bool();
    person.steamLoaded = person.cardLoaded ? false : random.bool();
  }
  world.start();
  world.game.advance(random.pick([0.2, 3, 30]));
  world.check('unloaded');
  late.forEach((person) => {
    person.cardLoaded = person.steamLoaded = true;
    world.seats.find((seat) => seat.person === person).card.label.text = person.name;
  });
  world.game.advance(33);
  world.check('loaded');
  world.assertRanked('loaded');
  assert.equal(world.game.pending(), 0);
});

property('B19 B27: a name that never loads on either side costs only its player a rank', 40, (random) => {
  const world = createWorld(random);
  const lost = random.pick(world.roster);
  lost.cardLoaded = lost.steamLoaded = false;
  world.start();
  world.game.advance(1);
  world.check('start');
  world.assertRanked('start');
  const [unranked, ...others] = world.seats.slice().sort((one) => (one.person === lost ? -1 : 1));
  assert.equal(others.filter((seat) => world.shown(seat.card) === seat.person.account).length, 11);
  assert.ok(unranked.card.spinner.visible);
  world.game.advance(9.5);
  assert.ok(world.seats.every((seat) => !seat.card.spinner.visible));
  world.game.advance(620);
  assert.equal(world.game.pending(), 0);
  assert.equal(world.topbar.FindChildTraverse('ShowRankBarebonesMatchSummary'), null);
});

property('B20 B21: a match joined straight from another renews its summary after 0.4 s again', 100, (random) => {
  const world = createWorld(random);
  random.pick(world.roster).steamLoaded = false;
  world.roster.forEach((person) => { person.cardLoaded = person.steamLoaded; });
  world.start();
  world.game.advance(random.pick([1, 40, 700]));
  world.seats.slice().forEach(world.removeCard);
  world.newRoster();
  const slow = random.pick(world.roster);
  slow.steamLoaded = false;
  world.start();
  world.game.advance(0.2);
  slow.steamLoaded = true;
  world.game.advance(0.8);
  world.check('second match');
  world.assertRanked('second match');
});

property('B22 B27: a name that reaches a card with no event is ranked within 3 s in the first 120 s and 16 s later, with no new summary', 100, (random) => {
  const world = createWorld(random);
  const late = random.pick(world.roster);
  late.cardLoaded = false;
  world.start();
  const early = random.bool();
  world.game.advance(early ? random.int(117) : 123 + random.int(440));
  const summaries = world.summaries;
  late.cardLoaded = true;
  world.seats.find((seat) => seat.person === late).card.label.text = late.name;
  world.game.advance(early ? 3 : 16);
  world.check('late');
  world.assertRanked('late');
  assert.ok(world.summaries <= summaries + 1);
  assert.equal(world.game.pending(), 0);
});

property('B19 B27: a nameless player gets a new summary at least every 3 s for 120 s, then every 16 s, until 600 s', 20, (random) => {
  const world = createWorld(random);
  random.pick(world.roster).steamLoaded = false;
  world.start();
  const made = [];
  let seen = 0;
  for (let tenth = 1; tenth <= 7000; tenth += 1) {
    world.game.advance(0.1);
    if (world.summaries > seen) made.push(tenth / 10);
    seen = world.summaries;
  }
  made.slice(1).forEach((time, index) => {
    const gap = time - made[index];
    assert.ok(gap <= (made[index] < 120 ? 3 : 16) + 0.2, `${gap} s without a new summary at ${made[index]} s`);
    if (made[index] > 140) assert.ok(gap > 15, `renewed after ${gap} s at ${made[index]} s`);
  });
  assert.ok(made.at(-1) > 580 && made.at(-1) < 620);
  assert.equal(world.game.pending(), 0);
});

property('I24 I27 B20 B21: the hideout clears every rank and stays idle, leaving it ranks reused and new cards', 200, (random) => {
  const world = createWorld(random);
  world.start();
  world.game.advance(1);
  for (let match = 0; match < 3; match += 1) {
    world.enterHideout();
    world.check('entering');
    assert.ok(world.seats.every((seat) => !world.shown(seat.card) && !seat.card.spinner.visible));
    assert.ok(world.api().players().every((player) => !player.account && !player.rank));
    assert.ok(world.roster.every((person) => world.api().rankOf(person.account) === null));
    world.game.advance(1);
    assert.equal(world.game.pending(), 0);
    const before = world.summaries;
    world.seats.forEach((seat) => world.occupy(seat, seat.person));
    world.game.advance(5);
    assert.equal(world.summaries, before);
    world.leaveHideout();
    world.game.advance(1);
    world.check('match');
    world.assertRanked('match');
    assert.equal(world.game.pending(), 0);
  }
});

property('I08 I09: equal names stay open until proven for that card, and the proof ends with its hero, name or match', 300, (random) => {
  const world = createWorld(random);
  const [first, second] = random.shuffle(world.roster);
  second.name = first.name;
  world.start();
  world.game.advance(1);
  const seat = world.seats.find((one) => one.person === first);
  const other = world.seats.find((one) => one.person === second);
  const stranger = world.seats.find((one) => one.person !== first && one.person !== second);
  assert.equal(world.shown(seat.card), '');
  assert.equal(world.shown(other.card), '');
  assert.equal(world.api().prove(seat.card.badge.heroid, stranger.person.account), false);
  assert.equal(world.api().prove(seat.card.badge.heroid, '999999'), false);
  assert.equal(world.api().prove(-1, first.account), false);
  assert.equal(world.api().prove(seat.card.badge.heroid, first.account), true);
  assert.equal(world.shown(seat.card), first.account);
  world.game.advance(1);
  assert.equal(world.shown(other.card), second.account, 'the only equal name left is settled');
  assert.equal(world.api().prove(other.card.badge.heroid, first.account), false);

  const change = random.pick(['hero', 'name', 'match']);
  if (change === 'hero') {
    world.occupy(seat, first);
  } else if (change === 'name') {
    seat.person = null;
    seat.card.label.text = 'Bot';
    world.occupy(seat, null);
  } else {
    world.enterHideout();
    world.game.advance(1);
    world.hud.RemoveClass(HIDEOUT);
    world.seats.forEach((one) => world.occupy(one, one.person));
    world.start();
  }
  world.game.advance(1);
  world.check(change);
  if (change !== 'name') assert.equal(world.shown(seat.card), '', `the proof outlived the ${change}`);
});

property('I13: two cards with the same heroId cannot be proven', 50, (random) => {
  const world = createWorld(random);
  const [first, second] = world.roster;
  second.name = first.name;
  world.start();
  world.game.advance(1);
  const [one, two] = [first, second].map((person) => world.seats.find((seat) => seat.person === person));
  two.card.badge.heroid = one.card.badge.heroid;
  assert.equal(world.api().prove(one.card.badge.heroid, first.account), false);
});

property('I12: the published players, ranks and listener follow the cards', 200, (random) => {
  const world = createWorld(random, { unranked: 0.3 });
  let replaced = 0;
  let changes = 0;
  world.api().changed(() => { replaced += 1; });
  world.api().changed(() => { changes += 1; });
  world.start();
  world.game.advance(1);
  assert.equal(replaced, 0);
  assert.ok(changes > 0);
  const players = world.api().players();
  assert.equal(players.length, world.seats.length);
  for (const player of players) {
    const seat = world.seats.find((one) => one.card.badge.heroid === player.heroId);
    assert.deepEqual({ ...player }, {
      heroId: player.heroId,
      name: seat.person.name,
      side: seat.slot < world.size ? 'friendly' : 'enemy',
      account: seat.person.account,
      rank: player.rank,
    });
    const rank = seat.person.rank || (world.service === 'ready' ? seat.person.serviceRank : null);
    assert.deepEqual(player.rank && { ...player.rank }, rank);
    assert.deepEqual(world.api().rankOf(player.account) && { ...world.api().rankOf(player.account) }, rank);
  }
  const seen = changes;
  world.summaries = 0;
  EVENTS.summaryChange(world);
  world.game.advance(5);
  assert.equal(changes, seen);
});

const pictures = (world) => world.seats.flatMap((seat) => seat.card.image.images).filter((url) => /players\/\d+\//.test(url));

property('Ranks page: asked once, only for players Deadlock gives no rank, and no picture loads before its answer', 300, (random) => {
  const world = createWorld(random, { unranked: random.pick([0, 0.3, 1]) });
  world.service = random.pick(['ready', 'error', 'silent']);
  world.delay = random.pick([0.1, 1, 4]);
  const missing = world.roster.filter((person) => !person.rank).map((person) => person.account).sort();
  world.start();
  world.game.advance(0.3);
  if (missing.length) world.game.advance(0.05);
  assert.deepEqual(world.requests.map((accounts) => [...accounts].sort()), missing.length ? [missing] : []);
  const early = world.service === 'silent' || world.delay > 0.5;
  if (early) {
    for (const { card, person } of world.seats) {
      assert.equal(world.shown(card), person.rank ? person.account : '', 'a rank of Deadlock shows at once, another waits');
      assert.equal(card.spinner.visible, !person.rank, 'the spinner stands in for a rank on its way');
      assert.ok(world.linked(card));
    }
    assert.deepEqual(pictures(world), []);
    world.averages.forEach((image, side) => {
      const known = world.roster.filter((person) => (person.team === 1) === (side === 0)).every((person) => person.rank);
      assert.equal(image.visible, known, 'an average waits for the ranks of its own team only');
    });
  }
  world.game.advance(world.service === 'silent' ? 5 : world.delay);
  world.check('answered');
  for (const { card, person } of world.seats) {
    assert.equal(world.shown(card), person.account, `${world.service}: every known player has a rank`);
    assert.equal(card.box.visible, !!person.rank || world.service === 'ready', 'a number is drawn as a badge, a failure as a picture');
  }
  assert.equal(pictures(world).length, world.service === 'ready' ? 0 : missing.length);
  assert.ok(world.averages.every((image) => image.visible));
  world.game.advance(20);
  assert.equal(world.requests.length, missing.length ? 1 : 0, 'an answered player is not asked again');
  assert.equal(world.game.pending(), 0);
  if (missing.length) assert.equal(world.page.urls.at(-1), 'about:blank');
});

property('Ranks page: what it leaves out or gets wrong becomes a picture, never a rank', 300, (random) => {
  const world = createWorld(random, { unranked: 1 });
  world.service = 'ready';
  const [absent, tooHigh, noDivision, half, text] = random.shuffle(world.roster);
  world.numbers = () => world.roster.filter((one) => one !== absent).map((one) => {
    const { rank, subRank } = one.serviceRank;
    const account = Number(one.account);
    if (one === tooHigh) return [account, 12, subRank];
    if (one === noDivision) return [account, rank, random.pick([0, 7])];
    if (one === half) return random.pick([[account, rank], [account, rank + 0.5, subRank], null]);
    return one === text ? [account, String(rank), subRank] : [account, rank, subRank];
  }).concat([[999, 5, 5]]);
  world.start();
  world.game.advance(1);
  world.check('answered');
  for (const { card, person } of world.seats) {
    assert.equal(card.box.visible, ![absent, tooHigh, noDivision, half, text].includes(person));
    assert.equal(world.shown(card), person.account);
  }
  assert.equal(world.api().rankOf('999'), null);
});

property('Ranks page: a rank of Deadlock that comes during the wait goes before the page', 200, (random) => {
  const world = createWorld(random, { unranked: 1 });
  world.service = 'ready';
  world.delay = 4;
  const [late, nameless] = random.shuffle(world.roster);
  nameless.steamLoaded = false;
  world.start();
  world.game.advance(1);
  late.rank = { rank: 12 - late.serviceRank.rank, subRank: 7 - late.serviceRank.subRank };
  // With every name there the summary goes, so nothing repeats Deadlock's rank after the answer.
  if (random.bool()) nameless.steamLoaded = true;
  world.game.advance(10);
  assert.deepEqual({ ...world.api().rankOf(late.account) }, late.rank);
  assert.equal(world.requests.length, 1, 'one rank less to wait for restarts the wait');
});

property('Ranks page: a player who joins during the wait is asked for at once, without a picture', 100, (random) => {
  const world = createWorld(random, { unranked: 1 });
  world.service = 'ready';
  world.delay = 4;
  const [joins, nameless] = random.shuffle(world.roster);
  world.hidden.add(joins);
  nameless.steamLoaded = false;
  world.start();
  world.game.advance(0.4);
  assert.deepEqual(world.requests.map((accounts) => accounts.length), [11]);
  world.hidden.clear();
  world.game.advance(3);
  assert.deepEqual(world.requests.map((accounts) => accounts.length), [11, 12]);
  nameless.steamLoaded = true;
  world.game.advance(10);
  world.assertRanked('answered');
  assert.deepEqual(pictures(world), []);
});

property('Ranks page: the same players are asked for again in their next match', 100, (random) => {
  const world = createWorld(random, { unranked: 1 });
  world.service = 'ready';
  world.start();
  world.game.advance(2);
  world.enterHideout();
  world.game.advance(1);
  world.newRoster = () => {};
  world.leaveHideout(false);
  world.game.advance(2);
  world.assertRanked('next match');
  assert.equal(world.requests.length, 2);
  assert.ok(world.seats.every((seat) => seat.card.box.visible), 'a player of the last match gets a picture');
});

property('Ranks page: an answer after the match is left shows nothing, and the next match asks again', 200, (random) => {
  const world = createWorld(random, { unranked: 1 });
  world.service = 'ready';
  world.delay = 2;
  world.start();
  world.game.advance(1);
  const first = world.roster.map((person) => person.account);
  world.enterHideout();
  assert.equal(world.page.urls.at(-1), 'about:blank', 'the page stays open in the hideout');
  world.game.advance(4);
  world.check('hideout');
  assert.ok(first.every((account) => world.api().rankOf(account) === null), 'a late answer is kept');
  world.leaveHideout(false);
  world.game.advance(5);
  world.check('next match');
  world.assertRanked('next match');
  assert.deepEqual([...world.requests.at(-1)].sort(), world.roster.map((person) => person.account).sort());
});

property('I28: team averages show for two full teams of six only', 100, (random) => {
  const size = random.pick([6, 4]);
  const world = createWorld(random, { size });
  world.start();
  world.game.advance(1);
  world.averages.forEach((image, side) => {
    const accounts = world.seats.filter((seat) => (seat.slot < size ? 0 : 1) === side).map((seat) => seat.person.account);
    assert.equal(image.visible, size === 6);
    if (size === 6) {
      const url = image.images.at(-1);
      assert.deepEqual(url.match(/account_ids=([\d,]+)/)[1].split(',').sort(), accounts.sort());
    }
  });
  world.enterHideout();
  assert.ok(world.averages.every((image) => !image.visible));
});

property('I28: a team list from Deadlock counts only while it is whole and agrees with every known player', 3000, (random) => {
  const game = createGame({ modules: MODULES });
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(100 + index), side: index < 6 ? 'friendly' : 'enemy' }));
  const share = random.pick([0.2, 0.5, 0.9]);
  const seats = people.map((person) => ({ side: person.side, account: random.bool(share) ? person.account : '' }));
  const lists = ['friendly', 'enemy'].map((side) => people.filter((person) => person.side === side).map((person) => person.account));
  const fault = random.pick(['none', 'none', 'old', 'reversed', 'short', 'bot', 'card']);
  if (fault === 'old') {
    // The list is from before two players swapped teams, and the mod knows at least one of them.
    const [one, other] = [random.pick([0, 1, 2, 3, 4, 5]), random.pick([0, 1, 2, 3, 4, 5])];
    const known = random.bool() ? one : 6 + other;
    seats[known].account = people[known].account;
    [lists[0][one], lists[1][other]] = [lists[1][other], lists[0][one]];
  }
  if (fault === 'short') lists.forEach((list) => list.pop());
  if (fault === 'bot') lists.forEach((list) => { list[0] = ''; });
  if (fault === 'card') seats.splice(random.pick([0, 6]), 1);
  const rosters = fault === 'reversed' ? lists.reverse() : lists;
  ['friendly', 'enemy'].forEach((side) => {
    const own = people.filter((person) => person.side === side).map((person) => person.account);
    const known = seats.filter((seat) => seat.side === side && seat.account).length;
    const expected = fault === 'card' ? [] : known === 6 || fault === 'none' && known ? own : [];
    assert.deepEqual([...game.scope(game.window()).teamAccounts(seats, side, rosters)].sort(), expected, `${fault}: ${side} with ${known} known`);
  });
});

property('I28: a team average needs no name of a renamed player, and never counts the other team', 200, (random) => {
  const world = createWorld(random, { unranked: random.pick([0, 0.5]) });
  const renamed = [1, 2].flatMap((team) => random.shuffle(world.roster.filter((person) => person.team === team)).slice(0, random.pick([0, 1, 2, 4])));
  renamed.forEach((person) => { person.oldName = `old ${person.name}`; });
  let team = random.pick([1, 2]);
  const assertAverages = (step) => world.averages.forEach((image, side) => {
    const people = world.roster.filter((person) => (person.team === team) === (side === 0));
    const box = image.GetParent().FindChildTraverse(`${image.id}Badge`);
    assert.ok(image.visible || box && box.visible, `${step}: no average`);
    assert.deepEqual(image.images.at(-1).match(/account_ids=([\d,]+)/)[1].split(',').sort(),
      people.map((person) => person.account).sort(), `${step}: side ${side} has the average of the other team`);
  });
  world.playFor(team);
  world.start();
  world.game.advance(1);
  assertAverages('start');
  renamed.forEach((person) => assert.equal(world.shown(world.seats.find((seat) => seat.person === person).card), '', 'a renamed player is guessed'));
  const silent = random.bool(0.3);
  if (silent) world.hidden = new Set(world.roster);
  const swapped = [1, 2].map((number) => random.pick(world.roster.filter((person) => person.team === number)));
  const [left, right] = swapped.map((person) => world.seats.find((seat) => seat.person === person));
  [swapped[0].team, swapped[1].team] = [2, 1];
  [left, right].forEach(world.removeCard);
  world.addCard(swapped[1], left.slot);
  world.addCard(swapped[0], right.slot);
  world.game.advance(1);
  // Without a new list from Deadlock only a side whose six players are all known may keep its average.
  if (!silent) assertAverages('swap');
  else if (renamed.length) world.averages.forEach((image, side) => {
    const seats = world.seats.filter((seat) => (seat.person.team === team) === (side === 0));
    assert.equal(image.visible, seats.every((seat) => !seat.person.oldName), `swap without a list: side ${side}`);
  });
  world.check('swap');
});

property('I28: each team average is on the side where Deadlock draws its team, also after the player swaps teams', 200, (random) => {
  const world = createWorld(random, { unranked: random.pick([0, 0.1]) });
  const assertSides = (team, step) => world.averages.forEach((image, side) => {
    const people = world.roster.filter((person) => (person.team === team) === (side === 0));
    assert.ok(image.visible, `${step}: no average`);
    assert.deepEqual(image.images.at(-1).match(/account_ids=([\d,]+)/)[1].split(',').sort(),
      people.map((person) => person.account).sort(), `${step}: side ${side} has the average of the other team`);
  });
  let team = random.pick([1, 2]);
  const early = random.bool();
  if (early) world.playFor(team);
  world.start();
  if (!early) world.playFor(team);
  world.game.advance(1);
  assertSides(team, 'start');
  for (let swap = 1; swap <= 3; swap += 1) {
    // The player and one of the other team trade places; Deadlock deletes both cards and makes two new ones.
    if (random.bool()) {
      const [one, other] = [1, 2].map((number) => random.pick(world.roster.filter((person) => person.team === number)));
      const [left, right] = [one, other].map((person) => world.seats.find((seat) => seat.person === person));
      [one.team, other.team] = [2, 1];
      [left, right].forEach(world.removeCard);
      world.addCard(other, left.slot);
      world.addCard(one, right.slot);
    }
    team = 3 - team;
    world.playFor(team);
    world.game.advance(1);
    assertSides(team, `swap ${swap}`);
    world.check(`swap ${swap}`);
    world.game.advance(5);
    assert.equal(world.game.pending(), 0);
  }
});

property('the missing lane hears of every card and of the end of a match', 50, (random) => {
  const world = createWorld(random);
  const api = world.game.scope(world.topbar);
  const heard = [];
  api.missing = () => ({ cardAdded: (card) => heard.push(card.id), reset: () => heard.push('reset') });
  api.installMatch(world.topbar);
  world.start();
  assert.deepEqual(heard.sort(), world.seats.map((seat) => seat.card.id).sort());
  heard.length = 0;
  world.enterHideout();
  assert.deepEqual(heard, ['reset']);
});

property('B03: a proof asked for one hero is refused once a player of another name has that hero', 100, (random) => {
  const world = createWorld(random);
  const [first, second, third, fourth] = random.shuffle(world.roster);
  second.name = first.name;
  fourth.name = third.name;
  world.start();
  world.game.advance(1);
  const [one, other] = [first, third].map((person) => world.seats.find((seat) => seat.person === person));
  const asked = one.card.badge.heroid;
  const taken = other.card.badge.heroid;
  one.card.badge.heroid = taken;
  other.card.badge.heroid = asked;
  one.card.heroImage.loaded();
  other.card.heroImage.loaded();
  world.game.advance(1);
  assert.equal(world.api().prove(asked, first.account), false);
  world.check('swap');
  assert.equal(world.api().prove(taken, first.account), true);
  assert.equal(world.shown(one.card), first.account);
});

property('a card whose hero image is missing or refuses the handler loses only the reuse signal', 200, (random) => {
  const world = createWorld(random);
  const api = world.game.scope(world.topbar);
  const heard = [];
  api.missing = () => ({ cardAdded: (card) => heard.push(card.id), reset: () => {} });
  api.installMatch(world.topbar);
  const $ = api.$;
  const register = $.RegisterEventHandler;
  const absent = random.bool();
  $.RegisterEventHandler = (name, target, handler) => {
    if (target && target.refuses) throw new Error('RegisterEventHandler failed');
    register(name, target, handler);
  };
  const broken = random.shuffle(world.roster).slice(0, 1 + random.int(world.roster.length))
    .map((person) => `TopBarPlayer${world.roster.indexOf(person)}`);
  const added = world.topbar.ShowRankBarebonesCardAdded;
  world.topbar.ShowRankBarebonesCardAdded = (card) => {
    if (broken.includes(card.id)) {
      if (absent) card.heroImage.remove();
      else card.heroImage.refuses = true;
    }
    added(card);
  };
  world.start();
  world.game.advance(1);
  world.assertRanked(absent ? 'no hero image' : 'refused handler');
  assert.deepEqual(heard.sort(), world.seats.map((seat) => seat.card.id).sort());
});

console.log('ok match properties');

property('I28: a team list that is absent, too long or agrees with nobody known counts for nothing', 1, () => {
  const game = createGame({ modules: MODULES });
  const { teamAccounts } = game.scope(game.window());
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(100 + index), side: index < 6 ? 'friendly' : 'enemy' }));
  const lists = ['friendly', 'enemy'].map((side) => people.filter((person) => person.side === side).map((person) => person.account));
  const seats = (known) => people.map((person, index) => ({ side: person.side, account: index < known ? person.account : '' }));
  for (const [known, rosters] of [[1, []], [1, [[...lists[0], '999'], lists[1]]], [0, lists], [0, [[], []]]]) {
    assert.deepEqual([...teamAccounts(seats(known), 'friendly', rosters)], [], `${known} known, lists of ${rosters.map((list) => list.length)}`);
  }
  assert.deepEqual([...teamAccounts(seats(6), 'friendly', [])], lists[0], 'six known seats need no list');
});

property('Ranks page: a failed request is repeated by the next opening after a minute, and its pictures stay meanwhile', 200, (random) => {
  const real = Date.now;
  let clock = 1e12;
  Date.now = () => clock;
  try {
    const world = createWorld(random, { unranked: 1 });
    world.service = random.pick(['error', 'silent']);
    world.start();
    world.game.advance(12);
    const open = () => {
      world.hud.ShowRankBarebonesMatch.retryRanks();
      world.game.advance(0.01);
    };
    let sent = world.requests.length;
    assert.equal(pictures(world).length, 12);
    for (let failures = random.int(3); failures > 0; failures -= 1) {
      clock += 60000;
      open();
      sent += 1;
      world.game.advance(12);
      assert.equal(world.requests.length, sent, 'a failure is not repeated by itself');
    }
    clock += 59000;
    open();
    assert.equal(world.requests.length, sent, 'not within a minute');
    clock += 1000;
    world.service = 'ready';
    world.delay = 2;
    open();
    open();
    assert.equal(world.requests.length, sent + 1, 'one request, also when opened twice');
    for (const { card, person } of world.seats) {
      assert.equal(world.shown(card), person.account, 'the picture stays while the number is on its way');
      assert.equal(card.spinner.visible, false);
    }
    world.game.advance(3);
    assert.ok(world.seats.every(({ card }) => card.box.visible), 'the numbers replace the pictures');
    clock += 120000;
    open();
    world.game.advance(10);
    assert.equal(world.requests.length, sent + 1, 'an answered player is not asked again');
    assert.equal(world.game.pending(), 0);
  } finally {
    Date.now = real;
  }
});

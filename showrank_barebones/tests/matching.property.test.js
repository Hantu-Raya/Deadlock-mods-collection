'use strict';

const assert = require('node:assert/strict');
const { createGame, property } = require('./harness');

const NAMES = ['Ann', 'Bob', 'Cy'];
const SLOTS = 6;

const game = createGame({ modules: ['core', 'matching'] });

const KINDS = [];
for (let name = 0; name < NAMES.length; name += 1) {
  for (const listed of ['absent', 'loaded', 'unloaded']) {
    for (const bar of ['absent', 'loaded', 'unloaded']) {
      if (listed !== 'absent' || bar !== 'absent') KINDS.push({ name, listed, bar, proven: false });
    }
  }
  for (const listed of ['loaded', 'unloaded']) KINDS.push({ name, listed, bar: 'loaded', proven: true });
}

function* rosters(kinds, distinct, first = 0, people = [], counts = [0, 0, 0]) {
  if (distinct || (counts[0] >= counts[1] && counts[1] >= counts[2])) yield people;
  if (people.length === SLOTS) return;
  for (let index = first; index < kinds.length; index += 1) {
    const kind = distinct ? { ...kinds[index], name: people.length } : kinds[index];
    people.push(kind);
    counts[kind.name] += 1;
    yield* rosters(kinds, distinct, index, people, counts);
    counts[kind.name] -= 1;
    people.pop();
  }
}

// Deadlock's bots have names no player has, and no card says which one is a bot.
const BOTS = [[], ['Bot'], [''], ['Bot', 'Other bot']];

const matchPlayers = game.scope(game.window()).matchPlayers;
let truths = 0;
let assigned = 0;

function check(people, names) {
  const players = [];
  const humans = [];
  people.forEach((person, index) => {
    const account = String(index + 1);
    const name = names[person.name];
    if (person.listed !== 'absent') players.push({ account, name: person.listed === 'loaded' ? name : '', team: 1 + (index % 2) });
    if (person.bar !== 'absent') {
      humans.push({
        owner: account,
        name: person.bar === 'loaded' ? name : '',
        side: index % 2 ? 'enemy' : 'friendly',
        heroId: index + 1,
        proven: person.proven ? account : '',
      });
    }
  });
  const openPlayers = players.filter((player) => !humans.some((bar) => bar.proven === player.account));
  const openHumans = humans.filter((bar) => !bar.proven);
  for (const bots of BOTS) {
    if (humans.length + bots.length > SLOTS) continue;
    const bars = humans.concat(bots.map((name) => ({ owner: '', name, side: 'enemy', heroId: 99, proven: '' })));
    const result = matchPlayers(bars, players);
    truths += 1;
    for (let index = 0; index < bars.length; index += 1) {
      const bar = bars[index];
      if (result[index]) {
        assigned += 1;
        if (result[index] !== bar.owner) assert.fail(`wrong account: ${JSON.stringify({ people, bars, result })}`);
      } else if (bar.proven || (bar.name && openPlayers.filter((player) => player.name === bar.name).length === 1
          && openHumans.filter((other) => other.name === bar.name).length === 1)) {
        assert.fail(`a certain match stayed open: ${JSON.stringify({ people, bars, result })}`);
      }
    }
  }
}

const APART = [];
for (const listed of ['absent', 'loaded', 'unloaded']) {
  for (const bar of ['absent', 'loaded', 'unloaded']) {
    if (listed !== 'absent' || bar !== 'absent') APART.push({ listed, bar, proven: false });
  }
}
for (const listed of ['loaded', 'unloaded']) APART.push({ listed, bar: 'loaded', proven: true });
for (const people of rosters(APART, true)) check(people, ['Ann', 'Bob', 'Cy', 'Di', 'Ed', 'Flo']);

const SHARED = KINDS.filter((kind) => kind.listed === 'loaded' || kind.bar === 'loaded');
const complete = (people, side) => people.every((person) => person.proven || person[side] === 'loaded');
for (const people of rosters(SHARED, false)) {
  if (complete(people, 'listed') || complete(people, 'bar')) check(people, NAMES);
}

assert.ok(truths > 9e4 && assigned > 1.9e5, `checked ${truths} truths, ${assigned} assignments`);
console.log(`ok I07 I08 I10 B18 B19: no wrong account in ${truths} truths (${assigned} assignments), no certain match left open`);

property('I07: full teams of 6 with distinct names never get a wrong account, whatever is hidden or missing', 4000, (random) => {
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(index + 1), name: `${index} ${random.name()}` }));
  const players = random.shuffle(people)
    .filter(() => random.bool(0.9))
    .map((person) => ({ account: person.account, name: random.bool(0.8) ? person.name : '', team: 1 }));
  const bars = random.shuffle(people)
    .filter(() => random.bool(0.9))
    .map((person) => ({ owner: person.account, name: random.bool(0.8) ? person.name : '', side: 'enemy', heroId: 1, proven: '' }));
  matchPlayers(bars, players).forEach((account, index) => {
    if (account) assert.equal(account, bars[index].owner);
  });
});
console.log('ok I07 full teams');

property('I07: upper and lower case may differ once all twelve names are there, and never give a wrong account', 4000, (random) => {
  // A twin has another player's name in capitals. A renamed player changed only the case, and nobody else has that name.
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(index + 1), old: `name${index}`, now: `name${index}` }));
  for (let index = 0; index < 12; index += 2) {
    const kind = random.pick(['same', 'twin', 'renamed']);
    if (kind === 'twin') people[index + 1].old = people[index + 1].now = `NAME${index}`;
    if (kind === 'renamed') people[index].now = `Name${index}`;
  }
  const lost = random.pick([0, 0, 0.1, 0.3]);
  const some = (list) => random.shuffle(list).filter(() => !random.bool(lost));
  const name = (text) => random.bool(lost) ? '' : text;
  const players = some(people).map((person) => ({ account: person.account, name: name(person.now) }));
  const bars = some(people).map((person) => ({ owner: person.account, name: name(person.old), proven: '' }));
  matchPlayers(bars, players).forEach((account, index) => {
    if (account || !lost) assert.equal(account, bars[index].owner);
  });
});
console.log('ok I07 upper and lower case');

property('I07: a renamed player whose new spelling is a namesake in capitals stays blank, or gets the right account', 500, (random) => {
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(index + 1), old: `name${index}`, now: `name${index}` }));
  people[0].old = 'Ann';
  people[0].now = 'ann';
  people[1].old = people[1].now = 'ANN';
  const players = random.shuffle(people).map((person) => ({ account: person.account, name: person.now }));
  const bars = random.shuffle(people).map((person) => ({ owner: person.account, name: person.old, proven: '' }));
  matchPlayers(bars, players).forEach((account, index) => {
    assert.equal(account, bars[index].owner === '1' ? '' : bars[index].owner);
  });
});

property('I07: a name that differs in case stays blank while one of the twelve is absent or unnamed', 500, (random) => {
  const people = Array.from({ length: 12 }, (_, index) => ({ account: String(index + 1), name: `name${index}` }));
  const players = people.map((person) => ({ ...person }));
  const bars = people.map((person) => ({ name: person.name, proven: '' }));
  bars[0].name = 'NAME0';
  const list = random.pick([players, bars]);
  if (random.bool()) list.pop();
  else list[11].name = '';
  assert.equal(matchPlayers(bars, players)[0], '');
});

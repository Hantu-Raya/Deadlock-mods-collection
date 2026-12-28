'use strict';
const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const MODULES = ['core', 'bridge', 'totals'];
const HEROES = ['atlas', 'bebop', 'ghost', 'haze', 'kelvin', 'wraith'];
const STATS = [
  ['left', 'GamesPlayedContainer', 0], ['left', 'GamesWonContainer', 1], ['left', 'LastHitsContainer', 4], ['left', 'DeniesContainer', 5],
  ['right', 'Kills', 2], ['right', 'Assists', 3], ['right', 'Networth', 6], ['right', 'PlayerDmg', 7], ['right', 'ObjectiveDmg', 8],
  ['right', 'Healing', -1],
];
const FILLED = 'ShowRankBarebonesTotalFilled';
const COUNTED = 'ShowRankBarebonesHeroCounted';
const SORTED = 'ShowRankBarebonesHeroesSorted';

const label = (id, text, classes) => new Panel('Label', { id, text, classes });
const encode = (heroes) => Object.keys(heroes).map((hero) => [hero, ...heroes[hero].map((value) => value.toString(36))].join('.')).join(',');
const grouped = (value) => String(value).replace(/\B(?=(\d{3})+$)/g, ',');

function setup(game = createGame({ modules: MODULES })) {
  const root = game.window('CitadelProfilePage', 'Profile');
  const list = root.add(new Panel('Panel', { id: 'HeroList' }));
  const row = (name, ...classes) => {
    const panel = list.add(new Panel('Panel', { classes: ['heroRow', ...classes] }));
    panel.add(label('', name, ['heroRowName']));
    panel.add(new Panel('Panel', { id: 'ShowRankBarebonesHeroBar' }));
    return panel;
  };
  const rows = { all: row('All Heroes', 'AllHeroesRow') };
  HEROES.forEach((hero) => { rows[hero] = row(`name of ${hero}`, `hero_${hero}`); });
  const section = root.add(new Panel('Panel', { id: 'StatsTitle' })).add(label('', 'All Heroes', ['statSectionName']));
  const sides = { left: root.add(new Panel('Panel', { id: 'StatsLeft' })), right: root.add(new Panel('Panel', { id: 'StatsRight' })) };
  const tiles = STATS.map(([side, name, column]) => {
    const panel = sides[side].add(new Panel('Panel', side === 'left' ? { id: name } : { classes: [name] }));
    const stock = panel.add(label('Stock', `stock ${name}`));
    return { panel, stock, own: panel.add(label('ShowRankBarebonesTotal', '')), column, name };
  });
  const commends = sides.left.add(new Panel('Panel', { id: 'CommendsContainer' }));
  const note = sides.left.add(label('ShowRankBarebonesTotalsNote', ''));
  const chart = sides.left.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesTotalsChart' }));
  const t = { game, root, list, rows, section, tiles, commends, note, chart, result: '' };
  t.page = { account: '', statsState: 'loading', historyState: 'loading', visible: false };
  t.look = () => { t.result = t.totals.update(t.page); };
  t.totals = game.scope(root).createTotals(root, () => t.look());
  t.requests = () => chart.urls.filter((url) => url.includes('hero-totals.html')).map((url) => new URL(url).searchParams);
  t.answer = (query, body) => chart.title(`DLHEROT1:${JSON.stringify({ v: 1, request: query.get('request'), kind: 'ready', ...body })}`);
  t.choose = (hero) => { section.text = hero === 'all' ? 'All Heroes' : `name of ${hero}`; t.look(); };
  t.visit = (page) => { t.page = { account: '7', statsState: 'empty', historyState: 'failed', visible: true, ...page }; t.look(); };
  return t;
}

function randomHeroes(random, account) {
  const heroes = {};
  for (const hero of random.shuffle(HEROES).slice(0, 1 + random.int(HEROES.length))) {
    const games = random.int(5) * 10;
    heroes[hero] = [games, ...Array.from({ length: 8 }, () => account * 1000 + random.int(1000))];
  }
  return heroes;
}

const sumOf = (heroes, column) => Object.values(heroes).reduce((sum, row) => sum + row[column], 0);
const healingOf = (account, hero) => account * 100000 + HEROES.indexOf(hero) + 1;

function checkScreen(t, records) {
  t.tiles.forEach((tile) => assert.equal(tile.stock.text, `stock ${tile.name}`));
  const filled = t.tiles.filter((tile) => tile.panel.classes.has(FILLED));
  const counted = Object.keys(t.rows).filter((hero) => t.rows[hero].classes.has(COUNTED));
  if (t.page.statsState !== 'empty' || !records) {
    assert.deepEqual([filled.length, counted.length, t.list.classes.has(SORTED), t.note.text, t.commends.classes.size], [0, 0, false, '', 0]);
    return;
  }
  assert.deepEqual(counted.sort(), Object.keys(records).sort());
  const most = Math.max(1, ...Object.values(records).map((row) => row[0]));
  counted.forEach((hero) => {
    const width = t.rows[hero].FindChildTraverse('ShowRankBarebonesHeroBar').style.width;
    assert.equal(width, `${Math.max(1, Math.round(records[hero][0] / most * 100))}%`);
  });
  const games = (hero) => (records[hero] ? records[hero][0] : 0);
  const order = HEROES.slice().sort((a, b) => games(b) - games(a) || HEROES.indexOf(a) - HEROES.indexOf(b));
  assert.deepEqual(order.map((hero) => t.rows[hero].style.position), order.map((hero, place) => `0px ${52 + place * 48}px 0px`));
  const hero = t.section.text === 'All Heroes' ? 'all' : HEROES.find((name) => t.section.text === `name of ${name}`);
  if (hero !== 'all' && !records[hero]) {
    assert.equal(filled.length, 0);
    return;
  }
  assert.equal(filled.length, t.tiles.length);
  t.tiles.forEach((tile) => {
    if (tile.column < 0) {
      assert.ok(['...', '-', grouped(healingOf(Number(t.page.account), hero))].includes(tile.own.text), tile.own.text);
    } else {
      assert.equal(tile.own.text, grouped(hero === 'all' ? sumOf(records, tile.column) : records[hero][tile.column]), tile.name);
    }
  });
}

property('P06 P08: numbers, bars and order belong to the shown account and chosen hero, and stock texts stay', 600, (random) => {
  const t = setup();
  const records = {};
  const delivered = new Set();
  for (let step = 0; step < 60; step += 1) {
    const action = random.pick(['visit', 'state', 'choose', 'answer', 'answer', 'answer', 'stale', 'wait', 'look', 'rewrite']);
    const requests = t.requests();
    if (action === 'visit') {
      const account = random.pick(['1', '2', '3', '']);
      if (account !== t.page.account) delivered.clear();
      t.visit({ account, statsState: random.pick(['loading', 'empty', 'empty', 'ready']), historyState: random.pick(['loading', 'failed', 'ready']) });
    } else if (action === 'state') {
      t.visit({ ...t.page, statsState: random.pick(['loading', 'empty', 'ready']) });
    } else if (action === 'choose') {
      t.choose(random.pick(['all', ...HEROES]));
    } else if ((action === 'answer' && requests.length) || (action === 'stale' && requests.length > 1)) {
      const query = action === 'answer' ? requests[requests.length - 1] : random.pick(requests.slice(0, -1));
      const account = Number(query.get('account_id'));
      const hero = query.get('hero');
      const fresh = action === 'answer' && String(account) === t.page.account;
      if (hero) {
        t.answer(query, { hero, healing: healingOf(account, hero) });
      } else {
        const heroes = randomHeroes(random, account);
        const before = t.result;
        t.answer(query, { heroes: encode(heroes) });
        if (fresh && before !== 'filled' && t.result === 'filled') {
          records[account] = heroes;
          delivered.add(account);
        }
      }
    } else if (action === 'wait') {
      t.game.advance(random.pick([0.1, 5, 30]));
    } else if (action === 'rewrite') {
      // Deadlock puts the rows back in its own order, and the mod looks again.
      HEROES.forEach((hero, place) => { t.rows[hero].style.position = `0px ${52 + place * 48}px 0px`; });
      t.look();
    } else {
      t.look();
    }
    const account = Number(t.page.account);
    checkScreen(t, delivered.has(account) ? records[account] : null);
  }
  t.game.advance(120);
  assert.equal(t.game.pending(), 0);
});

property('totals ask once per visit, only for a player without stock stats and after the match history', 300, (random) => {
  const t = setup();
  t.visit({ statsState: random.pick(['loading', 'ready']), historyState: 'ready' });
  t.visit({ statsState: 'empty', historyState: 'loading' });
  assert.equal(t.requests().length, 0);
  t.visit({ historyState: random.pick(['ready', 'failed']) });
  t.look();
  assert.deepEqual(t.requests().map((query) => query.get('account_id')), ['7']);
  assert.equal(t.result, 'waiting');
});

property('a failed or unusable list reports none and shows nothing; a failed healing shows a dash', 300, (random) => {
  const t = setup();
  const records = randomHeroes(random, 7);
  t.visit();
  const failure = random.pick(['timeout', 'error', 'empty', 'broken', 'healing']);
  if (failure === 'healing') {
    t.answer(t.requests()[0], { heroes: encode(records) });
    const healing = t.tiles[t.tiles.length - 1].own;
    assert.equal(healing.text, '...');
    if (random.bool()) t.game.advance(60);
    else t.answer(t.requests()[1], random.pick([{ kind: 'error' }, { hero: 'atlas', healing: 5 }, { hero: 'all', healing: -1 }, { hero: 'all' }]));
    assert.equal(healing.text, '-');
    assert.equal(t.result, 'filled');
  } else {
    if (failure === 'timeout') t.game.advance(60);
    else t.answer(t.requests()[0], { error: { kind: 'error' }, empty: { heroes: '' }, broken: { heroes: `${encode(records)},atlas.1` } }[failure]);
    assert.equal(t.result, 'none');
    checkScreen(t, null);
  }
  t.game.advance(120);
  assert.equal(t.game.pending(), 0);
});

property('encoded totals parse back to the same numbers and their sum', 500, (random) => {
  const t = setup();
  const scope = t.game.scope(t.root);
  const heroes = {};
  for (const hero of random.shuffle(HEROES).slice(0, 1 + random.int(HEROES.length))) {
    heroes[hero] = Array.from({ length: 9 }, () => random.int(random.pick([2, 1000, 1e9])));
  }
  const parsed = scope.parseHeroTotals(encode(heroes));
  assert.deepEqual(Object.keys(parsed).sort(), ['all', ...Object.keys(heroes)].sort());
  Object.keys(heroes).forEach((hero) => assert.deepEqual(Array.from(parsed[hero]), heroes[hero]));
  assert.deepEqual(Array.from(parsed.all), Array.from({ length: 9 }, (unused, column) => sumOf(heroes, column)));
});

property('hostile hero lists never throw and never show a number', 600, (random) => {
  const t = setup();
  const numbers = '1.2.3.4.5.6.7.8.9';
  const hostile = random.pick([
    null, 5, {}, ['atlas'], 'atlas', `atlas.${numbers}.1`, `all.${numbers}`, `Atlas.${numbers}`, `9x.${numbers}`,
    `__proto__.${numbers}`, 'atlas.1.2.3.4.5.6.7.8.-9', 'atlas.1.2.3.4.5.6.7.8.zzzzzzzzzz', 'atlas.1.2.3.4.5.6.7.8.',
    `atlas.${numbers},`, `bebop.${numbers},atlas.1`, `atlas.${numbers}`.padEnd(3000, ','),
  ]);
  t.visit();
  t.answer(t.requests()[0], { heroes: hostile });
  checkScreen(t, null);
  t.choose('atlas');
  checkScreen(t, null);
});

property('a hero listed twice rejects the list, because its total would count both rows', 1, () => {
  const t = setup();
  const { parseHeroTotals } = t.game.scope(t.root);
  assert.equal(parseHeroTotals('atlas.1.2.3.4.5.6.7.8.9,bebop.1.1.1.1.1.1.1.1.1,atlas.1.2.3.4.5.6.7.8.9'), null);
});

property('without its page the totals report none at once, and stay silent', 1, () => {
  const game = createGame({ modules: MODULES });
  const root = game.window();
  const totals = game.scope(root).createTotals(root, () => {});
  for (const account of ['5', '6', '']) {
    const state = totals.update({ account, statsState: 'empty', historyState: 'ready' });
    assert.equal(state, account ? 'none' : 'waiting');
  }
  assert.equal(game.pending(), 0);
});

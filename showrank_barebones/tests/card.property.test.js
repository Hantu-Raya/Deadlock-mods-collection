'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const MODULES = ['core', 'rank', 'bridge', 'totals', 'card'];
const HOSTS = ['CitadelTooltipProfileCard', 'CitadelContextMenuPlayer', 'Panel'];
const imageUrl = (account) => `https://api.deadlock-api.com/v1/players/${account}/rank/image?format=webp`;
const totalsOf = (account) => ({ favorite: 1 + (account % 60), matches: 1 + (account % 900000), kills: account % 700 });
const rankFor = (account) => ({ rank: 1 + (account % 11), subRank: 1 + (account % 6) });

let clock = 0;
function check(name, runs, body) {
  property(name, runs, (random) => {
    const now = Date.now;
    Date.now = () => clock;
    try {
      body(random, createGame({ modules: MODULES }));
    } finally {
      Date.now = now;
    }
  });
}

function setup(game, { host = 'CitadelTooltipProfileCard', known = () => false } = {}) {
  const window = game.window();
  window.ShowRankBarebonesMatch = { rankOf: (account) => (known(account) ? rankFor(Number(account)) : null) };
  const label = new Panel('Label', { id: 'ShowRankBarebonesAccount' });
  const context = new Panel('Label', { id: 'ProfileStatsCommunityContextAccount' });
  const image = new Panel('Image', { id: 'ShowRankBarebonesRankImage' });
  const badge = new Panel('CitadelRankedBadgeMini');
  const box = new Panel('Panel', { id: 'ShowRankBarebonesRankImageBadge', children: [badge] });
  const hero = new Panel('CitadelHeroImage', { id: 'ShowRankBarebonesCardHero' });
  const matches = new Panel('Label', { id: 'ShowRankBarebonesCardMatches' });
  const kills = new Panel('Label', { id: 'ShowRankBarebonesCardKills' });
  const row = new Panel('Panel', { id: 'ShowRankBarebonesCardStats', children: [hero, matches, kills] });
  image.visible = false;
  box.visible = false;
  const card = new Panel('CitadelProfileCard', { children: [label, context, image, box, row] });
  const tooltip = window.add(new Panel(host));
  tooltip.add(card);
  game.run(card);

  const view = {
    game, window, card, tooltip, label, context, image, badge, row,
    wait(seconds) {
      for (let left = seconds; left > 1e-9; left -= 0.05) {
        clock += Math.min(left, 0.05) * 1000;
        game.advance(Math.min(left, 0.05));
      }
    },
    waiting: () => card.BHasClass('ShowRankBarebonesCardStatsWaiting'),
    touch() {
      label.SetHasClass('Touched', !label.BHasClass('Touched'));
    },
    name(account) {
      label.text = account;
      context.text = account;
      view.touch();
    },
    visible(on) {
      tooltip.SetHasClass('TooltipVisible', on);
    },
    chart: () => card.FindChildTraverse('ShowRankBarebonesCardChart'),
    requests: () => (view.chart() ? view.chart().urls.filter((url) => url !== 'about:blank') : []),
    images: () => image.images.filter(Boolean),
    answer(url, kind = 'ready') {
      const query = new URL(url).searchParams;
      const totals = totalsOf(Number(query.get('account_id')));
      view.chart().title(`DLHEROT1:${JSON.stringify({
        v: 1, request: query.get('request'), kind, favorite: totals.favorite,
        heroes: `hero_a.${totals.matches.toString(36)}.0.${totals.kills.toString(36)}.0.0.0.0.0.0`,
      })}`);
    },
    rank() {
      const shown = [];
      if (box.visible) shown.push(`badge ${badge.rank}.${badge.subRank}`);
      if (image.visible) shown.push(image.images[image.images.length - 1]);
      return shown;
    },
    stats() {
      if (!card.BHasClass('ShowRankBarebonesCardStatsOn')) return null;
      return {
        favorite: hero.heroid,
        dialog: Number(row.dialog.showrank_hero_id),
        matches: Number(matches.text.replace(/,/g, '')),
        kills: Number(kills.text.replace(/,/g, '')),
      };
    },
  };
  view.wait(0.1);
  return view;
}

const ownRank = (account, known) => {
  const rank = rankFor(Number(account));
  return known(account) ? [`badge ${rank.rank}.${rank.subRank}`] : [imageUrl(account)];
};
const ownStats = (account) => {
  const totals = totalsOf(Number(account));
  return { favorite: totals.favorite, dialog: totals.favorite, matches: totals.matches, kills: totals.kills };
};

check('B33 B34 P05: rank and stats on a visible card belong to the shown name or are empty', 300, (random, game) => {
  const accounts = [random.account(), random.account(), random.account(), ''];
  const ranked = new Set(accounts.filter((account) => account && random.bool(0.4)));
  const known = (account) => ranked.has(account);
  const host = random.pick(HOSTS);
  const view = setup(game, { host, known });
  const tooltip = host === 'CitadelTooltipProfileCard';
  let account = '';
  let visible = !tooltip;
  for (let step = 0; step < 60; step += 1) {
    const move = random.int(9);
    if (move < 2) view.name((account = random.pick(accounts)));
    else if (move === 2 && tooltip) view.visible((visible = !visible));
    else if (move === 3) view.card.SetHasClass('StatsActive', random.bool(0.3));
    else if (move === 4) view.card.SetHasClass('Loading', random.bool(0.3));
    else if (move === 5 && view.requests().length) view.answer(random.pick(view.requests()), random.pick(['ready', 'ready', 'error']));
    else if (move === 6) view.touch();
    view.wait(random.pick([0.1, 0.2, 0.35, 0.5, 2, 70]));
    assert.equal(view.card.BHasClass('ShowRankBarebonesCardHidden'), !visible);
    if (!visible) continue;
    if (view.rank().length) assert.deepEqual(view.rank(), ownRank(account, known));
    if (view.stats()) {
      assert.deepEqual(view.stats(), ownStats(account));
      assert.ok(!view.card.BHasClass('StatsActive'));
    }
    if (view.waiting()) {
      assert.ok(account && host !== 'Panel', 'the husk waits for nobody');
      assert.equal(view.stats(), null);
      assert.ok(!view.card.BHasClass('StatsActive') && !view.card.BHasClass('Loading'));
    }
  }
  view.card.RemoveClass('StatsActive');
  view.card.RemoveClass('Loading');
  view.visible(true);
  view.wait(100);
  account = accounts[0];
  view.name(account);
  view.wait(1);
  if (view.requests().length && !view.stats()) view.answer(view.requests()[view.requests().length - 1]);
  view.wait(0.2);
  assert.deepEqual(view.rank(), ownRank(account, known));
  assert.deepEqual(view.stats(), host === 'Panel' ? null : ownStats(account));
  assert.ok(!view.waiting());
  view.wait(100);
  assert.equal(game.pending(), 0);
});

check('the husk shows at once on a name and stays until its stats, an error or the time limit', 200, (random, game) => {
  const view = setup(game, { host: random.pick(HOSTS.slice(0, 2)) });
  const account = random.account();
  view.visible(true);
  view.name(account);
  view.wait(0.1);
  assert.ok(view.waiting());
  assert.equal(view.chart(), null);
  view.wait(1 + random.int(20));
  assert.ok(view.waiting());
  const end = random.pick(['ready', 'error', 'empty', 'silent']);
  if (end === 'silent') view.wait(26);
  else view.answer(view.requests()[0], end);
  view.wait(0.1);
  assert.ok(!view.waiting());
  assert.deepEqual(view.stats(), end === 'ready' ? ownStats(account) : null);
  view.name(end === 'ready' || end === 'empty' ? '' : random.account());
  view.wait(0.1);
  assert.ok(!view.waiting(), 'no husk without a name or while requests are paused');
  view.name(account);
  view.wait(0.1);
  assert.equal(view.waiting(), end === 'ready', 'a known player without stats gets no husk');
  view.wait(1);
  assert.ok(!view.waiting());
  assert.equal(view.requests().length, 1);
});

check('the husk gives way to the stock loading and stock stats', 50, (random, game) => {
  const view = setup(game);
  view.visible(true);
  view.card.AddClass('Loading');
  view.name(random.account());
  view.wait(1);
  assert.ok(!view.waiting());
  view.card.RemoveClass('Loading');
  view.wait(0.1);
  assert.ok(view.waiting());
  view.card.AddClass('StatsActive');
  view.wait(0.1);
  assert.ok(!view.waiting());
});

check('B35: names passed faster than 0.3 s cause no request', 200, (random, game) => {
  const view = setup(game);
  view.visible(true);
  for (let step = 0; step < 40; step += 1) {
    if (random.bool(0.2)) view.visible(random.bool(0.6));
    view.name(random.bool(0.1) ? '' : random.account());
    view.wait(random.pick([0.02, 0.1, 0.2, 0.29]));
  }
  view.visible(false);
  view.wait(100);
  assert.deepEqual(view.images(), []);
  assert.equal(view.chart(), null);
  assert.equal(game.pending(), 0);
});

check('B35: a player seen before causes no stats request, a player ranked by the match no rank request', 100, (random, game) => {
  const accounts = [random.account(), random.account()];
  const view = setup(game, { known: (account) => account === accounts[1] });
  view.visible(true);
  for (const account of accounts) {
    view.name(account);
    view.wait(1);
    view.answer(view.requests()[view.requests().length - 1]);
    view.wait(0.1);
  }
  assert.deepEqual(view.images(), [imageUrl(accounts[0])]);
  for (let step = 0; step < 10; step += 1) {
    const account = random.pick(accounts);
    view.name(account);
    view.visible(random.bool(0.8));
    view.wait(0.7);
  }
  view.visible(true);
  view.name(accounts[0]);
  view.wait(0.7);
  assert.equal(view.requests().length, 2);
  assert.deepEqual(view.stats(), ownStats(accounts[0]));
});

check('B35: the stats of the last 60 players are kept for the window', 5, (random, game) => {
  const view = setup(game);
  view.visible(true);
  const visit = (account) => {
    const before = view.requests().length;
    view.name(account);
    view.wait(0.7);
    if (view.requests().length === before) return false;
    view.answer(view.requests()[before]);
    view.wait(0.1);
    return true;
  };
  const accounts = [...Array(61).keys()].map((index) => String(1000 + index));
  accounts.forEach((account) => assert.ok(visit(account)));
  assert.ok(!visit(accounts[1 + random.int(60)]));
  assert.ok(visit(accounts[0]));
});

check('B35: after an error or a silent page no stats are asked for 60 s and nothing waits', 100, (random, game) => {
  const view = setup(game);
  view.visible(true);
  view.name(random.account());
  view.wait(1);
  if (random.bool()) view.answer(view.requests()[0], 'error');
  else view.wait(26);
  view.wait(27);
  assert.equal(game.pending(), 0);
  const early = random.account();
  view.name(early);
  view.wait(1 + random.int(30));
  assert.equal(view.requests().length, 1);
  assert.equal(view.stats(), null);
  view.wait(40);
  assert.equal(game.pending(), 0);
  view.touch();
  view.wait(0.2);
  assert.equal(view.requests().length, 2);
});

check('a card outside a tooltip or a player menu shows the rank and asks for no stats', 100, (random, game) => {
  const view = setup(game, { host: 'Panel' });
  for (let step = 0; step < 5; step += 1) {
    const account = random.account();
    view.name(account);
    view.wait(1);
    assert.deepEqual(view.rank(), [imageUrl(account)]);
    assert.equal(view.stats(), null);
  }
  assert.equal(view.chart(), null);
});

check('B33: a menu card shows the rank at once', 100, (random, game) => {
  const view = setup(game, { host: 'CitadelContextMenuPlayer' });
  const account = random.account();
  view.name(account);
  view.wait(0.1);
  assert.deepEqual(view.rank(), [imageUrl(account)]);
});

check('P05: accounts that disagree show nothing and no button acts on them', 100, (random, game) => {
  const view = setup(game, { host: 'CitadelContextMenuPlayer' });
  const account = random.account();
  view.name(account);
  view.wait(1);
  const press = () => {
    game.dispatched.length = 0;
    view.card.ShowRankBarebonesOpenStatlocker();
    view.card.ShowRankBarebonesOpenPlayerProfile();
    view.card.ShowRankBarebonesCopyAccount();
    return game.dispatched.map(({ name, args }) => [name, ...args]);
  };
  assert.deepEqual(press(), [
    ['ExternalBrowserGoToURL', `https://statlocker.gg/profile/${account}/matches`],
    ['CitadelShowProfilePageForAccount', Number(account)],
    ['CopyStringToClipboard', account, account],
  ]);
  view.context.text = String((Number(account) % 4294967295) + 1);
  view.touch();
  view.wait(1);
  assert.deepEqual(view.rank(), []);
  assert.equal(view.stats(), null);
  assert.deepEqual(press(), []);
});

check('a scoreboard name opens the profile of the account its row has now; bots are no links', 200, (random, game) => {
  const names = Array.from({ length: 4 }, () => new Panel('CitadelUserName', { classes: ['ShowRankBarebonesScoreboardName'] }));
  const board = game.window().add(new Panel('CitadelPostGameScoreboardNew', { children: names }));
  game.run(board);
  const assign = () => names.forEach((name) => {
    name.accountid = random.bool(0.3) ? 0 : Number(random.account());
  });
  assign();
  board.ShowRankBarebonesScoreboardBind();
  names.forEach((name) => assert.equal(name.BHasClass('ShowRankBarebonesScoreboardLink'), name.accountid !== 0));
  assign();
  for (const name of names) {
    game.dispatched.length = 0;
    name.panelEvents.onactivate();
    assert.deepEqual(game.dispatched.map(({ args }) => args[0]), name.accountid ? [name.accountid] : []);
  }
});

check('a card without its stats row or hero image shows no stats and no spinner', 50, (random, game) => {
  const view = setup(game);
  random.pick([view.row, view.row.GetChild(0)]).remove();
  view.visible(true);
  view.name('5');
  view.wait(2);
  assert.equal(view.requests().length, 1);
  view.answer(view.requests()[0]);
  view.wait(1);
  assert.equal(view.waiting(), false);
  assert.equal(view.card.BHasClass('ShowRankBarebonesCardStatsOn'), false);
});

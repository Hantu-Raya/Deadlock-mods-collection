'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const ACCOUNTS = ['111', '222', '333'];
const SELECTED = 'ShowRankBarebonesRankHistorySelected';

function setup(absent = []) {
  const game = createGame({ modules: ['core', 'rank', 'bridge', 'history', 'profile', 'card'] });
  const root = game.window();
  const add = (parent, type, id, options = {}) => parent.add(new Panel(type, { id, ...options }));
  const stats = add(root, 'AsyncDataPanel', 'Stats', { classes: ['AsyncContents'] });
  const view = {
    game,
    root,
    stats,
    label: add(root, 'Label', 'ShowRankBarebonesProfilePageAccount'),
    image: add(add(root, 'Panel', 'RankHost'), 'Image', 'ShowRankBarebonesProfilePageRankImage'),
    history: add(root, 'AsyncDataPanel', 'History', { classes: ['AsyncMatchHistory'] }),
    games: add(stats, 'Panel', 'GamesPlayedContainer'),
    totals: 'none',
    page: null,
    matches: null,
    opened: [],
  };
  for (const name of ['Playstyle', 'RankHistory']) {
    const host = add(root, 'Panel', `ShowRankBarebones${name}`);
    view[name] = {
      host,
      chart: add(host, 'CitadelHTMLPanel', `ShowRankBarebones${name}Chart`),
      status: add(host, 'Label', `ShowRankBarebones${name}Status`),
      answered: '',
    };
  }
  view.groups = [1, 5, 10, 25].map((size) => add(root, 'Button', `ShowRankBarebonesRankHistoryGroup${size}`));
  view.on = add(root, 'Button', 'ShowRankBarebonesTopbarOn');
  view.off = add(root, 'Button', 'ShowRankBarebonesTopbarOff');
  view.settingsLabel = add(root, 'Label', 'ShowRankBarebonesSettingsLabel');
  view.settings = add(root, 'CitadelHTMLPanel', 'ShowRankBarebonesSettingsPage');

  const scope = game.scope(root);
  scope.createHistory = () => ({
    update(page, matches) {
      view.page = page;
      view.matches = matches;
    },
  });
  scope.createTotals = () => ({ update: () => view.totals });
  root.ProfileStatsCommunityOpen = () => {
    view.opened.push(view.label.text);
    return true;
  };
  absent.forEach((id) => root.FindChildTraverse(id).remove());
  scope.installProfile(root);
  view.look = () => game.advance(0.06);
  view.look();
  return view;
}

const last = (panel) => panel.urls[panel.urls.length - 1] || 'about:blank';
const isOpen = (panel) => last(panel) !== 'about:blank';
const param = (url, name) => (new RegExp(`[?&]${name}=([^&]*)`).exec(url) || [])[1];
const query = (url) => url.replace(/request=[^&]*/, '');
const sends = (panel) => panel.urls.filter((url) => url !== 'about:blank').length;

function setState(panel, state) {
  panel.SetHasClass('AsyncSuccessState', state === 'success');
  panel.SetHasClass('AsyncFailureState', state === 'failure');
}
function open(view, account) {
  view.label.text = account;
  view.root.AddClass('PageVisible');
  view.label.SetHasClass('changed', !view.label.BHasClass('changed'));
  view.game.fire('CitadelShowProfilePage');
}
const hide = (view) => view.root.RemoveClass('PageVisible');

const PREFIX = { 'rank-history.html': 'DLRANKH1:', 'playstyle.html': 'DLPLAY1:', 'settings.html': 'DLSET1:' };
function answer(panel, url, body) {
  const page = /\/([^/?]+)\?/.exec(url)[1];
  panel.title(PREFIX[page] + JSON.stringify({ v: 1, request: param(url, 'request'), ...body }));
}
const actions = {
  open: (view, random) => open(view, random.pick(ACCOUNTS)),
  openFresh: (view, random) => {
    open(view, random.pick(ACCOUNTS));
    setState(view.history, 'loading');
    setState(view.stats, 'loading');
  },
  history: (view, random) => setState(view.history, random.pick(['loading', 'success', 'failure'])),
  stats: (view, random) => {
    view.games.SetHasClass('isZeroValue', random.bool());
    setState(view.stats, random.pick(['loading', 'success', 'success']));
  },
  answer: (view, random) => {
    const chart = random.pick([view.RankHistory, view.Playstyle]);
    const requests = chart.chart.urls.filter((url) => url !== 'about:blank');
    if (!requests.length) return;
    const url = random.bool(0.6) ? requests[requests.length - 1] : random.pick(requests);
    const kind = random.pick(['ready', 'ready', 'empty', 'error', 'progress']);
    const account = Number(param(url, 'account_id'));
    const matches = random.bool(0.7) ? [[account, 1, 1, 1, 1, 1, 1]] : [];
    answer(chart.chart, url, kind === 'progress' || kind === 'ready' ? { kind, matches } : { kind });
    if (url === last(chart.chart) && kind !== 'progress') chart.answered = url;
  },
  signal: (view, random) => view.game.fire('CitadelMatchHistoryUpdated', Number(random.pick(ACCOUNTS))),
  tabOn: (view) => view.root.ShowRankBarebonesRankHistoryOn(),
  tabOff: (view) => view.root.ShowRankBarebonesRankHistoryOff(),
  group: (view, random) => view.root.ShowRankBarebonesRankHistoryGroup(random.pick([1, 5, 10, 25])),
  hero: (view) => view.stats.SetHasClass('heroChosen', !view.stats.BHasClass('heroChosen')),
  hover: (view) => view.root.ShowRankBarebonesRefresh(),
  hide,
  wait: (view, random) => view.game.advance(random.pick([0.5, 2.5, 30])),
};

property('P01 P02 P03 B06: nothing of another player is visible after any look', 600, (random) => {
  const view = setup();
  for (let step = 0; step < 60; step += 1) {
    actions[random.pick(Object.keys(actions))](view, random);
    view.look();
    const shown = view.root.BHasClass('PageVisible') ? view.label.text : '';
    for (const { host, chart, status, answered } of [view.RankHistory, view.Playstyle]) {
      if (isOpen(chart)) assert.equal(param(last(chart), 'account_id'), shown, 'chart of another player');
      if (host.BHasClass('ShowRankBarebonesChartLoaded')) assert.equal(answered, last(chart), 'old chart shown as loaded');
      if (!shown) assert.equal(status.text, '');
    }
    assert.equal(isOpen(view.Playstyle.chart) || view.Playstyle.status.text !== '', !!shown);
    if (view.image.visible && view.image.images.length) {
      assert.ok(view.image.images[view.image.images.length - 1].includes(`/${shown}/`), 'badge of another player');
    }
    assert.equal(view.image.visible, !!shown);
    assert.equal(view.page.account, shown);
    for (const row of view.matches.rows) assert.equal(String(row[0]), shown, 'match row of another player');
    if (!shown) {
      for (const name of ['Fallback', 'On']) assert.ok(!view.root.BHasClass(`ShowRankBarebonesRankHistory${name}`));
      assert.ok(!view.root.BHasClass('ShowRankBarebonesMatchesOn'));
      assert.ok(!view.root.BHasClass('ShowRankBarebonesHistoryPending'));
      assert.ok(!isOpen(view.settings));
    }
  }
  view.game.advance(100);
  assert.equal(view.game.pending(), 0);
});

property('P19: after quiet, looks alone never send a request again', 300, (random) => {
  const view = setup();
  for (let step = 0; step < 40; step += 1) {
    actions[random.pick(Object.keys(actions))](view, random);
    if (random.bool()) view.look();
  }
  view.game.advance(100);
  const panels = [view.RankHistory.chart, view.Playstyle.chart, view.settings];
  const sent = panels.map(sends);
  for (let step = 0; step < 10; step += 1) {
    random.pick([actions.hover, actions.hero, actions.signal])(view, random);
    view.game.advance(random.pick([0.06, 30]));
  }
  assert.deepEqual(panels.map(sends), sent);
  assert.equal(view.game.pending(), 0);
});

property('P19: one look sends one request per chart, and only for a new account or view', 300, (random) => {
  const view = setup();
  const panels = [view.RankHistory.chart, view.Playstyle.chart];
  const previous = ['', ''];
  for (let step = 0; step < 60; step += 1) {
    actions[random.pick(Object.keys(actions).filter((name) => name !== 'wait'))](view, random);
    view.look();
    panels.forEach((panel, index) => {
      const url = last(panel);
      const current = url === 'about:blank' ? '' : url;
      if (current && previous[index] && current !== previous[index]) assert.notEqual(query(current), query(previous[index]));
      previous[index] = current;
    });
  }
});

property('P09 P10: the comparison opens once per visit exactly when the shown player has empty stats', 600, (random) => {
  const view = setup();
  let account = '';
  let calls = 0;
  let mayBeOld = false;
  let empty = null;
  let elapsed = 0;
  let since = 0;
  const advance = view.game.advance;
  view.game.advance = (seconds) => {
    elapsed += seconds;
    advance(seconds);
  };
  const names = ['open', 'openFresh', 'stats', 'stats', 'hide', 'hover', 'wait', 'history'];
  let previous = '';
  for (let step = 0; step < 50; step += 1) {
    const before = view.opened.length;
    const name = random.pick(names);
    const statsBefore = view.stats.BHasClass('AsyncSuccessState');
    actions[name](view, random);
    view.look();
    const shown = view.root.BHasClass('PageVisible') ? view.label.text : '';
    const filled = view.stats.BHasClass('AsyncSuccessState');
    if (shown !== account) {
      account = shown;
      calls = 0;
      empty = null;
      since = elapsed;
      if (shown) {
        mayBeOld = filled && statsBefore && !!previous && previous !== shown;
        previous = shown;
      }
    }
    if (!filled || elapsed - since > 2.1) mayBeOld = false;
    if (empty === null && shown && filled && !mayBeOld) empty = view.games.BHasClass('isZeroValue');
    const fresh = view.opened.slice(before);
    calls += fresh.length;
    for (const opened of fresh) {
      assert.equal(opened, shown);
      assert.ok(empty !== false, 'opened although the player has stats');
    }
    assert.ok(calls <= 1, 'opened twice in one visit');
    if (empty === null && fresh.length) empty = true;
    if (empty === null && shown && filled && !mayBeOld) empty = view.games.BHasClass('isZeroValue');
    if (shown && empty) {
      view.game.advance(3);
      calls += view.opened.length - before - fresh.length;
      assert.equal(calls, 1, 'empty stats without the comparison');
    }
  }
});

property('L1: a hero without matches does not turn a player with stats into one without', 100, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.stats, 'success');
  view.look();
  for (let step = 0; step < 10; step += 1) {
    view.games.SetHasClass('isZeroValue', random.bool(0.7));
    setState(view.stats, random.pick(['loading', 'success']));
    view.look();
    assert.equal(view.page.statsState, 'ready');
  }
  assert.deepEqual(view.opened, []);
  open(view, '222');
  setState(view.stats, 'loading');
  view.look();
  view.games.AddClass('isZeroValue');
  setState(view.stats, 'success');
  view.look();
  assert.equal(view.page.statsState, 'empty');
});

property('L2 L3: a match list that is missing or wrong anywhere is a failed list and the chart takes over', 300, (random) => {
  const view = setup();
  open(view, '111');
  view.look();
  setState(view.history, 'failure');
  view.look();
  const chart = view.RankHistory.chart;
  const good = [111, 1, 1, 1, 1, 1, 1];
  const wrong = random.pick([
    undefined,
    'rows',
    Array.from({ length: 10 }, () => good),
    [good, [111, 1, 1]],
    [good, [0, 1, 1, 1, 1, 1, 1]],
    [[111, 1, 1, 1, 1, 9, 1]],
    [[111, 1, 1.5, 1, 1, 1, 1]],
  ]);
  const early = random.bool();
  if (early) answer(chart, last(chart), { kind: 'progress', matches: [good] });
  if (random.bool()) answer(chart, last(chart), { kind: 'progress', matches: wrong });
  view.look();
  assert.deepEqual(view.matches.rows, early ? [good] : []);
  answer(chart, last(chart), { kind: random.pick(['ready', 'empty']), matches: wrong });
  view.look();
  assert.equal(view.matches.state, 'failed');
  assert.deepEqual(view.matches.rows, early ? [good] : []);
  assert.equal(view.root.BHasClass('ShowRankBarebonesMatchesOn'), early);
  assert.equal(view.root.BHasClass('ShowRankBarebonesRankHistoryOn'), !early);
});

property('every new account wakes whoever watches the page, though only texts change', 100, (random) => {
  const view = setup();
  open(view, '111');
  view.look();
  let heard = 0;
  (view.root.handlers.StyleClassesChanged ||= []).push(() => { heard += 1; });
  let shown = '111';
  for (let step = 0; step < 10; step += 1) {
    const next = random.pick(ACCOUNTS.filter((account) => account !== shown));
    const before = heard;
    view.label.text = next;
    view.game.fire('CitadelShowProfilePage');
    view.look();
    assert.ok(heard > before);
    shown = next;
  }
});

property('P20: a group button keeps the chart when the player has no matches', 100, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.history, 'failure');
  view.look();
  const chart = view.RankHistory.chart;
  answer(chart, last(chart), { kind: 'ready', matches: [] });
  view.look();
  for (let step = 0; step < 10; step += 1) {
    view.root.ShowRankBarebonesRankHistoryGroup(random.pick([1, 5, 10, 25]));
    assert.ok(view.root.BHasClass('ShowRankBarebonesRankHistoryOn'));
    assert.ok(!view.root.BHasClass('ShowRankBarebonesMatchesOn'));
    if (random.bool()) answer(chart, last(chart), { kind: 'ready', matches: [] });
    view.look();
  }
});

property('P07: stats left by the previous player are not read for 2 seconds', 100, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.stats, 'success');
  view.look();
  view.games.AddClass('isZeroValue');
  view.look();
  view.opened.length = 0;
  open(view, '222');
  view.game.advance(random.pick([0.06, 0.5, 1.9]));
  assert.deepEqual(view.opened, []);
  assert.equal(view.page.statsState, 'loading');
  view.game.advance(2.2);
  assert.deepEqual(view.opened, ['222']);
});

property('P09: no comparison opens while our totals fill or are still asked for', 100, (random) => {
  const view = setup();
  view.totals = random.pick(['waiting', 'filled']);
  open(view, '111');
  view.games.AddClass('isZeroValue');
  setState(view.stats, 'success');
  view.game.advance(30);
  assert.deepEqual(view.opened, []);
  view.totals = 'none';
  view.root.ShowRankBarebonesRefresh();
  view.look();
  assert.deepEqual(view.opened, ['111']);
});

property('P09: an open that is not accepted is tried a few times and then left alone', 50, (random) => {
  const view = setup();
  let tries = 0;
  const accept = 1 + random.int(10);
  view.root.ProfileStatsCommunityOpen = () => (tries += 1) >= accept;
  open(view, '111');
  view.games.AddClass('isZeroValue');
  setState(view.stats, 'success');
  view.game.advance(30);
  assert.equal(tries, Math.min(accept, 6));
  tries = 0;
  open(view, '222');
  view.game.advance(30);
  assert.equal(tries, Math.min(accept, 6));
  assert.equal(view.game.pending(), 0);
});

property('B06: the failure of the previous player is not believed until it moves, is confirmed or 2 seconds pass', 200, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.history, 'failure');
  view.look();
  open(view, '222');
  view.look();
  const failed = () => view.root.BHasClass('ShowRankBarebonesRankHistoryFallback');
  assert.ok(!failed());
  assert.ok(view.root.BHasClass('ShowRankBarebonesHistoryPending'));
  assert.equal(view.page.historyState, 'loading');
  const way = random.pick(['time', 'signal', 'moves', 'success']);
  if (way === 'time') view.game.advance(2);
  if (way === 'signal') view.game.fire('CitadelMatchHistoryUpdated', 222);
  if (way === 'moves' || way === 'success') {
    setState(view.history, 'loading');
    view.look();
    setState(view.history, way === 'moves' ? 'failure' : 'success');
  }
  view.game.advance(0.2);
  assert.equal(failed(), way !== 'success');
  assert.equal(view.page.historyState, way === 'success' ? 'ready' : 'failed');
});

property('P18: with failed history the rank chart carries the matches, and Retry asks again', 300, (random) => {
  const view = setup();
  open(view, '111');
  view.look();
  const chart = view.RankHistory.chart;
  const onTab = random.bool();
  if (onTab) {
    view.root.ShowRankBarebonesRankHistoryOn();
    if (random.bool()) answer(chart, last(chart), { kind: 'ready' });
  }
  setState(view.history, 'failure');
  view.look();
  assert.equal(param(last(chart), 'matches'), '9');
  assert.equal(view.matches.state, 'loading');

  const way = random.pick(['timeout', 'error', 'early timeout', 'ready', 'none']);
  const rows = [[111, 1, 1, 1, 1, 1, 1]];
  if (way === 'early timeout') {
    answer(chart, last(chart), { kind: 'progress', matches: rows });
    view.look();
    assert.equal(view.matches.state, 'getting');
    const asked = sends(chart);
    view.root.ShowRankBarebonesMatchesRetry();
    assert.equal(sends(chart), asked);
  }
  if (way === 'ready') answer(chart, last(chart), { kind: 'ready', matches: rows });
  if (way === 'none') answer(chart, last(chart), { kind: 'ready', matches: [] });
  if (way === 'error') answer(chart, last(chart), { kind: 'error' });
  view.game.advance(30);
  const failed = way === 'timeout' || way === 'error' || way === 'early timeout';
  assert.equal(view.matches.state, failed ? 'failed' : 'ready');
  assert.deepEqual(view.matches.rows, way === 'ready' || way === 'early timeout' ? rows : []);
  const chartTakesOver = onTab || way === 'none' || way === 'error';
  assert.equal(view.root.BHasClass('ShowRankBarebonesMatchesOn'), !chartTakesOver);
  assert.equal(view.root.BHasClass('ShowRankBarebonesRankHistoryOn') && chart.hittest, chartTakesOver);
  if (way === 'timeout') assert.equal(view.RankHistory.status.text, 'RANK HISTORY UNAVAILABLE');

  const before = sends(chart);
  view.root.ShowRankBarebonesMatchesRetry();
  view.root.ShowRankBarebonesMatchesRetry();
  assert.equal(sends(chart), before + 1);
  assert.equal(view.matches.state, 'loading');
  assert.equal(param(last(chart), 'account_id'), '111');
});

property('P18: a request for matches that shows nothing after 8 seconds is called slow', 300, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.history, 'failure');
  view.look();
  const chart = view.RankHistory.chart;
  if (random.bool()) {
    view.game.advance(random.pick([1, 7]));
    view.root.ShowRankBarebonesRankHistoryGroup(random.pick([1, 10, 25]));
  }
  const way = random.pick(['silent', 'bare progress', 'rows', 'answered', 'left']);
  if (way === 'bare progress') answer(chart, last(chart), { kind: 'progress' });
  if (way === 'rows') answer(chart, last(chart), { kind: 'progress', matches: [[111, 1, 1, 1, 1, 1, 1]] });
  if (way === 'answered') answer(chart, last(chart), { kind: 'ready', matches: [] });
  if (way === 'left') hide(view);
  view.look();
  view.game.advance(7.8);
  assert.notEqual(view.matches.state, 'slow');
  view.game.advance(0.4);
  const slow = way === 'silent' || way === 'bare progress';
  assert.equal(view.matches.state === 'slow', slow);
  if (!slow) return;
  const asked = sends(chart);
  view.root.ShowRankBarebonesMatchesRetry();
  assert.equal(sends(chart), asked);
  answer(chart, last(chart), { kind: 'progress', page: 2 });
  view.look();
  assert.equal(view.matches.state, 'getting');
  view.game.advance(30);
  assert.equal(view.matches.state, 'failed');
  view.root.ShowRankBarebonesMatchesRetry();
  view.game.advance(8.2);
  assert.equal(view.matches.state, 'slow');
});

property('P20: the chart tab and its group buttons choose what is asked', 200, (random) => {
  const view = setup();
  open(view, '111');
  setState(view.history, 'success');
  view.look();
  assert.ok(!isOpen(view.RankHistory.chart));
  let size = 5;
  let on = false;
  for (let step = 0; step < 20; step += 1) {
    if (random.bool(0.3)) {
      on = random.bool();
      view.root[`ShowRankBarebonesRankHistory${on ? 'On' : 'Off'}`]();
    } else {
      size = random.pick([1, 5, 10, 25]);
      view.root.ShowRankBarebonesRankHistoryGroup(size);
    }
    assert.equal(isOpen(view.RankHistory.chart), on);
    if (on) assert.equal(param(last(view.RankHistory.chart), 'group'), String(size));
    assert.equal(view.root.BHasClass('ShowRankBarebonesRankHistoryOn'), on);
    assert.deepEqual(view.groups.map((button) => button.BHasClass(SELECTED)), [1, 5, 10, 25].map((entry) => entry === size));
  }
});

property('P20: the chart tab shows while matches still load, and closes for the next player', 100, (random) => {
  const view = setup();
  open(view, '111');
  if (random.bool()) setState(view.history, 'success');
  view.look();
  view.root.ShowRankBarebonesRankHistoryOn();
  assert.ok(isOpen(view.RankHistory.chart));
  assert.ok(view.root.BHasClass('ShowRankBarebonesRankHistoryOn'));
  open(view, '222');
  view.look();
  assert.ok(!isOpen(view.RankHistory.chart));
  assert.ok(!view.root.BHasClass('ShowRankBarebonesRankHistoryOn'));
});

property('P23: the page switch shows the saved choice and admits a save that failed', 300, (random) => {
  const view = setup();
  open(view, '111');
  view.look();
  const saved = random.pick(['on', 'off']);
  answer(view.settings, last(view.settings), { kind: 'ready', topbar: saved });
  assert.equal(view.off.BHasClass(SELECTED), saved === 'off');
  const wanted = random.bool();
  view.root.ShowRankBarebonesTopbarRanks(wanted);
  assert.equal(param(last(view.settings), 'topbar'), wanted ? 'on' : 'off');
  assert.equal(view.on.BHasClass(SELECTED), wanted);
  const way = random.pick(['saved', 'error', 'silent']);
  if (way !== 'silent') answer(view.settings, last(view.settings), way === 'saved' ? { kind: 'ready', topbar: wanted ? 'on' : 'off' } : { kind: 'error' });
  view.game.advance(30);
  const shown = way === 'saved' ? wanted : saved === 'on';
  assert.equal(view.on.BHasClass(SELECTED), shown);
  assert.equal(view.off.BHasClass(SELECTED), !shown);
  assert.equal(view.settingsLabel.text.startsWith('Could not save'), way !== 'saved');
  assert.equal(view.game.pending(), 0);
});

property('P23: the top bar follows the choice and hears changes after a profile opened', 300, (random) => {
  const game = createGame({ modules: ['core', 'bridge', 'profile'] });
  const topbar = game.window('CitadelHudTopBar');
  const settings = topbar.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesSettingsPage' }));
  game.scope(topbar).installTopbarSwitch(topbar);
  const off = () => topbar.BHasClass('ShowRankBarebonesTopbarRanksOff');
  const first = random.pick(['on', 'off', 'silent']);
  if (first !== 'silent') answer(settings, last(settings), { kind: 'ready', topbar: first });
  game.advance(7);
  assert.equal(off(), first === 'off');
  assert.ok(!isOpen(settings));

  game.fire(random.pick(['CitadelShowProfilePage', 'CitadelShowProfilePageForAccount']), 111);
  const url = last(settings);
  assert.ok(isOpen(settings));
  game.fire('CitadelShowProfilePage');
  assert.equal(last(settings), url, 'asked twice');
  for (const choice of [random.pick(['on', 'off']), random.pick(['on', 'off'])]) {
    answer(settings, url, { kind: 'ready', topbar: choice });
    assert.equal(off(), choice === 'off');
  }
  game.advance(7);
  assert.equal(game.pending(), 0);
});

property('a new top bar applies the last answer at once', 100, (random) => {
  const game = createGame({ modules: ['core', 'bridge', 'profile'] });
  const hud = game.window();
  const install = (id) => {
    const topbar = hud.add(new Panel('CitadelHudTopBar', { id }));
    const settings = topbar.add(new Panel('CitadelHTMLPanel', { id: 'ShowRankBarebonesSettingsPage' }));
    game.scope(topbar).installTopbarSwitch(topbar);
    return { topbar, settings, off: () => topbar.BHasClass('ShowRankBarebonesTopbarRanksOff') };
  };
  let bar = install('First');
  let choice = '';
  for (let step = 0; step < 6; step += 1) {
    const next = random.pick(['on', 'off', '']);
    if (next) {
      choice = next;
      answer(bar.settings, last(bar.settings), { kind: 'ready', topbar: next });
    }
    bar.topbar.remove();
    bar = install(`Bar${step}`);
    assert.equal(bar.off(), choice === 'off');
  }
});

property('a deleted page leaves nothing running', 200, (random) => {
  const view = setup();
  for (let step = 0; step < 15; step += 1) actions[random.pick(Object.keys(actions))](view, random);
  view.root.remove();
  view.game.advance(100);
  assert.equal(view.game.pending(), 0);
});

property('without their pages the charts report a failure, the choice is not saved, and the top bar keeps its ranks', 1, () => {
  const view = setup(['ShowRankBarebonesPlaystyleChart', 'ShowRankBarebonesRankHistoryChart', 'ShowRankBarebonesSettingsPage']);
  setState(view.history, 'failure');
  setState(view.stats, 'success');
  open(view, '111');
  view.game.advance(30);
  assert.equal(view.Playstyle.status.text, 'PLAYSTYLE UNAVAILABLE');
  assert.equal(view.RankHistory.status.text, 'RANK HISTORY UNAVAILABLE');
  assert.equal(view.matches.state, 'failed');
  view.root.ShowRankBarebonesTopbarRanks(false);
  assert.ok(view.settingsLabel.text.startsWith('Could not save'));
  assert.equal(view.on.BHasClass(SELECTED), true);
  view.root.RemoveClass('PageVisible');
  view.game.advance(30);
  assert.equal(view.game.pending(), 0);

  const game = createGame({ modules: ['core', 'bridge', 'profile'] });
  const topbar = game.window().add(new Panel('CitadelHudTopBar'));
  game.scope(topbar).installTopbarSwitch(topbar);
  game.fire('CitadelShowProfilePage');
  assert.equal(topbar.BHasClass('ShowRankBarebonesTopbarRanksOff'), false);
});

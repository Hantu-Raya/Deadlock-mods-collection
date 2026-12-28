'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const API = 'https://api.deadlock-api.com/v1/players';
const imageUrl = (account) => `${API}/${account}/rank/image?format=webp`;
const MARGINS = { 2: [62, -2], 7: [42, -2], 9: [46, 5], 10: [35, 6], 11: [16, -6] };

function setup({ boxed = true } = {}) {
  const game = createGame({ modules: ['core', 'rank'] });
  const root = game.window();
  const numeral = new Panel('Label', { classes: ['Subrank'] });
  const badge = new Panel('CitadelRankedBadgeMini', { children: [numeral] });
  const image = new Panel('Image', { id: 'Rank' });
  const box = new Panel('Panel', { id: 'RankBadge', children: [badge] });
  const spinner = new Panel('Panel', { id: 'Spinner' });
  image.visible = false;
  box.visible = false;
  spinner.visible = false;
  root.add(image);
  if (boxed) root.add(box);
  root.add(spinner);
  const api = game.scope(root);
  return { game, api, image, box, badge, numeral, spinner };
}

function seen({ image, box, badge, numeral }) {
  const shown = [];
  if (box.parent && box.visible) shown.push({ badge: [badge.rank, badge.subRank], margin: numeral.style.margin });
  const url = image.images[image.images.length - 1];
  if (image.visible && url) shown.push({ image: url });
  return shown;
}
const badgeSight = (rank) => {
  const [top, left] = MARGINS[rank.rank] || [68, -2];
  return { badge: [rank.rank, rank.subRank], margin: `${top}px 0px 0px ${left}px` };
};
const randomRank = (random) => ({ rank: 1 + random.int(11), subRank: 1 + random.int(6) });

property('I03 B27: a rank image shows the last requested rank or nothing, and its spinner follows only the newest load', 600, (random) => {
  const boxed = random.bool(0.8);
  const view = setup({ boxed });
  const { game, api, image, spinner } = view;
  const accounts = [random.account(), random.account(), random.account()];
  let want = [];
  let url = '';
  let now = 0;
  let loadStarted = null;
  for (let step = 0; step < 60; step += 1) {
    const action = random.pick(['show', 'show', 'show', 'clear', 'loaded', 'failed', 'wait']);
    if (action === 'show' || action === 'clear') {
      const account = action === 'clear' ? '' : random.pick(['', ...accounts]);
      const rank = random.bool(0.4) ? randomRank(random) : null;
      if (action === 'clear') api.showRank(image, '', null, null);
      else api.showRank(image, account, rank, spinner);
      const badged = !!(account && rank && boxed);
      const next = account && !badged ? imageUrl(account) : '';
      if (next !== url) loadStarted = next ? now : null;
      url = next;
      want = badged ? [badgeSight(rank)] : next ? [{ image: next }] : [];
    } else if (action === 'wait') {
      const seconds = random.pick([0.5, 2, 4.9, 5.1]);
      game.advance(seconds);
      now += seconds;
      // Added decimal seconds can end just below 5.
      if (loadStarted !== null && now - loadStarted >= 5 - 1e-9) loadStarted = null;
    } else {
      image[action]();
      loadStarted = null;
    }
    assert.deepEqual(seen(view), want);
    assert.equal(spinner.visible, loadStarted !== null);
  }
  game.advance(60);
  assert.equal(game.pending(), 0);
  assert.equal(spinner.visible, false);
});

property('I03: an image without a spinner waits for nothing', 100, (random) => {
  const view = setup();
  const account = random.account();
  view.api.showRank(view.image, account, null, null);
  assert.deepEqual(seen(view), [{ image: imageUrl(account) }]);
  assert.equal(view.game.pending(), 0);
});

property('I03: a team average is the rounded mean badge when every rank is known, else the average image', 600, (random) => {
  const view = setup();
  const { game, api, image } = view;
  for (let step = 0; step < 20; step += 1) {
    const accounts = Array.from({ length: random.pick([0, 1, 4, 6, 6, 6]) }, () => random.account());
    const complete = random.bool();
    const ranks = {};
    accounts.forEach((account, index) => {
      if (complete || index !== 0) ranks[account] = randomRank(random);
    });
    api.showTeamAverage(image, accounts, ranks);
    let want = [];
    if (accounts.length && accounts.every((account) => ranks[account])) {
      const total = accounts.reduce((sum, account) => sum + (ranks[account].rank - 1) * 6 + ranks[account].subRank - 1, 0);
      const mean = Math.round(total / accounts.length);
      want = [badgeSight({ rank: Math.floor(mean / 6) + 1, subRank: (mean % 6) + 1 })];
    } else if (accounts.length) {
      want = [{ image: `${API}/rank/image?account_ids=${accounts.join(',')}&format=webp` }];
    }
    assert.deepEqual(seen(view), want);
  }
  assert.equal(game.pending(), 0);
});

property('I03: a stock badge is read only when rank and subrank are in range', 300, (random) => {
  const { api } = setup();
  const badge = new Panel('CitadelRankedBadgeMini');
  const value = () => random.pick([undefined, 0, 1, 6, 7, 11, 12, -1, '3', 'x']);
  badge.rank = value();
  badge.subRank = value();
  const rank = Number(badge.rank);
  const subRank = Number(badge.subRank);
  const valid = rank >= 1 && rank <= 11 && subRank >= 1 && subRank <= 6;
  assert.deepEqual(api.readBadge(badge), valid ? { rank, subRank } : null);
  assert.equal(api.readBadge(null), null);
});

console.log('rank property tests passed');

property('I03: one unranked player anywhere in the team leaves no average badge', 200, (random) => {
  const { averageRank } = setup().api;
  const accounts = Array.from({ length: 6 }, () => random.account());
  const ranks = {};
  accounts.forEach((account) => { ranks[account] = randomRank(random); });
  assert.ok(averageRank(accounts, ranks));
  delete ranks[random.pick(accounts)];
  assert.equal(averageRank(accounts, ranks), null);
});

'use strict';
const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const PENDING = 'ShowRankBarebonesMatchPending';
const LOCKED = 'ShowRankBarebonesMatchLocked';
const RESULTS = ['Loss', 'Win', 'NotScored'];
const PARTS = ['Result', 'Mode', 'Duration', 'Date', 'Souls'];

function setup() {
  const game = createGame({ modules: ['core', 'history'] });
  const root = game.window('CitadelProfilePage', 'Profile');
  const add = (type, id) => root.add(new Panel(type, { id }));
  const status = add('Label', 'ShowRankBarebonesMatchesStatus');
  const bar = add('Panel', 'ShowRankBarebonesMatchesBar');
  const retry = add('Button', 'ShowRankBarebonesMatchesRetry');
  const blocks = Array.from({ length: 9 }, (unused, index) => {
    const block = add('Button', `ShowRankBarebonesMatch${index}`);
    block.visible = false;
    block.add(new Panel('CitadelHeroImage', { id: 'ShowRankBarebonesMatchHero' }));
    (index < 3 ? PARTS : PARTS.slice(0, 1)).forEach((part) => block.add(new Panel('Label', { id: `ShowRankBarebonesMatch${part}` })));
    return block;
  });
  game.run(root).Localize = (token) => token;
  const history = game.scope(root).createHistory(root);
  const show = (account, state, rows = []) => history.update({ account }, { state, rows });
  const part = (block, name) => block.FindChildTraverse(`ShowRankBarebonesMatch${name}`);
  const click = (block) => {
    const before = game.dispatched.length;
    block.panelEvents.onactivate();
    return game.dispatched.slice(before).map((event) => event.args[0]);
  };
  return { game, status, bar, retry, blocks, show, part, click };
}

const matchRow = (random, account) => [
  Number(account) * 1000 + 1 + random.int(999), 1 + random.int(60), 1700000000 + random.int(1e7),
  random.int(5000), random.int(90000), random.int(3), random.pick([0, 1, 2, 3, 4, 7, 9]),
];

function checkBlocks(h, rows) {
  h.blocks.forEach((block, index) => {
    if (!rows) {
      assert.deepEqual([block.visible, block.classes.has(PENDING), block.classes.has(LOCKED), h.click(block)], [true, true, false, []]);
      // B25: the win or loss stripe of an earlier match must not show on a loading tile.
      assert.deepEqual(RESULTS.filter((name) => block.classes.has(`ShowRankBarebonesMatch${name}`)), []);
      return;
    }
    const row = rows[index];
    assert.equal(block.visible, !!row);
    assert.equal(block.classes.has(PENDING), false);
    assert.deepEqual(h.click(block), row && row[6] !== 2 ? [row[0]] : []);
    if (!row) return;
    assert.equal(block.classes.has(LOCKED), row[6] === 2);
    assert.deepEqual(RESULTS.filter((name) => block.classes.has(`ShowRankBarebonesMatch${name}`)), [RESULTS[row[5]]]);
    assert.deepEqual([h.part(block, 'Hero').heroid, block.dialog.hero_id], [row[1], row[1]]);
    assert.equal(h.part(block, 'Result').text, `#Citadel_MatchHistory_${RESULTS[row[5]]}`);
    if (index < 3) {
      assert.equal(h.part(block, 'Souls').text, row[4] < 1000 ? String(row[4]) : `${Math.floor(row[4] / 1000)}k`);
      assert.equal(h.part(block, 'Duration').text, `${Math.floor(row[3] / 60)}:${String(row[3] % 60).padStart(2, '0')}`);
    }
  });
}

property('P03: matches, clicks, status and Retry always belong to the shown account', 500, (random) => {
  const h = setup();
  const memory = new Map();
  let account = '';
  let state = 'loading';
  let rows = [];
  let stage = 'loading';
  for (let step = 0; step < 40; step += 1) {
    const action = random.pick(['account', 'getting', 'slow', 'ready', 'ready', 'failed', 'retry', 'same']);
    if (action === 'account') {
      account = random.pick(['', ...Array.from({ length: 11 }, (unused, index) => String(index + 1))]);
      state = 'loading';
      rows = [];
    } else if (action === 'getting' || action === 'ready') {
      state = action;
      rows = Array.from({ length: random.pick([0, 1, 3, 9]) }, () => matchRow(random, account || '1'));
    } else if (action === 'failed') {
      state = 'failed';
    } else if (action === 'retry') {
      state = 'loading';
    } else if (action === 'slow' && (state === 'loading' || state === 'getting')) {
      state = 'slow';
    }
    if (state !== 'slow') stage = state;
    h.show(account, state, rows);
    const loading = ['loading', 'getting', 'slow'].includes(state);
    let shown = rows.length ? rows : memory.get(account) || null;
    if (!account) {
      shown = [];
    } else if (state === 'ready') {
      shown = rows;
      if (!memory.has(account) && memory.size === 8) memory.delete(memory.keys().next().value);
      memory.set(account, rows);
    } else if (state === 'failed') {
      shown = shown || [];
    }
    checkBlocks(h, shown);
    assert.equal(h.retry.visible, !!account && state === 'failed');
    assert.deepEqual(['Start', 'Getting'].map((name) => h.bar.classes.has(`ShowRankBarebonesMatchesBar${name}`)),
      [!!account && stage === 'loading', !!account && stage === 'getting']);
    const some = !!shown && shown.length > 0;
    let expected = /^$/;
    if (account && loading) {
      expected = some || (shown && memory.has(account)) ? /^Checking for new matches$/ :
        state === 'slow' ? /^Still loading\. The stats service is slow\.$/ :
        state === 'getting' ? /^Getting matches from Deadlock API$/ : /^Loading match history$/;
    } else if (account && state === 'failed') {
      expected = some || memory.has(account) ? /^Could not check for new matches$/ : /^Match history is unavailable$/;
    } else if (account) {
      expected = rows.length ? /^$/ : /^No matches found$/;
    }
    assert.match(h.status.text, expected);
  }
  h.game.advance(30);
  assert.equal(h.game.pending(), 0);
});

property('malformed match rows never throw and never show', 800, (random) => {
  const h = setup();
  const good = matchRow(random, '5');
  const field = random.int(7);
  const broken = good.slice();
  broken[field] = random.pick([-1, 1.5, NaN, Infinity, '7', null, undefined, {}]);
  const rows = random.pick([
    null, 5, 'rows', {}, { length: 1, 0: good }, [null], [5], ['1234567'], [good.slice(0, 6)], [[...good, 0]], [good, broken],
    Array.from({ length: 10 }, () => good), [[0, ...good.slice(1)]], [[good[0], 0, ...good.slice(2)]],
    [[...good.slice(0, 5), 3, good[6]]],
  ]);
  const state = random.pick(['loading', 'getting', 'slow', 'ready', 'failed']);
  h.show('5', state, rows);
  checkBlocks(h, state === 'ready' || state === 'failed' ? [] : null);
  if (state === 'ready') assert.equal(h.retry.visible, true);
});

property('match details open with the row mode, date and a click only outside private lobbies', 300, (random) => {
  const h = setup();
  const row = matchRow(random, '5');
  const modes = { 2: 'Private', 3: 'CoopBot', 4: 'Ranked', 7: 'HeroLabs', 9: 'StandardBrawl' };
  h.show('5', 'ready', [row]);
  const started = new Date(row[2] * 1000);
  const two = (value) => String(value).padStart(2, '0');
  assert.equal(h.part(h.blocks[0], 'Mode').text, `#Citadel_MatchInfo_Mode_${modes[row[6]] || 'Standard'}`);
  assert.equal(h.part(h.blocks[0], 'Date').text,
    `${two(started.getDate())}/${two(started.getMonth() + 1)}/${started.getFullYear()} ${two(started.getHours())}:${two(started.getMinutes())}`);
  checkBlocks(h, [row]);
});

property('the lowest valid match row is accepted, and one step below it is not', 1, () => {
  const h = setup();
  const { validMatchRow } = h.game.scope(h.blocks[0].GetParent());
  const lowest = [1, 1, 0, 0, 0, 0, 0];
  assert.equal(validMatchRow(lowest), true);
  assert.equal(validMatchRow([1, 1, 0, 0, 0, 2, 0]), true);
  lowest.forEach((value, field) => assert.equal(validMatchRow(lowest.with(field, value - 1)), false, `field ${field}`));
});

property('a match block without its panel or hero image leaves the other blocks working', 50, (random) => {
  const h = setup();
  const rows = [matchRow(random, '5'), matchRow(random, '5'), matchRow(random, '5')];
  const root = h.blocks[0].GetParent();
  h.blocks[1].remove();
  h.part(h.blocks[2], 'Hero').remove();
  h.game.scope(root).createHistory(root).update({ account: '5' }, { state: 'ready', rows });
  assert.equal(h.blocks[0].visible, true);
  assert.notEqual(h.part(h.blocks[0], 'Date').text, '');
});

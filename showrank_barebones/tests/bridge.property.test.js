'use strict';

const assert = require('node:assert/strict');
const { Panel, createGame, property } = require('./harness');

const PAGE = 'https://hantu-raya.github.io/deadlock-stats-bridge/party.html';
const PREFIX = 'DLPARTY1:';
const LIMITS = { title: 200, seconds: 20 };

function setup() {
  const game = createGame({ modules: ['core', 'bridge'] });
  const root = game.window();
  const panel = root.add(new Panel('CitadelHTMLPanel', { id: 'Bridge' }));
  const answers = [];
  const bridge = game.scope(root).createBridge(panel, PREFIX, 'party.html', LIMITS, (payload) => answers.push(payload));
  return { game, panel, bridge, answers };
}
const lastUrl = (panel) => panel.urls[panel.urls.length - 1];
const nonceOf = (url) => /[?&]request=([^&]+)/.exec(url)[1];

property('P12 P13 P15: only a new state of the latest open is answered, and a timeout answers once', 800, (random) => {
  const { game, panel, bridge, answers } = setup();
  const nonces = [];
  const sent = [];
  let current = '';
  let last = '';
  let waiting = false;
  let now = 0;
  let deadline = 0;
  const expected = [];

  const wait = (seconds) => {
    game.advance(seconds);
    now += seconds;
    if (waiting && now >= deadline) {
      expected.push(null);
      current = '';
      waiting = false;
    }
  };

  for (let step = 0; step < 50; step += 1) {
    const action = random.pick(['open', 'close', 'title', 'title', 'title', 'hash', 'repeat', 'wait']);
    if (action === 'open') {
      bridge.open('&friendly=1');
      current = nonceOf(lastUrl(panel));
      assert.equal(lastUrl(panel), `${PAGE}?protocol=1&request=${current}&friendly=1`);
      assert.ok(!nonces.includes(current), 'a nonce is never reused');
      nonces.push(current);
      last = '';
      waiting = true;
      deadline = now + LIMITS.seconds;
    } else if (action === 'close') {
      const open = !!current;
      const urls = panel.urls.length;
      bridge.close();
      assert.deepEqual(panel.urls.slice(urls), open ? ['about:blank'] : []);
      current = '';
      waiting = false;
    } else if (action === 'wait') {
      wait(random.pick([1, 7, 19.5, 20.5]));
    } else {
      const request = random.bool(0.7) ? current || 'none' : random.pick([...nonces, 'none']);
      const body = { v: random.pick([1, 1, 1, 1, 2, '1']), request, kind: random.pick(['progress', 'ok', 'error']), n: random.int(3) };
      let title = PREFIX + JSON.stringify(body);
      const broken = random.pick([null, null, null, null, 'cut', 'prefix', 'long', 'empty', 'null', 'text']);
      if (broken === 'cut') title = title.slice(0, -2);
      if (broken === 'prefix') title = `DLOTHER1:${JSON.stringify(body)}`;
      if (broken === 'long') title = PREFIX + JSON.stringify({ ...body, pad: 'x'.repeat(LIMITS.title) });
      if (broken === 'empty') title = '';
      if (broken === 'null') title = `${PREFIX}null`;
      if (broken === 'text') title = 'Deadlock Stats é';
      if (action === 'repeat' && sent.length) title = random.pick(sent);
      sent.push(title);
      let foreign = false;
      if (action === 'hash') {
        const page = random.pick([PAGE, PAGE, PAGE, 'https://example.com/party.html']);
        foreign = page !== PAGE;
        const hash = random.bool(0.9) ? encodeURIComponent(title) : '%E0%A4%A';
        foreign = foreign || hash !== encodeURIComponent(title);
        panel.urlChanged(`${page}?protocol=1#${hash}`);
      } else {
        panel.title(title);
      }

      let payload = null;
      if (!foreign && current && title !== last && title.length <= LIMITS.title && title.startsWith(PREFIX)) {
        try {
          payload = JSON.parse(title.slice(PREFIX.length));
        } catch (error) {
          payload = null;
        }
      }
      if (payload && payload.v === 1 && payload.request === current && (payload.kind !== 'progress' || waiting)) {
        expected.push(payload);
        last = title;
        if (payload.kind !== 'progress') waiting = false;
      }
    }
    assert.deepEqual(answers, expected);
    assert.equal(panel.hittest, false);
  }
  wait(100);
  assert.deepEqual(answers, expected);
  assert.equal(game.pending(), 0);
});

property('P14 P16: one answer sent on both routes and repeated is delivered once', 200, (random) => {
  const { panel, bridge, answers } = setup();
  bridge.open('');
  const title = PREFIX + JSON.stringify({ v: 1, request: nonceOf(lastUrl(panel)), kind: 'ok', name: random.name() });
  const routes = random.shuffle(['title', 'title', 'hash', 'hash']);
  for (const route of routes) {
    if (route === 'title') panel.title(title);
    else panel.urlChanged(`${PAGE}?protocol=1#${encodeURIComponent(title)}`);
  }
  assert.equal(answers.length, 1);
});

property('P15: a panel that refuses the URL ends in one timeout', 20, (random) => {
  const { game, panel, bridge, answers } = setup();
  panel.SetURL = () => {
    throw new Error('no browser');
  };
  bridge.open('');
  game.advance(LIMITS.seconds + random.int(100));
  assert.deepEqual(answers, [null]);
  assert.equal(game.pending(), 0);
});

property('P15: a deleted panel is answered by nothing', 20, (random) => {
  const { game, panel, bridge, answers } = setup();
  bridge.open('');
  game.advance(random.int(LIMITS.seconds));
  panel.remove();
  game.advance(100);
  assert.deepEqual(answers, []);
  assert.equal(game.pending(), 0);
});

console.log('bridge property tests passed');

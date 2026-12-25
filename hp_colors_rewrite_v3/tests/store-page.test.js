'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');
const nodeTest = require('node:test');
const storeAvailable = fs.existsSync('D:/hpv2-store');
const test = (name, fn) => nodeTest(name, { skip: storeAvailable ? false :
  'D:/hpv2-store checkout absent; pinned storage VM tests remain available.' }, fn);

// Compatibility always compares to the immutable pre-CAS implementation. Deployment checks below
// separately validate the local deployment ref against the pin; they do not claim a live HTTPS fetch.
const pin = require('../vendor/hpv2-store.pin.json');
const PRE_CAS = '75e76209f4bdfaada1c79a05d9285c95f8c8c656';
const STORE_REF = process.env.HPV3_STORE_REF || (pin.published === false ? null : pin.commit);
const scriptOf = html => html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)[1];
const committedSource = ref => scriptOf(execFileSync('git', ['-C', 'D:/hpv2-store', 'show', `${ref}:index.html`], { encoding: 'utf8' }));
const pageSource = !storeAvailable ? null : STORE_REF ? committedSource(STORE_REF)
  : scriptOf(fs.readFileSync('D:/hpv2-store/index.html', 'utf8'));
const sha = text => crypto.createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
const CURRENT = 'hantu.hpcolors.v2/state';
const PREVIOUS = `${CURRENT}.prev`;
const V3 = 'hantu.hpcolors.v3/state';
const V3_PREVIOUS = `${V3}.prev`;
const OTHER = 'hantu.bufftimer.v1/settings';
const PAGE_URL = 'https://hantu-raya.github.io/hpv2-store/';

function fnv(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function record(body) {
  return `HPV2S1.${fnv(body)}.${body}`;
}

function page(seed = {}, source = pageSource) {
  const disk = new Map(Object.entries(seed));
  const accesses = [];
  let title;
  let hashchange;
  let serial = 0;
  const location = { href: PAGE_URL, hash: '' };
  const context = vm.createContext({
    JSON, Math, String, Number, decodeURIComponent, location,
    localStorage: {
      getItem: (key) => {
        accesses.push(['get', key]);
        return disk.has(key) ? disk.get(key) : null;
      },
      setItem: (key, value) => {
        accesses.push(['set', key]);
        disk.set(key, String(value));
      },
      removeItem: (key) => {
        accesses.push(['remove', key]);
        disk.delete(key);
      },
    },
    document: { set title(value) { title = value; } },
    addEventListener: (event, callback) => {
      if (event === 'hashchange') hashchange = callback;
    },
  });
  context.window = context;
  vm.runInContext(source, context, { filename: 'hpv2-store/index.html' });
  return {
    disk,
    accesses,
    request(message) {
      const data = { i: `test${++serial}`, ...message };
      location.hash = `#${encodeURIComponent(JSON.stringify(data))}`;
      location.href = PAGE_URL + location.hash;
      title = undefined;
      hashchange();
      assert.ok(title?.startsWith('HPV2S1:'), 'every request must produce a page title');
      const reply = JSON.parse(title.slice('HPV2S1:'.length));
      assert.equal(reply.i, data.i);
      assert.equal(reply.o, data.o === 'hello' ? 'ready' : data.o);
      assert.equal(reply.ok, reply.e === undefined, 'errors fail closed; success has no error');
      assert.equal(reply.q, serial, 'every reply has a fresh sequence');
      if (reply.ok && (data.o === 'r' || data.o === 'w')) {
        assert.equal(reply.p, data.p);
      }
      return reply;
    },
  };
}

// v2's exact message shapes retain replies and storage effects; only ready gains cas.
test('v2 protocol transcript is byte-identical on the fixed pre-CAS and pinned page', () => {
  const valid = record('{"v2":1}'), big = record('w'.repeat(6200));
  const seed = { [CURRENT]: valid, [PREVIOUS]: 'old backup' };
  const steps = [
    { o: 'hello' },
    { o: 'r', r: 'r1', p: 0, k: CURRENT }, { o: 'r', r: 'r1', p: 0, k: PREVIOUS },
    { o: 'w', r: 'w1', p: 0, n: 1, v: record('a'), e: fnv('{"v2":1}') },
    { o: 'w', r: 'w1', p: 0, n: 1, v: record('a'), e: fnv('{"v2":1}') },
    { o: 'w', r: 'w2', p: 0, n: 1, v: record('b'), e: 'deadbeef' },
    ...[0, 1, 2].map(p => ({ o: 'w', r: 'w3', p, n: 3, v: big.slice(p * 3000, (p + 1) * 3000), e: '' })),
    { o: 'r', r: 'r2', p: 0, k: CURRENT }, { o: 'r', r: 'r2', p: 2, k: CURRENT },
    { o: 'w', r: 'w4', p: 1, n: 2, v: 'x', e: '' },
    { o: 'w', r: 'w5', p: 0, n: 1, v: 'HPV2S1.00000000.bad', e: '' },
    { o: 'w', r: 'w6', p: 0, n: 1, v: record('c'), e: 5 },
    { o: 'd' },
    { o: 'r', r: 'r3', p: 0, k: CURRENT },
  ];
  const run = source => {
    const store = page(seed, source);
    const replies = steps.map(step => { const reply = store.request(step); if (reply.o === 'ready') delete reply.c; return reply; });
    return JSON.stringify({ replies, disk: [...store.disk], accesses: store.accesses });
  };
  assert.equal(run(pageSource), run(committedSource(PRE_CAS)));
  assert.deepEqual(page({}, committedSource(PRE_CAS)).request({ o: 'hello' }).c, ['vkeys']);
});

function write(store, key, value, expected = '') {
  return store.request({ o: 'w', r: `write-${key}`, p: 0, n: 1, k: key, v: value, e: expected });
}

test('ready retains v2 wire version and advertises versioned keys, compare-at-commit and latest release', () => {
  const ready = page().request({ o: 'hello' });
  assert.equal(ready.o, 'ready');
  assert.equal(ready.ok, true);
  assert.equal(ready.v, 1);
  assert.equal(ready.h, PAGE_URL + '#%7B%22i%22%3A%22test1%22%2C%22o%22%3A%22hello%22%7D');
  assert.deepEqual(ready.c, ['vkeys', 'cas', 'latest']);
  assert.equal(typeof ready.q, 'number');
});

// What arbitrary request sequences may do to a save is storage-page.property.test.js; the pinned page's v2 behaviour,
// which v2 clients depend on, is here.
test('v2 keys keep the unconditional version-1 behaviour: previous writes, m-less writes, keyed delete and Forget', () => {
  const seed = { [CURRENT]: record('current'), [PREVIOUS]: record('old'), [V3]: 'v3', [V3_PREVIOUS]: 'v3-backup', [OTHER]: 'buff timer' };
  const store = page(seed);
  assert.equal(write(store, PREVIOUS, record('previous')).d, 1);
  assert.equal(store.disk.get(CURRENT), record('current'), 'a previous-key write creates no other backup');
  assert.equal(write(store, CURRENT, record('v2 save'), 'deadbeef').d, 1, 'no compare without m');
  assert.equal(store.disk.get(PREVIOUS), record('previous'), 'rotation still requires e to match');
  const keyless = store.request({ o: 'w', r: 'keyless', p: 0, n: 1, v: record('keyless'), e: fnv('v2 save') });
  assert.deepEqual(Object.keys(keyless).sort(), ['d', 'i', 'n', 'o', 'ok', 'p', 'q']);
  assert.equal(store.disk.get(PREVIOUS), record('v2 save'));
  for (const key of [CURRENT, PREVIOUS]) {
    const one = page(seed);
    assert.equal(one.request({ o: 'd', k: key }).ok, true);
    assert.deepEqual([...one.disk.keys()], Object.keys(seed).filter(k => k !== key), `delete ${key} removes exactly its target`);
    assert.deepEqual(one.accesses, [['remove', key]]);
  }
  assert.equal(store.request({ o: 'd' }).ok, true);
  assert.deepEqual([...store.disk], Object.entries(seed).slice(2), 'Forget removes both v2 keys only');
});

test('chunks cannot change the target key or the expectation mid-write', () => {
  const store = page();
  const value = record('x'.repeat(3050));
  assert.equal(store.request({ o: 'w', r: 'chunks', p: 0, n: 2, k: V3,
    v: value.slice(0, 3000), e: '', m: 'none' }).ok, true);
  assert.match(store.request({ o: 'w', r: 'chunks', p: 1, n: 2, k: CURRENT,
    v: value.slice(3000), e: '', m: 'none' }).e, /changed_write/);
  const chunk = (r, p, k, m) => store.request({ o: 'w', r, p, n: 2, k, v: value.slice(p * 3000, (p + 1) * 3000), e: '', ...m === undefined ? {} : { m } });
  assert.equal(chunk('k', 0, V3, 'none').ok, true);
  assert.match(chunk('k', 1, CURRENT, 'none').e, /changed_write/);
  assert.equal(chunk('m', 0, V3, 'none').ok, true);
  assert.match(chunk('m', 1, V3, fnv('other')).e, /changed_write/);
  // A v2 key needs no m, so adding it mid-write is a change too.
  assert.equal(chunk('v2', 0, CURRENT).ok, true);
  assert.match(chunk('v2', 1, CURRENT, 'none').e, /changed_write/);
  assert.equal(store.disk.has(V3), false);
  assert.equal(store.disk.has(CURRENT), false);
});

test('lv: requires a plain mod id, answers at once and touches no storage', () => {
  const store = page({ [V3]: record('kept') });
  for (const a of [undefined, '', 'HPV3', 'hp-v3', '__proto__', 'a'.repeat(17), 3])
    assert.match(store.request({ o: 'lv', a }).e, /invalid_request/, String(a));
  const answer = store.request({ o: 'lv', a: 'hpv3' });
  assert.equal(answer.ok, true);
  assert.equal(answer.l, null, 'no fetch in this context: no version');
  assert.equal(answer.s, 'done');
  assert.deepEqual(store.accesses, []);
  assert.equal(store.disk.get(V3), record('kept'));
});

test('pinned fixture script matches the pinned page source', () => {
  assert.equal(sha(pageSource), pin.sha256, 'Hosted page drift; refresh the vendored fixture explicitly.');
  assert.equal(sha(fs.readFileSync(path.join(__dirname, '../vendor', pin.file), 'utf8')), pin.sha256);
});

test('deployment bookkeeping names the intended hash and capabilities independently of v2 compatibility', () => {
  const source = committedSource('main'), ready = page({}, source).request({ o: 'hello' });
  assert.equal(sha(source), pin.published === false ? pin.publishedSha256 : pin.sha256,
    'local deployment ref moved; re-pin only after verifying actual served bytes');
  assert.equal(ready.v, 1);
  // Unpublished: main is still the served page, with the capabilities the pin records for it.
  assert.deepEqual(ready.c, pin.published === false ? pin.publishedCapabilities : ['vkeys', 'cas', 'latest']);
});

test('audit M5: publish checklist step 6 runs the complete page suite green in its published state', () => {
  if (process.env.HPV3_SIMULATED_PUBLICATION === '1') return;
  const candidateHtml = `<script>${pageSource}</script>`;
  const code = `
    const cp = require('node:child_process');
    const original = cp.execFileSync;
    const candidate = ${JSON.stringify(candidateHtml)};
    cp.execFileSync = function (file, args, options) {
      if (file === 'git' && args.includes('show') &&
          ['main:index.html','simulated-cas:index.html'].includes(args.at(-1))) return candidate;
      return original.apply(this, arguments);
    };
    const pinPath = require.resolve(${JSON.stringify(path.join(__dirname, '../vendor/hpv2-store.pin.json'))});
    const pin = require(pinPath);
    require.cache[pinPath].exports = { ...pin, commit: 'simulated-cas', published: true };
    delete require.cache[pinPath].exports.publishedSha256;
    delete require.cache[pinPath].exports.publishedCapabilities;
    require(${JSON.stringify(__filename)});
  `;
  const output = execFileSync(process.execPath, ['--test-reporter=tap', '-e', code], {
    encoding: 'utf8', env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')), HPV3_SIMULATED_PUBLICATION: '1' },
  });
  assert.match(output, /# fail 0\b/);
  assert.match(output, /# todo 0\b/);
  assert.match(output, /# skipped 0\b/);
});

// A3: the codec's RECORD.maxChars is the one owner of the save size cap; the storage script's chunk
// constants multiply to it and the pinned page (which cannot import anything) must agree.
const chunkConstants = source => {
  const chunk = /var (?:CHUNK_CHARS|CHUNK) = (\d+)/.exec(source), max = /MAX_CHUNKS = (\d+)/.exec(source);
  return { chunk: Number(chunk && chunk[1]), max: Number(max && max[1]) };
};
const scriptsDir = path.join(__dirname, '../panorama/scripts');
test('storage chunk constants multiply to the codec record cap and equal the pinned page\'s', () => {
  const codecSource = fs.readFileSync(path.join(scriptsDir, 'hp_colors_v3_codec.js'), 'utf8');
  const storage = chunkConstants(fs.readFileSync(path.join(scriptsDir, 'hp_colors_v3_storage.js'), 'utf8'));
  assert.equal(storage.chunk * storage.max, Number(/maxChars: (\d+)/.exec(codecSource)[1]));
  assert.match(codecSource, /Save exceeds 192,000 characters/);
  // The pinned page cannot import the script, so its constants are compared here.
  assert.deepEqual(chunkConstants(pageSource), storage);
});

'use strict';
// Property over the vendored hosted page: whatever a link from another site sends between the game's requests, the
// saved record and its backup change only by the game's compare-at-commit writes, and a write in progress completes.
// Save-security audit 2026-11-02: every page in Steam's browser shares this storage and can drive the page by URL.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const property = require('./storage-property');

const vendor = process.env.HPV3_STORE_VENDOR_ROOT || path.join(__dirname, '../vendor');
const source = new vm.Script(fs.readFileSync(path.join(vendor, 'hpv2-store.js'), 'utf8'), { filename: 'hpv2-store/index.html' });
const PAGE_URL = 'https://hantu-raya.github.io/hpv2-store/';
const fnv = text => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return hash.toString(16).padStart(8, '0');
};
const record = body => `HPV2S1.${fnv(body)}.${body}`;

function page(seed) {
  const disk = new Map(Object.entries(seed));
  const location = { href: PAGE_URL, hash: '' };
  let title, hashchange, serial = 0;
  const accessed = [];
  const context = vm.createContext({
    JSON, Math, String, Number, decodeURIComponent, location,
    localStorage: { getItem: key => { accessed.push(key); return disk.has(key) ? disk.get(key) : null; },
      setItem: (key, value) => { accessed.push(key); disk.set(key, String(value)); }, removeItem: key => { accessed.push(key); disk.delete(key); } },
    document: { set title(value) { title = value; } },
    addEventListener: (event, callback) => { if (event === 'hashchange') hashchange = callback; },
  });
  context.window = context;
  source.runInContext(context);
  return { disk, accessed, send(message) {
    location.hash = `#${encodeURIComponent(JSON.stringify({ i: `t${++serial}`, ...message }))}`;
    title = undefined;
    hashchange();
    assert.ok(title?.startsWith('HPV2S1:'), 'every request is answered');
    return JSON.parse(title.slice(7));
  } };
}


function run(rng) {
  const version = rng.pick(['3', '3', '0', '1', '10', '003', '999999']);
  const CURRENT = `hantu.hpcolors.v${version}/state`, PREVIOUS = `${CURRENT}.prev`;
  const V2 = 'hantu.hpcolors.v2/state', OTHER = 'hantu.bufftimer.v1/settings';
  const corrupt = 'HPV2S1.00000000.garbage';
  const seeded = rng.pick([undefined, record('mine'), record('mine'), corrupt]);
  const store = page({ [V2]: record('v2'), [OTHER]: 'other mod', ...seeded ? { [CURRENT]: seeded } : {} });
  // The model: what the guarded record and its backup must hold. Only the game's commits change them.
  let current = seeded, previous;
  const log = [];
  const holds = () => {
    assert.equal(store.disk.get(CURRENT), current, 'current after ' + log.join(', '));
    assert.equal(store.disk.get(PREVIOUS), previous, 'backup after ' + log.join(', '));
    assert.equal(store.disk.get(OTHER), 'other mod', 'another mod\'s key after ' + log.join(', '));
  };
  let id = 0;
  const evil = () => record(rng.pick(['{"evil":1}', 'e'.repeat(3500)]));
  const chunk = (r, key, value, p, extra) => store.send({ o: 'w', r, k: key, p, n: Math.ceil(value.length / 3000), v: value.slice(p * 3000, (p + 1) * 3000), ...extra });

  // A request a link can send without knowing the stored record. idle: the game has no write in progress.
  const attack = idle => {
    const kind = rng.pick(['delete', 'no-m', 'backup', 'bad-key', 'bad-chunk', 'orphan', ...idle ? ['forget', 'guess', 'guess', 'bad-record'] : []]);
    const r = 'link' + (++id), value = evil(), key = rng.pick([CURRENT, PREVIOUS]);
    log.push('link:' + kind);
    let reply;
    if (kind === 'delete') reply = store.send({ o: 'd', k: key });
    else if (kind === 'forget') { assert.equal(store.send({ o: 'd' }).ok, true); return holds(); }
    else if (kind === 'no-m') reply = chunk(r, rng.pick([CURRENT, PREVIOUS]), value, 0, { e: rng.pick(['', current?.split('.')[1] || '']) });
    else if (kind === 'backup') reply = chunk(r, PREVIOUS, value, 0, { e: '', m: rng.pick(['none', previous ? fnv(previous) : '00000000']) });
    else if (kind === 'bad-key') {
      const touched = store.accessed.length;
      reply = store.send({ o: rng.pick(['r', 'w', 'd']), r, p: 0, n: 1, v: value.slice(0, 100), e: '', m: 'none',
        k: rng.pick([OTHER, 'hantu.hpcolors.v3x/state', 'hantu.hpcolors.v/state', 'hantu.hpcolors.v-3/state', `${CURRENT}x`, `x${CURRENT}`,
          `${CURRENT}.prev/extra`, `${PREVIOUS}.prev`, '../', '', null, 3, {}, []]) });
      assert.match(reply.e, /invalid_key/);
      assert.equal(store.accessed.length, touched, 'a refused key reached storage');
    } else if (kind === 'bad-chunk') reply = store.send({ o: 'w', r, k: CURRENT, p: 0, n: 1, v: value.slice(0, 100), e: '', m: rng.pick(['', 'NONE', 'ABCDEF12', 123, null]) });
    else if (kind === 'orphan') reply = store.send({ o: 'w', r, k: CURRENT, p: 1, n: 2, v: 'x', e: '', m: 'none' });
    else if (kind === 'guess') {
      const m = current === undefined ? 'deadbeef' : rng.pick(['none', 'deadbeef', fnv(current + 'x')]);
      for (let p = 0; p * 3000 < value.length; p++) reply = chunk(r, CURRENT, value, p, { e: '', m });
    } else reply = chunk(r, CURRENT, 'HPV2S1.00000000.bad', 0, { e: '', m: current === undefined ? 'none' : fnv(current) });
    assert.equal(reply.ok, false, kind + ' was accepted after ' + log.join(', '));
    holds();
  };

  let seen = current, last = null;
  for (let step = 0; step < 6; step++) {
    while (rng.chance(0.5)) attack(true);
    const turn = rng.pick(['save', 'save', 'save', 'stale', 'replay', 'overtaken']);
    const value = record(`${step}:` + 'w'.repeat(rng.pick([10, 2000, 4000, 7000])));
    const r = 'game' + step, p = Math.ceil(value.length / 3000);
    const extra = { e: current?.startsWith(`HPV2S1.${fnv(current.slice(16))}`) ? current.split('.')[1] : '', m: seen === undefined ? 'none' : fnv(seen) };
    if (turn === 'replay' && last) {
      // The acknowledgement was lost: the same commit again succeeds and does not rotate a second time.
      log.push('game:replay');
      for (let part = 0; part < last.p; part++) assert.equal(chunk('again' + step, CURRENT, last.value, part, last.extra).ok, true);
      holds();
      continue;
    }
    if (turn === 'stale') {
      // Another writer got there first: the whole-value expectation no longer matches.
      log.push('game:stale');
      let reply;
      for (let part = 0; part < p; part++) reply = chunk(r, CURRENT, value, part, { ...extra, m: current === undefined ? '12345678' : fnv(current + 'old') });
      assert.match(reply.e, /conflict/);
      holds();
      continue;
    }
    if (turn === 'overtaken' && p > 1) {
      // Another writer commits between the chunks: the final chunk is refused and nothing stays staged.
      log.push('game:overtaken');
      for (let part = 0; part < p - 1; part++) assert.equal(chunk(r, CURRENT, value, part, extra).ok, true);
      current = record('{"v":999,"theirs":' + step + '}');
      store.disk.set(CURRENT, current);
      assert.match(chunk(r, CURRENT, value, p - 1, extra).e, /conflict/);
      assert.match(chunk(r, CURRENT, value, p - 1, extra).e, /missing_chunk/);
      holds();
      seen = current;
      last = null;
      continue;
    }
    log.push('game:save ' + p);
    for (let part = 0; part < p; part++) {
      const reply = chunk(r, CURRENT, value, part, extra);
      assert.equal(reply.ok, true, `${reply.e} on chunk ${part} after ${log.join(', ')}`);
      if (part + 1 === p) { assert.equal(reply.d, 1); break; }
      // Only requests refused before they are staged. Found 2026-12-25: a link's write refused at commit has by then
      // replaced the single staging slot, and v2's keyless delete clears it; the game's write fails once and retries.
      while (rng.chance(0.4)) attack(false);
    }
    // A valid current rotates into the backup; corrupt bytes never do.
    if (current !== undefined && extra.e) previous = current;
    current = seen = value;
    last = { value, p, extra };
    holds();
    assert.equal(store.send({ o: 'r', r: 'read' + step, p: 0, k: CURRENT }).v, value.slice(0, 3000));
  }
}

property('only the game\'s compare-at-commit writes change a save, whatever a link sends between them', 60, run);

test('the vendored page is refused when its bytes differ from the pin, and needs no external checkout', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-store-pin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, '../vendor/hpv2-store.pin.json'), path.join(dir, 'hpv2-store.pin.json'));
  fs.writeFileSync(path.join(dir, 'hpv2-store.js'), 'corrupt');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
  const node = (code, more) => spawnSync(process.execPath, ['--test-reporter=tap', '-e', code], { encoding: 'utf8', env: { ...env, ...more } });
  const changed = node(`require(${JSON.stringify(path.join(__dirname, 'storage-fixture.js'))})`, { HPV3_STORE_VENDOR_ROOT: dir });
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /Pinned hosted page mismatch/);
  const absent = node(`const fs=require('node:fs'),old=fs.existsSync;fs.existsSync=p=>p==='D:/hpv2-store'?false:old(p);require(${JSON.stringify(path.join(__dirname, 'store-page.test.js'))});`);
  assert.equal(absent.status, 0);
  assert.match(absent.stdout, /SKIP D:\/hpv2-store checkout absent/);
  assert.match(absent.stdout, /# pass 0\b/);
});

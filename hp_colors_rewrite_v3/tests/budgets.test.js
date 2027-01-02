'use strict';
// tools/budgets.js: TAP diagnostics, the limits of tests/budget-limits.js, report/compare logic.
// Canned TAP only; the renderer and audit suites are never spawned here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const budgets = require('../tools/budgets');
const { parseTap } = require('../tools/lib/tap');
const real = require('./budget-limits');

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, (message || '') + ' ' + actual + ' != ' + expected);

// Miniature limits of the same shape as tests/budget-limits.js.
const preUnits = mode => mode === 'idle' ? 194.3 : 219.3;
const LIMITS = {
  scenarios: [['active', 300], ['idle', 200], ['released', 30], ['fooBountyIdle', 200], ['fooBountyActive', 300], ['fooHpPercentActive', 300], ['oldIdle', 200]],
  modeOf: real.modeOf,
  baselines: [
    { when: (scenario, mode) => mode !== 'dormant' && !/^old|Bounty|HpPercent/.test(scenario), limit: preUnits, reason: 'pre-Units budget: ' },
    { when: scenario => /Bounty/.test(scenario), limit: mode => preUnits(mode) + 0.9 + 1e-9, reason: 'bounty allowance: ' },
    { when: scenario => /HpPercent/.test(scenario), limit: mode => (mode === 'idle' ? 194.3 : 219.3 + 4.6) + 1e-9, reason: 'hp percent allowance: ' },
  ],
  named: { barrierChurn: real.named.barrierChurn },
  audit: [
    { scenario: 'preview', metric: 'boundaryValidityCalls', op: '<=', limit: 11000 },
    { scenario: 'preview', metric: 'parentReads', op: '<=', limit: 2000 },
    { scenario: 'bootChrome', metric: 'boundaryValidityCalls', op: '<=', limit: 268 },
    { scenario: 'bootChrome', metric: 'boundaryQueries', op: '>=', limit: 1 },
    { scenario: 'syncAll', metric: 'boundaryValidityCalls', op: '<=', limit: 970 },
    { scenario: 'bootChrome', metric: 'classReads', op: '==', limit: 0 },
    { scenario: 'timers', metric: 'panelCalls/s', op: '<', limit: 300, sumOf: ['parentReads', 'classReads'], divisor: 10 },
    { scenario: 'laneOnly', metric: 'parentReads', op: '<=', limit: 1, lane: 'qollock' },
  ],
};

function rendererDiag(scenario, mode, counted) {
  return '# ' + JSON.stringify({ scenario, mode, COUNTED: counted, boundaryValidityCallsPerBarSecond: 1, operations: { traversal: 1 }, observedDigest: 'x' });
}
function tapFor(entries, audit = []) {
  const lines = ['TAP version 13'];
  entries.forEach(([scenario, mode, counted], i) => {
    lines.push('# Subtest: ' + scenario + ' operation ceiling includes world JSON parses', 'ok ' + (i + 1) + ' - ' + scenario + ' operation ceiling includes world JSON parses',
      '  ---', '  duration_ms: 1.5', "  type: 'test'", '  ...', rendererDiag(scenario, mode, counted));
  });
  lines.push('# Subtest: barrier line churn stays inside the active operation ceiling', 'ok 99 - barrier line churn stays inside the active operation ceiling', '  ---', '  duration_ms: 1', "  type: 'test'", '  ...', '# {"ops":164,"throws":10}');
  for (const [scenario, operations] of audit) lines.push('# Subtest: audit ' + scenario, 'ok 100 - audit ' + scenario, '  ---', '  duration_ms: 1', '  ...', '# ' + JSON.stringify({ scenario, operations, digest: 'd' }));
  lines.push('1..1', '# tests ' + (entries.length + 1 + audit.length), '# pass ' + (entries.length + 1 + audit.length), '# fail 0');
  return lines.join('\n');
}

test('the smallest baseline of a scenario is shown; its mode comes from the name', () => {
  const at = (scenario, mode) => budgets.rendererLimitsFor(LIMITS, scenario, mode);
  assert.deepEqual([at('active').ceiling, at('active').mode], [300, 'active']);
  near(at('active').baseline, 219.3);
  near(at('idle').baseline, 194.3);
  assert.equal(at('released').mode, 'dormant');
  assert.equal(at('released').ceiling, 30);
  assert.equal(at('released').baseline, null, 'dormant has no pre-Units baseline');
  near(at('fooBountyIdle').baseline, 195.2);
  near(at('fooBountyActive').baseline, 220.2);
  near(at('fooHpPercentActive').baseline, 223.9);
  assert.equal(at('oldIdle').baseline, null, 'OLD bar styles are excluded from the baseline');
  assert.equal(at('notListed').ceiling, null);
  const two = { ...LIMITS, baselines: [...LIMITS.baselines, { when: () => true, limit: () => 100, reason: 'stricter' }] };
  assert.deepEqual([budgets.rendererLimitsFor(two, 'active').baseline, budgets.rendererLimitsFor(two, 'active').baselineRule], [100, 'stricter']);
});

test('the real limits: every ceiling follows its mode, baselines are stricter and each limit is listed once', () => {
  assert.ok(real.scenarios.length >= 60, 'ceiling scenarios: ' + real.scenarios.length);
  const expected = { active: 300, idle: 200, dormant: 30 };
  for (const [scenario, ceiling] of real.scenarios) {
    const mode = real.modeOf(scenario);
    assert.equal(ceiling, scenario.startsWith('released') ? 0 : expected[mode], scenario + ' ceiling follows its mode');
    for (const { limit, reason } of real.baselinesFor(scenario, mode)) assert.ok(mode !== 'dormant' && limit < ceiling && reason, scenario + ' baseline is stricter');
  }
  const plain = budgets.rendererLimitsFor(real, 'active').baseline;
  for (const kind of [/HpPercent.*Active$/, /Bounty.*Active$/]) {
    const [scenario] = real.scenarios.find(([name]) => kind.test(name));
    assert.ok(budgets.rendererLimitsFor(real, scenario).baseline > plain, scenario + ' baseline adds its allowance');
  }
  const unique = keys => assert.equal(new Set(keys).size, keys.length, keys.join(' '));
  unique(real.scenarios.map(([scenario]) => scenario));
  unique(real.audit.map(entry => entry.scenario + '.' + entry.metric));
});

test('an audit limit reads one counter or a per-second sum; absent counters read as zero', () => {
  const panel = LIMITS.audit.find(limit => limit.metric === 'panelCalls/s');
  assert.equal(real.measure(panel, { parentReads: 1000, classReads: 500, styleWrites: 99999 }), 150);
  assert.equal(real.measure(LIMITS.audit[0], {}), 0);
});

test('TAP diagnostics belong to the test that emitted them, at any depth', () => {
  const tap = parseTap(['TAP version 13', '# Subtest: outer', '    # Subtest: inner', '    ok 1 - inner', '      ---', '      duration_ms: 1', '      ...',
    '    # {"scenario":"nested","COUNTED":1}', '    1..1', 'ok 1 - outer', '  ---', '  duration_ms: 2', '  ...', '# {"ops":5}', '# not json {', '1..1', '# tests 2', '# pass 2',
    'TAP version 13', 'ok 1 - second stream', '1..1', '# tests 1', '# pass 1'].join('\n'));
  assert.deepEqual(tap.diagnostics.map(entry => [entry.test, entry.depth, entry.data]), [['inner', 1, { scenario: 'nested', COUNTED: 1 }], ['outer', 0, { ops: 5 }]]);
  assert.deepEqual([tap.totals.tests, tap.totals.pass], [3, 3], 'concatenated runs add up');
});

test('report rows carry ceiling, pre-Units baseline and headroom; over-limit and missing scenarios are marked', () => {
  const text = tapFor([['active', 'active', 164.3], ['idle', 'idle', 201], ['released', 'dormant', 11], ['fooBountyActive', 'active', 220.2], ['fooHpPercentActive', 'active', 223.9], ['extraActive', 'active', 5]],
    [['preview', { boundaryValidityCalls: 9561, parentReads: 2001 }], ['bootChrome', { boundaryValidityCalls: 268, boundaryQueries: 2 }], ['timers', { parentReads: 2000, classReads: 830 }]]);
  const report = budgets.buildReport(text, { limits: LIMITS });
  const row = scenario => report.counted.find(entry => entry.scenario === scenario);
  assert.deepEqual([row('active').ceiling, row('active').headroom, row('active').status], [300, 135.7, 'ok']);
  near(row('active').baseline, 219.3);
  near(row('active').baselineHeadroom, 55);
  assert.equal(row('idle').status, 'over', '201 > 200');
  assert.deepEqual([row('released').mode, row('released').baseline, row('released').headroom], ['dormant', null, 19]);
  assert.deepEqual([row('fooBountyActive').baselineHeadroom, row('fooBountyActive').status], [0, 'ok'], 'exactly at the bounty allowance');
  assert.deepEqual([row('fooHpPercentActive').baseline, row('fooHpPercentActive').status], [223.9, 'ok']);
  assert.equal(row('fooBountyIdle').status, 'missing', 'listed but not measured');
  assert.equal(row('extraActive').status, 'unlisted', 'measured but absent from the ceiling list');
  assert.deepEqual([row('barrier line churn stays inside the active operation ceiling').counted, row('barrier line churn stays inside the active operation ceiling').ceiling], [164, 300]);
  assert.deepEqual(report.counted.slice(0, 3).map(entry => entry.scenario), ['active', 'idle', 'released'], 'source order');
  const auditRow = (scenario, metric) => report.audit.find(entry => entry.scenario === scenario && entry.metric === metric);
  assert.deepEqual([auditRow('preview', 'parentReads').measured, auditRow('preview', 'parentReads').status], [2001, 'over']);
  assert.deepEqual([auditRow('bootChrome', 'boundaryValidityCalls').headroom, auditRow('bootChrome', 'boundaryValidityCalls').status], [0, 'ok']);
  assert.deepEqual([auditRow('bootChrome', 'boundaryQueries').headroom, auditRow('bootChrome', 'boundaryQueries').status], [1, 'ok'], 'lower bound headroom');
  assert.deepEqual([auditRow('timers', 'panelCalls/s').measured, auditRow('timers', 'panelCalls/s').status], [283, 'ok']);
  assert.equal(auditRow('syncAll', 'boundaryValidityCalls').status, 'missing');
  assert.equal(auditRow('laneOnly', 'parentReads'), undefined, 'a variant limit needs its lane');
  const lane = budgets.buildReport(text, { limits: LIMITS, variants: [{ project: 'qollock' }] });
  assert.equal(lane.audit.find(entry => entry.scenario === 'laneOnly').status, 'missing');
  assert.deepEqual(report.boundary.preview, { boundaryValidityCalls: 9561, boundaryQueries: 0, parentReads: 2001 });
  const printed = budgets.printReport(report, null);
  assert.match(printed, /^idle\s+idle\s+201\.0\s+200\s+-1\.0\s+194\.3\s+-6\.7\s+OVER$/m);
  assert.match(printed, /^bootChrome\s+boundaryValidityCalls\s+268\s+<= 268\s+0$/m);
  assert.match(printed, /2 OVER LIMIT/);
});

test('compare flags increases (decreases for lower bounds), new, removed and over-limit entries', () => {
  const old = { counted: [{ scenario: 'a', counted: 100 }, { scenario: 'b', counted: 100 }, { scenario: 'gone', counted: 1 }],
    audit: [{ scenario: 's', metric: 'm', measured: 5, op: '>=' }, { scenario: 's', metric: 'n', measured: 5, op: '<=' }] };
  const now = { counted: [{ scenario: 'a', counted: 101.5, status: 'ok' }, { scenario: 'b', counted: 99, status: 'ok' }, { scenario: 'c', counted: 1, status: 'over' }],
    audit: [{ scenario: 's', metric: 'm', measured: 4, op: '>=', status: 'ok' }, { scenario: 's', metric: 'n', measured: null, op: '<=', status: 'missing' }] };
  const rows = Object.fromEntries(budgets.compareReports(now, old).map(row => [row.key, row]));
  assert.deepEqual([rows['counted a'].delta, rows['counted a'].flag], [1.5, 'increase']);
  assert.deepEqual([rows['counted b'].delta, rows['counted b'].flag], [-1, 'decrease']);
  assert.equal(rows['counted c'].flag, 'over');
  assert.equal(rows['counted gone'].flag, 'removed');
  assert.equal(rows['audit s.m'].flag, 'decrease below bound');
  assert.equal(rows['audit s.n'].flag, 'missing');
});

async function capture(fn) {
  const lines = [], log = console.log, error = console.error;
  console.log = (...args) => lines.push(args.join(' '));
  console.error = () => {};
  try { return { code: await fn(), out: lines.join('\n') }; } finally { console.log = log; console.error = error; }
}

test('CLI --from parses saved TAP against the real limits; --save/--compare/--json round-trip; over-limit exits 1', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-budgets-'));
  try {
    const good = path.join(dir, 'good.tap'), bad = path.join(dir, 'bad.tap'), saved = path.join(dir, 'saved.json');
    fs.writeFileSync(good, tapFor([['active', 'active', 164.3], ['idle', 'idle', 145.7]]));
    fs.writeFileSync(bad, tapFor([['active', 'active', 301], ['idle', 'idle', 150]]));
    const first = await capture(() => budgets.main(['--from', good, '--save', saved]));
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /^active\s+active\s+164\.3\s+300\s+135\.7\s+219\.3\s+55\.0$/m);
    const json = JSON.parse(fs.readFileSync(saved, 'utf8'));
    assert.equal(json.counted.find(row => row.scenario === 'active').counted, 164.3);
    const second = await capture(() => budgets.main(['--from', bad, '--compare', saved, '--json']));
    assert.equal(second.code, 1, 'over the 300 ceiling');
    const report = JSON.parse(second.out);
    const delta = key => report.compare.find(row => row.key === key);
    assert.deepEqual([delta('counted active').flag, delta('counted active').delta], ['over', 136.7]);
    assert.deepEqual([delta('counted idle').flag, delta('counted idle').delta], ['increase', 4.3]);
    assert.equal((await capture(() => budgets.main(['--project', 'nope']))).code, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('variant lanes without budget-bearing tests are reported, not treated as failures', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-variants-'));
  try {
    fs.mkdirSync(path.join(dir, 'hp_colors_rewrite_v3_qollock/tests'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'hp_colors_rewrite_v3_qollock/tests/plain.test.js'), "require('node:test')('x',()=>{});");
    const none = budgets.variantBudgetFiles('qollock', dir);
    assert.deepEqual(none.files, []);
    assert.match(none.note, /no budget-bearing tests in hp_colors_rewrite_v3_qollock\/tests \(1 suite scanned/);
    fs.writeFileSync(path.join(dir, 'hp_colors_rewrite_v3_qollock/tests/ops.test.js'), "t.diagnostic(JSON.stringify({scenario:'q',operations:h.operationCounts}));");
    assert.deepEqual(budgets.variantBudgetFiles('qollock', dir).files, ['hp_colors_rewrite_v3_qollock/tests/ops.test.js']);
    assert.match(budgets.variantBudgetFiles('showrank', dir).note, /absent/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

'use strict';
// tools/timing.js: the steps a build recorded in <stage>/timing.json, compiler summaries and the slowest test
// files from TAP. A temp repo root; the real .build/ is only read by the CLI smoke test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const timing = require('../tools/timing');

const TOOL = path.join(__dirname, '..', 'tools', 'timing.js');

// A temp repo root; put(rel, text) writes a file under it.
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-timing-'));
  const put = (rel, text) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return { root, put, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const tapOf = (...entries) => 'TAP version 13\n' + entries.map(([name, ms], i) =>
  '# Subtest: ' + name + '\nok ' + (i + 1) + ' - ' + name + '\n  ---\n  duration_ms: ' + ms + '\n  type: \'test\'\n  ...\n').join('') +
  '1..' + entries.length + '\n# tests ' + entries.length + '\n# pass ' + entries.length + '\n# duration_ms 1000\n';

test('compiler summary from compile.stdout.log', () => {
  assert.deepEqual(timing.compilerSummary('x\n OK: 21 compiled, 0 failed, 1 skipped, 1m:05s\n'), { compiled: 21, failed: 0, skipped: 1, seconds: 65 });
  assert.equal(timing.compilerSummary('no summary'), null);
});

test('a build reads from its timing.json; a stage without one is reported, not estimated', () => {
  const f = fixture();
  try {
    f.put('hp_colors_rewrite_v3/.build/release/timing.json', JSON.stringify({ status: 'ok', startedAt: '2026-11-02T11:44:34.823Z', totalMs: 142000, suite: 'cached', steps: [{ name: 'suite', ms: 20 }, { name: 'compile', ms: 4778 }] }));
    f.put('hp_colors_rewrite_v3/.build/release/compile.stdout.log', ' OK: 20 compiled, 0 failed, 0 skipped, 0m:04s\n');
    f.put('hp_colors_rewrite_v3/.build/debug/compile.stdout.log', 'killed build');
    const release = timing.stageTimeline('v3', 'release', { root: f.root });
    assert.deepEqual([release.present, release.suite, release.startedAt, release.totalMs], [true, 'reused', Date.parse('2026-11-02T11:44:34.823Z'), 142000]);
    assert.equal(release.steps[1].note, 'compiler reports 4 s for 20 files');
    const text = timing.formatReport(timing.collect(timing.parseArgs(['--project', 'v3']), { root: f.root }));
    assert.match(text, /v3 release .* total 2m22s {2}\[hp_colors_rewrite_v3\/\.build\/release\]/);
    assert.match(text, /v3 debug: no timing\.json/);
    assert.match(text, /staged test output: none/);
    assert.match(text, /no stage TAP/);
  } finally { f.cleanup(); }
});

test('slowest test files: per-file sums from the newest stage TAP, names mapped through the current sources', () => {
  const f = fixture();
  try {
    f.put('hp_colors_rewrite_v3/tests/alpha.test.js', "test('alpha one', () => {});\ntest(\"alpha two\", () => {});\n");
    f.put('hp_colors_rewrite_v3/tests/beta.test.js', "test('beta slow', async () => {});\n");
    const old = f.put('hp_colors_rewrite_v3/.build/release/suite.tap', tapOf(['alpha one', 1]));
    fs.utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
    f.put('hp_colors_rewrite_v3/.build/debug/suite.tap', tapOf(['alpha one', 100], ['alpha two', 50.5], ['beta slow', 900], ['gone test', 10]));
    const slow = timing.collect(timing.parseArgs(['--project', 'v3', '--top', '5']), { root: f.root }).slowest;
    assert.equal(slow.file, 'hp_colors_rewrite_v3/.build/debug/suite.tap');
    assert.deepEqual(slow.files.map(item => [item.file, Math.round(item.ms), item.tests]), [
      ['hp_colors_rewrite_v3/tests/beta.test.js', 900, 1], ['hp_colors_rewrite_v3/tests/alpha.test.js', 151, 2], ['(test name not in current sources)', 10, 1]]);
    assert.equal(slow.tests[0].name, 'beta slow');
    assert.equal(slow.unmapped, 1);
  } finally { f.cleanup(); }
});

test('build.js writes <stage>/timing.json (steps, suite outcome, failure) and timing.js reads it first', async () => {
  const build = require('../tools/build');
  const { repoPaths } = require('../tools/lib/projects');
  const { toolPaths } = require('../../tools/source2');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-timing-build-'));
  try {
    const paths = repoPaths(root);
    fs.mkdirSync(path.join(paths.v3, 'panorama', 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(paths.v3, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(paths.v3, 'tests', 'a.test.js'), '');
    for (const f of [toolPaths(root).vpkTools[1], toolPaths(root).viewers[0]]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'exe'); }
    let clock = Date.parse('2026-11-13T10:00:00Z');
    const suiteArgs = [];
    const deps = {
      fs, env: { HPV3_SUITE_CACHE: '0', HPV3_STEAM_INF: path.join(root, 'steam.inf') }, execPath: 'node', platform: process.platform, log() {}, warn() {},
      now: () => (clock += 1000), sleep: async () => {},
      spawnSync: (cmd, args) => {
        if (cmd === 'node' && args[0] === '--test') { suiteArgs.push(...args); return { status: 0 }; }
        if (cmd === 'node' && path.basename(args[0]) === 'suite-cache.js') return { status: 0, stdout: 'd'.repeat(64) + '\n' };
        if (cmd === 'node') return { status: 0, stdout: '' };
        return { status: 1, stdout: '' };
      },
      compilerLock: async () => async () => {},
      spawn: () => { throw new Error('stop at compile'); },
    };
    await assert.rejects(build.buildProject('v3', { skipDeploy: true, debug: true }, deps, root), /stop at compile/);
    const stage = path.join(paths.v3, '.build', 'debug');
    assert.ok(suiteArgs.includes('--test-reporter-destination=' + path.join(stage, 'suite.tap')), 'per-test TAP beside the staged tree');
    const json = JSON.parse(fs.readFileSync(path.join(stage, 'timing.json'), 'utf8'));
    assert.equal(json.status, 'failed');
    assert.equal(json.error, 'stop at compile');
    assert.equal(json.suite, 'ran');
    assert.deepEqual(json.steps.map(step => step.name), ['preflight', 'generators', 'staging', 'suite', 'compile']);
    assert.ok(json.steps.every(step => Number.isFinite(step.ms) && step.ms >= 0 && /^\d{4}-\d\d-\d\dT/.test(step.start)));
    assert.ok(!fs.existsSync(path.join(stage, 'hp_colors_rewrite_v3', 'timing.json')), 'timing files stay outside the compiled tree');
    const t = timing.stageTimeline('v3', 'debug', { root });
    assert.equal(t.suite, 'ran');
    assert.deepEqual(t.steps.map(step => step.name), ['preflight', 'generators', 'staging', 'suite', 'compile']);
    assert.match(timing.formatReport(timing.collect(timing.parseArgs(['--project', 'v3', '--mode', 'debug']), { root })), /v3 debug .*\(FAILED: stop at compile\) {2}\[hp_colors_rewrite_v3\/\.build\/debug\]/);
    // A failure before staging leaves the previous stage (and its timing.json) untouched.
    fs.writeFileSync(path.join(stage, 'timing.json'), '{"keep":1}');
    deps.env = { ...deps.env, HPV3_STEAM_INF: path.join(root, 'steam.inf') };
    await assert.rejects(build.buildProject('v3', { skipDeploy: true, debug: true }, { ...deps, spawnSync: () => ({ status: 1, stdout: '' }) }, root));
    assert.equal(fs.readFileSync(path.join(stage, 'timing.json'), 'utf8'), '{"keep":1}');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('CLI: arguments, --help and a run over the real .build/', () => {
  assert.throws(() => timing.parseArgs(['--mode', 'fast']), /--mode/);
  assert.throws(() => timing.parseArgs(['--top', '0']), /--top/);
  assert.deepEqual(timing.parseArgs(['--project', 'qollock', '--mode', 'debug']).projects, ['qollock']);
  assert.equal(timing.fmtMs(136591), '2m17s');
  const help = spawnSync(process.execPath, [TOOL, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /timing\.json/);
  const real = spawnSync(process.execPath, [TOOL, '--json'], { encoding: 'utf8' });
  assert.equal(real.status, 0, real.stderr);
  assert.ok(Array.isArray(JSON.parse(real.stdout).builds));
});

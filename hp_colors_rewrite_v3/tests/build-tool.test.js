'use strict';
// tools/build.js (the lane build; it replaced the PowerShell wrappers): pure parts and the order
// of its steps with injected spawn, never the real compiler or game folder. Compiling and packing: tools/source2/source2.test.js.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const build = require('../tools/build');
const { toolPaths } = require('../../tools/source2');
const { repoPaths, projectConfig, stagePaths, HPV3_ASSETS, sourceName } = require('../tools/lib/projects');

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-build-tool-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('parseArgs mirrors the wrapper switches', () => {
  const opts = build.parseArgs(['--project', 'qollock', '--debug', '--skip-deploy', '--allow-pin-mismatch', '--installed-steam-inf', 'X:\\steam.inf']);
  assert.deepEqual([opts.projects, opts.debug, opts.skipDeploy, opts.allowPinMismatch, opts.installedSteamInf], [['qollock'], true, true, true, 'X:\\steam.inf']);
  assert.deepEqual(build.parseArgs(['--project=all', '--skip-deploy', '--check-upstream']).projects, ['v3', 'qollock', 'showrank']);
  assert.equal(build.parseArgs(['--project', 'v3']).skipDeploy, false);
  assert.throws(() => build.parseArgs([]), /--project is required/);
  assert.throws(() => build.parseArgs(['--project', 'v4']), /Unknown project/);
  assert.throws(() => build.parseArgs(['--project', 'showrank', '--check-upstream']), /v3 project only/);
  assert.equal(build.parseArgs(['--project', 'v3', '--canvas-window']).canvasWindow, true);
  assert.equal(build.parseArgs(['--project', 'qollock', '--canvas-window']).canvasWindow, true);
  for (const project of ['showrank', 'all']) assert.throws(() => build.parseArgs(['--project', project, '--canvas-window']), /--project v3 or qollock only/);
  assert.throws(() => build.parseArgs(['--project', 'v3', '--skip-suite']), /Unknown argument/);
  assert.throws(() => build.parseArgs(['--project']), /needs a value/);
  assert.equal(build.parseArgs(['--help']).help, true);
});

// HPV3_ASSETS is panorama/** of the v3 lane compiled; the layouts' include lists must name exactly its owned sheets and scripts.
// The include lists are read in a child process: a require() here would map tools/lib/stock-layouts.js to this suite
// (tests/quick-test.test.js keeps the generator's lib files mapped exactly like generate.js).
test('shipped asset list agrees with the include lists of the stock layouts', () => {
  const script = 'const l = require(process.argv[1]); process.stdout.write(JSON.stringify({ OWNED_STYLES: l.OWNED_STYLES, OWNED_SCRIPTS: l.OWNED_SCRIPTS }))';
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', script, path.join(__dirname, '..', 'tools', 'lib', 'stock-layouts.js')], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const { OWNED_STYLES, OWNED_SCRIPTS } = JSON.parse(child.stdout);
  const styles = HPV3_ASSETS.filter(asset => asset.startsWith('panorama/styles/')).map(asset => path.basename(sourceName(asset), '.css'));
  assert.deepEqual([...styles].sort(), [...OWNED_STYLES, 'unit_status_v2'].sort());
  const scripts = HPV3_ASSETS.filter(asset => asset.startsWith('panorama/scripts/')).map(asset => path.basename(sourceName(asset), '.js'));
  assert.deepEqual([...scripts].sort(), [...OWNED_SCRIPTS].sort());
  assert.equal(sourceName('panorama/layout/hud_escape_menu.vxml_c'), 'panorama/layout/hud_escape_menu.xml');
});

test('project contracts match the wrappers', () => {
  const root = path.resolve(path.sep, 'r');
  assert.equal(HPV3_ASSETS.length, 22);
  const q = projectConfig('qollock', root);
  assert.ok(q.assets.includes('panorama/scripts/hp_colors_v3_qollock_bridge.vjs_c'));
  assert.ok(q.forbidden.includes('ql_') && q.forbidden.includes('panorama/layout/hud.vxml_c'));
  assert.ok(projectConfig('showrank', root).forbidden.includes('showrank_barebones'));
  const s = stagePaths(projectConfig('v3', root), 'debug');
  assert.equal(s.stage, path.join(root, 'hp_colors_rewrite_v3', '.build', 'debug'));
  assert.equal(s.vpk, path.join(s.stage, 'pak02_dir.vpk'));
  assert.equal(stagePaths(q, 'release').stageSource, path.join(root, 'hp_colors_rewrite_v3_qollock', '.build', 'release', 'hp_colors_rewrite_v3'));
  assert.equal(projectConfig('v3', root).complete('release', 'x.vpk'), 'HPV3 release build complete: x.vpk');
});

test('removeTreeUnderRoot keeps the wrappers\' guards', t => {
  const root = tempRoot(t);
  const buildRoot = path.join(root, '.build');
  fs.mkdirSync(path.join(buildRoot, 'release', 'x'), { recursive: true });
  assert.throws(() => build.removeTreeUnderRoot(fs, path.join(buildRoot, 'release'), buildRoot, 'debug'), /Refusing to remove unexpected path/);
  assert.throws(() => build.removeTreeUnderRoot(fs, root, buildRoot, ''), /Refusing to operate outside root/);
  assert.throws(() => build.removeTreeUnderRoot(fs, buildRoot, buildRoot, ''), /Refusing to operate outside root/);
  build.removeTreeUnderRoot(fs, path.join(buildRoot, 'release'), buildRoot, 'release');
  assert.ok(!fs.existsSync(path.join(buildRoot, 'release')));
  build.removeTreeUnderRoot(fs, path.join(buildRoot, 'missing'), buildRoot, 'missing');
});

test('every lane refuses to build without --skip-deploy before running anything', async () => {
  const deps = { fs, spawnSync: () => assert.fail('nothing may run'), spawn: () => assert.fail('nothing may run'), env: {}, log() {}, warn() {} };
  await assert.rejects(build.buildProject('v3', { skipDeploy: false }, deps), /^Error: V3 is build-only\. Pass --skip-deploy/);
  await assert.rejects(build.buildProject('qollock', { skipDeploy: false }, deps), /QOLLOCK variant is build-only/);
  await assert.rejects(build.buildProject('showrank', { skipDeploy: false }, deps), /ShowRank variant is build-only/);
});

test('build steps run in the wrapper order (v3, stubbed tools)', async t => {
  const root = tempRoot(t);
  const paths = repoPaths(root);
  fs.mkdirSync(path.join(paths.v3, 'panorama', 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(paths.v3, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(paths.v3, 'tests', 'b.test.js'), '');
  fs.writeFileSync(path.join(paths.v3, 'tests', 'A.test.js'), '');
  for (const f of [toolPaths(root).vpkTools[1], toolPaths(root).viewers[0]]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'exe'); }
  const steps = [];
  const deps = {
    fs, env: { HPV3_SUITE_CACHE: '1', HPV3_STEAM_INF: path.join(root, 'steam.inf') }, execPath: 'node', platform: process.platform, log() {}, warn() {}, now: Date.now, sleep: async () => {},
    spawnSync: (cmd, args, opts) => {
      if (cmd === 'node') {
        const name = args[0] === '--test' ? 'test:' + args.slice(1).map(a => a.startsWith('--test-reporter-destination=') && a !== '--test-reporter-destination=stdout' ? '--test-reporter-destination=<stage>/' + path.relative(path.join(paths.v3, '.build', 'release'), a.slice(a.indexOf('=') + 1)).replace(/\\/g, '/') : path.basename(a)).join(',') : path.basename(args[0]) + ' ' + args.slice(1).join(' ');
        steps.push(name.replace(root, '<root>'));
        if (args[0] === '--test') assert.equal(opts.env.HPV3_SOURCE_ROOT, path.join(paths.v3, '.build', 'release', 'hp_colors_rewrite_v3'));
        if (path.basename(args[0]) === 'suite-cache.js') return { status: 0, stdout: 'a'.repeat(64) + '\n' };
        return { status: 0, stdout: '' };
      }
      if (cmd === 'dotnet') return { status: 1, stdout: '' };
      return { status: 1, error: new Error('stop here: ' + cmd) };
    },
    compilerLock: async () => async () => {},
    spawn: () => { steps.push('compile'); throw new Error('stop at compile'); }
  };
  await assert.rejects(build.buildProject('v3', { skipDeploy: true, checkUpstream: true, debug: false }, deps, root), /stop at compile/);
  assert.deepEqual(steps.map(s => s.split(' ')[0] === 'game-data.js' ? s.replace(/ --check-installed .*/, ' --check-installed') : s.replace(/ \S*hp_colors_rewrite_v3\S*/g, ' <stage>')), [
    'game-data.js --check-installed',
    'game-data.js --check-upstream',
    'generate.js --check',
    'run.js <stage>',
    'stage-scripts.js <stage> --minify',
    'suite-cache.js --key <stage> release',
    'test:--test-reporter=spec,--test-reporter-destination=stdout,--test-reporter=tap,--test-reporter-destination=<stage>/suite.tap,A.test.js,b.test.js',
    'compile'
  ]);
  assert.ok(fs.existsSync(path.join(paths.v3, '.build', 'suite-pass', 'a'.repeat(64))));
});

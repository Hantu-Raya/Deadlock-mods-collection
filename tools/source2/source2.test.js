'use strict';
// The repo's Source 2 build module through its interface: a temp folder and fake tools behind injected spawn/spawnSync,
// never the real compiler, vpkeditcli, viewer or game folder.
//   node --test tools/source2/source2.test.js
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const source2 = require('./index');

const DOTNET_MISSING = [
  'You must install or update .NET to run this application.', '',
  "Framework: 'Microsoft.NETCore.App', version '9.0.0' (x64)", '.NET location: C:\\Program Files\\dotnet\\'
].join('\r\n');
const READKEY_STDERR = 'Unhandled exception. System.InvalidOperationException: Cannot read keys when either application does not have a console or when console input has been redirected.\r\n   at System.ConsolePal.ReadKey(Boolean intercept)\r\n';
const NET10 = 'Microsoft.NETCore.App 8.0.33 [C:\\x]\r\nMicrosoft.NETCore.App 10.0.14 [C:\\x]\r\n';
const OUTPUTS = ['panorama/scripts/a.vjs_c', 'panorama/layout/b.vxml_c'];

// A machine with the three tools. `compiler`: what one run of it does ({ stdout, stderr, exitCode, hang, writes });
// `packed(files)`: what the viewer lists for a pak made of these files.
function machine(t, { runtimes = NET10, compiler = {}, packed = files => files, packStatus = 0 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source2-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = source2.toolPaths(root);
  for (const file of [at.compiler, at.vpkTools[0], at.viewers[1]]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'exe'); }
  fs.writeFileSync(path.join(path.dirname(at.compiler), 'New folder.runtimeconfig.json'), JSON.stringify({ runtimeOptions: { framework: { name: 'Microsoft.NETCore.App', version: '9.0.0' } } }));
  const job = { source: path.join(root, 'src'), logs: path.join(root, 'logs'), vpk: path.join(root, 'pak99_dir.vpk'), outputs: OUTPUTS, label: 'pak99' };
  fs.mkdirSync(job.source);
  fs.mkdirSync(job.logs);
  const compiled = job.source + '_compiled', logs = [], spawned = [], paks = {};
  const act = { stdout: '2 compiled, 0 failed\r\n', stderr: '', exitCode: 0, hang: false, writes: OUTPUTS, ...compiler };
  const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).replace(/\\/g, '/')]));
  const deps = source2.nodeDeps({
    env: { PATH: 'p' }, platform: 'win32', log: m => logs.push(String(m)), sleep: () => new Promise(resolve => setImmediate(resolve)),
    spawn: (file, args, options) => {
      spawned.push({ file, args, options });
      fs.writeSync(options.stdio[1], act.stdout);
      fs.writeSync(options.stdio[2], act.stderr);
      for (const file of act.writes) { fs.mkdirSync(path.dirname(path.join(compiled, file)), { recursive: true }); fs.writeFileSync(path.join(compiled, file), 'x'); }
      const child = new EventEmitter();
      child.kill = () => { child.killed = true; setImmediate(() => child.emit('exit', null, 'SIGTERM')); return true; };
      if (!act.hang) setImmediate(() => child.emit('exit', act.exitCode, null));
      return child;
    },
    spawnSync: (file, args) => {
      if (file === 'dotnet') return runtimes === null ? { status: 1, stdout: '' } : { status: 0, stdout: runtimes };
      if (file === at.vpkTools[0]) {
        if (packStatus === 0) { fs.writeFileSync(args[2], 'vpk'); paks[args[2]] = walk(args[0]); }
        return { status: packStatus, stdout: 'packed\n', stderr: '' };
      }
      if (file === at.viewers[1]) return { status: 0, stdout: packed(paks[args[1]]).map(f => `  ${f} CRC:0a1B size:12 \r\n`).join('') };
      return { status: 1, error: new Error('unexpected ' + file) };
    }
  });
  const build = extra => source2.buildVpk(deps, { ...job, tools: source2.findTools(deps, root), ...extra });
  const compile = extra => source2.compile(deps, { compiler: at.compiler, source: job.source, logs: job.logs, outputs: OUTPUTS, ...extra });
  return { root, at, job, compiled, logs, spawned, act, deps, build, compile };
}

test('buildVpk: compiles, packs and checks; the log folder holds the listings; the steps are marked', async t => {
  const m = machine(t), steps = [];
  const paths = await m.build({ mark: step => steps.push(step) });
  assert.deepEqual([...paths].sort(), [...OUTPUTS].sort());
  assert.deepEqual(steps, ['compile', 'pack', 'verify']);
  assert.ok(fs.existsSync(m.job.vpk));
  assert.deepEqual([m.spawned[0].file, m.spawned[0].args], [m.at.compiler, [m.job.source]]);
  assert.equal(fs.readFileSync(path.join(m.job.logs, 'vpk-listing.txt'), 'utf8'), paths.join('\r\n') + '\r\n');
  assert.match(fs.readFileSync(path.join(m.job.logs, 'vpk-listing.full.txt'), 'utf8'), /a\.vjs_c CRC:0a1B size:12\r\n/);
  assert.ok(m.logs.includes('VPK exact asset set (2):') && m.logs.includes('packed'));
});

test('buildVpk: a missing, extra or forbidden file stops it, and an old pak or output never counts', async t => {
  const extra = machine(t, { compiler: { writes: [...OUTPUTS, 'panorama/scripts/stray.vjs_c'] } });
  fs.writeFileSync(extra.job.vpk, 'old');
  await assert.rejects(extra.build(), /^Error: pak99 compiled asset set differs from its exact contract \(missing: none; unexpected: panorama\/scripts\/stray\.vjs_c\)/);
  assert.ok(!fs.existsSync(extra.job.vpk), 'the old pak is gone');

  const lost = machine(t, { packed: files => files.slice(1) });
  await assert.rejects(lost.build(), /^Error: pak99 asset set differs from its exact contract \(missing: panorama\/\S+; unexpected: none\)/);
  assert.ok(fs.existsSync(path.join(lost.job.logs, 'vpk-listing.full.txt')) && !fs.existsSync(path.join(lost.job.logs, 'vpk-listing.txt')), 'the full listing stays for the diagnosis');

  const forbidden = machine(t, { packed: files => [...files, 'panorama/scripts/ql_extra.vjs_c'] });
  await assert.rejects(forbidden.build({ forbidden: ['.js', 'ql_'] }), /^Error: pak99 contains forbidden asset: ql_ /);

  const stale = machine(t, { compiler: { writes: OUTPUTS.slice(1) } });
  fs.mkdirSync(path.join(stale.compiled, 'panorama', 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(stale.compiled, OUTPUTS[0]), 'old');
  await assert.rejects(stale.build(), /^Error: Missing compiled outputs: panorama\/scripts\/a\.vjs_c/);

  const failed = machine(t, { packStatus: 3 });
  await assert.rejects(failed.build(), /vpkeditcli failed with exit code 3/);
});

test('buildVpk: raw files ship as they are, and a missing raw folder is no error', async t => {
  const m = machine(t), raw = path.join(m.root, 'raw');
  assert.equal((await m.build({ raw })).length, 2);
  fs.mkdirSync(path.join(raw, 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(raw, 'shaders', 'x.vcs'), 'raw');
  assert.ok((await m.build({ raw })).includes('shaders/x.vcs'));
});

test('checkContents: paths compare without case; a forbidden piece also counts by its file name', () => {
  source2.checkContents(['panorama/layout/HUD_a.vxml_c'], { outputs: ['panorama/layout/hud_a.vxml_c'], forbidden: ['.js'] });
  assert.throws(() => source2.checkContents(['a', 'a'], { outputs: ['a'] }), /exact contract/, 'one file twice');
  assert.throws(() => source2.checkContents(['elsewhere/old.vjs_c'], { outputs: ['elsewhere/old.vjs_c'], forbidden: ['panorama/scripts/old.vjs_c'] }), /forbidden asset/);
});

test('compile: the .NET roll-forward reaches the compiler only; the ReadKey crash is accepted after 0 failed', async t => {
  const m = machine(t, { compiler: { stderr: READKEY_STDERR, exitCode: 3762504530, stdout: 'a\r\n1 compiled, 1 failed\r\n2 compiled, 0 failed\r\nPress any key to exit...' } });
  assert.equal(await m.compile(), m.compiled);
  assert.equal(m.spawned[0].options.env.DOTNET_ROLL_FORWARD, 'Major');
  assert.equal(m.deps.env.DOTNET_ROLL_FORWARD, undefined, "the build's own environment is untouched");
  assert.equal(m.logs.filter(l => /DOTNET_ROLL_FORWARD=Major/.test(l)).length, 1);
  assert.ok(m.logs.includes('Compiler exit=-532462766; summary=2 compiled, 0 failed'));
  assert.ok(m.logs.some(l => /Accepted known redirected Console\.ReadKey exit/.test(l)));
  assert.match(fs.readFileSync(path.join(m.job.logs, 'compile.stdout.log'), 'utf8'), /2 compiled, 0 failed/);
});

test('compile: a compiler waiting at its prompt is stopped', async t => {
  const m = machine(t, { runtimes: 'Microsoft.NETCore.App 9.0.4 [C:\\x]\n', compiler: { stdout: '2 compiled, 0 failed\r\nPress any key to exit...', hang: true } });
  await m.compile();
  assert.equal(m.spawned[0].options.env.DOTNET_ROLL_FORWARD, undefined, 'its .NET major is installed');
  assert.ok(m.logs.some(l => /Stopped compiler left at its exit prompt/.test(l)));
});

test('compile: failures, a missing summary and an unknown exit are errors', async t => {
  await assert.rejects(machine(t, { compiler: { stdout: '19 compiled, 1 failed' } }).compile(), /Missing success summary or compiler failures/);
  await assert.rejects(machine(t, { compiler: { stdout: '' } }).compile(), /Missing success summary/);
  await assert.rejects(machine(t, { compiler: { exitCode: 3 } }).compile(), /Unexpected compiler exit 3/);
  const slow = machine(t, { compiler: { stdout: '', hang: true, writes: [] } });
  await assert.rejects(slow.compile({ timeoutMs: -1 }), /Source 2 compiler timed out/);
});

test('compile: missing outputs carry the cause and the last 20 lines of both logs', async t => {
  const m = machine(t, { runtimes: 'Microsoft.NETCore.App 8.0.33 [C:\\x]\n', compiler: { stdout: '', stderr: DOTNET_MISSING, exitCode: 2147516566, writes: [] } });
  await assert.rejects(m.compile(), err => {
    const lines = err.message.split('\n');
    assert.equal(lines[0], 'Missing compiled outputs: ' + OUTPUTS.join(', '));
    assert.match(lines[1], /^Cause: the compiler could not start because Microsoft\.NETCore\.App 9\.0\.0 is not installed/);
    assert.ok(err.message.includes('--- compile.stderr.log (last 20 lines) ---\nYou must install or update .NET'));
    assert.ok(err.message.includes('--- compile.stdout.log (last 20 lines) ---\n(empty)'));
    return true;
  });
  const long = Array.from({ length: 50 }, (_, i) => `out ${i}`).join('\n');
  await assert.rejects(machine(t, { compiler: { stdout: long, writes: [] } }).compile(),
    err => !err.message.includes('Cause:') && err.message.includes('out 49') && !err.message.includes('out 29\n'));
});

test('compile without a required summary: the outputs decide, exits and a running compiler are warnings', async t => {
  const loose = { requireSummary: false };
  const hanging = machine(t, { compiler: { stdout: 'compiling', hang: true } });
  await hanging.compile(loose);
  assert.deepEqual(hanging.logs.slice(-2), ['[WARN] Compiler produced output but did not exit; stopping wrapper.', '[WARN] Compiler exited -1 but output exists; continuing.']);
  const odd = machine(t, { compiler: { stdout: 'Press', exitCode: 5 } });
  odd.deps.sleep = () => new Promise(resolve => setTimeout(resolve, 5));
  await odd.compile(loose);
  assert.equal(odd.logs.at(-1), '[WARN] Compiler exited 5 but output exists; continuing.');
  await assert.rejects(machine(t, { compiler: { writes: [] } }).compile(loose), /^Error: Missing compiled outputs/);
});

test('probeCompiler: its .NET major present, only a higher one, none, no dotnet, no compiler', t => {
  const probe = (runtimes, env = {}) => { const m = machine(t, { runtimes }); return source2.probeCompiler(m.at.compiler, { ...m.deps, env }); };
  const app = version => `Microsoft.NETCore.App ${version} [C:\\x]\n`;
  assert.equal(probe(app('9.0.4') + app('10.0.14')).status, 'present');
  const higher = probe(app('8.0.33') + app('10.0.14') + app('11.0.0'));
  assert.deepEqual([higher.status, higher.target.version, higher.env], ['roll-forward', '10.0.14', { DOTNET_ROLL_FORWARD: 'Major' }]);
  assert.deepEqual(probe(app('10.0.14'), { DOTNET_ROLL_FORWARD: 'LatestMajor' }).env, {}, 'a setting of the user stays');
  assert.equal(probe(app('8.0.33')).status, 'missing');
  assert.equal(probe(null).status, 'no-dotnet');
  assert.equal(source2.probeCompiler('Z:\\none.exe', source2.nodeDeps()).status, 'no-compiler');
});

test('findTools: the preferred place first; a tool that is nowhere names every place', t => {
  const m = machine(t);
  assert.deepEqual(source2.findTools(m.deps, m.root), { compiler: m.at.compiler, vpkTool: m.at.vpkTools[0], viewer: m.at.viewers[1] });
  fs.mkdirSync(path.dirname(m.at.viewers[0]), { recursive: true });
  fs.writeFileSync(m.at.viewers[0], 'exe');
  assert.equal(source2.findTools(m.deps, m.root).viewer, m.at.viewers[0]);
  fs.rmSync(m.at.vpkTools[0]);
  assert.throws(() => source2.findTools(m.deps, m.root), err => err.message === `vpkeditcli.exe not found. Checked: ${m.at.vpkTools.join(', ')}`);
});

test('archive7z: the archive must name the packed file', t => {
  const m = machine(t), archive = path.join(m.root, 'x.7z');
  const run = listing => source2.archive7z({ ...m.deps, spawnSync: (file, args) => { if (args[0] === 'a') fs.writeFileSync(args[2], '7z'); return { status: 0, stdout: listing }; } }, '7z', m.job.vpk, archive, 'pak99_dir.vpk');
  run('... PAK99_dir.vpk');
  assert.throws(() => run('... other.vpk'), /7z archive missing expected file: pak99_dir\.vpk/);
});

test('findDeadlock: flag, env, Steam registry + libraryfolders.vdf + appmanifest, drive scan, none', () => {
  const W = path.win32;
  const memFs = files => ({
    existsSync: p => Object.keys(files).some(k => k.toLowerCase() === p.toLowerCase() || k.toLowerCase().startsWith(p.toLowerCase().replace(/\\?$/, '\\'))),
    readFileSync: p => { const k = Object.keys(files).find(f => f.toLowerCase() === p.toLowerCase()); if (k === undefined) throw new Error('ENOENT ' + p); return files[k]; }
  });
  const reg = values => (cmd, args) => {
    assert.equal(cmd, 'reg');
    const v = values[args[1] + '|' + args[3]];
    return v ? { status: 0, stdout: `\r\n${args[1]}\r\n    ${args[3]}    REG_SZ    ${v}\r\n\r\n` } : { status: 1, stdout: '' };
  };
  const inf = 'F:\\SteamLibrary\\steamapps\\common\\Deadlock\\game\\citadel\\steam.inf';
  const files = {
    'D:\\steam\\steamapps\\libraryfolders.vdf': '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"D:\\\\steam"\n\t}\n\t"2"\n\t{\n\t\t"path"\t\t"F:\\\\SteamLibrary"\n\t}\n}\n',
    'F:\\SteamLibrary\\steamapps\\appmanifest_1422450.acf': '"AppState"\n{\n\t"appid"\t\t"1422450"\n\t"installdir"\t\t"Deadlock"\n}\n',
    [inf]: 'ClientVersion=6861\n'
  };
  const base = { fs: memFs(files), platform: 'win32', spawnSync: reg({ 'HKCU\\Software\\Valve\\Steam|SteamPath': 'd:/steam' }) };
  assert.equal(source2.findDeadlock({ ...base, env: { HPV3_STEAM_INF: 'Y' } }, 'X:\\steam.inf').source, '--installed-steam-inf');
  assert.equal(source2.findDeadlock({ ...base, env: { HPV3_STEAM_INF: 'Y:\\s.inf', HPV3_DEADLOCK_DIR: 'Z:\\D' } }).steamInf, 'Y:\\s.inf');
  assert.equal(source2.findDeadlock({ ...base, env: { HPV3_DEADLOCK_DIR: 'Z:\\D' } }).steamInf, W.join('Z:\\D', 'game', 'citadel', 'steam.inf'));
  const viaSteam = source2.findDeadlock(base);
  assert.deepEqual([viaSteam.steamInf, viaSteam.source], [inf, 'Steam library F:\\SteamLibrary']);
  const viaHklm = source2.findDeadlock({ ...base, spawnSync: reg({ 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam|InstallPath': 'D:\\steam' }) });
  assert.equal(viaHklm.steamInf, inf);
  const scanned = source2.findDeadlock({ ...base, spawnSync: reg({}) });
  assert.deepEqual([scanned.steamInf, scanned.source], [inf, 'drive scan']);
  const none = source2.findDeadlock({ fs: memFs({ 'C:\\x': '' }), spawnSync: reg({}), platform: 'win32' });
  assert.equal(none.steamInf, null);
  assert.deepEqual(none.tried, ['C:\\SteamLibrary\\steamapps\\common\\Deadlock\\game\\citadel\\steam.inf', 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Deadlock\\game\\citadel\\steam.inf']);
});

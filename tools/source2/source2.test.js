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
const { spawn, spawnSync } = require('node:child_process');
const source2 = require('./index');
const { acquireCompilerLock } = require('./lock');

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
  const compiled = job.source + '_compiled', logs = [], spawned = [], order = [], paks = {};
  const act = { stdout: '2 compiled, 0 failed\r\n', stderr: '', exitCode: 0, hang: false, writes: OUTPUTS, ...compiler };
  const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).replace(/\\/g, '/')]));
  const deps = source2.nodeDeps({
    env: { PATH: 'p' }, platform: 'win32', log: m => logs.push(String(m)), sleep: () => new Promise(resolve => setImmediate(resolve)),
    compilerLock: async () => { order.push('lock'); return async () => { order.push('unlock'); }; },
    spawn: (file, args, options) => {
      spawned.push({ file, args, options });
      order.push('compiler');
      fs.writeSync(options.stdio[1], act.stdout);
      fs.writeSync(options.stdio[2], act.stderr);
      for (const file of act.writes) { fs.mkdirSync(path.dirname(path.join(compiled, file)), { recursive: true }); fs.writeFileSync(path.join(compiled, file), 'x'); }
      const child = new EventEmitter();
      child.pid = 42;
      child.kill = () => { child.killed = true; setImmediate(() => child.emit('exit', null, 'SIGTERM')); return true; };
      if (!act.hang) setImmediate(() => child.emit('exit', act.exitCode, null));
      return child;
    },
    spawnSync: (file, args) => {
      if (file === 'taskkill') { order.push(`taskkill ${args.join(' ')}`); return { status: 0 }; }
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
  return { root, at, job, compiled, logs, spawned, order, act, deps, build, compile };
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
  const m = machine(t, { compiler: { stderr: READKEY_STDERR, exitCode: 3762504530, stdout: 'a\r\n2 compiled, 0 failed\r\nPress any key to exit...' } });
  assert.equal(await m.compile(), m.compiled);
  assert.equal(m.spawned[0].options.env.DOTNET_ROLL_FORWARD, 'Major');
  assert.equal(m.deps.env.DOTNET_ROLL_FORWARD, undefined, "the build's own environment is untouched");
  assert.equal(m.spawned[0].options.stdio[0], 'ignore', 'no stdin, so it never waits at its prompt');
  assert.equal(m.logs.filter(l => /DOTNET_ROLL_FORWARD=Major/.test(l)).length, 1);
  assert.ok(m.logs.includes('Compiler exit=-532462766; summary=2 compiled, 0 failed'));
  assert.ok(m.logs.some(l => /Accepted known redirected Console\.ReadKey exit/.test(l)));
  assert.match(fs.readFileSync(path.join(m.job.logs, 'compile.stdout.log'), 'utf8'), /2 compiled, 0 failed/);
});

test('compile: an installed .NET major needs no roll-forward', async t => {
  const m = machine(t, { runtimes: 'Microsoft.NETCore.App 9.0.4 [C:\\x]\n' });
  await m.compile();
  assert.equal(m.spawned[0].options.env.DOTNET_ROLL_FORWARD, undefined);
});

test('compile: any reported failure, a missing summary and an unknown exit are errors', async t => {
  await assert.rejects(machine(t, { compiler: { stdout: '19 compiled, 1 failed\r\n2 compiled, 0 failed' } }).compile(), /reported failures: 19 compiled, 1 failed$/);
  await assert.rejects(machine(t, { compiler: { stdout: '3 compiled, 10 failed' } }).compile(), /reported failures/);
  await assert.rejects(machine(t, { compiler: { stdout: '' } }).compile(), /printed no "N compiled, N failed" summary/);
  await assert.rejects(machine(t, { compiler: { exitCode: 3 } }).compile(), /Unexpected compiler exit 3/);
});

test('compile: the lock is held around the compiler, and given back when it fails, cannot start or times out', async t => {
  const good = machine(t);
  await good.compile();
  assert.deepEqual(good.order, ['lock', 'compiler', 'unlock']);
  const broken = machine(t);
  broken.deps.spawn = () => { const child = new EventEmitter(); setImmediate(() => child.emit('error', new Error('ENOENT'))); return child; };
  await assert.rejects(broken.compile(), /could not start .*ENOENT/);
  assert.deepEqual(broken.order, ['lock', 'unlock']);
  // All outputs are there, but a compiler that never ends is no success. It is stopped with its children before the unlock.
  const slow = machine(t, { compiler: { hang: true } });
  await assert.rejects(slow.compile({ timeoutMs: 20 }), /Source 2 compiler timed out/);
  assert.deepEqual(slow.order, ['lock', 'compiler', 'taskkill /PID 42 /T /F', 'unlock']);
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

// ---- the real lock (a Windows named pipe) ----

const windowsOnly = { skip: process.platform !== 'win32' && 'named pipes are a Windows thing' };
const waitFor = async (what, ready) => {
  for (const end = Date.now() + 20000; !ready();) {
    if (Date.now() > end) assert.fail(`${what} did not happen`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};

test('lock: one owner at a time; waiters say so once and all get their turn', windowsOnly, async () => {
  const pipe = `\\\\.\\pipe\\source2-test-${process.pid}-a`, logs = [];
  let owners = 0, turns = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    const release = await acquireCompilerLock(m => logs.push(m), pipe);
    assert.equal(++owners, 1);
    await new Promise(resolve => setTimeout(resolve, 15));
    owners--;
    turns++;
    await release();
  }));
  assert.equal(turns, 6);
  assert.deepEqual(logs, Array(5).fill('Another Source 2 compile is running; waiting for it to finish.'));
});

test('lock: a killed build leaves it free', windowsOnly, async t => {
  const pipe = `\\\\.\\pipe\\source2-test-${process.pid}-b`;
  const owner = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, 'lock.js'))}).acquireCompilerLock(() => {}, ${JSON.stringify(pipe)}).then(() => console.log('mine'))`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => owner.kill());
  await new Promise(resolve => owner.stdout.once('data', resolve));
  let release = null, waiting = false;
  const mine = acquireCompilerLock(() => { waiting = true; }, pipe).then(r => { release = r; });
  await waitFor('waiting', () => waiting);
  assert.equal(release, null);
  owner.kill();
  await mine;
  await release();
});

// The compiler here is node itself: "node <source folder>" runs the index.js in it.
test('Invoke-Source2Compiler (PowerShell): waits for the same lock, prints the compiler output, throws on failure', windowsOnly, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'source2 ps-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'src'), output = path.join(root, 'src_compiled', 'a.vjs_c');
  fs.mkdirSync(source);
  const compilerDoes = failed => fs.writeFileSync(path.join(source, 'index.js'),
    `const fs = require('fs'); fs.mkdirSync(__dirname + '_compiled'); fs.writeFileSync(__dirname + '_compiled/a.vjs_c', 'x'); console.log('Compiling a.js'); console.log(' OK: 1 compiled, ${failed} failed');`);
  const quote = text => `'${text.replace(/'/g, "''")}'`;
  const run = () => {
    const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      `$ErrorActionPreference = 'Stop'; . ${quote(path.join(__dirname, '..', '..', 'scripts', 'source2_package_pipeline.ps1'))}; ` +
      `try { $r = Invoke-Source2Compiler -CompilerPath ${quote(process.execPath)} -SourceDir ${quote(source)} -RequiredOutputs ${quote(output)} -HiddenWindow; "returned [$r]" } catch { "threw $_" }`],
    { stdio: ['ignore', 'pipe', 'pipe'] });
    const run = { text: '' };
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { run.text += data; });
    run.done = new Promise(resolve => child.on('close', resolve));
    return run;
  };
  compilerDoes(0);
  const release = await acquireCompilerLock(() => {});
  const good = run();
  try { await waitFor('waiting for the lock', () => /waiting for it to finish/.test(good.text)); assert.ok(!fs.existsSync(output)); } finally { await release(); }
  await good.done;
  assert.match(good.text, /Compiling a\.js\r?\n OK: 1 compiled, 0 failed/);
  assert.match(good.text, /returned \[\]/);
  compilerDoes(1);
  const bad = run();
  await bad.done;
  assert.match(bad.text, /\[ERROR\] The compiler reported failures: OK: 1 compiled, 1 failed/);
  assert.match(bad.text, /threw Source 2 compile failed for/);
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

test('Get-DeadlockPath and where.js: the same answer for PowerShell and Python', windowsOnly, () => {
  const env = { ...process.env, DEADLOCK_DIR: 'Z:\\My Games\\Deadlock' };
  const where = what => spawnSync(process.execPath, [path.join(__dirname, 'where.js'), what], { env, encoding: 'utf8' });
  assert.equal(where('gamePak').stdout.trim(), 'Z:\\My Games\\Deadlock\\game\\citadel\\pak01_dir.vpk');
  assert.equal(where('nonsense').status, 2);
  const pipeline = path.join(__dirname, '..', '..', 'scripts', 'source2_package_pipeline.ps1').replace(/'/g, "''");
  const ps = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `. '${pipeline}'; "[$(Get-DeadlockAddonsPath)] [$(Get-DeadlockPath nonsense)]"`], { env, encoding: 'utf8' });
  assert.equal(ps.stdout.trim(), '[Z:\\My Games\\Deadlock\\game\\citadel\\addons] []');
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
  // Every name leads to the same set of paths; DEADLOCK_DIR wins over the older ones.
  const citadel = 'Z:\\D\\game\\citadel';
  for (const env of [{ DEADLOCK_DIR: 'Z:\\D' }, { HPV3_DEADLOCK_DIR: 'Z:\\D' }, { HPV3_STEAM_INF: citadel + '\\steam.inf' }, { DEADLOCK_ADDONS: citadel + '\\addons' }, { DEADLOCK_GAME: 'Z:\\D\\game' }, { OMM_GAME_DIR: 'Z:\\D\\game' }]) {
    const { source, tried, ...paths } = source2.findDeadlock({ ...base, env });
    assert.deepEqual([source, tried], [Object.keys(env)[0], []]);
    assert.deepEqual(paths, { steamInf: citadel + '\\steam.inf', citadel, game: 'Z:\\D\\game', dir: 'Z:\\D', addons: citadel + '\\addons', gamePak: citadel + '\\pak01_dir.vpk', consoleLog: citadel + '\\console.log' });
  }
  assert.equal(source2.findDeadlock({ ...base, env: { DEADLOCK_ADDONS: 'Y:\\my paks', DEADLOCK_DIR: 'Z:\\D' } }).source, 'DEADLOCK_DIR');
  assert.equal(source2.findDeadlock({ ...base, env: { DEADLOCK_ADDONS: 'Y:\\my paks' } }).addons, 'Y:\\my paks', 'that folder, whatever its name');
  const viaSteam = source2.findDeadlock(base);
  assert.equal(viaSteam.gamePak, W.join(W.dirname(inf), 'pak01_dir.vpk'));
  assert.deepEqual([viaSteam.steamInf, viaSteam.source], [inf, 'Steam library F:\\SteamLibrary']);
  const viaHklm = source2.findDeadlock({ ...base, spawnSync: reg({ 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam|InstallPath': 'D:\\steam' }) });
  assert.equal(viaHklm.steamInf, inf);
  const scanned = source2.findDeadlock({ ...base, spawnSync: reg({}) });
  assert.deepEqual([scanned.steamInf, scanned.source], [inf, 'drive scan']);
  const none = source2.findDeadlock({ fs: memFs({ 'C:\\x': '' }), spawnSync: reg({}), platform: 'win32' });
  assert.deepEqual([none.steamInf, none.addons, none.dir], [null, null, null]);
  assert.deepEqual(none.tried, ['C:\\SteamLibrary\\steamapps\\common\\Deadlock\\game\\citadel\\steam.inf', 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Deadlock\\game\\citadel\\steam.inf']);
});

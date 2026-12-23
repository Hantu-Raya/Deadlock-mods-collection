'use strict';
// The release archive and the install, in temp folders. The archive tests use the real 7-Zip, never the game.
//   node --test tools/source2/publish.test.js
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const source2 = require('./index');

function folder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publish test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const logs = [], game = { running: false };
  const deps = source2.nodeDeps({
    log: line => logs.push(line), now: () => new Date(2026, 11, 23, 9, 5, 7, 42).getTime(),
    spawnSync: (file, ...rest) => (file === 'tasklist' ? { status: 0, stdout: game.running ? '"deadlock.exe","42"' : 'INFO: No tasks' } : spawnSync(file, ...rest))
  });
  return { root, put, logs, game, deps, files: (dir = '.') => fs.readdirSync(path.join(root, dir)).sort(), read: name => fs.readFileSync(path.join(root, name), 'utf8') };
}

let sevenZip = null;
try { sevenZip = source2.findSevenZip(source2.nodeDeps()); } catch { /* skipped below */ }

test('writeArchive: holds exactly the entries; an older archive with other files is kept', { skip: !sevenZip && 'no 7-Zip here' }, t => {
  const f = folder(t), archive = path.join(f.root, 'dist', 'mod_v1.7z');
  const write = entries => source2.writeArchive(f.deps, { archive, root: f.root, entries });
  f.put('pak99_dir.vpk', 'one');
  f.put('game\\fonts\\a.ttf', 'font');
  write(['pak99_dir.vpk', 'game\\fonts\\a.ttf']);
  const first = fs.readFileSync(archive);
  fs.utimesSync(path.join(f.root, 'pak99_dir.vpk'), 1, 1);
  write(['pak99_dir.vpk', 'game\\fonts\\a.ttf']);
  assert.deepEqual(fs.readFileSync(archive), first, 'the same files again: untouched');
  f.put('pak99_dir.vpk', 'two');
  write(['pak99_dir.vpk']);
  const kept = f.files('dist').find(name => /^mod_v1\.[0-9a-f]{8}\.7z$/.test(name));
  assert.deepEqual(f.files('dist'), [kept, 'mod_v1.7z'].sort());
  assert.deepEqual(fs.readFileSync(path.join(f.root, 'dist', kept)), first);
  assert.throws(() => write(['pak99_dir.vpk', 'missing.vpk']), /7z failed|instead of/);
  assert.deepEqual(f.files('dist'), [kept, 'mod_v1.7z'].sort(), 'a failure leaves the archive and no rest');
});

test('install: a new pak, the same again, then another one', t => {
  const f = folder(t), file = f.put('build\\pak99_dir.vpk', 'one'), to = path.join(f.root, 'addons');
  assert.throws(() => source2.install(f.deps, { file, folder: to }), /Deadlock folder missing/);
  fs.mkdirSync(to);
  source2.install(f.deps, { file, folder: to });
  source2.install(f.deps, { file, folder: to });
  assert.deepEqual(f.files('addons'), ['pak99_dir.vpk'], 'nothing to back up');
  assert.match(f.logs.at(-1), /Already installed/);
  f.put('build\\pak99_dir.vpk', 'two');
  source2.install(f.deps, { file, folder: to });
  assert.deepEqual(f.files('addons'), ['pak99_dir.vpk', 'pak99_dir.vpk.backup_20261223_090507042']);
  assert.equal(f.read('addons\\pak99_dir.vpk'), 'two');
  assert.equal(f.read('addons\\pak99_dir.vpk.backup_20261223_090507042'), 'one');
  source2.install(f.deps, { file, folder: to, name: 'pak01_dir.vpk' });
  assert.equal(f.read('addons\\pak01_dir.vpk'), 'two');
});

test('install: a running game, a bad copy and a locked pak leave the old pak alone', t => {
  const f = folder(t), file = f.put('pak99_dir.vpk', 'new'), to = path.join(f.root, 'addons');
  f.put('addons\\pak99_dir.vpk', 'old');
  const refused = (message, fsx = {}) => {
    assert.throws(() => source2.install({ ...f.deps, fs: { ...fs, ...fsx } }, { file, folder: to }), message);
    assert.equal(f.read('addons\\pak99_dir.vpk'), 'old');
    assert.ok(!f.files('addons').some(name => name.endsWith('.new')));
  };
  f.game.running = true;
  refused(/Deadlock is running/);
  f.game.running = false;
  refused(/differs from the build/, { copyFileSync: (from, target) => fs.writeFileSync(target, 'half') });
  refused(/Could not replace .*EPERM/, { renameSync: () => { throw new Error('EPERM: operation not permitted'); } });
});

test('Write-ReleaseArchive and Install-Pak (PowerShell): the same steps, and a failure throws', { skip: (process.platform !== 'win32' || !sevenZip) && 'needs Windows and 7-Zip' }, t => {
  const f = folder(t), quote = text => `'${text.replace(/'/g, "''")}'`, at = name => quote(path.join(f.root, name));
  f.put('pak99_dir.vpk', 'one');
  const run = command => spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
    `$ErrorActionPreference = 'Stop'; . ${quote(path.join(__dirname, '..', '..', 'scripts', 'source2_package_pipeline.ps1'))}; try { ${command}; 'fine' } catch { "threw $_" }`], { encoding: 'utf8' }).stdout;
  assert.match(run(`Write-ReleaseArchive -Archive ${at('dist\\a.7z')} -Root ${quote(f.root)} -Entries 'pak99_dir.vpk'`), /Archive -> .*a\.7z\r?\nfine/);
  assert.match(run(`Install-Pak -Path ${at('pak99_dir.vpk')} -Folder ${at('nowhere')}`), /\[ERROR\] (Deadlock folder missing)[^]*threw pak99_dir\.vpk not installed/);
  assert.match(run(`Install-Pak -Path ${at('pak99_dir.vpk')} -Folder $null`), /threw Deadlock not found/);
});

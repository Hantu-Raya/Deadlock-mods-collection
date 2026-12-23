'use strict';
// The last steps of a build: the release .7z and the copy into the game. Both leave what was there intact until the new
// file is complete and checked, and neither ever destroys an older one.
//
// PowerShell builds call Write-ReleaseArchive and Install-Pak (scripts/source2_package_pipeline.ps1), which run
//   node tools/source2/publish.js <job.json>   { "archive": {...} } or { "install": {...} }, the arguments below
const crypto = require('node:crypto');
const path = require('node:path');
const { checkSpawn } = require('./process');

const sha256 = (fsx, file) => crypto.createHash('sha256').update(fsx.readFileSync(file)).digest('hex');

// yyyyMMdd_HHmmssfff, local time.
function stamp(ms) {
  const d = new Date(ms), pad = (n, width = 2) => String(n).padStart(width, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${pad(d.getMilliseconds(), 3)}`;
}

function findSevenZip({ fs, env }) {
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
  const folders = [...String(env[pathKey] || '').split(';').filter(Boolean), 'C:\\Program Files\\7-Zip', 'C:\\Program Files (x86)\\7-Zip'];
  const found = folders.map(folder => path.join(folder, '7z.exe')).find(file => fs.existsSync(file));
  if (!found) throw new Error('7z.exe was not found on PATH or in C:\\Program Files\\7-Zip');
  return found;
}

// The files in an archive: "<path> <crc>" lines, sorted.
function contents(deps, sevenZip, archive) {
  const r = deps.spawnSync(sevenZip, ['l', '-slt', archive], { encoding: 'utf8', windowsHide: true });
  if (checkSpawn(r, '7z') !== 0) throw new Error(`7z failed to list ${archive}`);
  const list = String(r.stdout || '').split(/^-{10}\s*$/m)[1] || '';
  return list.split(/\r?\n\r?\n/).map(block => [/^Path = (.+?)\r?$/m.exec(block), /^CRC = (.*?)\r?$/m.exec(block)])
    .filter(([name]) => name).map(([name, crc]) => `${name[1].replace(/\\/g, '/')} ${crc ? crc[1] : ''}`).sort();
}

// Packs `entries` (paths relative to `root`) into the .7z `archive`, which must then hold exactly them.
// An archive of that name with the same files is left as it is. One with other files may have been posted already,
// so it is kept as <name>.<first 8 digits of its SHA-256>.7z.
function writeArchive(deps, { archive, root, entries, sevenZip = findSevenZip(deps) }) {
  const fsx = deps.fs, fresh = `${archive}.new`;
  fsx.mkdirSync(path.dirname(archive), { recursive: true });
  fsx.rmSync(fresh, { force: true });
  try {
    const r = deps.spawnSync(sevenZip, ['a', '-t7z', '-mx=9', fresh, ...entries], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (checkSpawn(r, '7z') !== 0 || !fsx.existsSync(fresh)) throw new Error(`7z failed for ${archive}: ${String(r.stderr || r.stdout || '').trim()}`);
    const now = contents(deps, sevenZip, fresh), names = now.map(line => line.replace(/ \S*$/, '').toLowerCase());
    const wanted = entries.map(entry => entry.replace(/\\/g, '/').toLowerCase()).sort();
    if (names.join('\n') !== wanted.join('\n')) throw new Error(`${path.basename(archive)} holds ${names.join(', ') || 'nothing'} instead of ${wanted.join(', ')}`);
    if (fsx.existsSync(archive)) {
      if (contents(deps, sevenZip, archive).join('\n') === now.join('\n')) {
        deps.log(`  Archive already has these files -> ${archive}`);
        return archive;
      }
      const kept = archive.replace(/\.7z$/i, '') + `.${sha256(fsx, archive).slice(0, 8)}.7z`;
      fsx.renameSync(archive, kept);
      deps.log(`  Kept the older archive -> ${kept}`);
    }
    fsx.renameSync(fresh, archive);
    deps.log(`  Archive -> ${archive}`);
    return archive;
  } finally {
    fsx.rmSync(fresh, { force: true });
  }
}

function deadlockRunning(deps) {
  const r = deps.spawnSync('tasklist', ['/FI', 'IMAGENAME eq deadlock.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8', windowsHide: true });
  if (checkSpawn(r, 'tasklist') !== 0) throw new Error(`Could not check whether Deadlock is running (tasklist exited ${r.status})`);
  return /deadlock\.exe/i.test(String(r.stdout || ''));
}

// Copies `file` into the game folder `folder` as `name`. Refuses while Deadlock runs. A different file of that name is
// kept as <name>.backup_<time>. The copy is made and hashed under another name, then takes the old one's place in one
// step, so the game never sees half a pak and a failure leaves the old one working.
function install(deps, { file, folder, name = path.basename(file) }) {
  const fsx = deps.fs, target = path.join(folder, name), fresh = `${target}.new`;
  if (!fsx.existsSync(folder)) throw new Error(`Deadlock folder missing: ${folder}`);
  if (deadlockRunning(deps)) throw new Error(`Deadlock is running; close it before installing ${name}`);
  const hash = sha256(fsx, file);
  if (fsx.existsSync(target) && sha256(fsx, target) === hash) {
    deps.log(`  Already installed -> ${target}`);
    return target;
  }
  try {
    fsx.copyFileSync(file, fresh);
    if (sha256(fsx, fresh) !== hash) throw new Error(`The copy of ${name} differs from the build`);
    if (fsx.existsSync(target)) {
      const backup = `${target}.backup_${stamp(deps.now())}`;
      fsx.copyFileSync(target, backup);
      deps.log(`  Backup -> ${backup}`);
    }
    try { fsx.renameSync(fresh, target); }
    catch (err) { throw new Error(`Could not replace ${target} (is a program using it?): ${err.message}`); }
  } finally {
    fsx.rmSync(fresh, { force: true });
  }
  deps.log(`  Installed -> ${target} (SHA-256 ${hash}); restart Deadlock to load it`);
  return target;
}

module.exports = { writeArchive, install, deadlockRunning, findSevenZip };

if (require.main === module) {
  const deps = require('./index').nodeDeps();
  const job = JSON.parse(deps.fs.readFileSync(process.argv[2], 'utf8'));
  try {
    if (job.archive) writeArchive(deps, job.archive);
    if (job.install) install(deps, job.install);
  } catch (err) { console.log(`[ERROR] ${err.message}`); process.exitCode = 1; }
}

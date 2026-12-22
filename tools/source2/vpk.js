'use strict';
// VPK files: packing a folder, listing a pak, checking what is in it, and its 7-Zip archive.
const path = require('node:path');
const { checkSpawn, outputLines } = require('./process');

// Packs a folder into `vpk`.
function pack(deps, vpkTool, dir, vpk) {
  const result = deps.spawnSync(vpkTool, [dir, '-o', vpk, '-s', '--no-progress'], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
  const status = checkSpawn(result, 'vpkeditcli');
  for (const line of [...outputLines(result.stdout), ...outputLines(result.stderr)]) deps.log(line);
  if (status !== 0) throw new Error(`vpkeditcli failed with exit code ${status}`);
  if (!deps.fs.existsSync(vpk)) throw new Error(`VPK not created: ${vpk}`);
}

// What a VPK holds: { lines, paths }: the viewer's lines (a full path, then its CRC and size), and the paths alone.
function list(deps, viewer, vpk) {
  const result = deps.spawnSync(viewer, ['-i', vpk, '--vpk_list'], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const status = checkSpawn(result, 'Source2Viewer');
  if (status !== 0) throw new Error(`Source2Viewer failed to inspect VPK with exit code ${status}`);
  const lines = outputLines(result.stdout).map(l => l.trim()).filter(Boolean);
  return { lines, paths: lines.map(l => l.replace(/ CRC:[0-9a-fA-F]+ size:\d+$/, '')) };
}

// Every file under a folder, as paths relative to it.
function listFiles(fsx, dir) {
  const out = [];
  const walk = current => {
    for (const entry of fsx.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full.slice(dir.length + 1).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out;
}

// Throws unless `actual` is exactly `outputs` (case-insensitive paths) and holds nothing forbidden. `forbidden` are NOT
// paths: each is a case-insensitive piece of one, so '.js' or 'ql_' rejects any path with it (one with a folder also by its
// file name alone).
function checkContents(actual, { outputs, forbidden = [], label = 'VPK' }) {
  for (const piece of forbidden) {
    const needles = [piece, piece.split(/[\\/]/).pop()].filter(Boolean).map(s => s.toLowerCase());
    const hit = actual.find(file => needles.some(needle => file.toLowerCase().includes(needle)));
    if (hit) throw new Error(`${label} contains forbidden asset: ${piece} (${hit})`);
  }
  const without = (list, other) => { const has = new Set(other.map(s => s.toLowerCase())); return list.filter(s => !has.has(s.toLowerCase())); };
  const missing = without(outputs, actual), extra = without(actual, outputs);
  if (missing.length || extra.length || actual.length !== outputs.length) {
    throw new Error(`${label} asset set differs from its exact contract (missing: ${missing.join(', ') || 'none'}; unexpected: ${extra.join(', ') || 'none'})`);
  }
}

// `7z a -t7z`, then (with expectedLeaf) `7z l` must name the packed file.
function archive7z(deps, sevenZip, inputPath, archivePath, expectedLeaf = '') {
  const add = deps.spawnSync(sevenZip, ['a', '-t7z', archivePath, inputPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  if (add.error || add.status !== 0 || !deps.fs.existsSync(archivePath)) throw new Error(`7z failed for ${archivePath}`);
  if (!expectedLeaf) return;
  const list = deps.spawnSync(sevenZip, ['l', archivePath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  if (list.error || list.status !== 0) throw new Error(`7z failed to list ${archivePath}`);
  if (!String(list.stdout || '').toLowerCase().includes(expectedLeaf.toLowerCase())) throw new Error(`7z archive missing expected file: ${expectedLeaf}`);
}

module.exports = { pack, list, listFiles, checkContents, archive7z };

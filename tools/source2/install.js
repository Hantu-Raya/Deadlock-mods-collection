'use strict';
// Finding the Deadlock install (read-only toward the game folder).
const path = require('node:path');

const DEADLOCK_APP_ID = '1422450';
const STEAM_INF_TAIL = ['game', 'citadel', 'steam.inf'];

// `reg query <key> /v <name>` -> the REG_SZ value, or null.
function regValue(spawnSync, key, name) {
  let r;
  try { r = spawnSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true }); } catch { return null; }
  if (!r || r.error || r.status !== 0) return null;
  const m = new RegExp('^\\s*' + name + '\\s+REG_(?:EXPAND_)?SZ\\s+(.+?)\\s*$', 'mi').exec(String(r.stdout || ''));
  return m ? m[1] : null;
}

// Every "path" of a Steam libraryfolders.vdf (VDF strings escape backslashes).
function parseLibraryFolders(text) {
  return [...String(text || '').matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/gi)].map(m => m[1].replace(/\\(.)/g, '$1'));
}

// "installdir" of an appmanifest .acf (default Deadlock).
function manifestInstallDir(text) {
  const m = /"installdir"\s+"((?:[^"\\]|\\.)*)"/i.exec(String(text || ''));
  return m ? m[1].replace(/\\(.)/g, '$1') : 'Deadlock';
}

function steamInfOf(gameDir, P = path) { return P.join(gameDir, ...STEAM_INF_TAIL); }

// The overrides: DEADLOCK_DIR (the install folder, .../common/Deadlock) is the one to use. The others are the names
// single tools had before and still work; `citadel` leads from each to game/citadel.
const OVERRIDES = [
  { name: 'DEADLOCK_DIR', citadel: (P, dir) => P.join(dir, 'game', 'citadel') },
  { name: 'HPV3_STEAM_INF', citadel: (P, file) => P.dirname(file) },
  { name: 'HPV3_DEADLOCK_DIR', citadel: (P, dir) => P.join(dir, 'game', 'citadel') },
  { name: 'DEADLOCK_ADDONS', citadel: (P, dir) => P.dirname(P.resolve(dir)) },
  { name: 'DEADLOCK_GAME', citadel: (P, dir) => P.join(dir, 'citadel') },
  { name: 'OMM_GAME_DIR', citadel: (P, dir) => P.join(dir, 'citadel') }
];

// Finds the Deadlock install. Order: explicit steam.inf, OVERRIDES, Steam libraries (registry SteamPath/InstallPath ->
// libraryfolders.vdf -> appmanifest_1422450.acf), then a drive scan of <X>:\SteamLibrary and
// <X>:\Program Files (x86)\Steam. Returns { steamInf, citadel, game, dir, addons, gamePak, consoleLog, source, tried };
// the paths are null when nothing was found. An explicit file or override is returned even if absent (the caller reports it).
function findDeadlock(deps, flag = null) {
  const { steamInf, citadel, source, tried } = search(deps, flag);
  const P = (deps.platform || process.platform) === 'win32' ? path.win32 : path;
  const root = citadel || (steamInf ? P.dirname(steamInf) : null);
  const inCitadel = name => (root ? P.join(root, name) : null);
  return {
    steamInf: steamInf || inCitadel('steam.inf'), source, tried,
    citadel: root, game: root && P.dirname(root), dir: root && P.dirname(P.dirname(root)),
    addons: source === 'DEADLOCK_ADDONS' ? deps.env.DEADLOCK_ADDONS : inCitadel('addons'),
    gamePak: inCitadel('pak01_dir.vpk'), consoleLog: inCitadel('console.log')
  };
}

function search({ fs, spawnSync, env = {}, platform = process.platform }, flag) {
  const tried = [];
  if (flag) return { steamInf: flag, source: '--installed-steam-inf', tried };
  for (const { name, citadel } of OVERRIDES) {
    if (env[name]) return { steamInf: name === 'HPV3_STEAM_INF' ? env[name] : null, citadel: citadel(platform === 'win32' ? path.win32 : path, env[name]), source: name, tried };
  }
  if (platform !== 'win32') return { steamInf: null, source: 'none', tried: ['(Steam discovery is Windows-only; set DEADLOCK_DIR)'] };
  const P = path.win32;
  const seen = new Set();
  const check = (file, source) => {
    const key = P.resolve(file).toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    tried.push(file);
    return fs.existsSync(file) ? { steamInf: file, source, tried } : null;
  };
  const roots = [regValue(spawnSync, 'HKCU\\Software\\Valve\\Steam', 'SteamPath'), regValue(spawnSync, 'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath')]
    .filter(Boolean).map(p => P.normalize(p));
  const libraries = [];
  for (const steamRoot of roots) {
    libraries.push(steamRoot);
    const vdf = P.join(steamRoot, 'steamapps', 'libraryfolders.vdf');
    try { libraries.push(...parseLibraryFolders(fs.readFileSync(vdf, 'utf8')).map(p => P.normalize(p))); } catch { /* no vdf */ }
  }
  for (const library of libraries) {
    const manifest = P.join(library, 'steamapps', `appmanifest_${DEADLOCK_APP_ID}.acf`);
    if (!fs.existsSync(manifest)) continue;
    let dir = 'Deadlock';
    try { dir = manifestInstallDir(fs.readFileSync(manifest, 'utf8')); } catch { /* default */ }
    const hit = check(steamInfOf(P.join(library, 'steamapps', 'common', dir), P), 'Steam library ' + library);
    if (hit) return hit;
  }
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const drive = letter + ':\\';
    if (!fs.existsSync(drive)) continue;
    for (const base of [P.join(drive, 'SteamLibrary'), P.join(drive, 'Program Files (x86)', 'Steam')]) {
      const hit = check(steamInfOf(P.join(base, 'steamapps', 'common', 'Deadlock'), P), 'drive scan');
      if (hit) return hit;
    }
  }
  return { steamInf: null, source: 'none', tried };
}

module.exports = { findDeadlock };

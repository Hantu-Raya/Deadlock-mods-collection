'use strict';
// The repo's Source 2 build module: from a source folder to a checked VPK. Every Node build uses it, none runs the
// compiler, the packer or the viewer itself. PowerShell builds compile through compile.js.
//
//   const source2 = require('<repo>/tools/source2');
//   await source2.buildVpk(source2.nodeDeps(), {
//     source: '<folder with panorama/ or scripts/ in it>', vpk: '<out>/pakNN_dir.vpk', logs: '<folder for the logs>',
//     outputs: ['panorama/scripts/x.vjs_c', ...], forbidden: ['.js'], label: 'pakNN' });
//
// A build with steps of its own in between (scripts/build-abilities.js) uses the parts: compile, pack, list,
// checkContents. writeArchive and install (publish.js) make the release .7z and put a pak into the game. findDeadlock finds the game; probeCompiler tells whether the compiler can start.
// One compile runs at a time on this PC (lock.js).
// deps carries fs, spawn, spawnSync, env, platform, log, now, sleep and compilerLock, so tests run without the tools or the game.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { checkSpawn, outputLines } = require('./process');
const { probeCompiler, compile } = require('./compiler');
const { acquireCompilerLock } = require('./lock');
const { pack, list, listFiles, checkContents } = require('./vpk');
const { writeArchive, install, deadlockRunning, findSevenZip } = require('./publish');
const { findDeadlock } = require('./install');

const REPO = path.resolve(__dirname, '..', '..');

function nodeDeps(extra = {}) {
  return {
    fs,
    spawn: childProcess.spawn,
    spawnSync: childProcess.spawnSync,
    env: process.env,
    execPath: process.execPath,
    platform: process.platform,
    log: (...a) => console.log(...a),
    warn: message => console.warn(`WARNING: ${message}`),
    now: () => Date.now(),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    compilerLock: acquireCompilerLock,
    ...extra
  };
}

// Where the tools may be, the preferred place first.
function toolPaths(root = REPO) {
  return {
    compiler: path.join(root, 'sr2compiler', 'New folder.exe'),
    vpkTools: [path.join(root, 'vpk cli', 'vpkeditcli.exe'), path.join(root, 'passive_items_mod', 'compiler', 'vpkeditcli.exe')],
    viewers: [path.join(root, '.tmp', 'vrf-cli-19.2', 'Source2Viewer-CLI.exe'), path.join(root, '.tmp', 'source2viewer-cli', 'Source2Viewer-CLI.exe')]
  };
}

// The first candidate that exists.
function findTool(candidates, toolName, fsx) {
  for (const candidate of candidates) if (candidate && fsx.existsSync(candidate)) return candidate;
  throw new Error(`${toolName} not found. Checked: ${candidates.join(', ')}`);
}

// { compiler, vpkTool, viewer } for buildVpk. (A compiler that is not there fails when it is started, with its path.)
function findTools(deps, root = REPO) {
  const at = toolPaths(root);
  return { compiler: at.compiler, vpkTool: findTool(at.vpkTools, 'vpkeditcli.exe', deps.fs), viewer: findTool(at.viewers, 'Source2Viewer-CLI.exe', deps.fs) };
}

const writeLines = (fsx, file, lines) => fsx.writeFileSync(file, lines.map(l => l + '\r\n').join(''), 'utf8');

// Compiles `source` and packs it into `vpk`; throws unless both the compiled files and the pak hold exactly `outputs`
// (plus the files of `raw`) and nothing forbidden. Returns the pak's paths.
//   logs: compile.stdout.log, compile.stderr.log, vpk-listing.full.txt (before the check) and vpk-listing.txt (after it)
//   raw: a folder whose files ship as they are, beside the compiled ones
//   tools: findTools' result, when the caller looked them up before its own work
//   mark(step): called as 'compile', 'pack' and 'verify' start
async function buildVpk(deps, { source, vpk, logs, outputs, forbidden = [], raw = null, label = 'VPK', tools = findTools(deps), mark = () => {} }) {
  const fsx = deps.fs;
  mark('compile');
  fsx.rmSync(vpk, { force: true });
  const compiled = await compile(deps, { compiler: tools.compiler, source, logs, outputs });
  checkContents(listFiles(fsx, compiled), { outputs, label: `${label} compiled` });
  const extra = raw && fsx.existsSync(raw) ? listFiles(fsx, raw) : [];
  for (const file of extra) {
    fsx.mkdirSync(path.dirname(path.join(compiled, file)), { recursive: true });
    fsx.copyFileSync(path.join(raw, file), path.join(compiled, file));
  }
  mark('pack');
  pack(deps, tools.vpkTool, compiled, vpk);
  mark('verify');
  const { lines, paths } = list(deps, tools.viewer, vpk);
  writeLines(fsx, path.join(logs, 'vpk-listing.full.txt'), lines);
  checkContents(paths, { outputs: [...outputs, ...extra], forbidden, label });
  writeLines(fsx, path.join(logs, 'vpk-listing.txt'), paths);
  deps.log(`VPK exact asset set (${paths.length}):`);
  for (const line of paths) deps.log(line);
  return paths;
}

module.exports = {
  buildVpk, nodeDeps, toolPaths, findTool, findTools,
  compile, pack, list, checkContents,
  writeArchive, install, deadlockRunning, findSevenZip,
  findDeadlock, probeCompiler, checkSpawn, outputLines
};

#!/usr/bin/env node
'use strict';
// Local fork of the abilities pak03 build ("yesBehaviour", GameBanana 601444) plus the Shiv dash camera.
// Never edits abilities/ or the published archives: it copies abilities/scripts (VData baselines and
// transforms) into its own src/, reuses the steps exported by scripts/build-abilities.js, and writes only
// under abilities_shiv_fork/. Only one scripts/abilities.vdata_c is used in game, so this pak replaces the
// installed pak03 (the original installed pak is backed up once to backup/).
//
//   node abilities_shiv_fork/build.js [stock|zoom|swoop] [nolag | lag=<seconds>] [keep] [--deploy] [--game-pak <citadel\pak01_dir.vpk>]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const A = require('../scripts/build-abilities.js');

const FORK = __dirname;
const REPO = path.resolve(FORK, '..');
const ORIGINAL_SCRIPTS = path.join(REPO, 'abilities', 'scripts');

const deps = {
  fs, spawn: childProcess.spawn, spawnSync: childProcess.spawnSync, env: process.env, platform: process.platform,
  fetch: (...a) => fetch(...a), tmpdir: os.tmpdir, newId: () => crypto.randomUUID().replace(/-/g, ''),
  log: (...a) => console.log(...a), now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms))
};

async function main(argv) {
  const words = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--game-pak');
  const nolag = words.includes('nolag');
  const lagArg = words.find(w => /^lag=\d*\.?\d+$/.test(w));
  const keep = words.includes('keep');
  const variant = words.find(w => w !== 'nolag' && w !== 'keep' && w !== lagArg) || 'zoom';
  if (nolag && lagArg) throw new Error('nolag and lag= exclude each other');
  if (!['stock', 'zoom', 'swoop'].includes(variant)) throw new Error(`unknown variant ${variant} (stock|zoom|swoop)`);
  const tag = variant + (nolag ? '_nolag' : '') + (lagArg ? '_lag' + lagArg.slice(4) : '') + (keep ? '_keep' : '');
  const deploy = argv.includes('--deploy');
  const gi = argv.indexOf('--game-pak');
  const gamePak = A.resolveGamePak({ gamePak: gi >= 0 ? argv[gi + 1] : null }, deps);

  const base = A.repoPaths(REPO, gamePak, A.dateTagOf(deps.now()));
  const paths = {
    ...base,
    modSrc: path.join(FORK, 'src'),
    modScripts: path.join(FORK, 'src', 'scripts'),
    modCompiled: path.join(FORK, 'src_compiled'), // the compiler writes <source>_compiled
    pakSpecs: []
  };
  const tools = A.resolveTools(paths, deps);
  const spec = {
    name: 'pak03', stageDir: path.join(FORK, 'stage'), vpkOut: path.join(FORK, 'out', 'pak03_dir.vpk'),
    inputFile: 'abilities.vdata', compiledSource: path.join(paths.modCompiled, 'scripts', 'abilities.vdata_c')
  };
  const ctx = { paths, tools, baselineDir: path.join(deps.tmpdir(), 'abilities_shiv_fork_' + deps.newId()), stockVData: null };
  fs.mkdirSync(ctx.baselineDir, { recursive: true });

  // fresh copy of the original module's sources (read only there)
  fs.rmSync(paths.modSrc, { recursive: true, force: true });
  fs.mkdirSync(paths.modScripts, { recursive: true });
  for (const f of fs.readdirSync(ORIGINAL_SCRIPTS)) {
    if (/\.(py|vdata)$/.test(f)) fs.copyFileSync(path.join(ORIGINAL_SCRIPTS, f), path.join(paths.modScripts, f));
  }

  ctx.stockVData = path.join(ctx.baselineDir, 'stock_abilities.vdata_c');
  const ex = deps.spawnSync(tools.vpkeditcli, ['--no-progress', '--extract', 'scripts/abilities.vdata_c', '--output', ctx.stockVData, paths.stockPak01]);
  if (ex.status !== 0 || !fs.existsSync(ctx.stockVData)) throw new Error(`could not extract stock abilities.vdata_c from ${paths.stockPak01}`);

  // the original pak03 steps, then the Shiv dash camera
  await A.runAbilityScript(deps, ctx, 'apply_healthbar_status_overrides.py', 'abilities.vdata');
  await A.runAbilityScript(deps, ctx, 'apply_healthbar_status_overrides.py', 'abilities2.vdata');
  await A.runAbilityScript(deps, ctx, 'active.py', 'abilities.vdata');
  A.verifyBehaviorState(deps, ctx, 'abilities.vdata', 'enabled');
  const r = deps.spawnSync(tools.python, [path.join(FORK, 'shiv_dash_camera.py'), path.join(paths.modScripts, 'abilities.vdata'), variant, ...(nolag ? ['nolag'] : []), ...(lagArg ? [lagArg] : []), ...(keep ? ['keep'] : [])], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('shiv_dash_camera.py failed');

  await A.compileAbilities(deps, ctx, spec);
  fs.mkdirSync(path.dirname(spec.vpkOut), { recursive: true });
  A.stageAndPack(deps, ctx, spec);
  const kept = path.join(FORK, 'out', `pak03_shiv_${tag}.vpk`);
  fs.copyFileSync(spec.vpkOut, kept);
  fs.rmSync(spec.stageDir, { recursive: true, force: true });
  deps.log(`[built] ${kept}`);

  if (deploy) {
    const t = deps.spawnSync('tasklist', ['/FI', 'IMAGENAME eq deadlock.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    if (/^"deadlock\.exe"/im.test(String(t.stdout || ''))) throw new Error('Deadlock is running; close it before --deploy');
    const target = path.join(paths.addons, 'pak03_dir.vpk');
    const backup = path.join(FORK, 'backup', 'pak03_dir.original.vpk');
    if (fs.existsSync(target) && !fs.existsSync(backup)) {
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(target, backup);
      deps.log(`[backup] ${backup}`);
    }
    fs.copyFileSync(kept, target);
    deps.log(`[deploy] ${target}`);
  }
}

main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });

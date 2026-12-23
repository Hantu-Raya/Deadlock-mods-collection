'use strict';
// The Source 2 compiler (sr2compiler\New folder.exe): its .NET runtime, one run of it, and what its exit means.
const path = require('node:path');
const { outputLines, readText } = require('./process');

// Redirected Console.ReadKey crash: CLR unhandled-exception code 0xE0434352 (-532462766 signed).
const READKEY_EXIT = -532462766;
const COMPILE_TIMEOUT_MS = 180 * 1000;

// The compiler's <name>.runtimeconfig.json (falls back to any *.runtimeconfig.json beside it).
function readRuntimeConfig(exePath, fs) {
  const dir = path.dirname(exePath);
  let file = path.join(dir, path.basename(exePath).replace(/\.exe$/i, '') + '.runtimeconfig.json');
  if (!fs.existsSync(file)) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(name => /\.runtimeconfig\.json$/i.test(name)).sort(); } catch { /* dir missing */ }
    if (!names.length) return null;
    file = path.join(dir, names[0]);
  }
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  const options = json.runtimeOptions || {};
  const framework = options.framework || (Array.isArray(options.frameworks) ? options.frameworks[0] : null);
  if (!framework || !framework.name || !framework.version) throw new Error(`${file} names no framework`);
  return { file, name: framework.name, version: framework.version, major: Number.parseInt(framework.version, 10) };
}

// `dotnet --list-runtimes` lines: "Microsoft.NETCore.App 10.0.14 [C:\...]".
function parseListRuntimes(text) {
  const runtimes = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(\S+)\s+(\d+)\.(\d+)\.(\S+)\s+\[/.exec(line);
    if (m) runtimes.push({ name: m[1], version: `${m[2]}.${m[3]}.${m[4]}`, major: Number(m[2]) });
  }
  return runtimes;
}

// Candidate dotnet hosts: PATH first, then DOTNET_ROOT and the default Windows install.
function dotnetCandidates(env) {
  const list = ['dotnet'];
  if (env.DOTNET_ROOT) list.push(path.join(env.DOTNET_ROOT, 'dotnet.exe'));
  for (const key of ['ProgramFiles', 'ProgramW6432']) if (env[key]) list.push(path.join(env[key], 'dotnet', 'dotnet.exe'));
  return [...new Set(list)];
}

function listRuntimes({ spawnSync, env }) {
  for (const exe of dotnetCandidates(env)) {
    let result;
    try { result = spawnSync(exe, ['--list-runtimes'], { encoding: 'utf8', env, windowsHide: true }); } catch { continue; }
    if (result && !result.error && result.status === 0) return { host: exe, runtimes: parseListRuntimes(result.stdout) };
  }
  return { host: null, runtimes: [] };
}

// present: the required major is installed; roll-forward: only a higher major is, so the compiler needs
// DOTNET_ROLL_FORWARD=Major; missing: nothing usable (or no dotnet host to ask).
function decideRuntime(config, runtimes, env = {}) {
  const same = runtimes.filter(r => r.name === config.name);
  const exact = same.filter(r => r.major === config.major);
  if (exact.length) return { status: 'present', env: {}, detail: `${config.name} ${exact.map(r => r.version).join(', ')} satisfies ${config.version}` };
  const higher = same.filter(r => r.major > config.major).sort((a, b) => a.major - b.major);
  if (higher.length) {
    const target = higher[0];
    const preset = env.DOTNET_ROLL_FORWARD;
    return {
      status: 'roll-forward',
      target,
      env: preset ? {} : { DOTNET_ROLL_FORWARD: 'Major' },
      detail: `${config.name} ${config.major}.x missing; ${target.version} available via DOTNET_ROLL_FORWARD=Major` + (preset ? ` (DOTNET_ROLL_FORWARD=${preset} already set)` : ''),
      logLine: preset
        ? `Compiler needs .NET ${config.major} (${config.name}); not installed, DOTNET_ROLL_FORWARD=${preset} is already set, so it runs on ${target.version}.`
        : `Compiler needs .NET ${config.major} (${config.name}); not installed, so it runs on ${target.version} with DOTNET_ROLL_FORWARD=Major (compiler process only).`
    };
  }
  const have = same.map(r => r.version).join(', ') || 'none';
  return { status: 'missing', env: {}, detail: `${config.name} ${config.major}.x or higher not installed (found: ${have})` };
}

// { status, env, detail, logLine }: whether the compiler can start here (decideRuntime), or no-compiler, no-dotnet, unknown.
function probeCompiler(compilerPath, { fs, spawnSync, env }) {
  if (!fs.existsSync(compilerPath)) return { status: 'no-compiler', env: {}, detail: `${compilerPath} not found` };
  let config;
  try { config = readRuntimeConfig(compilerPath, fs); }
  catch (err) { return { status: 'unknown', env: {}, detail: `runtimeconfig unreadable: ${err.message}` }; }
  if (!config) return { status: 'unknown', env: {}, detail: 'no *.runtimeconfig.json beside the compiler (self-contained or not .NET)' };
  const { host, runtimes } = listRuntimes({ spawnSync, env });
  if (!host) return { status: 'no-dotnet', config, env: {}, detail: `requires ${config.name} ${config.version}; 'dotnet --list-runtimes' unavailable` };
  return { config, host, runtimes, ...decideRuntime(config, runtimes, env) };
}

function tail(text, lines = 20) {
  const all = String(text || '').replace(/\s+$/, '').split(/\r?\n/);
  return all.slice(-lines).join('\n');
}

// One-line cause for known compiler-launch failures, or null.
function compilerFailureCause(text) {
  const s = String(text || '');
  if (/You must install or update \.NET/i.test(s)) {
    const fw = /Framework:\s*'([^']+)',\s*version\s*'([^']+)'/i.exec(s);
    const need = fw ? `${fw[1]} ${fw[2]}` : 'its .NET runtime';
    return `Cause: the compiler could not start because ${need} is not installed; install that .NET major, or a higher one (the build then sets DOTNET_ROLL_FORWARD=Major).`;
  }
  return null;
}

// The error thrown when compiled outputs are missing: list, cause, then both log tails.
function formatMissingOutputs(missing, { stdoutText = '', stderrText = '', lines = 20 } = {}) {
  const parts = [`Missing compiled outputs: ${missing.join(', ')}`];
  const cause = compilerFailureCause(stderrText) || compilerFailureCause(stdoutText);
  if (cause) parts.push(cause);
  parts.push(`--- compile.stderr.log (last ${lines} lines) ---`, tail(stderrText, lines) || '(empty)');
  parts.push(`--- compile.stdout.log (last ${lines} lines) ---`, tail(stdoutText, lines) || '(empty)');
  return parts.join('\n');
}

const summaries = stdoutText => outputLines(stdoutText).filter(l => /compiled, \d+ failed/.test(l)).map(l => l.trim());

// Judges a finished compile: required outputs, then the summary, then the exit. Returns a note to log, or null.
function judgeCompile({ exitCode, missing, stdoutText, stderrText }) {
  if (missing.length) throw new Error(formatMissingOutputs(missing, { stdoutText, stderrText }));
  const found = summaries(stdoutText);
  if (!found.length) throw new Error('The compiler printed no "N compiled, N failed" summary');
  const failed = found.filter(l => !/\b0 failed\b/.test(l));
  if (failed.length) throw new Error(`The compiler reported failures: ${failed.join('; ')}`);
  if (exitCode === 0) return null;
  if ((exitCode | 0) !== READKEY_EXIT || !/System\.InvalidOperationException/.test(stderrText) || !/System\.ConsolePal\.ReadKey/.test(stderrText)) {
    throw new Error(`Unexpected compiler exit ${exitCode | 0}: ${stderrText}`);
  }
  return 'Accepted known redirected Console.ReadKey exit after 0 failed and all required outputs.';
}

// Where the compiler writes: beside the source folder, under this name. The caller has no say in it.
const compiledDir = source => source + '_compiled';

// Runs the compiler to its end and returns its exit code. It ends with "Press any key to exit..."; without a stdin that
// is the known ReadKey crash, so it never waits. A run past the timeout is stopped together with the resourcecompiler
// it started, so nothing still writes when the lock goes to the next build.
async function run(deps, { compiler, source, env, stdoutPath, stderrPath, timeoutMs }) {
  const outFd = deps.fs.openSync(stdoutPath, 'w');
  const errFd = deps.fs.openSync(stderrPath, 'w');
  let child;
  try {
    child = deps.spawn(compiler, [source], { env, stdio: ['ignore', outFd, errFd], windowsHide: true });
  } finally {
    deps.fs.closeSync(outFd);
    deps.fs.closeSync(errFd);
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    deps.spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    child.kill();
  }, timeoutMs);
  try {
    const exitCode = await new Promise((resolve, reject) => {
      child.on('exit', resolve);
      child.on('error', err => reject(new Error(`Source 2 compiler could not start (${compiler}): ${err.message}`)));
    });
    if (timedOut) throw new Error(`Source 2 compiler timed out after ${Math.round(timeoutMs / 1000)} seconds`);
    return exitCode;
  } finally {
    clearTimeout(timer);
  }
}

// Compiles the folder `source` and returns the folder it wrote (cleared first: an old output cannot count as success).
// Holds the compiler lock (lock.js) for the whole run; waiting for it does not count toward timeoutMs.
// outputs: the files that must come out, relative to it. stdout and stderr go to <logs>/compile.{stdout,stderr}.log.
// DOTNET_ROLL_FORWARD=Major is set for the compiler only, when its .NET major is missing.
async function compile(deps, { compiler, source, logs, outputs, timeoutMs = COMPILE_TIMEOUT_MS }) {
  const fsx = deps.fs;
  const compiled = compiledDir(source);
  const stdoutPath = path.join(logs, 'compile.stdout.log');
  const stderrPath = path.join(logs, 'compile.stderr.log');
  const runtime = probeCompiler(compiler, deps);
  if (runtime.status === 'roll-forward') deps.log(runtime.logLine);
  const release = await deps.compilerLock(deps.log);
  let exitCode;
  try {
    fsx.rmSync(compiled, { recursive: true, force: true });
    exitCode = await run(deps, { compiler, source, env: { ...deps.env, ...runtime.env }, stdoutPath, stderrPath, timeoutMs });
  } finally {
    await release();
  }
  const stdoutText = readText(fsx, stdoutPath);
  const stderrText = readText(fsx, stderrPath);
  deps.log(`Compiler exit=${exitCode === null ? '' : exitCode | 0}; summary=${summaries(stdoutText).at(-1) || ''}`);
  const missing = outputs.filter(asset => !fsx.existsSync(path.join(compiled, asset)));
  const note = judgeCompile({ exitCode, missing, stdoutText, stderrText });
  if (note) deps.log(note);
  return compiled;
}

module.exports = { probeCompiler, compiledDir, compile };

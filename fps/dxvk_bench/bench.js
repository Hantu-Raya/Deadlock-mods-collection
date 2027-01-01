'use strict';
// A/B benchmark of Direct3D 11 implementations (native driver, DXVK builds and their settings) for Deadlock.
// Every run: swap DLLs, clear shader caches, start the game with no map (it lands in dl_hideout), warm up,
// record one window with r_low_latency 1 and one with 0 using PresentMon, quit. The installed DLLs are restored at the end.
// Usage and metric notes: README.md next to this file.
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { findDeadlock, nodeDeps } = require('../../tools/source2');

const PRESENTMON = process.env.PRESENTMON || 'E:/tools/presentmon/PresentMon-2.6.0-x64.exe';
const LAUNCHER = process.env.DEADLOCK_LAUNCHER || path.join(os.homedir(), 'Desktop', 'dead.bat');
const RUNS = process.env.DXVK_BENCH_RUNS || 'E:/dxvk-deadlock/runs';
const SWAPPED = ['d3d11.dll', 'dxgi.dll', 'amdxx64.dll', 'dxvk.conf'];   // everything an arm may provide
const SESSION = 'DxvkBench';
const MAP = 'dl_hideout';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const qpcMs = () => Number(process.hrtime.bigint()) / 1e6;                // same clock as PresentMon --qpc_time_ms
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);

function paths() {
  const found = findDeadlock(nodeDeps());
  if (!found.game) throw new Error('Deadlock not found; set DEADLOCK_DIR');
  return { game: found.game, bin: path.join(found.game, 'bin', 'win64'), citadel: found.citadel, log: path.join(found.citadel, 'console.log') };
}

function gamePids() {
  const out = spawnSync('tasklist', ['/FI', 'IMAGENAME eq deadlock.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).stdout;
  return [...out.matchAll(/"deadlock\.exe","(\d+)"/gi)].map(m => +m[1]);
}

// ---------- arms ----------
function loadArms(file, used) {
  const arms = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const name of used) {
    const arm = arms[name];
    if (!arm) throw new Error(`no arm "${name}" in ${file}`);
    if (!arm.dir) continue;                                              // native driver
    for (const dll of ['d3d11.dll', 'dxgi.dll'])
      if (!fs.existsSync(path.join(arm.dir, dll))) throw new Error(`arm ${name}: ${dll} missing in ${arm.dir}`);
  }
  return arms;
}

const confText = conf => Object.entries(conf || {}).map(([k, v]) => `${k} = ${v}\n`).join('');

function installArm(bin, arm) {
  for (const f of SWAPPED) fs.rmSync(path.join(bin, f), { force: true });
  const hashes = {};
  if (arm.dir) {
    for (const f of SWAPPED.slice(0, 3)) {
      const src = path.join(arm.dir, f);
      if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(bin, f)); hashes[f] = sha(path.join(bin, f)); }
    }
    if (arm.conf) fs.writeFileSync(path.join(bin, 'dxvk.conf'), confText(arm.conf));
  }
  return hashes;
}

// The launcher rewrites every video.txt it knows; a low-resolution set must not leave its window size behind.
function videoFiles() {
  const reg = spawnSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8' }).stdout.match(/REG_SZ\s+(.+)/)?.[1].trim();
  const users = path.join(reg || '', 'userdata');
  if (!reg || !fs.existsSync(users)) return [];
  return fs.readdirSync(users).map(u => path.join(users, u, '1422450', 'local', 'cfg', 'video.txt')).filter(f => fs.existsSync(f));
}

// The original files are kept outside the game folder until they are back in place, so `restore` works after a crash.
const held = () => path.join(RUNS, 'held');
function holdOriginals(bin) {
  if (fs.existsSync(held())) throw new Error(`originals are still held in ${held()}; run "node bench.js restore" first`);
  const tmp = held() + '.partial', index = {};
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of SWAPPED) {
    const src = path.join(bin, f);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(tmp, f)); index[f] = sha(src); }
  }
  const video = Object.fromEntries(videoFiles().map(f => [f, fs.readFileSync(f, 'latin1')]));
  fs.writeFileSync(path.join(tmp, 'index.json'), JSON.stringify({ files: index, video }, null, 1));
  fs.renameSync(tmp, held());
}

function restore(bin) {
  if (!fs.existsSync(held())) return 'nothing held';
  if (gamePids().length) throw new Error('Deadlock is running; close it, then run restore');
  const { files: index, video } = JSON.parse(fs.readFileSync(path.join(held(), 'index.json'), 'utf8'));
  for (const [f, text] of Object.entries(video)) fs.writeFileSync(f, text, 'latin1');
  for (const f of SWAPPED) fs.rmSync(path.join(bin, f), { force: true });
  for (const [f, hash] of Object.entries(index)) {
    fs.copyFileSync(path.join(held(), f), path.join(bin, f));
    if (sha(path.join(bin, f)) !== hash) throw new Error(`restore check failed for ${f}; originals stay in ${held()}`);
  }
  fs.rmSync(held(), { recursive: true });
  return `restored ${Object.keys(index).join(', ') || 'native (no files)'} and ${Object.keys(video).length} video.txt`;
}

// ---------- shader caches ----------
function cacheDirs(game) {
  const local = process.env.LOCALAPPDATA, dirs = {
    amdDx: path.join(local, 'AMD', 'DxCache'), amdDxc: path.join(local, 'AMD', 'DxcCache'),
    amdVk: path.join(local, 'AMD', 'VkCache'), amdOgl: path.join(local, 'AMD', 'OglCache'),
    d3d: path.join(local, 'D3DSCache'), dxvk: path.join(local, 'dxvk'),
    deadlock: path.join(game, 'citadel', 'shadercache'),
    steam: path.resolve(game, '..', '..', '..', 'shadercache', '1422450')
  };
  return dirs;
}

function clearCaches(game) {
  const report = {};
  for (const [name, dir] of Object.entries(cacheDirs(game))) {
    const r = report[name] = { files: 0, bytes: 0, locked: 0 };
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const file = path.join(e.parentPath, e.name);
      try { const { size } = fs.statSync(file); fs.unlinkSync(file); r.files++; r.bytes += size; }
      catch { r.locked++; }                                              // in use by another program
    }
  }
  return report;
}

// A primed cache is what an arm's own cold run left behind. Measured runs clear everything, then put it back.
const PRIMED = ['amdDx', 'amdDxc', 'amdVk', 'd3d', 'dxvk', 'deadlock'];
function saveCaches(game, to) {
  fs.rmSync(to, { recursive: true, force: true });
  for (const n of PRIMED) copyReadable(cacheDirs(game)[n], path.join(to, n));
}
function loadCaches(game, from) { for (const n of PRIMED) copyReadable(path.join(from, n), cacheDirs(game)[n]); }
function copyReadable(from, to) {
  if (!fs.existsSync(from)) return;
  for (const e of fs.readdirSync(from, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const src = path.join(e.parentPath, e.name), dst = path.join(to, path.relative(from, src));
    try { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); } catch { /* locked by another program, so not the game's */ }
  }
}

// ---------- game ----------
class Console {                                                          // VConsole, send only; replies are read from console.log
  async open(timeoutMs) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      try {
        this.socket = await new Promise((ok, no) => { const s = net.connect(29000, '127.0.0.1', () => ok(s)); s.once('error', no); });
        break;
      } catch (e) { if (Date.now() > end) throw new Error('VConsole did not open: ' + e.message); await sleep(1000); }
    }
    this.socket.on('data', () => {}); this.socket.on('error', () => {});
    await sleep(1000);
  }
  send(cmd) {
    const body = Buffer.from(cmd + '\0'), head = Buffer.alloc(12);
    head.write('CMND', 0, 'latin1'); head.writeUInt32BE(0x00D40000, 4); head.writeUInt16BE(body.length + 12, 8);
    this.socket.write(Buffer.concat([head, body]));
  }
  close() { this.socket?.destroy(); }
}

// Plays a demo from a fixed tick, so every run renders the same fight.
async function startDemo(con, p, demo, tick) {
  const mark = () => readLog(p.log).length, since = n => readLog(p.log).slice(n);
  let at = mark();
  con.send(`playdemo ${demo}`);
  await waitFor(`demo ${demo}`, 240000, () => /Host activate: Playing Demo/.test(since(at)));   // earlier log lines are too early to seek
  await sleep(8000);
  con.send('demo_pause'); await sleep(4000);
  at = mark();
  con.send(`demo_gototick ${tick}`);
  await waitFor(`demo tick ${tick}`, 120000, () => since(at).includes(`skipping to demo tick ${tick}`));
  await sleep(6000);
  con.send('demo_resume');
}

const readLog = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
async function waitFor(what, timeoutMs, test) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = test();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(500);
  }
}

async function launch(p, opts, out) {
  fs.rmSync(p.log, { force: true });
  const args = ['-drop', '+map', '-drop', 'new_player_basics', '-vconsole', '-insecure'];
  if (opts.windowed) args.push('-windowed', '-res', opts.res);
  const r = spawnSync('cmd', ['/d', '/s', '/c', `""${LAUNCHER}" ${args.join(' ')}"`], { windowsVerbatimArguments: true, encoding: 'utf8', timeout: 60000 });
  fs.writeFileSync(path.join(out, 'launcher.txt'), `${r.stdout || ''}${r.stderr || ''}${r.error || ''}`);
  if (r.status) throw new Error(`launcher returned ${r.status}: ${r.stdout}`);
  return waitFor('deadlock.exe', 90000, () => gamePids()[0]);
}

const inHideout = log => {
  const i = log.lastIndexOf(`Map: "${MAP}"`);
  return i >= 0 && /ChangeGameState: GameInProgress/.test(log.slice(i));
};

function processSample(pid) {
  const cmd = `$p=Get-Process -Id ${pid}; '{0} {1}' -f $p.TotalProcessorTime.TotalMilliseconds, $p.PrivateMemorySize64`;
  const [cpu, mem] = spawnSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).stdout.trim().split(' ').map(Number);
  return { t: qpcMs(), cpu, mem };
}

function screenshot(file) {
  const ps = `Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; ` +
    `$g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps], { timeout: 20000 });
}

function startPresentMon(pid, out) {
  const proc = spawn(PRESENTMON, ['--process_id', String(pid), '--output_file', path.join(out, 'presentmon.csv'), '--no_console_stats', '--qpc_time_ms',
    '--track_pc_latency', '--stop_existing_session', '--session_name', SESSION, '--terminate_on_proc_exit'], { stdio: ['ignore', fs.openSync(path.join(out, 'presentmon.log'), 'w'), 'inherit'] });
  return proc;
}
function stopPresentMon() { spawnSync(PRESENTMON, ['--terminate_existing_session', '--session_name', SESSION], { timeout: 30000 }); }

async function quitGame(pid, con) {
  try { con?.send('quit'); } catch { /* socket already closed */ }
  for (let i = 0; i < 40 && gamePids().includes(pid); i++) await sleep(500);
  if (gamePids().includes(pid)) { spawnSync('taskkill', ['/F', '/PID', String(pid)]); await sleep(3000); return 'killed'; }
  await sleep(2000);
  return 'quit';
}

// ---------- metrics ----------
const num = v => (v === undefined || v === '' || v === 'NA' ? null : +v);
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const pick = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : null);
const sorted = a => a.filter(x => x !== null && Number.isFinite(x)).sort((x, y) => x - y);

function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean), cols = lines[0].split(',');
  const rows = lines.slice(1).map(l => { const c = l.split(','); return Object.fromEntries(cols.map((k, i) => [k, c[i]])); });
  const chains = Map.groupBy(rows, r => r.SwapChainAddress);
  return [...chains.values()].sort((a, b) => b.length - a.length)[0] || [];
}

const startCol = row => num(row.CPUStartQPCTimeInMs ?? row.TimeInQPCMs ?? row.TimeInMs ?? row.CPUStartTimeInMs);

function windowStats(rows, from, to) {
  const win = rows.filter(r => { const t = startCol(r); return t >= from && t <= to; });
  const ft = sorted(win.map(r => num(r.MsBetweenPresents)));
  if (ft.length < 100) throw new Error(`only ${ft.length} frames in the window`);
  const shown = win.filter(r => num(r.MsUntilDisplayed) !== null);
  const pcl = sorted(win.map(r => num(r.MsPCLatency)));                   // the game's own simulation start -> screen
  const half = (from + to) / 2, fpsOf = rs => { const f = rs.map(r => num(r.MsBetweenPresents)).filter(x => x > 0); return 1000 / mean(f); };
  const shownGaps = win.map(r => num(r.MsBetweenDisplayChange)).filter(x => x !== null);   // on screen; Present happens at different points per DLL
  const steps = shownGaps.slice(1).map((x, i) => Math.abs(x - shownGaps[i]));
  const gaps = sorted(shownGaps);
  return {
    frames: ft.length, fps: 1000 / mean(ft), low1: 1000 / mean(gaps.slice(-Math.ceil(gaps.length * 0.01))), p99ms: pick(gaps, 0.99), p999ms: pick(gaps, 0.999), maxms: gaps.at(-1),
    jitter: mean(steps), drift: fpsOf(win.filter(r => startCol(r) >= half)) / fpsOf(win.filter(r => startCol(r) < half)) - 1,
    gpuBusy: mean(sorted(win.map(r => num(r.MsGPUBusy)))), cpuBusy: mean(sorted(win.map(r => num(r.MsCPUBusy)))),
    renderLatency: mean(sorted(shown.map(r => num(r.MsUntilDisplayed)))), dropped: 1 - shown.length / win.length,
    pclFrames: pcl.length, pcl: mean(pcl), pclP50: pick(pcl, 0.5), pclP95: pick(pcl, 0.95), pclP99: pick(pcl, 0.99),
    mode: win.at(-1).PresentMode, tearing: win.at(-1).AllowsTearing, runtime: win.at(-1).PresentRuntime
  };
}

// ---------- one run ----------
async function runOnce(p, name, arm, opts, out, cache) {
  fs.mkdirSync(out, { recursive: true });
  const run = { arm: name, started: new Date().toISOString(), opts, hashes: installArm(p.bin, arm), conf: arm.conf || null };
  run.cleared = clearCaches(p.game);
  run.kind = fs.existsSync(cache) ? 'measure' : 'prime';                 // the first run of an arm is its cold run
  if (run.kind === 'measure') loadCaches(p.game, cache);
  const prime = run.kind === 'prime', warm = prime ? arm.primeSecs ?? opts.primeSecs : opts.warm;
  const secs = prime ? 20 : opts.secs, offSecs = prime ? 0 : opts.offSecs;
  for (const f of ['deadlock_d3d11.log', 'deadlock_dxgi.log']) fs.rmSync(path.join(p.bin, f), { force: true });
  const con = new Console();
  let pid = null;
  try {
    pid = await launch(p, opts, out);
    startPresentMon(pid, out);
    await waitFor(`map ${MAP}`, 240000, () => { if (!gamePids().includes(pid)) throw new Error('the game exited while loading'); return inHideout(readLog(p.log)); });
    await con.open(60000);
    if (opts.demo) await startDemo(con, p, opts.demo, opts.tick);
    run.mapReady = qpcMs();
    con.send('r_low_latency 1');
    for (const c of opts.commands) con.send(c);
    await sleep(warm * 1000);
    con.send('getpos'); await sleep(500);
    const a = processSample(pid);
    await sleep(1000);
    const from = qpcMs();
    await sleep(secs * 1000);
    const to = qpcMs();
    const b = processSample(pid);
    run.idle = [from, to]; run.cpuCores = (b.cpu - a.cpu) / (b.t - a.t); run.privateMB = Math.round(b.mem / 1048576);
    if (offSecs) {                                                   // same scene with the game's low-latency mode off
      con.send('r_low_latency 0'); await sleep(3000);
      const start = qpcMs();
      await sleep(offSecs * 1000);
      run.off = [start, qpcMs()];
      con.send('r_low_latency 1'); await sleep(500);
    }
    con.send('getpos'); await sleep(500);
    screenshot(path.join(out, 'screen.png').replace(/\//g, '\\'));
  } catch (e) { run.error = e.message; }
  finally {
    if (pid) run.exit = await quitGame(pid, con);
    con.close();
    stopPresentMon();
    await sleep(1500);
  }
  const log = readLog(p.log);
  fs.writeFileSync(path.join(out, 'console.log'), log);
  for (const f of ['deadlock_d3d11.log', 'deadlock_dxgi.log'])
    if (fs.existsSync(path.join(p.bin, f))) fs.copyFileSync(path.join(p.bin, f), path.join(out, f));
  run.swapChain = log.match(/Successfully created dx11 swap chain \[([^\]]*)\]/)?.[1].replace(/\s+/g, ' ').replace('|', '/').trim();
  run.stages = fs.existsSync(path.join(out, 'deadlock_d3d11.log')) ? [...readLog(path.join(out, 'deadlock_d3d11.log')).matchAll(/Frame stages \(ms\): (.*)/g)].map(m => m[1]) : [];
  run.pos = [...log.matchAll(/setpos[^\n]*/g)].map(m => m[0].trim());
  if (!run.error) {
    try {
      const rows = parseCsv(fs.readFileSync(path.join(out, 'presentmon.csv'), 'utf8'));
      run.stats = windowStats(rows, ...run.idle);
      if (run.off) run.offStats = windowStats(rows, ...run.off);
      run.warmup = warmupStats(rows, run.mapReady, run.idle[0]);
      run.timeline = timeline(rows, run.mapReady, run.idle[1]);
    } catch (e) { run.error = e.message; }
  }
  if (!run.error && run.kind === 'prime') saveCaches(p.game, cache);
  fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify(run, null, 1));
  return run;
}

// Seconds until three 10 s steps in a row are within 3% of the final level (median of the last five). The last step is cut short, so it is ignored.
function plateauAfter(steps) {
  const full = steps.slice(0, -1), end = pick(sorted(full.slice(-5)), 0.5);
  const i = full.findIndex((_, k) => k + 3 <= full.length && full.slice(k, k + 3).every(v => v >= end * 0.97));
  return i < 0 ? null : i * 10;
}
const timeline = (rows, from, to) => {
  const steps = [];
  for (const r of rows) { const t = startCol(r) - from, v = num(r.MsBetweenPresents); if (t >= 0 && startCol(r) <= to && v) (steps[Math.floor(t / 10000)] ??= []).push(v); }
  return [...steps].map(v => (v ? Math.round(1000 / mean(v)) : 0));
};

// Cold-cache stutter: frames over 50 ms between "map ready" and the measured window.
function warmupStats(rows, from, to) {
  const ft = rows.filter(r => { const t = startCol(r); return t >= from && t <= to; }).map(r => num(r.MsBetweenPresents)).filter(x => x !== null);
  const slow = ft.filter(x => x > 50);
  return { hitches: slow.length, hitchMs: Math.round(slow.reduce((s, x) => s + x, 0)), worst: Math.max(0, ...ft) };
}

// ---------- report ----------
const METRICS = [['fps', 'FPS', 1, r => r.stats.fps], ['low1', '1% low', 1, r => r.stats.low1], ['p999', 'P99.9 ms', 2, r => r.stats.p999ms], ['jitter', 'jitter ms', 3, r => r.stats.jitter],
  ['cpu', 'CPU cores', 2, r => r.cpuCores], ['gpu', 'GPU busy ms', 2, r => r.stats.gpuBusy], ['disp', 'present→screen ms', 2, r => r.stats.renderLatency],
  ['pcl', 'PC latency ms', 2, r => r.stats.pcl], ['pclP95', 'PC lat. P95', 2, r => r.stats.pclP95], ['fpsOff', 'FPS (LL off)', 1, r => r.offStats?.fps], ['pclOff', 'PC lat. (LL off)', 2, r => r.offStats?.pcl], ['mem', 'MB', 0, r => r.privateMB]];

// t quantiles, two-sided 95%, for n-1 degrees of freedom
const T95 = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228];
function spread(a) {
  const m = mean(a), sd = a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : NaN;
  return { m, ci: a.length > 1 ? (T95[a.length - 1] ?? 2.1) * sd / Math.sqrt(a.length) : NaN };
}

function report(dir) {
  const runs = fs.readdirSync(dir).filter(d => fs.existsSync(path.join(dir, d, 'run.json'))).sort().map(d => ({ id: d, ...JSON.parse(fs.readFileSync(path.join(dir, d, 'run.json'), 'utf8')) }));
  for (const r of runs) {                                                  // recompute, so saved runs follow the current metric definitions
    const csv = path.join(dir, r.id, 'presentmon.csv');
    if (r.error || !fs.existsSync(csv)) continue;
    const rows = parseCsv(fs.readFileSync(csv, 'utf8'));
    r.stats = windowStats(rows, ...r.idle);
    if (r.off) r.offStats = windowStats(rows, ...r.off);
  }
  // The round comes from the position in the plan, so a failed or excluded run never shifts the pairs after it.
  const measured = runs.filter(r => r.kind !== 'prime'), armCount = new Set(measured.map(r => r.arm)).size;
  measured.forEach((r, i) => { r.round = Math.floor(i / armCount); });
  const good = measured.filter(r => !r.error && !r.excluded), cold = runs.filter(r => r.kind === 'prime' && !r.error), names = [...new Set(good.map(r => r.arm))], base = names[0], lines = [`# ${path.basename(dir)}`, ''];
  lines.push('| arm | runs | ' + METRICS.map(m => m[1]).join(' | ') + ' |', '|---|---|' + METRICS.map(() => '---').join('|') + '|');
  for (const n of names) {
    const rs = good.filter(r => r.arm === n);
    lines.push(`| ${n} | ${rs.length} | ` + METRICS.map(([, , d, f]) => { const v = rs.map(f).filter(x => x != null); return v.length ? mean(v).toFixed(d) : '-'; }).join(' | ') + ' |');
  }
  // Pairs: an arm against the first arm within the same round.
  const pairs = names.slice(1).map(n => {
    const same = good.filter(r => r.arm === n).map(b => [good.find(a => a.arm === base && a.round === b.round), b]).filter(([a]) => a);
    return `| ${n} | ${same.length} | ` + METRICS.map(([, , , f]) => {
      const diff = same.map(([a, b]) => [f(a), f(b)]).filter(([a, b]) => a != null && b != null && a !== 0).map(([a, b]) => (b / a - 1) * 100);
      if (!diff.length) return '-';
      const { m, ci } = spread(diff), sure = Math.abs(m) > ci;
      return `${m >= 0 ? '+' : ''}${m.toFixed(1)}%${Number.isNaN(ci) ? '' : ` ±${ci.toFixed(1)}`}${sure ? ' *' : ''}`;
    }).join(' | ') + ' |';
  });
  if (pairs.length) lines.push('', `Change against ${base}, mean of paired runs ± 95% interval; * = interval excludes zero`, '', '| arm | pairs | ' + METRICS.map(m => m[1]).join(' | ') + ' |', '|---|---|' + METRICS.map(() => '---').join('|') + '|', ...pairs);
  if (cold.length) lines.push('', 'Cold start (all shader caches cleared)', '', '| arm | final FPS reached after s | frames over 50 ms | time lost in them ms | worst ms | FPS per 10 s |', '|---|---|---|---|---|---|',
    ...cold.map(r => `| ${r.arm} | ${plateauAfter(r.timeline) ?? 'never'} | ${r.warmup.hitches} | ${r.warmup.hitchMs} | ${r.warmup.worst.toFixed(0)} | ${r.timeline.join(' ')} |`));
  lines.push('', '| run | FPS | drift | mode | tearing | swap chain | latency samples | error |', '|---|---|---|---|---|---|---|---|');
  for (const r of runs) lines.push(`| ${r.id} | ${r.stats?.fps.toFixed(1) ?? '-'} | ${r.stats ? (r.stats.drift * 100).toFixed(1) + '%' : '-'} | ${r.stats?.mode ?? '-'} | ${r.stats?.tearing ?? '-'} | ${r.swapChain ?? '-'} | ${r.stats ? `${r.stats.pclFrames}/${r.stats.frames}` : '-'} | ${r.error ?? (r.excluded ? 'EXCLUDED: ' + r.excluded : '')} |`);
  const text = lines.join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'REPORT.md'), text);
  return text;
}

// ---------- command line ----------
function parse(argv) {
  const o = { arms: path.join(__dirname, 'arms.json'), run: [], rounds: 1, secs: 60, warm: 75, offSecs: 30, windowed: false, res: '1600x900', commands: [], primeSecs: 300, plan: false, tag: '' };
  const [cmd, ...rest] = argv;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], next = () => rest[++i];
    if (a === '--arms') o.run = next().split(',');
    else if (a === '--arms-file') o.arms = next();
    else if (a === '--rounds') o.rounds = +next();
    else if (a === '--secs') o.secs = +next();
    else if (a === '--warm') o.warm = +next();
    else if (a === '--off-secs') o.offSecs = +next();
    else if (a === '--windowed') { o.windowed = true; }
    else if (a === '--res') o.res = next();
    else if (a === '--cmd') o.commands.push(next());
    else if (a === '--prime-secs') o.primeSecs = +next();
    else if (a === '--cache') o.cache = next();
    else if (a === '--demo') [o.demo, o.tick] = next().split(':');
    else if (a === '--plan') o.plan = true;
    else if (a === '--tag') o.tag = '-' + next();
    else if (!a.startsWith('--') && !o.dir) o.dir = a;
    else throw new Error(`unknown option ${a}`);
  }
  return { cmd, o };
}

async function main() {
  const { cmd, o } = parse(process.argv.slice(2)), p = paths();
  if (cmd === 'restore') return console.log(restore(p.bin));
  if (cmd === 'clear') { if (gamePids().length) throw new Error('close Deadlock first'); return console.log(clearCaches(p.game)); }
  if (cmd === 'report') return console.log(report(o.dir));
  const arms = loadArms(o.arms, o.run);
  if (cmd === 'arms') return console.log(Object.entries(arms).map(([n, a]) => `${n}: ${a.dir || 'native driver'} ${JSON.stringify(a.conf || {})} ${a.note || ''}`).join('\n'));
  if (o.demo && !/^\d+$/.test(o.tick || '')) throw new Error('--demo needs <demo name>:<tick>');
  if (cmd !== 'run' || !o.run.length) throw new Error('usage: node bench.js run --arms a,b [--rounds 3] | arms | clear | restore | report <dir>');
  // Round 1 runs A B C, round 2 C B A, and so on, so slow drift of the PC hits every arm alike.
  const rounds = Array.from({ length: o.rounds }, (_, i) => (i % 2 ? [...o.run].reverse() : o.run)).flat();
  const caches = o.cache || path.join(RUNS, 'primed-' + stamp() + o.tag);
  const cacheOf = n => path.join(caches, arms[n].cacheFrom || n);          // arms with the same shaders may share one
  const prime = o.run.filter(n => !fs.existsSync(cacheOf(n))), plan = [...prime, ...rounds], each = o.secs + o.offSecs + 60;
  console.log(`cold runs: ${prime.join(' ') || 'none'}; measured: ${rounds.join(' ') || 'none'}; about ${Math.ceil((prime.reduce((t, n) => t + (arms[n].primeSecs ?? o.primeSecs) + 80, 0) + rounds.length * (o.warm + each)) / 60)} min; primed caches in ${caches}`);
  if (o.plan) return;
  if (gamePids().length) throw new Error('Deadlock is already running; not touching it');
  const dir = path.join(RUNS, stamp() + o.tag);
  fs.mkdirSync(dir, { recursive: true });
  holdOriginals(p.bin);
  try {
    for (const [i, n] of plan.entries()) {
      const r = await runOnce(p, n, arms[n], o, path.join(dir, `${String(i + 1).padStart(2, '0')}-${n}`), cacheOf(n));
      console.log(`${i + 1}/${plan.length} ${r.kind} ${n}: ${r.error ? 'FAILED ' + r.error : `${r.stats.fps.toFixed(1)} fps, 1% low ${r.stats.low1.toFixed(1)}, PC latency ${r.stats.pcl?.toFixed(2)} ms; LL off: ${r.offStats?.fps.toFixed(1) ?? '-'} fps, ${r.offStats?.pcl?.toFixed(2) ?? '-'} ms`}`);
    }
  } finally { console.log(restore(p.bin)); }
  console.log(report(dir)); console.log(dir);
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { parseCsv, windowStats, confText, spread, inHideout, timeline };

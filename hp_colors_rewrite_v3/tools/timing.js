#!/usr/bin/env node
'use strict';
// Where build and suite time goes, from what the builds leave under each project's .build/.
//
//   node hp_colors_rewrite_v3/tools/timing.js [--project v3|qollock|showrank|all] [--mode debug|release|all]
//        [--top <n>] [--json]
//
// tools/build.js writes <stage>/timing.json per build (preflight, generators, staging, suite or cache hit,
// lane suite, compile, pack, verify: start and duration each) and keeps the staged suites' per-test TAP in
// <stage>/suite.tap and lane-suite.tap. A stage without timing.json is reported as such.
// Slowest test files: per-test duration_ms from the newest stage suite.tap, with test names mapped to their
// files by scanning the current test sources.
const fs = require('node:fs');
const path = require('node:path');
const cli = require('./lib/cli');
const { REPO, LANES, PROJECT_NAMES, projectConfig, stagePaths, expandProjects } = require('./lib/projects');
const { listTests } = require('./lib/run');
const { parseTap } = require('./lib/tap');

const USAGE = `Usage: node hp_colors_rewrite_v3/tools/timing.js [--project ${cli.projectChoices()}] [--mode debug|release|all] [--top <n>] [--json]`;
const MODES = ['release', 'debug'];
const ARGS = {
  defaults: { project: 'all', mode: 'all', top: 10, json: false, help: false },
  options: {
    '--project': { key: 'project', value: true, lower: true },
    '--mode': { key: 'mode', value: true, lower: true },
    '--top': { key: 'top', value: true, convert: Number },
    '--json': { key: 'json' },
    ...cli.HELP,
  },
  dashGuard: true,
  messages: { missing: name => name + ' needs a value. ' + USAGE, unknown: arg => 'Unknown argument \'' + arg + '\'. ' + USAGE },
};

function parseArgs(argv) {
  const opts = cli.parse(argv, ARGS);
  if (!['all', ...MODES].includes(opts.mode)) throw new Error('--mode must be debug, release or all. ' + USAGE);
  if (!Number.isInteger(opts.top) || opts.top < 1) throw new Error('--top needs a positive integer. ' + USAGE);
  opts.projects = expandProjects(opts.project);
  opts.modes = opts.mode === 'all' ? MODES : [opts.mode];
  return opts;
}

function stat(fsx, file) { try { return fsx.statSync(file); } catch { return null; } }

function compilerSummary(text) {
  const lines = String(text).split(/\r?\n/).filter(line => /compiled, \d+ failed/.test(line));
  const line = lines[lines.length - 1];
  if (!line) return null;
  const m = /(\d+) compiled, (\d+) failed, (\d+) skipped, (\d+)m:(\d+)s/.exec(line);
  return m ? { compiled: Number(m[1]), failed: Number(m[2]), skipped: Number(m[3]), seconds: Number(m[4]) * 60 + Number(m[5]) } : { line: line.trim() };
}

// ---------------------------------------------------------------------------------------------------
// The latest build of one project and mode, as steps.
// ---------------------------------------------------------------------------------------------------
function stageTimeline(project, mode, { fsx = fs, root = REPO } = {}) {
  const { stage } = stagePaths(projectConfig(project, root), mode);
  const recorded = readTimingJson(fsx, stage, root), tap = findStageTap(fsx, stage);
  return recorded ? { project, mode, ...recorded, tap } : { project, mode, stage, present: false, tap };
}

// <stage>/suite.tap first (the v3 suite), then any other TAP there (lane-suite.tap).
function findStageTap(fsx, stage) {
  try {
    const names = fsx.readdirSync(stage).filter(name => name.endsWith('.tap')).sort((a, b) => (b === 'suite.tap') - (a === 'suite.tap'));
    return names.length ? path.join(stage, names[0]) : null;
  } catch { return null; }
}

// <stage>/timing.json, written by tools/build.js per build: { status, startedAt, totalMs, suite, steps: [{ name, start, offsetMs, ms, note }] }.
function readTimingJson(fsx, stage, root = REPO) {
  let data;
  try { data = JSON.parse(fsx.readFileSync(path.join(stage, 'timing.json'), 'utf8')); } catch { return null; }
  if (!data || !Array.isArray(data.steps)) return null;
  let compiler = null;
  try { compiler = compilerSummary(fsx.readFileSync(path.join(stage, 'compile.stdout.log'), 'utf8')); } catch { /* no log */ }
  const steps = data.steps.map(step => ({ name: step.name, ms: Number.isFinite(step.ms) ? step.ms : null, note: step.note || null }));
  const compile = steps.find(step => step.name === 'compile');
  if (compile && compiler && compiler.seconds != null) compile.note = [compile.note, 'compiler reports ' + compiler.seconds + ' s for ' + compiler.compiled + ' files'].filter(Boolean).join('; ');
  return {
    stage: path.relative(root, stage).replace(/\\/g, '/'), present: true, status: data.status || null, error: data.error || null,
    startedAt: Date.parse(data.startedAt) || null, totalMs: data.totalMs, steps,
    suite: data.suite === 'cached' ? 'reused' : data.suite || 'unknown', compiler,
  };
}

// ---------------------------------------------------------------------------------------------------
// Slowest tests.
// ---------------------------------------------------------------------------------------------------
// test('name', ...) / it / describe / suite names in every lane's tests -> files.
function testNameIndex({ fsx = fs, root = REPO } = {}) {
  const index = new Map();
  for (const { dir } of Object.values(LANES)) {
    for (const name of listTests(path.join(root, dir, 'tests'), fsx)) {
      const rel = dir + '/tests/' + name;
      const text = fsx.readFileSync(path.join(root, rel), 'utf8');
      for (const match of text.matchAll(/\b(?:test|it|describe|suite)(?:\.(?:only|skip|todo))?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
        const title = match[2].replace(/\\(['"`\\])/g, '$1');
        if (!index.has(title)) index.set(title, new Set());
        index.get(title).add(rel);
      }
    }
  }
  return index;
}

function slowestTests(tapFile, { fsx = fs, root = REPO, top = 10 } = {}) {
  const text = fsx.readFileSync(tapFile, 'utf8');
  const tap = parseTap(text);
  const index = testNameIndex({ fsx, root });
  const files = new Map();
  const tests = [];
  let unmapped = 0, ambiguous = 0;
  for (const test of tap.tests.filter(item => item.depth === 0)) {
    const ms = Number(test.info.duration_ms);
    if (!Number.isFinite(ms)) continue;
    let file = null;
    const location = /^(.*?):\d+:\d+$/.exec(String(test.info.location || ''));
    if (location) file = path.relative(root, path.resolve(location[1])).replace(/\\/g, '/').replace(/^.*?(hp_colors_rewrite_v3[^/]*\/tests\/)/, '$1');
    else {
      const hits = index.get(test.name);
      if (hits && hits.size === 1) file = [...hits][0];
      else if (hits && hits.size > 1) { file = [...hits][0]; ambiguous++; }
    }
    if (!file) { unmapped++; file = '(test name not in current sources)'; }
    if (!files.has(file)) files.set(file, { file, ms: 0, tests: 0 });
    const entry = files.get(file);
    entry.ms += ms;
    entry.tests++;
    tests.push({ name: test.name, file, ms });
  }
  const s = stat(fsx, tapFile);
  return {
    file: path.relative(root, tapFile).replace(/\\/g, '/'), writtenAt: s ? s.mtimeMs : null,
    totals: tap.totals, topLevel: tests.length, unmapped, ambiguous,
    files: [...files.values()].sort((a, b) => b.ms - a.ms).slice(0, top),
    tests: tests.sort((a, b) => b.ms - a.ms).slice(0, Math.min(top, 8)),
  };
}

// ---------------------------------------------------------------------------------------------------
// Output.
// ---------------------------------------------------------------------------------------------------
function fmtMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '?';
  if (ms < 1000) return Math.round(ms) + ' ms';
  const seconds = ms / 1000;
  if (seconds < 60) return seconds.toFixed(1) + ' s';
  return Math.floor(seconds / 60) + 'm' + String(Math.round(seconds % 60)).padStart(2, '0') + 's';
}
const fmtDate = ms => { if (!ms) return '?'; const d = new Date(ms), p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
const bar = (ms, total, width = 24) => '#'.repeat(Math.max(ms > 0 ? 1 : 0, Math.round(width * ms / Math.max(1, total))));

function formatReport(report) {
  const out = ['Build timing, from the <stage>/timing.json each build wrote'];
  for (const item of report.builds) {
    if (!item.present) { out.push('', item.project + ' ' + item.mode + ': no timing.json (' + item.stage + ')'); continue; }
    const state = item.status === 'ok' ? '' : '  (FAILED' + (item.error ? ': ' + item.error.slice(0, 100) : '') + ')';
    out.push('', item.project + ' ' + item.mode + '  ' + fmtDate(item.startedAt) + '  total ' + fmtMs(item.totalMs) + state + '  [' + item.stage + ']');
    const width = Math.max(...item.steps.map(step => step.name.length), 10);
    for (const step of item.steps) out.push('  ' + step.name.padEnd(width) + '  ' + fmtMs(step.ms).padStart(8) + '  ' + bar(step.ms, item.totalMs).padEnd(24) + (step.note ? '  ' + step.note : ''));
  }
  out.push('', 'staged test output: ' + (report.stageTaps.length ? report.stageTaps.join(', ') : 'none'));
  const slow = report.slowest;
  if (!slow) out.push('', 'slowest tests: no stage TAP with per-test durations found');
  else {
    out.push('', 'slowest test files (' + slow.file + ', ' + fmtDate(slow.writtenAt) + ')');
    out.push('  ' + slow.topLevel + ' top-level tests' + (slow.totals.duration_ms ? ', run took ' + fmtMs(slow.totals.duration_ms) : '') + '; per-file time is the sum of its top-level tests (files run in parallel)' +
      (slow.unmapped ? '; ' + slow.unmapped + ' test names no longer in the sources' : '') + (slow.ambiguous ? '; ' + slow.ambiguous + ' names in several files (first taken)' : ''));
    for (const item of slow.files) out.push('  ' + fmtMs(item.ms).padStart(8) + '  ' + bar(item.ms, slow.files[0].ms, 20).padEnd(20) + '  ' + item.file.replace(/^hp_colors_rewrite_v3\/tests\//, '') + ' (' + item.tests + ' test' + (item.tests === 1 ? '' : 's') + ')');
    out.push('  slowest tests:');
    for (const test of slow.tests) out.push('  ' + fmtMs(test.ms).padStart(8) + '  ' + (test.name.length > 90 ? test.name.slice(0, 89) + '…' : test.name) + '  [' + test.file.split('/').pop() + ']');
  }
  return out.join('\n');
}

function collect(opts, { fsx = fs, root = REPO } = {}) {
  const builds = [];
  for (const project of opts.projects) for (const mode of opts.modes) builds.push(stageTimeline(project, mode, { fsx, root }));
  // The newest stage TAP any of those builds left.
  const taps = builds.filter(item => item.tap).map(item => item.tap);
  const newest = [...taps].sort((a, b) => ((stat(fsx, b) || {}).mtimeMs || 0) - ((stat(fsx, a) || {}).mtimeMs || 0))[0];
  let slowest = null;
  if (newest) { try { slowest = slowestTests(newest, { fsx, root, top: opts.top }); } catch { slowest = null; } }
  return { builds, stageTaps: taps.map(tap => path.relative(root, tap).replace(/\\/g, '/')), slowest };
}

function main(argv = process.argv.slice(2), log = line => console.log(line)) {
  let opts;
  try { opts = parseArgs(argv); } catch (error) { console.error('timing.js: ' + error.message); return 2; }
  if (opts.help) { log(cli.helpText(__filename, 3, 12)); return 0; }
  const report = collect(opts);
  log(opts.json ? JSON.stringify(report, null, 2) : formatReport(report));
  return 0;
}

module.exports = { USAGE, PROJECT_NAMES, parseArgs, compilerSummary, stageTimeline, testNameIndex, slowestTests, collect, formatReport, fmtMs };

if (require.main === module) process.exitCode = main();

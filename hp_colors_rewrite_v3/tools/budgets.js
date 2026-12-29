#!/usr/bin/env node
'use strict';
// Operation-budget report for the HP Colors v3 lanes.
//
//   node hp_colors_rewrite_v3/tools/budgets.js                    run the budget-bearing tests and print the table
//   node hp_colors_rewrite_v3/tools/budgets.js --from run.tap     parse a saved `node --test --test-reporter=tap` run
//   --project v3|qollock|showrank|all   also scan the variant lanes for budget-bearing tests (default v3)
//   --save <file>                       write the report as JSON
//   --compare <old.json>                per-scenario deltas against a saved report (increases are flagged)
//   --json                              print the JSON report instead of tables
// Exit 1 when a measurement is over its limit (or a budget test failed); 2 on usage errors.
//
// The limits have ONE source: tests/budget-limits.js, which the renderer and audit tests assert from. A listed
// scenario or audit limit without a measurement shows "missing"; a measured scenario without a ceiling shows
// "limit not found".
const fs = require('node:fs');
const path = require('node:path');
const cli = require('./lib/cli');
const { REPO, LANES, V3_DIR, VARIANT_NAMES } = require('./lib/projects');
const { runNodeTest, listTests } = require('./lib/run');
const { parseTap, formatSummary } = require('./lib/tap');
const LIMITS = require('../tests/budget-limits');
const { baselinesFor, measure, within } = LIMITS;

const V3 = path.join(REPO, V3_DIR);
const RENDERER = path.join(V3, 'tests/renderer.test.js');
const AUDIT = path.join(V3, 'tests/audit-performance.test.js');
const CEILING_PATTERN = 'operation ceiling';

// The ceiling and the smallest stricter baseline of a scenario; `mode` defaults to the one its name gives.
function rendererLimitsFor(limits, scenario, mode) {
  const listed = limits.scenarios.find(([name]) => name === scenario);
  mode = mode || limits.modeOf(scenario);
  const strict = baselinesFor(scenario, mode, limits.baselines).sort((a, b) => a.limit - b.limit)[0];
  return { ceiling: listed ? listed[1] : null, mode, baseline: strict ? strict.limit : null, baselineRule: strict ? strict.reason : null };
}

const EPSILON = 1e-9;

// ---------------------------------------------------------------------------------------------------
// Report.
// ---------------------------------------------------------------------------------------------------
const round = (value, digits = 1) => value == null ? null : Math.round(value * 10 ** digits) / 10 ** digits + 0;

function buildReport(tapText, { limits = LIMITS, variants = [], source = 'run', code = null } = {}) {
  const tap = parseTap(tapText);
  const counted = [], auditRows = [], boundary = {};
  const seen = new Set();
  for (const { data, test } of tap.diagnostics) {
    if (!data || typeof data !== 'object') continue;
    if (typeof data.scenario === 'string' && typeof data.COUNTED === 'number') {
      if (seen.has(data.scenario)) continue;
      seen.add(data.scenario);
      const limit = rendererLimitsFor(limits, data.scenario, data.mode);
      counted.push(countedRow(data.scenario, limit.mode, data.COUNTED, limit.ceiling, limit.baseline, { boundaryValidityCallsPerBarSecond: data.boundaryValidityCallsPerBarSecond, baselineRule: limit.baselineRule }));
    } else if (typeof data.ops === 'number' && !data.scenario && test && test.includes(CEILING_PATTERN)) {
      const named = Object.values(limits.named).find(entry => entry.test === test);
      if (!seen.has(test)) { seen.add(test); counted.push(countedRow(test, named ? named.mode : '-', data.ops, named ? named.ceiling : null, null, {})); }
    } else if (typeof data.scenario === 'string' && data.operations && typeof data.operations === 'object') {
      boundary[data.scenario] = { boundaryValidityCalls: data.operations.boundaryValidityCalls || 0, boundaryQueries: data.operations.boundaryQueries || 0, parentReads: data.operations.parentReads || 0, operations: data.operations };
    }
  }
  for (const [scenario, ceiling] of limits.scenarios) if (!seen.has(scenario)) {
    const limit = rendererLimitsFor(limits, scenario);
    counted.push({ ...countedRow(scenario, limit.mode, null, ceiling, limit.baseline, {}), status: 'missing' });
  }
  // Source order: the ceiling list first, then named tests and unlisted measurements.
  const order = limits.scenarios.map(([scenario]) => scenario);
  counted.sort((a, b) => (order.includes(a.scenario) ? order.indexOf(a.scenario) : 1e6) - (order.includes(b.scenario) ? order.indexOf(b.scenario) : 1e6));
  for (const entry of limits.audit) {
    if (entry.lane && !variants.some(variant => variant.project === entry.lane)) continue;
    const measured = boundary[entry.scenario] ? measure(entry, boundary[entry.scenario].operations) : null;
    const lower = entry.op === '>=' || entry.op === '>';
    auditRows.push({ scenario: entry.scenario, metric: entry.metric, measured, op: entry.op, limit: entry.limit,
      headroom: measured == null || entry.op === '==' ? null : lower ? measured - entry.limit : entry.limit - measured,
      status: measured == null ? 'missing' : within(measured, entry.op, entry.limit) ? 'ok' : 'over' });
  }
  for (const value of Object.values(boundary)) delete value.operations;
  const failures = tap.failures.map(failure => ({ name: failure.name, site: failure.site, message: failure.message.split('\n')[0] }));
  return {
    schema: 'hpv3-budgets/1', generatedAt: new Date().toISOString(), node: process.version, source,
    counted, audit: auditRows, boundary, variants, warnings: [],
    run: { exitCode: code, tests: tap.totals.tests ?? null, pass: tap.totals.pass ?? null, fail: tap.totals.fail ?? tap.failures.length, failures },
    _tap: tap,
  };
}

function countedRow(scenario, mode, counted, ceiling, baseline, extra) {
  const over = counted != null && ((ceiling != null && counted > ceiling + EPSILON) || (baseline != null && counted > baseline + EPSILON));
  return {
    scenario, mode, counted, ceiling, headroom: counted != null && ceiling != null ? round(ceiling - counted, 3) : null,
    baseline: baseline == null ? null : round(baseline, 3), baselineHeadroom: counted != null && baseline != null ? round(baseline - counted, 3) : null,
    status: counted == null ? 'missing' : over ? 'over' : ceiling == null ? 'unlisted' : 'ok', ...extra,
  };
}

function compareReports(current, old) {
  const rows = [], index = report => {
    const map = new Map();
    for (const row of report.counted || []) map.set('counted ' + row.scenario, { value: row.counted, lower: false });
    for (const row of report.audit || []) map.set('audit ' + row.scenario + '.' + row.metric, { value: row.measured, lower: row.op === '>=' || row.op === '>' });
    return map;
  };
  const before = index(old), after = index(current);
  const status = new Map([...(current.counted || []).map(row => ['counted ' + row.scenario, row.status]), ...(current.audit || []).map(row => ['audit ' + row.scenario + '.' + row.metric, row.status])]);
  for (const [key, entry] of after) {
    const prior = before.get(key);
    const delta = prior && prior.value != null && entry.value != null ? round(entry.value - prior.value, 3) : null;
    const worse = delta != null && (entry.lower ? delta < 0 : delta > 0);
    const flag = status.get(key) === 'over' ? 'over' : worse ? (entry.lower ? 'decrease below bound' : 'increase') : !prior ? 'new' : entry.value == null && prior.value != null ? 'missing' : delta ? 'decrease' : '';
    rows.push({ key, old: prior ? prior.value : null, new: entry.value, delta, flag });
  }
  for (const [key, prior] of before) if (!after.has(key)) rows.push({ key, old: prior.value, new: null, delta: null, flag: 'removed' });
  return rows;
}

// ---------------------------------------------------------------------------------------------------
// Variant lanes: budget-bearing = emits t.diagnostic or counts panel operations.
// ---------------------------------------------------------------------------------------------------
function variantBudgetFiles(projectKey, repo = REPO) {
  const project = LANES[projectKey], dir = path.join(repo, project.dir, 'tests');
  if (!fs.existsSync(dir)) return { project: projectKey, label: project.label, files: [], scanned: 0, note: project.dir + '/tests is absent' };
  const tests = listTests(dir);
  const files = tests.filter(name => /\.diagnostic\(|operationCounts|operation ceiling/.test(fs.readFileSync(path.join(dir, name), 'utf8')))
    .map(name => project.dir + '/tests/' + name);
  return { project: projectKey, label: project.label, files, scanned: tests.length,
    note: files.length ? files.length + ' budget-bearing file(s)' : 'no budget-bearing tests in ' + project.dir + '/tests (' + tests.length + ' suite' + (tests.length === 1 ? '' : 's') + ' scanned: no t.diagnostic, operationCounts or operation ceiling)' };
}

// ---------------------------------------------------------------------------------------------------
// Printing.
// ---------------------------------------------------------------------------------------------------
const fmt = (value, digits = 1) => value == null ? '-' : typeof value === 'number' ? (Object.is(round(value, digits), -0) ? 0 : round(value, digits)).toFixed(digits) : String(value);
const signed = (value, digits = 1) => value == null ? '-' : (value > 0 ? '+' : '') + fmt(value, digits);
function table(headers, rows, align) {
  const widths = headers.map((header, i) => Math.max(header.length, ...rows.map(row => String(row[i]).length)));
  const line = row => row.map((cell, i) => align[i] === 'r' ? String(cell).padStart(widths[i]) : String(cell).padEnd(widths[i])).join('  ').trimEnd();
  return [line(headers), widths.map(w => '-'.repeat(w)).join('  ').trimEnd(), ...rows.map(line)].join('\n');
}
const mark = status => ({ ok: '', over: 'OVER', missing: 'missing', unlisted: 'limit not found' })[status] ?? status;

function printReport(report, compare) {
  const out = [];
  out.push('COUNTED renderer operations per bar per second (limits from tests/budget-limits.js)');
  out.push(table(['scenario', 'mode', 'COUNTED', 'ceiling', 'headroom', 'pre-Units', 'headroom', ''],
    report.counted.map(row => [row.scenario, row.mode, fmt(row.counted), fmt(row.ceiling, 0), fmt(row.headroom), fmt(row.baseline), fmt(row.baselineHeadroom), mark(row.status)]),
    ['l', 'l', 'r', 'r', 'r', 'r', 'r', 'l']));
  // The note quotes the smallest baseline per mode from the rows, never a hard-coded number.
  const basis = ['active', 'idle'].map(mode => {
    const values = report.counted.filter(entry => entry.mode === mode && entry.baseline != null).map(entry => entry.baseline);
    return values.length ? fmt(Math.min(...values)) + ' ' + mode : null;
  }).filter(Boolean).join(' / ');
  out.push('pre-Units = the stricter baseline renderer.test.js asserts on top of the ceiling (' + (basis ? basis + ' before the Units gates,' : 'the pre-Units hero polling budget,'),
    'plus the bounty and HP percent allowances); "-" where none applies (dormant, OLD, mask, labels, low stamina).');
  if (report.audit.length) {
    out.push('', 'Audit boundary measurements (limits from tests/budget-limits.js)');
    out.push(table(['scenario', 'metric', 'measured', 'limit', 'headroom', ''],
      report.audit.map(row => [row.scenario, row.metric, fmt(row.measured, Number.isInteger(row.measured) || row.measured == null ? 0 : 1), row.op + ' ' + row.limit, fmt(row.headroom, Number.isInteger(row.headroom) || row.headroom == null ? 0 : 1), mark(row.status)]),
      ['l', 'l', 'r', 'r', 'r', 'l']));
  }
  for (const variant of report.variants) out.push('', variant.label + ': ' + variant.note);
  if (compare) {
    out.push('', 'Compared with ' + compare.file);
    const changed = compare.rows.filter(row => row.flag);
    out.push(changed.length ? table(['key', 'old', 'new', 'delta', ''], changed.map(row => [row.key, fmt(row.old), fmt(row.new), signed(row.delta), row.flag.toUpperCase()]), ['l', 'r', 'r', 'r', 'l']) : 'no changes');
  }
  const over = [...report.counted, ...report.audit].filter(row => row.status === 'over');
  out.push('', report.counted.filter(row => row.counted != null).length + ' counted scenarios, ' + report.audit.filter(row => row.measured != null).length + ' audit limits'
    + (report.run.tests != null ? '; tests ' + report.run.tests + ', fail ' + report.run.fail : '') + (over.length ? '; ' + over.length + ' OVER LIMIT' : '; all within limits'));
  if (report.run.failures.length) out.push('', 'Failing budget tests:', formatSummary(report._tap).split('\n').slice(2).join('\n'));
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------------------------------
const ARGS = {
  defaults: { from: null, project: 'v3', save: null, compare: null, json: false, help: false },
  options: {
    '--from': { key: 'from', value: true },
    '--project': { key: 'project', value: true, lower: true },
    '--save': { key: 'save', value: true },
    '--compare': { key: 'compare', value: true },
    '--json': { key: 'json' },
    ...cli.HELP,
  },
};

function parseArgs(argv) {
  const options = cli.parse(argv, ARGS);
  if (!cli.project(options.project)) throw new Error('--project must be ' + cli.projectWords());
  return options;
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try { options = parseArgs(argv); } catch (error) { console.error('budgets.js: ' + error.message); return 2; }
  if (options.help) { console.log(cli.helpText(__filename, 3, 11)); return 0; }
  const variantKeys = options.project === 'all' ? VARIANT_NAMES : options.project === 'v3' ? [] : [options.project];
  const variants = variantKeys.map(key => variantBudgetFiles(key));
  let tapText, code = null, source;
  if (options.from) {
    try { tapText = fs.readFileSync(path.resolve(options.from), 'utf8'); } catch (error) { console.error('budgets.js: cannot read ' + options.from + ': ' + error.message); return 2; }
    source = 'tap:' + options.from;
  } else {
    const rel = file => path.relative(REPO, file).split(path.sep).join('/');
    if (!options.json) console.error('running ' + rel(RENDERER) + " (/" + CEILING_PATTERN + "/), " + rel(AUDIT) + variants.flatMap(v => v.files).map(f => ', ' + f).join('') + '…');
    const runs = await Promise.all([
      runNodeTest([rel(RENDERER)], { grep: CEILING_PATTERN }),
      runNodeTest([rel(AUDIT), ...variants.flatMap(variant => variant.files)]),
    ]);
    tapText = runs.map(run => run.stdout + '\n' + run.stderr).join('\n');
    code = runs.some(run => run.code) ? 1 : 0;
    source = 'run';
  }
  const report = buildReport(tapText, { variants: variants.map(({ label, project, files, note }) => ({ project, label, files, note })), source, code });
  let compare = null;
  if (options.compare) {
    let old;
    try { old = JSON.parse(fs.readFileSync(path.resolve(options.compare), 'utf8')); } catch (error) { console.error('budgets.js: cannot read ' + options.compare + ': ' + error.message); return 2; }
    compare = { file: options.compare, rows: compareReports(report, old) };
  }
  const { _tap, ...plain } = report;
  if (compare) plain.compare = compare.rows;
  if (options.save) { fs.mkdirSync(path.dirname(path.resolve(options.save)), { recursive: true }); fs.writeFileSync(path.resolve(options.save), JSON.stringify(plain, null, 2) + '\n'); }
  console.log(options.json ? JSON.stringify(plain, null, 2) : printReport(report, compare));
  if (options.save && !options.json) console.log('saved ' + options.save);
  const over = [...report.counted, ...report.audit].some(row => row.status === 'over');
  return over || report.run.failures.length || (code && !options.from) ? 1 : 0;
}

module.exports = { rendererLimitsFor, buildReport, compareReports, variantBudgetFiles, printReport, parseArgs, main };

if (require.main === module) main().then(code => { process.exitCode = code; }, error => { console.error(error); process.exitCode = 2; });

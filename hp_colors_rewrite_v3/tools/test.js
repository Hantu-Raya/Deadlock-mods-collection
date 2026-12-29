#!/usr/bin/env node
'use strict';
// Quick test runner for the three HP Colors v3 lanes (v3, QOLLOCK, ShowRank).
//
//   node hp_colors_rewrite_v3/tools/test.js                    changed files (git diff HEAD + untracked) -> tests
//   node hp_colors_rewrite_v3/tools/test.js --files a.js,b.css  explicit changed files instead of git
//   node hp_colors_rewrite_v3/tools/test.js --list              show the chosen test files without running them
//   node hp_colors_rewrite_v3/tools/test.js --list-unmapped     v3 panorama scripts no suite loads (report only)
//   node hp_colors_rewrite_v3/tools/test.js --all               full suites of --project (default all)
//   --project v3|qollock|showrank|all   restrict the selection to these lanes
//   --grep <pattern>                    forwarded to node --test as --test-name-pattern
//
// The changed-file -> test mapping is read from the sources (see "What each suite loads" below), so there
// is no table to maintain. A file in a folder the suites load from that nothing loads falls back to the
// full suites.
const fs = require('node:fs');
const path = require('node:path');
const cli = require('./lib/cli');
const { REPO, LANES, V3_DIR, VARIANT_NAMES, PROJECT_NAMES } = require('./lib/projects');
const { posix, listFiles, listTests, runNodeTest, gitChanged, normalizeFile } = require('./lib/run');
const { parseTap, formatSummary } = require('./lib/tap');

const PROJECTS = Object.fromEntries(PROJECT_NAMES.map(key => [key, { key, dir: LANES[key].dir, label: LANES[key].label }]));
const V3 = V3_DIR;
const VARIANTS = VARIANT_NAMES;
// Folders no cycle or test selection cares about (docs, scratch, build output): tools/dev.js reads the same list.
const NON_SOURCE_DIRS = Object.freeze(['docs', 'issues', 'research', '.build', '.tmp']);
// tools/lib files generate.js does not read (build and test tooling): every other tools/lib/*.js feeds the generator.
const BUILD_TOOL_LIBS = Object.freeze(['projects', 'showrank-carrier', 'canvas-shader', 'cli', 'tap', 'run']);
// tools/-relative generator inputs as a regex source (anchor it yourself): generate.js, menu-layout.js, tools/lib/*.js less the build tools.
const GENERATOR_MODULE = 'tools\\/(?:generate|menu-layout|lib\\/(?!(?:' + BUILD_TOOL_LIBS.join('|') + ')\\.js$)[^/]+)\\.js$';
// The lane folders as one regex alternative: a repo-relative path starts with one of them.
const LANE_DIR = '(?:' + Object.values(PROJECTS).map(project => project.dir).join('|') + ')';

// ---------------------------------------------------------------------------------------------------
// What each suite loads, read from the sources: require() targets, every lane or shared file whose name a
// loaded .js or .json holds ('hud_escape_menu.xml', a tool spawned by path, a vendor file), and the scripts
// and layouts a loaded layout includes. A name matches every file called so: a few suites too many is
// cheaper than one too few.
// ---------------------------------------------------------------------------------------------------
// Folders the suites load from: a changed file here that no suite loads selects the full suites.
const INPUT = new RegExp('^(?:' + LANE_DIR + '|scripts/(?:fixtures|hp-colors-[^/]*)|tools/(?:source2|closure\\.js)|showrank_barebones/panorama)(?:[/.]|$)');
const DOCS = new RegExp('^' + LANE_DIR + '/(?:[^/]+\\.md$|(?:' + NON_SOURCE_DIRS.map(dir => dir.replace('.', '\\.')).join('|') + ')/)');
const STYLES = new RegExp('^' + V3 + '/panorama/styles/[^/]+\\.css$');
const NAMED = /['"`/]([\w.-]+\.(?:js|json|xml|css|vdata|txt))(?=['"`])/g;
const INCLUDED = /panorama\/(scripts|layout)\/([\w/-]+)\.v(js|xml)_c/g;

function indexFiles(repo) {
  const files = new Set();
  const walk = rel => {
    let entries;
    try { entries = fs.readdirSync(path.join(repo, rel), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = rel + '/' + entry.name;
      if (!entry.isDirectory()) files.add(child);
      else if (!NON_SOURCE_DIRS.includes(entry.name) && entry.name !== 'node_modules') walk(child);
    }
  };
  for (const top of [...Object.values(PROJECTS).map(project => project.dir), 'scripts', 'tools', 'showrank_barebones/panorama']) walk(top);
  return files;
}

// Repo-relative files a source require()s: './x', '../tools/x' and path.join(<folder>, 'x'), where the folder
// is usually the v3 tests or lane folder.
function localRequires(rel, text, exists) {
  const out = new Set(), dir = path.posix.dirname(rel);
  for (const match of text.matchAll(/require\(([^;]*?)\)\s*[;,.)\n]/g)) {
    const literal = /['"]([^'"]+)['"]\s*\)?\s*$/.exec(match[1]);
    if (!literal || literal[1].startsWith('node:')) continue;
    const spec = literal[1];
    const joined = /path\.(?:join|resolve)/.test(match[1]) ? [V3 + '/tests', V3, ''].map(from => path.posix.join(from, spec)) : [];
    const bases = joined.length || spec.startsWith('.') ? [path.posix.join(dir, spec), ...joined] : [];
    for (const base of bases) {
      const hit = [base, base + '.js', base + '/index.js'].find(exists);
      if (hit) { out.add(hit); break; }
    }
  }
  return [...out];
}

function scanTests(repo = REPO) {
  const files = indexFiles(repo), byName = new Map(), texts = new Map(), edges = new Map();
  for (const file of files) {
    const name = path.posix.basename(file);
    if (!name.endsWith('.test.js')) byName.set(name, [...(byName.get(name) || []), file]);
  }
  const read = rel => {
    if (!texts.has(rel)) texts.set(rel, files.has(rel) ? fs.readFileSync(path.join(repo, rel), 'utf8') : '');
    return texts.get(rel);
  };
  // The files one file makes a suite load.
  const loadsOf = rel => {
    if (edges.has(rel)) return edges.get(rel);
    const out = new Set();
    if (rel.endsWith('.js')) for (const dep of localRequires(rel, read(rel), file => files.has(file))) out.add(dep);
    if (/\.(?:js|json)$/.test(rel)) for (const [, name] of read(rel).matchAll(NAMED)) for (const file of byName.get(name) || []) out.add(file);
    if (rel.endsWith('.xml')) for (const [, folder, name, ext] of read(rel).matchAll(INCLUDED)) out.add(rel.split('/panorama/')[0] + '/panorama/' + folder + '/' + name + '.' + ext);
    edges.set(rel, out);
    return out;
  };
  const projects = {}, loads = new Map();
  for (const project of Object.values(PROJECTS)) {
    const tests = listTests(path.join(repo, project.dir, 'tests')).map(name => project.dir + '/tests/' + name);
    projects[project.key] = { ...project, tests, exists: fs.existsSync(path.join(repo, project.dir)) };
    for (const test of tests) {
      const seen = new Set([test]);
      for (const file of seen) for (const next of loadsOf(file)) seen.add(next); // a Set visits what is added while iterating
      loads.set(test, seen);
    }
  }
  return { repo, projects, loads, read };
}

const allTests = ctx => Object.values(ctx.projects).flatMap(project => project.tests);
const readers = (ctx, file) => allTests(ctx).filter(test => test !== file && ctx.loads.get(test).has(file));
// Suites whose own files (the suite and the helpers it loads) hold the text.
const mentions = (ctx, needle) => allTests(ctx).filter(test => [...ctx.loads.get(test)].some(file => file.includes('/tests/') && ctx.read(file).includes(needle)));

// Suites that read the stylesheets: a direct .css reference or the style-cascade helper.
function cssTests(ctx) {
  const cascade = V3 + '/tests/style-cascade.js';
  return ctx.projects.v3.tests.filter(test => /\.css\b/.test(ctx.read(test)) || ctx.loads.get(test).has(cascade));
}

function projectOf(file) {
  const top = file.split('/')[0];
  return Object.values(PROJECTS).find(project => project.dir === top) || null;
}

// One changed file -> {tests, why}. `full` marks the "unsure" fallback.
function mapFile(file, ctx) {
  file = posix(file);
  const pick = (tests, why) => ({ file, tests: [...new Set(tests)], why });
  const full = (tests, why) => ({ ...pick(tests, why), full: true });
  const base = path.posix.basename(file), project = projectOf(file);
  if (file.startsWith(V3 + '/research/canvas-shader/')) return pick(ctx.projects.v3.tests.filter(test => test === V3 + '/tests/canvas-shader.test.js'), 'shader source: its export and its offline checks');
  if (DOCS.test(file)) return pick([], 'documentation/build output');
  // Sheets are read by the suites that compute styles, not by every suite that boots a layout.
  if (STYLES.test(file)) return pick([...cssTests(ctx), ...VARIANTS.flatMap(key => ctx.projects[key].tests)], 'stylesheet: suites that load CSS + variant lanes');
  // Offline research helpers (Python, run by hand; engine-facts.js --refresh prints how): the facts test is the nearest check.
  if (file.startsWith(V3 + '/tools/research/')) return pick(ctx.projects.v3.tests.filter(test => test === V3 + '/tests/engine-facts.test.js'), 'research helper');
  const inTests = new RegExp('^' + LANE_DIR + '/tests/').test(file);
  if (inTests && file.endsWith('.test.js')) return allTests(ctx).includes(file) ? pick([file], 'suite itself') : pick([], 'deleted suite');
  const loaded = readers(ctx, file);
  if (inTests && /\/tests\/fixtures\//.test(file)) {
    const tests = [...loaded, ...mentions(ctx, base.replace(/(.)\.[^.]+$/, '$1'))];
    return tests.length ? pick(tests, 'fixture: suites naming it') : full(project.key === 'v3' ? allTests(ctx) : project.tests, 'fixture: unsure, full suites');
  }
  if (inTests && file.endsWith('.js')) return pick(loaded, loaded.length ? 'helper: suites that require it' : 'helper: unused');
  if (project && project.key !== 'v3') return pick([...ctx.projects[project.key].tests, ...loaded], project.label + ' lane + suites that load it');
  if (loaded.length) return pick(loaded, 'suites that load it');
  if (INPUT.test(file)) return full(allTests(ctx), 'nothing loads it: unsure, full suites');
  // Root files (.gitignore) by name; deeper files only by their full path, since names like README.md recur everywhere.
  const named = mentions(ctx, file.includes('/') ? file : base);
  return pick(named, named.length ? 'suites naming it' : 'outside the lanes');
}

function orderTests(ctx, tests) {
  const order = allTests(ctx);
  return [...new Set(tests)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

function selectTests(files, ctx, projects = Object.keys(PROJECTS)) {
  const mapped = files.map(file => mapFile(file, ctx));
  const keep = new Set(projects.flatMap(key => ctx.projects[key].tests));
  const tests = orderTests(ctx, mapped.flatMap(entry => entry.tests).filter(test => keep.has(test)));
  return { mapped, tests };
}

const ARGS = {
  defaults: { files: null, list: false, listUnmapped: false, all: false, project: 'all', grep: null, help: false },
  options: {
    '--files': { value: true, apply: (options, raw) => { options.files = [...(options.files || []), ...raw.split(',').map(file => file.trim()).filter(Boolean)]; } },
    '--list': { key: 'list' },
    '--list-unmapped': { key: 'listUnmapped' },
    '--all': { key: 'all' },
    '--project': { key: 'project', value: true, lower: true },
    '--grep': { key: 'grep', value: true },
    ...cli.HELP,
  },
};

function parseArgs(argv) {
  const options = cli.parse(argv, ARGS);
  if (!cli.project(options.project)) throw new Error('--project must be ' + cli.projectWords());
  return options;
}

const projectKeys = project => cli.project(project);

// v3 panorama scripts no suite loads: a change to one runs the full suites.
function unmappedScripts(ctx = scanTests()) {
  const dir = V3 + '/panorama/scripts';
  return listFiles(path.join(ctx.repo, dir), '.js').map(name => dir + '/' + name).filter(file => !readers(ctx, file).length);
}

function describeSelection(ctx, tests) {
  const counts = Object.values(ctx.projects).map(project => [project.label, tests.filter(test => project.tests.includes(test)).length]).filter(([, n]) => n);
  return counts.map(([label, n]) => label + ' ' + n).join(', ');
}

async function main(argv = process.argv.slice(2)) {
  let options;
  try { options = parseArgs(argv); } catch (error) { console.error('test.js: ' + error.message); return 2; }
  if (options.help) { console.log(cli.helpText(__filename, 3, 12)); return 0; }
  if (options.listUnmapped) {
    const unmapped = unmappedScripts();
    console.log(unmapped.length ? unmapped.join('\n') : 'every v3 panorama script is loaded by some suite.');
    return 0;
  }
  const ctx = scanTests();
  const keys = projectKeys(options.project);
  for (const key of keys) if (!ctx.projects[key].exists) console.log('note: ' + ctx.projects[key].dir + ' is absent; skipped.');
  let tests;
  if (options.all) {
    tests = keys.flatMap(key => ctx.projects[key].tests);
    console.log('full suites: ' + keys.map(key => ctx.projects[key].label).join(', ') + ' (' + describeSelection(ctx, tests) + ')');
  } else {
    let files;
    try { files = options.files ? options.files.map(file => normalizeFile(file)) : gitChanged(); } catch (error) { console.error('test.js: git failed (' + error.message.split('\n')[0] + '); pass --files.'); return 2; }
    const selection = selectTests(files, ctx, keys);
    tests = selection.tests;
    const relevant = selection.mapped.filter(entry => entry.why !== 'outside the lanes');
    const ignored = selection.mapped.length - relevant.length;
    console.log((options.files ? 'files' : 'changed files') + ': ' + selection.mapped.length + (ignored ? ' (' + ignored + ' outside the lanes ignored)' : ''));
    const listed = options.list || relevant.length <= 12 ? relevant : relevant.filter(entry => entry.full);
    for (const entry of listed) console.log('  ' + entry.file + ' -> ' + entry.tests.length + ' suite' + (entry.tests.length === 1 ? '' : 's') + ' (' + entry.why + ')');
    if (listed.length < relevant.length) console.log('  … ' + (relevant.length - listed.length) + ' more mapped files (--list shows all)');
    if (relevant.some(entry => entry.full)) console.log('  unsure about ' + relevant.filter(entry => entry.full).length + ' file(s): falling back to the full suites.');
  }
  if (!tests.length) { console.log('no tests selected' + (options.all ? '' : '; use --all for the full suites') + '.'); return 0; }
  if (options.list) {
    for (const project of Object.values(ctx.projects)) {
      const mine = tests.filter(test => project.tests.includes(test));
      if (mine.length) console.log(project.label + ' (' + mine.length + '):\n' + mine.map(test => '  ' + test).join('\n'));
    }
    return 0;
  }
  console.log('running ' + tests.length + ' file' + (tests.length === 1 ? '' : 's') + ' (' + describeSelection(ctx, tests) + ')' + (options.grep ? ' matching /' + options.grep + '/' : '') + '…');
  const run = await runNodeTest(tests, { grep: options.grep, progress: process.stderr.isTTY });
  const tap = parseTap(run.stdout + '\n' + run.stderr);
  console.log(formatSummary(tap, { code: run.code, files: tests.length, seconds: run.seconds }));
  return run.code === 0 ? 0 : 1;
}

module.exports = {
  REPO, NON_SOURCE_DIRS, BUILD_TOOL_LIBS, GENERATOR_MODULE, unmappedScripts, scanTests, localRequires, readers, mentions, cssTests, mapFile, selectTests,
  parseArgs, main,
};

if (require.main === module) main().then(code => { process.exitCode = code; }, error => { console.error(error); process.exitCode = 2; });

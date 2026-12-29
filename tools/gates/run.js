#!/usr/bin/env node
'use strict';
// The type and lint gates every mod can share. Each mod says in <mod>/gates.json what to check; see tools/gates/README.md.
//   node tools/gates/run.js <mod>            all gates of the mod
//   node tools/gates/run.js <mod> types      one gate: types, eslint or oxlint
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSIONS = { typescript: '7.1.2', eslint: '10.17.0', oxlint: '1.79.0' };
const COMPLEXITY = 15;
const REPO = path.resolve(__dirname, '..', '..');

function npx(args, env) {
    const line = ['npx', '--yes', ...args].map(arg => /^[\w@.:/=-]+$/.test(arg) ? arg : `"${arg}"`).join(' ');
    const { status, stdout, stderr, error } = spawnSync(line, { cwd: REPO, encoding: 'utf8', env: { ...process.env, ...env }, shell: true, maxBuffer: 64 * 1024 * 1024 });
    if (error) throw error;
    return { status, stdout, stderr };
}
function scriptsOf(mod, config) {
    const files = config.scripts.flatMap(pattern => fs.globSync(pattern, { cwd: path.join(REPO, mod) })).map(file => path.join(mod, file).replace(/\\/g, '/')).sort();
    if (!files.length) throw new Error(`${mod}/gates.json: "scripts" matches no file`);
    return files;
}

function types(mod, config, files) {
    const project = path.join(REPO, mod, 'tsconfig.json');
    const run = npx(['-p', `typescript@${VERSIONS.typescript}`, 'tsc', '-p', project, '--pretty', 'false', '--listFiles']);
    const lines = run.stdout.split(/\r?\n/);
    const read = new Set(lines.map(line => line.trim().replace(/\\/g, '/').toLowerCase()));
    const problems = lines.filter(line => /error TS\d+/.test(line));
    // A tsconfig that misses a script would pass without having looked at it.
    problems.push(...files.filter(file => !read.has(path.join(REPO, file).replace(/\\/g, '/').toLowerCase())).map(file => `${file}: not read by the type check`));
    if (run.status && !problems.length) problems.push(run.stdout + run.stderr);
    return problems;
}
// Findings a mod had when it got its gates ("knownFindings": rule -> count) may become fewer, never more.
function held(found, known = {}) {
    const problems = found.filter(({ rule }) => !(rule in known)).map(({ text }) => text);
    for (const [rule, limit] of Object.entries(known)) {
        const texts = found.filter(finding => finding.rule === rule).map(({ text }) => text);
        if (texts.length > limit) problems.push(`${rule}: ${texts.length} findings, allowed ${limit}`, ...texts);
        else if (texts.length < limit) problems.push(`${rule}: fewer findings, set its knownFindings to ${texts.length}`);
    }
    return problems;
}
// "maxComments": { "percent": 2.5, "code": "HPV3_DEBUG" }: comments may be at most that share of all characters in the
// mod's scripts together. Generated files do not count; a comment with the "code" word is code a debug build turns on.
function tooManyComments(report, { percent }) {
    const files = report.flatMap(({ filePath, messages }) => messages.filter(({ ruleId }) => ruleId === 'gates/comments').map(({ message }) => {
        const [part, size] = message.split(' of ').map(Number);
        return { name: path.basename(filePath), part, size };
    }));
    const sum = key => files.reduce((total, file) => total + file[key], 0), share = sum('part') / sum('size') * 100;
    if (!files.length) return ['maxComments: no file was counted'];
    if (share <= percent) return [];
    return [`comments are ${share.toFixed(2)}% of the characters, allowed ${percent}%: shorten them or move the facts to the docs`,
        ...files.sort((a, b) => b.part - a.part).slice(0, 3).map(({ name, part, size }) => `${name}: ${part} of ${size} characters`)];
}
function eslint(mod, config, files) {
    const limit = config.maxComments, run = npx([`eslint@${VERSIONS.eslint}`, '--config', 'tools/gates/eslint.config.mjs', '--format', 'json', ...files],
        { GATES_RULES: JSON.stringify(config.banned || []), ...(limit ? { GATES_COMMENTS: '1', GATES_CODE_COMMENTS: limit.code || '' } : {}) });
    let report;
    try { report = JSON.parse(run.stdout); } catch { return [run.stdout + run.stderr]; }
    if (report.length !== files.length) return [`eslint read ${report.length} of ${files.length} files`];
    const found = report.flatMap(({ filePath, messages }) => messages.filter(({ ruleId }) => ruleId !== 'gates/comments').map(({ line, ruleId, message }) =>
        ({ rule: ruleId || 'parse', text: `${path.relative(REPO, filePath)}:${line} ${ruleId || 'parse'}: ${message}` })));
    return [...held(found, config.knownFindings), ...(limit ? tooManyComments(report, limit) : [])];
}
function oxlint(mod, config, files) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gates-'));
    try {
        const settings = path.join(temp, 'oxlint.json');
        const globals = Object.fromEntries(['$', ...(config.globals || [])].map(name => [name, 'readonly']));
        fs.writeFileSync(settings, JSON.stringify({
            categories: { correctness: 'warn' }, env: { builtin: true, es2021: true }, globals,
            rules: { 'no-undef': 'warn', 'no-redeclare': 'warn', 'no-unused-vars': ['warn', { caughtErrors: 'none' }], 'no-var': 'warn', 'prefer-const': 'warn',
                complexity: ['warn', { max: COMPLEXITY, variant: 'modified' }], ...Object.fromEntries((config.off || []).map(rule => [rule, 'off'])) }
        }));
        const run = npx([`oxlint@${VERSIONS.oxlint}`, '-f', 'json', '-c', settings, ...files]);
        let report;
        try { report = JSON.parse(run.stdout); } catch { return [run.stdout + run.stderr]; }
        const problems = report.number_of_files === files.length ? [] : [`oxlint read ${report.number_of_files} of ${files.length} files`];
        const known = { ...config.knownComplexity };
        for (const { filename, message, labels } of report.diagnostics) {
            const place = `${path.basename(filename)}:${labels[0].span.line}`;
            const score = Number((message.match(/has a complexity of (\d+)/) || [])[1]);
            if (!score) { problems.push(`${place} ${message}`); continue; }
            const name = (message.match(/`(\w+)`/) || [])[1] || 'anonymous';
            const limit = known[`${path.basename(filename)} ${name}`];
            delete known[`${path.basename(filename)} ${name}`];
            if (score > (limit || COMPLEXITY)) problems.push(`${place} ${name} has a complexity of ${score}, allowed ${limit || COMPLEXITY}`);
            else if (score < limit) problems.push(`${place} ${name} got simpler: set its knownComplexity to ${score}`);
        }
        return problems.concat(Object.keys(known).map(key => `${key} is no longer above ${COMPLEXITY}: delete it from knownComplexity`));
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

const GATES = { types, eslint, oxlint };
function check(mod, only) {
    const config = JSON.parse(fs.readFileSync(path.join(REPO, mod, 'gates.json'), 'utf8'));
    const names = only ? [only] : config.gates || Object.keys(GATES);
    const files = scriptsOf(mod, config);
    return names.map(name => {
        if (!GATES[name]) throw new Error(`no gate "${name}"; there are ${Object.keys(GATES).join(', ')}`);
        return { name, files: files.length, problems: GATES[name](mod, config, files) };
    });
}

module.exports = { VERSIONS, check };
if (require.main === module) {
    const [mod, only] = process.argv.slice(2);
    if (!mod) { console.error('usage: node tools/gates/run.js <mod> [types|eslint|oxlint]'); process.exit(2); }
    for (const { name, files, problems } of check(path.relative(REPO, path.resolve(REPO, mod)).replace(/\\/g, '/'), only)) {
        console.log(`${problems.length ? 'FAIL' : 'ok'} ${name}: ${files} files${problems.length ? `, ${problems.length} problems` : ''}`);
        if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
    }
}

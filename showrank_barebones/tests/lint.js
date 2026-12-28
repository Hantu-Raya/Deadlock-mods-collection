'use strict';
// Lints both editions' joined script, the runtime modules and the tests. `npm run validate` runs it.
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { composeBarebonesRuntime } = require('../../scripts/profile-stats-community-composition');
const { cutRegions } = require('../../scripts/showrank-barebones-editions');

const OXLINT = `oxlint@${require('../../tools/gates/run').VERSIONS.oxlint}`;
// Functions older than the limit of 15. Lower or delete a number when its function gets simpler.
const knownComplexity = {};

const project = path.join(__dirname, '..');
// A one-line type comment: only tags with their types and names, no prose. It does not count as a comment or as a line.
const typeComment = /^\s*\/\*\*(?: @(?:type|returns) \{[^@]*\}| @(?:param|typedef) \{[^@]*\} \w+)+ \*\/\s*$/;
const unused = ['warn', { caughtErrors: 'none' }];
const config = {
    categories: { correctness: 'off' },
    overrides: [
        { files: ['**/*.joined.js'], globals: { $: 'readonly' }, rules: { 'no-undef': 'warn', 'no-redeclare': 'warn', 'no-unused-vars': unused } },
        { files: ['**/runtime/**/*.js'], rules: {
            complexity: ['warn', { max: 15, variant: 'modified' }], 'no-inline-comments': 'warn',
            'no-var': 'warn', 'prefer-const': 'warn', 'prefer-arrow-callback': 'warn', 'object-shorthand': 'warn', 'prefer-rest-params': 'warn', 'prefer-spread': 'warn'
        } },
        { files: ['**/tests/**/*.js'], rules: { 'no-unused-vars': unused } }
    ]
};
const list = folder => fs.readdirSync(path.join(project, folder), { recursive: true }).filter(name => name.endsWith('.js')).map(name => path.join(folder, name));
const runtime = list('runtime');
const shell = fs.readFileSync(path.join(project, 'panorama/scripts/showrank_barebones.js'), 'utf8');
const listed = Array.from(shell.matchAll(/^[ \t]*\/\* RUNTIME_MODULE: ([\w-]+\.js) \*\/$/gm), match => path.join('runtime', match[1]));
const problems = runtime.filter(file => !listed.includes(file)).map(file => `${file} is not in the entry script`);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'showrank-lint-'));

try {
    const joined = Object.entries({ full: shell, 'no-missing': cutRegions(shell, 'entry') }).map(([edition, template]) => {
        const file = path.join(temp, `${edition}.joined.js`);
        const source = composeBarebonesRuntime(path.join(project, '..'), template);
        if (/(ox|es)lint-disable/.test(source)) problems.push(`${edition}: no lint switches`);
        fs.writeFileSync(file, source);
        return file;
    });
    fs.writeFileSync(path.join(temp, 'oxlint.json'), JSON.stringify(config));
    const files = [...joined, ...runtime, ...list('tests')];
    const report = JSON.parse(execSync(`npx --yes ${OXLINT} -f json -c "${path.join(temp, 'oxlint.json')}" "${files.join('" "')}"`, { cwd: project, encoding: 'utf8' }));
    if (report.number_of_files !== files.length) problems.push(`oxlint read ${report.number_of_files} of ${files.length} files`);
    for (const { filename, message, labels } of report.diagnostics) {
        const file = path.basename(filename);
        const [, name, score] = message.match(/`(\w+)` has a complexity of (\d+)/) || [];
        if (name && knownComplexity[`${file} ${name}`] === Number(score)) delete knownComplexity[`${file} ${name}`];
        else problems.push(`${file}:${labels[0].span.line} ${message}`);
    }
    problems.push(...Object.keys(knownComplexity).map(key => `${key}: update knownComplexity`));
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}

let lines = 0, comments = 0;
for (const file of runtime) {
    let run = 0;
    fs.readFileSync(path.join(project, file), 'utf8').split('\n').forEach((line, index) => {
        if (typeComment.test(line)) return;
        if (line.trim()) lines++;
        run = /^\s*\/\//.test(line) ? run + 1 : 0;
        if (run) comments++;
        if (run === 3 || line.includes('/*')) problems.push(`${file}:${index + 1} only // comments, at most two lines`);
    });
}
console.log(`runtime: ${lines} lines, ${comments} comments, ${(100 * comments / lines).toFixed(2)}% of 2.50%`);
if (comments > lines / 40) problems.push('too many comments: move a reason to docs/ or drop the weakest one');
if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
}

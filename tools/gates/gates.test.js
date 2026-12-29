'use strict';
// A gate that cannot fail is worthless. A small mod with one fault each must fail in exactly the right gate.
// Failure modes: a finding not reported; a script silently not read; the complexity ceiling not holding or not coming
// down; mutate.js leaving a file broken or passing a survivor.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const REPO = path.resolve(__dirname, '..', '..');
const home = path.join(REPO, '.tmp', `gates-test-${process.pid}`);
const mod = path.relative(REPO, home).replace(/\\/g, '/');
const CLEAN = '(() => {\n  const panel = $.GetContextPanel();\n  panel.visible = true;\n})();\n';
const branches = (count) => `(() => {\n  function pick(x) {\n${Array.from({ length: count - 1 }, (_, i) => `    if (x === ${i}) return ${i * 2};\n`).join('')}    return -1;\n  }\n  $.Msg(pick(3));\n})();\n`;

function run(files, config = {}, tsInclude = ['*.js']) {
    fs.rmSync(home, { recursive: true, force: true });
    fs.mkdirSync(home, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(home, name), text);
    fs.writeFileSync(path.join(home, 'gates.json'), JSON.stringify({ scripts: ['*.js'], ...config }));
    fs.writeFileSync(path.join(home, 'tsconfig.json'), JSON.stringify({ extends: '../../tools/gates/tsconfig.base.json', files: ['../../tools/gates/panorama.d.ts'], include: tsInclude }));
    const { status, stdout, stderr } = spawnSync('node', ['tools/gates/run.js', mod], { cwd: REPO, encoding: 'utf8' });
    return { status, failed: [...stdout.matchAll(/^FAIL (\w+)/gm)].map((match) => match[1]), text: stdout + stderr };
}
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test('a clean script passes every gate', () => {
    const result = run({ 'a.js': CLEAN });
    assert.equal(result.status, 0, result.text);
});
const FAULTS = {
    'a panel that can be null': ['types', '(() => { $.GetContextPanel().GetParent().visible = true; })();\n', /possibly 'null'/],
    'a nested ternary': ['eslint', '(() => { const x = Math.random(); $.Msg(x > 0.5 ? 1 : x > 0.2 ? 2 : 3); })();\n', /nested-ternary/],
    'an empty {} used as a map': ['eslint', '(() => { const seen = {}; seen[String(Math.random())] = 1; $.Msg(seen); })();\n', /Object\.create\(null\)/],
    'an unused name': ['oxlint', '(() => { const spare = 1; })();\n', /spare/],
    'a function that is too complex': ['oxlint', branches(16), /complexity of 16, allowed 15/]
};
for (const [name, [gate, source, message]] of Object.entries(FAULTS)) {
    test(`${name} fails in ${gate} only`, () => {
        const result = run({ 'a.js': source });
        assert.deepEqual(result.failed, [gate], result.text);
        assert.match(result.text, message);
        assert.equal(result.status, 1);
    });
}
test('a script the type check never read is a failure', () => {
    const result = run({ 'a.js': CLEAN, 'b.js': CLEAN }, {}, ['a.js']);
    assert.match(result.text, /b\.js: not read by the type check/);
});
test('known complexity may not grow, and must be lowered when the function gets simpler', () => {
    const known = (score) => ({ knownComplexity: { 'a.js pick': score } });
    assert.equal(run({ 'a.js': branches(20) }, known(20)).status, 0);
    assert.match(run({ 'a.js': branches(21) }, known(20)).text, /complexity of 21, allowed 20/);
    assert.match(run({ 'a.js': branches(18) }, known(20)).text, /set its knownComplexity to 18/);
    assert.match(run({ 'a.js': branches(5) }, known(20)).text, /delete it from knownComplexity/);
});
test('old findings may not grow, and their number must come down with them', () => {
    const maps = (count) => `(() => {\n${Array.from({ length: count }, (_, i) => `  const m${i} = {};\n  $.Msg(m${i});\n`).join('')}})();\n`;
    const known = { knownFindings: { 'no-restricted-syntax': 2 } };
    assert.equal(run({ 'a.js': maps(2) }, known).status, 0);
    assert.match(run({ 'a.js': maps(3) }, known).text, /3 findings, allowed 2/);
    assert.match(run({ 'a.js': maps(1) }, known).text, /set its knownFindings to 1/);
    assert.match(run({ 'a.js': maps(2) + 'const x = 1 ? 2 : 3 ? 4 : 5;\n$.Msg(x);\n' }, known).text, /no-nested-ternary/);
});
test('a rule can be off for one mod, and only that rule', () => {
    const old = '(() => {\n  var a = 1;\n  $.Msg(a);\n})();\n';
    assert.match(run({ 'a.js': old }).text, /Unexpected var/);
    assert.equal(run({ 'a.js': old }, { off: ['no-var', 'prefer-const'] }).status, 0);
    assert.match(run({ 'a.js': old.replace('Msg(a)', 'Msg(1)') }, { off: ['no-var', 'prefer-const'] }).text, /never used/);
});
test('comments may not pass their share; generated files and debug code do not count', () => {
    const maxComments = { percent: 10, code: 'MY_DEBUG' }, note = `// ${'why '.repeat(20)}\n`;
    const over = run({ 'a.js': note + CLEAN }, { maxComments });
    assert.deepEqual(over.failed, ['eslint'], over.text);
    assert.match(over.text, /comments are \d+\.\d+% of the characters, allowed 10%/);
    for (const text of [`// short\n${CLEAN.repeat(3)}`, note.replace('//', '// MY_DEBUG') + CLEAN]) {
        const under = run({ 'a.js': text }, { maxComments });
        assert.equal(under.status, 0, under.text);
    }
    const table = run({ 'a.js': CLEAN, 'table.js': `// GENERATED by a tool. ${'x'.repeat(400)}\n${CLEAN}` }, { maxComments });
    assert.equal(table.status, 0, table.text);
    assert.equal(run({ 'a.js': note + CLEAN }).status, 0, 'a mod without the setting has no limit');
});
test("a mod's own ban works", () => {
    const banned = [{ selector: "CallExpression[callee.property.name='Msg']", message: 'no logging' }];
    assert.match(run({ 'a.js': '(() => { $.Msg("x"); })();\n' }, { banned }).text, /no logging/);
});
test('mutate.js reports a survivor and leaves the file as it was', () => {
    run({ 'a.js': CLEAN });
    const file = `${mod}/value.js`, source = 'module.exports = { used: 1, spare: 2 };\r\n';
    fs.writeFileSync(path.join(REPO, file), source);
    fs.writeFileSync(path.join(home, 'check.js'), "if (require('./value').used !== 1) process.exit(1);\n");
    const plan = path.join(home, 'plan.json');
    fs.writeFileSync(plan, JSON.stringify({ tests: [`node ${mod}/check.js`], mutants: [
        { name: 'used', file, find: 'used: 1', replace: 'used: 9' }, { name: 'spare', file, find: 'spare: 2', replace: 'spare: 9' }] }));
    const { status, stdout } = spawnSync('node', ['tools/gates/mutate.js', plan], { cwd: REPO, encoding: 'utf8' });
    assert.match(stdout, /caught {3}used\r?\nSURVIVED spare\r?\n1 of 2 caught/);
    assert.equal(status, 1);
    assert.equal(fs.readFileSync(path.join(REPO, file), 'utf8'), source);
});

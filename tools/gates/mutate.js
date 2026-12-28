#!/usr/bin/env node
'use strict';
// Would the tests notice a mistake? Breaks one line at a time, runs the tests, and puts the line back.
//   node tools/gates/mutate.js <plan.json>
// plan: { "tests": ["node a.js", ...], "mutants": [{ "name", "file", "find", "replace" }] }, paths from the repo root.
// "find" must occur exactly once. A survivor is a missing test, or code that cannot matter: find out which.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const failing = () => plan.tests.filter(command => spawnSync(command, { cwd: REPO, shell: true, encoding: 'utf8' }).status !== 0);

const broken = failing();
if (broken.length) { console.error(`fails before any change: ${broken.join(', ')}`); process.exit(2); }
let survivors = 0;
for (const { name, file, find, replace } of plan.mutants) {
    const target = path.join(REPO, file), source = fs.readFileSync(target);
    const parts = source.toString('utf8').split(find);
    if (parts.length !== 2) { console.error(`${name}: "find" occurs ${parts.length - 1} times in ${file}`); process.exitCode = 2; continue; }
    let caught;
    try {
        fs.writeFileSync(target, parts.join(replace));
        caught = failing();
    } finally {
        fs.writeFileSync(target, source);
    }
    if (!caught.length) survivors++;
    console.log(`${caught.length ? 'caught  ' : 'SURVIVED'} ${name}`);
}
console.log(`${plan.mutants.length - survivors} of ${plan.mutants.length} caught`);
if (survivors && !process.exitCode) process.exitCode = 1;

'use strict';
// The repo's Closure ADVANCED step: one pinned compiler version and the same output checks for every build.
//
//   const { minifyAll } = require('<repo>/tools/closure');
//   await minifyAll([{ source: 'a.js', output: 'a.min.js', externs: 'a.externs.js', flags: ['--language_out', 'ECMASCRIPT_2020'],
//     required: ['$.Schedule'], minBytes: 1024, noWarnings: true }]);
//
// Each build writes its own externs file: the names its scripts share with the engine, XML and other scripts.
// PowerShell builds use Invoke-Closure (scripts/source2_package_pipeline.ps1): node tools/closure.js <jobs.json>.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { exec } = require('node:child_process');

// A new version can change shipped bytes: 20261216 adds about 3 KB of polyfills to each Feeder Feed and DLF script.
// After raising it, compare every mod's pak with the one before.
const CLOSURE = 'google-closure-compiler@20261011.0.0';

// One shell command, because npx is a .cmd file on Windows. Returns { failed, log }.
function runClosure(args) {
  return new Promise(resolve => {
    exec(['npx --yes', CLOSURE, ...args.map(arg => `"${arg}"`)].join(' '), { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ failed: error, log: stdout + stderr }));
  });
}

// The output parses, is smaller than its source, has at least minBytes and still holds every `required` text.
function check({ source, output, required = [], minBytes = 1 }) {
  const name = path.basename(source);
  if (!fs.existsSync(output)) throw new Error(`Closure wrote no output for ${name}`);
  const text = fs.readFileSync(output, 'utf8'), before = fs.statSync(source).size, after = Buffer.byteLength(text);
  new vm.Script(text, { filename: name });
  if (after < minBytes || after >= before) throw new Error(`Closure output of ${name} has an unlikely size: ${before} -> ${after} bytes (at least ${minBytes} expected)`);
  const gone = required.filter(fragment => !text.includes(fragment));
  if (gone.length) throw new Error(`Closure output of ${name} lost: ${gone.join(', ')}`);
  return { source, before, after };
}

async function minify(job, run) {
  const { source, output, externs, flags = [], noWarnings = false } = job;
  fs.rmSync(output, { force: true });
  const { failed, log } = await run(['--compilation_level', 'ADVANCED', ...flags, '--externs', externs, '--js', source, '--js_output_file', output]);
  if (failed) throw new Error(`Closure failed for ${path.basename(source)}:\n${log.trim() || failed.message}`);
  if (noWarnings && log.includes('WARNING - ')) throw new Error(`Closure warned about ${path.basename(source)}:\n${log.trim()}`);
  if (log.trim()) console.log(log.trim());
  return check(job);
}

// Runs the jobs side by side; returns [{ source, before, after }] in their order. `output` must not be `source`.
// Most of a small script's time is npx starting up. The first job runs alone, so that a cold npx cache is filled once
// instead of by several installs at the same time. Every started job ends before the first failure is thrown.
async function minifyAll(jobs, run = runClosure) {
  const results = [];
  let next = 0;
  const one = async () => {
    const index = next++;
    try { results[index] = { value: await minify(jobs[index], run) }; }
    catch (error) { results[index] = { error }; next = jobs.length; }
  };
  if (jobs.length) await one();
  const worker = async () => { while (next < jobs.length) await one(); };
  await Promise.all(Array.from({ length: Math.min(8, os.availableParallelism()) }, worker));
  const failed = results.find(result => result && result.error);
  if (failed) throw failed.error;
  return results.map(result => result.value);
}

module.exports = { minifyAll };

if (require.main === module) {
  minifyAll(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).jobs).then(
    done => { for (const { source, before, after } of done) console.log(`  Closure ADVANCED OK -> ${path.basename(source)} (${before} -> ${after} bytes)`); },
    error => { console.log(`[ERROR] ${error.message}`); process.exitCode = 1; });
}

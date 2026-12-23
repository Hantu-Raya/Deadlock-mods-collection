'use strict';
// tools/closure.js with a fake compiler, plus one real run of the pinned one.
//   node --test tools/closure.test.js
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { minifyAll } = require('./closure');

const SOURCE = '// a comment that goes away\n$.Msg("KEEP_ME"); var longName = 1; $.Msg(longName);\n';

function stage(t, names = ['a.js']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'closure test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const externs = path.join(dir, 'externs.js');
  fs.writeFileSync(externs, '/** @externs */\nvar $; Object.prototype.Msg;');
  return names.map(name => {
    fs.writeFileSync(path.join(dir, name), SOURCE);
    return { source: path.join(dir, name), output: path.join(dir, name + '.min'), externs, required: ['KEEP_ME'] };
  });
}

// The compiler: writes `text` to the output, or fails.
const fake = (text, { log = '', failed = null, seen = [] } = {}) => async args => {
  seen.push(args);
  if (text !== null) fs.writeFileSync(args[args.indexOf('--js_output_file') + 1], text);
  return { failed, log };
};

test('minifyAll: passes the flags, returns the sizes, leaves the source alone', async t => {
  const [job] = stage(t), seen = [];
  assert.deepEqual(await minifyAll([{ ...job, flags: ['--language_out', 'ECMASCRIPT_2020'] }], fake('$.Msg("KEEP_ME");', { seen })), [{ source: job.source, before: SOURCE.length, after: 17 }]);
  assert.deepEqual(seen, [['--compilation_level', 'ADVANCED', '--language_out', 'ECMASCRIPT_2020', '--externs', job.externs, '--js', job.source, '--js_output_file', job.output]]);
  assert.equal(fs.readFileSync(job.source, 'utf8'), SOURCE);
});

test('minifyAll: a bad output stops the build', async t => {
  const [job] = stage(t);
  const fails = (extra, run, message) => assert.rejects(minifyAll([{ ...job, ...extra }], run), message);
  await fails({}, fake('$.Msg(1);'), /a\.js lost: KEEP_ME/);
  await fails({}, fake('"KEEP_ME'), /Invalid or unexpected token/);
  await fails({}, fake(SOURCE), /unlikely size/);
  await fails({ minBytes: 50 }, fake('"KEEP_ME"'), /unlikely size/);
  await fails({}, fake('"KEEP_ME"', { failed: new Error('exit 1'), log: 'ERROR - bad' }), /Closure failed for a\.js:\nERROR - bad/);
  await fails({ noWarnings: true }, fake('"KEEP_ME"', { log: 'x: WARNING - y' }), /Closure warned about a\.js/);
  fs.writeFileSync(job.output, '"KEEP_ME"');
  await fails({}, fake(null), /wrote no output/, 'an output left from before does not count');
});

test('minifyAll: the first runs alone, the rest together; the first failure in order is reported after all ended', async t => {
  const jobs = stage(t, ['a.js', 'b.js', 'c.js', 'd.js']);
  let running = 0, ended = 0;
  const together = [];
  const run = async args => {
    together.push(++running);
    await new Promise(resolve => setTimeout(resolve, 20));
    running--;
    ended++;
    const source = args[args.indexOf('--js') + 1];
    return fake('"KEEP_ME"', { failed: /[bc]\.js$/.test(source) ? new Error('no') : null })(args);
  };
  await assert.rejects(minifyAll(jobs, run), /Closure failed for b\.js/);
  assert.equal(running, 0);
  assert.equal(ended, together.length);
  assert.equal(together[1], 1, 'nothing beside the first');
  if (os.availableParallelism() > 2) assert.ok(Math.max(...together) > 1);
});

test('the pinned compiler, through the command PowerShell builds use', t => {
  const [job] = stage(t), jobs = path.join(path.dirname(job.source), 'jobs.json');
  const cli = extra => { fs.writeFileSync(jobs, JSON.stringify({ jobs: [{ ...job, ...extra }] })); return spawnSync(process.execPath, [path.join(__dirname, 'closure.js'), jobs], { encoding: 'utf8' }); };
  const good = cli({});
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /Closure ADVANCED OK -> a\.js/);
  assert.equal(fs.readFileSync(job.output, 'utf8').trim(), '$.Msg("KEEP_ME");$.Msg(1);');
  const bad = cli({ required: ['NOT_THERE'] });
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /\[ERROR\] Closure output of a\.js lost: NOT_THERE/);
});

'use strict';
// The compiler run for builds that are not Node: node tools/source2/compile.js <job.json>
//   { "compiler": "<exe>", "source": "<folder>", "outputs": ["<full path of a file that must come out>", ...], "timeoutSeconds": 120 }
// Prints the compiler's output, then the error if it failed; exit 0 or 1. All of it on stdout: Windows PowerShell turns a
// native program's stderr into errors of its own. Invoke-Source2Compiler (scripts/source2_package_pipeline.ps1) calls this.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const source2 = require('./index');
const { compiledDir } = require('./compiler');

async function main(jobFile) {
  const { compiler, source, outputs, timeoutSeconds } = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
  const folder = path.resolve(source), logs = fs.mkdtempSync(path.join(os.tmpdir(), 'source2-compile-'));
  const print = file => { try { process.stdout.write(fs.readFileSync(path.join(logs, file), 'utf8')); } catch { /* it did not start */ } };
  try {
    await source2.compile(source2.nodeDeps(), {
      compiler, source: folder, logs, timeoutMs: timeoutSeconds * 1000,
      outputs: outputs.map(file => path.relative(compiledDir(folder), file))
    });
  } finally {
    print('compile.stdout.log');
    fs.rmSync(logs, { recursive: true, force: true });
  }
}

main(process.argv[2]).catch(err => { console.log(`[ERROR] ${err.message}`); process.exitCode = 1; });

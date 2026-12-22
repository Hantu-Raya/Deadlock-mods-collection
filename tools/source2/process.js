'use strict';
// Reading what a child process left behind. deps (index.js nodeDeps) carries every process, so tests stub them.

function checkSpawn(result, what) {
  if (result.error) throw new Error(`${what} could not start: ${result.error.message}`);
  return result.status;
}

// PowerShell's view of native output: one string per line, no trailing empty line.
function outputLines(text) {
  const lines = String(text || '').split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function readText(fsx, file) {
  try { return fsx.readFileSync(file, 'utf8'); } catch { return ''; }
}

module.exports = { checkSpawn, outputLines, readText };

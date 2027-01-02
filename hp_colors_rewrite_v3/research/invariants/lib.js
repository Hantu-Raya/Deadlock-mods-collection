'use strict';
// Shared loader for the proof scripts. Read only: runs the lane's real scripts in node:vm.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LANE = path.join(__dirname, '../..');
const SCRIPTS = path.join(LANE, 'panorama/scripts');
const src = name => fs.readFileSync(path.join(SCRIPTS, 'hp_colors_v3_' + name + '.js'), 'utf8').replace(/\r\n/g, '\n');

// A bare context: `$` is a plain object. Enough for settings, codec and world_settings, which only attach to `$`.
function bare(names, extra) {
  const $ = Object.assign({ Msg() {} }, extra || {});
  const context = vm.createContext({ $, console });
  for (const name of names) vm.runInContext(src(name), context, { filename: 'hp_colors_v3_' + name + '.js' });
  return { $, context };
}
// Numeric constant declared as `var A = 1, B = 2` or `A = 3;` in a script.
function constant(source, name) {
  const found = [...source.matchAll(new RegExp('(?:var |, |\\s)' + name + ' = (-?[\\d.]+(?:\\s*/\\s*[\\d.]+)?)(?=[,;\\s])', 'g'))];
  if (found.length !== 1) throw new Error('constant ' + name + ': ' + found.length + ' matches');
  return Function('return ' + found[0][1])();
}
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''));
  return ok;
}
function done(label) {
  console.log((failures ? 'RESULT: ' + failures + ' FAILED' : 'RESULT: all hold') + ' (' + label + ')');
  process.exitCode = failures ? 1 : 0;
}
module.exports = { LANE, SCRIPTS, src, bare, constant, check, done };

'use strict';
// Where Deadlock is installed, for scripts that are not Node: node tools/source2/where.js <what>
//   dir (the install folder), game, citadel, addons, gamePak (pak01_dir.vpk), steamInf, consoleLog
// Prints that path; exit 1 when there is no install. The search and its override (DEADLOCK_DIR) are in install.js.
const { findDeadlock, nodeDeps } = require('./index');

const what = process.argv[2], found = findDeadlock(nodeDeps());
if (!['dir', 'game', 'citadel', 'addons', 'gamePak', 'steamInf', 'consoleLog'].includes(what)) {
  console.error('Usage: node tools/source2/where.js dir|game|citadel|addons|gamePak|steamInf|consoleLog');
  process.exitCode = 2;
} else if (found[what]) console.log(found[what]);
else {
  console.error(`Deadlock not found in any Steam library; set DEADLOCK_DIR to its folder (...\\steamapps\\common\\Deadlock). Checked: ${found.tried.join(', ') || 'nothing'}`);
  process.exitCode = 1;
}

'use strict';
// Which VPK carries the runtime the ShowRank lane's layouts call: shared by build.js (it must) and doctor.js (does it).
const path = require('node:path');

// The candidates in order: the installed addons/pak89_dir.vpk (when a Deadlock install was found), then the repo's
// showrank_barebones_dir.vpk; only existing files.
function showrankCandidates(deps, steamInf, repoVpk) {
  const addons = steamInf ? path.join(path.dirname(steamInf), 'addons') : '(no Deadlock install found)';
  return { addons, candidates: [...(steamInf ? [path.join(addons, 'pak89_dir.vpk')] : []), repoVpk].filter(f => deps.fs.existsSync(f)) };
}

// The first candidate holding `script` (case-insensitive), or null. `pathsOf(candidate)` returns the paths in it, or null to
// skip one it could not read; `onMiss(candidate)` runs for each candidate that lacks the script.
function findShowrankCarrier(candidates, script, pathsOf, onMiss = () => {}) {
  for (const candidate of candidates) {
    const paths = pathsOf(candidate);
    if (!paths) continue;
    if (paths.some(file => file.toLowerCase() === script.toLowerCase())) return candidate;
    onMiss(candidate);
  }
  return null;
}

module.exports = { showrankCandidates, findShowrankCarrier };

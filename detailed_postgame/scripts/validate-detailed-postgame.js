// Detailed Post Scoreboard Menu (pak11) validator.
// The board is a fork of Observer HUD's post-game board (observer_hud pg_*) without the observer extras.
// The checks are adapted from the board part of observer_hud/scripts/validate-observer-hud.js; observer_hud
// is never edited for this mod. They run the board in the same synthetic Panorama VM (the dashboard page,
// its reused scoreboard rows and the stock graph tooltip) and check:
//  1. the pak loads only its own files (detailed_postgame/ paths), and the page override is the pinned
//     stock page plus the loader include minus the flame video src;
//  2. it builds when the match loads and again for the next match on the reused rows, never twice;
//  3. it is cheap while hidden and little while shown; a reopen without events is still found;
//  4. a layout reload keeps one loop and one listener;
//  5. the scan reads souls by source and the soul lead from the stock tooltip, never drawing it meanwhile;
//  6. none of the observer extras is left: no web page, no handoff listener, stock team names only.
// The checks live in ../tests/, one file per part of a surface; a file runs its checks when it is loaded.
//   node validate-detailed-postgame.js                 every check (what the build runs)
//   node validate-detailed-postgame.js board           one surface: board, replay or package
//   node validate-detailed-postgame.js board-items     one file
// DPS_CHECK=<text> runs only matching checks. Writes .tmp/detailed-postgame-validate.json.
// It proves no rendering or CSS behaviour; that needs the game.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FILES = ["board-read", "board-page", "board-items", "board-rows", "replay-model", "replay-page", "replay-demo", "replay-abilities", "package"];
const wanted = process.argv.slice(2);
const matches = (file, name) => file === name || file.startsWith(`${name}-`);
const unknown = wanted.filter((name) => !FILES.some((file) => matches(file, name)));
if (unknown.length) {
  console.error(`Unknown checks: ${unknown.join(", ")}. Use board, replay, package or one of: ${FILES.join(", ")}`);
  process.exit(1);
}

const { results, REPO } = require("../tests/harness.js");
for (const file of FILES) if (!wanted.length || wanted.some((name) => matches(file, name))) require(`../tests/${file}.js`);
if (wanted.length) results.only = wanted;

const out = path.join(REPO, ".tmp", "detailed-postgame-validate.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(results, null, 2));
console.log(`${results.checks.length} checks passed${wanted.length ? ` (${wanted.join(", ")} only)` : ""}; artifact ${path.relative(REPO, out)}`);

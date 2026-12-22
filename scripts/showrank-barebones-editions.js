#!/usr/bin/env node
'use strict';

// Derives the no-missing edition from showrank_barebones/panorama by removing every
// "[no-missing: cut begin]" ... "[no-missing: cut end]" line range (markers included). The result is never committed.
//   node scripts/showrank-barebones-editions.js --out <dir>   write the edition to <dir>/panorama
//   node scripts/showrank-barebones-editions.js --check       derive it in memory and check what it ships
// The tests run the derived edition themselves: harness.createGame({ edition: 'no-missing' }).

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { composeBarebonesRuntime } = require('./profile-stats-community-composition');

const REPOSITORY_ROOT = path.resolve(__dirname, '..');
const SOURCE_ROOT = path.join(REPOSITORY_ROOT, 'showrank_barebones', 'panorama');
const CUT_BEGIN = '[no-missing: cut begin]';
const CUT_END = '[no-missing: cut end]';

// Missing-lane names that must not survive in the no-missing edition, matched case-insensitively.
const FORBIDDEN_MARKERS = {
  'scripts/showrank_barebones.js': [
    'ShowRankBarebonesMissing', 'ShowRankBarebonesToast', 'ShowRankBarebonesNotificationRoot', 'installMissing',
    'MISSING_', 'ENEMY MISSING', 'matchSeconds', 'GameTime', 'HealthVisible'
  ],
  'layout/citadel_hud_top_bar.xml': ['ShowRankBarebonesNotificationRoot', 'MISSING'],
  'layout/citadel_hud_top_bar_player.xml': ['ShowRankBarebonesMissing', 'MISSING'],
  'styles/showrank_barebones_topbar.css': [
    'ShowRankBarebonesMissing', 'ShowRankBarebonesToast', 'ShowRankBarebonesNotificationRoot', 'MISSING', 'HealthVisible'
  ]
};

function listFiles(root, relative = '') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(relative, entry.name);
    return entry.isDirectory() ? listFiles(root, child) : [child];
  }).sort();
}

function cutRegions(text, label) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const kept = [];
  let open = 0;
  text.split(newline).forEach((line, index) => {
    if (line.includes(CUT_BEGIN)) {
      if (open) throw new Error(`${label}:${index + 1}: nested cut region`);
      open = index + 1;
    } else if (line.includes(CUT_END)) {
      if (!open) throw new Error(`${label}:${index + 1}: cut end without begin`);
      open = 0;
    } else if (!open) {
      kept.push(line);
    }
  });
  if (open) throw new Error(`${label}:${open}: cut region never ends`);
  return kept.join(newline);
}

function deriveNoMissing() {
  const files = new Map();
  for (const file of listFiles(SOURCE_ROOT)) {
    files.set(file, cutRegions(fs.readFileSync(path.join(SOURCE_ROOT, file), 'utf8'), `showrank_barebones/panorama/${file}`));
  }
  for (const [file, markers] of Object.entries(FORBIDDEN_MARKERS)) {
    if (!files.has(file)) throw new Error(`no-missing edition lacks ${file}`);
    const shipped = file === 'scripts/showrank_barebones.js'
      ? composeBarebonesRuntime(REPOSITORY_ROOT, files.get(file))
      : files.get(file);
    if (file.endsWith('.js')) new vm.Script(shipped, { filename: `no-missing ${file}` });
    const text = shipped.toLowerCase();
    for (const marker of markers) {
      if (text.includes(marker.toLowerCase())) throw new Error(`no-missing ${file} still contains "${marker}"; mark it with a cut region`);
    }
  }
  return files;
}

function writeNoMissing(outputRoot) {
  const target = path.join(path.resolve(outputRoot), 'panorama');
  if (fs.existsSync(target)) throw new Error(`refusing to overwrite ${target}`);
  for (const [file, text] of deriveNoMissing()) {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.writeFileSync(path.join(target, file), text);
  }
}

function main(argv) {
  if (argv.length === 1 && argv[0] === '--check') deriveNoMissing();
  else if (argv.length === 2 && argv[0] === '--out') writeNoMissing(argv[1]);
  else throw new Error('Usage: node scripts/showrank-barebones-editions.js --check | --out <dir>');
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { cutRegions, deriveNoMissing, writeNoMissing, FORBIDDEN_MARKERS };

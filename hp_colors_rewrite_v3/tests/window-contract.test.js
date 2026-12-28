'use strict';
// settings/window.json is the one source of the numbers the renderer, the stylesheets, the layouts and the window shader
// share: a copy that differs stops the generator, and so every build.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWindow, windowDifferences } = require('../tools/lib/window-contract');

const ROOT = path.resolve(__dirname, '..');
const FILES = { renderer: 'panorama/scripts/hp_colors_v3_renderer.js', world: 'panorama/styles/hp_colors_v3_world.css', menu: 'panorama/styles/hp_colors_v3_menu.css',
  manifest: 'vendor/canvas-shader/manifest.json', contract: 'settings/window.json' };
function copy(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-window-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of Object.values(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.copyFileSync(path.join(ROOT, file), path.join(root, file));
  }
  return root;
}
function leaves(value, at = []) {
  return typeof value === 'object' ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...at, key])) : [at];
}

test('every copy of the window contract agrees with settings/window.json', () => assert.deepEqual(windowDifferences(ROOT), []));

// The manifest is written by the shader export: give the copy one that matches, so that only the change under test differs.
function matchingManifest(root) {
  const file = path.join(root, FILES.manifest), manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.build.window = readWindow(root);
  fs.writeFileSync(file, JSON.stringify(manifest));
  return root;
}
// The hand-written files that hold a copy of each number (beside the shader's manifest, which holds all of them). The
// renderer pads both sides alike, so the frame's right and bottom edges are written in the stylesheets only.
function copies(at) {
  if (/^canvas/.test(at)) return ['renderer', 'menu.css', 'world.css'];
  if (/^frame\.(left|top)$/.test(at)) return ['renderer', 'menu.css', 'world.css'];
  if (/^frame\./.test(at)) return ['menu.css', 'world.css'];
  if (/^body\.(headRadius|feet|columnTop|leastScale|mostScale|leanMost|leanFull|leanNone)$/.test(at)) return []; // the shader's alone
  return ['renderer'];
}

test('changing any number of the contract alone is refused, by the shader and by every hand-written copy of it', t => {
  const root = matchingManifest(copy(t)), file = path.join(root, FILES.contract);
  assert.deepEqual(windowDifferences(root), [], 'the copy itself agrees');
  const names = leaves(readWindow(ROOT)).map(at => at.join('.'));
  for (const at of leaves(readWindow(ROOT))) {
    const next = readWindow(ROOT), owner = at.slice(0, -1).reduce((value, key) => value[key], next);
    owner[at.at(-1)]++;
    fs.writeFileSync(file, JSON.stringify(next));
    const found = windowDifferences(root).join('\n'), name = at.join('.');
    assert.match(found, /manifest\.json/, name);
    if (at[0] === 'frame') assert.match(found, /window\.json frame is/, name + ': the frame is centred on the canvas');
    for (const [copyName, says] of Object.entries({ renderer: /renderer\.js/, 'world.css': /world\.css/, 'menu.css': /menu\.css/ })) {
      assert.equal(says.test(found), copies(name).includes(copyName), name + ' and ' + copyName + ':\n' + found);
    }
  }
  for (const name of ['frame.right', 'version', 'regions.most', 'regions.origin', 'marker.head', 'marker.region', 'hiddenCode']) assert.ok(names.includes(name), name);
});

test('a copy that drifts is named', t => {
  const root = matchingManifest(copy(t));
  for (const [file, from, to, says] of [['renderer', 'FRAME_PAD_X = 800', 'FRAME_PAD_X = 801', /FRAME_PAD_X is 801/], ['renderer', 'MARKER_LINE = 209', 'MARKER_ROW = 209', /MARKER_LINE is undefined/],
    ['renderer', 'REGIONS_MOST = 8', 'REGIONS_MOST = 7', /REGIONS_MOST is 7/], ['renderer', 'MARKER_VERSION = 1', 'MARKER_VERSION = 4', /MARKER_VERSION is 4/],
    ['renderer', 'HEIGHT_BIAS = 32', 'HEIGHT_BIAS = 0', /HEIGHT_BIAS is 0/], ['renderer', 'MODE_RIGHT = 3', 'MODE_RIGHT = 4', /MODE_RIGHT is 4/],
    ['world', 'margin: -800px 0px 0px -800px;', 'margin: -800px 0px 0px -799px;', /world\.css window frame margin/], ['menu', '#HPColorsPreviewReadoutAnchor\n{\n\twidth: 1800px;', '#HPColorsPreviewReadoutAnchor\n{\n\twidth: 1801px;', /menu\.css window frame width/]]) {
    const target = path.join(root, FILES[file]), text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(text.split(from).length, 2, from);
    fs.writeFileSync(target, text.replace(from, to));
    const found = windowDifferences(root);
    assert.equal(found.length, 1, found.join('\n')); assert.match(found[0], says);
    fs.writeFileSync(target, text);
  }
});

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

test('changing any number of the contract alone is refused, by the shader and by at least one hand-written copy', t => {
  const root = copy(t), file = path.join(root, FILES.contract);
  for (const at of leaves(readWindow(ROOT))) {
    const next = readWindow(ROOT), owner = at.slice(0, -1).reduce((value, key) => value[key], next);
    owner[at.at(-1)]++;
    fs.writeFileSync(file, JSON.stringify(next));
    const found = windowDifferences(root).join('\n'), name = at.join('.');
    assert.match(found, /manifest\.json/, name);
    // The block count is read by the layout patch, not copied.
    if (name !== 'marker.blocks') assert.match(found, /renderer\.js/, name);
  }
});

test('a copy that drifts is named', t => {
  const root = copy(t);
  for (const [file, from, to, says] of [['renderer', 'QUAD_LEFT = -400', 'QUAD_LEFT = -401', /QUAD_LEFT is -401/], ['renderer', 'MARKER_LINE = 209', 'MARKER_ROW = 209', /MARKER_LINE is undefined/],
    ['world', 'margin: -410px 0px 0px -400px;', 'margin: -410px 0px 0px -399px;', /world\.css window frame margin/], ['menu', '#HPColorsPreviewReadoutAnchor\n{\n\twidth: 1000px;', '#HPColorsPreviewReadoutAnchor\n{\n\twidth: 1001px;', /menu\.css window frame width/]]) {
    const target = path.join(root, FILES[file]), text = fs.readFileSync(target, 'utf8');
    assert.equal(text.split(from).length, 2, from);
    fs.writeFileSync(target, text.replace(from, to));
    const found = windowDifferences(root);
    assert.equal(found.length, 1, found.join('\n')); assert.match(found[0], says);
    fs.writeFileSync(target, text);
  }
});

'use strict';
// The window contract: the numbers the renderer, the stylesheets, the layouts and the window shader must agree on.
// settings/window.json is the one place to change them. The layout patch (stock-layouts.js) and the shader export
// (research/canvas-shader/canvas_shader.py) read it; the hand-written script and stylesheets and the vendored shader
// are compared with it here, on every generator run.
//   canvas        the stock overlay canvas, css px (across, down)
//   quad          what the shader draws into, in canvas coordinates
//   usableHeight  canvas rows below it carry the marker and are never shown
//   scaleSteps    window scale s = 1 + code / scaleSteps; `hiddenCode` draws nothing, the codes below it are scales
//   marker        colour blocks the shader reads: count, left edge of the first, their centre line, their size
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'settings/window.json';
const RENDERER = 'panorama/scripts/hp_colors_v3_renderer.js';
const MANIFEST = 'vendor/canvas-shader/manifest.json';
const FRAMES = [['hp_colors_v3_world.css', '#HPColorsV3Stage'], ['hp_colors_v3_menu.css', '#HPColorsPreviewCanvas']];

const readWindow = root => JSON.parse(fs.readFileSync(path.join(root, FILE), 'utf8'));

// Declared numbers by name, from the renderer's `var A = 1, B = -2` lines.
function constant(source, name) {
  const found = [...source.matchAll(new RegExp(`(?:var |, )${name} = (-?[\\d.]+)(?=[,;])`, 'g'))];
  return found.length === 1 ? Number(found[0][1]) : undefined;
}
// The first rule whose selector list starts with the window class on `owner`, as { property: value }.
function frameRule(css, owner) {
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const first = selectors.trim().split(',')[0].trim();
    if (first.includes('.HPColorsV3Window') && first.includes(owner))
      return Object.fromEntries(body.split(';').map(line => line.split(':').map(part => part.trim())).filter(pair => pair.length === 2));
  }
  return {};
}

function windowDifferences(root) {
  const want = readWindow(root), { canvas: [width, height], quad, marker } = want, found = [];
  const expect = (where, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) found.push(`${where} is ${JSON.stringify(actual)}, ${FILE} says ${JSON.stringify(expected)}`);
  };
  const source = fs.readFileSync(path.join(root, RENDERER), 'utf8');
  for (const [name, value] of Object.entries({ STOCK_CANVAS_WIDTH: width, STOCK_CANVAS_HEIGHT: height, QUAD_LEFT: quad.left, QUAD_TOP: quad.top,
    QUAD_RIGHT: quad.right, QUAD_BOTTOM: quad.bottom, USABLE_HEIGHT: want.usableHeight, SCALE_STEPS: want.scaleSteps, HIDDEN_CODE: want.hiddenCode,
    MARKER_LEFT: marker.left, MARKER_LINE: marker.line, MARKER_SIZE: marker.size })) expect(`${RENDERER} ${name}`, constant(source, name), value);
  const across = -quad.left, down = -quad.top, frame = {
    width: quad.right - quad.left + 'px', height: quad.bottom - quad.top + 'px', margin: `${-down}px 0px 0px ${-across}px`,
    padding: `${down}px ${quad.right - width}px ${quad.bottom - height}px ${across}px` };
  for (const [file, owner] of FRAMES) {
    const rule = frameRule(fs.readFileSync(path.join(root, 'panorama/styles', file), 'utf8'), owner);
    for (const [property, value] of Object.entries(frame)) expect(`${file} window frame ${property}`, rule[property], value);
  }
  expect(`${MANIFEST} (the shader was exported with other numbers; regenerate it) window`,
    JSON.parse(fs.readFileSync(path.join(root, MANIFEST), 'utf8')).build.window, want);
  return found;
}
function checkWindowContract(root) {
  const found = windowDifferences(root);
  if (found.length) throw new Error('Window contract:\n  ' + found.join('\n  '));
}
module.exports = { readWindow, windowDifferences, checkWindowContract };

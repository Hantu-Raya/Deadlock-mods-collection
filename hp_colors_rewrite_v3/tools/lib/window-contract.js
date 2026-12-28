'use strict';
// The window contract: the numbers the renderer, the stylesheets, the layouts and the window shader must agree on.
// settings/window.json is the one place to change them. The layout patch (stock-layouts.js) and the shader export
// (research/canvas-shader/canvas_shader.py) read it; the hand-written script and stylesheets and the vendored shader
// are compared with it here, on every generator run.
//   canvas        the stock overlay canvas, css px (across, down)
//   frame         the padded panel frames around the canvas (world and preview stylesheets), in canvas coordinates
//   usableHeight  canvas rows below it carry the marker and are never shown
//   scaleSteps    scale s = 1 + code / scaleSteps; `hiddenCode` draws nothing, the codes below it are scales
//   version       of the marker, 1 to 7 and then 1 again (three bits); a shader ignores every other one
//   regions       how many the shader draws, the grid of their canvas corners and sizes, the zero of their screen
//                 corners, and the steps of a region's own sideways stretch
//   marker        colour blocks the shader reads: left edge of the first, their centre line, their size, the blocks
//                 before the first region and those of one region
//   body          the hero's body in the marker: head distance in units, from -heightBias up, and in steps of bodyStep the
//                 way from there to the ground and how far over the head the header hangs. The rest is the shader's own: headRadius, the world units the head
//                 reaches towards a camera that looks down or up; the header and the side column (bar, ultimate, effects)
//                 scale as one with the hero, between leastScale and mostScale; the column leans with the body, by
//                 leanMost degrees at most:
//                 fully while the camera looks up or down by leanFull degrees or less, not at all from leanNone on
//   modes         how the shader moves a region with the body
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
  const want = readWindow(root), { canvas: [width, height], frame: { left, top, right, bottom }, regions, marker, body, modes } = want, found = [];
  const expect = (where, actual, expected) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) found.push(`${where} is ${JSON.stringify(actual)}, ${FILE} says ${JSON.stringify(expected)}`);
  };
  const source = fs.readFileSync(path.join(root, RENDERER), 'utf8');
  for (const [name, value] of Object.entries({ STOCK_CANVAS_WIDTH: width, STOCK_CANVAS_HEIGHT: height, FRAME_PAD_X: -left, FRAME_PAD_Y: -top, USABLE_HEIGHT: want.usableHeight, SCALE_STEPS: want.scaleSteps, HIDDEN_CODE: want.hiddenCode,
    MARKER_LEFT: marker.left, MARKER_LINE: marker.line, MARKER_SIZE: marker.size,
    MARKER_HEAD: marker.head, MARKER_REGION: marker.region, MARKER_VERSION: want.version, REGIONS_MOST: regions.most, REGION_GRID: regions.grid,
    REGION_ORIGIN: regions.origin, STRETCH_STEPS: regions.stretchSteps, HEIGHT_BIAS: body.heightBias, BODY_STEP: body.bodyStep,
    MODE_PLAIN: modes.plain, MODE_HEADER: modes.header, MODE_LEFT: modes.left, MODE_RIGHT: modes.right })) expect(`${RENDERER} ${name}`, constant(source, name), value);
  // The plan pads both sides alike, so the frame is centred on the canvas.
  expect(`${FILE} frame`, [right - width, bottom - height], [-left, -top]);
  const frame = { width: right - left + 'px', height: bottom - top + 'px', margin: `${top}px 0px 0px ${left}px`,
    padding: `${-top}px ${right - width}px ${bottom - height}px ${-left}px` };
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

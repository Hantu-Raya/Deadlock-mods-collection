'use strict';
// The marker between the renderer script and the window shader: exhaustive checks of the encoding and of the
// constants both sides rely on. Run: node prove-marker.js   (seconds, one process, read only)
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { LANE, src, constant, check, done } = require('./lib');
const { decode } = require(path.join(LANE, 'tests/marker-fixture.js'));
const W = JSON.parse(fs.readFileSync(path.join(LANE, 'settings/window.json'), 'utf8'));
const renderer = src('renderer');
const $ = { Msg() {}, GetContextPanel() { return null; } };
vm.runInContext(renderer, vm.createContext({ $, console }), { filename: 'hp_colors_v3_renderer.js' });
const api = $.HPColorsV3Renderer, colors = marker => Array.from(api.markerColors(marker));

// M1 block count: the writer makes head + region * n blocks; the encoder must return exactly that many colours.
{
  const bad = [];
  for (let n = 1; n <= W.regions.most; n++) {
    const regions = Array.from({ length: n }, () => [0, 0, 0, 0, 2, 2, 0]);
    const got = colors({ code: 1, regions }).length;
    if (got !== W.marker.head + W.marker.region * n) bad.push(n + ':' + got);
  }
  check('M1 markerColors length == marker.head + marker.region * n for n = 1..' + W.regions.most, !bad.length, bad.join(' '));
}

// M2 the blocks lie on the canvas, under the shown rows, at every region count.
{
  const blocks = W.marker.head + W.marker.region * W.regions.most, right = W.marker.left + W.marker.size * blocks;
  check('M2 last block ends inside the canvas width', right <= W.canvas[0], 'left ' + W.marker.left + ' + ' + W.marker.size + ' * ' + blocks + ' = ' + right + ' <= ' + W.canvas[0]);
  check('M2 block rows are below the usable height and inside the canvas', W.marker.line - W.marker.size / 2 >= W.usableHeight && W.marker.line + W.marker.size / 2 <= W.canvas[1],
    'rows ' + (W.marker.line - W.marker.size / 2) + '..' + (W.marker.line + W.marker.size / 2) + ', usable ' + W.usableHeight + ', canvas ' + W.canvas[1]);
  console.log('note M2: spare room ' + (W.canvas[0] - right) + ' px = ' + Math.floor((W.canvas[0] - right) / W.marker.size) + ' block(s); a ninth region (10 blocks) would not fit');
}

// M3 bit widths hold the ranges window.json allows.
{
  check('M3 region count fits 3 bits', W.regions.most - 1 <= 7);
  check('M3 scale codes and the hidden code fit 6 bits, hidden is not a scale', W.hiddenCode <= 63 && constant(renderer, 'WIDEST_CODE') < W.hiddenCode, 'widest ' + constant(renderer, 'WIDEST_CODE') + ', hidden ' + W.hiddenCode);
  check('M3 version fits 3 bits', W.version >= 0 && W.version <= 7, 'version ' + W.version);
  check('M3 screen corner zero is 2^10 (11 bits)', W.regions.origin === 1024);
  check('M3 canvas / grid fits 7 bits', W.canvas[0] / W.regions.grid <= 127 && W.usableHeight / W.regions.grid <= 127, W.canvas[0] / W.regions.grid + ', ' + W.usableHeight / W.regions.grid);
  check('M3 stretch steps fit 4 bits', W.regions.stretchSteps === 16);
  check('M3 modes fit 6 bits and are distinct', Object.values(W.modes).every(m => m >= 0 && m <= 63) && new Set(Object.values(W.modes)).size === Object.keys(W.modes).length);
}

// M4 every field, over its whole bit range, in every region position, reads back through the shader's layout
// (tests/marker-fixture.js decode). Two backgrounds (all other fields lowest, all highest) show no field leaks into another.
{
  const lowest = () => [-1024, -1024, 0, 0, 0, 0, 0, 0], highest = () => [1023, 1023, 254, 254, 254, 254, 15, 63];
  const FIELDS = [['X', 0, -1024, 1023, 1], ['Y', 1, -1024, 1023, 1], ['x', 2, 0, 254, 2], ['y', 3, 0, 254, 2], ['w', 4, 0, 254, 2], ['h', 5, 0, 254, 2], ['mode', 7, 0, 63, 1]];
  let tried = 0, bad = [];
  for (const background of [lowest, highest]) for (let n = 1; n <= W.regions.most; n++) for (let at = 0; at < n; at++) for (const [name, index, lo, hi, step] of FIELDS) {
    for (let value = lo; value <= hi; value += step) {
      const regions = Array.from({ length: n }, background); regions[at][index] = value;
      const marker = { code: background === lowest ? 0 : 63, regions, ht: background === lowest ? -32 : 31, w: background === lowest ? 0 : 63, d: background === lowest ? 0 : 63, h: background === lowest ? 0 : 126 };
      let seen; tried++;
      try { seen = decode(colors(marker)); } catch (error) { bad.push(name + '=' + value + ' n=' + n + ': ' + error.message); continue; }
      const ok = seen.regions.length === n && seen.ht === marker.ht && seen.w === marker.w && seen.d === marker.d && seen.h === marker.h &&
        seen.regions.every((r, i) => r.X === regions[i][0] && r.Y === regions[i][1] && r.x === regions[i][2] && r.y === regions[i][3] && r.w === regions[i][4] && r.h === regions[i][5] && r.mode === regions[i][7]);
      if (!ok && bad.length < 5) bad.push(name + '=' + value + ' n=' + n + ' at ' + at);
    }
  }
  check('M4 region fields: every value of every field in every region position round-trips', !bad.length, tried + ' markers ' + bad.join('; '));
  let body = 0, bodyBad = [];
  for (let ht = -32; ht <= 31; ht++) for (let w = 0; w <= 63; w += 7) for (let d = 0; d <= 63; d += 7) for (let h = 0; h <= 126; h += 14) {
    const seen = decode(colors({ code: 5, regions: [lowest()], ht, w, d, h })); body++;
    if (seen.ht !== ht || seen.w !== w || seen.d !== d || seen.h !== h) bodyBad.push([ht, w, d, h].join('/'));
  }
  for (const [key, lo, hi, step] of [['ht', -32, 31, 1], ['w', 0, 63, 1], ['d', 0, 63, 1], ['h', 0, 126, 2]]) for (let v = lo; v <= hi; v += step) {
    const marker = { code: 5, regions: [highest()], ht: 31, w: 63, d: 63, h: 126 }; marker[key] = v;
    const seen = decode(colors(marker)); body++;
    if (seen[key] !== v) bodyBad.push(key + '=' + v);
  }
  check('M4 body fields ht, w, d, h round-trip over their ranges', !bodyBad.length, body + ' markers ' + bodyBad.slice(0, 4).join(' '));
  // what the bits cannot hold: the first value past each range is read back as another value, silently
  const wraps = [];
  const past = (label, marker, read) => { let seen = null; try { seen = decode(colors(marker)); } catch (error) { wraps.push(label + ' -> check fails'); return; } wraps.push(label + ' -> ' + read(seen)); };
  past('X=1024', { code: 0, regions: [[1024, 0, 0, 0, 2, 2, 0]] }, s => 'X=' + s.regions[0].X);
  past('X=-1025', { code: 0, regions: [[-1025, 0, 0, 0, 2, 2, 0]] }, s => 'X=' + s.regions[0].X);
  past('w=256', { code: 0, regions: [[0, 0, 0, 0, 256, 2, 0]] }, s => 'w=' + s.regions[0].w);
  past('x=3 (odd)', { code: 0, regions: [[0, 0, 3, 0, 2, 2, 0]] }, s => 'x=' + s.regions[0].x);
  past('d=64', { code: 0, regions: [[0, 0, 0, 0, 2, 2, 0]], d: 64 }, s => 'd=' + s.d);
  past('d=10.5', { code: 0, regions: [[0, 0, 0, 0, 2, 2, 0]], d: 10.5 }, s => 'd=' + s.d);
  past('h=128', { code: 0, regions: [[0, 0, 0, 0, 2, 2, 0]], h: 128 }, s => 'h=' + s.h);
  past('ht=32', { code: 0, regions: [[0, 0, 0, 0, 2, 2, 0]], ht: 32 }, s => 'ht=' + s.ht);
  console.log('note M4: out-of-range inputs wrap without an error (the writer must never produce them): ' + wraps.join(', '));
}

// M5 every hero body in the table fits its marker bits: W in 0..63, H even and 0..126, HT + bias in 0..63.
{
  const table = /var HERO_BODIES = ((?:"[^"]*"\s*\+?\s*)+);/.exec(renderer);
  const text = Function('return ' + table[1])(), heroes = text.trim().split(/\s+/).map(item => item.split(':'));
  const V_HEAD = constant(renderer, 'V_HEAD');
  const others = [...renderer.matchAll(/(DUMMY_BODY|UNKNOWN_BODY) = Object\.freeze\(\{ ht: V_HEAD, w: (\d+), h: (\d+) \}\)/g)].map(m => [m[1], m[2], m[3]]);
  const bad = heroes.concat(others).filter(([, w, h]) => !(Number.isInteger(+w) && +w >= 0 && +w <= 63 && Number.isInteger(+h) && +h % W.body.bodyStep === 0 && +h >= 0 && +h / W.body.bodyStep <= 63));
  check('M5 all ' + heroes.length + ' hero bodies and the two fallbacks fit: W 0..63, H even 0..126', !bad.length && others.length === 2, bad.map(b => b.join(':')).join(' '));
  check('M5 head distance V_HEAD + heightBias fits 6 bits and is whole', Number.isInteger(V_HEAD) && V_HEAD + W.body.heightBias >= 0 && V_HEAD + W.body.heightBias <= 63, 'V_HEAD ' + V_HEAD);
  const names = heroes.map(h => h[0]);
  check('M5 no hero is listed twice', new Set(names).size === names.length);
}

// M6 the shader source reads the same layout: block indices, check rule, field order (text comparison of the hlsl).
{
  const hlsl = fs.readFileSync(path.join(LANE, 'research/canvas-shader/canvas_window.hlsl'), 'utf8');
  check('M6 shader check rule is (check * 5 + v + 1) & 4095, as markerColors', /check = \(check \* 5 \+ v \+ 1\) & 4095;/.test(hlsl) && /check = check \* 5 \+ symbol \+ 1 & 4095/.test(renderer));
  check('M6 shader reads head at blocks 3,4, check at 5,6, body at 7..10', /checked\(3\);[\s\S]*checked\(4\) << 6;[\s\S]*symbol\(5\);[\s\S]*symbol\(6\) << 6;[\s\S]*checked\(7\) - HEIGHT_BIAS;[\s\S]*checked\(8\);[\s\S]*checked\(9\);[\s\S]*checked\(10\) \* BODY_STEP;/.test(hlsl));
  check('M6 shader region fields: X, Y 11 bits, stretch 4, source 4 x 7 bits, mode last', /a & 2047\) - ORIGIN, int\(a >> 11 & 2047\) - ORIGIN/.test(hlsl) && /b >> 14 & 127, b >> 21 & 127/.test(hlsl) && /a >> 22 & 15/.test(hlsl) && /checked\(at \+ REGION - 1\)/.test(hlsl));
  check('M6 shader refuses a wrong check or version (stock picture)', /if \(check == want && head >> 9 == VERSION\)/.test(hlsl));
}
done('prove-marker');

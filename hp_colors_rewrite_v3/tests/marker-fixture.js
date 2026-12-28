'use strict';
// Reads the canvas marker as the shader does (research/canvas-shader/canvas_window.hlsl): colours in, regions and body out.
const assert = require('node:assert/strict');

function decode(colors) {
  const symbols = colors.map(color => {
    const [r, g, b] = color.match(/\d+/g).map(Number);
    return r / 85 | (g / 85) << 2 | (b / 85) << 4;
  });
  let check = 0;
  const read = at => { check = (check * 5 + symbols[at] + 1) & 4095; return symbols[at]; };
  let head = read(3); head |= read(4) << 6;
  const out = { version: head >> 9, ht: read(7) - 32, w: read(8), d: read(9), h: read(10) * 2, rise: read(11) * 2, regions: [] };
  for (let i = 0; i <= (head & 7); i++) {
    const s = [];
    for (let k = 0; k < 10; k++) s.push(read(12 + 10 * i + k));
    const a = s[0] | s[1] << 6 | s[2] << 12 | s[3] << 18 | (s[4] & 3) << 24;
    const b = s[4] >> 2 | s[5] << 4 | s[6] << 10 | s[7] << 16 | s[8] << 22;
    out.regions.push({ X: (a & 2047) - 1024, Y: (a >> 11 & 2047) - 1024, x: (b & 127) * 2, y: (b >> 7 & 127) * 2,
      w: (b >> 14 & 127) * 2, h: (b >> 21 & 127) * 2, mode: s[9] });
  }
  assert.equal(symbols[5] | symbols[6] << 6, check, 'check');
  assert.equal(colors.length, 12 + 10 * out.regions.length);
  return out;
}

module.exports = { decode };

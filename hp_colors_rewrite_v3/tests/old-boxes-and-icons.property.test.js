'use strict';
// PROP: in bar style OLD, at any bar size, place and max HP, the boxes begin and end where the V1 bar does, and the
// anchored level and ultimate icons sit at the middle of the visible boxes with the ultimate left of the first one.
// The rims and the kill marker lie on the same grid: a rim around each box, the marker at its share of the max HP.
// Past bugs: the icons were off the middle of the boxes; the boxes were wider than V1, the first under the ultimate (also
// after that, as rims that no longer surround the boxes).
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, engineLines, pipLayer } = require('./renderer-fixture');
const { runInVm } = require('./boot-layout');
const { computed } = require('./style-cascade');
const oldGrid = require('./old-grid');
const { seeds, random } = require('./seeded');

const px = (panel, key) => parseFloat(computed(panel, key));
const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual.toFixed(3)} != ${expected.toFixed(3)}`);

// The span of the shown boxes inside the 79 x 18 bar panel, from the stylesheet and the written box places.
function span(grid, layer) {
  const boxes = oldGrid.boxes(layer), height = px(grid, 'height'), top = 18 - px(grid, 'marginBottom') - height;
  const width = String(computed(grid, 'width')).endsWith('%') ? 79 * px(grid, 'width') / 100 : px(grid, 'width');
  const left = computed(grid, 'horizontalAlign') === 'left' ? px(grid, 'marginLeft') || 0 : (79 - width) / 2;
  return {
    count: boxes.length, left: left + width * Math.min(...boxes.map(b => b.x)) / 100, right: left + width * Math.max(...boxes.map(b => b.x + b.w)) / 100,
    top: top + height * Math.min(...boxes.map(b => b.y)) / 100, bottom: top + height * Math.max(...boxes.map(b => b.y + b.h)) / 100,
  };
}
function asV1(boxes, inner, what) {
  const from = px(inner, 'marginLeft'), to = from + px(inner, 'width');
  near(boxes.left, from, 0.1, `${what} the first box starts where the V1 bar does`);
  // A second row means the first one is full.
  if (boxes.count > 10) near(boxes.right, to, 0.1, `${what} a full row ends where the V1 bar does`);
  else assert.ok(boxes.right <= to + 0.1, `${what} a box ends past the V1 bar: ${boxes.right} > ${to}`);
}

// Each rim is its box grown by the outline on every side; the marker stands where its share of the max HP falls.
function onGrid(grid, boxes, outline, marker, { total, thickness, share }, what) {
  const width = px(grid, 'width'), height = px(grid, 'height');
  if (thickness) {
    const rims = oldGrid.rims(outline);
    assert.equal(rims.length, boxes.length, what + ' one rim per box');
    boxes.forEach((box, i) => {
      for (const [key, want] of [['x', width * box.x / 100 - thickness], ['w', width * box.w / 100 + 2 * thickness],
        ['y', height * box.y / 100 - thickness], ['h', height * box.h / 100 + 2 * thickness]]) near(rims[i][key], want, 0.02, `${what} rim ${i} ${key}`);
    });
  } else assert.equal(computed(outline, 'visibility'), 'collapse', what + ' no rims with the outline off');
  if (share === null) return assert.equal(computed(marker, 'visibility'), 'collapse', what + ' no kill marker');
  const hp = total * share / 100, at = Math.floor(hp / 100), [x, y] = marker.style.position.split(/\s+/).map(parseFloat);
  assert.equal(computed(marker, 'visibility'), 'visible', what + ' kill marker shows');
  near(x, boxes[at].x + 8.5 * (hp - at * 100) / 100, 0.002, what + ' kill marker x, percent of the grid');
  near(y, boxes[at].y, 0.002, what + ' kill marker row');
  near(parseFloat(marker.style.height), boxes[at].h, 0.002, what + ' kill marker height');
}

test('PROP OLD: boxes span the V1 bar, and the anchored icons sit at their middle left of the first one', () => {
  for (const seed of seeds(3)) {
    const r = random(seed), between = (from, to) => Math.round((from + (to - from) * r()) * 10) / 10;
    const fx = fixture(), find = id => fx.menu.harness.contextPanel.FindChildTraverse(id);
    engineLines(fx, 1000); fx.advance(600); fx.edit('barStyle', 'old'); fx.advance(150);
    runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), fx.menu.context);
    for (let round = 0; round < 30; round++) {
      // The engine draws HP lines, and so OLD draws boxes, from 250 to 12,749 HP (50 lines).
      const total = 250 + r.int(r.chance(0.5) ? 4500 : 12500);
      const width = between(47.4, 316), height = between(10.8, 72), ultSize = 5 + r.int(36);
      fx.edit('barWidth', width); fx.edit('barHeight', height); fx.edit('ultSize', ultSize);
      fx.edit('barOffsetX', r.chance(0.5) ? 0 : between(-40, 40)); fx.edit('barOffsetY', r.chance(0.5) ? -3.8 : between(-40, 30));
      const thickness = r.chance(0.8) ? (1 + r.int(20)) / 2 : 0, share = r.chance(0.8) ? 5 + r.int(76) : null;
      fx.edit('barOutlineEnabled', thickness > 0); if (thickness) fx.edit('barOutlineThickness', thickness);
      fx.edit('killMarkerEnabled', share !== null); if (share !== null) fx.edit('killMarkerThreshold', share);
      engineLines(fx, total); fx.setHealth(r.int(101)); fx.advance(1600);
      const what = `seed ${seed} round ${round} (${total} HP, bar ${width} x ${height}, ultimate ${ultSize}):`;
      const grid = fx.primary.FindChild('HPColorsV3PipGrid'), boxes = span(grid, pipLayer(fx, 'Empty'));
      assert.equal(computed(grid, 'visibility'), 'visible', what + ' boxes show');
      asV1(boxes, fx.inner, what + ' world');
      asV1(span(find('HPColorsPreviewPipGrid'), find('HPColorsPreviewPipEmpty')), find('HPColorsPreviewBarInner'), what + ' preview');
      const drawn = { total, thickness, share };
      onGrid(grid, oldGrid.boxes(pipLayer(fx, 'Empty')), pipLayer(fx, 'Outline'), grid.FindChild('HPColorsV3PipKillMarker'), drawn, what + ' world');
      // The preview draws its own sample HP: its boxes say how much.
      const sample = oldGrid.boxes(find('HPColorsPreviewPipEmpty')), shownHp = sample.reduce((sum, box) => sum + box.w * 100 / 8.5, 0);
      onGrid(find('HPColorsPreviewPipGrid'), sample, find('HPColorsPreviewPipOutline'),
        find('HPColorsPreviewPipKillMarker'), { ...drawn, total: shownHp }, what + ' preview');
      // Where the engine draws the bar panel: its stock place (centre 106.5, top 65), scaled from the top, then moved.
      const [, tx, ty] = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(fx.primary.style.transform), sx = parseFloat(fx.primary.style.uiScaleX) / 100, sy = parseFloat(fx.primary.style.uiScaleY) / 100;
      const middle = 65 + Number(ty) + (boxes.top + boxes.bottom) / 2 * sy, first = 106.5 + Number(tx) + (boxes.left - 39.5) * sx;
      near(parseFloat(fx.level.style.marginTop) + 10.5, middle, 0.1, what + ' level icon at the middle of the boxes');
      near(parseFloat(fx.ult.style.marginTop) + 10, middle, 0.1, what + ' ultimate icon at the middle of the boxes');
      const edge = parseFloat(fx.ult.style.marginLeft) + 10 + ultSize / 2;
      assert.ok(edge <= first - 0.5, `${what} the ultimate covers the first box: its edge ${edge.toFixed(2)}, the box ${first.toFixed(2)}`);
    }
  }
});

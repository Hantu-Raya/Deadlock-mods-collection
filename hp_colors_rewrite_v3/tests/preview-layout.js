'use strict';
// Shared by the preview and world-parity tests: models the preview pane's CSS layout and inherited ui-scale.
const { computed } = require('./style-cascade');
function walk(panel, visit) { visit(panel); for (const child of panel.children) walk(child, visit); }
const px = value => parseFloat(value) || 0;
// Model the fake tree's CSS layout and inherited ui-scale, not the adapter's default 120×32 boxes.
// Text extents are fixed fixture measurements; this is not a font rasterizer.
// `engine` adds what the window edition needs: parent padding (its large frames), flowing rows, and a layout that only
// moves on m.relayout(), as the game's moves on the next frame.
function modelPreviewLayout(m, baseScale, engine) {
  const canvas = m.find('HPColorsPreviewCanvas');
  function scale(panel) {
    let value = baseScale;
    for (let node = panel; node; node = node.GetParent()) {
      const uiScale = computed(node, 'uiScale');
      if (uiScale) value *= parseFloat(uiScale) / 100;
    }
    return value;
  }
  const horizontal = axis => axis === 'width';
  const sides = axis => horizontal(axis) ? ['Left', 'Right'] : ['Top', 'Bottom'];
  // "a", "a b", "a b c" or "a b c d" in css order: top, right, bottom, left.
  function box(panel, key, side) {
    const own = computed(panel, key + side);
    if (own !== undefined && own !== '') return px(own);
    const parts = String(computed(panel, key) || '0px').trim().split(/\s+/).map(px);
    const all = [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]];
    return all[['Top', 'Right', 'Bottom', 'Left'].indexOf(side)];
  }
  const padding = (panel, side) => engine ? box(panel, 'padding', side) : 0;
  const margin = (panel, side) => engine ? box(panel, 'margin', side) : px(computed(panel, 'margin' + side));
  const content = (panel, axis) => size(panel, axis) - padding(panel, sides(axis)[0]) - padding(panel, sides(axis)[1]);
  const shown = panel => panel.children.filter(child => computed(child, 'visibility') !== 'collapse');
  const flowing = child => computed(child, 'ignoreParentFlow') !== 'true';
  const outer = (child, axis) => size(child, axis) + margin(child, sides(axis)[0]) + margin(child, sides(axis)[1]);
  // fit-children: one below the other, or rows as wide as the panel; each icon at its own ui-scale.
  function iconsTall(panel) {
    const grid = /-wrap$/.test(computed(panel, 'flowChildren')), room = grid ? size(panel, 'width') : 0;
    let total = 0, wide = 0, tall = 0;
    for (const child of shown(panel)) {
      const own = parseFloat(computed(child, 'uiScale') || '100') / 100, w = outer(child, 'width') * own, h = outer(child, 'height') * own;
      if (wide + w > room) { total += tall; wide = tall = 0; }
      wide += w; tall = Math.max(tall, h);
    }
    return total + tall;
  }
  function size(panel, axis) {
    const value = computed(panel, axis);
    if (value && value.endsWith('px')) return parseFloat(value);
    if (value && value.endsWith('%')) return content(panel.GetParent(), axis) * parseFloat(value) / 100;
    if (value === 'width-percentage(100%)') return size(panel, 'width');
    if (panel.id === 'HPColorsPreviewPickups' && axis === 'height') return iconsTall(panel);
    if (panel.id === 'HPColorsPreviewName') return axis === 'width' ? 56 : 20;
    if (engine && panel.id === 'HPColorsPreviewReadoutLine') {
      const extents = shown(panel).filter(flowing).map(child => outer(child, axis));
      const inner = horizontal(axis) ? extents.reduce((sum, each) => sum + each, 0) : Math.max(0, ...extents);
      return inner + padding(panel, sides(axis)[0]) + padding(panel, sides(axis)[1]);
    }
    if (panel.id === 'HPColorsPreviewReadoutLine' || panel.id === 'HPColorsPreviewHpText') return axis === 'width' ? 36 : 28;
    if (panel.id === 'HPColorsPreviewHpPercent') return axis === 'width' ? 20 : 28;
    if (panel.id === 'HPColorsPreviewLevelLabel') return axis === 'width' ? 21 : 12;
    throw new Error('Unmodeled preview extent: ' + panel.id + '.' + axis);
  }
  function offset(panel, axis) {
    if (panel === canvas) return 0;
    const [start, end] = sides(axis), parent = panel.GetParent();
    const leading = margin(panel, start), trailing = margin(panel, end);
    if (engine && computed(parent, 'flowChildren') === (horizontal(axis) ? 'right' : 'down') && flowing(panel)) {
      const before = shown(parent).slice(0, Math.max(0, shown(parent).indexOf(panel))).filter(flowing);
      return padding(parent, start) + before.reduce((sum, child) => sum + outer(child, axis), 0) + leading;
    }
    const align = computed(panel, horizontal(axis) ? 'horizontalAlign' : 'verticalAlign');
    const free = content(parent, axis) - size(panel, axis) - leading - trailing;
    return padding(parent, start) + leading + (align === 'center' || align === 'middle' ? free / 2 : align === 'right' || align === 'bottom' ? free : 0);
  }
  // The last layout pass, per panel; a panel never laid out yet is measured as it stands.
  let laid = new WeakMap();
  const names = ['actualuiscale_x', 'actualuiscale_y', 'actuallayoutwidth', 'actuallayoutheight', 'actualxoffset', 'actualyoffset'];
  const live = new WeakMap();
  walk(canvas, panel => {
    if (/BarTick/.test(panel.id)) return; // Created after attach; tick placement is asserted separately.
    const read = {};
    for (const axis of ['x', 'y']) {
      const extent = axis === 'x' ? 'width' : 'height';
      // Live 6779: Panorama skips layout for opacity-0 panels (actuallayoutwidth 0, offsets FLT_MAX).
      const skipped = () => computed(panel, 'opacity') === '0';
      read['actualuiscale_' + axis] = () => scale(panel);
      read['actuallayout' + extent] = () => skipped() ? 0 : size(panel, extent) * scale(panel);
      read['actual' + axis + 'offset'] = () => skipped() ? 3.4028234663852886e+38 : offset(panel, extent) * scale(panel);
    }
    live.set(panel, read);
    for (const name of names) Object.defineProperty(panel, name, { configurable: true,
      get: () => engine && laid.has(panel) ? laid.get(panel)[name] : read[name]() });
  });
  m.relayout = () => {
    const next = new WeakMap();
    walk(canvas, panel => {
      const read = live.get(panel);
      if (!read) return;
      // A panel the fixture does not model stays unmodeled: reading it still throws.
      try { next.set(panel, Object.fromEntries(names.map(name => [name, read[name]()]))); } catch (error) { /* Unmodeled. */ }
    });
    laid = next;
  };
}
module.exports = { modelPreviewLayout };

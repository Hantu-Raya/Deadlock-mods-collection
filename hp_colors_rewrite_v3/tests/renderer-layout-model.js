'use strict';
// A small layout engine over the mock overlay tree, so what the renderer writes comes back in what it measures.
// Sizes, margins and alignment come from the shipped stylesheets (style-cascade) plus the inline styles. Measured
// 2026-12-25: a panel's margins are applied in its parent's scale, its width, height and padding in its own ui-scale.
const { computed } = require('./style-cascade');

const SURFACE = 2;                       // surface px per css px of the unscaled overlay (the fixture's measurements)
const CANVAS = [200, 210];
const CHARS = { name: 8, UnitHealthbarValue: 4 };
const px = value => { const match = /^(-?[\d.]+)px/.exec(value || ''); return match ? Number(match[1]) : 0; };
const factor = value => /%$/.test(value || '') ? parseFloat(value) / 100 : 1;
// "a", "a b" or "a b c d" in css order: top, right, bottom, left.
function padding(panel) {
  const parts = String(computed(panel, 'padding') || '0px').trim().split(/\s+/).map(px);
  return [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]];
}
const margin = (panel, side) => px(computed(panel, 'margin' + side));
const gone = panel => panel.id === 'UnitShieldbar' || panel.id === 'HPColorsV3HPPercent' && !panel.hasPercent;
const align = (value, fallback) => value === 'middle' ? 'center' : value || fallback;

// `snap` rounds surface px to whole pixels, as a real layout does at a scale that is not a whole number.
function layOut(fx, { snap = false } = {}) {
  const root = fx.root, rootScale = SURFACE * factor(computed(root, 'uiScale'));
  const round = value => snap ? Math.round(value) : value;
  const percent = fx.parts.hpPercent || fx.row.FindChild('HPColorsV3HPPercent');
  percent.hasPercent = root.classes.includes('HPColorsV3HPPercent');
  const put = (panel, box, parentScale) => {
    panel.actualuiscale_x = box.sx; panel.actualuiscale_y = box.sy;
    panel.actuallayoutwidth = round(box.w * box.sx); panel.actuallayoutheight = round(box.h * box.sy);
    panel.actualxoffset = round(box.x * parentScale[0]); panel.actualyoffset = round(box.y * parentScale[1]);
  };
  // A panel's size in its own css; `room` is the parent's content box in the parent's css.
  function size(panel, scale, parentScale, room) {
    if (gone(panel)) return [0, 0];
    const pad = padding(panel), rel = [scale[0] / parentScale[0], scale[1] / parentScale[1]];
    const declared = ['width', 'height'].map(key => computed(panel, key));
    const inside = [0, 0];
    const flow = computed(panel, 'flowChildren');
    const fit = declared.some(value => !value || value === 'fit-children');
    if (fit) {
      if (panel.paneltype === 'Label') {
        const font = px(computed(panel, 'fontSize')) || 18, text = panel.id === 'HPColorsV3HPPercent' ? String(panel.text || '').length : CHARS[panel.id] || 4;
        inside[0] = text * 0.55 * font; inside[1] = 1.2 * font;
      } else for (const child of panel.children) {
        if (gone(child)) continue;
        const own = scaleOf(child, scale), [w, h] = size(child, own, scale, room);
        const box = [w * own[0] / scale[0] + margin(child, 'Left') + margin(child, 'Right'), h * own[1] / scale[1] + margin(child, 'Top') + margin(child, 'Bottom')];
        inside[0] = flow === 'right' ? inside[0] + box[0] : Math.max(inside[0], box[0]);
        inside[1] = flow === 'down' ? inside[1] + box[1] : Math.max(inside[1], box[1]);
      }
      inside[0] += pad[1] + pad[3]; inside[1] += pad[0] + pad[2];
    }
    const out = [];
    declared.forEach((value, axis) => {
      const square = /^width-percentage\(([\d.]+)%\)/.exec(value || '');
      let result = !value || value === 'fit-children' ? inside[axis] : square ? out[0] * square[1] / 100
        : /%$/.test(value) ? room[axis] * parseFloat(value) / 100 / rel[axis] : px(value);
      const limit = computed(panel, axis ? 'maxHeight' : 'maxWidth');
      if (limit) result = Math.min(result, px(limit) || result);
      out.push(result);
    });
    return out;
  }
  function scaleOf(panel, parentScale) {
    const both = factor(computed(panel, 'uiScale'));
    return [parentScale[0] * both * factor(computed(panel, 'uiScaleX')), parentScale[1] * both * factor(computed(panel, 'uiScaleY'))];
  }
  function children(panel, box) {
    const scale = [box.sx, box.sy], pad = padding(panel), room = [box.w - pad[1] - pad[3], box.h - pad[0] - pad[2]];
    const flow = computed(panel, 'flowChildren'), cursor = [pad[3], pad[0]];
    for (const child of panel.children) {
      const own = scaleOf(child, scale), [w, h] = size(child, own, scale, room);
      const outer = [w * own[0] / scale[0], h * own[1] / scale[1]];
      const before = [margin(child, 'Left'), margin(child, 'Top')], after = [margin(child, 'Right'), margin(child, 'Bottom')];
      const at = [0, 1].map(axis => {
        if (flow === (axis ? 'down' : 'right')) {
          const start = cursor[axis] + before[axis];
          if (!gone(child)) cursor[axis] = start + outer[axis] + after[axis];
          return start;
        }
        const how = align(computed(child, axis ? 'verticalAlign' : 'horizontalAlign'), axis ? 'top' : 'left');
        const start = axis ? pad[0] : pad[3];
        if (how === 'center') return start + (room[axis] - outer[axis] - before[axis] - after[axis]) / 2 + before[axis];
        if (how === (axis ? 'bottom' : 'right')) return start + room[axis] - outer[axis] - after[axis];
        return start + before[axis];
      });
      const next = { x: at[0], y: at[1], w, h, sx: own[0], sy: own[1] };
      put(child, next, scale);
      children(child, next);
    }
  }
  const canvas = { x: 0, y: 0, w: CANVAS[0] / factor(computed(root, 'uiScale')), h: CANVAS[1] / factor(computed(root, 'uiScale')), sx: rootScale, sy: rootScale };
  put(root, canvas, [SURFACE, SURFACE]);
  children(root, canvas);
}

module.exports = { layOut, SURFACE };

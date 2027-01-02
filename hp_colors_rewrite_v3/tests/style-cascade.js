'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sourceRoot } = require('./boot-layout');

// A deliberately small test-only cascade for the flat selectors used by the pinned
// native and owned sheets. The renderer still sees the inline-only Panorama style
// bag. Unknown macros remain names: a test must not invent unpinned base-sheet facts.
const sheets = ['panorama/styles/unit_status_v2.css', 'panorama/styles/hp_colors_v3_world.css', 'panorama/styles/hp_colors_v3_menu.css',
  'panorama/styles/hp_colors_v3_status.css'];
// A panel takes a sheet's rules only when its layout includes it: loadLayout marks each layout root with that layout's
// own includes (HPColorsV3Sheets), and a test marks the status row, which has its own layout. This list is only the
// fallback for a panel under no layout root.
const ownSheets = sheets.filter(file => file !== 'panorama/styles/hp_colors_v3_status.css');
const texts = sheets.map(file => fs.readFileSync(path.join(sourceRoot, file), 'utf8'));
const macros = {};
for (const text of texts) for (const match of text.matchAll(/@define\s+(\w+)\s*:\s*([^;]+);/g)) macros[match[1].toLowerCase()] = match[2].trim();
const rules = [];
for (const text of texts) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^\{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  for (const match of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].slice(match[1].lastIndexOf(';') + 1).trim();
    if (!selector || selector.startsWith('@')) continue;
    const styles = {};
    for (const declaration of match[2].split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) continue;
      const key = declaration.slice(0, colon).trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      styles[key] = declaration.slice(colon + 1).trim();
      if (key === 'margin') {
        const values=styles[key].split(/\s+/), sides=[values[0],values[1]||values[0],values[2]||values[0],values[3]||values[1]||values[0]];
        ['Top','Right','Bottom','Left'].forEach((side,i)=>{styles['margin'+side]=sides[i];});
      }
    }
    for (const single of selector.split(',')) rules.push({ selector: single.trim(), styles, sheet: sheets[texts.indexOf(text)],
      specificity: (single.match(/#[\w-]+/g) || []).length * 100 +
        ((single.match(/\.[\w-]+/g) || []).length + (single.match(/:[\w-]+/g) || []).length) * 10 +
        (single.match(/(?:^|[\s>])([A-Za-z][\w-]*)/g) || []).length });
  }
}
// The same few selectors are matched against every panel, so each is parsed once.
const parsedSelectors = new Map();
function parseSimple(text) {
  let parsed = parsedSelectors.get(text);
  if (parsed) return parsed;
  const excluded = [...text.matchAll(/:not\(([^()]+)\)/g)].map(match => match[1]);
  const selector = text.replace(/:not\([^()]+\)/g, '');
  parsed = {
    excluded: excluded.map(parseSimple),
    ids: [...selector.matchAll(/#([\w-]+)/g)].map(m => m[1]),
    classes: [...selector.matchAll(/\.([\w-]+)/g)].map(m => m[1]),
    states: [...selector.matchAll(/:([\w-]+)/g)].map(m => m[1]),
    type: selector.match(/^[\w-]+/),
  };
  parsedSelectors.set(text, parsed);
  return parsed;
}
function matchesSimple(panel, { excluded, ids, classes, states, type }) {
  if (excluded.some(simple => matchesSimple(panel, simple))) return false;
  return (!type || panel.paneltype === type[0]) && ids.every(id => panel.id === id) &&
    classes.every(name => panel.classes.includes(name)) && states.every(state =>
      (panel.states || []).includes(state) || state === 'focus' && panel.focused === true ||
      state === 'disabled' && panel.enabled === false || state === 'selected' && panel.classes.includes('Selected'));
}
// Compound selectors, with '>' kept between a parent and its direct child.
function parseSelector(selector) {
  return selector.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/).map(piece => piece === '>' ? piece : parseSimple(piece));
}
function matches(panel, pieces) {
  function visit(node, index) {
    if (!node || !matchesSimple(node, pieces[index])) return false;
    if (!index) return true;
    if (pieces[index - 1] === '>') return visit(node.parent, index - 2);
    for (let parent = node.parent; parent; parent = parent.parent) if (visit(parent, index - 1)) return true;
    return false;
  }
  return visit(panel, pieces.length - 1);
}
function resolve(value) {
  const macro = /^([a-z]\w*)(?:&([\da-f]{2}))?$/i.exec(value);
  if (macro && macros[macro[1].toLowerCase()]) return macros[macro[1].toLowerCase()] + (macro[2] || '');
  return value;
}
// Per property, the declarations that can win, strongest first: a read stops at the first match.
// Built once from the sheets read above, which no test rewrites; `id` and `name` are the id and class
// the matched panel itself must have, checked before walking its ancestors.
const declarations = new Map();
rules.forEach((rule, order) => {
  const pieces = parseSelector(rule.selector);
  const { ids: [id], classes: [name] } = pieces[pieces.length - 1];
  for (const [key, value] of Object.entries(rule.styles)) {
    // Live 6782: a stylesheet `opacity-mask: none` does not cancel an earlier mask (the slanted
    // stock mask stayed on V1 and OLD bars). Model it as no declaration at all.
    if (key === 'opacityMask' && /^none$/i.test(value)) continue;
    if (!declarations.has(key)) declarations.set(key, []);
    declarations.get(key).push({ pieces, id, name, sheet: rule.sheet, specificity: rule.specificity, order, value: resolve(value) });
  }
});
for (const list of declarations.values()) list.sort((a, b) => b.specificity - a.specificity || b.order - a.order);
function sheetsOf(panel) {
  for (let node = panel; node; node = node.parent) if (node.HPColorsV3Sheets) return node.HPColorsV3Sheets;
  return ownSheets;
}
// Inline value as a test reads it. backgroundImage reads back as the whole layer ("url(...)  / size ...",
// boot-layout.js); the image is the part tests assert.
function inline(panel, key) {
  const value = panel.style[key];
  return key === 'backgroundImage' && typeof value === 'string' ? value.replace(/\s+\/\s.*$/, '') : value;
}
function computed(panel, key) {
  const own = inline(panel, key);
  if (own !== undefined && own !== null && own !== '') return own;
  const list = declarations.get(key);
  if (!list) return undefined;
  const id = panel.id, classes = panel.classes;
  let included;
  for (const rule of list) {
    if (rule.id !== undefined && rule.id !== id || rule.name !== undefined && !classes.includes(rule.name)) continue;
    if (matches(panel, rule.pieces) && (included ||= sheetsOf(panel)).includes(rule.sheet)) return rule.value;
  }
  return undefined;
}
// Keyframe stops of a named @keyframes block in the same sheets (engine-visible animation content).
function keyframes(name) {
  for (const [i, text] of texts.entries()) {
    const start = text.indexOf("@keyframes '" + name + "'");
    if (start < 0) continue;
    const body = /^[^{]*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/.exec(text.slice(start));
    const stops = {};
    for (const stop of body[1].matchAll(/([\d.]+%)\s*\{([^{}]*)\}/g)) {
      stops[stop[1]] = {};
      for (const declaration of stop[2].split(';')) {
        const colon = declaration.indexOf(':');
        if (colon >= 0) stops[stop[1]][declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
      }
    }
    return { sheet: sheets[i], stops };
  }
  return null;
}
// The order the overlay's own tree and stylesheets paint these panels in: at the first common parent the lower z-index
// first, then the earlier child.
function painted(panels) {
  const chain = panel => { const list = []; for (let at = panel; at; at = at.GetParent()) list.unshift(at); return list; };
  const layer = panel => Number(computed(panel, 'zIndex')) || 0;
  return Object.keys(panels).sort((a, b) => {
    const p = chain(panels[a]), q = chain(panels[b]);
    let i = 0;
    while (p[i] && p[i] === q[i]) i++;
    assert.ok(p[i] && q[i], a + ' and ' + b + ' are not inside each other');
    return layer(p[i]) - layer(q[i]) || p[i].GetParent().Children().indexOf(p[i]) - p[i].GetParent().Children().indexOf(q[i]);
  });
}

module.exports = { computed, keyframes, inline, painted };

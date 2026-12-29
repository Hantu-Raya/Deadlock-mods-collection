'use strict';
// The menu preview's painter has no rollback after a failed paint (the HUD renderer does), so what a lease remembers is
// all the next paint goes by. Seeded random histories of menu edits, undone edits, side and health changes run in two
// menus; in one, a native setter sometimes throws while the painter paints, before or after it changed the panel. After
// the faults, the next paint must leave the pane exactly like the menu that never failed.
// Not injected: clearing a shorthand (writeStyle: style.animation = null, then the other longhands written back). A
// throw in there loses a longhand whose lease still claims it, a separate open defect. To see it, send every style
// write through native() and run PROP_SEED=62.
// A failure prints its seed. PROP_SEED=<seed> replays that one sequence.
const assert = require('node:assert/strict');
const test = require('node:test');
const { seeds, propRng, booted, randomValue, edit } = require('./property-fixture');

const PAGES = ['Bar', 'HP Text', 'Name', 'Indicators', 'Icons', 'Units'];
const SHORTHANDS = ['margin', 'uiScale', 'font', 'animation', 'border'];
// The preview's camera writes these after a paint that succeeded, not under a lease; a mod-off pane keeps the old ones.
const CAMERA = { HPColorsPreviewCanvas: ['marginLeft', 'marginTop'], HPColorsPreviewCanvasBounds: ['marginLeft', 'marginTop'],
  HPColorsPreviewScale: ['uiScale'], HPColorsPreviewHeroModel: ['width', 'height', 'marginLeft', 'marginTop'] };
// The painter releases these with the stock value written out, because Panorama cannot clear them.
const EXPLICIT_STOCK = { HPColorsPreviewName: { horizontalAlign: 'center', textAlign: 'center' }, HPColorsPreviewReadoutLine: { horizontalAlign: 'right' } };

// A menu whose painter fails one native write on demand: the `after`-th one from now.
function faultyMenu(rng) {
  let painting = false, countdown = 0, thrown = 0;
  const cleared = new Map(); // panel -> the shorthands cleared in this paint
  function native(apply) {
    if (!painting || countdown === 0 || --countdown > 0) return apply();
    thrown++;
    if (rng(4) > 0) apply(); // Most faults change the panel first.
    throw new Error('injected native failure');
  }
  function instrument(panel) {
    const style = new Proxy(panel.style, { set(target, key, value) {
      if (value === null && SHORTHANDS.includes(key)) cleared.set(panel, (cleared.get(panel) || []).concat(key));
      if ((cleared.get(panel) || []).some(base => String(key).startsWith(base))) target[key] = value;
      else native(() => { target[key] = value; });
      return true;
    } });
    Object.defineProperty(panel, 'style', { configurable: true, get: () => style });
    for (const method of ['SetParent', 'SetHasClass', 'MoveChildBefore', 'MoveChildAfter']) {
      const call = panel[method].bind(panel);
      panel[method] = (...args) => native(() => call(...args));
    }
  }
  const menu = booted({
    beforeScripts(find) { (function walk(panel) { panel.children.slice().forEach(walk); instrument(panel); })(find('HPColorsPreview')); },
    beforeOnload(h) {
      const create = h.$.CreatePanel, renderer = h.$.HPColorsV3Renderer;
      h.$.CreatePanel = (...args) => { const panel = create(...args); instrument(panel); return panel; };
      h.$.HPColorsV3Renderer = { ...renderer, createPainter(...args) {
        const painter = renderer.createPainter(...args);
        return { ...painter, paint(...input) { painting = true; cleared.clear(); try { return painter.paint(...input); } finally { painting = false; } } };
      } };
    },
  });
  // The preview catches a failed paint itself, so nothing reaches the player's action.
  return Object.assign(menu, {
    fail(after, run) { countdown = after; try { run(); } finally { countdown = 0; } },
    thrown: () => thrown,
  });
}

function shown(menu) {
  const lines = [];
  (function walk(panel, path) {
    const id = panel.id || '?', explicit = EXPLICIT_STOCK[id] || {};
    const at = `${path}/${id}`;
    // What the player cannot see may differ: the OLD style's box grid while its class is off, and the percent label's
    // text while the canvas does not show it. Both are written directly, not leased.
    const hidden = id === 'HPColorsPreviewHpPercent' && !menu.find('HPColorsPreviewCanvas').BHasClass('HPColorsV3HPPercent');
    lines.push(`${at} classes=${[...panel.classes].sort().join(' ')} text=${hidden ? '' : panel.text || ''}`);
    if (id === 'HPColorsPreviewPipGrid' && !panel.BHasClass('HPColorsV3PipGridActive')) return;
    for (const key of Object.keys(panel.style).sort()) {
      const value = String(panel.style[key] ?? '');
      if (value !== '' && value !== explicit[key] && !(CAMERA[id] || []).includes(key)) lines.push(`${at}.${key}=${value}`);
    }
    panel.children.forEach(child => walk(child, at));
  })(menu.find('HPColorsPreview'), '');
  return lines;
}
function assertSame(faulty, clean, where) {
  const actual = shown(faulty), expected = shown(clean);
  if (actual.join('\n') === expected.join('\n')) return;
  const only = (from, other) => from.filter(line => !other.includes(line)).slice(0, 4).join(' | ') || '(none)';
  assert.fail(`${where}\n  preview shows: ${only(actual, expected)}\n  should show:   ${only(expected, actual)}`);
}

function history(seed) {
  const r = propRng(seed), log = [];
  const faulty = faultyMenu(propRng(seed + 1)), clean = booted(), both = [faulty, clean];
  both.forEach(menu => { menu.open(); menu.h.scheduler.runFor(2000); });
  const controls = faulty.h.$.HPColorsV3Settings.controls.filter(row =>
    ['boolean', 'color', 'enum', 'number'].includes(row.type) && !row.key.startsWith('hud') && PAGES.includes(row.page));
  const master = controls.find(row => row.side === 'shared' && row.key === 'enabled');
  // A few controls per history, two values each, so a history often returns to what a lease last wrote.
  const rows = Array.from({ length: 5 }, () => controls[r(controls.length)]).concat(master);
  const values = new Map(rows.map(row => [row, row.type === 'boolean' ? [true, false] : [randomValue(r, row), randomValue(r, row)]]));
  const holder = (settings, row) => row.side === 'shared' ? settings.shared : settings.side[row.side];
  let hp = 50, last = null, failed = false;
  const change = (row, value, undo) => {
    log.push(`${undo ? 'undo ' : ''}${row.side}.${row.key}=${value}`);
    return menu => edit(menu, row, value);
  };
  const health = next => menu => { menu.find('HPColorsPreviewHealthSlider').value = next; menu.fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); };
  function step() {
    const op = r(10);
    if (op === 0) { const side = r(2) ? 'Enemy' : 'Ally'; log.push('side ' + side); return menu => menu.fire('HPColorsPreviewSideOption' + side); }
    if (op === 1) { hp = 1 + r(100); log.push('hp ' + hp); return health(hp); }
    // A player undoes what came out wrong: half the time straight after a failed paint.
    if (last && (failed ? r(2) === 0 : op < 4)) { const undone = last; last = null; return change(...undone, true); }
    const row = rows[r(rows.length)], before = holder(clean.settings(), row)[row.key], value = values.get(row)[r(2)];
    if (value !== before) last = [row, before];
    return change(row, value);
  }
  for (let i = 0; i < 40; i++) {
    const act = step(), after = r(3) === 0 ? r(2) ? 1 : 1 + r(8) : 0;
    if (after) log[log.length - 1] += ` (native write ${after} fails)`;
    faulty.fail(after, () => { act(faulty); faulty.h.scheduler.runFor(2000); });
    act(clean); clean.h.scheduler.runFor(2000);
    failed = after > 0;
    if (after || r(3)) continue;
    // The faults are over for now: one more paint of both.
    hp = hp % 100 + 1; log.push('hp ' + hp);
    both.forEach(menu => { health(hp)(menu); menu.h.scheduler.runFor(2000); });
    assertSame(faulty, clean, `step ${i} after ${log.slice(-6).join(' ; ')}`);
  }
  // Turning the mod off gives the pane back, whatever failed on the way.
  both.forEach(menu => { edit(menu, master, false); hp = 50; health(49)(menu); health(50)(menu); menu.h.scheduler.runFor(2000); });
  assertSame(faulty, clean, 'mod off after ' + log.slice(-6).join(' ; '));
  return faulty.thrown();
}

test('PROP preview lease: after a native setter fails, the next paint shows what the settings say', () => {
  let thrown = 0;
  for (const seed of seeds(48)) {
    try { thrown += history(seed); }
    catch (error) { throw new Error(`seed ${seed} (replay: PROP_SEED=${seed}): ${error.message.slice(0, 900)}`, { cause: error }); }
  }
  if (!process.env.PROP_SEED) assert.ok(thrown > 0, 'no setter threw');
});

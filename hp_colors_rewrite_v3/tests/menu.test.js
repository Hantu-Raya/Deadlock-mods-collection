'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadLayout, parseLayout, runInVm, sourceRoot, latestPublishedConfig, createPanoramaHarness, createVmContext } = require('./boot-layout');
const { profile, launch } = require('./storage-fixture');
const { enableCanvasWindow } = require('../tools/stage-scripts');
// HUD paint and local-hero detection continue independently of menu interaction work.
const work = h => h.scheduler.jobs.filter(job => !(job.fn && ['hudWatch', 'identityWatch', 'updateCheck'].includes(job.fn.name)));

const root = path.resolve(__dirname, '..');
const schema = JSON.parse(fs.readFileSync(path.join(root, 'settings/schema.json'), 'utf8'));
const pascal = text => text[0].toUpperCase() + text.slice(1);
const sidesOf = row => row.side === 'side-aware' ? ['enemy', 'ally'] : [row.side];

// Panorama semantics the shared mock does not model: moving focus fires onblur on the panel that loses it.
function enforcePanorama(boot) {
  const h = boot.harness;
  h.focusedPanel = null;
  (function patch(panel) {
    panel.SetFocus = () => {
      const previous = h.focusedPanel;
      if (previous === panel) return;
      if (previous) { previous.focused = false; if (previous.events.onblur) previous.events.onblur(); }
      h.focusedPanel = panel; panel.focused = true;
      if (panel.events.onfocus) panel.events.onfocus();
    };
    for (const child of panel.children) patch(child);
  })(h.contextPanel);
}
function booted(options = {}) {
  const boot = loadLayout('hud_escape_menu.xml', options);
  enforcePanorama(boot);
  boot.includeScripts();
  if (options.store !== undefined) boot.harness.$.HPColorsV3Store = options.store;
  boot.onload();
  const h = boot.harness;
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event) => { const panel = find(id); assert.equal(typeof panel.events[event], 'function', id + ' ' + event); panel.events[event](); };
  return {
    boot, h, find, fire,
    config: () => latestPublishedConfig(h),
    settings: () => latestPublishedConfig(h).settings,
    fires: () => h.dispatches.filter(event => event[0] === 'ClientUI_FireOutput').length,
    activate: id => fire(id, 'onactivate'),
    submit: (id, text) => { find(id).text = String(text); fire(id, 'ontextentrysubmit'); },
    search: text => { find('HPColorsSearchField').text = text; fire('HPColorsSearchField', 'ontextentrychange'); },
    cancel: () => runInVm(boot.panelNode.attrs.oncancel, boot.context),
    resumes: () => h.dispatches.filter(event => event[0] === 'CitadelResumePlaying').length,
  };
}
function walk(node, visit, parents = []) {
  visit(node, parents);
  for (const child of node.children) walk(child, visit, [...parents, node]);
}
function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-menu-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('every table row and side is generated once in its page, fold and column with HPColors<Key><Role> ids', () => {
  const boot = loadLayout('hud_escape_menu.xml');
  assert.equal(boot.panelNode.attrs.id, undefined, 'root panel has no id');
  boot.includeScripts();
  const ids = Array.from(boot.harness.$.HPColorsV3Settings.ids);
  const seen = [];
  const where = new Map();
  walk(boot.panelNode, (node, parents) => {
    if (!node.attrs.id || !node.attrs.id.startsWith('HPColors')) return;
    seen.push(node.attrs.id);
    where.set(node.attrs.id, parents.map(parent => parent.attrs.id).filter(Boolean));
  });
  assert.deepEqual([...seen].sort(), [...ids].sort(), 'layout ids and the generated id list agree');
  assert.equal(new Set(seen).size, seen.length, 'no duplicate ids');
  for (const id of seen) assert.match(id, /^HPColors[A-Z][A-Za-z0-9]*$/);
  let rows = 0;
  for (const row of schema) {
    for (const side of sidesOf(row)) {
      rows++;
      const prefix = 'HPColors' + pascal(row.key) + (side === 'shared' ? '' : pascal(side));
      const page = 'HPColorsPage' + row.page.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''));
      const group = (row.group || 'General').replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => c ? c.toUpperCase() : '');
      const fold = page + pascal(group) + pascal(row.level);
      const column = fold + pascal(side) + 'Column';
      assert.equal(seen.filter(id => id === prefix + 'Row').length, 1, prefix + 'Row');
      assert.deepEqual(where.get(prefix + 'Row').slice(-5), [page, page.replace('HPColorsPage', 'HPColorsCard') + pascal(group), fold + 'Fold', fold + 'FoldBody', column], prefix + ' placement');
      const roles = { boolean: ['Toggle'], color: ['HueSlider', 'Swatch', 'Hex'], number: ['Slider', 'Entry'],
        enum: row.type === 'enum' ? [row.options.length <= 4 ? 'Segment' : 'Select', ...row.options.map(option => 'Option' + pascal(option.value))] : [] }[row.type];
      for (const role of ['ResetButton', ...roles]) assert.ok(seen.includes(prefix + role), prefix + role);
    }
  }
  // Code rows (Presets) and the COLORBLIND switch rows are not settings.
  assert.equal(seen.filter(id => /Row$/.test(id) && !/Code(Row)$/.test(id) && !/^HPColorsColorblind[A-Z][a-z]+Row$/.test(id)).length, rows);
});

// Style resolver over the shipped menu CSS for compound class/id/tag selectors with descendant
// combinators and :hover/:active states (node.states); later rules win, as in Panorama.
function menuStyleResolver() {
  const css = fs.readFileSync(path.join(sourceRoot, 'panorama/styles/hp_colors_v3_menu.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const rules = [];
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const decls = {};
    for (const [, key, value] of body.matchAll(/([a-z-]+)\s*:\s*([^;]+)/g)) decls[key] = value.trim();
    for (const selector of selectors.split(',').map(text => text.trim())) {
      if (!selector || selector.includes('>') || selector.startsWith('@')) continue;
      rules.push({ parts: selector.split(/\s+/).map(part => ({ tag: (part.match(/^[A-Za-z]\w*/) || [])[0],
        id: (part.match(/#([\w-]+)/) || [])[1], classes: [...part.matchAll(/\.([\w-]+)/g)].map(match => match[1]),
        states: [...part.matchAll(/:([\w-]+)/g)].map(match => match[1]) })), decls });
    }
  }
  const matches = (part, node) => (!part.tag || part.tag === node.tag) && (!part.id || part.id === node.attrs.id) &&
    part.classes.every(name => (node.attrs.class || '').split(/\s+/).includes(name)) &&
    part.states.every(state => (node.states || []).includes(state));
  return function style(node, ancestors) {
    const out = {};
    for (const rule of rules) {
      const parts = rule.parts;
      if (!matches(parts[parts.length - 1], node)) continue;
      let index = parts.length - 2;
      for (let a = ancestors.length - 1; a >= 0 && index >= 0; a--) if (matches(parts[index], ancestors[a])) index--;
      if (index < 0) Object.assign(out, rule.decls);
    }
    return out;
  };
}

// Minimal Panorama width model over the generated layout and menu CSS: resolves width, max-width,
// padding and horizontal margins, and lays out flow-children: right rows where fill-parent-flow(1)
// shares what fixed siblings leave. Assumes Panorama's border-box sizing (width includes padding).
function widthModel(rootWidth) {
  const style = menuStyleResolver();
  const px = value => (value && /^-?[\d.]+px$/.test(value) ? parseFloat(value) : 0);
  function horizontal(box) {
    const parts = (box || '0px').split(/\s+/).map(px);
    return parts.length === 1 ? parts[0] * 2 : parts.length <= 3 ? parts[1] * 2 : parts[1] + parts[3];
  }
  const tree = parseLayout(fs.readFileSync(path.join(sourceRoot, 'panorama/layout/hud_escape_menu.xml'), 'utf8'));
  const widths = {};
  function layout(node, ancestors, width, available = width) {
    const s = style(node, ancestors);
    if (s['max-width']) width = Math.min(width, /%$/.test(s['max-width']) ? available * parseFloat(s['max-width']) / 100 : px(s['max-width']));
    if (s['min-width']) width = Math.max(width, px(s['min-width']));
    if (node.attrs.id) widths[node.attrs.id] = width;
    const inner = width - horizontal(s.padding) - px(s['padding-left']) - px(s['padding-right']);
    const children = node.children.filter(child => !['styles', 'scripts', 'include'].includes(child.tag));
    const resolved = children.map(child => {
      const cs = style(child, [...ancestors, node]);
      const margin = horizontal(cs.margin) + px(cs['margin-left']) + px(cs['margin-right']);
      const w = cs.width || '';
      let fixed = /px$/.test(w) ? px(w) : /%$/.test(w) ? inner * parseFloat(w) / 100 - margin : null;
      if (fixed !== null && cs['min-width']) fixed = Math.max(fixed, px(cs['min-width']));
      if (fixed !== null && cs['max-width']) fixed = Math.min(fixed, /%$/.test(cs['max-width']) ? inner * parseFloat(cs['max-width']) / 100 : px(cs['max-width']));
      return { child, cs, margin, fill: /fill-parent-flow/.test(w), fixed };
    });
    if (s['flow-children'] === 'right') {
      const flowing = resolved.filter(item => item.cs['ignore-parent-flow'] !== 'true');
      const used = flowing.reduce((sum, item) => sum + item.margin + (item.fill ? 0 : item.fixed || 0), 0);
      const fills = flowing.filter(item => item.fill).length;
      for (const item of resolved) layout(item.child, [...ancestors, node], item.fill ? (inner - used) / fills : item.fixed === null ? 0 : item.fixed, inner);
    } else {
      for (const item of resolved) layout(item.child, [...ancestors, node], item.fill ? inner - item.margin : item.fixed === null ? inner - item.margin : item.fixed, inner);
    }
  }
  layout(tree, [], rootWidth);
  return widths;
}

test('stock shell fits 5:4, 4:3 and 16:9: percentage rail/preview, shrinking search and capped sliders', () => {
  for (const root of [1350, 1440, 1920]) {
    const w = widthModel(root), rail = Math.max(240, Math.min(420, root * 0.18));
    assert.equal(w.HPColorsMenuHost, root);
    assert.equal(w.HPColorsEditorShell, root);
    assert.equal(w.HPColorsPreview, Math.min(484, root * 0.25));
    assert.equal(w.HPColorsSearchBox, Math.min(198, rail - 24 - 2 * (40 + 14)));
    assert.equal(w.HPColorsShareButton, 40);
    assert.equal(w.HPColorsResetPageButton, 40);
    assert.ok(w.HPColorsSettingsList >= 700, root + ': content ' + w.HPColorsSettingsList);
    assert.equal(w.HPColorsPreviewStage, 286, 'fixed inner 284px preview camera');
    for (const [id, width] of Object.entries(w).filter(([id]) => /Slider$/.test(id))) {
      assert.ok(width > 0 && width <= 300, root + ': ' + id + ' ' + width);
    }
  }
});

test('number sliders leave native stock tracks/thumbs untouched; only hue sliders own their ramp and thumb', () => {
  const style = menuStyleResolver();
  const slider = { tag: 'Slider', attrs: { class: 'HPC3Slider HorizontalSlider', id: 'HPColorsLowThresholdSlider' } };
  for (const states of [[], ['hover'], ['active']]) {
    for (const attrs of [{ class: 'SliderThumb' }, { id: 'SliderThumb' }, { id: 'SliderTrack' }, { id: 'SliderTrackProgress' }]) {
      const owned = style({ tag: 'Panel', attrs }, [{ ...slider, states }]);
      for (const prop of ['width', 'height', 'border', 'background-color', 'border-radius']) assert.equal(owned[prop], undefined, 'inherits native stock ' + JSON.stringify(attrs) + ': ' + prop);
    }
  }
  const hue = { tag: 'Slider', attrs: { class: 'HPC3HueSlider HorizontalSlider' } };
  assert.equal(style({ tag: 'Panel', attrs: { id: 'SliderThumb' } }, [hue]).border, '3px solid #000000');
  assert.match(style({ tag: 'Panel', attrs: { id: 'SliderTrack' } }, [hue])['background-color'], /color-stop\(0.92, #FF0000\)/);
});

test('ESC boots generated rows once with defaults, slider ranges and units; stock subtree and resume routes stay intact', () => {
  const m = booted();
  assert.equal(m.find('HPColorsMenuHost').GetAttributeString('hpv3_boot', ''), 'ready');
  const defaults = { side: { enemy: {}, ally: {} }, shared: {} };
  for (const row of schema) for (const side of sidesOf(row)) {
    (side === 'shared' ? defaults.shared : defaults.side[side])[row.key] = row.side === 'side-aware' ? row.default[side] : row.default;
  }
  assert.deepEqual(m.settings(), defaults);
  assert.equal(m.find('HPColorsBarColorEnabledEnemyToggle').BHasClass('Checked'), true);
  assert.equal(m.find('HPColorsBarColorEnabledAllyToggle').BHasClass('Checked'), false);
  assert.equal(m.find('HPColorsBarColorModeEnemyOptionGradient').BHasClass('Selected'), true);
  assert.equal(m.find('HPColorsBarColorModeEnemyOptionFixed').BHasClass('Selected'), false);
  assert.equal(m.find('HPColorsBarColorLowEnemySwatch').style.backgroundColor, '#FD4949');
  const slider = m.find('HPColorsLowThresholdSlider');
  assert.deepEqual([slider.min, slider.max, slider.increment, slider.value], [0, 99, 1, 25]);
  assert.equal(m.find('HPColorsLowThresholdEntry').text, '25');
  assert.equal(m.find('HPColorsLowThresholdEntry').GetParent().GetParent().Children().find(panel => panel.BHasClass('HPC3Unit')).text, '%');
  assert.equal(m.find('HPColorsLowThresholdRow').BHasClass('Changed'), false);
  const config = m.config();
  const fires = m.fires(), bindings = m.h.eventSetCounter.count;
  m.boot.onload();
  assert.deepEqual(m.config(), config, 'second onload keeps the published config');
  assert.equal(m.fires(), fires, 'second onload does not republish');
  assert.equal(m.h.eventSetCounter.count, bindings, 'second onload does not rebind');
  assert.equal(work(m.h).length, 0);

  const pinned = parseLayout(fs.readFileSync(path.join(root, 'vendor/hud_escape_menu.xml'), 'utf8'));
  function stock(node) {
    const attrs = { ...node.attrs };
    if (node.tag === 'CitadelHudEscapeMenu') { delete attrs.onload; delete attrs.oncancel; }
    if (['EscapeBackground', 'EscapeButton'].includes(node.attrs.id)) delete attrs.onactivate;
    return { tag: node.tag, attrs, children: node.children.filter(child => !(child.attrs.id || '').startsWith('HPColors')).map(stock) };
  }
  assert.deepEqual(stock(m.boot.panelNode), stock(pinned.children.find(node => node.tag === 'CitadelHudEscapeMenu')));
  assert.equal(m.find('HPColorsMenuButton').GetParent().id, 'SubOptions', 'entry point sits in the stock nav');
  for (const code of [m.boot.panelNode.attrs.oncancel, m.find('EscapeBackground').GetAttributeString('onactivate', ''),
    m.find('EscapeButton').GetAttributeString('onactivate', '')]) runInVm(code, m.boot.context);
  assert.equal(m.resumes(), 3);
});

test('editing each control type publishes a validated config; invalid input reverts without publishing', () => {
  const m = booted();
  let revision = m.config().revision;
  let fires = m.fires();
  const published = (expected) => {
    assert.ok(m.config().revision > revision, 'new revision');
    assert.ok(m.fires() > fires, 'dispatched to worlds');
    assert.deepEqual(latestPublishedConfig(m.h).settings, m.settings());
    revision = m.config().revision; fires = m.fires();
    if (expected) expected(m.settings());
  };
  const unchanged = () => { assert.equal(m.config().revision, revision); assert.equal(m.fires(), fires); };

  m.activate('HPColorsBarColorEnabledAllyToggle');
  published(s => assert.equal(s.side.ally.barColorEnabled, true));
  assert.equal(m.find('HPColorsBarColorEnabledAllyToggle').BHasClass('Checked'), true);
  assert.equal(m.find('HPColorsBarColorEnabledAllyRow').BHasClass('Changed'), true);
  m.activate('HPColorsBarColorEnabledAllyToggle');
  published(s => assert.equal(s.side.ally.barColorEnabled, false));
  assert.equal(m.find('HPColorsBarColorEnabledAllyRow').BHasClass('Changed'), false);

  m.activate('HPColorsBarColorModeEnemyOptionFixed');
  published(s => assert.equal(s.side.enemy.barColorMode, 'fixed'));
  assert.equal(m.find('HPColorsBarColorModeEnemyOptionFixed').BHasClass('Selected'), true);
  assert.equal(m.find('HPColorsBarColorModeEnemyOptionGradient').BHasClass('Selected'), false);
  m.activate('HPColorsBarColorModeEnemyOptionFixed');
  unchanged();

  m.submit('HPColorsBarColorLowEnemyHex', 'abcdef');
  published(s => assert.equal(s.side.enemy.barColorLow, '#ABCDEF'));
  assert.equal(m.find('HPColorsBarColorLowEnemyHex').text, '#ABCDEF');
  assert.equal(m.find('HPColorsBarColorLowEnemySwatch').style.backgroundColor, '#ABCDEF');
  m.submit('HPColorsBarColorLowEnemyHex', '#12345G');
  unchanged();
  assert.equal(m.find('HPColorsBarColorLowEnemyHex').text, '#ABCDEF', 'invalid hex reverts');

  m.submit('HPColorsLowThresholdEntry', '40.4');
  published(s => assert.equal(s.shared.lowThreshold, 40));
  assert.equal(m.find('HPColorsLowThresholdSlider').value, 40);
  m.submit('HPColorsLowThresholdEntry', '99');
  published(s => assert.equal(s.shared.lowThreshold, 64, 'low stays below high'));
  m.submit('HPColorsLowThresholdEntry', 'abc');
  unchanged();
  assert.equal(m.find('HPColorsLowThresholdEntry').text, '64');
  m.submit('HPColorsHighThresholdEntry', '-5');
  unchanged();
  assert.equal(m.find('HPColorsHighThresholdEntry').text, '65', 'high clamps to low + 1, which is the current value');

  const slider = m.find('HPColorsHighThresholdSlider');
  slider.value = 80.6; m.h.releaseSlider(slider);
  published(s => assert.equal(s.shared.highThreshold, 81));
  assert.equal(m.find('HPColorsHighThresholdEntry').text, '81');
});

test('programmatic control sync never re-enters edit handlers (Panorama fires onvaluechanged on value writes)', () => {
  const boot = loadLayout('hud_escape_menu.xml');
  const slider = boot.harness.contextPanel.FindChildTraverse('HPColorsLowThresholdSlider');
  let value = 0;
  Object.defineProperty(slider, 'value', { get: () => value, set: next => { value = next; if (slider.events.onvaluechanged) slider.events.onvaluechanged(); } });
  boot.includeScripts(); boot.onload();
  const fires = boot.harness.dispatches.filter(event => event[0] === 'ClientUI_FireOutput').length;
  const revision = latestPublishedConfig(boot.harness).revision;
  const entry = boot.harness.contextPanel.FindChildTraverse('HPColorsLowThresholdEntry');
  entry.text = '30'; entry.events.ontextentrysubmit();
  assert.equal(latestPublishedConfig(boot.harness).revision, revision + 1, 'exactly one revision per edit');
  assert.equal(boot.harness.dispatches.filter(event => event[0] === 'ClientUI_FireOutput').length, fires + 1);
  assert.equal(value, 30);
});

test('folds are menu-local: toggling creates no revision, publish or store commit', () => {
  const calls = [];
  const m = booted({ store: { attach: api => { calls.push(['attach', api]); api.hydrateSettings(api.getSettings()); }, commit: config => calls.push(['commit', config.revision]) } });
  const fold = m.find('HPColorsPageBarColorsAdvancedFold');
  assert.equal(m.find('HPColorsPageBarColorsBasicFold').BHasClass('Open'), true, 'Basic starts open');
  assert.equal(fold.BHasClass('Open'), false, 'Advanced starts folded');
  const config = m.config();
  const fires = m.fires();
  m.activate('HPColorsPageBarColorsAdvancedFoldToggle');
  assert.equal(fold.BHasClass('Open'), true);
  m.activate('HPColorsPageBarColorsAdvancedFoldToggle');
  m.activate('HPColorsPageBarColorsBasicFoldToggle');
  assert.equal(fold.BHasClass('Open'), false);
  assert.equal(m.find('HPColorsPageBarColorsBasicFold').BHasClass('Open'), false);
  assert.deepEqual(m.config(), config);
  assert.equal(m.fires(), fires);
  assert.deepEqual(calls.map(call => call[0]), ['attach']);
});

test('page tabs switch exactly one page, update the heading and close search; empty pages show a placeholder', () => {
  const m = booted();
  const pages = ['New', 'Bar', 'HPText', 'Name', 'Indicators', 'Icons', 'Units', 'Colorblind', 'Presets'];
  const active = () => pages.filter(page => m.find('HPColorsPage' + page).BHasClass('Active'));
  assert.deepEqual(active(), ['Bar']);
  m.h.$.HPColorsMenuToggle(); m.search('red');
  m.activate('HPColorsNavHPTextButton');
  assert.deepEqual(active(), ['HPText']);
  assert.equal(m.find('HPColorsMenuHost').BHasClass('Searching'), false);
  assert.deepEqual(pages.filter(page => m.find('HPColorsNav' + page + 'Button').BHasClass('Selected')), ['HPText']);
  assert.equal(m.find('HPColorsPageTitle').text, 'HP TEXT');
  for (const page of m.h.$.HPColorsV3Settings.menu.pages.filter(page => page.name !== 'Presets' && page.name !== 'New' && page.name !== 'Colorblind' &&
    !m.h.$.HPColorsV3Settings.controls.some(row => row.page === page.name)).map(page => page.id)) {
    assert.ok(m.find(page).Children().some(panel => panel.BHasClass('HPC3Placeholder') && panel.text), page + ' placeholder');
  }
  m.activate('HPColorsNavPresetsButton');
  assert.deepEqual(active(), ['Presets']);
  assert.ok(m.find('HPColorsPagePresets').FindChildTraverse('HPColorsShareSection'));
});

test('store hooks: attach once, hydrate without commit, edits commit, codes copy/import with messages', () => {
  const calls = [];
  let api = null;
  const store = {
    attach(value) { api = value; calls.push('attach'); },
    commit(config) { calls.push('commit:' + config.settings.side.enemy.barColorLow); },
    exportSettingsCode(settings) { return 'CODE:' + settings.side.enemy.barColorLow; },
    decodeSettingsCode(code) {
      if (code === 'bad') throw new Error('Not a v3 settings code');
      const settings = api.getSettings(); settings.side.enemy.barColorLow = code.slice(5); return settings;
    },
    importSettingsCode(code) {
      if (code === 'bad') throw new Error('Not a v3 settings code');
      const settings = api.getSettings();
      settings.side.enemy.barColorLow = code.slice(5);
      if (code.startsWith('NEWR')) api.setCodeStatus('Code from a newer version; unknown settings were skipped');
      else api.setCodeStatus('');
      return settings;
    },
    exportBundleCode() { return 'BUNDLE'; },
    decodeBundleCode(code) {
      if (code !== 'BUNDLE') throw new Error('Use the matching settings or bundle paste box for this code.');
      return { settings: api.getSettings(), presets: [] };
    },
    importBundleCode() { return null; },
  };
  const m = booted({ store });
  assert.deepEqual(calls, ['attach']);
  assert.equal(api.getRoot(), m.h.contextPanel);
  assert.equal(latestPublishedConfig(m.h), undefined, 'with a store, nothing is published before it hydrates');
  const hydrated = api.getSettings(); hydrated.side.enemy.barColorLow = '#010203';
  assert.equal(api.hydrateSettings(hydrated), true);
  assert.equal(m.find('HPColorsBarColorLowEnemyHex').text, '#010203');
  assert.equal(m.settings().side.enemy.barColorLow, '#010203');
  const bad = api.getSettings(); bad.shared.lowThreshold = 90;
  assert.equal(api.applySettings(bad), false, 'invalid settings are refused');
  api.setSaveStatus('Saved', 'ok');
  assert.equal(m.find('HPColorsSaveStatus').text, 'Saved');
  assert.equal(m.find('HPColorsSaveStatus').BHasClass('ToneOk'), true);
  assert.deepEqual(calls, ['attach'], 'hydrate and status do not commit');
  m.boot.onload();
  assert.deepEqual(calls, ['attach'], 'attach once per menu root');

  m.submit('HPColorsBarColorLowEnemyHex', '#0A0B0C');
  assert.deepEqual(calls.slice(1), ['commit:#0A0B0C']);
  m.activate('HPColorsSettingsCopyButton');
  assert.equal(m.find('HPColorsSettingsCodeEntry').text, 'CODE:#0A0B0C');
  assert.deepEqual(m.h.clipboardWrites, ['CODE:#0A0B0C']);
  assert.equal(m.find('HPColorsCodeStatus').text, 'Settings code copied.');
  m.find('HPColorsSettingsCodeEntry').text = 'CODE:#111111';
  m.activate('HPColorsSettingsImportButton');
  assert.equal(m.settings().side.enemy.barColorLow, '#111111');
  assert.equal(m.find('HPColorsCodeStatus').text, 'Settings code imported.');
  assert.equal(calls.at(-1), 'commit:#111111', 'a pasted code is an edit and is saved');
  m.find('HPColorsSettingsCodeEntry').text = 'NEWR:#222222';
  m.activate('HPColorsSettingsImportButton');
  assert.equal(m.find('HPColorsCodeStatus').text, 'Code from a newer version; unknown settings were skipped');
  m.find('HPColorsSettingsCodeEntry').text = 'bad';
  const before = m.config().revision;
  m.activate('HPColorsSettingsImportButton');
  assert.equal(m.find('HPColorsCodeStatus').text, 'Not a v3 settings code');
  assert.equal(m.find('HPColorsCodeStatus').BHasClass('ToneError'), true);
  assert.equal(m.config().revision, before);
  m.activate('HPColorsBundleCopyButton');
  assert.equal(m.find('HPColorsBundleCodeEntry').text, 'BUNDLE');

  const bare = booted({ store: null });
  bare.activate('HPColorsSettingsCopyButton');
  assert.equal(bare.find('HPColorsCodeStatus').text, 'Share codes are unavailable.');
  bare.submit('HPColorsBarColorLowEnemyHex', '#123456');
  assert.equal(bare.settings().side.enemy.barColorLow, '#123456', 'edits work without a store');
});

test('unreadable-save reset is hidden until offered, needs two clicks and calls the store with explicit confirmation', () => {
  const calls = [];
  let api = null;
  let answer = false;
  const m = booted({ store: { attach(value) { api = value; }, resetUnreadableSave(confirmed) { calls.push(confirmed); return answer; } } });
  api.hydrateSettings(api.getSettings());
  const hostPanel = m.find('HPColorsMenuHost');
  m.activate('HPColorsResetSaveButton');
  m.activate('HPColorsResetSaveConfirmButton');
  assert.deepEqual(calls, [], 'not offered: clicks do nothing');
  assert.equal(hostPanel.BHasClass('SaveResetAvailable'), false);
  api.setSaveResetAvailable(true);
  assert.equal(hostPanel.BHasClass('SaveResetAvailable'), true);
  m.activate('HPColorsResetSaveConfirmButton');
  assert.deepEqual(calls, [], 'confirm needs the first click');
  m.activate('HPColorsResetSaveButton');
  assert.equal(hostPanel.BHasClass('SaveResetConfirming'), true);
  m.activate('HPColorsResetSaveButton');
  assert.equal(hostPanel.BHasClass('SaveResetConfirming'), false, 'second click on reset cancels');
  m.activate('HPColorsResetSaveButton');
  const revision = m.config().revision;
  m.activate('HPColorsResetSaveConfirmButton');
  assert.deepEqual(calls, [true]);
  assert.equal(hostPanel.BHasClass('SaveResetAvailable'), true, 'a refused reset stays offered');
  answer = true;
  m.activate('HPColorsResetSaveButton'); m.activate('HPColorsResetSaveConfirmButton');
  assert.deepEqual(calls, [true, true]);
  assert.equal(hostPanel.BHasClass('SaveResetAvailable'), false);
  assert.equal(m.config().revision, revision, 'reset does not change settings');
});

test('px rows show their unit and step and edit through the real menu', t => {
  const dir = temporary(t);
  fs.cpSync(path.join(sourceRoot, 'panorama'), path.join(dir, 'panorama'), { recursive: true });
  // Retired slot numbers (ticket 36) never return, so a fixture slot starts above them too.
  const nextSlot = 1 + Math.max(...schema.flatMap(row => typeof row.slot === 'object' ? Object.values(row.slot) : [row.slot]),
    ...JSON.parse(fs.readFileSync(path.join(root, 'settings/record.json'), 'utf8')).retiredSlots);
  const rows = [...schema,
    { key: 'fixtureOffsetY', slot: { enemy: nextSlot, ally: nextSlot + 1 }, name: 'Bar Y offset', type: 'number', bounds: [-50, 50], step: 0.5, default: { enemy: -3.5, ally: 0 },
      side: 'side-aware', page: 'Bar', level: 'advanced', unit: 'px', help: 'Move the bar up or down.', keywords: ['offset'] },
    // Keep a separately named enemy-only fixture row alongside the shipped marker.
    { key: 'fixtureEnemyMarker', slot: nextSlot + 2, name: 'Enemy kill marker', type: 'boolean', bounds: null, step: null, default: false,
      side: 'enemy', page: 'Indicators', level: 'basic', unit: '', help: 'Enemy-only fixture row.', keywords: ['marker'] }];
  const file = path.join(dir, 'schema.json');
  fs.writeFileSync(file, JSON.stringify(rows));
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'settings/record.json'), 'utf8'));
  const version = metadata.recordVersion + 1;
  const record = path.join(dir, 'record.json');
  fs.writeFileSync(record, JSON.stringify({ ...metadata, recordVersion: version, slotAdditions: [...metadata.slotAdditions,
    { version, slots: [nextSlot, nextSlot + 1, nextSlot + 2] }] }));
  const result = spawnSync(process.execPath, [path.join(root, 'tools/generate.js'), '--settings', file, '--record-contract', record, '--output-root', dir], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const m = booted({ sourceRoot: dir });
  assert.equal(m.find('HPColorsMenuHost').GetAttributeString('hpv3_boot', ''), 'ready');
  const units = m.find('HPColorsFixtureOffsetYEnemyRow').FindChildrenWithClassTraverse('HPC3Unit').map(panel => panel.text);
  assert.deepEqual(units, ['PX']);
  const notch = m.find('HPColorsFixtureOffsetYEnemySlider').FindChildrenWithClassTraverse('HPC3DefaultNotch')[0];
  assert.equal(notch.GetAttributeString('style', ''), 'margin-left: 46.5000%;');
  assert.equal(m.find('HPColorsFixtureOffsetYAllyEntry').text, '0');
  m.submit('HPColorsFixtureOffsetYAllyEntry', '7.3');
  assert.equal(m.settings().side.ally.fixtureOffsetY, 7.5);
  assert.equal(m.settings().side.enemy.fixtureOffsetY, -3.5, 'sides are independent');
  m.submit('HPColorsFixtureOffsetYAllyEntry', '0.1');
  assert.equal(m.settings().side.ally.fixtureOffsetY, 0);
  const enemyColumn = m.find('HPColorsPageIndicatorsGeneralBasicEnemyColumn');
  const allyColumn = m.find('HPColorsPageIndicatorsLinesAndPipsBasicAllyColumn');
  assert.ok(m.find('HPColorsFixtureEnemyMarkerEnemyRow').GetParent() === enemyColumn, 'enemy-only row sits in its group enemy column');
  assert.equal(m.h.contextPanel.FindChildTraverse('HPColorsFixtureEnemyMarkerAllyRow'), null);
  assert.equal(m.h.contextPanel.FindChildTraverse('HPColorsFixtureEnemyMarkerRow'), null, 'not shared either');
  assert.deepEqual(allyColumn.Children().filter(panel => /^HPColors(LineColor|LineColorEnabled|LinesVisible)AllyRow$/.test(panel.id)).map(panel=>panel.id),
    ['HPColorsLinesVisibleAllyRow','HPColorsLineColorEnabledAllyRow','HPColorsLineColorAllyRow'], 'shipped ally line settings remain in their column');
  assert.ok(!allyColumn.Children().some(panel => panel.BHasClass('HPC3ColumnEmpty')), 'shipped indicators make this column nonempty');
  m.activate('HPColorsFixtureEnemyMarkerEnemyToggle');
  assert.equal(m.settings().side.enemy.fixtureEnemyMarker, true);
  assert.equal(Object.hasOwn(m.settings().side.ally, 'fixtureEnemyMarker'), false);
  m.h.$.HPColorsMenuToggle(); m.search('font');
  assert.equal(m.find('HPColorsPageHPText').BHasClass('SearchMiss'), false);
  assert.equal(m.find('HPColorsPageBar').BHasClass('SearchMiss'), true);
});

test('late panels: boot retries in seconds, binds what exists, stops when context dies and binds handlers once', () => {
  const boot = loadLayout('hud_escape_menu.xml', { latePanels: true });
  boot.includeScripts(); boot.onload(); boot.onload();
  const retries = () => work(boot.harness).filter(job => job.fn.name === 'menuRetry');
  assert.equal(latestPublishedConfig(boot.harness), undefined, 'publication waits for the store, which attaches once panels exist');
  assert.equal(retries().length, 1, 'one retry, not one per onload');
  assert.equal(retries()[0].delay, 0.1);
  boot.mount();
  boot.harness.scheduler.runNext();
  assert.equal(boot.harness.contextPanel.FindChildTraverse('HPColorsMenuHost').GetAttributeString('hpv3_boot', ''), 'ready');
  assert.equal(latestPublishedConfig(boot.harness).magic, 'HP_COLORS_V3_CONFIG', 'published once the store resolved');
  boot.harness.contextPanel.valid = false;
  boot.onload();
  assert.equal(work(boot.harness).length, 0);

  const partial = loadLayout('hud_escape_menu.xml');
  const row = partial.harness.contextPanel.FindChildTraverse('HPColorsBarColorEnabledEnemyToggle');
  row.valid = false;
  partial.includeScripts(); partial.onload(); partial.onload();
  const toggle = partial.harness.contextPanel.FindChildTraverse('HPColorsBarColorEnabledAllyToggle');
  const before = partial.harness.eventSetCounter.count;
  const registeredBefore = partial.harness.handlerEntries.length;
  const delays = [];
  let fallback = false;
  for (let i = 0; i < 20 && work(partial.harness).length; i++) {
    const job = partial.harness.scheduler.runNext();
    if (job.fn.name === 'menuRetry') delays.push(job.delay);
    else if (job.delay === 30) fallback = true;
  }
  assert.deepEqual(delays.slice(0, 3), [0.1, 0.2, 0.4]);
  assert.ok(delays.length <= 6);
  assert.equal(fallback, true, 'a menu that never finishes booting still publishes after the 30 s fallback');
  assert.equal(latestPublishedConfig(partial.harness).magic, 'HP_COLORS_V3_CONFIG');
  assert.equal(partial.harness.eventSetCounter.count, before, 'retries do not rebind existing controls');
  assert.equal(partial.harness.handlerEntries.length, registeredBefore, 'retries do not register native handlers again');
  for (const id of ['HPColorsLowThresholdSlider', 'HPColorsBarColorLowEnemyHueSlider']) {
    const slider = partial.harness.contextPanel.FindChildTraverse(id);
    assert.equal(partial.harness.handlerEntries.filter(entry => entry.panel === slider && entry.eventName === 'SliderReleased').length, 1, id);
  }
  toggle.events.onactivate();
  assert.equal(latestPublishedConfig(partial.harness).settings.side.ally.barColorEnabled, true, 'present controls work while one is missing');
  if (process.env.HPV3_DEBUG === '1') assert.ok(partial.harness.logs.some(message => message.includes('[HPV3]') && message.includes(row.id)));
  else assert.deepEqual(partial.harness.logs, []);
  row.valid = true; partial.onload();
  assert.equal(partial.harness.contextPanel.FindChildTraverse('HPColorsMenuHost').GetAttributeString('hpv3_boot', ''), 'ready');
  assert.equal(row.BHasClass('Checked'), true);
});

// Ticket 37: the TIMERS card is gone; each timer switch heads the card it styles.
test('Icons cards keep each group contiguous and ultimate badge size with ultimate progress',()=>{
  const m=booted();m.activate('HPColorsNavIconsButton');
  const cards=m.find('HPColorsPageIcons').children.filter(p=>p.BHasClass('HPC3Card'));
  assert.equal(m.h.contextPanel.FindChildTraverse('HPColorsCardIndicatorsTimers'),null);
  assert.equal(new Set(cards.map(p=>p.id)).size,cards.length);
  const card=row=>{let p=m.find(row);while(p&&!p.BHasClass('HPC3Card'))p=p.GetParent();return p;};
  assert.ok(card('HPColorsUltSizeRow')===m.find('HPColorsCardIconsUltimate')&&card('HPColorsUltimateTimerEnabledRow')===m.find('HPColorsCardIconsUltimate'));
  assert.ok(card('HPColorsPickupTimersEnabledRow')===m.find('HPColorsCardIconsPickups'));
  m.h.$.HPColorsMenuToggle();m.search('readout');
  assert.equal(m.find('HPColorsPulseReadoutEnemyRow').BHasClass('SearchMiss'),false,'HP-number keyword survives plain-language copy');
  m.search('casting');assert.equal(m.find('HPColorsPickupSpiritColorRow').BHasClass('SearchMiss'),false);
  m.search('powerup');
  for(const row of m.h.$.HPColorsV3Settings.controls.filter(row=>row.key.startsWith('pickup')))
    assert.equal(m.find(row.rowId).BHasClass('SearchMiss'),false,row.key+' remains searchable as powerup');
});

test('menu overlay and every dialog absorb clicks with a full-size Button backdrop so nothing behind is clickable', () => {
  const { loadLayout: load } = require('./boot-layout');
  const { computed: style } = require('./style-cascade');
  const boot = load('hud_escape_menu.xml'); boot.includeScripts(); boot.onload();
  const root = boot.harness.contextPanel;
  const host = root.FindChildTraverse('HPColorsMenuHost');
  const layers = [host].concat(host.Children().filter(panel => panel.BHasClass('HPC3Dialog')));
  for (const layer of layers) {
    const backdrop = layer.Children()[0];
    assert.equal(backdrop.paneltype, 'Button', layer.id + ': Panorama passes clicks through plain Panels');
    assert.notEqual(backdrop.GetAttributeString ? backdrop.GetAttributeString('hittest', 'true') : 'true', 'false');
    assert.equal(style(backdrop, 'width'), '100%', layer.id); assert.equal(style(backdrop, 'height'), '100%', layer.id);
  }
  assert.equal(style(host, 'zIndex'), '20', 'menu sits above the stock escape menu');
});

// Ticket 37: the master switch still opens the Bar page; thresholds and team colors sit right after Colors.
test('Bar opens with the master switch and style; thresholds and team colors share the card after Colors', () => {
  const m = booted();
  const cards = m.find('HPColorsPageBar').children.filter(panel => panel.BHasClass('HPC3Card'));
  assert.deepEqual([cards.indexOf(m.find('HPColorsCardBarGeneral')), cards.indexOf(m.find('HPColorsCardBarColors')), cards.indexOf(m.find('HPColorsCardBarSharedColors'))], [0, 1, 2]);
  assert.deepEqual(m.find('HPColorsPageBarGeneralBasicSharedColumn').children.filter(p => p.BHasClass('HPC3Row')).map(p => p.id), ['HPColorsEnabledRow', 'HPColorsBarStyleRow']);
  assert.deepEqual(m.find('HPColorsPageBarSharedColorsBasicSharedColumn').children.filter(p => p.BHasClass('HPC3Row')).map(p => p.id),
    ['HPColorsLowThresholdRow', 'HPColorsHighThresholdRow', 'HPColorsTeamAmberColorRow', 'HPColorsTeamSapphireColorRow']);
});

test('audit whole 3: every setting row speaks plain player words (no internal terms in names, help or options)', () => {
  const boot = loadLayout('hud_escape_menu.xml'); boot.includeScripts(); boot.onload();
  const contract = boot.harness.$.HPColorsV3Settings, jargon = /\b(native|stock|CSS|canvas|adopt(ed)?|engine'?s?|v2's|lineage|gate|bands?|primary|binding|alpha)\b/i, bad = [];
  for (const row of contract.controls) {
    const panel = boot.harness.contextPanel.FindChildTraverse(row.rowId);
    // Ticket 28 explicitly retains v2's "stock label/flashing" help wording.
    const labelHelp = ['criticalIndicatorVisible','assassinateIndicatorVisible','unkillableIndicatorVisible'].includes(row.key);
    for (const text of [panel.children.find(child => child.BHasClass('HPC3RowTitle')).text, row.help])
      if (jargon.test(labelHelp ? text.replace(/\bstock\b/gi,'game') : text)) bad.push(row.key + ': ' + text);
    for (const option of row.options || []) if (jargon.test(option.label)) bad.push(row.key + ' option: ' + option.label);
  }
  const tool = boot.harness.contextPanel.FindChildTraverse('HPColorsShowBoundsToggle').GetParent().GetParent();
  for (const label of tool.children.filter(panel => panel.paneltype === 'Label')) if (jargon.test(label.text)) bad.push('SHOW BOUNDS: ' + label.text);
  assert.deepEqual(bad, []);
});

test('ticket 29: VM Sliders swallow mouse panel events and emit value/release engine events with their panel and value', () => {
  const b = loadLayout('hud_escape_menu.xml'), h = b.harness;
  const slider = h.contextPanel.FindChildTraverse('HPColorsLowThresholdSlider');
  let mouse = 0, values = 0, releases = 0;
  const nativeValues = [];
  for (const event of ['onmousedown', 'onmouseup']) slider.SetPanelEvent(event, () => mouse++);
  slider.SetPanelEvent('onvaluechanged', () => values++);
  h.$.RegisterEventHandler('SliderValueChanged', slider, (target, value) => {
    assert.ok(target === slider); nativeValues.push(value);
  });
  h.$.RegisterEventHandler('SliderReleased', slider, (target, value) => {
    assert.ok(target === slider); assert.equal(value, '64'); releases++;
  });
  slider.events.onmousedown();
  slider.value = 25; slider.value = 40; slider.value = 64;
  slider.events.onmouseup();
  assert.equal(mouse, 0); assert.equal(values, 3);
  assert.deepEqual(nativeValues, ['25', '40', '64']); assert.equal(releases, 0);
  h.releaseSlider(slider); assert.equal(releases, 1);
});

// A row's reset removes its condition rule with the value (B14, decision log). Fixture: one number row that has an
// ability slot, a store that records every commit, and a rule seeded through applySettings.
function ruledRowFixture() {
  let api = null;
  const commits = [];
  const copy = value => JSON.parse(JSON.stringify(value));
  const defaults = copy(booted().h.$.HPColorsV3Settings.defaults);
  const store = { attach(value) { api = value; }, commit(config) { commits.push(copy(config)); }, getBundle() { return { settings: copy(defaults), presets: [] }; }, isHydrated() { return true; } };
  const m = booted({ store });
  const contract = m.h.$.HPColorsV3Settings;
  const row = contract.controls.find(control => control.type === 'number' && control.side === 'enemy' && contract.slots.some(slot => slot.setting === control.key && slot.side === 'enemy'));
  const cell = contract.slots.find(slot => slot.setting === row.key && slot.side === 'enemy').slot;
  m.activate(contract.menu.pages.find(entry => entry.name === row.page).navId);
  const rule = { slot: 1, minTier: 2, value: row.bounds[0] };
  const seed = () => assert.equal(api.applySettings(copy(contract.defaults), { [cell]: copy(rule) }), true);
  return { m, api: () => api, commits, row, cell, rule, seed, contract, copy };
}

test('a single row reset removes that row\'s condition rule with the value; a page reset still clears it', () => {
  const f = ruledRowFixture(), { m, row, cell } = f;
  f.seed();
  m.submit(row.entryId, row.bounds[1]);
  assert.equal(m.find(row.rowId).BHasClass('Changed'), true);
  m.activate(row.resetId);
  assert.equal(m.find(row.rowId).BHasClass('Changed'), false);
  assert.equal(f.api().getRules()[cell], undefined, 'the row reset clears the rule');
  assert.equal(m.find(row.conditionId).BHasClass('Marked'), false);
  f.seed();
  m.submit(row.entryId, row.bounds[1]);
  m.activate('HPColorsResetPageButton'); m.activate('HPColorsResetPageConfirmButton');
  assert.equal(f.api().getRules()[cell], undefined, 'the page reset clears the rule');
});

test('a row reset with a rule is one undo step, saves once without the rule', () => {
  const f = ruledRowFixture(), { m, row, cell } = f;
  f.seed();
  m.submit(row.entryId, row.bounds[1]);
  const edited = f.copy(f.copy(f.api().getSettings())), commitsBefore = f.commits.length;
  m.activate(row.resetId);
  assert.equal(f.commits.length, commitsBefore + 1, 'one save for value and rule together');
  assert.equal(f.commits[f.commits.length - 1].rules[cell], undefined, 'the saved config has no rule');
  assert.notDeepEqual(f.copy(f.api().getSettings()), edited);
  m.activate('HPColorsUndoButton');
  assert.deepEqual(f.copy(f.api().getSettings()), edited, 'undo brings the value back');
  assert.deepEqual(f.api().getRules()[cell], f.rule, 'undo brings the rule back');
  assert.equal(f.commits[f.commits.length - 1].rules[cell].minTier, f.rule.minTier);
  assert.equal(m.find(row.conditionId).BHasClass('Marked'), true);
});

test('a row without a rule resets as before: value only, one undo step', () => {
  const f = ruledRowFixture(), { m, row } = f;
  m.submit(row.entryId, row.bounds[1]);
  const edited = f.copy(f.copy(f.api().getSettings()));
  m.activate(row.resetId);
  assert.equal(m.find(row.rowId).BHasClass('Changed'), false);
  assert.deepEqual(f.api().getRules(), {});
  m.activate('HPColorsUndoButton');
  assert.deepEqual(f.copy(f.api().getSettings()), edited);
  assert.deepEqual(f.api().getRules(), {});
});

test('a default-valued row that has a rule shows its reset control and the reset removes the rule', () => {
  const f = ruledRowFixture(), { m, row, cell } = f;
  f.seed();
  const panel = m.find(row.rowId);
  assert.equal(panel.BHasClass('Changed'), false, 'the value is default');
  assert.equal(panel.BHasClass('Ruled'), true, 'the rule marks the row so its reset control shows');
  const css = fs.readFileSync(path.join(sourceRoot, 'panorama/styles/hp_colors_v3_menu.css'), 'utf8');
  assert.match(css, /\.HPC3Row\.Ruled \.HPC3RowReset\s*\{[^}]*visibility: visible/);
  const before = f.copy(f.copy(f.api().getSettings()));
  m.activate(row.resetId);
  assert.equal(f.api().getRules()[cell], undefined);
  assert.deepEqual(f.copy(f.api().getSettings()), before, 'the value stays default');
  assert.equal(panel.BHasClass('Ruled'), false);
  m.activate('HPColorsUndoButton');
  assert.deepEqual(f.api().getRules()[cell], f.rule);
});

test('every dialog of the layout has its entry in the menu\'s dialog registry, with real buttons and openers', () => {
  // Source text is read from the authored lane (a build runs this suite against minified staged scripts).
  const source = fs.readFileSync(path.resolve(__dirname, '../panorama/scripts/hp_colors_v3_menu.js'), 'utf8');
  const root = loadLayout('hud_escape_menu.xml').harness.contextPanel, dialogs = root.FindChildrenWithClassTraverse('HPC3Dialog').map(panel => panel.id);
  const registry = source.slice(source.indexOf('var DIALOGS = ['), source.indexOf('];', source.indexOf('var DIALOGS = [')) + 2);
  const DISMISS = prefix => [prefix + 'CloseButton', prefix + 'EscClose', prefix + 'Backdrop'];
  const entries = new Function('DISMISS', 'closePicker', 'closeCondition', registry + ' return DIALOGS;')(DISMISS, () => {}, () => {});
  assert.ok(dialogs.length >= 9, dialogs.join());
  assert.deepEqual(entries.map(entry => entry.panel).sort(), [...dialogs].sort());
  const ids = new Set([...entries.map(entry => entry.id), 'gesture']);
  for (const entry of entries) {
    for (const button of entry.buttons) assert.ok(root.FindChildTraverse(button), entry.id + ' button ' + button);
    if (entry.focus) assert.ok(root.FindChildTraverse(entry.focus), entry.id + ' opener ' + entry.focus);
    for (const id of entry.closes || []) assert.ok(ids.has(id), entry.id + ' closes an unknown dialog ' + id);
    assert.equal(!!entry.isOpen, !!entry.forget, entry.id + ' has a state and a way to drop it, or neither');
  }
});

test('the menu\'s ABILITY_SLOTS and MAX_TIER equal the codec record ranges (slotRange[1], tierRange[1])', () => {
  const read = file => fs.readFileSync(path.join(sourceRoot, `panorama/scripts/hp_colors_v3_${file}.js`), 'utf8');
  // Source text is read from the authored lane (a build runs this suite against minified staged scripts).
  const authored = path.resolve(__dirname, '../panorama/scripts/hp_colors_v3_menu.js');
  const found = /var ABILITY_SLOTS = (\d+), MAX_TIER = (\d+)[,;]/.exec(fs.readFileSync(authored, 'utf8'));
  assert.ok(found, 'the menu declares ABILITY_SLOTS and MAX_TIER as numeric literals');
  const harness = createPanoramaHarness(), context = createVmContext(harness);
  for (const file of ['settings', 'codec']) runInVm(read(file), context);
  const record = harness.$.HPColorsV3Codec.RECORD;
  assert.equal(record.slotRange[0], 1); assert.equal(record.tierRange[0], 1);
  assert.equal(Number(found[1]), record.slotRange[1], 'ABILITY_SLOTS is the highest rule slot');
  assert.equal(Number(found[2]), record.tierRange[1], 'MAX_TIER is the highest rule tier');
});

test('preview stage: the script camera box is the CSS box minus its 1px transparent border on each side', () => {
  // Source text is read from the authored lane (a build runs this suite against minified staged scripts).
  const lane = path.resolve(__dirname, '..');
  const css = fs.readFileSync(path.join(lane, 'panorama/styles/hp_colors_v3_menu.css'), 'utf8');
  const rule = /\.HPC3PreviewStage \{([^}]*)\}/.exec(css);
  assert.ok(rule, 'the stage rule exists');
  const size = /width: (\d+)px; height: (\d+)px/.exec(rule[1]), border = /border: (\d+)px solid/.exec(rule[1]);
  assert.ok(size && border);
  const script = fs.readFileSync(path.join(lane, 'panorama/scripts/hp_colors_v3_preview.js'), 'utf8');
  const camera = /STAGE_W = (\d+), STAGE_H = (\d+)/.exec(script);
  assert.ok(camera);
  assert.equal(Number(camera[1]), Number(size[1]) - 2 * Number(border[1]), 'STAGE_W is the CSS width minus both borders');
  assert.equal(Number(camera[2]), Number(size[2]) - 2 * Number(border[1]), 'STAGE_H is the CSS height minus both borders');
});

// The window edition is the renderer with its switch on, as tools/stage-scripts.js builds it.
// From the source: a staged renderer has its switch folded away.
const windowEdition = { transformScript: (file, source) => file.includes('hp_colors_v3_renderer')
  ? enableCanvasWindow(require('node:fs').readFileSync(require('node:path').join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8')) : source };

test('HP type: each side keeps only its own sliders editable, also when an ability rule switches the type', () => {
  const m = booted(windowEdition);
  const controls = m.h.$.HPColorsV3Settings.controls;
  const row = (key, side) => controls.find(each => each.key === key && each.side === side);
  const off = (key, side) => m.find(row(key, side).rowId).BHasClass('HPC3RowDisabled');
  const pick = (key, side, value) => m.activate(row(key, side).options.find(option => option.value === value).id);
  const vertical = ['barSide', 'verticalBarLength', 'verticalLengthByHero', 'verticalThickness', 'verticalGap', 'verticalOffsetY', 'verticalStatusSize',
    'verticalNameSize', 'verticalNameOffsetX', 'verticalNameOffsetY', 'verticalNameAlign', 'verticalHpTextSize', 'verticalHpTextOffsetX', 'verticalHpTextOffsetY', 'verticalHpTextAlign',
    'verticalStaminaOffsetX', 'verticalStaminaOffsetY'];
  const horizontal = ['barWidth', 'barHeight', 'barOffsetX', 'barOffsetY', 'nameSize', 'nameOffsetX', 'nameOffsetY', 'nameAlign',
    'hpTextSize', 'hpTextOffsetX', 'hpTextOffsetY', 'hpTextAlign', 'staminaOffsetX', 'staminaOffsetY'];
  for (const side of ['enemy', 'ally']) if (!m.settings().side[side].hpTextVisible) m.activate(row('hpTextVisible', side).id);
  const shows = (side, type) => {
    for (const key of vertical) assert.equal(off(key, side), type !== 'vertical', side + ' ' + key);
    for (const key of horizontal) assert.equal(off(key, side), type !== 'horizontal', side + ' ' + key);
  };
  shows('enemy', 'horizontal'); shows('ally', 'horizontal');

  const before = m.settings();
  pick('hpType', 'enemy', 'vertical');
  assert.deepEqual([m.settings().side.enemy.hpType, m.settings().side.ally.hpType], ['vertical', 'horizontal']);
  shows('enemy', 'vertical'); shows('ally', 'horizontal');
  // Level rows are enemy-only; ultimate and name tilt serve both sides, so one horizontal side keeps them.
  for (const key of ['levelOffsetX', 'levelOffsetY']) assert.equal(off(key, 'enemy'), true, key);
  for (const key of ['ultOffsetX', 'ultOffsetY']) assert.equal(off(key, 'shared'), false, key);
  pick('barStyle', 'shared', 'old');
  assert.equal(off('nameRiseWithPips', 'shared'), false);
  pick('hpType', 'ally', 'vertical');
  for (const key of ['ultOffsetX', 'ultOffsetY', 'nameRiseWithPips']) assert.equal(off(key, 'shared'), true, key);

  // A row keeps its older condition: no vertical name sliders without the name.
  m.activate(row('nameVisible', 'enemy').id);
  assert.deepEqual([off('verticalNameSize', 'enemy'), off('verticalNameOffsetY', 'enemy'), off('verticalNameSize', 'ally')], [true, true, false]);
  m.activate(row('nameVisible', 'enemy').id);

  // Card reset restores the type and the vertical sliders, and nothing is converted between the two types.
  m.submit(row('verticalBarLength', 'enemy').entryId, '120');
  assert.equal(m.settings().side.enemy.verticalBarLength, 120);
  assert.equal(m.settings().side.enemy.barWidth, before.side.enemy.barWidth);
  m.activate('HPColorsCardBarSizeAndPositionResetButton');
  assert.equal(m.settings().side.enemy.verticalBarLength, 55);
  assert.equal(m.settings().side.enemy.hpType, 'vertical', 'the type sits in the other card');
  m.activate('HPColorsCardBarGeneralResetButton');
  assert.deepEqual([m.settings().side.enemy.hpType, m.settings().side.ally.hpType], ['horizontal', 'horizontal']);

  // A rule switching the enemy type mid-match leaves both enemy sets editable; removing it restores the usual rows.
  const type = row('hpType', 'enemy');
  m.activate(type.conditionId); m.activate('HPColorsConditionOption1'); m.activate('HPColorsConditionApplyButton');
  assert.equal(m.settings().side.enemy.hpType, 'horizontal', 'the base value stays');
  for (const key of [...vertical, ...horizontal]) assert.equal(off(key, 'enemy'), false, key);
  for (const key of vertical) assert.equal(off(key, 'ally'), true, key);
  m.activate(type.conditionId); m.activate('HPColorsConditionRemoveButton');
  shows('enemy', 'horizontal');
});

test('HP type in the standard edition: the row is locked and horizontal rows stay usable, whatever a preset says', () => {
  const m = require('./preview-fixture').booted();
  const controls = m.h.$.HPColorsV3Settings.controls;
  const row = (key, side) => controls.find(each => each.key === key && each.side === side);
  const off = (key, side) => m.find(row(key, side).rowId).BHasClass('HPC3RowDisabled');
  const locked = () => {
    for (const side of ['enemy', 'ally']) {
      for (const key of ['hpType', 'barSide', 'verticalBarLength', 'verticalLengthByHero', 'verticalNameSize']) assert.equal(off(key, side), true, side + ' ' + key);
      for (const key of ['barWidth', 'barHeight', 'nameSize']) assert.equal(off(key, side), false, side + ' ' + key);
    }
    assert.equal(off('ultOffsetX', 'shared'), false);
  };
  locked();
  const type = row('hpType', 'enemy');
  m.fire(type.options[1].id, 'onactivate');
  assert.equal(m.settings().side.enemy.hpType, 'horizontal', 'a locked row takes no input');
  m.fire(type.conditionId, 'onactivate');
  assert.equal(m.find('HPColorsConditionDialog').BHasClass('Open'), false);
  m.fire(type.rowId, 'onmouseover');
  assert.match(m.h.dispatches.filter(event => event[0] === 'UIShowTextTooltip').at(-1)[2], /^Window edition only\. Horizontal is the usual bar\./);
  const next = m.settings(); next.side.enemy.hpType = 'vertical'; next.side.ally.hpType = 'vertical';
  m.api().applySettings(next);
  assert.equal(m.settings().side.enemy.hpType, 'vertical', 'the preset keeps its value');
  locked();
});

const valuesOf = (settings, row) => row.side === 'shared' ? settings.shared : settings.side[row.side];
function otherValue(row, value) {
  if (row.type === 'boolean') return !value;
  if (row.type === 'color') return value === '#010203' ? '#040506' : '#010203';
  if (row.type === 'enum') return row.options.find(option => option.value !== value).value;
  assert.equal(row.type, 'number', row.id);
  // low stays below high: low only moves down, high only up.
  const up = row.key !== 'lowThreshold' && value + row.step <= row.bounds[1];
  return Number((up ? value + row.step : value - row.step).toFixed(4));
}

test('settings copies are private: editing what the menu hands out or was given changes nothing it holds', () => {
  let api = null;
  const m = booted({ store: { attach(value) { api = value; } } });
  const rows = m.h.$.HPColorsV3Settings.controls;
  assert.equal(api.hydrateSettings(api.getSettings()), true);
  const held = JSON.stringify(api.getSettings());
  const spoil = settings => { for (const row of rows) valuesOf(settings, row)[row.key] = otherValue(row, valuesOf(settings, row)[row.key]); };

  const copy = api.getSettings();
  spoil(copy);
  copy.side.enemy = null;
  api.getRules().extra = { slot: 1, minTier: 1, value: true };
  assert.equal(JSON.stringify(api.getSettings()), held);
  assert.equal(JSON.stringify(api.getRules()), '{}');

  const given = api.getSettings();
  assert.equal(api.applySettings(given), true);
  spoil(given);
  assert.equal(JSON.stringify(api.getSettings()), held);
  assert.equal(JSON.stringify(m.settings()), held);
});

test('settings that differ in any one control are published as a new revision, equal settings are not', () => {
  let api = null;
  const m = booted({ store: { attach(value) { api = value; } } });
  const contract = m.h.$.HPColorsV3Settings;
  // The equality check walks the control rows only: every default needs one, with a primitive value.
  const rowKeys = new Set(contract.controls.map(row => row.side + '.' + row.key));
  assert.deepEqual(Object.keys(contract.defaults).sort(), ['shared', 'side']);
  for (const [side, values] of [['shared', contract.defaults.shared], ...Object.entries(contract.defaults.side)]) {
    for (const [key, value] of Object.entries(values)) {
      assert.ok(rowKeys.has(side + '.' + key), side + '.' + key + ' has no control row');
      assert.ok(['boolean', 'number', 'string'].includes(typeof value), side + '.' + key);
    }
  }
  assert.equal(api.hydrateSettings(api.getSettings()), true);
  assert.deepEqual([...new Set(contract.controls.map(row => row.type))].sort(), ['boolean', 'color', 'enum', 'number']);
  for (const row of contract.controls) {
    const next = api.getSettings(), value = otherValue(row, valuesOf(next, row)[row.key]);
    valuesOf(next, row)[row.key] = value;
    const revision = m.config().revision;
    assert.equal(api.applySettings(next), true, row.id);
    assert.ok(m.config().revision > revision, row.id + ': a difference is a new revision');
    assert.equal(valuesOf(m.settings(), row)[row.key], value, row.id);
    const after = m.config().revision;
    assert.equal(api.applySettings(api.getSettings()), true);
    assert.equal(m.config().revision, after, row.id + ': equal settings keep the revision');
  }
});

test('DOWNLOAD opens the QOLLOCK page once the lane names its build, without any storage bridge panel', () => {
  const page = id => 'https://gamebanana.com/mods/download/603113#FileInfo_' + id;
  const body = { hpv3: '99.0.0', download: { hpv3: { normal: page(1852662), qollock: page(1852663), showrank: page(1852664) } } };
  const f = launch(profile(), { latest: { status: 200, body, delaySec: 0.1 } });
  const h = f.harness, find = id => h.contextPanel.FindChildTraverse(id), opened = [], dispatch = h.$.DispatchEvent;
  h.$.DispatchEvent = (...args) => args[0] === 'ExternalBrowserGoToURL' ? (opened.push(args[1]), true) : dispatch(...args);
  assert.ok(!find('QOLStorageBridge'));
  // The lane's bridge script sets it after the menu script has loaded.
  h.$.HPColorsV3Build = 'qollock';
  f.run(2000);
  h.$.HPColorsMenuToggle(); f.run(1500);
  assert.ok(find('HPColorsUpdateDialog').BHasClass('Open'));
  find('HPColorsUpdateDownloadButton').events.onactivate();
  assert.deepEqual(opened, [page(1852663)]);
});

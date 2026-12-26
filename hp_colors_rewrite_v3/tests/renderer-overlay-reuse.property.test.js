'use strict';
// A pooled overlay must look like a fresh one: after any history of units, sides and settings, the computed style and
// geometry of every panel the renderer places equals that of a new overlay that only ever saw the last state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { network, mountMenu, fixture, engineStamina, enginePickups } = require('./renderer-fixture');
const { latestPublishedConfig } = require('./boot-layout');
const { computed } = require('./style-cascade');
const { seeded, randomSettings } = require('./renderer-property');
const { enableCanvasWindow } = require('../tools/stage-scripts');
const { frame } = require('../settings/window.json'), PAD = [-frame.left, -frame.top]; // a window frame's padding

// The window edition is the repo's renderer with its switch on (as canvas-window.test.js builds it): a staged tree's
// renderer may be minified, and a staged window tree is that edition only.
const STAGED_WINDOW = process.env.HPV3_CANVAS_WINDOW === '1';
const RENDERER = 'panorama/scripts/hp_colors_v3_renderer.js';
const WINDOW = STAGED_WINDOW ? undefined : (relative, source) => relative.endsWith('hp_colors_v3_renderer.js')
  ? enableCanvasWindow(fs.readFileSync(path.join(__dirname, '..', RENDERER), 'utf8')) : source;

// `k` is UnitStatus's ui-scale for the unit's class, as the game lays it.
const KINDS = {
  'hero enemy': { classes: ['player', 'enemy'] },
  'hero ally': { classes: ['player', 'friend'] },
  neutral: { classes: ['team_neutral', 'neutral_weak', 'creature', 'enemy'], k: 0.8 },
  building: { classes: ['building', 'boss_tier1', 'enemy'], k: 1.8 },
  boss: { classes: ['midboss', 'enemy'], k: 1.8 },
  unlisted: { classes: ['dummy_target'] },
};
// Absolute expectations for a unit's custom HP number, so a fault that fresh and reused overlays share still fails.
// Margins are the game's own (unit_status_v2.css); label sizes (css) and corners (surface px, 2 per css) were read live
// on 2026-12-25 for the kinds with a `live` entry.
const STOCK_UNITS = {
  'guardian': { classes: ['boss_tier1', 'enemy'], kind: 'objective', k: 1.8, right: 15, top: 5, label: [65.5, 41], live: [192.9, 151.5] },
  'base building': { classes: ['building', 'friend'], kind: 'objective', k: 1.8, right: 15, top: 5, label: [65.5, 41], live: [192.9, 151.5] },
  'neutral strong': { classes: ['team_neutral', 'neutral_strong', 'creature', 'enemy'], kind: 'neutral', k: 1, right: 10, top: 1, label: [49, 33], live: [180.3, 134.6] },
  'neutral weak': { classes: ['team_neutral', 'neutral_weak', 'creature', 'enemy'], kind: 'neutral', k: 0.8, right: 10, top: 1, label: [39.2, 26.4] },
  'small building': { classes: ['CLASS_DESTROYABLE_BUILDING', 'friend'], kind: 'objective', k: 1, right: 20, top: 1, label: [49, 33] },
};
const UNIT_PAD = 300; // the readout row's padding around the unit's 100 x 40 box, in the unit's own css
const px = value => parseFloat(value || '0');
// Where the computed styles put the label: the row in the 200 x 210 stage content, the label in the row, turned about
// its centre. A panel's own margins use its parent's scale, width and padding its own.
function labelCorner(fx, spec) {
  const row = fx.row, value = fx.value, k = spec.k, [w, h] = spec.label;
  const rowWidth = px(computed(row, 'width')) * k, pad = px(computed(row, 'padding')) * k;
  const align = computed(row, 'horizontalAlign');
  const left = px(computed(row, 'marginLeft')) + (align === 'right' ? 200 - rowWidth : align === 'left' ? 0 : (200 - rowWidth) / 2);
  const top = px(computed(row, 'marginTop'));
  const x = computed(value, 'horizontalAlign') === 'right' ? left + rowWidth - pad - px(computed(value, 'marginRight')) * k - w
    : left + pad + px(computed(value, 'marginLeft')) * k;
  const y = top + pad + px(computed(value, 'marginTop')) * k;
  const a = -3 * Math.PI / 180, cx = x + w / 2, cy = y + h / 2;
  return [2 * (cx - w / 2 * Math.cos(a) + h / 2 * Math.sin(a)), 2 * (cy - w / 2 * Math.sin(a) - h / 2 * Math.cos(a))];
}
function expectNumber(fx, spec, note) {
  const k = spec.k, origin = [100 - 50 * k, 65];
  for (const [key, want] of [['horizontalAlign', 'left'], ['verticalAlign', 'top'], ['flowChildren', 'none']]) {
    assert.equal(computed(fx.row, key), want, note + ': row ' + key);
  }
  assert.equal(computed(fx.value, 'horizontalAlign'), 'right', note + ': value alignment');
  assert.deepEqual([px(computed(fx.value, 'marginRight')), px(computed(fx.value, 'marginTop'))], [spec.right, spec.top], note + ': value margins');
  assert.deepEqual([px(computed(fx.row, 'padding')), px(computed(fx.row, 'uiScale'))], [UNIT_PAD, Math.round(k * 100)], note + ': row padding and scale');
  for (const [i, key] of ['marginLeft', 'marginTop'].entries()) {
    assert.ok(Math.abs(px(computed(fx.row, key)) - (origin[i] - UNIT_PAD * k)) < 0.01, `${note}: row ${key} ${computed(fx.row, key)}`);
  }
}

// Rows that matter for what is placed where: they are randomized far more often than the rest.
const OFTEN = ['hpPositionX', 'hpPositionY', 'neutralPositionX', 'neutralPositionY', 'objectivePositionX', 'objectivePositionY',
  'neutralHpPositionEnabled', 'neutralHpOffsetX', 'neutralHpOffsetY', 'neutralHpTilt', 'objectiveHpPositionEnabled', 'objectiveHpOffsetX',
  'objectiveHpOffsetY', 'objectiveHpTilt', 'hpTextVisible', 'hpTextAlign', 'hpTextFormat', 'hpTextTilt', 'nameAlign', 'nameOffsetX', 'nameTilt',
  'barStyle', 'barWidth', 'barOffsetY', 'levelOffsetX',
  // What spreads a hero's parts into regions.
  'barOffsetX', 'ultOffsetX', 'staminaOffsetY', 'rejuvOffsetX', 'criticalOffsetX', 'killBountyOffsetY'];
const KEYS = ['width', 'height', 'maxWidth', 'marginLeft', 'marginTop', 'marginRight', 'marginBottom', 'padding', 'horizontalAlign',
  'verticalAlign', 'textAlign', 'flowChildren', 'transform', 'preTransformScale2d', 'transformOrigin', 'uiScale', 'zIndex', 'visibility',
  'opacity', 'overflow', 'washColor', 'fontSize', 'fontFamily', 'textShadow', 'animationName', 'animationDuration'];
// Unset and the written-out stock value are the same picture.
const STOCK = { marginLeft: '0px', marginTop: '0px', marginRight: '0px', marginBottom: '0px', transform: 'none', uiScale: '100%',
  preTransformScale2d: '1, 1', washColor: 'none', visibility: 'visible' };

function overlay(net, transformScript, kind) {
  let fx;
  const state = { kind };
  const spec = name => KINDS[name] || STOCK_UNITS[name];
  fx = fixture({ network: net, transformScript, classes: [...spec(kind).classes], prepare(parts, h) {
    engineStamina(parts, h); enginePickups(parts, h);
  } });
  // What the game lays out for this unit: UnitStatus 100 x 40 at its ui-scale 65 down, its HP label, and the frames'
  // padding while they are windowed.
  const padded = () => fx.root.BHasClass('HPColorsV3Window') ? PAD : [0, 0];
  const lay = (panel, key, value) => {
    let base = panel[key];
    Object.defineProperty(panel, key, { configurable: true, set: next => { base = next; }, get() { const got = value(); return got === undefined ? base : got; } });
  };
  const k = () => spec(state.kind).k;
  const unit = (of) => () => k() === undefined ? undefined : of(k());
  lay(fx.status, 'actualuiscale_x', unit(v => 2 * v)); lay(fx.status, 'actualuiscale_y', unit(v => 2 * v));
  lay(fx.status, 'actuallayoutwidth', unit(v => 200 * v)); lay(fx.status, 'actuallayoutheight', unit(v => 80 * v));
  lay(fx.status, 'actualxoffset', unit(v => (100 - 50 * v + padded()[0]) * 2));
  lay(fx.status, 'actualyoffset', unit(() => (65 + padded()[1]) * 2));
  const j = v => v > 1.5 ? 0.7 * v : v;
  lay(fx.value, 'actualuiscale_x', unit(v => 2 * j(v))); lay(fx.value, 'actualuiscale_y', unit(v => 2 * j(v)));
  const label = () => spec(state.kind).label;
  lay(fx.value, 'actuallayoutwidth', unit(v => label() ? 2 * label()[0] : 104 * j(v)));
  lay(fx.value, 'actuallayoutheight', unit(v => label() ? 2 * label()[1] : 65 * j(v)));
  lay(fx.stack, 'actualxoffset', () => padded()[0] * 2); lay(fx.stack, 'actualyoffset', () => padded()[1] * 2);
  return { fx, state };
}
const settle = fx => { fx.advance(1700); fx.advance(1700); };

function picture(fx) {
  const marker = fx.root.FindChild('HPColorsV3CanvasMarker');
  const panels = { root: fx.root, stage: fx.stage, motion: fx.motion, readout: fx.anchor.GetParent(), anchor: fx.anchor, row: fx.row,
    value: fx.value, status: fx.status, info: fx.info, stack: fx.stack, name: fx.name, marker };
  // A hero's level, ultimate, status row, stamina, rejuvenator and labels: placed by the script in every region layout.
  if (fx.h.root.classes.has('player')) {
    for (const [name, panel] of Object.entries({ level: fx.level, ult: fx.ult, effects: fx.root.FindChildTraverse('StatusEffects'), stamina: fx.stamina,
      rejuv: fx.root.FindChildTraverse('RejuvenatorActive'), critical: fx.root.FindChildTraverse('CriticalIndicator'),
      assassinate: fx.root.FindChildTraverse('AssassinateIndicator'), unkillable: fx.root.FindChildTraverse('UnkillableIndicator') })) {
      if (panel) panels[name] = panel;
    }
  }
  const seen = {};
  for (const [name, panel] of Object.entries(panels)) {
    const styles = {};
    for (const key of KEYS) {
      const value = computed(panel, key);
      // Panorama's "middle" is "center": the released name writes the one, its stylesheet says the other.
      if (value !== undefined && value !== null && value !== '' && value !== STOCK[key]) styles[key] = /Align$/.test(key) && value === 'middle' ? 'center' : String(value);
    }
    seen[name] = { ...styles, parent: panel.GetParent() && (panel.GetParent().id || panel.GetParent().paneltype) };
  }
  seen.root.classes = Array.from(fx.root.classes).filter(c => c.startsWith('HPColorsV3')).sort().join(' ');
  seen.info.children = fx.info.Children().map(child => child.id || child.paneltype).join(' ');
  if (computed(marker, 'visibility') === 'visible') {
    // A reused overlay keeps the blocks of earlier, larger layouts, collapsed: what is lit has to match.
    seen.marker.blocks = marker.Children().filter(block => block.style.visibility !== 'collapse')
      .map(block => [block.style.backgroundColor, block.style.width, block.style.marginLeft, block.style.marginTop].join('|'));
  }
  return seen;
}

function world(window) {
  const transformScript = window ? WINDOW : undefined;
  const net = network(), menu = mountMenu(net, { transformScript }), config = latestPublishedConfig(menu.harness);
  const controls = menu.harness.$.HPColorsV3Settings.controls;
  const validate = menu.harness.$.HPColorsV3Settings.validate;
  let revision = config.revision;
  // A bar that asks gets the menu's own settings; publish() then delivers these, also after a new bar has booted.
  let latest = config.settings;
  const publish = (settings = latest) => net.broadcast(JSON.stringify({ ...config, revision: ++revision, settings: latest = settings }));
  function change(rng, settings, control, side) {
    const next = structuredClone(settings), values = control.side === 'shared' ? next.shared : next.side[side];
    if (!(control.key in values)) return settings;
    if (control.type === 'boolean') values[control.key] = rng.chance(0.55);
    else if (control.type === 'enum') values[control.key] = rng.pick(control.options).value;
    else if (control.type === 'color') values[control.key] = '#' + rng.int(0x1000000).toString(16).padStart(6, '0').toUpperCase();
    else if (control.type === 'number') {
      const [low, high] = control.bounds, random = low + rng.int(Math.round((high - low) / control.step) + 1) * control.step;
      values[control.key] = Math.round((rng.chance(0.2) ? control.default : random) * 1000) / 1000;
    }
    return validate(next) ? next : settings;
  }
  function settingsFor(rng) {
    const settings = randomSettings(rng, { config, controls, change }, OFTEN);
    settings.shared.enabled = true;
    settings.shared.neutralEnabled = rng.chance(0.85);
    for (const unit of ['neutral', 'objective']) settings.shared[unit + 'HpPositionEnabled'] = rng.chance(0.7);
    for (const side of ['enemy', 'ally']) settings.side[side].objectiveEnabled = rng.chance(0.85);
    return settings;
  }
  return { net, transformScript, publish, settingsFor };
}

// The last state as a new overlay sees it.
function fresh(w, kind) {
  const made = overlay(w.net, w.transformScript, kind);
  w.publish();
  made.fx.advance(1700); // one geometry sample: a new overlay has nothing to let go of
  const seen = picture(made.fx);
  made.fx.api.stop();
  return seen;
}
function compare(w, walked, note) {
  const got = picture(walked.fx), want = fresh(w, walked.state.kind);
  for (const name of Object.keys(want)) assert.deepEqual(got[name], want[name], `${note}: ${name}`);
  // Both could be wrong alike: a drawn custom number also has to be where it belongs.
  if (walked.fx.value.GetParent() === walked.fx.row && walked.fx.root.BHasClass('HPColorsV3UnitNumber')) {
    assert.equal(computed(walked.fx.row, 'horizontalAlign'), 'left', note + ': row alignment');
    assert.equal(computed(walked.fx.row, 'verticalAlign'), 'top', note + ': row alignment');
    assert.equal(computed(walked.fx.value, 'horizontalAlign'), 'right', note + ': value alignment');
  }
}
function become(walked, kind) {
  walked.state.kind = kind;
  walked.fx.h.root.classes = [...(KINDS[kind] || STOCK_UNITS[kind]).classes];
}

for (const window of STAGED_WINDOW ? [true] : [false, true]) {
  const edition = window ? 'window' : 'default';

  test(`PROP reuse (${edition} edition): a custom unit number is at its stock place, fresh and after a hero`, () => {
    for (const [name, spec] of Object.entries(STOCK_UNITS)) {
      for (const first of [name, 'hero enemy']) {
        const w = world(window), rng = () => 0.99;
        rng.int = () => 0; rng.pick = list => list[0]; rng.chance = () => false;
        const settings = w.settingsFor(rng);
        Object.assign(settings.shared, { neutralEnabled: true, [spec.kind + 'HpPositionEnabled']: true, [spec.kind + 'HpOffsetX']: 0,
          [spec.kind + 'HpOffsetY']: 0, [spec.kind + 'HpTilt']: -3 });
        for (const side of ['enemy', 'ally']) settings.side[side].objectiveEnabled = true;
        const walked = overlay(w.net, w.transformScript, first === name ? name : 'hero enemy');
        w.publish(settings);
        settle(walked.fx);
        if (first !== name) { become(walked, name); settle(walked.fx); }
        const note = name + (first === name ? '' : ', after a hero');
        assert.ok(walked.fx.value.GetParent() === walked.fx.row, note + ': own number');
        expectNumber(walked.fx, spec, note);
        // The stock box right and top edges, less the label and its margins: where the game itself puts it.
        const k = spec.k, x = 100 + 50 * k - spec.right * k - spec.label[0], y = 65 + spec.top * k;
        const a = -3 * Math.PI / 180, cx = x + spec.label[0] / 2, cy = y + spec.label[1] / 2;
        const stock = [2 * (cx - spec.label[0] / 2 * Math.cos(a) + spec.label[1] / 2 * Math.sin(a)),
          2 * (cy - spec.label[0] / 2 * Math.sin(a) - spec.label[1] / 2 * Math.cos(a))];
        const got = labelCorner(walked.fx, spec);
        for (const [want, source] of [[stock, 'stock rules'], ...(spec.live ? [[spec.live, 'live reading']] : [])]) {
          assert.ok(Math.abs(got[0] - want[0]) <= 0.3 && Math.abs(got[1] - want[1]) <= 0.3,
            `${note}: label at ${got.map(v => v.toFixed(1))}, ${source} ${want.map(v => v.toFixed(1))}`);
        }
        walked.fx.api.stop();
      }
    }
  });

  test(`PROP reuse (${edition} edition): a custom-number neutral, then a hero, then the same neutral`, () => {
    const w = world(window), walked = overlay(w.net, w.transformScript, 'neutral');
    const rng = () => 0.99;
    rng.int = () => 0; rng.pick = list => list[0]; rng.chance = () => false;
    const settings = w.settingsFor(rng);
    Object.assign(settings.shared, { neutralEnabled: true, neutralHpPositionEnabled: true, neutralHpOffsetX: 120 });
    w.publish(settings);
    w.publish();
    for (const kind of ['neutral', 'hero enemy', 'neutral', 'hero ally', 'neutral']) {
      become(walked, kind); settle(walked.fx);
      compare(w, walked, kind);
    }
    walked.fx.api.stop();
  });

  test(`PROP reuse (${edition} edition): after any history the overlay looks like a fresh one`, () => {
    let w, used = 0;
    // Every fault seeding has caught here failed on the first seed; 48 seeds still try each pair of unit kinds several times.
    seeded(48, rng => {
      // The mock network keeps every bar it ever delivered to: a new one now and then lets them go.
      if (used++ % 25 === 0) w = world(window);
      let base = w.settingsFor(rng), settings = base;
      w.publish(settings);
      const walked = overlay(w.net, w.transformScript, rng.pick(Object.keys(KINDS)));
      w.publish();
      const history = [walked.state.kind];
      try {
        settle(walked.fx);
        for (let step = 0; step < 6; step++) {
          const op = rng.pick([...Object.keys(KINDS), 'mod off', 'option off', 'new settings']);
          if (op === 'mod off') settings = { ...base, shared: { ...base.shared, enabled: false } };
          else if (op === 'option off') {
            const key = rng.pick(['neutralHpPositionEnabled', 'objectiveHpPositionEnabled', 'neutralEnabled']);
            settings = { ...base, shared: { ...base.shared, [key]: false } };
          } else if (op === 'new settings') settings = base = w.settingsFor(rng);
          else { settings = base; become(walked, op); }
          w.publish(settings);
          history.push(op);
          // Now and then the next change arrives before this one has settled.
          if (rng.chance(0.25)) { walked.fx.advance(rng.pick([10, 160, 600, 1100])); history.push('(unsettled)'); continue; }
          settle(walked.fx);
          compare(w, walked, history.join(', '));
        }
      } finally { walked.fx.api.stop(); }
    });
  });
}

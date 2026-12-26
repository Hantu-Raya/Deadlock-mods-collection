'use strict';
const assert = require('node:assert/strict');
const { MockPanel, latestPublishedConfig } = require('./boot-layout');

const TEXTURE = 'url("s2r://panorama/images/hud/healthbar/healthbar_fill_texture_png.vtex")';
const PROPS = ['backgroundImage', 'backgroundColor', 'washColor'];
const WHITE = [TEXTURE, '#FFFFFF', '#FFFFFF'], STOCK = ['', '', ''];

// The engine HUD is reached from the Escape menu's top panel by id; its bar is found by traversal.
function hudTree(f, team = 'team1', leftover, existing) {
  const hud = existing || new MockPanel('Panel', f.harness.root, 'Hud');
  const middle = new MockPanel('Panel', hud, 'HudMiddle');
  const container = new MockPanel('Panel', middle, 'health_and_abilities_container');
  if (team) container.AddClass(team);
  const wrapper = new MockPanel('Panel', container, 'HealthWrapper');
  const bars = new MockPanel('Panel', wrapper, 'hud_health_bars');
  const bar = new MockPanel('Panel', bars, 'health_bar');
  const right = new MockPanel('Panel', bar, 'health_bar_Right');
  const left = new MockPanel('Panel', bar, 'health_bar_Left');
  // A unit-status-like panel inside the HUD that must never be touched.
  const decoy = new MockPanel('Panel', hud, 'unit_healthbar_lagging');
  if (leftover) Object.assign(left.style, leftover);
  for (const panel of [hud, container, bars, bar, right, left, decoy]) panel.__styleWrites.length = 0;
  return { hud, container, wrapper, bars, bar, right, left, decoy };
}
function look(panel) { return PROPS.map(key => panel.style[key] || ''); }
function contract(f) { return f.harness.$.HPColorsV3Settings; }
function find(f, id) { const panel = f.harness.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; }
function setMode(f, value) {
  const row = contract(f).controls.find(r => r.key === 'hudHealthColorMode');
  find(f, row.options.find(o => o.value === value).id).events.onactivate();
}
function setHex(f, key, value) {
  const entry = find(f, contract(f).controls.find(r => r.key === key).hexId);
  entry.text = value; entry.events.ontextentrysubmit();
}

module.exports = { TEXTURE, PROPS, WHITE, hudTree, look, contract, find, setMode, setHex, STOCK };

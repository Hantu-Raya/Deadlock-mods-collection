'use strict';
// Ticket 22: own bottom-HUD health color (v2 paintHudHealthWash) and SHOW BOUNDS session scope,
// through the real Escape menu, storage bridge and hosted page.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel, latestPublishedConfig } = require('./boot-layout');
const { profile, launch, CURRENT } = require('./storage-fixture');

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
function master(f) { find(f, contract(f).controls.find(r => r.key === 'enabled').toggleId).events.onactivate(); }
function bounds(f) { find(f, 'HPColorsShowBoundsToggle').events.onactivate(); }
function hudJobs(f) { return f.harness.scheduler.jobs.filter(job => job.fn && job.fn.name === 'hudWatch'); }
function savedBody(p) { return Buffer.from(p.disk.get(CURRENT).split('.')[2], 'base64url').toString(); }

test('ticket 22: own HUD color rows are shared Bar settings with v2 defaults and plain help', () => {
  const f = launch(profile()); f.run(2000);
  const mode = contract(f).controls.find(r => r.key === 'hudHealthColorMode'), color = contract(f).controls.find(r => r.key === 'hudHealthColor');
  assert.deepEqual(JSON.parse(JSON.stringify([mode.side, mode.page, mode.level, mode.default, mode.kind, mode.options.map(o => o.value)])),
    ['shared', 'Bar', 'basic', 'off', 'segment', ['off', 'team', 'custom']]);
  assert.deepEqual(JSON.parse(JSON.stringify([color.side, color.page, color.default])), ['shared', 'Bar', '#FFFF00']);
  assert.equal(f.settings().shared.hudHealthColorMode, 'off'); assert.equal(f.settings().shared.hudHealthColor, '#FFFF00');
  const row = find(f, mode.rowId); row.events.onmouseover();
  const tooltip = f.harness.dispatches.at(-1);
  assert.equal(tooltip[0], 'UIShowTextTooltip'); assert.ok(tooltip[1] === row);
  const help = tooltip[2];
  assert.match(help, /Off: plain white bar/); assert.match(help, /Turn HP Colors off to get the game's colors back/);
  for (const word of ['native', 'CSS', 'adopted', "v2's", 'lineage', 'gate', 'stock']) assert.ok(!help.includes(word), word);
});




test('ticket 22: a pending load releases a previous context wash; saved colors and share codes restore after restart', () => {
  const p = profile();
  const pendingLaunch = launch(p, { dropTitle: () => true });
  const leftover = { backgroundImage: TEXTURE, backgroundColor: '#FFFFFF', washColor: '#123456' };
  const h = hudTree(pendingLaunch, 'team1', leftover);
  pendingLaunch.reload({ dropTitle: () => true }); pendingLaunch.run(500);
  assert.notEqual(pendingLaunch.status(), 'Saved');
  assert.deepEqual(look(h.left), STOCK, 'pending load: no wash, including an earlier context leftover');
  assert.equal(hudJobs(pendingLaunch).length, 0);
  const f = launch(p), first = hudTree(f, 'team1'); f.run(2000);
  setMode(f, 'custom'); setHex(f, 'hudHealthColor', '#0A0B0C'); f.run(3000);
  assert.match(savedBody(p), /"#0A0B0C"/);
  find(f, 'HPColorsSettingsCopyButton').events.onactivate();
  const code = find(f, 'HPColorsSettingsCodeEntry').text; assert.match(code, /^HPC3/);
  assert.deepEqual(look(first.left), [TEXTURE, '#FFFFFF', '#0A0B0C']);
  const again = launch(p), second = hudTree(again, 'team2'); again.run(3000);
  assert.deepEqual(look(second.left), [TEXTURE, '#FFFFFF', '#0A0B0C'], 'restored after restart');
  const fresh = launch(profile()), third = hudTree(fresh, 'team2'); fresh.run(2000);
  assert.deepEqual(look(third.left), WHITE);
  find(fresh, 'HPColorsSettingsCodeEntry').text = code; find(fresh, 'HPColorsSettingsImportButton').events.onactivate(); fresh.run(1000);
  assert.deepEqual(look(third.left), [TEXTURE, '#FFFFFF', '#0A0B0C'], 'a pasted code carries the HUD color');
});

test('ticket 22: SHOW BOUNDS never enters saves, share codes, presets or Undo; it survives a menu reload and resets on restart', () => {
  const p = profile(), f = launch(p); f.run(2000);
  f.edit('#654321'); f.run(3000);
  const saved = p.disk.get(CURRENT), writes = f.page.writes;
  const toggle = find(f, 'HPColorsShowBoundsToggle');
  assert.equal(toggle.BHasClass('Checked'), false);
  bounds(f); f.run(3000);
  assert.equal(toggle.BHasClass('Checked'), true); assert.equal(latestPublishedConfig(f.harness).showBounds, true);
  assert.equal(p.disk.get(CURRENT), saved, 'no save'); assert.equal(f.page.writes, writes, 'no store write');
  assert.ok(!/showbounds/i.test(savedBody(p)));
  for (const kind of ['Settings', 'Bundle']) {
    find(f, 'HPColors' + kind + 'CopyButton').events.onactivate();
    const code = find(f, 'HPColors' + kind + 'CodeEntry').text, decoded = f.harness.$.HPColorsV3Store['decode' + kind + 'Code'](code);
    assert.ok(!/showbounds/i.test(JSON.stringify(decoded)), kind + ' code has no view state');
  }
  find(f, 'HPColorsPresetNameEntry').text = 'Look one'; find(f, 'HPColorsPresetSaveButton').events.onactivate(); f.run(3000);
  const bundle = f.harness.$.HPColorsV3Store.getBundle();
  assert.equal(bundle.presets[0].name, 'Look one'); assert.ok(!/showbounds/i.test(JSON.stringify(bundle)), 'presets and bundle have no view state');
  // Undo takes back the color edit, never the view toggle.
  find(f, 'HPColorsUndoButton').events.onactivate(); f.run(1000);
  assert.equal(f.settings().side.enemy.barColorLow, '#FD4949'); assert.equal(latestPublishedConfig(f.harness).showBounds, true);
  assert.equal(find(f, 'HPColorsUndoButton').enabled, false, 'the toggle added no Undo step');
  // A reloaded Escape menu in the same game keeps it (v2 root attribute).
  f.reload(); f.run(3000);
  assert.equal(find(f, 'HPColorsShowBoundsToggle').BHasClass('Checked'), true); assert.equal(latestPublishedConfig(f.harness).showBounds, true);
  // A restarted game does not.
  const again = launch(p); again.run(3000);
  assert.equal(find(again, 'HPColorsShowBoundsToggle').BHasClass('Checked'), false);
  assert.equal(latestPublishedConfig(again.harness).showBounds, undefined);
  assert.equal(again.settings().side.enemy.barColorLow, '#FD4949');
});

test('ticket 22: HUD watch cost in the menu, and no watch without a HUD, while off or while loading', t => {
  // Audit 22: with no HUD yet, one 5 s identity watch looks for it while HP Colors is on; none while off.
  const bare = launch(profile()); bare.run(3000); assert.equal(hudJobs(bare).length, 1, 'no HUD yet: one identity watch');
  assert.equal(hudJobs(bare)[0].delay, 5, 'searched every 5 s'); master(bare); assert.equal(hudJobs(bare).length, 0, 'off: nothing scheduled');
  const f = launch(profile()), h = hudTree(f, 'team1'); f.run(3000);
  setMode(f, 'team'); f.run(1000);
  for (const key of Object.keys(f.harness.operationCounts)) f.harness.operationCounts[key] = 0;
  const before = h.left.__styleWrites.length; f.run(10000);
  // Preserve this historical ceiling; audit boundary/scheduling counters are separate diagnostics.
  const counts = f.harness.operationCounts, supplemental = ['boundaryQueries','boundaryValidityCalls','schedules','cancellations','moveChildCalls'];
  const total = Object.keys(counts).filter(key => !supplemental.includes(key)).reduce((sum, key) => sum + (Number(counts[key]) || 0), 0) / 10;
  t.diagnostic(JSON.stringify({ hudWatchOpsPerSecond: total, counts }));
  assert.equal(h.left.__styleWrites.length, before, 'no writes while nothing changes');
  assert.ok(total <= 30, 'menu-side HUD watch stays small: ' + total);
  master(f); assert.equal(hudJobs(f).length, 0);
});

// Audit 22 fixes.




test('audit 22: the SHOW BOUNDS switch has plain help', () => {
  const f = launch(profile()); f.run(2000);
  const tool = find(f, 'HPColorsShowBoundsToggle').GetParent().GetParent();
  const help = tool.children.find(panel => panel.BHasClass('HPC3BoundsHelp'));
  assert.ok(help, 'help label in the rail tool');
  assert.equal(help.text, 'Outline the area healthbars can use. Stays on until you turn it off or restart.');
});

test('QOLLOCK 4.1.0/4.1.1 conflict: a wash another script cleared is painted again within a second; a foreign colour is left alone', () => {
  const f = launch(profile()), h = hudTree(f, 'team1'); f.run(2000);
  setMode(f, 'custom'); setHex(f, 'hudHealthColor', '#445566');
  assert.deepEqual(look(h.left), [TEXTURE, '#FFFFFF', '#445566']);
  const ours = () => h.left.__styleWrites.filter(write => write.property === 'washColor' && write.value === '#445566').length;
  const before = ours();
  // Another script's colour (QOLLOCK's Colored Healthbar while on): non-empty, so v3 does not write over it.
  h.left.style.washColor = 'rgb(225, 0, 0)'; f.run(3000);
  assert.equal(h.left.style.washColor, 'rgb(225, 0, 0)'); assert.equal(ours(), before, 'no fight while a foreign colour is set');
  // That script releases with ClearPropertyFromCode: the wash reads empty and v3 paints it on its next check.
  h.left.style.washColor = null; f.run(1000);
  assert.deepEqual(look(h.left), [TEXTURE, '#FFFFFF', '#445566']); assert.equal(ours(), before + 1);
  // Steady state: nothing more is written.
  const writes = h.left.__styleWrites.length; f.run(5000); assert.equal(h.left.__styleWrites.length, writes);
  // QOLLOCK 4.1.1 also holds a neutral backgroundColor under its wash and clears both on release:
  // the empty wash repaints v3's backgroundColor as well, still with one style read per check.
  h.left.style.washColor = 'rgb(225, 0, 0)'; h.left.style.backgroundColor = '#FFEFD7'; f.run(3000);
  assert.equal(h.left.style.backgroundColor, '#FFEFD7', 'no fight over backgroundColor while the foreign wash is set');
  h.left.style.washColor = null; h.left.style.backgroundColor = null; f.run(1000);
  assert.deepEqual(look(h.left), [TEXTURE, '#FFFFFF', '#445566']); assert.equal(ours(), before + 2);
  // HP Colors off still releases everything, and the released bar is not repainted.
  master(f); f.run(2000); assert.deepEqual(look(h.left), STOCK);
});

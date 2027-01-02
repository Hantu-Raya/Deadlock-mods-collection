'use strict';
// Ticket 38: BAR › Your health bar › Shield bar: Separate brings back the pre-6711 own HUD bar, as natively as
// client.dll 6796 allows (debated with m1). The game still feeds the old #shield_bar; the white fill is the
// native #health_bar rescaled through its JS-writable `max` (fill = lowervalue / max, lowervalue = health / D
// with D = max(max HP, health + shield + barrier + recent loss)); the number leaves the shield out.
// Failure modes covered: setting off or HP Colors off touches nothing and schedules nothing; the shield bar
// shows only with shield capacity; the fill is health / max HP with a shield up, and returns to the game's
// scale only once that scale is right again; the number is health only and keeps the game's mid/low colors;
// a Rat King barrier gets the old spirit-shield bar and number in the Rat King colour; unreadable numbers fall
// back to the game's view; a QOLLOCK HUD is corrected too, a QOLLOCK healthbar theme keeps its layout and
// QOLLOCK's Minecraft healthbar (bars drawn invisible) is left alone (ticket 40); steady state writes
// nothing; turning it off or a pending reload releases everything, including an earlier context's leftovers;
// a replaced HUD is found again and the old one released; sampling stays cheap.
const assert = require('node:assert/strict');
const test = require('node:test');
const { profile, launch } = require('./storage-fixture');
const { hudTree, row, setStyle, master, legacyJobs, own, ownZero, ownBarrier, ownBarrierNumber, ownLines, expectTicks, fill, shown, allWrites, expectOldCounters } = require('./shield-fixture');
const { MockPanel } = require('./boot-layout');

// The watch runs at most 120 times a second (one game frame at 120 fps); FRAME steps one callback.
const WATCH = 1 / 120, FRAME = 9;
const expectOnlyOldHealMargins = h => assert.deepEqual([...new Set(h.healCounters.__styleWrites.map(w => w.property + '=' + w.value))].sort(),
  ['marginLeft=35px', 'marginTop=30px'], 'heal gets only the 6710 margins');

function separate(h) { const f = launch(profile()); const tree = h(f); f.run(2000); setStyle(f, 'separate'); return { f, h: tree }; }

test('ticket 38: Shield bar is a shared Bar setting under Your health bar, Merged by default, with plain help', () => {
  const f = launch(profile()); f.run(2000);
  const r = row(f);
  assert.deepEqual(JSON.parse(JSON.stringify([r.side, r.page, r.group, r.level, r.default, r.options.map(o => o.value)])),
    ['shared', 'Bar', 'Your health bar', 'basic', 'merged', ['merged', 'separate']]);
  assert.equal(f.settings().shared.hudShieldStyle, 'merged');
  assert.match(r.help, /green bar/); assert.match(r.help, /leaves the shield out/);
});

test('a health bar replaced under a retired painter leaves one HUD watch', () => {
  const f = launch(profile()), h = hudTree(f); f.run(2000);
  master(f); f.run(2000); // HP Colors off: the menu's own painter is idle
  const watches = () => f.harness.scheduler.jobs.filter(job => job.fn && job.fn.name === 'hudWatch').length;
  assert.equal(watches(), 0);
  const painter = f.harness.$.HPColorsV3Hud.create({ root: () => h.hud, hero: () => 'hero_inferno' });
  const next = { enabled: true, hudHealthColorMode: 'custom', hudHealthColor: '#FF0000', hudShieldStyle: 'separate' };
  painter.show(next); f.run(300);
  painter.retire(); f.run(200); // past the next full sample
  const parent = h.health.GetParent(); h.health.DeleteAsync(0);
  const health = new MockPanel('ProgressBarWithMiddle', parent, 'health_bar');
  health.lowervalue = 1; health.uppervalue = 1; health.max = 1;
  new MockPanel('Panel', health, 'health_bar_Left');
  painter.show(next);
  assert.equal(watches(), 1, 'the repaint from the legacy tick owns the only watch');
  f.run(1000);
  assert.equal(watches(), 1);
});

test('ticket 38: Merged (the default) writes nothing to the HUD and schedules nothing', () => {
  const f = launch(profile()), h = hudTree(f); f.run(2000);
  h.engine({ H: 1020, M: 1020, S: 600 }); f.run(3000);
  assert.equal(allWrites(h), 0); assert.equal(legacyJobs(f).length, 0); assert.equal(h.health.max, 1); assert.equal(own(h), null);
});

test('ticket 41: Separate moves the recent heal and damage counters back into the old 115px box', () => {
  const { f, h } = separate(hudTree); f.run(500);
  expectOldCounters(h);
  h.engine({ H: 700, M: 1020 }); f.run(300);
  expectOldCounters(h);
});

test('ticket 41: with a shield or barrier up, heal stays at the September spot', () => {
  const { f, h } = separate(hudTree); f.run(500);
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(300);
  expectOldCounters(h);
  h.engine({ H: 700, M: 1020, S: 0, cap: 600 }); f.run(300);
  expectOldCounters(h); // an empty shield still shows its "0"
  h.engine({ H: 700, M: 1020, B: 200 }); f.run(300);
  expectOldCounters(h); // the Rat King barrier number sits in the same spot
  h.engine({ H: 700, M: 1020 }); f.run(300);
  expectOldCounters(h);
  expectOnlyOldHealMargins(h);
});

test('ticket 41: a HUD without the recent counters still gets the separate shield bar', () => {
  const { f, h } = separate(f => hudTree(f, { noCounters: true }));
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(300);
  assert.equal(h.regen.style.width, '115px'); assert.equal(h.shield.style.visibility, 'visible');
  assert.ok(Math.abs(fill(h) - 700 / 1020) < 1e-6, 'fill at health / max HP: ' + fill(h)); assert.equal(own(h).text, '700');
});

test('ticket 38: an empty shield shows 0 beside the green bar, in the game shield-number style', () => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 900, M: 1020, S: 600 }); f.run(300);
  assert.equal(ownZero(h), null, 'a shield with points: the game number shows');
  // Live 6805 debug: with the shield empty the game's shield number did not read as 0.
  h.engine({ H: 900, M: 1020, S: 0, cap: 600, bulletText: '' }); f.run(300);
  assert.equal(h.bullet.style.visibility, 'visible', 'the shield numbers stay while the shield has capacity');
  assert.equal(ownZero(h).text, '0'); assert.equal(shown(ownZero(h)), true);
  assert.ok(ownZero(h).BHasClass('progress_bar_current'), 'the game rules for the shield number, including BulletShieldBroken');
  assert.equal(shown(h.bulletCurrent), false, 'the blank game label is faded under it');
  assert.equal(shown(h.current), true, 'no shield points: the game HP number is health');
  h.engine({ H: 900, M: 1020, S: 0, cap: 600, bulletText: '0' }); f.run(300);
  assert.equal(shown(ownZero(h)), false, 'the game shows 0 itself'); assert.equal(shown(h.bulletCurrent), true);
  h.engine({ H: 900, M: 1020, S: 0, cap: 600, bulletText: '' }); f.run(300);
  h.engine({ H: 900, M: 1020, S: 150, cap: 600 }); f.run(300);
  assert.equal(shown(ownZero(h)), false, 'recharging: the game number again'); assert.equal(shown(h.bulletCurrent), true);
  h.engine({ H: 900, M: 1020, S: 0, cap: 0 }); f.run(300);
  assert.notEqual(h.bullet.style.visibility, 'visible', 'no capacity: the stock rule hides the numbers');
  assert.equal(shown(ownZero(h)), false);
});

test('ticket 38: a barrier or a recharging shield is corrected by the next callback, with two bar reads per quiet frame', () => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 1136, M: 1136 }); f.run(300);
  // Live 6805 (user screenshot 20261021185328): the frame a barrier appeared showed a gap and the merged
  // number 1306, until the next 100 ms sample.
  let reads = 0;
  for (const [bar, key] of [[h.health, 'lowervalue'], [h.merged, 'uppervalue'], [h.shield, 'lowervalue'], [h.barrier, 'uppervalue']]) {
    let value = bar[key];
    Object.defineProperty(bar, key, { get: () => { reads++; return value; }, set: v => { value = v; }, configurable: true });
  }
  f.run(400); const quiet = reads; reads = 0;
  assert.ok(quiet <= 2 * 48 + 4 * 2, 'quiet: two bar reads per callback (48 in 400 ms at 120/s) plus two more per 100 ms sample: ' + quiet);
  // Order engine -> script -> render: the frame the game writes the barrier, the callback corrects it.
  h.engine({ H: 1136, M: 1136, B: 170 }); f.run(FRAME);
  assert.ok(Math.abs(fill(h) - 1) < 1e-6, 'barrier frame: full health, no gap: ' + fill(h));
  assert.equal(own(h).text, '1136'); assert.equal(shown(ownBarrier(h)), true); assert.equal(ownBarrierNumber(h).text, '170');
  h.engine({ H: 1136, M: 1136 }); f.run(300);
  h.engine({ H: 1136, M: 1136, S: 0, cap: 600 }); f.run(300);
  h.engine({ H: 1136, M: 1136, S: 40, cap: 600 }); f.run(FRAME);
  assert.ok(Math.abs(fill(h) - 1) < 1e-6, 'recharge frame: no gap: ' + fill(h)); assert.equal(own(h).text, '1136');
});

test('ticket 38: the every-frame watch runs only where a shield or a Rat King barrier can appear', () => {
  // modifier_ratking_ratarmor is the caster's own armour (abilities.vdata "ratking_armor_caster"), so with
  // another known hero and no shield max the bar can only change natively: 10/s, as before the watch.
  const f = launch(profile()), h = hudTree(f, { hero: 'Infernus' }); f.run(3000); setStyle(f, 'separate');
  h.engine({ H: 900, M: 1136 }); f.run(500);
  assert.equal(legacyJobs(f)[0].delay, 0.1, 'known non-Rat-King hero, no shield: 10/s');
  h.engine({ H: 900, M: 1136, S: 0, cap: 600 }); f.run(300);
  assert.equal(legacyJobs(f)[0].delay, WATCH, 'a shield max: the watch runs');
  const g = launch(profile()), k = hudTree(g, { hero: 'Rat King' }); g.run(3000); setStyle(g, 'separate');
  k.engine({ H: 1136, M: 1136 }); g.run(500);
  assert.equal(legacyJobs(g)[0].delay, WATCH, 'Rat King: the watch runs');
  k.engine({ H: 1136, M: 1136, B: 170 }); g.run(FRAME);
  assert.ok(Math.abs(fill(k) - 1) < 1e-6, 'and catches the barrier on its first callback: ' + fill(k));
});

// Ticket 40: QOLLOCK pak03 keeps the stock bars and labels and adds #currentHealthOverHearts (Minecraft
// hearts) to every healthbar type; type 0 is the stock HUD, types 1-5 add a root theme class.
const layoutWrites = h => [h.regen, h.healCounters, h.damageCounters, h.box, h.numbers, h.shieldLeft].reduce((sum, panel) => sum + panel.__styleWrites.length, 0);
test('ticket 40: a QOLLOCK HUD on its default healthbar gets the old look', () => {
  const { f, h } = separate(f => hudTree(f, { qollock: true }));
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(300);
  assert.equal(h.regen.style.width, '115px'); assert.equal(h.numbers.style.visibility, 'visible');
  assert.equal(h.shieldLeft.style.backgroundColor, '#4BDC68'); assert.equal(h.shield.style.visibility, 'visible');
  assert.ok(Math.abs(fill(h) - 700 / 1020) < 1e-6, 'fill at health / max HP: ' + fill(h)); assert.equal(own(h).text, '700');
  expectOldCounters(h);
});

test('ticket 40: a QOLLOCK healthbar theme keeps its layout and look; the bar is still corrected', () => {
  const { f, h } = separate(f => hudTree(f, { qollock: true, theme: 'minimalist_healthbar_active' }));
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(300);
  assert.equal(layoutWrites(h), 0, 'theme positions, shield numbers and colour untouched');
  assert.equal(h.shield.style.visibility, 'visible'); assert.equal(h.merged.style.visibility, 'collapse');
  assert.ok(Math.abs(fill(h) - 700 / 1020) < 1e-6, 'fill at health / max HP: ' + fill(h)); assert.equal(own(h).text, '700');
  // Theme off (QOLLOCK type 0) within the 1 s HUD watch: the old layout; theme on again: handed back.
  h.hud.RemoveClass('minimalist_healthbar_active'); h.engine({ H: 700, M: 1020, S: 600 }); f.run(1200);
  assert.equal(h.regen.style.width, '115px'); assert.equal(h.shieldLeft.style.backgroundColor, '#4BDC68'); expectOldCounters(h);
  h.hud.AddClass('minimalist_healthbar_active'); h.engine({ H: 700, M: 1020, S: 600 }); f.run(1200);
  for (const panel of [h.box, h.numbers, h.shieldLeft, h.healCounters, h.damageCounters])
    for (const property of Object.keys(panel.style)) assert.ok([null, undefined, ''].includes(panel.style[property]), property + '=' + panel.style[property]);
  assert.ok([null, undefined, ''].includes(h.regen.style.width)); assert.ok(Math.abs(fill(h) - 700 / 1020) < 1e-6, 'still corrected');
});

test('ticket 40: QOLLOCK Minecraft healthbar draws the bars invisible, so the lane stays off and schedules nothing', () => {
  const { f, h } = separate(f => hudTree(f, { qollock: true, theme: 'minecraft_healthbar_active' }));
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(2000);
  assert.equal(allWrites(h), 0); assert.equal(h.health.max, 1); assert.equal(legacyJobs(f).length, 0);
  // Switched to Minecraft while corrected: handed back on the next 1 s HUD watch.
  h.hud.RemoveClass('minecraft_healthbar_active'); f.run(1200); assert.ok(h.health.max < 1);
  h.hud.AddClass('minecraft_healthbar_active'); f.run(1200);
  assert.equal(h.health.max, 1); assert.equal(shown(own(h)), false); assert.equal(legacyJobs(f).length, 0);
});

test('ticket 38: while the shield takes damage the fill holds health / max HP on every frame, from the bars alone', () => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 800, M: 1020, S: 600 }); f.run(300);
  // Live 6805: the bar twitched until the shield broke. The game scale D moves every frame
  // (recent loss and its decay), and the labels may trail the bars, so texts stay stale here.
  for (let i = 1; i <= 25; i++) {
    const S = 600 - 20 * i, lost = (i % 5) * 37;
    h.engine({ H: 800, M: 1020, S, cap: 600, lost, stale: true }); f.run(FRAME);
    assert.ok(Math.abs(fill(h) - 800 / 1020) < 1e-6, 'frame ' + i + ' fill ' + fill(h));
    assert.equal(own(h).text, '800', 'frame ' + i + ': the number comes from the same bars');
  }
  expectTicks(ownLines(h), 1020);
});

test('ticket 38: the pending damage/heal bars follow the scale every frame only while they draw', () => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 800, M: 1020, S: 600 }); f.run(300);
  let damageWrites = 0; { let value = h.damage.max; Object.defineProperty(h.damage, 'max', { get: () => value, set: v => { damageWrites++; value = v; }, configurable: true }); }
  // UpdateBar sets pendingIncomingDamageActive/HealActive on #hud_health_bars; otherwise their middle is empty.
  for (let i = 1; i <= 50; i++) { h.engine({ H: 800, M: 1020, S: 600 - 4 * i, cap: 600, lost: (i % 7) * 11 }); f.run(FRAME); }
  assert.ok(damageWrites <= 10, 'inactive: at most once per 50 ms sample (450 ms), not per callback: ' + damageWrites);
  f.run(60); assert.equal(h.damage.max, h.health.max, 'caught up by the next sample');
  h.bars.AddClass('pendingIncomingDamageActive'); f.run(60);
  for (let i = 1; i <= 25; i++) {
    h.engine({ H: 800, M: 1020, S: 400 - 4 * i, cap: 600, lost: (i % 7) * 11 }); f.run(FRAME);
    assert.equal(h.damage.max, h.health.max, 'active: every frame ' + i);
  }
});

test('ticket 38: steady state writes nothing and sampling stays cheap', t => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 800, M: 1020, S: 600 }); f.run(1000);
  let maxWrites = 0, barReads = 0;
  for (const bar of [h.health, h.damage, h.heal]) {
    const value = bar.max;
    Object.defineProperty(bar, 'max', { get: () => value, set: () => { maxWrites++; }, configurable: true });
  }
  // The three per-frame reads: health lower, shield_bar_2 upper, shield_bar lower.
  for (const [bar, key] of [[h.health, 'lowervalue'], [h.merged, 'uppervalue'], [h.shield, 'lowervalue']]) {
    const value = bar[key];
    Object.defineProperty(bar, key, { get: () => { barReads++; return value; }, configurable: true });
  }
  const writes = allWrites(h) + own(h).__styleWrites.length + h.bullet.__styleWrites.length + h.bulletCurrent.__styleWrites.length;
  for (const key of Object.keys(f.harness.operationCounts)) f.harness.operationCounts[key] = 0;
  f.run(10000);
  assert.equal(allWrites(h) + own(h).__styleWrites.length + h.bullet.__styleWrites.length + h.bulletCurrent.__styleWrites.length, writes, 'no style writes');
  assert.equal(maxWrites, 0, 'no max writes on any of the three bars');
  assert.equal(f.harness.operationCounts.textWrites || 0, 0, 'no text writes'); assert.equal(f.harness.operationCounts.styleWrites || 0, 0);
  t.diagnostic(JSON.stringify({ barReadsPerSecond: barReads / 10 }));
  assert.ok(barReads / 10 <= 3 * 120 + 3, 'three bar reads per callback at most, 120 callbacks a second: ' + barReads / 10);
  const counts = f.harness.operationCounts, supplemental = ['boundaryQueries', 'boundaryValidityCalls', 'schedules', 'cancellations', 'moveChildCalls'];
  const perSecond = Object.keys(counts).filter(key => !supplemental.includes(key)).reduce((sum, key) => sum + (Number(counts[key]) || 0), 0) / 10;
  t.diagnostic(JSON.stringify({ legacyShieldOpsPerSecond: perSecond, counts }));
  assert.ok(perSecond <= 200, 'shield-up sampling: ' + perSecond);
});

test('ticket 38: Merged or HP Colors off releases everything; a pending reload releases an earlier context', () => {
  const { f, h } = separate(hudTree);
  h.engine({ H: 700, M: 1020, S: 0, cap: 600, bulletText: '' }); f.run(300); assert.equal(shown(ownZero(h)), true);
  h.engine({ H: 700, M: 1020, S: 600, B: 200 }); f.run(300); assert.equal(shown(ownBarrier(h)), true);
  h.engine({ H: 700, M: 1020, S: 600 }); f.run(300); assert.ok(h.health.max < 1); expectOldCounters(h);
  const released = () => {
    for (const panel of [h.regen, h.healCounters, h.damageCounters, h.box, h.numbers, h.lines, h.shield, h.shieldLeft, h.merged, h.barrier, h.current, h.bullet, h.bulletCurrent, h.tech, h.techCurrent])
      for (const property of Object.keys(panel.style)) {
        // Live 6782: horizontalAlign cannot be cleared alone; it goes back to the stylesheet value.
        const stock = panel === h.regen && property === 'horizontalAlign' ? 'center' : '';
        assert.ok([null, undefined, '', stock].includes(panel.style[property]), panel.id + ' ' + property + '=' + panel.style[property]);
      }
    for (const bar of [h.health, h.damage, h.heal]) assert.equal(bar.max, 1, bar.id);
    assert.equal(shown(own(h)), false); assert.equal(shown(ownZero(h)), false); assert.equal(shown(ownLines(h)), false);
    assert.equal(shown(ownBarrier(h)), false); assert.equal(shown(ownBarrierNumber(h)), false);
  };
  setStyle(f, 'merged'); released(); assert.equal(legacyJobs(f).length, 0);
  setStyle(f, 'separate'); f.run(300); assert.ok(h.health.max < 1);
  master(f); released(); assert.equal(legacyJobs(f).length, 0);
  master(f); f.run(300); assert.ok(h.health.max < 1, 'on again');
  f.reload({ dropTitle: () => true }); f.run(500); released();
});

test('ticket 38: record v15 carries Separate in codes; a v14 code without slot 195 reads Merged', () => {
  const f = launch(profile()); f.run(2000);
  const { HPColorsV3Sharing: sharing, HPColorsV3Settings: settingsContract } = f.harness.$;
  assert.ok(settingsContract.recordVersion >= 15, 'record v15 carries Separate in later versions');
  const settings = JSON.parse(JSON.stringify(f.settings())); settings.shared.hudShieldStyle = 'separate';
  const exported = sharing.exportSettingsCode(settings, {}); assert.equal(exported.ok, true, exported.message);
  const back = sharing.importSettingsCode(exported.code); assert.equal(back.ok, true, back.message);
  assert.equal(back.settings.shared.hudShieldStyle, 'separate');
  const codec = f.harness.$.HPColorsV3Codec, body = JSON.stringify({ v: 14, k: 'settings', d: [14, true] });
  const old = sharing.importSettingsCode('HPC3.' + codec.checksum(Buffer.from(body).toString('base64url')) + '.' + Buffer.from(body).toString('base64url'));
  if (old.ok) assert.equal(old.settings.shared.hudShieldStyle, 'merged');
  else assert.fail('a v14 code must import: ' + old.message);
});

'use strict';
// Rule retired-epoch-never-applies (menu side). After the menu script is included again, only the new publisher
// answers or broadcasts: one listener, one epoch, no queued job of the old one, and the newest edit wins.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout, fromWire } = require('./boot-layout');
const { profile, launch } = require('./storage-fixture');
const { hudTree, setStyle, legacyJobs } = require('./shield-fixture');
const { propRng, seeds } = require('./seeded');
const work = h => h.scheduler.jobs.filter(job => !(job.fn && ['hudWatch', 'identityWatch', 'updateCheck'].includes(job.fn.name)));

test('reinclusion: a failing cancel while retiring leaves no HUD job of the old menu', () => {
  const boot = loadLayout('hud_escape_menu.xml'), f = launch(profile(), { boot: () => boot }); hudTree(f); f.run(2000);
  setStyle(f, 'separate'); f.run(2000);
  const h = f.harness, jobs = name => h.scheduler.jobs.filter(job => job.fn && job.fn.name === name);
  assert.equal(jobs('hudWatch').length, 1);
  assert.equal(legacyJobs(f).length, 1);
  const identity = jobs('identityWatch')[0], cancel = h.$.CancelScheduled;
  assert.ok(identity);
  let thrown = false;
  h.$.CancelScheduled = job => {
    if (job === identity && !thrown) { thrown = true; throw new Error('gone'); }
    return cancel(job);
  };
  boot.includeScripts(); boot.onload(); f.run(3000);
  assert.equal(thrown, true);
  assert.equal(jobs('hudWatch').length, 1);
  assert.equal(legacyJobs(f).length, 1);
});

test('PROP reinclusion: a retired publisher never answers, broadcasts or outlives the script', () => {
  for (const seed of seeds(4)) { const LOG = []; try {
    const r = propRng(seed);
    const boot = loadLayout('hud_escape_menu.xml', { skipScripts: ['hp_colors_v3_storage'] }); // Publisher jobs only.
    boot.includeScripts(); boot.onload();
    const h = boot.harness, hex = () => h.contextPanel.FindChildTraverse('HPColorsBarColorLowEnemyHex');
    const listeners = () => h.handlerEntries.filter(entry => entry.channel === 'ClientUI_FireOutput');
    const sent = () => h.dispatches.filter(event => event[0] === 'ClientUI_FireOutput').map(event => fromWire(JSON.parse(event[1])));
    let color = sent().at(-1).settings.side.enemy.barColorLow, epoch = sent().at(-1).epoch, from = 0;
    const retired = new Set();
    for (let step = 0; step < 24; step++) {
      const op = step === 0 ? 'edit' : ['edit', 'edit', 'ask', 'ask', 'wait', 'reinclude'][r(6)];
      LOG.push(op);
      if (op === 'edit') { color = '#' + (0x100000 + seed * 512 + step).toString(16).toUpperCase(); hex().text = color; hex().events.ontextentrysubmit(); }
      else if (op === 'ask') { // A renderer asks with no config, or with one it got before a reload.
        const request = JSON.stringify({ magic: 'HPV3_CONFIG_REQUEST', epoch: ['', epoch, ...retired][r(2 + retired.size)], revision: -1, seq: step });
        for (const entry of listeners()) entry.fn(request);
      } else if (op === 'wait') h.scheduler.runFor([10, 200, 600][r(3)]);
      else {
        // Now and then a dialog is up when the script reloads.
        const row = h.$.HPColorsV3Settings.controls.find(entry => entry.key === 'barColorLow' && entry.side === 'enemy');
        const click = id => h.contextPanel.FindChildTraverse(id).events.onactivate();
        const dialog = r(4);
        LOG[LOG.length - 1] += dialog;
        if (dialog === 1) click(row.swatchId);
        else if (dialog > 1) { click(row.conditionId); if (dialog === 3) click('HPColorsConditionSwatch'); }
        retired.add(epoch); from = sent().length;
        boot.includeScripts(); boot.onload();
        epoch = sent().at(-1).epoch;
        assert.equal(retired.has(epoch), false, 'a new epoch: ' + LOG.join(','));
        for (const name of ['Picker', 'Condition'])
          assert.equal(h.contextPanel.FindChildTraverse(`HPColors${name}Dialog`).BHasClass('Open'), false, `a dead ${name} dialog is left open: ` + LOG.join(','));
      }
      const where = 'step ' + step + ' ' + LOG.join(',');
      assert.equal(listeners().length, 1, where + ': one listener');
      assert.deepEqual(sent().slice(from).filter(config => config.epoch !== epoch).map(config => config.epoch), [], where + ': only the live epoch broadcasts');
    }
    h.scheduler.runFor(1500);
    const late = sent().slice(from);
    assert.equal(late.at(-1).epoch, epoch, LOG.join(','));
    assert.equal(late.at(-1).settings.side.enemy.barColorLow, color, 'newest edit wins: ' + LOG.join(','));
    assert.deepEqual(late.filter(config => config.epoch !== epoch), [], LOG.join(','));
    assert.equal(work(h).length, 0, 'no job left behind: ' + LOG.join(','));
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

'use strict';
// One property per claim the topbar and world timers once broke: re-inclusion after the match clock ran back, the
// computer clock running back, record expiry, renamed cards, silent duplicate sources, turning both timers off (also
// with a refused reparent), bounty team totals and the snapshot size cap.
// Seeded cases print their seed; PROP_SEED=<seed> replays one.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel, loadLayout } = require('./boot-layout');
const { setup, ring } = require('./timers-fixture');

const replay = Number(process.env.PROP_SEED) || null;
const seeds = count => replay === null ? Array.from({ length: count }, (_, i) => i + 1) : [replay];
function random(seed) { // mulberry32
  let state = seed >>> 0;
  const next = () => {
    state = state + 0x6D2B79F5 >>> 0;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  next.int = n => Math.floor(next() * n);
  return next;
}
const clockLabel = f => f.top.harness.contextPanel.FindChildTraverse('GameTime');
const pill = f => f.r.BHasClass('HPColorsV3KillBounty') ? f.r.FindChildTraverse('HPColorsV3BountyValue').text : null;
const arc = f => {
  const overlay = f.r.FindChildTraverse('HPColorsV3UltimateOverlay');
  return overlay ? overlay.style.visibility === 'visible' : false;
};
const shownRing = card => {
  const r = card.FindChildTraverse('HPColorsV3Pickup0Progress');
  if (!r || r.style.visibility !== 'visible') return false;
  for (let p = r; p; p = p.GetParent()) if (p.style.visibility === 'collapse') return false;
  return true;
};
// Messages the world bar's relay sends are dropped from here on: the bar falls silent without a last null.
function silence(f) { f.world.harness.$.DispatchEvent = () => true; f.r.FindChildTraverse('HPColorsV3Stage'); }

// Two topbar teams of six with souls, bounty on; extra(f, cards) may change the cards before the first pass.
function match(options = {}) {
  const f = setup({ noTopBoot: true });
  const ctx = f.top.harness.contextPanel;
  const teams = { friendly: new MockPanel('CitadelHudTopBarTeam', ctx, 'TeamFriendly'), enemy: new MockPanel('CitadelHudTopBarTeam', ctx, 'TeamEnemy') };
  const cards = {};
  const addSouls = (owner, text) => { const l = new MockPanel('Label', owner, 'SoulsValue'); l.text = text; };
  function card(team, n, text) {
    const owner = new MockPanel('CitadelHudTopBarPlayer', teams[team], n); owner.AddClass('UltimateUnlocked');
    const label = new MockPanel('Label', owner, 'PlayerName'); label.AddClass('PlayerName'); label.text = n;
    const holder = new MockPanel('Panel', owner, 'UltimateHolder'), ult = new MockPanel('Panel', holder, 'UltimateStatus');
    new MockPanel('Panel', ult, 'UltimateStatusBG').style.clip = 'radial(50% 50%, 0deg, 90deg)';
    addSouls(owner, text); cards[n] = { owner, label, holder, ult };
  }
  f.remote.owner.SetParent(teams.enemy); f.local.owner.SetParent(teams.friendly);
  addSouls(f.remote.owner, options.remote || '12k'); addSouls(f.local.owner, '5,000');
  for (let i = 1; i <= 5; i++) { card('enemy', 'FOE' + i, '6.0k'); card('friendly', 'ALLY' + i, '6,000'); }
  if (options.extra) options.extra(f, cards);
  f.top.includeScripts();
  f.edit('killBountyEnabled', true); f.advance(3000);
  return { f, teams, cards };
}

test('after any run of clock rewinds and topbar re-inclusions the world bar still obeys the topbar', () => {
  for (const seed of seeds(12)) {
    const rng = random(seed), m = match(), f = m.f, ops = [];
    let seconds = 301;
    const label = () => { clockLabel(f).text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); };
    for (let step = 0; step < 6; step++) {
      const op = step === 0 ? 0 : step === 1 ? 1 : rng.int(4);
      if (op === 0) { seconds = Math.max(301, seconds - 1 - rng.int(120)); label(); ops.push('rewind ' + seconds); }
      else if (op === 1) { f.top.includeScripts(); ops.push('reinclude'); }
      else if (op === 2) { seconds += 1 + rng.int(200); label(); ops.push('forward ' + seconds); }
      else ops.push('wait');
      f.advance(1000 + rng.int(9000));
    }
    f.edit('killBountyEnabled', true);
    f.advance(30000);
    const where = `seed ${seed}: ${ops.join(', ')}`;
    assert.ok(pill(f), 'bounty pill after ' + where);
    assert.ok(arc(f), 'ultimate arc after ' + where);
  }
});

test('a topbar script started afresh under surviving world bars is obeyed', () => {
  const m = match(), f = m.f;
  clockLabel(f).text = '6:00'; f.advance(6000); clockLabel(f).text = '5:01'; f.advance(6000);
  assert.ok(pill(f));
  // A recreated HUD context has a new $: nothing the old script kept survives.
  delete f.top.harness.$.HPColorsV3TimersAuthority;
  f.top.includeScripts(); f.advance(30000);
  assert.ok(pill(f), 'the pill returns under the new script');
  assert.ok(arc(f), 'the arc returns under the new script');
});

test('after the computer clock runs back the world bar keeps following the topbar', () => {
  for (const seed of seeds(6)) {
    const rng = random(seed), m = match(), f = m.f;
    let offset = 0;
    const clocks = [f.top.harness, f.h, f.menu.harness];
    for (const [h, ctx] of [[f.top.harness, f.top.context], [f.h, f.world.context], [f.menu.harness, f.menu.context]]) {
      const Base = ctx.Date;
      ctx.Date = class extends Base { static now() { return h.now - offset; } };
    }
    assert.equal(clocks.length, 3);
    f.advance(5000 + rng.int(5000));
    offset = 1000 + rng.int(3600000);
    f.advance(40000);
    const where = `seed ${seed}: clock back ${offset} ms`;
    // New readings must still reach the bar: a later match time raises the bounty, and the arc follows the card.
    const fill = () => f.r.FindChildTraverse('HPColorsV3UltimateFill').style.clip;
    const before = pill(f), filled = fill();
    f.remote.radial.style.clip = 'radial(50% 50%, 0deg, 200deg)';
    clockLabel(f).text = '20:00';
    f.advance(15000);
    assert.notEqual(before, null, 'pill before, ' + where);
    assert.notEqual(pill(f), before, 'the pill still updates, ' + where);
    assert.ok(arc(f), 'arc, ' + where);
    assert.notEqual(fill(), filled, 'the arc still updates, ' + where);
  }
});

test('after the computer clock runs back the topbar drops the old pickup timer and shows new ones', () => {
  for (const seed of seeds(6)) {
    const rng = random(seed), f = setup();
    let offset = 0;
    const TODAY = 1.8e12;                                  // a real date: times before 1970 are refused
    for (const [h, ctx] of [[f.top.harness, f.top.context], [f.h, f.world.context], [f.menu.harness, f.menu.context]]) {
      const Base = ctx.Date;
      ctx.Date = class extends Base { static now() { return TODAY + h.now - offset; } };
    }
    f.advance(9000 + rng.int(6000));
    const where = `seed ${seed}`;
    assert.ok(shownRing(f.remote.owner), 'shown before, ' + where);
    silence(f);
    offset = 60000 + rng.int(3600000);
    f.advance(1100);                                       // one progress tick; the gate would clear it after 5 s
    assert.ok(!shownRing(f.remote.owner), `a timer from the future is still shown, ${where}: clock back ${offset} ms`);
    // The same source under a new instance, as after a reload, on the new clock.
    f.advance(5000);
    const at = TODAY + f.h.now - offset;
    f.broadcast(JSON.stringify({ magic: 'HPV3_PICKUP_SNAPSHOT', source: 'after', instance: 'after', seq: 1, at,
      record: { name: 'REMOTE', mask: 1, at, progress: [{ angle: -300, rate: 0, at }, null, null, null] } }));
    f.advance(1000);
    assert.ok(shownRing(f.remote.owner), `a new timer is not shown, ${where}: clock back ${offset} ms`);
  }
});

test('a pickup timer is never shown longer than its 24 s lifetime plus one watch second', () => {
  for (const seed of seeds(10)) {
    const rng = random(seed), f = setup();
    f.advance(9000 + rng.int(6000));
    assert.ok(shownRing(f.remote.owner));
    silence(f);
    const silent = f.h.now;
    let gone = null;
    while (f.h.now - silent < 40000) { f.advance(100); if (!shownRing(f.remote.owner)) { gone = f.h.now - silent; break; } }
    assert.ok(gone !== null && gone <= 25200, `seed ${seed}: still shown ${gone} ms after the last sample`);
  }
});

test('a renamed topbar card drops the previous name\'s timer within a second', () => {
  for (const seed of seeds(12)) {
    const rng = random(seed), f = setup();
    f.advance(9000 + rng.int(6000));
    assert.ok(shownRing(f.remote.owner));
    f.remote.label.text = 'SOMEONE';
    f.advance(1100);
    assert.ok(!shownRing(f.remote.owner), `seed ${seed}: the old timer stays under the new name`);
  }
});

// Bars and cards may carry the hero name, so a reading named after the hero can be the player's before.
test('a death or a new player on the same hero ends the timer from before; the next reading shows', () => {
  for (const seed of seeds(12)) {
    const rng = random(seed), death = seed % 2 === 0, card = { REMOTE: 'Drifter', LOCAL: 'Abrams' };
    const f = setup({ heroes: card, topClass: 'HPColorsV3TimersHeroNames' }), where = `seed ${seed}, ${death ? 'death' : 'new player'}`;
    f.name.text = 'Drifter';
    f.advance(9000 + rng.int(6000));
    assert.ok(shownRing(f.remote.owner), 'shown before, ' + where);
    const send = f.world.harness.$.DispatchEvent;
    silence(f);
    if (death) { f.remote.owner.AddClass('Dead'); f.advance(1100 + rng.int(6000)); f.remote.owner.RemoveClass('Dead'); }
    else f.remote.label.text = 'NEWCOMER';
    for (let second = 0; second < 8; second++) {
      f.advance(1100);
      assert.ok(!shownRing(f.remote.owner), `the timer from before is shown, ${where}, ${second + 1} s later`);
    }
    f.world.harness.$.DispatchEvent = send;
    f.advance(7000);
    assert.ok(shownRing(f.remote.owner), 'the next reading is not shown, ' + where);
  }
});

test('a silent second source of a name stops hiding the live timer within 17 s; two live ones stay hidden', () => {
  for (const seed of seeds(8)) {
    const rng = random(seed), f = setup();
    f.advance(9000 + rng.int(6000));
    const record = () => ({ name: 'REMOTE', mask: 1, at: f.h.now, progress: [{ angle: -300, rate: 0, at: f.h.now }, null, null, null] });
    const ghost = seq => f.broadcast(JSON.stringify({ magic: 'HPV3_PICKUP_SNAPSHOT', source: 'ghost', instance: 'ghost', seq, at: f.h.now, record: record() }));
    let seq = 0;
    for (let i = 0; i < 6; i++) { ghost(++seq); f.advance(3000 + rng.int(3000)); assert.ok(!shownRing(f.remote.owner), `seed ${seed}: two live sources`); }
    ghost(++seq);
    const silent = f.h.now;
    while (f.h.now - silent < 40000 && !shownRing(f.remote.owner)) f.advance(100);
    // 12 s of silence plus one 5 s discovery pass.
    assert.ok(f.h.now - silent <= 17100, `seed ${seed}: live timer hidden ${f.h.now - silent} ms after the other source fell silent`);
  }
});

const tree = panel => [panel.id, ...panel.Children().map(tree)];
for (const order of [['pickupTimersEnabled', 'ultimateTimerEnabled'], ['ultimateTimerEnabled', 'pickupTimersEnabled']]) {
  test(`turning off ${order.join(' then ')} restores the stock card, also after refused reparents`, () => {
    for (const seed of seeds(8)) {
      const rng = random(seed), f = setup({ noTopBoot: true });
      const stock = JSON.stringify(tree(f.remote.holder));
      f.top.includeScripts();
      f.advance(9000 + rng.int(6000));
      assert.ok(f.remote.ult.GetParent() !== f.remote.holder, 'wrapped');
      let refuse = rng.int(4);
      const move = f.remote.ult.SetParent.bind(f.remote.ult);
      f.remote.ult.SetParent = parent => { if (refuse > 0 && parent === f.remote.holder) { refuse--; throw new Error('refused'); } return move(parent); };
      const refused = refuse;
      f.edit(order[0], false); f.advance(rng.int(3000)); f.edit(order[1], false);
      f.advance(30000);
      const where = `seed ${seed}, ${refused} refusals`;
      assert.equal(JSON.stringify(tree(f.remote.holder)), stock, where);
      assert.equal(f.remote.cooldown.style.horizontalAlign, 'right', where);
    }
  });
}

test('every card counts toward its team, with or without an ultimate icon', () => {
  const full = match(), want = pill(full.f);
  assert.ok(want, 'the full match shows a pill');
  for (const seed of seeds(6)) {
    const rng = random(seed), name = (rng() < 0.5 ? 'ALLY' : 'FOE') + (1 + rng.int(5));
    const without = match({ extra: (f, cards) => cards[name].ult.SetParent(cards[name].owner.GetParent()) });
    assert.equal(pill(without.f), want, `seed ${seed}: ${name} without UltimateStatus`);
  }
});

test('the world accepts the largest snapshot the topbar publishes', () => {
  const long = n => (n + '-').padEnd(256, 'X');
  const f = setup({ noTopBoot: true, topClass: 'HPColorsV3TimersHeroNames', heroes: { REMOTE: long('HERO0') } });
  const ctx = f.top.harness.contextPanel;
  const teams = [0, 1].map(i => new MockPanel('CitadelHudTopBarTeam', ctx, 'Team' + i));
  f.remote.owner.SetParent(teams[1]); f.local.owner.SetParent(teams[0]);
  f.remote.label.text = long('REMOTE'); f.name.text = long('REMOTE');
  new MockPanel('Label', f.remote.owner, 'SoulsValue').text = '12k';
  new MockPanel('Label', f.local.owner, 'SoulsValue').text = '5,000';
  for (let i = 1; i < 11; i++) {
    const owner = new MockPanel('CitadelHudTopBarPlayer', teams[i % 2], 'p' + i); owner.AddClass('UltimateUnlocked');
    const label = new MockPanel('Label', owner, 'PlayerName'); label.AddClass('PlayerName'); label.text = long('P' + i);
    const hero = new MockPanel('Label', owner, ''); hero.AddClass('HeroName'); hero.text = long('HERO' + i);
    new MockPanel('Panel', new MockPanel('Panel', owner, 'UltimateHolder'), 'UltimateStatus');
    new MockPanel('Label', owner, 'SoulsValue').text = '6,000';
  }
  f.top.includeScripts(); f.edit('killBountyEnabled', true); f.advance(12000);
  const sent = f.traffic.filter(m => m.magic === 'HPV3_BOUNTY_SNAPSHOT').at(-1);
  assert.equal(sent.players.length, 11);
  assert.ok(JSON.stringify(sent).length > 4096, 'the case is larger than the old cap');
  assert.ok(pill(f), 'pill from the largest snapshot');
});

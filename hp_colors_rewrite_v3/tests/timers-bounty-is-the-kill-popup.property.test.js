'use strict';
// Ticket 50: over random matches the pill on an enemy bar is what the server would pay YOUR solo kill now, or nothing.
// The expected value is the same independent port of the server.dll 6839 payout that kill-bounty.test.js checks against
// captured server logs; the map gate, the team-label clamp, the label lag and the first-kill rule are ticket 50's.
// Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { setup, evidence } = require('./timers-fixture');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }

// server.dll 6839: RemapValClamped base (rva 9f2b50), solo scaling (a05ab0) and comeback (a0ff20).
const F = Math.fround;
function serverPayout(seconds, victim, victimTeam, killerTeam, killers) {
  const B = Math.trunc(F(F(Math.min(Math.max(F(F(seconds) / F(2400)), 0), 1) * F(2000)) + F(200)));
  const S = Math.ceil(F(B * F(1.25)));
  let teamMult = 1, diffMult = 1, winning = false;
  if (killerTeam && victimTeam > killerTeam && victimTeam - killerTeam > 1500) teamMult = F(F(F(2.268) * F(F(F(victimTeam) / F(killerTeam)) - 1)) + 1);
  const avg = Math.trunc(killerTeam / Math.max(1, killers));
  if (avg && victim > avg && avg > 1250) { winning = victimTeam < killerTeam; diffMult = F(F(F(2.484) * F(F(F(victim) / F(avg)) - 1)) + 1); }
  let mult = F(diffMult * teamMult);
  const cap = Math.floor(seconds / 60) >= 8 ? 7 : 5, capped = mult > cap;
  if (capped) mult = cap;
  if (mult > 1 && !winning && !capped) mult = F(mult + F(0.15));
  const N = Math.trunc(F(F(Math.trunc(F(S * mult)) - S) * F(0.4)));
  return { S, K: Math.trunc(F(F(0.3) * N)) };
}
const comma = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const clockText = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
// A card shows exact souls or one decimal of thousands.
function soulsText(r) {
  if (r(2)) { const value = 600 + r(59000); return { value, text: comma(value) }; }
  const tenths = 6 + r(590);
  return { value: tenths * 100, text: (tenths / 10).toFixed(1) + 'k' };
}

function bountyMatch(r) {
  const f = setup({ noTopBoot: true }), ctx = f.top.harness.contextPanel;
  const teams = { ours: new MockPanel('CitadelHudTopBarTeam', ctx, 'TeamFriendly'), theirs: new MockPanel('CitadelHudTopBarTeam', ctx, 'TeamEnemy') };
  const cards = [];
  const add = (team, name, owner) => {
    const souls = new MockPanel('Label', owner, 'SoulsValue'); souls.AddClass('SoulsValue');
    cards.push({ team, name, owner, label: souls, souls: 0 });
  };
  f.remote.owner.SetParent(teams.theirs); f.local.owner.SetParent(teams.ours);
  add('theirs', 'REMOTE', f.remote.owner); add('ours', 'LOCAL', f.local.owner);
  const size = 1 + r(6);
  for (let i = 1; i < size; i++) for (const [team, prefix] of [['theirs', 'FOE'], ['ours', 'ALLY']]) {
    const owner = new MockPanel('CitadelHudTopBarPlayer', teams[team], prefix + i);
    const name = new MockPanel('Label', owner, 'PlayerName'); name.AddClass('PlayerName'); name.text = prefix + i;
    const ult = new MockPanel('Panel', new MockPanel('Panel', owner, 'UltimateHolder'), 'UltimateStatus');
    new MockPanel('Panel', ult, 'UltimateStatusBG').style.clip = 'radial(50% 50%, 0deg, 90deg)';
    add(team, prefix + i, owner);
  }
  f.top.includeScripts(); f.edit('killBountyEnabled', true);
  const label = id => ctx.FindChildTraverse(id).FindChildrenWithClassTraverse('ScoreLabel')[0];
  return { f, ctx, teams, cards, clock: ctx.FindChildTraverse('GameTime'), kills: ctx.FindChildrenWithClassTraverse('FriendlyKills')[0],
    score: { ours: label('TeamScoreFriendly'), theirs: label('TeamScoreEnemy') } };
}

test('PROP kill bounty: the pill equals your solo-kill popup, and hides whenever the match gives no answer', () => {
  const seen = { shown: 0, hidden: 0, first: 0, later: 0, rewound: 0, testing: 0 };
  for (const seed of seeds(14)) { const LOG = [];
    try {
      const r = propRng(seed), m = bountyMatch(r), f = m.f, classes = f.top.harness.root;
      let seconds = 30 + r(400), enemyDied = false, third = null;
      if (seed % 2 === 0) { classes.RemoveClass('isDefaultMap'); classes.AddClass('connectedToHeroTesting'); } // Testing Tools has no map class
      const teamLabel = {}; // value and half its last unit, or null when unreadable
      const setSouls = card => { const next = soulsText(r); card.souls = next.value; card.label.text = next.text; card.readable = true; };
      const setScore = team => {
        const sum = m.cards.filter(c => c.team === team).reduce((total, c) => total + c.souls, 0), mode = r(4);
        if (mode === 0) { teamLabel[team] = null; m.score[team].text = '{s:team_networth}'; return; }
        const thousands = Math.max(0, Math.round(sum / 1000) + (mode === 1 ? r(9) - 4 : 0));
        teamLabel[team] = { value: thousands * 1000, tol: 500 }; m.score[team].text = thousands + 'k';
      };
      m.cards.forEach(setSouls); setScore('ours'); setScore('theirs');
      let kills = 0; m.kills.text = '0'; m.clock.text = clockText(seconds);
      const expected = () => {
        const has = name => classes.BHasClass(name);
        if (!(has('isDefaultMap') || has('connectedToHeroTesting')) || ['connectedToTutorial', 'connectedToHideout', 'gamemode_streetbrawl'].some(has)) return null;
        if (m.clock.text === '--:--' || third || m.cards.some(c => !c.readable)) return null;
        const side = team => {
          const own = m.cards.filter(c => c.team === team), sum = own.reduce((total, c) => total + c.souls, 0), shownLabel = teamLabel[team];
          return { count: own.length, total: shownLabel ? Math.max(shownLabel.value - shownLabel.tol, Math.min(shownLabel.value + shownLabel.tol, sum)) : sum };
        };
        const theirs = side('theirs'), ours = side('ours'), victim = m.cards[0].souls, self = m.cards[1].souls;
        const pay = serverPayout(seconds + 1, victim, theirs.total, ours.total, ours.count); // the clock label trails by a second
        const redirected = self > Math.trunc(theirs.total / theirs.count) ? Math.min(pay.K, Math.trunc(F(F(pay.K) * F(0.7)))) : 0;
        const first = kills === 0 && !enemyDied;
        seen[first ? 'first' : 'later']++;
        if (has('connectedToHeroTesting')) seen.testing++;
        return pay.S + (first ? 125 : 0) + pay.K - redirected;
      };
      for (let step = 0; step < 22; step++) {
        const op = r(12);
        if (op === 0) { const card = m.cards[r(m.cards.length)]; setSouls(card); setScore(card.team); LOG.push(card.name + ' ' + card.label.text + ' teams ' + m.score.ours.text + '/' + m.score.theirs.text); }
        else if (op === 1) { kills = r(3); m.kills.text = String(kills); LOG.push('kills ' + kills); }
        else if (op === 2) { // an enemy (or one of ours) is seen Dead, then respawns
          const card = m.cards[r(m.cards.length)]; card.owner.AddClass('Dead'); LOG.push('dead ' + card.name); f.advance(2100); card.owner.RemoveClass('Dead');
          if (card.team === 'theirs' && m.sampled) enemyDied = true; }
        else if (op === 3 && seconds > 60 && r(2)) { seconds = 5 + r(40); m.clock.text = clockText(seconds); enemyDied = false; kills = 0; m.kills.text = '0'; seen.rewound++; LOG.push('new match at ' + m.clock.text); f.advance(6000); }
        else if (op === 4) { const name = ['isDefaultMap', 'connectedToHeroTesting', 'connectedToHeroTesting', 'connectedToTutorial', 'connectedToHideout', 'gamemode_streetbrawl'][r(6)];
          if (classes.BHasClass(name)) classes.RemoveClass(name); else classes.AddClass(name); LOG.push(name + ' ' + classes.BHasClass(name)); }
        else if (op === 5 && r(2)) { const card = m.cards[r(m.cards.length)]; if (card.readable) { card.readable = false; card.label.text = '{s:gold}'; } else setSouls(card); LOG.push(card.name + ' ' + card.label.text); }
        else if (op === 6 && r(3) === 0) { if (third) { third.owner.DeleteAsync(0); third.team.DeleteAsync(0); third = null; LOG.push('third team gone'); }
          else { const team = new MockPanel('CitadelHudTopBarTeam', m.ctx, 'TeamOther'), owner = new MockPanel('CitadelHudTopBarPlayer', team, 'EXTRA');
            const name = new MockPanel('Label', owner, 'PlayerName'); name.AddClass('PlayerName'); name.text = 'EXTRA'; const souls = new MockPanel('Label', owner, 'SoulsValue'); souls.AddClass('SoulsValue'); souls.text = '1,000';
            new MockPanel('Panel', new MockPanel('Panel', owner, 'UltimateHolder'), 'UltimateStatus'); third = { team, owner }; LOG.push('third team'); } f.advance(6000); }
        else { seconds += 1 + r(300); m.clock.text = r(12) === 0 ? '--:--' : clockText(seconds); LOG.push('clock ' + m.clock.text); }
        // Blocking classes come and go, so most steps can still show a pill.
        if (r(2) === 0) for (const name of ['connectedToTutorial', 'connectedToHideout', 'gamemode_streetbrawl']) classes.RemoveClass(name);
        if (r(5) === 0 && !classes.BHasClass('isDefaultMap') && !classes.BHasClass('connectedToHeroTesting')) classes.AddClass('isDefaultMap');
        // Which world bar we look at: the enemy, one of ours, or a name the topbar does not have.
        const target = r(6) === 0 ? ['LOCAL', 'NOBODY'][r(2)] : 'REMOTE';
        f.name.text = target; f.h.root.classes = ['CLASS_PLAYER', 'enemy'];
        f.advance(6100);
        const where = `seed ${seed} step ${step} ${target}: ${LOG.slice(-8).join(' ; ')}`;
        const value = expected();
        m.sampled = value !== null || m.sampled; // a Dead card counts once the topbar could read the match
        const visible = f.r.BHasClass('HPColorsV3KillBounty');
        if (target !== 'REMOTE' || value === null) { seen.hidden++; assert.equal(visible, false, where + ': no pill'); }
        else { seen.shown++; assert.equal(visible, true, where + ': pill'); assert.equal(f.r.FindChildTraverse('HPColorsV3BountyValue').text, comma(value), where); }
        for (const message of f.traffic.filter(message => message.magic === 'HPV3_BOUNTY_SNAPSHOT'))
          assert.ok(!message.players.some(player => player[0] === 'LOCAL'), where + ': the local card is never published');
      }
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); }
    finally { evidence.length = 0; }
  }
  if (!process.env.PROP_SEED) assert.ok(Object.values(seen).every(count => count > 8), JSON.stringify(seen));
});

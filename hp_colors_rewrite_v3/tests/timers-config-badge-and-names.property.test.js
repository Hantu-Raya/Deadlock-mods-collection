'use strict';
// Three timer properties on the shared timers fixture. Run from hp_colors_rewrite_v3/tests/.
//
// Rule retired-epoch-never-applies, for both config consumers (world renderer and topbar timers). The model is the
// protocol: a consumer takes a higher revision of its publisher, its current revision once after (re)starting, or a
// publisher it has never left; every publisher it has left stays refused, however many came after it.
//
// Rule release-restores-native for the ultimate accessories: the badge backing and the adopted kill-streak flame take the
// chosen size (size / 20) only while the mod and its ultimate timer are both on; otherwise they keep the game's own
// scale, whatever was toggled, resized or reloaded before. Run from hp_colors_rewrite_v3/tests/.
//
// Ticket 39 and the name rule: a world bar shows a topbar card's ultimate only when its title is a name that exactly one
// card shows (the local card included) and that card is not yours. Cards answer to their player name, and to their hero
// name only when the topbar root opts in with HPColorsV3TimersHeroNames. Every card has its own angle, so the angle on
// the world bar says which card was matched. Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel, latestPublishedConfig, toWire } = require('./boot-layout');
const { setup, evidence } = require('./timers-fixture');
const { seeds, propRng } = require('./property-fixture');
const GATE = 'HPV3_PICKUP_SCAN_GATE';

function consumer(authority) {
  const s = { epoch: authority.epoch, revision: authority.revision, configured: authority.epoch !== '', retired: new Set() };
  return {
    s,
    restart() { s.configured = false; },
    accept(epoch, revision) {
      const ok = epoch === s.epoch ? revision > s.revision || !s.configured && revision === s.revision : !s.retired.has(epoch);
      if (!ok) return false;
      if (s.epoch && epoch !== s.epoch) s.retired.add(s.epoch);
      s.epoch = epoch; s.revision = revision; s.configured = true;
      return true;
    },
  };
}

test('PROP config epochs: after any history of publishers and restarts, neither consumer applies a retired one', () => {
  for (const seed of seeds(3)) { const LOG = [];
    try {
      const r = propRng(seed), f = setup({ dropTopConfig: () => true });
      const base = latestPublishedConfig(f.menu.harness);
      f.menu.harness.handlerEntries.length = 0; // Only this test publishes from here on.
      const applied = () => f.h.$.HPColorsV3Renderer.status, renderer = () => f.h.$.HPColorsV3RendererAuthority, topbar = () => f.top.harness.$.HPColorsV3TimersAuthority;
      const world = consumer(renderer()), top = consumer(topbar());
      const known = [base.epoch];
      let refused = 0, accepted = 0, oldest = 0, malformed = 0, painted = null;
      const fill = () => f.r.FindChildTraverse('unit_healthbar_lagging');
      for (let step = 0; step < 220; step++) {
        const where = () => `seed ${seed} step ${step}: ${LOG.slice(-6).join(' ; ')}`;
        if (r(40) === 0) { LOG.push('restart world'); f.world.includeScripts(); world.restart(); painted = null; }
        if (r(40) === 0) { LOG.push('restart topbar'); f.top.includeScripts(); top.restart(); }
        // Mostly fresh publishers, then replays of anything seen, the oldest included.
        const fresh = known.length < 50 && r(2) === 0;
        const epoch = fresh ? `publisher-${known.length}` : r(4) === 0 ? known[r(Math.min(3, known.length))] : r(3) === 0 ? world.s.epoch : known[r(known.length)];
        if (fresh) known.push(epoch);
        const revision = [0, 0, 1, 2, world.s.revision, world.s.revision + 1, Math.max(0, world.s.revision - 1), 1 + r(1000)][r(8)];
        // Every message paints the 70% sample bar its own colour, so the bar shows which message was applied.
        const marker = '#' + (0x100000 + step * 4099).toString(16).toUpperCase();
        const enemy = { ...base.settings.side.enemy, barColorEnabled: true, barColorMode: 'fixed', barColorTeamHigh: false, barColorHigh: marker, pulseEnabled: false };
        const envelope = { ...base, epoch, revision, settings: { ...base.settings, side: { ...base.settings.side, enemy } } };
        // Now and then a malformed envelope, which neither consumer may take whatever its publisher.
        const broken = r(8) ? null : [{ epoch: '' }, { epoch: 'e'.repeat(129) }, { revision: -1 }, { revision: 1.5 }, { revision: '3' },
          { revision: Number.MAX_SAFE_INTEGER + 2 }, { magic: 'HP_COLORS_V3_CONFIGX' }, { pad: 'x'.repeat(64000) }][r(8)];
        const raw = toWire(JSON.stringify({ ...envelope, ...broken }));
        LOG.push(epoch + '@' + revision + (broken ? ' broken ' + Object.keys(broken) : ''));
        if (broken) malformed++;
        const gates = () => f.traffic.filter(message => message.magic === GATE).length;
        const before = gates(), wasRetired = world.s.retired.has(epoch) || top.s.retired.has(epoch);
        const takeWorld = !broken && world.accept(epoch, revision), takeTop = !broken && top.accept(epoch, revision);
        for (const harness of [f.world.harness, f.top.harness]) for (const entry of [...harness.handlerEntries]) if (entry.channel === 'ClientUI_FireOutput') entry.fn(raw);
        assert.equal(gates() > before, takeTop, where() + ': the topbar restarts discovery exactly when it applies');
        if (takeWorld) painted = marker;
        f.advance(150);
        if (painted) assert.equal(fill().style.washColor, painted, where() + ': the bar shows the last applied config');
        assert.deepEqual([renderer().epoch, renderer().revision], [world.s.epoch, world.s.revision], where() + ': world renderer authority');
        if (takeWorld) assert.deepEqual([applied().epoch, applied().revision], [epoch, revision], where() + ': the renderer applies it');
        else if (!world.s.configured) assert.equal(applied().epoch, '', where() + ': a restarted renderer applied a refused config');
        assert.deepEqual([topbar().epoch, topbar().revision], [top.s.epoch, top.s.revision], where() + ': topbar authority');
        if (wasRetired) refused++;
        if (takeWorld) accepted++;
        if (world.s.retired.size > 32 && epoch === base.epoch) oldest++;
      }
      assert.ok(world.s.retired.size > 32 && refused > 30 && accepted > 30 && oldest > 0 && malformed > 15, `seed ${seed}: ${world.s.retired.size} retired, ${refused} refused, ${accepted} applied, ${oldest} oldest replays, ${malformed} malformed`);
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); }
    finally { evidence.length = 0; }
  }
});


test('PROP ultimate size: flame and badge scale follow the size only while the ultimate timer is on', () => {
  for (const seed of seeds(5)) { const LOG = [];
    try {
      const r = propRng(seed), f = setup();
      // The game's own scales, set by the fixture before any script ran.
      const native = { flame: '0.75', badge: '0.85' };
      const chosen = { enabled: true, ultimateTimerEnabled: true, ultSize: 20 };
      let on = 0, off = 0;
      for (let step = 0; step < 18; step++) {
        const op = r(7);
        if (op <= 1) { const key = op ? 'ultimateTimerEnabled' : r(3) ? 'ultimateTimerEnabled' : 'enabled'; chosen[key] = !chosen[key]; LOG.push(key + ' ' + chosen[key]); f.edit(key, chosen[key]); }
        else if (op === 2 && chosen.ultimateTimerEnabled) { chosen.ultSize = 8 + r(33); LOG.push('size ' + chosen.ultSize); f.edit('ultSize', chosen.ultSize); } // the menu locks the row while the timer is off
        else if (op === 3) { LOG.push('ally/enemy'); f.h.root.classes = f.h.root.classes.includes('enemy') ? ['CLASS_PLAYER', 'friend'] : ['CLASS_PLAYER', 'enemy']; }
        else if (op === 4) { LOG.push('reload world'); f.world.includeScripts(); f.broadcast(f.traffic.filter(m => m.magic === 'HP_COLORS_V3_CONFIG').map(m => JSON.stringify(m)).at(-1)); }
        else if (op === 5) { LOG.push('enemy bar colour'); f.edit('barColorEnabled', r(2) === 1); }
        f.advance(1500);
        const where = `seed ${seed} step ${step}: ${LOG.slice(-8).join(' ; ')}`;
        const scale = chosen.enabled && chosen.ultimateTimerEnabled ? String(chosen.ultSize / 20) : null;
        if (scale === null) off++; else on++;
        assert.equal(f.flame.style.preTransformScale2d, scale === null ? native.flame : scale, where + ': flame');
        assert.equal(f.bg.style.preTransformScale2d, scale === null ? native.badge : scale, where + ': badge');
      }
      assert.ok(on > 2 && off > 2, `seed ${seed}: ${on} on, ${off} off`);
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); }
    finally { evidence.length = 0; }
  }
});

const NAMES = ['Drifter', 'Abrams', 'Seven', 'Paige', 'Vyper', 'Lash', 'Bebop', 'Mina', 'Haze', 'Kelvin', 'Wraith', 'Yamato', 'Pocket', 'Ivy'];
const shout = name => name.trim().toUpperCase();

test('PROP name matching: the world bar takes the one card its title names, never a shared or your own name', () => {
  const seen = { byPlayer: 0, byHero: 0, none: 0, yours: 0 };
  for (const seed of seeds(8)) { const LOG = [];
    try {
      const r = propRng(seed), optIn = seed % 4 !== 0;
      const f = setup({ heroes: { REMOTE: 'Drifter', LOCAL: 'Abrams' }, topClass: optIn ? 'HPColorsV3TimersHeroNames' : undefined });
      const top = f.top.harness.contextPanel;
      const hero = owner => owner.FindChildrenWithClassTraverse('HeroName')[0];
      const cards = [f.remote, f.local].map((card, i) => ({ player: card.label, hero: hero(card.owner), radial: card.radial, local: i === 1, angle: 40 + i * 40 }));
      for (let i = 2; i < 6; i++) {
        const owner = new MockPanel('CitadelHudTopBarPlayer', top, 'CARD' + i); owner.AddClass('UltimateUnlocked');
        const player = new MockPanel('Label', owner, 'PlayerName'); player.AddClass('PlayerName');
        const title = new MockPanel('Label', owner, 'HeroName'); title.AddClass('HeroName');
        const ult = new MockPanel('Panel', new MockPanel('Panel', owner, 'UltimateHolder'), 'UltimateStatus'), radial = new MockPanel('Panel', ult, 'UltimateStatusBG');
        cards.push({ player, hero: title, radial, local: false, angle: 40 + i * 40 });
      }
      for (const card of cards) card.radial.style.clip = `radial(50% 50%, 0deg, ${card.angle}deg)`;
      const pick = () => { const name = NAMES[r(NAMES.length)]; return r(3) === 0 ? ` ${name.toUpperCase()} ` : name; };
      for (let round = 0; round < 6; round++) {
        // Names drawn from a small pool, so players, heroes and your own card often collide.
        for (const card of cards) if (round === 0 || r(3) === 0) { card.player.text = pick(); card.hero.text = pick(); }
        const holders = name => cards.filter(card => shout(card.player.text) === name || optIn && shout(card.hero.text) === name);
        for (let look = 0; look < 3; look++) {
          const aimed = cards[r(cards.length)];
          f.name.text = r(4) ? (r(2) ? aimed.hero.text : aimed.player.text) : pick();
          f.advance(6500);
          const title = shout(f.name.text), own = holders(title);
          const match = own.length === 1 && !own[0].local ? own[0] : null;
          LOG.push(`title ${title}: cards ${cards.map(card => shout(card.player.text) + '/' + shout(card.hero.text)).join(',')}`);
          const overlay = f.r.FindChildTraverse('HPColorsV3UltimateOverlay'), fill = f.r.FindChildTraverse('HPColorsV3UltimateFill');
          const where = `seed ${seed} round ${round} optIn ${optIn}: ${LOG.at(-1)}`;
          // The world bar's own pickup restyle skips a bar it knows as yours, by either name.
          assert.equal(!!f.border.style.washColor, !(own.length === 1 && own[0].local), where + ': pickup restyle');
          if (own.length === 1 && own[0].local) seen.yours++;
          const showing = !!overlay && overlay.style.visibility !== 'collapse';
          assert.equal(showing, !!match, where + ': progress');
          if (!match) { seen.none++; continue; }
          assert.equal(fill.style.clip, `radial(50% 50%, 0deg, ${match.angle}deg)`, where + ': the matched card');
          seen[shout(match.player.text) === title ? 'byPlayer' : 'byHero']++;
        }
      }
    } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 1500), { cause: error }); }
    finally { evidence.length = 0; }
  }
  if (!process.env.PROP_SEED) assert.ok(seen.byPlayer > 10 && seen.byHero > 10 && seen.none > 20 && seen.yours > 5, JSON.stringify(seen));
});

'use strict';
// Shared parts of the renderer property suites: seeds, a menu-less publisher, random settings and native facts.
// A failure prints its seed; PROP_SEED=<seed> replays it.
const { MockPanel, latestPublishedConfig } = require('./boot-layout');
const { network, mountMenu, fixture, engineStamina, enginePickups } = require('./renderer-fixture');

const replay = process.env.PROP_SEED ? Number(process.env.PROP_SEED) : null;
function seeded(count, run) {
  for (let seed = replay === null ? 1 : replay; seed <= (replay === null ? count : replay); seed++) {
    let state = seed >>> 0;
    const rng = () => { // mulberry32
      state = state + 0x6D2B79F5 >>> 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    rng.int = n => Math.floor(rng() * n); rng.pick = list => list[rng.int(list.length)]; rng.chance = p => rng() < p;
    try { run(rng, seed); } catch (error) { error.message = `seed ${seed} (PROP_SEED=${seed}): ${error.message}`; throw error; }
  }
}

// change(rng, settings, control, side): one row changed to a random value; an invalid combination keeps the old settings.
const changeWith = validate => function change(rng, settings, control, side) {
  const next = structuredClone(settings), values = control.side === 'shared' ? next.shared : next.side[side];
  if (!(control.key in values)) return settings; // an enemy-only row
  if (control.type === 'boolean') values[control.key] = rng.chance(0.55);
  else if (control.type === 'enum') values[control.key] = rng.pick(control.options).value;
  else if (control.type === 'color') values[control.key] = '#' + rng.int(0x1000000).toString(16).padStart(6, '0').toUpperCase();
  else if (control.type === 'number') {
    const [low, high] = control.bounds, random = low + rng.int(Math.round((high - low) / control.step) + 1) * control.step;
    values[control.key] = Math.round((rng.chance(0.2) ? control.default : random) * 1000) / 1000;
  }
  return validate(next) ? next : settings;
};

// A booted menu and its config: publish() delivers any settings to every bar on the network; `stock` is a bar with the
// mod off, so computed() on it is what the game itself shows.
function publisher() {
  const net = network(), menu = mountMenu(net), config = latestPublishedConfig(menu.harness);
  const controls = menu.harness.$.HPColorsV3Settings.controls;
  let revision = config.revision;
  const publish = (settings, showBounds) => net.broadcast(JSON.stringify({ ...config, revision: ++revision, settings, showBounds }));
  const stockNet = network(), stock = fixture({ network: stockNet, classes: [] });
  stockNet.broadcast(JSON.stringify({ ...config, settings: { ...config.settings, shared: { ...config.settings.shared, enabled: false } } }));
  const change = changeWith(menu.harness.$.HPColorsV3Settings.validate);
  return { net, menu, config, controls, publish, stock, change };
}

const OBJECTIVES = ['building', 'CLASS_DESTROYABLE_BUILDING', 'boss_tier1', 'boss_tier2', 'boss_tier3', 'boss_barracks', 'barracks', 'neutral_vault'];
const BOSSES = [...OBJECTIVES, 'midboss'];
const NPCS = ['creature', 'minion', 'CLASS_TROOPER', 'CLASS_TROOPER_BOSS', 'neutral_weak', 'neutral_normal', 'neutral_strong', 'midboss'];
const NEUTRALS = ['neutral_weak', 'neutral_normal', 'neutral_strong', 'neutral_vault'];
const EMPTY_MARKS = ['PipEmpty', 'StaminaRecentlyUsed', 'StaminaRecentlyDepleted'];
// Random settings: the defaults with some rows changed; `often` rows change more.
function randomSettings(rng, { config, controls, change }, often) {
  let settings = structuredClone(config.settings);
  for (const control of controls) {
    if (control.key === 'enabled') continue;
    for (const side of control.side === 'shared' ? ['enemy'] : ['enemy', 'ally'])
      if (rng.chance(often.includes(control.key) ? 0.5 : 0.08)) settings = change(rng, settings, control, side);
  }
  settings.shared.enabled = !rng.chance(0.05);
  // Unit gates open often enough that unit bars are painted.
  settings.shared.neutralEnabled = rng.chance(0.6);
  for (const unit of ['neutral', 'objective']) settings.shared[unit + 'HpTextMode'] = rng.chance(0.6) ? 'always' : 'default';
  for (const side of ['enemy', 'ally']) {
    const rows = settings.side[side];
    rows.objectiveEnabled = rng.chance(0.6); rows.pulseEnabled = rng.chance(0.6);
    if (rng.chance(0.5)) rows.pulseThreshold = 100;
  }
  return settings;
}
// Native facts. Percentages end in .5 or .9 so a threshold is never hit by float dust.
function randomClasses(rng) {
  const kind = rng.chance(0.5) ? ['player'] : rng.pick([['CLASS_PLAYER'], [rng.pick(OBJECTIVES)], [rng.pick(OBJECTIVES)], [rng.pick(OBJECTIVES)], [rng.pick(NPCS)],
    ['team_neutral', rng.pick(NEUTRALS)], ['team_neutral', rng.pick(OBJECTIVES)], ['player', rng.pick([...BOSSES, 'creature', 'team_neutral'])], []]);
  const relation = rng.chance(0.85) ? rng.pick([['enemy'], ['friend']]) : rng.pick([[], ['enemy', 'friend']]);
  const extra = [['team1', 0.3], ['team2', 0.3], ['spectating', 0.15], ['LocalPlayer', 0.05], ['health_critical', 0.5], ['ShowHealthValue', 0.3],
    ['ShowAllyHealthValue', 0.3], ['active_damage', 0.3], ['active_damage_by_local_player', 0.2], ['HideName', 0.1], ['beingSpectatedInEye', 0.1], ['unkillable', 0.1]]
    .filter(([, p]) => rng.chance(p)).map(([name]) => name);
  return [...kind, ...relation, ...extra];
}
function randomFacts(rng) {
  // [left, right, hidden]: a shield or armor layer, sometimes collapsed by the game.
  const layer = () => rng.chance(0.3) ? [rng.int(60), 40 + rng.int(61), rng.chance(0.2)] : null;
  return {
    classes: randomClasses(rng), criticalState: rng.chance(0.7),
    health: Math.min(99.9, rng.pick([rng.int(100), 20 + rng.int(10), 60 + rng.int(10)]) + rng.pick([0.5, 0.9])),
    padded: rng.chance(0.5), shield: layer(), armor: layer(), canvas: rng.pick([[200, 210], [200, 210], [320, 300], [260, 210]]),
    level: rng.pick([0, 5, 11, 19, 27, 34, 35, 40]),
    pips: Array.from({ length: 4 }, () => ({ pip: EMPTY_MARKS.filter(() => rng.chance(0.2)), icon: EMPTY_MARKS.filter(() => rng.chance(0.15)) })),
  };
}
function addClasses(panel, list) { panel.classes = []; list.forEach(name => panel.AddClass(name)); }
function applyFacts(fx, facts) {
  fx.h.root.classes = [...facts.classes]; fx.root.RemoveClass('ShowCriticalState');
  if (facts.criticalState) fx.root.AddClass('ShowCriticalState');
  const p = facts.health;
  fx.fill.style.clip = facts.padded ? `rect( 0.0%, ${p}%, 100.0%, 0.0%) ` : `rect(0%, ${p}%, 100%, 0%)`;
  for (const name of ['shield', 'armor']) {
    const span = facts[name];
    fx[name].SetHasClass('HasHealth', !!span);
    fx[name].visible = true; fx[name].style.visibility = '';
    if (span) fx[name].style.clip = `rect(0%, ${span[1]}%, 100%, ${span[0]}%)`;
    // The game hides a layer by inline collapse or by the panel's visible flag.
    if (span && span[2]) { if (span[0] % 2) fx[name].visible = false; else fx[name].style.visibility = 'collapse'; }
  }
  fx.parts.levelLabel.text = String(facts.level);
  if (fx.parts.stamina) {
    fx.parts.stamina.AddClass('StaminaRecentlyUsed');
    fx.parts.staminaPips.forEach(({ pip, icon }, i) => {
      addClasses(pip, ['StaminaPip', ...facts.pips[i].pip]); addClasses(icon, ['StaminaPipIcon', ...facts.pips[i].icon]);
    });
  }
}
function engine(parts, h) {
  engineStamina(parts, h); enginePickups(parts, h);
  parts.effects = h.contextPanel.FindChild('HPColorsV3Stage').FindChild('StatusEffects');
  parts.engineLines = [1, 2, 3, 4].map(i => {
    const line = new MockPanel('Panel', parts.lines, 'EngineLine' + i); line.AddClass(i % 4 ? 'line_small' : 'line_large'); return line;
  });
  parts.otherLine = new MockPanel('Panel', parts.lines, 'EngineOther'); parts.otherLine.style.washColor = '#654321';
}


module.exports = { replay, seeded, publisher, changeWith, randomSettings, randomClasses, randomFacts, applyFacts, addClasses, engine, OBJECTIVES, BOSSES, NPCS, NEUTRALS };

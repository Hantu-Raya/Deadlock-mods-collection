'use strict';
// A world bar and the menu preview given the same settings and the same native parts hand the plan the same Facts, except
// where DIFFERENCES says otherwise (0b85262e: the preview had forgotten the status effects). Run from hp_colors_rewrite_v3/tests/.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { fixture } = require('./renderer-fixture');
const { MockPanel } = require('./boot-layout');
const { booted } = require('./preview-fixture');
const { seeds, random } = require('./seeded');
const { publisher, randomSettings } = require('./renderer-property');
const { enableCanvasWindow } = require('../tools/stage-scripts');

const WINDOW = enableCanvasWindow(fs.readFileSync(path.join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8'));
const windowed = (name, source) => name.endsWith('hp_colors_v3_renderer.js') ? WINDOW : source;

const PICKUPS = [['Gun', 'gunpower_pickup'], ['Movement', 'movement_pickup'], ['Spirit', 'casting_pickup'], ['Survival', 'survival_pickup']];
const SAMPLE_TIMERS = { pickupAllowed: true, ultimateAngle: 180, bounty: 1250 };
// Not Facts of this list: each tree's own measurements, and who the bar is.
const MEASURED = ['signature', 'geometry', 'row', 'laid', 'fraction', 'fillCoverage'];
const CARRIER = ['eligible', 'kind', 'side', 'team', 'unit', 'flags', 'enemy', 'friend', 'spectating'];
// The named differences: the Fact, why, and when the two may differ. Anything else must be equal.
const DIFFERENCES = {
  hero: ['the preview names its sample hero in the view, not in the facts', ({ preview }) => preview === ''],
  level: ['a level no rule wants: the world keeps the number it read last and draws no badge', ({ preview, bar }) =>
    preview === 0 && !bar.root.BHasClass('HPColorsV3Level')],
  stamina: ['charges no rule wants: the world keeps the ones it read last and styles none', ({ preview, pips }) =>
    preview.length === 0 && pips.every(pip => !pip.style.washColor && !pip.style.width && !pip.style.transform)],
  effects: ['the sample row holds six status icons at most, so a horizontal bar never measures it; a unit bar keeps the last count',
    ({ preview, hero, vertical, icons }) => preview === 0 && (!hero || !vertical && icons > 6)],
};

const clip = percent => `rect( 0.0%, ${percent}%, 100.0%, 0.0%) `;
const clear = panel => { for (const child of [...panel.children]) child.DeleteAsync(0); };
const make = (parent, id, ...classes) => { const panel = new MockPanel('Panel', parent, id); classes.forEach(name => panel.AddClass(name)); return panel; };

// One random bar: who carries it and what its native parts hold.
function draw(rng) {
  return {
    hero: rng.chance(0.75), enemy: rng.chance(0.65), team: rng.pick(['team1', 'team2']),
    level: rng.pick(['{i:player_level}', '1', '12', '19', '28', '36']),
    pips: Array.from({ length: 1 + rng.int(6) }, () => [rng.pick(['', '', 'PipEmpty', 'StaminaRecentlyUsed', 'StaminaRecentlyDepleted']), rng.chance(0.5)]),
    pickups: PICKUPS.map(() => rng.chance(0.5)), extra: rng.int(4),
    lines: Array.from({ length: rng.int(7) }, (_, i) => 12 * i + 1 + rng.int(10)),
    layers: ['shield', 'armor'].map(() => rng.chance(0.5) ? 40 + rng.int(61) : 0),
  };
}
// Writes the same native parts into either tree.
function fill(facts, { level, stamina, lines, layers }) {
  level.text = facts.level;
  clear(stamina);
  facts.pips.forEach(([mark, onPip], i) => {
    const pip = make(stamina, 'FactPip' + i, 'StaminaPip'), icon = make(pip, 'FactIcon' + i, 'StaminaPipIcon');
    if (mark) (onPip ? pip : icon).AddClass(mark);
  });
  clear(lines);
  facts.lines.forEach((percent, i) => { make(lines, 'FactLine' + i, i % 4 ? 'line_small' : 'line_large').style.position = percent + '% 0px 0px'; });
  layers.forEach((layer, i) => { layer.SetHasClass('HasHealth', facts.layers[i] > 0); layer.style.clip = clip(facts.layers[i]); });
}

function worldBar(net, transformScript) {
  const bar = fixture({ network: net, classes: [], transformScript }), api = bar.h.$.HPColorsV3Renderer;
  // The facts object last handed to plan.
  let facts = null;
  const keep = value => { if (value && value.fillCoverage !== undefined) facts = value; return value; };
  bar.boot.context.Object = new Proxy(Object, { get: (target, key) =>
    key === 'freeze' || key === 'assign' ? (...args) => keep(target[key](...args)) : target[key] });
  // The timer script's facts are the preview sample's here, so both get the same.
  const give = api.setTimerFacts;
  api.setTimerFacts = () => {};
  const staged = id => bar.stage.FindChild(id), container = make(staged('StatusEffects'), 'StatusEffectContainer');
  const parts = { level: bar.levelLabel, stamina: staged('StaminaContainer'), lines: bar.lines, layers: [bar.shield, bar.armor] };
  let held;
  return {
    bar, parts, facts: () => facts,
    show(carrier, drawn) {
      for (const name of [...bar.root.classes]) if (name !== 'WindowRoot') bar.root.RemoveClass(name);
      carrier.classes.forEach(name => bar.root.AddClass(name));
      bar.h.root.SetHasClass('hero_inferno', drawn.hero);
      bar.setHealth(75);
      // New panels would drop the bar's caches by themselves.
      if (held !== drawn) {
        held = drawn;
        fill(drawn, parts);
        clear(container);
        PICKUPS.forEach(([name, mark], i) => { make(container, 'Fact' + name, mark).visible = drawn.pickups[i]; });
        for (let i = 0; i < carrier.fillers + drawn.extra; i++) make(container, 'FactEffect' + i, 'fixated');
        container.actuallayoutwidth = container.children.length * 46;
      }
      give(SAMPLE_TIMERS);
      bar.advance(7000);
    },
  };
}

function previewBar(transformScript) {
  const m = booted({ transformScript });
  m.open();
  const api = m.h.$.HPColorsV3Preview, find = id => m.find('HPColorsPreview' + id), renderer = m.h.$.HPColorsV3Renderer;
  const click = id => find(id).events.onactivate();
  const parts = { level: find('LevelLabel'), stamina: find('Stamina'), lines: find('BarLines'), layers: [find('BarShield'), find('BarArmor')] };
  const row = find('Pickups'), fillers = row.GetChildCount() - PICKUPS.length;
  return {
    parts, fillers, facts: () => api.inspect().facts,
    choose(drawn) {
      api.setPage(drawn.hero ? 'Bar' : 'Units');
      if (!drawn.hero) click('KindOptionObjective');
      api.setSide(drawn.enemy ? 'enemy' : 'ally');
      click(drawn.team === 'team1' ? 'TeamOptionAmber' : 'TeamOptionSapphire');
    },
    // The classes of a world bar of the unit now on the sample: an edit may switch it to another objective or a camp.
    classes(drawn) {
      let unit = ['player', 'CLASS_PLAYER'];
      if (!drawn.hero) {
        const { kind, facts } = api.inspect();
        unit = [...renderer.unitTypes[kind].find(entry => entry[0] === facts.unit)[1], ...(kind === 'neutral' ? ['team_neutral'] : [])];
      }
      return [...unit, drawn.enemy ? 'enemy' : 'friend', drawn.team, drawn.enemy ? 'ShowHealthValue' : 'ShowAllyHealthValue', 'ShowCriticalState'];
    },
    show(settings, drawn) {
      // First the settings, which may switch the sample's unit and so rewrite its tick lines.
      api.setSettings(settings);
      fill(drawn, parts);
      PICKUPS.forEach(([name], i) => { find('Pickup' + name).visible = drawn.pickups[i]; });
      for (const child of [...row.children]) if (child.id.startsWith('FactEffect')) child.DeleteAsync(0);
      for (let i = 0; i < drawn.extra; i++) make(row, 'FactEffect' + i, 'fixated');
      api.setSettings(settings);
      // A changed window frame repaints a layout pass later.
      for (let pass = 0; pass < 3; pass++) m.jobs().forEach(job => { const fn = job.fn; job.fn = null; fn(); });
      api.setSettings(settings);
    },
  };
}

const OFTEN = ['barColorEnabled', 'barStyle', 'barVisible', 'linesVisible', 'lineColorEnabled', 'lineColor', 'levelsVisible', 'staminaColorEnabled',
  'staminaShape', 'staminaLowThreshold', 'staminaWidth', 'hpType', 'verticalStatusSize', 'killBountyEnabled', 'ultimateTimerEnabled', 'pickupTimersEnabled'];
function settingsFor(rng, published) {
  const settings = randomSettings(rng, published, OFTEN), { shared, side } = settings;
  shared.enabled = shared.neutralEnabled = true;
  for (const key of ['pickupTimersEnabled', 'ultimateTimerEnabled', 'killBountyEnabled']) shared[key] = rng.chance(0.8);
  if (rng.chance(0.35)) shared.barStyle = 'old';
  for (const rows of [side.enemy, side.ally]) {
    rows.objectiveEnabled = true;
    if (rng.chance(0.6)) Object.assign(rows, { linesVisible: true, lineColorEnabled: true });
    if (rng.chance(0.5)) Object.assign(rows, { staminaColorEnabled: true, staminaLowThreshold: rng.int(4) });
  }
  return settings;
}

test('PROP the menu preview and a world bar hand the plan the same Facts', () => {
  const seen = {};
  let washed = 0;
  for (const seed of seeds(12)) {
    let drawn;
    const rng = random(seed), transformScript = seed % 3 ? windowed : undefined;
    const published = publisher(), world = worldBar(published.net, transformScript), preview = previewBar(transformScript);
    for (let round = 0; round < 8; round++) {
      const settings = settingsFor(rng, published);
      // Every other round only the settings change: the world bar may not keep the Facts it read under the old ones.
      if (round % 2 === 0) drawn = draw(rng);
      preview.choose(drawn);
      preview.show(settings, drawn);
      published.publish(settings);
      world.show({ classes: preview.classes(drawn), fillers: preview.fillers }, drawn);
      const ours = world.facts(), theirs = preview.facts(), side = drawn.enemy ? 'enemy' : 'ally';
      const where = `seed ${seed} round ${round} ${drawn.hero ? 'hero' : 'unit ' + theirs.unit} ${side} ${JSON.stringify(drawn)}`;
      assert.ok(ours && theirs, where + ': both bars read facts');
      const at = {
        bar: world.bar, hero: drawn.hero, vertical: !!transformScript && drawn.hero && settings.side[side].hpType === 'vertical',
        icons: preview.fillers + PICKUPS.length + drawn.extra, pips: world.parts.stamina.FindChildrenWithClassTraverse('StaminaPipIcon'),
      };
      for (const key of Object.keys({ ...ours, ...theirs })) {
        if (MEASURED.includes(key)) continue;
        if (!CARRIER.includes(key)) (seen[key] = seen[key] || new Set()).add(JSON.stringify(ours[key])).add(JSON.stringify(theirs[key]));
        if (JSON.stringify(ours[key]) === JSON.stringify(theirs[key])) continue;
        const [why, allowed] = DIFFERENCES[key] || ['not a named difference', () => false];
        assert.ok(allowed({ ...at, preview: theirs[key] }),
          `${where}: ${key} is ${JSON.stringify(ours[key])} in the game and ${JSON.stringify(theirs[key])} in the preview (${why})`);
      }
      // Line children are no plan input, only what the plan's line colour is written to.
      const colors = lines => lines.children.map(line => line.style.washColor || '');
      assert.deepEqual(colors(preview.parts.lines), colors(world.parts.lines), where + ': line colours');
      washed += colors(world.parts.lines).some(Boolean);
    }
  }
  // A new Fact lands here: give it random input above, or the two adapters are only compared on its default.
  assert.ok(washed > 3, 'lines were hardly coloured: ' + washed);
  for (const [key, values] of Object.entries(seen)) assert.ok(values.size > 1, key + ' never varied: ' + [...values]);
});

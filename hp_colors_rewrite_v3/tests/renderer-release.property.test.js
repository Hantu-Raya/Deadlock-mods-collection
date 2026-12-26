'use strict';
// Rule release-restores-native. Whatever the mod did to a bar, turning it off gives back every captured inline
// value, parent, sibling order and class, and the game's own CSS applies again. The panels refuse what live
// Panorama refuses.
const assert = require('node:assert/strict');
const test = require('node:test');
const { computed } = require('./style-cascade');
const { fixture, engineStamina, enginePickups } = require('./renderer-fixture');
const { seeded, publisher } = require('./renderer-property');

const { net, config, controls, publish, stock, change } = publisher();

// Inline values another script or the game may have set before the mod paints.
const NATIVE = {
  status: { width: '125px', marginTop: '70px', animationName: 'none' }, info: { verticalAlign: 'center' },
  stack: { transform: 'translate3d(2px, 3px, 0px)' }, primary: { transform: 'translate3d(1px, 2px, 0px)', uiScaleX: '110%', uiScaleY: '90%', marginLeft: '7px', opacity: '0.72', backgroundColor: '#123456' },
  fill: { washColor: '#010203', animationDuration: '2.3s', animationName: 'nativeFill' }, healing: { washColor: '#112233' }, delta: { washColor: '#223344' },
  shield: { backgroundColor: '#334455' }, armor: { backgroundColor: '#445566' }, lines: { opacity: '0.6' },
  value: { washColor: '#556677', fontFamily: 'VALVEPulp', fontSize: '19px', textShadow: '1px 2px 3px 4 #ABCDEF', padding: '2px', marginLeft: '8px',
    marginTop: '3px', horizontalAlign: 'right', transform: 'rotateZ(-2deg)', animationDuration: '1.7s' },
  name: { color: '#667788', fontSize: '17px', textShadow: '0px 0px 0px 6 #10130Dee', padding: '0px 3px', maxWidth: '173px', maxHeight: '24px',
    horizontalAlign: 'left', textAlign: 'left', transform: 'rotateZ(-1deg)' },
};
// The mod's own explicit stock values where nothing inline was captured (SPEC, Renderer restoration contract).
const EXPLICIT = { name: { horizontalAlign: 'center', textAlign: 'center' }, row: { horizontalAlign: 'right' },
  HPColorsV3Stage: { marginLeft: '0px', marginTop: '0px' } };
// Live Panorama: "" fails to parse for textShadow (6779); a null clear leaves a moved #name aligned.
function live(panel, name) {
  panel.style = new Proxy(panel.style, { set(target, key, value) {
    if (key === 'textShadow' && value === '') throw new Error('Failed to parse style value for textShadow');
    if (!(name === 'name' && value === null && (key === 'horizontalAlign' || key === 'textAlign'))) target[key] = value;
    return true;
  } });
}
const SHOWN = ['barColorEnabled', 'barVisible', 'hpTextVisible', 'hpTextOutline', 'hpTextAlign', 'nameVisible', 'nameColorEnabled', 'nameOutline',
  'nameAlign', 'nameSize', 'barOutlineEnabled', 'pulseEnabled', 'pulseThreshold', 'linesVisible', 'lineColorEnabled', 'nameTilt', 'barStyle',
  'staminaColorEnabled', 'staminaShape', 'pickupTimersEnabled', 'barOffsetX', 'levelsVisible', 'hpPositionX', 'hpPositionY'];
const RELATIONS = [['player', 'enemy'], ['player', 'enemy'], ['player', 'friend'], ['player', 'friend', 'ShowAllyHealthValue'], ['player', 'enemy', 'team1', 'spectating'],
  ['player', 'enemy', 'health_critical'], ['player', 'enemy', 'ShowHealthValue', 'active_damage_by_local_player', 'unkillable'], ['boss_tier1', 'team_neutral'],
  ['neutral_normal', 'team_neutral'], []];
const blank = v => v === undefined || v === null ? '' : String(v);

test('PROP release: mod off after any history leaves the stock bar', () => {
  seeded(34, rng => {
    const native = {};
    for (const [part, styles] of Object.entries(NATIVE)) native[part] = Object.fromEntries(Object.entries(styles).filter(() => rng.chance(0.35)));
    const preclassed = rng.chance(0.3), empty = rng.chance(0.3), ops = [];
    const critical = rng.chance(0.4), before = new Map();
    let parts;
    const fx = fixture({ network: net, classes: [], prepare(p, h) {
      parts = p; engineStamina(p, h); enginePickups(p, h);
      for (const [part, styles] of Object.entries(native)) Object.assign(p[part].style, styles);
      for (const part of ['value', 'name', 'fill']) live(p[part], part);
      const root = h.contextPanel;
      root.style.overflow = 'clip';
      if (preclassed) root.AddClass('HPColorsV3Core');
      if (preclassed) p.ult.AddClass('HPColorsV3KillStreakOwner');
      if (critical) root.AddClass('ShowCriticalState');
      if (empty) p.primary.AddClass('healthbar_empty');
      // Every panel as the game left it: inline styles, mod classes and child order.
      (function walk(panel) {
        before.set(panel, { styles: { ...panel.style }, classes: [...panel.classes].filter(c => c.startsWith('HPColorsV3')).sort(), children: [...panel.children] });
        panel.children.forEach(walk);
      })(root);
    } });
    fx.h.root.classes = [...RELATIONS[0]];
    let settings = structuredClone(config.settings);
    const note = () => `ops ${ops.join(' ')}`;
    function painted() { // invariants while the mod is on
      if (fx.h.$.HPColorsV3Renderer.status.state === 'dormant' || !settings.shared.enabled) return;
      const sides = [settings.side.enemy, settings.side.ally]; // a relation change may still be waiting for its check
      if (!fx.h.root.classes.includes('player')) return;
      assert.notEqual(Number(computed(fx.primary, 'opacity') ?? 1), 0, 'the bar keeps its native updates ' + note());
      if (!native.name.transform && !settings.shared.nameTilt && !fx.name.style.transform)
        assert.equal(computed(fx.name, 'transform'), 'none', 'a customized name is level ' + note());
      if (sides.every(s => s.nameAlign === 'center') && !native.name.horizontalAlign) // a released or centred name is centred again
        assert.match(computed(fx.name, 'horizontalAlign'), /^(center|middle)$/, note());
      if (fx.name.style.maxWidth && fx.name.style.maxWidth !== native.name.maxWidth) // widened from the captured base, never from its own write
        assert.ok(sides.some(s => fx.name.style.maxWidth === parseFloat(native.name.maxWidth || 170) + 2 * (Math.max(2, Math.ceil(s.nameOutline)) - 2) + 'px'),
          `name max-width ${fx.name.style.maxWidth} ${note()}`);
    }
    publish(settings); net.advance(1600);
    for (let step = 0; step < 8; step++) {
      const op = rng.pick([0, 0, 0, 1, 2, 3]);
      ops.push(op);
      if (op === 0) {
        for (let i = 0; i < 8; i++) {
          const key = rng.pick(SHOWN), side = rng.pick(['enemy', 'ally']), control = controls.find(row => row.key === key && (row.side === side || row.side === 'shared' || row.side === 'side-aware'));
          if (control) settings = change(rng, settings, control, side);
        }
        settings.shared.enabled = !rng.chance(0.2); publish(settings);
      } else if (op === 1) fx.h.root.classes = [...rng.pick(RELATIONS)];
      else { if (op === 2) { fx.h.$.HPColorsV3Renderer.stop(); fx.h.$.HPColorsV3Renderer.start(); } else fx.boot.includeScripts(); if (rng.chance(0.7)) publish(settings); }
      net.advance(rng.pick([0, 150, 1600, 1600]));
      painted();
    }
    settings.shared.enabled = false; publish(settings); net.advance(1600);
    for (const [panel, was] of before) {
      const name = panel === fx.name ? 'name' : panel === fx.row ? 'row' : panel.id || panel.paneltype;
      for (const key of new Set([...Object.keys(panel.style), ...Object.keys(was.styles)])) {
        const got = blank(panel.style[key]), want = blank(was.styles[key]);
        if (panel === fx.fill && key === 'clip') continue; // the engine's own health clip
        assert.ok(got === want || want === '' && got === (EXPLICIT[name] || {})[key], `${name}.${key} is ${got}, was ${want || 'unset'} ${note()}`);
      }
      assert.deepEqual([...panel.classes].filter(c => c.startsWith('HPColorsV3')).sort(), was.classes, `${name} classes ${note()}`);
      assert.deepEqual(panel.children.filter(child => was.children.includes(child)).map(p => p.id), was.children.map(p => p.id), `${name} children ${note()}`);
    }
    stock.root.SetHasClass('ShowCriticalState', critical);
    // With the mod off the game's CSS answers class changes at once, with no tick: compare with an untouched bar.
    stock.h.root.classes = ['player', 'enemy'];
    assert.equal(computed(stock.name, 'transform'), 'rotateZ(-4deg)', 'the game tilts its names (live value)');
    for (const classes of [rng.pick(RELATIONS), ['player', 'enemy', 'active_damage'], rng.pick(RELATIONS)]) {
      fx.h.root.classes = [...classes]; stock.h.root.classes = [...classes];
      for (const [part, key] of [['name', 'transform'], ['name', 'visibility'], ['name', 'horizontalAlign'], ['value', 'visibility'], ['value', 'opacity'],
        ['fill', 'washColor'], ['fill', 'animationName'], ['delta', 'washColor'], ['shield', 'backgroundColor'], ['name', 'fontSize'], ['primary', 'marginLeft'],
        ['primary', 'opacity'], ['status', 'animationName'], ['stack', 'animationName'], ['stack', 'preTransformScale2d'], ['primary', 'transform']]) {
        if ((native[part] || {})[key] !== undefined || part === 'primary' && empty || part === 'name' && key === 'horizontalAlign') continue;
        assert.equal(computed(fx[part], key), computed(stock[part], key), `${part} ${key} follows the game for ${classes.join(' ')} ${note()}`);
      }
      if (empty && !native.primary.opacity && classes.includes('enemy') && classes.includes('player'))
        assert.equal(computed(fx.primary, 'opacity'), '0.4', 'an empty stock bar stays faded ' + note());
    }
    net.worlds.length = 0;
  });
});

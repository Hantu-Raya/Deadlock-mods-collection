'use strict';
// Numbers two contexts assume about each other: republish periods against acceptance windows, and the largest message
// one side can send against the size cap of the side that reads it. Constants are read from the scripts themselves.
// Run: node prove-caps-and-cadence.js   (under a second)
const { bare, src, constant, check, done } = require('./lib');
const hud = src('timers_hud'), world = src('timers_world'), renderer = src('renderer'), menu = src('menu'), storage = src('storage');
const c = bare(['settings']).$.HPColorsV3Settings;
const H = name => constant(hud, name), Wd = name => constant(world, name);

// C1 a consumer's window is longer than the producer's worst gap between two sends (republish period + one sample tick).
{
  const rows = [
    ['bounty snapshot (top bar -> world)', H('BOUNTY_REPUBLISH_MS') + H('BOUNTY_SAMPLE_S') * 1000, Wd('BOUNTY_WINDOW_MS')],
    ['ultimate snapshot (top bar -> world)', H('ULTIMATE_REPUBLISH_MS') + H('ULTIMATE_SAMPLE_S') * 1000, Wd('ULTIMATE_WINDOW_MS')],
    ['pickup scan gate (top bar -> world)', H('DISCOVERY_S') * 1000, Wd('GATE_WINDOW_MS')],
    ['pickup record, source still heard (world -> top bar)', Wd('PICKUP_REPUBLISH_MS') + Wd('WORLD_PASS_S') * 1000, H('SOURCE_SILENT_MS')],
    ['pickup record lifetime (world -> top bar)', Wd('PICKUP_REPUBLISH_MS') + Wd('WORLD_PASS_S') * 1000, H('RECORD_TTL_MS')],
  ];
  for (const [what, gap, window] of rows)
    check('C1 ' + what + ': worst gap ' + gap + ' ms < window ' + window + ' ms', gap < window, 'survives ' + (Math.ceil(window / gap) - 1) + ' lost message(s) in a row');
  check('C1 both sides stop the ultimate arc at the same ceiling', Wd('ULT_CEILING_DEG') === 359.999 && /sent\[ULT_ANGLE\] === 360 \? 360 : 359\.999/.test(hud));
  check('C1 SOURCE_SILENT_MS <= RECORD_TTL_MS (a silent source is dropped before its record dies)', H('SOURCE_SILENT_MS') <= H('RECORD_TTL_MS'));
}

// C2 the largest top-bar snapshot against the world's MESSAGE_CAP. Names are at most 256 UTF-16 units (counts().unique).
{
  const CAP = Wd('MESSAGE_CAP'), at = 1799999999999;
  const names = fill => Array.from({ length: 12 }, (_, i) => fill.repeat(255) + String.fromCharCode(65 + i));
  const size = (fill, withHero) => {
    const player = names(fill), hero = names(fill).map(n => 'H' + n.slice(1));
    const ult = JSON.stringify({ magic: 'HPV3_ULTIMATE_SNAPSHOT', since: at, at, players: player.map((n, i) => withHero ? [n, 123.45678901234568, 359.99, hero[i]] : [n, 123.45678901234568, 359.99]) });
    const bounty = JSON.stringify({ magic: 'HPV3_BOUNTY_SNAPSHOT', since: at, at, players: player.map((n, i) => withHero ? [n, 100000, hero[i]] : [n, 100000]) });
    return Math.max(ult.length, bounty.length);
  };
  const plain = size('W', true), quotes = size('"', true), quotesNormal = size('"', false), control = size('\u0001', false), controlHero = size('\u0001', true);
  check('C2 12 players, 256-character names of letters: snapshot fits', plain <= CAP, plain + ' <= ' + CAP);
  check('C2 12 players, player and hero names all quotes or backslashes (JSON doubles them): fits', quotes <= CAP && quotesNormal <= CAP, quotes + ' (QOLLOCK, with hero names), ' + quotesNormal + ' (normal) <= ' + CAP);
  console.log('note C2: names made of control characters (JSON writes each as \\u00XX, 6 characters) would be ' + control + ' (normal) / ' + controlHero +
    ' (QOLLOCK) > ' + CAP + ': the world would drop every such snapshot. Steam names are at most 32 characters; at 32 even the worst case is ' +
    JSON.stringify({ magic: 'HPV3_ULTIMATE_SNAPSHOT', since: at, at, players: Array.from({ length: 12 }, (_, i) => ['\u0001'.repeat(31) + i, 123.45678901234568, 359.99, '\u0001'.repeat(30) + 'H' + i]) }).length + ' characters.');
}

// C3 the largest settings message against the readers' caps (renderer MAX_ENVELOPE, top bar 64000).
{
  let changed = [];
  c.controls.forEach((row, index) => {
    let longest = row.default;
    const consider = v => { if (JSON.stringify(v).length > JSON.stringify(longest).length) longest = v; };
    if (row.type === 'number') { const n = Math.round((row.bounds[1] - row.bounds[0]) / row.step), dec = (String(row.step).split('.')[1] || '').length; for (let k = 0; k <= n; k++) consider(Number((row.bounds[0] + k * row.step).toFixed(dec))); }
    else if (row.type === 'enum') row.options.forEach(o => consider(o.value));
    else if (row.type === 'boolean') consider(false);
    changed.push(index, longest);
  });
  const message = JSON.stringify({ magic: c.magic, epoch: 'z'.repeat(128), revision: Number.MAX_SAFE_INTEGER, layout: c.wireLayout, changed, showBounds: true });
  check('C3 the longest settings message (all 337 rows listed at their longest value, 128-character epoch) fits the world cap', message.length <= constant(renderer, 'MAX_ENVELOPE'), message.length + ' <= ' + constant(renderer, 'MAX_ENVELOPE'));
  check('C3 ... and the top bar cap', message.length <= 64000 && /raw\.length > 64000/.test(hud), message.length + ' <= 64000');
  const epoch = Date.now().toString(36) + ':' + (1 - Number.EPSILON).toString(36).slice(2);
  check('C3 the menu epoch fits the consumers\' 128-character limit', epoch.length <= constant(renderer, 'MAX_EPOCH') && /m\.epoch\.length > 128/.test(hud), epoch.length + ' characters at most');
  const request = JSON.stringify({ magic: 'HPV3_CONFIG_REQUEST', epoch, revision: Number.MAX_SAFE_INTEGER, seq: Number.MAX_SAFE_INTEGER });
  check('C3 the longest config request fits the menu\'s 512-character limit', request.length <= 512 && /raw\.length > 512/.test(menu), request.length + ' <= 512');
}

// C4 store request ids: "v3-" + INSTANCE + "." + generation + "-" + serial is read back in one way only.
{
  const seen = new Set(); let clash = 0;
  for (let generation = 1; generation <= 40; generation++) for (let serial = 1; serial <= 400; serial++) {
    const id = 'v3-abc123.' + generation + '-' + serial; if (seen.has(id)) clash++; seen.add(id);
    const parsed = /^v3-([0-9a-z]+)\.(\d+)-(\d+)$/.exec(id);
    if (!parsed || +parsed[2] !== generation || +parsed[3] !== serial) clash++;
  }
  check('C4 (generation, serial) -> id is one-to-one (16,000 ids, and the format has one reading)', clash === 0 && /var prefix = "v3-" \+ INSTANCE \+ "\." \+ String\(\+\+bridgeGeneration\) \+ "-";/.test(storage));
  check('C4 INSTANCE is base 36 only, so it holds neither "." nor "-"', /var INSTANCE = Date\.now\(\)\.toString\(36\) \+ Math\.floor\(Math\.random\(\) \* 1679616\)\.toString\(36\);/.test(storage));
}
done('prove-caps-and-cadence');

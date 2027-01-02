'use strict';
// Exhaustive checks over finite domains: the settings tables the menu, codec, world validator and storage share.
// Run: node prove-tables.js   (a few seconds, one process, read only)
const { bare, src, constant, check, done } = require('./lib');
const menuSide = bare(['settings', 'codec']);
const worldSide = bare(['world_settings']);
const c = menuSide.$.HPColorsV3Settings, codec = menuSide.$.HPColorsV3Codec, sharing = menuSide.$.HPColorsV3Sharing;
const world = worldSide.$.HPColorsV3WorldSettings;
const clone = x => JSON.parse(JSON.stringify(x));
const valuesOf = (settings, row) => row.side === 'shared' ? settings.shared : settings.side[row.side];
const grids = new Map();
const grid = row => { // every value a number row's slider can hold
  if (grids.has(row)) return grids.get(row);
  const [lo, hi] = row.bounds, n = Math.round((hi - lo) / row.step), dec = (String(row.step).split('.')[1] || '').length, out = [];
  for (let k = 0; k <= n; k++) out.push(Number((lo + k * row.step).toFixed(dec)));
  grids.set(row, out);
  return out;
};
const domain = row => row.type === 'boolean' ? [true, false] : row.type === 'enum' ? row.options.map(o => o.value)
  : row.type === 'color' ? ['#000000', '#FFFFFF', '#abcdef', row.default] : grid(row);

// T1 world table == menu table, row by row (index is the wire's row number).
{
  const text = src('world_settings');
  const rows = Function('return [' + text.slice(text.indexOf('var rows = [') + 12, text.indexOf('];\n  var LAYOUT')) + ']')();
  const SIDE = { shared: 0, enemy: 1, ally: 2 }, TYPE = { boolean: 0, color: 1, enum: 2, number: 3 };
  let same = rows.length === c.controls.length * 8, first = '';
  c.controls.forEach((row, i) => {
    const want = [row.key, SIDE[row.side], TYPE[row.type], row.type === 'number' ? row.bounds[0] : 0, row.type === 'number' ? row.bounds[1] : 0,
      row.type === 'number' ? row.step : 0, row.type === 'enum' ? row.options.map(o => o.value).join('|') : '', row.default];
    const got = rows.slice(i * 8, i * 8 + 8);
    if (JSON.stringify(want) !== JSON.stringify(got)) { same = false; first = first || i + ' ' + JSON.stringify(got) + ' != ' + JSON.stringify(want); }
  });
  check('T1 world row table equals the menu control table (337 rows x 8 fields)', same, first || rows.length / 8 + ' rows');
  check('T1 wire layout id is shared', /var LAYOUT = "([0-9a-f]+)"/.exec(text)[1] === c.wireLayout, c.wireLayout);
  check('T1 no enum option contains "|" (the world joins options with it)', c.controls.every(r => r.type !== 'enum' || r.options.every(o => !o.value.includes('|'))));
}

// T2 every value the menu validator takes, one row at a time, is taken by the world validator and read back equal.
{
  let tried = 0, refused = [], unequal = [];
  const settings = clone(c.defaults); // one object, one row moved at a time and put back
  c.controls.forEach((row, index) => {
    for (const value of domain(row)) {
      if (!c.validateValue(row, value)) { refused.push(row.key + '=' + value + ' (menu refuses its own grid)'); continue; }
      if ((row.key === 'lowThreshold' || row.key === 'highThreshold')) continue; // pair checked in T3
      valuesOf(settings, row)[row.key] = value;
      const message = Object.assign({ magic: c.magic, epoch: 'e', revision: 0 }, c.pack(settings));
      const got = world.accept(message); tried++;
      valuesOf(settings, row)[row.key] = row.default;
      if (!got) { refused.push(row.key + '/' + row.side + '=' + value); continue; }
      const back = row.side === 'shared' ? got.shared : got.side[row.side];
      if (back[row.key] !== value) unequal.push(row.key + '/' + row.side + '=' + value + ' read ' + back[row.key]);
      void index;
    }
  });
  check('T2 each row, each grid value: pack() then world accept() gives the value back', !refused.length && !unequal.length,
    tried + ' values; refused ' + refused.slice(0, 3).join('; ') + ' unequal ' + unequal.slice(0, 3).join('; '));
  // all rows at once at their k-th grid value: no cross-row rule in the world except the threshold pair
  let rounds = 0, bad = 0;
  const most = Math.max(...c.controls.map(r => domain(r).length));
  for (let k = 0; k < most; k += 53) { // a sample: the exhaustive pass is the one above, one row at a time
    const settings = clone(c.defaults);
    c.controls.forEach(row => { if (!/Threshold$/.test(row.key) || row.side !== 'shared') { const d = domain(row); valuesOf(settings, row)[row.key] = d[k % d.length]; } });
    const got = world.accept(clone(Object.assign({ magic: c.magic, epoch: 'e', revision: 0 }, c.pack(settings)))); rounds++;
    if (!got || !c.controls.every(row => (row.side === 'shared' ? got.shared : got.side[row.side])[row.key] === valuesOf(settings, row)[row.key])) bad++;
  }
  check('T2 (sample, not exhaustive) all rows moved together: accepted and equal', bad === 0, rounds + ' rounds, ' + bad + ' bad');
}

// T3 the effective-settings clamp low = min(low, high - GAP) keeps the pair inside what the world takes. All 100 x 100 pairs.
{
  const menu = src('menu'), GAP = constant(menu, 'THRESHOLD_GAP');
  const low = c.controls.find(r => r.key === 'lowThreshold'), high = c.controls.find(r => r.key === 'highThreshold');
  let pairs = 0, bad = [];
  for (const l of grid(low)) for (const h of grid(high)) {
    const settings = clone(c.defaults); settings.shared.lowThreshold = Math.min(l, h - GAP); settings.shared.highThreshold = h; pairs++;
    const got = world.accept(clone(Object.assign({ magic: c.magic, epoch: 'e', revision: 0 }, c.pack(settings))));
    if (!got || !c.validate(settings) || got.shared.lowThreshold !== settings.shared.lowThreshold) bad.push(l + '/' + h);
  }
  check('T3 threshold clamp: every (low, high) pair of the two sliders stays valid for menu and world', !bad.length, pairs + ' pairs, GAP ' + GAP + ' ' + bad.slice(0, 5).join(' '));
}

// T4 number grids are closed: bounds on the grid, default on the grid, codec rounding is the identity on the grid.
{
  const numbers = c.controls.filter(r => r.type === 'number'); let bad = [], values = 0;
  for (const row of numbers) {
    const [lo, hi] = row.bounds, n = (hi - lo) / row.step, dec = (String(row.step).split('.')[1] || '').length;
    if (Math.abs(n - Math.round(n)) > 1e-9) bad.push(row.key + ' span is not a whole number of steps');
    if (!c.validateValue(row, row.default)) bad.push(row.key + ' default off grid');
    for (const value of grid(row)) {
      values++;
      const rounded = Number((lo + Math.round((value - lo) / row.step) * row.step).toFixed(dec)); // codec.js sparse()
      if (rounded !== value || !c.validateValue(row, rounded)) bad.push(row.key + ' ' + value + ' -> ' + rounded);
    }
    // float dust the validators let through must round back onto the grid, inside the bounds
    for (const value of [lo + row.step * 1e-9, hi - row.step * 1e-9, hi + row.step * 1e-9, lo - row.step * 1e-9]) {
      if (!c.validateValue(row, value)) continue;
      const rounded = Number((lo + Math.round((value - lo) / row.step) * row.step).toFixed(dec));
      if (!c.validateValue(row, rounded) || rounded < lo || rounded > hi) bad.push(row.key + ' dust ' + value + ' -> ' + rounded);
    }
  }
  check('T4 number rows: span is whole steps, default on grid, codec rounding keeps every grid value', !bad.length, numbers.length + ' rows, ' + values + ' values ' + bad.slice(0, 4).join('; '));
  // through the real codec: all number rows at their k-th value, encode as a save and read back
  let rounds = 0, lost = [];
  const most = Math.max(...numbers.map(r => grid(r).length)), FULL = process.argv.includes('--full');
  for (let k = 0; k < most; k += FULL ? 1 : 11) { // --full: every value of every row (about 25 s); default: every 11th
    const settings = clone(c.defaults);
    numbers.forEach(row => { if (!/Threshold$/.test(row.key)) { const g = grid(row); valuesOf(settings, row)[row.key] = g[k % g.length]; } });
    const back = codec.classifyRecord(codec.encodeRecord({ settings, presets: [] })); rounds++;
    if (back.kind !== 'valid' || JSON.stringify(back.bundle.settings) !== JSON.stringify(settings)) lost.push(k);
  }
  check('T4 real codec' + (FULL ? ' (exhaustive)' : ' (every 11th value; --full for all)') + ': grid values of every number row survive encodeRecord -> classifyRecord', !lost.length, rounds + ' records ' + lost.slice(0, 5).join(','));
}

// T5 slots: unique, one control each, retired slots never live, every older record version upgrades.
{
  const ids = c.slots.map(s => s.slot), retired = c.retiredSlots || [];
  check('T5 slot numbers are unique', new Set(ids).size === ids.length, ids.length + ' slots, highest ' + Math.max(...ids));
  const keys = c.controls.map(r => r.side + '\u0001' + r.key);
  check('T5 (side, key) is unique among controls', new Set(keys).size === keys.length);
  check('T5 every slot has exactly one control and every control one slot',
    c.slots.every(s => keys.includes(s.side + '\u0001' + s.setting)) && new Set(c.slots.map(s => s.side + '\u0001' + s.setting)).size === keys.length && c.slots.length === c.controls.length);
  check('T5 retired slots are not live', retired.every(id => !ids.includes(id)), JSON.stringify(retired));
  const added = new Set([].concat(...c.slotAdditions.map(a => a.slots)));
  check('T5 no slot is added twice or both added and retired-then-live', [].concat(...c.slotAdditions.map(a => a.slots)).length === added.size);
  const stuck = [];
  for (let v = 1; v <= c.recordVersion; v++) {
    const wire = { v, k: 'bundle', d: [], p: [] }, payload = Buffer.from(JSON.stringify(wire)).toString('base64url');
    const kind = codec.classifyRecord('HPV2S1.' + codec.checksum(payload) + '.' + payload).kind;
    if (kind !== 'valid') stuck.push(v + ':' + kind);
  }
  check('T5 an empty save of every record version 1..' + c.recordVersion + ' loads as valid (no missing upgrade step)', !stuck.length, stuck.join(' '));
  check('T5 no default has changed since v1 (defaultChanges is empty), so upgrade steps are identities', c.defaultChanges.length === 0);
}

// T6 storage chunk arithmetic and what a reply title can hold.
{
  const storage = src('storage'), CHUNK = constant(storage, 'CHUNK_CHARS'), MOST = constant(storage, 'MAX_CHUNKS'), TITLE = constant(storage, 'TITLE_MAX_CHARS');
  check('T6 MAX_CHUNKS * CHUNK_CHARS == RECORD.maxChars', CHUNK * MOST === codec.RECORD.maxChars, CHUNK + ' * ' + MOST + ' = ' + codec.RECORD.maxChars);
  // A record is TAG.hex.base64url: none of its characters is escaped by JSON, so a full chunk reply is chunk + envelope.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.';
  check('T6 record alphabet needs no JSON escape', JSON.stringify(alphabet) === '"' + alphabet + '"');
  const id = 'v3-' + 'z'.repeat(12) + '.999999-999999';
  const reply = 'HPV2S1:' + JSON.stringify({ i: id, r: id, o: 'r', ok: true, p: 63, n: 64, x: 1, v: 'A'.repeat(CHUNK), k: 'hantu.hpcolors.v3/state.prev' });
  check('T6 a full read chunk of an own record fits the ' + TITLE + '-character title', reply.length <= TITLE, reply.length + ' chars');
  const worst = 'HPV2S1:' + JSON.stringify({ i: id, r: id, o: 'r', ok: true, p: 63, n: 64, x: 1, v: '"'.repeat(CHUNK) });
  console.log('note T6: a chunk of ' + CHUNK + ' quote characters (not a v3 record) makes a ' + worst.length + '-character title: only foreign bytes can pass ' + TITLE + ' (earlier INV-12)');
}

// T7 HUD key: show() joins six settings with ":", so no value may contain ":".
{
  const KEYS = /var HUD_KEYS = (\[[^\]]+\])/.exec(src('hud'))[1], keys = JSON.parse(KEYS);
  const rows = keys.map(key => c.controls.find(r => r.key === key && r.side === 'shared'));
  check('T7 every HUD_KEYS entry is a shared setting', rows.every(Boolean), keys.join(','));
  check('T7 no value of those settings can contain ":"', rows.every(r => r && (r.type === 'boolean' || r.type === 'color' || r.type === 'number' || r.options.every(o => !o.value.includes(':')))));
}

// T8 settings codes: every settings value combination exported fits the paste cap? Worst case = every slot explicit.
{
  const settings = clone(c.defaults);
  c.controls.forEach(row => {
    const d = domain(row).filter(v => v !== row.default && !/Threshold$/.test(row.key));
    if (d.length) valuesOf(settings, row)[row.key] = d.reduce((a, b) => JSON.stringify(b).length > JSON.stringify(a).length ? b : a);
  });
  const code = sharing.exportSettingsCode(settings, undefined);
  check('T8 the longest settings code (every row at its longest non-default value, no rules) fits ' + codec.RECORD.settingsCodeChars, code.ok === true && code.code.length <= codec.RECORD.settingsCodeChars, code.ok ? code.code.length + ' chars' : code.message);
  const rules = {}; c.slots.forEach(slot => { const row = c.controls.find(r => r.key === slot.setting && r.side === slot.side); rules[slot.slot] = { slot: 4, minTier: 3, value: valuesOf(settings, row)[row.key] }; });
  const withRules = sharing.exportSettingsCode(settings, rules);
  console.log('note T8: with a condition on every one of the ' + c.slots.length + ' cells the code is ' + (withRules.ok ? withRules.code.length + ' chars (fits)' : 'refused: ' + withRules.message));
  const record = codec.encodeRecord({ settings, rules, presets: [] });
  console.log('note T8: the same state as a save is ' + record.length + ' chars of ' + codec.RECORD.maxChars + '; 128 such presets would be about ' + record.length * 129 + ' chars');
}
done('prove-tables');

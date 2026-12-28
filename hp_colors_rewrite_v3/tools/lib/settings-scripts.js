'use strict';
// The two generated Panorama settings scripts: the menu context gets the whole contract, the world
// context only the fields its validation needs.

// The wire/contract version both scripts expose (generate.js puts the same value on the menu contract).
const WIRE_VERSION = '3.0.0';
// Both contexts share schema-derived validation; only the menu receives presentation data.
const validateValueSource = '  function validateValue(row, value) {\n' +
  '    if (!row) return false;\n' +
  '    if (row.type === "boolean") return typeof value === "boolean";\n' +
  '    if (row.type === "color") return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);\n' +
  '    if (row.type === "enum") return row.options.some(function (option) { return option.value === value; });\n' +
  '    if (row.type === "number") return Number.isFinite(value) && value >= row.bounds[0] && value <= row.bounds[1] && Math.abs((value - row.bounds[0]) / row.step - Math.round((value - row.bounds[0]) / row.step)) <= 1e-8;\n' +
  '    return false;\n' +
  '  }\n';
const validateSource = '  function validate(settings) {\n' +
  '    if (!settings || !settings.side || !settings.side.enemy || !settings.side.ally || !settings.shared) return false;\n' +
  '    for (var i = 0; i < fields.length; i++) {\n' +
  '      var row = fields[i], values = row.side === "shared" ? settings.shared : settings.side[row.side];\n' +
  '      if (!validateValue(row, values[row.key])) return false;\n' +
  '    }\n' +
  '    return settings.shared.lowThreshold === undefined || settings.shared.highThreshold === undefined || settings.shared.lowThreshold < settings.shared.highThreshold;\n' +
  '  }\n';
const validationSource = validateValueSource + validateSource;

// World script: the 221 rows as ONE flat array literal (stride 8) instead of one object literal per row, because
// the script is evaluated once per health-bar panel and 221 object literals cost ~100 us and ~29 KB per bar.
// Columns: key, side (0 shared / 1 enemy / 2 ally), type (0 boolean / 1 color / 2 enum / 3 number), lo, hi, step
// (numbers only, else 0), options ("a|b|c" for enums, else ""), default. Read by index, never by property name.
const WORLD_SIDES = ['shared', 'enemy', 'ally'];
const WORLD_TYPES = ['boolean', 'color', 'enum', 'number'];

function worldRows(controls) {
  return controls.map(control => {
    const side = WORLD_SIDES.indexOf(control.side), type = WORLD_TYPES.indexOf(control.type);
    if (side < 0 || type < 0) throw new Error('world settings: unsupported side/type on ' + control.key);
    let lo = 0, hi = 0, step = 0, options = '';
    if (type === 3) {
      [lo, hi] = control.bounds || [];
      step = control.step;
      if (![lo, hi, step].every(Number.isFinite) || !(step > 0)) throw new Error('world settings: bad bounds/step on ' + control.key);
    }
    if (type === 2) {
      const values = (control.options || []).map(option => option.value);
      if (!values.length) throw new Error('world settings: enum has no options on ' + control.key);
      if (!values.every(value => typeof value === 'string' && value !== '' && !value.includes('|'))) throw new Error('world settings: enum options must be non-empty pipe-free strings on ' + control.key);
      options = values.join('|');
    }
    return [control.key, side, type, lo, hi, step, options, control.default];
  });
}

// ---- The settings message ----
// Only what differs from the shipped defaults travels: { layout, changed: [row, value, row, value, ...] }. The menu packs
// it with the contract's pack(), world bars and timers read it with accept(); nothing else knows this shape. `layout`
// names the row order and the defaults, so a message of another build is refused instead of misread.
function wireLayout(controls) {
  return require('node:crypto').createHash('sha256').update(JSON.stringify(worldRows(controls))).digest('hex').slice(0, 8);
}
const packSource = [
  '  contract.pack = function (settings) {',
  '    var changed = [];',
  '    contract.controls.forEach(function (row, index) {',
  '      var value = (row.side === "shared" ? settings.shared : settings.side[row.side])[row.key];',
  '      if (value !== row.default) changed.push(index, value);',
  '    });',
  '    return { layout: contract.wireLayout, changed: changed };',
  '  };',
].join('\n') + '\n';
// The settings of a message, or null for anything this build does not accept. The defaults are valid by construction
// (the generator refuses others), so only what was sent is checked. A section (shared, enemy, ally) whose values did not
// change since the last accepted message is the same object again: a reader compares sections, not settings. Nobody may
// write into one.
const acceptSource = [
  '  /** @type {Loose} */ var defaults = null, held = [];',
  '  function check(row, value) {',
  '    var type = rows[row + 2];',
  '    if (type === 0) return typeof value === "boolean";',
  '    if (type === 1) return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);',
  '    if (type === 2) return typeof value === "string" && rows[row + 6].split("|").indexOf(value) >= 0;',
  '    if (!Number.isFinite(value)) return false;',
  '    var low = rows[row + 3], step = rows[row + 5], offset = (value - low) / step;',
  '    return value >= low && value <= rows[row + 4] && Math.abs(offset - Math.round(offset)) <= 1e-8;',
  '  }',
  '  function section(side, sent) {',
  '    var last = held[side], i;',
  '    for (i = 0; last && last.sent.length === sent.length && i < sent.length && last.sent[i] === sent[i]; i++);',
  '    if (last && last.sent.length === sent.length && i === sent.length) return last;',
  '    var values = Object.assign({}, defaults[side]);',
  '    for (i = 0; i < sent.length; i += 2) values[rows[sent[i]]] = sent[i + 1];',
  '    return { sent: sent, values: values };',
  '  }',
  '  function accept(message) {',
  '    var changed = message.changed, /** @type {Array<Array<Loose>>} */ sent = [[], [], []], row, i;',
  '    if (message.layout !== LAYOUT || !Array.isArray(changed) || changed.length % 2) return null;',
  '    if (!defaults) {',
  '      defaults = [{}, {}, {}];',
  '      for (row = 0; row < rows.length; row += 8) defaults[rows[row + 1]][rows[row]] = rows[row + 7];',
  '    }',
  '    for (i = 0; i < changed.length; i += 2) {',
  '      row = changed[i] * 8;',
  '      if (!Number.isSafeInteger(changed[i]) || row < 0 || row >= rows.length || !check(row, changed[i + 1])) return null;',
  '      sent[rows[row + 1]].push(row, changed[i + 1]);',
  '    }',
  '    var next = sent.map(function (list, side) { return section(side, list); }), shared = next[0].values;',
  '    if (shared.lowThreshold >= shared.highThreshold) return null;',
  '    held = next;',
  '    return { shared: shared, side: { enemy: next[1].values, ally: next[2].values } };',
  '  }',
].join('\n') + '\n';

function worldSettingsScript(controls) {
  const rows = worldRows(controls).map(row => '    ' + JSON.stringify(row).slice(1, -1) + ',\n').join('');
  return '// GENERATED by tools/generate.js. World validation only.\n(function () {\n  "use strict";\n' +
    '  // key, side, type, low, high, step, options, default; stride 8 (see tools/lib/settings-scripts.js).\n' +
    '  /** @type {Array<Loose>} */ var rows = [\n' + rows + '  ];\n  var LAYOUT = "' + wireLayout(controls) + '";\n' + acceptSource +
    '  $.HPColorsV3WorldSettings = { version: "' + WIRE_VERSION + '", accept: accept };\n})();\n';
}

const quoted = text => "'" + text.replace(/[\\']/g, '\\$&').replace(/\n/g, '\\n').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + "'";
function settingsScript(contract) {
  return '// GENERATED by tools/generate.js. Do not edit.\n(function () {\n  "use strict";\n  // A text for JSON.parse: V8 reads it in half the time of the same table as code.\n  var contract = JSON.parse(' + quoted(JSON.stringify(contract)) + ');\n' +
    '  var fields = contract.controls;\n' + validationSource + packSource +
    '  contract.validate = validate;\n  contract.validateValue = validateValue;\n  $.HPColorsV3Settings = contract;\n})();\n';
}

module.exports = { WIRE_VERSION, wireLayout, validationSource, validateValueSource, worldRows, worldSettingsScript, settingsScript };

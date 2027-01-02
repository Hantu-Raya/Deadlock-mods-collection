#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const { sha256, isHex64, readPinnedTexts, pinMismatchMessage } = require('./lib/pin');
const { lf } = require('./lib/layout-compose');
const SOURCES = {
  'vendor/unit_status_v2.css': 'game/citadel/pak01_dir/panorama/styles/unit_status_v2.css',
  'vendor/heroes.vdata': 'game/citadel/pak01_dir/scripts/heroes.vdata',
  'vendor/abilities.vdata': 'game/citadel/pak01_dir/scripts/abilities.vdata',
  'vendor/citadel_gc_hero_names_english.txt': 'game/citadel/resource/localization/citadel_gc_hero_names/citadel_gc_hero_names_english.txt',
  'vendor/hud_escape_menu.xml': 'game/citadel/pak01_dir/panorama/layout/hud_escape_menu.xml',
  'vendor/unit_status_overlay_v2.xml': 'game/citadel/pak01_dir/panorama/layout/unit_status_overlay_v2.xml',
  'vendor/citadel_hud_top_bar.xml': 'game/citadel/pak01_dir/panorama/layout/citadel_hud_top_bar.xml',
  'vendor/citadel_status_effect.xml': 'game/citadel/pak01_dir/panorama/layout/citadel_status_effect.xml',
};
// v2 rectangular baseline (hp_colors_rewrite_v2/FEATURES.md "Unit-status healthbars are rectangular"):
// delete the three stock healthbar masks and the nine outer-container backers, dropping the six
// relation rules that become empty. Live 6782: an appended `opacity-mask: none` does not cancel an
// earlier mask, so the declarations must be removed. Every rule and declaration is an exact anchor;
// any drift fails closed. BAR STYLE V2 restores the masks through owned root classes (world.css).
// lib/stylesheets.js enforces the result: the generated stock sheet declares no mask and no sheet uses `none`.
const MASK = 'opacity-mask: url("s2r://panorama/images/hud/healthbar/healthbar_backer_horiz_mask_flipped.vsvg");';
const STOCK_DELETIONS = [
  ['.UnitHealthbarContainer', [MASK, 'background-color: rgb(67, 12, 12);']],
  ['.team1 .UnitHealthbarContainer', ['background-color: team1ColorDark;']],
  ['.team2 .UnitHealthbarContainer', ['background-color: team2ColorDark;']],
  ['.friend .UnitHealthbarContainer', ['background-color: offBlack;', 'background-color: rgb(4, 37, 23);']],
  ['.team_neutral .UnitHealthbarContainer', ['background-color: offBlack;']],
  ['.enemy .UnitHealthbarContainer', ['background-color: #2f0404;', 'background-color: offBlack;']],
  ['.enemy.health_critical .ShowCriticalState .UnitHealthbarContainer', ['background-color: rgb(47, 4, 4);']],
  ['#UnitHealthbarInner', [MASK]],
  ['#UnitHealthbarLines', [MASK]],
];
// The vendored .vdata are extracts of the game's files: the lines of these fields and of the blocks that lead to
// them, as the game wrote them and in its order. `needs` is what derive() reads, `tests` what only the tests read.
// Each pattern matches a property's dotted path (docs/UPDATING.md).
const HERO_FIELDS = ['_class', 'm_HeroID', 'm_strHeroSearchName', 'm_strIconImageSmall', 'm_bDisabled', 'm_bInDevelopment', 'm_bNeedsTesting', 'm_bLimitedTesting',
  ...[1, 2, 3, 4].map(slot => 'm_mapBoundAbilities.ESlot_Signature_' + slot)];
const VDATA = {
  'vendor/heroes.vdata': {
    type: 'CitadelHeroData_t',
    needs: Object.fromEntries(HERO_FIELDS.map(field => [field, new RegExp('^hero_[^.]*\\.' + field.replace('.', '\\.') + '$')])),
    tests: {},
  },
  'vendor/abilities.vdata': {
    type: 'CitadelAbilityVData',
    needs: { m_strAbilityImage: /^[^.]+\.m_strAbilityImage$/ },
    tests: { m_strSmallIconCssClass: /\.m_strSmallIconCssClass$/, m_eModifierDisplayLocaiton: /\.m_eModifierDisplayLocaiton$/ },
  },
};
function rectangularStock(text) {
  for (const [selector, declarations] of STOCK_DELETIONS) {
    const pattern = new RegExp('\\n\\n' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n\\{\\n([^{}]*)\\}\\n', 'g');
    const found = [...text.matchAll(pattern)];
    if (found.length !== 1) throw new Error('Stock stylesheet rule anchor changed: ' + selector + ' (found ' + found.length + ')');
    let body = found[0][1];
    for (const declaration of declarations) {
      const line = '\t' + declaration + '\n';
      if (body.split(line).length !== 2) throw new Error('Stock stylesheet declaration anchor changed: ' + selector + ' { ' + declaration + ' }');
      body = body.replace(line, '');
    }
    const replacement = body.trim() ? '\n\n' + selector + '\n{\n' + body + '}\n' : '\n';
    text = text.slice(0, found[0].index) + replacement + text.slice(found[0].index + found[0][0].length);
  }
  return text;
}

function clientVersion(text, label) {
  const values = [...text.replace(/^\uFEFF/, '').matchAll(/^[ \t]*ClientVersion[ \t]*=[ \t]*(\d+)[ \t]*\r?$/gm)];
  if (values.length !== 1 || !Number.isSafeInteger(Number(values[0][1])) || Number(values[0][1]) <= 0) {
    throw new Error('Missing or invalid ClientVersion in ' + label);
  }
  return Number(values[0][1]);
}

function checkInstalled(root, file, allowMismatch, out, warn) {
  const { pin } = readPinned(root);
  if (!fs.existsSync(file)) { out('Installed steam.inf absent; offline pin ClientVersion=' + pin.clientVersion); return; }
  const installed = clientVersion(fs.readFileSync(file, 'utf8'), file);
  out('HPV3 installed ClientVersion=' + installed + ' pinned=' + pin.clientVersion);
  if (installed === pin.clientVersion) return;
  const message = pinMismatchMessage({ installed, pinned: pin.clientVersion, steamInf: file });
  if (!allowMismatch) throw new Error(message);
  warn('WARNING ' + message + ' Building anyway: explicit --allow-pin-mismatch override.');
}

function readPinned(root = ROOT) {
  const pin = JSON.parse(fs.readFileSync(path.join(root, 'game-data-pin.json'), 'utf8'));
  if (pin.repository !== 'SteamTracking/GameTracking-Deadlock' || !/^[0-9a-f]{40}$/.test(pin.commit) ||
      !Number.isSafeInteger(pin.clientVersion) || pin.clientVersion <= 0 ||
      !Array.isArray(pin.files) || pin.files.length !== Object.keys(SOURCES).length) throw new Error('Invalid game-data pin manifest');
  const unhashed = pin.files.find(file => VDATA[file.path] && !isHex64(file.upstreamSha256));
  if (unhashed) throw new Error('Invalid game-data pin entry: ' + unhashed.path);
  const texts = readPinnedTexts(root, pin.files, { sources: SOURCES, key: 'upstream', messages: {
    invalid: file => 'Invalid game-data pin entry: ' + file.path,
    missing: (file, error) => 'Missing vendored game-data file: ' + file.path + ' (' + error.code + ')',
    mismatch: (file, actual) => 'Game-data pin mismatch: ' + file.path + ' at ' + pin.commit + ' expected=' + file.sha256 + ' actual=' + actual + '; review/re-vendor the pinned source, do not refresh silently.',
  } });
  return { pin, texts };
}

// The tokenizer's character classes: whitespace is JavaScript's `\s`; a bare word runs to whitespace or one of
// { } [ ] = , : " /  (the punctuation characters are tokens of their own).
const PUNCTUATION = new Uint8Array(128), WORD_END = new Uint8Array(128);
for (const ch of '{}[]=,:') PUNCTUATION[ch.charCodeAt(0)] = 1;
for (const ch of '{}[]=,:"/\t\n\v\f\r ') WORD_END[ch.charCodeAt(0)] = 1;
const UNICODE_SPACE = /\s/;
const isSpace = code => code < 128 ? code === 32 || (code >= 9 && code <= 13) : UNICODE_SPACE.test(String.fromCharCode(code));
const endsWord = code => code < 128 ? WORD_END[code] === 1 : UNICODE_SPACE.test(String.fromCharCode(code));

// Parse the pinned text grammars, including comments, nested containers and KV3 typed strings.
// No include stripping or hero-key substring extraction: identity is read only from root objects.
// `spans`, when given, receives for every object and array where each of its entries starts and ends in `text`.
function parse(text, kv3, spans) {
  if (kv3 && !/^<!-- kv3 [^>]+-->/.test(text)) throw new Error('KV3 header missing');
  const length = text.length;
  let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let token, last = 0; // `last`: where the token before `token` ends
  function fail(message) { throw new Error((kv3 ? 'KV3' : 'Localization') + ': ' + message + ' near byte ' + offset); }
  // The next token, whitespace and comments skipped. Scanned by character code: the full ability data is 9 MB and
  // a sticky regex (a match array per token) took most of a generator run. `offset` stays at the start of a token
  // that cannot be read and moves past one that can, which is the byte the error messages name.
  function next() {
    last = offset;
    while (offset < length) {
      const code = text.charCodeAt(offset);
      if (isSpace(code)) { offset++; continue; }
      let end = offset + 1;
      if (code === 47) { // `//` to the line end, or `/* */`; a lone `/` or an unclosed block is no token
        const second = text.charCodeAt(end);
        if (second === 47) {
          while (end < length && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++;
          offset = end; continue;
        }
        const close = second === 42 ? text.indexOf('*/', offset + 2) : -1;
        if (close < 0) fail('Invalid token');
        offset = close + 2; continue;
      }
      if (code === 34) {
        for (;;) {
          if (end >= length) fail('Invalid token');
          const inner = text.charCodeAt(end++);
          if (inner === 34) break;
          if (inner !== 92) continue;
          const escaped = text.charCodeAt(end++); // a backslash escapes anything but a line terminator
          if (end > length || escaped === 10 || escaped === 13 || escaped === 0x2028 || escaped === 0x2029) fail('Invalid token');
        }
      } else if (code >= 128 || PUNCTUATION[code] === 0) {
        while (end < length && !endsWord(text.charCodeAt(end))) end++;
        if (code === 60 && text.startsWith('<!--', offset)) { // an unclosed comment is skipped as far as its first word
          const close = text.indexOf('-->', offset + 4);
          offset = close < 0 ? end : close + 3; continue;
        }
      }
      token = text.slice(offset, end); offset = end; return;
    }
    token = undefined;
  }
  function take(expected) {
    if (token !== expected) fail('Expected ' + expected + ', got ' + token);
    next();
  }
  function scalar() {
    if (token === undefined || /^[{}\[\]=,:]$/.test(token)) fail('Expected scalar');
    const current = token; next();
    if (current.startsWith('"')) return JSON.parse(current);
    if (current === 'true' || current === 'false') return current === 'true';
    if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(current)) return Number(current);
    return current;
  }
  function value() {
    if (token === '{') return object();
    if (kv3 && token === '[') {
      take('['); const values = [], at = [];
      while (token !== ']') { const start = offset - token?.length; values.push(value()); at.push([start, last]); if (token === ',') next(); }
      take(']'); spans?.set(values, at); return values;
    }
    const result = scalar();
    if (kv3 && token === ':') { next(); return value(); }
    return result;
  }
  function object() {
    take('{'); const result = Object.create(null), at = Object.create(null);
    spans?.set(result, at);
    while (token !== '}') {
      const start = offset - token?.length;
      const key = scalar();
      if (typeof key !== 'string') fail('Expected property name');
      if (Object.hasOwn(result, key)) fail('Duplicate property ' + key);
      if (kv3) take('=');
      result[key] = value();
      at[key] = [start, last];
      if (kv3 && token === ',') next();
    }
    take('}'); return result;
  }
  next();
  if (!kv3) { if (scalar() !== 'lang') fail('Expected lang'); }
  const result = object();
  if (token !== undefined) fail('Unexpected trailing token');
  return result;
}

// A pattern that nothing matches is a field renamed upstream or missing from an old extract: fail, never let it
// read as a default. take(node, key, block) gets each matched property and each block that holds one.
function select(data, fields, file, take) {
  const missing = new Set(Object.keys(fields));
  (function walk(node, prefix) {
    let found = false;
    for (const [key, child] of Object.entries(node)) {
      // A dot inside a key is part of its name, not a step of the path.
      const at = prefix + key.replaceAll('.', '_'), field = Object.keys(fields).find(name => fields[name].test(at));
      const block = !field && child !== null && typeof child === 'object' && walk(child, at + '.');
      if (field) missing.delete(field);
      if (field || block) { found = true; take?.(node, key, block); }
    }
    return found;
  })(data, '');
  if (missing.size) {
    throw new Error('Missing field ' + [...missing].join(', ') + ' in ' + file +
      ': renamed upstream, or the extract is older than the tool (game-data.js --extract on the full file).');
  }
}

// The extract of a full heroes.vdata or abilities.vdata, told apart by generic_data_type: whole lines, LF.
// Extracting an extract returns it unchanged.
function extract(source) {
  const text = lf(source), spans = new Map();
  const data = parse(text, true, spans);
  const file = Object.keys(VDATA).find(name => VDATA[name].type === data.generic_data_type);
  if (!file) throw new Error('No extract for KV3 data type: ' + data.generic_data_type);
  const lineStart = at => text.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = at => { const end = text.indexOf('\n', at); return end < 0 ? text.length : end + 1; };
  const root = text.indexOf('{', text.indexOf('-->'));
  const ranges = [[0, lineEnd(root)], [lineStart(text.lastIndexOf('}')), text.length]];
  const keep = (node, key, block) => {
    const [start, end] = spans.get(node)[key];
    if (!block) return ranges.push([lineStart(start), lineEnd(end - 1)]);
    // A block keeps its opening lines (key, `=`, bracket) and its closing line; its entries come on their own.
    const bracket = text.slice(start, end).search(/[{[]/);
    ranges.push([lineStart(start), lineEnd(start + bracket)], [lineStart(end - 1), lineEnd(end - 1)]);
  };
  keep(data, 'generic_data_type');
  select(data, { ...VDATA[file].needs, ...VDATA[file].tests }, file, keep);
  let out = '', done = 0;
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (end > done) out += text.slice(Math.max(start, done), end);
    done = Math.max(done, end);
  }
  return out.trimEnd() + '\n';
}

function derive(root = ROOT) {
  const { pin, texts } = readPinned(root);
  const heroes = parse(texts['vendor/heroes.vdata'], true);
  if (heroes.generic_data_type !== 'CitadelHeroData_t') throw new Error('KV3 hero data type changed');
  const abilities = parse(texts['vendor/abilities.vdata'], true);
  if (abilities.generic_data_type !== 'CitadelAbilityVData') throw new Error('KV3 ability data type changed');
  select(heroes, VDATA['vendor/heroes.vdata'].needs, 'vendor/heroes.vdata');
  select(abilities, VDATA['vendor/abilities.vdata'].needs, 'vendor/abilities.vdata');
  const localization = parse(texts['vendor/citadel_gc_hero_names_english.txt'], false);
  if (localization.Language !== 'english' || !localization.Tokens) throw new Error('Invalid hero localization');
  const ids = new Set();
  const displayNames = new Set();
  const catalog = [];
  for (const [key, hero] of Object.entries(heroes)) {
    if (!key.startsWith('hero_')) continue;
    if (!hero || hero._class !== 'CitadelHeroData_t') throw new Error('Invalid hero record: ' + key);
    if (!Number.isSafeInteger(hero.m_HeroID) || hero.m_HeroID < 0) throw new Error('Invalid hero id: ' + key);
    if (hero.m_HeroID === 0) continue; // Stock hero_base is an inheritance template, not a hero identity.
    if (ids.has(hero.m_HeroID)) throw new Error('Duplicate hero id: ' + hero.m_HeroID);
    ids.add(hero.m_HeroID);
    const names = localization.Tokens;
    const searchToken = typeof hero.m_strHeroSearchName === 'string' ? hero.m_strHeroSearchName.replace(/^#/, '') : '';
    const nameToken = Object.hasOwn(names, key + ':n') ? key : searchToken;
    const name = names[nameToken + ':n'];
    if (typeof name !== 'string' || !name.trim()) throw new Error('Missing hero name: ' + key);
    const displayName = nameToken === key ? name : name + ' (' + key + ')';
    if (displayNames.has(displayName.toLowerCase())) throw new Error('Duplicate hero display name: ' + displayName);
    displayNames.add(displayName.toLowerCase());
    const entry = { id: hero.m_HeroID, key, name: displayName, nameToken: '#' + nameToken };
    entry.portrait = typeof hero.m_strIconImageSmall === 'string' && hero.m_strIconImageSmall ? hero.m_strIconImageSmall : null;
    entry.abilities = [1, 2, 3, 4].map(slot => {
      const name = hero.m_mapBoundAbilities && hero.m_mapBoundAbilities['ESlot_Signature_' + slot];
      const image = abilities[name] && abilities[name].m_strAbilityImage;
      return typeof image === 'string' && image ? image : null;
    });
    for (const [field, output] of [['m_bDisabled', 'disabled'], ['m_bInDevelopment', 'inDevelopment'],
      ['m_bNeedsTesting', 'needsTesting'], ['m_bLimitedTesting', 'limitedTesting']]) {
      if (typeof hero[field] !== 'boolean') throw new Error('Invalid hero flag ' + field + ': ' + key);
      entry[output] = hero[field];
    }
    catalog.push(entry);
  }
  if (!catalog.length) throw new Error('Empty hero catalog');
  catalog.sort((a, b) => a.id - b.id);
  let stylesheet = texts['vendor/unit_status_v2.css'];
  let imports = 0;
  stylesheet = stylesheet.replace(/(@import url\("s2r:\/\/panorama\/styles\/[^"\n]+)\.vcss("\);)/g, (_, start, end) => {
    imports++; return start + '.vcss_c' + end;
  });
  if (imports !== 2) throw new Error('Stock stylesheet import anchors changed: expected 2, found ' + imports);
  stylesheet = rectangularStock(stylesheet);
  return { pin, catalog, stylesheet, menu: texts['vendor/hud_escape_menu.xml'], overlay: texts['vendor/unit_status_overlay_v2.xml'], topbar: texts['vendor/citadel_hud_top_bar.xml'], statusEffect: texts['vendor/citadel_status_effect.xml'] };
}

async function checkUpstream(root, base, out) {
  const { pin } = readPinned(root);
  async function fetchBytes(url) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'HP-Colors-v3-drift-check' } });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) { throw new Error('Upstream check failed: ' + url + ': ' + error.message); }
  }
  const headURL = base ? base + '/commits/HEAD' : 'https://api.github.com/repos/' + pin.repository + '/commits/HEAD';
  const head = JSON.parse((await fetchBytes(headURL)).toString('utf8')).sha;
  if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('Invalid upstream HEAD commit');
  out('HPV3 upstream HEAD=' + head + ' pinned=' + pin.commit);
  const drift = [];
  const steamURL = base ? base + '/raw/' + head + '/game/citadel/steam.inf' : 'https://raw.githubusercontent.com/' + pin.repository + '/' + head + '/game/citadel/steam.inf';
  const upstreamVersion = clientVersion((await fetchBytes(steamURL)).toString('utf8'), steamURL);
  out('HPV3 upstream ClientVersion=' + upstreamVersion + ' pinned=' + pin.clientVersion);
  if (upstreamVersion !== pin.clientVersion) drift.push('steam.inf ClientVersion');
  for (const file of pin.files) {
    const url = base ? base + '/raw/' + head + '/' + file.upstream : 'https://raw.githubusercontent.com/' + pin.repository + '/' + head + '/' + file.upstream;
    const bytes = await fetchBytes(url);
    // An extracted file drifts on any byte of the full upstream file, fields we do not read included.
    const actual = sha256(bytes), expected = VDATA[file.path] ? file.upstreamSha256 : file.sha256;
    const changed = actual !== expected;
    out((changed ? 'DRIFT ' : 'MATCH ') + file.upstream + ' expected=' + expected + ' actual=' + actual);
    if (changed) drift.push(file.path);
    if (changed && VDATA[file.path]) out(file.path + ': ' + extractState(bytes, file.sha256));
  }
  if (drift.length) throw new Error('Upstream game-data drift: ' + drift.join(', ') + '; review/rebase explicitly. Vendored inputs and pin unchanged.');
  out('No upstream drift; vendored inputs and pin unchanged.');
}

// Whether a drifted upstream file needs a rebase of the committed extract or only a new upstreamSha256.
function extractState(bytes, pinned) {
  try {
    return sha256(Buffer.from(extract(bytes.toString('utf8')))) === pinned
      ? 'extract unchanged; only upstreamSha256 needs the new hash' : 'extract would change; rebase it';
  } catch (error) { return 'extract fails: ' + error.message; }
}

// The work behind the command line, for the lane in `root`: lines go to `out` and `warn`; a refusal rejects with the
// message the command line prints. It never writes. Tests call it in process.
async function runCommand(root, args, out = console.log, warn = console.warn) {
  let base, check = false, installed, allowMismatch = false;
  if (args[0] === '--extract' && args.length === 2) {
    const full = lf(fs.readFileSync(path.resolve(args[1]), 'utf8')), small = extract(full);
    out(small.slice(0, -1));
    return warn('upstreamSha256=' + sha256(Buffer.from(full)) + ' sha256=' + sha256(Buffer.from(small)));
  }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--check-upstream') check = true;
    else if (args[i] === '--allow-pin-mismatch') allowMismatch = true;
    else if (args[i] === '--check-installed' && args[i + 1] && !args[i + 1].startsWith('--')) installed = path.resolve(args[++i]);
    else if (args[i] === '--upstream-base' && args[i + 1] && !args[i + 1].startsWith('--')) base = args[++i].replace(/\/$/, '');
    else throw new Error('Unknown or incomplete argument: ' + args[i]);
  }
  if (installed && !check && !base) return checkInstalled(root, installed, allowMismatch, out, warn);
  if (!check || installed || allowMismatch) throw new Error('Pass --check-upstream for the explicit network check, --check-installed <steam.inf> for the offline installed-version check, or --extract <full .vdata>.');
  await checkUpstream(root, base, out);
}
if (require.main === module) runCommand(ROOT, process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { derive, extract, runCommand };

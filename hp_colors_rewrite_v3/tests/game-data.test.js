'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const vm = require('node:vm');
const { loadLayout } = require('./boot-layout');
const { derive, extract, runCommand: gameData } = require('../tools/game-data');
const { runCommand: generator } = require('../tools/generate');
const { buildMenu } = require('../tools/menu-layout');
const { stockLayouts } = require('../tools/lib/stock-layouts');
const root = path.resolve(__dirname, '..');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const pin = () => JSON.parse(fs.readFileSync(path.join(root, 'game-data-pin.json'), 'utf8'));
// The generator's command-line work, called in process: the status and output a child process would end with.
function generate(...args) {
  let stdout = '';
  try { generator(root, args, line => { stdout += line + '\n'; }); return { status: 0, stdout, stderr: '' }; }
  catch (error) { return { status: 1, stdout, stderr: error.message + '\n' }; }
}
// The same for game-data.js.
async function checkData(...args) { return checkLane(root, ...args); }
async function checkLane(lane, ...args) {
  let stdout = '', stderr = '';
  const out = line => { stdout += line + '\n'; }, warn = line => { stderr += line + '\n'; };
  try { await gameData(lane, args, out, warn); return { status: 0, stdout, stderr }; }
  catch (error) { return { status: 1, stdout, stderr: stderr + error.message + '\n' }; }
}
// The real game-data.js command line, without blocking: the upstream fixture serves from this process, and
// independent cases run side by side.
const spawnData = (...args) => spawnLane(root, ...args);
const spawnLane = (lane, ...args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(lane, 'tools/game-data.js'), ...args]);
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('error', reject); child.on('close', status => resolve({ status, stdout, stderr }));
});
function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function copyData(t) {
  const dir = temporary(t);
  fs.copyFileSync(path.join(root, 'game-data-pin.json'), path.join(dir, 'game-data-pin.json'));
  fs.cpSync(path.join(root, 'vendor'), path.join(dir, 'vendor'), { recursive: true });
  return dir;
}
function replacePinned(dir, file, text) {
  fs.writeFileSync(path.join(dir, file), text);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'game-data-pin.json')));
  manifest.files.find(entry => entry.path === file).sha256 = hash(Buffer.from(text));
  fs.writeFileSync(path.join(dir, 'game-data-pin.json'), JSON.stringify(manifest));
}

test('catalog generated from pinned data reaches the real ESC runtime, including prerelease/test heroes', () => {
  const boot = loadLayout('hud_escape_menu.xml');
  boot.includeScripts(); boot.onload();
  const contract = boot.harness.$.HPColorsV3Settings;
  assert.equal(contract.gameDataCommit, pin().commit);
  assert.equal(contract.gameDataClientVersion, pin().clientVersion);
  const catalog = JSON.parse(JSON.stringify(contract.heroes));
  assert.equal(catalog.length, 67);
  assert.deepEqual(catalog, JSON.parse(JSON.stringify(derive(root).catalog)));
  assert.equal(new Set(catalog.map(hero => hero.id)).size, catalog.length);
  assert.equal(new Set(catalog.map(hero => hero.name.toLowerCase())).size, catalog.length);
  assert.equal(catalog.some(hero => hero.key === 'hero_base'), false);
  for (const [key, id, name] of [['hero_baba', 88, 'Baba'], ['hero_deadpack', 78, 'Deadman Danny'],
    ['hero_nurse', 87, 'Nurse Harrow'], ['hero_ratking', 84, 'Rat King'],
    ['hero_chessmaster', 85, 'Solomon'], ['hero_artist', 86, 'Violet']]) {
    const hero = catalog.find(entry => entry.key === key);
    assert.equal(hero.id, id); assert.equal(hero.name, name);
  }
  assert.equal(catalog.find(hero => hero.key === 'hero_genericperson').inDevelopment, true);
  assert.equal(catalog.find(hero => hero.key === 'hero_testhero').id, 83);
  assert.equal(catalog.find(hero => hero.key === 'hero_testhero').name, 'Calico (hero_testhero)');
  console.log('catalog evidence: ' + catalog.length + ' unique heroes loaded in ESC; pinned commit ' + pin().commit);
});

test('pinned hero signature bindings resolve four real ability image paths in the generated runtime catalog', () => {
  const boot = loadLayout('hud_escape_menu.xml'); boot.includeScripts(); boot.onload();
  const hero = boot.harness.$.HPColorsV3Settings.heroes.find(hero => hero.key === 'hero_inferno');
  assert.deepEqual(JSON.parse(JSON.stringify(hero.abilities)), [
    'file://{images}/hud/abilities/inferno_molotov.psd',
    'file://{images}/hud/abilities/inferno_dash.psd',
    'file://{images}/hud/abilities/inferno_deflect.psd',
    'file://{images}/hud/abilities/inferno_bomb.psd',
  ]);
  const artist = boot.harness.$.HPColorsV3Settings.heroes.find(hero => hero.key === 'hero_artist');
  assert.deepEqual(JSON.parse(JSON.stringify(artist.abilities)), [
    'file://{images}/hud/abilities/artist/artist_livingink.psd',
    'file://{images}/hud/abilities/artist/artist_brush.psd',
    'file://{images}/hud/abilities/artist/artist_portrait.psd',
    'file://{images}/hud/abilities/artist/artist_landscape.psd',
  ]);
  assert.equal(artist.inDevelopment, true);
});

test('small portraits are derived from their explicit VData fields', () => {
  const boot = loadLayout('hud_escape_menu.xml'); boot.includeScripts(); boot.onload();
  const heroes = boot.harness.$.HPColorsV3Settings.heroes;
  for (const [key, path] of [['hero_inferno', 'inferno_sm.psd'], ['hero_hornet', 'hornet_sm.png'], ['hero_atlas', 'bull_sm.psd'], ['hero_ghost', 'spectre_sm.psd'], ['hero_artist', 'artist_sm.psd']]) {
    assert.equal(heroes.find(hero => hero.key === key).portrait, 'file://{images}/heroes/' + path);
  }
  // 6807 ships Nurse Harrow's art; the 6790 pin had her record but no portrait or abilities.
  const nurse = heroes.find(hero => hero.key === 'hero_nurse');
  assert.equal(nurse.portrait, 'file://{images}/heroes/nurse_sm.psd');
  assert.deepEqual(JSON.parse(JSON.stringify(nurse.abilities)), [
    'file://{images}/hud/abilities/nurse/leech.psd', 'file://{images}/hud/abilities/nurse/nurse_vapors.psd',
    'file://{images}/hud/abilities/nurse/needle.psd', 'file://{images}/hud/abilities/nurse/medicine_bag.psd',
  ]);
});

// A hero the picker shows (not disabled, needsTesting or limitedTesting) with no portrait or ability
// art means the game-data pin is older than the hero's release (Nurse Harrow at 6790): rebase it.
test('every hero the picker shows has a portrait and four ability images', () => {
  const boot = loadLayout('hud_escape_menu.xml'); boot.includeScripts(); boot.onload();
  const shown = boot.harness.$.HPColorsV3Settings.heroes.filter(hero => !hero.disabled && !hero.needsTesting && !hero.limitedTesting);
  assert.ok(shown.length > 0);
  const incomplete = shown.filter(hero => !hero.portrait || hero.abilities.length !== 4 || hero.abilities.some(image => !image)).map(hero => hero.key);
  assert.equal(incomplete.length, 0, 'rebase the game-data pin; incomplete: ' + incomplete.join(', '));
});

test('missing bound ability records and missing images generate null fallbacks without using nested image fields', t => {
  const dir = copyData(t);
  fs.cpSync(path.join(root, 'panorama'), path.join(dir, 'panorama'), { recursive: true });
  replacePinned(dir, 'vendor/abilities.vdata', '<!-- kv3 encoding:text --> ' +
    '{ generic_data_type="CitadelAbilityVData" ' +
    'ability_incendiary_projectile={ m_strAbilityImage=panorama:"file://{images}/hud/abilities/inferno_molotov.psd" } ' +
    'ability_afterburn={ nested=subclass:{ m_strAbilityImage=panorama:"not-an-ability-image" } } ' +
    'ability_fire_bomb={ m_strAbilityImage=panorama:"" } }');
  const result = generate('--game-data-root', dir, '--output-root', dir);
  assert.equal(result.status, 0, result.stderr);
  const boot = loadLayout('hud_escape_menu.xml', { sourceRoot: dir }); boot.includeScripts(); boot.onload();
  const hero = boot.harness.$.HPColorsV3Settings.heroes.find(hero => hero.key === 'hero_inferno');
  assert.deepEqual(JSON.parse(JSON.stringify(hero.abilities)), [
    'file://{images}/hud/abilities/inferno_molotov.psd', null, null, null,
  ]);
});

test('fresh CLI generation keeps fallback hero names distinct in the real menu VM', t => {
  const dir = temporary(t);
  fs.cpSync(path.join(root, 'panorama'), path.join(dir, 'panorama'), { recursive: true });
  const result = generate('--output-root', dir);
  assert.equal(result.status, 0, result.stderr);
  const boot = loadLayout('hud_escape_menu.xml', { sourceRoot: dir });
  boot.includeScripts(); boot.onload();
  const catalog = boot.harness.$.HPColorsV3Settings.heroes;
  assert.equal(catalog.find(hero => hero.key === 'hero_nano').name, 'Calico');
  assert.equal(catalog.find(hero => hero.key === 'hero_testhero').name, 'Calico (hero_testhero)');
  assert.equal(new Set(catalog.map(hero => hero.name.toLowerCase())).size, catalog.length);
});

test('offline CLI generates pinned stock text with only compiled imports and the exact global baseline suffix', t => {
  const dir = temporary(t);
  const guard = path.join(dir, 'deny-network.cjs');
  fs.writeFileSync(guard, 'const deny = () => { throw new Error("Unexpected network access"); }; global.fetch = deny; require("node:net").connect = deny; require("node:http").request = deny; require("node:https").request = deny;');
  const result = spawnSync(process.execPath, ['--require', guard, path.join(root, 'tools/generate.js'), '--output-root', dir], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const original = fs.readFileSync(path.join(root, 'vendor/unit_status_v2.css'), 'utf8').replace(/\r\n/g, '\n');
  // v2 rectangular baseline: the three stock masks and nine container backers are deleted, and the six
  // relation rules they leave empty are dropped (live 6782: an appended opacity-mask: none does not cancel).
  const mask = '\topacity-mask: url("s2r://panorama/images/hud/healthbar/healthbar_backer_horiz_mask_flipped.vsvg");\n';
  let expected = original.replace(/(@import url\("s2r:\/\/panorama\/styles\/[^"\n]+)\.vcss("\);)/g, '$1.vcss_c$2');
  expected = expected.split(mask).join('').replace('\tbackground-color: rgb(67, 12, 12);\n', '');
  for (const [selector, body] of [['.team1', 'team1ColorDark;'], ['.team2', 'team2ColorDark;'], ['.friend', 'offBlack;\n\tbackground-color: rgb(4, 37, 23);'],
    ['.team_neutral', 'offBlack;'], ['.enemy', '#2f0404;\n\tbackground-color: offBlack;'], ['.enemy.health_critical .ShowCriticalState', 'rgb(47, 4, 4);']]) {
    const rule = '\n' + selector + ' .UnitHealthbarContainer\n{\n\tbackground-color: ' + body + '\n}\n';
    assert.equal(expected.split(rule).length, 2, selector); expected = expected.replace(rule, '');
  }
  assert.equal(fs.readFileSync(path.join(dir, 'panorama/styles/unit_status_v2.css'), 'utf8'), expected);
  assert.equal(generate('--check', '--output-root', dir).status, 0);
});

test('CLI rejects every vendored pin mismatch before writing output and never repairs it', t => {
  const dir = copyData(t);
  for (const entry of pin().files) {
    const file = path.join(dir, entry.path);
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, '\nPIN MISMATCH\n');
    const result = generate('--game-data-root', dir, '--output-root', path.join(dir, 'out'));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Game-data pin mismatch/);
    assert.ok(result.stderr.includes(entry.path));
    assert.ok(result.stderr.includes(entry.sha256));
    assert.equal(fs.existsSync(path.join(dir, 'out')), false);
    assert.equal(fs.readFileSync(file, 'utf8').endsWith('\nPIN MISMATCH\n'), true);
    fs.writeFileSync(file, original);
  }
});

test('CLI fails closed for missing vendor files and invalid pin metadata', t => {
  const dir = copyData(t);
  const file = path.join(dir, 'vendor/heroes.vdata');
  fs.unlinkSync(file);
  let result = generate('--game-data-root', dir, '--output-root', path.join(dir, 'out'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing vendored game-data file: vendor\/heroes.vdata/);
  assert.equal(fs.existsSync(path.join(dir, 'out')), false);
  const manifest = pin();
  delete manifest.files.find(entry => entry.path === 'vendor/abilities.vdata').upstreamSha256;
  fs.writeFileSync(path.join(dir, 'game-data-pin.json'), JSON.stringify(manifest));
  result = generate('--game-data-root', dir, '--output-root', path.join(dir, 'out'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid game-data pin entry: vendor\/abilities.vdata/);
  manifest.commit = 'master';
  fs.writeFileSync(path.join(dir, 'game-data-pin.json'), JSON.stringify(manifest));
  result = generate('--game-data-root', dir, '--output-root', path.join(dir, 'out'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid game-data pin manifest/);
});

test('CLI parses top-level KV3 identities only and rejects malformed data, duplicate ids and missing names', t => {
  const dir = copyData(t);
  const output = path.join(dir, 'out');
  const header = '<!-- kv3 encoding:text -->\n';
  const body = '{ generic_data_type="CitadelHeroData_t" hero_baba={ _class="CitadelHeroData_t" m_HeroID=88 m_bDisabled=false m_bInDevelopment=true m_bNeedsTesting=true m_bLimitedTesting=false m_strHeroSearchName="" m_strIconImageSmall=panorama:"" m_mapBoundAbilities={ ESlot_Signature_1="a" ESlot_Signature_2="b" ESlot_Signature_3="c" ESlot_Signature_4="d" } nested={ hero_fake={ _class="CitadelHeroData_t" m_HeroID=999 } } reference=resource_name:"hero_fake" } }';
  replacePinned(dir, 'vendor/heroes.vdata', header + body);
  let result = generate('--game-data-root', dir, '--output-root', output);
  assert.equal(result.status, 0, result.stderr);
  const scope = { $: {} };
  vm.runInNewContext(fs.readFileSync(path.join(output, 'panorama/scripts/hp_colors_v3_settings.js'), 'utf8'), scope);
  const catalog = JSON.parse(JSON.stringify(scope.$.HPColorsV3Settings.heroes));
  assert.deepEqual(catalog.map(hero => hero.key), ['hero_baba']);
  assert.equal(catalog[0].inDevelopment, true);
  for (const [text, message] of [[header + body.slice(0, -1), /KV3/],
    [header + body.replace('reference=', 'm_HeroID=89 reference='), /Duplicate/],
    [header + body.slice(0, -1) + ' hero_nurse={ _class="CitadelHeroData_t" m_HeroID=88 } }', /Duplicate hero id/],
    [header + body.replace('hero_baba=', 'hero_no_localization='), /Missing hero name/]]) {
    replacePinned(dir, 'vendor/heroes.vdata', text);
    result = generate('--game-data-root', dir, '--output-root', path.join(dir, 'bad'));
    assert.equal(result.status, 1, text);
    assert.match(result.stderr, message);
    assert.equal(fs.existsSync(path.join(dir, 'bad')), false);
  }
});

test('CLI rejects missing or ambiguous stock-layout patch anchors before writing any generated output', t => {
  const dir = copyData(t), bad = path.join(dir, 'bad');
  // Every anchor goes through the patcher the generator runs; only the wiring to the command needs whole runs.
  const gameData = derive(root), read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const stockIds = new Set([...gameData.menu.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]));
  const menu = buildMenu(read('settings/schema.json'), null, stockIds, read('settings/record.json').release, read('settings/news.json'));
  assert.doesNotThrow(() => stockLayouts(gameData, menu));
  const layouts = [
    ['vendor/hud_escape_menu.xml', 'menu', ['citadel_base_styles.vcss', 'hud_escape_menu.vcss', '</styles>',
      '<CitadelHudEscapeMenu oncancel="CitadelResumePlaying()">', '<Panel id="EscapeBackground" onactivate="CitadelResumePlaying()" />',
      'id="EscapeButton" action="MenuBack" onactivate="CitadelResumePlaying()"', '<Panel class="SettingsRow">', '</CitadelHudEscapeMenu>']],
    ['vendor/unit_status_overlay_v2.xml', 'overlay', ['unit_status_v2.vcss', '</styles>']],
    ['vendor/citadel_hud_top_bar.xml', 'topbar', ['citadel_base_styles.vcss', 'hud_common.vcss', 'citadel_hud_top_bar.vcss', 'unit_status_icons.vcss', '</styles>', '<CitadelHudTopBar hittest="false">']],
    ['vendor/citadel_status_effect.xml', 'statusEffect', ['citadel_base_styles.vcss', 'unit_status_icons.vcss', 'citadel_status_effect.vcss', '</styles>']],
  ];
  for (const [index, [file, field, anchors]] of layouts.entries()) {
    const original = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    for (const anchor of anchors) {
      assert.ok(original.includes(anchor), file + ' has ' + anchor);
      for (const text of [original.replace(anchor, 'MISSING_ANCHOR'), original + anchor])
        assert.throws(() => stockLayouts({ ...gameData, [field]: text }, menu), /Stock layout patch anchor/, file + ' ' + anchor);
    }
    // Whole command, one case per layout: it refuses and writes nothing. The first runs as a real process.
    replacePinned(dir, file, original + anchors[0]);
    const args = ['--game-data-root', dir, '--output-root', bad];
    const result = index ? generate(...args) : spawnSync(process.execPath, [path.join(root, 'tools/generate.js'), ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1, file);
    assert.match(result.stderr, /Stock layout patch anchor/);
    assert.equal(fs.existsSync(bad), false);
    replacePinned(dir, file, original);
  }
});

test('a VData extract keeps the read fields in the game\'s own text, extracts to itself and fails on a missing field', async t => {
  const dir = copyData(t);
  for (const [file, field] of [['vendor/heroes.vdata', 'm_strIconImageSmall'], ['vendor/abilities.vdata', 'm_strAbilityImage']]) {
    const small = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(extract(small), small, file);
    // A fuller file with Windows line ends: unread fields inside a kept block and a whole unread block.
    const full = small.replace('\n\t{\n', '\n\t{\n\t\tm_unread = \n\t\t{\n\t\t\tm_x = [ 1, 2 ]\n\t\t}\n')
      .replace(/\n\}\n$/, '\n\tunread_block = \n\t{\n\t\tm_x = 1\n\t}\n}\n');
    const source = path.join(dir, 'full.vdata');
    fs.writeFileSync(source, full.replace(/\n/g, '\r\n'));
    const result = await checkData('--extract', source);
    assert.deepEqual(result, { status: 0, stdout: small, stderr: 'upstreamSha256=' + hash(full) + ' sha256=' + hash(small) + '\n' }, file);
    const renamed = small.replaceAll(field + ' ', 'm_renamed ');
    assert.throws(() => extract(renamed), new RegExp('Missing field ' + field + ' in ' + file));
    replacePinned(dir, file, renamed);
    assert.throws(() => derive(dir), new RegExp('Missing field ' + field + ' in ' + file));
    replacePinned(dir, file, small);
  }
});

test('a VData extract keeps a root or ability key that has a dot', () => {
  for (const [file, record] of [['vendor/heroes.vdata', '"hero_test.v2" = \n\t{\n\t\tm_HeroID = 999'],
    ['vendor/abilities.vdata', '"ability_test.v2" = \n\t{\n\t\tm_strAbilityImage = "x"']]) {
    const small = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    const dotted = small.replace(/\n\}\n$/, '\n\t' + record + '\n\t}\n}\n');
    assert.equal(extract(dotted), dotted, file);
  }
});

test('--extract of a file without a final newline keeps the last brace', async t => {
  const small = fs.readFileSync(path.join(root, 'vendor/heroes.vdata'), 'utf8').replace(/\r\n/g, '\n');
  const source = path.join(temporary(t), 'full.vdata');
  fs.writeFileSync(source, small.slice(0, -1));
  const result = await checkData('--extract', source);
  assert.equal(result.stdout, small);
  assert.ok(result.stderr.endsWith('sha256=' + hash(small) + '\n'), result.stderr);
});

// A lane copy whose pin names a fuller upstream .vdata than its extract: the extract plus one field nothing reads.
async function driftFixture(t, mode) {
  const lane = copyData(t);
  fs.cpSync(path.join(root, 'tools'), path.join(lane, 'tools'), { recursive: true });
  const manifest = pin(), served = new Map();
  for (const entry of manifest.files) {
    let text = fs.readFileSync(path.join(root, entry.path), 'latin1').replace(/\r\n/g, '\n');
    if (entry.upstreamSha256) {
      text = text.replace('\n\t{\n', '\n\t{\n\t\tm_flUnread = 1\n');
      entry.upstreamSha256 = hash(Buffer.from(text, 'latin1'));
    }
    const abilities = entry.path.endsWith('abilities.vdata');
    if (mode === 'drift' && entry.path.endsWith('unit_status_v2.css') ||
        mode === 'topbar-drift' && entry.path.endsWith('citadel_hud_top_bar.xml')) text += '\nchanged';
    if (abilities && mode === 'ability-drift') text = text.replace('m_strAbilityImage = panorama:"', '$&changed_');
    if (abilities && mode === 'unread-drift') text = text.replace('m_flUnread = 1', 'm_flUnread = 2');
    if (abilities && mode === 'renamed-field') text = text.replaceAll('m_strAbilityImage ', 'm_renamed ');
    served.set(entry.upstream, Buffer.from(text, 'latin1'));
  }
  fs.writeFileSync(path.join(lane, 'game-data-pin.json'), JSON.stringify(manifest));
  const head = '1234567890abcdef1234567890abcdef12345678';
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === '/commits/HEAD') return res.end(JSON.stringify({ sha: head }));
    if (req.url === '/raw/' + head + '/game/citadel/steam.inf') {
      return res.end('ClientVersion=' + manifest.clientVersion + '\n');
    }
    const bytes = served.get(req.url.slice(('/raw/' + head + '/').length));
    if (!bytes || mode === 'unavailable') { res.statusCode = 404; return res.end('missing'); }
    res.end(bytes);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const files = ['game-data-pin.json', ...manifest.files.map(file => file.path)];
  const hashes = () => files.map(file => hash(fs.readFileSync(path.join(lane, file))));
  const before = hashes();
  // Drift goes through the real command line (exit code, message, pin untouched); the other modes run in process.
  const args = ['--check-upstream', '--upstream-base', 'http://127.0.0.1:' + server.address().port];
  const result = await (mode === 'drift' ? spawnLane(lane, ...args) : checkLane(lane, ...args));
  assert.deepEqual(hashes(), before);
  assert.equal(requests.filter(url => url === '/commits/HEAD').length, 1);
  assert.ok(requests.slice(1).every(url => url.startsWith('/raw/' + head + '/')));
  return result;
}
for (const mode of ['same', 'drift', 'topbar-drift', 'ability-drift', 'unread-drift', 'renamed-field', 'unavailable']) {
  test('explicit CLI upstream check reports ' + mode + ' without changing the pin', async t => {
    const result = await driftFixture(t, mode);
    assert.equal(result.status, mode === 'same' ? 0 : 1, result.stderr);
    assert.match(result.stdout, /1234567890abcdef1234567890abcdef12345678/);
    assert.match(result.stdout, new RegExp('upstream ClientVersion=' + pin().clientVersion));
    if (mode === 'same') assert.match(result.stdout, /No upstream drift/);
    if (mode === 'drift') {
      assert.match(result.stderr, /Upstream game-data drift/);
      assert.match(result.stdout, /DRIFT.*unit_status_v2.css/);
      assert.match(result.stdout, /expected=[0-9a-f]{64} actual=[0-9a-f]{64}/);
    }
    if (mode === 'topbar-drift') {
      assert.match(result.stderr, /Upstream game-data drift/);
      assert.match(result.stdout, /DRIFT.*citadel_hud_top_bar.xml/);
    }
    const states = { 'ability-drift': 'extract would change', 'unread-drift': 'extract unchanged',
      'renamed-field': 'extract fails: Missing field m_strAbilityImage' };
    if (states[mode]) {
      assert.match(result.stderr, /Upstream game-data drift/);
      assert.match(result.stdout, /DRIFT.*abilities.vdata/);
      assert.ok(result.stdout.includes('vendor/abilities.vdata: ' + states[mode]), result.stdout);
    }
    if (mode === 'unavailable') assert.match(result.stderr, /HTTP 404/);
    console.log('drift CLI evidence (' + mode + '): exit=' + result.status + '\n' + result.stdout + result.stderr);
  });
}

test('installed-version CLI accepts matching/missing installs and fails closed unless mismatch is explicitly allowed', async t => {
  // Five independent child processes (under the cap of six), each with its own install folder.
  const cli = (text, ...args) => {
    const file = path.join(temporary(t), 'steam.inf');
    if (text !== null) fs.writeFileSync(file, text);
    return spawnData('--check-installed', file, ...args);
  };
  const newer = 'ClientVersion=' + (pin().clientVersion + 1) + '\n';
  const [missing, matching, mismatch, allowed, malformed] = await Promise.all([
    cli(null),
    cli('ClientVersion=' + pin().clientVersion + '\n'),
    cli(newer),
    cli(newer, '--allow-pin-mismatch'),
    cli('ClientVersion=invalid\n', '--allow-pin-mismatch'),
  ]);
  assert.equal(missing.status, 0, 'missing install supports offline builds');
  assert.equal(matching.status, 0);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /Installed game ClientVersion mismatch/);
  assert.ok(mismatch.stderr.includes('pinned=' + pin().clientVersion));
  assert.match(mismatch.stderr, /--allow-pin-mismatch/);
  assert.equal(allowed.status, 0);
  assert.match(allowed.stderr, /WARNING.*ClientVersion mismatch/);
  assert.equal(malformed.status, 1, 'override cannot hide malformed metadata');
});

test('pinned topbar generation boots the independent HUD timer from reviewed game data',()=>{
  assert.ok(pin().files.some(entry=>entry.path==='vendor/citadel_hud_top_bar.xml'),'topbar must be vendored and hashed');
  const top=loadLayout('citadel_hud_top_bar.xml');
  top.includeScripts();
  assert.ok(top.harness.$.HPColorsV3Timers);
  assert.equal(top.harness.contextPanel.BHasClass('HPColorsV3TimersTopBar'),true);
  assert.equal(top.harness.handlerEntries.filter(entry=>entry.channel==='ClientUI_FireOutput').length,1);
});

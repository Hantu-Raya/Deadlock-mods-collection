'use strict';
// The vendored HP canvas shader: the staged files are exactly what the manifest pins, they were exported from the
// current settings/window.json and shader sources, and a changed stock input is reported with the command that
// regenerates them. No game install is needed.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { canvasShaderFiles, checkCanvasShaderInputs } = require('../tools/lib/canvas-shader');

const root = path.resolve(__dirname, '..');
const vendor = path.join(root, 'vendor/canvas-shader');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const manifest = () => JSON.parse(fs.readFileSync(path.join(vendor, 'manifest.json'), 'utf8'));
const contract = () => JSON.parse(fs.readFileSync(path.join(root, 'settings/window.json'), 'utf8'));
const SOURCES = ['research/canvas-shader/canvas_window.hlsl', 'research/canvas-shader/canvas_shader.py',
  'research/canvas-shader/canvas_vulkan.py'];
const EXPECTED = [
  'dev/panorama_world_panel_default.vmat_c',
  'shaders/vfx/hpv3_canvas.ini',
  'shaders/vfx/hpv3_canvas_pc_50_features.vcs',
  'shaders/vfx/hpv3_canvas_pc_50_ps.vcs',
  'shaders/vfx/hpv3_canvas_pc_50_vs.vcs',
  'shaders/vfx/hpv3_canvas_vulkan_50_features.vcs',
  'shaders/vfx/hpv3_canvas_vulkan_50_ps.vcs',
  'shaders/vfx/hpv3_canvas_vulkan_50_vs.vcs',
];

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hpv3-canvas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A v2 directory VPK as the game ships it: entries inside the file, an empty one at offset 0xFFFFFFFF, and
// undeclared key bytes at the end.
function vpk(file, entries) {
  const tree = [], data = [];
  let offset = 0;
  for (const [name, bytes] of Object.entries({ ...entries, 'shaders/vfx/empty.ini': Buffer.alloc(0) })) {
    const { dir, name: stem, ext } = path.posix.parse(name);
    const head = Buffer.alloc(18);
    head.writeUInt16LE(0x7fff, 6);
    head.writeUInt32LE(bytes.length ? offset : 0xffffffff, 8);
    head.writeUInt32LE(bytes.length, 12);
    head.writeUInt16LE(0xffff, 16);
    tree.push(Buffer.from(`${ext.slice(1)}\0${dir}\0${stem}\0`), head, Buffer.from('\0\0'));
    data.push(bytes);
    offset += bytes.length;
  }
  const body = Buffer.concat([...tree, Buffer.from('\0')]);
  const header = Buffer.alloc(28);
  header.writeUInt32LE(0x55aa1234, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(body.length, 8);
  header.writeUInt32LE(offset, 12);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([header, body, ...data, Buffer.alloc(1062, 0x30)]));
}

// A project root whose manifest pins made-up stock inputs, and a game folder that holds them.
function fixture(t) {
  const dir = temp(t);
  fs.cpSync(vendor, path.join(dir, 'vendor/canvas-shader'), { recursive: true });
  for (const file of ['settings/window.json', ...SOURCES]) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  const data = manifest();
  const paks = {};
  data.stock = data.stock.map(input => {
    const bytes = Buffer.from('stock ' + input.path);
    (paks[input.vpk] ||= {})[input.path] = bytes;
    return { ...input, sha256: hash(bytes) };
  });
  fs.writeFileSync(path.join(dir, 'vendor/canvas-shader/manifest.json'), JSON.stringify(data));
  const write = () => { for (const [name, entries] of Object.entries(paks)) vpk(path.join(dir, 'game', name), entries); };
  write();
  return { dir, paks, write, command: data.regenerate, citadel: path.join(dir, 'game/citadel') };
}

test('the staged files are the whole vendored shader, byte for byte as pinned', () => {
  const files = canvasShaderFiles();
  assert.deepEqual(files.map(file => file.path), EXPECTED);
  const pinned = manifest();
  for (const file of files) {
    assert.equal(hash(file.bytes), pinned.files.find(entry => entry.path === file.path).sha256);
    assert.ok(fs.readFileSync(file.source).equals(file.bytes));
  }
  const onDisk = fs.readdirSync(vendor, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => path.relative(vendor, path.join(entry.parentPath, entry.name)).replace(/\\/g, '/'))
    .filter(name => name !== 'manifest.json' && name !== '.gitattributes').sort();
  assert.deepEqual(onDisk, EXPECTED, 'no unpinned file in the folder');
  assert.deepEqual(pinned.stock.map(input => input.path).sort(), [
    'dev/panorama_world_panel_default.vmat_c', 'shaders/vfx/pbr_pc_50_features.vcs',
    'shaders/vfx/pbr_pc_50_ps.vcs', 'shaders/vfx/pbr_pc_50_vs.vcs', 'shaders/vfx/pbr_vulkan_50_features.vcs',
    'shaders/vfx/pbr_vulkan_50_ps.vcs', 'shaders/vfx/pbr_vulkan_50_vs.vcs']);
});

test('the export is of the current window contract and shader sources', () => {
  const { build } = manifest();
  assert.deepEqual(build.window, contract());
  assert.deepEqual(build.sources.map(source => source.path), SOURCES);
  for (const source of build.sources) {
    assert.equal(source.sha256, hash(fs.readFileSync(path.join(root, source.path), 'utf8').replace(/\r\n/g, '\n')), source.path);
  }
});

test('the offline checks passed on exactly these sources: python research/canvas-shader/canvas_shader.py (Windows, 4 minutes)', () => {
  const checked = JSON.parse(fs.readFileSync(path.join(root, 'research/canvas-shader/checked.json'), 'utf8'));
  assert.deepEqual(checked.window, contract(), 'settings/window.json changed since');
  assert.deepEqual(checked.sources.map(source => path.basename(source.path)).slice(0, SOURCES.length), SOURCES.map(file => path.basename(file)));
  for (const source of checked.sources) {
    assert.equal(source.sha256, hash(fs.readFileSync(path.join(root, source.path), 'utf8').replace(/\r\n/g, '\n')), source.path + ' changed since');
  }
});

test('the marker of the most regions fits the canvas, and every mode and body height has a block value', () => {
  const { canvas: [width], marker, regions, body, follow, modes } = contract();
  assert.ok(marker.left + marker.size * (marker.head + marker.region * regions.most) <= width);
  // 6 bits a block: the modes are told apart, the head stands from 32 units over the panel's centre to 31 under it, and the
  // ground up to 126 further down, in even steps.
  assert.deepEqual(Object.values(modes), [0, 1, 2, 3]);
  assert.equal(modes.plain, 0, 'a horizontal layout writes 0 and draws what it drew before');
  assert.ok(body.leastScale > 0 && body.leastScale <= 1 && body.mostScale >= 1, 'a hero seen level at full size leaves the column as it is');
  // The bar and everything on it lean with the hero up to leanFull degrees and stand upright again from leanNone.
  assert.ok(follow.leanFull < follow.leanNone && follow.leanNone <= 90 && follow.leanMost <= 90 && follow.leanShare <= 1, 'the lean comes and goes once');
  assert.ok(follow.keepFrom < follow.keepFull && follow.widest >= 1, 'the space to the hero grows, and is never less than he is wide');
  for (const block of [-32 + body.heightBias, 31 + body.heightBias, 126 / body.bodyStep])
    assert.ok(Number.isInteger(block) && block >= 0 && block < 64, 'block ' + block);
});

test('a window.json or shader source that differs from the export stops staging and names the command', t => {
  const { dir, command } = fixture(t);
  assert.equal(canvasShaderFiles(dir).length, EXPECTED.length);
  const window = contract();
  const edits = { 'settings/window.json': [{ scaleSteps: 17 }, { body: { ...window.body, mostScale: 4 } },
    { follow: { ...window.follow, leanShare: 0.5 } },
    { modes: { ...window.modes, left: 3, right: 2 } }].map(change => () => JSON.stringify({ ...window, ...change })) };
  for (const file of ['settings/window.json', ...SOURCES]) {
    const target = path.join(dir, file), text = fs.readFileSync(target, 'utf8');
    for (const changed of edits[file] || [() => text + '\n']) {
      fs.writeFileSync(target, changed());
      assert.throws(() => canvasShaderFiles(dir), error => error.message.includes(file) && error.message.includes(command), file);
    }
    fs.writeFileSync(target, text);
  }
  // Line ends are not a change.
  for (const file of SOURCES) {
    const target = path.join(dir, file);
    fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  assert.equal(canvasShaderFiles(dir).length, EXPECTED.length);
});

test('a changed or missing vendored file stops staging and names the command', t => {
  const { dir, command } = fixture(t);
  const file = path.join(dir, 'vendor/canvas-shader/shaders/vfx/hpv3_canvas_pc_50_ps.vcs');
  fs.appendFileSync(file, 'x');
  assert.throws(() => canvasShaderFiles(dir), error => error.message.includes('hpv3_canvas_pc_50_ps.vcs') && error.message.includes(command));
  fs.rmSync(file);
  assert.throws(() => canvasShaderFiles(dir), error => error.message.includes('Missing') && error.message.includes(command));
});

test('stock inputs that match the manifest pass', t => {
  const { dir, citadel } = fixture(t);
  assert.equal(checkCanvasShaderInputs({ citadel, root: dir }).checked, true);
});

test('a changed or removed stock input is named with the regeneration command', t => {
  const { dir, citadel, paks, write, command } = fixture(t);
  paks['citadel/shaders_pc_dir.vpk']['shaders/vfx/pbr_pc_50_ps.vcs'] = Buffer.from('a game update');
  delete paks['citadel/pak01_dir.vpk']['dev/panorama_world_panel_default.vmat_c'];
  write();
  assert.throws(() => checkCanvasShaderInputs({ citadel, root: dir }), error => {
    assert.match(error.message, /pbr_pc_50_ps\.vcs changed/);
    assert.match(error.message, /panorama_world_panel_default\.vmat_c is gone/);
    assert.ok(!error.message.includes('pbr_pc_50_vs.vcs'), 'unchanged inputs are not named');
    assert.ok(error.message.includes(command));
    return true;
  });
});

test('without an install nothing is compared', t => {
  const { dir } = fixture(t);
  assert.equal(checkCanvasShaderInputs({ citadel: null, root: dir }).checked, false);
});

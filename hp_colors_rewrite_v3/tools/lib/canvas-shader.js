'use strict';
// The private HP canvas shader (DX11 and Vulkan, window mode) in vendor/canvas-shader/: the files a build stages, and whether the
// installed game still has the stock files they were made from. manifest.json pins the files, the stock inputs and
// the shader sources by sha256, holds the settings/window.json it was exported with and the command that regenerates
// the folder.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { sha256, isHex64 } = require('./pin');
const { parseVpk, entryData } = require('../vpk-check');
const source2 = require('../../../tools/source2');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = 'vendor/canvas-shader';
const WINDOW = 'settings/window.json';
// What research/canvas-shader/canvas_shader.py export builds the files from, besides the window contract.
const SOURCES = ['canvas_window.hlsl', 'canvas_shader.py', 'canvas_vulkan.py'].map(name => 'research/canvas-shader/' + name);

function readManifest(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, DIR, 'manifest.json'), 'utf8'));
  const listed = list => Array.isArray(list) && list.length > 0 &&
    list.every(file => typeof file.path === 'string' && !file.path.split('/').includes('..') && isHex64(file.sha256));
  if (typeof manifest.regenerate !== 'string' || !listed(manifest.files) || !listed(manifest.stock) ||
      !manifest.stock.every(file => typeof file.vpk === 'string') || !listed(manifest.build?.sources) ||
      !isDeepStrictEqual(manifest.build.sources.map(file => file.path), SOURCES) ||
      typeof manifest.build.window !== 'object') throw new Error('Invalid ' + DIR + '/manifest.json');
  return manifest;
}

// Throws when the contract or a shader source changed after the export. Sources are compared with LF line ends.
function checkExportedFrom(root, manifest) {
  const stale = what => { throw new Error(`${what} differs from what ${DIR} was exported with; regenerate with: ${manifest.regenerate}`); };
  if (!isDeepStrictEqual(JSON.parse(fs.readFileSync(path.join(root, WINDOW), 'utf8')), manifest.build.window)) stale(WINDOW);
  for (const source of manifest.build.sources) {
    const text = fs.readFileSync(path.join(root, source.path), 'latin1').replace(/\r\n/g, '\n');
    if (sha256(Buffer.from(text, 'latin1')) !== source.sha256) stale(source.path);
  }
}

// The repo reader is strict about our own paks and rejects two things Valve's carry: a public key and signature after
// the sections the v2 header declares, and empty files at offset 0xFFFFFFFF. It gets the declared length, and empty
// entries moved to offset 0.
function readGameVpk(file) {
  const bytes = fs.readFileSync(file);
  const v2 = bytes.length >= 28 && bytes.readUInt32LE(4) === 2;
  const declared = v2 ? [8, 12, 16, 20, 24].reduce((sum, at) => sum + bytes.readUInt32LE(at), 28) : bytes.length;
  let at = v2 ? 28 : 12;
  const name = () => {
    const end = bytes.indexOf(0, at), length = end - at;
    at = end + 1;
    return length > 0;
  };
  // Tree: extension, folder, file name, each level ended by an empty string; an entry is 18 bytes plus its preload.
  while (name()) while (name()) while (name()) {
    if (bytes.readUInt32LE(at + 12) === 0) bytes.writeUInt32LE(0, at + 8);
    at += 18 + bytes.readUInt16LE(at + 4);
  }
  return parseVpk(bytes.subarray(0, declared), file);
}

// [{ path, source, bytes }]: path inside the VPK, the vendored file to copy from, and its verified bytes.
function canvasShaderFiles(root = ROOT) {
  const manifest = readManifest(root);
  checkExportedFrom(root, manifest);
  return manifest.files.map(file => {
    const source = path.join(root, DIR, ...file.path.split('/'));
    let bytes;
    try { bytes = fs.readFileSync(source); }
    catch (error) { throw new Error(`Missing canvas shader file ${DIR}/${file.path} (${error.code}); regenerate with: ${manifest.regenerate}`); }
    if (sha256(bytes) !== file.sha256) {
      throw new Error(`Canvas shader file ${DIR}/${file.path} does not match its manifest; regenerate with: ${manifest.regenerate}`);
    }
    return { path: file.path, source, bytes };
  });
}

// Compares the stock inputs under `game` (the folder that holds citadel/) with the manifest. Throws, naming every
// input that differs and the regeneration command. Without an install nothing is compared: { checked: false }.
// citadel = the installed game/citadel; by default the one tools/source2 finds.
function checkCanvasShaderInputs({ citadel, root = ROOT } = {}) {
  const manifest = readManifest(root);
  const dir = citadel === undefined ? source2.findDeadlock(source2.nodeDeps()).citadel : citadel;
  if (!dir) return { checked: false, message: 'Deadlock not found; canvas shader stock inputs not compared' };
  const paks = new Map(), differing = [];
  for (const input of manifest.stock) {
    const file = path.join(path.dirname(dir), ...input.vpk.split('/'));
    if (!paks.has(file)) paks.set(file, readGameVpk(file));
    const pak = paks.get(file);
    const entry = pak.entries.find(candidate => candidate.path === input.path);
    if (!entry) differing.push(`${input.vpk}: ${input.path} is gone`);
    else if (sha256(entryData(pak, entry)) !== input.sha256) differing.push(`${input.vpk}: ${input.path} changed`);
  }
  if (differing.length) {
    throw new Error(`Canvas shader is stale (made from ClientVersion ${manifest.clientVersion}): ${differing.join('; ')}.` +
      ` Regenerate with: ${manifest.regenerate}`);
  }
  return { checked: true, message: `Canvas shader stock inputs match (${manifest.stock.length} files)` };
}

module.exports = { canvasShaderFiles, checkCanvasShaderInputs };

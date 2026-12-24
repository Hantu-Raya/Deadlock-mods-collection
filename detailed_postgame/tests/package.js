// What the pak ships: its own files only, the credit strip, no observer extras, and the replay shader.
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { deq, MODULE, REPO, readRaw, read, script, cssBody, check, PREFS_URL, findAll } = require("./harness.js");
const { SHIPPED, pgMatch, boardWorld, present, noBoardErrors } = require("./board-world.js");
const { RP_VOL_SPAN } = require("./replay-world.js");

// ---------------------------------------------------------------- standalone pak (pak11)

// The MATCH REPLAY page's images (gen-replay-volume.py, gen-replay-nav.py) and its carousel screen in the page override (the last screen).
const REPLAY_IMAGES = ["rp_nav", "rp_hole", "rp_blank", "rp_ab_0", "rp_ab_2", "rp_ab_3"].concat(Array.from({ length: 47 }, (_, t) => `rp_vol_${t}`));
const REPLAY_SCREEN = '\t\t\t\t\t<Panel id="ReplayScreen" class="PostGameScreen Replay" acceptsfocus="true" navclass="MatchReplay" navtooltip="Match Replay">\n' +
  '\t\t\t\t\t\t<Panel class="ScoreboardBackground" />\n\t\t\t\t\t</Panel>\n';

check("replay shader: pak11 ships the patched Panorama pixel shaders, and the script, the layer textures and the shader agree on their layout", () => {
  // How it could fail: the build forgets raw/ or one renderer's file in it (the SHADER switch draws the stock `hue`
  // blend: grey squares); the layer packing, the texture size or the layer count change on one side only (a panel reads
  // another layer's bit: floors in the air); the Image loses its `hue` blend mode (no shader runs).
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (!e.name.startsWith(".")) files.push(path.relative(path.join(MODULE, "raw"), full).replace(/\\/g, "/"));
    }
  };
  walk(path.join(MODULE, "raw"));
  deq(files.sort(), ["shaders/vfx/panorama_pc_50_ps.vcs", "shaders/vfx/panorama_vulkan_50_ps.vcs"], "raw/ is the two shader files only, DX11 and Vulkan");
  for (const file of files) assert.ok(fs.statSync(path.join(MODULE, "raw", file)).size > 10000, `raw/${file}: not a whole shader file`);
  const build = fs.readFileSync(path.join(REPO, "build_detailed_postgame.ps1"), "utf8");
  assert.match(build, /\$raw = @\('shaders\/vfx\/panorama_pc_50_ps\.vcs', 'shaders\/vfx\/panorama_vulkan_50_ps\.vcs'\)/,
    "build_detailed_postgame.ps1: $raw does not ship both shader files, DX11 and Vulkan");
  assert.match(build, /\$images = @\('rp_nav', 'rp_hole', 'rp_blank', 'rp_ab_0', 'rp_ab_2', 'rp_ab_3'\) \+ @\(0\.\.46 \| ForEach-Object \{ "rp_vol_\$_" \}\)/, "the build compiles the layers");
  const gen = readRaw("scripts/gen-replay-shader.py");
  const [, tex, layers, pt] = gen.match(/^VOL_TEX, LAYERS, PT, GS = (\d+), (\d+), (\d+), \d+$/m) || [];
  assert.ok(tex, "gen-replay-shader.py: VOL_TEX, LAYERS, PT, GS");
  assert.match(gen, /^STOCK_MD5 = "9f68f36bcb6cfe792c50a3de8a9cb59c"/m, "made from the stock file of builds 6913-6915");
  const js = script("pg_replay.js");
  const vol = JSON.parse(js.match(/const VOL = (\{.*\});/)[1]);
  const volGen = readRaw("scripts/gen-replay-volume.py");
  assert.deepEqual([vol.tex, vol.layers, vol.perTex], [+tex, +layers, +pt], "the script's VOL = the shader's constants");
  assert.match(volGen, new RegExp(`^PER_TEX = ${pt}\\b`, "m"), "gen-replay-volume.py packs the same way");
  assert.ok(vol.perTex === 1 && vol.textures === vol.layers, "every layer has its own texture: coverage, value, light");
  assert.equal(vol.roof, Math.floor((256 - vol.z0) / vol.dz) + 1, "roof colours start above the street's layer");
  const hlsl = readRaw("scripts/shader/buildings.hlsl");
  assert.match(hlsl, /\+ v1\.r\) \* \(LAYERS \* SA\)/, "the layer's number rides in the wash's red, (layer + 1) / LAYERS");
  assert.match(gen, new RegExp(`"LAYERS": f"\\{LAYERS\\}\\.0",`), "the colour ramp's unit");
  // the outline is a distance (red), apart from the height (green): both sampled bilinearly, a sample solid when it
  // is inside the outline and under the surface (to build 7 one value was both: the comb under diagonal roof rims)
  assert.match(hlsl, /float3 s = t0\.SampleLevel\(s0, uv, 0\)\.rgb;\s+float2 q = s\.rg;/, "coverage, value and light in one bilinear sample; the previous sample is kept");
  assert.match(hlsl, /\[loop\] while \(i < n && \(s\.r < 0\.5 \|\| s\.g < VTOP - k \* i\)\) \{/, "the slab is ray-marched (walls solid from any tilt): solid = inside the outline and under the surface");
  assert.match(hlsl, /q = s\.rg;\s+i = min\(i \+ max\(s\.r \* \(-SD2 \/ TEX\) \+ 0\.5 \* SD2 \/ TEX, HS \/ TEX\), n\);/, "outside the outline the step is the distance to it, inside HS; the last sample on the slab's bottom");
  assert.match(hlsl, /if \(min\(s\.r, s\.g\) < VBASE\) discard;/, "a miss shows the layers below");
  assert.match(gen, /"VBASE": "0\.5"/, "one compare for the outline (0.5) and the slab's bottom (VBASE): they must be equal");
  assert.match(hlsl, /float j = t0\.SampleLevel\(s0, uv \+ st \* \(i \+ 0\.5 \/ TEX\), 0\)\.g - q\.g;/, "the value's rise from the previous sample to half a texel ahead");
  assert.match(hlsl, /float w = saturate\(min\(s\.g < VCOV && q\.r >= 0\.5 \? 1 - JB \+ j \* JA : 1, n \* \(WK \* TEX\)\)\);/,
    "a wall came in through the outline's side (the previous sample outside), a face inside an outline climbs, a cut solid is over VCOV; else a roof. The walls' tone fades in with the tilt (no dark slivers round the buildings in 2D)");
  assert.match(hlsl, /lerp\(s\.b, 0\.5 \* W0, w\)/, "a roof x the map's hillshade (the texture's blue, 0.5 flat); a wall, a face and a cut solid the walls' tone");
  assert.match(gen, /tuple\(2 \* f\(a, /, "the colours are doubled for the light's 0.5 on flat ground");
  // the light channel of the street's texture (layer 11): flat ground, 0.5 (sRGB byte 188), or the walls' tone under
  // the layer above, over most of the map, and no texel over SH_MAX or under the walls' tone
  {
    const [, shMin, shMax] = readRaw("scripts/gen-replay-volume.py").match(/^SH_MIN, SH_MAX = ([\d.]+), ([\d.]+)\b/m).map(Number);
    assert.ok(shMin > 0.3 && shMin < 1 && shMax > 1 && shMax <= 2, "the light is a shade of the roof's colour");
    const wallTone = +readRaw("scripts/gen-replay-volume.py").match(/^WALL_TONE = ([\d.]+)\b/m)[1];
    assert.equal(wallTone, 0.5 * +gen.match(/"W0": "([\d.]+)"/)[1], "the light under a wall = the shader's wall tone");
    const png = fs.readFileSync(path.join(MODULE, "panorama/images/detailed_postgame/replay/rp_vol_11.png"));
    const idat = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    assert.deepEqual([png[24], png[25]], [8, 6], "rp_vol_11 is 8-bit RGBA");
    const raw = require("zlib").inflateSync(Buffer.concat(idat)), W = png.readUInt32BE(16), n = W * 4;
    const srgb = (v) => Math.round((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
    let prev = Buffer.alloc(n), cur = Buffer.alloc(n), flat = 0, out = 0;
    for (let y = 0; y < W; y++) {
      const f = raw[y * (n + 1)], row = raw.subarray(y * (n + 1) + 1, (y + 1) * (n + 1));
      for (let i = 0; i < n; i++) {
        const a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0, pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        cur[i] = (row[i] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      for (let x = 2; x < n; x += 4) { if (cur[x] === srgb(0.5) || cur[x] === srgb(wallTone)) flat++; if (cur[x] < srgb(wallTone) - 1 || cur[x] > srgb(0.5 * shMax) + 1) out++; }
      [prev, cur] = [cur, prev];
    }
    assert.ok(flat / (W * W) > 0.8, `flat light or the walls' tone over most of the map (${(flat / (W * W)).toFixed(3)})`);
    assert.match(readRaw("scripts/gen-replay-volume.py"), /o = vec4\(wz, nz\.z, nz\.x, nz\.y\);/, "the light comes from the mesh's face normals (the peel records each top's)");
    assert.equal(out, 0, "the light stays between the walls' tone and SH_MAX");
  }
  assert.match(hlsl, /float3 col = \(\(s\.g \/ \(LAYERS \* VSPAN\) \+ v1\.r\) \* \(LAYERS \* SA\) \+ SC\) \* \(uv\.y \* TINTM \+ TINTM0\)/, "the colour by true height through every layer, x the teams' tint");
  const volVals = volGen.match(/^V_VIRTUAL, V_BASE, V_SPAN, V_COVER = ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)$/m).slice(1).map(Number);
  const look = (k) => +gen.match(new RegExp(`"${k}": "([\\d.]+)"`))[1];
  assert.ok(look("HS") > 0 && look("HS") <= 0.5, "the fine step stays inside a texel");
  // the coverage: the shader's step = the texture's distance scale x 0.9 (a longer step could pass a thin wall), and
  // a facade survives the smaller texture (thicken)
  const covS = +volGen.match(/^COV_S = ([\d.]+)\b/m)[1];
  assert.match(gen, new RegExp(`^COV_S = ${covS.toFixed(1)}\\b`, "m"), "the shader's constants use the texture's distance scale");
  assert.match(gen, /"SD2": f"\{2 \* COV_S \* 0\.9:\.2f\}"/, "the step outside an outline is 0.9 of the distance to it");
  assert.match(volGen, new RegExp(`^OUT = ${vol.tex - 2 * vol.pad}\\b`, "m"), "gen-replay-volume.py writes the textures at VOL's size");
  assert.match(volGen, /thick = thicken\(mask\)/, "thin facades are grown before the distance is taken");
  // a ramp's foot: V_VIRTUAL is never solid (its sRGB byte decodes under V_BASE) and within JUMP of a low top, so the
  // foot is a slope down to the layer's bottom, not a dark line across the ramp at every layer it climbs through (its
  // texels are inside the coverage's outline: mask = v > 0)
  const srgbByte = (v) => Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  const byteLin = (b) => (b / 255 <= 0.04045 ? b / 255 / 12.92 : Math.pow((b / 255 + 0.055) / 1.055, 2.4));
  assert.ok(byteLin(srgbByte(volVals[0])) < volVals[1] && volVals[1] - byteLin(srgbByte(volVals[0])) < 0.02, "V_VIRTUAL sits just under V_BASE");
  assert.match(gen, new RegExp(`^V_BASE, V_SPAN = ${volVals[1]}, ${volVals[2]}\\b`, "m"), "the colour ramp uses the texture's V_BASE and V_SPAN");
  deq([look("VTOP"), look("VSPAN")], [volVals[1] + volVals[2], volVals[2]], "the shader's thresholds = the texture's values");
  assert.ok(volVals[0] < volVals[1] && volVals[1] + volVals[2] < look("VCOV") && look("VCOV") < volVals[3], "a covered texel is over VCOV, the highlight's band between VTOP and VCOV");
  assert.match(volGen, /mask = v > 0 /, "a ramp's foot (V_VIRTUAL) is inside the outline");
  // the march has no cap of its own: the tilt cap keeps a slab under 48 texels (tan(PITCH_MAX) x layer height in texels)
  const pitchMax = +js.match(/const PITCH_MAX = (\d+);/)[1];
  const mapTex = vol.tex - 2 * vol.pad;
  assert.ok(Math.tan(pitchMax * Math.PI / 180) * vol.dz / 21504 * mapTex <= 48, `the march is bounded at PITCH_MAX ${pitchMax}`);
  // the textures' margin past the map covers a slab's march at the steepest tilt (else a building at the map's edge
  // loses the lower part of its upper layers: the game draws a layer only over its panel; live 2026-12-21)
  assert.ok(vol.pad >= Math.tan(pitchMax * Math.PI / 180) * vol.dz / 21504 * mapTex, "the margin covers the march at PITCH_MAX");
  assert.equal(vol.tex / mapTex, RP_VOL_SPAN, "the validator's panel span = the textures'");
  assert.match(gen, new RegExp(`^VOL_PAD = ${vol.pad}\\b`, "m"), "the shader's constants use the same margin");
  assert.match(volGen, new RegExp(`^PAD = ${vol.pad}$`, "m"), "gen-replay-volume.py pads the same");
  assert.match(js, /const side = view\.M \* VOL\.tex \/ \(VOL\.tex - 2 \* VOL\.pad\);\s+const k = texK\(VOL\.tex, side\);/, "the panel is the texture's size, margin included");
  // the march length is never the root of a negative number: in perspective |ddy| / |ddx| falls under 1 below the
  // screen's centre with the camera nearly top-down, and NaN missed every layer there (live 2026-12-20: the lower
  // screen black at tilt 1.6, zoom 2; user: "when looking at a certain angle down there doesn't render")
  assert.match(hlsl, /float n = sqrt\(abs\(b2 \/ dot\(dx, dx\) \* \(SPP \* SPP \/ TEX \/ TEX\) - SPP \* SPP \/ TEX \/ TEX\)\);/, "the march length's root takes abs");
  assert.ok(!/\bsqrt\((?!abs\()/.test(hlsl.replace(/\/\/.*$/gm, "")), "no other root of a possibly negative number");
  assert.match(cssBody(read("panorama/styles/detailed_postgame/pg_replay.css"), ".RPCityImg"), /-s2-mix-blend-mode: hue;/, "the Image runs the hue slot");
  for (let t = 0; t < vol.textures; t++) {
    assert.match(readRaw(`panorama/images/detailed_postgame/replay/rp_vol_${t}.vtex`), /"m_colorSpace" "string" "srgb"/, "tagged as the engine reads it");
    const png = fs.readFileSync(path.join(MODULE, `panorama/images/detailed_postgame/replay/rp_vol_${t}.png`));
    assert.equal(png.readUInt32BE(16), vol.tex, `rp_vol_${t} is ${vol.tex} px`);
  }
});

// The game's own shaders/vfx/panorama_vulkan_50_ps.vcs (core/shaders_vulkan_dir.vpk, build 6953), which ours replaces.
const VK_STOCK_MD5 = "20682e2d6d21d9db638d6719a53f63d4";

check("replay shader: the Vulkan file is a patched one, not a stock or a DX11 copy", () => {
  // How it could fail: the DX11 file is copied to the Vulkan name, or the stock Vulkan file ships unpatched (on Vulkan
  // the SHADER switch draws grey squares, or Panorama does not draw at all); the file is rebuilt with another size or a
  // header that no longer fits its frame (the engine reads a broken file). Node has no game and no zstd here, so only
  // the container round the compressed frame is read.
  const file = path.join(MODULE, "raw", "shaders", "vfx", "panorama_vulkan_50_ps.vcs");
  assert.ok(fs.existsSync(file), "Vulkan shader: raw/shaders/vfx/panorama_vulkan_50_ps.vcs is missing");
  const vcs = fs.readFileSync(file);
  assert.equal(vcs.length, 15606, "Vulkan shader: not the stock file's 15,606 bytes (a DX11 copy, or a cut or regrown file)");
  assert.equal(vcs.readUInt32LE(0), 6162, "Vulkan shader: the resource header's size (uint32 at 0) is not 6162");
  assert.equal(vcs.readInt32LE(6162), -5, "Vulkan shader: the compression marker (int32 at 6162) is not -5");
  assert.equal(vcs.readUInt32LE(6166), 675085, "Vulkan shader: the payload's size (at 6166) is not the stock 675085");
  const frame = vcs.readUInt32LE(6170);
  assert.ok(frame > 0 && frame <= 9432, `Vulkan shader: a compressed frame of ${frame} bytes (at 6170), it must be 1 to 9432`);
  assert.ok(vcs.subarray(6174 + frame).every((b) => b === 0), "Vulkan shader: bytes after the compressed frame are not zero");
  assert.notEqual(crypto.createHash("md5").update(vcs).digest("hex"), VK_STOCK_MD5, "Vulkan shader: this is the stock file, not patched");
});

// What DXC sees of an HLSL file for Vulkan: its __spirv__ conditionals resolved with __spirv__ defined, no comments.
function spirvSource(hlsl) {
  const on = [];
  const out = [];
  for (const line of hlsl.replace(/\/\/.*$/gm, "").split("\n")) {
    const [, word, name] = line.match(/^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b\s*(\w*)/) || [];
    if (!word) {
      if (on.every(Boolean)) out.push(line);
    } else if (word === "else") on.push(!on.pop());
    else if (word === "endif") on.pop();
    else {
      assert.ok((word === "ifdef" || word === "ifndef") && name === "__spirv__", `buildings.hlsl: this test cannot read the conditional ${line.trim()}`);
      on.push(word === "ifdef");
    }
  }
  return out.join("\n");
}

check("replay shader: buildings.hlsl keeps its Vulkan guards and keeps the city off the holes' map", () => {
  // How it could fail: an edit made and tried on DX11 only drops what D3D does not need. On Vulkan a derivative taken
  // after a discard is undefined (the march's length and direction), and without the stock variant's slots nothing is bound.
  const vk = spirvSource(readRaw("scripts/shader/buildings.hlsl"));
  const discard = vk.search(/\bdiscard\b/);
  const derivatives = [...vk.matchAll(/\b(?:ddx|ddy|fwidth)\w*\s*\(/g)].map((m) => m.index);
  assert.ok(derivatives.length >= 2 && discard >= 0 && derivatives.every((at) => at < discard),
    "Vulkan guard lost: under __spirv__ ddx / ddy are not all taken before the first discard");
  // both renderers: a row under 0 is a hole through every layer (else the city paints over the holes' map: speckles and
  // holes that stay). The sampler answers it with row 0, so the row itself must be compared.
  assert.ok(!/\bt5\.Load\(/.test(vk), "a t5.Load out of range is not 0 on Vulkan");
  assert.match(vk, /if \(min\(.*, c\.y\) < v1\.r\) discard;/, "the holes' map lost its guard: a row under 0 is not a hole");
  assert.match(vk, /^#define SLOT\(n\) \[\[vk::binding\(n, 1\)\]\]$/m, "Vulkan guard lost: under __spirv__ SLOT(n) is not binding n of set 1");
  for (const [slot, name] of [[30, "Texture2D t0"], [14, "SamplerState s0"], [35, "Texture2D t5"]]) {
    assert.match(vk, new RegExp(`\\bSLOT\\(${slot}\\) ${name} : register\\(`), `Vulkan guard lost: ${name} is not declared at slot ${slot} of set 1`);
  }
});

check("standalone: only its own detailed_postgame files, every include resolves, the page is the pinned stock page plus the loader and the replay screen", () => {
  // How it could fail: a path still points at observer_hud/ (pak10's files would load, or nothing); an
  // include names a file the pak does not ship; the page drifts from stock when Valve changes it.
  const expected = ["layout/post_game/citadel_db_page_post_game_new.xml", "layout/detailed_postgame/pg_board.xml", "layout/detailed_postgame/pg_column.xml",
    "layout/detailed_postgame/pg_replay.xml",
    "scripts/detailed_postgame/pg_board.js", "scripts/detailed_postgame/pg_damage_icons.js", "scripts/detailed_postgame/pg_item_icons.js",
    "scripts/detailed_postgame/pg_loader.js", "scripts/detailed_postgame/pg_replay.js", "scripts/detailed_postgame/pg_replay_feed.js", "scripts/detailed_postgame/pg_replay_model.js", "scripts/detailed_postgame/pg_replay_tables.js", "styles/detailed_postgame/pg_board.css",
    "styles/detailed_postgame/pg_replay.css", "styles/detailed_postgame/pg_snow.css", "styles/detailed_postgame/pg_tokens.css"].concat(REPLAY_IMAGES.flatMap((name) =>
    [`images/detailed_postgame/replay/${name}.png`, `images/detailed_postgame/replay/${name}.vtex`]));
  deq(SHIPPED, expected.sort(), "the source tree is exactly the board and the replay page");
  const compiled = { vjs_c: "js", vcss_c: "css", vxml_c: "xml", vtex: "vtex" };
  for (const rel of SHIPPED.filter((f) => !f.endsWith(".png"))) {
    const text = read(`panorama/${rel}`);
    assert.ok(!/(?:s2r:\/\/|file:\/\/\{resources\}\/)[^"]*observer_hud|OHState/.test(text), `${rel} loads no Observer HUD file`);
    for (const [, file, ext] of text.matchAll(/s2r:\/\/panorama\/([\w/]+)\.(vjs_c|vcss_c|vxml_c|vtex)/g)) {
      if (!file.includes("detailed_postgame/")) continue; // a stock asset (masks, textures)
      assert.ok(SHIPPED.includes(`${file}.${compiled[ext]}`), `${rel}: ${file}.${ext} is shipped`);
    }
    for (const [, file] of text.matchAll(/file:\/\/\{resources\}\/(layout\/detailed_postgame\/[\w/]+\.xml)/g)) assert.ok(SHIPPED.includes(file), `${rel}: ${file} is shipped`);
  }
  for (const rel of SHIPPED.filter((f) => f.endsWith(".vtex"))) assert.ok(read(`panorama/${rel}`).includes(`"panorama/${rel.replace(/\.vtex$/, ".png")}"`), `${rel} reads its own png`);
  // The page: the stock page pinned by Observer HUD (the same GameTracking pin) plus our include and our own carousel
  // screen (#ReplayScreen, last), minus the flame src.
  const pin = JSON.parse(fs.readFileSync(path.join(REPO, "observer_hud", "stock-pin.json"), "utf8"));
  const flame = ' src="file://{resources}/videos/pick_screen/play_btn_grn_flame.webm"';
  const page = read("panorama/layout/post_game/citadel_db_page_post_game_new.xml");
  assert.ok(!page.includes(flame), "flame src dropped");
  assert.equal(page.split("detailed_postgame/pg_loader.vjs_c").length, 2, "one loader include");
  assert.equal(page.split(REPLAY_SCREEN).length, 2, "the replay screen once, after the Graphs screen");
  const restored = page.replace('\t\t<include src="s2r://panorama/scripts/detailed_postgame/pg_loader.vjs_c" />\n', "")
    .replace(REPLAY_SCREEN, "")
    .replace('<MoviePanel id="PlayButtonFX" class="btn_fx"', `<MoviePanel id="PlayButtonFX" class="btn_fx"${flame}`);
  assert.equal(crypto.createHash("sha256").update(restored).digest("hex"),
    pin.files["game/citadel/pak01_dir/panorama/layout/post_game/citadel_db_page_post_game_new.xml"], "post-game page = stock + loader - flame src");
  assert.match(read("panorama/scripts/detailed_postgame/pg_loader.js"), /play_btn_grn_flame\.webm/);
});

check("standalone: the credit strip (donate link) sits under the page nav, shows with the board, only DONATE is hittable, a click opens Ko-fi, teardown hides it", () => {
  // How it could fail: the strip is missing or shows another version text; it or its text covers the stock nav, ESC BACK or
  // the replay buttons (a hittable ancestor or label); DONATE opens the wrong page or another event; the strip shows on
  // another post-game screen or after teardown; it sits inside the scaled frame; it leaked into observer_hud.
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  assert.match(js, /const MOD_VERSION = "5\.1";/);
  assert.match(js, /const CREDIT_TEXT = `DETAILED POSTGAME V\$\{MOD_VERSION\} BY HANTURAYA`;/);
  const strip = board.match(/<Panel id="NSCredit"[\s\S]*?\n\t\t<\/Panel>/);
  assert.ok(strip, "strip in the layout");
  assert.ok(board.indexOf('id="NSCredit"') < board.indexOf('id="NSFrame"') && !/<Panel id="NSFrame"[\s\S]*id="NSCredit"/.test(board), "sibling of the frame, outside the ui-scale");
  const hit = [...strip[0].matchAll(/<(?:Panel|Label)\b[^>]*>/g)].map((m) => [m[0].match(/id="([^"]+)"|class="([^"]+)"/), /hittest="true"/.test(m[0]), /hittest="false"/.test(m[0])]);
  assert.equal(hit.filter((h) => h[1]).length, 2, "DONATE, and the text that brings the page nav up");
  assert.ok(/id="NSCreditText"[^>]*hittest="true"/.test(strip[0]));
  assert.ok(/id="NSCreditDonate"[^>]*hittest="true"/.test(strip[0]));
  assert.ok(hit.filter((h) => !h[1]).every((h) => h[2]), "everything else says hittest=false");
  assert.match(css, /\.NSCredit\s*\{[^}]*horizontal-align: center;[^}]*vertical-align: bottom;/);
  assert.match(css, /\.NSCredit\s*\{[^}]*height: 18px;[^}]*margin-bottom: 4px;/);
  assert.match(css, /\.NSCreditDonate:hover\s*\{\s*color: #FBDCA0;/);
  assert.match(js + css + board, /STANDALONE ONLY/);
  for (const [name, text] of [["pg_board.js", js], ["pg_board.css", css], ["pg_board.xml", board]]) assert.match(text, /STANDALONE ONLY|standalone-only|standalone only/i, `${name} marks the block`);
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const host = w.boardHost();
  const credit = host.FindChildTraverse("NSCredit");
  const donate = host.FindChildTraverse("NSCreditDonate");
  assert.equal(w.text("NSCreditText"), "DETAILED POSTGAME V5.1 BY HANTURAYA");
  assert.ok(!credit.BHasClass("NSOn") && !credit.BHasClass("NSIntro"), "hidden before the board shows");
  present(w, pgMatch(121685912));
  w.advance(20000);
  assert.equal(w.shown(), 1, "board built");
  assert.ok(credit.BHasClass("NSOn"), "laid out with the board");
  assert.equal(credit.BHasClass("NSIntro"), host.FindChildTraverse("NSFrame").BHasClass("NSIntro"), "the strip follows the frame's entrance");
  w.selectScreen("ScoreboardScreen");
  w.advance(3000);
  assert.ok(credit.BHasClass("NSOn") && credit.BHasClass("NSIntro"), "on the Scoreboard screen: shown, in the same intro as the frame");
  assert.ok(host.FindChildTraverse("NSFrame").BHasClass("NSIntro"));
  assert.equal(typeof donate.events.onactivate, "function", "DONATE takes the click");
  assert.equal(w.text("NSCreditText"), "DETAILED POSTGAME V5.1 BY HANTURAYA");
  donate.events.onactivate();
  deq(w.copy.urls, ["https://ko-fi.com/hantuaraya"], "one ExternalBrowserGoToURL with the Ko-fi page");
  // another post-game screen: the frame loses NSIntro and so does the strip (DONATE collapses with it, so it takes no click)
  w.selectScreen("GraphsScreen");
  w.advance(5000);
  assert.ok(!host.FindChildTraverse("NSFrame").BHasClass("NSIntro"), "frame hidden off the Scoreboard screen");
  assert.ok(!credit.BHasClass("NSIntro"), "strip hidden off the Scoreboard screen");
  w.selectScreen("ScoreboardScreen");
  w.advance(3000);
  assert.ok(credit.BHasClass("NSIntro"), "back on the Scoreboard screen");
  host.NSStop();
  assert.ok(!credit.BHasClass("NSOn") && !credit.BHasClass("NSIntro"), "hidden after teardown");
  assert.ok(noBoardErrors(w));
  // the observer fork is untouched
  for (const f of ["observer_hud/panorama/scripts/observer_hud/pg_board.js", "observer_hud/panorama/layout/observer_hud/pg_board.xml", "observer_hud/panorama/styles/observer_hud/pg_board.css"]) {
    const t = fs.readFileSync(path.join(REPO, f), "utf8");
    assert.ok(!/NSCredit|ko-fi|HANTURAYA/i.test(t), `${f}: no credit strip`);
  }
});

check("standalone: no observer extras - no web page, no handoff listener, stock team names, no organiser or alias", () => {
  // How it could fail: a leftover store call loads a hosted page for every match; a leftover handoff
  // listener lets another mod's OHM1 message rename the teams; the header or graph shows a card's names.
  for (const name of ["pg_board.js", "pg_loader.js"]) {
    // the standalone credit strip's Ko-fi constant and the row layout's save page are the only URLs
    const js = script(name).replace(/^.*const DONATE_URL = .*$/m, "").replace(/^.*const PREFS_URL = .*$/m, "");
    for (const bad of [/https?:\/\//, /ClientUI_FireOutput/, /\$\.OHState/, /\bOH\./]) assert.ok(!bad.test(js), `${name}: no ${bad}`);
  }
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const m = pgMatch(121917141);
  present(w, m);
  w.advance(20000);
  assert.equal(w.shown(), 1, "the board is shown");
  deq(w.bus.map((e) => e.name), ["CitadelMatchDetailsUpdated"], "one listener: the match event");
  w.fire("ClientUI_FireOutput", `OHM1:${JSON.stringify({ a: m.teams[0].map((p) => Number(p.account)), b: m.teams[1].map((p) => Number(p.account)), t: [["Night Owls", "NOW", "https://img.test/o.png"], ["Brass Saints", "BRS", ""]], r: ["Community Cup", ""], w: 1, id: "", at: 7000 })}`);
  w.advance(2000);
  deq([w.text("NSTeamName1"), w.text("NSTeamName2")], ["Hidden King", "Archmother"], "stock team names");
  // One web panel: the row layout's save page (user 2026-11-23), nothing else is loaded.
  assert.equal(findAll(w.dash, "CitadelHTMLPanel").length, 1, "one web panel");
  assert.ok(w.web.urls.length > 0 && w.web.urls.every((url) => url === "about:blank" || url.startsWith(PREFS_URL)), "only the save page");
  assert.equal(findAll(w.dash, "Image").filter((p) => p.id !== "NSSlotLock").length, 0, "no logo image (the item slots' lock is the stock one)");
  assert.ok(!w.boardHost().FindChildTraverse("NSOrgText") && !w.boardHost().FindChildTraverse("NSAlias"), "no organiser or alias labels");
  // Steam names from our own CitadelUserName on each plate.
  const plates = w.columns().map((c) => c.FindChildTraverse("NSPlate"));
  assert.equal(plates.length, 12);
  for (const plate of plates) assert.ok(findAll(plate, "CitadelUserName").length === 1, "one name per plate");
  assert.ok(!w.harness.logs.some((l) => /store|alias|card/i.test(l)), "no store, alias or card lines");
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "the scan finished");
  assert.ok(noBoardErrors(w));
});

// MATCH REPLAY (pg_replay.js): loading, camera, drawing, trails, play bar and look.
"use strict";

const assert = require("node:assert/strict");
const { script, deq, check, findAll, PREFS_URL, PAGE_SCRIPTS, read, cssBody, readRaw, REPO } = require("./harness.js");
const { MockPanel } = require(`${REPO}/scripts/hp-colors-panorama-test-adapter.js`);
const { noBoardErrors } = require("./board-world.js");
const { replayMeta, REPLAY_ID, replayWorld, RP_M, rpMarker, RP_VOL_PANELS, RP_VOL_SPAN, replayCdJob, replayDemo,
  rpRow, rpSeek } = require("./replay-world.js");

check("replay: the page sends the match in chunks, the map is built and the players move on it as deadlock-api says", () => {
  // How it could fail: a chunk is skipped or asked twice; the text decodes wrong (a player's position off, or the
  // wrong player); a dead player still shows; the kills, the objective or the clock do not follow the time.
  const w = replayWorld();
  w.advance(1000);
  assert.ok(w.logs.includes(`[DPS] replay: match ${REPLAY_ID}`), "the page's match id is read");
  assert.equal(w.leaves().length, 0, "nothing is built while the screen is not shown");
  w.show();
  const asks = (w.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).map((u) => JSON.parse(decodeURIComponent(u.split("#")[1])));
  const data = w.logs.find((l) => l.startsWith("[DPS] data replay "));
  assert.ok(data, `loaded: ${w.logs.filter((l) => l.includes("replay")).slice(-4).join(" / ")}`);
  const info = JSON.parse(data.slice("[DPS] data replay ".length));
  deq(asks.map((a) => a.k), Array.from({ length: info.chunks }, (_, k) => k), "every chunk once, in order");
  assert.ok(info.chunks > 1, "more than one chunk");
  assert.equal(info.players.length, 12);
  assert.equal(info.deaths, 1);
  deq(info.objs, [[1, 0, 150]], "the destroyed objective");
  assert.equal(w.web.apiCalls.length, 1, `one deadlock-api request for all chunks: ${w.web.apiCalls.join(" ")}`);
  // the map: dl_midtown's 47 world-height layers, one bare Image each (no wrapping Panel: a
  // transformed Panel with children is rasterised at its layout size and stretched, blurry when zoomed), bottom to
  // top, every leaf with the same chain. The lane cables at their real height (user 2026-12-20: "make the ziplines
  // also have elevation"), on top of the map ("the lane should also render on top of the 3d map": between the layers,
  // stretches behind taller blocks went missing): one canvas, the first child of RPMarks, under every marker.
  const leaves = w.leaves();
  assert.equal(leaves.length, RP_VOL_PANELS, "47 layer panels");
  // before them the see-through holes' map, and last of it the panel that makes the game read it back every frame
  const under = w.f("RPView").children.slice(0, -RP_VOL_PANELS);
  assert.ok(under.length > 2 && under.every((l) => !l.classes.has("RPLeaf")), "the holes' map is made before the city");
  assert.ok(under[0].classes.has("RPHoleNone") && under[under.length - 1].classes.has("RPCityImg"), "no hole first, the refresh panel last");
  const vols = leaves.filter((l) => l.paneltype === "Image");
  assert.equal(vols.length, RP_VOL_PANELS);
  const zipCanvas = w.f("RPMarks").children[0];
  assert.ok(zipCanvas.paneltype === "UICanvas" && zipCanvas.classes.has("RPZipCanvas") && !zipCanvas.children.length,
    "the cables' canvas is the bottom of RPMarks");
  assert.equal(w.f("RPMarks").children.filter((c) => c.classes.has("RPZipCanvas")).length, 1, "one cables' canvas");
  const zipDraws = zipCanvas.__draws || [];
  assert.ok(zipDraws.length > 0, "the cables are drawn");
  // lane control: the core is the team that holds the stretch (no Guardian down yet: both teams' sides and the
  // neutral middle), the glow the lane's colour
  for (const col of ["#F0A23AFF", "#6A98F0FF", "#F4CE3155", "#2DB9D655", "#5DB84A55"]) {
    assert.ok(zipDraws.some((d) => d.color === col), `a cable stroke in ${col}`);
  }
  // nobody's stretch is hollow (user 2026-12-20: "make it empty rather [than a] white fill"): two thin edges, no core
  assert.ok(!zipDraws.some((d) => d.color === "#E8E2D4FF"), "no white core");
  const edges = zipDraws.filter((d) => d.color === "#E8E2D4DD");
  assert.ok(edges.length >= 2 && edges.length % 2 === 0 && edges.every((d) => d.thickness < 1.5), `hollow edges: ${edges.length}`);
  // and has no glow ("both teams cannot even use the zip line so the glow of the zip line should be removed"): one
  // pair of glows per team-coloured core, none for the hollow stretches
  const cores = zipDraws.filter((d) => d.color === "#F0A23AFF" || d.color === "#6A98F0FF");
  deq([zipDraws.filter((d) => d.color.endsWith("22")).length, zipDraws.filter((d) => d.color.endsWith("55")).length],
    [cores.length, cores.length], "a glow only round a stretch a team can ride");
  assert.ok(vols.every((l, G) => l.paneltype === "Image" && !l.children.length && l.classes.has("RPCityImg") &&
    l.src.endsWith(`replay/rp_vol_${G}.vtex`)), "each layer a bare Image of its own texture");
  // texel for pixel (live 2026-12-20: Panorama keeps an Image's texture at the panel's pixel size; rp_vol_t, then 2048 px,
  // came out about 800 px wide in a map-sized panel at 1600 x 900): laid out k = texture px / (map px x ui scale) times
  // larger, and the transform scales it back by k, so every leaf ends at the same zoom
  const kVol = Math.max(1, 1536 / RP_M);
  // (the texture and its panel are 36 texels wider than the map's 1536 on every side: RP_VOL_SPAN)
  assert.ok(vols.every((l) => Math.abs(parseFloat(l.style.width) - RP_M * RP_VOL_SPAN * kVol) < 0.01), "layer panels laid out texel for pixel, the texture's margin past the map included");
  const zoomOf = (l, k) => parseFloat(String(l.style.transform).match(/scale3d\( ([\d.]+)/)[1]) * k;
  assert.ok(vols.every((l) => Math.abs(zoomOf(l, kVol) - zoomOf(vols[0], kVol)) < 1e-3), "scaled back by k: one zoom for all");
  const imgs = vols;
  // wash-color (linear, as sRGB): red (layer + 1) / layers, green the rows the holes' map is moved up / 8, blue 0
  assert.equal(imgs[0].style.washColor, "#289800", "layer 0: 1 / 47");
  assert.equal(imgs[11].style.washColor, "#8a9800", "layer 11 (the street): 12 / 47");
  assert.equal(imgs[12].style.washColor, "#8f9800", "layer 12: 13 / 47");
  assert.equal(imgs[imgs.length - 1].style.washColor, "#ff9800", "layer 46: 47 / 47");
  // the shader rounds the wash back to the layer's number: the 8 bits of sRGB must land within half a layer of it
  const washLin = (hex) => { const s = parseInt(hex, 16) / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  imgs.forEach((l, G) => {
    const ch = String(l.style.washColor).slice(1).match(/../g);
    assert.equal(ch[2], "00", `layer ${G}: no blue`);
    assert.ok(Math.abs(washLin(ch[0]) * imgs.length - (G + 1)) < 0.25, `layer ${G}: the wash reads back as ${G + 1}`);
  });
  // the holes' map is moved up by more rows than its own height takes on it, or the city paints over the map
  const rowsUp = washLin(String(imgs[0].style.washColor).slice(3, 5)) * 8;
  assert.ok(rowsUp > 0.043 * (0.043 * 1080 + 2.5), `the map's own pixels read a row under 0: moved up ${rowsUp.toFixed(2)} rows`);
  for (const leaf of vols) assert.match(String(leaf.style.transform), /^translate3d\(.*\) scale3d\(.*\) rotateZ\(.*\) rotateX\(.*\)$/);
  // 2D, paused at 30 s: each hero marker sits on its deadlock-api position (top-down, no height)
  w.f("RPMode2D").events.onactivate();
  // the start gate waits for the demo job's answer (here: no demo, on the second poll)
  w.advance(6000);
  assert.ok(w.logs.some((l) => /^\[DPS\] replay: begin \(all loaded\)/.test(l)), "begins once all is in");
  assert.ok(w.f("RPPlay").classes.has("RPPlaying"), "it plays on its own once loaded");
  w.f("RPPlay").events.onactivate();
  assert.ok(!w.f("RPPlay").classes.has("RPPlaying"), "paused");
  const meta = replayMeta().match_info;
  const markers = () => findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"));
  const seek = (t) => { w.mouse.x = 800 * t / meta.duration_s; w.f("RPTrack").events.onmousedown(); w.f("RPTrack").events.onmouseup(); w.advance(2000); };
  seek(30);
  assert.equal(w.f("RPClock").text, "0:30");
  const order = meta.players.slice().sort((a, b) => a.team - b.team || a.player_slot - b.player_slot);
  markers().forEach((panel, i) => {
    const p = meta.match_paths.paths.find((q) => q.player_slot === order[i].player_slot);
    const wx = p.x_min + p.x_pos[30] / 16383 * (p.x_max - p.x_min), wy = p.y_min + p.y_pos[30] / 16383 * (p.y_max - p.y_min);
    const u = Math.round((wx + 10752) / 21504 * 4095) / 4095, v = 1 - Math.round((wy + 10752) / 21504 * 4095) / 4095;
    const at = rpMarker(panel);
    assert.ok(at.shown, `slot ${order[i].player_slot} shown`);
    assert.ok(Math.abs(at.x - (960 + (u - 0.5) * RP_M - 20)) < 1 && Math.abs(at.y - (540 + (v - 0.5) * RP_M - 23)) < 1,
      `slot ${order[i].player_slot} at ${at.x},${at.y}`);
  });
  // slot 1 is dead from 100 s to 119 s; its button stays where it fell with a skull, fading, for 8 s (user 2026-12-20:
  // "the player button will have it linger and goes fade away same as the skull"), then hides; its roster row says
  // so and slot 7 has the kill
  seek(104);
  assert.ok(rpMarker(markers()[0]).shown && markers()[0].classes.has("RPDying"), "the fallen hero's button lingers");
  assert.ok(+markers()[0].style.opacity > 0.3 && +markers()[0].style.opacity < 0.7, `fading: ${markers()[0].style.opacity}`);
  assert.equal(findAll(markers()[0], "Panel").filter((p) => p.classes.has("RPHeroSkull")).length, 1, "a skull over the face");
  seek(110);
  assert.equal(rpMarker(markers()[0]).shown, false, "a dead player's marker hides");
  const rows = findAll(w.f("RPTeam1"), "Button").filter((b) => b.classes.has("RPRow"));
  assert.equal(rows.length, 6, "six rows");
  assert.ok(rows[0].classes.has("RPDead"), "the dead player's row is dimmed");
  assert.equal(findAll(rows[0], "Label").find((c) => c.classes.has("RPRowStat")).text, "0 / 1", "K / D");
  assert.match(findAll(rows[0], "Label").find((c) => c.classes.has("RPRowWait")).text, /^\d+$/, "respawn seconds over the face");
  assert.equal(w.f("RPKills2").text, "1", "The Archmother has the kill");
  assert.equal(w.f("RPKills1").text, "0");
  const guardian = findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPT1") && p.classes.has("RPTeam0"));
  assert.ok(!guardian.classes.has("RPDown"), "the Guardian stands at 110 s");
  seek(160);
  assert.ok(rpMarker(markers()[0]).shown, "back after the respawn");
  assert.ok(guardian.classes.has("RPDown"), "the Guardian is down at 160 s");
  // our icon is a panel of our own inside the stock icon; the stock icon's style is never written (Panorama throws on
  // putting back a background alias: live 2026-12-20, every watch failed and a new match never loaded)
  const ourIcon = () => w.navIcon.children.find((c) => c.id === "RPNavIconImg" && c.valid !== false);
  assert.ok(ourIcon() && /replay\/rp_nav\.vtex/.test(ourIcon().style.backgroundImage), "the nav item has the replay icon");
  assert.ok(!w.navIcon.style.backgroundImage, "the stock icon itself is untouched");
  // C++ reuses the nav item panels for another match's nav: the item that held our icon becomes Graphs (live
  // 2026-12-20: the stock Graphs button showed the replay icon)
  const navItem = w.navIcon.GetParent();
  navItem.RemoveClass("MatchReplay");
  navItem.AddClass("Graphs");
  w.advance(1000);
  assert.ok(!ourIcon(), "a reused item drops our icon");
  assert.ok(!w.navIcon.style.backgroundImage, "and its stock icon was never written");
  navItem.RemoveClass("Graphs");
  navItem.AddClass("MatchReplay");
  w.advance(1000);
  assert.ok(ourIcon(), "and the replay item gets it back");
  // the header mirrors about the clock: the Archmother's kills next to the clock like the Hidden King's (user
  // 2026-12-20), each side's net worth between its kills and the clock
  deq(w.f("RPNet1").GetParent().children.map((p) => p.id), ["RPNet1", "RPKills1", "RPTeamName1"],
    "Hidden King side, laid out right to left from the clock");
  deq(w.f("RPNet2").GetParent().children.map((p) => p.id), ["RPNet2", "RPKills2", "RPTeamName2"],
    "Archmother side, left to right from the clock");
});

check("replay: a left or right drag turns and tilts, a middle drag and W A S D move, the wheel zooms at the cursor, Q E SPACE R", () => {
  // How it could fail: drags do nothing or the wrong thing (no button on mouse events); a scroll during a drag
  // zooms; keys fire without the focus; the wheel zooms about the centre instead of the cursor.
  const w = replayWorld();
  w.show();
  const pad = w.f("RPPad");
  const start = w.camera();
  assert.equal(start.yaw, 0);
  assert.equal(start.pitch, 50);
  // a right drag (DragStart comes): 100 px right turns by -30 degrees, 50 px up tilts by +11
  pad.events.onmousedown();
  w.advance(100);
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.x += 10; w.mouse.y -= 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  let cam = w.camera();
  assert.ok(Math.abs(cam.yaw + 30) < 0.05, `yaw ${cam.yaw}`);
  assert.ok(Math.abs(cam.pitch - 61) < 0.05, `pitch ${cam.pitch}`);
  assert.equal(cam.tx, 0, "an orbit does not move the focus");
  // a middle drag (no DragStart): moves the map after 240 ms, no turn
  pad.events.onmousedown();
  for (let i = 0; i < 20; i++) { w.mouse.x -= 6; w.advance(17); }
  pad.events.onmouseup();
  w.advance(1500);
  cam = w.camera();
  assert.ok(Math.abs(cam.yaw + 30) < 0.05, "no turn");
  assert.ok(cam.tx !== 0 || cam.ty !== 0, "the map moved");
  // the wheel: the wheel panel scrolls (offsets grow upwards); zoom in by e^(0.0028 x 80) per notch
  const input = w.f("RPInput");
  const z0 = cam.z;
  input.scrolloffset_y += 80;
  w.advance(1200);
  cam = w.camera();
  assert.ok(Math.abs(cam.z / z0 - Math.exp(0.0028 * 80)) < 0.002, `zoom ${z0} -> ${cam.z}`);
  // a scroll while the mouse is down is a drag-scroll, not a zoom
  pad.events.onmousedown();
  w.advance(50);
  input.scrolloffset_y -= 80;
  w.advance(100);
  pad.events.onmouseup();
  w.advance(1200);
  assert.equal(w.camera().z, cam.z, "no zoom while pressed");
  // keys: only the focused panel (a press focused the pad)
  assert.ok(pad.focused, "a press gives the pad the key focus");
  w.press("key_q");
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - 0) < 0.05, `Q turns +30: ${w.camera().yaw}`);
  w.press("key_r");
  w.advance(2000);
  cam = w.camera();
  deq([cam.yaw, cam.pitch, cam.z, cam.tx, cam.ty], [0, 50, 1, 0, 0], "R resets");
  w.press("key_w");
  w.advance(1500);
  assert.ok(w.camera().ty > 0, "W moves the view north (the map down)");
  const playing = () => w.f("RPPlay").classes.has("RPPlaying");
  const was = playing();
  w.press("key_space");
  assert.equal(playing(), !was, "SPACE plays or pauses");
  for (const l of w.logs.filter((l) => /^\[DPS\] replay: (drag|key|wheel)/.test(l))) assert.doesNotMatch(l, /NaN|Infinity/);
});

check("replay: it waits under one progress bar for the positions, the demo events and the cooldowns, then starts; BEGIN NOW! starts it once the positions are in", () => {
  // How it could fail: it starts before the demo events (user 2026-12-21: "before starting the replay it should have a
  // progress bar to wait for all to be completed first but at some point there will be a button Begin now! to start it
  // without waiting"); the bar goes back; BEGIN NOW! shows before there is anything to play, or does not start it.
  const job = replayCdJob();
  const w = replayWorld({ demo: replayDemo(), cdJob: job });
  w.web.apiDelay = 1500;
  w.show();
  const root = w.f("RPView").GetParent();
  const fill = () => parseFloat(w.f("RPStatusFill").style.width);
  const seen = [];
  let canBeginEarly = false;
  for (let i = 0; i < 80 && !w.logs.some((l) => /replay: begin/.test(l)); i++) {
    if (!w.logs.some((l) => /loaded match/.test(l)) && root.classes.has("RPCanBegin")) canBeginEarly = true;
    if (root.classes.has("RPBusy")) seen.push(fill());
    w.advance(250);
  }
  assert.ok(!canBeginEarly, "no BEGIN NOW! before the positions");
  assert.ok(seen.length > 4 && seen.every((f, i) => !i || f >= seen[i - 1] - 1e-9), `the bar only grows: ${seen.slice(0, 12).map((f) => f.toFixed(1)).join(" ")} ...`);
  const begin = w.logs.find((l) => /replay: begin/.test(l));
  assert.ok(/begin \(all loaded\)/.test(begin), begin);
  const order = (re) => w.logs.findIndex((l) => re.test(l));
  assert.ok(order(/demo events for/) < order(/replay: begin/) && order(/exact cooldowns for/) < order(/replay: begin/), "after the events and the cooldowns");
  assert.ok(w.f("RPPlay").classes.has("RPPlaying") && !root.classes.has("RPBusy") && !root.classes.has("RPCanBegin"), "playing, the bar gone");
  // BEGIN NOW!: offered while the demo job runs, it starts at once; the job still fills in
  const w2 = replayWorld({ demo: replayDemo(), cdJob: job });
  w2.web.apiDelay = 1500;
  w2.show();
  const root2 = w2.f("RPView").GetParent();
  for (let i = 0; i < 40 && !root2.classes.has("RPCanBegin"); i++) w2.advance(250);
  assert.ok(root2.classes.has("RPCanBegin") && root2.classes.has("RPBusy"), "BEGIN NOW! once the positions are in");
  assert.ok(!w2.f("RPPlay").classes.has("RPPlaying"), "not playing yet");
  assert.ok(/^LOADING (DEMO EVENTS|EXACT COOLDOWNS)/.test(w2.f("RPStatusText").text), w2.f("RPStatusText").text);
  w2.f("RPBegin").events.onactivate();
  assert.ok(w2.f("RPPlay").classes.has("RPPlaying") && !root2.classes.has("RPBusy"), "BEGIN NOW! starts it");
  assert.ok(w2.logs.some((l) => /replay: begin \(begin now\)/.test(l)));
  w2.advance(20000);
  assert.ok(w2.logs.some((l) => /demo events for/.test(l)), "the events still come in");
  assert.ok(noBoardErrors(w) && noBoardErrors(w2));
});

check("replay: no match on deadlock-api, deadlock-api down, or an old page without op mp: the screen says which, and TRY AGAIN asks again", () => {
  // How it could fail: a failure leaves the loading bar up forever; the old page (no "mp") looks like a network
  // error; TRY AGAIN does nothing.
  const missing = replayWorld({ api: {} });
  missing.show();
  missing.advance(3000);
  assert.match(missing.f("RPStatusText").text, /DOES NOT HAVE THIS MATCH'S POSITIONS YET/);
  const down = replayWorld({ apiDown: true });
  down.show();
  down.advance(3000);
  assert.match(down.f("RPStatusText").text, /DEADLOCK-API NOT REACHED/);
  const root = down.f("RPView").GetParent();
  assert.ok(root.classes.has("RPFailed") && !root.classes.has("RPBusy"), "failed, not loading");
  down.web.apiDown = false;
  down.web.api = { [REPLAY_ID]: replayMeta() };
  down.f("RPRetry").events.onactivate();
  down.advance(4000);
  assert.ok(down.logs.some((l) => l.startsWith("[DPS] data replay ")), "TRY AGAIN loads it");
  assert.ok(!root.classes.has("RPFailed"), "the message goes");
  // the page as it was before op mp: its hello lists no "mp"
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it"');
  assert.notEqual(PAGE_SCRIPTS[PREFS_URL], saved, "the page's hello ops were found");
  try {
    const old = replayWorld();
    old.show();
    old.advance(3000);
    assert.match(old.f("RPStatusText").text, /THE REPLAY PAGE IS OUT OF DATE/);
    assert.equal((old.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).length, 0, "an old page is not asked for chunks");
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
});

check("replay: the page re-laying out (a new match) jumps the wheel panel: no zoom; another match starts from the whole map and loads its own data", () => {
  // How it could fail (live 2026-12-20): opening another match moved the wheel panel 3,333 px at once, read as
  // the wheel: zoom to the limit at the map's edge.
  const w = replayWorld({ api: { [REPLAY_ID]: replayMeta(), 200000002: replayMeta() } });
  w.show();
  const input = w.f("RPInput");
  input.scrolloffset_y = 0;
  w.advance(2000);
  let cam = w.camera();
  deq([cam.z, cam.tx, cam.ty], [1, 0, 0], "no zoom, no move");
  input.scrolloffset_y -= 80; // the wheel still works after the jump (centred again)
  w.advance(1500);
  assert.ok(w.camera().z < 1, "the wheel zooms out after the jump");
  w.press("key_q");
  w.advance(1500);
  w.f("RPBind").__text = "200000002";
  w.advance(4000);
  cam = w.camera();
  deq([cam.yaw, cam.z, cam.tx, cam.ty], [0, 1, 0, 0], "the whole map again");
  assert.ok(w.logs.some((l) => l.startsWith('[DPS] data replay {"match":"200000002"')), "the other match loaded");
});

check("replay: closing the page drops the map (its textures) and pauses; the next show builds it again without asking deadlock-api again", () => {
  const w = replayWorld();
  w.show();
  assert.equal(w.leaves().length, RP_VOL_PANELS);
  assert.ok(w.f("RPPlay").classes.has("RPPlaying"), "plays on its own once loaded");
  w.pg.RemoveClass("PageVisible");
  w.advance(1000);
  assert.equal(w.leaves().length, 0, "map dropped");
  assert.ok(!w.f("RPPlay").classes.has("RPPlaying"), "paused");
  w.pg.AddClass("PageVisible");
  w.advance(1000);
  assert.equal(w.leaves().length, RP_VOL_PANELS, "built again");
  assert.equal(w.web.apiCalls.length, 1, "the replay data is kept for the match");
});

check("replay: Z draws with the mouse while a middle drag turns and W A S D move, X changes the colour, C takes a stroke away, CLEAR and a new match clear", () => {
  // How it could fail: Z or X do nothing (user 2026-12-21: "Z and X to toggle the drawing and colors"); drawing locks
  // the camera ("I don't want [that] when drawing it will limit your camera into a fix position"); the roles are not
  // "middle to move the camera and the move keys to pan and the mouse to draw": a left or right drag (DragStart) must
  // draw, a middle drag (none) turn and tilt, W A S D move; a stroke stays on the screen instead of on the map when the
  // camera moves; strokes carry over to another match.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  const pad = w.f("RPPad");
  const segs = () => findAll(w.f("RPDraw"), "Panel").filter((p) => p.classes.has("RPDrawSeg") && p.style.visibility !== "collapse");
  // a left or right drag: DragStart ~150 ms in
  const mouseDrag = (steps, ddx, ddy) => {
    pad.events.onmousedown();
    w.advance(150);
    pad.events.DragStart(pad, {});
    for (let i = 0; i < steps; i++) { w.mouse.x += ddx; w.mouse.y += ddy; w.advance(17); }
    pad.events.DragEnd(pad);
    w.advance(600);
  };
  // a middle drag: onmousedown, the moves, onmouseup, no DragStart
  const middle = (steps, ddx, ddy) => {
    pad.events.onmousedown();
    for (let i = 0; i < steps; i++) { w.mouse.x += ddx; w.mouse.y += ddy; w.advance(17); }
    pad.events.onmouseup();
    w.advance(600);
  };
  pad.events.onmousedown();
  pad.events.onmouseup();
  w.advance(100);
  w.press("key_z");
  assert.equal(w.f("RPDrawBtn").text, "ON (Z)");
  assert.match(w.f("RPHint").text, /DRAWING: DRAG TO DRAW .*MIDDLE DRAG: TURN AND TILT .*W A S D: MOVE/);
  const swatch = () => w.f("RPDrawSwatch").style.backgroundColor;
  const c0 = swatch();
  w.press("key_x");
  assert.notEqual(swatch(), c0, "X: the next colour");
  const cam0 = w.camera();
  // a left or right drag draws: a stroke from the press point, the map not turned
  mouseDrag(20, 8, 3);
  w.advance(1500);
  deq([w.camera().yaw, w.camera().pitch, w.camera().tx, w.camera().ty], [cam0.yaw, cam0.pitch, cam0.tx, cam0.ty], "drawing does not move the map");
  const n1 = segs().length;
  assert.ok(n1 >= 15, `a stroke of segments: ${n1}`);
  assert.equal(segs()[0].style.backgroundColor, swatch(), "in the chosen colour");
  // a middle drag while drawing turns and tilts (after the 320 ms wait for a DragStart), draws nothing
  const before = segs()[0].style.x + segs()[0].style.y;
  const yaw0 = w.camera().yaw;
  middle(40, 4, 0);
  w.advance(1500);
  assert.ok(w.camera().yaw < yaw0 - 5, `a middle drag turns while drawing: ${yaw0} -> ${w.camera().yaw}`);
  assert.equal(segs().length, n1, "and draws nothing");
  assert.notEqual(segs()[0].style.x + segs()[0].style.y, before, "the stroke turned with the map");
  // W moves the map while drawing
  const ty0 = w.camera().ty;
  w.press("key_w");
  w.advance(1500);
  assert.ok(w.camera().ty !== ty0, "W moves the map while drawing");
  assert.equal(segs().length, n1, "the stroke stays");
  // a DragStart that comes late (after the middle-button wait began a turn) draws, the turn undone
  const yaw1 = w.camera().yaw;
  pad.events.onmousedown();
  for (let i = 0; i < 22; i++) { w.mouse.x += 3; w.advance(17); }
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.x += 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - yaw1) < 0.05, `a late DragStart: the turn undone (${yaw1} -> ${w.camera().yaw})`);
  assert.ok(segs().length > n1, "and it draws");
  // C takes it away
  w.press("key_c");
  w.advance(300);
  assert.equal(segs().length, n1, "C: the last stroke away");
  // drawing off: a left or right drag turns again, a middle drag moves the map
  w.press("key_z");
  const yaw2 = w.camera().yaw;
  mouseDrag(10, 10, 0);
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - (yaw2 - 30)) < 0.05, `off: a drag turns: ${yaw2} -> ${w.camera().yaw}`);
  const t0 = w.camera();
  middle(30, -4, 0);
  w.advance(1500);
  assert.ok(w.camera().tx !== t0.tx || w.camera().ty !== t0.ty, "off: a middle drag moves the map");
  assert.equal(segs().length, n1);
  w.press("key_z");
  w.f("RPDrawClear").events.onactivate();
  w.advance(300);
  assert.equal(segs().length, 0, "CLEAR");
  // a stroke, then another match: gone
  mouseDrag(10, -10, 0);
  assert.ok(segs().length > 0);
  w.f("RPBind").__text = "200000002";
  w.advance(3000);
  assert.equal(segs().length, 0, "another match: the drawing is gone");
  assert.ok(noBoardErrors(w));
});

check("replay: Z keeps the camera's tilt; the burger button opens TRAILS, HEIGHT, DRAW and the markers' key, a press on the map closes it", () => {
  // How it could fail: Z puts the tilt back to 50 degrees (user 2026-12-21: "I dislike the camera change ... when on or
  // off the drawing"); the settings are not in the menu ("the settings button should open a burger menu and it will
  // have the trails building type and the drawing setting there"); the menu does not open or close.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  const pad = w.f("RPPad"), root = w.f("RPView").GetParent();
  // tilt by a drag (50 px up: +11 degrees), then Z twice
  pad.events.onmousedown();
  w.advance(100);
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.y -= 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  const tilt = w.camera().pitch;
  assert.ok(Math.abs(tilt - 61) < 0.05, `tilted: ${tilt}`);
  w.press("key_z");
  w.advance(1500);
  assert.equal(w.camera().pitch, tilt, "Z on: the tilt stays");
  w.press("key_z");
  w.advance(1500);
  assert.equal(w.camera().pitch, tilt, "Z off: the tilt stays");
  // the menu
  const menu = w.f("RPMenu");
  assert.ok(!root.classes.has("RPMenuOpen"), "closed at first");
  for (const id of ["RPTrailMinus", "RPTrailLife", "RPTrailPlus", "RPCut", "RPDrawBtn", "RPDrawColor", "RPDrawClear"]) {
    assert.ok(menu.FindChildTraverse(id), `${id} is in the menu`);
  }
  assert.ok(!w.f("RPView").GetParent().FindChildTraverse("RPMapTools"), "no tools panel over the right team any more");
  w.f("RPMenuBtn").events.onactivate();
  assert.ok(root.classes.has("RPMenuOpen"), "the burger button opens it");
  w.f("RPMenuBtn").events.onactivate();
  assert.ok(!root.classes.has("RPMenuOpen"), "and closes it");
  w.f("RPMenuBtn").events.onactivate();
  w.f("RPDrawBtn").events.onactivate();
  assert.equal(w.f("RPDrawBtn").text, "ON (Z)", "the menu's DRAW button");
  assert.ok(root.classes.has("RPMenuOpen"), "using the menu keeps it open");
  pad.events.onmousedown();
  pad.events.onmouseup();
  w.advance(100);
  assert.ok(!root.classes.has("RPMenuOpen"), "a press on the map closes it");
  assert.ok(noBoardErrors(w));
});

check("replay: the chrome is the stock flat look: near-black grounds, no hairline box or soft shadow on the panels, orange title tags, cream text", () => {
  // How it could fail: a navy ground, a hairline border or a blurred box shadow comes back on the play bar, the menu, the status line,
  // the side rows, the feed or the rift bar; a pure white or neutral grey text colour; a title loses its orange tag (user 2026-12-22:
  // "overhaul the ui first to fit the theme of the base game style").
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const flat = [".RPBar", ".RPMenu", ".RPStatus", ".RPRow", ".RPFeedRow", ".RPKothBar", ".RPBtn", ".RPIconBtn", ".RPAbilChg"];
  for (const sel of flat) {
    const body = cssBody(css, sel);
    assert.ok(body, `${sel} is styled`);
    assert.ok(!/(^|\n)\s*border\s*:/.test(body), `${sel} has no hairline box`);
    assert.ok(!/box-shadow/.test(body), `${sel} has no shadow`);
    for (const [, px] of body.matchAll(/border-radius:\s*(\d+)px/g)) assert.ok(Number(px) <= 5, `${sel}: a square corner, not ${px}px`);
  }
  for (const sel of [".RPBar", ".RPMenu", ".RPStatus", ".RPRow", ".RPFeedRow", ".RPKothBar", ".RPAbilChg"]) {
    assert.match(cssBody(css, sel), /background-color: #10130D[0-9a-fA-F]{2};/, `${sel}: a flat offBlack ground`);
  }
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.ok(!/#0b0d12|#0b1a18/i.test(rules), "no navy ground");
  assert.ok(!/(^|[;{\s])color:\s*(#fff(fff)?|ohWhite)\s*;/i.test(rules), "no pure white text");
  assert.ok(!/text-shadow:\s*0px 0px [1-9]\d*px/.test(rules), "text outlines are hard (ohShadow tokens), not blurred");
  const shadows = [...rules.matchAll(/([^{}]+)\{[^}]*box-shadow:\s*([^;]+);/g)].map((m) => `${m[1].trim()} => ${m[2].trim()}`);
  deq(shadows, [".RPDrawSeg => 0px 0px 0px 1px #10130Dcc"], "the only box shadow is the drawing line's hard 1 px outline");
  for (const sel of [".RPTitle", ".RPMenuTitle"]) {
    const body = cssBody(css, sel);
    assert.match(body, /background-color: #EC9719;/, `${sel}: an orange tag`);
    assert.match(body, /color: #10130D;/, `${sel}: near-black caps`);
    assert.match(body, /transform: skew\( -3deg \);/, `${sel}: tilted`);
  }
  assert.match(cssBody(css, ".RPSegBtn.RPOn"), /background-color: #EC9719;/, "the chosen button is the stock orange");
});

check("replay: snow in the stock xmas_2026_snow structure behind the map and over the overlay, piles on the panels, a setting that is kept, the sheet shipped as pg_snow.css", () => {
  // How it could fail: the layout includes the stock sheet itself (once the winter event is over the include fails and the whole replay
  // with it); a snow layer takes the mouse; snow shows without the sheet or with the setting off; the setting is not kept for the game
  // session or is not on by default (user 2026-12-22: snow behind the map, over the whole overlay, piles on panels, "a setting to turn
  // the snow off").
  const xml = read("panorama/layout/detailed_postgame/pg_replay.xml");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.ok(xml.includes('<include src="s2r://panorama/styles/detailed_postgame/pg_snow.vcss_c" />'), "the layout loads our copy of the stock snow sheet");
  const snowCss = read("panorama/styles/detailed_postgame/pg_snow.css");
  for (const sel of [".XmasSnow", ".XmasSnowLayer", ".XmasSnowTileIn", ".XmasSnowTileOut", ".XmasSnowFar .XmasFlake", ".XmasSnowMid .XmasFlake", ".XmasSnowNear .XmasFlake"]) assert.ok(cssBody(snowCss, sel), `pg_snow.css has ${sel}`);
  assert.match(snowCss, /@keyframes 'XmasSnowFallIn'/, "the stock fall");
  assert.equal((xml.match(/<Panel (?:id="RPSnow(?:Back|Front)" )class="RPSnow" hittest="false" hittestchildren="false">/g) || []).length, 2, "two layers, neither takes the mouse");
  assert.ok(xml.indexOf('id="RPSnowBack"') > 0 && xml.indexOf('id="RPSnowBack"') < xml.indexOf('id="RPView"'), "one behind the map");
  assert.ok(xml.indexOf('id="RPSnowFront"') > xml.indexOf('id="RPMenu"'), "one after the menu, over everything");
  assert.ok(xml.indexOf('id="RPSnowFront"') > xml.lastIndexOf('class="RPBar"'));
  assert.equal((xml.match(/<Panel class="XmasSnow" hittest="false" hittestchildren="false">/g) || []).length, 2, "the stock root, twice");
  for (const layer of ["Far", "Mid", "Near"]) {
    assert.equal((xml.match(new RegExp(`class="XmasSnowLayer XmasSnow${layer}"`, "g")) || []).length, 2, `${layer} layer, twice`);
  }
  for (const tile of ["In", "Out"]) assert.equal((xml.match(new RegExp(`class="XmasSnowTile XmasSnowTile${tile}"`, "g")) || []).length, 6, `${tile} tiles`);
  assert.equal((xml.match(/class="XmasFlake F\d+"/g) || []).length, 2 * 2 * (16 + 12 + 8) + 1, "every flake, and the probe");
  const caps = (xml.match(/<Panel class="RPSnowCaps" hittest="false" hittestchildren="false">/g) || []).length;
  assert.equal(caps, 5, "piles on the play bar, the menu, the status line and both teams");
  assert.ok((xml.match(/class="XmasSnowCap XmasSnowPile[LMS] RPCap[ABCD]"/g) || []).length >= 10, "piles, as on the ESC menu's QUIT button");
  assert.ok((xml.match(/class="XmasSnowLump S\d"/g) || []).length >= 40, "each made of lumps");
  assert.match(cssBody(css, ".RPSnow"), /visibility: collapse;/, "hidden while the SNOW setting is off");
  assert.match(cssBody(css, ".RPRoot.RPSnowShow .RPSnow"), /visibility: visible;/);
  assert.match(cssBody(css, ".RPSnowCaps"), /ignore-parent-flow: true;[\s\S]*margin-top: -12px;/, "piles sit on the panel's top edge");
  assert.match(cssBody(css, ".RPRoot.RPSnowShow .RPSnowCaps"), /visibility: visible;/);
  assert.ok(!/xmas|XmasSnow/i.test(css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\.RPSnowCaps[\s\S]*$/, "")), "the sheet restyles no stock snow panel");
  // on by default, with no wait for the probe (the sheet ships with the page)
  const v = replayWorld();
  v.f("RPSnowProbe").actuallayoutwidth = 3;
  v.show();
  v.advance(1000);
  const vroot = v.f("RPView").GetParent();
  assert.ok(vroot.classes.has("RPSnowShow"), "snow on by default");
  assert.ok(!v.f("RPSnowSet").classes.has("RPHidden") && v.f("RPSnowOn").classes.has("RPOn") && !v.f("RPSnowOff").classes.has("RPOn"));
  v.f("RPSnowOff").events.onactivate();
  assert.ok(!vroot.classes.has("RPSnowShow"), "OFF turns the layers and the piles off");
  assert.equal(v.harness.shared.pgReplaySnow, false, "the choice outlives the page");
  assert.ok(v.f("RPSnowOff").classes.has("RPOn") && !v.f("RPSnowOn").classes.has("RPOn"));
  v.f("RPSnowOn").events.onactivate();
  assert.ok(vroot.classes.has("RPSnowShow"));
  assert.equal(v.harness.shared.pgReplaySnow, true);
  assert.ok(noBoardErrors(v));
});

check("replay: the play bar marks buildings destroyed and rejuvenators taken with their stock icons, urns delivered, and the dead heroes' faces only while hovered (it grows)", () => {
  // How it could fail: only deaths and objectives are marked (user 2026-12-21: "the playbar markers should also [show]
  // player died, rejuv claimed, buildings destroyed and urn deposited"); a mark in the wrong team's colour or place.
  // The synthetic demo: slot 1 (Amber) killed at 99.4 s; rejuvenators taken by slot 3 (Amber) at 130 s and slot 9
  // (Sapphire) at 131 s; Amber's lane-1 Guardian down at 150 s; Amber delivers the urn at 200 s (the match is 240 s).
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(12000);
  const marks = (cls) => findAll(w.f("RPTicks"), "Panel").filter((p) => p.classes.has(cls));
  const at = (p) => parseFloat(p.style.x);
  // user 2026-12-21: "the rejuv icon being claimed and the hero icon to mark their death ... on hover on the playbar it
  // expands a bit ... when not on hover it will not show heroes icon ... only the buildings icon and rejuv"
  const kills = marks("RPTickKill");
  assert.equal(kills.length, 1);
  assert.ok(kills[0].classes.has("RPTeam1") && Math.abs(at(kills[0]) - 99.4 / 2.4) < 0.3, `Sapphire's kill at 99.4 s: ${kills[0].style.x}`);
  assert.ok(kills[0].parent.classes.has("RPLane1"), "in Sapphire's half");
  const face = findAll(kills[0], "CitadelHeroImage")[0];
  assert.ok(face && face.heroId === 1 && kills[0].classes.has("RPVictim0"), "slot 1's face (hero 1) in Amber's ring");
  const objs = marks("RPTickObj");
  assert.equal(marks("RPTickGem").length, 0, "no diamonds");
  const guardian = objs.find((p) => Math.abs(at(p) - 150 / 2.4) < 0.3);
  assert.ok(guardian && guardian.classes.has("RPTeam1") && guardian.classes.has("RPT1") && guardian.classes.has("RPOwner0") &&
    guardian.children.length === 0, "Amber's Guardian at 150 s: the Guardian's portrait in Amber's ring, on Sapphire's side");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  // user 2026-12-21: "use the buildings icon into the base game icons ... also the urn should use the base icon"
  assert.match(cssBody(css, ".RPTick.RPTickObj.RPT1"), /npcs\/tier_1_boss_psd\.vtex/);
  assert.match(cssBody(css, ".RPTick.RPTickObj.RPTitan"), /npcs\/patron_psd\.vtex/);
  assert.match(cssBody(css, ".RPTickUrn"), /minimap\/soul_jar_marker_psd\.vtex/);
  assert.match(cssBody(css, ".RPTickRejuv"), /minimap\/rejuv_crystal_psd\.vtex/);
  // the faces: hidden on the bar, shown with the bar grown while it is hovered
  assert.match(cssBody(css, ".RPTick.RPTickKill"), /opacity: 0;/);
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPTick.RPTickKill"), /opacity: 1;/);
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPBar"), /height: 104px;/, "the hovered bar grows");
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPTrack"), /height: 84px;/);
  // only the time track's hover grows it (user 2026-12-21: "the expand ... should happen when hover on the play bar duration")
  const root = w.f("RPView").GetParent();
  assert.ok(!root.classes.has("RPBarHover"));
  w.f("RPTrack").events.onmouseover();
  assert.ok(root.classes.has("RPBarHover"), "over the track: grown");
  w.f("RPTrack").events.onmouseout();
  assert.ok(!root.classes.has("RPBarHover"), "off the track: back");
  assert.match(read("panorama/layout/detailed_postgame/pg_replay.xml"), /<Panel id="RPBar" class="RPBar" hittest="false">/, "the rest of the bar does not");
  const rejuv = marks("RPTickRejuv");
  assert.equal(rejuv.length, 2, "two rejuvenators");
  assert.ok(rejuv.some((p) => p.classes.has("RPTeam0") && Math.abs(at(p) - 130 / 2.4) < 0.3), "Amber's at 130 s");
  assert.ok(rejuv.some((p) => p.classes.has("RPTeam1") && Math.abs(at(p) - 131 / 2.4) < 0.3), "Sapphire's at 131 s");
  const urn = marks("RPTickUrn");
  assert.equal(urn.length, 1);
  assert.ok(urn[0].classes.has("RPTeam0") && Math.abs(at(urn[0]) - 200 / 2.4) < 0.3, `Amber's urn at 200 s: ${urn[0].style.x}`);
  assert.ok(w.logs.some((l) => /markers: 1 kills, \d+ buildings, 2 rejuvenators, 1 urns/.test(l)), "logged");
  assert.ok(noBoardErrors(w));
});

check("replay: a trail runs through its player's button, at his height (a player up on a roof)", () => {
  // How it could fail: the trail stays at street level while the button stands at the player's height, so in the 3D
  // view it drifts away from him (user 2026-12-21: "the trails should also follow the player buttons").
  // Slot 3 is up at 1500 from 100 s to 140 s (the demo's heights; the street is 256).
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  rpSeek(w, 120);
  findAll(rpRow(w, 3), "Button").find((b) => b.classes.has("RPRowBar")).events.onactivate();
  w.advance(300);
  const segs = findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailSeg") && p.style.visibility !== "collapse");
  assert.ok(segs.length > 5, `slot 3's trail: ${segs.length} segments`);
  // the newest segment's far end (its centre + half its length along its angle) is the button's centre
  const end = (sg) => {
    const w0 = parseFloat(sg.style.width), a = Number(/rotateZ\((-?[\d.]+)deg\)/.exec(sg.style.transform)[1]) * Math.PI / 180;
    const cx = parseFloat(sg.style.x) + w0 / 2, cy = parseFloat(sg.style.y) + 3, half = (w0 - 2) / 2;
    return [[cx + half * Math.cos(a), cy + half * Math.sin(a)], [cx - half * Math.cos(a), cy - half * Math.sin(a)]];
  };
  const hero = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[2];
  const hc = [parseFloat(hero.style.x) + 20, parseFloat(hero.style.y) + 23];
  const best = Math.min(...segs.flatMap((sg) => end(sg).map(([x, y]) => Math.hypot(x - hc[0], y - hc[1]))));
  assert.ok(best < 3, `the trail reaches the button (${best.toFixed(1)} px off)`);
  assert.ok(noBoardErrors(w));
});

check("replay: a see-through hole's middle is its hero button's face, in the holes' map at the right end of the strip", () => {
  // How it could fail: the hole aims at another height than the button (17 px low, live 2026-12-24); its Image is laid out at its
  // small size on the map, where the game shrinks the disc first and moves its middle; the script and the shader disagree on where
  // the map lies; the map is back at the left, where a corrupted item's card erases it (half a city, live 2026-12-24).
  const w = replayWorld();
  w.show();
  const under = w.f("RPView").children.slice(0, -RP_VOL_PANELS);
  const holes = under.filter((p) => p.paneltype === "Image" && !p.classes.has("RPCityImg") && p.style.visibility === "visible");
  const faces = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero") && p.style.visibility !== "collapse")
    .map((p) => [parseFloat(p.style.x) + 20, parseFloat(p.style.y) + 20]);
  assert.ok(holes.length > 3, `holes: ${holes.length}`);
  const rows = 0.043 * 0.043 * 1080 + 0.5;
  for (const p of holes) {
    assert.match(String(p.style.transform), /^scale3d\( [\d.]+, [\d.]+, 1 \)$/, "scaled, not laid out small");
    deq([parseFloat(p.style.width), parseFloat(p.style.height)], [128, 128], "texel for pixel");
    const x = (parseFloat(p.style.x) + 64 - 0.65 * 1920) / 0.35, y = (parseFloat(p.style.y) + 64 + rows) / 0.043;
    const off = Math.min(...faces.map(([fx, fy]) => Math.hypot(fx - x, fy - y)));
    assert.ok(off < 0.5, `a hole is ${off.toFixed(1)} px off every button's face`);
  }
  for (const p of [under[0], under[under.length - 1]]) assert.ok(parseFloat(p.style.x) <= 0.65 * 1920 && parseFloat(p.style.x) + parseFloat(p.style.width) >= 1920,
    "the map and its refresh panel cover the strip's right end");
  const gen = readRaw("scripts/gen-replay-shader.py"), hlsl = readRaw("scripts/shader/buildings.hlsl");
  assert.match(gen, /^HOLE_MAP = \(0\.35, 0\.043\)/m, "the shader's map has the script's size");
  assert.match(gen, /"HMO": "%\.4f" % \(1 - HOLE_MAP\[0\]\)/, "and its place");
  assert.match(hlsl, /float2 at = c \/ size;\s+at\.x \+= HMO;/, "the shader looks there");
});

check("replay: the loading panel's snow lies on its top edge and BEGIN NOW! is clear of the bar", () => {
  // How it could fail (user 2026-12-24): the piles float at the text's height, inside the panel's padding; a later rule's margin
  // puts the button back on the progress bar.
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const top = (sel) => Number(/margin-top: (\d+)px/.exec(cssBody(css, sel))[1]), up = Number(/\n\.RPSnowCaps \{[^}]*margin-top: -(\d+)px/.exec(css)[1]);
  assert.equal(top(".RPStatusCaps"), top(".RPStatus") - up, "the piles stand on its top edge, as on the other panels");
  assert.equal(/width: \d+px/.exec(cssBody(css, ".RPStatusCaps"))[0], /width: \d+px/.exec(cssBody(css, ".RPStatus"))[0]);
  // (its blur clips what lies outside it: inside, the piles were not drawn at all, live 2026-12-24)
  const w = replayWorld();
  let caps = null;
  for (const p of findAll(w.f("RPView").GetParent(), "Panel").concat(findAll(w.f("RPStatus").GetParent(), "Panel"))) if (p.classes.has("RPStatusCaps")) caps = p;
  assert.ok(caps && caps.GetParent() === w.f("RPStatus").GetParent(), "beside the panel, not in it");
  assert.equal(findAll(w.f("RPStatus"), "Panel").filter((p) => p.classes.has("RPSnowCaps")).length, 0);
  assert.match(cssBody(css, ".RPBtn.RPBegin"), /margin: 12px 4px 0px 4px;/, "stronger than .RPBtn's own margin");
});

check("replay: the see-through holes are 25 % bigger zoomed far out, and as before close up", () => {
  // How it could fail (user 2026-12-24: bigger zoomed out, about 25 %): they grow close up too, jump at some zoom, shrink again
  // farther out, or grow in one direction only (a hole must stay on its button: the check above).
  const js = script("pg_replay.js"), get = (re) => re.exec(js)[0];
  const grow = require("node:vm").runInNewContext(`const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
    ${get(/const HOLE_FAR = .*;/)} ${get(/const ZOOM_MIN = .*;/)} ${get(/function holeGrow[\s\S]*?\n  \}/)}; holeGrow`);
  assert.ok(Math.abs(grow(0.6) - 1.25) < 1e-9, "the farthest zoom");
  assert.ok(grow(1) > 1.2 && grow(1) < 1.25, `the reset view: ${grow(1)}`);
  deq([2.5, 3, 10].map(grow), [1, 1, 1], "unchanged close up");
  for (let z = 0.6; z < 2.6; z += 0.05) assert.ok(grow(z) >= grow(z + 0.05) && grow(z) - grow(z + 0.05) < 0.02, `smooth at ${z}`);
  const w = replayWorld();
  w.show();
  const sizes = w.f("RPView").children.slice(0, -RP_VOL_PANELS).filter((p) => p.paneltype === "Image" && !p.classes.has("RPCityImg") && p.style.visibility === "visible")
    .map((p) => /scale3d\( ([\d.]+), ([\d.]+)/.exec(p.style.transform)).map((m) => [m[1] * 64 / 0.35, m[2] * 64 / 0.043]);
  assert.ok(sizes.length > 3 && sizes.every(([rx, ry]) => Math.abs(rx - 67 * grow(1)) < 0.5 && Math.abs(ry - 67 * grow(1)) < 0.5), `at the reset view: ${sizes[0]}`);
});

check("replay: no item card shows over the replay, whatever opened it, and the hidden screens take no mouse until it is left", () => {
  // How it could fail: the stats board beside the replay (moved aside at opacity 0) still takes the mouse and opens a card; a card
  // opened on the stats page, or later with no mouseout to come, stays over the map (user 2026-12-24); the stats page stays dead
  // after the replay; a card on the stats page is closed while the replay is hidden.
  const w = replayWorld();
  let page = w.f("RPView");
  while (page.id !== "PostGamePage") page = page.GetParent();
  const board = new MockPanel("Panel", page, "ScoreboardScreen");
  board.AddClass("PostGameScreen");
  board.hittest = board.hittestchildren = true;
  let root = page;
  while (root.GetParent()) root = root.GetParent();
  const card = new MockPanel("Panel", root, "CitadelModDetailsTooltip");
  const open = () => card.classes.has("TooltipVisible");
  card.classes.add("TooltipVisible");
  w.advance(1000);
  assert.ok(open() && board.hittestchildren === true, "the stats page: its card stays, its items take the mouse");
  w.show();
  assert.ok(!open(), "the replay shows: the card is closed");
  deq([board.hittest, board.hittestchildren], [false, false], "the hidden board takes no mouse");
  card.classes.add("TooltipVisible");
  w.advance(300);
  assert.ok(!open(), "a card that opens over the replay is closed");
  card.classes.add("TooltipVisible");
  page.FindChildTraverse("ReplayScreen").RemoveClass("Focused");
  w.advance(300);
  assert.ok(!open(), "left with a card open: closed");
  deq([board.hittest, board.hittestchildren], [true, true], "the stats page takes the mouse again");
  card.classes.add("TooltipVisible");
  w.advance(1000);
  assert.ok(open(), "and its cards stay open");
  assert.ok(noBoardErrors(w));
});

// MATCH REPLAY: what the demo puts on the map and in the feed (paths, troopers, rift, buildings).
"use strict";

const assert = require("node:assert/strict");
const { findAll, script, check, isCdJob, deq, DEMO_URL, read, cssBody, isTrQuery } = require("./harness.js");
const { noBoardErrors } = require("./board-world.js");
const { rpPanels, replayDemo, replayWorld, rpMarker, rpRow, rpSeek, replayMeta, replayWorldPos, RP_DODGE,
  RP_TELEPORT, REPLAY_ID, RP_M, onlyEstimateNote, rpLabels, replayCdJob } = require("./replay-world.js");

const rpFeed = (w) => w.f("RPFeed").children.filter((c) => c.classes.has("RPFeedRow"));
// the map times: the mid-boss pit's, then the two bridges' (their own marks, over the heroes)
// the map's timers: the mid-boss, the two bridge buffs, the rift (pg_replay.js timerMark order)
const rpTimers = (w) => rpPanels(w.f("RPMarks"), "RPTimerMark").map((p) => findAll(p, "Label")[0].text);

check("replay: heroes stand at their height from the demo; following one cuts the map above his floor, HEIGHT cuts it anywhere", () => {
  // How it could fail: EV2 is not asked (no heights: everyone on the street) or decodes off by a second; the cut hides
  // the wrong layers or none, or keeps cutting after unfollowing; the slider's ALL end still cuts.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const leaves = () => w.leaves().filter((l) => l.classes.has("RPCityImg"));
  const shownTop = () => leaves().filter((l) => l.style.visibility !== "collapse").length - 1;   // the highest layer
  const heroY = (slot) => rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[slot - 1]).y;
  // slot 3 goes up 1244 units at 100 s (about 40 px at this tilt); slot 4 stays on the street (it moves a few px)
  rpSeek(w, 99);
  const before = [heroY(3), heroY(4)];
  rpSeek(w, 101);
  assert.ok(heroY(3) < before[0] - 25, `slot 3 on the roof draws higher: ${heroY(3)} vs ${before[0]}`);
  assert.ok(Math.abs(heroY(4) - before[1]) < 8, `slot 4 on the street does not: ${heroY(4)} vs ${before[1]}`);
  // a hero in mid air gets a drop line to the surface under him, one on the ground none (user 2026-12-20: "don't make
  // the hero buttons hover on the ground, rather when mid air you should have that line [to the] ground"): at 110 s
  // slot 3 is at 1500 over a roof near 490 (GROUND), everyone else stands (or is off the map's surfaces)
  {
    const stemDraws = () => (w.f("RPMarks").children.find((c) => c.classes.has("RPStems")).__draws || [])
      .filter((d) => /^#(6A98F0|F0A23A)/.test(d.color));
    rpSeek(w, 60);
    assert.equal(stemDraws().length, 0, "no drop lines with everyone on the ground");
    rpSeek(w, 110);
    const lines = stemDraws().filter((d) => d.n === 2), rings = stemDraws().filter((d) => d.n === 21);
    assert.equal(lines.length, 1, "one drop line");
    assert.equal(rings.length, 1, "one ring where it lands");
    const b3 = rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[2]);
    const [x0, y0, x1, y1] = lines[0].pts;
    assert.ok(Math.abs(x1 - (b3.x + 20)) < 1 && Math.abs(y1 - (b3.y + 23)) < 1, "from slot 3's button");
    assert.ok(y0 - y1 > 25 && lines[0].color.startsWith("#F0A23A"), `down to the roof under him, in his team's colour: ${(y0 - y1).toFixed(1)} px`);
    const ringY = rings[0].pts.filter((_, i) => i % 2 === 1);
    assert.ok(Math.min(...ringY) < y0 && Math.max(...ringY) > y0, "the ring is round the line's foot");
  }
  rpSeek(w, 120);
  assert.equal(shownTop(), 46, "nothing cut");
  const allCablePts = (w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0);
  assert.ok(allCablePts > 100, `cables drawn: ${allCablePts}`);
  assert.equal(w.f("RPCutText").text, "ALL");
  // following slot 3 at 1500: cut at 1500 + 230 = 1730, in layer floor((1730 + 1066) / 115) = 24, the highest shown
  rpRow(w, 3).events.onactivate();
  w.advance(500);
  assert.equal(shownTop(), 24, "the layers above slot 3's floor are hidden");
  assert.equal(w.f("RPCutText").text, "FOLLOW");
  // the lane cables are never cut (user 2026-12-20: "lanes should not get cut on the height follow"): every stretch
  // still drawn, the higher ones too
  const cablePts = () => ((w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0));
  assert.ok(cablePts() >= allCablePts, `cables uncut while following: ${cablePts()} of ${allCablePts} points`);
  rpSeek(w, 60);
  assert.equal(shownTop(), 13, "back on the street (256 + 230 = 486: layer 13)");
  rpRow(w, 3).events.onactivate(); // unfollow
  w.advance(500);
  assert.equal(shownTop(), 46, "unfollowed: nothing cut");
  // HEIGHT: the left end cuts at layer 0's top (layer 1), the right end is ALL
  const cut = w.f("RPCut");
  cut.actuallayoutwidth = 100;
  w.mouse.x = 0;
  cut.events.onmousedown(); cut.events.onmouseup(); w.advance(300);
  assert.equal(shownTop(), 1, "cut at the bottom");
  w.advance(200);
  const cutPts = (w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0);
  assert.ok(cutPts >= allCablePts, `cables uncut by HEIGHT: ${cutPts} of ${allCablePts} points`);
  const vol = JSON.parse(script("pg_replay.js").match(/const VOL = (\{.*\});/)[1]);
  assert.equal(w.f("RPCutText").text, String(Math.round(vol.z0 + vol.dz)), "the cut's world height");
  w.mouse.x = 99;
  cut.events.onmousedown(); cut.events.onmouseup(); w.advance(300);
  assert.equal(shownTop(), 46, "ALL");
  assert.equal(w.f("RPCutText").text, "ALL");
  assert.ok(noBoardErrors(w));
});

check("replay: heroes move on the demo's path between the metadata's seconds and jump at a teleport (EV5); without it the metadata's seconds, its inserted ability samples dropped (RP3)", () => {
  // How it could fail: the page is asked for RP2 / EV4 (no paths); the paths decode off by a key or a second; a teleport
  // slides; an inserted pair of the metadata is taken as two seconds (the hero runs 2 s late from there on).
  const hero = (w, slot) => { const m = rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[slot - 1]); return [m.x + 20, m.y + 23]; };
  const screen = (x, y) => [960 + x / 21504 * RP_M, 540 - y / 21504 * RP_M];
  const near = (a, b, why) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1, `${why}: ${a.map((v) => v.toFixed(1))} vs ${b.map((v) => v.toFixed(1))}`);
  const meta = replayMeta();
  for (const p of meta.match_info.match_paths.paths) p.move_type = p.x_pos.map(() => 0);
  const p7 = meta.match_info.match_paths.paths.find((p) => p.player_slot === 7);
  p7.x_pos.splice(51, 0, p7.x_pos[50], p7.x_pos[50]);
  p7.y_pos.splice(51, 0, p7.y_pos[50], 0);
  p7.health.splice(51, 0, 100, 100);
  p7.move_type.splice(51, 0, 1, 1);
  const w = replayWorld({ api: { [REPLAY_ID]: meta } });
  w.show();
  w.advance(9000);
  const asks = (w.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).map((u) => JSON.parse(decodeURIComponent(u.split("#")[1])));
  assert.ok(asks.length && asks.every((a) => a.v === 3), "mp asks for RP3");
  w.f("RPMode2D").events.onactivate();
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 200);
  near(hero(w, 7), screen(...replayWorldPos(7, 200)), "slot 7 at 200 s after the inserted pair");
  rpSeek(w, 20.5);
  near(hero(w, 6), screen(...replayWorldPos(6, 20.5)), "the metadata alone: slot 6 on its seconds' line");
  // the demo: one events job of 16 queries, query 10 the paths'; slot 6 sidesteps between two seconds, slot 4 teleports
  const w2 = replayWorld({ demo: replayDemo() });
  w2.show();
  w2.advance(9000);
  const evPosts = (w2.web.posts || []).filter((p) => !isCdJob(p));
  assert.equal(evPosts.length, 1, "one events job");
  assert.equal(evPosts[0].queries.length, 16);
  assert.ok(/CCitadelPlayerPawn/.test(evPosts[0].queries[10]) && /"tick" % 8 = 0/.test(evPosts[0].queries[10]), "query 10 reads the paths");
  const got = w2.logs.find((l) => l.startsWith("[DPS] replay: demo events for 200000001"));
  assert.ok(got && /paths for 12 heroes/.test(got), `the paths are in: ${got}`);
  w2.f("RPMode2D").events.onactivate();
  w2.f("RPPlay").events.onactivate();
  rpSeek(w2, 20.5);
  const [x6, y6] = replayWorldPos(6, 20.5);
  near(hero(w2, 6), screen(x6 + RP_DODGE, y6), "slot 6 mid-sidestep");
  rpSeek(w2, 30.45);
  near(hero(w2, 4), screen(...replayWorldPos(4, 30.375)), "slot 4 holds before the teleport (no slide)");
  rpSeek(w2, 30.6);
  const [x4, y4] = replayWorldPos(4, 30.6);
  near(hero(w2, 4), screen(x4 + RP_TELEPORT, y4), "slot 4 after the teleport");
  // between keys a curve, not the chord: slot 9 on its circle (keys about 2.5 s apart, a chord up to 8 units = 0.35 px
  // inside the arc) stays on the arc
  const off = [];
  for (let t = 60; t < 75; t += 0.25) {
    rpSeek(w2, t);
    const [x9, y9] = screen(...replayWorldPos(9, t));
    const at9 = hero(w2, 9);
    off.push(Math.hypot(at9[0] - x9, at9[1] - y9));
  }
  const meanOff = off.reduce((a, b) => a + b, 0) / off.length;
  assert.ok(meanOff < 0.12, `slot 9 on the arc between keys: mean ${meanOff.toFixed(3)} px off`);
  rpSeek(w2, 110);
  assert.equal(rpMarker(findAll(w2.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[0]).shown, false, "slot 1 dead in the path's gap");
  rpSeek(w2, 125);
  near(hero(w2, 1), screen(...replayWorldPos(1, 125)), "slot 1 back on his path after the respawn");
  for (const l of w2.logs) assert.doesNotMatch(l, /NaN/);
});

check("replay: the lane cables follow the troopers' push from the demo's zipline nodes (EV4), not only the Guardians", () => {
  // How it could fail: EV4 is not asked or ZN decodes off; the stretches keep the Guardian rule (user 2026-12-20: "the
  // zip line did not get updated when the minion is pushed"); a stretch takes a far node's owner; the cable is not
  // redrawn when a node changes hands while paused.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const draws = () => w.f("RPMarks").children[0].__draws || [];
  const pts = (col) => draws().filter((d) => d.color === col).reduce((s, d) => s + d.n, 0);
  // lane 1's third node is nobody's until 120 s: a hollow stretch (two edges) there, none on lanes 4 and 6
  rpSeek(w, 100);
  const hollow100 = pts("#E8E2D4DD"), sap100 = pts("#6A98F0FF"), amb100 = pts("#F0A23AFF");
  assert.ok(hollow100 > 0, `a stretch nobody can ride at 100 s: ${hollow100}`);
  rpSeek(w, 130);
  assert.equal(pts("#E8E2D4DD"), 0, "the troopers pushed it: Amber's at 130 s");
  assert.ok(pts("#F0A23AFF") > amb100, `more Amber: ${pts("#F0A23AFF")} vs ${amb100}`);
  rpSeek(w, 190);
  assert.ok(pts("#6A98F0FF") < sap100, `lane 1's Sapphire end pushed to Amber at 180 s: ${pts("#6A98F0FF")} vs ${sap100}`);
  // (the Guardian rule alone would have kept lane 1 as it was until a Guardian fell, and then flipped a whole zone)
  assert.ok(w.logs.some((l) => /12 zipline nodes/.test(l)), "the twelve nodes decoded");
  assert.ok(noBoardErrors(w));
});

check("replay: a demo job that fails on the way is asked again on its own (32 s, 60 s, 120 s), then RETRY asks on a click", () => {
  // How it could fail: one network error leaves the replay without its demo events (live 2026-12-20, "post network";
  // user: "you need a refresher"); a retry comes before the page's 30 s hold is over and gets the same failure; the
  // countdown does not move; RETRY does nothing.
  const w = replayWorld({ demo: replayDemo() });
  w.web.demoPostDown = 1;
  w.show();
  w.advance(9000);
  const status = () => w.f("RPEvStatus").text;
  const retryShown = () => w.f("RPEvRetry").classes.has("RPEvRetryOn");
  assert.match(status(), /^DEMO EVENTS NOT REACHED · ASKING AGAIN IN 0:2\d \(1 \/ 3\)$/, status());
  assert.ok(!retryShown(), "no RETRY while it asks again on its own");
  w.advance(5000);
  assert.match(status(), /IN 0:(1\d|2[0-3]) /, `the countdown moves: ${status()}`);
  w.advance(30000);
  assert.equal(status(), "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE", `reached on the second try (no cooldown job in this world): ${status()}`);
  assert.ok(!retryShown());
  deq(w.web.posts.filter((p) => !isCdJob(p)).length, 2, "two event job POSTs");
  rpSeek(w, 160);
  assert.ok(!w.f("RPKoth").classes.has("RPHidden"), "the demo's rift is there");
  // every try fails: after the third RETRY shows, and a click starts again
  const w2 = replayWorld({ demo: replayDemo() });
  w2.web.demoPostDown = 4;
  w2.show();
  w2.advance(9000 + 33000 + 61000 + 121000);
  assert.equal(w2.f("RPEvStatus").text, "DEMO EVENTS NOT REACHED: NO SOUL BAGS, URN, REJUVENATORS OR COOLDOWNS");
  assert.ok(w2.f("RPEvRetry").classes.has("RPEvRetryOn"), "RETRY after the last try");
  deq(w2.web.posts.filter((p) => !isCdJob(p)).length, 4, "the first ask and three more");
  w2.advance(31000);   // (past the page's 30 s hold on the last failure)
  w2.f("RPEvRetry").events.onactivate();
  w2.advance(9000);
  assert.equal(w2.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE", "RETRY reached them");
  assert.ok(!w2.f("RPEvRetry").classes.has("RPEvRetryOn"));
  assert.ok(noBoardErrors(w) && noBoardErrors(w2));
});

check("replay: the demo's rift shows on the map with its capture ring and under the clock with each team's progress; each team's net worth beside the clock (EV3)", () => {
  // How it could fail: EV3 is not asked or decodes off (no rift, wrong second, teams swapped); the meter or the icon
  // stays after the rift; a blocked team is not greyed; the net worth is the wrong team's or a bucket off.
  // (user 2026-12-20: "the rift icon ... with the circle halo radius of the rift", "the progress koth meter showing at
  // the bottom [of the] timer", "the pink box is the team net worth")
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const koth = () => !w.f("RPKoth").classes.has("RPHidden");
  const pcts = () => [0, 1].map((k) => w.f(`RPKothPct${k}`).text);
  const rift = w.f("RPMarks").children.find((c) => c.classes.has("RPRift"));
  const ring = () => (w.f("RPMarks").children[0].__draws || []).filter((d) => d.color === "#5CF2D8EE" && d.n === 65);
  rpSeek(w, 100);
  assert.ok(!koth() && !rpMarker(rift).shown, "no rift before its warning (120 s)");
  // net worth: bucket 20 = Amber 600 + 40 x 20, Sapphire 500 + 30 x 20
  deq([w.f("RPNetText1").text, w.f("RPNetText2").text], ["1.4K", "1.1K"], "each team's net worth at 100 s");
  assert.ok(!w.f("RPNet1").classes.has("RPEmpty") && !w.f("RPNet2").classes.has("RPEmpty"));
  rpSeek(w, 130);
  assert.ok(koth(), "the meter from the warning");
  assert.equal(w.f("RPKothState").text, "RIFT OPENS IN 0:10");
  deq(pcts(), ["", ""], "no percent before it opens");
  assert.ok(rpMarker(rift).shown && rift.classes.has("RPRiftWarn"), "the icon at the site, dim");
  assert.equal(rpTimers(w)[3], "0:10", "the time to its opening under it");
  assert.equal(ring().length, 0, "no ring before it opens");
  // east site (x 7648): right of the map's centre
  assert.ok(rpMarker(rift).x > 960, `east: ${rpMarker(rift).x}`);
  rpSeek(w, 160);
  deq(pcts().map((s) => Math.abs(parseFloat(s) - [50, 15][pcts().indexOf(s)]) <= 2), [true, true], `50 % and 15 %: ${pcts()}`);
  assert.equal(w.f("RPKothFill0").style.width, pcts()[0], "the bar is its percent");
  assert.equal(w.f("RPKothSouls").text, "1482", "the reward");
  assert.ok(!rift.classes.has("RPRiftWarn"), "bright once open");
  assert.ok(w.f("RPKothFill0").GetParent().GetParent().classes.has("RPKothActive"), "Amber is capturing");
  assert.equal(ring().length, 1, "the capture radius drawn on the ground");
  const arcs = (w.f("RPMarks").children[0].__draws || []).filter((d) => d.thickness > 3 && d.n < 65 && d.n > 5 &&
    (d.color === "#F0A23AFF" || d.color === "#6A98F0FF") && d.softness === 1 && d.pts.length / 2 <= 34);
  assert.ok(arcs.length >= 2, `each team's progress arc: ${arcs.length}`);
  rpSeek(w, 167);
  assert.ok(w.f("RPKothFill1").GetParent().GetParent().classes.has("RPKothBlocked"), "Sapphire blocked from 165 s");
  rpSeek(w, 171);
  assert.equal(w.f("RPKothState").text, "RIFT SECURED BY THE HIDDEN KING");
  assert.ok(w.f("RPKoth").classes.has("RPKothWon0") && rift.classes.has("RPRiftWon0"), "in the scorer's colour");
  assert.equal(w.f("RPKothFill0").style.width, "100%");
  rpSeek(w, 185);
  assert.ok(!koth() && !rpMarker(rift).shown, "gone 5 s after its zone (173 s)");
  assert.ok(noBoardErrors(w));
});

check("replay: the demo events reach the feed, the side panels and the map (deadlock-api demo job via op ev)", () => {
  // How it could fail: op ev is never asked, or asked on a fresh page (a second 1 MB metadata download); a handle or
  // a controller maps to the wrong slot; the tick -> clock calibration is off; a feed row is missing or shows the
  // wrong players; assists, the exact ultimate cooldown, the urn carrier or the rejuvenator crystals do not follow.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  const got = w.logs.find((l) => l.startsWith("[DPS] replay: demo events for 200000001"));
  assert.ok(got, `demo events: ${w.logs.filter((l) => l.includes("demo")).slice(-3).join(" / ")}`);
  assert.match(got, /1 kills, 2 soul bags, 2 rejuvenator rows, 2 bosses, 5 urn rows, 1 casts, 1 ult cooldowns, heights for 12 heroes/);
  assert.equal(w.web.apiCalls.length, 1, "op ev reuses the page's metadata");
  assert.deepEqual(w.web.demoCalls.slice(0, 2), [`POST ${DEMO_URL}`, `GET ${DEMO_URL}/j1`], "one job, polled");
  assert.equal(w.web.downloads.filter((u) => /j1-/.test(u)).length, 16, "every result once (EV4: deadlock-api's cap of 16 queries a job)");
  assert.equal(w.web.evPost.queries.length, 16, "one job of 16 queries");
  w.f("RPPlay").events.onactivate(); // pause
  // the kill at 99.4 s: killer chip, slot 8's head (assist), slot 7's ability, the souls, FIRST BLOOD
  rpSeek(w, 100);
  const kill = rpFeed(w).find((r) => r.classes.has("RPFeed_kill"));
  assert.ok(kill, "a kill row");
  assert.equal(rpPanels(kill, "RPFeedChip").length, 2, "killer and victim");
  assert.equal(findAll(kill, "CitadelHeroImage").filter((p) => p.classes.has("RPFeedSmallHero")).length, 1, "one assist");
  assert.ok(findAll(kill, "Image").some((p) => p.classes.has("RPFeedAbility")), "the killing ability's icon");
  assert.equal(rpLabels(kill, "RPFeedGoldN")[0].text, "500");
  assert.ok(rpLabels(kill, "RPFeedTag").some((l) => l.text === "FIRST BLOOD"));
  assert.equal(rpLabels(rpRow(w, 8), "RPRowStat")[0].text, "0 / 0 / 1", "slot 8's assist");
  assert.equal(rpLabels(rpRow(w, 7), "RPRowStat")[0].text, "1 / 0 / 0");
  // soul bags: recovered (no tag), stolen (STOLEN)
  rpSeek(w, 126);
  const bags = rpFeed(w).filter((r) => r.classes.has("RPFeed_bag"));
  assert.equal(bags.length, 2);
  assert.deepEqual(bags.map((b) => rpLabels(b, "RPFeedTag").map((l) => l.text).join()), ["STOLEN", ""], "newest on top");
  // mid-boss down at 128 s: crystals until both are claimed, back 420 s after the kill
  rpSeek(w, 129);
  const pit = rpPanels(w.f("RPMarks"), "RPPit")[0];
  assert.ok(pit.classes.has("RPPitDown") && pit.classes.has("RPPitCrystal"), "down, crystals on the ground");
  assert.equal(rpTimers(w)[0], "6:59");
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_mid")), "the mid-boss row");
  rpSeek(w, 132);
  assert.ok(pit.classes.has("RPPitDown") && !pit.classes.has("RPPitCrystal"), "both crystals claimed");
  const rejuv = rpFeed(w).filter((r) => r.classes.has("RPFeed_rejuv"));
  assert.equal(rejuv.length, 2);
  assert.equal(rpLabels(rejuv[0], "RPFeedTag")[0].text, "STOLEN", "slot 9 took Amber's crystal");
  // the urn: slot 2's own pawn flag says he carries it from 145 s, he returns it at 200 s (on a return point)
  rpSeek(w, 146);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_urnTake")), "picked up");
  // the markers by slot (the carrier moves to the end of RPMarks), slot 1 is hero 1, slot 2 hero 2
  const heroes = [1, 2].map((id) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === id));
  assert.ok(heroes[1].classes.has("RPCarry"), "slot 2 carries the urn");
  // as the stock minimap (user 2026-12-21: "the urn when sticking to the map button player it should show like this and
  // the circle should fill the bg"): the ring filled gold, the urn over its lower right
  const carryCss = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(carryCss, ".RPHero.RPCarry .RPHeroRing"), /background-color: #F5C518;/);
  // every hero's ring filled with his team's colour (user 2026-12-21: "I want all to be filled")
  assert.match(cssBody(carryCss, ".RPHero.RPTeam0 .RPHeroRing"), /background-color: #E8920C;/);
  assert.match(cssBody(carryCss, ".RPHero.RPTeam1 .RPHeroRing"), /background-color: #4D7FE0;/);
  assert.match(cssBody(carryCss, ".RPHeroUrn"), /margin-top: 16px;[\s\S]*soul_jar_marker_psd\.vtex/);
  const kids = heroes[1].children;
  assert.ok(kids[kids.length - 1].classes.has("RPHeroUrn"), "the urn drawn last, over the ring");
  const heroOrder = w.f("RPMarks").children.filter((c) => c.classes.has("RPHero"));
  assert.equal(heroOrder[heroOrder.length - 1], heroes[1], "the carrier drawn after the other heroes");
  assert.ok(!heroes[0].classes.has("RPCarry"));
  rpSeek(w, 201);
  const back = rpFeed(w).find((r) => r.classes.has("RPFeed_urnReturn"));
  assert.ok(back, "delivered");
  assert.equal(rpLabels(back, "RPFeedGoldN").length, 0, "no souls claimed: the demo does not give a return's souls");
  assert.ok(!heroes[1].classes.has("RPCarry"), "no carrier after the delivery");
  // at most five rows, top left (user 2026-12-21: "move kill feed at the top left ... limit the kill feed to 5 bars")
  rpSeek(w, 239);
  assert.ok(rpFeed(w).length <= 5, `${rpFeed(w).length} feed rows`);
  const feedCss = cssBody(read("panorama/styles/detailed_postgame/pg_replay.css"), ".RPFeed");
  assert.match(feedCss, /horizontal-align: left;/);
  // slot 5: Siphon Life cast at 90 s (an estimate from the game file's cooldown), the ultimate's own cooldown 100-160 s
  const abil = (i) => rpPanels(rpRow(w, 5), "RPAbil")[i];
  rpSeek(w, 92);
  assert.ok(abil(0).classes.has("RPCooling") && abil(0).classes.has("RPEst"), "estimated cooldown");
  assert.match(rpLabels(abil(0), "RPAbilCdN")[0].text, /^~\d+$/);
  rpSeek(w, 110);
  assert.ok(abil(3).classes.has("RPCooling") && !abil(3).classes.has("RPEst"), "the ultimate's exact cooldown");
  assert.equal(rpLabels(abil(3), "RPAbilCdN")[0].text, "50");
  assert.match(String(rpPanels(abil(3), "RPAbilCd")[0].style.clip), /^radial\(50% 50%, 0deg, 300deg\)$/);
  rpSeek(w, 170);
  assert.ok(!abil(3).classes.has("RPCooling"), "ready again");
  onlyEstimateNote(w.f("RPEvStatus").text, "nothing missing");
});

check("replay: troopers show as circles in their team's colour where the game's minimap has them, between its samples", () => {
  // How it could fail: no troopers (user 2026-12-21: "we need the minion to be shown as a circle"); a parked slot
  // shows at the map's edge; the teams swap; a trooper jumps from sample to sample instead of walking; the page is asked
  // for version 6 without its op tr.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.cdPost.queries.some(isTrQuery), "the trooper query rides on the cooldown job (version 6)");
  assert.ok(w.logs.some((l) => /troopers: \d+ tracks over \d+ samples/.test(l)), "decoded");
  const dots = () => findAll(w.f("RPTroopers"), "Panel").filter((p) => p.classes.has("RPTrooper") && p.style.visibility !== "collapse");
  rpSeek(w, 40);
  assert.equal(dots().length, 0, "none yet (the parked slot is not shown)");
  rpSeek(w, 55);
  assert.equal(dots().length, 1);
  assert.ok(dots()[0].classes.has("RPTeam0"), "Amber's");
  const x55 = parseFloat(dots()[0].style.x);
  rpSeek(w, 65);
  assert.equal(dots().length, 2);
  assert.equal(dots().filter((d) => d.classes.has("RPTeam1")).length, 1, "and Sapphire's");
  const amber = () => dots().find((d) => d.classes.has("RPTeam0"));
  const x65 = parseFloat(amber().style.x);
  assert.ok(x65 > x55 + 5, `walking east: ${x55} -> ${x65}`);
  rpSeek(w, 65.25);
  const mid = parseFloat(amber().style.x);
  rpSeek(w, 65.5);
  assert.ok(mid > x65 && mid < parseFloat(amber().style.x), "smooth between samples");
  rpSeek(w, 90);
  assert.equal(dots().length, 0, "gone after 80 s");
  assert.ok(noBoardErrors(w));
});

check("replay: the map shows every building where the game has it, the mid-boss pit and the bridge buff timers; no demo is said", () => {
  // How it could fail: a building kind or position is lost (30 of them, from the demo's entities); the bridge timer
  // counts from the wrong clock; a match without a demo leaves the feed silently short.
  // 400 s long (the paths stop at 240 s), so the first bridge buffs (5:00) fall inside it
  const meta = replayMeta();
  meta.match_info.duration_s = 400;
  const w = replayWorld({ api: { [REPLAY_ID]: meta } });
  w.show();
  w.advance(3000);
  const objs = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPObj"));
  assert.equal(objs.length, 30, "6 Guardians, 6 Walkers, 12 Base Guardians, 4 Shrines, 2 Patrons");
  // sized like the stock minimap's buttons (40, 64, 40, 32, 80 px beside its 807 px map) on this map
  for (const [cls, n, px] of [["RPT1", 6, 40], ["RPT2", 6, 64], ["RPBase", 12, 40], ["RPShrine", 4, 32], ["RPTitan", 2, 80]]) {
    const some = objs.filter((p) => p.classes.has(cls));
    assert.equal(some.length, n, cls);
    for (const p of some) assert.equal(p.style.width, `${Math.round(px * RP_M / 807)}px`, `${cls} size`);
  }
  assert.equal(rpPanels(w.f("RPMarks"), "RPPit")[0].style.height, `${Math.round(64 * RP_M / 807)}px`, "the mid-boss pit's size");
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 100, 400);
  const bridges = rpPanels(w.f("RPMarks"), "RPBridge");
  assert.equal(bridges.length, 2);
  assert.deepEqual(rpTimers(w).slice(1, 3), ["3:20", "3:20"], "first buffs at 5:00");
  assert.ok(bridges.every((b) => !b.classes.has("RPBridgeUp")));
  rpSeek(w, 310, 400);
  assert.ok(bridges.every((b) => b.classes.has("RPBridgeUp")), "waiting at 5:10 (nobody near)");
  assert.deepEqual(rpTimers(w).slice(1, 3), ["", ""]);
  // the metadata's mid-boss kill (no demo): down with its respawn time
  rpSeek(w, 130, 400);
  const pit = rpPanels(w.f("RPMarks"), "RPPit")[0];
  assert.ok(pit.classes.has("RPPitDown"));
  assert.equal(rpTimers(w)[0], "6:58");
  assert.match(w.f("RPEvStatus").text, /^NO DEMO FOR THIS MATCH/);
  // the feed without the demo: the kill and the objective from the metadata
  rpSeek(w, 100, 400);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_kill")));
  rpSeek(w, 151, 400);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_obj")), "the Guardian's row");
});

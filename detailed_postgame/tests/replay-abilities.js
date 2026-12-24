// MATCH REPLAY: hero statuses, cooldowns, charges and the side panels. DPS_REAL_* diagnoses run from here.
"use strict";

const assert = require("node:assert/strict");
const vm = require("node:vm");
const { isStJob, readRaw, script, itemId, read, cssBody, check, findAll, PREFS_URL, PAGE_SCRIPTS, isCdJob, deq, isTrQuery, realKey, realRead } = require("./harness.js");
const { noBoardErrors } = require("./board-world.js");
const { replayMeta, replayCdJob, replayDemo, replayStJob, replayWorld, rpRow, rpLabels, rpPanels, rpSeek,
  replaySt2Job, ST2_IDS, onlyEstimateNote, REPLAY_ID, rpRows } = require("./replay-world.js");

check("replay: hero statuses (op st) show on the map button (one main status: CUBE > STUN > SLEEP > SILENCE > ABILITY MOVEMENT) and as a strip on the roster row", () => {
  // How it could fail: the status job is asked before the cooldowns' (the page builds on the events' job and a blank page
  // would start the 16-query job again) or never; a span lands on the wrong slot, state or time (the notify row with a
  // blind flag taken for a stun's ability, the pre-death stun kept); the map button shows a lesser status over a cube or
  // a stun, or keeps a ring after it ends; the ability badge is missing or in the wrong team's colour; the strip lists
  // only the main one; the right-hand team's strip is not mirrored; RPCarry / RPLowHp / RPDying / RPFollow stop working
  // beside it; and a failed job (here: no demo for it) leaves the rows taller or throws.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
  w.show();
  w.advance(16000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.stPost && isStJob(w.web.stPost), "the status job was posted");
  assert.ok(w.web.posts.indexOf(w.web.stPost) > w.web.posts.indexOf(w.web.cdPost), "after the cooldowns' job");
  assert.equal(w.web.posts.filter((p) => isStJob(p)).length, 1, "asked once");
  assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 7 spans, 3 abilities/.test(l)), "decoded: 7 spans (the pre-death stun and the non-hero pawn left out)");
  const meta = replayMeta().match_info.players;
  const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
  const states = (p) => ["Stun", "Silence", "Sleep", "Cube", "Move"].filter((s) => p.classes.has(`RPSt${s}`));
  const badge = (p) => findAll(p, "Image").find((i) => i.classes.has("RPHeroStImg"));
  const chips = (slot) => rpPanels(rpRow(w, slot), "RPStChip").filter((c) => c.classes.has("RPStOn"));
  const chipN = (c) => rpLabels(c, "RPStN")[0].text;
  assert.ok(w.f("RPView").GetParent().classes.has("RPStRows"), "taller rows once the spans are in");
  rpSeek(w, 5);
  assert.deepEqual(states(hero(2)), [], "nothing before it starts");
  assert.equal(chips(2).length, 0);
  // slot 2 stunned 30-33 s, no ability known: the red ring and the glyph, no badge, the grey chip
  rpSeek(w, 31);
  assert.deepEqual(states(hero(2)), ["Stun"]);
  assert.ok(!hero(2).classes.has("RPStAb"), "the blind notify row names no stun ability");
  let c2 = chips(2);
  assert.equal(c2.length, 1);
  assert.ok(c2[0].classes.has("RPStMain") && c2[0].classes.has("RPStStun") && !c2[0].classes.has("RPStAb"));
  assert.match(chipN(c2[0]), /^[12]\.\d$/, `seconds left: ${chipN(c2[0])}`);
  // slot 5 under Mo & Krill's Combo (slot 8, Sapphire) 80-82.4 s: stun ring + the Combo's icon, ringed in Sapphire's colour
  rpSeek(w, 80.6);
  assert.deepEqual(states(hero(5)), ["Stun"]);
  assert.ok(hero(5).classes.has("RPStAb") && hero(5).classes.has("RPStBySapphire") && !hero(5).classes.has("RPStByAmber"));
  assert.match(badge(hero(5)).src || "", /grappler_combo/, "the Combo's icon");
  const c5 = chips(5);
  assert.equal(c5.length, 1);
  assert.ok(c5[0].classes.has("RPStBySapphire") && /grappler_combo/.test(findAll(c5[0], "Image")[0].src || ""));
  assert.match(chipN(c5[0]), /^1\.\d$/);
  // slot 3 cubed by slot 4 (Amber) 50-56 s, stunned inside 52-54 s: the button shows the cube, the strip both (cube first)
  rpSeek(w, 51);
  assert.deepEqual(states(hero(3)), ["Cube"]);
  assert.match(badge(hero(3)).src || "", /viscous_restorative_goo/, "the Cube badge");
  assert.ok(hero(3).classes.has("RPStByAmber"));
  assert.equal(chips(3).length, 1);
  rpSeek(w, 53);
  assert.deepEqual(states(hero(3)), ["Cube"], "a stun inside the cube does not take the button");
  const c3 = chips(3);
  assert.equal(c3.length, 2);
  assert.ok(c3[0].classes.has("RPStMain") && c3[0].classes.has("RPStCube") && c3[1].classes.has("RPStStun") && !c3[1].classes.has("RPStMain"));
  rpSeek(w, 55);
  assert.deepEqual(states(hero(3)), ["Cube"]);
  assert.equal(chips(3).length, 1, "the stun is over, the cube goes on");
  rpSeek(w, 57);
  assert.deepEqual(states(hero(3)), [], "ring gone with the cube");
  assert.equal(chips(3).length, 0);
  // slot 6 silenced by slot 7 (Sapphire) 100-103 s; slot 7 asleep 120-125 s with ability movement from 121-123 s: sleep wins
  rpSeek(w, 101);
  assert.deepEqual(states(hero(6)), ["Silence"]);
  assert.ok(hero(6).classes.has("RPStAb") && hero(6).classes.has("RPStBySapphire"));
  rpSeek(w, 122);
  assert.deepEqual(states(hero(7)), ["Sleep"], "sleep over ability movement");
  assert.deepEqual(chips(7).map((c) => ["Sleep", "Move"].find((s) => c.classes.has(`RPSt${s}`))), ["Sleep", "Move"], "both in the strip, the main one first");
  assert.ok(chips(7)[0].classes.has("RPStMain"));
  rpSeek(w, 124);
  assert.deepEqual(states(hero(7)), ["Sleep"]);
  assert.equal(chips(7).length, 1);
  // slot 1 died at 99.4 s: the stun before it was dropped (the pre-death pattern), nothing on the dead button
  rpSeek(w, 99);
  assert.deepEqual(states(hero(1)), []);
  // beside the other states: following a hero and the stun together keep both classes
  rpSeek(w, 31);
  const follow = rpRow(w, 2);
  follow.events.onactivate();
  w.advance(300);
  assert.ok(hero(2).classes.has("RPFollow") && hero(2).classes.has("RPStStun"), "follow and stun together");
  // the style sheet: the cube's pale blue square frame, the stun's red halo, rings kept, rows taller only with the strip
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(css, ".RPHero.RPStCube .RPHeroRing"), /border-radius: 6px;[\s\S]*border: 3px solid #cfeeff;/);
  assert.match(cssBody(css, ".RPHero.RPStStun .RPHeroStRing"), /visibility: visible;[\s\S]*#ff2a2a/);
  assert.match(cssBody(css, ".RPHero.RPStStun .RPHeroStMark"), /icon_stun\.vsvg/);
  // placed by margins, no zero-height holder (it drew nothing in the game, live 2026-12-21)
  assert.match(cssBody(css, ".RPHero"), /flow-children: none;/, "the button's parts are placed by their margins");
  assert.match(cssBody(css, ".RPHeroHp"), /margin-top: 42px;/, "the health bar stays under the ring");
  assert.match(cssBody(css, ".RPHeroUrn"), /margin-top: 16px;/, "the urn keeps its place");
  assert.ok(!/\.RPHeroSt \{/.test(css), "no zero-height status holder");
  assert.match(cssBody(css, ".RPStRows .RPRow"), /height: 108px;/);
  assert.match(cssBody(css, ".RPRowSt"), /visibility: collapse;/);
  assert.match(cssBody(css, ".RPTeamRight .RPRowSt"), /flow-children: left;/, "the right-hand strip mirrors");
  assert.match(cssBody(css, ".RPTeamRight .RPStChip"), /flow-children: left;/);
  for (const keep of [".RPHero.RPCarry .RPHeroRing", ".RPHero.RPLowHp .RPHeroRing", ".RPHero.RPDying .RPHeroRing", ".RPHero.RPFollow .RPHeroRing"]) {
    assert.ok(cssBody(css, keep), `${keep} still there`);
  }
  assert.ok(css.indexOf(".RPHero.RPStCube .RPHeroRing") > css.indexOf(".RPHero.RPLowHp .RPHeroRing"), "status rules after the ring rules");
  const kids = hero(2).children;
  assert.ok(kids[kids.length - 1].classes.has("RPHeroUrn"), "the urn is still drawn last");
  assert.ok(kids[0].classes.has("RPHeroStRing"), "the status ring first, under the hero's ring");
  assert.ok(kids.some((k) => k.classes.has("RPHeroStMark")) && kids.some((k) => k.classes.has("RPHeroStBadge")), "the glyph and the badge on the button");
  assert.equal(rpRow(w, 8).parent.classes.has("RPTeamRight"), true, "slot 8 is a right-hand row");
  assert.ok(rpPanels(rpRow(w, 8), "RPRowSt").length === 1 && rpPanels(rpRow(w, 2), "RPRowSt").length === 1, "a strip on every row");
  assert.ok(noBoardErrors(w));
});

check("replay: hero statuses of SP2 (relay op st version 2): the tier decides the main status (cube, ultimate, game-changing, other), then how much the state disables, then the later start; every new state shows; estimated ones are marked", () => {
  // How it could fail: a plain stun takes the button from an ultimate's state (severity before tier), an ultimate beats the
  // cube, a game-changing sleep loses to a plain stun, a state of SP2 is dropped (an unknown id), the start gaps of SP2 are
  // read as starts (every later record lands early), the strip is ordered differently from the button, an estimated state
  // looks exact (no marker, no "~" before its seconds), or the estimate runs past its base duration.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replaySt2Job() });
  w.show();
  w.advance(16000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.stPost && isStJob(w.web.stPost), "the status job was posted");
  assert.equal(w.web.stPost.queries.length, 3, "three queries, within the job's limits");
  assert.ok(w.web.stPost.queries[2].includes("ability_name") && w.web.stPost.queries[2].includes("ability_nurse_fear"), "the cast query names the cast-only abilities");
  assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 20 spans, 16 abilities/.test(l)), `decoded: ${w.logs.filter((l) => /hero statuses/.test(l))}`);
  const meta = replayMeta().match_info.players;
  const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
  const NAMES = ["Stun", "Silence", "Sleep", "Cube", "Move", "Curse", "Root", "Hex", "Chain", "Night", "Drag", "Pulldown", "Fear", "Blind", "Crow", "Disarm", "Bleed"];
  const states = (p) => NAMES.filter((s) => p.classes.has(`RPSt${s}`));
  const chips = (slot) => rpPanels(rpRow(w, slot), "RPStChip").filter((c) => c.classes.has("RPStOn"));
  const chipStates = (slot) => chips(slot).map((c) => NAMES.find((s) => c.classes.has(`RPSt${s}`)));
  const chipN = (c) => rpLabels(c, "RPStN")[0].text;
  const badge = (p) => findAll(p, "Image").find((i) => i.classes.has("RPHeroStImg"));
  const at = (slot, t, main, strip, why) => {
    rpSeek(w, t);
    assert.deepEqual(states(hero(slot)), main, `${why}: the button of slot ${slot} at ${t} s`);
    assert.deepEqual(chipStates(slot), strip, `${why}: the strip of slot ${slot} at ${t} s`);
  };
  // an ultimate's state beats a plain stun that is more disabling, also when the stun began later
  at(2, 31, ["Night"], ["Night"], "Eternal Night alone");
  at(2, 33, ["Night"], ["Night", "Stun"], "the ultimate over a plain stun (tier before severity)");
  assert.ok(chips(2)[0].classes.has("RPStMain") && !chips(2)[1].classes.has("RPStMain"));
  at(2, 36, ["Night"], ["Night"], "the stun is over");
  at(2, 39, [], [], "all over");
  // the cube beats an ultimate; the ultimate is back after it
  at(3, 49, ["Night"], ["Night"], "Eternal Night before the cube");
  at(3, 52, ["Cube"], ["Cube", "Night"], "the cube over the ultimate");
  at(3, 57, ["Night"], ["Night"], "after the cube");
  // a game-changing sleep beats a plain stun, which disables more
  at(4, 70.5, ["Sleep"], ["Sleep"], "Sleep Dagger alone");
  at(4, 71.5, ["Sleep"], ["Sleep", "Stun"], "game-changing over a plain stun");
  at(4, 72.5, ["Sleep"], ["Sleep"], "the stun is over");
  // the same tier: the state that disables more first (a plain stun over a plain silence), the silence after it
  at(5, 91, ["Silence"], ["Silence"], "a plain silence alone");
  at(5, 93, ["Stun"], ["Stun", "Silence"], "plain stun over plain silence (severity)");
  at(5, 94.5, ["Silence"], ["Silence"], "the stun is over");
  // the states the first page did not have
  at(6, 101, ["Curse"], ["Curse", "Silence"], "Apollo's curse over the silence that goes with it");
  assert.ok(hero(6).classes.has("RPStAb") && hero(6).classes.has("RPStBySapphire"), "the curse names Apollo's ultimate and its caster's team");
  at(7, 111, ["Root"], ["Root"], "root");
  assert.ok(hero(7).classes.has("RPStByAmber"), "Grasping Hands' caster is Amber");
  at(8, 121, ["Hex"], ["Hex"], "hex");
  at(9, 131, ["Chain"], ["Chain"], "chained, named by Chain Gang's cast");
  assert.ok(hero(9).classes.has("RPStAb") && hero(9).classes.has("RPStByAmber"), "the cast gives the ability and its caster");
  at(10, 140.5, ["Drag"], ["Drag"], "dragged");
  at(11, 151, ["Pulldown"], ["Pulldown"], "pulled down");
  assert.ok(hero(11).classes.has("RPStByAmber"), "the netshot cast's caster");
  at(12, 161, ["Fear"], ["Fear"], "fear");
  assert.ok(hero(12).classes.has("RPStByAmber"));
  // the estimated ones: marked on the button and in the strip, for their base duration only
  at(1, 171, ["Blind"], ["Blind"], "Sand Blast (estimated blind)");
  assert.ok(hero(1).classes.has("RPStEst"), "the button marks the estimate");
  assert.ok(chips(1)[0].classes.has("RPStEst") && /^~\d\.\d$/.test(chipN(chips(1)[0])), `the strip marks it: ${chipN(chips(1)[0])}`);
  assert.ok(!hero(2).classes.has("RPStEst"), "an exact state is not marked");
  at(1, 173, [], [], "Sand Blast ends after its base 2.5 s");
  at(2, 177, ["Crow"], ["Crow"], "Crow Familiar (estimated)");
  at(2, 180.5, [], [], "Crow Familiar ends after 5 s");
  at(3, 186, ["Disarm"], ["Disarm"], "Tail Whack (estimated disarm)");
  at(3, 187.5, [], [], "Tail Whack ends after 2 s");
  at(4, 192, ["Bleed"], ["Bleed"], "Serrated Knives (estimated bleed)");
  at(4, 196, [], [], "Serrated Knives ends after 5 s");
  // the exact ones carry no mark
  rpSeek(w, 33);
  assert.ok(!hero(2).classes.has("RPStEst") && !chips(2).some((c) => c.classes.has("RPStEst")));
  assert.ok(noBoardErrors(w));
  // the style sheet: a ring and a glyph for every new state, the stock icons only where the pack has them
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const STOCK = /^s2r:\/\/panorama\/images\/(hud\/modifiers\/icon_(bleed|disarm|invisible|tether|toxic)|icons\/properties\/condition_(chain|curse|immobilize|knockdown|shock)|hud\/icons\/skull)\.vsvg$/;
  for (const s of NAMES.slice(5)) {
    assert.match(cssBody(css, `.RPHero.RPSt${s} .RPHeroStRing`), /visibility: visible;[\s\S]*border: 4px solid #[0-9a-f]{6};/, s);
    const url = /url\("([^"]+)"\)/.exec(cssBody(css, `.RPHero.RPSt${s} .RPHeroStMark`));
    assert.ok(url && STOCK.test(url[1]), `${s}: a stock icon of the pack (${url && url[1]})`);
    assert.match(cssBody(css, `.RPStChip.RPSt${s} .RPStGlyph`), /wash-color: #[0-9a-f]{6};/, s);
  }
  assert.match(cssBody(css, ".RPHero.RPStEst .RPHeroStEst"), /visibility: visible;/, "the estimate's tilde");
  assert.match(cssBody(css, ".RPHero.RPStEst .RPHeroStRing"), /opacity: 0\.55;/, "a fainter ring");
});

check("replay: the status tiers are in the generated tables (ultimates 1, game-changing 2)", () => {
  // How it could fail: the generator drops the tiers (every span is tier 3 and a stun always wins), or an ultimate's id is
  // missing. (The order the mod makes of them: replay-model.js.)
  const tables = vm.runInNewContext(`${read("panorama/scripts/detailed_postgame/pg_replay_tables.js")}; RP_TABLES`);
  assert.ok(tables.tiers && Object.keys(tables.tiers).length > 60, "the tiers table");
  const tier = (id) => tables.tiers[id];
  for (const id of [ST2_IDS.night, 1917840730, 3762861984, 3427093887, 494112189, 3190606822]) assert.equal(tier(id), 1, `ultimate ${id}`);
  for (const id of [ST2_IDS.sleep, ST2_IDS.hands, ST2_IDS.hex, ST2_IDS.cart, 1074714947, 664285540]) assert.equal(tier(id), 2, `game-changing ${id}`);
  for (const id of [ST2_IDS.ground, ST2_IDS.barrel, ST2_IDS.sand, ST2_IDS.crow, ST2_IDS.tail, ST2_IDS.knives, 3788152387]) assert.equal(tier(id), undefined, `ordinary ${id}`);
});

check("replay: SP1 still decodes (a page that answers version 1, or a hello without st2), and the version asked follows the hello", () => {
  // How it could fail: the decoder insists on SP2, SP1's start is read as a gap, the mod asks version 2 of a page that lacks
  // it, or the old page's states (stun, silence, sleep, cube, ability movement) stop showing.
  const saved = PAGE_SCRIPTS[PREFS_URL];
  const sp1Page = saved.replace('request.v === 2 ? "st2" : "st"', '"st"');
  assert.notEqual(sp1Page, saved, "the version switch is where the test expects it");
  const NAMES = ["Stun", "Silence", "Sleep", "Cube", "Move"];
  const run = (script, label) => {
    PAGE_SCRIPTS[PREFS_URL] = script;
    try {
      const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
      w.show();
      w.advance(16000);
      w.f("RPPlay").events.onactivate();
      assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 7 spans, 3 abilities/.test(l)), `${label}: decoded ${w.logs.filter((l) => /hero statuses/.test(l))}`);
      const meta = replayMeta().match_info.players;
      const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
        findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
      const states = (p) => NAMES.filter((s) => p.classes.has(`RPSt${s}`));
      rpSeek(w, 31);
      assert.deepEqual(states(hero(2)), ["Stun"], label);
      rpSeek(w, 53);
      assert.deepEqual(states(hero(3)), ["Cube"], `${label}: the cube over the stun`);
      rpSeek(w, 122);
      assert.deepEqual(states(hero(7)), ["Sleep"], `${label}: sleep over ability movement`);
      assert.ok(noBoardErrors(w));
      return w;
    } finally {
      PAGE_SCRIPTS[PREFS_URL] = saved;
    }
  };
  run(sp1Page, "a page answering SP1");
  run(saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev,cd,tr,pt,st"'), "a hello without st2");
  const sp2 = run(saved, "the page");
  assert.ok(sp2.web.stPost.queries[1].includes("AbilityNotifyEvent") && !/status_impact" > 0/.test(sp2.web.stPost.queries[1]), "version 2 asks every notify row (Eternal Night's has no status_impact)");
});

check("replay: a status job that fails, or a page without op st, leaves the replay as it was (no strip, no taller rows, no error)", () => {
  // How it could fail: the failed job raises, the rows grow anyway, the gate waits for it, or the status line stays on.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(16000);
  assert.ok(w.web.stPost, "asked");
  assert.ok(w.logs.some((l) => /no hero statuses: nodemo/.test(l)), "the 404 is logged");
  assert.ok(w.logs.some((l) => /replay: begin \(all loaded\)/.test(l)), "the start gate did not wait for it");
  assert.ok(!w.f("RPView").GetParent().classes.has("RPStRows"), "rows as before");
  rpSeek(w, 31);
  assert.equal(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero") && /RPSt(Stun|Cube|Sleep|Silence|Move)/.test([...p.classes].join(" "))).length, 0);
  assert.equal(rpPanels(rpRow(w, 2), "RPStChip").filter((c) => c.classes.has("RPStOn")).length, 0);
  onlyEstimateNote(w.f("RPEvStatus").text, "no status line");
  assert.ok(noBoardErrors(w));
  // a page from before op st (hello without it): never asked
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev,cd,tr,pt"');
  try {
    const old = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
    old.show();
    old.advance(16000);
    assert.ok(!old.web.stPost, "a page without op st is not asked");
    assert.ok(old.logs.some((l) => /no hero statuses: the replay page has no op st/.test(l)));
    assert.ok(noBoardErrors(old));
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
});

check("replay: the exact cooldowns come from a second demo job (op ev version 5) once the events are in, and replace the estimates", () => {
  // How it could fail: the cooldown job is never asked, or asked before the events (the page builds on their job); its
  // windows decode off (base 36 gaps and lengths) or land on the wrong slot or ability; an active item's cooldown is
  // missing; a page without it (no op cd) is asked anyway.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.cdPost && isCdJob(w.web.cdPost), "the cooldown job was posted");
  assert.ok(w.web.posts.indexOf(w.web.cdPost) > w.web.posts.indexOf(w.web.evPost), "after the events' job");
  assert.ok(w.logs.some((l) => /exact cooldowns for 200000001 in \d+ ms: \d+ ability \/ item records/.test(l)), "decoded");
  const ab = (i) => rpPanels(rpRow(w, 5), "RPAbil")[i];
  const n = (i) => rpLabels(ab(i), "RPAbilCdN")[0].text;
  rpSeek(w, 92);
  assert.ok(ab(0).classes.has("RPCooling") && !ab(0).classes.has("RPEst"), "Siphon Life's exact cooldown");
  assert.match(n(0), /^1[34]$/, `to 105 s (rescaled at 95 s, one window): ${n(0)}`);
  rpSeek(w, 160);
  assert.match(n(0), /^1[01]$/, `the second window to 170 s: ${n(0)}`);
  // Cold Front (no cast in the events: no estimate) is cooling from the demo alone
  rpSeek(w, 40);
  const tile = rpPanels(rpRow(w, 5), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  assert.ok(tile && tile.classes.has("RPCooling") && !tile.classes.has("RPEst"), "the active item's exact cooldown");
  assert.match(rpLabels(tile, "RPItemCdN")[0].text, /^2[23]$/, `its seconds left (to 62 s), no ~: ${rpLabels(tile, "RPItemCdN")[0].text}`);
  rpSeek(w, 70);
  assert.ok(!tile.classes.has("RPCooling") && rpLabels(tile, "RPItemCdN")[0].text === "", "over at 62 s");
  onlyEstimateNote(w.f("RPEvStatus").text, "nothing missing");
  assert.ok(noBoardErrors(w));
});

check("replay: exact charges count on the icon and the recharge shows only with none left; the ultimate is read with the rows' ticks", () => {
  // How it could fail: no counter on a charge ability (user 2026-12-21: "show the charges count on the ability icon"),
  // or a guessed one (~) while the demo has the count; the recharge sweeps while a charge is left; an ultimate whose start
  // the engine dates back or holds near ready (Ivy's Air Drop: start and end moved together while she takes damage)
  // merges into one long window (user: "the ivy ultimate is 400+s when it's just 100s").
  const meta = replayMeta();
  const learn = (slot, id) => meta.match_info.players.find((p) => p.player_slot === slot).items.push({ game_time_s: 10, item_id: id,
    upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 });
  learn(12, 1235098866);
  learn(7, 3503044146); // slot 7 = hero 8: Heavy Barrage
  const demo = replayDemo();
  const GST = 47.671875, tk = (t) => Math.round(t * 64);
  // slot 7's ultimate (controller entity 27; the match is 240 s): cast at 60 s with its start dated back to 30 s (ends
  // 130 s); held 3.5 s from ready from 139.5 s to 146.5 s (start and end + 1 s a row); cast again at 160 s (to 260 s)
  demo[8].push({ tick: tk(60), e: 27, s: GST + 30, en: GST + 130 });
  for (let k = 0; k <= 7; k++) demo[8].push({ tick: tk(139.5 + k), e: 27, s: GST + 43 + k, en: GST + 143 + k });
  demo[8].push({ tick: tk(160), e: 27, s: GST + 160, en: GST + 260 });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  const ab = (slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (slot, i) => rpLabels(ab(slot, i), "RPAbilCdN")[0].text;
  const chg = (slot, i) => rpLabels(ab(slot, i), "RPAbilChg")[0].text;
  rpSeek(w, 80);
  assert.equal(chg(12, 0), "2", "both charges, exact (no ~)");
  rpSeek(w, 105);
  assert.equal(chg(12, 0), "1");
  assert.ok(ab(12, 0).classes.has("RPCooling") && !ab(12, 0).classes.has("RPEst"), "the lockout between charges");
  assert.match(n(12, 0), /^[23]$/, `to 107.5 s, not the recharge to 128 s: ${n(12, 0)}`);
  rpSeek(w, 112);
  assert.ok(!ab(12, 0).classes.has("RPChgEmpty") || chg(12, 0) === "0", "none left");
  assert.equal(chg(12, 0), "0");
  rpSeek(w, 120);
  assert.match(n(12, 0), /^[89]$/, `none left: the recharge to 128 s: ${n(12, 0)}`);
  rpSeek(w, 130);
  assert.equal(chg(12, 0), "1");
  assert.ok(!ab(12, 0).classes.has("RPCooling"), "a charge left, its recharge to 156 s not swept");
  rpSeek(w, 160);
  assert.equal(chg(12, 0), "2");
  assert.ok(!ab(5, 0).classes.has("RPHasChg"), "no counter without charges");
  // slot 7's ultimate: ready before its cast, 70 s from it, the hold as its own few seconds, then the next cast
  rpSeek(w, 50);
  assert.ok(!ab(7, 3).classes.has("RPCooling"), "ready at 50 s: the start dated back to 30 s is not shown before the cast");
  rpSeek(w, 90);
  assert.ok(ab(7, 3).classes.has("RPCooling") && !ab(7, 3).classes.has("RPEst"));
  assert.match(n(7, 3), /^(39|40|41)$/, `to 130 s: ${n(7, 3)}`);
  rpSeek(w, 135);
  assert.ok(!ab(7, 3).classes.has("RPCooling"), "ready between 130 s and the hold");
  rpSeek(w, 143);
  assert.match(n(7, 3), /^[5-8]$/, `held to 150 s: ${n(7, 3)}`);
  rpSeek(w, 200);
  assert.match(n(7, 3), /^(59|60|61)$/, `the next cast, to 260 s (not one window from 30 s): ${n(7, 3)}`);
  assert.ok(noBoardErrors(w));
});

check("replay: without the exact windows an ultimate's merged rows never outgrow its cooldown", () => {
  // How it could fail: the EV rows (no ticks) of a held ultimate chain into one window of several hundred seconds
  // (Ivy's Air Drop read 676.6 .. 1149.8 in 150434964).
  const demo = replayDemo();
  const GST = 47.671875, tk = (t) => Math.round(t * 64);
  // slot 7 (hero 8, Heavy Barrage learned at 10 s: 200 s): rows every 20 s, each a full cooldown from its start, so
  // each starts inside the one before (the old merge: one window 20 .. 320 s)
  const meta = replayMeta();
  meta.match_info.players.find((p) => p.player_slot === 7).items.push({ game_time_s: 10, item_id: 3503044146, upgrade_id: 0,
    sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 });
  for (let k = 0; k < 6; k++) demo[8].push({ tick: tk(20 + 20 * k), e: 27, s: GST + 20 + 20 * k, en: GST + 220 + 20 * k });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate();
  const ult = rpPanels(rpRow(w, 7), "RPAbil")[3];
  const T = vm.runInNewContext(read("panorama/scripts/detailed_postgame/pg_replay_tables.js") + "; RP_TABLES");
  const longest = Math.max(...T.abilities[T.heroes["8"][3]][1]);
  let most = 0;
  for (let t = 20; t <= 235; t += 5) {
    rpSeek(w, t);
    const v = Number(rpLabels(ult, "RPAbilCdN")[0].text.replace("~", "")) || 0;
    if (v > most) most = v;
  }
  assert.ok(most > 0 && most <= longest + 5, `the longest countdown ${most} s, the cooldown ${longest} s`);
  assert.ok(noBoardErrors(w));
});

check("replay: estimated cooldowns apply the items' cooldown reduction and duration, start when the channel ends, and count charges", () => {
  // How it could fail: an item's cooldown reduction or duration is ignored (user 2026-12-20: "if the player has a
  // cooldown or duration increase the ability cooldown should be applied"); the sweep starts at the cast of an ability
  // whose cooldown waits for its channel ("the cooldown does not start [at the cast], only when casting is done"); a
  // charge ability shows a cooldown while it still has a charge, or none once it has none.
  const meta = replayMeta();
  const pl = (slot) => meta.match_info.players.find((p) => p.player_slot === slot);
  const buy = (slot, t, id, info) => pl(slot).items.push({ game_time_s: t, item_id: id, upgrade_id: 0, sold_time_s: 0, flags: 0,
    imbued_ability_id: 0, upgrade_info: info || 0 });
  // slot 6 plays hero 88 (Hexing Brew 2003165630: cooldown 28 s, 1 s channel, the cooldown from the channel's end,
  // the channel x the ability duration items); Improved Cooldown (20 %) and Superior Duration (+28 %) from 50 s
  pl(6).hero_id = 88;
  pl(6).items = [];
  buy(6, 10, 2003165630, 1 << 16);
  buy(6, 50, 3261353684);
  buy(6, 50, 2717651715);
  // slot 12 (hero 14): Explosive Barrel (1235098866: 2 charges at levels 1 and 2, 3 from the second upgrade, 28 s each,
  // 7.5 s between charges); slot 6 also uses Cold Front (an active item, 25 s) at 140 s
  buy(12, 10, 1235098866, 1 << 16);
  buy(6, 20, 1976391348);
  const demo = replayDemo();
  const h = (s) => (5 << 14) | (100 + s);
  demo[6].push({ tick: 100 * 64, p: h(6), c: h(6), n: "ability_baba_hexing_brew" },
    { tick: 100 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" }, { tick: 102 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" },
    { tick: 140 * 64, p: h(6), c: h(6), n: "upgrade_cold_front" });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const ab = (slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (slot, i) => rpLabels(ab(slot, i), "RPAbilCdN")[0].text;
  // Hexing Brew: channelling from 100 s, the cooldown from 101 + 1 x 1.28 = 101.28 s for 28 x 0.8 = 22.4 s (to 123.68)
  rpSeek(w, 100.5);
  assert.ok(ab(6, 2).classes.has("RPActive") && !ab(6, 2).classes.has("RPCooling"), "channelling: lit, no sweep yet");
  assert.equal(n(6, 2), "");
  rpSeek(w, 110);
  assert.ok(ab(6, 2).classes.has("RPCooling") && ab(6, 2).classes.has("RPEst"), "then its cooldown");
  // (the demo's clock is calibrated on the kill, about half a second off the ticks: a second either way)
  assert.match(n(6, 2), /^~1[45]$/, `28 s less 20 %, from the channel's end (13.68 s left): ${n(6, 2)}`);
  rpSeek(w, 125);
  assert.ok(!ab(6, 2).classes.has("RPCooling"), "ready at 123.7 s, not 128 s or 129 s");
  // Explosive Barrel: used at 100 s and 102 s; between charges 7.5 s; no charge left until 128 s, the second at 156 s.
  // The counter (user 2026-12-21: "show the charges count on the ability icon"), ~ as estimated
  const chg = (slot, i) => rpLabels(ab(slot, i), "RPAbilChg")[0];
  rpSeek(w, 99);
  assert.ok(ab(12, 0).classes.has("RPHasChg") && chg(12, 0).text === "~2", `both charges: ${chg(12, 0).text}`);
  assert.ok(!ab(6, 2).classes.has("RPHasChg") && chg(6, 2).text === "", "no counter on an ability without charges");
  rpSeek(w, 105);
  assert.ok(ab(12, 0).classes.has("RPCooling"), "the lockout between charges");
  assert.match(n(12, 0), /^~[56]$/, n(12, 0));
  assert.equal(chg(12, 0).text, "~0");
  assert.ok(ab(12, 0).classes.has("RPChgEmpty"), "none left: the counter in red");
  rpSeek(w, 115);
  assert.match(n(12, 0), /^~1[34]$/, `no charge left: the first is back at 128 s: ${n(12, 0)}`);
  rpSeek(w, 130);
  assert.ok(!ab(12, 0).classes.has("RPCooling"), "a charge is back");
  assert.equal(chg(12, 0).text, "~1");
  rpSeek(w, 160);
  assert.equal(chg(12, 0).text, "~2", "the second at 156 s");
  // Cold Front at 140 s, no exact windows: the estimate (25 s) with its seconds left on the tile, and a flash when used
  const cold = () => rpPanels(rpRow(w, 6), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  rpSeek(w, 140.2);
  assert.ok(cold().classes.has("RPCast"), "used: the tile flashes");
  rpSeek(w, 150);
  assert.ok(cold().classes.has("RPCooling") && cold().classes.has("RPEst") && !cold().classes.has("RPCast"), "cooling, estimated");
  assert.match(rpLabels(cold(), "RPItemCdN")[0].text, /^~1[56]$/, `25 s from 140 s: ${rpLabels(cold(), "RPItemCdN")[0].text}`);
  rpSeek(w, 170);
  assert.ok(!cold().classes.has("RPCooling") && rpLabels(cold(), "RPItemCdN")[0].text === "", "ready at 165 s");
  assert.ok(noBoardErrors(w));
});

check("replay: an ability the game counts stacks for shows them on hover (Vindicta's Assassinate), through the relay page's op sk", () => {
  // How it could fail (user 2026-12-24: "abilities that can be stacked ... on hover will show the stacked"): the page does not ask
  // for the counters, an item's counter lands on an ability, the count is another player's, or an ability without one shows a number.
  assert.match(PAGE_SCRIPTS[PREFS_URL], /ops: "[^"]*,sk[,"]/, "the relay page must have op sk: pull the clone DPS_PREFS_PAGE names");
  const meta = replayMeta();
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  const snipe = 775377419, locket = 2059712766;
  meta.match_info.players.find((p) => p.player_slot === 3).items.push({ game_time_s: 10, item_id: snipe, upgrade_id: 0, sold_time_s: 0,
    flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 });
  const cdJob = replayCdJob();
  const at = (t, a, v) => ({ tick: Math.round(t * 64), e: 23, a: a.map(hex), v });
  cdJob.sk = [at(0, [], []), at(60, [snipe], [4]), at(100, [locket, snipe], [9, 8]), at(150, [locket, snipe], [9, 80])];
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo: replayDemo(), cdJob });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.equal(w.web.cdPost.queries.filter((q) => /m_vecBonusCounterAbilities/.test(q)).length, 1, "one query on the cooldown job");
  const box = (slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i], stk = (slot, i) => rpLabels(box(slot, i), "RPAbilStk")[0].text;
  const seen = [30, 80, 120, 170].map((t) => { rpSeek(w, t); return stk(3, 3); });
  deq(seen, ["0", "4", "8", "80"], "her stacks as the match goes");
  assert.ok(box(3, 3).classes.has("RPHasStk"));
  // (live 2026-12-24: the count was there but the box took no mouse, so :hover never matched)
  assert.equal(box(3, 3).attributes.hittest, "true", "the box takes the mouse");
  assert.ok(!box(3, 3).events.onactivate, "a click on it is still the row's: follow the player");
  assert.ok(!box(3, 0).classes.has("RPHasStk") && stk(3, 0) === "" && !box(4, 3).classes.has("RPHasStk"), "no number on any other ability");
  assert.ok(noBoardErrors(w));
});

check("replay: a hero's shield is its own turquoise bar under the green one, from the demo's hits (relay op sh)", () => {
  // How it could fail (user 2026-12-24): the shield is added to the health or its fill, sits on another hero, stays after the demo
  // says it is gone or long after the last hit, or an empty bar shows on a hero without one.
  assert.match(PAGE_SCRIPTS[PREFS_URL], /ops: "[^"]*,sh"/, "the relay page must have op sh: pull the clone DPS_PREFS_PAGE names");
  const make = (sh) => {
    const w = replayWorld({ demo: replayDemo(), cdJob: Object.assign(replayCdJob(), { sh }) });
    w.show();
    w.advance(12000);
    w.f("RPPlay").events.onactivate(); // pause
    return w;
  };
  const at = (t, s, v = 105) => ({ tick: Math.round(t * 64), v, s, hm: 1000 });
  const w = make([at(80, 250), at(82, 100), at(140, 300), at(142, null)]);
  assert.equal(w.web.cdPost.queries.filter((q) => /victim_shield_new/.test(q)).length, 1, "one query on the cooldown job");
  const bar = (slot) => rpPanels(rpRow(w, slot), "RPShFill")[0], on = (slot) => rpRow(w, slot).classes.has("RPShielded");
  const green = (slot) => rpPanels(rpRow(w, slot), "RPRowHpFill")[0].style.width;
  const plain = make([]), shielded = Array.from({ length: 12 }, (_, i) => i + 1);
  const seen = (t) => { rpSeek(w, t); return shielded.filter(on).map((slot) => [slot, bar(slot).style.width]); };
  deq(seen(78), [], "none before the first hit");
  deq(seen(84), [[5, "10%"]], "what the last hit left, on its hero");
  rpSeek(plain, 84);
  assert.equal(green(5), rpPanels(rpRow(plain, 5), "RPRowHpFill")[0].style.width, "the green bar is as without a shield");
  deq(seen(100), [], "long after the last hit: unknown, so none");
  deq(seen(146), [], "the demo says it is gone");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(css, ".RPShFill"), /background-color: #22CFE6;/, "blue turquoise");
  assert.match(cssBody(css, ".RPHeroSh"), /visibility: collapse;/, "no empty bar on the map");
  assert.ok(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHeroSh")).length === 12, "on the map's bars too");
});

check("replay: each ability that grows for good shows its stacks: Hunger, Guided Arrow, Combo, Bat Swarm and the rest", () => {
  // How it could fail (user 2026-12-24: "Drifter's passive gains stacks from killing isolated players"): the page or the mod has
  // no such ability in its hero table, or in another place, and drops the count. The eight the game counted in demos of all 44 heroes.
  const grows = [[3, 3, 775377419], [15, 1, 2521902222], [17, 3, "ability_guided_arrow"], [18, 3, "ability_ult_combo"],
    [63, 3, "ability_vampirebat_batswarm"], [64, 2, "ability_drifter_hunger"], [86, -1, 3612874202], [87, 0, 267712790]];
  const page = JSON.parse(/CD_HEROES = (\{.*?\});/.exec(PAGE_SCRIPTS[PREFS_URL])[1]);
  const mod = vm.runInNewContext(`${script("pg_replay_tables.js")}; RP_TABLES`).heroes;
  const meta = replayMeta(), cdJob = replayCdJob(), places = [];
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  cdJob.sk = [];
  grows.forEach(([hero, place, ability], i) => {
    const id = typeof ability === "number" ? ability : itemId(ability), at = page[hero].indexOf(id), slot = i + 1;
    assert.ok(at >= 0 && (place < 0 || at === place), `hero ${hero}: ${ability} is in the page's table (${at})`);
    assert.equal(Number(mod[hero][at]), id, `hero ${hero}: the mod has it in the same place`);
    const p = meta.match_info.players.find((x) => x.player_slot === slot);
    p.hero_id = hero;
    p.items = [{ game_time_s: 10, item_id: id, upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 }];
    cdJob.sk.push({ tick: 60 * 64, e: 20 + slot, a: [hex(id)], v: [3] }, { tick: 120 * 64, e: 20 + slot, a: [hex(id)], v: [492 + slot] });
    places.push([slot, at]);
  });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo: replayDemo(), cdJob });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  const seen = (t) => { rpSeek(w, t); return places.map(([slot, at]) => rpLabels(rpPanels(rpRow(w, slot), "RPAbil")[at], "RPAbilStk")[0].text); };
  deq(seen(80), places.map(() => "3"), "at 80 s");
  deq(seen(140), places.map(([slot]) => String(492 + slot)), "at 140 s");
  assert.ok(noBoardErrors(w));
});

check("replay: every item a player owns fits his row's two lines, 16 and the odd 17th too", () => {
  // How it could fail (user 2026-12-24: "some items are being burry at the bottom"): a third line of items goes under the status
  // strip. Heroes hold up to 16 items, 17 for a moment (match 159367097).
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const px = (sel, prop) => Number(new RegExp(`(?:^|[\\s;])${prop}: (\\d+)px`).exec(cssBody(css, sel))[1]);
  const sides = (sel, prop) => { const v = new RegExp(`${prop}: (\\d+)px (\\d+)px (\\d+)px (\\d+)px`).exec(cssBody(css, sel)); return Number(v[2]) + Number(v[4]); };
  const room = px(".RPTeam", "width") - px(".RPRowBar", "width") - px(".RPRowFace", "width") - sides(".RPRowFace", "margin") - sides(".RPRowBody", "padding") -
    4 * (px(".RPAbil", "width") + px(".RPAbil", "margin-right")) - sides(".RPItems", "margin");
  const lines = Math.floor(px(".RPRowKit", "height") / (px(".RPItem", "height") + 1));
  assert.ok(Math.floor(room / (px(".RPItem", "width") + 1)) * lines >= 16, `16 items in ${lines} lines of ${room} px`);
  assert.ok(Math.floor(room / (px(".RPItemsMany .RPItem", "width") + 1)) * lines >= 18, "18 smaller ones");
  assert.ok(px(".RPTeam", "width") + 16 <= 495, "beside the map (929 px in the middle of 1920)");
  const meta = replayMeta(), ids = Object.keys(vm.runInNewContext(`${script("pg_replay_tables.js")}; RP_TABLES`).items).slice(0, 17);
  meta.match_info.players.find((p) => p.player_slot === 3).items = ids.map((id, i) => ({ game_time_s: i === 16 ? 130 : 20 + 5 * i, item_id: Number(id),
    upgrade_id: 0, sold_time_s: i === 0 ? 170 : 0, flags: 0, imbued_ability_id: 0, upgrade_info: 0 }));
  const w = replayWorld({ api: { [REPLAY_ID]: meta } });
  w.show();
  w.advance(2000);
  const many = () => rpPanels(rpRow(w, 3), "RPItems")[0].classes.has("RPItemsMany");
  deq([110, 150, 200].map((t) => { rpSeek(w, t); return many(); }), [false, true, false], "smaller only with more than 16");
});

check("replay: side panels show learned abilities with their upgrades, the items owned, low health, and the trail colour bar", () => {
  // How it could fail: an ability shows learned before its buy or keeps the wrong level (upgrade_info is a mask, not
  // a count); a sold item stays; the low-health flash misses the map icon or the face; a trail draws for a player who
  // did not ask for one, ignores the lifetime, or does not go away.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  w.f("RPPlay").events.onactivate();
  const row = rpRow(w, 5);
  const abil = rpPanels(row, "RPAbil");
  assert.equal(abil.length, 4, "four abilities");
  rpSeek(w, 5);
  assert.ok(abil.every((a) => !a.classes.has("RPLearned")), "nothing learned at 5 s");
  rpSeek(w, 30);
  assert.ok(abil[0].classes.has("RPLearned") && !abil[3].classes.has("RPLearned"));
  assert.equal(rpPanels(abil[0], "RPPip").length, 0, "no upgrade pips (user 2026-12-21: removed; the rim shows the upgrades)");
  const tiles = () => rpPanels(row, "RPItem").filter((p) => p.style.visibility !== "collapse");
  assert.equal(tiles().length, 1, "Cold Front owned");
  assert.ok(tiles()[0].classes.has("RPCatSpirit"));
  assert.equal(findAll(tiles()[0], "Image")[0].src, "file://{images}/items/spirit/cold_front.psd");
  // the stock HUD's button (user 2026-12-21: "the abilities on the side panel should be like the base game"): the light
  // frame, the art washed dark on it; the frame's notched rim with two upgrades
  deq(abil.map((a) => rpPanels(a, "RPAbilFrame").length), [1, 1, 1, 1], "a frame each");
  // no key numbers, and the room they took goes to the icon (user 2026-12-24: "remove the abilities number binds 1-4", "make it bigger")
  deq(abil.map((a) => rpPanels(a, "RPAbilKey").length + rpLabels(a, "RPAbilKeyN").length), [0, 0, 0, 0], "no key numbers");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  for (const sel of [".RPAbil", ".RPAbilFrame", ".RPAbilRing", ".RPAbilCd", ".RPAbilCdN"]) assert.match(cssBody(css, sel), /width: 40px;\s+height: 40px;/, `${sel} is 40 px`);
  assert.ok(!css.includes("RPAbilKey"), "no key number styles left");
  assert.match(cssBody(css, ".RPAbilFrame"), /rp_ab_0\.vtex[\s\S]*wash-color: #e8e4ea;/, "the frame in keybindBGColor");
  // round, no tab for the key number under the disc (user 2026-12-24): no stock frame at any tier
  assert.ok(!/ability_frame_\d/.test(css.replace(/\/\*[\s\S]*?\*\//g, "")), "the stock frames have the tab");
  for (const tier of [2, 3]) assert.ok(css.includes(`.RPAbil.RPTier${tier} .RPAbilFrame { background-image: url("s2r://panorama/images/detailed_postgame/replay/rp_ab_${tier}.vtex"); }`), `tier ${tier}`);
  assert.ok(!/L145 |C145 |H145|223\.731|229\.731/.test(readRaw("scripts/gen-replay-ability.py")), "the tab is not in the generator's shapes");
  assert.match(cssBody(css, ".RPAbil.RPLearned .RPAbilImg"), /wash-color: #10130D;/, "the art in offBlack");
  assert.ok(!abil[0].classes.has("RPTier1") && !abil[0].classes.has("RPTier2") && !abil[0].classes.has("RPTier3"), "plain rim before the upgrades");
  // one upgrade shows the first notch, ability_frame_1 (user 2026-12-22: "where's the t1 level ability ring?")
  assert.match(cssBody(css, ".RPAbilRing"), /ability_static_frame_border\.vsvg[\s\S]*visibility: collapse;/, "the stock dashed ring, hidden before the upgrades");
  assert.match(css, /\.RPAbil\.RPTier1 \.RPAbilRing, \.RPAbil\.RPTier2 \.RPAbilRing, \.RPAbil\.RPTier3 \.RPAbilRing \{ visibility: visible; \}/, "the ring from one upgrade on, stacked with the notches");
  deq(abil.map((a) => rpPanels(a, "RPAbilRing").length), [1, 1, 1, 1], "a ring each");
  rpSeek(w, 65);
  assert.ok(abil[0].classes.has("RPTier2") && !abil[0].classes.has("RPTier1") && !abil[0].classes.has("RPTier3"), "the notched rim with two upgrades");
  assert.ok(abil[3].classes.has("RPLearned"), "the ultimate at 60 s");
  rpSeek(w, 210);
  assert.equal(tiles().length, 0, "sold at 200 s");
  // low health (slot 2 at 20 % from 50 s to 59 s): the stock flash on the map icon and the face
  const heroes = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"));
  rpSeek(w, 55);
  assert.ok(heroes[1].classes.has("RPLowHp") && rpRow(w, 2).classes.has("RPLowHp"), "low at 55 s");
  assert.ok(!heroes[0].classes.has("RPLowHp"));
  rpSeek(w, 65);
  assert.ok(!heroes[1].classes.has("RPLowHp") && !rpRow(w, 2).classes.has("RPLowHp"), "fine at 65 s");
  // trails: slot 1's colour bar turns his trail on, 20 s of path; 15 s is shorter; off again
  const segs = () => findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailSeg") && p.style.visibility !== "collapse");
  rpSeek(w, 60);
  assert.equal(segs().length, 0, "no trail until asked");
  const bar = findAll(rpRow(w, 1), "Button").find((b) => b.classes.has("RPRowBar"));
  assert.equal(bar.style.backgroundColor, "#FF410D", "slot 1's colour");
  assert.equal(findAll(rpRow(w, 7), "Button").find((b) => b.classes.has("RPRowBar")).style.backgroundColor, "#1A9FFF");
  bar.events.onactivate();
  w.advance(200);
  assert.ok(rpRow(w, 1).classes.has("RPTrailOn"));
  const n20 = segs().length;
  assert.ok(n20 >= 18 && n20 <= 21, `20 s of trail: ${n20} segments`);
  const dots = findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailDot") && p.style.visibility !== "collapse");
  assert.equal(dots.length, n20, "a dot on each second");
  assert.equal(dots[0].style.backgroundColor, "#FF410D");
  assert.match(String(segs()[0].style.backgroundColor), /^gradient\(linear, 0% 0%, 0% 100%, from\(#FF410D00\), color-stop\(0\.5, #FF410D\), to\(#FF410D00\)\)$/);
  assert.match(String(segs()[0].style.transform), /^rotateZ\(-?[\d.]+deg\)$/);
  assert.equal(w.f("RPTrailLife").text, "20 S");
  w.f("RPTrailMinus").events.onactivate();
  w.advance(200);
  assert.equal(w.f("RPTrailLife").text, "15 S");
  assert.ok(segs().length < n20 && segs().length >= 13, `15 s: ${segs().length}`);
  for (let i = 0; i < 12; i++) w.f("RPTrailPlus").events.onactivate();
  w.advance(200);
  assert.equal(w.f("RPTrailLife").text, "ALL");
  assert.ok(segs().length >= 55, `the whole path so far: ${segs().length}`);
  bar.events.onactivate();
  w.advance(200);
  assert.equal(segs().length, 0, "off again");
});


// The estimate (~) is the last resort (user 2026-12-22: "eliminate ~ estimates wherever the demo has the real data"): nothing is
// estimated while the cooldown job is asked, running or asked again; a failed job is asked again; a match whose demo or page has no
// cooldown data keeps the estimate and the status line says so; op ev version 9 reads the tables the demo has.
function estimateMatch() {
  const meta = replayMeta();
  const pl = (slot) => meta.match_info.players.find((p) => p.player_slot === slot);
  const buy = (slot, t, id, info) => pl(slot).items.push({ game_time_s: t, item_id: id, upgrade_id: 0, sold_time_s: 0, flags: 0,
    imbued_ability_id: 0, upgrade_info: info || 0 });
  pl(6).hero_id = 88; // Hexing Brew (no row in the synthetic cooldown job)
  pl(6).items = [];
  buy(6, 10, 2003165630, 1 << 16);
  buy(12, 10, 1235098866, 1 << 16); // Explosive Barrel: 2 charges, rows in the synthetic cooldown job
  buy(6, 20, 1976391348);
  const demo = replayDemo();
  const h = (s) => (5 << 14) | (100 + s);
  demo[6].push({ tick: 100 * 64, p: h(6), c: h(6), n: "ability_baba_hexing_brew" },
    { tick: 100 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" }, { tick: 102 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" },
    { tick: 140 * 64, p: h(6), c: h(6), n: "upgrade_cold_front" });
  return { meta, demo, buy };
}
check("replay: nothing is estimated while the exact cooldowns load; a failed cooldown job is asked again; the estimate is the last resort and the status line says so", () => {
  // How it could fail: the "~" estimates show while the cooldown job is still running (then jump to the exact value); a failed
  // cooldown job is never asked again (the events' job is); an ability the demo has no table for loses its estimate; the status
  // line is silent about the estimates (or says it while the exact data is still on its way).
  const { meta, demo } = estimateMatch();
  const events = (w) => w.logs.some((l) => /replay: demo events for/.test(l));
  const exact = (w) => w.logs.some((l) => /replay: exact cooldowns for/.test(l));
  const ab = (w, slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (w, slot, i) => rpLabels(ab(w, slot, i), "RPAbilCdN")[0].text;
  const chg = (w, slot, i) => rpLabels(ab(w, slot, i), "RPAbilChg")[0].text;
  const cold = (w) => rpPanels(rpRow(w, 6), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  // pending: the events are in, the cooldown job queued for six polls
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.web.cdQueued = 6;
  w.show();
  for (let k = 0; k < 40 && !events(w); k++) w.advance(500);
  assert.ok(events(w) && !exact(w), "the events are in, the cooldowns are not");
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 110);
  assert.ok(!exact(w));
  assert.ok(!ab(w, 6, 2).classes.has("RPCooling") && !ab(w, 6, 2).classes.has("RPEst") && n(w, 6, 2) === "", `Hexing Brew waits: ${n(w, 6, 2)}`);
  rpSeek(w, 105);
  assert.equal(chg(w, 12, 0), "", "no guessed counter while the exact one is on its way");
  assert.ok(!ab(w, 12, 0).classes.has("RPHasChg") && !ab(w, 12, 0).classes.has("RPCooling"));
  rpSeek(w, 150);
  assert.ok(!cold(w).classes.has("RPCooling") && !cold(w).classes.has("RPEst") && rpLabels(cold(w), "RPItemCdN")[0].text === "", "the item waits");
  assert.ok(!exact(w), "(still loading)");
  // settled: the exact ones, and the estimate only where the demo has no table (Hexing Brew, Cold Front here)
  w.advance(30000);
  assert.ok(exact(w));
  rpSeek(w, 105);
  assert.equal(chg(w, 12, 0), "1", "the exact counter, no ~");
  rpSeek(w, 110);
  assert.ok(ab(w, 6, 2).classes.has("RPCooling") && ab(w, 6, 2).classes.has("RPEst") && /^~\d+$/.test(n(w, 6, 2)), `no table for it: the estimate, last resort: ${n(w, 6, 2)}`);
  assert.match(w.f("RPEvStatus").text, /^NO COOLDOWN DATA IN THIS DEMO FOR [1-9]\d* ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE$/, w.f("RPEvStatus").text);
  assert.ok(noBoardErrors(w));
  // a failed cooldown job: asked again after 32 s, nothing estimated meanwhile
  const w2 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w2.web.cdPostDown = 1;
  w2.show();
  w2.advance(9000);
  assert.match(w2.f("RPEvStatus").text, /^EXACT COOLDOWNS NOT REACHED · ASKING AGAIN IN 0:[23]\d \(1 \/ 2\)$/, w2.f("RPEvStatus").text);
  w2.f("RPPlay").events.onactivate();
  rpSeek(w2, 110);
  assert.equal(n(w2, 6, 2), "", "no estimate while it asks again");
  w2.advance(40000);
  assert.ok(exact(w2), "reached on the second try");
  assert.equal(w2.web.posts.filter((p) => isCdJob(p) && p.queries.some(isTrQuery)).length, 2, "the cooldown job posted twice");
  rpSeek(w2, 105);
  assert.equal(chg(w2, 12, 0), "1");
  // every try fails: after the last the estimates show and the line says why
  const w3 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w3.web.cdPostDown = 5;
  w3.show();
  w3.advance(9000 + 33000 + 61000 + 5000);
  assert.equal(w3.web.posts.filter((p) => isCdJob(p) && p.queries.some(isTrQuery)).length, 3, "the first ask and two more");
  assert.equal(w3.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE");
  w3.f("RPPlay").events.onactivate();
  rpSeek(w3, 110);
  assert.match(n(w3, 6, 2), /^~\d+$/, "the estimate, last resort");
  // a demo whose cooldown job has no demo (404): final, no retry, the estimate and the line
  const w4 = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w4.show();
  w4.advance(120000);
  assert.equal(w4.web.posts.filter(isCdJob).length, 1, "asked once: no demo is final");
  assert.equal(w4.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE");
  // a page without op cd: never asked, the estimate and the line
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev"');
  try {
    const old = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
    old.show();
    old.advance(16000);
    assert.ok(!old.web.cdPost, "a page without op cd is not asked");
    assert.equal(old.f("RPEvStatus").text, "THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE");
    old.f("RPPlay").events.onactivate();
    rpSeek(old, 110);
    assert.match(n(old, 6, 2), /^~\d+$/, "the estimate stays");
    assert.ok(noBoardErrors(old));
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
  assert.ok(noBoardErrors(w2) && noBoardErrors(w3) && noBoardErrors(w4));
});

check("replay: op ev version 9 reads the cooldown tables the demo has (the schema, a discovery job, a third job for the tables the first one did not read)", () => {
  // How it could fail: a player's item whose class is not in the page's id table gets no windows (the cause behind Artist's Homing
  // Projectile in 158324973); the discovery blocks the job when the schema or the discovery job is down; the job reads tables of
  // ids nobody owns; the third job is asked although every table was read.
  assert.match(PAGE_SCRIPTS[PREFS_URL], /ops: "[^"]*,cdd[,"]/, "the relay page must have op cdd (hpv2-store f6887a3 or later): pull the clone DPS_PREFS_PAGE names");
  const SIPHON = 1282141666; // Siphon Bullets: its class is not in CD_IDS
  const CLS = "CCitadel_WeaponUpgrade_SiphonBullets";
  const { meta, demo, buy } = estimateMatch();
  buy(5, 20, SIPHON);
  const cols = ["tick", "entity_index", "delta_type", "m_flCooldownStart", "m_flCooldownEnd", "m_nSubclassID", "m_hOwnerEntity",
    "m_iRemainingCharges", "m_flChargeRechargeStart", "m_flChargeRechargeEnd"].map((name) => ({ name }));
  const schema = { match_id: 1, tables: [{ name: CLS, kind: "entity", columns: cols }, { name: "CCitadel_Item_Empty", kind: "entity", columns: cols },
    { name: "HeroKilledEvent", kind: "event", columns: [] }, { name: "CNoCooldown", kind: "entity", columns: [{ name: "tick" }, { name: "entity_index" }] }] };
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  const GST = 47.671875;
  const dd = vm.runInNewContext(/var CD_CLASSES[\s\S]*?var CD_IDS = "[^"]*";/.exec(PAGE_SCRIPTS[PREFS_URL])[0] + "; ({ CD_CLASSES, CD_IDS })");
  const COLD = dd.CD_IDS.split(",").map((p) => p.split(".")).filter((q) => parseInt(q[0], 36) === 1976391348).map((q) => dd.CD_CLASSES[parseInt(q[1], 36)])[0];
  const row = { c: CLS, tick: 120 * 64, e: 3010, o: (5 << 14) | 105, u: hex(SIPHON), s: GST + 120, x: GST + 140, rs: 0, rx: 0, f: 1 };
  const discRows = [{ c: CLS, u: hex(SIPHON) }, { c: COLD, u: hex(1976391348) }, { c: "CCitadel_Item_Empty", u: hex(999999999) }];
  const tile = (w) => rpPanels(rpRow(w, 5), "RPItem").find((p) => findAll(p, "Image").some((i) => /siphon_bullets/.test(i.src || "")));
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.web.schema = schema;
  w.web.discJob = discRows;
  w.web.cdExtra = [[row]];
  w.show();
  w.advance(30000);
  w.f("RPPlay").events.onactivate();
  assert.equal(w.web.schemaCalls.length, 1, "the schema was read once");
  assert.ok(w.web.discPost && w.logs.some((l) => /replay: exact cooldowns for/.test(l)), "the discovery ran and the cooldowns are in");
  assert.ok(w.web.posts.indexOf(w.web.discPost) < w.web.posts.indexOf(w.web.cdPost), "the discovery is asked beside the events' job, before the cooldown job");
  assert.ok(w.web.urls.some((u) => /%22o%22%3A%22ev%22/.test(u) && /%22d%22%3A1/.test(u)), "the events' request says version 9 follows");
  const q = w.web.discPost.queries[0];
  assert.equal(w.web.discPost.queries.length, 1, "one discovery query");
  assert.ok(q.includes(`FROM ${CLS} WHERE`) && q.includes("FROM CCitadel_Item_Empty WHERE") && !q.includes("HeroKilledEvent") && !q.includes("CNoCooldown"),
    "the entity tables with the cooldown columns, nothing else");
  assert.equal(w.web.cdExtraPost.queries.length, 1, "the third job: one query");
  assert.ok(w.web.cdExtraPost.queries[0].includes(`FROM ${CLS} `) && !w.web.cdExtraPost.queries[0].includes("CCitadelTrooperMinimap") &&
    !w.web.cdExtraPost.queries[0].includes(`FROM ${COLD} `), "only the table the first job did not read (not the unowned id's), no troopers");
  assert.ok(isCdJob(w.web.cdPost) && !w.web.cdPost.queries.some((x) => x.includes(`FROM ${CLS} `)), "the first job is version 8's");
  rpSeek(w, 130);
  assert.ok(tile(w) && tile(w).classes.has("RPCooling") && !tile(w).classes.has("RPEst"), "the unmapped item's exact cooldown");
  assert.match(rpLabels(tile(w), "RPItemCdN")[0].text, /^(9|10|11)$/, `to 140 s: ${rpLabels(tile(w), "RPItemCdN")[0].text}`);
  assert.ok(noBoardErrors(w));
  // every table read already: no third job
  const w2 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w2.web.schema = schema;
  w2.web.discJob = [{ c: COLD, u: hex(1976391348) }];
  w2.show();
  w2.advance(30000);
  assert.ok(w2.web.discPost && !w2.web.cdExtraPost, "nothing missing: no third job");
  // the discovery busy (429), no schema (404): the first job's text, no retry, nothing blocked
  const w3 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w3.web.schema = schema;
  w3.web.discStatus = 429;
  w3.show();
  w3.advance(30000);
  assert.ok(w3.logs.some((l) => /replay: exact cooldowns for/.test(l)) && !w3.web.cdExtraPost, "the first job's windows without the discovery");
  const w4 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w4.show();
  w4.advance(30000);
  assert.ok(w4.logs.some((l) => /replay: exact cooldowns for/.test(l)) && !w4.web.discPost, "no schema: no discovery, the first job's windows");
  assert.ok(noBoardErrors(w2) && noBoardErrors(w3) && noBoardErrors(w4));
});

// Real-data diagnosis (DPS_REAL_CD=<match>,<match>: the matches recorded by .tmp/re/cooldowns/cdcheck/live.js): the real relay page,
// the real mod and the recorded deadlock-api traffic; every 3 s of the match every player's ability sweeps, charge counters and active
// items are read off the panels, and each that shows "~" is listed with when. Not a pass/fail check: it prints REALCD lines.
function realCdDiag(match, stepS = 3) {
  const metaRec = realRead(realKey("get", `https://api.deadlock-api.com/v1/matches/${match}/metadata`));
  const meta = JSON.parse(metaRec.text);
  const players = meta.match_info.players;
  const dur = meta.match_info.duration_s;
  const w = replayWorld({ api: { [match]: meta }, real: match });
  w.show();
  w.advance(30000);
  w.f("RPPlay").events.onactivate();
  const rowOf = (p) => rpRows(w, p.team === 1 || p.team === "Team1" ? 1 : 0)[players.filter((q) => (q.team === 1 || q.team === "Team1") === (p.team === 1 || p.team === "Team1"))
    .sort((a, b) => a.player_slot - b.player_slot).findIndex((q) => q.player_slot === p.player_slot)];
  const seen = {};
  const note = (slot, what, t) => { const k = `${slot}|${what}`; (seen[k] = seen[k] || { n: 0, first: t, last: t }); seen[k].n++; seen[k].last = t; };
  let samples = 0;
  for (let t = 0; t < dur; t += stepS) {
    rpSeek(w, t, dur);
    samples++;
    for (const p of players) {
      const row = rowOf(p);
      if (!row) continue;
      rpPanels(row, "RPAbil").forEach((box, i) => {
        if (/^~/.test(rpLabels(box, "RPAbilCdN")[0].text)) note(p.player_slot, `ability${i}.cd`, t);
        if (/^~/.test(rpLabels(box, "RPAbilChg")[0].text)) note(p.player_slot, `ability${i}.chg`, t);
      });
      rpPanels(row, "RPItem").forEach((tile) => {
        const img = findAll(tile, "Image")[0];
        if (/^~/.test(rpLabels(tile, "RPItemCdN")[0].text)) note(p.player_slot, `item:${String(img && img.src).replace(/^.*\//, "")}.cd`, t);
      });
    }
  }
  const logs = w.logs.filter((l) => /exact cooldowns|no exact cooldowns|cooldown/i.test(l));
  return { match, dur, samples, players: players.map((p) => [p.player_slot, p.hero_id]), est: seen, status: w.f("RPEvStatus").text, logs };
}
// DPS_REAL_PENDING=<match>: the window between the events and the cooldowns: seek to a few minutes in as soon as the events are in and
// count the "~" shown while the cooldown job has not answered (REALPENDING line).
if (process.env.DPS_REAL_PENDING) {
  const match = process.env.DPS_REAL_PENDING;
  const meta = JSON.parse(realRead(realKey("get", `https://api.deadlock-api.com/v1/matches/${match}/metadata`)).text);
  const players = meta.match_info.players, dur = meta.match_info.duration_s;
  const w = replayWorld({ api: { [match]: meta }, real: match });
  w.show();
  for (let k = 0; k < 400 && !w.logs.some((l) => /replay: demo events for/.test(l)); k++) w.advance(100);
  w.f("RPPlay").events.onactivate();
  let shown = 0, samples = 0;
  const loading = () => !w.logs.some((l) => /replay: exact cooldowns for/.test(l));
  for (const frac of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    if (!loading()) break;
    rpSeek(w, dur * frac, dur);
    if (!loading()) break;
    samples++;
    for (const p of players) {
      const idx = players.filter((q) => q.team === p.team).sort((a, b) => a.player_slot - b.player_slot).findIndex((q) => q.player_slot === p.player_slot);
      const row = rpRows(w, p.team === "Team1" || p.team === 1 ? 1 : 0)[idx];
      if (!row) continue;
      for (const box of rpPanels(row, "RPAbil")) if (/^~/.test(rpLabels(box, "RPAbilCdN")[0].text) || /^~/.test(rpLabels(box, "RPAbilChg")[0].text)) shown++;
      for (const tile of rpPanels(row, "RPItem")) if (/^~/.test(rpLabels(tile, "RPItemCdN")[0].text)) shown++;
    }
  }
  console.log(`REALPENDING ${JSON.stringify({ match, samplesWhileLoading: samples, estimatesShown: shown })}`);
}
if (process.env.DPS_REAL_CD) {
  for (const m of process.env.DPS_REAL_CD.split(",")) {
    const r = realCdDiag(m, Number(process.env.DPS_REAL_STEP) || 3);
    console.log(`REALCD ${JSON.stringify(r)}`);
  }
}

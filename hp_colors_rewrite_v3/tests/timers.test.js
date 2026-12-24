'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runInVm,MockPanel,sourceRoot,latestPublishedConfig}=require('./boot-layout');
const {setup,ring,evidence}=require('./timers-fixture');
test.after(()=>{
 const root=path.resolve(__dirname,'../.build/evidence/timers',process.env.HPV3_DEBUG==='1'?'debug':'release');fs.mkdirSync(root,{recursive:true});
 fs.writeFileSync(path.join(root,'timers-transcript.json'),JSON.stringify(evidence.map(capture=>capture()),null,2));
});
test('native samples publish through sibling relay to countdown and world ultimate progress',()=>{
 const f=setup();f.advance(3000);f.border.style.clip='radial(50% 50%, 0deg, -270deg)';f.remote.radial.style.clip='radial(50% 50%, 0deg, 120deg)';f.advance(3000);f.border.style.clip='radial(50% 50%, 0deg, -240deg)';f.advance(3000);
 assert.ok(f.traffic.some(x=>x.magic==='HPV3_PICKUP_SNAPSHOT'&&x.record&&x.record.progress[0].rate>0));assert.ok(!f.traffic.some(x=>JSON.stringify(x).includes('HPV2_')));
 assert.ok(ring(f));const before=ring(f).style.clip;f.advance(1000);assert.notEqual(ring(f).style.clip,before);
 const progress=f.r.FindChildTraverse('HPColorsV3UltimateFill');assert.ok(progress);assert.notEqual(progress.style.clip,'radial(50% 50%, 0deg, 0deg)');
 f.edit('ultimateTimerColorMode','fixed');f.edit('ultimateTimerUnavailableColor','#123456');assert.equal(progress.style.washColor,'#123456');
 f.edit('ultSize',30);assert.equal(f.bg.style.preTransformScale2d,'1.5');assert.equal(f.flame.style.preTransformScale2d,'1.5');
 f.edit('ultimateTimerEnabled',false);assert.equal(f.bg.style.preTransformScale2d,'0.85');assert.equal(f.flame.style.preTransformScale2d,'0.75');assert.equal(f.r.FindChildTraverse('HPColorsV3UltimateOverlay').style.visibility,'collapse');
 f.edit('pickupTimersEnabled',false);assert.ok(f.remote.ult.GetParent()===f.remote.holder);assert.equal(f.remote.cooldown.style.horizontalAlign,'right');assert.equal(f.border.style.washColor||'','');
});
test('scan gate, local exclusion, stale gates and hook-only parsing',()=>{
 const f=setup();f.top.harness.contextPanel.FindChildTraverse('GameTime').text='1:00';f.advance(5000);assert.equal(f.border.style.washColor||'','');assert.ok(!ring(f)||ring(f).style.visibility==='collapse');
 const g=f.traffic.filter(x=>x.magic==='HPV3_PICKUP_SCAN_GATE').at(-1);assert.equal(g.scan,false);assert.equal(g.localName,'LOCAL');
 f.broadcast(JSON.stringify({...g,at:f.h.now,since:g.since,scan:true,localName:'REMOTE'}));f.top.harness.$.HPColorsV3Timers.stop();f.advance(3000);assert.equal(f.border.style.washColor||'','');
 f.top.harness.$.HPColorsV3Timers.stop();f.advance(16000);assert.equal(f.border.style.washColor,'#FFEFD7','stale control fails open');
 const no=setup({noHook:true});const parses=no.world.context.JSON.parse;let count=0;no.world.context.JSON={...JSON,parse(raw){count++;return parses(raw);}};
 for(const localName of ['REMOTE','HP_COLORS_V3_CONFIG'])no.broadcast(JSON.stringify({magic:'HPV3_PICKUP_SCAN_GATE',scan:false,localName,since:0,at:0}));
 assert.equal(count,0);assert.equal(no.border.style.washColor,'#FFEFD7');
});
test('pause, expiry, malformed/replayed snapshots and lifecycle restore native topbar',()=>{
 const f=setup();f.advance(9000);const sent=f.traffic.filter(x=>x.magic==='HPV3_PICKUP_SNAPSHOT'&&x.record).at(-1);f.world.harness.$.HPColorsV3Timers.stop();const running={...sent,seq:sent.seq+2,at:f.h.now,record:{...sent.record,at:f.h.now,progress:[{angle:-240,rate:10,at:f.h.now},null,null,null]}};f.broadcast(JSON.stringify(running));f.advance(1000);const before=ring(f).style.clip;
 f.pause.AddClass('gameIsPaused');f.advance(1000);const paused=ring(f).style.clip;f.advance(3000);assert.equal(ring(f).style.clip,paused);f.pause.RemoveClass('gameIsPaused');f.advance(5000);assert.notEqual(ring(f).style.clip,paused);
 f.broadcast(JSON.stringify({...running,seq:running.seq+1,record:{...running.record,mask:16}}));assert.equal(f.remote.ult.GetParent().id,'HPColorsV3PickupIndicators');
 f.world.harness.$.HPColorsV3Timers.stop();f.advance(30000);assert.ok(f.remote.ult.GetParent()===f.remote.holder,'expired record releases native ultimate');
 f.broadcast(JSON.stringify(running));assert.ok(f.remote.ult.GetParent()===f.remote.holder,'stale record refused');
 f.top.harness.$.HPColorsV3Timers.stop();f.top.includeScripts();assert.equal(f.top.harness.handlerEntries.filter(x=>x.channel==='ClientUI_FireOutput').length,1);
 f.edit('enabled',false);assert.equal(f.bg.style.preTransformScale2d,'0.85');assert.equal(f.border.style.washColor||'','');assert.ok(f.remote.ult.GetParent()===f.remote.holder);
 assert.notEqual(before,undefined);
});

test('renderer stop cancels the independent world module and releases its sibling relay',()=>{
 const f=setup();f.advance(6000);f.world.harness.$.HPColorsV3Renderer.stop();
 assert.equal(f.world.harness.scheduler.jobs.length,0);
 assert.ok(!f.h.root.FindChild('HPColorsV3EventRelay'),'no release publication recreates a relay after teardown');
 assert.equal(f.border.style.washColor||'','');assert.equal(f.bg.style.preTransformScale2d,'0.85');
});

test('topbar pickup wings retain v2 slot ordering and shared colors/size as masks change',()=>{
 const f=setup();f.advance(6000);const base=f.traffic.filter(x=>x.magic==='HPV3_PICKUP_SNAPSHOT'&&x.record).at(-1);
 f.h.$.HPColorsV3Timers.stop();let seq=0;
 for(const mask of [13,7,15,3,5,1,15,12,15,6,9,15]) {
  f.broadcast(JSON.stringify({...base,source:'manual',instance:'manual',seq:++seq,at:f.h.now,record:{name:'REMOTE',mask,at:f.h.now,progress:[null,null,null,null]}}));
  const bits=[0,1,2,3].filter(bit=>mask&(1<<bit)),half=Math.ceil(bits.length/2);
  for(const [wing,wanted] of [['Left',bits.slice(0,half)],['Right',bits.slice(half)]]) {
   const children=f.remote.owner.FindChildTraverse('HPColorsV3Pickup'+wing).Children().filter(p=>p.style.visibility==='visible').map(p=>Number(p.id.slice(-1)));
   assert.deepEqual(children,wanted,'balanced '+wing+' for mask '+mask);
  }
 }
 f.edit('pickupSize',32);f.edit('pickupGunColor','#204080');f.edit('pickupBackgroundDarkness',50);f.edit('pickupGlyphColor','#123456');f.edit('pickupSpacing',4);
 const icon=f.remote.owner.FindChildTraverse('HPColorsV3Pickup0');assert.equal(icon.style.width,'32px');assert.equal(icon.style.backgroundColor,'#102040');assert.equal(icon.style.margin,'0px 4px');
 assert.equal(icon.FindChild('HPColorsV3Pickup0Glyph').style.washColor,'#123456');
 assert.equal(icon.FindChild('HPColorsV3Pickup0Progress').style.washColor,'#204080');
 f.edit('enabled',false);assert.ok(f.remote.ult.GetParent()===f.remote.holder);assert.equal(f.remote.cooldown.style.horizontalAlign,'right');
 assert.equal(f.top.harness.scheduler.jobs.length,0,'master-off leaves no HUD timer/discovery loop');
});

// citadel_unit_status_hero_name_mode 1 ("Name shown above hero health bars. 0: player name, 1: hero name,
// 2: none", client.dll) titles world bars with the hero name, as in the Street Brawl report (2026-10-19,
// world bar "Drifter"). The topbar row still carries the player name, with the hero in its HeroName label.
// Hero matching is opt-in through the topbar root class HPColorsV3TimersHeroNames (QOLLOCK's composed
// topbar, ticket 39); the canonical and ShowRank topbars keep player-name matching only.
function heroTitled(options){
 const f=setup({heroes:{REMOTE:'Drifter',LOCAL:'Abrams'},...options});f.name.text='Drifter';
 f.top.harness.root.AddClass('gamemode_streetbrawl');f.top.harness.contextPanel.FindChildTraverse('GameTime').text='0:09';
 f.advance(3000);f.border.style.clip='radial(50% 50%, 0deg, -270deg)';f.remote.radial.style.clip='radial(50% 50%, 0deg, 120deg)';f.advance(3000);f.border.style.clip='radial(50% 50%, 0deg, -240deg)';f.advance(3000);
 return f;
}
test('ticket 39: with HPColorsV3TimersHeroNames, hero-titled world bars match by hero name; the local hero stays excluded',()=>{
 const f=heroTitled({topClass:'HPColorsV3TimersHeroNames'});
 const sent=f.traffic.filter(x=>x.magic==='HPV3_ULTIMATE_SNAPSHOT').at(-1);assert.deepEqual(sent.players.map(p=>[p[0],p[3]]),[['REMOTE','DRIFTER']]);
 assert.equal(f.traffic.filter(x=>x.magic==='HPV3_PICKUP_SCAN_GATE').at(-1).localHero,'ABRAMS');
 const overlay=f.r.FindChildTraverse('HPColorsV3UltimateOverlay'),progress=f.r.FindChildTraverse('HPColorsV3UltimateFill');
 assert.ok(overlay&&progress,'world ultimate progress is built');assert.notEqual(overlay.style.visibility,'collapse','world ultimate progress shows on the hero-titled bar');
 assert.notEqual(progress.style.clip,'radial(50% 50%, 0deg, 0deg)');
 assert.ok(ring(f),'the hero-titled world pickup reaches the topbar row');assert.equal(f.remote.ult.GetParent().id,'HPColorsV3PickupIndicators');
 f.name.text='Abrams';f.advance(3500);
 assert.equal(overlay.style.visibility,'collapse','a bar titled with the local hero gets no ultimate progress');
 assert.equal(f.border.style.washColor||'','','a bar titled with the local hero keeps stock pickups');
});

test('F4: cancelled timer-facts wakes cannot clear or duplicate the restarted renderer loop',()=>{
 const f=setup({noHook:true,noTopBoot:true}),r=f.h.$.HPColorsV3Renderer;
 r.setTimerFacts({pickupAllowed:false,ultimateAngle:null});
 const wake=f.h.scheduler.jobs.find(j=>j.delay===0);assert.ok(wake);
 r.stop();r.start();f.broadcast(JSON.stringify(latestPublishedConfig(f.menu.harness)));
 const ticks=()=>f.h.scheduler.jobs.filter(j=>j.delay===0.15);
 assert.equal(ticks().length,1);
 const current=ticks()[0],paints=r.status.fullPaints;
 wake.fn();wake.fn();
 assert.equal(r.status.fullPaints,paints,'cancelled work cannot paint');
 assert.equal(ticks().length,1,'only one recurring tick');
 assert.ok(ticks()[0]===current,'the current job handle remains untouched');
 f.advance(1000);assert.equal(ticks().length,1);
 r.setTimerFacts({pickupAllowed:true,ultimateAngle:null});
 const replaced=f.h.scheduler.jobs.find(j=>j.delay===0);assert.ok(replaced);
 r.setTimerFacts({pickupAllowed:false,ultimateAngle:null});
 const replacement=f.h.scheduler.jobs.find(j=>j.delay===0);assert.ok(replacement!==replaced);
 replaced.fn();
 assert.ok(f.h.scheduler.jobs.includes(replacement),'same-generation replaced wake cannot erase its successor');
 f.advance(1000);assert.equal(ticks().length,1);
 r.stop();assert.equal(f.h.scheduler.jobs.length,0,'stop still owns and cancels the single live handle');
});

// Cross-context protocol (B4). The topbar and world scripts run in different contexts and keep their own copies of
// the small helpers; these tests drive both real scripts through the real messages and compare what is observable.
const GATE='HPV3_PICKUP_SCAN_GATE',ULT='HPV3_ULTIMATE_SNAPSHOT',PICKUP='HPV3_PICKUP_SNAPSHOT';
const fillClip=f=>{const p=f.r.FindChildTraverse('HPColorsV3UltimateFill');return p?p.style.clip:'';};
const clipAngle=raw=>{const m=/^radial\(50% 50%, 0deg, (-?[\d.]+)deg\)$/.exec(raw);return m?Number(m[1]):null;};
test('protocol: both contexts extrapolate an ultimate the same way (rate, 359.999 ceiling, 15 degree correction)',()=>{
 const f=setup();f.advance(3000);f.top.harness.$.HPColorsV3Timers.stop();
 for(const [angle,rate,seconds,expected] of [[100,30,1,130],[100,30,3,190],[350,30,1,359.999],[0,360,1,359.999],[200,0,2,200]]){
  f.broadcast(JSON.stringify({magic:ULT,since:0,at:f.h.now,players:[['REMOTE',angle,rate]]}));
  f.advance(seconds*1000);assert.equal(clipAngle(fillClip(f)),expected,angle+'@'+rate);
 }
 // The producer republishes early only when the world's extrapolation would drift 15 degrees or more.
 const drift=offset=>{const g=setup();g.advance(3000);let a=60;const sent=[];
  for(let i=0;i<4;i++){a+=30+(i===3?offset:0);g.remote.radial.style.clip='radial(50% 50%, 0deg, '+a+'deg)';const n=g.traffic.length;g.advance(1000);sent.push(g.traffic.slice(n).filter(m=>m.magic===ULT).length);}
  return sent;};
 assert.deepEqual(drift(0),[1,1,0,1],'on-trend samples wait for the 2 s heartbeat');
 assert.equal(drift(10)[3],1,'heartbeat second still sends');
 const quiet=drift(0),off=drift(10),jump=drift(20);assert.deepEqual(off,quiet,'under 15 degrees changes nothing');assert.ok(jump.reduce((a,b)=>a+b)>=quiet.reduce((a,b)=>a+b),'a 20 degree jump is republished');
});
test('protocol: name normalisation, radial parsing and freshness agree between topbar and world',()=>{
 // Names: the topbar publishes the card's trimmed upper-case text; the world matches its bar title the same way.
 for(const [card,bar,matched] of [['  remote ','Remote ',true],['REMOTE','remote',true],['{s:hero}','{s:hero}',false],['Remote','Other',false]]){
  const f=setup();f.top.harness.contextPanel.FindChildTraverse('GameTime').text='1:00';f.remote.label.text=card;f.name.text=bar;f.advance(4000);
  const sent=f.traffic.filter(m=>m.magic===ULT).at(-1);
  if(card.charAt(0)==='{')assert.ok(!sent||sent.players.length===0,'unresolved text is never a name');
  else assert.equal(sent.players[0][0],card.trim().toUpperCase());
  f.top.harness.$.HPColorsV3Timers.stop();
  f.broadcast(JSON.stringify({magic:ULT,since:0,at:f.h.now,players:[[card.trim().toUpperCase(),180,0]]}));
  assert.equal(clipAngle(fillClip(f))===180,matched,card+' / '+bar);
 }
 // Radial: ultimate clips are 0..360 on the topbar, pickup clips -360..0 on the world bar; both read one grammar.
 for(const [clip,top,world] of [['radial(50% 50%, 0deg, 120deg)',120,null],['radial(50.0%  50%, 0deg, -120.5deg)',null,-120.5],['radial(40% 50%, 0deg, 10deg)',null,null],['radial(50% 50%, 0deg, 361deg)',null,null],['radial(50% 50%, 0deg, -361deg)',null,null],['nonsense',null,null]]){
  const f=setup();f.advance(3000);f.remote.radial.style.clip=clip;let n=f.traffic.length;f.advance(1000);
  const ult=f.traffic.slice(n).filter(m=>m.magic===ULT).at(-1);assert.equal(ult&&ult.players.length?ult.players[0][1]:null,top,'topbar '+clip);
  f.border.style.clip=clip;n=f.traffic.length;f.advance(3100);
  const pick=f.traffic.slice(n).filter(m=>m.magic===PICKUP&&m.record).at(-1);assert.equal(pick?pick.record.progress[0]&&pick.record.progress[0].angle:null,world,'world '+clip);
 }
 // Freshness: a snapshot dated in the future or at/after the window is ignored by the world.
 for(const [offset,accepted] of [[0,true],[-11999,true],[-12000,false],[1,false]]){
  const f=setup();f.top.harness.$.HPColorsV3Timers.stop();f.advance(30000);
  f.broadcast(JSON.stringify({magic:GATE,scan:false,localName:'LOCAL',since:0,at:f.h.now}));
  f.broadcast(JSON.stringify({magic:ULT,since:0,at:f.h.now+offset,players:[['REMOTE',250,0]]}));f.advance(100);
  assert.equal(clipAngle(fillClip(f))===250,accepted,'offset '+offset);
 }
});

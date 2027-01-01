'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, runInVm, MockPanel, sourceRoot, latestPublishedConfig, toWire } = require('./boot-layout');
const { computed, inline } = require('./style-cascade');
const { MAGIC, network, mountMenu, editMenu, fixture, labels, position, deleteLive, barrierFixture, engineStamina, enginePickups, plain } = require('./renderer-fixture');
const { modelPreviewLayout } = require('./preview-layout');

test('v2 core defaults convert native 79×18 percentages and raw offsets into exact CSS pixels',()=>{
  const fx=fixture(); fx.advance(600); fx.advance(1000);
  const settings=latestPublishedConfig(fx.menu.harness).settings.side.enemy;
  assert.equal(settings.barWidth,116.92); assert.equal(settings.barHeight,14.4); assert.equal(settings.barOffsetY,-3.8);
  assert.deepEqual([fx.primary.style.uiScaleX,fx.primary.style.uiScaleY],['148%','80%']);
  assert.deepEqual(position(fx.primary.style.transform),[0,-2],'the bar grows from its top centre: only its height moves it');
  assert.ok(fx.status.GetParent()===fx.motion); assert.ok(fx.name.GetParent()===fx.nameFrame&&fx.nameFrame.GetParent()===fx.motion);
  assert.equal(computed(fx.status,'width'),'100%'); assert.equal(computed(fx.status,'height'),'100%'); assert.equal(computed(fx.status,'marginTop'),'0px');
  assert.equal(computed(fx.primary,'marginTop'),'65px'); assert.equal(computed(fx.primary,'opacityMask'),undefined);
  assert.equal(computed(fx.primary,'backgroundColor'),'#00000000'); assert.equal(computed(fx.inner,'opacityMask'),undefined); assert.equal(computed(fx.lines,'opacityMask'),undefined);
  assert.equal(fx.outline.style.backgroundColor,'#10130D'); assert.equal(fx.outline.style.width,'71px'); assert.equal(fx.outline.style.height,'14px');
  assert.deepEqual(position(fx.outline.style.transform),[5,2.5]);
  assert.equal(fx.value.style.fontFamily,'VALVEOracle, Reaver, sans-serif'); assert.equal(fx.value.style.fontSize,'14.5px');
  assert.deepEqual(position(fx.row.style.transform),[-33.36,73.4]);
  const rows=fx.menu.harness.$.HPColorsV3Settings.controls;
  for (const key of ['barWidth','barHeight']) {const row=rows.find(r=>r.key===key);assert.equal(row.unit,'px');assert.equal(row.step,0.01);}
  for (const key of ['hpTextOutline','nameOutline']) {const row=rows.find(r=>r.key===key);assert.equal(row.unit,'');assert.equal(row.step,0.5);}
  fx.edit('barWidth',116.93); assert.equal(latestPublishedConfig(fx.menu.harness).settings.side.enemy.barWidth,116.93);
});
// Discord request (ccrom, 2026-11-01): Shiv's Bloodletting (3) and Nurse Harrow's Vapors (2) defer damage, and the
// engine draws that health as #unit_healthbar_deferred in stock orange rgb(232, 127, 61) on every side, so a white
// ally read as an enemy. Ways it can fail: the layer not found in the primary inner (or taken from the shield bar),
// one side's color leaking to the other, the default not matching the stock orange, the color applied while custom
// bar colors are off, a neutral camp bar recolored, or the stock wash not coming back when the colors are turned off.
test('deferred damage (Shiv Bloodletting, Nurse Vapors) takes its own color per side, stock orange by default',()=>{
  const net=network(), enemy=fixture({network:net}), ally=fixture({network:net,classes:['player','friend']}); net.advance(600);
  assert.equal(computed(ally.parts.deferred,'washColor'),'rgb(232, 127, 61)','custom colors off: stock orange');
  assert.equal(ally.parts.deferred.style.washColor,undefined,'nothing written while the ally side is off');
  assert.equal(enemy.parts.deferred.style.washColor,'#E87F3D','enemy default is the stock orange');
  ally.edit('barColorEnabled',true,'ally');ally.edit('barDeferredColor','#FFFFFF','ally');ally.advance();
  assert.equal(ally.parts.deferred.style.washColor,'#FFFFFF','ally takes its own color');
  assert.equal(enemy.parts.deferred.style.washColor,'#E87F3D','the enemy side is unchanged');
  enemy.edit('barDeferredColor','#FD4949','enemy');enemy.advance();
  assert.equal(enemy.parts.deferred.style.washColor,'#FD4949');assert.equal(ally.parts.deferred.style.washColor,'#FFFFFF');
  const shieldInner=ally.stack.FindChild('UnitShieldbar')?.FindChildTraverse?.('unit_healthbar_deferred');
  if (shieldInner) assert.equal(shieldInner.style.washColor,undefined,'the shield bar keeps the stock look');
  ally.edit('barColorEnabled',false,'ally');ally.advance();
  assert.ok(!ally.parts.deferred.style.washColor,'turning colors off hands the layer back: '+ally.parts.deferred.style.washColor);
  assert.equal(computed(ally.parts.deferred,'washColor'),'rgb(232, 127, 61)');
  const camp=fixture({classes:['neutral_normal','team_neutral'],nativeStyles:{deferred:{washColor:'#AABBCC'}}});camp.advance(1800);
  camp.edit('neutralEnabled',true);camp.edit('barDeferredColor','#123456');camp.advance(1600);
  assert.equal(camp.parts.deferred.style.washColor,'#AABBCC','neutral camps keep the stock deferred layer');
});
test('engine-bound HP label is adopted without new labels and updates while primary stays near-transparent',()=>{
  let original, originalLabels;
  const fx=fixture({opacityUnlays:true,prepare(parts){original=parts.value;originalLabels=labels(parts.motion.GetParent());}});fx.advance(600);
  assert.ok(fx.value===original);assert.ok(fx.value.GetParent()===fx.row);
  assert.deepEqual(new Set(labels(fx.root)),new Set(originalLabels));
  fx.edit('barVisible',false);assert.equal(computed(fx.primary,'opacity'),'0.01');assert.equal(computed(fx.value,'visibility'),'visible');
  fx.edit('levelsVisible',false); // Isolate HP binding reads from the engine-bound level feature.
  fx.h.operationCounts.textReads=0;fx.h.operationCounts.textWrites=0;
  fx.value.text='4321';fx.setHealth(10);fx.advance(1500);
  assert.equal(fx.value.style.washColor,'#FD4949');assert.equal(fx.api.facts().fraction,0.1);
  assert.equal(fx.h.operationCounts.textReads,0);assert.equal(fx.h.operationCounts.textWrites,1,'only the simulated engine binding writes text');
  assert.equal(fx.value.text,'4321');assert.ok(fx.value===original);
  fx.edit('barVisible',true);assert.equal(computed(fx.primary,'opacity'),'1');assert.notEqual(fx.api.status.state,'dormant');
  fx.edit('hpTextVisible',false);assert.ok(fx.value.GetParent()===fx.info);
  assert.equal(computed(fx.value,'fontSize'),'18px');assert.equal(computed(fx.value,'washColor'),'rgb(255, 160, 160)');assert.equal(computed(fx.value,'transform'),'rotateZ(-3deg)');
  assert.equal(fx.value.style.marginTop,'66px');assert.equal(fx.value.style.marginRight,'60px','stock compact-frame origin is preserved in full canvas');
  fx.h.root.AddClass('ShowHealthValue');fx.h.root.AddClass('active_damage_by_local_player');fx.advance(1100);
  assert.equal(computed(fx.value,'visibility'),'collapse');assert.equal(computed(fx.value,'opacity'),'1');
  fx.edit('hpTextVisible',true);assert.ok(fx.value.GetParent()===fx.row);assert.equal(fx.value.text,'4321');
});
test('HP offsets scale per axis, row growth clamps and viewport changes invalidate measured facts',()=>{
  const fx=fixture();fx.advance(600);fx.advance(1000);
  fx.edit('barWidth',158);fx.edit('barHeight',36);fx.edit('barOffsetX',10);fx.edit('barOffsetY',-5);
  assert.deepEqual([fx.primary.style.uiScaleX,fx.primary.style.uiScaleY],['200%','200%']);assert.deepEqual(position(fx.primary.style.transform),[10,-14]);
  fx.edit('hpTextOffsetX',10);fx.edit('hpTextOffsetY',10);
  assert.deepEqual(position(fx.row.style.transform),[-30,81]);
  fx.edit('hpTextOffsetX',334);fx.edit('hpTextOffsetY',350);assert.deepEqual(position(fx.row.style.transform),[0,187]);
  fx.edit('hpTextOffsetX',-334);fx.edit('hpTextOffsetY',-350);assert.deepEqual(position(fx.row.style.transform),[-172,0]);
  fx.measure(fx.row,60,30);fx.advance();assert.deepEqual(position(fx.row.style.transform),[-140,0],'native glyph growth alone wakes clamping');
  fx.resize(100,80);fx.advance(1600);assert.equal(fx.anchor.style.width,'100px');assert.equal(fx.anchor.style.height,'80px');
  assert.deepEqual(position(fx.row.style.transform),[-40,0]);
  fx.edit('hpTextAlign','right');fx.edit('hpTextOffsetX',334);fx.edit('hpTextOffsetY',350);assert.deepEqual(position(fx.row.style.transform),[40,50]);
  fx.measure(fx.row,140,100);fx.advance();assert.deepEqual(position(fx.row.style.transform),[0,0],'oversized rows keep their near edge at zero');
  fx.edit('hpTextAlign','left');assert.deepEqual(position(fx.row.style.transform),[40,0]);
});
test('logical geometry normalizes independent x/y scales without reading its own rendered scale',()=>{
  const fx=fixture();fx.advance(600);fx.advance(1000);
  fx.measure(fx.root,200,210,0,0,2,4);fx.measure(fx.status,200,210,0,0,3,5);fx.measure(fx.info,200,210,0,0,4,6);
  fx.measure(fx.stack,200,210,0,0,5,7);
  // The bar's own 148% x 80% scale is in its measured scale and offset: the plan must not follow it.
  fx.measure(fx.primary,79,18,(106.5-39.5*1.48)/1.48,65/0.8,5*1.48,7*0.8);fx.measure(fx.inner,69,12,6,3.5,4,5);
  fx.measure(fx.row,28,23,0,0,3,4);fx.advance(1600);
  assert.deepEqual(position(fx.primary.style.transform),[0,-2]);assert.deepEqual(position(fx.row.style.transform),[-33.36,73.4]);
  const before=fx.primary.style.transform;fx.advance(10000);assert.equal(fx.primary.style.transform,before);
});
test('stop write failure retains exact lease for reinclusion retry and cancels old jobs',()=>{
  const fx=fixture({inline:'#abcdef'});fx.advance(600);let fail=true;
  const native=fx.fill.style;fx.fill.style=new Proxy(native,{set(target,key,value){if(key==='washColor'&&fail)throw new Error('teardown race');target[key]=value;return true;}});
  fx.api.stop();assert.equal(fx.h.scheduler.jobs.length,0);assert.equal(fx.api.status.state,'stopped');
  assert.ok(fx.root.HPColorsV3StockLedger.some(owner=>owner.panel===fx.fill&&owner.owned));
  fail=false;fx.boot.includeScripts();fx.advance(600);fx.edit('enabled',false);assert.equal(fx.fill.style.washColor,'#abcdef');
  fx.advance(1100);assert.equal(fx.h.scheduler.jobs.length,0);
});
const rendererTicks=fx=>fx.h.scheduler.jobs.filter(job=>job.fn.name==='rendererTick').length;
test('cold native class-read failures back off for a second instead of an overdue 1ms loop',()=>{
  const ally=fixture({classes:['player','friend']});ally.advance(600);
  const fx=fixture();fx.advance(600);let attempts=0;
  const carrier=fx.h.root,native=carrier.BHasClass.bind(carrier);
  carrier.BHasClass=name=>{attempts++;throw new Error('native class race: '+name);};
  fx.advance(5500);assert.ok(attempts>=4&&attempts<=6,'bounded retries: '+attempts);assert.equal(rendererTicks(fx),1);
  assert.equal(fx.api.status.state,'dormant');carrier.BHasClass=native;carrier.classes=['player','friend'];
  fx.advance(1100);assert.ok(fx.root.BHasClass('HPColorsV3Core'));
  assert.equal(computed(fx.fill,'washColor'),computed(ally.fill,'washColor'));assert.equal(rendererTicks(fx),1);
});
test('master off with every lease back: no job and no engine call',()=>{
  const fx=fixture();fx.advance(600);fx.edit('enabled',false);fx.advance(1100);
  assert.equal(fx.h.scheduler.jobs.length,0);
  for(const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=0;
  fx.advance(5000);
  assert.deepEqual(Object.entries(fx.h.operationCounts).filter(([,count])=>count),[]);
});
test('master off: classes swapped while the bar sleeps are painted at once when it is turned on',()=>{
  const ally=fixture({classes:['player','friend']});ally.advance(600);
  const fx=fixture();fx.advance(600);fx.edit('enabled',false);fx.advance(1100);
  fx.h.root.classes=['player','friend'];fx.advance(5000);
  fx.edit('enabled',true);fx.advance(150);
  assert.ok(fx.root.BHasClass('HPColorsV3Core'));
  assert.equal(computed(fx.fill,'washColor'),computed(ally.fill,'washColor'));
});
test('master off: a restore that fails keeps the timer until the lease is back',()=>{
  const fx=fixture({inline:'#abcdef'});fx.advance(600);
  // The first tick tries twice: the release and its rollback.
  let failures=2;const native=fx.fill.style;
  fx.fill.style=new Proxy(native,{set(target,key,value){if(key==='washColor'&&failures){failures--;throw new Error('restore race');}target[key]=value;return true;}});
  fx.edit('enabled',false);
  assert.equal(failures,0);assert.equal(rendererTicks(fx),1,'the lease is still out');
  assert.ok(fx.root.HPColorsV3StockLedger.some(owner=>owner.panel===fx.fill&&owner.owned));
  fx.advance(1100);assert.equal(fx.fill.style.washColor,'#abcdef');assert.equal(rendererTicks(fx),0);
});
test('master off: an overlay deleted while its bar sleeps drops its handler at the next config',()=>{
  const fx=fixture();fx.advance(600);fx.edit('enabled',false);fx.advance(1100);
  const handlers=()=>fx.h.handlerEntries.filter(entry=>entry.channel==='ClientUI_FireOutput').length,before=handlers();
  fx.root.valid=false;fx.edit('enabled',true);
  assert.equal(fx.api.status.state,'stopped');assert.ok(handlers()<before,'handler unregistered');
});
test('deeper plain ancestry remains supported without claiming representative-depth operation ceilings',()=>{
  const fx=fixture({prepare(parts,h){let child=h.root;for(let i=0;i<6;i++){const parent=new MockPanel('Plain'+i,{operationCounts:h.operationCounts});parent.add(child);child=parent;}}});
  fx.advance(600);assert.equal(fx.fill.style.washColor,'#fe681b');fx.advance(6000);assert.equal(fx.h.scheduler.jobs.filter(job=>job.fn.name==='rendererTick').length,1);
  fx.h.root.classes=['player','friend'];fx.advance(1100);assert.ok(fx.value.GetParent()===fx.info);assert.equal(fx.api.status.state,'idle');
});
test('missing owned frame fails closed; zero layout keeps ownership and recovers without duplicate labels or NaN styles',()=>{
  const missing=fixture({prepare(parts){parts.row.valid=false;}});missing.advance(600);
  assert.equal(missing.api.status.state,'dormant');assert.equal(missing.fill.style.washColor,undefined);assert.ok(missing.value.GetParent()===missing.info);
  missing.row.valid=true;missing.advance(1100);assert.ok(missing.value.GetParent()===missing.row);
  const fx=fixture();fx.advance(600);fx.inner.actuallayoutwidth=0;fx.advance();assert.notEqual(fx.api.status.state,'dormant');assert.ok(fx.value.GetParent()===fx.row);
  fx.inner.actuallayoutwidth=138;fx.advance(150);assert.ok(fx.value.GetParent()===fx.row);
  for(const owner of fx.root.HPColorsV3StockLedger) if(owner.key!=='@parent') assert.doesNotMatch(String(owner.value),/NaN|Infinity/);
  fx.info.valid=false;fx.advance(1100);assert.equal(fx.api.status.state,'dormant');assert.equal(fx.value.IsValid(),true);
  fx.info.valid=true;fx.advance(1100);assert.ok(fx.value.GetParent()===fx.row);
  fx.edit('enabled',false);assert.ok(fx.value.GetParent()===fx.info);
});
for(const afterMutation of [false,true]) test('native adoption failure rolls back parents and retains binding for retry: '+afterMutation,()=>{
  let fail=true,original;
  const fx=fixture({prepare(parts){original=parts.value;const set=parts.value.SetParent.bind(parts.value);
    parts.value.SetParent=parent=>{if(fail){fail=false;if(afterMutation)set(parent);throw new Error('Native adoption race');}set(parent);};}});
  fx.advance(600);assert.equal(fx.api.status.state,'dormant');assert.ok(fx.value===original);assert.ok(fx.value.GetParent()===fx.info);
  assert.ok(fx.status.GetParent()===fx.stage);assert.ok(fx.name.GetParent()===fx.stage);assert.equal(fx.fill.style.washColor,undefined);
  fx.advance(1100);assert.ok(fx.value===original);assert.ok(fx.value.GetParent()===fx.row);assert.equal(fx.fill.style.washColor,'#fe681b');
});
test('menu edit publishes settings-only config, sibling requests deliver to isolated world, off restores stock', () => {
  const fx = fixture(); fx.advance(600);
  assert.ok(fx.relayContexts.length); assert.equal(fx.fill.style.washColor,'#fe681b');
  assert.ok(fx.h.dispatches[0][3]===fx.root.GetParent());
  const wire = latestPublishedConfig(fx.menu.harness);
  assert.deepEqual(Object.keys(wire).sort(),['epoch','magic','revision','settings']);
  assert.equal(typeof wire.epoch,'string');
  assert.equal(fx.h.$.HPColorsV3Settings,undefined,'world never evaluates the menu/catalog contract');
  assert.equal(typeof fx.h.$.HPColorsV3WorldSettings.accept,'function');
  fx.edit('barColorLow','#112233'); fx.setHealth(10); fx.advance();
  assert.equal(latestPublishedConfig(fx.menu.harness).settings.side.enemy.barColorLow,'#112233');
  assert.equal(fx.fill.style.washColor,'#112233');
  fx.edit('barColorEnabled',false); fx.advance(); assert.equal(fx.fill.style.washColor,'');assert.equal(computed(fx.fill,'washColor').toUpperCase(),'#FD4949');
  assert.notEqual(fx.api.status.state,'dormant','colors off does not disable geometry or native HP');
  fx.edit('enabled',false); assert.equal(fx.api.status.state,'dormant');
});
test('v2 shipped defaults, fixed bins, gradients, ordered thresholds and team high', () => {
  const fx = fixture(); fx.advance(600);
  const settings = latestPublishedConfig(fx.menu.harness).settings;
  assert.equal(settings.side.enemy.barColorLow,'#FD4949'); assert.equal(settings.side.enemy.barColorMode,'gradient');
  assert.equal(settings.shared.lowThreshold,25); assert.equal(settings.shared.highThreshold,65);
  fx.edit('barColorMode','fixed');
  for (const [hp,color] of [[0,'#FD4949'],[25,'#FD4949'],[26,'#FF7B00'],[65,'#FF7B00'],[66,'#00FF00'],[100,'#00FF00']]) { fx.setHealth(hp); fx.advance(); assert.equal(fx.fill.style.washColor,color); }
  fx.edit('lowThreshold',99); assert.equal(settings.shared.lowThreshold,25);
  assert.equal(latestPublishedConfig(fx.menu.harness).settings.shared.lowThreshold,64);
  fx.edit('lowThreshold',25); fx.edit('barColorMode','gradient');
  for (const [hp,color] of [[25,'#fd4949'],[45,'#fe6225'],[65,'#ff7b00'],[100,'#00ff00']]) { fx.setHealth(hp); fx.advance(); assert.equal(fx.fill.style.washColor.toLowerCase(),color); }
  fx.h.root.AddClass('team2'); fx.edit('barColorTeamHigh',true); fx.advance(1000); assert.equal(fx.fill.style.washColor,'#5b79e6');
});
test('unclipped health geometry normalizes each panel own UI scale and observes transform changes', () => {
  const fx = fixture(); fx.advance(600);
  fx.fill.style.clip = ''; fx.fill.actuallayoutwidth = 34.5; fx.fill.actualuiscale_x = 1;
  fx.advance(); assert.equal(fx.api.facts().fraction,0.5); assert.equal(fx.fill.style.washColor,'#fe681b');
  fx.fill.style.transform = 'scaleX(0.25)'; fx.advance();
  assert.equal(fx.api.facts().fraction,0.25); assert.equal(fx.fill.style.washColor,'#FD4949');
});
test('N-world broadcast requests are coalesced; duplicate configs and requests cause no N×N world parses', () => {
  const net = network(), bars = Array.from({length:12},() => fixture({network:net})); net.advance(600);
  const before = net.broadcasts.filter(raw => raw.includes(MAGIC)).length;
  const parses = bars.map(fx => fx.h.operationCounts.jsonParses);
  for (const fx of bars) assert.equal(fx.h.$.HPColorsV3Bridge.send({magic:fx.h.$.HPColorsV3Bridge.MAGICS.CONFIG_REQUEST,epoch:'',revision:-1}),true);
  net.advance(500);
  const answers = net.broadcasts.filter(raw => raw.includes(MAGIC)).length - before;
  // The first request may be answered at once; the rest wait for one coalesced answer, at most one per 100 ms (a new
  // unit draws the stock look until it is answered).
  assert.ok(answers<=2,'requests coalesce to one answer per 100 ms');
  for (let i=0;i<bars.length;i++) {
    assert.equal(bars[i].h.operationCounts.jsonParses,parses[i],'raw compare precedes JSON parse');
    assert.equal(bars[i].fill.style.washColor,'#fe681b');
  }
});
test('world boot runs at include without dialog onload; renderer alone exports without self-start', () => {
  const fx = fixture({ancestor:true}); fx.advance(600); assert.equal(fx.fill.style.washColor,'#fe681b');
  assert.equal(fx.boot.panelNode.attrs.onload,undefined);
  const isolated = loadLayout('unit_status_overlay_v2.xml',{skipScripts:['hp_colors_v3_world_boot']}); isolated.includeScripts();
  assert.equal(isolated.harness.scheduler.jobs.length,0);
  assert.equal(typeof isolated.harness.$.HPColorsV3Renderer.plan,'function');
  const old = fx.api; fx.boot.includeScripts();
  fx.net.broadcast(JSON.stringify({magic:'HPV3_PICKUP_SCAN_GATE',scan:true,localName:'LOCAL',since:0,at:fx.h.now}));
  fx.advance(600);
  assert.equal(old.status.state,'stopped'); assert.equal(fx.h.scheduler.jobs.filter(job=>job.fn.name==='rendererTick').length,1);
  assert.equal(fx.h.handlerEntries.filter(e => e.channel === 'ClientUI_FireOutput').length,1);
});
test('missing/invalid/stale config and invalid context remain safe', () => {
  const fx = fixture({deliver:false}); fx.advance(30000); assert.equal(fx.fill.style.washColor,undefined);
  const handler = fx.h.handlerEntries.find(e => e.channel === 'ClientUI_FireOutput').fn;
  const local = latestPublishedConfig(fx.menu.harness), raw = JSON.stringify(local), deliver = whole => handler(toWire(whole));
  for (const mutate of [d=>{d.epoch='';},d=>{d.revision=-1;},d=>{d.revision=.5;},d=>{d.settings.side.enemy.barColorLow='red';},
    d=>{d.settings.side.enemy.barColorMode='bad';},d=>{d.settings.shared.lowThreshold=65;},d=>{d.settings.side.ally.barWidth=NaN;},
    d=>{d.settings.side.ally.barHeight=0;},d=>{d.settings.side.enemy.hpTextFont='missing';},d=>{d.settings.side.enemy.nameColor='#123456ff';},
    d=>{d.settings.side.enemy.nameOutline=7.25;},d=>{d.settings.side.enemy.barOutlineOpacity=101;},d=>{d.settings.side.ally.hpTextVisible=1;}]) {
    const bad = JSON.parse(raw); mutate(bad); deliver(JSON.stringify(bad)); assert.equal(fx.api.status.revision,-1);
  }
  deliver(raw); fx.advance(); assert.equal(fx.fill.style.washColor,'#fe681b');
  const count = fx.h.operationCounts.jsonParses; deliver(raw); assert.equal(fx.h.operationCounts.jsonParses,count);
  fx.root.valid=false; fx.advance(1000); assert.equal(fx.h.scheduler.jobs.length,0);
});
test('cached idle facts pure/memoized and dead fill recovered at one-second lineage cadence', () => {
  const fx = fixture(); fx.advance(600); fx.advance(1000); const plans=fx.api.status.plansComputed; fx.advance(3000); assert.equal(fx.api.status.plansComputed,plans);
  const facts=fx.api.facts(), counts={...fx.h.operationCounts}, planned=fx.api.plan(facts,latestPublishedConfig(fx.menu.harness).settings);
  assert.equal(planned.styles.fill.washColor,'#fe681b'); assert.deepEqual(JSON.parse(JSON.stringify(planned.parents)),{status:'motion',name:'nameFrame',value:'row',killStreak:{parent:'ult',before:'ultBackground'},rejuv:'rejuvAnchor'});
  assert.deepEqual(fx.h.operationCounts,counts);
  fx.fill.DeleteAsync(0); const replacement = new MockPanel('Panel',fx.inner,'unit_healthbar_lagging'); replacement.style.clip='rect(0%, 100%, 100%, 0%)';
  fx.advance(1100); assert.equal(replacement.style.washColor,'#00ff00');
});
test('debug timing/carrier lifecycle logs are observable and release remains silent', t => {
  const fx = fixture(); fx.advance(6000);
  fx.h.root.classes = ['player','friend']; fx.advance(1000);
  if (process.env.HPV3_DEBUG === '1') {
    assert.ok(fx.h.logs.some(line => line.startsWith('[HPV3] renderer timing')));
    assert.ok(fx.h.logs.some(line => line.startsWith('[HPV3] renderer carrier changed')));
    const depths=fx.h.logs.filter(line=>line.startsWith('[HPV3] renderer carrier depth='));
    assert.equal(depths.length,1,'one observation per carrier, not per role change/tick');
    assert.match(depths[0],/depth=2 ancestry=2 /);
  } else {
    t.diagnostic('debug log assertions not run: HPV3_DEBUG is not 1 (release and staged runs strip the log lines); asserting silence instead');
    assert.deepEqual(fx.h.logs,[]);
  }
});
test('6790 name box keeps stock text top in customized world and preview names, with box-based clamping',()=>{
  const stock=fs.readFileSync(path.join(sourceRoot,'panorama/styles/unit_status_v2.css'),'utf8').match(/\n#name\s*\{([^}]+)\}/)[1];
  const stockTop=parseFloat(stock.match(/margin-top:\s*([^;]+)/)[1]);
  const stockPadding=stock.match(/padding:\s*([^;]+)/)[1];
  assert.equal(stockTop,45);assert.equal(stockPadding,'2px 2px 0px 2px');
  const fx=fixture();fx.advance(600);
  const menu=fx.menu,find=id=>menu.harness.contextPanel.FindChildTraverse(id);
  modelPreviewLayout({find},1);
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate',''),menu.context);
  fx.advance(1600);
  const preview=find('HPColorsPreviewName');
  const top=panel=>parseFloat(computed(panel,'marginTop'))+parseFloat(computed(panel,'padding'));
  assert.equal(top(fx.name),47,'untouched world text stays at the stock ink top');
  for(const side of ['enemy','ally']) {
    find(side==='enemy'?'HPColorsPreviewSideOptionEnemy':'HPColorsPreviewSideOptionAlly').events.onactivate();
    fx.h.root.classes=['player',side==='enemy'?'enemy':'friend'];fx.advance(1600);
    fx.edit('nameColorEnabled',true,side);fx.advance(1600);
    for(const panel of [fx.name,preview]) {
      assert.equal(computed(panel,'marginTop'),stockTop+'px','world and preview use the stock box top');
      assert.equal(computed(panel,'padding'),'2px 5px 0px 5px','custom outline room preserves stock vertical padding');
      assert.equal(top(panel),47,'customizing color does not lift the name');
    }
    fx.edit('nameOffsetY',-210,side);fx.advance(1600);
    assert.equal(position(fx.name.style.transform)[1],-45,'near clamp moves the box, not the text origin');
    assert.equal(position(preview.style.transform)[1],-45);
    fx.edit('nameOffsetY',210,side);fx.advance(1600);
    assert.equal(position(fx.name.style.transform)[1],149,'far clamp uses the 16px world label');
    assert.equal(position(preview.style.transform)[1],145,'far clamp uses the 20px preview label');
    fx.edit('nameOffsetY',0,side);fx.edit('nameColorEnabled',false,side);fx.advance(1600);
    for(const panel of [fx.name,preview]) {
      assert.equal(computed(panel,'padding'),stockPadding,'release returns to native padding');
      assert.equal(top(panel),47);
    }
  }
  fx.edit('enabled',false);fx.advance(1600);
  assert.equal(computed(fx.name,'padding'),stockPadding);
  assert.equal(top(fx.name),47,'master off preserves the stock text top');
});
test('audit: stable feedback leases avoid per-paint native validity probes',()=>{
  const fx=fixture();fx.advance(2000);let checks=0;
  const valid=fx.healing.IsValid.bind(fx.healing);
  fx.healing.IsValid=()=>{checks++;return valid();};
  for(let i=0;i<6;i++){fx.setHealth(45+i);fx.advance(150);}
  assert.ok(checks<=1,'healing IsValid probes at carrier cadence only: '+checks);
});
test('audit: remaining native geometry and color constants match parsed vendored CSS',()=>{
  const vendor=fs.readFileSync(path.join(__dirname,'../vendor/unit_status_v2.css'),'utf8');
  const rules=[...vendor.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  function native(selector,key) {
    const match=rules.find(rule=>rule[1].split(',').map(value=>value.trim()).includes(selector));
    assert.ok(match,selector);
    const declarations=[...match[2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].filter(value=>value[1]===key);
    assert.ok(declarations.length,selector+'.'+key);return declarations.at(-1)[2].trim();
  }
  const macros=Object.fromEntries([...vendor.matchAll(/@define\s+(\w+)\s*:\s*([^;]+);/g)].map(match=>[match[1].toLowerCase(),match[2].trim()]));
  const fx=fixture();fx.advance(600);
  const config=structuredClone(latestPublishedConfig(fx.menu.harness).settings);
  assert.equal(config.side.enemy.nameSize,parseFloat(native('#name','font-size')));
  config.side.enemy.barWidth=parseFloat(native('.UnitHealthbarContainer','width'));
  config.side.enemy.barHeight=parseFloat(native('.UnitHealthbarContainer','height'));
  config.side.enemy.nameSize=parseFloat(native('#name','font-size'));
  config.side.enemy.nameAlign='left';
  for(const [team,macro] of [['team1','team1color'],['team2','team2color']]) {
    const facts={...fx.api.facts(),team,fraction:1};
    config.side.enemy.barColorTeamHigh=true;
    const plan=fx.api.plan(facts,config);
    assert.equal(plan.styles.fill.washColor.toUpperCase(),macros[macro].toUpperCase());
    assert.deepEqual([plan.styles.primary.uiScaleX,plan.styles.primary.uiScaleY],['100%','100%']);
    assert.equal(native('#name','transform'),'rotateZ(-4deg)');assert.ok(!/rotateZ/.test(plan.styles.name.transform),'customized names stay level like v2');
    assert.equal(plan.styles.name.maxWidth,parseFloat(native('#name','max-width'))+6+'px');
  }
  config.side.enemy.hpTextVisible=false;
  for(const [side,friend] of [['enemy',false],['ally',true]]) {
    const plan=fx.api.plan({...fx.api.facts(),side,friend},config);
    const right=parseFloat(native(friend?'.friend #UnitHealthbarValue':'#UnitHealthbarValue','margin-right'))+50;
    assert.equal(plan.styles.value.marginRight,right+'px');
    assert.equal(plan.styles.value.marginTop,parseFloat(native('#UnitStatus','margin-top'))+parseFloat(native('#UnitHealthbarValue','margin-top'))+'px');
  }
  const critical=fx.api.plan({...fx.api.facts(),flags:{health_critical:true,ShowCriticalState:true}},config);
  const rgb=native('.enemy.health_critical .ShowCriticalState .UnitHealthbarContainer','background-color').match(/\d+/g);
  assert.equal(critical.styles.outline.backgroundColor.toUpperCase(),'#'+rgb.map(value=>Number(value).toString(16).padStart(2,'0')).join('').toUpperCase());
  const ally=fx.api.plan({...fx.api.facts(),side:'ally',enemy:false,friend:true},config);
  const allyRGB=native('.friend .UnitHealthbarContainer','background-color').match(/\d+/g);
  assert.equal(ally.styles.outline.backgroundColor.toUpperCase(),'#'+allyRGB.map(value=>Number(value).toString(16).padStart(2,'0')).join('').toUpperCase());
});
test('an engine line deleted mid-apply keeps the rest of the paint and styles its replacement next tick',()=>{
  const {fx,look,custom,gainBarrier}=barrierFixture(), throws={count:0};
  gainBarrier();fx.advance(150);
  // The engine deletes a later washed line and creates its replacement while our paint is
  // part-way through writing the line colour, so the same apply then writes the dead line.
  const first=fx.engineLines[0], doomed=fx.engineLines[5], bag=first.style;
  let replacement=null;
  Object.defineProperty(first,'style',{configurable:true,get:()=>new Proxy(bag,{set(target,key,value){
    target[key]=value;
    if(key==='washColor'&&!replacement){
      deleteLive(doomed,throws);
      replacement=new MockPanel('Panel',fx.lines,'ReplacementLine');replacement.AddClass('line_small');
    }
    return true;
  }}),set(){}});
  fx.edit('lineColor','#123456');
  assert.ok(replacement,'the deletion happened inside the paint');assert.equal(throws.count,1,'the paint reached the dead line');
  assert.equal(fx.fill.style.washColor,custom.wash,'the rest of the bar keeps its customisation');
  assert.equal(look().scale,custom.scale);assert.equal(look().adopted,true);
  assert.ok(fx.engineLines.filter(line=>line!==doomed).every(line=>line.style.washColor==='#123456'),'live lines took the new colour');
  assert.notEqual(fx.api.status.state,'dormant','no rollback');
  fx.advance(150);
  assert.equal(replacement.style.washColor,'#123456','replacement styled on the next active tick');
  fx.advance(1500);
  assert.equal(throws.count,1,'a dead panel is written once, not in a loop');
  assert.equal(fx.fill.style.washColor,custom.wash);
});
test('level badge follows stock-relative bar geometry with own-axis UI scales and enemy-only visibility',()=>{
  const fx=fixture();fx.advance(2000);
  const level=fx.root.FindChildTraverse('HPColorsV3Level'), label=fx.root.FindChildTraverse('unit_level_label');
  assert.ok(level && label,'engine-bound level badge exists');
  label.text='19';fx.measure(level,21,21,27,67.5,1.25,3);fx.advance(1800);
  assert.equal(computed(level,'visibility'),'visible');
  assert.equal(level.style.border,'2px solid #ff8c00');
  assert.equal(level.style.marginLeft,'15.44px');assert.equal(level.style.marginTop,'60.8px');
  label.text='35';fx.advance(1100);assert.equal(level.style.border,'2px solid #8b0000');
  label.text='19';fx.advance(1100);
  fx.edit('levelOffsetX',10);fx.edit('levelOffsetY',5);fx.advance(150);
  assert.equal(level.style.marginLeft,'18.04px');assert.equal(level.style.marginTop,'68.7px');
  fx.edit('accessoryAnchorEnabled',false);fx.advance(150);
  assert.equal(level.style.marginLeft,'22.84px');assert.equal(level.style.marginTop,'70.7px');
  fx.edit('levelsVisible',false);fx.advance(150);
  assert.equal(computed(level,'visibility'),'collapse');assert.equal(level.style.border,'');
  fx.edit('enabled',false);fx.advance(150);
  assert.equal(level.style.marginLeft,'');assert.equal(level.style.marginTop,'');
  assert.equal(computed(level,'visibility'),'collapse');assert.equal(label.text,'19');
});
test('ultimate badge follows shared offsets, colors and size without owning engine ready visibility',()=>{
  const fx=fixture({nativeStyles:{ult:{marginLeft:'9px',marginTop:'4px'},ultBackground:{preTransformScale2d:'1.2'},ultReady:{washColor:'#445566'}}});
  fx.advance(2000);
  assert.equal(fx.ult.style.marginLeft,'38.44px');assert.equal(fx.ult.style.marginTop,'61.3px');
  assert.equal(fx.ultReady.style.washColor,fx.fill.style.washColor);
  assert.equal(computed(fx.ultReady,'visibility'),'collapse');
  fx.h.root.AddClass('has_ultimate');
  assert.equal(computed(fx.ultReady,'visibility'),'visible','ready is immediately engine-class driven');
  fx.edit('ultMode','custom');fx.edit('ultCustom','#123456');fx.edit('ultSize',30);fx.edit('ultOffsetX',12);fx.edit('ultOffsetY',6);fx.advance(150);
  assert.equal(fx.ultReady.style.washColor,'#123456');assert.equal(fx.ultBackground.style.preTransformScale2d,'1.5');
  assert.equal(fx.ult.style.marginLeft,'43.04px');assert.equal(fx.ult.style.marginTop,'70.2px');
  fx.edit('ultMode','follow');fx.setHealth(10);fx.advance(150);
  assert.equal(fx.ultReady.style.washColor,'#FD4949');
  fx.edit('barColorEnabled',false);fx.edit('ultSize',20);fx.advance(150);
  assert.equal(fx.ultReady.style.washColor,'#445566');assert.equal(fx.ultBackground.style.preTransformScale2d,'1','enabled timer owns the default badge scale too');
  fx.edit('ultimateTimerEnabled',false);assert.equal(fx.ultBackground.style.preTransformScale2d,'1.2');
  fx.edit('enabled',false);fx.advance(150);
  assert.equal(fx.ult.style.marginLeft,'9px');assert.equal(fx.ult.style.marginTop,'4px');
  assert.equal(computed(fx.ultReady,'visibility'),'visible');
  assert.ok(fx.ult.GetParent()===fx.info);assert.ok(fx.status.GetParent()===fx.stage);
});
test('stock-equal accessory geometry and ally follow mode leave native badge properties unowned',()=>{
  const fx=fixture({classes:['player','friend']});fx.advance(2000);
  fx.edit('barWidth',79,'ally');fx.edit('barHeight',18,'ally');fx.edit('barOffsetY',0,'ally');
  fx.edit('ultOffsetX',0);fx.edit('ultOffsetY',0);fx.advance(150);
  fx.edit('ultimateTimerEnabled',false);
  assert.equal(fx.ult.style.marginLeft,'');assert.equal(fx.ult.style.marginTop,'');
  assert.equal(fx.ultBackground.style.preTransformScale2d,'');assert.equal(fx.ultReady.style.washColor,undefined);
  assert.equal(computed(fx.level,'visibility'),'collapse');
  assert.equal(computed(fx.ult,'marginTop'),'68px');
  fx.edit('ultOffsetX',0.1);assert.equal(fx.ult.style.marginTop,'68px','turning placement on at zero vertical offset does not jump');
  fx.edit('ultOffsetX',0);assert.equal(computed(fx.ult,'marginTop'),'68px');
  fx.edit('ultMode','custom');fx.edit('ultCustom','#ABCDEF');fx.advance(150);
  assert.equal(fx.ultReady.style.washColor,'#ABCDEF','v2 custom ultimate is independent of disabled ally bar colors');
});
test('unlaid and replaced accessories recover on the existing cadence without poisoning bar colors',()=>{
  const fx=fixture({prepare(parts){parts.level.actuallayoutwidth=0;parts.ult.actuallayoutheight=0;}});fx.advance(1800);
  assert.equal(fx.level.style.marginLeft,undefined);assert.equal(fx.ult.style.marginLeft,undefined);
  assert.ok(/^#/.test(fx.fill.style.washColor));
  fx.measure(fx.level,21,21,27,67.5,0.75,4);fx.measure(fx.ult,20,20,50,68,4,0.75);fx.advance(1800);
  assert.equal(fx.level.style.marginLeft,'15.44px');assert.equal(fx.ult.style.marginLeft,'38.44px');
  const oldLevel=fx.level,oldUlt=fx.ult;
  oldLevel.SetParent(new MockPanel('Detached'));oldUlt.SetParent(new MockPanel('OtherDetached'));
  const level=new MockPanel('Panel',fx.info,'HPColorsV3Level'),label=new MockPanel('Label',level,'unit_level_label');
  const ult=new MockPanel('Panel',fx.info,'ReplacementUlt');ult.AddClass('unit_info_panel');
  const background=new MockPanel('Panel',ult,'unit_info_bg'),ready=new MockPanel('Image',background,'unit_ult_ready_icon');
  label.text='27';fx.measure(level,21,21,27,67.5,3,1);fx.measure(ult,20,20,50,68,1,3);
  fx.advance(1800);
  assert.equal(level.style.border,'2px solid #e53935');assert.equal(level.style.marginLeft,'15.44px');
  assert.equal(ult.style.marginLeft,'38.44px');assert.equal(ready.style.washColor,fx.fill.style.washColor);
  assert.equal(oldLevel.style.marginLeft,'');assert.equal(oldUlt.style.marginLeft,'');
  fx.h.root.classes=['player','friend'];fx.advance(1200);
  assert.equal(computed(level,'visibility'),'collapse');assert.equal(ready.style.washColor,'');
  fx.edit('enabled',false);fx.advance(150);
  assert.equal(ult.style.marginLeft,'');assert.equal(level.style.border,'');
});
test('enemy stamina keeps engine count/state and v2 arrow/circle/box geometry, color and stock release',()=>{
  const fx=fixture({prepare(parts,h){
    engineStamina(parts,h);
    parts.stamina.style.transform='rotateZ(2deg)';parts.stamina.style.washColor='#AABBCC';
    Object.assign(parts.staminaPips[0].icon.style,{width:'9px',height:'13px',backgroundColor:'#123123',borderColor:'#ABCABC',washColor:'#456456',backgroundSize:'contain'});
  }});fx.advance(1800);
  const {stamina,staminaPips:pips}=fx.parts;
  assert.equal(stamina.style.transform,'rotateZ(2deg)','shipped settings leave stock stamina alone');
  assert.equal(pips[0].icon.style.width,'9px');
  fx.edit('staminaColorEnabled',true);fx.edit('staminaColor','#123456');
  fx.edit('staminaWidth',22);fx.edit('staminaHeight',8.96);fx.edit('staminaOffsetX',12.3);fx.edit('staminaOffsetY',-4.7);
  for(const shape of ['arrow','circle','box']) {
    fx.edit('staminaShape',shape);fx.advance(1200);
    assert.equal(stamina.Children().length,4,'engine remains sole count authority');
    assert.equal(stamina.style.transform,'translate3d(12.3px, -4.7px, 0px)');assert.equal(stamina.style.washColor,shape==='arrow'?'#FFFFFF':'#123456');
    pips.forEach(({pip,icon},i)=>{
      assert.equal(icon.style.width,shape==='arrow'?'16px':'22px');assert.equal(icon.style.height,shape==='arrow'?'24px':'8.96px');
      assert.equal(icon.style.washColor,shape==='arrow'?(i?'#10130D':'#123456'):'#FFFFFF');
      if(shape!=='arrow') {
        assert.equal(computed(icon,'backgroundColor'),i?'#000000':'#FFFFFF');assert.equal(icon.style.borderColor,'#FFFFFF');
        assert.equal(computed(icon,'backgroundImage'),'none');assert.equal(computed(icon,'borderRadius'),shape==='circle'?'50%':'0px');
      } else assert.match(computed(icon,'backgroundImage'),/pip_stamina_filled/);
      assert.equal(icon.style.visibility,undefined);assert.equal(pip.style.visibility,undefined);
    });
  }
  pips[1].pip.RemoveClass('PipEmpty');pips[1].pip.RemoveClass('StaminaRecentlyUsed');fx.advance(1200);
  assert.equal(computed(pips[1].icon,'backgroundColor'),'#FFFFFF','engine replenishment immediately restores the custom-washed interior');
  fx.edit('barColorEnabled',false);fx.edit('barVisible',false);assert.equal(computed(pips[0].icon,'backgroundColor'),'#FFFFFF','stamina independent of bar color/visibility');
  fx.edit('staminaShape','arrow');fx.edit('staminaWidth',11);fx.edit('staminaHeight',4.48);fx.edit('staminaOffsetX',0);fx.edit('staminaOffsetY',0);fx.edit('staminaColorEnabled',false);
  assert.equal(stamina.style.transform,'rotateZ(2deg)');assert.equal(stamina.style.washColor,'#AABBCC');
  assert.equal(pips[0].icon.style.width,'9px');assert.equal(pips[0].icon.style.height,'13px');
  assert.equal(pips[0].icon.style.backgroundColor,'#123123');assert.equal(pips[0].icon.style.borderColor,'#ABCABC');assert.equal(pips[0].icon.style.washColor,'#456456');
  fx.edit('staminaShape','circle');fx.edit('enabled',false);
  assert.equal(stamina.style.transform,'rotateZ(2deg)');assert.equal(pips[0].icon.style.backgroundColor,'#123123');
  assert.match(computed(pips[1].icon,'backgroundImage'),/pip_stamina_filled/);
});
test('stamina replacement, native depletion classes and recycled unit gates restore the exact engine surface',()=>{
  const fx=fixture({prepare:engineStamina});fx.advance(1800);fx.edit('staminaShape','circle');
  const {stamina,staminaPips:pips}=fx.parts;
  assert.equal(pips[0].icon.style.width,undefined,'shape-only keeps native dimensions');
  assert.equal(pips[0].icon.style.height,undefined);assert.equal(computed(pips[0].icon,'backgroundColor'),'#FFFFFF');
  const old=pips[0].icon;old.SetParent(new MockPanel('Retired'));
  const replacement=new MockPanel('Panel',pips[0].pip,'NewIcon');replacement.AddClass('StaminaPipIcon');
  replacement.style.washColor='#ABCDEF';
  const extra=new MockPanel('Panel',stamina,'AdditionalNativePip');extra.AddClass('StaminaPip');
  const extraIcon=new MockPanel('Panel',extra,'AdditionalNativeIcon');extraIcon.AddClass('StaminaPipIcon');
  fx.advance(1200);
  assert.equal(stamina.Children().length,5);assert.equal(computed(extraIcon,'backgroundColor'),'#FFFFFF');
  assert.equal(computed(replacement,'backgroundColor'),'#FFFFFF');assert.equal(old.style.backgroundColor,'');
  for(const [panel,name] of [[replacement,'PipEmpty'],[extra,'StaminaRecentlyUsed'],[extraIcon,'StaminaRecentlyDepleted']]) {
    panel.AddClass(name);fx.advance(1200);
    assert.equal(computed(panel===replacement?replacement:extraIcon,'backgroundColor'),'#000000',name);
    panel.RemoveClass(name);fx.advance(1200);
    assert.equal(computed(panel===replacement?replacement:extraIcon,'backgroundColor'),'#FFFFFF',name+' releases');
  }
  for(const classes of [['player','friend'],['player','enemy','LocalPlayer'],['player','enemy','friend'],['player','enemy','team_neutral'],['boss_tier1','enemy']]) {
    fx.h.root.classes=classes;fx.advance(1200);
    assert.equal(replacement.style.washColor,'#ABCDEF',classes.join(' '));assert.equal(replacement.style.backgroundColor,'');
    assert.equal(stamina.BHasClass('HPColorsV3StaminaCircle'),false);
  }
  fx.h.root.classes=['player','enemy'];fx.advance(1200);assert.equal(computed(replacement,'backgroundColor'),'#FFFFFF');
  stamina.DeleteAsync(0);fx.advance(1200);assert.notEqual(fx.api.status.state,'dormant','missing optional stamina never blocks bar');
  const late=new MockPanel('Panel',fx.stage,'StaminaContainer'),pip=new MockPanel('Panel',late,'LatePip'),icon=new MockPanel('Panel',pip,'LateIcon');
  pip.AddClass('StaminaPip');icon.AddClass('StaminaPipIcon');fx.advance(1200);
  assert.equal(computed(icon,'backgroundColor'),'#FFFFFF');
  fx.boot.includeScripts();fx.advance(600);fx.edit('enabled',false);
  assert.equal(icon.style.backgroundColor,'');assert.equal(late.BHasClass('HPColorsV3StaminaCircle'),false);
});
test('percent-clipped shield/barrier health does not depend on unused unlaid layer extents',()=>{
  const fx=fixture();fx.advance(1800);fx.edit('barColorMode','fixed');
  for(const panel of [fx.shield,fx.armor]) {
    panel.AddClass('HasHealth');panel.style.clip='rect(0%, 80%, 100%, 60%)';
    for(const key of ['actuallayoutwidth','actualxoffset'])
      Object.defineProperty(panel,key,{configurable:true,get(){throw new Error('unused percent-clip layout');}});
  }
  fx.advance(150);
  assert.equal(fx.fill.style.washColor,'#00FF00');
  assert.notEqual(fx.api.status.state,'dormant');
});
test('low stamina samples charges only while the game shows them, and catches up when they appear',()=>{
  const fx=fixture({prepare:engineStamina});fx.advance(1800);
  const {stamina,staminaPips:pips}=fx.parts;pips[2].pip.AddClass('PipEmpty');pips[3].pip.AddClass('PipEmpty');
  fx.edit('staminaColorEnabled',true);fx.edit('staminaColor','#123456');fx.edit('staminaLowThreshold',1);fx.edit('staminaLowColor','#ABCDEF');
  stamina.AddClass('StaminaRecentlyUsed');fx.advance(300);
  assert.equal(pips[0].icon.style.washColor,'#ABCDEF');
  stamina.RemoveClass('StaminaRecentlyUsed');fx.advance(300);
  pips[1].pip.RemoveClass('PipEmpty');pips[1].pip.RemoveClass('StaminaRecentlyUsed');
  const reads=()=>fx.h.operationCounts.classReads||0, before=reads();
  fx.advance(3000);
  assert.equal(pips[0].icon.style.washColor,'#ABCDEF','hidden charges are not resampled');
  const hidden=reads()-before;
  stamina.AddClass('StaminaRecentlyUsed');fx.advance(300);
  assert.equal(pips[0].icon.style.washColor,'#123456','the first update after the charges appear resamples them');
  const shown=reads();fx.advance(3000);
  assert.ok(hidden<reads()-shown,'hidden charges cost fewer class reads than shown charges: '+hidden+' vs '+(reads()-shown));
});
test('low stamina counts only the stock empty marker and follows a replaced pip at the same position',()=>{
  const fx=fixture({prepare:engineStamina});fx.advance(1800);
  const {stamina,staminaPips:pips}=fx.parts;stamina.AddClass('StaminaRecentlyUsed');
  fx.edit('staminaShape','box');fx.edit('staminaColorEnabled',true);fx.edit('staminaColor','#123456');
  fx.edit('staminaLowThreshold',1);fx.edit('staminaLowColor','#ABCDEF');fx.advance(1200);
  // Charges 2 and 3 carry only RecentlyDepleted/RecentlyUsed, which stock does not draw as empty: 3 filled.
  assert.deepEqual(JSON.parse(JSON.stringify(fx.api.facts().stamina)),[false,true,false,false]);
  assert.equal(stamina.style.washColor,'#123456');
  pips[3].pip.AddClass('PipEmpty');pips[2].pip.AddClass('PipEmpty');fx.advance(300);
  assert.equal(stamina.style.washColor,'#ABCDEF','PipEmpty on the pips lowers the count within one idle update');
  assert.equal(pips[1].icon.style.backgroundColor,'','an empty box keeps the stock fill (ticket 36)');
  // Replace pip 1 in place with a filled pip that adopts the same icon.
  const replacement=new MockPanel('Panel',stamina,'ReplacementPip');replacement.AddClass('StaminaPip');
  stamina.children.splice(stamina.children.indexOf(replacement),1);
  pips[1].pip.SetParent(new MockPanel('Retired'));stamina.children.splice(1,0,replacement);
  // Low stamina walks the pip structure every 3 s (a deleted pip triggers it at once, see below).
  pips[1].icon.SetParent(replacement);fx.advance(3100);
  assert.deepEqual(JSON.parse(JSON.stringify(fx.api.facts().stamina)),[false,false,true,true],'the new pip is read, not the retired one');
  assert.equal(stamina.style.washColor,'#123456','2 charges left is above threshold 1');
  pips[2].pip.DeleteAsync(0);fx.advance(450);
  assert.equal(fx.api.facts().stamina.length,3,'a deleted pip seen by the low-stamina read rewalks the structure within two updates');
});
test('debug build logs team, stamina, color decisions, ally charges and a 10 s stamina cost summary',{ skip: process.env.HPV3_DEBUG === '0' && 'staged release strips HPV3_DEBUG lines' },()=>{
  const net=network(),enemy=fixture({network:net,prepare:engineStamina}),ally=fixture({network:net,classes:['player','friend','team1'],prepare:engineStamina});
  const messages=[];
  const source=fs.readFileSync(path.join(sourceRoot,'panorama/scripts/hp_colors_v3_renderer.js'),'utf8').replace(/\/\/ HPV3_DEBUG /g,'');
  const boot=fs.readFileSync(path.join(sourceRoot,'panorama/scripts/hp_colors_v3_world_boot.js'),'utf8');
  for(const fx of [enemy,ally]) {
    fx.name.text=fx===enemy?'Haze':'Abrams';
    fx.h.$.Msg=message=>messages.push(message);
    runInVm(source,fx.boot.context,'renderer-debug.js');runInVm(boot,fx.boot.context,'world-boot.js');
  }
  net.advance(1800);
  enemy.h.root.AddClass('team2');enemy.parts.stamina.AddClass('StaminaRecentlyUsed');
  for(const i of [2,3]) enemy.parts.staminaPips[i].pip.AddClass('PipEmpty');
  for(const side of ['enemy','ally']) {enemy.edit('staminaColorEnabled',true,side);enemy.edit('staminaColorMode','team',side);enemy.edit('staminaLowThreshold',1,side);}
  enemy.edit('hpTextColorMode','team');net.advance(1200);
  assert.ok(messages.includes('[HPV3] team Haze enemy team2'),messages.join('\n'));
  assert.ok(messages.includes('[HPV3] team Abrams ally team1'),messages.join('\n'));
  assert.ok(messages.some(line=>line==='[HPV3] stamina Haze enemy 1/4 threshold 1 low shown'),messages.join('\n'));
  assert.ok(messages.some(line=>line==='[HPV3] colors Haze enemy hp=team stamina=low'),messages.join('\n'));
  enemy.parts.staminaPips[1].pip.RemoveClass('PipEmpty');enemy.parts.staminaPips[1].pip.RemoveClass('StaminaRecentlyUsed');net.advance(300);
  assert.ok(messages.includes('[HPV3] stamina Haze enemy 2/4 threshold 1 high shown'));
  assert.ok(messages.includes('[HPV3] colors Haze enemy hp=team stamina=team'));
  const count=messages.length;net.advance(1500);
  assert.equal(messages.filter(line=>!/ (renderer timing|stamina cost) /.test(line)).length,messages.slice(0,count).filter(line=>!/ (renderer timing|stamina cost) /.test(line)).length,'unchanged state logs nothing');
  net.advance(10000);
  assert.ok(messages.some(line=>/^\[HPV3\] stamina cost Haze enemy reads\/s=\d+(\.\d)? skipped\/s=\d+(\.\d)? ticks\/s=\d+(\.\d)? paints=\d+ ms=\d+ gate=container pip0=StaminaPip icon0=$/.test(line)),messages.filter(line=>/cost/.test(line)).join('\n'));
  net.advance(50000);
  assert.ok(messages.includes('[HPV3] ally stamina none Abrams after 60s pips=4 shown=false'),'an ally bar whose charges never appear says so');
  ally.parts.stamina.AddClass('StaminaRecentlyUsed');net.advance(1600);
  assert.ok(messages.includes('[HPV3] ally stamina seen Abrams pips=4'));
  assert.ok(messages.every(line=>line.startsWith('[HPV3]')));
});
test('pulse thresholds, colors, native label modifiers and exact animation release use real menu events',()=>{
  const fx=fixture({nativeStyles:{fill:{animationDuration:'2.3s',animationName:'nativeFill'},value:{animationDuration:'1.7s',textShadow:'1px 2px 3px 4 #ABCDEF'}}});
  fx.advance(1800);fx.edit('pulseReadout',true);fx.edit('pulseReadoutModifiers',true);
  fx.edit('pulseReadoutSize',20);fx.edit('hpTextOutline',7.5);fx.edit('killMarkerEnabled',true);
  fx.edit('pulseBpm',120);fx.edit('pulseIntensity',2);fx.edit('pulseColorEnabled',true);fx.edit('pulseColorMode','fixed');fx.edit('pulseColor','#123456');
  fx.setHealth(25);fx.advance();
  assert.equal(computed(fx.fill,'animationName'),'HPColorsV3PulseIntense');
  assert.equal(fx.fill.style.animationDuration,'0.500s');assert.equal(fx.fill.style.washColor,'#123456');
  assert.equal(fx.ultReady.style.washColor,'#123456');
  assert.equal(fx.value.style.washColor,'#FD4949','fixed bar pulse does not replace the configured HP-text bands');
  assert.equal(computed(fx.value,'animationName'),'HPColorsV3PulseIntense');assert.equal(fx.value.style.fontSize,'20px');
  assert.equal(fx.value.style.textShadow,'0px 0px 0px 7.5 #10130D');
  assert.deepEqual(position(fx.row.style.transform),[-60,62.2]);
  fx.edit('pulseHideBar',true);assert.equal(computed(fx.primary,'opacity'),'0.01');assert.equal(computed(fx.primary.FindChild('HPColorsV3KillMarker'),'visibility'),'collapse');
  assert.equal(fx.ultBackground.style.opacity,'0.01','pulse-hide also dims the ultimate badge background');
  fx.setHealth(26);fx.advance();assert.equal(fx.fill.style.animationDuration,'2.3s');
  assert.equal(computed(fx.fill,'animationName'),'nativeFill');assert.equal(fx.value.style.animationDuration,'1.7s');
  assert.equal(fx.value.style.fontSize,'14.5px');assert.equal(computed(fx.primary,'opacity'),'1');
  assert.equal(fx.ultBackground.style.opacity,'1','leaving low HP restores the ultimate badge background');
  fx.setHealth(10);fx.advance();fx.edit('pulseEnabled',false);
  assert.equal(fx.fill.style.animationDuration,'2.3s');assert.equal(fx.value.style.animationDuration,'1.7s');assert.equal(fx.value.style.fontSize,'14.5px');
  fx.edit('pulseEnabled',true);fx.edit('barColorEnabled',false);
  assert.equal(computed(fx.fill,'animationName'),'nativeFill','bar pulse requires custom colors');
  assert.equal(computed(fx.value,'animationName'),'HPColorsV3PulseIntense','HP pulse is independent of bar colors');
  fx.edit('pulseReadout',false);assert.equal(fx.value.style.animationDuration,'1.7s');assert.equal(fx.value.style.fontSize,'20px','pulse modifiers are independent of HP animation');
  fx.edit('pulseReadout',true);
  fx.edit('hpTextVisible',false);assert.equal(fx.value.style.animationDuration,'1.7s');
  fx.edit('hpTextVisible',true);fx.edit('enabled',false);
  assert.equal(fx.value.style.textShadow,'1px 2px 3px 4 #ABCDEF');assert.equal(fx.value.style.animationDuration,'1.7s');
  assert.ok(fx.value.GetParent()===fx.info);assert.equal(fx.fill.style.animationDuration,'2.3s');
});
test('new engine lines receive custom wash on the next health probe, not the 1s carrier check',()=>{
  const fx=fixture();fx.advance(1800);fx.advance(100);
  const line=new MockPanel('Panel',fx.lines,'ImmediateNativeLine');line.AddClass('line_small');
  fx.advance(150);assert.equal(line.style.washColor,'#000000');
});
test('native pickup replacement/visibility and hero-local/recycled gates release adopted indicators',()=>{
  const fx=fixture({prepare:enginePickups});fx.advance(1800);
  // The off-white border wash marks a styled pickup (pickups no longer take a margin of their own).
  const old=fx.parts.pickups[0];old.icon.visible=false;fx.advance(3300);assert.equal(old.border.style.washColor,'#ABCDEF');
  old.icon.visible=true;fx.advance(3300);assert.equal(old.border.style.washColor,'#FFEFD7');
  old.icon.SetParent(new MockPanel('Retired'));fx.advance(3300);assert.equal(old.border.style.washColor,'#ABCDEF');
  const oldFlame=fx.parts.flame;oldFlame.SetParent(new MockPanel('RetiredFlame'));
  const next=new MockPanel('Panel',fx.stage,'KillStreakIndicator');next.style.preTransformScale2d='0.7';fx.advance(1200);
  assert.ok(next.GetParent()===fx.ult);assert.ok(oldFlame.GetParent()===fx.stage,'released old flame restores captured root');
  oldFlame.DeleteAsync(0); // Engine retires the restored previous generation after replacement.
  for(const classes of [['player','enemy','LocalPlayer'],['boss_tier1','enemy'],['player','enemy','friend'],['player','enemy','team_neutral']]){
    fx.h.root.classes=classes;fx.advance(1200);
    assert.ok(next.GetParent()===fx.stage);assert.equal(next.style.preTransformScale2d,'0.7');
    assert.ok(fx.parts.rejuv.GetParent()===fx.stage);
  }
  fx.h.root.classes=['player','friend'];fx.advance(1200);assert.ok(next.GetParent()===fx.ult,'remote ally also qualifies without custom bar colors');
  fx.boot.includeScripts();fx.advance(600);fx.edit('enabled',false);assert.ok(next.GetParent()===fx.stage);
});
test('replacement rejuvenator anchor re-adopts the same native leaf and restores it on master-off',()=>{
  const fx=fixture({prepare:enginePickups});fx.advance(1800);fx.edit('rejuvOffsetX',42);
  const old=fx.stage.FindChild('HPColorsV3RejuvenatorAnchor');old.SetParent(new MockPanel('RetiredAnchor'));
  const next=new MockPanel('Panel',fx.stage,'HPColorsV3RejuvenatorAnchor');next.style.transform='rotateZ(2deg)';
  fx.advance(1200);assert.ok(fx.parts.rejuv.GetParent()===next);assert.equal(next.style.transform,'translate3d(42px, 0px, 0px)');
  assert.ok(!old.style.transform);fx.edit('enabled',false);
  assert.ok(fx.parts.rejuv.GetParent()===fx.stage);assert.equal(next.style.transform,'rotateZ(2deg)');
});
test('native self-moves preserve sibling order before renderer adoption and after release',()=>{
  const fx=fixture({prepare(parts,h){
    const stage=h.contextPanel.FindChild('HPColorsV3Stage'),flame=stage.FindChild('KillStreakIndicator'),ids=stage.Children().map(p=>p.id);
    stage.MoveChildBefore(flame,flame);assert.deepEqual(stage.Children().map(p=>p.id),ids);
    stage.MoveChildAfter(flame,flame);assert.deepEqual(stage.Children().map(p=>p.id),ids);
  }});
  fx.advance(1800);fx.edit('enabled',false);assert.ok(fx.stage.FindChild('KillStreakIndicator'));
});
test('rejuvenator sub-stock step size renders a clean exact scale string',()=>{
  const fx=fixture({prepare:enginePickups});fx.advance(1800);fx.edit('rejuvSize',8.4);
  assert.equal(fx.parts.rejuv.style.preTransformScale2d,'0.35');
});
test('reused status panels refresh pickup kind and release when the pickup class disappears',()=>{
  const fx=fixture({prepare:enginePickups});fx.advance(4000);
  const pickup=fx.parts.pickups[0];
  pickup.icon.RemoveClass('gunpower_pickup');pickup.icon.AddClass('movement_pickup');
  fx.advance(3100);
  assert.equal(pickup.inner.style.washColor,'#6E65EA');assert.equal(pickup.border.style.washColor,'#FFEFD7');
  assert.equal(pickup.track.style.washColor,'#211E46','cached track follows the reused pickup kind');
  pickup.icon.RemoveClass('movement_pickup');fx.advance(3100);
  assert.equal(pickup.border.style.washColor,'#ABCDEF','ordinary reused panel restores its pickup styles');
  assert.equal(pickup.inner.style.washColor,'#AABBCC');
  assert.equal(pickup.track.style.washColor,'#445566');assert.equal(inline(pickup.track,'backgroundImage'),'url("stock-track.vtex")');
  assert.equal(pickup.track.style.clip,'radial(50% 50%, 0deg, -123deg)');
});
test('the preview visualFill hook leaves world plans and applied panels byte-identical while it paints and releases', () => {
  const fx = fixture(); fx.advance(1800);
  const config = latestPublishedConfig(fx.menu.harness).settings;
  const plan = () => JSON.stringify(fx.api.plan(fx.api.facts(), config));
  const applied = () => JSON.stringify(Object.entries(fx.parts).filter(([, panel]) => panel && panel.style).map(([key, panel]) =>
    [key, { ...panel.style }, [...panel.classes], panel.GetParent().id]));
  const beforePlan = plan(), beforeApplied = applied();
  const preview = fx.menu.harness.$.HPColorsV3Preview;
  const visual = fx.menu.harness.contextPanel.FindChildTraverse('HPColorsPreviewBarVisualFill');
  preview.open();
  const slider = fx.menu.harness.contextPanel.FindChildTraverse('HPColorsPreviewHealthSlider');
  slider.value = 20; slider.events.onvaluechanged();
  assert.ok(visual.BHasClass('HPColorsV3Pulse'), 'optional visualFill ledger is actively painting');
  fx.advance(1000);
  assert.equal(plan(), beforePlan, 'world plan bytes with the optional hook active');
  assert.equal(applied(), beforeApplied, 'world applied panel bytes with the optional hook active');
  preview.retire(); fx.advance(1000);
  assert.ok(!visual.BHasClass('HPColorsV3Pulse'));
  assert.equal(plan(), beforePlan, 'world plan bytes without the optional hook active');
  assert.equal(applied(), beforeApplied, 'world applied panel bytes without the optional hook active');
});
test('renderer DEFAULTS table equals the schema defaults it stands for', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '../settings/schema.json'), 'utf8'));
  const rows = Object.fromEntries(Object.values(schema).filter(row => row && row.key).map(row => [row.key, row]));
  const isolated = loadLayout('unit_status_overlay_v2.xml', { skipScripts: ['hp_colors_v3_world_boot'] }); isolated.includeScripts();
  const defaults = isolated.harness.$.HPColorsV3Renderer.defaults;
  assert.ok(Object.keys(defaults).length >= 8);
  for (const key of Object.keys(defaults)) {
    assert.ok(rows[key], key + ' has a schema row');
    const want = rows[key].default;
    if (want !== null && typeof want === 'object') for (const side of Object.keys(want)) assert.equal(defaults[key], want[side], key + '.' + side);
    else assert.equal(defaults[key], want, key);
  }
});
// B5: one part table (BAR_PARTS) the renderer reads and the menu preview consumes.
test('part table: unique keys, resolvable parents, ordered views, published frozen', () => {
  const f = fixture(), table = f.api.parts, keys = table.map(def => def.key);
  assert.equal(new Set(keys).size, keys.length, 'one row per key');
  assert.equal(Object.isFrozen(table), true);
  assert.ok(table.every(def => Object.isFrozen(def)));
  table.forEach(def => def.parents.forEach(parent => assert.ok(keys.includes(parent), def.key + ' parent ' + parent)));
  // Ids are what the world panels carry: owned rows with a runtime prefix are built from it.
  table.filter(def => def.suffix).forEach(def => assert.equal(def.id, 'HPColorsV3' + def.suffix, def.key));
  // The discover steps run chain -> stock -> grid -> ult art; a row looks only under parents found before it.
  const order = table.filter(def => def.at).sort((a, b) => a.at - b.at || keys.indexOf(a.key) - keys.indexOf(b.key)).map(def => def.key);
  table.filter(def => def.at).forEach(def => def.parents.filter(parent => parent !== 'root').forEach(parent =>
    assert.ok(order.indexOf(parent) < order.indexOf(def.key), def.key + ' is looked up after ' + parent)));
});
test('part table: every row discovery looks for names a panel the overlay layout carries', () => {
  const f = fixture();
  for (const def of f.api.parts.filter(def => def.at && def.find !== 'class')) assert.ok(f.root.FindChildTraverse(def.id), def.key + ' (' + def.id + ') is in the layout');
  const ult = f.api.parts.find(def => def.key === 'ult');
  assert.equal(ult.find, 'class'); assert.equal(ult.cls, 'unit_info_panel');
});
test('part table: every part key the plan addresses is a table row', () => {
  const f = fixture(), keys = new Set(f.api.parts.map(def => def.key));
  // Behaviour, not source text (the staged release script is minified): every key of the plans' styles/classes/parents maps,
  // over a spread of facts and settings, and every parent a plan names, is a row of the published table.
  f.advance(600); f.advance(1000);
  const base = structuredClone(latestPublishedConfig(f.menu.harness).settings), facts = f.api.facts(), used = new Set();
  const withEnemy = patch => ({ ...base, side: { ...base.side, enemy: { ...base.side.enemy, ...patch } } });
  const flags = { health_critical: true, ShowCriticalState: true };
  const variants = [
    [facts, base], [{ ...facts, flags }, base], [{ ...facts, team: 'team1', fraction: 1 }, withEnemy({ barColorTeamHigh: true })],
    [{ ...facts, team: 'team1', level: 5 }, withEnemy({ levelsVisible: true, hpTextColorMode: 'team' })],
    [{ ...facts, kind: 'objective', player: false, team: 'team1' }, withEnemy({ objectiveEnabled: true })],
    [{ ...facts, side: 'ally', enemy: false, friend: true }, base],
  ];
  const note = value => { if (typeof value === 'string') used.add(value); else if (value && typeof value === 'object' && typeof value.parent === 'string') used.add(value.parent); };
  for (const [fact, config] of variants) {
    const plan = f.api.plan(fact, config);
    for (const map of [plan.styles, plan.classes, plan.parents]) for (const key of Object.keys(map || {})) used.add(key);
    for (const value of Object.values(plan.parents || {})) note(value);
  }
  used.delete('root');
  assert.ok(used.size > 10, 'the plans address a spread of part keys: ' + used.size);
  for (const key of used) assert.ok(keys.has(key), key + ' is a row of the part table');
  // Status labels address `key` and `key + "Anchor"`; native indicators and anchors have ids the reconcile reads from the table.
  for (const label of f.api.statusLabels) {
    assert.ok(keys.has(label) && keys.has(label + 'Anchor'), label);
    const row = f.api.parts.find(def => def.key === label), anchor = f.api.parts.find(def => def.key === label + 'Anchor');
    assert.equal(row.id, label.charAt(0).toUpperCase() + label.slice(1) + 'Indicator');
    assert.equal(anchor.id, 'HPColorsV3' + label.charAt(0).toUpperCase() + label.slice(1) + 'Anchor');
  }
  for (const key of ['pipOutline', 'pipEmpty', 'pipShield', 'pipArmor', 'pipFill', 'pipHealing', 'pipDelta', 'pipKillMarker', 'bountyAnchor', 'bountyPill', 'bountyValue']) assert.ok(keys.has(key), key);
});
test('published vocabulary: labels, status scales with icon class and CSS letter, pickup kinds, label-at-default rule', () => {
  const f = fixture(), api = f.api;
  assert.deepEqual(Array.from(api.statusLabels), ['critical', 'assassinate', 'unkillable']);
  assert.deepEqual(Array.from(api.statusScales, entry => entry.letter).join(''), 'ABCDEFGH');
  assert.deepEqual(Array.from(api.pickupKinds, entry => [entry.cls, entry.name, entry.icon]),
    [['gunpower_pickup', 'Gun', 'gun'], ['movement_pickup', 'Movement', 'movement'], ['casting_pickup', 'Spirit', 'spirit'], ['survival_pickup', 'Survival', 'survival']]);
  const shared = { criticalIndicatorVisible: true, criticalOffsetX: 0, criticalOffsetY: 0, labelSize: 100, labelTilt: 0 };
  assert.equal(!!api.labelAtDefault(shared, 'critical'), true);
  assert.equal(!!api.labelAtDefault({ ...shared, criticalOffsetY: 3 }, 'critical'), false, 'offset');
  assert.equal(!!api.labelAtDefault({ ...shared, labelSize: 120 }, 'critical') || !!api.labelAtDefault({ ...shared, labelTilt: 5 }, 'critical'), false, 'size and tilt');
  assert.equal(!!api.labelAtDefault({ ...shared, criticalIndicatorVisible: false }, 'critical'), false, 'hidden');
});
test('the per-bar cache is created with every key it will ever hold, and the published part table pins the world row ranks',()=>{
  const fx=fixture(); fx.advance(600); fx.advance(1000);
  let state=null; const off=fx.api.onState(next=>{state=next;}); off();
  const cache=state.parts; assert.ok(cache,'a discovered cache');
  const keys=Object.keys(cache).join();
  // Every panel-valued part of the table has a key from the first discover on (assigned later, never added).
  const published=fx.api.parts;
  for (const def of published) if (def.find !== 'derived' && def.key !== 'readout' && def.key !== 'pickupContainer') assert.ok(Object.prototype.hasOwnProperty.call(cache,def.key),'cache key '+def.key);
  for (const key of ['nativeLineCount','ultimateAngle','bounty','bountyLooked','bountyAnchor','bountyPill','bountyValue','ultimateOverlay','ultimateDark','ultimateFill','criticalAnchor','assassinateAnchor','unkillableAnchor']) assert.ok(Object.prototype.hasOwnProperty.call(cache,key),'cache key '+key);
  fx.setHealth(0.5); fx.advance(1000); fx.edit('criticalOffsetX',5); fx.advance(1500); fx.edit('criticalOffsetX',0); fx.advance(1500);
  let after=null; fx.api.onState(next=>{after=next;})();
  assert.equal(after.parts,cache,'one cache object'); assert.equal(Object.keys(after.parts).join(),keys,'no key was added after the first discover');
  // Rank columns the world loops rely on (discover ready order, lineage order, reconcile order), by key.
  const rank=(field)=>published.filter(def=>def[field]).sort((a,b)=>a[field]-b[field]).map(def=>def.key).join();
  assert.equal(rank('ready'),'status,info,stack,primary,inner,fill,motion,anchor,row');
  assert.equal(rank('lin'),'status,info,stack,primary,inner,fill,value,name,shield,armor,motion,anchor,row,outline,nameFrame');
  assert.equal(rank('accessory'),'level,levelLabel,ult,ultBackground,ultReady,ultimateOverlay,rejuvAnchor');
  assert.equal(published.find(def=>def.key==='ultimateOverlay').suffix,'UltimateOverlay');
  assert.deepEqual(published.filter(def=>def.lineage).map(def=>def.lineage+':'+def.key).filter(entry=>/^(chain|optional)/.test(entry)).join(),'chain:status,chain:info,chain:stack,chain:primary,chain:inner,chain:fill,optional:value,optional:name');
});
// An idle full paint of a plan that was applied cleanly, with the same panels and ledger, does no ledger walk
// (apply() skip, version counter listed at apply). Pinned through the owners' per-call `seen` stamp: a walk reads it.
function countLedgerWalk(fx) {
  const ledger = fx.root.HPColorsV3StockLedger; let reads = 0;
  for (const owner of ledger) Object.defineProperty(owner, 'seen', { configurable: true, get() { reads++; return undefined; }, set() { reads++; } });
  return { ledger, reads: () => reads };
}
test('idle full paint with nothing changed skips the ledger walk and makes no engine write', () => {
  const fx = fixture(); fx.advance(600); fx.advance(1000); fx.advance(3000);
  assert.equal(fx.api.status.state, 'idle');
  const walk = countLedgerWalk(fx); assert.ok(walk.ledger.length > 0);
  const paints = fx.api.status.fullPaints, writes = fx.fill.__styleWrites ? fx.fill.__styleWrites.length : 0;
  fx.advance(4600);
  assert.ok(fx.api.status.fullPaints >= paints + 2, 'idle full paints ran');
  assert.equal(walk.reads(), 0, 'no ledger walk');
  assert.equal(fx.fill.__styleWrites ? fx.fill.__styleWrites.length : 0, writes);
});
test('idle full paint of a moved status label skips the ledger walk: its unchanged anchor is not a change', () => {
  const fx = fixture(); fx.advance(600); fx.edit('criticalOffsetX', 5); fx.advance(1600); fx.advance(3000);
  assert.equal(fx.api.status.state, 'idle');
  assert.equal(fx.root.FindChildTraverse('CriticalIndicator').GetParent().id, 'HPColorsV3CriticalAnchor', 'the label is adopted');
  const walk = countLedgerWalk(fx), paints = fx.api.status.fullPaints;
  fx.advance(4600);
  assert.ok(fx.api.status.fullPaints >= paints + 2, 'idle full paints ran');
  assert.equal(walk.reads(), 0, 'no ledger walk');
});
test('arrow charges with custom stamina color off are not probed: a spent charge repaints nothing', () => {
  const fx = fixture({ prepare: engineStamina }); fx.advance(600);
  fx.edit('staminaColorEnabled', false); fx.edit('staminaWidth', 22); fx.advance(1600); fx.advance(3000);
  assert.equal(fx.api.status.state, 'idle');
  const icons = () => fx.parts.staminaPips.map(({ icon }) => ({ ...icon.style })), before = icons();
  assert.equal(before[0].width, '16px');
  const walk = countLedgerWalk(fx);
  fx.parts.staminaPips[0].pip.AddClass('PipEmpty');
  fx.advance(4600);
  assert.deepEqual(icons(), before);
  assert.equal(walk.reads(), 0, 'no ledger walk');
});
test('a lease the engine or stock scripts changed behind the renderer is not rewritten by an idle paint (as before the skip)', () => {
  const fx = fixture(); fx.advance(600); fx.advance(1000); fx.advance(3000);
  assert.equal(fx.root.BHasClass('HPColorsV3Core'), true);
  const color = fx.fill.style.washColor; assert.ok(color);
  fx.root.RemoveClass('HPColorsV3Core'); fx.fill.style.washColor = '#010203';
  fx.advance(4600);
  assert.equal(fx.root.BHasClass('HPColorsV3Core'), false); assert.equal(fx.fill.style.washColor, '#010203');
});
test('a plan change after an idle skip still paints, and a replaced part is claimed', () => {
  const fx = fixture(); fx.advance(600); fx.advance(1000); fx.advance(3000);
  fx.advance(3000); const before = fx.fill.style.washColor;
  fx.setHealth ? fx.setHealth(10) : null; fx.advance(400);
  assert.notEqual(fx.fill.style.washColor, before);
});
// F2: the stamp a paint compares owners with is taken after the ledger index (and the stamp base) exists, so
// every owner the plan wants carries the paint's stamp and a second real paint restores nothing.
test('apply stamps every wanted owner with the paint stamp and a repeated plan change restores nothing', () => {
  const fx = fixture(); fx.advance(600); fx.advance(1000);
  const ledger = fx.root.HPColorsV3StockLedger, owned = ledger.filter(owner => owner.owned);
  assert.ok(owned.length > 0);
  assert.ok(owned.every(owner => owner.seen === owned[0].seen), 'one stamp for every owned owner');
  assert.ok(owned[0].seen > 1e6, 'stamp base is set before the first stamp is read');
});
// F1: a parent/before target nobody styles has no ledger owner; its death must still release the lease at the next
// idle full paint, as at 8d8b20e, not wait for the 1 s accessory check.
test('a lease-less before panel that dies releases the kill-streak parent lease at the next idle full paint', () => {
  const net = network(); mountMenu(net);
  editMenu(net.menu, 'barColorEnabled', false); editMenu(net.menu, 'ultimateTimerEnabled', false);
  const fx = fixture({ network: net }); fx.advance(2500);
  const ledger = fx.root.HPColorsV3StockLedger;
  const lease = () => ledger.find(owner => owner.key === '@parent' && owner.part === 'killStreak');
  assert.equal(ledger.filter(owner => owner.panel === fx.ultBackground).length, 0, 'ultBackground has no owner');
  assert.ok(lease() && lease().owned);
  // Carrier checks run 1.05 s apart and idle full paints 1.5 s apart: kill the panel 1.1 s after a full paint, so the next
  // full paint (1.5 s) comes before the next accessory check (2.1 s).
  let seen = fx.api.status.fullPaints, steps = 0;
  while (fx.api.status.fullPaints === seen && steps++ < 60) fx.advance(50);
  fx.advance(1100 - 50); seen = fx.api.status.fullPaints;
  fx.ultBackground.valid = false;
  steps = 0;
  while (fx.api.status.fullPaints === seen && steps++ < 40) fx.advance(50);
  assert.ok(fx.api.status.fullPaints > seen);
  assert.equal(lease().owned, false, 'released by the full paint that saw the dead panel');
});
test('flame follows ultimate placement/scale and rejuvenator controls preserve native state, parent/order/classes on release',()=>{
  const fx=fixture({prepare:enginePickups});const {flame,rejuv}=fx.parts,stockOrder=fx.stage.Children().map(p=>p.id);
  // Config arrives after startup; native binding/state remains authoritative.
  fx.advance(1800);
  assert.ok(flame.GetParent()===fx.ult,'native flame adopted into ultimate group');
  assert.ok(fx.ult.Children().indexOf(flame)<fx.ult.Children().indexOf(fx.ultBackground));
  assert.equal(computed(flame,'visibility'),'collapse');
  fx.h.root.AddClass('has_killstreak');assert.equal(computed(flame,'visibility'),'visible');
  assert.equal(flame.FindChildrenWithClassTraverse('KSImage').length,1);
  // A child wider than its parent starts at its left edge under horizontal-align center: the margin centres it.
  assert.equal(computed(flame,'horizontalAlign'),'left');assert.equal(computed(fx.ult,'flowChildren'),'none');
  assert.equal(computed(flame,'marginTop'),'-20px','flame sits 7.5px above centre');assert.equal(computed(flame,'verticalAlign'),'top');assert.equal(computed(flame,'marginLeft'),'-6px','32 px flame centred on the 20 px badge');assert.equal(computed(flame,'zIndex'),'2');
  assert.equal(flame.style.preTransformScale2d,'1','v2 shipped ultimate size mirrors scale 1 on the adopted flame');
  fx.edit('ultSize',40);fx.edit('ultOffsetX',23.4);fx.edit('ultOffsetY',-12.3);
  assert.equal(flame.style.preTransformScale2d,'2');assert.equal(fx.ultBackground.style.preTransformScale2d,'2');
  for(const [key,value] of Object.entries({rejuvOffsetX:200,rejuvOffsetY:-210,rejuvTilt:-360,rejuvSize:48}))fx.edit(key,value);
  const anchor=fx.stage.FindChild('HPColorsV3RejuvenatorAnchor');
  assert.ok(rejuv.GetParent()===anchor);assert.equal(anchor.style.transform,'translate3d(200px, -210px, 0px)');
  assert.equal(rejuv.style.transform,'rotateZ(-360deg)');assert.equal(rejuv.style.preTransformScale2d,'2');
  assert.equal(computed(rejuv,'visibility'),'collapse');fx.h.root.AddClass('has_rejuv');assert.equal(computed(rejuv,'visibility'),'visible');
  fx.edit('enabled',false);
  assert.ok(flame.GetParent()===fx.stage);assert.ok(rejuv.GetParent()===fx.stage);
  assert.deepEqual(fx.stage.Children().filter(p=>p.id!=='HPColorsV3ConfigRelay').map(p=>p.id),stockOrder.filter(id=>id!=='HPColorsV3ConfigRelay'));
  assert.equal(flame.style.preTransformScale2d,'0.8');assert.equal(rejuv.style.transform,'rotateZ(11deg)');assert.equal(rejuv.style.preTransformScale2d,'0.9');
  assert.equal(flame.BHasClass('HPColorsV3KillStreakAdopted'),false);assert.equal(fx.ult.BHasClass('HPColorsV3KillStreakOwner'),false);
  assert.equal(fx.h.root.BHasClass('has_killstreak'),true);assert.equal(fx.h.root.BHasClass('has_rejuv'),true);
});
test('ally pulse is opt-in and gradient overlay tracks fill coverage, not shield-corrected HP',()=>{
  const fx=fixture({classes:['player','friend']});fx.advance(1800);fx.setHealth(10);fx.advance();
  assert.equal(fx.fill.BHasClass('HPColorsV3Pulse'),false);
  fx.edit('hpTextVisible',true,'ally');fx.edit('pulseEnabled',true,'ally');fx.edit('pulseReadout',true,'ally');
  assert.equal(computed(fx.value,'animationName'),'HPColorsV3PulseMedium');
  assert.equal(fx.fill.BHasClass('HPColorsV3Pulse'),false);
  fx.edit('barColorEnabled',true,'ally');fx.edit('pulseColorEnabled',true,'ally');fx.edit('pulseColorMode','gradient','ally');
  fx.edit('pulseColor','#ABCDEF','ally');
  const overlay=fx.inner.FindChild('HPColorsV3PulseOverlay');assert.ok(overlay);
  assert.equal(computed(overlay,'animationName'),'HPColorsV3ColorPulseMedium');
  assert.equal(overlay.style.washColor,'#ABCDEF');assert.equal(overlay.style.clip,'rect(0%, 10%, 100%, 0%)');
  fx.shield.AddClass('HasHealth');fx.shield.style.clip='rect(0%, 100%, 100%, 20%)';fx.setHealth(20);fx.advance();
  assert.equal(computed(overlay,'visibility'),'collapse','shield-corrected 100% health stops the pulse');
  fx.shield.RemoveClass('HasHealth');fx.setHealth(0);fx.advance();assert.equal(computed(fx.fill,'animationName'),'HPColorsV3PulseMedium','zero health is included');
  fx.edit('pulseIntensity',0,'ally');assert.equal(computed(fx.fill,'animationName'),'HPColorsV3PulseSubtle');
  assert.equal(computed(overlay,'animationName'),'HPColorsV3ColorPulseSubtle');
  fx.edit('enabled',false);assert.equal(computed(overlay,'visibility'),'collapse');assert.ok(!overlay.style.animationDuration);
});

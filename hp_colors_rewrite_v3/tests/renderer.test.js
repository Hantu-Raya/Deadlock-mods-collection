'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const crypto = require('node:crypto');
const { MockPanel } = require('./boot-layout');
const { inline } = require('./style-cascade');
const oldGrid = require('./old-grid');
const { COUNTED, fixture, allCoreFeatures, deleteLive, barrierFixture, engineStamina, enginePickups, openUnitGates, engineLines, pipLayer, expectGrid, shakeClasses, plain, toggleBounds } = require('./renderer-fixture');

for (const [scenario,ceiling] of [['active',300],['idle',200],['dormant',30],['released',30],['releasedSplitStock',30],['shieldedActive',300],['pulseActive',300],['pulseIdle',200],['shieldedPulseActive',300],['arrowPulseIdle',200],['shieldedArrowPulseActive',300],['pickupArrowPulseIdle',200],['shieldedPickupArrowPulseActive',300],['ordinaryEffectsPickupArrowPulseIdle',200],['ordinaryEffectsShieldedPickupArrowPulseActive',300],['ultimateOrdinaryEffectsPickupArrowPulseIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseIdle',200],['ultimateChurn12PickupArrowPulseIdle',200],['ultimateChurn24PickupArrowPulseIdle',200],['ultimateManyEffectsPickupArrowPulseIdle',200],['ultimateChurn12ShieldedPickupArrowPulseIdle',200],['ultimateChurn24ShieldedPickupArrowPulseIdle',200],['ultimateManyEffectsShieldedPickupArrowPulseIdle',200],
    // Ticket 19 bar styles (V1 is every scenario above): V2 masks are class-only; OLD adds the line-total probe and box writes.
    ['maskActive',300],['maskIdle',200],['oldActive',300],['oldIdle',200],['shieldedPulseOldActive',300],['pulseOldIdle',200],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldIdle',200],
    // Audit 19: 50 lines (12,500 HP, 125 boxes) and the 128-box cap (12,749 HP) under the full stress fixture.
    ['oldHp12500Active',300],['oldHp12500Idle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12500Active',300],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12500Idle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12749Active',300],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12749Idle',200],
    // Ticket 20: non-default shake strength and all three tilts are a class swap and plan-memoised inline values.
    ['shakeTiltActive',300],['shakeTiltIdle',200],['ultimateChurn12ShieldedPickupArrowPulseShakeTiltIdle',200],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseShakeTiltActive',300],['shakeOffTiltOldActive',300],
    // Ticket 21: non-default outline widths, both alignments and offsets are plan-memoised inline values.
    ['textAlignActive',300],['textAlignIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseTextAlignShakeTiltActive',300],
    ['ultimateChurn12ShieldedPickupArrowPulseTextAlignIdle',200],['textAlignOldActive',300],['textAlignOldIdle',200],
    // Ticket 22: SHOW BOUNDS is one owned root class; the HUD color lives in the menu, not on world bars.
    ['boundsActive',300],['boundsIdle',200],
    // Audit whole 3: hero bars with every unit gate open (NPC tags on a player cannot change ownership).
    // Ticket 28: all three label leases coexist with the expensive active/idle fixtures.
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsActive',300],['ultimateChurn12ShieldedPickupArrowPulseLabelsIdle',200],
    ['ultimateChurn12ShieldedPickupArrowPulseUnitGatesIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseUnitGatesActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseBoundsTextAlignShakeTiltActive',300],['ultimateChurn12ShieldedPickupArrowPulseBoundsIdle',200],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLowStaminaActive',300],['ultimateChurn12ShieldedPickupArrowPulseLowStaminaIdle',200],
    ['ultimateOrdinaryEffectsShieldedPickupPulseLowStaminaActive',300],['ultimateChurn12ShieldedPickupPulseLowStaminaIdle',200],
    ['ultimateChurn12ShieldedPickupArrowPulseLowStaminaHiddenIdle',200],['ultimateChurn12ShieldedPickupPulseLowStaminaHiddenIdle',200],
    // Review: six charges (base 4 plus Superior Stamina), the label leases and the show class on the window root.
    ['ultimateChurn12ShieldedPickupPulseLabelsLowStaminaSixRootIdle',200],['ultimateChurn12ShieldedPickupArrowPulseLabelsLowStaminaSixRootIdle',200],
    ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsLowStaminaSixRootActive',300],
    // Vyper's ten charges: idle reads stretch so the idle ceiling still holds.
    ['ultimateChurn12ShieldedPickupArrowPulseLabelsLowStaminaTenRootIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsLowStaminaTenRootActive',300],
    // Ticket 50: kill bounty snapshots every 2 s with a new value every 4 s (faster than the game moves it).
    ['ultimateChurn12ShieldedPickupArrowPulseBountyIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseBountyActive',300],
    // Ticket 51: HP percent on both sides (one owned label text per percent step; tilt turns the row).
    ['ultimateChurn12ShieldedPickupArrowPulseHpPercentIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseHpPercentTiltActive',300]]) test(scenario+' operation ceiling includes world JSON parses',t => {
  const mode = scenario.startsWith('released') ? 'dormant' : /Idle$/.test(scenario)?'idle': /Active$/.test(scenario)?'active':scenario;
  const hpTotal = /Hp(\d+)/.exec(scenario), total = hpTotal ? Number(hpTotal[1]) : 2000;
  const churn = /Churn(\d+)/.exec(scenario), ordinary = /ManyEffects/.test(scenario) ? 96 : /ordinaryEffects/i.test(scenario) ? 12 : 0;
  let effectContainer;
  const fx=fixture({classes:scenario==='dormant'?['boss_tier1','enemy']:['player','enemy'],prepare(parts) {
    // 2000 HP unless the scenario names a total: the engine positions each line at 250k/total (read only by BAR STYLE OLD).
    for(let i=1;i<=Math.floor(total/250);i++){const line=new MockPanel('Panel',parts.lines,'EngineLine'+i);line.AddClass(i%4?'line_small':'line_large');line.style.position=(250*i/total*100)+'% 0px 0px';}
    engineStamina(parts,{contextPanel:parts.status.GetParent()});
    const charges=/Ten/.test(scenario)?10:/Six/.test(scenario)?6:4;
    for(let i=4;i<charges;i++) {
      const pip=new MockPanel('Panel',parts.stamina,'EngineStamina'+i);pip.AddClass('StaminaPip');
      const icon=new MockPanel('Panel',pip,'EngineStaminaIcon'+i);icon.AddClass('StaminaPipIcon');parts.staminaPips.push({pip,icon});
    }
    if (/pickup/i.test(scenario)) enginePickups(parts,{contextPanel:parts.status.GetParent()});
    if (ordinary || churn) {
      effectContainer=parts.pickups[0].icon.GetParent();
      for(let i=0;i<ordinary;i++) {
        const effect=new MockPanel('Panel',effectContainer,'Ordinary'+i);effect.AddClass('statusEffect');
        const wrapper=new MockPanel('Panel',effect,'OrdinaryContents'+i);
        for(let j=0;j<6;j++)new MockPanel('Panel',wrapper,'OrdinaryArt'+i+'-'+j);
      }
    }
    // Full native availability remains the worst case for customized arrow polling.
    if (scenario === 'idle' || /Idle$/.test(scenario) || /shielded/i.test(scenario)) for(const {pip,icon} of parts.staminaPips)
      for(const name of ['PipEmpty','StaminaRecentlyUsed','StaminaRecentlyDepleted']) {pip.RemoveClass(name);icon.RemoveClass(name);}
  }}); fx.advance(6000);
  allCoreFeatures(fx);fx.edit('lineOpacity',40);fx.edit('killMarkerEnabled',true);
  fx.edit('ultSize',30);fx.edit('ultOffsetX',12);fx.levelLabel.text='19';fx.advance(1100);
  fx.edit('staminaShape','box');fx.edit('staminaColorEnabled',true);fx.edit('staminaWidth',22);fx.edit('staminaOffsetX',12.3);
  if (/arrow/i.test(scenario)) fx.edit('staminaShape','arrow');
  if (/^old|Old/.test(scenario)) fx.edit('barStyle','old');
  if (/^mask/.test(scenario)) fx.edit('barStyle','original');
  if (/ShakeTilt|shakeTilt/.test(scenario)) {fx.edit('damageShakeStrength',7);fx.edit('rejuvTilt',-40);}
  if (/shakeOff/.test(scenario)) fx.edit('damageShakeEnabled',false);
  if (/[Tt]ilt/.test(scenario)) {fx.edit('nameTilt',-12);fx.edit('hpTextTilt',15);fx.edit('hpTextTilt',-9,'ally');}
  if (/[Tt]extAlign/.test(scenario)) for(const [side,align,width] of [['enemy','left',0],['ally','right',10]]) {
    fx.edit('nameAlign',align,side);fx.edit('hpTextAlign',align==='left'?'center':'right',side);fx.edit('nameOutline',width,side);fx.edit('hpTextOutline',10-width,side);
    fx.edit('nameOffsetX',side==='enemy'?14:-9,side);fx.edit('nameOffsetY',-5,side);fx.edit('hpTextOffsetX',-12,side);
  }
  if (/UnitGates/.test(scenario)) openUnitGates(fx);
  if (/HpPercent/.test(scenario)) {fx.edit('hpTextVisible',true,'ally');fx.edit('hpTextFormat','both');fx.edit('hpTextFormat','percent','ally');}
  if (/Bounds/i.test(scenario)) {toggleBounds(fx.menu);fx.edit('hudHealthColorMode','team');fx.edit('hudHealthColor','#123456');}
  if (/Labels/.test(scenario)) for(const key of ['critical','assassinate','unkillable']){
    fx.edit(key+'IndicatorVisible',false);fx.edit(key+'OffsetX',17);fx.edit(key+'OffsetY',-11);
  }
  // Ticket 35: team HP number and team stamina with the low threshold always met (10 >= any count).
  // Shown keeps the game's stamina row visible the whole window (worst case); Hidden leaves it hidden.
  if (/LowStamina/.test(scenario)) {
    if (!/Hidden/.test(scenario)) (/Root/.test(scenario) ? fx.root : fx.parts.stamina).AddClass('StaminaRecentlyUsed');
    fx.h.root.AddClass('team2');fx.edit('hpTextColorMode','team');
    fx.edit('staminaColorMode','team');fx.edit('staminaLowThreshold',10);fx.edit('staminaLowColor','#ABCDEF');
  }
  if (scenario.startsWith('released')) fx.edit('enabled',false);
  if (scenario === 'releasedSplitStock') {
    const higher=new MockPanel('Higher',{classes:['team_neutral','HideName'],operationCounts:fx.h.operationCounts});higher.add(fx.root);
    fx.advance(2600);
  }
  if (/shielded/i.test(scenario)) {
    fx.shield.AddClass('HasHealth'); fx.shield.style.clip = 'rect(0%, 85%, 100%, 80%)';
    fx.armor.AddClass('HasHealth'); fx.armor.style.clip = 'rect(0%, 90%, 100%, 85%)';
  }
  if (/pulse/i.test(scenario)) {
    fx.edit('pulseThreshold',100);fx.edit('pulseColorEnabled',true);fx.edit('pulseReadout',true);
    fx.setHealth(10);
  }
  if (/ultimate/i.test(scenario)) {
    fx.name.text='REMOTE';fx.ultReady.visible=false;
    fx.edit('ultimateTimerColorMode','gradient');
    fx.net.broadcast(JSON.stringify({magic:'HPV3_PICKUP_SCAN_GATE',scan:true,localName:'LOCAL',since:0,at:fx.h.now}));
    fx.net.broadcast(JSON.stringify({magic:'HPV3_ULTIMATE_SNAPSHOT',since:0,at:fx.h.now,players:[['REMOTE',90,2]]}));
  }
  const bountyAt=value=>JSON.stringify({magic:'HPV3_BOUNTY_SNAPSHOT',since:0,at:fx.h.now,players:[['REMOTE',value],['OTHER',600]]});
  if (/Bounty/.test(scenario)) {fx.edit('killBountyEnabled',true);fx.net.broadcast(bountyAt(1460));}
  fx.advance(1000);
  for (const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=0;
  const timerStarted=fx.h.now;
  let injected=0;
  for (let ms=0;ms<10000;ms+=100) {
    if(churn && ms%3000===0) {
      const before={...fx.h.operationCounts};
      for(const panel of [...effectContainer.children]) if(/^Churn/.test(panel.id)) panel.DeleteAsync(0);
      for(let i=0;i<Number(churn[1]);i++) {
        const panel=new MockPanel('Panel',effectContainer,'Churn'+ms+'-'+i);panel.classes=['statusEffect'];
      }
      // Engine fixture mutations are not renderer API calls; measure only its scheduled response.
      for(const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=before[key]||0;
    }
    if (mode==='active') {fx.setHealth(50+(ms/100)%30);injected++;}
    if(/ultimate/i.test(scenario)&&ms%2000===0)
      fx.net.broadcast(JSON.stringify({magic:'HPV3_ULTIMATE_SNAPSHOT',since:0,at:fx.h.now,players:[['REMOTE',92+2*(fx.h.now-timerStarted)/1000,2]]}));
    if(/Bounty/.test(scenario)&&ms%2000===0)fx.net.broadcast(bountyAt(1460+10*Math.floor((fx.h.now-timerStarted)/4000)));
    if(/ultimate/i.test(scenario)&&ms%5000===0)
      fx.net.broadcast(JSON.stringify({magic:'HPV3_PICKUP_SCAN_GATE',scan:true,localName:'LOCAL',since:0,at:fx.h.now}));
    fx.advance(100);
  }
  const operations={...fx.h.operationCounts}; operations.styleWrites-=injected;
  const ops=COUNTED.reduce((sum,key)=>sum+(operations[key]||0),0)/10;
  function observe(panel) { return [panel.id, [...panel.classes].sort(), {...panel.style}, panel.__text, panel.children.map(observe)]; }
  const observedDigest = crypto.createHash('sha256').update(JSON.stringify(observe(fx.root))).digest('hex');
  t.diagnostic(JSON.stringify({scenario,mode,COUNTED:ops,boundaryValidityCallsPerBarSecond:(operations.boundaryValidityCalls||0)/10,validityCallsPerBarSecond:(operations.validityCalls||0)/10,uiScaleReadsPerBarSecond:(operations.uiScaleReads||0)/10,classTraversalNodesPerBarSecond:(operations.classTraversalNodes||0)/10,operations,observedDigest}));
  assert.ok(ops<=ceiling,`${ops} > ${ceiling}`); assert.ok(operations.traversal<=(/pickup/i.test(scenario)?350:180),'bounded topology reconciliation');
  if (mode!=='dormant' && !/^old|Old|^mask|Labels|LowStamina|Bounty|HpPercent/.test(scenario)) assert.ok(ops<=(mode==='idle'?194.3:219.3),'closed unit gates preserve the pre-Units hero polling budget: '+ops);
  // Ticket 50: on top of that budget the bounty may add only its 5 snapshot parses and, per new value, one name read and one label write (0.9/s).
  if (/Bounty/.test(scenario)) assert.ok(ops<=(mode==='idle'?194.3:219.3)+0.9+1e-9,'the bounty adds only its JSON parses and one name read and label write per new value: '+ops);
  // Ticket 51: idle costs nothing; the active sweep (a new health every 100 ms) adds one percent text write per shown step
  // (25 in 10 s) and the percent's copy of the moving gradient color (21): 4.6/s measured, no reads.
  if (/HpPercent/.test(scenario)) {
    assert.ok(ops<=(mode==='idle'?194.3:219.3+4.6)+1e-9,'the HP percent adds only its text and color writes: '+ops);
    assert.equal(fx.row.FindChild('HPColorsV3HPPercent').text.endsWith('%'),true,'HP percent path was exercised');
  }
  if (/LowStaminaHidden/.test(scenario)) assert.ok(ops<=194.3,'hidden low-stamina charges cost no more than the plain idle budget: '+ops);
  if (/LowStamina/.test(scenario)) {
    const icon=fx.parts.staminaPips[0].icon;
    if (/Arrow/.test(scenario)) assert.equal(icon.style.washColor,'#ABCDEF','low stamina path was exercised');
    else assert.equal(fx.parts.stamina.style.washColor,'#ABCDEF','low stamina path was exercised');
    assert.equal(fx.value.style.washColor.toUpperCase(),'#5B79E6','team HP number was exercised');
  }
  if (/^old|Old/.test(scenario)) {assert.equal(fx.root.BHasClass('HPColorsV3BarPips'),true,'OLD boxes were painted throughout');assert.equal(oldGrid.boxes(fx.primary.FindChild('HPColorsV3PipGrid').FindChild('HPColorsV3PipEmpty')).length,Math.ceil(total/100-0.05));
    if (mode==='active') assert.ok(ops<=270,'OLD active keeps 30 ops of margin under 300: '+ops);}
  if (/^mask/.test(scenario)) assert.equal(fx.root.BHasClass('HPColorsV3BarMask'),true);
  if (/shakeOff/.test(scenario)) assert.deepEqual(shakeClasses(fx.root),['HPColorsV3ShakeOff'],'shake off holds its class under OLD');
  if (/Bounds/i.test(scenario)) assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),true,'bounds shown throughout');
  assert.ok((operations.classTraversalNodes||0)/10<=1500,'native class queries walk at most 1500 nodes/bar/s (1256 measured worst case plus 244 headroom)');
  assert.equal(operations.jsonParses,(/ultimate/i.test(scenario)?7:0)+(/Bounty/.test(scenario)?5:0),'only the registered timer hook parses the heartbeat traffic');
  assert.equal(operations.parentWrites,0);assert.equal(operations.classWrites,0);
  // The bounty label is written once per new value (1470, 1480 in the window), never per tick; the HP percent
  // once per shown percent step of the active sweep (25), never while health holds.
  assert.equal(operations.textWrites,/Bounty/.test(scenario)?2:/HpPercent/.test(scenario)&&mode==='active'?25:0);
  if (/HpPercent/.test(scenario)) assert.equal(fx.row.FindChild('HPColorsV3HPPercent').BHasClass('HPColorsV3Pulse'),true,'the percent pulses with the number');
  if (/Bounty/.test(scenario)) {assert.equal(fx.root.BHasClass('HPColorsV3KillBounty'),true,'bounty shown throughout');assert.equal(fx.root.FindChildTraverse('HPColorsV3BountyValue').text,'1,480');}
  if(mode==='dormant')assert.equal(operations.textReads,0);
  else assert.ok(operations.textReads>=9&&operations.textReads<=(/ultimate/i.test(scenario)?30:15)+(/Bounty/.test(scenario)?2:0),'level 1s and independent timer sampling/progress cadence stay bounded');
  assert.equal(fx.api.status.state,mode);
  if (mode==='active') assert.ok(operations.styleWrites>30,'moving health really paints');
  if (mode!=='dormant') assert.ok(/^#/.test(fx.fill.style.washColor));
  if (/pulse/i.test(scenario)) {
    assert.equal(fx.fill.BHasClass('HPColorsV3Pulse'),true,'pulse path was exercised throughout the measured window');
    assert.equal(fx.inner.FindChild('HPColorsV3PulseOverlay').BHasClass('HPColorsV3ColorPulse'),true);
    assert.equal(fx.value.BHasClass('HPColorsV3Pulse'),true);
    if(mode==='idle') {
      if(/ultimate/i.test(scenario))assert.ok(operations.styleWrites<=35,'only bounded 1Hz ultimate clips/colors write during CSS pulse');
      else assert.equal(operations.styleWrites,0,'CSS animation performs no JS frame writes');
    }
  }
});
test('barrier line churn stays inside the active operation ceiling',t=>{
  const {fx,gainBarrier}=barrierFixture(), throws={count:0};
  for(const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=0;
  let injected=0;
  for(let ms=0;ms<10000;ms+=100){
    const before={...fx.h.operationCounts};
    if(ms%2000===0) gainBarrier();
    if(ms%2000===1000) {deleteLive(fx.engineLines.pop(),throws);deleteLive(fx.engineLines.pop(),throws);fx.shield.RemoveClass('HasHealth');}
    // Engine fixture mutations are not renderer API calls; measure only the scheduled response.
    for(const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=before[key]||0;
    fx.setHealth(80+(ms/100)%10);injected++;
    fx.advance(100);
  }
  const operations={...fx.h.operationCounts};operations.styleWrites-=injected;
  const ops=COUNTED.reduce((sum,key)=>sum+(operations[key]||0),0)/10;
  t.diagnostic(JSON.stringify({ops,throws:throws.count}));
  assert.ok(ops<=300,`${ops} > 300`);
  assert.ok(throws.count<=10,'each deleted line is written at most once: '+throws.count);
});
function counted(fx) { return COUNTED.reduce((sum,key)=>sum+(fx.h.operationCounts[key]||0),0)/10; }
test('ticket 19 audit budget: OLD shield totals alternating every second stay inside the active ceiling with margin',t=>{
  const fx=fixture();engineLines(fx,2000);fx.advance(1800);fx.edit('barStyle','old');fx.advance(3000);
  for(const key of Object.keys(fx.h.operationCounts)) fx.h.operationCounts[key]=0;
  for(let ms=0;ms<10000;ms+=100) {
    const saved={...fx.h.operationCounts};
    if(ms%1000===0) {
      const on=(ms/1000)%2===0;engineLines(fx,on?2600:2000);fx.shield.SetHasClass('HasHealth',on);
      fx.shield.style.clip='rect(0%, 100%, 100%, 76.923%)';fx.setHealth(on?38.4615:50);
    }
    Object.assign(fx.h.operationCounts,saved); // Engine fixture mutations are not renderer calls.
    fx.advance(100);
  }
  const ops=counted(fx);t.diagnostic(JSON.stringify({scenario:'oldShieldTotalChurn',ops}));
  assert.ok(ops<=270,'shield total churn '+ops+' > 270');
  expectGrid(fx,2000,'last total');assert.equal(oldGrid.boxes(pipLayer(fx,'Shield')).length,0);
});

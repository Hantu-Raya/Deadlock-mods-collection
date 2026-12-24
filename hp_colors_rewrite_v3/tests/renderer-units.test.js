'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { MockPanel } = require('./boot-layout');
const { computed } = require('./style-cascade');
const { COUNTED, fixture, openUnitGates } = require('./renderer-fixture');

test('audit: global v2 rectangular and unbacked baseline applies to shield and closed unit gates',()=>{
  for(const classes of [['player','enemy'],['boss_tier1','enemy'],['neutral_weak','team_neutral'],['building','friend']]) {
    const fx=fixture({classes});fx.advance(600);fx.edit('enabled',false);
    const shield=fx.stack.FindChild('UnitShieldbar');
    for(const panel of [fx.primary,fx.inner,fx.lines,shield,shield.FindChild('UnitHealthbarInner')])
      assert.equal(computed(panel,'opacityMask'),undefined,classes.join(' ')+' '+panel.id);
    assert.equal(computed(fx.primary,'backgroundColor'),undefined);assert.equal(computed(shield,'backgroundColor'),undefined);
  }
});
// Customized objectives keep the game bar layout; their polling stays under the pre-Units ceilings.
const UNIT_CASES = [
  ['enemy objective', ['boss_tier1','enemy'], 'objectiveEnabled', 'enemy'],
  ['ally objective', ['building','friend'], 'objectiveEnabled', 'ally'],
];
for(const [name,classes,gate,side] of UNIT_CASES)for(const scenario of ['dormant','released','otherGate','otherSide','active','idle','shieldedActive','shieldedIdle'])
  test(`units budget: ${name} ${scenario} stays under the operations and walk ceilings`,t=>{
    const mode=scenario.startsWith('shielded')?scenario.endsWith('Active')?'active':'idle':scenario;
    const fx=fixture({classes,prepare(parts){for(let i=1;i<=8;i++){const line=new MockPanel('Panel',parts.lines,'UnitLine'+i);line.AddClass(i%4?'line_small':'line_large');}}});
    fx.advance(1800);
    if(mode!=='dormant'){fx.edit('hpTextVisible',true,side);fx.edit('lineColorEnabled',true,side);fx.edit(gate,true,side);}
    if(mode==='released')fx.edit(gate,false,side);
    if(mode==='otherGate'){fx.edit(gate,false,side);fx.edit('neutralEnabled',true);}
    if(mode==='otherSide'){fx.edit(gate,false,side);fx.edit(gate,true,side==='enemy'?'ally':'enemy');}
    if(scenario.startsWith('shielded')){
      fx.shield.AddClass('HasHealth');fx.shield.style.clip='rect(0%, 85%, 100%, 80%)';
      fx.armor.AddClass('HasHealth');fx.armor.style.clip='rect(0%, 90%, 100%, 85%)';
    }
    fx.advance(6000);for(const key of Object.keys(fx.h.operationCounts))fx.h.operationCounts[key]=0;
    let injected=0;
    for(let ms=0;ms<10000;ms+=100){if(mode==='active'){fx.setHealth(50+(ms/100)%30);injected++;}fx.advance(100);}
    const operations={...fx.h.operationCounts};operations.styleWrites-=injected;
    const ops=COUNTED.reduce((sum,key)=>sum+(operations[key]||0),0)/10,walked=(operations.classTraversalNodes||0)/10;
    t.diagnostic(JSON.stringify({unit:name,scenario,mode,ops,walked}));
    assert.ok(ops<=(!['active','idle'].includes(mode)?30:mode==='idle'?200:300),`${name} ${mode}: ${ops}`);
    assert.ok(walked<=1500);assert.equal(operations.parentWrites,0);assert.equal(operations.classWrites,0);
    assert.equal(fx.api.status.state,['active','idle'].includes(mode)?mode:'dormant');
  });
for(const classes of [[],['enemy'],['mystery','friend'],['creature','enemy','friend'],['neutral_vault','enemy'],['building','team_neutral']])
  test(`units budget: unknown/ambiguous/neutral-objective ${classes.join(' ')||'unclassified'} stays dormant with all gates open`,t=>{
    const fx=fixture({classes});fx.advance(1800);openUnitGates(fx);fx.advance(6000);
    for(const key of Object.keys(fx.h.operationCounts))fx.h.operationCounts[key]=0;
    fx.advance(10000);const ops=COUNTED.reduce((sum,key)=>sum+(fx.h.operationCounts[key]||0),0)/10;
    t.diagnostic(JSON.stringify({unit:'excluded '+classes.join(' '),mode:'dormant',ops,walked:(fx.h.operationCounts.classTraversalNodes||0)/10}));
    assert.ok(ops<=30,`${ops} > 30`);assert.equal(fx.api.status.state,'dormant');
    assert.equal(fx.root.HPColorsV3StockLedger.some(owner=>owner.owned),false);
  });
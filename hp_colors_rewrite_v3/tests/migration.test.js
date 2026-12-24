'use strict';
// v3 record loading and upgrades, and what is left of v2: its keys are never touched and its codes are refused.
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {profile,launch,CURRENT,evidenceRoot,transcript}=require('./storage-fixture');
const V2='hantu.hpcolors.v2/state';
const V2_MESSAGE='This is an HP Colors v2 code; v3 cannot read it.';
const plain=value=>JSON.parse(JSON.stringify(value));
const panel=(f,id)=>f.harness.contextPanel.FindChildTraverse(id);
function paste(f,kind,code){panel(f,'HPColors'+kind+'CodeEntry').text=code;panel(f,'HPColors'+kind+'ImportButton').events.onactivate();}
function expected(settings,part){for(const [side,values] of Object.entries(part)){const actual=side==='shared'?settings.shared:settings.side[side];for(const [key,value] of Object.entries(values))assert.equal(actual[key],value,side+'.'+key);}}
function nativeRule(f,item,key,side='enemy'){const cell=f.harness.$.HPColorsV3Settings.slots.find(slot=>slot.setting===key&&slot.side===side).slot;return (item.rules||{})[cell];}
function v3frame(body,tag='HPV2S1'){
 const payload=Buffer.from(JSON.stringify(body)).toString('base64url');let h=2166136261;
 for(const c of payload){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}
 return `${tag}.${(h>>>0).toString(16).padStart(8,'0')}.${payload}`;
}
const wire=record=>JSON.parse(Buffer.from(record.split('.')[2],'base64url').toString());
const labelValues={criticalIndicatorVisible:false,criticalOffsetX:37,criticalOffsetY:-21,assassinateOffsetX:-43,assassinateOffsetY:19};
const labelDefaults={criticalIndicatorVisible:true,assassinateIndicatorVisible:true,unkillableIndicatorVisible:true,
 criticalOffsetX:0,criticalOffsetY:0,assassinateOffsetX:0,assassinateOffsetY:0,unkillableOffsetX:0,unkillableOffsetY:0};
test.after(()=>fs.writeFileSync(path.join(evidenceRoot,'migration-transcript.json'),JSON.stringify(transcript.map(x=>({status:x.status(),requests:x.page.requests,replies:x.page.replies})),null,2)));

for(const [name,store] of [['an empty store',{}],['only v2 keys on the store page',{[V2]:'v2-data',[V2+'.prev']:'v2-backup'}]])test(`with ${name} v3 starts from its defaults, saves an edit and never reads, writes or deletes a v2 key`,()=>{
 const p=profile(store),f=launch(p);f.run(5000);
 assert.deepEqual(plain(f.settings()),plain(f.harness.$.HPColorsV3Settings.defaults));
 assert.equal(f.harness.$.HPColorsV3Store.getBundle().presets.length,0);
 f.edit('#ABCDEF');f.run(5000);assert.equal(f.status(),'Saved');assert.ok(p.disk.get(CURRENT));
 const again=launch(p);again.run(3000);assert.equal(again.settings().side.enemy.barColorLow,'#ABCDEF');
 for(const boot of [f,again])assert.ok(!boot.page.requests.some(r=>String(r.k).startsWith(V2)),'no v2 key request');
 assert.equal(p.disk.get(V2),store[V2]);assert.equal(p.disk.get(V2+'.prev'),store[V2+'.prev']);
});

test('HPCR2 and HPCRP1 codes are refused by both paste boxes and change nothing',()=>{
 const p=profile(),f=launch(p);f.run(2000);f.edit('#ABCDEF');f.run(2000);
 const store=f.harness.$.HPColorsV3Store,bundle=store.getBundle();
 bundle.presets=[{id:'mine',name:'Mine',settings:bundle.settings}];store.replaceBundle(bundle);f.run(3000);
 const before=JSON.stringify(store.getBundle()),settings=JSON.stringify(f.settings()),saved=p.disk.get(CURRENT),writes=f.page.writes;
 const records=[{id:'user_0001',kind:'user',name:'V2 friend',mode:'all',heroes:[],values:[],conditions:null}];
 const codes=['HPCR2[]','HPCR2{','HPCR2'+JSON.stringify({v:[[39,false]],c:{},hpv2:{v:1,values:[],conditions:{}}}),
  'HPCRP1'+JSON.stringify({records}),'code: `hpcr2[[1,true]]`','```\nHPCRP1{"records":[]}\n```','HPCR2 '+'x'.repeat(40000)];
 for(const code of codes)for(const box of ['Settings','Bundle']){
  panel(f,'HPColorsCodeStatus').text='';
  paste(f,box,code);f.run(500);
  const status=panel(f,'HPColorsCodeStatus'),label=box+': '+code.slice(0,30);
  assert.equal(status.text,V2_MESSAGE,label);assert.ok(status.BHasClass('ToneError'),label);
  assert.equal(JSON.stringify(store.getBundle()),before,label);assert.equal(JSON.stringify(f.settings()),settings,label);
 }
 for(const code of codes){
  panel(f,'HPColorsBundleCodeEntry').text=code;panel(f,'HPColorsCodeStatus').text='';
  panel(f,'HPColorsBundleReplaceButton').events.onactivate();
  assert.equal(panel(f,'HPColorsCodeStatus').text,V2_MESSAGE,'REPLACE ALL: '+code.slice(0,30));
  assert.ok(!panel(f,'HPColorsBundleReplaceDialog').BHasClass('Open'));
  for(const method of ['importSettingsCode','importBundleCode']){
   const result=f.harness.$.HPColorsV3Sharing[method](code);assert.deepEqual([result.ok,result.message],[false,V2_MESSAGE],method);
  }
 }
 f.run(5000);assert.equal(p.disk.get(CURRENT),saved);assert.equal(f.page.writes,writes);
});

test('an exported bundle keeps preset ability conditions and settings through paste and restart',()=>{
 const p=profile(),f=launch(p);f.run(2000);
 const store=f.harness.$.HPColorsV3Store,contract=f.harness.$.HPColorsV3Settings,bundle=store.getBundle();
 const settings=plain(bundle.settings);settings.side.enemy.barWidth=158;settings.side.enemy.barColorLow='#334455';
 const cell=contract.slots.find(slot=>slot.setting==='linesVisible'&&slot.side==='enemy').slot;
 bundle.presets=[{id:'hero',name:'Hero',settings,rules:{[cell]:{slot:1,minTier:2,value:false}}}];
 bundle.heroPresets={hero_synth:'hero'};store.replaceBundle(bundle);f.run(2000);
 paste(f,'Bundle',store.exportBundleCode(f.settings()));f.run(2000);
 const again=launch(p);again.run(2000);const loaded=again.harness.$.HPColorsV3Store.getBundle();
 assert.equal(loaded.presets.length,2);assert.equal(loaded.heroPresets.hero_synth,'hero');
 for(const preset of loaded.presets){assert.equal(nativeRule(again,preset,'linesVisible').minTier,2);assert.equal(preset.settings.side.enemy.barWidth,158);assert.equal(preset.settings.side.enemy.barColorLow,'#334455');}
});

test('a baked_default preset in a pasted bundle becomes a durable named user preset',()=>{
 const p=profile(),f=launch(p);f.run(2000);const version=f.harness.$.HPColorsV3Settings.recordVersion;
 paste(f,'Bundle',v3frame({v:version,k:'bundle',d:[],p:[{id:'baked_default',name:'Named default copy',d:[]}]},'HPC3'));f.run(3000);
 const bundle=f.harness.$.HPColorsV3Store.getBundle();
 assert.equal(bundle.presets.length,1);assert.notEqual(bundle.presets[0].id,'baked_default');assert.equal(bundle.presets[0].name,'Named default copy');
 const again=launch(p);again.run(2000);assert.equal(again.harness.$.HPColorsV3Store.getBundle().presets[0].id,bundle.presets[0].id);
});

test('128 presets save under the cap without dropping hero maps',()=>{
 const ids=Array.from({length:128},(_,i)=>'user_'+String(i+1).padStart(4,'0'));
 const record={v:14,k:'bundle',d:[],p:ids.map((id,i)=>({id,name:'Preset '+i,d:[3,'#123123']})),b:{heroPresets:{hero_synth:ids[127]},heroDefault:ids[0]}};
 const p=profile({[CURRENT]:v3frame(record)}),f=launch(p);f.run(5000);f.edit('#445566');f.run(8000);
 assert.equal(f.status(),'Saved');assert.ok(p.disk.get(CURRENT).length<=192000);
 const again=launch(p);again.run(5000);const bundle=again.harness.$.HPColorsV3Store.getBundle();
 assert.equal(bundle.presets.length,128);assert.ok(bundle.presets.every(x=>x.settings.side.enemy.barColorLow==='#123123'));
 assert.equal(bundle.heroPresets.hero_synth,ids[127]);assert.equal(bundle.heroDefault,ids[0]);
});

test('a lost current read fails closed, then an edit-triggered probe loads the save without losing edits',()=>{
 const input=v3frame({v:14,k:'bundle',d:[3,'#111111'],p:[{id:'kept',name:'Kept',d:[]}]});
 const p=profile({[CURRENT]:input});let f;
 f=launch(p,{dropTitle(text){if(!text.startsWith('HPV2S1:'))return false;const reply=JSON.parse(text.slice(7));return f.page.requests.some(r=>r.i===reply.i&&r.o==='r'&&r.k===CURRENT);}});
 f.run(15000);assert.match(f.status(),/UNAVAILABLE/);assert.equal(f.page.writes,0);assert.equal(p.disk.get(CURRENT),input);
 f.page.options.dropTitle=null;f.edit('#654321');f.run(15000);
 assert.equal(f.status(),'Saved');assert.equal(f.settings().side.enemy.barColorLow,'#654321');
 assert.equal(f.harness.$.HPColorsV3Store.getBundle().presets[0].id,'kept');
});

// Record versions before 14 (tests/record-upgrade.property.test.js covers 14 and later).
for(const version of [1,2,3,4,5,6,7,8,9,10,11,12,13])for(const mode of ['load','import'])test(`a v${version} record takes defaults for later slots through ${mode} and re-saves flat at the current version`,()=>{
 // The v2 fields an old v3 save may still carry are ignored.
 const v2={v2pending:{pipOpacity:37,rejuvScale:150},v2conditions:{widthScale:{slot:1,minTier:2,value:200}}};
 const record={v:version,k:'bundle',d:[[3,'#113355']],p:[{id:'old',name:'Old',hidden:true,d:[[3,'#445566']],...v2}],b:{routing:{default:'old'},...v2,v2scopes:[{mode:'all',heroes:[],v2pending:v2.v2pending}]}};
 const p=profile(mode==='load'?{[CURRENT]:v3frame(record)}:{}),f=launch(p);f.run(3000);
 if(mode==='import'){paste(f,'Bundle',v3frame(record,'HPC3'));f.run(3000);}
 const contract=f.harness.$.HPColorsV3Settings;
 const check=(item,color)=>{
  const want=plain(contract.defaults);want.side.enemy.barColorLow=color;
  assert.deepEqual(plain(item.settings),want);
  expected(item.settings,{enemy:{objectiveEnabled:false,hpTextTilt:0},ally:{objectiveEnabled:false,hpTextTilt:0},
   shared:{...labelDefaults,neutralEnabled:false,neutralColor:'#5BEFB5',barStyle:'none',nameRiseWithPips:true,damageShakeEnabled:true,damageShakeStrength:3,nameTilt:0,hudHealthColorMode:'off',hudHealthColor:'#FFFF00'}});
 };
 for(const boot of [f,launch(p)]){
  boot.run(3000);const b=boot.harness.$.HPColorsV3Store.getBundle();
  assert.equal(b.presets.length,1);check(b.presets[0],'#445566');assert.equal(b.presets[0].hidden,true);
  if(mode==='load'){check(b,'#113355');assert.equal(b.routing.default,'old');}
 }
 f.edit('#123456');f.run(3000);
 const saved=wire(p.disk.get(CURRENT));assert.equal(saved.v,contract.recordVersion);
 assert.ok([saved.d,...saved.p.map(x=>x.d)].every(d=>d.every(value=>!Array.isArray(value))),'flat sparse wire');
});

test('a current record keeps untouched slots sparse, and a change is one flat pair that survives restart',()=>{
 const seed=launch(profile());seed.run(2000);const contract=seed.harness.$.HPColorsV3Settings;
 const p=profile({[CURRENT]:v3frame({v:contract.recordVersion,k:'bundle',d:[],p:[]})}),f=launch(p);f.run(3000);
 // Bar style (158-159), shake and tilt (160-164), own-HUD color (165-166), labels (167-175).
 const slots=contract.slots.filter(slot=>slot.slot>=158&&slot.slot<=175).map(slot=>slot.slot);
 assert.equal(slots.length,18);
 f.edit('#654321');f.run(3000);
 let saved=wire(p.disk.get(CURRENT));
 assert.equal(saved.v,contract.recordVersion);for(let i=0;i<saved.d.length;i+=2)assert.ok(!slots.includes(saved.d[i]),'defaults are sparse');
 const tilt=panel(f,contract.controls.find(r=>r.key==='nameTilt').entryId);tilt.text='-90';tilt.events.ontextentrysubmit();
 // The custom color is usable only in Custom mode (dependent rows, 2026-10-28).
 const mode=contract.controls.find(r=>r.key==='hudHealthColorMode');
 panel(f,mode.options.find(o=>o.value==='custom').id).events.onactivate();
 const hex=panel(f,contract.controls.find(r=>r.key==='hudHealthColor').hexId);hex.text='#0A0B0C';hex.events.ontextentrysubmit();f.run(3000);
 saved=wire(p.disk.get(CURRENT));
 for(const [slot,value] of [[162,-90],[166,'#0A0B0C']]){const at=saved.d.indexOf(slot);assert.ok(at>=0&&at%2===0);assert.equal(saved.d[at+1],value);}
 const again=launch(p);again.run(3000);assert.equal(again.settings().shared.nameTilt,-90);assert.equal(again.settings().shared.hudHealthColor,'#0A0B0C');
});

test('ticket 28: v13 sparse label slots round-trip',()=>{
 const seed=launch(profile());seed.run(2000);
 const contract=seed.harness.$.HPColorsV3Settings,slots=contract.slots.filter(slot=>slot.slot>=167&&slot.slot<=175);
 assert.ok(contract.recordVersion>=13,'v13 label slots stay in later record versions');
 assert.deepEqual(Array.from(slots,slot=>[slot.slot,slot.setting]),[
  [167,'criticalIndicatorVisible'],[168,'criticalOffsetX'],[169,'criticalOffsetY'],
  [170,'assassinateIndicatorVisible'],[171,'assassinateOffsetX'],[172,'assassinateOffsetY'],
  [173,'unkillableIndicatorVisible'],[174,'unkillableOffsetX'],[175,'unkillableOffsetY']]);
 const changed=Object.entries(labelValues).flatMap(([key,value])=>[slots.find(slot=>slot.setting===key).slot,value]);
 const p=profile({[CURRENT]:v3frame({v:13,k:'bundle',d:changed,p:[]})}),f=launch(p);f.run(3000);
 expected(f.settings(),{shared:{...labelDefaults,...labelValues}});
 f.edit('#654321');f.run(3000);
 const again=launch(p);again.run(3000);
 expected(again.settings(),{shared:{...labelDefaults,...labelValues}});
});

'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { runInVm, MockPanel, latestPublishedConfig } = require('./boot-layout');
const { computed, keyframes, inline } = require('./style-cascade');
const oldGrid = require('./old-grid');
const { MAGIC, network, mountMenu, editMenu, fixture, allCoreFeatures, labels, position, enginePickups, engineLines, pipLayer, expectGrid, shakeClasses, plain, toggleBounds } = require('./renderer-fixture');
const { modelPreviewLayout } = require('./preview-layout');

// ---- Ticket 19: BAR STYLE V1/V2/OLD (v2 barMask). Engine lines sit at 250k/total of the
// lines box with an inline percent position (IDA 6711 UpdateTickBar), none above 50 lines.
const MASK='url("s2r://panorama/images/hud/healthbar/healthbar_backer_horiz_mask_flipped.vsvg")';
// Fill boxes for hp HP on a grid of total HP: full boxes, then one partial box.
function expectFill(list,total,hp,label) {
  const rows=Math.ceil(Math.ceil(total/100-0.05)/10), want=[];
  for(let i=0;i*100<hp;i++) want.push(8.5*Math.min(1,(hp-i*100)/100));
  assert.equal(list.length,want.length,label+' fill boxes');
  list.forEach((box,i)=>{oldGrid.near(box.x,i%10*10,label+' x'+i);oldGrid.near(box.y,(rows-1-Math.floor(i/10))*100/rows,label+' y'+i);oldGrid.near(box.w,want[i],label+' w'+i);});
}
function sameTree(actual,expected,label) {
  const a=JSON.parse(actual),b=JSON.parse(expected);
  assert.equal(a.length,b.length,label+' panel count');
  a.forEach((row,i)=>assert.deepEqual(row,b[i],label+' '+row[0]));
}
function nativeSnapshot(fx) {
  const out=[];
  (function walk(panel) {
    if (panel.id==='HPColorsV3PipGrid') return; // Renderer-created OLD boxes; asserted collapsed separately.
    if (panel.id==='HPColorsV3EventRelay') return; // Config transport, owned by the bridge lifecycle.
    // The mock stores a cleared (null) inline value as ''; both mean unset. The order of writes is not a style.
    out.push([panel.id,JSON.stringify(Object.fromEntries(Object.entries({...panel.style}).filter(([,value])=>value!==''&&value!==undefined).sort(([a],[b])=>a<b?-1:1))),[...panel.classes].sort().join(' '),panel.parent&&panel.parent.id]);
    panel.children.forEach(walk);
  })(fx.h.root);
  return JSON.stringify(out);
}
test('ticket 19: BAR STYLE V2 restores exactly the stock masks on customized world bars and V1/off stay rectangular',()=>{
  const fx=fixture();fx.advance(600);
  const shield=fx.stack.FindChild('UnitShieldbar'),masked=[fx.inner,fx.lines,shield,shield.FindChild('UnitHealthbarInner')];
  for(const panel of [fx.primary,...masked]) assert.equal(computed(panel,'opacityMask'),undefined,'V1 default '+panel.id);
  fx.edit('barStyle','original');
  assert.equal(latestPublishedConfig(fx.menu.harness).settings.shared.barStyle,'original');
  assert.equal(fx.root.BHasClass('HPColorsV3BarMask'),true);
  for(const panel of masked) assert.equal(computed(panel,'opacityMask'),MASK,'V2 '+panel.id);
  // Outlined (default): only the primary container drops its mask; the backer rim takes it.
  assert.equal(computed(fx.primary,'opacityMask'),undefined);assert.equal(computed(fx.outline,'opacityMask'),MASK);
  assert.equal(computed(fx.outline,'visibility'),'visible');
  fx.edit('barOutlineEnabled',false);assert.equal(computed(fx.primary,'opacityMask'),MASK);
  assert.equal(computed(fx.primary,'backgroundColor'),'#00000000','outer backgrounds stay deleted');
  fx.edit('barStyle','none');
  for(const panel of [fx.primary,...masked]) assert.equal(computed(panel,'opacityMask'),undefined,'back to V1 '+panel.id);
  assert.equal(fx.root.BHasClass('HPColorsV3BarMask'),false);
  fx.edit('barStyle','original');fx.edit('enabled',false);
  for(const panel of [fx.primary,...masked]) assert.equal(computed(panel,'opacityMask'),undefined,'master off '+panel.id);
  // Unit bars keep the stock bar with V2 selected, gate closed or open (user, 2026-10-29: layout stays stock).
  const unit=fixture({classes:['boss_tier1','enemy']});unit.advance(600);unit.edit('enabled',true);unit.edit('barStyle','original');unit.advance(1100);
  assert.equal(unit.root.BHasClass('HPColorsV3BarMask'),false);assert.equal(computed(unit.inner,'opacityMask'),undefined);
  unit.edit('objectiveEnabled',true);unit.advance(1100);
  assert.equal(unit.root.BHasClass('HPColorsV3Core'),true);
  assert.equal(unit.root.BHasClass('HPColorsV3BarMask'),false);assert.equal(computed(unit.inner,'opacityMask'),undefined,'open objective gate keeps the stock bar');
  const camp=fixture({classes:['neutral_normal','team_neutral']});camp.advance(600);camp.edit('barStyle','original');camp.edit('neutralEnabled',true);camp.advance(1100);
  assert.equal(camp.root.BHasClass('HPColorsV3Core'),true);assert.equal(camp.root.BHasClass('HPColorsV3BarMask'),false,'neutral camps keep the stock bar');
});
test('ticket 19: OLD derives max HP from engine lines and lays out the v2 pip grid at several totals',()=>{
  const fx=fixture({prepare(parts) {
    // Live fact: opacity-0 panels are not laid out. OLD boxes hide the native inner.
    for(const panel of [parts.inner,parts.fill]) {
      const native=Object.getOwnPropertyDescriptor(panel,'actuallayoutwidth');
      Object.defineProperty(panel,'actuallayoutwidth',{...native,get() { const w=native.get.call(panel); return parts.status.GetParent()&&parts.status.GetParent().parent&&parts.status.GetParent().parent.parent&&parts.status.GetParent().parent.parent.__classes.has('HPColorsV3BarPips')?0:w; }});
    }
  }});
  engineLines(fx,1000);fx.advance(600);fx.edit('barStyle','old');fx.advance(1100);
  assert.equal(fx.root.BHasClass('HPColorsV3BarOld'),true);
  for(const panel of [fx.inner,fx.lines,fx.primary.FindChild('HPColorsV3KillMarker')]) assert.equal(computed(panel,'opacity'),'0',panel.id);
  assert.equal(fx.inner.actuallayoutwidth,0,'native inner is unlaid under the boxes');
  let grid=expectGrid(fx,1000,'1000 HP');assert.equal(grid.rows,1);
  // 50% of 1000: five full boxes. HP comes from the fill clip while the inner is unlaid.
  expectFill(grid.fill,1000,500,'1000 HP at 50%');
  assert.equal(pipLayer(fx,'Fill').style.washColor,fx.fill.style.washColor,'fill boxes wash with the bar color');
  for(const [total,rows] of [[2350,3],[4246,5],[12000,12]]) {
    engineLines(fx,total);fx.advance(1600);
    grid=expectGrid(fx,total,total+' HP');assert.equal(grid.rows,rows);
  }
  // 2350 HP at 50%: 1175 HP → 11 full boxes and a three-quarter box; a partial last box keeps 50 HP width.
  engineLines(fx,2350);fx.advance(1600);grid=expectGrid(fx,2350,'2350 again');
  oldGrid.near(grid.list[23].w,4.25,'partial last box');
  expectFill(grid.fill,2350,1175,'2350 at 50%');oldGrid.near(grid.fill[11].w,6.375,'three-quarter box');
  fx.setHealth(10);fx.advance(150);
  expectFill(oldGrid.boxes(pipLayer(fx,'Fill')),2350,235,'235 HP: third box 35%');
  // Beyond 50 lines and below 250 HP the engine draws no lines: v2's 250-HP gap fallback.
  for(const total of [13000,200]) {
    engineLines(fx,total);fx.advance(1600);
    assert.equal(fx.root.BHasClass('HPColorsV3BarOld'),true);assert.equal(fx.root.BHasClass('HPColorsV3BarPips'),false,total+' fallback');
    assert.equal(computed(fx.primary.FindChild('HPColorsV3PipGrid'),'visibility'),'collapse');
    assert.equal(computed(fx.inner,'backgroundColor'),'#182123');assert.equal(computed(fx.lines,'width'),'69px');
  }
  // Lines just returned, before the next paint: the fallback still shows them as 250-HP gaps.
  engineLines(fx,1000);const gap=fx.lines.children[0];assert.equal(fx.root.BHasClass('HPColorsV3BarPips'),false);
  assert.equal(computed(gap,'backgroundColor'),'#0B1012');assert.equal(computed(gap,'height'),'100%');assert.equal(computed(gap,'width'),'1px');
  fx.advance(1600);expectGrid(fx,1000,'lines return');
});
test('ticket 19: OLD mirrors shield, barrier, healing and delta layers per box at the line total, not corrected HP',()=>{
  const fx=fixture();engineLines(fx,4246);fx.advance(600);fx.edit('barStyle','old');fx.edit('barShieldColor','#33AAFF');fx.edit('barDeltaColor','#CC8800');
  fx.setHealth(100);fx.advance(150);
  let grid=expectGrid(fx,4246,'no shield');assert.equal(grid.count,43);
  assert.equal(oldGrid.boxes(pipLayer(fx,'Shield')).length,0);
  // Live 6753 trace: 4,246 HP + 600 shield = 19 lines, fill clipped at 87.6%, shield 87.6-100%.
  engineLines(fx,4846);fx.setHealth(87.6);fx.shield.AddClass('HasHealth');fx.shield.style.clip='rect( 0.0%, 100.0%, 100.0%, 87.6%) ';fx.advance(150);
  grid=expectGrid(fx,4846,'shielded');assert.equal(grid.count,49);
  assert.equal(fx.api.facts().fraction,1,'health facts stay shield-corrected');
  expectFill(grid.fill,4846,4245.1,'fill uses the raw fraction: 4245.1 HP');
  const shield=oldGrid.boxes(pipLayer(fx,'Shield'));
  assert.equal(pipLayer(fx,'Shield').style.washColor,'#33AAFF');
  assert.equal(shield.length,7,'boxes 42-48');
  oldGrid.near(shield[0].x,20+8.5*0.451,'box 42 starts at 4245.1 HP');oldGrid.near(shield[0].y,0,'top row');oldGrid.near(shield[0].w,8.5*0.549,'54.9 HP');
  oldGrid.near(shield[6].x,80,'box 48');oldGrid.near(shield[6].w,3.91,'46-HP last box');
  const layers=fx.primary.FindChild('HPColorsV3PipGrid').children.map(panel=>panel.id);
  assert.deepEqual(layers,['HPColorsV3PipOutline','HPColorsV3PipEmpty','HPColorsV3PipShield','HPColorsV3PipArmor','HPColorsV3PipFill','HPColorsV3PipHealing','HPColorsV3PipDelta','HPColorsV3PipKillMarker'],'shield/barrier under the fill, feedback over it');
  // Damage feedback on the delta layer.
  fx.delta.AddClass('HasHealth');fx.delta.style.clip='rect(0%, 80%, 100%, 70%)';fx.advance(150);
  const delta=oldGrid.boxes(pipLayer(fx,'Delta'));
  assert.equal(pipLayer(fx,'Delta').style.washColor,'#CC8800');
  assert.equal(delta.length,6,'3392.2-3876.8 HP: boxes 33-38');oldGrid.near(delta[0].x,30+8.5*0.922,'starts at 3392.2 HP');oldGrid.near(delta[0].y,20,'fourth row');
  // Feedback-only changes are not in the cheap 0.15s probe (v2 probeHealth); the idle paint clears them.
  fx.delta.style.clip='rect(0%, 0%, 100%, 0%)';fx.advance(1600);assert.equal(oldGrid.boxes(pipLayer(fx,'Delta')).length,0);
  // Shield ends: the engine removes surplus lines and the grid shrinks back.
  engineLines(fx,4246);fx.shield.RemoveClass('HasHealth');fx.setHealth(100);fx.advance(150);
  grid=expectGrid(fx,4246,'shield ended');assert.equal(oldGrid.boxes(pipLayer(fx,'Shield')).length,0);
});
test('ticket 19 audit: Rat King barrier segments use the barrier color and clear when the barrier ends',()=>{
  const fx=fixture();engineLines(fx,2000);fx.advance(1800);fx.edit('barStyle','old');fx.edit('barArmorColor','#123456');
  fx.setHealth(80);fx.armor.AddClass('HasHealth');fx.armor.style.clip='rect(0%, 100%, 100%, 80%)';fx.advance(150);
  const armor=oldGrid.boxes(pipLayer(fx,'Armor'));
  assert.equal(pipLayer(fx,'Armor').style.washColor,'#123456');
  assert.deepEqual(armor.map(box=>[box.x,box.y,box.w]),[[60,0,8.5],[70,0,8.5],[80,0,8.5],[90,0,8.5]],'1600-2000 HP: boxes 16-19 of the top row');
  assert.equal(oldGrid.boxes(pipLayer(fx,'Shield')).length,0,'barrier is not drawn as shield');
  fx.armor.RemoveClass('HasHealth');fx.advance(150);
  assert.equal(oldGrid.boxes(pipLayer(fx,'Armor')).length,0);
});
test('ticket 19 audit: OLD falls back to measured line layout and refuses totals beyond 128 boxes',()=>{
  const fx=fixture();engineLines(fx,2000);fx.advance(1800);fx.edit('barStyle','old');
  // No inline percent position (lines still settling): the measured line offset gives the same total.
  fx.measure(fx.lines,69,12);
  fx.lines.children.forEach((line,i)=>{line.style.position='';fx.measure(line,1,12,69*250*(i+1)/2000);});
  fx.advance(1600);expectGrid(fx,2000,'measured fallback');
  // 50 stale lines whose last sits at 13,000 HP: 130 boxes exceed the 128-box cap, so the lined fallback stays.
  engineLines(fx,12500);fx.lines.children[49].style.position=(12500/13000*100)+'% 0px 0px';fx.advance(1600);
  assert.equal(fx.root.BHasClass('HPColorsV3BarPips'),false);assert.equal(computed(fx.primary.FindChild('HPColorsV3PipGrid'),'visibility'),'collapse');
  engineLines(fx,12749);fx.advance(1600);expectGrid(fx,12749,'128 boxes still draw');
});
test('ticket 19: OLD releases line color/opacity, keeps hidden lines as gaps and moves the kill marker and rims into the grid',()=>{
  const fx=fixture({prepare(parts) {parts.lines.style.opacity='0.9';}});engineLines(fx,1000);
  const line=fx.lines.children[0];line.style.washColor='#AABBCC';
  fx.advance(1600);fx.edit('lineOpacity',40);fx.edit('killMarkerEnabled',true);
  assert.equal(line.style.washColor,'#000000');assert.equal(fx.lines.style.opacity,'0.4');
  // The line rows grey out under OLD (2026-11-02), so Show health lines is turned off first.
  fx.edit('linesVisible',false);
  fx.edit('barStyle','old');
  assert.equal(line.style.washColor,'#AABBCC','native line wash restored');assert.equal(fx.lines.style.opacity,'0.9');
  assert.equal(fx.root.BHasClass('HPColorsV3LinesHidden'),false,'OLD forces the line signal visible');
  const primaryMarker=fx.primary.FindChild('HPColorsV3KillMarker'),marker=pipLayer(fx,'KillMarker');
  assert.equal(computed(primaryMarker,'visibility'),'collapse');assert.equal(fx.root.BHasClass('HPColorsV3KillMarker'),false);
  // 25% of 1000 = 250 HP: box 2, halfway.
  assert.equal(marker.style.visibility,'visible');assert.equal(marker.style.position,'24.250% 0.000% 0px');
  assert.equal(marker.style.height,'80.000%');assert.equal(marker.style.width,'1px');assert.equal(marker.style.marginLeft,'-0.5px');
  assert.equal(marker.style.backgroundColor,'#FF2222');
  fx.edit('killMarkerThreshold',61);assert.equal(marker.style.position,'60.850% 0.000% 0px');
  fx.edit('barVisible',false);assert.equal(marker.style.visibility,'collapse');fx.edit('barVisible',true);
  // Rims: the primary-inner backer is off; each box gets a solid px backer (box ± thickness).
  assert.equal(fx.root.BHasClass('HPColorsV3Outline'),false);assert.equal(computed(fx.outline,'visibility'),'collapse');
  let rims=oldGrid.rims(pipLayer(fx,'Outline'));
  assert.equal(pipLayer(fx,'Outline').style.visibility,'visible');assert.equal(rims.length,10);
  oldGrid.near(rims[0].x,-1,'rim 0 x');oldGrid.near(rims[0].y,-1,'rim y');oldGrid.near(rims[3].x,20,'rim 3 x');
  oldGrid.near(rims[0].w,7.95,'rim w');oldGrid.near(rims[0].h,6.8,'rim h');assert.equal(rims[0].color,'#10130D');
  fx.edit('barOutlineThickness',2);fx.edit('barOutlineCustomColor',true);fx.edit('barOutlineColor','#112233');fx.edit('barOutlineOpacity',50);
  rims=oldGrid.rims(pipLayer(fx,'Outline'));
  oldGrid.near(rims[0].w,9.95,'2px rim');assert.equal(rims[0].color,'#112233');assert.equal(pipLayer(fx,'Outline').style.opacity,'0.5');
  const rimWrites=()=>oldGrid.descendants(pipLayer(fx,'Outline')).reduce((sum,panel)=>sum+panel.styleWrites.length,0);
  const before=rimWrites();fx.setHealth(80);fx.advance(150);
  assert.equal(rimWrites(),before,'health never rewrites rims');
  fx.edit('barOutlineEnabled',false);assert.equal(pipLayer(fx,'Outline').style.visibility,'collapse');
  fx.edit('barStyle','none');
  assert.equal(line.style.washColor,'#AABBCC','linesVisible off still governs V1');assert.equal(fx.root.BHasClass('HPColorsV3LinesHidden'),true);
  fx.edit('linesVisible',true);assert.equal(line.style.washColor,'#000000');assert.equal(computed(primaryMarker,'visibility'),'visible');
});
test('ticket 19: names rise one OLD row per 1,000 max HP when lifting is on, and stay native when it is off',()=>{
  const fx=fixture();engineLines(fx,4246);fx.advance(600);
  assert.equal(fx.name.style.transform,undefined);
  fx.edit('barStyle','old');
  // Five rows compress into four: lift by three 6px rows at the 0.8 default bar height.
  assert.deepEqual(position(fx.name.style.transform),[0,-14.4]);assert.doesNotMatch(fx.name.style.transform,/rotateZ/,'level like v2');
  engineLines(fx,1000);fx.advance(1600);assert.equal(fx.name.style.transform,'','one row keeps the native spot');
  engineLines(fx,2350);fx.advance(1600);assert.deepEqual(position(fx.name.style.transform),[0,-9.6]);
  fx.edit('nameRiseWithPips',false);assert.equal(fx.name.style.transform,'');
  fx.edit('nameRiseWithPips',true);fx.edit('barStyle','original');assert.equal(fx.name.style.transform,'');
});
test('ticket 19 audit: anchored level and ultimate badges follow the OLD grid centre (v2 oldGridLift)',()=>{
  const fx=fixture();engineLines(fx,4246);fx.advance(1800);
  const top=panel=>parseFloat(panel.style.marginTop),left=panel=>panel.style.marginLeft;
  const v1={level:top(fx.level),ult:top(fx.ult),levelX:left(fx.level),ultX:left(fx.ult)};
  fx.edit('barStyle','old');fx.advance(150);
  // From the drawn geometry (canvas px; the bar panel is 79 x 18 with its centre at 106.5, 74 before its offset): both
  // badges sit at the middle of the visible boxes, and the ultimate's disc ends left of the first box.
  for(const [w,h] of [[116.92,14.4],[200,40],[316,72],[47.4,10.8]]) {
    fx.edit('barWidth',w);fx.edit('barHeight',h);
    for(const [hp,rows] of [[4246,5],[785,1],[1570,2],[2750,3],[3925,4],[6670,7],[12000,12]]) {
      engineLines(fx,hp);fx.advance(1600);
      const tall=Math.min(rows,4)*6,first=18-2.5-tall,last=18-2.5-tall/rows/5,middle=74-3.8+((first+last)/2-9)*h/18;
      const at=[w,h,rows].join(' '),boxLeft=106.5-w/2+6*w/79;
      oldGrid.near(top(fx.level)+21/2,middle,at+' level',0.02);oldGrid.near(top(fx.ult)+20/2,middle,at+' ultimate',0.02);
      const disc=parseFloat(left(fx.ult))+20;
      assert.ok(disc<=boxLeft-0.99,at+' the ultimate covers the first box: '+disc+' > '+boxLeft);
      assert.ok(parseFloat(left(fx.level))+21<=disc-20,at+' the level stays left of the ultimate');
    }
  }
  fx.edit('barWidth',116.92);fx.edit('barHeight',14.4);
  // Anchoring off: badges scale with the bar instead and ignore the grid, as in v2.
  fx.edit('accessoryAnchorEnabled',false);const unanchored={level:top(fx.level),ult:top(fx.ult)};
  fx.edit('barStyle','none');assert.equal(top(fx.level),unanchored.level);assert.equal(top(fx.ult),unanchored.ult);
  fx.edit('accessoryAnchorEnabled',true);oldGrid.near(top(fx.level),v1.level,'V1 restores the bar-centred badge');
});
test('ticket 19 audit: a recycled primary keeps no orphan OLD grid; only the current grid shows',()=>{
  const fx=fixture();engineLines(fx,2000);fx.advance(1800);fx.edit('barStyle','old');
  const grid=fx.primary.FindChild('HPColorsV3PipGrid');assert.equal(computed(grid,'visibility'),'visible');
  // The engine keeps the old primary inside the same root and creates a replacement in the stack.
  const retired=new MockPanel('Panel',fx.root,'Retired');fx.primary.SetParent(retired);
  const donor=fixture(),replacement=donor.primary;replacement.SetParent(fx.stack);donor.api.stop();
  engineLines({lines:replacement.FindChild('UnitHealthbarLines')},1000);fx.advance(2500);
  const next=replacement.FindChild('HPColorsV3PipGrid');
  assert.equal(computed(next,'visibility'),'visible','replacement grid active');
  oldGrid.expectEmpty(next.FindChild('HPColorsV3PipEmpty'),1000,'replacement boxes');
  assert.equal(computed(grid,'visibility'),'collapse','retired grid deactivated');
  fx.edit('enabled',false);
  for(const panel of [grid,next]) assert.equal(computed(panel,'visibility'),'collapse','master off');
});
test('ticket 19: switching V1/V2/OLD at runtime and master off restore every native panel exactly',()=>{
  const fx=fixture({nativeStyles:{primary:{opacityMask:'none'},lines:{opacity:'0.9'}}});engineLines(fx,2350);
  fx.lines.children[1].style.washColor='#AABBCC';fx.setHealth(50);fx.advance(1600);allCoreFeatures(fx);fx.edit('killMarkerEnabled',true);
  const v1=nativeSnapshot(fx);
  fx.edit('enabled',false);const stock=nativeSnapshot(fx);fx.edit('enabled',true);
  sameTree(nativeSnapshot(fx),v1,'re-enabled');
  for(const style of ['old','original','old','none','original','none']) {
    fx.edit('barStyle',style);fx.setHealth(style==='old'?35:60);fx.advance(150);fx.setHealth(50);fx.advance(150);
    if (style==='old') expectGrid(fx,2350,'cycle');
  }
  sameTree(nativeSnapshot(fx),v1,'back on V1 every native style, class and parent matches');
  assert.equal(computed(fx.primary.FindChild('HPColorsV3PipGrid'),'visibility'),'collapse');
  fx.edit('barStyle','old');fx.edit('enabled',false);
  sameTree(nativeSnapshot(fx),stock,'master off from OLD returns the exact stock tree');
  assert.equal(computed(fx.primary.FindChild('HPColorsV3PipGrid'),'visibility'),'collapse');
  fx.edit('enabled',true);expectGrid(fx,2350,'re-enabled');
  fx.edit('barStyle','original');fx.edit('enabled',false);sameTree(nativeSnapshot(fx),stock,'master off from V2');
  // Restart: stop/reinclusion with OLD on keeps one pool and releases to stock.
  fx.edit('enabled',true);fx.edit('barStyle','old');const pool=oldGrid.descendants(pipLayer(fx,'Empty')).length;
  fx.api.stop();sameTree(nativeSnapshot(fx),stock,'stop releases');
  fx.boot.includeScripts();fx.advance(600);fx.net.broadcast(fx.net.broadcasts.filter(raw=>raw.includes(MAGIC)).pop());fx.advance(600);
  assert.equal(oldGrid.descendants(pipLayer(fx,'Empty')).length,pool,'no duplicate boxes after reinclusion');expectGrid(fx,2350,'after reinclusion');
});
test('ticket 19 audit: a lost box cache deletes the previous boxes before repainting',()=>{
  const fx=fixture();engineLines(fx,2350);fx.setHealth(50);fx.advance(1600);fx.edit('barStyle','old');fx.edit('barOutlineThickness',2);
  const grid=fx.primary.FindChild('HPColorsV3PipGrid'),layers=['Outline','Empty','Fill'];
  // Direct children (rows or boxes): deleting a panel deletes its subtree in Panorama.
  const before=layers.map(name=>pipLayer(fx,name).children.slice()),size=layers.map(name=>oldGrid.descendants(pipLayer(fx,name)).length);
  // Deliberate cache loss (a host that drops expando state), then a fresh script instance.
  for(const key of Object.keys(grid)) if(/^HPColorsV3Pip/.test(key)) delete grid[key];
  fx.api.stop();fx.boot.includeScripts();fx.advance(600);fx.net.broadcast(fx.net.broadcasts.filter(raw=>raw.includes(MAGIC)).pop());fx.advance(600);
  layers.forEach((name,i)=>{
    assert.ok(before[i].length>0,name);
    assert.ok(before[i].every(panel=>!panel.IsValid()),name+': previous boxes deleted');
    assert.equal(oldGrid.descendants(pipLayer(fx,name)).length,size[i],name+': one fresh set');
  });
  expectGrid(fx,2350,'after cache loss');expectFill(oldGrid.boxes(pipLayer(fx,'Fill')),2350,1175,'fill after cache loss');
  assert.equal(oldGrid.rims(pipLayer(fx,'Outline')).length,24);
});
// The 79 px bar panel is wider than what V1 shows of it: boxes over the whole panel put the first one under the ultimate badge.
test('OLD boxes start and end where the V1 bar does, each inside its own rim, in the world and in the preview',()=>{
  const fx=fixture();engineLines(fx,1000);fx.advance(600);fx.edit('barStyle','old');fx.advance(150);
  const find=id=>fx.menu.harness.contextPanel.FindChildTraverse(id),px=(panel,key)=>parseFloat(computed(panel,key));
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate',''),fx.menu.context);
  for(const [name,inner,grid,empty,outline] of [['world',fx.inner,fx.primary.FindChild('HPColorsV3PipGrid'),pipLayer(fx,'Empty'),pipLayer(fx,'Outline')],
    ['preview',...['BarInner','PipGrid','PipEmpty','PipOutline'].map(part=>find('HPColorsPreview'+part))]]) {
    const left=px(grid,'marginLeft'),width=px(grid,'width'),boxes=oldGrid.boxes(empty),rims=oldGrid.rims(outline);
    assert.equal(computed(grid,'width'),width+'px',name+' px width');assert.equal(computed(grid,'horizontalAlign'),'left',name);
    assert.equal(left,px(inner,'marginLeft'),name+' first box');assert.equal(boxes.length,10);assert.equal(rims.length,10);
    oldGrid.near(left+width*(boxes[9].x+boxes[9].w)/100,px(inner,'marginLeft')+px(inner,'width'),name+' last box',0.1);
    boxes.forEach((box,i)=>{oldGrid.near(rims[i].x,width*box.x/100-1,name+' rim x'+i);oldGrid.near(rims[i].w,width*box.w/100+2,name+' rim w'+i);});
  }
});
test('ticket 19: preview OLD/V2 boxes and masks match the world bar for the same max HP and health',()=>{
  const fx=fixture();engineLines(fx,1000);fx.setHealth(75);fx.advance(600);fx.edit('barStyle','old');fx.advance(150);
  const menu=fx.menu,find=id=>menu.harness.contextPanel.FindChildTraverse(id);
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate',''),menu.context);
  const canvas=find('HPColorsPreviewCanvas');
  for(const name of ['Empty','Fill']) assert.deepEqual(oldGrid.boxes(find('HPColorsPreviewPip'+name)),oldGrid.boxes(pipLayer(fx,name)),name);
  assert.equal(oldGrid.rims(find('HPColorsPreviewPipOutline')).length,10,'one rim per box (px geometry follows each measured primary)');
  assert.equal(find('HPColorsPreviewPipGrid').style.height,pipLayer(fx,'Empty').GetParent().style.height);
  for(const name of ['HPColorsV3BarOld','HPColorsV3BarPips']) assert.equal(canvas.BHasClass(name),fx.root.BHasClass(name),name);
  assert.equal(computed(find('HPColorsPreviewPipGrid'),'visibility'),'visible');assert.equal(computed(find('HPColorsPreviewBarInner'),'opacity'),'0');
  fx.edit('barStyle','original');
  for(const id of ['HPColorsPreviewBarInner','HPColorsPreviewBarLines','HPColorsPreviewBarOutline']) assert.equal(computed(find(id),'opacityMask'),MASK,id);
  assert.equal(computed(find('HPColorsPreviewBar'),'opacityMask'),computed(fx.primary,'opacityMask'));
  assert.equal(computed(find('HPColorsPreviewPipGrid'),'visibility'),'collapse');
  fx.edit('barStyle','none');assert.equal(computed(find('HPColorsPreviewBarInner'),'opacityMask'),undefined);
});
test('ticket 20: shake strength swaps the motion-frame keyframes at every level, off stops it, default keeps the native wiggle',()=>{
  const fx=fixture({classes:['player','enemy','active_damage']});fx.advance(600);
  const rows=fx.menu.harness.$.HPColorsV3Settings.controls;
  const strength=rows.find(r=>r.key==='damageShakeStrength'),enabled=rows.find(r=>r.key==='damageShakeEnabled');
  assert.deepEqual(plain([strength.bounds,strength.step,strength.unit,strength.side,strength.page,strength.level]),[[1,10],1,'deg','shared','Bar','advanced']);
  assert.deepEqual(plain([enabled.side,enabled.page,enabled.level]),['shared','Bar','basic']);
  assert.deepEqual(shakeClasses(fx.root),[],'default strength 3 adds no class');
  assert.equal(computed(fx.motion,'animationName'),'active_damage_wiggle');
  assert.equal(keyframes('active_damage_wiggle').stops['50%'].transform,'rotateZ(-3deg) skew(0deg)');
  for(let n=1;n<=10;n++) {
    fx.edit('damageShakeStrength',n);fx.advance(150);
    const name=n===3?'active_damage_wiggle':'HPColorsV3Shake'+n;
    assert.deepEqual(shakeClasses(fx.root),n===3?[]:['HPColorsV3Shake'+n],'one class at '+n);
    assert.equal(computed(fx.motion,'animationName'),name,'strength '+n);
    assert.equal(computed(fx.motion,'animationDuration'),'0.2s');
    const frames=keyframes(name).stops;
    assert.deepEqual(plain(Object.keys(frames)),['0%','50%','100%']);
    assert.equal(frames['0%'].transform,'rotateZ(0deg)');assert.equal(frames['100%'].transform,'rotateZ(0deg)');
    assert.equal(frames['50%'].transform,`rotateZ(-${n}deg) skew(0deg)`,'v2 hpv2_shake_'+n+' amplitude');
  }
  fx.edit('damageShakeEnabled',false);fx.advance(150);
  assert.deepEqual(shakeClasses(fx.root),['HPColorsV3ShakeOff']);assert.equal(computed(fx.motion,'animationName'),'none');
  // Dependent rows: strength is greyed while shake is off, so this edit is refused and 10 stays.
  fx.edit('damageShakeStrength',8);fx.advance(150);
  assert.deepEqual(shakeClasses(fx.root),['HPColorsV3ShakeOff'],'strength is ignored while shake is off');
  assert.equal(latestPublishedConfig(fx.menu.harness).settings.shared.damageShakeStrength,10,'greyed strength keeps its value');
  fx.h.root.RemoveClass('active_damage');assert.equal(computed(fx.motion,'animationName'),undefined,'no shake without damage');
  fx.h.root.AddClass('active_damage');
  fx.edit('damageShakeEnabled',true);fx.advance(150);assert.equal(computed(fx.motion,'animationName'),'HPColorsV3Shake10');
  // A late objective class on the carrier beats the shake class in CSS before the next classification.
  fx.h.root.AddClass('building');assert.equal(computed(fx.motion,'animationName'),'none','objective rules follow the shake rules');
  fx.h.root.RemoveClass('building');
  fx.edit('enabled',false);fx.advance(150);
  assert.deepEqual(shakeClasses(fx.root),[],'master off releases the class');
  assert.ok(fx.status.GetParent()!==fx.motion);assert.equal(computed(fx.status,'animationName'),'active_damage_wiggle','native wiggle returns');
});
test('ticket 20: name tilt is level by default, rotates after offset, alignment and OLD lift, is shared by both sides, and releases exactly',()=>{
  const net=network(),fx=fixture({network:net,nativeStyles:{name:{transform:'rotateZ(-2deg)'}}}),ally=fixture({network:net,classes:['player','friend']});
  net.advance(600);
  const row=fx.menu.harness.$.HPColorsV3Settings.controls.find(r=>r.key==='nameTilt');
  assert.deepEqual(plain([row.bounds,row.step,row.default,row.unit,row.side,row.page,row.level]),[[-360,360],1,0,'deg','shared','Name','advanced']);
  assert.equal(fx.name.style.transform,'rotateZ(-2deg)','captured native inline is untouched at the default');
  assert.equal(ally.name.style.transform,undefined);assert.equal(computed(ally.name,'transform'),'none','default name is level like v2');
  fx.edit('nameTilt',15);net.advance(150);
  for(const bar of [fx,ally]) {assert.equal(bar.name.style.transform,'rotateZ(15deg)');assert.equal(computed(bar.name,'transform'),'rotateZ(15deg)');}
  fx.edit('nameOffsetX',12);fx.edit('nameOffsetY',-6);net.advance(150);
  assert.deepEqual(position(fx.name.style.transform),[12,-6]);assert.match(fx.name.style.transform,/\) rotateZ\(15deg\)$/);
  assert.equal(ally.name.style.transform,'rotateZ(15deg)','side offsets stay per side');
  fx.edit('nameAlign','left');net.advance(150);assert.match(fx.name.style.transform,/^translate3d\(.*\) rotateZ\(15deg\)$/);
  fx.edit('nameAlign','center');fx.edit('nameOffsetX',0);fx.edit('nameOffsetY',0);
  engineLines(fx,4246);fx.edit('barStyle','old');net.advance(150);
  assert.deepEqual(position(fx.name.style.transform),[0,-14.4]);assert.match(fx.name.style.transform,/\) rotateZ\(15deg\)$/,'tilt follows the OLD lift');
  fx.edit('barStyle','original');net.advance(150);assert.equal(fx.name.style.transform,'rotateZ(15deg)','V2 keeps the tilt');
  fx.edit('nameTilt',-360);net.advance(150);assert.equal(ally.name.style.transform,'rotateZ(-360deg)');
  fx.edit('nameVisible',false,'ally');net.advance(150);
  assert.equal(computed(ally.name,'visibility'),'collapse');assert.equal(ally.name.style.transform,'','hidden names release their tilt');
  fx.edit('nameTilt',0);net.advance(150);
  assert.equal(fx.name.style.transform,'rotateZ(-2deg)','tilt 0 restores the captured inline value exactly');
  fx.edit('nameTilt',30);net.advance(150);assert.equal(fx.name.style.transform,'rotateZ(30deg)');
  fx.edit('enabled',false);net.advance(150);
  assert.equal(fx.name.style.transform,'rotateZ(-2deg)','master off restores the captured inline value');
  assert.equal(ally.name.style.transform,'');assert.equal(computed(ally.name,'transform'),'rotateZ(-4deg)','master off returns the stock tilt');
});
// Ticket 51 (Discord, FireworkPolymer, 2026-11-09): "add health percentage … the hero has 2000 hp, then 200 would be 200/10%".
test('ticket 51: HP number format adds the bar health percent after the number, or shows it alone, and releases exactly',()=>{
  const net=network(),fx=fixture({network:net}),ally=fixture({network:net,classes:['player','friend']});
  net.advance(600);
  const rows=fx.menu.harness.$.HPColorsV3Settings.controls.filter(r=>r.key==='hpTextFormat');
  assert.deepEqual(plain(rows.map(r=>[r.side,r.default,r.page,r.level])),[['enemy','number','HP Text','basic'],['ally','number','HP Text','basic']]);
  const pct=fx.row.FindChild('HPColorsV3HPPercent');
  assert.ok(pct,'the overlay row carries the owned percent label');
  assert.ok(fx.value.GetParent()===fx.row);
  assert.equal(computed(pct,'visibility'),'collapse','Number (default) shows no percent');
  assert.equal(fx.root.BHasClass('HPColorsV3HPPercent'),false);assert.equal(pct.text,'');
  const row=fx.row.style.transform;
  fx.setHealth(10);fx.edit('hpTextFormat','both');net.advance(600);
  assert.equal(pct.text,'/ 10%');assert.equal(computed(pct,'visibility'),'visible');assert.notEqual(computed(fx.value,'visibility'),'collapse');
  const order=fx.row.Children();assert.ok(order.indexOf(fx.value)<order.indexOf(pct),'number first, then the percent');
  for(const key of ['washColor','fontFamily','fontSize','padding','marginRight']) assert.equal(pct.style[key],fx.value.style[key],key+' matches the number');
  assert.equal(computed(ally.row.FindChild('HPColorsV3HPPercent'),'visibility'),'collapse','enemy format does not touch allies');
  for(const [health,text] of [[100,'/ 100%'],[55.4,'/ 55%'],[0.3,'/ 1%']]) {fx.setHealth(health);net.advance(600);assert.equal(pct.text,text,String(health));}
  fx.setHealth(10);fx.edit('hpTextTilt',20);net.advance(600);
  assert.ok(!fx.value.style.transform,'with a percent the row turns, not each label');assert.match(fx.row.style.transform,/ rotateZ\(20deg\)$/);
  fx.edit('hpTextFormat','percent');net.advance(600);
  assert.equal(pct.text,'10%');assert.equal(computed(fx.value,'visibility'),'collapse','Percent hides the number');assert.equal(computed(pct,'visibility'),'visible');
  fx.h.root.AddClass('unkillable');net.advance(600);assert.equal(computed(pct,'visibility'),'collapse','unkillable hides the percent like the number');
  fx.h.root.RemoveClass('unkillable');fx.edit('hpTextFormat','number');net.advance(600);
  assert.equal(computed(pct,'visibility'),'collapse');assert.notEqual(computed(fx.value,'visibility'),'collapse');
  assert.equal(fx.value.style.transform,'rotateZ(20deg)','Number keeps the per-label tilt');assert.doesNotMatch(fx.row.style.transform,/rotateZ/);
  fx.edit('hpTextTilt',0);fx.edit('hpTextFormat','both');net.advance(600);assert.equal(fx.row.style.transform,row,'no tilt: the row keeps its geometry translate');
  fx.edit('hpTextVisible',false);net.advance(600);
  assert.ok(fx.value.GetParent()===fx.info,'Custom HP number off returns the number');assert.equal(computed(pct,'visibility'),'collapse');assert.ok(!pct.style.fontSize);
  fx.edit('hpTextVisible',true);net.advance(600);assert.equal(pct.text,'/ 10%');
  fx.edit('enabled',false);net.advance(600);
  assert.equal(fx.root.BHasClass('HPColorsV3HPPercent'),false);assert.equal(computed(pct,'visibility'),'collapse');assert.ok(!pct.style.washColor);
});
test('ticket 20: rejuvenator tilt keeps its 6 degree default and follows runtime edits',()=>{
  const fx=fixture({prepare:enginePickups});fx.advance(1800);const {rejuv}=fx.parts;
  assert.equal(rejuv.style.transform,'rotateZ(6deg)');
  fx.edit('rejuvTilt',-33);fx.advance(150);assert.equal(rejuv.style.transform,'rotateZ(-33deg)');
  fx.edit('enabled',false);fx.advance(150);assert.equal(rejuv.style.transform,'rotateZ(11deg)','captured native inline restored');
});
// Audit 20 P2/P3: root-local damage and exclusions, full animation shape and frame sizing.
test('audit 20: damage shake keeps the stock repeat, easing, duration and a full-canvas frame at every strength, root-local or ancestor damage',()=>{
  const fx=fixture();fx.advance(600);
  assert.equal(computed(fx.motion,'width'),'100%');assert.equal(computed(fx.motion,'height'),'100%');
  assert.equal(computed(fx.motion,'overflow'),'noclip');assert.equal(computed(fx.motion,'horizontalAlign'),'center');assert.equal(computed(fx.motion,'verticalAlign'),'top');
  for(const placement of ['ancestor','root']) {
    const carrier=placement==='root'?fx.root:fx.h.root;
    for(let n=1;n<=10;n++) {
      fx.edit('damageShakeStrength',n);fx.advance(150);
      assert.equal(computed(fx.motion,'animationName'),undefined,'no shake before damage');
      carrier.AddClass('active_damage');
      assert.equal(computed(fx.motion,'animationName'),n===3?'active_damage_wiggle':'HPColorsV3Shake'+n,placement+' damage at '+n);
      assert.equal(computed(fx.motion,'animationIterationCount'),'infinite');
      assert.equal(computed(fx.motion,'animationTimingFunction'),'ease-out');
      assert.equal(computed(fx.motion,'animationDuration'),'0.2s');
      carrier.RemoveClass('active_damage');
    }
    fx.edit('damageShakeEnabled',false);fx.advance(150);carrier.AddClass('active_damage');
    assert.equal(computed(fx.motion,'animationName'),'none',placement+' off');
    carrier.RemoveClass('active_damage');fx.edit('damageShakeEnabled',true);fx.edit('damageShakeStrength',3);fx.advance(150);
  }
});
// Ticket 21: text outline widths and name/HP-text alignment (v2 applyTextOutline, applyPlayerName, positionReadout).
const ALIGNS=[['left',1,'right'],['center',0.5,'center'],['right',0,'left']];
function textBars() {
  const net=network(),enemy=fixture({network:net}),ally=fixture({network:net,classes:['player','friend']});
  net.advance(600);enemy.edit('hpTextVisible',true,'ally');net.advance(1600);
  return {net,enemy,ally,bars:[['enemy',enemy],['ally',ally]]};
}
test('ticket 21: name LEFT/CENTER/RIGHT on both sides grows from canvas centre plus offset, with tilt after the translate and the OLD lift',()=>{
  const {net,enemy,ally,bars}=textBars();
  const offsets={enemy:[12,-6],ally:[-20,9]};
  for(const [side] of bars) {enemy.edit('nameOffsetX',offsets[side][0],side);enemy.edit('nameOffsetY',offsets[side][1],side);}
  enemy.edit('nameTilt',15);
  for(const old of [false,true]) {
    if(old) {engineLines(enemy,4246);engineLines(ally,4246);enemy.edit('barStyle','old');}
    for(const [align,q,panelAlign] of ALIGNS) for(const [side,bar] of bars) {
      enemy.edit('nameAlign',align,side);net.advance(150);
      const at=side+' '+align+(old?' OLD':''),config=latestPublishedConfig(enemy.menu.harness).settings.side[side];
      const anchor=Math.min(Math.max(100+offsets[side][0]+(2*q-1)*5,q*50),200-(1-q)*50);
      const lift=old?3*6*config.barHeight/18:0;
      const [x,y]=position(bar.name.style.transform);
      // The tilt turns the offset with it: the saved offset is written as it is, unless that draws the name past the
      // canvas, then the drawn place is held at the edge (50 x 16 name, stock place at 45).
      const spin=(a,b)=>{const c=Math.cos(Math.PI/12),s=Math.sin(Math.PI/12);return [a*c-b*s,a*s+b*c];};
      const spun=spin(anchor-q*200,offsets[side][1]-lift),hold=(v,low,high)=>Math.min(Math.max(v,low),high);
      const drawn=[hold(q*200+spun[0],q*50,200-(1-q)*50)-q*200,hold(45+spun[1],0,210-16)-45],got=spin(x,y);
      assert.ok(Math.abs(got[0]-drawn[0])<1e-3&&Math.abs(got[1]-drawn[1])<1e-3,at+' drawn='+got+' want='+drawn);
      if(Math.abs(drawn[0]-spun[0])<1e-9&&Math.abs(drawn[1]-spun[1])<1e-9){
        assert.ok(Math.abs(x-(anchor-q*200))<1e-6,at+' x='+x);assert.ok(Math.abs(y-(offsets[side][1]-lift))<1e-6,at+' y='+y);
      }
      assert.match(bar.name.style.transform,/\) rotateZ\(15deg\)$/,at);
      assert.equal(bar.name.style.horizontalAlign,panelAlign,at);assert.equal(bar.name.style.textAlign,panelAlign,at+' text grows the same way');
      assert.equal(computed(bar.name,'textAlign'),panelAlign,at);
    }
  }
  enemy.edit('nameAlign','right');enemy.measure(enemy.name,90,16);enemy.edit('nameOffsetX',200);net.advance(1600);
  const far=position(enemy.name.style.transform),turn=Math.PI/12; // drawn x: the offset turns with the 15 degree tilt
  assert.ok(Math.abs(far[0]*Math.cos(turn)-far[1]*Math.sin(turn)-110)<1e-3,'grow-right names clamp their far edge to the canvas, where drawn: '+far);
  enemy.edit('enabled',false);net.advance(150);
  for(const [side,bar] of bars) {
    assert.ok(!bar.name.style.transform,side);assert.equal(computed(bar.name,'transform'),'rotateZ(-4deg)',side);
    assert.equal(computed(bar.name,'horizontalAlign'),'center',side);assert.equal(computed(bar.name,'textAlign'),'center',side);
  }
});
test('ticket 21: HP text LEFT/CENTER/RIGHT on both sides keeps one anchor point under offsets, tilt and pulse offsets; the row aligns natively',()=>{
  const {net,enemy,bars}=textBars();
  const offsets={enemy:[-20,30,20],ally:[15,-10,-45]};
  function sample(bar) {
    const out={};
    for(const [align,q,panelAlign] of ALIGNS) {
      enemy.edit('hpTextAlign',align,bar===enemy?'enemy':'ally');net.advance(150);
      const [x,y]=position(bar.row.style.transform);
      assert.equal(bar.row.style.horizontalAlign,panelAlign,align);
      out[align]={point:x+q*200,y};
    }
    // v2: every mode keeps the text, inside the 4px row padding, at the same point.
    assert.ok(Math.abs(out.center.point-(out.left.point-4))<1e-6,JSON.stringify(out));
    assert.ok(Math.abs(out.right.point-(out.left.point-8))<1e-6,JSON.stringify(out));
    assert.equal(out.left.y,out.center.y);assert.equal(out.left.y,out.right.y);
    return out;
  }
  for(const [side,bar] of bars) {
    const base=sample(bar),config=()=>latestPublishedConfig(enemy.menu.harness).settings.side[side];
    enemy.edit('hpTextOffsetX',offsets[side][0],side);enemy.edit('hpTextOffsetY',offsets[side][1],side);enemy.edit('hpTextTilt',offsets[side][2],side);
    const moved=sample(bar),sx=config().barWidth/79,sy=config().barHeight/18;
    assert.ok(Math.abs(moved.left.point-base.left.point-(offsets[side][0]-(side==='enemy'?18:0))*sx)<1e-6,side+' x offset scales with bar width');
    assert.ok(Math.abs(moved.left.y-base.left.y-(offsets[side][1]-(side==='enemy'?14:0))*sy)<1e-6,side+' y offset scales with bar height');
    assert.equal(bar.value.style.transform,'rotateZ('+offsets[side][2]+'deg)',side+' tilt stays on the label');
    enemy.edit('hpTextOffsetX',334,side);
    for(const [align,q] of ALIGNS) {enemy.edit('hpTextAlign',align,side);net.advance(150);assert.equal(position(bar.row.style.transform)[0],q===1?0:q===0.5?86:172,side+' '+align+' clamps inside the canvas');}
  }
  enemy.edit('hpTextOffsetX',-20);enemy.edit('pulseReadout',true);enemy.edit('pulseReadoutModifiers',true);enemy.edit('pulseReadoutOffsetX',-40);enemy.edit('pulseReadoutOffsetY',-12);
  enemy.setHealth(10);net.advance(150);
  const pulse=sample(enemy),sx=latestPublishedConfig(enemy.menu.harness).settings.side.enemy.barWidth/79;
  enemy.setHealth(60);net.advance(150);
  const calm=sample(enemy);
  assert.ok(Math.abs(pulse.right.point-calm.right.point+20*sx)<1e-6,'pulse HP text uses its own offset with the same alignment');
  enemy.edit('enabled',false);net.advance(150);
  for(const [side,bar] of bars) {assert.ok(bar.value.GetParent()===bar.info,side);assert.ok(!bar.row.style.transform,side);}
});
test('ticket 21: default outlines never own text-shadow; changed widths release to the exact captured inline or stock stylesheet value',()=>{
  const net=network(),captured={value:{textShadow:'1px 2px 3px 4 #ABCDEF'},name:{textShadow:'0px 0px 0px 6 #10130Dee'}};
  const enemy=fixture({network:net,nativeStyles:captured}),ally=fixture({network:net,classes:['player','friend']});
  const writes={};for(const [side,bar] of [['enemy',enemy],['ally',ally]]) writes[side]={value:bar.value.styleWrites.length,name:bar.name.styleWrites.length};
  net.advance(600);enemy.edit('hpTextVisible',true,'ally');net.advance(1500);
  const bars=[['enemy',enemy],['ally',ally]];
  for(const [side,bar] of bars) {
    assert.deepEqual(bar.value.styleWrites.slice(writes[side].value).filter(w=>w.property==='textShadow'),[],side+' HP text at width 5');
    assert.deepEqual(bar.name.styleWrites.slice(writes[side].name).map(w=>w.property),[],side+' name at defaults is never owned (v2 skip)');
  }
  function stock(at) {
    assert.equal(enemy.value.style.textShadow,captured.value.textShadow,at);assert.equal(enemy.name.style.textShadow,captured.name.textShadow,at);
    assert.ok(!ally.value.style.textShadow,at);assert.ok(!ally.name.style.textShadow,at);
    assert.equal(computed(ally.value,'textShadow'),'0px 0px 0px 5.0 offBlack',at);assert.equal(computed(ally.name,'textShadow'),'0px 0px 0px 4.0 offBlack&ee',at);
  }
  stock('defaults');
  const change=width=>{for(const [side] of bars){enemy.edit('hpTextOutline',width,side);enemy.edit('nameOutline',width,side);}net.advance(150);};
  change(7.5);assert.equal(ally.name.style.textShadow,'0px 0px 0px 7.5 #10130Dee');
  change(5);stock('width back to 5');
  for(const [side] of bars) enemy.edit('nameSize',20,side);net.advance(150);stock('name owned by size alone');
  change(0);assert.equal(enemy.value.style.textShadow,'0px 0px 0px 0 #10130D');
  enemy.edit('enabled',false);net.advance(150);stock('master off');
  enemy.api.stop();enemy.api.start();ally.api.stop();ally.api.start();net.advance(600);stock('restart while off');
  enemy.edit('enabled',true);net.advance(150);enemy.edit('hpTextVisible',false);enemy.edit('hpTextVisible',false,'ally');enemy.edit('nameVisible',false);enemy.edit('nameVisible',false,'ally');net.advance(150);
  stock('features off');
});
// Audit 21 P2: live 6779 opacity-0 panels report width 0. Like v2 (applyPlayerName 1980-1991,
// positionReadout 1702-1707) the last laid name/row size holds the clamp; unmeasured panels defer.
test('audit 21: a fading, unlaid or replaced name keeps its last laid clamp and recovers on the next laid sample',()=>{
  const fx=fixture();fx.advance(600);fx.edit('nameAlign','right');fx.edit('nameOffsetX',200);fx.advance(1600);
  assert.equal(position(fx.name.style.transform)[0],150,'laid 50px name clamps its far edge');
  fx.h.root.AddClass('NameFaded');fx.measure(fx.name,0,0);fx.advance(1600);
  assert.equal(position(fx.name.style.transform)[0],150,'a fading name (width 0) keeps the last laid clamp');
  fx.h.root.RemoveClass('NameFaded');fx.measure(fx.name,90,16);fx.advance(1600);
  assert.equal(position(fx.name.style.transform)[0],110,'recovery re-measures');
  const old=fx.name,parent=old.GetParent();old.DeleteAsync(0);
  const fresh=new MockPanel('Label',fx.stage,'name');fx.measure(fresh,0,0);fx.advance(1100);fx.advance(1600);
  assert.ok(fresh.GetParent()===parent,'replacement name adopted');
  assert.doesNotMatch(String(fresh.style.transform||''),/translate3d/,'an unmeasured replacement defers placement instead of reusing the old size');
  fx.measure(fresh,40,16);fx.advance(1600);
  assert.equal(position(fresh.style.transform)[0],160,'replacement places from its own measurement');
});
test('ticket 22: SHOW BOUNDS outlines customized world canvases outside the motion frame; off, master off and closed kinds stay stock',()=>{
  const net=network(),fx=fixture({network:net,classes:['player','enemy','active_damage']}),npc=fixture({network:net,classes:['creature','enemy']});
  const boss=fixture({network:net,classes:['boss_tier1','enemy']});
  net.advance(600);
  const bounds=fx.root.FindChild('HPColorsV3CanvasBounds');
  assert.ok(bounds,'static rim in the shipped overlay');assert.ok(bounds.GetParent()===fx.root,'outside the shaking motion frame');
  assert.equal(computed(bounds,'visibility'),'collapse','hidden by default');assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),false);
  const settingsBefore=JSON.stringify(latestPublishedConfig(fx.menu.harness).settings),revisionBefore=latestPublishedConfig(fx.menu.harness).revision;
  const toggle=toggleBounds(fx.menu);net.advance(150);
  assert.equal(toggle.BHasClass('Checked'),true);
  const wire=latestPublishedConfig(fx.menu.harness);
  assert.equal(wire.showBounds,true);assert.ok(wire.revision>revisionBefore,'monotonic revision');
  assert.equal(JSON.stringify(wire.settings),settingsBefore,'settings untouched');
  assert.equal(fx.menu.harness.contextPanel.FindChildTraverse('HPColorsUndoButton').enabled,false,'no Undo entry');
  assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),true);
  for(const [key,value] of [['visibility','visible'],['width','100%'],['height','100%'],['border','1px solid #5fe69e'],['zIndex','100']])
    assert.equal(computed(bounds,key),value,key);
  assert.equal(computed(fx.motion,'animationName'),'active_damage_wiggle','the frame shakes; the rim does not');
  assert.equal(npc.root.BHasClass('HPColorsV3Bounds'),false,'closed NPC gate keeps the stock canvas');
  assert.equal(computed(npc.root.FindChild('HPColorsV3CanvasBounds'),'visibility'),'collapse');
  npc.edit('objectiveEnabled',true);npc.edit('neutralEnabled',true);net.advance(1200);
  assert.equal(npc.root.BHasClass('HPColorsV3Bounds'),false,'NPC bars are never customized, whatever gate is open');
  assert.equal(boss.root.BHasClass('HPColorsV3Bounds'),true,'an opened gate outlines that kind too');
  fx.edit('enabled',false);net.advance(150);
  assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),false,'master off releases');assert.equal(computed(bounds,'visibility'),'collapse');
  assert.equal(latestPublishedConfig(fx.menu.harness).showBounds,true,'the toggle survives master off');
  fx.edit('enabled',true);net.advance(150);assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),true);
  toggleBounds(fx.menu);net.advance(150);
  assert.equal(toggle.BHasClass('Checked'),false);
  assert.deepEqual(Object.keys(latestPublishedConfig(fx.menu.harness)).sort(),['epoch','magic','revision','settings'],'off sends the plain settings envelope');
  for(const target of [fx,npc,boss]){assert.equal(target.root.BHasClass('HPColorsV3Bounds'),false);assert.equal(computed(target.root.FindChild('HPColorsV3CanvasBounds'),'visibility'),'collapse');}
});
test('ticket 22: SHOW BOUNDS resets with a restarted menu and with a stopped renderer, and is never part of world settings',()=>{
  const net=network(),fx=fixture({network:net});net.advance(600);
  toggleBounds(fx.menu);net.advance(150);assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),true);
  // Validation sees only settings: a showBounds key inside settings is not a setting at all.
  const bogus=JSON.parse(JSON.stringify(latestPublishedConfig(fx.menu.harness).settings));bogus.shared.showBounds=true;
  assert.equal(fx.menu.harness.$.HPColorsV3Settings.validate(bogus),true);
  assert.equal(Object.hasOwn(fx.menu.harness.$.HPColorsV3Settings.defaults.shared,'showBounds'),false,'no schema row');
  fx.api.stop();assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),false,'stop releases');
  fx.api.start();net.advance(2000);assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),true,'a restarted world asks again and gets the session state');
  // A new game process means a new menu context with no remembered toggle.
  const old=fx.menu;mountMenu(net);old.harness.scheduler.jobs.length=0;net.advance(1200);
  assert.equal(fx.menu.harness.contextPanel.FindChildTraverse('HPColorsShowBoundsToggle').BHasClass('Checked'),false);
  assert.equal(latestPublishedConfig(fx.menu.harness).showBounds,undefined);
  assert.equal(fx.root.BHasClass('HPColorsV3Bounds'),false,'world follows the new publisher');
});
// Live 6782 preview report: the preview must place the HP number and name exactly where a world bar
// with the same settings puts them, on both sides, every alignment and every BAR STYLE, including
// ENEMY -> ALLY -> ENEMY switches with different per-side settings.
test('live 6782 parity: preview HP number and name positions equal the world bar on both sides, all aligns, V1/V2/OLD, across side switches',()=>{
  const net=network(),enemy=fixture({network:net,classes:['player','enemy']}),ally=fixture({network:net,classes:['player','friend']});
  const menu=net.menu,find=id=>menu.harness.contextPanel.FindChildTraverse(id);
  modelPreviewLayout({find},1);
  runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate',''),menu.context);
  // The world fixtures measure their text like the preview model (name 56x20, HP row 36x28 canvas px).
  for(const fx of [enemy,ally]){fx.measure(fx.name,56,20);fx.measure(fx.row,36,28);engineLines(fx,1000);}
  net.advance(1800);
  const edit=(key,value,side)=>editMenu(menu,key,value,side);
  for(const side of ['enemy','ally']){edit('hpTextVisible',true,side);edit('nameColorEnabled',true,side);}
  edit('hpTextOffsetX',-7,'enemy');edit('hpTextOffsetY',5,'enemy');edit('nameOffsetX',9,'enemy');edit('nameOffsetY',-4,'enemy');
  edit('hpTextOffsetX',11,'ally');edit('hpTextOffsetY',-3,'ally');edit('nameOffsetX',-13,'ally');edit('nameOffsetY',6,'ally');
  const preview={name:find('HPColorsPreviewName'),row:find('HPColorsPreviewReadoutLine'),value:find('HPColorsPreviewHpText')};
  const showSide=side=>{find(side==='enemy'?'HPColorsPreviewSideOptionEnemy':'HPColorsPreviewSideOptionAlly').events.onactivate();net.advance(1600);};
  const same=(fx,label)=>{
    assert.equal(menu.harness.$.HPColorsV3Preview.inspect().status.indexOf('unavailable'),-1,label+' preview painted');
    for(const key of ['transform','horizontalAlign','textAlign'])assert.equal(preview.name.style[key],fx.name.style[key],label+' name '+key);
    for(const key of ['transform','horizontalAlign'])assert.equal(preview.row.style[key],fx.row.style[key],label+' HP row '+key);
    assert.ok(preview.value.GetParent()===preview.row,label+' HP number adopted into the row');
    assert.ok(/translate3d/.test(fx.row.style.transform||''),label+' world row placed');
  };
  for(const style of ['none','original','old']){
    edit('barStyle',style);
    for(const [enemyAlign,allyAlign] of [['left','right'],['center','left'],['right','center']]){
      edit('nameAlign',enemyAlign,'enemy');edit('hpTextAlign',enemyAlign,'enemy');edit('nameAlign',allyAlign,'ally');edit('hpTextAlign',allyAlign,'ally');
      for(const side of ['enemy','ally','enemy']){showSide(side);same(side==='enemy'?enemy:ally,style+' '+side+' '+(side==='enemy'?enemyAlign:allyAlign));}
    }
  }
  // Master off returns both to the stylesheet alignment without a paint failure.
  edit('enabled',false);net.advance(1600);
  assert.equal(enemy.row.style.horizontalAlign,'right');assert.equal(preview.row.style.horizontalAlign,'right');
  assert.equal(menu.harness.$.HPColorsV3Preview.inspect().status.indexOf('unavailable'),-1);
});
test('ticket 28: toggling labels releases visibility to native state classes, including unkillable HP text',()=>{
  const fx=fixture({prepare(parts,h){h.contextPanel.AddClass('ShowCriticalState');}});
  fx.advance(1600);
  for(const [label,state] of [['Critical','health_critical'],['Assassinate','health_assassinate'],['Unkillable','unkillable']]){
    const panel=fx.stage.FindChild(label+'Indicator'),key=label.toLowerCase();
    assert.equal(computed(panel,'visibility'),'collapse');
    fx.edit(key+'IndicatorVisible',false);fx.advance();
    fx.h.root.AddClass(state);
    assert.equal(computed(panel,'visibility'),'collapse');
    if(label==='Unkillable')assert.equal(computed(fx.value,'visibility'),'collapse','native unkillable hides the HP number even in the adopted readout');
    fx.edit(key+'IndicatorVisible',true);fx.advance();
    assert.equal(computed(panel,'visibility'),'visible');
    fx.h.root.RemoveClass(state);
    assert.equal(computed(panel,'visibility'),'collapse','show releases to CSS; it never forces a gameplay status on');
  }
});
test('audit 21: a pending max-width lease across reinclusion still widens the captured base, never its own write',()=>{
  let reject=false;
  const fx=fixture({nativeStyles:{name:{maxWidth:'210px'}},prepare(parts){
    const store=Object.assign({},parts.name.style);
    parts.name.style=new Proxy(store,{set(target,key,value){
      if(reject&&key==='maxWidth') throw new Error('native setter rejected');
      target[key]=value===null?'':value;return true;
    }});
  }});
  fx.advance(600);fx.edit('nameOutline',7.5);fx.advance(150);assert.equal(fx.name.style.maxWidth,'222px');
  reject=true;fx.api.stop();assert.equal(fx.name.style.maxWidth,'222px','release rejected: the lease stays pending');
  // The re-include stop and the new module's releases keep failing until its config arrives;
  // the new module still releases before it samples, so the base stays the native 210px.
  fx.boot.includeScripts();fx.advance(1200);assert.ok(fx.h.$.HPColorsV3Renderer.status.revision>=0,'config arrived over the pending lease');
  reject=false;fx.advance(600);
  assert.equal(fx.name.style.maxWidth,'222px','the persisted ledger capture (210) stays the base');
  fx.edit('enabled',false);fx.advance(150);assert.equal(fx.name.style.maxWidth,'210px');
});

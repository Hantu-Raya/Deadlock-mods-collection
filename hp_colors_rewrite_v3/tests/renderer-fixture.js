'use strict';
// World-bar fixture shared by the renderer suites: menu, relay, instrumented overlay panels.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, parseLayout, createVmContext, runInVm, MockPanel, sourceRoot, toWire } = require('./boot-layout');
const { computed } = require('./style-cascade');
const oldGrid = require('./old-grid');

const COUNTED = ['traversal','parentReads','parentWrites','classReads','classWrites','styleReads','styleWrites','textReads','textWrites','layoutWidthReads','layoutOtherReads','jsonParses'];
const MAGIC = 'HP_COLORS_V3_CONFIG';
function network() {
  const net = { menu: null, worlds: [], broadcasts: [] };
  net.broadcast = message => {
    const raw = toWire(message);
    net.broadcasts.push(raw);
    for (const target of [net.menu && net.menu.harness, ...net.worlds].filter(Boolean)) {
      if (target.noConfig && raw.includes(MAGIC)) continue;
      for (const entry of [...target.handlerEntries]) if (entry.channel === 'ClientUI_FireOutput') entry.fn(raw);
    }
  };
  net.advance = ms => {
    for (const world of net.worlds) world.scheduler.runFor(ms,10000);
    if (net.menu) net.menu.harness.scheduler.runFor(ms,10000);
  };
  return net;
}
function mountMenu(net, options = {}) {
  if (net.menu) net.menu.harness.contextPanel.valid = false;
  const menu = loadLayout('hud_escape_menu.xml', { transformScript: options.transformScript });
  net.menu = menu;
  menu.harness.$.DispatchEvent = (event,raw) => {
    menu.harness.dispatches.push([event,raw]);
    if (event === 'ClientUI_FireOutput') net.broadcast(raw);
    return true;
  };
  menu.includeScripts(); menu.onload();
  return menu;
}
function editMenu(menu,key,value,side = 'enemy') {
  const row = menu.harness.$.HPColorsV3Settings.controls.find(r => r.key === key && (r.side === side || r.side === 'shared'));
  assert.ok(row,key);
  let id = row.type === 'boolean' ? row.toggleId : row.type === 'color' ? row.hexId : row.type === 'number' ? row.entryId : row.id;
  let event = 'ontextentrysubmit';
  if (row.type === 'enum' && row.kind === 'segment') { id = row.options.find(o => o.value === value).id; event = 'onactivate'; }
  const panel = menu.harness.contextPanel.FindChildTraverse(id);
  assert.ok(panel,id);
  if (row.type === 'boolean') {
    if (panel.BHasClass('Checked') === value) return;
    event = 'onactivate';
  } else if (row.type === 'enum' && row.kind !== 'segment') {
    panel.SetSelected(panel.FindDropDownMenuChild(row.options.find(o => o.value === value).id)); event = 'oninputsubmit';
  } else if (row.type !== 'enum') panel.text = String(value);
  assert.equal(typeof panel.events[event],'function','real native control event bound');
  panel.events[event]();
}
function fixture(options = {}) {
  const net = options.network || network();
  if (!net.menu) mountMenu(net, options);
  const boot = loadLayout('unit_status_overlay_v2.xml', { transformScript: options.transformScript });
  const h = boot.harness, root = h.contextPanel;
  root.type = root.paneltype = 'ClientUIDialogPanel';
  h.root.classes = options.classes || ['player','enemy'];
  if (options.ancestor) {
    h.root.classes = ['CLASS_PLAYER'];
    new MockPanel('Higher', { classes: ['enemy'] }).add(h.root);
  }
  const stage = root.FindChild('HPColorsV3Stage');
  const unit = stage.FindChild('UnitStatus'), info = unit.FindChild('InfoHealthContainer'), stack = info.FindChild('UnitHealthbarsContainer');
  const primary = stack.FindChild('UnitHealthbar'), inner = primary.FindChild('UnitHealthbarInner');
  const fill = inner.FindChild('unit_healthbar_lagging'), shieldBar = stack.FindChild('UnitShieldbar');
  const motion = stage.FindChild('HPColorsV3MotionFrame'), row = motion.FindChild('HPColorsV3Readout').FindChild('HPColorsV3ReadoutAnchor').FindChild('HPColorsV3ReadoutRow');
  const parts = {status:unit,info,stack,primary,inner,fill,motion,nameFrame:motion.FindChild('HPColorsV3NameFrame'),row,anchor:row.GetParent(),
    value:info.FindChild('UnitHealthbarValue'),name:stage.FindChild('name'),lines:primary.FindChild('UnitHealthbarLines'),
    outline:primary.FindChild('HPColorsV3BarOutline'),healing:inner.FindChild('unit_healthbar_healing'),delta:inner.FindChild('unit_healthbar_delta'),
    shield:inner.FindChild('unit_healthbar_bullet_shield'),armor:inner.FindChild('unit_healthbar_ratking_armor'),
    deferred:inner.FindChild('unit_healthbar_deferred'),level:info.FindChild('HPColorsV3Level'),levelLabel:info.FindChildTraverse('unit_level_label'),
    ult:info.Children().find(panel=>panel.BHasClass('unit_info_panel'))};
  let canvasWidth = 200, canvasHeight = 210;
  function measure(panel,width,height,x=0,y=0,sx=2,sy=2) {
    panel.actualuiscale_x=sx; panel.actualuiscale_y=sy;
    panel.actuallayoutwidth=width*sx; panel.actuallayoutheight=height*sy; panel.actualxoffset=x*sx; panel.actualyoffset=y*sy;
  }
  function nativeLayout(full) {
    measure(unit,full?canvasWidth:100,full?canvasHeight:40,full?0:(canvasWidth-100)/2,full?0:65);
    measure(info,full?canvasWidth:100,full?canvasHeight:40); measure(stack,full?canvasWidth:100,full?canvasHeight:40);
    measure(primary,79,18,((full?canvasWidth:100)-79+13)/2,full?65:0);
  }
  measure(root,canvasWidth,canvasHeight); measure(stage,canvasWidth,canvasHeight); nativeLayout(false); measure(inner,69,12,6,3.5);
  for (const key of ['motion','anchor']) measure(parts[key],canvasWidth,canvasHeight);
  measure(parts.row,28,23); measure(parts.value,20,15); measure(parts.name,50,16);
  for (const key of ['shield','armor','healing','delta']) measure(parts[key],69,12);
  if(parts.level){measure(parts.level,21,21,27,67.5,1.25,3);parts.levelLabel.text='10';}
  parts.ultBackground=parts.ult.FindChild('unit_info_bg');parts.ultReady=parts.ultBackground.FindChild('unit_ult_ready_icon');
  measure(parts.ult,20,20,50,68,3,1.25);measure(parts.ultBackground,20,20);measure(parts.ultReady,20,20);
  measure(fill,69,12,0,0,1,1); fill.style.clip='rect(0%, 50%, 100%, 0%)';
  const nativeParent = unit.SetParent.bind(unit);
  unit.SetParent = parent => {nativeParent(parent); nativeLayout(parent===motion);};
  const resize = (width,height) => {canvasWidth=width;canvasHeight=height;measure(root,width,height);measure(stage,width,height);nativeLayout(unit.parent===motion);};
  if (options.inline) fill.style.washColor=options.inline;
  for (const [part,styles] of Object.entries(options.nativeStyles||{})) Object.assign(parts[part].style,styles);
  if (options.opacityUnlays) for (const panel of [inner,fill]) {
    const native = Object.getOwnPropertyDescriptor(panel,'actuallayoutwidth');
    Object.defineProperty(panel,'actuallayoutwidth',{...native,get() {
      const width=native.get.call(panel); return primary.style.opacity==='0'?0:width;
    }});
  }
  const duplicate = new MockPanel('Panel',shieldBar.FindChild('UnitHealthbarInner'),'unit_healthbar_lagging'); duplicate.style.washColor='#aabbcc';
  stack.children=[shieldBar,...stack.children.filter(p=>p!==shieldBar)];
  const {shield,armor}=parts;
  if (options.prepare) options.prepare(parts,h);
  function instrument(panel) {
    const nativeValid=panel.IsValid.bind(panel);
    panel.IsValid=()=>{h.operationCounts.validityCalls=(h.operationCounts.validityCalls||0)+1;return nativeValid();};
    for (const key of ['actualuiscale_x','actualuiscale_y']) {
      let value=panel[key];
      Object.defineProperty(panel,key,{configurable:true,get(){h.operationCounts.uiScaleReads=(h.operationCounts.uiScaleReads||0)+1;return value;},set(v){value=v;}});
    }
    for (const key of ['actualxoffset','actualyoffset','actuallayoutheight']) {
      let value=panel[key];
      Object.defineProperty(panel,key,{configurable:true,get() {h.operationCounts.layoutOtherReads=(h.operationCounts.layoutOtherReads||0)+1;return value;},set(v) {value=v;}});
    }
    for (const child of panel.children) instrument(child);
  }
  instrument(h.root);
  h.operationCounts.jsonParses = 0;
  boot.context.JSON = { stringify: JSON.stringify, parse(raw) { h.operationCounts.jsonParses++; return JSON.parse(raw); } };
  boot.context.Date = class extends boot.context.Date { static now() { h.operationCounts.clockReads=(h.operationCounts.clockReads||0)+1;return h.now; } };
  h.noConfig = options.deliver === false; net.worlds.push(h);
  const relayContexts = [], create = h.$.CreatePanel;
  h.$.CreatePanel = (type,parent,id) => {
    const panel = create(type,parent,id);
    instrument(panel);
    panel.BLoadLayout = url => {
      assert.equal(url,'file://{resources}/layout/hp_colors_v3_relay.xml');
      const tree = parseLayout(fs.readFileSync(path.join(sourceRoot,'panorama/layout/hp_colors_v3_relay.xml'),'utf8'));
      const context = createVmContext(h);
      context.$ = {...h.$,GetContextPanel: () => panel,DispatchEvent(event,raw) {
        assert.equal(event,'ClientUI_FireOutput');
        h.dispatches.push([event,raw,panel,panel.GetParent()]); net.broadcast(raw); return true;
      }};
      relayContexts.push(context);
      for (const include of tree.children.find(n => n.tag === 'scripts').children) {
        const file = include.attrs.src.replace('s2r://','').replace('.vjs_c','.js');
        runInVm(fs.readFileSync(path.join(sourceRoot,file),'utf8'),context,file);
      }
      return true;
    };
    return panel;
  };
  h.$.DispatchEvent = (event,panel) => {
    assert.notEqual(event,'ClientUI_FireOutput','dialog must never emit FireOutput');
    assert.equal(event,'Activated'); panel.events.onactivate(); return true;
  };
  h.GameUI.CustomUIConfig = () => { throw new Error('World config cannot be read'); };
  boot.includeScripts();
  net.broadcast(JSON.stringify({magic:'HPV3_PICKUP_SCAN_GATE',scan:true,localName:'LOCAL',since:0,at:h.now}));
  const api = h.$.HPColorsV3Renderer;
  // No onload is invoked: the included world_boot is the real startup seam.
  assert.equal(root.GetAttributeString('hpv3_renderer_boot',''),'ready');
  const advance = (ms = 150) => net.advance(ms);
  const edit = (key,value,side) => editMenu(net.menu,key,value,side);
  // Exact live 6779 format (console probe 2026-10-14): padded, with a trailing space.
  const setHealth = percent => { fill.style.clip = `rect( 0.0%, ${percent}%, 100.0%, 0.0%) `; };
  return {boot,net,get menu() { return net.menu; },h,root,stage,fill,inner,shield,armor,duplicate,api,advance,edit,setHealth,relayContexts,parts,...parts,resize,measure};
}
function allCoreFeatures(fx) {
  for (const side of ['enemy','ally']) {
    for (const key of ['barColorEnabled','barColorTeamHigh','barOutlineEnabled','barOutlineCustomColor','hpTextVisible','nameVisible','nameColorEnabled']) fx.edit(key,true,side);
    fx.edit('hpTextOutline',7.5,side); fx.edit('nameOutline',7.5,side);
  }
}
function labels(panel) {
  return (panel.paneltype==='Label'?[panel]:[]).concat(...panel.children.map(labels));
}
function position(value) {
  const match=/translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0px\)/.exec(value);
  assert.ok(match,value); return match.slice(1).map(Number);
}
// Live 6782 (HPV3 debug log 2026-10-15, enemy Celeste bot using Prismatic Guard): after the engine
// deletes a panel, every native write to it throws "Underlying panel is deleted!". The line builder
// (client.dll rva 0x1bf1590) deletes surplus UnitHealthbarLines children whenever the bar total
// (max HP or HP + barrier + delta) drops, so barrier hits, decay and expiry delete lines we wash.
function deleteLive(panel,throws) {
  panel.DeleteAsync(0);
  const dead=new Proxy({},{get:()=>undefined,set(){throws.count++;throw new Error('Underlying panel is deleted!');}});
  Object.defineProperty(panel,'style',{configurable:true,get:()=>dead,set(){}});
}
function barrierFixture() {
  const fx=fixture({prepare(parts){
    parts.engineLines=[];
    for(let i=1;i<=9;i++){const line=new MockPanel('Panel',parts.lines,'EngineLine'+i);line.AddClass(i%4?'line_small':'line_large');parts.engineLines.push(line);}
  }});
  fx.advance(1600);
  fx.edit('barColorEnabled',true);fx.edit('barColorMode','fixed');
  for(const key of ['barColorLow','barColorMid','barColorHigh']) fx.edit(key,'#2E5BFF');
  fx.edit('barWidth',98.75);fx.edit('barHeight',22.5);fx.edit('hpTextVisible',true);
  fx.advance(1600);
  const look=()=>({wash:fx.fill.style.washColor,scale:fx.primary.style.uiScaleX+', '+fx.primary.style.uiScaleY,adopted:fx.value.GetParent()===fx.row,
    lineWash:fx.engineLines.filter(line=>line.IsValid()).map(line=>line.style.washColor)});
  const custom=look();
  assert.equal(custom.wash,'#2E5BFF');assert.equal(custom.adopted,true);assert.ok(custom.lineWash.every(wash=>wash==='#000000'));
  // Engine barrier gain: the barrier layer follows the fill and the total grows by two lines.
  const gainBarrier=()=>{
    fx.setHealth(88);fx.shield.AddClass('HasHealth');fx.shield.style.clip='rect( 0.0%, 100.0%, 100.0%, 88.0%) ';
    for(let i=0;i<2;i++){const line=new MockPanel('Panel',fx.lines,'BarrierLine'+fx.engineLines.length);line.AddClass('line_small');fx.engineLines.push(line);}
  };
  return {fx,look,custom,gainBarrier};
}
// The stock root's children live in the owned stage; a caller may pass the stage itself.
function staged(panel) { return panel.FindChild('HPColorsV3Stage') || panel; }
function engineStamina(parts,h) {
  parts.stamina=staged(h.contextPanel).FindChild('StaminaContainer');
  parts.staminaPips=Array.from({length:4},(_,i)=>{
    const pip=new MockPanel('Panel',parts.stamina,'EngineStamina'+i);pip.AddClass('StaminaPip');pip.AddClass('StaminaRecentlyUsed');
    const icon=new MockPanel('Panel',pip,'EngineStaminaIcon'+i);icon.AddClass('StaminaPipIcon');
    return {pip,icon};
  });
  parts.staminaPips[1].pip.AddClass('PipEmpty');
  parts.staminaPips[2].icon.AddClass('StaminaRecentlyDepleted');
  parts.staminaPips[3].icon.AddClass('StaminaRecentlyUsed');
  parts.staminaPips[0].pip.RemoveClass('StaminaRecentlyUsed');
}
function enginePickups(parts,h) {
  const container=new MockPanel('Panel',staged(h.contextPanel).FindChild('StatusEffects'),'StatusEffectContainer');
  parts.pickups=['gunpower_pickup','movement_pickup','casting_pickup','survival_pickup'].map((name,i)=>{
    const icon=new MockPanel('Panel',container,'Pickup'+i);icon.AddClass(name);
    const inner=new MockPanel('Panel',icon,'StatusEffectInner'),border=new MockPanel('Panel',icon,'StatusEffectsBorder');
    const track=new MockPanel('Panel',icon,'StatusEffectCooldownOverlay');
    if(i===0)Object.assign(track.style,{washColor:'#445566',backgroundImage:'url("stock-track.vtex")',backgroundTextureSize:'32px',backgroundSize:'contain',zIndex:'-1'});
    track.style.clip='radial(50% 50%, 0deg, -123deg)';
    const glyph=new MockPanel('Image',inner,'StatusEffectImage');glyph.AddClass('statusEffectImage');
    Object.assign(icon.style,{width:'19px',height:'21px',margin:'1px 2px',transform:'rotateZ(3deg)'});
    inner.style.washColor='#AABBCC';border.style.washColor='#ABCDEF';border.style.clip='radial(50% 50%, 0deg, 123deg)';
    glyph.style.washColor='#112233';return {icon,inner,border,track,glyph};
  });
  parts.flame=staged(h.contextPanel).FindChild('KillStreakIndicator');
  parts.flame.style.preTransformScale2d='0.8';
  parts.rejuv=staged(h.contextPanel).FindChild('RejuvenatorActive');
  Object.assign(parts.rejuv.style,{transform:'rotateZ(11deg)',preTransformScale2d:'0.9'});
}
function openUnitGates(fx) {
  for(const side of ['enemy','ally'])fx.edit('objectiveEnabled',true,side);
  fx.edit('neutralEnabled',true);
}
function engineLines(fx,total) {
  for(const child of [...fx.lines.children]) child.DeleteAsync(0);
  const count=Math.floor(total/250)>50?0:Math.floor(total/250);
  for(let k=1;k<=count;k++) {
    const line=new MockPanel('Panel',fx.lines,'EngineLine'+k);line.AddClass(k%4?'line_small':'line_large');
    line.style.position=(250*k/total*100)+'% 0px 0px';
  }
}
function pipLayer(fx,name) { return fx.primary.FindChild('HPColorsV3PipGrid').FindChild('HPColorsV3Pip'+name); }
function expectGrid(fx,total,label) {
  const grid=fx.primary.FindChild('HPColorsV3PipGrid');
  assert.equal(fx.root.BHasClass('HPColorsV3BarPips'),true,label);
  const result=oldGrid.expectEmpty(pipLayer(fx,'Empty'),total,label);
  assert.equal(computed(grid,'visibility'),'visible',label);assert.equal(grid.style.height,Math.min(result.rows,4)*6+'px',label);
  for(const panel of oldGrid.descendants(pipLayer(fx,'Empty'))) if(panel.BHasClass('HPColorsV3Pip')) assert.equal(computed(panel,'backgroundColor'),'#182123');
  return { ...result, fill:oldGrid.boxes(pipLayer(fx,'Fill')) };
}
// Ticket 20: damage shake strength and name/HP-text tilts (v2 slots 76-80).
function shakeClasses(panel) { return [...panel.classes].filter(name=>/^HPColorsV3Shake/.test(name)); }
const plain=value=>JSON.parse(JSON.stringify(value));
// Ticket 22: SHOW BOUNDS (v2 showBounds / HPV2CanvasBounds), a session-only view toggle.
function toggleBounds(menu) {
  const toggle=menu.harness.contextPanel.FindChildTraverse('HPColorsShowBoundsToggle');
  assert.ok(toggle,'SHOW BOUNDS toggle in the shipped rail');assert.equal(typeof toggle.events.onactivate,'function');
  toggle.events.onactivate(); return toggle;
}

module.exports = { COUNTED, MAGIC, network, mountMenu, editMenu, fixture, allCoreFeatures, labels, position, deleteLive, barrierFixture, engineStamina, enginePickups, openUnitGates, engineLines, pipLayer, expectGrid, shakeClasses, plain, toggleBounds };

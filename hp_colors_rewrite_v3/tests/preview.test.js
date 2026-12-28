'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { loadLayout, parseLayout, runInVm, latestPublishedConfig } = require('./boot-layout');
// HUD paint and local-hero detection continue independently of preview work.
const work = h => h.scheduler.jobs.filter(job => !(job.fn && ['hudWatch', 'identityWatch', 'updateCheck'].includes(job.fn.name)));
const { computed, inline } = require('./style-cascade');
const { modelPreviewLayout } = require('./preview-layout');
const { booted } = require('./preview-fixture');
const { enableCanvasWindow } = require('../tools/stage-scripts');

const root = path.resolve(__dirname, '..');
const STEPS = [90, 72, 45, 20, 8, 28, 52, 78, 100];

function inside(panel, ancestor) {
  for (let node = panel; node; node = node.GetParent()) if (node === ancestor) return true;
  return false;
}
function walk(panel, visit) { visit(panel); for (const child of panel.children) walk(child, visit); }

// Every observable panel property outside the preview pane: styles, classes, text, events, parent.

test('fake tree mirrors the world lineage with preview-prefixed ids, a dedicated supporter-strip id, no stock ids and no carrier classes', () => {
  const m = booted();
  const ids = {};
  walk(m.pane(), panel => { if (panel.id) ids[panel.id] = panel; });
  const chain = ['HPColorsPreviewBarFill', 'HPColorsPreviewBarInner', 'HPColorsPreviewBar', 'HPColorsPreviewBars',
    'HPColorsPreviewInfo', 'HPColorsPreviewUnitStatus', 'HPColorsPreviewCanvas'];
  for (let i = 0; i < chain.length - 1; i++) assert.equal(ids[chain[i]].GetParent().id, chain[i + 1], chain[i]);
  assert.equal(ids.HPColorsPreviewHpText.GetParent().id, 'HPColorsPreviewInfo');
  assert.equal(ids.HPColorsPreviewName.GetParent().id, 'HPColorsPreviewCanvas');
  assert.equal(ids.HPColorsPreviewReadoutLine.GetParent().GetParent().GetParent().id, 'HPColorsPreviewMotion');
  // Ticket 32's hosted content is a sibling of the fake world-bar tree.
  for (const id of Object.keys(ids)) if (id !== 'HPColorsSupporterStrip') assert.match(id, /^HPColorsPreview/);
  const stockIds = new Set();
  for (const file of ['vendor/hud_escape_menu.xml', 'vendor/unit_status_overlay_v2.xml', 'panorama/layout/unit_status_overlay_v2.xml']) {
    walk(parseLayout(fs.readFileSync(path.join(root, file), 'utf8')), function visit(node) { if (node.attrs && node.attrs.id) stockIds.add(node.attrs.id); });
  }
  for (const id of Object.keys(ids)) assert.equal(stockIds.has(id), false, id + ' collides with a stock/world id');
  const carrier = ['player', 'CLASS_PLAYER', 'enemy', 'friend', 'building', 'boss_tier1', 'team_neutral', 'UnitHealthbarContainer'];
  walk(m.pane(), panel => { for (const name of carrier) assert.equal(panel.BHasClass(name), false, panel.id + ' carries ' + name); });
});

test('kind follows the page; unit kinds stay stock and release the hero look to their own stock values', () => {
  const m = booted();
  m.open(); m.slider(10);
  m.submit('HPColorsBarColorLowEnemyHex', '#123456');
  assert.ok(m.preview().owned > 0);
  m.fire('HPColorsNavUnitsButton', 'onactivate');
  assert.equal(m.preview().kind, 'neutral', 'Units opens on the neutral camp sample');
  assert.equal(m.preview().painted, false);
  assert.equal(m.preview().owned, 0, 'every hero-owned style released');
  assert.equal(m.fill().washColor, '', 'released inline color');
  m.fire('HPColorsPreviewKindOptionObjective', 'onactivate');
  assert.equal(computed(m.find('HPColorsPreviewBarFill'),'washColor').toUpperCase(), '#FD4949', 'released to enemy CSS, not custom hero color');
  assert.equal(m.find('HPColorsPreviewHpText').GetParent().id, 'HPColorsPreviewInfo');
  assert.equal(m.pane().BHasClass('HPC3PreviewUnitsPage'), true);
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  assert.equal(computed(m.find('HPColorsPreviewBarFill'),'washColor').toUpperCase(), '#FFEFD7', 'unowned CSS follows the new relation');
  assert.equal(m.preview().kind, 'objective');
  assert.match(m.preview().status, /Turn on Customize objective bars to style this bar/);
  m.fire('HPColorsNavNameButton', 'onactivate');
  assert.equal(m.preview().kind, 'hero');
  assert.equal(m.pane().BHasClass('HPC3PreviewKindHero'), true);
});

test('play runs nine damage/heal steps 0.45 s apart, then restores the slider HP and leaves no work', () => {
  const m = booted();
  m.open(); m.slider(60);
  m.play();
  const shown = [m.preview().shown];
  const delays = [];
  while (m.playJobs().length) {
    assert.equal(m.playJobs().length, 1, 'one play job slot');
    delays.push(m.playJobs()[0].delay);
    m.h.scheduler.runFor(450);
    shown.push(m.preview().shown);
  }
  assert.deepEqual(shown.slice(0, 9), STEPS);
  assert.deepEqual(delays, Array(9).fill(0.45));
  assert.equal(m.preview().playing, false);
  assert.equal(m.preview().shown, 60);
  assert.equal(m.fill().clip, 'rect(0%, 60%, 100%, 0%)');
  m.h.scheduler.runFor(100);
  assert.equal(work(m.h).length, 0);
});

test('audit: preview ids mirror owned world geometry, visibility and stock release CSS',()=>{
  const m=booted();m.open();
  const status=m.find('HPColorsPreviewUnitStatus'),primary=m.find('HPColorsPreviewBar'),hp=m.find('HPColorsPreviewHpText'),name=m.find('HPColorsPreviewName');
  assert.equal(computed(status,'width'),'100%');assert.equal(computed(status,'marginTop'),'0px');
  assert.equal(computed(primary,'marginTop'),'65px');assert.equal(computed(primary,'opacityMask'),undefined,'default BAR STYLE V1 is rectangular like world bars');
  assert.equal(computed(hp,'visibility'),'visible');assert.equal(computed(hp,'opacity'),'1');
  assert.equal(computed(name,'transform'),'none','customized names are level like v2 (ticket 20)');
  m.fire('HPColorsHpTextVisibleEnemyToggle','onactivate');
  assert.equal(computed(hp,'visibility'),'collapse');
  m.fire('HPColorsNameVisibleEnemyToggle','onactivate');
  assert.equal(computed(name,'visibility'),'collapse');
  m.fire('HPColorsBarVisibleEnemyToggle','onactivate');
  assert.equal(computed(primary,'opacity'),'0.01');
  m.fire('HPColorsEnabledToggle','onactivate');
  assert.equal(computed(status,'width'),'100px');assert.equal(computed(status,'marginTop'),'65px');
  assert.equal(computed(primary,'backgroundColor'),'none');assert.equal(computed(primary,'opacityMask'),undefined,'master off stays rectangular like the world baseline');
  assert.equal(computed(name,'visibility'),'visible');
  assert.equal(computed(name,'transform'),'rotateZ(-4deg)','master off returns the stock name tilt');
});

test('live comparison: one uniform layout scale renders the bar, name and readout crisply', () => {
  const m = booted({ previewLayout: true, baseUiScale: 0.8 }); m.open(); m.slider(75);
  const canvas = m.find('HPColorsPreviewCanvas'), scale = m.find('HPColorsPreviewScale');
  assert.equal(computed(scale, 'uiScale'), '142%', 'HERO camera is the fixed live 1:1 canvas mapping, k = 284/200 (ticket 22c live 1:1)');
  assert.equal(computed(scale, 'horizontalAlign'), 'left', 'camera margins place the canvas');
  assert.equal(canvas.GetParent().id, 'HPColorsPreviewScale');
  assert.equal(computed(canvas, 'preTransformScale2d'), undefined, 'no raster magnification');
  assert.equal(computed(canvas, 'transform'), undefined, 'no transformed root origin');
  assert.ok(Math.abs(canvas.actualuiscale_x - 1.136) < 1e-9);
  assert.ok(Math.abs(canvas.actualuiscale_y - 1.136) < 1e-9);
  assert.ok(Math.abs(canvas.actuallayoutwidth - 227.2) < 1e-6);
  assert.ok(Math.abs(canvas.actuallayoutheight - 238.56) < 1e-6);
  assert.equal(m.preview().facts.geometry.canvas.width, 200);
  assert.equal(m.preview().facts.geometry.canvas.height, 210);
  assert.equal(m.preview().facts.geometry.inner.width, 69);
  assert.equal(computed(m.find('HPColorsPreviewBar'), 'width'), '79px');
  assert.equal(computed(m.find('HPColorsPreviewName'), 'fontSize'), '14px');
  assert.equal(m.find('HPColorsPreviewHpText').style.fontSize, m.settings().side.enemy.hpTextSize + 'px');
  m.fire('HPColorsEnabledToggle', 'onactivate');
  assert.equal(computed(scale, 'uiScale'), '142%', 'stock release keeps the same fixed HERO canvas mapping');
});

test('live comparison: native 250-HP ticks include 1000-HP large ticks and follow sample max HP, not current HP', () => {
  const m = booted(); m.open();
  m.fire('HPColorsEnabledToggle','onactivate'); // This case checks the stock preview, not contained custom lines.
  const lines = m.find('HPColorsPreviewBarLines');
  function check(maxHp, objective = false) {
    assert.equal(lines.Children().length, Math.floor(maxHp / 250));
    lines.Children().forEach((line, i) => {
      assert.equal(line.id, 'HPColorsPreviewBarTick' + (i + 1));
      assert.equal(line.style.position, (250 * (i + 1) / maxHp * 100) + '% 0px 0px');
      const large = (i + 1) % 4 === 0;
      assert.equal(computed(line, 'height'), large ? '100px' : '4px');
      assert.equal(computed(line, 'width'), objective ? large ? '1.5px' : '1px' : '2px');
      assert.equal(computed(line, 'backgroundColor').toUpperCase(), '#FFEFD7');
      assert.equal(computed(line, 'washColor'), 'rgb(80, 2, 2)');
      assert.equal(computed(line, 'opacity'), '0.6');
    });
  }
  check(1000);
  const heroTicks = [...lines.Children()];
  m.slider(25); m.play(); m.play();
  check(1000);
  assert.ok(lines.Children().every((line, i) => line === heroTicks[i]), 'HP edits/play do not recreate ticks');
  m.fire('HPColorsNavUnitsButton', 'onactivate'); check(600);
  m.fire('HPColorsPreviewKindOptionObjective', 'onactivate'); check(4000, true);
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  for (const line of lines.Children()) {
    assert.equal(computed(line, 'washColor'), 'rgb(4, 37, 23)');
    assert.equal(computed(line, 'opacity'), '0.8');
  }
  m.fire('HPColorsNavBarButton', 'onactivate');
  assert.equal(lines.Children().length, 4);
});

test('live comparison: missing HP stays black and the outline mirrors the world overlay without consuming layout', () => {
  const m = booted(); m.open(); m.slider(50);
  const inner = m.find('HPColorsPreviewBarInner'), primary = m.find('HPColorsPreviewBar'), outline = m.find('HPColorsPreviewBarOutline');
  assert.equal(computed(inner, 'backgroundColor').toUpperCase(), '#000000');
  // Ticket 19 (user decision): the preview follows BAR STYLE; the default V1 is unmasked.
  for (const panel of [inner, outline, primary, m.find('HPColorsPreviewBarLines')]) assert.equal(computed(panel, 'opacityMask'), undefined, panel.id);
  assert.equal(computed(primary, 'backgroundColor'), '#00000000');
  assert.equal(computed(outline, 'ignoreParentFlow'), 'true');
  assert.equal(computed(outline, 'zIndex'), '-1');
  assert.equal(outline.style.backgroundColor, '#10130D');
  m.submit('HPColorsBarOutlineThicknessEnemyEntry', '3');
  const plan = m.h.$.HPColorsV3Renderer.plan(m.preview().facts, m.settings());
  for (const [key, value] of Object.entries(plan.styles.outline)) assert.equal(outline.style[key], value, key);
  m.fire('HPColorsBarOutlineCustomColorEnemyToggle', 'onactivate');
  m.submit('HPColorsBarOutlineColorEnemyHex', '#112233');
  assert.equal(outline.style.backgroundColor, '#112233');
  m.fire('HPColorsBarOutlineEnabledEnemyToggle', 'onactivate');
  assert.equal(computed(outline, 'visibility'), 'collapse');
  assert.equal(computed(inner, 'backgroundColor').toUpperCase(), '#000000');
});

test('live follow-up: tick overlay is clipped to the fill bounds instead of dangling below the bar', () => {
  const m = booted({ previewLayout: true }); m.open(); m.slider(75);
  m.fire('HPColorsEnabledToggle','onactivate'); // Unowned stock ticks retain their inner-height preview geometry.
  const inner = m.find('HPColorsPreviewBarInner'), lines = m.find('HPColorsPreviewBarLines');
  for (const key of ['width', 'height', 'marginTop', 'marginLeft']) assert.equal(computed(lines, key), computed(inner, key), key);
  assert.equal(computed(lines, 'ignoreParentFlow'), 'true');
  assert.equal(computed(lines, 'overflow'), 'clip');
  const top = parseFloat(computed(lines, 'marginTop')), height = parseFloat(computed(lines, 'height'));
  for (const line of lines.Children()) {
    const tickHeight = parseFloat(computed(line, 'height'));
    const tickTop = top + (computed(line, 'verticalAlign') === 'bottom' ? height - tickHeight : 0);
    assert.ok(Math.min(top + height, tickTop + tickHeight) > Math.max(top, tickTop), 'tick intersects the bar');
    if (tickHeight === 4) assert.ok(tickTop >= top && tickTop + tickHeight <= top + height, 'small tick stays entirely inside the bar');
  }
});

test('live HP alignment: small ticks are bottom-aligned lower-third notches', () => {
  const m = booted({ previewLayout: true }); m.open();
  m.fire('HPColorsEnabledToggle','onactivate'); // Stock lower-third notches; owned lines match v2's outer-height containment.
  const lines = m.find('HPColorsPreviewBarLines');
  for (const tick of lines.Children().filter(line => line.BHasClass('HPC3PreviewTickSmall'))) {
    assert.equal(computed(tick, 'verticalAlign'), 'bottom');
    assert.equal(parseFloat(computed(tick, 'height')) / parseFloat(computed(lines, 'height')), 1 / 3);
  }
});

test('live ult badge: hero mirrors the stock ready Image, assets, relation wash and badge origin', () => {
  const m = booted({ previewLayout: true }); m.open();
  const panel = m.find('HPColorsPreviewUltPanel'), bg = m.find('HPColorsPreviewUltBackground'), ready = m.find('HPColorsPreviewUltReady');
  assert.equal(panel.GetParent().id, 'HPColorsPreviewInfo');
  assert.ok(bg.GetParent() === panel);
  assert.ok(ready.GetParent() === bg);
  assert.equal(ready.paneltype, 'Image');
  assert.equal(computed(panel, 'visibility'), 'visible');
  assert.equal(computed(ready, 'visibility'), 'visible');
  assert.equal(computed(panel, 'width'), '20px');
  assert.equal(computed(panel, 'height'), 'width-percentage(100%)');
  assert.ok(Math.abs(ready.actuallayoutwidth - 28.4) < 1e-9, '20px badge at the fixed 142% HERO canvas mapping (ticket 22c live 1:1)');
  assert.ok(Math.abs(ready.actuallayoutheight - 28.4) < 1e-9);
  assert.equal(computed(panel, 'horizontalAlign'), 'left');
  assert.equal(computed(panel, 'verticalAlign'), 'top');
  assert.equal(computed(panel, 'marginLeft'), '38.44px');
  assert.equal(computed(panel, 'marginTop'), '61.3px');
  assert.equal(computed(bg, 'backgroundImage'), 'url("s2r://panorama/images/hud/icons/icon_ultimate_off_blk.vsvg")');
  assert.equal(computed(ready, 'backgroundImage'), 'url("s2r://panorama/images/hud/icons/icon_ultimate_blk.vsvg")');
  assert.equal(computed(ready, 'brightness'), '2');
  assert.equal(computed(ready, 'washColor').toUpperCase(), '#B6A100');
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  assert.equal(computed(ready, 'visibility'), 'visible');
  assert.equal(computed(ready, 'washColor').toUpperCase(), '#FFEFD7');
  m.fire('HPColorsEnabledToggle', 'onactivate');
  assert.equal(computed(panel, 'horizontalAlign'), 'left');
  assert.equal(computed(panel, 'verticalAlign'), 'middle');
  assert.equal(computed(panel, 'marginTop'), '-14px');
  assert.equal(computed(ready, 'visibility'), 'visible', 'master-off restores a stock ready hero badge');
});

test('Indicators preview paints engine line washes, multiplied opacity and the threshold-positioned enemy marker',()=>{
  const m=booted({previewLayout:true});m.open();m.fire('HPColorsNavIndicatorsButton','onactivate');
  const lines=m.find('HPColorsPreviewBarLines'), marker=m.find('HPColorsPreviewKillMarker');
  m.submit('HPColorsLineColorEnemyHex','#123456');m.submit('HPColorsLineOpacityEnemyEntry',40);
  for(const line of lines.Children()) {
    assert.equal(line.style.washColor,'#123456');assert.equal(computed(line,'opacity'),'0.6');
    assert.equal(line.style.opacity,undefined);
    assert.equal(computed(line,'height'),line.BHasClass('line_large')?'100%':'8px');
  }
  assert.equal(lines.style.opacity,'0.4');assert.equal(computed(lines,'height'),'100%');
  m.fire('HPColorsKillMarkerEnabledEnemyToggle','onactivate');m.submit('HPColorsKillMarkerThresholdEnemyEntry',50);
  m.submit('HPColorsKillMarkerWidthEnemyEntry',2);m.submit('HPColorsKillMarkerColorEnemyHex','#ABCDEF');
  m.h.scheduler.runFor(1000);
  assert.equal(marker.style.marginLeft,'39.5px');assert.equal(marker.style.width,'2px');
  assert.equal(marker.style.backgroundColor,'#ABCDEF');assert.equal(computed(marker,'visibility'),'visible');
  m.slider(100);assert.equal(computed(marker,'visibility'),'visible');m.slider(0);assert.equal(computed(marker,'visibility'),'visible');
  m.fire('HPColorsLineColorEnabledAllyToggle','onactivate');m.submit('HPColorsLineColorAllyHex','#654321');m.submit('HPColorsLineOpacityAllyEntry',25);
  assert.equal(m.preview().side,'ally');assert.equal(computed(marker,'visibility'),'collapse');assert.equal(lines.style.opacity,'0.25');
  for(const line of lines.Children()){assert.equal(line.style.washColor,'#654321');assert.equal(computed(line,'opacity'),'0.8');}
  m.fire('HPColorsLinesVisibleAllyToggle','onactivate');assert.equal(computed(lines,'visibility'),'collapse');
  m.fire('HPColorsEnabledToggle','onactivate');
  assert.equal(lines.style.opacity,'');assert.equal(computed(lines,'height'),'12px');assert.equal(computed(lines,'marginTop'),'3.5px');
  assert.equal(marker.style.marginLeft,'');assert.equal(marker.style.width,'');assert.equal(marker.style.backgroundColor,'');
  for(const line of lines.Children()){
    assert.equal(line.style.washColor,'');assert.equal(computed(line,'washColor'),'rgb(4, 37, 23)');
    assert.equal(computed(line,'height'),line.BHasClass('line_large')?'100px':'4px');
  }
  m.fire('HPColorsNavUnitsButton','onactivate');m.fire('HPColorsPreviewKindOptionObjective','onactivate');
  assert.equal(computed(marker,'visibility'),'collapse');
});

test('Indicators preview uses the real stamina plan for all shapes and restores stock on ally/master-off',()=>{
  const m=booted({previewLayout:true});m.open();m.fire('HPColorsNavIndicatorsButton','onactivate');
  const stamina=m.find('HPColorsPreviewStamina'),pips=stamina.Children();
  assert.equal(pips.length,3);
  m.fire('HPColorsStaminaColorEnabledEnemyToggle','onactivate');m.submit('HPColorsStaminaColorEnemyHex','#234567');
  m.submit('HPColorsStaminaWidthEnemyEntry',22);m.submit('HPColorsStaminaHeightEnemyEntry',8.96);
  m.submit('HPColorsStaminaOffsetXEnemyEntry',12.3);m.submit('HPColorsStaminaOffsetYEnemyEntry',-4.7);
  for(const shape of ['Arrow','Circle','Box']) {
    m.fire('HPColorsStaminaShapeEnemyOption'+shape,'onactivate');m.h.scheduler.runFor(600);
    assert.equal(stamina.style.transform,'translate3d(12.3px, -4.7px, 0px)');
    pips.forEach((pip,i)=>{
      const icon=pip.Children()[0];
      assert.equal(icon.style.width,shape==='Arrow'?'16px':'22px');assert.equal(icon.style.height,shape==='Arrow'?'24px':'8.96px');
      assert.equal(icon.style.washColor,shape==='Arrow'?(i===2?'#10130D':'#234567'):'#FFFFFF');
      if(shape!=='Arrow') {
        assert.equal(computed(icon,'backgroundColor'),i===2?'#000000':'#FFFFFF');
        assert.equal(stamina.style.washColor,'#234567');
        assert.equal(computed(icon,'backgroundImage'),'none');
        assert.equal(computed(icon,'borderRadius'),shape==='Circle'?'50%':'0px');
      }
      assert.equal(computed(pip,'visibility'),'visible');assert.equal(icon.GetAttributeString('hittest',''),'false');
    });
  }
  assert.equal(computed(stamina,'marginTop'),'9px','native stamina origin matches the world stylesheet');
  assert.deepEqual(JSON.parse(JSON.stringify(m.preview().facts.stamina)),[false,false,false],'mutable shape states are CSS-owned');
  m.fire('HPColorsPreviewSideOptionAlly','onactivate');
  assert.equal(stamina.style.transform,'');assert.equal(pips[0].Children()[0].style.width,'');
  m.fire('HPColorsPreviewSideOptionEnemy','onactivate');m.fire('HPColorsEnabledToggle','onactivate');
  assert.equal(stamina.style.transform,'');assert.equal(pips[0].Children()[0].style.backgroundColor,'');
  assert.match(computed(pips[0].Children()[0],'backgroundImage'),/pip_stamina_filled/);
});

test('ticket 35: preview shows ally stamina and the low-stamina color from the real plan',()=>{
  const m=booted({previewLayout:true});m.open();m.fire('HPColorsNavIndicatorsButton','onactivate');
  const stamina=m.find('HPColorsPreviewStamina'),icons=stamina.Children().map(pip=>pip.Children()[0]);
  m.fire('HPColorsPreviewSideOptionAlly','onactivate');
  m.fire('HPColorsStaminaColorEnabledAllyToggle','onactivate');m.submit('HPColorsStaminaColorAllyHex','#70F8C1');
  assert.deepEqual(icons.map(icon=>icon.style.washColor),['#70F8C1','#70F8C1','#10130D'],'ally preview paints ally stamina');
  m.submit('HPColorsStaminaLowThresholdAllyEntry',2);m.submit('HPColorsStaminaLowColorAllyHex','#ABCDEF');
  assert.deepEqual(icons.map(icon=>icon.style.washColor),['#ABCDEF','#ABCDEF','#10130D'],'2 of 3 charges at threshold 2 is low; the empty charge stays stock');
  assert.equal(m.h.contextPanel.FindChildTraverse('HPColorsStaminaLowEmptyAllyToggle'),null,'ticket 36 removed the empty-charge option');
  m.fire('HPColorsPreviewSideOptionEnemy','onactivate');
  assert.equal(icons[0].style.washColor,'','enemy defaults keep the enemy preview stock');
});

test('all pickup preview samples match bright world discs, light progress and full dark tracks and restore on either off switch',()=>{
  const m=booted({previewLayout:true});
  const samples=['Gun','Movement','Spirit','Survival'].map(name=>Object.fromEntries(['','Inner','Border','Track','Glyph'].map(suffix=>[suffix||'Icon',m.find('HPColorsPreviewPickup'+name+suffix)])));
  const keys=['washColor','backgroundImage','backgroundSize','backgroundTextureSize','zIndex','clip','width','height','margin','transform'];
  const snapshot=sample=>Object.fromEntries(Object.entries(sample).map(([part,panel])=>[part,keys.map(key=>computed(panel,key))]));
  const stock=samples.map(snapshot);
  m.open();m.fire('HPColorsNavIndicatorsButton','onactivate');
  const colors=['#EC9719','#6E65EA','#CE90FF','#7BBA1D'];
  samples.forEach(({Inner,Border,Track,Glyph},i)=>{
    assert.equal(Inner.style.washColor,colors[i]);assert.equal(Border.style.washColor,'#FFEFD7');assert.equal(Glyph.style.washColor,'#10130D');
    assert.equal(Track.style.washColor,['#472D08','#211E46','#3E2B4D','#253809'][i]);
    assert.equal(computed(Inner,'backgroundImage'),'url("s2r://panorama/images/hud/world_space/status_inner_psd.vtex")','stock disc artwork leaves room for the outer ring');
    for(const ring of [Track,Border]){
      assert.equal(computed(ring,'backgroundImage'),'url("s2r://panorama/images/hud/world_space/status_border.vsvg")');
      assert.equal(computed(ring,'backgroundSize'),'100%');
    }
    assert.equal(computed(Track,'clip'),'none');assert.equal(computed(Border,'clip'),'radial(50% 50%, 0deg, 270deg)');
    assert.equal(computed(Track,'zIndex'),'-3');assert.equal(computed(Border,'zIndex'),'-2','progress overlays the full track');
  });
  const before=samples.map(({Track,...rest})=>snapshot(rest));
  m.submit('HPColorsPickupBackgroundDarknessEntry',50);
  samples.forEach(({Track,...rest},i)=>{
    assert.deepEqual(snapshot(rest),before[i],'darkness changes only the track');
    assert.equal(Track.style.washColor,['#764C0D','#373375','#674880','#3E5D0F'][i]);
  });
  for(const name of ['Gun','Movement','Spirit','Survival'])m.submit('HPColorsPickup'+name+'ColorHex','#204080');
  m.submit('HPColorsPickupGlyphColorHex','#123456');
  samples.forEach(({Inner,Border,Track,Glyph})=>{
    assert.equal(Inner.style.washColor,'#204080');assert.equal(Border.style.washColor,'#FFEFD7');
    assert.equal(Track.style.washColor,'#102040');assert.equal(Glyph.style.washColor,'#123456');
  });
  m.fire('HPColorsPickupTimersEnabledToggle','onactivate');assert.deepEqual(samples.map(snapshot),stock);
  m.fire('HPColorsPickupTimersEnabledToggle','onactivate');assert.equal(samples[0].Track.style.washColor,'#102040');
  m.fire('HPColorsEnabledToggle','onactivate');assert.deepEqual(samples.map(snapshot),stock);
});

test('ultimate preview uses world artwork and releases on timer/master-off',()=>{
  const m=booted({previewLayout:true});m.open();m.fire('HPColorsNavIndicatorsButton','onactivate');
  const overlay=m.find('HPColorsPreviewUltimateOverlay');
  assert.equal(overlay.style.visibility,'visible');assert.equal(m.find('HPColorsPreviewUltimateFill').style.clip,'radial(50% 50%, 0deg, 180deg)');
  m.fire('HPColorsUltimateTimerEnabledToggle','onactivate');assert.equal(overlay.style.visibility,'collapse');
  m.fire('HPColorsUltimateTimerEnabledToggle','onactivate');m.fire('HPColorsEnabledToggle','onactivate');assert.equal(overlay.style.visibility,'collapse');
});

// Live 6779: Panorama rejects null/"" on a style alias alone ("Cannot set a property alias to undefined,
// only a base property"); borderColor is an alias of border. Model that on the preview stamina icons.

// 2026-10-29 (user): customized unit bars keep the stock 79x18 bar at its stock spot, so the unit camera is fixed:
// player bar size and offset never move it, and the stock bar plus its accessories fit the stage.
test('unit-kind preview camera stays fixed on the stock bar and fits it with its accessories inside the stage', () => {
  const m = booted({ previewLayout: true }); m.open();
  m.fire('HPColorsNavUnitsButton', 'onactivate');
  const gate = key => m.h.$.HPColorsV3Settings.controls.find(r => r.key === key && (r.side === 'enemy' || r.side === 'shared'));
  const scale = m.find('HPColorsPreviewScale'), canvas = m.find('HPColorsPreviewCanvas');
  const zoom = () => parseFloat(computed(scale, 'uiScale')) / 100;
  const fits = label => {
    const z = zoom(), dy = parseFloat(computed(canvas, 'marginTop')), dx = parseFloat(computed(canvas, 'marginLeft'));
    // Stock bar box plus the measured accessory room, mapped into stage px (wrapper top-left).
    const left = (100 - 79 / 2 - 32.5 + dx) * z, right = (100 + 79 / 2 + 10 + dx) * z;
    assert.ok(left >= 0 && right <= 284, label + ': width fits ' + left + '..' + right + ' (' + z + ')');
    assert.ok(Math.abs((left + right) / 2 - 142) < 0.5, label + ': centred');
    const top = (74 - 18 / 2 - 57 + dy) * z, bottom = (74 + 18 / 2 + 26 + dy) * z;
    assert.ok(top >= 0 && bottom <= 278, label + ': height fits ' + top + '..' + bottom);
  };
  const base = zoom(); fits('closed gates'); assert.ok(base <= 2);
  for (const [kind, key] of [['Neutral', 'neutralEnabled'], ['Objective', 'objectiveEnabled']]) {
    m.fire('HPColorsPreviewKindOption' + kind, 'onactivate');
    if (!m.preview().facts.eligible) m.fire(gate(key).toggleId, 'onactivate');
    m.h.scheduler.runFor(1000); assert.equal(m.preview().facts.eligible, true, kind);
    assert.equal(zoom(), base, kind + ': open gate keeps the stock camera'); fits(kind);
    m.submit('HPColorsBarWidthEnemyEntry', 316); m.submit('HPColorsBarHeightEnemyEntry', 72); m.submit('HPColorsBarOffsetXEnemyEntry', 80);
    assert.equal(zoom(), base, kind + ': player bar size and offset never move the unit camera'); fits(kind + ' after edits');
    m.submit('HPColorsBarWidthEnemyEntry', 116.92); m.submit('HPColorsBarHeightEnemyEntry', 14.4); m.submit('HPColorsBarOffsetXEnemyEntry', 0);
  }
});

test('critical preview follows the 6779 max-HP rule and uses the world outline color', () => {
  const m = booted({ previewLayout: true }); m.open();
  for (const [hp, critical] of [[25, false], [20, true], [5, true]]) {
    m.slider(hp);
    assert.equal(m.pane().BHasClass('health_critical'), critical, hp + '% critical');
    assert.ok(m.find('HPColorsPreviewCanvas').BHasClass('ShowCriticalState'));
    assert.equal(m.preview().facts.flags.health_critical, critical);
    assert.equal(m.preview().facts.flags.ShowCriticalState, true);
    assert.equal(m.find('HPColorsPreviewBarOutline').style.backgroundColor, critical ? '#2F0404' : '#10130D');
  }
  m.fire('HPColorsNavUnitsButton', 'onactivate');
  m.slider(20); assert.ok(m.pane().BHasClass('health_critical'), '600 max-HP NPC uses 20%');
  m.fire('HPColorsPreviewKindOptionObjective', 'onactivate');
  m.slider(20); assert.ok(!m.pane().BHasClass('health_critical'), '4000 max-HP objective is not critical at 20%');
  m.slider(11); assert.ok(!m.pane().BHasClass('health_critical'));
  m.slider(10); assert.ok(m.pane().BHasClass('health_critical'), '4000 max-HP objective uses 10%');
});

test('critical preview releases to native enemy and ally selectors with master off, while pulse wins on the custom fill', () => {
  const m = booted({ previewLayout: true }); m.open(); m.slider(20);
  const fill = m.find('HPColorsPreviewBarFill'), inner = m.find('HPColorsPreviewBarInner'), bars = m.find('HPColorsPreviewBars');
  assert.equal(computed(fill, 'animationName'), 'HPColorsV3PulseMedium', 'custom pulse outranks stock critical fill');
  assert.equal(computed(inner, 'animationName'), 'HPColorsV3CriticalFlash', 'custom enemy inner mirrors world brightness flash');
  assert.equal(computed(bars, 'animationName'), 'none', 'custom geometry suppresses the stock critical scale animation');
  m.fire('HPColorsEnabledToggle', 'onactivate');
  assert.equal(computed(m.find('HPColorsPreviewBar'), 'marginLeft'), '20px', 'native player critical inset');
  assert.equal(computed(m.find('HPColorsPreviewBar'), 'backgroundColor'), 'rgb(47, 4, 4)');
  assert.equal(computed(bars, 'animationName'), 'healthCritFlash3');
  assert.equal(computed(bars, 'preTransformScale2d'), '1.2');
  assert.equal(computed(fill, 'animationName'), 'healthCritFlash2');
  assert.equal(computed(m.find('HPColorsPreviewBarBg'), 'animationName'), 'healthCritFlash');
  assert.equal(computed(m.find('HPColorsPreviewCriticalIndicator'), 'visibility'), 'visible');
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  assert.notEqual(computed(bars, 'animationName'), 'healthCritFlash3', 'ally never gets the enemy-only container flash');
  assert.notEqual(computed(inner, 'animationName'), 'HPColorsV3CriticalFlash');
  assert.equal(computed(fill, 'animationName'), 'healthCritFlash2', 'native critical fill applies to either relation');
  m.slider(25);
  assert.equal(computed(m.find('HPColorsPreviewCriticalIndicator'), 'visibility'), 'collapse');
  assert.notEqual(computed(fill, 'animationName'), 'healthCritFlash2');
});

test('PLAY interpolates a visual fill without changing the renderer signal, and restarts native-opacity feedback each step', () => {
  const m = booted({ previewLayout: true }); m.open(); m.slider(100);
  const signal = m.find('HPColorsPreviewBarFill'), visual = m.find('HPColorsPreviewBarVisualFill');
  const delta = m.find('HPColorsPreviewBarDelta'), healing = m.find('HPColorsPreviewBarHealing');
  assert.equal(computed(signal, 'opacity'), '0.01', 'signal stays laid out (live: opacity 0 skips layout) yet invisible');
  assert.equal(visual.style.preTransformScale2d, '1, 1');
  assert.equal(visual.style.transform, 'translateX(0px)', 'centre-scaling compensation keeps the fill left-anchored');
  m.play();
  for (let i = 0; i < STEPS.length; i++) {
    if (i) m.h.scheduler.runFor(450);
    const held = i >= 5 ? STEPS[i - 1] : STEPS[i], damage = i < 5;
    assert.equal(signal.style.clip, 'rect(0%, ' + held + '%, 100%, 0%)');
    assert.ok(Math.abs(m.preview().facts.fraction - held / 100) < 1e-9, 'unanimated signal at step ' + i);
    assert.equal(visual.style.preTransformScale2d, String(held / 100) + ', 1');
    assert.equal(visual.style.transform, 'translateX(' + Math.round(-(1 - held / 100) * 69 / 2 * 100) / 100 + 'px)', 'left edge pinned at step ' + i);
    assert.equal(computed(visual, 'transitionProperty'), 'pre-transform-scale2d, transform', 'stock transform interpolation at step ' + i);
    assert.equal(computed(visual, 'transitionDuration'), '0.4s');
    assert.equal(visual.style.washColor, signal.style.washColor, 'same renderer color at step ' + i);
    assert.equal(computed(visual, 'animationName'), computed(signal, 'animationName'), 'same pulse/critical at step ' + i);
    const layer = damage ? delta : healing, suffix = i % 2 ? 'B' : 'A';
    assert.equal(computed(layer, 'animationName'), 'HPColorsPreview' + (damage ? 'Damage' : 'Heal') + suffix);
    assert.equal(computed(layer, 'animationTimingFunction'), damage ? 'ease-out' : 'ease-in');
    assert.equal(computed(layer, 'animationDuration'), '0.45s');
    assert.equal(computed(m.find('HPColorsPreviewMotion'), 'animationName'), damage ? 'active_damage_wiggle' : 'none');
  }
  m.h.scheduler.runFor(450);
  assert.equal(m.preview().playing, false);
  assert.equal(computed(visual, 'transitionProperty'), 'none');
  assert.equal(computed(delta, 'animationName'), 'none');
  assert.equal(computed(healing, 'animationName'), 'none');
});

for (const [name, stop] of [
  ['stop', m => m.play()], ['close', m => m.cancel()],
  ['page switch', m => m.fire('HPColorsNavUnitsButton', 'onactivate')],
]) test('smooth PLAY ' + name + ' snaps to slider HP and stale steps cannot reanimate the visual layers', () => {
  const m = booted({ previewLayout: true }); m.open(); m.slider(60); m.play(); m.h.scheduler.runFor(450);
  const stale = m.playJobs()[0], visual = m.find('HPColorsPreviewBarVisualFill');
  stop(m);
  assert.equal(m.preview().playing, false);
  assert.equal(m.pane().BHasClass('HPC3PreviewPlaying'), false);
  assert.equal(computed(visual, 'transitionProperty'), 'none');
  assert.equal(visual.style.preTransformScale2d, '0.6, 1');
  assert.equal(m.fill().clip, 'rect(0%, 60%, 100%, 0%)');
  for (const layer of ['Delta', 'Healing']) assert.equal(computed(m.find('HPColorsPreviewBar' + layer), 'animationName'), 'none');
  assert.equal(computed(m.find('HPColorsPreviewMotion'), 'animationName'), 'none');
  const before = visual.styleWrites.length;
  stale.fn();
  assert.equal(visual.styleWrites.length, before);
  assert.equal(m.playJobs().length, 0);
});

// ---- Ticket 19: the preview follows BAR STYLE (user decision) through the same plan/apply as world bars.

test('ticket 19 audit: preview anchored level and ultimate badges follow the OLD grid centre like world bars', () => {
  const m = booted({ previewLayout: true }); m.open(); m.slider(75);
  const level = m.find('HPColorsPreviewLevel'), ult = m.find('HPColorsPreviewUltPanel'), top = panel => parseFloat(panel.style.marginTop);
  const v1 = { level: top(level), ult: top(ult) };
  m.fire('HPColorsBarStyleOptionOld', 'onactivate');
  // Hero sample 1000 HP = one row: its boxes' middle is (3 + 0.6 - 9 + 2.5) * 0.8 = -2.32 from the bar's, which the
  // default badge offset misses by 1.1: the badges sit 1.22px lower.
  assert.ok(Math.abs(top(level) - (v1.level + 1.22)) < 0.002, 'level ' + top(level));
  assert.ok(Math.abs(top(ult) - (v1.ult + 1.22)) < 0.002, 'ultimate ' + top(ult));
  const plan = m.h.$.HPColorsV3Renderer.plan(m.preview().facts, m.settings());
  assert.equal(level.style.marginTop, plan.styles.level.marginTop); assert.equal(ult.style.marginTop, plan.styles.ult.marginTop);
  m.fire('HPColorsBarStyleOptionNone', 'onactivate');
  assert.equal(top(level), v1.level); assert.equal(top(ult), v1.ult);
});

// Ticket 20: the preview shows the chosen shake and the name/HP-text tilts from the renderer plan.
function control(m, key, side = 'enemy') {
  const row = m.h.$.HPColorsV3Settings.controls.find(r => r.key === key && (r.side === side || r.side === 'shared'));
  assert.ok(row, key); return row;
}
test('preview shake on edit: enabling runs native wiggle for exactly three seconds without PLAY feedback', () => {
  const m = booted({ previewLayout: true }); m.open();
  const toggle = control(m, 'damageShakeEnabled').toggleId;
  const motion = m.find('HPColorsPreviewMotion');
  m.fire(toggle, 'onactivate'); m.fire(toggle, 'onactivate');
  assert.equal(computed(motion, 'animationName'), 'active_damage_wiggle');
  assert.equal(computed(motion, 'animationDuration'), '0.2s');
  assert.equal(computed(motion, 'animationIterationCount'), 'infinite');
  assert.equal(m.preview().playing, false);
  assert.equal(m.preview().shown, 75);
  assert.equal(m.find('HPColorsPreviewBarDelta').BHasClass('HasHealth'), false);
  m.h.scheduler.runFor(2999);
  assert.equal(computed(motion, 'animationName'), 'active_damage_wiggle');
  m.h.scheduler.runFor(1);
  assert.equal(computed(motion, 'animationName'), 'none');
  assert.equal(m.preview().scheduled, false, 'preview leaves no timed work');
});

test('preview shake on edit: strength changes use every existing animation and dragging extends from the last change', () => {
  const m = booted({ previewLayout: true }); m.open();
  const row = control(m, 'damageShakeStrength'), motion = m.find('HPColorsPreviewMotion');
  for (let strength = 1; strength <= 10; strength++) {
    m.find(row.sliderId).value = strength;
    assert.equal(computed(motion, 'animationName'), strength === 3 ? 'active_damage_wiggle' : 'HPColorsV3Shake' + strength);
    m.h.scheduler.runFor(400);
  }
  m.h.releaseSlider(m.find(row.sliderId));
  m.h.scheduler.runFor(2599);
  assert.equal(computed(motion, 'animationName'), 'HPColorsV3Shake10', 'three seconds have not elapsed since the final drag value');
  m.h.scheduler.runFor(1);
  assert.equal(computed(motion, 'animationName'), 'none');
});

for (const stop of ['close', 'retire']) test('preview shake on edit: ' + stop + ' cancels the window and its stale timer', () => {
  const m = booted({ previewLayout: true }); m.open();
  m.submit(control(m, 'damageShakeStrength').entryId, 7);
  const stale = work(m.h).find(job => job.delay === 3);
  assert.ok(stale);
  if (stop === 'close') m.cancel();
  else m.h.$.HPColorsV3Preview.retire();
  assert.equal(work(m.h).some(job => job.delay === 3), false);
  assert.equal(m.pane().BHasClass('HPC3PreviewShakeEdit'), false);
  stale.fn();
  assert.equal(m.pane().BHasClass('HPC3PreviewShakeEdit'), false);
  if (stop === 'close') {
    m.open();
    assert.equal(computed(m.find('HPColorsPreviewMotion'), 'animationName'), 'none');
  }
});

// Ticket 21: outline widths and alignment in the preview follow the renderer plan on both sides.

// Ticket 22c: client.dll 6782 CitadelHeroScenePanelNew layout attributes are heroname/heroid/heroscenestyle
// (not `hero`); Shop loads the hero's m_strUIShoppingMap with point_camera, the stock in-HUD shop style.
test('ticket 22c: one static Infernus scene panel sits behind the preview bar, set only by layout attributes', () => {
  const m = booted(); m.open();
  const models = [];
  walk(m.h.contextPanel, panel => { if (panel.paneltype === 'CitadelHeroScenePanelNew') models.push(panel); });
  assert.equal(models.length, 1, 'exactly one scene panel in the Escape menu');
  const model = models[0], stage = m.find('HPColorsPreviewStage'), scale = m.find('HPColorsPreviewScale');
  assert.equal(model.id, 'HPColorsPreviewHeroModel');
  assert.equal(model.GetAttributeString('heroname', ''), 'hero_inferno');
  assert.equal(model.GetAttributeString('heroscenestyle', ''), 'Shop');
  // Live check 1: static heroname/heroscenestyle alone left camera="default_camera" and no model. Shop pose
  // (user choice): the explicit map/camera match Shop's m_strUIShoppingMap + point_camera.
  assert.equal(model.GetAttributeString('map', ''), 'maps/ui/hero_shop/inferno_shop.vmap');
  assert.equal(model.GetAttributeString('camera', ''), 'point_camera');
  // Live checks 3-4: heroid="1" is the attribute that makes the scene draw (heroname alone stays empty).
  for (const [name, value] of [['heroid', '1'], ['rendershadows', 'false'], ['rotate', 'None']])
    assert.equal(model.GetAttributeString(name, ''), value, name);
  // Live 1:1: client.dll 6785 has no renderdeferred/antialias scene-panel attribute, and the live E-H strip
  // drew without them, so they are not emitted.
  for (const name of ['renderdeferred', 'antialias']) assert.equal(model.GetAttributeString(name, 'absent'), 'absent', name);
  assert.equal(model.GetAttributeString('hittest', ''), 'false');
  const frame = m.find('HPColorsPreviewHeroFrame');
  assert.ok(model.GetParent() === frame && frame.GetParent() === stage, 'inside the unlayered frame in the stage');
  assert.ok(scale.GetParent() === stage, 'the bar wrapper shares the stage');
  assert.ok(stage.children.indexOf(frame) < stage.children.indexOf(scale), 'model is drawn first, behind the bar');
  // Bust framing: fixed px size/offset; the dedicated bust test checks the geometry.
  // No per-tick or per-change JS: the panel is pure layout + CSS.
  m.slider(30); m.play(); m.h.scheduler.runFor(5000);
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate'); m.fire('HPColorsNavUnitsButton', 'onactivate');
  assert.equal(model.styleWrites.length, 0, 'no inline style writes');
  assert.equal(Object.keys(model.events).length, 0, 'no panel events');
  assert.equal(model.GetAttributeString('heroname', ''), 'hero_inferno', 'attributes stay static');
});

// Ticket 22c live 1:1 (user 2026-10-15): the HERO stage is the live SHOW BOUNDS box. Its inner box has the
// 200:210 canvas aspect, and the canvas maps origin to origin at k = 284/200 for every bar size and offset.
const K = 1.42, STAGE_W = 284, STAGE_H = 298; // HERO stage inner box = round(284 * 210 / 200)
// Zoom-out (below): above 136.7 px the camera pulls back about the 1:1 canvas centre, (142, 149.1) stage px.
const ZOOM_WIDTH = 136.7, ANCHOR = { x: 100 * K, y: 105 * K };
function canvasRect(m) {
  const z = parseFloat(computed(m.find('HPColorsPreviewScale'), 'uiScale')) / 100, canvas = m.find('HPColorsPreviewCanvas');
  const x = parseFloat(computed(canvas, 'marginLeft')) * z, y = parseFloat(computed(canvas, 'marginTop')) * z;
  return { z, x, y, w: 200 * z, h: 210 * z };
}
test('ticket 22c live 1:1: the HERO canvas maps 1:1 onto the stage at a fixed k up to 136.7 px wide, for default, max-size and extreme-offset bars', () => {
  const m = booted({ previewLayout: true }); m.open();
  const stage = m.find('HPColorsPreviewStage'), scale = m.find('HPColorsPreviewScale'), bars = m.find('HPColorsPreviewBar');
  assert.ok(scale.GetParent() === stage, 'no head anchor: the scale wrapper is the stage child');
  walk(m.h.contextPanel, panel => assert.notEqual(panel.id, 'HPColorsPreviewHeadAnchor', 'head anchor removed'));
  assert.equal(computed(stage, 'height'), STAGE_H + 2 + 'px', 'inner box 284x298 inside the 1px border');
  assert.equal(STAGE_H, Math.round(STAGE_W * 210 / 200));
  // Ticket 27: the plate replaces the old segment-height slot, not the camera's inner geometry.
  const plate = m.find('HPColorsPreviewPlate'), scene = m.find('HPColorsPreviewSceneWindow');
  assert.ok(stage.GetParent() === scene && scene.GetParent() === plate); assert.equal(computed(stage, 'verticalAlign'), 'center');
  assert.equal(parseFloat(computed(plate, 'height')) - parseFloat(computed(stage, 'height')), 40, 'unchanged centre; scene window, not stage, clips below the camera box');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'settings/schema.json'), 'utf8'));
  const rows = Array.isArray(schema) ? schema : schema.controls || schema.rows || Object.values(schema).find(Array.isArray);
  const bounds = key => rows.find(row => row.key === key).bounds;
  const shift = () => bars.style.transform.match(/translate3d\(([-\d.]+)px, ([-\d.]+)px/).slice(1).map(Number);
  m.submit('HPColorsBarOffsetXEnemyEntry', 0); m.submit('HPColorsBarOffsetYEnemyEntry', 0);
  const [x0, y0] = shift(), base = { ...m.settings().side.enemy };
  const cases = [['default'], ['max size', { Width: bounds('barWidth')[1], Height: bounds('barHeight')[1] }]];
  for (const x of bounds('barOffsetX')) for (const y of bounds('barOffsetY')) cases.push(['offset ' + x + ',' + y, { OffsetX: x, OffsetY: y }]);
  cases.push(['max size + extreme offset', { Width: bounds('barWidth')[1], Height: bounds('barHeight')[1], OffsetX: 200, OffsetY: 210 }]);
  for (const [label, values] of cases) {
    for (const [key, value] of Object.entries(values || {})) m.submit('HPColorsBar' + key + 'EnemyEntry', value);
    const c = canvasRect(m), s = m.settings().side.enemy;
    if (s.barWidth > ZOOM_WIDTH) expectZoomedOut(m, s.barWidth, label); // zoom-out above 136.7 px (tests below)
    else {
      assert.equal(computed(scale, 'uiScale'), '142%', label + ': zoom never follows the bar');
      assert.ok(c.x === 0 && c.y === 0, label + ': canvas origin is the stage origin ' + JSON.stringify(c));
      assert.ok(Math.abs(c.w - STAGE_W) < 1e-9 && Math.abs(c.h - 210 * K) < 1e-9 && Math.abs(c.h - STAGE_H) < 0.5, label + ': canvas fills the stage');
    }
    const [tx, ty] = shift(); // the bar moves inside the canvas, so it paints at the mapping x its canvas position
    if (!(values && values.Width)) assert.ok(Math.abs(tx - x0 - s.barOffsetX) < 0.01 && Math.abs(ty - y0 - s.barOffsetY) < 0.01, label + ': renderer moved the bar by the offset');
    for (const key of Object.keys(values || {})) m.submit('HPColorsBar' + key + 'EnemyEntry', base['bar' + key]);
  }
  m.fire('HPColorsEnabledToggle', 'onactivate');
  assert.equal(computed(scale, 'uiScale'), '142%', 'master off keeps the mapping');
  m.fire('HPColorsEnabledToggle', 'onactivate');
  m.fire('HPColorsNavUnitsButton', 'onactivate');
  assert.equal(computed(stage, 'height'), '280px', 'unit kinds keep their stage');
  assert.notEqual(computed(scale, 'uiScale'), undefined);
  m.fire('HPColorsNavBarButton', 'onactivate');
  assert.equal(computed(scale, 'uiScale'), '142%'); assert.equal(canvasRect(m).x, 0);
});

// Ticket 22c live checks 5-8: a scene render ignores scissor clipping (overflow: clip, clip: rect() on itself
// or a parent); only a layered parent clips it (live 8). Unlayered panel:// copies drew nothing (live 6), while
// copies of a layered source render (live 8). In-panel fractions of the shop framing, measured from the live 8
// 596x685 panel: hat top 0.2102 of the height, hat brim 0.1846 of the width, hat centre 0.498 of the width.
const HAT = { top: 0.2102, width: 0.1846, cx: 0.498 };
function bustGeometry(m) {
  const model = m.find('HPColorsPreviewHeroModel'), px = key => parseFloat(computed(model, key));
  const w = px('width'), h = px('height'), x = px('marginLeft'), y = px('marginTop');
  return { model, w, h, x, y, hatTop: y + HAT.top * h, hatWidth: HAT.width * w, hatCx: x + HAT.cx * w };
}

// Live check 8: scene renders ignore scissor clipping (overflow: clip, clip: rect()) but a parent forced onto
// its own composition layer (opacity < 1 or an opacity-brush) clips them; background-color alone does not.
test('ticket 22c live 8 / ticket 27: the oversized scene is clipped at the layered plate window, not the camera stage', () => {
  const m = booted({ previewLayout: true }); m.open();
  const g = bustGeometry(m), scale = m.find('HPColorsPreviewScale'), stage = m.find('HPColorsPreviewStage');
  const frame = m.find('HPColorsPreviewHeroFrame');
  assert.ok(g.model.GetParent() === frame && frame.GetParent() === stage && stage.children.indexOf(frame) < stage.children.indexOf(scale));
  assert.equal(computed(frame, 'width'), '100%'); assert.equal(computed(frame, 'height'), '100%');
  assert.equal(computed(frame, 'margin'), undefined); assert.equal(computed(frame, 'marginTop'), undefined);
  const scene = m.find('HPColorsPreviewSceneWindow');
  assert.ok(stage.GetParent() === scene);
  for (const unlayered of [stage, frame]) {
    assert.equal(computed(unlayered, 'overflow'), 'noclip');
    assert.equal(computed(unlayered, 'opacityBrush'), undefined);
    assert.equal(computed(unlayered, 'opacityMask'), undefined);
    assert.equal(computed(unlayered, 'opacity'), undefined);
  }
  assert.equal(computed(scene, 'overflow'), 'clip');
  assert.match(computed(scene, 'opacityBrush'), /^gradient\(\s*linear, 0% 0%, 0% 100%, from\(\s*#ffffff\s*\), to\(\s*#ffffff\s*\)\s*\)$/, 'solid-white opacity brush, fully visible');
  assert.equal(computed(g.model, 'clip'), undefined, 'no ignored clip: rect() left on the scene panel');
  assert.equal(computed(g.model, 'transform'), undefined, 'sized by layout, not a transform');
  assert.ok(Math.abs(g.w / g.h - 596 / 685) < 0.005, 'live 8 panel aspect kept, so the camera image only scales');
  // User 2026-10-15: keep the live reference hat size/top, but centre it horizontally in the canvas.
  // User 2026-10-16: model 10% higher (30 stage px = 21.1 canvas) and camera 10% wider (g = 0.9 about the hat):
  // hat 45.8 * 0.9 = 41.2 wide, top 130.6 - 21.1 = 109.5, centre x 100 (50% of width).
  const unit = { width: g.hatWidth / K, top: g.hatTop / K, cx: g.hatCx / K };
  assert.ok(Math.abs(unit.width - 41.2) < 1, 'hat width ' + JSON.stringify(unit));
  assert.ok(Math.abs(unit.top - 109.5) < 1, 'hat top ' + JSON.stringify(unit));
  assert.ok(Math.abs(unit.cx - 100) < 1, 'hat centre ' + JSON.stringify(unit));
  assert.ok(Math.abs(unit.top / 210 - 0.521) < 0.01 && Math.abs(unit.cx / 200 - 0.5) < 0.01);
  const shown = () => computed(g.model, 'visibility');
  assert.equal(shown(), 'visible');
  m.fire('HPColorsNavUnitsButton', 'onactivate'); assert.equal(shown(), 'collapse');
  m.fire('HPColorsNavBarButton', 'onactivate'); m.cancel(); assert.equal(shown(), 'collapse');
  assert.equal(g.model.styleWrites.length + frame.styleWrites.length, 0, 'static CSS, no JS');
});

// Ticket 22c zoom-out (user 2026-10-15): above HERO_ZOOM_WIDTH = 136.7 px of active-side bar width the HERO
// camera pulls back by f = 136.7 / width about the 1:1 canvas centre (142, 149.1 stage px). The canvas mapping
// and the scene panel's layout size/margins scale together, so the model <-> canvas relation stays 1:1.
const CAMERA_KEYS = { HPColorsPreviewScale: ['uiScale'], HPColorsPreviewCanvas: ['marginLeft', 'marginTop'],
  HPColorsPreviewHeroModel: ['width', 'height', 'marginLeft', 'marginTop'] };
function cameraWrites(m) {
  return Object.entries(CAMERA_KEYS).reduce((sum, [id, keys]) =>
    sum + m.find(id).styleWrites.filter(write => keys.includes(write.property)).length, 0);
}
function heroUnits(m) {
  const c = canvasRect(m), g = bustGeometry(m);
  return { c, g, width: g.hatWidth / c.z, top: (g.hatTop - c.y) / c.z, cx: (g.hatCx - c.x) / c.z };
}
function expectOneToOne(m, label) {
  const c = canvasRect(m), model = m.find('HPColorsPreviewHeroModel');
  assert.equal(computed(m.find('HPColorsPreviewScale'), 'uiScale'), '142%', label + ': fixed 1:1 mapping');
  assert.ok(c.x === 0 && c.y === 0, label + ': canvas origin is the stage origin ' + JSON.stringify(c));
  assert.deepEqual(['width', 'height', 'marginLeft', 'marginTop'].map(key => computed(model, key)),
    ['316.8px', '364.5px', '-15.8px', '78.8px'], label + ': model at the centred 1:1 geometry');
}
function expectZoomedOut(m, width, label) {
  const f = ZOOM_WIDTH / width, u = heroUnits(m), c = u.c;
  assert.ok(Math.abs(c.z - K * f) < 0.001, label + ': canvas mapping k = 1.42 * ' + f + ', got ' + c.z);
  assert.ok(Math.abs(c.x + c.w / 2 - ANCHOR.x) < 0.2 && Math.abs(c.y + c.h / 2 - ANCHOR.y) < 0.2, label + ': canvas centred on the anchor ' + JSON.stringify(c));
  assert.ok(Math.abs(u.g.w - 316.8 * f) < 0.5 && Math.abs(u.g.h - 364.5 * f) < 0.5, label + ': model scaled by f ' + JSON.stringify([u.g.w, u.g.h]));
  assert.ok(Math.abs(u.g.w / u.g.h - 596 / 685) < 0.005, label + ': model aspect kept');
  assert.ok(Math.abs(u.width - 41.2) < 1 && Math.abs(u.top - 109.5) < 1 && Math.abs(u.cx - 100) < 1,
    label + ': model <-> canvas relation unchanged ' + JSON.stringify([u.width, u.top, u.cx]));
  assert.ok(Math.abs(width * c.z - ZOOM_WIDTH * K) < 0.5, label + ': bar keeps its 136.7 px on-stage width');
}

for (const width of [116.92, 200, 316]) for (const remount of ['onload', 'attach']) {
  test('F5: unchanged HERO width ' + width + ' rewrites every cache after tree remount via ' + remount, () => {
    const m = booted({ previewLayout: true }); m.open();
    if (width !== 116.92) m.submit('HPColorsBarWidthEnemyEntry', width);
    m.h.scheduler.runFor(1000);
    const before = m.find('HPColorsPreviewCanvas'), config = m.settings();
    if (remount === 'onload') walk(m.h.contextPanel, panel => { panel.valid = false; });
    m.boot.mount();
    modelPreviewLayout(m, 1);
    if (remount === 'onload') { m.boot.onload(); m.open(); }
    else {
      assert.equal(before.IsValid(), true, 'the old pane still exists under another root');
      assert.equal(m.h.$.HPColorsV3Preview.attach(m.find('HPColorsMenuHost'), config), true);
      m.h.$.HPColorsV3Preview.open();
    }
    m.h.scheduler.runFor(1000);
    assert.ok(m.find('HPColorsPreviewCanvas') !== before, 'new panel identity');
    assert.equal(m.preview().available, true); assert.equal(m.preview().open, true);
    assert.equal(m.preview().facts.side, 'enemy'); assert.equal(m.preview().hp, 75);
    assert.equal(m.find('HPColorsPreviewBarVisualFill').style.preTransformScale2d, '0.75, 1');
    assert.equal(m.find('HPColorsPreviewBarVisualFill').style.transform, 'translateX(-8.62px)');
    assert.notEqual(m.find('HPColorsPreviewCanvas').style.marginLeft, undefined, 'new canvas receives its cached left');
    assert.notEqual(m.find('HPColorsPreviewCanvas').style.marginTop, undefined, 'new canvas receives its cached top');
    if (width === 116.92) expectOneToOne(m, remount);
    else expectZoomedOut(m, width, remount);
    const writes = cameraWrites(m);
    m.h.$.HPColorsV3Preview.setSettings(config);
    m.slider(40); m.h.scheduler.runFor(1000);
    assert.equal(cameraWrites(m), writes, 'camera writes remain cached on the adopted tree');
  });
}

test('ally parity: native HP follows the stock damage gate, not the custom-number setting or an invented live level', () => {
  const m = booted({ previewLayout: true }); m.open();
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  const hp = m.find('HPColorsPreviewHpText'), level = m.find('HPColorsPreviewLevel');
  const world = loadLayout('unit_status_overlay_v2.xml'), carrier = world.harness.root;
  carrier.classes = ['CLASS_PLAYER', 'player', 'friend', 'ShowAllyHealthValue'];
  const native = world.harness.contextPanel.FindChildTraverse('UnitHealthbarValue');
  assert.equal(m.settings().side.ally.hpTextVisible, false, 'ally defaults release the native number');
  assert.equal(m.preview().facts.level, 0, 'the world planner does not read ally levels');
  assert.equal(computed(level, 'visibility'), 'collapse', 'no stock ally-level badge exists to fabricate');
  m.slider(83);
  assert.equal(hp.text, '830', '1000-max-HP sample produces 830 only at 83%, not at its default 75%');
  assert.equal(computed(hp, 'visibility'), computed(native, 'visibility'), 'ShowAllyHealthValue reserves the native label');
  assert.equal(computed(hp, 'opacity'), '0', 'idle native HP is not forced visible just to imitate a screenshot');
  assert.equal(computed(hp, 'horizontalAlign'), 'right');
  assert.equal(computed(hp, 'marginRight'), '70px', 'world plan compensates the 200px canvas back to the native 100px frame');
  assert.equal(computed(hp, 'marginTop'), '66px', 'native label sits below the bar, not in the custom readout row');
  assert.ok(hp.GetParent() === m.find('HPColorsPreviewInfo'));
  m.play(); m.h.scheduler.runFor(450);
  carrier.AddClass('active_damage');
  assert.equal(m.preview().shown, 72);
  assert.equal(computed(hp, 'opacity'), computed(native, 'opacity'), 'damage opens the same native opacity gate');
  assert.equal(computed(hp, 'opacity'), '1');
  assert.equal(computed(hp, 'transitionDelay'), computed(native, 'transitionDelay'));
  m.h.scheduler.runFor(1800);
  assert.equal(m.preview().shown, 28, 'healing step');
  assert.equal(computed(hp, 'opacity'), '0', 'healing no longer advertises active damage');
  m.slider(83);
  m.fire('HPColorsHpTextVisibleAllyToggle', 'onactivate');
  assert.equal(computed(hp, 'opacity'), '1', 'custom HP explicitly bypasses the native damage gate');
  assert.ok(hp.GetParent() === m.find('HPColorsPreviewReadoutLine'));
  m.fire('HPColorsHpTextVisibleAllyToggle', 'onactivate');
  assert.equal(computed(hp, 'opacity'), '0', 'release returns to native idle presentation');
});

test('ticket 27: the unbacked preview column holds a rough paper plate around the centred unchanged stage', () => {
  const m = booted({ previewLayout: true }); m.open();
  const pane = m.pane(), stage = m.find('HPColorsPreviewStage'), plate = m.find('HPColorsPreviewPlate'), title = m.find('HPColorsPreviewTitle');
  assert.equal(computed(pane, 'backgroundColor'), undefined); assert.equal(computed(pane, 'borderLeft'), undefined);
  assert.equal(computed(pane, 'padding'), '110px 22px 18px 22px', 'leave the engine party-icon area clear');
  const scene = m.find('HPColorsPreviewSceneWindow');
  assert.ok(stage.GetParent() === scene && scene.GetParent() === plate && plate.GetParent() === pane);
  assert.equal(computed(plate, 'padding'), '8px');
  assert.equal(scene.GetAttributeString('hittest', ''), 'false'); assert.equal(scene.GetAttributeString('hittestchildren', ''), 'false');
  assert.equal(computed(scene, 'width'), '100%'); assert.equal(computed(scene, 'height'), '100%');
  assert.ok(parseFloat(computed(plate, 'height')) - 16 > parseFloat(computed(stage, 'height')), 'scene window extends beyond the stage bottom');
  assert.equal(plate.GetAttributeString('hittest', ''), 'false'); assert.equal(plate.GetAttributeString('hittestchildren', ''), 'false');
  assert.equal(computed(plate, 'backgroundColor'), '#59544C'); assert.equal(computed(plate, 'borderRadius'), '10px');
  assert.match(computed(plate, 'opacityMask'), /masks\/rough_edge_01_png\.vtex/);
  const backdrop = m.find('HPColorsPreviewBackdrop');
  assert.ok(backdrop.GetParent() === scene && scene.children.indexOf(backdrop) < scene.children.indexOf(stage));
  assert.equal(backdrop.paneltype, 'Image'); assert.equal(backdrop.GetAttributeString('src', ''), 's2r://panorama/images/buttons/temp_preview_panel_subtitles_png.vtex');
  assert.equal(backdrop.GetAttributeString('scaling', ''), 'stretch-to-cover-preserve-aspect'); assert.equal(backdrop.GetAttributeString('hittest', ''), 'false');
  assert.equal(computed(backdrop, 'width'), '100%'); assert.equal(computed(backdrop, 'height'), '100%');
  assert.equal(computed(backdrop, 'opacityMask'), undefined, 'one shared window masks both backdrop and model');
  assert.equal(computed(stage, 'width'), '286px'); assert.equal(computed(stage, 'height'), '300px'); assert.equal(computed(stage, 'border'), '1px solid #00000000');
  assert.equal(computed(stage, 'horizontalAlign'), 'center'); assert.equal(computed(stage, 'verticalAlign'), 'center');
  assert.equal(computed(m.find('HPColorsPreviewScale'), 'uiScale'), '142%');
  assert.equal(computed(title, 'fontSize'), '24px'); assert.equal(computed(title, 'fontWeight'), 'bold'); assert.equal(computed(title, 'color'), '#FFEFD7CC');
  const frame = m.find('HPColorsPreviewHeroFrame');
  assert.equal(computed(frame, 'opacityMask'), undefined);
  assert.match(computed(scene, 'opacityMask'), /shop\/catalog\/cards\/icon_mask03_psd\.vtex/);
  assert.match(computed(scene, 'opacityBrush'), /from\(#ffffff\), to\(#ffffff\)/, 'vignette never replaces the live-proven clipping layer');
  assert.equal(computed(m.find('HPColorsPreviewHeroModel'), 'opacityMask'), undefined, 'mask belongs to the shared scene window');
  m.fire('HPColorsNavUnitsButton', 'onactivate'); assert.equal(computed(stage, 'height'), '280px');
  assert.equal(computed(plate, 'backgroundColor'), '#59544C');
});

test('ticket 27: preview side and kind controls are stock pills whose fill tracks every selection and page switch', () => {
  const m = booted(); m.open();
  function selected(key, choice, options) {
    for (const option of options) {
      const pill = m.find('HPColorsPreview' + key + 'Option' + option);
      assert.equal(pill.BHasClass('SecondaryButton'), true); assert.equal(pill.BHasClass('light'), true);
      assert.equal(pill.BHasClass('HPC3SegmentButton'), false, 'setting-radio styles must not strip preview pills');
      assert.equal(pill.BHasClass('Selected'), option === choice); assert.equal(pill.BHasClass('fill'), option === choice);
      assert.equal(pill.children[0].GetAttributeString('hittest', ''), 'false');
    }
  }
  selected('Side', 'Enemy', ['Enemy', 'Ally']); m.fire('HPColorsPreviewSideOptionAlly', 'onactivate'); selected('Side', 'Ally', ['Enemy', 'Ally']);
  m.fire('HPColorsNavUnitsButton', 'onactivate'); selected('Kind', 'Neutral', ['Neutral', 'Objective']);
  for (const kind of ['Objective', 'Neutral']) {
    m.fire('HPColorsPreviewKindOption' + kind, 'onactivate'); selected('Kind', kind, ['Neutral', 'Objective']);
    assert.equal(computed(m.find('HPColorsPreviewSideSegment'), 'visibility'), kind === 'Neutral' ? 'collapse' : undefined);
  }
  m.fire('HPColorsNavBarButton', 'onactivate'); selected('Side', 'Ally', ['Enemy', 'Ally']);
});

test('ticket 27: Health label, native slider and live value share one row; sliding still paints the selected sample', () => {
  const m = booted(); m.open();
  const slider = m.find('HPColorsPreviewHealthSlider'), row = slider.GetParent(), value = m.find('HPColorsPreviewHealthValue'), label = row.children[0];
  assert.deepEqual(row.children.map(panel => panel.paneltype), ['Label', 'Slider', 'Label']);
  assert.ok(row.children[1] === slider && row.children[2] === value);
  assert.equal(label.text, 'Health'); assert.equal(computed(label, 'width'), '100px'); assert.equal(computed(row, 'flowChildren'), 'right');
  assert.equal(computed(slider, 'maxWidth'), '240px'); assert.equal(computed(slider, 'height'), '30px');
  for (const id of ['SliderTrack', 'SliderTrackProgress', 'SliderThumb']) {
    const native = m.h.$.CreatePanel('Panel', slider, id);
    assert.equal(computed(native, 'backgroundColor'), undefined, 'number slider inherits stock ' + id);
  }
  m.slider(37); assert.equal(value.text, '37%'); assert.ok(Math.abs(m.preview().facts.fraction - 0.37) < 1e-9);
  m.fire('HPColorsPreviewSideOptionAlly', 'onactivate'); m.slider(63); assert.equal(value.text, '63%');
  assert.equal(m.preview().side, 'ally'); assert.ok(Math.abs(m.preview().facts.fraction - 0.63) < 1e-9);
});

test('preview Play stays a stock light-filled pill while playing; status and help use stock dim text', () => {
  const m = booted(); m.open();
  const play = m.find('HPColorsPreviewPlay'), label = m.find('HPColorsPreviewPlayLabel');
  const status = m.find('HPColorsPreviewStatus'), note = m.find('HPColorsPreviewNote');
  for (const panel of [status, note]) {
    assert.equal(computed(panel, 'color'), panel === note ? '#FFEFD788' : '#FFEFD744'); assert.equal(panel.GetAttributeString('hittest', ''), 'false');
  }
  assert.equal(computed(status, 'fontSize'), '16px'); assert.equal(computed(note, 'fontSize'), '16px');
  assert.equal(computed(note, 'whiteSpace'), 'normal'); assert.equal(label.GetAttributeString('hittest', ''), 'false');
  for (const playing of [true, false]) {
    m.play(); assert.equal(m.preview().playing, playing); assert.equal(label.text, playing ? 'STOP' : 'PLAY DAMAGE / HEAL');
    for (const name of ['SecondaryButton', 'light', 'fill']) assert.equal(play.BHasClass(name), true);
    for (const property of ['width', 'height', 'backgroundColor', 'border']) assert.equal(computed(play, property), undefined, 'inherits native pill ' + property);
    assert.equal(computed(label, 'color'), undefined, 'no old green/amber Playing override');
    assert.equal(computed(label, 'verticalAlign'), 'center'); assert.equal(computed(label, 'horizontalAlign'), 'center'); assert.equal(computed(label, 'marginBottom'), '0px');
  }
});

test('ticket 29: Health input uses the native 0-100 value directly, clamps and rounds without editing settings', () => {
  const m = booted(); m.open();
  const before = m.settings(), slider = m.find('HPColorsPreviewHealthSlider');
  assert.deepEqual([slider.min, slider.max, slider.increment], [0, 100, 1]);
  // This tests delivered native values, not the engine's pointer hit-test or track-to-value mapping.
  for (const [raw, expected] of [[0, 0], [25, 25], [50, 50], [75, 75], [100, 100],
    [37.6, 38], [-10, 0], [110, 100]]) {
    m.slider(raw);
    assert.equal(m.preview().hp, expected);
    assert.equal(m.find('HPColorsPreviewHealthValue').text, expected + '%');
    assert.equal(m.find('HPColorsPreviewHpText').text, String(expected * 10));
  }
  for (const raw of [NaN, Infinity, 'not a number']) {
    m.slider(raw); assert.equal(m.preview().hp, 100, 'non-finite native values are ignored');
  }
  assert.deepEqual(m.settings(), before);
  for (let node = slider; node; node = node.GetParent()) {
    assert.notEqual(node.GetAttributeString('hittestchildren', ''), 'false', 'no disabled hit-test ancestor');
  }
  const plate = m.find('HPColorsPreviewPlate');
  assert.equal(plate.GetAttributeString('hittestchildren', ''), 'false', 'oversized scene cannot intercept slider input');
});

for(const label of ['Critical','Assassinate','Unkillable']) test(`ticket 28: preview ${label} label reflects visibility and position then releases`,()=>{
  const m=booted({previewLayout:true}),key=label.toLowerCase();
  m.open();m.slider(10);
  const panel=m.find('HPColorsPreview'+label+'Indicator'),canvas=m.find('HPColorsPreviewCanvas');
  assert.equal(computed(panel,'visibility'),label==='Critical'?'visible':'collapse');
  m.submit('HPColors'+label+'OffsetXEntry',12);m.submit('HPColors'+label+'OffsetYEntry',-7);
  const anchor=m.find('HPColorsPreview'+label+'Anchor');
  assert.ok(panel.GetParent()===anchor);
  assert.equal(anchor.style.transform,'translate3d(12px, -10.8px, 0px)');
  assert.equal(computed(panel,'visibility'),'visible','editing a normally inactive status shows its sample');
  m.fire('HPColors'+label+'IndicatorVisibleToggle','onactivate');
  assert.equal(computed(panel,'visibility'),'collapse');
  assert.equal(m.settings().shared[key+'IndicatorVisible'],false);
  m.fire('HPColors'+label+'IndicatorVisibleToggle','onactivate');
  assert.equal(computed(panel,'visibility'),'visible');
  m.submit('HPColorsBarOffsetXEnemyEntry',20);m.submit('HPColorsBarOffsetYEnemyEntry',15);
  assert.equal(anchor.style.transform,'translate3d(32px, 8px, 0px)');
  m.submit('HPColors'+label+'OffsetXEntry',0);m.submit('HPColors'+label+'OffsetYEntry',0);
  assert.ok(panel.GetParent()===canvas);assert.equal(anchor.style.transform,'');
  m.submit('HPColors'+label+'OffsetXEntry',12);
  m.fire('HPColorsEnabledToggle','onactivate');
  assert.ok(panel.GetParent()===canvas);assert.equal(anchor.style.transform,'');
  assert.equal(computed(m.find('HPColorsPreviewCriticalIndicator'),'visibility'),'visible','master off retains native critical state');
});

test('the shared painter reports painted and reason; the status line and inspect read them', () => {
  const m = booted();
  m.open();
  const text = m.find('HPColorsPreviewStatus').text, state = m.preview();
  assert.match(text, /Your settings|Stock look|Waiting for layout|HP Colors is off|Turn on Customize/);
  assert.equal(state.status, text);
  assert.equal(state.painted, /Your settings/.test(text));
});

test('HP type Vertical: the preview stands the bar beside the hero in the window edition only', () => {
  // From the source: a staged renderer has its switch folded away.
  const window = { transformScript: (file, source) => file.includes('hp_colors_v3_renderer')
    ? enableCanvasWindow(require('node:fs').readFileSync(require('node:path').join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8')) : source };
  const read = (options, edit) => {
    const m = booted(options);
    m.open();
    const change = patch => { const next = m.settings(); patch(next.side); m.api().applySettings(next); m.h.scheduler.runFor(500); };
    edit(m, change);
    const canvas = m.find('HPColorsPreviewCanvas');
    return { m, change, canvas, upright: () => canvas.BHasClass('HPColorsV3Vertical'),
      bar: () => m.find('HPColorsPreviewBar').style.transform || '', model: () => m.find('HPColorsPreviewHeroModel').style.marginTop,
      zoom: () => m.find('HPColorsPreviewScale').style.uiScale, parent: id => m.find(id).GetParent().id,
      column: () => m.find('HPColorsPreviewPickups').BHasClass('HPColorsV3FxColumn') };
  };
  const vertical = sides => { sides.enemy.hpType = 'vertical'; };

  const p = read(window, (m, change) => change(vertical));
  assert.equal(p.upright(), true);
  assert.match(p.bar(), /rotateZ\(-90deg\)/);
  assert.deepEqual([p.parent('HPColorsPreviewLevel'), p.parent('HPColorsPreviewHpText'), p.column()],
    ['HPColorsPreviewReadoutLine', 'HPColorsPreviewReadoutLine', true]);
  assert.ok(parseFloat(p.zoom()) < 142, 'the camera pulls back to fit the bar: ' + p.zoom());
  const moved = p.model();

  const before = p.bar();
  p.change(sides => { sides.enemy.verticalBarLength = 130; });
  assert.notEqual(p.bar(), before);
  p.change(sides => { sides.enemy.barSide = 'right'; });
  assert.equal(p.canvas.BHasClass('HPColorsV3VerticalRight'), true);

  p.m.fire('HPColorsPreviewSideOptionAlly', 'onactivate');
  p.m.h.scheduler.runFor(500);
  assert.deepEqual([p.upright(), p.column(), p.parent('HPColorsPreviewLevel'), p.zoom()], [false, false, 'HPColorsPreviewInfo', '142%']);
  assert.notEqual(p.model(), moved, 'the hero returns to its horizontal place');
  p.m.fire('HPColorsPreviewSideOptionEnemy', 'onactivate');
  p.m.h.scheduler.runFor(500);
  assert.equal(p.upright(), true);
  p.change(sides => { sides.enemy.hpType = 'horizontal'; });
  assert.deepEqual([p.upright(), /rotateZ\(-90deg\)/.test(p.bar()), p.zoom()], [false, false, '142%']);

  const stock = read({}, (m, change) => change(vertical));
  assert.deepEqual([stock.upright(), stock.column(), /rotateZ\(-90deg\)/.test(stock.bar()), stock.zoom()], [false, false, false, '142%']);
});

test('HP type switches: every preview part sits where a freshly opened preview puts it, on the first paint too', () => {
  // The game lays panels out on the next frame, and the menu reselects the page in the same frame as some edits.
  // From the source: a staged renderer has its switch folded away.
  const window = { previewLayout: 'engine', transformScript: (file, source) => file.includes('hp_colors_v3_renderer')
    ? enableCanvasWindow(require('node:fs').readFileSync(require('node:path').join(__dirname, '../panorama/scripts/hp_colors_v3_renderer.js'), 'utf8')) : source };
  const run = (m, ms) => { for (let at = 0; at < ms; at += 20) { m.relayout(); m.h.scheduler.runFor(20); } };
  const type = (m, value) => { const next = m.settings(); next.side.enemy.hpType = value; m.api().applySettings(next); };
  const repaint = m => m.fire('HPColorsSubNavBarSizeAndPositionButton', 'onactivate');
  const places = m => {
    const out = {};
    (function walk(panel) {
      const style = {};
      // The renderer releases these name alignments by writing the stock value.
      for (const [key, value] of Object.entries(panel.style))
        if (typeof value !== 'function' && value != null && value !== '' && !(panel.id === 'HPColorsPreviewName' && /Align$/.test(key))) style[key] = String(value);
      out[panel.id] = { parent: panel.GetParent().id, style };
      panel.children.forEach(walk);
    })(m.find('HPColorsPreviewCanvas'));
    return out;
  };
  const fresh = value => { const m = booted(window); type(m, value); m.open(); run(m, 2000); return places(m); };
  const want = { vertical: fresh('vertical'), horizontal: fresh('horizontal') };

  const m = booted(window); m.open(); run(m, 2000);
  for (const [step, value] of ['vertical', 'horizontal', 'vertical', 'horizontal'].entries()) {
    type(m, value);
    assert.deepEqual(places(m), want[value], step + ' ' + value + ': first paint');
    repaint(m);
    assert.deepEqual(places(m), want[value], step + ' ' + value + ': same-frame repaint');
    run(m, 2000);
    assert.deepEqual(places(m), want[value], step + ' ' + value + ': settled');
  }
  for (const value of ['vertical', 'horizontal']) {
    m.cancel(); type(m, value); m.open(); repaint(m); run(m, 2000);
    assert.deepEqual(places(m), want[value], value + ': after closing and opening the menu');
  }
});

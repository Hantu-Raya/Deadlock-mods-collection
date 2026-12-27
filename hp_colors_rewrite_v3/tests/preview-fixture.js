'use strict';
const assert = require('node:assert/strict');
const { loadLayout, parseLayout, runInVm, latestPublishedConfig } = require('./boot-layout');
const { modelPreviewLayout } = require('./preview-layout');

function booted(options = {}) {
  const boot = loadLayout('hud_escape_menu.xml', options);
  boot.includeScripts();
  const h = boot.harness;
  let menuApi;
  const store = h.$.HPColorsV3Store;
  h.$.HPColorsV3Store = { ...store, attach(api) { menuApi = api; return store.attach(api); } };
  boot.onload();
  const find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const fire = (id, event) => { const panel = find(id); assert.equal(typeof panel.events[event], 'function', id + ' ' + event); panel.events[event](); };
  const m = {
    boot, h, find, fire,
    api: () => menuApi,
    pane: () => find('HPColorsPreview'),
    preview: () => h.$.HPColorsV3Preview.inspect(),
    settings: () => latestPublishedConfig(h).settings,
    open: () => runInVm(find('HPColorsMenuButton').GetAttributeString('onactivate', ''), boot.context),
    cancel: () => runInVm(boot.panelNode.attrs.oncancel, boot.context),
    slider: value => { find('HPColorsPreviewHealthSlider').value = value; fire('HPColorsPreviewHealthSlider', 'onvaluechanged'); },
    play: () => fire('HPColorsPreviewPlay', 'onactivate'),
    submit: (id, text) => { find(id).text = String(text); fire(id, 'ontextentrysubmit'); },
    fill: () => find('HPColorsPreviewBarFill').style,
    jobs: () => h.scheduler.jobs.filter(job => job.fn && ['previewStep', 'previewSettle'].includes(job.fn.name)),
    playJobs: () => h.scheduler.jobs.filter(job => job.fn && job.fn.name === 'previewStep'),
  };
  if (options.previewLayout) modelPreviewLayout(m, options.baseUiScale || 1, options.previewLayout === 'engine');
  return m;
}

module.exports = { booted };

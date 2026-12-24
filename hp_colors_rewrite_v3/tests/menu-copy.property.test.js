'use strict';
// Rule copy-survives-clipboard-failure. Every COPY in the menu puts its text on the clipboard when either route
// works (direct event, then the focused and selected TextEntry), says what happened, and leaves the text in the box
// when neither does. Exhaustive: each COPY x each outcome of both routes, in one boot.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout } = require('./boot-layout');
const { profile, launch } = require('./storage-fixture');

const NAME = 'hanturaya101';
// Live 6821: the Escape menu throws "Invalid number of arguments" on the direct event.
const LIVE = 'Invalid number of arguments for event in DispatchEvent for CopyStringToClipboard';
const DIRECT = { ok: {}, throws: { clipboardThrows: LIVE }, refused: { clipboardResult: false } };
const CARRIER = { ok: {}, throws: { textEntryCopyThrows: true }, refused: { textEntryCopyResult: false } };
const codeCopy = kind => ({ name: kind + ' code', button: 'HPColors' + kind + 'CopyButton', entry: 'HPColors' + kind + 'CodeEntry',
  status: 'HPColorsCodeStatus', done: kind + ' code copied.', manual: 'Code is in the box; copy it manually.', text: /^HPC3/ });
const COPIES = [codeCopy('Settings'), codeCopy('Bundle'),
  { name: 'preset code', open: ['HPColorsNavPresetsButton', 'HPColorsPresetDefault'], button: 'HPColorsPresetSelectedCopyButton',
    entry: 'HPColorsBundleCodeEntry', status: 'HPColorsPresetStatus', done: 'Preset code copied.',
    manual: 'The preset code is in the Bundle code box; copy it manually.', text: /^HPC3\S{16,}$/ },
  { name: 'FEEDBACK name', open: ['HPColorsPreviewFeedbackButton'], button: 'HPColorsFeedbackNameButton', entry: 'HPColorsFeedbackNameEntry',
    status: 'HPColorsFeedbackStatus', done: 'Copied ' + NAME + '. Paste it in Discord\'s Add Friend.',
    manual: 'Could not copy. Add ' + NAME + ' on Discord.', text: new RegExp('^' + NAME + '$'), refocus: 'HPColorsFeedbackNameButton' }];

test('PROP copy: any COPY survives either clipboard route failing', () => {
  const options = {}; // Read by the mock at every dispatch.
  const f = launch(profile(), { boot: () => loadLayout('hud_escape_menu.xml', { harnessOptions: options }) }); f.run(2000);
  const h = f.harness, find = id => { const panel = h.contextPanel.FindChildTraverse(id); assert.ok(panel, id); return panel; };
  const activate = id => find(id).events.onactivate();
  h.$.HPColorsMenuToggle();
  for (const copy of COPIES) for (const [direct, first] of Object.entries(DIRECT)) for (const [carrier, second] of Object.entries(CARRIER)) {
    const where = copy.name + ', direct ' + direct + ', carrier ' + carrier;
    for (const key of ['clipboardThrows', 'clipboardResult', 'textEntryCopyThrows', 'textEntryCopyResult']) delete options[key];
    Object.assign(options, first, second);
    for (const id of copy.open || []) activate(id);
    const entry = find(copy.entry); entry.text = ''; entry.focused = entry.allSelected = false;
    let refocused = 0;
    if (copy.refocus) { const button = find(copy.refocus), focus = button.SetFocus.bind(button); button.SetFocus = () => { refocused++; focus(); }; }
    h.clipboardWrites.length = 0; h.dispatches.length = 0; find(copy.status).text = '';
    activate(copy.button);
    const viaEntry = h.dispatches.filter(event => event[0] === 'TextEntryCopyToClipboard');
    const copied = direct === 'ok' || carrier === 'ok';
    assert.equal(find(copy.status).text, copied ? copy.done : copy.manual, where);
    assert.equal(find(copy.status).BHasClass('ToneError'), false, where + ': a clipboard failure is not an error');
    assert.equal(h.clipboardWrites.length, copied ? 1 : 0, where);
    assert.equal(viaEntry.length, direct === 'ok' ? 0 : 1, where + ': the entry is the fallback only');
    if (direct !== 'ok') {
      assert.ok(viaEntry[0][1] === entry, where + ': copies from its own entry');
      assert.equal(entry.focused && entry.allSelected, true, where + ': the entry is focused and selected first');
    }
    const text = String(entry.text);
    // The code boxes always show the code; the preset and name carriers are only filled when the direct event fails.
    if (copy.status === 'HPColorsCodeStatus' || direct !== 'ok') assert.match(text, copy.text, where + ': the text is in the box');
    if (copied) assert.match(h.clipboardWrites[0], copy.text, where);
    if (copied && text) assert.equal(h.clipboardWrites[0], text, where);
    if (copy.refocus) {
      assert.equal(refocused > 0, direct !== 'ok', where + ': focus returns to the name');
      assert.equal(find('HPColorsFeedbackDialog').BHasClass('Open'), true, where);
    }
  }
});

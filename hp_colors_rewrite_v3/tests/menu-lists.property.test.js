'use strict';
// What the menu lists: search results, fold counts and the reset confirmation, each against a model of the schema.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadLayout } = require('./boot-layout');
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
const words = text => String(text).toLowerCase().split(/[^a-z0-9#%]+/).filter(Boolean);

function menu() {
  const boot = loadLayout('hud_escape_menu.xml'), h = boot.harness;
  boot.includeScripts(); boot.onload(); h.$.HPColorsMenuToggle();
  const found = new Map(); // Layout panels never move here; the menu has hundreds of rows to look up per step.
  const find = id => { let panel = found.get(id); if (!panel) found.set(id, panel = h.contextPanel.FindChildTraverse(id)); assert.ok(panel, id); return panel; };
  return { h, find, click: id => find(id).events.onactivate(), contract: h.$.HPColorsV3Settings };
}

test('PROP search: word-prefix matches and fold counts follow the query and side; the list starts at the top', () => {
  for (const seed of seeds(3)) { const LOG = []; try {
    const m = menu(), { contract, find, click, h } = m, root = find('HPColorsMenuHost'), field = find('HPColorsSearchField'), list = find('HPColorsSettingsList');
    const index = Array.from(contract.controls, row => ({ id: row.rowId,
      text: [row.name, row.help, row.group, ...Array.from(row.options || [], option => option.label), row.keywords || '', row.side].join(' ') })), terms = index.flatMap(entry => words(entry.text));
    const tabs = contract.menu.groups.find(group => group.sides).sides;
    let scrolls = [], focused = null;
    list.ScrollToTop = () => scrolls.push('top');
    for (const entry of index) find(entry.id).ScrollParentToMakePanelFit = () => scrolls.push(entry.id);
    field.SetFocus = () => { focused = field; };
    find('HPColorsCloseButton').SetFocus = () => { focused = 'close'; };
    const r = propRng(seed), folds = () => contract.menu.folds.map(fold => find(fold.id).BHasClass('Open')).join();
    let query = '';
    for (const row of contract.controls) // Names and help text are both searchable.
      assert.deepEqual(words(row.help).filter(word => !words(index.find(entry => entry.id === row.rowId).text).includes(word)), [], row.rowId);
    for (let step = 0; step < 30; step++) {
      const open = h.$.HPColorsMenuIsOpen(), was = query;
      const op = !open ? ['type', 'reopen'][r(2)] : ['type', 'type', 'type', 'side', 'escape', 'page', 'close'][r(7)];
      LOG.push(op);
      const opened = folds();
      scrolls = [];
      if (op === 'type') {
        const word = () => { const term = terms[r(terms.length)]; return term.slice(0, 1 + r(term.length)); };
        const text = [word(), word() + ' ' + word(), 'zzqx', ''][r(4)];
        focused = field; field.text = text; field.events.ontextentrychange();
        if (open) query = text; else field.text = ''; // A closed editor ignores stray input.
        LOG.push(JSON.stringify(text));
      } else if (op === 'side') click(tabs[r(2)].id);
      else if (op === 'escape') { // Escape clears a search first, and only then closes the editor.
        assert.equal(h.$.HPColorsMenuCancel(), true); assert.equal(h.$.HPColorsMenuIsOpen(), !!words(query).length, LOG.join(' ')); query = '';
      }
      else if (op === 'page') { click(contract.menu.pages[r(contract.menu.pages.length)].navId); query = ''; }
      else if (op === 'close') { click('HPColorsCloseButton'); query = ''; }
      else h.$.HPColorsMenuToggle();
      const where = 'step ' + step + ' ' + LOG.join(' '), searching = words(query).length > 0, side = root.BHasClass('HPC3SideAlly') ? 'ally' : 'enemy';
      const hit = new Set(index.filter(entry => searching && words(query).every(term => words(entry.text).some(word => word.startsWith(term)))).map(entry => entry.id));
      assert.equal(root.BHasClass('Searching'), searching, where);
      assert.deepEqual(index.filter(entry => find(entry.id).BHasClass('SearchMiss')).map(entry => entry.id),
        searching ? index.filter(entry => !hit.has(entry.id)).map(entry => entry.id) : [], where + ': rows shown');
      assert.equal(root.BHasClass('NoResults'), searching && !hit.size, where);
      for (const box of contract.menu.containers) // Columns, cards and pages without a match collapse.
        assert.equal(find(box.id).BHasClass('SearchMiss'), searching && !Array.from(box.rows).some(id => hit.has(id)), where + ': ' + box.id);
      if (op === 'type' || op === 'side') assert.equal(folds(), opened, where + ': searching and side tabs keep the folds');
      assert.equal(find('HPColorsUndoButton').enabled, false, where + ': no settings edit');
      for (const fold of contract.menu.folds) {
        const single = find(contract.menu.groups.find(group => group.page === fold.page && group.name === fold.group).id).BHasClass('HPC3SingleSide');
        const count = contract.controls.filter(row => row.page === fold.page && row.group === fold.group && row.level === fold.level &&
          (searching ? hit.has(row.rowId) : row.side === 'shared' || single || row.side === side)).length;
        assert.equal(find(fold.labelId).text, fold.level.toUpperCase() + ' · ' + count, where + ': ' + fold.id);
      }
      // A new result list, or a cleared one, starts at its top; no row is fitted into view.
      if (op === 'type' && open || was && !query) {
        assert.equal(scrolls.at(-1), 'top', where + ': list at the top');
        assert.deepEqual(scrolls.filter(id => id !== 'top'), [], where + ': no row fit');
      }
      if (was && !query && op !== 'type') {
        assert.equal(field.text, '', where + ': field cleared');
        assert.notEqual(focused, field, where + ': search gave up focus');
      }
    }
  } catch (error) { throw new Error('seed ' + seed + ' (replay: PROP_SEED=' + seed + '): ' + error.message.slice(0, 900), { cause: error }); } }
});

test('PROP reset: every page confirmation names its real scopes and each hidden setting once, within a fixed length', () => {
  const m = menu(), { contract, find, click } = m;
  const names = new Map(contract.controls.map(row => [row, row.name]));
  const r = propRng(Number(process.env.PROP_SEED) || 1);
  // Names as shipped, then stretched: a few long ones, all long, one longer than the whole budget.
  for (const stretch of [0, 40, 250, 600]) {
    for (const [row, name] of names) row.name = name + (stretch ? ' ' + 'X'.repeat(stretch === 600 ? stretch : r(stretch)) : '');
    for (const page of contract.menu.pages) {
      const rows = Array.from(contract.controls).filter(row => row.page === page.name);
      if (!rows.length) continue;
      click(page.navId); click('HPColorsResetPageButton');
      const message = find('HPColorsResetPageMessage').text, where = page.name + ' +' + stretch + ': ' + message.slice(0, 200);
      const sides = ['enemy', 'ally'].filter(side => rows.some(row => row.side === side));
      const head = 'Reset ' + page.name + (sides.length ? ' for ' + sides.join(' and ') : '') +
        (rows.some(row => row.side === 'shared') ? ', including shared settings' : '') + ' and hidden Advanced settings';
      assert.ok(message.startsWith(head), where);
      assert.ok(message.length <= 600, where + ': ' + message.length);
      const hidden = rows.filter((row, i) => row.level === 'advanced' && rows.findIndex(other => other.level === 'advanced' && other.key === row.key) === i).map(row => row.name || row.key);
      const tail = message.slice(head.length, -1), more = tail.match(/; \+(\d+) more Advanced settings \(also reset\)$/);
      const listed = tail.startsWith(': ') ? tail.slice(2, more ? -more[0].length : undefined).split(', ') : [];
      assert.deepEqual(listed, Array.from(hidden.slice(0, listed.length)), where + ': each name once');
      assert.equal(listed.length + (more ? Number(more[1]) : 0), hidden.length, where + ': the rest are counted');
      assert.equal(tail.includes('(none on this page)'), !hidden.length, where);
      click('HPColorsResetPageCancelButton');
    }
  }
});

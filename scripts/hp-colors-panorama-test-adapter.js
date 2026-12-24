'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

// Engine facts (hp_colors_rewrite_v3/tools/lib/engine-facts.json, extracted from the Deadlock DLLs). In strict
// mode (default; HPV3_ADAPTER_STRICT=0 turns it off) the adapter refuses $ functions, panel methods and event
// names the engine does not register, so tests cannot pass against an API that does not exist. GameUI, Game and
// SteamOverlayAPI are not checked: their bindings are not in the DLL string tables (see the research report).
const ENGINE_FACTS = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../hp_colors_rewrite_v3/tools/lib/engine-facts.json'), 'utf8'));
const ADAPTER_STRICT = process.env.HPV3_ADAPTER_STRICT !== '0';
const ENGINE_DOLLAR = new Set(ENGINE_FACTS.js.dollar.values);
const ENGINE_PANEL = new Set([...ENGINE_FACTS.js.panel.values, ...Object.values(ENGINE_FACTS.js.panelTyped.values).flat()]);
const ENGINE_EVENTS = new Set(Object.keys(ENGINE_FACTS.js.events.values));
// Mod callbacks stored on panels (HPV2OnWake, ...) are mod members, not engine panel methods.
const MOD_PANEL_MEMBER = /^(?:HPColors|HPC3|HPV3|HPV2|ShowRank)/;
// HPV3_ADAPTER_STRICT=full also refuses handler registrations for unregistered event names (off by default:
// scripts/validate-hp-colors-rewrite-v2-diag.test.js registers a stand-in 'Throws' event).
const ADAPTER_STRICT_FULL = process.env.HPV3_ADAPTER_STRICT === 'full';

function engineApiError(kind, name) {
  return new Error('Panorama test adapter (strict): ' + kind + ' "' + name + '" is not registered by the engine ' +
    '(engine-facts.json, Deadlock ' + ENGINE_FACTS.build.clientVersion + '); do not fake APIs the engine lacks ' +
    '(HPV3_ADAPTER_STRICT=0 bypasses)');
}

function checkEngineEvent(name) {
  if (ADAPTER_STRICT && typeof name === 'string' && !ENGINE_EVENTS.has(name)) throw engineApiError('event', name);
}

// Own or prototype methods with engine-style (capitalized) names on a panel tree must be engine panel methods.
function assertEngineApi(panel, seen = new Set()) {
  if (!ADAPTER_STRICT || !panel || typeof panel !== 'object' || seen.has(panel)) return;
  seen.add(panel);
  for (const key of Object.keys(panel)) {
    if (/^[A-Z]/.test(key) && typeof panel[key] === 'function' && !ENGINE_PANEL.has(key) && !MOD_PANEL_MEMBER.test(key)) throw engineApiError('panel method', key);
  }
  for (const child of Array.isArray(panel.children) ? panel.children : []) assertEngineApi(child, seen);
}

// The adapter's own $ functions must be engine functions; dispatched event names must be registered.
function guardDollar(dollar) {
  const eventArg = { DispatchEvent: 0, DispatchEventAsync: 1, RegisterForUnhandledEvent: 0, UnregisterForUnhandledEvent: 0, RegisterEventHandler: 0 };
  for (const key of Object.keys(dollar)) {
    if (ADAPTER_STRICT && typeof dollar[key] === 'function' && !ENGINE_DOLLAR.has(key)) throw engineApiError('$ function', key);
    if (Object.hasOwn(eventArg, key) && (key.startsWith('Dispatch') || ADAPTER_STRICT_FULL)) {
      const original = dollar[key], index = eventArg[key];
      dollar[key] = (...args) => { checkEngineEvent(args[index]); return original(...args); };
    }
  }
  // Scripts and tests may publish their own $ members (mods do this in game), so assignments are not checked.
  return dollar;
}

const hpColorsContractSource = fs.readFileSync(
  path.resolve(__dirname, 'fixtures/hp-colors-rewrite-contract.js'),
  'utf8',
);

class ClassSet extends Set {
  includes(value) { return this.has(value); }
  join(separator) { return Array.from(this).join(separator); }
  toJSON() { return Array.from(this); }
}

function makeClassSet(classes) {
  if (classes instanceof Set) return new ClassSet(classes);
  return new ClassSet(Array.isArray(classes) ? classes : []);
}
function incrementCounter(counters, key) {
  if (counters) counters[key] = (counters[key] || 0) + 1;
}

// Separate explicit script→panel calls from mock query implementation work.
// Historical operationCounts (including recursive traversal) deliberately stay unchanged.
let queryDepth = 0;

// The counting traps of every panel's style bag live on one prototype; only the panel differs.
class StyleTraps {
  constructor(panel) { this.panel = panel; }
  get(target, property, receiver) {
    incrementCounter(this.panel.operationCounts, 'styleReads');
    return Reflect.get(target, property, receiver);
  }
  set(target, property, value) {
    const prop = String(property);
    incrementCounter(this.panel.operationCounts, 'styleWrites');
    this.panel.__styleWrites.push({ property: prop, value });
    // Opt-in (MockPanel.strictAliasNull): the engine refuses to clear an alias property on its own
    // (live, client 6860: panel.style.marginLeft = null throws this text; only a base property clears).
    if (MockPanel.strictAliasNull && (value === null || value === undefined) && MockPanel.STYLE_ALIASES.has(prop)) {
      throw "Cannot set a property alias to undefined, only a base property, we don't support unset of alias alone";
    }
    if (value === null && ['margin', 'font', 'animation', 'border'].includes(prop)) {
      for (const key of Object.keys(target)) {
        if (key.startsWith(prop) && (prop !== 'border' || /^border(?:(?:Top|Right|Bottom|Left))?(?:Color|Width|Style)$/.test(key))) target[key] = '';
      }
    }
    if (value === null && prop === 'align') {
      for (const key of ['verticalAlign', 'horizontalAlign']) if (key in target) target[key] = '';
    }
    target[property] = value === null ? '' : value;
    return true;
  }
  deleteProperty(target, property) {
    const prop = String(property);
    incrementCounter(this.panel.operationCounts, 'styleWrites');
    this.panel.__styleWrites.push({ property: prop, value: undefined });
    delete target[property];
    return true;
  }
}

// Own accessor properties of every panel. One function each for all panels: a closure per panel
// would put each panel in V8 dictionary mode, which made tree walks and construction several times
// slower. A test that wraps one of these descriptor getters calls it with the panel.
const TEXT = {
  configurable: true,
  enumerable: true,
  get() { incrementCounter(this.operationCounts, 'textReads'); return this.__text; },
  set(value) { incrementCounter(this.operationCounts, 'textWrites'); this.__text = value; },
};
const LAYOUT_WIDTH = {
  configurable: true,
  enumerable: true,
  get() {
    this.layoutWidthReads += 1;
    incrementCounter(this.operationCounts, 'layoutWidthReads');
    return this._actualLayoutWidth;
  },
  set(value) { this._actualLayoutWidth = value; },
};
const HITTEST = {
  configurable: true,
  enumerable: true,
  get() { return this._hittest; },
  set(value) { this.explicitHitFlags.hittest = true; this._hittest = value; },
};
const HITTEST_CHILDREN = {
  configurable: true,
  enumerable: true,
  get() { return this._hittestchildren; },
  set(value) { this.explicitHitFlags.hittestchildren = true; this._hittestchildren = value; },
};
const CLASSES = {
  configurable: true,
  enumerable: true,
  get() { return this.__classes; },
  set(value) { this.__classes = makeClassSet(value); },
};
const STYLE_WRITES = {
  configurable: true,
  enumerable: false,
  get() { return this.__styleWrites; },
};

// FindChildTraverse's walk. It returns and counts exactly what a recursion through every panel's
// method would (each visited panel adds 1 to its own traversal, findTraversals and findCounts[id]),
// but panels mostly share those counter objects, so a run of visits is added in one write. A panel
// whose FindChildTraverse was replaced is still called. Nothing about the tree is remembered between
// calls: tests write children, id and valid directly.
function findById(panel, id, run) {
  const operations = panel.operationCounts;
  const finds = panel.findCounts;
  if (operations !== run.operations || finds !== run.finds) {
    addVisits(run, id);
    run.operations = operations;
    run.finds = finds;
  }
  run.visited += 1;
  if (!panel.valid) return null;
  if (panel.id === id) return panel;
  const children = panel.children;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    let found;
    if (child.FindChildTraverse === findChildTraverse) found = findById(child, id, run);
    else {
      addVisits(run, id);
      queryDepth++;
      try { found = child.FindChildTraverse(id); } finally { queryDepth--; }
    }
    if (found) return found;
  }
  return null;
}
function addVisits(run, id) {
  const { operations, finds, visited } = run;
  if (!visited) return;
  run.visited = 0;
  if (operations) {
    operations.traversal = (operations.traversal || 0) + visited;
    operations.findTraversals = (operations.findTraversals || 0) + visited;
  }
  if (finds) finds[id] = (finds[id] || 0) + visited;
}


class MockPanel {
  constructor(first = '', second = {}, third = undefined) {
    let type = 'Panel';
    let id = '';
    let parent = null;
    let options = {};

    if (third !== undefined) {
      type = first || 'Panel';
      parent = second === true ? null : second;
      id = third || '';
    } else if (second instanceof MockPanel || second === true || second === null) {
      id = first || '';
      parent = second === true ? null : second;
    } else {
      id = first || '';
      options = second || {};
      type = options.type || options.paneltype || 'Panel';
      parent = options.parent || null;
    }

    this.type = type;
    this.paneltype = type;
    this.id = id;
    this.parent = null;
    this.children = [];
    this.events = {};
    this.options = [];
    this.selected = null;
    this.attributes = Object.assign(Object.create(null), options.attributes || options.attrs || {});
    this.attrs = this.attributes;
    this.valid = options.valid !== undefined ? Boolean(options.valid) : true;
    Object.defineProperty(this, '__text', {
      configurable: true,
      enumerable: false,
      writable: true,
      value: options.text || '',
    });
    Object.defineProperty(this, 'text', TEXT);
    this.placeholder = options.placeholder || '';
    this.visible = options.visible !== undefined ? Boolean(options.visible) : true;
    this.canfocus = Boolean(options.canfocus);
    this.focused = false;
    this.actualxoffset = options.actualxoffset || 0;
    this.actualyoffset = options.actualyoffset || 0;
    this.scrolloffset_x = options.scrolloffset_x || 0;
    this.scrolloffset_y = options.scrolloffset_y || 0;
    this.actualuiscale_x = options.actualuiscale_x || 1;
    this.actualuiscale_y = options.actualuiscale_y || 1;
    this.sendScrollPositionChangedEvents = false;
    this._actualLayoutWidth = options.actuallayoutwidth === undefined ? 120 : options.actuallayoutwidth;
    this.layoutWidthReads = 0;
    Object.defineProperty(this, 'actuallayoutwidth', LAYOUT_WIDTH);
    this._actualLayoutHeight = options.actuallayoutheight === undefined ? 32 : options.actuallayoutheight;
    this.layoutHeightReads = 0;
    this.contentwidth = options.contentwidth === undefined ? this._actualLayoutWidth : options.contentwidth;
    this.contentheight = options.contentheight === undefined ? this._actualLayoutHeight : options.contentheight;
    this.findCounts = options.findCounts || null;
    this.childReadCounts = options.childReadCounts || null;
    this.eventSetCounter = options.eventSetCounter || null;
    this.operationCounts = options.operationCounts || null;
    this.classReadCount = 0;
    this.__styleWrites = [];
    this.__deletedStyleWrites = [];
    this.explicitHitFlags = {};
    this._hittest = options.hittest === undefined ? true : Boolean(options.hittest);
    this._hittestchildren = options.hittestchildren === undefined ? true : Boolean(options.hittestchildren);
    Object.defineProperty(this, 'hittest', HITTEST);
    Object.defineProperty(this, 'hittestchildren', HITTEST_CHILDREN);
    Object.defineProperty(this, 'classes', CLASSES);
    this.classes = options.classes || [];

    const initialStyle = Object.assign({}, options.style || {});
    this.style = new Proxy(initialStyle, new StyleTraps(this));
    Object.defineProperty(this, 'styleWrites', STYLE_WRITES);

    if (parent) this.SetParent(parent);
  }

  get actuallayoutheight() {
    this.layoutHeightReads += 1;
    return this._actualLayoutHeight;
  }
  set actuallayoutheight(value) { this._actualLayoutHeight = value; }

  add(child) {
    if (!child) return child;
    child.SetParent(this);
    return child;
  }
  MoveChildBefore(child, before) {
    incrementCounter(this.operationCounts, 'moveChildCalls');
    if (child === before) return;
    const from = this.children.indexOf(child);
    const to = this.children.indexOf(before);
    if (from < 0 || to < 0) return;
    this.children.splice(from, 1);
    this.children.splice(this.children.indexOf(before), 0, child);
  }
  MoveChildAfter(child, after) {
    incrementCounter(this.operationCounts, 'moveChildCalls');
    if (child === after) return;
    const from = this.children.indexOf(child);
    const to = this.children.indexOf(after);
    if (from < 0 || to < 0) return;
    this.children.splice(from, 1);
    this.children.splice(this.children.indexOf(after) + 1, 0, child);
  }
  IsValid() {
    if (!queryDepth) incrementCounter(this.operationCounts, 'boundaryValidityCalls');
    return this.valid;
  }
  GetParent() {
    incrementCounter(this.operationCounts, 'parentReads');
    return this.parent;
  }
  GetPositionWithinWindow() {
    let x = 0;
    let y = 0;
    for (let panel = this; panel && panel.IsValid(); panel = panel.GetParent()) {
      x += Number(panel.actualxoffset || 0) - Number(panel.scrolloffset_x || 0);
      y += Number(panel.actualyoffset || 0) - Number(panel.scrolloffset_y || 0);
    }
    return {
      x: x * this.actualuiscale_x,
      y: y * this.actualuiscale_y,
    };
  }
  SetSendScrollPositionChangedEvents(enabled) {
    this.sendScrollPositionChangedEvents = Boolean(enabled);
  }
  Children() {
    incrementCounter(this.operationCounts, 'traversal');
    incrementCounter(this.operationCounts, 'childrenReads');
    if (this.childReadCounts) {
      const key = this.id || '(anonymous)';
      this.childReadCounts[key] = (this.childReadCounts[key] || 0) + 1;
      this.childReadCounts.__allocations = (this.childReadCounts.__allocations || 0) + 1;
    }
    return this.children.slice();
  }
  GetChildCount() {
    incrementCounter(this.operationCounts, 'traversal');
    return this.children.length;
  }
  GetChild(index) {
    incrementCounter(this.operationCounts, 'traversal');
    incrementCounter(this.operationCounts, 'childrenReads');
    return this.children[index] || null;
  }
  SetParent(parent) {
    incrementCounter(
      this.operationCounts || (parent && parent.operationCounts),
      'parentWrites',
    );
    if (this.parent && this.parent.children) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = parent || null;
    if (parent && parent.children && !parent.children.includes(this)) {
      parent.children.push(this);
      if (!this.findCounts) this.findCounts = parent.findCounts || null;
      if (!this.childReadCounts) this.childReadCounts = parent.childReadCounts || null;
      if (!this.eventSetCounter) this.eventSetCounter = parent.eventSetCounter || null;
      if (!this.operationCounts) this.operationCounts = parent.operationCounts || null;
    }
  }
  DeleteAsync() {
    incrementCounter(this.operationCounts, 'parentWrites');
    this.valid = false;
    if (this.parent && this.parent.children) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
    this.children = [];
    this.options = [];
    this.selected = null;
  }
  RemoveAndDeleteChildren() {
    for (const child of this.children) {
      incrementCounter(child.operationCounts || this.operationCounts, 'parentWrites');
      child.valid = false;
      child.parent = null;
    }
    this.children = [];
    this.options = [];
    this.selected = null;
  }
  AddClass(className) {
    incrementCounter(this.operationCounts, 'classWrites');
    this.classes.add(String(className));
  }
  RemoveClass(className) {
    incrementCounter(this.operationCounts, 'classWrites');
    this.classes.delete(String(className));
  }
  BHasClass(className) {
    this.classReadCount += 1;
    incrementCounter(this.operationCounts, 'classReads');
    return this.classes.has(String(className));
  }
  // Live (client 6819): true while the mouse is over the panel or a child; tests set panel.hovered.
  BHasHoverStyle() {
    incrementCounter(this.operationCounts, 'classReads');
    return !!this.hovered;
  }
  BAscendantHasClass(className) {
    for (let panel = this; panel; panel = panel.parent) if (panel.BHasClass(className)) return true;
    return false;
  }
  SetHasClass(className, enabled) { enabled ? this.AddClass(className) : this.RemoveClass(className); }
  ToggleClass(className) { this.SetHasClass(className, !this.BHasClass(className)); }
  SetPanelEvent(eventName, handler) {
    this.events[eventName] = handler;
    if (this.eventSetCounter) this.eventSetCounter.count += 1;
  }
  SetDisableFocusOnMouseDown() {}
  SetFocus() { this.focused = true; }
  SelectAll() { this.allSelected = true; }
  AddOption(panel) {
    if (!panel) return;
    if (!this.options.includes(panel)) this.options.push(panel);
    if (panel.parent !== this) panel.SetParent(this);
  }
  RemoveOption(id) { this.options = this.options.filter((option) => option.id !== id); }
  RemoveAllOptions() { this.options = []; this.selected = null; }
  HasOption(id) { return this.options.some((option) => option.id === id); }
  GetSelected() { return this.selected; }
  SetSelected(panelOrId) {
    if (typeof panelOrId === 'string') {
      if (this.ignoreStringSetSelected) return;
      this.selected = this.FindChildTraverse(panelOrId);
    } else {
      this.selected = panelOrId || null;
    }
  }
  FindDropDownMenuChild(id) { return this.FindChildTraverse(id); }
  AccessDropDownMenu() { return this; }
  SetImage(src) { this.src = src; }
  SetAttributeString(key, value) { this.attributes[key] = String(value); }
  GetAttributeString(key, fallback) {
    if (Object.prototype.hasOwnProperty.call(this.attributes, key)) return this.attributes[key];
    if (key === 'text') return this.text || fallback || '';
    if (key === 'id') return this.id || fallback || '';
    return fallback || '';
  }
  FindChild(id) {
    if (!queryDepth) incrementCounter(this.operationCounts, 'boundaryQueries');
    queryDepth++;
    try {
    incrementCounter(this.operationCounts, 'traversal');
    incrementCounter(this.operationCounts, 'childrenReads');
    if (!this.valid) return null;
    for (const child of this.children) {
      if (child && child.IsValid && child.IsValid() && child.id === id) return child;
    }
    return null;
    } finally { queryDepth--; }
  }
  FindChildTraverse(id) {
    if (!queryDepth) incrementCounter(this.operationCounts, 'boundaryQueries');
    const run = { operations: this.operationCounts, finds: this.findCounts, visited: 0 };
    try {
      return findById(this, id, run);
    } finally { addVisits(run, id); }
  }
  FindChildrenWithClassTraverse(className) {
    if (!queryDepth) incrementCounter(this.operationCounts, 'boundaryQueries');
    incrementCounter(this.operationCounts, 'traversal');
    incrementCounter(this.operationCounts, 'findTraversals');
    if (this.findCounts) this.findCounts[className] = (this.findCounts[className] || 0) + 1;
    const out = [];
    let visited = 0;
    const visit = panel => {
      visited += 1;
      if (panel.valid && panel.classes.has(className)) out.push(panel);
      for (const child of panel.children) visit(child);
    };
    try {
      visit(this);
    } finally {
      const counts = this.operationCounts;
      if (counts) counts.classTraversalNodes = (counts.classTraversalNodes || 0) + visited;
    }
    return out;
  }
}

const findChildTraverse = MockPanel.prototype.FindChildTraverse;

function createScheduler(harness) {
  const jobs = [];
  let order = 0;
  function sortJobs() { jobs.sort((a, b) => a.due - b.due || a.order - b.order); }
  const scheduler = {
    jobs,
    schedule(delay, fn) {
      incrementCounter(harness.operationCounts, 'schedules');
      const delaySec = Number(delay) || 0;
      const job = {
        delay,
        due: harness.now + Math.max(0, delaySec) * 1000,
        dueAt: harness.now + Math.max(0, delaySec) * 1000,
        fn,
        handler: fn,
        order: order += 1,
      };
      jobs.push(job);
      return job;
    },
    cancel(job) {
      incrementCounter(harness.operationCounts, 'cancellations');
      const index = jobs.indexOf(job);
      if (index < 0) return false;
      jobs.splice(index, 1);
      return true;
    },
    takeNext() {
      sortJobs();
      return jobs.shift() || null;
    },
    runNext() {
      const job = scheduler.takeNext();
      assert.ok(job, 'expected a scheduled callback');
      harness.now = Math.max(harness.now, Number(job.due) || harness.now);
      job.fn();
      return job;
    },
    runByDelay(delay) {
      const index = jobs.findIndex((job) => Number(job && job.delay) === Number(delay));
      assert.notEqual(index, -1, `No scheduled validation job found for delay ${delay}`);
      const job = jobs.splice(index, 1)[0];
      harness.now = Math.max(harness.now, Number(job.due) || harness.now);
      job.fn();
      return job;
    },
    runAllByDelay(delay, limit = 20) {
      let count = 0;
      for (; count < limit; count += 1) {
        const index = jobs.findIndex((job) => Number(job && job.delay) === Number(delay));
        if (index < 0) return count;
        const job = jobs.splice(index, 1)[0];
        harness.now = Math.max(harness.now, Number(job.due) || harness.now);
        job.fn();
      }
      return count;
    },
    runUntil(predicate, message, limit = 120) {
      for (let i = 0; i < limit; i += 1) {
        if (predicate()) return;
        scheduler.runNext();
      }
      assert.ok(predicate(), message);
    },
    runUntilBefore(predicate, message, maxElapsedMs, limit = 120) {
      const startMs = harness.now;
      for (let i = 0; i < limit; i += 1) {
        if (predicate()) return;
        assert.ok(jobs.length > 0, `${message}; no scheduled jobs left`);
        sortJobs();
        assert.ok((Number(jobs[0].due) || harness.now) - startMs <= maxElapsedMs, `${message}; exceeded ${maxElapsedMs}ms`);
        scheduler.runNext();
      }
      assert.ok(predicate(), `${message}; exhausted scheduled job limit`);
    },
    runFor(maxElapsedMs, limit = 200) {
      const end = harness.now + maxElapsedMs;
      for (let i = 0; i < limit && jobs.length; i += 1) {
        sortJobs();
        if (jobs[0].due > end) break;
        scheduler.runNext();
      }
      harness.now = end;
    },
    takeByFunctionName(name) {
      const index = jobs.findIndex((job) => job.fn && job.fn.name === name);
      assert.notEqual(index, -1, `expected ${name} callback`);
      return jobs.splice(index, 1)[0];
    },
    nextDelayByFunctionName(name) {
      const job = jobs.find((item) => item.fn && item.fn.name === name);
      assert.ok(job, `expected ${name} callback`);
      return job.delay;
    },
  };
  return scheduler;
}

function createPanoramaHarness(options = {}) {
  const harness = {
    root: null,
    contextPanel: null,
    shared: {},
    dispatches: [],
    handlers: Object.create(null),
    handlerEntries: [],
    unregisterCalls: [],
    nextHandlerId: 1,
    logs: [],
    clipboardWrites: [],
    clipboardText: String(options.clipboardText || ''),
    scheduler: null,
    $: null,
    GameUI: null,
    Game: undefined,
    now: options.now === undefined ? 0 : Number(options.now),
    findCounts: Object.create(null),
    childReadCounts: Object.create(null),
    operationCounts: Object.assign({
      traversal: 0,
      findTraversals: 0,
      childrenReads: 0,
      parentReads: 0,
      parentWrites: 0,
      classReads: 0,
      classWrites: 0,
      styleReads: 0,
      styleWrites: 0,
      textReads: 0,
      textWrites: 0,
      layoutWidthReads: 0,
    }, options.operationCounts || {}),
    createPanelCount: 0,
    eventSetCounter: { count: 0 },
  };
  harness.root = new MockPanel('Root', {
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
    eventSetCounter: harness.eventSetCounter,
    operationCounts: harness.operationCounts,
  });
  harness.root.actuallayoutwidth = options.rootWidth || 1920;
  harness.root.actuallayoutheight = options.rootHeight || 1080;
  harness.root.contentwidth = harness.root.actuallayoutwidth;
  harness.root.contentheight = harness.root.actuallayoutheight;
  harness.contextPanel = options.contextPanel === 'child'
    ? harness.root.add(new MockPanel(options.contextPanelId || 'Context', { findCounts: harness.findCounts, childReadCounts: harness.childReadCounts }))
    : harness.root;
  if (options.shared) Object.assign(harness.shared, options.shared);
  harness.scheduler = createScheduler(harness);
  harness.$ = {
    GetContextPanel: () => harness.contextPanel,
    CreatePanel: (type, parent, id) => {
      harness.createPanelCount += 1;
      return new MockPanel(type, parent === true ? harness.root : parent, id);
    },
    Schedule: (delay, fn) => harness.scheduler.schedule(delay, fn),
    CancelScheduled: (job) => harness.scheduler.cancel(job),
    RegisterForUnhandledEvent: (eventName, handler) => {
      const id = harness.nextHandlerId++;
      harness.handlers[eventName] = handler;
      harness.handlerEntries.push({ id, channel: eventName, eventName, fn: handler, handler });
      return id;
    },
    UnregisterForUnhandledEvent: (eventName, id) => {
      harness.unregisterCalls.push({ eventName, id });
      const index = harness.handlerEntries.findIndex((entry) =>
        entry.channel === eventName && entry.id === id);
      if (index < 0) return;
      const [entry] = harness.handlerEntries.splice(index, 1);
      if (harness.handlers[eventName] === entry.handler) delete harness.handlers[eventName];
    },
    RegisterEventHandler: (eventName, panel, handler) => {
      harness.handlerEntries.push({ channel: eventName, eventName, panel, fn: handler, handler });
      if (panel && typeof panel.SetPanelEvent === 'function') panel.SetPanelEvent(eventName, handler);
    },
    DispatchEvent: (...args) => {
      harness.dispatches.push(args);
      if (args[0] === 'CopyStringToClipboard') {
        if (typeof options.clipboardThrows === 'string') throw options.clipboardThrows;
        if (options.clipboardThrows) throw new Error('clipboard unavailable');
        if (options.clipboardResult === false) return false;
        harness.clipboardWrites.push(String(args[1] || ''));
      }
      if (args[0] === 'TextEntryCopyToClipboard') {
        if (options.textEntryCopyThrows) throw new Error('text entry clipboard unavailable');
        if (options.textEntryCopyResult === false) return false;
        const source = args[1];
        harness.clipboardWrites.push(String((source && source.text) || ''));
      }
      if (args[0] === 'TextEntryInsertFromClipboard') {
        if (options.clipboardPasteThrows) throw new Error('clipboard paste unavailable');
        if (options.clipboardPasteResult === false) return false;
        const target = args[1];
        if (target) target.text = harness.clipboardText;
      }
      return true;
    },
    DispatchEventAsync: (...args) => { harness.dispatches.push(args); return true; },
    Msg: (message) => { harness.logs.push(String(message)); },
  };
  harness.$ = guardDollar(harness.$);
  // CustomUIConfig stays: renderer.test.js and import-fuzz-cases.js override it. GetCursorPosition and
  // SetMouseCallback were removed (no test or current script used them; no engine string exists for them).
  harness.GameUI = {
    CustomUIConfig: () => harness.shared,
  };
  if (options.includeGame !== false) {
    let gameState = options.gameState === undefined ? 7 : Number(options.gameState);
    harness.Game = {
      GetState: () => gameState,
      __setState: (value) => { gameState = Number(value); },
    };
  }
  harness.reset = () => {
    harness.dispatches.length = 0;
    harness.handlerEntries.length = 0;
    harness.unregisterCalls.length = 0;
    for (const key of Object.keys(harness.handlers)) delete harness.handlers[key];
    harness.logs.length = 0;
    harness.clipboardWrites.length = 0;
    harness.scheduler.jobs.length = 0;
    for (const key of Object.keys(harness.shared)) delete harness.shared[key];
    for (const key of Object.keys(harness.findCounts)) delete harness.findCounts[key];
    for (const key of Object.keys(harness.childReadCounts)) delete harness.childReadCounts[key];
    harness.createPanelCount = 0;
    harness.eventSetCounter.count = 0;
    harness.root.RemoveAndDeleteChildren();
    harness.root.valid = true;
    assertEngineApi(harness.root);
    harness.contextPanel = harness.root;
    for (const key of Object.keys(harness.operationCounts)) harness.operationCounts[key] = 0;
  };
  return harness;
}

function createVmContext(harness, options = {}) {
  const DateValue = options.Date || class MockDate extends Date { static now() { return harness.now; } };
  const context = {
    console: options.console || console,
    Date: DateValue,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    Buffer,
    parseInt,
    parseFloat,
    isFinite,
    setTimeout,
    clearTimeout,
    GameUI: options.includeGameUI === false ? undefined : harness.GameUI,
    $: harness.$,
    SteamOverlayAPI: { OpenURL: () => {} },
  };
  if (harness.Game) context.Game = harness.Game;
  if (options.globals) Object.assign(context, options.globals);
  context.global = context;
  return context;
}

function runInVm(source, context, filename = 'panorama-test.js') {
  vm.createContext(context);
  return vm.runInContext(source, context, { filename });
}

function runHpColorsContractInVm(context) {
  return runInVm(hpColorsContractSource, context, 'hp_colors_contract.js');
}

function runHpColorsSourcesInVm(stateSource, menuSource, harness, options = {}) {
  const context = createVmContext(harness, options);
  if (options.settingsContractSource) {
    runInVm(options.settingsContractSource, context, 'settings_contract.js');
  } else {
    runHpColorsContractInVm(context);
  }
  runInVm(stateSource, context, 'hp_colors_state.js');
  runInVm(menuSource, context, 'hp_colors_menu.js');
  assertEngineApi(harness.root);
  return context;
}

function encodeBase64Url(value) {
  return Buffer.from(String(value), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64UrlJson(encoded) {
  let input = String(encoded || '').replace(/-/g, '+').replace(/_/g, '/');
  while (input.length % 4) input += '=';
  return JSON.parse(Buffer.from(input, 'base64').toString('utf8'));
}

function createPresetEntryPanel(id, preset, options = {}) {
  const payload = options.rawPayload !== undefined ? options.rawPayload : Object.assign({}, preset || {});
  const panel = new MockPanel(id, {
    type: options.type || 'Label',
    classes: ['hp_colors_preset_entry'].concat(options.classes || []),
    text: options.encodedText !== undefined ? options.encodedText : encodeBase64Url(JSON.stringify(payload)),
    attributes: options.attributes,
  });
  if (options.parent) panel.SetParent(options.parent);
  return panel;
}

function installPresetStore(harness, presetsOrPanels, options = {}) {
  const root = options.root || harness.root;
  root.children.filter((child) => child && child.id === (options.storeId || 'HPColorsPresetStore')).forEach((child) => child.DeleteAsync());
  const store = new MockPanel(options.storeId || 'HPColorsPresetStore', {
    type: options.type || 'Panel',
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
  });
  root.add(store);
  for (const item of presetsOrPanels || []) {
    if (item instanceof MockPanel) {
      store.add(item);
      continue;
    }
    const payload = {
      version: item.version === undefined ? 1 : item.version,
      name: item.name || item.id,
      category: item.category,
      values: item.values,
    };
    if (item.heroes !== undefined) payload.heroes = item.heroes;
    if (item.heroMode !== undefined) payload.heroMode = item.heroMode;
    if (item.hm !== undefined) payload.hm = item.hm;
    if (item.hs !== undefined) payload.hs = item.hs;
    store.add(createPresetEntryPanel(item.id, payload));
  }
  return store;
}

function installHeroProgressTree(harness, heroClass) {
  const alive = harness.root.add(new MockPanel('gameplay_hud_alive', { findCounts: harness.findCounts }));
  const crosshair = alive.add(new MockPanel('crosshair', { findCounts: harness.findCounts }));
  const progress = crosshair.add(new MockPanel('progress', { findCounts: harness.findCounts }));
  if (heroClass) progress.AddClass(heroClass);
  return progress;
}

function installGameTimeTree(harness, text, options = {}) {
  const topBar = harness.root.add(new MockPanel(options.topBarId || 'TopBar', { findCounts: harness.findCounts }));
  const gameTime = topBar.add(new MockPanel(options.id || 'GameTime', {
    type: options.type || 'Label',
    classes: ['GameTime'].concat(options.classes || []),
    text: String(text || '00:00'),
    attributes: { text: String(text || '00:00') },
    findCounts: harness.findCounts,
  }));
  return gameTime;
}
function installTopBarIdentityTree(harness, options = {}) {
  const root = harness.root;
  const hud = root.add(new MockPanel(options.hudId || 'Hud', {
    classes: options.hudClasses || [],
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
  }));
  const topBar = hud.add(new MockPanel(options.topBarId || 'TopBar', {
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
  }));
  const gameClock = topBar.add(new MockPanel(options.gameClockId || 'GameClock', {
    classes: ['GameClock'].concat(options.gameClockClasses || []),
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
  }));
  const gameTimeText = String(
    options.gameTime === undefined ? '00:00' : options.gameTime,
  );
  const gameTime = gameClock.add(new MockPanel(options.gameTimeId || 'GameTime', {
    type: 'Label',
    classes: ['GameTime'].concat(options.gameTimeClasses || []),
    text: gameTimeText,
    attributes: { text: gameTimeText },
    findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts,
  }));


  function makeLocalPlayerCard(heroName, cardOptions = {}) {
    const card = topBar.add(new MockPanel(cardOptions.id || 'LocalPlayer', {
      classes: ['CitadelHudTopBarPlayer', 'LocalPlayer'].concat(cardOptions.classes || []),
      findCounts: harness.findCounts,
      childReadCounts: harness.childReadCounts,
    }));
    const nameContainer = card.add(new MockPanel(
      cardOptions.nameContainerId || 'PlayerNameNWContainer',
      {
        findCounts: harness.findCounts,
        childReadCounts: harness.childReadCounts,
      },
    ));
    const heroText = String(heroName === undefined ? '' : heroName);
    const heroLabel = nameContainer.add(new MockPanel(
      cardOptions.heroId || 'HeroName',
      {
        type: 'Label',
        classes: ['HeroName'].concat(cardOptions.heroClasses || []),
        text: heroText,
        attributes: { text: heroText },
        findCounts: harness.findCounts,
        childReadCounts: harness.childReadCounts,
      },
    ));
    return {
      card,
      nameContainer,
      heroLabel,
    };
  }

  let localPlayer = makeLocalPlayerCard(options.heroName);
  return {
    hud,
    topBar,
    gameTime,
    get playerCard() { return localPlayer.card; },
    get playerNameNWContainer() { return localPlayer.nameContainer; },
    get heroName() { return localPlayer.heroLabel; },
    setHeroName(value) {
      const text = String(value === undefined ? '' : value);
      localPlayer.heroLabel.text = text;
      localPlayer.heroLabel.SetAttributeString('text', text);
    },
    setGameTime(value) {
      const text = String(value === undefined ? '' : value);
      gameTime.text = text;
      gameTime.SetAttributeString('text', text);
    },
    replaceLocalPlayerCard(heroName, cardOptions = {}) {
      localPlayer.card.DeleteAsync();
      localPlayer = makeLocalPlayerCard(heroName, cardOptions);
      return localPlayer.card;
    },
  };
}


function buildUnitStatusTree(harness, options = {}) {
  const root = harness.root;
  const unitStatus = root.add(new MockPanel('UnitStatus', { classes: options.unitStatusClasses || ['enemy', 'team1'], findCounts: harness.findCounts, childReadCounts: harness.childReadCounts }));
  const infoHealth = unitStatus.add(new MockPanel('InfoHealthContainer', { findCounts: harness.findCounts }));
  const levelContainer = infoHealth.add(new MockPanel('LevelContainer', { findCounts: harness.findCounts }));
  const level = levelContainer.add(new MockPanel('unit_level_label', { text: options.levelText || '12', attributes: { text: options.levelText || '12' }, findCounts: harness.findCounts }));
  const unitInfo = infoHealth.add(new MockPanel('UnitInfoContainer', { findCounts: harness.findCounts }));
  const unitInfoPanel = unitInfo.add(new MockPanel('unit_info_panel', { classes: ['unit_info_panel'], findCounts: harness.findCounts }));
  const ultBackground = unitInfoPanel.add(new MockPanel('unit_info_bg', { findCounts: harness.findCounts }));
  const ult = ultBackground.add(new MockPanel('unit_ult_ready_icon', { findCounts: harness.findCounts }));
  const ultIcon = ult;
  const unitHealthbar = infoHealth.add(new MockPanel('UnitHealthbarContainer', { findCounts: harness.findCounts }));
  const bg = unitHealthbar.add(new MockPanel('unit_healthbar_bg', { findCounts: harness.findCounts }));
  const missing = bg.add(new MockPanel('unit_healthbar_missing', { findCounts: harness.findCounts }));
  const redParent = missing.add(new MockPanel('unit_healthbar_active_parent', { actuallayoutwidth: options.parentWidth === undefined ? 100 : options.parentWidth, actuallayoutheight: 12, findCounts: harness.findCounts }));
  const lagging = redParent.add(new MockPanel('unit_healthbar_lagging', { actuallayoutwidth: options.barWidth === undefined ? 100 : options.barWidth, actuallayoutheight: 12, findCounts: harness.findCounts }));
  const pulseOverlay = redParent.add(new MockPanel('hp_colors_pulse_overlay', { findCounts: harness.findCounts }));
  const rb = lagging;
  const pip = redParent.add(new MockPanel('unit_healthbar_pip_label', { text: options.pipText || '100', attributes: { text: options.pipText || '100' }, findCounts: harness.findCounts }));
  const heal = redParent.add(new MockPanel('unit_healthbar_healing', { findCounts: harness.findCounts }));
  const delta = redParent.add(new MockPanel('unit_healthbar_delta', { findCounts: harness.findCounts }));
  const bulletShield = redParent.add(new MockPanel('unit_healthbar_bullet_shield', {
    actuallayoutwidth: options.bulletShieldWidth === undefined ? 0 : options.bulletShieldWidth,
    findCounts: harness.findCounts,
  }));
  const techShield = redParent.add(new MockPanel('unit_healthbar_tech_shield', {
    actuallayoutwidth: options.techShieldWidth === undefined ? 0 : options.techShieldWidth,
    findCounts: harness.findCounts,
  }));
  const killMarker = unitHealthbar.add(new MockPanel('hp_colors_kill_marker', {
    findCounts: harness.findCounts,
    hittest: false,
  }));
  const counterAnchor = unitStatus.add(new MockPanel('hp_counter_anchor', { findCounts: harness.findCounts }));
  const counterRow = counterAnchor.add(new MockPanel('hp_counter_row', { findCounts: harness.findCounts }));
  const counter = counterRow.add(new MockPanel('hp_counter', { findCounts: harness.findCounts }));
  const counterMax = counterRow.add(new MockPanel('hp_counter_max', { findCounts: harness.findCounts }));
  const name = root.add(new MockPanel('name', { text: options.nameText || 'Enemy', attributes: { text: options.nameText || 'Enemy' }, findCounts: harness.findCounts }));
  return { root, unitStatus, infoHealth, unitInfo, unitInfoPanel, ultBackground, unitHealthbar, bg, missing, redParent, lagging, rb, pulseOverlay, pip, heal, delta, bulletShield, techShield, ult, ultIcon, levelContainer, level, name, counterAnchor, counterRow, counter, counterMax, killMarker };
}

function findByClass(panel, className, out = []) {
  if (panel && panel.valid && panel.classes && panel.classes.has(className)) out.push(panel);
  for (const child of (panel && panel.children) || []) findByClass(child, className, out);
  return out;
}

function panelHasClass(panel, className) {
  return Boolean(panel && panel.classes && panel.classes.has(className));
}

function getStyleWrites(panel, property) {
  const writes = (panel && panel.__styleWrites) || [];
  return property === undefined ? writes.slice() : writes.filter((write) => write.property === property);
}

function getStyleWriteCount(panel, property) {
  return getStyleWrites(panel, property).length;
}

function assertObjectFields(actual, expected, label) {
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(actual[key], value, `${label} expected ${key}=${value}, got ${JSON.stringify(actual)}`);
  }
}

function dispatchClientUiPayload(harness, payload, options = {}) {
  const eventName = options.eventName || 'ClientUI_FireOutput';
  const handler = harness.handlers[eventName] || (harness.handlerEntries.find((entry) => entry.channel === eventName) || {}).fn;
  assert.equal(typeof handler, 'function', `${eventName} handler should be registered`);
  const delivered = options.asString === false || (typeof payload === 'string' && !options.forceString)
    ? payload
    : JSON.stringify(payload);
  handler(delivered);
  return payload;
}

// Style properties the engine treats as aliases of a base property (live, client 6860): a null write throws.
MockPanel.STYLE_ALIASES = new Set(['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight',
  'paddingBottom', 'paddingLeft', 'verticalAlign', 'horizontalAlign', 'fontSize', 'x', 'y', 'borderTop', 'borderRight',
  'borderBottom', 'borderLeft']);
MockPanel.strictAliasNull = false;

// Every engine-style method the mock panel defines must be an engine panel method.
if (ADAPTER_STRICT) {
  for (const key of Object.getOwnPropertyNames(MockPanel.prototype)) {
    if (/^[A-Z]/.test(key) && !ENGINE_PANEL.has(key)) throw engineApiError('MockPanel method', key);
  }
}

module.exports = {
  MockPanel,
  createPanoramaHarness,
  runHpColorsSourcesInVm,
  runHpColorsContractInVm,
  createVmContext,
  runInVm,
  createPresetEntryPanel,
  installPresetStore,
  installHeroProgressTree,
  installGameTimeTree,
  installTopBarIdentityTree,
  buildUnitStatusTree,
  encodeBase64Url,
  decodeBase64UrlJson,
  findByClass,
  panelHasClass,
  getStyleWriteCount,
  getStyleWrites,
  assertObjectFields,
  dispatchClientUiPayload,
  assertEngineApi,
  checkEngineEvent,
  ENGINE_FACTS,
  ADAPTER_STRICT,
  ADAPTER_STRICT_FULL,
};

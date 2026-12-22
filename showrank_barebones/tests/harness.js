'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const REPOSITORY_ROOT = path.resolve(__dirname, '..', '..');
const SHELL_PATH = path.join(__dirname, '..', 'panorama', 'scripts', 'showrank_barebones.js');
const { composeBarebonesRuntime } = require(path.join(REPOSITORY_ROOT, 'scripts', 'profile-stats-community-composition'));
const { cutRegions } = require(path.join(REPOSITORY_ROOT, 'scripts', 'showrank-barebones-editions'));

const INSTALLERS = {
  match: ['installMatch'],
  escape: ['installEscape'],
  profile: ['installProfile', 'installTopbarSwitch'],
  history: ['createHistory'],
  totals: ['createTotals'],
  card: ['installCard', 'installScoreboard'],
};
// Node globals that Panorama does not have.
const ABSENT_GLOBALS = ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'require', 'module', 'process', 'console', 'Buffer', 'URL'];
const MAX_CALLBACKS_PER_ADVANCE = 100000;

const work = { queries: 0, writes: 0 };
const compiled = new Map();
let currentGame = null;

class Panel {
  constructor(type, { id = '', classes = [], text = '', attributes = {}, children = [] } = {}) {
    this.paneltype = type;
    this.id = id;
    this.classes = new Set(classes);
    this.attributes = { ...attributes };
    this.parent = null;
    this.children = [];
    this.deleted = false;
    this.handlers = Object.create(null);
    this.panelEvents = Object.create(null);
    this.dialog = Object.create(null);
    this.images = [];
    this.urls = [];
    this.heroid = undefined;
    this.styleListeners = [];
    this._text = String(text);
    this._visible = true;
    this.style = new Proxy({}, {
      set(target, key, value) {
        work.writes += 1;
        target[key] = value;
        return true;
      },
    });
    children.forEach((child) => this.add(child));
  }

  get text() { return this._text; }
  set text(value) { work.writes += 1; this._text = String(value); }
  get visible() { return this._visible; }
  set visible(value) { work.writes += 1; this._visible = !!value; }

  set styledBy([ancestor, ...classNames]) {
    ancestor.styleListeners.push({ panel: this, classNames });
  }

  add(child) {
    if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
    child.parent = this;
    this.children.push(child);
    return child;
  }

  DeleteAsync(delay = 0) {
    work.writes += 1;
    if (delay > 0) {
      currentGame.engineTimer(delay, () => this.remove());
    } else {
      this.remove();
    }
  }

  remove() {
    if (this.deleted) return;
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
    const mark = (panel) => {
      panel.deleted = true;
      panel.children.forEach(mark);
    };
    mark(this);
  }

  requireAlive(method) {
    if (this.deleted) throw new Error(`${method} on deleted panel ${this.paneltype}#${this.id}`);
  }

  IsValid() { return !this.deleted; }
  GetParent() { return this.parent; }
  Children() { return this.children.slice(); }
  GetChild(index) { return this.children[index] || null; }
  GetChildCount() { return this.children.length; }

  descendants(found = []) {
    for (const child of this.children) {
      found.push(child);
      child.descendants(found);
    }
    return found;
  }

  firstDescendant(id) {
    for (const child of this.children) {
      const found = child.id === id ? child : child.firstDescendant(id);
      if (found) return found;
    }
    return null;
  }

  FindChildTraverse(id) {
    this.requireAlive('FindChildTraverse');
    work.queries += 1;
    return this.firstDescendant(id);
  }

  FindChildrenWithClassTraverse(className) {
    this.requireAlive('FindChildrenWithClassTraverse');
    work.queries += 1;
    return this.descendants().filter((panel) => panel.classes.has(className));
  }

  BHasClass(className) { return this.classes.has(className); }

  BAscendantHasClass(className) {
    for (let panel = this; panel; panel = panel.parent) {
      if (panel.classes.has(className)) return true;
    }
    return false;
  }

  AddClass(className) { this.SetHasClass(className, true); }
  RemoveClass(className) { this.SetHasClass(className, false); }

  SetHasClass(className, on) {
    if (this.classes.has(className) === !!on) return;
    if (on) this.classes.add(className);
    else this.classes.delete(className);
    work.writes += 1;
    this.send('StyleClassesChanged');
    for (const { panel, classNames } of this.styleListeners.slice()) {
      if (!classNames.length || classNames.includes(className)) panel.send('PanelStyleChanged');
    }
  }

  send(name, ...args) {
    if (this.deleted) return;
    for (let panel = this; panel; panel = panel.parent) {
      for (const handler of (panel.handlers[name] || []).slice()) handler(this, ...args);
    }
  }

  GetAttributeString(name, fallback) {
    this.requireAlive('GetAttributeString');
    return this.attributes[name] === undefined ? fallback : String(this.attributes[name]);
  }

  SetDialogVariable(name, value) { work.writes += 1; this.dialog[name] = value; }
  SetDialogVariableInt(name, value) { this.SetDialogVariable(name, value); }
  SetPanelEvent(name, callback) { work.writes += 1; this.panelEvents[name] = callback; }

  SetImage(url) {
    this.requireAlive('SetImage');
    work.writes += 1;
    this.images.push(url);
  }

  SetHeroID(id) {
    this.requireAlive('SetHeroID');
    work.writes += 1;
    this.heroid = id;
  }

  SetURL(url) {
    this.requireAlive('SetURL');
    work.writes += 1;
    this.urls.push(url);
  }

  loaded() { this.send('ImageLoaded'); }
  failed() { this.send('ImageFailedLoad'); }
  title(text) { this.send('HTMLTitle', text); }
  urlChanged(url) { this.send('HTMLURLChanged', url); }
}

function createGame({ edition = 'normal', modules } = {}) {
  if (edition !== 'normal' && edition !== 'no-missing') throw new Error(`unknown edition ${edition}`);
  const timers = new Map();
  const unhandled = new Map();
  const scopes = new Map();
  const base = { ...work };
  let now = 0;
  let sequence = 0;
  let callbacks = 0;
  let handlers = 0;

  function addTimer(delay, callback, script) {
    sequence += 1;
    timers.set(sequence, { due: now + Math.max(0, delay), callback, script });
    return sequence;
  }

  const game = {
    dispatched: [],
    window(type = 'CitadelHud', id = 'Hud') {
      return new Panel(type, { id });
    },
    run(panel) {
      const key = `${edition} ${modules ? modules.join() : '*'}`;
      if (!compiled.has(key)) {
        // Closure renames the build's module functions, so a module subset is always composed from source.
        const built = process.env.SHOWRANK_BAREBONES_RUNTIME;
        if (!modules && built && edition === (process.env.SHOWRANK_BAREBONES_EDITION || 'normal')) {
          compiled.set(key, vm.compileFunction(fs.readFileSync(built, 'utf8'), ['$', ...ABSENT_GLOBALS], { filename: built }));
        } else {
          let source = composeBarebonesRuntime(REPOSITORY_ROOT, fs.readFileSync(SHELL_PATH, 'utf8'), modules).replace(/\r\n/g, '\n');
          if (edition === 'no-missing' || (modules && !modules.includes('missing'))) {
            source = cutRegions(source, 'barebones runtime');
          }
          const stubs = Object.entries(INSTALLERS)
            .filter(([name]) => modules && !modules.includes(name))
            .flatMap(([, installers]) => installers.map((installer) => `function ${installer}() {}\n`));
          const hook = `"use strict";\n$.__scope = function (__code) { return eval(__code); };\n${stubs.join('')}`;
          source = source.replace('"use strict";\n', () => hook);
          compiled.set(key, vm.compileFunction(source, ['$', ...ABSENT_GLOBALS], {
            filename: `showrank_barebones.${edition}.composed.js`,
          }));
        }
      }
      const $ = {
        GetContextPanel: () => panel,
        Schedule: (delay, callback) => addTimer(delay, callback, true),
        CancelScheduled: (handle) => { timers.delete(handle); },
        CreatePanel(type, parent, id) {
          parent.requireAlive('CreatePanel');
          work.writes += 1;
          return parent.add(new Panel(type, { id }));
        },
        CreatePanelWithProperties(type, parent, id, attributes) {
          parent.requireAlive('CreatePanelWithProperties');
          work.writes += 1;
          return parent.add(new Panel(type, { id, attributes }));
        },
        RegisterEventHandler(name, target, handler) {
          target.requireAlive('RegisterEventHandler');
          handlers += 1;
          (target.handlers[name] = target.handlers[name] || []).push(handler);
        },
        RegisterForUnhandledEvent(name, handler) {
          handlers += 1;
          if (!unhandled.has(name)) unhandled.set(name, []);
          unhandled.get(name).push(handler);
          return handlers;
        },
        DispatchEvent(name, ...args) {
          game.dispatched.push({ name, args });
          if (name === 'Activated') {
            const [target] = args;
            target.send('Activated');
            if (target.panelEvents.onactivate) target.panelEvents.onactivate();
          }
        },
        Msg() {},
      };
      compiled.get(key)($);
      scopes.set(panel, $);
      return $;
    },
    advance(seconds) {
      const target = now + seconds + 1e-9;
      for (let ran = 0; ; ran += 1) {
        let next = null;
        for (const [handle, timer] of timers) {
          if (timer.due <= target && (!next || timer.due < next[1].due)) next = [handle, timer];
        }
        if (!next) break;
        if (ran === MAX_CALLBACKS_PER_ADVANCE) throw new Error('callbacks reschedule themselves without the clock moving on');
        const [handle, timer] = next;
        timers.delete(handle);
        now = Math.max(now, timer.due);
        if (timer.script) callbacks += 1;
        timer.callback();
      }
      now = target - 1e-9;
    },
    engineTimer(delay, callback) {
      addTimer(delay, callback, false);
    },
    pending: () => [...timers.values()].filter((timer) => timer.script).length,
    callbacks: () => callbacks,
    stats: () => ({
      callbacks,
      queries: work.queries - base.queries,
      writes: work.writes - base.writes,
      handlers,
    }),
    fire(name, ...args) {
      for (const handler of (unhandled.get(name) || []).slice()) handler(...args);
    },
    scope(panel) {
      const $ = scopes.get(panel) || game.run(panel);
      return new Proxy({}, {
        get: (target, name) => (typeof name === 'string' ? $.__scope(`typeof ${name} === "undefined" ? undefined : ${name}`) : undefined),
        set(target, name, value) {
          $.__value = value;
          $.__scope(`${name} = $.__value`);
          return true;
        },
      });
    },
  };
  currentGame = game;
  return game;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomFrom(next) {
  const int = (n) => Math.floor(next() * n);
  const pick = (list) => list[int(list.length)];
  const letters = 'abcdefghijklmnopqrstuvwxyzABCXYZ019_.&<é中';
  return {
    int,
    pick,
    bool: (p = 0.5) => next() < p,
    shuffle(list) {
      const result = list.slice();
      for (let index = result.length - 1; index > 0; index -= 1) {
        const other = int(index + 1);
        [result[index], result[other]] = [result[other], result[index]];
      }
      return result;
    },
    account: () => String(1 + int(4294967295)),
    name: () => Array.from({ length: 3 + int(8) }, () => pick(letters)).join(''),
  };
}

function property(name, runs, body) {
  const seed = process.env.PROPERTY_SEED === undefined ? Date.now() >>> 0 : Number(process.env.PROPERTY_SEED) >>> 0;
  for (let run = 0; run < runs; run += 1) {
    try {
      body(randomFrom(mulberry32(seed + Math.imul(run, 0x9e3779b1))), createGame());
    } catch (error) {
      process.stderr.write(`property failed: ${name}\n  run ${run + 1} of ${runs}, PROPERTY_SEED=${seed}\n`);
      throw error;
    }
  }
}

function parseLayout(source) {
  const root = { tag: '', attributes: {}, children: [] };
  const open = [root];
  const elements = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  for (const [, closing, tag, attributes, empty] of source.replace(/<!--[\s\S]*?-->/g, '').matchAll(elements)) {
    if (closing) {
      if (open.pop().tag !== tag) throw new Error(`layout closes ${tag} out of order`);
      continue;
    }
    const node = { tag, attributes: {}, children: [] };
    for (const [, name, value] of attributes.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) {
      node.attributes[name] = value.replace(/&apos;/g, "'").replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    }
    open[open.length - 1].children.push(node);
    if (!empty) open.push(node);
  }
  if (open.length !== 1) throw new Error(`layout never closes ${open[open.length - 1].tag}`);
  return root.children[0];
}

// Deadlock fills a layout's text bindings at run time, so one stays empty here until the test sets it.
function buildPanel({ tag, attributes, children }) {
  const { id = '', class: classes = '', text = '', style = '', visible } = attributes;
  const panel = new Panel(tag, {
    id,
    classes: classes.split(/\s+/).filter(Boolean),
    text: text.includes('{') ? '' : text,
    children: children.map(buildPanel),
  });
  if (visible === 'false' || /visibility:\s*collapse/.test(style)) panel.visible = false;
  return panel;
}

module.exports = { Panel, createGame, property, parseLayout, buildPanel, mulberry32, randomFrom };

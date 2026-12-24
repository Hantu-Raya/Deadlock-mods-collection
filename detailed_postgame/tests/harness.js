// Shared by every Detailed Postgame check: the synthetic Panorama VM, the fake relay page and web, the layout loader,
// the native cost counters and check() itself.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { MockPanel } = require("../../scripts/hp-colors-panorama-test-adapter.js");

// UICanvas (client.dll 6819, ui_canvas.cpp, static RE): ClearJS(color) and
// DrawSoftLinePointsJS(nPoints, [x0, y0, x1, y1, ...], thickness, softness, color); a bad colour draws white.
// The board's save page (hpv2-store dps/v1/, the row layout) runs behind a fake CEF panel, as Observer HUD's
// validator runs its store pages: SetURL with the page URL runs the real page script against a disk object that
// survives simulated restarts (pass the same disk to the next boardWorld); its title comes back through the
// panel's HTMLTitle handler 50 ms later. web.offline: every load leaves a dead page (no answer).
const PREFS_PAGE = process.env.DPS_PREFS_PAGE || "D:/hpv2-store/dps/v1/index.html";
const PREFS_URL = "https://hantu-raya.github.io/hpv2-store/dps/v1/";
if (!fs.existsSync(PREFS_PAGE)) {
  console.error(`not ok - the save page is missing: ${PREFS_PAGE} (clone Hantu-Raya/hpv2-store there, or set DPS_PREFS_PAGE)`);
  process.exit(1);
}
const PAGE_SCRIPTS = { [PREFS_URL]: /<script>([\s\S]*)<\/script>/.exec(fs.readFileSync(PREFS_PAGE, "utf8"))[1] };
MockPanel.prototype.SetURL = function (url) {
  let root = this;
  while (root.GetParent()) root = root.GetParent();
  const web = root.__web;
  if (!web) return true;
  (web.urls = web.urls || []).push(String(url));
  const base = String(url).split("#")[0];
  // (a query string is the client's cache key, the same page)
  if (!PAGE_SCRIPTS[base.split("?")[0]]) { this.__page = null; return true; }
  const panel = this;
  if (panel.__page && panel.__page.base !== base) panel.__page = null;
  if (panel.__page && panel.__page.dead) return true;
  if (!panel.__page && web.offline) { panel.__page = { dead: true, base }; return true; }
  if (!panel.__page) {
    const page = { title: "", hash: "", href: url, base, listeners: [] };
    page.sandbox = {
      window: { addEventListener: (name, fn) => { if (name === "hashchange") page.listeners.push(fn); } },
      location: { get hash() { return page.hash; }, get href() { return page.href; } },
      document: { set title(value) { page.title = value; if (web.inXhr && panel.__page === page) emitTitle(panel, web); }, get title() { return page.title; } },
      localStorage: {
        getItem: (key) => Object.prototype.hasOwnProperty.call(web.disk, key) ? web.disk[key] : null,
        setItem: (key, value) => { web.disk[key] = String(value); },
        removeItem: (key) => { delete web.disk[key]; }
      },
      JSON, Math, Error, String, Array, Object, decodeURIComponent, XMLHttpRequest: pageXhr(web),
      // op ev: its polls (setTimeout) run on the harness clock; its downloads (fetch) answer at once, with
      // promise-like objects that call back synchronously (the harness never yields to Node's microtasks)
      setTimeout: (fn, ms) => web.harness.scheduler.schedule((Number(ms) || 0) / 1000, () => {
        web.inXhr = true;
        try { fn(); } finally { web.inXhr = false; }
      }),
      fetch: (url) => syncThen(demoDownload(web, String(url))),
      // the page's clock is the harness's too (its 30 s hold on a failed demo job, its job timeouts)
      Date: class extends Date { static now() { return web.harness.now; } }
    };
    page.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
    panel.__page = page;
    vm.runInNewContext(PAGE_SCRIPTS[base.split("?")[0]], page.sandbox);
    emitTitle(panel, web);
    return true;
  }
  panel.__page.href = url;
  panel.__page.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
  for (const fn of panel.__page.listeners) fn();
  emitTitle(panel, web);
  return true;
};
// A then-able that runs its callbacks at once (a throw goes to the next rejection handler).
function syncThen(value, failed) {
  return {
    then(ok, bad) {
      try {
        if (failed) return bad ? syncThen(bad(value)) : syncThen(value, true);
        const next = ok ? ok(value) : value;
        return next && typeof next.then === "function" && next.__sync ? next : syncThen(next);
      } catch (error) {
        return syncThen(error, true);
      }
    },
    __sync: true
  };
}
// deadlock-api's demo jobs (op ev): web.demo = [rows of query 0, ..., rows of query 10] (the page's EV_QUERIES order)
// for the match; without it a POST is the 404 "No demo available". Every job is done at its first poll; each result
// is its rows as zstd ndjson.
const DEMO_URL = "https://api.deadlock-api.com/v1/matches/demo/query";
const SCHEMA_URL = "https://api.deadlock-api.com/v1/matches/demo/schema";
function demoApi(web, method, url) {
  if (method === "POST" && url === DEMO_URL) {
    // deadlock-api's cap (live 2026-12-20: 17 queries were a 400)
    if (web.lastPost && web.lastPost.queries.length > 16) return [400, { status: 400, error: "At most 16 queries per job" }];
    // the status job (op st): its own job, j3, answered from web.stJob (none: no demo for it)
    if (web.lastPost && isStJob(web.lastPost)) {
      web.stPost = web.lastPost;
      return web.stJob ? [200, { job_id: "j3", status: "queued" }] : [404, { status: 404, error: "No demo available for match" }];
    }
    // version 9's discovery (one query over the schema's tables, j4: web.discJob rows; web.discStatus: that HTTP status instead)
    if (web.lastPost && isDiscoveryJob(web.lastPost)) {
      web.discPost = web.lastPost;
      if (web.discStatus) return [web.discStatus, { status: web.discStatus, error: "busy" }];
      return web.discJob ? [200, { job_id: "j4", status: "queued" }] : [404, { status: 404, error: "No demo available for match" }];
    }
    // the cooldown job (op ev version 5): its own job, j2, answered from web.cdJob (none: no demo for it); after a discovery,
    // the job without the trooper query reads the tables it found (j5: web.cdExtra, rows per query)
    if (web.lastPost && isCdJob(web.lastPost)) {
      if (web.discPost && !web.lastPost.queries.some(isTrQuery)) {
        web.cdExtraPost = web.lastPost;
        return web.cdExtra ? [200, { job_id: "j5", status: "queued" }] : [404, { status: 404, error: "No demo available for match" }];
      }
      web.cdPost = web.lastPost;
      return web.cdJob ? [200, { job_id: "j2", status: "queued" }] : [404, { status: 404, error: "No demo available for match" }];
    }
    web.evPost = web.lastPost;
    return web.demo ? [200, { job_id: "j1", status: "queued" }] : [404, { status: 404, error: "No demo available for match" }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j1` && web.demo) {
    return [200, { job_id: "j1", status: "done", format: "ndjson", cost_units: 10,
      result_urls: web.evPost.queries.map((q, i) => `https://demo-extracts.test/j1-${i}.ndjson.zst`) }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j4` && web.discJob) {
    return [200, { job_id: "j4", status: "done", format: "ndjson", cost_units: 10, result_urls: ["https://demo-extracts.test/j4-0.ndjson.zst"] }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j5` && web.cdExtra) {
    return [200, { job_id: "j5", status: "done", format: "ndjson", cost_units: 10,
      result_urls: web.cdExtraPost.queries.map((q, i) => `https://demo-extracts.test/j5-${i}.ndjson.zst`) }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j2` && web.cdJob && web.cdQueued > 0) {
    web.cdQueued--; // web.cdQueued: that many polls answer "queued" first
    return [200, { job_id: "j2", status: "queued" }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j2` && web.cdJob) {
    return [200, { job_id: "j2", status: "done", format: "ndjson", cost_units: 10,
      result_urls: web.cdPost.queries.map((q, i) => `https://demo-extracts.test/j2-${i}.ndjson.zst`) }];
  }
  if (method === "GET" && url === `${DEMO_URL}/j3` && web.stJob) {
    return [200, { job_id: "j3", status: "done", format: "ndjson", cost_units: 10,
      result_urls: web.stPost.queries.map((q, i) => `https://demo-extracts.test/j3-${i}.ndjson.zst`) }];
  }
  return null;
}
// the page's status job (op st): three queries, the pawns' status bits, the notify rows with a status flag, the cube casts
const isStJob = (post) => post.queries.length === 3 && post.queries.some((q) => /AbilityNotifyEvent/.test(q));
// the page's cooldown job (op ev version 5): every query reads the ability tables' cooldown end with the f flag;
// version 6 adds the trooper query (the game's minimap entity), answered from web.cdJob.tr
const isTrQuery = (q) => /CCitadelTrooperMinimap/.test(q);
// version 10 adds the stacks query (the controllers' bonus counters), answered from web.cdJob.sk
const isSkQuery = (q) => /m_vecBonusCounterAbilities/.test(q);
// version 11 adds the shields query (the hits on a shield), answered from web.cdJob.sh
const isShQuery = (q) => /victim_shield_new/.test(q);
const isDiscoveryJob = (post) => post.queries.length === 1 && /WHERE "delta_type" = 'create'/.test(post.queries[0]) && !/m_flCooldownEnd/.test(post.queries[0]);
const isCdJob = (post) => post.queries.some((q) => /m_flCooldownEnd/.test(q)) &&
  post.queries.every((q) => isTrQuery(q) || isSkQuery(q) || isShQuery(q) || (/m_flCooldownEnd/.test(q) && /LEAD\("f"\)/.test(q)));
// Real-data mode (DPS_REAL_CD, replayWorld's `real`): the recorded deadlock-api traffic of .tmp/re/cooldowns/cdcheck/live.js
// (POST by the body's hash, a done job by its id, results by url) answers instead of the synthetic web.demo / cdJob / stJob.
const realCache = () => process.env.DPS_REAL_CACHE || path.join(REPO, ".tmp", "re", "cooldowns", "cdcheck", "cache");
const realKey = (kind, text) => path.join(realCache(), kind + "_" + require("crypto").createHash("sha1").update(text).digest("hex"));
const realJobKey = (id) => path.join(realCache(), "job_" + id);
function realRead(file) {
  if (!fs.existsSync(file)) throw new Error(`no recorded traffic for ${path.basename(file)}: run .tmp/re/cooldowns/cdcheck/live.js for the match`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function realApi(web, method, url, body) {
  if (method === "POST" && url === DEMO_URL) {
    if (isStJob(JSON.parse(body))) return [404, { status: 404, error: "No demo available for match" }]; // statuses are not recorded
    const rec = realRead(realKey("post", url + body));
    return [rec.status, JSON.parse(rec.text)];
  }
  const job = method === "GET" && url.startsWith(DEMO_URL + "/") ? realRead(realJobKey(url.split("/").pop())) : null;
  return job ? [job.status, JSON.parse(job.text)] : null;
}
function demoDownload(web, url) {
  (web.downloads = web.downloads || []).push(url);
  if (web.real) {
    const rec = realRead(realKey("get", url));
    const bytes = Buffer.from(rec.b64, "base64");
    return { ok: rec.status < 300, status: rec.status, arrayBuffer: () => syncThen(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
  }
  const j3 = /j3-(\d+)\.ndjson\.zst$/.exec(url);
  if (j3) {
    const rows = web.stJob && web.stJob[Number(j3[1])];
    if (!rows) return { ok: false, status: 404 };
    const bytes = zlib.zstdCompressSync(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
    return { ok: true, status: 200, arrayBuffer: () => syncThen(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
  }
  const zstRows = (rows) => { const bytes = zlib.zstdCompressSync(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n")); return { ok: true, status: 200, arrayBuffer: () => syncThen(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) }; };
  if (/j4-0\.ndjson\.zst$/.test(url)) return web.discJob ? zstRows(web.discJob) : { ok: false, status: 404 };
  const j5 = /j5-(\d+)\.ndjson\.zst$/.exec(url);
  if (j5) return web.cdExtra && web.cdExtra[Number(j5[1])] ? zstRows(web.cdExtra[Number(j5[1])]) : { ok: false, status: 404 };
  const j2 = /j2-(\d+)\.ndjson\.zst$/.exec(url);
  if (j2) {
    const q = web.cdPost && web.cdPost.queries[Number(j2[1])];
    const rows = web.cdJob && (q && isTrQuery(q) ? web.cdJob.tr || [] : q && isSkQuery(q) ? web.cdJob.sk || [] : q && isShQuery(q) ? web.cdJob.sh || [] : web.cdJob[Number(j2[1])]);
    if (!rows) return { ok: false, status: 404 };
    const bytes = zlib.zstdCompressSync(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
    return { ok: true, status: 200, arrayBuffer: () => syncThen(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
  }
  const i = Number((/j1-(\d+)\.ndjson\.zst$/.exec(url) || [])[1]);
  // web.demo holds the rows in EV_QUERIES, EV3_QUERIES, EV4_QUERIES order; a version 4 job posts EV3's 13 and 14 as
  // one UNION ALL with a column k (0 the spawner, 1 the announcement)
  const qs = web.evPost ? web.evPost.queries : [];
  const merged = qs.length === 16 && /UNION ALL/.test(qs[13] || "");
  // a version 7 job's query 10 is the paths' (EV7_PT), answered from web.demo.pt
  const rows = !web.demo ? null : /"tick" % 8 = 0/.test(qs[i] || "") ? web.demo.pt || [] : merged && i === 13
    ? web.demo[13].map((r) => ({ tick: r.tick, e: r.e, dt: r.dt, k: 0 })).concat(web.demo[14].map((r) => ({ tick: r.tick, e: -1, dt: "", k: 1 })))
    : web.demo[merged && i > 13 ? i + 1 : i];
  if (!rows) return { ok: false, status: 404 };
  const bytes = zlib.zstdCompressSync(Buffer.from(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
  return { ok: true, status: 200, arrayBuffer: () => syncThen(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) };
}
// The save page's deadlock-api request (op "it", XMLHttpRequest): web.api = { [match id]: metadata } answers after
// web.apiDelay ms (default 800); a match not in it is a 404; web.apiDown: a network error. web.apiCalls lists the
// fetches. A title the page sets from a reply reaches the panel's HTMLTitle as any other (CEF reports each change).
function pageXhr(web) {
  return function XMLHttpRequest() {
    const x = this;
    x.open = (method, url) => { x.method = String(method); x.url = String(url); };
    x.setRequestHeader = () => {};
    x.send = (body) => {
      // (jobs overlap since op ev version 9's discovery: each answer is for the POST it belongs to)
      const own = x.url === DEMO_URL && x.method === "POST" ? JSON.parse(body) : null;
      if (own) { web.lastPost = own; (web.posts = web.posts || []).push(own); }
      if (x.url.startsWith(DEMO_URL)) (web.demoCalls = web.demoCalls || []).push(`${x.method} ${x.url}`);
      else if (x.url.startsWith(SCHEMA_URL)) (web.schemaCalls = web.schemaCalls || []).push(x.url);
      else (web.apiCalls = web.apiCalls || []).push(x.url);
      web.harness.scheduler.schedule((web.apiDelay === undefined ? 800 : web.apiDelay) / 1000, () => {
        web.inXhr = true;
        try {
          if (web.apiDown) { if (x.onerror) x.onerror(); return; }
          // web.demoPostDown: that many demo job POSTs fail as a network error (live 2026-12-20: "post network")
          if (x.method === "POST" && x.url === DEMO_URL && web.demoPostDown > 0) { web.demoPostDown--; if (x.onerror) x.onerror(); return; }
          // web.cdPostDown: that many cooldown job POSTs (the main one, with the troopers) fail as a network error
          if (x.method === "POST" && x.url === DEMO_URL && web.cdPostDown > 0 && isCdJob(JSON.parse(body)) && JSON.parse(body).queries.some(isTrQuery)) {
            web.cdPostDown--;
            if (x.onerror) x.onerror();
            return;
          }
          if (x.url.startsWith(SCHEMA_URL)) {
            // the demo schema (op ev version 9's discovery): web.schema = { tables: [...] }, from the recorded traffic in real mode, else a 404
            const rec = web.real ? realRead(realKey("get", x.url)) : null;
            x.status = rec ? rec.status : web.schema ? 200 : 404;
            x.responseText = rec ? rec.text : web.schema ? JSON.stringify(web.schema) : "{}";
            if (x.onload) x.onload();
            return;
          }
          if (own) web.lastPost = own;
          const demo = web.real ? realApi(web, x.method, x.url, body) : demoApi(web, x.method, x.url);
          if (demo || x.url.startsWith(DEMO_URL)) {
            x.status = demo ? demo[0] : 404;
            x.responseText = JSON.stringify(demo ? demo[1] : { status: 404, error: "not found" });
            if (x.onload) x.onload();
            return;
          }
          const id = (/matches\/(\d+)\/metadata$/.exec(x.url) || [])[1];
          const data = web.api && id ? web.api[id] : null;
          x.status = data ? 200 : 404;
          x.responseText = data ? JSON.stringify(data) : "{}";
          if (x.onload) x.onload();
        } finally {
          web.inXhr = false;
        }
      });
    };
  };
}
// The stock item tooltip (live 6864, detailed_postgame/live/20261123-item-icons-probe-6864.log): an icon's
// DispatchPanelEvent onmouseover fills CitadelModDetailsTooltip (under TooltipManager, under the window root) one
// frame later, its first label the item's name (icon.__itemName); onmouseout leaves it showing. itemTip.frames
// counts the frames it showed while TooltipManager was not at opacity 0 (it would have flashed on screen).
function itemTooltip(root, harness) {
  const itemTip = { frames: 0, shows: 0 };
  const layer = new MockPanel("Panel", root, "TooltipManager"); // there from the start; the item tooltip on first use
  let tip = null;
  let label = null;
  itemTip.hover = (icon, event) => {
    if (event !== "onmouseover") return;
    if (!tip) {
      tip = new MockPanel("Panel", layer, "CitadelModDetailsTooltip");
      label = new MockPanel("Label", tip, "");
      new MockPanel("Label", tip, "").text = "Owned";
    }
    if (!icon.__itemName) return; // an empty slot: the stock tooltip keeps showing the last item
    harness.scheduler.schedule(0, () => {
      label.text = icon.__itemName;
      tip.visible = true;
      itemTip.shows++;
      if (layer.style.opacity !== "0") itemTip.frames++;
    });
  };
  itemTip.layer = () => layer;
  return itemTip;
}
// Item class name -> the name $.Localize gives (the game's citadel_gc_mod_names), for the purchase-time checks.
const ITEM_LOC = { "#upgrade_medic_bullets": "Restorative Shot", "#upgrade_close_range": "Close Quarters",
  "#upgrade_healbane": "Healbane", "#upgrade_berserker": "Berserker", "#upgrade_rupture": "Decay" };
// deadlock-api's item id: MurmurHash2 (seed 0x31415926) of the class name (detailed_postgame/scripts/gen-item-names.js).
function itemId(name) {
  const data = Buffer.from(name, "utf8");
  const m = 0x5bd1e995;
  let h = (0x31415926 ^ data.length) >>> 0;
  let i = 0;
  let len = data.length;
  for (; len >= 4; i += 4, len -= 4) {
    let k = data.readUInt32LE(i);
    k = Math.imul(k, m);
    k ^= k >>> 24;
    k = Math.imul(k, m);
    h = Math.imul(h, m) ^ k;
  }
  if (len === 3) h ^= data[i + 2] << 16;
  if (len >= 2) h ^= data[i + 1] << 8;
  if (len >= 1) { h ^= data[i]; h = Math.imul(h, m); }
  h ^= h >>> 13;
  h = Math.imul(h, m);
  h ^= h >>> 15;
  return h >>> 0;
}
function emitTitle(panel, web) {
  const title = String(panel.__page.title).slice(0, 4096); // the game cuts HTMLTitle at 4096 characters
  web.harness.scheduler.schedule(0.05, () => {
    if (panel.events.HTMLTitle) panel.events.HTMLTitle(panel, title);
    for (const fn of ((panel.__handlers || {}).HTMLTitle || []).slice()) fn(panel, title);
  });
}
MockPanel.prototype.ClearJS = function (color) { this.__draws = []; this.__clear = color; };
MockPanel.prototype.DrawSoftLinePointsJS = function (n, points, thickness, softness, color) {
  (this.__draws = this.__draws || []).push({ n, pts: Array.from(points), thickness, softness, color });
};
const plain = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const deq = (actual, expected, message) => assert.deepEqual(plain(actual), plain(expected), message);
MockPanel.prototype.SetHeroID = function (id) { this.heroId = id; };
MockPanel.prototype.BHasKeyFocus = function () { return !!this.keyFocus; };

const MODULE = path.join(__dirname, "..");
const REPO = path.join(MODULE, "..");
const readRaw = (rel) => fs.readFileSync(path.join(MODULE, rel), "utf8").replace(/\r\n/g, "\n");
// The board's colour and face names (the subset of Observer HUD's oh_tokens.css the board uses). Stylesheets are read with them
// resolved, so a check sees the drawn value.
const CSS_TOKENS = Object.fromEntries([...readRaw("panorama/styles/detailed_postgame/pg_tokens.css").matchAll(/@define (\w+): ([^;]+);/g)]
  .map(([, name, value]) => [name, value]));
const read = (rel) => /\.css$/.test(rel) && !/pg_tokens\.css$/.test(rel)
  ? readRaw(rel).replace(/\boh[A-Z]\w*\b/g, (name) => CSS_TOKENS[name] || name)
  : readRaw(rel);
const enUS = new Intl.NumberFormat("en-US").format;
const boardCss = () => read("panorama/styles/detailed_postgame/pg_board.css");
const script = (name) => read(`panorama/scripts/detailed_postgame/${name}`);
// Every declaration a stylesheet gives one selector, from its own rules and the grouped rules that list it.
function cssBody(css, selector) {
  const bodies = [];
  for (const [, sels, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (sels.split(",").map((s) => s.trim()).includes(selector)) bodies.push(body);
  }
  return bodies.join("\n");
}
const results = { checks: [], runs: [], budgets: null };

// (P0 probe, client 6819, 20k-call loops). Raw calls are still printed beside them. GetChildCount
// (formerly "traversal" only) and Children()'s child wrappers now count; subtree node visits are
// priced per node.
const WEIGHT_NS = {
  boundaryValidityCalls: 50, classReads: 400, classWrites: 1150, textReads: 225, textWrites: 750, styleReads: 650,
  styleWrites: 1150, parentReads: 325, childrenReads: 350, childWrappers: 140, childCountReads: 200,
  layoutWidthReads: 250, positions: 1000, schedules: 1000, boundaryQueries: 350, nodeVisits: 10, moveChildCalls: 1000,
  parentWrites: 1000, cancellations: 1000, other: 400
};
const RAW_EXCLUDED = new Set(["childWrappers", "nodeVisits"]);
// The post-game board (plan phase 2): at most 11 native calls per second while its page shows and
// nothing changes; while hidden one visibility check a second (a reopen can bring no event, live).
const BUDGET_BOARD = { calls: 13, us: 3.4, hiddenUs: 2 }; // 13: the fit check reads the page width and footWatch the replay screen's focus once per 1 s check
const ATTRIB = { on: !!process.env.DPS_ATTRIB, map: new Map() };

const lastRun = { logs: null, nodes: 0 }; // nodes: subtree node visits of the last counted window
// Engine model (ENGINE.md, live 2026-10-23): after style.visibility = "collapse", writing null clears the
// inline value but the panel stays hidden. Every check fails if any panel of its worlds got that sequence.
const WORLDS = [];
function stuckHidden() {
  const stuck = [];
  const visit = (panel) => {
    let collapsed = false;
    for (const { property, value } of panel.__styleWrites || []) {
      if (property !== "visibility") continue;
      if (value === "collapse") collapsed = true;
      else if (value === null && collapsed) stuck.push(panel.id || panel.paneltype);
      else if (value) collapsed = false;
    }
    for (const child of panel.children || []) visit(child);
  };
  for (const root of WORLDS) visit(root);
  return [...new Set(stuck)];
}
// Live (DLF on client 6819, 2026-10-24) a panel never laid out reads Infinity from
// GetPositionWithinWindow, and a style value with NaN or Infinity throws "Invalid value for property".
// The mock accepts anything, so every check fails on such a write instead.
function invalidStyles() {
  const bad = [];
  const visit = (panel) => {
    for (const { property, value } of panel.__styleWrites || []) {
      if (typeof value === "string" && /NaN|Infinity|undefined/.test(value)) bad.push(`${panel.id || panel.paneltype}.${property}=${value}`);
    }
    for (const child of panel.children || []) visit(child);
  };
  for (const root of WORLDS) visit(root);
  return [...new Set(bad)];
}

// OH_SHARD=<i>/<n> runs every n-th registered check from the i-th (validate-parallel.js); the shard's artifact lists
// every registered name so the runner can prove the shards together ran each check once.
function check(name, fn) {
  if (process.env.DPS_CHECK && !name.includes(process.env.DPS_CHECK)) return;
  WORLDS.length = 0;
  try {
    fn();
    const stuck = stuckHidden();
    assert.deepEqual(stuck, [], `visibility collapse then null leaves these hidden live: ${stuck.join(", ")}`);
    const bad = invalidStyles();
    assert.deepEqual(bad, [], `these style values throw live: ${bad.join(", ")}`);
  } catch (error) {
    console.log(`not ok - ${name}\n  last logs:\n    ${(lastRun.logs || []).slice(-25).join("\n    ")}`);
    throw error;
  }
  results.checks.push(name);
  console.log(`ok - ${name}`);
}

// ---------------------------------------------------------------- layouts -> mock panels

function parseLayout(xml) {
  const body = xml.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(styles|scripts|snippets)>[\s\S]*?<\/\1>/g, "")
    .replace(/<\/?root>/g, "");
  const stack = [{ children: [] }];
  for (const [, close, type, attrs, selfClose] of body.matchAll(/<(\/?)(\w+)([^>]*?)(\/?)>/g)) {
    if (close) { stack.pop(); continue; }
    const node = { type, attrs: {}, children: [] };
    for (const [, key, value] of attrs.matchAll(/([\w-]+)="([^"]*)"/g)) node.attrs[key] = value;
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
  }
  assert.equal(stack.length, 1, "unbalanced layout XML");
  return stack[0].children[0];
}

// Stock rules the host's style probes expect (STYLE_PROBES in oh_host.js), read from the tracked extract
// stock/citadel_hud_top_bar.css (the four rule blocks, verbatim; its header pins the full file's hash): the box an empty panel with that class gets in #TopBar (layout px).
// The board's two sheets in load order (pg_board_clean.css after pg_board.css).
const classesOf = (node) => (node.attrs.class || "").split(/\s+/).filter(Boolean);
function instantiate(node, parent) {
  const panel = new MockPanel(node.type, parent, node.attrs.id || "");
  panel.classes = classesOf(node);
  if ("text" in node.attrs) panel.__text = node.attrs.text;
  if ("placeholder" in node.attrs) panel.placeholder = node.attrs.placeholder;
  for (const child of node.children) instantiate(child, panel);
  return panel;
}
// A layout loaded into an existing panel: the panel takes the root's classes, the root's children become its own.
function loadInto(panel, node) {
  for (const cls of classesOf(node)) panel.AddClass(cls);
  for (const child of node.children) instantiate(child, panel);
  return panel;
}
const findAll = (panel, type, out = []) => {
  if (panel.paneltype === type) out.push(panel);
  for (const child of panel.children) findAll(child, type, out);
  return out;
};

// ---------------------------------------------------------------- native cost metric

// Counts every crossing the scripts make, including the ones the shared adapter books only as
// "traversal" (GetChildCount) and the child wrappers Children() allocates (live P0: about 140 ns each).
// DPS_ATTRIB=1 prints the weighted cost per script function for each counted window (dev aid).
const blame = (key, n) => {
  if (!ATTRIB.on || !(n > 0)) return;
  const match = /at (\S+) \(((?:oh|pg)_[a-z_]+\.js):(\d+)/.exec(new Error().stack || "");
  const where = match ? `${match[2]} ${match[1]}` : "(adapter/other)";
  ATTRIB.map.set(where, (ATTRIB.map.get(where) || 0) + n * (WEIGHT_NS[key] ?? WEIGHT_NS.other));
};
const counted = (harness) => {
  let positions = 0;
  let childCountReads = 0;
  let childWrappers = 0;
  const proto = MockPanel.prototype;
  const position = proto.GetPositionWithinWindow;
  const childCount = proto.GetChildCount;
  const childrenOf = proto.Children;
  ATTRIB.map = new Map();
  if (ATTRIB.on) {
    const counts = harness.operationCounts;
    for (const key of Object.keys(WEIGHT_NS).concat(["findTraversals", "classTraversalNodes"])) {
      let value = counts[key] || 0;
      Object.defineProperty(counts, key, { configurable: true, enumerable: true, get: () => value,
        set: (next) => { blame(key === "findTraversals" || key === "classTraversalNodes" ? "nodeVisits" : key, next - value); value = next; } });
    }
  }
  proto.GetPositionWithinWindow = function () {
    positions++;
    blame("positions", 1);
    const { parentReads, boundaryValidityCalls } = harness.operationCounts;
    const result = position.call(this);
    Object.assign(harness.operationCounts, { parentReads, boundaryValidityCalls });
    return result;
  };
  proto.GetChildCount = function () {
    childCountReads++;
    blame("childCountReads", 1);
    return childCount.call(this);
  };
  proto.Children = function () {
    const list = childrenOf.call(this);
    childWrappers += list.length;
    blame("childWrappers", list.length);
    return list;
  };
  return () => {
    proto.GetPositionWithinWindow = position;
    proto.GetChildCount = childCount;
    proto.Children = childrenOf;
    const ops = Object.assign({}, harness.operationCounts, { positions, childCountReads, childWrappers });
    lastRun.nodes = (ops.findTraversals || 0) + (ops.classTraversalNodes || 0);
    for (const key of ["traversal", "findTraversals", "classTraversalNodes"]) delete ops[key];
    ops.nodeVisits = lastRun.nodes;
    if (ATTRIB.on) {
      const top = [...ATTRIB.map].sort((a, b) => b[1] - a[1]).slice(0, 25);
      console.log(`   [attrib] top functions, us/s over a 10 s window:\n${top.map(([where, ns]) => `     ${(ns / 1e4).toFixed(1).padStart(6)}  ${where}`).join("\n")}`);
    }
    return Object.fromEntries(Object.entries(ops).filter(([, value]) => value));
  };
};
const per = (ops, seconds) => Object.fromEntries(Object.entries(ops).map(([key, value]) => [key, Math.round(value / seconds * 10) / 10]));
// Raw calls: every JS<->native crossing (child wrappers and subtree node visits are not crossings).
const total = (ops) => Math.round(Object.entries(ops).reduce((sum, [key, value]) => sum + (RAW_EXCLUDED.has(key) ? 0 : value), 0) * 10) / 10;
// Weighted: microseconds of native time per second, from the live per-call costs (P0).
const weighted = (ops) => Math.round(Object.entries(ops).reduce((sum, [key, value]) => sum + value * (WEIGHT_NS[key] ?? WEIGHT_NS.other), 0) / 100) / 10;
const reset = (w) => { for (const key of Object.keys(w.harness.operationCounts)) w.harness.operationCounts[key] = 0; };

module.exports = { MODULE, read, cssBody, check, boardCss, parseLayout, enUS, itemTooltip, ITEM_LOC, script, lastRun, WORLDS,
  instantiate, loadInto, findAll, deq, results, BUDGET_BOARD, counted, per, total, weighted, reset, PREFS_URL,
  PAGE_SCRIPTS, isCdJob, DEMO_URL, isStJob, isTrQuery, itemId, REPO, readRaw, realKey, realRead };

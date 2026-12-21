// Detailed Post Scoreboard Menu (pak11) validator.
// The board is a fork of Observer HUD's post-game board (observer_hud pg_*) without the observer extras.
// This file is adapted from the board part of observer_hud/scripts/validate-observer-hud.js; observer_hud
// is never edited for this mod. It runs the board in the same synthetic Panorama VM (the dashboard page,
// its reused scoreboard rows and the stock graph tooltip) and checks:
//  1. the pak loads only its own files (detailed_postgame/ paths), and the page override is the pinned
//     stock page plus the loader include minus the flame video src;
//  2. it builds when the match loads and again for the next match on the reused rows, never twice;
//  3. it is cheap while hidden and little while shown; a reopen without events is still found;
//  4. a layout reload keeps one loop and one listener;
//  5. the scan reads souls by source and the soul lead from the stock tooltip, never drawing it meanwhile;
//  6. none of the observer extras is left: no web page, no handoff listener, stock team names only.
// DPS_CHECK=<text> runs only matching checks. Writes .tmp/detailed-postgame-validate.json.
// It proves no rendering or CSS behaviour; that needs the game.
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const zlib = require("node:zlib");
const { MockPanel, createPanoramaHarness, createVmContext, runInVm } =
  require("../../scripts/hp-colors-panorama-test-adapter.js");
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
const isDiscoveryJob = (post) => post.queries.length === 1 && /WHERE "delta_type" = 'create'/.test(post.queries[0]) && !/m_flCooldownEnd/.test(post.queries[0]);
const isCdJob = (post) => post.queries.some((q) => /m_flCooldownEnd/.test(q)) &&
  post.queries.every((q) => isTrQuery(q) || (/m_flCooldownEnd/.test(q) && /LEAD\("f"\)/.test(q)));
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
    const rows = web.cdJob && (q && isTrQuery(q) ? web.cdJob.tr || [] : web.cdJob[Number(j2[1])]);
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
const BUDGET_BOARD = { calls: 12, us: 3, hiddenUs: 2 }; // 12: the fit check reads the page width once per 1 s check while shown
const ATTRIB = { on: !!process.env.DPS_ATTRIB, map: new Map() };

let lastLogs = null;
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
    console.log(`not ok - ${name}\n  last logs:\n    ${(lastLogs || []).slice(-25).join("\n    ")}`);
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

let lastNodes = 0; // subtree node visits of the last counted window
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
    lastNodes = (ops.findTraversals || 0) + (ops.classTraversalNodes || 0);
    for (const key of ["traversal", "findTraversals", "classTraversalNodes"]) delete ops[key];
    ops.nodeVisits = lastNodes;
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


check("board: torn paper surfaces use the stock commend plate as a full-strength mask stretched to each surface, no faint frame or light border is left", () => {
  // User 2026-10-26: dark edges around the header plates and the graph, and nothing looked like torn paper.
  // opacity-mask reads alpha (live); the stock rough_edge masks have alpha 255 everywhere and masked nothing.
  // How it could fail: a partial-strength mask leaves a faint frame; a surface is not stretched to its box; a
  // light rim comes back (user 2026-10-26: "I hate this light brown border"); an image of our own comes back
  // (user 2026-12-05: base-game images only; the stock post_game/commend_bg_psd has its rough edge in alpha).
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const column = read("panorama/layout/detailed_postgame/pg_column.xml");
  for (const m of css.matchAll(/opacity-mask:\s*url\("s2r:\/\/panorama\/images\/([\w/]+)\.vtex"\)\s*([\d.]+)?/g)) {
    if (m[1] === "post_game/hero_logo_mask_psd") continue; // the wordmark's diagonal fade, meant to be partial
    assert.equal(m[2] === undefined ? 1 : Number(m[2]), 1, `${m[1]} is used at full strength`);
  }
  const body = (sel) => {
    const found = cssBody(css, sel);
    assert.ok(found, `${sel} has a rule`);
    return found;
  };
  const px = (sel, prop) => Number(new RegExp(`(?:^|[\\s;])${prop}:\\s*(\\d+)px`).exec(body(sel))[1]);
  // [surface rule, the rule that sets its opacity-mask-scale]
  const surfaces = [
    [".NSHeadLeft", ".NSHeadSide"],
    [".NSHeadRight", ".NSHeadSide"],
    [".NSAward", ".NSAward"],
    [".NSGraphPlot", ".NSGraphPlot"],
    [".NSProgressTrack", ".NSProgressTrack"]
  ];
  for (const [sel, scaleSel] of surfaces) {
    assert.match(body(sel), /opacity-mask:\s*url\("s2r:\/\/panorama\/images\/post_game\/commend_bg_psd\.vtex"\)\s*1;/, `${sel} uses the stock commend plate`);
    const scaled = new RegExp(`\\n${scaleSel.replace(".", "\\.")}(?:,[^{]*)?\\s*\\{[^}]*opacity-mask-scale:\\s*100% 100%;`).test(css) ||
      new RegExp(`,\\s*${scaleSel.replace(".", "\\.")}\\s*\\{[^}]*opacity-mask-scale:\\s*100% 100%;`).test(css);
    assert.ok(scaled, `${sel}: the plate is stretched to the surface (opacity-mask-scale 100% 100% on ${scaleSel})`);
  }
  assert.doesNotMatch(css, /images\/detailed_postgame\/torn_/, "no torn mask of our own is left");
  const imageDir = path.join(MODULE, "panorama", "images", "detailed_postgame");
  assert.ok(!fs.existsSync(imageDir) || !fs.readdirSync(imageDir).some((f) => /^torn_/.test(f)), "no torn mask image is shipped");
  assert.ok(!/opacity-mask/.test(body(".NSPaper")), ".NSPaper (the stat columns) is not torn (user 2026-10-26)");
  for (const [name, text] of [["pg_board.css", css], ["pg_board.xml", board], ["pg_column.xml", column]]) assert.ok(!/TornRim|_rim\.vtex/.test(text), `${name}: no light rim over the tears`);
  // Objective drop lines: one panel each, outside the paper, ending 4 px into the icons (user 2026-10-29).
  {
    const js = read("panorama/scripts/detailed_postgame/pg_board.js");
    const end = Number(/const STEM_END = (\d+);/.exec(js)[1]);
    assert.equal(px(".NSGraphStems", "height"), end, ".NSGraphStems is STEM_END tall");
    assert.equal(end, px(".NSGraphPlot", "height") + px(".NSGraphTicks", "height") + 4, "the stems reach 4 px into the icons");
  }
  // Nothing that reaches past the paper may be cut (user 2026-11-13: drop lines below the paper and the final-lead
  // pill past its right edge were missing): the plot's opacity-mask cuts all its children to the torn paper, and a
  // panel's own box clips (rect( 0%, 100%, 100%, 0% ) is that box), so the marks are a noclip sibling of the plot
  // and the wipe ends with no clip.
  {
    const xml = read("panorama/layout/detailed_postgame/pg_board.xml");
    const js = read("panorama/scripts/detailed_postgame/pg_board.js");
    const plotAt = xml.indexOf('<Panel id="NSGraphPlot"');
    const drawAt = xml.indexOf('<Panel id="NSGraphDraw"');
    assert.ok(plotAt >= 0 && drawAt > plotAt, "NSGraphDraw follows NSGraphPlot in the layout");
    const plotXml = xml.slice(plotAt, drawAt);
    const opens = (plotXml.match(/<Panel\b(?:[^>]*[^\/>])?>/g) || []).length;
    assert.equal(opens, (plotXml.match(/<\/Panel>/g) || []).length, "NSGraphPlot is closed before NSGraphDraw: the marks are not inside the masked paper");
    assert.ok(plotXml.includes('id="NSGraphCanvas"'), "the line canvas stays on the masked paper");
    const drawXml = xml.slice(drawAt, xml.indexOf("</Panel>\n\t\t\t\t<!--", drawAt));
    for (const id of ["NSGraphMarks", "NSGraphPeak1", "NSGraphPeak2"]) assert.ok(drawXml.includes(`id="${id}"`), `${id} is in NSGraphDraw`);
    // The end tag hangs past the paper: in its own unclipped layer, not in NSGraphDraw (its wipe clip cut it off live, 2026-12-10).
    assert.ok(!drawXml.includes('id="NSGraphEnd"'), "NSGraphEnd is not in the wiped NSGraphDraw");
    assert.match(read("panorama/layout/detailed_postgame/pg_board.xml"), /<Panel class="NSBoard"[^>]*>[^]*?<Panel id="NSGraphOver" class="NSGraphOver"[^>]*>\s*<Panel id="NSGraphAxis"[^>]*\/>\s*<Label id="NSGraphEnd"[^]*<Panel id="NSFrame"/, "NSGraphEnd is in NSGraphOver, a layer of the board root (not in the fading frame)");
    assert.match(body(".NSGraphOver"), /width:\s*100%;\s*height:\s*100%;/, "NSGraphOver covers the board root");
    assert.ok(/opacity-mask:/.test(body(".NSGraphPlot")), "(the plot is the masked panel)");
    assert.ok(!/opacity-mask:/.test(body(".NSGraphDraw")), "NSGraphDraw has no mask");
    for (const sel of [".NSGraph", ".NSGraphDraw", ".NSGraphStems"]) assert.match(body(sel), /overflow:\s*noclip;/, `${sel} does not clip what passes its box`);
    assert.match(body(".NSGraphDraw"), /ignore-parent-flow:\s*true;/, "NSGraphDraw lies over the plot");
    assert.equal(px(".NSGraphDraw", "width"), px(".NSGraphPlot", "width"), "NSGraphDraw is as wide as the plot");
    assert.equal(px(".NSGraphDraw", "height"), px(".NSGraphPlot", "height"), "NSGraphDraw is as tall as the plot");
    assert.ok(/style\.clip = f >= 1 \? "none" :/.test(js), "the wipe ends with clip none");
    assert.ok(!/f >= 1 \? "rect/.test(js), "no full-box clip is left after the wipe");
  }
});

check("board: ids the scripts look up exist in their layouts; classes they set have rules", () => {
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const column = read("panorama/layout/detailed_postgame/pg_column.xml");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = boardCss();
  const idsIn = (xml) => new Set([...xml.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const boardIds = idsIn(board);
  const used = new Set();
  for (const m of js.matchAll(/ctx\.FindChildTraverse\([`"]([A-Za-z0-9]+)(\$\{i\})?/g)) {
    if (m[2]) for (const i of [1, 2]) used.add(`${m[1]}${i}`);
    else used.add(m[1]);
  }
  // bindUI binds the ids named in the PANEL_IDS / TEAM_IDS tables (team ids take 1 and 2 after them).
  const tableIds = (name) => [...(js.match(new RegExp(`const ${name} = \\{([^}]*)\\}`)) || [, ""])[1].matchAll(/: "([A-Za-z0-9]+)"/g)].map((m) => m[1]);
  assert.ok(tableIds("PANEL_IDS").length >= 25 && tableIds("TEAM_IDS").length >= 5, "board id tables not parsed");
  for (const id of tableIds("PANEL_IDS")) used.add(id);
  for (const id of tableIds("TEAM_IDS")) for (const i of [1, 2]) used.add(`${id}${i}`);
  assert.ok(used.size >= 12, `only ${used.size} board lookups parsed`);
  for (const id of used) assert.ok(boardIds.has(id), `#${id} missing from pg_board.xml`);
  const columnIds = idsIn(column);
  const columnUsed = [...js.matchAll(/column\.FindChildTraverse\("([A-Za-z0-9]+)"\)/g)].map((m) => m[1]);
  assert.ok(columnUsed.length >= 4, `only ${columnUsed.length} column lookups parsed`);
  for (const id of columnUsed) assert.ok(columnIds.has(id), `#${id} missing from pg_column.xml`);
  // Panels created under a stock row take the scoreboard's sheets (live), so the column layout includes ours.
  for (const xml of [board, column]) assert.ok(xml.includes("s2r://panorama/styles/detailed_postgame/pg_board.vcss_c"), "board stylesheet included");
  assert.match(read("panorama/scripts/detailed_postgame/pg_loader.js"), /"file:\/\/\{resources\}\/layout\/detailed_postgame\/pg_board\.xml"/);
  assert.match(js, /"file:\/\/\{resources\}\/layout\/detailed_postgame\/pg_column\.xml"/);
  const rules = new Set([...css.matchAll(/\.([A-Za-z][A-Za-z0-9_]*)/g)].map((m) => m[1]));
  const set = new Set();
  for (const m of js.matchAll(/class: "([^"$]+)"/g)) m[1].split(/\s+/).forEach((c) => set.add(c));
  for (const m of js.matchAll(/(?:AddClass|SetHasClass|RemoveClass)\("([A-Za-z0-9_]+)"/g)) set.add(m[1]);
  for (const m of js.matchAll(/teamClass\([^,]+, "([A-Za-z0-9]+)"/g)) set.add(`${m[1]}Team1`).add(`${m[1]}Team2`);
  for (const key of ["souls", "kills", "assists", "pdmg", "odmg", "heal"]) set.add(`NSBest_${key}`);
  for (const key of ["troopers", "neutrals", "breakables", "bonus", "kills", "objectives", "urn", "assists", "denies"]) set.add(`NSSrc_${key}`);
  for (const c of set) assert.ok(rules.has(c), `.${c} has no rule in pg_board.css`);
});

// ---------------------------------------------------------------- post-game board (dashboard context)
// The board runs in the dashboard, in the post-game page override: pg_loader.js in CitadelPostGameNew
// loads pg_board.xml (and pg_board.js) into #NSHost in #ScoreboardScreen. The engine side is modelled
// from live (client 6819, 2026-10-25; ENGINE.md "Post-game page"):
//  - the page layout loads on the first citadel_match_details; CitadelMatchDetailsUpdated arrives as an
//    unhandled event about 0.5 s later, and CitadelPostGameSelectScreenIndex as a page event when a
//    screen is picked; the dashboard sets PageVisible on the shown page;
//  - C++ clones the scoreboard rows (six players and a TotalsRow per team) and reuses them when the
//    next match opens; a label's {i:...}/{s:...} parts resolve from the row's (or page's) dialog
//    variables in the same frame, integers comma-formatted;
//  - the graph's columns are not modelled (no scan here; verify-postgame-live.js covers it live).
//
// How the board can fail, each with a check below:
//  1. it polls while nobody looks at the page (cost while hidden) or too often while shown;
//  2. it misses the match (an event before the page shows, a load without an event) or builds twice;
//  3. a reused row set keeps the old match on screen;
//  4. a layout reload leaves two loops or two match listeners;
//  5. the entrance replays late when the Scoreboard screen is picked.
const PG = {
  page: parseLayout(read("panorama/layout/post_game/citadel_db_page_post_game_new.xml")),
  board: parseLayout(read("panorama/layout/detailed_postgame/pg_board.xml")),
  column: parseLayout(read("panorama/layout/detailed_postgame/pg_column.xml"))
};
const PG_SCREENS = ["Team1Screen", "Team2Screen", "ScoreboardScreen", "GraphsScreen"];
const PG_HEROES = [[1, 2, 3, 4, 6, 7], [8, 10, 11, 12, 13, 14]];
const PG_STATS = ["net_worth", "player_kills", "player_deaths", "player_assists", "player_dmg", "obj_dmg", "player_healing",
  "player_healing_healing", "player_healing_barriering"]; // the last two: the scoreboard's healing split (SUPPORT)
function pgMatch(id, { swap = false, win = 1 } = {}) {
  const teams = PG_HEROES.map((heroes, t) => heroes.map((hero, k) => ({
    hero: swap ? PG_HEROES[1 - t][k] : hero, account: String(100000 + (id % 1000) * 20 + t * 6 + k),
    net_worth: 20000 + 1000 * k + 77 * t + (id % 97), player_kills: k + t, player_deaths: 6 - k, player_assists: 10 + k,
    player_dmg: 15000 + 500 * k, obj_dmg: 3000 + 100 * k, player_healing: 2000 + 50 * k,
    player_healing_healing: 2000 - 50 * k, player_healing_barriering: 100 * k
  })));
  return { id: String(id), minutes: 31, seconds: 7, win, teams };
}
// A label text as the engine resolves it: every {s:key} / {i:key} part from the nearest ancestor that
// has the dialog variable; an unresolved part stays as written.
function bindAll(label, value) {
  let literal = String(value);
  Object.defineProperty(label, "__text", { configurable: true, enumerable: false,
    get: () => literal.replace(/\{([si]):(\w+)\}/g, (all, kind, key) => {
      let owner = label.parent;
      while (owner && !(owner.__dialog && key in owner.__dialog)) owner = owner.parent;
      if (!owner) return all;
      return kind === "i" ? enUS(Number(owner.__dialog[key])) : String(owner.__dialog[key]);
    }),
    set: (next) => { literal = String(next); } });
  return label;
}
// graph (optional): the stock graph's 40 columns and its tooltip in team mode, as live (client 6819):
// hovering a column through DispatchPanelEvent shows PostGameGraphTooltip under the dashboard root with
// "m:ss | <team> | <souls> | (<pct>%) | <team> | ... | <total>", Archmother (team 2) first. Live
// (demo 121685912) the last column read 171,451 against a totals row of 171,452.
function boardWorld({ visible = true, graph = null, names = true, disk = null, offline = false, api = {} } = {}) {
  const harness = createPanoramaHarness({ now: 7000000, rootWidth: 1600, rootHeight: 900 });
  lastLogs = harness.logs;
  const bus = [];
  let nextId = 1;
  const dollar = (panel) => ({
    GetContextPanel: () => panel,
    CreatePanel: (type, parent, id, props = {}) => {
      const created = new MockPanel(type, parent, id);
      for (const [key, value] of Object.entries(props)) {
        if (key === "class") created.classes = String(value).split(/\s+/).filter(Boolean);
        else if (key === "text") bindAll(created, value);
        else created.attributes[key] = String(value);
      }
      // The engine's CitadelUserName makes one Label with the account's name (live).
      if (names && type === "CitadelUserName" && props.accountid) new MockPanel("Label", created, "").__text = `Persona ${props.accountid}`;
      return created;
    },
    Schedule: (delay, fn) => harness.scheduler.schedule(delay, () => { frameCheck(); fn(); }),
    RegisterForUnhandledEvent: (name, fn) => { bus.push({ id: nextId, name, fn }); return nextId++; },
    UnregisterForUnhandledEvent: (name, id) => {
      const index = bus.findIndex((entry) => entry.id === id);
      if (index >= 0) bus.splice(index, 1);
    },
    // A key registered again replaces its handler (docs/research/shortcut_RE.md, probe 2026-12-04).
    RegisterKeyBind: (context, key, fn) => { (harness.keys = harness.keys || {})[key] = fn; },
    // Panel event handlers add up (a reloaded script's old handler stays registered).
    RegisterEventHandler: (name, target, fn) => {
      target.__handlers = target.__handlers || {};
      (target.__handlers[name] = target.__handlers[name] || []).push(fn);
    },
    DispatchEvent: (name, ...args) => {
      if (name === "ClientUI_FireOutput") fired.push(String(args[0]));
      if (name === "DispatchPanelEvent" && args[0] && args[0].paneltype === "CitadelModIcon") { itemTip.hover(args[0], args[1]); return true; }
      if (graph && name === "DispatchPanelEvent" && args[1] === "onmouseover") showTip(args[0]);
      // The native column mouseout hides the tooltip: TooltipVisible off (client.dll 6821 0x181a98620).
      if (graph && name === "DispatchPanelEvent" && args[1] === "onmouseout" && tip && graphCanvas && graphCanvas.children.includes(args[0])) tip.classes.delete("TooltipVisible");
      if (name === "ExternalBrowserGoToURL") copy.urls.push(args[0]);
      if (name === "CitadelPostGameCopyMatchID") { if (copy.stockThrows) throw new Error("Event arguments could not be parsed"); copy.stock.push(args[0]); }
      if (name === "TextEntryCopyToClipboard") copy.entry.push({ text: String(args[0].text), selected: !!args[0].allSelected, focused: !!args[0].focused });
      if (graph && graph.lanes && name === "CitadelMatchDetailsGraphClickPlayer") showLane(args[0], args[1]);
      if (graph && graph.timeline && name === "CitadelGraphShowAsTeam") gstate.change({ team: !!args[1] });
      if (graph && graph.timeline && name === "CitadelMatchDetailsGraphClickPlayer") gstate.change({ pick: Number(args[1]) });
      return true;
    },
    Localize: (token) => ({ "#Citadel_Team1_Name": "Hidden King", "#Citadel_Team2_Name": "Archmother", ...ITEM_LOC })[token] || token,
    Msg: (message) => harness.logs.push(String(message))
  });
  const runIn = (panel, files) => {
    const context = createVmContext(harness, { globals: { $: dollar(panel) } });
    for (const [name, source] of files) runInVm(source, context, name);
    return context;
  };
  MockPanel.prototype.BLoadLayout = function (file) {
    if (file === "file://{resources}/layout/detailed_postgame/pg_board.xml") {
      loadInto(this, PG.board);
      Object.assign(this, { actuallayoutwidth: 1920, actualuiscale_x: 1 }); // a 16:9 page, as the engine reports it (the fit check sets others)
      runIn(this, [["pg_damage_icons.js", script("pg_damage_icons.js")], ["pg_item_icons.js", script("pg_item_icons.js")], ["pg_board.js", script("pg_board.js")]]);
      return true;
    }
    if (file === "file://{resources}/layout/detailed_postgame/pg_column.xml") {
      loadInto(this, PG.column);
      return true;
    }
    return false;
  };
  const dash = new MockPanel("CitadelDashboardRoot", { operationCounts: harness.operationCounts, findCounts: harness.findCounts,
    childReadCounts: harness.childReadCounts, eventSetCounter: harness.eventSetCounter });
  dash.__web = { disk: disk || {}, offline, harness, api };
  const itemTip = itemTooltip(dash, harness);
  WORLDS.push(dash);
  const page = instantiate(PG.page, dash);
  if (visible) page.AddClass("PageVisible");
  const scoreboard = page.FindChildTraverse("Scoreboard");
  // Graph model: columns under MatchDetailsGraphs#Graphs, one tooltip panel created on the first hover.
  // Stock tooltip_base (6821): .TooltipContainer { opacity: 0 } and .TooltipVisible { opacity: 1 }; the
  // native show adds TooltipVisible, the native hide removes it. An inline opacity beats both rules.
  const tipLog = { opaqueFrames: 0, shows: 0 };
  const copy = { stock: [], entry: [], stockThrows: false, urls: [] };
  let tip = null;
  // Timeline mock (graph.timeline): what the stock graph shows (type, team mode, picked button), and the
  // tooltip each graph gives at column c, shaped like citadel_tooltip_graph_playernetworth.xml (6864 probe).
  // graph.timeline(player, f, key) -> the player's value at fraction f (default: the final value * f, healing
  // without barrier ending at 90 %). Buttons are PlayerButton<k+1> = the k-th player, team 1 first.
  const gstate = {
    shown: { type: 0, team: true, pick: 1 }, want: null, wait: 0, typeOf: {},
    change(part) {
      const want = Object.assign({}, this.want || this.shown, part);
      if (JSON.stringify(want) === JSON.stringify(this.want || this.shown)) return; // the same pick again changes nothing
      this.want = want;
      this.wait = graph.lag || 0;
      if (!this.wait) { this.shown = this.want; this.want = null; }
    },
    frame() {
      if (this.want && --this.wait <= 0) { this.shown = this.want; this.want = null; }
    }
  };
  const statKey = { souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg", heal: "player_healing" };
  const valueAt = (p, f, key) => {
    if (graph.timeline !== true) return graph.timeline(p, f, key);
    const end = key === "heal" ? Math.round(p[statKey.heal] * 0.9) : p[statKey[key]];
    return Math.round(end * f);
  };
  // Live 6864 (match 121685912): buttons 4 and 7, 8 and 11 had the same colour; so do players 3 and 6, 7 and 10 here.
  const playerColor = (k) => `#${(0x30 + 16 * ({ 6: 3, 10: 7 }[k] ?? k)).toString(16)}4B85FF`.toUpperCase();
  // Damage from Players: 5,000 plus 2,000 a death at the end, growing evenly.
  const mockTaken = (p, f) => Math.round((5000 + 2000 * p.player_deaths) * f);
  // Souls by Source: kill souls follow the kills (300 a kill), the sources add up to all but ~3 % of the souls
  // (live 121685912: 21,408 of 22,095), the rest from haunts.
  const mockSources = (p, f) => {
    const souls = valueAt(p, f, "souls");
    const kills = Math.min(300 * valueAt(p, f, "kills"), Math.round(souls * 0.3));
    return [["Troopers", Math.round(souls * 0.6)], ["Enemy Kills", kills], ["Haunts", Math.round(souls * 0.97) - Math.round(souls * 0.6) - kills]];
  };
  const timelineTip = (c, count) => {
    const f = (c + 1) / count;
    const t = Math.round(f * graph.duration);
    const players = shownMatch ? shownMatch.teams.flat() : [];
    const row = (cls) => { const r = new MockPanel("Panel", tip, ""); r.classes.add("Row"); for (const k of cls) r.classes.add(k); return r; };
    const label = (parent, cls, text) => { const l = new MockPanel("Label", parent, ""); if (cls) l.classes.add(cls); l.__text = text; return l; };
    label(row(["MatchTime"]), "", `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    const general = { "Souls Collected": "souls", Kills: "kills", Deaths: "deaths", Healing: "heal" }[gstate.typeOf[gstate.shown.type]];
    let named = [];
    if (general) {
      const vals = players.map((p, k) => ({ k, hero: p.hero, v: valueAt(p, f, general) })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v);
      const sum = vals.reduce((s, x) => s + x.v, 0);
      for (const x of vals) {
        const r = row([]);
        // Live (6864 probe2): the row's hero image has no heroid; its colour bar carries the player's colour.
        new MockPanel("Panel", r, "ColorBar").style.backgroundColor = playerColor(x.k);
        new MockPanel("CitadelHeroImage", r, "HeroImage").heroid = graph.rowHeroIds ? x.hero : 0;
        label(r, "ValueLabel", enUS(x.v));
        label(r, "PctLabel", `${Math.round(100 * x.v / sum)}%`);
      }
      label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(sum));
      return;
    }
    const type = gstate.typeOf[gstate.shown.type];
    // graph.drift: once, a hover on column `col` or later (not the last) with button `pick` picked switches the pick to `to`
    // (live 2026-11-23: the last columns of hero 12's damage read hero 86's).
    const d = graph.drift;
    if (d && !d.done && type === d.type && gstate.shown.pick === d.pick && c >= d.col && c < count - 1) { d.done = true; gstate.shown = Object.assign({}, gstate.shown, { pick: d.to }); }
    const p = players[gstate.shown.pick - 1];
    if (!p) return;
    if (type === "Souls by Source") {
      named = mockSources(p, f);
    } else if (type === "Damage Dealt by Type") {
      // gun, headshots, melee and one ability: adds up to the player damage, as live
      const dmg = valueAt(p, f, "pdmg");
      const gun = Math.round(dmg * 0.4), crit = Math.round(dmg * 0.1), melee = Math.round(dmg * 0.1);
      named = [["Gun Damage", gun], ["Gun Damage - Crit", crit], ["Melee", melee], ["Singularity", dmg - gun - crit - melee]];
    } else if (type === "Damage from Players") {
      // one nameless row per enemy hero (live: hero images only), then the total
      const taken = mockTaken(p, f);
      const parts = [Math.round(taken * 0.5), Math.round(taken * 0.3)];
      parts.push(taken - parts[0] - parts[1]);
      for (const x of parts.filter((x) => x > 0)) {
        const r = row([]);
        new MockPanel("CitadelHeroImage", r, "HeroImage").heroid = 0;
        label(r, "ValueLabel", enUS(x));
        label(r, "PctLabel", `${Math.round(100 * x / taken)}%`);
      }
      label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(taken));
      return;
    } else if (type === "Healing by Type") {
      const heal = valueAt(p, f, "heal");
      named = [["Melee Lifesteal", Math.round(heal * 0.6)], ["Restorative Shot", heal - Math.round(heal * 0.6)]];
    } else if (type === "Damage Breakdown") {
      named = [["Troopers", Math.round(valueAt(p, f, "pdmg") * 1.5)], ["Enemy Players", valueAt(p, f, "pdmg")], ["Objectives", valueAt(p, f, "odmg")]];
    }
    named = named.filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]);
    const sum = named.reduce((s, [, x]) => s + x, 0);
    for (const [name, x] of named) {
      const r = row(["LabelRow"]);
      new MockPanel("Panel", r, "ColorBar");
      label(r, "ValueName", name);
      label(r, "ValueLabel", enUS(x));
      label(r, "PctLabel", `(${Math.round(100 * x / sum)}%)`);
    }
    label(row(["LabelRow", "TotalRow"]), "ValueLabel", enUS(sum));
  };
  const showTip = (col) => {
    const cols = graphCanvas ? graphCanvas.children : [];
    const c = cols.indexOf(col);
    if (c < 0) return;
    if (!tip) { tip = new MockPanel("CitadelTooltipGraphPlayerNetWorth", dash, "PostGameGraphTooltip"); tip.classes.add("TooltipContainer"); }
    tip.visible = true;
    tip.classes.add("TooltipVisible");
    tipLog.shows++;
    for (const kid of tip.children.slice()) kid.DeleteAsync();
    if (graph.timeline && !(gstate.shown.type === 0 && gstate.shown.team)) { timelineTip(c, cols.length); return; }
    const f = (c + 1) / cols.length;
    const t = Math.round(f * graph.duration);
    // graph.values(f) -> [team 1, team 2] souls at fraction f (default: straight lines to the totals).
    const [a, b] = graph.values ? graph.values(f) : [Math.round(graph.souls[0] * f), Math.round(graph.souls[1] * f)];
    const label = (text) => { new MockPanel("Label", tip, "").__text = text; };
    label(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    // graph.tipNames = [team 2 row, team 1 row] (default the stock team names).
    const [n2, n1] = graph.tipNames || ["Archmother", "Hidden King"];
    for (const [name, v] of [[n2, b], [n1, a]]) {
      label(name);
      label(enUS(v));
      label(`(${Math.round(100 * v / (a + b))}%)`);
    }
    label(enUS(a + b));
  };
  // Lane Stats (graph type 12): picking a player shows that player's lane (three lanes, by button);
  // graph.lanes[lane] = [[team 1 tier 1 falls, team 2 tier 1 falls], [tier 2], [barracks]] in seconds, -1 = stands.
  // The stock page is viewer-relative (seen 2026-11-13, client 6861): graph.left = the team number on the left
  // (default 1; 2 = team 2 left, the labels mirror with it). graph.sides = what tells the script which side
  // that is: "lane" (default; hero images in #LeftPlayers / #RightPlayers), "button" (only the PlayerButton<n>
  // heroids under #TeamCtnLeft / #TeamCtnRight) or "none" (no hero ids anywhere).
  let shownMatch = null;
  const showSides = (graphs, n, li) => {
    const left = graph.left || 1;
    const sides = graph.sides || "lane";
    for (const id of ["LeftPlayers", "RightPlayers"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    const lp = new MockPanel("Panel", graphs, "LeftPlayers");
    const rp = new MockPanel("Panel", graphs, "RightPlayers");
    if (!shownMatch || sides !== "lane") return;
    [[lp, left - 1], [rp, 2 - left]].forEach(([ctn, t]) => {
      for (const k of [li % 3, li % 3 + 3]) {
        const snippet = new MockPanel("Panel", ctn, "");
        const image = new MockPanel("CitadelHeroImage", snippet, "HeroImage");
        image.heroid = shownMatch.teams[t][k].hero;
      }
    });
  };
  // "button": the stock graph buttons sit under #TeamCtnLeft / #TeamCtnRight with their hero ids, from the fill on.
  const showButtons = (graphs, m) => {
    if ((graph.sides || "lane") !== "button") return;
    for (const id of ["TeamCtnLeft", "TeamCtnRight"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    const cl = new MockPanel("Panel", graphs, "TeamCtnLeft");
    const cr = new MockPanel("Panel", graphs, "TeamCtnRight");
    m.teams.flat().forEach((p, k) => {
      const team = Math.floor(k / m.teams[0].length) + 1;
      const wrap = new MockPanel("Panel", team === (graph.left || 1) ? cl : cr, "");
      const button = new MockPanel("Button", wrap, `PlayerButton${k + 1}`);
      new MockPanel("CitadelHeroImage", button, "HeroImage").heroid = p.hero;
      // The player's colour swatch (live 6864: #PlayerColor with an inline background-color, as the tooltip's #ColorBar).
      new MockPanel("Panel", button, "PlayerColor").style.backgroundColor = playerColor(k);
    });
  };
  const showLane = (graphs, n) => {
    const li = (Number(n) - 1) % graph.lanes.length;
    const lane = graph.lanes[li];
    const mmss = (t) => (t < 0 ? "-" : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
    for (const id of ["LaneStatTier1", "LaneStatTier2", "LaneStatBarracks", "LaneStatKills", "LaneStatNetWorth"]) {
      const old = graphs.FindChildTraverse(id);
      if (old) old.DeleteAsync();
    }
    showSides(graphs, n, li);
    const [lt, rt] = graph.left === 2 ? [1, 0] : [0, 1];
    ["LaneStatTier1", "LaneStatTier2", "LaneStatBarracks"].forEach((id, i) => {
      const panel = new MockPanel("Panel", graphs, id);
      for (const text of [mmss(lane[i][lt]), id, mmss(lane[i][rt])]) { const l = new MockPanel("Label", panel, ""); l.text = text; }
    });
    for (const id of ["LaneStatKills", "LaneStatNetWorth"]) { const l = new MockPanel("Label", new MockPanel("Panel", graphs, id), ""); l.text = `${id} ${n}`; }
  };
  // A frame boundary while the scan runs: the tooltip must not be drawn (user report 2026-10-25).
  let scanning = false;
  const frameCheck = () => {
    gstate.frame();
    const has = (prefix) => harness.logs.some((l) => l.startsWith(prefix));
    // The scan, then the stat timeline, hover the graph; neither may draw the tooltip.
    scanning = has("[DPS] board shown") && (!has("[DPS] scan done") || (has("[DPS] timeline: ") && !has("[DPS] timeline done")));
    if (scanning && tipDrawn()) tipLog.opaqueFrames++;
  };
  // What the player sees: the inline opacity if one was written, else the stock classes.
  const tipDrawn = () => !!tip && tip.visible && (tip.style.opacity !== undefined && tip.style.opacity !== null && String(tip.style.opacity) !== ""
    ? String(tip.style.opacity) !== "0" : tip.classes.has("TooltipVisible"));
  let graphCanvas = null;
  if (graph) {
    graphCanvas = new MockPanel("Panel", page.FindChildTraverse("Graphs"), "Graph");
    for (let i = 0; i < 40; i++) new MockPanel("Panel", graphCanvas, "");
  }
  if (graph && graph.timeline) {
    // The type dropdown (live 6864 order and ids unless graph.typeIds renames them: label -> id) and its
    // section headers (no id). SetSelected switches the shown graph graph.lag frames later (0: at once).
    const graphs = page.FindChildTraverse("Graphs");
    const dd = new MockPanel("DropDown", graphs, "TypeDropDown");
    const ids = Object.assign({ "Souls Collected": 0, "Souls per Minute": 3, Kills: 1, Deaths: 2, Healing: 6, "Lane Stats": 12,
      "Souls by Source": 4, "Damage Breakdown": 5, "Damage Dealt by Type": 7, "Healing by Type": 8, "Damage to Players": 10,
      "Damage from Players": 11 }, graph.typeIds || {});
    for (const [label, id] of [["General", null]].concat(Object.entries(ids))) new MockPanel("Label", dd, id === null ? "" : `type_${id}`).__text = label;
    dd.SetSelected = function (id) { this.selected = this.FindChildTraverse(id); gstate.change({ type: Number(String(id).replace("type_", "")) }); };
    gstate.typeOf = Object.fromEntries(Object.entries(ids).map(([label, id]) => [id, label]));
  }
  // The stock rows, cloned once by C++ and reused for the next match.
  const fill = (m) => {
    shownMatch = m;
    if (graph) showButtons(page.FindChildTraverse("Graphs"), m);
    page.__dialog = { match_id: m.id, match_minutes: m.minutes, match_seconds: String(m.seconds).padStart(2, "0") };
    if (!scoreboard.children.length) {
      // Stock CSS (6819): .ScoreboardScrollContainer { overflow: scroll squish; transform: translateY(80px); }
      const inner = new MockPanel("Panel", scoreboard, "");
      inner.classes.add("ScoreboardScrollContainer");
      new MockPanel("Panel", inner, "MatchInfoContainer");
      for (const t of [1, 2]) {
        const team = new MockPanel("Panel", inner, `Team${t}`);
        new MockPanel("Panel", team, "TeamTableHeader");
        const players = new MockPanel("Panel", team, "TeamPlayers");
        for (let k = 0; k < 7; k++) {
          const row = new MockPanel("Panel", players, "");
          // Stock: the first row child is .CommendContainer with #CommendPlayerButton.
          const commend = new MockPanel("Panel", row, "");
          commend.classes.add("CommendContainer");
          new MockPanel("Button", commend, "CommendPlayerButton");
          new MockPanel("Panel", commend, "LocalPlayerIdentifier"); // stock caret on your own card
          new MockPanel("Panel", row, "StatCells");
          const main = new MockPanel("Panel", row, "PlayerInfo");
          if (k === 6) { row.classes.add("TotalsRow"); continue; }
          new MockPanel("Label", new MockPanel("CitadelUserName", main, "PlayerName"), "");
          const items = new MockPanel("Panel", main, "ItemsContainer");
          new MockPanel("Button", main, "CopyBuildButton"); // stock "Create Build", the row's last child
          for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items, "");
        }
      }
    }
    for (const t of [1, 2]) {
      const team = scoreboard.FindChildTraverse(`Team${t}`);
      if (m.win === t) team.classes.add("IsWinningTeam");
      else team.classes.delete("IsWinningTeam");
      const rows = team.FindChildTraverse("TeamPlayers").children;
      const players = m.teams[t - 1];
      players.forEach((p, k) => {
        rows[k].__dialog = Object.assign({ hero_id: p.hero }, Object.fromEntries(PG_STATS.map((key) => [key, p[key]])));
        const name = rows[k].FindChildTraverse("PlayerName");
        name.accountid = p.account;
        // p.items: the final items' names, in the stock icon order (the item tooltip mock shows them).
        rows[k].FindChildTraverse("ItemsContainer").children.forEach((icon, i) => {
          icon.__itemName = (p.items || [])[i] || "";
          if (icon.__itemName) icon.classes.add("isWeapon"); else icon.classes.delete("isWeapon"); // stock: an empty slot has no category
          if (!icon.FindChild("modIconContainer")) new MockPanel("Panel", icon, "modIconContainer"); // stock: its children overlap
        });
        name.children[0].__text = `Persona ${p.account}`;
      });
      rows[6].__dialog = Object.assign({ hero_id: 0 }, Object.fromEntries(PG_STATS.map((key) => [key, players.reduce((s, p) => s + p[key], 0)])));
    }
  };
  const fire = (name, ...args) => { for (const entry of bus.slice()) if (entry.name === name) entry.fn(...args); };
  const pageEvent = (name, ...args) => { for (const fn of ((page.__handlers || {})[name] || []).slice()) fn(...args); };
  // The carousel focuses the picked screen, then the page gets the screen index (live: 3 = Scoreboard).
  const selectScreen = (id) => {
    for (const screen of PG_SCREENS) page.FindChildTraverse(screen).classes[screen === id ? "add" : "delete"]("Focused");
    pageEvent("CitadelPostGameSelectScreenIndex", PG_SCREENS.indexOf(id) + 1);
  };
  const boardHost = () => page.FindChildTraverse("ScoreboardScreen").FindChild("NSHost");
  const shown = () => harness.logs.filter((line) => line.startsWith("[DPS] board shown")).length;
  const columns = () => findAll(scoreboard, "Panel").filter((p) => p.valid && (p.classes.has("NSColumnTeam1") || p.classes.has("NSColumnTeam2")));
  return { harness, page, scoreboard, bus, fill, fire, selectScreen, boardHost, shown, columns, tipLog, itemTip, web: dash.__web,
    tip: () => tip, tipDrawn, copy,
    // The player's own mouse on graph column c, and leaving it: the stock column events.
    userHover: (c) => showTip(graphCanvas.children[c]),
    userLeave: () => { if (tip) tip.classes.delete("TooltipVisible"); },
    boot: () => runIn(page, [["pg_loader.js", script("pg_loader.js")]]),
    reload: () => runIn(boardHost(), [["pg_damage_icons.js", script("pg_damage_icons.js")], ["pg_item_icons.js", script("pg_item_icons.js")], ["pg_board.js", script("pg_board.js")]]),
    dash,
    advance: (ms) => harness.scheduler.runFor(ms, 1e6),
    text: (id) => boardHost().FindChildTraverse(id).__text };
}

check("board: the scan reads the lead with a totals row a few souls off, and the tooltip is never drawn while it runs", () => {
  const m = pgMatch(121685912);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  // Live (demo 121685912): the graph's last column was 1 soul under the Sapphire totals row.
  const w = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls: [totals[0], totals[1] - 1] } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "scan finished");
  const series = w.harness.logs.filter((l) => l.startsWith("[DPS] data series + "));
  assert.ok(series.length >= 30, `lead points: ${series.length}`);
  assert.ok(w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn"), "lead graph shown");
  assert.ok(w.tipLog.shows > 0, "the scan hovered the graph");
  assert.equal(w.tipLog.opaqueFrames, 0, "tooltip drawn during the scan");
  // How it failed (user report 2026-10-29): the board wrote the tooltip's inline opacity ("1" on the Graphs
  // screen), which beats the stock .TooltipContainer opacity 0, so the contents stayed drawn after the mouse
  // left the graph; and the scan's synthetic hover was never closed. The board must never write it.
  const opacityWrites = () => (w.tip().__styleWrites || []).filter((x) => x.property === "opacity");
  deq(opacityWrites(), [], "no inline opacity on the stock tooltip");
  assert.ok(!w.tipDrawn(), "nothing drawn after the scan");
  // The Graphs screen without a hover shows nothing; a hover shows it, leaving the graph hides it.
  w.selectScreen("GraphsScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "Graphs screen, no hover: no tooltip");
  w.userHover(12);
  w.advance(1500);
  assert.ok(w.tipDrawn(), "hovering a column shows it (the board leaves the stock alone)");
  w.userLeave();
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "leaving the graph hides it");
  // A hover left open when the carousel moves (user report 2026-10-26) is hidden off the Graphs screen.
  w.userHover(30);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "hidden over the scoreboard");
  w.selectScreen("GraphsScreen");
  w.advance(1500);
  assert.ok(!w.tipDrawn(), "and not back without a hover");
  w.userHover(5);
  w.advance(1500);
  assert.ok(w.tipDrawn(), "a new hover still shows it");
  deq(opacityWrites(), [], "still no inline opacity");
});

check("board: the Play Again flame is put back even when the board cannot load", () => {
  const w = boardWorld();
  const fx = w.page.FindChildTraverse("PlayButtonFX");
  assert.ok(fx, "the page has #PlayButtonFX");
  const movies = [];
  fx.SetMovie = (src) => movies.push(src);
  fx.Play = () => movies.push("play");
  const load = MockPanel.prototype.BLoadLayout;
  MockPanel.prototype.BLoadLayout = () => false; // the board layout fails to load
  try {
    w.boot();
    w.advance(1000);
  } finally {
    MockPanel.prototype.BLoadLayout = load;
  }
  deq(movies, ["file://{resources}/videos/pick_screen/play_btn_grn_flame.webm", "play"], "the flame plays");
});

check("board: builds when the match loads, again for the next match on the reused rows, never twice for one", () => {
  const w = boardWorld();
  w.boot();
  w.advance(2000);
  // No rows yet: the indeterminate LOADING MATCH bar.
  assert.ok(w.boardHost().BHasClass("NSBusy") && w.boardHost().FindChildTraverse("NSProgress").BHasClass("NSIndeterminate"), "loading bar");
  assert.equal(w.shown(), 0);
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(300);
  assert.equal(w.shown(), 1, "built within 0.3 s of the match event");
  assert.equal(w.text("NSMatch"), `MATCH ${a.id}`);
  assert.equal(w.columns().length, 12);
  // Exact values through the bound label (stock rows show "21k").
  const first = w.columns()[0].FindChildrenWithClassTraverse("NSCellValue")[0];
  assert.equal(first.__text, enUS(a.teams[0][0].net_worth));
  // Live 2026-10-25 (user): items in the 3rd and 4th icon rows could not be hovered. The stock scroll
  // container is drawn translateY(80px) below its box, and the scoreboard's box (fit to the untranslated
  // rows) ends 80 px above the drawn rows, so hover never reaches their bottom 80 px. The rows must be laid
  // out where they are drawn, at the same height as before (stock margin 49 + 80 + 1 measured = 130).
  const shift = String(w.scoreboard.children[0].style.transform || "") === "none" ? 0 : 80;
  assert.equal(shift, 0, "the stock scroll container is not translated");
  assert.equal(parseInt(w.scoreboard.style.marginTop, 10) + shift, 129, "the rows stay at the same height");
  w.advance(5000);
  assert.equal(w.shown(), 1, "one build per match");
  // The next match on the same rows (C++ reuses them).
  const b = pgMatch(121880956, { swap: true, win: 2 });
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(300);
  assert.equal(w.shown(), 2);
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`);
  assert.equal(w.columns().length, 12, "the old match's columns are gone");
  // A load that brings no event is still found by the safety check within its second.
  const c = pgMatch(121999999);
  w.fill(c);
  w.advance(1100);
  assert.equal(w.shown(), 3, "found without an event");
  assert.equal(w.text("NSMatch"), `MATCH ${c.id}`);
});

check("board: the next game in the same lobby waits for its own graph; the last game's graph is never drawn", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  // Another game: other souls (thousands apart, as real games are) and another length.
  b.teams[0].forEach((p, k) => { p.net_worth += 2500 + 300 * k; });
  b.minutes = 26;
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const graph = { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]] };
  const w = boardWorld({ graph });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  const eventTimes = (from) => w.harness.logs.slice(from).filter((l) => l.startsWith("[DPS] data events + "))
    .map((l) => JSON.parse(l.slice("[DPS] data events + ".length)).t);
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(30000);
  assert.equal(done().length, 1);
  assert.match(done()[0], /: [1-9]\d* lead points, .* [1-9]\d* objectives$/, "game 1 read");
  // Game 2: its rows, but the Graphs data is still game 1's for a few seconds.
  const from = w.harness.logs.length;
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(4000);
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`, "the rows are game 2's");
  assert.equal(done().length, 1, "no scan settled on game 1's graph");
  assert.ok(w.harness.logs.some((l) => l.includes("the graph is not this match's yet")), "it waits");
  graph.duration = b.minutes * 60 + b.seconds;
  graph.souls = sum(b);
  graph.lanes = [[[400, 900], [-1, -1], [-1, -1]]];
  w.advance(30000);
  assert.equal(done().length, 2, "read once game 2's graph is there");
  assert.match(done()[1], /: [1-9]\d* lead points, .* [1-9]\d* objectives$/, "game 2's lead and objectives");
  const times = eventTimes(from);
  assert.ok(times.includes(400) && times.includes(900) && !times.includes(300), `game 2's objectives only (${times})`);
  assert.ok(w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn"), "lead graph shown");
});

check("board: a graph that never becomes this match's gives no lead, no objectives and no souls by source", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  b.teams[0].forEach((p, k) => { p.net_worth += 2500 + 300 * k; });
  // The same length as game 1: the stale graph's last column sits at game 2's end time.
  b.minutes = a.minutes;
  b.seconds = a.seconds;
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const w = boardWorld({ graph: { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]] } });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(30000);
  assert.equal(done().length, 1);
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(120000);
  assert.equal(done().length, 2, "the retries ran out and the scan settled");
  assert.match(done()[1], /: 0 lead points, 0 souls, 0 lanes, 0 objectives$/, `nothing of game 1 is shown for game 2: ${done()[1]}`);
  assert.ok(w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoSouls"), "no souls by source at all drops the row");
  // While a scan runs the row stays (souls arrive at its end): the build puts it back.
  const before = done().length;
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  assert.equal(done().length, before, "the next scan is still running");
  assert.ok(!w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoSouls"), "the row is back while the next scan runs");
});

check("board: a scan cut short by the next match does not block the graph retry (fix 1)", () => {
  const a = pgMatch(121917141);
  const b = pgMatch(121880956, { swap: true, win: 2 });
  const sum = (m) => m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  let stall = true; // the tooltip shows the wrong totals: game 1's first scan step waits for a frame
  const graph = { duration: a.minutes * 60 + a.seconds, souls: sum(a), lanes: [[[300, -1], [-1, -1], [-1, -1]]],
    values: (f) => (stall ? [1, 1] : [Math.round(graph.souls[0] * f), Math.round(graph.souls[1] * f)]) };
  const w = boardWorld({ graph });
  const done = () => w.harness.logs.filter((l) => l.startsWith("[DPS] scan done"));
  w.boot();
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  assert.equal(done().length, 0, "game 1's scan is still running");
  // Game 2 opens while the Graphs page has no columns yet: its scan finds none and waits to retry.
  const canvas = w.page.FindChildTraverse("Graph");
  const kids = canvas.children.slice();
  canvas.children.length = 0;
  w.fill(b);
  w.fire("CitadelMatchDetailsUpdated", b.id);
  w.advance(500);
  canvas.children.push(...kids);
  stall = false;
  graph.duration = b.minutes * 60 + b.seconds;
  graph.souls = sum(b);
  w.advance(30000);
  assert.equal(done().length, 1, "the retry ran once the columns came: game 2's scan settled");
});

check("board: the scan only steps through the graph buttons that exist, and a tied end shows no lead pill (fixes 3, 9)", () => {
  const steps = (m) => {
    const souls = m.teams.map((t) => t.reduce((s, p) => s + p.net_worth, 0));
    const w = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls, lanes: [[[300, -1], [-1, -1], [-1, -1]]] } });
    w.boot();
    w.fill(m);
    // A smaller game: the stock page has only as many player rows as players.
    for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(m.teams[t - 1].length, 6 - m.teams[t - 1].length);
    w.fire("CitadelMatchDetailsUpdated", m.id);
    w.advance(60000);
    const line = w.harness.logs.find((l) => /scan: \d+ steps/.test(l));
    assert.ok(line, "the scan ran");
    return { n: Number(/scan: (\d+) steps/.exec(line)[1]), w };
  };
  const full = pgMatch(121917141);
  const small = pgMatch(121917141);
  small.teams = small.teams.map((t) => t.slice(0, 3));
  const nFull = steps(full).n;
  const nSmall = steps(small).n;
  assert.ok(nFull - nSmall >= 12, `6 players take fewer steps than 12 (${nSmall} against ${nFull})`);
  const pill = (w) => w.boardHost().FindChildTraverse("NSGraphEnd");
  assert.equal(pill(steps(full).w).classes.has("NSOff"), false, "a lead shows the pill");
  const tied = pgMatch(121917141);
  tied.teams[1].forEach((p, k) => { p.net_worth = tied.teams[0][k].net_worth; });
  tied.teams[1][5].net_worth += 30; // 30 souls apart at the end (the pairing needs a difference): it prints +0.0K
  const even = steps(tied);
  assert.equal(pill(even.w).classes.has("NSOff"), true, "a tied end hides the pill");
});

check("board: tied totals (Street Brawl 136872372: all 8 players end on 22,400) read in one scan, no retry loop; an unnamed lead is drawn only when flat", () => {
  const run = ({ swing, tipNames }) => {
    const m = pgMatch(136872372);
    m.minutes = 7;
    m.seconds = 26;
    m.teams = m.teams.map((t) => t.slice(0, 4));
    m.teams.forEach((t) => t.forEach((p) => { p.net_worth = 22400; }));
    const end = 4 * 22400;
    // swing: team 1 leads by up to 3,000 mid-game; the end is tied either way.
    const values = (f) => {
      const lead = swing ? Math.round(3000 * Math.sin(Math.PI * f)) : 0;
      return [Math.round(end * f) + lead, Math.round(end * f)];
    };
    const w = boardWorld({ graph: { duration: 446, souls: [end, end], values, tipNames, lanes: [[[-1, -1], [-1, -1], [-1, -1]]] } });
    w.boot();
    w.fill(m);
    for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(4, 2);
    w.fire("CitadelMatchDetailsUpdated", m.id);
    w.advance(60000);
    const logs = w.harness.logs;
    const done = logs.filter((l) => l.startsWith("[DPS] scan done"));
    assert.equal(logs.filter((l) => /scan: \d+ steps/.test(l)).length, 1, `one scan, no retries: ${logs.filter((l) => l.includes("again on the next check")).join(" / ")}`);
    assert.equal(done.length, 1, "the scan settled");
    const series = logs.filter((l) => l.startsWith("[DPS] data series + ")).map((l) => JSON.parse(l.slice("[DPS] data series + ".length)));
    const graphOn = w.boardHost().FindChildTraverse("NSGraph").BHasClass("NSOn");
    const align = [1, 2].map((t) => String(w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").style.horizontalAlign));
    const columns = [];
    const walk = (p) => { if (p.classes && p.classes.has("NSColumn")) columns.push(p); for (const k of p.children || []) walk(k); };
    walk(w.scoreboard);
    const totalHidden = w.boardHost().FindChildTraverse("NSLabels").BHasClass("NSNoTotal") && columns.length === 8 && columns.every((c) => c.classes.has("NSNoTotal"));
    return { done: done[0], series, logs, graphOn, align, totalHidden };
  };
  const flat = run({ swing: false, tipNames: ["Team B", "Team A"] });
  assert.match(flat.done, /: 40 lead points/, flat.done);
  assert.ok(flat.series.every((p) => p.a === p.b), "a flat lead");
  assert.equal(flat.graphOn, true, "the graph stays with a lead of 0 everywhere (user 2026-11-14)");
  assert.ok(flat.totalHidden, "every player on 22,400: the total souls row and label are dropped");
  // Dropped by its slot, not its stat: row 1 may show SOULS / MIN (a saved row), which says as little (review 2026-11-23).
  assert.ok(/\.NSColumn\.NSNoTotal \.NSSlot0\s*[,{]/.test(boardCss()) && !/NSNoTotal \.NSCell_souls/.test(boardCss()), "the row-1 cell is hidden by slot");
  assert.deepEqual(flat.align, ["right", "left"], "4 columns a side hug the label column");
  const named = run({ swing: true });
  assert.match(named.done, /: 40 lead points/, named.done);
  assert.ok(named.series.some((p) => p.a - p.b > 1000) && named.series.every((p) => p.a >= p.b), "the stock team names name the rows: team 1 leads");
  assert.equal(named.graphOn, true, "a real lead is drawn");
  const unnamed = run({ swing: true, tipNames: ["Team B", "Team A"] });
  assert.match(unnamed.done, /: 0 lead points/, unnamed.done);
  assert.ok(unnamed.logs.some((l) => l.includes("the lead is not drawn")), "says why");
});

check("board: cheap while hidden, little while shown; a reopen without events, an early event and a screen pick are found", () => {
  const w = boardWorld({ visible: false });
  w.boot();
  // The match event can come before the page shows (live: event +0.5 s, page found +1.1 s).
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  w.advance(600);
  assert.equal(w.shown(), 0, "nothing built while hidden");
  w.page.AddClass("PageVisible");
  w.advance(300);
  assert.equal(w.shown(), 1, "built within 0.3 s of the page showing after an event");
  w.advance(10000);
  w.advance(8000); // an item read that found nothing (this world has no items) is read again up to 5 times, 1 s apart: let those pass
  // Shown and built, nothing changing.
  reset(w);
  let stop = counted(w.harness);
  w.advance(10000);
  const shownOps = per(stop(), 10);
  console.log(`   board shown ${weighted(shownOps)} us/s, ${total(shownOps)} calls/s ${JSON.stringify(shownOps)}`);
  assert.equal((shownOps.textWrites || 0) + (shownOps.styleWrites || 0) + (shownOps.classWrites || 0), 0, "no writes while nothing changes");
  assert.ok(total(shownOps) <= BUDGET_BOARD.calls, `board shown: ${total(shownOps)} calls/s`);
  assert.ok(weighted(shownOps) <= BUDGET_BOARD.us, `board shown: ${weighted(shownOps)} us/s`);
  // The entrance never hides a board that is on screen (user 2026-10-26: "you can see the contents pop
  // first, then it hidden and reveal"). Built off screen, the board waits hidden (frame without NSIntro,
  // columns without NSIn, the stock items transparent); picking the Scoreboard screen plays the entrance at
  // once, at any phase of the safety check. Leaving it resets the entrance only once the carousel has moved
  // it away (1 s), and a quick return keeps it shown.
  const frame = w.boardHost().FindChildTraverse("NSFrame");
  const boardCols = w.columns();
  const items = boardCols.map((c) => c.GetParent().FindChild("ItemsContainer"));
  const hiddenNow = () => !frame.BHasClass("NSIntro") && boardCols.every((c) => !c.BHasClass("NSIn")) && items.every((p) => String(p.style.opacity) === "0");
  const shownNow = () => frame.BHasClass("NSIntro") && boardCols.every((c) => c.BHasClass("NSIn")) && items.every((p) => String(p.style.opacity) === "1");
  assert.equal(boardCols.length, 12, "12 columns");
  assert.ok(hiddenNow(), "built with no screen focused: the board waits hidden");
  let flashes = 0;
  let shownAt = -1;
  const scoreboardFocused = () => w.page.FindChildTraverse("ScoreboardScreen").BHasClass("Focused");
  for (const p of [frame, ...boardCols]) {
    const removeClass = p.RemoveClass;
    p.RemoveClass = function (cls) { if ((cls === "NSIntro" || cls === "NSIn") && this.BHasClass(cls) && scoreboardFocused()) flashes++; return removeClass.call(this, cls); };
    const addClass = p.AddClass;
    p.AddClass = function (cls) { if (p === frame && cls === "NSIntro" && shownAt < 0) shownAt = w.harness.now; return addClass.call(this, cls); };
  }
  for (const phase of [0, 350, 700]) {
    w.selectScreen("Team1Screen");
    w.advance(3000 + phase);
    assert.ok(hiddenNow(), `off screen for 3 s: reset to hidden (phase ${phase})`);
    shownAt = -1;
    const pickedAt = w.harness.now;
    w.selectScreen("ScoreboardScreen");
    w.advance(1500);
    assert.ok(shownAt >= 0 && shownAt - pickedAt <= 200, `entrance played ${shownAt - pickedAt} ms after the pick (phase ${phase})`);
    assert.ok(shownNow(), "board shown after the entrance");
  }
  w.selectScreen("Team1Screen");
  w.advance(500);
  assert.ok(shownNow(), "still shown while the carousel moves it away");
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.ok(shownNow(), "a quick return keeps the board shown");
  assert.equal(flashes, 0, "nothing on the focused Scoreboard screen was hidden after it showed");
  // Hidden: one cheap visibility check per second. Live (pak10 1c5ff983, 2026-10-25) reopening a match
  // this session had already loaded brought no CitadelMatchDetailsUpdated, and picking the Scoreboard
  // screen then woke nothing: a board that slept while hidden showed the previous match.
  w.page.RemoveClass("PageVisible");
  w.advance(6000);
  reset(w);
  stop = counted(w.harness);
  w.advance(10000);
  const hiddenOps = per(stop(), 10);
  console.log(`   board hidden ${weighted(hiddenOps)} us/s, ${total(hiddenOps)} calls/s ${JSON.stringify(hiddenOps)}`);
  assert.equal((hiddenOps.textWrites || 0) + (hiddenOps.styleWrites || 0) + (hiddenOps.classWrites || 0), 0, "no writes while hidden");
  assert.ok(weighted(hiddenOps) <= BUDGET_BOARD.hiddenUs, `board hidden: ${weighted(hiddenOps)} us/s`);
  results.board = { shown: shownOps, shownUs: weighted(shownOps), shownCalls: total(shownOps), hidden: hiddenOps, hiddenUs: weighted(hiddenOps) };
  // A cached match reopened: the rows change and the page shows, with no event at all.
  const b = pgMatch(121880956, { swap: true });
  w.fill(b);
  w.page.AddClass("PageVisible");
  w.advance(1100);
  assert.equal(w.shown(), 2, "the reopened match is built within a second of the page showing");
  assert.equal(w.text("NSMatch"), `MATCH ${b.id}`);
  // And the next match's event still acts at once.
  const c = pgMatch(121999999);
  w.fill(c);
  w.fire("CitadelMatchDetailsUpdated", c.id);
  w.advance(300);
  assert.equal(w.shown(), 3, "built within 0.3 s of the match event");
});

check("board: a layout reload keeps one loop and one match listener", () => {
  const w = boardWorld();
  w.boot();
  w.reload();
  assert.equal(w.bus.filter((entry) => entry.name === "CitadelMatchDetailsUpdated").length, 1, "one match listener");
  const a = pgMatch(121917141);
  w.fill(a);
  w.fire("CitadelMatchDetailsUpdated", a.id);
  // Settled: the scans and the one-off asks to the save page (the rows, then each player's item purchases) are done.
  w.advance(40000);
  assert.equal(w.shown(), 1, "one build");
  reset(w);
  const stop = counted(w.harness);
  w.advance(10000);
  const ops = per(stop(), 10);
  assert.ok((ops.schedules || 0) <= 1.1, `one 1 s loop: ${ops.schedules} schedules/s`);
});

const present = (w, m) => { w.fill(m); w.fire("CitadelMatchDetailsUpdated", m.id); w.advance(300); };
const noBoardErrors = (w) => !w.harness.logs.some((line) => /tick failed/i.test(line));

check("board: the header shows the stock game mode on its own line over the match id, also when it binds late; an unbound label shows the id alone", () => {
  // User 2026-11-14: Standard / Ranked was not shown (the board hides the stock .MatchMode label).
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const modes = () => w.page.FindChildTraverse("ScoreboardScreen").Children().filter((k) => k.BHasClass("MatchMode"));
  const m = pgMatch(121917141);
  present(w, m);
  assert.equal(w.text("NSMatch"), "MATCH 121917141", "unbound {s:match_mode}: the id alone");
  assert.equal(w.text("NSMode"), "", "and no mode line");
  for (const k of modes()) bindAll(k, "{s:match_mode}");
  w.page.__dialog.match_mode = "Ranked";
  w.advance(4000);
  // The mode on its own line over the id (one line was cut with an ellipsis, user 2026-11-23).
  deq([w.text("NSMode"), w.text("NSMatch")], ["RANKED", "MATCH 121917141"], "a late bind is picked up");
  const n = pgMatch(121880956, { swap: true, win: 2 });
  present(w, n);
  w.page.__dialog.match_mode = "Standard";
  w.advance(4000);
  deq([w.text("NSMode"), w.text("NSMatch")], ["STANDARD", "MATCH 121880956"], "the next match shows its own mode");
});

check("board: the soul lead is one smooth line over a soft area on a canvas, coloured by who leads, with objective dots on the line, both peaks and the final lead", () => {
  // User 2026-10-26: "reimagine the graph and don't make this bars".
  // How it could fail: bars come back; the line misses a scanned point or swings past it between points
  // (an overshoot invents a lead nobody had); a lead change is drawn in one colour or leaves a gap at zero;
  // a point is NaN or off the canvas; a dot, peak or final-lead label sits away from the line or names the
  // wrong side; the captions miss the header's team names or keep stale ones; the reveal never finishes.
  const m = pgMatch(121685912);
  const T = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  // Team 1 ahead for the first half (peak +12.5K), team 2 for the second (peak -12.5K); the totals decide the end.
  // A two-column fight spike at 30-33 % tests that the line does not swing past the points around it.
  const bump = (f) => Math.round(6250 * Math.sin(2 * Math.PI * f)) + (f > 0.29 && f < 0.335 ? 2500 : 0);
  const duration = m.minutes * 60 + m.seconds;
  const lanes = [[[300, 520], [700, -1], [-1, -1]], [[410, 600], [800, 1200], [-1, 1300]], [[350, -1], [-1, -1], [-1, -1]]];
  const w = boardWorld({ graph: { duration, souls: T, values: (f) => [Math.round(T[0] * f) + bump(f), Math.round(T[1] * f) - bump(f)], lanes } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const host = w.boardHost();
  const canvas = host.FindChildTraverse("NSGraphCanvas");
  assert.ok(canvas && canvas.paneltype === "UICanvas", "drawn on a UICanvas");
  const geoLine = w.harness.logs.find((l) => l.startsWith("[DPS] graph: chart ")) || "";
  const geo = /chart (\d+)x(\d+), zero (\d+), half (\d+), scale (\d+)/.exec(geoLine);
  assert.ok(geo, `geometry logged: ${geoLine}`);
  const [W, H, Z, HALF, SCALE] = geo.slice(1).map(Number);
  const logged = (kind) => w.harness.logs.filter((l) => l.startsWith(`[DPS] data ${kind} + `)).map((l) => JSON.parse(l.slice(`[DPS] data ${kind} + `.length)));
  const lead = logged("series").map((p) => ({ x: p.t / duration * W, y: Z - (p.a - p.b) / SCALE * HALF, l: p.a - p.b }));
  assert.ok(lead.length >= 30 && lead.some((p) => p.l > 0) && lead.some((p) => p.l < 0), "the test lead changes sides");
  const draws = canvas.__draws || [];
  for (const d of draws) {
    assert.equal(d.pts.length, d.n * 2, "nPoints matches the array");
    assert.ok(d.pts.every(Number.isFinite), "finite points");
    for (let i = 0; i < d.pts.length; i += 2) assert.ok(d.pts[i] >= -0.5 && d.pts[i] <= 1600.5 && d.pts[i + 1] >= -0.5 && d.pts[i + 1] <= H + 0.5, `on the canvas: ${d.pts[i]},${d.pts[i + 1]}`);
    assert.match(String(d.color), /^#[0-9A-F]{8}$/i, "colours are #RRGGBBAA");
  }
  const team = (color) => { const n = parseInt(color.slice(1, 7), 16); return ((n >> 16) & 255) > (n & 255) ? 1 : 2; };
  // The area is drawn as zig-zags (every point pair shares its x); the line is the thin opaque polyline.
  const zigzag = (d) => { for (let i = 0; i + 2 < d.pts.length; i += 4) if (d.pts[i] !== d.pts[i + 2]) return false; return d.n >= 4; };
  // Amber (team 1 ahead) stays above zero, blue below; the runs meet at zero.
  const lines = draws.filter((d) => d.thickness <= 4 && /FF$/i.test(d.color) && d.n > 2 && !zigzag(d));
  assert.ok(lines.some((d) => team(d.color) === 1) && lines.some((d) => team(d.color) === 2), "both colours");
  for (const d of lines) for (let i = 1; i < d.pts.length; i += 2) assert.ok(team(d.color) === 1 ? d.pts[i] <= Z + 0.6 : d.pts[i] >= Z - 0.6, "a run stays on its side of zero");
  assert.ok(lines.some((d) => Math.abs(d.pts[1] - Z) < 0.6 && d.pts[0] > 1) && lines.some((d) => Math.abs(d.pts[d.pts.length - 1] - Z) < 0.6 && d.pts[d.pts.length - 2] < W - 1), "the runs meet at zero where the lead changes sides");
  const all = [];
  for (const d of lines) for (let i = 0; i < d.pts.length; i += 2) all.push([d.pts[i], d.pts[i + 1]]);
  all.sort((p, q) => p[0] - q[0]);
  const yAt = (x) => {
    const k = all.findIndex((p) => p[0] >= x);
    if (k <= 0) return all[Math.max(0, k)][1];
    const [x0, y0] = all[k - 1];
    const [x1, y1] = all[k];
    return x1 === x0 ? y1 : y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  };
  for (const p of lead) assert.ok(Math.abs(yAt(p.x) - p.y) <= 1.5, `through (${p.x.toFixed(1)}, ${p.y.toFixed(1)}): ${yAt(p.x).toFixed(1)}`);
  const knots = [{ x: 0, y: Z }].concat(lead);
  for (let i = 1; i < knots.length; i++) {
    const lo = Math.min(knots[i - 1].y, knots[i].y) - 0.6;
    const hi = Math.max(knots[i - 1].y, knots[i].y) + 0.6;
    for (const [x, y] of all) if (x > knots[i - 1].x + 0.01 && x < knots[i].x - 0.01) assert.ok(y >= lo && y <= hi, `no swing past the points between ${i - 1} and ${i} (${y.toFixed(1)} outside ${lo.toFixed(1)}..${hi.toFixed(1)})`);
  }
  // The soft area under the line, in both colours.
  const fills = draws.filter(zigzag);
  assert.ok(fills.some((d) => team(d.color) === 1) && fills.some((d) => team(d.color) === 2), "the area under the line in both colours");
  // Objective dots sit on the line in the colour of the team that took the objective.
  const events = logged("events");
  assert.ok(events.length >= 8, `objectives read: ${events.length}`);
  const px = (p, key) => parseFloat(String(p.style[key] || "0"));
  const dots = findAll(host, "Panel").filter((p) => p.valid && p.classes.has("NSGraphObj"));
  assert.equal(dots.length, events.length, "one dot per objective");
  events.forEach((e, i) => {
    const dot = dots[i];
    const cx = px(dot, "marginLeft") + 5;
    const cy = px(dot, "marginTop") + 5;
    assert.ok(Math.abs(cx - e.t / duration * W) <= 1.5 && Math.abs(cy - yAt(cx)) <= 2, `objective ${i} on the line`);
    assert.ok(dot.classes.has(e.killer === 2 ? "NSObjTeam2" : "NSObjTeam1"), `objective ${i} in the taker's colour`);
  });
  // Peaks and the final lead.
  const text = (p) => String(p.__text ?? p.text ?? "");
  const best = (sign) => lead.reduce((b, p) => (sign * p.l > sign * b.l ? p : b), { l: 0 });
  for (const [sign, side] of [[1, 1], [-1, 2]]) {
    const peak = host.FindChildTraverse(`NSGraphPeak${side}`);
    assert.ok(peak && peak.classes.has("NSOn"), `team ${side} peak shown`);
    assert.ok(text(peak).includes(`+${(Math.abs(best(sign).l) / 1000).toFixed(1)}K`), `team ${side} peak value: ${text(peak)}`);
  }
  const last = lead[lead.length - 1];
  const end = host.FindChildTraverse("NSGraphEnd");
  assert.equal(text(end), `+${(Math.abs(last.l) / 1000).toFixed(1)}K`, "the final lead");
  assert.ok(end.classes.has(last.l < 0 ? "NSEndTeam2" : "NSEndTeam1"), "in the leader's colour");
  // Placed in the board root's layer from the graph's window position (placeEndTag; the harness has no layout): level with the line's end.
  assert.match(read("panorama/scripts/detailed_postgame/pg_board.js"), /board\.endY = pillY;[^]*marginTop: `\$\{\(\(d\.y - r\.y\) \/ s \+ \(\(board\.endY \|\| 11\) - 11\) \* k\)/, "level with the line's end");
  // The souls axis (user 2026-12-10, like the stock Graphs screen): plain souls at the guides, full and half scale each way and 0.
  const axisText = host.FindChildTraverse("NSGraphAxis").Children().map(text);
  const num = (t) => Number(t.replace(/K$/, "")) * 1000;
  assert.ok(axisText.length === 5 && axisText[2] === "0" && axisText[0] === axisText[4] && axisText[1] === axisText[3], `the axis: ${axisText}`);
  assert.ok(axisText.slice(0, 2).every((t) => /^\d+(\.\d)?K$/.test(t)) && num(axisText[0]) === 2 * num(axisText[1]) && num(axisText[0]) >= Math.abs(last.l), `souls in K (user: "in k like 20k"), the full scale on top: ${axisText}`);
  // Captions name the header's teams.
  assert.ok(text(host.FindChildTraverse("NSGraphTop")).includes("HIDDEN KING") && text(host.FindChildTraverse("NSGraphBottom")).includes("ARCHMOTHER"), "captions from the header");
  // No match cards here: a forged Observer HUD handoff (OHM1 on ClientUI_FireOutput) changes nothing.
  w.fire("ClientUI_FireOutput", `OHM1:${JSON.stringify({ a: m.teams[0].map((p) => Number(p.account)), b: m.teams[1].map((p) => Number(p.account)), t: [["Night Owls", "NOW", ""], ["Brass Saints", "BRS", ""]], r: ["", ""], w: 0, id: "", at: 7000 })}`);
  w.advance(500);
  assert.ok(text(host.FindChildTraverse("NSGraphTop")).includes("HIDDEN KING") && text(host.FindChildTraverse("NSGraphBottom")).includes("ARCHMOTHER"), "captions keep the stock names");
  // The reveal finishes.
  assert.equal(String(host.FindChildTraverse("NSGraphDraw").style.clip), "none", "fully revealed: no clip");
  // How it failed live (2026-10-29, 1600x900): 1 px strokes are 0.83 screen px at UI scale 0.83 and drop out
  // by sub-pixel position (the 5:00 guide and most objective drop lines were missing). Nothing under 2 px.
  const painted = host.FindChildTraverse("NSGraphCanvas").__draws || [];
  assert.ok(painted.length >= 10, `strokes painted: ${painted.length}`);
  const thin = painted.filter((d) => d.thickness < 2);
  deq(thin.map((d) => `${d.thickness}px ${d.color}`), [], "every canvas stroke is at least 2 px");
  // The drop lines (user 2026-10-29: the canvas part and the part below the paper did not match): none on the
  // canvas; one panel per objective from 7 px under its dot to 4 px into its icon, centred on the dot.
  deq(painted.filter((d) => d.color === "#FFEFD722").map((d) => d.pts), [], "no drop line on the canvas");
  const stems = host.FindChildTraverse("NSGraphStems").children.filter((c) => c.valid);
  const icons = host.FindChildTraverse("NSGraphEvents").children.filter((c) => c.valid);
  const objDots = host.FindChildTraverse("NSGraphMarks").children.filter((c) => c.valid && c.classes.has("NSGraphObj"));
  assert.ok(icons.length >= 5 && stems.length === icons.length && objDots.length === icons.length, `stems ${stems.length}, icons ${icons.length}, dots ${objDots.length}`);
  for (const d of objDots) {
    const cx = px(d, "marginLeft") + 5;
    const cy = px(d, "marginTop") + 5;
    const stem = stems.find((st) => Math.abs(px(st, "marginLeft") + 1 - cx) < 0.6);
    assert.ok(stem, `a stem under the dot at x ${cx}`);
    assert.ok(Math.abs(px(stem, "marginTop") - (cy + 7)) < 0.6, `stem starts under its dot: ${px(stem, "marginTop")} vs ${cy + 7}`);
    assert.ok(Math.abs(px(stem, "marginTop") + px(stem, "height") - 134) < 0.6, "stem ends 4 px into the icon");
  }
  assert.ok(noBoardErrors(w));
});

check("board: a Street Brawl game then a 6v6 shows all 12 players when the old totals row is reused as a player row", () => {
  // User 2026-11-14: after a 4v4 Street Brawl a ranked 6v6 showed 5 columns a side. The 4v4 totals row
  // (hidden by the board) came back as player row 5, still hidden by the board's inline style.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const brawl = pgMatch(136872372);
  brawl.teams = brawl.teams.map((t) => t.slice(0, 4));
  w.fill(brawl);
  const players = (t) => w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers");
  for (const t of [1, 2]) players(t).children.splice(4, 2); // 4 players + totals
  w.fire("CitadelMatchDetailsUpdated", brawl.id);
  w.advance(30000);
  assert.equal(w.columns().length, 8, "the 4v4 board");
  // C++ reuses the 5 rows for the 6v6: the old totals row becomes player 5, two rows are added.
  const playerRow = (parent) => {
    const row = new MockPanel("Panel", parent, "");
    const commend = new MockPanel("Panel", row, "");
    commend.classes.add("CommendContainer");
    new MockPanel("Button", commend, "CommendPlayerButton");
    new MockPanel("Panel", row, "StatCells");
    const main = new MockPanel("Panel", row, "PlayerInfo");
    return { row, main };
  };
  for (const t of [1, 2]) {
    const old = players(t).children[4];
    old.classes.delete("TotalsRow");
    const main = old.FindChildTraverse("PlayerInfo");
    new MockPanel("Label", new MockPanel("CitadelUserName", main, "PlayerName"), "");
    const items = new MockPanel("Panel", main, "ItemsContainer");
    for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items, "");
    const sixth = playerRow(players(t));
    new MockPanel("Label", new MockPanel("CitadelUserName", sixth.main, "PlayerName"), "");
    const items6 = new MockPanel("Panel", sixth.main, "ItemsContainer");
    for (let i = 0; i < 9; i++) new MockPanel("CitadelModIcon", items6, "");
    playerRow(players(t)).row.classes.add("TotalsRow");
  }
  const ranked = pgMatch(132833001);
  w.fill(ranked);
  w.fire("CitadelMatchDetailsUpdated", ranked.id);
  w.advance(30000);
  assert.equal(w.columns().length, 12, "12 columns");
  for (const t of [1, 2]) {
    const rows = players(t).children;
    const shown = rows.filter((r) => !r.classes.has("TotalsRow") && String(r.style.visibility) !== "collapse");
    assert.equal(shown.length, 6, `team ${t}: 6 player rows drawn (${rows.map((r) => String(r.style.visibility)).join(",")})`);
    assert.equal(String(rows.find((r) => r.classes.has("TotalsRow")).style.visibility), "collapse", "the new totals row is hidden");
  }
  assert.ok(noBoardErrors(w));
});

check("board: the stock commend button stays in its row, floats over the card and shows only while the card is hovered", () => {
  // User 2026-11-14: the board hid the row's .CommendContainer with the other stock row children.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const row = rows[0];
  const box = row.children.find((k) => k.classes.has("CommendContainer"));
  const button = box.FindChildTraverse("CommendPlayerButton");
  assert.equal(box.GetParent(), row, "never reparented");
  assert.notEqual(String(box.style.visibility), "collapse", "the container is not hidden");
  assert.equal(String(box.style.margin), "0px 0px -56px 0px", "it takes no room in the column");
  assert.equal(String(button.style.opacity), "0", "hidden until the card is hovered");
  assert.equal(String(button.style.horizontalAlign), "left", "commend at the portrait's top left (user 2026-11-23)");
  assert.equal(String(box.FindChildTraverse("LocalPlayerIdentifier").style.visibility), "collapse", "no stock local-player caret on the card");
  // The stock Create Build button: in its own parent, moved before the board's column, top right, hidden until hovered.
  const build = row.FindChildTraverse("CopyBuildButton");
  const main = row.FindChildTraverse("ItemsContainer").GetParent();
  assert.equal(build.GetParent(), main, "Create Build never reparented");
  const column = main.children.find((k) => k.classes.has("NSColumnTeam1"));
  assert.equal(main.children.indexOf(build), main.children.indexOf(column) - 1, "just before the column, over the portrait");
  deq([String(build.style.visibility), String(build.style.horizontalAlign), String(build.style.margin), String(build.style.opacity)],
    ["visible", "right", "4px 4px -32px 0px", "0"], "top right, no room taken, hidden until hovered");
  // Symmetric with commend: the same 28 px round button, 4 px in from its corner (user 2026-11-23).
  deq([build.style.width, build.style.height, button.style.width, button.style.height, button.style.margin, String(button.style.horizontalAlign)],
    ["28px", "28px", "28px", "28px", "4px 0px 0px 4px", "left"], "same size, mirrored inset");
  assert.equal(typeof row.events.onmouseover, "function", "the card listens for the mouse");
  let reads = 0;
  row.BHasHoverStyle = function () { reads++; return !!this.hovered; };
  row.hovered = true;
  row.events.onmouseover();
  w.advance(300);
  assert.equal(String(button.style.opacity), "1", "shown while the card is hovered");
  assert.equal(String(build.style.opacity), "1", "Create Build shown with it");
  rows[1].hovered = true;
  row.hovered = false;
  rows[1].BHasHoverStyle = function () { return !!this.hovered; };
  rows[1].events.onmouseover();
  const other = rows[1].children.find((k) => k.classes.has("CommendContainer")).FindChildTraverse("CommendPlayerButton");
  deq([String(button.style.opacity), String(other.style.opacity)], ["0", "1"], "the mouse moved to the next card");
  rows[1].hovered = false;
  w.advance(300);
  assert.equal(String(other.style.opacity), "0", "hidden once the mouse left");
  assert.equal(String(build.style.opacity), "0", "Create Build hidden on the other card");
  const after = reads;
  w.advance(5000);
  assert.equal(reads, after, "nothing is polled once the mouse left");
  assert.ok(noBoardErrors(w));
});

check("board: a hovered item is drawn over its neighbours and the next players' items; it drops back when the mouse leaves", () => {
  // Live (client 6819, 2026-10-26): the stock :hover scales an item 1.5x; later siblings (the next item, the
  // next wrapped row, the next player's column) drew over it. ItemsContainer gets onmouseover/onmouseout when
  // any of its items is hovered, BHasHoverStyle names the item and an inline z-index lifts it.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  w.selectScreen("ScoreboardScreen"); // the board unhovers items when its screen is not the focused one
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const items = rows[0].FindChildTraverse("ItemsContainer");
  const icons = items.children;
  const z = (p) => String(p.style.zIndex ?? "");
  const chain = [];
  for (let p = items; p && p !== w.scoreboard; p = p.GetParent()) chain.push(p);
  assert.equal(typeof items.events.onmouseover, "function", "the items listen for the mouse");
  icons[2].hovered = true;
  items.hovered = true;
  items.events.onmouseover();
  w.advance(100);
  assert.equal(z(icons[2]), "1", "the hovered item is above the other items");
  assert.ok(icons.every((p, i) => i === 2 || z(p) !== "1"), "only that item");
  for (const p of chain) assert.equal(z(p), "1", `${p.id || p.paneltype} is above its siblings (the next players' items)`);
  icons[2].hovered = false;
  icons[4].hovered = true;
  w.advance(100);
  deq([z(icons[4]), z(icons[2])], ["1", "0"], "the mouse moved to another item of the same player");
  let reads = 0;
  for (const icon of icons) icon.BHasHoverStyle = function () { reads++; return !!this.hovered; };
  icons[4].hovered = false;
  items.hovered = false;
  items.events.onmouseout();
  w.advance(100);
  assert.ok(icons.every((p) => z(p) !== "1") && chain.every((p) => z(p) === "0"), "all back down");
  const after = reads;
  w.advance(5000);
  assert.equal(reads, after, "nothing is polled once the mouse left");
  assert.ok(noBoardErrors(w));
});

check("board: an item read that finds the stock icons empty (data not there yet) is read again, bounded, and fills; a slot with an item class and no tooltip name still shows", () => {
  const slotLogs = (w) => w.harness.logs.filter((l) => /^\[DPS\] slots: \d+ items/.test(l));
  const first = (w) => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer").children;
  // The stock rows come empty for good: 1 read + 5 retries, then it stops (no polling loop).
  const empty = boardWorld();
  empty.boot();
  empty.advance(1000);
  present(empty, pgMatch(121685912));
  empty.advance(60000);
  const reads = slotLogs(empty).length;
  assert.ok(reads >= 2 && reads <= 6, `bounded retries, ${reads} reads`);
  empty.advance(30000);
  assert.equal(slotLogs(empty).length, reads, "no more reads once the retries are spent");
  assert.ok(empty.harness.logs.some((l) => /slots: item read was empty or incomplete; reading again \(1\/5\)/.test(l)), "retry logged");
  assert.ok(noBoardErrors(empty));
  // The stock data lands after the first read: the next retry fills the slots.
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  for (let i = 0; i < 80 && !slotLogs(w).length; i++) w.advance(500);
  assert.match(slotLogs(w)[0], /slots: 0 items/, "first read: the stock rows are empty");
  const icons = first(w).slice(); // the board reorders the live list
  const named = ["Restorative Shot", "Healbane", "Close Quarters"];
  named.forEach((name, i) => { icons[i].__itemName = name; icons[i].classes.add("isWeapon"); });
  icons[5].classes.add("isWeapon"); // an item class but no name in the tooltip
  w.advance(2500);
  assert.match(slotLogs(w)[1], /slots: 3 items, 105 empty/, slotLogs(w).join(" / "));
  const shown = (icon) => icon.FindChild("modIconContainer").style.opacity;
  assert.ok([0, 1, 2, 5].every((i) => shown(icons[i]) === "1"), "named items and the item-class slot show");
  assert.ok([3, 4, 6].every((i) => shown(icons[i]) === "0"), "empty slots are blank cells");
  const n = slotLogs(w).length;
  w.advance(20000);
  assert.ok(slotLogs(w).length <= n + 5, "still bounded while a slot stays unnamed");
  assert.ok(noBoardErrors(w));
});

check("board: the stock item tooltip is closed the stock way (onmouseout, TooltipVisible off) when the page hides, the screen changes or the board stops with the mouse on an item", () => {
  const scenario = (name, leave) => {
    const w = boardWorld();
    w.boot();
    w.advance(1000);
    present(w, pgMatch(121685912));
    w.advance(3000);
    w.selectScreen("ScoreboardScreen");
    const items = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
    const icons = items.children;
    const outs = [];
    const hover = w.itemTip.hover;
    w.itemTip.hover = (icon, event) => { if (event === "onmouseout") outs.push(icon); hover(icon, event); };
    icons[2].hovered = true;
    items.hovered = true;
    items.events.onmouseover();
    w.advance(100);
    assert.equal(String(icons[2].style.zIndex), "1", `${name}: hovered`);
    // The stock tooltip is up (the native hover shows it).
    const tip = w.itemTip.layer().FindChild("CitadelModDetailsTooltip") || new MockPanel("Panel", w.itemTip.layer(), "CitadelModDetailsTooltip");
    tip.classes.add("TooltipVisible");
    leave(w);
    w.advance(1100); // the mouse never leaves in the mock: no onmouseout comes by itself
    assert.ok(outs.includes(icons[2]), `${name}: onmouseout dispatched on the hovered item`);
    assert.ok(!tip.classes.has("TooltipVisible"), `${name}: the tooltip is hidden`);
    assert.notEqual(String(icons[2].style.zIndex), "1", `${name}: the lift is dropped`);
    assert.ok(noBoardErrors(w), name);
  };
  scenario("page hidden", (w) => w.page.RemoveClass("PageVisible"));
  scenario("screen change", (w) => w.selectScreen("GraphsScreen"));
  scenario("stopped", (w) => w.boardHost().NSStop());
});

// A world whose first item read came back with 3 named items and one item-class slot with no name (a bad read: another is pending).
function badReadWorld() {
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  const logs = () => w.harness.logs.filter((l) => /^\[DPS\] slots: \d+ items/.test(l));
  for (let i = 0; i < 80 && !logs().length; i++) w.advance(500);
  const icons = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer").children.slice();
  ["Restorative Shot", "Healbane", "Close Quarters"].forEach((name, i) => { icons[i].__itemName = name; icons[i].classes.add("isWeapon"); });
  icons[5].classes.add("isWeapon");
  const n = logs().length;
  for (let i = 0; i < 60 && logs().length === n; i++) w.advance(100);
  assert.equal(logs().length, n + 1, "the bad read is in");
  return { w, icons, logs };
}

check("board: a match event while a retry read is pending never strands slot cells: a teardown mid-read still restores every icon, and the tooltip layer comes back", () => {
  const { w, icons } = badReadWorld();
  assert.ok(icons.some((icon) => icon.FindChild("NSSlotCell")), "blank cells are painted after the bad read");
  w.fire("CitadelMatchDetailsUpdated", 121685912); // the forced retry starts at once (the read is in flight)
  const layer = w.itemTip.layer();
  assert.equal(layer.style.opacity, "0", "the retry hides the tooltip layer while it reads");
  w.boardHost().NSStop(); // teardown before the read is done
  assert.equal(layer.style.opacity, "1", "stop brings the tooltip layer back");
  w.advance(2000);
  assert.equal(layer.style.opacity, "1", "and nothing hides it again");
  for (const icon of icons) {
    assert.equal(icon.FindChild("modIconContainer").style.opacity, "1", "icon art restored");
    const cell = icon.FindChild("NSSlotCell");
    assert.ok(!cell || !cell.IsValid || !cell.IsValid() || cell.deleted, "no slot cell left on the stock icon");
  }
  assert.ok(noBoardErrors(w));
});

check("board: the tooltip layer's delayed restore belongs to its own read: a newer read cancels an older restore", () => {
  const { w, logs } = badReadWorld();
  const layer = w.itemTip.layer();
  const writes = [];
  let current = layer.style.opacity;
  Object.defineProperty(layer.style, "opacity", { get: () => current, set: (x) => { current = x; writes.push([w.harness.now, x]); }, configurable: true });
  w.advance(100);
  const before = logs().length;
  w.fire("CitadelMatchDetailsUpdated", 121685912); // the next read starts inside the old read's 0.5 s restore window
  w.advance(3000);
  assert.ok(logs().length > before, "the forced read ran");
  assert.ok(writes.some(([, x]) => x === "0"), "the layer was hidden");
  let hiddenAt = -1;
  for (const [t, x] of writes) {
    if (x === "0") hiddenAt = t;
    else assert.ok(t >= hiddenAt + 500, `a restore came inside the newest read's 0.5 s tail: ${JSON.stringify(writes)}`);
  }
  w.advance(1000);
  w.boardHost().NSStop();
  assert.equal(layer.style.opacity, "1", "restored in the end");
});

check("board: a normal item mouseout leaves the shared tooltip alone (the next icon's mouseover may have opened it); only abnormal exits close it", () => {
  const w = boardWorld();
  w.boot();
  w.advance(1000);
  present(w, pgMatch(121685912));
  w.advance(3000);
  w.selectScreen("ScoreboardScreen");
  const rows = w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children;
  const a = rows[0].FindChildTraverse("ItemsContainer");
  const b = rows[1].FindChildTraverse("ItemsContainer");
  const outs = [];
  const hover = w.itemTip.hover;
  w.itemTip.hover = (icon, event) => { if (event === "onmouseout") outs.push(icon); hover(icon, event); };
  const tip = w.itemTip.layer().FindChild("CitadelModDetailsTooltip") || new MockPanel("Panel", w.itemTip.layer(), "CitadelModDetailsTooltip");
  a.children[1].hovered = true;
  a.hovered = true;
  a.events.onmouseover();
  w.advance(100);
  // The mouse sweeps to the next grid: its mouseover opens the tooltip, then the old grid's mouseout comes.
  tip.classes.add("TooltipVisible");
  a.children[1].hovered = false;
  a.hovered = false;
  a.events.onmouseout();
  w.advance(100);
  assert.equal(outs.length, 0, "no extra onmouseout from the board on a normal mouseout");
  assert.ok(tip.classes.has("TooltipVisible"), "the new tooltip stays");
  b.children[0].hovered = true;
  b.hovered = true;
  b.events.onmouseover();
  w.advance(100);
  w.page.RemoveClass("PageVisible");
  w.advance(1100);
  assert.ok(!tip.classes.has("TooltipVisible"), "closed when the page hides");
  assert.equal(outs.length, 1, "one onmouseout, on the hovered icon");
});

// ---------------------------------------------------------------- MATCH REPLAY page (pg_replay.js)
// The replay runs in the same synthetic page as the board: pg_replay.xml loaded into #ReplayScreen of a mock
// CitadelPostGameNew, the real dps/v1 page behind the fake CEF panel (op "mp") and deadlock-api metadata made here.
// Engine facts from the live probe (2026-12-20, build 6913): $.MousePosition gives window px; a left or right drag
// raises DragStart, a middle drag never does; the wheel only scrolls a scroll panel; a key bind on a panel fires
// while it has the key focus (the adapter's SetFocus sets .focused). $.Schedule(0) runs on the next frame (1/60 s
// here, or the loop would spin in place).
// One panel has the key focus at a time, as in the engine (the shared adapter's SetFocus only sets .focused): the
// drawing's RPKeys takes it from the pad and gives it back.
{
  let focusedPanel = null;
  MockPanel.prototype.SetFocus = function () {
    if (focusedPanel && focusedPanel !== this) focusedPanel.focused = false;
    this.focused = true;
    focusedPanel = this;
  };
}
for (const [name, fn] of [["SetDraggable", function (on) { this.draggable = !!on; }],
  ["SetAcceptsFocus", function (on) { this.acceptsFocus = !!on; }],
  ["ScrollParentToMakePanelFit", function () { const p = this.GetParent() && this.GetParent().GetParent(); if (p) p.scrolloffset_y = -3333; }]]) {
  if (typeof MockPanel.prototype[name] !== "function") MockPanel.prototype[name] = fn;
}
// A short match made here: 12 players on circles (one turn per 120 s), slot 1 dead from 100 s to 119 s (killed
// by slot 7 at 99 s), Amber's lane-1 Guardian (objective 1) down at 150 s. Positions are in deadlock-api's
// format (each path its own box, 0..16383).
function replayMeta() {
  const dur = 240, n = dur + 1;
  const players = [], paths = [];
  for (let i = 0; i < 12; i++) {
    const slot = i + 1, team = i < 6 ? 0 : 1;
    const xs = [], ys = [], health = [];
    for (let s = 0; s < n; s++) {
      const a = 2 * Math.PI * s / 120 + i;
      xs.push(-3000 + i * 500 + 1500 * Math.cos(a));
      ys.push((team ? 4000 : -4000) + 1500 * Math.sin(a));
      health.push(slot === 1 && s >= 100 && s < 120 ? 0 : slot === 2 && s >= 50 && s < 60 ? 20 : 100 - (s % 50));
    }
    const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    paths.push({ player_slot: slot, x_min: box[0], x_max: box[1], y_min: box[2], y_max: box[3],
      x_pos: xs.map((x) => Math.round((x - box[0]) / (box[1] - box[0]) * 16383)),
      y_pos: ys.map((y) => Math.round((y - box[2]) / (box[3] - box[2]) * 16383)), health, combat_type: [], move_type: [] });
    players.push({ player_slot: slot, hero_id: [1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14][i], team, account_id: 1000 + slot,
      items: slot === 5 ? REPLAY_SLOT5_ITEMS : [],
      death_details: slot === 1 ? [{ game_time_s: 99, killer_player_slot: 7, death_pos: { x: xs[99], y: ys[99], z: 0 } }] : [] });
  }
  return { match_info: { duration_s: dur, players, objectives: [{ team_objective_id: 1, team: 0, destroyed_time_s: 150 },
    { team_objective_id: 3, team: 1, destroyed_time_s: 0 }], mid_boss: [{ team_killed: 0, team_claimed: 0, destroyed_time_s: 128 }],
  match_paths: { version: 1, interval_s: 1, x_resolution: 16383, y_resolution: 16383, paths } } };
}
// Slot 5 is Abrams (hero 6; RP_TABLES heroes 6 = Siphon Life 4072270083, Shoulder Charge, Infernal Resilience,
// Seismic Impact 509856396): Siphon Life unlocked at 10 s and at level 3 from 40 s (upgrade_info >> 16 = the mask
// (1 << level) - 1; the level-2 row is missing, as real metadata sometimes has), Seismic Impact at 60 s; Cold Front (1976391348, spirit) bought at 20 s and sold at 200 s.
const REPLAY_SLOT5_ITEMS = [
  { game_time_s: 10, item_id: 4072270083, upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 },
  { game_time_s: 40, item_id: 4072270083, upgrade_id: 77, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 7 << 16 },
  { game_time_s: 60, item_id: 509856396, upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 },
  { game_time_s: 20, item_id: 1976391348, upgrade_id: 1, sold_time_s: 200, flags: 0, imbued_ability_id: 0, upgrade_info: 0 }];
// The synthetic match's world position of a slot at s seconds (replayMeta's circles).
function replayWorldPos(slot, s) {
  const i = slot - 1, a = 2 * Math.PI * s / 120 + i;
  return [-3000 + i * 500 + 1500 * Math.cos(a), (i < 6 ? -4000 : 4000) + 1500 * Math.sin(a)];
}
// The synthetic match's rift and team net worth, as the rows of the page's EV3_QUERIES 11..15 (EV3): one rift at the
// east site, spawner at 60 s, warning at 120 s, open at 140 s; Amber captures from 150 s (25 % at 155 s, 75 % at
// 165 s), Sapphire to 30 % and blocked from 165 s; Amber scores at 170 s (1482 souls), the zone goes at 173 s. Net
// worth per 5 s bucket b: Amber 600 + 40 b, Sapphire 500 + 30 b.
const EV3_TICK = 64;
const EV3_GIVEUP = 3.4e38;

function replayDemoEv3(GST, durationSeconds) {
  if (typeof GST !== "number" || !isFinite(GST)) throw new Error("replayDemoEv3: GST must be a number");
  const duration = typeof durationSeconds === "number" ? durationSeconds : 1800;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const f7 = (x) => Math.round(x * 1e7) / 1e7; // float32-like precision as in the real rows

  // 11: game rules, one row per second of the open window
  const q11 = [];
  for (let s = 140; s <= 173; s++) {
    const scored = s >= 170;
    q11.push({
      s,
      p0: f7(clamp01((s - 150) / 20)),
      p1: f7(0.3 * clamp01((s - 155) / 10)),
      c0: s >= 150 && s <= 170 ? 2 : 0,
      c1: s >= 155 && s <= 170 ? 1 : 0,
      b0: 0,
      b1: s >= 165 ? 1 : 0,
      sc: scored ? 2 : -1,
      ts: scored ? GST + 170 : 0,
      tc: s >= 150 ? GST + 150 : GST + 140,
      tg: s >= 150 ? GST + 210 : EV3_GIVEUP,
      tt: 3,
      tb: 34,
      ag: 1482
    });
  }

  // 12: the capture zone entity: create (open), the update that disables it, delete
  const zoneAt = (tick, dt, dis) => ({ tick, e: 3205, dt, cx: 78, cy: 64, cz: 64, vx: 480, vy: 0, vz: 420, dis });
  const q12 = [
    zoneAt(140 * EV3_TICK, "create", false),
    zoneAt(170 * EV3_TICK, "update", true),
    { tick: 173 * EV3_TICK, e: 3205, dt: "delete" }
  ];
  // 13: the spawner (created 60 s, deleted when the zone opens)
  const q13 = [
    { tick: 60 * EV3_TICK, e: 3570, dt: "create" },
    { tick: 140 * EV3_TICK, e: 3570, dt: "delete" }
  ];
  // 14: the HUD announcement
  const q14 = [{ tick: 120 * EV3_TICK }];

  // 15: team net worth per 5 s bucket (tick / 320), summed over a team's six controllers
  const q15 = [];
  const buckets = Math.floor(duration / 5);
  const split = (total, n) => { const a = []; for (let i = 0; i < n; i++) a.push(Math.floor(total / n) + (i < total % n ? 1 : 0)); return a; };
  for (let b = 0; b < buckets; b++) {
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    q15.push({ b, tm: 2, nw: sum(split(600 + 40 * b, 6)), n: 6 });
    q15.push({ b, tm: 3, nw: sum(split(500 + 30 * b, 6)), n: 6 });
    q15.push({ b, tm: 1, nw: 0, n: 4 });
  }
  return [q11, q12, q13, q14, q15];
}
// The synthetic match's zipline nodes, as the rows of the page's query 16 (EV4 ZN): four nodes per lane at the cable's
// points 0, 1/3, 2/3 and the end; lane 1: Amber, Amber, nobody, Sapphire from 0 s, node 2 Amber at 120 s, node 3 at
// 180 s; lanes 4 and 6: Amber, Amber, Sapphire, Sapphire throughout.
const EV4_TICK = 64;
// ZIPS point index and [u, v, z] per lane, then the world position the page sees (rounded): see check-replay-demo-ev4.js
const EV4_POINTS = {
  1: [[0, 0.55664, -0.00149, 1524, 1218, 10784], [64, 0.23988, 0.27687, 1022, -5594, 4798], [128, 0.17144, 0.64378, 946, -7065, -3092], [192, 0.43155, 1.00177, 1472, -1472, -10790]],
  4: [[0, 0.44048, 1.00102, 1472, -1280, -10774], [38, 0.46637, 0.63969, 1030, -723, -3004], [76, 0.52495, 0.36424, 1025, 537, 2919], [114, 0.55952, -0.00149, 1524, 1280, 10784]],
  6: [[0, 0.4494, 1.00177, 1472, -1088, -10790], [65, 0.76623, 0.68184, 903, 5725, -3910], [131, 0.81845, 0.29762, 960, 6848, 4352], [196, 0.56203, -0.00223, 1520, 1334, 10800]]
};
const EV4_FIRST_ENTITY = { 1: 2701, 4: 2721, 6: 2741 }; // ascending along the cable
// m_iTeamNum of each node at the start, per lane; lane 1 changes: [second, node, m_iTeamNum]
const EV4_START = { 1: [2, 2, 0, 3], 4: [2, 2, 3, 3], 6: [2, 2, 3, 3] };
const EV4_CHANGES = [[120, 2, 2], [180, 3, 2]];

function replayDemoEv4(GST) {
  if (typeof GST !== "number" || !isFinite(GST)) throw new Error("replayDemoEv4: GST must be a number");
  const rows = [];
  for (const lane of [1, 4, 6]) {
    EV4_POINTS[lane].forEach((p, k) => rows.push({ tick: 0, e: EV4_FIRST_ENTITY[lane] + k, tm: EV4_START[lane][k], ln: lane, x: p[4] + 0.0, y: p[5] + 0.0, z: p[3] + 0.0 }));
  }
  for (const [sec, node, tm] of EV4_CHANGES) {
    const p = EV4_POINTS[1][node];
    rows.push({ tick: sec * EV4_TICK, e: EV4_FIRST_ENTITY[1] + node, tm, ln: 1, x: p[4] + 0.0, y: p[5] + 0.0, z: p[3] + 0.0 });
  }
  return rows;
}

// The synthetic match's cooldown job (op ev version 5, the page's CD query; all rows in its first result): slot 5's
// Siphon Life 90-104 s, rescaled at 95 s to 90.5-105 s (one window, 90-105 s), and 150-170 s; its ultimate 100-160 s;
// Cold Front (an active item) 30-62 s. Slot 12's Explosive Barrel (2 charges, 7.5 s between them, 28 s each): 2 from
// 60 s, cast at 100 s (1 left, recharging to 128 s) and 110 s (none), 1 back at 128 s (the next to 156 s), 2 at 156 s.
// Classes from the page's own id -> table map. (.tmp/re/cooldowns/replay-demo-cd.js)
function replayCdJob() {
  const GST = 47.671875;
  const d = vm.runInNewContext(/var CD_CLASSES[\s\S]*?var CD_IDS = "[^"]*";/.exec(PAGE_SCRIPTS[PREFS_URL])[0] + "; ({ CD_CLASSES, CD_IDS })");
  const cls = {};
  for (const p of d.CD_IDS.split(",")) { const q = p.split("."); cls[parseInt(q[0], 36)] = d.CD_CLASSES[parseInt(q[1], 36)]; }
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  const rows = [];
  const emit = (e, id, list) => list.forEach(([t, s, x, f]) => rows.push({ c: cls[id], tick: Math.round(t * 64), e, o: (5 << 14) | 105,
    u: hex(id), s: GST + s, x: GST + x, rs: 0, rx: 0, f }));
  emit(3001, 4072270083, [[90, 90, 104, 1], [95, 90.5, 105, 1], [150, 150, 170, 1]]);
  emit(3002, 509856396, [[100, 100, 159, 1], [101, 100.5, 160, 1]]);
  emit(3003, 1976391348, [[30, 30, 62, 1]]);
  const keg = 1235098866;
  for (const [t, n, s, x, rs, rx, f] of [[60, 2, 0, 0, 0, 0, 1], [100, 1, 100, 107.5, 100, 128, 1], [110, 0, 110, 117.5, 100, 128, 1],
    [128, 1, 110, 117.5, 128, 156, 0], [156, 2, 110, 117.5, 128, 156, 0]]) {
    rows.push({ c: cls[keg] || "CCitadel_Ability_ExplosiveBarrel", tick: Math.round(t * 64), e: 3004, o: (5 << 14) | 112, u: hex(keg),
      s: s ? GST + s : 0, x: x ? GST + x : 0, n, rs: rs ? GST + rs : 0, rx: rx ? GST + rx : 0, f });
  }
  rows.sort((a, b) => a.tick - b.tick);
  const job = Array.from({ length: 8 }, (_, i) => (i === 0 ? rows : []));
  job.tr = replayTroopers();
  return job;
}
// The minimap's troopers (CCitadelTrooperMinimap, the page's trooper query: a row every 33 ticks, 192 slots of x, y,
// flags; bit 2 in use, bit 0 Amber; a byte at the square's edge is parked): an Amber trooper (slot 0) walking east
// from byte 60, 100 a byte a sample from 50 s to 80 s; a Sapphire one (slot 1) standing at 150, 150 from 60 s to 70 s;
// slot 2 parked at 110, 2 the whole time (never shown).
function replayTroopers() {
  const out = [];
  for (let tick = 32; tick < 240 * 64; tick += 33) {
    const t = tick / 64, x = new Array(192).fill(0), y = new Array(192).fill(0), f = new Array(192).fill(0);
    if (t >= 50 && t < 80) { x[0] = 60 + Math.floor((tick - 50 * 64) / 33); y[0] = 100; f[0] = 5; }
    if (t >= 60 && t < 70) { x[1] = 150; y[1] = 150; f[1] = 4; }
    x[2] = 110; y[2] = 2; f[2] = 5;
    out.push({ tick, x, y, f });
  }
  return out;
}
// Its demo, as the rows of the page's ten EV_QUERIES: controller of slot s = entity 20 + s, account 1000 + s; pawn =
// entity 100 + s, handle (5 << 14) | (100 + s). Game start (curtime at tick 0) 47.671875 s, no pause.
// Kill: slot 1 by slot 7 at 99.4 s (the metadata says 99), slot 8 assists, 500 souls, first blood, slot 7's first
// ability. Soul bags: slot 2 recovers slot 1's at 120 s; slot 8 steals slot 1's at 125 s. Mid-boss: slot 3 at 128 s;
// rejuvenators: slot 3 at 130 s, slot 9 steals one at 131 s. Guardian (Amber lane 1) by slot 9 at 150 s. Urn: spawns
// at 140 s where slot 2 is at 145 s, gone at 145 s (slot 2 picks it up), Amber delivers it at 200 s (247 each).
// Casts: slot 5's Siphon Life at 90 s. Slot 5's ultimate cooldown 100 s to 160 s. Heights (EV2, half-second buckets):
// everyone at the street (256) for 240 s, slot 3 up at 1500 from 100 s to 140 s.
function replayDemo() {
  const GST = 47.671875;
  const h = (s) => (5 << 14) | (100 + s);
  const tk = (t) => Math.round(t * 64);
  const urn = replayWorldPos(2, 145), back = replayWorldPos(2, 200);
  const cell = (x) => Math.floor((x + 32768) / 512);
  const urnRow = { e: 900, tm: 4, cx: cell(urn[0]), cy: cell(urn[1]), vx: urn[0] + 32768 - cell(urn[0]) * 512, vy: urn[1] + 32768 - cell(urn[1]) * 512 };
  const rows = [
    [{ tick: tk(99.4), v: 101, a: 107, s: [108], ab: 3133377790, g: 500, fb: true }],
    [{ tick: tk(120), p: h(2), o: h(1), g: 300 }, { tick: tk(125), p: h(8), o: h(1), g: 450 }],
    [{ tick: tk(130), p: h(3), ty: 4, ut: 2, kt: 2 }, { tick: tk(131), p: h(9), ty: 4, ut: 3, kt: 2 }],
    [{ tick: tk(128), tm: 4, mk: null, c: 8, k: 103, g: 0 }, { tick: tk(150), tm: 2, mk: 1, c: 5, k: 109, g: 1375 }],
    [Object.assign({ tick: tk(140), dt: "create" }, urnRow), { tick: tk(145), e: 900, dt: "delete" }],
    // 5: slot 2's pawn (102) carries the urn from its pickup at 145 s to 200 s, where it stands on a return point
    [{ tick: 0, e: 1927, c: -1, x: back[0], y: back[1] }, { tick: tk(145), e: 102, c: 1, x: urn[0], y: urn[1] },
      { tick: tk(200), e: 102, c: 0, x: back[0], y: back[1] }],
    [{ tick: tk(90), p: h(5), c: h(5), n: "citadel_ability_bull_heal" }],
    Array.from({ length: 12 }, (_, i) => ({ e: 21 + i, acc: 1001 + i, hp: h(i + 1) })),
    [{ tick: tk(100), e: 25, s: GST + 100, en: GST + 160 }],
    [{ tick: 0, pa: false, pt: 0, gst: GST }],
    Array.from({ length: 12 * 480 }, (_, i) => {
      const s = 1 + Math.floor(i / 480), b = i % 480;
      return { e: 100 + s, b, z: s === 3 && b >= 200 && b < 280 ? 1500 : 256 };
    }),
    ...replayDemoEv3(GST, 240),
    replayDemoEv4(GST)
  ];
  rows.pt = replayDemoPaths();
  return rows;
}
// The synthetic demo's paths, as the rows of the version 7 job's query 10 (EV7_PT): every 8th tick of every alive
// pawn (100 + slot) on replayMeta's circles, x y in 4 units and z in 8, slot 3 up at 1504 from 100 s to 140 s (Z's
// 1500 on the grid), slot 1 dead from its kill at 99.4 s to 120 s. Between the metadata's seconds slot 6 sidesteps
// 400 units east from 20.25 s to 20.75 s, and slot 4 teleports 3000 units east at 30.5 s and back at 40 s.
const RP_DODGE = 400, RP_TELEPORT = 3000;
function replayDemoPaths() {
  const out = [];
  for (let slot = 1; slot <= 12; slot++) {
    for (let t = 0; t <= 240 * 8; t++) {
      const s = t / 8;
      if (slot === 1 && s >= 99.4 && s < 120) continue;
      const [x, y] = replayWorldPos(slot, s);
      const dx = slot === 6 && s >= 20.25 && s < 20.75 ? RP_DODGE : slot === 4 && s >= 30.5 && s < 40 ? RP_TELEPORT : 0;
      out.push({ t, e: 100 + slot, x: Math.round((x + dx) / 4), y: Math.round(y / 4), z: Math.round((slot === 3 && s >= 100 && s < 140 ? 1500 : 256) / 8) });
    }
  }
  return out;
}
// The status job (op st) of the synthetic match: pawn 100 + slot. Slot 2 stunned 30-33 s with no ability (a blind row 30 s
// carries no stun flag), slot 3 cubed 50-56 s by slot 4 and stunned 52-54 s inside it, slot 5 hit by Mo & Krill's Combo
// (slot 8) 80-82.4 s, slot 6 silenced 100-103 s by slot 7, slot 7 asleep 120-125 s with ability movement 121-123 s,
// slot 1 stunned 98 s to its death at 99.4 s (the pre-death pattern: dropped) and a non-hero pawn (never shown).
function replayStJob() {
  const tk = (t) => Math.round(t * 64);
  const h = (s) => (5 << 14) | (100 + s);
  return [
    [{ tick: tk(10), e: 999, s: 1 }, { tick: tk(12), e: 999, s: 0 }, { tick: tk(30), e: 102, s: 1 }, { tick: tk(33), e: 102, s: 0 },
      { tick: tk(50), e: 103, s: 8 }, { tick: tk(52), e: 103, s: 9 }, { tick: tk(54), e: 103, s: 8 }, { tick: tk(56), e: 103, s: 0 },
      { tick: tk(80), e: 105, s: 1 }, { tick: tk(82.4), e: 105, s: 0 }, { tick: tk(98), e: 101, s: 1 }, { tick: tk(99.4), e: 101, s: 0 },
      { tick: tk(100), e: 106, s: 2 }, { tick: tk(103), e: 106, s: 0 }, { tick: tk(120), e: 107, s: 4 }, { tick: tk(121), e: 107, s: 20 },
      { tick: tk(123), e: 107, s: 4 }, { tick: tk(125), e: 107, s: 0 }],
    [{ tick: tk(30), v: h(2), a: h(9), ab: 1235098866, si: 16 }, { tick: tk(80), v: h(5), a: h(8), ab: 1917840730, si: 33 },
      { tick: tk(100), v: h(6), a: h(7), ab: 1074714947, si: 8 }],
    [{ tick: tk(50), p: h(4), c: h(4), n: "viscous_restorative_goo" }]
  ];
}
// The SP2 status job: every state the page now emits, one victim each, in the same synthetic match (pawn 100 + slot; slots 1
// to 6 Amber, 7 to 12 Sapphire). Mask words are the state flags (1 stun, 2 silence, 4 sleep, 8 cube, 16 move, 32 curse,
// 64 root, 128 hex, 256 chained, 512 Eternal Night, 1024 dragged, 2048 pulled down, 4096 fear). Slot 2: Eternal Night
// (an ultimate) 30-38 s with a stun by a plain ability 32-34 s; slot 3: the cube 50-56 s over Eternal Night 48-58 s;
// slot 4: sleep by Sleep Dagger (game-changing) 70-73 s with a plain stun 71-72 s; slot 5: a plain silence 90-95 s with a
// plain stun 92-94 s; slot 6: Apollo's curse (and the silence that goes with it) 100-102 s; slot 7 root 110-112 s (Grasping
// Hands); slot 8 hex 120-122 s; slot 9 chained 130-133 s (named by Chain Gang's cast only); slot 10 dragged 140-141.5 s
// (Luggage Cart); slot 11 pulled down 150-152 s and slot 12 feared 160-162.5 s (casts only); then the ESTIMATED ones from
// notify rows with flag 16: Sand Blast on slot 1 at 170 s (2.5 s), Crow Familiar on slot 2 at 175 s (5 s), Tail Whack on
// slot 3 at 185 s (2 s), Serrated Knives on slot 4 at 190 s (5 s).
const ST2_IDS = { night: 1168182161, ground: 3561817145, sleep: 2948410412, barrel: 1235098866, apollo: 494112189, hands: 2001589780,
  hex: 2142213586, cart: 1719512318, sand: 1914797280, crow: 2048438176, tail: 3117047651, knives: 2460791803 };
function replaySt2Job() {
  const tk = (t) => Math.round(t * 64);
  const h = (s) => (5 << 14) | (100 + s);
  const S = (t, slot, s) => ({ tick: tk(t), e: 100 + slot, s });
  const N = (t, v, a, ab, si) => ({ tick: tk(t), v: h(v), a: h(a), ab, si });
  const C = (t, slot, name) => ({ tick: tk(t), p: h(slot), c: h(slot), n: name });
  return [
    [S(30, 2, 512), S(32, 2, 513), S(34, 2, 512), S(38, 2, 0), S(48, 3, 512), S(50, 3, 520), S(56, 3, 512), S(58, 3, 0),
      S(70, 4, 4), S(71, 4, 5), S(72, 4, 4), S(73, 4, 0), S(90, 5, 2), S(92, 5, 3), S(94, 5, 2), S(95, 5, 0), S(100, 6, 34), S(102, 6, 0),
      S(110, 7, 64), S(112, 7, 0), S(120, 8, 128), S(122, 8, 0), S(130, 9, 256), S(133, 9, 0), S(140, 10, 1024), S(141.5, 10, 0),
      S(150, 11, 2048), S(152, 11, 0), S(160, 12, 4096), S(162.5, 12, 0)],
    [N(30, 2, 9, ST2_IDS.night, null), N(32, 2, 8, ST2_IDS.ground, 1), N(48, 3, 10, ST2_IDS.night, null), N(70, 4, 10, ST2_IDS.sleep, 4),
      N(71, 4, 11, ST2_IDS.ground, 1), N(90, 5, 7, ST2_IDS.barrel, 8), N(92, 5, 8, ST2_IDS.ground, 1), N(100, 6, 7, ST2_IDS.apollo, 24),
      N(110, 7, 3, ST2_IDS.hands, 32), N(120, 8, 2, ST2_IDS.hex, 16), N(140, 10, 1, ST2_IDS.cart, 32),
      N(170, 1, 8, ST2_IDS.sand, 16), N(175, 2, 9, ST2_IDS.crow, 16), N(185, 3, 10, ST2_IDS.tail, 16), N(190, 4, 11, ST2_IDS.knives, 16)],
    [C(50, 4, "viscous_restorative_goo"), C(129.5, 4, "ability_punkgoat_tether"), C(149.5, 5, "ability_werewolf_netshot"),
      C(159.8, 6, "ability_nurse_fear")]
  ];
}
const REPLAY_ID = "200000001";
function replayWorld({ api = { [REPLAY_ID]: replayMeta() }, apiDown = false, demo = null, cdJob = null, stJob = null, real = null } = {}) {
  const harness = createPanoramaHarness({ rootWidth: 1920, rootHeight: 1080 });
  WORLDS.push(harness.root);
  const web = { disk: {}, api, apiDown, harness, apiDelay: 300, demo, cdJob, stJob, real };
  harness.root.__web = web;
  const pg = new MockPanel("CitadelPostGameNew", harness.root, "PostGamePage");
  pg.AddClass("PageVisible");
  const nav = new MockPanel("Panel", pg, "CarouselNavItems");
  const navItem = new MockPanel("Panel", nav, "");
  navItem.AddClass("CarouselNavItem");
  navItem.AddClass("MatchReplay");
  const navIcon = new MockPanel("Panel", navItem, "");
  navIcon.AddClass("Icon");
  const screen = new MockPanel("Panel", pg, "ReplayScreen");
  const host = new MockPanel("Panel", screen, "RPHost");
  loadInto(host, parseLayout(read("panorama/layout/detailed_postgame/pg_replay.xml")));
  const f = (id) => host.FindChildTraverse(id);
  f("RPView").actuallayoutwidth = 1920;
  f("RPView").actuallayoutheight = 1080;
  f("RPTrack").actuallayoutwidth = 800;
  f("RPBind").__text = real ? String(real) : REPLAY_ID;
  harness.contextPanel = host;
  const keys = {};
  const mouse = { x: 960, y: 540 };
  const schedule = harness.$.Schedule;
  harness.$.Schedule = (delay, fn) => schedule(Number(delay) > 0 ? delay : 1 / 60, fn);
  harness.$.MousePosition = () => ({ x: mouse.x, y: mouse.y });
  harness.$.RegisterKeyBind = (panel, key, fn) => { (keys[key] = keys[key] || []).push({ panel, fn }); };
  harness.$.Localize = (token) => ({ "#Citadel_Team1_Name": "The Hidden King", "#Citadel_Team2_Name": "The Archmother" })[token] || token;
  // pg_replay.xml includes the generated tables first, in the same context
  const vmContext = createVmContext(harness);
  runInVm(script("pg_replay_tables.js"), vmContext, "pg_replay_tables.js");
  runInVm(script("pg_replay.js"), vmContext, "pg_replay.js");
  lastLogs = harness.logs;
  const advance = (ms) => harness.scheduler.runFor(ms, 100000);
  const show = () => { screen.AddClass("Focused"); advance(6000); }; // (past the start gate when there is no demo: its answer comes on the second poll)
  const leaves = () => f("RPView").children;
  // the camera, read back from the ground leaf's transform (Panorama applies the list left to right)
  const camera = () => {
    const m = /^translate3d\( (-?[\d.]+)px, (-?[\d.]+)px, (-?[\d.]+)px \) scale3d\( ([\d.]+), [\d.]+, [\d.]+ \) rotateZ\( (-?[\d.]+)deg \) rotateX\( ([\d.]+)deg \)$/
      .exec(String(leaves()[0].style.transform));
    assert.ok(m, `ground transform: ${leaves()[0].style.transform}`);
    // a leaf laid out k times the map (texel for pixel) moves k times as far and is scaled by zoom / k
    const k = Math.max(1, (parseFloat(leaves()[0].style.width) || RP_M * RP_VOL_SPAN) / (RP_M * RP_VOL_SPAN));
    return { tx: +(m[1] / k).toFixed(2), ty: +(m[2] / k).toFixed(2), z: +(m[4] * k).toFixed(4), yaw: +m[5], pitch: +m[6] };
  };
  const press = (key) => { for (const { panel, fn } of keys[key] || []) if (panel.focused) { fn(); return; } assert.fail(`no focused panel took ${key}`); };
  return { harness, web, pg, screen, host, f, keys, mouse, advance, show, leaves, camera, press, navIcon, logs: harness.logs };
}
// the map side and centre the script uses (MAP_FILL 0.86 of the shorter side of a 1920 x 1080 view)
const RP_M = 1080 * 0.86;
const rpMarker = (panel) => ({ x: parseFloat(panel.style.x), y: parseFloat(panel.style.y), shown: panel.style.visibility !== "collapse" });

// SHADER map leaves (pg_replay.js volPanel): one bare Image per layer (47, bottom to top)
const RP_VOL_PANELS = 47;
const RP_VOL_SPAN = 1608 / 1536;

check("replay: the page sends the match in chunks, the map is built and the players move on it as deadlock-api says", () => {
  // How it could fail: a chunk is skipped or asked twice; the text decodes wrong (a player's position off, or the
  // wrong player); a dead player still shows; the kills, the objective or the clock do not follow the time.
  const w = replayWorld();
  w.advance(1000);
  assert.ok(w.logs.includes(`[DPS] replay: match ${REPLAY_ID}`), "the page's match id is read");
  assert.equal(w.leaves().length, 0, "nothing is built while the screen is not shown");
  w.show();
  const asks = (w.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).map((u) => JSON.parse(decodeURIComponent(u.split("#")[1])));
  const data = w.logs.find((l) => l.startsWith("[DPS] data replay "));
  assert.ok(data, `loaded: ${w.logs.filter((l) => l.includes("replay")).slice(-4).join(" / ")}`);
  const info = JSON.parse(data.slice("[DPS] data replay ".length));
  deq(asks.map((a) => a.k), Array.from({ length: info.chunks }, (_, k) => k), "every chunk once, in order");
  assert.ok(info.chunks > 1, "more than one chunk");
  assert.equal(info.players.length, 12);
  assert.equal(info.deaths, 1);
  deq(info.objs, [[1, 0, 150]], "the destroyed objective");
  assert.equal(w.web.apiCalls.length, 1, `one deadlock-api request for all chunks: ${w.web.apiCalls.join(" ")}`);
  // the map (SHADER, the default): dl_midtown's 47 world-height layers, one bare Image each (no wrapping Panel: a
  // transformed Panel with children is rasterised at its layout size and stretched, blurry when zoomed), bottom to
  // top, every leaf with the same chain. The lane cables at their real height (user 2026-12-20: "make the ziplines
  // also have elevation"), on top of the map ("the lane should also render on top of the 3d map": between the layers,
  // stretches behind taller blocks went missing): one canvas, the first child of RPMarks, under every marker.
  let leaves = w.leaves();
  assert.equal(leaves.length, RP_VOL_PANELS, "47 layer panels, nothing else in the 3D map");
  const vols = leaves.filter((l) => l.paneltype === "Image");
  assert.equal(vols.length, RP_VOL_PANELS);
  const zipCanvas = w.f("RPMarks").children[0];
  assert.ok(zipCanvas.paneltype === "UICanvas" && zipCanvas.classes.has("RPZipCanvas") && !zipCanvas.children.length,
    "the cables' canvas is the bottom of RPMarks");
  assert.equal(w.f("RPMarks").children.filter((c) => c.classes.has("RPZipCanvas")).length, 1, "one cables' canvas");
  const zipDraws = zipCanvas.__draws || [];
  assert.ok(zipDraws.length > 0, "the cables are drawn");
  // lane control: the core is the team that holds the stretch (no Guardian down yet: both teams' sides and the
  // neutral middle), the glow the lane's colour
  for (const col of ["#F0A23AFF", "#6A98F0FF", "#F4CE3155", "#2DB9D655", "#5DB84A55"]) {
    assert.ok(zipDraws.some((d) => d.color === col), `a cable stroke in ${col}`);
  }
  // nobody's stretch is hollow (user 2026-12-20: "make it empty rather [than a] white fill"): two thin edges, no core
  assert.ok(!zipDraws.some((d) => d.color === "#E8E2D4FF"), "no white core");
  const edges = zipDraws.filter((d) => d.color === "#E8E2D4DD");
  assert.ok(edges.length >= 2 && edges.length % 2 === 0 && edges.every((d) => d.thickness < 1.5), `hollow edges: ${edges.length}`);
  // and has no glow ("both teams cannot even use the zip line so the glow of the zip line should be removed"): one
  // pair of glows per team-coloured core, none for the hollow stretches
  const cores = zipDraws.filter((d) => d.color === "#F0A23AFF" || d.color === "#6A98F0FF");
  deq([zipDraws.filter((d) => d.color.endsWith("22")).length, zipDraws.filter((d) => d.color.endsWith("55")).length],
    [cores.length, cores.length], "a glow only round a stretch a team can ride");
  assert.ok(vols.every((l, G) => l.paneltype === "Image" && !l.children.length && l.classes.has("RPCityImg") &&
    l.src.endsWith(`replay/rp_vol_${G}.vtex`)), "each layer a bare Image of its own texture");
  // texel for pixel (live 2026-12-20: Panorama keeps an Image's texture at the panel's pixel size; rp_vol_t, then 2048 px,
  // came out about 800 px wide in a map-sized panel at 1600 x 900): laid out k = texture px / (map px x ui scale) times
  // larger, and the transform scales it back by k, so every leaf ends at the same zoom
  const kVol = Math.max(1, 1536 / RP_M);
  // (the texture and its panel are 36 texels wider than the map's 1536 on every side: RP_VOL_SPAN)
  assert.ok(vols.every((l) => Math.abs(parseFloat(l.style.width) - RP_M * RP_VOL_SPAN * kVol) < 0.01), "layer panels laid out texel for pixel, the texture's margin past the map included");
  const zoomOf = (l, k) => parseFloat(String(l.style.transform).match(/scale3d\( ([\d.]+)/)[1]) * k;
  assert.ok(vols.every((l) => Math.abs(zoomOf(l, kVol) - zoomOf(vols[0], kVol)) < 1e-3), "scaled back by k: one zoom for all");
  const imgs = vols;
  // wash-color: one channel (red) at (layer + 1) / layers (linear, as sRGB), the other two 0: the shader reads the
  // layer's number from their sum (a layer has its own texture: nothing to pick)
  assert.equal(imgs[0].style.washColor, "#280000", "layer 0: 1 / 47");
  assert.equal(imgs[11].style.washColor, "#8a0000", "layer 11 (the street): 12 / 47");
  assert.equal(imgs[12].style.washColor, "#8f0000", "layer 12: 13 / 47");
  assert.equal(imgs[imgs.length - 1].style.washColor, "#ff0000", "layer 46: 47 / 47");
  // the shader rounds the wash back to the layer's number: the 8 bits of sRGB must land within half a layer of it
  const washLin = (hex) => { const s = parseInt(hex, 16) / 255; return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  imgs.forEach((l, G) => {
    const ch = String(l.style.washColor).slice(1).match(/../g);
    deq(ch.map((h) => h !== "00"), [true, false, false], `layer ${G}: only red is set`);
    assert.ok(Math.abs(washLin(ch[0]) * imgs.length - (G + 1)) < 0.25, `layer ${G}: the wash reads back as ${G + 1}`);
  });
  assert.ok(w.f("RPShaderOn").classes.has("RPOn") && !w.f("RPShaderOff").classes.has("RPOn"));
  for (const leaf of vols) assert.match(String(leaf.style.transform), /^translate3d\(.*\) scale3d\(.*\) rotateZ\(.*\) rotateX\(.*\)$/);
  // LAYERS (Vulkan): each level's wall and roof images instead, remembered for the game session
  w.f("RPShaderOff").events.onactivate();
  leaves = w.leaves();
  assert.equal(leaves.length, 2 + 96 + 11, "ground, lanes, 96 wall copies, 11 roofs");
  assert.ok(leaves.every((l) => !findAll(l, "Image").length), "no shader panels");
  assert.match(leaves[0].style.backgroundImage, /replay\/rp_ground\.vtex/);
  assert.match(leaves[leaves.length - 1].style.backgroundImage, /replay\/rp_roof_11\.vtex/);
  for (const leaf of leaves) assert.match(String(leaf.style.transform), /^translate3d\(.*\) scale3d\(.*\) rotateZ\(.*\) rotateX\(.*\)$/);
  assert.equal(w.harness.shared.pgReplayLayers, true, "the choice outlives the page");
  assert.ok(w.f("RPCutSet").classes.has("RPHidden"), "no HEIGHT for the layered map");
  w.f("RPShaderOn").events.onactivate();
  assert.equal(findAll(w.leaves()[0], "Image").length, 1, "back to the shader");
  assert.ok(!w.f("RPCutSet").classes.has("RPHidden"));
  w.f("RPShaderOff").events.onactivate();
  // 2D, paused at 30 s: each hero marker sits on its deadlock-api position (top-down, no height)
  w.f("RPMode2D").events.onactivate();
  // the start gate waits for the demo job's answer (here: no demo, on the second poll)
  w.advance(6000);
  assert.ok(w.logs.some((l) => /^\[DPS\] replay: begin \(all loaded\)/.test(l)), "begins once all is in");
  assert.ok(w.f("RPPlay").classes.has("RPPlaying"), "it plays on its own once loaded");
  w.f("RPPlay").events.onactivate();
  assert.ok(!w.f("RPPlay").classes.has("RPPlaying"), "paused");
  const meta = replayMeta().match_info;
  const markers = () => findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"));
  const seek = (t) => { w.mouse.x = 800 * t / meta.duration_s; w.f("RPTrack").events.onmousedown(); w.f("RPTrack").events.onmouseup(); w.advance(2000); };
  seek(30);
  assert.equal(w.f("RPClock").text, "0:30");
  const order = meta.players.slice().sort((a, b) => a.team - b.team || a.player_slot - b.player_slot);
  markers().forEach((panel, i) => {
    const p = meta.match_paths.paths.find((q) => q.player_slot === order[i].player_slot);
    const wx = p.x_min + p.x_pos[30] / 16383 * (p.x_max - p.x_min), wy = p.y_min + p.y_pos[30] / 16383 * (p.y_max - p.y_min);
    const u = Math.round((wx + 10752) / 21504 * 4095) / 4095, v = 1 - Math.round((wy + 10752) / 21504 * 4095) / 4095;
    const at = rpMarker(panel);
    assert.ok(at.shown, `slot ${order[i].player_slot} shown`);
    assert.ok(Math.abs(at.x - (960 + (u - 0.5) * RP_M - 20)) < 1 && Math.abs(at.y - (540 + (v - 0.5) * RP_M - 23)) < 1,
      `slot ${order[i].player_slot} at ${at.x},${at.y}`);
  });
  // slot 1 is dead from 100 s to 119 s; its button stays where it fell with a skull, fading, for 8 s (user 2026-12-20:
  // "the player button will have it linger and goes fade away same as the skull"), then hides; its roster row says
  // so and slot 7 has the kill
  seek(104);
  assert.ok(rpMarker(markers()[0]).shown && markers()[0].classes.has("RPDying"), "the fallen hero's button lingers");
  assert.ok(+markers()[0].style.opacity > 0.3 && +markers()[0].style.opacity < 0.7, `fading: ${markers()[0].style.opacity}`);
  assert.equal(findAll(markers()[0], "Panel").filter((p) => p.classes.has("RPHeroSkull")).length, 1, "a skull over the face");
  seek(110);
  assert.equal(rpMarker(markers()[0]).shown, false, "a dead player's marker hides");
  const rows = findAll(w.f("RPTeam1"), "Button").filter((b) => b.classes.has("RPRow"));
  assert.equal(rows.length, 6, "six rows");
  assert.ok(rows[0].classes.has("RPDead"), "the dead player's row is dimmed");
  assert.equal(findAll(rows[0], "Label").find((c) => c.classes.has("RPRowStat")).text, "0 / 1", "K / D");
  assert.match(findAll(rows[0], "Label").find((c) => c.classes.has("RPRowWait")).text, /^\d+$/, "respawn seconds over the face");
  assert.equal(w.f("RPKills2").text, "1", "The Archmother has the kill");
  assert.equal(w.f("RPKills1").text, "0");
  const guardian = findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPT1") && p.classes.has("RPTeam0"));
  assert.ok(!guardian.classes.has("RPDown"), "the Guardian stands at 110 s");
  seek(160);
  assert.ok(rpMarker(markers()[0]).shown, "back after the respawn");
  assert.ok(guardian.classes.has("RPDown"), "the Guardian is down at 160 s");
  // our icon is a panel of our own inside the stock icon; the stock icon's style is never written (Panorama throws on
  // putting back a background alias: live 2026-12-20, every watch failed and a new match never loaded)
  const ourIcon = () => w.navIcon.children.find((c) => c.id === "RPNavIconImg" && c.valid !== false);
  assert.ok(ourIcon() && /replay\/rp_nav\.vtex/.test(ourIcon().style.backgroundImage), "the nav item has the replay icon");
  assert.ok(!w.navIcon.style.backgroundImage, "the stock icon itself is untouched");
  // C++ reuses the nav item panels for another match's nav: the item that held our icon becomes Graphs (live
  // 2026-12-20: the stock Graphs button showed the replay icon)
  const navItem = w.navIcon.GetParent();
  navItem.RemoveClass("MatchReplay");
  navItem.AddClass("Graphs");
  w.advance(1000);
  assert.ok(!ourIcon(), "a reused item drops our icon");
  assert.ok(!w.navIcon.style.backgroundImage, "and its stock icon was never written");
  navItem.RemoveClass("Graphs");
  navItem.AddClass("MatchReplay");
  w.advance(1000);
  assert.ok(ourIcon(), "and the replay item gets it back");
  // the header mirrors about the clock: the Archmother's kills next to the clock like the Hidden King's (user
  // 2026-12-20), each side's net worth between its kills and the clock
  deq(w.f("RPNet1").GetParent().children.map((p) => p.id), ["RPNet1", "RPKills1", "RPTeamName1"],
    "Hidden King side, laid out right to left from the clock");
  deq(w.f("RPNet2").GetParent().children.map((p) => p.id), ["RPNet2", "RPKills2", "RPTeamName2"],
    "Archmother side, left to right from the clock");
});

check("replay: a left or right drag turns and tilts, a middle drag and W A S D move, the wheel zooms at the cursor, Q E SPACE R", () => {
  // How it could fail: drags do nothing or the wrong thing (no button on mouse events); a scroll during a drag
  // zooms; keys fire without the focus; the wheel zooms about the centre instead of the cursor.
  const w = replayWorld();
  w.show();
  const pad = w.f("RPPad");
  const start = w.camera();
  assert.equal(start.yaw, 0);
  assert.equal(start.pitch, 50);
  // a right drag (DragStart comes): 100 px right turns by -30 degrees, 50 px up tilts by +11
  pad.events.onmousedown();
  w.advance(100);
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.x += 10; w.mouse.y -= 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  let cam = w.camera();
  assert.ok(Math.abs(cam.yaw + 30) < 0.05, `yaw ${cam.yaw}`);
  assert.ok(Math.abs(cam.pitch - 61) < 0.05, `pitch ${cam.pitch}`);
  assert.equal(cam.tx, 0, "an orbit does not move the focus");
  // a middle drag (no DragStart): moves the map after 240 ms, no turn
  pad.events.onmousedown();
  for (let i = 0; i < 20; i++) { w.mouse.x -= 6; w.advance(17); }
  pad.events.onmouseup();
  w.advance(1500);
  cam = w.camera();
  assert.ok(Math.abs(cam.yaw + 30) < 0.05, "no turn");
  assert.ok(cam.tx !== 0 || cam.ty !== 0, "the map moved");
  // the wheel: the wheel panel scrolls (offsets grow upwards); zoom in by e^(0.0028 x 80) per notch
  const input = w.f("RPInput");
  const z0 = cam.z;
  input.scrolloffset_y += 80;
  w.advance(1200);
  cam = w.camera();
  assert.ok(Math.abs(cam.z / z0 - Math.exp(0.0028 * 80)) < 0.002, `zoom ${z0} -> ${cam.z}`);
  // a scroll while the mouse is down is a drag-scroll, not a zoom
  pad.events.onmousedown();
  w.advance(50);
  input.scrolloffset_y -= 80;
  w.advance(100);
  pad.events.onmouseup();
  w.advance(1200);
  assert.equal(w.camera().z, cam.z, "no zoom while pressed");
  // keys: only the focused panel (a press focused the pad)
  assert.ok(pad.focused, "a press gives the pad the key focus");
  w.press("key_q");
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - 0) < 0.05, `Q turns +30: ${w.camera().yaw}`);
  w.press("key_r");
  w.advance(2000);
  cam = w.camera();
  deq([cam.yaw, cam.pitch, cam.z, cam.tx, cam.ty], [0, 50, 1, 0, 0], "R resets");
  w.press("key_w");
  w.advance(1500);
  assert.ok(w.camera().ty > 0, "W moves the view north (the map down)");
  const playing = () => w.f("RPPlay").classes.has("RPPlaying");
  const was = playing();
  w.press("key_space");
  assert.equal(playing(), !was, "SPACE plays or pauses");
  for (const l of w.logs.filter((l) => /^\[DPS\] replay: (drag|key|wheel)/.test(l))) assert.doesNotMatch(l, /NaN|Infinity/);
});

check("replay: it waits under one progress bar for the positions, the demo events and the cooldowns, then starts; BEGIN NOW! starts it once the positions are in", () => {
  // How it could fail: it starts before the demo events (user 2026-12-21: "before starting the replay it should have a
  // progress bar to wait for all to be completed first but at some point there will be a button Begin now! to start it
  // without waiting"); the bar goes back; BEGIN NOW! shows before there is anything to play, or does not start it.
  const job = replayCdJob();
  const w = replayWorld({ demo: replayDemo(), cdJob: job });
  w.web.apiDelay = 1500;
  w.show();
  const root = w.f("RPView").GetParent();
  const fill = () => parseFloat(w.f("RPStatusFill").style.width);
  const seen = [];
  let canBeginEarly = false;
  for (let i = 0; i < 80 && !w.logs.some((l) => /replay: begin/.test(l)); i++) {
    if (!w.logs.some((l) => /loaded match/.test(l)) && root.classes.has("RPCanBegin")) canBeginEarly = true;
    if (root.classes.has("RPBusy")) seen.push(fill());
    w.advance(250);
  }
  assert.ok(!canBeginEarly, "no BEGIN NOW! before the positions");
  assert.ok(seen.length > 4 && seen.every((f, i) => !i || f >= seen[i - 1] - 1e-9), `the bar only grows: ${seen.slice(0, 12).map((f) => f.toFixed(1)).join(" ")} ...`);
  const begin = w.logs.find((l) => /replay: begin/.test(l));
  assert.ok(/begin \(all loaded\)/.test(begin), begin);
  const order = (re) => w.logs.findIndex((l) => re.test(l));
  assert.ok(order(/demo events for/) < order(/replay: begin/) && order(/exact cooldowns for/) < order(/replay: begin/), "after the events and the cooldowns");
  assert.ok(w.f("RPPlay").classes.has("RPPlaying") && !root.classes.has("RPBusy") && !root.classes.has("RPCanBegin"), "playing, the bar gone");
  // BEGIN NOW!: offered while the demo job runs, it starts at once; the job still fills in
  const w2 = replayWorld({ demo: replayDemo(), cdJob: job });
  w2.web.apiDelay = 1500;
  w2.show();
  const root2 = w2.f("RPView").GetParent();
  for (let i = 0; i < 40 && !root2.classes.has("RPCanBegin"); i++) w2.advance(250);
  assert.ok(root2.classes.has("RPCanBegin") && root2.classes.has("RPBusy"), "BEGIN NOW! once the positions are in");
  assert.ok(!w2.f("RPPlay").classes.has("RPPlaying"), "not playing yet");
  assert.ok(/^LOADING (DEMO EVENTS|EXACT COOLDOWNS)/.test(w2.f("RPStatusText").text), w2.f("RPStatusText").text);
  w2.f("RPBegin").events.onactivate();
  assert.ok(w2.f("RPPlay").classes.has("RPPlaying") && !root2.classes.has("RPBusy"), "BEGIN NOW! starts it");
  assert.ok(w2.logs.some((l) => /replay: begin \(begin now\)/.test(l)));
  w2.advance(20000);
  assert.ok(w2.logs.some((l) => /demo events for/.test(l)), "the events still come in");
  assert.ok(noBoardErrors(w) && noBoardErrors(w2));
});

check("replay: no match on deadlock-api, deadlock-api down, or an old page without op mp: the screen says which, and TRY AGAIN asks again", () => {
  // How it could fail: a failure leaves the loading bar up forever; the old page (no "mp") looks like a network
  // error; TRY AGAIN does nothing.
  const missing = replayWorld({ api: {} });
  missing.show();
  missing.advance(3000);
  assert.match(missing.f("RPStatusText").text, /DOES NOT HAVE THIS MATCH'S POSITIONS YET/);
  const down = replayWorld({ apiDown: true });
  down.show();
  down.advance(3000);
  assert.match(down.f("RPStatusText").text, /DEADLOCK-API NOT REACHED/);
  const root = down.f("RPView").GetParent();
  assert.ok(root.classes.has("RPFailed") && !root.classes.has("RPBusy"), "failed, not loading");
  down.web.apiDown = false;
  down.web.api = { [REPLAY_ID]: replayMeta() };
  down.f("RPRetry").events.onactivate();
  down.advance(4000);
  assert.ok(down.logs.some((l) => l.startsWith("[DPS] data replay ")), "TRY AGAIN loads it");
  assert.ok(!root.classes.has("RPFailed"), "the message goes");
  // the page as it was before op mp: its hello lists no "mp"
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it"');
  assert.notEqual(PAGE_SCRIPTS[PREFS_URL], saved, "the page's hello ops were found");
  try {
    const old = replayWorld();
    old.show();
    old.advance(3000);
    assert.match(old.f("RPStatusText").text, /THE REPLAY PAGE IS OUT OF DATE/);
    assert.equal((old.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).length, 0, "an old page is not asked for chunks");
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
});

check("replay: the page re-laying out (a new match) jumps the wheel panel: no zoom; another match starts from the whole map and loads its own data", () => {
  // How it could fail (live 2026-12-20): opening another match moved the wheel panel 3,333 px at once, read as
  // the wheel: zoom to the limit at the map's edge.
  const w = replayWorld({ api: { [REPLAY_ID]: replayMeta(), 200000002: replayMeta() } });
  w.show();
  const input = w.f("RPInput");
  input.scrolloffset_y = 0;
  w.advance(2000);
  let cam = w.camera();
  deq([cam.z, cam.tx, cam.ty], [1, 0, 0], "no zoom, no move");
  input.scrolloffset_y -= 80; // the wheel still works after the jump (centred again)
  w.advance(1500);
  assert.ok(w.camera().z < 1, "the wheel zooms out after the jump");
  w.press("key_q");
  w.advance(1500);
  w.f("RPBind").__text = "200000002";
  w.advance(4000);
  cam = w.camera();
  deq([cam.yaw, cam.z, cam.tx, cam.ty], [0, 1, 0, 0], "the whole map again");
  assert.ok(w.logs.some((l) => l.startsWith('[DPS] data replay {"match":"200000002"')), "the other match loaded");
});

check("replay: closing the page drops the map (its textures) and pauses; the next show builds it again without asking deadlock-api again", () => {
  const w = replayWorld();
  w.show();
  assert.equal(w.leaves().length, RP_VOL_PANELS);
  assert.ok(w.f("RPPlay").classes.has("RPPlaying"), "plays on its own once loaded");
  w.pg.RemoveClass("PageVisible");
  w.advance(1000);
  assert.equal(w.leaves().length, 0, "map dropped");
  assert.ok(!w.f("RPPlay").classes.has("RPPlaying"), "paused");
  w.pg.AddClass("PageVisible");
  w.advance(1000);
  assert.equal(w.leaves().length, RP_VOL_PANELS, "built again");
  assert.equal(w.web.apiCalls.length, 1, "the replay data is kept for the match");
});

// the status line of a world that loaded: empty, or only the note that "~" marks an estimate (no cooldown job in the world, or no table for an ability)
const onlyEstimateNote = (text, why) => assert.match(text, /^(|EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE|THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE|NO COOLDOWN DATA IN THIS DEMO FOR \d+ ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE)$/, why);
// helpers for the side panels, the feed and the map marks of a replay world
const rpRows = (w, team) => findAll(w.f(team ? "RPTeam2" : "RPTeam1"), "Button").filter((b) => b.classes.has("RPRow"));
const rpRow = (w, slot) => {
  const meta = replayMeta().match_info.players.find((p) => p.player_slot === slot);
  return rpRows(w, meta.team)[(slot - 1) % 6];
};
const rpLabels = (panel, cls) => findAll(panel, "Label").filter((l) => l.classes.has(cls));
const rpPanels = (panel, cls) => findAll(panel, "Panel").filter((p) => p.classes.has(cls));
const rpFeed = (w) => w.f("RPFeed").children.filter((c) => c.classes.has("RPFeedRow"));
// the map times: the mid-boss pit's, then the two bridges' (their own marks, over the heroes)
// the map's timers: the mid-boss, the two bridge buffs, the rift (pg_replay.js timerMark order)
const rpTimers = (w) => rpPanels(w.f("RPMarks"), "RPTimerMark").map((p) => findAll(p, "Label")[0].text);
const rpSeek = (w, t, dur = 240) => { w.mouse.x = 800 * t / dur; w.f("RPTrack").events.onmousedown(); w.f("RPTrack").events.onmouseup(); w.advance(500); };

check("replay: heroes stand at their height from the demo; following one cuts the map above his floor, HEIGHT cuts it anywhere", () => {
  // How it could fail: EV2 is not asked (no heights: everyone on the street) or decodes off by a second; the cut hides
  // the wrong layers or none, or keeps cutting after unfollowing; the slider's ALL end still cuts.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const leaves = () => w.leaves().filter((l) => l.classes.has("RPCityImg"));
  const shownTop = () => leaves().filter((l) => l.style.visibility !== "collapse").length - 1;   // the highest layer
  const heroY = (slot) => rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[slot - 1]).y;
  // slot 3 goes up 1244 units at 100 s (about 40 px at this tilt); slot 4 stays on the street (it moves a few px)
  rpSeek(w, 99);
  const before = [heroY(3), heroY(4)];
  rpSeek(w, 101);
  assert.ok(heroY(3) < before[0] - 25, `slot 3 on the roof draws higher: ${heroY(3)} vs ${before[0]}`);
  assert.ok(Math.abs(heroY(4) - before[1]) < 8, `slot 4 on the street does not: ${heroY(4)} vs ${before[1]}`);
  // a hero in mid air gets a drop line to the surface under him, one on the ground none (user 2026-12-20: "don't make
  // the hero buttons hover on the ground, rather when mid air you should have that line [to the] ground"): at 110 s
  // slot 3 is at 1500 over a roof near 490 (GROUND), everyone else stands (or is off the map's surfaces)
  {
    const stemDraws = () => (w.f("RPMarks").children.find((c) => c.classes.has("RPStems")).__draws || [])
      .filter((d) => /^#(6A98F0|F0A23A)/.test(d.color));
    rpSeek(w, 60);
    assert.equal(stemDraws().length, 0, "no drop lines with everyone on the ground");
    rpSeek(w, 110);
    const lines = stemDraws().filter((d) => d.n === 2), rings = stemDraws().filter((d) => d.n === 21);
    assert.equal(lines.length, 1, "one drop line");
    assert.equal(rings.length, 1, "one ring where it lands");
    const b3 = rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[2]);
    const [x0, y0, x1, y1] = lines[0].pts;
    assert.ok(Math.abs(x1 - (b3.x + 20)) < 1 && Math.abs(y1 - (b3.y + 23)) < 1, "from slot 3's button");
    assert.ok(y0 - y1 > 25 && lines[0].color.startsWith("#F0A23A"), `down to the roof under him, in his team's colour: ${(y0 - y1).toFixed(1)} px`);
    const ringY = rings[0].pts.filter((_, i) => i % 2 === 1);
    assert.ok(Math.min(...ringY) < y0 && Math.max(...ringY) > y0, "the ring is round the line's foot");
  }
  rpSeek(w, 120);
  assert.equal(shownTop(), 46, "nothing cut");
  const allCablePts = (w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0);
  assert.ok(allCablePts > 100, `cables drawn: ${allCablePts}`);
  assert.equal(w.f("RPCutText").text, "ALL");
  // following slot 3 at 1500: cut at 1500 + 230 = 1730, in layer floor((1730 + 1066) / 115) = 24, the highest shown
  rpRow(w, 3).events.onactivate();
  w.advance(500);
  assert.equal(shownTop(), 24, "the layers above slot 3's floor are hidden");
  assert.equal(w.f("RPCutText").text, "FOLLOW");
  // the lane cables are never cut (user 2026-12-20: "lanes should not get cut on the height follow"): every stretch
  // still drawn, the higher ones too
  const cablePts = () => ((w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0));
  assert.ok(cablePts() >= allCablePts, `cables uncut while following: ${cablePts()} of ${allCablePts} points`);
  rpSeek(w, 60);
  assert.equal(shownTop(), 13, "back on the street (256 + 230 = 486: layer 13)");
  rpRow(w, 3).events.onactivate(); // unfollow
  w.advance(500);
  assert.equal(shownTop(), 46, "unfollowed: nothing cut");
  // HEIGHT: the left end cuts at layer 0's top (layer 1), the right end is ALL
  const cut = w.f("RPCut");
  cut.actuallayoutwidth = 100;
  w.mouse.x = 0;
  cut.events.onmousedown(); cut.events.onmouseup(); w.advance(300);
  assert.equal(shownTop(), 1, "cut at the bottom");
  w.advance(200);
  const cutPts = (w.f("RPMarks").children[0].__draws || []).filter((d) => /FF$/.test(d.color) || d.color === "#E8E2D4DD")
    .reduce((s, d) => s + d.n, 0);
  assert.ok(cutPts >= allCablePts, `cables uncut by HEIGHT: ${cutPts} of ${allCablePts} points`);
  const vol = JSON.parse(script("pg_replay.js").match(/const VOL = (\{.*\});/)[1]);
  assert.equal(w.f("RPCutText").text, String(Math.round(vol.z0 + vol.dz)), "the cut's world height");
  w.mouse.x = 99;
  cut.events.onmousedown(); cut.events.onmouseup(); w.advance(300);
  assert.equal(shownTop(), 46, "ALL");
  assert.equal(w.f("RPCutText").text, "ALL");
  assert.ok(noBoardErrors(w));
});

check("replay: heroes move on the demo's path between the metadata's seconds and jump at a teleport (EV5); without it the metadata's seconds, its inserted ability samples dropped (RP3)", () => {
  // How it could fail: the page is asked for RP2 / EV4 (no paths); the paths decode off by a key or a second; a teleport
  // slides; an inserted pair of the metadata is taken as two seconds (the hero runs 2 s late from there on).
  const hero = (w, slot) => { const m = rpMarker(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[slot - 1]); return [m.x + 20, m.y + 23]; };
  const screen = (x, y) => [960 + x / 21504 * RP_M, 540 - y / 21504 * RP_M];
  const near = (a, b, why) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1, `${why}: ${a.map((v) => v.toFixed(1))} vs ${b.map((v) => v.toFixed(1))}`);
  const meta = replayMeta();
  for (const p of meta.match_info.match_paths.paths) p.move_type = p.x_pos.map(() => 0);
  const p7 = meta.match_info.match_paths.paths.find((p) => p.player_slot === 7);
  p7.x_pos.splice(51, 0, p7.x_pos[50], p7.x_pos[50]);
  p7.y_pos.splice(51, 0, p7.y_pos[50], 0);
  p7.health.splice(51, 0, 100, 100);
  p7.move_type.splice(51, 0, 1, 1);
  const w = replayWorld({ api: { [REPLAY_ID]: meta } });
  w.show();
  w.advance(9000);
  const asks = (w.web.urls || []).filter((u) => u.includes("%22o%22%3A%22mp%22")).map((u) => JSON.parse(decodeURIComponent(u.split("#")[1])));
  assert.ok(asks.length && asks.every((a) => a.v === 3), "mp asks for RP3");
  w.f("RPMode2D").events.onactivate();
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 200);
  near(hero(w, 7), screen(...replayWorldPos(7, 200)), "slot 7 at 200 s after the inserted pair");
  rpSeek(w, 20.5);
  near(hero(w, 6), screen(...replayWorldPos(6, 20.5)), "the metadata alone: slot 6 on its seconds' line");
  // the demo: one events job of 16 queries, query 10 the paths'; slot 6 sidesteps between two seconds, slot 4 teleports
  const w2 = replayWorld({ demo: replayDemo() });
  w2.show();
  w2.advance(9000);
  const evPosts = (w2.web.posts || []).filter((p) => !isCdJob(p));
  assert.equal(evPosts.length, 1, "one events job");
  assert.equal(evPosts[0].queries.length, 16);
  assert.ok(/CCitadelPlayerPawn/.test(evPosts[0].queries[10]) && /"tick" % 8 = 0/.test(evPosts[0].queries[10]), "query 10 reads the paths");
  const got = w2.logs.find((l) => l.startsWith("[DPS] replay: demo events for 200000001"));
  assert.ok(got && /paths for 12 heroes/.test(got), `the paths are in: ${got}`);
  w2.f("RPMode2D").events.onactivate();
  w2.f("RPPlay").events.onactivate();
  rpSeek(w2, 20.5);
  const [x6, y6] = replayWorldPos(6, 20.5);
  near(hero(w2, 6), screen(x6 + RP_DODGE, y6), "slot 6 mid-sidestep");
  rpSeek(w2, 30.45);
  near(hero(w2, 4), screen(...replayWorldPos(4, 30.375)), "slot 4 holds before the teleport (no slide)");
  rpSeek(w2, 30.6);
  const [x4, y4] = replayWorldPos(4, 30.6);
  near(hero(w2, 4), screen(x4 + RP_TELEPORT, y4), "slot 4 after the teleport");
  // between keys a curve, not the chord: slot 9 on its circle (keys about 2.5 s apart, a chord up to 8 units = 0.35 px
  // inside the arc) stays on the arc
  const off = [];
  for (let t = 60; t < 75; t += 0.25) {
    rpSeek(w2, t);
    const [x9, y9] = screen(...replayWorldPos(9, t));
    const at9 = hero(w2, 9);
    off.push(Math.hypot(at9[0] - x9, at9[1] - y9));
  }
  const meanOff = off.reduce((a, b) => a + b, 0) / off.length;
  assert.ok(meanOff < 0.12, `slot 9 on the arc between keys: mean ${meanOff.toFixed(3)} px off`);
  rpSeek(w2, 110);
  assert.equal(rpMarker(findAll(w2.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[0]).shown, false, "slot 1 dead in the path's gap");
  rpSeek(w2, 125);
  near(hero(w2, 1), screen(...replayWorldPos(1, 125)), "slot 1 back on his path after the respawn");
  for (const l of w2.logs) assert.doesNotMatch(l, /NaN/);
});

check("replay: the lane cables follow the troopers' push from the demo's zipline nodes (EV4), not only the Guardians", () => {
  // How it could fail: EV4 is not asked or ZN decodes off; the stretches keep the Guardian rule (user 2026-12-20: "the
  // zip line did not get updated when the minion is pushed"); a stretch takes a far node's owner; the cable is not
  // redrawn when a node changes hands while paused.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const draws = () => w.f("RPMarks").children[0].__draws || [];
  const pts = (col) => draws().filter((d) => d.color === col).reduce((s, d) => s + d.n, 0);
  // lane 1's third node is nobody's until 120 s: a hollow stretch (two edges) there, none on lanes 4 and 6
  rpSeek(w, 100);
  const hollow100 = pts("#E8E2D4DD"), sap100 = pts("#6A98F0FF"), amb100 = pts("#F0A23AFF");
  assert.ok(hollow100 > 0, `a stretch nobody can ride at 100 s: ${hollow100}`);
  rpSeek(w, 130);
  assert.equal(pts("#E8E2D4DD"), 0, "the troopers pushed it: Amber's at 130 s");
  assert.ok(pts("#F0A23AFF") > amb100, `more Amber: ${pts("#F0A23AFF")} vs ${amb100}`);
  rpSeek(w, 190);
  assert.ok(pts("#6A98F0FF") < sap100, `lane 1's Sapphire end pushed to Amber at 180 s: ${pts("#6A98F0FF")} vs ${sap100}`);
  // (the Guardian rule alone would have kept lane 1 as it was until a Guardian fell, and then flipped a whole zone)
  assert.ok(w.logs.some((l) => /12 zipline nodes/.test(l)), "the twelve nodes decoded");
  assert.ok(noBoardErrors(w));
});

check("replay: a demo job that fails on the way is asked again on its own (32 s, 60 s, 120 s), then RETRY asks on a click", () => {
  // How it could fail: one network error leaves the replay without its demo events (live 2026-12-20, "post network";
  // user: "you need a refresher"); a retry comes before the page's 30 s hold is over and gets the same failure; the
  // countdown does not move; RETRY does nothing.
  const w = replayWorld({ demo: replayDemo() });
  w.web.demoPostDown = 1;
  w.show();
  w.advance(9000);
  const status = () => w.f("RPEvStatus").text;
  const retryShown = () => w.f("RPEvRetry").classes.has("RPEvRetryOn");
  assert.match(status(), /^DEMO EVENTS NOT REACHED · ASKING AGAIN IN 0:2\d \(1 \/ 3\)$/, status());
  assert.ok(!retryShown(), "no RETRY while it asks again on its own");
  w.advance(5000);
  assert.match(status(), /IN 0:(1\d|2[0-3]) /, `the countdown moves: ${status()}`);
  w.advance(30000);
  assert.equal(status(), "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE", `reached on the second try (no cooldown job in this world): ${status()}`);
  assert.ok(!retryShown());
  deq(w.web.posts.filter((p) => !isCdJob(p)).length, 2, "two event job POSTs");
  rpSeek(w, 160);
  assert.ok(!w.f("RPKoth").classes.has("RPHidden"), "the demo's rift is there");
  // every try fails: after the third RETRY shows, and a click starts again
  const w2 = replayWorld({ demo: replayDemo() });
  w2.web.demoPostDown = 4;
  w2.show();
  w2.advance(9000 + 33000 + 61000 + 121000);
  assert.equal(w2.f("RPEvStatus").text, "DEMO EVENTS NOT REACHED: NO SOUL BAGS, URN, REJUVENATORS OR COOLDOWNS");
  assert.ok(w2.f("RPEvRetry").classes.has("RPEvRetryOn"), "RETRY after the last try");
  deq(w2.web.posts.filter((p) => !isCdJob(p)).length, 4, "the first ask and three more");
  w2.advance(31000);   // (past the page's 30 s hold on the last failure)
  w2.f("RPEvRetry").events.onactivate();
  w2.advance(9000);
  assert.equal(w2.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE", "RETRY reached them");
  assert.ok(!w2.f("RPEvRetry").classes.has("RPEvRetryOn"));
  assert.ok(noBoardErrors(w) && noBoardErrors(w2));
});

check("replay: the demo's rift shows on the map with its capture ring and under the clock with each team's progress; each team's net worth beside the clock (EV3)", () => {
  // How it could fail: EV3 is not asked or decodes off (no rift, wrong second, teams swapped); the meter or the icon
  // stays after the rift; a blocked team is not greyed; the net worth is the wrong team's or a bucket off.
  // (user 2026-12-20: "the rift icon ... with the circle halo radius of the rift", "the progress koth meter showing at
  // the bottom [of the] timer", "the pink box is the team net worth")
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const koth = () => !w.f("RPKoth").classes.has("RPHidden");
  const pcts = () => [0, 1].map((k) => w.f(`RPKothPct${k}`).text);
  const rift = w.f("RPMarks").children.find((c) => c.classes.has("RPRift"));
  const ring = () => (w.f("RPMarks").children[0].__draws || []).filter((d) => d.color === "#5CF2D8EE" && d.n === 65);
  rpSeek(w, 100);
  assert.ok(!koth() && !rpMarker(rift).shown, "no rift before its warning (120 s)");
  // net worth: bucket 20 = Amber 600 + 40 x 20, Sapphire 500 + 30 x 20
  deq([w.f("RPNetText1").text, w.f("RPNetText2").text], ["1.4K", "1.1K"], "each team's net worth at 100 s");
  assert.ok(!w.f("RPNet1").classes.has("RPEmpty") && !w.f("RPNet2").classes.has("RPEmpty"));
  rpSeek(w, 130);
  assert.ok(koth(), "the meter from the warning");
  assert.equal(w.f("RPKothState").text, "RIFT OPENS IN 0:10");
  deq(pcts(), ["", ""], "no percent before it opens");
  assert.ok(rpMarker(rift).shown && rift.classes.has("RPRiftWarn"), "the icon at the site, dim");
  assert.equal(rpTimers(w)[3], "0:10", "the time to its opening under it");
  assert.equal(ring().length, 0, "no ring before it opens");
  // east site (x 7648): right of the map's centre
  assert.ok(rpMarker(rift).x > 960, `east: ${rpMarker(rift).x}`);
  rpSeek(w, 160);
  deq(pcts().map((s) => Math.abs(parseFloat(s) - [50, 15][pcts().indexOf(s)]) <= 2), [true, true], `50 % and 15 %: ${pcts()}`);
  assert.equal(w.f("RPKothFill0").style.width, pcts()[0], "the bar is its percent");
  assert.equal(w.f("RPKothSouls").text, "1482", "the reward");
  assert.ok(!rift.classes.has("RPRiftWarn"), "bright once open");
  assert.ok(w.f("RPKothFill0").GetParent().GetParent().classes.has("RPKothActive"), "Amber is capturing");
  assert.equal(ring().length, 1, "the capture radius drawn on the ground");
  const arcs = (w.f("RPMarks").children[0].__draws || []).filter((d) => d.thickness > 3 && d.n < 65 && d.n > 5 &&
    (d.color === "#F0A23AFF" || d.color === "#6A98F0FF") && d.softness === 1 && d.pts.length / 2 <= 34);
  assert.ok(arcs.length >= 2, `each team's progress arc: ${arcs.length}`);
  rpSeek(w, 167);
  assert.ok(w.f("RPKothFill1").GetParent().GetParent().classes.has("RPKothBlocked"), "Sapphire blocked from 165 s");
  rpSeek(w, 171);
  assert.equal(w.f("RPKothState").text, "RIFT SECURED BY THE HIDDEN KING");
  assert.ok(w.f("RPKoth").classes.has("RPKothWon0") && rift.classes.has("RPRiftWon0"), "in the scorer's colour");
  assert.equal(w.f("RPKothFill0").style.width, "100%");
  rpSeek(w, 185);
  assert.ok(!koth() && !rpMarker(rift).shown, "gone 5 s after its zone (173 s)");
  assert.ok(noBoardErrors(w));
});

check("replay: the demo events reach the feed, the side panels and the map (deadlock-api demo job via op ev)", () => {
  // How it could fail: op ev is never asked, or asked on a fresh page (a second 1 MB metadata download); a handle or
  // a controller maps to the wrong slot; the tick -> clock calibration is off; a feed row is missing or shows the
  // wrong players; assists, the exact ultimate cooldown, the urn carrier or the rejuvenator crystals do not follow.
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(9000);
  const got = w.logs.find((l) => l.startsWith("[DPS] replay: demo events for 200000001"));
  assert.ok(got, `demo events: ${w.logs.filter((l) => l.includes("demo")).slice(-3).join(" / ")}`);
  assert.match(got, /1 kills, 2 soul bags, 2 rejuvenator rows, 2 bosses, 5 urn rows, 1 casts, 1 ult cooldowns, heights for 12 heroes/);
  assert.equal(w.web.apiCalls.length, 1, "op ev reuses the page's metadata");
  assert.deepEqual(w.web.demoCalls.slice(0, 2), [`POST ${DEMO_URL}`, `GET ${DEMO_URL}/j1`], "one job, polled");
  assert.equal(w.web.downloads.filter((u) => /j1-/.test(u)).length, 16, "every result once (EV4: deadlock-api's cap of 16 queries a job)");
  assert.equal(w.web.evPost.queries.length, 16, "one job of 16 queries");
  w.f("RPPlay").events.onactivate(); // pause
  // the kill at 99.4 s: killer chip, slot 8's head (assist), slot 7's ability, the souls, FIRST BLOOD
  rpSeek(w, 100);
  const kill = rpFeed(w).find((r) => r.classes.has("RPFeed_kill"));
  assert.ok(kill, "a kill row");
  assert.equal(rpPanels(kill, "RPFeedChip").length, 2, "killer and victim");
  assert.equal(findAll(kill, "CitadelHeroImage").filter((p) => p.classes.has("RPFeedSmallHero")).length, 1, "one assist");
  assert.ok(findAll(kill, "Image").some((p) => p.classes.has("RPFeedAbility")), "the killing ability's icon");
  assert.equal(rpLabels(kill, "RPFeedGoldN")[0].text, "500");
  assert.ok(rpLabels(kill, "RPFeedTag").some((l) => l.text === "FIRST BLOOD"));
  assert.equal(rpLabels(rpRow(w, 8), "RPRowStat")[0].text, "0 / 0 / 1", "slot 8's assist");
  assert.equal(rpLabels(rpRow(w, 7), "RPRowStat")[0].text, "1 / 0 / 0");
  // soul bags: recovered (no tag), stolen (STOLEN)
  rpSeek(w, 126);
  const bags = rpFeed(w).filter((r) => r.classes.has("RPFeed_bag"));
  assert.equal(bags.length, 2);
  assert.deepEqual(bags.map((b) => rpLabels(b, "RPFeedTag").map((l) => l.text).join()), ["STOLEN", ""], "newest on top");
  // mid-boss down at 128 s: crystals until both are claimed, back 420 s after the kill
  rpSeek(w, 129);
  const pit = rpPanels(w.f("RPMarks"), "RPPit")[0];
  assert.ok(pit.classes.has("RPPitDown") && pit.classes.has("RPPitCrystal"), "down, crystals on the ground");
  assert.equal(rpTimers(w)[0], "6:59");
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_mid")), "the mid-boss row");
  rpSeek(w, 132);
  assert.ok(pit.classes.has("RPPitDown") && !pit.classes.has("RPPitCrystal"), "both crystals claimed");
  const rejuv = rpFeed(w).filter((r) => r.classes.has("RPFeed_rejuv"));
  assert.equal(rejuv.length, 2);
  assert.equal(rpLabels(rejuv[0], "RPFeedTag")[0].text, "STOLEN", "slot 9 took Amber's crystal");
  // the urn: slot 2's own pawn flag says he carries it from 145 s, he returns it at 200 s (on a return point)
  rpSeek(w, 146);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_urnTake")), "picked up");
  // the markers by slot (the carrier moves to the end of RPMarks), slot 1 is hero 1, slot 2 hero 2
  const heroes = [1, 2].map((id) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === id));
  assert.ok(heroes[1].classes.has("RPCarry"), "slot 2 carries the urn");
  // as the stock minimap (user 2026-12-21: "the urn when sticking to the map button player it should show like this and
  // the circle should fill the bg"): the ring filled gold, the urn over its lower right
  const carryCss = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(carryCss, ".RPHero.RPCarry .RPHeroRing"), /background-color: #F5C518;/);
  // every hero's ring filled with his team's colour (user 2026-12-21: "I want all to be filled")
  assert.match(cssBody(carryCss, ".RPHero.RPTeam0 .RPHeroRing"), /background-color: #E8920C;/);
  assert.match(cssBody(carryCss, ".RPHero.RPTeam1 .RPHeroRing"), /background-color: #4D7FE0;/);
  assert.match(cssBody(carryCss, ".RPHeroUrn"), /margin-top: 16px;[\s\S]*soul_jar_marker_psd\.vtex/);
  const kids = heroes[1].children;
  assert.ok(kids[kids.length - 1].classes.has("RPHeroUrn"), "the urn drawn last, over the ring");
  const heroOrder = w.f("RPMarks").children.filter((c) => c.classes.has("RPHero"));
  assert.equal(heroOrder[heroOrder.length - 1], heroes[1], "the carrier drawn after the other heroes");
  assert.ok(!heroes[0].classes.has("RPCarry"));
  rpSeek(w, 201);
  const back = rpFeed(w).find((r) => r.classes.has("RPFeed_urnReturn"));
  assert.ok(back, "delivered");
  assert.equal(rpLabels(back, "RPFeedGoldN").length, 0, "no souls claimed: the demo does not give a return's souls");
  assert.ok(!heroes[1].classes.has("RPCarry"), "no carrier after the delivery");
  // at most five rows, top left (user 2026-12-21: "move kill feed at the top left ... limit the kill feed to 5 bars")
  rpSeek(w, 239);
  assert.ok(rpFeed(w).length <= 5, `${rpFeed(w).length} feed rows`);
  const feedCss = cssBody(read("panorama/styles/detailed_postgame/pg_replay.css"), ".RPFeed");
  assert.match(feedCss, /horizontal-align: left;/);
  // slot 5: Siphon Life cast at 90 s (an estimate from the game file's cooldown), the ultimate's own cooldown 100-160 s
  const abil = (i) => rpPanels(rpRow(w, 5), "RPAbil")[i];
  rpSeek(w, 92);
  assert.ok(abil(0).classes.has("RPCooling") && abil(0).classes.has("RPEst"), "estimated cooldown");
  assert.match(rpLabels(abil(0), "RPAbilCdN")[0].text, /^~\d+$/);
  rpSeek(w, 110);
  assert.ok(abil(3).classes.has("RPCooling") && !abil(3).classes.has("RPEst"), "the ultimate's exact cooldown");
  assert.equal(rpLabels(abil(3), "RPAbilCdN")[0].text, "50");
  assert.match(String(rpPanels(abil(3), "RPAbilCd")[0].style.clip), /^radial\(50% 50%, 0deg, 300deg\)$/);
  rpSeek(w, 170);
  assert.ok(!abil(3).classes.has("RPCooling"), "ready again");
  onlyEstimateNote(w.f("RPEvStatus").text, "nothing missing");
});

check("replay: hero statuses (op st) show on the map button (one main status: CUBE > STUN > SLEEP > SILENCE > ABILITY MOVEMENT) and as a strip on the roster row", () => {
  // How it could fail: the status job is asked before the cooldowns' (the page builds on the events' job and a blank page
  // would start the 16-query job again) or never; a span lands on the wrong slot, state or time (the notify row with a
  // blind flag taken for a stun's ability, the pre-death stun kept); the map button shows a lesser status over a cube or
  // a stun, or keeps a ring after it ends; the ability badge is missing or in the wrong team's colour; the strip lists
  // only the main one; the right-hand team's strip is not mirrored; RPCarry / RPLowHp / RPDying / RPFollow stop working
  // beside it; and a failed job (here: no demo for it) leaves the rows taller or throws.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
  w.show();
  w.advance(16000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.stPost && isStJob(w.web.stPost), "the status job was posted");
  assert.ok(w.web.posts.indexOf(w.web.stPost) > w.web.posts.indexOf(w.web.cdPost), "after the cooldowns' job");
  assert.equal(w.web.posts.filter((p) => isStJob(p)).length, 1, "asked once");
  assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 7 spans, 3 abilities/.test(l)), "decoded: 7 spans (the pre-death stun and the non-hero pawn left out)");
  const meta = replayMeta().match_info.players;
  const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
  const states = (p) => ["Stun", "Silence", "Sleep", "Cube", "Move"].filter((s) => p.classes.has(`RPSt${s}`));
  const badge = (p) => findAll(p, "Image").find((i) => i.classes.has("RPHeroStImg"));
  const chips = (slot) => rpPanels(rpRow(w, slot), "RPStChip").filter((c) => c.classes.has("RPStOn"));
  const chipN = (c) => rpLabels(c, "RPStN")[0].text;
  assert.ok(w.f("RPView").GetParent().classes.has("RPStRows"), "taller rows once the spans are in");
  rpSeek(w, 5);
  assert.deepEqual(states(hero(2)), [], "nothing before it starts");
  assert.equal(chips(2).length, 0);
  // slot 2 stunned 30-33 s, no ability known: the red ring and the glyph, no badge, the grey chip
  rpSeek(w, 31);
  assert.deepEqual(states(hero(2)), ["Stun"]);
  assert.ok(!hero(2).classes.has("RPStAb"), "the blind notify row names no stun ability");
  let c2 = chips(2);
  assert.equal(c2.length, 1);
  assert.ok(c2[0].classes.has("RPStMain") && c2[0].classes.has("RPStStun") && !c2[0].classes.has("RPStAb"));
  assert.match(chipN(c2[0]), /^[12]\.\d$/, `seconds left: ${chipN(c2[0])}`);
  // slot 5 under Mo & Krill's Combo (slot 8, Sapphire) 80-82.4 s: stun ring + the Combo's icon, ringed in Sapphire's colour
  rpSeek(w, 80.6);
  assert.deepEqual(states(hero(5)), ["Stun"]);
  assert.ok(hero(5).classes.has("RPStAb") && hero(5).classes.has("RPStBySapphire") && !hero(5).classes.has("RPStByAmber"));
  assert.match(badge(hero(5)).src || "", /grappler_combo/, "the Combo's icon");
  const c5 = chips(5);
  assert.equal(c5.length, 1);
  assert.ok(c5[0].classes.has("RPStBySapphire") && /grappler_combo/.test(findAll(c5[0], "Image")[0].src || ""));
  assert.match(chipN(c5[0]), /^1\.\d$/);
  // slot 3 cubed by slot 4 (Amber) 50-56 s, stunned inside 52-54 s: the button shows the cube, the strip both (cube first)
  rpSeek(w, 51);
  assert.deepEqual(states(hero(3)), ["Cube"]);
  assert.match(badge(hero(3)).src || "", /viscous_restorative_goo/, "the Cube badge");
  assert.ok(hero(3).classes.has("RPStByAmber"));
  assert.equal(chips(3).length, 1);
  rpSeek(w, 53);
  assert.deepEqual(states(hero(3)), ["Cube"], "a stun inside the cube does not take the button");
  const c3 = chips(3);
  assert.equal(c3.length, 2);
  assert.ok(c3[0].classes.has("RPStMain") && c3[0].classes.has("RPStCube") && c3[1].classes.has("RPStStun") && !c3[1].classes.has("RPStMain"));
  rpSeek(w, 55);
  assert.deepEqual(states(hero(3)), ["Cube"]);
  assert.equal(chips(3).length, 1, "the stun is over, the cube goes on");
  rpSeek(w, 57);
  assert.deepEqual(states(hero(3)), [], "ring gone with the cube");
  assert.equal(chips(3).length, 0);
  // slot 6 silenced by slot 7 (Sapphire) 100-103 s; slot 7 asleep 120-125 s with ability movement from 121-123 s: sleep wins
  rpSeek(w, 101);
  assert.deepEqual(states(hero(6)), ["Silence"]);
  assert.ok(hero(6).classes.has("RPStAb") && hero(6).classes.has("RPStBySapphire"));
  rpSeek(w, 122);
  assert.deepEqual(states(hero(7)), ["Sleep"], "sleep over ability movement");
  assert.deepEqual(chips(7).map((c) => ["Sleep", "Move"].find((s) => c.classes.has(`RPSt${s}`))), ["Sleep", "Move"], "both in the strip, the main one first");
  assert.ok(chips(7)[0].classes.has("RPStMain"));
  rpSeek(w, 124);
  assert.deepEqual(states(hero(7)), ["Sleep"]);
  assert.equal(chips(7).length, 1);
  // slot 1 died at 99.4 s: the stun before it was dropped (the pre-death pattern), nothing on the dead button
  rpSeek(w, 99);
  assert.deepEqual(states(hero(1)), []);
  // beside the other states: following a hero and the stun together keep both classes
  rpSeek(w, 31);
  const follow = rpRow(w, 2);
  follow.events.onactivate();
  w.advance(300);
  assert.ok(hero(2).classes.has("RPFollow") && hero(2).classes.has("RPStStun"), "follow and stun together");
  // the style sheet: the cube's pale blue square frame, the stun's red halo, rings kept, rows taller only with the strip
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(css, ".RPHero.RPStCube .RPHeroRing"), /border-radius: 6px;[\s\S]*border: 3px solid #cfeeff;/);
  assert.match(cssBody(css, ".RPHero.RPStStun .RPHeroStRing"), /visibility: visible;[\s\S]*#ff2a2a/);
  assert.match(cssBody(css, ".RPHero.RPStStun .RPHeroStMark"), /icon_stun\.vsvg/);
  // placed by margins, no zero-height holder (it drew nothing in the game, live 2026-12-21)
  assert.match(cssBody(css, ".RPHero"), /flow-children: none;/, "the button's parts are placed by their margins");
  assert.match(cssBody(css, ".RPHeroHp"), /margin-top: 42px;/, "the health bar stays under the ring");
  assert.match(cssBody(css, ".RPHeroUrn"), /margin-top: 16px;/, "the urn keeps its place");
  assert.ok(!/\.RPHeroSt \{/.test(css), "no zero-height status holder");
  assert.match(cssBody(css, ".RPStRows .RPRow"), /height: 108px;/);
  assert.match(cssBody(css, ".RPRowSt"), /visibility: collapse;/);
  assert.match(cssBody(css, ".RPTeamRight .RPRowSt"), /flow-children: left;/, "the right-hand strip mirrors");
  assert.match(cssBody(css, ".RPTeamRight .RPStChip"), /flow-children: left;/);
  for (const keep of [".RPHero.RPCarry .RPHeroRing", ".RPHero.RPLowHp .RPHeroRing", ".RPHero.RPDying .RPHeroRing", ".RPHero.RPFollow .RPHeroRing"]) {
    assert.ok(cssBody(css, keep), `${keep} still there`);
  }
  assert.ok(css.indexOf(".RPHero.RPStCube .RPHeroRing") > css.indexOf(".RPHero.RPLowHp .RPHeroRing"), "status rules after the ring rules");
  const kids = hero(2).children;
  assert.ok(kids[kids.length - 1].classes.has("RPHeroUrn"), "the urn is still drawn last");
  assert.ok(kids[0].classes.has("RPHeroStRing"), "the status ring first, under the hero's ring");
  assert.ok(kids.some((k) => k.classes.has("RPHeroStMark")) && kids.some((k) => k.classes.has("RPHeroStBadge")), "the glyph and the badge on the button");
  assert.equal(rpRow(w, 8).parent.classes.has("RPTeamRight"), true, "slot 8 is a right-hand row");
  assert.ok(rpPanels(rpRow(w, 8), "RPRowSt").length === 1 && rpPanels(rpRow(w, 2), "RPRowSt").length === 1, "a strip on every row");
  assert.ok(noBoardErrors(w));
});

check("replay: hero statuses of SP2 (relay op st version 2): the tier decides the main status (cube, ultimate, game-changing, other), then how much the state disables, then the later start; every new state shows; estimated ones are marked", () => {
  // How it could fail: a plain stun takes the button from an ultimate's state (severity before tier), an ultimate beats the
  // cube, a game-changing sleep loses to a plain stun, a state of SP2 is dropped (an unknown id), the start gaps of SP2 are
  // read as starts (every later record lands early), the strip is ordered differently from the button, an estimated state
  // looks exact (no marker, no "~" before its seconds), or the estimate runs past its base duration.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replaySt2Job() });
  w.show();
  w.advance(16000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.stPost && isStJob(w.web.stPost), "the status job was posted");
  assert.equal(w.web.stPost.queries.length, 3, "three queries, within the job's limits");
  assert.ok(w.web.stPost.queries[2].includes("ability_name") && w.web.stPost.queries[2].includes("ability_nurse_fear"), "the cast query names the cast-only abilities");
  assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 20 spans, 16 abilities/.test(l)), `decoded: ${w.logs.filter((l) => /hero statuses/.test(l))}`);
  const meta = replayMeta().match_info.players;
  const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
    findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
  const NAMES = ["Stun", "Silence", "Sleep", "Cube", "Move", "Curse", "Root", "Hex", "Chain", "Night", "Drag", "Pulldown", "Fear", "Blind", "Crow", "Disarm", "Bleed"];
  const states = (p) => NAMES.filter((s) => p.classes.has(`RPSt${s}`));
  const chips = (slot) => rpPanels(rpRow(w, slot), "RPStChip").filter((c) => c.classes.has("RPStOn"));
  const chipStates = (slot) => chips(slot).map((c) => NAMES.find((s) => c.classes.has(`RPSt${s}`)));
  const chipN = (c) => rpLabels(c, "RPStN")[0].text;
  const badge = (p) => findAll(p, "Image").find((i) => i.classes.has("RPHeroStImg"));
  const at = (slot, t, main, strip, why) => {
    rpSeek(w, t);
    assert.deepEqual(states(hero(slot)), main, `${why}: the button of slot ${slot} at ${t} s`);
    assert.deepEqual(chipStates(slot), strip, `${why}: the strip of slot ${slot} at ${t} s`);
  };
  // an ultimate's state beats a plain stun that is more disabling, also when the stun began later
  at(2, 31, ["Night"], ["Night"], "Eternal Night alone");
  at(2, 33, ["Night"], ["Night", "Stun"], "the ultimate over a plain stun (tier before severity)");
  assert.ok(chips(2)[0].classes.has("RPStMain") && !chips(2)[1].classes.has("RPStMain"));
  at(2, 36, ["Night"], ["Night"], "the stun is over");
  at(2, 39, [], [], "all over");
  // the cube beats an ultimate; the ultimate is back after it
  at(3, 49, ["Night"], ["Night"], "Eternal Night before the cube");
  at(3, 52, ["Cube"], ["Cube", "Night"], "the cube over the ultimate");
  at(3, 57, ["Night"], ["Night"], "after the cube");
  // a game-changing sleep beats a plain stun, which disables more
  at(4, 70.5, ["Sleep"], ["Sleep"], "Sleep Dagger alone");
  at(4, 71.5, ["Sleep"], ["Sleep", "Stun"], "game-changing over a plain stun");
  at(4, 72.5, ["Sleep"], ["Sleep"], "the stun is over");
  // the same tier: the state that disables more first (a plain stun over a plain silence), the silence after it
  at(5, 91, ["Silence"], ["Silence"], "a plain silence alone");
  at(5, 93, ["Stun"], ["Stun", "Silence"], "plain stun over plain silence (severity)");
  at(5, 94.5, ["Silence"], ["Silence"], "the stun is over");
  // the states the first page did not have
  at(6, 101, ["Curse"], ["Curse", "Silence"], "Apollo's curse over the silence that goes with it");
  assert.ok(hero(6).classes.has("RPStAb") && hero(6).classes.has("RPStBySapphire"), "the curse names Apollo's ultimate and its caster's team");
  at(7, 111, ["Root"], ["Root"], "root");
  assert.ok(hero(7).classes.has("RPStByAmber"), "Grasping Hands' caster is Amber");
  at(8, 121, ["Hex"], ["Hex"], "hex");
  at(9, 131, ["Chain"], ["Chain"], "chained, named by Chain Gang's cast");
  assert.ok(hero(9).classes.has("RPStAb") && hero(9).classes.has("RPStByAmber"), "the cast gives the ability and its caster");
  at(10, 140.5, ["Drag"], ["Drag"], "dragged");
  at(11, 151, ["Pulldown"], ["Pulldown"], "pulled down");
  assert.ok(hero(11).classes.has("RPStByAmber"), "the netshot cast's caster");
  at(12, 161, ["Fear"], ["Fear"], "fear");
  assert.ok(hero(12).classes.has("RPStByAmber"));
  // the estimated ones: marked on the button and in the strip, for their base duration only
  at(1, 171, ["Blind"], ["Blind"], "Sand Blast (estimated blind)");
  assert.ok(hero(1).classes.has("RPStEst"), "the button marks the estimate");
  assert.ok(chips(1)[0].classes.has("RPStEst") && /^~\d\.\d$/.test(chipN(chips(1)[0])), `the strip marks it: ${chipN(chips(1)[0])}`);
  assert.ok(!hero(2).classes.has("RPStEst"), "an exact state is not marked");
  at(1, 173, [], [], "Sand Blast ends after its base 2.5 s");
  at(2, 177, ["Crow"], ["Crow"], "Crow Familiar (estimated)");
  at(2, 180.5, [], [], "Crow Familiar ends after 5 s");
  at(3, 186, ["Disarm"], ["Disarm"], "Tail Whack (estimated disarm)");
  at(3, 187.5, [], [], "Tail Whack ends after 2 s");
  at(4, 192, ["Bleed"], ["Bleed"], "Serrated Knives (estimated bleed)");
  at(4, 196, [], [], "Serrated Knives ends after 5 s");
  // the exact ones carry no mark
  rpSeek(w, 33);
  assert.ok(!hero(2).classes.has("RPStEst") && !chips(2).some((c) => c.classes.has("RPStEst")));
  assert.ok(noBoardErrors(w));
  // the style sheet: a ring and a glyph for every new state, the stock icons only where the pack has them
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const STOCK = /^s2r:\/\/panorama\/images\/(hud\/modifiers\/icon_(bleed|disarm|invisible|tether|toxic)|icons\/properties\/condition_(chain|curse|immobilize|knockdown|shock)|hud\/icons\/skull)\.vsvg$/;
  for (const s of NAMES.slice(5)) {
    assert.match(cssBody(css, `.RPHero.RPSt${s} .RPHeroStRing`), /visibility: visible;[\s\S]*border: 4px solid #[0-9a-f]{6};/, s);
    const url = /url\("([^"]+)"\)/.exec(cssBody(css, `.RPHero.RPSt${s} .RPHeroStMark`));
    assert.ok(url && STOCK.test(url[1]), `${s}: a stock icon of the pack (${url && url[1]})`);
    assert.match(cssBody(css, `.RPStChip.RPSt${s} .RPStGlyph`), /wash-color: #[0-9a-f]{6};/, s);
  }
  assert.match(cssBody(css, ".RPHero.RPStEst .RPHeroStEst"), /visibility: visible;/, "the estimate's tilde");
  assert.match(cssBody(css, ".RPHero.RPStEst .RPHeroStRing"), /opacity: 0\.55;/, "a fainter ring");
});

check("replay: the status tiers are in the generated tables (ultimates 1, game-changing 2) and the priority is the documented one", () => {
  // How it could fail: the generator drops the tiers (every span is tier 3 and a stun always wins), the cube is not tier 0
  // in the mod, or an ultimate's id is missing.
  const tables = vm.runInNewContext(`${read("panorama/scripts/detailed_postgame/pg_replay_tables.js")}; RP_TABLES`);
  assert.ok(tables.tiers && Object.keys(tables.tiers).length > 60, "the tiers table");
  const tier = (id) => tables.tiers[id];
  for (const id of [ST2_IDS.night, 1917840730, 3762861984, 3427093887, 494112189, 3190606822]) assert.equal(tier(id), 1, `ultimate ${id}`);
  for (const id of [ST2_IDS.sleep, ST2_IDS.hands, ST2_IDS.hex, ST2_IDS.cart, 1074714947, 664285540]) assert.equal(tier(id), 2, `game-changing ${id}`);
  for (const id of [ST2_IDS.ground, ST2_IDS.barrel, ST2_IDS.sand, ST2_IDS.crow, ST2_IDS.tail, ST2_IDS.knives, 3788152387]) assert.equal(tier(id), undefined, `ordinary ${id}`);
  const js = read("panorama/scripts/detailed_postgame/pg_replay.js");
  assert.match(js, /const stTier = \(s, ab\) => \(s === 3 \? 0 : /, "the cube is tier 0 whatever its ability");
  assert.match(js, /const stOrder = \(a, b\) => a\.tier - b\.tier \|\| ST_SEV\[a\.s\] - ST_SEV\[b\.s\] \|\| b\.from - a\.from;/, "tier, severity, later start");
});

check("replay: SP1 still decodes (a page that answers version 1, or a hello without st2), and the version asked follows the hello", () => {
  // How it could fail: the decoder insists on SP2, SP1's start is read as a gap, the mod asks version 2 of a page that lacks
  // it, or the old page's states (stun, silence, sleep, cube, ability movement) stop showing.
  const saved = PAGE_SCRIPTS[PREFS_URL];
  const sp1Page = saved.replace('request.v === 2 ? "st2" : "st"', '"st"');
  assert.notEqual(sp1Page, saved, "the version switch is where the test expects it");
  const NAMES = ["Stun", "Silence", "Sleep", "Cube", "Move"];
  const run = (script, label) => {
    PAGE_SCRIPTS[PREFS_URL] = script;
    try {
      const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
      w.show();
      w.advance(16000);
      w.f("RPPlay").events.onactivate();
      assert.ok(w.logs.some((l) => /hero statuses for 200000001 in \d+ ms: 7 spans, 3 abilities/.test(l)), `${label}: decoded ${w.logs.filter((l) => /hero statuses/.test(l))}`);
      const meta = replayMeta().match_info.players;
      const hero = (slot) => findAll(w.f("RPMarks"), "Panel").find((p) => p.classes.has("RPHero") &&
        findAll(p, "CitadelHeroImage")[0].heroId === meta.find((x) => x.player_slot === slot).hero_id);
      const states = (p) => NAMES.filter((s) => p.classes.has(`RPSt${s}`));
      rpSeek(w, 31);
      assert.deepEqual(states(hero(2)), ["Stun"], label);
      rpSeek(w, 53);
      assert.deepEqual(states(hero(3)), ["Cube"], `${label}: the cube over the stun`);
      rpSeek(w, 122);
      assert.deepEqual(states(hero(7)), ["Sleep"], `${label}: sleep over ability movement`);
      assert.ok(noBoardErrors(w));
      return w;
    } finally {
      PAGE_SCRIPTS[PREFS_URL] = saved;
    }
  };
  run(sp1Page, "a page answering SP1");
  run(saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev,cd,tr,pt,st"'), "a hello without st2");
  const sp2 = run(saved, "the page");
  assert.ok(sp2.web.stPost.queries[1].includes("AbilityNotifyEvent") && !/status_impact" > 0/.test(sp2.web.stPost.queries[1]), "version 2 asks every notify row (Eternal Night's has no status_impact)");
});

check("replay: a status job that fails, or a page without op st, leaves the replay as it was (no strip, no taller rows, no error)", () => {
  // How it could fail: the failed job raises, the rows grow anyway, the gate waits for it, or the status line stays on.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(16000);
  assert.ok(w.web.stPost, "asked");
  assert.ok(w.logs.some((l) => /no hero statuses: nodemo/.test(l)), "the 404 is logged");
  assert.ok(w.logs.some((l) => /replay: begin \(all loaded\)/.test(l)), "the start gate did not wait for it");
  assert.ok(!w.f("RPView").GetParent().classes.has("RPStRows"), "rows as before");
  rpSeek(w, 31);
  assert.equal(findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero") && /RPSt(Stun|Cube|Sleep|Silence|Move)/.test([...p.classes].join(" "))).length, 0);
  assert.equal(rpPanels(rpRow(w, 2), "RPStChip").filter((c) => c.classes.has("RPStOn")).length, 0);
  onlyEstimateNote(w.f("RPEvStatus").text, "no status line");
  assert.ok(noBoardErrors(w));
  // a page from before op st (hello without it): never asked
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev,cd,tr,pt"');
  try {
    const old = replayWorld({ demo: replayDemo(), cdJob: replayCdJob(), stJob: replayStJob() });
    old.show();
    old.advance(16000);
    assert.ok(!old.web.stPost, "a page without op st is not asked");
    assert.ok(old.logs.some((l) => /no hero statuses: the replay page has no op st/.test(l)));
    assert.ok(noBoardErrors(old));
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
});

check("replay: the exact cooldowns come from a second demo job (op ev version 5) once the events are in, and replace the estimates", () => {
  // How it could fail: the cooldown job is never asked, or asked before the events (the page builds on their job); its
  // windows decode off (base 36 gaps and lengths) or land on the wrong slot or ability; an active item's cooldown is
  // missing; a page without it (no op cd) is asked anyway.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.cdPost && isCdJob(w.web.cdPost), "the cooldown job was posted");
  assert.ok(w.web.posts.indexOf(w.web.cdPost) > w.web.posts.indexOf(w.web.evPost), "after the events' job");
  assert.ok(w.logs.some((l) => /exact cooldowns for 200000001 in \d+ ms: \d+ ability \/ item records/.test(l)), "decoded");
  const ab = (i) => rpPanels(rpRow(w, 5), "RPAbil")[i];
  const n = (i) => rpLabels(ab(i), "RPAbilCdN")[0].text;
  rpSeek(w, 92);
  assert.ok(ab(0).classes.has("RPCooling") && !ab(0).classes.has("RPEst"), "Siphon Life's exact cooldown");
  assert.match(n(0), /^1[34]$/, `to 105 s (rescaled at 95 s, one window): ${n(0)}`);
  rpSeek(w, 160);
  assert.match(n(0), /^1[01]$/, `the second window to 170 s: ${n(0)}`);
  // Cold Front (no cast in the events: no estimate) is cooling from the demo alone
  rpSeek(w, 40);
  const tile = rpPanels(rpRow(w, 5), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  assert.ok(tile && tile.classes.has("RPCooling") && !tile.classes.has("RPEst"), "the active item's exact cooldown");
  assert.match(rpLabels(tile, "RPItemCdN")[0].text, /^2[23]$/, `its seconds left (to 62 s), no ~: ${rpLabels(tile, "RPItemCdN")[0].text}`);
  rpSeek(w, 70);
  assert.ok(!tile.classes.has("RPCooling") && rpLabels(tile, "RPItemCdN")[0].text === "", "over at 62 s");
  onlyEstimateNote(w.f("RPEvStatus").text, "nothing missing");
  assert.ok(noBoardErrors(w));
});

check("replay: exact charges count on the icon and the recharge shows only with none left; the ultimate is read with the rows' ticks", () => {
  // How it could fail: no counter on a charge ability (user 2026-12-21: "show the charges count on the ability icon"),
  // or a guessed one (~) while the demo has the count; the recharge sweeps while a charge is left; an ultimate whose start
  // the engine dates back or holds near ready (Ivy's Air Drop: start and end moved together while she takes damage)
  // merges into one long window (user: "the ivy ultimate is 400+s when it's just 100s").
  const meta = replayMeta();
  const learn = (slot, id) => meta.match_info.players.find((p) => p.player_slot === slot).items.push({ game_time_s: 10, item_id: id,
    upgrade_id: 0, sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 });
  learn(12, 1235098866);
  learn(7, 3503044146); // slot 7 = hero 8: Heavy Barrage
  const demo = replayDemo();
  const GST = 47.671875, tk = (t) => Math.round(t * 64);
  // slot 7's ultimate (controller entity 27; the match is 240 s): cast at 60 s with its start dated back to 30 s (ends
  // 130 s); held 3.5 s from ready from 139.5 s to 146.5 s (start and end + 1 s a row); cast again at 160 s (to 260 s)
  demo[8].push({ tick: tk(60), e: 27, s: GST + 30, en: GST + 130 });
  for (let k = 0; k <= 7; k++) demo[8].push({ tick: tk(139.5 + k), e: 27, s: GST + 43 + k, en: GST + 143 + k });
  demo[8].push({ tick: tk(160), e: 27, s: GST + 160, en: GST + 260 });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  const ab = (slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (slot, i) => rpLabels(ab(slot, i), "RPAbilCdN")[0].text;
  const chg = (slot, i) => rpLabels(ab(slot, i), "RPAbilChg")[0].text;
  rpSeek(w, 80);
  assert.equal(chg(12, 0), "2", "both charges, exact (no ~)");
  rpSeek(w, 105);
  assert.equal(chg(12, 0), "1");
  assert.ok(ab(12, 0).classes.has("RPCooling") && !ab(12, 0).classes.has("RPEst"), "the lockout between charges");
  assert.match(n(12, 0), /^[23]$/, `to 107.5 s, not the recharge to 128 s: ${n(12, 0)}`);
  rpSeek(w, 112);
  assert.ok(!ab(12, 0).classes.has("RPChgEmpty") || chg(12, 0) === "0", "none left");
  assert.equal(chg(12, 0), "0");
  rpSeek(w, 120);
  assert.match(n(12, 0), /^[89]$/, `none left: the recharge to 128 s: ${n(12, 0)}`);
  rpSeek(w, 130);
  assert.equal(chg(12, 0), "1");
  assert.ok(!ab(12, 0).classes.has("RPCooling"), "a charge left, its recharge to 156 s not swept");
  rpSeek(w, 160);
  assert.equal(chg(12, 0), "2");
  assert.ok(!ab(5, 0).classes.has("RPHasChg"), "no counter without charges");
  // slot 7's ultimate: ready before its cast, 70 s from it, the hold as its own few seconds, then the next cast
  rpSeek(w, 50);
  assert.ok(!ab(7, 3).classes.has("RPCooling"), "ready at 50 s: the start dated back to 30 s is not shown before the cast");
  rpSeek(w, 90);
  assert.ok(ab(7, 3).classes.has("RPCooling") && !ab(7, 3).classes.has("RPEst"));
  assert.match(n(7, 3), /^(39|40|41)$/, `to 130 s: ${n(7, 3)}`);
  rpSeek(w, 135);
  assert.ok(!ab(7, 3).classes.has("RPCooling"), "ready between 130 s and the hold");
  rpSeek(w, 143);
  assert.match(n(7, 3), /^[5-8]$/, `held to 150 s: ${n(7, 3)}`);
  rpSeek(w, 200);
  assert.match(n(7, 3), /^(59|60|61)$/, `the next cast, to 260 s (not one window from 30 s): ${n(7, 3)}`);
  assert.ok(noBoardErrors(w));
});

check("replay: troopers show as circles in their team's colour where the game's minimap has them, between its samples", () => {
  // How it could fail: no troopers (user 2026-12-21: "we need the minion to be shown as a circle"); a parked slot
  // shows at the map's edge; the teams swap; a trooper jumps from sample to sample instead of walking; the page is asked
  // for version 6 without its op tr.
  const w = replayWorld({ demo: replayDemo(), cdJob: replayCdJob() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  assert.ok(w.web.cdPost.queries.some(isTrQuery), "the trooper query rides on the cooldown job (version 6)");
  assert.ok(w.logs.some((l) => /troopers: \d+ tracks over \d+ samples/.test(l)), "decoded");
  const dots = () => findAll(w.f("RPTroopers"), "Panel").filter((p) => p.classes.has("RPTrooper") && p.style.visibility !== "collapse");
  rpSeek(w, 40);
  assert.equal(dots().length, 0, "none yet (the parked slot is not shown)");
  rpSeek(w, 55);
  assert.equal(dots().length, 1);
  assert.ok(dots()[0].classes.has("RPTeam0"), "Amber's");
  const x55 = parseFloat(dots()[0].style.x);
  rpSeek(w, 65);
  assert.equal(dots().length, 2);
  assert.equal(dots().filter((d) => d.classes.has("RPTeam1")).length, 1, "and Sapphire's");
  const amber = () => dots().find((d) => d.classes.has("RPTeam0"));
  const x65 = parseFloat(amber().style.x);
  assert.ok(x65 > x55 + 5, `walking east: ${x55} -> ${x65}`);
  rpSeek(w, 65.25);
  const mid = parseFloat(amber().style.x);
  rpSeek(w, 65.5);
  assert.ok(mid > x65 && mid < parseFloat(amber().style.x), "smooth between samples");
  rpSeek(w, 90);
  assert.equal(dots().length, 0, "gone after 80 s");
  assert.ok(noBoardErrors(w));
});

check("replay: Z draws with the mouse while a middle drag turns and W A S D move, X changes the colour, C takes a stroke away, CLEAR and a new match clear", () => {
  // How it could fail: Z or X do nothing (user 2026-12-21: "Z and X to toggle the drawing and colors"); drawing locks
  // the camera ("I don't want [that] when drawing it will limit your camera into a fix position"); the roles are not
  // "middle to move the camera and the move keys to pan and the mouse to draw": a left or right drag (DragStart) must
  // draw, a middle drag (none) turn and tilt, W A S D move; a stroke stays on the screen instead of on the map when the
  // camera moves; strokes carry over to another match.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  const pad = w.f("RPPad");
  const segs = () => findAll(w.f("RPDraw"), "Panel").filter((p) => p.classes.has("RPDrawSeg") && p.style.visibility !== "collapse");
  // a left or right drag: DragStart ~150 ms in
  const mouseDrag = (steps, ddx, ddy) => {
    pad.events.onmousedown();
    w.advance(150);
    pad.events.DragStart(pad, {});
    for (let i = 0; i < steps; i++) { w.mouse.x += ddx; w.mouse.y += ddy; w.advance(17); }
    pad.events.DragEnd(pad);
    w.advance(600);
  };
  // a middle drag: onmousedown, the moves, onmouseup, no DragStart
  const middle = (steps, ddx, ddy) => {
    pad.events.onmousedown();
    for (let i = 0; i < steps; i++) { w.mouse.x += ddx; w.mouse.y += ddy; w.advance(17); }
    pad.events.onmouseup();
    w.advance(600);
  };
  pad.events.onmousedown();
  pad.events.onmouseup();
  w.advance(100);
  w.press("key_z");
  assert.equal(w.f("RPDrawBtn").text, "ON (Z)");
  assert.match(w.f("RPHint").text, /DRAWING: DRAG TO DRAW .*MIDDLE DRAG: TURN AND TILT .*W A S D: MOVE/);
  const swatch = () => w.f("RPDrawSwatch").style.backgroundColor;
  const c0 = swatch();
  w.press("key_x");
  assert.notEqual(swatch(), c0, "X: the next colour");
  const cam0 = w.camera();
  // a left or right drag draws: a stroke from the press point, the map not turned
  mouseDrag(20, 8, 3);
  w.advance(1500);
  deq([w.camera().yaw, w.camera().pitch, w.camera().tx, w.camera().ty], [cam0.yaw, cam0.pitch, cam0.tx, cam0.ty], "drawing does not move the map");
  const n1 = segs().length;
  assert.ok(n1 >= 15, `a stroke of segments: ${n1}`);
  assert.equal(segs()[0].style.backgroundColor, swatch(), "in the chosen colour");
  // a middle drag while drawing turns and tilts (after the 320 ms wait for a DragStart), draws nothing
  const before = segs()[0].style.x + segs()[0].style.y;
  const yaw0 = w.camera().yaw;
  middle(40, 4, 0);
  w.advance(1500);
  assert.ok(w.camera().yaw < yaw0 - 5, `a middle drag turns while drawing: ${yaw0} -> ${w.camera().yaw}`);
  assert.equal(segs().length, n1, "and draws nothing");
  assert.notEqual(segs()[0].style.x + segs()[0].style.y, before, "the stroke turned with the map");
  // W moves the map while drawing
  const ty0 = w.camera().ty;
  w.press("key_w");
  w.advance(1500);
  assert.ok(w.camera().ty !== ty0, "W moves the map while drawing");
  assert.equal(segs().length, n1, "the stroke stays");
  // a DragStart that comes late (after the middle-button wait began a turn) draws, the turn undone
  const yaw1 = w.camera().yaw;
  pad.events.onmousedown();
  for (let i = 0; i < 22; i++) { w.mouse.x += 3; w.advance(17); }
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.x += 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - yaw1) < 0.05, `a late DragStart: the turn undone (${yaw1} -> ${w.camera().yaw})`);
  assert.ok(segs().length > n1, "and it draws");
  // C takes it away
  w.press("key_c");
  w.advance(300);
  assert.equal(segs().length, n1, "C: the last stroke away");
  // drawing off: a left or right drag turns again, a middle drag moves the map
  w.press("key_z");
  const yaw2 = w.camera().yaw;
  mouseDrag(10, 10, 0);
  w.advance(1500);
  assert.ok(Math.abs(w.camera().yaw - (yaw2 - 30)) < 0.05, `off: a drag turns: ${yaw2} -> ${w.camera().yaw}`);
  const t0 = w.camera();
  middle(30, -4, 0);
  w.advance(1500);
  assert.ok(w.camera().tx !== t0.tx || w.camera().ty !== t0.ty, "off: a middle drag moves the map");
  assert.equal(segs().length, n1);
  w.press("key_z");
  w.f("RPDrawClear").events.onactivate();
  w.advance(300);
  assert.equal(segs().length, 0, "CLEAR");
  // a stroke, then another match: gone
  mouseDrag(10, -10, 0);
  assert.ok(segs().length > 0);
  w.f("RPBind").__text = "200000002";
  w.advance(3000);
  assert.equal(segs().length, 0, "another match: the drawing is gone");
  assert.ok(noBoardErrors(w));
});

check("replay: Z keeps the camera's tilt; the burger button opens TRAILS, BUILDINGS, HEIGHT, DRAW and the markers' key, a press on the map closes it", () => {
  // How it could fail: Z puts the tilt back to 50 degrees (user 2026-12-21: "I dislike the camera change ... when on or
  // off the drawing"); the settings are not in the menu ("the settings button should open a burger menu and it will
  // have the trails building type and the drawing setting there"); the menu does not open or close.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  const pad = w.f("RPPad"), root = w.f("RPView").GetParent();
  // tilt by a drag (50 px up: +11 degrees), then Z twice
  pad.events.onmousedown();
  w.advance(100);
  pad.events.DragStart(pad, {});
  for (let i = 0; i < 10; i++) { w.mouse.y -= 5; w.advance(17); }
  pad.events.DragEnd(pad);
  w.advance(1500);
  const tilt = w.camera().pitch;
  assert.ok(Math.abs(tilt - 61) < 0.05, `tilted: ${tilt}`);
  w.press("key_z");
  w.advance(1500);
  assert.equal(w.camera().pitch, tilt, "Z on: the tilt stays");
  w.press("key_z");
  w.advance(1500);
  assert.equal(w.camera().pitch, tilt, "Z off: the tilt stays");
  // the menu
  const menu = w.f("RPMenu");
  assert.ok(!root.classes.has("RPMenuOpen"), "closed at first");
  for (const id of ["RPTrailMinus", "RPTrailLife", "RPTrailPlus", "RPShaderOn", "RPShaderOff", "RPCut", "RPDrawBtn", "RPDrawColor", "RPDrawClear"]) {
    assert.ok(menu.FindChildTraverse(id), `${id} is in the menu`);
  }
  assert.ok(!w.f("RPView").GetParent().FindChildTraverse("RPMapTools"), "no tools panel over the right team any more");
  w.f("RPMenuBtn").events.onactivate();
  assert.ok(root.classes.has("RPMenuOpen"), "the burger button opens it");
  w.f("RPMenuBtn").events.onactivate();
  assert.ok(!root.classes.has("RPMenuOpen"), "and closes it");
  w.f("RPMenuBtn").events.onactivate();
  w.f("RPDrawBtn").events.onactivate();
  assert.equal(w.f("RPDrawBtn").text, "ON (Z)", "the menu's DRAW button");
  assert.ok(root.classes.has("RPMenuOpen"), "using the menu keeps it open");
  pad.events.onmousedown();
  pad.events.onmouseup();
  w.advance(100);
  assert.ok(!root.classes.has("RPMenuOpen"), "a press on the map closes it");
  assert.ok(noBoardErrors(w));
});

check("replay: the chrome is the stock flat look: near-black grounds, no hairline box or soft shadow on the panels, orange title tags, cream text", () => {
  // How it could fail: a navy ground, a hairline border or a blurred box shadow comes back on the play bar, the menu, the status line,
  // the side rows, the feed or the rift bar; a pure white or neutral grey text colour; a title loses its orange tag (user 2026-12-22:
  // "overhaul the ui first to fit the theme of the base game style").
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  const flat = [".RPBar", ".RPMenu", ".RPStatus", ".RPRow", ".RPFeedRow", ".RPKothBar", ".RPBtn", ".RPIconBtn", ".RPAbilChg"];
  for (const sel of flat) {
    const body = cssBody(css, sel);
    assert.ok(body, `${sel} is styled`);
    assert.ok(!/(^|\n)\s*border\s*:/.test(body), `${sel} has no hairline box`);
    assert.ok(!/box-shadow/.test(body), `${sel} has no shadow`);
    for (const [, px] of body.matchAll(/border-radius:\s*(\d+)px/g)) assert.ok(Number(px) <= 5, `${sel}: a square corner, not ${px}px`);
  }
  for (const sel of [".RPBar", ".RPMenu", ".RPStatus", ".RPRow", ".RPFeedRow", ".RPKothBar", ".RPAbilChg"]) {
    assert.match(cssBody(css, sel), /background-color: #10130D[0-9a-fA-F]{2};/, `${sel}: a flat offBlack ground`);
  }
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.ok(!/#0b0d12|#0b1a18/i.test(rules), "no navy ground");
  assert.ok(!/(^|[;{\s])color:\s*(#fff(fff)?|ohWhite)\s*;/i.test(rules), "no pure white text");
  assert.ok(!/text-shadow:\s*0px 0px [1-9]\d*px/.test(rules), "text outlines are hard (ohShadow tokens), not blurred");
  const shadows = [...rules.matchAll(/([^{}]+)\{[^}]*box-shadow:\s*([^;]+);/g)].map((m) => `${m[1].trim()} => ${m[2].trim()}`);
  deq(shadows, [".RPDrawSeg => 0px 0px 0px 1px #10130Dcc"], "the only box shadow is the drawing line's hard 1 px outline");
  for (const sel of [".RPTitle", ".RPMenuTitle"]) {
    const body = cssBody(css, sel);
    assert.match(body, /background-color: #EC9719;/, `${sel}: an orange tag`);
    assert.match(body, /color: #10130D;/, `${sel}: near-black caps`);
    assert.match(body, /transform: skew\( -3deg \);/, `${sel}: tilted`);
  }
  assert.match(cssBody(css, ".RPSegBtn.RPOn"), /background-color: #EC9719;/, "the chosen button is the stock orange");
});

check("replay: snow in the stock xmas_2026_snow structure behind the map and over the overlay, piles on the panels, a setting that is kept, the sheet shipped as pg_snow.css", () => {
  // How it could fail: the layout includes the stock sheet itself (once the winter event is over the include fails and the whole replay
  // with it); a snow layer takes the mouse; snow shows without the sheet or with the setting off; the setting is not kept for the game
  // session or is not on by default (user 2026-12-22: snow behind the map, over the whole overlay, piles on panels, "a setting to turn
  // the snow off").
  const xml = read("panorama/layout/detailed_postgame/pg_replay.xml");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.ok(xml.includes('<include src="s2r://panorama/styles/detailed_postgame/pg_snow.vcss_c" />'), "the layout loads our copy of the stock snow sheet");
  const snowCss = read("panorama/styles/detailed_postgame/pg_snow.css");
  for (const sel of [".XmasSnow", ".XmasSnowLayer", ".XmasSnowTileIn", ".XmasSnowTileOut", ".XmasSnowFar .XmasFlake", ".XmasSnowMid .XmasFlake", ".XmasSnowNear .XmasFlake"]) assert.ok(cssBody(snowCss, sel), `pg_snow.css has ${sel}`);
  assert.match(snowCss, /@keyframes 'XmasSnowFallIn'/, "the stock fall");
  assert.equal((xml.match(/<Panel (?:id="RPSnow(?:Back|Front)" )class="RPSnow" hittest="false" hittestchildren="false">/g) || []).length, 2, "two layers, neither takes the mouse");
  assert.ok(xml.indexOf('id="RPSnowBack"') > 0 && xml.indexOf('id="RPSnowBack"') < xml.indexOf('id="RPView"'), "one behind the map");
  assert.ok(xml.indexOf('id="RPSnowFront"') > xml.indexOf('id="RPMenu"'), "one after the menu, over everything");
  assert.ok(xml.indexOf('id="RPSnowFront"') > xml.lastIndexOf('class="RPBar"'));
  assert.equal((xml.match(/<Panel class="XmasSnow" hittest="false" hittestchildren="false">/g) || []).length, 2, "the stock root, twice");
  for (const layer of ["Far", "Mid", "Near"]) {
    assert.equal((xml.match(new RegExp(`class="XmasSnowLayer XmasSnow${layer}"`, "g")) || []).length, 2, `${layer} layer, twice`);
  }
  for (const tile of ["In", "Out"]) assert.equal((xml.match(new RegExp(`class="XmasSnowTile XmasSnowTile${tile}"`, "g")) || []).length, 6, `${tile} tiles`);
  assert.equal((xml.match(/class="XmasFlake F\d+"/g) || []).length, 2 * 2 * (16 + 12 + 8) + 1, "every flake, and the probe");
  const caps = (xml.match(/<Panel class="RPSnowCaps" hittest="false" hittestchildren="false">/g) || []).length;
  assert.equal(caps, 5, "piles on the play bar, the menu, the status line and both teams");
  assert.ok((xml.match(/class="XmasSnowCap XmasSnowPile[LMS] RPCap[ABCD]"/g) || []).length >= 10, "piles, as on the ESC menu's QUIT button");
  assert.ok((xml.match(/class="XmasSnowLump S\d"/g) || []).length >= 40, "each made of lumps");
  assert.match(cssBody(css, ".RPSnow"), /visibility: collapse;/, "hidden while the SNOW setting is off");
  assert.match(cssBody(css, ".RPRoot.RPSnowShow .RPSnow"), /visibility: visible;/);
  assert.match(cssBody(css, ".RPSnowCaps"), /ignore-parent-flow: true;[\s\S]*margin-top: -12px;/, "piles sit on the panel's top edge");
  assert.match(cssBody(css, ".RPRoot.RPSnowShow .RPSnowCaps"), /visibility: visible;/);
  assert.ok(!/xmas|XmasSnow/i.test(css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\.RPSnowCaps[\s\S]*$/, "")), "the sheet restyles no stock snow panel");
  // on by default, with no wait for the probe (the sheet ships with the page)
  const v = replayWorld();
  v.f("RPSnowProbe").actuallayoutwidth = 3;
  v.show();
  v.advance(1000);
  const vroot = v.f("RPView").GetParent();
  assert.ok(vroot.classes.has("RPSnowShow"), "snow on by default");
  assert.ok(!v.f("RPSnowSet").classes.has("RPHidden") && v.f("RPSnowOn").classes.has("RPOn") && !v.f("RPSnowOff").classes.has("RPOn"));
  v.f("RPSnowOff").events.onactivate();
  assert.ok(!vroot.classes.has("RPSnowShow"), "OFF turns the layers and the piles off");
  assert.equal(v.harness.shared.pgReplaySnow, false, "the choice outlives the page");
  assert.ok(v.f("RPSnowOff").classes.has("RPOn") && !v.f("RPSnowOn").classes.has("RPOn"));
  v.f("RPSnowOn").events.onactivate();
  assert.ok(vroot.classes.has("RPSnowShow"));
  assert.equal(v.harness.shared.pgReplaySnow, true);
  assert.ok(noBoardErrors(v));
});

check("replay: the play bar marks buildings destroyed and rejuvenators taken with their stock icons, urns delivered, and the dead heroes' faces only while hovered (it grows)", () => {
  // How it could fail: only deaths and objectives are marked (user 2026-12-21: "the playbar markers should also [show]
  // player died, rejuv claimed, buildings destroyed and urn deposited"); a mark in the wrong team's colour or place.
  // The synthetic demo: slot 1 (Amber) killed at 99.4 s; rejuvenators taken by slot 3 (Amber) at 130 s and slot 9
  // (Sapphire) at 131 s; Amber's lane-1 Guardian down at 150 s; Amber delivers the urn at 200 s (the match is 240 s).
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(12000);
  const marks = (cls) => findAll(w.f("RPTicks"), "Panel").filter((p) => p.classes.has(cls));
  const at = (p) => parseFloat(p.style.x);
  // user 2026-12-21: "the rejuv icon being claimed and the hero icon to mark their death ... on hover on the playbar it
  // expands a bit ... when not on hover it will not show heroes icon ... only the buildings icon and rejuv"
  const kills = marks("RPTickKill");
  assert.equal(kills.length, 1);
  assert.ok(kills[0].classes.has("RPTeam1") && Math.abs(at(kills[0]) - 99.4 / 2.4) < 0.3, `Sapphire's kill at 99.4 s: ${kills[0].style.x}`);
  assert.ok(kills[0].parent.classes.has("RPLane1"), "in Sapphire's half");
  const face = findAll(kills[0], "CitadelHeroImage")[0];
  assert.ok(face && face.heroId === 1 && kills[0].classes.has("RPVictim0"), "slot 1's face (hero 1) in Amber's ring");
  const objs = marks("RPTickObj");
  assert.equal(marks("RPTickGem").length, 0, "no diamonds");
  const guardian = objs.find((p) => Math.abs(at(p) - 150 / 2.4) < 0.3);
  assert.ok(guardian && guardian.classes.has("RPTeam1") && guardian.classes.has("RPT1") && guardian.classes.has("RPOwner0") &&
    guardian.children.length === 0, "Amber's Guardian at 150 s: the Guardian's portrait in Amber's ring, on Sapphire's side");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  // user 2026-12-21: "use the buildings icon into the base game icons ... also the urn should use the base icon"
  assert.match(cssBody(css, ".RPTick.RPTickObj.RPT1"), /npcs\/tier_1_boss_psd\.vtex/);
  assert.match(cssBody(css, ".RPTick.RPTickObj.RPTitan"), /npcs\/patron_psd\.vtex/);
  assert.match(cssBody(css, ".RPTickUrn"), /minimap\/soul_jar_marker_psd\.vtex/);
  assert.match(cssBody(css, ".RPTickRejuv"), /minimap\/rejuv_crystal_psd\.vtex/);
  // the faces: hidden on the bar, shown with the bar grown while it is hovered
  assert.match(cssBody(css, ".RPTick.RPTickKill"), /opacity: 0;/);
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPTick.RPTickKill"), /opacity: 1;/);
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPBar"), /height: 104px;/, "the hovered bar grows");
  assert.match(cssBody(css, ".RPRoot.RPBarHover .RPTrack"), /height: 84px;/);
  // only the time track's hover grows it (user 2026-12-21: "the expand ... should happen when hover on the play bar duration")
  const root = w.f("RPView").GetParent();
  assert.ok(!root.classes.has("RPBarHover"));
  w.f("RPTrack").events.onmouseover();
  assert.ok(root.classes.has("RPBarHover"), "over the track: grown");
  w.f("RPTrack").events.onmouseout();
  assert.ok(!root.classes.has("RPBarHover"), "off the track: back");
  assert.match(read("panorama/layout/detailed_postgame/pg_replay.xml"), /<Panel class="RPBar" hittest="false">/, "the rest of the bar does not");
  const rejuv = marks("RPTickRejuv");
  assert.equal(rejuv.length, 2, "two rejuvenators");
  assert.ok(rejuv.some((p) => p.classes.has("RPTeam0") && Math.abs(at(p) - 130 / 2.4) < 0.3), "Amber's at 130 s");
  assert.ok(rejuv.some((p) => p.classes.has("RPTeam1") && Math.abs(at(p) - 131 / 2.4) < 0.3), "Sapphire's at 131 s");
  const urn = marks("RPTickUrn");
  assert.equal(urn.length, 1);
  assert.ok(urn[0].classes.has("RPTeam0") && Math.abs(at(urn[0]) - 200 / 2.4) < 0.3, `Amber's urn at 200 s: ${urn[0].style.x}`);
  assert.ok(w.logs.some((l) => /markers: 1 kills, \d+ buildings, 2 rejuvenators, 1 urns/.test(l)), "logged");
  assert.ok(noBoardErrors(w));
});

check("replay: a trail runs through its player's button, at his height (a player up on a roof)", () => {
  // How it could fail: the trail stays at street level while the button stands at the player's height, so in the 3D
  // view it drifts away from him (user 2026-12-21: "the trails should also follow the player buttons").
  // Slot 3 is up at 1500 from 100 s to 140 s (the demo's heights; the street is 256).
  const w = replayWorld({ demo: replayDemo() });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate(); // pause
  rpSeek(w, 120);
  findAll(rpRow(w, 3), "Button").find((b) => b.classes.has("RPRowBar")).events.onactivate();
  w.advance(300);
  const segs = findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailSeg") && p.style.visibility !== "collapse");
  assert.ok(segs.length > 5, `slot 3's trail: ${segs.length} segments`);
  // the newest segment's far end (its centre + half its length along its angle) is the button's centre
  const end = (sg) => {
    const w0 = parseFloat(sg.style.width), a = Number(/rotateZ\((-?[\d.]+)deg\)/.exec(sg.style.transform)[1]) * Math.PI / 180;
    const cx = parseFloat(sg.style.x) + w0 / 2, cy = parseFloat(sg.style.y) + 3, half = (w0 - 2) / 2;
    return [[cx + half * Math.cos(a), cy + half * Math.sin(a)], [cx - half * Math.cos(a), cy - half * Math.sin(a)]];
  };
  const hero = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"))[2];
  const hc = [parseFloat(hero.style.x) + 20, parseFloat(hero.style.y) + 23];
  const best = Math.min(...segs.flatMap((sg) => end(sg).map(([x, y]) => Math.hypot(x - hc[0], y - hc[1]))));
  assert.ok(best < 3, `the trail reaches the button (${best.toFixed(1)} px off)`);
  assert.ok(noBoardErrors(w));
});

check("replay: without the exact windows an ultimate's merged rows never outgrow its cooldown", () => {
  // How it could fail: the EV rows (no ticks) of a held ultimate chain into one window of several hundred seconds
  // (Ivy's Air Drop read 676.6 .. 1149.8 in 150434964).
  const demo = replayDemo();
  const GST = 47.671875, tk = (t) => Math.round(t * 64);
  // slot 7 (hero 8, Heavy Barrage learned at 10 s: 200 s): rows every 20 s, each a full cooldown from its start, so
  // each starts inside the one before (the old merge: one window 20 .. 320 s)
  const meta = replayMeta();
  meta.match_info.players.find((p) => p.player_slot === 7).items.push({ game_time_s: 10, item_id: 3503044146, upgrade_id: 0,
    sold_time_s: 0, flags: 0, imbued_ability_id: 0, upgrade_info: 1 << 16 });
  for (let k = 0; k < 6; k++) demo[8].push({ tick: tk(20 + 20 * k), e: 27, s: GST + 20 + 20 * k, en: GST + 220 + 20 * k });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w.show();
  w.advance(12000);
  w.f("RPPlay").events.onactivate();
  const ult = rpPanels(rpRow(w, 7), "RPAbil")[3];
  const T = vm.runInNewContext(read("panorama/scripts/detailed_postgame/pg_replay_tables.js") + "; RP_TABLES");
  const longest = Math.max(...T.abilities[T.heroes["8"][3]][1]);
  let most = 0;
  for (let t = 20; t <= 235; t += 5) {
    rpSeek(w, t);
    const v = Number(rpLabels(ult, "RPAbilCdN")[0].text.replace("~", "")) || 0;
    if (v > most) most = v;
  }
  assert.ok(most > 0 && most <= longest + 5, `the longest countdown ${most} s, the cooldown ${longest} s`);
  assert.ok(noBoardErrors(w));
});

check("replay: estimated cooldowns apply the items' cooldown reduction and duration, start when the channel ends, and count charges", () => {
  // How it could fail: an item's cooldown reduction or duration is ignored (user 2026-12-20: "if the player has a
  // cooldown or duration increase the ability cooldown should be applied"); the sweep starts at the cast of an ability
  // whose cooldown waits for its channel ("the cooldown does not start [at the cast], only when casting is done"); a
  // charge ability shows a cooldown while it still has a charge, or none once it has none.
  const meta = replayMeta();
  const pl = (slot) => meta.match_info.players.find((p) => p.player_slot === slot);
  const buy = (slot, t, id, info) => pl(slot).items.push({ game_time_s: t, item_id: id, upgrade_id: 0, sold_time_s: 0, flags: 0,
    imbued_ability_id: 0, upgrade_info: info || 0 });
  // slot 6 plays hero 88 (Hexing Brew 2003165630: cooldown 28 s, 1 s channel, the cooldown from the channel's end,
  // the channel x the ability duration items); Improved Cooldown (20 %) and Superior Duration (+28 %) from 50 s
  pl(6).hero_id = 88;
  pl(6).items = [];
  buy(6, 10, 2003165630, 1 << 16);
  buy(6, 50, 3261353684);
  buy(6, 50, 2717651715);
  // slot 12 (hero 14): Explosive Barrel (1235098866: 2 charges at levels 1 and 2, 3 from the second upgrade, 28 s each,
  // 7.5 s between charges); slot 6 also uses Cold Front (an active item, 25 s) at 140 s
  buy(12, 10, 1235098866, 1 << 16);
  buy(6, 20, 1976391348);
  const demo = replayDemo();
  const h = (s) => (5 << 14) | (100 + s);
  demo[6].push({ tick: 100 * 64, p: h(6), c: h(6), n: "ability_baba_hexing_brew" },
    { tick: 100 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" }, { tick: 102 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" },
    { tick: 140 * 64, p: h(6), c: h(6), n: "upgrade_cold_front" });
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w.show();
  w.advance(9000);
  w.f("RPPlay").events.onactivate(); // pause
  const ab = (slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (slot, i) => rpLabels(ab(slot, i), "RPAbilCdN")[0].text;
  // Hexing Brew: channelling from 100 s, the cooldown from 101 + 1 x 1.28 = 101.28 s for 28 x 0.8 = 22.4 s (to 123.68)
  rpSeek(w, 100.5);
  assert.ok(ab(6, 2).classes.has("RPActive") && !ab(6, 2).classes.has("RPCooling"), "channelling: lit, no sweep yet");
  assert.equal(n(6, 2), "");
  rpSeek(w, 110);
  assert.ok(ab(6, 2).classes.has("RPCooling") && ab(6, 2).classes.has("RPEst"), "then its cooldown");
  // (the demo's clock is calibrated on the kill, about half a second off the ticks: a second either way)
  assert.match(n(6, 2), /^~1[45]$/, `28 s less 20 %, from the channel's end (13.68 s left): ${n(6, 2)}`);
  rpSeek(w, 125);
  assert.ok(!ab(6, 2).classes.has("RPCooling"), "ready at 123.7 s, not 128 s or 129 s");
  // Explosive Barrel: used at 100 s and 102 s; between charges 7.5 s; no charge left until 128 s, the second at 156 s.
  // The counter (user 2026-12-21: "show the charges count on the ability icon"), ~ as estimated
  const chg = (slot, i) => rpLabels(ab(slot, i), "RPAbilChg")[0];
  rpSeek(w, 99);
  assert.ok(ab(12, 0).classes.has("RPHasChg") && chg(12, 0).text === "~2", `both charges: ${chg(12, 0).text}`);
  assert.ok(!ab(6, 2).classes.has("RPHasChg") && chg(6, 2).text === "", "no counter on an ability without charges");
  rpSeek(w, 105);
  assert.ok(ab(12, 0).classes.has("RPCooling"), "the lockout between charges");
  assert.match(n(12, 0), /^~[56]$/, n(12, 0));
  assert.equal(chg(12, 0).text, "~0");
  assert.ok(ab(12, 0).classes.has("RPChgEmpty"), "none left: the counter in red");
  rpSeek(w, 115);
  assert.match(n(12, 0), /^~1[34]$/, `no charge left: the first is back at 128 s: ${n(12, 0)}`);
  rpSeek(w, 130);
  assert.ok(!ab(12, 0).classes.has("RPCooling"), "a charge is back");
  assert.equal(chg(12, 0).text, "~1");
  rpSeek(w, 160);
  assert.equal(chg(12, 0).text, "~2", "the second at 156 s");
  // Cold Front at 140 s, no exact windows: the estimate (25 s) with its seconds left on the tile, and a flash when used
  const cold = () => rpPanels(rpRow(w, 6), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  rpSeek(w, 140.2);
  assert.ok(cold().classes.has("RPCast"), "used: the tile flashes");
  rpSeek(w, 150);
  assert.ok(cold().classes.has("RPCooling") && cold().classes.has("RPEst") && !cold().classes.has("RPCast"), "cooling, estimated");
  assert.match(rpLabels(cold(), "RPItemCdN")[0].text, /^~1[56]$/, `25 s from 140 s: ${rpLabels(cold(), "RPItemCdN")[0].text}`);
  rpSeek(w, 170);
  assert.ok(!cold().classes.has("RPCooling") && rpLabels(cold(), "RPItemCdN")[0].text === "", "ready at 165 s");
  assert.ok(noBoardErrors(w));
});

check("replay: side panels show learned abilities with their upgrades, the items owned, low health, and the trail colour bar", () => {
  // How it could fail: an ability shows learned before its buy or keeps the wrong level (upgrade_info is a mask, not
  // a count); a sold item stays; the low-health flash misses the map icon or the face; a trail draws for a player who
  // did not ask for one, ignores the lifetime, or does not go away.
  const w = replayWorld();
  w.show();
  w.advance(2000);
  w.f("RPPlay").events.onactivate();
  const row = rpRow(w, 5);
  const abil = rpPanels(row, "RPAbil");
  assert.equal(abil.length, 4, "four abilities");
  rpSeek(w, 5);
  assert.ok(abil.every((a) => !a.classes.has("RPLearned")), "nothing learned at 5 s");
  rpSeek(w, 30);
  assert.ok(abil[0].classes.has("RPLearned") && !abil[3].classes.has("RPLearned"));
  assert.equal(rpPanels(abil[0], "RPPip").length, 0, "no upgrade pips (user 2026-12-21: removed; the rim shows the upgrades)");
  const tiles = () => rpPanels(row, "RPItem").filter((p) => p.style.visibility !== "collapse");
  assert.equal(tiles().length, 1, "Cold Front owned");
  assert.ok(tiles()[0].classes.has("RPCatSpirit"));
  assert.equal(findAll(tiles()[0], "Image")[0].src, "file://{images}/items/spirit/cold_front.psd");
  // the stock HUD's button (user 2026-12-21: "the abilities on the side panel should be like the base game"): the light
  // frame, the art washed dark on it, the key number 1-4 under it; the frame's notched rim with two upgrades
  deq(abil.map((a) => rpPanels(a, "RPAbilFrame").length), [1, 1, 1, 1], "a frame each");
  deq(abil.map((a) => findAll(a, "Label").find((l) => l.classes.has("RPAbilKeyN")).text), ["1", "2", "3", "4"], "the key numbers");
  const css = read("panorama/styles/detailed_postgame/pg_replay.css");
  assert.match(cssBody(css, ".RPAbilFrame"), /ability_frame_0\.vsvg[\s\S]*wash-color: #e8e4ea;/, "the stock frame in keybindBGColor");
  assert.match(cssBody(css, ".RPAbil.RPLearned .RPAbilImg"), /wash-color: #10130D;/, "the art in offBlack");
  assert.ok(!abil[0].classes.has("RPTier1") && !abil[0].classes.has("RPTier2") && !abil[0].classes.has("RPTier3"), "plain rim before the upgrades");
  // one upgrade shows the first notch, ability_frame_1 (user 2026-12-22: "where's the t1 level ability ring?")
  assert.match(cssBody(css, ".RPAbilRing"), /ability_static_frame_border\.vsvg[\s\S]*visibility: collapse;/, "the stock dashed ring, hidden before the upgrades");
  assert.match(css, /\.RPAbil\.RPTier1 \.RPAbilRing, \.RPAbil\.RPTier2 \.RPAbilRing, \.RPAbil\.RPTier3 \.RPAbilRing \{ visibility: visible; \}/, "the ring from one upgrade on, stacked with the notches");
  deq(abil.map((a) => rpPanels(a, "RPAbilRing").length), [1, 1, 1, 1], "a ring each");
  rpSeek(w, 65);
  assert.ok(abil[0].classes.has("RPTier2") && !abil[0].classes.has("RPTier1") && !abil[0].classes.has("RPTier3"), "the notched rim with two upgrades");
  assert.ok(abil[3].classes.has("RPLearned"), "the ultimate at 60 s");
  rpSeek(w, 210);
  assert.equal(tiles().length, 0, "sold at 200 s");
  // low health (slot 2 at 20 % from 50 s to 59 s): the stock flash on the map icon and the face
  const heroes = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPHero"));
  rpSeek(w, 55);
  assert.ok(heroes[1].classes.has("RPLowHp") && rpRow(w, 2).classes.has("RPLowHp"), "low at 55 s");
  assert.ok(!heroes[0].classes.has("RPLowHp"));
  rpSeek(w, 65);
  assert.ok(!heroes[1].classes.has("RPLowHp") && !rpRow(w, 2).classes.has("RPLowHp"), "fine at 65 s");
  // trails: slot 1's colour bar turns his trail on, 20 s of path; 15 s is shorter; off again
  const segs = () => findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailSeg") && p.style.visibility !== "collapse");
  rpSeek(w, 60);
  assert.equal(segs().length, 0, "no trail until asked");
  const bar = findAll(rpRow(w, 1), "Button").find((b) => b.classes.has("RPRowBar"));
  assert.equal(bar.style.backgroundColor, "#FF410D", "slot 1's colour");
  assert.equal(findAll(rpRow(w, 7), "Button").find((b) => b.classes.has("RPRowBar")).style.backgroundColor, "#1A9FFF");
  bar.events.onactivate();
  w.advance(200);
  assert.ok(rpRow(w, 1).classes.has("RPTrailOn"));
  const n20 = segs().length;
  assert.ok(n20 >= 18 && n20 <= 21, `20 s of trail: ${n20} segments`);
  const dots = findAll(w.f("RPTrails"), "Panel").filter((p) => p.classes.has("RPTrailDot") && p.style.visibility !== "collapse");
  assert.equal(dots.length, n20, "a dot on each second");
  assert.equal(dots[0].style.backgroundColor, "#FF410D");
  assert.match(String(segs()[0].style.backgroundColor), /^gradient\(linear, 0% 0%, 0% 100%, from\(#FF410D00\), color-stop\(0\.5, #FF410D\), to\(#FF410D00\)\)$/);
  assert.match(String(segs()[0].style.transform), /^rotateZ\(-?[\d.]+deg\)$/);
  assert.equal(w.f("RPTrailLife").text, "20 S");
  w.f("RPTrailMinus").events.onactivate();
  w.advance(200);
  assert.equal(w.f("RPTrailLife").text, "15 S");
  assert.ok(segs().length < n20 && segs().length >= 13, `15 s: ${segs().length}`);
  for (let i = 0; i < 12; i++) w.f("RPTrailPlus").events.onactivate();
  w.advance(200);
  assert.equal(w.f("RPTrailLife").text, "ALL");
  assert.ok(segs().length >= 55, `the whole path so far: ${segs().length}`);
  bar.events.onactivate();
  w.advance(200);
  assert.equal(segs().length, 0, "off again");
});

check("replay: the map shows every building where the game has it, the mid-boss pit and the bridge buff timers; no demo is said", () => {
  // How it could fail: a building kind or position is lost (30 of them, from the demo's entities); the bridge timer
  // counts from the wrong clock; a match without a demo leaves the feed silently short.
  // 400 s long (the paths stop at 240 s), so the first bridge buffs (5:00) fall inside it
  const meta = replayMeta();
  meta.match_info.duration_s = 400;
  const w = replayWorld({ api: { [REPLAY_ID]: meta } });
  w.show();
  w.advance(3000);
  const objs = findAll(w.f("RPMarks"), "Panel").filter((p) => p.classes.has("RPObj"));
  assert.equal(objs.length, 30, "6 Guardians, 6 Walkers, 12 Base Guardians, 4 Shrines, 2 Patrons");
  // sized like the stock minimap's buttons (40, 64, 40, 32, 80 px beside its 807 px map) on this map
  for (const [cls, n, px] of [["RPT1", 6, 40], ["RPT2", 6, 64], ["RPBase", 12, 40], ["RPShrine", 4, 32], ["RPTitan", 2, 80]]) {
    const some = objs.filter((p) => p.classes.has(cls));
    assert.equal(some.length, n, cls);
    for (const p of some) assert.equal(p.style.width, `${Math.round(px * RP_M / 807)}px`, `${cls} size`);
  }
  assert.equal(rpPanels(w.f("RPMarks"), "RPPit")[0].style.height, `${Math.round(64 * RP_M / 807)}px`, "the mid-boss pit's size");
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 100, 400);
  const bridges = rpPanels(w.f("RPMarks"), "RPBridge");
  assert.equal(bridges.length, 2);
  assert.deepEqual(rpTimers(w).slice(1, 3), ["3:20", "3:20"], "first buffs at 5:00");
  assert.ok(bridges.every((b) => !b.classes.has("RPBridgeUp")));
  rpSeek(w, 310, 400);
  assert.ok(bridges.every((b) => b.classes.has("RPBridgeUp")), "waiting at 5:10 (nobody near)");
  assert.deepEqual(rpTimers(w).slice(1, 3), ["", ""]);
  // the metadata's mid-boss kill (no demo): down with its respawn time
  rpSeek(w, 130, 400);
  const pit = rpPanels(w.f("RPMarks"), "RPPit")[0];
  assert.ok(pit.classes.has("RPPitDown"));
  assert.equal(rpTimers(w)[0], "6:58");
  assert.match(w.f("RPEvStatus").text, /^NO DEMO FOR THIS MATCH/);
  // the feed without the demo: the kill and the objective from the metadata
  rpSeek(w, 100, 400);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_kill")));
  rpSeek(w, 151, 400);
  assert.ok(rpFeed(w).some((r) => r.classes.has("RPFeed_obj")), "the Guardian's row");
});

// ---------------------------------------------------------------- standalone pak (pak11)

// The MATCH REPLAY page's images (gen-replay-map.py) and its carousel screen in the page override (the last screen).
const REPLAY_IMAGES = ["rp_ground", "rp_lanes", "rp_nav"].concat(Array.from({ length: 47 }, (_, t) => `rp_vol_${t}`)).concat(...Array.from({ length: 11 }, (_, i) =>
  [`rp_roof_${String(i + 1).padStart(2, "0")}`, `rp_wall_${String(i + 1).padStart(2, "0")}`]));
const REPLAY_SCREEN = '\t\t\t\t\t<Panel id="ReplayScreen" class="PostGameScreen Replay" acceptsfocus="true" navclass="MatchReplay" navtooltip="Match Replay">\n' +
  '\t\t\t\t\t\t<Panel class="ScoreboardBackground" />\n\t\t\t\t\t</Panel>\n';

const SHIPPED = (() => {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(path.join(MODULE, "panorama"), full).replace(/\\/g, "/"));
    }
  };
  walk(path.join(MODULE, "panorama"));
  return out.sort();
})();

// Stat timeline (user 2026-11-23): hovering the lead graph shows the board at that graph column. The mock
// tooltips follow the live 6864 probe (detailed_postgame/live/20261123-graph-probe-6864.log): general graphs list every player
// by colour bar only (0 left out; 20261123-tooltip-rows-probe-6864.log), Souls by Source and Damage Breakdown are per picked button.
// world: items (p, k) => sets p.items (the icons' names), api (m) => deadlock-api's matches, apiDown.
function timelineWorld(extra = {}, world = {}) {
  const m = pgMatch(121685912);
  if (world.items) m.teams.flat().forEach(world.items);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const duration = m.minutes * 60 + m.seconds;
  const w = boardWorld({ graph: Object.assign({ duration, souls: totals, timeline: true, sides: "button", lag: 1,
    // other ids than the live ones: the board must find each graph by its dropdown label
    typeIds: { Kills: 21, Deaths: 22, Healing: 23, "Souls by Source": 24, "Damage Breakdown": 25, "Healing by Type": 26 } }, extra), api: world.api ? world.api(m) : {} });
  if (world.apiDown) w.web.apiDown = true;
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const players = m.teams.flat();
  const cols = w.columns();
  const cell = (k, key) => {
    const box = findAll(cols[k], "Panel").find((p) => p.classes.has(`NSCell_${key}`));
    return { box, text: box.children[0].__text };
  };
  const strips = () => w.boardHost().FindChildTraverse("NSGraphStrips").children;
  const timeAt = (c) => Math.round(((c + 1) / 40) * duration);
  const clockOf = (t) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  const srcNames = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSSrc") && !p.classes.has("NSOff"))
    .map((p) => p.children[1].__text);
  return { m, w, players, cols, cell, strips, timeAt, clockOf, srcNames, duration };
}

check("board: hovering the lead graph shows every column's souls, kills, deaths, damage, healing and sources; assists stay final; leaving restores", () => {
  const { w, players, cols, cell, strips, timeAt, clockOf, srcNames } = timelineWorld();
  const logs = w.harness.logs;
  const done = logs.find((l) => l.startsWith("[DPS] timeline done"));
  assert.ok(done, `timeline finished: ${logs.filter((l) => l.includes("timeline")).slice(0, 6).join(" / ")}`);
  assert.match(done, / 0 failed: souls 12\/12, kills 12\/12, deaths 12\/12, pdmg 12\/12, odmg 12\/12, heal 12\/12, src 12\/12, dtype 12\/12, taken 12\/12; \d+ twin column\(s\) ordered by growth$/);
  assert.ok(logs.some((l) => /^\[DPS\] timeline: \d+ steps, 40 columns, 12 players, 8 player colours, shared by \d+\+\d+ \d+\+\d+$/.test(l)), "two shared colours");
  // Every column, every player, every stat (the data lines are the live E2E artifact), twins included.
  const data = logs.filter((l) => l.startsWith("[DPS] data timeline + ")).map((l) => JSON.parse(l.slice("[DPS] data timeline + ".length)));
  assert.equal(data.length, 40, "one data line per column");
  const keys = ["net_worth", "player_kills", "player_deaths", "player_dmg", "obj_dmg", "player_healing"];
  // Players 3 and 6, 7 and 10 share a colour (as live): their souls and kills are put back by their own Souls by
  // Source growth, exactly; their deaths and healing (no per-player guide) may swap within the pair, never leave it.
  const twin = { 3: 6, 6: 3, 7: 10, 10: 7 };
  data.forEach((col, c) => {
    assert.equal(col.t, timeAt(c), `time of column ${c}`);
    // The last column is the scoreboard's, but healing stays the graph's (no barrier) there too.
    const want = (p) => keys.map((key) => (c === 39 && key !== "player_healing" ? p[key] : Math.round((key === "player_healing" ? Math.round(p[key] * 0.9) : p[key]) * ((c + 1) / 40))));
    players.forEach((p, k) => {
      const got = col.p[k].slice(0, 7); // [hero, six stats]; the 8th is the souls-by-source total
      if (!(k in twin)) { deq(got, [p.hero, ...want(p)], `column ${c} player ${k}`); return; }
      deq(got.filter((_, i) => i !== 3 && i !== 6), [p.hero, ...want(p)].filter((_, i) => i !== 3 && i !== 6), `column ${c} twin ${k} (all but deaths, healing)`);
      for (const i of [3, 6]) deq([got[i], col.p[twin[k]][i]].sort(), [want(p)[i - 1], want(players[twin[k]])[i - 1]].sort(), `column ${c} twin ${k} stat ${i} as a pair`);
    });
  });
  assert.equal(w.tipLog.opaqueFrames, 0, "tooltip never drawn while the timeline is read");
  assert.ok(!w.tipDrawn(), "nothing drawn after the timeline");
  // The stock graph is put back the way it opens: Souls Collected, by team.
  assert.equal(w.page.FindChildTraverse("TypeDropDown").GetSelected().id, "type_0");
  assert.equal(strips().length, 40, "one hit strip per graph column");
  assert.ok(strips().every((s) => s.attributes.hittest === "true"), "the strips take the mouse");
  const final = cols.map((_, k) => Object.fromEntries(["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"].map((key) => [key, cell(k, key).text])));
  const finalSrc = cols.map((_, k) => srcNames(k));
  const head = () => ["NSWorth1", "NSKills1", "NSWorth2", "NSKills2", "NSClock"].map((id) => w.text(id));
  const finalHead = head();
  const fmt = (v) => enUS(v);
  const fmtK = (v) => `${(v / 1000).toFixed(1)}K`;

  // Column 19 of 40 (f = 0.5): every value the graphs gave at that moment.
  const c = 19;
  strips()[c].events.onmouseover();
  players.forEach((p, k) => {
    assert.equal(cell(k, "souls").text, fmt(Math.round(p.net_worth * 0.5)), `souls ${k}`);
    assert.equal(cell(k, "kills").text, String(Math.round(p.player_kills * 0.5)), `kills ${k}`);
    if (![3, 6, 7, 10].includes(k)) assert.equal(cell(k, "deaths").text, String(Math.round(p.player_deaths * 0.5)), `deaths ${k}`);
    assert.equal(cell(k, "pdmg").text, fmt(Math.round(p.player_dmg * 0.5)), `player damage ${k}`);
    assert.equal(cell(k, "odmg").text, fmt(Math.round(p.obj_dmg * 0.5)), `objective damage ${k}`);
    if (![3, 6, 7, 10].includes(k)) assert.equal(cell(k, "heal").text, fmt(Math.round(Math.round(p.player_healing * 0.9) * 0.5)), `healing ${k}`);
    assert.equal(cell(k, "assists").text, final[k].assists, `assists stay final ${k}`);
    assert.ok(cell(k, "assists").box.classes.has("NSCellFinal"), `assists dimmed ${k}`);
    assert.ok(!cell(k, "kills").box.classes.has("NSCellFinal"), `kills not dimmed ${k}`);
    const souls = Math.round(p.net_worth * 0.5);
    const kills = Math.min(300 * Math.round(p.player_kills * 0.5), Math.round(souls * 0.3));
    const src = [["Troopers", Math.round(souls * 0.6)], ["Enemy Kills", kills], ["Neutrals", Math.round(souls * 0.97) - Math.round(souls * 0.6) - kills]];
    deq(srcNames(k), src.filter(([, x]) => x > 0).sort((a, b) => b[1] - a[1]).map(([name]) => name), `sources at the column ${k}`);
    assert.ok(cols[k].classes.has("NSAtTime"), "the column reads as a past moment");
  });
  const half = (key, t) => players.filter((_, k) => (t === 0 ? k < 6 : k >= 6)).reduce((s, p) => s + Math.round(p[key] * 0.5), 0);
  deq(head(), [fmtK(half("net_worth", 0)), String(half("player_kills", 0)), fmtK(half("net_worth", 1)), String(half("player_kills", 1)), clockOf(timeAt(c))]);
  assert.equal(w.text("NSLabelAssists"), "ASSISTS (FINAL)");
  const hover = w.boardHost().FindChildTraverse("NSGraphHover");
  assert.ok(hover.classes.has("NSHoverOn"), "cursor shown");
  assert.ok(w.text("NSGraphChip").startsWith(clockOf(timeAt(c))), `chip: ${w.text("NSGraphChip")}`);

  // Strip to strip: the old one's mouseout never flashes the final numbers in between.
  strips()[c].events.onmouseout();
  strips()[c + 1].events.onmouseover();
  w.advance(200);
  assert.equal(w.text("NSClock"), clockOf(timeAt(c + 1)), "next column shown");
  assert.ok(hover.classes.has("NSHoverOn"));

  // The last column is the scoreboard's exact final numbers (only assists dimmed); healing the graph's, as labelled.
  strips()[c + 1].events.onmouseout();
  strips()[39].events.onmouseover();
  players.forEach((p, k) => {
    for (const key of ["souls", "kills", "deaths", "pdmg", "odmg"]) assert.equal(cell(k, key).text, final[k][key], `last column ${key} ${k}`);
    assert.equal(cell(k, "heal").text, fmt(Math.round(p.player_healing * 0.9)), `last column healing without barrier ${k}`);
  });
  assert.equal(w.text("NSLabelHeal"), "HEALING (NO BARRIER)");
  deq(head().slice(0, 4), finalHead.slice(0, 4), "last column: the totals rows");

  // Leaving the graph brings everything back.
  strips()[39].events.onmouseout();
  w.advance(200);
  cols.forEach((_, k) => {
    for (const key of Object.keys(final[k])) {
      assert.equal(cell(k, key).text, final[k][key], `restored ${key} ${k}`);
      assert.ok(!cell(k, key).box.classes.has("NSCellFinal"), `undimmed ${key} ${k}`);
    }
    deq(srcNames(k), finalSrc[k], `final sources ${k}`);
    assert.ok(!cols[k].classes.has("NSAtTime"));
  });
  deq(head(), finalHead, "header restored");
  assert.equal(w.text("NSLabelAssists"), "ASSISTS");
  assert.equal(w.text("NSLabelHeal"), "HEALING");
  assert.ok(!hover.classes.has("NSHoverOn"), "cursor hidden");
});

check("board: a graph that never matches the scoreboard is left out of the timeline: its cells stay final and dimmed, the rest still move", () => {
  // Kills that never reach the scoreboard's numbers (another match's graph, a late switch that never lands).
  const { w, players, cell, strips } = timelineWorld({
    timeline: (p, f, key) => (key === "kills" ? Math.round((p.player_kills + 1) * f) : Math.round((key === "heal" ? Math.round(p.player_healing * 0.9) : p[{ souls: "net_worth", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg" }[key]]) * f))
  });
  const done = w.harness.logs.find((l) => l.startsWith("[DPS] timeline done"));
  assert.match(done, /souls 12\/12, kills 0\/12, deaths 12\/12/);
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] timeline: kills unread")), "the unread graph is logged");
  const finalKills = players.map((_, k) => cell(k, "kills").text);
  strips()[19].events.onmouseover();
  players.forEach((p, k) => {
    assert.equal(cell(k, "kills").text, finalKills[k], `kills stay final ${k}`);
    assert.ok(cell(k, "kills").box.classes.has("NSCellFinal"), `kills dimmed ${k}`);
    assert.equal(cell(k, "deaths").text, String(Math.round(p.player_deaths * 0.5)), `deaths still move ${k}`);
  });
});

check("board: a pick that drifts to another player mid-read is caught (a total going down, or a changed last column) and read again", () => {
  const { w, players } = timelineWorld({ drift: { type: "Damage Breakdown", pick: 12, col: 34, to: 4 } });
  const logs = w.harness.logs;
  assert.ok(logs.some((l) => /^\[DPS\] timeline: dmg:12 \(hero \d+\) drifted \(.*\); read again$/.test(l)), "drift logged and read again");
  assert.match(logs.find((l) => l.startsWith("[DPS] timeline done")), / 0 failed: .*pdmg 12\/12, odmg 12\/12/);
  const data = logs.filter((l) => l.startsWith("[DPS] data timeline + ")).map((l) => JSON.parse(l.slice("[DPS] data timeline + ".length)));
  data.forEach((col, c) => {
    const p = players[11];
    const f = (c + 1) / 40;
    const want = c === 39 ? [p.player_dmg, p.obj_dmg] : [Math.round(p.player_dmg * f), Math.round(p.obj_dmg * f)];
    deq(col.p[11].slice(4, 6), want, `player 12's damage at column ${c}`);
  });
});

check("board: on a hovered column the best-of-12 bursts go to that moment's highest players in their stat colours; leaving puts the final ones back", () => {
  const field = { souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg" };
  const end = (key, p) => (key === "heal" ? Math.round(p.player_healing * 0.9) : p[field[key]]);
  const first = pgMatch(121685912).teams[0][0].hero; // timelineWorld's match
  // Player 0 leads souls mid-game (a 3,750-soul bump at the half, gone at the end); every other stat grows evenly.
  const { w, players, cols, cell, strips } = timelineWorld({
    timeline: (p, f, key) => Math.round(end(key, p) * f + (key === "souls" && p.hero === first ? 15000 * f * (1 - f) : 0))
  });
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] timeline done")), "timeline read");
  const best = (k, key) => cell(k, key).box.classes.has("NSBest") && cell(k, key).box.classes.has(`NSBest_${key}`);
  const bests = (key) => players.map((_, k) => best(k, key));
  const finals = Object.fromEntries(["souls", "kills", "assists", "pdmg", "odmg", "heal"].map((key) => [key, bests(key)]));
  assert.ok(!finals.souls[0], "player 0 is not the final souls best");
  strips()[19].events.onmouseover();
  const shown = (k, key) => Number(cell(k, key).text.replace(/,/g, ""));
  for (const key of ["souls", "kills", "pdmg", "odmg", "heal"]) {
    const top = Math.max(...players.map((_, k) => shown(k, key)));
    deq(bests(key), players.map((_, k) => top > 0 && shown(k, key) === top), `${key} bursts on the column's highest`);
  }
  assert.ok(best(0, "souls"), "player 0 leads souls at the half and gets the burst");
  deq(bests("assists"), finals.assists, "assists keep the final bursts");
  assert.ok(!cols.some((c) => findAll(c, "Panel").some((p) => p.classes.has("NSCell_deaths") && p.classes.has("NSBest"))), "deaths never get one");
  // The hovered numbers keep their colours: no rule tints every value at a hovered time over the stat colours.
  assert.ok(!/\.NSAtTime\s+\.NSCellValue/.test(boardCss()), "no blanket colour on hovered values");
  // Deaths read as bright as every other row (user 2026-11-23: "fix the death numbers being faded").
  assert.ok(!/\.NSCell_deaths[^{]*\{[^}]*opacity/.test(boardCss()), "deaths are not dimmed");
  strips()[19].events.onmouseout();
  w.advance(200);
  for (const key of Object.keys(finals)) deq(bests(key), finals[key], `final ${key} bursts back`);
});

check("board: each player's 12 item cells as in game (items, empty slots, a lock per extra slot the team's Walker kills had not opened); buy times from deadlock-api only once asked; a graph hover leaves out what was not bought yet", () => {
  // User 2026-11-23: buy times ("check on deadlockapi"), extra-slot locks from the graph's Walker kills ("3 slot
  // conditional"), items not bought yet left out, no time on empty slots, the API only when needed, and a note
  // when the match is too new for deadlock-api.
  // Five bought items, one with no purchase record, three empty slots (the stock tooltip keeps the last name).
  const NAMES = ["Restorative Shot", "Healbane", "Close Quarters", "Berserker", "Decay", "Extra Stamina", "", "", ""];
  const buys = [["upgrade_medic_bullets", 64, 0], ["upgrade_close_range", 260, 1029], ["upgrade_rupture", 632, 0], ["upgrade_healbane", 632, 0],
    ["upgrade_close_range", 1100, 0], ["upgrade_berserker", 1681, 0]];
  const metadata = (m, skip) => ({ match_info: { players: m.teams.flat().filter((p) => p.hero !== skip).map((p) => ({ hero_id: p.hero,
    items: [{ item_id: 2460791803, game_time_s: 13, sold_time_s: 0 }].concat(buys.map(([cls, t, sold]) => ({ item_id: itemId(cls), game_time_s: t, sold_time_s: sold }))) })) } });
  // Walkers: team 2 kills one in each lane (8:20, 15:00, 20:00), team 1 one (11:40).
  const lanes = [[[-1, -1], [500, 700], [-1, -1]], [[-1, -1], [900, -1], [-1, -1]], [[-1, -1], [1200, -1], [-1, -1]]];
  // Player 2 starts with an empty slot: the last player's item still shows in the tooltip there.
  const world = (api, more = {}) => timelineWorld({ lanes }, Object.assign({ items: (p, i) => { p.items = i === 1 ? [""].concat(NAMES.slice(0, 8)) : NAMES.slice(); }, api }, more));
  const { m, w, strips, timeAt } = world((m) => ({ [m.id]: metadata(m, m.teams[0][3].hero) }));
  w.advance(30000);
  const logs = w.harness.logs;
  const said = (re) => logs.some((l) => re.test(l));
  assert.ok(said(/^\[DPS\] slots: 72 items, 36 empty, read in \d+ ms, \d+ frames$/), logs.filter((l) => /slots|scan done/.test(l)).join(" / "));
  assert.ok(logs.includes("[DPS] slots: extra slots open at the end 1/3 (Walkers at 11:40 / 8:20,15:00,20:00)"), logs.filter((l) => /slots/.test(l)).join(" / "));
  assert.ok(!(w.web.apiCalls || []).length, "deadlock-api is not asked before a hover");
  assert.ok(w.itemTip.shows >= 72 && w.itemTip.frames === 0, `the item tooltip never showed on screen (${w.itemTip.frames} of ${w.itemTip.shows})`);
  assert.equal(w.itemTip.layer().style.opacity, "1", "the tooltip layer is back");
  const items = (t, k) => w.scoreboard.FindChildTraverse(`Team${t + 1}`).FindChildTraverse("TeamPlayers").children[k].FindChildTraverse("ItemsContainer");
  // The stock icons stay in place as the cells (the game drops any other child of ItemsContainer): an item, a blank
  // cell (its own stack faded), or a blank cell with a lock.
  // A blank cell shows the empty-slot frame (#NSSlotCell); a locked one the lock in it.
  const cells = (t, k) => items(t, k).children.map((icon) => {
    const frame = icon.FindChild("NSSlotCell");
    if (icon.FindChild("modIconContainer").style.opacity !== "0") {
      assert.ok(!frame || frame.style.visibility === "collapse", "an item has no empty-slot frame");
      return icon.__itemName || "?";
    }
    assert.ok(frame && frame.style.visibility === "visible", "a blank cell is drawn as an empty slot");
    return frame.FindChildTraverse("NSSlotLock").style.visibility === "visible" ? "LOCK" : "-";
  });
  const six = NAMES.slice(0, 6);
  deq(cells(0, 0), six.concat(["-", "LOCK", "LOCK"]), "team 1 opened one extra slot: the last two empty slots are locked");
  deq(cells(1, 0), six.concat(["-", "-", "-"]), "team 2 opened all three");
  deq(cells(0, 1), six.concat(["-", "LOCK", "LOCK"]), "an empty first slot is not taken for the last player's item; the items first");
  assert.equal(items(0, 0).children[8].GetChild(0).id, "NSSlotCell", "the frame sits first in the icon, under its own stack");
  assert.ok(read("panorama/scripts/detailed_postgame/pg_board.js").includes('"s2r://panorama/images/upgrades/lock_icon_psd.vtex"'), "the stock item lock");

  // The first hover asks deadlock-api (once for all twelve players); the times arrive while hovering.
  w.selectScreen("ScoreboardScreen"); // the lead graph is hovered on the Scoreboard screen
  assert.equal(timeAt(19), 934);
  strips()[19].events.onmouseover();
  assert.equal(w.text("NSBuyNote"), "ITEM TIMES: ASKING DEADLOCK-API...");
  w.advance(3000);
  assert.equal(w.web.apiCalls.length, 1, "one fetch for the twelve players");
  assert.ok(!w.boardHost().FindChildTraverse("NSBuyNote").classes.has("NSBuyNoteOn"), "the note goes once the times are in");
  assert.ok(logs.includes("[DPS] buys: 55/72 items timed"), logs.filter((l) => /buys/.test(l)).join(" / "));
  // At 15:34: Close Quarters (18:20) and Berserker (28:01) not bought yet; team 1 had one Walker, team 2 two.
  // In the order bought (no time: after the timed ones), then the blank cells, the locks last (user 2026-11-23).
  deq(cells(0, 0), ["Restorative Shot", "Healbane", "Decay", "Extra Stamina", "-", "-", "-", "LOCK", "LOCK"], "not bought yet: blank; the locks on the last blank cells");
  deq(cells(1, 0), ["Restorative Shot", "Healbane", "Decay", "Extra Stamina", "-", "-", "-", "-", "LOCK"]);
  strips()[19].events.onmouseout();
  w.advance(200);
  deq(cells(0, 0), ["Restorative Shot", "Healbane", "Decay", "Close Quarters", "Berserker", "Extra Stamina", "-", "LOCK", "LOCK"], "the end again, in the order bought");
  const label = (icon) => icon.FindChild("modIconContainer").FindChild("NSBuyTime");
  const times = (t, k) => items(t, k).children.filter((p) => p.paneltype === "CitadelModIcon").map((icon) => (label(icon) ? label(icon).text : ""));
  deq(times(0, 0), ["1:04", "10:32", "10:32", "18:20", "28:01", "", "", "", ""], "kept items: the last purchase, in that order; no time on empty slots");
  deq(times(0, 3), Array(9).fill(""), "a player deadlock-api does not list: no times");
  // "17:23" was cut to "17..." in a 45 px icon shown at 75 % (user 2026-11-23): small enough to fit, never an ellipsis.
  const firstLabel = label(items(0, 0).children.find((p) => p.paneltype === "CitadelModIcon"));
  assert.ok(parseFloat(firstLabel.style.fontSize) <= 14 && firstLabel.style.textOverflow === "noclip", "buy time fits its icon: 14 px, noclip");
  // Shown on the hovered icon only, by the item hover poll.
  const box = items(0, 0);
  const icons = box.children.filter((p) => p.paneltype === "CitadelModIcon");
  assert.ok(icons.every((icon) => !label(icon) || label(icon).style.visibility === "collapse"), "hidden until hovered");
  icons[2].hovered = true;
  box.hovered = true;
  box.events.onmouseover();
  w.advance(100);
  deq(icons.slice(0, 5).map((icon) => label(icon).style.visibility), ["collapse", "collapse", "visible", "collapse", "collapse"], "the hovered icon's time");
  icons[2].hovered = false;
  box.hovered = false;
  w.advance(100);
  assert.equal(label(icons[2]).style.visibility, "collapse", "gone when the mouse leaves");

  // Another match on the same rows, then this one again: nothing left over, no second fetch.
  present(w, pgMatch(121917141));
  w.advance(1000);
  deq(times(0, 0), Array(9).fill(""), "the stock icons are reused: no old times");
  assert.ok(w.harness.logs.includes("[DPS] slots: 0 items, 108 empty, read in 0 ms, 0 frames"), "the new match's own icons read (no items in it)");
  deq(cells(0, 0), ["-", "-", "-", "-", "-", "-", "-", "LOCK", "LOCK"], "its own cells, nothing of the last match's");
  present(w, m);
  w.advance(30000);
  strips()[19].events.onmouseover();
  w.advance(3000);
  assert.equal(w.web.apiCalls.length, 1, "the same match again: the times from this session, not deadlock-api");
  strips()[19].events.onmouseout();

  // Too new for deadlock-api: said under FINAL ITEMS, asked again after a minute.
  const fresh = world(() => ({}));
  fresh.w.advance(30000);
  fresh.w.selectScreen("ScoreboardScreen");
  fresh.strips()[10].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.text("NSBuyNote"), "ITEM TIMES: THIS MATCH IS TOO NEW FOR DEADLOCK-API. TRY AGAIN LATER");
  assert.ok(fresh.w.boardHost().FindChildTraverse("NSBuyNote").classes.has("NSBuyNoteOn"));
  assert.ok(fresh.w.harness.logs.includes("[DPS] buys: no purchase history (deadlock-api does not have this match yet)"));
  fresh.strips()[10].events.onmouseout();
  fresh.strips()[11].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.web.apiCalls.length, 1, "not again within a minute");
  fresh.strips()[11].events.onmouseout();
  fresh.w.advance(60000);
  fresh.strips()[12].events.onmouseover();
  fresh.w.advance(3000);
  assert.equal(fresh.w.web.apiCalls.length, 2, "asked again after a minute");
  // No network: said too; one failed fetch is not tried again for each player.
  const down = world(() => ({}), { apiDown: true });
  down.w.advance(30000);
  down.w.selectScreen("ScoreboardScreen");
  down.strips()[10].events.onmouseover();
  down.w.advance(3000);
  assert.equal(down.w.text("NSBuyNote"), "ITEM TIMES: DEADLOCK-API NOT REACHED. TRY AGAIN LATER");
  assert.equal(down.w.web.apiCalls.length, 1);
});

check("board: HEALING is healing + barriers like Statlocker, not the stock number net of self-damage; its star follows", () => {
  // User 2026-11-23, match 137998268: the stock HEALING read 2,711 for Shiv (4,544 healed, 1,833 self-damage) under
  // a HEALING ONLY row of 4,544.
  const m = pgMatch(121917141);
  const shiv = m.teams[0][2];
  shiv.player_healing_healing = 9000;
  shiv.player_healing = shiv.player_healing_healing + shiv.player_healing_barriering - 8000; // the stock number
  const w = boardWorld();
  w.boot();
  present(w, m);
  w.advance(20000);
  const players = m.teams[0].concat(m.teams[1]);
  const heal = (p) => p.player_healing_healing + p.player_healing_barriering;
  const top = Math.max(...players.map(heal));
  players.forEach((p, k) => {
    const cell = findAll(w.columns()[k], "Panel").filter((c) => c.classes.has("NSCell"))[6];
    assert.equal(cell.children[0].__text, enUS(heal(p)), `healing + barriers ${k}`);
    assert.equal(cell.classes.has("NSBest"), heal(p) === top, `the star on the most healing + barriers ${k}`);
  });
  assert.equal(heal(shiv), top, "the self-damage player heals the most");
});

check("board: a click on a row name turns that row through the stats of its kind (from the scoreboard and the graphs), on a hover too; a full turn gives the scoreboard back", () => {
  // User 2026-11-23: a GameBanana request for Statlocker's "Match Summary" views; then "based on the per level and
  // if it's suitable on that level" and no MORE menu ("it will be confusing").
  const { w, m, players, cols, cell, strips, duration } = timelineWorld();
  const host = w.boardHost();
  assert.ok(!host.FindChildTraverse("NSMore") && !host.FindChildTraverse("NSSections"), "no MORE menu");
  const rowLabels = () => host.FindChildTraverse("NSRowLabels").children;
  const labels = () => rowLabels().map((l) => l.__text);
  const show = (slot, name) => {
    for (let n = 0; n < 10 && labels()[slot] !== name; n++) rowLabels()[slot].events.onactivate();
    assert.equal(labels()[slot], name, `row ${slot}`);
  };
  const slots = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSCell"));
  const text = (k, key) => cell(k, key).text;
  const star = (k, key) => cell(k, key).box.classes.has("NSBest");
  const fmt = (v) => enUS(Math.round(v));
  const num = (s) => Number(String(s).replace(/,/g, ""));
  const team = (k) => (k < 6 ? 0 : 1);
  const teamKills = [0, 1].map((t) => m.teams[t].reduce((s, p) => s + p.player_kills, 0));
  const baseText = players.map((_, k) => slots(k).map((c) => c.children[0].__text));
  const baseStars = players.map((_, k) => slots(k).map((c) => c.classes.has("NSBest")));
  const bestOf = (key, value) => {
    const all = players.map(value);
    const top = Math.max(...all);
    players.forEach((_, k) => assert.equal(star(k, key), all[k] === top, `${key} star on the highest, player ${k}`));
  };

  // Each row turns through its own kind only and comes back to its scoreboard stat; a right click goes back.
  const BASE = ["TOTAL SOULS", "KILLS", "DEATHS", "ASSISTS", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"];
  const KINDS = [
    ["SOULS / MIN"],
    ["KDA"],
    ["DAMAGE TAKEN", "TAKEN / LIFE"],
    ["KILL PARTICIPATION"],
    ["DAMAGE / MIN", "DAMAGE / LIFE", "BULLET DAMAGE", "HEADSHOT DAMAGE", "ABILITY DAMAGE", "MELEE DAMAGE"],
    ["OBJ. DAMAGE / MIN"],
    ["HEALING ONLY", "BARRIERS"]
  ];
  deq(labels(), BASE);
  KINDS.forEach((names, slot) => {
    const seen = names.concat([BASE[slot]]).map(() => (rowLabels()[slot].events.onactivate(), labels()[slot]));
    deq(seen, names.concat([BASE[slot]]), `row ${slot} turns through its kind`);
    rowLabels()[slot].events.oncontextmenu();
    assert.equal(labels()[slot], names[names.length - 1], `row ${slot}: a right click goes back`);
    rowLabels()[slot].events.onactivate();
  });
  deq(labels(), BASE);

  // Hovering a row name shows its kind as bars at the bottom middle of its border, the shown stat lit (user 2026-11-23).
  const pips = () => host.FindChildTraverse("NSRowPips");
  const lit = () => pips().children.filter((p) => p.classes.has("NSRowPipShown")).map((p) => (p.classes.has("NSRowPipOn") ? 1 : 0));
  rowLabels()[2].events.onmouseover();
  assert.ok(pips().classes.has("NSRowPipsOn") && pips().parent === host.FindChildTraverse("NSRowLabels"), "the bars show in the row-name column");
  deq(lit(), [1, 0, 0], "DEATHS: three stats, the first shown");
  assert.equal(pips().style.y, `${3 * 38 - 3}px`, "on row 3's bottom border");
  rowLabels()[2].events.onactivate();
  deq(lit(), [0, 1, 0], "a click moves the lit bar");
  rowLabels()[2].events.oncontextmenu();
  rowLabels()[4].events.onmouseover(); // straight onto another row: its out comes after the next row's over
  rowLabels()[2].events.onmouseout();
  deq(lit(), [1, 0, 0, 0, 0, 0, 0], "PLAYER DAMAGE: seven stats");
  assert.equal(pips().style.y, `${5 * 38 - 3}px`);
  rowLabels()[4].events.onmouseout();
  assert.ok(!pips().classes.has("NSRowPipsOn"), "gone when the mouse leaves");

  // The rates and shares.
  show(0, "SOULS / MIN"); show(1, "KDA"); show(3, "KILL PARTICIPATION"); show(4, "DAMAGE / MIN"); show(5, "OBJ. DAMAGE / MIN");
  assert.ok(players.every((_, k) => slots(k)[0].classes.has("NSSlot0") && !slots(k)[0].classes.has("NSCell_souls")), "row 1 keeps its slot class");
  players.forEach((p, k) => {
    assert.equal(text(k, "kda"), ((p.player_kills + p.player_assists) / Math.max(1, p.player_deaths)).toFixed(2), `KDA ${k}`);
    assert.equal(text(k, "kp"), `${(100 * (p.player_kills + p.player_assists) / teamKills[team(k)]).toFixed(1)}%`, `KP ${k}`);
    assert.equal(text(k, "dpm"), fmt(p.player_dmg / (duration / 60)), `damage / min ${k}`);
    assert.equal(text(k, "spm"), fmt(p.net_worth / (duration / 60)), `souls / min ${k}`);
    assert.equal(text(k, "odpm"), fmt(num(baseText[k][5]) / (duration / 60)), `objective damage / min ${k}`);
  });
  bestOf("dpm", (p) => p.player_dmg);

  // Per life and damage taken, at the end and at the half (the graphs' values then, read per player every column).
  show(2, "DAMAGE TAKEN"); show(4, "DAMAGE / LIFE");
  players.forEach((p, k) => {
    assert.equal(text(k, "dpl"), fmt(p.player_dmg / Math.max(1, p.player_deaths)), `damage / life ${k}`);
    assert.equal(text(k, "taken"), fmt(5000 + 2000 * p.player_deaths), `damage taken ${k}`); // the mock's Damage from Players
  });
  bestOf("taken", (p) => 5000 + 2000 * p.player_deaths);
  strips()[19].events.onmouseover();
  deq([labels()[2], labels()[4]], ["DAMAGE TAKEN", "DAMAGE / LIFE"], "both move over time");
  players.forEach((p, k) => {
    assert.equal(text(k, "taken"), fmt(Math.round((5000 + 2000 * p.player_deaths) * 0.5)), `damage taken at the half ${k}`);
    assert.ok(!cell(k, "taken").box.classes.has("NSCellFinal"));
    if ([3, 6, 7, 10].includes(k)) return; // twins' deaths may swap within the pair
    assert.equal(text(k, "dpl"), fmt(Math.round(p.player_dmg * 0.5) / Math.max(1, Math.round(p.player_deaths * 0.5))), `damage / life at the half ${k}`);
  });
  strips()[19].events.onmouseout();
  w.advance(200);
  show(2, "TAKEN / LIFE");
  players.forEach((p, k) => assert.equal(text(k, "tpl"), fmt((5000 + 2000 * p.player_deaths) / Math.max(1, p.player_deaths)), `taken / life ${k}`));

  // Damage types, one at a time in the player damage row.
  players.forEach((p, k) => {
    const d = p.player_dmg, gun = Math.round(d * 0.4), crit = Math.round(d * 0.1), melee = Math.round(d * 0.1);
    const want = { "BULLET DAMAGE": ["bullet", gun + crit], "HEADSHOT DAMAGE": ["crit", crit], "ABILITY DAMAGE": ["ability", d - gun - crit - melee], "MELEE DAMAGE": ["melee", melee] };
    for (const [name, [key, value]] of Object.entries(want)) {
      show(4, name);
      assert.equal(text(k, key), fmt(value), `${key} ${k}`);
    }
  });

  // Healing and barriers: no graph over time, so final and dimmed on a hover.
  show(6, "HEALING ONLY");
  players.forEach((p, k) => assert.equal(text(k, "healing"), fmt(p.player_healing_healing), `healing ${k}`));
  show(6, "BARRIERS");
  players.forEach((p, k) => assert.equal(text(k, "barrier"), p.player_healing_barriering ? fmt(p.player_healing_barriering) : "0", `barriers ${k}`));
  strips()[19].events.onmouseover();
  assert.equal(labels()[6], "BARRIERS (FINAL)", "no graph over time: final, dimmed");
  players.forEach((p, k) => assert.ok(cell(k, "barrier").box.classes.has("NSCellFinal"), `barriers dimmed ${k}`));
  strips()[19].events.onmouseout();
  w.advance(200);

  BASE.forEach((name, slot) => show(slot, name));
  players.forEach((_, k) => {
    deq(slots(k).map((c) => c.children[0].__text), baseText[k], `the scoreboard's own texts back ${k}`);
    deq(slots(k).map((c) => c.classes.has("NSBest")), baseStars[k], `the scoreboard's stars back ${k}`);
  });
  assert.ok(w.harness.logs.some((l) => l === "[DPS] row 7: barrier"), "a change is logged");
});

check("board: a click on a row name changes that row (right click: back); the rows come back after a restart from the save page", () => {
  // User 2026-11-23: change each row with a persistent save ("fine to use web").
  const disk = {};
  const world = (opts = {}) => {
    const w = boardWorld(Object.assign({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk }, opts));
    w.boot();
    present(w, pgMatch(121917141));
    w.advance(20000);
    return w;
  };
  const labels = (w) => w.boardHost().FindChildTraverse("NSRowLabels").children;
  const names = (w) => labels(w).map((l) => l.__text);
  const BASE = ["TOTAL SOULS", "KILLS", "DEATHS", "ASSISTS", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"];
  // "CLICK A ROW NAME TO SWAP" until a row name was clicked, in this session or an earlier one (user 2026-11-23).
  const hint = (w) => w.boardHost().FindChildTraverse("NSRowHint").classes.has("NSRowHintOn");
  const a = world();
  assert.ok(a.harness.logs.includes("[DPS] prefs: nothing saved"), "first run: nothing saved yet");
  assert.ok(hint(a), "never clicked: the hint shows");
  deq(names(a), BASE);
  assert.ok(labels(a).every((l) => l.classes.has("NSCycle") && typeof l.events.onactivate === "function" && typeof l.events.oncontextmenu === "function"));
  labels(a)[0].events.onactivate();
  assert.equal(names(a)[0], "SOULS / MIN", "TOTAL SOULS -> SOULS / MIN");
  assert.ok(!hint(a), "one click: the hint goes");
  labels(a)[0].events.oncontextmenu();
  assert.equal(names(a)[0], "TOTAL SOULS", "right click: back");
  labels(a)[2].events.onactivate();
  labels(a)[2].events.onactivate();
  assert.equal(names(a)[2], "TAKEN / LIFE", "DEATHS -> DAMAGE TAKEN -> TAKEN / LIFE");
  labels(a)[1].events.onactivate();
  labels(a)[3].events.onactivate();
  const cells = (w, k) => findAll(w.columns()[k], "Panel").filter((p) => p.classes.has("NSCell")).map((c) => c.children[0].__text);
  const p0 = pgMatch(121917141).teams[0][0];
  assert.equal(cells(a, 0)[1], ((p0.player_kills + p0.player_assists) / Math.max(1, p0.player_deaths)).toFixed(2), "the row shows its new stat");
  a.advance(3000);
  assert.ok(a.harness.logs.includes("[DPS] prefs: saved"), "saved a second after the last change");
  deq(JSON.parse(a.web.disk["hantu.detailed_postgame.v1/prefs"]), { v: 1, rows: ["souls", "kda", "tpl", "kp", "pdmg", "odmg", "heal"], clicked: true });

  // A game restart: the same disk, a new board.
  const b = world();
  deq(names(b), ["TOTAL SOULS", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "PLAYER DAMAGE", "OBJECTIVE DAMAGE", "HEALING"], "the saved rows came back");
  assert.ok(b.harness.logs.includes("[DPS] prefs: rows souls,kda,tpl,kp,pdmg,odmg,heal"));
  assert.ok(!hint(b), "clicked in an earlier session: no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"], clicked: true });
  assert.ok(!hint(world()), "clicked, then turned back to the scoreboard's rows: still no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kda", "deaths", "assists", "pdmg", "odmg", "heal"] });
  assert.ok(!hint(world()), "an older save (no clicked) with a changed row: no hint");
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["souls", "kills", "deaths", "assists", "pdmg", "odmg", "heal"] });
  assert.ok(hint(world()), "an older save of the scoreboard's rows: the hint");

  // An older save (the MORE menu's presets put any stat on any row): a stat of another kind shows the row's own.
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["spm", "kp", "taken", "", "dpm", "heal", ""] });
  const o = world();
  deq(names(o), ["SOULS / MIN", "KILLS", "DAMAGE TAKEN", "ASSISTS", "DAMAGE / MIN", "OBJECTIVE DAMAGE", "HEALING"], "each row keeps only a stat of its kind");

  // A record the page does not accept is never applied; no answer at all leaves the scoreboard's rows and the board working.
  disk["hantu.detailed_postgame.v1/prefs"] = JSON.stringify({ v: 1, rows: ["kda", "kda", "", "", "", "", ""] });
  const c = world();
  deq(names(c), BASE, "a bad record is ignored");
  assert.ok(c.harness.logs.includes("[DPS] prefs: nothing saved"));
  const d = world({ disk: {}, offline: true });
  deq(names(d), BASE);
  assert.ok(d.harness.logs.includes("[DPS] prefs: no answer from the save page"));
  assert.ok(hint(d), "no answer: the hint shows");
  assert.ok(d.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "the board works without the page");
});

check("board: a row the graphs never give says \"-\" (Street Brawl whose player graphs gave nothing, a team with no kills), not a \"...\" that never ends", () => {
  // Review 2026-11-23.
  const KEY = "hantu.detailed_postgame.v1/prefs";
  const cellsOf = (w, k) => findAll(w.columns()[k], "Panel").filter((p) => p.classes.has("NSCell")).map((c) => c.children[0].__text);
  const m = pgMatch(136872372);
  m.minutes = 7;
  m.seconds = 26;
  m.teams = m.teams.map((t) => t.slice(0, 4));
  m.teams.forEach((t) => t.forEach((p) => { p.net_worth = 22400; }));
  m.teams[0].forEach((p) => { p.player_kills = 0; p.player_assists = 0; });
  const end = 4 * 22400;
  const disk = { [KEY]: JSON.stringify({ v: 1, rows: ["souls", "kills", "taken", "kp", "bullet", "odmg", "heal"] }) };
  const w = boardWorld({ disk, graph: { duration: 446, souls: [end, end], values: (f) => [Math.round(end * f) + Math.round(3000 * Math.sin(Math.PI * f)), Math.round(end * f)], lanes: [[[-1, -1], [-1, -1], [-1, -1]]] } });
  w.boot();
  w.fill(m);
  for (const t of [1, 2]) w.scoreboard.FindChildTraverse(`Team${t}`).FindChildTraverse("TeamPlayers").children.splice(4, 2);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(60000);
  assert.match(w.harness.logs.find((l) => l.startsWith("[DPS] timeline done")) || "", /dtype 0\/8, taken 0\/8/, "the per-player graphs gave nothing");
  // Street Brawl has its own slot rules (its lane objectives read as Walkers at 0:01 live): no extra-slot locks.
  assert.ok(!w.harness.logs.some((l) => l.includes("extra slots open")), "no locks in Street Brawl");
  for (let k = 0; k < 8; k++) {
    const cells = cellsOf(w, k);
    deq([cells[2], cells[4]], ["-", "-"], `damage taken and bullet damage ${k}`);
    if (k < 4) assert.equal(cells[3], "-", `kill participation of a team with no kills ${k}`);
    else assert.match(cells[3], /^\d+\.\d%$/, `the other team's kill participation ${k}`);
  }
  // Every player on the same souls: row 1 is dropped, so a hovered row's bars sit one row higher.
  const host = w.boardHost();
  assert.ok(host.FindChildTraverse("NSLabels").BHasClass("NSNoTotal"));
  const rowLabels = host.FindChildTraverse("NSRowLabels").children;
  rowLabels[1].events.onmouseover();
  assert.equal(host.FindChildTraverse("NSRowPips").style.y, `${38 - 3}px`, "KILLS is the first row shown: its bottom border");
  rowLabels[1].events.onmouseout();
  rowLabels[6].events.onmouseover();
  assert.equal(host.FindChildTraverse("NSRowPips").style.y, `${6 * 38 - 3}px`, "HEALING, the sixth row shown");
});

check("board: closing the page with the mouse on the lead graph brings the final numbers back; closing it while the graphs are read reads them again on the next show", () => {
  // Review 2026-11-23: no onmouseout arrives when the page closes; a scan on a hidden page reads nothing.
  const { w, strips } = timelineWorld();
  w.advance(30000);
  const souls = () => findAll(w.columns()[0], "Panel").filter((p) => p.classes.has("NSCell"))[0].children[0].__text;
  const final = { clock: w.text("NSClock"), souls: souls() };
  strips()[10].events.onmouseover();
  assert.notEqual(w.text("NSClock"), final.clock, "hovering shows the moment");
  w.page.RemoveClass("PageVisible");
  w.advance(10000);
  w.page.AddClass("PageVisible");
  w.advance(10000);
  deq({ clock: w.text("NSClock"), souls: souls() }, final, "the final board after reopening");
  assert.ok(!w.boardHost().FindChildTraverse("NSFrame").BHasClass("NSAtTime"));

  const m = pgMatch(121685912);
  const totals = m.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
  const v = boardWorld({ graph: { duration: m.minutes * 60 + m.seconds, souls: totals, timeline: true, sides: "button", lag: 1 } });
  // A frame takes 16 ms, as live (the mock runs $.Schedule(0) chains at once, so the page could never close mid-read).
  const schedule = v.harness.scheduler.schedule.bind(v.harness.scheduler);
  v.harness.scheduler.schedule = (delay, fn) => schedule(Math.max(Number(delay) || 0, 0.016), fn);
  v.boot();
  v.fill(m);
  v.fire("CitadelMatchDetailsUpdated", m.id);
  for (let t = 0; t < 60000 && !v.harness.logs.some((l) => /\[DPS\] timeline: \d+ steps/.test(l)); t += 50) v.advance(50);
  assert.ok(!v.harness.logs.some((l) => l.startsWith("[DPS] timeline done")), "closed during the timeline read");
  v.page.RemoveClass("PageVisible");
  v.advance(30000);
  assert.ok(v.harness.logs.includes("[DPS] scan: the page closed before the graphs were read; read again on the next show"));
  v.page.AddClass("PageVisible");
  v.advance(60000);
  const done = v.harness.logs.filter((l) => l.startsWith("[DPS] timeline done"));
  assert.equal(done.length, 1, "one timeline, after reopening");
  assert.equal(v.harness.logs.filter((l) => /^\[DPS\] timeline: \d+ steps/.test(l)).length, 2, "the cut read, and a whole one after reopening");
  assert.match(done[0], / 0 failed: souls 12\/12, kills 12\/12, deaths 12\/12, pdmg 12\/12/);
});

check("board: HEALING (NO BARRIER) only over the Healing graph's values; unread, the hover says the numbers are final", () => {
  // Review 2026-11-23: the caption showed over the final numbers, barrier included, when that graph was not read.
  const { w, strips } = timelineWorld({ timeline: (p, f, key) => Math.round(p[{ souls: "net_worth", kills: "player_kills", deaths: "player_deaths", pdmg: "player_dmg", odmg: "obj_dmg", heal: "player_deaths" }[key]] * f) });
  w.advance(30000);
  assert.match(w.harness.logs.find((l) => l.startsWith("[DPS] timeline done")), /heal 0\/12/, "the Healing graph was not read");
  const label = () => w.boardHost().FindChildTraverse("NSRowLabels").children[6].__text;
  strips()[10].events.onmouseover();
  assert.equal(label(), "HEALING (FINAL)");
  strips()[10].events.onmouseout();
  strips()[39].events.onmouseover();
  assert.equal(label(), "HEALING", "the last column: the final numbers");
  strips()[39].events.onmouseout();
  w.advance(200);
  const good = timelineWorld();
  good.strips()[10].events.onmouseover();
  assert.equal(good.w.boardHost().FindChildTraverse("NSRowLabels").children[6].__text, "HEALING (NO BARRIER)", "read: the graph's own");
});

check("board: a row clicked before the save page answers keeps its change and the other rows still come back; a page that never answered is asked again and is never written over before it does", () => {
  // Review 2026-11-23: one click before the answer replaced all seven saved rows; one slow first load lost them for
  // the session and the next click saved the scoreboard's stats over them.
  const KEY = "hantu.detailed_postgame.v1/prefs";
  const saved = ["spm", "kda", "tpl", "kp", "dpm", "odpm", "healing"];
  const names = (w) => w.boardHost().FindChildTraverse("NSRowLabels").children.map((l) => l.__text);
  const said = (w) => w.harness.logs.filter((l) => l.startsWith("[DPS] prefs:"));

  const disk = { [KEY]: JSON.stringify({ v: 1, rows: saved }) };
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk });
  w.boot();
  const m = pgMatch(121917141);
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  for (let t = 0; t < 3000 && !w.harness.logs.some((l) => l.startsWith("[DPS] board shown")); t += 5) w.advance(5);
  assert.deepEqual(said(w), [], "shown before the answer");
  assert.ok(!w.boardHost().FindChildTraverse("NSRowHint").classes.has("NSRowHintOn"), "no hint before the answer (it would flash for a player who knows)");
  w.boardHost().FindChildTraverse("NSRowLabels").children[3].events.onactivate(); // ASSISTS -> KILL PARTICIPATION
  w.advance(20000);
  deq(names(w), ["SOULS / MIN", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "DAMAGE / MIN", "OBJ. DAMAGE / MIN", "HEALING ONLY"], "the saved rows, and the click");
  assert.ok(said(w).includes("[DPS] prefs: rows spm,kda,tpl,kp,dpm,odpm,healing (row 4 changed meanwhile: kept)"), said(w).join(" / "));
  deq(JSON.parse(disk[KEY]).rows, saved, "saved as shown");

  const disk2 = { [KEY]: JSON.stringify({ v: 1, rows: saved }) };
  const v = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] }, disk: disk2, offline: true });
  v.boot();
  present(v, pgMatch(121917141));
  v.advance(20000);
  assert.ok(said(v).includes("[DPS] prefs: no answer from the save page"));
  v.boardHost().FindChildTraverse("NSRowLabels").children[0].events.onactivate(); // TOTAL SOULS -> SOULS / MIN, page still down
  v.advance(20000);
  deq(JSON.parse(disk2[KEY]).rows, saved, "nothing written while the page never answered");
  v.web.offline = false;
  present(v, pgMatch(121917142));
  v.advance(30000);
  deq(names(v), ["SOULS / MIN", "KDA", "TAKEN / LIFE", "KILL PARTICIPATION", "DAMAGE / MIN", "OBJ. DAMAGE / MIN", "HEALING ONLY"], "asked again on the next board: the saved rows");
  deq(JSON.parse(disk2[KEY]).rows, saved, "row 1's click and the saved row agree");
});

check("copy: a click on the header match id copies it the stock way, says so, and comes back; a failing stock route falls back to a selected TextEntry", () => {
  // How it could fail: the label takes no click (hittest off, or an ancestor blocks children); the stock event
  // does not reach the page; the feedback
  // stays, or an old timer overwrites a newer match; a throwing route leaves nothing copied or claims success.
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  assert.match(board, /<Label id="NSMatch"[^>]*hittest="true"[^>]*onmouseover="UIShowTextTooltip\( #Citadel_PostGame_CopyMatchID \)"[^>]*onmouseout="UIHideTextTooltip\(\)"/);
  assert.ok(!/hittestchildren="false"/.test(board), "no ancestor blocks the label");
  assert.match(board, /<TextEntry id="NSCopyEntry" class="NSCopyEntry" hittest="false"/);
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const a = pgMatch(121685912);
  present(w, a);
  w.advance(20000);
  const label = w.boardHost().FindChildTraverse("NSMatch");
  assert.equal(w.text("NSMatch"), "MATCH 121685912");
  assert.equal(typeof label.events.onactivate, "function", "the label has a click handler");
  label.events.onactivate();
  // The page callback copies the page's match id; the source only anchors the stock feedback (0x181b2bcb0).
  deq(w.copy.stock.map((p) => p === label), [true], "CitadelPostGameCopyMatchID from #NSMatch");
  deq(w.copy.entry, [], "no fallback needed");
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED");
  assert.ok(label.BHasClass("NSCopied"));
  w.advance(1000);
  label.events.onactivate(); // a second click restarts the feedback
  w.advance(1000);
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED", "the first click's timer does not end the second's");
  w.advance(1000);
  assert.equal(w.text("NSMatch"), "MATCH 121685912");
  assert.ok(!label.BHasClass("NSCopied"));
  // The next match on the reused rows while "copied" shows: its own id, no stale restore.
  label.events.onactivate();
  const b = pgMatch(121917141, { swap: true, win: 2 });
  present(w, b);
  w.advance(3000);
  assert.equal(w.text("NSMatch"), "MATCH 121917141");
  assert.ok(!label.BHasClass("NSCopied"));
  // A throwing stock route: the id goes through the selected TextEntry instead.
  w.copy.stockThrows = true;
  label.events.onactivate();
  deq(w.copy.entry, [{ text: "121917141", selected: true, focused: true }], "fallback copies the bare id");
  assert.equal(w.text("NSMatch"), "MATCH ID COPIED");
  assert.ok(w.harness.logs.some((l) => l === "[DPS] match id copied (entry)"));
  assert.ok(noBoardErrors(w));
});

check("board: objective owners follow the page's own left team (viewer-relative, seen 2026-11-13 on 6861); no side information drops the lanes", () => {
  // How it could fail: the left label is taken for team 1 again (every owner mirrored when team 2 is on the left),
  // or sides are guessed when neither the lane heroes nor the picked button say which team is on the left.
  const run = (extra) => {
    const a = pgMatch(121685912);
    const souls = a.teams.map((team) => team.reduce((s, p) => s + p.net_worth, 0));
    const graph = Object.assign({ duration: a.minutes * 60 + a.seconds, souls, lanes: [[[478, 700], [-1, -1], [-1, -1]]] }, extra);
    const w = boardWorld({ graph });
    w.boot();
    w.fill(a);
    w.fire("CitadelMatchDetailsUpdated", a.id);
    w.advance(30000);
    const tag = "[DPS] data events + ";
    const events = w.harness.logs.filter((l) => l.startsWith(tag)).map((l) => JSON.parse(l.slice(tag.length)));
    return { events, logs: w.harness.logs.filter((l) => l.startsWith("[DPS] scan: lane ")) };
  };
  // The mock lane says team 1's structure falls at 478 and team 2's at 700, whichever side the page shows team 1 on.
  const right = [{ t: 478, tier: "Tier 1", owner: 1, killer: 2 }, { t: 700, tier: "Tier 1", owner: 2, killer: 1 }];
  // The mock repeats one lane for every pick, so each event comes once per lane read.
  const same = (events) => assert.deepEqual([...new Set(events.map((e) => `${e.t}:${e.owner}:${e.killer}`))], right.map((e) => `${e.t}:${e.owner}:${e.killer}`));
  const t1 = run({ left: 1 });
  same(t1.events);
  assert.match(t1.logs[0], /left team 1 by lane heroes, left heroes \d+,\d+$/, t1.logs.join("|"));
  const t2 = run({ left: 2 });
  same(t2.events);
  assert.match(t2.logs[0], /left team 2 by lane heroes, left heroes \d+,\d+$/, t2.logs.join("|"));
  const b2 = run({ left: 2, sides: "button" });
  same(b2.events);
  assert.match(b2.logs[0], /left team 2 by picked button, left heroes (\d+,){5}\d+$/, b2.logs.join("|"));
  same(run({ left: 1, sides: "button" }).events);
  const none = run({ left: 2, sides: "none" });
  assert.equal(none.events.length, 0, "no side information: no objectives drawn");
  assert.match(none.logs[0], /left team unknown, objectives dropped: none \(/, none.logs.join("|"));
});

check("board: the item count is taken again when icons arrive after the build, once per change, with the per-column counts", () => {
  // How it could fail: fitGraph counts at build time only, so icons the stock rows get later never push the graph;
  // or it runs on every safety check and floods the log.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const first = () => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
  const margin = () => String(w.boardHost().FindChildTraverse("NSGraph").style.marginTop);
  const fits = () => w.harness.logs.filter((l) => l.startsWith("[DPS] items: "));
  present(w, pgMatch(121685912));
  w.advance(5000);
  assert.equal(margin(), "8px");
  const n = fits().length;
  assert.match(fits()[n - 1], /^\[DPS\] items: 9 max, 3 rows, graph pushed 0px, per column (\d+,){11}\d+$/, fits()[n - 1]);
  w.advance(5000);
  assert.equal(fits().length, n, "an unchanged count logs nothing more");
  for (let i = 0; i < 6; i++) new MockPanel("CitadelModIcon", first(), ""); // 15 items: 5 rows, no new match
  w.advance(15000); // one column per check
  assert.equal(margin(), "24px", "the late icons pushed the graph");
  assert.equal(fits().length, n + 1, "one line for the change");
  assert.match(fits()[n], /items: 15 max, 5 rows, graph pushed 16px, per column 15,/, fits()[n]);
  w.advance(5000);
  assert.equal(fits().length, n + 1, "and no more until it changes again");
});

check("board: more than 12 final items push the lead graph down (capped), and teardown resets it; stock match id labels lose hit testing and get it back", () => {
  // How it could fail: a 5th or 6th item row runs into the graph; the push stays after a smaller match; the hidden
  // stock #MatchID still takes hover (tooltip over empty space) or is never restored; the header copy needs it.
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const graph = () => w.boardHost().FindChildTraverse("NSGraph");
  const stock = () => w.page.FindChildTraverse("ScoreboardScreen").Children().filter((k) => k.id === "MatchID" || k.BHasClass("MatchMode"));
  const items = () => w.scoreboard.FindChildTraverse("Team1").FindChildTraverse("TeamPlayers").children[0].FindChildTraverse("ItemsContainer");
  const margin = () => String(graph().style.marginTop);
  present(w, pgMatch(121685912));
  w.advance(20000);
  assert.equal(margin(), "8px", "9 items (3 rows): the graph keeps its 8 px margin");
  const labels = stock();
  assert.ok(labels.length > 0, "the stock page has match id labels to hide");
  const hits = labels.map(() => []);
  labels.forEach((k, i) => {
    let value = k.hittest;
    Object.defineProperty(k, "hittest", { get: () => value, set: (v) => { value = v; hits[i].push(v); }, configurable: true });
  });
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 12 items: 4 rows still fit
  present(w, pgMatch(121917141, { swap: true, win: 2 }));
  w.advance(3000);
  assert.equal(margin(), "8px", "12 items (4 rows) fit above the graph");
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 15 items: 5 rows
  present(w, pgMatch(121685912));
  w.advance(3000);
  assert.equal(margin(), "24px", "15 items (5 rows): 8 px + 16 px");
  for (let i = 0; i < 3; i++) new MockPanel("CitadelModIcon", items(), ""); // 18 items: 6 rows
  present(w, pgMatch(121917141, { swap: true, win: 2 }));
  w.advance(3000);
  assert.equal(margin(), "34px", "18 items (6 rows): 8 px + the 26 px cap");
  labels.forEach((k, i) => {
    assert.equal(String(k.style.opacity), "0", "a stock label is invisible");
    assert.equal(k.hittest, false, "and takes no hover or click");
    assert.ok(hits[i].includes(true) && hits[i][hits[i].length - 1] === false, "teardown gave hit testing back before show() took it again");
  });
  const label = w.boardHost().FindChildTraverse("NSMatch");
  label.events.onactivate();
  deq(w.copy.stock.map((p) => p === label), [true], "the header copy does not depend on the stock label");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.match(js, /function stockRestore\(\)[^]*?opacity: "1"[^]*?stockHit\(panel, true\)/, "teardown restores opacity and hit testing");
  assert.ok(/board\.cols = \[\];\s*stockRestore\(\);/.test(js) && /marginTop: `\$\{GRAPH_GAP_PX\}px`/.test(js), "teardown restores the labels and the graph margin");
  assert.ok(noBoardErrors(w));
});

check("board: a screen narrower than 1784 px (1600 + the end tag's 84 px overhang and 8 px, both sides) sets one ui-scale on the frame and the stock scoreboard (never a transform); 16:9, 16:10 and 21:9 write nothing; width 0 retries; teardown resets", () => {
  // How it could fail: a wide screen gets a ui-scale or a transform (the board moves); the transform approach comes back (it clips at the page width); 4:3 or 5:4 scales only one of the two subtrees
  // (rows and header drift apart); the factor is read before the layout exists and sticks; a resize is never seen;
  // the scale outlives teardown; a rebuild (next match) drops the ui-scale; the log line repeats on every 1 s check.
  const fits = (w) => w.harness.logs.filter((l) => /fit: width/.test(l));
  const subjects = (w) => [w.boardHost().FindChildTraverse("NSFrame"), w.scoreboard];
  const size = (w, virtual, uiScale = 1) => Object.assign(w.boardHost(), { actuallayoutwidth: virtual * uiScale, actualuiscale_x: uiScale });
  const noTransform = (p) => ["preTransformScale2d", "transformOrigin"].forEach((k) => assert.equal(p.style[k], undefined, `no ${k} on ${p.id || p.type}`));
  const untouched = (w) => subjects(w).forEach((p) => {
    assert.ok([undefined, "", "100%"].includes(p.style.uiScale), `no ui-scale on ${p.id || p.type}: ${p.style.uiScale}`);
    noTransform(p);
  });
  for (const width of [1920, 1784, 2560]) {
    const w = boardWorld();
    w.boot();
    size(w, width, 1);
    present(w, pgMatch(121685912));
    w.advance(5000);
    assert.equal(w.shown(), 1, "built");
    untouched(w);
    assert.equal(String(w.scoreboard.style.marginTop), "129px", `${width}: the rows stay where they were`);
    assert.equal(fits(w).length, 0, `${width}: no fit line`);
  }
  for (const [width, factor, top, uiScale] of [[1728, "0.968", "125.58px", 1], [1440, "0.807", "108.35px", 1], [1350, "0.756", "102.89px", 1], [1440, "0.807", "108.35px", 2]]) {
    const w = boardWorld();
    w.boot();
    size(w, width, uiScale);
    present(w, pgMatch(121685912));
    w.advance(5000);
    const pct = `${(Number(factor) * 100).toFixed(1)}%`;
    subjects(w).forEach((p) => {
      assert.equal(p.style.uiScale, pct, `${width}: one ui-scale on ${p.id || p.type}`);
      noTransform(p);
    });
    assert.equal(String(w.scoreboard.style.marginTop), top, `${width}: the scoreboard starts where the scaled frame's rows start`);
    deq(fits(w).map((l) => l.replace(/^\[\w+\] /, "")), [`fit: width ${width}, scale ${factor}`], "one line, not one per check");
    w.advance(5000);
    assert.equal(fits(w).length, 1, "an unchanged factor logs and writes nothing again");
    // The next match rebuilds the board: layoutScoreboard and the teardown reset must not leave 100% behind.
    present(w, pgMatch(121685913));
    w.advance(5000);
    subjects(w).forEach((p) => {
      assert.equal(p.style.uiScale, pct, `${width}: a rebuild keeps the ui-scale on ${p.id || p.type}`);
      noTransform(p);
    });
    assert.equal(String(w.scoreboard.style.marginTop), top, `${width}: a rebuild keeps the margin`);
    assert.equal(fits(w).length, 1, "a rebuild logs no second line");
  }
  const w = boardWorld();
  w.boot();
  size(w, 0, 1);
  present(w, pgMatch(121685912));
  w.advance(5000);
  untouched(w);
  assert.equal(fits(w).length, 0, "width 0 writes nothing");
  size(w, 1440, 1);
  w.advance(1100);
  subjects(w).forEach((p) => assert.equal(p.style.uiScale, "80.7%", "the 1 s check retried"));
  size(w, 1920, 1);
  w.advance(1100);
  untouched(w);
  assert.equal(String(w.scoreboard.style.marginTop), "129px", "a resize back to 16:9 restores the margin");
  size(w, 1350, 1);
  w.advance(1100);
  subjects(w).forEach((p) => assert.equal(p.style.uiScale, "75.6%", "a resize is seen"));
  assert.equal(fits(w).length, 3, "one line per change");
  w.boardHost().NSStop();
  untouched(w);
  assert.equal(String(w.scoreboard.style.marginTop), "129px", "teardown resets the margin");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.ok(/board\.fitScale = 1;\s*fitWrite\(1\);/.test(js), "teardown resets the factor");
  assert.ok(noBoardErrors(w));
});

check("board: the damage breakdown lists each player's Damage Dealt by Type under the PLAYER DAMAGE total (largest first, bars on one scale for all 12, icons by name) in place of the stats; the key is fixed Ctrl+Shift+F8 and the look is Paper only", () => {
  // Ported from observer_hud's check of the same name, minus its editor-set look and key (this fork has neither).
  const { w, players, cols } = timelineWorld();
  const host = w.boardHost();
  const btn = host.FindChildTraverse("NSViewBtn");
  const items = (k) => cols[k].parent.FindChildTraverse("ItemsContainer");
  assert.equal(btn.__text, "DAMAGE BREAKDOWN");
  assert.ok(!cols[0].classes.has("NSDmgOn") && items(0).style.visibility !== "collapse", "the stats show first");
  btn.events.onactivate();
  assert.ok(host.classes.has("NSDamageView") && cols.every((c) => c.classes.has("NSDmgOn")), "the board and every column switch");
  assert.ok(cols.every((c, k) => items(k).style.visibility === "collapse"), "the stock item grid gives the list its room");
  assert.equal(btn.__text, "SHOW STATS");
  const lines = (k) => findAll(cols[k], "Panel").filter((p) => p.classes.has("NSDmgLine") && !p.classes.has("NSOff"));
  const label = (line, cls) => findAll(line, "Label").find((l) => l.classes.has(cls)).__text;
  const num = (t) => Number(String(t).replace(/,/g, ""));
  let top = 0;
  players.forEach((p, k) => {
    const ls = lines(k);
    assert.equal(ls.length, 4, `player ${k}: gun, headshots, melee and one ability`);
    const values = ls.map((l) => num(label(l, "NSDmgValue")));
    deq(values, values.slice().sort((x, y) => y - x), `player ${k}: largest first`);
    assert.equal(values.reduce((a, v) => a + v, 0), p.player_dmg, `player ${k}: the lines add up to PLAYER DAMAGE`);
    assert.equal(findAll(cols[k], "Label").find((l) => l.id === "NSDmgTotalValue").__text, enUS(p.player_dmg), "the total over the list");
    top = Math.max(top, ...values);
  });
  // One scale: each bar is its line over the board's largest single line.
  players.forEach((_, k) => lines(k).forEach((l) => {
    const bar = findAll(l, "Panel").find((x) => x.classes.has("NSDmgBar"));
    assert.equal(bar.style.width, `${(100 * num(label(l, "NSDmgValue")) / top).toFixed(1)}%`);
  }));
  const gun = lines(0).find((l) => label(l, "NSDmgName") === "Gun Damage");
  assert.ok(gun.classes.has("NSDmg_gun") && findAll(gun, "Image")[0].src === "file://{images}/hud/abilities/weapon_damage.psd", "gun damage: its class and the stock icon");
  const melee = lines(0).find((l) => label(l, "NSDmgName") === "Melee");
  assert.ok(melee.classes.has("NSDmg_melee"));
  const ability = lines(0).find((l) => label(l, "NSDmgName") === "Singularity");
  assert.ok(ability.classes.has("NSDmg_ability") && !ability.classes.has("NSDmgNoIcon") && findAll(ability, "Image")[0].src === "file://{images}/hud/abilities/sumo/sumo_vacuum.psd", "an ability: its icon by English name");
  btn.events.onactivate();
  assert.ok(!host.classes.has("NSDamageView") && cols.every((c, k) => !c.classes.has("NSDmgOn") && items(k).style.visibility === "visible"), "back to the stats");

  // The fixed key: Ctrl+Shift+F8, the only bind, only while the Scoreboard screen of an open page shows.
  deq(Object.keys(w.harness.keys || {}), ["mod_ctrl+mod_shift+key_f8"], "the one fixed shortcut is bound, no other");
  assert.ok(w.harness.logs.includes("[DPS] shortcut: Ctrl+Shift+F8 bound"));
  const key = w.harness.keys["mod_ctrl+mod_shift+key_f8"];
  w.selectScreen("ScoreboardScreen");
  key();
  assert.ok(host.classes.has("NSDamageView") && btn.__text === "SHOW STATS", "the key opens the breakdown");
  key();
  assert.ok(!host.classes.has("NSDamageView"), "and closes it");
  w.selectScreen("GraphsScreen");
  key();
  assert.ok(!host.classes.has("NSDamageView"), "another post-game screen: the key does nothing");
  assert.ok(w.harness.logs.includes("[DPS] shortcut: ignored (not the Scoreboard screen)"), "and says why");

  // Paper only: no look switch, no editor config is read (the HUD's OHPG1:cfg: relay is not here), the Clean look never applies.
  assert.ok(!host.FindChildTraverse("NSLookBtn"), "no look switch on the board");
  w.fire("ClientUI_FireOutput", `OHPG1:cfg:${JSON.stringify({ look: "clean", key: "mod_ctrl+key_k" })}`);
  w.advance(3000);
  assert.ok(!host.classes.has("NSClean") && cols.every((c) => !c.classes.has("NSClean")), "no Clean look, whatever is sent");
  deq(Object.keys(w.harness.keys), ["mod_ctrl+mod_shift+key_f8"], "and the key stays fixed");
  assert.equal(w.scoreboard.FindChildTraverse("Team1").style.width, "702px", "Paper: 105 px columns, 702 px team");
  // No removed identifier is left in the scripts, styles or layouts.
  const gone = /setLook|onPgConfig|PG_ASK|PG_HELLO|NSLookBtn|NSClean|OHState|OHPG1|\bcardStore\b|CARD_STORE/;
  for (const f of SHIPPED.filter((x) => /\.(js|css|xml)$/.test(x))) {
    const t = read(`panorama/${f}`);
    const m = t.match(gone);
    assert.ok(!m, `${f}: ${m && m[0]} is removed`);
  }
  assert.ok(noBoardErrors(w));
});

check("board: the stock footer nav and REPLAY button are hidden on the board, pop in on hover and for 5 s when the board first shows, and are exactly stock off the board", () => {
  // How it could fail: they stay over the bottom of the board; the hidden nav cannot be hovered (hit testing off, or the events on a panel that never gets the hover);
  // the intro never ends or never starts again on a screen switch; the mouse leaving hides at once (no grace) or while the mouse is still on a child; an inline
  // style outlives the board (other screens, page hidden, teardown); the stock REPLAY button's own events are replaced; the loop polls per frame.
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  assert.match(js, /const FOOT_INTRO_S = 5;/, "5 s intro");
  assert.match(js, /function footClear\(panel\) \{\s*css\(panel, FOOT_STOCK\);/, "restored with explicit stock values, not null");
  assert.match(js, /FOOT_POP = "cubic-bezier\( 0\.3, 1\.6, 0\.5, 1 \)"/, "a pop with overshoot");
  assert.ok(/footMove\(show, instant\)[^]*?transitionProperty: "opacity, transform", \.\.\.how, \.\.\.to/.test(js), "the transition is written before the target");
  const footSrc = js.slice(js.indexOf("// ---------- footer toaster"), js.indexOf("// ---------- progress bar"));
  assert.ok(!/(?<!strip)\.hittest\s*=|hittest:|stockHit/.test(footSrc), "the stock panels keep hit testing (only the own strip's is written)");
  // Live 2026-12-10: the hidden nav took no hover, so an own strip under FooterBar takes it (created before FooterBar, removed at teardown).
  assert.match(footSrc, /root\.MoveChildBefore\(strip, UI\.credit\)/, "the strip sits in the board under the credit strip");
  assert.match(js, /if \(ok\(foot\.strip\)\) foot\.strip\.DeleteAsync\(0\);/, "the strip goes at teardown");
  const KEYS = ["opacity", "transform", "transitionProperty", "transitionDuration", "transitionTimingFunction"];
  const w = boardWorld();
  w.boot();
  const nav = w.page.FindChildTraverse("CarouselNavItems").GetParent();
  const replay = w.page.FindChildTraverse("ReplayButton");
  const zone = replay.GetParent();
  assert.ok(nav.BHasClass("CarouselNav") && zone.BHasClass("FooterBarBR"), "the panels are the page override's");
  // Stock = never written, or written back with the stock value (explicit, not null: a null write leaves opacity 0 hidden live).
  const STOCKV = { opacity: "1", transform: "none", transitionProperty: "none", transitionDuration: "0s", transitionTimingFunction: "ease" };
  const stock = (p) => KEYS.forEach((k) => assert.ok([undefined, "", STOCKV[k]].includes(String(p.style[k]) === "undefined" ? undefined : String(p.style[k])), `${p.id || p.classes}: stock ${k}: ${p.style[k]}`));
  const shown = (p) => String(p.style.opacity) === "1" && p.style.transform === "translateY( 0px )";
  const hidden = (p) => String(p.style.opacity) === "0" && p.style.transform === "translateY( 28px )";
  const both = (f, why) => { assert.ok(f(nav), `nav: ${why}`); assert.ok(f(replay), `replay: ${why}`); };
  const events = () => ({ nav: Object.keys(nav.events).sort(), zone: Object.keys(zone.events).sort(), replay: Object.keys(replay.events).sort() });
  stock(nav); stock(replay);
  assert.deepEqual(events().replay, [], "the stock button's events are not touched");
  present(w, pgMatch(121685912));
  w.advance(5000);
  assert.equal(w.shown(), 1, "built");
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  assert.equal(nav.hittest, true);
  assert.equal(replay.hittest, true);
  both(shown, "the intro shows them");
  assert.equal(nav.style.transitionTimingFunction, "cubic-bezier( 0.3, 1.6, 0.5, 1 )", "the pop overshoots");
  assert.deepEqual(events().replay, [], "still no event on the stock button");
  assert.equal(typeof nav.events.onmouseover, "function");
  assert.equal(typeof zone.events.onmouseout, "function");
  w.advance(2000);
  both(shown, "still shown 3.5 s in");
  w.advance(2500);
  both(hidden, "hidden after the 5 s intro");
  // hover in: both come back, the mouse leaves: after the grace, not at once
  nav.hovered = true; nav.events.onmouseover();
  w.advance(100);
  both(shown, "hover on the hidden nav shows both");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(300);
  both(shown, "grace: not hidden at once");
  nav.hovered = true; nav.events.onmouseover();
  w.advance(1000);
  both(shown, "the mouse came back inside the grace: they stay");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(1000);
  both(hidden, "hidden after the grace");
  assert.equal(replay.style.transitionTimingFunction, "ease-in", "slides out without the overshoot");
  zone.hovered = true; zone.events.onmouseover();
  w.advance(100);
  both(shown, "hover on the REPLAY side shows both");
  zone.events.onmouseout(); // a mouseout while a child still holds the hover (zone.hovered stays true): stays
  w.advance(2000);
  both(shown, "a mouseout with the mouse still on it does not hide");
  zone.hovered = false; zone.events.onmouseout();
  w.advance(1000);
  both(hidden, "hidden");
  // hover during the intro cancels the pending hide; leaving starts a fresh one
  w.selectScreen("GraphsScreen");
  w.advance(3000);
  stock(nav); stock(replay);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  both(shown, "back on the Scoreboard screen: the intro again");
  nav.hovered = true; nav.events.onmouseover();
  w.advance(6000);
  both(shown, "hovered through the intro: stays");
  nav.hovered = false; nav.events.onmouseout();
  w.advance(1000);
  both(hidden, "and goes after the mouse leaves");
  // off the board everything is stock, and a late event does nothing
  w.selectScreen("GraphsScreen");
  w.advance(3000);
  stock(nav); stock(replay);
  nav.events.onmouseover();
  w.advance(500);
  stock(nav); stock(replay);
  w.selectScreen("ScoreboardScreen");
  w.advance(1500);
  both(shown, "intro");
  w.page.RemoveClass("PageVisible");
  w.advance(1500);
  stock(nav); stock(replay);
  w.page.AddClass("PageVisible");
  w.advance(1500);
  both(shown, "page shown again: the intro");
  w.advance(6000);
  both(hidden, "hidden");
  w.boardHost().NSStop();
  stock(nav); stock(replay);
  assert.ok(noBoardErrors(w));
  // no polling: a hidden footer on a quiet board costs only the 1 s check
  const w2 = boardWorld();
  w2.boot();
  present(w2, pgMatch(121685912));
  w2.selectScreen("ScoreboardScreen");
  w2.advance(9000);
  const nav2 = w2.page.FindChildTraverse("CarouselNavItems").GetParent();
  assert.equal(String(nav2.style.opacity), "0", "hidden");
  const before = w2.harness.operationCounts.schedules;
  w2.advance(10000);
  const used = w2.harness.operationCounts.schedules - before;
  assert.ok(used <= 14, `a hidden footer on a quiet board schedules only the 1 s check (${used} in 10 s)`);
});

check("board: the lead plot spans to the background's right edge (12 px inner pad) and the end tag hangs outside it at the last point's height, never clipped", () => {
  // How it could fail: the plot stops short of the background again (dead space); the tag moves back inside it; the tag is cut by an ancestor's clip; the time axis
  // end label or an objective icon leaves the background; the board is not widened for the tag's overhang (the screen's edge cuts it).
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  const geo = /paper: \{[^}]*?chartW: (\d+), plotW: (\d+), tagX: (\d+),/.exec(js);
  assert.ok(geo, "geometry numbers");
  const [chartW, plotW, tagX] = geo.slice(1).map(Number);
  const rule = (sel) => [...css.matchAll(new RegExp(`(?:^|\\n)${sel.replace(/\./g, "\\.")}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]).join("\n");
  const cssPx = (sel, prop) => Number((new RegExp(`(?:^|[\\s;])${prop}:\\s*(\\d+)px`).exec(rule(sel)) || [])[1]);
  assert.equal(cssPx(".NSGraphPlot", "width"), 1600, "the background is 1600 px");
  assert.equal(plotW, 1600);
  assert.equal(chartW, plotW - 12, "a 12 px inner pad");
  assert.equal(cssPx(".NSGraphMid", "width"), chartW, "the mid guide spans the plot");
  assert.ok(tagX >= plotW && tagX - plotW <= 8, "the tag starts at the background's right edge");
  assert.match(js, /function placeEndTag\(\)/);
  assert.ok(!/geometry\.chartW \+ 8/.test(js) && !/chartW \+ 96/.test(js), "nothing still leaves room for the tag inside the plot");
  assert.match(js, /over: 84,/);
  assert.match(js, /2 \* \(geometry\.over \+ 8\)/, "the board is widened for the overhang");
  // overflow: the tag's own layer and its parent are noclip; no ancestor up to the board clips
  assert.match(rule(".NSGraphDraw"), /overflow: noclip/);
  assert.match(rule(".NSGraph"), /overflow: noclip/);
  for (const sel of [".NSBoard", ".NSFrame"]) assert.doesNotMatch(rule(sel), /overflow:\s*(?:clip|scroll)/, `${sel} does not clip`);
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  // Live 2026-12-10: past the graph's box the tag was laid out but not drawn (the fading frame draws only inside its box), so it is in a
  // layer of the board root, before the frame, and placed from the graph's window position.
  assert.ok(/<Panel id="NSGraphOver"[^>]*>\s*<Panel id="NSGraphAxis"[^>]*\/>\s*<Label id="NSGraphEnd"[^]*<Panel id="NSFrame"/.test(board), "the tag is in the board root's layer, outside the fading frame");
  const m = pgMatch(121685912);
  m.minutes = 30;
  m.seconds = 57;
  const T = m.teams.map((t) => t.reduce((s, p) => s + p.net_worth, 0));
  const lanes = [[[300, 520], [700, -1], [-1, -1]], [[410, 600], [800, 1200], [-1, 1300]], [[350, -1], [-1, -1], [-1, -1]]];
  const w = boardWorld({ graph: { duration: 30 * 60 + 57, souls: T, lanes } });
  w.boot();
  w.fill(m);
  w.fire("CitadelMatchDetailsUpdated", m.id);
  w.advance(30000);
  const host = w.boardHost();
  const canvas = host.FindChildTraverse("NSGraphCanvas");
  const xs = (canvas.__draws || []).flatMap((d) => d.pts.filter((_, i) => i % 2 === 0));
  assert.ok(xs.length > 20, "the plot is drawn");
  const guides = (canvas.__draws || []).filter((d) => d.n === 2 && d.pts[0] === 0);
  assert.ok(guides.length >= 4 && guides.every((d) => d.pts[2] === chartW), "the scale guides span the plot");
  assert.ok(Math.max(...xs) >= chartW && Math.max(...xs) <= plotW, `the lines reach ${chartW} and stay on the background (max ${Math.max(...xs)})`);
  const end = host.FindChildTraverse("NSGraphEnd");
  assert.match(js, /marginLeft: `\$\{\(\(d\.x - r\.x\) \/ s \+ geometry\.tagX \* k\)/, "the tag sits outside the background (tagX past the plot, scaled with the frame)");
  // Review 2026-12-10: the layer is outside the frame, so the tag shows only while the board is shown, after the reveal, in the stats
  // view; it is hidden off the board and at teardown, and placed again after a fit change and on the way back from the damage view.
  assert.match(js, /const want = board\.tagOn && !board\.revealing && board\.view !== "damage" && board\.graphScale > 0;/, "the tag shows only on the shown board, after the reveal, in the stats view");
  assert.match(js, /if \(!UI\.page\.BHasClass\("PageVisible"\)\) \{\s*footOff\(\);\s*endTagOn\(false\);/, "hidden with the page");
  assert.match(js, /if \(shown\) footOn\(\); else footOff\(\);\s*endTagOn\(shown\);/, "follows the board's shown state");
  assert.match(js, /function teardown\(\) \{[^]*?board\.revealToken\+\+;\s*board\.revealing = false;\s*endTagOn\(false\);/, "teardown hides it and ends the reveal state");
  assert.match(js, /function fitWrite\(s\) \{[^}]*?\}[^]*?if \(board\.tagOn\) endTagSoon\(\);/, "placed again after a fit change");
  assert.match(js, /function setView\(view\) \{[^]*?renderDamage\(\);\s*if \(board\.tagOn\) endTagSoon\(\);/, "placed again on the way back from the damage view");
  // User 2026-12-10: hovering the graph hides the final-lead tag (the chip shows the lead at the cursor); leaving brings it back.
  assert.match(js, /if \(ok\(UI\.hover\)\) UI\.hover\.AddClass\("NSHoverOn"\);\s*if \(ok\(UI\.end\)\) UI\.end\.style\.opacity = "0";/, "hover hides the tag");
  assert.match(js, /function restoreFinal\(\) \{\s*board\.hoverCol = -1;\s*if \(board\.tagOn\) endTagSoon\(\);/, "leaving brings it back");
  assert.match(js, /if \(ok\(UI\.end\)\) UI\.end\.style\.opacity = on && board\.hoverCol < 0 \? "1" : "0";/, "a re-show while hovering keeps it hidden");
  const marks = host.FindChildTraverse("NSGraphMarks").Children();
  const dot = marks.filter((p) => p.BHasClass("NSGraphEndDot"))[0];
  assert.ok(dot, "the end dot");
  const dotX = parseFloat(dot.style.marginLeft) + 5;
  const dotY = parseFloat(dot.style.marginTop) + 5;
  assert.ok(Math.abs(dotX - chartW) < 0.6, `the last point is at the plot's end (${dotX})`);
  assert.ok(end, "the tag");
  const ticks = host.FindChildTraverse("NSGraphTicks").Children();
  const endTick = ticks.find((p) => p.BHasClass("NSTickEnd"));
  assert.equal(endTick.__text, "30:57", "the end time label");
  assert.ok(parseFloat(endTick.style.marginLeft) + 60 <= plotW, "the end time label stays on the background");
  for (const icon of host.FindChildTraverse("NSGraphEvents").Children()) assert.ok(parseFloat(icon.style.marginLeft) + 26 <= chartW + 0.01, "an objective icon stays on the plot");
  for (const stem of host.FindChildTraverse("NSGraphStems").Children()) assert.ok(parseFloat(stem.style.marginLeft) <= chartW, "a drop line stays on the plot");
  assert.ok(noBoardErrors(w));
});

check("replay shader: pak11 ships the patched Panorama pixel shader, and the script, the layer textures and the shader agree on their layout", () => {
  // How it could fail: the build forgets raw/ (the SHADER switch draws the stock `hue` blend: grey squares); the layer
  // packing, the texture size or the layer count change on one side only (a panel reads another layer's bit: floors
  // in the air); the Image loses its `hue` blend mode (no shader runs).
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (!e.name.startsWith(".")) files.push(path.relative(path.join(MODULE, "raw"), full).replace(/\\/g, "/"));
    }
  };
  walk(path.join(MODULE, "raw"));
  deq(files, ["shaders/vfx/panorama_pc_50_ps.vcs"], "raw/ is the shader file only");
  assert.ok(fs.statSync(path.join(MODULE, "raw", files[0])).size > 10000, "a whole shader file");
  const build = fs.readFileSync(path.join(REPO, "build_detailed_postgame.ps1"), "utf8");
  assert.match(build, /\$raw = @\('shaders\/vfx\/panorama_pc_50_ps\.vcs'\)/, "the build ships it");
  assert.match(build, /\$images = @\('rp_ground', 'rp_lanes', 'rp_nav'\) \+ @\(0\.\.46 \| ForEach-Object \{ "rp_vol_\$_" \}\)/, "the build compiles the layers");
  const gen = readRaw("scripts/gen-replay-shader.py");
  const [, tex, layers, pt] = gen.match(/^VOL_TEX, LAYERS, PT, GS = (\d+), (\d+), (\d+), \d+$/m) || [];
  assert.ok(tex, "gen-replay-shader.py: VOL_TEX, LAYERS, PT, GS");
  assert.match(gen, /^STOCK_MD5 = "9f68f36bcb6cfe792c50a3de8a9cb59c"/m, "made from the stock file of builds 6913-6915");
  const js = script("pg_replay.js");
  const vol = JSON.parse(js.match(/const VOL = (\{.*\});/)[1]);
  const volGen = readRaw("scripts/gen-replay-volume.py");
  assert.deepEqual([vol.tex, vol.layers, vol.perTex], [+tex, +layers, +pt], "the script's VOL = the shader's constants");
  assert.match(volGen, new RegExp(`^PER_TEX = ${pt}\\b`, "m"), "gen-replay-volume.py packs the same way");
  assert.ok(vol.perTex === 1 && vol.textures === vol.layers, "every layer has its own texture: coverage, value, light");
  assert.equal(vol.roof, Math.floor((256 - vol.z0) / vol.dz) + 1, "roof colours start above the street's layer");
  const hlsl = readRaw("scripts/shader/buildings.hlsl");
  assert.match(hlsl, /round\(dot\(v1\.rgb, LAYERS\)\) \* SA/, "the layer's number rides in the wash, (layer + 1) / LAYERS in one channel, and is rounded (8 bits of sRGB)");
  assert.match(gen, new RegExp(`"LAYERS": f"\\{LAYERS\\}\\.0", "U": "\\(1\\.0 / LAYERS\\)"`), "the colour ramp's unit");
  // the outline is a distance (red), apart from the height (green): both sampled bilinearly, a sample solid when it
  // is inside the outline and under the surface (to build 7 one value was both: the comb under diagonal roof rims)
  assert.match(hlsl, /float3 s = t0\.SampleLevel\(s0, uv, 0\)\.rgb;\s+float2 q = s\.rg;/, "coverage, value and light in one bilinear sample; the previous sample is kept");
  assert.match(hlsl, /\[loop\] while \(i < n && \(s\.r < 0\.5 \|\| s\.g < VTOP - k \* i\)\) \{/, "the slab is ray-marched (walls solid from any tilt): solid = inside the outline and under the surface");
  assert.match(hlsl, /q = s\.rg;\s+i = min\(i \+ max\(\(0\.5 - s\.r\) \* SD2, HS\), n\);/, "outside the outline the step is the distance to it, inside HS; the last sample on the slab's bottom");
  assert.match(hlsl, /\[branch\] if \(s\.r < 0\.5 \|\| s\.g < VBASE\) discard;\s+else \{/, "a miss shows the layers below and takes no sample after the march");
  assert.match(hlsl, /float j = t0\.SampleLevel\(s0, uv \+ st \* \(i \+ 0\.5\), 0\)\.g - q\.g;/, "the value's rise from the previous sample to half a texel ahead");
  assert.match(hlsl, /float w = saturate\(max\(s\.g < VCOV && q\.r >= 0\.5 \? JB - j \* JA : 0, 1 - n \* WK\)\);/,
    "a wall came in through the outline's side (the previous sample outside), a face inside an outline climbs, a cut solid is over VCOV; else a roof. The walls' tone fades in with the tilt (no dark slivers round the buildings in 2D)");
  assert.match(hlsl, /lerp\(0\.5 \* W0, s\.b, w\)/, "a roof x the map's hillshade (the texture's blue, 0.5 flat); a wall, a face and a cut solid the walls' tone");
  assert.match(hlsl, /EDGE \* \(s\.g > VTOP \? w \* saturate\(min\(j \* EJ, n \* rb \* \(EK \/ \(TEX \* SPP\)\)\)\) : 0\)/, "the highlight: a roof's band before a wall's foot, where the wall is ahead (not edge-on), by the tilt and the zoom");
  assert.match(gen, /tuple\(2 \* f\(a, /, "the colours are doubled for the light's 0.5 on flat ground");
  // the light channel of the street's texture (layer 11): flat ground, 0.5 (sRGB byte 188), or the walls' tone under
  // the layer above, over most of the map, and no texel over SH_MAX or under the walls' tone
  {
    const [, shMin, shMax] = readRaw("scripts/gen-replay-volume.py").match(/^SH_MIN, SH_MAX = ([\d.]+), ([\d.]+)\b/m).map(Number);
    assert.ok(shMin > 0.3 && shMin < 1 && shMax > 1 && shMax <= 2, "the light is a shade of the roof's colour");
    const wallTone = +readRaw("scripts/gen-replay-volume.py").match(/^WALL_TONE = ([\d.]+)\b/m)[1];
    assert.equal(wallTone, 0.5 * +gen.match(/"W0": "([\d.]+)"/)[1], "the light under a wall = the shader's wall tone");
    const png = fs.readFileSync(path.join(MODULE, "panorama/images/detailed_postgame/replay/rp_vol_11.png"));
    const idat = [];
    for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) if (png.toString("latin1", at + 4, at + 8) === "IDAT") idat.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    assert.deepEqual([png[24], png[25]], [8, 6], "rp_vol_11 is 8-bit RGBA");
    const raw = require("zlib").inflateSync(Buffer.concat(idat)), W = png.readUInt32BE(16), n = W * 4;
    const srgb = (v) => Math.round((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
    let prev = Buffer.alloc(n), cur = Buffer.alloc(n), flat = 0, out = 0;
    for (let y = 0; y < W; y++) {
      const f = raw[y * (n + 1)], row = raw.subarray(y * (n + 1) + 1, (y + 1) * (n + 1));
      for (let i = 0; i < n; i++) {
        const a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0, pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        cur[i] = (row[i] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      for (let x = 2; x < n; x += 4) { if (cur[x] === srgb(0.5) || cur[x] === srgb(wallTone)) flat++; if (cur[x] < srgb(wallTone) - 1 || cur[x] > srgb(0.5 * shMax) + 1) out++; }
      [prev, cur] = [cur, prev];
    }
    assert.ok(flat / (W * W) > 0.8, `flat light or the walls' tone over most of the map (${(flat / (W * W)).toFixed(3)})`);
    assert.match(readRaw("scripts/gen-replay-volume.py"), /o = vec4\(wz, nz\.z, nz\.x, nz\.y\);/, "the light comes from the mesh's face normals (the peel records each top's)");
    assert.equal(out, 0, "the light stays between the walls' tone and SH_MAX");
  }
  assert.match(hlsl, /float3 col = \(s\.g \* \(U \* SB\) \+ SC \+ round\(dot\(v1\.rgb, LAYERS\)\) \* SA\) \* \(uv\.y \* TINTM \+ TINTM0\)/, "the colour by true height through every layer, x the teams' tint");
  const volVals = volGen.match(/^V_VIRTUAL, V_BASE, V_SPAN, V_COVER = ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)$/m).slice(1).map(Number);
  const look = (k) => +gen.match(new RegExp(`"${k}": "([\\d.]+)"`))[1];
  assert.ok(look("HS") > 0 && look("HS") <= 0.5, "the fine step stays inside a texel");
  // the coverage: the shader's step = the texture's distance scale x 0.9 (a longer step could pass a thin wall), and
  // a facade survives the smaller texture (thicken)
  const covS = +volGen.match(/^COV_S = ([\d.]+)\b/m)[1];
  assert.match(gen, new RegExp(`^COV_S = ${covS.toFixed(1)}\\b`, "m"), "the shader's constants use the texture's distance scale");
  assert.match(gen, /"SD2": f"\{2 \* COV_S \* 0\.9:\.2f\}"/, "the step outside an outline is 0.9 of the distance to it");
  assert.match(volGen, new RegExp(`^OUT = ${vol.tex - 2 * vol.pad}\\b`, "m"), "gen-replay-volume.py writes the textures at VOL's size");
  assert.match(volGen, /thick = thicken\(mask\)/, "thin facades are grown before the distance is taken");
  // a ramp's foot: V_VIRTUAL is never solid (its sRGB byte decodes under V_BASE) and within JUMP of a low top, so the
  // foot is a slope down to the layer's bottom, not a dark line across the ramp at every layer it climbs through (its
  // texels are inside the coverage's outline: mask = v > 0)
  const srgbByte = (v) => Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  const byteLin = (b) => (b / 255 <= 0.04045 ? b / 255 / 12.92 : Math.pow((b / 255 + 0.055) / 1.055, 2.4));
  assert.ok(byteLin(srgbByte(volVals[0])) < volVals[1] && volVals[1] - byteLin(srgbByte(volVals[0])) < 0.02, "V_VIRTUAL sits just under V_BASE");
  assert.match(gen, new RegExp(`^V_BASE, V_SPAN = ${volVals[1]}, ${volVals[2]}\\b`, "m"), "the colour ramp uses the texture's V_BASE and V_SPAN");
  deq([look("VTOP"), look("VSPAN")], [volVals[1] + volVals[2], volVals[2]], "the shader's thresholds = the texture's values");
  assert.ok(volVals[0] < volVals[1] && volVals[1] + volVals[2] < look("VCOV") && look("VCOV") < volVals[3], "a covered texel is over VCOV, the highlight's band between VTOP and VCOV");
  assert.match(volGen, /mask = v > 0 /, "a ramp's foot (V_VIRTUAL) is inside the outline");
  // the march has no cap of its own: the tilt cap keeps a slab under 48 texels (tan(PITCH_MAX) x layer height in texels)
  const pitchMax = +js.match(/const PITCH_MAX = (\d+);/)[1];
  const mapTex = vol.tex - 2 * vol.pad;
  assert.ok(Math.tan(pitchMax * Math.PI / 180) * vol.dz / 21504 * mapTex <= 48, `the march is bounded at PITCH_MAX ${pitchMax}`);
  // the textures' margin past the map covers a slab's march at the steepest tilt (else a building at the map's edge
  // loses the lower part of its upper layers: the game draws a layer only over its panel; live 2026-12-21)
  assert.ok(vol.pad >= Math.tan(pitchMax * Math.PI / 180) * vol.dz / 21504 * mapTex, "the margin covers the march at PITCH_MAX");
  assert.equal(vol.tex / mapTex, RP_VOL_SPAN, "the validator's panel span = the textures'");
  assert.match(gen, new RegExp(`^VOL_PAD = ${vol.pad}\\b`, "m"), "the shader's constants use the same margin");
  assert.match(volGen, new RegExp(`^PAD = ${vol.pad}$`, "m"), "gen-replay-volume.py pads the same");
  assert.match(js, /const side = view\.M \* VOL\.tex \/ \(VOL\.tex - 2 \* VOL\.pad\);\s+const k = texK\(VOL\.tex, side\);/, "the panel is the texture's size, margin included");
  // the march length is never the root of a negative number: in perspective |ddy| / |ddx| falls under 1 below the
  // screen's centre with the camera nearly top-down, and NaN missed every layer there (live 2026-12-20: the lower
  // screen black at tilt 1.6, zoom 2; user: "when looking at a certain angle down there doesn't render")
  assert.match(hlsl, /float n = sqrt\(abs\(b2 \/ dot\(dx, dx\) \* \(SPP \* SPP\) - SPP \* SPP\)\);/, "the march length's root takes abs");
  assert.ok(!/\bsqrt\((?!abs\()/.test(hlsl.replace(/\/\/.*$/gm, "")), "no other root of a possibly negative number");
  assert.match(cssBody(read("panorama/styles/detailed_postgame/pg_replay.css"), ".RPCityImg"), /-s2-mix-blend-mode: hue;/, "the Image runs the hue slot");
  for (let t = 0; t < vol.textures; t++) {
    assert.match(readRaw(`panorama/images/detailed_postgame/replay/rp_vol_${t}.vtex`), /"m_colorSpace" "string" "srgb"/, "tagged as the engine reads it");
    const png = fs.readFileSync(path.join(MODULE, `panorama/images/detailed_postgame/replay/rp_vol_${t}.png`));
    assert.equal(png.readUInt32BE(16), vol.tex, `rp_vol_${t} is ${vol.tex} px`);
  }
});

check("standalone: only its own detailed_postgame files, every include resolves, the page is the pinned stock page plus the loader and the replay screen", () => {
  // How it could fail: a path still points at observer_hud/ (pak10's files would load, or nothing); an
  // include names a file the pak does not ship; the page drifts from stock when Valve changes it.
  const expected = ["layout/post_game/citadel_db_page_post_game_new.xml", "layout/detailed_postgame/pg_board.xml", "layout/detailed_postgame/pg_column.xml",
    "layout/detailed_postgame/pg_replay.xml",
    "scripts/detailed_postgame/pg_board.js", "scripts/detailed_postgame/pg_damage_icons.js", "scripts/detailed_postgame/pg_item_icons.js",
    "scripts/detailed_postgame/pg_loader.js", "scripts/detailed_postgame/pg_replay.js", "scripts/detailed_postgame/pg_replay_tables.js", "styles/detailed_postgame/pg_board.css",
    "styles/detailed_postgame/pg_replay.css", "styles/detailed_postgame/pg_snow.css", "styles/detailed_postgame/pg_tokens.css"].concat(REPLAY_IMAGES.flatMap((name) =>
    [`images/detailed_postgame/replay/${name}.png`, `images/detailed_postgame/replay/${name}.vtex`]));
  deq(SHIPPED, expected.sort(), "the source tree is exactly the board and the replay page");
  const compiled = { vjs_c: "js", vcss_c: "css", vxml_c: "xml", vtex: "vtex" };
  for (const rel of SHIPPED.filter((f) => !f.endsWith(".png"))) {
    const text = read(`panorama/${rel}`);
    assert.ok(!/(?:s2r:\/\/|file:\/\/\{resources\}\/)[^"]*observer_hud|OHState/.test(text), `${rel} loads no Observer HUD file`);
    for (const [, file, ext] of text.matchAll(/s2r:\/\/panorama\/([\w/]+)\.(vjs_c|vcss_c|vxml_c|vtex)/g)) {
      if (!file.includes("detailed_postgame/")) continue; // a stock asset (masks, textures)
      assert.ok(SHIPPED.includes(`${file}.${compiled[ext]}`), `${rel}: ${file}.${ext} is shipped`);
    }
    for (const [, file] of text.matchAll(/file:\/\/\{resources\}\/(layout\/detailed_postgame\/[\w/]+\.xml)/g)) assert.ok(SHIPPED.includes(file), `${rel}: ${file} is shipped`);
  }
  for (const rel of SHIPPED.filter((f) => f.endsWith(".vtex"))) assert.ok(read(`panorama/${rel}`).includes(`"panorama/${rel.replace(/\.vtex$/, ".png")}"`), `${rel} reads its own png`);
  // The page: the stock page pinned by Observer HUD (the same GameTracking pin) plus our include and our own carousel
  // screen (#ReplayScreen, last), minus the flame src.
  const pin = JSON.parse(fs.readFileSync(path.join(REPO, "observer_hud", "stock-pin.json"), "utf8"));
  const flame = ' src="file://{resources}/videos/pick_screen/play_btn_grn_flame.webm"';
  const page = read("panorama/layout/post_game/citadel_db_page_post_game_new.xml");
  assert.ok(!page.includes(flame), "flame src dropped");
  assert.equal(page.split("detailed_postgame/pg_loader.vjs_c").length, 2, "one loader include");
  assert.equal(page.split(REPLAY_SCREEN).length, 2, "the replay screen once, after the Graphs screen");
  const restored = page.replace('\t\t<include src="s2r://panorama/scripts/detailed_postgame/pg_loader.vjs_c" />\n', "")
    .replace(REPLAY_SCREEN, "")
    .replace('<MoviePanel id="PlayButtonFX" class="btn_fx"', `<MoviePanel id="PlayButtonFX" class="btn_fx"${flame}`);
  assert.equal(crypto.createHash("sha256").update(restored).digest("hex"),
    pin.files["game/citadel/pak01_dir/panorama/layout/post_game/citadel_db_page_post_game_new.xml"], "post-game page = stock + loader - flame src");
  assert.match(read("panorama/scripts/detailed_postgame/pg_loader.js"), /play_btn_grn_flame\.webm/);
});

check("standalone: the credit strip (donate link) sits under the page nav, shows with the board, only DONATE is hittable, a click opens Ko-fi, teardown hides it", () => {
  // How it could fail: the strip is missing or shows another version text; it or its text covers the stock nav, ESC BACK or
  // the replay buttons (a hittable ancestor or label); DONATE opens the wrong page or another event; the strip shows on
  // another post-game screen or after teardown; it sits inside the scaled frame; it leaked into observer_hud.
  const board = read("panorama/layout/detailed_postgame/pg_board.xml");
  const js = read("panorama/scripts/detailed_postgame/pg_board.js");
  const css = read("panorama/styles/detailed_postgame/pg_board.css");
  assert.match(js, /const MOD_VERSION = "5";/);
  assert.match(js, /const CREDIT_TEXT = `DETAILED POSTGAME V\$\{MOD_VERSION\} BY HANTURAYA`;/);
  const strip = board.match(/<Panel id="NSCredit"[\s\S]*?\n\t\t<\/Panel>/);
  assert.ok(strip, "strip in the layout");
  assert.ok(board.indexOf('id="NSCredit"') < board.indexOf('id="NSFrame"') && !/<Panel id="NSFrame"[\s\S]*id="NSCredit"/.test(board), "sibling of the frame, outside the ui-scale");
  const hit = [...strip[0].matchAll(/<(?:Panel|Label)\b[^>]*>/g)].map((m) => [m[0].match(/id="([^"]+)"|class="([^"]+)"/), /hittest="true"/.test(m[0]), /hittest="false"/.test(m[0])]);
  assert.equal(hit.filter((h) => h[1]).length, 1, "exactly one hittable element");
  assert.ok(/id="NSCreditDonate"[^>]*hittest="true"/.test(strip[0]));
  assert.ok(hit.filter((h) => !h[1]).every((h) => h[2]), "everything else says hittest=false");
  assert.match(css, /\.NSCredit\s*\{[^}]*horizontal-align: center;[^}]*vertical-align: bottom;/);
  assert.match(css, /\.NSCredit\s*\{[^}]*height: 18px;[^}]*margin-bottom: 4px;/);
  assert.match(css, /\.NSCreditDonate:hover\s*\{\s*color: #FBDCA0;/);
  assert.match(js + css + board, /STANDALONE ONLY/);
  for (const [name, text] of [["pg_board.js", js], ["pg_board.css", css], ["pg_board.xml", board]]) assert.match(text, /STANDALONE ONLY|standalone-only|standalone only/i, `${name} marks the block`);
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const host = w.boardHost();
  const credit = host.FindChildTraverse("NSCredit");
  const donate = host.FindChildTraverse("NSCreditDonate");
  assert.equal(w.text("NSCreditText"), "DETAILED POSTGAME V5 BY HANTURAYA");
  assert.ok(!credit.BHasClass("NSOn") && !credit.BHasClass("NSIntro"), "hidden before the board shows");
  present(w, pgMatch(121685912));
  w.advance(20000);
  assert.equal(w.shown(), 1, "board built");
  assert.ok(credit.BHasClass("NSOn"), "laid out with the board");
  assert.equal(credit.BHasClass("NSIntro"), host.FindChildTraverse("NSFrame").BHasClass("NSIntro"), "the strip follows the frame's entrance");
  w.selectScreen("ScoreboardScreen");
  w.advance(3000);
  assert.ok(credit.BHasClass("NSOn") && credit.BHasClass("NSIntro"), "on the Scoreboard screen: shown, in the same intro as the frame");
  assert.ok(host.FindChildTraverse("NSFrame").BHasClass("NSIntro"));
  assert.equal(typeof donate.events.onactivate, "function", "DONATE takes the click");
  assert.equal(w.text("NSCreditText"), "DETAILED POSTGAME V5 BY HANTURAYA");
  donate.events.onactivate();
  deq(w.copy.urls, ["https://ko-fi.com/hantuaraya"], "one ExternalBrowserGoToURL with the Ko-fi page");
  // another post-game screen: the frame loses NSIntro and so does the strip (DONATE collapses with it, so it takes no click)
  w.selectScreen("GraphsScreen");
  w.advance(5000);
  assert.ok(!host.FindChildTraverse("NSFrame").BHasClass("NSIntro"), "frame hidden off the Scoreboard screen");
  assert.ok(!credit.BHasClass("NSIntro"), "strip hidden off the Scoreboard screen");
  w.selectScreen("ScoreboardScreen");
  w.advance(3000);
  assert.ok(credit.BHasClass("NSIntro"), "back on the Scoreboard screen");
  host.NSStop();
  assert.ok(!credit.BHasClass("NSOn") && !credit.BHasClass("NSIntro"), "hidden after teardown");
  assert.ok(noBoardErrors(w));
  // the observer fork is untouched
  for (const f of ["observer_hud/panorama/scripts/observer_hud/pg_board.js", "observer_hud/panorama/layout/observer_hud/pg_board.xml", "observer_hud/panorama/styles/observer_hud/pg_board.css"]) {
    const t = fs.readFileSync(path.join(REPO, f), "utf8");
    assert.ok(!/NSCredit|ko-fi|HANTURAYA/i.test(t), `${f}: no credit strip`);
  }
});

check("standalone: no observer extras - no web page, no handoff listener, stock team names, no organiser or alias", () => {
  // How it could fail: a leftover store call loads a hosted page for every match; a leftover handoff
  // listener lets another mod's OHM1 message rename the teams; the header or graph shows a card's names.
  for (const name of ["pg_board.js", "pg_loader.js"]) {
    // the standalone credit strip's Ko-fi constant and the row layout's save page are the only URLs
    const js = script(name).replace(/^.*const DONATE_URL = .*$/m, "").replace(/^.*const PREFS_URL = .*$/m, "");
    for (const bad of [/https?:\/\//, /ClientUI_FireOutput/, /\$\.OHState/, /\bOH\./]) assert.ok(!bad.test(js), `${name}: no ${bad}`);
  }
  const w = boardWorld({ graph: { duration: 31 * 60 + 7, souls: [140000, 150000] } });
  w.boot();
  const m = pgMatch(121917141);
  present(w, m);
  w.advance(20000);
  assert.equal(w.shown(), 1, "the board is shown");
  deq(w.bus.map((e) => e.name), ["CitadelMatchDetailsUpdated"], "one listener: the match event");
  w.fire("ClientUI_FireOutput", `OHM1:${JSON.stringify({ a: m.teams[0].map((p) => Number(p.account)), b: m.teams[1].map((p) => Number(p.account)), t: [["Night Owls", "NOW", "https://img.test/o.png"], ["Brass Saints", "BRS", ""]], r: ["Community Cup", ""], w: 1, id: "", at: 7000 })}`);
  w.advance(2000);
  deq([w.text("NSTeamName1"), w.text("NSTeamName2")], ["Hidden King", "Archmother"], "stock team names");
  // One web panel: the row layout's save page (user 2026-11-23), nothing else is loaded.
  assert.equal(findAll(w.dash, "CitadelHTMLPanel").length, 1, "one web panel");
  assert.ok(w.web.urls.length > 0 && w.web.urls.every((url) => url === "about:blank" || url.startsWith(PREFS_URL)), "only the save page");
  assert.equal(findAll(w.dash, "Image").filter((p) => p.id !== "NSSlotLock").length, 0, "no logo image (the item slots' lock is the stock one)");
  assert.ok(!w.boardHost().FindChildTraverse("NSOrgText") && !w.boardHost().FindChildTraverse("NSAlias"), "no organiser or alias labels");
  // Steam names from our own CitadelUserName on each plate.
  const plates = w.columns().map((c) => c.FindChildTraverse("NSPlate"));
  assert.equal(plates.length, 12);
  for (const plate of plates) assert.ok(findAll(plate, "CitadelUserName").length === 1, "one name per plate");
  assert.ok(!w.harness.logs.some((l) => /store|alias|card/i.test(l)), "no store, alias or card lines");
  assert.ok(w.harness.logs.some((l) => l.startsWith("[DPS] scan done")), "the scan finished");
  assert.ok(noBoardErrors(w));
});


// The estimate (~) is the last resort (user 2026-12-22: "eliminate ~ estimates wherever the demo has the real data"): nothing is
// estimated while the cooldown job is asked, running or asked again; a failed job is asked again; a match whose demo or page has no
// cooldown data keeps the estimate and the status line says so; op ev version 9 reads the tables the demo has.
function estimateMatch() {
  const meta = replayMeta();
  const pl = (slot) => meta.match_info.players.find((p) => p.player_slot === slot);
  const buy = (slot, t, id, info) => pl(slot).items.push({ game_time_s: t, item_id: id, upgrade_id: 0, sold_time_s: 0, flags: 0,
    imbued_ability_id: 0, upgrade_info: info || 0 });
  pl(6).hero_id = 88; // Hexing Brew (no row in the synthetic cooldown job)
  pl(6).items = [];
  buy(6, 10, 2003165630, 1 << 16);
  buy(12, 10, 1235098866, 1 << 16); // Explosive Barrel: 2 charges, rows in the synthetic cooldown job
  buy(6, 20, 1976391348);
  const demo = replayDemo();
  const h = (s) => (5 << 14) | (100 + s);
  demo[6].push({ tick: 100 * 64, p: h(6), c: h(6), n: "ability_baba_hexing_brew" },
    { tick: 100 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" }, { tick: 102 * 64, p: h(12), c: h(12), n: "ability_explosive_barrel" },
    { tick: 140 * 64, p: h(6), c: h(6), n: "upgrade_cold_front" });
  return { meta, demo, buy };
}
check("replay: nothing is estimated while the exact cooldowns load; a failed cooldown job is asked again; the estimate is the last resort and the status line says so", () => {
  // How it could fail: the "~" estimates show while the cooldown job is still running (then jump to the exact value); a failed
  // cooldown job is never asked again (the events' job is); an ability the demo has no table for loses its estimate; the status
  // line is silent about the estimates (or says it while the exact data is still on its way).
  const { meta, demo } = estimateMatch();
  const events = (w) => w.logs.some((l) => /replay: demo events for/.test(l));
  const exact = (w) => w.logs.some((l) => /replay: exact cooldowns for/.test(l));
  const ab = (w, slot, i) => rpPanels(rpRow(w, slot), "RPAbil")[i];
  const n = (w, slot, i) => rpLabels(ab(w, slot, i), "RPAbilCdN")[0].text;
  const chg = (w, slot, i) => rpLabels(ab(w, slot, i), "RPAbilChg")[0].text;
  const cold = (w) => rpPanels(rpRow(w, 6), "RPItem").find((p) => findAll(p, "Image").some((i) => /cold_front/.test(i.src || "")));
  // pending: the events are in, the cooldown job queued for six polls
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.web.cdQueued = 6;
  w.show();
  for (let k = 0; k < 40 && !events(w); k++) w.advance(500);
  assert.ok(events(w) && !exact(w), "the events are in, the cooldowns are not");
  w.f("RPPlay").events.onactivate();
  rpSeek(w, 110);
  assert.ok(!exact(w));
  assert.ok(!ab(w, 6, 2).classes.has("RPCooling") && !ab(w, 6, 2).classes.has("RPEst") && n(w, 6, 2) === "", `Hexing Brew waits: ${n(w, 6, 2)}`);
  rpSeek(w, 105);
  assert.equal(chg(w, 12, 0), "", "no guessed counter while the exact one is on its way");
  assert.ok(!ab(w, 12, 0).classes.has("RPHasChg") && !ab(w, 12, 0).classes.has("RPCooling"));
  rpSeek(w, 150);
  assert.ok(!cold(w).classes.has("RPCooling") && !cold(w).classes.has("RPEst") && rpLabels(cold(w), "RPItemCdN")[0].text === "", "the item waits");
  assert.ok(!exact(w), "(still loading)");
  // settled: the exact ones, and the estimate only where the demo has no table (Hexing Brew, Cold Front here)
  w.advance(30000);
  assert.ok(exact(w));
  rpSeek(w, 105);
  assert.equal(chg(w, 12, 0), "1", "the exact counter, no ~");
  rpSeek(w, 110);
  assert.ok(ab(w, 6, 2).classes.has("RPCooling") && ab(w, 6, 2).classes.has("RPEst") && /^~\d+$/.test(n(w, 6, 2)), `no table for it: the estimate, last resort: ${n(w, 6, 2)}`);
  assert.match(w.f("RPEvStatus").text, /^NO COOLDOWN DATA IN THIS DEMO FOR [1-9]\d* ABILITIES OR ITEMS: ~ MARKS AN ESTIMATE$/, w.f("RPEvStatus").text);
  assert.ok(noBoardErrors(w));
  // a failed cooldown job: asked again after 32 s, nothing estimated meanwhile
  const w2 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w2.web.cdPostDown = 1;
  w2.show();
  w2.advance(9000);
  assert.match(w2.f("RPEvStatus").text, /^EXACT COOLDOWNS NOT REACHED · ASKING AGAIN IN 0:[23]\d \(1 \/ 2\)$/, w2.f("RPEvStatus").text);
  w2.f("RPPlay").events.onactivate();
  rpSeek(w2, 110);
  assert.equal(n(w2, 6, 2), "", "no estimate while it asks again");
  w2.advance(40000);
  assert.ok(exact(w2), "reached on the second try");
  assert.equal(w2.web.posts.filter((p) => isCdJob(p) && p.queries.some(isTrQuery)).length, 2, "the cooldown job posted twice");
  rpSeek(w2, 105);
  assert.equal(chg(w2, 12, 0), "1");
  // every try fails: after the last the estimates show and the line says why
  const w3 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w3.web.cdPostDown = 5;
  w3.show();
  w3.advance(9000 + 33000 + 61000 + 5000);
  assert.equal(w3.web.posts.filter((p) => isCdJob(p) && p.queries.some(isTrQuery)).length, 3, "the first ask and two more");
  assert.equal(w3.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE");
  w3.f("RPPlay").events.onactivate();
  rpSeek(w3, 110);
  assert.match(n(w3, 6, 2), /^~\d+$/, "the estimate, last resort");
  // a demo whose cooldown job has no demo (404): final, no retry, the estimate and the line
  const w4 = replayWorld({ api: { [REPLAY_ID]: meta }, demo });
  w4.show();
  w4.advance(120000);
  assert.equal(w4.web.posts.filter(isCdJob).length, 1, "asked once: no demo is final");
  assert.equal(w4.f("RPEvStatus").text, "EXACT COOLDOWNS NOT REACHED: ~ MARKS AN ESTIMATE");
  // a page without op cd: never asked, the estimate and the line
  const saved = PAGE_SCRIPTS[PREFS_URL];
  PAGE_SCRIPTS[PREFS_URL] = saved.replace(/ops: "r,w,it,mp[^"]*"/, 'ops: "r,w,it,mp,ev"');
  try {
    const old = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
    old.show();
    old.advance(16000);
    assert.ok(!old.web.cdPost, "a page without op cd is not asked");
    assert.equal(old.f("RPEvStatus").text, "THE REPLAY PAGE HAS NO EXACT COOLDOWNS: ~ MARKS AN ESTIMATE");
    old.f("RPPlay").events.onactivate();
    rpSeek(old, 110);
    assert.match(n(old, 6, 2), /^~\d+$/, "the estimate stays");
    assert.ok(noBoardErrors(old));
  } finally {
    PAGE_SCRIPTS[PREFS_URL] = saved;
  }
  assert.ok(noBoardErrors(w2) && noBoardErrors(w3) && noBoardErrors(w4));
});

check("replay: op ev version 9 reads the cooldown tables the demo has (the schema, a discovery job, a third job for the tables the first one did not read)", () => {
  // How it could fail: a player's item whose class is not in the page's id table gets no windows (the cause behind Artist's Homing
  // Projectile in 158324973); the discovery blocks the job when the schema or the discovery job is down; the job reads tables of
  // ids nobody owns; the third job is asked although every table was read.
  assert.match(PAGE_SCRIPTS[PREFS_URL], /ops: "[^"]*,cdd"/, "the relay page must have op cdd (hpv2-store f6887a3 or later): pull the clone DPS_PREFS_PAGE names");
  const SIPHON = 1282141666; // Siphon Bullets: its class is not in CD_IDS
  const CLS = "CCitadel_WeaponUpgrade_SiphonBullets";
  const { meta, demo, buy } = estimateMatch();
  buy(5, 20, SIPHON);
  const cols = ["tick", "entity_index", "delta_type", "m_flCooldownStart", "m_flCooldownEnd", "m_nSubclassID", "m_hOwnerEntity",
    "m_iRemainingCharges", "m_flChargeRechargeStart", "m_flChargeRechargeEnd"].map((name) => ({ name }));
  const schema = { match_id: 1, tables: [{ name: CLS, kind: "entity", columns: cols }, { name: "CCitadel_Item_Empty", kind: "entity", columns: cols },
    { name: "HeroKilledEvent", kind: "event", columns: [] }, { name: "CNoCooldown", kind: "entity", columns: [{ name: "tick" }, { name: "entity_index" }] }] };
  const hex = (id) => { const b = Buffer.alloc(4); b.writeUInt32LE(id); return `${b.toString("hex")}00000000`; };
  const GST = 47.671875;
  const dd = vm.runInNewContext(/var CD_CLASSES[\s\S]*?var CD_IDS = "[^"]*";/.exec(PAGE_SCRIPTS[PREFS_URL])[0] + "; ({ CD_CLASSES, CD_IDS })");
  const COLD = dd.CD_IDS.split(",").map((p) => p.split(".")).filter((q) => parseInt(q[0], 36) === 1976391348).map((q) => dd.CD_CLASSES[parseInt(q[1], 36)])[0];
  const row = { c: CLS, tick: 120 * 64, e: 3010, o: (5 << 14) | 105, u: hex(SIPHON), s: GST + 120, x: GST + 140, rs: 0, rx: 0, f: 1 };
  const discRows = [{ c: CLS, u: hex(SIPHON) }, { c: COLD, u: hex(1976391348) }, { c: "CCitadel_Item_Empty", u: hex(999999999) }];
  const tile = (w) => rpPanels(rpRow(w, 5), "RPItem").find((p) => findAll(p, "Image").some((i) => /siphon_bullets/.test(i.src || "")));
  const w = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w.web.schema = schema;
  w.web.discJob = discRows;
  w.web.cdExtra = [[row]];
  w.show();
  w.advance(30000);
  w.f("RPPlay").events.onactivate();
  assert.equal(w.web.schemaCalls.length, 1, "the schema was read once");
  assert.ok(w.web.discPost && w.logs.some((l) => /replay: exact cooldowns for/.test(l)), "the discovery ran and the cooldowns are in");
  assert.ok(w.web.posts.indexOf(w.web.discPost) < w.web.posts.indexOf(w.web.cdPost), "the discovery is asked beside the events' job, before the cooldown job");
  assert.ok(w.web.urls.some((u) => /%22o%22%3A%22ev%22/.test(u) && /%22d%22%3A1/.test(u)), "the events' request says version 9 follows");
  const q = w.web.discPost.queries[0];
  assert.equal(w.web.discPost.queries.length, 1, "one discovery query");
  assert.ok(q.includes(`FROM ${CLS} WHERE`) && q.includes("FROM CCitadel_Item_Empty WHERE") && !q.includes("HeroKilledEvent") && !q.includes("CNoCooldown"),
    "the entity tables with the cooldown columns, nothing else");
  assert.equal(w.web.cdExtraPost.queries.length, 1, "the third job: one query");
  assert.ok(w.web.cdExtraPost.queries[0].includes(`FROM ${CLS} `) && !w.web.cdExtraPost.queries[0].includes("CCitadelTrooperMinimap") &&
    !w.web.cdExtraPost.queries[0].includes(`FROM ${COLD} `), "only the table the first job did not read (not the unowned id's), no troopers");
  assert.ok(isCdJob(w.web.cdPost) && !w.web.cdPost.queries.some((x) => x.includes(`FROM ${CLS} `)), "the first job is version 8's");
  rpSeek(w, 130);
  assert.ok(tile(w) && tile(w).classes.has("RPCooling") && !tile(w).classes.has("RPEst"), "the unmapped item's exact cooldown");
  assert.match(rpLabels(tile(w), "RPItemCdN")[0].text, /^(9|10|11)$/, `to 140 s: ${rpLabels(tile(w), "RPItemCdN")[0].text}`);
  assert.ok(noBoardErrors(w));
  // every table read already: no third job
  const w2 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w2.web.schema = schema;
  w2.web.discJob = [{ c: COLD, u: hex(1976391348) }];
  w2.show();
  w2.advance(30000);
  assert.ok(w2.web.discPost && !w2.web.cdExtraPost, "nothing missing: no third job");
  // the discovery busy (429), no schema (404): the first job's text, no retry, nothing blocked
  const w3 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w3.web.schema = schema;
  w3.web.discStatus = 429;
  w3.show();
  w3.advance(30000);
  assert.ok(w3.logs.some((l) => /replay: exact cooldowns for/.test(l)) && !w3.web.cdExtraPost, "the first job's windows without the discovery");
  const w4 = replayWorld({ api: { [REPLAY_ID]: meta }, demo, cdJob: replayCdJob() });
  w4.show();
  w4.advance(30000);
  assert.ok(w4.logs.some((l) => /replay: exact cooldowns for/.test(l)) && !w4.web.discPost, "no schema: no discovery, the first job's windows");
  assert.ok(noBoardErrors(w2) && noBoardErrors(w3) && noBoardErrors(w4));
});

// Real-data diagnosis (DPS_REAL_CD=<match>,<match>: the matches recorded by .tmp/re/cooldowns/cdcheck/live.js): the real relay page,
// the real mod and the recorded deadlock-api traffic; every 3 s of the match every player's ability sweeps, charge counters and active
// items are read off the panels, and each that shows "~" is listed with when. Not a pass/fail check: it prints REALCD lines.
function realCdDiag(match, stepS = 3) {
  const metaRec = realRead(realKey("get", `https://api.deadlock-api.com/v1/matches/${match}/metadata`));
  const meta = JSON.parse(metaRec.text);
  const players = meta.match_info.players;
  const dur = meta.match_info.duration_s;
  const w = replayWorld({ api: { [match]: meta }, real: match });
  w.show();
  w.advance(30000);
  w.f("RPPlay").events.onactivate();
  const rowOf = (p) => rpRows(w, p.team === 1 || p.team === "Team1" ? 1 : 0)[players.filter((q) => (q.team === 1 || q.team === "Team1") === (p.team === 1 || p.team === "Team1"))
    .sort((a, b) => a.player_slot - b.player_slot).findIndex((q) => q.player_slot === p.player_slot)];
  const seen = {};
  const note = (slot, what, t) => { const k = `${slot}|${what}`; (seen[k] = seen[k] || { n: 0, first: t, last: t }); seen[k].n++; seen[k].last = t; };
  let samples = 0;
  for (let t = 0; t < dur; t += stepS) {
    rpSeek(w, t, dur);
    samples++;
    for (const p of players) {
      const row = rowOf(p);
      if (!row) continue;
      rpPanels(row, "RPAbil").forEach((box, i) => {
        if (/^~/.test(rpLabels(box, "RPAbilCdN")[0].text)) note(p.player_slot, `ability${i}.cd`, t);
        if (/^~/.test(rpLabels(box, "RPAbilChg")[0].text)) note(p.player_slot, `ability${i}.chg`, t);
      });
      rpPanels(row, "RPItem").forEach((tile) => {
        const img = findAll(tile, "Image")[0];
        if (/^~/.test(rpLabels(tile, "RPItemCdN")[0].text)) note(p.player_slot, `item:${String(img && img.src).replace(/^.*\//, "")}.cd`, t);
      });
    }
  }
  const logs = w.logs.filter((l) => /exact cooldowns|no exact cooldowns|cooldown/i.test(l));
  return { match, dur, samples, players: players.map((p) => [p.player_slot, p.hero_id]), est: seen, status: w.f("RPEvStatus").text, logs };
}
// DPS_REAL_PENDING=<match>: the window between the events and the cooldowns: seek to a few minutes in as soon as the events are in and
// count the "~" shown while the cooldown job has not answered (REALPENDING line).
if (process.env.DPS_REAL_PENDING) {
  const match = process.env.DPS_REAL_PENDING;
  const meta = JSON.parse(realRead(realKey("get", `https://api.deadlock-api.com/v1/matches/${match}/metadata`)).text);
  const players = meta.match_info.players, dur = meta.match_info.duration_s;
  const w = replayWorld({ api: { [match]: meta }, real: match });
  w.show();
  for (let k = 0; k < 400 && !w.logs.some((l) => /replay: demo events for/.test(l)); k++) w.advance(100);
  w.f("RPPlay").events.onactivate();
  let shown = 0, samples = 0;
  const loading = () => !w.logs.some((l) => /replay: exact cooldowns for/.test(l));
  for (const frac of [0.2, 0.35, 0.5, 0.65, 0.8]) {
    if (!loading()) break;
    rpSeek(w, dur * frac, dur);
    if (!loading()) break;
    samples++;
    for (const p of players) {
      const idx = players.filter((q) => q.team === p.team).sort((a, b) => a.player_slot - b.player_slot).findIndex((q) => q.player_slot === p.player_slot);
      const row = rpRows(w, p.team === "Team1" || p.team === 1 ? 1 : 0)[idx];
      if (!row) continue;
      for (const box of rpPanels(row, "RPAbil")) if (/^~/.test(rpLabels(box, "RPAbilCdN")[0].text) || /^~/.test(rpLabels(box, "RPAbilChg")[0].text)) shown++;
      for (const tile of rpPanels(row, "RPItem")) if (/^~/.test(rpLabels(tile, "RPItemCdN")[0].text)) shown++;
    }
  }
  console.log(`REALPENDING ${JSON.stringify({ match, samplesWhileLoading: samples, estimatesShown: shown })}`);
}
if (process.env.DPS_REAL_CD) {
  for (const m of process.env.DPS_REAL_CD.split(",")) {
    const r = realCdDiag(m, Number(process.env.DPS_REAL_STEP) || 3);
    console.log(`REALCD ${JSON.stringify(r)}`);
  }
}

const out = path.join(REPO, ".tmp", "detailed-postgame-validate.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(results, null, 2));
console.log(`${results.checks.length} checks passed; artifact ${path.relative(REPO, out)}`);
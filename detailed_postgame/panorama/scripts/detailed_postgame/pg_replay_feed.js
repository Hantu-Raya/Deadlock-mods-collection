// Detailed Post Scoreboard Menu (pak11): the MATCH REPLAY's data feed. pg_replay.xml includes it before pg_replay.js, in
// the same context. It owns the relay (the hpv2-store page dps/v1: a request in the URL fragment, the reply in the page
// title) and the four jobs that run over it, one after the other on the same open page:
//   mp: every player's positions. ev: the demo events. cd: the exact cooldowns and the troopers. st: the hero statuses.
// It knows how to ask, poll, collect chunks, fail and ask again. What a text means and what the page shows is the host's.
//
// RPFeed(host) -> { jobs, load(id), reset(), retryEvents(), frac(name), stop() }
//   jobs[name]: { state, prog, tries, retries, retryAt, askedAt, n, chars }, to read only
//     state: "" (not asked), "wait", "done", "retry" (asked again at retryAt), "fail", "nodemo" (ev), "none" (cd, st:
//     the page does not have it)
//     prog: null (asked, no answer yet) or the last answer: { s: the page's stage, w: seconds left, at: when the stage
//     began, k, n: chunks downloaded }
//   host.ctx, host.log(text)
//   host.decode[name](text): the job's value, null when it does not decode, or "none" when the page is from before it
//   host.apply[name](value, job): takes the value, the job's state is "done"
//   host.failed(name, kind): a job is given up. mp's kind: "net", "missing" (no positions yet) or "old" (an old page)
//   host.changed(name): a job's state or progress changed
// deadlock-api parses the match's demo in jobs of its own (about 1 to 4 minutes); the relay page answers "working" until
// a text is ready. The replay plays meanwhile from the metadata alone.
var RPFeed = function (host) {
  "use strict";

  // (the query names the page version this script needs: GitHub Pages lets CEF keep a page 10 minutes, and a cached
  // page from before EV4 answered the new request with a 400 from deadlock-api, live 2026-12-20; a new version, a new
  // URL, fetched fresh)
  const PAGE_URL = "https://hantu-raya.github.io/hpv2-store/dps/v1/?ev=13";
  const PAGE_PREFIX = "DPS1:";
  const HELLO_S = 2;
  const HELLO_TRIES = 4;
  const FIRST_CHUNK_S = 25; // the first chunk waits for the page's deadlock-api request (15 s timeout there)
  const CHUNK_S = 8;
  const POLL_S = 2.5;
  const CREEP_MS = 15000; // a job's "reading the demo" step: its progress creeps toward the step's end with this time constant

  const ok = (p) => !!(p && p.IsValid && p.IsValid());
  const relay = { panel: null, handlerSet: false, phase: "idle", gen: 0, seq: 0, id: "", tries: 0, cur: null, ops: [] };
  const hasOp = (name) => relay.ops.indexOf(name) >= 0;

  // op: the relay's op; has: the op name the page must list; v: the version asked, from what the page can do; next: the
  // job after it. optional: a page without it is no failure. goOn: the next job runs even if this one's text is no good.
  // retry: a job that failed on the way (a network error, deadlock-api busy or slow, the page not answering) is asked
  // again this many seconds after each failure (the page keeps a failure 30 s); after the last it is given up (user
  // 2026-12-20: "you need a refresher": one "post network" failure left a whole replay without its demo events).
  const SPEC = {
    // a page with op pt answers RP3 and EV5, else RP2 and EV4 (an older page RP1, EV1)
    mp: { op: "mp", has: "mp", v: () => (hasOp("pt") ? 3 : 2), next: "ev", retry: [],
      label: "replay", what: "the replay data", absent: "the replay page is out of date (no positions op)" },
    ev: { op: "ev", has: "ev", v: () => (hasOp("pt") ? 7 : 4), next: "cd", retry: [32, 60, 120],
      label: "demo events", what: "the demo events", absent: "the replay page has no demo events yet" },
    // version 5 is CD1, 6 (op tr) CD2 with the troopers, 8 (op pt) CD2 on the positions' job, 9 (op cdd) reads the
    // cooldown tables the demo has, 10 (op sk) adds the abilities' stacks, 11 (op sh) the heroes' shields
    cd: { op: "ev", has: "cd", v: () => (hasOp("sh") ? 11 : hasOp("sk") ? 10 : hasOp("cdd") ? 9 : hasOp("pt") ? 8 : hasOp("tr") ? 6 : 5), next: "st", retry: [32, 60],
      label: "exact cooldowns", what: "the cooldowns", absent: "the replay page has no cooldowns", optional: true, goOn: true },
    st: { op: "st", has: "st", v: () => (hasOp("st2") ? 2 : 1), next: "", retry: [],
      label: "hero statuses", what: "the statuses", absent: "the replay page has no status op", optional: true },
  };
  const fresh = () => ({ state: "", prog: null, tries: 0, retryAt: 0, askedAt: 0, n: 0, chars: 0, chunks: [] });
  const jobs = {};
  for (const name of Object.keys(SPEC)) jobs[name] = Object.assign(fresh(), { retries: SPEC[name].retry.length });

  let match = "";
  let gen = 0; // a new match: what was scheduled for the one before stops
  let stopped = false;

  // ---------- the relay: hello (a few tries, the third from a blank page), then each op, then about:blank ----------
  // The same exchange as the board's relay (pg_board.js). Replies match by request id; a stale reply (other id) is dropped.
  function relayPanel() {
    if (ok(relay.panel)) return relay.panel;
    const wrap = $.CreatePanel("Panel", host.ctx, "RPRelayWrap", { hittest: "false" });
    wrap.AddClass("RPRelayWrap");
    wrap.style.width = "1px";
    wrap.style.height = "1px";
    wrap.style.opacity = "0";
    relay.panel = $.CreatePanel("CitadelHTMLPanel", wrap, "RPRelay", { hittest: "false", acceptsfocus: "false" });
    relay.panel.style.width = "1px";
    relay.panel.style.height = "1px";
    relay.handlerSet = false;
    return relay.panel;
  }
  function relaySend(message) {
    const panel = relayPanel();
    if (!relay.handlerSet) {
      relay.handlerSet = true;
      $.RegisterEventHandler("HTMLTitle", panel, onTitle);
    }
    panel.SetURL(`${PAGE_URL}#${encodeURIComponent(JSON.stringify(message))}`);
  }
  function relayBlank() {
    try { if (ok(relay.panel)) relay.panel.SetURL("about:blank"); } catch (e) { /* gone */ }
  }
  function relayDone() {
    relay.gen++;
    relay.phase = "idle";
    relay.id = "";
    relay.cur = null;
    relayBlank();
  }
  // cur: { name: the job, k: the chunk }
  function relayFail(why, kind) {
    const op = relay.cur;
    relayDone();
    if (op) fail(op.name, why, kind || "net");
  }
  function relayStart(op) {
    relay.cur = op;
    relay.phase = "hello";
    relay.tries = 0;
    hello(++relay.gen);
  }
  function hello(at) {
    if (stopped || at !== relay.gen || relay.phase !== "hello") return;
    if (relay.tries >= HELLO_TRIES) { relayFail("the replay page did not answer"); return; }
    try {
      if (relay.tries === 2) relayBlank();
      relay.tries++;
      relay.id = `h${++relay.seq}`;
      relaySend({ i: relay.id, o: "hello" });
    } catch (e) {
      relayFail(`the replay page could not open (${e})`);
      return;
    }
    $.Schedule(HELLO_S, () => hello(at));
  }
  function relayOp(op) {
    const at = ++relay.gen, spec = SPEC[op.name];
    relay.phase = "op";
    relay.cur = op;
    relay.id = `${spec.op}${++relay.seq}`;
    try {
      const msg = { i: relay.id, o: spec.op, m: match, k: op.k, v: spec.v() };
      // (the cooldowns follow with version 9: the page reads the demo's cooldown tables beside the events' job)
      if (op.name === "ev" && hasOp("cdd")) msg.d = 1;
      relaySend(msg);
    } catch (e) {
      relayFail(`the replay page could not be asked (${e})`);
      return;
    }
    $.Schedule(op.k === 0 ? FIRST_CHUNK_S : CHUNK_S, () => {
      if (!stopped && at === relay.gen && relay.phase === "op") relayFail(op.k === 0 ? "deadlock-api did not answer in time" : "the replay page stopped answering");
    });
  }
  function onTitle(panelOrTitle, eventTitle) {
    if (stopped) return;
    const title = eventTitle !== undefined ? eventTitle : panelOrTitle;
    if (typeof title !== "string" || title.indexOf(PAGE_PREFIX) !== 0) return;
    let reply = null;
    try { reply = JSON.parse(title.slice(PAGE_PREFIX.length)); } catch (e) { return; }
    if (!reply || typeof reply !== "object" || reply.i !== relay.id) return;
    const op = relay.cur;
    if (!op) return;
    if (reply.o === "ready" && relay.phase === "hello") {
      if (typeof reply.h !== "string" || reply.h.split("#")[0] !== PAGE_URL || reply.v !== 1 || reply.ok !== true) {
        relayFail("the replay page answered wrongly");
        return;
      }
      const listed = typeof reply.ops === "string";
      relay.ops = listed ? reply.ops.split(",") : ["mp"];
      if (listed && !hasOp(SPEC[op.name].op)) relayFail(SPEC[op.name].absent, "old");
      else relayOp(op);
      return;
    }
    if (relay.phase === "op" && reply.o === SPEC[op.name].op) onReply(op, reply);
  }

  // ---------- the jobs ----------
  // chain: the page of the job before is still open, ask on it (it keeps what it downloaded and that job); else a fresh hello
  function start(name, chain) {
    const job = jobs[name], spec = SPEC[name];
    if (chain && !hasOp(spec.has)) {
      relayDone();
      if (spec.optional) {
        job.state = "none";
        host.log(`no ${spec.label}: the replay page has no op ${spec.has}`);
        host.changed(name);
      } else fail(name, spec.absent, "old");
      return;
    }
    Object.assign(job, { state: "wait", prog: null, n: 0, chunks: [], askedAt: Date.now() });
    host.changed(name);
    if (chain) relayOp({ name, k: 0 });
    else relayStart({ name, k: 0 });
  }
  function startNext(name) {
    if (SPEC[name].next) start(SPEC[name].next, true);
    else relayDone();
  }
  function onReply(op, reply) {
    const { name, k } = op, job = jobs[name], spec = SPEC[name];
    if (reply.ok !== true) {
      const e = String(reply.e || "?");
      if (name === "mp") relayFail(e === "invalid_request" ? spec.absent : `deadlock-api: ${e}`, e === "invalid_request" ? "old" : "net");
      else if (e === "nodemo") relayFail(e, "nodemo");
      else relayFail(name === "ev" && e === "rate" ? "deadlock-api is busy" : e);
      return;
    }
    if (reply.x !== 1) {
      if (name === "mp") { relayFail("deadlock-api has no positions for this match yet", "missing"); return; }
      const p = job.prog;
      job.prog = { s: reply.s, w: reply.w, at: p && p.s === reply.s ? p.at : Date.now(), k: 0, n: 0 };
      host.changed(name);
      // the page keeps the job: ask again on the same page (no blank in between)
      const at = ++relay.gen;
      relay.phase = "wait";
      $.Schedule(POLL_S, () => { if (!stopped && at === relay.gen) relayOp({ name, k: 0 }); });
      return;
    }
    if (typeof reply.d !== "string" || reply.k !== k || !(reply.n > 0) || reply.n > 2000) { relayFail("the replay page sent a bad chunk"); return; }
    job.n = reply.n;
    job.chunks[k] = reply.d;
    job.prog = { s: "fetch", w: 0, at: Date.now(), k: k + 1, n: reply.n };
    host.changed(name);
    if (k + 1 < job.n) { relayOp({ name, k: k + 1 }); return; }
    const text = job.chunks.join("");
    job.chunks = [];
    job.chars = text.length;
    finish(name, host.decode[name](text));
  }
  function finish(name, value) {
    const job = jobs[name], spec = SPEC[name];
    if (value === "none") {
      job.state = "none";
      host.log(`no ${spec.label}: the replay page is from before them`);
      host.changed(name);
      startNext(name);
    } else if (!value) {
      const why = `${spec.what} did not decode`;
      if (!spec.goOn) { relayFail(why); return; }
      fail(name, why, "old");
      startNext(name);
    } else {
      job.state = "done";
      job.tries = 0;
      if (!spec.next) relayDone();
      host.apply[name](value, job);
      if (spec.next) startNext(name);
    }
  }
  // kind: "net" (asked again while tries are left), or for good: "old", "missing", "nodemo"
  function fail(name, why, kind) {
    const job = jobs[name], spec = SPEC[name], wait = spec.retry[job.tries];
    host.log(`no ${spec.label}: ${why}`);
    if (kind === "net" && wait) {
      job.state = "retry";
      job.tries++;
      job.retryAt = Date.now() + wait * 1000;
      const at = gen;
      const again = () => {
        if (stopped || at !== gen || job.state !== "retry") return;
        if (relay.phase !== "idle") { $.Schedule(5, again); return; }
        host.log(`${spec.label}: asking again (${job.tries} / ${job.retries})`);
        start(name, false);
      };
      $.Schedule(wait, again);
      const tick = () => { if (!stopped && at === gen && job.state === "retry") { host.changed(name); $.Schedule(1, tick); } };
      $.Schedule(1, tick);
    } else {
      job.state = name === "ev" && kind === "nodemo" ? "nodemo" : "fail";
      host.failed(name, kind);
    }
    host.changed(name);
  }

  return {
    jobs,
    // the positions of a match, then every other job by itself
    load(id) {
      if (!id || jobs.mp.state === "wait" || jobs.mp.state === "done") return;
      match = id;
      start("mp", false);
    },
    // another match: forget everything
    reset() {
      gen++;
      relayDone();
      for (const name of Object.keys(jobs)) Object.assign(jobs[name], fresh());
    },
    // RETRY on the status line: a new round of tries
    retryEvents() {
      if (jobs.ev.state !== "fail" || relay.phase !== "idle") return;
      jobs.ev.tries = 0;
      start("ev", false);
    },
    // how far a job is, 0..1, from its last answer
    frac(name) {
      const p = jobs[name].prog;
      if (!p) return 0;
      if (p.n > 0) return 0.85 + 0.15 * p.k / p.n;
      const s = String(p.s || "");
      if (/fetch|build/.test(s)) return 0.82;
      if (/running/.test(s)) return 0.15 + 0.65 * (1 - Math.exp(-(Date.now() - p.at) / CREEP_MS));
      if (/queued/.test(s)) return 0.12;
      return 0.05;
    },
    stop() {
      stopped = true;
      relayBlank();
      try { if (ok(relay.panel)) relay.panel.GetParent().DeleteAsync(0); } catch (e) { /* gone */ }
    },
  };
};

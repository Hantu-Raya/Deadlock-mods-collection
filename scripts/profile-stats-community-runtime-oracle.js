"use strict";

var assert = require("node:assert/strict");
var fs = require("node:fs");
var test = require("node:test");
var vm = require("node:vm");

var SUPPORTER_URL = "https://hantu-raya.github.io/hp-colors-preset-builder/supporters-strip/";
var BRIDGE_REQUEST = /^https:\/\/hantu-raya\.github\.io\/deadlock-stats-bridge\/bridge\.html\?/;

function registerProfileStatsCommunityRuntimeTests(runtimeAdapter) {
  assert.equal(typeof runtimeAdapter.sourcePath, "string", "runtime adapter provides a source path");
  assert.ok(runtimeAdapter.source === undefined || typeof runtimeAdapter.source === "string", "runtime adapter source override is text");
  var sourcePath = runtimeAdapter.sourcePath;
  var source = runtimeAdapter.source === undefined ? fs.readFileSync(sourcePath, "utf8") : runtimeAdapter.source;

  function Panel(id, classes) {
    this.id = id;
    this.classes = classes || [];
    this.style = {};
    this.text = "";
    this.visible = true;
    this.events = {};
    this.children = [];
    this.urls = [];
    this.images = [];
    this.ignoreCursor = false;
    this.valid = true;
    this.attributes = {};
    this.selectedOption = null;
    this.classChanged = function () {};
  }
  Panel.prototype.IsValid = function () { return this.valid; };
  Panel.prototype.FindChildTraverse = function (id) { return this.rootMap[id] || null; };
  Panel.prototype.SetPanelEvent = function (name, callback) {
    if (name.indexOf("HTML") === 0) throw new Error("HTML events require $.RegisterEventHandler");
    this.events[name] = callback;
  };
  Panel.prototype.SetURL = function (url) { this.urls.push(url); };
  Panel.prototype.SetImage = function (url) { this.images.push(url); };
  Panel.prototype.SetIgnoreCursor = function (value) { this.ignoreCursor = value; };
  Panel.prototype.GetChildCount = function () { return this.children.length; };
  Panel.prototype.GetChild = function (index) { return this.children[index]; };
  Panel.prototype.BHasClass = function (name) { return this.classes.indexOf(name) !== -1; };
  Panel.prototype.SetHasClass = function (name, on) {
    if (this.classes.indexOf(name) !== -1 === !!on) return;
    this.classes = on ? this.classes.concat(name) : this.classes.filter(function (item) { return item !== name; });
    this.classChanged();
  };
  Panel.prototype.AddClass = function (name) { this.SetHasClass(name, true); };
  Panel.prototype.RemoveClass = function (name) { this.SetHasClass(name, false); };
  Panel.prototype.BHasKeyFocus = function () { return this.BHasClass("keyfocused"); };
  Panel.prototype.BHasDescendantKeyFocus = function () { return this.BHasClass("descendant-keyfocused"); };
  Panel.prototype.IsSelected = function () { return this.BHasClass("selected"); };
  Panel.prototype.GetSelected = function () { return this.selectedOption; };
  Panel.prototype.GetAttributeString = function (name, fallback) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? String(this.attributes[name]) : fallback;
  };

  function FakeScheduler(nowMs) {
    this.nowMs = nowMs;
    this.nextId = 1;
    this.tasks = {};
  }
  FakeScheduler.prototype.pendingCount = function () { return Object.keys(this.tasks).length; };
  FakeScheduler.prototype.schedule = function (delay, callback) {
    var id = this.nextId;
    this.nextId += 1;
    this.tasks[id] = { at: this.nowMs + Math.round(Number(delay) * 1000), callback: callback };
    return id;
  };
  FakeScheduler.prototype.cancel = function (id) {
    assert.ok(this.tasks[id], "only a pending callback may be cancelled");
    delete this.tasks[id];
  };
  FakeScheduler.prototype.nextTask = function () {
    var tasks = this.tasks;
    return Object.keys(tasks).sort(function (a, b) { return tasks[a].at - tasks[b].at || a - b; })[0];
  };
  FakeScheduler.prototype.advance = function (seconds) {
    var target = this.nowMs + Math.round(Number(seconds) * 1000);
    var id = this.nextTask();
    var task;
    var guard = 0;
    while (id && this.tasks[id].at <= target) {
      task = this.tasks[id];
      delete this.tasks[id];
      this.nowMs = task.at;
      task.callback();
      guard += 1;
      if (guard > 10000) throw new Error("scheduler did not settle");
      id = this.nextTask();
    }
    this.nowMs = target;
  };

  function fakeDateFor(scheduler) {
    function FakeDate(value) {
      this.value = arguments.length > 0 ? new Date(value).getTime() : scheduler.nowMs;
    }
    FakeDate.prototype.getDate = function () { return new Date(this.value).getDate(); };
    FakeDate.prototype.getMonth = function () { return new Date(this.value).getMonth(); };
    FakeDate.now = function () { return scheduler.nowMs; };
    FakeDate.parse = Date.parse;
    return FakeDate;
  }

  function makeHarness(account, playerName) {
    var ids = [
      "HeroList", "StatsBlock", "StatsTitle", "StatsLeft", "StatsRight", "SelfName",
      "ProfileStatsCommunityButton", "ProfileStatsCommunityPanel", "ProfileStatsCommunityIdentity",
      "ProfileStatsCommunityTitle", "ProfileStatsCommunityStatLocker", "ProfileStatsCommunityPlayerHeadingLeft",
      "ProfileStatsCommunityPlayerHeadingRight", "ProfileStatsCommunityStatus", "ProfileStatsCommunityMetrics",
      "ProfileStatsCommunityMetadata", "ProfileStatsCommunitySample",
      "ProfileStatsCommunityRetry", "ProfileStatsCommunityBridge", "ProfileStatsCommunitySupporterTicker",
      "ProfileStatsCommunityAccount", "ProfileStatsCommunityMatchCount", "ProfileStatsCommunityMatchCount50",
      "ProfileStatsCommunityMatchCount100", "ProfileStatsCommunityMatchCount150",
      "ProfileStatsCommunityRanked", "ProfileStatsCommunityStandard", "ProfileStatsCommunityRankImage"
    ];
    var metricIds = [
      "Kda", "KillsPlusAssists", "PlayerDamagePerHealth", "AverageKills", "AverageDeaths",
      "AverageAssists", "Accuracy", "CriticalHitRate", "Kd", "PlayerDamagePerMinute",
      "DamageTakenPerMinute", "ObjectiveDamagePerMinute", "NetWorthPerMinute", "AverageLastHits",
      "AverageDenies", "SelfHealingPerMinute", "PlayerHealingPerMinute", "HealPrevented"
    ];
    var root = new Panel("root");
    root.paneltype = runtimeAdapter.contextPanelType || "";
    var map = {};
    var scheduler = new FakeScheduler(1700000000000);
    var externalUrls = [];
    var navigation = { xmlCancel: 0, navigateBack: 0 };
    var stockSectionName;
    var stockRows;
    var context;
    var harness;

    function classChanged() {
      if (root.events.StyleClassesChanged) root.events.StyleClassesChanged(root);
    }
    ids.forEach(function (id) {
      map[id] = new Panel(id);
    });
    metricIds.forEach(function (id) {
      ["Player", "Community", "Percentile", "PercentileFill"].forEach(function (part) {
        map["PSCMetric" + id + part] = new Panel("PSCMetric" + id + part);
      });
    });
    map.ProfileStatsCommunityMatchCount.selectedOption = map.ProfileStatsCommunityMatchCount50;
    map.ProfileStatsCommunityAccount.text = String(account);
    map.SelfName.children = [new Panel("")];
    map.SelfName.children[0].text = playerName || "Ishan";
    stockSectionName = new Panel("StockSectionName", ["statSectionName"]);
    stockSectionName.text = "HERO";
    map.StatsTitle.children = [stockSectionName];
    stockRows = [new Panel("StockHero", ["heroRow", "selected"]), new Panel("SecondHero", ["heroRow"])];
    map.HeroList.children = stockRows;
    Object.keys(map).map(function (id) { return map[id]; }).concat(stockRows, root).forEach(function (panel) {
      panel.rootMap = map;
      panel.classChanged = classChanged;
    });
    context = {
      $: {
        GetContextPanel: function () { return root; },
        Schedule: function (delay, callback) { return scheduler.schedule(delay, callback); },
        CancelScheduled: function (handle) { scheduler.cancel(handle); },
        RegisterEventHandler: function (name, panel, callback) { panel.events[name] = callback; },
        DispatchEvent: function (name, url) {
          if (name === "ExternalBrowserGoToURL") externalUrls.push(String(url));
        }
      },
      Date: fakeDateFor(scheduler),
      JSON: JSON,
      encodeURIComponent: encodeURIComponent,
      decodeURIComponent: decodeURIComponent,
      CitadelNavigateBack: function () {
        navigation.navigateBack += 1;
        context.navigatedBack = true;
      }
    };
    root.events.oncancel = function () {
      navigation.xmlCancel += 1;
      context.CitadelNavigateBack();
    };
    vm.runInNewContext(source, context, { filename: sourcePath });
    scheduler.advance(0.01);
    harness = {
      root: root,
      map: map,
      scheduler: scheduler,
      context: context,
      externalUrls: externalUrls,
      navigation: navigation,
      bridge: map.ProfileStatsCommunityBridge,
      stockRows: stockRows,
      stockSectionName: stockSectionName,
      look: function () {
        classChanged();
        scheduler.advance(0.05);
      }
    };
    return harness;
  }

  var metricPanelSuffixes = {
    kda: "Kda",
    kills_plus_assists: "KillsPlusAssists",
    player_damage_per_health: "PlayerDamagePerHealth",
    average_kills: "AverageKills",
    average_deaths: "AverageDeaths",
    average_assists: "AverageAssists",
    accuracy: "Accuracy",
    critical_hit_rate: "CriticalHitRate",
    kd: "Kd",
    player_damage_per_minute: "PlayerDamagePerMinute",
    damage_taken_per_minute: "DamageTakenPerMinute",
    objective_damage_per_minute: "ObjectiveDamagePerMinute",
    net_worth_per_minute: "NetWorthPerMinute",
    average_last_hits: "AverageLastHits",
    average_denies: "AverageDenies",
    self_healing_per_minute: "SelfHealingPerMinute",
    player_healing_per_minute: "PlayerHealingPerMinute",
    heal_prevented: "HealPrevented"
  };
  var ratioMetricIds = {
    kda: true,
    player_damage_per_health: true,
    kd: true
  };
  var percentMetricIds = {
    accuracy: true,
    critical_hit_rate: true
  };

  function formatMetricValue(id, value) {
    if (value === null || value === undefined) return "—";
    if (percentMetricIds[id]) return (value * 100).toFixed(0) + "%";
    if (ratioMetricIds[id]) return value.toFixed(2);
    if (Math.abs(value) >= 10000) return (value / 1000).toFixed(1) + "k";
    if (Math.abs(value) >= 99.95) return Math.round(value).toLocaleString("en-US");
    return value.toFixed(1);
  }

  // Every judged stat is coloured in five steps around the median. A higher/lower stat never is.
  function gradeOf(id, percentile) {
    if (percentile === null || percentile === undefined) return "Unavailable";
    if (id === "damage_taken_per_minute") return "";
    if (percentile >= 75) return "Top";
    if (percentile >= 55) return "Above";
    if (percentile <= 25) return "Bottom";
    if (percentile <= 45) return "Below";
    return "";
  }

  function assertMark(map, id, percentile) {
    var name = "PSCMetric" + metricPanelSuffixes[id];
    var mark = map[name + "Percentile"];
    var fill = map[name + "PercentileFill"];
    var grade = gradeOf(id, percentile);
    [mark, fill, map[name + "Player"]].forEach(function (panel) {
      ["Top", "Above", "Below", "Bottom", "Unavailable"].forEach(function (state) {
        assert.equal(panel.BHasClass("ProfileStatsCommunityPercentile" + state), state === grade, panel.id + " class " + state);
      });
    });
    if (grade !== "Unavailable") {
      assert.equal(mark.style.position, String(percentile) + "% 0px 0px", id + " mark position");
      assert.equal(fill.style.position, String(Math.min(percentile, 50)) + "% 0px 0px", id + " fill starts at the median or the mark");
      assert.equal(fill.style.width, String(Math.abs(percentile - 50)) + "%", id + " fill spans median to mark");
    }
  }

  function footerText(sample, generated) {
    var date = new Date(generated);
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return String(sample) + (sample === 1 ? " match" : " matches") + " \u00b7 updated " + String(date.getDate()) + " " + months[date.getMonth()];
  }

  function assertReady(map, message) {
    assert.equal(map.ProfileStatsCommunityStatus.text, "", message || "a loaded comparison needs no status text");
    assert.equal(map.ProfileStatsCommunityStatus.style.visibility, "collapse", "the empty status line takes no space");
    assert.equal(map.ProfileStatsCommunityMetrics.style.visibility, "visible", "metrics are shown");
  }

  function payloadFor(request, sample, matches, mode, account, kda) {
    var groups = [
      ["performance", ["kda", "kills_plus_assists", "player_damage_per_health"]],
      ["scoreboard", ["average_kills", "average_deaths", "average_assists"]],
      ["accuracy_kd", ["accuracy", "critical_hit_rate", "kd"]],
      ["damage", ["player_damage_per_minute", "damage_taken_per_minute", "objective_damage_per_minute"]],
      ["economy", ["net_worth_per_minute", "average_last_hits", "average_denies"]],
      ["healing", ["self_healing_per_minute", "player_healing_per_minute", "heal_prevented"]]
    ];
    var metricSerial = 0;
    matches = matches || 50;
    mode = mode || "ranked";
    account = account || 42;
    return {
      v: 4,
      kind: "profile_stats",
      request: request,
      account: account,
      matches: matches,
      mode: mode,
      sample: sample,
      generated: "2026-08-25T00:00:00Z",
      groups: groups.map(function (group) {
        return {
          id: group[0],
          metrics: group[1].map(function (id) {
            var value;
            metricSerial += 1;
            value = percentMetricIds[id] ? 0.2 + (metricSerial / 100) : metricSerial + 0.25;
            return [id, id === "kda" && kda ? kda : value, value + 0.25, 10 + (metricSerial * 5)];
          })
        };
      })
    };
  }

  function assertRenderedPayload(map, payload) {
    payload.groups.forEach(function (group) {
      group.metrics.forEach(function (metric) {
        var id = metric[0];
        var suffix = metricPanelSuffixes[id];
        assert.equal(map["PSCMetric" + suffix + "Player"].text, formatMetricValue(id, metric[1]), id + " player value");
        assert.equal(map["PSCMetric" + suffix + "Community"].text, formatMetricValue(id, metric[2]), id + " community value");
        assertMark(map, id, metric[3]);
      });
    });
  }


  function requestFromUrl(url) {
    var match = /[?&]request=([^&]+)/.exec(url);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function queryValue(url, name) {
    var match = new RegExp("[?&]" + name + "=([^&#]+)").exec(url);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function selectHero(harness, index) {
    harness.stockRows.forEach(function (row, at) {
      row.classes = at === index ? ["heroRow", "selected"] : ["heroRow"];
    });
    harness.look();
  }

  function open(harness) {
    harness.map.ProfileStatsCommunityButton.events.onactivate();
  }

  function deliver(harness, payload) {
    harness.bridge.events.HTMLTitle(harness.bridge, "DLSTATS2:" + JSON.stringify(payload));
  }

  function errorFor(request, code, account, retryAfter) {
    return {
      v: 4,
      kind: "error",
      request: request,
      account: account || 42,
      matches: 50,
      mode: "ranked",
      code: code,
      status: 503,
      retry_after: retryAfter || 0
    };
  }

  function requests(harness) {
    return harness.bridge.urls.filter(function (url) { return BRIDGE_REQUEST.test(url); });
  }

  function lastRequest(harness) {
    var url = requests(harness).at(-1);
    return {
      nonce: requestFromUrl(url),
      account: Number(queryValue(url, "account_id")),
      matches: Number(queryValue(url, "matches")),
      mode: queryValue(url, "mode")
    };
  }

  function assertClosed(harness, label) {
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "collapse", label);
    assert.equal(harness.bridge.urls.at(-1), "about:blank", label);
    assert.equal(harness.map.ProfileStatsCommunitySupporterTicker.urls.at(-1), "about:blank", label);
    assert.equal(harness.map.ProfileStatsCommunitySupporterTicker.visible, false, label);
  }

  function forAllSeeds(runs, body) {
    var seed;
    var state;
    function int(limit) {
      state = (state + 0x6D2B79F5) | 0;
      var mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
    }
    for (seed = 1; seed <= runs; seed += 1) {
      state = seed;
      try {
        body(int);
      } catch (error) {
        error.message = "seed " + seed + ": " + error.message;
        throw error;
      }
    }
  }

  test("P02 P09: in any order of opens, answers, account and hero changes and hides, A's values never show for B and nothing stays pending", function () {
    forAllSeeds(300, function (int) {
      var harness = makeHarness("41");
      var map = harness.map;
      var account = 41;
      var asked = [];
      var unseenChange = false;
      var trace = [];
      var steps;
      var action;
      var request;

      function onScreen() {
        return map.ProfileStatsCommunityPanel.style.visibility === "visible";
      }
      function assertOwnValues() {
        var rank = map.ProfileStatsCommunityRankImage;
        assert.equal(rank.images.at(-1).indexOf("/players/" + account + "/") > 0, true, trace.join() + " rank image");
        if (!harness.root.BHasClass("PageVisible")) {
          assert.equal(onScreen(), false, trace.join() + " hidden page");
        }
        if (!onScreen()) return;
        assert.equal(map.ProfileStatsCommunityTitle.text, "Player" + account + " VS COMMUNITY", trace.join());
        if (map.ProfileStatsCommunityMetrics.style.visibility === "visible") {
          assert.equal(map.PSCMetricKdaPlayer.text, account.toFixed(2), trace.join() + " values");
        }
      }
      function changeAccount() {
        account = account === 41 ? 42 : 41;
        map.ProfileStatsCommunityAccount.text = String(account);
        map.SelfName.children[0].text = "Player" + account;
      }

      map.SelfName.children[0].text = "Player41";
      harness.root.AddClass("PageVisible");
      harness.scheduler.advance(0.05);

      for (steps = 0; steps < 30; steps += 1) {
        action = int(10);
        trace.push(action);
        if (action === 0 && harness.root.BHasClass("PageVisible")) {
          open(harness);
          unseenChange = false;
        } else if (action === 1 && harness.root.BHasClass("PageVisible")) {
          assert.equal(harness.root.ProfileStatsCommunityOpen(), true, trace.join() + " automatic open");
          assert.equal(onScreen(), true);
          unseenChange = false;
        } else if (action === 2) {
          changeAccount();
          harness.root.classChanged();
          unseenChange = true;
        } else if (action === 3 && asked.length) {
          request = asked[int(asked.length)];
          deliver(harness, payloadFor(request.nonce, 5, request.matches, request.mode, request.account, request.account));
          unseenChange = false;
        } else if (action === 4) {
          selectHero(harness, int(2));
          unseenChange = false;
        } else if (action === 5) {
          harness.root.SetHasClass("PageVisible", !harness.root.BHasClass("PageVisible"));
          unseenChange = true;
        } else if (action === 6 && onScreen()) {
          map[int(2) ? "ProfileStatsCommunityRanked" : "ProfileStatsCommunityStandard"].events.onactivate();
        } else if (action === 7 && requests(harness).length) {
          request = lastRequest(harness);
          deliver(harness, payloadFor(request.nonce, 5, request.matches, request.mode, request.account, request.account));
          unseenChange = false;
        } else {
          harness.scheduler.advance([0.01, 0.05, 0.3, 30][int(4)]);
          if (action === 9) {
            harness.scheduler.advance(0.05);
            unseenChange = false;
          }
        }
        if (requests(harness).length) asked.push(lastRequest(harness));
        if (!unseenChange) assertOwnValues();
      }

      harness.scheduler.advance(60);
      assert.equal(harness.scheduler.pendingCount(), 0, trace.join() + " an idle page has nothing pending");
      assertOwnValues();
      harness.root.SetHasClass("PageVisible", false);
      harness.scheduler.advance(0.05);
      assert.equal(harness.scheduler.pendingCount(), 0, trace.join() + " a hidden page has nothing pending");
    });
  });

  test("P09: the automatic open right after an account change opens the new player's comparison", function () {
    var harness = makeHarness("42");

    open(harness);
    deliver(harness, payloadFor(lastRequest(harness).nonce, 5));
    harness.map.ProfileStatsCommunityAccount.text = "43";

    assert.equal(harness.root.ProfileStatsCommunityOpen(), true);
    assert.equal(lastRequest(harness).account, 43);
    assert.equal(harness.map.ProfileStatsCommunityMetrics.style.visibility, "collapse");
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /Loading/);
  });

  test("any run of filter changes inside the debounce asks only for the last selection, and a stock change drops it", function () {
    forAllSeeds(100, function (int) {
      var harness = makeHarness("42");
      var map = harness.map;
      var mode = "ranked";
      var matches = 50;
      var requested = "ranked 50";
      var before;
      var step;
      var drop = int(2) === 1;

      open(harness);
      before = requests(harness).length;
      for (step = int(6) + 1; step > 0; step -= 1) {
        if (int(2)) {
          mode = mode === "ranked" ? "standard" : "ranked";
          map[mode === "ranked" ? "ProfileStatsCommunityRanked" : "ProfileStatsCommunityStandard"].events.onactivate();
        } else {
          matches = [50, 100, 150].filter(function (count) { return count !== matches; })[int(2)];
          map.ProfileStatsCommunityMatchCount.selectedOption = map["ProfileStatsCommunityMatchCount" + matches];
          map.ProfileStatsCommunityMatchCount.events.oninputsubmit();
        }
        harness.scheduler.advance(int(25) / 100);
      }
      assert.equal(requests(harness).length, before, "no request while selections keep coming");
      if (drop) {
        selectHero(harness, 1);
        assert.equal(harness.scheduler.pendingCount(), 0);
      }
      harness.scheduler.advance(0.25);
      if (!drop) requested = mode + " " + matches;
      assert.equal(requests(harness).length, before + (drop ? 0 : 1));
      assert.equal(lastRequest(harness).mode + " " + lastRequest(harness).matches, requested);
    });
  });

  test("no order of retries, filter changes and reopens asks again before Retry-After has passed", function () {
    forAllSeeds(100, function (int) {
      var harness = makeHarness("42");
      var map = harness.map;
      var asked;
      var until;
      var step;
      var action;

      open(harness);
      deliver(harness, errorFor(lastRequest(harness).nonce, "rate_limit", 42, 5));
      assert.match(map.ProfileStatsCommunityStatus.text, /Retry after 5 seconds/);
      assert.equal(map.ProfileStatsCommunityRetry.style.visibility, "collapse");
      asked = requests(harness).length;
      until = harness.scheduler.nowMs + 5000;
      for (step = 0; step < 12; step += 1) {
        action = int(4);
        if (action === 0) map.ProfileStatsCommunityRetry.events.onactivate();
        if (action === 1) map[int(2) ? "ProfileStatsCommunityRanked" : "ProfileStatsCommunityStandard"].events.onactivate();
        if (action === 2) selectHero(harness, int(2));
        if (action === 3) open(harness);
        harness.scheduler.advance(int(30) / 100);
        if (harness.scheduler.nowMs < until) assert.equal(requests(harness).length, asked);
      }
      open(harness);
      harness.scheduler.advance(5);
      assert.equal(harness.scheduler.pendingCount(), 0);
      if (map.ProfileStatsCommunityPanel.style.visibility === "visible" && requests(harness).length === asked) {
        assert.equal(map.ProfileStatsCommunityRetry.style.visibility, "visible");
        map.ProfileStatsCommunityRetry.events.onactivate();
        assert.equal(requests(harness).length, asked + 1);
      }
      deliver(harness, errorFor(lastRequest(harness).nonce, "rate_limit", 42, 5));
      harness.root.SetHasClass("PageVisible", true);
      harness.scheduler.advance(0.05);
      harness.root.SetHasClass("PageVisible", false);
      harness.scheduler.advance(0.05);
      assert.equal(harness.scheduler.pendingCount(), 0, "a hidden page drops the Retry-After timer");
    });
  });

  test("an unopened comparison is unloaded and leaves nothing pending", function () {
    var harness = makeHarness("42");

    assert.equal(harness.scheduler.pendingCount(), 0);
    assert.deepEqual(harness.map.ProfileStatsCommunitySupporterTicker.urls, ["about:blank"]);
    assert.equal(harness.bridge.visible, false);
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "collapse");
  });

  test("viewed display name drives labels but never account identity", function () {
    var harness = makeHarness(" 00042 ", "Ishan");
    var nameOnly;

    harness.map.ProfileStatsCommunityButton.events.onactivate();

    assert.equal(harness.map.ProfileStatsCommunityTitle.text, "Ishan VS COMMUNITY");
    assert.equal(harness.map.ProfileStatsCommunityPlayerHeadingLeft.text, "Ishan");
    assert.equal(harness.map.ProfileStatsCommunityPlayerHeadingRight.text, "Ishan");
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(harness.externalUrls, ["https://statlocker.gg/profile/42/matches"]);

    harness.map.SelfName.children[0].text = "Changed Name";
    harness.look();
    assert.equal(harness.map.ProfileStatsCommunityTitle.text, "Changed Name VS COMMUNITY");
    assert.equal(harness.map.ProfileStatsCommunityPlayerHeadingLeft.text, "Changed Name");
    assert.equal(harness.map.ProfileStatsCommunityPlayerHeadingRight.text, "Changed Name");

    nameOnly = makeHarness("", "42");
    nameOnly.map.ProfileStatsCommunityButton.events.onactivate();
    nameOnly.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(nameOnly.externalUrls, [], "a numeric display name never creates account identity");
  });

  test("StatLocker link rereads account authority at click time", function () {
    var harness = makeHarness("42", "Ishan");

    harness.map.ProfileStatsCommunityButton.events.onactivate();
    harness.map.ProfileStatsCommunityAccount.text = "";
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();

    assert.deepEqual(harness.externalUrls, []);

    harness.map.ProfileStatsCommunityAccount.text = "42";
    harness.root.attributes.accountid = "43";
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(harness.externalUrls, [], "mismatched root authority must not open a profile");

    delete harness.root.attributes.accountid;
    harness.root.attributes.steamid = "76561197960265771";
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(harness.externalUrls, [], "mismatched SteamID64 authority must not open a profile");

    harness.root.attributes.steamid = "76561197960265770";
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(harness.externalUrls, ["https://statlocker.gg/profile/42/matches"]);

    delete harness.root.attributes.steamid;
    harness.map.ProfileStatsCommunityAccount.text = "4294967296";
    harness.map.ProfileStatsCommunityStatLocker.events.onactivate();
    assert.deepEqual(harness.externalUrls, ["https://statlocker.gg/profile/42/matches"],
      "an account outside the Steam AccountID range fails closed");
  });

  test("Escape keeps the XML profile-page cancel path, and a deleted page runs nothing more", function () {
    var harness = makeHarness("42");
    var writes;

    open(harness);
    harness.root.events.oncancel();
    assert.deepEqual(harness.navigation, { xmlCancel: 1, navigateBack: 1 });
    writes = harness.bridge.urls.length;
    harness.root.valid = false;
    harness.scheduler.advance(60);
    assert.equal(harness.scheduler.pendingCount(), 0);
    assert.equal(harness.bridge.urls.length, writes);
  });

  test("an unanswered request times out, then nothing stays pending", function () {
    var harness = makeHarness("42");

    open(harness);
    harness.scheduler.advance(25);

    assert.match(harness.map.ProfileStatsCommunityStatus.text, /could not be reached/);
    assert.equal(harness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
    assert.equal(harness.bridge.urls.at(-1), "about:blank");
    assert.equal(harness.scheduler.pendingCount(), 0);
  });

  test("a hidden profile page closes the comparison and ignores late answers", function () {
    var harness = makeHarness("42");
    var oldRequest;
    var writes;

    harness.root.AddClass("PageVisible");
    open(harness);
    oldRequest = lastRequest(harness).nonce;
    harness.root.RemoveClass("PageVisible");
    harness.scheduler.advance(0.05);
    assertClosed(harness, "hidden");
    assert.equal(harness.map.ProfileStatsCommunityStatus.text, "");
    assert.equal(harness.scheduler.pendingCount(), 0);

    writes = harness.bridge.urls.length;
    deliver(harness, payloadFor(oldRequest, 10));
    deliver(harness, errorFor(oldRequest, "network_error"));
    assertClosed(harness, "late answers");
    assert.equal(harness.bridge.urls.length, writes);
    assert.equal(harness.root.ProfileStatsCommunityOpen(), false, "a hidden page does not open");

    harness.root.AddClass("PageVisible");
    open(harness);
    assert.notEqual(lastRequest(harness).nonce, oldRequest);
    deliver(harness, payloadFor(oldRequest, 10));
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /Loading/);
    deliver(harness, payloadFor(lastRequest(harness).nonce, 10));
    assertReady(harness.map);
  });

  // Codes are data keys: a minifier that renames one leaves its message blank in the shipped script only.
  test("every error code of the service shows its own sentence", function () {
    [
      ["invalid_query", "request was rejected"],
      ["network_error", "could not be reached"],
      ["upstream_error", "service is unavailable"],
      ["rate_limit", "rate-limited"],
      ["empty_sample", "No community sample"],
      ["invalid_payload", "response was invalid"],
      ["payload_too_large", "response was too large"],
      ["internal_error", "returned an internal error"]
    ].forEach(function (expected) {
      var harness = makeHarness(42);
      open(harness);
      deliver(harness, errorFor(lastRequest(harness).nonce, expected[0]));
      assert.match(harness.map.ProfileStatsCommunityStatus.text, new RegExp(expected[1]), expected[0]);
    });
  });

  test("a finished comparison is rendered from the memory cache when the page reopens", function () {
    var harness = makeHarness("42");
    var payload;
    var asked;

    harness.root.AddClass("PageVisible");
    open(harness);
    payload = payloadFor(lastRequest(harness).nonce, 10);
    deliver(harness, payload);
    asked = requests(harness).length;
    harness.root.RemoveClass("PageVisible");
    harness.scheduler.advance(0.05);
    assertClosed(harness, "hidden");

    harness.root.AddClass("PageVisible");
    open(harness);
    assert.equal(requests(harness).length, asked);
    assert.equal(harness.map.ProfileStatsCommunitySupporterTicker.urls.at(-1), SUPPORTER_URL);
    assertRenderedPayload(harness.map, payload);
    harness.scheduler.advance(0.05);
    assert.equal(harness.scheduler.pendingCount(), 0);
  });

  test("a profile root that never carried PageVisible keeps the comparison open", function () {
    var harness = makeHarness("42");

    open(harness);
    harness.look();
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "visible");
    assert.equal(harness.map.ProfileStatsCommunitySupporterTicker.urls.at(-1), SUPPORTER_URL);
  });

  test("HTMLTitle renders every validated metric for the viewed profile", function () {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    var firstUrl;
    var request;
    var title;
    var encodedUrl;
    var payload;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    assert.equal(harness.map.StatsTitle.visible, true, "stock title remains mounted and visible");
    assert.equal(harness.map.StatsLeft.visible, true, "stock left stats remain mounted and visible");
    assert.equal(harness.map.StatsRight.visible, true, "stock right stats remain mounted and visible");
    assert.equal(harness.map.StatsTitle.style.visibility, undefined, "custom open does not mutate stock title visibility");
    assert.equal(harness.map.StatsLeft.style.visibility, undefined, "custom open does not mutate stock left visibility");
    assert.equal(harness.map.StatsRight.style.visibility, undefined, "custom open does not mutate stock right visibility");
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "visible");
    assert.equal(bridge.visible, true, "request lifecycle exposes the hidden bridge panel");
    firstUrl = bridge.urls[bridge.urls.length - 1];
    request = requestFromUrl(firstUrl);
    assert.match(firstUrl, /^https:\/\/hantu-raya\.github\.io\/deadlock-stats-bridge\/bridge\.html\?/);
    assert.equal(queryValue(firstUrl, "matches"), "50");
    assert.equal(queryValue(firstUrl, "mode"), "ranked");
    assert.equal(queryValue(firstUrl, "protocol"), "4");
    assert.equal(bridge.ignoreCursor, true);
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /Loading/);
    bridge.events.HTMLURLChanged(bridge, firstUrl);
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /Loading/, "initial bridge URL does not finish the request");
    payload = payloadFor(request, 7);
    title = "DLSTATS2:" + JSON.stringify(payload);
    encodedUrl = firstUrl + "#" + harness.context.encodeURIComponent(title);
    bridge.events.HTMLTitle(bridge, title);
    assertRenderedPayload(harness.map, payload);
    assert.equal(harness.map.ProfileStatsCommunitySample.text, footerText(7, "2026-08-25T00:00:00Z"));
    assert.equal(harness.map.ProfileStatsCommunityMetrics.style.visibility, "visible");
    assert.equal(bridge.visible, false, "completed request collapses the hidden bridge panel");
    assert.equal(bridge.urls[bridge.urls.length - 1], "about:blank");
    bridge.events.HTMLURLChanged(bridge, encodedUrl);
    bridge.events.HTMLTitle(bridge, title);
    assert.equal(harness.map.PSCMetricKdaPlayer.text, "1.25", "duplicate title and URL delivery is inert");
  });

  function renderPercentiles(edit) {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    var payload;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    payload = payloadFor(requestFromUrl(bridge.urls[bridge.urls.length - 1]), 12);
    edit(payload.groups);
    bridge.events.HTMLTitle(bridge, "DLSTATS2:" + JSON.stringify(payload));
    assertRenderedPayload(harness.map, payload);
    return harness;
  }

  test("every judged stat is graded in five steps, with the edges inclusive", function () {
    [[75, "Top"], [74.6, "Above"], [55, "Above"], [54.9, ""], [50, ""], [45.1, ""], [45, "Below"], [25.4, "Below"], [25, "Bottom"]].forEach(function (edge) {
      var harness = renderPercentiles(function (groups) { groups[0].metrics[0][3] = edge[0]; });
      ["Top", "Above", "Below", "Bottom"].forEach(function (state) {
        assert.equal(harness.map.PSCMetricKdaPercentile.BHasClass("ProfileStatsCommunityPercentile" + state), state === edge[1], edge[0] + " " + state);
      });
    });
  });

  test("damage taken is never coloured, at either end", function () {
    [1, 99].forEach(function (percentile) {
      var harness = renderPercentiles(function (groups) { groups[3].metrics[1][3] = percentile; });
      assert.equal(harness.map.PSCMetricDamageTakenPerMinutePercentile.style.position, String(percentile) + "% 0px 0px");
      assert.equal(harness.map.PSCMetricDamageTakenPerMinutePercentile.BHasClass("ProfileStatsCommunityPercentileTop"), false);
      assert.equal(harness.map.PSCMetricDamageTakenPerMinutePercentile.BHasClass("ProfileStatsCommunityPercentileBottom"), false);
    });
  });

  test("a missing value or percentile is marked unavailable, and a later result clears it", function () {
    var harness = renderPercentiles(function (groups) {
      groups[0].metrics[0][1] = null;
      groups[0].metrics[0][3] = null;
    });
    var bridge = harness.bridge;
    var payload;
    assert.equal(harness.map.PSCMetricKdaPlayer.text, "\u2014");
    assert.equal(harness.map.PSCMetricKdaPlayer.BHasClass("ProfileStatsCommunityValueUnavailable"), true);
    harness.map.ProfileStatsCommunityStandard.events.onactivate();
    harness.scheduler.advance(1);
    payload = payloadFor(requestFromUrl(bridge.urls[bridge.urls.length - 1]), 12, 50, "standard");
    bridge.events.HTMLTitle(bridge, "DLSTATS2:" + JSON.stringify(payload));
    assertRenderedPayload(harness.map, payload);
    assert.equal(harness.map.PSCMetricKdaPlayer.BHasClass("ProfileStatsCommunityValueUnavailable"), false);
  });

  test("runtime rejects non-finite or out-of-range metric percentiles", function () {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    var request;
    var payload;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    request = requestFromUrl(bridge.urls[bridge.urls.length - 1]);
    payload = payloadFor(request, 9);
    payload.groups[0].metrics[0][3] = 101;
    bridge.events.HTMLTitle(bridge, "DLSTATS2:" + JSON.stringify(payload));
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /invalid|response/i);
    assert.equal(harness.map.ProfileStatsCommunityMetrics.style.visibility, "collapse");
    assert.equal(harness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
  });

  test("stale success keeps metrics visible and exposes Retry", function () {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    var request;
    var payload;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    request = requestFromUrl(bridge.urls[bridge.urls.length - 1]);
    payload = payloadFor(request, 50);
    payload.generated = new Date(harness.scheduler.nowMs - (10 * 60 * 1000) - 1).toISOString();
    bridge.events.HTMLTitle(bridge, "DLSTATS2:" + JSON.stringify(payload));
    assert.equal(harness.map.ProfileStatsCommunityMetrics.style.visibility, "visible");
    assert.match(harness.map.ProfileStatsCommunitySample.text, / \u00b7 updated \d{1,2} [A-Z][a-z]{2}$/);
    assert.equal(harness.map.ProfileStatsCommunityStatus.style.visibility, "visible", "old data is announced");
    assert.equal(harness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /cached comparison data/);
    var requestCount = bridge.urls.filter(function (url) {
      return /^https:\/\/hantu-raya\.github\.io\/deadlock-stats-bridge\/bridge\.html\?/.test(url);
    }).length;
    harness.map.ProfileStatsCommunityRetry.events.onactivate();
    harness.scheduler.advance(0.25);
    assert.equal(bridge.urls.filter(function (url) {
      return /^https:\/\/hantu-raya\.github\.io\/deadlock-stats-bridge\/bridge\.html\?/.test(url);
    }).length, requestCount + 1, "Retry bypasses stale in-memory data");
  });

  test("runtime keeps malformed expected fragments pending and rejects wrong-origin URLs", function () {
    var malformedHarness = makeHarness("42");
    var malformedBridge = malformedHarness.bridge;
    var malformedUrl;
    var unexpectedHarness;
    var unexpectedBridge;
    malformedHarness.map.ProfileStatsCommunityButton.events.onactivate();
    malformedUrl = malformedBridge.urls[malformedBridge.urls.length - 1];
    malformedBridge.events.HTMLURLChanged(malformedBridge, malformedUrl + "#DLSTATS2%ZZ");
    assert.match(malformedHarness.map.ProfileStatsCommunityStatus.text, /Loading/, "malformed encoding cannot finish the request");
    malformedBridge.events.HTMLURLChanged(malformedBridge, malformedUrl + "#not-a-dlstats-title");
    assert.match(malformedHarness.map.ProfileStatsCommunityStatus.text, /Loading/, "unexpected fragment title cannot finish the request");
    malformedBridge.events.HTMLURLChanged(malformedBridge, malformedUrl + "#" + new Array(4100).join("x"));
    assert.match(malformedHarness.map.ProfileStatsCommunityStatus.text, /Loading/, "oversized fragments cannot finish the request");

    unexpectedHarness = makeHarness("42");
    unexpectedBridge = unexpectedHarness.bridge;
    unexpectedHarness.map.ProfileStatsCommunityButton.events.onactivate();
    unexpectedBridge.events.HTMLURLChanged(unexpectedBridge, "https://example.invalid/bridge.html");
    assert.match(unexpectedHarness.map.ProfileStatsCommunityStatus.text, /could not be reached/);
    assert.equal(unexpectedHarness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
    assert.equal(unexpectedBridge.urls[unexpectedBridge.urls.length - 1], "about:blank");
  });

  test("the answer in the URL fragment is accepted like a title", function () {
    var harness = makeHarness("42");

    open(harness);
    harness.bridge.events.HTMLURLChanged(harness.bridge,
      requests(harness).at(-1) + "#" + encodeURIComponent("DLSTATS2:" + JSON.stringify(payloadFor(lastRequest(harness).nonce, 3))));
    assertReady(harness.map);
  });

  test("selected and native hero changes restore the stock profile view", function () {
    var harness = makeHarness("42");

    open(harness);
    harness.look();
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "visible");
    selectHero(harness, 1);
    assertClosed(harness, "another hero row");
    ["StatsTitle", "StatsLeft", "StatsRight"].forEach(function (id) {
      assert.equal(harness.map[id].visible, true);
      assert.equal(harness.map[id].style.visibility, undefined);
    });
    assert.equal(harness.scheduler.pendingCount(), 0);

    open(harness);
    harness.stockSectionName.text = "OTHER HERO";
    harness.look();
    assertClosed(harness, "another hero heading");
    assert.equal(harness.scheduler.pendingCount(), 0);
  });

  test("runtime parser rejects malformed DLSTATS2 titles", function () {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    bridge.events.HTMLTitle(bridge, "DLSTATS2:{");
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /invalid|response/i);
    assert.equal(harness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
    assert.equal(bridge.urls[bridge.urls.length - 1], "about:blank");
  });

  test("runtime rejects oversized hostile titles and stock restoration preserves native panels", function () {
    var harness = makeHarness("42");
    var bridge = harness.bridge;
    harness.map.ProfileStatsCommunityButton.events.onactivate();
    bridge.events.HTMLTitle(bridge, "DLSTATS2:" + new Array(2050).join("x"));
    assert.match(harness.map.ProfileStatsCommunityStatus.text, /invalid|response/i);
    assert.equal(harness.map.ProfileStatsCommunityRetry.style.visibility, "visible");
    selectHero(harness, 1);
    assert.equal(harness.map.StatsTitle.visible, true);
    assert.equal(harness.map.StatsLeft.visible, true);
    assert.equal(harness.map.StatsRight.visible, true);
    assert.equal(harness.map.StatsTitle.style.visibility, undefined);
    assert.equal(harness.map.StatsLeft.style.visibility, undefined);
    assert.equal(harness.map.StatsRight.style.visibility, undefined);
    assert.equal(harness.map.ProfileStatsCommunityPanel.style.visibility, "collapse");
    assert.equal(bridge.urls[bridge.urls.length - 1], "about:blank");
  });
}

module.exports = {
  registerProfileStatsCommunityRuntimeTests: registerProfileStatsCommunityRuntimeTests
};

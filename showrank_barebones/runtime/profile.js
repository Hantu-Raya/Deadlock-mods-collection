var PROFILE_OPEN_SIGNALS = ["CitadelShowProfilePageForAccount", "CitadelShowProfilePage"];
var PROFILE_CHART_LIMITS = {title: 1024, seconds: 25};
var PROFILE_SWITCH_LIMITS = {title: 512, seconds: 6};
var PROFILE_SELECTED_CLASS = "ShowRankBarebonesRankHistorySelected";
var PROFILE_GROUPS = [1, 5, 10, 25];
var PROFILE_MATCH_ROWS = 9;
var PROFILE_SLOW_SECONDS = 8;
var PROFILE_STALE_SECONDS = 2;
var PROFILE_ANSWER_SECONDS = 0.1;
var PROFILE_OPEN_RETRY_SECONDS = 0.5;
var PROFILE_OPEN_TRIES = 6;

function createProfileChart(root, id, page, prefix, label, answered) {
    var host = findChild(root, id);
    var panel = findChild(root, id + "Chart");
    var status = findChild(root, id + "Status");
    var shown = "";
    var ready = false;
    function present(loaded, text) {
        ready = loaded;
        setClass(host, "ShowRankBarebonesChartLoaded", loaded);
        setText(status, text);
    }
    var bridge = createBridge(panel, prefix, page, PROFILE_CHART_LIMITS, function (payload) {
        if (!payload) {
            present(false, label + " UNAVAILABLE");
        } else if (payload["kind"] !== "progress") {
            present(true, "");
        }
        if (answered) {
            answered(payload);
        }
    });
    return {
        panel: panel,
        show: function (query) {
            if (query === shown) {
                return false;
            }
            shown = query;
            present(false, query ? "LOADING " + label : "");
            if (query) {
                bridge.open(query);
            } else {
                bridge.close();
            }
            return !!query;
        },
        forget: function () {
            shown = "";
        },
        ready: function () {
            return ready;
        }
    };
}
function readTopbarChoice(payload) {
    var choice = payload && payload["kind"] === "ready" ? payload["topbar"] : "";
    return choice === "on" || choice === "off" ? choice : "";
}
function createProfileSwitch(root) {
    var on = findChild(root, "ShowRankBarebonesTopbarOn");
    var off = findChild(root, "ShowRankBarebonesTopbarOff");
    var label = findChild(root, "ShowRankBarebonesSettingsLabel");
    var saved = "on";
    var saving = false;
    var open = false;
    function show(choice, failure) {
        setClass(on, PROFILE_SELECTED_CLASS, choice === "on");
        setClass(off, PROFILE_SELECTED_CLASS, choice === "off");
        setText(label, failure + "Top bar rank icons");
    }
    var bridge = createBridge(findChild(root, "ShowRankBarebonesSettingsPage"), "DLSET1:", "settings.html", PROFILE_SWITCH_LIMITS, function (payload) {
        var choice = readTopbarChoice(payload);
        if (choice) {
            saved = choice;
            show(saved, "");
        } else if (saving) {
            show(saved, "Could not save. ");
        }
        saving = false;
    });
    show(saved, "");
    root.ShowRankBarebonesTopbarRanks = function (enabled) {
        var choice = enabled ? "on" : "off";
        saving = true;
        show(choice, "");
        bridge.open("&topbar=" + choice);
    };
    return function (visible) {
        if (visible === open) {
            return;
        }
        open = visible;
        if (open) {
            bridge.open("");
        } else {
            saving = false;
            bridge.close();
        }
    };
}
function installTopbarSwitch(topbar) {
    var shared = windowRoot(topbar);
    var listening = false;
    function apply(choice) {
        setClass(topbar, "ShowRankBarebonesTopbarRanksOff", choice === "off");
    }
    var bridge = createBridge(findChild(topbar, "ShowRankBarebonesSettingsPage"), "DLSET1:", "settings.html", PROFILE_SWITCH_LIMITS, function (payload) {
        var choice = readTopbarChoice(payload);
        if (choice) {
            shared.ShowRankBarebonesTopbarChoice = choice;
            apply(choice);
        }
        if (!listening) {
            bridge.close();
        } else if (!payload) {
            listening = false;
        }
    });
    function listen() {
        if (!listening && isValid(topbar)) {
            listening = true;
            bridge.open("");
        }
    }
    apply(shared.ShowRankBarebonesTopbarChoice);
    bridge.open("");
    PROFILE_OPEN_SIGNALS.forEach(function (name) {
        $.RegisterForUnhandledEvent(name, listen);
    });
}
function installProfile(root) {
    var rankImage = findChild(root, "ShowRankBarebonesProfilePageRankImage");
    var wake = observe(root, look);
    var history = createHistory(root);
    var totals = createTotals(root, wake);
    var updateSwitch = createProfileSwitch(root);
    var playstyle = createProfileChart(root, "ShowRankBarebonesPlaystyle", "playstyle.html", "DLPLAY1:", "PLAYSTYLE", null);
    var ranks = createProfileChart(root, "ShowRankBarebonesRankHistory", "rank-history.html", "DLRANKH1:", "RANK HISTORY", receiveMatches);
    var account = "";
    var previousAccount = "";
    var visit = 0;
    var staleFailure = false;
    var staleStats = false;
    var failed = false;
    var manual = false;
    var group = 5;
    var matches = {state: "loading", rows: []};
    var matchRequest = 0;
    var statsState = "loading";
    var opened = false;
    var openTries = 0;
    var openWaiting = false;

    function receiveMatches(payload) {
        var kind = payload ? payload["kind"] : "error";
        var rows = payload && payload["matches"];
        var valid = validMatchRows(rows);
        var state = kind === "progress" ? "getting" : valid ? "ready" : "failed";
        if (failed) {
            matches = {state: state, rows: valid && (state === "ready" || rows.length) ? rows : matches.rows};
            wake();
        }
    }
    function watchSlowMatches() {
        var turn = matchRequest += 1;
        after(PROFILE_SLOW_SECONDS, function () {
            if (turn === matchRequest && failed && !matches.rows.length &&
                (matches.state === "loading" || matches.state === "getting")) {
                matches = {state: "slow", rows: []};
                wake();
            }
        });
    }
    // Deadlock leaves the previous player's failure and stats on the page for a moment after a profile opens.
    function changeAccount(next, failure, filled) {
        var turn;
        account = next;
        turn = visit += 1;
        // A new account changes only texts, which send no event; the comparison's observer needs a class change.
        root.SetHasClass("ShowRankBarebonesVisitOdd", turn % 2 === 1);
        failed = false;
        manual = false;
        matches = {state: "loading", rows: []};
        statsState = "loading";
        opened = false;
        openTries = 0;
        if (!account) {
            return;
        }
        staleFailure = failure && !!previousAccount && previousAccount !== account;
        staleStats = filled && !!previousAccount && previousAccount !== account;
        previousAccount = account;
        if (staleFailure || staleStats) {
            after(PROFILE_STALE_SECONDS, function () {
                if (turn === visit) {
                    staleFailure = false;
                    staleStats = false;
                    wake();
                }
            });
        }
    }
    function openCommunity() {
        opened = !!root.ProfileStatsCommunityOpen && root.ProfileStatsCommunityOpen() === true;
        openTries += 1;
        if (!opened) {
            openWaiting = true;
            after(PROFILE_OPEN_RETRY_SECONDS, function () {
                openWaiting = false;
                wake();
            });
        }
    }
    function look() {
        var visible = hasClass(root, "PageVisible");
        var next = visible ? resolveAccount(root) : "";
        var historyPanel = findByClass(root, "AsyncMatchHistory")[0];
        var statsPanel = findByClass(root, "AsyncContents")[0];
        var failure = hasClass(historyPanel, "AsyncFailureState");
        var success = hasClass(historyPanel, "AsyncSuccessState");
        var filled = hasClass(statsPanel, "AsyncSuccessState");
        var mode;
        var pending;
        var listed;
        var page;
        var totalsState;

        if (next !== account) {
            changeAccount(next, failure, filled);
        }
        staleFailure = staleFailure && failure;
        staleStats = staleStats && filled;
        if (success) {
            failed = false;
        } else if (account && failure && !staleFailure) {
            failed = true;
        }
        // Deadlock's stats follow the chosen hero, so only the first ones of a visit say whether the player has any.
        if (statsState === "loading" && account && filled && !staleStats) {
            statsState = hasClass(findChild(root, "GamesPlayedContainer"), "isZeroValue") ? "empty" : "ready";
        }
        page = {
            account: account,
            statsState: statsState,
            historyState: failed ? "failed" : account && success ? "ready" : "loading"
        };

        mode = account && (failed || manual);
        pending = !!account && !mode && !!historyPanel && !success && (!failure || staleFailure);
        if (ranks.show(mode ? "&account_id=" + account + "&group=" + group + (failed ? "&matches=" + PROFILE_MATCH_ROWS : "") : "") && failed) {
            watchSlowMatches();
        }
        listed = pending || failed && !manual && !(!matches.rows.length && (ranks.ready() || matches.state === "ready"));
        setClass(root, "ShowRankBarebonesRankHistoryFallback", failed);
        setClass(root, "ShowRankBarebonesHistoryPending", pending);
        setClass(root, "ShowRankBarebonesMatchesOn", listed);
        setClass(root, "ShowRankBarebonesRankHistoryOn", mode && !listed);
        // The chart draws its own hover card, so it takes the mouse only while it is on screen.
        ranks.panel.hittest = !!mode && !listed;
        PROFILE_GROUPS.forEach(function (size) {
            setClass(findChild(root, "ShowRankBarebonesRankHistoryGroup" + size), PROFILE_SELECTED_CLASS, size === group);
        });
        showRank(rankImage, account, null, null);
        playstyle.show(account ? "&account_id=" + account : "");
        history.update(page, matches);
        totalsState = totals.update(page);
        updateSwitch(visible);
        if (page.statsState === "empty" && totalsState === "none" && !opened && !openWaiting && openTries < PROFILE_OPEN_TRIES) {
            openCommunity();
        }
    }

    root.ShowRankBarebonesRefresh = wake;
    root.ShowRankBarebonesRankHistoryOn = function () {
        manual = true;
        look();
    };
    root.ShowRankBarebonesRankHistoryOff = function () {
        manual = false;
        look();
    };
    root.ShowRankBarebonesRankHistoryGroup = function (size) {
        group = size;
        look();
    };
    root.ShowRankBarebonesMatchesRetry = function () {
        if (failed && (matches.state === "ready" || matches.state === "failed")) {
            matches = {state: "loading", rows: matches.rows};
            ranks.forget();
            look();
        }
    };
    PROFILE_OPEN_SIGNALS.forEach(function (name) {
        $.RegisterForUnhandledEvent(name, wake);
    });
    $.RegisterForUnhandledEvent("CitadelMatchHistoryUpdated", function (answered) {
        if (String(answered) === account && staleFailure) {
            after(PROFILE_ANSWER_SECONDS, function () {
                if (String(answered) === account) {
                    staleFailure = false;
                }
                wake();
            });
        } else {
            wake();
        }
    });
    wake();
}

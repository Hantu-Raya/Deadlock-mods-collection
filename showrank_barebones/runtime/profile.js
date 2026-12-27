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
function createProfileVisit(root, wake) {
    var account = "";
    var previousAccount = "";
    var visit = 0;
    var failed = false;
    var staleFailure = false;
    var staleStats = false;
    var statsState = "loading";

    function historyHas(state) {
        return hasClass(findByClass(root, "AsyncMatchHistory")[0], state);
    }
    function statsFilled() {
        return hasClass(findByClass(root, "AsyncContents")[0], "AsyncSuccessState");
    }
    // Deadlock leaves the previous player's failure and stats on the page for a moment after a profile opens.
    function changeAccount(next) {
        var turn = visit += 1;
        var replaced = !!previousAccount && previousAccount !== next;
        account = next;
        // A new account changes only texts, which send no event; the comparison's observer needs a class change.
        root.SetHasClass("ShowRankBarebonesVisitOdd", turn % 2 === 1);
        failed = false;
        statsState = "loading";
        if (!account) {
            return;
        }
        staleFailure = replaced && historyHas("AsyncFailureState");
        staleStats = replaced && statsFilled();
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
    function readHistory() {
        var failure = historyHas("AsyncFailureState");
        staleFailure = staleFailure && failure;
        if (historyHas("AsyncSuccessState")) {
            failed = false;
            return account ? "ready" : "loading";
        }
        failed = failed || !!account && failure && !staleFailure;
        return failed ? "failed" : "loading";
    }
    function readStats() {
        var filled = statsFilled();
        staleStats = staleStats && filled;
        // Deadlock's stats follow the chosen hero, so only the first ones of a visit say whether the player has any.
        if (statsState === "loading" && account && filled && !staleStats) {
            statsState = hasClass(findChild(root, "GamesPlayedContainer"), "isZeroValue") ? "empty" : "ready";
        }
        return statsState;
    }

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
    return function () {
        var visible = hasClass(root, "PageVisible");
        var next = visible ? resolveAccount(root) : "";
        if (next !== account) {
            changeAccount(next);
        }
        return {visible: visible, account: account, historyState: readHistory(), statsState: readStats()};
    };
}
function createRankHistory(root, look, wake) {
    var chart = createProfileChart(root, "ShowRankBarebonesRankHistory", "rank-history.html", "DLRANKH1:", "RANK HISTORY", receiveMatches);
    var account = "";
    var failed = false;
    var manual = false;
    var group = 5;
    var matches = {state: "loading", rows: []};
    var request = 0;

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
        var turn = request += 1;
        after(PROFILE_SLOW_SECONDS, function () {
            if (turn === request && failed && !matches.rows.length &&
                (matches.state === "loading" || matches.state === "getting")) {
                matches = {state: "slow", rows: []};
                wake();
            }
        });
    }
    function chartQuery() {
        if (!account || !failed && !manual) {
            return "";
        }
        return "&account_id=" + account + "&group=" + group + (failed ? "&matches=" + PROFILE_MATCH_ROWS : "");
    }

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
            chart.forget();
            look();
        }
    };
    return function (page) {
        var query;
        var pending;
        var listed;
        if (page.account !== account) {
            account = page.account;
            manual = false;
            matches = {state: "loading", rows: []};
        }
        failed = page.historyState === "failed";
        query = chartQuery();
        if (chart.show(query) && failed) {
            watchSlowMatches();
        }
        pending = !!account && !query && page.historyState === "loading" && !!findByClass(root, "AsyncMatchHistory")[0];
        listed = pending || failed && !manual && (matches.rows.length > 0 || !chart.ready() && matches.state !== "ready");
        setClass(root, "ShowRankBarebonesRankHistoryFallback", failed);
        setClass(root, "ShowRankBarebonesHistoryPending", pending);
        setClass(root, "ShowRankBarebonesMatchesOn", listed);
        setClass(root, "ShowRankBarebonesRankHistoryOn", query && !listed);
        // The chart draws its own hover card, so it takes the mouse only while it is on screen.
        chart.panel.hittest = !!query && !listed;
        PROFILE_GROUPS.forEach(function (size) {
            setClass(findChild(root, "ShowRankBarebonesRankHistoryGroup" + size), PROFILE_SELECTED_CLASS, size === group);
        });
        return matches;
    };
}
function createCommunityOpener(root, wake) {
    var account = "";
    var opened = false;
    var tries = 0;
    var waiting = false;
    return function (page, empty) {
        if (page.account !== account) {
            account = page.account;
            opened = false;
            tries = 0;
        }
        if (!empty || opened || waiting || tries >= PROFILE_OPEN_TRIES) {
            return;
        }
        opened = !!root.ProfileStatsCommunityOpen && root.ProfileStatsCommunityOpen() === true;
        tries += 1;
        if (!opened) {
            waiting = true;
            after(PROFILE_OPEN_RETRY_SECONDS, function () {
                waiting = false;
                wake();
            });
        }
    };
}
function installProfile(root) {
    var rankImage = findChild(root, "ShowRankBarebonesProfilePageRankImage");
    var wake = observe(root, look);
    var history = createHistory(root);
    var totals = createTotals(root, wake);
    var updateSwitch = createProfileSwitch(root);
    var playstyle = createProfileChart(root, "ShowRankBarebonesPlaystyle", "playstyle.html", "DLPLAY1:", "PLAYSTYLE", null);
    var readPage = createProfileVisit(root, wake);
    var updateRankHistory = createRankHistory(root, look, wake);
    var openCommunity = createCommunityOpener(root, wake);

    function look() {
        var page = readPage();
        var matches = updateRankHistory(page);
        var totalsState;
        showRank(rankImage, page.account, null, null);
        playstyle.show(page.account ? "&account_id=" + page.account : "");
        history.update(page, matches);
        totalsState = totals.update(page);
        updateSwitch(page.visible);
        openCommunity(page, page.statsState === "empty" && totalsState === "none");
    }

    root.ShowRankBarebonesRefresh = wake;
    PROFILE_OPEN_SIGNALS.forEach(function (name) {
        $.RegisterForUnhandledEvent(name, wake);
    });
    wake();
}

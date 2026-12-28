const PROFILE_OPEN_SIGNALS = ["CitadelShowProfilePageForAccount", "CitadelShowProfilePage"];
const PROFILE_CHART_LIMITS = {title: 1024, seconds: 25};
const PROFILE_SWITCH_LIMITS = {title: 512, seconds: 6};
const PROFILE_SELECTED_CLASS = "ShowRankBarebonesRankHistorySelected";
const PROFILE_GROUPS = [1, 5, 10, 25];
const PROFILE_MATCH_ROWS = 9;
const PROFILE_SLOW_SECONDS = 8;
const PROFILE_STALE_SECONDS = 2;
const PROFILE_ANSWER_SECONDS = 0.1;
const PROFILE_OPEN_RETRY_SECONDS = 0.5;
const PROFILE_OPEN_TRIES = 6;

function createProfileChart(root, id, page, prefix, label, answered) {
    const host = findChild(root, id);
    const panel = findChild(root, id + "Chart");
    const status = findChild(root, id + "Status");
    let shown = "";
    let ready = false;
    function present(loaded, text) {
        ready = loaded;
        setClass(host, "ShowRankBarebonesChartLoaded", loaded);
        setText(status, text);
    }
    function answer(payload) {
        if (!payload) present(false, label + " UNAVAILABLE");
        else if (payload["kind"] !== "progress") present(true, "");
        if (answered) answered(payload);
    }
    const bridge = createBridge(panel, prefix, page, PROFILE_CHART_LIMITS, answer);
    return {
        panel,
        show: (query) => {
            if (query === shown) return false;
            shown = query;
            present(false, query ? "LOADING " + label : "");
            if (!query) bridge?.close();
            else if (bridge) bridge.open(query);
            else answer(null);
            return !!query;
        },
        expire: () => { shown = ""; },
        ready: () => ready
    };
}
function readTopbarChoice(payload) {
    const choice = payload && payload["kind"] === "ready" ? payload["topbar"] : "";
    return choice === "on" || choice === "off" ? choice : "";
}
function createProfileSwitch(root) {
    const on = findChild(root, "ShowRankBarebonesTopbarOn");
    const off = findChild(root, "ShowRankBarebonesTopbarOff");
    const label = findChild(root, "ShowRankBarebonesSettingsLabel");
    let saved = "on";
    let saving = false;
    let open = false;
    function show(choice, failure) {
        setClass(on, PROFILE_SELECTED_CLASS, choice === "on");
        setClass(off, PROFILE_SELECTED_CLASS, choice === "off");
        setText(label, failure + "Top bar rank icons");
    }
    function answer(payload) {
        const choice = readTopbarChoice(payload);
        saved = choice || saved;
        if (choice || saving) show(saved, choice ? "" : "Could not save. ");
        saving = false;
    }
    const bridge = createBridge(findChild(root, "ShowRankBarebonesSettingsPage"), "DLSET1:", "settings.html", PROFILE_SWITCH_LIMITS, answer);
    show(saved, "");
    root.ShowRankBarebonesTopbarRanks = (enabled) => {
        const choice = enabled ? "on" : "off";
        saving = true;
        show(choice, "");
        if (bridge) bridge.open("&topbar=" + choice);
        else answer(null);
    };
    return (visible) => {
        if (visible === open) return;
        open = visible;
        if (open) return bridge?.open("");
        saving = false;
        bridge?.close();
    };
}
function installTopbarSwitch(topbar) {
    const shared = windowRoot(topbar);
    let listening = false;
    const apply = (choice) => setClass(topbar, "ShowRankBarebonesTopbarRanksOff", choice === "off");
    const bridge = createBridge(findChild(topbar, "ShowRankBarebonesSettingsPage"), "DLSET1:", "settings.html", PROFILE_SWITCH_LIMITS, (payload) => {
        const choice = readTopbarChoice(payload);
        if (choice) apply(shared.ShowRankBarebonesTopbarChoice = choice);
        if (!listening) bridge?.close();
        else if (!payload) listening = false;
    });
    function listen() {
        if (!bridge || listening || !isValid(topbar)) return;
        listening = true;
        bridge.open("");
    }
    apply(shared.ShowRankBarebonesTopbarChoice);
    bridge?.open("");
    PROFILE_OPEN_SIGNALS.forEach((name) => $.RegisterForUnhandledEvent(name, listen));
}
function createProfileVisit(root, wake) {
    let account = "";
    let previousAccount = "";
    let visit = 0;
    let failed = false;
    let staleFailure = false;
    let staleStats = false;
    let statsState = "loading";

    const historyHas = (state) => hasClass(firstByClass(root, "AsyncMatchHistory"), state);
    const statsFilled = () => hasClass(firstByClass(root, "AsyncContents"), "AsyncSuccessState");
    // Deadlock leaves the previous player's failure and stats on the page for a moment after a profile opens.
    function changeAccount(next) {
        const turn = visit += 1;
        const replaced = !!previousAccount && previousAccount !== next;
        account = next;
        // A new account changes only texts, which send no event; the comparison's observer needs a class change.
        root.SetHasClass("ShowRankBarebonesVisitOdd", turn % 2 === 1);
        failed = false;
        statsState = "loading";
        if (!account) return;
        staleFailure = replaced && historyHas("AsyncFailureState");
        staleStats = replaced && statsFilled();
        previousAccount = account;
        if (!staleFailure && !staleStats) return;
        after(PROFILE_STALE_SECONDS, () => {
            if (turn !== visit) return;
            staleFailure = staleStats = false;
            wake();
        });
    }
    function readHistory() {
        const failure = historyHas("AsyncFailureState");
        const success = historyHas("AsyncSuccessState");
        staleFailure = staleFailure && failure;
        failed = !success && (failed || !!account && failure && !staleFailure);
        if (failed) return "failed";
        return success && account ? "ready" : "loading";
    }
    function readStats() {
        const filled = statsFilled();
        staleStats = staleStats && filled;
        if (statsState === "loading" && account && filled && !staleStats) {
            statsState = hasClass(findChild(root, "GamesPlayedContainer"), "isZeroValue") ? "empty" : "ready";
        }
        return statsState;
    }

    $.RegisterForUnhandledEvent("CitadelMatchHistoryUpdated", (answered) => {
        if (String(answered) !== account || !staleFailure) return wake();
        after(PROFILE_ANSWER_SECONDS, () => {
            staleFailure = staleFailure && String(answered) !== account;
            wake();
        });
    });
    return () => {
        const visible = hasClass(root, "PageVisible");
        const next = visible ? resolveAccount(root) : "";
        if (next !== account) changeAccount(next);
        return {visible, account, historyState: readHistory(), statsState: readStats()};
    };
}
function createRankHistory(root, look, wake) {
    const chart = createProfileChart(root, "ShowRankBarebonesRankHistory", "rank-history.html", "DLRANKH1:", "RANK HISTORY", receiveMatches);
    let account = "";
    let failed = false;
    let manual = false;
    let group = 5;
    let matches = {state: "loading", rows: []};
    let request = 0;

    function receiveMatches(payload) {
        if (!failed) return;
        const rows = payload && payload["matches"];
        const valid = validMatchRows(rows);
        const outcome = valid ? "ready" : "failed";
        const state = payload && payload["kind"] === "progress" ? "getting" : outcome;
        matches = {state, rows: valid && (state === "ready" || rows.length) ? rows : matches.rows};
        wake();
    }
    function watchSlowMatches() {
        const turn = request += 1;
        after(PROFILE_SLOW_SECONDS, () => {
            if (turn !== request || !failed || matches.rows.length || !["loading", "getting"].includes(matches.state)) return;
            matches = {state: "slow", rows: []};
            wake();
        });
    }
    const chartQuery = () => !account || !failed && !manual ? "" :
        `&account_id=${account}&group=${group}${failed ? "&matches=" + PROFILE_MATCH_ROWS : ""}`;
    function choose(tab) {
        manual = tab;
        look();
    }

    root.ShowRankBarebonesRankHistoryOn = () => choose(true);
    root.ShowRankBarebonesRankHistoryOff = () => choose(false);
    root.ShowRankBarebonesRankHistoryGroup = (size) => {
        group = size;
        look();
    };
    root.ShowRankBarebonesMatchesRetry = () => {
        if (!failed || !["ready", "failed"].includes(matches.state)) return;
        matches = {state: "loading", rows: matches.rows};
        chart.expire();
        look();
    };
    return (page) => {
        if (page.account !== account) {
            account = page.account;
            manual = false;
            matches = {state: "loading", rows: []};
        }
        failed = page.historyState === "failed";
        const query = chartQuery();
        if (chart.show(query) && failed) watchSlowMatches();
        const pending = !!account && !query && page.historyState === "loading" && !!firstByClass(root, "AsyncMatchHistory");
        const listed = pending || failed && !manual && (matches.rows.length > 0 || !chart.ready() && matches.state !== "ready");
        setClass(root, "ShowRankBarebonesRankHistoryFallback", failed);
        setClass(root, "ShowRankBarebonesHistoryPending", pending);
        setClass(root, "ShowRankBarebonesMatchesOn", listed);
        setClass(root, "ShowRankBarebonesRankHistoryOn", query && !listed);
        // The chart draws its own hover card, so it takes the mouse only while it is on screen.
        if (isValid(chart.panel)) chart.panel.hittest = !!query && !listed;
        PROFILE_GROUPS.forEach((size) => setClass(findChild(root, "ShowRankBarebonesRankHistoryGroup" + size), PROFILE_SELECTED_CLASS, size === group));
        return matches;
    };
}
function createCommunityOpener(root, wake) {
    let account = "";
    let opened = false;
    let tries = 0;
    let waiting = false;
    return (page, empty) => {
        if (page.account !== account) {
            account = page.account;
            opened = false;
            tries = 0;
        }
        if (!empty || opened || waiting || tries >= PROFILE_OPEN_TRIES) return;
        opened = root.ProfileStatsCommunityOpen?.() === true;
        tries += 1;
        if (opened) return;
        waiting = true;
        after(PROFILE_OPEN_RETRY_SECONDS, () => {
            waiting = false;
            wake();
        });
    };
}
function installProfile(root) {
    const rankImage = findChild(root, "ShowRankBarebonesProfilePageRankImage");
    const wake = observe(root, look);
    const history = createHistory(root);
    const totals = createTotals(root, wake);
    const updateSwitch = createProfileSwitch(root);
    const playstyle = createProfileChart(root, "ShowRankBarebonesPlaystyle", "playstyle.html", "DLPLAY1:", "PLAYSTYLE", null);
    const readPage = createProfileVisit(root, wake);
    const updateRankHistory = createRankHistory(root, look, wake);
    const openCommunity = createCommunityOpener(root, wake);

    function look() {
        const page = readPage();
        const matches = updateRankHistory(page);
        showRank(rankImage, page.account, null, null);
        playstyle.show(page.account ? "&account_id=" + page.account : "");
        history.update(page, matches);
        const totalsState = totals.update(page);
        updateSwitch(page.visible);
        openCommunity(page, page.statsState === "empty" && totalsState === "none");
    }

    root.ShowRankBarebonesRefresh = wake;
    PROFILE_OPEN_SIGNALS.forEach((name) => $.RegisterForUnhandledEvent(name, wake));
    wake();
}

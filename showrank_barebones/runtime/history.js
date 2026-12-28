const HISTORY_ROWS = 9;
const HISTORY_MEMORY = 8;
const HISTORY_PRIVATE_MODE = 2;
const HISTORY_NONE = [];
const HISTORY_RESULTS = [
    {token: "#Citadel_MatchHistory_Loss", name: "ShowRankBarebonesMatchLoss"},
    {token: "#Citadel_MatchHistory_Win", name: "ShowRankBarebonesMatchWin"},
    {token: "#Citadel_MatchHistory_NotScored", name: "ShowRankBarebonesMatchNotScored"}
];
const HISTORY_MODES = {
    2: "#Citadel_MatchInfo_Mode_Private",
    3: "#Citadel_MatchInfo_Mode_CoopBot",
    4: "#Citadel_MatchInfo_Mode_Ranked",
    7: "#Citadel_MatchInfo_Mode_HeroLabs",
    9: "#Citadel_MatchInfo_Mode_StandardBrawl"
};
const HISTORY_WAITING = {
    "loading": "Loading match history",
    "getting": "Getting matches from Deadlock API",
    "slow": "Still loading. The stats service is slow."
};

const isCount = (value) => Number.isInteger(value) && value >= 0;
const validMatchRow = (row) => Array.isArray(row) && row.length === 7 && row.every(isCount) &&
    row[0] > 0 && row[1] > 0 && row[5] < HISTORY_RESULTS.length;
const validMatchRows = (rows) => Array.isArray(rows) && rows.length <= HISTORY_ROWS && rows.every(validMatchRow);
const twoDigits = (value) => String(value).padStart(2, "0");
function historyText(state, rows) {
    if (state === "ready") return rows.length ? "" : "No matches found";
    if (state === "failed") return rows ? "Could not check for new matches" : "Match history is unavailable";
    return rows ? "Checking for new matches" : HISTORY_WAITING[state];
}
function createMatchBlock(root, index) {
    const panel = findChild(root, "ShowRankBarebonesMatch" + index);
    const block = {
        panel,
        matchId: 0,
        hero: findChild(panel, "ShowRankBarebonesMatchHero"),
        result: findChild(panel, "ShowRankBarebonesMatchResult"),
        mode: findChild(panel, "ShowRankBarebonesMatchMode"),
        duration: findChild(panel, "ShowRankBarebonesMatchDuration"),
        date: findChild(panel, "ShowRankBarebonesMatchDate"),
        souls: findChild(panel, "ShowRankBarebonesMatchSouls")
    };
    if (panel) panel.SetPanelEvent("onactivate", () => block.matchId && dispatch("CitadelShowMatchDetails", block.matchId));
    return block;
}
// A bridge row: match id, hero id, start time, seconds, souls, result, mode.
function drawMatchBlock(block, row, pending) {
    const locked = !!row && row[6] === HISTORY_PRIVATE_MODE;
    // Deadlock refuses the details of a private lobby the viewer was not in.
    block.matchId = row && !locked ? row[0] : 0;
    setShown(block.panel, pending || !!row);
    setClass(block.panel, "ShowRankBarebonesMatchPending", pending);
    setClass(block.panel, "ShowRankBarebonesMatchLocked", locked);
    HISTORY_RESULTS.forEach((result, index) => setClass(block.panel, result.name, !!row && row[5] === index));
    if (!row || !block.hero) return;
    const [, hero, start, seconds, souls, result, mode] = row;
    const started = new Date(start * 1000);
    const day = `${twoDigits(started.getDate())}/${twoDigits(started.getMonth() + 1)}/${started.getFullYear()}`;
    block.hero.SetHeroID(hero);
    block.panel.SetDialogVariableInt("hero_id", hero);
    setText(block.result, $.Localize(HISTORY_RESULTS[result].token));
    setText(block.mode, $.Localize(HISTORY_MODES[mode] || "#Citadel_MatchInfo_Mode_Standard"));
    setText(block.duration, `${Math.floor(seconds / 60)}:${twoDigits(seconds % 60)}`);
    setText(block.date, `${day} ${twoDigits(started.getHours())}:${twoDigits(started.getMinutes())}`);
    setText(block.souls, souls < 1000 ? String(souls) : Math.floor(souls / 1000) + "k");
}
function createHistory(root) {
    const status = findChild(root, "ShowRankBarebonesMatchesStatus");
    const bar = findChild(root, "ShowRankBarebonesMatchesBar");
    const retry = findChild(root, "ShowRankBarebonesMatchesRetry");
    const blocks = Array.from({length: HISTORY_ROWS}, (_, index) => createMatchBlock(root, index));
    const memory = new Map();
    let drawn;

    function remember(account, rows) {
        memory.set(account, rows);
        if (memory.size > HISTORY_MEMORY) memory.delete(memory.keys().next().value);
        return rows;
    }
    function update(page, matches) {
        const account = page.account;
        const valid = validMatchRows(matches.rows);
        let state = account ? matches.state : "";
        if (state === "ready" && !valid) state = "failed";
        const known = valid && matches.rows.length ? matches.rows : memory.get(account) || null;
        let rows = account ? known : HISTORY_NONE;
        if (state === "ready") rows = remember(account, matches.rows);
        const shown = state === "failed" ? rows || HISTORY_NONE : rows;
        if (state !== "slow") {
            setClass(bar, "ShowRankBarebonesMatchesBarStart", state === "loading");
            setClass(bar, "ShowRankBarebonesMatchesBarGetting", state === "getting");
        }
        setText(status, account ? historyText(state, rows) : "");
        setShown(retry, state === "failed");
        if (shown === drawn) return;
        drawn = shown;
        blocks.forEach((block, place) => drawMatchBlock(block, shown && shown[place], !shown));
    }

    return {update};
}

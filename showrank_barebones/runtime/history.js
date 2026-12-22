var HISTORY_ROWS = 9;
var HISTORY_MEMORY = 8;
var HISTORY_PRIVATE_MODE = 2;
var HISTORY_RESULTS = [
    {token: "#Citadel_MatchHistory_Loss", name: "ShowRankBarebonesMatchLoss"},
    {token: "#Citadel_MatchHistory_Win", name: "ShowRankBarebonesMatchWin"},
    {token: "#Citadel_MatchHistory_NotScored", name: "ShowRankBarebonesMatchNotScored"}
];

function validMatchRows(rows) {
    return Array.isArray(rows) && rows.length <= HISTORY_ROWS && rows.every(function (row) {
        return Array.isArray(row) && row.length === 7 && row.every(function (field) {
            return typeof field === "number" && isFinite(field) && field >= 0 && Math.floor(field) === field;
        }) && row[0] > 0 && row[1] > 0 && row[5] < HISTORY_RESULTS.length;
    });
}

function matchModeToken(mode) {
    return mode === 4 ? "#Citadel_MatchInfo_Mode_Ranked" :
        mode === 9 ? "#Citadel_MatchInfo_Mode_StandardBrawl" :
        mode === 7 ? "#Citadel_MatchInfo_Mode_HeroLabs" :
        mode === 3 ? "#Citadel_MatchInfo_Mode_CoopBot" :
        mode === HISTORY_PRIVATE_MODE ? "#Citadel_MatchInfo_Mode_Private" : "#Citadel_MatchInfo_Mode_Standard";
}

function twoDigits(value) {
    return (value < 10 ? "0" : "") + value;
}

function createMatchBlock(root, index) {
    var panel = findChild(root, "ShowRankBarebonesMatch" + index);
    var block = {
        panel: panel,
        matchId: 0,
        hero: findChild(panel, "ShowRankBarebonesMatchHero"),
        result: findChild(panel, "ShowRankBarebonesMatchResult"),
        mode: findChild(panel, "ShowRankBarebonesMatchMode"),
        duration: findChild(panel, "ShowRankBarebonesMatchDuration"),
        date: findChild(panel, "ShowRankBarebonesMatchDate"),
        souls: findChild(panel, "ShowRankBarebonesMatchSouls")
    };
    panel.SetPanelEvent("onactivate", function () {
        if (block.matchId) {
            try {
                $.DispatchEvent("CitadelShowMatchDetails", block.matchId);
            } catch (ignore) {
                // The event is Deadlock's; without it the click does nothing.
            }
        }
    });
    return block;
}

// A bridge row: match id, hero id, start time, seconds, souls, result, mode.
function drawMatchBlock(block, row, pending) {
    var locked = !!row && row[6] === HISTORY_PRIVATE_MODE;
    var started;
    // Deadlock refuses the details of a private lobby the viewer was not in.
    block.matchId = row && !locked ? row[0] : 0;
    setShown(block.panel, pending || !!row);
    setClass(block.panel, "ShowRankBarebonesMatchPending", pending);
    setClass(block.panel, "ShowRankBarebonesMatchLocked", locked);
    HISTORY_RESULTS.forEach(function (result, index) {
        setClass(block.panel, result.name, !!row && row[5] === index);
    });
    if (!row) {
        return;
    }
    block.hero.SetHeroID(row[1]);
    block.panel.SetDialogVariableInt("hero_id", row[1]);
    started = new Date(row[2] * 1000);
    setText(block.result, $.Localize(HISTORY_RESULTS[row[5]].token));
    setText(block.mode, $.Localize(matchModeToken(row[6])));
    setText(block.duration, Math.floor(row[3] / 60) + ":" + twoDigits(row[3] % 60));
    setText(block.date, twoDigits(started.getDate()) + "/" + twoDigits(started.getMonth() + 1) + "/" + started.getFullYear() +
        " " + twoDigits(started.getHours()) + ":" + twoDigits(started.getMinutes()));
    setText(block.souls, row[4] < 1000 ? String(row[4]) : Math.floor(row[4] / 1000) + "k");
}

function createHistory(root) {
    var status = findChild(root, "ShowRankBarebonesMatchesStatus");
    var bar = findChild(root, "ShowRankBarebonesMatchesBar");
    var retry = findChild(root, "ShowRankBarebonesMatchesRetry");
    var blocks = [];
    var memory = Object.create(null);
    var remembered = [];
    var drawn;
    var index;
    for (index = 0; index < HISTORY_ROWS; index += 1) {
        blocks.push(createMatchBlock(root, index));
    }

    function update(page, matches) {
        var account = page.account;
        var valid = validMatchRows(matches.rows);
        var state = matches.state === "ready" && !valid ? "failed" : matches.state;
        var loading = state === "loading" || state === "getting" || state === "slow";
        var rows = null;
        var text = "";
        if (!account) {
            rows = [];
        } else if (state === "ready") {
            rows = matches.rows;
            if (!memory[account] && remembered.push(account) > HISTORY_MEMORY) {
                delete memory[remembered.shift()];
            }
            memory[account] = rows;
            text = rows.length ? "" : "No matches found";
        } else {
            rows = valid && matches.rows.length ? matches.rows : memory[account] || null;
            if (loading) {
                text = rows ? "Checking for new matches" :
                    state === "slow" ? "Still loading. The stats service is slow." :
                    state === "getting" ? "Getting matches from Deadlock API" : "Loading match history";
            } else {
                text = rows ? "Could not check for new matches" : "Match history is unavailable";
                rows = rows || [];
            }
        }
        if (state !== "slow") {
            setClass(bar, "ShowRankBarebonesMatchesBarStart", !!account && state === "loading");
            setClass(bar, "ShowRankBarebonesMatchesBarGetting", !!account && state === "getting");
        }
        setText(status, text);
        setShown(retry, !!account && state === "failed");
        if (rows !== drawn) {
            drawn = rows;
            blocks.forEach(function (block, place) {
                drawMatchBlock(block, rows && rows[place], !rows);
            });
        }
    }

    return {update: update};
}

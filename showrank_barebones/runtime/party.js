var PARTY_TEAM_SIZE = 6;
var PARTY_COLORS = 6;
var partyBridge = null;
var partyKey = "";
var partySides = {};
var partyGroups = [];
var partyView = null;
var partyFailed = false;

function compareAccountNumbers(left, right) {
    return Number(left) - Number(right);
}
function readPartyGroups(value) {
    var used = {};
    var valid = Array.isArray(value) && value.length <= PARTY_TEAM_SIZE && value.every(function (group) {
        return Array.isArray(group) && group.length >= 2 && group.length <= PARTY_TEAM_SIZE &&
            group.every(function (account) {
                var side = partySides[account];
                if (typeof account !== "number" || !side || side !== partySides[group[0]] || used[account]) {
                    return false;
                }
                used[account] = true;
                return true;
            });
    });
    return valid ? value.map(function (group) {
        return group.map(String).sort(compareAccountNumbers);
    }).sort(function (left, right) {
        return compareAccountNumbers(left[0], right[0]);
    }) : null;
}
function showPartyStack(stack, size, color) {
    var index;
    setClass(stack, "ShowRankBarebonesPartyActive", size > 0);
    for (index = 3; index <= PARTY_TEAM_SIZE; index += 1) {
        setClass(stack, "ShowRankBarebonesPartyAtLeast" + index, size >= index);
    }
    for (index = 0; index < PARTY_COLORS; index += 1) {
        setClass(stack, "ShowRankBarebonesPartyColor" + index, size > 0 && index === color);
    }
}
function renderParty() {
    escapeRows(partyView.root, partyView.players).forEach(function (row) {
        var account = row.player ? row.player.account : "";
        var size = 0;
        var color = 0;
        partyGroups.forEach(function (group, index) {
            if (partyView.key === partyKey && group.indexOf(account) >= 0) {
                size = group.length;
                color = index % PARTY_COLORS;
            }
        });
        showPartyStack(findChild(row.panel, "ShowRankBarebonesPartyStack"), size, color);
    });
}
function answerParty(payload) {
    var groups = payload && payload["kind"] === "ok" ? readPartyGroups(payload["groups"]) : null;
    partyFailed = !groups;
    partyGroups = groups || [];
    partyBridge.close();
    renderParty();
}
function partyTeam(players, side) {
    return players.filter(function (player) {
        return player.account && player.side === side;
    }).map(function (player) {
        return player.account;
    }).sort(compareAccountNumbers);
}
function retryFailedParty() {
    if (partyFailed) {
        partyKey = "";
    }
}
function updateParty(root, players) {
    var friendly = partyTeam(players, "friendly");
    var enemy = partyTeam(players, "enemy");
    var key = friendly.length === PARTY_TEAM_SIZE && enemy.length === PARTY_TEAM_SIZE ?
        friendly.join(",") + "&enemy=" + enemy.join(",") : "";
    partyView = {root: root, players: players, key: key};
    if (key && key !== partyKey) {
        partyKey = key;
        partyFailed = false;
        partyGroups = [];
        partySides = {};
        friendly.forEach(function (account) {
            partySides[account] = "friendly";
        });
        enemy.forEach(function (account) {
            partySides[account] = "enemy";
        });
        partyBridge = partyBridge || createBridge(findChild(root, "ShowRankBarebonesPartyBridge"), "DLPARTY1:",
            "party.html", {title: 2048, seconds: 20}, answerParty);
        if (partyBridge) {
            partyBridge.open("&friendly=" + key);
        }
    }
    renderParty();
}

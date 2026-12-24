var CARD_RANK_SECONDS = 0.3;
var CARD_STATS_SECONDS = 0.45;
var CARD_ERROR_PAUSE_MS = 60000;
var CARD_MEMORY = 60;
var CARD_STATS_CLASS = "ShowRankBarebonesCardStatsOn";
var CARD_WAITING_CLASS = "ShowRankBarebonesCardStatsWaiting";

function resolveAccount(root) {
    var label = findChild(root, "ShowRankBarebonesAccount") || findChild(root, "ShowRankBarebonesProfilePageAccount");
    var identity = viewedProfileIdentityPolicy.resolve({value: readText(label), format: "account"}, [
        {value: readText(findChild(root, "ProfileStatsCommunityContextAccount")), format: "account"},
        {value: root.GetAttributeString("accountid", ""), format: "account"},
        {value: root.GetAttributeString("steamid", ""), format: "identity"}
    ]);
    return identity.state === "valid" ? identity.account : "";
}
function openPlayerProfile(account) {
    if (account) {
        dispatch("CitadelShowProfilePageForAccount", Number(account));
    }
}
function isCardHost(panel) {
    return panel.paneltype === "CitadelContextMenuPlayer" || String(panel.paneltype).indexOf("CitadelTooltip") === 0;
}
function cardMemory(top) {
    if (!top.ShowRankBarebonesCards) {
        top.ShowRankBarebonesCards = {players: Object.create(null), order: [], pausedUntil: 0};
    }
    return top.ShowRankBarebonesCards;
}
function installCard(root) {
    var host = closest(root, isCardHost);
    var menu = !!host && host.paneltype === "CitadelContextMenuPlayer";
    var tooltip = menu ? null : host;
    var image = findChild(root, "ShowRankBarebonesRankImage");
    var account = "";
    var visit = 0;
    var rested = false;
    var asked = "";
    var bridge = null;
    var wake;

    function createStatsBridge() {
        var panel = null;
        try {
            panel = $.CreatePanel("CitadelHTMLPanel", root, "ShowRankBarebonesCardChart");
            panel.visible = false;
        } catch (ignore) {
        }
        return createBridge(panel, "DLHEROT1:", "hero-totals.html", TOTALS_LIMITS, function (payload) {
            var memory = cardMemory(windowRoot(root));
            var heroes;
            if (payload && payload["kind"] === "progress") {
                return;
            }
            if (payload && payload["kind"] !== "error") {
                heroes = payload["kind"] === "ready" && payload["favorite"] > 0 ? parseHeroTotals(payload["heroes"]) : null;
                if (!memory.players[asked]) {
                    memory.order.push(asked);
                }
                memory.players[asked] = heroes ?
                    {favorite: payload["favorite"], matches: heroes[TOTALS_ALL][0], kills: heroes[TOTALS_ALL][2]} :
                    {matches: 0};
                if (memory.order.length > CARD_MEMORY) {
                    delete memory.players[memory.order.shift()];
                }
            } else {
                memory.pausedUntil = Date.now() + CARD_ERROR_PAUSE_MS;
            }
            asked = "";
            bridge.close();
            updateStats();
        });
    }
    function statsMayCome() {
        var memory = cardMemory(windowRoot(root));
        var player = memory.players[account];
        if (!host || !account || hasClass(root, CARD_STATS_CLASS) || hasClass(root, "StatsActive") || hasClass(root, "Loading")) {
            return false;
        }
        if (rested) {
            return asked === account;
        }
        return player ? player.matches > 0 : Date.now() >= memory.pausedUntil;
    }
    function updateStats() {
        fillStats();
        setClass(root, CARD_WAITING_CLASS, statsMayCome());
    }
    function fillStats() {
        var memory;
        var player;
        var row;
        // Deadlock shows its own stats row with StatsActive, and fills it while the card is Loading.
        if (hasClass(root, "StatsActive")) {
            setClass(root, CARD_STATS_CLASS, false);
            return;
        }
        if (!host || !rested || hasClass(root, CARD_STATS_CLASS) || hasClass(root, "Loading")) {
            return;
        }
        memory = cardMemory(windowRoot(root));
        player = memory.players[account];
        if (!player) {
            if (asked !== account && Date.now() >= memory.pausedUntil) {
                bridge = bridge || createStatsBridge();
                if (bridge) {
                    asked = account;
                    bridge.open("&account_id=" + account);
                }
            }
        } else if (player.matches) {
            row = findChild(root, "ShowRankBarebonesCardStats");
            findChild(row, "ShowRankBarebonesCardHero").SetHeroID(player.favorite);
            row.SetDialogVariableInt("showrank_hero_id", player.favorite);
            setText(findChild(row, "ShowRankBarebonesCardMatches"), formatTotal(player.matches));
            setText(findChild(row, "ShowRankBarebonesCardKills"), formatTotal(player.kills));
            setClass(root, CARD_STATS_CLASS, true);
        }
    }
    function showPlayerRank() {
        var match = windowRoot(root).ShowRankBarebonesMatch;
        showRank(image, account, match ? match.rankOf(account) : null, null);
    }
    function later(seconds, load) {
        var mine = visit;
        after(seconds, function () {
            if (isValid(root)) {
                look();
                if (mine === visit) {
                    load();
                }
            }
        });
    }
    function loadStats() {
        rested = true;
        updateStats();
    }
    function forget() {
        account = "";
        visit += 1;
        rested = false;
        showRank(image, "", null, null);
        setClass(root, CARD_STATS_CLASS, false);
        setClass(root, CARD_WAITING_CLASS, false);
    }
    function look() {
        // Deadlock keeps a tooltip card, with its last player, after the mouse has left.
        var hidden = !!tooltip && !hasClass(tooltip, "TooltipVisible");
        var found;
        setClass(root, "ShowRankBarebonesCardHidden", hidden);
        if (hidden) {
            if (!rested) {
                forget();
            }
            return;
        }
        found = resolveAccount(root);
        if (found !== account) {
            forget();
            account = found;
            if (!account) {
                return;
            }
            if (menu) {
                showPlayerRank();
                later(CARD_STATS_SECONDS, loadStats);
            } else {
                later(CARD_RANK_SECONDS, function () {
                    showPlayerRank();
                    later(CARD_STATS_SECONDS - CARD_RANK_SECONDS, loadStats);
                });
            }
        }
        updateStats();
    }

    wake = observe(host || root, look);
    root.ShowRankBarebonesRefresh = wake;
    root.ShowRankBarebonesOpenStatlocker = function () {
        var found = resolveAccount(root);
        if (found) {
            dispatch("ExternalBrowserGoToURL", "https://statlocker.gg/profile/" + found + "/matches");
        }
    };
    root.ShowRankBarebonesOpenPlayerProfile = function () {
        openPlayerProfile(resolveAccount(root));
    };
    root.ShowRankBarebonesCopyAccount = function () {
        var found = resolveAccount(root);
        if (found) {
            dispatch("CopyStringToClipboard", found, found);
        }
    };
    wake();
}
// The scoreboard gives each CitadelUserName the account of its row, 0 for a bot; the attribute is only a fallback.
function scoreboardAccount(name) {
    var native = name.accountid === undefined ? "" : String(name.accountid);
    var attribute = name.GetAttributeString("accountid", "");
    return native && attribute && native !== attribute ? "" : canonicalAccount(native || attribute);
}
function bindScoreboardName(name) {
    setClass(name, "ShowRankBarebonesScoreboardLink", !!scoreboardAccount(name));
    name.SetPanelEvent("onactivate", function () {
        openPlayerProfile(scoreboardAccount(name));
    });
}
function installScoreboard(root) {
    root.ShowRankBarebonesScoreboardBind = function () {
        findByClass(root, "ShowRankBarebonesScoreboardName").forEach(bindScoreboardName);
    };
}

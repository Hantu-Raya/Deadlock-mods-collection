const CARD_RANK_SECONDS = 0.3;
const CARD_STATS_SECONDS = 0.45;
const CARD_ERROR_PAUSE_MS = 60000;
const CARD_MEMORY = 60;
const CARD_STATS_CLASS = "ShowRankBarebonesCardStatsOn";
const CARD_WAITING_CLASS = "ShowRankBarebonesCardStatsWaiting";

function resolveAccount(root) {
    const label = findChild(root, "ShowRankBarebonesAccount") || findChild(root, "ShowRankBarebonesProfilePageAccount");
    const identity = viewedProfileIdentityPolicy.resolve({value: readText(label), format: "account"}, [
        {value: readText(findChild(root, "ProfileStatsCommunityContextAccount")), format: "account"},
        {value: root.GetAttributeString("accountid", ""), format: "account"},
        {value: root.GetAttributeString("steamid", ""), format: "identity"}
    ]);
    return identity.state === "valid" ? identity.account : "";
}
const isCardHost = (panel) => panel.paneltype === "CitadelContextMenuPlayer" || String(panel.paneltype).startsWith("CitadelTooltip");
const cardMemory = (top) => top.ShowRankBarebonesCards ??= {players: Object.create(null), order: [], pausedUntil: 0};
function installCard(root) {
    const host = closest(root, isCardHost);
    const menu = !!host && host.paneltype === "CitadelContextMenuPlayer";
    const tooltip = menu ? null : host;
    const image = findChild(root, "ShowRankBarebonesRankImage");
    let account = "";
    let visit = 0;
    let rested = false;
    let asked = "";
    /** @type {ReturnType<typeof createBridge>} */
    let bridge = null;

    function rememberStats(payload) {
        const memory = cardMemory(windowRoot(root));
        const heroes = payload["kind"] === "ready" && payload["favorite"] > 0 ? parseHeroTotals(payload["heroes"]) : null;
        if (!memory.players[asked]) memory.order.push(asked);
        memory.players[asked] = heroes ?
            {favorite: payload["favorite"], matches: heroes[TOTALS_ALL][0], kills: heroes[TOTALS_ALL][2]} : {matches: 0};
        if (memory.order.length > CARD_MEMORY) delete memory.players[memory.order.shift()];
    }
    function createStatsBridge() {
        const panel = attempt(() => $.CreatePanel("CitadelHTMLPanel", root, "ShowRankBarebonesCardChart"));
        if (panel) panel.visible = false;
        return createBridge(panel, "DLHEROT1:", "hero-totals.html", TOTALS_LIMITS, (payload) => {
            if (payload && payload["kind"] === "progress") return;
            if (payload && payload["kind"] !== "error") rememberStats(payload);
            else cardMemory(windowRoot(root)).pausedUntil = Date.now() + CARD_ERROR_PAUSE_MS;
            asked = "";
            bridge?.close();
            updateStats();
        });
    }
    function statsMayCome() {
        if (!host || !account || hasClass(root, CARD_STATS_CLASS) || hasClass(root, "StatsActive") || hasClass(root, "Loading")) return false;
        if (rested) return asked === account;
        const memory = cardMemory(windowRoot(root));
        const player = memory.players[account];
        return player ? player.matches > 0 : Date.now() >= memory.pausedUntil;
    }
    function updateStats() {
        fillStats();
        setClass(root, CARD_WAITING_CLASS, statsMayCome());
    }
    function askStats(memory) {
        if (asked === account || Date.now() < memory.pausedUntil) return;
        bridge ||= createStatsBridge();
        if (!bridge) return;
        asked = account;
        bridge.open("&account_id=" + account);
    }
    function fillStats() {
        // Deadlock shows its own stats row with StatsActive, and fills it while the card is Loading.
        if (hasClass(root, "StatsActive")) return setClass(root, CARD_STATS_CLASS, false);
        if (!host || !rested || hasClass(root, CARD_STATS_CLASS) || hasClass(root, "Loading")) return;
        const memory = cardMemory(windowRoot(root));
        const player = memory.players[account];
        if (!player) return askStats(memory);
        if (!player.matches) return;
        const row = findChild(root, "ShowRankBarebonesCardStats");
        const hero = findChild(row, "ShowRankBarebonesCardHero");
        if (!row || !hero) return;
        hero.SetHeroID(player.favorite);
        row.SetDialogVariableInt("showrank_hero_id", player.favorite);
        setText(findChild(row, "ShowRankBarebonesCardMatches"), formatTotal(player.matches));
        setText(findChild(row, "ShowRankBarebonesCardKills"), formatTotal(player.kills));
        setClass(root, CARD_STATS_CLASS, true);
    }
    function showPlayerRank() {
        const match = windowRoot(root).ShowRankBarebonesMatch;
        showRank(image, account, match ? match.rankOf(account) : null, null);
    }
    function later(seconds, load) {
        const mine = visit;
        after(seconds, () => {
            if (!isValid(root)) return;
            look();
            if (mine === visit) load();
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
        const hidden = !!tooltip && !hasClass(tooltip, "TooltipVisible");
        setClass(root, "ShowRankBarebonesCardHidden", hidden);
        if (hidden && !rested) forget();
        if (hidden) return;
        const found = resolveAccount(root);
        if (found !== account) {
            forget();
            account = found;
            if (!account) return;
            if (menu) {
                showPlayerRank();
                later(CARD_STATS_SECONDS, loadStats);
            } else {
                later(CARD_RANK_SECONDS, () => {
                    showPlayerRank();
                    later(CARD_STATS_SECONDS - CARD_RANK_SECONDS, loadStats);
                });
            }
        }
        updateStats();
    }

    const wake = observe(host || root, look);
    root.ShowRankBarebonesRefresh = wake;
    root.ShowRankBarebonesOpenStatlocker = () => {
        const found = resolveAccount(root);
        if (found) dispatch("ExternalBrowserGoToURL", `https://statlocker.gg/profile/${found}/matches`);
    };
    root.ShowRankBarebonesOpenPlayerProfile = () => openPlayerProfile(resolveAccount(root));
    root.ShowRankBarebonesCopyAccount = () => {
        const found = resolveAccount(root);
        if (found) dispatch("CopyStringToClipboard", found, found);
    };
    wake();
}
// The scoreboard gives each CitadelUserName the account of its row, 0 for a bot; the attribute is only a fallback.
function scoreboardAccount(name) {
    const native = name.accountid === undefined ? "" : String(name.accountid);
    const attribute = name.GetAttributeString("accountid", "");
    return native && attribute && native !== attribute ? "" : canonicalAccount(native || attribute);
}
function bindScoreboardName(name) {
    setClass(name, "ShowRankBarebonesScoreboardLink", !!scoreboardAccount(name));
    name.SetPanelEvent("onactivate", () => openPlayerProfile(scoreboardAccount(name)));
}
function installScoreboard(root) {
    root.ShowRankBarebonesScoreboardBind = () => findByClass(root, "ShowRankBarebonesScoreboardName").forEach(bindScoreboardName);
}

const RANKS_LIMITS = {title: 512, seconds: 5};
const RANKS_ACCOUNTS = 12;

const isRankRow = (row) => Array.isArray(row) && row.length === 3 && row.every((value) => Number.isInteger(value) && value > 0) &&
    row[1] <= 11 && row[2] <= 6;
// Deadlock gives no ranks in a private lobby; with the service's numbers its own badge can be drawn there too.
function createRankNumbers(root, answered) {
    /** @type {ReturnType<typeof createBridge>} */
    let bridge = null;
    let asked = [];
    let settled = [];

    function receive(payload) {
        if (payload && payload["kind"] === "progress") return;
        const rows = payload && Array.isArray(payload["ranks"]) ? payload["ranks"].filter(isRankRow) : [];
        const found = Object.create(null);
        rows.filter(([account]) => asked.includes(String(account))).forEach(([account, rank, subRank]) => { found[account] = {rank, subRank}; });
        settled = [...settled, ...asked];
        asked = [];
        bridge?.close();
        answered(found);
    }
    function createRanksBridge() {
        const panel = attempt(() => $.CreatePanel("CitadelHTMLPanel", root, "ShowRankBarebonesRanksPage"));
        if (panel) panel.visible = false;
        return createBridge(panel, "DLRANKS1:", "ranks.html", RANKS_LIMITS, receive);
    }
    return {
        ask: (accounts) => {
            const open = accounts.filter((account) => !settled.includes(account)).slice(0, RANKS_ACCOUNTS);
            if (open.every((account) => asked.includes(account))) return;
            bridge ||= createRanksBridge();
            if (!bridge) return;
            asked = open;
            bridge.open("&accounts=" + open.join(","));
        },
        waitsFor: (account) => asked.includes(account),
        forget: () => {
            asked = settled = [];
            if (bridge) bridge.close();
        }
    };
}

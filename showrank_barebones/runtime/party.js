const PARTY_TEAM_SIZE = 6;
const PARTY_COLORS = 6;
/** @type {ReturnType<typeof createBridge>} */
let partyBridge = null;
let partyKey = "";
let partySides = Object.create(null);
let partyGroups = [];
/** @type {{root: Panel, players: {account: string, side: string}[], key: string} | null} */
let partyView = null;
let partyFailed = false;
let partyPausedUntil = 0;

const compareAccountNumbers = (left, right) => Number(left) - Number(right);
function readPartyGroups(value) {
    const used = Object.create(null);
    const valid = Array.isArray(value) && value.length <= PARTY_TEAM_SIZE && value.every((group) =>
        Array.isArray(group) && group.length >= 2 && group.length <= PARTY_TEAM_SIZE && group.every((account) => {
            const side = partySides[account];
            if (typeof account !== "number" || !side || side !== partySides[group[0]] || used[account]) return false;
            return used[account] = true;
        }));
    return valid ? value.map((group) => group.map(String).sort(compareAccountNumbers))
        .sort((left, right) => compareAccountNumbers(left[0], right[0])) : null;
}
function showPartyStack(stack, size, color) {
    setClass(stack, "ShowRankBarebonesPartyActive", size > 0);
    for (let least = 3; least <= PARTY_TEAM_SIZE; least += 1) setClass(stack, "ShowRankBarebonesPartyAtLeast" + least, size >= least);
    for (let index = 0; index < PARTY_COLORS; index += 1) setClass(stack, "ShowRankBarebonesPartyColor" + index, size > 0 && index === color);
}
function renderParty(rows) {
    const groups = partyView?.key === partyKey ? partyGroups : [];
    rows.forEach(({panel, player}) => {
        const index = groups.findIndex((group) => group.includes(player ? player.account : ""));
        showPartyStack(findChild(panel, "ShowRankBarebonesPartyStack"), index < 0 ? 0 : groups[index].length, index % PARTY_COLORS);
    });
}
function answerParty(payload) {
    const groups = payload && payload["kind"] === "ok" ? readPartyGroups(payload["groups"]) : null;
    partyFailed = !groups;
    if (partyFailed) partyPausedUntil = Date.now() + BRIDGE_RETRY_MS;
    partyGroups = groups || [];
    partyBridge?.close();
    if (partyView) renderParty(escapeRows(partyView.root, partyView.players));
}
const partyTeam = (players, side) => players.filter((player) => player.account && player.side === side)
    .map((player) => player.account).sort(compareAccountNumbers);
function retryFailedParty() {
    if (partyFailed && Date.now() >= partyPausedUntil) partyKey = "";
}
function updateParty(root, players, rows) {
    const friendly = partyTeam(players, "friendly");
    const enemy = partyTeam(players, "enemy");
    const full = friendly.length === PARTY_TEAM_SIZE && enemy.length === PARTY_TEAM_SIZE;
    const key = full ? `${friendly.join(",")}&enemy=${enemy.join(",")}` : "";
    partyView = {root, players, key};
    if (key && key !== partyKey) {
        partyKey = key;
        partyFailed = false;
        partyGroups = [];
        partySides = Object.create(null);
        friendly.forEach((account) => { partySides[account] = "friendly"; });
        enemy.forEach((account) => { partySides[account] = "enemy"; });
        partyBridge ||= createBridge(findChild(root, "ShowRankBarebonesPartyBridge"), "DLPARTY1:",
            "party.html", {title: 2048, seconds: 20}, answerParty);
        if (partyBridge) partyBridge.open("&friendly=" + key);
    }
    renderParty(rows);
}

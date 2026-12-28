const ESCAPE_ANSWER_DELAYS = [0.05, 0.15, 0.3, 0.6];

function rowHero(row) {
    const badge = findChild(row, "HeroBadge");
    return badge && badge.heroid > 0 ? badge.heroid : 0;
}
function escapeRows(root, players) {
    return findByClass(findChild(root, "PlayersList"), "ShowRankBarebonesPlayerRow").map((panel) => {
        const heroId = rowHero(panel);
        const owners = players.filter((player) => player.heroId === heroId);
        return {panel, heroId, player: heroId && owners.length === 1 ? owners[0] : null};
    });
}
function dismissPlayerMenu() {
    dispatch("DismissAllContextMenus");
    dispatch("DropInputFocus");
}
const cardAccount = (card) => canonicalAccount(readText(findChild(card, "ShowRankBarebonesAccount")));
const inPlayerMenu = (card) => closest(card, (panel) => panel.paneltype === "CitadelContextMenuPlayer");
function installEscape(root) {
    /** @type {{tried: Record<string, boolean>, probe: {heroId: number, name: string} | null, stopped: boolean, tabbed: boolean} | null} */
    let session = null;
    let subscribed = null;
    const unanswered = Object.create(null);
    const wake = observe(findChild(root, "PlayersList"), look);

    const hudMatch = () => windowRoot(root).ShowRankBarebonesMatch;
    const menuOpen = () => hasClass(closest(root, (panel) => panel.paneltype === "CitadelHud"), "ShowEscapeMenu");
    // Hover cards are tooltips; only an activated row or player name opens a player menu.
    const profileCards = () => findByClass(windowRoot(root), "ShowRankBarebonesProfileCard").filter(inPlayerMenu);
    function endProbe() {
        if (session) session.probe = null;
        dismissPlayerMenu();
    }
    function stop() {
        if (session && session.probe) endProbe();
        session = null;
    }
    const proveAnswer = (probe) => profileCards().some((card) => {
        const account = cardAccount(card);
        return account !== "" && account !== card.__showrankBefore && hudMatch().prove(probe.heroId, account);
    });
    function check(probe, step) {
        if (!session || session.probe !== probe) return;
        if (inHideout(root)) {
            endProbe();
        } else if (proveAnswer(probe)) {
            endProbe();
            delete unanswered[probe.name];
            wake();
        } else if (step < ESCAPE_ANSWER_DELAYS.length) {
            after(ESCAPE_ANSWER_DELAYS[step], () => check(probe, step + 1));
        } else {
            endProbe();
            session.stopped = true;
        }
    }
    // A late card for an unanswered row would also prove another row of the same name.
    const mayAnswerFor = (row, players) => players.some((other) => other.heroId === unanswered[row.player.name] &&
        other.heroId !== row.heroId && other.name === row.player.name && !other.account);
    function probeNext(rows, players) {
        const current = session;
        if (!current) return;
        const open = rows.filter((row) => row.player && !row.player.account && row.player.name &&
            !current.tried[`${row.heroId} ${row.player.name}`] && !mayAnswerFor(row, players));
        // Bot rows never answer; they must not keep the others waiting at the next opening.
        const next = open.find((row) => unanswered[row.player.name] !== row.heroId) || open[0];
        if (!next) return;
        const probe = {heroId: next.heroId, name: next.player.name};
        current.probe = probe;
        current.tried[`${probe.heroId} ${probe.name}`] = true;
        unanswered[probe.name] = probe.heroId;
        dismissPlayerMenu();
        profileCards().forEach((card) => { card.__showrankBefore = cardAccount(card); });
        dispatch("Activated", findChild(next.panel, "MainContents"), "mouse");
        after(ESCAPE_ANSWER_DELAYS[0], () => check(probe, 1));
    }
    function look() {
        if (!session) return;
        const match = hudMatch();
        if (match && match !== subscribed) {
            subscribed = match;
            match.changed(() => session && wake());
        }
        const players = match ? match.players() : [];
        const rows = escapeRows(root, players);
        rows.forEach(({panel, player}) => showRank(findChild(panel, "ShowRankBarebonesPlayerListRankImage"),
            player ? player.account : "", player ? player.rank : null, null));
        updateParty(root, players, rows);
        if (inHideout(root)) return;
        if (!session.tabbed) {
            session.tabbed = true;
            dispatch("Activated", findChild(root, "PlayersTab"));
            // The rows of a tab just shown can be activated only a frame later.
            wake();
        } else if (!session.probe && !session.stopped) probeNext(rows, players);
    }
    function sync() {
        if (!menuOpen()) return stop();
        if (!session) {
            session = {tried: Object.create(null), probe: null, stopped: false, tabbed: false};
            retryFailedParty();
            hudMatch()?.retryRanks();
        }
        look();
    }

    sense(findChild(root, "ShowRankBarebonesEscapeSensor"), sync);
    $.ShowRankBarebonesEscapeOpen = sync;
}

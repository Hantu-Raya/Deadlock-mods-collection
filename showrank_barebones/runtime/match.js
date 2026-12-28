const MATCH_SECONDS = 600;
const MATCH_SPINNER_SECONDS = 10;
const MATCH_RENEW_FIRST = 0.4;
const MATCH_RENEW_LAST = 16;
const MATCH_EARLY_SECONDS = 120;
const MATCH_EARLY_WAIT = 3;
const MATCH_AVERAGE_TEAM = 6;

function readPlayerName(label) {
    const name = readText(label);
    // Deadlock shows "#" or "..." for a name Steam has not loaded.
    return name === "#" || name === "..." ? "" : name;
}
function readSide(card) {
    const team = closest(card, (panel) => panel.id === "TeamFriendly" || panel.id === "TeamEnemy");
    if (!team) return "";
    return team.id === "TeamFriendly" ? "friendly" : "enemy";
}
function readSeat(card) {
    const badge = findChild(card, "HeroBadge");
    return {
        name: readPlayerName(findChild(card, "ShowRankBarebonesTopbarPlayerName")),
        side: readSide(card),
        heroId: badge ? badge.heroid : 0
    };
}
const barKey = (seat) => `${seat.heroId} ${seat.name}`;
const nameLabel = (card) => firstByClass(card, "PlayerName");
const hasAccount = (seat) => !!seat.account;
function readSummaryTeam(summary, team) {
    const list = findChild(summary, `Team${team}Players`);
    return (list ? list.Children() : []).map((entry) => {
        const user = findChild(entry, "UserName");
        return {
            account: user ? canonicalAccount(user.accountid) : "",
            name: user && user.GetChildCount() ? readPlayerName(user.GetChild(0)) : "",
            rank: readBadge(findChild(entry, "RankedBadge"))
        };
    }).filter((player) => player.account || player.name);
}
// The summary's team lists count players without a name match, but only while they agree with every known seat.
function teamAccounts(seats, side, rosters) {
    const known = seats.filter(hasAccount);
    const own = known.filter((seat) => seat.side === side).map((seat) => seat.account);
    const roster = rosters[side === "friendly" ? 0 : 1] || [];
    const agrees = own.length > 0 && known.every((seat) => roster.includes(seat.account) === (seat.side === side));
    const listed = agrees ? roster : [];
    const accounts = own.length === MATCH_AVERAGE_TEAM ? own : listed;
    return seats.length === MATCH_SIZE && accounts.length === MATCH_AVERAGE_TEAM && accounts.every(Boolean) ? accounts : [];
}
function installMatch(root) {
    const lane = missing ? missing(root) : null;
    let hideout = inHideout(root);
    let cards = [];
    /** @type {(() => void) | null} */
    let listener = null;
    /** @type {Panel | null} */
    let summary = null;
    let summaryPlayers = [];
    let rosters = [];
    let ranks = Object.create(null);
    let proofs = [];
    let published = "[]";
    /** @type {number | null} */
    let timer = null;
    let elapsed = 0;
    let backoff = MATCH_RENEW_FIRST;
    const numbers = createRankNumbers(root, (found) => {
        ranks = {...found, ...ranks};
        look();
    });

    function proofFor(card, seat) {
        const proof = proofs.find((entry) => entry.card === card && entry.heroId === seat.heroId && entry.name === seat.name);
        return proof ? proof.account : "";
    }
    function refreshSeats() {
        cards = cards.filter(isValid);
        const list = cards.map(readSeat);
        const bars = list.map((seat, index) => ({name: seat.name, proven: proofFor(cards[index], seat)}));
        matchPlayers(bars, summaryPlayers).forEach((account, index) => {
            list[index].account = account;
            list[index].rank = ranks[account] || null;
        });
        return list;
    }
    // Reads the seat at the click: a card that stays can have a new player by then.
    function bindName(card) {
        const label = nameLabel(card);
        const details = findChild(card, "PlayerDetailsContainer");
        const status = findChild(card, "StatusRow");
        if (!label || !details || !status) return;
        // Deadlock lays the hero's box, with its status row, over the name; the hero inside it still takes the mouse.
        details.hittest = false;
        status.hittest = false;
        status.hittestchildren = false;
        label.SetPanelEvent("onactivate", () => {
            const seat = refreshSeats()[cards.indexOf(card)];
            if (seat && !inHideout(root)) openPlayerProfile(seat.account);
        });
    }
    function dropSummary() {
        if (isValid(summary)) summary.DeleteAsync(0);
        summary = null;
    }
    function makeSummary() {
        const panel = attempt(() => $.CreatePanel("CitadelHudRankedPlayerSummary", root, "ShowRankBarebonesMatchSummary"));
        if (!panel) return;
        panel.visible = false;
        panel.hittest = false;
        findChild(panel, "HeroScenePanelBacker")?.DeleteAsync(0);
        summary = panel;
        observe(panel, () => summary === panel && look());
    }
    function readSummary() {
        const teams = [1, 2].map((team) => readSummaryTeam(summary, team));
        const found = teams.flat();
        // A new summary is empty until the game has filled it.
        if (found.length) {
            summaryPlayers = found;
            rosters = teams.map((team) => team.map((player) => player.account));
        }
        found.filter((player) => player.account && player.rank).forEach((player) => { ranks[player.account] = player.rank; });
    }
    // TeamFriendly is always team 1. Deadlock gives it the class "enemy" and draws it on the right for a player of team 2.
    function showAverages(list) {
        const [left, right] = (hasClass(findChild(root, "TeamFriendly"), "enemy") ? ["enemy", "friendly"] : ["friendly", "enemy"])
            .map((side) => teamAccounts(list, side, rosters)).map((accounts) => accounts.some(numbers.waitsFor) ? [] : accounts);
        showTeamAverage(findChild(root, "ShowRankBarebonesAverageFriendlyImage"), left, ranks);
        showTeamAverage(findChild(root, "ShowRankBarebonesAverageEnemyImage"), right, ranks);
    }
    function show(list, searching) {
        cards.forEach((card, index) => {
            const seat = list[index];
            const spinner = findChild(card, "ShowRankBarebonesTopbarRankSpinner");
            const waiting = !seat.rank && numbers.waitsFor(seat.account);
            showRank(findChild(card, "ShowRankBarebonesTopbarRankImage"), waiting ? "" : seat.account, seat.rank, spinner);
            setClass(nameLabel(card), "ShowRankBarebonesTopbarLink", !!seat.account);
            if (!seat.account || seat.rank || waiting) setShown(spinner, waiting || !seat.account && searching);
        });
        showAverages(list);
        const key = JSON.stringify(list);
        if (key === published) return;
        published = key;
        if (listener) listener();
    }
    function cancel() {
        if (timer !== null) $.CancelScheduled(timer);
        timer = null;
    }
    function setTimer(seconds, callback) {
        cancel();
        timer = $.Schedule(seconds, () => {
            timer = null;
            callback();
        });
    }
    function retry() {
        const spinning = elapsed < MATCH_SPINNER_SECONDS ? MATCH_SPINNER_SECONDS - elapsed : Infinity;
        const wait = Math.min(backoff, elapsed < MATCH_EARLY_SECONDS ? MATCH_EARLY_WAIT : MATCH_RENEW_LAST, spinning);
        setTimer(wait, () => {
            elapsed += wait;
            backoff *= 2;
            // A summary never updates a name it has shown as "...", but a new one has every name loaded since.
            if (!summaryPlayers.every((player) => player.name)) dropSummary();
            look();
        });
    }
    function look() {
        if (inHideout(root) || !cards.some(isValid)) return;
        if (!isValid(summary) && elapsed < MATCH_SECONDS && !refreshSeats().every(hasAccount)) makeSummary();
        readSummary();
        numbers.ask(summaryPlayers.map((player) => player.account).filter((account) => account && !ranks[account]));
        const list = refreshSeats();
        list.forEach((seat, index) => { cards[index].__showrankBar = barKey(seat); });
        const open = !list.every(hasAccount);
        show(list, open && Math.round(elapsed * 10) < MATCH_SPINNER_SECONDS * 10);
        if (!open || elapsed >= MATCH_SECONDS) {
            cancel();
            dropSummary();
        } else if (timer === null) retry();
    }
    function restart() {
        elapsed = 0;
        backoff = MATCH_RENEW_FIRST;
        rosters = [];
        dropSummary();
        setTimer(SETTLE_DELAY, look);
    }
    function forgetMatch() {
        cancel();
        dropSummary();
        summaryPlayers = [];
        rosters = [];
        ranks = Object.create(null);
        proofs = [];
        numbers.forget();
        show(refreshSeats(), false);
        if (lane) lane.reset();
    }
    function prove(heroId, account) {
        const list = refreshSeats();
        const [seat, ...others] = list.filter((entry) => entry.heroId === heroId);
        if (!seat || others.length || !seat.name) return false;
        if (!summaryPlayers.some((player) => player.account === account && player.name === seat.name)) return false;
        if (list.some((entry) => entry !== seat && entry.account === account)) return false;
        const card = cards[list.indexOf(seat)];
        proofs = proofs.filter((proof) => proof.card !== card);
        proofs.push({card, heroId, name: seat.name, account});
        look();
        return true;
    }

    sense(findChild(root, "ShowRankBarebonesMatchSensor"), () => {
        if (inHideout(root) === hideout) return;
        hideout = !hideout;
        forgetMatch();
        if (!hideout) restart();
    });
    // The left score changes its team class when the player swaps teams. A panel made inside a team panel would not get our CSS.
    if (findChild(root, "TeamScoreFriendly")) {
        sense($.CreatePanel("Panel", findChild(root, "TeamScoreFriendly"), "ShowRankBarebonesTeamSensor"),
            () => after(SETTLE_DELAY, () => isValid(root) && showAverages(refreshSeats())));
    }
    root.ShowRankBarebonesCardAdded = (card) => {
        if (cards.length && !cards.some(isValid)) forgetMatch();
        if (!cards.includes(card)) {
            cards.push(card);
            bindName(card);
            // A card that stays gets no announcement. Its hero image loads again for a new hero, with the new name already set.
            attempt(() => $.RegisterEventHandler("ImageLoaded", findChild(card, "HeroImage"),
                () => barKey(readSeat(card)) !== card.__showrankBar && restart()));
        }
        if (lane) lane.cardAdded(card);
        restart();
    };
    windowRoot(root).ShowRankBarebonesMatch = {
        rankOf: (account) => ranks[account] || null,
        seats: refreshSeats,
        prove,
        retryRanks: () => { if (numbers.retry()) look(); },
        changed: (callback) => { listener = callback; }
    };
}

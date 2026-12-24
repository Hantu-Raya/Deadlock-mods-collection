var MATCH_SECONDS = 600;
var MATCH_SPINNER_SECONDS = 10;
var MATCH_RENEW_FIRST = 0.4;
var MATCH_RENEW_LAST = 16;
var MATCH_EARLY_SECONDS = 120;
var MATCH_EARLY_WAIT = 3;
var MATCH_AVERAGE_TEAM = 6;

function readPlayerName(label) {
    var name = readText(label);
    // Deadlock shows "#" or "..." for a name Steam has not loaded.
    return name === "#" || name === "..." ? "" : name;
}
function readSeat(card) {
    var team = closest(card, function (panel) { return panel.id === "TeamFriendly" || panel.id === "TeamEnemy"; });
    var badge = findChild(card, "HeroBadge");
    return {
        name: readPlayerName(findChild(card, "ShowRankBarebonesTopbarPlayerName")),
        side: !team ? "" : team.id === "TeamFriendly" ? "friendly" : "enemy",
        heroId: badge ? badge.heroid : 0
    };
}
function barKey(seat) {
    return seat.heroId + " " + seat.name;
}
function readSummaryTeam(summary, team) {
    var list = findChild(summary, "Team" + team + "Players");
    var players = [];
    var index;
    var entry;
    var user;
    var account;
    var name;
    for (index = 0; list && index < list.GetChildCount(); index += 1) {
        entry = list.GetChild(index);
        user = findChild(entry, "UserName");
        account = user ? canonicalAccount(user.accountid) : "";
        name = user && user.GetChildCount() ? readPlayerName(user.GetChild(0)) : "";
        if (account || name) {
            players.push({account: account, name: name, rank: readBadge(findChild(entry, "RankedBadge"))});
        }
    }
    return players;
}
function showAverage(root, imageId, seats, side, ranks) {
    var accounts = seats.filter(function (seat) {
        return seat.side === side && seat.account;
    }).map(function (seat) {
        return seat.account;
    });
    var full = seats.length === 2 * MATCH_AVERAGE_TEAM && accounts.length === MATCH_AVERAGE_TEAM;
    showTeamAverage(findChild(root, imageId), full ? accounts : [], ranks);
}
function hasAccount(seat) {
    return !!seat.account;
}
function installMatch(root) {
    var lane = missing ? missing(root) : null;
    var hideout = inHideout(root);
    var cards = [];
    var listener = null;
    var summary = null;
    var players = [];
    var ranks = {};
    var proofs = [];
    var published = "[]";
    var timer = null;
    var elapsed = 0;
    var backoff = MATCH_RENEW_FIRST;

    function proofFor(card, seat) {
        var proof = proofs.filter(function (entry) {
            return entry.card === card && entry.heroId === seat.heroId && entry.name === seat.name;
        })[0];
        return proof ? proof.account : "";
    }
    function seats() {
        var list;
        var bars;
        cards = cards.filter(isValid);
        list = cards.map(readSeat);
        bars = list.map(function (seat, index) {
            return {name: seat.name, proven: proofFor(cards[index], seat)};
        });
        matchPlayers(bars, players).forEach(function (account, index) {
            list[index].account = account;
            list[index].rank = ranks[account] || null;
        });
        return list;
    }
    function nameLabel(card) {
        return findByClass(card, "PlayerName")[0];
    }
    // Reads the seat at the click: a card that stays can have a new player by then.
    function bindName(card) {
        var label = nameLabel(card);
        var details = findChild(card, "PlayerDetailsContainer");
        var status = findChild(card, "StatusRow");
        if (label && details && status) {
            // Deadlock lays the hero's box, with its status row, over the name; the hero inside it still takes the mouse.
            details.hittest = false;
            status.hittest = false;
            status.hittestchildren = false;
            label.SetPanelEvent("onactivate", function () {
                var seat = seats()[cards.indexOf(card)];
                if (seat && !inHideout(root)) {
                    openPlayerProfile(seat.account);
                }
            });
        }
    }
    function dropSummary() {
        if (isValid(summary)) {
            summary.DeleteAsync(0);
        }
        summary = null;
    }
    function makeSummary() {
        var panel;
        var backdrop;
        try {
            panel = $.CreatePanel("CitadelHudRankedPlayerSummary", root, "ShowRankBarebonesMatchSummary");
        } catch (error) {
            return;
        }
        panel.visible = false;
        panel.hittest = false;
        backdrop = findChild(panel, "HeroScenePanelBacker");
        if (backdrop) {
            backdrop.DeleteAsync(0);
        }
        summary = panel;
        observe(panel, function () {
            if (summary === panel) {
                look();
            }
        });
    }
    function readSummary() {
        var found = readSummaryTeam(summary, 1).concat(readSummaryTeam(summary, 2));
        // A new summary is empty until the game has filled it.
        if (found.length) {
            players = found;
        }
        found.forEach(function (player) {
            if (player.account && player.rank) {
                ranks[player.account] = player.rank;
            }
        });
    }
    // TeamFriendly is always team 1. Deadlock gives it the class "enemy" and draws it on the right for a player of team 2.
    function showAverages(list) {
        var swapped = hasClass(findChild(root, "TeamFriendly"), "enemy");
        showAverage(root, "ShowRankBarebonesAverageFriendlyImage", list, swapped ? "enemy" : "friendly", ranks);
        showAverage(root, "ShowRankBarebonesAverageEnemyImage", list, swapped ? "friendly" : "enemy", ranks);
    }
    function show(list, searching) {
        var key = JSON.stringify(list);
        cards.forEach(function (card, index) {
            var seat = list[index];
            var spinner = findChild(card, "ShowRankBarebonesTopbarRankSpinner");
            showRank(findChild(card, "ShowRankBarebonesTopbarRankImage"), seat.account, seat.rank, spinner);
            setClass(nameLabel(card), "ShowRankBarebonesTopbarLink", !!seat.account);
            if (!seat.account || seat.rank) {
                setShown(spinner, !seat.account && searching);
            }
        });
        showAverages(list);
        if (key !== published) {
            published = key;
            if (listener) {
                listener();
            }
        }
    }
    function cancel() {
        if (timer !== null) {
            $.CancelScheduled(timer);
            timer = null;
        }
    }
    function later(seconds, callback) {
        cancel();
        timer = $.Schedule(seconds, function () {
            timer = null;
            callback();
        });
    }
    function retry() {
        var wait = Math.min(backoff, elapsed < MATCH_EARLY_SECONDS ? MATCH_EARLY_WAIT : MATCH_RENEW_LAST);
        if (elapsed < MATCH_SPINNER_SECONDS) {
            wait = Math.min(wait, MATCH_SPINNER_SECONDS - elapsed);
        }
        later(wait, function () {
            elapsed += wait;
            backoff *= 2;
            // A summary never updates a name it has shown as "...", but a new one has every name loaded since.
            if (!players.every(function (player) { return !!player.name; })) {
                dropSummary();
            }
            look();
        });
    }
    function look() {
        var list;
        var open;
        if (inHideout(root) || !cards.some(isValid)) {
            return;
        }
        if (!isValid(summary) && elapsed < MATCH_SECONDS && !seats().every(hasAccount)) {
            makeSummary();
        }
        readSummary();
        list = seats();
        list.forEach(function (seat, index) {
            cards[index].__showrankBar = barKey(seat);
        });
        open = !list.every(hasAccount);
        show(list, open && Math.round(elapsed * 10) < MATCH_SPINNER_SECONDS * 10);
        if (!open || elapsed >= MATCH_SECONDS) {
            cancel();
            dropSummary();
        } else if (timer === null) {
            retry();
        }
    }
    function restart() {
        elapsed = 0;
        backoff = MATCH_RENEW_FIRST;
        dropSummary();
        later(SETTLE_DELAY, look);
    }
    function forget() {
        cancel();
        dropSummary();
        players = [];
        ranks = {};
        proofs = [];
        show(seats(), false);
        if (lane) {
            lane.reset();
        }
    }
    function prove(heroId, account) {
        var list = seats();
        var index = -1;
        var matches = 0;
        list.forEach(function (seat, position) {
            if (seat.heroId === heroId) {
                index = position;
                matches += 1;
            }
        });
        if (matches !== 1 || !list[index].name || !players.some(function (player) {
            return player.account === account && player.name === list[index].name;
        }) || list.some(function (seat, position) {
            return position !== index && seat.account === account;
        })) {
            return false;
        }
        proofs = proofs.filter(function (proof) {
            return proof.card !== cards[index];
        });
        proofs.push({card: cards[index], heroId: heroId, name: list[index].name, account: account});
        look();
        return true;
    }

    // The sensor's style depends on connectedToHideout, so it reports entering and leaving.
    sense(findChild(root, "ShowRankBarebonesMatchSensor"), function () {
        if (inHideout(root) !== hideout) {
            hideout = !hideout;
            forget();
            if (!hideout) {
                restart();
            }
        }
    });
    // The left score changes its team class when the player swaps teams. A panel made inside a team panel would not get our CSS.
    if (findChild(root, "TeamScoreFriendly")) {
        sense($.CreatePanel("Panel", findChild(root, "TeamScoreFriendly"), "ShowRankBarebonesTeamSensor"), function () {
            after(SETTLE_DELAY, function () {
                if (isValid(root)) {
                    showAverages(seats());
                }
            });
        });
    }
    root.ShowRankBarebonesCardAdded = function (card) {
        if (cards.length && !cards.some(isValid)) {
            forget();
        }
        if (cards.indexOf(card) < 0) {
            cards.push(card);
            bindName(card);
            // A card that stays gets no announcement. Its hero image loads again for a new hero, with the new name already set.
            try {
                $.RegisterEventHandler("ImageLoaded", findChild(card, "HeroImage"), function () {
                    if (barKey(readSeat(card)) !== card.__showrankBar) {
                        restart();
                    }
                });
            } catch (ignore) {
                // Without its hero image a card only misses the signal that it was reused.
            }
        }
        if (lane) {
            lane.cardAdded(card);
        }
        restart();
    };
    windowRoot(root).ShowRankBarebonesMatch = {
        rankOf: function (account) {
            return ranks[account] || null;
        },
        players: seats,
        prove: prove,
        changed: function (callback) {
            listener = callback;
        }
    };
}

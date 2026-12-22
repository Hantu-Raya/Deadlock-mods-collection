var ESCAPE_ANSWER_DELAYS = [0.05, 0.15, 0.3, 0.6];

function rowHero(row) {
    var badge = findChild(row, "HeroBadge");
    return badge && badge.heroid > 0 ? badge.heroid : 0;
}
function escapeRows(root, players) {
    var panels = findByClass(findChild(root, "PlayersList"), "ShowRankBarebonesPlayerRow");
    return panels.map(function (panel) {
        var hero = rowHero(panel);
        var owners = players.filter(function (player) {
            return player.heroId === hero;
        });
        return {panel: panel, heroId: hero, player: hero && owners.length === 1 ? owners[0] : null};
    });
}
function dismissPlayerMenu() {
    dispatch("DismissAllContextMenus");
    dispatch("DropInputFocus");
}
function cardAccount(card) {
    return canonicalAccount(readText(findChild(card, "ShowRankBarebonesAccount")));
}
function installEscape(root) {
    var session = null;
    var subscribed = null;
    var unanswered = {};
    var wake = observe(findChild(root, "PlayersList"), look);

    function match() {
        return windowRoot(root).ShowRankBarebonesMatch;
    }
    function menuOpen() {
        return hasClass(closest(root, function (panel) {
            return panel.paneltype === "CitadelHud";
        }), "ShowEscapeMenu");
    }
    // Hover cards are tooltips; only an activated row or player name opens a player menu.
    function profileCards() {
        return findByClass(windowRoot(root), "ShowRankBarebonesProfileCard").filter(function (card) {
            return closest(card, function (panel) {
                return panel.paneltype === "CitadelContextMenuPlayer";
            });
        });
    }
    function endProbe() {
        session.probe = null;
        dismissPlayerMenu();
    }
    function stop() {
        if (session && session.probe) {
            endProbe();
        }
        session = null;
    }
    function proveAnswer(probe) {
        return profileCards().some(function (card) {
            var account = cardAccount(card);
            return account !== "" && account !== card.__showrankBefore && match().prove(probe.heroId, account);
        });
    }
    function check(probe, step) {
        if (!session || session.probe !== probe) {
            return;
        }
        if (inHideout(root)) {
            endProbe();
            return;
        }
        if (proveAnswer(probe)) {
            endProbe();
            delete unanswered[probe.name];
            wake();
            return;
        }
        if (step < ESCAPE_ANSWER_DELAYS.length) {
            after(ESCAPE_ANSWER_DELAYS[step], function () {
                check(probe, step + 1);
            });
            return;
        }
        // A late card would be taken for the next row's answer, so the pass ends here.
        endProbe();
        session.stopped = true;
    }
    function probeNext(rows, players) {
        var open = rows.filter(function (row) {
            var player = row.player;
            var waiting = player && unanswered[player.name];
            // A late card for an unanswered row would also prove another row of the same name.
            return player && !player.account && player.name && !session.tried[row.heroId + " " + player.name] &&
                !players.some(function (other) {
                    return other.heroId === waiting && other.heroId !== row.heroId && other.name === player.name &&
                        !other.account;
                });
        }).map(function (row) {
            return {row: row.panel, heroId: row.heroId, name: row.player.name};
        });
        // Bot rows never answer; they must not keep the others waiting at the next opening.
        var probe = open.filter(function (candidate) {
            return unanswered[candidate.name] !== candidate.heroId;
        })[0] || open[0];
        if (!probe) {
            return;
        }
        session.probe = probe;
        session.tried[probe.heroId + " " + probe.name] = true;
        unanswered[probe.name] = probe.heroId;
        dismissPlayerMenu();
        profileCards().forEach(function (card) {
            card.__showrankBefore = cardAccount(card);
        });
        dispatch("Activated", findChild(probe.row, "MainContents"), "mouse");
        after(ESCAPE_ANSWER_DELAYS[0], function () {
            check(probe, 1);
        });
    }
    function look() {
        var players;
        var rows;
        if (!session) {
            return;
        }
        if (match() && match() !== subscribed) {
            subscribed = match();
            subscribed.changed(function () {
                if (session) {
                    wake();
                }
            });
        }
        players = match() ? match().players() : [];
        rows = escapeRows(root, players);
        rows.forEach(function (row) {
            var player = row.player;
            showRank(findChild(row.panel, "ShowRankBarebonesPlayerListRankImage"), player ? player.account : "",
                player ? player.rank : null, null);
        });
        updateParty(root, players);
        if (inHideout(root)) {
            return;
        }
        if (!session.tabbed) {
            session.tabbed = true;
            dispatch("Activated", findChild(root, "PlayersTab"));
            // The rows of a tab just shown can be activated only a frame later.
            wake();
            return;
        }
        if (!session.probe && !session.stopped) {
            probeNext(rows, players);
        }
    }

    function sync() {
        if (!menuOpen()) {
            stop();
            return;
        }
        if (!session) {
            session = {tried: {}, probe: null, stopped: false, tabbed: false};
            retryFailedParty();
        }
        look();
    }

    sense(findChild(root, "ShowRankBarebonesEscapeSensor"), sync);
    $.ShowRankBarebonesEscapeOpen = sync;
}

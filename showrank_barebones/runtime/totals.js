var TOTALS_LIMITS = {title: 2048, seconds: 25};
var TOTALS_COLUMNS = 9;
var TOTALS_ALL = "all";
var TOTALS_STATS = [
    {id: "GamesPlayedContainer", column: 0},
    {id: "GamesWonContainer", column: 1},
    {id: "LastHitsContainer", column: 4},
    {id: "DeniesContainer", column: 5},
    {block: "Kills", column: 2},
    {block: "Assists", column: 3},
    {block: "Networth", column: 6},
    {block: "PlayerDmg", column: 7},
    {block: "ObjectiveDmg", column: 8},
    {block: "Healing", column: -1}
];
// Stock sizes: .heroRow is 48px high, and "All Heroes" above them has a 4px margin.
var TOTALS_ROW_HEIGHT = 48;
var TOTALS_ROWS_TOP = 52;

// "atlas.a.6.24": a hero class and nine base 36 numbers per row. One malformed row rejects the whole list.
function parseHeroTotals(text) {
    var heroes = Object.create(null);
    var sum = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    var rows = typeof text === "string" && text ? text.split(",") : [];
    var valid = rows.every(function (row) {
        var parts = row.split(".");
        var hero = parts.shift();
        if (parts.length !== TOTALS_COLUMNS || !/^[a-z][a-z0-9_]*$/.test(hero) || hero === TOTALS_ALL ||
            !parts.every(function (part) {
                return /^[0-9a-z]{1,9}$/.test(part);
            })) {
            return false;
        }
        heroes[hero] = parts.map(function (part, column) {
            var value = parseInt(part, 36);
            sum[column] += value;
            return value;
        });
        return true;
    });
    heroes[TOTALS_ALL] = sum;
    return rows.length && valid ? heroes : null;
}

function formatTotal(value) {
    return String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, ",");
}

// Deadlock names a hero's list row only by its class.
function findHeroRows(list, heroes) {
    var names = heroes ? Object.keys(heroes) : [];
    return findByClass(list, "heroRow").map(function (panel, place) {
        var all = hasClass(panel, "AllHeroesRow");
        var hero = all ? heroes && TOTALS_ALL : names.filter(function (name) {
            return hasClass(panel, "hero_" + name);
        })[0];
        return {panel: panel, place: place, all: all, hero: hero || "", games: hero ? heroes[hero][0] : 0};
    });
}

function showHeroBars(rows) {
    var most = Math.max.apply(null, [1].concat(rows.map(function (row) {
        return row.all ? 0 : row.games;
    })));
    rows.forEach(function (row) {
        var counted = !row.all && !!row.hero;
        if (counted) {
            findChild(row.panel, "ShowRankBarebonesHeroBar").style.width = Math.max(1, Math.round(row.games / most * 100)) + "%";
        }
        setClass(row.panel, "ShowRankBarebonesHeroCounted", counted);
    });
}

// Deadlock rewrites the rows by position when a hero is chosen, so they are moved by style.position, not reordered.
// A transform or a margin does not work: a click then scrolls to the old place.
function sortHeroRows(list, rows) {
    var sorted = rows.filter(function (row) {
        return !row.all;
    }).sort(function (a, b) {
        return b.games - a.games || a.place - b.place;
    });
    sorted.forEach(function (row, index) {
        row.panel.style.position = "0px " + (TOTALS_ROWS_TOP + index * TOTALS_ROW_HEIGHT) + "px 0px";
    });
    list.style.height = TOTALS_ROWS_TOP + sorted.length * TOTALS_ROW_HEIGHT + "px";
    setClass(list, "ShowRankBarebonesHeroesSorted", true);
}

function unsortHeroRows(list) {
    if (hasClass(list, "ShowRankBarebonesHeroesSorted")) {
        list.style.height = "fit-children";
        setClass(list, "ShowRankBarebonesHeroesSorted", false);
    }
}

// The stats title names the chosen hero with the same text as its list row.
function chosenHero(title, rows) {
    var section = readText(findByClass(title, "statSectionName")[0]);
    var chosen = rows.filter(function (row) {
        return section && row.hero && readText(findByClass(row.panel, "heroRowName")[0]) === section;
    })[0];
    return chosen ? chosen.hero : "";
}

function createTotals(root, look) {
    var list = findChild(root, "HeroList");
    var title = findChild(root, "StatsTitle");
    var left = findChild(root, "StatsLeft");
    var right = findChild(root, "StatsRight");
    var note = findChild(root, "ShowRankBarebonesTotalsNote");
    var account = "";
    var state = "";
    var heroes = null;
    var healing = Object.create(null);
    var asking = "";
    var bridge = createBridge(findChild(root, "ShowRankBarebonesTotalsChart"), "DLHEROT1:", "hero-totals.html", TOTALS_LIMITS, function (payload) {
        var kind = payload ? payload["kind"] : "error";
        var value;
        if (kind === "progress") {
            return;
        }
        if (asking) {
            value = kind === "ready" && payload["hero"] === asking ? payload["healing"] : null;
            healing[asking] = typeof value === "number" && isFinite(value) && value >= 0 ? value : null;
            asking = "";
        } else if (state === "loading") {
            heroes = kind === "ready" ? parseHeroTotals(payload["heroes"]) : null;
            state = heroes ? "ready" : "none";
        }
        look();
    });

    function showTotals(hero) {
        TOTALS_STATS.forEach(function (stat) {
            var panel = stat.id ? findChild(left, stat.id) : findByClass(right, stat.block)[0];
            var value;
            if (hero) {
                value = stat.column < 0 ? healing[hero] : heroes[hero][stat.column];
                setText(findChild(panel, "ShowRankBarebonesTotal"),
                    typeof value === "number" ? formatTotal(value) : value === null ? "-" : "...");
            }
            setClass(panel, "ShowRankBarebonesTotalFilled", !!hero);
        });
        // Commends are not in the public records, so the stock 0 says nothing here.
        setClass(findChild(left, "CommendsContainer"), "ShowRankBarebonesTotalUnknown", !!hero);
        setText(note, hero ? "From public match records. Some older matches are missing." : "");
    }

    function update(page) {
        var empty = page.statsState === "empty";
        var shown;
        var rows;
        var hero;
        if (page.account !== account) {
            account = page.account;
            state = "";
            heroes = null;
            healing = Object.create(null);
            asking = "";
            bridge.close();
        }
        if (account && !state && empty && page.historyState !== "loading") {
            state = "loading";
            bridge.open("&account_id=" + account);
        }
        // Stock numbers are never replaced: Deadlock counts matches the public records miss.
        shown = empty ? heroes : null;
        rows = findHeroRows(list, shown);
        showHeroBars(rows);
        if (shown) {
            sortHeroRows(list, rows);
        } else {
            unsortHeroRows(list);
        }
        hero = chosenHero(title, rows);
        showTotals(hero);
        if (hero && healing[hero] === undefined && asking !== hero) {
            asking = hero;
            bridge.open("&account_id=" + account + "&hero=" + hero);
        }
        return state === "ready" ? "filled" : state === "none" ? "none" : "waiting";
    }

    return {update: update};
}

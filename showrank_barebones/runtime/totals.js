const TOTALS_LIMITS = {title: 2048, seconds: 25};
const TOTALS_COLUMNS = 9;
const TOTALS_ALL = "all";
const TOTALS_STATS = [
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
const TOTALS_ROW_HEIGHT = 48;
const TOTALS_ROWS_TOP = 52;

// "atlas.a.6.24": a hero class and nine base 36 numbers per row. One malformed or repeated row rejects the whole list.
function parseHeroTotals(text) {
    const heroes = Object.create(null);
    const sum = Array(TOTALS_COLUMNS).fill(0);
    const rows = typeof text === "string" && text ? text.split(",") : [];
    for (const row of rows) {
        const [hero, ...parts] = row.split(".");
        if (parts.length !== TOTALS_COLUMNS || !/^[a-z][a-z0-9_]*$/.test(hero) || hero === TOTALS_ALL || heroes[hero] ||
            !parts.every((part) => /^[0-9a-z]{1,9}$/.test(part))) return null;
        heroes[hero] = parts.map((part) => parseInt(part, 36));
        heroes[hero].forEach((value, column) => { sum[column] += value; });
    }
    heroes[TOTALS_ALL] = sum;
    return rows.length ? heroes : null;
}
const formatTotal = (value) => String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, ",");
function totalText(value) {
    if (typeof value === "number") return formatTotal(value);
    return value === null ? "-" : "...";
}
// Deadlock names a hero's list row only by its class.
function rowHeroName(panel, heroes) {
    const known = panel.__showrankHero;
    if (known && heroes[known] && hasClass(panel, "hero_" + known)) return known;
    return panel.__showrankHero = Object.keys(heroes).find((name) => hasClass(panel, "hero_" + name)) || "";
}
function findHeroRows(list, heroes) {
    return findByClass(list, "heroRow").map((panel, place) => {
        const all = hasClass(panel, "AllHeroesRow");
        let hero = "";
        if (heroes) hero = all ? TOTALS_ALL : rowHeroName(panel, heroes);
        return {panel, place, all, hero, games: hero ? heroes[hero][0] : 0};
    });
}
function showHeroBars(rows) {
    const most = Math.max(1, ...rows.map((row) => row.all ? 0 : row.games));
    rows.forEach((row) => {
        const counted = !row.all && !!row.hero;
        const width = Math.max(1, Math.round(row.games / most * 100));
        if (counted) setStyle(findChild(row.panel, "ShowRankBarebonesHeroBar"), "width", width + "%");
        setClass(row.panel, "ShowRankBarebonesHeroCounted", counted);
    });
}
function sortHeroRows(list, rows) {
    const sorted = rows.filter((row) => !row.all).sort((a, b) => b.games - a.games || a.place - b.place);
    // Deadlock puts the rows back in its own order, so setStyle, which skips a value it wrote before, does not work here.
    sorted.forEach((row, index) => { row.panel.style.position = `0px ${TOTALS_ROWS_TOP + index * TOTALS_ROW_HEIGHT}px 0px`; });
    setStyle(list, "height", TOTALS_ROWS_TOP + sorted.length * TOTALS_ROW_HEIGHT + "px");
    setClass(list, "ShowRankBarebonesHeroesSorted", true);
}
function unsortHeroRows(list) {
    if (!hasClass(list, "ShowRankBarebonesHeroesSorted")) return;
    setStyle(list, "height", "fit-children");
    setClass(list, "ShowRankBarebonesHeroesSorted", false);
}
function chosenHero(title, rows) {
    const section = readText(firstByClass(title, "statSectionName"));
    const chosen = section && rows.find((row) => row.hero && readText(firstByClass(row.panel, "heroRowName")) === section);
    return chosen ? chosen.hero : "";
}
function createTotals(root, look) {
    const list = findChild(root, "HeroList");
    const title = findChild(root, "StatsTitle");
    const left = findChild(root, "StatsLeft");
    const right = findChild(root, "StatsRight");
    const note = findChild(root, "ShowRankBarebonesTotalsNote");
    let account = "";
    let state = "";
    /** @type {Record<string, number[]> | null} */
    let heroes = null;
    let healing = Object.create(null);
    let asking = "";
    let painted = false;
    const bridge = createBridge(findChild(root, "ShowRankBarebonesTotalsChart"), "DLHEROT1:", "hero-totals.html", TOTALS_LIMITS, (payload) => {
        const kind = payload ? payload["kind"] : "error";
        if (kind === "progress") return;
        if (asking) {
            const value = kind === "ready" && payload["hero"] === asking ? payload["healing"] : null;
            healing[asking] = Number.isFinite(value) && value >= 0 ? value : null;
            asking = "";
        } else if (state === "loading") {
            heroes = kind === "ready" ? parseHeroTotals(payload["heroes"]) : null;
            state = heroes ? "ready" : "none";
        }
        look();
    });

    function showTotals(hero) {
        TOTALS_STATS.forEach((stat) => {
            const panel = stat.id ? findChild(left, stat.id) : firstByClass(right, stat.block);
            if (hero && heroes) {
                const value = stat.column < 0 ? healing[hero] : heroes[hero][stat.column];
                setText(findChild(panel, "ShowRankBarebonesTotal"), totalText(value));
            }
            setClass(panel, "ShowRankBarebonesTotalFilled", !!hero);
        });
        // Commends are not in the public records, so the stock 0 says nothing here.
        setClass(findChild(left, "CommendsContainer"), "ShowRankBarebonesTotalUnknown", !!hero);
        setText(note, hero ? "From public match records. Some older matches are missing." : "");
    }
    function paint(shown) {
        const rows = findHeroRows(list, shown);
        showHeroBars(rows);
        if (shown) sortHeroRows(list, rows);
        else unsortHeroRows(list);
        const hero = chosenHero(title, rows);
        showTotals(hero);
        if (!bridge || !hero || healing[hero] !== undefined || asking === hero) return;
        asking = hero;
        bridge.open(`&account_id=${account}&hero=${hero}`);
    }
    function update(page) {
        const empty = page.statsState === "empty";
        if (page.account !== account) {
            account = page.account;
            state = "";
            heroes = null;
            healing = Object.create(null);
            asking = "";
            bridge?.close();
        }
        if (account && !state && empty && page.historyState !== "loading") {
            state = bridge ? "loading" : "none";
            bridge?.open("&account_id=" + account);
        }
        const shown = empty ? heroes : null;
        if (shown || painted) paint(shown);
        painted = !!shown;
        if (state === "ready") return "filled";
        return state === "none" ? "none" : "waiting";
    }

    return {update};
}

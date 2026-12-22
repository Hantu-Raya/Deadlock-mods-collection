function withName(entries, name) {
    return entries.filter(function (entry) {
        return entry.name === name;
    });
}
function matchPlayers(bars, players) {
    var proven = bars.map(function (bar) {
        return bar.proven;
    });
    var open = bars.filter(function (bar) {
        return !bar.proven;
    });
    var others = players.filter(function (player) {
        return proven.indexOf(player.account) < 0;
    });
    return bars.map(function (bar) {
        var same = !bar.proven && bar.name ? withName(others, bar.name) : [];
        return bar.proven || (same.length === 1 && withName(open, bar.name).length === 1 ? same[0].account : "");
    });
}

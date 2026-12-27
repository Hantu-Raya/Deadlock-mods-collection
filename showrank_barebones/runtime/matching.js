const withName = (entries, name) => entries.filter((entry) => entry.name === name);
function matchPlayers(bars, players) {
    const proven = bars.map((bar) => bar.proven);
    const open = bars.filter((bar) => !bar.proven);
    const others = players.filter((player) => !proven.includes(player.account));
    return bars.map((bar) => {
        const same = !bar.proven && bar.name ? withName(others, bar.name) : [];
        return bar.proven || (same.length === 1 && withName(open, bar.name).length === 1 ? same[0].account : "");
    });
}

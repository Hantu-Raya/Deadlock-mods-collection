const MATCH_SIZE = 12;

const asWritten = (name) => name;
const inLowerCase = (name) => name.toLowerCase();
const withName = (entries, name, form) => entries.filter((entry) => form(entry.name) === form(name));
function matchPlayers(bars, players) {
    const proven = bars.map((bar) => bar.proven);
    const open = bars.filter((bar) => !bar.proven);
    const others = players.filter((player) => !proven.includes(player.account));
    const complete = [bars, players].every((list) => list.length === MATCH_SIZE && list.every((entry) => entry.name));
    function accountFor(name, form) {
        const same = withName(others, name, form);
        return same.length === 1 && withName(open, name, form).length === 1 ? same[0].account : "";
    }
    return bars.map((bar) => bar.proven || bar.name && accountFor(bar.name, asWritten) || complete && accountFor(bar.name, inLowerCase) || "");
}

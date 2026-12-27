const RANK_API_URL = "https://api.deadlock-api.com/v1/players";
const RANK_LOAD_SECONDS = 5;
// Deadlock's own margins (top, left) put the numeral of ranks 9 to 11 off their diamond, and a reused badge keeps them.
const NUMERAL_MARGINS = {2: [62, -2], 7: [42, -2], 9: [46, 5], 10: [35, 6], 11: [16, -6]};

function readBadge(badge) {
    if (!isValid(badge)) return null;
    const rank = Number(badge.rank);
    const subRank = Number(badge.subRank);
    return rank >= 1 && rank <= 11 && subRank >= 1 && subRank <= 6 ? {rank, subRank} : null;
}
function paintBadge(badge, rank) {
    const painted = `${rank.rank}.${rank.subRank}`;
    if (badge.__showrankPainted === painted) return;
    badge.rank = rank.rank;
    badge.subRank = rank.subRank;
    const labels = findByClass(badge, "Subrank");
    if (labels.length !== 1) return;
    const [top, left] = NUMERAL_MARGINS[rank.rank] || [68, -2];
    labels[0].style.margin = `${top}px 0px 0px ${left}px`;
    badge.__showrankPainted = painted;
}
function endRankLoad(image) {
    const load = image.__showrankLoad;
    if (!load) return;
    image.__showrankLoad = null;
    setShown(load.spinner, false);
}
function startRankLoad(image, spinner) {
    const load = {spinner};
    if (!image.__showrankListening) {
        image.__showrankListening = true;
        const finish = () => isValid(image) && endRankLoad(image);
        $.RegisterEventHandler("ImageLoaded", image, finish);
        $.RegisterEventHandler("ImageFailedLoad", image, finish);
    }
    image.__showrankLoad = load;
    setShown(spinner, true);
    after(RANK_LOAD_SECONDS, () => isValid(image) && image.__showrankLoad === load && endRankLoad(image));
}
function setRankUrl(image, url, spinner) {
    if ((image.__showrankUrl || "") === url) return;
    endRankLoad(image);
    // An image keeps its old picture until the next one has downloaded.
    if (image.__showrankUrl) image.SetImage("");
    image.__showrankUrl = url;
    if (!url) return;
    if (spinner) startRankLoad(image, spinner);
    image.SetImage(url);
}
function presentRank(image, rank, url, spinner) {
    const box = findChild(image.GetParent(), image.id + "Badge");
    const badged = !!(rank && box);
    if (badged) paintBadge(box.GetChild(0), rank);
    setRankUrl(image, badged ? "" : url, spinner);
    setShown(box, badged);
    setShown(image, !badged && !!url);
}
function showRank(image, account, rank, spinner) {
    const url = account ? `${RANK_API_URL}/${account}/rank/image?format=webp` : "";
    if (isValid(image)) presentRank(image, account ? rank : null, url, spinner);
}
function averageRank(accounts, ranks) {
    const known = accounts.map((account) => ranks[account]);
    if (!known.length || !known.every(Boolean)) return null;
    const average = Math.round(known.reduce((sum, rank) => sum + rank.rank * 6 + rank.subRank - 1, 0) / known.length);
    return {rank: Math.floor(average / 6), subRank: average % 6 + 1};
}
function showTeamAverage(image, accounts, ranks) {
    const url = accounts.length ? `${RANK_API_URL}/rank/image?account_ids=${accounts.join(",")}&format=webp` : "";
    if (isValid(image)) presentRank(image, averageRank(accounts, ranks), url, null);
}

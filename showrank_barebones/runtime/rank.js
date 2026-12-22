var RANK_API_URL = "https://api.deadlock-api.com/v1/players";
var RANK_LOAD_SECONDS = 5;
// Deadlock's own margins (top, left) put the numeral of ranks 9 to 11 off their diamond, and a reused badge keeps them.
var NUMERAL_MARGINS = {2: [62, -2], 7: [42, -2], 9: [46, 5], 10: [35, 6], 11: [16, -6]};

function readBadge(badge) {
    var rank = isValid(badge) ? Number(badge.rank) : 0;
    var subRank = isValid(badge) ? Number(badge.subRank) : 0;
    return rank >= 1 && rank <= 11 && subRank >= 1 && subRank <= 6 ? {rank: rank, subRank: subRank} : null;
}
function paintBadge(badge, rank) {
    var labels;
    var margin = NUMERAL_MARGINS[rank.rank] || [68, -2];
    var painted = rank.rank + "." + rank.subRank;
    if (badge.__showrankPainted === painted) {
        return;
    }
    badge.rank = rank.rank;
    badge.subRank = rank.subRank;
    labels = findByClass(badge, "Subrank");
    if (labels.length === 1) {
        labels[0].style.margin = margin[0] + "px 0px 0px " + margin[1] + "px";
        badge.__showrankPainted = painted;
    }
}
function endRankLoad(image) {
    var load = image.__showrankLoad;
    if (load) {
        image.__showrankLoad = null;
        setShown(load.spinner, false);
    }
}
function startRankLoad(image, spinner) {
    var load = {spinner: spinner};
    function finish() {
        if (isValid(image)) {
            endRankLoad(image);
        }
    }
    if (!image.__showrankListening) {
        image.__showrankListening = true;
        $.RegisterEventHandler("ImageLoaded", image, finish);
        $.RegisterEventHandler("ImageFailedLoad", image, finish);
    }
    image.__showrankLoad = load;
    setShown(spinner, true);
    after(RANK_LOAD_SECONDS, function () {
        if (isValid(image) && image.__showrankLoad === load) {
            endRankLoad(image);
        }
    });
}
function setRankUrl(image, url, spinner) {
    if ((image.__showrankUrl || "") === url) {
        return;
    }
    endRankLoad(image);
    // An image keeps its old picture until the next one has downloaded.
    if (image.__showrankUrl) {
        image.SetImage("");
    }
    image.__showrankUrl = url;
    if (url) {
        if (spinner) {
            startRankLoad(image, spinner);
        }
        image.SetImage(url);
    }
}
function presentRank(image, rank, url, spinner) {
    var box = findChild(image.GetParent(), image.id + "Badge");
    var badged = !!(rank && box);
    if (badged) {
        paintBadge(box.GetChild(0), rank);
    }
    setRankUrl(image, badged ? "" : url, spinner);
    setShown(box, badged);
    setShown(image, !badged && !!url);
}
function showRank(image, account, rank, spinner) {
    var url = account ? RANK_API_URL + "/" + account + "/rank/image?format=webp" : "";
    if (isValid(image)) {
        presentRank(image, account ? rank : null, url, spinner);
    }
}
function averageRank(accounts, ranks) {
    var sum = 0;
    var index;
    var rank;
    for (index = 0; index < accounts.length; index += 1) {
        rank = ranks[accounts[index]];
        if (!rank) {
            return null;
        }
        sum += rank.rank * 6 + rank.subRank - 1;
    }
    if (!accounts.length) {
        return null;
    }
    sum = Math.round(sum / accounts.length);
    return {rank: Math.floor(sum / 6), subRank: sum % 6 + 1};
}
function showTeamAverage(image, accounts, ranks) {
    var url = accounts.length ? RANK_API_URL + "/rank/image?account_ids=" + accounts.join(",") + "&format=webp" : "";
    if (isValid(image)) {
        presentRank(image, averageRank(accounts, ranks), url, null);
    }
}

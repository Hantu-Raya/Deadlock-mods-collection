const BRIDGE_SITE = "https://hantu-raya.github.io/deadlock-stats-bridge/";
const BRIDGE_RETRY_MS = 60000;
let bridgeRequests = 0;

function bridgeEventText(args) {
    const value = args[args.length > 1 ? 1 : 0];
    return typeof value === "string" ? value : "";
}
const loadBridgeUrl = (panel, url) => attempt(() => panel.SetURL(url));
function createBridge(panel, prefix, page, limits, answer) {
    if (!isValid(panel)) return null;
    const address = `${BRIDGE_SITE}${page}?`;
    let request = "";
    let heard = "";
    let waiting = false;

    function close() {
        if (request) {
            request = "";
            waiting = false;
            loadBridgeUrl(panel, "about:blank");
        }
        if (isValid(panel)) panel.hittest = false;
    }
    function receive(title) {
        if (!request || !title || title === heard || title.length > limits.title || !title.startsWith(prefix)) return;
        const payload = attempt(() => JSON.parse(title.substring(prefix.length)));
        if (!payload || payload["v"] !== 1 || payload["request"] !== request) return;
        if (payload["kind"] === "progress" && !waiting) return;
        waiting = payload["kind"] === "progress";
        heard = title;
        answer(payload);
    }
    function open(query) {
        bridgeRequests += 1;
        const sent = request = `b${bridgeRequests.toString(36)}x${Math.floor(Math.random() * 2147483647).toString(36)}`;
        heard = "";
        waiting = true;
        loadBridgeUrl(panel, `${address}protocol=1&request=${sent}${query}`);
        after(limits.seconds, () => {
            if (request !== sent || !waiting || !isValid(panel)) return;
            close();
            answer(null);
        });
    }

    panel.hittest = false;
    $.RegisterEventHandler("HTMLTitle", panel, (...args) => receive(bridgeEventText(args)));
    $.RegisterEventHandler("HTMLURLChanged", panel, (...args) => {
        const url = bridgeEventText(args);
        const hash = url.indexOf("#");
        if (url.startsWith(address) && hash >= 0) receive(attempt(() => decodeURIComponent(url.substring(hash + 1))));
    });
    return {open, close};
}

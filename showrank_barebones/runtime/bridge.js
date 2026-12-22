var BRIDGE_SITE = "https://hantu-raya.github.io/deadlock-stats-bridge/";
var bridgeRequests = 0;

function bridgeEventText(args) {
    var value = args.length > 1 ? args[1] : args[0];
    return typeof value === "string" ? value : "";
}
function loadBridgeUrl(panel, url) {
    try {
        panel.SetURL(url);
    } catch (ignore) {
        // SetURL can throw; the request then ends by its time limit.
    }
}
function createBridge(panel, prefix, page, limits, answer) {
    var address = BRIDGE_SITE + page + "?";
    var request = "";
    var heard = "";
    var waiting = false;

    if (!isValid(panel)) {
        return null;
    }

    function close() {
        if (request) {
            request = "";
            waiting = false;
            loadBridgeUrl(panel, "about:blank");
        }
        if (isValid(panel)) {
            panel.hittest = false;
        }
    }
    // A bridge page answers in its title or URL hash: prefix, then JSON with its protocol v and our request.
    function receive(title) {
        var payload;
        if (!request || title === heard || title.length > limits.title || title.indexOf(prefix) !== 0) {
            return;
        }
        try {
            payload = JSON.parse(title.substring(prefix.length));
        } catch (ignore) {
            return;
        }
        if (!payload || payload["v"] !== 1 || payload["request"] !== request) {
            return;
        }
        if (payload["kind"] !== "progress") {
            waiting = false;
        } else if (!waiting) {
            return;
        }
        heard = title;
        answer(payload);
    }
    function open(query) {
        var sent;
        bridgeRequests += 1;
        sent = request = "b" + bridgeRequests.toString(36) + "x" + Math.floor(Math.random() * 2147483647).toString(36);
        heard = "";
        waiting = true;
        loadBridgeUrl(panel, address + "protocol=1&request=" + sent + query);
        after(limits.seconds, function () {
            if (request === sent && waiting && isValid(panel)) {
                close();
                answer(null);
            }
        });
    }

    panel.hittest = false;
    $.RegisterEventHandler("HTMLTitle", panel, function () {
        receive(bridgeEventText(arguments));
    });
    $.RegisterEventHandler("HTMLURLChanged", panel, function () {
        var url = bridgeEventText(arguments);
        var hash = url.indexOf("#");
        var title;
        if (url.indexOf(address) !== 0 || hash < 0) {
            return;
        }
        try {
            title = decodeURIComponent(url.substring(hash + 1));
        } catch (ignore) {
            return;
        }
        receive(title);
    });
    return {
        open: open,
        close: close
    };
}

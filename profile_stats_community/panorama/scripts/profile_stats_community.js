(function () {
    "use strict";
    /* VIEWED_PROFILE_IDENTITY_POLICY: scripts/viewed-profile-identity-policy.js */

    var BRIDGE_URL = "https://hantu-raya.github.io/deadlock-stats-bridge/bridge.html";
    var SUPPORTER_TICKER_URL = "https://hantu-raya.github.io/hp-colors-preset-builder/supporters-strip/";
    var STATLOCKER_PROFILE_URL_PREFIX = "https://statlocker.gg/profile/";
    var STATLOCKER_PROFILE_URL_SUFFIX = "/matches";
    var RANK_IMAGE_URL_PREFIX = "https://api.deadlock-api.com/v1/players/";
    var RANK_IMAGE_URL_SUFFIX = "/rank/image?format=webp";
    var BRIDGE_TITLE_PREFIX = "DLSTATS2:";
    var BRIDGE_TITLE_MAX_LENGTH = 2048;
    var BRIDGE_URL_MAX_LENGTH = 4096;
    var MATCH_COUNT_ID_PREFIX = "ProfileStatsCommunityMatchCount";
    var CACHE_TTL_MS = 10 * 60 * 1000;
    var LOOK_DELAY_SECONDS = 0.05;
    var BRIDGE_ASSIGN_DELAY_SECONDS = 0.25;
    var REQUEST_TIMEOUT_SECONDS = 25;
    var MAX_GENERATED_LENGTH = 64;
    var MAX_ERROR_MESSAGE_LENGTH = 160;
    var MAX_PLAYER_NAME_LENGTH = 64;
    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    var GROUPS = [
        ["performance", ["kda", "kills_plus_assists", "player_damage_per_health"]],
        ["scoreboard", ["average_kills", "average_deaths", "average_assists"]],
        ["accuracy_kd", ["accuracy", "critical_hit_rate", "kd"]],
        ["damage", ["player_damage_per_minute", "damage_taken_per_minute", "objective_damage_per_minute"]],
        ["economy", ["net_worth_per_minute", "average_last_hits", "average_denies"]],
        ["healing", ["self_healing_per_minute", "player_healing_per_minute", "heal_prevented"]]
    ];
    var PERCENT_METRICS = {"accuracy": true, "critical_hit_rate": true};
    var RATIO_METRICS = {"kda": true, "player_damage_per_health": true, "kd": true};
    var UNJUDGED_METRICS = {"damage_taken_per_minute": true};

    var ERROR_TEXT = {
        "invalid_query": "The community request was rejected.",
        "network_error": "The community service could not be reached.",
        "upstream_error": "The community service is unavailable.",
        "rate_limit": "The community service is rate-limited. Try again later.",
        "empty_sample": "No community sample is available for this profile yet.",
        "invalid_payload": "The community response was invalid.",
        "payload_too_large": "The community response was too large.",
        "internal_error": "The community service returned an internal error."
    };

    var root = null;
    var heroList = null;
    var stockTitle = null;
    var customPanel = null;
    var selfNamePanel = null;
    var profileRankImage = null;
    var titleLabel = null;
    var playerHeadingLeft = null;
    var playerHeadingRight = null;
    var accountWitness = null;
    var statusLabel = null;
    var metricsPanel = null;
    var metadataPanel = null;
    var sampleLabel = null;
    var retryButton = null;
    var bridgePanel = null;
    var supporterTicker = null;
    var matchCountDropdown = null;

    var comparisonOpen = false;
    var openedHero = "";
    var shownIdentity = null;
    var pageSeenVisible = false;
    var lookHandle = null;
    var requestState = null;
    var assignHandle = null;
    var timeoutHandle = null;
    var rateLimitHandle = null;
    var rateLimitUntil = 0;
    var nonceSerial = 0;
    var memoryCache = null;
    var selectedMatches = 50;
    var selectedMode = "ranked";

    function schedule(seconds, run) {
        return $.Schedule(seconds, function () {
            if (root.IsValid()) {
                run();
            }
        });
    }

    function cancel(handle) {
        if (handle !== null) {
            $.CancelScheduled(handle);
        }
    }

    function setShown(panel, shown) {
        panel.visible = shown;
        panel.style.visibility = shown ? "visible" : "collapse";
    }

    function setStatus(text) {
        statusLabel.text = text;
        setShown(statusLabel, text !== "");
    }

    function cleanName(value) {
        return String(value || "").replace(/[\x00-\x1f\x7f\s]+/g, " ").trim().substring(0, MAX_PLAYER_NAME_LENGTH);
    }

    function renderViewedName() {
        var name = cleanName(selfNamePanel.text);
        var index;
        for (index = 0; !name && index < selfNamePanel.GetChildCount(); index += 1) {
            name = cleanName(selfNamePanel.GetChild(index).text);
        }
        name = name || "PLAYER";
        titleLabel.text = name + " VS COMMUNITY";
        playerHeadingLeft.text = name;
        playerHeadingRight.text = name;
    }

    function readIdentity() {
        return viewedProfileIdentityPolicy.resolve({value: accountWitness.text, format: "account"}, [
            {value: root.GetAttributeString("accountid", ""), format: "account"},
            {value: root.GetAttributeString("steamid", ""), format: "identity"}
        ]);
    }

    function showRankImage() {
        var account = shownIdentity.state === "valid" ? shownIdentity.account : "";
        if (!profileRankImage) {
            return;
        }
        profileRankImage.SetImage(account ? RANK_IMAGE_URL_PREFIX + encodeURIComponent(account) + RANK_IMAGE_URL_SUFFIX : "");
        profileRankImage.visible = !!account;
    }

    function openStatLockerProfile() {
        var identity = readIdentity();
        if (comparisonOpen && identity.state === "valid") {
            $.DispatchEvent("ExternalBrowserGoToURL", STATLOCKER_PROFILE_URL_PREFIX + encodeURIComponent(identity.account) + STATLOCKER_PROFILE_URL_SUFFIX);
        }
    }

    function hasOwn(object, key) {
        return Object.prototype.hasOwnProperty.call(object, key);
    }

    function hasExactKeys(object, required, optional) {
        var allowed = required.concat(optional);
        return Object.keys(object).every(function (key) {
            return allowed.indexOf(key) !== -1;
        }) && required.every(function (key) {
            return hasOwn(object, key);
        });
    }

    function isAscii(value) {
        return /^[\x20-\x7e]*$/.test(value);
    }

    function isShortText(value, maxLength) {
        return typeof value === "string" && value.length > 0 && value.length <= maxLength && isAscii(value);
    }

    function isFiniteNumber(value) {
        return typeof value === "number" && isFinite(value);
    }

    function isInRange(value, min, max) {
        return isFiniteNumber(value) && value >= min && value <= max;
    }

    function isWhole(value, min, max) {
        return isInRange(value, min, max) && Math.floor(value) === value;
    }

    function isMetricValue(value) {
        return value === null || isFiniteNumber(value);
    }

    function isMetric(metric, id) {
        return Array.isArray(metric) &&
            metric.length === 4 &&
            metric[0] === id &&
            isMetricValue(metric[1]) &&
            isMetricValue(metric[2]) &&
            (metric[3] === null || isInRange(metric[3], 0, 100));
    }

    function isGroup(group, expected) {
        return !!group &&
            hasExactKeys(group, ["id", "metrics"], []) &&
            group["id"] === expected[0] &&
            Array.isArray(group["metrics"]) &&
            group["metrics"].length === expected[1].length &&
            expected[1].every(function (id, index) {
                return isMetric(group["metrics"][index], id);
            });
    }

    function answersRequest(payload, request) {
        return viewedProfileIdentityPolicy.payloadMatches(payload["account"], request.account) &&
            payload["matches"] === request.matches &&
            payload["mode"] === request.mode;
    }

    function isSuccessPayload(payload, request) {
        var groups = payload["groups"];
        return hasExactKeys(payload, ["v", "kind", "request", "account", "matches", "mode", "sample", "generated", "groups"], []) &&
            payload["v"] === 4 &&
            isWhole(payload["sample"], 0, request.matches) &&
            isShortText(payload["generated"], MAX_GENERATED_LENGTH) &&
            Array.isArray(groups) &&
            groups.length === GROUPS.length &&
            GROUPS.every(function (expected, index) {
                return isGroup(groups[index], expected);
            });
    }

    function isErrorPayload(payload) {
        return hasExactKeys(payload, ["v", "kind", "request", "account", "matches", "mode", "code"], ["status", "retry_after", "message"]) &&
            payload["v"] === 4 &&
            hasOwn(ERROR_TEXT, payload["code"]) &&
            (!hasOwn(payload, "status") || isWhole(payload["status"], 100, 599)) &&
            (!hasOwn(payload, "retry_after") || isInRange(payload["retry_after"], 0, 86400)) &&
            (!hasOwn(payload, "message") || isShortText(payload["message"], MAX_ERROR_MESSAGE_LENGTH));
    }

    function isStale(payload) {
        return Date.now() - Date.parse(payload["generated"]) >= CACHE_TTL_MS;
    }

    function freshCache(account) {
        var cache = memoryCache;
        return cache &&
            cache.account === account &&
            cache.matches === selectedMatches &&
            cache.mode === selectedMode &&
            Date.now() - cache.receivedAt < CACHE_TTL_MS &&
            !isStale(cache.payload) ? cache.payload : null;
    }

    function formatValue(value, id) {
        if (value === null) {
            return "—";
        }
        if (hasOwn(PERCENT_METRICS, id)) {
            return (value * 100).toFixed(0) + "%";
        }
        if (hasOwn(RATIO_METRICS, id)) {
            return value.toFixed(2);
        }
        if (Math.abs(value) >= 10000) {
            return (value / 1000).toFixed(1) + "k";
        }
        if (Math.abs(value) >= 99.95) {
            return String(Math.round(value)).replace(/(\d)(\d{3})$/, "$1,$2");
        }
        return value.toFixed(1);
    }

    function setGrade(panel, percentile, judged) {
        var graded = judged && percentile !== null;
        panel.SetHasClass("ProfileStatsCommunityPercentileTop", graded && percentile >= 75);
        panel.SetHasClass("ProfileStatsCommunityPercentileAbove", graded && percentile >= 55 && percentile < 75);
        panel.SetHasClass("ProfileStatsCommunityPercentileBelow", graded && percentile <= 45 && percentile > 25);
        panel.SetHasClass("ProfileStatsCommunityPercentileBottom", graded && percentile <= 25);
        panel.SetHasClass("ProfileStatsCommunityPercentileUnavailable", percentile === null);
    }

    function renderMetric(metric) {
        var id = metric[0];
        var percentile = metric[3];
        var judged = !hasOwn(UNJUDGED_METRICS, id);
        var prefix = "PSCMetric" + id.replace(/(^|_)([a-z])/g, function (match, separator, letter) {
            return letter.toUpperCase();
        });
        var player = root.FindChildTraverse(prefix + "Player");
        var community = root.FindChildTraverse(prefix + "Community");
        var mark = root.FindChildTraverse(prefix + "Percentile");
        var fill = root.FindChildTraverse(prefix + "PercentileFill");

        player.text = formatValue(metric[1], id);
        player.SetHasClass("ProfileStatsCommunityValueUnavailable", metric[1] === null);
        community.text = formatValue(metric[2], id);
        community.SetHasClass("ProfileStatsCommunityValueUnavailable", metric[2] === null);
        setGrade(player, percentile, judged);
        setGrade(mark, percentile, judged);
        setGrade(fill, percentile, judged);
        if (percentile !== null) {
            mark.style.position = String(percentile) + "% 0px 0px";
            fill.style.position = String(Math.min(percentile, 50)) + "% 0px 0px";
            fill.style.width = String(Math.abs(percentile - 50)) + "%";
        }
    }

    function footerText(payload) {
        var date = new Date(Date.parse(payload["generated"]));
        var month = MONTHS[date.getMonth()];
        var text = String(payload["sample"]) + (payload["sample"] === 1 ? " match" : " matches");
        return month ? text + " \u00b7 updated " + String(date.getDate()) + " " + month : text;
    }

    function showMessage(text, retry) {
        setShown(metricsPanel, false);
        setShown(metadataPanel, false);
        setShown(retryButton, retry);
        setStatus(text);
    }

    function showError(code, status, retryAfter) {
        var message = ERROR_TEXT[code];
        if (status) {
            message += " (HTTP " + String(status) + ").";
        }
        if (retryAfter > 0) {
            message += " Retry after " + String(Math.ceil(retryAfter)) + " seconds.";
        }
        showMessage(message, !(retryAfter > 0));
    }

    function showRateLimit(status) {
        var seconds = (rateLimitUntil - Date.now()) / 1000;
        showError("rate_limit", status, seconds);
        rateLimitHandle = schedule(seconds, function () {
            rateLimitHandle = null;
            setShown(retryButton, true);
            setStatus("The community service is ready for another request.");
        });
    }

    function showSuccess(payload) {
        var stale = isStale(payload);
        payload["groups"].forEach(function (group) {
            group["metrics"].forEach(renderMetric);
        });
        sampleLabel.text = footerText(payload);
        setShown(metricsPanel, true);
        setShown(metadataPanel, true);
        setShown(retryButton, stale);
        setStatus(stale ? "Showing cached comparison data. Retry for current values." : "");
    }

    function closeSupporterTicker() {
        supporterTicker.SetURL("about:blank");
        setShown(supporterTicker, false);
    }

    function endRequest() {
        cancel(assignHandle);
        cancel(timeoutHandle);
        cancel(rateLimitHandle);
        assignHandle = null;
        timeoutHandle = null;
        rateLimitHandle = null;
        requestState = null;
        bridgePanel.SetURL("about:blank");
        setShown(bridgePanel, false);
    }

    function finishError(code) {
        endRequest();
        showError(code, null, 0);
    }

    function finishBridgeError(payload) {
        var retryAfter = payload["code"] === "rate_limit" ? payload["retry_after"] || 0 : 0;
        endRequest();
        if (retryAfter > 0) {
            rateLimitUntil = Date.now() + retryAfter * 1000;
            showRateLimit(payload["status"]);
        } else {
            showError(payload["code"], payload["status"], 0);
        }
    }

    function finishSuccess(payload, request) {
        memoryCache = {
            account: request.account,
            matches: request.matches,
            mode: request.mode,
            receivedAt: Date.now(),
            payload: payload
        };
        endRequest();
        showSuccess(payload);
    }

    function onBridgeTitle(panel, title) {
        var request;
        var payload;
        var kind;
        look();
        request = requestState;
        if (!request) {
            return;
        }
        if (title.length > BRIDGE_TITLE_MAX_LENGTH || !isAscii(title)) {
            finishError("invalid_payload");
            return;
        }
        if (title.indexOf(BRIDGE_TITLE_PREFIX) !== 0) {
            return;
        }
        try {
            payload = JSON.parse(title.substring(BRIDGE_TITLE_PREFIX.length));
        } catch (error) {
            finishError("invalid_payload");
            return;
        }
        kind = payload && payload["kind"];
        if (kind !== "profile_stats" && kind !== "error") {
            finishError("invalid_payload");
            return;
        }
        if (payload["request"] !== request.nonce) {
            return;
        }
        if (!answersRequest(payload, request)) {
            finishError("invalid_payload");
        } else if (kind === "error" && isErrorPayload(payload)) {
            finishBridgeError(payload);
        } else if (kind !== "profile_stats" || !isSuccessPayload(payload, request)) {
            finishError("invalid_payload");
        } else if (payload["sample"] === 0) {
            finishError("empty_sample");
        } else {
            finishSuccess(payload, request);
        }
    }

    // Panorama can drop a title change, so the bridge page repeats its answer in the URL fragment.
    function onBridgeUrlChanged(panel, url) {
        var next = url.charAt(BRIDGE_URL.length);
        var hash = url.indexOf("#");
        var title;
        if (!requestState || url === "about:blank") {
            return;
        }
        if (url.indexOf(BRIDGE_URL) !== 0 || (next !== "" && next !== "?" && next !== "#")) {
            finishError("network_error");
            return;
        }
        if (hash < 0 || url.length > BRIDGE_URL_MAX_LENGTH) {
            return;
        }
        try {
            title = decodeURIComponent(url.substring(hash + 1));
        } catch (error) {
            return;
        }
        if (title.length <= BRIDGE_TITLE_MAX_LENGTH && title.indexOf(BRIDGE_TITLE_PREFIX) === 0) {
            onBridgeTitle(panel, title);
        }
    }

    function assignBridgeUrl(request) {
        try {
            bridgePanel.SetURL(BRIDGE_URL + "?account_id=" + encodeURIComponent(request.account) + "&matches=" + String(request.matches) + "&mode=" + encodeURIComponent(request.mode) + "&request=" + encodeURIComponent(request.nonce) + "&protocol=4");
        } catch (error) {
            finishError("network_error");
        }
    }

    function beginRequest(debounce) {
        var cached;
        var request;
        look();
        if (!comparisonOpen) {
            return;
        }
        endRequest();
        if (shownIdentity.state !== "valid") {
            showMessage(shownIdentity.state === "missing" ?
                "The viewed profile account is unavailable." :
                "The viewed profile account witness does not match the profile root.", true);
            return;
        }
        cached = freshCache(shownIdentity.account);
        if (cached) {
            showSuccess(cached);
            return;
        }
        if (rateLimitUntil > Date.now()) {
            showRateLimit(429);
            return;
        }
        nonceSerial += 1;
        request = {
            nonce: "p" + Date.now().toString(36) + nonceSerial.toString(36),
            account: shownIdentity.account,
            matches: selectedMatches,
            mode: selectedMode
        };
        requestState = request;
        showMessage("Loading " + (selectedMode === "ranked" ? "Ranked" : "Standard") + " comparison for up to " + String(selectedMatches) + " matches...", false);
        setShown(bridgePanel, true);
        timeoutHandle = schedule(REQUEST_TIMEOUT_SECONDS, function () {
            timeoutHandle = null;
            finishError("network_error");
        });
        if (!debounce) {
            assignBridgeUrl(request);
            return;
        }
        assignHandle = schedule(BRIDGE_ASSIGN_DELAY_SECONDS, function () {
            assignHandle = null;
            look();
            if (requestState === request) {
                assignBridgeUrl(request);
            }
        });
    }

    function heroSelection() {
        var signature = "";
        var index;
        var child;
        for (index = 0; index < stockTitle.GetChildCount(); index += 1) {
            child = stockTitle.GetChild(index);
            if (child.BHasClass("statSectionName")) {
                signature = child.text;
                break;
            }
        }
        for (index = 0; index < heroList.GetChildCount(); index += 1) {
            child = heroList.GetChild(index);
            if (child.BHasClass("heroRow") && (child.BHasKeyFocus() || child.BHasDescendantKeyFocus() || child.IsSelected() || child.BHasClass("selected") || child.BHasClass("Selected"))) {
                return signature + "/" + String(index) + ":" + child.id;
            }
        }
        return signature;
    }

    // The dashboard hides the profile page without deleting it; only PageVisible goes. Layouts that never carry it never hide.
    function pageIsHidden() {
        var visible = root.BHasClass("PageVisible");
        pageSeenVisible = pageSeenVisible || visible;
        return pageSeenVisible && !visible;
    }

    function closeComparison() {
        if (!comparisonOpen) {
            return;
        }
        comparisonOpen = false;
        endRequest();
        closeSupporterTicker();
        setShown(customPanel, false);
        setStatus("");
    }

    function look() {
        var hidden = pageIsHidden();
        var identity = readIdentity();
        if (!viewedProfileIdentityPolicy.same(shownIdentity, identity)) {
            shownIdentity = identity;
            showRankImage();
            closeComparison();
        }
        if (!comparisonOpen) {
            return;
        }
        if (hidden || heroSelection() !== openedHero) {
            closeComparison();
        } else {
            renderViewedName();
        }
    }

    function wake() {
        if (lookHandle === null) {
            lookHandle = schedule(LOOK_DELAY_SECONDS, function () {
                lookHandle = null;
                look();
            });
        }
    }

    function openComparison() {
        look();
        if (comparisonOpen || pageIsHidden()) {
            return;
        }
        comparisonOpen = true;
        openedHero = heroSelection();
        setShown(customPanel, true);
        supporterTicker.SetURL(SUPPORTER_TICKER_URL);
        setShown(supporterTicker, true);
        renderViewedName();
        beginRequest(false);
    }

    function onMatchCountChanged() {
        var option = matchCountDropdown.GetSelected();
        var matches = option ? Number(option.id.substring(MATCH_COUNT_ID_PREFIX.length)) : selectedMatches;
        if (matches !== selectedMatches) {
            selectedMatches = matches;
            beginRequest(true);
        }
    }

    function selectMode(mode) {
        if (mode !== selectedMode) {
            selectedMode = mode;
            beginRequest(true);
        }
    }

    function boot() {
        function find(id) {
            return root.FindChildTraverse(id);
        }
        customPanel = find("ProfileStatsCommunityPanel");
        if (!customPanel) {
            return;
        }
        heroList = find("HeroList");
        stockTitle = find("StatsTitle");
        selfNamePanel = find("SelfName");
        profileRankImage = find("ProfileStatsCommunityRankImage");
        titleLabel = find("ProfileStatsCommunityTitle");
        playerHeadingLeft = find("ProfileStatsCommunityPlayerHeadingLeft");
        playerHeadingRight = find("ProfileStatsCommunityPlayerHeadingRight");
        accountWitness = find("ProfileStatsCommunityAccount");
        matchCountDropdown = find(MATCH_COUNT_ID_PREFIX);
        statusLabel = find("ProfileStatsCommunityStatus");
        metricsPanel = find("ProfileStatsCommunityMetrics");
        metadataPanel = find("ProfileStatsCommunityMetadata");
        sampleLabel = find("ProfileStatsCommunitySample");
        retryButton = find("ProfileStatsCommunityRetry");
        bridgePanel = find("ProfileStatsCommunityBridge");
        supporterTicker = find("ProfileStatsCommunitySupporterTicker");

        endRequest();
        closeSupporterTicker();
        setShown(customPanel, false);
        bridgePanel.SetIgnoreCursor(true);
        $.RegisterEventHandler("HTMLTitle", bridgePanel, onBridgeTitle);
        $.RegisterEventHandler("HTMLURLChanged", bridgePanel, onBridgeUrlChanged);
        $.RegisterEventHandler("StyleClassesChanged", root, wake);
        find("ProfileStatsCommunityButton").SetPanelEvent("onactivate", openComparison);
        find("ProfileStatsCommunityStatLocker").SetPanelEvent("onactivate", openStatLockerProfile);
        find("ProfileStatsCommunityRanked").SetPanelEvent("onactivate", function () {
            selectMode("ranked");
        });
        find("ProfileStatsCommunityStandard").SetPanelEvent("onactivate", function () {
            selectMode("standard");
        });
        matchCountDropdown.SetPanelEvent("oninputsubmit", onMatchCountChanged);
        retryButton.SetPanelEvent("onactivate", function () {
            beginRequest(false);
        });
        root.ProfileStatsCommunityOpen = function () {
            openComparison();
            return comparisonOpen;
        };
        look();
    }

    root = $.GetContextPanel();
    schedule(0.01, boot);
}());

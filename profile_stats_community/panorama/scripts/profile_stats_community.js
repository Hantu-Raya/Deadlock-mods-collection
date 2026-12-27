(() => {
    "use strict";
    /* VIEWED_PROFILE_IDENTITY_POLICY: scripts/viewed-profile-identity-policy.js */

    const BRIDGE_URL = "https://hantu-raya.github.io/deadlock-stats-bridge/bridge.html";
    const SUPPORTER_TICKER_URL = "https://hantu-raya.github.io/hp-colors-preset-builder/supporters-strip/";
    const BRIDGE_TITLE_PREFIX = "DLSTATS2:";
    const BRIDGE_TITLE_MAX_LENGTH = 2048;
    const BRIDGE_URL_MAX_LENGTH = 4096;
    const MATCH_COUNT_ID_PREFIX = "ProfileStatsCommunityMatchCount";
    const CACHE_TTL_MS = 10 * 60 * 1000;
    const LOOK_DELAY_SECONDS = 0.05;
    const BRIDGE_ASSIGN_DELAY_SECONDS = 0.25;
    const REQUEST_TIMEOUT_SECONDS = 25;
    const MAX_GENERATED_LENGTH = 64;
    const MAX_ERROR_MESSAGE_LENGTH = 160;
    const MAX_PLAYER_NAME_LENGTH = 64;
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const GROUPS = [
        ["performance", ["kda", "kills_plus_assists", "player_damage_per_health"]],
        ["scoreboard", ["average_kills", "average_deaths", "average_assists"]],
        ["accuracy_kd", ["accuracy", "critical_hit_rate", "kd"]],
        ["damage", ["player_damage_per_minute", "damage_taken_per_minute", "objective_damage_per_minute"]],
        ["economy", ["net_worth_per_minute", "average_last_hits", "average_denies"]],
        ["healing", ["self_healing_per_minute", "player_healing_per_minute", "heal_prevented"]]
    ];
    const PERCENT_METRICS = ["accuracy", "critical_hit_rate"];
    const RATIO_METRICS = ["kda", "player_damage_per_health", "kd"];
    const UNJUDGED_METRICS = ["damage_taken_per_minute"];
    const GRADES = ["Top", "Above", "Below", "Bottom", "Unavailable"];
    const PAYLOAD_KEYS = ["v", "kind", "request", "account", "matches", "mode"];

    const ERROR_TEXT = {
        "invalid_query": "The community request was rejected.",
        "network_error": "The community service could not be reached.",
        "upstream_error": "The community service is unavailable.",
        "rate_limit": "The community service is rate-limited. Try again later.",
        "empty_sample": "No community sample is available for this profile yet.",
        "invalid_payload": "The community response was invalid.",
        "payload_too_large": "The community response was too large.",
        "internal_error": "The community service returned an internal error."
    };

    const root = $.GetContextPanel();
    const timers = {};
    const metricPanels = {};
    let ui = null;
    let comparisonOpen = false;
    let openedHero = "";
    let shownIdentity = null;
    let pageSeenVisible = false;
    let waking = false;
    let request = null;
    let rateLimitUntil = 0;
    let nonceSerial = 0;
    let cache = null;
    let selectedMatches = 50;
    let selectedMode = "ranked";

    const schedule = (seconds, run) => $.Schedule(seconds, () => root.IsValid() && run());
    function startTimer(name, seconds, run) {
        timers[name] = schedule(seconds, () => {
            delete timers[name];
            run();
        });
    }
    function cancelTimers() {
        Object.keys(timers).forEach((name) => {
            $.CancelScheduled(timers[name]);
            delete timers[name];
        });
    }
    function attempt(run) {
        try {
            return run();
        } catch {
            return undefined;
        }
    }
    function setText(label, text) {
        if (label.text !== text) label.text = text;
    }
    function setClass(panel, name, on) {
        if (panel.BHasClass(name) !== on) panel.SetHasClass(name, on);
    }
    // Panorama reads visible as true on a panel its layout collapses, so the last write is remembered.
    function setShown(panel, shown) {
        if (panel.__pscShown === shown) return;
        panel.visible = panel.__pscShown = shown;
        panel.style.visibility = shown ? "visible" : "collapse";
    }
    function setStatus(text) {
        setText(ui.status, text);
        setShown(ui.status, text !== "");
    }
    function firstChild(panel, test) {
        for (let index = 0, count = panel.GetChildCount(); index < count; index += 1) {
            const child = panel.GetChild(index);
            if (test(child)) return {index, child};
        }
        return null;
    }

    const cleanName = (value) => String(value || "").replace(/[\x00-\x1f\x7f\s]+/g, " ").trim().substring(0, MAX_PLAYER_NAME_LENGTH);
    function renderViewedName() {
        const nested = cleanName(ui.selfName.text) ? null : firstChild(ui.selfName, (child) => cleanName(child.text));
        const name = cleanName(nested ? nested.child.text : ui.selfName.text) || "PLAYER";
        setText(ui.title, name + " VS COMMUNITY");
        setText(ui.playerLeft, name);
        setText(ui.playerRight, name);
    }
    const readIdentity = () => viewedProfileIdentityPolicy.resolve({value: ui.account.text, format: "account"}, [
        {value: root.GetAttributeString("accountid", ""), format: "account"},
        {value: root.GetAttributeString("steamid", ""), format: "identity"}
    ]);
    function showRankImage() {
        if (!ui.rankImage) return;
        const account = shownIdentity.state === "valid" ? shownIdentity.account : "";
        ui.rankImage.SetImage(account ? `https://api.deadlock-api.com/v1/players/${account}/rank/image?format=webp` : "");
        ui.rankImage.visible = !!account;
    }
    function openStatLockerProfile() {
        const identity = readIdentity();
        if (!comparisonOpen || identity.state !== "valid") return;
        $.DispatchEvent("ExternalBrowserGoToURL", `https://statlocker.gg/profile/${identity.account}/matches`);
    }

    const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const hasExactKeys = (object, required, optional) => required.every((key) => hasOwn(object, key)) &&
        Object.keys(object).every((key) => required.includes(key) || optional.includes(key));
    const isAscii = (value) => /^[\x20-\x7e]*$/.test(value);
    const isShortText = (value, most) => typeof value === "string" && value.length > 0 && value.length <= most && isAscii(value);
    const isInRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
    const isWhole = (value, min, max) => isInRange(value, min, max) && Number.isInteger(value);
    const isMetricValue = (value) => value === null || Number.isFinite(value);
    const isMetric = (metric, id) => Array.isArray(metric) && metric.length === 4 && metric[0] === id &&
        isMetricValue(metric[1]) && isMetricValue(metric[2]) && (metric[3] === null || isInRange(metric[3], 0, 100));
    const isGroup = (group, [id, metrics]) => !!group && hasExactKeys(group, ["id", "metrics"], []) && group["id"] === id &&
        Array.isArray(group["metrics"]) && group["metrics"].length === metrics.length &&
        metrics.every((metric, index) => isMetric(group["metrics"][index], metric));
    const answersRequest = (payload) => viewedProfileIdentityPolicy.payloadMatches(payload["account"], request.account) &&
        payload["matches"] === request.matches && payload["mode"] === request.mode;
    const isSuccessPayload = (payload) => hasExactKeys(payload, [...PAYLOAD_KEYS, "sample", "generated", "groups"], []) &&
        payload["v"] === 4 && isWhole(payload["sample"], 0, request.matches) && isShortText(payload["generated"], MAX_GENERATED_LENGTH) &&
        Array.isArray(payload["groups"]) && payload["groups"].length === GROUPS.length &&
        GROUPS.every((group, index) => isGroup(payload["groups"][index], group));
    const isErrorPayload = (payload) => hasExactKeys(payload, [...PAYLOAD_KEYS, "code"], ["status", "retry_after", "message"]) &&
        payload["v"] === 4 && hasOwn(ERROR_TEXT, payload["code"]) &&
        (!hasOwn(payload, "status") || isWhole(payload["status"], 100, 599)) &&
        (!hasOwn(payload, "retry_after") || isInRange(payload["retry_after"], 0, 86400)) &&
        (!hasOwn(payload, "message") || isShortText(payload["message"], MAX_ERROR_MESSAGE_LENGTH));
    const isStale = (payload) => Date.now() - Date.parse(payload["generated"]) >= CACHE_TTL_MS;
    const freshCache = (account) => cache && cache.account === account && cache.matches === selectedMatches && cache.mode === selectedMode &&
        Date.now() - cache.receivedAt < CACHE_TTL_MS && !isStale(cache.payload) ? cache.payload : null;

    function formatValue(value, id) {
        if (value === null) return "—";
        if (PERCENT_METRICS.includes(id)) return (value * 100).toFixed(0) + "%";
        if (RATIO_METRICS.includes(id)) return value.toFixed(2);
        if (Math.abs(value) >= 10000) return (value / 1000).toFixed(1) + "k";
        if (Math.abs(value) >= 99.95) return String(Math.round(value)).replace(/(\d)(\d{3})$/, "$1,$2");
        return value.toFixed(1);
    }
    function gradeOf(percentile, judged) {
        if (percentile === null) return "Unavailable";
        if (!judged || percentile > 45 && percentile < 55) return "";
        if (percentile >= 55) return percentile >= 75 ? "Top" : "Above";
        return percentile <= 25 ? "Bottom" : "Below";
    }
    function findMetric(id) {
        const prefix = "PSCMetric" + id.replace(/(^|_)([a-z])/g, (match, separator, letter) => letter.toUpperCase());
        return {
            player: root.FindChildTraverse(prefix + "Player"),
            community: root.FindChildTraverse(prefix + "Community"),
            mark: root.FindChildTraverse(prefix + "Percentile"),
            fill: root.FindChildTraverse(prefix + "PercentileFill"),
            percentile: undefined
        };
    }
    function renderMetric([id, player, community, percentile]) {
        const panels = metricPanels[id] ??= findMetric(id);
        setText(panels.player, formatValue(player, id));
        setClass(panels.player, "ProfileStatsCommunityValueUnavailable", player === null);
        setText(panels.community, formatValue(community, id));
        setClass(panels.community, "ProfileStatsCommunityValueUnavailable", community === null);
        if (panels.percentile === percentile) return;
        panels.percentile = percentile;
        const grade = gradeOf(percentile, !UNJUDGED_METRICS.includes(id));
        [panels.player, panels.mark, panels.fill].forEach((panel) =>
            GRADES.forEach((name) => setClass(panel, "ProfileStatsCommunityPercentile" + name, name === grade)));
        if (percentile === null) return;
        panels.mark.style.position = `${percentile}% 0px 0px`;
        panels.fill.style.position = `${Math.min(percentile, 50)}% 0px 0px`;
        panels.fill.style.width = `${Math.abs(percentile - 50)}%`;
    }
    function footerText(payload) {
        const date = new Date(Date.parse(payload["generated"]));
        const month = MONTHS[date.getMonth()];
        const text = payload["sample"] + (payload["sample"] === 1 ? " match" : " matches");
        return month ? `${text} \u00b7 updated ${date.getDate()} ${month}` : text;
    }
    function showMessage(text, retry) {
        setShown(ui.metrics, false);
        setShown(ui.metadata, false);
        setShown(ui.retry, retry);
        setStatus(text);
    }
    function showError(code, status, retryAfter) {
        const http = status ? ` (HTTP ${status}).` : "";
        const wait = retryAfter > 0 ? ` Retry after ${Math.ceil(retryAfter)} seconds.` : "";
        showMessage(ERROR_TEXT[code] + http + wait, !wait);
    }
    function showRateLimit(status) {
        const seconds = (rateLimitUntil - Date.now()) / 1000;
        showError("rate_limit", status, seconds);
        startTimer("rateLimit", seconds, () => {
            setShown(ui.retry, true);
            setStatus("The community service is ready for another request.");
        });
    }
    function showSuccess(payload) {
        const stale = isStale(payload);
        payload["groups"].forEach((group) => group["metrics"].forEach(renderMetric));
        setText(ui.sample, footerText(payload));
        setShown(ui.metrics, true);
        setShown(ui.metadata, true);
        setShown(ui.retry, stale);
        setStatus(stale ? "Showing cached comparison data. Retry for current values." : "");
    }

    function closeSupporterTicker() {
        ui.ticker.SetURL("about:blank");
        setShown(ui.ticker, false);
    }
    function endRequest() {
        cancelTimers();
        request = null;
        ui.bridge.SetURL("about:blank");
        setShown(ui.bridge, false);
    }
    function finishError(code) {
        endRequest();
        showError(code, null, 0);
    }
    function finishBridgeError(payload) {
        const retryAfter = payload["code"] === "rate_limit" ? payload["retry_after"] || 0 : 0;
        endRequest();
        if (!retryAfter) return showError(payload["code"], payload["status"], 0);
        rateLimitUntil = Date.now() + retryAfter * 1000;
        showRateLimit(payload["status"]);
    }
    function finishSuccess(payload) {
        cache = {account: request.account, matches: request.matches, mode: request.mode, receivedAt: Date.now(), payload};
        endRequest();
        showSuccess(payload);
    }
    function finishAnswer(payload) {
        const failed = payload["kind"] === "error";
        const valid = answersRequest(payload) && (failed ? isErrorPayload(payload) : isSuccessPayload(payload));
        if (!valid) return finishError("invalid_payload");
        if (failed) return finishBridgeError(payload);
        if (payload["sample"] === 0) return finishError("empty_sample");
        finishSuccess(payload);
    }
    function onBridgeTitle(panel, title) {
        look();
        if (!request) return;
        if (title.length > BRIDGE_TITLE_MAX_LENGTH || !isAscii(title)) return finishError("invalid_payload");
        if (!title.startsWith(BRIDGE_TITLE_PREFIX)) return;
        const payload = attempt(() => JSON.parse(title.substring(BRIDGE_TITLE_PREFIX.length)));
        const kind = payload && payload["kind"];
        if (kind !== "profile_stats" && kind !== "error") return finishError("invalid_payload");
        if (payload["request"] === request.nonce) finishAnswer(payload);
    }
    // Panorama can drop a title change, so the bridge page repeats its answer in the URL fragment.
    function onBridgeUrlChanged(panel, url) {
        if (!request || url === "about:blank") return;
        const hash = url.indexOf("#");
        if (!url.startsWith(BRIDGE_URL) || !["", "?", "#"].includes(url.charAt(BRIDGE_URL.length))) return finishError("network_error");
        if (hash < 0 || url.length > BRIDGE_URL_MAX_LENGTH) return;
        const title = attempt(() => decodeURIComponent(url.substring(hash + 1)));
        if (title && title.length <= BRIDGE_TITLE_MAX_LENGTH && title.startsWith(BRIDGE_TITLE_PREFIX)) onBridgeTitle(panel, title);
    }
    function sendRequest() {
        const query = `?account_id=${request.account}&matches=${request.matches}&mode=${request.mode}&request=${request.nonce}&protocol=4`;
        try {
            ui.bridge.SetURL(BRIDGE_URL + query);
        } catch {
            finishError("network_error");
        }
    }
    function beginRequest(debounce) {
        look();
        if (!comparisonOpen) return;
        endRequest();
        if (shownIdentity.state === "missing") return showMessage("The viewed profile account is unavailable.", true);
        if (shownIdentity.state !== "valid") return showMessage("The viewed profile account witness does not match the profile root.", true);
        const cached = freshCache(shownIdentity.account);
        if (cached) return showSuccess(cached);
        if (rateLimitUntil > Date.now()) return showRateLimit(429);
        nonceSerial += 1;
        const nonce = `p${Date.now().toString(36)}${nonceSerial.toString(36)}`;
        const sent = request = {nonce, account: shownIdentity.account, matches: selectedMatches, mode: selectedMode};
        showMessage(`Loading ${selectedMode === "ranked" ? "Ranked" : "Standard"} comparison for up to ${selectedMatches} matches...`, false);
        setShown(ui.bridge, true);
        startTimer("timeout", REQUEST_TIMEOUT_SECONDS, () => finishError("network_error"));
        if (!debounce) return sendRequest();
        startTimer("assign", BRIDGE_ASSIGN_DELAY_SECONDS, () => {
            look();
            if (request === sent) sendRequest();
        });
    }

    const isChosen = (row) => row.BHasClass("heroRow") && (row.BHasClass("selected") || row.BHasClass("Selected") ||
        row.IsSelected() || row.BHasKeyFocus() || row.BHasDescendantKeyFocus());
    function heroSelection() {
        const section = firstChild(ui.stockTitle, (child) => child.BHasClass("statSectionName"));
        const hero = firstChild(ui.heroList, isChosen);
        return (section ? section.child.text : "") + (hero ? `/${hero.index}:${hero.child.id}` : "");
    }
    // The dashboard hides the profile page without deleting it; only PageVisible goes. Layouts that never carry it never hide.
    function pageIsHidden() {
        const visible = root.BHasClass("PageVisible");
        pageSeenVisible = pageSeenVisible || visible;
        return pageSeenVisible && !visible;
    }
    function closeComparison() {
        if (!comparisonOpen) return;
        comparisonOpen = false;
        endRequest();
        closeSupporterTicker();
        setShown(ui.panel, false);
        setStatus("");
    }
    function look() {
        const hidden = pageIsHidden();
        const identity = readIdentity();
        if (!viewedProfileIdentityPolicy.same(shownIdentity, identity)) {
            shownIdentity = identity;
            showRankImage();
            closeComparison();
        }
        if (!comparisonOpen) return;
        if (hidden || heroSelection() !== openedHero) closeComparison();
        else renderViewedName();
    }
    function wake() {
        if (waking) return;
        waking = true;
        schedule(LOOK_DELAY_SECONDS, () => {
            waking = false;
            look();
        });
    }
    function openComparison() {
        look();
        if (comparisonOpen || pageIsHidden()) return;
        comparisonOpen = true;
        openedHero = heroSelection();
        setShown(ui.panel, true);
        ui.ticker.SetURL(SUPPORTER_TICKER_URL);
        setShown(ui.ticker, true);
        renderViewedName();
        beginRequest(false);
    }
    function select(matches, mode) {
        if (matches === selectedMatches && mode === selectedMode) return;
        selectedMatches = matches;
        selectedMode = mode;
        beginRequest(true);
    }
    function onMatchCountChanged() {
        const option = ui.matchCount.GetSelected();
        if (option) select(Number(option.id.substring(MATCH_COUNT_ID_PREFIX.length)), selectedMode);
    }

    function boot() {
        const find = (id) => root.FindChildTraverse(id);
        if (!find("ProfileStatsCommunityPanel")) return;
        ui = {
            panel: find("ProfileStatsCommunityPanel"),
            heroList: find("HeroList"),
            stockTitle: find("StatsTitle"),
            selfName: find("SelfName"),
            rankImage: find("ProfileStatsCommunityRankImage"),
            title: find("ProfileStatsCommunityTitle"),
            playerLeft: find("ProfileStatsCommunityPlayerHeadingLeft"),
            playerRight: find("ProfileStatsCommunityPlayerHeadingRight"),
            account: find("ProfileStatsCommunityAccount"),
            matchCount: find(MATCH_COUNT_ID_PREFIX),
            status: find("ProfileStatsCommunityStatus"),
            metrics: find("ProfileStatsCommunityMetrics"),
            metadata: find("ProfileStatsCommunityMetadata"),
            sample: find("ProfileStatsCommunitySample"),
            retry: find("ProfileStatsCommunityRetry"),
            bridge: find("ProfileStatsCommunityBridge"),
            ticker: find("ProfileStatsCommunitySupporterTicker")
        };

        endRequest();
        closeSupporterTicker();
        setShown(ui.panel, false);
        ui.bridge.SetIgnoreCursor(true);
        $.RegisterEventHandler("HTMLTitle", ui.bridge, onBridgeTitle);
        $.RegisterEventHandler("HTMLURLChanged", ui.bridge, onBridgeUrlChanged);
        $.RegisterEventHandler("StyleClassesChanged", root, wake);
        find("ProfileStatsCommunityButton").SetPanelEvent("onactivate", openComparison);
        find("ProfileStatsCommunityStatLocker").SetPanelEvent("onactivate", openStatLockerProfile);
        find("ProfileStatsCommunityRanked").SetPanelEvent("onactivate", () => select(selectedMatches, "ranked"));
        find("ProfileStatsCommunityStandard").SetPanelEvent("onactivate", () => select(selectedMatches, "standard"));
        ui.matchCount.SetPanelEvent("oninputsubmit", onMatchCountChanged);
        ui.retry.SetPanelEvent("onactivate", () => beginRequest(false));
        root.ProfileStatsCommunityOpen = () => {
            openComparison();
            return comparisonOpen;
        };
        look();
    }

    schedule(0.01, boot);
})();

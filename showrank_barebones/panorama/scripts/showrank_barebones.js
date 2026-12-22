(function () {
    "use strict";
    /* VIEWED_PROFILE_IDENTITY_POLICY: scripts/viewed-profile-identity-policy.js */
    var STATLOCKER_MATCHES_URL_PREFIX = "https://statlocker.gg/profile/";
    var STATLOCKER_MATCHES_URL_SUFFIX = "/matches";
    var RANK_API_BASE_URL = "https://api.deadlock-api.com/v1/players";
    var RANK_IMAGE_FORMAT = "webp";
    var TEAM_AVERAGE_ACCOUNTS = 6;
    var STARTUP_REFRESH_DELAYS = [0.25, 1.0];
    var PROFILE_REFRESH_DELAYS = [0.05, 0.15, 0.3, 0.6, 1.0, 1.5, 2.0];
    var PROFILE_HOVER_FAST_TICKS = 13;
    var PROFILE_HOVER_MAX_TICKS = 23;
    var PROFILE_HOVER_FAST_DELAY = 0.2;
    var PROFILE_HOVER_IDLE_DELAY = 1.0;
    var ESCAPE_WITNESS_DELAYS = [0.05, 0.15, 0.3, 0.6];
    var ESCAPE_ROW_DELAYS = [0.25, 1.0, 2.0, 4.0, 8.0];
    var PROFILE_CONTEXT_CLOSE_DELAY = 0.5;
    // [no-missing: cut begin] The no-missing edition (scripts/showrank-barebones-editions.js) drops these regions.
    var MISSING_WINDOW_END_SECONDS = 8 * 60;
    var MISSING_WINDOW_RETRY_INTERVAL = 0.5;
    var MISSING_WATCHDOG_INTERVAL = 1.0;
    var MISSING_WINDOW_MAX_RETRIES = 1800;
    var MISSING_WINDOW_CLASS = "ShowRankBarebonesMissingWindowExpired";
    var MISSING_NOTIFICATION_ROOT_ID = "ShowRankBarebonesNotificationRoot";
    var MISSING_TOAST_ID = "ShowRankBarebonesMissingToast";
    var MISSING_TOAST_VISIBLE_CLASS = "ShowRankBarebonesToastVisible";
    var MISSING_TOAST_EXPIRED_CLASS = "ShowRankBarebonesToastExpired";
    var MISSING_TOAST_AGED_CLASS = "ShowRankBarebonesToastAged";
    var MISSING_TOAST_REVEAL_DELAY = 0.03;
    var MISSING_TOAST_DURATION = 3.0;
    var MISSING_TOAST_DELETE_DELAY = 0.4;
    var MISSING_HERO_ICON_URL_PREFIX = "s2r://panorama/images/heroes/";
    var MISSING_HERO_ICON_FILES = {
        "abrams": "bull_sm_psd.vtex",
        "apollo": "fencer_sm_psd.vtex",
        "bebop": "bebop_sm_psd.vtex",
        "billy": "punkgoat_sm_psd.vtex",
        "cadence": "cadence_sm_psd.vtex",
        "calico": "nano_sm_psd.vtex",
        "celeste": "unicorn_sm_psd.vtex",
        "drifter": "drifter_sm_psd.vtex",
        "dynamo": "sumo_sm_psd.vtex",
        "fathom": "slork_sm_psd.vtex",
        "fortuna": "fortuna_sm_psd.vtex",
        "generic person": "genericperson_sm_psd.vtex",
        "graf": "graf_sm_psd.vtex",
        "graves": "necro_sm_psd.vtex",
        "grey talon": "archer_sm_psd.vtex",
        "gunslinger": "gunslinger_sm_psd.vtex",
        "haze": "haze_sm_psd.vtex",
        "holliday": "astro_sm_psd.vtex",
        "infernus": "inferno_sm_psd.vtex",
        "ivy": "tengu_sm_psd.vtex",
        "kali": "kali_sm_psd.vtex",
        "kelvin": "kelvin_sm_psd.vtex",
        "lady geist": "spectre_sm_psd.vtex",
        "lash": "lash_sm_psd.vtex",
        "mcginnis": "engineer_sm_psd.vtex",
        "mina": "vampirebat_sm_psd.vtex",
        "mirage": "mirage_sm_psd.vtex",
        "mo & krill": "digger_sm_psd.vtex",
        "paige": "bookworm_sm_psd.vtex",
        "paradox": "chrono_sm_psd.vtex",
        "pocket": "synth_sm_psd.vtex",
        "raven": "operative_sm_psd.vtex",
        "rem": "familiar_sm_psd.vtex",
        "rutger": "rutger_sm_psd.vtex",
        "seven": "gigawatt_sm_psd.vtex",
        "shiv": "shiv_sm_psd.vtex",
        "silver": "werewolf_sm_psd.vtex",
        "sinclair": "magician_sm_psd.vtex",
        "skyrunner": "skyrunner_sm_psd.vtex",
        "swan": "swan_sm_psd.vtex",
        "targetdummy": "targetdummy_sm_psd.vtex",
        "the boss": "yakuza_sm_psd.vtex",
        "the doorman": "doorman_sm_psd.vtex",
        "thumper": "thumper_sm_psd.vtex",
        "tokamak": "tokamak_sm_psd.vtex",
        "trapper": "trapper_sm_psd.vtex",
        "vandal": "vandal_sm_psd.vtex",
        "venator": "priest_sm_psd.vtex",
        "victor": "frank_sm_psd.vtex",
        "vindicta": "hornet_sm_psd.vtex",
        "viscous": "viscous_sm_psd.vtex",
        "vyper": "kali_sm_psd.vtex",
        "warden": "warden_sm_psd.vtex",
        "wraith": "wraith_sm_psd.vtex",
        "wrecker": "wrecker_sm_psd.vtex",
        "yamato": "yamato_sm_psd.vtex"
    };
    // [no-missing: cut end]
    var PROFILE_CARD_CLASS = "ShowRankBarebonesProfileCard";
    var TOPBAR_PLAYER_CLASS = "ShowRankBarebonesTopbarPlayer";
    var PLAYER_ROW_CLASS = "ShowRankBarebonesPlayerRow";
    var PARTY_BRIDGE_ID = "ShowRankBarebonesPartyBridge";
    var PARTY_BRIDGE_URL = "https://hantu-raya.github.io/deadlock-stats-bridge/party.html";
    var PARTY_TITLE_PREFIX = "DLPARTY1:";
    var PARTY_TITLE_MAX_LENGTH = 2048;
    var PARTY_PROTOCOL = 1;
    var PARTY_TIMEOUT = 20.0;
    var PARTY_MAX_SIZE = 6;
    var PARTY_COLORS = 6;
    var PARTY_STACK_ID = "ShowRankBarebonesPartyStack";
    var PARTY_ACTIVE_CLASS = "ShowRankBarebonesPartyActive";
    var PARTY_SIZE_CLASS_PREFIX = "ShowRankBarebonesPartyAtLeast";
    var PARTY_COLOR_CLASS_PREFIX = "ShowRankBarebonesPartyColor";
    var SCOREBOARD_NAME_CLASS = "ShowRankBarebonesScoreboardName";
    var SCOREBOARD_LINK_CLASS = "ShowRankBarebonesScoreboardLink";
    var root = $.GetContextPanel();
    var state;
    var partyBridge = null;
    var partyBridgeChecked = false;
    var partySequence = 0;
    var partyOwner = null;
    var profileCharts = null;
    function isValid(panel) {
        try {
            return !!(panel && panel.IsValid && panel.IsValid());
        } catch (ignore) {
            return false;
        }
    }
    function getDocumentRoot(panel) {
        var current = panel;
        var parent;
        var depth = 0;
        if (!isValid(current)) {
            return null;
        }
        while (depth < 64) {
            try {
                parent = current.GetParent && current.GetParent();
            } catch (ignore) {
                parent = null;
            }
            if (!isValid(parent)) {
                break;
            }
            current = parent;
            depth += 1;
        }
        return current;
    }
    function isEscapeMenuOpen(escapeRoot) {
        var current = escapeRoot;
        var parent;
        var depth = 0;
        while (isValid(current) && depth < 8) {
            try {
                if (current.paneltype === "CitadelHud" && current.id === "Hud") {
                    return !!(current.BHasClass && current.BHasClass("ShowEscapeMenu"));
                }
                parent = current.GetParent && current.GetParent();
            } catch (ignore) {
                return false;
            }
            current = parent;
            depth += 1;
        }
        return false;
    }
    function isHideoutDocumentRoot(panel) {
        var documentRoot;
        try {
            if (!isValid(panel)) {
                return false;
            }
            if (panelHasClass(panel, "connectedToHideout") || (panel.BAscendantHasClass &&
                panel.BAscendantHasClass("connectedToHideout"))) {
                return true;
            }
            documentRoot = getDocumentRoot(panel);
            return panelHasClass(documentRoot, "connectedToHideout") ||
                (!(documentRoot.paneltype === "CitadelHud" && documentRoot.id === "Hud") &&
                    panelHasClass(findChild(documentRoot, "Hud"), "connectedToHideout"));
        } catch (ignore) {
            return false;
        }
    }
    function findChild(panel, id, type) {
        var child;
        try {
            child = panel.FindChildTraverse(id);
            return child && (!type || child.paneltype === type) ? child: null;
        } catch (ignore) {
            return null;
        }
    }
    function findByClass(panel, className) {
        if (!isValid(panel)) {
            return null;
        }
        try {
            if (!panel.FindChildrenWithClassTraverse) {
                return null;
            }
            return panel.FindChildrenWithClassTraverse(className) || [];
        } catch (ignore) {
            return null;
        }
    }
    function readText(panel) {
        var text;
        try {
            text = panel.text;
            return typeof text === "string" ? text: null;
        } catch (ignore) {
        }
    }
    function setPanelClass(panel, className, enabled) {
        try {
            if (!isValid(panel)) {
                return;
            }
            if (enabled && panel.AddClass) {
                panel.AddClass(className);
            } else if (panel.RemoveClass) {
                panel.RemoveClass(className);
            }
        } catch (ignore) {
        }
    }
    function panelHasClass(panel, className) {
        try {
            return !!(isValid(panel) && panel.BHasClass && panel.BHasClass(className));
        } catch (ignore) {
            return false;
        }
    }
    function readAttribute(panel, name) {
        try {
            return panel.GetAttributeString(name, "");
        } catch (ignore) {
            return null;
        }
    }
    function normalizeHero(value) {
        if (typeof value !== "string") {
            return "";
        }
        value = value.replace(/^\s+|\s+$/g, "").toLowerCase();
        return value && value !== "#" ? value: "";
    }
    function canonicalAccountOrNull(value) {
        return viewedProfileIdentityPolicy.canonicalAccount(value) || null;
    }
    function rankImageUrl(account) {
        return RANK_API_BASE_URL + "/" + account + "/rank/image?format=" + RANK_IMAGE_FORMAT;
    }
    function teamAverageImageUrl(accounts) {
        return RANK_API_BASE_URL + "/rank/image?account_ids=" + accounts.join(",") + "&format=" + RANK_IMAGE_FORMAT;
    }
    // For panels their layout collapses: visible still reads true there, so the state is kept on the panel.
    function setShown(panel, shown) {
        if (panel.__showrankBarebonesShown !== shown) {
            panel.visible = shown;
            panel.__showrankBarebonesShown = shown;
        }
    }
    // Deadlock's own rank, drawn with its own badge. Each rank image has a box of the same size beside it, named after it.
    function rankBadgeBox(image) {
        var box = image.__showrankBarebonesBadgeBox;
        if (box === undefined || box && !isValid(box)) {
            try {
                box = findChild(image.GetParent(), String(image.id) + "Badge");
            } catch (ignore) {
                box = null;
            }
            image.__showrankBarebonesBadgeBox = box || null;
        }
        return box || null;
    }
    // Numeral margins by rank (top, left; stock is 68, -2 unless listed). Ranks 9 to 11 are corrected: Deadlock's own values
    // put the numeral off the middle of their diamond. Set for every rank, because a badge is reused.
    var NUMERAL_MARGINS = {
        2: [62, -2],
        7: [42, -2],
        9: [46, 5],
        10: [35, 6],
        11: [16, -6]
    };
    function centreNumeral(badge, rank) {
        var labels;
        var margin;
        if (badge.__showrankBarebonesNumeral === rank) {
            return;
        }
        labels = findByClass(badge, "Subrank");
        if (labels && labels.length === 1) {
            margin = NUMERAL_MARGINS[rank] || [68, -2];
            labels[0].style.margin = margin[0] + "px 0px 0px " + margin[1] + "px";
            badge.__showrankBarebonesNumeral = rank;
        }
    }
    // Shows the badge for {rank, subRank}, or hides it for null. Returns true while it is shown.
    function showRankBadge(image, rank) {
        // A badge that was never looked up was never shown.
        var box = rank || image.__showrankBarebonesBadgeBox ? rankBadgeBox(image) : null;
        var badge;
        if (!box) {
            return false;
        }
        try {
            if (rank) {
                badge = box.GetChild(0);
                if (badge.rank !== rank.rank) {
                    badge.rank = rank.rank;
                }
                if (badge.subRank !== rank.subRank) {
                    badge.subRank = rank.subRank;
                }
                centreNumeral(badge, rank.rank);
            }
            setShown(box, !!rank);
            return !!rank;
        } catch (ignore) {
            return false;
        }
    }
    function matchRanks(panel) {
        var documentRoot = getDocumentRoot(panel);
        var shared = documentRoot && documentRoot.__showrank_barebones_state_v1;
        return shared && shared.matchRanks || {};
    }
    function averageRank(panel, accounts) {
        var ranks = matchRanks(panel);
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
        sum = accounts.length ? Math.round(sum / accounts.length) : 0;
        return sum ? {rank: Math.floor(sum / 6), subRank: sum % 6 + 1} : null;
    }
    // The service image needs a download, so its spinner stays until the image is there, has failed, or the limit is over.
    function endRankLoad(image) {
        var load = image.__showrankBarebonesRankLoad;
        if (load) {
            image.__showrankBarebonesRankLoad = null;
            if (isValid(load.spinner)) {
                setShown(load.spinner, false);
            }
        }
    }
    function startRankLoad(image) {
        // updateMatchSpinners links the top bar images; the other images have no spinner.
        var link = image.__showrankBarebonesSpinner;
        var load;
        function end() {
            if (isValid(image)) {
                endRankLoad(image);
            }
        }
        if (!link || !isValid(link.spinner) || typeof $.RegisterEventHandler !== "function") {
            return;
        }
        // Once per pass: the handlers of a context that died may be gone.
        if (!link.listening) {
            $.RegisterEventHandler("ImageLoaded", image, end);
            $.RegisterEventHandler("ImageFailedLoad", image, end);
            link.listening = true;
        }
        load = {pass: link.pass, spinner: link.spinner};
        image.__showrankBarebonesRankLoad = load;
        setShown(link.spinner, true);
        schedule(RANK_LOAD_LIMIT, function () {
            if (isValid(image) && image.__showrankBarebonesRankLoad === load) {
                endRankLoad(image);
            }
        });
    }
    function setRankImage(record, account) {
        var image;
        if (!record || !isValid(record.rankImage)) {
            return;
        }
        image = record.rankImage;
        try {
            if (showRankBadge(image, account && rankBadgeBox(image) ? matchRanks(image)[account] : null)) {
                endRankLoad(image);
                if (image.visible !== false) {
                    image.SetImage("");
                    image.visible = false;
                }
                image.__showrankBarebonesRankAccount = null;
                image.__showrankBarebonesRankHero = record.hero || "";
                return;
            }
            // Presentation cache only: accounts are authorized by the caller, never by this image.
            if (!account) {
                endRankLoad(image);
                if (image.__showrankBarebonesRankAccount || image.visible !== false) {
                    image.SetImage("");
                }
                image.__showrankBarebonesRankAccount = null;
                image.__showrankBarebonesRankHero = "";
            } else {
                if (image.__showrankBarebonesRankAccount !== account) {
                    if (image.__showrankBarebonesRankAccount) {
                        image.visible = false;
                        image.SetImage("");
                    }
                    image.__showrankBarebonesRankAccount = null;
                    startRankLoad(image);
                    image.SetImage(rankImageUrl(account));
                    image.__showrankBarebonesRankAccount = account;
                }
                image.__showrankBarebonesRankHero = record.hero || "";
            }
            if (image.visible !== !!account) {
                image.visible = !!account;
            }
        } catch (ignore) {
            try {
                image.visible = false;
                image.__showrankBarebonesRankAccount = null;
            } catch (ignoreReset) {
            }
        }
    }
    function setTeamAverageImage(image, url, rank) {
        url = isValid(image) && showRankBadge(image, rank || null) ? "" : url;
        url = typeof url === "string" ? url: "";
        if (!isValid(image)) {
            return false;
        }
        try {
            if (image.__showrankBarebonesAverageUrl !== url) {
                if (url || image.__showrankBarebonesAverageUrl) {
                    image.SetImage(url);
                }
                image.__showrankBarebonesAverageUrl = url;
            }
            return !!url || !!rank;
        } catch (ignore) {
            return false;
        }
    }
    function clearTeamAverages(documentRoot) {
        setTeamAverageImage(findChild(documentRoot, "ShowRankBarebonesAverageFriendlyImage", "Image"));
        setTeamAverageImage(findChild(documentRoot, "ShowRankBarebonesAverageEnemyImage", "Image"));
    }
    function rankTarget(panel, id) {
        var rankImage = findChild(panel, id, "Image");
        return isValid(rankImage) ? {
            rankImage: rankImage
        } : null;
    }
    function clearTopbarRecords(records) {
        var index;
        for (index = 0; records && index < records.length; index += 1) {
            setRankImage(records[index], null);
        }
    }
    function clearTopbars(shared) {
        var roots;
        var index;
        var target;
        if (!shared) {
            return;
        }
        roots = findByClass(shared.documentRoot, TOPBAR_PLAYER_CLASS);
        for (index = 0; roots && index < roots.length; index += 1) {
            target = rankTarget(roots[index], "ShowRankBarebonesTopbarRankImage");
            if (target) {
                setRankImage(target, null);
            }
        }
        clearTeamAverages(shared.documentRoot);
        shared.escapeRendered = false;
    }
    function releaseEscapeSession(shared) {
        var session = shared && shared.escape;
        if (!session) {
            return;
        }
        session.roster = null;
        session.lastPlan = null;
        session.root = null;
        session.shared = null;
        shared.escape = null;
    }
    function resetProbeCache(shared) {
        if (!shared) {
            return;
        }
        if (shared.completedRoster || shared.escape || shared.escapeRendered) {
            clearTopbars(shared);
        }
        shared.completedRoster = null;
        shared.matchAccounts = null;
        shared.matchRanks = null;
        shared.matchAveraged = false;
        clearParty(shared);
        shared.escapeOpenLatched = false;
        shared.escapeRoot = null;
        if (shared.escape) {
            shared.escapeToken += 1;
            releaseEscapeSession(shared);
        }
    }
    function getState(panel) {
        var documentRoot = getDocumentRoot(panel);
        var shared;
        if (!documentRoot) {
            return null;
        }
        try {
            shared = documentRoot.__showrank_barebones_state_v1;
            if (!shared) {
                shared = {
                    escapeToken: 0,
                    escapeOpenLatched: false,
                    escape: null,
                    escapeRoot: null,
                    completedRoster: null,
                    matchRoster: null,
                    matchAccounts: null,
                    matchRanks: null,
                    matchAveraged: false,
                    topbarRanks: "",
                    party: null,
                    escapeRendered: false,
                    // [no-missing: cut begin]
                    missingSessionToken: 0,
                    missingLeaderToken: 0,
                    missingLeaderPulse: 0,
                    missingRunning: false,
                    missingChecks: 0,
                    missingLeaderRoot: null,
                    missingWatchToken: 0,
                    missingWatchRoot: null,
                    missingRecords: [],
                    missingNotificationRoot: null
                    // [no-missing: cut end]
                };
                documentRoot.__showrank_barebones_state_v1 = shared;
            }
            // [no-missing: cut begin]
            var c, name, t;
            t = Object.prototype.toString;
            c = {
                missingSessionToken: 0,
                missingLeaderToken: 0,
                missingLeaderPulse: 0,
                missingWatchToken: 0,
                missingChecks: 0
            };
            for (name in c)if (typeof shared[name] !== "number" || !isFinite(shared[name])) {
                shared[name] = 0;
            }
            if (typeof shared.missingRunning !== "boolean") {
                shared.missingRunning = false;
            }
            if (!shared.missingRecords || t.call(shared.missingRecords) !== "[object Array]") {
                shared.missingRecords = [];
            }
            if (!isValid(shared.missingLeaderRoot)) {
                shared.missingLeaderRoot = null;
            }
            if (!isValid(shared.missingNotificationRoot)) {
                shared.missingNotificationRoot = null;
            }
            // [no-missing: cut end]
            shared.documentRoot = documentRoot;
            if (isHideoutDocumentRoot(documentRoot)) {
                resetProbeCache(shared);
            }
            return shared;
        } catch (ignore) {
            return null;
        }
    }
    function resolveProfileAccount(record) {
        var identity;
        if (!record || !isValid(record.root) || !isValid(record.accountLabel)) {
            return null;
        }
        identity = viewedProfileIdentityPolicy.resolve({
            value: readText(record.accountLabel),
            format: "account"
        }, [
            {
                value: isValid(record.contextAccountLabel) ? readText(record.contextAccountLabel) : "",
                format: "account"
            },
            {
                value: readAttribute(record.root, "accountid"),
                format: "account"
            },
            {
                value: readAttribute(record.root, "steamid"),
                format: "identity"
            }
        ]);
        return identity.state === "valid" ? identity.account : null;
    }
    function openStatlocker(record) {
        var account = resolveProfileAccount(record);
        var url;
        if (!account) {
            return false;
        }
        url = STATLOCKER_MATCHES_URL_PREFIX + encodeURIComponent(account) + STATLOCKER_MATCHES_URL_SUFFIX;
        try {
            $.DispatchEvent("ExternalBrowserGoToURL", url);
            return true;
        } catch (ignore) {
            return false;
        }
    }
    function showAccountProfile(account) {
        if (!account) {
            return false;
        }
        try {
            $.DispatchEvent("CitadelShowProfilePageForAccount", Number(account));
            return true;
        } catch (ignore) {
            return false;
        }
    }
    function openPlayerProfile(record) {
        return showAccountProfile(resolveProfileAccount(record));
    }
    // The scoreboard sets each CitadelUserName from its row's account (0 for bots);
    // the native `accountid` getter is primary, the XML attribute only a fallback.
    function scoreboardNameAccount(name) {
        var native = null;
        var attribute;
        if (!isValid(name)) {
            return null;
        }
        try {
            native = name.accountid;
        } catch (ignore) {
            native = null;
        }
        native = typeof native === "number" ? String(native) : (typeof native === "string" ? native : "");
        attribute = readAttribute(name, "accountid") || "";
        if (native && attribute && native !== attribute) {
            return null;
        }
        return canonicalAccountOrNull(native || attribute);
    }
    function bindScoreboardName(name) {
        var linked = !!scoreboardNameAccount(name);
        try {
            if (linked !== name.BHasClass(SCOREBOARD_LINK_CLASS)) {
                if (linked) {
                    name.AddClass(SCOREBOARD_LINK_CLASS);
                } else {
                    name.RemoveClass(SCOREBOARD_LINK_CLASS);
                }
            }
            name.SetPanelEvent("onactivate", function () {
                showAccountProfile(scoreboardNameAccount(name));
            });
        } catch (ignore) {}
    }
    function bindScoreboardNames(board) {
        var names;
        var index;
        try {
            names = board.FindChildrenWithClassTraverse(SCOREBOARD_NAME_CLASS);
        } catch (ignore) {
            return;
        }
        for (index = 0; names && index < names.length; index += 1) {
            if (isValid(names[index])) {
                bindScoreboardName(names[index]);
            }
        }
    }
    function copyAccountId(record) {
        var account = resolveProfileAccount(record);
        if (!account) {
            return false;
        }
        try {
            $.DispatchEvent("CopyStringToClipboard", account, account);
            return true;
        } catch (ignore) {
            return false;
        }
    }
    function profileRecordIsValid(record) {
        return !!(record && isValid(record.root) && isValid(record.accountLabel) && isValid(record.rankImage));
    }
    function refreshProfile(record) {
        var account;
        if (record && isValid(record.root) && isValid(record.rankImage)) {
            account = resolveProfileAccount(record);
            setRankImage(record, account);
            logCardAccount(record, account);
        }
    }
    function refreshTopbar(record) {
        var hero;
        if (!record || !isValid(record.root) || !isValid(record.rankImage)) {
            return "";
        }
        hero = isValid(record.heroLabel) ? normalizeHero(readText(record.heroLabel)): "";
        if (record.hero !== hero || !hero) {
            try {
                if (!hero || record.rankImage.__showrankBarebonesRankHero !== hero) {
                    setRankImage(record, null);
                }
            } catch (ignore) {
                setRankImage(record, null);
            }
            record.hero = hero;
        }
        return hero;
    }
    function schedule(delay, callback) {
        $.Schedule(delay, callback);
    }
    // [no-missing: cut begin]
    function getMissingNotificationRoot(shared) {
        var root;
        if (!shared) {
            return null;
        }
        root = shared.missingNotificationRoot;
        if (!isValid(root)) {
            root = shared.documentRoot;
            if (isValid(root) && root.id !== MISSING_NOTIFICATION_ROOT_ID) {
                root = findChild(root, MISSING_NOTIFICATION_ROOT_ID);
            }
            shared.missingNotificationRoot = isValid(root) ? root: null;
        }
        return shared.missingNotificationRoot;
    }
    function getMissingToastState(root) {
        var state;
        if (!isValid(root)) {
            return null;
        }
        try {
            state = root.__showrank_barebones_missing_toast_state_v2;
            if (!state) {
                state = {
                    refreshScheduled: false,
                    refreshProminent: false,
                    activeHeroes: [],
                    activeHeroKeys: Object.create(null),
                    toastToken: 0,
                    toast: null
                };
                root.__showrank_barebones_missing_toast_state_v2 = state;
            }
            return state;
        } catch (ignore) {
            return null;
        }
    }
    function missingToastIsCurrent(root, state, toast, token) {
        try {
            return !!(isValid(root) && root.__showrank_barebones_missing_toast_state_v2 === state &&
                state.toast === toast && state.toastToken === token && isValid(toast.panel));
        } catch (ignore) {
            return false;
        }
    }
    function setMissingToastIcons(toast, heroes) {
        var icons = toast.icons;
        var index;
        var icon;
        var file;
        for (index = 0; index < icons.length; index += 1) {
            try {
                if (isValid(icons[index]) && icons[index].DeleteAsync) {
                    icons[index].DeleteAsync(0);
                }
            } catch (ignore) {
            }
        }
        toast.icons = [];
        for (index = 0; index < heroes.length; index += 1) {
            file = MISSING_HERO_ICON_FILES[heroes[index]];
            if (typeof file !== "string") {
                continue;
            }
            icon = null;
            try {
                icon = $.CreatePanel("Image", toast.iconRow, "");
                icon.AddClass("ShowRankBarebonesMissingToastIcon");
                icon.hittest = false;
                icon.SetImage(MISSING_HERO_ICON_URL_PREFIX + file);
                toast.icons.push(icon);
            } catch (ignore) {
                try {
                    if (isValid(icon) && icon.DeleteAsync) {
                        icon.DeleteAsync(0);
                    }
                } catch (ignoreDelete) {
                }
            }
        }
        try {
            toast.iconRow.visible = toast.icons.length > 0;
        } catch (ignore) {
        }
    }
    function hideMissingToast(root, state, release) {
        var toast = state && state.toast;
        var token;
        if (!isValid(toast && toast.panel)) {
            if (state) {
                state.toast = null;
            }
            if (release && isValid(root)) {
                root.__showrank_barebones_missing_toast_state_v2 = null;
            }
            return;
        }
        state.toastToken += 1;
        token = state.toastToken;
        setPanelClass(toast.panel, MISSING_TOAST_AGED_CLASS, false);
        setPanelClass(toast.panel, MISSING_TOAST_EXPIRED_CLASS, true);
        schedule(MISSING_TOAST_DELETE_DELAY, function () {
            if (!missingToastIsCurrent(root, state, toast, token)) {
                return;
            }
            try {
                if (isValid(toast.panel) && toast.panel.DeleteAsync) {
                    toast.panel.DeleteAsync(0);
                }
            } catch (ignore) {
            }
            state.toast = null;
            if (release) {
                try {
                    root.__showrank_barebones_missing_toast_state_v2 = null;
                } catch (ignoreRelease) {
                }
            }
        });
    }
    function showMissingToast(root, state, heroes, prominent) {
        var toast = state.toast;
        var token;
        var title;
        if (!isValid(toast && toast.panel)) {
            try {
                toast = {
                    panel: $.CreatePanel("Panel", root, MISSING_TOAST_ID),
                    icons: []
                };
                toast.panel.AddClass("GenericAnnouncement");
                toast.panel.hittest = false;
                title = $.CreatePanel("Label", toast.panel, "");
                title.AddClass("AnnouncementTitle");
                title.text = "ENEMY MISSING";
                toast.iconRow = $.CreatePanel("Panel", toast.panel, "");
                toast.iconRow.AddClass("ShowRankBarebonesMissingToastIcons");
                state.toast = toast;
                prominent = true;
            } catch (ignore) {
                try {
                    if (isValid(toast && toast.panel) && toast.panel.DeleteAsync) {
                        toast.panel.DeleteAsync(0);
                    }
                } catch (ignoreDelete) {
                }
                state.toast = null;
                return;
            }
        }
        setMissingToastIcons(toast, heroes);
        setPanelClass(toast.panel, MISSING_TOAST_EXPIRED_CLASS, false);
        if (!prominent) {
            return;
        }
        state.toastToken += 1;
        token = state.toastToken;
        setPanelClass(toast.panel, MISSING_TOAST_AGED_CLASS, false);
        if (!panelHasClass(toast.panel, MISSING_TOAST_VISIBLE_CLASS)) {
            schedule(MISSING_TOAST_REVEAL_DELAY, function () {
                if (missingToastIsCurrent(root, state, toast, token)) {
                    setPanelClass(toast.panel, MISSING_TOAST_VISIBLE_CLASS, true);
                }
            });
        }
        schedule(MISSING_TOAST_DURATION, function () {
            if (missingToastIsCurrent(root, state, toast, token)) {
                setPanelClass(toast.panel, MISSING_TOAST_AGED_CLASS, true);
            }
        });
    }
    function scheduleMissingToastRefresh(root, state, prominent) {
        state.refreshProminent = state.refreshProminent || !!prominent;
        if (state.refreshScheduled) {
            return;
        }
        state.refreshScheduled = true;
        schedule(0, function () {
            var show;
            if (!isValid(root) || root.__showrank_barebones_missing_toast_state_v2 !== state ||
                !state.refreshScheduled) {
                return;
            }
            state.refreshScheduled = false;
            show = state.refreshProminent;
            state.refreshProminent = false;
            if (state.activeHeroes.length) {
                showMissingToast(root, state, state.activeHeroes, show);
            } else {
                hideMissingToast(root, state, false);
            }
        });
    }
    function rememberMissingHero(record, hero) {
        record.missingActiveKey = hero;
        try {
            record.root.__showrank_barebones_missing_active_key = hero;
        } catch (ignore) {
        }
    }
    function removeMissingHero(state, hero) {
        var index;
        if (!state.activeHeroKeys[hero]) {
            return false;
        }
        delete state.activeHeroKeys[hero];
        for (index = state.activeHeroes.length - 1; index >= 0; index -= 1) {
            if (state.activeHeroes[index] === hero) {
                state.activeHeroes.splice(index, 1);
            }
        }
        return true;
    }
    function activateMissingHero(shared, record) {
        var root = getMissingNotificationRoot(shared);
        var state = getMissingToastState(root);
        var heroes = findByClass(record && record.root, "HeroName");
        var hero = heroes && heroes.length === 1 ? normalizeHero(readText(heroes[0])): "";
        if (!state || !hero) {
            return;
        }
        rememberMissingHero(record, hero);
        if (!state.activeHeroKeys[hero]) {
            state.activeHeroKeys[hero] = true;
            state.activeHeroes.push(hero);
        }
        scheduleMissingToastRefresh(root, state, true);
    }
    function deactivateMissingHero(shared, record) {
        var hero = record && record.missingActiveKey;
        var root;
        var state;
        if (!hero && record && isValid(record.root)) {
            try {
                hero = record.root.__showrank_barebones_missing_active_key || "";
            } catch (ignore) {
            }
        }
        if (!hero) {
            return;
        }
        rememberMissingHero(record, "");
        root = getMissingNotificationRoot(shared);
        state = getMissingToastState(root);
        if (state && removeMissingHero(state, hero)) {
            scheduleMissingToastRefresh(root, state, false);
        }
    }
    function setMissingActive(shared, record, active) {
        if (active) {
            activateMissingHero(shared, record);
        } else {
            deactivateMissingHero(shared, record);
        }
    }
    function parseGameClockSeconds(text) {
        var match;
        if (typeof text !== "string") {
            return null;
        }
        match = /^(-)?([0-9]+):([0-5][0-9])$/.exec(text.replace(/^\s+|\s+$/g, ""));
        return match ? match[1] ? 0: (Number(match[2]) * 60) + Number(match[3]): null;
    }
    function readMissingWindowSeconds(record) {
        var current = record && record.root;
        var parent;
        var clocks;
        var candidate;
        var index;
        var seconds;
        var depth = 0;
        if (!isValid(current)) {
            return null;
        }
        candidate = record.gameClockPanel;
        if (isValid(candidate)) {
            seconds = parseGameClockSeconds(readText(candidate));
            if (seconds !== null) {
                return seconds;
            }
        }
        while (isValid(current) && depth < 64) {
            candidate = findChild(current, "GameTime", "Label");
            clocks = candidate ? [candidate]: findByClass(current, "GameTime") || [];
            for (index = 0; index < clocks.length; index += 1) {
                seconds = parseGameClockSeconds(readText(clocks[index]));
                if (seconds !== null) {
                    record.gameClockPanel = clocks[index];
                    return seconds;
                }
            }
            try {
                parent = current.GetParent && current.GetParent();
            } catch (ignore) {
                parent = null;
            }
            if (!isValid(parent)) {
                break;
            }
            current = parent;
            depth += 1;
        }
        record.gameClockPanel = null;
        return null;
    }
    function resetMissingPlayer(shared, record, expired) {
        if (!record) {
            return;
        }
        expired = !!expired;
        if (isValid(record.root) && record.missingWindowExpired !== expired) {
            record.missingWindowExpired = expired;
            setPanelClass(record.root, MISSING_WINDOW_CLASS, expired);
        }
        setMissingActive(shared, record, false);
        record.missingHealthWasVisible = false;
    }
    function refreshMissingPlayer(shared, record, seconds) {
        var visible;
        var unavailable;
        if (!record || !record.active || !isValid(record.root)) {
            return false;
        }
        if (seconds === null) {
            resetMissingPlayer(shared, record, false);
            return true;
        }
        if (seconds >= MISSING_WINDOW_END_SECONDS) {
            resetMissingPlayer(shared, record, true);
            return true;
        }
        if (record.missingWindowExpired !== false) {
            record.missingWindowExpired = false;
            setPanelClass(record.root, MISSING_WINDOW_CLASS, false);
        }
        visible = panelHasClass(record.root, "HealthVisible");
        unavailable = panelHasClass(record.root, "Dead") || panelHasClass(record.root, "Disconnected");
        if (visible || unavailable) {
            setMissingActive(shared, record, false);
        }
        if (visible) {
            record.missingHealthWasVisible = true;
        } else if (!unavailable && record.missingHealthWasVisible) {
            record.missingHealthWasVisible = false;
            setMissingActive(shared, record, true);
        }
    }
    function compactMissingRecords(shared) {
        var records = shared && shared.missingRecords;
        var index = 0;
        var record;
        while (records && index < records.length) {
            record = records[index];
            if (record && record.active && isValid(record.root)) {
                index += 1;
                continue;
            }
            if (record) {
                setMissingActive(shared, record, false);
                record.active = false;
                if (record.root === shared.missingWatchRoot) {
                    shared.missingWatchRoot = null;
                }
            }
            records.splice(index, 1);
        }
        return records || [];
    }
    function stopMissingSession(shared) {
        var records;
        var root;
        var state;
        var index;
        if (!shared) {
            return;
        }
        records = shared.missingRecords || [];
        root = getMissingNotificationRoot(shared);
        for (index = 0; index < records.length; index += 1) {
            resetMissingPlayer(shared, records[index], records[index].missingWindowExpired === true);
        }
        state = getMissingToastState(root);
        if (state) {
            state.refreshScheduled = false;
            hideMissingToast(root, state, true);
        }
        shared.missingRecords = [];
        shared.missingNotificationRoot = null;
        shared.missingLeaderRoot = null;
        shared.missingWatchRoot = null;
        shared.missingRunning = false;
        shared.missingChecks = 0;
        shared.missingLeaderPulse = 0;
        shared.missingSessionToken += 1;
        shared.missingLeaderToken += 1;
    }
    function refreshMissingSession(shared) {
        var records = compactMissingRecords(shared);
        var leader;
        var seconds;
        var index;
        if (!shared || !isValid(shared.documentRoot) || !records.length) {
            stopMissingSession(shared);
            return false;
        }
        leader = isValid(shared.missingLeaderRoot) ? null: records[0];
        for (index = 0; !leader && index < records.length; index += 1) {
            if (records[index].root === shared.missingLeaderRoot) {
                leader = records[index];
            }
        }
        // The check budget covers one match: hideout ticks restart it, so a long hideout stay cannot shorten the next match's window.
        if (isHideoutDocumentRoot(shared.documentRoot)) {
            shared.missingChecks = 0;
            seconds = null;
        } else {
            seconds = readMissingWindowSeconds(leader || records[0]);
        }
        if (seconds !== null && seconds >= MISSING_WINDOW_END_SECONDS) {
            for (index = 0; index < records.length; index += 1) {
                resetMissingPlayer(shared, records[index], true);
            }
            stopMissingSession(shared);
            return false;
        }
        for (index = 0; index < records.length; index += 1) {
            refreshMissingPlayer(shared, records[index], seconds);
        }
        return shared.missingRunning;
    }
    function missingSessionIsCurrent(s, t) {
        return !!(s && s.missingRunning && s.missingSessionToken === t);
    }
    function missingRecordFor(records, root) {
        var index;
        for (index = 0; index < records.length; index += 1) {
            if (records[index].root === root) {
                return records[index];
            }
        }
        return null;
    }
    function pickMissingRecord(records, avoidRoot, currentRoot) {
        var count = records.length;
        var from = 0;
        var index;
        for (index = 0; index < count; index += 1) {
            if (records[index].root === currentRoot) {
                from = index + 1;
            }
        }
        for (index = 0; index < count; index += 1) {
            if (records[(from + index) % count].root !== avoidRoot) {
                return records[(from + index) % count];
            }
        }
        return records[from % count];
    }
    function launchMissingLeader(shared, record) {
        shared.missingLeaderRoot = record.root;
        shared.missingLeaderToken += 1;
        shared.missingLeaderPulse += 1;
        try {
            record.startLeader(shared);
        } catch (ignore) {
            startMissingLeader(shared);
        }
    }
    function launchMissingWatchdog(shared, record) {
        shared.missingWatchRoot = record.root;
        shared.missingWatchToken += 1;
        try {
            record.startWatchdog(shared);
        } catch (ignore) {
            startMissingWatchdog(shared);
        }
    }
    // `live` is a record whose context is known to be running (the one registering now); vacated roles go to it first.
    function ensureMissingChains(shared, records, replaceLeader, live) {
        var leader = replaceLeader ? null: missingRecordFor(records, shared.missingLeaderRoot);
        var watch = missingRecordFor(records, shared.missingWatchRoot);
        if (!leader) {
            launchMissingLeader(shared, live && live.root !== shared.missingWatchRoot ? live:
                pickMissingRecord(records, shared.missingWatchRoot, shared.missingLeaderRoot));
        }
        if (!watch || (watch.root === shared.missingLeaderRoot && records.length > 1)) {
            launchMissingWatchdog(shared, live && live.root !== shared.missingLeaderRoot ? live:
                pickMissingRecord(records, shared.missingLeaderRoot, shared.missingWatchRoot));
        }
    }
    function repairMissingChains(shared, replaceLeader) {
        var records = compactMissingRecords(shared);
        if (!shared.missingRunning || !records.length) {
            stopMissingSession(shared);
            return;
        }
        ensureMissingChains(shared, records, replaceLeader);
    }
    function startMissingLeader(shared) {
        var session = shared.missingSessionToken;
        var token = shared.missingLeaderToken;
        var root = shared.missingLeaderRoot;
        schedule(MISSING_WINDOW_RETRY_INTERVAL, function () {
            if (!missingSessionIsCurrent(shared, session) || shared.missingLeaderToken !== token ||
                shared.missingLeaderRoot !== root) {
                return;
            }
            if (!isValid(root)) {
                repairMissingChains(shared, true);
                return;
            }
            shared.missingChecks += 1;
            shared.missingLeaderPulse += 1;
            if (!refreshMissingSession(shared) || shared.missingChecks >= MISSING_WINDOW_MAX_RETRIES) {
                if (shared.missingRunning) {
                    stopMissingSession(shared);
                }
                return;
            }
            if (!shared.missingWatchRoot) {
                ensureMissingChains(shared, shared.missingRecords, false);
            }
            if (missingSessionIsCurrent(shared, session) && shared.missingLeaderToken === token &&
                shared.missingLeaderRoot === root) {
                startMissingLeader(shared);
            }
        });
    }
    function startMissingWatchdog(shared) {
        var session = shared.missingSessionToken;
        var token = shared.missingWatchToken;
        var root = shared.missingWatchRoot;
        var seenToken = shared.missingLeaderToken;
        var seenPulse = shared.missingLeaderPulse;
        function watchdogIsCurrent() {
            return missingSessionIsCurrent(shared, session) && shared.missingWatchToken === token &&
                shared.missingWatchRoot === root;
        }
        function watchdogTick() {
            var stalled;
            if (!watchdogIsCurrent()) {
                return;
            }
            if (!isValid(root)) {
                repairMissingChains(shared, false);
                return;
            }
            stalled = !isValid(shared.missingLeaderRoot) || (seenToken === shared.missingLeaderToken &&
                seenPulse === shared.missingLeaderPulse);
            seenToken = shared.missingLeaderToken;
            seenPulse = shared.missingLeaderPulse;
            if (stalled) {
                repairMissingChains(shared, true);
            }
            if (watchdogIsCurrent()) {
                schedule(MISSING_WATCHDOG_INTERVAL, watchdogTick);
            }
        }
        schedule(MISSING_WATCHDOG_INTERVAL, watchdogTick);
    }
    function newMissingRecord(root) {
        return {
            root: root,
            active: true,
            startLeader: startMissingLeader,
            startWatchdog: startMissingWatchdog
        };
    }
    function registerMissingRecord(shared, root) {
        var records;
        var record;
        if (!shared || !isValid(root)) {
            return;
        }
        if (!shared.missingRunning) {
            shared.missingSessionToken += 1;
            shared.missingRunning = true;
            shared.missingChecks = 0;
            shared.missingNotificationRoot = null;
            shared.missingLeaderRoot = null;
            shared.missingWatchRoot = null;
            record = newMissingRecord(root);
            shared.missingRecords = [record];
            if (refreshMissingSession(shared)) {
                ensureMissingChains(shared, shared.missingRecords, false);
            }
            return;
        }
        records = compactMissingRecords(shared);
        if (!records.length) {
            stopMissingSession(shared);
            registerMissingRecord(shared, root);
            return;
        }
        record = missingRecordFor(records, root);
        if (record) {
            // A root registers again only from a new script context; chains its old context held died with it.
            resetMissingPlayer(shared, record, false);
            record.active = true;
            record.startLeader = startMissingLeader;
            record.startWatchdog = startMissingWatchdog;
            if (shared.missingLeaderRoot === root) {
                shared.missingLeaderRoot = null;
            }
            if (shared.missingWatchRoot === root) {
                shared.missingWatchRoot = null;
            }
        } else {
            record = newMissingRecord(root);
            records.push(record);
            shared.missingRecords = records;
        }
        if (refreshMissingSession(shared) && record.active) {
            ensureMissingChains(shared, shared.missingRecords, false, record);
        }
    }
    // [no-missing: cut end]
    function startTopbarWatch(record) {
        var index;
        if (!record) {
            return;
        }
        refreshTopbar(record);
        for (index = 0; index < STARTUP_REFRESH_DELAYS.length; index += 1) {
            schedule(STARTUP_REFRESH_DELAYS[index], function () {
                refreshTopbar(record);
            });
        }
    }
    function continueProfileWatch(record, delays, token, index, elapsed) {
        if (index >= delays.length || !profileRecordIsValid(record)) {
            return;
        }
        schedule(delays[index] - elapsed, function () {
            if (token !== record.refreshToken || isHideoutDocumentRoot(record.root)) {
                return;
            }
            refreshProfile(record);
            continueProfileWatch(record, delays, token, index + 1, delays[index]);
        });
    }
    function continueProfileVerification(record, delays, token, index, elapsed) {
        var account;
        if (index >= delays.length || !profileRecordIsValid(record)) {
            return;
        }
        schedule(delays[index] - elapsed, function () {
            if (token !== record.refreshToken) {
                return;
            }
            account = resolveProfileAccount(record);
            if (account && account === record.stableAccount) {
                record.stableSamples += 1;
                if (record.stableSamples >= 2) {
                    setRankImage(record, account);
                }
            } else {
                if (record.stableAccount && account !== record.stableAccount) {
                    setRankImage(record, null);
                }
                record.stableAccount = account;
                record.stableSamples = account ? 1: 0;
            }
            continueProfileVerification(record, delays, token, index + 1, delays[index]);
        });
    }
    function continueHideoutProfileWatch(record, token, tick) {
        var delay;
        if (tick >= PROFILE_HOVER_MAX_TICKS || !profileRecordIsValid(record)) {
            return;
        }
        delay = tick < PROFILE_HOVER_FAST_TICKS ? PROFILE_HOVER_FAST_DELAY: PROFILE_HOVER_IDLE_DELAY;
        schedule(delay, function () {
            var account;
            var nextTick = tick + 1;
            if (token !== record.refreshToken) {
                return;
            }
            account = resolveProfileAccount(record);
            if (account !== record.stableAccount) {
                setRankImage(record, null);
                record.stableAccount = account;
                record.stableSamples = account ? 1: 0;
                nextTick = 0;
            } else if (account) {
                record.stableSamples += 1;
                if (record.stableSamples >= 2) {
                    setRankImage(record, account);
                }
            }
            continueHideoutProfileWatch(record, token, nextTick);
        });
    }
    function startProfileWatch(record, delays, retryOutside) {
        var token;
        if (!profileRecordIsValid(record)) {
            refreshProfile(record);
            return;
        }
        token = record.refreshToken + 1;
        record.refreshToken = token;
        if (retryOutside && !isHideoutDocumentRoot(record.root)) {
            refreshProfile(record);
            continueProfileWatch(record, delays, token, 0, 0);
            return;
        }
        record.stableAccount = null;
        record.stableSamples = 0;
        setRankImage(record, null);
        if (isHideoutDocumentRoot(record.root)) {
            continueHideoutProfileWatch(record, token, 0);
            return;
        }
        continueProfileVerification(record, delays, token, 0, 0);
    }
    function detectTopbarTeamSide(panel) {
        var current = panel;
        var depth = 0;
        var id;
        while (isValid(current) && depth < 32) {
            id = String(current.id || "");
            if (id === "TeamFriendly") {
                return "friendly";
            }
            if (id === "TeamEnemy") {
                return "enemy";
            }
            try {
                current = current.GetParent && current.GetParent();
            } catch (ignore) {
                current = null;
            }
            depth += 1;
        }
        return "";
    }
    function buildProfileRecord(panel) {
        var page = panel && panel.paneltype === "CitadelProfilePage";
        var accountLabel = findChild(panel, page ? "ShowRankBarebonesProfilePageAccount":
            "ShowRankBarebonesAccount", "Label");
        var contextAccountLabel = page ? null : findChild(panel, "ProfileStatsCommunityContextAccount", "Label");
        var rankImage = findChild(panel, page ? "ShowRankBarebonesProfilePageRankImage":
            "ShowRankBarebonesRankImage", "Image");
        return isValid(panel) && isValid(accountLabel) && isValid(rankImage) ? {
            root: panel,
            accountLabel: accountLabel,
            contextAccountLabel: contextAccountLabel,
            rankImage: rankImage,
            refreshToken: 0,
            stableAccount: null,
            stableSamples: 0
        } : null;
    }
    function buildTopbarRecord(panel, rankImage) {
        var heroLabels = findByClass(panel, "HeroName");
        var heroLabel = heroLabels && heroLabels.length === 1 ? heroLabels[0]: null;
        if (rankImage === undefined) {
            rankImage = findChild(panel, "ShowRankBarebonesTopbarRankImage", "Image");
        }
        return isValid(panel) && isValid(heroLabel) && isValid(rankImage) ? {
            root: panel,
            heroLabel: heroLabel,
            rankImage: rankImage,
            hero: "",
            teamSide: ""
        } : null;
    }
    function buildRowRecord(panel) {
        var heroLabel = findChild(panel, "ShowRankBarebonesRowHero", "Label");
        var mainContents = findChild(panel, "MainContents", "Panel");
        var rankImage = findChild(panel, "ShowRankBarebonesPlayerListRankImage", "Image");
        return isValid(panel) && isValid(heroLabel) && isValid(mainContents) && isValid(rankImage) ? {
            root: panel,
            heroLabel: heroLabel,
            mainContents: mainContents,
            rankImage: rankImage,
            account: null
        } : null;
    }
    function scanRecords(documentRoot, className, build) {
        var roots = findByClass(documentRoot, className);
        var records = [];
        var index;
        var record;
        if (roots === null) {
            return null;
        }
        for (index = 0; index < roots.length; index += 1) {
            record = build(roots[index]);
            if (record) {
                records.push(record);
            }
        }
        return records;
    }
    function currentRowHero(record) {
        return record && isValid(record.root) && isValid(record.heroLabel) && isValid(record.mainContents) &&
            isValid(record.rankImage) ? normalizeHero(readText(record.heroLabel)): "";
    }
    function scanEscapeRows(roots, preservedRows) {
        var rows = [];
        var index;
        var preservedIndex;
        var record;
        var hero;
        var target;
        var account;
        for (index = 0; roots && index < roots.length; index += 1) {
            record = buildRowRecord(roots[index]);
            hero = currentRowHero(record);
            account = null;
            for (preservedIndex = 0; hero && preservedRows && preservedIndex < preservedRows.length; preservedIndex += 1) {
                if (preservedRows[preservedIndex].root === roots[index] &&
                    preservedRows[preservedIndex].hero === hero) {
                    account = canonicalAccountOrNull(preservedRows[preservedIndex].account);
                    break;
                }
            }
            target = record || rankTarget(roots[index], "ShowRankBarebonesPlayerListRankImage");
            if (target && !account) {
                setRankImage(target, null);
            }
            if (hero) {
                record.hero = hero;
                record.account = account;
                rows.push(record);
            }
        }
        return rows;
    }
    function readTopbarEvidenceSnapshot(roots) {
        var candidates = [];
        var targets = [];
        var heroCounts = Object.create(null);
        var uniqueHeroCount = 0;
        var index;
        var record;
        var target;
        var hero;
        roots = roots || [];
        for (index = 0; index < roots.length; index += 1) {
            target = rankTarget(roots[index], "ShowRankBarebonesTopbarRankImage");
            if (target) {
                targets.push(target);
            }
            record = buildTopbarRecord(roots[index], target ? target.rankImage: null);
            if (!record) {
                continue;
            }
            hero = refreshTopbar(record);
            candidates.push(record);
            if (hero && !heroCounts[hero]) {
                heroCounts[hero] = true;
                uniqueHeroCount += 1;
            }
        }
        return {
            candidates: candidates,
            targets: targets,
            topbarCount: candidates.length,
            sideFactsRead: false,
            allTeamSidesKnown: false,
            readiness: {
                rankTargetsReady: candidates.length === roots.length && targets.length === roots.length,
                completeUniqueTopbarRoster: candidates.length > 0 && uniqueHeroCount === candidates.length,
                teamSidesReady: false
            }
        };
    }
    function hydrateTopbarSideEvidence(snapshot) {
        var candidates;
        var index;
        var side;
        var friendlyCount = 0;
        var enemyCount = 0;
        if (!snapshot || snapshot.sideFactsRead) {
            return !!(snapshot && snapshot.allTeamSidesKnown);
        }
        snapshot.sideFactsRead = true;
        snapshot.allTeamSidesKnown = true;
        candidates = snapshot.candidates;
        for (index = 0; index < candidates.length; index += 1) {
            side = detectTopbarTeamSide(candidates[index].root);
            candidates[index].teamSide = side;
            if (side === "friendly") {
                friendlyCount += 1;
            } else if (side === "enemy") {
                enemyCount += 1;
            } else {
                snapshot.allTeamSidesKnown = false;
            }
        }
        snapshot.readiness.teamSidesReady = snapshot.allTeamSidesKnown &&
            friendlyCount === TEAM_AVERAGE_ACCOUNTS && enemyCount === TEAM_AVERAGE_ACCOUNTS;
        return snapshot.allTeamSidesKnown;
    }
    function buildRosterReadModel(rows, topbarEvidence, completedRoster, cacheReplay) {
        var rowCounts = Object.create(null);
        var rowsByHero = Object.create(null);
        var seenRowAccounts = Object.create(null);
        var cachedAccounts = Object.create(null);
        var seenCachedAccounts = Object.create(null);
        var matches = [];
        var rowsUnique = true;
        var topbarsUnique = !!(topbarEvidence &&
            topbarEvidence.readiness.completeUniqueTopbarRoster);
        var rowsCoverTopbars = topbarsUnique;
        var cacheValid = !!(cacheReplay && topbarEvidence && completedRoster &&
            topbarEvidence.candidates.length === completedRoster.length);
        var index;
        var hero;
        var account;
        var row;
        var candidate;
        rows = rows || [];
        for (index = 0; index < rows.length; index += 1) {
            row = rows[index];
            hero = row.hero;
            rowCounts[hero] = (rowCounts[hero] || 0) + 1;
            if (rowCounts[hero] > 1) {
                rowsUnique = false;
            } else {
                rowsByHero[hero] = row;
            }
            account = canonicalAccountOrNull(row.account);
            if (account && seenRowAccounts[account]) {
                rowsUnique = false;
            } else if (account) {
                seenRowAccounts[account] = true;
            }
        }
        if (cacheValid) {
            for (index = 0; index < completedRoster.length; index += 1) {
                hero = normalizeHero(completedRoster[index].hero);
                account = canonicalAccountOrNull(completedRoster[index].account);
                if (!hero || !account || cachedAccounts[hero] || seenCachedAccounts[account]) {
                    cacheValid = false;
                    break;
                }
                cachedAccounts[hero] = account;
                seenCachedAccounts[account] = true;
            }
        }
        if (topbarEvidence) {
            for (index = 0; index < topbarEvidence.candidates.length; index += 1) {
                candidate = topbarEvidence.candidates[index];
                hero = candidate.hero;
                row = rowCounts[hero] === 1 ? rowsByHero[hero]: null;
                account = cacheReplay ? canonicalAccountOrNull(cachedAccounts[hero]):
                    canonicalAccountOrNull(row && row.account);
                if (!row && !cacheReplay) {
                    rowsCoverTopbars = false;
                }
                if (cacheReplay && !account) {
                    cacheValid = false;
                }
                matches.push({
                    hero: hero,
                    row: row,
                    topbar: candidate,
                    account: account
                });
            }
        } else {
            topbarsUnique = false;
            rowsCoverTopbars = false;
            cacheValid = false;
        }
        return {
            probes: rows,
            matches: matches,
            evidence: topbarEvidence,
            cacheReplay: !!cacheReplay,
            readiness: {
                available: !!topbarEvidence,
                supported: !!(topbarEvidence && topbarEvidence.readiness.rankTargetsReady &&
                    (topbarEvidence.topbarCount === 6 || topbarEvidence.topbarCount === 12)),
                rowsUnique: rowsUnique,
                topbarsUnique: topbarsUnique,
                rowsCoverTopbars: rowsCoverTopbars,
                cacheValid: cacheValid
            }
        };
    }
    function readRosterModel(shared, preservedRows, completedRoster, cacheReplay) {
        var documentRoot = shared && shared.documentRoot;
        var rowRoots = cacheReplay ? []: findByClass(documentRoot, PLAYER_ROW_CLASS);
        var topbarRoots = findByClass(documentRoot, TOPBAR_PLAYER_CLASS);
        var rows = scanEscapeRows(rowRoots, preservedRows);
        var topbarEvidence = topbarRoots === null ? null: readTopbarEvidenceSnapshot(topbarRoots);
        return buildRosterReadModel(rows, topbarEvidence, completedRoster, cacheReplay);
    }
    function escapeReadinessDecision(step) {
        var decision = {
            step: step,
            mayStartPreload: step === "start_preload",
            mayProbeRows: step === "probe_rows",
            shouldReplayCache: step === "replay_cache",
            shouldScheduleRetry: step === "wait_roster",
            shouldFinish: step === "finish",
            shouldStop: step === "source_blocked" || step === "transition_stop"
        };
        return decision;
    }
    function classifyEscapeReadiness(input) {
        var source = String(input && input.source || "");
        var phase = String(input && input.phase || "");
        var readiness = input && input.rosterReadiness;
        var decision;
        if (source !== "escape_open" && source !== "escape_out" && source !== "escape_continue") {
            source = "passive";
        }
        decision = escapeReadinessDecision("source_blocked");
        if (source === "passive") {
            return decision;
        }
        if (!input || input.transition !== "active") {
            return escapeReadinessDecision("transition_stop");
        }
        if (phase === "open") {
            if (source !== "escape_open") {
                return decision;
            }
            if (input.rootChanged) {
                return escapeReadinessDecision("replace_root");
            }
            if (!input.menuOpen) {
                return escapeReadinessDecision("transition_stop");
            }
            if (input.hasCache) {
                return escapeReadinessDecision("replay_cache");
            }
            if (input.latched) {
                return escapeReadinessDecision("runtime_idle");
            }
            return escapeReadinessDecision("start_preload");
        }
        if (phase === "close") {
            if (source !== "escape_out") {
                return decision;
            }
            return escapeReadinessDecision(input.menuOpen ? "runtime_idle": "transition_stop");
        }
        if (source !== "escape_continue") {
            return decision;
        }
        if (phase === "collect") {
            if (input.started) {
                return escapeReadinessDecision("runtime_idle");
            }
            if (Number(input.attempt) >= Number(input.retryLimit) ||
                Number(input.probeCount) > 0 && (!readiness || !readiness.available ||
                    !readiness.supported || readiness.rowsCoverTopbars)) {
                return escapeReadinessDecision("probe_rows");
            }
            return escapeReadinessDecision("wait_roster");
        }
        if (phase === "probe") {
            if (input.finished) {
                return escapeReadinessDecision("runtime_idle");
            }
            if (Number(input.probeIndex) >= Number(input.probeCount)) {
                return escapeReadinessDecision("finish");
            }
            return escapeReadinessDecision("probe_rows");
        }
        if (phase === "result") {
            if (input.invalid || input.complete ||
                Number(input.probeIndex) >= Number(input.probeCount)) {
                return escapeReadinessDecision("finish");
            }
            return escapeReadinessDecision("probe_rows");
        }
        if (phase === "finish") {
            return escapeReadinessDecision("finish");
        }
        return decision;
    }
    function snapshotProfiles(documentRoot) {
        var profiles = scanRecords(documentRoot, PROFILE_CARD_CLASS, buildProfileRecord) || [];
        var index;
        for (index = 0; index < profiles.length; index += 1) {
            profiles[index].accountAtSnapshot = resolveProfileAccount(profiles[index]);
        }
        return profiles;
    }
    function changedProfileAccount(documentRoot, snapshot) {
        var profiles = scanRecords(documentRoot, PROFILE_CARD_CLASS, buildProfileRecord) || [];
        var index;
        var snapshotIndex;
        var beforeIndex;
        var account;
        var accepted = null;
        var count = 0;
        for (index = 0; index < profiles.length; index += 1) {
            snapshotIndex = - 1;
            for (beforeIndex = 0; beforeIndex < snapshot.length; beforeIndex += 1) {
                if (snapshot[beforeIndex].root === profiles[index].root) {
                    snapshotIndex = beforeIndex;
                    break;
                }
            }
            account = resolveProfileAccount(profiles[index]);
            if (account && (snapshotIndex < 0 || account !== snapshot[snapshotIndex].accountAtSnapshot)) {
                accepted = account;
                count += 1;
                if (count > 1) {
                    return null;
                }
            }
        }
        return count === 1 ? accepted: null;
    }
    var escapeHideoutMemo = null;
    function escapeHideoutRoot(panel) {
        var memo = escapeHideoutMemo;
        var index;
        var value;
        if (!memo) {
            return isHideoutDocumentRoot(panel);
        }
        for (index = 0; index < memo.panels.length; index += 1) {
            if (memo.panels[index] === panel) {
                return memo.values[index];
            }
        }
        value = isHideoutDocumentRoot(panel);
        memo.panels.push(panel);
        memo.values.push(value);
        return value;
    }
    function inEscapeTurn(fn) {
        if (escapeHideoutMemo) {
            return fn();
        }
        escapeHideoutMemo = {panels: [], values: []};
        try {
            return fn();
        } finally {
            escapeHideoutMemo = null;
        }
    }
    function escapeIsCurrent(session, token) {
        var shared = session && session.shared;
        return !!(shared && shared.escape === session && shared.escapeToken === token &&
            !escapeHideoutRoot(shared.documentRoot) && isValid(session.root) && isEscapeMenuOpen(session.root));
    }
    function scheduleEscape(delay, session, token, callback) {
        schedule(delay, function () {
            var shared = session.shared;
            inEscapeTurn(function () {
                if (escapeIsCurrent(session, token)) {
                    callback();
                } else if (shared && shared.escape === session && shared.escapeToken === token) {
                    shared.escapeOpenLatched = false;
                    shared.escapeRoot = null;
                    shared.escapeToken += 1;
                    releaseEscapeSession(shared);
                    closePlayerCards();
                }
            });
        });
    }
    function closePlayerCards() {
        try {
            if (typeof DismissAllContextMenus === "function") {
                DismissAllContextMenus();
            } else {
                $.DispatchEvent("DismissAllContextMenus");
            }
        } catch (ignoreDismiss) {
        }
        try {
            if (typeof DropInputFocus === "function") {
                DropInputFocus();
            } else {
                $.DispatchEvent("DropInputFocus");
            }
        } catch (ignoreFocus) {
        }
    }
    function sessionIsCurrent(session) {
        return session.cacheReplay ? isValid(session.root) && isEscapeMenuOpen(session.root) &&
            !escapeHideoutRoot(session.root): escapeIsCurrent(session, session.token);
    }
    function rosterTopbarTargets(roster) {
        return roster && roster.evidence ? roster.evidence.targets: null;
    }
    function setRosterAccount(roster, hero, account) {
        var index;
        account = canonicalAccountOrNull(account);
        if (!roster || !hero || !account) {
            return false;
        }
        for (index = 0; index < roster.probes.length; index += 1) {
            if (roster.probes[index].hero === hero) {
                roster.probes[index].account = account;
            }
        }
        for (index = 0; index < roster.matches.length; index += 1) {
            if (roster.matches[index].hero === hero) {
                roster.matches[index].account = account;
            }
        }
        return true;
    }
    function planTeamAverages(roster, writes, documentRoot) {
        var accounts = {
            friendly: [],
            enemy: []
        };
        var seen = {
            friendly: Object.create(null),
            enemy: Object.create(null)
        };
        var index;
        var side;
        var account;
        var friendlyImage;
        var enemyImage;
        if (!roster || roster.matches.length !== 12 || writes.length !== 12) {
            return null;
        }
        if (!hydrateTopbarSideEvidence(roster.evidence) ||
            !roster.evidence.readiness.teamSidesReady) {
            return null;
        }
        for (index = 0; index < writes.length; index += 1) {
            side = writes[index].record.teamSide;
            account = writes[index].account;
            if ((side !== "friendly" && side !== "enemy") || seen[side][account]) {
                return null;
            }
            seen[side][account] = true;
            accounts[side].push(account);
        }
        if (accounts.friendly.length !== TEAM_AVERAGE_ACCOUNTS || accounts.enemy.length !== TEAM_AVERAGE_ACCOUNTS) {
            return null;
        }
        friendlyImage = findChild(documentRoot, "ShowRankBarebonesAverageFriendlyImage", "Image");
        enemyImage = findChild(documentRoot, "ShowRankBarebonesAverageEnemyImage", "Image");
        if (!isValid(friendlyImage) || !isValid(enemyImage)) {
            return null;
        }
        return {
            friendlyImage: friendlyImage,
            enemyImage: enemyImage,
            friendlyUrl: teamAverageImageUrl(accounts.friendly),
            enemyUrl: teamAverageImageUrl(accounts.enemy),
            friendlyRank: averageRank(documentRoot, accounts.friendly),
            enemyRank: averageRank(documentRoot, accounts.enemy)
        };
    }
    function cacheRosterWrites(roster, writes, complete) {
        var cached = [];
        var index;
        if (!complete || !roster.readiness.supported) {
            return null;
        }
        for (index = 0; index < writes.length; index += 1) {
            cached.push({
                hero: writes[index].hero,
                account: writes[index].account
            });
        }
        return cached.length === roster.matches.length ? cached: null;
    }
    function planRosterWrites(session, terminal) {
        var roster = session && session.roster;
        var seenAccounts = Object.create(null);
        var writes = [];
        var complete = true;
        var index;
        var match;
        var record;
        var account;
        if (!sessionIsCurrent(session) || !roster || !roster.readiness.available) {
            return {
                stale: true
            };
        }
        if (!roster.readiness.topbarsUnique || !roster.readiness.rowsUnique ||
            roster.cacheReplay && !roster.readiness.cacheValid) {
            return {
                invalid: true
            };
        }
        for (index = 0; index < roster.matches.length; index += 1) {
            match = roster.matches[index];
            record = match.topbar;
            if (!isValid(record.root) || !isValid(record.heroLabel) || !isValid(record.rankImage)) {
                return {
                    stale: true
                };
            }
            account = canonicalAccountOrNull(match.account);
            if (!roster.cacheReplay && !match.row) {
                complete = false;
                continue;
            }
            if (!account) {
                complete = false;
                continue;
            }
            if (seenAccounts[account]) {
                return {
                    invalid: true
                };
            }
            if (!roster.cacheReplay && match.row.account !== account) {
                return {
                    stale: true
                };
            }
            seenAccounts[account] = true;
            writes.push({
                record: record,
                row: match.row,
                hero: match.hero,
                account: account
            });
        }
        if (!terminal && (!complete || !roster.readiness.supported)) {
            return {
                waiting: true
            };
        }
        return {
            writes: writes,
            complete: complete,
            cached: cacheRosterWrites(roster, writes, complete),
            average: complete ? planTeamAverages(roster, writes, session.shared.documentRoot): null
        };
    }
    function rosterPlanIsCurrent(session, plan) {
        var index;
        var record;
        var row;
        if (!sessionIsCurrent(session)) {
            return false;
        }
        for (index = 0; index < plan.writes.length; index += 1) {
            record = plan.writes[index].record;
            row = plan.writes[index].row;
            if (!isValid(record.root) || !isValid(record.heroLabel) || !isValid(record.rankImage) ||
                normalizeHero(readText(record.heroLabel)) !== plan.writes[index].hero ||
                !session.roster.cacheReplay && currentRowHero(row) !== plan.writes[index].hero ||
                plan.average && !session.roster.cacheReplay && detectTopbarTeamSide(record.root) !== record.teamSide) {
                return false;
            }
        }
        return !plan.average || (isValid(plan.average.friendlyImage) && isValid(plan.average.enemyImage));
    }
    function applyRosterPlan(session, terminal) {
        var plan = planRosterWrites(session, terminal);
        var index;
        if (plan.stale || !plan.waiting && !plan.invalid && !rosterPlanIsCurrent(session, plan)) {
            return "stale";
        }
        if (plan.waiting) {
            return "waiting";
        }
        if (plan.invalid) {
            clearTopbarRecords(rosterTopbarTargets(session.roster));
            clearTeamAverages(session.shared.documentRoot);
            return "invalid";
        }
        for (index = 0; index < plan.writes.length; index += 1) {
            setRankImage(plan.writes[index].record, plan.writes[index].account);
        }
        if (plan.average) {
            setTeamAverageImage(plan.average.friendlyImage, plan.average.friendlyUrl, plan.average.friendlyRank);
            setTeamAverageImage(plan.average.enemyImage, plan.average.enemyUrl, plan.average.enemyRank);
        } else if (terminal) {
            clearTeamAverages(session.shared.documentRoot);
        }
        session.lastPlan = plan;
        if (plan.writes.length) {
            session.shared.escapeRendered = true;
        }
        return "applied";
    }
    function renderRoster(session, terminal) {
        var result = applyRosterPlan(session, terminal);
        var preservedRows;
        if (result !== "stale") {
            return result;
        }
        if (session.stalePlans >= 1) {
            clearTopbarRecords(rosterTopbarTargets(session.roster));
            clearTeamAverages(session.shared.documentRoot);
            return "invalid";
        }
        session.stalePlans += 1;
        preservedRows = !session.cacheReplay && session.roster ? session.roster.probes: null;
        session.roster = session.cacheReplay ?
            readRosterModel(session.shared, null, session.shared.completedRoster, true):
            readRosterModel(session.shared, preservedRows, null, false);
        result = applyRosterPlan(session, terminal);
        if (result === "stale") {
            clearTopbarRecords(rosterTopbarTargets(session.roster));
            clearTeamAverages(session.shared.documentRoot);
            return "invalid";
        }
        return result;
    }
    // Party markers: Steam friends on the same team, grouped by the hantu-raya party bridge page.
    // Only a complete, ancestry-proven twelve-player plan may request; results are validated against it.
    function compareAccounts(left, right) {
        return Number(left) - Number(right);
    }
    function partyRosterFromPlan(plan) {
        var roster = {
            key: "",
            friendly: [],
            enemy: [],
            sides: Object.create(null),
            heroes: Object.create(null),
            rows: Object.create(null)
        };
        var index;
        var write;
        var side;
        var account;
        if (!plan || !plan.complete || !plan.average || !plan.writes || plan.writes.length !== TEAM_AVERAGE_ACCOUNTS * 2) {
            return null;
        }
        for (index = 0; index < plan.writes.length; index += 1) {
            write = plan.writes[index];
            side = write.record && write.record.teamSide;
            account = canonicalAccountOrNull(write.account);
            if (!account || (side !== "friendly" && side !== "enemy") || roster.sides[account] || !write.hero) {
                return null;
            }
            roster.sides[account] = side;
            roster.heroes[account] = write.hero;
            roster.rows[account] = write.row || null;
            (side === "friendly" ? roster.friendly : roster.enemy).push(account);
        }
        if (roster.friendly.length !== TEAM_AVERAGE_ACCOUNTS || roster.enemy.length !== TEAM_AVERAGE_ACCOUNTS) {
            return null;
        }
        roster.friendly.sort(compareAccounts);
        roster.enemy.sort(compareAccounts);
        roster.key = roster.friendly.join(",") + "|" + roster.enemy.join(",");
        return roster;
    }
    function partyBridgeUrl(party) {
        return PARTY_BRIDGE_URL + "?protocol=" + PARTY_PROTOCOL + "&request=" + party.nonce +
            "&friendly=" + party.friendly.join(",") + "&enemy=" + party.enemy.join(",");
    }
    function resolvePartyBridge() {
        if (partyBridgeChecked) {
            return isValid(partyBridge) ? partyBridge : null;
        }
        partyBridgeChecked = true;
        partyBridge = isValid(root) ? findChild(root, PARTY_BRIDGE_ID, "CitadelHTMLPanel") : null;
        if (!isValid(partyBridge) || typeof partyBridge.SetURL !== "function" ||
            typeof $.RegisterEventHandler !== "function") {
            partyBridge = null;
            return null;
        }
        try {
            $.RegisterEventHandler("HTMLTitle", partyBridge, onPartyTitle);
            $.RegisterEventHandler("HTMLURLChanged", partyBridge, onPartyUrlChanged);
        } catch (ignore) {
            partyBridge = null;
        }
        return partyBridge;
    }
    function unloadPartyBridge(party) {
        var bridge = party && party.bridge;
        if (!party) {
            return;
        }
        party.bridge = null;
        try {
            if (isValid(bridge)) {
                bridge.SetURL("about:blank");
            }
        } catch (ignore) {
        }
    }
    function setPartyStack(row, size, colorIndex) {
        var stack = row.partyStack;
        var key = size >= 2 ? size + ":" + colorIndex : "";
        var index;
        if (!isValid(stack)) {
            stack = findChild(row.root, PARTY_STACK_ID, "Panel");
            row.partyStack = stack;
        }
        if (!isValid(stack) || (stack.__showrankBarebonesParty || "") === key) {
            return;
        }
        setPanelClass(stack, PARTY_ACTIVE_CLASS, !!key);
        for (index = 3; index <= PARTY_MAX_SIZE; index += 1) {
            setPanelClass(stack, PARTY_SIZE_CLASS_PREFIX + index, !!key && size >= index);
        }
        for (index = 0; index < PARTY_COLORS; index += 1) {
            setPanelClass(stack, PARTY_COLOR_CLASS_PREFIX + index, !!key && index === colorIndex);
        }
        stack.__showrankBarebonesParty = key;
    }
    function clearParty(shared) {
        var party = shared && shared.party;
        var account;
        var row;
        if (!party) {
            return;
        }
        unloadPartyBridge(party);
        for (account in party.rows) {
            row = party.rows[account];
            if (row && isValid(row.partyStack)) {
                setPartyStack(row, 0, 0);
            }
        }
        party.status = "cleared";
        shared.party = null;
    }
    function partyAccounts(party) {
        return party.friendly.concat(party.enemy);
    }
    function partyRowFor(party, account) {
        var row = party.rows[account];
        return row && currentRowHero(row) === party.heroes[account] ? row : null;
    }
    function rescanPartyRows(shared, party) {
        var records = scanRecords(shared.documentRoot, PLAYER_ROW_CLASS, buildRowRecord) || [];
        var accountsByHero = Object.create(null);
        var counts = Object.create(null);
        var heroes = [];
        var accounts = partyAccounts(party);
        var index;
        var hero;
        for (index = 0; index < accounts.length; index += 1) {
            accountsByHero[party.heroes[accounts[index]]] = accounts[index];
        }
        for (index = 0; index < records.length; index += 1) {
            hero = currentRowHero(records[index]);
            heroes.push(hero);
            counts[hero] = (counts[hero] || 0) + 1;
        }
        for (index = 0; index < records.length; index += 1) {
            hero = heroes[index];
            if (hero && counts[hero] === 1 && accountsByHero[hero]) {
                records[index].hero = hero;
                party.rows[accountsByHero[hero]] = records[index];
            }
        }
    }
    function renderParty(shared, party) {
        var sizes = Object.create(null);
        var colors = Object.create(null);
        var accounts = partyAccounts(party);
        var previous = [];
        var rows = [];
        var missing = false;
        var group;
        var index;
        var member;
        var assigned;
        for (index = 0; index < party.groups.length; index += 1) {
            group = party.groups[index];
            for (member = 0; member < group.length; member += 1) {
                sizes[group[member]] = group.length;
                colors[group[member]] = index % PARTY_COLORS;
            }
        }
        for (index = 0; index < accounts.length; index += 1) {
            if (party.rows[accounts[index]]) {
                previous.push(party.rows[accounts[index]]);
            }
            rows[index] = partyRowFor(party, accounts[index]);
            missing = missing || !rows[index];
        }
        if (missing && party.groups.length) {
            rescanPartyRows(shared, party);
            for (index = 0; index < accounts.length; index += 1) {
                rows[index] = rows[index] || partyRowFor(party, accounts[index]);
            }
        }
        // A reused row that no longer proves its account must not keep another player's stack.
        for (index = 0; index < previous.length; index += 1) {
            assigned = false;
            for (member = 0; member < rows.length && !assigned; member += 1) {
                assigned = !!rows[member] && rows[member].root === previous[index].root;
            }
            if (!assigned) {
                setPartyStack(previous[index], 0, 0);
            }
        }
        for (index = 0; index < accounts.length; index += 1) {
            if (rows[index]) {
                setPartyStack(rows[index], sizes[accounts[index]] || 0, colors[accounts[index]] || 0);
            }
        }
    }
    function readPartyGroups(value, party) {
        var toString = Object.prototype.toString;
        var used = Object.create(null);
        var groups = [];
        var group;
        var members;
        var side;
        var account;
        var index;
        var member;
        if (toString.call(value) !== "[object Array]" || value.length > TEAM_AVERAGE_ACCOUNTS) {
            return null;
        }
        for (index = 0; index < value.length; index += 1) {
            group = value[index];
            if (toString.call(group) !== "[object Array]" || group.length < 2 || group.length > PARTY_MAX_SIZE) {
                return null;
            }
            members = [];
            side = "";
            for (member = 0; member < group.length; member += 1) {
                account = typeof group[member] === "number" && group[member] % 1 === 0 ?
                    canonicalAccountOrNull(String(group[member])) : null;
                if (!account || !party.sides[account] || used[account] ||
                    (side && party.sides[account] !== side)) {
                    return null;
                }
                side = party.sides[account];
                used[account] = true;
                members.push(account);
            }
            groups.push(members.sort(compareAccounts));
        }
        return groups.sort(function (left, right) {
            return compareAccounts(left[0], right[0]);
        });
    }
    function acceptPartyTitle(shared, title) {
        var party = shared && shared.party;
        var payload;
        var groups;
        if (!party || party.status !== "loading" || typeof title !== "string" ||
            title.length > PARTY_TITLE_MAX_LENGTH || title.indexOf(PARTY_TITLE_PREFIX) !== 0) {
            return;
        }
        try {
            payload = JSON.parse(title.substring(PARTY_TITLE_PREFIX.length));
        } catch (ignore) {
            return;
        }
        if (!payload || payload.v !== PARTY_PROTOCOL || payload.request !== party.nonce) {
            return;
        }
        groups = payload.kind === "ok" ? readPartyGroups(payload.groups, party) : null;
        party.status = groups ? "ready" : "failed";
        party.groups = groups;
        unloadPartyBridge(party);
        if (groups) {
            renderParty(shared, party);
        }
    }
    function eventPayload(args) {
        var value = args.length > 1 ? args[1] : args[0];
        return typeof value === "string" ? value : "";
    }
    function onPartyTitle() {
        acceptPartyTitle(partyOwner, eventPayload(arguments));
    }
    function onPartyUrlChanged() {
        var url = eventPayload(arguments);
        var hash = url.indexOf("#");
        var title;
        if (url.indexOf(PARTY_BRIDGE_URL + "?") !== 0 || hash < 0) {
            return;
        }
        try {
            title = decodeURIComponent(url.substring(hash + 1));
        } catch (ignore) {
            return;
        }
        acceptPartyTitle(partyOwner, title);
    }
    function requestParty(shared, party) {
        var bridge = resolvePartyBridge();
        var nonce;
        if (!bridge) {
            party.status = "unavailable";
            return;
        }
        partySequence += 1;
        nonce = "r" + partySequence.toString(36) + "x" + Math.floor(Math.random() * 2147483647).toString(36);
        party.nonce = nonce;
        party.status = "loading";
        party.bridge = bridge;
        partyOwner = shared;
        try {
            bridge.SetURL(partyBridgeUrl(party));
        } catch (ignore) {
            party.status = "failed";
            party.bridge = null;
            return;
        }
        schedule(PARTY_TIMEOUT, function () {
            if (shared.party === party && party.status === "loading" && party.nonce === nonce) {
                party.status = "failed";
                unloadPartyBridge(party);
            }
        });
    }
    function updateParty(shared, plan) {
        var roster = partyRosterFromPlan(plan);
        var party = shared.party;
        var account;
        if (!roster) {
            clearParty(shared);
            return;
        }
        if (party && party.key === roster.key) {
            for (account in roster.rows) {
                if (roster.rows[account]) {
                    party.rows[account] = roster.rows[account];
                }
            }
            if (party.status === "ready") {
                renderParty(shared, party);
                return;
            }
            if (party.status === "loading" && isValid(party.bridge) && party.bridge === resolvePartyBridge()) {
                return;
            }
        } else {
            clearParty(shared);
            party = roster;
            party.status = "idle";
            party.groups = null;
            party.nonce = "";
            party.bridge = null;
            shared.party = party;
        }
        requestParty(shared, party);
    }
    function finishEscapePass(session) {
        var shared = session.shared;
        var intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "finish",
            transition: !session.finished && escapeIsCurrent(session, session.token) ? "active": "stale"
        });
        var result;
        if (!intent.shouldFinish) {
            return;
        }
        result = session.lastPlan && session.lastPlan.cached ? "applied": renderRoster(session, true);
        session.finished = true;
        shared.completedRoster = result === "applied" && session.lastPlan && session.lastPlan.cached ?
            session.lastPlan.cached: null;
        if (!shared.completedRoster) {
            clearTeamAverages(shared.documentRoot);
        }
        updateParty(shared, shared.completedRoster ? session.lastPlan : null);
        schedule(PROFILE_CONTEXT_CLOSE_DELAY, function () {
            if (shared.escapeToken === session.token) {
                closePlayerCards();
            }
        });
        releaseEscapeSession(shared);
    }
    function completeRowProbe(session, record, account) {
        var result;
        var intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "probe",
            transition: escapeIsCurrent(session, session.token) ? "active": "stale",
            finished: session.finished,
            probeIndex: session.index,
            probeCount: session.roster.probes.length
        });
        if (!intent.mayProbeRows) {
            if (intent.shouldFinish) {
                finishEscapePass(session);
            }
            return;
        }
        session.index += 1;
        account = canonicalAccountOrNull(account);
        if (account) {
            setRosterAccount(session.roster, record.hero, account);
            setRankImage(record, account);
            result = renderRoster(session, false);
        }
        intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "result",
            transition: "active",
            invalid: result === "invalid",
            complete: !!(session.lastPlan && session.lastPlan.cached),
            probeIndex: session.index,
            probeCount: session.roster.probes.length
        });
        if (intent.shouldFinish) {
            finishEscapePass(session);
        } else if (intent.mayProbeRows) {
            probeNextRow(session);
        }
    }
    // The player can click someone else while a row is probed; that card names an account that already has a hero.
    function belongsToOtherHero(shared, hero, account) {
        var other;
        for (other in shared.matchAccounts) {
            if (other !== hero && shared.matchAccounts[other] === account) {
                return true;
            }
        }
        return false;
    }
    function inspectRow(session, record, snapshot, attempt) {
        var intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "probe",
            transition: escapeIsCurrent(session, session.token) ? "active": "stale",
            finished: session.finished,
            probeIndex: session.index,
            probeCount: session.roster.probes.length
        });
        var account;
        if (!intent.mayProbeRows) {
            if (intent.shouldFinish) {
                finishEscapePass(session);
            }
            return;
        }
        if (currentRowHero(record) !== record.hero) {
            completeRowProbe(session, record, null);
            return;
        }
        account = changedProfileAccount(session.shared.documentRoot, snapshot);
        if (account && !belongsToOtherHero(session.shared, record.hero, account)) {
            completeRowProbe(session, record, account);
        } else if (attempt < ESCAPE_WITNESS_DELAYS.length) {
            scheduleEscape(ESCAPE_WITNESS_DELAYS[attempt], session, session.token, function () {
                inspectRow(session, record, snapshot, attempt + 1);
            });
        } else {
            completeRowProbe(session, record, null);
        }
    }
    // Match roster: every account at match start, without Escape. A hidden copy of the stock ranked player summary
    // carries account, name and team for every player, but no hero; the top bar has hero and name. Only the name joins
    // them. Panel order is not evidence: it gave three heroes a teammate's rank in a live match (2026-12-22).
    // Console lines for checking accounts by hand: one per player and match, and one per opened card.
    function logLine(text) {
        try {
            $.Msg("[ShowRank] " + text + "\n");
        } catch (ignore) {
        }
    }
    function rankText(rank) {
        return rank ? rank.rank + "-" + rank.subRank + " (Deadlock)" : "from the stats service";
    }
    function logCardAccount(record, account) {
        var documentRoot;
        var shared;
        var hero;
        var found = "";
        if (!account || record.loggedAccount === account) {
            return;
        }
        record.loggedAccount = account;
        documentRoot = getDocumentRoot(record.root);
        shared = documentRoot && documentRoot.__showrank_barebones_state_v1;
        for (hero in shared && shared.matchAccounts) {
            if (shared.matchAccounts[hero] === account) {
                found = hero;
            }
        }
        logLine("card account=" + account + " match roster=" + (found || "not listed") + " rank=" + rankText(matchRanks(record.root)[account]));
    }
    var MATCH_NAME_ID = "ShowRankBarebonesTopbarPlayerName";
    // The HUD is rebuilt just after a match loads. That deletes the leading context, or ends its script while the panel stays.
    var MATCH_BACKSTOP_DELAYS = [0.1, 0.2, 0.3, 0.6, 1, 4, 8, 16];
    var MATCH_HIDEOUT_DELAY = 2.0;
    var MATCH_SETTLED_READS = 3;
    var MATCH_DONE_READS = 5;
    var MATCH_TIME_LIMIT = 600;
    var MATCH_SPINNER_ID = "ShowRankBarebonesTopbarRankSpinner";
    var MATCH_SPINNER_LIMIT = 10;
    var RANK_LOAD_LIMIT = 5;
    var MATCH_RENEW_FIRST = 0.4;
    var MATCH_RENEW_LAST = 16;
    function playerName(value) {
        value = typeof value === "string" ? value.replace(/^\s+|\s+$/g, "") : "";
        // Steam shows "..." for a name it has not loaded.
        return value === "#" || value === "..." ? "" : value;
    }
    function childPanels(panel) {
        var result = [];
        var index;
        var count;
        try {
            count = isValid(panel) ? panel.GetChildCount() : 0;
            for (index = 0; index < count; index += 1) {
                result.push(panel.GetChild(index));
            }
        } catch (ignore) {
            return [];
        }
        return result;
    }
    function controlAccount(panel) {
        try {
            return isValid(panel) ? canonicalAccountOrNull(String(panel.accountid)) || "" : "";
        } catch (ignore) {
            return "";
        }
    }
    // null while Deadlock gives no rank: players in placement, and modes without ranks.
    function controlRank(badge) {
        var rank;
        var subRank;
        try {
            rank = Number(badge && badge.rank);
            subRank = Number(badge && badge.subRank);
        } catch (ignore) {
            return null;
        }
        return rank >= 1 && rank <= 11 && subRank >= 1 && subRank <= 6 ? {rank: rank, subRank: subRank} : null;
    }
    function readSummaryPlayers(summary) {
        var players = [];
        var team;
        var entries;
        var index;
        var user;
        var account;
        for (team = 1; team <= 2; team += 1) {
            entries = childPanels(findChild(summary, "Team" + team + "Players"));
            for (index = 0; index < entries.length; index += 1) {
                user = findChild(entries[index], "UserName");
                account = controlAccount(user);
                if (account) {
                    players.push({
                        account: account,
                        name: playerName(readText(childPanels(user)[0])),
                        team: team,
                        rank: controlRank(findChild(entries[index], "RankedBadge"))
                    });
                }
            }
        }
        return players;
    }
    function countBy(list, key) {
        var counts = Object.create(null);
        var index;
        for (index = 0; index < list.length; index += 1) {
            counts[key(list[index])] = (counts[key(list[index])] || 0) + 1;
        }
        return counts;
    }
    // Returns one {account, by, conflict} per bar. bars: {name, side}. players: the summary.
    function joinMatchRoster(bars, players) {
        var nameOf = function (entry) { return entry.name; };
        var barNames = countBy(bars, nameOf);
        var playerNames = countBy(players, nameOf);
        var byName = Object.create(null);
        var teamOf = Object.create(null);
        var sideOfTeam = Object.create(null);
        var result = [];
        var used = Object.create(null);
        var index;
        var bar;
        var named;
        var team;
        var side;
        for (index = 0; index < players.length; index += 1) {
            teamOf[players[index].account] = players[index].team;
            if (players[index].name && playerNames[players[index].name] === 1) {
                byName[players[index].name] = players[index].account;
            }
        }
        for (index = 0; index < bars.length; index += 1) {
            bar = bars[index];
            named = bar.name && barNames[bar.name] === 1 ? byName[bar.name] || "" : "";
            result.push({account: named, conflict: false, by: "name"});
            team = teamOf[named];
            if (team && bar.side) {
                if (sideOfTeam[team] && sideOfTeam[team] !== bar.side) {
                    return [];
                }
                sideOfTeam[team] = bar.side;
            }
        }
        for (index = 0; index < result.length; index += 1) {
            used[result[index].account] = (used[result[index].account] || 0) + 1;
        }
        for (index = 0; index < result.length; index += 1) {
            if (result[index].account && used[result[index].account] > 1) {
                result[index].conflict = true;
            }
            if (result[index].conflict) {
                result[index].account = "";
            }
        }
        for (team = 1; team <= 2; team += 1) {
            side = sideOfTeam[team];
            if (side) {
                fillLastPlayer(bars, players, result, used, team, side);
            }
        }
        return result;
    }
    // One hero and one account left on a full team belong together.
    function fillLastPlayer(bars, players, result, used, team, side) {
        var openBars = [];
        var openAccounts = [];
        var barCount = 0;
        var playerCount = 0;
        var index;
        for (index = 0; index < bars.length; index += 1) {
            if (bars[index].side === side) {
                barCount += 1;
                if (result[index].conflict) {
                    return;
                }
                if (!result[index].account) {
                    openBars.push(index);
                }
            }
        }
        for (index = 0; index < players.length; index += 1) {
            if (players[index].team === team) {
                playerCount += 1;
                if (!used[players[index].account]) {
                    openAccounts.push(players[index].account);
                }
            }
        }
        if (barCount === playerCount && openBars.length === 1 && openAccounts.length === 1) {
            result[openBars[0]].account = openAccounts[0];
            result[openBars[0]].by = "last on team";
        }
    }
    function topbarPosition(record) {
        var match = /^TopBarPlayer(\d+)$/.exec(String(record.root.id || ""));
        return match ? Number(match[1]) : -1;
    }
    function removeMatchPanel(pass) {
        try {
            if (isValid(pass.summary)) {
                pass.summary.DeleteAsync(0);
            }
        } catch (ignore) {
        }
        pass.summary = null;
    }
    function createMatchPanel(pass, type, id) {
        var panel;
        try {
            panel = $.CreatePanel(type, pass.root, id);
            panel.visible = false;
            panel.hittest = false;
            return isValid(panel) ? panel : null;
        } catch (ignore) {
            return null;
        }
    }
    function ensureMatchPanel(pass) {
        var scene;
        if (!isValid(pass.summary)) {
            pass.summary = createMatchPanel(pass, "CitadelHudRankedPlayerSummary", "ShowRankBarebonesMatchSummary");
            // The summary's 3D backdrop is never seen here.
            scene = findChild(pass.summary, "HeroScenePanelBacker");
            try {
                if (scene) {
                    scene.DeleteAsync(0);
                }
            } catch (ignore) {
            }
        }
        return isValid(pass.summary);
    }
    // A summary never updates a name it has shown as "...", but a new one has every name Steam has loaded since.
    function renewMatchPanel(pass, players) {
        var unnamed = players.some(function (player) {
            return !player.name;
        });
        if (unnamed && pass.elapsed - pass.renewedAt >= pass.renewAfter) {
            removeMatchPanel(pass);
            pass.renewedAt = pass.elapsed;
            pass.renewAfter = Math.min(pass.renewAfter * 2, MATCH_RENEW_LAST);
            ensureMatchPanel(pass);
        }
    }
    function forgetMatchAccount(shared, account) {
        var hero;
        for (hero in shared.matchAccounts) {
            if (shared.matchAccounts[hero] === account) {
                delete shared.matchAccounts[hero];
            }
        }
    }
    function showMatchAverages(shared, evidence) {
        var cached = [];
        var writes;
        var roster;
        var average;
        var hero;
        for (hero in shared.matchAccounts) {
            cached.push({hero: hero, account: shared.matchAccounts[hero]});
        }
        roster = buildRosterReadModel([], evidence, cached, true);
        writes = roster.matches.map(function (match) {
            return {record: match.topbar, hero: match.hero, account: match.account};
        });
        average = roster.readiness.cacheValid ? planTeamAverages(roster, writes, shared.documentRoot) : null;
        if (average) {
            setTeamAverageImage(average.friendlyImage, average.friendlyUrl, average.friendlyRank);
            setTeamAverageImage(average.enemyImage, average.enemyUrl, average.enemyRank);
            shared.matchAveraged = true;
        }
    }
    function readMatchRoster(shared, pass) {
        var evidence;
        var bars;
        var players;
        var joined;
        var heroCounts;
        var known = 0;
        var index;
        var bar;
        var key;
        if (!ensureMatchPanel(pass)) {
            pass.done = true;
            return;
        }
        evidence = readTopbarEvidenceSnapshot(findByClass(shared.documentRoot, TOPBAR_PLAYER_CLASS));
        players = readSummaryPlayers(pass.summary);
        renewMatchPanel(pass, players);
        players.forEach(function (player) {
            if (player.rank) {
                shared.matchRanks[player.account] = player.rank;
            }
        });
        if (!players.length || !evidence.candidates.length) {
            return;
        }
        hydrateTopbarSideEvidence(evidence);
        bars = evidence.candidates.map(function (record) {
            return {
                record: record,
                hero: record.hero,
                position: topbarPosition(record),
                side: record.teamSide,
                name: playerName(readText(findChild(record.root, MATCH_NAME_ID, "Label")))
            };
        }).sort(function (left, right) {
            return left.position - right.position;
        });
        heroCounts = countBy(bars, function (entry) { return entry.hero; });
        joined = joinMatchRoster(bars, players);
        if (joined.length !== bars.length) {
            return;
        }
        for (index = 0; index < bars.length; index += 1) {
            bar = bars[index];
            key = bar.hero + "|" + joined[index].account + "|" + joined[index].conflict;
            if (!pass.reads[bar.position] || pass.reads[bar.position].key !== key) {
                pass.reads[bar.position] = {key: key, count: 0};
            }
            pass.reads[bar.position].count += 1;
            if (!bar.hero || heroCounts[bar.hero] !== 1 || pass.reads[bar.position].count < MATCH_SETTLED_READS) {
                continue;
            }
            if (pass.reads[bar.position].count === MATCH_SETTLED_READS) {
                logLine("match " + bar.position + " " + bar.side + " hero=" + bar.hero + " name=" + bar.name + " account=" +
                    (joined[index].account || "none") + " by=" + (joined[index].conflict ? "conflict" : joined[index].account ? joined[index].by : "nothing") +
                    " rank=" + rankText(shared.matchRanks[joined[index].account]));
            }
            if (joined[index].conflict) {
                delete shared.matchAccounts[bar.hero];
                setRankImage(bar.record, null);
            } else if (joined[index].account) {
                if (shared.matchAccounts[bar.hero] !== joined[index].account) {
                    forgetMatchAccount(shared, joined[index].account);
                    shared.matchAccounts[bar.hero] = joined[index].account;
                }
                setRankImage(bar.record, joined[index].account);
                shared.escapeRendered = true;
                known += pass.reads[bar.position].count >= MATCH_DONE_READS ? 1 : 0;
            }
        }
        if (known === bars.length && known === players.length) {
            pass.done = true;
            showMatchAverages(shared, evidence);
        }
    }
    // Each hero spins until the badge shows or the service image has loaded. The time limit is for players whose rank stays unknown.
    function updateMatchSpinners(shared, pass) {
        var searching = !pass.done && !pass.waiting && pass.elapsed < MATCH_SPINNER_LIMIT;
        var roots;
        var index;
        var image;
        var spinner;
        var box;
        var load;
        if (!searching && !pass.spinning) {
            return;
        }
        pass.spinning = searching;
        roots = findByClass(shared.documentRoot, TOPBAR_PLAYER_CLASS) || [];
        for (index = 0; index < roots.length; index += 1) {
            spinner = findChild(roots[index], MATCH_SPINNER_ID, "Panel");
            image = findChild(roots[index], "ShowRankBarebonesTopbarRankImage", "Image");
            try {
                if (isValid(spinner) && isValid(image)) {
                    box = image.__showrankBarebonesBadgeBox;
                    if (!image.__showrankBarebonesSpinner || image.__showrankBarebonesSpinner.pass !== pass) {
                        image.__showrankBarebonesSpinner = {pass: pass, spinner: spinner, listening: false};
                    }
                    load = image.__showrankBarebonesRankLoad;
                    setShown(spinner, !!(load && load.pass === pass) ||
                        searching && image.visible !== true && !(box && box.__showrankBarebonesShown));
                }
            } catch (ignore) {
            }
        }
    }
    function runMatchRoster(shared, contextRoot) {
        var pass = {
            root: contextRoot,
            elapsed: 0,
            pulse: 0,
            delay: 0,
            waiting: false,
            done: false,
            fresh: true,
            // True at first, so that a pass which never searches ends the spinners of the one before.
            spinning: true,
            summary: null,
            renewedAt: 0,
            renewAfter: MATCH_RENEW_FIRST,
            reads: Object.create(null)
        };
        function tick() {
            if (shared.matchRoster !== pass || !isValid(contextRoot)) {
                return;
            }
            pass.pulse += 1;
            if (isHideoutDocumentRoot(shared.documentRoot)) {
                if (!pass.waiting) {
                    removeMatchPanel(pass);
                    shared.matchAccounts = Object.create(null);
                    shared.matchRanks = Object.create(null);
                    pass.reads = Object.create(null);
                }
                pass.waiting = true;
                pass.elapsed = 0;
                updateMatchSpinners(shared, pass);
                pass.delay = MATCH_HIDEOUT_DELAY;
                schedule(pass.delay, tick);
                return;
            }
            pass.waiting = false;
            if (!shared.matchAccounts) {
                shared.matchAccounts = Object.create(null);
                shared.matchRanks = Object.create(null);
            }
            // An open Escape pass owns the ranks until it ends.
            if (shared.completedRoster) {
                pass.done = true;
            } else if (!shared.escape) {
                if (!pass.elapsed) {
                    // The first read can already find ranks, and their images need the spinners linked.
                    updateMatchSpinners(shared, pass);
                }
                readMatchRoster(shared, pass);
            }
            if (pass.done || pass.elapsed >= MATCH_TIME_LIMIT) {
                pass.done = true;
                removeMatchPanel(pass);
                updateMatchSpinners(shared, pass);
                // The other contexts of this match start within moments; later ones belong to a new match.
                schedule(MATCH_HIDEOUT_DELAY, function () {
                    pass.fresh = false;
                });
                return;
            }
            updateMatchSpinners(shared, pass);
            pass.delay = pass.elapsed < 2 ? 0.1 : pass.elapsed < 120 ? 1 : 5;
            pass.elapsed += pass.delay;
            schedule(pass.delay, tick);
        }
        if (shared.matchRoster) {
            removeMatchPanel(shared.matchRoster);
        }
        if (!shared.escape) {
            resetProbeCache(shared);
        }
        shared.matchAccounts = Object.create(null);
        shared.matchRanks = Object.create(null);
        shared.matchRoster = pass;
        tick();
    }
    function startMatchRoster(shared, contextRoot) {
        var seen = null;
        var seenAt = 0;
        var pulse = 0;
        function alive(pass) {
            // The contexts of one match start together. An older pass belongs to the map before, or a player who joined late.
            return !!pass && isValid(pass.root) && pass.root !== contextRoot && !pass.waiting &&
                (pass.done ? pass.fresh : pass.elapsed < 2);
        }
        if (!shared || !isValid(findChild(contextRoot, MATCH_NAME_ID, "Label"))) {
            return;
        }
        if (!alive(shared.matchRoster)) {
            runMatchRoster(shared, contextRoot);
        }
        MATCH_BACKSTOP_DELAYS.forEach(function (delay) {
            schedule(delay, function () {
                var pass = shared.matchRoster;
                if (!isValid(contextRoot) || !pass || pass.done) {
                    return;
                }
                if (!isValid(pass.root) || pass === seen && pass.pulse === pulse && delay - seenAt > pass.delay * 2) {
                    runMatchRoster(shared, contextRoot);
                    return;
                }
                if (pass !== seen || pass.pulse !== pulse) {
                    seen = pass;
                    seenAt = delay;
                    pulse = pass.pulse;
                }
            });
        });
    }
    // Accounts from the match roster need no card: their rows are filled at once and only the others are probed.
    function seedKnownRows(session) {
        var known = session.shared.matchAccounts;
        var probes = session.roster.probes;
        var index;
        for (index = 0; known && index < probes.length; index += 1) {
            if (known[probes[index].hero]) {
                setRosterAccount(session.roster, probes[index].hero, known[probes[index].hero]);
                setRankImage(probes[index], known[probes[index].hero]);
            }
        }
    }
    function clearUnknownTopbars(shared, roster) {
        var known = shared.matchAccounts || {};
        var targets = rosterTopbarTargets(roster) || [];
        var keep = roster.matches.filter(function (match) {
            return !!known[match.hero];
        }).map(function (match) {
            return match.topbar.rankImage;
        });
        clearTopbarRecords(targets.filter(function (target) {
            return keep.indexOf(target.rankImage) < 0;
        }));
    }
    function probeNextRow(session) {
        var intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "probe",
            transition: escapeIsCurrent(session, session.token) ? "active": "stale",
            finished: session.finished,
            probeIndex: session.index,
            probeCount: session.roster.probes.length
        });
        var record;
        var snapshot;
        if (intent.shouldFinish) {
            finishEscapePass(session);
            return;
        }
        if (!intent.mayProbeRows) {
            return;
        }
        record = session.roster.probes[session.index];
        if (currentRowHero(record) !== record.hero) {
            session.index += 1;
            probeNextRow(session);
            return;
        }
        if (session.shared.matchAccounts && record.account && session.shared.matchAccounts[record.hero] === record.account) {
            session.index += 1;
            probeNextRow(session);
            return;
        }
        snapshot = snapshotProfiles(session.shared.documentRoot);
        try {
            $.DispatchEvent("Activated", record.mainContents, "mouse");
        } catch (ignore) {
            session.index += 1;
            probeNextRow(session);
            return;
        }
        scheduleEscape(ESCAPE_WITNESS_DELAYS[0], session, session.token, function () {
            inspectRow(session, record, snapshot, 1);
        });
    }
    function collectEscapeRows(session, attempt) {
        var intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "collect",
            transition: escapeIsCurrent(session, session.token) ? "active": "stale",
            started: session.started,
            attempt: attempt,
            retryLimit: ESCAPE_ROW_DELAYS.length,
            probeCount: 0
        });
        var roster;
        if (intent.shouldStop || intent.step === "runtime_idle") {
            return;
        }
        roster = readRosterModel(session.shared, null, null, false);
        clearUnknownTopbars(session.shared, roster);
        session.roster = roster;
        seedKnownRows(session);
        intent = classifyEscapeReadiness({
            source: "escape_continue",
            phase: "collect",
            transition: "active",
            started: false,
            attempt: attempt,
            retryLimit: ESCAPE_ROW_DELAYS.length,
            probeCount: roster.probes.length,
            rosterReadiness: roster.readiness
        });
        if (intent.mayProbeRows) {
            session.started = true;
            probeNextRow(session);
            return;
        }
        if (intent.shouldScheduleRetry) {
            scheduleEscape(ESCAPE_ROW_DELAYS[attempt], session, session.token, function () {
                collectEscapeRows(session, attempt + 1);
            });
        }
    }
    function reuseCompletedRoster(shared, escapeRoot) {
        var roster = readRosterModel(shared, null, shared.completedRoster, true);
        var session;
        var result;
        if (!roster.readiness.cacheValid || !roster.readiness.topbarsUnique) {
            clearTopbarRecords(rosterTopbarTargets(roster));
            clearTeamAverages(shared.documentRoot);
            shared.completedRoster = null;
            clearParty(shared);
            shared.escapeRendered = false;
            return false;
        }
        session = {
            shared: shared,
            root: escapeRoot,
            roster: roster,
            cacheReplay: true,
            stalePlans: 0
        };
        result = renderRoster(session, true);
        if (result === "applied" && session.lastPlan && session.lastPlan.cached) {
            updateParty(shared, session.lastPlan);
            return true;
        }
        shared.completedRoster = null;
        clearParty(shared);
        clearTopbarRecords(rosterTopbarTargets(session.roster));
        clearTeamAverages(shared.documentRoot);
        shared.escapeRendered = false;
        return false;
    }
    function startEscapePass(escapeRoot) {
        inEscapeTurn(function () {
            startEscapePassTurn(escapeRoot);
        });
    }
    function startEscapePassTurn(escapeRoot) {
        var shared = getState(escapeRoot);
        var transition = !shared || !isValid(escapeRoot) ? "unavailable":
            escapeHideoutRoot(shared.documentRoot) ? "hideout": "active";
        var intent = classifyEscapeReadiness({
            source: "escape_open",
            phase: "open",
            transition: transition,
            rootChanged: !!(shared && shared.escapeOpenLatched && shared.escapeRoot !== escapeRoot),
            menuOpen: transition === "active" && isEscapeMenuOpen(escapeRoot),
            hasCache: !!(shared && shared.completedRoster),
            latched: !!(shared && shared.escapeOpenLatched)
        });
        var playersTab;
        var session;
        state = shared || state;
        if (intent.shouldStop && transition !== "active") {
            if (transition === "unavailable") {
                state = null;
            }
            return;
        }
        if (intent.step === "replace_root") {
            shared.escapeToken += 1;
            releaseEscapeSession(shared);
            shared.escapeOpenLatched = false;
            intent = classifyEscapeReadiness({
                source: "escape_open",
                phase: "open",
                transition: "active",
                rootChanged: false,
                menuOpen: isEscapeMenuOpen(escapeRoot),
                hasCache: !!shared.completedRoster,
                latched: false
            });
        }
        if (intent.shouldStop) {
            shared.escapeOpenLatched = false;
            shared.escapeRoot = null;
            if (shared.escape) {
                shared.escapeToken += 1;
                releaseEscapeSession(shared);
            }
            state = null;
            return;
        }
        if (intent.shouldReplayCache) {
            if (reuseCompletedRoster(shared, escapeRoot)) {
                shared.escapeOpenLatched = true;
                shared.escapeRoot = escapeRoot;
                return;
            }
            intent = classifyEscapeReadiness({
                source: "escape_open",
                phase: "open",
                transition: "active",
                rootChanged: false,
                menuOpen: true,
                hasCache: false,
                latched: shared.escapeOpenLatched
            });
        }
        if (!intent.mayStartPreload) {
            return;
        }
        shared.escapeOpenLatched = true;
        shared.escapeRoot = escapeRoot;
        shared.escapeToken += 1;
        session = {
            shared: shared,
            token: shared.escapeToken,
            root: escapeRoot,
            roster: null,
            index: 0,
            started: false,
            finished: false,
            stalePlans: 0,
            lastPlan: null
        };
        shared.escape = session;
        if (!shared.matchAveraged) {
            clearTeamAverages(shared.documentRoot);
        }
        playersTab = findChild(escapeRoot, "PlayersTab");
        if (isValid(playersTab)) {
            try {
                $.DispatchEvent("Activated", playersTab);
            } catch (ignore) {
            }
        }
        closePlayerCards();
        scheduleEscape(ESCAPE_WITNESS_DELAYS[0], session, session.token, function () {
            collectEscapeRows(session, 0);
        });
    }
    function resetEscapePassAfterClose(escapeRoot) {
        var shared = getState(escapeRoot) || state;
        var intent;
        if (!shared) {
            state = null;
            return;
        }
        if (shared.escapeRoot !== escapeRoot) {
            return;
        }
        intent = classifyEscapeReadiness({
            source: "escape_out",
            phase: "close",
            transition: "active",
            menuOpen: isEscapeMenuOpen(escapeRoot)
        });
        if (!intent.shouldStop) {
            return;
        }
        shared.escapeOpenLatched = false;
        shared.escapeRoot = null;
        shared.escapeToken += 1;
        releaseEscapeSession(shared);
        state = null;
    }
    // Profile charts: display-only pages in CitadelHTMLPanels on the dashboard profile page (Rank History in the
    // match-history slot, the playstyle radar in the left column). Panorama owns identity, visibility and unload;
    // each page draws itself and reports only a status title for the current nonce.
    var CHART_BASE_URL = "https://hantu-raya.github.io/deadlock-stats-bridge/";
    var RANK_HISTORY_GROUPS = [1, 5, 10, 25];
    var PROFILE_CHART_TICK = 0.5;
    var PROFILE_CHART_IDLE_DELAY = 2.0;
    var PROFILE_CLOSE_TICK = 0.05;
    var PROFILE_CLOSE_TICKS = 40;
    var PROFILE_STALE_FAILURE_DELAY = 2.0;
    var PROFILE_ANSWER_DELAY = 0.1;
    var PROFILE_OPEN_SIGNALS = ["CitadelShowProfilePageForAccount", "CitadelShowProfilePage"];
    var PROFILE_ANSWER_SIGNAL = "CitadelMatchHistoryUpdated";
    var PROFILE_CHART_TIMEOUT_TICKS = 50;
    var PROFILE_CHART_IDLE_TICKS = 20;
    var COMMUNITY_OPEN_TRIES = 6;
    var PROFILE_CHART_LOADED_CLASS = "ShowRankBarebonesChartLoaded";
    var RANK_HISTORY_ON_CLASS = "ShowRankBarebonesRankHistoryOn";
    var RANK_HISTORY_FALLBACK_CLASS = "ShowRankBarebonesRankHistoryFallback";
    var MATCHES_ON_CLASS = "ShowRankBarebonesMatchesOn";
    var HISTORY_PENDING_CLASS = "ShowRankBarebonesHistoryPending";
    var MATCH_ROWS = 9;
    var MATCH_LARGE_ROWS = 3;
    var MATCH_MEMORY = 8;
    var MATCH_SLOW_TICKS = 16;
    var MATCH_PENDING_CLASS = "ShowRankBarebonesMatchPending";
    var MATCHES_BAR_START_CLASS = "ShowRankBarebonesMatchesBarStart";
    var MATCHES_BAR_GETTING_CLASS = "ShowRankBarebonesMatchesBarGetting";
    var MATCH_MODE_PRIVATE = 2;
    var MATCH_LOCKED_CLASS = "ShowRankBarebonesMatchLocked";
    var MATCH_RESULTS = [
        { token: "#Citadel_MatchHistory_Loss", name: "ShowRankBarebonesMatchLoss" },
        { token: "#Citadel_MatchHistory_Win", name: "ShowRankBarebonesMatchWin" },
        { token: "#Citadel_MatchHistory_NotScored", name: "ShowRankBarebonesMatchNotScored" }
    ];
    var RANK_HISTORY_SELECTED_CLASS = "ShowRankBarebonesRankHistorySelected";
    function createProfileChart(page, prefix, ids, pageName, label) {
        var panel = findChild(page, ids + "Chart", "CitadelHTMLPanel");
        var url = CHART_BASE_URL + pageName;
        var chart;
        if (!isValid(panel) || typeof panel.SetURL !== "function" || typeof $.RegisterEventHandler !== "function") {
            return null;
        }
        chart = {
            panel: panel,
            host: findChild(page, ids, "Panel"),
            status: findChild(page, ids + "Status", "Label"),
            url: url,
            prefix: prefix,
            label: label,
            titleLimit: 1024,
            accept: null,
            loaded: "",
            nonce: "",
            ready: false,
            waitTicks: 0,
            sequence: 0
        };
        try {
            $.RegisterEventHandler("HTMLTitle", panel, function () {
                acceptChartTitle(chart, eventPayload(arguments));
            });
            $.RegisterEventHandler("HTMLURLChanged", panel, function () {
                var changed = eventPayload(arguments);
                var hash = changed.indexOf("#");
                if (changed.indexOf(url + "?") !== 0 || hash < 0) {
                    return;
                }
                try {
                    acceptChartTitle(chart, decodeURIComponent(changed.substring(hash + 1)));
                } catch (ignore) {
                }
            });
        } catch (ignoreRegister) {
            return null;
        }
        return chart;
    }
    function setChartStatus(chart, text) {
        if (isValid(chart.status) && chart.status.text !== text) {
            chart.status.text = text;
        }
    }
    function unloadChart(chart) {
        if (!chart) {
            return;
        }
        setPanelClass(chart.host, PROFILE_CHART_LOADED_CLASS, false);
        setChartStatus(chart, "");
        if (!chart.loaded) {
            return;
        }
        chart.loaded = "";
        chart.nonce = "";
        chart.ready = false;
        try {
            if (isValid(chart.panel)) {
                chart.panel.SetURL("about:blank");
            }
        } catch (ignore) {
        }
    }
    function loadChart(chart, key, query) {
        if (chart.loaded === key) {
            return;
        }
        unloadChart(chart);
        chart.sequence += 1;
        chart.nonce = "c" + chart.sequence.toString(36) + "x" + Math.floor(Math.random() * 2147483647).toString(36);
        chart.loaded = key;
        chart.ready = false;
        chart.waitTicks = 0;
        setChartStatus(chart, "LOADING " + chart.label);
        try {
            chart.panel.SetURL(chart.url + "?protocol=1&request=" + chart.nonce + query);
        } catch (ignore) {
            setChartStatus(chart, chart.label + " UNAVAILABLE");
        }
    }
    function acceptChartTitle(chart, title) {
        var payload;
        if (!chart.loaded || chart.ready || typeof title !== "string" || title.length > chart.titleLimit ||
            title.indexOf(chart.prefix) !== 0) {
            return;
        }
        try {
            payload = JSON.parse(title.substring(chart.prefix.length));
        } catch (ignore) {
            return;
        }
        if (!payload || payload.v !== 1 || payload.request !== chart.nonce ||
            (payload.kind !== "ready" && payload.kind !== "empty" && payload.kind !== "error" && payload.kind !== "progress")) {
            return;
        }
        if (payload.kind === "progress") {
            if (chart.accept) {
                chart.accept(payload);
            }
            return;
        }
        chart.ready = true;
        setChartStatus(chart, "");
        setPanelClass(chart.host, PROFILE_CHART_LOADED_CLASS, true);
        if (chart.accept) {
            chart.accept(payload);
        }
    }
    // True while a loaded chart still waits for its status; after the timeout it shows UNAVAILABLE and stops waiting.
    function chartWaiting(chart) {
        if (!chart || !chart.loaded || chart.ready) {
            return false;
        }
        chart.waitTicks += 1;
        if (chart.waitTicks > PROFILE_CHART_TIMEOUT_TICKS) {
            setChartStatus(chart, chart.label + " UNAVAILABLE");
            return false;
        }
        return true;
    }
    function markRankHistoryGroup(charts) {
        var index;
        for (index = 0; index < charts.buttons.length; index += 1) {
            setPanelClass(charts.buttons[index], RANK_HISTORY_SELECTED_CLASS, RANK_HISTORY_GROUPS[index] === charts.group);
        }
    }
    function profileAsyncState(charts) {
        var panels;
        if (!isValid(charts.asyncPanel)) {
            panels = findByClass(charts.page, "AsyncMatchHistory");
            charts.asyncPanel = panels && panels.length === 1 ? panels[0] : null;
        }
        if (!isValid(charts.asyncPanel)) {
            return "missing";
        }
        return panelHasClass(charts.asyncPanel, "AsyncFailureState") ? "failure" :
            panelHasClass(charts.asyncPanel, "AsyncSuccessState") ? "success" : "loading";
    }
    // Stock stats read 0 while loading, so emptiness counts only after the stats AsyncDataPanel succeeds.
    function profileStatsState(charts) {
        var panels;
        if (!isValid(charts.statsPanel)) {
            panels = findByClass(charts.page, "AsyncContents");
            charts.statsPanel = panels && panels.length === 1 ? panels[0] : null;
        }
        if (!isValid(charts.gamesPlayed)) {
            charts.gamesPlayed = findChild(charts.page, "GamesPlayedContainer");
        }
        if (!isValid(charts.statsPanel) || !isValid(charts.gamesPlayed)) {
            return "missing";
        }
        if (!panelHasClass(charts.statsPanel, "AsyncSuccessState")) {
            return "loading";
        }
        return panelHasClass(charts.gamesPlayed, "isZeroValue") ? "empty" : "filled";
    }
    // One read of every native signal the chart controller depends on. Hidden pages read nothing else; the match
    // history state is only watched while a Rank History chart exists ("" otherwise), and the stock stats only
    // until this visit's VS COMMUNITY auto-open decision is made for the viewed account.
    function readProfileSnapshot(charts) {
        var active = isValid(charts.page) && panelHasClass(charts.page, "PageVisible");
        var account = active ? resolveProfileAccount(charts.record) || "" : "";
        return {
            active: active,
            account: account,
            asyncState: !active ? "missing" : charts.rank ? profileAsyncState(charts) : "",
            stats: account && account !== charts.communityAccount ? profileStatsState(charts) : ""
        };
    }
    // Opens VS COMMUNITY once per visit and account when the loaded stock stats show no games; the user can then
    // return to stock stats without it reopening. The comparison runtime binds 0.01 s after this host starts, so
    // the account counts as decided only once its open export reports custom mode, or after bounded retries.
    // Returns true while a retry needs a fast tick.
    function autoOpenCommunity(charts, snapshot) {
        var opened = false;
        if (!snapshot.active || snapshot.account !== charts.communityTarget) {
            charts.communityTarget = snapshot.active ? snapshot.account : "";
            charts.communityTries = 0;
        }
        if (!snapshot.active) {
            charts.communityAccount = "";
            return false;
        }
        if (!snapshot.stats || snapshot.stats === "loading") {
            return false;
        }
        // Our totals fill the empty stock stats, so the comparison opens only when there are none.
        if (snapshot.stats === "empty" && charts.totals && charts.totals.state !== "none") {
            if (charts.totals.state !== "ready" && charts.totals.state !== "stock") {
                return true;
            }
        } else if (snapshot.stats === "empty") {
            try {
                opened = typeof charts.page.ProfileStatsCommunityOpen === "function" &&
                    charts.page.ProfileStatsCommunityOpen() === true;
            } catch (ignore) {
                opened = false;
            }
            charts.communityTries += 1;
            if (!opened && charts.communityTries < COMMUNITY_OPEN_TRIES) {
                return true;
            }
        }
        charts.communityAccount = snapshot.account;
        return false;
    }
    // Sentinel key of a snapshot: all hidden pages share one key, visible pages combine state and account.
    // Native copies of the stock match blocks, shown when the stock history fails. Their rows arrive in the Rank
    // History page's title, so they cost no request of their own.
    function setPanelText(panel, text) {
        if (isValid(panel) && panel.text !== text) {
            panel.text = text;
        }
    }
    function twoDigits(value) {
        return (value < 10 ? "0" : "") + value;
    }
    function matchModeToken(mode) {
        return mode === 4 ? "#Citadel_MatchInfo_Mode_Ranked" :
            mode === 9 ? "#Citadel_MatchInfo_Mode_StandardBrawl" :
            mode === 7 ? "#Citadel_MatchInfo_Mode_HeroLabs" :
            mode === 3 ? "#Citadel_MatchInfo_Mode_CoopBot" :
            mode === MATCH_MODE_PRIVATE ? "#Citadel_MatchInfo_Mode_Private" : "#Citadel_MatchInfo_Mode_Standard";
    }
    function createMatchBlock(page, index) {
        var panel = findChild(page, "ShowRankBarebonesMatch" + index, "Button");
        var block;
        if (!isValid(panel)) {
            return null;
        }
        block = {
            panel: panel,
            matchId: 0,
            hero: findChild(panel, "ShowRankBarebonesMatchHero", "CitadelHeroImage"),
            result: findChild(panel, "ShowRankBarebonesMatchResult", "Label"),
            mode: index < MATCH_LARGE_ROWS ? findChild(panel, "ShowRankBarebonesMatchMode", "Label") : null,
            duration: index < MATCH_LARGE_ROWS ? findChild(panel, "ShowRankBarebonesMatchDuration", "Label") : null,
            date: index < MATCH_LARGE_ROWS ? findChild(panel, "ShowRankBarebonesMatchDate", "Label") : null,
            souls: index < MATCH_LARGE_ROWS ? findChild(panel, "ShowRankBarebonesMatchSouls", "Label") : null
        };
        try {
            panel.SetPanelEvent("onactivate", function () {
                if (block.matchId) {
                    $.DispatchEvent("CitadelShowMatchDetails", block.matchId);
                }
            });
        } catch (ignore) {
            return null;
        }
        return block;
    }
    function createMatchHistory(page) {
        var history = {
            status: findChild(page, "ShowRankBarebonesMatchesStatus", "Label"),
            bar: findChild(page, "ShowRankBarebonesMatchesBar", "Panel"),
            retry: findChild(page, "ShowRankBarebonesMatchesRetry", "Button"),
            blocks: [],
            state: "",
            canRetry: false,
            memory: {},
            order: []
        };
        var block;
        var index;
        for (index = 0; index < MATCH_ROWS; index += 1) {
            block = createMatchBlock(page, index);
            if (!block) {
                return null;
            }
            history.blocks.push(block);
        }
        return history;
    }
    function validMatchRows(rows) {
        var row;
        var index;
        var field;
        if (!rows || typeof rows !== "object" || typeof rows.length !== "number" || rows.length > MATCH_ROWS) {
            return false;
        }
        for (index = 0; index < rows.length; index += 1) {
            row = rows[index];
            if (!row || typeof row !== "object" || row.length !== 7) {
                return false;
            }
            for (field = 0; field < 7; field += 1) {
                if (typeof row[field] !== "number" || !isFinite(row[field]) || row[field] < 0 || Math.floor(row[field]) !== row[field]) {
                    return false;
                }
            }
            if (!row[0] || !row[1] || row[5] >= MATCH_RESULTS.length) {
                return false;
            }
        }
        return true;
    }
    function renderMatchBlock(block, row) {
        var started;
        var locked;
        var index;
        // Deadlock refuses the details of a private lobby the viewer was not in.
        locked = !!row && row[6] === MATCH_MODE_PRIVATE;
        block.matchId = row && !locked ? row[0] : 0;
        block.panel.visible = !!row;
        if (!row) {
            return;
        }
        setPanelClass(block.panel, MATCH_LOCKED_CLASS, locked);
        for (index = 0; index < MATCH_RESULTS.length; index += 1) {
            setPanelClass(block.panel, MATCH_RESULTS[index].name, index === row[5]);
        }
        setPanelText(block.result, $.Localize(MATCH_RESULTS[row[5]].token));
        try {
            block.hero.SetHeroID(row[1]);
            block.panel.SetDialogVariableInt("hero_id", row[1]);
        } catch (ignore) {
        }
        if (!block.mode) {
            return;
        }
        started = new Date(row[2] * 1000);
        setPanelText(block.mode, $.Localize(matchModeToken(row[6])));
        setPanelText(block.duration, Math.floor(row[3] / 60) + ":" + twoDigits(row[3] % 60));
        setPanelText(block.date, twoDigits(started.getDate()) + "/" + twoDigits(started.getMonth() + 1) + "/" + started.getFullYear() +
            " " + twoDigits(started.getHours()) + ":" + twoDigits(started.getMinutes()));
        setPanelText(block.souls, row[4] < 1000 ? String(row[4]) : Math.floor(row[4] / 1000) + "k");
    }
    function renderMatchRows(history, rows) {
        var index;
        for (index = 0; index < MATCH_ROWS; index += 1) {
            setPanelClass(history.blocks[index].panel, MATCH_PENDING_CLASS, false);
            renderMatchBlock(history.blocks[index], rows[index]);
        }
    }
    function setMatchFeedback(history, stage, status, retry) {
        setPanelClass(history.bar, MATCHES_BAR_START_CLASS, stage === "start");
        setPanelClass(history.bar, MATCHES_BAR_GETTING_CLASS, stage === "getting");
        setPanelText(history.status, status);
        history.canRetry = retry;
        if (isValid(history.retry)) {
            history.retry.visible = retry;
        }
    }
    // state: "" while nothing can be shown yet, "early" with remembered rows, "ready" with this visit's, or "none".
    function startMatchLoading(history, account) {
        var rows = history.memory[account];
        var index;
        var result;
        history.state = rows ? "early" : "";
        if (rows) {
            renderMatchRows(history, rows);
        } else {
            for (index = 0; index < MATCH_ROWS; index += 1) {
                history.blocks[index].matchId = 0;
                history.blocks[index].panel.visible = true;
                setPanelClass(history.blocks[index].panel, MATCH_PENDING_CLASS, true);
                setPanelClass(history.blocks[index].panel, MATCH_LOCKED_CLASS, false);
                for (result = 0; result < MATCH_RESULTS.length; result += 1) {
                    setPanelClass(history.blocks[index].panel, MATCH_RESULTS[result].name, false);
                }
            }
        }
        setMatchFeedback(history, "start", rows ? "Checking for new matches" : "Loading match history", false);
    }
    function rememberMatchRows(history, account, rows) {
        if (!history.memory[account]) {
            history.order.push(account);
            if (history.order.length > MATCH_MEMORY) {
                delete history.memory[history.order.shift()];
            }
        }
        history.memory[account] = rows;
    }
    function failMatchLoading(history) {
        if (history.state === "early") {
            setMatchFeedback(history, "", "Could not check for new matches", true);
            return;
        }
        history.state = "none";
        renderMatchRows(history, []);
        setMatchFeedback(history, "", "Match history is unavailable", true);
    }
    function acceptMatchRows(charts, payload) {
        var history = charts.matches;
        var usable = validMatchRows(payload.matches);
        if (payload.kind === "progress") {
            if (usable && payload.matches.length) {
                history.state = "early";
                renderMatchRows(history, payload.matches);
            }
            setMatchFeedback(history, "getting", history.state === "early" ? "Checking for new matches" : "Getting matches from Deadlock API", false);
        } else if (!usable) {
            failMatchLoading(history);
        } else {
            history.state = payload.matches.length ? "ready" : "none";
            renderMatchRows(history, payload.matches);
            rememberMatchRows(history, charts.account, payload.matches);
            setMatchFeedback(history, "", payload.matches.length ? "" : "No matches found", false);
        }
        applyHistoryView(charts);
    }
    // The stock history failed: Match History comes first, and the chart is one tab away or takes over without rows.
    function applyHistoryView(charts) {
        var failed = charts.mode === "fallback";
        var matches = charts.pending || failed && !charts.manual && !!charts.matches && charts.matches.state !== "none";
        var view = (charts.pending ? "pending" : failed ? "failed" : charts.mode) + (matches ? "|matches" : "");
        if (view === charts.view) {
            return;
        }
        charts.view = view;
        setPanelClass(charts.page, RANK_HISTORY_FALLBACK_CLASS, failed);
        setPanelClass(charts.page, HISTORY_PENDING_CLASS, charts.pending);
        setPanelClass(charts.page, MATCHES_ON_CLASS, matches);
        setPanelClass(charts.page, RANK_HISTORY_ON_CLASS, !!charts.mode && !matches);
        // The page draws its own hover card, so the visible chart takes the mouse. The unseen one must not.
        try {
            charts.rank.panel.hittest = !!charts.mode && !matches;
        } catch (ignore) {
        }
    }
    // The part of a snapshot the close watch follows. Stock stats are left out: our own VS COMMUNITY decision changes them.
    function historySignal(snapshot) {
        return snapshot.active ? snapshot.asyncState + "|" + snapshot.account : "hidden";
    }
    function profileSnapshotKey(snapshot) {
        return snapshot.active ? "visible|" + snapshot.asyncState + "|" + snapshot.account + "|" + snapshot.stats : "hidden";
    }
    // Deadlock leaves the previous player's failure on the page for about 0.4 s after a profile opens. It is not
    // this player's until the state has moved, Deadlock has answered for them, or a time limit has passed.
    function trustFailureLater(charts, delay) {
        var visit = charts.visit;
        schedule(delay, function () {
            if (charts.visit === visit && charts.staleFailure && isValid(charts.page)) {
                charts.staleFailure = false;
                reconcileProfileCharts(charts, readProfileSnapshot(charts));
                armProfileCharts(charts);
            }
        });
    }
    // Keeps charts.failed through a later loading state, so a flicker does not load the page again.
    function readHistoryFailure(charts, account, asyncState) {
        if (asyncState !== "failure") {
            charts.staleFailure = false;
            if (asyncState !== "loading") {
                charts.failed = false;
            }
        } else if (account && !charts.staleFailure) {
            charts.failed = true;
            charts.failureAccount = account;
        }
    }
    // Hero list bars and All Time Stats for profiles whose stock stats are empty. The numbers arrive in the title of a
    // page that draws nothing. Stock numbers are never replaced: Deadlock counts matches the public records miss.
    var TOTAL_COLUMNS = 9;
    var TOTAL_STATS = [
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
    // Not in the public records, so its stock 0 says nothing here.
    var UNKNOWN_TOTAL = "CommendsContainer";
    var TOTALS_UNKNOWN_CLASS = "ShowRankBarebonesTotalUnknown";
    var TOTALS_FILLED_CLASS = "ShowRankBarebonesTotalFilled";
    var HERO_GAMES_CLASS = "ShowRankBarebonesHeroCounted";
    var ALL_HEROES = "all";
    var HERO_ROW_TRIES = 20;
    // Stock sizes: .heroRow is 48px high, and "All Heroes" above them has a 4px margin.
    var HERO_ROW_HEIGHT = 48;
    var HERO_ROWS_TOP = 52;
    var HEROES_SORTED_CLASS = "ShowRankBarebonesHeroesSorted";
    var HERO_WATCH_DELAY = 0.1;
    var HERO_WATCH_AFTER = 5;
    function createHeroTotals(charts) {
        var page = charts.page;
        var chart = createProfileChart(page, "DLHEROT1:", "ShowRankBarebonesTotals", "hero-totals.html", "ALL TIME STATS");
        var totals;
        if (!chart) {
            return null;
        }
        chart.titleLimit = 2048;
        totals = {
            chart: chart,
            list: findChild(page, "HeroList"),
            title: findChild(page, "StatsTitle"),
            left: findChild(page, "StatsLeft"),
            right: findChild(page, "StatsRight"),
            note: findChild(page, "ShowRankBarebonesTotalsNote", "Label"),
            section: null,
            account: "",
            state: "",
            heroes: null,
            healing: {},
            asking: "",
            rows: [],
            rowTries: 0,
            sorted: [],
            shown: "",
            filled: [],
            watching: false,
            watchLeft: 0
        };
        chart.accept = function (payload) {
            acceptHeroTotals(charts, payload);
        };
        root.ShowRankBarebonesHeroListHover = function (over) {
            totals.watchLeft = over ? Infinity : HERO_WATCH_AFTER;
            if (over && totals.state === "ready") {
                watchHeroChoice(charts);
            }
        };
        return totals;
    }
    // "atlas.a.6.24": a hero class and nine base 36 numbers. One malformed row rejects the whole list.
    function parseHeroTotals(text) {
        var heroes = {};
        var sum = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        var rows = typeof text === "string" && text ? text.split(",") : [];
        var parts;
        var row;
        var column;
        for (row = 0; row < rows.length; row += 1) {
            parts = rows[row].split(".");
            if (parts.length !== TOTAL_COLUMNS + 1 || !/^[a-z][a-z0-9_]*$/.test(parts[0]) || parts[0] === ALL_HEROES) {
                return null;
            }
            for (column = 0; column < TOTAL_COLUMNS; column += 1) {
                if (!/^[0-9a-z]{1,9}$/.test(parts[column + 1])) {
                    return null;
                }
                parts[column] = parseInt(parts[column + 1], 36);
                sum[column] += parts[column];
            }
            heroes[rows[row].split(".")[0]] = parts.slice(0, TOTAL_COLUMNS);
        }
        heroes[ALL_HEROES] = sum;
        return rows.length ? heroes : null;
    }
    function acceptHeroTotals(charts, payload) {
        var totals = charts.totals;
        if (totals.asking) {
            settleHealing(totals, payload.kind === "ready" && payload.hero === totals.asking &&
                typeof payload.healing === "number" && isFinite(payload.healing) && payload.healing >= 0 ? payload.healing : null);
        } else if (totals.state === "loading") {
            totals.heroes = payload.kind === "ready" ? parseHeroTotals(payload.heroes) : null;
            totals.state = totals.heroes ? "ready" : "none";
        }
        reconcileProfileCharts(charts, readProfileSnapshot(charts));
        armProfileCharts(charts);
    }
    // A null total shows a dash: the healing of this hero could not be loaded.
    function settleHealing(totals, value) {
        totals.healing[totals.asking] = value;
        totals.asking = "";
        totals.shown = "";
    }
    // 5,276,458, as Deadlock writes it.
    function formatTotal(value) {
        return String(Math.round(value)).replace(/\B(?=(\d{3})+$)/g, ",");
    }
    function clearTotalStats(totals) {
        while (totals.filled.length) {
            setPanelClass(totals.filled.pop(), TOTALS_FILLED_CLASS, false);
        }
        setPanelClass(findChild(totals.left, UNKNOWN_TOTAL), TOTALS_UNKNOWN_CLASS, false);
        setPanelText(totals.note, "");
        totals.shown = "";
    }
    function clearHeroTotals(totals) {
        var index;
        clearTotalStats(totals);
        for (index = 0; index < totals.rows.length; index += 1) {
            setPanelClass(totals.rows[index].panel, HERO_GAMES_CLASS, false);
        }
        unsortHeroRows(totals);
        totals.rows = [];
        totals.rowTries = 0;
        totals.heroes = null;
        totals.healing = {};
        totals.asking = "";
        totals.state = "";
    }
    function heroRowClass(hero) {
        return hero === ALL_HEROES ? "AllHeroesRow" : "hero_" + hero;
    }
    // Finds each hero's list row by Deadlock's own hero class, and the "All Heroes" row by its class.
    function findHeroRows(totals) {
        var rows = [];
        var hero;
        var panels;
        var label;
        for (hero in totals.heroes) {
            if (Object.prototype.hasOwnProperty.call(totals.heroes, hero)) {
                panels = findByClass(totals.list, heroRowClass(hero));
                label = panels && panels.length ? findByClass(panels[0], "heroRowName") : null;
                if (label && label.length) {
                    rows.push({hero: hero, panel: panels[0], label: label[0]});
                }
            }
        }
        return rows;
    }
    // Deadlock lists the most played heroes first when it has stats, and by name when it has none. It rewrites the rows
    // by position when a hero is chosen, so the panels must keep their order. The list stops stacking them instead, and
    // each one gets its sorted place as its position. A transform is not enough: a click then scrolls to the old place.
    // A margin is not either: the place a row had in the stack stays and adds up (both measured in game).
    function sortHeroRows(totals) {
        var places = [];
        var sorted;
        var child;
        var index;
        var games;
        try {
            for (index = 0; index < totals.list.GetChildCount(); index += 1) {
                child = totals.list.GetChild(index);
                if (panelHasClass(child, "heroRow") && !panelHasClass(child, "AllHeroesRow")) {
                    places.push({panel: child, place: places.length, games: 0});
                }
            }
        } catch (ignore) {
            return;
        }
        for (index = 0; index < totals.rows.length; index += 1) {
            games = totals.heroes[totals.rows[index].hero][0];
            for (child = 0; child < places.length; child += 1) {
                if (places[child].panel === totals.rows[index].panel) {
                    places[child].games = games;
                }
            }
        }
        sorted = places.slice().sort(function (a, b) {
            return b.games - a.games || a.place - b.place;
        });
        for (index = 0; index < sorted.length; index += 1) {
            sorted[index].panel.style.position = "0px " + (HERO_ROWS_TOP + index * HERO_ROW_HEIGHT) + "px 0px";
        }
        totals.list.style.height = HERO_ROWS_TOP + sorted.length * HERO_ROW_HEIGHT + "px";
        setPanelClass(totals.list, HEROES_SORTED_CLASS, true);
        totals.sorted = sorted;
    }
    function unsortHeroRows(totals) {
        setPanelClass(totals.list, HEROES_SORTED_CLASS, false);
        if (totals.sorted.length && isValid(totals.list)) {
            totals.list.style.height = "fit-children";
        }
        // Stacking again gives the rows their old positions back.
        totals.sorted = [];
    }
    function showHeroGames(totals) {
        var most = 0;
        var hero;
        var index;
        var row;
        var bar;
        for (hero in totals.heroes) {
            if (hero !== ALL_HEROES && totals.heroes[hero][0] > most) {
                most = totals.heroes[hero][0];
            }
        }
        for (index = 0; index < totals.rows.length; index += 1) {
            row = totals.rows[index];
            bar = row.hero === ALL_HEROES ? null : findChild(row.panel, "ShowRankBarebonesHeroBar", "Panel");
            if (isValid(bar)) {
                bar.style.width = Math.max(1, Math.round(totals.heroes[row.hero][0] / most * 100)) + "%";
                setPanelClass(row.panel, HERO_GAMES_CLASS, true);
            }
        }
    }
    // The stats title names the chosen hero with the same text as its list row.
    function chosenHero(totals) {
        var labels;
        var index;
        var row;
        if (!isValid(totals.section)) {
            labels = findByClass(totals.title, "statSectionName");
            totals.section = labels && labels.length ? labels[0] : null;
        }
        for (index = 0; isValid(totals.section) && index < totals.rows.length; index += 1) {
            row = totals.rows[index];
            if (isValid(row.label) && row.label.text === totals.section.text) {
                // Deadlock can give a row to another hero. Then nothing is shown rather than the wrong numbers.
                return panelHasClass(row.panel, heroRowClass(row.hero)) ? row.hero : "";
            }
        }
        return "";
    }
    function showTotalStats(charts) {
        var totals = charts.totals;
        var hero = chosenHero(totals);
        var stats = profileStatsState(charts);
        var key = hero + "|" + stats;
        var index;
        var stat;
        var panel;
        var panels;
        var value;
        if (key === totals.shown) {
            return;
        }
        clearTotalStats(totals);
        totals.shown = key;
        if (!hero || stats !== "empty") {
            return;
        }
        for (index = 0; index < TOTAL_STATS.length; index += 1) {
            stat = TOTAL_STATS[index];
            panels = stat.block ? findByClass(totals.right, stat.block) : null;
            panel = stat.id ? findChild(totals.left, stat.id) : panels && panels.length ? panels[0] : null;
            value = stat.column < 0 ? totals.healing[hero] : totals.heroes[hero][stat.column];
            if (isValid(panel)) {
                setPanelText(findChild(panel, "ShowRankBarebonesTotal", "Label"), typeof value === "number" ? formatTotal(value) : value === null ? "-" : "...");
                setPanelClass(panel, TOTALS_FILLED_CLASS, true);
                totals.filled.push(panel);
            }
        }
        setPanelClass(findChild(totals.left, UNKNOWN_TOTAL), TOTALS_UNKNOWN_CLASS, true);
        setPanelText(totals.note, "From public match records. Some older matches are missing.");
        if (totals.healing[hero] === undefined && totals.asking !== hero) {
            totals.asking = hero;
            loadChart(totals.chart, totals.account + "|" + hero, "&account_id=" + totals.account + "&hero=" + hero);
        }
    }
    // Deadlock gives no signal for a chosen hero. One label is compared while the mouse is over the list; the
    // 2 s sentinel finds a choice made without it.
    function watchHeroChoice(charts) {
        var totals = charts.totals;
        function look() {
            totals.watchLeft -= 1;
            if (!isValid(charts.page) || totals.state !== "ready" || !(totals.watchLeft > 0) ||
                !panelHasClass(charts.page, "PageVisible")) {
                totals.watching = false;
                totals.watchLeft = 0;
                return;
            }
            showTotalStats(charts);
            schedule(HERO_WATCH_DELAY, look);
        }
        if (!totals.watching) {
            totals.watching = true;
            schedule(HERO_WATCH_DELAY, look);
        }
    }
    // Returns true while fast ticks are needed.
    function updateHeroTotals(charts, snapshot) {
        var totals = charts.totals;
        var waiting = false;
        var stats;
        if (!totals) {
            return false;
        }
        if (snapshot.account !== totals.account) {
            clearHeroTotals(totals);
            unloadChart(totals.chart);
            totals.account = snapshot.account;
        }
        if (!snapshot.account) {
            return false;
        }
        // Decided once per visit: a profile with stock stats needs nothing. The match history loads first, because
        // it is what the visitor waits for.
        if (!totals.state && !charts.pending && snapshot.asyncState !== "loading") {
            stats = profileStatsState(charts);
            if (stats === "empty") {
                totals.state = "loading";
                loadChart(totals.chart, totals.account, "&account_id=" + totals.account);
            } else if (stats === "filled") {
                totals.state = "stock";
            }
        }
        waiting = chartWaiting(totals.chart);
        if (totals.state === "loading" && !waiting && !totals.chart.ready) {
            totals.state = "none";
        }
        if (totals.state !== "ready") {
            return waiting;
        }
        if (totals.asking && !waiting && !totals.chart.ready) {
            settleHealing(totals, null);
        }
        if (totals.watchLeft > 0) {
            watchHeroChoice(charts);
        }
        if (!totals.rows.length || !isValid(totals.rows[0].panel)) {
            totals.rows = findHeroRows(totals);
            showHeroGames(totals);
            sortHeroRows(totals);
            totals.rowTries += 1;
            waiting = waiting || !totals.rows.length && totals.rowTries < HERO_ROW_TRIES;
        }
        showTotalStats(charts);
        return waiting || !!totals.asking;
    }
    // Applies visibility, identity and match-history state to both charts. Returns true while fast ticks are needed.
    function reconcileProfileCharts(charts, snapshot) {
        var active = snapshot.active;
        var account = snapshot.account;
        var asyncState = snapshot.asyncState;
        var mode;
        var waiting;
        if (account !== charts.account) {
            charts.account = account;
            charts.manual = false;
            charts.visit += 1;
            charts.failed = false;
            charts.staleFailure = !!account && asyncState === "failure" && !!charts.failureAccount &&
                charts.failureAccount !== account;
            if (charts.staleFailure) {
                trustFailureLater(charts, PROFILE_STALE_FAILURE_DELAY);
            }
            unloadChart(charts.rank);
            unloadChart(charts.play);
            if (charts.matches && account) {
                startMatchLoading(charts.matches, account);
            }
        }
        readHistoryFailure(charts, account, asyncState);
        mode = !account || !charts.rank ? "" : charts.failed ? "fallback" : charts.manual ? "manual" : "";
        charts.mode = mode;
        charts.pending = !!account && !!charts.matches && !mode && (asyncState === "loading" || charts.staleFailure);
        if (mode) {
            loadChart(charts.rank, account + "|" + charts.group, "&account_id=" + account + "&group=" + charts.group +
                (charts.matches ? "&matches=" + MATCH_ROWS : ""));
        } else {
            unloadChart(charts.rank);
        }
        if (charts.play && account) {
            loadChart(charts.play, account, "&account_id=" + account);
        } else {
            unloadChart(charts.play);
        }
        waiting = chartWaiting(charts.rank);
        if (charts.matches && mode && !charts.rank.ready) {
            if (!waiting && charts.rank.waitTicks === PROFILE_CHART_TIMEOUT_TICKS + 1) {
                failMatchLoading(charts.matches);
            } else if (charts.rank.waitTicks === MATCH_SLOW_TICKS && !charts.matches.state) {
                setPanelText(charts.matches.status, "Still loading. The stats service is slow.");
            }
        }
        applyHistoryView(charts);
        waiting = chartWaiting(charts.play) || waiting;
        if (charts.topbarSwitch) {
            charts.topbarSwitch.update(active);
        }
        waiting = updateHeroTotals(charts, snapshot) || waiting;
        waiting = autoOpenCommunity(charts, snapshot) || waiting;
        if (!active) {
            return false;
        }
        // Loading match history or stats, a pending VS COMMUNITY open and waiting charts tick fast; an
        // unresolved account only briefly.
        return waiting || charts.staleFailure || !!account && (asyncState === "loading" || snapshot.stats === "loading") ||
            !account && charts.idleTicks++ < PROFILE_CHART_IDLE_TICKS;
    }
    // Fast 0.5 s ticks while needed; otherwise a 2 s sentinel compares visibility, match-history state and the
    // viewed account, because no page-entry event is verified: returning by keyboard or back, or a profile change
    // on a visible page, must still be caught without pointer activity. Only a destroyed page stops the loop.
    // Each tick reads one snapshot and reuses it for the sentinel compare, the reconcile and the stored key.
    function armProfileCharts(charts) {
        var token;
        var snapshot;
        if (!charts) {
            return;
        }
        charts.idleTicks = 0;
        if (charts.running && !charts.idle) {
            return;
        }
        charts.running = true;
        charts.idle = false;
        charts.token += 1;
        token = charts.token;
        function tick() {
            if (charts.token !== token) {
                return;
            }
            if (!isValid(charts.page)) {
                charts.running = false;
                return;
            }
            snapshot = readProfileSnapshot(charts);
            charts.closeSignal = historySignal(snapshot);
            if (charts.idle) {
                if (profileSnapshotKey(snapshot) === charts.idleSignal) {
                    schedule(PROFILE_CHART_IDLE_DELAY, tick);
                    return;
                }
                charts.idle = false;
                charts.idleTicks = 0;
            }
            if (reconcileProfileCharts(charts, snapshot)) {
                schedule(PROFILE_CHART_TICK, tick);
                return;
            }
            charts.idle = true;
            charts.idleSignal = profileSnapshotKey(snapshot);
            schedule(PROFILE_CHART_IDLE_DELAY, tick);
        }
        tick();
    }
    // After a signal, looks every 0.05 s for 2 s and acts only when something changed: the page follows a signal by
    // 20-70 ms. The ticks stay as they are, because they also count the time limits.
    function watchProfileClosely(charts) {
        function look() {
            var snapshot;
            var signal;
            if (!isValid(charts.page)) {
                charts.closeTicks = 0;
                return;
            }
            snapshot = readProfileSnapshot(charts);
            signal = historySignal(snapshot);
            if (signal !== charts.closeSignal) {
                charts.closeSignal = signal;
                if (charts.running && !charts.idle) {
                    reconcileProfileCharts(charts, snapshot);
                } else {
                    armProfileCharts(charts);
                }
            }
            charts.closeTicks -= 1;
            if (charts.closeTicks > 0) {
                schedule(PROFILE_CLOSE_TICK, look);
            }
        }
        var watching = charts.closeTicks > 0;
        charts.closeTicks = PROFILE_CLOSE_TICKS;
        if (!watching) {
            look();
        }
    }
    function listenForProfile(charts) {
        var index;
        function listen(name, handler) {
            try {
                $.RegisterForUnhandledEvent(name, handler);
            } catch (ignore) {
                // The ticks still find the change.
            }
        }
        function opened() {
            if (isValid(charts.page)) {
                watchProfileClosely(charts);
            }
        }
        for (index = 0; index < PROFILE_OPEN_SIGNALS.length; index += 1) {
            listen(PROFILE_OPEN_SIGNALS[index], opened);
        }
        listen(PROFILE_ANSWER_SIGNAL, function (account) {
            if (!isValid(charts.page)) {
                return;
            }
            if (charts.staleFailure && String(account) === charts.account) {
                trustFailureLater(charts, PROFILE_ANSWER_DELAY);
            }
            watchProfileClosely(charts);
        });
    }
    function installProfileCharts(record) {
        var page = record.root;
        var charts = {
            record: record,
            page: page,
            rank: createProfileChart(page, "DLRANKH1:", "ShowRankBarebonesRankHistory", "rank-history.html", "RANK HISTORY"),
            play: createProfileChart(page, "DLPLAY1:", "ShowRankBarebonesPlaystyle", "playstyle.html", "PLAYSTYLE"),
            matches: null,
            totals: null,
            topbarSwitch: null,
            asyncPanel: null,
            statsPanel: null,
            gamesPlayed: null,
            communityAccount: "",
            communityTarget: "",
            communityTries: 0,
            buttons: [],
            manual: false,
            mode: "",
            view: "",
            account: "",
            visit: 0,
            failed: false,
            failureAccount: "",
            staleFailure: false,
            pending: false,
            closeTicks: 0,
            closeSignal: "",
            group: 5,
            idleTicks: 0,
            idle: false,
            idleSignal: "",
            token: 0,
            running: false
        };
        var index;
        if (!charts.rank && !charts.play) {
            return null;
        }
        if (charts.rank) {
            for (index = 0; index < RANK_HISTORY_GROUPS.length; index += 1) {
                charts.buttons.push(findChild(page, "ShowRankBarebonesRankHistoryGroup" + RANK_HISTORY_GROUPS[index], "Button"));
            }
            markRankHistoryGroup(charts);
            charts.matches = createMatchHistory(page);
            if (charts.matches) {
                charts.rank.accept = function (payload) {
                    acceptMatchRows(charts, payload);
                };
            }
            root.ShowRankBarebonesRankHistoryOn = function () {
                charts.manual = !!resolveProfileAccount(record);
                reconcileProfileCharts(charts, readProfileSnapshot(charts));
                armProfileCharts(charts);
            };
            root.ShowRankBarebonesMatchesRetry = function () {
                if (!charts.matches || !charts.account || charts.mode !== "fallback" || !charts.matches.canRetry) {
                    return;
                }
                unloadChart(charts.rank);
                startMatchLoading(charts.matches, charts.account);
                reconcileProfileCharts(charts, readProfileSnapshot(charts));
                armProfileCharts(charts);
            };
            root.ShowRankBarebonesRankHistoryOff = function () {
                charts.manual = false;
                reconcileProfileCharts(charts, readProfileSnapshot(charts));
            };
            root.ShowRankBarebonesRankHistoryGroup = function (size) {
                var groupIndex;
                for (groupIndex = 0; groupIndex < RANK_HISTORY_GROUPS.length; groupIndex += 1) {
                    if (RANK_HISTORY_GROUPS[groupIndex] === size && charts.group !== size) {
                        charts.group = size;
                        markRankHistoryGroup(charts);
                        reconcileProfileCharts(charts, readProfileSnapshot(charts));
                        armProfileCharts(charts);
                    }
                }
            };
        }
        charts.totals = createHeroTotals(charts);
        charts.topbarSwitch = createTopbarSwitch(page);
        armProfileCharts(charts);
        if (charts.rank) {
            listenForProfile(charts);
            // Deadlock creates the page hidden and shows it about 0.05 s later, without a signal we could have heard.
            if (charts.closeSignal === "hidden") {
                watchProfileClosely(charts);
            }
        }
        return charts;
    }
    // Deadlock reuses one hover card for every name and starts no script for the next one, so the card watches its
    // account while it is on screen. Menu cards are watched too, because their stats arrive after they open.
    var CARD_WATCH_DELAY = 0.15;
    var CARD_HIDDEN_DELAY = 0.2;
    var CARD_MENU_DELAY = 0.5;
    var CARD_VISIBLE_CLASS = "TooltipVisible";
    var CARD_HIDDEN_CLASS = "ShowRankBarebonesCardHidden";
    // The first check after a new name is too early: the texts of one name do not all change at once.
    var CARD_RANK_AFTER = 2;
    // After an error, such as a rate limit, this card asks for no more stats for a while.
    var CARD_ERROR_PAUSE = 60;
    // Deadlock's own stats, and names the mouse only passes over, get this many checks before the page is asked.
    var CARD_STATS_AFTER = 3;
    var CARD_MEMORY = 60;
    var CARD_STATS_CLASS = "ShowRankBarebonesCardStatsOn";
    function watchedCardHost(panel) {
        var current = panel;
        var depth;
        for (depth = 0; depth < 6 && isValid(current); depth += 1) {
            if (String(current.paneltype).indexOf("CitadelTooltip") === 0 || current.paneltype === "CitadelContextMenuPlayer") {
                return current;
            }
            current = current.GetParent();
        }
        return null;
    }
    function cardMemory(card) {
        var documentRoot = getDocumentRoot(card.record.root);
        if (!documentRoot.__showrank_barebones_cards_v1) {
            documentRoot.__showrank_barebones_cards_v1 = {players: Object.create(null), order: []};
        }
        return documentRoot.__showrank_barebones_cards_v1;
    }
    function rememberCard(card, account, player) {
        var memory = cardMemory(card);
        if (!memory.players[account]) {
            memory.order.push(account);
        }
        memory.players[account] = player;
        while (memory.order.length > CARD_MEMORY) {
            delete memory.players[memory.order.shift()];
        }
    }
    function cardChart(card) {
        var panel;
        if (!card.chart) {
            panel = $.CreatePanel("CitadelHTMLPanel", card.record.root, "ShowRankBarebonesCardChart");
            panel.visible = false;
            panel.hittest = false;
            card.chart = createProfileChart(card.record.root, "DLHEROT1:", "ShowRankBarebonesCard", "hero-totals.html", "");
            card.chart.titleLimit = 2048;
            card.chart.accept = function (payload) {
                var heroes = payload.kind === "ready" ? parseHeroTotals(payload.heroes) : null;
                var player = {favorite: 0, matches: 0, kills: 0};
                if (heroes && typeof payload.favorite === "number" && payload.favorite > 0) {
                    player = {favorite: payload.favorite, matches: heroes[ALL_HEROES][0], kills: heroes[ALL_HEROES][2]};
                }
                if (payload.kind !== "error") {
                    rememberCard(card, card.asked, player);
                } else if (!card.paused) {
                    card.paused = true;
                    schedule(CARD_ERROR_PAUSE, function () {
                        card.paused = false;
                    });
                }
                if (card.asked === card.account) {
                    showCardStats(card, player);
                }
                unloadChart(card.chart);
            };
        }
        return card.chart;
    }
    function showCardStats(card, player) {
        var record = card.record;
        card.settled = true;
        if (!player || !player.matches) {
            setPanelClass(record.root, CARD_STATS_CLASS, false);
            return;
        }
        try {
            card.hero.SetHeroID(player.favorite);
            card.row.SetDialogVariableInt("showrank_hero_id", player.favorite);
        } catch (ignore) {
            return;
        }
        setPanelText(card.matches, formatTotal(player.matches));
        setPanelText(card.kills, formatTotal(player.kills));
        setPanelClass(record.root, CARD_STATS_CLASS, true);
    }
    function watchCard(card) {
        var record = card.record;
        var account;
        var known;
        if (!profileRecordIsValid(record)) {
            return;
        }
        // Deadlock keeps the card after the mouse has left. Nobody sees it then, so this one class is all that is read.
        if (card.tooltip && !panelHasClass(card.tooltip, CARD_VISIBLE_CLASS)) {
            if (!card.hidden) {
                card.hidden = true;
                card.checks = card.settled ? card.checks : 0;
                setPanelClass(record.root, CARD_HIDDEN_CLASS, true);
            }
            schedule(CARD_HIDDEN_DELAY, function () {
                watchCard(card);
            });
            return;
        }
        account = resolveProfileAccount(record);
        if (account !== card.account) {
            card.account = account;
            card.checks = 0;
            card.settled = false;
            setRankImage(record, null);
            setPanelClass(record.root, CARD_STATS_CLASS, false);
        } else if (account) {
            card.checks += 1;
            if (card.checks === CARD_RANK_AFTER) {
                setRankImage(record, account);
            }
            if (panelHasClass(record.root, "StatsActive")) {
                setPanelClass(record.root, CARD_STATS_CLASS, false);
                card.settled = true;
            } else if (!card.settled && card.row && card.checks >= CARD_STATS_AFTER && !panelHasClass(record.root, "Loading")) {
                known = cardMemory(card).players[account];
                if (known) {
                    showCardStats(card, known);
                } else if (!card.paused) {
                    card.settled = true;
                    card.asked = account;
                    loadChart(cardChart(card), account, "&account_id=" + account);
                }
            }
        }
        if (card.hidden) {
            card.hidden = false;
            setPanelClass(record.root, CARD_HIDDEN_CLASS, false);
        }
        schedule(card.tooltip || !card.settled ? CARD_WATCH_DELAY : CARD_MENU_DELAY, function () {
            watchCard(card);
        });
    }
    function installCardWatch(record) {
        var host = watchedCardHost(record.root);
        if (host) {
            watchCard({
                record: record,
                tooltip: host.paneltype === "CitadelContextMenuPlayer" ? null : host,
                row: findChild(record.root, "ShowRankBarebonesCardStats", "Panel"),
                hero: findChild(record.root, "ShowRankBarebonesCardHero", "CitadelHeroImage"),
                matches: findChild(record.root, "ShowRankBarebonesCardMatches", "Label"),
                kills: findChild(record.root, "ShowRankBarebonesCardKills", "Label"),
                chart: null,
                account: null,
                asked: null,
                checks: 0,
                hidden: false,
                paused: false,
                settled: false
            });
        }
    }
    // The one setting. The profile page and the match HUD are separate windows without shared panels or custom events,
    // so both open settings.html: it keeps the choice in browser storage and tells one window what the other changed.
    var SETTINGS_PREFIX = "DLSET1:";
    var SETTINGS_TIMEOUT = 6;
    var TOPBAR_OFF_CLASS = "ShowRankBarebonesTopbarRanksOff";
    function createSettingsPage(owner, answered) {
        var panel = findChild(owner, "ShowRankBarebonesSettingsPage", "CitadelHTMLPanel");
        var page = {request: "", sequence: 0};
        function accept(title) {
            var payload;
            if (!page.request || title.length > 512 || title.indexOf(SETTINGS_PREFIX) !== 0) {
                return;
            }
            try {
                payload = JSON.parse(title.substring(SETTINGS_PREFIX.length));
            } catch (ignore) {
                return;
            }
            if (payload && payload.v === 1 && payload.request === page.request) {
                answered(payload.kind === "ready" && (payload.topbar === "on" || payload.topbar === "off") ? payload.topbar : "");
            }
        }
        if (!isValid(panel) || typeof $.RegisterEventHandler !== "function") {
            return null;
        }
        $.RegisterEventHandler("HTMLTitle", panel, function () {
            accept(eventPayload(arguments));
        });
        page.open = function (choice) {
            page.sequence += 1;
            page.request = "s" + page.sequence.toString(36) + "x" + Math.floor(Math.random() * 2147483647).toString(36);
            panel.SetURL(CHART_BASE_URL + "settings.html?protocol=1&request=" + page.request + (choice ? "&topbar=" + choice : ""));
        };
        page.close = function () {
            if (page.request) {
                page.request = "";
                panel.SetURL("about:blank");
            }
        };
        return page;
    }
    // The HUD asks once when it starts. It opens the page again with a profile, where the choice can change, and then
    // keeps it to hear about that.
    function installTopbarSetting(topbar) {
        var shared = getState(topbar);
        var listening = false;
        var page = createSettingsPage(topbar, function (choice) {
            if (choice && isValid(topbar)) {
                shared.topbarRanks = choice;
                setPanelClass(topbar, TOPBAR_OFF_CLASS, choice === "off");
            }
            if (!listening) {
                page.close();
            }
        });
        if (!page) {
            return;
        }
        setPanelClass(topbar, TOPBAR_OFF_CLASS, shared.topbarRanks === "off");
        page.open("");
        PROFILE_OPEN_SIGNALS.forEach(function (name) {
            try {
                $.RegisterForUnhandledEvent(name, function () {
                    if (!listening && isValid(topbar)) {
                        listening = true;
                        page.open("");
                    }
                });
            } catch (ignore) {
                // The choice then applies from the next match.
            }
        });
    }
    function createTopbarSwitch(profilePage) {
        var on = findChild(profilePage, "ShowRankBarebonesTopbarOn", "Button");
        var off = findChild(profilePage, "ShowRankBarebonesTopbarOff", "Button");
        var label = findChild(profilePage, "ShowRankBarebonesSettingsLabel", "Label");
        var view = {choice: "on", saved: "on", open: false, waiting: 0};
        var page;
        function show(choice, text) {
            view.choice = choice;
            setPanelClass(on, RANK_HISTORY_SELECTED_CLASS, choice === "on");
            setPanelClass(off, RANK_HISTORY_SELECTED_CLASS, choice === "off");
            setPanelText(label, text || "Top bar rank icons");
        }
        page = createSettingsPage(profilePage, function (choice) {
            var saving = view.waiting;
            view.waiting = 0;
            if (choice) {
                view.saved = choice;
                show(choice);
            } else if (saving) {
                show(view.saved, "Could not save. Top bar rank icons");
            }
        });
        if (!page || !isValid(on) || !isValid(off)) {
            return null;
        }
        show("on");
        root.ShowRankBarebonesTopbarRanks = function (enabled) {
            var turn = view.waiting = page.sequence + 1;
            show(enabled ? "on" : "off");
            page.open(enabled ? "on" : "off");
            schedule(SETTINGS_TIMEOUT, function () {
                if (view.waiting === turn && isValid(profilePage)) {
                    view.waiting = 0;
                    show(view.saved, "Could not save. Top bar rank icons");
                }
            });
        };
        view.update = function (active) {
            if (active !== view.open) {
                view.open = active;
                if (active) {
                    page.open("");
                } else {
                    view.waiting = 0;
                    page.close();
                }
            }
        };
        return view;
    }
    function installProfileStatsCommunity() {
        /* PROFILE_STATS_COMMUNITY_RUNTIME: profile_stats_community/panorama/scripts/profile_stats_community.js */
    }
    if (root && (root.paneltype === "CitadelProfileCard" || root.paneltype === "CitadelProfilePage")) {
        var profileRecord = buildProfileRecord(root);
        if (profileRecord) {
            var cardHost = watchedCardHost(root);
            // The card watch alone serves a hover card. This one would also load names the mouse only passes.
            var hoverCard = !!cardHost && cardHost.paneltype !== "CitadelContextMenuPlayer";
            root.ShowRankBarebonesRefresh = function () {
                if (!hoverCard) {
                    startProfileWatch(profileRecord, PROFILE_REFRESH_DELAYS);
                }
                armProfileCharts(profileCharts);
            };
            root.ShowRankBarebonesOpenStatlocker = function () {
                return openStatlocker(profileRecord);
            };
            root.ShowRankBarebonesOpenPlayerProfile = function () {
                return openPlayerProfile(profileRecord);
            };
            root.ShowRankBarebonesCopyAccount = function () {
                return copyAccountId(profileRecord);
            };
            if (!hoverCard) {
                startProfileWatch(profileRecord, STARTUP_REFRESH_DELAYS, true);
            }
            installCardWatch(profileRecord);
        }
        if (root.paneltype === "CitadelProfilePage") {
            profileCharts = profileRecord ? installProfileCharts(profileRecord) : null;
            installProfileStatsCommunity();
        }
    } else if (isValid(root) && root.paneltype === "CitadelHudTopBarPlayer") {
        var topbarRecord = buildTopbarRecord(root);
        // getState also creates the shared state and clears the probe cache in the hideout, in both editions.
        var topbarShared = getState(root);
        // [no-missing: cut begin]
        registerMissingRecord(topbarShared, root);
        // [no-missing: cut end]
        startTopbarWatch(topbarRecord);
        startMatchRoster(topbarShared, root);
    } else if (isValid(root) && root.paneltype === "CitadelHudTopBar") {
        installTopbarSetting(root);
    } else if (isValid(root) && root.paneltype === "CitadelHudEscapeMenu") {
        $.ShowRankBarebonesEscapeOpen = function () {
            startEscapePass(root);
        };
        $.ShowRankBarebonesEscapeOut = function () {
            schedule(0, function () {
                inEscapeTurn(function () {
                    resetEscapePassAfterClose(root);
                });
            });
        };
    } else if (isValid(root) && root.paneltype === "CitadelPostGameScoreboardNew") {
        root.ShowRankBarebonesScoreboardBind = function () {
            bindScoreboardNames(root);
        };
    }
}
());

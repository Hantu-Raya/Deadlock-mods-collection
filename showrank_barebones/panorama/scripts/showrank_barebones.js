(() => {
    "use strict";
    /* VIEWED_PROFILE_IDENTITY_POLICY: scripts/viewed-profile-identity-policy.js */
    const root = $.GetContextPanel();
    let missing = null;
    /* RUNTIME_MODULE: core.js */
    /* RUNTIME_MODULE: rank.js */
    /* RUNTIME_MODULE: bridge.js */
    /* RUNTIME_MODULE: ranks.js */
    /* RUNTIME_MODULE: matching.js */
    /* RUNTIME_MODULE: match.js */
    // [no-missing: cut begin]
    /* RUNTIME_MODULE: missing.js */
    // [no-missing: cut end]
    /* RUNTIME_MODULE: escape.js */
    /* RUNTIME_MODULE: party.js */
    /* RUNTIME_MODULE: profile.js */
    /* RUNTIME_MODULE: history.js */
    /* RUNTIME_MODULE: totals.js */
    /* RUNTIME_MODULE: card.js */
    function installProfileStatsCommunity() {
        /* PROFILE_STATS_COMMUNITY_RUNTIME: profile_stats_community/panorama/scripts/profile_stats_community.js */
    }
    if (root.paneltype === "CitadelHudTopBar") {
        // [no-missing: cut begin]
        missing = installMissing;
        // [no-missing: cut end]
        installMatch(root);
        installTopbarSwitch(root);
    } else if (root.paneltype === "CitadelHudEscapeMenu") {
        installEscape(root);
    } else if (root.paneltype === "CitadelProfilePage") {
        installProfile(root);
        installProfileStatsCommunity();
    } else if (root.paneltype === "CitadelProfileCard") {
        installCard(root);
    } else if (root.paneltype === "CitadelPostGameScoreboardNew") {
        installScoreboard(root);
    }
})();

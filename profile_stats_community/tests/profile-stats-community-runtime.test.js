"use strict";

var path = require("node:path");
var oracle = require("../../scripts/profile-stats-community-runtime-oracle");
var composition = require("../../scripts/profile-stats-community-composition");
var repositoryDir = path.resolve(__dirname, "..", "..");

// The build points this at the script Closure has just made: only there can a renamed protocol key show.
var builtPath = process.env.PROFILE_STATS_COMMUNITY_RUNTIME;

oracle.registerProfileStatsCommunityRuntimeTests({
  sourcePath: builtPath || path.resolve(__dirname, "..", "panorama", "scripts", "profile_stats_community.js"),
  source: builtPath ? undefined : composition.composeProfileStatsCommunitySources(repositoryDir).runtime
});

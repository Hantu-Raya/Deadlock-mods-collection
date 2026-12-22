"use strict";

var path = require("node:path");
var oracle = require("../../scripts/profile-stats-community-runtime-oracle");
var composition = require("../../scripts/profile-stats-community-composition");
var repositoryDir = path.resolve(__dirname, "..", "..");
var hostRoot = process.env.SHOWRANK_BAREBONES_HOST_ROOT || path.resolve(__dirname, "..");
var runtimePath = process.env.SHOWRANK_BAREBONES_RUNTIME;
var runtimeAdapter = {
  sourcePath: runtimePath || path.resolve(hostRoot, "panorama", "scripts", "showrank_barebones.js"),
  contextPanelType: "CitadelProfilePage"
};

if (!runtimePath) {
  runtimeAdapter.source = composition.composeBarebonesSources(repositoryDir, hostRoot).runtime;
}

oracle.registerProfileStatsCommunityRuntimeTests(runtimeAdapter);

"use strict";

var fs = require("node:fs");
var path = require("node:path");
var oracle = require("../../scripts/profile-stats-community-runtime-oracle");
var composition = require("../../scripts/profile-stats-community-composition");
var repositoryDir = path.resolve(__dirname, "..", "..");
var runtimePath = path.resolve(__dirname, "..", "panorama", "scripts", "showrank_barebones.js");
// The oracle's page has only the comparison's panels, so the profile module stays out.
var runtimeAdapter = {
  sourcePath: runtimePath,
  contextPanelType: "CitadelProfilePage",
  source: "function installProfile() {}\n" + composition.composeBarebonesRuntime(repositoryDir, fs.readFileSync(runtimePath, "utf8"), [])
};

oracle.registerProfileStatsCommunityRuntimeTests(runtimeAdapter);

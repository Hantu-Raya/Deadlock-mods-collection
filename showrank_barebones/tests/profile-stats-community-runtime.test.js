"use strict";

var fs = require("node:fs");
var path = require("node:path");
var oracle = require("../../scripts/profile-stats-community-runtime-oracle");
var composition = require("../../scripts/profile-stats-community-composition");
var repositoryDir = path.resolve(__dirname, "..", "..");
var runtimePath = path.resolve(__dirname, "..", "panorama", "scripts", "showrank_barebones.js");
// The build points this at the script Closure has just made: only there can a renamed protocol key show.
var builtPath = process.env.SHOWRANK_BAREBONES_RUNTIME;

// The oracle's page has only the comparison's panels, and ADVANCED leaves no profile installer to stub. So
// the script's first context panel is inert: the profile module installs on it and hears nothing ever after.
// The next request for the context panel is the comparison's own, and everything is real from there on.
function inertProfileModule() {
  var real = $;
  var nothing = new Proxy(function () {}, {
    get: function (target, name) {
      if (name === Symbol.toPrimitive) return function () { return ""; };
      if (name === "paneltype") return "CitadelProfilePage";
      if (name === "GetParent") return function () { return null; };
      return nothing;
    },
    set: function () { return true; },
    apply: function () { return nothing; }
  });
  var asked = 0;
  var booting = true;
  $ = new Proxy({}, {
    get: function (target, name) {
      if (name === "GetContextPanel") return function () {
        asked += 1;
        booting = asked === 1;
        return booting ? nothing : real.GetContextPanel();
      };
      return booting ? nothing : real[name];
    }
  });
}

var composed = builtPath ? "" : composition.composeBarebonesRuntime(repositoryDir, fs.readFileSync(runtimePath, "utf8"), []);
var runtimeAdapter = {
  sourcePath: builtPath || runtimePath,
  contextPanelType: "CitadelProfilePage",
  source: builtPath
    ? "(" + inertProfileModule + ")();\n" + fs.readFileSync(builtPath, "utf8")
    : "function installProfile() {}\n" + composed
};

oracle.registerProfileStatsCommunityRuntimeTests(runtimeAdapter);

// B41: the headings and the rows are separate flows, so only their CSS numbers keep the columns under each other.
var assert = require("node:assert/strict");
var test = require("node:test");
var parseLayout = require("./harness").parseLayout;

var communityDir = path.join(repositoryDir, "profile_stats_community", "panorama");
var read = function (file) { return fs.readFileSync(file, "utf8"); };

// A rule counts when its last compound selector names only the panel's classes, whatever the ancestors are.
function styleOf(css, classes) {
  var found = [];
  Array.from(css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)).forEach(function (rule, order) {
    rule[1].split(",").forEach(function (selector) {
      var last = selector.trim().split(/\s+/).pop();
      if (!/^(\.[\w-]+)+$/.test(last)) return;
      var names = last.slice(1).split(".");
      if (names.every(function (name) { return classes.indexOf(name) !== -1; })) {
        found.push({ rank: names.length * 100000 + order, body: rule[2] });
      }
    });
  });
  var style = {};
  found.sort(function (a, b) { return a.rank - b.rank; }).forEach(function (rule) {
    Array.from(rule.body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)).forEach(function (declaration) {
      var name = declaration[1];
      var value = declaration[2].trim();
      if (name === "margin" || name === "padding") {
        var sides = value.split(/\s+/);
        style[name + "-right"] = sides[1] || sides[0];
        style[name + "-left"] = sides[3] || sides[1] || sides[0];
      } else {
        style[name] = value;
      }
    });
  });
  return style;
}

test("B41: every comparison heading stands over its column of every row", function () {
  var composedCss = composition.composeBarebonesSources(repositoryDir).style;
  var sheets = { community: read(path.join(communityDir, "styles", "profile_stats_community.css")), barebones: composedCss };
  var panels = [];
  (function walk(node) {
    panels.push(node);
    node.children.forEach(walk);
  })(parseLayout(read(path.join(communityDir, "layout", "citadel_db_page_profile.xml"))));
  var classesOf = function (node) { return (node.attributes.class || "").split(/\s+/).filter(Boolean); };
  var having = function (name) { return panels.filter(function (node) { return classesOf(node).indexOf(name) !== -1; }); };

  Object.keys(sheets).forEach(function (sheet) {
    var style = function (node) { return styleOf(sheets[sheet], classesOf(node)); };
    var px = function (value) {
      if (value === undefined) return 0;
      var number = /^(\d+(?:\.\d+)?)(px)?$/.exec(value);
      assert.ok(number && (number[2] || number[1] === "0"), sheet + ": " + value + " is not a fixed length");
      return Number(number[1]);
    };
    var sides = function (node) {
      var own = style(node);
      return [px(own["margin-left"]), px(own["padding-left"]), px(own["padding-right"]), px(own["margin-right"])];
    };
    // Each cell of a right-flowing line: the one filling cell, then fixed cells measured from the right edge.
    var columns = function (line) {
      var right = 0;
      assert.equal(style(line)["flow-children"], "right");
      assert.match(style(line.children[0]).width, /^fill-parent-flow\(/);
      return line.children.slice(1).reverse().map(function (cell) {
        var own = style(cell);
        right += px(own["margin-right"]);
        var span = { right: right, width: px(own["margin-left"]) + px(own.width), text: own["text-align"] };
        right += span.width;
        return span;
      });
    };

    var headings = having("ProfileStatsCommunityColumnHeadings");
    var rows = having("ProfileStatsCommunityMetricRow");
    assert.ok(headings.length === 2 && rows.length >= 18, "the layout has both headings and all rows");
    var expected = columns(headings[0]);
    assert.equal(expected.length, 3);
    headings.concat(rows).forEach(function (line) {
      var actual = columns(line);
      assert.deepEqual(actual.map(function (span) { return [span.right, span.width]; }),
        expected.map(function (span) { return [span.right, span.width]; }), sheet + ": column edges");
      // Player and average are text in both lines; the last column of a row is the track under its heading.
      assert.deepEqual(actual.slice(1).map(function (span) { return span.text; }), ["right", "right"], sheet + ": text edges");
    });
    assert.equal(expected[0].text, "right", sheet + ": VS MATCHES ends where the track ends");

    // Both headings and both groups must get the same share of the panel.
    var split = having("ProfileStatsCommunityGridRow").concat(having("ProfileStatsCommunityColumns"));
    var shape = function (line) {
      return line.children.map(function (child) { return [style(child).width, sides(child)]; });
    };
    split.forEach(function (line) { assert.deepEqual(shape(line), shape(split[0]), sheet + ": the two halves"); });
    ["ProfileStatsCommunityColumns", "ProfileStatsCommunityMetrics", "ProfileStatsCommunityGridRow"].forEach(function (name) {
      assert.ok(having(name).length, sheet + ": no " + name);
      having(name).forEach(function (node) { assert.deepEqual(sides(node), [0, 0, 0, 0], sheet + ": " + name + " is inset"); });
    });
    headings.concat(rows).forEach(function (line) {
      assert.deepEqual(sides(line), [0, 0, 0, 0], sheet + ": a line is inset");
    });
  });
});

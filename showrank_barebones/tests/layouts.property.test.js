'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createGame, parseLayout, buildPanel } = require('./harness');
const { STOCK_KILLS, cssRules } = require('./stock-layouts');

const REPOSITORY_ROOT = path.resolve(__dirname, '..', '..');
const { composeBarebonesRuntime } = require(path.join(REPOSITORY_ROOT, 'scripts', 'profile-stats-community-composition'));
const { deriveNoMissing } = require(path.join(REPOSITORY_ROOT, 'scripts', 'showrank-barebones-editions'));

const PANORAMA = path.join(__dirname, '..', 'panorama');
const SCRIPT = 'scripts/showrank_barebones.js';
const OWN_NAME = /^(ShowRankBarebones|ProfileStatsCommunity)/;

// Ids the script looks up that Deadlock builds itself, so no layout of ours has them.
const GAME_IDS = new Set([
  'Team1Players', 'Team2Players', 'UserName', 'RankedBadge', 'HeroScenePanelBacker',
]);

const OPTIONAL_IDS = new Set(['ProfileStatsCommunityRankImage']);

const BUILT_IDS = {
  'MATCH_COUNT_ID_PREFIX': ['ProfileStatsCommunityMatchCount'],
  '`Team${team}Players`': ['Team1Players', 'Team2Players'],
  '"ShowRankBarebonesMatch" + index': Array.from({ length: 9 }, (_, index) => `ShowRankBarebonesMatch${index}`),
  '"ShowRankBarebonesRankHistoryGroup" + size': [1, 5, 10, 25].map((size) => `ShowRankBarebonesRankHistoryGroup${size}`),
  'imageId': ['ShowRankBarebonesAverageFriendlyImage', 'ShowRankBarebonesAverageEnemyImage'],
  'id': ['ShowRankBarebonesPlaystyle', 'ShowRankBarebonesRankHistory'],
  'id + "Chart"': ['ShowRankBarebonesPlaystyleChart', 'ShowRankBarebonesRankHistoryChart'],
  'id + "Status"': ['ShowRankBarebonesPlaystyleStatus', 'ShowRankBarebonesRankHistoryStatus'],
  'image.id + "Badge"': ['ShowRankBarebonesTopbarRankImageBadge', 'ShowRankBarebonesPlayerListRankImageBadge',
    'ShowRankBarebonesRankImageBadge', 'ShowRankBarebonesAverageFriendlyImageBadge', 'ShowRankBarebonesAverageEnemyImageBadge'],
  'stat.id': ['GamesPlayedContainer', 'GamesWonContainer', 'LastHitsContainer', 'DeniesContainer'],
};
const HELPER_ARGUMENTS = new Set(['id)', 'id']);

const OWNERS = {
  'layout/citadel_hud_top_bar.xml': 'CitadelHudTopBar',
  'layout/citadel_hud_top_bar_player.xml': 'CitadelHudTopBar',
  'layout/hud_escape_menu.xml': 'CitadelHudEscapeMenu',
  'layout/citadel_db_page_profile.xml': 'CitadelProfilePage',
  'layout/profile_card.xml': 'CitadelProfileCard',
  'layout/citadel_ui_context_menu_player.xml': 'CitadelProfileCard',
  'layout/post_game/citadel_db_post_game_scoreboard_new.xml': 'CitadelPostGameScoreboardNew',
};

function listFiles(root, relative = '') {
  return fs.readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(relative, entry.name);
    return entry.isDirectory() ? listFiles(root, child) : [child];
  });
}

const EDITIONS = {
  'normal': new Map(listFiles(PANORAMA).map((file) => [file, fs.readFileSync(path.join(PANORAMA, file), 'utf8')])),
  'no-missing': deriveNoMissing(),
};

function walk(node, visit, parents = []) {
  visit(node, parents);
  for (const child of node.children) walk(child, visit, [...parents, node]);
}

function layoutsOf(files) {
  return [...files].filter(([file]) => file.startsWith('layout/') && file.endsWith('.xml'))
    .map(([file, source]) => ({ file, root: parseLayout(source) }));
}

function handlersOf(layouts) {
  const handlers = [];
  for (const { file, root } of layouts) {
    walk(root, (node) => {
      for (const [event, code] of Object.entries(node.attributes)) {
        if (/^on[a-z]+$/.test(event)) handlers.push({ file, node, event, code, where: `${file} ${node.tag}#${node.attributes.id || ''} ${event}` });
      }
    });
  }
  return handlers;
}

function handlerContext(node) {
  const calls = [];
  const panels = new Map();
  const panel = (label) => {
    if (!panels.has(label)) {
      const target = { label, GetParent: () => null, AddClass() {}, RemoveClass() {} };
      panels.set(label, new Proxy(target, {
        get: (object, name) => (name in object || typeof name !== 'string' || !OWN_NAME.test(name)
          ? object[name] : (...args) => calls.push([name, ...args])),
      }));
    }
    return panels.get(label);
  };
  const own = panel(node.attributes.id ? `#${node.attributes.id}` : 'context');
  const dollar = new Proxy((selector) => panel(selector), {
    get(target, name) {
      if (name === 'GetContextPanel') return () => own;
      if (name === 'DispatchEvent') return (...args) => calls.push(args);
      return OWN_NAME.test(String(name)) ? (...args) => calls.push([name, ...args]) : undefined;
    },
  });
  return { dollar, calls, panel };
}

// Stock handlers are Panorama event lists, such as UIShowTextTooltip( #token ); the rest is JavaScript.
const EVENT_LIST = /^\s*(\w+\s*(\([^()]*\))?\s*;?\s*)*$/;

function checkHandlers(layouts) {
  for (const { code, node, where } of handlersOf(layouts)) {
    if (!/\$|\bif\b|\bvar\b|ShowRankBarebones|ProfileStatsCommunity/.test(code)) {
      assert.match(code, EVENT_LIST, `${where}: neither JavaScript nor an event list`);
      continue;
    }
    const { dollar, calls, panel } = handlerContext(node);
    // Running it also finds a bare event name, which compiles but throws.
    assert.doesNotThrow(() => vm.runInNewContext(code, { $: dollar }), `${where}: ${code}`);
    const tab = calls.findIndex(([name]) => name === 'CitadelProfileShowMatchHistoryTab');
    if (tab >= 0) {
      assert.equal(calls[tab][1], panel(`#${node.attributes.id}`), `${where}: the tab event names another label`);
      assert.ok(calls.slice(0, tab).some(([name]) => name === 'ShowRankBarebonesRankHistoryOff'), `${where}: Rank History stays on`);
    }
  }
}

function checkExports(edition, layouts) {
  const exported = new Map();
  let called = 0;
  for (const { file, code, where } of handlersOf(layouts)) {
    const names = [...code.matchAll(/(?:\)|\$|\b\w+)\s*\.\s*((?:ShowRankBarebones|ProfileStatsCommunity)\w*)/g)].map((match) => match[1]);
    if (!names.length) continue;
    const type = OWNERS[file];
    assert.ok(type, `${where}: no script context is known for this layout`);
    if (!exported.has(type)) {
    const game = createGame({ edition });
    const panel = game.window().add(buildPanel(layouts.map(({ root }) => root).flatMap((root) => root.children)
      .find((node) => node.tag === type)));
    const $ = game.run(panel);
    $.Localize = (token) => token;
    const names = new Set();
    for (const target of [panel, $, panel.GetParent()]) {
      for (const name of Object.keys(target)) {
        if (OWN_NAME.test(name) && typeof target[name] === 'function') names.add(name);
      }
    }
      exported.set(type, names);
    }
    for (const name of names) {
      called += 1;
      assert.ok(exported.get(type).has(name), `${edition} ${where}: the script of ${type} does not export ${name}`);
    }
  }
  assert.ok(called > 10, `${edition}: found only ${called} calls in handlers`);
}

function checkIds(edition, files, layouts) {
  const script = composeBarebonesRuntime(REPOSITORY_ROOT, files.get(SCRIPT));
  const known = new Set();
  for (const { root } of layouts) walk(root, (node) => { if (node.attributes.id) known.add(node.attributes.id); });
  for (const [, id] of script.matchAll(/CreatePanel(?:WithProperties)?\(\s*"\w+",[^;]*?,\s*"(\w+)"/g)) known.add(id);
  const found = [];
  const source = script.replace(/^\s*\/\/.*$/gm, '');
  for (const match of source.matchAll(/\b(findChild|FindChildTraverse|(?<!\.)find)\(/g)) {
    if (/function\s+$/.test(source.slice(0, match.index))) continue;
    const parts = [''];
    let depth = 0;
    for (let at = match.index + match[0].length; depth >= 0; at += 1) {
      const char = source[at];
      if ('([{'.includes(char)) depth += 1;
      if (')]}'.includes(char)) depth -= 1;
      if (char === ',' && depth === 0) parts.push('');
      else if (depth >= 0) parts[parts.length - 1] += char;
    }
    const argument = parts[parts.length - 1].trim();
    if (match[1] === 'FindChildTraverse' && HELPER_ARGUMENTS.has(argument)) continue;
    found.push(argument);
  }
  let checked = 0;
  for (const argument of found) {
    const literal = /^"(\w+)"$/.exec(argument);
    const suffix = /^prefix \+ "(\w+)"$/.exec(argument);
    let ids = literal ? [literal[1]] : BUILT_IDS[argument];
    if (!ids && suffix) {
      ids = [...known].filter((id) => /^PSCMetric/.test(id) && id.endsWith(suffix[1]));
      assert.ok(ids.length, `${edition}: no layout has a PSCMetric…${suffix[1]} panel`);
    }
    assert.ok(ids, `${edition}: lookup of ${argument} is not in BUILT_IDS; add the ids it can build`);
    for (const id of ids) {
      checked += 1;
      assert.ok(known.has(id) || GAME_IDS.has(id) || OPTIONAL_IDS.has(id), `${edition}: no layout has #${id} and the script does not create it`);
    }
  }
  assert.ok(checked > 60, `${edition}: found only ${checked} ids`);
  for (const id of ['ShowRankBarebonesTeamAverageLayer', 'ShowRankBarebonesSettingsPage']) {
    assert.ok(known.has(id), `${edition}: no layout has #${id}`);
  }
}

function checkCredit(edition, layouts) {
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const page = layouts.find(({ file }) => file === 'layout/citadel_db_page_profile.xml');
  let credit = null;
  walk(page.root, (node, parents) => {
    if (node.attributes.id === 'ShowRankBarebonesCredit') credit = { node, parent: parents[parents.length - 1] };
  });
  assert.ok(credit, `${edition}: the profile page has a credit`);
  // Inside the flowing page root it would be pushed off the screen.
  assert.equal(credit.parent.tag, 'AsyncDataPanel', `${edition}: the credit's parent`);
  assert.equal(credit.parent.children.at(-1), credit.node, `${edition}: the credit is drawn last`);
  const texts = [];
  walk(credit.node, (node) => { if (node.attributes.text) texts.push(node.attributes.text); });
  assert.equal(texts.join(' '), `ShowRank v${version} · made by hanturaya`, `${edition}: the credit shows the package version`);
  const link = credit.node.children.find((node) => node.attributes.id === 'ShowRankBarebonesCreditLink');
  const { dollar, calls } = handlerContext(link);
  vm.runInNewContext(link.attributes.onactivate, { $: dollar });
  assert.deepEqual(calls, [['ExternalBrowserGoToURL', 'https://x.com/hanturaya']], `${edition}: the author's link`);
}

// Account labels are there for the script to read. Panorama ignored visible="false", so only the inline style hides them.
function checkAccountHidden(edition, files, layouts) {
  const ids = [];
  for (const { file, root } of layouts) {
    walk(root, (node) => {
      if (!Object.values(node.attributes).some((value) => /\{[^}]*account_id\}/.test(value))) return;
      const where = `${edition} ${file} ${node.tag}#${node.attributes.id || ''}`;
      assert.match(node.attributes.style || '', /(^|;)\s*visibility:\s*collapse\s*(;|$)/, `${where}: the account ID is painted`);
      ids.push(node.attributes.id);
    });
  }
  assert.ok(ids.length >= 4, `${edition}: found only ${ids.length} account labels`);
  for (const [file, source] of files) {
    if (!file.endsWith('.css')) continue;
    for (const [selector, body] of cssRules(source)) {
      const shown = ids.some((id) => selector.includes(`#${id}`)) && /visible/.test(body.visibility || '');
      assert.ok(!shown, `${edition} ${file} ${selector}: shows the account ID again`);
    }
  }
}

// The team averages sit under the stock team kill counts while the scoreboard shows both.
function checkAveragesBelowKills(edition, files, layouts) {
  const bar = layouts.find(({ file }) => file === 'layout/citadel_hud_top_bar.xml').root
    .children.find((node) => node.tag === 'CitadelHudTopBar');
  const layer = bar.children.find((node) => node.attributes.id === 'ShowRankBarebonesTeamAverageLayer');
  assert.ok(layer, `${edition}: the average layer is placed from the top of the top bar`);
  const rules = [...files].filter(([file]) => file.endsWith('.css')).flatMap(([, source]) => cssRules(source));
  // Every value any of our rules gives these panels, so a state rule that moves them counts too.
  const values = (name, property) => rules.filter(([selector, body]) => property in body
    && selector.split(',').some((part) => new RegExp(`[.#]${name}(\\.\\w+)*$`).test(part.trim())))
    .map(([, body]) => body[property]);
  const pixels = (name, property) => values(name, property).map((value) => {
    assert.match(value, /^-?\d+px$/, `${edition}: .${name} ${property}`);
    return parseInt(value, 10);
  });
  const layerTops = pixels('ShowRankBarebonesTeamAverageLayer', 'margin-top');
  assert.ok(layerTops.length, `${edition}: the average layer has no top margin`);
  const images = ['RankImage', 'FriendlyImage', 'EnemyImage'].map((part) => `ShowRankBarebonesTeamAverage${part}`);
  const offsets = images.flatMap((name) => pixels(name, 'margin-top'));
  for (const name of ['ShowRankBarebonesTeamAverageLayer', ...images]) {
    for (const property of ['margin', 'transform', 'position', 'pre-transform-scale2d']) {
      assert.deepEqual(values(name, property), [], `${edition}: .${name} ${property} moves the averages; teach this test`);
    }
  }
  const top = Math.min(...layerTops) + Math.min(0, ...offsets);
  const killsBottom = STOCK_KILLS.containerTop + STOCK_KILLS.rowMargin + STOCK_KILLS.rowHeight;
  // They are placed one pixel into the row's box; the 20px count labels sit at its bottom with their text at the top.
  assert.ok(top >= killsBottom - 1, `${edition}: the team averages start at ${top}px, over the kill counts that end at ${killsBottom}px`);
}

for (const [edition, files] of Object.entries(EDITIONS)) {
  const layouts = layoutsOf(files);
  assert.equal(layouts.length, layoutsOf(EDITIONS.normal).length, `${edition}: a layout is missing`);
  checkHandlers(layouts);
  checkExports(edition, layouts);
  checkIds(edition, files, layouts);
  checkCredit(edition, layouts);
  checkAccountHidden(edition, files, layouts);
  checkAveragesBelowKills(edition, files, layouts);
}

console.log('ok layout properties');

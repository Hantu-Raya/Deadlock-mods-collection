'use strict';

// Compares our copied layouts with the stock layouts of the installed game. Without what the mod adds, and with the
// listed changes undone, a copy must be exactly stock: a game update shows as a difference here.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseLayout } = require('./harness');

const REPOSITORY_ROOT = path.resolve(__dirname, '..', '..');
const { deriveNoMissing } = require(path.join(REPOSITORY_ROOT, 'scripts', 'showrank-barebones-editions'));

const PANORAMA = path.join(__dirname, '..', 'panorama');
const OWN_NAME = /ShowRankBarebones|ProfileStatsCommunity|showrank_barebones|profile_stats_community/;
const OWN_ID = /^(ShowRankBarebones|ProfileStatsCommunity|PSC)/;

const classesOf = (node) => (node.attributes.class || '').split(/\s+/).filter(Boolean);
// Ours by its own name: a PSC or ShowRankBarebones id, or a Panel with no id and only such classes.
const isOwn = (node) => OWN_ID.test(node.attributes.id || '')
  || (!node.attributes.id && node.tag === 'Panel' && classesOf(node).length > 0 && classesOf(node).every((name) => OWN_ID.test(name)));

// Every way a copy may differ from stock beyond plain additions under our own names. Each entry must still apply,
// and `stock` must still be what the game has.
//   remove:  a stock element we leave out
//   change:  a stock attribute we rewrite
//   wrapper: our element around stock ones
//   added:   our element that has no id or class of ours
const DELTAS = {
  'layout/citadel_hud_top_bar.xml': [
    {
      added: (node) => node.attributes.src === 's2r://panorama/styles/citadel_hud_game_announcements.vcss',
      optional: true,
      reason: 'stock announcement CSS for the missing lane; the no-missing edition cuts it',
    },
  ],
  'layout/citadel_ui_context_menu_player.xml': [
    {
      added: (node) => node.attributes.class === 'MenuRow'
        && node.children.some((child) => OWN_NAME.test(child.attributes.onactivate || '')),
      reason: 'Statlocker and copy-account menu rows',
    },
  ],
  'layout/citadel_db_page_profile.xml': [
    ...['matchHistoryLabel', 'showcaseLabel'].map((id, tab) => ({
      change: id, attribute: 'onactivate', stock: `CitadelProfileShowMatchHistoryTab( ${tab} )`,
      reason: 'the tab also turns Rank History off',
    })),
    { wrapper: 'ProfileStatsCommunityHeroScroll', reason: 'VS Community button and panel beside the hero list' },
  ],
  'layout/hud_escape_menu.xml': [
    {
      added: (node) => !node.attributes.id && node.attributes.onactivate === 'CitadelShowWatchPage( true )',
      reason: 'Watch button',
    },
    {
      remove: 'CitadelPrivilegedFeatures#PrivilegedFeatures',
      reason: 'left out since 012e447; why was never recorded (docs/UPDATING.md)',
    },
  ],
};

// Where stock shows the team kill counts, from citadel_hud_top_bar.css. The layout tests keep our team averages below.
const STOCK_KILLS = {
  containerTop: 120, streetBrawlTop: 86, rowMargin: 3, rowHeight: 40,
};

// [selector, declarations] of each rule.
function cssRules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [
    selector.trim(),
    Object.fromEntries(body.split(';').filter((line) => line.includes(':'))
      .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()])),
  ]);
}

function killCountDifferences(css) {
  const rules = cssRules(css);
  const found = (name, property) => rules.filter(([selector, body]) => selector.includes(name) && property in body)
    .map(([selector, body]) => `${selector} { ${property}: ${body[property]} }`).sort();
  const expected = [
    ['KillsAndAbilityPointsContainer', 'margin-top', [
      `.KillsAndAbilityPointsContainer { margin-top: ${STOCK_KILLS.containerTop}px }`,
      `.gamemode_streetbrawl .KillsAndAbilityPointsContainer { margin-top: ${STOCK_KILLS.streetBrawlTop}px }`,
    ]],
    ['.ScoreRow', 'margin', [`.ScoreRow { margin: ${STOCK_KILLS.rowMargin}px 0px }`]],
    ['.ScoreRow', 'height', [`.ScoreRow { height: ${STOCK_KILLS.rowHeight}px }`]],
  ];
  return expected.filter(([name, property, rows]) => found(name, property).join() !== rows.sort().join())
    .map(([name, property]) => `the stock kill counts moved, ${name} ${property} is now: ${found(name, property).join(' ') || 'unset'}`);
}

function walk(node, visit) {
  visit(node);
  node.children.forEach((child) => walk(child, visit));
}

const nameOf = (node) => (node.attributes.id ? `${node.tag}#${node.attributes.id}` : node.tag);

// The stock dump names sources (.vcss) where our copies name compiled files (.vcss_c).
function normalise(tree) {
  walk(tree, (node) => {
    for (const [name, value] of Object.entries(node.attributes)) {
      node.attributes[name] = value.replace(/\.(vcss|vjs|vxml|vsvg)_c\b/g, '.$1');
    }
  });
  return tree;
}

// Removes from our copy everything the mod is allowed to have added.
function withoutAdditions(node, deltas, used) {
  const children = [];
  for (const child of node.children) {
    const wrapper = deltas.find((delta) => delta.wrapper && delta.wrapper === child.attributes.id);
    if (wrapper) {
      used.add(wrapper);
      children.push(...withoutAdditions(child, deltas, used).children);
      continue;
    }
    const added = deltas.find((delta) => delta.added && delta.added(child));
    if (added) used.add(added);
    if (added || isOwn(child)) continue;
    if (child.tag === 'include' && OWN_NAME.test(child.attributes.src || '')) continue;
    const kept = withoutAdditions(child, deltas, used);
    // A <scripts> block that only held our include is our addition too.
    if (child.tag === 'scripts' && child.children.length && !kept.children.length) continue;
    children.push(kept);
  }
  const attributes = {};
  for (const [name, value] of Object.entries(node.attributes)) {
    if (name === 'class') {
      const kept = classesOf(node).filter((token) => !OWN_ID.test(token));
      if (kept.length) attributes.class = kept.join(' ');
    } else if (!(/^on[a-z]+$/.test(name) && OWN_NAME.test(value))) {
      attributes[name] = value;
    }
  }
  return { tag: node.tag, attributes, children };
}

// Applies the listed removals and changes to the stock tree and to our copy, so that both can be compared exactly.
function applyDeltas(stock, ours, deltas, used, problems) {
  for (const delta of deltas) {
    if (delta.remove) {
      walk(stock, (node) => {
        const at = node.children.findIndex((child) => nameOf(child) === delta.remove);
        if (at >= 0) {
          node.children.splice(at, 1);
          used.add(delta);
        }
      });
    }
    if (delta.change) {
      let found = false;
      walk(stock, (node) => {
        if (node.attributes.id !== delta.change) return;
        if (node.attributes[delta.attribute] !== delta.stock) {
          problems.push(`stock ${nameOf(node)} ${delta.attribute} is now "${node.attributes[delta.attribute]}"`);
        }
        delete node.attributes[delta.attribute];
        found = true;
      });
      walk(ours, (node) => {
        if (node.attributes.id !== delta.change) return;
        // Our handler must still do what stock did; the tab event is named through DispatchEvent.
        const [, event, argument] = /^(\w+)\(\s*(\w*)\s*\)$/.exec(delta.stock);
        if (!new RegExp(`'${event}',[^;]*,\\s*${argument}\\s*\\)`).test(node.attributes[delta.attribute] || '')) {
          problems.push(`our ${nameOf(node)} ${delta.attribute} no longer does ${delta.stock}`);
        }
        delete node.attributes[delta.attribute];
        if (found) used.add(delta);
      });
    }
  }
}

// Longest common subsequence of two child lists, so one difference is not reported as many.
function align(stock, ours) {
  const same = (a, b) => nameOf(a) === nameOf(b) && (a.attributes.src === b.attributes.src);
  const table = Array.from({ length: stock.length + 1 }, () => new Array(ours.length + 1).fill(0));
  for (let i = stock.length - 1; i >= 0; i -= 1) {
    for (let j = ours.length - 1; j >= 0; j -= 1) {
      table[i][j] = same(stock[i], ours[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const rows = [];
  for (let i = 0, j = 0; i < stock.length || j < ours.length;) {
    if (i < stock.length && j < ours.length && same(stock[i], ours[j])) rows.push([stock[i++], ours[j++]]);
    else if (j >= ours.length || (i < stock.length && table[i + 1][j] >= table[i][j + 1])) rows.push([stock[i++], null]);
    else rows.push([null, ours[j++]]);
  }
  return rows;
}

function compare(stock, ours, where, problems) {
  for (const name of new Set([...Object.keys(stock.attributes), ...Object.keys(ours.attributes)])) {
    const [theirs, mine] = [stock.attributes[name], ours.attributes[name]];
    if (theirs !== mine) problems.push(`${where}: ${name} is ${JSON.stringify(theirs)} in stock, ${JSON.stringify(mine)} in ours`);
  }
  for (const [theirs, mine] of align(stock.children, ours.children)) {
    if (!mine) problems.push(`${where}: stock ${nameOf(theirs)} is missing or out of order`);
    else if (!theirs) problems.push(`${where}: our ${nameOf(mine)} is not in stock`);
    else compare(theirs, mine, `${where} > ${nameOf(theirs)}`, problems);
  }
}

function differences(stockSource, ourSource, deltas = []) {
  const stock = normalise(parseLayout(stockSource));
  const copy = normalise(parseLayout(ourSource));
  const used = new Set();
  const problems = [];
  applyDeltas(stock, copy, deltas, used, problems);
  compare(stock, withoutAdditions(copy, deltas, used), 'root', problems);
  for (const delta of deltas) {
    if (!used.has(delta) && !delta.optional) problems.push(`the listed delta no longer applies: ${delta.remove || delta.change || delta.wrapper || delta.reason}`);
  }
  return problems;
}

function findGameArchive() {
  if (process.env.DEADLOCK_VPK) return process.env.DEADLOCK_VPK;
  const steamRoots = [
    'C:/Program Files (x86)/Steam',
    path.join(os.homedir(), '.steam/steam'),
    path.join(os.homedir(), '.local/share/Steam'),
  ];
  if (process.platform === 'win32') {
    const registry = spawnSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8' });
    const installed = /SteamPath\s+REG_SZ\s+(.+?)\s*$/m.exec(registry.stdout || '');
    if (installed) steamRoots.unshift(installed[1]);
  }
  const libraries = [...steamRoots];
  for (const root of steamRoots) {
    const list = path.join(root, 'steamapps', 'libraryfolders.vdf');
    if (!fs.existsSync(list)) continue;
    for (const [, library] of fs.readFileSync(list, 'utf8').matchAll(/"path"\s+"([^"]+)"/g)) {
      libraries.push(library.replace(/\\\\/g, '\\'));
    }
  }
  return libraries.map((library) => path.join(library, 'steamapps/common/Deadlock/game/citadel/pak01_dir.vpk'))
    .find((file) => fs.existsSync(file));
}

function readStock(archive, files) {
  const tool = process.env.SOURCE2VIEWER_CLI
    || path.join(REPOSITORY_ROOT, '.tmp', 'source2viewer-cli', 'Source2Viewer-CLI.exe');
  if (!fs.existsSync(tool)) {
    throw new Error(`Deadlock is installed but there is no Source2Viewer-CLI at ${tool}; set SOURCE2VIEWER_CLI (21.2 or newer)`);
  }
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'showrank-stock-'));
  try {
    const filter = files.map((file) => `panorama/${file.replace(/\.(xml|css)$/, '.v$1_c')}`).join(',');
    const run = spawnSync(tool, ['-i', archive, '-o', output, '-d', '-e', 'vxml_c,vcss_c', '-f', filter], { cwd: output, encoding: 'utf8' });
    return new Map(files.map((file) => {
      const dumped = path.join(output, 'panorama', file);
      // The tool exits with 0 even when it cannot read a file, so the output is what counts.
      if (!fs.existsSync(dumped)) {
        const log = `${run.error?.message || ''}${run.stdout || ''}${run.stderr || ''}`;
        throw new Error(`${tool} did not decompile ${file}; the game may need a newer version\n${log.slice(0, 2000)}`);
      }
      return [file, fs.readFileSync(dumped, 'utf8')];
    }));
  } finally {
    fs.rmSync(output, { recursive: true, force: true });
  }
}

function main() {
  const archive = findGameArchive();
  if (!archive) {
    console.log('SKIPPED stock layout check: Deadlock is not installed (set DEADLOCK_VPK to its game/citadel/pak01_dir.vpk).');
    return;
  }
  if (!fs.existsSync(archive)) throw new Error(`DEADLOCK_VPK does not exist: ${archive}`);
  const layoutRoot = path.join(PANORAMA, 'layout');
  const files = fs.readdirSync(layoutRoot, { recursive: true })
    .map((file) => `layout/${file.replace(/\\/g, '/')}`).filter((file) => file.endsWith('.xml'));
  const topBarStyle = 'styles/citadel_hud_top_bar.css';
  const stock = readStock(archive, [...files, topBarStyle]);
  const editions = {
    'normal': new Map(files.map((file) => [file, fs.readFileSync(path.join(PANORAMA, file), 'utf8')])),
    'no-missing': deriveNoMissing(),
  };
  const problems = new Set(killCountDifferences(stock.get(topBarStyle)));
  for (const ours of Object.values(editions)) {
    for (const file of files) {
      for (const problem of differences(stock.get(file), ours.get(file), DELTAS[file])) problems.add(`${file}: ${problem}`);
    }
  }
  if (problems.size) {
    console.error(`Layouts differ from the installed game (${problems.size}):\n${[...problems].join('\n')}`);
    console.error('Start from the new stock file and reapply only our additions: docs/UPDATING.md.');
    process.exitCode = 1;
    return;
  }
  console.log(`ok stock layouts: ${files.length} match ${archive}`);
}

if (require.main === module) main();

module.exports = { STOCK_KILLS, cssRules };

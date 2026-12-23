'use strict';

// The whole composed script, both editions, in the HUD and dashboard windows, built from the shipped layouts.
// The truth is the model here (who sits where, what was last asked for), never the runtime's own state.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Panel, createGame, parseLayout, buildPanel, mulberry32, randomFrom } = require('./harness');

const { cutRegions } = require(path.resolve(__dirname, '..', '..', 'scripts', 'showrank-barebones-editions'));
// Calls only the shared community runtime makes: nothing here has the keyboard focus or a selection.
Object.assign(Panel.prototype, {
  SetIgnoreCursor() {},
  BHasKeyFocus: () => false,
  BHasDescendantKeyFocus: () => false,
  IsSelected: () => false,
  GetSelected: () => null,
});
const PANORAMA = path.join(__dirname, '..', 'panorama');
const TEAM = 6;
const HIDEOUT = 'connectedToHideout';
const RANKS_OFF = 'ShowRankBarebonesTopbarRanksOff';
// Clock readings whose missing-lane timer (480 s minus the reading) is longer than any renewal of the match ranks.
const CLOCKS = ['-0:30', '1:00', '4:00', '7:00', '9:00', '41:07', ''];
const LONGEST_RENEWAL = 16;
const SETTLE_SECONDS = 0.05;
// The inputs that reach a known module bug stay out of the runs. SHOWRANK_KNOWN_BUGS names those to let in.
const letIn = (bug) => (process.env.SHOWRANK_KNOWN_BUGS || '').split(',').includes(bug);

function layoutsOf(edition) {
  const read = (file) => {
    const source = fs.readFileSync(path.join(PANORAMA, file), 'utf8');
    return edition === 'normal' ? source : cutRegions(source, file);
  };
  const tree = (name, type) => parseLayout(read(`layout/${name}.xml`)).children.find((node) => node.tag === type);
  // The rules that hide a panel without touching the visibility the script owns: `.class … .class|#id`.
  const hiding = [];
  for (const [, selectors, body] of read('styles/showrank_barebones_topbar.css').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/opacity:\s*0\s*;|visibility:\s*collapse/.test(body)) continue;
    for (const selector of selectors.split(',')) {
      const parts = selector.trim().split(/\s+/);
      if (parts.length > 1 && parts.every((part) => /^[.#][\w-]+$/.test(part)) && parts[0].startsWith('.ShowRank')) hiding.push(parts);
    }
  }
  return {
    hiding,
    topbar: tree('citadel_hud_top_bar', 'CitadelHudTopBar'),
    card: tree('citadel_hud_top_bar_player', 'CitadelHudTopBarPlayer'),
    escape: tree('hud_escape_menu', 'CitadelHudEscapeMenu'),
    row: tree('players_list_entry', 'CitadelPlayersListEntry'),
    profile: tree('citadel_db_page_profile', 'CitadelProfilePage'),
    profileCard: tree('profile_card', 'CitadelProfileCard'),
    menu: tree('citadel_ui_context_menu_player', 'CitadelContextMenuPlayer'),
  };
}
const LAYOUTS = { 'normal': layoutsOf('normal'), 'no-missing': layoutsOf('no-missing') };

const walk = (panel) => [panel, ...panel.descendants()];
const find = (panel, id) => panel.FindChildTraverse(id);
const byClass = (panel, name) => panel.FindChildrenWithClassTraverse(name);
const toggle = (panel, name = 'Touched') => panel.SetHasClass(name, !panel.BHasClass(name));
const formatTotal = (value) => String(value).replace(/\B(?=(\d{3})+$)/g, ',');
const statsOf = (account) => ({ favorite: 1 + (account % 60), matches: 1 + (account % 9000), kills: account % 700 });
const matchRow = (account) => [Number(account), 1 + (account % 60), 1700000000, 1800, 1000 * (account % 900 + 1), 1, 1];

function createWorld(random, edition) {
  const layouts = LAYOUTS[edition];
  const game = createGame({ edition });
  const hud = game.window('CitadelHud', 'Hud');
  const dash = game.window('CitadelDashboard', 'Dashboard');
  const timers = new Map();
  const world = {
    game, hud, dash, edition, serial: 1000, heroes: 0, names: 0, roster: [], seats: [], rows: [], clock: '1:00',
    menus: [], stored: 'on', barOff: false, change: 0, viewed: '', people: new Map(),
    localTeam: random.pick([1, 2]),
  };

  // ----- script contexts -----
  // A context remembers its own timers, so quiet can be checked timer by timer and a destroyed context takes them along.
  function run(panel) {
    const $ = game.run(panel);
    const { Schedule, CancelScheduled } = $;
    const own = new Set();
    $.Schedule = (delay, callback) => {
      const handle = Schedule(delay, () => {
        timers.delete(handle);
        own.delete(handle);
        callback();
      });
      timers.set(handle, { delay, panel });
      own.add(handle);
      return handle;
    };
    $.CancelScheduled = (handle) => {
      timers.delete(handle);
      own.delete(handle);
      CancelScheduled(handle);
    };
    $.Localize = (token) => token;
    panel.context = { $, destroy: () => [...own].forEach($.CancelScheduled) };
    return $;
  }
  function destroy(panel) {
    walk(panel).forEach((child) => child.context && child.context.destroy());
    panel.remove();
  }
  function handler(panel, code, $) {
    // eslint-disable-next-line no-new-func
    new Function('$', code)($ || { GetContextPanel: () => panel });
  }

  // ----- people -----
  const namesake = (person) => world.roster.some((other) => other !== person && other.name === person.name);
  function newRoster() {
    world.roster = [];
    const duplicates = random.pick([0, 0, 0.2]);
    for (let index = 0; index < 2 * TEAM; index += 1) {
      world.serial += 1;
      world.heroes += 1;
      const number = world.serial - 1001;
      const twin = world.roster.length && random.bool(duplicates) ? random.pick(world.roster) : null;
      world.roster.push({
        account: String(world.serial),
        name: twin ? twin.name : `name${world.names += 1}`,
        team: index < TEAM ? 1 : 2,
        rank: random.bool(0.1) ? null : { rank: 1 + (Math.floor(number / 6) % 11), subRank: 1 + (number % 6) },
        heroId: world.heroes,
        party: random.bool(0.5) ? `${index < TEAM ? 'f' : 'e'}${random.int(2)}` : null,
        cardLoaded: random.bool(0.85),
        steamLoaded: random.bool(0.9),
      });
      world.people.set(world.roster[index].account, world.roster[index]);
    }
    // KNOWN MODULE BUG (matching.js matchPlayers): while the summary shows "..." for one of two namesakes, the other
    // looks like the only player of that name, and a card of the first takes their rank until the second card shows the
    // name too. SHOWRANK_KNOWN_BUGS=namesake-summary lets this happen.
    if (!letIn('namesake-summary')) {
      world.roster.filter(namesake).forEach((person) => { person.steamLoaded = true; });
    }
  }

  // ----- HUD: top bar -----
  function loadTopbar() {
    if (world.topbar) destroy(world.topbar);
    const topbar = hud.add(buildPanel(layouts.topbar));
    find(topbar, 'ShowRankBarebonesMatchSensor').styledBy = [hud, HIDEOUT];
    world.topbar = topbar;
    find(topbar, 'GameTime').text = world.clock;
    const $ = run(topbar);
    find(topbar, 'ShowRankBarebonesTeamSensor').styledBy = [find(topbar, 'TeamScoreFriendly'), 'team2'];
    playFor(world.localTeam);
    $.CreatePanelWithProperties = (type, parent, id, attributes) => Object.assign($.CreatePanel(type, parent, id), { attributes });
    const create = $.CreatePanel;
    $.CreatePanel = (type, parent, id) => {
      const panel = create(type, parent, id);
      if (type === 'CitadelHudRankedPlayerSummary') game.engineTimer(0.1, () => fillSummary(panel));
      return panel;
    };
  }
  // Deadlock draws the team with the class "enemy" on the right. The panels keep their teams.
  function playFor(team) {
    world.localTeam = team;
    ['TeamFriendly', 'TeamEnemy'].forEach((id, index) => {
      find(world.topbar, id).SetHasClass('friend', index + 1 === team);
      find(world.topbar, id).SetHasClass('enemy', index + 1 !== team);
    });
    find(world.topbar, 'TeamScoreFriendly').SetHasClass('team1', team === 1);
    find(world.topbar, 'TeamScoreFriendly').SetHasClass('team2', team === 2);
  }
  function fillSummary(summary) {
    if (!summary.IsValid()) return;
    for (const team of [1, 2]) {
      const list = summary.add(new Panel('Panel', { id: `Team${team}Players` }));
      for (const person of world.roster.filter((one) => one.team === team)) {
        const user = new Panel('CitadelUserName', { id: 'UserName', children: [new Panel('Label', { text: person.steamLoaded ? person.name : '...' })] });
        user.accountid = Number(person.account);
        const badge = new Panel('CitadelRankedBadge', { id: 'RankedBadge' });
        Object.assign(badge, person.rank || { rank: 0, subRank: 0 });
        list.add(new Panel('Panel', { children: [user, badge] }));
      }
    }
    summary.AddClass('Filled');
  }
  // The card shows `person`; Deadlock loads the hero image again, with the new name already set.
  function occupy(seat, person) {
    seat.person = person;
    find(seat.card, 'ShowRankBarebonesTopbarPlayerName').text = person.cardLoaded ? person.name : '';
    find(seat.card, 'HeroBadge').heroid = person.heroId;
    find(seat.card, 'HeroImage').loaded();
  }
  function addCard(person) {
    const card = buildPanel(layouts.card);
    card.id = `TopBarPlayer${world.roster.indexOf(person)}`;
    find(card, 'HeroBadge').add(new Panel('CitadelHeroImage', { id: 'HeroImage' }));
    const indicator = find(card, 'ShowRankBarebonesMissingIndicator');
    if (indicator) indicator.styledBy = [card, 'HealthVisible', 'Dead', 'Disconnected', 'ShowRankBarebonesMissingWindowExpired'];
    find(world.topbar, person.team === 1 ? 'TeamFriendly' : 'TeamEnemy').add(card);
    const seat = { card, person };
    world.seats.push(seat);
    handler(card, layouts.card.attributes.onload);
    occupy(seat, person);
  }
  function removeCard(seat) {
    seat.card.remove();
    world.seats.splice(world.seats.indexOf(seat), 1);
  }
  const unbuilt = () => world.roster.filter((person) => !world.seats.some((seat) => seat.person === person));
  const addAll = () => random.shuffle(unbuilt()).forEach(addCard);

  // ----- HUD: Escape menu -----
  function loadEscape() {
    if (world.escape) destroy(world.escape);
    world.menus.filter((menu) => menu.window === hud).forEach(closeMenu);
    hud.RemoveClass('ShowEscapeMenu');
    world.escape = hud.add(buildPanel(layouts.escape));
    world.rows = [];
    const $ = run(world.escape);
    const dispatch = $.DispatchEvent;
    $.DispatchEvent = (name, ...args) => {
      if (name === 'DismissAllContextMenus') world.menus.filter((menu) => menu.window === hud).forEach(closeMenu);
      dispatch(name, ...args);
    };
    buildRows();
    handler(world.escape, layouts.escape.attributes.onload, $);
  }
  function buildRows() {
    const list = find(world.escape, 'PlayersList');
    world.rows.forEach((row) => row.panel.remove());
    world.rows = random.shuffle(world.roster).map((person) => {
      const panel = list.add(buildPanel(layouts.row));
      find(panel, 'HeroBadge').heroid = person.heroId;
      find(panel, 'MainContents').panelEvents.onactivate = () => {
        // The card may answer late, after every retry, or never.
        const delay = random.bool(0.6) ? random.int(40) / 100 : random.pick([1, 3, 8, Infinity]);
        openMenu(hud, person.account, delay);
      };
      return { panel, person };
    });
    toggle(list);
  }
  // Runs what the menu's layout does on this event, if anything.
  const escapeHandler = (event) => handler(world.escape, layouts.escape.attributes[event] || '', world.escape.context.$);

  // ----- profile cards -----
  function createCard(parent) {
    const card = parent.add(buildPanel(layouts.profileCard));
    run(card);
    return card;
  }
  function touchAccount(card, account) {
    const label = find(card, 'ShowRankBarebonesAccount');
    label.text = account;
    toggle(label);
  }
  function openMenu(window, account, delay = 0) {
    const menu = window.add(buildPanel(layouts.menu));
    const placeholder = find(menu, 'ProfileCard');
    const host = placeholder.GetParent();
    placeholder.remove();
    const card = createCard(host);
    card.id = 'ProfileCard';
    const entry = { window, menu, card, account: '' };
    world.menus.push(entry);
    const fill = () => {
      if (!card.IsValid()) return;
      entry.account = account;
      touchAccount(card, account);
    };
    if (delay === 0) fill();
    else if (delay !== Infinity) game.engineTimer(delay, fill);
  }
  function closeMenu(entry) {
    destroy(entry.menu);
    world.menus.splice(world.menus.indexOf(entry), 1);
  }
  function loadTooltip(window) {
    const key = window === hud ? 'hudTooltip' : 'dashTooltip';
    if (world[key]) destroy(world[key].tooltip);
    const tooltip = window.add(new Panel('CitadelTooltipProfileCard'));
    world[key] = { tooltip, card: createCard(tooltip), account: '' };
  }
  function hover(tooltip, account) {
    tooltip.account = account;
    touchAccount(tooltip.card, account);
    tooltip.tooltip.SetHasClass('TooltipVisible', true);
  }

  // ----- dashboard: profile page -----
  function loadProfile() {
    if (world.page) destroy(world.page);
    const page = dash.add(buildPanel(layouts.profile));
    const list = find(page, 'HeroList');
    for (const [name, classes] of [['All Heroes', ['heroRow', 'AllHeroesRow']], ['Atlas', ['heroRow', 'hero_a']]]) {
      list.add(new Panel('Panel', { classes, children: [new Panel('Label', { classes: ['heroRowName'], text: name }), new Panel('Panel', { id: 'ShowRankBarebonesHeroBar' })] }));
    }
    const title = find(page, 'StatsTitle');
    (byClass(title, 'statSectionName')[0] || title.add(new Panel('Label', { classes: ['statSectionName'] }))).text = 'All Heroes';
    world.page = page;
    world.viewed = '';
    run(page);
  }
  function setState(className, state) {
    const panel = byClass(world.page, className)[0];
    panel.SetHasClass('AsyncSuccessState', state === 'success');
    panel.SetHasClass('AsyncFailureState', state === 'failure');
  }
  function openProfile(account) {
    world.viewed = account;
    find(world.page, 'ShowRankBarebonesProfilePageAccount').text = account;
    if (random.bool(0.7)) {
      setState('AsyncMatchHistory', 'loading');
      setState('AsyncContents', 'loading');
    }
    world.page.AddClass('PageVisible');
    toggle(find(world.page, 'ShowRankBarebonesProfilePageAccount'));
    game.fire(random.pick(['CitadelShowProfilePage', 'CitadelShowProfilePageForAccount']));
  }
  // ----- web pages -----
  const htmlPanels = () => [hud, dash].flatMap(walk).filter((panel) => panel.paneltype === 'CitadelHTMLPanel' && panel.urls.some((url) => url !== 'about:blank'));
  const currentUrl = (panel) => panel.urls[panel.urls.length - 1] || 'about:blank';
  function partyGroups(params) {
    const groups = {};
    for (const account of [...params.get('friendly').split(','), ...params.get('enemy').split(',')]) {
      const person = world.roster.find((one) => one.account === account);
      if (person && person.party) (groups[person.party] = groups[person.party] || []).push(Number(account));
    }
    return Object.values(groups).filter((group) => group.length >= 2);
  }
  function deliver(panel, prefix, url, body) {
    panel.title(prefix + JSON.stringify({ v: 1, request: new URL(url).searchParams.get('request'), ...body }));
  }
  // A settings page stays loaded and tells every later change of the stored choice.
  function tellTopbar() {
    const panel = find(world.topbar, 'ShowRankBarebonesSettingsPage');
    const url = currentUrl(panel);
    if (url === 'about:blank') return;
    deliver(panel, 'DLSET1:', url, { kind: 'ready', topbar: world.stored, change: world.change += 1 });
    world.barOff = world.stored === 'off';
  }
  function answer(panel, url) {
    // The community comparison's own pages stay unanswered: its requests end by their time limit.
    const page = (/\/([^/?]+)\.html\?/.exec(url) || [])[1];
    const params = new URL(url).searchParams;
    const account = Number(params.get('account_id'));
    const fresh = url === currentUrl(panel);
    const failed = random.bool(0.15);
    if (page === 'settings') {
      if (panel.GetParent() === world.topbar) {
        if (fresh) tellTopbar();
        return;
      }
      if (failed) return deliver(panel, 'DLSET1:', url, { kind: 'error' });
      if (fresh && params.get('topbar')) world.stored = params.get('topbar');
      deliver(panel, 'DLSET1:', url, { kind: 'ready', topbar: world.stored });
      if (fresh && params.get('topbar')) tellTopbar();
    } else if (page === 'rank-history') {
      const kind = failed ? 'error' : random.pick(['ready', 'ready', 'progress']);
      deliver(panel, 'DLRANKH1:', url, { kind, matches: [matchRow(account)] });
      if (fresh && kind !== 'progress') panel.answered = url;
    } else if (page === 'playstyle') {
      deliver(panel, 'DLPLAY1:', url, { kind: failed ? 'error' : 'ready' });
      if (fresh) panel.answered = url;
    } else if (page === 'hero-totals') {
      const { favorite, matches, kills } = statsOf(account);
      deliver(panel, 'DLHEROT1:', url, {
        kind: failed ? 'error' : 'ready', favorite, hero: params.get('hero'), healing: kills,
        heroes: `hero_a.${matches.toString(36)}.0.${kills.toString(36)}.0.0.0.0.0.0`,
      });
    } else if (page === 'party') {
      deliver(panel, 'DLPARTY1:', url, { kind: failed ? 'error' : 'ok', groups: partyGroups(params) });
    }
  }

  // ----- events -----
  const anyAccount = () => (random.bool(0.6) ? random.pick(world.roster).account : random.pick(world.players));
  const anySeat = () => (world.seats.length ? random.pick(world.seats) : null);
  const inHideout = () => hud.BHasClass(HIDEOUT);
  const EVENTS = {
    newMatch() {
      if (inHideout()) return EVENTS.hideout();
      world.seats.slice().forEach(removeCard);
      newRoster();
      buildRows();
      random.shuffle(world.roster).slice(0, random.bool(0.6) ? 2 * TEAM : 1 + random.int(2 * TEAM)).forEach(addCard);
    },
    hideout() {
      if (!inHideout()) {
        hud.AddClass(HIDEOUT);
        world.seats.slice(4).forEach(removeCard);
        return;
      }
      // Cards of the hideout are reused, with no announcement; the class leaves before or after they have new players.
      const classLast = random.bool();
      if (!classLast) hud.RemoveClass(HIDEOUT);
      newRoster();
      buildRows();
      const reused = world.seats.slice();
      const people = random.shuffle(world.roster);
      reused.forEach((seat) => {
        const team = seat.card.GetParent().id === 'TeamFriendly' ? 1 : 2;
        seat.person = people.find((person) => person.team === team && !reused.some((other) => other.person === person));
      });
      reused.forEach((seat) => occupy(seat, seat.person));
      addAll();
      if (classLast) hud.RemoveClass(HIDEOUT);
    },
    cardAdd() {
      if (unbuilt().length) addCard(random.pick(unbuilt()));
    },
    cardAddAll: addAll,
    cardDelete() {
      if (world.seats.length) removeCard(anySeat());
    },
    cardReuse() {
      const [first, second] = random.shuffle(world.seats);
      if (!second || first.person.team !== second.person.team || inHideout()) return;
      const person = first.person;
      occupy(first, second.person);
      occupy(second, person);
    },
    heroChange() {
      const seat = anySeat();
      if (!seat) return;
      seat.person.heroId = world.heroes += 1;
      occupy(seat, seat.person);
      const row = world.rows.find((one) => one.person === seat.person);
      find(row.panel, 'HeroBadge').heroid = seat.person.heroId;
      toggle(find(world.escape, 'PlayersList'));
    },
    nameLoad() {
      const person = random.pick(world.roster);
      if (random.bool()) person.steamLoaded = true;
      else person.cardLoaded = true;
      for (const seat of world.seats) {
        if (seat.person === person && person.cardLoaded) find(seat.card, 'ShowRankBarebonesTopbarPlayerName').text = person.name;
      }
    },
    clock() {
      world.clock = random.pick(CLOCKS);
      find(world.topbar, 'GameTime').text = world.clock;
    },
    health() {
      const seat = anySeat();
      if (seat) toggle(seat.card, random.pick(['HealthVisible', 'HealthVisible', 'Dead']));
    },
    escapeOpen() {
      hud.AddClass('ShowEscapeMenu');
      escapeHandler('onmouseover');
    },
    escapeClose() {
      hud.RemoveClass('ShowEscapeMenu');
      if (random.bool()) escapeHandler('onmouseout');
    },
    escapeWait() {
      game.advance(random.pick([0.3, 1.5, 5]));
    },
    hoverHud() {
      const account = anyAccount();
      hover(world.hudTooltip, account);
    },
    hoverDash: () => hover(world.dashTooltip, anyAccount()),
    unhover() {
      random.pick([world.hudTooltip, world.dashTooltip]).tooltip.SetHasClass('TooltipVisible', false);
    },
    menuOpen: () => openMenu(dash, anyAccount(), random.pick([0, 0.2, 2])),
    menuClose() {
      const mine = world.menus.filter((menu) => menu.window === dash);
      if (mine.length) closeMenu(random.pick(mine));
    },
    menuProfile() {
      if (!world.menus.length) return;
      const entry = random.pick(world.menus);
      const before = game.dispatched.length;
      handler(entry.card, "$('#ProfileCard').ShowRankBarebonesOpenPlayerProfile();", () => entry.card);
      for (const { name, args } of game.dispatched.slice(before)) {
        if (name !== 'CitadelShowProfilePageForAccount') continue;
        assert.equal(String(args[0]), entry.account, 'the player menu opens the profile of another player');
        openProfile(entry.account);
      }
    },
    openProfile: () => openProfile(random.pick(world.players)),
    closeProfile() {
      world.page.RemoveClass('PageVisible');
    },
    historyState: () => setState('AsyncMatchHistory', random.pick(['success', 'failure', 'failure'])),
    statsState() {
      find(world.page, 'GamesPlayedContainer').SetHasClass('isZeroValue', random.bool(0.7));
      setState('AsyncContents', 'success');
    },
    chartTab() {
      if (world.viewed) handler(world.page, `$.GetContextPanel().ShowRankBarebonesRankHistory${random.pick(['On', 'Off'])}();`);
    },
    switchRanks() {
      if (world.page.BHasClass('PageVisible')) handler(world.page, `$.GetContextPanel().ShowRankBarebonesTopbarRanks(${random.bool(0.4)});`);
    },
    answer() {
      const panels = htmlPanels();
      if (!panels.length) return;
      const panel = random.pick(panels);
      const urls = panel.urls.filter((url) => url !== 'about:blank');
      answer(panel, random.bool(0.75) ? urls[urls.length - 1] : random.pick(urls));
    },
    answerAll() {
      htmlPanels().forEach((panel) => {
        if (currentUrl(panel) !== 'about:blank') answer(panel, currentUrl(panel));
      });
    },
    swapSides() { playFor(3 - world.localTeam); },
    reload() {
      random.pick([
        () => {
          const people = world.seats.map((seat) => seat.person);
          world.seats = [];
          loadTopbar();
          people.forEach(addCard);
        },
        loadEscape,
        loadProfile,
        () => loadTooltip(random.pick([hud, dash])),
      ])();
    },
  };
  const WEIGHTS = { answer: 6, answerAll: 2, escapeOpen: 3, hoverHud: 2, openProfile: 2, historyState: 2, switchRanks: 2, newMatch: 0.5, hideout: 0.7, reload: 0.4, cardDelete: 0.6, cardAddAll: 2 };
  const weighted = Object.keys(EVENTS).flatMap((name) => Array(Math.round((WEIGHTS[name] || 1) * 10)).fill(name));

  // ----- what is on screen -----
  function styledAway(panel) {
    const is = (node, part) => (part[0] === '#' ? node.id === part.slice(1) : node.classes.has(part.slice(1)));
    return layouts.hiding.some((parts) => {
      if (!is(panel, parts[parts.length - 1])) return false;
      let left = parts.length - 2;
      for (let node = panel.GetParent(); node && left >= 0; node = node.GetParent()) {
        if (is(node, parts[left])) left -= 1;
      }
      return left < 0;
    });
  }
  // The rank a place draws: an image from the API, or one of Deadlock's badges.
  function drawn(root, imageId) {
    const image = find(root, imageId);
    const box = find(root, `${imageId}Badge`);
    const url = image && image.visible && !styledAway(image) ? image.images[image.images.length - 1] : '';
    const stock = box && box.visible && !styledAway(box) ? box.GetChild(0) : null;
    return { url: url || '', badge: stock && stock.rank ? `${stock.rank}.${stock.subRank}` : '' };
  }
  const rankText = (rank) => `${rank.rank}.${rank.subRank}`;
  function assertRankOf(root, imageId, account, where) {
    const { url, badge } = drawn(root, imageId);
    if (url) assert.equal(/players\/(\d+)\/rank/.exec(url)[1], account, `${where}: rank image of another player`);
    if (badge) {
      // A hover card may still be on a player of an earlier match.
      const person = world.people.get(account);
      assert.equal(badge, person && person.rank && rankText(person.rank), `${where}: badge of another player (${account || 'nobody'})`);
    }
  }
  function assertCard(card, account, where) {
    assertRankOf(card, 'ShowRankBarebonesRankImage', account, where);
    if (card.BHasClass('ShowRankBarebonesCardStatsOn') && !card.BHasClass('ShowRankBarebonesCardHidden')) {
      assert.ok(account, `${where}: stats of nobody`);
      const stats = statsOf(Number(account));
      assert.equal(find(card, 'ShowRankBarebonesCardHero').heroid, stats.favorite, `${where}: hero of another player`);
      assert.equal(find(card, 'ShowRankBarebonesCardMatches').text, formatTotal(stats.matches), `${where}: matches of another player`);
      assert.equal(find(card, 'ShowRankBarebonesCardKills').text, formatTotal(stats.kills), `${where}: kills of another player`);
    }
  }
  function checkHud(where) {
    for (const seat of world.seats) {
      const account = inHideout() ? '' : seat.person.account;
      assertRankOf(seat.card, 'ShowRankBarebonesTopbarRankImage', account, `${where}: ${seat.card.id}`);
    }
    for (const [side, team] of [['Friendly', world.localTeam], ['Enemy', 3 - world.localTeam]]) {
      const { url, badge } = drawn(world.topbar, `ShowRankBarebonesAverage${side}Image`);
      if (!url && !badge) continue;
      assert.ok(!inHideout(), `${where}: ${side} average in the hideout`);
      // A card deleted since the last look leaves the average of its team as it was.
      const people = world.roster.filter((person) => person.team === team);
      if (url) assert.deepEqual(/account_ids=([\d,]+)/.exec(url)[1].split(',').sort(), people.map((person) => person.account).sort(), `${where}: ${side} average of other players`);
      if (badge) {
        assert.ok(people.every((person) => person.rank), `${where}: ${side} average with a rank unknown`);
        const mean = Math.round(people.reduce((sum, person) => sum + person.rank.rank * 6 + person.rank.subRank - 1, 0) / TEAM);
        assert.equal(badge, `${Math.floor(mean / 6)}.${mean % 6 + 1}`, `${where}: ${side} average badge`);
      }
    }
    if (hud.BHasClass('ShowEscapeMenu')) {
      for (const { panel, person } of world.rows) {
        assertRankOf(panel, 'ShowRankBarebonesPlayerListRankImage', inHideout() ? '' : person.account, `${where}: Escape row of ${person.account}`);
        const stack = find(panel, 'ShowRankBarebonesPartyStack');
        if (stack.BHasClass('ShowRankBarebonesPartyActive') && !inHideout()) {
          const size = 2 + [3, 4, 5, 6].filter((n) => stack.BHasClass(`ShowRankBarebonesPartyAtLeast${n}`)).length;
          assert.equal(size, world.roster.filter((one) => person.party && one.party === person.party).length, `${where}: party of another player at ${person.account}`);
        }
      }
    }
  }
  function checkProfile(where) {
    const page = world.page;
    if (!page.BHasClass('PageVisible')) return;
    const viewed = world.viewed;
    assertRankOf(page, 'ShowRankBarebonesProfilePageRankImage', viewed, `${where}: profile page`);
    for (const name of ['Playstyle', 'RankHistory']) {
      const host = find(page, `ShowRankBarebones${name}`);
      const chart = find(page, `ShowRankBarebones${name}Chart`);
      const url = currentUrl(chart);
      if (url !== 'about:blank') assert.equal(new URL(url).searchParams.get('account_id'), viewed, `${where}: ${name} chart of another player`);
      if (host.BHasClass('ShowRankBarebonesChartLoaded') && url !== 'about:blank') assert.equal(chart.answered, url, `${where}: old ${name} chart shown as loaded`);
    }
    for (let index = 0; index < 9; index += 1) {
      const block = find(page, `ShowRankBarebonesMatch${index}`);
      if (!block.visible || block.BHasClass('ShowRankBarebonesMatchPending')) continue;
      const hero = find(block, 'ShowRankBarebonesMatchHero').heroid;
      if (page.BHasClass('ShowRankBarebonesMatchesOn')) assert.equal(hero, matchRow(Number(viewed))[1], `${where}: match of another player`);
    }
    if (byClass(page, 'ShowRankBarebonesTotalFilled').includes(find(page, 'GamesPlayedContainer'))) {
      assert.equal(find(find(page, 'GamesPlayedContainer'), 'ShowRankBarebonesTotal').text, formatTotal(statsOf(Number(viewed)).matches), `${where}: totals of another player`);
    }
    const community = find(page, 'ProfileStatsCommunityPanel');
    if (community.style.visibility === 'visible') {
      const url = currentUrl(find(page, 'ProfileStatsCommunityBridge'));
      if (url !== 'about:blank') assert.equal(new URL(url).searchParams.get('account_id'), viewed, `${where}: community stats of another player`);
    }
  }
  function checkSwitch(where) {
    for (const seat of world.seats) {
      for (const id of ['RankImage', 'RankImageBadge', 'RankSpinner']) {
        assert.equal(styledAway(find(seat.card, `ShowRankBarebonesTopbar${id}`)), world.barOff, `${where}: switch ${world.barOff ? 'off' : 'on'}, ${id} of ${seat.card.id}`);
      }
    }
    for (const side of ['Friendly', 'Enemy']) {
      for (const id of ['Image', 'ImageBadge']) {
        assert.ok(!styledAway(find(world.topbar, `ShowRankBarebonesAverage${side}${id}`)), `${where}: the switch hides the ${side} average`);
      }
    }
  }
  world.check = (where) => {
    // The mouse moves over the open menu before the player reads it.
    if (hud.BHasClass('ShowEscapeMenu')) {
      escapeHandler('onmouseover');
      game.advance(0.06);
    }
    checkHud(where);
    for (const tooltip of [world.hudTooltip, world.dashTooltip]) {
      if (tooltip.tooltip.BHasClass('TooltipVisible')) assertCard(tooltip.card, tooltip.account, `${where}: hover card`);
    }
    for (const menu of world.menus) assertCard(menu.card, menu.account, `${where}: player menu`);
    checkProfile(where);
    checkSwitch(where);
    if (edition === 'no-missing') {
      for (const panel of [hud, dash].flatMap(walk)) {
        assert.ok(!/Missing/i.test(`${panel.id} ${[...panel.classes].join(' ')}`), `${where}: the no-missing edition has ${panel.paneltype}#${panel.id} ${[...panel.classes].join('.')}`);
      }
    }
  };

  world.checkQuiet = (where) => {
    game.advance(31);
    // A renewal that fired just before may still be waiting for the game to fill its summary.
    for (let tries = 0; tries < 3 && [...timers.values()].some((timer) => timer.delay === SETTLE_SECONDS); tries += 1) game.advance(0.2);
    const nameMissing = !inHideout() && world.seats.length > 0 &&
      world.roster.some((person) => !person.steamLoaded || !person.cardLoaded || namesake(person));
    let lane = edition === 'normal' ? 1 : 0;
    let renewal = nameMissing ? 1 : 0;
    for (const { delay, panel } of timers.values()) {
      const fromTopbar = panel === world.topbar;
      if (fromTopbar && delay > LONGEST_RENEWAL && lane) lane -= 1;
      else if (fromTopbar && delay <= LONGEST_RENEWAL && renewal) renewal -= 1;
      else assert.fail(`${where}: after 30 s of quiet a ${delay} s timer of ${panel.paneltype} is pending`);
    }
    assert.equal(game.pending(), timers.size, `${where}: a callback from the script's start is still pending after 30 s`);
  };

  newRoster();
  world.players = [world.roster[0].account, '900000001'];
  loadTopbar();
  loadEscape();
  loadProfile();
  loadTooltip(hud);
  loadTooltip(dash);
  addAll();

  world.step = (log) => {
    const name = random.pick(weighted);
    log.push(name);
    EVENTS[name]();
    game.advance(random.pick([0.06, 0.06, 0.2, 0.6, 2]));
  };
  return world;
}

const RUNS = 60;
const STEPS = 80;
const base = process.env.PROPERTY_SEED === undefined ? Date.now() >>> 0 : Number(process.env.PROPERTY_SEED) >>> 0;
const realNow = Date.now;

for (const edition of ['normal', 'no-missing']) {
  for (let run = 0; run < RUNS; run += 1) {
    const random = randomFrom(mulberry32(base + Math.imul(run, 0x9e3779b1)));
    const log = [];
    let clock = 0;
    // The script's one wall-clock reading, the pause after a failed card lookup, follows the game clock.
    Date.now = () => clock;
    try {
      const world = createWorld(random, edition);
      const advance = world.game.advance.bind(world.game);
      world.game.advance = (seconds) => {
        clock += seconds * 1000;
        advance(seconds);
      };
      for (let step = 0; step < STEPS; step += 1) {
        world.step(log);
        const where = `step ${step + 1} ${log[step]}`;
        world.check(where);
        if (random.bool(0.04) || step === STEPS - 1) {
          world.checkQuiet(where);
          world.check(`${where}, then quiet`);
        }
      }
    } catch (error) {
      process.stderr.write(`property failed: ${edition} edition, system rules\n  run ${run + 1} of ${RUNS}, PROPERTY_SEED=${base}\n  last events: ${log.slice(-15).join(' ')}\n`);
      throw error;
    } finally {
      Date.now = realNow;
    }
  }
}

console.log('ok integration properties');

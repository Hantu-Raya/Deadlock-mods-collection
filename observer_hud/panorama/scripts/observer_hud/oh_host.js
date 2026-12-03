// Observer HUD host (this mod's hud_spectate_bar.xml). The stock spectate bar is part of hud.xml and
// loads at UI start, so this script finds the HUD root and loads the mod's own layouts into stock
// panels (approach B, spike 2026-10-22):
//   observer_hud/band.xml right after the stock #TopBar in its parent (header band; the stock corner
//     icons stay outside its lacquer) while the stock #TopBar moves down by the band's height;
//   observer_hud/tournament_bar.xml into #TopBar (plates, clock bans, stage, soul lead graph);
//   observer_hud/debuffs.xml into each top-bar card (ability status column, drawn by oh_debuffs.js),
//   and observer_hud/urn.xml beside its ult icon (the urn carrier's mark);
//   observer_hud/editor.xml into #EscapeMenu (oh_menu.js).
// Two looks (state.style): "names" Base Game+ Names (default: names strip, plates, bans beside the
// clock, stage under the soul plates) and "desk" Night Desk (56 px band with corners, team names,
// bans, names row, wordmark over the series, info card, soul lead graph).
// #TopBar and the cards are rebuilt on map loads and hero swaps, so a 1 s tick re-injects what is
// missing; a cached card is reused only while its cached children are valid. Outside spectating the
// tick only checks the HUD's spectator classes. Positions and texts are written only when they change.
// $.OHHost is the state owner: the editor calls setState, every reader takes getState() and compares
// version(). The state is also kept as JSON on the HUD root attribute $.OHState.ATTR, so a layout
// reload adopts it instead of starting over.
(() => {
  "use strict";

  const TAG = "[OH]";
  const TICK_SEC = 1;
  const BOOT_RETRY_MAX_S = 8;
  const LAYOUT = {
    band: "file://{resources}/layout/observer_hud/band.xml",
    bar: "file://{resources}/layout/observer_hud/tournament_bar.xml",
    debuffs: "file://{resources}/layout/observer_hud/debuffs.xml",
    urn: "file://{resources}/layout/observer_hud/urn.xml",
    menu: "file://{resources}/layout/observer_hud/editor.xml"
  };
  const SPECTATOR_CLASSES = ["spec_mode", "TeamSpectator", "replay_playback"];
  // [state key, stock team panel] pairs from the shared team table ($.OHState.TEAM_PANELS).
  const TEAM_PANELS = $.OHState.TEAM_PANELS.map((team) => [team.key, team.panelId]);
  const SIDES = ["Left", "Right"];
  const BAND = { names: 26, desk: 56 }; // band height per look; #TopBar moves down by this much
  const STOCK_TOP_MARGIN = 8; // CitadelHudTopBar .spec_mode margin-top, which the inline margin replaces
  // #TopBar tucks this much up under the band. At 0 the portraits hung 20-26 px under it (user
  // screenshots 2026-10-23 20:12, "not connected"); at 16 Celeste's horns and tall hair crossed it
  // (20:42, "too up").
  const TOP_BAR_TUCK = 8;
  const PLATE_MAX = 250; // the mockup's plate width
  const PLATE_COMPACT = 210; // below this the name drops to 14 px
  const PLATE_NARROW = 160; // below this the logo goes
  const PLATE_MIN = 96;
  const GAP = 8; // Night Desk team block edge to its corner divider
  const JOIN_W = 40; // Names: the plate colour fades into the strip's first 40 px
  const PLATE_CAPTION = 230; // Names: below this the plate's caption line goes
  const PLATE_PAD = 13; // Names: plate height = logo + PLATE_PAD, both ways (user 2026-10-23)
  const SCORE_W = 22; // Names: a series digit box at each end of the centre tab
  const EDGE = 72; // screen edge: the stock mute and spectator-count icons sit in the corners (live 2026-10-22)
  const CLOCK_WIDTH = 360; // .OHClock in oh_bar.css
  const CLOCK_DROP = { names: 52, desk: 52 }; // the stack's top below the clock (d12/d17: chips at y 88)
  const CUES_TOP = { names: 6, desk: 0 }; // .OHCues margin-top per look (oh_bar.css); layout heights leave it out
  const CLOCK_PAD = 5; // .GameClock padding around the #GameTime label
  const BAN_SIZE = 32; // .OHBan (28 before; user 2026-10-23 "bigger a bit")
  const BAN_STEP = BAN_SIZE + 4; // .OHBan + margins
  const BAN_CLEAR = 4; // Base Game+ Names: room kept between the clock bans and the innermost card
  const WHO_WIDTH = 86; // .OHWho
  const WHO_SLOTS = 12;
  const DESK_NAME = 24; // Night Desk: the name's inset from the team's inner end until the centre is placed
  // Night Desk team logo (design 16): the tab on each plate edge is the logo plus 2 px each way, from the
  // band's top (y 1); past LOGO_BASE px each team's stock cards move outward by size - LOGO_BASE.
  const LOGO_BASE = 30;
  const logoTabHalf = (size) => size / 2 + 2;
  const ORG_PAD = 2; // organiser name clearance from each tab
  const ORG_FONT = [15, 13, 11]; // .OHOrgName 15 px, then smaller before the ellipsis
  const ORG_LOGO_MAX = 172; // .OHStyleDesk .OHOrgLogo width
  const KILLS_BOTTOM = 80 + 3 + 40 + 3; // stock kills row bottom under the top bar's top (citadel_hud_top_bar.css)
  const REJUV_COUNTS = ["RejuvCount_1", "RejuvCount_2", "RejuvCount_3", "RejuvCount_4"];
  const PAUSE_RETRY_TICKS = 10;
  // The countdown number in II's place: centred, top 4 px, 58 px (the box is 80 px; stock: margin-right 350,
  // margin-bottom 572, 180 px).
  const PAUSE_ICON_STYLE = [["ignoreParentFlow", "true"], ["horizontalAlign", "center"], ["verticalAlign", "center"],
    ["fontSize", "58px"], ["marginTop", "4px"]];
  const PAUSE_WATCH_S = 0.1; // II / number swap check while the pause box shows
  const PAUSE_COUNT_STYLE = [["marginRight", "0px"], ["marginBottom", "0px"], ["verticalAlign", "top"], ["marginTop", "4px"], ["fontSize", "58px"]];
  const PAUSE_TEXT = ["PauserLabel", "UnpauseButtonLabel"]; // stock pause text (no other mod's: user 2026-12-03)
  const KOTH_GAP = 4; // rift HUD top under the timers
  const KOTH_STOCK_TOP = 110;
  const KOTH_STOCK_RANGE = 120;
  // Stock objective health (#objectives_health_friendly, hud.xml gameplay_hud; hud.css 6813: margin-top 0,
  // flow down, z-index 20): a tier-2 walker's top sits 160 px under the panel's top (player row margin 100
  // + team 20 + tier-2 40, hud_team_objective_health.css / hud_objective_health.css 6813).
  const OBJ_GAP = 4; // objective health top under the timers or the rift HUD
  const OBJ_STOCK_OFFSET = 160;
  const DESK_BANS = 112; // room kept at the outer end for "BANS" and two bans
  const DESK_BAN_STEP = 32; // .OHDeskBan + margins: each ban past two (state.banCount 3)
  const CORNER_MIN = 96; // a corner narrower than this hides
  const CORNER_PAD = 16; // .OHCorner padding
  const NAME_LONG = 20; // Night Desk team names longer than this step down to 18 px, then 15 px
  const NAME_LONGER = 24;
  const EVENT_LONG = 16; // a longer event title steps down to 10 px in Night Desk's corner
  const MID_WIDTH = { names: 196, desk: 192 };
  const INFO_LEFT = 16;
  // Soul lead graph: the lead from the stock soul plates, kept every SAMPLE_S s of game time; a pin at
  // each mark (state.graph.every, default 5:00) is the first sample within PIN_WINDOW_S s after it (a
  // later one would misdate it). The line is a monotone cubic through at most KNOTS averaged knots,
  // drawn as short segments, so it never overshoots a real value.
  const SAMPLE_S = 5;
  const PIN_WINDOW_S = 20;
  const KNOTS = 24;
  const GRAPH = { width: 184, pad: 6, zero: 25, amp: 20, pin: 7, step: 2, line: 3, pinGap: 14 };
  // The graph box at 100% (oh_bar.css): 200 px wide in the 360 px clock stack, 4 px under the timers.
  const GRAPH_BOX = 200;
  const GRAPH_TOP = 4;
  const GRAPH_GAP = 4; // graph top under the stock rift HUD
  // Objective cues (docs/research/objective-timers.md, live-tested on demo 121685912): show windows in seconds.
  // Bridge buff 5:00 then every 5:00, urn 10:00 then every 5:00 (game clock); the rift's time is random and
  // not networked, so its chip starts with the minimap warning 20 s before; the mid-boss from the stock
  // timer; a held rejuvenator for its 3:00 buff. "UP" stays at most up s (urnUp while the urn falls).
  // Fixed timings; how early each timer shows comes from state.cues (seconds, 0 off, -1 always).
  const CUE = { rift: 20, soon: 10, up: 30, urnUp: 15, rejuv: 180 };
  const SCAN_AFTER_TICKS = 3; // host ticks after a new bar before other mods' changes are checked (scanForeign)
  // Order of the other chips; the mid-boss chip goes in the middle of whatever shows.
  const CUE_ORDER = ["Bridge", "Urn", "Rift"];
  const CUE_KINDS = ["Bridge", "Urn", "Rift", "Mid"];
  const CUE_STATES = ["OHSoon", "OHLive", "OHHeldAmber", "OHHeldSapphire"];
  const NO_CARDS = Object.freeze([]); // $.OHHost.cards() while not spectating

  const S = $.OHState;
  const valid = S.valid;
  const parseClock = S.parseClock;
  const context = $.GetContextPanel();
  if (typeof context.OHHostStop === "function") context.OHHostStop();
  let stopped = false;
  const logged = new Set();
  const logOnce = (key, message) => {
    if (logged.has(key)) return;
    logged.add(key);
    $.Msg(`${TAG} ${message}`);
  };

  // ------------------------------------------------------------------ state

  let state = S.defaults();
  let version = 0;
  let hudRoot = null;
  const listeners = [];

  function topPanel() {
    if (valid(hudRoot)) return hudRoot;
    let panel = context;
    for (let depth = 0; depth < 40; depth++) {
      const parent = panel.GetParent();
      if (!valid(parent)) break;
      panel = parent;
    }
    hudRoot = panel;
    return panel;
  }

  let mapGen = 0; // +1 for each OHBar injected: one per map load (and per layout reload)
  let gameGen = 0; // +1 for each later live game on the same bar (one private lobby; awardSeries)
  let carried = false; // the state came from the HUD root (a layout reload), not a fresh process
  function adoptState() {
    try {
      const raw = topPanel().GetAttributeString(S.ATTR, "");
      if (raw) {
        state = S.normalize(JSON.parse(raw));
        carried = true;
      }
    } catch (e) {
      state = S.defaults();
    }
  }

  // The map load a pending alias was typed in (host-local: a carried or loaded one has none and never binds).
  const PendingGen = new Map();
  function setState(next) {
    const style = state.style;
    const before = state.pending;
    state = S.normalize(next);
    for (const name of Object.keys(state.pending)) if (before[name] !== state.pending[name]) PendingGen.set(name, mapGen);
    version++;
    try {
      topPanel().SetAttributeString(S.ATTR, JSON.stringify(state));
    } catch (e) {
      logOnce("attr", "could not keep the state on the HUD root");
    }
    try {
      if (UI.bar) renderBar();
      if (UI.band) renderBand();
      renderNames();
      if (state.style !== style && UI.bar && UI.band && spectating()) place();
      renderGraph();
    } catch (e) {
      logOnce("render", `render failed: ${e && e.message ? e.message : e}`);
    }
    notify();
  }

  // ------------------------------------------------------------------ panels

  const UI = {
    hud: null, topBar: null, escape: null, bar: null, band: null, bandAfter: null, bandBack: null, menu: null, entry: null, entryMenu: null, time: null,
    sides: {}, clockBans: {}, desk: {}, strips: {}, corners: {}, cornerText: null, dividers: null, mid: null, org: null, orgName: null,
    midSeries: {}, who: [], info: null, clock: null, cues: null, scoreSpace: null,
    graph: null, graphLead: null, graphDraw: null, graphHead: null, graphTitle: null, graphPlot: null, graphZero: null,
    cards: [], pushed: false, digits: {}, pause: { wait: 0 }, arch: null, archParts: null, rings: null,
    cue: [], stock: {}
  };
  const writes = new Map(); // panel -> { key: last written value }

  // The cache is checked before the panel: an unchanged value costs no native call.
  function setText(panel, text) {
    if (!panel) return;
    const last = writes.get(panel) || {};
    if (last.text === text || !valid(panel)) return;
    panel.text = text;
    last.text = text;
    writes.set(panel, last);
  }
  // Panorama quirk (live 2026-10-23, [OH-PAUSE] log; HP Colors v3 saw it on 6805): clearing an inline
  // visibility: collapse (null) leaves the panel hidden (.visible stays false). So a panel that must come
  // back is written "visible" (own panels), hidden with a class, or faded with opacity (stock panels).
  // The engine refuses to clear an alias on its own (live 6860: panel.style.marginTop = null throws "Cannot set
  // a property alias to undefined, only a base property"); clearing the base clears every part written
  // through its aliases, so a cleared alias clears its base and the parts are forgotten here too.
  const STYLE_BASE = { marginTop: "margin", marginRight: "margin", marginBottom: "margin", marginLeft: "margin",
    verticalAlign: "align", horizontalAlign: "align", fontSize: "font" };
  function setStyle(panel, key, value) {
    if (!panel) return;
    const last = writes.get(panel) || {};
    if (last[key] === value || !valid(panel)) return;
    const base = value === null ? STYLE_BASE[key] : undefined;
    if (base) {
      panel.style[base] = null;
      for (const part of Object.keys(STYLE_BASE)) if (STYLE_BASE[part] === base && part in last) last[part] = null;
    } else {
      panel.style[key] = value;
    }
    last[key] = value;
    writes.set(panel, last);
  }
  function setClass(panel, name, on) {
    if (!panel) return;
    const last = writes.get(panel) || {};
    const key = "." + name;
    if (last[key] === on || !valid(panel)) return;
    panel.SetHasClass(name, on);
    last[key] = on;
    writes.set(panel, last);
  }
  function setHero(image, id) {
    if (!image) return;
    const last = writes.get(image) || {};
    if (last.hero === id || !valid(image)) return;
    if (id > 0) image.SetHeroID(id);
    last.hero = id;
    writes.set(image, last);
  }
  const px = (value) => `${Math.round(value)}px`;

  // Loads a layout into a new panel; the created panel takes the layout root's classes (spike).
  function inject(parent, id, layout) {
    const panel = $.CreatePanel("Panel", parent, id);
    if (!panel.BLoadLayout(layout, false, false)) {
      panel.DeleteAsync(0);
      logOnce(`load:${layout}`, `could not load ${layout}`);
      return null;
    }
    return panel;
  }

  // Panels injected by an earlier instance of this script (a layout reload) are removed once,
  // including v1's portrait aliases.
  function clearOld(root) {
    for (const id of ["OHBar", "OHMenuHost", "OHBandHost", "OHMenuButton"]) {
      const old = root.FindChildTraverse(id);
      if (valid(old)) old.DeleteAsync(0);
    }
    const topBar = root.FindChildTraverse("TopBar");
    if (!valid(topBar)) return;
    for (const [, teamId] of TEAM_PANELS) {
      const team = topBar.FindChildTraverse(teamId);
      const players = team ? team.FindChildTraverse("PlayersContainer") : null;
      if (!players) continue;
      for (const card of players.Children()) {
        for (const host of [card.FindChildTraverse("OHAliasHost"), card.FindChild("OHDebuffsHost")]) {
          if (valid(host)) host.DeleteAsync(0);
        }
      }
    }
  }

  // Stock panels by id or by class, cached in UI.stock (cleared on a new #TopBar) and found again only when
  // rebuilt, so the HUD is not walked every tick (m1 audit O4).
  function stockClassPanel(key, parent, cls) {
    const cached = UI.stock[key];
    if (cached && valid(cached)) return cached;
    const found = valid(parent) ? parent.FindChildrenWithClassTraverse(cls)[0] : null;
    UI.stock[key] = valid(found) ? found : null;
    return UI.stock[key];
  }
  function stockPanel(key, parent, id) {
    const cached = UI.stock[key];
    if (cached && valid(cached)) return cached;
    const found = valid(parent) ? parent.FindChildTraverse(id) : null;
    UI.stock[key] = valid(found) ? found : null;
    return UI.stock[key];
  }
  // A team's stock panel and its #PlayersContainer in UI.topBar.
  function teamPanel(teamId) {
    return stockPanel(`team:${teamId}`, UI.topBar, teamId);
  }
  function findPlayers(teamId) {
    const team = teamPanel(teamId);
    return team ? stockPanel(`players:${teamId}`, team, "PlayersContainer") : null;
  }

  // An older copy of citadel_hud_top_bar.css in another mod (live 2026-12-03: a pak26 that also moves the
  // clock) lacks the stock rule that collapses a side's .rejuvTimerLabel until that side holds a
  // rejuvenator (.has_rejuv on #RejuvenatorFriendly / #RejuvenatorEnemy, live), so both sides read "0:00"
  // over the networth row. While nobody holds one (#RejuvenatorTimer without .has_rejuv) a laid-out label
  // can only come from such a style; from then on (this #TopBar) each label shows exactly while its side
  // holds one, as stock does. With the stock style nothing is written.
  const REJUV_SIDES = ["RejuvenatorFriendly", "RejuvenatorEnemy"];
  const REJUV_GAP = 6; // bar px between the stock rejuvenator timer label (or charges) and the clock stack
  function fixRejuvLabels(charges, held) {
    if (!valid(charges) || !valid(held)) return;
    const sides = REJUV_SIDES.map((id) => {
      const side = stockPanel(id, charges, id);
      return { side, label: valid(side) ? stockClassPanel(`${id}:label`, side, "rejuvTimerLabel") : null };
    });
    if (!UI.stock.staleRejuv) {
      if (held.BHasClass("has_rejuv")) return;
      if (!sides.some((s) => valid(s.label) && Number(s.label.actuallayoutheight) > 0)) return;
      UI.stock.staleRejuv = true;
      markForeign("citadel_hud_top_bar.css", "rejuvenator timers show while nobody holds one (an older copy of the stock style)");
    }
    for (const s of sides) {
      if (valid(s.label)) setStyle(s.label, "visibility", valid(s.side) && s.side.BHasClass("has_rejuv") ? "visible" : "collapse");
    }
  }

  // Changes to stock HUD files that other mods make and this mod can see (a moved clock, an old style).
  // The editor shows them in a banner (file -> what was seen); never cleared within a session. Most are
  // notes: this mod works around them (it places by the live panels). `warn` marks the ones that break a
  // part of it: a panel it reads is missing or has another type or classes, or another mod's copy of a
  // layout this mod replaces loads instead of its own (OWN_LAYOUTS).
  const Foreign = { files: new Map(), version: 0 };
  function markForeign(file, why, warn = false) {
    const list = Foreign.files.get(file) || [];
    if (list.some((entry) => entry.why === why)) return;
    Foreign.files.set(file, [...list, { why: why, warn: warn }]);
    Foreign.version++;
    $.Msg(`${TAG} another mod changes ${file}${warn ? " (breaks a part)" : ""}: ${why}`);
  }

  // Stock layouts this mod builds on, from the pinned stock/*.xml (the validator checks this table against
  // them; refresh it after a stock rebase): [file, "id=Type.class.class" for every id in it (only the type
  // when one id appears with different classes), the ids that have children in it].
  const STOCK_LAYOUTS = [
    ["citadel_hud_top_bar.xml",
      "GameTime=Label.GameTime GradientBacker=Panel KothCashInMeter=Citadel_Hud_Koth " +
      "MidbossTimerLabel=Label.midbossTimerLabel ObjectivesMap=CitadelObjectivesMap " +
      "RejuvenatorCharges=Panel RejuvenatorEnemy=Panel RejuvenatorFriendly=Panel RejuvenatorTimer=Panel " +
      "ScoreCounter=Panel StatusEffectCooldownOverlay=Panel StatusEffectImage=Image " +
      "StatusEffectInner=Panel StatusEffectsBorder=Panel StretBrawlContainer=Panel " +
      "Team1Chat=CitadelHudTopBarChat Team2Chat=CitadelHudTopBarChat TeamEnemy=CitadelHudTopBarTeam " +
      "TeamFriendly=CitadelHudTopBarTeam TeamScoreEnemy=Panel.TeamScore.Right " +
      "TeamScoreFriendly=Panel.TeamScore TeamsContainer=Panel",
      "RejuvenatorCharges RejuvenatorEnemy RejuvenatorFriendly RejuvenatorTimer ScoreCounter " +
      "StretBrawlContainer TeamScoreEnemy TeamScoreFriendly TeamsContainer"],
    ["citadel_hud_top_bar_player.xml",
      "AbilityButton1=CitadelAbilityIcon.abilityButton1 " +
      "AbilityButton2=CitadelAbilityIcon.abilityButton2 " +
      "AbilityButton3=CitadelAbilityIcon.abilityButton3 " +
      "AbilityButton4=CitadelAbilityIcon.abilityButton4 BackgroundStrip=Panel BackgroundTexture=Panel " +
      "BackgroundTexture2=Panel CriticalIndicator=Panel FrogImage=Panel HealthBar=Panel " +
      "HealthBar_Border=Panel HealthBar_Contents=Panel HealthBar_Fill=Panel " +
      "HeroBadge=CitadelHeroBadge.TopBar HeroContents=Panel.HeroContents HeroImageArea=Panel " +
      "HeroReleaseVoteHeroImage=CitadelHeroImage ItemBarGraph=CitadelHudItemBarGraph.TopBarStyle " +
      "KDAContainer=Panel.TopBottomFlow KillStreakContainer=Panel " +
      "KillStreakParticlePanel=ParticleScenePanel KillStreakText=Panel " +
      "LaneSwapContainer=CitadelHudTopBarLaneSwapContainer LaneSwapIcon=Panel PauseIcon=Panel " +
      "PauseIndicator=Panel PlayerAbilitiesContainer=Panel PlayerDetailsContainer=Panel " +
      "PlayerModsContainer=Panel.TopBottomFlow PlayerNameNWContainer=Panel " +
      "PlayerStatDetails=CitadelTopBarPlayerDetails SoulsValue=Label.SoulsValue " +
      "SpectatePlayerButtonPanel=Panel SpectateTeammateKeybind=CitadelBinding.TeammateKeybind " +
      "StatusRow=Panel UltimateAbilityIconMini=Panel UltimateStatus=Panel.UltimateStatus " +
      "UltimateStatusBG=Panel.UltimateStatusBG mod_universal=CitadelModsPurchasedPanel.mod_universal " +
      "mod_universal_locked=CitadelModsPurchasedPanel.mod_universal_locked",
      "CriticalIndicator HealthBar HealthBar_Contents HeroContents HeroImageArea KDAContainer " +
      "KillStreakContainer KillStreakText LaneSwapContainer PauseIndicator PlayerAbilitiesContainer " +
      "PlayerDetailsContainer PlayerModsContainer PlayerNameNWContainer StatusRow UltimateStatus"],
    ["hud.xml",
      "APContainer=Panel AbilitiesContainer=Panel.abilitiesContainer AbramsImg=Panel " +
      "ActiveAbilitiesMenu=ActiveAbilitiesMenu.active_abilities AlertArea=Panel ButtonRow=Panel " +
      "Chat=CitadelChat CheaterHeroImage=CitadelHeroImage CheaterInfo=Panel CheaterVoteBox=Panel " +
      "CitadelHudCombatLog=CitadelHudCombatLog CitadelHudDamageReport=CitadelHudDamageReport " +
      "CitadelHudGameAnnouncements=CitadelHudGameAnnouncements " +
      "CitadelHudHeroBuilds=CitadelHudHeroBuilds CitadelHudHeroShop=CitadelHudHeroShop " +
      "CitadelHudHideout=CitadelHudHideout CitadelHudQuickbuy=CitadelHudQuickbuy " +
      "CitadelParty=CitadelParty CitadelPartyContainer=Panel " +
      "CitadelQuickResponse=CitadelHudQuickResponse CommendNotification=CitadelCommendNotification " +
      "ContextMenuManager=CitadelContextMenuManager " +
      "CosmeticAbilitiesMenu=ActiveAbilitiesMenu.active_abilities " +
      "DamageReportGlobalClassListener=GlobalClassListener DataFeed=HudDataFeed.clamp_width " +
      "EscapeMenu=CitadelHudEscapeMenu HeldAbilitiesMenu=ActiveAbilitiesMenu.active_abilities " +
      "HudEventIndicatorsPanel=CitadelHudEventIndicatorsPanel HudExperimentsContainer=Panel " +
      "HudMinimapContainer=Panel HudSubtitles=CitadelHudSubtitles ItemDraft=CitadelItemDraftPanel " +
      "KeepPlaying=Button.FrogButton KillerHeroImage=CitadelHeroImage Leave=Button.FrogButton " +
      "LoadInFadeCover=Panel LowHealthWarning=Panel LowerLeft=Panel MatchEnd=CitadelHudMatchEnd " +
      "MatchStart=CitadelHudMatchStart MidHealthWarning=Panel MinimapRevealNotif=Panel " +
      "MinimapRevealPanel=Panel MinimapTip1=Label MinimapTip2=Label MinimapTip3=Label " +
      "ModPurchasedPanelUniversal=CitadelModsPurchasedPanel.mod_universal.modsButton " +
      "ModPurchasedPanelUniversalLocked=CitadelModsPurchasedPanel.mod_universal.modsButton " +
      "ModifierMessages=CitadelModifierMessage ModsContainer=Panel.ModsContainer " +
      "MovementSpeedPanel=CitadelHudMovementSpeed OffscreenEnemySnippet=Panel.damage_offscreen " +
      "OffscreenPingSnippet=Panel.ping_offscreen PausedInfo=CitadelPaused " +
      "PingIndicator=CitadelPingIndicator PopupManager=PopupManager Pregame=CitadelHudPregame " +
      "PregameCountdown=CitadelPregameCountdown PromptRow=Panel SafeToAbandonIndicator=Panel " +
      "SeasonalKillToast=Panel.SeasonalKillToast SnowballImage=Image " +
      "StatsAndModsContainer=Panel.clamp_width StatusEffects=CitadelStatusEffect " +
      "StreetBrawlDisplay=CitadelHudStreetBrawlRoundScoringDisplay ToastManager=ToastManager " +
      "TooltipManager=CitadelTooltipManager TopBar=CitadelHudTopBar VictimHeroImage=CitadelHeroImage " +
      "VotingArea=Panel ZiplineBoostIcon=CitadelZiplineBoostIcon " +
      "ability_interrupt_panel=CitadelHudAbilityInterrupt ability_resource=CitadelHudAbilityResource " +
      "cast_failed_box=Panel center_container=Panel " +
      "citadel_ability_zip_line=Panel.action_zip_line.context_action context_action_container=Panel " +
      "cp_container=Panel.cp_container crosshair=Citadel_AbilityHUDPanels " +
      "damage_impact=CitadelDamageImpact damage_indicator_canvas=CitadelDamageIndicator " +
      "damage_indicator_offscreen_enemy=CitadelDamageIndicatorOffscreenEnemy " +
      "damage_indicator_radar=Panel damage_meter=Panel deathReplayNoticeLower=Panel.deathReplayBar " +
      "deathReplayNoticeUpper=Panel.deathReplayBar death_penalty_gold_flash=Panel " +
      "death_replay_loading=Panel disabled_container=Panel disabled_progress=CircularProgressBar " +
      "enemy_final_objective_container=Panel.final_objective_container.enemy " +
      "friendly_final_objective_container=Panel.final_objective_container.friendly " +
      "gameplay_hud=Panel.gameplay_hud gameplay_hud_alive=Panel gameplay_hud_dead=Panel " +
      "gold_and_ap_container=CitadelHudSoulAPContainer gun_position_debug=Panel " +
      "health_and_abilities_container=CitadelHudHealthContainer health_backer=Panel health_bar=Panel " +
      "health_container=Panel hero_icon=Image hero_pos_debug=Panel hintsPanel=CitadelHudHints " +
      "hudAPInfinite=Image hudActivePlayerStats=CitadelHudActivePlayerStats.clamp_width hudBacker=Panel " +
      "hudPlayerStats=CitadelHudPlayerStats hud_aura_modifiers=CitadelHudModifiers " +
      "hud_damage_summary=CitadelHudDamageSummary hud_hero_testing=CitadelHudHeroTesting " +
      "hud_minimap=HudMinimap hud_modifier_history=CitadelHudModifierHistory " +
      "hud_modifiers=CitadelHudModifiers.center_modifiers " +
      "hud_passive_items=CitadelHudPassiveAbilities.items.passive_items " +
      "hud_playerintents=CitadelHudPlayerIntents hud_replay=CitadelHudReplay " +
      "hud_reportcard=CitadelHudReportCard hud_sandbox_tutorial=CitadelHudSandboxTutorial " +
      "hud_signature=CitadelHudAbilities.abilities invalid_cast_ability=Label invalid_cast_reason=Label " +
      "invalid_cast_time_remaining=Label invisibility=Panel join_team=CitadelHudJoinTeam " +
      "large_model_position_debug=Panel low_ammo_label=Label " +
      "low_health_screen_effect=CitadelHudScreenEffects_LowHealth minimap_blur=Panel " +
      "minimap_container=Panel minimap_frame=Panel minimap_hints=Panel minimap_location=Panel " +
      "minimap_persp=GlobalClassListener mispredict_indicator=Panel model_position_debug=Panel " +
      "objectives_health_friendly=TeamObjectiveHealthPanel out_of_ammo_label=Label " +
      "out_of_mana_label=Label party_ctn=Panel partyinvites=CitadelPartyInviteList respawn_timer=Panel " +
      "scope_screen_effect=CitadelHudScreenEffects_HornetScope shop_sign=Image " +
      "silenced_screen_effect=CitadelHudScreenEffects_Silenced spectate_bar=CitadelHudSpectateBar " +
      "spectate_container=Panel spectator_count=Panel spectator_count_container=Panel status_bars=Panel " +
      "stunned_screen_effect=CitadelHudScreenEffects_Stunned teamChatStatus=TeamChatStatus " +
      "unit_indicators_v2=CitadelHudUnitIndicatorsV2 unit_info=Panel voice_active_box=Panel " +
      "voice_active_not_in_chat=Panel zipline_cooldown_indicator=Panel zipline_disabled=Panel " +
      "zipline_info=Panel zipline_unhold_required=Label",
      "APContainer AbilitiesContainer AlertArea ButtonRow CheaterInfo CheaterVoteBox " +
      "CitadelPartyContainer HudExperimentsContainer HudMinimapContainer KeepPlaying Leave " +
      "LowHealthWarning LowerLeft MidHealthWarning MinimapRevealNotif ModsContainer " +
      "OffscreenEnemySnippet OffscreenPingSnippet PromptRow SafeToAbandonIndicator SeasonalKillToast " +
      "StatsAndModsContainer VotingArea cast_failed_box center_container citadel_ability_zip_line " +
      "context_action_container damage_indicator_radar damage_meter deathReplayNoticeUpper " +
      "death_replay_loading disabled_container enemy_final_objective_container " +
      "friendly_final_objective_container gameplay_hud gameplay_hud_alive gameplay_hud_dead " +
      "gun_position_debug health_container hero_pos_debug invisibility large_model_position_debug " +
      "minimap_container minimap_hints minimap_location minimap_persp model_position_debug party_ctn " +
      "respawn_timer spectate_container spectator_count spectator_count_container status_bars unit_info " +
      "voice_active_box voice_active_not_in_chat zipline_cooldown_indicator zipline_disabled " +
      "zipline_info"],
    ["hud_escape_menu.xml",
      "ContextualMenu=Panel EscapeBackground=Panel EscapeButton=CitadelBindingButton " +
      "FriendsList=CitadelFriendsList FriendsTab=TabButton.FriendsOrPlayersButton " +
      "FriendsTabContents=TabContents LeftStripe=Panel LeftStripeBlur=Panel Menu=Panel " +
      "PartySpacer=Panel PlayerFeedback=Button.nav_menu_item.minor PlayersList=CitadelPlayersList " +
      "PlayersTab=TabButton.FriendsOrPlayersButton PlayersTabContents=TabContents " +
      "PrivilegedFeatures=CitadelPrivilegedFeatures QuickMute=Button.nav_menu_item.minor " +
      "RightSide=Panel RightSideBlur=Panel SubOptions=Panel Unstick=Button.nav_menu_item.minor " +
      "abandon=Button.nav_menu_item.primary.endsession changehero=Button.nav_menu_item.primary " +
      "disconnect=Button.nav_menu_item.primary matchmakingEditRoster=Button.nav_menu_item.primary " +
      "matchmakingLeaveQueue=Button.nav_menu_item.primary.leavequeue quit=Button " +
      "reconnectAbandon=Button.nav_menu_item.primary.endsession " +
      "reconnectRejoin=Button.nav_menu_item.primary settings=Button.nav_menu_item.minor",
      "ContextualMenu FriendsTabContents LeftStripe Menu PlayerFeedback PlayersTabContents RightSide " +
      "SubOptions Unstick abandon changehero disconnect matchmakingEditRoster matchmakingLeaveQueue " +
      "quit reconnectAbandon reconnectRejoin settings"],
    ["citadel_hud_top_bar_team.xml",
      "LaneColorsContiner=Panel PlayerContents=Panel.PlayerContents PlayersContainer=Panel",
      "PlayerContents"],
    ["hud_paused.xml",
      "CantPauseContainer=Panel CantPauseLabel=Label.PausedText.CantPauseLabels " +
      "CantUnpauseLabel=Label.PausedText.CantPauseLabels NextTip=Panel.TipButton " +
      "NoPausesLeftLabel=Label.PausedText.CantPauseLabels " +
      "NoTeamPausesLeftLabel=Label.PausedText.CantPauseLabels PausedContainer=Panel " +
      "PausedCountdownLabel=Label PausedGameContainer=Panel PausedLabel=Label.PausedText " +
      "PauserLabel=Label.PausedText PrevTip=Panel.TipButton TipContainer=Panel TipText=Label " +
      "UnpauseButtonLabel=Label.PausedText",
      "CantPauseContainer PausedContainer PausedGameContainer TipContainer"],
    ["hud_data_feed.xml",
      "EventFeed=Panel",
      ""],
    ["hud_unit_indicators_v2.xml",
      "CriticalIndicator=Panel HeroIcon=CitadelHeroImage Icon=Panel OtherEntry=Panel.OtherEntry " +
      "PlayerEntry=Panel.PlayerEntry PlayerName=CitadelUserName",
      "CriticalIndicator OtherEntry PlayerEntry"],
    ["citadel_hud_hero_shop.xml",
      "ArmorNav=Panel.NavigationButton BackBinding=CitadelBinding BackButton=Panel CorruptItemBtn=Panel " +
      "EnterPurchasePrompt=Panel FavoritesNav=Panel.NavigationButton FilteredNav=Panel.NavigationButton " +
      "GoldAPContainer=CitadelHudSoulAPContainer HeroImage=Image HeroPanel=Panel " +
      "HeroScenePanel=CitadelHeroScenePanelNew HeroStatsBtn=Panel InCombatAlert=Panel " +
      "LeftCommandPanel=Panel.LeftRightFlow.commandPanel MainPanel=Panel NavPanel=Panel.TopBottomFlow " +
      "Outline=Panel PriceTierShortcuts=CitadelScrollShortcuts RecentPurchase=Panel.recentPurchase " +
      "RecentPurchaseHeroImage=CitadelHeroImage RecentPurchases=Label RecentPurchasesContainer=Panel " +
      "RecentPurchasesPanel=Panel RecommendedNav=Panel.NavigationButton Shop=Panel " +
      "ShopFilters=CitadelShopFilters ShopModListsContainer=Panel ShopModsContainer=Panel " +
      "ShopModsFiltered=CitadelShopModsFiltered ShopModsRecommended=CitadelShopModsRecommended " +
      "ShopModsSelectedBuild=CitadelShopModsBuild ShopNav=Panel ShopNavigation=Panel " +
      "ShopSettingsButton=Button SoulAmount=Panel SoulRewards=Panel SoulsContainer=Panel " +
      "TechNav=Panel.NavigationButton WeaponNav=Panel.NavigationButton",
      "ArmorNav BackButton CorruptItemBtn EnterPurchasePrompt FavoritesNav FilteredNav HeroPanel " +
      "HeroStatsBtn InCombatAlert LeftCommandPanel MainPanel NavPanel RecentPurchase " +
      "RecentPurchasesPanel RecommendedNav Shop ShopModListsContainer ShopModsContainer ShopNav " +
      "ShopNavigation ShopSettingsButton SoulAmount SoulRewards SoulsContainer TechNav WeaponNav"]
  ];
  // The stock ids this mod's HUD scripts read in each of those layouts, outside snippets (the validator keeps
  // this equal to the ids they name). One missing, or of another type or classes, breaks the part that reads
  // it. Snippet panels (a marker's name, a purchase's hero) exist only while the engine has entries.
  const STOCK_READS = {
    "citadel_hud_top_bar.xml": "GameTime KothCashInMeter MidbossTimerLabel RejuvenatorCharges RejuvenatorEnemy " +
      "RejuvenatorFriendly RejuvenatorTimer StatusEffectsBorder TeamEnemy TeamFriendly TeamScoreEnemy TeamScoreFriendly TeamsContainer",
    "citadel_hud_top_bar_player.xml": "HeroBadge UltimateStatusBG",
    "hud.xml": "CitadelHudHeroShop DataFeed EscapeMenu MatchEnd PausedInfo StatusEffects TopBar hud_minimap " +
      "objectives_health_friendly unit_indicators_v2",
    "hud_escape_menu.xml": "SubOptions",
    "citadel_hud_top_bar_team.xml": "PlayersContainer",
    "hud_paused.xml": "PausedContainer PausedCountdownLabel PausedGameContainer PausedLabel PauserLabel UnpauseButtonLabel",
    "hud_data_feed.xml": "EventFeed",
    "hud_unit_indicators_v2.xml": "",
    "citadel_hud_hero_shop.xml": "RecentPurchasesContainer"
  };
  // Panels that are not another mod's: this mod's own (OH*) and HP Colors v3's Escape-menu editor
  // (HPColors*, tested with this mod: the validator's hpv3 world).
  const OWN_PANEL = /^(OH|HPColors)/;
  const SCAN_SHOW = 3; // panels named in the banner per file; the rest are counted
  const stockIds = (text) => {
    const map = new Map();
    for (const entry of text.split(" ")) {
      const [id, spec] = entry.split("=");
      const [type, ...classes] = spec.split(".");
      map.set(id, { type: type, classes: classes });
    }
    return map;
  };
  // A replaced stock layout (QOL-Lock 4.11, live 2026-12-03: top bar, player card, hud.xml and Escape menu)
  // or a script that adds panels shows as ids the stock file lacks; an edited one as a stock id with another
  // panel type or without a class the file gives it. Walks the panels the file describes: a root, the ids it
  // gives children, and id-less Panels (the only id-less parents in these files); native panels the file
  // gives no children are not entered (their content is the game's). Read-only.
  function scanLayout(root, ids, kids) {
    const extra = [];
    const changed = [];
    const seen = new Set();
    const walk = (panel, depth) => {
      if (depth > 24) return;
      const count = Number(panel.GetChildCount()) || 0;
      for (let i = 0; i < count; i++) {
        const child = panel.GetChild(i);
        if (!valid(child)) continue;
        const id = child.id || "";
        if (id && OWN_PANEL.test(id)) continue;
        if (!id) {
          if (child.paneltype === "Panel") walk(child, depth + 1);
          continue;
        }
        const stock = ids.get(id);
        if (!stock) {
          extra.push(child);
          continue;
        }
        if (!seen.has(id)) {
          seen.add(id);
          if (child.paneltype !== stock.type || stock.classes.some((cls) => !child.BHasClass(cls))) changed.push(id);
        }
        if (kids.has(id)) walk(child, depth + 1);
      }
    };
    walk(root, 0);
    return { extra: extra, changed: changed };
  }
  const listed = (names) => names.slice(0, SCAN_SHOW).join(", ") + (names.length > SCAN_SHOW ? ` +${names.length - SCAN_SHOW} more` : "");

  // Style probes: stock rules (pinned stock/citadel_hud_top_bar.css; the validator checks these values) that
  // this mod places things by, measured on an empty panel with the rule's class created in #TopBar for a
  // moment: it takes whichever stylesheet wins (live 2026-12-03: .GameClock at 955,8 stock, 1800,544 with
  // pak26). [class, show inline (the rule collapses it), expected box in top bar px: y, w, h, centred].
  const STYLE_PROBES = [
    ["GameClock", false, { y: 8, w: 10, h: 10, centre: true }],
    ["TeamNetworth", false, { y: 45, w: 300, centre: true }],
    ["KillsAndAbilityPointsContainer", true, { y: 120, w: 200, centre: true }],
    ["TeamScore", false, { w: 145 }]
  ];
  const PROBE_SLACK = 2;
  const Probes = { panels: [], tries: 0 };
  function startProbes() {
    if (!valid(UI.topBar) || Probes.panels.length) return;
    for (const [cls, show, expect] of STYLE_PROBES) {
      const panel = $.CreatePanel("Panel", UI.topBar, `OHProbe${cls}`);
      panel.AddClass(cls);
      panel.hittest = false;
      if (show) panel.style.visibility = "visible";
      Probes.panels.push({ panel: panel, cls: cls, expect: expect });
    }
    Probes.tries = 0;
    $.Schedule(0.2, measureProbes);
  }
  function measureProbes() {
    if (stopped) return;
    const tb = rect(UI.topBar);
    const boxes = Probes.panels.map((p) => rect(p.panel));
    // Laid out one frame later; three tries, then the probes go without a verdict.
    if ((!tb || boxes.some((b) => !b)) && ++Probes.tries < 3) {
      $.Schedule(0.2, measureProbes);
      return;
    }
    Probes.panels.forEach((p, i) => {
      const b = boxes[i];
      if (tb && b) {
        const s = tb.s;
        const got = { x: (b.x - tb.x) / s, y: (b.y - tb.y) / s, w: b.w / s, h: b.h / s };
        const e = p.expect;
        const off = (key) => e[key] !== undefined && Math.abs(got[key] - e[key]) > PROBE_SLACK;
        const offCentre = e.centre && Math.abs(got.x - (tb.w / s - got.w) / 2) > PROBE_SLACK;
        if (off("y") || off("w") || off("h") || offCentre) {
          const where = `${Math.round(got.x)},${Math.round(got.y)} ${Math.round(got.w)}x${Math.round(got.h)}`;
          const game = `${e.centre ? "centred, " : ""}${e.y !== undefined ? `${e.y} px down, ` : ""}${e.w} px wide`;
          markForeign("citadel_hud_top_bar.css", `.${p.cls} is not the game's rule: a probe sits at ${where} (game: ${game})`);
        }
      }
      if (valid(p.panel)) p.panel.DeleteAsync(0);
    });
    Probes.panels = [];
  }

  // Once per map load and Escape menu (layouts and styles are only replaced by paks, read at game start):
  // a few ticks after a new bar (so the clock stack can make room for known displays) and when the editor
  // opens (the Escape menu).
  let scannedKey = "";
  function scanForeign() {
    const menu = valid(UI.escape) ? UI.escape : null;
    const key = `${mapGen}|${UI.cards.length}|${menu ? 1 : 0}`;
    if (key === scannedKey) return;
    scannedKey = key;
    const roots = {
      "citadel_hud_top_bar.xml": valid(UI.topBar) ? UI.topBar : null,
      "citadel_hud_top_bar_player.xml": UI.cards.length && valid(UI.cards[0].panel) ? UI.cards[0].panel : null,
      "hud.xml": valid(UI.hud) ? UI.hud : null,
      "hud_escape_menu.xml": menu
    };
    // Layouts the engine loads into a stock panel: the panel is the root (each team's panel loads the team
    // layout; the shop may load its layout only when first opened, so an empty root waits for a later scan).
    const inHud = (id) => (valid(UI.hud) ? UI.hud.FindChildTraverse(id) : null);
    roots["citadel_hud_top_bar_team.xml"] = valid(UI.topBar) ? UI.topBar.FindChildTraverse("TeamFriendly") : null;
    roots["hud_paused.xml"] = inHud("PausedInfo");
    roots["hud_data_feed.xml"] = inHud("DataFeed");
    roots["hud_unit_indicators_v2.xml"] = inHud("unit_indicators_v2");
    roots["citadel_hud_hero_shop.xml"] = inHud("CitadelHudHeroShop");
    for (const [file, idText, kidText] of STOCK_LAYOUTS) {
      const root = roots[file];
      if (!valid(root) || !(Number(root.GetChildCount()) > 0)) continue;
      try {
        const found = scanLayout(root, stockIds(idText), new Set(kidText.split(" ")));
        const ids = found.extra.map((panel) => panel.id);
        if (ids.length) markForeign(file, `replaced or added to: panels ${listed(ids)} are not in the game's file`);
        const reads = STOCK_READS[file].split(" ").filter(Boolean);
        const needed = found.changed.filter((id) => reads.includes(id));
        const others = found.changed.filter((id) => !reads.includes(id));
        if (needed.length) markForeign(file, `replaced: panels ${listed(needed)} that Observer HUD reads have another type or lack the game's classes`, true);
        if (others.length) markForeign(file, `replaced: panels ${listed(others)} have another type or lack the game's classes`);
        const lost = reads.filter((id) => !root.FindChildTraverse(id));
        if (lost.length) markForeign(file, `replaced: panels ${listed(lost)} that Observer HUD reads are missing`, true);
      } catch (e) {
        logOnce(`scan:${file}`, `could not check ${file} for other mods' changes`);
      }
    }
    startProbes();
    checkOwn();
  }
  // Layouts this mod replaces carry a collapsed #OHOwnMark panel (a class on the root element could replace
  // the classes the engine gave the panel, such as #StatusEffects.under_reticle). Another mod's copy of the same file in a pak with a lower number loads instead
  // (live 2026-12-03: a pak05 with the stock hud_spectate_bar.xml kept this mod from loading at all; as
  // pak50 it did not), and the part that file carries stops. Seen from a stock panel that loads the layout
  // but lacks #OHOwnMark, once per session (paks are read at game start). Not checked: hud_spectate_bar.xml
  // (this host: another copy keeps this mod from loading at all) and the dashboard pages (private lobby,
  // post-game), which the HUD never sees. Their events are no proof either: live 2026-12-03,
  // CitadelPartyPrivateLobbyStateChanged also arrived on loading into the hideout, with no lobby page.
  const OWN_LAYOUTS = [
    ["citadel_status_effect.xml", "the status column", () => valid(UI.hud) ? UI.hud.FindChildTraverse("StatusEffects") : null],
    ["citadel_hud_data_feed_info.xml", "the kill feed's killstreak flame placement", () => {
      const feed = valid(UI.hud) ? stockPanel("eventFeed", UI.hud, "EventFeed") : null;
      return feed ? feed.Children().find((row) => row.paneltype === "CitadelHudInfoFeed") || null : null;
    }]
  ];
  // Dashboard pages this mod replaces: the HUD never sees them, but the game announces each to every context
  // as it shows (live 2026-12-03: CitadelShowPrivateLobbyPage, CitadelShowPostGameNew, both in the HUD), and
  // this mod's copy says hello right away (oh_lobby.js through oh_link.js; pg_loader.js "OHPG1:hi"). No hello
  // PAGE_HELLO_S after the page shows: another mod's copy loads instead (reportOwn).
  const OWN_PAGES = {
    "citadel_db_page_private_lobby.xml": "the private-lobby setup page",
    "post_game/citadel_db_page_post_game_new.xml": "the post-game board"
  };
  const PAGE_HELLO_S = 8;
  const PG_HELLO = "OHPG1:hi";
  const Pages = { pgHeard: false, pgWaiting: false };
  function onPostGameShown() {
    if (stopped || Pages.pgHeard || Pages.pgWaiting) return;
    Pages.pgWaiting = true;
    $.Schedule(PAGE_HELLO_S, () => {
      Pages.pgWaiting = false;
      if (!stopped && !Pages.pgHeard) ownLost("post_game/citadel_db_page_post_game_new.xml", OWN_PAGES["post_game/citadel_db_page_post_game_new.xml"]);
    });
  }
  function onPageMessage(raw) {
    if (raw === PG_HELLO) Pages.pgHeard = true;
  }
  const ownChecked = new Set();
  function ownLost(file, part) {
    markForeign(file, `another mod's copy loads instead of Observer HUD's, so ${part} does not work. The game uses the ` +
      "copy in the pak with the lowest number: give Observer HUD's pak10_dir.vpk a lower number than that mod's pak " +
      "(that mod's change to this file then stops), or remove that mod", true);
  }
  function checkOwn() {
    if (ownChecked.size === OWN_LAYOUTS.length) return;
    for (const [file, part, find] of OWN_LAYOUTS) {
      if (ownChecked.has(file)) continue;
      const panel = find();
      if (!valid(panel)) continue;
      ownChecked.add(file);
      if (!valid(panel.FindChild("OHOwnMark"))) ownLost(file, part);
    }
  }
  const OWN_EVERY_TICKS = 5;

  // The tick's part: the first scan of a map load waits for the cards (the player card is checked too).
  let barTicks = 0;
  let barGen = -1;
  function autoScan() {
    if (barGen !== mapGen) {
      barGen = mapGen;
      barTicks = 0;
    }
    if (++barTicks === SCAN_AFTER_TICKS) scanForeign();
    if (barTicks % OWN_EVERY_TICKS === 0) checkOwn();
  }


  // Moves the stock rift HUD (#KothCashInMeter: margin-top 110 at ui-scale 70%, 120 at 100% when in range
  // or captured; citadel_hud_koth.css 6813) so its top sits at `top` bar px. Whether ui-scale scales its
  // own margin is not known, so the screen px per margin px is measured from the last margin and corrected
  // on the next tick. Returns its height in bar px while it shows, else 0. placeKoth(null, 0) restores it.
  function placeKoth(bar, top) {
    const koth = UI.topBar ? stockPanel("koth", UI.topBar, "KothCashInMeter") : null;
    if (!bar) {
      if (koth) setStyle(koth, "marginTop", null);
      Koth.margin = null;
      return 0;
    }
    if (!koth || koth.visible !== true) return 0;
    const box = rect(koth);
    const parent = rect(koth.GetParent());
    if (!box || !parent) return 0;
    const margin = Koth.margin !== null ? Koth.margin
      : koth.BHasClass("in_range") || koth.BHasClass("captured") ? KOTH_STOCK_RANGE : KOTH_STOCK_TOP;
    const perPx = (box.y - parent.y) / margin > 0 ? (box.y - parent.y) / margin : box.s;
    const want = Math.round((bar.y + top * bar.s - parent.y) / perPx);
    if (Koth.margin === null || Math.abs(want - Koth.margin) >= 1) {
      Koth.margin = want;
      setStyle(koth, "marginTop", px(want));
    }
    return box.h / bar.s;
  }

  // Moves the stock objective health (the walker, patron and mid-boss bars) so the top of the highest one
  // shown sits at `top` bar px, under the timers or the rift HUD (designs 19/20, user 2026-10-23: at its
  // stock HUD y 160 the timers and the soul lead graph covered it). Only the panel's margin-top changes;
  // the bars keep all of the game's styling. The margin is set from the panel's parent (gameplay_hud) and
  // the panel's stock top under it, measured before the first write, so a layout pass that lags a tick
  // cannot make it oscillate. The offset of the highest shown bar under the panel's top is measured while
  // one shows and kept, so the margin stays set between bars and a new one appears in place.
  // Returns the shown bars' height in bar px, else 0. placeObjectives(null, 0) restores the stock spot.
  function placeObjectives(bar, top) {
    if (!bar) {
      if (Obj.margin !== null && valid(Obj.panel)) setStyle(Obj.panel, "marginTop", null);
      Obj.margin = null;
      return 0;
    }
    const panel = stockPanel("objectives", UI.hud, "objectives_health_friendly");
    if (!panel) return 0;
    if (Obj.panel !== panel) { // first sight or a rebuilt HUD: the panel is at its stock margin
      Obj.panel = panel;
      Obj.parent = panel.GetParent();
      Obj.margin = null;
      Obj.base = null;
    }
    const parent = rect(Obj.parent);
    if (!parent) return 0;
    let first = null;
    let last = null;
    for (const objective of panel.FindChildrenWithClassTraverse("objective")) {
      if (!objective.BHasClass("is_active") || objective.BHasClass("is_tier1")) continue;
      const r = rect(objective);
      if (!r || r.h <= 0) continue;
      first = first === null ? r.y : Math.min(first, r.y);
      last = last === null ? r.y + r.h : Math.max(last, r.y + r.h);
    }
    if (first !== null || Obj.base === null) {
      const box = rect(panel);
      if (!box) return 0;
      if (first !== null) Obj.offset = (first - box.y) / box.s;
      if (Obj.base === null && Obj.margin === null) Obj.base = (box.y - parent.y) / box.s;
    }
    if (Obj.base === null) return 0;
    const want = Math.round((bar.y + top * bar.s - parent.y) / parent.s - Obj.base - Obj.offset);
    if (Obj.margin === null || Math.abs(want - Obj.margin) >= 1) {
      Obj.margin = want;
      setStyle(panel, "marginTop", px(want));
    }
    return first === null ? 0 : (last - first) / bar.s;
  }

  // The stock pause box (#PausedInfo, hud_paused.xml: "GAME IS PAUSED" in a 500 x 120 box) becomes DLF's
  // minimal pause while spectating (user 2026-10-23): an 80 px box with "II" at 58 px, and the unpause
  // countdown number (#PausedCountdownLabel, stock 180 px and 175 px left of centre) in II's place.
  // The engine hides the number with .Hidden while paused and shows it each countdown second (live
  // [OH-PAUSE] log 2026-10-23), so II shows exactly while the number has .Hidden. DLF swaps on
  // .PausedTextMoved, which comes and goes with the countdown; the empty box on the second pause was the
  // visibility quirk (see setStyle): II's cleared collapse kept it hidden. II is the box's own child,
  // written visible / collapse; the stock text fades with opacity so it can come back outside spectating.
  // While the box shows (#PausedGameContainer without .Hidden) a 0.1 s watch makes the swap prompt.
  function placePause(on) {
    const pause = UI.pause;
    if (!valid(pause.label)) {
      if (!on || --pause.wait > 0) return;
      const info = valid(UI.hud) ? UI.hud.FindChildTraverse("PausedInfo") : null;
      const label = valid(info) ? info.FindChildTraverse("PausedLabel") : null;
      const box = valid(info) ? info.FindChildTraverse("PausedContainer") : null;
      if (!valid(label) || !valid(label.GetParent()) || !valid(box)) {
        pause.wait = PAUSE_RETRY_TICKS; // another mod's pause layout: look again now and then
        return;
      }
      pause.label = label;
      pause.game = info.FindChildTraverse("PausedGameContainer");
      pause.box = box;
      pause.count = info.FindChildTraverse("PausedCountdownLabel");
      pause.hide = [label].concat(PAUSE_TEXT.map((id) => info.FindChildTraverse(id)).filter(valid));
      pause.icon = box.FindChildTraverse("OHPauseIcon")
        || $.CreatePanel("Label", box, "OHPauseIcon", { class: "PausedText", text: "II", hittest: "false" });
      for (const [key, value] of PAUSE_ICON_STYLE) setStyle(pause.icon, key, value);
    }
    for (const key of ["width", "height"]) setStyle(pause.box, key, on ? "80px" : null);
    // Back with "1", never null (in the lobby a null write left opacity 0 live; stock sets none on these labels).
    for (const panel of pause.hide) setStyle(panel, "opacity", on ? "0" : "1");
    for (const [key, value] of PAUSE_COUNT_STYLE) setStyle(pause.count, key, on ? value : null);
    pause.on = on;
    swapPauseIcon();
    if (on && !pause.watching && valid(pause.game) && !pause.game.BHasClass("Hidden")) {
      pause.watching = true;
      $.Schedule(PAUSE_WATCH_S, watchPause);
    }
  }

  // II while the countdown number is hidden; the number (stock visibility) while it counts.
  function swapPauseIcon() {
    const pause = UI.pause;
    const counting = valid(pause.count) && !pause.count.BHasClass("Hidden") && String(pause.count.text || "") !== "";
    setStyle(pause.icon, "visibility", pause.on && !counting ? "visible" : "collapse");
  }

  function watchPause() {
    const pause = UI.pause;
    if (stopped || !pause.on || !valid(pause.label) || !valid(pause.game) || pause.game.BHasClass("Hidden")) {
      pause.watching = false;
      if (!stopped && valid(pause.label)) swapPauseIcon();
      return;
    }
    try {
      swapPauseIcon();
    } catch (e) {
      logOnce("pause", `pause watch failed: ${e && e.message ? e.message : e}`);
    }
    $.Schedule(PAUSE_WATCH_S, watchPause);
  }

  function spectating() {
    if (!valid(UI.hud)) {
      UI.hud = topPanel().FindChildTraverse("Hud");
      if (!valid(UI.hud)) return false;
    }
    return SPECTATOR_CLASSES.some((name) => UI.hud.BHasClass(name));
  }

  // ------------------------------------------------------------------ logos

  // A new Image per source: its load events belong to that source alone. A URL gives one or more
  // sources ($.OHState.logoSources: a host link's direct image or GIF, then a fallback); a failed source
  // makes way for the next. The monogram (or wordmark) stays until an image reports ImageLoaded; a failed
  // or replaced image is deleted. URLs are never logged. A source that failed is not asked for again this
  // session: live (lobby page, 6842), a second request for it reports ImageLoaded and draws nothing, so a
  // swap of sides left a blank circle where the monogram belonged.
  const failedSources = new Set();
  function logoSlot(logo, imageClass, onShown) {
    return { logo, imageClass, onShown, image: null, url: "", sources: [], logoState: "none", logoSeq: 0 };
  }
  function showLogo(slot, on) {
    setClass(slot.logo, "OHLogoShown", on);
    if (slot.onShown) slot.onShown(on);
  }
  function setLogo(slot, url) {
    if (!slot || slot.url === url) return;
    slot.url = url;
    const sources = S.logoSources(url);
    slot.sources = sources.filter((source) => !failedSources.has(source));
    showLogo(slot, false);
    if (sources.length && !slot.sources.length) {
      // Every source already failed this session: straight to the fallback, as a fresh failure would.
      if (valid(slot.image)) slot.image.DeleteAsync(0);
      slot.image = null;
      slot.logoState = "failed";
      notify();
      return;
    }
    loadLogo(slot, 0);
  }
  function loadLogo(slot, index) {
    if (valid(slot.image)) slot.image.DeleteAsync(0);
    slot.image = null;
    const source = index < slot.sources.length ? slot.sources[index] : "";
    slot.logoState = source ? "loading" : "none";
    if (!source || !valid(slot.logo)) return;
    // Team logos fill their circle or square (cover); the organiser logo fits inside its box.
    const image = $.CreatePanel("Image", slot.logo, `OHLogoImage${++slot.logoSeq}`, {
      scaling: slot.imageClass === "OHOrgLogoImage" ? "stretch-to-fit-preserve-aspect" : "stretch-to-cover-preserve-aspect", hittest: "false"
    });
    image.AddClass(slot.imageClass);
    slot.image = image;
    if (slot.imageClass === "OHDeskLogoImage") sizeDeskImage(image);
    if (slot.imageClass === "OHLogoImage") setStyle(image, "borderRadius", state.logo.shape === "square" ? "3px" : "50%");
    $.RegisterEventHandler("ImageLoaded", image, () => {
      if (slot.image !== image) return;
      slot.logoState = "loaded";
      showLogo(slot, true);
      notify();
    });
    $.RegisterEventHandler("ImageFailedLoad", image, () => {
      failedSources.add(source);
      if (slot.image !== image) return;
      if (index + 1 < slot.sources.length) {
        loadLogo(slot, index + 1);
        return;
      }
      slot.logoState = "failed";
      image.DeleteAsync(0);
      slot.image = null;
      showLogo(slot, false);
      $.Msg(`${TAG} a logo failed to load; showing the fallback`);
      notify();
    });
    image.SetImage(source);
  }

  // ------------------------------------------------------------------ tournament bar (in #TopBar)

  function ensureBar() {
    if (valid(UI.bar) && valid(UI.topBar) && UI.bar.GetParent() === UI.topBar) return true;
    UI.topBar = topPanel().FindChildTraverse("TopBar");
    if (!valid(UI.topBar)) {
      logOnce("topbar", "no #TopBar yet (another mod's top bar?); the bar waits");
      return false;
    }
    const old = UI.topBar.FindChild("OHBar");
    if (valid(old)) old.DeleteAsync(0);
    UI.bar = inject(UI.topBar, "OHBar", LAYOUT.bar);
    if (!UI.bar) return false;
    mapGen++;
    resetIdentity();
    const find = (id) => UI.bar.FindChildTraverse(id);
    for (const side of SIDES) {
      UI.clockBans[side] = {
        bans: find(`OHBans${side}`), ban: [0, 1, 2].map((n) => find(`OHBan${side}${n}`)),
        banImage: [0, 1, 2].map((n) => find(`OHBan${side}${n}Image`))
      };
    }
    UI.clock = find("OHClock");
    UI.graph = find("OHGraph");
    UI.graphLead = find("OHGraphLead");
    UI.graphPlot = find("OHGraphPlot");
    const inGraph = (cls) => valid(UI.graph) ? UI.graph.FindChildrenWithClassTraverse(cls)[0] || null : null;
    UI.graphHead = inGraph("OHGraphHead");
    UI.graphTitle = inGraph("OHGraphTitle");
    UI.graphZero = inGraph("OHGraphZero");
    UI.graphDraw = find("OHGraphDraw");
    UI.cues = find("OHCues");
    UI.scoreSpace = find("OHScoreSpace");
    UI.cue = [0, 1, 2, 3].map((i) => ({ panel: find(`OHCue${i}`), time: find(`OHCue${i}Time`) }));
    UI.stock = {};
    UI.time = stockPanel("time", UI.topBar, "GameTime");
    writes.clear();
    UI.pushed = false;
    Graph.drawn = "";
    Graph.fresh = true;
    Cues.fresh = true;
    Teams.amber.side = "";
    Teams.sapphire.side = "";
    $.Msg(`${TAG} bar injected into #TopBar`);
    if (valid(UI.band)) renderBand();
    renderBar();
    return true;
  }

  // ------------------------------------------------------------------ band (next to #TopBar)

  // The band sits right after #TopBar in its parent: the stock top bar's #GradientBacker glow (drawn
  // with #TopBar) would otherwise wash the band orange (live 2026-10-22). It has #TopBar's z-index (10,
  // oh_band.css), so it draws over the top bar (a card's killstreak flame covered the names, user
  // 2026-11-06) and stands where #TopBar does against the stock panels after it (shop, damage report).
  function ensureBand() {
    const parent = UI.topBar.GetParent();
    if (!valid(parent)) return false;
    if (valid(UI.band) && UI.band.GetParent() === parent) {
      if (UI.bandAfter !== UI.topBar) {
        parent.MoveChildAfter(UI.band, UI.topBar);
        UI.bandAfter = UI.topBar;
      }
      return true;
    }
    const old = parent.FindChild("OHBandHost");
    if (valid(old)) old.DeleteAsync(0);
    const band = inject(parent, "OHBandHost", LAYOUT.band);
    if (!band) return false;
    parent.MoveChildAfter(band, UI.topBar);
    UI.bandAfter = UI.topBar;
    UI.band = band;
    UI.bandBack = band.FindChildTraverse("OHBandBack");
    const find = (id) => band.FindChildTraverse(id);
    for (const side of SIDES) {
      UI.strips[side] = find(`OHStrip${side}`);
      UI.corners[side] = find(`OHCorner${side}`);
      UI.desk[side] = {
        team: find(`OHDesk${side}`), mono: find(`OHDeskMono${side}`), name: find(`OHDeskName${side}`),
        bans: find(`OHDeskBans${side}`), ban: [0, 1, 2].map((n) => find(`OHDeskBan${side}${n}`)),
        banImage: [0, 1, 2].map((n) => find(`OHDeskBan${side}${n}Image`)), teamKey: "",
        slot: logoSlot(find(`OHDeskLogo${side}`), "OHDeskLogoImage", null)
      };
      UI.midSeries[side] = find(`OHMidSeries${side}`);
      // Base Game+ Names plates, joins and centre-tab scores (design 17).
      UI.sides[side] = {
        team: find(`OHTeam${side}`), plate: find(`OHPlate${side}`), mono: find(`OHMono${side}`),
        name: find(`OHName${side}`), cap: find(`OHCap${side}`), join: find(`OHJoin${side}`), teamKey: "",
        slot: logoSlot(find(`OHLogo${side}`), "OHLogoImage", null)
      };
      UI.digits[side] = { box: find(`OHScore${side}`), text: find(`OHScoreText${side}`) };
      // The digits sit at the tab's ends over its full height, outside the wordmark's flow.
      setStyle(UI.digits[side].box, "ignoreParentFlow", "true");
    }
    UI.dividers = { Left: find("OHDividerLeft"), Right: find("OHDividerRight") };
    UI.cornerText = { event: find("OHCornerEvent"), stage: find("OHCornerStage"), game: find("OHCornerGame"), first: find("OHCornerFirst") };
    UI.mid = find("OHMid");
    UI.arch = find("OHArch");
    UI.rings = find("OHRings");
    UI.archParts = {
      clip: { Left: find("OHArchLeft"), Right: find("OHArchRight") },
      curve: { Left: find("OHArchCurveLeft"), Right: find("OHArchCurveRight") },
      edge: { Left: find("OHPlateEdgeLeft"), Right: find("OHPlateEdgeRight") }
    };
    UI.orgName = find("OHOrgName");
    UI.org = logoSlot(find("OHOrgLogo"), "OHOrgLogoImage", (on) => setClass(UI.mid, "OHOrgLogoShown", on));
    UI.who = [];
    for (let i = 0; i < WHO_SLOTS; i++) UI.who.push(find(`OHWho${i}`));
    UI.info = { root: find("OHInfo"), title: find("OHInfoTitle"), value: find("OHInfoValue"), caption: find("OHInfoCaption") };
    for (const card of UI.cards) card.who = null;
    $.Msg(`${TAG} band injected into the HUD`);
    renderBand();
    return true;
  }

  // Which side each team's stock panel is on: left of the HUD centre is the left side.
  const Teams = { amber: { side: "", rect: null }, sapphire: { side: "", rect: null } };
  function sideOf(rect, hud) {
    return rect.x + rect.w / 2 < hud.x + hud.w / 2 ? "Left" : "Right";
  }
  // A team without a measured side keeps the stock layout's: Amber left.
  const teamOn = (side) => {
    const amberSide = Teams.amber.side || (Teams.sapphire.side === "Left" ? "Right" : "Left");
    return side === amberSide ? "amber" : "sapphire";
  };

  // A slot past state.banCount shows nothing (S.shownBans); its ban is kept in the state.
  function renderBans(slot, bans) {
    slot.ban.forEach((panel, index) => {
      const id = index < bans.length ? bans[index] : 0;
      setClass(panel, "OHBanSet", id > 0);
      setHero(slot.banImage[index], id);
    });
    setClass(slot.bans, "OHHasBans", bans.some((id) => id > 0));
  }

  function renderBar() {
    if (!valid(UI.bar)) return;
    const desk = state.style === "desk";
    setClass(UI.bar, "OHStyleDesk", desk);
    for (const side of SIDES) renderBans(UI.clockBans[side], S.shownBans(state, teamOn(side)));
  }

  // Night Desk's corners and the Names plates' captions say the same things.
  const gameNumber = () => Math.min(state.bestOf, state.amber.series + state.sapphire.series + 1);
  const stageCaption = () => state.stage ? `${state.stage} · BO${state.bestOf}` : `BEST OF ${state.bestOf}`;
  const gameCaption = () => `${S.caption("game", gameNumber())} · ${S.caption("first", S.winsNeeded(state.bestOf))}`;

  function renderBand() {
    if (!valid(UI.band)) return;
    const desk = state.style === "desk";
    setClass(UI.band, "OHStyleDesk", desk);
    setClass(UI.band, "OHStyleNames", !desk);
    setClass(UI.band, "OHNoLogos", !state.logo.show);
    for (const side of SIDES) {
      const teamKey = teamOn(side);
      const team = state[teamKey];
      setClass(UI.strips[side], "OHSapphire", teamKey === "sapphire");
      const slot = UI.desk[side];
      if (slot.teamKey !== teamKey) {
        setClass(slot.team, "OHAmber", teamKey === "amber");
        setClass(slot.team, "OHSapphire", teamKey === "sapphire");
        // The logo ring sits in the arch beside the centre, outside the team block: it carries the colour.
        setClass(slot.slot.logo, "OHAmber", teamKey === "amber");
        setClass(slot.slot.logo, "OHSapphire", teamKey === "sapphire");
        slot.teamKey = teamKey;
      }
      setText(slot.name, team.name);
      setClass(slot.name, "OHNameLong", team.name.length > NAME_LONG && team.name.length <= NAME_LONGER);
      setClass(slot.name, "OHNameLonger", team.name.length > NAME_LONGER);
      setText(slot.mono, S.monogram(team));
      // Hidden logos load nothing (state.logo.show; the band's OHNoLogos hides the rings, tabs and plate logos).
      setLogo(slot.slot, desk && state.logo.show ? team.logo.url : "");
      renderBans(slot, S.shownBans(state, teamKey));
      // Base Game+ Names plate: name over a caption, logo at the inner end; the score in the centre tab.
      const plate = UI.sides[side];
      if (plate && plate.teamKey !== teamKey) {
        for (const panel of [plate.team, plate.join, UI.digits[side].box]) {
          setClass(panel, "OHAmber", teamKey === "amber");
          setClass(panel, "OHSapphire", teamKey === "sapphire");
        }
        plate.teamKey = teamKey;
      }
      if (plate) {
        setText(plate.name, team.name);
        setText(plate.mono, S.monogram(team));
        setText(plate.cap, side === "Left" ? stageCaption() : gameCaption());
        // Each look loads the team logo only where it shows it.
        setLogo(plate.slot, !desk && state.logo.show ? team.logo.url : "");
      }
      setText(UI.digits[side].text, String(team.series));
      setText(UI.midSeries[side], String(team.series));
      setClass(UI.midSeries[side], "OHAmber", teamKey === "amber");
      setClass(UI.midSeries[side], "OHSapphire", teamKey === "sapphire");
    }
    // Centre: the organiser logo, else its name; Base Game+ Names falls back to the event title.
    const word = state.org.name || (desk ? "" : state.event);
    setLogo(UI.org, state.org.logo.url);
    setText(UI.orgName, word);
    setClass(UI.mid, "OHHasOrg", !!(word || state.org.logo.url));
    setClass(UI.mid, "OHNoOrg", !(word || state.org.logo.url));
    setText(UI.cornerText.event, state.event);
    setClass(UI.cornerText.event, "OHCornerLong", state.event.length > EVENT_LONG);
    setText(UI.cornerText.stage, stageCaption());
    setText(UI.cornerText.game, S.caption("game", gameNumber()));
    setText(UI.cornerText.first, S.caption("first", S.winsNeeded(state.bestOf)));
    const info = state.info;
    setClass(UI.info.root, "OHHasInfo", !!info.title);
    setText(UI.info.title, info.title);
    setText(UI.info.value, info.value);
    setClass(UI.info.value, "OHEmpty", !info.value);
    setText(UI.info.caption, info.caption);
    setClass(UI.info.caption, "OHEmpty", !info.caption);
  }

  function rect(panel) {
    if (!valid(panel)) return null;
    const pos = panel.GetPositionWithinWindow();
    const r = { x: Number(pos.x), y: Number(pos.y), w: Number(panel.actuallayoutwidth), h: Number(panel.actuallayoutheight),
      s: Number(panel.actualuiscale_x) || 0 };
    return [r.x, r.y, r.w, r.h, r.s].every(Number.isFinite) && r.s > 0 && r.w > 0 ? r : null;
  }

  // The ultrawide clamp (a game setting: #Hud.AspectRatio21x9_clampwidth, hud.css) keeps the stock HUD's
  // clamp_width panels (minimap, abilities, feed) in a centred 1920 px column. The bar and the band take
  // the same column, so the corners, plates and info card stay beside the stock HUD on 21:9 and 32:9
  // instead of at the far screen edges (user 2026-12-03). Without the clamp, or at 1920 px or less, the
  // area is the whole HUD.
  const CLAMP_WIDTH = 1920;
  function hudArea(hud) {
    const max = CLAMP_WIDTH * hud.s;
    if (hud.w <= max || !valid(UI.hud) || !UI.hud.BHasClass("AspectRatio21x9_clampwidth")) return hud;
    return { x: hud.x + (hud.w - max) / 2, y: hud.y, w: max, h: hud.h, s: hud.s };
  }

  // #GameTime anchors the clock stack (chips, graph), the clock bans and the centre plate. A mod that
  // restyles the stock top bar can move the clock out of it (Night Shift broadcast, 2026-12: the clock box
  // sat right of centre at mid-screen, and the chips and graph went with it). The stock clock is an 80x20
  // label 14 px under the top bar's top, centred over the teams (citadel_hud_top_bar.css: .GameClock
  // margin-top 8 + padding 5, .GameTime margin-top 1); a #GameTime that is not there is replaced by that
  // stock box. A missing #GameTime stays missing (the parts hide).
  const STOCK_CLOCK = { top: 14, w: 80, h: 20, slackX: 40, slackY: 60 };
  function clockRect(time, bar) {
    if (!time) return null;
    const s = bar.s;
    // Centred between the outer ends of the two stock teams (measured this tick), else on the bar.
    const a = Teams.amber.rect;
    const b = Teams.sapphire.rect;
    const centre = a && b ? (Math.min(a.x, b.x) + Math.max(a.x + a.w, b.x + b.w)) / 2 : bar.x + bar.w / 2;
    const dy = (time.y - bar.y) / s;
    if (Math.abs(time.x + time.w / 2 - centre) <= STOCK_CLOCK.slackX * s && dy >= -10 && dy <= STOCK_CLOCK.slackY) return time;
    markForeign("citadel_hud_top_bar.css", "#GameTime is outside the top bar; the timers and graph keep the stock spot");
    return { x: centre - STOCK_CLOCK.w * s / 2, y: bar.y + STOCK_CLOCK.top * s, w: STOCK_CLOCK.w * s, h: STOCK_CLOCK.h * s, s };
  }
  // A stock panel the stack makes room for counts only in the clock's column near the top bar.
  function inColumn(r, time, bar) {
    const centre = time.x + time.w / 2;
    return r && r.x <= centre && centre <= r.x + r.w && (r.y - bar.y) / bar.s <= 150 ? r : null;
  }
  // Places everything from the stock panels it belongs to. #TopBar is width: fit-children and clips,
  // so the bar spans the HUD area (spike); the band spans it from the area's top-left corner.
  function place() {
    const full = rect(topPanel());
    if (!full) return;
    const hud = hudArea(full);
    // The spread the layout shows now (written last tick); placeNames measures stock gaps only at 0.
    Spread.shown = Spread.cur;
    const width = Math.round(hud.w / hud.s);
    setStyle(UI.bar, "width", `${width}px`);
    setStyle(UI.band, "width", `${width}px`);
    setStyle(UI.band, "marginLeft", px((hud.x - full.x) / hud.s));
    setStyle(UI.topBar, "marginTop", px(BAND[state.style] + STOCK_TOP_MARGIN - TOP_BAR_TUCK));
    UI.pushed = true;
    const bar = rect(UI.bar);
    if (!bar) return;
    let flipped = false;
    for (const [key, teamId] of TEAM_PANELS) {
      const teamRect = rect(teamPanel(teamId));
      Teams[key].rect = teamRect;
      // While the stock team panel is missing its plate and join hide with the strip they belong to
      // (placeBand), on the side the team last had (stock: Amber left).
      const side = teamRect ? sideOf(teamRect, hud) : Teams[key].side || (key === TEAM_PANELS[0][0] ? "Left" : "Right");
      for (const part of [UI.sides[side].team, UI.sides[side].join]) setClass(part, "OHGone", !teamRect);
      if (!teamRect) {
        logOnce(`team:${teamId}`, `no #${teamId} in the top bar; its plate keeps the stock side`);
        continue;
      }
      if (Teams[key].side !== side) {
        Teams[key].side = side;
        flipped = true;
      }
      placePlate(side, teamRect, hud);
    }
    if (flipped) {
      renderBar();
      renderBand();
      for (const card of UI.cards) card.who = null;
      renderNames();
    }
    // #GameTime is found again when it is rebuilt or arrives late (it used to be found once per bar, so a
    // clock that came back stayed hidden until the next #TopBar).
    UI.time = stockPanel("time", UI.topBar, "GameTime");
    const time = clockRect(rect(UI.time), bar);
    // The clock's parts hide by class while #GameTime is missing (a cleared inline collapse never shows a
    // panel again, ENGINE.md); the stylesheets' own rules (look, bans set) still decide otherwise.
    for (const panel of [UI.clock, UI.mid, UI.arch, UI.rings, UI.clockBans.Left.bans, UI.clockBans.Right.bans]) {
      setClass(panel, "OHGone", !time);
    }
    if (time) {
      const centre = (time.x + time.w / 2 - bar.x) / bar.s;
      setStyle(UI.clock, "marginLeft", px(centre - CLOCK_WIDTH / 2));
      // The stack sits at its mockup spot under the clock (user 2026-10-23), below the stock rejuvenator
      // charges while a team's rejuvenator icons show there (live 2026-10-22: the held-rejuvenator chips
      // sit under them; the scoreboard collapses the charges). The icons only show while a rejuvenator is
      // held (#RejuvenatorTimer.has_rejuv, live 2026-10-22), so that one class gates the side checks.
      const drop = (time.y + time.h - bar.y) / bar.s + CLOCK_DROP[state.style];
      const charges = stockPanel("charges", UI.topBar, "RejuvenatorCharges");
      const held = stockPanel("timer", UI.topBar, "RejuvenatorTimer");
      const icons = charges && held && held.BHasClass("has_rejuv") && charges.visible === true
        && ["RejuvenatorFriendly", "RejuvenatorEnemy"].some((id) => {
        const side = stockPanel(id, charges, id);
        return valid(side) && REJUV_COUNTS.some((cls) => side.BHasClass(cls));
      });
      fixRejuvLabels(charges, held);
      // Only charges in the clock column count: a mod that moves them elsewhere must not drag the stack along.
      const chargesBox = icons ? inColumn(rect(charges), time, bar) : null;
      // A holding side's timer label hangs under the charges box (stock .rejuvTimerLabel margin-bottom
      // -10px): the stack starts REJUV_GAP px under whichever ends lower (user 2026-12-03: room for it).
      let chargesBottom = chargesBox ? chargesBox.y + chargesBox.h : 0;
      if (chargesBox) {
        for (const id of REJUV_SIDES) {
          const side = stockPanel(id, charges, id);
          const label = valid(side) ? stockClassPanel(`${id}:label`, side, "rejuvTimerLabel") : null;
          const box = valid(label) ? rect(label) : null;
          if (box && box.h > 0) chargesBottom = Math.max(chargesBottom, box.y + box.h);
        }
      }
      let clockTop = chargesBox ? Math.max(drop, (chargesBottom - bar.y) / bar.s + REJUV_GAP) : drop;
      setStyle(UI.clock, "marginTop", px(clockTop));
      // The scoreboard's kills row: the stock classes show #OHScoreSpace with it (oh_bar.css); its height
      // is the room from the stack's spot to 2 px under the row (measured while shown, else the stock
      // margin-top 80 + one 3 + 40 + 3 px row; the bar starts at the top bar's top).
      const scores = stockClassPanel("scores", UI.topBar, "KillsAndAbilityPointsContainer");
      const scoresBox = scores && scores.visible === true ? rect(scores) : null;
      const killsBottom = scoresBox ? (scoresBox.y + scoresBox.h - bar.y) / bar.s : KILLS_BOTTOM;
      const space = Math.max(0, Math.round(killsBottom + 2 - clockTop));
      setStyle(UI.scoreSpace, "height", px(space));
      // The timers stay put; the stock rift HUD moves below them, the stock objective health below that
      // (or below the timers), and the soul lead graph (under the timers in the stack) below whichever
      // shows (user 2026-10-23, live: the stock spots are behind the chips; designs 19/20).
      // Graph.floor: the least graph margin-top that clears them. Graph.held: the rift HUD and an objective
      // bar both show, so the graph waits instead of sitting a whole stock panel lower.
      // Under the chips, plus the scoreboard spacer while the kills row shows.
      const cuesH = valid(UI.cues) ? Number(UI.cues.actuallayoutheight) / bar.s || 0 : 0;
      const cuesBottom = clockTop + (scoresBox ? space : 0) + CUES_TOP[state.style] + cuesH;
      const kothH = placeKoth(bar, cuesBottom + KOTH_GAP);
      const objTop = kothH ? cuesBottom + KOTH_GAP + kothH + OBJ_GAP : cuesBottom + OBJ_GAP;
      const objH = placeObjectives(bar, objTop);
      Graph.floor = objH ? objTop - cuesBottom + objH + GRAPH_GAP : kothH ? KOTH_GAP + kothH + GRAPH_GAP : null;
      Graph.held = kothH > 0 && objH > 0;
      // Clock bans hug the stock clock box; the left team's grow away from it.
      const top = px((time.y + time.h / 2 - bar.y) / bar.s - BAN_SIZE / 2);
      for (const side of SIDES) {
        const box = UI.clockBans[side];
        const count = S.shownBans(state, teamOn(side)).filter((id) => id > 0).length;
        const left = side === "Left"
          ? (time.x - bar.x) / bar.s - CLOCK_PAD - 6 - count * BAN_STEP
          : (time.x + time.w - bar.x) / bar.s + CLOCK_PAD + 6;
        setStyle(box.bans, "marginLeft", px(left));
        setStyle(box.bans, "marginTop", top);
      }
      Spread.bans = bansSpread(time, hud);
      // Night Desk's centre plate widens by (size - 30) / 2 px a side (live 2026-10-23: a 44 px logo covered
      // "COMMUNITY CUP" on the 192 px plate), so the organiser keeps 154 px between the tabs at every size;
      // the name then shrinks (15, 13, 11 px) before its ellipsis.
      const desk = state.style === "desk";
      const plate = desk ? MID_WIDTH.desk + 2 * plateGrowOf() : MID_WIDTH[state.style];
      const midLeft = (time.x + time.w / 2 - hud.x) / hud.s - plate / 2;
      setStyle(UI.mid, "marginLeft", px(midLeft));
      setStyle(UI.mid, "width", desk ? px(plate) : null);
      Desk.plate = plate;
      fitOrg(desk ? plate - 2 * logoHalf() - 2 * ORG_PAD : plate - 2 * SCORE_W - 2 * ORG_PAD);
      // Night Desk arch (d15 A, sized by state.logo, design 16): the tabs under the plate and the logos
      // over it, on its edges; #OHArch and #OHRings start one tab half left of the plate.
      Desk.midLeft = midLeft;
      const half = layoutArch();
      for (const panel of [UI.arch, UI.rings]) setStyle(panel, "marginLeft", px(midLeft - half));
    } else {
      logOnce("clock", "no #GameTime in the top bar; the stage, clock bans, graph and centre stay hidden");
      Desk.midLeft = null;
      Graph.held = false;
      Spread.bans = 0;
    }
    placeSpread(true);
    placeBand(hud);
  }

  // Night Desk arch geometry for state.logo (design 16), in px inside #OHArch / #OHRings, whose left edge
  // is one tab half (half) left of the plate: plate edges at half and half + 192. Returns half.
  // Tabs: a 2*half box (circle: 50% radius; square: 4 px corners) clipped to its outer half (+1 px);
  // the plate's side borders run only under the tabs; logos centred on the edges at the band's y 1 + half.
  function layoutArch() {
    const size = state.logo.size;
    const square = state.logo.shape === "square";
    const half = logoTabHalf(size);
    const tab = 2 * half;
    const plate = Desk.plate;
    const a = UI.archParts;
    for (const panel of [UI.arch, UI.rings]) setStyle(panel, "width", px(plate + tab));
    for (const side of SIDES) {
      setStyle(a.clip[side], "width", px(half + 1));
      setStyle(a.clip[side], "height", px(tab));
      setStyle(a.curve[side], "width", px(tab));
      setStyle(a.curve[side], "height", px(tab));
      setStyle(a.curve[side], "borderRadius", square ? "4px" : "50%");
      setStyle(a.edge[side], "marginTop", px(1 + tab));
      setStyle(a.edge[side], "height", px(Math.max(0, BAND.desk - 1 - tab)));
      const logo = UI.desk[side].slot.logo;
      setStyle(logo, "width", px(size));
      setStyle(logo, "height", px(size));
      setStyle(logo, "marginTop", px(1 + half - size / 2));
      setStyle(logo, "borderRadius", square ? "3px" : "50%");
      sizeDeskImage(UI.desk[side].slot.image);
      setStyle(UI.desk[side].mono, "fontSize", px(Math.round(9 * size / LOGO_BASE)));
    }
    setStyle(a.clip.Right, "marginLeft", px(plate + half - 1));
    setStyle(a.curve.Right, "marginLeft", px(1 - half));
    setStyle(a.edge.Left, "marginLeft", px(half));
    setStyle(a.edge.Right, "marginLeft", px(plate + half - 1));
    setStyle(UI.desk.Left.slot.logo, "marginLeft", px(half - size / 2));
    setStyle(UI.desk.Right.slot.logo, "marginLeft", px(plate + half - size / 2));
    return half;
  }
  // A team image fills its logo inside the 1 px ring, clipped to the logo's shape.
  function sizeDeskImage(image) {
    if (!image) return;
    setStyle(image, "width", px(state.logo.size - 2));
    setStyle(image, "height", px(state.logo.size - 2));
    setStyle(image, "borderRadius", state.logo.shape === "square" ? "2px" : "50%");
  }

  // Past LOGO_BASE px, Night Desk spreads the stock teams outward by size - LOGO_BASE each: #TeamsContainer
  // (the teams align to its left and right edges) gets that much wider on both sides. Its stock width is
  // measured before the first write; the plates, names and team blocks follow the teams' rectangles.
  // Past LOGO_BASE px the logo reaches the player-names row, so each team moves out by the plate's growth
  // plus size - 30 more (live 2026-10-23: when the plate took the whole spread, the 50 px logos covered
  // the innermost player names): 1.5 x (size - 30) px a side; at 50 px the innermost name box ends at
  // the tab's outer edge.
  // Hidden logos (state.logo.show false) grow nothing and leave no tab.
  function plateGrowOf() {
    return state.style === "desk" && state.logo.show ? Math.max(0, state.logo.size - LOGO_BASE) / 2 : 0;
  }
  const logoHalf = () => state.logo.show ? logoTabHalf(state.logo.size) : 0;
  function spreadOf() {
    return state.style === "desk" ? 3 * plateGrowOf() : Spread.bans;
  }
  // Base Game+ Names: the clock bans sit between the clock box and each team's innermost card (live
  // 2026-10-23: at 28 and 32 px they covered the innermost portraits). The stock teams spread outward by
  // what the tighter side lacks, from the stock gaps measured while nothing was spread (placeNames), so
  // the spread never feeds back on itself. The gaps belong to one layout (HUD width, team sides, card
  // counts); when it changes they are measured again unspread (one tick at the stock width).
  const spreadKey = (hud) => {
    let amber = 0;
    for (const card of UI.cards) if (card.teamKey === "amber") amber++;
    return `${hud.w}|${hud.s}|${Teams.amber.side}|${Teams.sapphire.side}|${amber}|${UI.cards.length - amber}`;
  };
  function bansSpread(time, hud) {
    const stock = Spread.stock;
    if (state.style !== "names" || !stock || stock.key !== spreadKey(hud)) return 0;
    let lack = 0;
    for (const key of ["amber", "sapphire"]) {
      const span = stock[key];
      const side = Teams[key].side;
      const count = S.shownBans(state, key).filter((id) => id > 0).length;
      if (!span || !count || !side) continue;
      const gap = side === "Left" ? time.x - (span.x + span.n * span.w) : span.x - (time.x + time.w);
      lack = Math.max(lack, CLOCK_PAD + 6 + count * BAN_STEP + BAN_CLEAR - gap / hud.s);
    }
    return Math.max(0, Math.ceil(lack));
  }
  // The organiser name or logo in the centre fits `room` px (Night Desk's plate between the tabs, or the
  // Names tab between the score digits). The name steps down 2 px per tick from 15 px to 11 px while
  // wider than the room (its width is the text's: width fit-children), then the max-width ellipsis.
  function fitOrg(room) {
    const roomPx = Math.max(0, Math.floor(room));
    const word = (writes.get(UI.orgName) || {}).text || "";
    if (Org.room !== roomPx || Org.word !== word) {
      Org.room = roomPx;
      Org.word = word;
      Org.font = ORG_FONT[0];
    } else if (valid(UI.orgName)) {
      const scale = Number(UI.orgName.actualuiscale_x) || 1;
      const width = Number(UI.orgName.actuallayoutwidth) / scale;
      const next = ORG_FONT[ORG_FONT.indexOf(Org.font) + 1];
      if (width > roomPx + 0.5 && next) Org.font = next;
    }
    setStyle(UI.orgName, "maxWidth", px(roomPx));
    setStyle(UI.orgName, "fontSize", px(Org.font));
    setStyle(UI.org.logo, "width", px(Math.min(ORG_LOGO_MAX, roomPx)));
  }

  function placeSpread(on) {
    const box = UI.topBar ? stockPanel("teams", UI.topBar, "TeamsContainer") : null;
    const spread = on ? spreadOf() : 0;
    if (!valid(box)) return;
    if (!spread) {
      setStyle(box, "width", null);
      Spread.base = null;
      Spread.cur = 0;
      return;
    }
    if (Spread.base === null) {
      const scale = Number(box.actualuiscale_x);
      const width = Number(box.actuallayoutwidth);
      if (!(scale > 0) || !(width > 0)) return;
      Spread.base = Math.round(width / scale);
    }
    setStyle(box, "width", px(Spread.base + 2 * spread));
    Spread.cur = spread;
  }

  // Base Game+ Names plate (design 17), in band px: at the screen's top edge, joined to its team's names
  // strip with no gap, as wide as the free space between the screen edge (less EDGE) and the stock team
  // allows (PLATE_MIN to PLATE_MAX). Narrow ends drop the caption, then shrink the name, then the logo.
  function placePlate(side, teamRect, hud) {
    const slot = UI.sides[side];
    if (!slot) return;
    const free = (side === "Left" ? teamRect.x - hud.x : hud.x + hud.w - (teamRect.x + teamRect.w)) / hud.s - EDGE;
    const width = Math.max(PLATE_MIN, Math.min(PLATE_MAX, Math.floor(free)));
    const shown = free >= PLATE_MIN;
    setStyle(slot.team, "width", px(width));
    setClass(slot.team, "OHNoCap", width < PLATE_CAPTION);
    setClass(slot.team, "OHCompact", width < PLATE_COMPACT);
    setClass(slot.team, "OHNarrow", width < PLATE_NARROW);
    setClass(slot.team, "OHPlateGone", !shown);
    const inner = side === "Left" ? (teamRect.x - hud.x) / hud.s : (teamRect.x + teamRect.w - hud.x) / hud.s;
    setStyle(slot.team, "marginLeft", px(side === "Left" ? inner - width : inner));
    // The join fades the plate's colour into the strip's first JOIN_W px (over the strip, under the names).
    setStyle(slot.join, "marginLeft", px(side === "Left" ? inner : inner - JOIN_W));
    setClass(slot.join, "OHJoinShown", shown);
    layoutPlateLogo(slot, side);
  }
  // The plate logo takes the team logo shape and size (24-50 px, LOGO_LIMITS); the plate's height follows
  // it both ways (logo + 13 px: 37 px at 24, 43 px at the default 30, 63 px at 50; user 2026-10-23), and a
  // circle logo curves the plate's inner bottom corner by the height it hangs below the strip (inline: one
  // radius per corner, top-left, top-right, bottom-right, bottom-left).
  // Hidden logos (state.logo.show false): no logo, a default-height plate with square corners.
  function layoutPlateLogo(slot, side) {
    const size = state.logo.show ? state.logo.size : LOGO_BASE;
    const square = !state.logo.show || state.logo.shape === "square";
    const height = size + PLATE_PAD;
    const curve = square ? 0 : height - BAND.names;
    setStyle(slot.team, "height", px(height));
    setStyle(slot.plate, "borderRadius", side === "Left" ? `0px 0px ${curve}px 0px` : `0px 0px 0px ${curve}px`);
    setStyle(slot.slot.logo, "width", px(size));
    setStyle(slot.slot.logo, "height", px(size));
    setStyle(slot.slot.logo, "borderRadius", square ? "3px" : "50%");
    setStyle(slot.slot.image, "borderRadius", square ? "3px" : "50%");
    setStyle(slot.mono, "fontSize", px(Math.round(10 * size / 30)));
  }

  // Band pieces in band px (the band starts at the HUD's top-left corner and uses the HUD's scale).
  function placeBand(hud) {
    const s = hud.s;
    const bandWidth = hud.w / s;
    // Full-width lacquer, as in the mockup (docs/research/designs/d12-night-desk.html); Night Desk's corners take the
    // place of the stock corner icons (voice, spectator count), which the band covers.
    setStyle(UI.bandBack, "marginLeft", "0px");
    setStyle(UI.bandBack, "width", px(bandWidth));
    const edges = {};
    for (const side of SIDES) {
      const r = Teams[teamOn(side)].rect;
      const strip = UI.strips[side];
      const desk = UI.desk[side];
      // Hidden by class while the team panel is missing: a cleared inline collapse never shows a panel
      // again (ENGINE.md).
      setClass(strip, "OHGone", !r);
      setClass(desk.team, "OHGone", !r);
      if (!r) continue;
      const x = (r.x - hud.x) / s;
      const w = r.w / s;
      setStyle(strip, "marginLeft", px(x));
      setStyle(strip, "width", px(w));
      // Night Desk team block over the stock team: logo ring at the inner end beside the centre, name next
      // to it above the player names, bans at the outer end (user sketch 2026-10-22).
      setStyle(desk.team, "marginLeft", px(x));
      setStyle(desk.team, "width", px(w));
      // The name ends state.logo.gap px from the logo's tab (design 16), however far the teams spread.
      const half = logoHalf();
      const inset = Desk.midLeft === null ? DESK_NAME : side === "Left"
        ? x + w - (Desk.midLeft - half - state.logo.gap)
        : Desk.midLeft + Desk.plate + half + state.logo.gap - x;
      const nameInset = Math.max(0, Math.round(inset));
      setStyle(desk.name, side === "Left" ? "marginRight" : "marginLeft", px(nameInset));
      const deskBans = DESK_BANS + (state.banCount > 2 ? (state.banCount - 2) * DESK_BAN_STEP : 0);
      setStyle(desk.name, "maxWidth", px(Math.max(0, w - nameInset - deskBans)));
      edges[side] = side === "Left" ? x - GAP : x + w + GAP;
    }
    // Corners: to the team blocks. The left one starts after the stock mute icon, which draws over the
    // band (live 2026-10-22); the right one runs to the screen edge (the spectator count sits under it).
    const leftWidth = (edges.Left === undefined ? bandWidth / 2 : edges.Left) - EDGE;
    const rightStart = edges.Right === undefined ? bandWidth / 2 : edges.Right;
    const rightWidth = bandWidth - rightStart;
    setStyle(UI.corners.Left, "marginLeft", px(EDGE));
    setStyle(UI.corners.Left, "width", px(Math.max(0, leftWidth)));
    setClass(UI.corners.Left, "OHTooNarrow", leftWidth < CORNER_MIN);
    setStyle(UI.corners.Right, "marginLeft", px(rightStart));
    setStyle(UI.corners.Right, "width", px(Math.max(0, rightWidth)));
    setClass(UI.corners.Right, "OHTooNarrow", rightWidth < CORNER_MIN);
    // The left corner has no left padding (it starts after the mute icon), the right one has both.
    for (const [label, width] of [[UI.cornerText.event, leftWidth - CORNER_PAD], [UI.cornerText.stage, leftWidth - CORNER_PAD],
      [UI.cornerText.game, rightWidth - 2 * CORNER_PAD], [UI.cornerText.first, rightWidth - 2 * CORNER_PAD]]) {
      setStyle(label, "maxWidth", px(Math.max(0, width)));
    }
    // Dividers just outside the team blocks, hidden with their corner.
    setStyle(UI.dividers.Left, "marginLeft", px(leftWidth + EDGE - 6));
    setClass(UI.dividers.Left, "OHTooNarrow", leftWidth < CORNER_MIN);
    setStyle(UI.dividers.Right, "marginLeft", px(rightStart + 5));
    setClass(UI.dividers.Right, "OHTooNarrow", rightWidth < CORNER_MIN);
    setStyle(UI.info.root, "marginLeft", px(INFO_LEFT));
    placeNames(hud);
  }

  // One name per card, centred on it. The stock cards are equal (playerDetailsWidth, margin 0) and flow
  // from the left of #PlayersContainer, which is as wide as the team panel and wider than the cards
  // (live 2026-10-23: dividing the panel evenly drifted the names off their cards). So each team's first
  // card is measured (one read per team per tick) and card k is centred at first.x + (k + 0.5) * first.w;
  // without a measurable card the team panel is divided evenly.
  function placeNames(hud) {
    const counts = { amber: 0, sapphire: 0 };
    const first = { amber: null, sapphire: null };
    for (const card of UI.cards) {
      if (!counts[card.teamKey]++) first[card.teamKey] = rect(card.panel);
    }
    // Each team's card span, unspread: the stock gaps for the clock bans (bansSpread).
    if (!Spread.shown) {
      const span = (key) => first[key] ? { x: first[key].x, w: first[key].w, n: counts[key] } : null;
      Spread.stock = { key: spreadKey(hud), amber: span("amber"), sapphire: span("sapphire") };
    }
    const seen = { amber: 0, sapphire: 0 };
    UI.cards.forEach((card, index) => {
      const label = UI.who[index];
      const team = Teams[card.teamKey].rect;
      const lead = first[card.teamKey];
      const order = seen[card.teamKey]++;
      if (!label) return;
      setClass(label, "OHGone", !lead && !team);
      if (!lead && !team) return;
      const centre = lead ? (lead.x - hud.x + (order + 0.5) * lead.w) / hud.s
        : (team.x - hud.x + (order + 0.5) * team.w / counts[card.teamKey]) / hud.s;
      setStyle(label, "marginLeft", px(centre - WHO_WIDTH / 2));
    });
  }

  // ------------------------------------------------------------------ cards: names and status column

  // A card's player name label, or null (logged once: another top-bar mod may have renamed it).
  function nameLabel(panel) {
    const label = panel.FindChildrenWithClassTraverse("AlwaysPlayerName")[0] ||
      panel.FindChildrenWithClassTraverse("PlayerName")[0] || null;
    if (!label) logOnce("card", "a top-bar card has no player name label; it gets no name in the band");
    return label;
  }

  // The card registry: the host's list of top-bar cards (`{ panel, teamKey, label, debuffs, urn, ult }`), shared
  // with the status column ($.OHHost.cards()). The array is replaced only when its membership changes,
  // and cardsVersion moves whenever the array or a shared field (a re-found label) changes, so readers
  // may cache any field until the version moves (m1 audit R1, m2 review).
  let cardsVersion = 0;
  function ensureCards() {
    const cards = [];
    let changed = false;
    for (const [teamKey, teamId] of TEAM_PANELS) {
      const players = findPlayers(teamId);
      if (!players) continue;
      for (const panel of players.Children()) {
        if (panel.paneltype !== "CitadelHudTopBarPlayer") continue;
        // A known card (its panel just came from Children(), so it is live) keeps its object while its
        // column (the host's own child, deleted with a rebuilt card) lives; a missing name label is
        // looked for again (another top-bar mod may rename it: the column and notices still work).
        const known = UI.cards.find((card) => card.panel === panel);
        if (known && valid(known.debuffs)) {
          if (!valid(known.label)) {
            const label = nameLabel(panel);
            if (label !== known.label) changed = true;
            known.label = label;
          }
          if (!known.ult) known.ult = ultFor(panel, known.debuffs);
          if (!valid(known.urn)) known.urn = urnHost(panel);
          cards.push(known);
          continue;
        }
        let debuffs = panel.FindChild("OHDebuffsHost");
        if (!valid(debuffs)) debuffs = inject(panel, "OHDebuffsHost", LAYOUT.debuffs);
        if (!valid(debuffs)) continue;
        cards.push({ panel: panel, teamKey: teamKey, label: nameLabel(panel), debuffs: debuffs, urn: urnHost(panel), who: null, ult: ultFor(panel, debuffs) });
      }
    }
    if (cards.length !== UI.cards.length || cards.some((card, index) => UI.cards[index] !== card)) {
      // A card that moved to another slot rewrites its name label.
      for (const card of cards) card.who = null;
      for (let i = cards.length; i < WHO_SLOTS; i++) setClass(UI.who[i], "OHShown", false);
      UI.cards = cards;
      changed = true;
    }
    if (changed) cardsVersion++;
  }

  // The urn mark's host beside the card's ult icon (urn.xml). A layout reload finds its old host: no urn
  // icon is left from the previous run. Without it the card still works, only without the mark.
  function urnHost(panel) {
    let host = panel.FindChild("OHUrnHost");
    if (valid(host)) {
      const icon = host.FindChild("OHUrn");
      if (icon && icon.BHasClass("OHUrnHeld")) icon.RemoveClass("OHUrnHeld");
      return host;
    }
    host = inject(panel, "OHUrnHost", LAYOUT.urn);
    return valid(host) ? host : null;
  }

  const cardName = (card) => {
    const text = valid(card.label) ? card.label.text : "";
    return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  };

  // ------------------------------------------------------------------ cards: ultimate cooldown

  // DLF's counter (dlf_ult_cooldown.js) without overriding the stock card (user 2026-10-23: "we forgot to
  // add the ultimate timer"). The game sets the ult_cooldown dialog variable on each card's
  // #UltimateStatusBG, and a binding only sees variables on itself or an ancestor, so a hidden Label of
  // ours bound to {i:ult_cooldown} (#OHUltSource: no size, no opacity, never collapsed) lives inside it,
  // and the column's first row (#OHUltTime, under the stock icon) shows the seconds. The value moves once
  // a second: read at 2 Hz while spectating, written only on change; 0 (ready), unbound or anything that
  // is not 1-4 digits hides the number. ult is null when the card has no #UltimateStatusBG (another
  // top-bar mod) or a read failed; the 1 s tick looks again.
  const ULT_TICK_SEC = 0.5;
  const ULT_BIND = "{i:ult_cooldown}";
  const Ult = { running: false, gen: 0 };
  function ultFor(panel, column) {
    const shown = column.FindChild("OHUltTime");
    const bg = panel.FindChildTraverse("UltimateStatusBG");
    if (!shown || !bg) {
      logOnce("ult", "a top-bar card has no ultimate panel; it gets no ultimate cooldown");
      return null;
    }
    let source = bg.FindChild("OHUltSource");
    if (!source) {
      source = $.CreatePanel("Label", bg, "OHUltSource", { text: ULT_BIND, hittest: "false" });
      for (const [key, value] of [["width", "0px"], ["height", "0px"], ["opacity", "0"]]) setStyle(source, key, value);
    }
    return { source: source, shown: shown, text: null, counting: false };
  }
  function ultTick(gen) {
    if (stopped || gen !== Ult.gen) return;
    if (!watchingNow) {
      Ult.running = false;
      return;
    }
    for (const card of UI.cards) {
      const ult = card.ult;
      if (!ult) continue;
      try {
        const text = ult.source.text;
        if (text === ult.text) continue;
        ult.text = text;
        const seconds = typeof text === "string" && /^\d{1,4}$/.test(text) ? Number(text) : 0;
        if (seconds > 0) setText(ult.shown, String(seconds));
        setClass(ult.shown, "OHCounting", seconds > 0);
        ult.counting = seconds > 0;
      } catch (e) {
        card.ult = null;
      }
    }
    $.Schedule(ULT_TICK_SEC, () => ultTick(gen));
  }
  function startUlt() {
    if (Ult.running) return;
    Ult.running = true;
    const gen = ++Ult.gen;
    ultTick(gen);
  }

  // The band shows each card's alias, else its in-game name; a name two cards share keeps the
  // in-game name on both. The same aliases (unique names only) go to the world healthbars (through the
  // status column's OH_DEBUFF_CONFIG) and the far-away hero markers: Aliases.map, in-game name -> alias.
  // Where an alias comes from (aliases v2, plan phase 3): state.players by the card's account when the
  // join below knows it, else a pending alias (typed before the account was known, by name), else a v1
  // legacy alias by name. Nothing is re-keyed silently: binding is the editor's chip or a pending alias
  // within its own map load (reconcileAliases).
  const Aliases = { map: {}, upper: new Map(), sig: "{}", count: 0 };
  const NO_ALIASES = Object.freeze({});
  // The account join: which Steam account sits on which card. cardAccount: card index -> account;
  // accountCard: account -> card index; byName: unique in-game name -> account; side: lower-case unique name ->
  // team key; key: what the join was computed from.
  const Join = { key: "", sig: "", names: [], cardAccount: new Map(), accountCard: new Map(), byName: new Map(), side: new Map() };
  // Accounts read from the far-away markers (CitadelUserName#PlayerName.accountid, live 2026-10-25): list of
  // { account, side, persona }; sig changes when it does.
  const Accts = { list: [], sig: "", known: 0, nextAt: 0 };
  const ACCOUNT_SCAN_MS = 1000;
  const lower = (text) => String(text).toLowerCase();
  function resetIdentity() {
    Accts.list = [];
    Accts.sig = "";
    Accts.known = 0;
    Accts.nextAt = 0;
    Markers.entries = new Map();
    Join.key = "";
    Join.sig = "";
  }
  // A card's account: by the card name against the marker labels (unique on both ends within the side), then by
  // elimination (one card and one account left in the side). A duplicate name, a persona that matches no
  // card and a bot (account 0, never listed) join nothing; two cards and two accounts left is no guess.
  function computeJoin(names) {
    Join.names = names;
    Join.cardAccount = new Map();
    Join.accountCard = new Map();
    Join.byName = new Map();
    Join.side = new Map();
    for (const team of S.TEAMS) {
      const cards = [];
      UI.cards.forEach((card, index) => { if (card.teamKey === team) cards.push(index); });
      const accounts = Accts.list.filter((entry) => entry.side === team);
      const used = new Set();
      for (const index of cards) {
        const name = lower(names[index]);
        if (!name || cards.filter((other) => lower(names[other]) === name).length !== 1) continue;
        const hits = accounts.filter((entry) => lower(entry.persona) === name);
        if (hits.length === 1 && !used.has(hits[0].account)) {
          Join.cardAccount.set(index, hits[0].account);
          used.add(hits[0].account);
        }
      }
      const cardsLeft = cards.filter((index) => !Join.cardAccount.has(index));
      const accountsLeft = accounts.filter((entry) => !used.has(entry.account));
      if (cardsLeft.length === 1 && accountsLeft.length === 1) Join.cardAccount.set(cardsLeft[0], accountsLeft[0].account);
    }
    Join.cardAccount.forEach((account, index) => Join.accountCard.set(account, index));
    // Counts only (ids and names are never logged); one line per change of the join.
    $.Msg(`${TAG} accounts: ${Accts.list.length} read from markers, ${Join.cardAccount.size} of ${UI.cards.length} cards joined`);
    names.forEach((name, index) => {
      if (!name || names.indexOf(name) !== names.lastIndexOf(name)) return;
      Join.side.set(lower(name), UI.cards[index].teamKey);
      if (Join.cardAccount.has(index)) Join.byName.set(name, Join.cardAccount.get(index));
    });
  }
  function renderNames() {
    const names = UI.cards.map(cardName);
    const key = `${names.join("\n")}|${UI.cards.map((card) => card.teamKey.charAt(0)).join("")}|${Accts.sig}`;
    if (key !== Join.key) {
      Join.key = key;
      Join.sig = Accts.sig;
      computeJoin(names);
    }
    const map = {};
    UI.cards.forEach((card, index) => {
      const name = names[index];
      const unique = name && names.indexOf(name) === names.lastIndexOf(name);
      const account = Join.cardAccount.get(index);
      const player = account ? state.players[account] : undefined;
      const alias = !unique ? "" : player ? player.a : state.pending[name] || state.legacy[name] || "";
      if (alias) map[name] = alias;
      const label = UI.who[index];
      if (!label) return;
      const shown = alias || name;
      if (card.who === shown) return;
      setText(label, shown);
      setClass(label, "OHShown", !!shown);
      card.who = shown;
    });
    const sig = JSON.stringify(map);
    if (sig !== Aliases.sig) {
      Aliases.map = map;
      Aliases.upper = new Map(Object.keys(map).map((name) => [name.toUpperCase(), map[name]]));
      Aliases.sig = sig;
      Aliases.count = Object.keys(map).length;
    }
  }
  // The two state writes the join allows (aliases never move to an account any other way except the
  // editor's own edit and chip): a pending alias binds to its card's account when that account arrived in
  // the map load the alias was typed in; a player's last-seen name follows the card.
  function reconcileAliases() {
    let next = null;
    UI.cards.forEach((card, index) => {
      const name = Join.names[index];
      const account = Join.cardAccount.get(index);
      if (!name || !account || Join.byName.get(name) !== account) return;
      const player = state.players[account];
      if (player) {
        if (player.n !== name) {
          next = next || S.clone(state);
          next.players[account].n = name;
        }
        return;
      }
      const alias = state.pending[name];
      if (!alias || PendingGen.get(name) !== mapGen) return;
      const target = next || state;
      if (Object.keys(target.players).length >= S.MAX_ALIASES) return;
      next = next || S.clone(state);
      next.players[account] = { a: alias, n: name };
      delete next.pending[name];
    });
    if (next) setState(next);
  }

  // Far-away hero markers (stock hud_unit_indicators_v2.xml: CitadelHudUnitIndicatorsV2#unit_indicators_v2,
  // one PlayerEntry per player with its name in CitadelUserName#PlayerName's Label, the hero image and
  // the distance). While spectating with aliases, a marker's name Label shows the alias: matched through its
  // account when the join knows it, else by the name it shows. The hero image gives nothing (live
  // 2026-10-25: CitadelHeroImage exposes no hero id to JS). The marker's account and side class (team_1
  // Amber, team_2 Sapphire) are read while fewer than the cards minus one have an account, at most once a
  // second, each entry until it has one (an entry goes from 0 to its account once, when the marker is first
  // set; the followed player can stay 0). The name the engine wrote is kept (real) and written back when the
  // alias goes or spectating ends; a name the engine writes again is taken as the new real name, and the
  // alias goes back on. Nothing is read while there are no aliases, none shows and the accounts are known.
  // Stock styling stays (the stock Label).
  const Markers = { root: null, retryAt: 0, entries: new Map(), replaced: 0 };
  const MARKER_RESOLVE_MS = 5000; // a marker's alias is looked up again this often
  function markersRoot(now) {
    if (Markers.root && valid(Markers.root)) return Markers.root;
    Markers.entries = new Map();
    if (now < Markers.retryAt) return null;
    const found = valid(UI.hud) ? UI.hud.FindChildTraverse("unit_indicators_v2") : null;
    Markers.root = found || null;
    if (!found) Markers.retryAt = now + 10000;
    return Markers.root;
  }
  // A marker's alias: its account's card decides when the join knows the account; otherwise the name it
  // shows (a name some card shows, and for a marker of a known side only a card of that side).
  function markerAlias(info) {
    if (info.account && Join.accountCard.has(info.account)) return Aliases.map[Join.names[Join.accountCard.get(info.account)]] || "";
    if (info.side && Join.side.get(lower(info.real)) !== info.side) return "";
    return Aliases.map[info.real] || Aliases.upper.get(info.real.toUpperCase()) || "";
  }
  const markerSide = (entry) => (entry.BHasClass("team_1") ? "amber" : entry.BHasClass("team_2") ? "sapphire" : "");
  function renderMarkers(now) {
    const scan = Accts.known < Math.max(1, UI.cards.length - 1) && now >= Accts.nextAt;
    if (!Aliases.count && !Markers.replaced && !scan) return;
    const root = markersRoot(now);
    if (!root) return;
    if (scan) Accts.nextAt = now + ACCOUNT_SCAN_MS;
    const seen = new Map();
    let replaced = 0;
    for (const entry of root.Children()) {
      let info = Markers.entries.get(entry);
      if (info === undefined) {
        info = null;
        if (entry.BHasClass("PlayerEntry")) {
          const holder = entry.FindChildTraverse("PlayerName");
          const label = holder ? holder.Children()[0] : null;
          if (!label) continue; // the native name Label is not made yet: look again next tick
          info = { label: label, holder: holder, account: "", side: "", real: "", shown: null, alias: "", sig: "", at: 0 };
        }
      }
      seen.set(entry, info);
      if (!info) continue;
      const text = info.label.text;
      if (text !== info.shown) {
        info.real = typeof text === "string" ? text : "";
        info.shown = info.real;
        info.sig = "";
      }
      if (scan && !info.account) {
        const raw = String(info.holder.accountid);
        if (S.isAccount(raw)) {
          info.account = raw;
          info.side = markerSide(entry);
        }
      } else if (info.account && !info.side) {
        info.side = markerSide(entry);
      }
      if (info.sig !== Aliases.sig || now - info.at >= MARKER_RESOLVE_MS) {
        info.alias = Aliases.count ? markerAlias(info) : "";
        info.sig = Aliases.sig;
        info.at = now;
      }
      const want = info.alias || info.real;
      if (want !== info.shown) {
        info.label.text = want;
        info.shown = want;
      }
      if (info.shown !== info.real) replaced++;
    }
    Markers.entries = seen;
    Markers.replaced = replaced;
    if (scan || Accts.known) collectAccounts();
  }
  // The accounts the markers carry (one per entry; a repeat is ignored), as { account, side, persona }.
  function collectAccounts() {
    const list = [];
    const have = new Set();
    for (const info of Markers.entries.values()) {
      if (!info || !info.account || !info.side || have.has(info.account)) continue;
      have.add(info.account);
      list.push({ account: info.account, side: info.side, persona: info.real });
    }
    Accts.list = list;
    Accts.known = have.size;
    Accts.sig = list.map((entry) => `${entry.account}:${entry.side}:${entry.persona}`).sort().join("|");
  }
  // Spectating ended: every marker shows the name the engine gave it.
  function restoreMarkers() {
    for (const info of Markers.entries.values()) {
      if (info && info.shown !== info.real && valid(info.label)) info.label.text = info.real;
      if (info) info.shown = info.real;
    }
    Markers.replaced = 0;
  }

  // Kill feed names (user 2026-10-23): a stock kill row (CitadelHudInfoFeed) shows the killer and victim
  // through Label.killerInfo / Label.victimInfo bound to {s:killer_name} / {s:victim_name}. With an alias
  // the label gets the alias (which unbinds it) and a hidden Label of ours, bound to the same variable,
  // keeps reading the in-game name, so a row the engine reuses shows its new names; without one the label
  // is bound again. Names resolve as the markers' do (markerAlias).
  // Rows live a few seconds, so while spectating with aliases a FEED_NAMES_S watch reads the row count
  // and passes over the rows when it moves; the 1 s tick passes over them too (reused rows).
  const FEED_NAMES_S = 0.25;
  const FEED_LABELS = [["killerInfo", "{s:killer_name}"], ["victimInfo", "{s:victim_name}"]];
  const FeedNames = { rows: new Map(), replaced: 0, count: -1, watching: false, gen: 0 };
  const boundText = (label, bind) => {
    const text = label.text;
    return typeof text === "string" && text !== bind ? text : "";
  };
  // The row's two names, or null for other rows (team events, bans) and rows not built yet.
  function feedRowNames(row) {
    const names = [];
    for (const [cls, bind] of FEED_LABELS) {
      const label = row.FindChildrenWithClassTraverse(cls)[0];
      if (!label) return null;
      names.push({ label: label, bind: bind, real: "", hidden: null, alias: "", sig: "", shown: "" });
    }
    return names;
  }
  function renderFeedName(row, name) {
    const real = boundText(name.hidden || name.label, name.bind);
    if (real !== name.real) {
      name.real = real;
      name.sig = "";
    }
    if (name.sig !== Aliases.sig) {
      name.alias = Aliases.count && real ? markerAlias(name) : "";
      name.sig = Aliases.sig;
    }
    if (name.alias) {
      if (!name.hidden) {
        name.hidden = $.CreatePanel("Label", row, "", { text: name.bind, hittest: "false" });
        for (const [key, value] of [["width", "0px"], ["height", "0px"], ["opacity", "0"]]) setStyle(name.hidden, key, value);
      }
      if (name.shown !== name.alias) {
        name.label.text = name.alias;
        name.shown = name.alias;
      }
      return true;
    }
    if (name.shown) {
      name.label.text = name.bind;
      name.shown = "";
    }
    return false;
  }
  function renderFeedNames() {
    if (!Aliases.count && !FeedNames.replaced) return;
    const feed = stockPanel("eventFeed", UI.hud, "EventFeed");
    if (!feed) return;
    const rows = feed.Children();
    const seen = new Map();
    let replaced = 0;
    for (const row of rows) {
      let names = FeedNames.rows.get(row);
      if (!names) names = feedRowNames(row);
      if (!names) continue;
      seen.set(row, names);
      for (const name of names) if (renderFeedName(row, name)) replaced++;
    }
    FeedNames.rows = seen;
    FeedNames.count = rows.length;
    FeedNames.replaced = replaced;
    if (Aliases.count && !FeedNames.watching) {
      FeedNames.watching = true;
      const gen = ++FeedNames.gen;
      $.Schedule(FEED_NAMES_S, () => watchFeedNames(gen));
    }
  }
  function watchFeedNames(gen) {
    if (stopped || gen !== FeedNames.gen || !watchingNow || !Aliases.count) {
      if (gen === FeedNames.gen) FeedNames.watching = false;
      return;
    }
    // No validity call at this rate: the tick re-finds a rebuilt feed; a deleted panel throws here.
    const feed = UI.stock.eventFeed;
    try {
      if (feed && feed.GetChildCount() !== FeedNames.count) renderFeedNames();
    } catch (e) {
      UI.stock.eventFeed = null;
    }
    $.Schedule(FEED_NAMES_S, () => watchFeedNames(gen));
  }
  // Spectating ended: every kill row shows the in-game names, bound again.
  function restoreFeedNames() {
    for (const names of FeedNames.rows.values()) {
      for (const name of names) {
        if (name.shown && valid(name.label)) name.label.text = name.bind;
        name.shown = "";
        name.sig = "";
      }
    }
    FeedNames.replaced = 0;
    FeedNames.gen++;
    FeedNames.watching = false;
  }

  // ------------------------------------------------------------------ cards: urn carrier

  // The urn carrier's card shows the stock minimap urn beside the ult icon (#OHUrn in urn.xml, class
  // OHUrnHeld; user 2026-10-26, ported from DLF's dlf_urn.js). Sources (client.dll 6819, dlf/ENGINE.md):
  // - the kill feed: a pickup row gets .IdolPickedUp with the picker as its killer (Label.killerInfo bound
  //   to {s:killer_name}); .IdolReturned and .IdolExpired rows end the carry. Rows live a few seconds and
  //   the engine reuses them, so a row counts again when its event or name changes. The name is the bound
  //   one (an alias in the label is ours: the kill feed names keep the real name in a hidden label); the
  //   card is the one card showing that name (the hero image carries no id to JS), none when two do;
  // - the minimap: each player marker carries .PlayerIsHoldingIdol while its hero holds the urn, with no
  //   name. Once seen, the carry ends when no marker has it (dropped or delivered), and a pickup it never
  //   confirms within URN_GRACE_MS (an old row read late) goes. Read only while someone carries the urn.
  // A dead carrier loses the icon at once. Read on the 1 s tick while spectating; classes change only
  // when the carrier does.
  const URN_EVENTS = ["IdolPickedUp", "IdolReturned", "IdolExpired"];
  const URN_GRACE_MS = 2000;
  const Urn = { rows: new Map(), card: null, shown: null, pickedAt: 0, held: false, minimapWorks: false };
  const urnIcon = (card) => (card && valid(card.urn) ? card.urn.FindChild("OHUrn") : null);
  function urnPicker(row, info) {
    const names = FeedNames.rows.get(row);
    if (names && names[0]) return boundText(names[0].hidden || names[0].label, names[0].bind);
    return valid(info.label) ? boundText(info.label, "{s:killer_name}") : "";
  }
  function urnCard(name) {
    const upper = name.replace(/\s+/g, " ").trim().toUpperCase();
    if (!upper) return null;
    const named = UI.cards.filter((card) => cardName(card).toUpperCase() === upper);
    return named.length === 1 ? named[0] : null;
  }
  function readUrnFeed(now) {
    const feed = stockPanel("eventFeed", UI.hud, "EventFeed");
    if (!feed) return;
    const seen = new Set();
    for (const row of feed.Children()) {
      let event = "";
      for (const cls of URN_EVENTS) if (row.BHasClass(cls)) { event = cls; break; }
      if (!event) continue;
      seen.add(row);
      let info = Urn.rows.get(row);
      if (!info) {
        info = { sig: "", label: row.FindChildrenWithClassTraverse("killerInfo")[0] || null };
        Urn.rows.set(row, info);
      }
      const name = urnPicker(row, info);
      const sig = `${event}|${name}`;
      if (sig === info.sig) continue;
      info.sig = sig;
      if (event === "IdolPickedUp") {
        Urn.card = urnCard(name);
        Urn.pickedAt = now;
        Urn.held = false;
        $.Msg(`${TAG} urn: picked up by ${name || "?"}${Urn.card ? "" : " (no single card shows that name)"}`);
      } else {
        if (Urn.card) $.Msg(`${TAG} urn: ${event === "IdolReturned" ? "returned" : "expired"}`);
        Urn.card = null;
      }
    }
    for (const row of Urn.rows.keys()) if (!seen.has(row)) Urn.rows.delete(row);
  }
  function readUrnMinimap(now) {
    const map = stockPanel("map", UI.hud, "hud_minimap");
    if (!map) return;
    if (map.FindChildrenWithClassTraverse("PlayerIsHoldingIdol").length > 0) {
      Urn.held = true;
      Urn.minimapWorks = true;
    } else if (Urn.held || (Urn.minimapWorks && now - Urn.pickedAt >= URN_GRACE_MS)) {
      Urn.card = null;
    }
  }
  function showUrn(card) {
    if (card === Urn.shown) return;
    setClass(urnIcon(Urn.shown), "OHUrnHeld", false);
    setClass(urnIcon(card), "OHUrnHeld", true);
    Urn.shown = card;
  }
  function renderUrn(now) {
    readUrnFeed(now);
    if (Urn.card && (UI.cards.indexOf(Urn.card) < 0 || !valid(Urn.card.panel) || Urn.card.panel.BHasClass("Dead"))) Urn.card = null;
    if (Urn.card) readUrnMinimap(now);
    showUrn(Urn.card);
  }
  // Spectating ended: no icon is left. The rows already read stay read, so they do not count again.
  function clearUrn() {
    Urn.card = null;
    Urn.held = false;
    showUrn(null);
  }

  // The stock kill feed (hud_data_feed.xml #EventFeed: top left, margin-top FEED_STOCK_TOP) ran over the
  // leftmost card's status grid and purchase notices (user screenshot 2026-10-23, Night Desk). While
  // spectating it moves down (inline margin-top) to FEED_GAP px under the lowest column it reaches: a card
  // whose grid (half width GRID_HALF_W) or, with notices, notices (NOTICE_HALF_W) start left of the feed's
  // right edge (its widest row, else FEED_W). It goes down at once and back up only after FEED_HOLD_MS, so
  // a blinking status does not bounce it. Card centres are cached until the cards, the look, the logo
  // size or the spread change (and every FEED_GEOMETRY_MS). Back to playing: the stock margin, written
  // as px (an inline null clear is not trusted live).
  const FEED_STOCK_TOP = 200;
  const FEED_GAP = 6;
  const FEED_W = 360;
  const FEED_HOLD_MS = 2000;
  const FEED_GEOMETRY_MS = 30000;
  const GRID_HALF_W = 37; // oh_debuffs.css: a pair is 74 px wide
  const NOTICE_HALF_W = 105; // oh_debuffs.css .OHBuys 209 px
  const ULT_ROW_H = 20; // oh_debuffs.css .OHUltTime, always reserved at the column's top
  const Feed = { margin: FEED_STOCK_TOP, holdUntil: 0, centres: null, key: "", at: 0, x: null, stockTop: 0 };
  // Card centres (screen x) and, found when first needed, each column's notice stack; the feed's
  // own place is read again with them.
  function feedCentres(now) {
    const key = `${cardsVersion}|${state.style}|${state.logo.size}|${Spread.cur}`;
    if (Feed.centres && Feed.key === key && now - Feed.at < FEED_GEOMETRY_MS) return Feed.centres;
    Feed.centres = UI.cards.filter((card) => valid(card.debuffs)).map((card) => ({
      card: card, centre: Number(card.panel.GetPositionWithinWindow().x) + (Number(card.panel.actuallayoutwidth) || 0) / 2,
      buys: null
    }));
    Feed.x = null;
    Feed.key = key;
    Feed.at = now;
    return Feed.centres;
  }
  function placeFeed(on, now) {
    const feed = stockPanel("eventFeed", UI.hud, "EventFeed");
    if (!feed) return;
    let want = FEED_STOCK_TOP;
    if (on) {
      const scale = Number(feed.actualuiscale_y) || 1;
      const centres = feedCentres(now);
      if (Feed.x === null) {
        // The feed's place, read with the card centres: its left edge and its top at the stock margin.
        const at = feed.GetPositionWithinWindow();
        Feed.x = Number(at.x);
        Feed.stockTop = Number(at.y) - (Feed.margin - FEED_STOCK_TOP) * scale;
      }
      let widest = 0;
      for (const row of feed.Children()) widest = Math.max(widest, Number(row.actuallayoutwidth) || 0);
      const right = Feed.x + (widest || FEED_W * scale);
      let bottom = 0;
      // Registry columns are validated by ensureCards each tick; a column's own children need no check.
      for (const entry of centres) {
        if (entry.centre - NOTICE_HALF_W * scale >= right) continue;
        const column = entry.card.debuffs;
        const height = Number(column.actuallayoutheight) || 0;
        // Nothing shown: the reserved ultimate row (20 px) and the empty notice stack's 2 px gap, unless
        // the ultimate counts.
        if (height <= (ULT_ROW_H + 4) * scale && !(entry.card.ult && entry.card.ult.counting)) continue;
        if (!entry.buys) entry.buys = column.FindChild("OHBuys") || null;
        const half = entry.buys && entry.buys.GetChildCount() ? NOTICE_HALF_W : GRID_HALF_W;
        if (entry.centre - half * scale >= right) continue;
        // Read each time it counts: a just-injected column may not be laid out at its stock place yet,
        // and one never laid out reads Infinity (live, DLF 2026-10-24): skipped.
        const columnBottom = Number(column.GetPositionWithinWindow().y) + height;
        if (Number.isFinite(columnBottom)) bottom = Math.max(bottom, columnBottom);
      }
      if (bottom && Number.isFinite(Feed.stockTop)) want = Math.max(FEED_STOCK_TOP, Math.round(FEED_STOCK_TOP + (bottom + FEED_GAP * scale - Feed.stockTop) / scale));
      if (want >= Feed.margin) Feed.holdUntil = now + FEED_HOLD_MS;
      else if (now < Feed.holdUntil) return;
    }
    if (want === Feed.margin) return;
    setStyle(feed, "marginTop", px(want));
    Feed.margin = want;
  }

  // { amber: [names], sapphire: [names] } from the stock cards, for the editor's alias rows.
  function roster() {
    const out = { amber: [], sapphire: [] };
    for (const card of UI.cards) {
      const name = cardName(card);
      if (name && !out[card.teamKey].includes(name)) out[card.teamKey].push(name);
    }
    return out;
  }

  // ------------------------------------------------------------------ soul lead graph

  const Koth = { margin: null };
  // Objective health: the stock panel and its parent, its inline margin-top while moved, its stock top under
  // the parent and the highest shown bar's top under the panel's top (bar px of the panel's own scale).
  const Obj = { panel: null, parent: null, margin: null, base: null, offset: OBJ_STOCK_OFFSET };
  const Desk = { midLeft: null, plate: MID_WIDTH.desk }; // the centre plate's left edge (band px, once placed) and width
  const Org = { room: null, word: "", font: ORG_FONT[0] }; // the organiser name's fit (fitOrg): room, text and font size
  // #TeamsContainer: its stock width while spread (base), the spread written (cur) and shown this tick
  // (shown), the clock bans' spread (bans) and the unspread card spans (stock).
  const Spread = { base: null, cur: 0, shown: 0, bans: 0, stock: null };
  // samples: SAMPLE_S bucket -> { t, v } (first sample in the bucket, v in thousands, Amber positive).
  // lastMark: the latest pinned mark seen (a later one shows the graph); every: the interval it is for.
  // fresh: a new bar since the last sample (see sameGame).
  const Graph = { samples: new Map(), lastT: null, lead: null, shownAt: 0, drawn: "", seq: 0, lastMark: 0, every: 0, points: null, floor: null, held: false, fresh: false };
  // A new bar is a new map (#TopBar is rebuilt on every map load), unless the game clock simply runs on:
  // a bar another mod's reload deleted mid-game comes back within a tick or two. What the graph and the
  // cues remember belongs to one game, so the first sample on a new bar keeps it only for the same game.
  const RESUME_S = 10;
  const sameGame = (lastT, t) => lastT !== null && t >= lastT - 3 && t - lastT <= RESUME_S;
  function resetGraph() {
    Graph.samples = new Map();
    Graph.lastT = null;
    Graph.lead = null;
    Graph.shownAt = 0;
    Graph.lastMark = 0;
    Graph.every = 0;
    Graph.points = null;
    Graph.seq++;
  }

  // "48.2k" (the label may carry markup around the unit) -> souls; null when unreadable.
  function parseSouls(text) {
    const plain = String(text || "").replace(/<[^>]*>/g, "").replace(/,/g, "");
    const match = /(-?\d+(?:\.\d+)?)\s*([kKmM]?)/.exec(plain);
    if (!match) return null;
    const unit = match[2].toLowerCase();
    return parseFloat(match[1]) * (unit === "k" ? 1e3 : unit === "m" ? 1e6 : 1);
  }

  // The pin value for mark m: the first sample in [m, m + PIN_WINDOW_S]; null when none.
  function pinAt(m) {
    let best = null;
    for (let k = m / SAMPLE_S; k <= (m + PIN_WINDOW_S) / SAMPLE_S; k++) {
      const sample = Graph.samples.get(k);
      if (sample && sample.t >= m && sample.t <= m + PIN_WINDOW_S && (!best || sample.t < best.t)) best = sample;
    }
    return best ? best.v : null;
  }
  function latestMark(t, every) {
    for (let m = Math.floor(t / every) * every; m >= every; m -= every) if (pinAt(m) !== null) return m;
    return 0;
  }

  // The stock soul plate label of a team (#TeamScoreFriendly/Enemy .ScoreLabel), found again when rebuilt.
  function scoreLabel(key, id) {
    const cached = UI.stock[`score:${key}`];
    if (cached && valid(cached)) return cached;
    const score = valid(UI.topBar) ? UI.topBar.FindChildTraverse(id) : null;
    const label = score ? score.FindChildrenWithClassTraverse("ScoreLabel")[0] || null : null;
    UI.stock[`score:${key}`] = label;
    return label;
  }

  // Once a tick while spectating: keeps a sample per SAMPLE_S s of game time; a new pinned mark shows
  // the graph; a clock that runs back (a demo seek) drops the samples after it.
  function sampleGraph() {
    const scoreAmber = scoreLabel("amber", "TeamScoreFriendly");
    const scoreSapphire = scoreLabel("sapphire", "TeamScoreEnemy");
    if (!valid(UI.time) || !scoreAmber || !scoreSapphire) return;
    const t = parseClock(UI.time.text);
    if (t === null || t < 0) return;
    const amber = parseSouls(scoreAmber.text);
    const sapphire = parseSouls(scoreSapphire.text);
    if (amber === null || sapphire === null) return;
    if (Graph.fresh) {
      Graph.fresh = false;
      if (!sameGame(Graph.lastT, t)) resetGraph();
    }
    Graph.lead = amber - sapphire;
    const every = state.graph.every;
    if (Graph.lastT !== null && t < Graph.lastT - 3) {
      for (const [k, sample] of Array.from(Graph.samples)) if (sample.t > t) Graph.samples.delete(k);
      Graph.lastMark = latestMark(t, every);
      Graph.seq++;
    }
    Graph.lastT = t;
    const k = Math.floor(t / SAMPLE_S);
    if (!Graph.samples.has(k)) Graph.samples.set(k, { t, v: Graph.lead / 1000 });
    if (Graph.every !== every) {
      // A new interval re-pins from the samples without popping the graph.
      Graph.every = every;
      Graph.lastMark = latestMark(t, every);
      Graph.seq++;
      return;
    }
    const mark = Math.floor(t / every) * every;
    if (mark >= every && mark > Graph.lastMark && t - mark <= PIN_WINDOW_S && pinAt(mark) !== null) {
      Graph.lastMark = mark;
      Graph.seq++;
      Graph.shownAt = Date.now();
    }
  }

  // Pins: the run of consecutive pinned marks ending at the latest, from 0:00 when it reaches back to
  // the first mark (a late join or a seek leaves no misleading line over the gap). The line also runs
  // through the samples between them. Recomputed only when seq changes.
  function graphSeries() {
    if (Graph.points && Graph.points.seq === Graph.seq) return Graph.points;
    const every = Graph.every || state.graph.every;
    const pins = [];
    for (let m = Graph.lastMark; m >= every && pinAt(m) !== null; m -= every) pins.unshift({ t: m, v: pinAt(m) });
    if (pins.length && pins[0].t === every) pins.unshift({ t: 0, v: 0 });
    let line = [];
    if (pins.length >= 2) {
      const from = pins[0].t;
      const to = pins[pins.length - 1].t;
      line = pins.slice();
      for (const sample of Graph.samples.values()) {
        if (sample.t > from && sample.t < to && sample.t % every !== 0) line.push(sample);
      }
      line.sort((x, y) => x.t - y.t);
    }
    Graph.points = { seq: Graph.seq, pins, line };
    return Graph.points;
  }
  function graphPoints() {
    return graphSeries().pins.map((p) => ({ m: p.t / 60, v: p.v }));
  }

  // At most KNOTS knots: the ends exactly, the rest averaged over equal slices of time.
  function graphKnots(line) {
    if (line.length <= KNOTS) return line.map((p) => [p.t, p.v]);
    const from = line[0].t;
    const to = line[line.length - 1].t;
    const slots = KNOTS - 2;
    const sums = Array.from({ length: slots }, () => [0, 0, 0]);
    for (let i = 1; i < line.length - 1; i++) {
      const slot = Math.min(slots - 1, Math.floor(((line[i].t - from) / (to - from)) * slots));
      sums[slot][0] += line[i].t;
      sums[slot][1] += line[i].v;
      sums[slot][2]++;
    }
    const knots = [[from, line[0].v]];
    for (const [st, sv, n] of sums) if (n) knots.push([st / n, sv / n]);
    knots.push([to, line[line.length - 1].v]);
    return knots;
  }

  // Monotone cubic (Fritsch-Carlson) through the knots: a function of x that never overshoots.
  function monotoneCurve(knots) {
    const n = knots.length;
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((knots[i + 1][1] - knots[i][1]) / (knots[i + 1][0] - knots[i][0] || 1));
    const m = knots.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const h = a * a + b * b;
      if (h > 9) { const k = 3 / Math.sqrt(h); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
    }
    return (x) => {
      let i = 0;
      while (i < n - 2 && x > knots[i + 1][0]) i++;
      const [x1, y1] = knots[i];
      const [x2, y2] = knots[i + 1];
      const h = x2 - x1 || 1;
      const u = Math.min(1, Math.max(0, (x - x1) / h));
      const u2 = u * u;
      const u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * y1 + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * y2 + (u3 - u2) * h * m[i + 1];
    };
  }

  // GRAPH at size k (state.graph.size / 100): the graph is laid out larger, never bitmap-scaled (a
  // pre-transform-scale2d drew blurry text in DLF live, 2026-10-23).
  const graphAt = (k) => {
    const g = {};
    for (const key of Object.keys(GRAPH)) g[key] = GRAPH[key] * k;
    g.seg = 2 * k;
    return g;
  };
  const fpx = (value) => `${Number(value.toFixed(1))}px`;

  // Box, fonts and position at size k. Size grows the graph around its top centre; x/y move it from its
  // spot (centred in the clock stack, GRAPH_TOP under the timers) and never change with size.
  function layoutGraph() {
    const k = state.graph.size / 100;
    const width = GRAPH_BOX * k;
    setStyle(UI.graph, "width", fpx(width));
    setStyle(UI.graph, "padding", `${fpx(6 * k)} ${fpx(8 * k)} ${fpx(4 * k)} ${fpx(8 * k)}`);
    setStyle(UI.graph, "marginLeft", fpx((CLOCK_WIDTH - width) / 2 + state.graph.x));
    const top = GRAPH_TOP + state.graph.y;
    setStyle(UI.graph, "marginTop", fpx(Graph.floor === null ? top : Math.max(top, Graph.floor)));
    setStyle(UI.graphHead, "height", fpx(13 * k));
    setStyle(UI.graphTitle, "fontSize", fpx(10 * k));
    setStyle(UI.graphTitle, "letterSpacing", fpx(2 * k));
    setStyle(UI.graphLead, "fontSize", fpx(12 * k));
    setStyle(UI.graphPlot, "width", fpx(GRAPH.width * k));
    setStyle(UI.graphPlot, "height", fpx(50 * k));
    setStyle(UI.graphPlot, "marginTop", fpx(4 * k));
    setStyle(UI.graphZero, "marginTop", fpx(GRAPH.zero * k));
  }

  function drawGraph(series) {
    const draw = UI.graphDraw;
    draw.RemoveAndDeleteChildren();
    const g = graphAt(state.graph.size / 100);
    const knots = graphKnots(series.line);
    const curve = monotoneCurve(knots);
    const from = knots[0][0];
    const span = knots[knots.length - 1][0] - from || 1;
    const inner = g.width - 2 * g.pad;
    const valueAt = (x) => curve(from + ((x - g.pad) / inner) * span);
    const max = Math.max(1, Math.ceil(Math.max(...knots.map((k) => Math.abs(k[1])))));
    const yOf = (v) => g.zero - (v / max) * g.amp;
    const add = (cls, styles) => {
      const panel = $.CreatePanel("Panel", draw, "");
      panel.AddClass(cls);
      for (const key of Object.keys(styles)) panel.style[key] = styles[key];
      return panel;
    };
    // Fill: columns from the zero line to the curve, a little wider than the step so no seam shows;
    // amber above, sapphire below.
    for (let x = g.pad; x < g.pad + inner; x += g.step) {
      const y = yOf(valueAt(Math.min(x + g.step / 2, g.pad + inner)));
      if (Math.abs(y - g.zero) < 0.5) continue;
      const fill = add("OHGraphFill", { marginLeft: `${x.toFixed(1)}px`, marginTop: `${Math.min(y, g.zero).toFixed(1)}px`,
        width: `${(g.step + 0.6).toFixed(1)}px`, height: `${Math.abs(y - g.zero).toFixed(1)}px` });
      if (y > g.zero) fill.AddClass("OHSapphire");
    }
    // Line: short segments along the curve.
    let x1 = g.pad;
    let y1 = yOf(valueAt(x1));
    while (x1 < g.pad + inner - 0.01) {
      const x2 = Math.min(x1 + g.line, g.pad + inner);
      const y2 = yOf(valueAt(x2));
      const length = Math.hypot(x2 - x1, y2 - y1);
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      add("OHGraphSeg", { marginLeft: `${x1.toFixed(1)}px`, marginTop: `${(y1 - g.seg / 2).toFixed(1)}px`,
        width: `${(length + 0.4).toFixed(1)}px`, height: `${g.seg.toFixed(1)}px`, transform: `rotateZ(${angle.toFixed(1)}deg)` });
      x1 = x2;
      y1 = y2;
    }
    // Pins on the curve; inner pins only while they keep pinGap px apart (the ends always show).
    const pins = series.pins;
    const pinX = (t) => g.pad + ((t - from) / span) * inner;
    const roomy = pins.length < 3 || (pinX(pins[1].t) - pinX(pins[0].t)) >= g.pinGap;
    pins.forEach((p, i) => {
      if (!roomy && i > 0 && i < pins.length - 1) return;
      const x = pinX(p.t);
      const pin = add("OHGraphPin", { marginLeft: `${(x - g.pin / 2).toFixed(1)}px`, marginTop: `${(yOf(valueAt(x)) - g.pin / 2).toFixed(1)}px`,
        width: `${g.pin.toFixed(1)}px`, height: `${g.pin.toFixed(1)}px` });
      if (p.v > 0) pin.AddClass("OHAmber");
      if (p.v < 0) pin.AddClass("OHSapphire");
    });
  }

  function renderGraph() {
    if (!valid(UI.graph) || !valid(UI.graphDraw)) return;
    const series = graphSeries();
    const drawable = series.pins.length >= 2;
    layoutGraph();
    const key = `${Graph.seq}@${state.graph.size}`;
    if (drawable && Graph.drawn !== key) {
      drawGraph(series);
      Graph.drawn = key;
    }
    const show = state.graph.show;
    // Both looks (design 19). While held, a running show window starts over, so the graph shows its full
    // time once the rift HUD or the objective bar clears; Always simply comes back.
    const now = Date.now();
    if (Graph.held && show > 0 && now - Graph.shownAt < show * 1000) Graph.shownAt = now;
    const on = drawable && !Graph.held && (show === -1 || (show > 0 && now - Graph.shownAt < show * 1000));
    setClass(UI.graph, "OHGraphShown", on);
    if (Graph.lead !== null) {
      const leader = Graph.lead >= 0 ? "amber" : "sapphire";
      setText(UI.graphLead, `${S.monogram(state[leader])} +${(Math.abs(Graph.lead) / 1000).toFixed(1)}k`);
      setClass(UI.graphLead, "OHSapphire", leader === "sapphire");
    }
  }

  // ------------------------------------------------------------------ objective cues

  // Trackers: rift warning and rejuvenator pickup start times (game clock), whether a rejuvenator-free
  // sample came first (else the pickup time is unknown), the mid-boss "UP" end, the stock rejuvenator
  // radial (first sample and learned direction) and whether a buff came before this mid-boss respawn.
  // A seek resets them.
  const Cues = { lastT: null, riftAt: null, heldAt: null, sawFree: false, midLow: false, midUpUntil: null,
    radA: null, radT: null, radDir: 0, afterRejuv: false, fresh: false };
  function resetCues() {
    Cues.lastT = null; Cues.riftAt = null; Cues.heldAt = null; Cues.sawFree = false; Cues.midLow = false; Cues.midUpUntil = null;
    Cues.radA = null; Cues.radT = null; Cues.radDir = 0; Cues.afterRejuv = false;
  }
  const RADIAL = /^radial\(\s*50(?:\.0+)?%\s+50(?:\.0+)?%\s*,\s*0(?:\.0+)?deg\s*,\s*(-?\d+(?:\.\d+)?)deg\s*\)$/;
  const mmss = (n) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;

  const countIn = (panel, cls) => (panel ? panel.FindChildrenWithClassTraverse(cls).length : 0);

  // Seconds of rejuvenator buff left from the stock circle (#RejuvenatorTimer #StatusEffectsBorder), a
  // radial clip like a status effect's (3:00 = 360 deg), or null. The way it runs is learned from two
  // samples at least 2 s apart whose rate is about 2 deg/s; until then null. Not seen live.
  function rejuvRadialLeft(timer, t) {
    const border = stockPanel("rejuvBorder", timer, "StatusEffectsBorder");
    const match = border ? RADIAL.exec(String(border.style.clip || "")) : null;
    const angle = match ? Math.abs(Number(match[1])) : NaN;
    if (!(angle >= 0 && angle <= 360)) return null;
    if (!Cues.radDir) {
      if (Cues.radT === null || t < Cues.radT) {
        Cues.radA = angle;
        Cues.radT = t;
        return null;
      }
      if (t - Cues.radT < 2) return null;
      const rate = (angle - Cues.radA) / (t - Cues.radT);
      const expected = 360 / CUE.rejuv;
      if (Math.abs(Math.abs(rate) - expected) > expected / 2) {
        Cues.radA = angle;
        Cues.radT = t;
        return null;
      }
      Cues.radDir = rate < 0 ? 1 : -1;
    }
    const share = Cues.radDir > 0 ? angle / 360 : 1 - angle / 360;
    return Math.round(share * CUE.rejuv);
  }

  // A scheduled spawn: "UP" for upFor s after each spawn, a countdown in the last win s before one.
  // `present` (a boolean or a function, read only inside the UP window) confirms the spawn is still up.
  function spawnCue(t, first, every, win, upFor, present) {
    const since = t < first ? null : (t - first) % every;
    if (since !== null && since < upFor && (typeof present === "function" ? present() : present)) return { text: "UP", cls: "OHLive" };
    const next = t <= first ? first : first + Math.ceil((t - first) / every) * every;
    const left = next - t;
    return left > 0 && left <= win ? { text: mmss(left), cls: left <= CUE.soon ? "OHSoon" : "" } : null;
  }

  function sampleCues() {
    const t = valid(UI.time) ? parseClock(UI.time.text) : null;
    const out = {};
    if (t !== null) {
      // A seek back resets everything; a jump forward (seek, late sample) only forgets that a
      // rejuvenator-free sample came first, so a pickup seen first after it has no known time.
      if (Cues.fresh) {
        Cues.fresh = false;
        if (!sameGame(Cues.lastT, t)) resetCues();
      }
      if (Cues.lastT !== null && t < Cues.lastT - 3) {
        resetCues();
      } else if (Cues.lastT !== null && t > Cues.lastT + 5) {
        Cues.sawFree = false;
      }
      Cues.lastT = t;
      const map = stockPanel("map", UI.hud, "hud_minimap");
      const pick = state.cues;
      const window = (show) => (show < 0 ? Infinity : show);
      // Bridge buffs: the minimap's powerup markers stay until both are taken (live); Always keeps UP
      // until then, otherwise UP lasts at most CUE.up.
      if (pick.bridge) {
        out.Bridge = spawnCue(t, 300, 300, window(pick.bridge), pick.bridge < 0 ? 300 : CUE.up, () => countIn(map, "powerup_spawn") > 0);
      }
      if (pick.urn) out.Urn = spawnCue(t, 600, 300, window(pick.urn), CUE.urnUp, true);
      // Rift: the stock capture meter shows while it is open; before that its minimap marker carries
      // koth_warning for 20 s. An ended rift keeps the meter visible (opacity 0 after a 5 s fade) with
      // .captured (a team took it) or .captured_neutral (time ran out, "Rift faded away") until the
      // next one (citadel_hud_koth.css, GameTracking 6860), so visibility alone is not LIVE.
      const koth = stockPanel("koth", UI.topBar, "KothCashInMeter");
      const riftOpen = !!koth && koth.visible === true && !koth.BHasClass("captured") && !koth.BHasClass("captured_neutral");
      if (!pick.rift) {
        Cues.riftAt = null;
      } else if (riftOpen) {
        // Base Game+ Names hides the rift chip while the stock rift HUD (moved under the chips) shows:
        // it says the same thing (design 17). Night Desk keeps LIVE.
        if (state.style === "desk") out.Rift = { text: "LIVE", cls: "OHLive" };
        Cues.riftAt = null;
      } else if (countIn(map, "koth_warning") > 0) {
        if (Cues.riftAt === null) Cues.riftAt = t;
        const left = Math.max(0, CUE.rift - (t - Cues.riftAt));
        out.Rift = { text: mmss(left), cls: left <= CUE.soon ? "OHSoon" : "" };
      } else {
        Cues.riftAt = null;
      }
      // Mid-boss and rejuvenator: the stock #RejuvenatorTimer classes and {s:midboss_timer} label; the
      // holding team's cards carry HasRejuvenator. A held rejuvenator always shows its buff time left
      // (yellow text over the holder's bar), whatever the mid-boss setting (SPEC); then the stock respawn
      // countdown follows until the mid-boss is back, whatever the mid-boss window (user 2026-10-23),
      // unless the mid-boss is Off.
      const timer = stockPanel("timer", UI.topBar, "RejuvenatorTimer");
      // The mid-boss chip replaces the stock rejuvenator progress circle (user 2026-10-22); the team
      // counts beside it stay. Its classes still drive the chip while it is collapsed.
      setStyle(timer, "opacity", "0");
      if (timer && timer.BHasClass("has_rejuv")) {
        const amber = countIn(findPlayers("TeamFriendly"), "HasRejuvenator");
        const sapphire = countIn(findPlayers("TeamEnemy"), "HasRejuvenator");
        if (Cues.heldAt === null) Cues.heldAt = Cues.sawFree ? t : -1;
        Cues.afterRejuv = true;
        // Exact from the pickup when it was seen; else from the stock circle.
        const left = Cues.heldAt >= 0 ? CUE.rejuv - (t - Cues.heldAt) : rejuvRadialLeft(timer, t);
        const team = amber >= sapphire ? "OHHeldAmber" : "OHHeldSapphire";
        out.Mid = { text: left !== null ? mmss(Math.max(0, left)) : "HELD", cls: amber || sapphire ? team : "" };
        Cues.midLow = false;
      } else if (timer) {
        Cues.heldAt = null;
        Cues.sawFree = true;
        Cues.radA = null; Cues.radT = null; Cues.radDir = 0;
        if (timer.BHasClass("midboss_cooldown")) {
          const label = stockPanel("midLabel", timer, "MidbossTimerLabel");
          const left = label ? parseClock(label.text) : null;
          const shows = pick.mid && (Cues.afterRejuv || left <= window(pick.mid));
          if (left !== null && shows) out.Mid = { text: mmss(Math.max(0, left)), cls: left <= CUE.soon ? "OHSoon" : "" };
          Cues.midLow = left !== null && left <= 3;
        } else {
          Cues.afterRejuv = false;
          if (Cues.midLow) Cues.midUpUntil = t + CUE.up;
          Cues.midLow = false;
          // Always: UP the whole time the mid-boss is alive; otherwise CUE.up after it respawns.
          if (pick.mid < 0 || (pick.mid && Cues.midUpUntil !== null && t < Cues.midUpUntil)) out.Mid = { text: "UP", cls: "OHLive" };
        }
      }
    }
    // The visible chips fill the slots in order, centred as a group (symmetric); the mid-boss chip goes
    // in the middle, so it sits exactly under the clock when one or three chips show.
    const shown = CUE_ORDER.filter((kind) => out[kind]);
    if (out.Mid) shown.splice(Math.floor(shown.length / 2), 0, "Mid");
    UI.cue.forEach((slot, i) => {
      const kind = shown[i];
      setClass(slot.panel, "OHOn", !!kind);
      if (!kind) return;
      for (const k of CUE_KINDS) setClass(slot.panel, `OHKind${k}`, k === kind);
      setText(slot.time, out[kind].text);
      for (const cls of CUE_STATES) setClass(slot.panel, cls, out[kind].cls === cls);
    });
  }

  // ------------------------------------------------------------------ editor host

  function ensureMenu() {
    if (valid(UI.menu) && valid(UI.escape) && UI.menu.GetParent() === UI.escape) return;
    UI.escape = topPanel().FindChildTraverse("EscapeMenu");
    if (!valid(UI.escape)) {
      logOnce("escape", "no #EscapeMenu yet; the editor waits");
      return;
    }
    const old = UI.escape.FindChild("OHMenuHost");
    if (valid(old)) old.DeleteAsync(0);
    UI.menu = inject(UI.escape, "OHMenuHost", LAYOUT.menu);
    if (UI.menu && typeof $.OHMenuAttach === "function") $.OHMenuAttach(UI.menu);
  }

  // The editor's entry is a native item in the stock menu list, under PLAYER FEEDBACK: a Button with
  // the stock nav_menu_item minor classes, so hud_escape_menu.css styles it like its neighbours and
  // no contested layout is overridden. Made once per Escape menu; a tick compares one reference
  // and writes visibility only when spectating changes (no traversal, no extra native calls).
  function ensureMenuEntry(shown) {
    // ensureMenu has just validated UI.escape; a new Escape menu (or none yet), or an entry another menu
    // mod deleted while #EscapeMenu survived, makes a new entry.
    if (UI.entryMenu !== UI.escape || !valid(UI.entry)) {
      if (!valid(UI.escape)) return;
      const list = UI.escape.FindChildTraverse("SubOptions");
      if (!valid(list)) {
        logOnce("suboptions", "no #SubOptions in the Escape menu; the editor has no entry");
        return;
      }
      const entry = $.CreatePanel("Button", list, "OHMenuButton", { class: "nav_menu_item minor" });
      $.CreatePanel("Label", entry, "", { class: "menuButtonLabel", text: "TOURNAMENT SETUP" });
      // Right under PLAYER FEEDBACK (FeedbackRow's 28 px top margin would part it from the list).
      const feedback = list.FindChildrenWithClassTraverse("FeedbackRow")[0];
      if (valid(feedback) && feedback.GetParent() === list) list.MoveChildAfter(entry, feedback);
      entry.SetPanelEvent("onactivate", () => {
        if (typeof $.OHMenuOpen === "function") $.OHMenuOpen();
      });
      UI.entry = entry;
      UI.entryMenu = UI.escape;
    }
    // Explicit "visible": clearing a collapsed inline style with null left the entry collapsed (live).
    setStyle(UI.entry, "visibility", shown ? "visible" : "collapse");
  }

  // ------------------------------------------------------------------ match card

  // The match card (plan phase 4, $.OHState "match cards"): the accounts of each side from the markers and
  // the team snapshot, written once both sides are known (at least 5 accounts each), again when the set of
  // accounts grows or the teams change while the match is live (user 2026-10-26: a logo set during the match
  // must reach the post-game header), and at match end with the winner; after that the card is the ended
  // match's and setting up the next teams leaves it alone. Each write goes to the editor's store
  // panel (onCard) and to the post-game board in this process (ClientUI_FireOutput, live P3); the board's
  // script is only loaded when the post-game page first shows, so the latest card is sent again every
  // CARD_RESEND_MS, also after spectating ended, until the next map load. An untouched sample name (SPEC
  // "Sample defaults") is left out of a card: the board keeps the stock name.
  const CARD_RESEND_MS = 5000;
  const Card = { gen: -1, sig: "", version: -1, key: "", card: null, sentAt: 0, ended: -1 };
  const cardListeners = [];
  function snapshotCard(winner) {
    const ids = { amber: [], sapphire: [] };
    for (const entry of Accts.list) ids[entry.side].push(Number(entry.account));
    if (ids.amber.length < 5 || ids.sapphire.length < 5) return null;
    const sample = S.defaults();
    const team = (key) => {
      const own = state[key];
      const untouched = own.name === sample[key].name && own.tag === sample[key].tag && !own.logo.url;
      return untouched ? ["", "", ""] : [own.name, own.tag, own.logo.url];
    };
    const org = state.org.name === sample.org.name && !state.org.logo.url ? ["", ""] : [state.org.name, state.org.logo.url];
    const card = S.cleanCard({ a: ids.amber.sort((x, y) => x - y), b: ids.sapphire.sort((x, y) => x - y), t: [team("amber"), team("sapphire")],
      r: org, w: winner, id: "", at: Math.floor(Date.now() / 1000) });
    // Nothing to show on the board (no names, no logos): not worth a card.
    return card && (card.t.some((entry) => entry[0] || entry[2]) || card.r) ? card : null;
  }
  // The accounts the markers gave, by side: { amber: [numbers], sapphire: [numbers] } (the editor asks the
  // store which team they look like). The same arrays until the accounts change.
  let sidesSig = "";
  let sidesCache = { amber: [], sapphire: [] };
  function sides() {
    if (Accts.sig !== sidesSig) {
      sidesSig = Accts.sig;
      sidesCache = { amber: [], sapphire: [] };
      for (const entry of Accts.list) sidesCache[entry.side].push(Number(entry.account));
    }
    return sidesCache;
  }
  function publishCard(card) {
    Card.card = card;
    Card.sentAt = 0;
    for (const fn of cardListeners.slice()) {
      try { fn(card); } catch (e) { logOnce("cardListener", "a match card listener failed"); }
    }
    sendCard(Date.now());
  }
  function sendCard(now) {
    if (!Card.card || now - Card.sentAt < CARD_RESEND_MS) return;
    Card.sentAt = now;
    try { $.DispatchEvent("ClientUI_FireOutput", S.encodeHandoff(Card.card)); } catch (e) { logOnce("cardSend", "could not hand over the match card"); }
  }
  // One card per game: a map load or the next live game on the same map (gameGen, awardSeries).
  const cardGen = () => `${mapGen}.${gameGen}`;
  function serviceCard() {
    if (Card.gen !== cardGen()) {
      Card.gen = cardGen();
      Card.sig = "";
      Card.version = -1;
      Card.key = "";
      Card.card = null;
    }
    if (Card.ended === cardGen() || (Accts.sig === Card.sig && version === Card.version)) return;
    Card.sig = Accts.sig;
    Card.version = version;
    const card = snapshotCard(0);
    if (!card) return;
    const key = JSON.stringify([card.a, card.b, card.t, card.r]);
    if (key === Card.key) return;
    Card.key = key;
    publishCard(card);
  }
  // The stock match-end screen named a winner (awardSeries): the card as it is now, with the winner.
  function endCard(team) {
    if (Card.ended === cardGen()) return;
    Card.ended = cardGen();
    const card = snapshotCard(team === "amber" ? 1 : 2);
    if (card) publishCard(card);
  }

  // ------------------------------------------------------------------ series

  // The stock match-end screen (hud.xml #MatchEnd) names the winner. client.dll 6819 (static RE of
  // the CitadelHudMatchEnd update) sets Team1Victory when the winning team number is 2 (Amber, the
  // Hidden King) and Team2Victory otherwise (Sapphire), with MatchFinished; an abandoned game gets
  // MatchAbandoned instead. The winner's series goes up once per injected bar, i.e. once per map
  // load (a demo seek back and forth keeps one win), only for a game spectated on that bar, and never
  // past the wins the format needs (normalize rejects a higher value). An end screen counts only after
  // this bar has seen #MatchEnd without ShowMatchEnd while spectating (armed): #Hud survives a map
  // change, so a screen still carrying the last result must not award again on the next map's bar
  // (it also blocked that map's own result) nor after a layout reload (m1 audit B11). A map whose first
  // sight is its end screen is not counted; the observer is told once.
  // The same private lobby (user 2026-11-06: game 2 of a series did not count): games played one after
  // another keep #TopBar, so they keep this bar and mapGen. Spectating live, the end screen we counted
  // going away again starts the next game (gameGen + 1): its result counts, and the match card starts over.
  // A demo (replay_playback) keeps one result per bar, since a seek back and forth would count it twice.
  const matchEnd = { panel: null, spectated: null, armed: null, awarded: null, told: null };
  const replaying = () => valid(UI.hud) && UI.hud.BHasClass("replay_playback");
  function awardSeries(watching) {
    if (watching) matchEnd.spectated = UI.bar;
    if (!valid(UI.bar) || matchEnd.spectated !== UI.bar) return;
    if (!valid(matchEnd.panel)) {
      matchEnd.panel = valid(UI.hud) ? UI.hud.FindChildTraverse("MatchEnd") : null;
      if (!valid(matchEnd.panel)) return;
    }
    const panel = matchEnd.panel;
    if (!panel.BHasClass("ShowMatchEnd")) {
      if (!watching) return;
      matchEnd.armed = UI.bar;
      if (matchEnd.awarded === UI.bar && !replaying()) {
        matchEnd.awarded = null;
        gameGen++;
        resetIdentity(); // the teams may have swapped sides: accounts and markers are read again
        resetGraph();
        resetCues();
        $.Msg(`${TAG} next game on the same map: its result will count`);
      }
      return;
    }
    if (matchEnd.awarded === UI.bar) return;
    if (!panel.BHasClass("MatchFinished") || panel.BHasClass("MatchAbandoned")) return;
    const team = panel.BHasClass("Team1Victory") ? "amber" : panel.BHasClass("Team2Victory") ? "sapphire" : "";
    if (!team) return;
    if (matchEnd.armed !== UI.bar) {
      if (matchEnd.told !== UI.bar) $.Msg(`${TAG} match end seen without the game before it: series not changed; set it in the editor`);
      matchEnd.told = UI.bar;
      return;
    }
    matchEnd.awarded = UI.bar;
    endCard(team);
    const wins = Math.min(state[team].series + 1, S.winsNeeded(state.bestOf));
    $.Msg(`${TAG} match end: ${team} wins (series ${team} ${wins})`);
    if (wins === state[team].series) return;
    const next = S.clone(state);
    next[team].series = wins;
    setState(next);
  }

  // ------------------------------------------------------------------ loop

  function notify() {
    for (const fn of listeners.slice()) {
      try {
        fn();
      } catch (e) {
        logOnce("listener", `a state listener failed: ${e && e.message ? e.message : e}`);
      }
    }
  }

  let bootDelay = 0.5;
  let watchingNow = false; // the last tick's spectating(): a plain flag for oh_buys.js's poll
  let restored = false; // the stock panels were given back since spectating last ended
  let cleared = false; // clearOld ran (at load on an attached HUD, else on the first tick that sees it)
  // One step of the tick. A step that throws is logged once under its own name and the steps after it still
  // run (one try around the whole tick let a single failure skip everything behind it, on every tick).
  function step(name, fn, a, b) {
    try {
      return fn(a, b);
    } catch (e) {
      logOnce(`step:${name}`, `${name} failed: ${e && e.message ? e.message : e}`);
      return undefined;
    }
  }
  // Back to playing: the stock top bar returns to its own place.
  function restoreTopBar() {
    if (!UI.pushed || !valid(UI.topBar)) return;
    setStyle(UI.topBar, "marginTop", null);
    setStyle(UI.stock.timer, "opacity", "1"); // stock #RejuvenatorTimer is opacity 1; never null (see placePause)
    UI.pushed = false;
  }
  function restoreFeed() {
    if (Feed.margin !== FEED_STOCK_TOP) placeFeed(false, 0);
  }
  function tick() {
    if (stopped) return;
    try {
      const root = topPanel();
      if (root.id !== "CitadelHudRoot") {
        hudRoot = null;
        $.Schedule(bootDelay, tick);
        bootDelay = Math.min(bootDelay * 2, BOOT_RETRY_MAX_S);
        return;
      }
      if (!cleared) {
        // The script loaded before the HUD was attached: the old instance's panels go now, and the first
        // real tick waits until they are gone (as it does after a load on an attached HUD).
        cleared = true;
        step("clearOld", clearOld, root);
        $.Schedule(0.5, tick);
        return;
      }
      step("ensureMenu", ensureMenu);
      const watching = spectating();
      if (watching !== watchingNow) cardsVersion++; // cards() turns [] or back
      watchingNow = watching;
      step("ensureMenuEntry", ensureMenuEntry, watching);
      if (watching) {
        restored = false;
        if (step("ensureBar", ensureBar) && step("ensureBand", ensureBand)) {
          step("ensureCards", ensureCards);
          step("startUlt", startUlt);
          step("renderNames", renderNames);
          step("renderMarkers", renderMarkers, Date.now());
          if (Accts.sig !== Join.sig) step("renderNames", renderNames); // a new account: the band and the maps now
          step("reconcileAliases", reconcileAliases);
          step("serviceCard", serviceCard);
          step("renderFeedNames", renderFeedNames);
          step("renderUrn", renderUrn, Date.now());
          step("place", place);
          step("sampleGraph", sampleGraph);
          step("renderGraph", renderGraph);
          step("autoScan", autoScan);
          step("sampleCues", sampleCues);
          step("placeFeed", placeFeed, true, Date.now());
        }
        step("placePause", placePause, true);
      } else if (!restored) {
        // Back to playing: the stock panels get their own places back, once (the writes are cached, but
        // repeating this every tick cost validity reads for nothing).
        restored = true;
        step("placeKoth", placeKoth, null, 0);
        step("placeObjectives", placeObjectives, null, 0);
        step("placePause", placePause, false);
        step("placeSpread", placeSpread, false);
        step("restoreMarkers", restoreMarkers);
        step("restoreFeedNames", restoreFeedNames);
        step("clearUrn", clearUrn);
        step("restoreFeed", restoreFeed);
        step("restoreTopBar", restoreTopBar);
      }
      step("awardSeries", awardSeries, watching);
      step("sendCard", sendCard, Date.now());
    } catch (e) {
      logOnce("tick", `tick failed: ${e && e.message ? e.message : e}`);
    }
    $.Schedule(TICK_SEC, tick);
  }

  const pageListeners = [["CitadelShowPostGameNew", $.RegisterForUnhandledEvent("CitadelShowPostGameNew", onPostGameShown)],
    ["ClientUI_FireOutput", $.RegisterForUnhandledEvent("ClientUI_FireOutput", onPageMessage)]];
  context.OHHostStop = () => {
    stopped = true;
    for (const [name, handle] of pageListeners) {
      try { $.UnregisterForUnhandledEvent(name, handle); } catch (e) {}
    }
  };

  $.OHHost = Object.freeze({
    getState: () => state,
    version: () => version,
    // True when this instance took the state from the HUD root (a layout reload): the local save
    // must not replace it.
    carried: () => carried,
    setState: setState,
    onChange: (fn) => listeners.push(fn),
    // The match card (the latest one written this map) and its writes: onCard(fn) calls fn(card) for each.
    card: () => Card.card,
    sides: sides,
    onCard: (fn) => cardListeners.push(fn),
    topBar: () => valid(UI.topBar) ? UI.topBar : null,
    // Spectating at the last tick (no native call).
    watching: () => watchingNow,
    // The card registry (see ensureCards): [] while not spectating; the version moves on any change.
    cards: () => (watchingNow ? UI.cards : NO_CARDS),
    cardsVersion: () => cardsVersion,
    roster: roster,
    // The Steam account joined to the card showing this unique in-game name ("" when unknown, a duplicate
    // name, a bot or a persona that matched no card); see computeJoin.
    accountOf: (name) => Join.byName.get(name) || "",
    // Aliases for unique in-game names ({ name: alias }) and their signature, while spectating; {} and
    // "{}" otherwise (the world healthbars get them through the status column's OH_DEBUFF_CONFIG).
    aliases: () => (watchingNow ? Aliases.map : NO_ALIASES),
    aliasesSig: () => (watchingNow ? Aliases.sig : "{}"),
    // "none" | "loading" | "loaded" | "failed" for a team logo in the active look, or "org".
    logoState: (key) => {
      if (key === "org") return UI.org ? UI.org.logoState : state.org.logo.url ? "loading" : "none";
      const pool = state.style === "desk" ? UI.desk : UI.sides;
      for (const side of SIDES) if (pool[side] && pool[side].teamKey === key) return pool[side].slot.logoState;
      return state[key].logo.url ? "loading" : "none";
    },
    // Soul lead pins recorded so far: [{ m: minute, v: lead in thousands, Amber positive }].
    graphPins: () => graphPoints(),
    // Changes other mods make to stock HUD files, seen this session: [{ file, why: [what was seen] }];
    // foreignVersion() moves on each new one (the editor's warning banner).
    foreign: () => Array.from(Foreign.files, ([file, list]) => ({ file: file, why: list.map((entry) => entry.why), warn: list.some((entry) => entry.warn) })),
    // Another mod's copy of one of this mod's dashboard pages loads instead (oh_link.js: the lobby page).
    reportOwn: (file) => { if (OWN_PAGES[file]) ownLost(file, OWN_PAGES[file]); },
    // Checks the stock layouts for other mods' panels (once per map load and Escape menu; the editor
    // calls it when it opens).
    scanForeign: () => step("scanForeign", scanForeign),
    foreignVersion: () => Foreign.version
  });

  adoptState();
  const root = topPanel();
  if (root.id === "CitadelHudRoot") {
    cleared = true;
    clearOld(root);
  }
  $.Msg(`${TAG} host loaded`);
  $.Schedule(0.5, tick);
})();

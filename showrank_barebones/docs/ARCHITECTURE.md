# Architecture

How the ShowRank Barebones runtime is put together, and the rules a change must keep. Terms are in [GLOSSARY.md](../GLOSSARY.md). Layout deltas and stock baselines are in [UPDATING.md](UPDATING.md). Paths starting with `../../` are at the collection root.

## Source ownership

- `panorama/layout/` contains eight stock-derived import seams. Preserve engine-fed IDs, hierarchy, bindings, snippets and native handlers; custom classes identify role panels across contexts.
- `panorama/scripts/showrank_barebones.js` is one strict ES5 IIFE, dispatched by context panel type. Profile actions live on the profile panel; Escape actions live on its context-local `$`. The document-root `__showrank_barebones_state_v1` owns Escape sessions, the verified pure `{hero, account}` cache and missing-lane coordination; the notification root owns `__showrank_barebones_missing_toast_state_v2`.
- `panorama/styles/showrank_barebones_topbar.css` owns custom geometry, scoreboard-only average visibility and native-class-driven missing indicators. It also hides the profile page's `ForumButton`.
- Canonical comparison JS/CSS belong to `../../profile_stats_community/panorama/`; identity policy belongs to `../../scripts/viewed-profile-identity-policy.js`. `../../scripts/profile-stats-community-composition.js` resolves the host's `PROFILE_STATS_COMMUNITY_RUNTIME`, `PROFILE_STATS_COMMUNITY_STYLES` and `VIEWED_PROFILE_IDENTITY_POLICY` placeholders exactly once in tests/staging. Do not paste canonical implementations into the host templates.

## Consumers of this module

`../../build_hp_colors_rewrite_v2.ps1 -ShowRankBarebones` reads this module's Escape and topbar layouts for composition. The deprecated `../../build_topbar_rank_barebones.ps1` and `../../build_topbar_rank_barebones_no_missing.ps1` stage their own `topbar_rank/` and `topbar_rank_no_missing/` sources, not these layouts. A rebase here does not update those copies.

## Escape roster and readiness

The barebones host owns one private top-bar evidence snapshot and one match-centric roster read model per Escape or cache-replay pass. The model exposes probe records, row-to-topbar matches, and readiness facts. It owns hero coverage, duplicate hero/account rejection, Direct witness assignment, cache validation, team-average inputs, and stale classification. Escape callers no longer maintain parallel row, topbar, count, target, or account-map representations.

Panorama traversal and writes remain in the adapter code. A complete twelve-player pass scans each roster class once, reads each row hero once while building the model and once during atomic freshness validation, then allows one bounded replacement read if the panels changed. This reduced the measured complete-pass row reads from 156 to 24 and total text reads from 228 to 96 without changing the 14-callback schedule. Cache replay remains one topbar scan, no row scan, and no callbacks. Top-bar text alone never creates an account ID; only a Direct profile witness, the match roster or the previously verified pure `{ hero, account }` cache can fill a match.

The host also owns one private ES5 Escape readiness module. Its single `classifyEscapeReadiness(input)` interface consumes explicit source, lifecycle, and roster-readiness facts and returns a closed preload, probe, replay, retry, finish, or stop decision. Passive top-bar evaluations remain blocked; initial open and close/reopen retry remain Explicit Escape intent. The Escape pass has no top-bar spinner or status, so every readiness decision forbids spinner writes. Panorama scans, schedules, Players-tab and row dispatches, rank and average writes, and native context cleanup remain in adapters.

## Initialization

- Profile contexts resolve account/image panels, export four `ShowRankBarebones*` panel handlers, and start bounded startup refreshes. Hover refresh increments `refreshToken`; stale callbacks stop. Hideout replacements require stable direct identity samples; a hideout popup watch with an unchanged account ends after 13 fast (0.2 s) and 10 slow (1 s) ticks (about 12.8 s including the first sample), and any account change restarts it. Dashboard contexts additionally install the composed comparison runtime.
- Deadlock keeps one hover card per window and starts no script for the next name, so `watchCard` checks the account of tooltip and player-menu cards every 0.15 s. A new account clears the badge and the stats row before anything loads.
  - A tooltip card without Deadlock's `TooltipVisible` class is off screen: only that class is read, every 0.2 s. `startProfileWatch` does not run for tooltip cards, because in the hideout it would load names the mouse only passes.
  - The rank image loads on the second check of the same account, the stats on the third. After an error the card asks for no stats for 60 s.
  - The row (`ShowRankBarebonesCardStats`) is only for players without Deadlock's own stats. The card asks `hero-totals.html` for the favorite hero, matches and kills, and remembers the last 60 players per window.
- The top bar switch is the only setting. The profile page and the HUD are separate windows without shared panels or custom events, so both open `settings.html` from the `deadlock-stats-bridge` site. It keeps the choice in browser storage and passes changes on as `DLSET1:` titles.
  - OFF puts `ShowRankBarebonesTopbarRanksOff` on the top bar, which sets the opacity of badges and spinners to 0. Their visibility still belongs to the rank code. No answer from the page leaves the icons on.
- Topbar-player contexts register missing records independently of rank-image readiness and perform two startup rank refreshes.
  - A session runs exactly two chains: one document-scoped leader ticking every 0.5 seconds and one 1-second watchdog that replaces a dead/stalled leader.
  - A chain lives in the script context of the record whose closure started it (records store `startLeader`/`startWatchdog`), so the watchdog is held by a different record than the leader whenever two records exist (a lone record is its own watchdog and hands the role to the next registrant).
  - The leader re-elects a watchdog when the watchdog's record is pruned.
  - A root registers again only from a new script context, so a re-registration vacates any role that root held and the registering (live) record takes vacated roles first; without this, cards that reboot on the same panel across a map change left a session marked running with no chain (live 2026-10-19: no missing indicators in 3 of 4 matches).
  - If both holder contexts die in the same tick nothing recovers on its own; the next registration from any surviving context restores both.
  - Session/leader/watchdog tokens prevent duplicate chains.
  - The window ends at eight minutes; hideout/invalid clocks suppress it.
  - The leader's 1800-tick backstop counts only ticks outside the hideout (hideout ticks reset it), because top-bar contexts registered in the hideout carry their session into the match; counting hideout time ended the window at match clock 2:00 live on 2026-10-19.
- Escape only exports handlers at script load. Native load/hover requests are gated by `Hud.ShowEscapeMenu`; passive topbar evaluation must not preload or probe. An explicit opening activates `PlayersTab`, discovers rows, sequentially activates stock `MainContents` and accepts Direct profile witnesses. One private roster read model owns coverage, matching, freshness and readiness. Complete six- or twelve-player caches replay without row probing; do not assume an eight-player cache is supported.
- Mouseout defers close inspection with `$.Schedule(0, ...)`; an open menu must not cancel the session. Closing/replacing Escape advances `escapeToken`. Every `scheduleEscape` callback checks session identity, token, panel validity, hideout and native open state. The hideout fact is read once per Escape turn (one scheduled callback or one Open/Out entry, via `inEscapeTurn`) and dropped when the turn ends; the native open state is always read live, because our own `Activated` dispatches can close the menu. Terminal paths dismiss native context menus and drop input focus.

## Runtime rules

- Validate selected-account evidence through the shared identity policy at use time. Topbar text never invents accounts; only Direct witnesses, the match roster or a verified pure cache may fill a match. Reject duplicate heroes/accounts and stale targets; keep ambiguous ranks hidden.
- The Escape pass writes no topbar spinner or status; the only top bar spinner belongs to the match roster. Preserve spinner-free readiness decisions and bounded retries; keep traversal/writes in adapters rather than duplicating roster policy in callers.
- Guard volatile panel APIs with `isValid` and narrow `try/catch`. Cache within the existing bounded passes and avoid unchanged image/class writes. Keep `$.Schedule` delays in seconds and retain ownership-token checks.
- XML IDs/classes, runtime lookups, CSS, mocks and native-handler exports form one contract. Preserve `HeroName`, `TeamFriendly`/`TeamEnemy`, `GameTime`, `HealthVisible`, `Dead`, `Disconnected`, `PlayersTab`, `MainContents` and `Hud.ShowEscapeMenu`. Never rename stock binding IDs or replace engine-owned state with guesses.
- Closure ADVANCED is authoritative, not readable-source syntax alone. `../../build_showrank_barebones.ps1` generates externs from every dotted property name in the composed readable runtime, plus explicit dynamic lookup keys; it asserts those object keys and protocol group IDs survive minification. Extend these checks when adding dynamic keys.
- Keep script-owned object access consistently dotted; do not mix `state.x` with `state["x"]`. Quoted-key access can break when ADVANCED renames the script-owned property, even if unminified mocks pass. Keep external/dynamic protocol keys stable through the wrapper's extern/key contract rather than relying on accidental preservation.
- The wrapper asserts public fragments `ShowRankBarebonesRefresh`, `ShowRankBarebonesOpenStatlocker`, `ShowRankBarebonesOpenPlayerProfile`, `ShowRankBarebonesCopyAccount`, `ShowRankBarebonesEscapeOpen`, `ShowRankBarebonesEscapeOut`, `ShowRankBarebonesMissingWindowExpired`, `ShowRankBarebonesPartyBridge`, `ShowRankBarebonesPartyStack`, `DLPARTY1:`, the Rank History handlers and payload prefixes, and `ShowRankBarebonesScoreboardBind`. Synchronize new XML handlers with exports, extern generation and build assertions.
- Use Source 2 CSS and passive `hittest="false"` overlays. Preserve native missing/death/disconnect visibility and scoreboard-only averages; do not add browser DOM or global player/entity traversal. The one exception is the hidden party bridge described below.

## Match roster

Ranks appear at match start without Escape. The decision and its alternatives are in [adr/0003](adr/0003-accounts-from-hidden-stock-panels.md).

- One top-bar context leads (`runMatchRoster`). It keeps one hidden `CitadelHudRankedPlayerSummary`, which gives account (`UserName.accountid`), name and team for every player, and deletes it once every player is known or after 10 minutes. The summary's 3D backdrop is deleted at once.
- `joinMatchRoster` joins by name only, using the top bar's `{s:player_name}`. Equal names are not used. One hero and one account left on a full team belong together.
- **Panel order is not evidence.** The summary and `CitadelHudUnitIndicatorsV2` list players in their own order. Using the indicators' order passed in two replays and gave three heroes a teammate's rank in a live match.
- Strangers' names are "..." in the first summary and never change in it. `renewMatchPanel` creates a new one after 0.4 s, then at doubling intervals up to 16 s, while a name is missing.
- A hero's rank needs three equal reads, because the top bar names a placeholder hero for about 0.15 s.
- While a rank is looked up, `updateMatchSpinners` shows `ShowRankBarebonesTopbarRankSpinner` in the badge's place, per hero. It ends with the badge, or after 10 s for a rank that stays unknown. A service image needs a download, so `startRankLoad` keeps the spinner until `ImageLoaded` or `ImageFailedLoad`, at most 5 s. The hideout shows none.
- Do not read the stock `RankedPlayerSummary` instance: it is not filled in every mode, is deleted at match start, and can still show the hideout.
- Contexts of one match start together. A pass older than 2 s belongs to the map before, so a new context replaces it. The hero testing map does not carry `connectedToHideout`, so a pass runs there too.
- Deadlock rebuilds the HUD just after a match loads, which can delete the leading context; the others check at `MATCH_BACKSTOP_DELAYS`.
- `shared.matchAccounts` seeds the Escape pass: known rows are filled without opening a card, and only missing players are probed. A card that names an account of another known hero is ignored, because the player can click someone during a probe. Party stacks still load with the first Escape opening.
- Console: `[ShowRank] match <slot> <side> hero= name= account= by=name|last on team|nothing`, and `[ShowRank] card account= match roster=<hero>` for each opened card. The two must name the same hero.
- Live ranked match with 12 strangers, 2026-12-22: 12 of 12 after 1.0 s, equal to the clicked cards, the Escape rows and `/v1/matches/active`. Test with players the PC has not seen: Steam's name cache hides loading problems.

## Rank badges

- In a match the badge is Deadlock's own rank, read from `RankedBadge.rank` and `.subRank` in the match roster's summary and kept in `shared.matchRanks` by account. It is drawn with a stock `CitadelRankedBadgeMini` in the box `<image id>Badge` beside each rank image: top bar, Escape rows, cards and team averages. Nothing is downloaded for it.
- The stats service image remains for an account without a game rank: outside a match, in placement, or in a mode without ranks. Its rank is the one after the last ranked match and can differ by a subrank.
- Stock scales the badge to 25% and a class cannot override it. The top bar sets 18.75% inline in its layout; the other places keep 25%.
- `NUMERAL_MARGINS` centres the division numeral. Deadlock's own offsets put it off the middle of the diamond on ranks 9 to 11.
- The team averages sit below the stock team kills on the scoreboard. The missing alert moves down while the scoreboard is open.
- A team average is the mean of the six game ranks, rounded half up. One unknown rank makes that team use the service's average.
- The box is collapsed in the layout, but its `visible` property still reads true. The runtime keeps its own flag; do not compare `visible`.

## Party stacks

- After a complete twelve-player pass or cache replay with ancestry-proven `TeamFriendly`/`TeamEnemy` sides, `updateParty` loads `https://hantu-raya.github.io/deadlock-stats-bridge/party.html?protocol=1&request=<nonce>&friendly=<6 ids>&enemy=<6 ids>` once per roster key. The page (source: `src/party.js` in the `Hantu-Raya/deadlock-stats-bridge` repository) reads `/v1/players/steam` friend lists and returns same-team friend components as `DLPARTY1:{"v":1,"request":…,"kind":"ok","groups":[[ids]]}` through `HTMLTitle` and the URL fragment.
- Panorama accepts only the current nonce, prefix, size cap, numeric requested accounts, same-team groups of 2–6 and no repeated account; anything else fails closed and the next Escape opening retries with a new nonce. A 20-second timeout and every result unload the panel to `about:blank`. Hideout, roster change and invalid replay clear stacks and drop row references.
- Steam friendship on the same team is a heuristic (deadlock-api uses it for `same_party`), not proof of a current party. Private friend lists hide players; friends matched by chance appear as a party.
- HP Colors v2 composition imports only this module's Escape scripts and handlers, not the bridge panel, so party stacks stay off there by design.

## Profile charts

- `installProfileCharts` owns two independent display-only HTML charts on the profile page; either works without the other's panels. Each loads a page from `https://hantu-raya.github.io/deadlock-stats-bridge/` with `?protocol=1&request=<nonce>&account_id=<id>…`, reveals itself (`ShowRankBarebonesChartLoaded` on its host) only for its own prefix and current nonce, and shows `<LABEL> UNAVAILABLE` after 25 seconds without one.
- **Rank History** (`rank-history.html`, `DLRANKH1:`, `&group=<1|5|10|25>`): fetches `/v1/players/<id>/match-history` and `/v1/assets/ranks`.
  - The card is transparent: the page draws on pure black under `-s2-mix-blend-mode: screen`, so black drops out (the user rejected a dark shade behind the plot).
  - Screen blending can only brighten, so contrast comes from the line and text colours, not a dark backing.
  - Its right-gutter callout shows the latest raw match rank, not the group average.
  - The page draws its own hover card: rank, result, hero or win count, K / D / A and date. The chart therefore has `hittest` on while it is the visible view, and off while the match blocks cover it (`applyHistoryView`).
  - `ShowRankBarebonesRankHistoryOn` on the page root is the user's tab choice; `ShowRankBarebonesRankHistoryFallback` follows stock `AsyncMatchHistory.AsyncFailureState`.
  - A loaded history never auto-opens the chart.
- **Playstyle radar** (`playstyle.html`, `DLPLAY1:`): shown whenever the page is visible with a verified account, in `#ShowRankBarebonesPlaystyle`, bottom-aligned in the stock `.LeftPanel` (which has no flow) with no card background: the page draws on pure black and the chart panel uses `-s2-mix-blend-mode: screen`, so black drops out over the hero scene.
  - Do not rely on HTML transparency; it is unverified in Panorama.
  - Axes are the account's 30-day ranked+standard average placed in the community quantiles for the same day-bucketed window: damage/min, net worth/min, damage taken/min, healing/min, objective (boss) damage/min.
  - EARLY IMPACT is net worth and kills+assists at 10:00, interpolated between the 9:00 and 12:00 curve samples and scored with a normal CDF against the community mean and spread (an approximation).
  - Never pass `max_matches` with `account_ids`: the API then returns all nulls.
  - Missing axes show N/A and no filled polygon. The axes carry no numbers (maintainer's choice, 2026-12-22).
- **Hero totals** (`hero-totals.html`, `DLHEROT1:`, titles up to 2048 characters): draws nothing. It fills the hero list bars and All Time Stats on profiles whose stock stats are empty. Other profiles do not load it.
  - `/v1/analytics/hero-stats?min_unix_timestamp=0` gives every hero in one request of about 20 KB. It misses matches from before about September 2024 and a few later ones, so a note says so. Match history is complete but is up to 1.8 MB and has no damage.
  - Healing is not in it. For the chosen hero the page takes `player_healing.avg` from `/v1/analytics/player-stats/metrics` times the match count, which gives the exact total (checked with player damage). One request per hero, stored for ten minutes. A failure shows a dash.
  - Commends are not in the API, so that stat is hidden while the tiles are filled.
  - Stock numbers are never replaced: tiles are filled only when the stats loaded and `#GamesPlayedContainer` has `isZeroValue`. Each stock value has its own `ShowRankBarebonesTotal` label beside it, so Deadlock's bindings stay untouched.
  - Deadlock's hero list already has a bar: `#HeroRowBackground` in the hero colour, wider for more matches and empty without stock stats. `ShowRankBarebonesHeroBar` holds a second one with the same id, so the stock colours apply. Do not add another bar or a count: the maintainer rejected both (2026-12-22).
  - Deadlock sorts the list by matches when it has stats and by name when it has none. It rewrites the rows by child position when a hero is chosen, so moving the panels gave rows the wrong hero (seen in game). `sortHeroRows` therefore keeps their order, takes the rows out of the stack and sets each one's `position`. Measured in game: with a `transform` a click scrolls to the old place, and a margin adds to the place the row had. Stacking again restores the old positions when the profile changes.
  - `#ProfileStatsCommunityHeroScroll` holds the VS COMMUNITY button and `#HeroList` and does the scrolling, so the button moves with the heroes. The list itself keeps only Deadlock's rows.
  - A row is found by Deadlock's hero class (`hero_atlas`). The chosen hero is the row whose name equals `.statSectionName`. Deadlock gives no signal for that, so one label is compared every 0.1 s while the mouse is over the list, and by the 2 s sentinel otherwise.
  - New heroes need a line in the bridge's `src/heroes.js`. Until then they get no bar.
- A profile change, conflicting identity or leaving the page (`PageVisible` removed) drops the Rank History choice and unloads both charts to `about:blank`.
- One watcher per page ticks every 0.5 seconds while match history is loading or a chart waits for its status. Otherwise a 2-second sentinel compares `PageVisible`, the stock async state and the viewed account, and does a full check only when one changes, because no page-entry event is verified: returning by keyboard or back, or switching profile on a visible page, must be caught without pointer activity. Only a destroyed page stops it. An unresolved account gets fast ticks for at most ten seconds.
- VS COMMUNITY auto-open: while a visible page's viewed account is undecided, the chart snapshot also reads the stats `AsyncDataPanel.AsyncContents` and `#GamesPlayedContainer`.
  - It opens only when the hero totals are empty or failed. With totals, All Time Stats has something to show and stays.
  - Once stats succeed with an `isZeroValue` games-played count, it calls the comparison runtime's `ProfileStatsCommunityOpen()` export, which exists only after that runtime binds (0.01 s after this host's synchronous first tick).
  - The account counts as decided only when the export reports custom mode, or after `COMMUNITY_OPEN_TRIES` fast-tick attempts; it then stays decided until the page hides or the account changes, so the user can return to stock stats.
  - Loading stats never count as empty.
  - The rank test drives the composed runtime and asserts the comparison panel opens and requests the viewed account, including the already-loaded startup case.
- Both pages draw at the browser's current size and redraw on `resize`: Panorama un-collapses the Rank History host in the same frame it loads the page, so a fast (cached) render could otherwise stay drawn for a 0×0 or stale browser, an empty chart box.
- User-confirmed in game (2026-10-19): the radar, Rank History (screen blend, SVG/WebP rendering, left-side group buttons) and the P1-P6 changes work normally. Their runtime and memory cost is not measured yet. The P1-P6 plan is in `../evidence/2026-10-19-bandwidth/PLAN.md`.

## Match blocks

- When the stock `AsyncMatchHistory` fails, the page shows its own tabs: Match History (nine match blocks) and Rank History. Rows arrive in the Rank History page's title because the host adds `&matches=9`, so they cost no extra request. Released 1.0.3 hosts reject titles over 512 characters and do not ask, so they get none.
- Each row is `[match_id, hero_id, start_time, duration_s, net_worth, result, mode]`. One malformed row rejects the whole list. Without rows, Rank History is shown with a status text.
- The chart panel must stay laid out while the blocks show, because its page delivers the rows. It is hidden with `opacity`, not `visibility`.
- A click dispatches `CitadelShowMatchDetails` with the match id. Verified in game on 2026-12-22: three public matches opened, and a private lobby was refused, so private lobby blocks are not clickable.
- Panorama did not load a bridge page from `http://127.0.0.1` (no request reached the server), so a local bridge page cannot be tested in game.

### Loading the matches

- The wait was the page, not the API. Files loaded one after another, and only then did the page ask for data. `rank-history.html` now asks for the history in an inline script while its modules preload, and `rank-history.js` reuses that response, so one page load still costs at most one history request. `playstyle.html` opens earlier and fetches `rank-history.js` ahead.
- Measured on 2026-12-22 with cold caches and 320 ms per file: the median time to matches fell from 1.37 s to 0.83 s over six players.
- In game, five players per run, none seen before: the page took 2.2, 2.4, 0.9, 0.5 and 0.4 s before, and 0.8, 0.6, 0.5, 0.6 and 0.6 s after. Before the page started, a further 0.3 to 1.9 s passed until a tick noticed Deadlock's failure.
- That wait is now about 0.7 to 0.85 s, nearly all of it Deadlock's own answer. `CitadelShowProfilePageForAccount` (a profile opens) and `CitadelMatchHistoryUpdated` (Deadlock answered, args start with the account) start a close watch: every 0.05 s for 2 s, acting only on a change. The 0.5 s ticks and 2 s sentinel stay, for time limits and in case a signal is missing.
- While the stock history is unanswered, `ShowRankBarebonesHistoryPending` shows placeholders and the bar, without a request. A stock history that succeeds makes no request.
- The previous player's failure stays on the page for about 0.4 s after another profile opens. It is not trusted until the state moves, Deadlock answers for the new account, or 2 s pass. An accepted failure survives a later loading state, so each visit loads the page once.
- In game, open to rows: 1.3, 1.8, 1.4, 1.3 and 3.0 s for five players not seen before; the 3.0 s was 0.7 s until the page started and 2.3 s in the page. Feedback class set at 0.05 s, though Deadlock's own "Loading data" screen covers the page for the first 0.4 s or so.
- A page that must wait sends `kind: "progress"`, with matches it stored in the last seven days. The host also remembers the matches of the last eight players for the session. Both show at once while the page checks for new ones.
- The strip always says what is happening: placeholder tiles and a moving bar, a message after eight seconds, and Retry after a failure. Retry asks once per press.
- Animate the bar with keyframes. A CSS transition does not run on a panel that has just become visible (measured in game).

# Updating after a Deadlock update

The eight layouts in `panorama/layout/` are stock files plus the additions below.

## Steps

1. Get the old and new stock file from `https://raw.githubusercontent.com/SteamTracking/GameTracking-Deadlock/<sha>/game/citadel/pak01_dir/panorama/layout/<file>`. Never rebuild stock markup from memory.
2. Start from new stock and reapply only what the table lists. Keep existing `.vcss_c` includes: a dump's `.vcss` is not a game change.
3. Update the baseline, run `npm --prefix ./showrank_barebones run validate`, build, and do the [live smoke](BUILD.md#live-smoke), including the engine facts below.

## Stock layout check

`validate` runs `tests/stock-layouts.js`: it decompiles the installed game's layouts and requires each of our copies, without our additions, to be exactly stock (elements, order, attributes). It names every difference.

- It needs Source2Viewer-CLI 21.2 or newer at `.tmp/source2viewer-cli/`, or in `SOURCE2VIEWER_CLI`. 19.2 cannot read the current files. The dumps it compares with are also the new stock for step 2 (`-d -e vxml_c -f panorama/layout/<file>.vxml_c` on `game/citadel/pak01_dir.vpk`).
- It finds the game through Steam, or `DEADLOCK_VPK`. Without the game it prints `SKIPPED`, so a pass on such a machine says nothing about stock.
- An addition under an `SR` or `PSC` name needs nothing. Any other difference goes into `DELTAS` in the check, with its reason.
- It also pins where stock draws the team kill counts (`STOCK_KILLS`), which the team averages must stay below. If it reports them moved, update the numbers, then the CSS until the layout test passes.

## Layout table

`SR` stands for `ShowRankBarebones`, `PSC` for `ProfileStatsCommunity`. "Script" and "CSS" are the module's includes. Missing lane items must stay inside cut regions.

| Layout, stock baseline | Panels added | Also added |
| --- | --- | --- |
| `citadel_hud_top_bar.xml` `77b86229` (6871) | `SRNotificationRoot` (missing lane); `SRSettingsPage`; `SRMatchSensor`; `SRTeamAverageLayer` with `SRAverage{Friendly,Enemy}Image` and each `...ImageBadge` (holds a `CitadelRankedBadgeMini`) | Script, CSS, announcement CSS (missing lane) |
| `citadel_hud_top_bar_player.xml` `37c2518b` (6905) | `SRTopbarPlayerName` (`{s:player_name}`), `SRTopbarRankImage`, `SRTopbarRankImageBadge` (mini badge, scale 18.75% inline), `SRTopbarRankSpinner`, `SRMissingIndicator` and its label (missing lane) | CSS; root `onload` calls `SRCardAdded` |
| `hud_escape_menu.xml` `37c2518b` (6905) | `SREscapeSensor`, `SRPartyBridge` (root's last child) | Script, CSS; `SREscapeOpen` on load and mouseover |
| `players_list_entry.xml` `573a4129` (6728) | `SRPlayerListRankImage`, `SRPlayerListRankImageBadge`, `SRPartyStack` (six icons) | CSS; row class `SRPlayerRow` |
| `post_game/citadel_db_post_game_scoreboard_new.xml` `cc187883` (6828) | none | CSS, script; class `SRScoreboardName` on `PlayerName`; `SRScoreboardBind` on mouseover of it and `ScoreboardScrollContainer` |
| `profile_card.xml` `573a4129` (6728) | `SRRankImage`, `SRRankImageBadge`; `SRCardStats` with `SRCard{Hero,HeroName,Matches,Kills}`; hidden `SRAccount`, `PSCContextAccount` | Script, CSS; class `SRProfileCard`; `SRRefresh` on mouseover |
| `citadel_ui_context_menu_player.xml` `573a4129` (6728) | Statlocker and copy-account menu rows, `PSCPlayerProfileRow` | Buttons call `SROpenStatlocker`, `SRCopyAccount`, `SROpenPlayerProfile` on `#ProfileCard` |
| `citadel_db_page_profile.xml` `37c2518b` (6905) | See below | Script, CSS; class `SRProfilePage`; `SRRefresh` on mouseover; class `SRStockValue` on five stock stat values |

Profile page panels:

- Rank: `SRProfilePageAccount`, `SRProfilePageRankHost`, `SRProfilePageRankImage`.
- Charts: `SRPlaystyle`, `SRPlaystyleStatus`, `SRPlaystyleChart`, `SRRankHistory`, `SRRankHistoryStatus`, `SRRankHistoryChart`, `SRRankHistoryGroup{1,5,10,25}`.
- Tabs: `SRRankHistoryLabel`, `SRMatchesLabel`, `SRMatchesHistoryLabel`. Stock and new tabs call `SRRankHistory{On,Off}`.
- Match blocks: `SRMatchesStatus`, `SRMatchesRetry`, `SRMatchesBar`, `SRMatch{0..8}`, each with `SRMatchHero` and `SRMatchResult`; blocks 0-2 also `SRMatch{Mode,Duration,Date,Souls}`.
- Heroes and totals: `SRHeroBar`, five `SRTotal` labels, `SRTotalsNote`, `SRTotalsChart`.
- Switch and credit: the switch row (class `SRSettings`), `SRSettingsLabel`, `SRTopbarOn`, `SRTopbarOff`, `SRSettingsPage`, `SRCredit`, `SRCreditLink` (the credit's version must match `package.json`).
- VS Community: `PSC{Button,HeroScroll,Panel,Header,Title,StatLocker,Filters,Ranked,Standard,MatchCount,MatchCount50,MatchCount100,MatchCount150,Columns,PlayerHeadingLeft,PlayerHeadingRight,Status,Metrics,Metadata,Sample,PoweredBy,SupportBar,SupporterTicker,Donate,Retry,Bridge,Account}`.
- `PSCGrid{PerformanceScoreboard,AccuracyKdDamage,EconomyHealing}`, `PSCGroup{Performance,Scoreboard,AccuracyKd,Damage,Economy,Healing}`.
- `PSCMetric<m>{Player,Community,Percentile,PercentileFill}` for `<m>` in `Kda KillsPlusAssists PlayerDamagePerHealth AverageKills AverageDeaths AverageAssists Accuracy CriticalHitRate Kd PlayerDamagePerMinute DamageTakenPerMinute ObjectiveDamagePerMinute NetWorthPerMinute AverageLastHits AverageDenies SelfHealingPerMinute PlayerHealingPerMinute HealPrevented`.

Never write the bare `CitadelProfileShowMatchHistoryTab( n )` next to script in a handler: the whole handler then runs as JavaScript and throws. Use `$.DispatchEvent`.

## Engine facts to re-check

The tests use a fake engine, so they still pass if Deadlock changes these.

| Fact | If it changed |
| --- | --- |
| Events `StyleClassesChanged` (also for changes below the panel, none for text), `PanelStyleChanged` (bubbles), `ImageLoaded`, `ImageFailedLoad`, `HTMLTitle`, `HTMLURLChanged` | Nothing updates, or wakes constantly |
| Events `CitadelShowProfilePageForAccount`, `CitadelShowProfilePage`, `CitadelMatchHistoryUpdated` (first argument: account) | Profile page and switch stay stale |
| Dispatches `Activated`, `DismissAllContextMenus`, `DropInputFocus`, `CitadelShowMatchDetails`, `CitadelProfileShowMatchHistoryTab`, `CopyStringToClipboard`, `ExternalBrowserGoToURL` | That click or Escape pass does nothing |
| `TooltipVisible` on the `CitadelTooltip*` host | Hover cards show no rank |
| `HealthVisible`, `Dead`, `Disconnected` on top bar cards; `GameTime` text `[-]m:ss`; `connectedToHideout`; `ShowEscapeMenu` on `CitadelHud` | Wrong MISSING marks; hideout or Escape not detected |
| `HeroBadge.heroid` readable on top bar cards and Escape rows; `HeroImage` reloads for a new hero | No Escape ranks; stale card after a hero change |
| Top bar card: `.PlayerName` under `PlayerDetailsContainer` and its `StatusRow`, which we take out of the mouse's way | Names on the top bar cannot be clicked |
| Summary panel `CitadelHudRankedPlayerSummary` can be created: `Team1Players`/`Team2Players`, `UserName.accountid` with a name label, `RankedBadge.rank`/`.subRank`, `HeroScenePanelBacker` | No automatic ranks |
| Profile: `PageVisible`, `AsyncMatchHistory`, `AsyncContents`, `AsyncSuccessState`, `AsyncFailureState`, `isZeroValue`, `heroRow`, `hero_<name>`, `statSectionName` with the same text as the chosen hero's `heroRowName` | Charts, match blocks or totals never appear |

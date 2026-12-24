# Script decisions and behaviour notes

Why the board, the loader, the tokens and the page override of the Detailed Postgame module are the way they are, and the mistakes that apply to the whole module. MATCH REPLAY is in [REPLAY-DECISIONS.md](REPLAY-DECISIONS.md). [SPEC.md](SPEC.md) says what the player sees, [DESIGN.md](DESIGN.md) holds the look rules and [CONTEXT.md](CONTEXT.md) the terms.

Each bullet starts with the symbol (function, constant, element id) or the topic it belongs to. Search the script for a symbol. Bullets marked `(rule)` are binding. "User" with a date is a user decision.

Engine evidence for the post-game page is in Observer HUD's `observer_hud/docs/research/ENGINE.md` (Post-game page) and `observer_hud/docs/research/LIVE-VERIFIED.md`. It was measured on pak10, not on this pak. This pak's own live history is [LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md).

## Fork of Observer HUD's board

- `scope`: This lane owns pak11, a standalone post-game stats board on the stock post-game Scoreboard screen: exact stats per player, souls by source, final items, MVP and Key Player slips and the soul lead graph. It is for any player and ships no VData.
- `fork`: The board is a fork of Observer HUD's Night Shift board (`observer_hud/panorama/**/observer_hud/pg_*`, forked 2026-10-29 from commit 5b0c767, user decision that day to make it a separate mod). Observer HUD keeps its own copy in pak10.
- `local Observer HUD copy`: `observer_hud/` is untracked here (gitignored since commit 5a611ab) and can lag the last sync. On 2026-12-22 its local `pg_board.js` had no footer toaster, souls axis or damage breakdown. Check which copy you sync with.
- `sync rule (rule)`: A board fix made in either fork is copied to the other in the same change (by hand, no tool does it), and the later or better version wins (user 2026-11-13: kept in sync both ways). Both validators must pass after a sync. The differences on purpose are the team identity code (match cards, logos, organiser, aliases, `oh_state.js`), the [credit strip](#credit-strip-and-release) and the editor-driven parts listed under "removed from the fork".
- `design changes (rule)`: New looks and features are not synced by default (user 2026-12-10, on the souls axis: "only the post game not the observer"). Unless the user names Observer HUD, a design change goes to this fork only. When the user asks to bring the board over, port everything since the last sync. The user asked for that later on 2026-12-10 ("this latest ver of pg into observer"), and Observer HUD got the axis, the K labels, the stock tick font and the hover-hidden end tag (its PR #65).
- `removed from the fork`: The match cards (team names, logos, organiser), aliases, the hosted store page (`CitadelHTMLPanel`), the `ClientUI_FireOutput` handoff listener and the `oh_state.js` dependency are gone (`parseClock` is inlined). Observer HUD's editor-set look (Clean) and editable key are not here either: no `setLook`, no `onPgConfig`, no look switch, no `OHPG1:cfg:` relay, no `PG_ASK` / `PG_HELLO` handshake, no card store. A stray config message changes nothing. The validator greps the shipped files for these names.
- `header and look`: The header shows the stock team names and each plate shows the Steam name. The board has the Paper look only, shared colour tokens, and the stock commend plate where Observer HUD had torn masks.

## `citadel_db_page_post_game_new.xml` (the page override)

- `page override`: Every pak path is under `detailed_postgame/`, so pak10's files are never mixed in. The only stock override is `post_game/citadel_db_page_post_game_new.xml`: the pinned stock page plus the `pg_loader.vjs_c` include and our `#ReplayScreen` (after `#GraphsScreen`), minus the Play Again flame `src`.
- `stock pin`: The validator checks the override against `observer_hud/stock-pin.json`. When that pin moves, port the stock change here by hand. A wrong include in this file breaks the whole page.
- `page ownership`: Only one pak can own that page, and the lower pak number wins. With pak01 (DLF) or pak10 (Observer HUD) also installed, their board shows. `-Install` warns when an installed lower pak ships the page. ShowRank's `citadel_db_post_game_scoreboard_new.xml` does not clash with it.

## `pg_loader.js`

- `boot`: The loader runs in the page context (`CitadelPostGameNew`). It loads `pg_board.xml` into `#ScoreboardScreen` (host `NSHost`) and `pg_replay.xml` into `#ReplayScreen` (host `RPHost`). It retries every 0.5 s, up to 40 times, until the screen exists.
- `flame`: The override drops the flame's `src` because a mod cannot compile that attribute, so the loader restores the video with `SetMovie`. It does so even when the board cannot load, with the same retry.
- `#ReplayScreen`: MATCH REPLAY is our own carousel screen, the last one (navclass `MatchReplay`), by user request 2026-12-20: "the nav bottom will have a new button and we will be on a new separate page". It is a pak11 feature and is not synced to Observer HUD.

## `pg_tokens.css`

- `pg_tokens.css`: `styles/detailed_postgame/pg_tokens.css` is the subset of Observer HUD's `oh_tokens.css` that `pg_board.css` uses (`@define oh*` colours, same names). `pg_board.xml` and `pg_column.xml` include it before `pg_board.css`, and the build compiles `pg_tokens.vcss_c`. A new colour used more than once goes in the tokens. Add it there under Observer HUD's name.

## `pg_damage_icons.js`, `pg_item_icons.js`

- `icon copies (rule)`: `scripts/detailed_postgame/pg_damage_icons.js` (ability English name to icon, for the breakdown) and `pg_item_icons.js` (item English name to icon) are generated in `observer_hud` and copied here byte for byte. Never edit them here: regenerate in observer_hud, copy again, rerun both validators.
- `generators`: The file headers name `make-damage-icons.py` and `refresh-stock.py`. A newer Observer HUD builds both tables with `refresh-stock.py`, under `oh_*` file names.
- `includes`: `pg_board.xml` includes both before `pg_board.js`, and the build compiles both to `.vjs_c`.

## `pg_board.js`

### Credit strip and release

- `NSCredit / MOD_VERSION`: A credit and donate strip, an intentional difference from Observer HUD, which has its own branding (user 2026-11-13). Do not sync it there. It is `#NSCredit` in `pg_board.xml`, `.NSCredit*` in the css and `MOD_VERSION` / `CREDIT_TEXT` / `DONATE_URL` / `openDonate` / `creditSet` in `pg_board.js`, each marked STANDALONE ONLY. It reads `DETAILED POSTGAME V<MOD_VERSION> BY HANTURAYA | DONATE` (Ko-fi, `ExternalBrowserGoToURL`) at the bottom centre, under the stock page-nav row. Only `#NSCreditDonate` is hittable.
- `release texts`: Bump `MOD_VERSION` for a release. The mod descriptions are `promo/gamebanana.html` and `promo/discord.txt` with `promo/discord_2.txt` (two messages, each under Discord's 2,000 characters). The version changelog goes to the repository's `docs/changelogs/<date>_detailed_postgame_v<N>_builds.txt` (Bulk Add) and `_discord.md` (`# [Update N](link)`), shaped exactly like the previous version's files there and the `gamebanana-mod-page-writing` skill.

### Stock-panel rules

- `graph tooltip (rule)`: Never write the stock graph tooltip's inline opacity. It beats the stock `.TooltipContainer` / `.TooltipVisible` rules, and the inherited inline `opacity: 1` kept the tooltip drawn after the mouse left the graph (user report 2026-10-29). The scan drops `TooltipVisible` after each synthetic hover and closes the last one with the column's stock `onmouseout`. Off the Graphs screen a leftover `TooltipVisible` is removed. Evidence: client.dll 6821 static RE, cross-checked with GPT-6 Astra (notes were in `.scratch/m1_research/notes.md`, not in this checkout).
- `row children (rule)`: Never reparent stock scoreboard row children (fatal live 2026-10-25: "Unable to find child 'ItemsContainer'"). Restyle them in place and create own panels inside the rows through `pg_column.xml`. Reordering within one parent is safe (`#CopyBuildButton`, live 2026-11-23).
- `ItemsContainer`: Never add children to it. The game rebuilds its children and drops foreign ones (live 2026-11-23).
- `styling stock panels`: Panels inside stock rows and on the stock page take no board CSS, so style them inline. A stylesheet would reach the page only through an include in the pinned page override.
- `#NSMatch copy`: The header `#NSMatch` copies the match id by dispatching the stock `CitadelPostGameCopyMatchID()` from itself (its page callback copies the page's id). If that throws, the laid-out `#NSCopyEntry` TextEntry is the fallback. Live 2026-10-29: the stock route copied `121685912`.
- `wake-up`: The board wakes on `CitadelMatchDetailsUpdated` and `CitadelPostGameSelectScreenIndex`, plus one check a second that reads only `PageVisible` while hidden (the `board:` budgets). Reopening a loaded match sent no event live, hence the check.

### Stat timeline

- `scanTimeline`: After the scan it reads every stock graph column, and hovering a strip over the lead graph shows the board at that column. Leaving restores the final board (user 2026-11-23). The graphs have 40 even columns (match 121685912, 23:47: one per ~36 s) and there is no per-minute data.
- `general graphs`: Souls, kills, deaths and healing come from these graphs in player mode. Their tooltip rows name a player only by colour (`#ColorBar` inline background-color = the graph button's `#PlayerColor`), because the row's hero image has no heroid (live 6864).
- `untwin`: Separates players who share a colour, using the running totals. Souls are guided by Souls by Source and kills by its Enemy Kills. Deaths and healing have no guide.
- `per-player graphs`: Souls by Source, Damage Breakdown (player and objective damage), Damage Dealt by Type and Damage from Players are picked per player. The pick is asserted at every column because one pick's last columns read another player's live (2026-11-23). A drifting player is read once more, then left out (final, dimmed).
- `assists and other final-only stats`: Assists have no graph, so they stay final and dimmed while hovering, and the row name gets `(FINAL)`.
- `healRead`: The Healing graph has no barrier (hero 87: 22,671 + 1,214 = 23,885), so the row reads `HEALING (NO BARRIER)` while hovering, and only when that graph was read.
- `Healing by Type`: Do not use it. It is not the player's healing for every hero (hero 84: 5,349 against 865).
- `E2E`: `verify-timeline-live.js` checks the `[DPS] data timeline` lines against the deadlock-api metadata (kills and deaths exact from `death_details`).
- `NSBest on hover`: On a hovered column the best-of-12 stars (`NSBest` + `NSBest_<key>`) move to that column's highest players, and assists keep the final ones. No rule may colour every hovered value (`.NSAtTime .NSCellValue`): it painted over the stat colours of the stars (user 2026-11-23).

### Damage breakdown

- `setView / renderDamage`: The DAMAGE BREAKDOWN button swaps the stats for each player's Damage Dealt by Type. The view is kept for the next match and is not saved.
- `onBreakdownKey`: The key is fixed at Ctrl+Shift+F8 because this fork has no editor. F10 is not an option: Ctrl+Shift+F10 never reached Panorama (live 2026-12-04).
- `validator`: The `board: the damage breakdown ...` check ports Observer HUD's check of the same name without the editor parts.

### Card buttons, items and slots

- `#CopyBuildButton`: The stock Create Build button (last child of the row's `.PlayerRow`, C++ builds a local unpublished build from the player's purchases) is moved to the front of its own parent and floats at the portrait's top right while the card is hovered. The commend button floats top left (user 2026-11-23).
- `commend`: Stock shows it only with `.CanCommendPlayers`, in a match the viewer played (log `commend: offered` / `not offered`). Test it on one of your own matches.
- `scanItemNames`: The stock row always has 12 CitadelModIcon panels, empty slots included. An icon carries no item id or name (probe `live/20261123-item-icons-probe-6864.log`) and an empty slot's icon has none of isWeapon/isArmor/isTech. Hovering an icon fills the stock `CitadelModDetailsTooltip` with its name one frame later, so the scan hovers each one with the `TooltipManager` layer at opacity 0.
- `checkFlex`: 9 slots are open, plus one per enemy Walker killed (`Citadel_FlexSlotUnlockedSlot02-04`), read from the lead graph's lane objectives (tier2, by killer team). No locks are drawn if somebody ends with more items than their team's slots, a Walker falls in the first minute, or it is Street Brawl (every player on the same souls). Street Brawl's lane objectives read as Walkers at 0:01 (live 136872372: 71 items, 25 empty slots, framed, no locks).
- `paintSlots / placeIcons`: The cells are the stock icons, reordered within their container (the stock order comes back on teardown): items owned at that moment in the order bought (stock order while there is no time), then the blanks, locks on the last ones.
- `slotCell`: A blank is the icon's `modIconContainer` at opacity 0 plus an empty-slot frame (`NSSlotCell`, first child of the icon, full size: a 0 px box with `overflow: noclip` drew nothing), with the stock lock image (`NSSlotLock`, no box: user) when locked.
- `wantBuys / applyBuys`: Purchase times are not in the client. The save page's op `it` fetches deadlock-api match metadata. It is asked only on the first hover of the lead graph or of a player's items, cached per match for the session and retried after a minute when it failed. `#NSBuyNote` under FINAL ITEMS says when the match is too new or deadlock-api was not reached.
- `item ids`: An id is the MurmurHash2 (seed 0x31415926) of the class name. `scripts/gen-item-names.js` writes the class names into the save page. Run it after a patch adds items. Live 137998268: 125 items + 19 empty read (the metadata's kept items), extra slots 2/3, 125/125 items timed after the first hover, purchase order kept.
- `recountItems / retryItems`: A first item read can run before the stock rows and tooltip names are filled, and caching it (`namesGen`) left empty boxes in real games (user 2026-12-10). A bad read (no icons, no names, or an item-class slot with no name) is retried up to 5 times, 1 s apart, from the check loop (`retryItems` in `step()`), and `CitadelMatchDetailsUpdated` resets the count. A slot with an item class shows even without a name. The late-fill timing is not seen live yet. A read that names no more items than the one before is final: Street Brawl always leaves a few unread, and five repeats hid every item card for up to a minute (2026-12-24). The read waits while MATCH REPLAY shows: a map drag loses the cards' mouseouts (121 items read without a drag, 8 with one).
- `itemsLeft`: The item tooltip closes only on the icon's native `onmouseout`, which never comes when the page hides under the mouse, so it stayed up into the next game. `itemsLeft` dispatches `onmouseout` and drops `TooltipVisible` on page hide, screen change, teardown and `NSStop`. Live: hover an item, press Esc, the tooltip is gone.

### Row stats

- `ROW_FAMILY / cycleRow`: A click on a row name turns that row through the stats of its kind, right click goes back (user 2026-11-23, a GameBanana request for Statlocker's Match Summary views). No stat is in two kinds, so no two rows show the same one.
- `presets`: The MORE menu of presets (BASE STATS, EFFICIENCY, ...) was removed as confusing (user 2026-11-23). A save holding a preset layout falls back per row to the row's scoreboard stat.
- `saved rows`: The rows are saved in the hpv2-store page `dps/v1` (`prefs*`). They are read again on the next show or click until a read is answered. A row clicked before the answer keeps its change while the others take the saved stat, and nothing is written before a read was answered.
- `KEY_INFO / paintCells`: Per life divides by max(deaths, 1) like Statlocker. Damage taken comes from the Damage from Players graph and reads 10-28 % above deadlock-api's `player_damage_taken`. Heal prevented, accuracy, last hits and the like are not readable in the client (probe `live/20261123-row-variables-probe-6864.log`).
- `missing values`: A stat the graphs never give reads "-" once no graph read is pending (`graphsPending`), and "..." only while one is.
- `rowHint`: "CLICK A ROW NAME TO SWAP" (`#NSRowHint`, user 2026-11-23) shows over the row names until the player clicks one. It stays hidden until the save page answers or gives up, so it never flashes for a player who knows. A save written after a click carries `clicked: true`, and an older save counts as clicked when its rows are not the scoreboard's. With no answer it shows until a click.
- `rowPips`: Hovering a row name shows one bar per stat of its kind on the middle of its bottom border, the shown one lit (user 2026-11-23). `#NSRowPips` is one strip outside the row-name column's flow, its y set per row from the 38 px row height. Live 2026-11-23: HEALING showed three bars, the first lit.
- `healingWithBarriers`: HEALING is healing + barriers (`{i:player_healing_healing}` + `{i:player_healing_barriering}`), as Statlocker and deadlock-api count it (user 2026-11-23). The stock `{i:player_healing}` also takes off self-damage (match 137998268: Shiv 4,544 - 1,833 = 2,711, Lady Geist 34,686 - 18,118 = 16,568). The stock AwardHealing star follows that number, so the board works out its own heal star. Every other scoreboard number matched Statlocker for all 12 players.
- `Street Brawl`: Row 1 is hidden by slot (`NSSlot0`), whatever stat it shows.
- `closing the page`: Closing mid-hover restores the final board. Closing while the graphs are read drops the board, because a hidden graph reads nothing, so the next show reads them again.

### Footer toaster and lead graph

- `footOn / footOff`: While the board is shown (frame `NSOn`, Scoreboard screen focused, page visible) the stock footer's `.CarouselNav` (arrows and dots) and `#ReplayButton` are hidden and pop in like a toast: up 28 px with an overshoot and a fade, out after a 0.5 s grace (user request, kept in sync with Observer HUD). When the board first shows they appear for 5 s so the player learns they are there. Off the board `footOff` writes the stock values back over every inline style. `#PlayAgainButton` and `#NSCredit` are not touched. One scheduled check runs per transition, with no polling.
- `foot events`: `FooterBar` / `FooterBarMid` are `hittest=false` and never get `:hover`, so the events also sit on `FooterBarBR` (the REPLAY button's parent, which leaves the stock button's own events untouched). The hide checks `BHasHoverStyle`.
- `footOn`: the stock nav and REPLAY button are hidden on the Scoreboard and MATCH REPLAY, and only the mouse on the donation strip's text slides them up (user 2026-12-24). No zone along the bottom, no intro, and DONATE does not count. Until then an 80 px strip (`#NSFootZone`) and a 5 s intro did it.
- `footMove`: hidden is opacity 0 and 100 px down. With the move alone the nav was never drawn again: a panel moved out of its parent's box at full opacity stays undrawn once back (live 2026-12-24).
- `footWatch`: reads `#ReplayScreen`'s `Focused` class every tick off the Scoreboard (one call a second, `BUDGET_BOARD` 13). Two cheaper ways failed live on 2026-12-24: a click on the nav's own icon sends no screen pick, and a panel put into `CustomUIConfig()` by `pg_replay.js` never arrived.
- `FOOT_DROP_PX`: The drop is only 28 px so that, if the hit box follows the transform, part of the hidden nav stays on screen.
- `footer live checks`: After a change, check that the stock values restore arrows, dots and REPLAY exactly, that the inline `cubic-bezier` is accepted and that `FooterBarBR`'s hover area is not larger than it looks.
- `geometry.chartW / geometry.tagX`: The plot (`geometry.chartW` = `.NSGraphMid` = 1588 px, the 1600 px background less a 12 px inner pad) spans to the background's right edge. The end tag (`#NSGraphEnd`, user request) is at `geometry.tagX` = 1604, outside the background, at the last point's height. The end time label is kept on the background.
- `#NSGraphOver / placeEndTag`: A tag past `.NSGraph`'s box was never drawn (live 2026-12-10, [why](#mistakes-not-to-repeat)), even with `.NSGraph` and `.NSGraphDraw` noclip and no ancestor up to `.NSBoard` clipping, so it lives in `#NSGraphOver`, placed from `#NSGraphDraw`'s window position and scale. It shows at the end of the reveal and on `footOn`, and hides with the graph in the damage view and on `footOff`.
- `geometry.over / fitNeed`: The board is widened by 84 px a side for the overhang. Below 1784 virtual px the frame scales, so 16:10 at 1728 scales to 96.8 %.
- `#NSGraphAxis`: A souls axis in the same layer, 56 px wide and 8 px left of the paper (inside `geometry.over`), placed with the tag (user 2026-12-10, "like the in-game"). Five right-aligned labels at full and half scale each way and 0, in K (`20K`, `2.5K`, `0`, user: "in k like 20k for more minimalism"), Radiance 13 px. 0 is the light grey of the stock Graphs screen's axis (`.YAxisLabel` #CCCCCC), as are the time ticks, and the labels on each side are tinted for their team.
- `overOpacity`: Hovering the graph hides the end tag, because the hover chip already gives the lead at the cursor (user 2026-12-10: "does not overload the information"). It returns with the final numbers (`restoreFinal`). The axis stays.

### Console

- `[DPS] lines`: Console lines use `[DPS]`. The `[DPS] data` lines are the E2E artifact, one line per item because console.log cuts a `$.Msg` near 2 KB.

## `pg_replay.js`

Why MATCH REPLAY (`pg_replay*`, the map, the shader and its relay ops) is as it is: [REPLAY-DECISIONS.md](REPLAY-DECISIONS.md).
Its engine facts, failed approaches and behaviour notes are there.

## Mistakes not to repeat

- Line endings: `pg_board.js` and `pg_board.css` are CRLF (some lines LF). Never split on a detected newline and rejoin. Edit with exact-match replacements, and give multi-line Python literals the file's own line ending (a `\n` literal silently fails to match a CRLF file). A rejoin once deleted a chunk of `pg_board.js`, which came back by decompiling the built pak (`Source2Viewer-CLI -d` on `dist\...\pak11_dir.vpk`).
- A panel past its parent's box inside the fading frame (`NSFrame` / `NSGraph` opacity animations) is laid out but never drawn: margins, transforms and `overflow: noclip` do not help. Put it in a layer of the board root (`#NSGraphOver`) and place it from `GetPositionWithinWindow()` and `actualuiscale_x`.
- A layer outside the frame is not hidden by the frame's states. Gate it on the board being shown (`tagOn`), the reveal, the view and the hover, and hide it at teardown and on page hide.
- Hover on a hidden (opacity 0) stock panel never fired live. Use an own hit strip ([footStrip](#footer-toaster-and-lead-graph)).
- When restoring stock styles, write the stock values back explicitly. A null write left opacity 0, which leaves the panel hidden.
- Validators only prove the source. Verify every visual change live (screenshot zoom on the changed area) before reporting it done.

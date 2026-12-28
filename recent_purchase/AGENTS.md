# AGENT GUIDE: recent_purchase

Project type: Source 2 Panorama UI mod (quickbuy cost tracker).
Primary output: compiled assets in `../recent_purchase_compiled/` → `pak81_dir.vpk`.

## Description
Enhances the Deadlock quickbuy queue HUD with a **Total Cost** summary and
**per-item remaining souls** display. Original item costs are preserved; the
mod adds a `/` divider plus a remaining-cost label, e.g. `$3,200 / -800`.

Build scripts copy this guide into `recent_purchase_terser/`. If this file is
read from the terser folder, treat that folder as generated staging output and
patch `recent_purchase/` instead.

## Stock Base

Stock files come from SteamTracking/GameTracking-Deadlock, client **6942** (Dec 22 2026), commit
`e4e5789b1e477ef35f3105e1756b0706704763d3`, under `game/citadel/pak01_dir/`. 6942 changed the hero shop
CSS (Christmas broker) and moved the quick-buy bar in `styles/hud_quickbuy.css` (390px -> 500px, with the
shop open 90px -> 290px); the layouts are unchanged. Client **6905** (Dec 10 2026,
`37c2518b18fb51058f81f08dbe153e1a8cfa2e63`) changed only `styles/hud_quickbuy.css` (with the shop open
540px -> 90px); the layouts and hero shop CSS had not changed since client
**6871** (Nov 26 2026, `77b862290ad3050cafd2e9c3f47e0532e9d6dcfd`). Before that the base was the Sep 29-30
2026 files (6711 layouts and quickbuy CSS, `cc57a5a4117382375d0c1189873474ce4b901260` for the hero shop
CSS). Verified at 6871: the built VPK decompiled with Source2Viewer-CLI 21.2 differs from the 6871 stock
only in the mod's own lines and the `.vcss_c` suffix.

Checked on client **6965** (Dec 25 2026): the two layouts and two stock stylesheets equal the mod's copies
apart from the mod's own lines and header comments, and `RECIPES_RAW` equals the component lists in
`abilities.vdata` (64 upgrades).

- `panorama/layout/hud_quickbuy.xml` and `hud_quickbuy_entry.xml`: stock layout plus the mod additions listed below. Refresh with a three-way merge (`git merge-file ours base theirs`: local file, old stock, new stock). `hud_quickbuy_entry.xml` was unchanged between 6711 and 6871.
- `panorama/styles/hud_quickbuy.css` and `citadel_hud_hero_shop.css`: copied **verbatim** to `panorama/styles/base/` (only the imports carry `.vcss_c`). Replace them wholesale on refresh; never put mod rules there. The top-level files with the same names hold the mod's own rules.

Upstream decompiles includes/imports as `.vcss`; local copies keep the compiled `.vcss_c` suffix. Image URLs (`.vtex`, `.vsvg`) stay as upstream writes them.

## Build

Preferred full build from the repo root (no deploy; the packed VPK stays at `pak81_dir.vpk`):

```powershell
$env:DOTNET_ROLL_FORWARD = 'Major'   # the sr2compiler wrapper needs it on machines without the old runtime
powershell -ExecutionPolicy Bypass -File build_recent_purchase.ps1 -SkipDeploy
```

Parameters: `-SkipDeploy` stops after packing; without it the VPK is copied to `-AddonsDir`
(default `F:\SteamLibrary\steamapps\common\Deadlock\game\citadel\addons`). Pass `-AddonsDir` when the
game lives elsewhere.

The script first runs the type and lint gates (`gates.json`, `tsconfig.json`, `globals.d.ts`; see
`../tools/gates/README.md`, run alone with `node tools/gates/run.js recent_purchase`). `getItems` and
`applyLabels` are above the complexity limit and have a ceiling in `gates.json`: they may not grow.
The script then compiles the runtime with Closure ADVANCED into `recent_purchase_terser/`,
compiles that copy to `recent_purchase_terser_compiled/`, syncs `recent_purchase_compiled/`,
and packs `pak81_dir.vpk`.
It runs `recent_purchase/scripts/validate-queue-costs.js` on the readable source and again on the
Closure output, and fails the build if either run fails. The check loads the runtime into a mock
quickbuy HUD and asserts TOTAL, per-item remaining souls, recipe deduction, sell credit,
unchanged-write behavior, a queue that changes between ticks (souls, order, removals, reused and rebuilt
entries) and the team-chat click. Run it alone with `node recent_purchase/scripts/validate-queue-costs.js [script.js]`.

Closure ADVANCED renames dot properties that are not in the externs. Never mix `obj['key']` and
`obj.key` for the same property: this once made every item cost read as 0 in the shipped VPK while
the readable source still worked.

Manual commands:

```powershell
# Source/debug compile only
& ".\sr2compiler\New folder.exe" "$PWD\recent_purchase"

# Pack + deploy (single-file VPK)
& ".\vpk cli\vpkeditcli.exe" "$PWD\recent_purchase_compiled" -o "$PWD\pak81_dir.vpk" -s --no-progress
cp ".\pak81_dir.vpk" "F:\SteamLibrary\steamapps\common\Deadlock\game\citadel\addons\pak81_dir.vpk"
```

## Source Files

| File | Purpose |
|---|---|
| `panorama/scripts/recent_purchase_queue_costs.js` | Core logic. 50ms polling loop, cost parsing, recipe component deduction, sell queue credit, total cost sum, per-item remaining souls, and click-to-team-chat need messages. |
| `panorama/layout/hud_quickbuy.xml` | Stock layout plus script include and `#RecentPurchaseCostSummary` after `.BuildOrderLabel` inside `.QuickbuyQueueOuter`. |
| `panorama/layout/hud_quickbuy_entry.xml` | Stock entry layout plus `#RecentPurchaseCostDivider` and `#RecentPurchaseDeficitLabel` inside `.CostPanel`, `id="goldIcon"` on the cost icon, and `hittestchildren="true"` on `.NamePanel` so the remaining label is clickable. |
| `panorama/styles/hud_quickbuy.css` | Imports `base/hud_quickbuy.vcss_c`, then mod overrides: queue positioning, total cost box, divider/remaining-cost label styling. |
| `panorama/styles/citadel_hud_hero_shop.css` | Imports `base/citadel_hud_hero_shop.vcss_c`, then the `#RecentPurchasesPanel` position: right of the stat rings, above the inventory, below the last shop tab even when the list is full (stats and rings overlapped it before). Check 16:9 and 16:10 after a change. |
| `panorama/styles/base/*.css` | Verbatim stock copies; see Stock Base. |

## Architecture

- **Recipe components**: `RECIPES_RAW` maps 64 upgrade items to prerequisite components by item token (e.g. `upgrade_titan_round` -> `upgrade_clip_size`; the English names are in the comments). Rows only expose the translated `#ModName` text, so `initRecipes` asks `$.Localize("#<token>")` for each name and matches on that. `canon` lowercases and drops soft hyphens (German) but must keep every letter: Cyrillic and Chinese names were erased by an a-z filter before. Indonesian gives `Spirit Rend` and its component one name, which is why a component never takes off more than the item costs. Played in English, German and Russian at 6965. Source of truth: every `m_vecComponentItems` entry in upstream `scripts/abilities.vdata`, named through `resource/localization/citadel_gc_mod_names/citadel_gc_mod_names_english.txt`. Keep the table an exact mirror of that data, including the three items disabled in vdata (`Aerial Supremacy`, `Apex Combat`, `Timeless Emblem`); they never appear in the queue.
- **Cost math per tick**:
  1. Parse base cost from `#ModCost` text
  2. Deduct prerequisite costs for earlier queued items
  3. Apply 50% sell-queue credit only to the net total; queued sale proceeds are not spendable yet
  4. Incrementally subtract current souls per queue position
  5. Write remaining to `#RecentPurchaseDeficitLabel`
  6. Attach a click handler to the remaining label that can team-chat `Need X more for item`
- **Total summary**: total is the effective queue cost after recipe deductions and planned sell credit, clamped to 0. Per-item remaining souls use current spendable souls only.
- **Panel caching**: `_totalLbl`, `_queuePanel`, `_sellPanel` cached with `.IsValid()` check each tick. Dynamic quickbuy entries are traversed every 50ms in visual order into reused item records; their child references are cached on each entry and reacquired when invalid. Cost math and label writes run only when queue membership/order, item name/cost text, sell queue, child refs, or gold change. Each deficit label gets one `onactivate` handler that reads its current `_lastChatMsg`.

## Team Chat

A click on a remaining cost sends `say_chat_team`, waits until `ChatTargetLabel` reads a team target twice,
then writes `Need X more for <item>` into `ChatInput` and submits it.

- If `ChatInput` still holds text, send nothing and leave it.
- The cost label uses `onmouseactivate` and `SetAcceptsFocus(false)`. With `onactivate` it must accept focus, and Panorama
  passes the focus of any click on the row to it: Esc then stops closing the shop, also after reopening it, and an open
  chat box empties itself. `onactivate` without focus never fires. All three seen in game at 6965; stock rows take no focus.
- On `new_player_basics`, `say_chat_team` opens the box as `To (PARTY):`, so test clicks go to the real party chat.
- Never post to all chat. The label is translated, so compare with `$.Localize("#citadel_chat_placeholder")`;
  `(ALL)` only matches the English client.
- The helper is a smaller copy of the one in `buff_timer_virgin`. Check a chat fix in both.

## DOM Traversal Order (Critical)

The stack-based item collection in `getItems()` must preserve DOM top-to-bottom order. Push children in **reverse** to counteract LIFO pop:

```javascript
for (let i = n - 1; i >= 0; i--) stack.push(p.GetChild(i));
```

Forward-order push (`0..n-1`) reverses queue order, causing the wrong item to receive remaining-souls attribution.

## Visual Style Rules

- **Total cost box**: `#RecentPurchaseCostSummary` at top of queue. `background-color: #00000040`, `border: 1px solid #ffffff15`, uppercase `"TOTAL"` label.
- **Per-item remaining**: `#ModCost` is **never overwritten**. Remaining is displayed via `#RecentPurchaseDeficitLabel`; while more souls are needed, the deficit label, base cost, and gold icon use `NEED_COLOR` (`#d64259`). When covered, the label shows `0` and uses `OWNED_COLOR` (`#66ffd9`).
- **Font parity**: Remaining cost and divider use `font-size: 16px; font-weight: bold; vertical-align: center;` to exactly match `#ModCost`.
- **Rows marked for sell**: the layout starts the divider and deficit label at `visibility: collapse`; `styleMoneyLabel` shows them on rows the script prices. Rows in `#QuickbuySellQueue` are never priced, so they show no ` / 0`.
- **Divider**: The current design intentionally uses `#RecentPurchaseCostDivider` with text ` / ` between base cost and remaining amount.

## Anti-Patterns

- **Do not overwrite `#ModCost`** — always write to `#RecentPurchaseDeficitLabel`.
- **Do not remove `hud_quickbuy_entry.xml`** — the remaining souls labels live there. The base game entry layout does not have them.
- **Do not remove `#RecentPurchaseCostDivider`** — the current layout depends on it for the `$cost / remaining` presentation.
- **Do not remove the click handler on `#RecentPurchaseDeficitLabel`** unless replacing the team-chat flow deliberately.
- **Do not assume `FindChildTraverse('QuickbuyQueue')` returns items in visual order** — always traverse and collect explicitly.

## Validation

1. Compiled output exists in `recent_purchase_compiled/panorama/...`
2. No script errors in Panorama debugger (`F7`)
3. Total cost panel visible when shop open
4. Per-item `/ -X` appears in red when more souls are needed, same font size as base cost
5. First queued item gets reduced first as souls increase
6. Clicking a remaining cost posts to team chat and the chat box closes; a typed draft
   stays and nothing is sent; Esc closes the shop after any click or drag in the queue

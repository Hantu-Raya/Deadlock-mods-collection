# HP Colors v3 spec

What v3 does and the contracts it keeps. Terms: [GLOSSARY](../GLOSSARY.md). Design: [ARCHITECTURE](ARCHITECTURE.md), [ADRs](adr/). What is proven in game: [LIVE-VERIFIED](LIVE-VERIFIED.md).

## Scope

v3 customizes Deadlock's world healthbars and the player's own health bar. One settings table describes each setting once; the defaults, share-code format, saved-record format and menu are generated from it. The renderer works out what each bar should look like from what it reads off the panel and the settings, writes only the differences, and restores stock values exactly on release. The editor is in Deadlock's ESC menu, organised by part of the bar with enemy and ally side by side, with Basic/Advanced folds, search and a live preview drawn by the real renderer.

## User Stories

Bars

1. As a player, I want enemy hero healthbars in my chosen colors, fixed or blended by health, so that I can read enemy health at a glance.
2. As a player, I want ally hero bars to have their own independent settings, so that I can tell allies from enemies.
3. As a player, I want healing, damage-delta, shield, Rat King barrier and deferred-damage colors per side, so that health changes are easy to see. Deferred damage (Shiv's Bloodletting, Nurse Harrow's Vapors) is the engine's `#unit_healthbar_deferred` layer, stock orange rgb(232, 127, 61) on every side; its color applies to hero bars while that side's custom bar colors are on and to objective bars while the side customizes them; neutral camps keep it stock, and the OLD box grid does not draw the layer.
4. As a player, I want to set bar width, height and position in pixels, so that the bar sits where I want it.
5. As a player, I want the bar outline on by default with stock per-relation colors, and optional custom enemy/ally outline colors, thickness and opacity, so that bars stand out.
6. As a player, I want to hide enemy or ally healthbars while health keeps updating, so that I can declutter.
7. As a player, I want the game's own HP number moved next to the bar with my font, size, colors, offsets and outline, so that I can read exact health.
7a. As a player, I want the custom HP number to show health as a percent of max health too (`200 / 10%`), or the percent alone, per side, so that I can read how hurt a hero is whatever their max health ([ticket 51](../../_archive/hp_colors_rewrite_v3/issues/51-hp-percent.md)).
8. As a player, I want hero names with my own color, size, offset, outline and alignment, so that names fit my layout.
9. As a player, I want everything I turn off to look exactly like the base game, so that the mod never leaves half-styled bars.

Indicators

10. As a player, I want health lines and pips with custom color and opacity, so that I can count health chunks.
11. As a player, I want a kill marker at a health threshold on enemy bars, so that I know when an enemy is killable.
12. As a player, I want enemy level badges and ultimate icons placed relative to the bar, so that I can track power spikes.
13. As a player, I want enemy and ally stamina as arrows, circles or boxes with custom or team color and size, and a low-stamina color at or below a charge threshold, so that I can see dash availability ([ticket 35](../../_archive/hp_colors_rewrite_v3/issues/35-team-and-low-stamina-colors.md)).
14. As a player, I want low-HP pulse effects on bars and HP text, so that low enemies catch my eye.
15. As a player, I want pickup and rejuvenator indicators and topbar pickup/ultimate timers, so that I can track objectives and enemy ultimates. Pickups on health bars keep the game's status-effect size and gaps, so they stay one row with the other status effects (*Top bar pickup icon size* and *Top bar pickup spacing* size only the top-bar icons), and the pickup offsets move the whole status-effect row, which also follows the bar offset and never moves above its native place.
15b. As a player, I want to enlarge single status effect icons above hero health bars, such as Haze's Fixation stacks, each with its own size slider, and see the edited icon in the preview beside the others, so that I can read the stacks that matter to me ([ticket 52](../../_archive/hp_colors_rewrite_v3/issues/52-status-effect-sizes.md)).
15a. As a player, I want a soul pill on each enemy hero's bar showing what my solo kill on them would pay me, matching the game's kill popup, so that I can pick high-value targets, and I want to move, size and tilt it ([ticket 50](../../_archive/hp_colors_rewrite_v3/issues/50-kill-bounty.md)).

Units

16. As a player, I want to opt neutral camps and objectives into custom colors, each gate off by default, so that I can style them only when I want. Customized unit bars keep the game's layout (never moved into the hero motion frame; no size, offset, BAR STYLE, outline, lines, shake or HP TEXT placement): objectives take the side's bar, damage, healing, shield, Rat King barrier and deferred-damage colors and its bar pulse; neutral camps take the neutral fill and enemy damage delta colors; their HP number shows by default (stock) or always, at the stock spot or at its own offset and tilt (record v17 slots 199-203). Other NPC bars are never customized (slots 152, 153 and 198 are retired).
16a. As a player, I want each camp size and building type to have its own colors and line opacity, so that I know at a glance what I am shooting at. A type follows all camps / all objectives until its *Own colors* is on; the first matching class decides (guardian `boss_tier1`, walker `boss_tier2`, base guardian `boss_barracks`, shrine any other building). `neutral_vault` and the patron (`boss_tier3`) have no floating HP bar and no type. Outline, text style and a pulse for camps are not part of it ([ticket 54](../issues/54-colors-per-unit-type.md)).
17. As a player, I want unknown or ambiguous units left stock, so that the mod never mislabels a unit.

Styling extras

18. As a player, I want bar styles V1, V2 and OLD (100-HP pip grid), so that I can choose the look I like.
19. As a player, I want damage shake with adjustable strength, and tilt for names, HP text and the rejuvenator, so that I can tune motion and angle.
20. As a player, I want SHOW BOUNDS to outline bar canvases while I edit, so that I can see placement limits.
20a. As a player, I want a COLORBLIND tab (after UNITS) with protanopia, deuteranopia and tritanopia switches that I can mix, so that I can see the whole screen as that color blindness does. Each switch sends the game's `r_colorblindsim_fullscreen_weight_<type>` (client, release-only flags; mode 1 and render method 3 are the game defaults) as `1`/`0` through `CitadelConCommand`. It is never a setting: the game state is kept on the top panel for this game (the game cannot be read back, so a switch shows what was last set here), and the choice is saved as the bundle's personal `colorblind` list (known type names only; never in shared codes or presets; kept by REPLACE ALL). The game resets these convars on every launch, so the first store load in a game sends the saved types again; a choice made in that game before the store loaded wins and is saved ([ticket 44](../../_archive/hp_colors_rewrite_v3/issues/44-colorblind-view.md)).
21. As a player, I want to color my own bottom-HUD health bar (off, team or custom), so that it matches my healthbars.
21a. As a player, I want the old separate shield bar back on my own HUD, with a white bar and HP number that leave the shield and a Rat King barrier out (the barrier gets the old spirit-shield bar in the Rat King colour), so that my health reads like it did before the September 2026 update ([ticket 38](../../_archive/hp_colors_rewrite_v3/issues/38-old-shield-bar.md)).

Menu

22. As a player, I want the HP Colors menu inside ESC with pages Bar, HP Text, Name, Indicators, Icons, Units and Presets, so that settings are grouped by what they change.
22a. As a player, I want a NEW tab like the game's, listing what an update added and marking the new settings, so that I can find them ([ticket 36](../../_archive/hp_colors_rewrite_v3/issues/36-new-tab-and-retired-low-empty.md)).
22b. As a player, I want a "!" beside HP COLORS in the Escape menu while a newer release exists, checked each time I open the Escape menu, so that I notice updates without opening the editor ([ticket 33](../../_archive/hp_colors_rewrite_v3/issues/33-update-notice.md)).
23. As a player, I want enemy and ally settings side by side on each page, so that I can compare and match them.
24. As a player, I want Basic settings visible and Advanced ones folded, so that the common settings are easy to find.
25. As a player, I want a search button that shows matching settings from every page and lets me edit them in place, so that I find a setting without knowing its page.
26. As a player, I want search to match setting names, help text and keywords, so that "red" or "number" finds what I mean.
27. As a player, I want a preview bar in the menu that follows the page I am on (hero, neutral camp, objective), so that I see a change without closing ESC.
28. As a player, I want an HP slider and a damage/heal play button on the preview, so that I can check colors at any health and see feedback effects.
29. As a player, I want the menu to look like Deadlock's own ESC menu, so that it feels native.
30. As a player, I want offsets and sizes shown in pixels everywhere, so that numbers mean the same thing on every row.
31. As a player, I want Undo for my edits, with a slider drag counting as one step, so that I can back out of mistakes.
32. As a player, I want to reset a page with a confirmation, so that I can start a section over.
33. As a player, I want the native color picker with hex entry, so that I can pick exact colors.

Presets and scopes

34. As a player, I want to save, apply, rename, reorder, copy, delete, hide and restore up to 128 presets, so that I can keep several looks.
35. As a player, I want presets routed by hero (a hero-to-preset map plus a default), so that each hero can have its own look.
36. As a player, I want ability signature-tier conditions on settings, so that bars can change with my ability upgrades.
37. As a player, I want hero detection to run automatically, so that hero presets apply without manual switching.

Saving and sharing

38. As a player, I want my settings and presets saved across restarts on this PC, so that I set things up once.
39. As a player, I want pasting an HP Colors v2 settings code (HPCR2) to show "This is an HP Colors v2 code; v3 cannot read it.", so that I know why nothing changed ([ADR 0007](adr/0007-drop-v2-import.md)).
40. As a player, I want the same message for a v2 preset bundle code (HPCRP1), so that no v2 code half-imports.
41. As a player, I want to copy and paste v3 settings and preset codes, so that I can share looks.
42. As a player, I want a save from a newer v3 version loaded as far as this version understands and never overwritten, so that downgrading does not destroy my settings.
43. As a player, I want a code from a newer v3 version imported as far as possible with a warning, so that I know some settings were skipped.
44. As a player, I want a clear message when a preset bundle is too big to export or save, so that nothing fails silently.
45. As a player, I want saving to show its status (saving, retrying, unavailable), so that I know whether my changes are kept.
46. As a player who used HP Colors v2, I want v3 never to read or write my v2 save, so that going back to v2 loses nothing.

Maintainer

47. As the maintainer, I want to add a setting through the settings table so that the menu, codes and saves follow automatically; prose documentation is maintained separately.
48. As the maintainer, I want a debug build with boot, save and timing logs, so that I can diagnose live problems; the release build stays silent.
49. As the maintainer, I want the build to fail when pinned game styles, hero data or overridden layouts drift, so that game updates never drift silently.
50. As the maintainer, I want a per-bar operations ceiling enforced by tests, so that performance cannot regress unnoticed.
51. As the maintainer, I want a short agent guide, a glossary, an engine-facts file and a live-verified ledger, so that docs stay readable and never claim untested behavior.
52. As the maintainer, I want the QOLLOCK and ShowRank builds to inject the same generated menu, so that no menu is ever copied by hand ([ARCHITECTURE](ARCHITECTURE.md#variants)).
52a. As a player, I want to move a hero's whole HP with one pair of sliders, so that bar, name, numbers and icons stay together, and, in the window edition, stay whole outside the stock canvas ([ticket 53](../issues/53-canvas-window-and-whole-hp-position.md)).

## Implementation Decisions

Modules (deep modules, small interfaces):

- **Settings table**: `settings/schema.json` declares each setting's key, stable slots, type, bounds and step, default, side, page, basic/advanced level, unit, help and keywords. Generation produces defaults, validation contracts, codec slots, menu rows/layouts, search index and element-id list, not a documentation settings table. Generated id and slot lists are committed so changes review as data.
- **Settings model**: side-aware values live in `settings.side.enemy` and `settings.side.ally`, shared values in `settings.shared`; flat setting-cell keys exist in the codec slot table. One default set.
- **Record codec**: every save and code carries a record version; the body is a sparse diff against that version's defaults. A default change means a new version plus an upgrade step, never a second baseline. Unknown keys from a newer version are ignored on load; slots of a removed setting are listed in `record.json` `retiredSlots`, skipped on load, never written and never reused ([ticket 36](../../_archive/hp_colors_rewrite_v3/issues/36-new-tab-and-retired-low-empty.md)); a newer save is never overwritten; a newer code imports with a warning. Hero keys this build does not know are kept in bundles and never applied. Presets capped at 128; export refuses bundles over the 32,768-character paste box and saving refuses past the 192,000-character store, both with messages. Share-code prefix `HPC3`.
  Wire format from record v6 uses flat `[slot,value,…]` sparse diffs (including preset diffs) to keep settings codes short (cap 8192 characters since record v25, 4096 before: the cap came from v2's paste field, v3's takes 32768); paired v1–5 input remains accepted. Runtime diffs remain pairs, with the same validation, unknown-slot projection and future-save protection. Record v7 adds timer fields and v8 adds the five unit gates plus neutral fill color, v9 adds bar style and the OLD name lift, v10 adds damage shake, shake strength and the name/HP-text tilts, v11 adds the own-HUD health color mode and color, and v14 adds the Amber/Sapphire team colors, the HP-number team-high toggle, ally stamina and low stamina ([ticket 35](../../_archive/hp_colors_rewrite_v3/issues/35-team-and-low-stamina-colors.md)), v15 the separate own-HUD shield bar, v16 the name color source, v17 the neutral HP number (retiring slots 152, 153 and 198), v18 the objective HP number, v19 the kill bounty and v20 the deferred damage colors, through boundary promotion without changing this wire. Appending an enum option (HP color source Team colors in v14) needs a record-version bump but no `defaultChanges`: older readers skip the new value as newer data.
- **v2 codes**: a pasted code containing `HPCR2` or `HPCRP1` is refused with "This is an HP Colors v2 code; v3 cannot read it." v2 saves are not read ([ADR 0007](adr/0007-drop-v2-import.md)).
- **Storage bridge**: connects the editor to the hosted page under the [storage contract](#storage-contract) ([PLAN D8](../../_archive/hp_colors_rewrite_v3/PLAN.md#d8-storage-same-page-same-protocol-version-new-capability)).
- **Renderer**: `facts(panel)` reads classes, lineage and measured layout (impure, cached); `plan(facts, settings)` is pure and memoised on (facts signature, config revision); `apply(plan)` reconciles an ownership ledger under the [renderer restoration contract](#renderer-restoration-contract). The module exports `plan` and `apply` and starts no loop when included; the world-bar context starts its scheduler explicitly. Scheduler states (VM-proven):

  ```text
  active   paint every 0.15 s
  idle     0.15 s fill-signature probe; full paint on change or every 1.5 s
  asleep   master off and every lease back: no timer; the next config message wakes the bar
  dormant  1 s cheap player/open-gate wake and existing-carrier role check
           ledger validity and ownership lineage checked at the same 1 s cadence
  full walk only when carriers die or lineage changes
  ```
  Audit correction: released visibility, fades, animation, critical scaling and empty-health opacity follow the native stylesheet immediately, without polling stock fallbacks. Ownership classification can still take up to the next 1 s check; failed native setters retain pending leases until retry. Zero-width bars keep the last laid geometry and percent-clip health fallback without dropping ownership or slowing the 0.15 s cadence.

- **Menu**: grouped by part of the bar (Bar, HP Text, Name, Indicators, Icons, Units, Presets; [ticket 37](../../_archive/hp_colors_rewrite_v3/issues/37-side-nav-restructure.md) sets the card order), after a first NEW tab; the menu opens on Bar. NEW lists `settings/news.json` items, marks their target rows and tabs with the game's `notification_alert` icon, opens and flashes a target on click (the scroll repeats over the first frames, because a page shown before keeps stale row heights while collapsed), and drops an item after 30 days or when dismissed (X, CLEAR ALL). Dismissals are saved in the bundle's `newsDismissed` list: not a setting, not in Undo, not in shared codes, kept by REPLACE ALL. Enemy and ally columns sit side by side with shared settings below, with Basic/Advanced folds, a search toggle in the header (filtered, editable rows) and a preview pane. Static rows are generated into source layouts before staging; the page root has no id (the compiler rejects one).
  - **Presets page** ([ticket 27 round 3](../../_archive/hp_colors_rewrite_v3/issues/27-stock-settings-theme.md#implementation--round-3-2026-10-16)):
    - The library is a wrapping grid of runtime-created preset tiles in a bounded scroll, with no pagination. The baked default tile comes first.
    - Clicking a tile *selects* it for actions; it never applies. Selected, applied (source) and hero-default markers stay distinct. Selection follows the preset id across rename, reorder and hydration. An empty visible library has an explicit no-selection state with the toolbar disabled.
    - One row of stock round glyph buttons acts on the selected preset: APPLY (the only green CTA), RENAME, UP, DOWN, COPY (export code), DELETE or HIDE/RESTORE for the baked default, HEROES and DEFAULT.
  - **Hero picker:** a five-column grid of stock portrait circles (VData `m_strIconImageSmall`, with `no_hero` as the fallback) in a fixed-height, layered scroll area.
    - A gear tile (hero default) comes first.
    - Heroes assigned to this preset are green and named. A hero assigned elsewhere shows a corner dot, and clicking it transfers the assignment.
    - Search dims non-matches and shows a match count.
  - **Dialogs:** all dialogs use the stock `PopupHeroSettingsNotice` chrome with native `InputButtonBorderRadius`/`InputButton` actions, and show no ESC hint row.
  - **IDs:** ordinary setting controls follow `HPColors<Key><Enemy|Ally><Role>` (shared controls omit the side); condition actions follow `HPColorsCondition<Key><Enemy|Ally|Shared>`.
- **Hero routing** (stories 35, 37): one local-player TopBar watcher settles or clears identity after two samples, polls at 1 s in play/transition and 5 s in lobby/hideout/postgame, and keeps running with the menu closed. Bundle metadata holds `heroPresets`, `heroDefault` and the active `sourcePresetId`/`sourceWasMapped`; none travels to world bars or settings-only codes. A route fires once per hero, lifecycle phase or route target, so a preset applied by hand (Default included) stays until one of those changes (a phase round trip routes the same hero again; a script reload inherits the route key); SAVE NEW makes the new preset the applied one; same-source routes preserve edits; other routes apply without Undo and wait while a slider, the colour picker, the condition editor or a confirm dialog is open. The route decision is session state: after a restart the first settled hero routes again. Every committed edit is also written into the applied custom preset (`sourcePresetId`), so applying it again or routing back to it restores the edited values; the baked Default never changes. Hideout uses the default, pregame and unknown heroes preserve the active settings. Watch generations and lifecycle epochs reject old callbacks.
- **Ability conditions** (story 36): one `{slot: 1–4, minTier: 1–3, value}` rule per generated setting cell, eligible on every live setting. Saves, presets, codes, Undo and editable menu values retain authored settings plus rules. Publication and preview overlay matched values then normalize; unchanged effective settings do not bump revisions. The menu's hero watcher samples only referenced LOCAL `hud_signature` → `abilities` → direct `slot_signature_1`…`4` panels, taking the highest `Tier3`…`Tier0` class or −1. Spectator mode rejects tiers; hero/epoch changes and newly referenced slots clear stale tiers. Each row/search result opens an isolated typed draft with cycling slot/tier buttons and Apply/Remove/Cancel; colour drafts reuse the native picker. Preset application replaces rules, and page reset removes its rules in one Undo entry. Debug tier/match logs occur only on change; release has no logging.
- **Preview**: a fake bar tree mirroring the real unit-status lineage, with `HPColorsPreview`-prefixed ids, painted by the renderer's `plan` and `apply`. It follows every world-bar style decision, including BAR STYLE (V2 masks and OLD boxes), shake, tilts and SHOW BOUNDS (tickets 19-22). Kind follows the page; HP slider; play runs a 9-step damage/heal sequence at 0.45 s per step. Close, page switch, side switch and slider input cancel both the independently guarded play schedule and layout-settle schedule.
- **Own HUD health colour** (story 21): `hp_colors_v3_hud.js`, not the renderer, owns three inline properties on the local bottom-HUD left health fill. OFF (the default) paints a plain white bar while HP Colors is on; TEAM and CUSTOM add their colour to that white base. Turning HP Colors off (or a load still pending, or an unknown team in TEAM) restores the game look exactly (ticket 22).
- **Transport**: config message magic `HP_COLORS_V3_CONFIG`, routed by its publisher's canonical envelope header. Unit-status contexts request config through the sibling relay; the menu answers. While SHOW BOUNDS is on, the menu adds `showBounds: true` beside the settings (session-only view state kept on the top panel; never in the record, codes, presets or Undo). Timers stay in pak02 as an independent module with a Timers settings section and registered opaque-message/state hooks; the renderer never parses timer messages. The timer hook owns `HPV3_PICKUP_SNAPSHOT`, `HPV3_PICKUP_SCAN_GATE`, `HPV3_ULTIMATE_SNAPSHOT` and `HPV3_BOUNTY_SNAPSHOT` (ticket 50: topbar-computed solo-kill bounty per card, `[player, souls, hero?]`, on change plus a 5 s heartbeat, 12 s expiry) and supplies only derived pickup-gate/ultimate-progress/bounty facts to the renderer's ledger.
- **Settings message**: `{ magic, epoch, revision, layout, changed }`. `changed` lists only the effective settings that differ from the shipped defaults, as row number and value pairs; `layout` names the row order and defaults, and a message with another layout is refused. `$.HPColorsV3Settings.pack` writes it and `$.HPColorsV3WorldSettings.accept` reads it; nothing else knows its shape.
- **Undo**: bounded stack of immutable records (40), slider gestures coalesced; picker sessions, hero-map/default edits and condition edits use the same stack. Authored settings, rules, routing map and active source restore together; automatic routing adds no history. REPLACE ALL clears the history and leaves one step that brings back the previous active settings and rules, attached to no preset, and keeps the new hero routing.
- **Game data**: the stock unit-status stylesheet, hero data, Escape menu, unit-status overlay, topbar and status-effect layouts come from pinned SteamTracking files. Hash and unique-anchor patches fail closed; generated outputs are checked before building. `tools/game-data.js --check-upstream` reports remote drift ([UPDATING](UPDATING.md)).
- **Build**: `tools/build.js` builds a release pak02 per lane, or a debug one with `--debug` (`[HPV3]` logs for boot and lifecycle, save and store, and timing). Release builds have no logging ([BUILD](BUILD.md)).
- **Dependent rows**: a row's `requires` lists what must hold for it to change anything; otherwise the menu greys it, disables its controls and its tooltip says what to turn on. A row is greyed only when it changes no customized bar (`tests/row-requirements-effect.test.js` checks every greyed row against the renderer plan for hero, objective and neutral camp bars). Rows that act only through Player bar colors (feedback colors, Show healthbar, the bar pulse color and Hide bar during pulse) grey with them per side unless objective bars, neutral camps (damage delta) or the HP number in Bar colors mode still use them; the health line rows grey under BAR STYLE OLD.
- **Version**: `settings/record.json` `release` is the only release source. It feeds the preview label and the contract's `release`; the contract's `version` (`3.0.0`) is the wire version and does not change with releases. Bump the patch for a fixes-only release and the minor for any player-visible feature. Release notes are in the [CHANGELOG](../CHANGELOG.md).
- **Hero picker**: heroes marked `disabled`, `needsTesting` or `limitedTesting` are hidden; `inDevelopment` alone does not hide a hero. Every shown hero needs a portrait and four ability images (`tests/game-data.test.js`).

### Renderer restoration contract

- Restore captured nonempty inline values exactly. With no captured inline value, clear absent styles with `null`; clear shorthand-backed margin/font/animation longhands and `borderColor` through their base shorthand.
- Explicit stock-alignment exceptions when no inline value was captured: restore the hero name's `horizontalAlign` and `textAlign` to `center`, and the HP readout row's `horizontalAlign` to `right`. Do not replace these explicit restoration values with `null`. The topbar cooldown label independently restores captured alignment, or `left` when absent.
- Release owned root classes so dynamic native presentation returns to CSS rather than a polled stock snapshot. [ENGINE](ENGINE.md#css-and-compilation) records the native failures behind these rules.

### Canvas window contract

- The numbers the script, stylesheets, layouts and shader share (canvas, drawn quad, marker blocks, scale steps) are in `settings/window.json`. The generator refuses a renderer, stylesheet or vendored shader that differs; after a change, export the shader again (`research/canvas-shader/canvas_shader.py export`).
- Logical css is the stock canvas (x 0..200, y 0..210). No setting changes meaning between editions.
- Neutral and objective bars are never re-laid. Their custom HP number is held inside the canvas (default edition) or the reach (window edition, which windows it when it leaves the stock canvas).
- A name, or a percent HP row, shares one transform between offset and tilt, so the tilt turns the offset: where that would draw it past the area, the drawn place is held and the offset written is its inverse. Within the area the saved values are written as they are.
- Beside a vertical bar the status effects follow *Status effect layout*: one line that is never longer than the bar (the icons shrink together), or rows of two that keep the set size for four icons. No gap between icons, as in the game.
- The game's status row is one centred line that never wraps; with more than six children the window edition scales it about its centre into the room of six icons of the largest set size, by its own width (read every active tick, on waking, and every tenth idle tick).
- A moved hero overlay that loses its relation or hero class (another side, a neutral, another kind) is re-classified in the next tick.
- The 0.5 s grace for missing classes is granted once; not again until the overlay has been classified.
- The window edition splits a layout that leaves the stock canvas into up to eight regions: rectangles of the 200 x 206 canvas, each drawn at its own place on the screen. Every part a setting can move lies whole in one region, anywhere in the reach (x -780..834, y -760..800); the name and HP number are held at the edge of their region. The bar itself goes no further than its sliders ask (whole HP 200 + bar 200).
- A custom HP number spot on an objective or camp moves the stock label into the readout row, which rebuilds the unit's 100 x 40 box at the unit's scale above the bar (the motion frame gets `z-index: 30`): a child wholly outside its parent is not drawn. The bar is not touched.
- `hpPositionX`/`hpPositionY` (hero bars, side-aware) move the whole HP: the default edition moves `#HPColorsV3Stage` (cut at the canvas); the window edition moves only the drawn window.
- The regions depend on settings and side only, never on measured sizes, live classes or counts. The fewest groups of parts at the smallest scale `s = 1 + n/16`, that fit are used: n = 0..32 while one window could hold everything, else up to 62 (whole but soft; the widest of 42,000 random layouts was at 27 %) (`groupings`, `placeGroups`, `regionsFor`); a bar wider than the canvas is squeezed sideways in a region of its own and stretched back by the shader. Stock-canvas content keeps s = 1 and no marker. Where no regions fit, one window is drawn, and it always holds the bar.
- With the damage shake a part of a horizontal bar in a region turns about its place there, not about the whole bar's pivot. A vertical bar shakes as one piece: the motion frame stands still, and bar (`#UnitHealthbarsContainer`), name (`#HPColorsV3NameFrame`), number row (`#HPColorsV3ReadoutAnchor`) and ultimate each turn (`HPColorsV3Swing`, `planSwing`) about the bar's top right corner as seen from their region.
- Regions are listed front to back, and parts are only grouped so that every overlapping pair stays stacked as on one canvas (`DRAW_ORDER`: the status row is behind the bar).
- Room is reserved for what the game adds itself: the damage shake's tilt, the 1.2 growth of an enemy's bar at critical health (about the bar's own middle, on the stock canvas as well; the game grows it about the canvas middle) and the 20 px the status row drops under `.HideName`. The status icons also get 8 px for their strongest pulse where the canvas has it free (all around, else above the row), never at the cost of sharpness.
- Marker (version 1): `#HPColorsV3CanvasMarker`, 2 x 2 canvas-px blocks at x = 16 + 2i, y = 208, each channel at one of four levels (0, 85, 170, 255), so six bits a block, low bits first: white and two greys; two blocks with region count - 1 (3 bits), n (6 bits) and version (3 bits); two check blocks; four blocks for the hero's body, HT + 32, W, D and H / 2; then ten blocks a region: X and Y + 1024 (11 bits each), stretch (4 bits), x, y, width, height in the canvas halved (7 bits each), and a mode. HT is the way from the panel's center down to the top of the head W half the body's width and H its height, in world units; D is css px. With g = 1 / sd - 1, where sd is how far the game has shrunk the panel, mode 1 moves a region down by HT g; modes 2 and 4 also move it left or right by max(0, W g - D); modes 3 and 5 are 2 and 4 with the height times 1 + g; mode 0 moves nothing. n = 63 draws nothing. The blocks are made before anything is written, and a marker that lost blocks is written again by the next slow check.
- Every release, recycle, ineligible unit and disable writes stock ui-scale and stage margins and removes the marker.
- An overlay whose classes are not complete yet is re-checked every 0.1 s for 0.5 s; if a side's window has a marker it draws nothing (code 63) for that time, then the stock picture.

### Storage contract

- Accept readiness only from `https://hantu-raya.github.io/hpv2-store/`, protocol version 1 and both `vkeys` and `cas`. Pre-CAS pages remain UNAVAILABLE/session-only. Read before writing; preserve newer saves read-only. v3 reads and writes only `hantu.hpcolors.v3/state` and `.prev`; it never touches v2 keys.
- The shared page accepts keys matching `^hantu\.hpcolors\.v\d+/state(\.prev)?$`. v2's keyless Forget retains deletion of both v2 keys, and a keyed delete of a v2 key removes only that key. **Guard** ([save-security audit 2026-11-02](../../_archive/hp_colors_rewrite_v3/issues/audit-save-security-2026-11-02.md)): any page opened in Steam's browser or overlay shares this storage and can navigate the page with its own request, so every hpcolors key except v2's refuses deletes (`readonly`), direct `.prev` writes (`readonly_backup`) and writes without `m` (`needs_cas`); a failed request clears only its own logical read or write. The v3 bridge never deletes, never writes `.prev` and always sends `m`, so it is unaffected; v2 keys keep the old behaviour because v2 clients cannot change.
- CAS writes carry `m`, the checksum of the last-observed entire raw current record, or `none`; the page refuses a changed expectation at commit. v2 writes without `m` retain their unconditional behavior. Checksum/native-page guarantee limits and the rejected heuristic merge are explained in [ADR 0002](adr/0002-conservative-cas-merge.md).
- Update check ([ticket 33](../../_archive/hp_colors_rewrite_v3/issues/33-update-notice.md)): the editor asks 0.5 s after it opens (dialog once per session per version), and the menu also asks each time the Escape menu opens (`#Hud` class `ShowEscapeMenu`, read on each identity-watch sample: 1 s in play, 5 s in lobby/hideout/postgame) to show the `HPC3UpdateAvailable` "!" badge on `#HPColorsMenuButton`; nothing is asked while the Escape menu stays closed. Only when the ready reply lists `latest`, the bridge may queue `lv` (`a: "hpv3"`) like any request. The page answers at once from its own same-origin `latest.json` copy and never writes the title unprompted. A missing capability, a failed fetch or a malformed version is silent and never affects saving. The reply's `d` may list per-build download pages; the menu opens one with `ExternalBrowserGoToURL` only from DOWNLOAD, only for its own build (`qollock` when the lane's bridge script has set `$.HPColorsV3Build`, `showrank` when it has `ShowRankBarebonesPartyBridge`, else `normal`), and only for an `https://gamebanana.com/` link it has validated itself. A build with no link gets the notice without DOWNLOAD; it never falls back to another build's file.
- After load, handoff or bridge renewal, reconcile only outstanding edits against the newly observed bundle. Hydration and acknowledged writes advance the baseline; acknowledgements clear only included edit tokens, retaining edits made in flight. Scalar settings use touched-slot precedence, not replacement of the whole stale object. A pre-hydration settings import explicitly supplies every slot and condition cell, preserves presets and reports “settings import replaced all saved settings.” Conditions edited before the first load merge per cell, like settings.
- Preset identities, top-level metadata keys (including rules) and relative preset order have independent edit tokens. Merge their local changes only if the touched entity is unchanged remotely from the acknowledged baseline; membership changes alone are not reorders. Any overlap refuses the entire write, preserves remote bytes and the complete exportable local draft, names the overlapping ids/keys/order in CONFLICT, and stops automatic retry. Independent remote edits survive; preset/record capacity overflow also refuses the merge without writing.
- Only a complete raw-record match to an own possibly committed final-chunk write can acknowledge it; matching intermediate fields are not commit provenance. The same match in `.prev` proves the write landed and was replaced only when current is no longer the record that write was conditional on and the write differed from that record: then its setting edits are not replayed. Otherwise it did not land, as far as the disk can tell, and is written again; a landed write that two or more later saves replaced looks the same. Preserve last-observed identity, tokened pending edits, conflict provenance, unacknowledged final-chunk writes and confirmed-reset expectations through bridge retirement/renewal. Readable repaired data cancels a pending reset; unchanged corrupt bytes retain its confirmation.
- For a pending UNAVAILABLE draft, renew the bridge after 60 seconds; new edits use the existing 8-second cooldown. Load/reconcile before saving. Renewal does not guarantee CEF cache eviction, and publication does not guarantee immediate recovery. A draft is not durable until acknowledged; export it before closing the session.
- Pasted bundle codes (IMPORT and REPLACE ALL) keep only the fields the build reads: preset `id`, `name` (1-48 characters, trimmed), `settings`, `rules`, a boolean `hidden`; bundle `settings`, `rules`, `heroPresets`, `heroDefault`, `sourcePresetId`, `sourceWasMapped`, the baked default's hidden state and name override, and `nextUserPresetNumber`. The player's own save is read as-is. The update DOWNLOAD opens only `https://gamebanana.com/mods/download/603113` (optionally `#FileInfo_<n>`).
- Full recovery is **Bundle COPY → preserve/paste the code into the Bundle box → confirmed REPLACE ALL**. Confirmation names active settings/rules and metadata restoration and replacement of the saved preset library, including presets another window added. Cancel changes nothing; normal CAS and conservative overlap checks still apply. Ordinary Bundle IMPORT appends fresh-id preset copies only, reports active settings/metadata unchanged, and refuses empty preset bundles with recovery guidance.

Known limits:

- A brand-new install can have its save seeded by another page before its first save; v2 keys stay unguarded.
- After a refused save (CONFLICT or size limit), the code box can still read "Bundle replaced." while the save status shows the error. The draft was applied locally.

## Testing

- Tests drive the real scripts through the [Panorama VM adapter](../../scripts/hp-colors-panorama-test-adapter.js) and assert events, publications, records and panel effects ([BUILD](BUILD.md#writing-tests)). The operation ceilings are in [ARCHITECTURE](ARCHITECTURE.md#performance-ceilings).
- Representative renderer fixtures use ancestry depth 2 and a split-stock-contributor depth-3 case, not every chain up to the 12-level discovery guard. Deeper chains are supported but unmeasured.
- Package seam: the build asserts the exact compiled asset set in the VPK and that no raw sources are packed.

## Out of Scope

- HP Colors v1, v2 and minimal, and the web preset builder (removed from the repository; git tag `deprecated-mods-20261223`). v2 saves and codes are not imported.
- Lane trooper colors (engine-drawn).
- QOLLOCK and ShowRank together: QOLLOCK's pak03 also overrides `citadel_hud_top_bar_player`.
- Any in-game FPS claim without a separate PresentMon A/B approved by the user.

## Open and deferred work

- A Third Eye variant ([ticket 48](../../_archive/hp_colors_rewrite_v3/issues/48-third-eye-variant.md)).
- A dedicated v3 verification skill. Until then the [live smoke list](BUILD.md#live-smoke) and ticket checklists are the acceptance record.
- Neutral camp fill color: a GameBanana report says it does not apply. It is not reproduced in the VM and neutral camps have never been checked in game.
- Canvas height (a taller bar canvas for large status icons) has no route inside the pak ([ENGINE](ENGINE.md#unit-status-row-and-sizes-live-6839-2026-11-02)).

## Further Notes

- The store page reports protocol version 1 and keyless deletes still remove both v2 keys, so v2 players on it keep saving.
- If ShowRank pak89 wins the topbar override, v3 topbar timers cannot boot; the ShowRank variant lane (ticket 34) avoids this by shipping a v3 pak02 that already carries ShowRank's topbar pieces. World pickup customization/publication and ultimate progress stay closed until a first valid v3 scan gate arrives; healthbar rendering continues.
- Timers match a world bar to its topbar card by the bar's title. In the normal and ShowRank builds that title must be the card's player name. QOLLOCK's composed topbar root also carries `HPColorsV3TimersHeroNames`, so cards there also answer to their stock `HeroName` label (Street Brawl, `citadel_unit_status_hero_name_mode` 1; [ticket 39](../../_archive/hp_colors_rewrite_v3/issues/39-street-brawl-ultimate-progress.md)). Title mode 2 (none) leaves nothing to match. After a first gate, a gate older than 15 s fails open: world pickup display is allowed (`tests/timers.test.js`).
- *Your shield bar: Separate (old)* (21a) treats a HUD as QOLLOCK's when it has `#currentHealthOverHearts`. The check looks at the HUD, not the build, so it behaves the same in every build. On QOLLOCK's default healthbar it shows the full old look. Under QOLLOCK's Minimalist, FG, Klutz and Budhud healthbars it skips the old layout and colour so the theme keeps its own, and still corrects the fill, number and ticks. Under QOLLOCK's Minecraft healthbar, which draws the bars at opacity 0.0001, it stays off ([ticket 40](../../_archive/hp_colors_rewrite_v3/issues/40-qollock-separate-shield.md)).
- The Source 2 compiler accepts unknown CSS properties and XML elements, so a clean compile proves syntax only; styling needs the in-game look.

# Rules the code relies on without stating them

Written 2027-01-02 for 3.8.0. Places are function names and the line of that day; find them again by name. Paths are under `panorama/scripts/hp_colors_v3_<name>.js` unless they say otherwise. The proof scripts are in `research/invariants/`; run them with Node after a change to settings, marker, save limits or the save controller.

## Status counts

| Status | Count | Meaning |
| --- | --- | --- |
| PROVEN | 15 | Exhaustive script over a finite domain, or an argument that covers every case (given in the row) |
| BOUNDED | 3 | Real code explored to a stated depth or over a stated sweep. Not a proof |
| COUNTEREXAMPLE | 2 | Run against the real scripts through the test adapter; both fixed in 3.8.0, with a test |
| ASSUMED ABOUT THE ENGINE | 7 | Cannot be decided here; the look in game that would decide it is named |

## Table, ordered by damage

Damage classes: **S** a save can be lost, refused or overwritten; **B** a bar is left in a wrong state; **T** two timers run; **m** minor.

| Id | Dmg | Rule | Relied on | If false, the player sees | Status and evidence |
| --- | --- | --- | --- | --- | --- |
| S1 | S | For every number setting: `(high - low) / step` is whole, the default is on the grid, and `low + round((v - low) / step) * step` is `v` again for every grid value `v` | `codec` `sparse()` :135 rounds, then validates again and throws "Invalid settings"; `storage` `validBundle` :561 turns that into "Some settings cannot be used by this build." | A valid look that cannot be saved or exported | **PROVEN**. `prove-tables.js` T4: 155 rows, 166,631 values by the codec's formula; with `--full` all 26,861 settings objects (every value of every row) go through the real `encodeRecord` and `classifyRecord` and come back equal |
| S2 | S | Every record version `1..recordVersion` has an upgrade path (today: every version has a `slotAdditions` entry and `defaultChanges` is empty, so every step is the identity) | `codec` :13-16, `upgrade()`, `classifyRecord` :433 answers "corrupt" on a missing step, and `storage` `beginLoad` then offers the reset that replaces the save | An old save reads as unreadable; confirming the prompt overwrites it | **PROVEN** for the shipped contract. T5: an empty save of each of the 32 versions loads as valid. `tests/record-upgrade.property.test.js` checks the same with data; `tools/lib/slot-contract.js:101` refuses a version with no entry. Shown too: a `defaultChanges` entry with no coded step makes a v32 save "corrupt" (one-off run, see Notes) |
| S3 | S | `MAX_CHUNKS * CHUNK_CHARS == RECORD.maxChars`, and a full chunk of one of our own records fits the 4,096-character reply title | `storage` :8-9 (comment only), `save()` :413, `onTitle` :293 drops a longer title without an error | A save the codec accepts but the bridge refuses; or a read that times out for ever | **PROVEN**. T6: 3,000 x 64 = 192,000. Our records use only `A-Za-z0-9-_.`, which JSON never escapes, so the reply is chunk + envelope (3,160 with my sample envelope). Foreign bytes can still pass 4,096 (3,000 quotes make 6,125): that is earlier INV-12, still visible at :293, not re-run |
| S4 | S | In the save controller: at most one scheduled job; a load and a save are never out together; the bridge is never disposed or recreated while a save is out (so a write that may have landed is not forgotten); `save()` only after a load that answered valid or absent, or a confirmed reset | `storage` `beginLoad` :685-686 disposes first and takes the snapshot second; `flush` :529; `change` :602; `unavailable` :501 | A second writer's change put back by a stale write; or two save timers | **BOUNDED**. `explore-persistence.js`: the real controller against a bridge that may answer anything. Every order of edit, timer, 6 load answers and 4 save answers to depth 9: 38,369 paths, none breaks a rule. A wider search (one path per flag state) found 229 states and was still finding new ones at depth 24, so depth 9 is not shown to be enough. Argument for the dispose rule: `beginLoad` is reached from `start()`, from `flush`'s own callback after `inFlight` is cleared, from the retry and change timers (both need `gate` false) and from `reset` (needs `corrupt`, which is only set while `gate` is false). `inFlight` implies `gate`, because the three places that clear `gate` (`unavailable`, `refuse`, `beginLoad`) run inside a load callback, a save callback or `beginLoad` itself |
| S5 | S | A store request id is never reused: `"v3-" + INSTANCE + "." + generation + "-" + serial` has one reading | `storage` :50, `onReply` :218 matches replies by id only | A late reply to an old read taken for the answer to a new one | **PROVEN**. `prove-caps-and-cadence.js` C4: `INSTANCE` is base 36, so it holds no `.` or `-`; generation and serial only count up; 16,000 ids checked one-to-one |
| B1 | B | `Date.now()` never goes back | `renderer` `tick` :2806, :2808 (carrier check), :2818 (pickups), :2825 (geometry), :2830 (full paint), `watchArrival` :2700, :1446 (stamina); `menu` `answer` :232, `gesturePublish` :217, :434; `hud` `legacyTick` :282; `storage` `change` :602 | Clock set back N seconds (time sync, the player, a dual-boot clock fix): a reused overlay keeps the previous unit's colours for N s; **every health bar created in those N s is the stock bar**; the own-HUD shield samples and slider previews stall | **COUNTEREXAMPLE**, two sites run. See CE1 |
| B2 | B | Within one publisher epoch the revision never goes down, and a rebuilt config does not forget the player's settings | `menu` `boot` :2376-2381 builds `revision: 0` under the same `publisherEpoch` when only the contract object changed; consumers drop a lower revision: `renderer` `acceptsConfig` :886, `timers_hud` `receive` :414 | Bars and top bar ignore every change until the counter passes the old value | **COUNTEREXAMPLE in the VM**. See CE2. The trigger (settings script included again, same root) is not known to happen in the game |
| B3 | B | At most one live Escape-menu publisher. Consumers order epochs by arrival only: any epoch not yet retired is taken, and the one held before is retired for ever | `renderer` `acceptsConfig` :886-889, `retireEpoch` :901; `timers_hud` :414-421 | Two live menu contexts answering one request: a bar that hears the newer one first and the older one second follows the dead menu's settings and refuses the live one until the game restarts | **ASSUMED**. Support: `answer` needs a valid root (`menu` :226) and a re-included script retires its predecessor first (:77). Look: debug build, change maps twice, then `[HPV3] menu boot` must appear once per HUD and a changed colour must reach bars that existed before |
| B4 | B | Every value the menu's validator takes is taken by the world's validator, and read back equal | `settings` `validateValue`/`pack`; `world_settings` `check` :346, `accept` :363 returns null for the whole message on one bad pair | One setting value that world bars refuse: every later publication is dropped, bars keep the old look | **PROVEN**. T1: the world's 337 x 8 table equals the menu's control table field by field, same layout id. T2: each row at each of its values (166,979 messages) is accepted and equal; the two validators are the same expression per type |
| B5 | B | The effective-settings clamp `low = min(low, high - 1)` stays inside both validators | `menu` `resolveEffective` :255 (the result is not validated again) | An ability rule on a threshold makes world bars drop every publication | **PROVEN**. T3: all 100 x 100 pairs of the two sliders |
| B6 | B | Nothing in a world context writes into an accepted settings section. The same section object is handed to every later revision that does not change it, and a bar skips its repaint when the object is the same | `world_settings` `section` :355; `renderer` `unaffected` :2862, `onConfig` :2890 | A changed setting with no repaint, on every bar of that side | **BOUNDED**. `check-settings-readonly.js`: sections wrapped in a recording Proxy; 2,696 revisions (337 rows x 2 bases x hero enemy, hero ally, objective, camp), 1,507 paints, no write; a deliberate write is seen. The texts of `renderer`, `timers_world`, `timers_hud` hold no assignment through `settings.shared` or `.side` |
| B7 | B | Marker: `markerColors` returns `head + region * n` colours; the blocks lie on the canvas below the shown rows; every field fits its bits; every hero body fits (`W <= 63`, `H` even `<= 126`, `V_HEAD + 32` in `0..63`); the shader reads the same layout and check rule | `renderer` `markerColors` :745, `makeBlocks` :2629, `writeWindow` :2637; `research/canvas-shader/canvas_window.hlsl` :56-175; `settings/window.json` | A wrong or short marker: the shader shows the stock picture while the parts are packed in regions, or reads another place (out-of-range values wrap silently: X 1024 reads as -1024, d 64 as 0) | **PROVEN** for the encoding. `prove-marker.js`: M1 n = 1..8; M2 16 + 2 x 91 = 198 <= 200, rows 208..210 (one spare block: a ninth region cannot fit); M3 widths; M4 every value of every field in every region position on two backgrounds, 336,384 markers, plus 64,256 for the body; M5 all 44 heroes and both fallbacks; M6 text of the shader. That the writer never asks for an out-of-range value for any settings is only bounded, by the existing `tests/marker-round-trip.property.test.js` (1,500 random layouts). The one-window path at :677 has no clamp; `regionWindow` :698 has |
| B8 | B | The longest settings message and config request fit the readers' caps | `renderer` `MAX_ENVELOPE` 64000 :21; `timers_hud` :407; `menu` `answer` :226 (512) | With nearly everything customised, bars would drop the message | **PROVEN**. C3: all 337 rows listed at their longest value with a 128-character epoch is 3,781 characters; a request is at most 113 |
| B9 | B | A top-bar snapshot of 12 players fits the world's `MESSAGE_CAP` 16384 | `timers_world` :8, `receive` :132; `timers_hud` `unique` :178 allows 256-character names | Ultimate arcs and bounty pills vanish for everyone while such a name is in the match | **ASSUMED** (names hold no control characters). C2: 256-character names of letters 6,639; all quotes or backslashes 12,747 (QOLLOCK) and 6,591; only control characters (6 characters each in JSON) pass the cap: 18,831 and 37,179. With Steam's 32-character names (my memory, not checked) even that is 4,927. Look: none needed unless a label can hold control characters |
| B10 | B | While `asleep()` (master off, no lease, no window) only a config that changes this bar, a timer fact or `start()` can need a tick | `renderer` `asleep` :2796, `tick` finally :2858 (new, uncommitted) | A bar that stays stock after the master switch goes on | **BOUNDED**. `check-asleep-wakes.js`: wakes after 2 minutes, wakes as the right side after the overlay was reused, a bar created while off sleeps and wakes, a timer fact runs one tick. Not covered: a dead root is no longer noticed while asleep, so `teardown` (relay delete) does not run for it |
| B11 | B | The relay can be made within about 0.5 s of script load. After 3 failed sends the overlay never asks again | `renderer` `start` :2927, `requestConfig` :2900 (`REQUEST_FAILURE_LIMIT` 3, delays 0 and 0.5 s); `bridge` `send` :41-50 needs a `Panel` parent | A bar that stays stock until the next publication (an edit, a hero route) | **ASSUMED**. ENGINE "Context communication": the relay route is v2 carry-forward. Look: debug build, `[HPV3] relay request failed` must not appear when a wave spawns |
| B12 | B | The panel that carries a hero's `player` class has a non-empty id that no other live bar shares | `renderer` `timerSource` :806; `timers_world` `publish` :61 (empty: nothing sent); `timers_hud` :437 `records[m.source]` | Empty: no top-bar pickup rings at all. Shared: two heroes' rings overwrite each other | **ASSUMED**. LIVE-VERIFIED 2026-10-17: the user reported top-bar timers working; "In-match top-bar rings" is still on the owed list. Look: debug build, two enemy heroes with different pickups, both rings stay |
| B13 | B | The same panel always gives the same script object, and a property set on it stays for the panel's life and across script re-inclusion | `renderer` :2931 `root.HPColorsV3StockLedger`, :2939 and :2662 `HPColorsV3Window`; `storage` :330 `HPColorsV3StorageEvents`; `hud` `resolveHud` :61 compares `GetParent()` results; every `WeakMap` keyed by a panel | Lost ledger: stock values not given back after a reload. Lost window record: a stale marker stays | **ASSUMED**. Support: the own-HUD colour is live-verified and needs `GetParent()` identity. Look: debug build, reload the HUD with a moved bar, turn the mod off: the bar must be stock |
| B14 | m | No value of the six `HUD_KEYS` settings contains `:` (the repaint key joins them with it) | `hud` `show` :22-26 | A HUD colour change that is not painted | **PROVEN**. T7: booleans, `#RRGGBB` and enum values without `:` |
| B15 | m | Periods against windows: bounty 6,000 < 12,000 ms, ultimate 3,000 < 12,000, gate 5,000 < 15,000, pickup record 9,000 < 12,000 < 24,000; both sides stop the arc at 359.999 | `timers_hud` :17-24; `timers_world` :13-18 | Arcs, pills or rings that blink off between two sends | **PROVEN** on the constants (C1). One lost message in a row is survived everywhere. That jobs fire on time is the engine's |
| T1 | T | `$.Schedule` never returns a falsy handle | 22 truth tests of a stored handle: `hud` :28-29, :85, :201, :250; `menu` :92-95, :206, :212, :234, :237, :2346, :2362, :2365, :2412; `renderer` :882, :2887, :2911; `storage` uses `!== null` and is immune | `hud.job` 0: two own-HUD watches for the rest of the session. `legacy.job` 0: two per-frame shield loops | **ASSUMED**. ENGINE.md says nothing about handles; the adapter returns an object, so no test can tell. `demo-schedule-handle-zero.js` shows the effect with integer handles (1 watch against 2, for ever). Look: `$.Msg($.Schedule(0, function () {}))` as the first schedule of a fresh context |
| T2 | T | One renderer tick chain per bar | `renderer` `scheduleTick` :872, `cancelTick` :881 | Double paints, double cost | **PROVEN** by argument: every cancel and every callback that passes the guard adds one to `jobTicket`; a callback acts only if its own ticket is the current one; `scheduleTick` cancels first. So two pending callbacks never hold the same ticket and at most the newest acts, whether or not `CancelScheduled` worked |
| T3 | T | One identity watch chain in the menu | `menu` `scheduleIdentity` :537, `pollIdentity` :541, `startIdentityWatch` :581 | Hero routing and tier samples twice a second | **PROVEN** by argument: a job carries (generation, epoch) and does nothing unless both are current. Jobs are made at three places: after `epoch++` in `startIdentityWatch` and in the phase-change branch (no older job can hold the new epoch), and at the end of `pollIdentity`, which only its own job calls (grep: no other caller), so that job is spent when its successor is made. Anything in between that starts another chain raises the epoch first, which voids the tail call |
| T4 | T | One job each in the timers scripts, and one retirement job across re-inclusion | `timers_world` `schedule` :24; `timers_hud` :33, `cleanupRows` :465 | Double sampling | **PROVEN** by argument: each callback compares its ticket with `jobs[key]` (or `retirement.job`) before acting, so a job that was replaced does nothing, even with a handle of 0 |
| T5 | T | One save timer, one timer of each kind in the store bridge | `storage` :492, :501, :602 (each after `cancel()`, which tests `!== null`); `transmit` :130; `navigate` :261 (called only by `start` and by `renavigate` after it cleared the handle) | Two writes queued for one edit | **PROVEN** by enumeration of every assignment, and S4's run never saw two jobs |
| T6 | T | No call into the own-HUD painter after its `retire()` (its jobs have no generation check) | `hud` `retire` :27; callers `menu` :85, :189, :2370, :2455 | A watch that restarts on a retired menu | **PROVEN** by enumeration: `publish` (:183) and `boot` (:2344) return on `retired` before they reach the painter; the other two calls are `retire` itself. Depends on T1 for the two jobs it cancels |
| m1 | m | `Array.prototype.sort` is stable | `storage` `mergeDraft` :653 gives every preset the local order does not know the same rank | After a merge, presets another window added change their order | **ASSUMED**. Stable since V8 7.0; the game's V8 version is not recorded in ENGINE.md. Look: in the debug console, sort 12 objects that compare equal and check that their order is kept |

## Counterexamples and their smallest fix (both fixed in 3.8.0)

### CE1. The wall clock goes back (B1)

`ce-clock-step-back.js`: an enemy hero bar is painted red, the world context's `Date.now()` is set back 60 s (the scheduler keeps running, as engine time does), and the overlay is handed to an ally.

```
control, clock steady:                        1.5 s after: #0000FF (ally blue)
wall clock set back 60 s:                     1.5 s, 5 s, 30 s after: #FF0000 (enemy red); 62.5 s after: #0000FF
WITH the fix:                                 1.5 s after: #0000FF
```

`ce-clock-step-back-new-bars.js`: the menu's clock is set back 60 s, then a new bar appears and asks for settings.

```
control:                                      0.3 s: settings rev 4, fill wash #FF0000
wall clock set back 60 s:                     0.3 s, 5 s, 30 s: no settings yet (stock); 62.5 s: rev 4, #FF0000
WITH the fix:                                 0.3 s: settings rev 4, fill wash #FF0000
```

Cause of the second: `answer()` computes `remaining = 100 - (Date.now() - lastPublishedAt)`, which is 60,100 ms; the answer is scheduled that far ahead and later requests only find that job pending. A step back of hours lasts until the player edits a setting.

Smallest fix: a time that lies in the future counts as long ago. Both forms were run in the VM through `transformScript`:

- renderer, one helper `function elapsed(at) { var gone = Date.now() - at; return gone < 0 ? Infinity : gone; }` used at the six gates (`lastCarrierCheck` twice, `lastPickups`, `lastGeometry`, `lastFull`, `cache.staminaChecked`). The first check after the step writes a fresh time, so the cost is one extra check.
- menu, `Math.abs(Date.now() - lastPublishedAt)` in `answer` and `gesturePublish`.
- Same pattern, not run: `watchArrival` :2700 (hide ends late), `menu` :434, `hud` :282 (`!(now - legacy.fullAt < x)` should also be true for a negative difference), `storage` :602 (retry delay `min(8 s, retryAt - now)`).

How likely: rare. It needs the PC clock to be set back during a session. Guess: most often a time sync shortly after boot.

### CE2. A rebuilt config restarts the revision under the same epoch (B2)

`ce-epoch-revision-reset.js`: five edits (revision 4), then the settings script runs again in the Escape context and `boot()` is called on the same root.

```
five edits                                     menu sent [rev 4]  bar holds rev 4, wash #FF0000
31 s later (load fallback passed)              menu sent [rev 0]  bar holds rev 4, wash #FF0000
player sets the bar green (3 edits)            menu sent [rev 2]  bar holds rev 4, wash #FF0000   <- ignored
four more edits                                menu sent [rev 6]  bar holds rev 6, wash #00ff00
```

Two more things on the same path, seen in the fixed run and by reading: the menu goes back to the default settings (`initial` at :2377 takes `config.settings` only when the contract object is the same), and publication waits 30 s for a store load that never comes. By reading only, not run: the next edit then commits defaults plus that edit to the store (`storage` `commitConfig` :799), which would replace the saved active settings and the applied preset.

Smallest fix for the rule: in `boot`, `revision: config && config.epoch === publisherEpoch ? config.revision + 1 : 0` (run in the VM: the bar follows at once). Equal in size: give the rebuilt config a fresh `publisherEpoch`. To keep the settings as well: take `config.settings` whenever `contract.validate(config.settings)` holds, whatever the contract object (not run).

Reach: the branch exists for a replaced contract (`tests/menu-audit.test.js:23` replaces it before boot). I know no way the game includes one script again on a live root outside a developer reload. Low priority unless that exists.

## Proof scripts

Each is one process and only reads the repository.

| Script | Kind | Time | Result |
| --- | --- | --- | --- |
| `prove-tables.js` | exhaustive (T1-T8) | 8 s; `--full` 39 s | 21 checks hold |
| `prove-marker.js` | exhaustive (M1-M6) | 13 s | 20 checks hold |
| `prove-caps-and-cadence.js` | exhaustive on constants and worst cases (C1-C4) | under 1 s | 16 checks hold |
| `explore-persistence.js [depth]` | bounded | depth 5 seconds; depth 9 150 s | holds to depth 9 (38,369 paths) |
| `check-settings-readonly.js` | bounded sweep | a few seconds | holds |

z3 is not installed (`import z3` fails), so nothing here is an SMT proof.

## Notes

- T8 (not a rule, a measured limit): the longest settings code without conditions is 4,592 of 8,192 characters. With a condition on all 337 cells the export is refused with its message. The same state is an 11,000-character save.
- One-off run, not kept as a script: a contract copy with `defaultChanges: [{ version: 33, slots: [0] }]` loads the codec without an error and classifies a v32 save as "corrupt". The documented way to change a default therefore needs the coded step before it ships; `record-upgrade.property.test.js` would fail first.
- Relay delivery does not need to be synchronous for correctness: a lost config request is repeated by the ladder (`renderer` `requestConfig`) and a lost pickup record within 9 s (B15). ENGINE.md already says the round trip is not proven to finish inside the call.
- `timers_hud` `style()` :208 keys its write cache by `panel.id`. The 16 panels of one row have 16 different ids (read from `makeIcons` :213-228), so the cache cannot confuse two panels.
- Line numbers in `renderer` moved by 7 while I worked (the `asleep()` edit). Re-find by function name.

'use strict';
// Every operation limit of the v3 lane, each written once: renderer.test.js and audit-performance.test.js
// assert from here and tools/budgets.js prints from here. Raise one only on purpose, with the reason beside it.

// COUNTED renderer operations per bar per second: [scenario, ceiling], in report order.
const scenarios = [
  // Released is master off: the bar stops its timer.
  ['active',300],['idle',200],['dormant',30],['released',0],['releasedSplitStock',0],['shieldedActive',300],['pulseActive',300],['pulseIdle',200],['shieldedPulseActive',300],['arrowPulseIdle',200],['shieldedArrowPulseActive',300],['pickupArrowPulseIdle',200],['shieldedPickupArrowPulseActive',300],['ordinaryEffectsPickupArrowPulseIdle',200],['ordinaryEffectsShieldedPickupArrowPulseActive',300],['ultimateOrdinaryEffectsPickupArrowPulseIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseIdle',200],['ultimateChurn12PickupArrowPulseIdle',200],['ultimateChurn24PickupArrowPulseIdle',200],['ultimateManyEffectsPickupArrowPulseIdle',200],['ultimateChurn12ShieldedPickupArrowPulseIdle',200],['ultimateChurn24ShieldedPickupArrowPulseIdle',200],['ultimateManyEffectsShieldedPickupArrowPulseIdle',200],
  // Ticket 19 bar styles (V1 is every scenario above): V2 masks are class-only; OLD adds the line-total probe and box writes.
  ['maskActive',300],['maskIdle',200],['oldActive',300],['oldIdle',200],['shieldedPulseOldActive',300],['pulseOldIdle',200],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldIdle',200],
  // Audit 19: 50 lines (12,500 HP, 125 boxes) and the 128-box cap (12,749 HP) under the full stress fixture.
  ['oldHp12500Active',300],['oldHp12500Idle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12500Active',300],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12500Idle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12749Active',300],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseOldHp12749Idle',200],
  // Ticket 20: non-default shake strength and all three tilts are a class swap and plan-memoised inline values.
  ['shakeTiltActive',300],['shakeTiltIdle',200],['ultimateChurn12ShieldedPickupArrowPulseShakeTiltIdle',200],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseShakeTiltActive',300],['shakeOffTiltOldActive',300],
  // Ticket 21: non-default outline widths, both alignments and offsets are plan-memoised inline values.
  ['textAlignActive',300],['textAlignIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseTextAlignShakeTiltActive',300],
  ['ultimateChurn12ShieldedPickupArrowPulseTextAlignIdle',200],['textAlignOldActive',300],['textAlignOldIdle',200],
  // Ticket 22: SHOW BOUNDS is one owned root class; the HUD color lives in the menu, not on world bars.
  ['boundsActive',300],['boundsIdle',200],
  // Audit whole 3: hero bars with every unit gate open (NPC tags on a player cannot change ownership).
  // Ticket 28: all three label leases coexist with the expensive active/idle fixtures.
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsActive',300],['ultimateChurn12ShieldedPickupArrowPulseLabelsIdle',200],
  ['ultimateChurn12ShieldedPickupArrowPulseUnitGatesIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseUnitGatesActive',300],['ultimateOrdinaryEffectsShieldedPickupArrowPulseBoundsTextAlignShakeTiltActive',300],['ultimateChurn12ShieldedPickupArrowPulseBoundsIdle',200],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLowStaminaActive',300],['ultimateChurn12ShieldedPickupArrowPulseLowStaminaIdle',200],
  ['ultimateOrdinaryEffectsShieldedPickupPulseLowStaminaActive',300],['ultimateChurn12ShieldedPickupPulseLowStaminaIdle',200],
  ['ultimateChurn12ShieldedPickupArrowPulseLowStaminaHiddenIdle',200],['ultimateChurn12ShieldedPickupPulseLowStaminaHiddenIdle',200],
  // Review: six charges (base 4 plus Superior Stamina), the label leases and the show class on the window root.
  ['ultimateChurn12ShieldedPickupPulseLabelsLowStaminaSixRootIdle',200],['ultimateChurn12ShieldedPickupArrowPulseLabelsLowStaminaSixRootIdle',200],
  ['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsLowStaminaSixRootActive',300],
  // Vyper's ten charges: idle reads stretch so the idle ceiling still holds.
  ['ultimateChurn12ShieldedPickupArrowPulseLabelsLowStaminaTenRootIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseLabelsLowStaminaTenRootActive',300],
  // Ticket 50: kill bounty snapshots every 2 s with a new value every 4 s (faster than the game moves it).
  ['ultimateChurn12ShieldedPickupArrowPulseBountyIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseBountyActive',300],
  // Ticket 51: HP percent on both sides (one owned label text per percent step; tilt turns the row).
  ['ultimateChurn12ShieldedPickupArrowPulseHpPercentIdle',200],['ultimateOrdinaryEffectsShieldedPickupArrowPulseHpPercentTiltActive',300]
];
const modeOf = scenario => scenario.startsWith('released') ? 'dormant' : /Idle$/.test(scenario)?'idle': /Active$/.test(scenario)?'active':scenario;

// Stricter budgets on top of the ceiling. A scenario may match several and must stay inside each; the report
// shows the smallest. `reason` is the failure message, followed by the measured number.
const preUnits = mode => mode==='idle'?194.3:219.3;
const baselines = [
  { when: (scenario, mode) => mode!=='dormant' && !/^old|Old|^mask|Labels|LowStamina|Bounty|HpPercent/.test(scenario),
    limit: preUnits, reason: 'closed unit gates preserve the pre-Units hero polling budget: ' },
  // Ticket 50: on top of that budget the bounty may add only its 5 snapshot parses and, per new value, one name read and one label write (0.9/s).
  { when: scenario => /Bounty/.test(scenario), limit: mode => preUnits(mode)+0.9+1e-9,
    reason: 'the bounty adds only its JSON parses and one name read and label write per new value: ' },
  // Ticket 51: idle costs nothing; the active sweep (a new health every 100 ms) adds one percent text write per shown step
  // (25 in 10 s) and the percent's copy of the moving gradient color (21): 4.6/s measured, no reads.
  { when: scenario => /HpPercent/.test(scenario), limit: mode => (mode==='idle'?194.3:219.3+4.6)+1e-9,
    reason: 'the HP percent adds only its text and color writes: ' },
  { when: scenario => /LowStaminaHidden/.test(scenario), limit: () => 194.3,
    reason: 'hidden low-stamina charges cost no more than the plain idle budget: ' },
  { when: (scenario, mode) => /^old|Old/.test(scenario) && mode==='active', limit: () => 270,
    reason: 'OLD active keeps 30 ops of margin under 300: ' },
];
const baselinesFor = (scenario, mode, rules = baselines) =>
  rules.filter(rule => rule.when(scenario, mode)).map(rule => ({ limit: rule.limit(mode), reason: rule.reason }));

// Ceiling tests outside the list. The report finds a named test's measurement by its title.
const named = {
  barrierChurn: { test: 'barrier line churn stays inside the active operation ceiling', mode: 'active', ceiling: 300 },
};
// Ticket 19 audit budget. Asserted only: the report runs the 'operation ceiling' tests, and this is not one.
const oldShieldTotalChurnCeiling = 270;

// Audit boundary measurements: counter `metric` of `scenario` must satisfy `op limit`, in report order.
// `unminified`: holds on unminified scripts only. `lane`: a variant lane's limit, reported with --project <lane>.
const audit = [
  // Ticket 52: the preview's status effect sample is one more looked-up part; its inside-the-pane walk at each
  // attach adds 40 parent reads (1974 -> 2014 measured). Painting adds none.
  // The bar size is two style properties (ui-scale-x, ui-scale-y) instead of one: 40 more writes to check (8832 measured).
  // Beta 19: the stamina anchor is one more looked-up part: 40 more validity calls (8872 measured) and 40 more parent
  // reads (2054 measured).
  { scenario: 'preview', metric: 'boundaryValidityCalls', op: '<=', limit: 8872 },
  { scenario: 'preview', metric: 'parentReads', op: '<=', limit: 2060 },
  { scenario: 'ownHud', metric: 'parentReads', op: '<=', limit: 10, reason: 'unrelated gestures retain only the full topology watch' },
  // +1 class read per identity sample since 2026-11-02: the ESC update badge reads #Hud.ShowEscapeMenu (70 -> 80, 80 measured).
  { scenario: 'heroRoutingRootHud', metric: 'classReads', op: '<=', limit: 80 },
  { scenario: 'heroRoutingRootHud', metric: 'boundaryValidityCalls', op: '<=', limit: 88 },
  // bindChrome attribution reads the function name from stacks. Release staging runs Closure ADVANCED,
  // which renames it, so the attribution is checked on unminified (source/debug) scripts only.
  // Tickets 31 and 33 add four and four boot-only event bindings; each validates its target once.
  // Ticket 35 adds the two preview team buttons (resolved and bound once each at boot).
  // Ticket 36 adds the NEW tab: open and dismiss per item plus CLEAR ALL, bound once at boot (246 measured
  // with 9 items); the five 3.4.0 items add one validity call each (251 measured with 14); the two 3.5.0
  // items add two each (255 measured with 16; 251 with them removed). Ticket 50 (3.6.0) adds the Kill bounty
  // card and preview pill (260 measured without its NEW item) and that item (262 measured with 17). The 3.6.0
  // status-effects item adds two (264 measured with 18), and the deferred damage color item two more (266 with 19).
  // Ticket 51 (3.7.0): the HP percent item adds two (268 measured with 20). Ticket 52: the Status effect sizes
  // card, the preview sample and its NEW item add six (274 measured with 21).
  // Perf pass: boot's bind/sync pass trusts the panels it just collected (no IsValid per lookup): 274 -> 15 measured.
  { scenario: 'bootChrome', metric: 'boundaryValidityCalls', op: '<=', limit: 15, unminified: true },
  { scenario: 'bootChrome', metric: 'boundaryQueries', op: '>=', limit: 1, unminified: true, reason: 'bindChrome attribution must observe its native query' },
  // About 4.5 validity calls per control row; ticket 35 grows the table from 176 to 195 controls (884 measured).
  // 3.5.0 (user, 2026-10-29): five neutral HP number rows replace Customize NPC bars (two) for 199 controls (903 measured);
  // five objective HP number rows make 204 controls (922 measured); three kill bounty rows make 207 (934 measured);
  // the two deferred damage color rows (enemy, ally) make 209 (946 measured); kill bounty size and tilt make 211 (954 measured);
  // ticket 51's HP number format rows (enemy, ally) make 213 (964 measured); ticket 52's eight status effect size
  // rows make 221 (997 measured).
  // Perf pass: same-value class writes are cached, so syncAll no longer re-validates a panel to rewrite its class (997 -> 392 measured).
  // Record v24: the two Whole HP position sliders (both sides) add 8 calls (392 -> 400 measured); the four unit ones add 8 more (408).
  // Record v25: 68 controls for camp and building types (408 -> 598 measured).
  // Record v26: 24 controls for the vertical HP type (570 -> 610 measured). Record v28: the name's sideways offset (610 -> 614).
  { scenario: 'syncAll', metric: 'boundaryValidityCalls', op: '<=', limit: 654 }, // 646 with the 16 vertical rows of records v30 and v31
  { scenario: 'syncAll', metric: 'boundaryQueries', op: '<=', limit: 1 },
  { scenario: 'heroRouting', metric: 'jsHeroNameReads', op: '<=', limit: 10 },
  { scenario: 'heroSearch', metric: 'classWrites', op: '<=', limit: 55 },
  { scenario: 'bootChrome', metric: 'classReads', op: '==', limit: 0, unminified: true },
  { scenario: 'syncAll', metric: 'jsCellVisits', op: '==', limit: 0 },
  // All panel calls of the window, summed and divided by its ten seconds.
  { scenario: 'timers', metric: 'panelCalls/s', op: '<', limit: 300, divisor: 10,
    sumOf: ['boundaryQueries','boundaryValidityCalls','parentReads','parentWrites','classReads','classWrites','styleReads','styleWrites','textReads','textWrites','layoutWidthReads','moveChildCalls'],
    reason: 'eleven pickup rows remain under 300 panel calls/s/HUD' },
];

// How an audit limit reads its scenario's operation counts: one counter (absent = 0), or a sum per second.
const measure = (limit, operations) => limit.sumOf
  ? limit.sumOf.reduce((sum, key) => sum + (operations[key] || 0), 0) / limit.divisor
  : operations[limit.metric] || 0;
const within = (value, op, limit) => ({ '<=': value <= limit, '<': value < limit, '>=': value >= limit, '>': value > limit, '==': value === limit })[op];

module.exports = { scenarios, modeOf, baselines, baselinesFor, named, oldShieldTotalChurnCeiling, audit, measure, within };

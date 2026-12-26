# 54: Colors per camp size and building type

**What to build:** Own colors and line opacity for small, medium and large camps and for guardians, walkers, base guardians, shrines and patrons.

**Request:** Discord, 2026-12-10: "the customization for Neutrals & Objectives needs more depth"; types agreed on a concept page (no Vault: it has no HP bar).

**Project:** normal v3; the settings also reach QOLLOCK and ShowRank.

**Status:** checked in the game on 2026-12-27 (DX11, lab copy); two decisions open, see Live findings.

## Decisions

- **Settings:** per type `Own`, `High`, `Mid`, `Low`, `LineOpacity`; camps shared, buildings per side. `neutralColorMode` (one color, fixed, gradient) with `neutralColorMid` / `neutralColorLow` for all camps. Slots 234-301, record v25. Buildings use the side's bar color mode and everything uses the shared health thresholds.
- **Not built:** outline, text size and color, low-health pulse for camps. They change the game's own unit layout or timing and need a game check first.
- **Menu:** Units has seven sections (the ticket 37 limit), so the three camp sizes share one.
- **Preview:** shows the type whose settings were edited last.
- **Settings code cap:** 4096 to 8192 characters; with every setting at its longest value a code is 4286.

## Acceptance

- [x] Tests: `tests/unit-types.test.js`, codec v25 pins.
- [x] In game: every type with a floating bar gets its own color, base guardian apart from guardian and shrine, and the camp sizes. The patron has no floating bar.
- [x] In game: the neutral fill color applies (the GameBanana report was not reproduced).
- [x] In game: guardians, walkers, base guardians, shrines and large creatures have several lines, medium creatures one, small creatures none.

## Live findings

- **Patron:** its health is only in the bars at the top of the screen, in both phases. Its settings do nothing; proposal: remove them before release.
- **Camp sizes:** the game marks each creature, not the camp. A large camp mixes large and medium creatures, some medium camps mix medium and small. Proposal: call the settings small, medium and large camp creatures.

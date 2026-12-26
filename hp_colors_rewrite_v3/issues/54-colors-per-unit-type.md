# 54: Colors per camp size and building type

**What to build:** Own colors and line opacity for small, medium and large camps and for guardians, walkers, base guardians, shrines and patrons.

**Request:** Discord, 2026-12-10: "the customization for Neutrals & Objectives needs more depth"; types agreed on a concept page (no Vault: it has no HP bar).

**Project:** normal v3; the settings also reach QOLLOCK and ShowRank.

**Status:** code and tests done; nothing checked in the game.

## Decisions

- **Settings:** per type `Own`, `High`, `Mid`, `Low`, `LineOpacity`; camps shared, buildings per side. `neutralColorMode` (one color, fixed, gradient) with `neutralColorMid` / `neutralColorLow` for all camps. Slots 234-301, record v25. Buildings use the side's bar color mode and everything uses the shared health thresholds.
- **Not built:** outline, text size and color, low-health pulse for camps. They change the game's own unit layout or timing and need a game check first.
- **Menu:** Units has seven sections (the ticket 37 limit), so the three camp sizes share one.
- **Preview:** shows the type whose settings were edited last.
- **Settings code cap:** 4096 to 8192 characters; with every setting at its longest value a code is 4286.

## Acceptance

- [x] Tests: `tests/unit-types.test.js`, codec v25 pins.
- [ ] In game: every type gets its own color, above all base guardian against guardian and shrine, and the camp sizes.
- [ ] In game: the neutral fill color applies at all (an open GameBanana report says it does not).
- [ ] In game: which camp and building bars have health lines, so that line opacity shows.

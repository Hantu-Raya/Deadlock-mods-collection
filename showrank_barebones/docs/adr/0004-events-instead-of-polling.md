# Events instead of polling

The runtime waits for engine events: `StyleClassesChanged` on a panel (`observe`) and `PanelStyleChanged` on a hidden CSS sensor (`sense`). `$.Schedule` is used only for one-shot delays and time limits.

## Considered options

- **Polling loops.** The runtime at `289bcf4` did this, with 31 scheduling call sites. In a sandbox with fake panels, not in game, it ran 3.5 callbacks a second in an idle hideout, 98 in the first second of a match, 5.0 for each hidden hover card, 12 to 14 with the mouse over the hero list and up to 33 on an opening profile page.
- **`StyleClassesChanged` everywhere.** A top bar card has class changes below it about ten times a second, so twelve observed cards would never rest.
- **A CSS sensor everywhere.** It reports only the classes its stylesheet names, one panel per thing watched.

## Consequences

A settled window schedules nothing. Panorama has no text event, so a change of text that no class or image event accompanies is missed. Handlers must write only on change, or they wake themselves. These are engine behaviours that the tests only imitate; [UPDATING.md](../UPDATING.md) lists what to re-check.

# One owner for the top bar

The `CitadelHudTopBar` script context owns everything on the top bar: ranks, team averages, the missing lane and the switch. A player card runs no script of its own; its `onload` passes it to the owner.

## Considered options

- **A script in every player card, with an elected leader and a watchdog.** The runtime at `289bcf4` did this. A sandbox counted 98 callbacks in the first second of a match: 60 backstops and 24 startup refreshes among them. A chain dies with the card that started it; on 2026-10-19 missing indicators did not appear in 3 of 4 live matches.
- **Every card running its own chain and taking over a silent leader.** Up to twelve contexts would wake each second.

## Consequences

No leader election, watchdog or shared state between cards. The owner learns of a card only from its `onload`, so a card that stays through a hero change is noticed by `HeroImage`'s `ImageLoaded`. Other windows read the match through `ShowRankBarebonesMatch` on the window root.

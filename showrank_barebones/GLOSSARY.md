# ShowRank Barebones glossary

## Editions

**Missing edition** / **no-missing edition**: the builds with and without the **missing lane**. _Avoid_: full, lite, rank-only
**Cut region**: lines between `[no-missing: cut begin]` and `[no-missing: cut end]`.

## Ranks

**Game rank**: the rank Deadlock itself knows for a player.
**Predicted rank**: deadlock-api's estimate for an account. _Avoid_: MMR, real rank
**Rank badge**: the picture of either rank. _Avoid_: rank icon, medal (the switch label says "rank icons")
**Team average**: one badge for a team of six.

## Runtime

**Look**: read the panels, write what is true now.
**Observe**: run a look shortly after classes change on a panel or below it.
**Sensor**: a childless panel whose style change reports that a class changed on an ancestor.
**Seat**: one top bar card with its hero, name and side, and the account and rank matched to it. The summary's entries are players, not seats.
**Summary**: the hidden stock panel that lists a match's accounts, names and game ranks.
**Proof**: a player card seen to name the account for one top bar card's hero and name.
**Escape pass**: one opening of Escape asking the rows without an account, one by one. _Avoid_: preload
**Party stack**: coloured player icons marking likely friends on a team.

## Missing lane

**Missing lane**: marking unseen enemies until 8:00. _Avoid_: MIA
**Missing indicator**: the `MISSING` label and dark portrait.
**Missing toast**: the announcement with missing heroes' icons. _Avoid_: popup

## Profile page

**VS Community**: compares a player's stats with the community (code: `ProfileStatsCommunity`).
**Match percentile**: share of community matches a player's average beats. _Avoid_: player percentile
**Grade**: the colour step of a judged VS Community stat.
**Match blocks**: our copies of match history tiles, for when the stock list fails.
**Rank History**: the tab charting rank after each match.
**Playstyle radar**: six-axis chart of activity, not skill.
**Bridge page**: a `deadlock-stats-bridge` web page loaded in an HTML panel. _Avoid_: iframe

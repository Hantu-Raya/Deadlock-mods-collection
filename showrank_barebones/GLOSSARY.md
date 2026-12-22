# ShowRank Barebones

The words this mod uses for the ranks, player evidence and profile panels it adds to Deadlock.

## Editions

**Missing edition**:
The build with the **missing lane**. Its file is `showrank_barebones_dir.vpk`.
_Avoid_: full edition, normal edition, alert edition

**No-missing edition**:
The build without the **missing lane**, derived from the same source. Its file is `showrank_barebones_no_missing_dir.vpk`.
_Avoid_: rank-only edition, lite

**Cut region**:
Lines between `[no-missing: cut begin]` and `[no-missing: cut end]`, which the **no-missing edition** leaves out.

## Ranks

**Predicted rank**:
The rank deadlock-api estimates for an account, shown as a **rank badge**. It is not the rank Deadlock itself shows.
_Avoid_: MMR, real rank

**Rank badge**:
The image of a **predicted rank** on a card, a top bar slot, a player row or a profile.
_Avoid_: rank icon, medal

**Team average**:
The **rank badge** for a whole team, visible only while the scoreboard is open.

## Missing lane

**Missing lane**:
The early-match feature that marks enemies who are not visible: the **missing indicator** and the **missing toast**. It ends at eight minutes.
_Avoid_: MIA, missing alerts

**Missing indicator**:
The `MISSING` label and darkened portrait on a top bar player.

**Missing toast**:
The shared announcement that shows the icons of missing enemy heroes.
_Avoid_: alert, popup

## Player evidence

**Direct witness**:
A stock profile panel that names the account of the player it shows. Only a direct witness, the match roster, or a match already verified through one of them may link a hero to an account.

**Match roster**:
The accounts the mod links to heroes at match start, read from a hidden copy of a stock panel. It needs no Escape.
_Avoid_: passive roster, auto probe

**Escape pass**:
One scan of the Escape menu's player rows that links the heroes the match roster does not know. It starts only when the player opens Escape.
_Avoid_: probe run, preload

**Cache replay**:
Reuse of a verified **Escape pass** without scanning the rows again.

**Party stack**:
The row of player icons beside a **rank badge** in Escape that marks a likely party. It is a guess from Steam friend lists, not proof.
_Avoid_: party badge, group

## Profile page

**VS Community**:
The profile view that compares the viewed player's stats with the community. The code calls it `ProfileStatsCommunity`.
_Avoid_: comparison tab

**Match percentile**:
The share of single community matches that a player's average beats. It does not rank the player against other players.
_Avoid_: top X% of players, player percentile

**Grade**:
The colour step of a judged **VS Community** stat, from its **match percentile**: top, above, middle, below or bottom. A higher or lower stat, such as damage taken, has no grade.
_Avoid_: standout stat, tier

**Match blocks**:
Our copies of Deadlock's match history tiles, filled from deadlock-api when the stock history fails, for example for a player who is not a friend.
_Avoid_: match cards, recent games

**Rank History**:
The profile tab that charts the player's ranked badge after each match.

**Playstyle radar**:
The six-axis chart below the player's name. It describes activity, not skill.
_Avoid_: skill radar

**Bridge page**:
A page on the `deadlock-stats-bridge` site that fetches data and draws a chart or returns a result to a hidden or embedded browser panel.
_Avoid_: iframe, widget

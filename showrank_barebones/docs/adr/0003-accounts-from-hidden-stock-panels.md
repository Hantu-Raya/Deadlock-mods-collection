# Accounts come from a hidden stock panel

At match start the mod creates a hidden copy of Deadlock's ranked player summary, reads each player's account and name from it, joins them to heroes by the top bar's player names, and shows ranks without waiting for Escape. The maintainer chose automatic ranks on 2026-12-22, knowing that the rank images then load in every match.

## Considered options

- **Escape only.** It opens each player's card in turn and shows nothing until the player opens the menu. It stays as the fallback for players the names do not settle.
- **The order of the unit indicators.** We used it to confirm names and fill gaps, and removed it the same day: it matched the top bar in two replays but gave three heroes a teammate's rank in a live match.
- **The hero icon beside the account in the unit indicators.** Its hero cannot be read from a script.
- **The stock summary already in the HUD.** It is not filled in every mode and is deleted at match start.
- **`SetPlayerOrBot` on a name or avatar control.** It takes an account or bot ID, not a player slot.

## Consequences

The join depends on names being equal in the top bar and on Steam. A player whose name differs, such as one renamed since a replay, has no rank, also after Escape. His team still has its average, because the summary lists who is on each team.

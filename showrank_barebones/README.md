# ShowRank Barebones

ShowRank Barebones adds predicted-rank images to profile cards, dashboard profile pages, player context menus, top-bar slots, team averages, and the Escape player list. It also provides the early-lane `MISSING` portrait indicator and the shared enemy-missing hero-icon announcement. A [second edition](#editions) leaves those two out.

Top-bar ranks and team averages load by themselves at match start. In a match they are Deadlock's own ranks; elsewhere, or for a player without one, they come from the stats service. Opening Escape fills in any player who is still missing.

The dashboard profile page also includes `Stats vs Community` for the viewed account. The player context menu keeps StatLocker and account-copy actions, and adds `Player Profile` through the same selected-account checks. These features ship in the ShowRank package. No separate Profile Stats VPK is required.

The profile page has a `Top bar rank icons` ON / OFF switch above the credit. OFF hides the rank badges and spinners on the top bar at once and stays set after a restart. Team averages stay.

## Hover card

Hovering a player's name shows a card with their rank badge. For players without Deadlock's own row, such as strangers and build authors, the card also shows favorite hero, matches and kills from public match records. A player without public records gets no row.

## Party stacks

After the Escape scan has verified all twelve accounts and both team sides, a hidden HTML panel loads `party.html` from the `deadlock-stats-bridge` GitHub Pages site. The page reads Steam friend lists from deadlock-api and groups players who are friends on the same team. Each group member's Players row gets a stack of stock `icon_player` icons, one per group member, to the left of the rank badge. Each group gets its own color: yellow, blue, red, green, purple, then orange.

This is a heuristic. Steam friends matched onto the same team by chance look like a party, and players with private friend lists on both sides are missed. No stack means "not detected", not "solo". Results stay cached for the rest of the match; hideout clears them. HP Colors v2's composed Escape menu has no party bridge, so stacks don't appear there.

## Rank History

The dashboard profile page has a `Rank History` tab next to `Match History` and `Showcase`. It draws the viewed player's ranked badge after each match, oldest to newest, with tier badges, tier lines and dates. `Group by` averages 1, 5, 10 or 25 games per point. The chart comes from the `rank-history.html` page on the `deadlock-stats-bridge` GitHub Pages site, which reads deadlock-api match history.

Opening a profile keeps the stock match history. When match history fails to load, Rank History opens on its own in that space instead of the "FAILED TO LOAD MATCH HISTORY" text.

When the profile's all-time stats load with no games played (for example a private profile), `VS COMMUNITY` opens on its own. It opens once per visit, so picking a hero or All Heroes returns to the stock stats.

## Playstyle radar

Below the player's name and avatar, a hexagon radar compares the viewed player with the community over the last 30 days of ranked and standard matches. Each axis is where the player's average sits among community values (50 = typical): Damage Dealer (damage per minute), Farming (net worth per minute), Tank (damage taken per minute, which also rises when feeding), Support (healing per minute), Pusher (objective damage per minute) and Early Impact (net worth and kills + assists at 10:00). The highest axis is highlighted. It describes activity, not skill.

## Scoreboard profile links

On the post-game and match-details scoreboard, clicking a player's name opens that player's profile. Hovering the name underlines it. Bots have no link. The account comes from the scoreboard's own name panel at click time, so a row reused for another match opens the right player.

## Credit

The bottom-right corner of the dashboard profile page shows `ShowRank v<version> · made by hanturaya`. Clicking `hanturaya` opens https://x.com/hanturaya.

## Editions

| Build | Missing-lane UI | Build artifact |
| --- | --- | --- |
| `build_showrank_barebones.ps1` | `MISSING` portrait indicator and hero-icon announcement | `showrank_barebones_dir.vpk` |
| `build_showrank_barebones.ps1 -NoMissing` | None | `showrank_barebones_no_missing_dir.vpk` |

The editions override the same Panorama resources and install as `pak89_dir.vpk`. Install only one edition at a time.

## Build it yourself

Run this from the collection root to build both editions:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_showrank_barebones.ps1 -Both
```

Other switches, checks and release steps are in [docs/BUILD.md](docs/BUILD.md). How the runtime works is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

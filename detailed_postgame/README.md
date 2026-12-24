# Detailed Post Scoreboard Menu (Detailed Postgame v5)

Detailed Postgame adds two things to Deadlock's post-game page: a detailed stats board on the **Scoreboard** screen, and a **MATCH REPLAY** page that plays the whole match on a map.

## The board

The board appears when the post-game page opens a match.

- **Player stats.** Exact souls, kills, deaths, assists, player damage, objective damage, and healing with barriers.
- **Swap a row.** Click a row name to show another stat of its kind: souls per minute, KDA, damage taken, kill participation, damage per minute or per life, damage by type, healing only, or barriers. Right click goes back. Your choices are saved.
- **Souls by source.** Each player's five biggest sources, in percent: troopers, neutrals, breakables, team bonus, enemy kills, objectives, urn, assists, or denies.
- **Final items.** Items in buy order, with empty slots and locks on the extra slots the team did not unlock. Hover an item to see when it was bought.
- **Soul lead graph.** Objective markers, the final lead, and each team's biggest lead (marked when it is at least 1.5K, more in a one-sided match, and the match did not end there). Hover the graph to see the board at that moment; assists, KDA, kill participation, healing only, and barriers stay at their final values.
- **Damage breakdown.** Click DAMAGE BREAKDOWN or press **Ctrl+Shift+F8** on the Scoreboard screen. Under PLAYER DAMAGE it lists gun, headshots, melee, abilities, and items, largest first. Past 12 lines, the smallest are grouped as OTHER. All 12 players share one bar scale.
- **Cards.** Hero art, and MVP and Key Player slips. Hover a card for Create Build, and for Commend in a match you played.
- **Header.** Team net worth, kills, game time, game mode, and match id. Click the match id to copy it.
- **Bottom controls.** The page's own arrows, dots, and REPLAY button show for 5 seconds, then hide. Hover that spot to bring them back.

## MATCH REPLAY

Click the replay icon after Graphs in the page's bottom navigation.

### Map and camera

- 3D shows real building heights with the rooms open. 2D is flat with north up.
- Heroes move for the whole match with their health. Skulls mark deaths.
- Guardians, Walkers, Base Guardians, Shrines, and Patrons turn grey when they are destroyed.
- The map also shows ziplines, troopers, the urn and its carrier, the rift, both bridge buffs, and the mid-boss pit with its rejuvenators and timers.

| Control | Action |
|---|---|
| Drag | Turn and tilt in 3D, move in 2D |
| Mouse wheel | Zoom at the cursor |
| Middle drag, or W A S D | Move |
| Q / E | Turn |
| R | Reset the view |
| SPACE | Play or pause |
| Z | Draw on the map |
| X / C while you draw | Next colour / undo |
| Click a player | Follow that player |
| Click a player's colour bar | Draw that player's path |

### Playback

- Speeds run from 1x to 64x. The clock, kills, and net worth match the moment shown.
- The play bar marks destroyed buildings, rejuvenators, and delivered urns. Hover the time track to see every death.
- A kill feed lists kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators, soul bags, and the urn.

### Players at the sides

- Each player shows kills, deaths, assists, health, and respawn time.
- Four abilities look as they do in the game's HUD, with upgrades, charges, and cooldowns. Items show what the player owned at that moment, with active item cooldowns.
- Cooldowns are exact when the match's demo has the data. Nothing shows while that data loads. If the demo was read but the exact data cannot be had, an estimate is marked `~` and the status line says so. Without a demo, no cooldowns show.

### Hero statuses

- The replay shows stun, sleep, silence, cube (Viscous), movement lock, curse, root, hex, chained, Eternal Night, dragged (Luggage Cart), pulled down, and fear. Blind, crow, disarm, and bleed are estimates marked `~`.
- Each status shows the ability that caused it, and the caster where the demo names one.
- A hero on the map shows one main status: a Cube first, then ultimates, then game-changing items and abilities, then the rest. The side row lists every active status with the seconds left.

### Settings

The menu button at the right end of the play bar opens these settings:

- **TRAILS.** How long a path stays: 5 seconds to 5 minutes, or the whole match.
- **HEIGHT.** Cuts the map at a chosen height.
- **HOLES.** See-through holes in the buildings round the followed hero and the dummies, or round every hero.

DUMMIES in the play bar opens every hero, to put on the map in either team's colour. The 3D map works on DirectX 11 and Vulkan.
- **DRAW.** Sketch on the map.
- **SNOW.** Turns the winter snow on or off until you close the game.

## Install

1. Put `pak11_dir.vpk` in `Deadlock\game\citadel\addons`.
2. Restart Deadlock.

- Observer HUD (pak10) and DLF (pak01) change the same page. If you have either one, its board shows instead of this one. ShowRank works alongside this mod.
- While pak11 is installed, it replaces the game's Panorama pixel shader files. The game's own menus look the same.

[docs/INSTALL.md](docs/INSTALL.md) has the details.

## Web requests

The board reads the stock post-game page. These features also use the web, through <https://hantu-raya.github.io/hpv2-store/dps/v1/> in a hidden panel:

- **Row choices.** That page saves them on your PC, in Steam's browser profile.
- **Purchase times.** It fetches the match from deadlock-api.com when you first hover the graph or a player's items, once per match per session.
- **MATCH REPLAY.** It fetches the match from deadlock-api.com when you first open the replay. If deadlock-api does not have the match yet, you see a message.
- **Demo events.** It then asks deadlock-api to read the match's demo for the feed, exact cooldowns, statuses, and paths. This takes seconds for a demo that was read before, and up to a few minutes otherwise. You can watch in the meantime.

Valve does not keep every demo. Without one, a line on the page says what is missing.

## More

- What changed in v5: [promo/changelog_v5.md](promo/changelog_v5.md)
- For developers: [AGENTS.md](AGENTS.md) and [docs/guide/README.md](docs/guide/README.md)

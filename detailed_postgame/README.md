# Detailed Post Scoreboard Menu (Detailed Postgame v5)

A detailed stats board on the post-game **Scoreboard** screen. It appears whenever the stock post-game page opens a match.

- Exact numbers per player: souls, kills, deaths, assists, player damage, objective damage, healing (with barriers)
- Click a row name to swap it to another stat of its kind (souls/min, KDA, damage taken, kill participation, damage per minute or per life, damage by type, healing only, barriers); right click goes back; the choices are kept
- Souls by source per player (troopers, neutrals, breakables, team bonus, enemy kills, objectives, urn, assists, denies)
- Final items in buy order, empty slots, locks on extra slots the team did not unlock, buy time on hover
- Hero art, MVP and Key Player slips; commend and Create Build on card hover
- Team net worth, kills, game time, game mode and match id in the header
- Soul lead graph with objective markers, both teams' peak leads and the final lead (the final lead's tag hangs outside the graph's right edge)
- Hover the graph to see the whole board at that moment of the match
- The page's bottom controls (screen arrows and dots, REPLAY) hide while the board is shown and slide back in when you hover that spot; they show for 5 s when the board first appears
- Damage breakdown: the DAMAGE BREAKDOWN button, or **Ctrl+Shift+F8** (fixed, only on the Scoreboard screen), lists each player's damage dealt by type under PLAYER DAMAGE: gun, headshots, melee and each ability with its icon, largest first, bars on one scale for all 12 players
- One look, Paper (no look switch). The paper uses the stock commend plate as its torn edge

**MATCH REPLAY** (a new button in the page's bottom nav, the replay icon after Graphs, opens its own page). The whole match on a map of the city, in the game's own flat look:

- Every player moves on the map for the whole match: hero icons in rings filled with the team's colour, with health; skulls where players died; Guardians, Walkers, Base Guardians, Shrines and Patrons that grey out when destroyed; the ziplines; the urn carrier with the urn at his ring's lower right
- 3D (tilted, real building heights, the rooms inside open so the jungle shows) or 2D (flat, north up)
- Camera: drag (left or right button) to turn and tilt, from overhead down to near the street; mouse wheel to zoom at the cursor; middle-drag or W A S D to move; Q / E to turn; R to reset
- The settings menu (the burger button at the play bar's right end): TRAILS - / + (5 s to 5 min, or the whole match), BUILDINGS (SHADER, the default, needs DirectX 11; LAYERS for Vulkan), HEIGHT (cut the map at a world height), DRAW, SNOW, and a key to the play bar's markers
- Play / pause (SPACE), speed 1x to 64x, the clock and both teams' kills and net worth at that moment; the play bar marks destroyed buildings, rejuvenators and delivered urns on the side of the team they count for, and every death when you hover the time track
- Both teams' players at the sides with kills / deaths / assists, health and respawn time; click one to follow them
- Each player's four abilities as the game's HUD draws them (dim until learned, the rim notched with the upgrades and the stock dashed ring from the first upgrade on, the cooldown sweep and seconds: exact from the demo's cooldown tables, an estimate marked `~` without them) and the items he owns at that moment, with the cooldown of an active item
- The stock low-health flash on a hero's map icon and side-panel face below 30 % health
- **Hero statuses**: STUN, SLEEP, SILENCE, CUBE (Viscous's Restorative Goo), movement lock (hooks, Lash's ultimate and ground strike), CURSE, ROOT, HEX, CHAINED, ETERNAL NIGHT, DRAGGED (Luggage Cart), PULLED DOWN and FEAR, and the estimated BLIND, CROW, DISARM and BLEED (marked `~`), each with the ability that applied it and its caster where the demo names them. The map button shows one main status as a second ring with a glyph and the ability's icon, chosen by source: **a Cube first**, then **ultimates**, then **game-changing items and abilities**, then the rest, and within a tier by how much it disables. Every side row lists all its active statuses with the seconds left
- Both bridge buffs with the time to the next one, the mid-boss pit with its rejuvenator crystals and the time until it is back
- Trails: click a player's colour bar (each of the twelve has his own colour; Amber warm, Sapphire cool) to draw his path
- A kill feed like the game's: kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators (stolen ones marked), soul bags (stolen or recovered), the urn picked up, dropped and returned
- Troopers as circles in their team's colour; DRAW (Z) for coaching sketches on the map
- **Winter snow** like the game's ESC menu: falling snow behind the map and over the page, piles on the bars and panels. SNOW ON / OFF in the settings menu. It needs the game's winter sheet; without it there is no snow and nothing else changes

Changes since v4: `docs/changelogs/2026-12-22_detailed_postgame_v5_builds.txt`. Store texts: `promo/gamebanana.html`, `promo/discord.txt`.

## Web requests

Everything on the board is read from the stock post-game page, except:

- The row choices are saved by <https://hantu-raya.github.io/hpv2-store/dps/v1/> (hpv2-store), loaded in a hidden `CitadelHTMLPanel`. It keeps them in `localStorage` in Steam's CEF profile.
- Purchase times: on the first hover of the graph or of a player's items, that page fetches the match metadata from deadlock-api.com, once per match per session.
- MATCH REPLAY: the same page fetches the match metadata from deadlock-api.com (its per-second player positions, deaths, objectives, item and ability buys) when the replay page is first opened for a match, and hands it to the game in pieces. A match deadlock-api does not have yet shows a message instead.
- MATCH REPLAY events: then the page asks deadlock-api to read the match's demo (soul bags, the urn, rejuvenators, assists, casts, exact cooldowns and the hero statuses, in a few jobs). The replay plays meanwhile; the feed and cooldowns fill in when it is ready (seconds for a demo deadlock-api has read before, up to a few minutes otherwise). Only matches whose replay Valve still keeps have a demo; without one, a line under the feed says what is missing.

## Install

Put `pak11_dir.vpk` in `Deadlock\game\citadel\addons`, then restart Deadlock.

Observer HUD (pak10) and DLF (pak01) ship their own versions of this board and override the same post-game page. If either is installed, its board shows instead of this one. Works alongside ShowRank. The MATCH REPLAY buildings use a shader that needs the game's DirectX 11 renderer; on Vulkan switch BUILDINGS to LAYERS. While pak11 is installed it also replaces the game's Panorama pixel shader file (stock draws look the same). More in [docs/INSTALL.md](docs/INSTALL.md).

## For developers

Start with [AGENTS.md](AGENTS.md); the guide is [docs/guide/README.md](docs/guide/README.md), the build is [docs/BUILD.md](docs/BUILD.md), the install is [docs/INSTALL.md](docs/INSTALL.md), the live results are [docs/reference/LIVE-VERIFIED.md](docs/reference/LIVE-VERIFIED.md).

- Colours live in `styles/detailed_postgame/pg_tokens.css` (the subset of Observer HUD's tokens the board uses); `pg_board.css` uses them by name.
- `pg_damage_icons.js` and `pg_item_icons.js` are copies of Observer HUD's generated icon tables (ability and item English name to icon). Regenerate them there and copy again; do not edit them here.
- The board ships no image files: the torn paper edges are masked with the stock commend plate (`post_game/commend_bg`). The replay page's map images come from `scripts/gen-replay-map.py` (the city blockout as 11 height levels, the ground, the ziplines, the nav icon, and `rp_city`, the height texture the building shader reads). The shader file in `raw/` comes from `scripts/gen-replay-shader.py`.

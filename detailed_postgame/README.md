# Detailed Post Scoreboard Menu (Detailed Postgame v4)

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

**MATCH REPLAY** (a new button in the page's bottom nav, the replay icon after Graphs, opens its own page):

- Every player moves on a 3D map of the city for the whole match: hero icons with team rings and health, skulls where players died, Guardians, Walkers and Patrons that grey out when destroyed, the ziplines
- 3D (tilted, real building heights) or 2D (flat, north up); the buildings are drawn with a shader, and the rooms inside them are open so the jungle shows
- BUILDINGS SHADER / LAYERS switch in the control bar: SHADER (the default, needs DirectX 11) or LAYERS (the same map without the shader; use it if you run the game on Vulkan)
- Camera: drag (left or right button) to turn and tilt, from overhead down to near the street; mouse wheel to zoom at the cursor; middle-drag or W A S D to move; Q / E to turn; R to reset
- Play / pause (SPACE), speed 1x to 64x, a timeline with every kill and objective to jump to, the clock and both teams' kills at that moment
- Both teams' players at the sides with kills / deaths / assists, health and respawn time; click one to follow them
- Each player's four abilities as the game draws them (dim until learned, the upgrade pips, the cooldown: exact for the ultimate, an estimate for the others, marked `~`) and the items he owns at that moment
- The stock low-health flash on a hero's map icon and side-panel face below 30 % health
- Every building where the game has it (Guardians, Walkers, Base Guardians, Shrines, Patrons), the mid-boss pit with its rejuvenator crystals and the time until it is back, and both bridge buffs with the time to the next one
- Trails: click a player's colour bar (each of the twelve has his own colour; Amber warm, Sapphire cool) to draw his path; TRAILS - / + sets how long it stays (5 s to 5 min, or the whole match)
- A kill feed like the game's: kills with assists, the killing ability and souls, first blood, buildings, the mid-boss, rejuvenators (stolen ones marked), soul bags (stolen or recovered), the urn picked up and returned

Changes since v3: `docs/changelogs/2026-12-10_detailed_postgame_v4_builds.txt`. Store texts: `promo/gamebanana.html`, `promo/discord.txt`.

## Web requests

Everything on the board is read from the stock post-game page, except:

- The row choices are saved by <https://hantu-raya.github.io/hpv2-store/dps/v1/> (hpv2-store), loaded in a hidden `CitadelHTMLPanel`. It keeps them in `localStorage` in Steam's CEF profile.
- Purchase times: on the first hover of the graph or of a player's items, that page fetches the match metadata from deadlock-api.com, once per match per session.
- MATCH REPLAY: the same page fetches the match metadata from deadlock-api.com (its per-second player positions, deaths, objectives, item and ability buys) when the replay page is first opened for a match, and hands it to the game in pieces. A match deadlock-api does not have yet shows a message instead.
- MATCH REPLAY events: then the page asks deadlock-api to read the match's demo (one job; soul bags, the urn, rejuvenators, assists, casts, ultimate cooldowns). The replay plays meanwhile; the feed and cooldowns fill in when it is ready (seconds for a demo deadlock-api has read before, up to a few minutes otherwise). Only matches whose replay Valve still keeps have a demo; without one, a line under the feed says what is missing.

## Install

Put `pak11_dir.vpk` in `Deadlock\game\citadel\addons`, then restart Deadlock.

Observer HUD (pak10) and DLF (pak01) ship their own versions of this board and override the same post-game page. If either is installed, its board shows instead of this one. Works alongside ShowRank. The MATCH REPLAY buildings use a shader that needs the game's DirectX 11 renderer; on Vulkan switch BUILDINGS to LAYERS. While pak11 is installed it also replaces the game's Panorama pixel shader file (stock draws look the same). More in [docs/INSTALL.md](docs/INSTALL.md).

## For developers

Start with [AGENTS.md](AGENTS.md); the guide is [docs/guide/README.md](docs/guide/README.md), the build is [docs/BUILD.md](docs/BUILD.md), the install is [docs/INSTALL.md](docs/INSTALL.md), the live results are [docs/reference/LIVE-VERIFIED.md](docs/reference/LIVE-VERIFIED.md).

- Colours live in `styles/detailed_postgame/pg_tokens.css` (the subset of Observer HUD's tokens the board uses); `pg_board.css` uses them by name.
- `pg_damage_icons.js` and `pg_item_icons.js` are copies of Observer HUD's generated icon tables (ability and item English name to icon). Regenerate them there and copy again; do not edit them here.
- The board ships no image files: the torn paper edges are masked with the stock commend plate (`post_game/commend_bg`). The replay page's map images come from `scripts/gen-replay-map.py` (the city blockout as 11 height levels, the ground, the ziplines, the nav icon, and `rp_city`, the height texture the building shader reads). The shader file in `raw/` comes from `scripts/gen-replay-shader.py`.

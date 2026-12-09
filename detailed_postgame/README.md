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

Changes since v3: `docs/changelogs/2026-12-10_detailed_postgame_v4_builds.txt`. Store texts: `promo/gamebanana.html`, `promo/discord.txt`.

## Web requests

Everything on the board is read from the stock post-game page, except:

- The row choices are saved by <https://hantu-raya.github.io/hpv2-store/dps/v1/> (hpv2-store), loaded in a hidden `CitadelHTMLPanel`. It keeps them in `localStorage` in Steam's CEF profile.
- Purchase times: on the first hover of the graph or of a player's items, that page fetches the match metadata from deadlock-api.com, once per match per session.

## Install

Put `pak11_dir.vpk` in `Deadlock\game\citadel\addons`, then restart Deadlock.

Observer HUD (pak10) and DLF (pak01) ship their own versions of this board and override the same post-game page. If either is installed, its board shows instead of this one. Works alongside ShowRank.

## For developers

- Colours live in `styles/detailed_postgame/pg_tokens.css` (the subset of Observer HUD's tokens the board uses); `pg_board.css` uses them by name.
- `pg_damage_icons.js` and `pg_item_icons.js` are copies of Observer HUD's generated icon tables (ability and item English name to icon). Regenerate them there and copy again; do not edit them here.
- No image files ship: the torn paper edges are masked with the stock commend plate (`post_game/commend_bg`).

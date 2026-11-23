# Detailed Post Scoreboard Menu (Detailed Postgame v3)

A detailed stats board on the post-game **Scoreboard** screen. It appears whenever the stock post-game page opens a match.

- Exact numbers per player: souls, kills, deaths, assists, player damage, objective damage, healing (with barriers)
- Click a row name to swap it to another stat of its kind (souls/min, KDA, damage taken, kill participation, damage per minute or per life, damage by type, healing only, barriers); right click goes back; the choices are kept
- Souls by source per player (troopers, neutrals, breakables, team bonus, enemy kills, objectives, urn, assists, denies)
- Final items in buy order, empty slots, locks on extra slots the team did not unlock, buy time on hover
- Hero art, MVP and Key Player slips; commend and Create Build on card hover
- Team net worth, kills, game time, game mode and match id in the header
- Soul lead graph with objective markers, both teams' peak leads and the final lead
- Hover the graph to see the whole board at that moment of the match

Changes since v2: `promo/changelog_v3.md`. Store texts: `promo/gamebanana.html`, `promo/discord.txt`.

## Web requests

Everything on the board is read from the stock post-game page, except:

- The row choices are saved by <https://hantu-raya.github.io/hpv2-store/dps/v1/> (hpv2-store), loaded in a hidden `CitadelHTMLPanel`. It keeps them in `localStorage` in Steam's CEF profile.
- Purchase times: on the first hover of the graph or of a player's items, that page fetches the match metadata from deadlock-api.com, once per match per session.

## Install

Put `pak11_dir.vpk` in `Deadlock\game\citadel\addons`, then restart Deadlock.

Observer HUD (pak10) and DLF (pak01) ship their own versions of this board and override the same post-game page. If either is installed, its board shows instead of this one. Works alongside ShowRank.

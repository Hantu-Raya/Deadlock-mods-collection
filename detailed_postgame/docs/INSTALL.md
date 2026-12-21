# Install

Detailed Postgame is one file, `pak11_dir.vpk`, for any player. It ships no VData, so it is fine to play matches with it installed.

## Install the pak

1. Get `pak11_dir.vpk`: build it ([BUILD.md](BUILD.md)) or take it from a release archive (`Detailed_Postgame_v<ver>_<yy.MM.dd>.7z`, which holds only that file).
2. Close Deadlock.
3. Put the file in `<Deadlock>\game\citadel\addons`. Create the `addons` folder if it does not exist.
4. Start Deadlock and open a finished match (the post-game page, or `citadel_match_details <id>` in VConsole). The board draws on the Scoreboard screen; MATCH REPLAY is the last item of the page's bottom nav.

`build_detailed_postgame.ps1 -Install` does steps 1 and 3 in one run and keeps a timestamped backup of the pak it replaces.

A pak change needs a full game restart (there is no retail Panorama reload).

## DirectX 11 and the building shader

The MATCH REPLAY buildings are drawn by a shader (`raw/shaders/vfx/panorama_pc_50_ps.vcs` in the pak) that only the DirectX 11 renderer reads. On Vulkan the buildings would not draw as designed: switch BUILDINGS to LAYERS in the replay's control bar (the choice is kept for the game session). While pak11 is installed it replaces the game's Panorama pixel shader file for every draw (stock draws are byte-identical); after a game update the shipped file may be for an older build, see [UPDATING.md](guide/UPDATING.md#2b-the-stock-panorama-shader). pak79 (the 3D minimap POC) is retired and not needed.

## Pak numbering

Deadlock reads every `pakNN_dir.vpk` in `addons`. When two paks hold the same file, the one with the lower number wins. This mod is `pak11` and replaces one stock file, `post_game/citadel_db_page_post_game_new.xml`. Only one pak can own that page:

- Only one pak can own that page. With pak01 (DLF) or pak10 (Observer HUD) also installed, their board shows (the lower pak number wins); `-Install` warns when an installed lower pak ships the page. ShowRank's `citadel_db_post_game_scoreboard_new.xml` does not clash with it.

Observer HUD (pak10) and DLF (pak01) ship their own versions of this board, so with either installed their board shows and this one does not (`-Install` warns). ShowRank's `citadel_db_post_game_scoreboard_new.xml` does not clash with it. Keep one Detailed Postgame pak in `addons`.

## What the pak needs on the network

The board works offline except for three things, all through the relay page (`hpv2-store`, `dps/v1`): saved row choices (they are kept in Steam's CEF profile), item purchase times, and the whole MATCH REPLAY (positions and events from deadlock-api.com). See the "Web requests" section of the [README](../README.md#web-requests).

## Mod user checklist after installing

- Scoreboard screen shows the board (stock team names, Steam names on the plates).
- The bottom nav has a replay icon after Graphs; the console shows `[DPS]` lines and no errors.
- If another board shows instead, an installed pak01 or pak10 owns the page.

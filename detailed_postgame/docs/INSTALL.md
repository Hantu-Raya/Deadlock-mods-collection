# Install

Detailed Postgame is one file, `pak11_dir.vpk`, for any player. It ships no VData, so it is fine to play matches with it installed.

## Install the pak

1. Get the release archive `Detailed_Postgame_v<ver>_<yy.MM.dd>.7z`, which holds only `pak11_dir.vpk`.
2. Extract `pak11_dir.vpk` from the archive.
3. Close Deadlock.
4. Open the folder `<Deadlock>\game\citadel\addons`. Create `addons` if it does not exist.
5. Put `pak11_dir.vpk` in that folder.
6. Start Deadlock. A pak change needs a full game restart.
7. Open a finished match on the post-game page.
8. Check that the Scoreboard screen shows the board, with stock team names and Steam names on the plates.
9. Click the replay icon, the last item of the page's bottom nav (after Graphs), to open MATCH REPLAY.

If you build the mod yourself, `build_detailed_postgame.ps1 -Install` builds and installs it and keeps a timestamped backup of the pak it replaces ([BUILD.md](BUILD.md#build)).

To open a match by id, enter `citadel_match_details <id>` in VConsole.

## Remove the pak

1. Close Deadlock.
2. Delete `pak11_dir.vpk` from `<Deadlock>\game\citadel\addons`.

## DirectX 11 and the building shader

The MATCH REPLAY buildings are drawn by a shader inside the pak that only the DirectX 11 renderer reads. On Vulkan the buildings do not draw as designed. To switch to the version without a shader:

1. Open MATCH REPLAY.
2. Click the settings (burger) button at the right end of the control bar.
3. Select LAYERS under BUILDINGS. The choice is kept for the game session.

The shader file replaces the game's Panorama pixel shader for every draw while pak11 is installed (stock draws are byte-identical). After a game update the shipped file may be for an older build. Remove the pak until an updated one is out ([why](guide/UPDATING.md#2b-the-stock-panorama-shader)). The old 3D minimap test pak, pak79, is retired and not needed.

## Pak numbering

- Deadlock reads every `pakNN_dir.vpk` in `addons`. When two paks hold the same file, the one with the lower number wins.
- This mod is `pak11`. It replaces one stock layout, `post_game/citadel_db_page_post_game_new.xml`, and the Panorama pixel shader above.
- Only one pak can own the post-game page. With pak01 (DLF) or pak10 (Observer HUD) installed, their board shows and this one does not (`-Install` warns).
- ShowRank's `citadel_db_post_game_scoreboard_new.xml` does not clash with it.
- Keep one Detailed Postgame pak in `addons`.

## What the pak needs on the network

The board works offline except for two things, saved row choices and item purchase times. They and the whole MATCH REPLAY go through the relay page (`hpv2-store`, `dps/v1`). Saved row choices are kept in Steam's CEF profile. Match data, positions and events come from deadlock-api.com. See the [README](../README.md#web-requests).

## If something is wrong

- If another board shows instead, an installed pak01 or pak10 owns the page.
- If nothing shows, search the console for `[DPS]` lines and errors.
- If the replay says "THE REPLAY PAGE IS OUT OF DATE", the relay page your game cached is old. Try again after about 10 minutes.

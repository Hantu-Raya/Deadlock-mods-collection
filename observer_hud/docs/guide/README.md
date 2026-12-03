# Observer HUD (community edition)

A spectator top bar that community organisers can use for their own Deadlock tournaments. It is separate from `dlf/`, which carries one league's branding. This one should look like part of the base game and carry the organiser's event name, stage, team names, logos and series score.

## Status

**0.3.2 is published** ([GameBanana](https://gamebanana.com/mods/731315), 2026-11-10: 0.3.1's fixes, 2 or 3 bans per team and more bug fixes; `docs/changelogs/2026-11-10_observer_hud_0_3_0_to_0_3_2_builds.txt`). 0.1.0 brought two looks picked in the editor, Base Game+ Names (default) and Night Desk (with the soul lead graph), objective cues, the ability status column and purchase notices, as pak10. **0.2.0** (never released) added the Night Shift post-game board (exact stats, souls by source, final items, the soul lead line with objectives, torn-paper header), aliases by Steam account, and team cards tied to the match id through the store v2 page. **0.3.0** (carries 0.2.0) adds the lobby setup: on the private-lobby page, which has no Escape menu, the team titles show and edit the HUD's team names, tags, logos, series and bans (hero picker); a click on a player's name sets an alias; an Observer HUD block under the match settings holds the format, stage, SWAP HUD SIDES, CLEAR BANS and SHARE (copy or import a setup code, RESET ALL). Read `AGENTS.md` for the runtime, build and verification; `MAP.md` for status and the changelog; `PLAN.md` for the design history (publishing needs the user's go-ahead).

```powershell
node observer_hud/scripts/validate-observer-hud.js
powershell -ExecutionPolicy Bypass -File build_observer_hud.ps1 -Install
```

The pak is for observer PCs only: it ships spectator ability/modifier VData, so rebuild it after every Deadlock patch and do not play matches with it installed.

Other mods: when two paks in `addons` ship the same file, the game loads the one with the lower number (`pak05` beats `pak10`; live 2026-12-03). Observer HUD replaces `hud_spectate_bar.xml`, `citadel_status_effect.xml`, `citadel_hud_data_feed_info.xml`, `citadel_db_page_private_lobby.xml`, `post_game/citadel_db_page_post_game_new.xml`, `abilities.vdata` and `modifiers.vdata`. A mod with a lower number that replaces one of them wins, and that part of Observer HUD stops (for `hud_spectate_bar.xml`, all of it). Observer HUD checks each layout: the editor's banner names another mod's status, kill feed, private-lobby or post-game layout (the last two after that page has shown), and when its own `hud_spectate_bar.xml` loses, the Escape menu shows "OBSERVER HUD DID NOT START" and the private-lobby page says the HUD part did not start. The fix is the same each time: give Observer HUD's pak a lower number than the other mod's (that mod's change to the file then stops) or remove that mod. The VData cannot be checked. Mods that change the stock top bar, player cards, team panels, `hud.xml`, the Escape menu, the pause screen, the kill feed, the far-away markers or the shop are listed in the banner: as a note while nothing Observer HUD reads is missing, as a warning when they remove or change a panel it reads. Other HUD mods are not supported: run Observer HUD without them.

Design history: round 1 (designs 1-5), round 2 (6-10, hybrids of 2 and 5), RzR's feedback on 8 · Hairline, then round 3, 11 · Base Game+, the stock top bar plus the tournament additions (`docs/decisions/`, `docs/research/designs/index.html`).

## Layout

```text
observer_hud/             the mod; paths below and in the docs are relative to it
  panorama/               layouts, scripts, styles; see docs/memory/AGENTS.md
  stock/                  pinned GameTracking layouts for the validator
  scripts/                validate-observer-hud.js, verify-postgame-live.js, refresh-stock.py, make-torn-masks.py
  orgs/                   organisation variants (docs in docs/reference/orgs/)
  shots/live/             in-game screens (git-ignored)
  tools/
    extract_design_assets.py   writes docs/research/designs/assets/
    render_shots.mjs      node observer_hud/tools/render_shots.mjs [--long] <design ids>; fails on page errors
    cc_live/              live crowd-control-by-source overlay prototype
  docs/                   every doc, research file and memory; index in docs/README.md
    guide/                  this page, CONTEXT.md (terms), SPEC.md (behavior)
    reference/              CATALOG.md (every file, what loads it), MAP.md (status, changelog), orgs/
    decisions/              adr/, PLAN.md, plans and Fable's design picks
    research/
      ENGINE.md, LIVE-VERIFIED.md   engine evidence, live acceptance ledger
      spike-injection.md, objective-timers.md   spike results, objective schedule
      live/                 board verification results
      scoring/
        asset-triage.json   jevify triage of 2,786 pak01 panorama images
        design-scoring.json round 1 jevify scores and head-to-head results
        design-scoring-round2.json   round 2 head-to-head, with 2 and 5 as anchors
      spike/                throwaway injection spike (not shipped)
      designs/
        index.html          picker page (screenshots, tradeoffs, recommendations)
        d1-…d5-*.html       round 1, one mockup each; same mock match from shared/data.js
        d6-…d10-*.html      round 2 (2 x 5 hybrids) on shared/hybrid.css + hybrid.js
        shared/base.css     stage, palette, Panorama-safe CSS rules
        shots/              1920x1080 renders (round 2 also as *-long.png; git-ignored)
        assets/             generated, git-ignored: game art, fonts and masks
    memory/AGENTS.md        agent rules (observer_hud/AGENTS.md points here)
```

## Rebuild the preview assets

```powershell
py observer_hud/tools/extract_design_assets.py
```

The script extracts the chosen images from the installed game's `pak01_dir.vpk` with `.tmp/source2viewer-cli/Source2Viewer-CLI.exe`, copies the mock roster, builds the backdrop from a real match frame (`.scratch/qollock_sb/shot.jpg`), and writes `docs/research/designs/assets/generated.css`. That file holds the game fonts and SVG masks as data URIs, because Chrome refuses `file://` fonts and masks. The assets belong to Valve and are only used for local previews. In game the mod uses the same files by their `s2r://` paths, and Reaver, Retail Demo and VALVE Oracle already ship with Deadlock, so unlike DLF there are no fonts to install.

## Mockup rules

The mockup CSS is limited to what Panorama can draw: gradients, images, borders, radii, opacity, transforms, masks (`opacity-mask`) and text-shadow. The known exceptions to port are listed below:

- the dead-player greyscale uses CSS `filter`; in game it becomes `saturation` or a dark overlay panel;
- the conic gradients in designs 2 and 4 become a baked texture (2) or the radial clip arc (4);
- the trend graph in design 5 has no runtime SVG and needs a scripted panel.

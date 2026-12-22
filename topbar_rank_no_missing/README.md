# TopBar Rank Barebones, No-missing edition (deprecated)

> **Deprecated (December 2026).** Use the [Show Rank Merger](https://hantu-raya.github.io/Show-rank-merger/) instead: it combines the current [Top Bar Plus](https://gamebanana.com/mods/623518) and [ShowRank](https://gamebanana.com/mods/681028) downloads into one VPK. This folder still holds the old V40D merge for reference. It gets no fixes or game updates.

This is the rank-only edition of the V40D TopBarPlus clean cutover. It retains the supplied V40D TopBarPlus module and merges the current ShowRank Barebones rank surfaces into it; it is not the former combined V40 HUD and does not load a canonical ShowRank bridge.

## Source and architecture

The source tree owns the 16 TopBarPlus base assets derived from the supplied `G:\v40d_top_bar_plus.zip`. Its archive witnesses are:

- ZIP SHA-256: `9610965fc621c7d2f8fa5054c79c1d31f32ef30bb93dfd2ea2475598ba6bd608`
- VPK SHA-256: `986d28a49f06919d84a090e9921929075fb2b9c5a445df58de13b1e06921d10d`

This source tree packages 23 assets: all V40D assets; profile-card, dashboard-profile, context-menu, Escape-menu, and player-list rank layouts; one ES5 Barebones runtime; and one Barebones style. The topbar-root and topbar-player layouts are merged replacements within that set, not overlays. Native `GameTime` and every TopBarPlus script include remain intact. The V40D base assets are kept byte-for-byte unchanged.

The runtime and stylesheet are authored source templates. They retain one viewed-profile identity-policy seam and one `Stats vs Community` composition seam; tests and the builder resolve those seams from `scripts/viewed-profile-identity-policy.js` and `profile_stats_community/` through `scripts/profile-stats-community-composition.js` with this package as host root. No generated comparison implementation is copied into this edition.

The composed runtime owns current `/rank/image?` badge and team-average APIs, viewed-profile identity witnesses, duplicate hero/account safety, unified roster reads, bounded Escape probing, centralized Escape readiness, six/twelve verified-account caching, native Escape behavior, and rank surfaces on profile, context menu, topbar, team average, and player list. It remains separate from standalone `showrank_barebones`, which is a different mod and release path.

## What this edition excludes

This edition contains no missing-lane features: no missing labels, portrait darkening, clock polling, notification root, or hero-icon announcements. Choose `../topbar_rank` when those alert features are required.

## Build and install

From the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_topbar_rank_barebones_no_missing.ps1 -KeepStaging
```

The builder validates this package's exact 23-asset inventory, composes its runtime and stylesheet with `--host-root`, then compiles and validates the staged outputs. Use `-Install` only to place the result at:

```text
G:\SteamLibrary\steamapps\common\Deadlock\game\citadel\addons\pak89_dir.vpk
```

The build artifact is `topbar_rank_barebones_no_missing_dir.vpk`. The alert and no-missing editions both target `pak89_dir.vpk`; they are mutually exclusive, so install only one at a time.

## Validation boundary

Source and build validation can verify source contracts, composition, staged content, and the artifact. They are not live in-game proof. Verify rank rendering, viewed-profile links, `Stats vs Community`, Escape behavior, and TopBarPlus UI in Deadlock after installation.

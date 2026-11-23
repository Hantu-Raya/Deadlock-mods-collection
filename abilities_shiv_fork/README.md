# abilities_shiv_fork

Local fork of the abilities **pak03** ("filter_for_passive_and_active_items_yesBehaviour", GameBanana 601444) with one extra change: Shiv's dash camera. Not for publishing.

The original module (`abilities/`, `scripts/build-abilities.js`, its archives) is never edited. `build.js` copies `abilities/scripts` (VData baselines and transforms) into its own `src/`, runs the same pak03 steps through the functions `build-abilities.js` exports (healthbar overrides, `active.py`, behavior check, compile, stock RERL injection, pack), then applies `shiv_dash_camera.py`. Everything it writes stays under `abilities_shiv_fork/`, except `--deploy`.

Why pak03: the game uses one `scripts/abilities.vdata_c`, and pak03 already ships one, so a second copy in another pak would be ignored or would drop the passive-items change.

## Build

```
node abilities_shiv_fork/build.js [stock|zoom|swoop] [nolag | lag=<seconds>] [keep] [--deploy] [--game-pak <citadel\pak01_dir.vpk>]
```

- Output: `out/pak03_shiv_<variant>[_nolag | _lag<seconds>][_keep].vpk`, for example `pak03_shiv_stock_lag0.15.vpk`.
- `--deploy` refuses while Deadlock runs, backs up the installed `addons/pak03_dir.vpk` once to `backup/pak03_dir.original.vpk`, then installs the build as `pak03_dir.vpk`.
- Back to default: copy `backup/pak03_dir.original.vpk` over `addons/pak03_dir.vpk`.
- The input is the original module's baseline. After a game update refresh it there (`node scripts/build-abilities.js --refresh-from-steam-tracking`), then rebuild here.

**Installed (2026-11-14): `stock lag=0.15`**, so the only change from the original pak03 is `m_flLagTime` 0.3 → 0.15.

## What the options change

Everything is inside `citadel_ability_shiv_dash`; the rest of the file is the original pak03 byte for byte (checked after each build by decompiling both and diffing). FOV and Shiv's normal camera are never touched.

The dash has two camera sequences:
- `m_cameraSequenceCastStart`, the 0.25 s wind-up before the dash moves: FOV lerps to 90 and the camera distance lerps to 75 (from Shiv's normal 111), each then springs back.
- `m_cameraSequenceCastComplete`, when the dash moves: one `k_ECameraOp_Lag` on the camera target. The camera trails behind Shiv for `m_flLagTime` 0.3 s (moving at most `m_flLagMaxSpeed` 20), then a spring of strength `m_flLagSpringStrength` 10 pulls it back onto him (active at least `m_flLagMinDuration` 0.2 s). `m_bIncreaseSpringStrengthToKeepTargetOnScreen` is false, so the spring does not pull harder when Shiv gets far away.

| Option | Changes | Effect |
|---|---|---|
| `stock` | nothing in the wind-up | distance 111 → 75 in 0.25 s |
| `zoom` | wind-up distance end 75 → 52 | the old game's pull-in ratio (old normal camera 160 → 75) |
| `swoop` | wind-up distance: → 200 in 0.1 s, then → 94 in 0.15 s | the old distances at release model size (old model 1.2481x smaller) |
| `lag=<s>` | `m_flLagTime` 0.3 → `<s>` | the camera trails for a shorter time before the spring takes over |
| `nolag` | removes the Lag (`m_vecTargetPosOperations = [  ]`) | the camera stays at its normal place on Shiv the whole dash |
| `keep` | `m_bIncreaseSpringStrengthToKeepTargetOnScreen` false → true | the spring pulls harder to keep Shiv on screen (behaviour before 2025-01-17) |

`nolag` cannot be combined with `lag=` or `keep`.

## History of the dash camera

GameTracking-Deadlock (`game/citadel/pak01_dir/scripts/abilities.vdata`, all 357 commits from 2024-08-10), plus the local May 2024 build (`F:\Project8Staging`):
- All camera values (lag 0.2 / 0.3 / 20 / 10, FOV 90, distance 75) are the same from May 2024 to now, and so are the generic dash cameras (`citadel_ability_dash`).
- 2025-01-17 (build 5458): Valve added `m_bIncreaseSpringStrengthToKeepTargetOnScreen = false` to this Lag. Schema description (`DumpSource2/schemas/client/CitadelCameraOperationDef_t.h`): "When true, the spring strength will scale up to try to keep the target on screen". Before that only `mirage_tornado` set it, and no record has ever set it true, so the default is presumably true. The May 2024 client.dll has no such field.
- 2026-04-23: formatting only.

The old dash also felt bigger because Shiv's normal camera (set by the model, not VData) sat further back: old side -35, back 160, height 73 vs release -36 / 111 / 85. Changing that would change his camera everywhere, so it is not used; see `shiv_port/README.md`, "Camera".

## Builds kept in `out/`

`zoom`, `swoop`, `stock_nolag`, `zoom_nolag`, `zoom_lag0.1`, `zoom_lag0.1_keep`, `stock_lag0.15` (installed). Rebuild any of them with the command above; `out/` is not tracked.

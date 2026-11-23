# Old Shiv on the release Shiv

Puts the old custom Shiv model (`models/heroes_custom/shiv/shiv1.vmdl_c` from the Project8Staging addon) in place of the release `models/heroes_staging/shiv/shiv.vmdl_c`, and brings back the old dagger-throw animations.

`build.ps1` rebuilds everything into `D:\shiv_port\out\pak01_dir.vpk`. Install it as a free `pakNN_dir.vpk` in `<game>\citadel\addons\`.

## Model
| Part | What is done |
|---|---|
| Skeleton | The release skeleton, unchanged (161 bones). The old rig has the same bone names and bind rotations at 1/1.2481 the size, so the mesh is scaled and baked onto the release bind pose (`retarget.py`). `verify.py` checks every bone against the game. |
| Meshes | `old_body` (hair, jacket and gun are part of it) and `old_glasses`. LOD1 and LOD2 are decimated copies of LOD0 (50% and 25%); the old LOD meshes are not ported. Release switch distances (14 / 30). |
| Materials | The 14 materials the old model used, recompiled under `materials/old/`: the old addon's own, plus the old game build's `shiv_gun`, `shiv_mods`, `shiv_glasses`, because the release versions of those changed. |
| Reliquary | The pendant on the release model's hip is added as its own mesh: the release geometry (14,336 triangles) with its own weights (`pelvis`, `reliquary_0/1`) and the release game's own materials `shiv_reliquary` and `shiv_reliquary_gem`. The release rope swings it. |
| Everything else | From the release model: AnimGraph 2, attachments, hitboxes, physics, body groups. The release model's only rope swings the reliquary; the old model had no ropes of its own. |

## Dagger throw
The release plays one full-body clip for the dagger throw (`shiv_dagger.vnmclip`, made from `ability_shiv_dagger_throw_v4`) in the state `Shiv_Dagger` of `shiv_abilitymask.vnmgraph`.

### Online: only the stock clip can change (`SHIV_THROW`)

On a server the client does not run Shiv's graph itself. The server runs the **stock** graphs and streams the pose as a recipe (`m_SerializePoseRecipeAG2`, decoded in `CAnimGraphGameSystem::ProcessPostNetworkingAnimationDecodes`): which clip to sample, given as an index into the clip list of the graph files, plus the time. The client looks those indices up in its own copies of the graphs. The first builds shipped an edited `shiv_abilitymask` whose clip list went from 5 entries (`shiv_dagger`, `ability_dash_start`, `ability_shiv_dash`, `ability_shiv_killingblow_leap`, `..._slash`) to 12, with the seven new throws first. In local games the server runs on your own PC with the edited graph, so everything matched. On live servers every index was off: the dash played a slide throw, the ult played the n/s throws, and walking, running and jumping showed random poses or the A-pose.

Looked twice for a way to keep the per-situation throws on Valve's servers (2026-11-15). None found with files alone:
- **Who chooses.** The graphs nest: `hero.vnmgraph+shiv` → `hero_playercontrol.vnmgraph+shiv` → `shiv_abilitymask`. Every choice of clip is made by the server's stock copies; the client only samples what the recipe names. The engine has no mode where the client runs the graph of a networked entity (`AnimationAlgorithm_t` is `eSequence`, `eAnimGraph2`, `eAnimGraph2Secondary`). The AG2 convars (`ag2_use_networked_serialization_context_game`, `animgraph2_serialize_pose_recipe_in_pre_pack_entities`, `ag2_network_recipeshape_cache_size`) change how the recipe is sent, not who chooses.
- **One throw slot.** The stock Shiv graphs name exactly one throw clip: `shiv_dagger`, in the state `Shiv_Dagger`, with a fixed bone weight of 1.0 on every bone. The shared `hero_throw+shiv` has only the generic grenade `throw.vnmclip`. An edited graph that keeps the stock clip order and adds clips at the end would decode, but the server would never name the added clips.
- **Nothing of the situation survives the throw.** Layers of `hero_playercontrol+shiv`, in order: base `PlayerMovement`; 0 `HERO_LayerTags`; 1 `HERO_AbilityMask` (`shiv_abilitymask`, model-space blend); 2 `BASE_ActionMask` (itemcast, melee, parry, reload, throw); 3 `BASE_Sleep_Shop`; then additive: 4 `BASE_MotionAdditive` (run-to-stop, landing impact), 5 `BASE_LeanAdditive` (`loco_lean_forward/left/back/right/center`, corner leans), 6 `BASE_ShootAdditive`, 7 `HERO_AbilityAdditive` (empty for Shiv), 8 `HERO_AimAdditive`, 9 `BASE_FlinchAdditive`. The throw replaces the base pose on every bone at weight 1, so the run, crouch, slide or in-air pose underneath is gone before anything of ours could use it. Only the additives remain on top, and none of them is tied to crouching, sliding or being in the air. The lean additives do follow the movement direction, and the old n/s/e/w throws were lean poses, so the direction is partly there already.
- **Ideas that fail for that reason:** an additive throw clip, a second set of leg bones in the skeleton, model bone constraints, putting the difference into the lean clips and taking it back out of the locomotion clips (the leans are not tied to crouch/air/slide, and their weights are the server's).
- **Not excluded, not built:** extra bones in the client's skeleton would keep the base pose only if the server sent the throw's bone mask per bone rather than as one number. It would need the game's skeleton and all 206 Shiv clips rebuilt with the extra bones, and can crash or break all of Shiv online if the guess is wrong.
- **Changing the running game's code** (so the client runs its own graph) would work and is cheating: ban risk. Not done.

What does work: **a server that runs the same files.** Deadlock's client can run as a dedicated server (`deadlock.exe -dedicated`). Started with the mod pak in `addons` it runs the edited graph, and everyone who connects with the same `variants` pak gets the per-situation throws, as in local games. Players without the pak see Shiv broken. Not tested with a second player.

`live_test_server.ps1` uses the same switch the other way round: it starts a **stock** dedicated server on this PC (the `addons` folder is renamed while the server mounts its files, then renamed back), so the modded client connecting with `connect 127.0.0.1:27015` sees what it would see on Valve's servers. Checked: the server starts, loads `hero_testing`, opens UDP 27015 and mounts nothing from `addons`. Connecting a client to it has not been tried yet.

So on Valve's servers there is one throw slot. Its content is ours: the old jump (in-air) throw since 2026-11-15, the old standing throw before. Another option is a merge of the release throw's legs (`shiv_ability_shiv_dagger_throw_v4.dmx`) with the old upper body. That is the same leg motion the release shows in every situation, but it was rejected for standing ("pose lost").

So `build.ps1` has two modes:

| `SHIV_THROW` | Ships | Online | Throw |
|---|---|---|---|
| `live` (default) | model + `shiv_dagger.vnmclip_c` only; no graph, no new clips | works | one old throw in every situation, picked with `SHIV_THROW_CLIP` = `inair` (default: the old jump throw, unchanged) / `stand` / `n` / `s` / `e` / `w` / `crouch` / `slide`; the stock graph decides blending, masking and timing |
| `variants` | also the edited graph and the seven extra clips | **broken**, local games only | picked per situation, as below |

`verify.py` checks for the mode (env `SHIV_THROW`): a `live` pak may not contain any graph, and every animation file in it must replace one the game already has.

**The `live` clip (audit 2026-11-18).** The stock state `Shiv_Dagger` goes to `Off` when its clip completes or when the clip's transition window opens (`ConditionallyAllowTransition`, frames 16–27 of 27 = 59 % to the end), with a 0.2 s blend. So the stock throw shows about 0.53 s of animation plus 0.2 s of blend. Up to build 4, `live` shipped the `variants` clip document under the stock name: 31 frames (1.0 s), the `TAG_ShivDagger_FadeOut` event, and the transition window moved to frame 25 (83 %). In a local game the server reads the addon clip, so Shiv stayed in the throw until 0.83 s locally, against 0.53 s online, and online the 1.0 s clip may have run in the stock 0.9 s. Now `convert_anims.py --live <slot>` writes the live clip from the stock clip document with only the animation file swapped. The animation is the old throw's first 28 frames (0.9 s, the stock length) at its own speed, and the events are the stock ones. Frames past 0.73 s were never visible (the window opens at 0.53 s and the blend takes 0.2 s), so nothing visible is lost. Local and online now play the same frames at the same speed, whether the server samples by time or by percentage. `verify.py` checks that the shipped clip has the stock frame count and events, decompiles its animation from the pak, and compares every bone with the old throw (×1.2481, in the pelvis frame). Last build: 0.24° / 0.11 in at worst, which is the clip compression.


### `variants` mode

The state picks one of the old animations when the throw starts (`build_graph.py`), first match wins:

| When the throw starts | Clip | Old sequence | Body |
|---|---|---|---|
| In the air (`movement_type == in_air`) | `shiv_dagger_inair` | `..._throw_inair` | old animation unchanged |
| Sliding (`base_action == Sliding`) | `shiv_dagger_slide` | `..._throw_crouch` (the old model had no slide throw) | slide legs + old upper body |
| Crouched (`crouch_fraction >= 0.5`) | `shiv_dagger_crouch` | `..._throw_crouch` | crouch-idle legs + old upper body |
| Moving forward / back / left / right (60 units/s or more on that axis; diagonals take forward/back) | `shiv_dagger_n` / `_s` / `_w` / `_e` | `..._throw_n`, `_s`, `_w`, `_e` | old animation unchanged |
| Standing | `shiv_dagger` | `..._throw` | old animation unchanged |

**Lower body from the game, upper body from the old throw.** The old throws are full-body animations in the old bladed stance. Played as they are (first build), the legs froze in the clip's pose and slid while running, and the stance popped at both ends. `convert_anims.py` therefore builds each ground clip from two sources: pelvis and legs from the release animation for that movement, looping (`primary_idle`, `primary_run_n/s/e/w`, `primary_crouch_idle`, `slide_forward`), and chest, arms, head, coat and gun from the old throw. The chest keeps the direction it has in the old throw; the turn between the release hips and that chest (38 to 87 degrees) is spread evenly over `spine_0..3` and capped at 80. The in-air throw is the old animation unchanged.

**Which clips are merged (after in-game testing):**
- **Standing and n/s/e/w throws are the old animation at its original 1.0 s length, with two corrections** (`clean()` in `convert_anims.py`):
  - *Recentre.* The old n/s/e/w throws are authored 14 to 21 in away from the origin (they were lean poses for a blend space; the old game never played them). Played alone, the whole body jumped that far as the throw blended in and out. The constant offset is removed from the pelvis and the arm IK targets.
  - *Fade out.* The old game (measured in a reference clip) holds the throw pose until about 0.48 s after the cast and then crossfades into the live locomotion over about 0.33 s. Leaving the state while the pose differs from locomotion turned the body in about 4 frames at 60 fps whatever the exit transition was set to, and clips that ended on a baked release idle/run did not cure it (the live run is never in that pose). So the clips are the old animation unchanged, each with an ID event `TAG_ShivDagger_FadeOut` from frame 15 to the end. While it is on, the state fades its own layer mask from 1 to 0 over 0.3 s (ID Event Condition -> Float Switch -> Float Ease -> Bone Mask Blend, copied from the release `bebop_abilitymask` "Uppercut" state). The same event also takes the state's layer weight from 1 to 0, and the exit transition is instant: with the mask alone the throw popped back for about 4 frames when the state was left, because the exit transition blends a state's mask towards "no mask" in its first third.
  - Tried and rejected in game: release legs only (pose lost), a 60% leg mix (tripping), the full old tail (jump at the end), cutting the clip at frame 17 (too short), settling to the last frame with the exit at frame 24 or 18 (snap when the exit began).
- **Crouch and slide are merged** (release legs, old upper body, as described above); they have no raised leg.
- The `CLIPS` table holds, per clip: old sequence, release lower-body animation or none, old-leg share for merged clips, and the frame the blend back to locomotion may start.

In the merged clips:
- **Knife arms and other bones hanging off `spine_0..2`** (`knifearm_*` on `spine_1`, `chestHier_OFFSET` with the weapon IK targets on `spine_2`) keep their old model-space rotation. Copied as local keys they inherited the rebuilt spine rotation and tilted up to 53 degrees into the body. The arm IK targets, which live under `root_motion`, are moved with the hands.

`scripts/compare_throw.py [dir of preview DMX]` compares every bone of the built clips with the old throw (chest-relative for the upper body). In the current build only the reliquary differs, and only because it rides the release hips.

The clips stay full-body layers, exactly as the release clip is, so what the pose sheet and ModelDoc show is what the game plays.

A second build instead layered the old clips through the release `Throw_UpperBody` bone mask, with spine keys over-rotated to make up for the mask's partial weights (0.21 and 0.55). In game the spine took the full rotation and the body folded over (screenshots 2026-11-14 05:27). Do not rely on partial mask weights.

`preview_dagger_throw.jpg`: old model with the old sequence (left six frames) next to the compiled clip from the VPK (right six). `preview_csdk_dagger_throw.jpg`: the same animations in the CSDK 13 ModelDoc viewer; they are in the model as preview sequences `old_shiv_dagger*` (Animation Controls tab, type the name; the frame box at the bottom left scrubs).

Other details:
- `convert_anims.py` also converts the old sequences to the release skeleton: positions scaled by 1.2481, the pelvis moved into `root_motion` space, rotations kept.
- Blend into the throw 0.15 s linear. The way out is the in-state fade above; the exit transition is instant (0.0 s) and has nothing left to show.
- The clips are 1.0 s (release clip: 0.9 s). All eight fade from frame 15 and the state may be left from frame 25; the release clip allows it from frame 16 of 27.
- One clip per throw, never a blend of two. The first builds blended stand/n/s/e/w live in a 2D blend space; the old directional throws are different animations (the left-strafe one swings the gun overhead), so a change of speed or direction mid-throw morphed one into another. Seen in game as a pop into a gun-up, coat-out pose at the end of a standing throw.
- Axis signs are the release ones from `hero_leans.vnmgraph` (+strafe = left).
- CSDK 13's resource compiler builds `.vnmclip` and `.vnmgraph`; compiler versions match the game files (graph 27, clip 21).

## Bloodletting (3rd ability): the old `ability_hairspray` knife-arm comb (`SHIV_CAST`)

`SHIV_CAST=hairspray` (default) makes the 3rd ability play the old hairspray: the knife arm comes up to the pompadour and the head tilts into it, as in the old `shiv1` model. `SHIV_CAST=stock` keeps the release generic cast. Built by `scripts/bloodletting.py`.

**What the game plays for the 3rd ability.** `citadel_ability_shiv_defer_damage` in `abilities.vdata` has no AnimGraph 2 action of its own (`m_strCastAnimGraphParam = e_GenericCast`, no `m_strAG2*` keys; the dagger, dash and Killing Blow all have one). It is an instant cast with a 0.25 s cast delay. The stock graphs play it on layer 2 of `hero_playercontrol+shiv` (`BASE_ActionMask`, state `Cast`) → `hero_itemcast+shiv` → `QuickCast`:

| `hero_action` | State | Stock clip | Length | Ours (gesture time) |
|---|---|---|---|---|
| `casting` (the 0.25 s cast delay) | `QuickCast_Start` | `cast_start` | 21 frames, 0.6667 s | 0.00 to 0.67 s |
| `cast_completed` | `QuickCast_End`, then 0.2 s blend out | `cast_end` | 19 frames, 0.6 s | 0.25 to 0.85 s |
| still `casting` after 0.67 s (never for Bloodletting) | `QuickCast_Loop` | `cast_loop` | 51 frames | stock, unchanged |

**The bone mask decides what shows.** Layer 2 blends in **model space** through the skeleton's bone mask `Cast_UpperBody`: each bone's model-space rotation becomes `slerp(locomotion, clip, weight)`. The stock mask gives the left human arm and fingers 1.0, `spine_1..3` 0.09/0.17/0.34, `neck_0` 0.48, `head` 0.47, and the knife arms and hair 0. The hairspray is almost all knife arm (the comb, up to 146°), hair and head, so through the stock mask:
- build 1 (the hairspray copied in): only half the head bow showed, and Shiv hung his head (screenshots 2026-11-18 07:16);
- build 2 (the gesture moved to the left human hand): it played, but it is not the old animation (screenshot 07:36; the user's reference is the old model's knife arm at the hair).
- build 3 (knife arms, neck and head added to the mask, old arms turned onto the release chest): the knife arms came up, but tucked in close to the head instead of the old wide pose (screenshot 07:56 against the old model).

**What build 4 does** (the old game's way of playing it):
- **Mask.** `Cast_UpperBody` becomes, per bone, the larger of its stock weight and the old model's own `hairspray` weight list (`shiv1.vmdl`; the old graph played `ability_hairspray` through it in its `Hairspray Bonemask` node). AG1 weight lists pass a weight down to the children of a listed bone, so the list is expanded over the AnimGraph 2 skeleton: `spine_2` 0.70; `spine_3` and everything below it 1.0 (chest, collar, neck, head, hair, left arm, right clavicle); the right (gun) arm from `arm_upper_R` down 0.28; both knife arms 1.0; `spine_1` and below 0 (stock 0.09 kept). That makes 110 bones instead of 28. Only bones that exist in the AnimGraph 2 skeleton are named, without the model's `*_end` helpers. Everything else in the skeleton is unchanged. The mask is part of `shiv.vnmskel`, so this mode ships the skeleton. The game builds bone masks from the skeleton it has loaded (`Creating Bone Masks for Skeleton ... while serializing bone mask` in `animationsystem.dll`).
- **Clips.** The hairspray as it is: every bone's rotation from `ability_hairspray`, with positions from the release idle (a rotation blend does not carry positions). With the chest at 1.0, the upper body takes the old stance over the release legs, as in the old game. One substitution: the old right knife arm flips its comb out through the whole hairspray (`comb_hinge_0_R`, 150 to 167° from bind). The release skeleton has no `comb_hinge_0_R` (the port's comb vertices follow `knife_twist_0_R`), so that comb stayed folded (CSDK screenshot from the user, 2026-11-18). `blade_a_hinge_0_R` sits on the same axis (same parent and bind rotation, pivot 0.3 units away) and stays folded in the hairspray, so it takes the comb's rotation, and a blade stands where the old comb stood.
- **Timing.** The hairspray from 0.3 s at 1.6x speed reaches 1.0 s of it (both knife arms up, closest to the old model's pose) at 0.44 s and holds it. It blends in from the release idle over 0.15 s and back to it between 0.7 and 0.85 s, when the stock blend out starts.

**`verify.py`** compares the shipped skeleton with the game's: bone list and order, parents, reference pose (within 0.001; the recompiled one differs in the last float digits), LOD bone count, the other fields, and every mask. All masks must be identical except `Cast_UpperBody`, which must be exactly the merge described above, with every bone present in the skeleton. `m_nSpecialDependencyHash` differs, because a recompiled skeleton has its own. The cast clips must match the game's clips apart from the pose data, as before.

**Online.** No graph is shipped, and the clip names, frame counts and lengths are the stock ones, so the server's clip choices decode as before. The server uses its own stock skeleton. The client blends with the skeleton it has loaded, so online the client should show the widened mask too. **Not tested online.** The new risk in this mode is the shipped skeleton. If the game ever checks the skeleton's dependency hash against the server's, Shiv could fail to animate online. `SHIV_CAST=stock` removes the skeleton and the cast clips.

**Side effects.**
- Shiv's active items use the same quick-cast clips, so they play the hairspray too.
- With the merged mask, Shiv's other item casts (`cast_loop` and the channel casts, stock clips) drive the whole upper body (chest, neck, head, knife arms) at full weight instead of locomotion's, and the gun arm at 0.28.
- The gesture is made over the standing idle. At weight 1 the chest, knife arms and head take the clip's model-space rotations, so when running or crouching the upper body keeps the old standing stance. The aim additive (layer 8) still applies on top.

**Checking it in CSDK 13.** The model has the preview sequences `bloodletting_cast_start`, `bloodletting_cast_end` and `bloodletting_ingame`. The last one is what the game shows: the clips blended over the standing idle through the widened mask in model space, with the stock 0.1 s blend in and 0.2 s blend out. ModelDoc cannot run AnimGraph 2 (this CSDK has no AnimGraph 2 editor), so `bloodletting.py` computes the blend. `preview_bloodletting_csdk.jpg` is `bloodletting_ingame` in the ModelDoc viewer.

`build.ps1` installs the pak at the end (`SHIV_INSTALL`, default `pak04_dir.vpk` in `<game>\citadel\addons`; `none` skips). It only overwrites a Shiv port pak, and not while the game runs.

## Checking a build
```
python scripts/verify.py        # skeleton, references, ropes, materials; live: no graph, only stock clips; variants: graph and clips; cast clips match the game's apart from pose data
```
`preview_qa.jpg` is the port in eight release animations from four sides. `preview_csdk_viewer.jpg` is the compiled model in the CSDK 13 ModelDoc viewer (run, crouch, jump).

## Known limits
- Online (`live`) the throw is always the one chosen clip (the jump throw by default, also on the ground): the server chooses the clip, and it only knows the stock one. The stock graph also decides the blends and when the throw ends (transition window at 59 %, 0.2 s blend), so the in-clip fade-out and the frame-25 exit of the `variants` clips do not apply. The live clip has the stock length (28 frames, 0.9 s; see "The `live` clip").
- `variants`: the graph and the choice of animation only run in the game. Offline checks cover the clip poses and that the compiled graph contains the selector, the blend and the seven clips.
- The legs in a ground clip start their cycle at the first frame, not at the phase the character's own run cycle is in, so there can be a short step change as the throw blends in and out. Crouch-walking uses the crouch-idle legs.
- The clip is chosen when the throw starts. Jumping, crouching or starting a slide mid-throw does not switch it.
- The old AnimGraph 1 graph only ever used the standing, crouch and in-air throws; `_n/_s/_e/_w` existed in the model but were not wired up. The ground blend here is new.
- The old sequences spawned a particle at frame 3 (`shiv_thrown_shiv_anim*.vpcf`). The clips carry no such event; the release game spawns the dagger itself.
- The release "ultimate" material group remaps the release materials, which this model does not use, so the ult recolour does not show.
- The old model had a comb bone (`comb_hinge_0_R`); its vertices follow `knife_twist_0_R`.

## Pak size (157 MB -> 67 MB, nothing visible changed)

The pak is almost entirely textures (2048x2048 = 5.6 MB each compiled). Three things are left out, none of which costs quality:

- **The reliquary's materials and textures (39 MB)** are byte-for-byte the game's own files at the same paths. They are extracted only so the model compiles, and are not packed.
- **Eleven textures the release game already ships (42 MB).** Old Shiv and release Shiv share most of their art. Where the game's compiled texture is the same picture as the old one in all four channels (measured against the old original: 99.9 % of pixels within 4/255, under 0.05 % off by more than 8/255, the level of our own recompression; same size, format and mip count), the material points at the game's file: body colour, legs colour and normal, jacket AO and normal, hair AO and normal, head AO and normal, gun AO, mods colour. Body/legs AO, body normal, hair colour and the gun colour/normal differ in the release game and stay ours. A compiled texture cannot be named in a `.vmat` without a source, so `build_content.py` writes a stub `.vtex` at the game's path and `build.ps1` leaves the stub's output out of the pak. Decompiled before and after, the 14 materials have identical parameters; only those texture paths changed. If Valve changes one of these textures, old Shiv changes with it.
- **Constant masks stored at 2048** (6 MB) are written at 8x8. A texture is only shrunk when the small copy scales back up to the same image (no pixel off by more than 1/255).

Not done because it would cost quality: lower resolution, or BC1 instead of BC7.

## Camera (old dash feel)

The dash's own camera is the same in the old and the release game (`citadel_ability_shiv_dash` in `abilities.vdata`: on cast start FOV goes to 90 and the camera distance to 75 over 0.25 s; on cast complete the camera lags behind for 0.3 s; every value is the same, and so are the generic dash cameras). What differs is Shiv's base camera, which the model sets (`CitadelCameraSettings_t` in the vmdl; the old model's `camera_settings`):

| | side | back | back, aiming | height | height, crouched |
|---|---|---|---|---|---|
| Release | -36 | 111 | 65 | 85 | 73 |
| Old | -35 | 160 | 80 | 73 | 53 |
| Old x1.2481 | -43.7 | 199.7 | 99.8 | 91.1 | 66.1 |

The old camera sat further back and lower, so the dash's pull-in to 75 was a much bigger move. In the reference clips the old Shiv is smaller and lower in the frame before and after the dash. The old model was 1.2481 times smaller than release Shiv (83 vs 96 units), and our model is release size, so "old x1.2481" frames him as the old game did, while "old" keeps the old world distance. Pick with `SHIV_CAMERA=release|old|old_scaled` before `build.ps1` (default `release`). This sets Shiv's whole camera, not only the dash; the model has no dash-only camera, so it was tried in game and dropped: the shipped pak uses `release`.

The dash-only tuning lives in the ability VData instead, in `abilities_shiv_fork/` (a local fork of the abilities pak03; see its README): the wind-up zoom, how long the camera trails Shiv after the dash (`m_flLagTime`, installed 0.15 s instead of 0.3 s), and the keep-on-screen spring Valve turned off on 2025-01-17.

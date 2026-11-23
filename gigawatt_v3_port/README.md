# gigawatt_v3 → gigawatt_prisoner port

This port puts the old custom `models/heroes_custom/gigawatt_v3` model (AnimGraph 1 era, from the `F:\Project8Staging` addons VPK) onto the current `models/heroes_staging/gigawatt_prisoner` hero. The game's own `.vnmskel`, AnimGraph 2 graph and clips drive the model.

Run `build.ps1`. It writes `D:\gigawatt_port\out\pak01_dir.vpk`. Then run `python scripts\verify.py` (bones, references, cloth, materials) and `python scripts\anim_check.py` (plays all 382 animations on our model and the game model; fails if any of our meshes stretches more than 0.15 m beyond the game model). Both exit 1 on failure.

## What carries over from the old model
| Feature | How |
|---|---|
| Meshes (body, gun, pants) | Retargeted in Blender (`retarget.py`) and exported as DMX (`export_dmx.py`) |
| LOD1–3 for body and gun | Old LOD DMX files moved onto the new skeleton (`build_proxy.py`). Switch distances are the old ones (15/35/50). |
| Pants | Plain skinning, no cloth sim (see Known limits). The 1.1k-vertex cloth mesh is welded and subdivided once (4.4k vertices), and takes the skin weights of the game's own prisoner trousers (closest point on `outer_costume`), then smoothing. The cloth between the legs and along the midline hangs from the pelvis, otherwise it stretched 0.5 m in a sprint. The see-through count in `qa.py` is only a relative number: hose loops overlap the waist box (about 3k px at rest). |
| Rope physics | The old ClothChains: backpack hose, both hat hoses. New: the hose from the hip pouch up to the backpack (ends pinned, middle simulated, hat-hose settings). The pouch box itself is rigid on the pelvis: the old model swung it as a rope, which rocked the box together with its hose. |
| Gun chains | New: the four hanging gun chains are ClothChain ropes (the old model left them rigid). The chain vertices are blended from the pinned root bone onto the first simulated bone. |
| Gun | Rigid on `weapon_hand_R` and its children. The old trigger hose was moved off the prisoner's hand-parented `trigger_hose_*` bones, which left it behind and stretched it when the gun leaves the hand (storm cloud, deaths, lift). |
| Cloth collision | The old 9 collision capsules (head, legs), scaled ×1.2. The prisoner's wind and stiffen effects are kept, because its animation events trigger them. |
| Glow (self-illum) | The old materials keep `F_SELF_ILLUM`, the illum masks, and scale 3.0. Whole-number float params are written with a decimal point. Otherwise CSDK13 stores them as ints and the shader ignores them. The edge-mask slot is renamed to the current rim-light mask. |

## Kept from the live prisoner
- Skeleton, attachments, hitboxes and physics.
- Animations and AnimGraph 2 links.
- Game data and the x-ray skeleton mesh used by the `NO_GUN_AND_SKELETON` body group.

The 47 added bones (hat, hoses, pouch, gun chains, pants pendulums) are added to the model skeleton. They are not in the vnmskel.

## Pipeline
1. Source2Viewer-CLI decompiles the old model and the live prisoner model, then exports both as glTF.
2. `scripts/retarget.py` (Blender):
   - Scales the old rig by 1.2 and poses the 98 bones both rigs share onto the prisoner rest pose, then bakes that pose into the meshes.
   - Adds the rope bones to the prisoner armature.
   - Remaps other old-only bones to their nearest ancestor that still exists.
3. `scripts/export_dmx.py` uses BlenderSource2Tools (Fuji fork, isolated `BLENDER_USER_SCRIPTS`) to write `v3_body`, `v3_gun` and `v3_cloth`.
4. `scripts/build_proxy.py` moves the cloth proxy and the LOD DMX files with the same per-bone rest-pose delta.
   - It works directly on the DMX through BlenderSource2Tools' `datamodel.py`.
   - On LOD0 this route matches the Blender route exactly (max 0.00 in).
5. `scripts/build_content.py` merges the vmdl with `kv3.py`, writes the materials and copies the source DMX files.
6. `resourcecompiler` compiles the model. Only `models/` is packed, because the `materials/default/*.vtex_c` files it also produces already ship with the game.

## Checking a build (do this before installing)

```
python scripts/qa.py            # verify + waist see-through scan + pose sheet (30 s)
python scripts/qa.py --full     # also all 382 animations against the game model (~4 min)
```

`qa.py` writes `preview_qa.jpg`: 8 poses x 4 sides, textured. Look at it; the numeric checks do not catch lumpy or faceted deformation (that is how the low-poly pants got through).

Then look at the compiled model in the CSDK 13 viewer (ModelDoc). It plays the prisoner animations, because the decompiled animation DMX files are compiled into the addon model as preview sequences:

1. From `D:/Reduced_CSDK_13/game/bin/win64`, with `VPROJECT=1`: `deadlock.exe -tools -addon gigawatt_v3_port -multiple_tools_instances -allowmultiple -clientonly -insecure -allowdebug -admin -vguimessages -toconsole -danger_mode_ignore_schema_mismatches -nop4`
2. Asset Browser: filter `gigawatt_prisoner.vmdl`, double-click.
3. Animation Controls tab: type an animation name into the first Animations row (`primary_crouch_idle`, `primary_run_n`, `primary_crouch_walk_n`, `jump_in_air_loop`) and press Enter. Alt+drag orbits, wheel zooms.

`preview_csdk_viewer.jpg` (3 views x crouch, sprint, jump) and `preview_csdk_viewer_waist.png` (crouch from behind, the angle of the in-game waist-hole report) are the current build in ModelDoc. Rope and cloth simulation do not run in ModelDoc on this CSDK; those still need the game.


## Known limits
- Pants wobble is four rope pendulums, not cloth: `jig_{L,R}_thigh` hangs from the hip and `jig_{L,R}_shin` from the knee; the root is pinned and rotates towards its simulated end joint, and up to 60% of each baggy pants vertex follows the root (`PANTS_JIGGLE` in `retarget.py`, stiffness `JIG_GOAL` in `build_content.py`). `preview_pants_wobble.jpg` (`scripts/jiggle_preview.py`) shows an 18 degree swing posed by hand; the simulation itself only runs in game.
- No pants cloth-proxy sim. The compiler turns cloth-proxy vertices into root-level `$cloth_m0pN` bones. In game, AnimGraph 2 only poses vnmskel bones and bones parented under them, so those bones stayed at the standing pose and the pants stretched on crouch, jump and aim (in-game screenshots 2026-11-14). `PANTS_CLOTH` in `build_content.py`/`retarget.py` turns it back on. `verify.py` fails any build that adds root-level bones.
- The top 14 cm of the pants take the belt's weights, so the waistband stays on the belt when the spine bends (crouch, aim); before, a hole opened at the waist.
- Waist hole: the pants are an open tube and their material culled back faces, so when the torso tilted you saw straight through the pants at the waist. Now the pants top opening is capped with faces on the rim vertices (`retarget.py`), and the pants material draws back faces (`F_RENDER_BACKFACES`, as the body material already did). `scripts/seethru_scan.py` + `seethru_count.py` render the waist from 24 angles with the game's per-material culling and count background showing through the silhouette: the 02:57 build had waist holes in crouch/crouch-walk (up to 3.9k px per view); this build has none (what remains is the inside of hose loops).
- Body weights are Laplacian-smoothed (4 passes). Single-bone rigid parts are unchanged. Pants weights come from the prisoner mesh (see table).
- The hat spin and gun coil spin are rigid. The old animations drove them, and the prisoner clips have no tracks for those bones.
- Particle events (reload glow, static fan) lived on the old animation sequences. AnimGraph 2 plays the prisoner clips, which carry their own events.
- LOD3 was authored with slightly different weights, so up to 3% of its vertices (mostly hose and clavicle) sit 2–9 in away from LOD0 at rest. LOD1 and LOD2 match LOD0 to 0.03 in.
- The cloth and ropes are checked offline: they are compiled into the FeModel and bound to the mesh. Nothing here runs the simulation itself; check it in game. `preview_cloth.jpg` colours every simulated vertex; `preview_run.jpg` shows animation; `preview_glow.jpg` is an emissive-map preview in EEVEE, not the game shader.

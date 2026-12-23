# Ports the old custom Shiv (shiv1, AnimGraph 1) onto the release Shiv (AnimGraph 2) and restores the old
# dagger-throw animations. Work dir: D:\shiv_port. Output: D:\shiv_port\out\pak01_dir.vpk
# SHIV_THROW picks how the throw is shipped (default live):
#   live     - only the clip shiv_dagger is replaced; the game's own graphs stay. Works online. Which old throw
#              fills that one slot: SHIV_THROW_CLIP = inair (default, the old jump throw) | stand | n | s | e | w |
#              crouch | slide
#   variants - also the edited shiv_abilitymask graph with the 7 extra throw clips. LOCAL GAMES ONLY: online the
#              server runs the stock graph and streams Shiv's pose as indices into the stock clip lists, so an
#              edited graph makes the client play wrong clips or the bind pose (A-pose) for everything.
$Throw = if ($env:SHIV_THROW) { $env:SHIV_THROW } else { 'live' }
if ($Throw -notin 'live','variants') { throw "SHIV_THROW must be live or variants, not $Throw" }
$Slot = if ($env:SHIV_THROW_CLIP) { $env:SHIV_THROW_CLIP } else { 'inair' }
if ($Slot -notin 'inair','stand','n','s','e','w','crouch','slide') { throw "SHIV_THROW_CLIP: unknown throw $Slot" }
# SHIV_CAST: what the 3rd ability (Bloodletting) plays. hairspray (default) = the old ability_hairspray knife-arm comb
#   (bloodletting.py) in the stock quick-cast clips cast_start/cast_end (same names, frame counts and lengths, no
#   events, no graph change; Shiv's active items use the same two clips), plus the skeleton with the cast bone mask
#   widened to the knife arms, neck, head and hair, so the game shows them | stock = the release generic cast
$Cast = if ($env:SHIV_CAST) { $env:SHIV_CAST } else { 'hairspray' }
if ($Cast -notin 'hairspray','stock') { throw "SHIV_CAST must be hairspray or stock, not $Cast" }
$ErrorActionPreference = 'Stop'
$Work    = 'D:\shiv_port'
$S2V     = 'D:\gigawatt_port\cli\Source2Viewer-CLI.exe'
$Blender = 'E:\blender-5.3.0-beta\blender.exe'
$RC      = 'D:\Reduced_CSDK_13\game\bin\win64\resourcecompiler.exe'
$OldVpk  = 'F:\Project8Staging\game\citadel\addons\pak01_dir.vpk'   # old custom models
$OldGame = 'F:\Project8Staging\game\citadel\pak01_dir.vpk'          # old game build (its Shiv gun/mods/glasses materials)
$Game    = (& node (Join-Path $PSScriptRoot '..\tools\source2\where.js') citadel)
$Scripts = "$PSScriptRoot\scripts"
$Content = 'D:\Reduced_CSDK_13\content\citadel_addons\shiv_port'
$AddonGame = 'D:\Reduced_CSDK_13\game\citadel_addons\shiv_port'
$Hero    = 'models\heroes_staging\shiv'
function Run($exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" } }
New-Item -ItemType Directory -Force $Work | Out-Null; Set-Location $Work
# 1. decompile: old model + its materials, old game materials, release Shiv + all hero graphs (node templates)
Run $S2V @('-i',$OldVpk,'-f','models/heroes_custom/shiv/,models/heroes_custom/astro/materials/black_metal,models/heroes_custom/astro/materials/white_metal,models/heroes_custom/ballista/materials/ballista_metal,models/heroes_custom/inferno_np/draft_mats/white','-d','-o','old_decomp','-q')
Run $S2V @('-i',$OldGame,'-f','models/heroes_staging/shiv/materials/shiv_gun,models/heroes_staging/shiv/materials/shiv_mods,models/heroes_staging/shiv/materials/shiv_glasses,models/heroes_staging/viscous/materials/black.vmat,materials/rubber/rubber_trim_01','-d','-o','oldgame_decomp','-q')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/heroes_staging/shiv/','-d','-o','new_decomp','-q','--threads','8')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','animgraphs/animgraph2/hero/','-e','vnmgraph_c','-d','-o','new_decomp','-q','--threads','8')
# 2. glTF for Blender
Run $S2V @('-i',$OldVpk,'-f','models/heroes_custom/shiv/shiv1.vmdl_c','-o','gltf_old/shiv1.glb','--gltf_export_format','glb','--gltf_export_materials','-q')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/heroes_staging/shiv/shiv.vmdl_c','-o','gltf_new/shiv.glb','--gltf_export_format','glb','--gltf_export_materials','-q','--game',$Game)
# 3. Blender: old mesh onto the release skeleton, export DMX
Run $Blender @('-b','--python-exit-code','1','--python',"$Scripts\retarget.py")
$env:BLENDER_USER_SCRIPTS = 'D:\gigawatt_port\tools\bscripts'
Run $Blender @('-b','--python-exit-code','1',"$Work\retargeted.blend",'--python',"$Scripts\export_dmx.py")
Remove-Item Env:\BLENDER_USER_SCRIPTS
# 4. addon content: materials + vmdl, the seven dagger-throw clips, the edited graph
Run python @("$Scripts\build_content.py")
New-Item -ItemType Directory -Force "$Content\$Hero\dmx\mesh" | Out-Null
Copy-Item "$Work\new_decomp\$Hero\dmx\mesh\shiv_skel.dmx" "$Content\$Hero\dmx\mesh\" -Force   # the clip compiler needs the skeleton
Copy-Item "$Work\new_decomp\$Hero\shiv.vnmskel" "$Content\$Hero\" -Force
Run python @("$Scripts\convert_anims.py")
Run python @("$Scripts\bloodletting.py")
if ($Throw -eq 'variants') { Run python @("$Scripts\build_graph.py") }
else {
    # the stock slot plays the chosen old throw: the stock clip document with the old animation file and the stock
    # transition window (no fade event, no frame-25 exit; convert_anims.py write_live_clip)
    Run python @("$Scripts\convert_anims.py",'--live',$Slot)
}
# 5. compile
# (an open CSDK keeps tools_thumbnail_cache.sqlite3 locked; it is never packed, so it stays)
if (Test-Path $AddonGame) { Get-ChildItem $AddonGame -Exclude 'tools_thumbnail_cache.sqlite3*' | Remove-Item -Recurse -Force } else { New-Item -ItemType Directory $AddonGame | Out-Null }
# the reliquary uses the release game's own materials: put the compiled files where the model compiler finds them
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/heroes_staging/shiv/materials/shiv_reliquary','-o',$AddonGame,'-q')
Run $RC @('-nop4','-fshallow2','-i',"$Content\$Hero\shiv.vnmskel")
# live: only shiv_dagger (the stock graph's own clip); variants: all eight plus the edited graph
$ThrowClips = if ($Throw -eq 'live') { 'shiv_dagger.vnmclip' } else { 'shiv_dagger*.vnmclip' }
Get-ChildItem "$Content\$Hero\clips\$ThrowClips" | ForEach-Object { Run $RC @('-nop4','-fshallow2','-i',$_.FullName) }
if ($Cast -eq 'hairspray') { 'cast_start','cast_end' | ForEach-Object { Run $RC @('-nop4','-fshallow2','-i',"$Content\$Hero\clips\$_.vnmclip") } }
if ($Throw -eq 'variants') { Run $RC @('-nop4','-fshallow2','-i',"$Content\animgraphs\animgraph2\hero\shiv\shiv_abilitymask.vnmgraph") }
Run $RC @('-nop4','-fshallow2','-i',"$Content\$Hero\shiv.vmdl")
# 6. pack: the hero folder (and the one graph in variants mode). The skeleton is shipped only for SHIV_CAST=hairspray
#    (its Cast_UpperBody mask is widened; verify.py checks nothing else differs from the game's); otherwise the game keeps its own.
Remove-Item -Recurse -Force vpkstage,out -ErrorAction SilentlyContinue
New-Item -ItemType Directory vpkstage,out | Out-Null
Copy-Item -Recurse "$AddonGame\models" vpkstage\
if ($Throw -eq 'variants') { Copy-Item -Recurse "$AddonGame\animgraphs" vpkstage\ }
if ($Cast -ne 'hairspray') { Remove-Item "vpkstage\$Hero\shiv.vnmskel_c" }
# Nothing directly in the hero's materials folder is shipped (only materials\old is ours):
#  - the reliquary materials and textures are byte-for-byte the game's own files at the same paths (39 MB)
#  - the stub textures compiled at the game's texture paths (build_content.py REUSE): the game's own are used
Get-ChildItem "vpkstage\$Hero\materials" -File | Remove-Item
Run $S2V @('-i','vpkstage','--vpk_create',"$Work\out\pak01_dir.vpk")
Run python @("$Scripts\verify.py")
Write-Host "Built $Work\out\pak01_dir.vpk  (SHIV_THROW=$Throw, clip $Slot, SHIV_CAST=$Cast)"
# 7. deploy into the game: SHIV_INSTALL = file name in <game>\citadel\addons (default pak04_dir.vpk, where the port
#    is installed), 'none' = skip. Only replaces a file that is a Shiv port pak (has the old materials), never
#    another mod, and not while the game runs (it keeps its paks open).
$Install = if ($env:SHIV_INSTALL) { $env:SHIV_INSTALL } else { 'pak04_dir.vpk' }
if ($Install -ne 'none') {
    if ($Install -notmatch '^pak\d\d_dir\.vpk$') { throw "SHIV_INSTALL must be pakNN_dir.vpk or none, not $Install" }
    $Dest = "$Game\addons\$Install"
    $GameRoot = Split-Path (Split-Path $Game)   # ...\Deadlock; the CSDK's own deadlock.exe does not count
    if (Get-Process deadlock -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$GameRoot\*" }) { Write-Warning "Deadlock is running: not installed. Close it and copy out\pak01_dir.vpk to $Dest" }
    else {
        if (Test-Path $Dest) {
            $old = & $S2V -i $Dest -l 2>$null | Select-String -SimpleMatch "$($Hero -replace '\\','/')/materials/old/" -Quiet
            if (-not $old) { throw "$Dest exists and is not a Shiv port pak; set SHIV_INSTALL to a free pakNN_dir.vpk" }
        }
        Copy-Item "$Work\out\pak01_dir.vpk" $Dest -Force
        if ((Get-FileHash $Dest).Hash -ne (Get-FileHash "$Work\out\pak01_dir.vpk").Hash) { throw "install copy differs: $Dest" }
        Write-Host "Installed $Dest"
    }
}

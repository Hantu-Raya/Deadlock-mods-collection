# Ports gigawatt_v3 (old AnimGraph1 custom model) onto the live gigawatt_prisoner (AnimGraph2) and packs a VPK.
# Work dir: D:\gigawatt_port (decompiled sources, glTFs, intermediate .blend). Output: D:\gigawatt_port\out\pak01_dir.vpk
$ErrorActionPreference = 'Stop'
$Work    = 'D:\gigawatt_port'
$S2V     = "$Work\cli\Source2Viewer-CLI.exe"
$Blender = 'E:\blender-5.3.0-beta\blender.exe'
$RC      = 'D:\Reduced_CSDK_13\game\bin\win64\resourcecompiler.exe'
$OldVpk  = 'F:\Project8Staging\game\citadel\addons\pak01_dir.vpk'
$Game    = (& node (Join-Path $PSScriptRoot '..\tools\source2\where.js') citadel)
$Scripts = "$PSScriptRoot\scripts"
$AddonGame = 'D:\Reduced_CSDK_13\game\citadel_addons\gigawatt_v3_port'
$Vmdl    = 'D:\Reduced_CSDK_13\content\citadel_addons\gigawatt_v3_port\models\heroes_staging\gigawatt_prisoner\gigawatt_prisoner.vmdl'
function Run($exe, [string[]]$a) { & $exe @a; if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" } }
Set-Location $Work
# 1. decompile sources (old model + materials, live prisoner, live zip-tower material)
Run $S2V @('-i',$OldVpk,'-f','models/heroes_custom/gigawatt_v3/,models/heroes_custom/gigawatt/materials/gigawatt_gun,models/heroes_custom/gigawatt/materials/gigawatt_swatches','-d','-o','old_decomp','-q')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/heroes_staging/gigawatt_prisoner/','-d','-o','new_decomp','-q','--threads','8')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/props_gameplay/materials/zip_tower_orange_glow','-d','-o','game_decomp','-q')
# 2. glTF for Blender
Run $S2V @('-i',$OldVpk,'-f','models/heroes_custom/gigawatt_v3/gigawatt_v3.vmdl_c','-o','gltf_old/gigawatt_v3.glb','--gltf_export_format','glb','--gltf_export_materials','-q')
Run $S2V @('-i',"$Game\pak01_dir.vpk",'-f','models/heroes_staging/gigawatt_prisoner/gigawatt_prisoner.vmdl_c','-o','gltf_new/gigawatt_prisoner.glb','--gltf_export_format','glb','--gltf_export_materials','--gltf_animation_list','ref,bindpose,primary_idle,primary_run_n','-q')
# 3. Blender: retarget onto prisoner skeleton, export DMX (BlenderSource2Tools loaded from an isolated scripts dir)
Run $Blender @('-b','--python-exit-code','1','--python',"$Scripts\retarget.py")
$env:BLENDER_USER_SCRIPTS = "$Work\tools\bscripts"
Run $Blender @('-b','--python-exit-code','1',"$Work\retargeted.blend",'--python',"$Scripts\export_dmx.py")
Remove-Item Env:\BLENDER_USER_SCRIPTS
# 4. vmdl + materials + source dmx into the CSDK addon, compile
Run python @("$Scripts\build_proxy.py")
Run python @("$Scripts\build_content.py")
if (Test-Path $AddonGame) { Remove-Item -Recurse -Force "$AddonGame\*" } else { New-Item -ItemType Directory $AddonGame | Out-Null }
Run $RC @('-nop4','-fshallow2','-i',$Vmdl)
# 5. pack only models/ (materials/default/* vtex_c already ship with the game)
Remove-Item -Recurse -Force vpkstage,out -ErrorAction SilentlyContinue
New-Item -ItemType Directory vpkstage,out | Out-Null
Copy-Item -Recurse "$AddonGame\models" vpkstage\
Run $S2V @('-i','vpkstage','--vpk_create',"$Work\out\pak01_dir.vpk")
Write-Host "Built $Work\out\pak01_dir.vpk"

param(
    [switch]$Install,
    [switch]$Archive,
    [switch]$KeepStaging,
    # Default: resolved by build_showrank_barebones.ps1 (the installed Deadlock's citadel\addons).
    [string]$AddonsPath = ''
)

# The no-missing edition shares the barebones build; only the source tree and VPK name differ.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'build_showrank_barebones.ps1') -NoMissing -Install:$Install -Archive:$Archive -KeepStaging:$KeepStaging -AddonsPath $AddonsPath

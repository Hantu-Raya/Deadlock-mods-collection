param(
    [ValidateSet("all", "standalone", "standalone_redesign")]
    [string]$Variant = "all",

    [string]$StandalonePakName = "pak06_dir.vpk",
    [string]$RedesignPakName = "pak07_dir.vpk",
    # Default: the installed Deadlock's citadel\addons (Get-DeadlockAddonsPath in scripts\source2_package_pipeline.ps1).
    [string]$AddonsPath = "",

    [int]$CompileTimeoutSeconds = 120,
    [switch]$KeepStaging,
    [switch]$SkipDeploy
)

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$compiler = Join-Path $root "sr2compiler\New folder.exe"
$vpkeditcli = Join-Path $root "passive_items_mod\compiler\vpkeditcli.exe"
if (-not (Test-Path -LiteralPath $vpkeditcli)) {
    $vpkeditcli = Join-Path $root "vpk cli\vpkeditcli.exe"
}
. (Join-Path $root 'scripts\source2_package_pipeline.ps1')
# The .7z files go beside the installed pak; without a deploy to dist\, not into the game.
$addons = if ($AddonsPath) { $AddonsPath } elseif ($SkipDeploy) { Join-Path $root 'dist' } else { Get-DeadlockAddonsPath }
if (-not $addons) { throw 'Deadlock not found in any Steam library; set DEADLOCK_DIR to its folder' }
$dateTag = Get-Date -Format 'MM_dd'

$pakSpecs = @(
    @{
        Id = "standalone"
        DisplayName = "Standalone passive items"
        SourceDir = Join-Path $root "standalone"
        CompiledDir = Join-Path $root "standalone_compiled"
        StageDir = Join-Path $root "pak06_dir"
        VpkOut = Join-Path $root $StandalonePakName
        PakName = $StandalonePakName
        ArchiveName = "standalone_passive_items_$dateTag.7z"
        Deploy = $true
    }
    @{
        Id = "standalone_redesign"
        DisplayName = "Standalone passive items redesign"
        SourceDir = Join-Path $root "standalone_redesign"
        CompiledDir = Join-Path $root "standalone_redesign_compiled"
        StageDir = Join-Path $root "pak07_dir"
        VpkOut = Join-Path $root $RedesignPakName
        PakName = $RedesignPakName
        ArchiveName = "standalone_passive_items_redesign_$dateTag.7z"
        Deploy = $false
    }
)

function Get-FullPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    return [System.IO.Path]::GetFullPath($Path)
}

function Assert-UnderRoot {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$RootPath
    )

    $resolvedPath = Get-FullPath $Path
    $resolvedRoot = (Get-FullPath $RootPath).TrimEnd('\', '/')
    if ($resolvedPath -eq $resolvedRoot) {
        throw "Refusing to operate on the repo root itself: $resolvedPath"
    }
    if (-not $resolvedPath.StartsWith($resolvedRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to operate outside repo root. Path=$resolvedPath Root=$resolvedRoot"
    }
}

function Remove-TreeUnderRoot {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$RootPath
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        return
    }

    Assert-UnderRoot -Path $Path -RootPath $RootPath
    Remove-Item -LiteralPath $Path -Recurse -Force
}

function Require-Path {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Label
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        throw "$Label not found: $Path"
    }
}

function Get-CompiledRelativePath {
    param([Parameter(Mandatory = $true)][string]$RelativePath)

    $extension = [System.IO.Path]::GetExtension($RelativePath).ToLowerInvariant()
    $suffix = switch ($extension) {
        ".css" { ".vcss_c" }
        ".xml" { ".vxml_c" }
        ".js" { ".vjs_c" }
        default { throw "Unsupported source extension for compile check: $RelativePath" }
    }

    $withoutExtension = $RelativePath.Substring(0, $RelativePath.Length - $extension.Length)
    return $withoutExtension + $suffix
}

function Get-SourceAssetRelativePaths {
    param([Parameter(Mandatory = $true)][string]$SourceDir)

    $panoramaDir = Join-Path $SourceDir "panorama"
    Require-Path -Path $panoramaDir -Label "Panorama source directory"

    $assets = Get-ChildItem -LiteralPath $panoramaDir -Recurse -File |
        Where-Object { $_.Extension -in @(".css", ".xml", ".js") } |
        Sort-Object FullName

    if (-not $assets) {
        throw "No Panorama .css/.xml/.js assets found under $panoramaDir"
    }

    $sourceRoot = (Get-FullPath $SourceDir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar
    return @($assets | ForEach-Object {
        (Get-FullPath $_.FullName).Substring($sourceRoot.Length)
    })
}

function Invoke-StandaloneCompiler {
    param([Parameter(Mandatory = $true)][hashtable]$Spec)

    Remove-TreeUnderRoot -Path $Spec.CompiledDir -RootPath $root

    $sourceAssets = Get-SourceAssetRelativePaths -SourceDir $Spec.SourceDir
    $expectedOutputs = @($sourceAssets | ForEach-Object {
        Join-Path $Spec.CompiledDir (Get-CompiledRelativePath -RelativePath $_)
    })

    Write-Host "[compile] $($Spec.Id)" -ForegroundColor Cyan
    Invoke-Source2Compiler -CompilerPath $compiler -SourceDir $Spec.SourceDir -RequiredOutputs $expectedOutputs -TimeoutSeconds $CompileTimeoutSeconds

    Write-Host "  Compiled OK: $($expectedOutputs.Count) file(s) -> $($Spec.CompiledDir)" -ForegroundColor Green
}

function Stage-CompiledOutput {
    param([Parameter(Mandatory = $true)][hashtable]$Spec)

    Remove-TreeUnderRoot -Path $Spec.StageDir -RootPath $root
    New-Item -ItemType Directory -Path $Spec.StageDir -Force | Out-Null

    Write-Host "[stage] $($Spec.Id) -> $(Split-Path $($Spec.StageDir) -Leaf)" -ForegroundColor Cyan
    Get-ChildItem -LiteralPath $Spec.CompiledDir -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $Spec.StageDir -Recurse -Force
    }
}

function Pack-StandaloneVpk {
    param([Parameter(Mandatory = $true)][hashtable]$Spec)

    if (Test-Path -LiteralPath $Spec.VpkOut) {
        Remove-Item -LiteralPath $Spec.VpkOut -Force
    }

    Write-Host "[pack] $($Spec.Id) -> $($Spec.PakName)" -ForegroundColor Cyan
    $packArgs = "`"$($Spec.StageDir)`" -o `"$($Spec.VpkOut)`" -s --no-progress"
    $pack = Start-Process -FilePath $vpkeditcli -ArgumentList $packArgs -PassThru -Wait -NoNewWindow
    if ($pack.ExitCode -ne 0) {
        throw "vpkeditcli failed for $($Spec.Id) with exit code $($pack.ExitCode)"
    }
    Require-Path -Path $Spec.VpkOut -Label $Spec.PakName
}

# Get-FileHash is unavailable in some Windows PowerShell installs.
Require-Path -Path $compiler -Label "sr2compiler wrapper"
Require-Path -Path $vpkeditcli -Label "vpkeditcli.exe"

$selectedSpecs = if ($Variant -eq "all") {
    $pakSpecs
} else {
    @($pakSpecs | Where-Object { $_.Id -eq $Variant })
}

$archives = @()
foreach ($spec in $selectedSpecs) {
    Require-Path -Path $spec.SourceDir -Label "$($spec.DisplayName) source"
    Invoke-StandaloneCompiler -Spec $spec
    Stage-CompiledOutput -Spec $spec
    Pack-StandaloneVpk -Spec $spec
    if ($spec.Deploy -and -not $SkipDeploy) {
        Install-Pak -Path $spec.VpkOut -Folder $addons -Name $spec.PakName
    }
    $archive = Join-Path $addons $spec.ArchiveName
    Write-ReleaseArchive -Archive $archive -Root (Split-Path -Parent $spec.VpkOut) -Entries (Split-Path -Leaf $spec.VpkOut)
    $archives += $archive
}

if (-not $KeepStaging) {
    foreach ($spec in $selectedSpecs) {
        Remove-TreeUnderRoot -Path $spec.StageDir -RootPath $root
        if (Test-Path -LiteralPath $spec.VpkOut) {
            Remove-Item -LiteralPath $spec.VpkOut -Force
        }
    }
}

Get-Item -LiteralPath $archives | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize

function Get-RepoToolPath {
    param(
        [Parameter(Mandatory=$true)][string[]]$Candidates,
        [Parameter(Mandatory=$true)][string]$ToolName
    )

    foreach ($candidate in $Candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            return $candidate
        }
    }
    throw "$ToolName not found. Checked: $($Candidates -join ', ')"
}

function Assert-PathUnderRoot {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [Parameter(Mandatory=$true)][string]$RootPath
    )

    $resolvedPath = [System.IO.Path]::GetFullPath($Path).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
    $resolvedRoot = [System.IO.Path]::GetFullPath($RootPath).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar)
    $rootPrefix = $resolvedRoot + [System.IO.Path]::DirectorySeparatorChar
    $altRootPrefix = $resolvedRoot + [System.IO.Path]::AltDirectorySeparatorChar

    if ($resolvedPath.Equals($resolvedRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
        (-not $resolvedPath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and
         -not $resolvedPath.StartsWith($altRootPrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
        throw "Refusing to operate outside root. Path=$resolvedPath Root=$resolvedRoot"
    }
}

function Remove-TreeUnderRoot {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [Parameter(Mandatory=$true)][string]$RootPath,
        [string]$ExpectedLeaf = ""
    )

    if (-not (Test-Path -LiteralPath $Path)) { return }
    Assert-PathUnderRoot -Path $Path -RootPath $RootPath
    $resolvedPath = (Resolve-Path -LiteralPath $Path).Path
    if ($ExpectedLeaf -and (Split-Path -Leaf $resolvedPath) -ne $ExpectedLeaf) {
        throw "Refusing to remove unexpected path: $resolvedPath"
    }
    Remove-Item -LiteralPath $resolvedPath -Recurse -Force
}


# A path of the installed Deadlock, or $null when there is none: dir, game, citadel, addons, gamePak (pak01_dir.vpk),
# steamInf or consoleLog. tools\source2 looks it up, as for the Node builds; $env:DEADLOCK_DIR overrides.
function Get-DeadlockPath {
    param([Parameter(Mandatory=$true)][string]$What)

    $found = & node (Join-Path $PSScriptRoot '..\tools\source2\where.js') $What
    if ($LASTEXITCODE -eq 0) { return $found }
    return $null
}

function Get-DeadlockAddonsPath { return Get-DeadlockPath addons }

# Compiles the folder SourceDir into <SourceDir>_compiled; throws unless every file of RequiredOutputs came out of it.
# The run itself, its success rules and the lock (one compile at a time on this PC) are in tools\source2, shared with
# the Node builds. -HiddenWindow does nothing any more: the compiler never opens a window.
function Invoke-Source2Compiler {
    param(
        [Parameter(Mandatory=$true)][string]$CompilerPath,
        [Parameter(Mandatory=$true)][string]$SourceDir,
        [Parameter(Mandatory=$true)][string[]]$RequiredOutputs,
        [int]$TimeoutSeconds = 120,
        [switch]$HiddenWindow
    )

    $fullPath = { param($path) $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path) }
    $job = @{
        compiler = & $fullPath $CompilerPath
        source = & $fullPath $SourceDir
        outputs = @($RequiredOutputs | ForEach-Object { & $fullPath $_ })
        timeoutSeconds = $TimeoutSeconds
    }
    if (-not (Invoke-NodeJob 'tools\source2\compile.js' $job)) { throw "Source 2 compile failed for ${SourceDir}; the reason is printed above." }
}

# Closure ADVANCED through tools\closure.js (pinned version, output checks); throws unless every job succeeds.
# A job: @{ source; output; externs = <file>; flags = @(...); required = @(<text the output must keep>); minBytes; noWarnings }
function Invoke-Closure {
    param([Parameter(Mandatory=$true)][hashtable[]]$Jobs)

    if (-not (Invoke-NodeJob 'tools\closure.js' @{ jobs = $Jobs })) { throw 'Closure ADVANCED failed; the reason is printed above.' }
}

# Runs a repo script as `node <script> <job.json>`, prints its output, returns whether it succeeded.
function Invoke-NodeJob {
    param([string]$Script, [hashtable]$Job)

    $jobPath = [System.IO.Path]::GetTempFileName()
    try {
        # A file, because a long list does not fit on a command line. WriteAllText writes UTF-8 without a BOM.
        [System.IO.File]::WriteAllText($jobPath, ($Job | ConvertTo-Json -Depth 5))
        & node (Join-Path $PSScriptRoot "..\$Script") $jobPath | ForEach-Object { Write-Host $_ }
        return $LASTEXITCODE -eq 0
    }
    finally {
        Remove-Item -LiteralPath $jobPath -Force -ErrorAction SilentlyContinue
    }
}

# Runs independent native commands at the same time. Each command is @{ FilePath = 'node'; Arguments = @(...) }.
# Returns one object per command, in input order, with ExitCode and Output (stdout lines, then stderr lines).
# The caller prints the output and decides what fails.
function Invoke-NativeParallel {
    param([Parameter(Mandatory=$true)][object[]]$Commands)

    $quote = { param($value) '"' + (([string]$value) -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' }
    $running = @(
        foreach ($command in $Commands) {
            $executable = (Get-Command $command.FilePath -CommandType Application -ErrorAction Stop |
                Where-Object { $_.Extension -in '.exe', '.cmd', '.bat' } | Select-Object -First 1).Source
            if (-not $executable) { throw "Command not found: $($command.FilePath)" }
            $arguments = (@($command.Arguments) | ForEach-Object { & $quote $_ }) -join ' '
            $startInfo = New-Object System.Diagnostics.ProcessStartInfo
            if ($executable -match '\.(cmd|bat)$') {
                $startInfo.FileName = $env:ComSpec
                $startInfo.Arguments = "/d /s /c `"$(& $quote $executable) $arguments`""
            } else {
                $startInfo.FileName = $executable
                $startInfo.Arguments = $arguments
            }
            $startInfo.WorkingDirectory = (Get-Location).ProviderPath
            $startInfo.UseShellExecute = $false
            $startInfo.RedirectStandardOutput = $true
            $startInfo.RedirectStandardError = $true
            $process = [System.Diagnostics.Process]::Start($startInfo)
            @{ Process = $process; Stdout = $process.StandardOutput.ReadToEndAsync(); Stderr = $process.StandardError.ReadToEndAsync() }
        }
    )
    foreach ($item in $running) {
        $item.Process.WaitForExit()
        $text = $item.Stdout.Result + "`n" + $item.Stderr.Result
        [pscustomobject]@{
            ExitCode = $item.Process.ExitCode
            Output = @($text -split "`r?`n" | Where-Object { $_ -ne '' })
        }
        $item.Process.Dispose()
    }
}

function Invoke-VpkPack {
    param(
        [Parameter(Mandatory=$true)][string]$VpkEditCli,
        [Parameter(Mandatory=$true)][string]$InputDir,
        [Parameter(Mandatory=$true)][string]$OutputPath
    )

    $packOutput = & $VpkEditCli $InputDir -o $OutputPath -s --no-progress 2>&1
    $exitCode = $LASTEXITCODE
    if ($packOutput) {
        $packOutput | ForEach-Object { Write-Host $_ }
    }
    if ($exitCode -ne 0) {
        throw "vpkeditcli failed with exit code $exitCode"
    }
    if (-not (Test-Path -LiteralPath $OutputPath)) {
        throw "VPK not created: $OutputPath"
    }
}

function Get-PackedVpkTree {
    param(
        [Parameter(Mandatory=$true)][string]$VpkEditCli,
        [Parameter(Mandatory=$true)][string]$VpkPath,
        [string]$Source2ViewerPath = ""
    )

    if ($Source2ViewerPath -and (Test-Path -LiteralPath $Source2ViewerPath)) {
        $tree = & $Source2ViewerPath -i $VpkPath --vpk_list
        $exitCode = $LASTEXITCODE
        if ($exitCode -ne 0) { throw "Source2Viewer failed to inspect VPK with exit code $exitCode" }
        return [string[]]$tree
    }

    $tree = & $VpkEditCli $VpkPath --file-tree --no-progress
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) { throw "vpkeditcli failed to inspect VPK with exit code $exitCode" }
    return [string[]]$tree
}

function Test-PackedAsset {
    param(
        [Parameter(Mandatory=$true)][string[]]$Tree,
        [Parameter(Mandatory=$true)][string]$Asset
    )

    $leaf = Split-Path -Leaf $Asset
    return (($Tree | Select-String -SimpleMatch $Asset -Quiet) -or
        ($leaf -and ($Tree | Select-String -SimpleMatch $leaf -Quiet)))
}

function Assert-PackedVpkAssets {
    param(
        [Parameter(Mandatory=$true)][string[]]$Tree,
        [string[]]$Required = @(),
        [string[]]$Forbidden = @(),
        [string]$Label = "VPK"
    )

    foreach ($asset in $Required) {
        if (-not (Test-PackedAsset -Tree $Tree -Asset $asset)) {
            throw "$Label missing required asset: $asset"
        }
    }
    foreach ($asset in $Forbidden) {
        if (Test-PackedAsset -Tree $Tree -Asset $asset) {
            throw "$Label contains forbidden asset: $asset"
        }
    }
}

# The release .7z: packs $Entries (paths relative to $Root) and checks that it holds exactly them. An older archive of
# that name with other files is kept under another name.
function Write-ReleaseArchive {
    param(
        [Parameter(Mandatory=$true)][string]$Archive,
        [Parameter(Mandatory=$true)][string]$Root,
        [Parameter(Mandatory=$true)][string[]]$Entries
    )

    if (-not (Invoke-NodeJob 'tools\source2\publish.js' @{ archive = @{ archive = $Archive; root = $Root; entries = $Entries } })) {
        throw "Archive not written: $Archive; the reason is printed above."
    }
}

# Puts a built pak (or font) into a game folder: refuses while Deadlock runs, keeps a backup of a different file of that
# name, checks the hash, and swaps the new file in at once.
function Install-Pak {
    param(
        [Parameter(Mandatory=$true)][string]$Path,
        [AllowEmptyString()][AllowNull()][string]$Folder,
        [string]$Name = (Split-Path -Leaf $Path)
    )

    if (-not $Folder) { throw 'Deadlock not found in any Steam library; set DEADLOCK_DIR to its folder (...\steamapps\common\Deadlock)' }
    if (-not (Invoke-NodeJob 'tools\source2\publish.js' @{ install = @{ file = $Path; folder = $Folder; name = $Name } })) {
        throw "$Name not installed; the reason is printed above."
    }
}

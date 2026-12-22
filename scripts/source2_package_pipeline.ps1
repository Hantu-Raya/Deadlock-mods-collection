# sr2compiler\New folder.exe ends with Console.ReadKey, which throws under redirected stdin AFTER compiling.
# With the default Windows error mode that unhandled .NET exception (0xe0434352) opens a modal
# "New folder.exe - Application Error" box that blocks the build until OK is clicked. Child processes
# inherit the error mode, so turn off the fault box once for every wrapper that loads this file.
# Success is still judged by each wrapper's "0 failed" summary and required outputs.
# Wrappers with a -Debug switch set $DebugPreference, which makes Windows PowerShell 5.1 Add-Type throw
# NullReferenceException; force it off here. The box suppression is a convenience, never a build failure.
try {
    if (-not ('Source2Pipeline.ErrorMode' -as [type])) {
        Add-Type -Debug:$false -Namespace Source2Pipeline -Name ErrorMode -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetErrorMode(uint mode);'
    }
    $null = [Source2Pipeline.ErrorMode]::SetErrorMode(([Source2Pipeline.ErrorMode]::SetErrorMode(0)) -bor 0x0003)
}
catch {
    Write-Warning "Could not disable the compiler crash box: $($_.Exception.Message)"
}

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


# The installed Deadlock's citadel\addons folder, or $null. Order: $env:DEADLOCK_ADDONS, the Steam
# libraries in Steam's libraryfolders.vdf, then <drive>:\SteamLibrary and <drive>:\Program Files (x86)\Steam
# on every drive. A library only counts when game\citadel\steam.inf exists (a leftover Deadlock folder
# with only addons\ in it is skipped), so wrappers never default to a stale hard-coded drive.
function Get-DeadlockAddonsPath {
    if ($env:DEADLOCK_ADDONS) { return $env:DEADLOCK_ADDONS }
    $libraries = [System.Collections.Generic.List[string]]::new()
    $steamRoots = @()
    foreach ($key in 'HKCU:\Software\Valve\Steam', 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam') {
        $item = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
        if ($item.SteamPath) { $steamRoots += $item.SteamPath }
        if ($item.InstallPath) { $steamRoots += $item.InstallPath }
    }
    foreach ($steamRoot in $steamRoots) {
        $libraries.Add($steamRoot)
        $vdf = Join-Path $steamRoot 'steamapps\libraryfolders.vdf'
        if (Test-Path -LiteralPath $vdf) {
            foreach ($match in [regex]::Matches((Get-Content -LiteralPath $vdf -Raw), '"path"\s+"([^"]+)"')) {
                $libraries.Add($match.Groups[1].Value.Replace('\\', '\'))
            }
        }
    }
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue | Where-Object { $_.Root -match '^[A-Z]:\\$' })) {
        $libraries.Add((Join-Path $drive.Root 'SteamLibrary'))
        $libraries.Add((Join-Path $drive.Root 'Program Files (x86)\Steam'))
    }
    foreach ($library in $libraries) {
        $citadel = Join-Path $library 'steamapps\common\Deadlock\game\citadel'
        if (Test-Path -LiteralPath (Join-Path $citadel 'steam.inf')) { return (Join-Path $citadel 'addons') }
    }
    return $null
}

function Invoke-Source2Compiler {
    param(
        [Parameter(Mandatory=$true)][string]$CompilerPath,
        [Parameter(Mandatory=$true)][string]$SourceDir,
        [Parameter(Mandatory=$true)][string[]]$RequiredOutputs,
        [int]$TimeoutSeconds = 120,
        [switch]$HiddenWindow
    )

    # The compiler ends with Console.ReadKey. With stdin redirected to an empty file that call throws as soon as
    # the compile is done, so the process exits by itself instead of having to be polled for and killed.
    # Its console output is captured to read the "N failed" summary.
    $stdinPath = [System.IO.Path]::GetTempFileName()
    $stdoutPath = [System.IO.Path]::GetTempFileName()
    $stderrPath = [System.IO.Path]::GetTempFileName()
    $startProcessArgs = @{
        FilePath = $CompilerPath
        ArgumentList = "`"$SourceDir`""
        PassThru = $true
        RedirectStandardInput = $stdinPath
        RedirectStandardOutput = $stdoutPath
        RedirectStandardError = $stderrPath
    }
    # Its output is redirected, so a visible window would only be blank; -HiddenWindow is kept for callers.
    $startProcessArgs.WindowStyle = 'Hidden'
    # One compile at a time: the compiler moves SourceDir to <game>\content\dota_addons\<folder name>, and
    # parallel builds reuse folder names (both ShowRank editions stage into "src").
    $mutex = New-Object System.Threading.Mutex($false, 'Local\Source2Pipeline.Compiler')
    try { $null = $mutex.WaitOne() } catch [System.Threading.AbandonedMutexException] { }
    try {
    # The compiler targets .NET 9. With only a newer runtime installed it exits at once and writes nothing;
    # DOTNET_ROLL_FORWARD=Major lets it run on the newer major and still uses .NET 9 when that is installed.
    # Set it for the compiler process only (Start-Process inherits this process's environment) unless the
    # caller already chose a policy.
    $rollForwardSet = $false
    if (-not $env:DOTNET_ROLL_FORWARD) { $env:DOTNET_ROLL_FORWARD = 'Major'; $rollForwardSet = $true }
    try { $proc = Start-Process @startProcessArgs }
    finally { if ($rollForwardSet) { Remove-Item Env:DOTNET_ROLL_FORWARD -ErrorAction SilentlyContinue } }
    $null = $proc.Handle   # Windows PowerShell only reports ExitCode if the handle was opened while running.
    $compileDeadline = (Get-Date).AddSeconds($TimeoutSeconds)

    while (-not $proc.HasExited -and (Get-Date) -lt $compileDeadline) {
        if ($proc.WaitForExit(100)) { break }
        $allRequiredOutputsExist = $true
        foreach ($requiredOutput in $RequiredOutputs) {
            if (-not (Test-Path -LiteralPath $requiredOutput)) {
                $allRequiredOutputsExist = $false
                break
            }
        }
        if ($allRequiredOutputsExist) {
            if (-not $proc.WaitForExit(2000)) {
                Write-Host "[WARN] Compiler produced output but did not exit; stopping wrapper." -ForegroundColor Yellow
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                $proc.WaitForExit()
            }
            break
        }
    }

    if (-not $proc.HasExited) {
        Write-Host "[WARN] Compiler timed out; stopping wrapper." -ForegroundColor Yellow
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        $proc.WaitForExit()
    }

    $compilerOutput = @(Get-Content -LiteralPath $stdoutPath -ErrorAction SilentlyContinue)
    $compilerOutput | ForEach-Object { Write-Host $_ }
    $compilerErrors = @(Get-Content -LiteralPath $stderrPath -ErrorAction SilentlyContinue)

    $missingOutputs = @($RequiredOutputs | Where-Object { -not (Test-Path -LiteralPath $_) })
    $failedAssets = @($compilerOutput | Where-Object { $_ -match '\d+ compiled, [1-9]\d* failed' })
    if ($missingOutputs.Count -gt 0 -or $failedAssets.Count -gt 0) {
        $compilerErrors | ForEach-Object { Write-Host $_ }
    }
    if ($missingOutputs.Count -gt 0) {
        throw "Compiler did not create required output: $($missingOutputs -join ', ') (if the compiler wrote nothing at all, check 'dotnet --list-runtimes' for Microsoft.NETCore.App 9 or newer)"
    }
    if ($failedAssets.Count -gt 0) {
        throw "Compiler reported failed assets: $($failedAssets -join '; ')"
    }
    if ($proc.ExitCode -ne 0) {
        Write-Host "[WARN] Compiler exited $($proc.ExitCode) but output exists; continuing." -ForegroundColor Yellow
    }
    }
    finally {
        $mutex.ReleaseMutex()
        $mutex.Dispose()
        Remove-Item -LiteralPath $stdinPath, $stdoutPath, $stderrPath -Force -ErrorAction SilentlyContinue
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

function Compress-Vpk7Zip {
    param(
        [Parameter(Mandatory=$true)][string]$SevenZip,
        [Parameter(Mandatory=$true)][string]$InputPath,
        [Parameter(Mandatory=$true)][string]$ArchivePath,
        [string]$ExpectedLeaf = ""
    )

    & $SevenZip a -t7z $ArchivePath $InputPath | Out-Null
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $ArchivePath)) {
        throw "7z failed for $ArchivePath"
    }
    if ($ExpectedLeaf) {
        $listing = & $SevenZip l $ArchivePath
        if ($LASTEXITCODE -ne 0) {
            throw "7z failed to list $ArchivePath"
        }
        if (-not ($listing | Select-String -SimpleMatch $ExpectedLeaf -Quiet)) {
            throw "7z archive missing expected file: $ExpectedLeaf"
        }
    }
}

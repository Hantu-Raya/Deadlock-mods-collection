param(
    # Default: the installed Deadlock's citadel\addons (Get-DeadlockAddonsPath in scripts\source2_package_pipeline.ps1).
    [string]$AddonsDir = '',
    [switch]$SkipDeploy
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $root 'scripts\source2_package_pipeline.ps1')
if (-not $AddonsDir) { $AddonsDir = Get-DeadlockAddonsPath }
if (-not $SkipDeploy -and -not $AddonsDir) { throw 'Deadlock not found in any Steam library; set DEADLOCK_DIR to its folder' }
$modSrc = Join-Path $root 'recent_purchase'
$modCompiled = Join-Path $root 'recent_purchase_compiled'
$stagingSrc = Join-Path $root 'recent_purchase_terser'
$stagingCompiled = Join-Path $root 'recent_purchase_terser_compiled'
$compiler = Join-Path $root 'sr2compiler\New folder.exe'
$vpkeditcli = Get-RepoToolPath -ToolName 'vpkeditcli.exe' -Candidates @(
    (Join-Path $root 'passive_items_mod\compiler\vpkeditcli.exe'),
    (Join-Path $root 'vpk cli\vpkeditcli.exe'),
    (Join-Path $root 'passive_items_mod_release\compiler\vpkeditcli.exe')
)
$vpkOut = Join-Path $root 'pak81_dir.vpk'
$scriptRelative = 'panorama\scripts\recent_purchase_queue_costs.js'

function New-RecentPurchaseClosureExterns {
    param([Parameter(Mandatory = $true)][string]$Path)

    $externs = @'
/** @externs */
var $ = {};
$.Schedule = function(delay, callback) {};
$.DispatchEvent = function(opt_a, opt_b, opt_c, opt_d, opt_e) {};
$.GetContextPanel = function() {};
$.Localize = function(token) {};
var GameUI = {};
var SteamOverlayAPI = {};
Object.prototype.FindChildTraverse = function(id) {};
Object.prototype.GetParent = function() {};
Object.prototype.GetChild = function(index) {};
Object.prototype.GetChildCount = function() {};
Object.prototype.BHasClass = function(className) {};
Object.prototype.SetPanelEvent = function(eventName, callback) {};
Object.prototype.SetAcceptsFocus = function(accepts) {};
Object.prototype.IsValid = function() {};
Object.prototype._rpText;
Object.prototype._lastChatMsg;
Object.prototype.text;
Object.prototype.style;
Object.prototype.color;
Object.prototype.washColor;
Object.prototype.fontSize;
Object.prototype.fontWeight;
Object.prototype.verticalAlign;
// Types that only the type check knows (tools/gates/panorama.d.ts and recent_purchase/globals.d.ts).
/** @typedef {?} */ var Panel;
/** @typedef {?} */ var ItemRefs;
/** @typedef {?} */ var QueueItem;
'@
    Set-Content -LiteralPath $Path -Value $externs -Encoding ASCII
    return $Path
}

function Remove-RepoChild {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Leaf
    )

    if (-not (Test-Path -LiteralPath $Path)) { return }
    $resolvedRoot = (Resolve-Path -LiteralPath $root).Path.TrimEnd('\') + '\'
    $resolvedPath = (Resolve-Path -LiteralPath $Path).Path
    if (-not ($resolvedPath.StartsWith($resolvedRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolvedPath) -eq $Leaf)) {
        throw "Refusing to remove unexpected path: $resolvedPath"
    }
    Remove-Item -LiteralPath $resolvedPath -Recurse -Force
}

if (-not (Test-Path -LiteralPath $modSrc)) { throw "Source mod not found: $modSrc" }
if (-not (Test-Path -LiteralPath $compiler)) { throw "Compiler not found: $compiler" }

# Type and lint gates (recent_purchase/gates.json). Before the clean, so a failure leaves the last pak in place.
& node (Join-Path $root 'tools\gates\run.js') recent_purchase
if ($LASTEXITCODE -ne 0) { throw "Type and lint gates failed with exit code $LASTEXITCODE" }

# Clean rebuild: remove stale minified, compiled output, and previous pack artifacts.
Remove-TreeUnderRoot -Path $modCompiled -RootPath $root -ExpectedLeaf 'recent_purchase_compiled'
Remove-TreeUnderRoot -Path $stagingSrc -RootPath $root -ExpectedLeaf 'recent_purchase_terser'
Remove-TreeUnderRoot -Path $stagingCompiled -RootPath $root -ExpectedLeaf 'recent_purchase_terser_compiled'
if (Test-Path -LiteralPath $vpkOut) { Remove-Item -LiteralPath $vpkOut -Force }

# -- Step 1: Prepare Closure ADVANCED source --------------------------------------
Write-Host "`n[1/4] Preparing Closure ADVANCED recent_purchase source..." -ForegroundColor Cyan
Copy-Item -LiteralPath $modSrc -Destination $stagingSrc -Recurse -Force
Remove-TreeUnderRoot -Path (Join-Path $stagingSrc 'scripts') -RootPath $stagingSrc -ExpectedLeaf 'scripts'
# Gate settings are not mod assets; the compiler would only report them.
'gates.json', 'tsconfig.json', 'globals.d.ts' | ForEach-Object { Remove-Item -LiteralPath (Join-Path $stagingSrc $_) -Force }

$sourceScript = Join-Path $modSrc $scriptRelative
$compressedScript = Join-Path $stagingSrc $scriptRelative
if (-not (Test-Path -LiteralPath $compressedScript)) {
    throw "Compressed script target was not created: $compressedScript"
}

$queueCostCheck = Join-Path $modSrc 'scripts\validate-queue-costs.js'
& node $queueCostCheck $sourceScript
if ($LASTEXITCODE -ne 0) { throw "Queue cost check failed on readable source (exit $LASTEXITCODE)" }

$closureExterns = New-RecentPurchaseClosureExterns -Path (Join-Path $stagingSrc 'closure-externs.js')
Invoke-Closure -Jobs @(@{
    source = $sourceScript
    output = $compressedScript
    externs = $closureExterns
    minBytes = 1024
    required = @('$.Schedule', 'RecentPurchaseTotalCostLabel', 'RecentPurchaseDeficitLabel', 'CitadelChatInputSubmitted', 'Need ')
})
Remove-Item -LiteralPath $closureExterns -Force
& node $queueCostCheck $compressedScript
if ($LASTEXITCODE -ne 0) { throw "Queue cost check failed on Closure output (exit $LASTEXITCODE)" }

# -- Step 2: Compile --------------------------------------------------------------
Write-Host "`n[2/4] Compiling recent_purchase..." -ForegroundColor Cyan
$compileTarget = Join-Path $stagingCompiled 'panorama\scripts\recent_purchase_queue_costs.vjs_c'
Invoke-Source2Compiler -CompilerPath $compiler -SourceDir $stagingSrc -RequiredOutputs @($compileTarget) -TimeoutSeconds 120 -HiddenWindow
Copy-Item -LiteralPath $stagingCompiled -Destination $modCompiled -Recurse -Force
Write-Host "  Compiled OK -> $modCompiled" -ForegroundColor Green

# -- Step 3: Pack VPK ------------------------------------------------------------
Write-Host "`n[3/4] Packing VPK..." -ForegroundColor Cyan
Invoke-VpkPack -VpkEditCli $vpkeditcli -InputDir $modCompiled -OutputPath $vpkOut
$vpkTree = Get-PackedVpkTree -VpkEditCli $vpkeditcli -VpkPath $vpkOut
Assert-PackedVpkAssets -Tree $vpkTree `
    -Required @('recent_purchase_queue_costs.vjs_c') `
    -Forbidden @('validate-queue-costs.vjs_c') `
    -Label 'recent_purchase VPK'
$vpkSize = (Get-Item -LiteralPath $vpkOut).Length
Write-Host "  Packed OK -> $vpkOut ($([math]::Round($vpkSize / 1KB, 1)) KB)" -ForegroundColor Green

# -- Step 4: Deploy --------------------------------------------------------------
if ($SkipDeploy) {
    Write-Host "`n[4/4] Deploy skipped (-SkipDeploy)." -ForegroundColor Yellow
} else {
    Write-Host "`n[4/4] Deploying to Deadlock addons..." -ForegroundColor Cyan
    Install-Pak -Path $vpkOut -Folder $AddonsDir
}

Write-Host "`nDone!" -ForegroundColor Yellow

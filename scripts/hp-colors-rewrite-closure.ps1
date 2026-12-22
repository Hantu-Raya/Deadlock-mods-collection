function New-HpColorsRewriteClosureExterns {
    param(
        [Parameter(Mandatory = $true)][string[]]$ScriptPaths,
        [Parameter(Mandatory = $true)][string]$Path
    )

    $propertyNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
    $dotPropertyPattern = [regex]'\.\s*([A-Za-z_$][A-Za-z0-9_$]*)'
    $objectKeyPattern = [regex]'(?m)(?:^|[{,])\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:'

    foreach ($scriptPath in $ScriptPaths) {
        $source = [System.IO.File]::ReadAllText($scriptPath)
        foreach ($match in $dotPropertyPattern.Matches($source)) {
            [void]$propertyNames.Add($match.Groups[1].Value)
        }
        foreach ($match in $objectKeyPattern.Matches($source)) {
            [void]$propertyNames.Add($match.Groups[1].Value)
        }
    }

    $lines = [System.Collections.Generic.List[string]]::new()
    $lines.Add('/** @externs */')
    $lines.Add('/** @const */ var $ = {};')
    foreach ($propertyName in @($propertyNames | Sort-Object)) {
        $lines.Add("Object.prototype.$propertyName;")
    }
    [System.IO.File]::WriteAllText($Path, ($lines -join "`n"), [System.Text.Encoding]::ASCII)
    return $Path
}

function Get-HpColorsRewriteClosureContract {
    param([Parameter(Mandatory = $true)][string]$ScriptName)

    switch ($ScriptName) {
        'feeder_feed.js' {
            return @('FeederFeedStop', 'ff_entry', 'FeederRow', 'CitadelHudInfoFeed')
        }
        'dlf_state.js' {
            return @('DLFState', 'dlf_match_state', 'DLFC1.')
        }
        'dlf_host.js' {
            return @('DLFHost', 'DLFHostStop', 'DLFState', 'CitadelHudRoot', 'CitadelHudTopBarPlayer', 'cardsVersion', 'spec_mode', 'replay_playback')
        }
        'dlf_banner.js' {
            return @('DLFBannerStop', 'DLFBanner')
        }
        'dlf_menu.js' {
            return @('DLFMenuStop', 'DLFMenuAttach', 'DLFMenuOpen', 'DLFMenuUnsaved', 'DLFMenuAdoptRecord', 'hantu-raya.github.io/hpv2-store/dlf/', 'TextEntryCopyToClipboard')
        }
        'dlf_debuffs.js' {
            return @('DLFDebuffsStop', 'DLF_DEBUFF_SNAPSHOT', 'DLF_DEBUFF_CONFIG')
        }
        'dlf_debuff_world.js' {
            return @('DLFDebuffStop', 'DLFOnDebuffConfig', 'DLF_DEBUFF_SNAPSHOT')
        }
        'dlf_debuff_relay.js' {
            return @('dlf_debuff_message', 'ClientUI_FireOutput')
        }
        'dlf_ult_cooldown.js' {
            return @('DLFUltCooldownStop', 'DLFUltCooldown')
        }
        'dlf_soul_graph.js' {
            return @('DLFSoulGraphStop', 'DLFSoulGraph', 'TeamScoreFriendly', 'RejuvBuff', 'KothCashInMeter', 'objectives_health_friendly')
        }
        'dlf_pause.js' {
            return @('DLFPauseStop', 'PausedCountdownLabel', 'PausedGameContainer')
        }
        'dlf_buys.js' {
            return @('DLFBuysStop', 'RecentPurchasesContainer', 'recent_hero_name', 'MOD_ICONS', 'QuickPurchasesPanel')
        }
        'dlf_names.js' {
            return @('DLFNamesStop', 'unit_indicators_v2', 'EventFeed', 'killerInfo', 'HeroBadge')
        }
        'dlf_urn.js' {
            return @('DLFUrnStop', 'EventFeed', 'hud_minimap', 'PlayerIsHoldingIdol', 'IdolPickedUp', 'KillerImage', 'HeroBadge', 'DLFUrnHeld')
        }
        'dlf_objmap.js' {
            return @('DLFObjMapStop', 'hud_minimap', 'ObjectivesMap', 'Alive', 'boss_icon_t1', 'yellowLane', 'boss_buildingzip')
        }
        'dlf_pg_loader.js' {
            return @('NSHost', 'dlf/dlf_pg_board.xml', 'play_btn_grn_flame.webm', 'SetMovie', 'PlayButtonFX')
        }
        'dlf_pg_board.js' {
            return @('NSStop', 'CitadelMatchDetailsUpdated', 'CitadelPostGameSelectScreenIndex', 'DispatchPanelEvent', 'PostGameGraphTooltip', 'accountid', 'dlf/dlf_pg_column.xml', 'PageVisible', 'DLFM1:', 'ClientUI_FireOutput')
        }
        'dlf_lobby.js' {
            return @('DLFLobbyStop', 'CitadelPrivateLobbyTeamSlot', 'Team1Listing', 'LobbyInfo', 'DLFL1:', 'DLFL1S:', 'ClientUI_FireOutput', 'accountid', 'PageVisible', 'layout/dlf/lobby_setup.xml', 'layout/dlf/lobby_alias.xml', 'HTMLTitle')
        }
        'dlf_link.js' {
            return @('DLFLinkStop', 'DLFLinkReplay', 'DLFL1:', 'DLFL1S:', 'ClientUI_FireOutput', 'RegisterForUnhandledEvent')
        }
        'pickup_host.js' {
            return @('DLFPickupHostStop', 'DLFOnDebuffConfig', 'ClientUI_FireOutput')
        }
        'pickup_config.js' {
            return @('DLFPickupConfig', 'DLFPickupContractFactory')
        }
        'pickup_timers.js' {
            return @('DLF_PICKUP_SNAPSHOT', 'DLF_ULTIMATE_SNAPSHOT', 'DLFPickupContractFactory')
        }
        'pickup_bridge.js' {
            return @('DLF_PICKUP_SNAPSHOT', 'ClientUI_FireOutput')
        }
        'oh_state.js' {
            return @('OHState', 'observer_hud_state', 'OHC1.', 'TEAM_PANELS')
        }
        'oh_host.js' {
            return @('OHHost', 'OHHostStop', 'observer_hud/tournament_bar.xml', 'observer_hud/band.xml', 'OHBandHost', 'OHDebuffsHost', 'OHMenuAttach')
        }
        'oh_menu.js' {
            return @('OHMenuAttach', 'OHMenuStop', 'OHMenuResetAll', 'TextEntryCopyToClipboard', 'ontextentrychange')
        }
        'oh_debuffs.js' {
            return @('OHDebuffsStop', 'OH_DEBUFF_SNAPSHOT', 'OH_DEBUFF_CONFIG', 'cardsVersion')
        }
        'oh_buys.js' {
            return @('OHBuysStop', 'RecentPurchasesContainer', 'recent_hero_name', 'OH_ITEM_ICONS')
        }
        'oh_debuff_world.js' {
            return @('OHDebuffStop', 'OH_DEBUFF_SNAPSHOT', 'OH_DEBUFF_CONFIG', 'CitadelHudRoot')
        }
        'oh_link.js' {
            return @('OHLinkStop', 'OHL1:', 'OHL1S:', 'ClientUI_FireOutput', 'clearBans', 'OHMenuResetAll')
        }
        'oh_lobby.js' {
            return @('OHLobbyStop', 'OHL1:', 'OHL1S:', 'CitadelPartyUpdated', 'Team1Listing', 'PlayerID', 'accountid', 'IsPlayer', 'PageVisible', 'observer_hud/lobby_setup.xml', 'OHLShareEntry')
        }
        'oh_debuff_relay.js' {
            return @('oh_debuff_message', 'ClientUI_FireOutput')
        }
        'pg_loader.js' {
            return @('NSHost', 'observer_hud/pg_board.xml', 'play_btn_grn_flame.webm', 'SetMovie', 'PlayButtonFX')
        }
        'pg_board.js' {
            return @('NSStop', 'CitadelMatchDetailsUpdated', 'CitadelPostGameSelectScreenIndex', 'DispatchPanelEvent', 'PostGameGraphTooltip', 'accountid', 'heroid', 'observer_hud/pg_column.xml', 'PageVisible')
        }
        default {
            throw "No Closure ADVANCED output contract for Rewrite script: $ScriptName"
        }
    }
}

function Assert-HpColorsRewriteClosureOutput {
    param(
        [Parameter(Mandatory = $true)][string]$SourcePath,
        [Parameter(Mandatory = $true)][string]$OutputPath
    )

    if (-not (Test-Path -LiteralPath $OutputPath)) {
        throw "Closure ADVANCED script not created: $OutputPath"
    }
    $sourceLength = (Get-Item -LiteralPath $SourcePath).Length
    $outputLength = (Get-Item -LiteralPath $OutputPath).Length
    if ($outputLength -lt 256 -or $outputLength -ge $sourceLength) {
        throw "Closure ADVANCED output size is invalid for $(Split-Path -Leaf $SourcePath): source=$sourceLength output=$outputLength"
    }

    $output = [System.IO.File]::ReadAllText($OutputPath)
    foreach ($fragment in (Get-HpColorsRewriteClosureContract -ScriptName (Split-Path -Leaf $SourcePath))) {
        if (-not $output.Contains($fragment)) {
            throw "Closure ADVANCED output for $(Split-Path -Leaf $SourcePath) is missing required runtime fragment: $fragment"
        }
    }
}

function Invoke-HpColorsRewriteClosureAdvanced {
    param(
        [Parameter(Mandatory = $true)][string]$StageSourceRoot,
        [Parameter(Mandatory = $true)][string[]]$ScriptRelativePaths,
        [Parameter(Mandatory = $true)][string]$WorkRoot,
        # Panorama's V8 runs modern syntax; ECMASCRIPT_2020 skips Closure's ES5 transpilation and polyfills.
        [string]$LanguageOut = 'ECMASCRIPT5_STRICT'
    )

    $scriptPaths = @(
        foreach ($relativePath in $ScriptRelativePaths) {
            $scriptPath = Join-Path $StageSourceRoot $relativePath
            if (-not (Test-Path -LiteralPath $scriptPath)) {
                throw "Rewrite script missing from Closure stage: $scriptPath"
            }
            $scriptPath
        }
    )

    $externsPath = Join-Path $WorkRoot 'hp-colors-rewrite-closure.externs.js'

    New-HpColorsRewriteClosureExterns -ScriptPaths $scriptPaths -Path $externsPath | Out-Null
    try {
        foreach ($scriptPath in $scriptPaths) {
            $scriptName = Split-Path -Leaf $scriptPath
            $closureOutput = Join-Path $WorkRoot ("$scriptName.closure-advanced.js")
            $closureArgs = @(
                '--yes'
                # Pinned (as HP Colors v3): npm's latest 20261020.0.0 depends on an unpublished
                # google-closure-compiler-java and fails to install (2026-10-23).
                'google-closure-compiler@20261011.0.0'
                '--externs'
                $externsPath
                '--language_in'
                'ECMASCRIPT_NEXT'
                '--language_out'
                $LanguageOut
                '--js'
                $scriptPath
                '--compilation_level'
                'ADVANCED'
                '--js_output_file'
                $closureOutput
            )

            & npx @closureArgs
            if ($LASTEXITCODE -ne 0) {
                throw "Closure ADVANCED failed for $scriptName with exit code $LASTEXITCODE"
            }
            Assert-HpColorsRewriteClosureOutput -SourcePath $scriptPath -OutputPath $closureOutput
            Move-Item -LiteralPath $closureOutput -Destination $scriptPath -Force
            $size = (Get-Item -LiteralPath $scriptPath).Length
            Write-Host "  Closure ADVANCED OK -> $scriptName ($([math]::Round($size / 1KB, 1)) KB)" -ForegroundColor Green
        }
    }
    finally {
        if (Test-Path -LiteralPath $externsPath) {
            Remove-Item -LiteralPath $externsPath -Force
        }
    }
}

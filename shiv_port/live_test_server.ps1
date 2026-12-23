# Starts a STOCK Deadlock dedicated server on this PC (no addons), so a modded client that connects to it sees what
# it would see on Valve's servers: the server runs the game's own animation graphs, the client its modded files.
#   powershell -ExecutionPolicy Bypass -File live_test_server.ps1 [-Map hero_testing] [-Port 27015]
# Then start Deadlock normally and type in the console (F7):  connect 127.0.0.1:27015
# Stop the server with:  Get-Process deadlock | Stop-Process   (or close its window)
#
# How the server is kept stock: gameinfo.gi mounts citadel\addons at startup only. The folder is renamed while the
# server starts and renamed back as soon as the server has mounted its files, so start the client AFTER this returns.
param([string]$Map = 'hero_testing', [int]$Port = 27015, [int]$TimeoutSec = 180)
$ErrorActionPreference = 'Stop'
$Game   = (& node (Join-Path $PSScriptRoot '..\tools\source2\where.js') game)
$Addons = "$Game\citadel\addons"; $Off = "$Game\citadel\addons__off_for_stock_server"
$Log    = "$Game\citadel\console.log"
if (Get-Process deadlock -ErrorAction SilentlyContinue) { throw 'Deadlock is running. Close it first (the client must start after the server).' }
if (Test-Path $Off) { throw "$Off exists: a previous run did not restore the addons folder. Rename it back to 'addons' first." }
$from = if (Test-Path $Log) { (Get-Item $Log).Length } else { 0 }
Rename-Item $Addons $Off
try {
    $p = Start-Process "$Game\bin\win64\deadlock.exe" -PassThru -WindowStyle Minimized -ArgumentList @(
        '-dedicated','-console','-condebug','-insecure','-allow_no_lobby_connect','-game','citadel',
        '+ip','0.0.0.0','-port',"$Port",'+map',$Map)
    $deadline = (Get-Date).AddSeconds($TimeoutSec); $up = $false
    while ((Get-Date) -lt $deadline -and -not $p.HasExited) {
        Start-Sleep -Seconds 2
        if (Get-NetUDPEndpoint -LocalPort $Port -ErrorAction SilentlyContinue | Where-Object OwningProcess -eq $p.Id) { $up = $true; break }
    }
} finally { Rename-Item $Off $Addons }
if (-not $up) {
    if (-not $p.HasExited) { $p | Stop-Process -Force }
    throw "Server did not open UDP port $Port within $TimeoutSec s. See the end of $Log."
}
$fs = [IO.File]::Open($Log, 'Open', 'Read', 'ReadWrite'); $null = $fs.Seek($from, 'Begin')
$text = (New-Object IO.StreamReader $fs).ReadToEnd(); $fs.Close()
$mounted = ($text -split "`n" | Where-Object { $_ -match 'addons' }).Count
Write-Host "Stock server up: pid $($p.Id), map $Map, UDP $Port; log lines mentioning addons: $mounted"
Write-Host "Now start Deadlock and type in the console:  connect 127.0.0.1:$Port"

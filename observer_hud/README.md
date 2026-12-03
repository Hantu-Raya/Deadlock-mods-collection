# Observer HUD (community edition)

A spectator top bar for community-run Deadlock tournaments (pak10, observer PCs only): two looks, an
Escape-menu editor, private-lobby setup, objective cues, the ability status column and the Night Shift
post-game board. Published on [GameBanana](https://gamebanana.com/mods/731315).

All docs are in [docs/](docs/README.md). Start with [the guide](docs/guide/README.md); agents read
[docs/memory/AGENTS.md](docs/memory/AGENTS.md) first.

```powershell
node observer_hud/scripts/validate-observer-hud.js
powershell -ExecutionPolicy Bypass -File build_observer_hud.ps1 -Install
```

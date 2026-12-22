# Detailed Postgame documentation

Detailed Postgame ships as `pak11_dir.vpk`. It overrides one stock layout, `post_game/citadel_db_page_post_game_new.xml`, and replaces the Panorama pixel shader file. It ships no VData. [The player page](../../README.md) lists the features. [AGENTS.md](../../AGENTS.md) says what to read for each task.

## Which document owns what

| Document | Owns |
|---|---|
| [SPEC.md](SPEC.md) | Current behaviour |
| [CONTEXT.md](CONTEXT.md) | Terms |
| [DESIGN.md](DESIGN.md) | Look rules |
| [TASTE.md](TASTE.md) | The user's own preferences |
| [SCRIPT-DECISIONS.md](SCRIPT-DECISIONS.md) | Reasons and rules for the board, loader, tokens, and page override |
| [REPLAY-DECISIONS.md](REPLAY-DECISIONS.md) | Reasons, engine facts, and failed approaches for MATCH REPLAY |
| [UPDATING.md](UPDATING.md) | Steps after a Deadlock update |
| [../ARCHITECTURE.md](../ARCHITECTURE.md) | Modules, data flow, relay formats |
| [../BUILD.md](../BUILD.md) | Validator, build, generators, live checks, relay tests |
| [../INSTALL.md](../INSTALL.md) | Install and pak numbering |
| [../reference/MAP.md](../reference/MAP.md) | Status, known limits, version history |
| [../reference/CATALOG.md](../reference/CATALOG.md) | Files |
| [../reference/LIVE-VERIFIED.md](../reference/LIVE-VERIFIED.md) | Dated evidence from the running game |
| [../agents/](../agents/) | How the agent skills use this module |

A fact lives in one document, and the others link to it. If two documents disagree, check the code, then fix both.

## Folders

```text
build_detailed_postgame.ps1   the build (repository root)
detailed_postgame/
  panorama/                   layouts, scripts, styles, images: the pak
  raw/                        the shader file, shipped as it is
  scripts/                    validator, generators, timeline check
  art/                        sources of the replay map
  live/  shots/               logs and screenshots from live runs
  promo/                      store texts and promo images
  docs/                       this documentation
```

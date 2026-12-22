# ShowRank Barebones

A Deadlock Panorama mod that adds predicted ranks, party stacks, the missing lane and profile charts. What it does: [README.md](README.md). Repository rules: [root AGENTS.md](../AGENTS.md).

## Read before you change something

| Task | Read |
| --- | --- |
| Name anything | [GLOSSARY.md](GLOSSARY.md) |
| Runtime, layouts or bindings | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Styles | [docs/DESIGN.md](docs/DESIGN.md) and [docs/TASTE.md](docs/TASTE.md) |
| Build, test, release or profile | [docs/BUILD.md](docs/BUILD.md) |
| Port a Deadlock update | [docs/UPDATING.md](docs/UPDATING.md) |
| Reopen a decision | [docs/adr/](docs/adr/) |

## Commands

Run from the collection root:

```powershell
npm --prefix .\showrank_barebones run validate
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_showrank_barebones.ps1 -Both
```

`-Install` replaces `citadel/addons/pak89_dir.vpk`. Use it only when the user wants an install and Deadlock is closed. Both editions claim pak89, as do other pak89 variants, so install only one.

## Rules that break the mod

- This folder is the only source for both editions. Wrap missing lane code, layout and CSS in a cut region. `../showrank_barebones_no_missing/` is deprecated.
- Edit source and focused tests only. Never edit `_showrank_barebones_build/`, compiled files, VPKs or archives.
- Keep engine-fed IDs, hierarchy, bindings and native handlers in the stock layouts.
- Keep the runtime strict ES5. Use dotted access for script-owned properties, because Closure ADVANCED renames them.
- Link a hero to an account only through a direct witness or a verified cache. Keep an ambiguous rank hidden.
- Do not paste VS Community code here. Its source is `../profile_stats_community/panorama/`.
- Passing tests do not prove that the mod renders. Never claim that the live smoke passed unless you ran it.

## Reviews and change proposals

During reviews or change proposals, score each issue: Value (1 low-5 high), Effort (1 low-5 high), Risk (1-4). Only fix high-value low-effort low-risk ones: Value ≥4, Effort ≤2 and Risk ≤2. Stop when none remain above threshold.

## Agent skills

Issues and specs go in `.scratch/showrank_barebones/` at the collection root. The glossary is `GLOSSARY.md` in this folder, and decisions go in `docs/adr/`. The shared setup is in the root `docs/agents/` folder.

# Observer HUD docs

Every doc, research note and agent memory for the Observer HUD lives here; the mod itself is in
[`observer_hud/`](../). Paths in backticks inside these docs are relative to `observer_hud/`
(so `docs/…` is this folder); `dlf/…`, `detailed_postgame/…` and `.scratch/…` are repo-root folders.

| Folder | Read it for |
|---|---|
| [guide/](guide/) | What the HUD is and what it does |
| [reference/](reference/) | Which file does what, current status and changelog, organisation variants |
| [decisions/](decisions/) | Why things are the way they are: ADRs, the plan and design picks |
| [research/](research/) | Evidence: engine facts, live checks, scoring data, mockups and the injection spike |
| [memory/](memory/) | Rules for agents working on the mod |

## guide/

- [README.md](guide/README.md): the human-facing page (status, repo layout, mockup tooling).
- [CONTEXT.md](guide/CONTEXT.md): the vocabulary used everywhere else.
- [SPEC.md](guide/SPEC.md): the behaviour of every part.

## reference/

- [CATALOG.md](reference/CATALOG.md): every file of the mod, what it does and what loads it.
- [MAP.md](reference/MAP.md): status per area, remaining checks and the changelog.
- [orgs/README.md](reference/orgs/README.md): organisation variants (`build_observer_hud.ps1 -Org <org>`); [orgs/notlynx.md](reference/orgs/notlynx.md) for NotLynx.

## decisions/

- [adr/](decisions/adr/): ten decision records, 0001 to 0010.
- [PLAN.md](decisions/PLAN.md): the design history and the failure list.
- Plans: [postgame-identity-perf-plan.md](decisions/postgame-identity-perf-plan.md), [private-lobby-setup-plan.md](decisions/private-lobby-setup-plan.md), [untangle-2026-11-10.md](decisions/untangle-2026-11-10.md).
- Design picks and feedback: [fable-pick.md](decisions/fable-pick.md), [fable-pick-round2.md](decisions/fable-pick-round2.md), [feedback-rzr-hairline.md](decisions/feedback-rzr-hairline.md).

## research/

- [ENGINE.md](research/ENGINE.md): engine evidence (injection, geometry, styling, world bars, objectives, post-game and lobby pages, crowd control and the live broadcast).
- [LIVE-VERIFIED.md](research/LIVE-VERIFIED.md): the ledger of what was checked in the real game, with client build and pak hash.
- [spike-injection.md](research/spike-injection.md): the injection spike's results (geometry and the rules the build follows).
- [objective-timers.md](research/objective-timers.md): how the game schedules objectives, from game files, the server binary and a demo.
- [live/](research/live/): board verification results (`observer_hud/scripts/verify-postgame-live.js` writes here).
- [scoring/](research/scoring/): design scoring and asset triage data.
- [designs/](research/designs/index.html): HTML mockups and the picker page (`observer_hud/tools/render_shots.mjs` renders them; `extract_design_assets.py` fills the git-ignored `assets/`).
- [spike/](research/spike/): the throwaway injection spike (`build_spike.ps1`); not shipped.

## memory/

- [AGENTS.md](memory/AGENTS.md): scope, source boundaries, commands, runtime and test rules, lessons.
  `observer_hud/AGENTS.md` points here so coding agents still find it.

New docs and findings go in the folder above that fits them; never back into `observer_hud/`.

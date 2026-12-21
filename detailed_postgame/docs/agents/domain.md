# Domain Docs

How the engineering skills should consume this module's domain documentation when exploring the Detailed Postgame code. Paths are relative to `detailed_postgame/`.

## Before exploring, read these

- **`docs/guide/CONTEXT.md`**: the glossary. It sits under `docs/guide/` beside the other guide documents. Read it, and write new terms to it.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. New decisions go here, one numbered file each (`0001-<slug>.md`).
- **`docs/guide/SCRIPT-DECISIONS.md`**: the decisions recorded before `docs/adr/` existed (they were the bullets of the old `AGENTS.md`). Treat a section that touches your area as you would an ADR.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context module:

```
detailed_postgame/
├── docs/
│   ├── guide/
│   │   ├── CONTEXT.md             ← the glossary
│   │   └── SCRIPT-DECISIONS.md    ← decisions before docs/adr/
│   └── adr/                       ← new decisions, created lazily
│       └── 0001-<slug>.md
├── panorama/                      ← the mod
└── scripts/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `docs/guide/CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR (or a section of `SCRIPT-DECISIONS.md`), surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_

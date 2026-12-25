# Context Map

One glossary per mod. Read the one for the mod you work on, and use its names.

- [HP Colors v3](./hp_colors_rewrite_v3/GLOSSARY.md): settings, presets, conditions and variants of the health bar editor.
- [ShowRank Barebones](./showrank_barebones/GLOSSARY.md): predicted ranks, player cards, match evidence and both editions.
- [Poker / Bluff Deck](./poker/CONTEXT.md): rounds, seats and chat authority. Read-only for now, see [AGENTS.md](./AGENTS.md).

Observer HUD keeps its glossary in its own repository, `D:/deadlock-night-shift-hackathon/docs/guide/CONTEXT.md`.

## Relationships

- **HP Colors v3 and ShowRank Barebones:** the ShowRank variant of HP Colors v3 builds on ShowRank Barebones' layouts, so a layout change there needs a new variant build.
- **Profile Stats and ShowRank Barebones:** ShowRank includes the community stats script from `profile_stats_community/`.
- **Observer HUD and Detailed Postgame:** both ship the post-game board; shared `pg_*` fixes go to both.

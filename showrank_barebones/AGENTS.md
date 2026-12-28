# ShowRank Barebones: working here

[README](README.md): features. Repository rules: [root AGENTS.md](../AGENTS.md).

| Before you | Read |
| --- | --- |
| name something | [GLOSSARY.md](GLOSSARY.md) |
| touch runtime or layouts | [ARCHITECTURE](docs/ARCHITECTURE.md), [ADRs](docs/adr/) |
| style | [DESIGN](docs/DESIGN.md), [TASTE](docs/TASTE.md) |
| build, test, release | [BUILD](docs/BUILD.md) |
| port a game update | [UPDATING](docs/UPDATING.md) |

From the collection root:

```powershell
npm --prefix .\showrank_barebones run validate
powershell -NoProfile -ExecutionPolicy Bypass -File .\build_showrank_barebones.ps1 -Both
```

## Rules that break the mod

Each with its test: `tests/<name>.property.test.js`.

- Never a wrong rank: match loaded names, not panel order; hide doubt. `matching` I07
- A proof holds only for its card, hero and name. `match` I08
- Never observe a top bar card. Settled means nothing scheduled. `match` B18
- Write classes and text only on change, or an observer wakes itself for ever. `escape` I26
- Never skip a write because of what we wrote before when Deadlock writes that value too: it moves the hero rows back. `totals` P06, `eslint.config.mjs`
- A sensor is childless; its style depends on the ancestor's class. `missing` "each sensed state"
- Escape asks one row at a time; a silent row ends the pass. `escape` E1
- Accept only the latest request's answer. `bridge` P12
- A reused profile page shows nothing of the previous player. `profile` P01
- XML handlers, exports and IDs agree in both editions. `layouts`
- One shared scope: unique top-level names, dotted own and game properties (never only `const {heroid} = badge`), quoted protocol keys. `integration`
- Newer JavaScript only, no ES5 ([ADR 0006](docs/adr/0006-newer-javascript-and-remembered-searches.md)). `lint.js`

Also: missing-lane code goes in cut regions. Never edit staging or packed output. VS Community's source is `../profile_stats_community/panorama/`, shared with other mods. Bridge deploys reach released versions at once. `-Install` needs the user's go. Only claim a live smoke you ran.

**Comments:** only for behaviour forced by Panorama, Deadlock, Closure or a web page we cannot change, or a bridge protocol fact; one or two lines, where it matters. At most 2.5% of the non-blank `runtime/*.js` lines, comments included; longer reasons go in `docs/`. One-line type comments (`/** @type|@param|@returns|@typedef */`, no prose) are free: `npm run typecheck` reads them.

**Modules:** one job per `runtime/` file, as in the [ARCHITECTURE](docs/ARCHITECTURE.md) table. Split by what a module owns, never by length.

**Process:** in reviews score Value and Effort 1-5, Risk 1-4; fix only Value ≥4, Effort ≤2, Risk ≤2. Issues and specs: `../.scratch/showrank_barebones/`; agent setup: `../docs/agents/`.

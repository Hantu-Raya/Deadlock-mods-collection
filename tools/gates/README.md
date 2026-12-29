# Shared gates

One type check and two linters for every mod, with one pinned version of each (`run.js`).

```powershell
node tools/gates/run.js <mod>                 # all gates; or add types, eslint or oxlint
node tools/gates/mutate.js <plan.json>        # do the tests notice a mistake?
node --test tools/gates/gates.test.js         # do the gates notice one?
```

| Gate | Finds |
| --- | --- |
| `types` (TypeScript) | a panel or page that can be null, a wrong field or argument |
| `eslint` | nested ternaries, an empty `{}` used as a map, the mod's own bans, more comments than `maxComments` allows |
| `oxlint` | undefined and unused names, ES5 leftovers, functions above complexity 15 |

## Add a mod

Used on ShowRank Barebones (13 small modules) and Buff Timer (two files, 5,000 lines). Commit after each step.

1. **Record.** Build the untouched mod and keep the pak. If it has a behaviour log (`buff_timer_virgin/scripts/measure-buff-timer.js`), record that too.
2. **Configure.** Copy `gates.json`, `tsconfig.json` and, for the mod's own globals, `globals.d.ts` from Buff Timer. Put functions that are already too complex in `knownComplexity`: they may not grow, and the gate asks for the lower number when one gets simpler.
   A mod written with `var` turns `no-var` and `prefer-const` off (`"off"`): rewriting every line proves nothing. Findings of ESLint that are there on purpose or not worth a rewrite get a ceiling (`"knownFindings"`: rule and count).
3. **Types only.** Annotate the panel check (`PanelGuard`), then every `let x = null`. Build. **The pak must be byte-identical.** If it is not, an annotation changed Closure's output: loosen that one to `Loose`.
4. **Fix.** Read the caller before each guard. A `return` where the caller waits for an exception to retry breaks the retry; throw there. Use what the code already does for a failure.
5. **Ternaries**, as their own commit.
6. **Mutate.** Break each line you changed with `mutate.js`. For a survivor, add the test, or show that the code cannot matter. An identical behaviour log is not enough: Buff Timer's was identical while three of twelve breaks went unnoticed.
7. **Wire it in.** The build runs the gates before anything else. Break the code once and see the build stop.
8. **Play it.** No gate knows what Deadlock does by itself. ShowRank 1.2.1 passed everything with its hero list in the wrong order.

## Type comments

- TypeScript and Closure must both accept them. `any`, `panel is Panel` and `X[]` are unknown to Closure; `{?}` to TypeScript 7. Use `Loose`, `PanelGuard` and `Array<X>`. A build that fails on Closure warnings lists `Panel`, `Loose` and `PanelGuard` in its externs as `/** @typedef {?} */ var Panel;`.
- In the middle of a line TypeScript ignores `/** @type {X} */ field: null`. Write `field: /** @type {X} */ (null)`.
- An extern and `panorama.d.ts` must agree, for example on what `$.Schedule` returns.
- `panorama.d.ts` describes the engine for all mods. "unverified" means nobody has confirmed that signature in Deadlock.

## Not in the gates

- Refactoring old complex functions. The ceiling only stops them from growing.
- Remembering our own last write for a value Deadlock also writes. Look for such caches by hand; ban the known case in `gates.json` (`banned`).

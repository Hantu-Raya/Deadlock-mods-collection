# Newer JavaScript, and panels remember their searches

The entry and `runtime/` are newer JavaScript, built to ES2020. ES5 is gone: `tests/lint.js` fails on `var`, callback `function`s, `arguments` and `.apply`. A panel remembers what was found in it (`findChild`, `firstByClass`), and our styles are written only on a change (`setStyle`).

## Considered options

- **Stay on ES5.** 1,883 runtime lines; the same behaviour now takes 1,344.
- **New syntax only.** Shorter, not faster: the cost of a `look` is its engine calls, above all searches that walk every panel below.

## Measured

Old and new code on the same 132 random runs, 2026-12-28: the same 30 million writes, requests and timers. Searches fell by 80%, panels walked by 65%. Checks that a panel still exists rose by 18%. These are counts from fake panels, not milliseconds in the game.

## Doing this in another mod

1. **Record first.** Run the old code on fixed seeds. Fix `Math.random` and `Date.now`, and log every class, text, style, image, request and timer. Two runs of the old code must match before you compare anything.
2. **Build.** Closure `--language_in ECMASCRIPT_NEXT --language_out ECMASCRIPT_2020 --rewrite_polyfills=false`.
3. **Shorten.** `const` at the first value, arrow functions, `find` instead of `filter(...)[0]`, one-line guards, one `attempt(run)` instead of a `try` around each engine call.
4. **Cut engine calls.** Remember searches, use `BAscendantHasClass` instead of walking up, write only on a change, and skip work whose result is not shown.
5. **Compare.** The logs must be identical. Then play one replay with the old and the new pak.

## Consequences

- The build keeps the name of a game property only where the source writes it with a dot. `const {heroid} = badge` works in the tests and breaks in the pak; write `badge.heroid`.
- A remembered child is found again when it is deleted, not when it moves to another parent. Do not use `findChild` for a panel that moves.
- VS Community and the identity policy are shared with other mods and are still ES5. They work inside the newer script.

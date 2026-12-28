# Newer JavaScript, and panels remember their searches

The entry and `runtime/` are newer JavaScript, built to ES2020. ES5 is gone: `tests/lint.js` fails on `var`, callback `function`s, `arguments` and `.apply`. A panel remembers what was found in it (`findChild`, `firstByClass`), and our styles are written only on a change (`setStyle`).

## Considered options

- **Stay on ES5.** 1,883 runtime lines; the same behaviour now takes 1,344.
- **New syntax only.** Shorter, not faster: the cost of a `look` is its engine calls, above all searches that walk every panel below.

## Measured

Old and new code on the same 132 random runs, 2026-12-28: the same 30 million writes, requests and timers. Searches fell by 80%, panels walked by 65%. Checks that a panel still exists rose by 18%.

In the game, replay 121685912, launches old, new, new, old, one run of each part with nothing changed:

| Part | Old | New |
| --- | --- | --- |
| Profile page whose stats we fill in | 1.31 ms | 0.31 ms |
| Escape player list | 0.319 ms | 0.182 ms |
| Top bar ranks | 0.098 ms | 0.068 ms |
| Hover card | 0.0134 ms | 0.0080 ms |
| Missing enemies | 0.0157 ms | 0.0130 ms |

In a match these parts ran 14 times in 25 seconds, so the match itself gains no measurable FPS. The scripts were not minified, and layout work after a run is not counted.

## Doing this in another mod

1. **Record first.** Run the old code on fixed seeds. Fix `Math.random` and `Date.now`, and log every class, text, style, image, request and timer. Two runs of the old code must match before you compare anything.
2. **Build.** Closure `--language_in ECMASCRIPT_NEXT --language_out ECMASCRIPT_2020 --rewrite_polyfills=false`.
3. **Shorten.** `const` at the first value, arrow functions, `find` instead of `filter(...)[0]`, one-line guards, one `attempt(run)` instead of a `try` around each engine call.
4. **Cut engine calls.** Remember searches, use `BAscendantHasClass` instead of walking up, write only on a change, and skip work whose result is not shown.
5. **Compare.** The logs must be identical. Then play one replay with the old and the new pak. To time a part, repeat it in the game for 150 ms and divide: one run is shorter than the 1 ms clock.

## Consequences

- The build keeps the name of a game property only where the source writes it with a dot. `const {heroid} = badge` works in the tests and breaks in the pak; write `badge.heroid`.
- A remembered child is found again when it is deleted, not when it moves to another parent. Do not use `findChild` for a panel that moves.
- `setStyle` knows only our own last write. For a value Deadlock also writes (the hero rows' `position`) it skips a write that is needed. The comparison above missed this in 1.2.1: the fake panels never moved the rows, so both logs were identical. Identical logs prove only what the fakes do.
- VS Community and the identity policy, shared with `profile_stats_community/`, followed on the same day: 858 lines became 466, with the same 184,019 actions and the same answer for 400,000 random IDs. A change there needs both mods' tests and builds.

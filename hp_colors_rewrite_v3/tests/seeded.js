'use strict';
// Seeded choices for the property tests. PROP_SEED=<n> runs one seed again, PROP_SEEDS=<count> that many.
const seeds = count => process.env.PROP_SEED ? [Number(process.env.PROP_SEED)] : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, i) => i + 1);
// n => a whole number from 0 to n - 1 (xorshift).
function propRng(seed) { let s = (seed * 2654435761) >>> 0 || 1; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
// () => a number from 0 up to 1 (mulberry32), with whole numbers, choices and chances.
function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = n => Math.floor(next() * n);
  next.pick = list => list[next.int(list.length)];
  next.chance = p => next() < p;
  return next;
}
const clone = value => JSON.parse(JSON.stringify(value));

module.exports = { seeds, propRng, random, clone };

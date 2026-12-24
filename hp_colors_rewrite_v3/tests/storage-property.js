'use strict';
// Seeded inputs for the storage property files.
// A failure prints its seed; PROP_SEED=<seed> replays it, PROP_SEEDS=<n> widens the run.
const test = require('node:test');

function random(seed) { // mulberry32
  let state = Math.imul(seed, 0x9E3779B9) >>> 0;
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

module.exports = function property(name, count, run) {
  test(name, () => {
    const seeds = process.env.PROP_SEED ? [Number(process.env.PROP_SEED)]
      : Array.from({ length: Number(process.env.PROP_SEEDS) || count }, (_, index) => index);
    for (const seed of seeds) {
      try { run(random(seed), seed); }
      catch (error) { error.message = `replay with PROP_SEED=${seed}: ${error.message.slice(0, 1500)}`; throw error; }
    }
  });
};

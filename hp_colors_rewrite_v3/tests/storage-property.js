'use strict';
// Seeded inputs for the storage property files.
// A failure prints its seed; PROP_SEED=<seed> replays it, PROP_SEEDS=<n> widens the run.
const seeded = require('./seeded');
const test = require('node:test');

const random = seed => seeded.random(Math.imul(seed, 0x9E3779B9));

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

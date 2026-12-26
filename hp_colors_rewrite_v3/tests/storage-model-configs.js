'use strict';
// The bounded scenarios of the save-protocol model: who edits what, which faults may happen how often.
module.exports = {
  // Two windows change the same color: last writer wins, nothing may come back.
  shared: {
    contexts: { A: { edits: ['low', 'low'] }, B: { edits: ['low'] } },
    budget: { loseReply: 1, loseRequest: 1 },
  },
  // Two windows, a preset rename (conservative merge) against a color.
  preset: {
    contexts: { A: { edits: ['name', 'low'] }, B: { edits: ['name'] } },
    budget: { loseReply: 1 },
  },
  // Two windows that refuse each other, and the confirmed REPLACE ALL that may race the other window's next write.
  replace: {
    contexts: { A: { edits: ['name'] }, B: { edits: ['name', 'remove'] } },
    budget: { replaceAll: 2, loseReply: 1, menuReload: 1 },
  },
  // One window with every fault: it must never refuse its own work.
  single: {
    contexts: { A: { edits: ['low', 'name', 'rule'] } },
    budget: { loseReply: 2, loseRequest: 1, duplicate: 1, pageReload: 1, menuReload: 1 },
  },
  // The page does not answer at first: the save is loaded later and edits made meanwhile are kept.
  cold: {
    loaded: false,
    seed: { rule: true },
    contexts: { A: { pageDown: true, edits: ['rule', 'low'] } },
    budget: { loseReply: 1 },
  },
  // Two windows, one of which starts while the page is away.
  late: {
    contexts: { A: { pageDown: true, edits: ['low'] }, B: { edits: ['high'] } },
    budget: { loseReply: 1 },
  },
  // A newer build writes at any moment.
  newer: {
    contexts: { A: { edits: ['low', 'name'] } },
    budget: { newer: 1, loseReply: 1, menuReload: 1 },
  },
};

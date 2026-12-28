// What this mod uses beside the engine API in ../tools/gates/panorama.d.ts.
// The build's Closure externs name each type here as `{?}`.

// The test hook at the end of the runtime; the game has no `module`.
declare const module: Loose;

// What the mod remembers on a queue entry: the children it reads or writes, the label it hooked for chat,
// and the record kept for the entry.
interface ItemRefs {
  cost: Panel | null;
  name: Panel | null;
  deficit: Panel | null;
  divider: Panel | null;
  goldIcon: Panel | null;
  chatLabel: Panel | null;
  item: QueueItem | null;
  changed: boolean;
}

// One queued item: its list price (base), its price after queued components (eff) and the souls still missing (rem).
interface QueueItem {
  panel: Panel;
  refs: ItemRefs;
  name: string;
  key: string;
  costText: string;
  base: number;
  eff: number;
  rem: number;
}

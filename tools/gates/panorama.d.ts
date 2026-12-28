// What our mods use of Deadlock's Panorama, for the type gate. No build ships it. Add a call here when a mod starts using it.
// Every name exists in Deadlock's binaries. Signatures without a note match Deadlock's own scripts (build 6895);
// "unverified" ones follow Dota 2's @moddota/panorama-types and how our mods already call them.

interface Panel {
  id: string; // unverified
  paneltype: string; // unverified
  visible: boolean; // unverified
  hittest: boolean; // unverified
  hittestchildren: boolean; // unverified
  IsValid(): boolean; // unverified
  AddClass(className: string): void; // unverified
  BHasClass(className: string): boolean;
  BAscendantHasClass(className: string): boolean; // unverified
  SetHasClass(className: string, on: boolean): void; // unverified
  GetParent(): Panel | null; // unverified
  GetChild(index: number): Panel | null;
  GetChildCount(): number;
  Children(): Panel[]; // unverified
  FindChildTraverse(id: string): Panel | null; // unverified
  FindChildrenWithClassTraverse(className: string): Panel[]; // unverified
  GetAttributeString(name: string, fallback: string): string;
  SetDialogVariableInt(name: string, value: number): void;
  SetPanelEvent(event: string, handler: () => void): void; // unverified
  DeleteAsync(seconds: number): void;
  // Fields of one panel type (heroid, accountid, SetURL, SetHeroID, SetImage) and the ones a mod adds.
  [name: string]: any;
}

// A mod adds its own members by declaring this interface again in its globals.d.ts.
interface PanoramaRoot {
  GetContextPanel(): Panel;
  CreatePanel(type: string, parent: Panel | null, id: string, properties?: Record<string, unknown>): Panel;
  CreatePanelWithProperties(type: string, parent: Panel | null, id: string, properties: Record<string, unknown>): Panel; // unverified
  Schedule(seconds: number, callback: () => void): number; // unverified: the handle's type
  CancelScheduled(handle: number): void; // unverified
  RegisterEventHandler(event: string, panel: Panel | null, handler: (...args: any[]) => unknown): unknown; // unverified
  RegisterForUnhandledEvent(event: string, handler: (...args: any[]) => unknown): unknown; // unverified: the return value
  UnregisterForUnhandledEvent(event: string, handle: unknown): void; // unverified
  DispatchEvent(event: string, ...args: unknown[]): unknown; // unverified
  Localize(token: string, parent?: Panel): string; // unverified
  Msg(...args: unknown[]): void; // unverified
}
declare const $: PanoramaRoot;

// "Anything" under a name Closure also accepts: it knows neither `any` nor Panel, so a build that fails on Closure
// warnings lists them in its externs as `/** @typedef {?} */ var Panel;`, and so on.
type Loose = any;
// For the function that proves a panel is there: `/** @type {PanelGuard} */ function panelValid(panel)`. Same externs rule.
type PanelGuard = (panel: Loose) => panel is Panel;

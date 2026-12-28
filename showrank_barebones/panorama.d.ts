// What the runtime uses of Deadlock's Panorama. Tool input only: the build does not ship it.
// Every name exists in Deadlock's binaries. Signatures without a note match Deadlock's own scripts (build 6895);
// "unverified" ones follow Dota 2's @moddota/panorama-types and how this mod already calls them.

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
  // Fields of one panel type (heroid, accountid, SetURL, SetHeroID, SetImage) and the ones this mod adds.
  [name: string]: any;
}

declare const $: {
  GetContextPanel(): Panel;
  CreatePanel(type: string, parent: Panel | null, id: string, properties?: Record<string, unknown>): Panel;
  CreatePanelWithProperties(type: string, parent: Panel | null, id: string, properties: Record<string, unknown>): Panel; // unverified
  Schedule(seconds: number, callback: () => void): number; // unverified: the handle's type
  CancelScheduled(handle: number): void; // unverified
  RegisterEventHandler(event: string, panel: Panel | null, handler: (...args: any[]) => unknown): unknown; // unverified
  RegisterForUnhandledEvent(event: string, handler: (...args: any[]) => unknown): unknown; // unverified: the return value
  DispatchEvent(event: string, ...args: unknown[]): unknown; // unverified
  Localize(token: string, parent?: Panel): string; // unverified
  // Set by this mod for the Escape menu's layout.
  ShowRankBarebonesEscapeOpen?: () => void;
};

// The build pastes scripts/viewed-profile-identity-policy.js in front of the runtime.
declare const viewedProfileIdentityPolicy: {
  canonicalAccount(value: string): string;
  resolve(primary: {value: unknown, format?: string}, corroborators: {value: unknown, format?: string}[]): {state: string, account: string};
};

// panorama/scripts/showrank_barebones.js declares it; the no-missing edition leaves it null.
declare const missing: ((topbar: Panel) => {cardAdded: (card: Panel) => void, reset: () => void}) | null;

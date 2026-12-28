// What the build and the entry script put beside runtime/*.js. The engine itself: ../tools/gates/panorama.d.ts

interface PanoramaRoot {
  // Set by this mod for the Escape menu's layout.
  ShowRankBarebonesEscapeOpen?: () => void;
}

// The build pastes scripts/viewed-profile-identity-policy.js in front of the runtime.
declare const viewedProfileIdentityPolicy: {
  canonicalAccount(value: string): string;
  resolve(primary: {value: unknown, format?: string}, corroborators: {value: unknown, format?: string}[]): {state: string, account: string};
};

// panorama/scripts/showrank_barebones.js declares it; the no-missing edition leaves it null.
declare const missing: ((topbar: Panel) => {cardAdded: (card: Panel) => void, reset: () => void}) | null;

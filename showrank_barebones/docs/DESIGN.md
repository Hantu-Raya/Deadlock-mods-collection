# Design reference

What ShowRank Barebones looks like today, measured from its stylesheets, and the stock Deadlock values to compare it with. The principles are in [TASTE.md](TASTE.md). Terms are in [GLOSSARY.md](../GLOSSARY.md).

## Where styles live

| File | Styles |
| --- | --- |
| `panorama/styles/showrank_barebones_topbar.css` | Everything this module owns, on every surface. The name is historical. |
| `../../profile_stats_community/panorama/styles/profile_stats_community.css` | VS Community. The build inserts it at the `PROFILE_STATS_COMMUNITY_STYLES` placeholder. |
| `deadlock-stats-bridge` repository | Everything drawn inside Rank History and the playstyle radar. |

A colour change on the profile page can need an edit in all three places. Two of them reach beyond this mod:

- The VS Community stylesheet also ships in Profile Stats Community and in both Topbar Rank Barebones builds.
- The bridge pages are live. A deployed change reaches players on already released versions at once.

## Surfaces

| Surface | Parts | Size in px |
| --- | --- | --- |
| Profile card | Rank badge | 88 x 66; 68 x 51 in tooltips and the player context menu |
| Top bar player | Rank badge | 48 x 31 box, 62 from the top; Deadlock's badge is drawn at 18.75% |
| Top bar player | Missing indicator | Label 16 high, 11 px type |
| Top bar player | Rank spinner | 32 x 32, in the badge's place |
| Top bar | Team averages | 92 x 60 each, in a 300 x 60 layer, 162 from the top |
| Top bar | Missing toast | 205 from the top, 226 with the scoreboard open, 34 x 34 hero icons, 21 px title |
| Escape player row | Rank badge | 72 x 47 |
| Escape player row | Party stack | 22 x 22 icons, each overlapping the last by 9 |
| Profile page | Rank badge | 88 x 66 in a 90 x 70 host |
| Profile page | Rank History | Full width x 158, or 166 when it replaces failed match history |
| Profile page | Playstyle radar | 400 x 260 |
| Profile page | Credit | 16 px type, bottom right |
| Profile page | Top bar switch | ON / OFF buttons, 60 from the bottom, above the credit |
| Hover card | Stats row | 50 high, 48 x 48 gray hero image, 12 px titles, 16 px values |
| Scoreboard | Player name link | White and underlined on hover |

## Colours today

| Use | Value |
| --- | --- |
| Text in VS Community, Rank History, the match blocks and the credit | `offWhite`, dimmed with alpha |
| Selected or main button | `offWhite` fill |
| Quiet button, and its hover | `offWhite&0d`, `offWhite&22` |
| VS Community stat, best to worst | `#69E799`, `#A8FFC9`, `offWhite`, `#EC9719`, `#EE5945` |
| Match loading bar | `#69E799` on `offWhite&18` |
| Missing indicator | `#f0e5cf` on `#11100ff2` |
| Portrait darkening | `#00000090` |
| Party stacks, in order | `#f2c94c`, `#56ccf2`, `#eb5757`, `#6fcf97`, `#bb6bd9`, `#f2994a` |

The match blocks copy the stock win and loss colours.

## Stock values to match

These values come from the Observer HUD design study of the stock stylesheets.

| Use | Stock value | Stock token |
| --- | --- | --- |
| Text | `#FFEFD7`, dimmed with alpha | `offWhite` |
| Panel ground | `#10130D` | `offBlack` |
| Positive | `#69E799` | `deadlockGreen` |
| Enemy or danger | `#FF410D` | `colorEnemy` |
| Highlight, sparingly | `#FFED79` | `colorGold` |
| Labels | VALVEPulp | `block` |
| Titles and numbers | VALVEOracle | `oracle` |
| Common type sizes | 16, 18, 14 px | none |

A stock token works only in a layout that includes `citadel_base_styles`. All six layouts that include the module stylesheet also include `citadel_base_styles`. The module stylesheet uses `offWhite`, `offBlack` and `shardColor`.

## Known gaps

Version 1.1.0 moved the profile page to one warm text colour, one green and larger type. These remain:

1. **Repeated literals.** The module stylesheet has no `@define` tokens, so each colour change is a search and replace.
2. **One stylesheet for every surface.** `showrank_barebones_topbar.css` also styles the profile page, Escape and the scoreboard.

## Constraints

- Panorama uses Source 2 CSS, not web CSS. Test a property in game before you depend on it.
- Overlays on stock panels keep `hittest="false"`.
- The charts draw on pure black and use `-s2-mix-blend-mode: screen`. See [ADR 0002](adr/0002-charts-use-screen-blending.md).
- Missing lane styles go in a cut region.

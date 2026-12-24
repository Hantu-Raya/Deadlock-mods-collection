# Visual values

Sources: `panorama/styles/showrank_barebones_topbar.css`, `profile_stats_community.css` (VS Community), the bridge pages (charts). Principles: [TASTE.md](TASTE.md).

## Surfaces

In px.

| Surface | Values |
| --- | --- |
| Profile card badge | 88 x 66; 68 x 51 in tooltip and player menu |
| Top bar badge | 48 x 31, 62 from top; game badge at 18.75% |
| Rank spinner | 32 x 32 |
| Team averages | 92 x 60 each, in 300 x 60, 162 from top |
| Missing label | 16 high, 11 type |
| Missing toast | 205 from top (226 with scoreboard), 21 title, 34 x 34 icons |
| Escape badge | 72 x 47 |
| Party icons | 22 x 22, overlap 9 |
| Profile badge | 88 x 66 in 90 x 70 |
| Rank History | full width x 158 |
| Match blocks | 136 high; large 275 wide, small 60 |
| Playstyle radar | 400 x 260 |
| VS Community | names 16, values 18, group titles 18, smallest 12 |
| Credit | 16 type, bottom right |
| Top bar switch | 60 from bottom |
| Hover stats row | 50 high; gray 48 x 48 hero; titles 12, values 16 |
| Hover stats husk | hero 40 x 40; values 12 high, 40 wide (hero name 84); shine 160 wide, crosses in 1.4 s |
| Scoreboard and top bar name hover | white, underlined |

## Colours

| Use | Value |
| --- | --- |
| Profile page text | `offWhite`, dimmed with alpha |
| Selected button | `offWhite&22` fill, `offWhite` label |
| Donate and Retry, then hover | `offWhite&0d`, `offWhite&22` |
| VS Community grades, best to worst | `#69E799`, `#A8FFC9`, `offWhite`, `#EC9719`, `#EE5945` |
| Match loading bar | `#69E799` on `offWhite&18` |
| Hover stats husk, shine | `offWhite&18`, `offWhite&38` |
| Match win, loss: stripe | `rgb(80,194,80)`, `rgb(96,41,41)` |
| Match win, loss: text | `rgb(97,231,97)`, `rgb(200,84,84)` |
| Missing label | `#f0e5cf` on `#11100ff2` |
| Missing portrait wash | `#00000090` |
| Party groups, in order | `#f2c94c`, `#56ccf2`, `#eb5757`, `#6fcf97`, `#bb6bd9`, `#f2994a` |
| Charts | black ground, `-s2-mix-blend-mode: screen` |

## Stock tokens

Need `citadel_base_styles` in the layout: `offWhite` `#FFEFD7`, `offBlack` `#10130D`, `deadlockGreen` `#69E799`, `colorEnemy` `#FF410D`, `colorGold` `#FFED79`, `shardColor` `#99FFD6`, `block` VALVEPulp (labels), `oracle` VALVEOracle (titles, numbers).

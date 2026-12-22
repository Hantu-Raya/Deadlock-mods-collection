# Visual principles

Use these principles to judge a visual change. Current values are in [DESIGN.md](DESIGN.md).

## Confirmed for this mod

These come from the maintainer's in-game feedback or from existing behaviour that the runtime keeps on purpose.

- **No dark card behind the charts.** The maintainer rejected a dark shade behind the Rank History plot. Get contrast from line and text colours.
- **Controls sit near the last click.** The `Group by` buttons are on the left, beside the Rank History tab.
- **Never look broken.** Anything that loads shows movement at once, says what it is doing, and offers Retry when it fails.
- **Hide what is not certain.** An ambiguous rank stays hidden. The top bar shows no status text. A small spinner stands in for a rank badge for at most 10 seconds while the account is looked up, then at most 5 more while its image downloads.
- **Fill a stock gap with the stock look.** When Deadlock cannot show match history, ours copies its match blocks.
- **Stock stays the default.** Opening a profile shows the stock match history. ShowRank opens its own view only when the stock view has nothing to show.

## Decided for the style refresh

The maintainer agreed these on 2026-12-22. The refresh covers the profile page only: VS Community, Rank History, the playstyle radar and the credit. They are built and wait for the maintainer's in-game approval.

- **Quiet, not painted.** Use the guide's stock colours, solid panels and few lines. Do not use its tilted orange tags or torn edges here.
- **All text is stock cream.** Dim it with alpha. Use no pure white and no cool grey, inside the charts too. Tier names keep their rank colours.
- **Green means the player's data or a good result.** Use the stock `#69E799`. A selected button uses a cream fill, not green.
- **Colour gives feedback on every judged stat.** Five steps around the median: `#69E799` (top 25%), `#A8FFC9` (55 and up), cream, `#EC9719` (45 and down), `#EE5945` (bottom 25%). A bar joins the median to the mark, so length says how far and colour says how good. The maintainer asked for this after seeing a version that coloured only the top and bottom quarter.
- **Spacing separates groups.** VS Community has no thin borders or dividers.
- **No text below 12 px.** Stat names and values are about 15 to 16 px. Check the fit at 16:9 and 16:10.
- **Higher / lower stats are never coloured.** More damage taken is not good or bad.
- **Say something only when there is something to say.** The status line shows loading, old data or an error, not success. Dates are readable, not raw timestamps.
- **One button style.** Every choice between a few values looks the same. Donate is a normal button with no gold border.
- **One look for every mod that ships VS Community.** Do not fork the shared stylesheet.

## Lessons from stat sites

Measured on 2026-12-22 with the `extract-taste` measuring tool. The brief from the maintainer: minimal and informative, with no clutter and no confusing buttons.

**Dotabuff, homepage tables.** Take these:

- Two text levels do nearly all the work: `#9ca3ab` for most text and `#d9d9d9` for table values. Here that means dimmed cream and full cream.
- Rows separate with a 2% to 4% fill, not lines.
- Each table answers one question, named in its heading: "Hero win rates, this week".
- Direction gets a small mark beside a neutral number. The number itself is not coloured.

**StatLocker, player page.** Take these:

- A small grey label with a larger bold value is easy to scan.
- Its accent is the stock green, `#69E799`, so matching it costs nothing.

Avoid these StatLocker habits:

- Several scores on one row (PP, HPP and MMR) with no explanation beside them.
- Event banners, NEW tags, glows and inset shadows that compete with the stats.
- Label text at `#707070` on near-black, which is hard to read.

Dotabuff's player page was behind a bot check, so it was not measured.

**Rank Mod, a competing mod.** The maintainer shared it as an example to learn from while we keep the base game's look. Take the coloured feedback and the small bars. A number on each radar axis was tried and removed: the shape already says it. Leave the redesigned page with its own tabs, the mixed button styles and the cheat probability.

## Base principles

The maintainer chose the Observer HUD taste guide as the base for this mod's look (2026-12-22). When one of these conflicts with a principle above, the one above wins.

- **Look like the base game.** Use stock colours, type and art. A panel should not read as a web page.
- **One line per shape.** Do not add a second frame, a stray rim or a border nobody asked for.
- **Text never shrinks and is never covered.** Give the neighbour less room instead.
- **Nothing looks clickable but dead.** Grey out a control that does nothing, and say why beside it.
- **Few, plain words.** Labels carry no jargon.
- **One control per kind of choice.** Picking one of a few values looks the same on every panel.

## Check a visual change

Compare before and after screenshots from the running game. Zoom to 4x on borders and small icons. Cover every surface in the [surface table](DESIGN.md#surfaces) that the change touches.

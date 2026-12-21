# Taste

What the owner asked for on the post-game board, collected 2026-12-10. The general visual principles are the hackathon repository's `docs/guide/TASTE.md` (`D:/deadlock-night-shift-hackathon-init`): this mod follows them, and the notes below are only what the user added for this board. How they became rules: [DESIGN.md](DESIGN.md).

## User taste (collected 2026-12-10)

- Minimal: one number per place at a time. When the hover chip shows a value, the end tag steps aside; nothing repeats what is already on screen (the `+40K` scale labels went once the axis showed the scale).
- Numbers in K (`20K`, `+34.0K`, `PEAK +11.7K`), not full numbers with commas ("in k like 20k for more minimalism").
- Look like the stock game: axis and time labels in the stock Graphs screen's plain style (Radiance, light grey `#CCCCCC`, no bold), not a new style of our own.
- No dead space: the plot uses its whole background, and labels that would eat into it (end tag, axis) sit outside it.
- Keep stock controls out of the way, not removed: the footer arrows and REPLAY button hide and pop in like a toast on hover, with a 5 s intro so people know where they are.

## Working with the user

- The user gives short requests and screenshots with circles; read the picture for the exact element, and ask only when two readings lead to different work.

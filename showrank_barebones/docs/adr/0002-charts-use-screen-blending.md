# Charts use screen blending on pure black

Rank History and the playstyle radar are bridge pages in a browser panel. The pages draw on pure black and the panel uses `-s2-mix-blend-mode: screen`, so black drops out and the chart sits directly on the game's backdrop.

## Considered options

- **HTML transparency.** It is unverified in Panorama.
- **A dark card behind the plot.** The maintainer rejected it.

## Consequences

Screen blending can only brighten. Chart contrast must come from line and text colours, and a page cannot draw a shadow or a dark area.

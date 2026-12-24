"""The disc of MATCH REPLAY's see-through holes: white, its alpha the hole (pg_replay.js writeHoles paints it into the
holes' map, scripts/shader/buildings.hlsl reads that map back).

Output: panorama/images/detailed_postgame/replay/rp_hole.png, and rp_blank.png beside it: all zero, which the building
shader draws as nothing (buildHoles' refresh panel).

The map's red is 1 - alpha, blended in linear light and read back as sRGB. The shader needs that sRGB value to rise as
(r / radius) ^ POWER: only a few rows of the map cross a hole, and a value that climbs all the way from the centre is a
round contour between them, where a flat middle with a thin rim is steps. A lower POWER is a softer rim and a smaller
hole in the walls just over the hero.
Usage: py detailed_postgame/scripts/gen-replay-hole.py
"""
import os

import numpy as np
from PIL import Image

SIZE, POWER = 128, 3
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "panorama", "images", "detailed_postgame", "replay", "rp_hole.png")


def main():
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5 - SIZE / 2
    red = np.minimum(np.hypot(x, y) / (SIZE / 2), 1) ** POWER
    linear = np.where(red <= 0.04045, red / 12.92, ((red + 0.055) / 1.055) ** 2.4)
    img = np.full((SIZE, SIZE, 4), 255, np.uint8)
    img[..., 3] = np.round(255 * (1 - linear))
    Image.fromarray(img, "RGBA").save(OUT, optimize=True)
    Image.fromarray(np.zeros((4, 4, 4), np.uint8), "RGBA").save(OUT.replace("rp_hole", "rp_blank"))
    print(f"{SIZE} px, power {POWER} -> {OUT}")


if __name__ == "__main__":
    main()

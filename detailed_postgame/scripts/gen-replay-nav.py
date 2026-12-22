"""Generate the MATCH REPLAY nav button's icon: panorama/images/detailed_postgame/replay/rp_nav.png and .vtex, a replay
arrow round a play triangle.

Usage: py detailed_postgame/scripts/gen-replay-nav.py
"""
import os

import numpy as np
from PIL import Image, ImageDraw

MODULE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(MODULE, "panorama", "images", "detailed_postgame", "replay")

VTEX = """<!-- dmx encoding keyvalues2_noids 1 format vtex 1 -->
"CDmeVtex"
{
    "m_inputTextureArray" "element_array"
    [
        "CDmeInputTexture"
        {
            "m_name" "string" "InputTexture0"
            "m_fileName" "string" "panorama/images/detailed_postgame/replay/@NAME@.png"
            "m_colorSpace" "string" "srgb"
            "m_typeString" "string" "2D"
            "m_bPassThroughToCompiledVtex" "bool" "1"
            "m_imageProcessorArray" "element_array"
            [
                "CDmeImageProcessor"
                {
                    "m_algorithm" "string" "None"
                    "m_stringArg" "string" ""
                    "m_vFloat4Arg" "vector4" "0 0 0 0"
                }
            ]
        }
    ]
    "m_outputTypeString" "string" "2D"
    "m_outputFormat" "string" "BGRA8888"
    "m_outputClearColor" "vector4" "0 0 0 0"
    "m_nOutputMinDimension" "int" "0"
    "m_nOutputMaxDimension" "int" "0"
    "m_textureOutputChannelArray" "element_array"
    [
        "CDmeTextureOutputChannel"
        {
            "m_inputTextureArray" "string_array" [ "InputTexture0" ]
            "m_srcChannels" "string" "rgba"
            "m_dstChannels" "string" "rgba"
            "m_mipAlgorithm" "CDmeImageProcessor"
            {
                "m_algorithm" "string" "None"
                "m_stringArg" "string" ""
                "m_vFloat4Arg" "vector4" "0 0 0 0"
            }
            "m_outputColorSpace" "string" "srgb"
        }
    ]
    "m_vClamp" "vector3" "0 0 0"
    "m_bNoLod" "bool" "1"
}
"""


def nav_icon():
    s = 512
    img = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(img)
    c, r, w = s / 2, s * 0.36, s * 0.085
    # a ring open at the top left, its arrowhead pointing back (counter-clockwise: "replay")
    d.arc([c - r, c - r, c + r, c + r], start=-60, end=200, fill=255, width=int(w))
    a = np.radians(200)
    tip = (c + r * np.cos(a), c + r * np.sin(a))
    head = s * 0.16
    d.polygon([(tip[0] - head * 0.9, tip[1] + head * 0.15), (tip[0] + head * 0.75, tip[1] + head * 0.55),
               (tip[0] + head * 0.25, tip[1] - head * 0.95)], fill=255)
    t = s * 0.16
    d.polygon([(c - t * 0.55, c - t), (c - t * 0.55, c + t), (c + t * 0.95, c)], fill=255)
    return np.array(img.resize((128, 128), Image.LANCZOS), np.float32) / 255


def main():
    os.makedirs(OUT, exist_ok=True)
    # the icon keeps its full 128 x 128 box (the nav item sizes it), so it is saved uncropped
    icon = nav_icon()
    Image.fromarray((np.dstack([np.ones((128, 128, 3)), icon]) * 255).round().astype(np.uint8), "RGBA").save(
        os.path.join(OUT, "rp_nav.png"), optimize=True)
    with open(os.path.join(OUT, "rp_nav.vtex"), "w", encoding="utf-8", newline="\r\n") as fh:
        fh.write(VTEX.replace("@NAME@", "rp_nav"))


if __name__ == "__main__":
    main()

// MATCH REPLAY buildings, SHADER mode (pak11, gen-replay-shader.py): runs in place of Panorama's
// `-s2-mix-blend-mode: hue` pixel shader for each layer panel of the replay's 3D map (pg_replay.js volPanel): a bare
// Image of rp_vol_t (gen-replay-volume.py), dl_midtown's collision mesh as world-height layers, alpha bit k of texture t
// = layer 7 t + k (k 0..7: each texture also holds the next one's first layer, the layer above the top of its own).
// The panel lies at its layer's TOP in true perspective.
//
// A bare transformed Image is drawn straight to the screen (live 2026-12-20: a transformed Panel with children is first
// rasterised into its own render target at its layout size, panorama_rt_panel, and then stretched: the blur when zoomed),
// so this runs once per screen pixel and its uv slopes are the screen's. From them it rebuilds the view ray under the
// pixel and ray-marches the layer's slab top to bottom, one sample per texel and the last one on its bottom: the first
// solid sample is what the eye sees of this layer there. Panels are painted bottom to top, so a higher layer's hit
// covers a lower one's (the ray meets the higher slab first). Walls come out solid from any tilt; nothing is drawn as
// copies.
//   - solid = the 2 x 2 texels' bilinear weight of the layer's bit over 0.5 (smooth outlines between texels);
//   - sample 0 solid: the layer's top. A roof where the layer above (its bilinear weight, the same outline that layer
//     draws its wall from) does not stand on it: the layer's colour (wash g, street .. top); else, and at any later
//     sample, wall: that colour x W0 (look B: dark flat walls, light roofs);
//   - NPR highlight (look B's light lines, EDGE added): on a roof, within RIM screen px of where it drops off or of
//     where the layer above rises from it (the foot of a wall: the street and the wall in front of it read apart). The
//     distance comes from the 2 x 2 texels' own slope (screen derivatives of the hit mix neighbours that hit other
//     samples or layers: dashed, doubled lines, live 2026-12-20), x screen px per texel x sin(tilt): none top-down,
//     none while a texel is under a pixel, full from about zoom 4;
//   - a hit is opaque, a miss is discarded (an edge blend from the hit's weight dimmed every sample step on the walls:
//     dark scanlines, live 2026-12-20);
//   - colour x the teams' tint along the map's north-south axis (TINTM: sapphire north, amber south).
// Panorama decodes a texture's RGB as sRGB but not its alpha, so alpha holds the bits (exact bytes, one GatherAlpha).
// v1 = wash-color x opacity (linear; opacity 1): wash g = the layer's colour, 0 the street .. 1 the top;
// wash b = (bit + 0.5) / 8, the layer's bit in this texture's alpha.
// Budget: the stock hue variant is 2,272 bytes and every replaced variant keeps its size (a PRIV pad needs 12 more
// bytes, so up to 2,260 or exactly 2,272: this one is exactly 2,272); the loop's carried values start from registers,
// not literals, to fit.
Texture2D t0 : register(t0); SamplerState s0 : register(s0);

float4 main(float4 v0 : TEXCOORD0, float4 v1 : TEXCOORD1) : SV_Target0
{
    float2 uv = v0.xy;
    uint L = (uint)(v1.b * 8);
    // down the slab the ray goes away from the eye: along -ddy(uv) (the screen's up, on the map; the camera has no
    // roll), tan(incidence) from the foreshortening |ddy| / |ddx| = 1 / cos. In perspective the ratio is cos(off-axis
    // angle) / cos(incidence): below the screen's centre with the camera nearly top-down it falls under 1, and the root
    // of a negative number (NaN) missed every layer there, the lower screen black (user 2026-12-20: "when looking at a
    // certain angle down there doesn't render"; live at tilt 1.6, zoom 2). abs gives a small march there instead, about
    // the true one, on the other side of the drop (abs is a source modifier but costs an operand token: the SPP scale
    // moved into the root to pay for it, the code stays under its 2272 B slot).
    float2 dx = ddx(uv), dy = ddy(uv);
    float b2 = dot(dy, dy);
    // texels across the slab = tan(incidence) x SPP; the last sample lands on its bottom (ceil(n) let 2 x 2 quads
    // overshoot by different amounts, every other pixel covered, live 2026-12-20). No cap: pg_replay.js PITCH_MAX 76
    // keeps n under 44 at the centre of the view (tan(76) x SPP)
    float n = sqrt(abs(b2 / dot(dx, dx) * (SPP * SPP) - SPP * SPP));
    float rb = rsqrt(b2);
    float2 st = dy * -rb, g0 = uv * TEX - 0.5, f = dx;      // one texel per sample, in texels
    float c = 0, i = -1;
    uint4 q = L;                                            // (any start value: the loop runs at least once)
    float4 w = dx.xyxy, o = dy.xyxy;
    [loop] while (c <= 0.5 && i < n) {
        i = min(i + 1, n);
        // the sample's 2 x 2 texels, gathered at their centre (at the sample itself the hardware's fixed-point texel
        // select disagreed with floor near texel edges: lines along the texel grid, live 2026-12-20), and its weights;
        // Gather order (0,1) (1,1) (1,0) (0,0)
        float2 g = g0 + st * i, b = floor(g);
        f = g - b;
        q = (uint4)(t0.GatherAlpha(s0, b * (1 / TEX) + (1 / TEX)) * 255.5) >> L;   // x 255.5: the byte + under 0.5
        w = float4(1 - f.x, f.x, f.x, 1 - f.x) * float4(f.y, f.y, 1 - f.y, 1 - f.y);
        o = q & 1;
        c = dot(o, w);
    }
    if (c <= 0.5) discard;                                  // a miss: the layers below show
    // the roof region: this layer's bit where the layer above's is not (the same outline that layer draws its wall from).
    // Sample 0 in it is a roof, any other hit a wall; c - 0.5 > i says both at once (i is 0 or at least the sample
    // step). Its edge is where the roof drops off (the top of this layer's wall) or where the layer above rises (the
    // foot of that layer's wall: user 2026-12-21, "the glow at the wedge"), so one slope draws both lines.
    o -= o * ((q >> 1) & 1);
    c = dot(o, w) - 0.5;
    bool roof = i < c;
    // the weight's slope in texels from the 2 x 2 texels; texels inside the region's edge = c / |slope|, x px per texel
    float4 e = o.yzxy - o.xwwz;
    float2 gr = e.yz + (e.xw - e.yz) * f.yx;
    // (negated, the sign in the constant: RIM + nd spares the neg modifier's operand token, 4 B of the slot)
    float nd = c * rsqrt(dot(gr, gr)) * rb * (-1 / TEX);    // (flat: rsqrt(0) = inf, no line; saturate(NaN) = 0)
    // the layer's colour, the teams' tint (the Archmother's sapphire in the north, v 0, the Hidden King's amber in the
    // south, v 1; user 2026-12-20: "the gradient color of the 3d map of the arch mother and the hidden king"), x W0 on
    // a wall; the rim adds EDGE
    float3 col = lerp(STREET, ROOF_HI, v1.g) * (uv.y * TINTM + TINTM0) * (roof ? 1 : W0);
    col += EDGE * (roof * saturate(RIM + nd) * saturate(n * rb * (EK / (TEX * SPP)) - EK0));
    return float4(col, 1);
}

// MATCH REPLAY buildings, SHADER mode (pak11, gen-replay-shader.py): runs in place of Panorama's
// `-s2-mix-blend-mode: hue` pixel shader for each layer panel of the replay's 3D map (pg_replay.js volPanel): a bare
// Image of rp_vol_L (gen-replay-volume.py, "Packing"), one of dl_midtown's collision mesh's world-height layers:
//   red    the layer's coverage, a distance to its outline: 0.5 on it, over inside, +- COV_S texels over 0 .. 1;
//   green  its value: V_VIRTUAL (just under VBASE) nothing, at a ramp's foot; VBASE + VSPAN h solid up to h of the
//          layer's height; climbing to 1 where the layer above stands on it (VTOP .. VCOV in the half texel before
//          that wall's foot). No outline in it: a top's value is spread past the outline;
//   blue   the light on its tops (0.5 flat ground), the walls' tone under the layer above.
// The panel lies at its layer's TOP in true perspective.
//
// A bare transformed Image is drawn straight to the screen (live 2026-12-20: a transformed Panel with children is first
// rasterised into its own render target at its layout size, panorama_rt_panel, and then stretched: the blur when zoomed),
// so this runs once per screen pixel and its uv slopes are the screen's. From them it rebuilds the view ray under the
// pixel and ray-marches the layer's slab top to bottom, the last sample on its bottom: the first solid sample is what
// the eye sees of this layer there. Panels are painted bottom to top, so a higher layer's hit covers a lower one's (the
// ray meets the higher slab first). Walls come out solid from any tilt; nothing is drawn as copies.
//   - a sample at depth d into the slab (0 its top, 1 its bottom) is solid when it is inside the outline (coverage
//     0.5) and the value reaches VTOP - VSPAN d (VTOP = VBASE + VSPAN). Both are sampled bilinearly: a distance is
//     exact between texels on a straight edge at any angle, so an outline is a line, and a ramp is a slope. (To
//     2026-12-21 one value was both: a roof's edge was the contour of a blend from its height down to 0,
//     square-cornered at the roof's level, one hair per texel jog under every diagonal or round rim: the comb.);
//   - outside the outline the step is the distance to it (x 0.9: sphere tracing, Hart 1996), so the march lands on
//     the outline instead of stepping over its corners, and takes about half the samples of fixed steps; inside,
//     HS of a texel down to the surface;
//   - a hit whose previous sample was outside the outline came in through the side: a wall, the walls' tone W0 (look
//     B: dark walls, light roofs). Otherwise it came down onto a surface: a roof, lit by the map's hillshade (blue;
//     gen-replay-volume.py shade_value: the mesh's own face normals under a light fixed in the north-west), unless
//     the value climbs steeply there, by over J0 .. J1 from the previous sample (HS back) to half a texel ahead: a
//     face inside the outline (a setback under the layer above, a kerb), the walls' tone again. Ahead, because the
//     foot of a face is flat behind it (measured a texel back alone, the lower half of every face was lit: a smeared
//     gradient, max tilt 2026-12-21); the top of a face ends under the wall above, over VCOV. The walls' tone fades
//     in with the tilt (WK: full from about 14 degrees): top-down, a wall is the sliver the perspective shows of it
//     away from the screen's centre, a dark line round every building in 2D, and a face is not a wall to see;
//   - NPR highlight (look B's light lines, EDGE added): on a roof in the band VTOP .. VCOV, the half texel before the
//     foot of the wall above (user 2026-12-21, "the glow at the wedge"), where the value rises along the ray (x EJ:
//     the wall is ahead; a wall's foot seen edge-on would be a bright line up the screen), x tan(tilt) x the zoom
//     (EK x screen px a texel): none top-down, faint while a texel is under a pixel;
//   - a solid the HEIGHT cut goes through (over VCOV) is the walls' tone at a tilt and dark by its light top-down
//     (the light falls to the walls' tone half a texel under the wall above); a hit is opaque, a miss is discarded;
//   - colour: by the true height through every layer, the street's colour at the street (layer 11 at half its height)
//     and darker under it, so a ramp shades down into an underpass, x the teams' tint along the map's north-south
//     axis (TINTM: sapphire north, amber south). SA, SC (gen-replay-shader.py) are that ramp of colours per layer,
//     per value and at 0.
// v1 = wash-color x opacity (linear; opacity 1): one channel holds (layer + 1) / LAYERS, the others 0 (pg_replay.js
// volWash), so their sum x LAYERS is layer + 1 (rounded: the wash is 8 bits of sRGB).
// Budget: the stock hue variant is 2,272 bytes and every replaced variant keeps its size (a PRIV pad needs 12 more
// bytes, so up to 2,260 or exactly 2,272, which it is now).
// __spirv__ is the Vulkan build (DXC): the slots of the stock Vulkan variant, and guards for what only D3D defines.
#ifdef __spirv__
#define SLOT(n) [[vk::binding(n, 1)]]
#else
#define SLOT(n)
#endif
SLOT(30) Texture2D t0 : register(t0); SLOT(14) SamplerState s0 : register(s0);
SLOT(35) Texture2D t5 : register(t5);   // what is painted behind the panel (at v0.zw)

float4 main(float4 v0 : TEXCOORD0, float4 v1 : TEXCOORD1, float4 pos : SV_Position) : SV_Target0
{
    float2 uv = v0.xy;
#ifdef __spirv__
    float2 dx = ddx(uv), dy = ddy(uv);   // before the first discard: OpKill leaves later derivatives undefined
#endif
    // see-through holes: a small map of them (pg_replay.js writeHoles), the whole view squeezed into the top right
    // corner, is painted before the city and read back here (t5 is what is painted so far): red 0 inside a hole, 1
    // outside, green the lowest layer it opens, 1 outside. A layer goes where its number passes green + red x noise, so
    // it fades in from its own contour. The sampler blends the map's rows (one is 23 pixels of the view; read one by
    // one they were blocks, user 2026-12-24). The map is v1.g * 8 rows higher than the view, so the strip's own pixels
    // read a row under 0: always a hole, whatever t5 holds. (A painted guard did that before: one wrong read let the
    // city into the strip, every later layer read the city there, and speckles and old holes stayed, live 2026-12-22.)
    // The pixel comes from SV_Position: v0.zw drifts by up to 80 px across a tilted panel (live 2026-12-22)
    float2 size;
    t5.GetDimensions(size.x, size.y);
    float2 c = pos.xy * float2(HMX, HMY);
    c.y += v1.g * -8.0;
    float2 at = c / size;
    at.x += HMO;                                            // the map lies at the right end (pg_replay.js HOLE_X)
    float2 hm = t5.SampleLevel(s0, at, 0).rg;
    if (min(frac(dot(pos.xy, float2(0.7548, 0.5698))) * hm.r + hm.g, c.y) < v1.r) discard;
    // down the slab the ray goes away from the eye: along -ddy(uv) (the screen's up, on the map; the camera has no
    // roll), tan(incidence) from the foreshortening |ddy| / |ddx| = 1 / cos. In perspective the ratio is cos(off-axis
    // angle) / cos(incidence): below the screen's centre with the camera nearly top-down it falls under 1, and the root
    // of a negative number (NaN) missed every layer there (user 2026-12-20: "when looking at a certain angle down there
    // doesn't render"; live at tilt 1.6, zoom 2). abs gives a small march there instead, about the true one.
#ifndef __spirv__
    float2 dx = ddx(uv), dy = ddy(uv);
#endif
    float b2 = dot(dy, dy);
    // texels across the slab = tan(incidence) x SPP; the last sample lands on its bottom. No cap: pg_replay.js
    // PITCH_MAX 76 keeps n under 33 at the centre of the view (tan(76) x SPP)
    // n, i and the steps are in uv (texels / TEX): a multiplication less
    float n = sqrt(abs(b2 / dot(dx, dx) * (SPP * SPP / TEX / TEX) - SPP * SPP / TEX / TEX));
#ifdef __spirv__
    n = min(n, 1024 / TEX);                                 // an infinite n (dx 0) would never leave the loop
#endif
    float rb = rsqrt(b2);
    float2 st = dy * -rb;                                   // along the ray
    float k = VSPAN / n;                                    // the threshold's fall
    float i = 0;
    float3 s = t0.SampleLevel(s0, uv, 0).rgb;
    float2 q = s.rg;                                        // the previous sample's coverage and value
    // the threshold at sample i is VTOP - k i, VBASE on the bottom (i = n). Top-down (n 0) the loop does not run
    [loop] while (i < n && (s.r < 0.5 || s.g < VTOP - k * i)) {
        q = s.rg;
        i = min(i + max(s.r * (-SD2 / TEX) + 0.5 * SD2 / TEX, HS / TEX), n);
        s = t0.SampleLevel(s0, uv + st * i, 0).rgb;
    }
    // a miss: the layers below show
    if (min(s.r, s.g) < VBASE) discard;                     // VBASE is the outline's 0.5 too
        float j = t0.SampleLevel(s0, uv + st * (i + 0.5 / TEX), 0).g - q.g;
        // 0 a roof, 1 a wall, a face or a cut solid; all 0 top-down
        float w = saturate(min(s.g < VCOV && q.r >= 0.5 ? 1 - JB + j * JA : 1, n * (WK * TEX)));
        float3 col = ((s.g / (LAYERS * VSPAN) + v1.r) * (LAYERS * SA) + SC) * (uv.y * TINTM + TINTM0) * lerp(s.b, 0.5 * W0, w);
    return float4(col, 1);
}

// MATCH REPLAY buildings, SHADER mode (pak11, gen-replay-shader.py): runs in place of Panorama's
// `-s2-mix-blend-mode: hue` pixel shader for each layer panel of the replay's 3D map (pg_replay.js volPanel): a bare
// Image of rp_vol_t (gen-replay-volume.py), dl_midtown's collision mesh as world-height layers, layer 2 t + c in
// colour channel c (red, green) of texture t, the light on their roofs in blue. A layer's value per texel (gen-replay-volume.py, "Packing"): 0 nothing, V_VIRTUAL
// (just under VBASE) nothing, at a ramp's foot; VBASE + VSPAN h solid up to h of the layer's height, over VCOV solid
// with the layer above on it. The panel lies at its layer's TOP in true perspective.
//
// A bare transformed Image is drawn straight to the screen (live 2026-12-20: a transformed Panel with children is first
// rasterised into its own render target at its layout size, panorama_rt_panel, and then stretched: the blur when zoomed),
// so this runs once per screen pixel and its uv slopes are the screen's. From them it rebuilds the view ray under the
// pixel and ray-marches the layer's slab top to bottom, the last sample on its bottom: the first solid sample is what
// the eye sees of this layer there. Panels are painted bottom to top, so a higher layer's hit covers a lower one's (the
// ray meets the higher slab first). Walls come out solid from any tilt; nothing is drawn as copies.
//   - the value is sampled bilinearly, so outlines and heights are smooth between texels: a ramp is a slope, not one
//     flat block per layer (user 2026-12-21: the ramp "became like 2 steps block"). A sample at depth d into the slab
//     (0 its top, 1 its bottom) is solid when the value reaches VTOP - VSPAN d (VTOP = VBASE + VSPAN, a full texel).
//     An outline leans by under half a texel (the threshold falls from VTOP to VBASE down the slab);
//   - the step is one texel through empty space (value 0: no solid texel within one) and HS of a texel next to
//     anything. With one texel per sample everywhere the ray stepped over the corners of the outline: a wall was the
//     outline copied once per sample, combs of one-sample teeth down every wall edge and stripes on diagonal walls
//     (user 2026-12-21: pixel-steppy outlines, jagged dark lines). Relief mapping's answer is a finer search near the
//     surface (Policarpo, Oliveira, Comba 2005; Tatarchuk 2006); the fine step costs samples only where there is one;
//   - a roof where the value is flat around the hit: within JUMP of the value one texel back along the ray (the ray
//     stepped onto a surface, not into an outline) and of the value GO of a texel across the ray (x 1 / GO), and the
//     layer above does not stand on it (under VCOV); else a wall, the colour x W0 (look B: dark walls, light roofs).
//     Along the ray alone, a ray running along an outline (a wall's side, every one-texel jog of a wall facing the
//     eye) stayed inside the outline's blend from sample to sample and read as roof: thin light dashes down the dark
//     walls, white where the blend passed VTOP .. VCOV (user 2026-12-21, the clip's light vertical streaks). The dark
//     of an outline fades in with the tilt (WK): straight down an outline is only the lean, not a wall to see, and
//     the texel back along the ray drew a dark line under every roof;
//   - NPR highlight (look B's light lines, EDGE added): on a roof, the blend towards the layer above (VTOP .. VCOV:
//     the foot of its wall; user 2026-12-21, "the glow at the wedge"), x sin(tilt): none top-down, none while a
//     texel is under a pixel;
//   - a roof is lit by the map's hillshade (the texture's blue, gen-replay-volume.py shade_value: the mesh's own
//     face normals under a light fixed in the north-west, flat ground x 1): a ramp, a pitched roof or a dome has
//     its own tone, one per face, from every side (user
//     2026-12-21, on a ramp in the street's flat colour: "not a ramp looks like");
//   - a hit is opaque, a miss is discarded;
//   - colour: by the true height through every layer, the street's colour at the street (layer 11 at half its height)
//     and darker under it, so a ramp shades down into an underpass (below layer 12 everything was the street's flat
//     colour: only its outline showed a ramp), x the teams' tint along the map's north-south axis (TINTM: sapphire
//     north, amber south). SA, SB, SC (gen-replay-shader.py) are that ramp of colours per layer, per value and at 0.
//     (A faster fall under the street, tried 2026-12-21 for the underpass ramp, went with the hillshade: two tones
//     on one ramp that disagreed. So did a light by the slope along the ray: it changed as the camera turned.)
// v1 = wash-color x opacity (linear; opacity 1): the layer's colour channel (red or green) holds (layer + 1) / LAYERS,
// the other two 0 (pg_replay.js volWash; blue 0, so the light never counts as a layer's value). c = their sum x LAYERS = layer + 1 (rounded: the wash is 8 bits of sRGB), M = v1 / c picks
// the channel at 1 / LAYERS, so every value below is in units of U = 1 / LAYERS (one division for both).
// Budget: the stock hue variant is 2,272 bytes and every replaced variant keeps its size (a PRIV pad needs 12 more
// bytes, so up to 2,260 or exactly 2,272).
Texture2D t0 : register(t0); SamplerState s0 : register(s0);

float sv(float2 p, float3 M) { return dot(t0.SampleLevel(s0, p, 0).rgb, M); }

float4 main(float4 v0 : TEXCOORD0, float4 v1 : TEXCOORD1) : SV_Target0
{
    float2 uv = v0.xy;
    float c = dot(v1.rgb, LAYERS);
    float3 M = v1.rgb / c;
    // down the slab the ray goes away from the eye: along -ddy(uv) (the screen's up, on the map; the camera has no
    // roll), tan(incidence) from the foreshortening |ddy| / |ddx| = 1 / cos. In perspective the ratio is cos(off-axis
    // angle) / cos(incidence): below the screen's centre with the camera nearly top-down it falls under 1, and the root
    // of a negative number (NaN) missed every layer there (user 2026-12-20: "when looking at a certain angle down there
    // doesn't render"; live at tilt 1.6, zoom 2). abs gives a small march there instead, about the true one.
    float2 dx = ddx(uv), dy = ddy(uv);
    float b2 = dot(dy, dy);
    // texels across the slab = tan(incidence) x SPP; the last sample lands on its bottom. No cap: pg_replay.js
    // PITCH_MAX 76 keeps n under 44 at the centre of the view (tan(76) x SPP)
    float n = sqrt(abs(b2 / dot(dx, dx) * (SPP * SPP) - SPP * SPP));
    float rb = rsqrt(b2);
    float2 st = dy * (-rb / TEX);                           // one texel along the ray, in uv
    float k = VSPAN * U / n;                                // the threshold's fall per texel
    float s = 0, i = -1;
    float2 p = uv;
    // the threshold at sample i is VTOP - k i, VBASE on the bottom (i = n). Top-down (n 0) k is infinite and the
    // threshold after the one sample NaN: the comparison fails, the loop ends, and VBASE decides below
    [loop] while (s < VTOP * U - k * i && i < n) {
        i = min(i + (s > 0 ? HS : 1), n);
        p = uv + st * i;
        s = sv(p, M);
    }
    // a miss: the layers below show (the colour written is never used). A real branch: a miss, most layers under most
    // pixels, takes no sample after the march
    float4 o = v1;
    [branch] if (s < VBASE * U) discard;
    else {
        // roof or wall by the value around the hit: on a roof (or up a ramp, or in the blend towards the layer above:
        // under 0.1 a texel) it is about the same one texel back along the ray and GO of a texel across it; in an
        // outline's blend it changes by 0.5 to 0.9 a texel one way or the other (the texel back is outside the outline
        // for a ray that stepped into a wall, also when the sample landed past the blend). (By the threshold crossed
        // in the last step instead, every outline blend the ray stepped into within a step of its top drew a roof
        // speck on the wall; by the value's slope at the sample alone, a ray that stepped a texel into a wall read as
        // roof.)
        // Across the ray it is a wall only where the low side is not this layer's own solid (a texel across, the value
        // falls under VBASE): where the layer above stands on a roof, the roof's value blends up to the covered one
        // beside every one-texel jog of that outline, and as a wall each jog hung a dark spike down over the roof, a
        // saw's teeth along every wall's foot (user 2026-12-21, live: "it started to have more jagged")
        float3 t = t0.SampleLevel(s0, p + st.yx * float2(-GO, GO), 0).rgb;
        bool roof = s < VCOV * U && s - sv(p - st, M) < JUMP * U && abs(dot(t, M) - s) < max(JUMP * U * GO, s * GO - VBASE * U * GO);
        // the colour by height, x the tint, x the light: on a roof the texture's
        // blue, half the hillshade's factor (0.5 on flat ground: SA, SB and SC are twice the colours; read GO of a
        // texel off the hit, from the sample the roof test takes: the light is smooth and spread past its outline);
        // on a wall W0, fading in with the tilt
        c = round(c);
        float3 col = (s * SB + SC + c * SA) * (uv.y * TINTM + TINTM0)
            * (roof ? t.b : max(s < VCOV * U ? 0.5 - n * (0.5 * WK) : 0, 0.5 * W0));
        // the highlight: the blend towards the layer above (over VTOP), x px per texel x tan(incidence) x EK - EK0
        col += EDGE * (roof && s > VTOP * U ? saturate(n * rb * (EK / (TEX * SPP)) - EK0) : 0);
        o = float4(col, 1);
    }
    return o;
}

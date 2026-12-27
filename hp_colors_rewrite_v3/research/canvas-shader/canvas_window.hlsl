// The HP canvas in regions, DX11 and Vulkan from this one source: canvas_shader.py compiles each part with fxc and splices
// it into Valve's bytecode, canvas_vulkan.py compiles it with DXC and links it into Valve's module. Inputs and outputs
// of a part are what the splicer and the linker connect; `canvas` becomes the shader's own g_tColor. ASCII only.
//
// PART_VERTEX reads the marker the script draws into the canvas and draws one rectangle around everything (1 css of
// margin); PART_PIXEL puts every region at its place, the first on top. Without a valid marker both are stock.
//
// All places are css px of the canvas. Marker (settings/window.json): MARK_SIZE x MARK_SIZE css blocks in one line,
// four levels a channel (0, 85, 170, 255), 6 bits a block, red low. Blocks: 0 white, 1 grey 170, 2 grey 85 (the levels
// as they are measured on this surface: any fade, tint or colour space), 3-4 head = regions - 1 | scale code << 3
// | version << 9, 5-6 check, 7-9 the body = (HT + HEIGHT_BIAS) / HEIGHT_STEP, W, D, then REGION blocks a region:
// X + ORIGIN | (Y + ORIGIN) << 11 | stretch << 22, x/2 | y/2 << 7 | w/2 << 14 | h/2 << 21, and the mode, where (X, Y)
// is the place on the screen and (x, y, w, h) the source. Scale s = 1 + code / SCALE_STEPS; code HIDDEN_CODE draws
// nothing. Region width on screen: w * s * (1 + stretch / STRETCH_STEPS).
//
// The game shrinks the panel by sd (0.2..1, seen in the quad's height): a css px is sd world units while the hero keeps
// its size. The quad faces the view direction, so a length straight down is c times as long on it, c = the world-up
// (z) part of its own up axis: the cosine of the camera's pitch. HT: units from the panel's centre down to the head;
// W: half the hero's width in units; D: css px the column keeps clear of the hero at sd 1; g = 1 / sd - 1. A mode moves
// a region with the hero:
//   PLAIN nothing; HEADER: Y + (HT c - HEAD_RADIUS sin) / sd - HT, the head having depth: seen from above or below its
//   edge stands higher; LEFT: as HEADER and X - max(0, W g - D); RIGHT: the same with X + ...;
//   *_TALL: as LEFT or RIGHT and max(c, C_MIN) / sd times as high, Y staying the top edge.

Texture2D<float4> canvas;

#ifdef PART_VERTEX
// fxc builds this part as a vertex shader; DXC builds both parts as pixel shaders.
#ifdef DXBC_VERTEX
#define PART_OUT(n) VERTEX_OUT##n
#else
#define PART_OUT(n) SV_Target##n
#endif

static float3 step1, step2, step3;
static float2 texels;           // canvas texels a css px
static uint check;

float3 block(int i)
{
    return canvas.Load(int3(int((MARK_X0 + MARK_SIZE * (i + 0.5)) * texels.x), int(MARK_Y * texels.y), 0)).rgb;
}

uint symbol(int i)
{
    float3 c = block(i);
    uint3 level = uint3(step1 < c) + uint3(step2 < c) + uint3(step3 < c);
    return level.x | level.y << 2 | level.z << 4;
}

// The check depends on the order of these calls: one call a statement.
uint checked(int i)
{
    uint v = symbol(i);
    check = (check * 5 + v + 1) & 4095;
    return v;
}

// a = position, b = uv, c = the quad's up axis in the world; place.xyz = position, place.w = s (0: stock), spot.xy = uv
// of the stock picture.
void main(float3 pos : A, float2 uv : B, float3 up : C, out float4 place : PART_OUT(0), out float4 spot : PART_OUT(1),
          out float4 q0 : PART_OUT(2), out float4 q1 : PART_OUT(3), out float4 q2 : PART_OUT(4), out float4 q3 : PART_OUT(5),
          out uint4 r0 : PART_OUT(6), out uint4 r1 : PART_OUT(7))
{
    place = float4(pos, 0.0);
    spot = float4(uv, 0.0, 0.0);
    q0 = q1 = q2 = q3 = -1.0;
    r0 = r1 = 0;
    float2 a = abs(pos.xy) * float2(CANVAS_H / CANVAS_W, 1.0);
    float2 corner = abs(abs(uv - 0.5) - 0.5);
    if (abs(a.x - a.y) < a.y * 0.003 && corner.x < 0.02 && corner.y < 0.02)
    {
        uint wide, high;
        canvas.GetDimensions(wide, high);
        texels = float2(wide, high) / float2(CANVAS_W, CANVAS_H);
        float3 white = block(0), light = block(1), dark = block(2);
        step1 = 0.5 * dark;
        step2 = 0.5 * (dark + light);
        step3 = 0.5 * (light + white);
        // the three greys, in linear or gamma space, on an equal tint
        float least = min(white.x, min(white.y, white.z));
        bool ours = 0.7 * max(white.x, max(white.y, white.z)) < least && 0.0 < least
            && all(0.3 * white < light) && all(light < 0.75 * white) && all(0.04 * white < dark) && all(dark < 0.6 * light);
        if (ours)
        {
            check = 0;
            uint head = checked(3);
            head |= checked(4) << 6;
            uint want = symbol(5);
            want |= symbol(6) << 6;
            float ht = checked(7) * HEIGHT_STEP - HEIGHT_BIAS;
            float wide = checked(8);
            float clear = checked(9);
            float zoom = 0.5 * CANVAS_H / abs(pos.y);          // 1 / sd; pos is still the quad's own corner
            float c = abs(up.z) / max(length(up), 1e-6);
            float tilted = length(up.xy) / max(length(up), 1e-6);        // the pitch's sine: 0 seen level
            float down = ht * (c * zoom - 1.0) - HEAD_RADIUS * tilted * zoom, out_by = max(0.0, wide * (zoom - 1.0) - clear);
            uint code = head >> 3 & 63;
            int count = int(head & 7) + 1;
            float s = 1.0 + code / SCALE_STEPS;
            float2 low = 1e6, far = -1e6;
            float4 o0 = 0.0, o1 = 0.0, o2 = 0.0, o3 = 0.0, d0 = 0.0, d1 = 0.0, d2 = 0.0, d3 = 0.0;   // places, 1 / sizes
            [loop] for (int i = 0; i < count; i++)
            {
                int at = HEAD + REGION * i;
                uint a = checked(at);
                a |= checked(at + 1) << 6;
                a |= checked(at + 2) << 12;
                a |= checked(at + 3) << 18;
                uint m = checked(at + 4);
                a |= (m & 3) << 24;
                uint b = m >> 2;
                b |= checked(at + 5) << 4;
                b |= checked(at + 6) << 10;
                b |= checked(at + 7) << 16;
                b |= checked(at + 8) << 22;
                uint mode = checked(at + 9);
                bool left = mode == MODE_LEFT || mode == MODE_LEFT_TALL, right = mode == MODE_RIGHT || mode == MODE_RIGHT_TALL;
                float2 to = float2(int(a & 2047) - ORIGIN, int(a >> 11 & 2047) - ORIGIN);
                to += float2(left ? -out_by : right ? out_by : 0.0, left || right || mode == MODE_HEADER ? down : 0.0);
                float2 size = max(1.0, float2(b >> 14 & 127, b >> 21 & 127) * GRID) * s;
                size.x *= 1.0 + (a >> 22 & 15) / STRETCH_STEPS;
                size.y *= mode == MODE_LEFT_TALL || mode == MODE_RIGHT_TALL ? max(c, C_MIN) * zoom : 1.0;
                low = min(low, to);
                far = max(far, to + size);
                bool4 pair = uint4(0, 1, 2, 3) == uint(i) >> 1;
                bool4 own = bool4(!(i & 1), !(i & 1), i & 1, i & 1);          // xy: the even region, zw: the odd one
                float4 place4 = own ? to.xyxy : 0.0, size4 = own ? 1.0 / size.xyxy : 0.0;
                o0 += pair.x ? place4 : 0.0;
                o1 += pair.y ? place4 : 0.0;
                o2 += pair.z ? place4 : 0.0;
                o3 += pair.w ? place4 : 0.0;
                d0 += pair.x ? size4 : 0.0;
                d1 += pair.y ? size4 : 0.0;
                d2 += pair.z ? size4 : 0.0;
                d3 += pair.w ? size4 : 0.0;
                uint4 word = uint4(0, 1, 2, 3) == (uint(i) & 3) ? b : 0;
                r0 |= i < 4 ? word : 0;
                r1 |= i < 4 ? 0 : word;
            }
            if (check == want && head >> 9 == VERSION)
            {
                float2 middle = 0.5 * float2(CANVAS_W, CANVAS_H), from = uv * float2(CANVAS_W, CANVAS_H) - middle;
                float2 edge = (uv < 0.5 ? low - 1.0 : far + 1.0) - middle;
                edge = code == HIDDEN_CODE ? 0.0 : edge;                            // nothing is drawn
                place = float4(pos.xy * (edge / from), pos.z, s);
                edge += middle;
                spot.xy = edge / float2(CANVAS_W, CANVAS_H);
                // 0..1 across a region, linear on the quad; a region that is not used stays at -1
                q0 = d0 > 0.0 ? (edge.xyxy - o0) * d0 : -1.0;
                q1 = d1 > 0.0 ? (edge.xyxy - o1) * d1 : -1.0;
                q2 = d2 > 0.0 ? (edge.xyxy - o2) * d2 : -1.0;
                q3 = d3 > 0.0 ? (edge.xyxy - o3) * d3 : -1.0;
            }
        }
    }
}
#endif

#ifdef PART_PIXEL
float4 weights(float f)
{
    return ((float4(-0.5, 1.5, -1.5, 0.5) * f + float4(1.0, -2.5, 2.0, -0.5)) * f + float4(-0.5, 0.0, 0.5, 0.0)) * f
        + float4(0.0, 1.0, 0.0, 0.0);
}

// Catmull-Rom over 4 x 4 texels, clamped to the inner 2 x 2 (no halo); bilinear when the picture is much smaller.
// The colour may pass the opacity only by as much as it does in one of those texels (added light): the picture is
// premultiplied, and clamping each channel alone made corners too bright.
// lo..hi: the texels of the region. They stay inside the texture: Vulkan leaves a fetch outside it undefined.
float4 pick(float2 at, float2 lo, float2 hi, bool sharp)
{
    float2 t = at - 0.5, first = floor(t), f = t - first;
    float4 wx = sharp ? weights(f.x) : float4(0.0, 1.0 - f.x, f.x, 0.0), wy = sharp ? weights(f.y) : float4(0.0, 1.0 - f.y, f.y, 0.0);
    float4 sum = 0.0, least = 0.0, most = 0.0;
    float3 added = 0.0;
    [unroll] for (int j = 0; j < 4; j++)
    {
        float4 row = 0.0;
        [unroll] for (int i = 0; i < 4; i++)
        {
            float4 c = canvas.Load(int3(clamp(first + float2(i - 1, j - 1), lo, hi), 0));
            row += c * wx[i];
            if ((i == 1 || i == 2) && (j == 1 || j == 2))
            {
                least = i == 1 && j == 1 ? c : min(least, c);
                most = i == 1 && j == 1 ? c : max(most, c);
                added = max(added, c.rgb - c.a);
            }
        }
        sum += row * wy[j];
    }
    sum = min(max(sum, least), most);
    return float4(min(sum.rgb, sum.a + added), sum.a);
}

// colour = what to use instead of the stock sample; spot = (1: use it, uv for the rest of the shader, 1: nothing here).
void main(float4 uv : A, float4 sized : B, float4 q0 : C0, float4 q1 : C1, float4 q2 : C2, float4 q3 : C3,
          nointerpolation uint4 r0 : C4, nointerpolation uint4 r1 : C5, out float4 colour : SV_Target0, out float4 spot : SV_Target1)
{
    float2 width = abs(ddx(uv.xy)) + abs(ddy(uv.xy));                              // before anything is discarded
    float s = sized.w;                                                              // 0: stock
    colour = 0.0;
    spot = float4(0.0, uv.xy, 0.0);
    if (s > 0.5)
    {
        bool4 a = abs(float4(q0.xz, q1.xz) - 0.5) < 0.5 && abs(float4(q0.yw, q1.yw) - 0.5) < 0.5;
        bool4 b = abs(float4(q2.xz, q3.xz) - 0.5) < 0.5 && abs(float4(q2.yw, q3.yw) - 0.5) < 0.5;
        uint hit = dot(a ? uint4(1, 2, 4, 8) : 0, 1) | dot(b ? uint4(16, 32, 64, 128) : 0, 1);
        if (hit)
        {
            uint wide, high;
            canvas.GetDimensions(wide, high);
            float2 texels = float2(wide, high) / float2(CANVAS_W, CANVAS_H);
            bool sharp = all(width * float2(wide, high) <= MAX_TEXELS * s);
            [loop] while (hit && colour.a < 0.998)                                      // the first region is on top
            {
                uint i = firstbitlow(hit);
                hit &= hit - 1;
                float4 q = i < 4 ? (i < 2 ? q0 : q1) : (i < 6 ? q2 : q3);
                uint4 r = i < 4 ? r0 : r1;
                uint w = i & 2 ? (i & 1 ? r.w : r.z) : (i & 1 ? r.y : r.x);
                float2 from = float2(w & 127, w >> 7 & 127) * GRID, size = max(1.0, float2(w >> 14 & 127, w >> 21 & 127) * GRID);
                float2 at = from + (i & 1 ? q.zw : q.xy) * size;
                float4 c = pick(at * texels, from * texels, min((from + size) * texels, float2(wide, high)) - 1.0, sharp);
                colour += c * (1.0 - colour.a);
                spot.yz = at / float2(CANVAS_W, CANVAS_H);
            }
        }
        spot.x = 1.0;
        if (!any(colour > 0.0))
        {
            spot.w = 1.0;
            discard;
        }
    }
}
#endif

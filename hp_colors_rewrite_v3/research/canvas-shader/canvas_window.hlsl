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
// | version << 9, 5-6 check, 7-11 the body = HT + HEIGHT_BIAS, W, D, H / BODY_STEP, RISE / BODY_STEP, then REGION blocks:
// X + ORIGIN | (Y + ORIGIN) << 11 | stretch << 22, x/2 | y/2 << 7 | w/2 << 14 | h/2 << 21, and the mode, where (X, Y)
// is the place on the screen and (x, y, w, h) the source. Scale s = 1 + code / SCALE_STEPS; code HIDDEN_CODE draws
// nothing. Region width on screen: w * s * (1 + stretch / STRETCH_STEPS).
//
// The game shrinks the panel by sd (0.2..1, seen in the quad's height): a css px is sd world units while the hero keeps
// its size. HT: units from the panel's centre down to the head; W: half the hero's width in units; D: css px at sd 1
// the column stands further out than the hero needs, to clear the header. Plain regions stay where the marker puts them.
// The others hang on the hero's head: the point HT units under the panel's centre, projected with the camera (the panel
// is parallel to the image); head at sd 1 is the panel's centre + HT, and lift = HEAD_RADIUS sin(pitch) / sd is how much
// higher a head with depth reaches. a is the screen direction of the world's down through the head, its length the share
// of a vertical the camera sees. The column's lean follows its angle from screen down, but less (LEAN_SHARE, UPRIGHT), soft
// limited to LEAN_MOST. It fades to 0 as the camera's elevation goes from LEAN_FULL to LEAN_NONE (steeply above or below
// him the column stands upright), but not where he is far enough aside for a to run across the screen (KEEP_FROM,
// KEEP_FULL); and always where a is short or points up the screen, where its angle would flip.
// HEADER stays upright and grows with the column: size q size. It hangs RISE units over the head, beside the bar's top on a
// short hero: place = that point - (0, lift) + q (place - that point at sd 1).
// LEFT and RIGHT, the column beside the hero, are one rigid block turned by lean. It grows with the hero's body: zoom =
// eye / (sd w), w the depth of the body's middle (half way from the head to the ground, H) and eye the panel's, q =
// zoom held in LEAST_SCALE..MOST_SCALE: size q size, place q (place - head at sd 1) in the axis' frame.
// It hangs at the bar's middle, not at its top: the point of the hero beside which the layout has it seen level, and his
// chest (RAISE) when the camera looks down or up. Across the axis it moves out by edge - q (W + D). edge is how far the hero's outline reaches beside the bar on its side: two discs, W wide at their own
// depths, at the shoulders and the feet, and the straight line between them; 0.8 to WIDEST times W zoom, and enough
// for the header. So the gap stays the same at every angle.

Texture2D<float4> canvas;

#ifdef PART_VERTEX
// fxc builds this part as a vertex shader; DXC builds both parts as pixel shaders.
#ifdef DXBC_VERTEX
#define PART_OUT(n) VERTEX_OUT##n
#else
#define PART_OUT(n) SV_Target##n
#endif

#define K_MAX 2.0               // a point of the hero is magnified at most this much against the panel: nearer, it slides
#define LEAN_SHARE 0.72         // the column leans less than the hero: fitted to 21 bars a tester drew into pictures of the
#define UPRIGHT 0.3             // game (2026-12-28): tan(lean) = LEAN_SHARE a.x / (a.y + UPRIGHT - UPRIGHT_UP up), up the sine
#define UPRIGHT_UP 0.35         // of the camera's elevation, > 0 when it looks up
#define KEEP_FROM 0.8           // steeply down or up the lean is kept where the hero's axis runs across the screen: from this
#define KEEP_FULL 1.6           // sideways part of a on, and fully from this
#define HANG 0.46               // where the column hangs on the hero, in H from the head down: 50 units on Abrams
#define RAISE 0.11              // of H: how far that point moves up to the chest when the camera looks down or up
#define WIDEST 1.35             // times the hero's half width: no further out, also where his outline reaches further
#define GROWN_GAP 12.0          // css further out per step of q over 1, and per step times the lean's sideways part: the header
#define GROWN_LEAN 46.0         // grows too, and hangs on the head while the column turns about the bar's middle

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

// The canvas place (css) over which a point with this clip position is seen; eye, ax and ay are the panel's.
float2 on_canvas(float4 clip, float4 eye, float4 ax, float4 ay, float sd)
{
    float2 diff = clip.xy / clip.w - eye.xy / eye.w;
    float2 local = eye.w * float2(ay.y * diff.x - ay.x * diff.y, ax.x * diff.y - ax.y * diff.x) / (ax.x * ay.y - ay.x * ax.y);
    return float2(0.5 * CANVAS_W, 0.5 * CANVAS_H) + float2(local.x, -local.y) / sd;
}

// p (two offsets from a region's corner) in the frame of the axis for the halves bits says (1: xy, 2: zw)
float4 along(float4 p, uint bits, float2 down)
{
    float2 across = float2(down.y, -down.x);
    float4 turn = float4(dot(p.xy, across), dot(p.xy, down), dot(p.zw, across), dot(p.zw, down));
    return float4(bits & 1 ? turn.xy : p.xy, bits & 2 ? turn.zw : p.zw);
}

// a = position, b = uv, c..e = the rows of the quad's object-to-world matrix, f..i = the columns of world-to-projection,
// j = what the stock code adds to a world position first. place.xyz = position, place.w = s (0: stock), spot.xy = uv of
// the stock picture.
void main(float3 pos : A, float2 uv : B, float4 row0 : C, float4 row1 : D, float4 row2 : E, float4 col0 : F,
          float4 col1 : G, float4 col2 : H, float4 col3 : I, float4 offset : J,
          out float4 place : PART_OUT(0), out float4 spot : PART_OUT(1), out float4 q0 : PART_OUT(2), out float4 q1 : PART_OUT(3), out float4 q2 : PART_OUT(4), out float4 q3 : PART_OUT(5),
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
            float ht = checked(7) - HEIGHT_BIAS;
            float wide = checked(8);
            float clear = checked(9);
            float tall = checked(10) * BODY_STEP;
            float rise = checked(11) * BODY_STEP;
            float sd = abs(pos.y) / (0.5 * CANVAS_H);          // pos is still the quad's own corner
            float q = 1.0, lift = 0.0;                         // the column's scale, the head's depth on screen
            float2 out_by = 0.0;                                // the columns' shift away from the hero
            float2 head0 = float2(0.5 * CANVAS_W, 0.5 * CANVAS_H + ht), head_at = head0;
            bool seen = false;                                 // the camera terms: only for a region that hangs on the head
            float2 down = float2(0.0, 1.0), pivot = head0;     // the column's axis, and the point on it it turns about
            uint turned = 0;                                   // the regions drawn along the axis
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
                float2 to = float2(int(a & 2047) - ORIGIN, int(a >> 11 & 2047) - ORIGIN);
                float2 size = max(1.0, float2(b >> 14 & 127, b >> 21 & 127) * GRID) * s;
                size.x *= 1.0 + (a >> 22 & 15) / STRETCH_STEPS;
                [branch] if (mode != MODE_PLAIN)
                {
                    [branch] if (!seen)
                    {
                        seen = true;
                        float3 ex = float3(row0.x, row1.x, row2.x), ey = float3(row0.y, row1.y, row2.y);
                        float3 origin = float3(row0.w, row1.w, row2.w) + offset.xyz;
                        // clip of the panel's centre, and its change a local unit along x and y
                        float4 eye = col0 * origin.x + col1 * origin.y + col2 * origin.z + col3 * (1.0 + offset.w);
                        eye.w = max(eye.w, 1e-3);                                // behind the camera: not drawn, but finite
                        float4 ax = col0 * ex.x + col1 * ex.y + col2 * ex.z, ay = col0 * ey.x + col1 * ey.y + col2 * ey.z;
                        // the head: col2 is clip's change a world unit up
                        float4 clip = eye - col2 * (ht * length(ex));
                        float nearest = eye.w / K_MAX;
                        if (clip.w < nearest && abs(col2.w) > 1e-6)
                            clip += col2 * ((nearest - clip.w) / col2.w);
                        float4 over = eye - col2 * ((ht - rise) * length(ex));
                        if (over.w < nearest && abs(col2.w) > 1e-6)
                            over += col2 * ((nearest - over.w) / col2.w);
                        head_at = on_canvas(over, eye, ax, ay, sd);
                        // the sine of the camera's elevation: how far the quad's up is from the world's
                        float sine = length(ey.xy) / max(length(ey), 1e-6);
                        lift = HEAD_RADIUS * sine / sd;
                        head_at.y -= lift;
                        // whole 64ths: seen level and centred at sd 1 the head is exactly where the marker's layout has it
                        head_at = floor(head_at * 64.0 + 0.5) / 64.0;

                        // a: the screen direction of the world's down through the head; length 1 seen level
                        float2 ndc = clip.xy / clip.w, v = ndc * col2.w - col2.xy;
                        float2 a_ = float2(ay.y * v.x - ay.x * v.y, ax.y * v.x - ax.x * v.y)
                            / (ax.x * ay.y - ay.x * ax.y) * length(ex);
                        float shows = length(a_);
                        float2 way = a_ / max(shows, 1e-6);
                        float up = col2.w < 0.0 ? -sine : sine;                 // 1: the camera looks straight up, -1: down
                        float angle = atan2(LEAN_SHARE * a_.x, max(a_.y + UPRIGHT - UPRIGHT_UP * up, 0.02)), knee = 0.75 * LEAN_MOST, big = abs(angle);
                        if (big > knee)
                            big = knee + (LEAN_MOST - knee) * tanh((big - knee) / (LEAN_MOST - knee));
                        float calm = 1.0 - smoothstep(LEAN_FULL, LEAN_NONE, asin(min(sine, 1.0)));
                        big *= lerp(calm, 1.0, smoothstep(KEEP_FROM, KEEP_FULL, abs(a_.x)))
                            * smoothstep(-0.95, -0.35, way.y) * smoothstep(0.05, 0.35, shows);
                        down = float2(sin(angle < 0.0 ? -big : big), cos(big));

                        // the body's middle, no nearer than the head's clamp; q in whole 1024ths, for the same reason
                        float depth = max(eye.w - col2.w * ((ht + 0.5 * tall) * length(ex)), nearest);
                        float body_zoom = eye.w / (depth * sd);
                        q = floor(clamp(body_zoom, LEAST_SCALE, MOST_SCALE) * 1024.0 + 0.5) / 1024.0;
                        // the bar's middle: the point of the hero beside which the layout has it seen level, or his chest
                        float hang = floor(HANG * tall + 0.5);
                        float4 mid = eye - col2 * ((ht + hang - RAISE * tall * smoothstep(0.0, 0.6, sine)) * length(ex));
                        // the hero's outline beside it: two discs, shoulders and feet, each as wide as he is there
                        float4 high_ = eye - col2 * ((ht + 0.8 * wide) * length(ex)), low_ = eye - col2 * ((ht + tall - 8.0) * length(ex));
                        if (abs(col2.w) > 1e-6)
                        {
                            mid += col2 * (max(nearest - mid.w, 0.0) / col2.w);
                            high_ += col2 * (max(nearest - high_.w, 0.0) / col2.w);
                            low_ += col2 * (max(nearest - low_.w, 0.0) / col2.w);
                        }
                        float2 centre = floor(on_canvas(mid, eye, ax, ay, sd) * 64.0 + 0.5) / 64.0;
                        pivot = centre - down * (q * hang);
                        float2 one = on_canvas(high_, eye, ax, ay, sd) - centre, two = on_canvas(low_, eye, ax, ay, sd) - centre;
                        float2 thick = wide * eye.w / (sd * float2(high_.w, low_.w)), across = float2(down.y, -down.x);
                        // their reach to the left and to the right, on the straight line between them as far as the bar goes
                        float2 reach = float2(-1.0, 1.0) * dot(one, across) + thick.x, last = float2(-1.0, 1.0) * dot(two, across) + thick.y;
                        float2 ends = float2(-1.0, 1.0) * (q * hang + 0.3 * thick);
                        float along_one = dot(one, down), way_down = max(dot(two - one, down), 1e-3);
                        float2 part = saturate((ends - along_one) / way_down);
                        float2 edge = clamp(max(lerp(reach, last, part.x), lerp(reach, last, part.y)), 0.8 * wide * body_zoom, WIDEST * wide * body_zoom);
                        // room for the header, which grows with q: more than its own growth, most where the column leans
                        float grown = max(q, 1.0);
                        edge = max(edge, grown * (wide + clear) * (down.y + 0.75 * abs(down.x)) + (grown - 1.0) * (GROWN_GAP + GROWN_LEAN * abs(down.x)));
                        out_by = floor(edge * 64.0 + 0.5) / 64.0 - q * (wide + clear);
                    }
                    if (mode == MODE_HEADER)
                    {
                        to = head_at + q * (to - head0 + float2(0.0, rise));
                        size *= q;
                    }
                    else
                    {
                        // from beside the head, as an upright column would have it, then turned
                        float2 from_top = q * (to - head0);
                        from_top.x += mode == MODE_LEFT ? -out_by.x : out_by.y;
                        to = pivot + float2(down.y, -down.x) * from_top.x + down * from_top.y;
                        size *= q;
                        turned |= 1u << i;
                    }
                }
                float2 wide_ = turned >> i & 1 ? float2(down.y, -down.x) * size.x : float2(size.x, 0.0);
                float2 high = turned >> i & 1 ? down * size.y : float2(0.0, size.y);
                low = min(low, min(min(to, to + wide_), min(to + high, to + wide_ + high)));
                far = max(far, max(max(to, to + wide_), max(to + high, to + wide_ + high)));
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
                // 0..1 across a region, linear on the quad; a region that is not used stays at -1. One of the column's
                // is measured along its axis; the others as they lie (the same sum with the axis straight down).
#define SPOT(o, d, first) ((d) > 0.0 ? along(edge.xyxy - (o), turned >> first & 3, down) * (d) : -1.0)
                q0 = SPOT(o0, d0, 0);
                q1 = SPOT(o1, d1, 2);
                q2 = SPOT(o2, d2, 4);
                q3 = SPOT(o3, d3, 6);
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

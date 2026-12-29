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
// | version << 9, 5-6 check, 7-10 the body = HT + HEIGHT_BIAS, W, D, H / BODY_STEP, then REGION blocks:
// X + ORIGIN | (Y + ORIGIN) << 11 | stretch << 22, x/2 | y/2 << 7 | w/2 << 14 | h/2 << 21, and the mode, where (X, Y)
// is the place on the screen and (x, y, w, h) the source. Scale s = 1 + code / SCALE_STEPS; code HIDDEN_CODE draws
// nothing. Region width on screen: w * s * (1 + stretch / STRETCH_STEPS).
//
// The game shrinks the panel by sd (0.2..1, seen in the quad's height): a css px is sd world units while the hero keeps
// its size. HT: units from the panel's centre down to the head, H: from there to the ground, W: half the hero's width; D:
// css px at sd 1 the layout keeps the bar further out than he needs. Plain regions stay where the marker puts them.
// ALL others, whatever their mode, are one group: one point it hangs on, one scale, one turn, one shift:
//     place = pivot + turn (q (place in the marker - head at sd 1) + shift), size = q size, the picture turned with it.
// The vertex part does that once, for the corners of the one rectangle it draws: the parts keep their places inside it, and
// the pixel part never sees a turn. A marker holds plain regions or a group, never both (tests/marker-round-trip).
// So the distance between any two parts is q times the player's own at every view, and parts that do not overlap in the
// layout never do in the game. Seen level at sd 1 the pivot is the head, q 1, turn and shift nothing: the layout itself.
// q = eye / (sd w), w the depth of the body's middle and eye the panel's, held in LEAST_SCALE..MOST_SCALE.
// turn: from screen down towards the hero's axis, but less (LEAN_SHARE, UPRIGHT, UPRIGHT_UP), softly limited to LEAN_MOST. a is
// the screen direction of the world's down through the head, its length the share of a vertical the camera sees. The turn
// fades out as the camera's elevation goes from LEAN_FULL to LEAN_NONE (straight above or below him), but not where he is so
// far aside that a runs across the screen (KEEP_FROM, KEEP_FULL); and always where a is short or points up the screen.
// pivot: q HANG H up the turned axis from the point of the hero beside the bar's middle, which moves up to his chest (RAISE)
// when the camera looks down or up; seen from below, along that axis from the head itself, or the group would fly over him.
// Points nearer than eye / NEAR_SCALE slide.
// shift: out from the hero on the column's side, as far as his outline reaches past where the layout has the bar: two
// discs, W wide at their own depths, at the shoulders and the feet, and the line between them, WIDEST W at most.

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

// The canvas place (css) over which a point with this clip position is seen; eye, ax and ay are the panel's.
float2 on_canvas(float4 clip, float4 eye, float4 ax, float4 ay, float sd)
{
    float2 diff = clip.xy / clip.w - eye.xy / eye.w;
    float2 local = eye.w * float2(ay.y * diff.x - ay.x * diff.y, ax.x * diff.y - ax.y * diff.x) / (ax.x * ay.y - ay.x * ax.y);
    return float2(0.5 * CANVAS_W, 0.5 * CANVAS_H) + float2(local.x, -local.y) / sd;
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
            float sd = abs(pos.y) / (0.5 * CANVAS_H);          // pos is still the quad's own corner
            float2 head0 = float2(0.5 * CANVAS_W, 0.5 * CANVAS_H + ht);
            float side = 0.0;                                  // where the column stands: -1 to the hero's left, 1 to his right
            bool follows = false;                              // these regions are a group on a hero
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
                follows = follows || mode != MODE_PLAIN;
                b |= mode != MODE_PLAIN ? 0x80000000u : 0;        // for the pixel part: this region is one of a group
                side = mode == MODE_LEFT ? -1.0 : mode == MODE_RIGHT ? 1.0 : side;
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
                float2 edge = uv < 0.5 ? low - 1.0 : far + 1.0, at = edge;    // this corner in the layout, and on the screen
                [branch] if (follows)
                {
                    float3 ex = float3(row0.x, row1.x, row2.x), ey = float3(row0.y, row1.y, row2.y);
                    float3 origin = float3(row0.w, row1.w, row2.w) + offset.xyz;
                    // clip of the panel's centre, and its change a local unit along x and y
                    float4 eye = col0 * origin.x + col1 * origin.y + col2 * origin.z + col3 * (1.0 + offset.w);
                    eye.w = max(eye.w, 1e-3);                                // behind the camera: not drawn, but finite
                    float4 ax = col0 * ex.x + col1 * ex.y + col2 * ex.z, ay = col0 * ey.x + col1 * ey.y + col2 * ey.z;
                    // the head: col2 is clip's change a world unit up
                    float4 clip = eye - col2 * (ht * length(ex));
                    float nearest = eye.w / NEAR_SCALE;
                    if (clip.w < nearest && abs(col2.w) > 1e-6)
                        clip += col2 * ((nearest - clip.w) / col2.w);
                    // the sine of the camera's elevation: how far the quad's up is from the world's
                    float sine = length(ey.xy) / max(length(ey), 1e-6);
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
                    float2 down = float2(sin(angle < 0.0 ? -big : big), cos(big));

                    // the body's middle, no nearer than the head's clamp; q in whole 1024ths, for the same reason
                    float depth = max(eye.w - col2.w * ((ht + 0.5 * tall) * length(ex)), nearest);
                    float body_zoom = eye.w / (depth * sd);
                    float q = floor(clamp(body_zoom, LEAST_SCALE, MOST_SCALE) * 1024.0 + 0.5) / 1024.0;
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
                    // nearer than q follows, the bar's top stays by the head and its lower end rises
                    float rise = max(body_zoom - MOST_SCALE, 0.0) * hang;
                    // seen from below the body is short on the screen: the group stays by the head itself
                    [branch] if (up > 0.0)
                        rise = dot(centre - floor(on_canvas(clip, eye, ax, ay, sd) * 64.0 + 0.5) / 64.0, down) - q * hang;
                    centre -= down * rise;
                    float2 pivot = centre - down * (q * hang);
                    float2 one = on_canvas(high_, eye, ax, ay, sd) - centre, two = on_canvas(low_, eye, ax, ay, sd) - centre;
                    float2 thick = wide * eye.w / (sd * float2(high_.w, low_.w)), across = float2(down.y, -down.x);
                    // its reach on the column's side, on the line between them as far as the bar goes
                    float reach = side * dot(one, across) + thick.x, last = side * dot(two, across) + thick.y;
                    float2 ends = float2(-1.0, 1.0) * (q * hang + 0.3 * thick);
                    float along_one = dot(one, down), way_down = max(dot(two - one, down), 1e-3);
                    float2 part = saturate((ends - along_one) / way_down);
                    float room = clamp(max(lerp(reach, last, part.x), lerp(reach, last, part.y)), 0.8 * wide * body_zoom, WIDEST * wide * body_zoom);
                    float shift = side * max(floor((room - q * (wide + clear)) * 64.0 + 0.5) / 64.0, 0.0);
                    float2 off = q * (edge - head0) + float2(shift, 0.0);
                    at = pivot + across * off.x + down * off.y;
                }
                at = code == HIDDEN_CODE ? middle : at;                             // nothing is drawn
                place = float4(pos.xy * ((at - middle) / from), pos.z, s);
                spot.xy = edge / float2(CANVAS_W, CANVAS_H);
            // 0..1 across a region, linear on the quad; a region that is not used stays at -1
            #define SPOT(o, d, first) ((d) > 0.0 ? (edge.xyxy - (o)) * (d) : -1.0)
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
// Catmull-Rom; a group's picture is enlarged more up close and takes the sharper cubic (Keys, a = -1).
float4 weights(float f, bool group)
{
    float4 c3 = group ? float4(-1.0, 1.0, -1.0, 1.0) : float4(-0.5, 1.5, -1.5, 0.5);
    float4 c2 = group ? float4(2.0, -2.0, 1.0, -1.0) : float4(1.0, -2.5, 2.0, -0.5);
    float4 c1 = group ? float4(-1.0, 0.0, 1.0, 0.0) : float4(-0.5, 0.0, 0.5, 0.0);
    return ((c3 * f + c2) * f + c1) * f + float4(0.0, 1.0, 0.0, 0.0);
}

// A cubic over 4 x 4 texels, clamped to the inner 2 x 2 (no halo); bilinear when the picture is much smaller.
// The colour may pass the opacity only by as much as it does in one of those texels (added light): the picture is
// premultiplied, and clamping each channel alone made corners too bright.
// lo..hi: the texels of the region. They stay inside the texture: Vulkan leaves a fetch outside it undefined.
float4 pick(float2 at, float2 lo, float2 hi, bool sharp, bool group)
{
    float2 t = at - 0.5, first = floor(t), f = t - first;
    float4 wx = sharp ? weights(f.x, group) : float4(0.0, 1.0 - f.x, f.x, 0.0), wy = sharp ? weights(f.y, group) : float4(0.0, 1.0 - f.y, f.y, 0.0);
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
                float4 c = pick(at * texels, from * texels, min((from + size) * texels, float2(wide, high)) - 1.0, sharp, w >> 31 != 0);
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

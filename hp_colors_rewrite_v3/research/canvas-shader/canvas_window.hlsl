// The canvas window for Vulkan: the same rules as patch_vs, _ps_window and _cubic in canvas_shader.py (DX11).
// canvas_vulkan.py compiles each part on its own and links it into Valve's module as a function: inputs and outputs
// become private variables, `canvas` becomes the module's own g_tColor. The contract is in canvas_shader.py.
//
// Vulkan differs from D3D in two ways the code has to respect: a fetch outside the texture is undefined (D3D: 0), and
// derivatives are undefined after a discard in the same quad, so they are taken first.

#ifdef PART_GROW
// A flat quad of the canvas shape grows QUAD times about its centre. Every other surface stays as it is.
void main(float3 pos : A, float2 uv : B, out float4 out_pos : SV_Target0, out float4 out_uv : SV_Target1)
{
    float2 a = abs(pos.xy) * float2(CANVAS_H / CANVAS_W, 1.0);
    float2 corner = abs(abs(uv - 0.5) - 0.5);
    bool quad = abs(a.x - a.y) < a.y * 0.003 && corner.x < 0.02 && corner.y < 0.02;
    float2 k = float2(QUAD_X, QUAD_Y);
    out_pos = float4(quad ? pos * float3(k, 1.0) : pos, quad ? 1.0 : 0.0);          // w = the flag
    out_uv = float4(quad ? (uv - 0.5) * k + 0.5 : uv, 0.0, 0.0);
}
#endif

#ifdef PART_WINDOW
Texture2D<float4> canvas;

static float3 half0;            // half of block 0, a channel
static float3 nearest;          // the least distance of any block's channel from half0
static bool3 parity;
static float2 size;

float3 block(int i)
{
    return canvas.Load(int3(int((MARK_X0 + 2.0 * i + 1.0) / CANVAS_W * size.x), int(MARK_Y / CANVAS_H * size.y), 0)).rgb;
}

bool3 bits(int i)
{
    float3 c = block(i);
    nearest = min(nearest, abs(c - half0));
    bool3 b = half0 < c;
    parity = parity != b;
    return b;
}

float number(int i, float first)
{
    return dot(select(bits(i), float3(1.0, 2.0, 4.0), 0.0), 1.0) * first;
}

// window.xy = the uv to sample, window.zw = the same for the second pair; sharp = (on, texture size).
void main(float4 uv : A, float grown : B, out float4 window : SV_Target0, out float4 sharp : SV_Target1)
{
    float2 width = abs(ddx(uv.xy)) + abs(ddy(uv.xy));
    window = uv;
    sharp = 0.0;
    if (!(grown > 0.5))
        return;
    uint w, h;
    canvas.GetDimensions(w, h);
    size = float2(w, h);
    float2 inset = 1.0 / size, far_edge = 1.0 - inset, margin = 2.0 * width;
    bool far = any(uv.xy < inset - margin) || any(far_edge + margin < uv.xy);
    half0 = 0.5 * block(0);
    float limit = 0.75 * max(half0.x, max(half0.y, half0.z));
    bool valid = all(limit < half0);
    if (!valid && far) { discard; return; }
    bool outside = any(uv.xy < inset) || any(far_edge < uv.xy);
    if (valid)
    {
        nearest = 1e9;
        parity = false;
        float n = number(1, 1.0);
        bool3 high = bits(2);                                                       // blue is the parity bit
        n += dot(select(high, float3(8.0, 16.0, 0.0), 0.0), 1.0);
        float X = number(3, 1.0) + number(4, 8.0) + number(5, 64.0);
        bool3 signs = bits(6);
        valid = !signs.z;
        float Y = number(7, 1.0) + number(8, 8.0) + number(9, 64.0);
        X += signs.x ? -512.0 : 0.0;
        Y += signs.y ? -512.0 : 0.0;
        float3 last = block(10);
        nearest = min(nearest, abs(last - half0));
        valid = valid && half0.x < last.x && !(half0.y < last.y) && half0.z < last.z;
        valid = valid && all(0.5 * half0 < nearest) && !(parity.x != (parity.y != parity.z));
        if (!valid && far) { discard; return; }
        if (valid)
        {
            float shrink = SCALE_STEPS / (n + SCALE_STEPS);                                       // 1 / s, exactly 1 for n = 0
            float2 at = (uv.xy - float2(X, Y) / float2(CANVAS_W, CANVAS_H)) * shrink;
            float2 low = float2(far_edge.x, min(far_edge.y, HIDE_FROM / CANVAS_H)), m = margin * shrink;
            if (n == HIDDEN_CODE || any(at < inset - m) || any(low + m < at)) { discard; return; }
            outside = any(at < inset) || low.x < at.x || at.y >= low.y;             // the lower edge is not drawn
            window = at.xyxy;
            float2 texels = width * size * shrink;
            if (n > 0.0 && !outside && all(texels <= MAX_TEXELS))
                sharp = float4(1.0, size, 0.0);
        }
    }
    if (outside)
        discard;
}
#endif

#ifdef PART_CUBIC
Texture2D<float4> canvas;

float4 weights(float f)
{
    return ((float4(-0.5, 1.5, -1.5, 0.5) * f + float4(1.0, -2.5, 2.0, -0.5)) * f + float4(-0.5, 0.0, 0.5, 0.0)) * f
        + float4(0.0, 1.0, 0.0, 0.0);
}

// Catmull-Rom over 4x4 texels, clamped to the inner 2x2, where the window asked for it; else the stock sample.
void main(float4 stock : A, float2 uv : B, float4 sharp : C, out float4 colour : SV_Target0)
{
    colour = stock;
    if (!(sharp.x > 0.5))
        return;
    float2 at = uv * sharp.yz - 0.5, first = floor(at);
    float4 wx = weights(at.x - first.x), wy = weights(at.y - first.y), lo = 0.0, hi = 0.0;
    int2 base = int2(first), last = int2(sharp.yz) - 1;
    colour = 0.0;
    [unroll] for (int j = 0; j < 4; j++)
    {
        float4 row = 0.0;
        [unroll] for (int i = 0; i < 4; i++)
        {
            int2 p = base + int2(i - 1, j - 1), q = clamp(p, 0, last);
            float4 t = all(p == q) ? canvas.Load(int3(q, 0)) : 0.0;
            row += t * wx[i];
            if ((i == 1 || i == 2) && (j == 1 || j == 2))
            {
                lo = i == 1 && j == 1 ? t : min(lo, t);
                hi = i == 1 && j == 1 ? t : max(hi, t);
            }
        }
        colour += row * wy[j];
    }
    colour = min(max(colour, lo), hi);
}
#endif

# Bloodletting (3rd ability): the old 'ability_hairspray' (knife arm combing the pompadour) in the stock quick-cast
# clips cast_start / cast_end, plus the skeleton mask change that lets the game show it.
#
# How the game plays them (README "Bloodletting"): the ability has no AnimGraph 2 action of its own, so the stock
# graphs play hero_itemcast+shiv QuickCast (cast_start during the 0.25 s cast delay, then cast_end) on layer 2 of
# hero_playercontrol+shiv (BASE_ActionMask). That layer blends in MODEL SPACE through the skeleton's bone mask
# Cast_UpperBody: each bone's model-space rotation becomes slerp(locomotion, clip, weight).
#
# The stock Cast_UpperBody gives the left human arm 1.0, spine 0.09..0.34, neck/head ~0.47 and the knife arms and hair
# 0, so the hairspray's knife arm never showed (in-game screenshots 2026-11-18 07:16). Build 2 moved the gesture to
# the left hand; build 3 widened the mask to the knife arms and head and turned the old arms onto the release chest,
# which kept them tucked in (07:56) instead of the old wide pose (user reference: shiv1 ability_hairspray). So build 4
# plays the hairspray the way the old game did:
#   - MASK: Cast_UpperBody = per bone the larger of the stock weight and the old model's own 'hairspray' weight list
#     (shiv1.vmdl; the old graph played ability_hairspray through it). AG1 weight lists pass a weight down to the
#     children of a listed bone, so it is expanded over the skeleton: spine_2 0.70, spine_3 and everything below it
#     1.0 (chest, neck, head, hair, collar, left arm), the right (gun) arm 0.28, both knife arms 1.0, spine_1 and
#     below 0. Only bones of the AnimGraph 2 skeleton are named. The mask is part of shiv.vnmskel, so the pak ships
#     the skeleton (verify.py: equal to the game's except this mask).
#   - CLIPS: the hairspray as it is (every bone's rotation; positions stay the release idle's, they do not reach
#     the game through a rotation blend). With the chest at 1.0 the upper body takes the old stance, as in the old game.
#   - TIMING: the hairspray from HAIR_FROM s on at HAIR_SPEED x, holding HAIR_HOLD (both knife arms up), blended in from
#     the release idle over T_IN and back to it between T_OUT and T_END (0.85 s, where the stock blend out starts;
#     Bloodletting plays cast_start 0..0.25 s, then cast_end = 0.25..0.85 s).
# The clips keep the stock frame count and length and carry no events (verify.py), as the dagger clip does.
import os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
import convert_anims as CA
from convert_anims import DM, qmul, qinv, qrot, qnorm, qslerp, W, ADDON, HERO, FPS
import kv3

HAIRSPRAY = f'{W}/old_decomp/models/heroes_custom/shiv/shiv1_ability_hairspray.dmx'
OLD_VMDL = f'{W}/old_decomp/models/heroes_custom/shiv/shiv1.vmdl'      # its WeightList 'hairspray'
HAIR_FROM, HAIR_SPEED, HAIR_HOLD = 0.3, 1.6, 1.0   # hairspray time at gesture time t: HAIR_FROM + HAIR_SPEED * t, held at HAIR_HOLD
# The old right knife arm flips its comb out (comb_hinge_0_R, 150-167 deg from bind through the whole hairspray). The
# release skeleton has no comb_hinge_0_R (the port's comb vertices follow knife_twist_0_R), so the flipped-out comb
# was missing (user screenshot 2026-11-18, CSDK). blade_a_hinge_0_R sits on the same axis (same parent, same bind
# rotation, pivot 0.3 units away) and stays folded in the hairspray, so it takes the comb's rotation: the blade
# stands where the old comb stood.
COMB_R, COMB_R_STAND_IN = 'comb_hinge_0_R', 'blade_a_hinge_0_R'
T_IN, T_OUT, T_END = 0.15, 0.7, 0.85
CAST = {'cast_start': (0.0, 21), 'cast_end': (0.25, 19)}   # clip -> (gesture start time, stock frame count)
BLEND_IN, BLEND_OUT = 0.1, 0.2           # stock transition times, for the in-game preview only
MASK_ID = 'Cast_UpperBody'

H = CA.hier(DM.load(CA.MODEL_TEMPLATE)); BONES = set(H)
KIDS = {}
for b, (p, _, _) in H.items(): KIDS.setdefault(p, []).append(b)
ORDER = []
def _rec(b):
    ORDER.append(b)
    for c in KIDS.get(b, []): _rec(c)
for r in KIDS[None]: _rec(r)
# bones in the AnimGraph 2 skeleton (shiv_skel.dmx, 140 bones; the model hierarchy also has *_end helper bones that
# a bone mask must not name: the game logs "Couldn't find bone ... while serializing bone mask")
NM_H = CA.hier(DM.load(f'{W}/new_decomp/{HERO}/dmx/mesh/shiv_skel.dmx'))
def old_hairspray_weights():
    """The old model's 'hairspray' weight list, expanded AG1-style (unlisted bones take their parent's weight) over the
    AnimGraph 2 skeleton; only bones with a weight > 0."""
    t = open(OLD_VMDL, encoding='utf8').read(); i = t.index('name = "hairspray"'); j = t.index('master_morph_weight', i)
    listed = {b: float(w) for b, w in re.findall(r'bone = "([^"]+)"\s*weight = ([\d.]+)', t[i:j])}
    kids, out = {}, {}
    for b, (p, _, _) in NM_H.items(): kids.setdefault(p, []).append(b)
    def rec(b, w):
        w = listed.get(b, w); out[b] = w
        for c in kids.get(b, []): rec(c, w)
    for r in kids[None]: rec(r, 0.0)
    return {b: w for b, w in out.items() if w > 0}
HAIRSPRAY_WEIGHTS = old_hairspray_weights()
def fk(fv):
    """Model-space (pos, rot) of every bone from one frame of local values {(bone, attr): value}."""
    P, Q = {}, {}
    for b in ORDER:
        p = H[b][0]
        lp = fv.get((b, 'position'), H[b][1]) if b != 'root_motion' else H[b][1]
        lq = fv.get((b, 'orientation'), H[b][2]) if b != 'root_motion' else H[b][2]
        if p is None: P[b], Q[b] = np.array(lp, float), qnorm(lq)
        else: P[b] = P[p] + np.array(qrot(Q[p], lp)); Q[b] = qnorm(qmul(Q[p], qnorm(lq)))
    return P, Q
def smooth(x): x = min(max(x, 0.0), 1.0); return x * x * (3 - 2 * x)
def toward(q0, q1, w):
    q0, q1 = qnorm(q0), qnorm(q1)
    if np.dot(q0, q1) < 0: q1 = -q1
    return tuple(float(x) for x in qslerp(q0, q1, w))

def _find(o, mid):
    if isinstance(o, dict):
        if o.get('m_ID') == mid: return o
        o = list(o.values())
    if isinstance(o, list):
        for v in o:
            r = _find(v, mid)
            if r: return r
    return None
def widened_mask(stock):
    """Cast_UpperBody as shipped: per bone the larger of the stock weight and the old hairspray weight list."""
    w = dict(stock)
    for b, x in HAIRSPRAY_WEIGHTS.items(): w[b] = max(w.get(b, 0.0), x)
    return w
def write_skeleton(path_in, path_out):
    """The release skeleton document with Cast_UpperBody widened; returns (stock weights, new weights)."""
    header, doc = kv3.loads(open(path_in, encoding='utf8').read())
    wl = _find(doc, MASK_ID)['m_primaryWeightList']
    stock = dict(zip(wl['m_boneIDs'], (float(x) for x in wl['m_weights'])))
    new = widened_mask(stock)
    ids = list(wl['m_boneIDs']) + [b for b in NM_H if b in new and b not in stock]
    wl['m_boneIDs'] = ids; wl['m_weights'] = [float(new[b]) for b in ids]
    open(path_out, 'w', encoding='utf8').write(kv3.dumps(header, doc))
    return stock, new

def gesture(n, t0, idle, idle_loop, old):
    """n frames from gesture time t0: the hairspray's rotations (old = local values per hairspray frame), blended
    from and back to the release idle. Positions are the idle's. Local values, model hierarchy."""
    n_old = len(next(iter(old.values())))
    out = {k: [] for k in idle}
    for f in range(n):
        t = t0 + f / FPS; fi = int(round(t * FPS)) % idle_loop
        ho = min(int(round(min(HAIR_FROM + HAIR_SPEED * t, HAIR_HOLD) * FPS)), n_old - 1)
        w = smooth(t / T_IN) * (1 - smooth((t - T_OUT) / (T_END - T_OUT)))
        for k, v in idle.items():
            out[k].append(toward(v[fi], old[k][ho], w) if k[1] == 'orientation' and k in old else v[fi])
    return out

def ingame(idle, idle_loop, clip_at, mask):
    """What the game shows over the standing idle: the clip blended in model space through the mask, with the
    stock blend in and out. Local values, model hierarchy."""
    n = int(round((T_END + BLEND_OUT) * FPS)) + 1
    out = {k: [] for k in idle}
    for f in range(n):
        t = f / FPS; lw = smooth(t / BLEND_IN) if t < T_END else 1 - (t - T_END) / BLEND_OUT
        fb = {k: v[f % idle_loop] for k, v in idle.items()}; fc = clip_at(min(t, T_END))
        _, Qb = fk(fb); _, Qc = fk(fc); Qr = {}
        for b in ORDER:
            w = mask.get(b, 0.0) * lw
            Qr[b] = np.array(toward(Qb[b], Qc[b], w)) if w > 0 else Qb[b]
            p = H[b][0]
            if (b, 'orientation') in out:
                out[(b, 'orientation')].append(tuple(float(x) for x in (Qr[b] if p is None else qnorm(qmul(qinv(Qr[p]), Qr[b])))))
            if (b, 'position') in out: out[(b, 'position')].append(fb[(b, 'position')])
    return out, n

if __name__ == '__main__':
    skel_out = f'{ADDON}/{HERO}/shiv.vnmskel'
    stock, mask = write_skeleton(f'{W}/new_decomp/{HERO}/shiv.vnmskel', skel_out)
    print(f'SKELETON {MASK_ID}: {len(stock)} -> {len(mask)} bones (old hairspray weight list merged in)')
    d = DM.load(f'{W}/new_decomp/{HERO}/shiv_primary_idle.dmx')
    idle_loop = int(round(float(d.root['animationList']['animations'][0]['timeFrame']['duration']) * FPS))
    idle = CA.load_release('primary_idle', idle_loop, BONES)
    n_old = int(round(float(DM.load(HAIRSPRAY).root['animationList']['animations'][0]['timeFrame']['duration']) * FPS)) + 1
    old = CA.load_seq(HAIRSPRAY, n_old, BONES | {COMB_R}, 0.0)
    old[(COMB_R_STAND_IN, 'orientation')] = old.pop((COMB_R, 'orientation'))   # see COMB_R
    old.pop((COMB_R, 'position'), None)
    for clip, (t0, n) in CAST.items():
        vals = gesture(n, t0, idle, idle_loop, old)
        src = f'{HERO}/dmx/animation/bloodletting_{clip}.dmx'
        CA.write(CA.CLIP_TEMPLATE, vals, n, f'{ADDON}/{src}', True)
        CA.write(CA.MODEL_TEMPLATE, vals, n, f'{ADDON}/{HERO}/dmx/preview/bloodletting_{clip}.dmx', False)
        doc = open(f'{W}/new_decomp/{HERO}/clips/{clip}.vnmclip', encoding='utf8').read()
        stock_src = re.search(r'm_sourceFilename = "([^"]+)"', doc).group(1)
        assert 'm_eventTracks = [  ]' in doc, clip
        open(f'{ADDON}/{HERO}/clips/{clip}.vnmclip', 'w', encoding='utf8').write(doc.replace(stock_src, src))
        print('CLIP', clip, f'= hairspray gesture from {t0} s, frames {n} (stock source {stock_src})')
    full = gesture(int(round(T_END * FPS)) + 1, 0.0, idle, idle_loop, old)
    vals, n = ingame(idle, idle_loop, lambda t: {k: v[int(round(t * FPS))] for k, v in full.items()}, mask)
    CA.write(CA.MODEL_TEMPLATE, vals, n, f'{ADDON}/{HERO}/dmx/preview/bloodletting_ingame.dmx', False)
    print('PREVIEW bloodletting_ingame: idle + clip through the shipped mask (model space), frames', n)

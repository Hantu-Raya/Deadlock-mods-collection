# Builds the dagger-throw clips for the release Shiv (AnimGraph 2) from the old Shiv's throw sequences.
#
# The release graph plays the throw as a full-body layer, and so do these clips. What you see offline
# (pose sheet, ModelDoc) is what the game plays; nothing depends on bone-mask blending.
#
# The old throws are full-body animations in the old bladed stance. Played as they are, the legs freeze in
# the clip's pose and slide while running, and the stance pops at both ends (in-game report 2026-11-14).
# So each ground clip is put together from two sources:
#   lower body (pelvis, legs, leg IK)  = the release animation for that movement, looping (idle, run
#                                        n/s/e/w, crouch idle, slide); mid-clip it takes the old throw's
#                                        raised-leg pose (fully when standing, 60% when running)
#   upper body (chest, arms, head, coat, gun, knife arms) = the old throw
# The chest (spine_3) keeps the direction it has in the old throw, in model space; the turn between the
# release pelvis and that chest is spread evenly over spine_0..3 (capped at MAX_TWIST).
# The knife arms (knifearm_clavicle_L/R hang off spine_1, sit at the belt) keep their MODEL-SPACE rotation
# from the old throw, so they hang and swing as in the old animation; their root stays at the old offset from
# spine_1, so they ride on the release hips (no floating in crouch/slide, where the pelvis heights differ).
# The in-air throw is the old animation unchanged.
#
# (An earlier build layered the throw through the release 'Throw_UpperBody' bone mask with over-rotated
#  spine keys to make up for the partial mask weights. In game the spine got the full rotation and the body
#  folded over. Do not rely on partial mask weights.)
#
# Formats: the old sequences and the release vmdl animations are in the model hierarchy (pelvis is a
# root, model space). Clip sources use the vnmskel hierarchy (pelvis under root_motion). The old rig is
# the release rig at 1/1.2481 size with identical bind rotations.
import sys, os, re
sys.path.insert(0, 'D:/gigawatt_port/tools/bscripts/addons/io_scene_valvesource2')
import datamodel as DM
import numpy as np
W = 'D:/shiv_port'; ADDON = 'D:/Reduced_CSDK_13/content/citadel_addons/shiv_port'
HERO = 'models/heroes_staging/shiv'
SCALE = 1.2481
OLD = f'{W}/old_decomp/models/heroes_custom/shiv/shiv1_ability_shiv_dagger_throw'
CLIP_TEMPLATE = f'{W}/new_decomp/{HERO}/dmx/animation/ability_shiv_dagger_throw_v4.dmx'   # vnmskel hierarchy
MODEL_TEMPLATE = f'{W}/new_decomp/{HERO}/shiv_primary_idle.dmx'                           # model hierarchy
# new clip -> (old sequence suffix, release animation for the lower body of merged clips / None = old clip
# as is, old-leg share for merged clips)
# 'shiv_dagger' keeps the release clip name. The slide throw is the old crouch throw (the old model had none).
# Third value: how much of the OLD lower body (pelvis and legs) the middle of a merged clip takes (leg_weight).
#
# Standing and n/s/e/w throws are the OLD animation unchanged (no release animation): the raised right leg
# from frame 2 to 24 is the pose the throw is known for. Merged versions were tried and rejected in game:
# release legs only lost the pose, and a 60% mix looked like tripping and jittered on recovery, because
# the clip was blending back to a baked run cycle while the graph was also blending to the real one.
# Two things in the old data are corrected (found frame by frame in the user's in-game clips):
#  1. RECENTRE. The old n/s/e/w throws are authored 14 to 21 in away from the origin (n +21 forward,
#     s -16.5, e/w 14 sideways): they were lean poses for a blend space and the old game never played
#     them. Played alone, the whole body jumped that far as the throw blended in and back out. The
#     constant offset is removed (pelvis and arm IK targets), keeping the motion inside the clip.
#  2. FADE OUT (replaces the earlier "settle" that eased frames 16..25 into a baked release idle/run). The
#     old game, measured in the user's reference clip, holds the throw pose until 0.48 s after the cast and
#     then crossfades into whatever the legs are really doing over about 0.33 s. A baked run cannot match
#     the live one (stride phase, diagonals, aim twist), and in game it still turned the body in ~4 frames
#     when the state was left. So the clips are the old animation unchanged, and each carries an ID event
#     FADE_EVENT from frame FADE_FROM to the end. The graph (build_graph.py) fades the layer's bone mask
#     from 1 to 0 over FADE_TIME while that event is on, the way release graphs do it (bebop_abilitymask
#     "Uppercut"), and the state may only be left from EXIT_FRAME, when the layer already weighs nothing.
# Crouch and slide have no raised leg: release legs, old upper body.
CLIPS = {'shiv_dagger': ('', None, 0.0), 'shiv_dagger_n': ('_n', None, 0.0), 'shiv_dagger_s': ('_s', None, 0.0),
         'shiv_dagger_e': ('_e', None, 0.0), 'shiv_dagger_w': ('_w', None, 0.0),
         'shiv_dagger_crouch': ('_crouch', 'primary_crouch_idle', 0.0), 'shiv_dagger_slide': ('_crouch', 'slide_forward', 0.0),
         'shiv_dagger_inair': ('_inair', None, 0.0)}
CLEAN = {'shiv_dagger', 'shiv_dagger_n', 'shiv_dagger_s', 'shiv_dagger_e', 'shiv_dagger_w'}   # recentre
FADE_EVENT = 'TAG_ShivDagger_FadeOut'
FADE_FROM, FADE_TIME, EXIT_FRAME = 15, 0.3, 25   # frames at 30 fps: 0.5 s = end of the ability's cast
FPS = 30.0
SPINE = ['spine_0', 'spine_1', 'spine_2', 'spine_3']
MAX_TWIST = 80.0   # degrees between the release hips and the old chest direction that the spine may take

def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return (aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx, aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz)
def qinv(q): return (-q[0], -q[1], -q[2], q[3])
def qrot(q, v):
    x, y, z, _ = qmul(qmul(q, (v[0], v[1], v[2], 0.0)), qinv(q)); return (x, y, z)
def qnorm(q):
    q = np.array(q, float); return q / np.linalg.norm(q)
def qangle(q):
    return float(np.degrees(2 * np.arccos(np.clip(abs(qnorm(q)[3]), -1, 1))))
def qpow(q, k):
    q = qnorm(q)
    if q[3] < 0: q = -q
    ang = 2 * np.arccos(np.clip(q[3], -1, 1)); s = np.linalg.norm(q[:3])
    if s < 1e-9: return np.array([0, 0, 0, 1.0])
    h = ang * k / 2
    return np.array([*(q[:3] / s * np.sin(h)), np.cos(h)])
def hier(d):
    H = {}
    def rec(e, par):
        for c in e.get('children', []) or []:
            H[c.name] = (par, tuple(c['transform']['position']), tuple(c['transform']['orientation'])); rec(c, c.name)
    rec(d.root['skeleton'], None); return H
def channels(d):
    out = {}
    for c in d.root['animationList']['animations'][0]['channels']:
        L = c['log']['layers'][0]
        out[(c['toElement'].name, c['toAttribute'])] = ([float(t) for t in L['times']], [tuple(v) for v in L['values']])
    return out
def sample(track, n, loop=None):
    """Value at frames 0..n-1 (one key per frame in the source, plus lead-in keys before t=0).
    loop = frame count of a looping source: frame f reads source frame f mod loop."""
    times, vals = track; res = []
    for f in range(n):
        t = (f % loop if loop else f) / FPS; i = min(range(len(times)), key=lambda k: abs(times[k] - t)); res.append(vals[i])
    return res
def descendants(H, root):
    kids = {}
    for b, (p, _, _) in H.items(): kids.setdefault(p, []).append(b)
    out, st = [], [root]
    while st:
        b = st.pop(); out.append(b); st += kids.get(b, [])
    return out

def load_old(suf, n, bones):
    """Old throw, scaled to release size. Model hierarchy: {(bone, attr): [value per frame]}."""
    d = DM.load(OLD + suf + '.dmx'); c = channels(d); out = {}
    for (b, a), tr in c.items():
        if b not in bones: continue
        v = sample(tr, n); out[(b, a)] = [tuple(x * SCALE for x in p) for p in v] if a == 'position' else v
    return out
def load_seq(path, n, bones, t0):
    """Old sequence from t0 seconds on, n frames at FPS (nearest source key), scaled to release size."""
    out = {}
    for (b, a), (times, vals) in channels(DM.load(path)).items():
        if b not in bones: continue
        v = [vals[min(range(len(times)), key=lambda k: abs(times[k] - (t0 + f / FPS)))] for f in range(n)]
        out[(b, a)] = [tuple(x * SCALE for x in p) for p in v] if a == 'position' else v
    return out
def load_release(name, n, bones):
    d = DM.load(f'{W}/new_decomp/{HERO}/shiv_{name}.dmx'); c = channels(d)
    loop = int(round(float(d.root['animationList']['animations'][0]['timeFrame']['duration']) * FPS))
    return {(b, a): sample(tr, n, loop) for (b, a), tr in c.items() if b in bones}

def smooth(x): return 0.0 if x <= 0 else 1.0 if x >= 1 else x * x * (3 - 2 * x)
def leg_weight(f, n, peak):
    """Share of the old lower body at frame f: 0 on the first frame, peak from frame 3, back to 0 over the
    last third (the old leg is back on the ground by frame 26 of 30; the state starts blending out at 19)."""
    return peak * smooth(f / 3.0) * (1.0 - smooth((f - (n - 9)) / 6.0))
def qslerp(a, b, w):
    a, b = qnorm(a), qnorm(b)
    return qnorm(qmul(a, qpow(qmul(qinv(a), b), w)))
def model_xf(vals, H, bone, f):
    """Model-space (position, rotation) of a bone at frame f. root_motion is static at its bind pose."""
    chain = []
    while bone is not None: chain.append(bone); bone = H[bone][0]
    p, q = np.zeros(3), np.array([0, 0, 0, 1.0])
    for b in reversed(chain):
        lp = vals[(b, 'position')][f] if (b, 'position') in vals and b != 'root_motion' else H[b][1]
        lq = vals[(b, 'orientation')][f] if (b, 'orientation') in vals and b != 'root_motion' else H[b][2]
        p = p + np.array(qrot(q, lp)); q = np.array(qmul(q, qnorm(lq)))
    return p, q

def combine(old, rel, H, n, leg_peak=0.0):
    """Lower body from the release animation (plus leg_peak of the old one mid-clip), upper body from the old
    throw, spine re-aimed so the chest keeps the old model-space direction."""
    upper = set(descendants(H, 'spine_0')) | {'arm_L_IKTARGET', 'arm_R_IKTARGET'}
    lw = [leg_weight(f, n, leg_peak) for f in range(n)]
    low = {}   # lower body and spine: release animation, blended toward the old throw by lw
    for (b, a), v in rel.items():
        if (b in upper and b not in SPINE) or (b, a) not in old or leg_peak <= 0: low[(b, a)] = list(v); continue
        o = old[(b, a)]
        low[(b, a)] = [tuple(float(x) for x in ((1 - w) * np.array(r) + w * np.array(k))) if a == 'position'
                       else tuple(float(x) for x in qslerp(r, k, w)) for r, k, w in zip(v, o, lw)]
    out = {}
    for b in H:
        src = old if b in upper else low
        for a in ('position', 'orientation'):
            if (b, a) in src: out[(b, a)] = list(src[(b, a)])
            elif (b, a) in low: out[(b, a)] = list(low[(b, a)])
    for b in SPINE:   # spine joints sit where the lower-body source has them; only their rotation is rebuilt
        if (b, 'position') in low: out[(b, 'position')] = list(low[(b, 'position')])
    # bones the old throw animates that hang off spine_0..2 (knife arms on spine_1, chestHier_OFFSET with the
    # weapon IK targets on spine_2): copied as old local keys they would inherit the rebuilt spine rotation,
    # which tilted the knife arms up to ~53 deg and bent them into the body. They keep their old model-space
    # rotation and their old offset from the parent. (Relative to the release pelvis was measured worse:
    # D:/shiv_port/agent_a/knifearm_report.md.)
    side = [b for b in H if H[b][0] in SPINE[:3] and b not in SPINE and (b, 'orientation') in old]
    worst = 0.0
    for f in range(n):
        wo = qnorm(old[('pelvis', 'orientation')][f]); wr = qnorm(low[('pelvis', 'orientation')][f]); pelvis = wr
        V, O = {}, {}   # lower-body source / old spine joints in model space
        for b in SPINE:
            wo = qmul(wo, qnorm(old[(b, 'orientation')][f])); wr = qmul(wr, qnorm(low[(b, 'orientation')][f])); V[b] = wr; O[b] = wo
        X = qnorm(qmul(wo, qinv(V['spine_3'])))     # turn from that chest to the old chest (model space)
        ang = qangle(X); worst = max(worst, ang)
        if ang > MAX_TWIST: X = qpow(X, MAX_TWIST / ang)
        par = pelvis; N = {}
        for i, b in enumerate(SPINE):
            wn = qmul(qpow(X, (i + 1) / len(SPINE)), V[b]); N[b] = wn
            out[(b, 'orientation')][f] = tuple(float(x) for x in qnorm(qmul(qinv(par), wn))); par = wn
        for b in side:
            p = H[b][0]; wk = qmul(O[p], qnorm(old[(b, 'orientation')][f]))
            out[(b, 'orientation')][f] = tuple(float(x) for x in qnorm(qmul(qinv(N[p]), wk)))
    # Arm IK targets live under root_motion, not under the body. In the old throw they sit on the hands; the
    # hands have moved with the new lower body, so the targets are moved by the same amount.
    rp, rq = np.array(H['root_motion'][1]), qnorm(H['root_motion'][2])
    for s in 'LR':
        t, h = f'arm_{s}_IKTARGET', f'hand_{s}'
        if (t, 'position') not in old or H[t][0] != 'root_motion': continue
        for f in range(n):
            hp_o, hq_o = model_xf(old, H, h, f); hp_n, hq_n = model_xf(out, H, h, f); tp_o, tq_o = model_xf(old, H, t, f)
            d = qmul(hq_n, qinv(hq_o))                       # how the hand turned and moved, in model space
            tp = hp_n + np.array(qrot(d, tp_o - hp_o)); tq = qmul(d, tq_o)
            out[(t, 'position')][f] = tuple(float(x) for x in qrot(qinv(rq), tp - rp))
            out[(t, 'orientation')][f] = tuple(float(x) for x in qnorm(qmul(qinv(rq), tq)))
    return out, worst

def clean(vals, H, n, centre):
    """RECENTRE (see the CLIPS comment). centre = model-space (x, y) the pelvis should start at."""
    out = {k: list(v) for k, v in vals.items()}
    p0 = out[('pelvis', 'position')][0]; off = (p0[0] - centre[0], p0[1] - centre[1], 0.0)
    out[('pelvis', 'position')] = [(p[0] - off[0], p[1] - off[1], p[2]) for p in out[('pelvis', 'position')]]
    off_rm = qrot(qinv(qnorm(H['root_motion'][2])), off)   # IK targets are keyed in root_motion's frame
    for b in H:
        if H[b][0] == 'root_motion' and (b, 'position') in out:
            out[(b, 'position')] = [tuple(float(x - o) for x, o in zip(p, off_rm)) for p in out[(b, 'position')]]
    return out, off

def write(template, vals, n, path, nm_hierarchy):
    """vals are in the model hierarchy. nm_hierarchy: re-express the pelvis under root_motion."""
    d = DM.load(template); H = hier(d); anim = d.root['animationList']['animations'][0]
    rm_q = H['root_motion'][2]
    for c in anim['channels']:
        bone, attr = c['toElement'].name, c['toAttribute']
        if (bone, attr) in vals and bone != 'root_motion':
            v = vals[(bone, attr)]
            if nm_hierarchy and bone == 'pelvis':
                assert H['pelvis'][0] == 'root_motion'
                v = [qrot(qinv(rm_q), x) for x in v] if attr == 'position' else [qmul(qinv(rm_q), x) for x in v]
        else:   # root_motion (static in all sources) and bones the sources lack: bind pose
            v = [H[bone][1] if attr == 'position' else H[bone][2]] * n
        L = c['log']['layers'][0]
        L['times'] = DM.make_array([DM.Time(f / FPS) for f in range(n)], DM.Time)
        if attr == 'position': L['values'] = DM.make_array([DM.Vector3(x) for x in v], DM.Vector3)
        else:
            q = np.array(v, float); q /= np.linalg.norm(q, axis=1)[:, None]
            for i in range(1, len(q)):   # keep neighbouring keys on the same hemisphere
                if np.dot(q[i], q[i-1]) < 0: q[i] = -q[i]
            L['values'] = DM.make_array([DM.Quaternion(tuple(float(x) for x in k)) for k in q], DM.Quaternion)
        if 'curvetypes' in L and len(L['curvetypes']): L['curvetypes'] = DM.make_array([L['curvetypes'][0]] * n, int)
    anim['timeFrame']['duration'] = DM.Time((n - 1) / FPS)
    os.makedirs(os.path.dirname(path), exist_ok=True); d.write(path, 'binary', 9)

def write_live_clip(slot):
    """SHIV_THROW=live: the stock slot shiv_dagger plays the old throw `slot` (inair, stand, n, ...).
    - Animation: the old throw's first frames, as many as the stock clip has (28 = 0.9 s), at its own speed. The stock
      state leaves the clip when its transition window opens (59 %) with a 0.2 s blend, so frames past 0.73 s never
      show; with the stock length, the game shows the same frames at the same speed whether it samples by time or by
      percentage, and local and online games match.
    - Clip document: the stock one with the animation file swapped; its events (the transition window, 16 + 11 frames)
      stay as they are. No TAG_ShivDagger_FadeOut and no frame-25 exit: only the edited graph (variants) uses them, and
      in a local game the server reads this clip, so they would make local play differ from online."""
    clip = 'shiv_dagger' if slot == 'stand' else f'shiv_dagger_{slot}'
    stock = DM.load(f'{W}/new_decomp/{HERO}/dmx/animation/ability_shiv_dagger_throw_v4.dmx')
    n = int(round(float(stock.root['animationList']['animations'][0]['timeFrame']['duration']) * FPS)) + 1
    d = DM.load(f'{ADDON}/{HERO}/dmx/animation/old_{clip}.dmx'); anim = d.root['animationList']['animations'][0]
    n_old = len(anim['channels'][0]['log']['layers'][0]['times']); assert n_old >= n, (clip, n_old, n)
    for c in anim['channels']:
        L = c['log']['layers'][0]
        L['times'] = DM.make_array([DM.Time(f / FPS) for f in range(n)], DM.Time)
        typ = DM.Vector3 if c['toAttribute'] == 'position' else DM.Quaternion
        L['values'] = DM.make_array([typ(tuple(v)) for v in list(L['values'])[:n]], typ)
        if 'curvetypes' in L and len(L['curvetypes']): L['curvetypes'] = DM.make_array([L['curvetypes'][0]] * n, int)
    anim['timeFrame']['duration'] = DM.Time((n - 1) / FPS)
    src = f'{HERO}/dmx/animation/old_{clip}_live.dmx'
    d.write(f'{ADDON}/{src}', 'binary', 9)
    doc = open(f'{W}/new_decomp/{HERO}/clips/shiv_dagger.vnmclip', encoding='utf8').read()
    doc = doc.replace(f'{HERO}/dmx/animation/ability_shiv_dagger_throw_v4.dmx', src)
    open(f'{ADDON}/{HERO}/clips/shiv_dagger.vnmclip', 'w', encoding='utf8').write(doc)
    print(f'LIVE shiv_dagger = old {clip}, first {n} of {n_old} frames (stock length), stock clip events')

if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--live':
        write_live_clip(sys.argv[2]); sys.exit(0)
    os.makedirs(f'{ADDON}/{HERO}/clips', exist_ok=True)
    clipdoc = open(f'{W}/new_decomp/{HERO}/clips/shiv_dagger.vnmclip', encoding='utf8').read()
    H = hier(DM.load(MODEL_TEMPLATE)); bones = set(H)
    for clip, (suf, rel_name, leg_peak) in CLIPS.items():
        n = int(round(float(DM.load(OLD + suf + '.dmx').root['animationList']['animations'][0]['timeFrame']['duration']) * FPS)) + 1
        old = load_old(suf, n, bones)
        rel = load_release(rel_name, n, bones) if rel_name else None
        if clip in CLEAN:
            if clip == 'shiv_dagger': centre = old[('pelvis', 'position')][0][:2]   # the standing throw is centred already
            vals, off = clean(old, H, n, centre); worst = 0.0
            print('     recentred by', [round(x, 1) for x in off[:2]], 'in')
        elif rel: vals, worst = combine(old, rel, H, n, leg_peak)
        else: vals, worst = old, 0.0
        src = f'{HERO}/dmx/animation/old_{clip}.dmx'
        write(CLIP_TEMPLATE, vals, n, f'{ADDON}/{src}', True)
        # the same animation in the model hierarchy, as a ModelDoc preview sequence (build_content.py lists it)
        write(MODEL_TEMPLATE, vals, n, f'{ADDON}/{HERO}/dmx/preview/{clip}.dmx', False)
        # clip document: the release one, with the window in which the state may be left moved to
        # EXIT_FRAME..end, plus the ID event that makes the graph fade the layer out (FADE_FROM..end)
        exit_frame = min(EXIT_FRAME, n - 3); assert FADE_FROM + FADE_TIME * FPS <= exit_frame, (clip, n)
        doc = clipdoc.replace(f'{HERO}/dmx/animation/ability_shiv_dagger_throw_v4.dmx', src)
        doc = re.sub(r'm_flStartTime = [\d.]+', f'm_flStartTime = {float(exit_frame):.1f}', doc)
        doc = re.sub(r'm_flDuration = [\d.]+', f'm_flDuration = {float(n - 1 - exit_frame):.1f}', doc)
        track = ('\t\t{\n\t\t\tm_type = "Duration"\n\t\t\tm_bIsSyncTrack = false\n\t\t\tm_eventClassName = "CNmClipDocEvent_ID"\n'
                 '\t\t\tm_events = \n\t\t\t[\n\t\t\t\t{\n\t\t\t\t\t_class = "CNmClipDocEvent_ID"\n'
                 f'\t\t\t\t\tm_flStartTime = {float(FADE_FROM):.1f}\n\t\t\t\t\tm_flDuration = {float(n - 1 - FADE_FROM):.1f}\n'
                 f'\t\t\t\t\tm_ID = "{FADE_EVENT}"\n\t\t\t\t\tm_secondaryID = ""\n\t\t\t\t}},\n\t\t\t]\n\t\t}},\n')
        head = 'm_eventTracks = \n\t[\n'; assert doc.count(head) == 1
        doc = doc.replace(head, head + track)
        open(f'{ADDON}/{HERO}/clips/{clip}.vnmclip', 'w', encoding='utf8').write(doc)
        print('CLIP', clip, '= throw' + suf, 'with', rel_name or '(old animation unchanged)', 'frames', n,
              'old legs', leg_peak, 'chest turn up to', round(worst), 'deg' + (' (capped)' if worst > MAX_TWIST else ''))

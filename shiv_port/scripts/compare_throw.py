"""Compare the built dagger-throw clips against the old throw they were made from.

Plain Python (datamodel + numpy), no Blender. For every clip in the converter's CLIPS table:
  (a) the old throw  <OLD><suffix>.dmx, positions scaled by SCALE (release size), sampled like the converter
  (b) the new clip   <new_dir>/<clip>.dmx  (model hierarchy: the ModelDoc preview DMX the converter writes)
are both run through forward kinematics in the model hierarchy and compared bone by bone:
  * chest-relative: transform of the bone in the spine_3 frame (what the upper body should keep from the old throw)
  * model space:    transform of the bone in model space (used for pelvis / legs / spine, which are meant to move)
Rotation differences are in degrees (geodesic angle), position differences in inches (model units).

It also reports
  * the hips-to-chest turn the converter asked for (old chest vs. release chest, needs the release animation),
    whether MAX_TWIST was hit, and the chest-direction error that is left in the new clip,
  * the pelvis->chest rotation (total and twist about the spine axis) in the old throw and the new clip,
  * keys that flip quaternion sign, and bones whose rotation jumps > JUMP degrees between neighbouring frames,
  * how far the arm / weapon IK targets are from the hands they belong to, in the old throw and in the new clip.

Usage:
  python compare_throw.py [new_dir] [--converter PATH] [--out DIR] [--jump DEG]
Defaults: new_dir = D:/shiv_port/snapshot/preview_dmx, converter = D:/shiv_port/snapshot/convert_anims_v3.py,
out = D:/shiv_port/agent_b. Writes <out>/compare_throw.md and <out>/compare_throw.json.
"""
import argparse, importlib.util, json, os, sys
import numpy as np

DEFAULT_NEW = 'D:/shiv_port/snapshot/preview_dmx'
DEFAULT_CONV = 'D:/shiv_port/snapshot/convert_anims_v3.py'
DEFAULT_OUT = 'D:/shiv_port/agent_b'
DM_PATH = 'D:/gigawatt_port/tools/bscripts/addons/io_scene_valvesource2'

# ---------------------------------------------------------------- quaternions (x, y, z, w), arrays [..., 4]
def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(a, -1, 0); bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx,
                     aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz], -1)
def qinv(q): return q * np.array([-1, -1, -1, 1.0])
def qnorm(q): return q / np.linalg.norm(q, axis=-1, keepdims=True)
def qrot(q, v):
    p = np.concatenate([v, np.zeros(v.shape[:-1] + (1,))], -1)
    return qmul(qmul(q, p), qinv(q))[..., :3]
def qangle(q):
    """Rotation angle of q in degrees (0..180), sign-agnostic."""
    return np.degrees(2 * np.arccos(np.clip(np.abs(qnorm(q)[..., 3]), 0, 1)))
def qdiff(a, b): return qangle(qmul(qinv(a), b))
def twist_angle(q, axis):
    """Signed twist of q about unit axis (swing-twist decomposition), degrees in (-180, 180]."""
    q = qnorm(q); p = (q[..., :3] @ axis)
    ang = 2 * np.arctan2(p, q[..., 3])
    return (np.degrees(ang) + 180) % 360 - 180

# ---------------------------------------------------------------- DMX helpers
def hier(d):
    H = {}
    def rec(e, par):
        for c in e.get('children', []) or []:
            H[c.name] = (par, np.array(c['transform']['position'], float), np.array(c['transform']['orientation'], float))
            rec(c, c.name)
    rec(d.root['skeleton'], None); return H
def channels(d):
    out = {}
    for c in d.root['animationList']['animations'][0]['channels']:
        L = c['log']['layers'][0]
        out[(c['toElement'].name, c['toAttribute'])] = (np.array([float(t) for t in L['times']]),
                                                         np.array([tuple(v) for v in L['values']], float))
    return out
def duration(d): return float(d.root['animationList']['animations'][0]['timeFrame']['duration'])
def sample(track, n, fps, loop=None):
    """Same rule as the converter: nearest key to frame f (f mod loop for looping sources)."""
    times, vals = track
    idx = [int(np.argmin(np.abs(times - ((f % loop if loop else f) / fps)))) for f in range(n)]
    return vals[idx]

def local_tracks(d, H, n, fps, scale=1.0, loop=None):
    """{bone: (pos[n,3], quat[n,4])} in the model hierarchy H; bones without a channel keep the bind pose of d."""
    c = channels(d); Hd = hier(d); out = {}
    for b in H:
        bind = Hd.get(b, H[b])
        p = sample(c[(b, 'position')], n, fps, loop) if (b, 'position') in c else np.tile(bind[1], (n, 1))
        q = sample(c[(b, 'orientation')], n, fps, loop) if (b, 'orientation') in c else np.tile(bind[2], (n, 1))
        out[b] = (p * scale, qnorm(q))
    return out
def raw_quats(d):
    """Stored orientation keys of every bone, unnormalised, in key order (for sign-flip detection)."""
    return {b: v for (b, a), (t, v) in channels(d).items() if a == 'orientation'}

def topo(H):
    order, seen = [], set()
    def visit(b):
        if b in seen: return
        p = H[b][0]
        if p is not None: visit(p)
        seen.add(b); order.append(b)
    for b in H: visit(b)
    return order
def fk(local, H):
    """Model-space (pos[n,3], quat[n,4]) per bone."""
    M = {}
    for b in topo(H):
        p, q = local[b]; par = H[b][0]
        if par is None: M[b] = (p.copy(), q.copy())
        else:
            pp, pq = M[par]; M[b] = (pp + qrot(pq, p), qnorm(qmul(pq, q)))
    return M
def rel_to(M, ref):
    rp, rq = M[ref]; iq = qinv(rq)
    return {b: (qrot(iq, p - rp), qnorm(qmul(iq, q))) for b, (p, q) in M.items()}

# ---------------------------------------------------------------- grouping
def ancestors(H, b):
    out = []
    while H[b][0] is not None: b = H[b][0]; out.append(b)
    return out
def group_of(b):
    if b in ('arm_L_IKTARGET', 'arm_R_IKTARGET') or b.startswith('weaponHier_') and b.endswith('IKTARGET'): return 'IK targets (arm/weapon)'
    if b.startswith('spine_'): return 'spine chain'
    if b.startswith(('knifearm_', 'knife_twist', 'blade_', 'piston_')): return 'knife arms'
    if b.startswith(('cleaver', 'comb', 'lever', 'reliquary', 'cig')): return 'other accessories'
    if b.startswith(('weapon_hand', 'shiv_gun', 'muzzle', 'chestHier', 'weaponHier')): return 'gun / weapon'
    if b.startswith(('coat', 'collar', 'sleeve')): return 'coat / collar / sleeves'
    if b.startswith('hair'): return 'hair'
    if b.startswith(('neck', 'head')): return 'head / neck'
    if b.startswith(('clavicle', 'arm_', 'hand', 'finger')): return 'arms and hands'
    return 'legs / pelvis / root'
GROUPS = ['spine chain', 'arms and hands', 'head / neck', 'hair', 'coat / collar / sleeves', 'gun / weapon',
          'knife arms', 'other accessories', 'IK targets (arm/weapon)', 'legs / pelvis / root']
MODEL_SPACE_GROUPS = {'spine chain', 'legs / pelvis / root'}   # compared in model space; all others in the chest frame

def source_note(b, H, upper):
    """Where combine() takes the bone and its parent from."""
    par = H[b][0]
    def src(x):
        if x is None: return '-'
        if x in ('spine_0', 'spine_1', 'spine_2', 'spine_3'): return 'rebuilt (pos release, rot re-aimed)'
        return 'old' if x in upper else 'release'
    return src(b), par, src(par)

# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('new_dir', nargs='?', default=DEFAULT_NEW)
    ap.add_argument('--converter', default=DEFAULT_CONV)
    ap.add_argument('--out', default=DEFAULT_OUT)
    ap.add_argument('--jump', type=float, default=60.0, help='frame-to-frame rotation jump threshold, degrees')
    ap.add_argument('--top', type=int, default=25)
    args = ap.parse_args()

    sys.path.insert(0, DM_PATH)
    import datamodel as DM
    spec = importlib.util.spec_from_file_location('conv', args.converter); conv = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(conv)
    CLIPS, SCALE, FPS, SPINE, MAX_TWIST = conv.CLIPS, conv.SCALE, conv.FPS, conv.SPINE, conv.MAX_TWIST
    H = hier(DM.load(conv.MODEL_TEMPLATE)); bones = list(H)
    upper = set()
    st = ['spine_0']
    kids = {}
    for b, (p, _, _) in H.items(): kids.setdefault(p, []).append(b)
    while st: b = st.pop(); upper.add(b); st += kids.get(b, [])
    upper |= {'arm_L_IKTARGET', 'arm_R_IKTARGET'}

    # spine axis in the pelvis frame (bind): spine_0 -> spine_3
    Mb = fk({b: (H[b][1][None], H[b][2][None]) for b in H}, H)
    pinv = qinv(Mb['pelvis'][1])
    axis = qrot(pinv, Mb['spine_3'][0] - Mb['spine_0'][0])[0]; axis /= np.linalg.norm(axis)
    bind_pc = qmul(qinv(Mb['pelvis'][1]), Mb['spine_3'][1])[0]

    report = {'converter': args.converter, 'new_dir': args.new_dir, 'scale': SCALE, 'max_twist': MAX_TWIST, 'clips': {}}
    for clip, (suf, rel_name, *_rest) in CLIPS.items():
        dn = DM.load(os.path.join(args.new_dir, clip + '.dmx'))
        n = int(round(duration(dn) * FPS)) + 1
        do = DM.load(conv.OLD + suf + '.dmx')
        Lo = local_tracks(do, H, n, FPS, SCALE); Ln = local_tracks(dn, H, n, FPS)
        Mo, Mn = fk(Lo, H), fk(Ln, H)
        Co, Cn = rel_to(Mo, 'spine_3'), rel_to(Mn, 'spine_3')
        R = {'old': conv.OLD + suf + '.dmx', 'release': rel_name, 'frames': n, 'bones': {}}
        for b in bones:
            r_cm = qdiff(Co[b][1], Cn[b][1]); p_cm = np.linalg.norm(Co[b][0] - Cn[b][0], axis=1)
            r_ms = qdiff(Mo[b][1], Mn[b][1]); p_ms = np.linalg.norm(Mo[b][0] - Mn[b][0], axis=1)
            r_lo = qdiff(Lo[b][1], Ln[b][1]); p_lo = np.linalg.norm(Lo[b][0] - Ln[b][0], axis=1)
            g = group_of(b); ms = g in MODEL_SPACE_GROUPS
            R['bones'][b] = {'group': g, 'frame': 'model' if ms else 'chest',
                             'rot': float((r_ms if ms else r_cm).max()), 'pos': float((p_ms if ms else p_cm).max()),
                             'rot_frame': int((r_ms if ms else r_cm).argmax()),
                             'rot_chest': float(r_cm.max()), 'pos_chest': float(p_cm.max()),
                             'rot_model': float(r_ms.max()), 'pos_model': float(p_ms.max()),
                             'rot_local': float(r_lo.max()), 'pos_local': float(p_lo.max()),
                             'old_local_range': float(qdiff(Lo[b][1][:1], Lo[b][1]).max()),
                             'src': source_note(b, H, upper)}
        # hips-to-chest
        pc_o = qmul(qinv(Mo['pelvis'][1]), Mo['spine_3'][1]); pc_n = qmul(qinv(Mn['pelvis'][1]), Mn['spine_3'][1])
        tw = {'old_pelvis_chest_total': qdiff(bind_pc[None], pc_o).round(1).tolist(),
              'new_pelvis_chest_total': qdiff(bind_pc[None], pc_n).round(1).tolist(),
              'old_pelvis_chest_twist': twist_angle(qmul(pc_o, qinv(bind_pc)[None]), axis).round(1).tolist(),
              'new_pelvis_chest_twist': twist_angle(qmul(pc_n, qinv(bind_pc)[None]), axis).round(1).tolist(),
              'chest_dir_residual': qdiff(Mo['spine_3'][1], Mn['spine_3'][1]).round(1).tolist()}
        if rel_name:
            rp = f'{conv.W}/new_decomp/{conv.HERO}/shiv_{rel_name}.dmx'
            if os.path.exists(rp):
                dr = DM.load(rp); loop = int(round(duration(dr) * FPS))
                Lr = local_tracks(dr, H, n, FPS, 1.0, loop); Mr = fk(Lr, H)
                req = qdiff(Mr['spine_3'][1], Mo['spine_3'][1])
                tw['requested_turn'] = req.round(1).tolist(); tw['release_loop_frames'] = loop
                tw['capped_frames'] = [int(f) for f in np.nonzero(req > MAX_TWIST)[0]]
                pc_r = qmul(qinv(Mr['pelvis'][1]), Mr['spine_3'][1])
                tw['release_pelvis_chest_total'] = qdiff(bind_pc[None], pc_r).round(1).tolist()
                tw['release_pelvis_chest_twist'] = twist_angle(qmul(pc_r, qinv(bind_pc)[None]), axis).round(1).tolist()
        R['twist'] = tw
        # IK target distances
        ik = {}
        for t, h in (('arm_L_IKTARGET', 'hand_L'), ('arm_R_IKTARGET', 'hand_R'),
                     ('weaponHier_R_IKTARGET', 'hand_R'), ('weaponHier_L_IKTARGET', 'hand_L')):
            do_ = np.linalg.norm(Mo[t][0] - Mo[h][0], axis=1); dn_ = np.linalg.norm(Mn[t][0] - Mn[h][0], axis=1)
            ik[f'{t}->{h}'] = {'old_max': float(do_.max()), 'old_mean': float(do_.mean()),
                               'new_max': float(dn_.max()), 'new_mean': float(dn_.mean()),
                               'change_max': float(np.abs(dn_ - do_).max())}
        R['ik'] = ik
        # flips / jumps in the new clip (and, for reference, in the old throw)
        fl = []
        for b, q in raw_quats(dn).items():
            d = np.einsum('ij,ij->i', q[1:], q[:-1])
            for f in np.nonzero(d < 0)[0]: fl.append({'bone': b, 'frame': int(f + 1)})
        R['sign_flips'] = fl
        jumps = []
        for b in bones:
            for space, A, B in (('local', Ln, Lo), ('model', Mn, Mo)):
                jn = qdiff(A[b][1][:-1], A[b][1][1:]); jo = qdiff(B[b][1][:-1], B[b][1][1:])
                for f in np.nonzero(jn > args.jump)[0]:
                    jumps.append({'bone': b, 'space': space, 'frame': int(f + 1), 'deg': round(float(jn[f]), 1),
                                  'old_deg': round(float(jo[f]), 1)})
        R['jumps'] = jumps
        report['clips'][clip] = R

    os.makedirs(args.out, exist_ok=True)
    json.dump(report, open(os.path.join(args.out, 'compare_throw.json'), 'w'), indent=1)
    md = to_markdown(report, args.top, args.jump)
    open(os.path.join(args.out, 'compare_throw.md'), 'w', encoding='utf8').write(md)
    print(f"wrote {args.out}/compare_throw.md and compare_throw.json")

def to_markdown(rep, top, jump):
    o = [f"# Old throw (x{rep['scale']}) vs new clips in `{rep['new_dir']}`", '',
         'rot = max rotation difference (deg), pos = max position difference (in). Upper-body groups are measured in the '
         'chest (spine_3) frame, spine chain and legs/pelvis in model space.', '']
    for clip, R in rep['clips'].items():
        tw = R['twist']
        o += [f"## {clip}  (old `{os.path.basename(R['old'])}`, lower body: {R['release'] or 'old, unchanged'}, {R['frames']} frames)", '',
              '| group | worst bone | rot | pos | frame |', '|---|---|---:|---:|---:|']
        for g in GROUPS:
            bs = [(b, v) for b, v in R['bones'].items() if v['group'] == g]
            if not bs: continue
            b, v = max(bs, key=lambda x: (x[1]['rot'], x[1]['pos']))
            o.append(f"| {g} | {b} | {v['rot']:.1f} | {v['pos']:.2f} | {v['rot_frame']} |")
        req = tw.get('requested_turn')
        line = (f"hips-to-chest: requested turn (release chest -> old chest) max {max(req):.1f} deg, " +
                (f"MAX_TWIST {rep['max_twist']:g} hit on frames {tw['capped_frames']}" if tw.get('capped_frames') else f"MAX_TWIST {rep['max_twist']:g} not hit")
                if req else 'hips-to-chest: no release lower body')
        line += (f"; chest-direction residual max {max(tw['chest_dir_residual']):.1f} deg; pelvis->chest rotation from bind, max total "
                 f"old {max(tw['old_pelvis_chest_total']):.1f} / new {max(tw['new_pelvis_chest_total']):.1f}"
                 + (f" / release {max(tw['release_pelvis_chest_total']):.1f}" if 'release_pelvis_chest_total' in tw else '') +
                 f" deg; twist about the spine axis old {min(tw['old_pelvis_chest_twist']):.0f}..{max(tw['old_pelvis_chest_twist']):.0f}"
                 f" / new {min(tw['new_pelvis_chest_twist']):.0f}..{max(tw['new_pelvis_chest_twist']):.0f}"
                 + (f" / release {min(tw['release_pelvis_chest_twist']):.0f}..{max(tw['release_pelvis_chest_twist']):.0f}" if 'release_pelvis_chest_twist' in tw else '') + ' deg')
        o += ['', line, '']
        o.append('IK target to hand distance (in), old mean/max -> new mean/max: ' + '; '.join(
            f"{k} {v['old_mean']:.1f}/{v['old_max']:.1f} -> {v['new_mean']:.1f}/{v['new_max']:.1f}" for k, v in R['ik'].items()))
        new_j = [j for j in R['jumps'] if abs(j['deg'] - j['old_deg']) > 15]
        inh = sorted({j['bone'] for j in R['jumps'] if abs(j['deg'] - j['old_deg']) <= 15})
        o.append(f"\nsign flips between neighbouring keys: {len(R['sign_flips'])}" +
                 (' (' + ', '.join(f"{x['bone']}@{x['frame']}" for x in R['sign_flips']) + ')' if R['sign_flips'] else '') +
                 f"; rotation jumps > {jump:g} deg not present in the old throw (differ by > 15 deg): " +
                 (', '.join(f"{j['bone']}@{j['frame']} {j['space']} {j['deg']} (old {j['old_deg']})" for j in new_j) or 'none') +
                 f"; bones with jumps > {jump:g} deg inherited from the old throw: " + (', '.join(inh) or 'none'))
        o.append('')
    # ranking across clips, non-leg bones
    agg = {}
    for clip, R in rep['clips'].items():
        for b, v in R['bones'].items():
            if v['group'] in ('legs / pelvis / root',): continue
            a = agg.setdefault(b, {'rot': 0, 'pos': 0, 'clip': None, 'v': v})
            if v['rot'] > a['rot']: a.update(rot=v['rot'], clip=clip, v=v)
            a['pos'] = max(a['pos'], v['pos'])
    o += ['## Ranking: upper-body / accessory bones, worst over all clips', '',
          '| bone | group | rot | pos | clip | bone from | parent | parent from |', '|---|---|---:|---:|---|---|---|---|']
    for b, a in sorted(agg.items(), key=lambda x: -x[1]['rot'])[:top]:
        s, p, ps = a['v']['src']
        o.append(f"| {b} | {a['v']['group']} | {a['rot']:.1f} | {a['pos']:.2f} | {a['clip']} | {s} | {p} | {ps} |")
    return '\n'.join(o) + '\n'

if __name__ == '__main__':
    main()

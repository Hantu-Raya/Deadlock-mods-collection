# Checks the built Shiv VPK against the live game. Exits 1 on any failure.   python verify.py [vpk]
import subprocess, sys, re, math, os
sys.path.insert(0, os.path.dirname(__file__)); from skel_cmp import sk
W = 'D:/shiv_port'; S2V = 'D:/gigawatt_port/cli/Source2Viewer-CLI.exe'
GAME = subprocess.run(['node', os.path.dirname(os.path.abspath(__file__)) + '/../..' + '/tools/source2/where.js', 'gamePak'], capture_output=True, text=True, check=True).stdout.strip()
VPK = sys.argv[1] if len(sys.argv) > 1 else f'{W}/out/pak01_dir.vpk'
HERO = 'models/heroes_staging/shiv'; M = f'{HERO}/shiv.vmdl_c'
GRAPH = 'animgraphs/animgraph2/hero/shiv/shiv_abilitymask.vnmgraph_c'
CLIPS = ['shiv_dagger', 'shiv_dagger_n', 'shiv_dagger_s', 'shiv_dagger_e', 'shiv_dagger_w', 'shiv_dagger_crouch', 'shiv_dagger_slide', 'shiv_dagger_inair']
THROW = os.environ.get('SHIV_THROW') or 'live'   # see build.ps1
CAST = os.environ.get('SHIV_CAST') or 'hairspray'   # see build.ps1
CAST_CLIPS = [f'{HERO}/clips/{c}.vnmclip_c' for c in ('cast_start', 'cast_end')] if CAST == 'hairspray' else []
def run(*a): return subprocess.run([S2V, *a], capture_output=True, text=True, encoding='utf8', errors='replace').stdout
fails = []
open(f'{W}/v_port.txt', 'w', encoding='utf8').write(run('-i', VPK, '-f', M, '-b', 'DATA'))
open(f'{W}/v_game.txt', 'w', encoding='utf8').write(run('-i', GAME, '-f', M, '-b', 'DATA'))
p, g = sk(f'{W}/v_port.txt'), sk(f'{W}/v_game.txt')
# 1. skeleton identical to the game's (same bones, bind pose, parents; nothing added)
if set(g) != set(p): fails.append(f'bone set differs: missing {sorted(set(g)-set(p))[:8]} extra {sorted(set(p)-set(g))[:8]}')
bad = [k for k in g if k in p and (math.dist(p[k][0], g[k][0]) > 0.01 or p[k][2] != g[k][2]
       or 1 - abs(sum(a*b for a, b in zip(p[k][1], g[k][1]))) > 1e-4)]
if bad: fails.append(f'bind pose/parent mismatch: {bad[:10]}')
# 2. AnimGraph 2 references, attachments, cloth ropes as in the game model
rerl = set(re.findall(r'"([^"]+)"', run('-i', VPK, '-f', M, '-b', 'RERL')))
for need in [f'{HERO}/shiv.vnmskel', 'animgraphs/animgraph2/hero/hero.vnmgraph+shiv.vnmgraph']:
    if need not in rerl: fails.append('missing ref ' + need)
def ctrl(vpk):
    ph = run('-i', vpk, '-f', M, '-b', 'PHYS'); i = ph.find('m_CtrlName')
    return set(re.findall(r'"([^"]+)"', ph[i:ph.find(']', i)])) if i >= 0 else set()
cp, cg = ctrl(VPK), ctrl(GAME)
if cp != cg: fails.append(f'cloth/rope nodes differ from game: {sorted(cp ^ cg)[:8]}')
# 3. files: hero folder (+ the one graph in variants mode); every referenced old material packed, float params typed as floats
files = {l.split()[0] for l in run('-i', VPK, '-l').splitlines() if l.strip()}
outside = [f for f in files if not f.startswith(HERO + '/') and not (THROW == 'variants' and f == GRAPH)]
if outside: fails.append(f'unexpected files: {outside[:5]}')
# skeleton: shipped only with SHIV_CAST=hairspray, and then equal to the game's except the widened cast mask
SKEL = f'{HERO}/shiv.vnmskel_c'
if CAST != 'hairspray' and SKEL in files: fails.append('vnmskel_c must not be shipped unless SHIV_CAST=hairspray')
if CAST == 'hairspray':
    if SKEL not in files: fails.append('SHIV_CAST=hairspray needs the skeleton with the widened cast mask')
    else:
        import kv3, bloodletting as BLT
        def skel(vpk):
            d = run('-i', vpk, '-f', SKEL, '-b', 'DATA'); return kv3.loads(d[d.find('<!--'):])[1]
        ms, gs = skel(VPK), skel(GAME)
        for k in gs:
            if k in ('m_maskDefinitions', 'm_nSpecialDependencyHash'): continue
            a, b = ms.get(k), gs[k]
            if k.endswith('ReferencePose'):
                fa = [float(x) for row in a for x in row]; fb = [float(x) for row in b for x in row]
                if len(fa) != len(fb) or max(abs(x - y) for x, y in zip(fa, fb)) > 1e-3: fails.append(f'skeleton {k} differs from the game')
            elif repr(a) != repr(b): fails.append(f'skeleton {k} differs from the game')
        mm, gm = ms['m_maskDefinitions'], gs['m_maskDefinitions']
        if [m['m_ID'] for m in mm] != [m['m_ID'] for m in gm]: fails.append('skeleton mask list/order differs from the game')
        else:
            for m, g in zip(mm, gm):
                wl = lambda d: dict(zip(d['m_primaryWeightList']['m_boneIDs'], map(float, d['m_primaryWeightList']['m_weights'])))
                want = BLT.widened_mask(wl(g)) if g['m_ID'] == BLT.MASK_ID else wl(g)
                if wl(m) != want or repr(m.get('m_secondaryWeightLists')) != repr(g.get('m_secondaryWeightLists')):
                    fails.append(f'skeleton mask {m["m_ID"]} is not the expected one')
                if g['m_ID'] == BLT.MASK_ID:
                    missing = sorted(set(wl(m)) - set(ms['m_boneIDs']))
                    if missing: fails.append(f'skeleton mask {BLT.MASK_ID} names bones the skeleton lacks: {missing[:5]}')
mats = [r for r in rerl if r.endswith('.vmat')]
gamefiles = {l.split()[0] for l in run('-i', GAME, '-l').splitlines() if l.strip()}
for r in mats:
    if not r.startswith(f'{HERO}/materials/old/'):
        # the release 'ultimate' material group still names the game's own *_ult materials
        if r + '_c' not in gamefiles: fails.append('material neither old nor in the game: ' + r)
        continue
    if r + '_c' not in files: fails.append('vmat not packed ' + r); continue
    ints = re.findall(r'm_name = "(g_fl?[A-Z]\w*)"\s*m_nValue', run('-i', VPK, '-f', r + '_c', '-b', 'DATA'))
    if ints: fails.append(f'{r}: float params stored as int {ints[:3]}')
# 4. dagger throw
packed_clips = sorted(f for f in files if f.endswith('.vnmclip_c'))
if THROW == 'live':
    # Online the server streams Shiv's pose as indices into the STOCK graphs' clip lists; any edited graph or
    # extra clip shifts them (wrong clips / A-pose). Only replace clips the game already has.
    if any(f.startswith('animgraphs/') for f in files): fails.append('live build must not ship a graph')
    want = sorted([f'{HERO}/clips/shiv_dagger.vnmclip_c'] + CAST_CLIPS)
    if packed_clips != want: fails.append(f'live build clips: {packed_clips}')
    new = [f for f in files if f.endswith(('.vnmclip_c', '.vnmgraph_c')) and f not in gamefiles]
    if new: fails.append(f'animation files the game does not have: {new[:5]}')
else:
    if GRAPH not in files: fails.append('graph not packed')
    gd = run('-i', VPK, '-f', GRAPH, '-b', 'DATA')
    for c in CLIPS:
        if f'{HERO}/clips/{c}.vnmclip_c' not in files: fails.append(f'clip not packed: {c}')
        if f'{HERO}/clips/{c}.vnmclip"' not in gd: fails.append(f'graph does not reference clip: {c}')
# 5. Bloodletting (hairspray): the stock quick-cast clips, replaced. The server samples them by its own copies, so
# everything but the pose data must equal the game's clip: skeleton, frame count, length, sync track, additive
# flag, events. Root motion: ours is none; the stock clips drift by < 0.001 units and return to 0, so the root
# motion must have the same total delta and stay within 0.01 of no motion on every frame, in both.
IDENT = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
def clip_meta(vpk, c):
    d = run('-i', vpk, '-f', c, '-b', 'DATA'); t = d[d.find('m_secondaryAnimations'):]
    i, j = t.find('m_rootMotion'), t.find('m_bIsAdditive')
    if min(i, j) < 0: return None
    rm = t[i:j]; num = lambda s: [float(x) for x in re.findall(r'-?\d+\.?\d*(?:e-?\d+)?', s)]
    tr = num(rm[rm.find('m_transforms'):rm.find('m_nNumFrames')])
    drift = max(abs(v - IDENT[k % 8]) for k, v in enumerate(tr))
    head = re.findall(r'^\t(m_skeleton|m_nNumFrames|m_flDuration) = (.+)$', d, re.M)
    return head, t[:i] + t[j:], num(rm[rm.find('m_totalDelta'):]), drift
for c in CAST_CLIPS:
    if c not in files: fails.append(f'cast clip not packed: {c}'); continue
    mine, game = clip_meta(VPK, c), clip_meta(GAME, c)
    if not mine or not game: fails.append(f'{c}: could not read the clip data'); continue
    if mine[:3] != game[:3] or max(mine[3], game[3]) > 0.01:
        fails.append(f'{c}: differs from the game clip outside the pose data: {mine[0]} drift {mine[3]} vs {game[0]} drift {game[3]}')
if CAST == 'stock' and any(f.endswith(('/cast_start.vnmclip_c', '/cast_end.vnmclip_c')) for f in files):
    fails.append('SHIV_CAST=stock but cast clips are packed')
# 6. live dagger throw: the shipped shiv_dagger must carry the stock clip's events (transition window at the same
# share of the clip, nothing else) and the old throw's poses 1:1 (decompiled from the pak, compared in the pelvis frame
# with the old sequence scaled by 1.2481; the clip compression leaves ~0.25 deg / 0.1 in).
if THROW == 'live':
    slot = os.environ.get('SHIV_THROW_CLIP') or 'inair'
    DC = f'{HERO}/clips/shiv_dagger.vnmclip_c'
    def evs(vpk):
        d = run('-i', vpk, '-f', DC, '-b', 'DATA'); e = d[d.find('m_events'):]
        return [(c, float(s), float(du)) for c, s, du in re.findall(
            r'_class = "(\w+)"\s*m_flStartTime = \s*\{\s*m_flValue = ([\d.]+)\s*\}\s*m_flDuration = \s*\{\s*m_flValue = ([\d.]+)', e)]
    me, ge = evs(VPK), evs(GAME)
    if len(me) != len(ge) or any(a[0] != b[0] or abs(a[1] - b[1]) > 1e-3 or abs(a[2] - b[2]) > 1e-3 for a, b in zip(me, ge)):
        fails.append(f'shiv_dagger events differ from the stock clip: {me} vs {ge}')
    import tempfile, numpy as np, convert_anims as CA
    tmp = tempfile.mkdtemp()
    run('-i', VPK, '-f', DC, '-d', '-o', tmp)
    shipped = [os.path.join(r, f) for r, _, fs in os.walk(tmp) for f in fs if f.endswith('.dmx')]
    if len(shipped) != 1: fails.append(f'shiv_dagger: could not decompile its animation ({shipped})')
    else:
        def load(path, scale):
            d = CA.DM.load(path); Hx = CA.hier(d); c = CA.channels(d)
            n = int(round(float(d.root['animationList']['animations'][0]['timeFrame']['duration']) * CA.FPS)) + 1
            v = {}
            for (b, at), (tt, vv) in c.items():
                if b not in Hx: continue
                s = [vv[min(range(len(tt)), key=lambda k: abs(tt[k] - f / CA.FPS))] for f in range(n)]
                v[(b, at)] = [tuple(x * scale for x in q) for q in s] if at == 'position' else s
            return Hx, v, n
        def pelvis_frame(Hx, v, f):
            kids = {}; P, Q = {}, {}
            for b, (pa, _, _) in Hx.items(): kids.setdefault(pa, []).append(b)
            def rec(b, pp, pq):
                lp = np.array(v[(b, 'position')][f] if (b, 'position') in v else Hx[b][1], float)
                lq = CA.qnorm(v[(b, 'orientation')][f] if (b, 'orientation') in v else Hx[b][2])
                P[b], Q[b] = (lp, lq) if pp is None else (pp + np.array(CA.qrot(pq, lp)), CA.qnorm(CA.qmul(pq, lq)))
                for c in kids.get(b, []): rec(c, P[b], Q[b])
            for r in kids[None]: rec(r, None, None)
            iq = CA.qinv(Q['pelvis'])
            return {b: (CA.qmul(iq, Q[b]), np.array(CA.qrot(iq, P[b] - P['pelvis']))) for b in P if b != 'root_motion'}
        old_path = CA.OLD + ('' if slot == 'stand' else '_crouch' if slot in ('crouch', 'slide') else f'_{slot}') + '.dmx'
        Ho, Vo, no = load(old_path, CA.SCALE); Hn, Vn, nn = load(shipped[0], 1.0)
        gn = int(re.search(r'm_nNumFrames = (\d+)', run('-i', GAME, '-f', DC, '-b', 'DATA')).group(1))
        if nn != gn: fails.append(f'shiv_dagger has {nn} frames, the stock clip {gn}')
        if slot in ('crouch', 'slide'):
            print(f'shiv_dagger: {slot} is a merged clip; 1:1 pose check skipped')
        else:
            wr = wp = 0.0
            for f in range(min(nn, no)):
                a, b = pelvis_frame(Ho, Vo, f), pelvis_frame(Hn, Vn, f)
                for k in set(a) & set(b):
                    wr = max(wr, CA.qangle(CA.qmul(CA.qinv(a[k][0]), b[k][0]))); wp = max(wp, float(np.linalg.norm(a[k][1] - b[k][1])))
            print(f'shiv_dagger vs old throw ({slot}): frames 0-{min(nn, no) - 1} of {no}, worst {wr:.2f} deg / {wp:.3f} in')
            if wr > 1.0 or wp > 0.25: fails.append(f'shiv_dagger is not the old {slot} throw 1:1: {wr:.2f} deg / {wp:.3f} in')
print('bones', len(p), 'rope nodes', len(cp), 'materials', len(mats), 'files', len(files))
print('FAIL' if fails else 'PASS', *fails, sep='\n')
sys.exit(1 if fails else 0)

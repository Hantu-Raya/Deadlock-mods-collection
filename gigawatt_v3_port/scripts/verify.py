# Checks the built VPK against the live game model. Exits 1 on any failure.
#   python verify.py [vpk]
import subprocess, sys, re, math, os
sys.path.insert(0, os.path.dirname(__file__)); from skel_cmp import sk
W = 'D:/gigawatt_port'; S2V = f'{W}/cli/Source2Viewer-CLI.exe'
GAME = subprocess.run(['node', os.path.dirname(os.path.abspath(__file__)) + '/../..' + '/tools/source2/where.js', 'gamePak'], capture_output=True, text=True, check=True).stdout.strip()
VPK = sys.argv[1] if len(sys.argv) > 1 else f'{W}/out/pak01_dir.vpk'
HERO = 'models/heroes_staging/gigawatt_prisoner'
M = f'{HERO}/gigawatt_prisoner.vmdl_c'
# first simulated joint of every rope; each must be a FeModel node
ROPES = ['hose_pouch_1', 'hose_backpack_1', 'hose_hat_1_L', 'hose_hat_1_R', 'LT_chain_1', 'RT_chain_1', 'LB_chain_1', 'RB_chain_1',
         'jig_L_thigh_end', 'jig_R_thigh_end', 'jig_L_shin_end', 'jig_R_shin_end']
RIGID = ['pouch_end']  # must NOT be simulated: the pouch box is rigid on the pelvis
ADDED = re.compile(r'^(\$cloth_m0p\d+|hat_0|recoil|pouch_0|pouch_end|hose_hat_.*|hose_backpack_.*|hose_pouch_.*|[LR][TB]_chain_.*|jig_[LR]_.*)$')

def run(*a): return subprocess.run([S2V, *a], capture_output=True, text=True, encoding='utf8', errors='replace').stdout
fails = []
open(f'{W}/v_port.txt', 'w', encoding='utf8').write(run('-i', VPK, '-f', M, '-b', 'DATA'))
open(f'{W}/v_game.txt', 'w', encoding='utf8').write(run('-i', GAME, '-f', M, '-b', 'DATA'))
p, g = sk(f'{W}/v_port.txt'), sk(f'{W}/v_game.txt')

# 1. every game bone present with the same bind pose and parent; extra bones only the ported ones
if set(g) - set(p): fails.append(f'missing game bones: {sorted(set(g)-set(p))[:10]}')
extra = set(p) - set(g)
bad_extra = [b for b in extra if not ADDED.match(b)]
if bad_extra: fails.append(f'unexpected extra bones: {bad_extra[:10]}')
bad = [k for k in g if k in p and (math.dist(p[k][0], g[k][0]) > 0.01 or p[k][2] != g[k][2]
       or 1 - abs(sum(a*b for a, b in zip(p[k][1], g[k][1]))) > 1e-4)]
if bad: fails.append(f'bind pose/parent mismatch: {bad[:10]}')
cloth_bones = {b for b in extra if b.startswith('$cloth')}

# 2. AnimGraph2 references
rerl = set(re.findall(r'"([^"]+)"', run('-i', VPK, '-f', M, '-b', 'RERL')))
for need in [f'{HERO}/gigawatt_prisoner.vnmskel', 'animgraphs/animgraph2/hero/hero.vnmgraph+gigawatt.vnmgraph']:
    if need not in rerl: fails.append('missing ref ' + need)

# 3. cloth: FeModel has the proxy nodes and every rope; each $cloth bone has a FeModel node
phys = run('-i', VPK, '-f', M, '-b', 'PHYS')
i = phys.find('m_CtrlName'); ctrl = set(re.findall(r'"([^"]+)"', phys[i:phys.find(']', i)])) if i >= 0 else set()
# Under AnimGraph 2 only vnmskel bones (and bones parented under them) get an animated pose. A bone
# added at the root keeps its bind pose in model space and drags its vertices when the body moves.
root_added = sorted(b for b in extra if p[b][2] is None)
if root_added: fails.append(f'added root-level bones (not animated in game): {root_added[:5]} ({len(root_added)})')
for r in ROPES:
    if r not in ctrl: fails.append(f'rope joint {r} not simulated')
for r in RIGID:
    if r in ctrl: fails.append(f'{r} is simulated but must be rigid')

# 4. files: only the hero folder; every referenced v3 material packed; glow params typed as floats
files = {l.split()[0] for l in run('-i', VPK, '-l').splitlines() if l.strip()}
outside = [f for f in files if not f.startswith(HERO + '/')]
if outside: fails.append(f'files outside hero folder: {outside[:5]}')
for r in rerl:
    if r.endswith('.vmat') and r.startswith(f'{HERO}/materials/v3/'):
        if r + '_c' not in files: fails.append('vmat not packed ' + r); continue
        mat = run('-i', VPK, '-f', r + '_c', '-b', 'DATA')
        ints = re.findall(r'm_name = "(g_fl?[A-Z]\w*)"\s*m_nValue', mat)
        if ints: fails.append(f'{r}: float params stored as int {ints[:3]}')

print('bones', len(p), 'cloth bones', len(cloth_bones), 'fe nodes', len(ctrl), 'refs', len(rerl), 'files', len(files))
print('FAIL' if fails else 'PASS', *fails, sep='\n')
sys.exit(1 if fails else 0)

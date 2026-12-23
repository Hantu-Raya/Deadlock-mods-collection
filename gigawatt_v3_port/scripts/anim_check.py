# Plays every animation on the built model and on the live game model (glTF export, Blender) and
# fails if any of our meshes stretches more than the game model does in the same animation.
#   python anim_check.py [vpk]        (exit 1 on failure; ~4 min)
import subprocess, sys, json, os
W = 'D:/gigawatt_port'; S2V = f'{W}/cli/Source2Viewer-CLI.exe'; BL = 'E:/blender-5.3.0-beta/blender.exe'
GAME = subprocess.run(['node', os.path.dirname(os.path.abspath(__file__)) + '/../..' + '/tools/source2/where.js', 'citadel'], capture_output=True, text=True, check=True).stdout.strip()
VPK = sys.argv[1] if len(sys.argv) > 1 else f'{W}/out/pak01_dir.vpk'
M = 'models/heroes_staging/gigawatt_prisoner/gigawatt_prisoner.vmdl_c'
SCAN = os.path.join(os.path.dirname(__file__), 'stretch_scan.py')
TOL = 0.15  # metres of extra edge elongation allowed over the game model
def scan(vpk, tag, game_flag):
    glb, js = f'{W}/gltf_anim/{tag}.glb', f'{W}/stretch_{tag}.json'
    if tag == 'game' and os.path.exists(js): return json.load(open(js))
    args = [S2V, '-i', vpk, '-f', M, '-o', glb, '--gltf_export_format', 'glb', '--gltf_export_animations', '-q']
    subprocess.run(args + (['--game', GAME] if game_flag else []), capture_output=True)
    subprocess.run([BL, '-b', '--python-exit-code', '1', '--python', SCAN, '--', glb, js], capture_output=True, check=True)
    return json.load(open(js))
g = scan(f'{GAME}/pak01_dir.vpk', 'game', False)
p = scan(VPK, 'port', True)
bad = []
for a, meshes in p.items():
    gm = max((v[1] for v in g.get(a, {}).values()), default=0.0)
    for m, (_, mx, f) in meshes.items():
        if mx > gm + TOL: bad.append((mx - gm, mx, gm, m, f, a))
bad.sort(reverse=True)
print(f'animations {len(p)}; over tolerance: {len(bad)}')
for r in bad[:15]: print('  +%.2f m (ours %.2f, game %.2f) %s frame %d %s' % r)
print('FAIL' if bad else 'PASS'); sys.exit(1 if bad else 0)

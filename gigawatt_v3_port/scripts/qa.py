"""One-command QA for a built VPK. Run after build.ps1 and before installing.

  python qa.py [vpk] [--full]

1. verify.py      skeleton / rope nodes / materials
2. export glTF    with the QA poses (Source2Viewer-CLI)
3. see-through    waist holes, game-like per-material culling (seethru_scan.py + seethru_count.py)
4. pose sheet     textured renders of the QA poses -> ../preview_qa.jpg (look at it!)
5. --full         anim_check.py over all 382 animations (~4 min)
Exit code is non-zero if a step fails.
"""
import subprocess, sys, os, shutil
from pathlib import Path
HERE = Path(__file__).parent; WORK = Path('D:/gigawatt_port')
BLENDER = 'E:/blender-5.3.0-beta/blender.exe'; S2V = str(WORK / 'cli/Source2Viewer-CLI.exe')
GAME = subprocess.run(['node', str(HERE.resolve().parents[1]) + '/tools/source2/where.js', 'citadel'], capture_output=True, text=True, check=True).stdout.strip()
MDL = 'models/heroes_staging/gigawatt_prisoner/gigawatt_prisoner.vmdl_c'
POSES = ['primary_idle:0', 'primary_crouch_idle:0', 'primary_crouch_walk_n:6', 'primary_run_n:6',
         'jump_in_air_loop:0', 'primary_sprint_n:6', 'melee_slide_kick_hit:12', 'ladder_climb_up:6']
args = [a for a in sys.argv[1:] if not a.startswith('--')]
vpk = args[0] if args else str(WORK / 'out/pak01_dir.vpk')
def run(cmd, env=None, quiet=False):
    r = subprocess.run(cmd, capture_output=True, text=True, errors='ignore', env={**os.environ, **(env or {})})
    out = r.stdout + r.stderr
    if r.returncode: print(out[-1500:]); sys.exit(f'FAILED: {cmd[0]} {cmd[1] if len(cmd) > 1 else ""}')
    return out
print('1 verify      ', run([sys.executable, str(HERE / 'verify.py'), vpk]).strip().splitlines()[-1])
g = WORK / 'qa_gltf'; shutil.rmtree(g, ignore_errors=True)
run([S2V, '-i', vpk, '-f', MDL, '-o', str(g / 'p.glb'), '--gltf_export_format', 'glb', '--gltf_export_materials',
     '--gltf_animation_list', ','.join(p.split(':')[0] for p in POSES), '--game', GAME])
print('2 export       ok')
st = WORK / 'renders/st'; st.mkdir(parents=True, exist_ok=True)
out = run([BLENDER, '-b', '--python', str(HERE / 'seethru_scan.py'), '--', str(g / 'p.glb'), str(st / 'qa'), 'REST:0'] + POSES,
          env={'TWOSIDED': 'gigawattnewtextuer,gigawattnewpants'})
if 'DONE' not in out: print(out[-1500:]); sys.exit('FAILED: seethru_scan')
print('3 see-through ', run([sys.executable, str(HERE / 'seethru_count.py'), 'qa']).strip().replace('\n', '\n               '))
q = WORK / 'renders/qa'; shutil.rmtree(q, ignore_errors=True); q.mkdir(parents=True)
out = run([BLENDER, '-b', '--python', str(HERE / 'pose_sheet.py'), '--', str(g / 'p.glb'), str(q / 'p')] + POSES)
if 'DONE' not in out: print(out[-1500:]); sys.exit('FAILED: pose_sheet')
from PIL import Image
s = 360; W = Image.new('RGB', (s * 4, s * len(POSES)))
for r, p in enumerate(POSES):
    for c, y in enumerate((0, 90, 180, 270)):
        W.paste(Image.open(q / f'p_{p.split(":")[0]}_{y}.png').convert('RGB').resize((s, s)), (c * s, r * s))
sheet = HERE.parent / 'preview_qa.jpg'; W.save(sheet, quality=88); print('4 pose sheet   ', sheet)
if '--full' in sys.argv:
    (WORK / 'stretch_port.json').unlink(missing_ok=True)
    print('5 anim check  ', run([sys.executable, str(HERE / 'anim_check.py')]).strip().splitlines()[-1])

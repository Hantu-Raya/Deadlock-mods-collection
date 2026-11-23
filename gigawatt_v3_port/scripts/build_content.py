# Writes the CSDK13 addon content: materials, the merged .vmdl, and the source DMX files it references.
import os, re, shutil, glob, copy, sys
sys.path.insert(0, os.path.dirname(__file__))
import kv3

ROOT = 'D:/gigawatt_port'
CSDK = 'D:/Reduced_CSDK_13'
ADDON = f'{CSDK}/content/citadel_addons/gigawatt_v3_port'
HERO = 'models/heroes_staging/gigawatt_prisoner'
MATDIR = f'{HERO}/materials/v3'
SCALE = 1.2  # old model -> prisoner size (pelvis and head height ratio)

shutil.rmtree(f'{ADDON}/{HERO}/dmx/anims', ignore_errors=True)

# ---------- materials ----------------------------------------------------------------------------
shutil.rmtree(f'{ADDON}/{MATDIR}', ignore_errors=True); os.makedirs(f'{ADDON}/{MATDIR}')
shutil.rmtree(f'{ADDON}/materials', ignore_errors=True)
srcmats = [f for f in glob.glob(f'{ROOT}/old_decomp/models/heroes_custom/gigawatt_v3/materials/*.vmat')
           if 'gigawatt_prisoner' not in os.path.basename(f)]
srcmats += [f'{ROOT}/old_decomp/models/heroes_custom/gigawatt/materials/{n}.vmat' for n in ('gigawatt_gun', 'gigawatt_swatches')]
srcmats += [f'{ROOT}/game_decomp/models/props_gameplay/materials/zip_tower_orange_glow.vmat']
# Current pbr.vfx renamed the edge mask slot to the rim light mask.
RENAMED_KEYS = {'TextureEdgeMask1': 'TextureRimLightMask1'}
missing = []

def in_csdk(p):
    return os.path.exists(f'{CSDK}/content/core/{p}') or os.path.exists(f'{CSDK}/content/citadel/{p}')

def relocate(m):
    p = m.group(1)
    if in_csdk(p):
        return f'"{p}"'
    src = f'{ROOT}/old_decomp/{p}'
    if not os.path.exists(src): src = f'{ROOT}/game_decomp/{p}'
    newp = f'{MATDIR}/{os.path.basename(p)}'
    if os.path.exists(src): shutil.copy(src, f'{ADDON}/{newp}')
    else: missing.append(p)
    return f'"{newp}"'

def float_param(m):
    # The decompiler writes whole floats as "3". CSDK13 then stores them as int params, which the
    # shader ignores (self-illum scale fell back to its default). Force a decimal point.
    key, val = m.group(1), m.group(2)
    return f'"{key}"\t"{float(val):.6f}"'

for vm in srcmats:
    t = open(vm, encoding='utf8').read()
    t = re.sub(r'\n\t"Compiled Textures"\n\t\{.*?\n\t\}', '', t, flags=re.S)
    t = re.sub(r'"((?:models|materials)/[^"]+\.(?:png|tga|jpg|psd))"', relocate, t)
    t = re.sub(r'"(g_fl?[A-Z][A-Za-z0-9_]*)"\t"(-?\d+(?:\.\d+)?)"', float_param, t)
    for a, b in RENAMED_KEYS.items():
        t = t.replace(f'"{a}"', f'"{b}"')
    if os.path.basename(vm) == 'gigawattnewpants.vmat' and '"F_RENDER_BACKFACES"' not in t:
        # The pants are an open tube; draw their inside too, so a gap at the waist shows fabric, not a hole.
        t = t.replace('"shader"\t"pbr.vfx"', '"shader"\t"pbr.vfx"\n\t"F_RENDER_BACKFACES"\t"1"', 1)
    open(f'{ADDON}/{MATDIR}/{os.path.basename(vm)}', 'w', encoding='utf8').write(t)
print('VMATS', len(srcmats), 'MISSING', sorted(set(missing)))

# ---------- vmdl ---------------------------------------------------------------------------------
header, N = kv3.loads(open(f'{ROOT}/new_decomp/{HERO}/gigawatt_prisoner.vmdl', encoding='utf8').read())
_, O = kv3.loads(open(f'{ROOT}/old_decomp/models/heroes_custom/gigawatt_v3/gigawatt_v3.vmdl', encoding='utf8').read())
nodes = N['rootNode']['children']
def node(root, cls): return next(c for c in root['rootNode']['children'] if c['_class'] == cls)
def replace(cls, new):
    nodes[[c['_class'] for c in nodes].index(cls)] = new

LODN = ('', '_lod1', '_lod2', '_lod3')
LOD_SWITCH = (0.0, 15.0, 35.0, 50.0)  # the old model's thresholds
MESHES = [(f'body{l}', f'{HERO}/dmx/v3_body{l}.dmx') for l in LODN] + \
         [(f'gun{l}', f'{HERO}/dmx/v3_gun{l}.dmx') for l in LODN] + \
         [('cloth', f'{HERO}/dmx/v3_cloth.dmx'), ('skeleton', f'{HERO}/gigawatt_prisoner_skeleton2.dmx')]
replace('RenderMeshList', {'_class': 'RenderMeshList', 'children': [
    {'_class': 'RenderMeshFile', 'name': n, 'filename': f} for n, f in MESHES]})
def choice(name, meshes): return {'_class': 'BodyGroupChoice', 'name': name, 'meshes': meshes}
def lods(*parts): return [f'{p}{l}' for l in LODN for p in parts]
replace('BodyGroupList', {'_class': 'BodyGroupList', 'children': [{
    '_class': 'BodyGroup', 'name': 'DEFAULT', 'children': [
        choice('BASE', lods('body', 'gun') + ['cloth']), choice('NO_GUN', lods('body') + ['cloth']),
        choice('NO_GUN_AND_SKELETON', ['skeleton'])], 'hidden_in_tools': False}]})
# The cloth and the x-ray skeleton have one LOD and are shown at every distance.
replace('LODGroupList', {'_class': 'LODGroupList', 'children': [{
    '_class': 'LODGroup', 'switch_threshold': s,
    'mesh_references': [{'mesh_name': n} for n in (f'body{l}', f'gun{l}', 'cloth', 'skeleton')]}
    for l, s in zip(LODN, LOD_SWITCH)]})

# Cloth proxy (pants): OFF. The compiler turns proxy vertices into root-level $cloth_m0pN bones. In game
# the AnimGraph 2 pose only covers vnmskel bones and bones parented under them, so those root-level bones
# keep their bind pose in model space: the pinned rows and the animated goals stay at the standing pose
# and the pants stretch on crouch/jump/aim (seen in game 2026-11-14). The pants follow the legs instead.
PANTS_CLOTH = False
proxy = copy.deepcopy(node(O, 'ClothProxyMeshList'))
pf = next(kv3.walk(proxy, 'ClothProxyMeshFile'))
pf['filename'] = f'{HERO}/dmx/v3_cloth_proxy.dmx'

# Softbody: the old ClothParams, rope chains and collision capsules (scaled to prisoner size), the
# gun chains as new ropes, and the prisoner's wind/stiffen effects that its animation events trigger.
old_sb = copy.deepcopy(node(O, 'Softbody'))
new_sb = node(N, 'Softbody')
for cap in kv3.walk(old_sb, 'ClothShapeCapsule'):
    for k in ('radius0', 'radius1'): cap[k] = round(cap[k] * SCALE, 4)
    for k in ('point0', 'point1'): cap[k] = [round(x * SCALE, 4) for x in cap[k]]
chains = list(kv3.walk(old_sb, 'ClothChain'))
for ch in chains:
    for j in ch['chain']['joints']:
        for k in ('collision_radius', 'stray_radius', 'extrude_radius'):
            j[k] = round(j[k] * SCALE, 4)
folder = next(c for c in old_sb['children'] if c['_class'] == 'Folder')
# The pouch itself stays rigid on the pelvis. The old model swung it as a rope (pouch_0 -> pouch_end), and
# hose_pouch_0 is a child of pouch_0, so the whole box rocked with its hose (in-game report 2026-11-14).
pouch = next(c for c in chains if c['name'] == 'pouch_0')
folder['children'] = [c for c in folder['children'] if c.get('name') != 'pouch_0']
# Pants wobble: four pendulums (hip and knee of each leg), see retarget.py. Same settings as the old pouch
# rope: root pinned and free to rotate, end simulated. The end joint does not collide (it sits beside the
# leg capsule, and a collision would hold the pants off the leg).
JIG_GOAL = 0.35
for s in 'LR':
    for part in ('thigh', 'shin'):
        ch = copy.deepcopy(pouch); r = f'jig_{s}_{part}'
        ch['name'] = ch['root_bone'] = r; ch['chain']['selection'] = []
        j0, j1 = ch['chain']['joints']
        j0['joint_name'] = r; j1['joint_name'] = r + '_end'; j1['joint_parent'] = r
        j1['goal_strength'] = JIG_GOAL; j1['collision_radius'] = 0.0
        folder['children'].append(ch)
chains = [c for c in chains if c['name'] != 'pouch_0']
template = next(c for c in chains if c['name'] == 'hose_backpack_0')
for side in ('LT', 'RT', 'LB', 'RB'):
    names = [f'{side}_chain_0', f'{side}_chain_1', f'{side}_chain_2', f'{side}_chain_2_end']
    tj = template['chain']['joints']
    joints = [copy.deepcopy(tj[0]), copy.deepcopy(tj[1]), copy.deepcopy(tj[2]), copy.deepcopy(tj[-1])]
    for i, (j, n) in enumerate(zip(joints, names)):
        j['joint_name'] = n
        if i: j['joint_parent'] = names[i-1]
        else: j.pop('joint_parent', None)
    ch = copy.deepcopy(template); ch['name'] = ch['root_bone'] = names[0]; ch['chain']['joints'] = joints
    ch['chain']['selection'] = []
    folder['children'].append(ch)
# New rope: the hose from the hip pouch up to the backpack (the old model kept it rigid). Same settings
# as the old hat hoses, which are also fixed at both ends: root and end pinned, middle simulated.
hat = next(c for c in chains if c['name'] == 'hose_hat_0_L')
ch = copy.deepcopy(hat); names = ['hose_pouch_0', 'hose_pouch_1', 'hose_pouch_2', 'hose_pouch_end']
ch['name'] = ch['root_bone'] = names[0]; ch['chain']['selection'] = []
ch['chain']['joints'] = [copy.deepcopy(j) for j in hat['chain']['joints'][:4]]
for i, (j, n) in enumerate(zip(ch['chain']['joints'], names)):
    j['joint_name'] = n
    if i: j['joint_parent'] = names[i-1]
    else: j.pop('joint_parent', None)
folder['children'].append(ch)
old_sb['children'] += [copy.deepcopy(c) for c in new_sb['children']
                       if c['_class'] in ('ClothEffectWind', 'ClothEffectStiffen')]
replace('Softbody', old_sb)
if PANTS_CLOTH:
    nodes.insert([c['_class'] for c in nodes].index('Softbody'), proxy)

open(f'{ADDON}/{HERO}/gigawatt_prisoner.vmdl', 'w', encoding='utf8').write(kv3.dumps(header, N))

# ---------- source DMX (animations, physics, skeleton mesh) from the live-game decompile ----------
text = open(f'{ADDON}/{HERO}/gigawatt_prisoner.vmdl', encoding='utf8').read()
ours = {f for n, f in MESHES if n != 'skeleton'} | ({pf['filename']} if PANTS_CLOTH else set())
need = set(re.findall(r'"([^"]+\.dmx)"', text)) - ours
miss = []
for f in need:
    src = f'{ROOT}/new_decomp/{f}'
    if os.path.exists(src):
        os.makedirs(os.path.dirname(f'{ADDON}/{f}'), exist_ok=True); shutil.copy(src, f'{ADDON}/{f}')
    else:
        miss.append(f)
print('VMDL written; chains', [c['name'] for c in kv3.walk(old_sb, 'ClothChain')],
      'copied dmx', len(need) - len(miss), 'missing', miss[:10])

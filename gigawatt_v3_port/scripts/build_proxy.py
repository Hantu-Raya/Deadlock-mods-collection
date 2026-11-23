# Ports old gigawatt_v3 DMX meshes that the glTF route does not carry onto the ported skeleton:
#   - the cloth proxy (pants), keeping every cloth_* vertex map
#   - the LOD1-3 render meshes of the body and the gun
# Positions move from the old rig exactly like retarget.py moves the LOD0 meshes: x1.2 uniform scale,
# then each bone's rest-pose delta (linear blend). Skin weights are remapped to the nearest ancestor
# bone that exists in the exported skeleton. The skeleton and joint list come from the exported
# v3_*.dmx template, so blendindices match the model.
import sys, os, collections
sys.path.insert(0, 'D:/gigawatt_port/tools/bscripts/addons/io_scene_valvesource2')
import datamodel as dm
import numpy as np
import re
ADDED = re.compile(r'^(hat_0|recoil|pouch_0|pouch_end|hose_hat_.*|hose_backpack_.*|hose_pouch_.*|[LR][TB]_chain_.*)$')

SCALE = 1.2
SRC = 'D:/gigawatt_port/old_decomp/models/heroes_custom/gigawatt_v3'
DMX = 'D:/Reduced_CSDK_13/content/citadel_addons/gigawatt_v3_port/models/heroes_staging/gigawatt_prisoner/dmx'
V3 = 'models/heroes_staging/gigawatt_prisoner/materials/v3/'
PROXY_MAT = V3 + 'gigawattnewpants.vmat'

def quat_mat(q):
    x, y, z, w = q
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])

def skeleton(d, scale=1.0):
    """name -> (world 4x4, parent name) from the DmeModel joint hierarchy."""
    out = {}
    def walk(e, parent_world, parent_name):
        for c in e.get('children') or []:
            if c.type != 'DmeJoint':
                continue
            t = c['transform']
            m = np.eye(4); m[:3, :3] = quat_mat(t['orientation']); m[:3, 3] = np.array(t['position']) * scale
            w = parent_world @ m
            out[c.name] = (w, parent_name)
            walk(c, w, c.name)
    walk(d.root['skeleton'], np.eye(4), None)
    return out

def v3_material(mtl):
    # old paths (heroes_custom/..., props_gameplay/...) -> the relocated copy in materials/v3
    return V3 + os.path.basename(mtl.replace('\\', '/'))

def port(old_path, template_path, out_path, name, material=None, rigid_root=None, weights_from_template=False):
    old, tmpl = dm.load(old_path), dm.load(template_path)
    osk, tsk = skeleton(old, SCALE), skeleton(tmpl)
    tjoints = [j.name for j in tmpl.root['model']['jointList']]
    tindex = {n: i for i, n in enumerate(tjoints)}
    def target0(n):
        while n is not None and n not in tindex:
            n = osk[n][1]
        return n or 'pelvis'
    def under(n, root):
        while n is not None and n != root:
            n = tsk[n][1] if n in tsk else None
        return n == root
    def target(n):
        # gun meshes stay rigid on the weapon bone subtree (see retarget.py GUN_ROOT)
        t = target0(n)
        return rigid_root if rigid_root and not under(t, rigid_root) else t
    # Bones added by retarget.py (KEEP) follow their parent rigidly and their Blender rest frame need not
    # match the old DMX frame, so the rest-pose delta comes from the nearest prisoner bone above them.
    def frame(n):
        while n is not None and (n not in tindex or ADDED.match(n)):
            n = osk[n][1]
        return n or 'pelvis'
    delta = {n: tsk[frame(n)][0] @ np.linalg.inv(osk[frame(n)][0]) for n in osk}
    ojoints = [j.name for j in old.root['model']['jointList']]

    ovd = next(e for e in old.elements if e.type == 'DmeVertexData')
    jc = ovd['jointCount']
    bw, bi = list(ovd['blendweights$0']), list(ovd['blendindices$0'])
    pos = np.array([list(p) for p in ovd['position$0']]) * SCALE
    newpos, newbw, newbi = [], [], []
    for v, p in enumerate(pos):
        acc, moved, tot = collections.defaultdict(float), np.zeros(3), 0.0
        for k in range(jc):
            w = bw[v*jc+k]
            if w <= 0:
                continue
            n = ojoints[bi[v*jc+k]]
            moved += w * (delta[n] @ np.append(p, 1.0))[:3]
            acc[target(n)] += w
            tot += w
        newpos.append(moved / tot if tot else p)
        items = sorted(acc.items(), key=lambda x: -x[1])[:jc]
        s = sum(w for _, w in items) or 1.0
        items += [('pelvis', 0.0)] * (jc - len(items))
        newbi += [tindex[n] for n, _ in items]
        newbw += [float(w / s) for _, w in items]

    if weights_from_template:
        # LODs: take each vertex's skin weights from the nearest LOD0 vertex (same rest position to
        # ~0.03 in), so LOD1-3 get the same smoothed / remapped weights as LOD0 from retarget.py.
        from scipy.spatial import cKDTree
        tvd = next(e for e in tmpl.elements if e.type == 'DmeVertexData')
        tjc = tvd['jointCount']
        tpos = np.array([list(p) for p in tvd['position$0']])
        tbi, tbw = list(tvd['blendindices$0']), list(tvd['blendweights$0'])
        _, nn = cKDTree(tpos).query(np.array(newpos))
        newbi, newbw = [], []
        for i in nn:
            row = sorted(zip(tbw[i*tjc:(i+1)*tjc], tbi[i*tjc:(i+1)*tjc]), reverse=True)[:jc]
            row += [(0.0, tindex['pelvis'])] * (jc - len(row))
            s = sum(w for w, _ in row) or 1.0
            newbi += [b for _, b in row]; newbw += [float(w / s) for w, _ in row]
    # Swap the template mesh's vertex data and face sets for the old mesh's.
    vd = next(e for e in tmpl.elements if e.type == 'DmeVertexData')
    for k in list(vd.keys()):
        if k not in ('vertexFormat', 'jointCount', 'flipVCoordinates'):
            del vd[k]
    vd['vertexFormat'] = dm.make_array(list(ovd['vertexFormat']), str)
    vd['jointCount'] = jc
    vd['flipVCoordinates'] = ovd['flipVCoordinates']
    for k in ovd['vertexFormat']:
        for key in (k, k + 'Indices'):
            if key not in ovd:
                continue
            if key == 'position$0':
                vd[key] = dm.make_array([dm.Vector3([float(x) for x in p]) for p in newpos], dm.Vector3)
            elif key == 'blendweights$0':
                vd[key] = dm.make_array(newbw, float)
            elif key == 'blendindices$0':
                vd[key] = dm.make_array(newbi, int)
            else:
                vd[key] = ovd[key]
    mesh = next(e for e in tmpl.elements if e.type == 'DmeMesh')
    mats, sets = {}, []
    for i, ofs in enumerate(e for e in old.elements if e.type == 'DmeFaceSet'):
        mtl = material or v3_material(ofs['material']['mtlName'])
        if mtl not in mats:
            mats[mtl] = tmpl.add_element(mtl, 'DmeMaterial', id=f'{name}_mat{len(mats)}'); mats[mtl]['mtlName'] = mtl
        fs = tmpl.add_element(mtl, 'DmeFaceSet', id=f'{name}_faces{i}')
        fs['material'] = mats[mtl]
        fs['faces'] = dm.make_array(list(ofs['faces']), int)
        sets.append(fs)
    mesh['faceSets'] = dm.make_array(sets, dm.Element)
    mesh.name = name
    for e in tmpl.elements:
        if e.type == 'DmeDag':
            e.name = name
    tmpl.write(out_path, 'binary', 9)
    return ovd, newpos, sorted(mats)

ovd, newpos, _ = port(f'{SRC}/gigawatt_v3_cloth_proxy.dmx', f'{DMX}/v3_cloth.dmx', f'{DMX}/v3_cloth_proxy.dmx',
                      'cloth_proxy', PROXY_MAT)
print('PROXY verts', len(newpos), 'sim verts', sum(1 for x in ovd['cloth_enable$0'] if x > 0))
LODS = {'v3_body_lod1': ('gigawatt_v3_gigawatt_lod13', 'v3_body'), 'v3_gun_lod1': ('gigawatt_v3_gun_lod14', 'v3_gun'),
        'v3_body_lod2': ('gigawatt_v3_gigawatt_lod25', 'v3_body'), 'v3_gun_lod2': ('gigawatt_v3_gun_lod26', 'v3_gun'),
        'v3_body_lod3': ('gigawatt_v3_gigawatt_lod37', 'v3_body'), 'v3_gun_lod3': ('gigawatt_v3_gun_lod38', 'v3_gun')}
for out, (src, tmpl) in LODS.items():
    _, pos, mats = port(f'{SRC}/{src}.dmx', f'{DMX}/{tmpl}.dmx', f'{DMX}/{out}.dmx', out,
                        rigid_root='weapon_hand_R' if 'gun' in out else None, weights_from_template=True)
    print('LOD', out, 'verts', len(pos), 'mats', [os.path.basename(m) for m in mats])

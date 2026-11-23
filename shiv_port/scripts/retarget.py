# Blender: puts the old shiv1 mesh on the release Shiv skeleton and saves D:/shiv_port/retargeted.blend.
# The release skeleton has every release bone name the old rig has, 1.248x larger. The old rig is scaled,
# posed bone by bone onto the release bind pose, and the meshes are baked in that pose. Weights on old
# bones the release rig lacks (the *_end leaves) go to the nearest ancestor that exists.
import bpy, bmesh, collections
from mathutils import Matrix
W = 'D:/shiv_port'
bpy.ops.wm.read_factory_settings(use_empty=True)
def imp(p):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=p)
    return [o for o in bpy.data.objects if o not in before]
newobjs = imp(f'{W}/gltf_new/shiv.glb'); N = next(o for o in newobjs if o.type == 'ARMATURE')
oldobjs = imp(f'{W}/gltf_old/shiv1.glb'); O = next(o for o in oldobjs if o.type == 'ARMATURE')
for o in [o for o in newobjs + oldobjs if o.name.startswith('Icosphere')]:
    newobjs = [x for x in newobjs if x is not o]; oldobjs = [x for x in oldobjs if x is not o]; bpy.data.objects.remove(o)
OM = [o for o in oldobjs if o.type == 'MESH']; NM = [o for o in newobjs if o.type == 'MESH']
for a in (N, O):
    a.animation_data_clear()
    for pb in a.pose.bones: pb.matrix_basis.identity()
nb, ob = N.data.bones, O.data.bones
s = (nb['pelvis'].head_local.z / ob['pelvis'].head_local.z + nb['head'].head_local.z / ob['head'].head_local.z) / 2
print('SCALE', round(s, 4))
bpy.ops.object.select_all(action='DESELECT')
O.scale = (s, s, s)
for o in [O] + OM: o.select_set(True)
bpy.context.view_layer.objects.active = O
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
res = sorted(((ob[b.name].head_local - b.head_local).length, b.name) for b in nb if b.name in ob)[::-1]
print('RESID after scale', [(round(d, 3), n) for d, n in res[:12]])
missing = [b.name for b in nb if b.name not in ob]; print('NEW bones missing in old', missing)
bpy.ops.object.mode_set(mode='POSE')
def walk(b):
    yield b
    for c in b.children: yield from walk(c)
cnt = 0
for r in [b for b in O.pose.bones if b.parent is None]:
    for pb in walk(r):
        if pb.name in nb:
            pb.matrix = nb[pb.name].matrix_local.copy(); bpy.context.view_layer.update(); cnt += 1
print('POSED', cnt)
bpy.ops.object.mode_set(mode='OBJECT')
def target(name):
    b = ob.get(name)
    while b is not None and b.name not in nb: b = b.parent
    return b.name if b else 'pelvis'
mapstat = collections.Counter()
for m in OM:
    bpy.context.view_layer.objects.active = m
    for md in list(m.modifiers):
        if md.type == 'ARMATURE': bpy.ops.object.modifier_apply(modifier=md.name)
    vg = {g.index: g.name for g in m.vertex_groups}; neww = []
    for v in m.data.vertices:
        acc = collections.defaultdict(float)
        for g in v.groups:
            t = target(vg[g.group]); acc[t] += g.weight
            if t != vg[g.group] and g.weight > 0.01: mapstat[(vg[g.group], t)] += 1
        items = sorted(acc.items(), key=lambda x: -x[1])[:4]; tot = sum(w for _, w in items) or 1
        neww.append([(k, w / tot) for k, w in items if w / tot > 1e-4])
    for g in list(m.vertex_groups): m.vertex_groups.remove(g)
    groups = {}
    for i, ws in enumerate(neww):
        for k, w in ws:
            if k not in groups: groups[k] = m.vertex_groups.new(name=k)
            groups[k].add([i], w, 'REPLACE')
    m.parent = N; m.matrix_parent_inverse = Matrix.Identity(4)
    md = m.modifiers.new('Armature', 'ARMATURE'); md.object = N
    print('MESH', m.name, 'verts', len(m.data.vertices), 'groups', len(m.vertex_groups), 'unweighted', sum(1 for x in neww if not x))
print('REMAP', [(f'{a}->{b}', c) for (a, b), c in mapstat.most_common(30)])
bpy.data.objects.remove(O)
# LODs: the old LOD meshes are not ported; LOD1/LOD2 are decimated copies of the baked LOD0 body.
body = next(m for m in OM if 'body' in m.name)
for name, ratio in (('lod1', 0.5), ('lod2', 0.25)):
    c = body.copy(); c.data = body.data.copy(); c.name = f'body_{name}'; bpy.context.scene.collection.objects.link(c)
    bpy.context.view_layer.objects.active = c
    d = c.modifiers.new('dec', 'DECIMATE'); d.ratio = ratio
    bpy.ops.object.modifier_move_to_index(modifier='dec', index=0); bpy.ops.object.modifier_apply(modifier='dec')
    bpy.ops.object.select_all(action='DESELECT'); c.select_set(True)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4); bpy.ops.object.vertex_group_normalize_all(lock_active=False)
    c.data.calc_loop_triangles(); print('LOD', name, len(c.data.loop_triangles))
# Reliquary: the pendant on the release model's hip (materials shiv_reliquary, shiv_reliquary_gem; bones
# reliquary_base/0/1/end under the pelvis, swung by the release rope). The old model has none, so the
# release geometry is taken as it is, with its own weights, as a separate mesh.
src = next(m for m in NM if any(s.material and s.material.name.split('.')[0] == 'shiv_reliquary' for s in m.material_slots))
rel = src.copy(); rel.data = src.data.copy(); rel.name = 'reliquary'; bpy.context.scene.collection.objects.link(rel)
keep = {i for i, s in enumerate(rel.material_slots) if s.material and s.material.name.split('.')[0] in ('shiv_reliquary', 'shiv_reliquary_gem')}
bm = bmesh.new(); bm.from_mesh(rel.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index not in keep], context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
bm.to_mesh(rel.data); bm.free()
# drop the body's other material slots from the copy (left in, they collide with the old model's materials
# of the same name when export_dmx.py renames them)
order = sorted(keep); mats = [rel.data.materials[i] for i in order]
for poly in rel.data.polygons: poly.material_index = order.index(poly.material_index)
rel.data.materials.clear()
for m in mats: rel.data.materials.append(m)
used = {g.group for v in rel.data.vertices for g in v.groups if g.weight > 0}
print('RELIQUARY verts', len(rel.data.vertices), 'faces', len(rel.data.polygons), 'bones', sorted(rel.vertex_groups[i].name for i in used))
NM = [m for m in NM if m is not rel]
for m in NM: m.hide_render = True; m.hide_set(True)
bpy.ops.wm.save_as_mainfile(filepath=f'{W}/retargeted.blend')
print('DONE')

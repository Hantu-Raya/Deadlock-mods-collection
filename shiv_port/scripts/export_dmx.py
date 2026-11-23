# Blender (retargeted.blend, BlenderSource2Tools enabled): writes the ported meshes as ModelDoc DMX.
import bpy, math, addon_utils, os, shutil
addon_utils.enable('io_scene_valvesource2', default_set=True)
HERO = 'models/heroes_staging/shiv'
OUT = f'D:/Reduced_CSDK_13/content/citadel_addons/shiv_port/{HERO}/dmx/old/'
shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT, exist_ok=True)
OLDM = f'{HERO}/materials/old/'
# Materials are recompiled copies of what the old model used (old addon + old game build), under materials/old/,
# except the reliquary, which uses the release game's materials.
MAT = {'shiv_reliquary': f'{HERO}/materials/shiv_reliquary.vmat', 'shiv_reliquary_gem': f'{HERO}/materials/shiv_reliquary_gem.vmat'}   # the game's own
for o in [o for o in bpy.data.objects if o.type == 'MESH' and o.hide_render]: bpy.data.objects.remove(o)
for m in [m for m in bpy.data.meshes if m.users == 0]: bpy.data.meshes.remove(m)
for m in [m for m in bpy.data.materials if m.users == 0]: bpy.data.materials.remove(m)  # release materials
for m in list(bpy.data.materials):
    base = m.name.split('.')[0]; m.name = MAT.get(base, OLDM + base + '.vmat')
N = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and not o.hide_render]
print('MATS', sorted({s.material.name for o in meshes for s in o.material_slots if s.material}))
# glTF space (metres, front -Y) -> Source space (inches, front +X)
bpy.ops.object.select_all(action='DESELECT')
for o in [N] + meshes: o.hide_set(False); o.select_set(True)
bpy.context.view_layer.objects.active = N
N.rotation_mode = 'XYZ'; N.rotation_euler = (0, 0, math.radians(90)); N.scale = (39.37, 39.37, 39.37)
bpy.context.view_layer.update()
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for a in bpy.data.actions: bpy.data.actions.remove(a)
for pb in N.pose.bones: pb.matrix_basis.identity()
sc = bpy.context.scene
names = {'shiv1.body_lod0': 'old_body', 'body_lod1': 'old_body_lod1', 'body_lod2': 'old_body_lod2', 'shiv1.glasses': 'old_glasses', 'reliquary': 'old_reliquary'}
for o in meshes:
    cname = names[o.name]; o.name = cname
    col = bpy.data.collections.new(cname); sc.collection.children.link(col)
    for c in list(o.users_collection): c.objects.unlink(o)
    col.objects.link(o)
    if cname == 'old_body':
        for c in list(N.users_collection): c.objects.unlink(N)
        col.objects.link(N)
sc.vs.export_format = 'DMX'; sc.vs.export_path = OUT; sc.vs.material_path = ''
sc.vs.dmx_encoding = '9'; sc.vs.dmx_format = '22_modeldoc'
bpy.ops.wm.save_as_mainfile(filepath='D:/shiv_port/export_ready.blend')
print('EXPORT', bpy.ops.export_scene.smd(export_scene=True), os.listdir(OUT))

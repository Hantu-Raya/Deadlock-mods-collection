import bpy,math,addon_utils,sys,os
from mathutils import Matrix
addon_utils.enable('io_scene_valvesource2',default_set=True)
OUT='D:/Reduced_CSDK_13/content/citadel_addons/gigawatt_v3_port/models/heroes_staging/gigawatt_prisoner/dmx/'
import shutil
shutil.rmtree(OUT,ignore_errors=True); os.makedirs(OUT,exist_ok=True)
MP='models/heroes_staging/gigawatt_prisoner/materials/v3/'
MAT={}
for m in list(bpy.data.materials):
    base=m.name.split('.')[0]
    m.name=MAT.get(base, MP+base+'.vmat')
print('MATS',[m.name for m in bpy.data.materials])
N=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]
meshes=[o for o in bpy.data.objects if o.type=='MESH']
# glTF space (meters, front=-Y) -> Source space (inches, front=+X)
bpy.ops.object.select_all(action='DESELECT')
for o in [N]+meshes: o.select_set(True)
bpy.context.view_layer.objects.active=N
N.rotation_mode='XYZ'; N.rotation_euler=(0,0,math.radians(90)); N.scale=(39.37,39.37,39.37)
bpy.context.view_layer.update()
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
for a in bpy.data.actions: bpy.data.actions.remove(a)
if N.animation_data: N.animation_data.action=None
for pb in N.pose.bones: pb.matrix_basis.identity()
# collections: one per DMX
sc=bpy.context.scene
names={'gigawatt_v3.gigawatt':'v3_body','gigawatt_v3.gun':'v3_gun','gigawatt_v3.cloth_v2':'v3_cloth'}
for o in meshes:
    cname=names[o.name]; o.name=cname
    col=bpy.data.collections.new(cname); sc.collection.children.link(col)
    for c in list(o.users_collection): c.objects.unlink(o)
    col.objects.link(o)
    if cname=='v3_body':
        for c in list(N.users_collection): c.objects.unlink(N)
        col.objects.link(N)
sc.vs.export_format='DMX'; sc.vs.export_path=OUT; sc.vs.material_path=''
for k in ('dmx_encoding','dmx_format'): print(k,getattr(sc.vs,k),[i.identifier for i in sc.vs.bl_rna.properties[k].enum_items])
sc.vs.dmx_encoding='9'; sc.vs.dmx_format='22_modeldoc'
bpy.ops.wm.save_as_mainfile(filepath='D:/gigawatt_port/export_ready.blend')
r=bpy.ops.export_scene.smd(export_scene=True)
print('EXPORT',r, os.listdir(OUT))

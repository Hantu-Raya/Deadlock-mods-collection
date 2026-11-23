# Game-like see-through test: both pants and body materials draw back faces in game
# (F_RENDER_BACKFACES), so a real "hole" is background showing through the model's silhouette.
# Renders the waist from 24 angles per pose (no culling, black background) and counts background
# pixels that are enclosed by the silhouette (filled-mask minus mask) in the waist window.
import bpy,math,sys,json,numpy as np
from mathutils import Vector
src,out,*poses=sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src)
A=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]; A.animation_data_create()
for o in bpy.data.objects:
    if o.type=='MESH' and (o.name.startswith('Icosphere') or o.name.endswith('.skeleton')): o.hide_render=True
import os
TWO=set(os.environ.get('TWOSIDED','').split(','))  # material base names drawn double-sided in game
for m in list(bpy.data.materials):
    base=m.name.split('.')[0]
    m.use_nodes=True; nt=m.node_tree; nt.nodes.clear()
    e=nt.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value=(1,1,1,1); o=nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(e.outputs[0],o.inputs[0])
    m.use_backface_culling = base not in TWO
    print('MAT',base,'two-sided' if base in TWO else 'culled')
sc=bpy.context.scene
sc.render.engine='BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
sc.render.resolution_x=400; sc.render.resolution_y=400; sc.view_settings.view_transform='Standard'
sc.world=bpy.data.worlds.new('w'); sc.world.use_nodes=True; sc.world.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1)
cam=bpy.data.cameras.new('c'); cam.type='ORTHO'; cam.ortho_scale=0.9
co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
res={}
for p in poses:
    an,fr=p.split(':')
    if an=='REST':
        A.animation_data.action=None
        for pb in A.pose.bones: pb.matrix_basis.identity()
    else:
        act=bpy.data.actions[an]; A.animation_data.action=act
        if act.slots: A.animation_data.action_slot=act.slots[0]
    sc.frame_set(int(fr)); bpy.context.view_layer.update()
    c=A.matrix_world@A.pose.bones['spine_0'].head
    for yaw in range(0,360,45):
        for pitch in (10,35,60):
            d=Vector((math.sin(math.radians(yaw))*math.cos(math.radians(pitch)),math.cos(math.radians(yaw))*math.cos(math.radians(pitch)),math.sin(math.radians(pitch))))
            co.location=c+d*3; co.rotation_euler=(c-co.location).to_track_quat('-Z','Y').to_euler()
            f=f'{out}_{an}_{yaw}_{pitch}.png'; sc.render.filepath=f; bpy.ops.render.render(write_still=True)
            res[f'{p} yaw{yaw} pitch{pitch}']=f
json.dump(res,open(out+'.json','w'),indent=0); print('DONE',len(res))

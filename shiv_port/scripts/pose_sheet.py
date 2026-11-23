import bpy,sys,math
from mathutils import Vector
import os; YAWS=[int(x) for x in os.environ.get("YAWS","0,90,180,270").split(",")]; SC=float(os.environ.get("ORTHO","1.9"))
i=sys.argv.index('--'); glb,out=sys.argv[i+1:i+3]; poses=sys.argv[i+3:]
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.context.scene.render.fps=30; bpy.ops.import_scene.gltf(filepath=glb)
A=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]
ms=[]
for o in list(bpy.data.objects):
    if o.type=='MESH':
        if 'Icosphere' in o.name or 'skeleton' in o.name: o.hide_render=True
        else: ms.append(o)
sc=bpy.context.scene; sc.render.engine='BLENDER_WORKBENCH'; sh=sc.display.shading; sh.light='STUDIO'; sh.color_type='TEXTURE'; sh.show_cavity=True; sh.show_backface_culling=False
sc.display.render_aa='8'; sc.render.resolution_x=400; sc.render.resolution_y=400
sc.world=bpy.data.worlds.new('w'); sc.world.color=(0.25,0.3,0.4)
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera=cam; cam.data.type='ORTHO'
if not A.animation_data: A.animation_data_create()
for p in poses:
    an,fr=p.split(':')
    act=next(a for a in bpy.data.actions if a.name.split("/")[-1]==an); A.animation_data.action=act
    if act.slots: A.animation_data.action_slot=act.slots[0]
    sc.frame_set(int(fr)); bpy.context.view_layer.update()
    pb=A.pose.bones['pelvis']; c=A.matrix_world@pb.head
    for yaw in YAWS:
        a=math.radians(yaw); cam.data.ortho_scale=SC
        cam.location=(c.x+math.sin(a)*8,c.y-math.cos(a)*8,c.z+2.5)
        d=Vector((c.x,c.y,c.z-0.1))-cam.location; cam.rotation_euler=d.to_track_quat('-Z','Y').to_euler()
        sc.render.filepath=f'{out}_{an}_{fr}_{yaw}.png'; bpy.ops.render.render(write_still=True)
print('DONE')

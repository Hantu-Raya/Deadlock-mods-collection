
import bpy,math
from mathutils import Vector,Euler,Matrix
arm=next(o for o in bpy.data.objects if o.type=='ARMATURE')
sc=bpy.context.scene; sc.render.engine='BLENDER_WORKBENCH'; sc.render.resolution_x=500; sc.render.resolution_y=700
sc.display.shading.light='STUDIO'; sc.display.shading.color_type='MATERIAL'; sc.display.shading.show_cavity=True
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera=cam; cam.data.type='ORTHO'; cam.data.ortho_scale=2.0
def shot(tag):
    for nm,loc,rot in (('front',(0,-5,0.95),(math.pi/2,0,0)),('side',(5,0,0.95),(math.pi/2,0,math.pi/2))):
        cam.location=loc; cam.rotation_euler=rot; sc.render.filepath=f'D:/gigawatt_port/renders/jig_{tag}_{nm}.png'; bpy.ops.render.render(write_still=True)
shot('rest')
# swing: rotate each root in world space about Y (sideways swing) and X (fore-aft)
for ax,tag in ((Vector((0,1,0)),'swingY'),(Vector((1,0,0)),'swingX')):
    for pb in arm.pose.bones:
        if pb.name.startswith('jig_') and not pb.name.endswith('_end'):
            M=pb.bone.matrix_local; R=Matrix.Rotation(math.radians(18 if 'thigh' in pb.name else -18),4,ax)
            pb.matrix=Matrix.Translation(M.translation)@R@Matrix.Translation(-M.translation)@M
    bpy.context.view_layer.update(); shot(tag)
    for pb in arm.pose.bones: pb.matrix_basis=Matrix.Identity(4)
print('DONE')

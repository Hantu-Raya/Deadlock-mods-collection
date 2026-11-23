import bpy,math,sys
args=sys.argv[sys.argv.index('--')+1:]
out=args[0]; poses=args[1:]  # action:frame
sc=bpy.context.scene
N=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]
sc.render.engine='BLENDER_WORKBENCH'; sc.display.shading.light='STUDIO'; sc.display.shading.color_type='TEXTURE'
sc.display.shading.studio_light='paint.sl' if False else sc.display.shading.studio_light
sc.render.resolution_x=700; sc.render.resolution_y=900
cam=bpy.data.cameras.new('c'); cam.type='ORTHO'; cam.ortho_scale=3.0
co=bpy.data.objects.new('c',cam); sc.collection.objects.link(co); sc.camera=co
N.animation_data_create()
for p in poses:
    an,fr=p.split(':'); act=bpy.data.actions[an] if an!='rest' else None
    N.animation_data.action=act
    if act and act.slots: N.animation_data.action_slot=act.slots[0]
    if act is None:
        for pb in N.pose.bones: pb.matrix_basis.identity()
    sc.frame_set(int(fr))
    for view,loc,rot in [('front',(0,-9,1.3),(math.radians(90),0,0)),('side',(9,0,1.3),(math.radians(90),0,math.radians(90))),('back',(0,9,1.3),(math.radians(90),0,math.radians(180)))]:
        co.location=loc; co.rotation_euler=rot
        sc.render.filepath=f'{out}_{an}_{fr}_{view}.png'; bpy.ops.render.render(write_still=True)

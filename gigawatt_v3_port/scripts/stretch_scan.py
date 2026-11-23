# For every animation: how much each mesh's edges stretch vs. rest (bind) length. Writes JSON.
import bpy,sys,json,numpy as np
src,out=sys.argv[sys.argv.index('--')+1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
A=[o for o in bpy.data.objects if o.type=='ARMATURE'][0]
meshes=[o for o in bpy.data.objects if o.type=='MESH' and o.parent==A and not o.name.endswith('.skeleton')]
A.animation_data_create()
dg=bpy.context.evaluated_depsgraph_get()
def edges_len(o):
    ev=o.evaluated_get(dg); me=ev.to_mesh()
    co=np.empty(len(me.vertices)*3); me.vertices.foreach_get('co',co); co=co.reshape(-1,3)
    ed=np.empty(len(me.edges)*2,dtype=np.int64); me.edges.foreach_get('vertices',ed); ed=ed.reshape(-1,2)
    L=np.linalg.norm(co[ed[:,0]]-co[ed[:,1]],axis=1); ev.to_mesh_clear(); return L
A.animation_data.action=None
for pb in A.pose.bones: pb.matrix_basis.identity()
bpy.context.view_layer.update(); dg.update()
rest={o.name:edges_len(o) for o in meshes}
keep={k:v>0.005 for k,v in rest.items()}
res={}
for act in bpy.data.actions:
    A.animation_data.action=act
    if act.slots: A.animation_data.action_slot=act.slots[0]
    f0,f1=[int(x) for x in act.frame_range]
    worst={}
    for f in sorted(set(np.linspace(f0,f1,6).astype(int))):
        bpy.context.scene.frame_set(f); dg.update()
        for o in meshes:
            L=edges_len(o); k0=keep[o.name]; r=L[k0]/rest[o.name][k0]
            s=float(np.percentile(r,99.9)); m=float((L-rest[o.name]).max())
            k=o.name.split('.')[-1]
            if k not in worst or m>worst[k][1]: worst[k]=(s,m,int(f))
    res[act.name]=worst
json.dump(res,open(out,'w'))
print('DONE',len(res))

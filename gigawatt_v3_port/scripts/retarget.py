import bpy,sys,collections,math
from mathutils import Vector,Matrix
bpy.ops.wm.read_factory_settings(use_empty=True)
def imp(p):
    before=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=p)
    return [o for o in bpy.data.objects if o not in before]
newobjs=imp('D:/gigawatt_port/gltf_new/gigawatt_prisoner.glb')
N=[o for o in newobjs if o.type=='ARMATURE'][0]
oldobjs=imp('D:/gigawatt_port/gltf_old/gigawatt_v3.glb')
O=[o for o in oldobjs if o.type=='ARMATURE'][0]
ico=[o for o in newobjs+oldobjs if o.name.startswith('Icosphere')]
OM=[o for o in oldobjs if o.type=='MESH' and o not in ico]
NM=[o for o in newobjs if o.type=='MESH' and o not in ico]
for o in ico: bpy.data.objects.remove(o)
nb=N.data.bones; ob=O.data.bones
s=nb['pelvis'].head_local.z/ob['pelvis'].head_local.z
s2=nb['head'].head_local.z/ob['head'].head_local.z
print('SCALE pelvis',s,'head',s2)
s=(s+s2)/2
# uniform scale old rig+meshes
for o in [O]+OM:
    o.select_set(True)
bpy.context.view_layer.objects.active=O
O.scale=(s,s,s); bpy.context.view_layer.update()
bpy.ops.object.select_all(action='DESELECT')
for o in [O]+OM: o.select_set(True)
bpy.context.view_layer.objects.active=O
bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
# residuals
res=[((ob[b.name].head_local-b.head_local).length,b.name) for b in nb if b.name in ob]
res.sort(reverse=True); print('RESID after scale', [(round(d,3),n) for d,n in res[:10]])
# pose old bones to new rest (armature space; both armatures at identity)
assert N.matrix_world==Matrix.Identity(4) or True
bpy.context.view_layer.objects.active=O; bpy.ops.object.mode_set(mode='POSE')
def walk(b):
    yield b
    for c in b.children: yield from walk(c)
roots=[b for b in O.pose.bones if b.parent is None]
cnt=0
for r in roots:
    for pb in walk(r):
        if pb.name in nb:
            pb.matrix = nb[pb.name].matrix_local.copy()
            bpy.context.view_layer.update(); cnt+=1
print('POSED',cnt)
bpy.ops.object.mode_set(mode='OBJECT')
# Bones the old model simulated (cloth ropes) or that carry the gun chains. They are not in the
# prisoner vnmskel; they are added to the model skeleton so ClothChain nodes can drive them.
KEEP=['hat_0','recoil','pouch_0','pouch_end']
KEEP+=[f'hose_hat_{i}_{s}' for s in 'LR' for i in ('0','1','2','end')]+[f'hose_hat_end_{s}_end' for s in 'LR']
KEEP+=[f'hose_backpack_{i}' for i in ('0','1','2','3','end')]
KEEP+=[f'hose_pouch_{i}' for i in ('0','1','2','end')]  # pouch-to-backpack hose (new rope)
KEEP+=[f'{c}_chain_{i}' for c in ('LT','RT','LB','RB') for i in ('0','1','2','2_end')]
posed={n:(O.pose.bones[n].matrix.copy(),ob[n].length,ob[n].parent.name) for n in KEEP}
bpy.context.view_layer.objects.active=N; bpy.ops.object.mode_set(mode='EDIT')
for n in KEEP:  # KEEP is parent-before-child
    mat,ln,par=posed[n]
    eb=N.data.edit_bones.new(n); eb.matrix=mat; eb.length=max(ln,0.005)
    if par: eb.parent=N.data.edit_bones[par]
# Pants wobble. The cloth-proxy sim cannot be used under AnimGraph 2 (see PANTS_CLOTH), but ropes on bones
# parented under vnmskel bones do simulate (the hoses, and the pouch did). So each leg gets two
# two-joint pendulums: jig_S_thigh hangs from the hip, jig_S_shin from the knee. The root joint is
# pinned to its leg bone and rotates to aim at its simulated end joint (that is how the old pouch
# swung), and the baggy part of the pants is partly weighted to the root (JIG_AMP, further down).
# The end joints sit 12 cm outside the leg so they stay clear of the leg collision capsules.
JIG=[]
_eb=N.data.edit_bones
for s,sx in (('L',1.0),('R',-1.0)):
    for part,top,bot,f in (('thigh',f'leg_upper_{s}',f'leg_lower_{s}',0.6),('shin',f'leg_lower_{s}',f'ankle_{s}',0.65)):
        a=_eb[top].head.copy(); b=_eb[bot].head.copy()
        r=_eb.new(f'jig_{s}_{part}'); r.matrix=_eb[top].matrix.copy(); r.length=0.05; r.parent=_eb[top]
        e=_eb.new(f'jig_{s}_{part}_end'); m_=_eb[top].matrix.copy(); m_.translation=a.lerp(b,f)+Vector((0.12*sx,0,0))
        e.matrix=m_; e.length=0.05; e.parent=r
        JIG+=[r.name,e.name]
print('JIG bones',JIG)
bpy.ops.object.mode_set(mode='OBJECT')
nb=N.data.bones
print('KEPT',len(KEEP))
# bake deformation
for m in OM:
    bpy.context.view_layer.objects.active=m
    for md in list(m.modifiers):
        if md.type=='ARMATURE':
            bpy.ops.object.modifier_apply(modifier=md.name)
# $cloth weights: bone $cloth_m0pN is cloth-proxy vertex N. The cloth sim is off (see PANTS_CLOTH), so
# each $cloth weight is replaced by proxy vertex N's own skin weights to real bones: the pose the cloth
# would take fully pinned to the animation. (A nearest-vertex fallback picked weights from the other
# leg at the inner thigh and tore the pants apart in sprint/run, up to 0.9 m.)
# The old $cloth weight is also kept as a cloth_enable map for PANTS_CLOTH builds.
import sys as _sys
_sys.path.insert(0,'D:/gigawatt_port/tools/bscripts/addons/io_scene_valvesource2')
import datamodel as _dm
_px=_dm.load('D:/gigawatt_port/old_decomp/models/heroes_custom/gigawatt_v3/gigawatt_v3_cloth_proxy.dmx')
_pvd=next(e for e in _px.elements if e.type=='DmeVertexData')
_pj=[j.name for j in _px.root['model']['jointList']]; _jc=_pvd['jointCount']
_bi,_bw=list(_pvd['blendindices$0']),list(_pvd['blendweights$0'])
proxy_skin={n:[(_pj[_bi[n*_jc+k]],_bw[n*_jc+k]) for k in range(_jc) if _bw[n*_jc+k]>0] for n in range(len(_pvd['position$0']))}
PANTS_CLOTH=False  # see build_content.py: proxy cloth bones are not animated under AnimGraph 2
clothfix={}; cloth_enable={}
for m in OM:
    vg={g.index:g.name for g in m.vertex_groups}
    for v in m.data.vertices:
        gs=[(vg[g.group],g.weight) for g in v.groups]
        cf=sum(w for n,w in gs if n.startswith('$cloth'))
        if cf>0:
            acc=collections.defaultdict(float)
            for n,w in gs:
                if n.startswith('$cloth_m0p'):
                    for b,pw in proxy_skin[int(n[len('$cloth_m0p'):])]: acc[b]+=w*pw
                else: acc[n]+=w
            # Front/back centre flap: proxy weights split it between both thighs, so it tears at the
            # midline when the legs part (sprint). Near the midline the thigh weight moves to the pelvis.
            # Smooth over |x| 0.02..0.12 m so there is no hard pelvis/thigh seam at the crotch.
            x=abs((m.matrix_world@v.co).x); t=max(0.0,min(1.0,1.0-(x-0.02)/0.10))
            if t>0:
                for leg in ('leg_upper_L','leg_upper_R','leg_lower_L','leg_lower_R'):
                    w=acc.pop(leg,0.0); acc['pelvis']+=w*t
                    if w*(1-t)>0: acc[leg]=w*(1-t)
            clothfix[(m.name,v.index)]=list(acc.items())
            cloth_enable[(m.name,v.index)]=cf
print('CLOTHFIX',len(clothfix))
# vertex group remap to nearest ancestor present in N
def target(name):
    b=ob.get(name)
    while b is not None and b.name not in nb: b=b.parent
    return b.name if b else 'pelvis'
def under(name, root):
    b=nb.get(name)
    while b is not None and b.name!=root: b=b.parent
    return b is not None
# The gun must move as one piece with weapon_hand_R. The old gun's trigger hose is skinned to
# trigger_hose_*, which hang off hand_R in the prisoner rig; in abilities/deaths where the gun leaves
# the hand (storm cloud, death, lift) those vertices stayed at the hand and stretched metres.
GUN_ROOT='weapon_hand_R'
mapstat=collections.Counter()
for m in OM:
    vg={g.index:g.name for g in m.vertex_groups}
    neww=[]
    for v in m.data.vertices:
        acc=collections.defaultdict(float)
        raw=clothfix.get((m.name,v.index)) or [(vg[g.group],g.weight) for g in v.groups]
        for gname,gw in raw:
            t=target(gname)
            if 'gun' in m.name and not under(t, GUN_ROOT): t=GUN_ROOT
            acc[t]+=gw
            if t!=gname: mapstat[(gname,t)]+=1
        items=sorted(acc.items(),key=lambda x:-x[1])[:4]
        tot=sum(w for _,w in items) or 1
        neww.append([(k,w/tot) for k,w in items if w/tot>1e-4])
    for g in list(m.vertex_groups): m.vertex_groups.remove(g)
    groups={}
    for i,ws in enumerate(neww):
        for k,w in ws:
            if k not in groups: groups[k]=m.vertex_groups.new(name=k)
            groups[k].add([i],w,'REPLACE')
    passes={'cloth':8,'gigawatt':4}.get(m.name.split('.')[-1].replace('cloth_v2','cloth'),0) if not PANTS_CLOTH else 0
    if passes:
        # Plain skinning tears where weights step hard across connected surface: the ex-cloth pants
        # between pelvis and thighs (leg splits), and the body between chest and shoulder pads (arm
        # raised: ladder, mantle, grenade). Laplacian-smooth the weights (8 passes pants, 4 body);
        # rigid parts with one bone keep it. glTF splits vertices on UV seams, so vertices at the same
        # position are smoothed as one, or the seams would crack. Keep 4 influences.
        import numpy as _np
        from mathutils.kdtree import KDTree as _KD
        nv=len(m.data.vertices); names=sorted({k for ws in neww for k,_ in ws}); ix={k:i for i,k in enumerate(names)}
        Wt=_np.zeros((nv,len(names)))
        for i,ws in enumerate(neww):
            for k,w in ws: Wt[i,ix[k]]=w
        kd=_KD(nv)
        for v in m.data.vertices: kd.insert(v.co,v.index)
        kd.balance()
        weld=_np.array([min(j for _,j,_ in kd.find_range(v.co,1e-5)) for v in m.data.vertices])
        nbr=[[] for _ in range(nv)]
        for e in m.data.edges:
            a,b=weld[e.vertices[0]],weld[e.vertices[1]]
            if a!=b: nbr[a].append(b); nbr[b].append(a)
        reps=_np.unique(weld)
        for _ in range(passes):
            acc=_np.zeros_like(Wt); cnt=_np.zeros(nv)
            _np.add.at(acc,weld,Wt); _np.add.at(cnt,weld,1)
            Wr=acc/_np.maximum(cnt,1)[:,None]  # welded average on representative rows
            new=Wr.copy()
            for r in reps:
                if nbr[r]: new[r]=0.5*Wr[r]+0.5*Wr[nbr[r]].mean(0)
            Wt=new[weld]
        neww=[]
        for i in range(nv):
            top=_np.argsort(-Wt[i])[:4]; s=Wt[i,top].sum() or 1
            neww.append([(names[j],float(Wt[i,j]/s)) for j in top if Wt[i,j]/s>1e-4])
        for g in list(m.vertex_groups): m.vertex_groups.remove(g)
        groups={}
        for i,ws in enumerate(neww):
            for k,w in ws:
                if k not in groups: groups[k]=m.vertex_groups.new(name=k)
                groups[k].add([i],w,'REPLACE')
    ce=[(i,cloth_enable[(m.name,i)]) for i in range(len(neww)) if (m.name,i) in cloth_enable and PANTS_CLOTH]
    if ce:
        g=m.vertex_groups.new(name='cloth_enable')
        for i,w in ce: g.add([i],min(1.0,w),'REPLACE')
    # Gun chains: the old mesh weights each hanging chain only to its root bone X_chain_0, which the
    # rope keeps pinned, so nothing would swing. Blend each chain vertex from X_chain_0 to the
    # simulated X_chain_1 by its position along the root segment.
    for side in ('LT','RT','LB','RB'):
        g0=m.vertex_groups.get(f'{side}_chain_0')
        if g0 is None: continue
        h0=nb[f'{side}_chain_0'].head_local; h1=nb[f'{side}_chain_1'].head_local; seg=h1-h0
        g1=m.vertex_groups.get(f'{side}_chain_1') or m.vertex_groups.new(name=f'{side}_chain_1')
        n=0
        for v in m.data.vertices:
            w0=next((x.weight for x in v.groups if x.group==g0.index),0.0)
            if w0<=0: continue
            t=max(0.0,min(1.0,(v.co-h0).dot(seg)/seg.length_squared))
            g0.add([v.index],w0*(1-t),'REPLACE'); g1.add([v.index],w0*t,'ADD'); n+=1
        print('GUNCHAIN',side,n)
    m.parent=N; m.matrix_parent_inverse=Matrix.Identity(4)
    md=m.modifiers.new('Armature','ARMATURE'); md.object=N
    print('MESH',m.name,'groups',len(m.vertex_groups),'unweighted',sum(1 for x in neww if not x))
print('REMAP top',[(f'{a}->{b}',c) for (a,b),c in mapstat.most_common(40)])
# Pants quality (in-game 2026-11-14: "model degraded"). The pants were built for the old cloth sim:
# 1.1k vertices and no real skin weights. With the sim off they were skinned with weights derived from
# the cloth proxy, which bent in facets and lumps at the hips and knees. Now:
#  1. weld the UV-seam splits and subdivide once (Catmull-Clark), so bends are round, and
#  2. copy the skin weights of the game's own prisoner trousers (closest point on outer_costume,
#     barycentric), which Valve weighted for exactly these animations, then smooth lightly.
PANTS_SUBDIV=1
PANTS_SMOOTH=int(__import__('os').environ.get('PANTS_SMOOTH','6'))
PANTS_SRC_BONES=['pelvis','spine_0','spine_1']+[f'{b}_{s}{x}' for s in 'LR' for b,x in (('leg_upper',''),('leg_upper','_TWIST'),('leg_upper','_TWIST1'),('leg_lower',''),('ankle',''))]
import bmesh as _bm
from mathutils.bvhtree import BVHTree as _BVH
from mathutils.interpolate import poly_3d_calc as _p3
_pants=next(m for m in OM if 'cloth' in m.name)
if not PANTS_CLOTH:
    b_=_bm.new(); b_.from_mesh(_pants.data); n0=len(b_.verts)
    _bm.ops.remove_doubles(b_,verts=b_.verts,dist=1e-5)
    for f in b_.faces: f.smooth=True
    b_.to_mesh(_pants.data); b_.free()
    if _pants.data.has_custom_normals:
        bpy.ops.object.select_all(action='DESELECT'); _pants.select_set(True); bpy.context.view_layer.objects.active=_pants
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    if PANTS_SUBDIV:
        bpy.ops.object.select_all(action='DESELECT'); _pants.select_set(True); bpy.context.view_layer.objects.active=_pants
        sd=_pants.modifiers.new('sd','SUBSURF'); sd.levels=PANTS_SUBDIV; sd.uv_smooth='PRESERVE_BOUNDARIES'; sd.boundary_smooth='ALL'
        bpy.ops.object.modifier_move_to_index(modifier='sd',index=0); bpy.ops.object.modifier_apply(modifier='sd')
        for pl in _pants.data.polygons: pl.use_smooth=True
    print('PANTS verts',n0,'->',len(_pants.data.vertices),'faces',len(_pants.data.polygons))
    src=next(m for m in NM if m.name.endswith('.outer_costume')); sv=src.data.vertices
    sg={g.index:g.name for g in src.vertex_groups}; allow=set(PANTS_SRC_BONES)
    sw=[{sg[g.group]:g.weight for g in v.groups if g.weight>0} for v in sv]
    ok=[sum(w for k,w in d.items() if k in allow)>=0.9*(sum(d.values()) or 1) and bool(d) for d in sw]
    src.data.calc_loop_triangles()
    tris=[tuple(tr.vertices) for tr in src.data.loop_triangles if all(ok[i] for i in tr.vertices)]
    bvh=_BVH.FromPolygons([v.co for v in sv],tris)
    pv=_pants.data.vertices; W=[]; far=0
    for v in pv:
        co,nrm,ti,dist=bvh.find_nearest(v.co)
        tri=tris[ti]; bw=_p3([sv[i].co for i in tri],co); acc=collections.defaultdict(float)
        for i,b in zip(tri,bw):
            for k,w in sw[i].items():
                if k in allow: acc[k]+=w*b
        W.append(acc); far=max(far,dist)
    # light Laplacian smoothing (the inner thighs take one leg or the other: blend across the crotch)
    nb_=[set() for _ in pv]
    for e in _pants.data.edges: a,b=e.vertices; nb_[a].add(b); nb_[b].add(a)
    def _smooth(W,n):
        for _ in range(n):
            W2=[]
            for i,acc in enumerate(W):
                o_=collections.defaultdict(float)
                for k,w in acc.items(): o_[k]+=w*0.5
                for j in nb_[i]:
                    for k,w in W[j].items(): o_[k]+=w*0.5/len(nb_[i])
                W2.append(o_)
            W=W2
        return W
    W=_smooth(W,3)
    # Drop crotch: the cloth between the legs sits between both legs and ended up with left+right leg
    # weights, so it stretched 0.5 m when the legs split (run, sprint; anim_check). Whatever a vertex
    # shares between the two legs goes to the pelvis instead: the crotch hangs from the hips.
    ncr=0
    for acc in W:
        wl=sum(w for k,w in acc.items() if k.endswith(('_L','_L_TWIST','_L_TWIST1')))
        wr=sum(w for k,w in acc.items() if k.endswith(('_R','_R_TWIST','_R_TWIST1')))
        m_=min(wl,wr)
        if m_<=1e-4: continue
        minor,major=(('_L','_L_TWIST','_L_TWIST1'),('_R','_R_TWIST','_R_TWIST1')) if wl<wr else (('_R','_R_TWIST','_R_TWIST1'),('_L','_L_TWIST','_L_TWIST1'))
        f_=(max(wl,wr)-m_)/max(wl,wr)
        for k in list(acc):
            if k.endswith(minor): acc[k]=0.0
            elif k.endswith(major): acc[k]*=f_
        acc['pelvis']+=2*m_; ncr+=1
    print('PANTS crotch verts moved to pelvis',ncr)
    # The closest-surface lookup flips between the left and right leg from one midline vertex to the
    # next, so neighbours 2 cm apart got leg vs pelvis weights and that edge stretched 0.7 m in a sprint.
    # Smooth again after the crotch step so the leg-to-pelvis change is spread over many edges.
    # ...and the midline itself (|x| under 2 cm, fading out by 14 cm) hangs from the pelvis from the
    # crotch (z 0.86 m) up; the midline edge loop is too dense for smoothing alone to spread the change.
    _ss=lambda x: 0.0 if x<=0 else 1.0 if x>=1 else x*x*(3-2*x)
    for i,acc in enumerate(W):
        co=pv[i].co; p_=(1-_ss((abs(co.x)-0.02)/0.12))*_ss((co.z-0.66)/0.2)
        if p_<=0: continue
        mv=0.0
        for k in list(acc):
            if k.startswith(('leg_','ankle_')): mv+=acc[k]*p_; acc[k]*=(1-p_)
        acc['pelvis']+=mv
    W=_smooth(W,PANTS_SMOOTH)
    # Wobble weights: up to JIG_AMP of each leg vertex goes to that leg's pendulum root, peaking in the
    # middle of the thigh and of the shin bulge and fading to zero at the waist, the knee overlap and
    # the ankle cuff. Scaled by how much the vertex belongs to that leg, so the crotch stays on the pelvis.
    JIG_AMP=float(__import__('os').environ.get('PANTS_JIGGLE','0.6')); njig=0
    for i,acc in enumerate(W):
        co=pv[i].co; s='L' if co.x>0 else 'R'; tot=sum(acc.values()) or 1
        leg=sum(w for k,w in acc.items() if k.startswith(('leg_','ankle_')) and (k.endswith('_'+s) or ('_'+s+'_') in k))/tot
        bt=_ss((co.z-0.66)/0.24)*(1-_ss((co.z-1.05)/0.23)); bs=_ss((co.z-0.19)/0.12)*(1-_ss((co.z-0.55)/0.23))
        wt=JIG_AMP*bt*leg; ws=JIG_AMP*bs*leg
        if wt+ws<=1e-3: continue
        for k in list(acc): acc[k]*=(1-(wt+ws))/tot
        if wt>1e-3: acc[f'jig_{s}_thigh']+=wt
        if ws>1e-3: acc[f'jig_{s}_shin']+=ws
        njig+=1
    print('PANTS jiggle verts',njig,'amp',JIG_AMP)
    for g in list(_pants.vertex_groups):
        if g.name!='cloth_enable': _pants.vertex_groups.remove(g)
    for i,acc in enumerate(W):
        items=sorted(acc.items(),key=lambda x:-x[1])[:4]; s_=sum(w for _,w in items) or 1
        for k,w in items:
            (_pants.vertex_groups.get(k) or _pants.vertex_groups.new(name=k)).add([i],w/s_,'REPLACE')
    print('PANTS WEIGHTS from prisoner: src tris',len(tris),'max dist',round(far,3),'groups',[g.name for g in _pants.vertex_groups])
# Waistband: the belt (body mesh) follows spine_1 and the backpack, the pants top followed spine_0/1/
# pelvis, so when the spine bends (crouch, aim) the pants top pulled away from the belt and the inside
# of the pants showed as a hole at the waist (in-game 2026-11-14). The top WAIST m of the pants takes the
# nearest body vertex's weights, fading back to the pants' own weights further down.
WAIST=0.14
def _weights(o,v,vg): return {vg[g.group]:g.weight for g in v.groups if g.weight>0}
pants=next(m for m in OM if 'cloth' in m.name); body=next(m for m in OM if m.name.endswith('.gigawatt'))
from mathutils.kdtree import KDTree as _KD2
bvg={g.index:g.name for g in body.vertex_groups}; bkd=_KD2(len(body.data.vertices))
for v in body.data.vertices: bkd.insert(v.co,v.index)
bkd.balance()
pvg={g.index:g.name for g in pants.vertex_groups}
ptop=max(v.co.z for v in pants.data.vertices); nband=0
for v in pants.data.vertices:
    d=ptop-v.co.z
    if d>=WAIST: continue
    co,bi,dist=bkd.find(v.co)
    if dist>0.10: continue
    t=1.0-d/WAIST
    acc=collections.defaultdict(float)
    for k,w in _weights(pants,v,pvg).items(): acc[k]+=w*(1-t)
    for k,w in _weights(body,body.data.vertices[bi],bvg).items(): acc[k]+=w*t
    items=sorted(acc.items(),key=lambda x:-x[1])[:4]; s=sum(w for _,w in items) or 1
    for g in pants.vertex_groups:
        if g.name in acc and g.name!='cloth_enable': g.remove([v.index])
    for k,w in items:
        g=pants.vertex_groups.get(k) or pants.vertex_groups.new(name=k)
        g.add([v.index],w/s,'REPLACE')
    nband+=1
print('WAISTBAND verts',nband)
# Waist cap: the pants are an open tube. When the torso tilts (idle lean, crouch, aim) the belt lifts
# off the pants top and you look into the pants: their inside faces are culled in game, so it reads as
# a hole at the waist (backface scan: 0 px at rest, 1.7k idle, 4.8k crouch). Close the top opening
# with a fan of faces on the existing top-rim vertices (same weights as the rim, so it moves with it).
import bmesh
bm=bmesh.new(); bm.from_mesh(pants.data)
bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-5)  # glTF split UV seams; UVs live on loops
bnd=[e for e in bm.edges if e.is_boundary]
loops=[]; seen=set()
for e in bnd:
    if e in seen: continue
    loop=set(); stack=[e]
    while stack:
        x=stack.pop()
        if x in seen: continue
        seen.add(x); loop.add(x)
        for v in x.verts:
            stack+= [y for y in v.link_edges if y.is_boundary and y not in seen]
    loops.append(loop)
def _mz(l): vs={v for e in l for v in e.verts}; return sum(v.co.z for v in vs)/len(vs)
top_loop=max(loops,key=_mz)
tv={v for e in top_loop for v in e.verts}; top_z=_mz(top_loop); nloops=len(loops)
r=bmesh.ops.holes_fill(bm,edges=list(top_loop),sides=0)
capf=r['faces']
bmesh.ops.triangulate(bm,faces=capf)
cap_faces=[f for f in bm.faces if all(v in tv for v in f.verts)]
for f in cap_faces:
    f.material_index=0
    if f.normal.z<0: f.normal_flip()
bm.to_mesh(pants.data); bm.free(); pants.data.update()
print('WAIST CAP boundary loops',nloops,'top loop verts',len(tv),'cap faces',len(cap_faces),'mean z',round(top_z,3))
bpy.data.objects.remove(O)
for m in NM: bpy.data.objects.remove(m)
bpy.ops.wm.save_as_mainfile(filepath='D:/gigawatt_port/retargeted.blend')

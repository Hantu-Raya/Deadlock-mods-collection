import sys
sys.path.insert(0,"D:/gigawatt_port/tools/bscripts/addons/io_scene_valvesource2")
import datamodel as dm
def info(p):
    d=dm.load(p)
    joints={};mats=set();bounds=None;nverts=0;wts=set()
    for e in d.elements:
        if e.type=='DmeJoint' and 'transform' in e:
            t=e['transform'];joints[e.name]=(tuple(t['position']),tuple(t['orientation']))
        if e.type=='DmeMaterial': mats.add(e['mtlName'])
        if e.type=='DmeVertexData' and 'position$0' in e:
            ps=e['position$0'];nverts+=len(ps)
            mn=[min(p[i] for p in ps) for i in range(3)];mx=[max(p[i] for p in ps) for i in range(3)]
            bounds=(mn,mx) if bounds is None else ([min(a,b) for a,b in zip(bounds[0],mn)],[max(a,b) for a,b in zip(bounds[1],mx)])
            wts.add(e.get('jointCount'))
    return joints,mats,bounds,nverts,wts
import math
ref,_,_,_,_=info('D:/gigawatt_port/new_decomp/models/heroes_staging/gigawatt_prisoner/dmx/mesh/gigawatt_prisoner_skel.dmx')
_,omats,ob,onv,_=info('D:/gigawatt_port/new_decomp/models/heroes_staging/gigawatt_prisoner/gigawatt_prisoner_outer_costume.dmx')
print('ORIG outer bounds',[[round(x,1) for x in b] for b in ob],onv,'mats',omats)
for f in ['v3_body','v3_gun','v3_cloth']:
    j,m,b,nv,w=info(f'D:/Reduced_CSDK_13/content/citadel_addons/gigawatt_v3_port/models/heroes_staging/gigawatt_prisoner/dmx/{f}.dmx')
    print(f,'verts',nv,'bounds',[[round(x,1) for x in bb] for bb in b],'jointCount',w,'mats',sorted(m))
    if f=='v3_body':
        bad=[];
        for n,(p,q) in j.items():
            if n in ref:
                rp,rq=ref[n];dp=math.dist(p,rp);dq=1-abs(sum(a*c for a,c in zip(q,rq)))
                if dp>0.05 or dq>1e-4: bad.append((n,round(dp,3),round(dq,5)))
        print('joints',len(j),'ref',len(ref),'missing',len(set(ref)-set(j)),'extra',sorted(set(j)-set(ref))[:10],'mismatch',len(bad),bad[:8])
def tree(p):
    d=dm.load(p);par={}
    for e in d.elements:
        if e.type=='DmeJoint':
            for c in e.get('children',[]) or []: par[c.name]=e.name
    return par,d
rp,rd=tree('D:/gigawatt_port/new_decomp/models/heroes_staging/gigawatt_prisoner/dmx/mesh/gigawatt_prisoner_skel.dmx')
op,od=tree('D:/Reduced_CSDK_13/content/citadel_addons/gigawatt_v3_port/models/heroes_staging/gigawatt_prisoner/dmx/v3_body.dmx')
j,_,_,_,_=info('D:/Reduced_CSDK_13/content/citadel_addons/gigawatt_v3_port/models/heroes_staging/gigawatt_prisoner/dmx/v3_body.dmx')
print('missing',set(ref)-set(j))
for b in ['pelvis','trigger_hose_0','root_motion']: print(b,'ref parent',rp.get(b),ref.get(b),' ours parent',op.get(b),j.get(b))

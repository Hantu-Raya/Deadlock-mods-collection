import re,math,sys
def sk(f):
    t=open(f,encoding='utf8',errors='replace').read()
    def blk(key):
        i=t.find(key+' =');j=t.find('\n\t\t]',i);return t[i:j]
    names=re.findall(r'"([^"]+)"',blk('m_boneName'))
    par=[int(x) for x in re.findall(r'-?\d+',blk('m_nParent').split('[',1)[1])]
    pos=re.findall(r'\[\s*([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+)\s*\]',blk('m_bonePosParent'))
    rot=re.findall(r'\[\s*([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+)\s*\]',blk('m_boneRotParent'))
    return {n:(tuple(map(float,p)),tuple(map(float,r)),names[pa] if pa>=0 else None) for n,p,r,pa in zip(names,pos,rot,par)}

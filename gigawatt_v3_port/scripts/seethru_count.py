import json,sys,numpy as np
from PIL import Image
from scipy import ndimage
out={}
# Counts only the waist box of each render; the hose loops (open by design) sit outside it.
for tag in sys.argv[1:]:
    r=json.load(open(f'D:/gigawatt_port/renders/st/{tag}.json')); tot={}; per=[]
    for k,f in r.items():
        mask=np.asarray(Image.open(f).convert('L'))>25
        holes=ndimage.binary_opening(ndimage.binary_fill_holes(mask)&~mask)
        n=int(holes[130:290,110:290].sum()); tot[k.split(' ')[0]]=tot.get(k.split(' ')[0],0)+n; per.append((n,k))
    print(tag,tot); print('  worst',sorted(per,reverse=True)[:4])

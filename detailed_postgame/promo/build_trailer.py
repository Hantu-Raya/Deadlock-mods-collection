"""Join the v5.1 trailer: the title card, the coaches card, the recorded clips with their captions, the end card.

Needs promo/rec/board_raw.mp4, replay_raw.mp4 and replay_marks.json (local, not in git) and out/trailer/*.png
(node detailed_postgame/promo/render.cjs trailer). Writes out/trailer/detailed_postgame_v5.1_trailer.mp4 and the smaller
_upload.mp4.
Usage: py detailed_postgame/promo/build_trailer.py
"""
import json
import os
import subprocess as sp

HERE = os.path.dirname(os.path.abspath(__file__)).replace(os.sep, '/')
PR_ = HERE + '/rec/'
TR = HERE + '/out/trailer/'
XF = 0.45   # crossfade, s
MARKS = {m[0].split()[-1]: m[1] for m in json.load(open(PR_ + 'replay_marks.json'))}   # when each replay shot starts


BOARD = dict(json.load(open(PR_ + 'board_marks.json')))
STACKS = {m[0].split()[-1]: m[1] for m in json.load(open(PR_ + 'stacks_marks.json'))}


def shot(name, length, cap, skip=0.6):
    return ('replay_raw.mp4', round(MARKS[name] + skip, 2), length, cap)


# clip, start, length (s), caption
SEG = [('board_raw.mp4', round(BOARD['hover'] - 0.2, 2), 7.6, 'cap_01'), ('board_raw.mp4', round(BOARD['breakdown'] + 0.2, 2), 5.5, 'cap_02'), shot('city', 6.8, 'cap_03'),
       ('stacks_raw.mp4', round(STACKS['stacks'] + 1.6, 2), 9.4, 'cap_13'), ('stacks_raw.mp4', round(STACKS['bombs'] + 1.1, 2), 6.6, None), ('stacks_raw.mp4', round(STACKS['shields'] + 1.2, 2), 5.6, 'cap_14'),
       shot('street', 6.8, 'cap_04'), shot('holes', 7.8, 'cap_05'), shot('dummies', 8.6, 'cap_06'), shot('combo', 6.2, 'cap_07'), shot('cube', 6.2, 'cap_08'),
       shot('night', 5.2, 'cap_09'), shot('trails', 7.0, 'cap_10'), shot('map2d', 5.8, 'cap_11'), shot('finale', 7.8, 'cap_12')]
ZOOM = {7: 1.3, 9: 1.45, 10: 1.45, 11: 1.35}   # SEG indices: holes, combo, cube, night
PANEL = {3: 2.6, 4: 2.2, 5: 2.2}   # the stacks and shields shots zoom in on the left team's panel, at these places (x, y of the view)
AT = {3: (0.0, 0.89), 4: (0.0, 0.22), 5: (0.0, 0.5)}
def build_trailer(out, use_caps=True, title=2.8, coach=5.0, endd=4.0):
    ins=[]; fc=[]; labels=[]; k=0
    if use_caps and os.path.exists(TR+'title.png'):
        ins+=['-loop','1','-t',str(title),'-i',TR+'title.png']; fc.append(f'[0:v]scale=1920:1080,fps=60,format=yuv420p,setsar=1[s0]'); labels.append(('s0',title)); k=1
        ins+=['-loop','1','-t',str(coach),'-i',TR+'coach.png']; fc.append('[1:v]scale=1920:1080,fps=60,format=yuv420p,setsar=1[s1]'); labels.append(('s1',coach)); k=2
    for i,(src,st,du,cap) in enumerate(SEG):
        ins+=['-ss',str(st),'-t',str(du),'-i',PR_+src]; vi=k; k+=1
        lab=f's{len(labels)}'
        z=ZOOM.get(i)
        base=f'[{vi}:v]fps=60,scale=1920:1080,setsar=1'
        if z: base+=f",zoompan=z='min(1+{z-1}*on/90,{z})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1920x1080:fps=60"
        if i in PANEL:
            z, (x, y) = PANEL[i], AT[i]
            base+=f",zoompan=z='min(1+{z-1}*max(on-20,0)/50,{z})':x='(iw-iw/zoom)*{x}':y='(ih-ih/zoom)*{y}':d=1:s=1920x1080:fps=60"
        if use_caps and cap and os.path.exists(TR+cap+'.png'):
            ins+=['-loop','1','-t',str(du),'-i',TR+cap+'.png']; ci=k; k+=1
            fc.append(f'[{ci}:v]format=rgba,fade=t=in:st=0.35:d=0.35:alpha=1,fade=t=out:st={du-0.8:.2f}:d=0.35:alpha=1[c{i}]')
            fc.append(f'{base}[v{i}];[v{i}][c{i}]overlay=0:0:format=auto,format=yuv420p[{lab}]')
        else: fc.append(f'{base},format=yuv420p[{lab}]')
        labels.append((lab,du))
    if use_caps and os.path.exists(TR+'end.png'):
        ins+=['-loop','1','-t',str(endd),'-i',TR+'end.png']; fc.append(f'[{k}:v]scale=1920:1080,fps=60,format=yuv420p,setsar=1[s{len(labels)}]'); labels.append((f's{len(labels)}',endd)); k+=1
    cur,acc=labels[0][0],labels[0][1]
    for j,(lab,du) in enumerate(labels[1:],1):
        nxt=f'x{j}'; fc.append(f'[{cur}][{lab}]xfade=transition=fade:duration={XF}:offset={acc-XF:.3f}[{nxt}]'); cur=nxt; acc=acc+du-XF
    fc.append(f'[{cur}]fade=t=in:st=0:d=0.4,fade=t=out:st={acc-0.6:.2f}:d=0.6[outv]')
    cmd=['ffmpeg','-y','-hide_banner','-loglevel','error','-filter_complex_threads','2']+ins+['-filter_complex',';'.join(fc),'-map','[outv]','-c:v','libx264','-preset','slow','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart',out]
    r=sp.run(cmd,capture_output=True,text=True); return r.returncode, r.stderr[-800:], round(acc,2)


if __name__ == '__main__':
    full = TR + 'detailed_postgame_v5.1_trailer.mp4'
    part = full.replace('.mp4', '.part.mp4')   # the old trailer stays until a whole new one is there
    code, err, length = build_trailer(part)
    if code:
        os.remove(part)
        raise SystemExit(err)
    os.replace(part, full)
    sp.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-i', full, '-c:v', 'libx264', '-preset', 'slow', '-crf', '24',
            '-vf', 'fps=60', '-movflags', '+faststart', full.replace('.mp4', '_upload.mp4')], check=True)
    print(full, length, 's')

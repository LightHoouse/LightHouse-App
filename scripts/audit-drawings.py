"""Compare the screenshots with the expected Paint outlines and actual API results."""
from pathlib import Path
import json,sys,math,hashlib
import numpy as np
from PIL import Image
root=Path(sys.argv[1])
def points(obj):
    x,y,w,h=(obj[k] for k in ('x','y','w','h'))
    tool=obj['tool']
    if tool=='Line': v=[(x,y),(x+w,y+h)]
    elif tool=='Rectangle': v=[(x,y),(x+w,y),(x+w,y+h),(x,y+h),(x,y)]
    elif tool=='Triangle': v=[(x+w/2,y),(x+w,y+h),(x,y+h),(x+w/2,y)]
    elif tool=='Oval':
        return [(x+w*(1+math.cos(a))/2,y+h*(1+math.sin(a))/2) for a in np.arange(0,math.tau,.08)]
    elif tool=='Five-point star':
        v=[(.5,0),(.62,.38),(1,.38),(.69,.62),(.81,1),(.5,.76),(.19,1),(.31,.62),(0,.38),(.38,.38),(.5,0)]
        v=[(x+w*a,y+h*b) for a,b in v]
    else: raise ValueError(tool)
    return [(a+(c-a)*t,b+(d-b)*t) for (a,b),(c,d) in zip(v,v[1:]) for t in np.linspace(0,1,31)]
def coverage(im,obj):
    p=points(obj)
    count=0
    for x,y in p:
        u,v=round(16+.86*x),round(11+.86*y)
        if im[v-5:v+6,u-5:u+6].min()<140:count+=1
    return round(count/len(p),3)

def figma_checks(image,obj):
    """Check the final rendering separately from the selection feedback."""
    x,y,w,h=(obj[k] for k in ('x','y','w','h'))
    tool=obj['tool']
    def pos(a,b):return round(10+.86*a),round(10+.86*b)
    left,top=pos(x,y)
    right,bottom=pos(x+w,y+h)
    crop=image[top-5:bottom+6,left-5:right+6]
    if tool=='Text':return int((crop<150).sum())>=6
    if tool=='Frame':return (image[45:575,45:835]>180).mean()>.86
    if tool=='Line':
        total=0
        for a,b in points(obj):
            u,v=pos(a,b)
            region=image[v-8:v+9,u-8:u+9]
            # Figma can use a light stroke against a grey fill.
            total+=int(np.ptp(region)>=15)
        return total>=17
    return int(((crop>=199)&(crop<=229)).sum())>=12

results=[]
review={}
for passed in sorted(root.glob('*.passed.json')):
    prefix=passed.name.split('.')[0]
    def load(ext):return json.loads((root/(prefix+'.'+ext+'.json')).read_text(encoding='utf-8'))
    p,d,s,ai=load('plan'),load('desktop'),load('passed'),load('ai')
    assert p['id']==s['id']==int(prefix)
    assert s['recordingId']==p['recordingId']==d['recordingId'] and d['verified']
    assert s['confirmed']==len(d['times'])==len(p['actions'])==ai[-1]['total']>=20
    assert ai[-1]['source']=='ai' and ai[-1]['seq']==1 and ai[-1]['mode']=='guide' and ai[-1]['explanation']
    assert sorted(d['times'])==d['times']
    assert len(d['changed'])==len(p['objects']) and min(d['changed'])>0
    png=root/(prefix+'.png')
    image=np.asarray(Image.open(png).convert('L'))
    assert image.std()>5
    scores=[]
    if p['app']=='Paint':
        scores=[coverage(image,obj) for obj in p['objects']]
        flags=[(i+1,v) for i,v in enumerate(scores) if v<.80]
    else:
        flags=[(i+1,obj['tool']) for i,obj in enumerate(p['objects']) if not figma_checks(image,obj)]
    if flags:
        print('Inspect',prefix,flags)
        review[prefix]=flags
        continue
    results.append(dict(id=p['id'],app=p['app'],name=p['name'],confirmed=s['confirmed'],objects=len(p['objects']),
         minCoverage=min(scores) if scores else None,sha256=hashlib.sha256(png.read_bytes()).hexdigest()))
assert len(set(r['sha256'] for r in results))==len(results)
print(len(results),'verified projects,',sum(r['confirmed'] for r in results),'actions,',sum(r['objects'] for r in results),'objects')
(root/'audit.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
(root/'review.json').write_text(json.dumps(review,indent=2),encoding='utf-8')

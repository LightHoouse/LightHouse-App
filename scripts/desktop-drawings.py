"""Windows QA worker. Requires a dedicated, blank, maximized Paint or a blank Figma QA page.
Run in app with py scripts/desktop-drawings.py OUTPUT Paint HWND --drive
Only feed the generated local test directory. Do not use a working document.
"""
import ctypes, json, sys, time, subprocess, pathlib, os
import numpy as np
from PIL import ImageGrab
import win32gui as gui, win32api as api, win32con as con

ctypes.windll.user32.SetProcessDpiAwarenessContext(-4)
root=pathlib.Path(sys.argv[1])
app=sys.argv[2]
hwnd=int(sys.argv[3])
if sys.argv[4] != '--drive' or app not in ['Paint','Figma']: raise ValueError('Explicit opt-in required')
if __debug__ is False: raise RuntimeError('Safety checks require normal Python')
sleep=time.sleep
paint=app=='Paint'
rect=gui.GetWindowRect(hwnd)
width,height=api.GetSystemMetrics(0),api.GetSystemMetrics(1)
assert (width,height)==(1760,990)
assert rect==((-8,-8,1768,950) if paint else (13,60,1747,929))
def log(*msg): print(time.strftime('%H:%M:%S'),*msg,flush=True)
def file(i,s):return root/f'{i:03}.{s}'
def guard(*points):
    assert not (root/'STOP').exists() and not (root/'PAUSE').exists(),'Paused'
    assert gui.GetForegroundWindow()==hwnd and gui.GetWindowRect(hwnd)==rect,'Editor lost focus'
    title=gui.GetWindowText(hwnd)
    assert title=='Untitled - Paint' if paint else title.startswith('Untitled') and 'Figma' in title
    for pt in points:
        assert gui.GetAncestor(gui.WindowFromPoint(pt),2)==hwnd,('Covered',pt)
def move(pt):
    x,y=pt
    api.mouse_event(0x8001,int((x+.5)*65536/width),int((y+.5)*65536/height),0,0)
def press(key,ctrl=False):
    guard()
    if ctrl: api.keybd_event(17,0,0,0)
    try:
        api.keybd_event(key,0,0,0);sleep(.012);api.keybd_event(key,0,2,0)
    finally:
        if ctrl: api.keybd_event(17,0,2,0)
def stroke(start,end=None):
    guard(start,end or start)
    # Figma starts on the first significant mousemove. Approach the intended
    # point from just outside the shape so that the first move lands on it.
    origin=tuple(a-max(-6,min(6,b-a)) for a,b in zip(start,end)) if end and not paint else start
    move(origin);sleep(.033 if paint else (.045 if end else .02))
    guard(start)
    assert api.GetCursorPos()==origin, 'Pointer moved'
    api.mouse_event(2,0,0,0,0)
    try:
        sleep(.024)
        if end:
            if not paint:
                for distance in (0,1,0):
                    move(tuple(a+max(-distance,min(distance,b-a)) for a,b in zip(start,end)))
                    sleep(.027)
            parts=4
            for j in range(1,parts+1):
                move(tuple(round(a+(b-a)*j/parts) for a,b in zip(start,end)))
                sleep(.014 if paint else .01)
            if not paint:sleep(.023)
            assert api.GetCursorPos()==end,'Pointer moved during stroke'
    finally: api.mouse_event(4,0,0,0,0)
    sleep(.052 if paint else .044)
def controls(kind=app):
    data=json.loads(subprocess.check_output(['node','scripts/drawing-controls.mjs',str(hwnd),
                                             kind,json.dumps(rect)],timeout=18))
    return {k:tuple(v) for k,v in data.items()}
def stamp():return int(time.time()*1000)
def grab():
    guard((box[0],box[1]),(box[2]-1,box[3]-1),(875,540))
    return ImageGrab.grab(bbox=box)
def pos(x,y):return round(ox+x*scale),round(oy+y*scale)
def checkstep(a,obj):
    m=a['motion']
    start,end=m['start'],m['end']
    coords=[round(start[0]*1000),round(start[1]*700),round((end[0]-start[0])*1000),round((end[1]-start[1])*700)]
    assert coords==[obj[k] for k in ('x','y','w','h')]
    return pos(start[0]*1000,start[1]*700),pos(end[0]*1000,end[1]*700)
def delta(before,after,start,end,pad=4):
    x1,x2=sorted((start[0]-box[0],end[0]-box[0]))
    y1,y2=sorted((start[1]-box[1],end[1]-box[1]))
    region=(max(0,x1-pad),max(0,y1-pad),x2+pad+1,y2+pad+1)
    a=np.asarray(before.crop(region),dtype=np.int16)
    b=np.asarray(after.crop(region),dtype=np.int16)
    return int((np.abs(a-b).max(axis=2)>18).sum())
def save(p,im,times,marks):
    assert len(p['actions'])==len(times) and len(marks)==len(p['objects']) and min(marks)>0
    i=p['id']
    im.save(file(i,'png'))
    tmp=file(i,'desktop.tmp')
    tmp.write_text(json.dumps(dict(recordingId=p['recordingId'],times=times,changed=marks,verified=True)))
    tmp.replace(file(i,'desktop.json'))
    log('DRAWN',i,len(times),'actions',len(marks),'marks',min(marks),'min pixels')
def clear_paint(im):
    guard()
    assert grab().tobytes()==im.tobytes(),'Canvas changed outside the test'
    press(65,True);sleep(.13);press(46);sleep(.15);press(27);sleep(.06)
    assert grab().convert('L').getextrema()==(255,255),'Paint did not clear'
def draw_paint(p):
    before=grab()
    assert before.convert('L').getextrema()==(255,255),'Expected a blank Paint canvas'
    times=[];marks=[];tool=None
    for a in p['actions']:
        if a['event']=='click':
            tool=a['target']
            stroke(tools[tool])
        else:
            assert a['event']=='dragDrop'
            obj=p['objects'][len(marks)]
            assert tool==obj['tool']
            start,end=checkstep(a,obj)
            stroke(start,end)
            # Paint retains the shape handles until a tool change. Commit it
            # before starting another segment at the same point.
            stroke(tools['Pencil'])
            after=grab()
            count=delta(before,after,start,end)
            if count<6:
                sleep(.18);after=grab();count=delta(before,after,start,end)
            if count<6:
                after.save(file(p['id'],'problem.png'))
                raise RuntimeError(('Missing mark',p['id'],len(marks)+1,tool,start,end,count))
            marks.append(count);before=after
            if len(times)+1<len(p['actions']) and p['actions'][len(times)+1]['event']=='dragDrop':
                stroke(tools[tool])
        times.append(stamp())
    move((1390,750));sleep(.12)
    im=grab()
    save(p,im,times,marks)
    return im

def type_label(value):
    # Labels are local sample strings. Never read or replace the clipboard.
    assert value and all(ch.isascii() and (ch.isalnum() or ch in ' -') for ch in value)
    guard()
    for char in value:
        vk=api.VkKeyScan(char)
        assert vk>=0 and vk<512
        shifted=bool(vk&256)
        if shifted:api.keybd_event(16,0,0,0)
        try:
            api.keybd_event(vk&255,0,0,0)
            api.keybd_event(vk&255,0,2,0)
        finally:
            if shifted:api.keybd_event(16,0,2,0)
    sleep(.085)

def selection_visible(im,start,end):
    # Selected Figma layers have a blue outline. It can be the only visible
    # difference when the child and parent rectangles share the same fill.
    l,r=sorted([start[0]-box[0],end[0]-box[0]])
    t,b=sorted([start[1]-box[1],end[1]-box[1]])
    region=np.asarray(im.crop((l-5,t-5,r+6,b+6)),dtype=np.int16)
    blue=(region[:,:,2]-region[:,:,0]>50)&(region[:,:,1]>70)
    return int(blue.sum())

def figma_choice(name,menu,retry=True):
    if menu:
        assert name in popup
        stroke(popup[name])
    else:
        stroke(tools['slot'] if name in popup else tools[name])
    if name=='Shape tools':
        sleep(.06)
        return
    # Inspect the active state on the actual toolbar, before any drag.
    x,y=tools['slot'] if name in popup else tools[name]
    for attempt in range(26):
        icon=np.asarray(ImageGrab.grab((x-11,y-11,x+11,y+11)),dtype=np.int16)
        if ((icon[:,:,2]-icon[:,:,0]>55)&(icon[:,:,1]>75)).sum()>35:
            if menu:sleep(.09)
            return
        sleep(.055)
    if retry:
        unselect();sleep(.15)
        if menu:
            figma_choice('Shape tools',False);sleep(.22)
        return figma_choice(name,menu,False)
    raise RuntimeError(('Tool inactive',name,x,y))

def unselect():
    press(27);sleep(.047)
    move((1288,362))

def contrast_line():
    # In this calibrated Edge layout, a line starting on an existing dark
    # stroke can receive a white stroke. Verify the UIA swatch before editing.
    def white():
        return np.asarray(ImageGrab.grab((1355,739,1362,746))).min()>245
    sleep(.19)
    if not white():return False
    for attempt in range(3):
        try:
            elements=json.loads(subprocess.check_output([r'native\bin\LighthouseBridge.exe','snapshot',str(hwnd)],timeout=15))['elements']
            break
        except (subprocess.CalledProcessError,subprocess.TimeoutExpired):
            if attempt==2:raise
            sleep(.3)
    def contains(el,x,y):
        if not el.get('boundsNorm'):return False
        a,b,w,h=el['boundsNorm']
        return a<=(x-13)/1734<=a+w and b<=(y-60)/869<=b+h
    if not any(e['name']=='Solid color hex: FFFFFF' and contains(e,1358,742) for e in elements):return False
    assert any(e['name']=='Color' and contains(e,1394,742) for e in elements)
    stroke((1394,742));sleep(.11)
    press(65,True);type_label('000000')
    press(9);sleep(.18)
    stroke((1520,600));sleep(.12)
    assert not white(),'White stroke still selected'
    return True

def clear_figma(im):
    # Delete only the frame created by this run, selected via its title.
    guard()
    assert grab().tobytes()==im.tobytes(),'Canvas changed outside the test'
    assert np.asarray(im)[40,40].min()>225,'Expected the test frame'
    corner=pos(20,20)
    for attempt in range(3):
        if attempt:
            unselect();sleep(.16)
            if grab().convert('L').getextrema()==(30,30):return
            assert grab().tobytes()==im.tobytes(),'Unexpected change while selecting the test frame'
        # Select the top-level test frame through its layer row. Clicking the
        # canvas title twice on a slow renderer can enter rename mode.
        stroke((145,390))
        move((1288,362))
        sleep(.18)
        for _ in range(10):
            if selection_visible(grab(),corner,pos(980,680))>=750:break
            sleep(.1)
        else:continue
        press(46)
        for _ in range(10):
            sleep(.1)
            if grab().convert('L').getextrema()==(30,30):return
    raise RuntimeError('Figma did not clear')

def draw_figma(p):
    before=grab()
    assert before.convert('L').getextrema()==(30,30),'Expected blank QA page'
    times=[];marks=[];tool=None;menu=False;slot='Rectangle'
    corrections=[]
    for a in p['actions']:
        kind=a['event']
        if kind=='click':
            tool=a['target']
            if tool in popup and not menu:assert slot==tool
            figma_choice(tool,menu)
            if menu:slot=tool
            menu=tool=='Shape tools'
        elif kind=='dragDrop':
            obj=p['objects'][len(marks)]
            assert not menu and tool==obj['tool']
            start,end=checkstep(a,obj)
            stroke(start,end)
            sleep(.036)
            selected=grab()
            count=selection_visible(selected,start,end)
            for _ in range(12):
                if count>=6:break
                sleep(.07);selected=grab();count=selection_visible(selected,start,end)
            if tool=='Frame':
                for _ in range(12):
                    if np.asarray(selected)[42,42].min()>200:break
                    sleep(.06);selected=grab()
                assert np.asarray(selected)[42,42].min()>200, 'Frame missed the origin'
            if tool!='Text':
                if tool=='Line' and contrast_line():
                    corrections.append(len(marks)+1)
                    log('Contrast correction',p['id'],len(marks)+1)
                unselect()
                after=grab()
                change=delta(before,after,start,end)
                if count<6 and change<6:
                    raise RuntimeError(('Missing shape',len(marks)+1,tool,count,change))
                marks.append(max(count,change))
                before=after
        elif kind=='type':
            assert tool=='Text' and obj['text'] and count>=6,('No text box',len(marks)+1,count)
            type_label(obj['text'])
        else:
            assert kind=='keypress' and a['key']=='Escape' and tool=='Text'
            unselect();unselect()
            after=grab()
            change=delta(before,after,start,end)
            for _ in range(8):
                if change>8:break
                sleep(.08);after=grab();change=delta(before,after,start,end)
            assert change>8,('Missing label',obj['text'],change)
            marks.append(change)
            before=after
        times.append(stamp())
    if slot!='Rectangle':
        figma_choice('Shape tools',False)
        figma_choice('Rectangle',True)
        unselect()
    sleep(.15)
    im=grab()
    if corrections:file(p['id'],'contrast.json').write_text(json.dumps(corrections))
    save(p,im,times,marks)
    return im

if paint:
    box=(434,227,1326,851)
    ox,oy,scale=450,238,.86
    ids=[*range(51,101),*range(151,201)]
else:
    box=(390,205,1270,827)
    ox,oy,scale=400,215,.86
    ids=[*range(1,51),*range(101,151)]
guard()
tools=controls()
if not paint:
    tools['slot']=tools['Rectangle']
    stroke(tools['Shape tools']);sleep(.24)
    popup=controls('menu')
    press(27);sleep(.13)
    log('MENU',popup)
log('READY',app,tools)
limit=int(os.environ.get('DRAW_LIMIT','200'))
selected={int(i) for i in sys.argv[5:]}
last=None
if os.environ.get('PREVIOUS_TEST'):
    from PIL import Image
    last=Image.open(root/os.environ['PREVIOUS_TEST']).convert('RGB')
for i in ids:
    if selected and i not in selected:continue
    if file(i,'passed.json').exists() or file(i,'desktop.json').exists():continue
    if limit<=0:break
    deadline=time.time()+100
    while not file(i,'plan.json').exists() and time.time()<deadline:
        guard();sleep(.5)
    if not file(i,'plan.json').exists():log('NO GUIDE',i);continue
    p=json.loads(file(i,'plan.json').read_text(encoding='utf-8'))
    assert p['app']==app and p['id']==i
    if last:
        if paint:clear_paint(last)
        else:clear_figma(last)
    log('START',i,p['name'])
    last=draw_paint(p) if paint else draw_figma(p)
    limit-=1
log('COMPLETE',app)

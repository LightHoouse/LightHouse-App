import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchFollow,inTutorialApp} from './dist/follow.js';
import {buildClassroom} from './dist/classroom.js';

const figma=(name,event='click',controlType='Button',automationId='')=>({event,target:{automationId,name,controlType},window:{process:'Figma'}});
const plan=[
 {stepId:'a',seq:1,...figma('Frame tool')},
 {stepId:'b',seq:2,...figma('','dragDrop','Pane','__document__')},
 {stepId:'c',seq:3,...figma('Fill')},
 {stepId:'d',seq:4,event:'keypress',key:'A',modifiers:['Shift'],target:{automationId:'',name:'Canvas',controlType:'Pane'},window:{process:'Figma'}},
 {stepId:'e',seq:5,...figma('Auto layout')},
 {stepId:'f',seq:6,event:'click',target:{automationId:'share',name:'Share',controlType:'Button'},window:{process:'chrome'}},
];

test('student clicks match recorded steps on their own PC',()=>{
 assert.equal(matchFollow(plan,-1,figma('Frame tool')),0);
 assert.equal(matchFollow(plan,0,figma('','dragDrop','Pane','__document__')),1);
 // Skipping a step is fine, going backwards is not.
 assert.equal(matchFollow(plan,1,figma('Auto layout')),4);
 assert.equal(matchFollow(plan,4,figma('Frame tool')),-1);
 // Labels are compared without case and counters.
 assert.equal(matchFollow(plan,1,figma('fill (2)')),2);
 // Shortcuts need the same key and modifiers.
 assert.equal(matchFollow(plan,2,{event:'keypress',key:'A',modifiers:['Shift'],target:{name:'Canvas'},window:{process:'Figma'}}),3);
 assert.equal(matchFollow(plan,2,{event:'keypress',key:'A',modifiers:[],target:{name:'Canvas'},window:{process:'Figma'}}),-1);
 // Any browser counts as the same app, and automation ids win over labels.
 assert.equal(matchFollow(plan,4,{event:'click',target:{automationId:'share',name:'Bagikan',controlType:'Button'},window:{process:'msedge'}}),5);
 // A click in another app does not move the student.
 assert.equal(matchFollow(plan,0,{event:'click',target:{name:'Fill'},window:{process:'notepad'}}),-1);
 assert.equal(inTutorialApp(plan,{event:'click',window:{process:'Figma.exe'}}),true);
 assert.equal(inTutorialApp(plan,{event:'click',window:{process:'discord'}}),false);
});

test('canvas drags only match nearby steps',()=>{
 const drags=[{stepId:'1',seq:1,...figma('Fill')},...Array.from({length:6},(_,i)=>({stepId:'x'+i,seq:i+2,...figma('Layer '+i)})),{stepId:'z',seq:9,...figma('','dragDrop','Pane','__document__')}];
 assert.equal(matchFollow(drags,0,figma('','dragDrop','Pane','__document__')),-1);
 assert.equal(matchFollow(drags,5,figma('','dragDrop','Pane','__document__')),7);
});

const min=60_000,now=1_900_000_000_000;
const lesson=Array.from({length:10},(_,i)=>({stepId:`20000000-0000-4000-8000-${String(i).padStart(12,'0')}`,seq:i+1,event:'click',label:'Click '+i,instruction:'',app:'Figma',process:'Figma',title:'Login – Figma',timestamp:now-(30-i*3)*min}));
const raw=lesson.map(s=>({stepId:s.stepId,seq:s.seq}));
const followed=(memberId,count,lagMin)=>lesson.slice(0,count).map(s=>({memberId,stepId:s.stepId,at:s.timestamp+lagMin*min,resolved:true,interaction:'followed'}));

test('during a live lesson students are measured by how far behind the assistant they are',()=>{
 const students=[
  {memberId:'keeping',name:'Keeping up',joinedAt:now-31*min,followAt:now,lastActiveAt:now-20_000},
  {memberId:'behind',name:'Falling behind',joinedAt:now-31*min,followAt:now,lastActiveAt:now-30_000},
  {memberId:'lost',name:'Far behind',joinedAt:now-31*min,followAt:now,lastActiveAt:now-8*min},
  {memberId:'asked',name:'Asked once',joinedAt:now-31*min,followAt:now,lastActiveAt:now-10_000,guideProgress:{stepId:lesson[2].stepId,state:'waiting',at:now-25*min}},
  {memberId:'ghost',name:'Not running Lighthouse',joinedAt:now-31*min},
 ];
 const acks=[
  ...followed('keeping',10,0.5),
  ...followed('behind',9,0.5),
  ...followed('lost',6,0.5),
  {memberId:'asked',stepId:lesson[2].stepId,at:now-25*min,resolved:true},
  {memberId:'asked',stepId:lesson[2].stepId,at:now-24.5*min,resolved:true,interaction:'target-clicked'},
  ...followed('asked',9,1).slice(3),
 ];
 const view=buildClassroom({now,group:{promptLimit:null},recording:{recordingId:'r',name:'Login page',status:'recording',createdAt:now-31*min},students,acks,questions:[],announcements:[]},lesson,raw);
 const by=Object.fromEntries(view.students.map(s=>[s.memberId,s]));
 assert.equal(by.keeping.status,'caughtUp');
 // The assistant did step 10 three minutes ago; this student still has to do it but is clicking away, so it is a warning, not an alarm.
 assert.equal(by.behind.status,'slow');
 assert.equal(by.behind.behindSteps,1);
 assert.ok(Math.abs(by.behind.behindMs-3*min)<1000);
 assert.equal(by.lost.behindSteps,4);
 assert.ok(by.lost.reasons.some(r=>r.kind==='time'&&r.text.includes('behind you')));
 assert.ok(by.lost.reasons.some(r=>r.kind==='idle'));
 // Asking Lighthouse once and then carrying on alone does not leave the student stuck on that step.
 assert.equal(by.asked.current,9);
 assert.equal(by.ghost.status,'idle');
});

import {drawingBlocker, firstMissing, recordedSize, shapeTool} from './dist/figma-guide.js';
import {normalizeStepFlow} from './dist/target-match.js';

const zoom = n => ({visibleNames:[n+'%, zoom and view options']});
const wheel = { ...figma('','scroll','Group','react-page'), direction:'up', modifiers:['Control'], scrollDelta:[0,120] };
const ellipse = {...figma('','dragDrop','Group','react-page'),motion:{start:[.39,.57],end:[.42,.63]},
 capture:{preState:zoom(328),postState:{visibleNames:['Figma size Ellipse 13 14']}}};
const drawing = [figma('Polygon'),figma('Ellipse'),wheel,wheel,ellipse].map((s,i)=>({...s,seq:i+1,stepId:'s'+i}));

test('Figma folds wheel gestures into measured zoom and keeps unknown zoom events',()=>{
 assert.deepEqual(normalizeStepFlow([...drawing,wheel],'Figma').map(s=>s.seq),[1,2,5]);
 assert.equal(normalizeStepFlow([...drawing.slice(0,4),{...drawing[4],capture:null}],'Figma').length,5);
 assert.equal(matchFollow(drawing,1,{...wheel,modifiers:[]}),-1);
 assert.equal(matchFollow(drawing,1,wheel),2);
 assert.equal(matchFollow(drawing,-1,figma('Ellipse')),-1);
});

test('Figma checks live zoom and tool even when the question points straight at a drag',()=>{
 const old={...drawing[4],capture:{preState:zoom(328)}};
 assert.equal(shapeTool(old,drawing),'Ellipse');
 const live={...zoom(328),elements:[{name:'Ellipse',role:'Button',checkedValue:true}]};
 assert.match(drawingBlocker(old,'Ellipse',{...live,...zoom(104)}),/328%/);
 assert.match(drawingBlocker(old,'Ellipse',{}),/328%/);
 assert.match(drawingBlocker(old,'Ellipse',zoom(328)),/Select Ellipse/);
 assert.equal(drawingBlocker(old,'Ellipse',live),undefined);
 assert.equal(shapeTool({...old,capture:{preState:{elements:[{name:'Color picker reticle'}]}}},drawing),undefined);
 assert.equal(recordedSize(old),undefined);
});

test('Figma passive matching rejects wrong dimensions, shape, and position',()=>{
 const seen={...ellipse,figmaSize:'Figma size Ellipse 13 14'};
 assert.equal(matchFollow(drawing,3,seen),4);
 for(const figmaSize of [undefined,'Figma size Rectangle 13 14','Figma size Ellipse 14 15']){
   assert.equal(matchFollow(drawing,3,{...seen,figmaSize}),-1);
 }
 assert.equal(matchFollow(drawing,3,{...seen,motion:{start:[.6,.57],end:[.63,.63]}}),-1);
 assert.equal(matchFollow(drawing,3,{...seen,motion:{start:[.39,.57],end:[.52,.71]}}),-1);
});

test('a question or a later gesture cannot finish a skipped roof on the student or assistant side',()=>{
 const ids=['s1','s2','s3','s4'];
 assert.equal(firstMissing(drawing,ids),0);
 assert.equal(firstMissing(drawing,[...ids,'s0']),5);
 const steps=drawing.map(s=>({...s,app:'Figma',process:'Figma',label:'Shape'}));
 const data={now:5000,group:{},recording:{recordingId:'r',status:'recording',createdAt:0},
   students:[{memberId:'s',name:'Student',joinedAt:0,guideProgress:{stepId:'s4',at:4000,state:'guiding'}}],
   questions:[],announcements:[],acks:ids.map(stepId=>({stepId,memberId:'s',at:1000,interaction:'gesture-completed'}))};
 const row=buildClassroom(data,steps,steps).students[0];
 assert.equal(row.current,0);
 assert.equal(row.completed,4);
 assert.notEqual(row.status,'caughtUp');
 data.acks.push({...data.acks[0],stepId:'s0'});
 assert.equal(buildClassroom(data,steps,steps).students[0].status,'caughtUp');
});

test('Figma checks document coordinates independently of the canvas pan',()=>{
 const recorded={...drawing[4],capture:{postState:{visibleNames:['Figma size Ellipse 13 14 X-335 Y74']}}};
 const plan=[...drawing.slice(0,4),recorded];
 const shifted={...ellipse,motion:{start:[.62,.25],end:[.65,.31]}};
 assert.equal(matchFollow(plan,3,{...shifted,figmaSize:'Figma size Ellipse 13 14 X-335 Y74'}),4);
 assert.equal(matchFollow(plan,3,{...ellipse,figmaSize:'Figma size Ellipse 13 14 X-316 Y74'}),-1);
 assert.equal(matchFollow(plan,3,{...ellipse,figmaSize:'Figma size Ellipse 13 14'}),-1);
});

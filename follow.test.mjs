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

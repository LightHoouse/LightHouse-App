import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildClassroom} from './dist/classroom.js';
import {redactText,redactDeep} from './dist/redact.js';

const now=1_800_000_000_000,min=60_000;
const plan=[1,2,3,4].map(seq=>({stepId:`00000000-0000-4000-8000-00000000000${seq}`,seq,event:'click',label:`Click Step ${seq}`,instruction:`Click Step ${seq}.`,app:'Excel'}));
const raw=plan.map(step=>({stepId:step.stepId,seq:step.seq}));
const id=n=>plan[n].stepId;
function student(memberId,acks,extra={}){return {student:{memberId,name:memberId,joinedAt:now-30*min,...extra},acks:acks.map(([step,ago,done])=>({memberId,stepId:id(step),at:now-ago*min,resolved:true,...(done?{interaction:'target-clicked'}:{})}))};}

test('classroom status separates done, on track, slow and stuck students',()=>{
 const rows=[
  student('done',[[0,20],[0,19,1],[1,18],[1,17,1],[2,16],[2,15,1],[3,14],[3,13,1]]),
  student('fast',[[0,4],[0,3.5,1],[1,1]]),
  student('slow',[[0,6],[0,5,1],[1,2.5]]),
  student('stuck',[[0,9],[0,8,1],[1,7,1],[2,6]]),
  student('blocked',[[0,2]],{guideProgress:{stepId:id(0),state:'blocked',reason:'target',at:now-min}}),
 ];
 const view=buildClassroom({now,group:{promptLimit:null},recording:{recordingId:'r',name:'Pivot',status:'ready',createdAt:now-40*min},
  students:rows.map(r=>r.student),acks:rows.flatMap(r=>r.acks),questions:[{memberId:'stuck',stepId:id(2),question:'Sales is missing',at:now-2*min},{memberId:'blocked',stepId:id(2),question:'sales is missing!',at:now-min}],announcements:[]},plan,raw);
 const status=Object.fromEntries(view.students.map(s=>[s.memberId,s.status]));
 assert.deepEqual(status,{done:'done',fast:'onTrack',slow:'slow',stuck:'stuck',blocked:'stuck'});
 assert.equal(view.summary.stuck,2);
 assert.equal(view.summary.done,1);
 assert.equal(view.students[0].status,'stuck');
 assert.equal(view.students.find(s=>s.memberId==='stuck').current,2);
 assert.equal(view.steps[2].topQuestions[0].count,2);
 assert.ok(view.bottleneck);
 assert.equal(view.students.find(s=>s.memberId==='done').cells.every(c=>c==='done'),true);
});

test('redaction removes personal data but keeps ordinary labels',()=>{
 assert.equal(redactText('Inbox - adrian@gmail.com - Gmail'),'Inbox - <email> - Gmail');
 assert.equal(redactText('C:\\Users\\ADRIAN PRATAMA\\Desktop\\a.docx'),'C:\\Users\\<user>\\Desktop\\a.docx');
 assert.equal(redactText('NIM 2602123456'),'NIM <number>');
 assert.equal(redactText('Save'),'Save');
 assert.equal(redactText('Step 5 of 8'),'Step 5 of 8');
 const step=redactDeep({target:{name:'Reply to bob@x.io'},window:{title:'bob@x.io',url:'https://mail.example'},timestamp:5});
 assert.deepEqual(step,{target:{name:'Reply to <email>'},window:{title:'<email>',url:'https://mail.example'},timestamp:5});
});

import {buildParts,documentOf} from './dist/parts.js';
const sec=1000,t0=1_800_000_000_000;
const st=(i,process,title,gap=5,extra={})=>({stepId:`10000000-0000-4000-8000-${String(i).padStart(12,'0')}`,seq:i+1,process,title,url:null,timestamp:t0+i*gap*sec,...extra});

test('parts split on app switch, new file and long pauses, but ignore quick detours',()=>{
 const steps=[
  st(0,'chrome','Figma - Google Chrome',5,{url:'https://www.figma.com'}),st(1,'chrome','Figma - Google Chrome',5,{url:'https://www.figma.com'}),
  st(2,'Figma','Login page – Figma'),st(3,'Figma','Login page – Figma'),st(4,'Figma','Login page – Figma'),
  st(5,'explorer',''),
  st(6,'Figma','Login page – Figma'),
  {...st(7,'Figma','Login page – Figma'),timestamp:t0+7*5*sec+120*sec},st(8,'Figma','Login page – Figma'),
  st(9,'Figma','Dashboard – Figma'),st(10,'Figma','Dashboard – Figma'),
 ].map((s,i,all)=>({...s,timestamp:i===8?all[7].timestamp+5*sec:i>8?all[7].timestamp+(i-7)*5*sec:s.timestamp}));
 const parts=buildParts(steps,{},60);
 assert.deepEqual(parts.map(p=>[p.start,p.end,p.reason]),[[0,1,'start'],[2,6,'app'],[7,8,'pause'],[9,10,'document']]);
 assert.equal(parts[0].name,'Chrome · figma.com');
 assert.equal(parts[1].name,'Figma · Login page');
 assert.equal(parts[3].name,'Figma · Dashboard');
 assert.equal(documentOf({process:'excel',title:'Sales report - Excel'}),'Sales report');
});

test('assistant marks split, merge and rename parts',()=>{
 const steps=Array.from({length:6},(_,i)=>st(i,'EXCEL','Sales report - Excel'));
 assert.equal(buildParts(steps).length,1);
 const marks={[steps[3].stepId]:{split:true,name:'Pivot table'}};
 const split=buildParts(steps,marks);
 assert.deepEqual(split.map(p=>[p.start,p.end,p.name]),[[0,2,'Excel · Sales report'],[3,5,'Pivot table']]);
 const appSwitch=[...steps.slice(0,3),...Array.from({length:3},(_,i)=>st(i+3,'chrome','Docs - Google Chrome'))];
 assert.equal(buildParts(appSwitch).length,2);
 assert.equal(buildParts(appSwitch,{[appSwitch[3].stepId]:{merge:true}}).length,1);
});

test('students who finished every recorded step while recording are caught up, not stuck',()=>{
 const livePlan=plan.map((s,i)=>({...s,timestamp:now-(10-i)*min}));
 const rows=[student('ahead',[[0,9],[0,8,1],[1,7],[1,6.5,1],[2,6],[2,5.5,1],[3,5],[3,4.5,1]]),student('waiting',[[0,9],[0,8.8,1],[1,8.5],[1,8.4,1]])];
 const view=buildClassroom({now,group:{promptLimit:null,partGapSeconds:300},recording:{recordingId:'r',name:'Live',status:'recording',createdAt:now-20*min},students:rows.map(r=>r.student),acks:rows.flatMap(r=>r.acks),questions:[],announcements:[]},livePlan,raw);
 const status=Object.fromEntries(view.students.map(s=>[s.memberId,s.status]));
 assert.equal(status.ahead,'caughtUp');
 // Step 3 was recorded 8 min ago, so the waiting student has spent 8 min on it, not 8.4.
 const waiting=view.students.find(s=>s.memberId==='waiting');
 assert.equal(waiting.current,2);
 assert.ok(Math.abs(waiting.sinceMs-8*min)<1000);
 assert.equal(view.summary.caughtUp,1);
 assert.equal(view.parts.length,1);
 assert.equal(view.parts[0].live,true);
});

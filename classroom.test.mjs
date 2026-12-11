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

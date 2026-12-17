// Opt-in live API integration. Run from app with an empty output directory.
// The desktop worker consumes only the commands returned by the student API.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { allProjects } from './extended-projects.mjs';
import { recordingFor } from './project-desktop.mjs';
const [dir,mode]=process.argv.slice(2);
assert(dir && mode==='--production');
const selected=new Set(process.argv.slice(4).map(Number));
for (const id of selected) assert(allProjects.some(p=>p.id===id),'Invalid project number');
fs.mkdirSync(dir,{recursive:true});
const file=(id,suffix)=>path.join(dir,String(id).padStart(3,'0')+'.'+suffix);
const write=(id,suffix,data)=>{
 const dest=file(id,suffix);
 fs.writeFileSync(dest+'.tmp',JSON.stringify(data));
 fs.renameSync(dest+'.tmp',dest);
};
const read=(id,suffix)=>JSON.parse(fs.readFileSync(file(id,suffix),'utf8'));
const log=(...msg)=>console.log(new Date().toISOString().slice(11,19),...msg);
const stop=()=>fs.existsSync(path.join(dir,'STOP'));
async function api(route,body,token){
 const response=await fetch('https://lighthouse-be.yanzz.dev/v1/'+route,{
  method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
  body:JSON.stringify(body),signal:AbortSignal.timeout(75000)});
 if(!response.ok)throw Error(route.split('/')[0]+' HTTP '+response.status);
 return response.json();
}
const pending=new Map();
const {token:owner,group}=await api('groups',{name:'Instructor QA',groupName:'Desktop QA '+randomUUID().slice(0,7)});
let student,finished=false,lastGuide=0;
async function prepare(p){
 const {steps}=recordingFor(p);
 const proc=steps[0].window.process;
 const {recordingId}=await api('recordings',{name:p.id+' '+p.name,process:proc},owner);
 const url='recordings/'+recordingId;
 for(let i=0;i<steps.length;i+=20)await api(url+'/steps/batch',{steps:steps.slice(i,i+20)},owner);
 await api(url+'/stop',{},owner);
 const {steps:plan}=await api(url+'/steps?compact=1',undefined,student);
 assert.equal(plan.length,steps.length);
 plan.forEach((s,i)=>{
  assert.equal(s.seq,i+1);
  for(const k of ['eventId','event','target','motion','key'])assert.deepEqual(s[k],steps[i][k]);
 });
 const questions=['Tolong pandu saya dari langkah pertama untuk membuat '+p.name+' di '+p.app+'. Mulai dari awal rekaman.',
   'Mulai ulang dari langkah nomor 1. Tunjukkan klik pertama di '+p.app+', yaitu '+steps[0].target.name+'.'];
 const attempts=[];
 for(let i=0;i<3&&!stop();i++){
  await sleep(Math.max(0,lastGuide+5300-Date.now()));
  const question=questions[Math.min(i,1)];
  lastGuide=Date.now();
  try{
   const answer=await api('guide',{recordingId,question,activeProcess:proc},student);
   const {source,explanation,mode,total,step}=answer;
   attempts.push({question,source,explanation,mode,total,seq:step?.seq,ms:Date.now()-lastGuide});
   write(p.id,'ai.json',attempts);
   if(source!=='ai'||!explanation||mode!=='guide'||step?.stepId!==plan[0].stepId||total!==steps.length){
    log('Wrong AI start',p.id,source,step?.seq,total);continue;
   }
   const actions=plan.map(({event,target,motion,key,stepId})=>({event,target:target.name,motion,key,stepId}));
   pending.set(p.id,{recordingId,actions});
   write(p.id,'plan.json',{...p,recordingId,actions});
   log('AI',p.id,p.name,actions.length,'steps',Date.now()-lastGuide,'ms');
   return;
  }catch(err){
   log('Guide failed',p.id,err.message);
   attempts.push({question,error:err.message});write(p.id,'ai.json',attempts);
   await sleep(err.message.includes('429')?61000:3000);
  }
 }
 throw Error('No valid production guide');
}
async function progress(){
 const deadline=Date.now()+4*3600000;
 while(!stop() && (!finished||pending.size) && Date.now()<deadline){
  for(const [id,{recordingId,actions}] of pending){
   if(!fs.existsSync(file(id,'desktop.json')))continue;
   const {times,recordingId:done,verified}=read(id,'desktop.json');
   if(done!==recordingId)continue;
   assert(verified&&times.length===actions.length&&fs.existsSync(file(id,'png')));
   const steps=actions.map(({stepId},i)=>({stepId,at:times[i]}));
   try{
    const room=()=>api('classroom?recordingId='+recordingId,undefined,owner);
    const existing=new Set((await room()).acks.map(a=>a.stepId));
    const missing=steps.filter(s=>!existing.has(s.stepId));
    for(let i=0;i<missing.length;i+=50){
     const batch=missing.slice(i,i+50);
     const result=await api('follow',{recordingId,steps:batch,clientNow:Date.now(),activeAt:times.at(-1)},student);
     assert.equal(result.saved,batch.length);
    }
    const state=await room();
    const confirmed=new Set(state.acks.filter(a=>a.resolved&&a.interaction==='followed').map(a=>a.stepId));
    assert(confirmed.size===steps.length&&steps.every(s=>confirmed.has(s.stepId)));
    assert(state.questions.some(q=>q.source==='ai'&&q.stepId===steps[0].stepId));
    write(id,'passed.json',{id,recordingId,confirmed:confirmed.size,at:Date.now()});
    pending.delete(id);log('PASS',id,confirmed.size);
   }catch(err){log('Progress retry',id,err.message);await sleep(3000);}
  }
  await sleep(1000);
 }
}
try {
 student=(await api('join',{name:'Student QA',code:group.code},undefined)).token;
 const tracker=progress();
 const order=[...allProjects.filter(p=>p.app==='Paint'),...allProjects.filter(p=>p.app==='Figma')];
 let failures=0;
 for(const p of order){
  if(stop()||failures>=3)break;
  if(selected.size&&!selected.has(p.id))continue;
  if(fs.existsSync(file(p.id,'passed.json')))continue;
  try{await prepare(p);failures=0;}
  catch(e){log('Error',p.id,e.message);failures++;}
 }
 finished=true;
 log('Guides finished, waiting for desktop',pending.size);
 await tracker;
}finally{
 for(let i=0;i<4;i++){
  try{await api('group/close',{},owner);log('Closed QA group');break;}
  catch(e){log('Close retry',e.message);await sleep(2500);}
 }
}

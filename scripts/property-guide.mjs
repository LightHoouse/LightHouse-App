// Production QA for step retrieval from synthetic labels. Never posts progress.
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
const [dir,opt,...ids]=process.argv.slice(2)
assert(dir && opt==='--production')
const {cases}=JSON.parse(fs.readFileSync('../demo/Lighthouse-201-300/skenario.json'))
fs.mkdirSync(dir,{recursive:true})
async function api(route,body,token){
 const r=await fetch('https://lighthouse-be.yanzz.dev/v1/'+route,{
 method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},
 body:JSON.stringify(body),signal:AbortSignal.timeout(75000)})
 if(!r.ok)throw Error(route.split('/')[0]+' HTTP '+r.status)
 return r.json()
}
const {token,group}=await api('groups',{name:'Instructor QA',groupName:'Properties QA '+randomUUID().slice(0,7)})
try{
 const student=(await api('join',{name:'Student QA',code:group.code})).token
 let last=0,errors=0
 for(const p of cases){
  if(ids.length&&!ids.includes(String(p.id)))continue
  if(fs.existsSync(dir+'/STOP')||errors>=3)break
  const file=dir+'/'+p.id+'.ai.json'
  if(fs.existsSync(file))continue
  const window=p.app==='Paint'?{process:'mspaint',title:'Untitled - Paint'}:{process:'msedge',title:'Untitled - Figma',url:'https://www.figma.com'}
  const steps=p.steps.map((name,i)=>({eventId:randomUUID(),event:'click',window,timestamp:Date.now()-90000+i*700,target:{name,controlType:'Button',automationId:''}}))
  const index=p.app==='Paint'?[30,29,27,30][Math.floor((p.id-281)/5)]:[27,33,35,29,28,29,28,31,31,32,32,34,33,29,32,34][Math.floor((p.id-201)/5)]
  const target=p.steps[index]
  const question='Di '+p.app+' untuk '+p.name+', pandu saya ke langkah “'+target+'” setelah “'+p.steps[index-1]+'”.'
  try{
   const {recordingId}=await api('recordings',{name:p.id+' '+p.name,process:window.process},token)
   const route='recordings/'+recordingId
   for(let i=0;i<steps.length;i+=20)await api(route+'/steps/batch',{steps:steps.slice(i,i+20)},token)
   await api(route+'/stop',{},token)
   const {steps:plan}=await api(route+'/steps?compact=1',undefined,student)
   assert.equal(plan.length,steps.length)
   await delay(Math.max(0,last+5500-Date.now()))
   last=Date.now()
   const {source,mode,explanation,step,total}=await api('guide',{recordingId,question,currentStepId:plan[index-1].stepId,activeProcess:window.process},student)
   const ok=source==='ai'&&mode==='guide'&&total===steps.length&&step?.stepId===plan[index].stepId&&!!explanation
   const result={id:p.id,question,source,mode,explanation,total,expected:index+1,actual:step?.seq,ok,ms:Date.now()-last}
   fs.writeFileSync(file,JSON.stringify(result))
   console.log(p.id,target,ok,step?.seq)
   errors=0
  }catch(e){console.log(p.id,e.message);errors++;await delay(6000)}
 }
}finally{
 for(let i=0;i<4;i++){
  try{await api('group/close',{},token);console.log('Closed');break}
  catch(e){if(i===3)throw e;await delay(2500)}
 }
}

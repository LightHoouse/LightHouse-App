// Local-only load probe. One actual desktop instructor, independent HTTP students.
import { _electron as electron } from '@playwright/test'
import { redactText } from '../dist/redact.js'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const base='http://127.0.0.1:43826', out=path.resolve('../demo/class-qa')
const cases=JSON.parse(fs.readFileSync('../demo/Lighthouse-201-300/skenario.json')).cases
assert.equal(cases.length,100)
fs.mkdirSync(out,{recursive:true})
const exe=path.resolve('../demo/lighthouse-0.3.63/win-unpacked/Lighthouse.exe')
const profile=fs.mkdtempSync(path.join(process.env.TEMP,'lh-load-'))
const env={...process.env,LIGHTHOUSE_PROFILE_DIR:profile,LIGHTHOUSE_RECORDINGS_DIR:path.join(profile,'recordings'),LIGHTHOUSE_BACKEND_URL:base}
delete env.ELECTRON_RUN_AS_NODE
const server=spawn(process.execPath,['scripts/e2e-server.mjs'],{cwd:'../backend',windowsHide:true,env:{...env,LAB_AI_URL:'',TEST_MONGODB_URI:'',PORT:'43826'},stdio:['pipe','ignore','inherit']})
const times={},results=[],students=[]
function stats(){
 return Object.fromEntries(Object.entries(times).map(([k,v])=>{
  const a=[...v].sort((a,b)=>a-b)
  return [k,{requests:a.length,median:a[Math.floor(a.length/2)],p95:a[Math.ceil(.95*a.length)-1],max:a.at(-1)}]
 }))
}
function save(){fs.writeFileSync(path.join(out,'load.json'),JSON.stringify({version:'0.3.63',results,stats:stats()},null,2))}
async function api(route,body,token,group){
 const start=performance.now()
 const response=await fetch(base+'/v1/'+route,{method:body?'POST':'GET',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)})
 assert.equal(response.status<300,true,group+' '+response.status)
 const data=await response.json()
 ;(times[group]??=[]).push(Math.round(performance.now()-start))
 return data
}
let app,panel
try{
 for(let i=0;i<120;i++){
  assert.equal(server.exitCode,null)
  if(await fetch(base+'/health').then(r=>r.ok).catch(()=>false))break
  await wait(500)
 }
 app=await electron.launch({executablePath:exe,args:[],env,timeout:60000})
 assert.equal(await app.evaluate(({app})=>app.isPackaged&&app.getVersion()),'0.3.63')
 for(let i=0;i<150&&!panel;i++){panel=app.windows().find(p=>p.url().endsWith('/panel.html'));await wait(100)}
 const code=await panel.evaluate(async()=> (await window.lighthouse.create({name:'Instructor QA',groupName:'Local load QA'})).session.group.code)
 await panel.evaluate(()=>window.lighthouse.hidePanel())
 const file=path.join(profile,'scenario.lighthouse')
 await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},file)
 const dashboard=()=>panel.evaluate(async()=>{
  const {classroom:c,offline}=await window.lighthouse.management()
  if(offline||!c)throw Error('Dashboard unavailable')
  return {id:c.recording?.recordingId,name:c.recording?.name,total:c.steps.length,rows:c.students.map(s=>[s.name,s.completed,s.progress,s.status])}
 })
 for(const p of cases){
  const count=p.id<=210?30:p.id<=220?40:50
  const start=performance.now()
  if(students.length<count){
   const first=students.length
   students.push(...await Promise.all(Array.from({length:count-first},async(_,i)=>{
    const name='Student '+(first+i+1)
    const {token}=await api('join',{name,code},null,'join')
    return {name,token}
   })))
  }
  const window=p.app==='Paint'?{process:'mspaint',title:'Untitled - Paint'}:{process:'msedge',title:'Untitled - Figma',url:'https://www.figma.com'}
  const name=p.id+' '+p.name
  const steps=p.steps.map((label,i)=>({eventId:randomUUID(),event:'click',window,timestamp:Date.now()-90000+i*700,target:{name:label,controlType:'Button',automationId:''}}))
  fs.writeFileSync(file,JSON.stringify({format:'lighthouse-recording',version:1,name,createdAt:Date.now(),steps}))
  const uploaded=await panel.evaluate(async()=>{const a=window.lighthouse;await a.chooseImport();const s=await a.confirmImport();await a.hidePanel();return s.uploaded})
  assert.equal(uploaded,steps.length)
  const before=await dashboard()
  assert.equal(before.total,steps.length)
  assert.equal(before.name,name)
  assert.equal(before.rows.length,count)
  assert(before.rows.every(r=>r[1]===0))
  const recordingId=before.id
  await Promise.all(students.map(async({token})=>{
   const {steps:plan}=await api('recordings/'+recordingId+'/steps?compact=1',undefined,token,'read-'+count)
   assert.deepEqual(plan.map(s=>s.target.name),p.steps.map(redactText))
   for(let i=0;i<plan.length;i+=10){
    const now=Date.now()
    const batch=plan.slice(i,i+10).map(s=>({stepId:s.stepId,at:now}))
    const {saved}=await api('follow',{recordingId,steps:batch,clientNow:now,activeAt:now},token,'follow-'+count)
    assert.equal(saved,batch.length)
   }
  }))
  const after=await dashboard()
  assert.equal(after.id,recordingId)
  assert.deepEqual(after.rows.map(r=>r[0]).sort(),students.map(s=>s.name).sort())
  assert(after.rows.every(([,done,pct,status])=>done===steps.length&&pct===1&&status==='done'))
  results.push({id:p.id,count,steps:steps.length,done:after.rows.length,redacted:p.steps.filter(s=>s!==redactText(s)).length,ms:Math.round(performance.now()-start)})
  save()
  if([210,220,300].includes(p.id)){
   await panel.evaluate(()=>window.lighthouse.showPanel())
   await panel.locator('#manage-nav').click({timeout:6000})
   await wait(1800)
   await panel.screenshot({path:path.join(out,'class-'+count+'.png'),mask:[panel.locator('#group-code')]})
   await panel.evaluate(()=>window.lighthouse.hidePanel())
  }
  if(p.id%5===0||p.id===201)console.log(p.id,count,'OK')
 }
}finally{
 save()
 await panel?.evaluate(()=>window.lighthouse.close()).catch(()=>{})
 if(server.exitCode===null)server.stdin.end('stop')
 if(app&&app.process().exitCode===null)execFileSync('taskkill',['/pid',String(app.process().pid),'/t','/f'],{windowsHide:true,stdio:'ignore'})
}

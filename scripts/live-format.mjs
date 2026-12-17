// Run in app after building. Requires selected QA text in an isolated editor.
import {_electron as electron} from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {setTimeout as wait} from 'node:timers/promises'
import {cursorTip} from '../dist/guide-geometry.js'
const [handle,dir,opt,kind='Paint']=process.argv.slice(2)
assert(opt==='--production'&&/^\d+$/.test(handle)&&['Paint','Figma'].includes(kind))
const out=path.resolve(dir), paint=kind==='Paint', proc=paint?'mspaint':'msedge'
fs.mkdirSync(out,{recursive:true})
const run=(exe,...args)=>execFileSync(exe,args.map(String),{windowsHide:true,encoding:'utf8',timeout:18000}).trim()
const drive=(op,...a)=>run('native/bin/LighthouseFixture.exe',op,handle,...a)
const snap=()=>{
 for(let attempt=1;;attempt++){
  try{return JSON.parse(run('native/bin/LighthouseBridge.exe','snapshot',handle))}
  catch(error){
   if(attempt===3)throw error
   log('snapshot retry',attempt)
  }
 }
}
const names=paint?['Bold','Centre align','Italic','Underline','Right align','Centre align','Italic']:JSON.parse(process.env.QA_NAMES)
const reset=paint?['Bold','Underline','Left align']:JSON.parse(process.env.QA_RESET)
const events=[]
const log=(...args)=>{events.push(args);fs.writeFileSync(path.join(out,'events.json'),JSON.stringify(events,null,2));console.log(...args)}
const clients=[]
async function open(role){
 const profile=fs.mkdtempSync(path.join(process.env.TEMP,'lh-'+role+'-'))
 const env={...process.env,LIGHTHOUSE_PROFILE_DIR:profile,LIGHTHOUSE_RECORDINGS_DIR:path.join(profile,'recordings'),LIGHTHOUSE_BACKEND_URL:'https://lighthouse-be.yanzz.dev'}
 delete env.ELECTRON_RUN_AS_NODE
 const executablePath=process.env.LIGHTHOUSE_TEST_EXE
 const app=await electron.launch({...(executablePath?{executablePath,args:[]}:{args:[path.resolve('.')]}),env})
 clients.push(app)
 log(role,await app.evaluate(({app})=>({version:app.getVersion(),packaged:app.isPackaged})))
 const page=async name=>{for(let i=0;i<100;i++){const w=app.windows().find(w=>w.url().endsWith('/'+name+'.html'));if(w)return w;await wait(100)}throw Error(name)}
 const panel=await page('panel')
 const hide=()=>app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())if(/(panel|toolbar|island)\.html/.test(w.webContents.getURL()))w.hide()})
 return {app,panel,page,hide}
}
const shot=(name)=>run('py','-c',`from PIL import ImageGrab;import win32gui as g;assert g.GetForegroundWindow()==${handle};ImageGrab.grab(${paint?'(500,170,1230,530)':'(14,165,1746,925)'}).save(r"${path.join(out,name+'.png')}")`)
let current
function control(name,s=current??snap()){
 assert(paint?s.windowTitle==='Untitled - Paint':s.windowTitle.includes('Figma'))
 const t=s.elements.find(e=>e.name===name&&e.boundsNorm&&e.enabled&&(paint||e.role==='RadioButton'))
 assert(t,'Control missing: '+name)
 const [x,y,w,h]=t.boundsNorm
 const [l,top,W,H]=paint?[-8,-8,1776,958]:[13,60,1734,869]
 return {x:Math.round(l+(x+w/2)*W),y:Math.round(top+(y+h/2)*H),checked:t.checkedValue??t.selected}
}
async function click(name,tip){
 const before=control(name)
 const {x,y}=tip??before
 assert(Math.abs(before.x-x)<17&&Math.abs(before.y-y)<17,'Wrong tip '+JSON.stringify({name,before,tip}))
 if(paint)run('py','-c',`import win32gui as g,win32api as a,win32process as p,time
w=${handle}
pt=(${x},${y})
assert g.GetForegroundWindow()==w
a.SetCursorPos(pt)
time.sleep(.09)
h=g.GetAncestor(g.WindowFromPoint(pt),2)
assert g.GetForegroundWindow()==w and a.GetCursorPos()==pt
assert h==w or (g.GetWindow(h,4)==w and g.GetClassName(h)=='Microsoft.UI.Content.PopupWindowSiteBridge' and p.GetWindowThreadProcessId(h)==p.GetWindowThreadProcessId(w))
a.mouse_event(2,0,0)
time.sleep(.05)
a.mouse_event(4,0,0)`)
 else drive('click-control',x,y,name)
 await wait(470)
 let after
 for(let i=0;i<4;i++){
  current=snap()
  if(current.elements.some(e=>e.name===name&&e.boundsNorm&&e.enabled)){
   after=control(name,current)
   if(after.checked!==before.checked)break
  }
  await wait(400)
 }
 assert(after,'Control missing after click: '+name)
 log(tip?'observed':'setup',name,x,y,before.checked,after.checked)
 assert.equal(after.checked,paint?!before.checked:true)
}
let owner,student,chat,captured
try{
 owner=await open('owner')
 const code=await owner.panel.evaluate(async()=> (await window.lighthouse.create({name:'Asisten QA',groupName:'Format '+new Date().toISOString().slice(11,19)})).session.group.code)
 await owner.hide()
 const bar=await owner.page('toolbar')
 drive('focus');await wait(500)
 for(let i=0;i<5;i++){
  current=snap()
  if(current.elements.some(e=>e.name===names[0]&&e.enabled&&e.boundsNorm))break
  await wait(450)
 }
 if(paint){
  for(const name of ['Bold','Italic','Underline','Left align']){
   if(control(name).checked!==(name==='Left align'))await click(name)
  }
 }
 shot('before')
 await bar.evaluate(()=>window.lighthouse.record())
 await wait(900)
 try{for(const name of names)await click(name);await wait(1000)}
 finally{
 const state=await bar.evaluate(()=>window.lighthouse.stop())
 log('recorded',state.captured,state.uploaded)
 captured=state.captured
 }
 await wait(800);await owner.hide();drive('focus')
 for(const name of reset)await click(name)
 assert.equal(captured,names.length,'Incomplete native recording')
 student=await open('student')
 await student.panel.evaluate(code=>window.lighthouse.join({name:'Mahasiswa QA',code}),code)
 await student.hide()
 chat=await student.page('chat')
 drive('focus');await wait(700)
 await student.panel.evaluate(()=>window.lighthouse.openChat())
 await chat.waitForFunction(p=>document.querySelector('#context').textContent.includes(p),proc,{timeout:12000})
 await chat.locator('#question').fill('Bimbing saya dari langkah pertama rekaman di '+kind+', mulai dengan '+names[0]+'.')
 await chat.locator('#question').press('Enter')
 for(const [i,name] of names.entries()){
  const hint=chat.locator('.target-found').nth(i)
  await hint.waitFor({state:'attached',timeout:i?15000:75000})
  await wait(400)
  const s=await student.panel.evaluate(()=>window.lighthouse.state())
  log('guide',i+1,s.guideStatus,await hint.innerText())
  assert.equal(s.guideStatus,'watching')
  const tip=await student.app.evaluate(({screen},p)=>screen.dipToScreenPoint(p),{x:s.guidePoint.x+cursorTip.x,y:s.guidePoint.y+cursorTip.y})
  if(!i){
   await chat.screenshot({path:path.join(out,'guide.png'),timeout:3000})
   const source=await chat.locator('.message.assistant').first().getAttribute('data-source')
   log('source',source)
   assert.equal(source,'ai')
  }
  drive('focus')
  await wait(250)
  await click(name,tip)
  await chat.waitForFunction(n=>document.querySelectorAll('.target-found')[n]?.textContent.includes('Target clicked'),i,{timeout:10000})
  if(i===1||i===names.length-1)shot('step-'+(i+1))
 }
 await wait(2000)
} catch(e){log('error',e.message.slice(0,450));process.exitCode=1}
finally{
 if(chat){
  await chat.screenshot({path:path.join(out,'chat.png'),timeout:3000}).catch(()=>{})
  log('chat',(await chat.locator('#messages').innerText().catch(()=>'' )).slice(-700))
 }
 if(owner){
  try{
   const s=await owner.panel.evaluate(async()=>{const c=(await window.lighthouse.management()).classroom;return c.students.map(({completed,progress,status})=>({completed,progress,status}))})
   log('dashboard',s)
   if(s.length!==1||s[0].completed!==names.length||s[0].progress!==1||s[0].status!=='done')process.exitCode=1
   await owner.panel.evaluate(()=>window.lighthouse.showPanel())
   await owner.panel.locator('#manage-nav').click({timeout:4000})
   await wait(1600)
   await owner.panel.screenshot({path:path.join(out,'dashboard.png'),timeout:4000,mask:[owner.panel.locator('#group-code')]})
  }catch(e){log('panel',e.message.slice(0,120))}
  await owner.panel.evaluate(()=>window.lighthouse.close()).then(()=>log('closed')).catch(()=>log('close failed'))
 }
 for(const client of clients)if(client.process().exitCode===null)run('taskkill','/pid',client.process().pid,'/t','/f')
}

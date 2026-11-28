import { _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const root=path.resolve('../demo/paint-lighthouse');fs.mkdirSync(root,{recursive:true});
const env={...process.env,LIGHTHOUSE_PROFILE_DIR:path.join(root,'assistant-profile'),LIGHTHOUSE_RECORDINGS_DIR:path.join(root,'recordings')};delete env.ELECTRON_RUN_AS_NODE;
let application=await electron.launch({args:[path.resolve('.')],env});
let panel;
async function ready(){for(let i=0;i<100;i++){panel=application.windows().find(p=>p.url().endsWith('/panel.html'));if(panel) return;await new Promise(r=>setTimeout(r,100));}throw Error('No panel');}
await ready();
console.log('READY');
let last='';
for(;;){
 await new Promise(r=>setTimeout(r,250));
 const file=path.join(root,'command.json');if(!fs.existsSync(file))continue;
 let c;try{c=JSON.parse(fs.readFileSync(file,'utf8'));}catch{continue;}if(c.id===last)continue;last=c.id;
 try{
  let result;
  if(c.op==='create'){
   await panel.locator('#create-tab').click();await panel.locator('#name').fill('Asisten Demo');await panel.locator('#group-name').fill('Demo Paint Lighthouse');await panel.locator('#enter').click();
   await panel.waitForFunction(async()=>!!(await window.lighthouse.state()).session,{},{timeout:30000});result=await panel.evaluate(()=>window.lighthouse.state());
  }else if(c.op==='record'||c.op==='stop'){
   const bar=application.windows().find(p=>p.url().endsWith('/toolbar.html'));result=await bar.evaluate(op=>window.lighthouse[op](),c.op);
  }else if(c.op==='student'){
   const s=await panel.evaluate(()=>window.lighthouse.state());const code=s.session.group.code;
   execFileSync('taskkill',['/pid',String(application.process().pid),'/t','/f']);await new Promise(r=>setTimeout(r,1500));env.LIGHTHOUSE_PROFILE_DIR=path.join(root,'student-profile');application=await electron.launch({args:[path.resolve('.')],env});await ready();
   await panel.locator('#name').fill('Mahasiswa Demo');await panel.locator('#code').fill(code);await panel.locator('#enter').click();await panel.waitForFunction(async()=>!!(await window.lighthouse.state()).session,{},{timeout:30000});result=await panel.evaluate(()=>window.lighthouse.state());
  }else if(c.op==='ask'){
   const chat=application.windows().find(p=>p.url().endsWith('/chat.html'));await chat.locator('#question').fill(c.question);await chat.locator('#question').press('Enter');
   await chat.waitForFunction(()=>!document.querySelector('#send').disabled,{},{timeout:90000});result=await chat.locator('#messages').innerText();
   fs.writeFileSync(path.join(root,'answer-'+c.id+'.txt'),result);
   result={text:result,responses:await chat.locator('.assistant').evaluateAll(es=>es.map(e=>({source:e.dataset.source,resolved:e.dataset.resolved,deltas:e.dataset.deltas,failed:e.classList.contains('failed')})))};
  }else if(c.op==='hide-chat')result=await application.windows().find(p=>p.url().endsWith('/chat.html')).evaluate(()=>window.lighthouse.hideChat());
  else if(c.op==='state')result=await panel.evaluate(()=>window.lighthouse.state());
  else if(c.op==='quit'){execFileSync('taskkill',['/pid',String(application.process().pid),'/t','/f']);break;}
  else throw Error('Unknown operation');
  fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({id:c.id,ok:true,result},null,2));console.log(c.id,'OK',JSON.stringify(result));
 }catch(e){fs.writeFileSync(path.join(root,'result.json'),JSON.stringify({id:c.id,ok:false,error:e.message}));console.log(c.id,'ERROR',e.message);}
}

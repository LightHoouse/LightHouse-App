// Seeds a realistic class on a throwaway local backend and screenshots the
// assistant dashboard pages. Usage: npm run build && node scripts/classroom-demo.mjs
import {_electron as electron} from '@playwright/test';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const backendDir=path.resolve('../backend');
const require=createRequire(path.join(backendDir,'package.json'));
const {MongoMemoryServer}=require('mongodb-memory-server');
const {MongoClient}=require('mongodb');
const out=path.resolve('test-results/classroom-demo');mkdirSync(out,{recursive:true});
const port=43131,base=`http://127.0.0.1:${port}`;

const mongo=await MongoMemoryServer.create();
const uri=mongo.getUri()+'lighthouse_demo';
const server=spawn(process.execPath,['dist/index.js'],{cwd:backendDir,env:{...process.env,NODE_ENV:'test',MONGODB_URI:uri,MQTT_URL:'',LAB_AI_URL:'',API_TOKEN:'demo-only-admin-token',PORT:String(port)},stdio:'inherit'});
for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,200));}
const client=new MongoClient(uri);await client.connect();const db=client.db();

const profile=mkdtempSync(path.join(tmpdir(),'lighthouse-demo-'));
const env={...process.env,LIGHTHOUSE_PROFILE_DIR:profile,LIGHTHOUSE_RECORDINGS_DIR:path.join(profile,'recordings'),LIGHTHOUSE_BACKEND_URL:base};delete env.ELECTRON_RUN_AS_NODE;
const application=await electron.launch({args:[path.resolve('.')],env});
let panel;for(let i=0;i<100&&!panel;i++){panel=application.windows().find(p=>p.url().endsWith('/panel.html'));if(!panel)await new Promise(r=>setTimeout(r,100));}
try{
 await panel.locator('#create-tab').click();
 await panel.locator('#name').fill('Asisten Lab');
 await panel.locator('#group-name').fill('Design practicum');
 await panel.locator('#create-prompt-limit').fill('10');
 await panel.locator('#enter').click();
 await panel.waitForFunction(async()=>!!(await window.lighthouse.state()).session);
 const {session}=await panel.evaluate(()=>window.lighthouse.state());
 const group=await db.collection('groups').findOne({code:session.group.code});
 const now=Date.now(),min=60_000,expiresAt=group.expiresAt;

 const names=['Insert','PivotTable','New Worksheet','OK','Values','Sum','Rows','Save'];
 const recordingId=randomUUID();
 const steps=names.map((name,i)=>({stepId:randomUUID(),eventId:randomUUID(),recordingId,groupId:group.groupId,seq:i+1,event:i===4||i===6?'dragDrop':'click',
  target:{automationId:'',name,controlType:i===4||i===6?'Pane':'Button'},window:{process:'EXCEL',title:'Sales report - Excel',url:null},
  ...(i===4||i===6?{motion:{start:[.82,.3],end:[.82,.72]}}:{}),timestamp:now-50*min+i*min,enrichment:false,typedText:null,typedTextSensitive:false,expiresAt}));
 await db.collection('recordings').insertOne({recordingId,groupId:group.groupId,name:'Pivot table in Excel',process:'*',status:'recording',createdAt:now-50*min,nextSeq:steps.length,expiresAt});
 await db.collection('recordedSteps').insertMany(steps);

 // [name, steps completed, minutes on current step, questions, blocked reason, asked for help]
 const roster=[
  ['Rina Kartika',4,6.2,3,null,true],['Bagas Pratama',4,5.7,2,null,false],['Nadia Putri',4,5,0,'target',false],['Dimas Aditya',3,4.4,1,null,false],['Sekar Ayu',4,3.6,2,null,false],
  ['Fajar Nugroho',2,2.8,0,null,false],['Intan Lestari',3,2.5,1,null,false],['Yoga Saputra',5,2.3,0,null,false],
  ['Tania Halim',5,1.7,0,null,false],['Reza Firmansyah',4,1.5,1,null,false],['Putri Amelia',3,1.2,0,null,false],['Wulan Sari',6,1.1,0,null,false],['Kevin Tan',5,0.6,0,null,false],
  ['Michael Santoso',8,0,0,null,false],['Grace Natalia',8,0,1,null,false],['Bima Sakti',8,0,0,null,false],
 ];
 const questionsFor={4:['"Sales" doesn\'t appear in the field list','"Sales" doesn\'t appear in the field list','Values shows Count, not Sum','PivotTable Fields pane is closed'],3:['Which cell should the range go down to?'],2:['Where is the New Worksheet option?']};
 for(const [name,done,minutesHere,questionCount,reason,help] of roster){
  const joined=await (await fetch(base+'/v1/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,code:session.group.code})})).json();
  const memberId=joined.memberId;
  const acks=[];let at=now-(done===8?26:22)*min;
  const per=done?((now-minutesHere*min)-at)/Math.max(1,done):0;
  for(let i=0;i<Math.min(done,8);i++){
   acks.push({cmdId:randomUUID(),stepId:steps[i].stepId,resolved:true,strategy:'uia',groupId:group.groupId,memberId,at,expiresAt});
   at+=per*(i===4?2.4:i===2?1.5:.7);
   acks.push({cmdId:randomUUID(),stepId:steps[i].stepId,resolved:true,strategy:'uia',interaction:i===4||i===6?'gesture-completed':'target-clicked',groupId:group.groupId,memberId,at:Math.min(at,now-minutesHere*min-1000),expiresAt});
  }
  const current=Math.min(done,7);
  if(done<8)acks.push({cmdId:randomUUID(),stepId:steps[current].stepId,resolved:!reason,strategy:'uia',...(reason?{blockedBy:reason}:{}),groupId:group.groupId,memberId,at:now-minutesHere*min,expiresAt});
  await db.collection('guideAcks').insertMany(acks);
  const pool=questionsFor[current]??['How do I continue?'];
  const questions=Array.from({length:questionCount},(_,q)=>({questionId:randomUUID(),groupId:group.groupId,memberId,name,question:pool[q%pool.length],answer:q%3===2?null:'Open the PivotTable Fields pane, then drag the field into Values.',answerMode:q%3===1?'explain':q%3===2?'clarify':'guide',stepId:steps[Math.min(7,current+(q%3===1?1:0))].stepId,contextStepId:steps[current].stepId,activeProcess:'EXCEL',source:'ai',at:now-(minutesHere*min)+(q+1)*40_000,expiresAt}));
  if(questions.length)await db.collection('questions').insertMany(questions);
  await db.collection('members').updateOne({memberId},{$set:{promptsUsed:questionCount,joinedAt:now-27*min,device:{deviceId:randomUUID(),localIps:[`192.168.1.${10+roster.findIndex(r=>r[0]===name)}`]},
   ...(help?{helpRequestedAt:now-90_000}:{}),
   ...(done<8?{guideProgress:{cmdId:randomUUID(),stepId:steps[current].stepId,recordingId,seq:current+1,app:'EXCEL',event:steps[current].event,target:names[current],state:reason?'blocked':'waiting',reason,at:now-minutesHere*min}}:{})}});
 }

 await panel.evaluate(()=>document.fonts.ready);
 await application.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())if(w.webContents.getURL().endsWith('/panel.html')){w.setResizable(true);w.setSize(500,1000);}});
 const shot=async(name)=>{await panel.waitForTimeout(400);await panel.screenshot({path:path.join(out,name),fullPage:true});console.log('saved',path.join(out,name));};
 await panel.evaluate(()=>window.lighthouse.showPanel());
 await panel.locator('#manage-nav').click();
 await panel.locator('#class-overview .kpi').first().waitFor();
 await shot('1-class-status.png');
 await panel.locator('#open-progress-map').click();await panel.locator('#progress-map-body .map-row').first().waitFor();
 await shot('2-progress-map.png');
 await panel.locator('#progress-map-body .map-col.highlight').first().click();await panel.locator('#step-detail-body .kpi').first().waitFor();
 await shot('3-step-detail.png');
 await panel.locator('#step-back').click();
 await panel.locator('#progress-map-body .map-row:not(.map-head)', {hasText:'Rina Kartika'}).first().click();
 await panel.locator('#student-insights .dash-card').first().waitFor();
 await shot('4-student-detail.png');

 const islandOf=app=>app.windows().find(p=>p.url().endsWith('/island.html'));
 const islandShot=async(page,name,open,tabLabel)=>{
  await page.evaluate(o=>window.lighthouse.islandHover(o),open);
  await page.waitForTimeout(open?1600:700);
  if(tabLabel){await page.locator('.tab',{hasText:tabLabel}).first().click();await page.waitForTimeout(300);}
  await page.screenshot({path:path.join(out,name)});console.log('saved',path.join(out,name));
 };
 const assistantIsland=islandOf(application);
 await assistantIsland.waitForTimeout(1500);
 await islandShot(assistantIsland,'5-island-assistant-collapsed.png',false);
 await islandShot(assistantIsland,'6-island-class.png',true,'Class');
 await islandShot(assistantIsland,'7-island-needs-help.png',true,'Needs help');
 const scroll=await assistantIsland.evaluate(()=>{const main=document.getElementById('page');const before={top:main.scrollTop,height:main.scrollHeight,visible:main.clientHeight};main.scrollTop=main.scrollHeight;return {...before,after:main.scrollTop};});
 console.log('needs-help scroll',JSON.stringify(scroll));
 if(scroll.height>scroll.visible&&scroll.after<=0)throw new Error('Needs help tab does not scroll');
 await assistantIsland.mouse.move(250,150);await assistantIsland.mouse.wheel(0,400);await assistantIsland.waitForTimeout(300);
 await assistantIsland.screenshot({path:path.join(out,'7b-island-needs-help-scrolled.png')});console.log('saved',path.join(out,'7b-island-needs-help-scrolled.png'));
 await islandShot(assistantIsland,'8-island-questions.png',true,'Questions');
 await islandShot(assistantIsland,'9-island-limits.png',true,'Limits');
 await assistantIsland.evaluate(()=>window.lighthouse.islandHover(false));

 const studentProfile=mkdtempSync(path.join(tmpdir(),'lighthouse-demo-student-'));
 const student=await electron.launch({args:[path.resolve('.')],env:{...env,LIGHTHOUSE_PROFILE_DIR:studentProfile,LIGHTHOUSE_RECORDINGS_DIR:path.join(studentProfile,'recordings')}});
 try{
  let sp;for(let i=0;i<100&&!sp;i++){sp=student.windows().find(p=>p.url().endsWith('/panel.html'));if(!sp)await new Promise(r=>setTimeout(r,100));}
  await sp.locator('#name').fill('Dewi Lestari');await sp.locator('#code').fill(session.group.code);await sp.locator('#enter').click();
  await sp.waitForFunction(async()=>!!(await window.lighthouse.state()).session);
  await db.collection('members').updateOne({name:'Dewi Lestari',groupId:group.groupId},{$set:{promptsUsed:7}});
  console.log('student state',JSON.stringify(await sp.evaluate(async()=>{const s=await window.lighthouse.state();return {helpRequested:s.helpRequested,role:s.session?.role};})));
  const si=islandOf(student);
  await si.waitForTimeout(1200);
  await islandShot(si,'10-island-student-collapsed.png',false);
  await islandShot(si,'11-island-student-step.png',true,'My step');
  await islandShot(si,'12-island-student-questions.png',true,'Questions');
 }finally{await Promise.race([student.close().catch(()=>{}),new Promise(r=>setTimeout(r,5000))]);try{student.process().kill();}catch{}}
}finally{
 await Promise.race([application.close().catch(()=>{}),new Promise(r=>setTimeout(r,5000))]);try{application.process().kill();}catch{}
 server.kill();await client.close();await mongo.stop();
}

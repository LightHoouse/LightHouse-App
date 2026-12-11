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
 await panel.locator('#group-name').fill('UI Design practicum');
 await panel.locator('#create-prompt-limit').fill('10');
 await panel.locator('#enter').click();
 await panel.waitForFunction(async()=>!!(await window.lighthouse.state()).session);
 const {session}=await panel.evaluate(()=>window.lighthouse.state());
 const group=await db.collection('groups').findOne({code:session.group.code});
 const now=Date.now(),min=60_000,expiresAt=group.expiresAt;

 // A one-hour Figma lesson, still being recorded: "Build a login page".
 const lesson=[
  {process:'chrome',title:'Figma - Google Chrome',url:'https://www.figma.com',steps:['Drafts','New design file','Open in desktop app']},
  {process:'Figma',title:'Login page – Figma',steps:['Frame tool','Desktop 1440','Rename frame','Fill','Background colour','Layout grid','Columns 12','Gutter 24','Rectangle tool','Card','Corner radius 16','Drop shadow','Align centre','Group card']},
  {process:'Figma',title:'Login page – Figma',pauseBefore:150,steps:['Text tool','Title text','Font Inter','Size 32','Bold','Rectangle tool','Email field','Stroke','Placeholder text','Duplicate field','Password field','Eye icon','Auto layout','Spacing 16','Padding 24','Label Email','Label Password','Forgot password link','Underline','Text colour','Align left','Group form']},
  {process:'Figma',title:'Login page – Figma',name:'Login button',manual:true,steps:['Rectangle tool','Button','Fill primary','Corner radius 12','Text tool','Sign in label','Auto layout','Hug contents','Padding 14','Create component','Variant hover','Fill hover','Variant pressed','Fill pressed','Variant disabled','Opacity 40','Rename variants','Place button']},
  {process:'Figma',title:'Components – Figma',steps:['Assets panel','Search input','Insert input','Detach instance','Swap icon','Mail icon','Lock icon','Colour styles','Create style','Primary 500','Text styles','Heading','Body','Apply styles','Publish library','Close assets']},
  {process:'Figma',title:'Login page – Figma',pauseBefore:90,steps:['Prototype tab','Select button','Add interaction','On click','Navigate to','Dashboard frame','Smart animate','Duration 300','Ease out','Select field','While focused','Change to','Focused variant','Preview','Present','Share','Copy link','Comment']},
 ];
 const recordingId=randomUUID(),steps=[],marks={};
 let at=now-58*min,seq=0;
 for(const section of lesson){
  if(section.pauseBefore)at+=section.pauseBefore*1000;
  section.steps.forEach((name,i)=>{
   seq++;at+=14_000+((seq*7919)%9)*2_000;
   const drag=/^(Rectangle tool|Frame tool|Text tool)$/.test(name);
   const step={stepId:randomUUID(),eventId:randomUUID(),recordingId,groupId:group.groupId,seq,event:drag?'dragDrop':'click',
    target:{automationId:'',name,controlType:drag?'Pane':'Button'},window:{process:section.process,title:section.title,url:section.url??null},
    ...(drag?{motion:{start:[.3,.3],end:[.6,.62]}}:{}),timestamp:at,enrichment:false,typedText:null,typedTextSensitive:false,expiresAt};
   if(i===0&&section.manual)marks[step.stepId]={split:true,...(section.name?{name:section.name}:{})};
   steps.push(step);
  });
 }
 await db.collection('recordings').insertOne({recordingId,groupId:group.groupId,name:'Build a login page in Figma',process:'*',status:'recording',createdAt:now-58*min,nextSeq:steps.length,partMarks:marks,expiresAt});
 await db.collection('recordedSteps').insertMany(steps);
 const total=steps.length;

 // [name, steps completed, minutes on the current step, questions, blocked reason, asked for help]
 const roster=[
  ['Rina Kartika',41,7.2,3,null,true],['Bagas Pratama',42,5.8,2,null,false],['Nadia Putri',40,5.1,1,'target',false],['Dimas Aditya',24,4.6,2,null,false],['Sekar Ayu',43,3.9,2,null,false],
  ['Fajar Nugroho',20,2.7,0,null,false],['Intan Lestari',55,2.4,1,null,false],['Yoga Saputra',62,2.2,0,null,false],
  ['Tania Halim',66,1.4,0,null,false],['Reza Firmansyah',58,1.1,1,null,false],['Putri Amelia',47,0.9,0,null,false],['Wulan Sari',72,0.7,0,null,false],['Kevin Tan',78,0.5,0,null,false],
  ['Laras Ningsih',80,0.4,1,null,false],['Andi Wijaya',36,0.8,0,null,false],['Hendra Gunawan',50,1.6,0,null,false],
  ['Michael Santoso',total,0,0,null,false],['Grace Natalia',total,0,1,null,false],['Bima Sakti',total,0,0,null,false],
 ];
 const questionPool={target:['The Auto layout button is not there','Where is Auto layout?'],form:['My field does not stretch','How do I get the eye icon?','Spacing looks different from yours'],button:['Create component is greyed out','How do I add a variant?'],other:['Which frame should I pick?']};
 for(const [name,done,minutesHere,questionCount,reason,help] of roster){
  const joined=await (await fetch(base+'/v1/join',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,code:session.group.code})})).json();
  const memberId=joined.memberId,acks=[];
  const lag=Math.max(1,(total-done)*0.18);
  const lastDoneAt=now-minutesHere*min-2000;
  for(let i=0;i<Math.min(done,total);i++){
   const startAt=Math.min(steps[i].timestamp+lag*min,lastDoneAt-(done-i)*20_000);
   acks.push({cmdId:randomUUID(),stepId:steps[i].stepId,resolved:true,strategy:'uia',groupId:group.groupId,memberId,at:startAt,expiresAt});
   acks.push({cmdId:randomUUID(),stepId:steps[i].stepId,resolved:true,strategy:'uia',interaction:steps[i].event==='dragDrop'?'gesture-completed':'target-clicked',groupId:group.groupId,memberId,at:startAt+12_000,expiresAt});
  }
  const current=Math.min(done,total-1);
  if(done<total)acks.push({cmdId:randomUUID(),stepId:steps[current].stepId,resolved:!reason,strategy:'uia',...(reason?{blockedBy:reason}:{}),groupId:group.groupId,memberId,at:now-minutesHere*min,expiresAt});
  await db.collection('guideAcks').insertMany(acks);
  const pool=reason?questionPool.target:current>=39&&current<57?questionPool.button:current>=17&&current<39?questionPool.form:questionPool.other;
  const questions=Array.from({length:questionCount},(_,q)=>({questionId:randomUUID(),groupId:group.groupId,memberId,name,question:pool[q%pool.length],answer:q%3===2?null:'Select the frame, then press Shift + A to add auto layout.',answerMode:q%3===1?'explain':q%3===2?'clarify':'guide',stepId:steps[current].stepId,contextStepId:steps[current].stepId,activeProcess:'Figma',source:'ai',at:now-minutesHere*min+(q+1)*40_000,expiresAt}));
  if(questions.length)await db.collection('questions').insertMany(questions);
  await db.collection('members').updateOne({memberId},{$set:{promptsUsed:questionCount+(name==='Rina Kartika'?7:0),joinedAt:now-57*min,device:{deviceId:randomUUID(),localIps:['192.168.1.'+(10+roster.findIndex(r=>r[0]===name))]},
   ...(help?{helpRequestedAt:now-90_000}:{}),
   ...(done<total?{guideProgress:{cmdId:randomUUID(),stepId:steps[current].stepId,recordingId,seq:current+1,app:'Figma',event:steps[current].event,target:steps[current].target.name,state:reason?'blocked':'waiting',reason,at:now-minutesHere*min}}:{})}});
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
 await panel.locator('#progress-map-body .map-col.highlight').first().click();await panel.locator('#part-detail-body .kpi').first().waitFor();
 await shot('3-part-detail.png');
 await panel.locator('#part-detail-body .pstep.hot .pstep-main').first().click();await panel.locator('#step-detail-body .kpi').first().waitFor();
 await shot('3b-step-detail.png');
 await panel.locator('#step-back').click();await panel.locator('#part-back').click();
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

// Run after npm run build. Only fictional data is passed to the app renderers.
import {buildClassroom} from '../dist/classroom.js';
import {chromium} from '@playwright/test';
import {mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const output=path.join(root,'docs/screenshots');mkdirSync(output,{recursive:true});
const version=JSON.parse(readFileSync(path.join(root,"package.json"),"utf8")).version;
const browser=await chromium.launch();
try {
const page=await browser.newPage({viewport:{width:500,height:700},deviceScaleFactor:2,timezoneId:'Asia/Jakarta'});
page.setDefaultTimeout(3500);
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(version=>{
 const noop=()=>{};
 const group={name:'UI Design Lab',code:'DEMO1234',askEnabled:true,stuckMinutes:3,promptLimit:5};
 const members=['Rina Putri','Bima Aditya','Tania Sari','Kevin Lee'].map((name,i)=>({
  name,memberId:'demo'+i,role:'student',device:{localIps:['192.0.2.'+(20+i)]},
  promptsUsed:i?0:1,promptLimitOverride:5
 }));
 const recording={name:'Design a login page',fileName:'login-page.lighthouse',actions:18,apps:['Figma','Notepad'],sizeBytes:24576,createdAt:1795521600000};
 const demo={session:null,version,uploaded:18,importPreview:recording};
 window.demo=demo;window.demoGroup=group;
 window.lighthouse={
  state:async()=>demo,group:async()=>({group,members}),
  management:async()=>({group,members,questions:[{memberId:'demo0',question:'How do I align the input fields?',answer:'Select both fields and click Auto layout in the Design panel.',at:1795521600000}],savedAt:1795521600000}),
  recordings:async()=>[recording,{...recording,name:'Build a dashboard',fileName:'dashboard.lighthouse',actions:32,createdAt:1795435200000}],
  cursor:async()=>({shape:'arrow',color:'#3380ff'}),setCursor:async value=>value,islandPref:async()=>({enabled:true}),
  shortcuts:async()=>[
   ['Open group / manage class','Alt + G'],['Hide panel and helper','Alt + H'],
   ['View shortcuts','Alt + Shift + K'],['Show / hide status island','Alt + Shift + I'],
   ['Open class dashboard','Alt + Shift + M'],['Open progress map','Alt + Shift + P'],
   ['Start / pause / resume recording','Alt + Shift + R'],['Stop and save recording','Alt + Shift + S'],
   ['Open recordings folder','Alt + Shift + O']
  ].map(([label,key])=>({label,key})),
  onProgressMap:noop,onOpenStudent:noop,onState:noop,onPanel:noop,onManagement:noop,onImportPreview:noop,onShortcuts:noop,onCursor:noop,onWindowState:noop,closeRecordingPreview:noop
 };
},version);
await page.goto(pathToFileURL(path.join(root,'src/ui/panel.html')).href);
await page.evaluate(()=>document.fonts.ready);
const shot=async name=>{
 if(errors.length)throw Error(errors.join('\n'));
 if(await page.locator('img').evaluateAll(imgs=>imgs.some(i=>!i.complete||!i.naturalWidth)))throw Error('Broken image');
 await page.evaluate(()=>document.fonts.ready);
 await page.mouse.move(1,1);
 await page.screenshot({path:path.join(output,name),fullPage:true,animations:'disabled'});
 console.log(name);
};
await shot('01-welcome.png');
await page.locator('#create-tab').click();await shot('02-create-group.png');
await page.evaluate(()=>{demo.session={role:'assistant',group:demoGroup};state(demo);return refresh();});
await shot("11-assistant-room.png");
await page.locator('#manage-nav').click();await page.locator('.member-row').first().waitFor();const raw=await page.evaluate(async()=>{
 const {questions,group,members}=await lighthouse.management();
 const now=1795521900000;
 const acks=members.flatMap(({memberId},i)=>Array.from({length:[6,10,13,18][i]},(_,j)=>({
  memberId,stepId:'s'+j,at:now-[205000,143000,20000,12000][i]-([6,10,13,18][i]-1-j)*12000,interaction:'followed'
 })));
 return {group,now,questions,students:members,acks,announcements:[],
  recording:{name:'Design a login page',recordingId:'lesson',status:'saved',createdAt:now-480000}};
});
const plan=Array.from({length:18},(_,i)=>{
 const app=i>=4&&i<6?'Notepad':'Figma';
 const label=['Frame','Text','Email','Password','Select all','Copy','Auto layout','Gap','Fill','Stroke','Text','Button','Fill','Radius','Align','Preview','Export','Save'][i];
 return {seq:i+1,stepId:'s'+i,event:'click',app,process:app.toLowerCase(),title:app==='Figma'?'Login Page':'Reference',label,instruction:'Click '+label};
});
const overview=buildClassroom(raw,plan,plan);
await page.evaluate(v=>{classroom.classroom=v;renderClassroom();},overview);
await page.locator('#class-overview .rec-card').waitFor();
// End the dashboard preview just below the last part, before the help queue.
const height=await page.locator('#class-overview .bottleneck').evaluate(el=>Math.ceil(el.parentElement.getBoundingClientRect().bottom+window.scrollY)+5);
await page.screenshot({clip:{x:0,y:0,width:500,height},fullPage:true,path:path.join(output,'03-classroom.png'),animations:'disabled'});
await page.locator('#open-progress-map').click();
await shot('13-progress-map.png');
await page.locator('#progress-map-back').click();
await page.evaluate(()=>{classroom.classroom=null;});
await page.locator('.member-row').first().click();await page.locator('.question-item').click();await shot('04-question-detail.png');
await page.locator('#settings-header').click();await page.locator('#cursor-shapes button').first().waitFor();await shot('05-settings-cursor.png');
await page.locator('#settings-back').click();await page.locator('#recordings-nav').click();await page.locator('.recording-card').first().waitFor();await shot('06-recordings.png');
await page.evaluate(()=>{window.lighthouse.previewRecording=async()=>showImport();window.lighthouse.chooseImport=async()=>showImport();});
if(await page.locator('.recording-card').first().getByText('Import from file',{exact:true}).count())throw Error('Import action must not be on a recording card');
await page.locator('.recording-open').first().click();await page.locator('#confirm-import').waitFor();await shot('08-recording-detail.png');
await page.locator('#import-back').click();await page.locator('#recordings-import').waitFor();
await page.locator('#recordings-import').click();await page.locator('#import-page').waitFor();
await page.locator('#import-back').click();await page.locator('#recordings-page').waitFor();
await page.locator('#shortcuts-nav').click();await page.locator('.shortcut-row').first().waitFor();await shot('07-shortcuts.png');
await page.locator('.window-tools').screenshot({path:path.join(output,'window-controls.png')});
const helper=await browser.newPage({viewport:{width:32,height:32},deviceScaleFactor:2});
helper.on('pageerror',e=>errors.push(e.message));
await helper.addInitScript(()=>{window.lighthouse={cursor:async()=>({shape:'arrow',color:'#3380ff'}),onCursor:()=>{},onBuddyBubble:()=>{}};});
await helper.goto(pathToFileURL(path.join(root,'src/ui/buddy.html')).href);
await helper.locator('#cursor-shape').waitFor();
await helper.screenshot({path:path.join(output,'mouse-helper.png'),omitBackground:true});
const chat=await browser.newPage({viewport:{width:360,height:245},deviceScaleFactor:2});
chat.setDefaultTimeout(4000);
chat.on('pageerror',e=>errors.push(e.message));
await chat.addInitScript(()=>{
 let delta;const noop=()=>{};
 window.lighthouse={expandChat:async()=>{},hideChat:async()=>{},onDelta:fn=>delta=fn,onChatOpen:fn=>window.openDemoChat=fn,onScroll:noop,onNotice:noop,onRemoteGuide:noop,onExam:noop,onTarget:noop,onPlacement:()=>{},guide:async({requestId})=>{
  const answer='Select both fields and click Auto layout in the Design panel.';
  for(const text of answer.match(/.{1,18}/g)){delta({requestId,text});await new Promise(r=>setTimeout(r,25));}
  return {message:answer,resolved:false,source:'demo',canContinue:true,app:'Figma',windowTitle:'Login Page'};
 }};
});
await chat.goto(pathToFileURL(path.join(root,'src/ui/chat.html')).href);
await chat.evaluate(async()=>{await document.fonts.ready;openDemoChat({context:'Figma \u00b7 Login Page'});});
await chat.locator('#question').fill('How do I align the input fields?');
await chat.locator('.ask-pill').screenshot({path:path.join(output,'09-chat-question.png'),omitBackground:true});
await chat.locator('#question').press('Enter');
await chat.locator('.message.assistant[data-streaming="false"]').waitFor();
await chat.locator('.cursor-chat').screenshot({path:path.join(output,'10-chat-answer.png'),omitBackground:true});
const island=await browser.newPage({viewport:{width:500,height:290},timezoneId:'Asia/Jakarta',deviceScaleFactor:2});
await island.clock.setFixedTime(new Date(1795521900000));
island.on('pageerror',e=>errors.push(e.message));
await island.addInitScript(()=>{
 window.lighthouse={onIsland:fn=>window.updateIsland=fn,onIslandMode:fn=>window.openIsland=fn,islandHover:()=>{},islandAction:()=>{}};
});
await island.goto(pathToFileURL(path.join(root,'src/ui/island.html')).href);
await island.evaluate(async()=>{
 updateIsland({role:'student',group:{name:'UI Design Lab'},keys:{ask:'Alt + L'},student:{askEnabled:true,prompt:{limit:5,used:1},guiding:true,step:{current:7,total:18,part:{index:3,total:3,step:1,steps:12,name:'Login Page'}},instruction:'Select both fields and click Auto layout in the Design panel.'}});
 openIsland({open:true});
 await document.fonts.ready;
});
await island.screenshot({path:path.join(output,'12-student-island.png'),omitBackground:true,animations:'disabled'});
await island.evaluate(v=>{
 updateIsland({role:'assistant',group:{name:'UI Design Lab'},keys:{dashboard:'Alt + Shift + M',map:'Alt + Shift + P'},
  class:{recordingName:v.recording.name,summary:v.summary,parts:v.parts,doneCount:v.doneCount,stuckMinutes:3,needsHelp:[{name:'Rina Putri'}],questions:[]}});
},overview);
await island.screenshot({path:path.join(output,'14-assistant-island.png'),omitBackground:true,animations:'disabled'});
if(errors.length)throw Error(errors.join('\n'));
} finally {await browser.close();}

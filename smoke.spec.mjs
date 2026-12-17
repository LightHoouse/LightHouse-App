import {test,expect,_electron as electron} from '@playwright/test';
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtempSync,mkdirSync,copyFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {localCrypto} from './dist/local-crypto.js';

let backend, fixturePath, otherFixturePath;
const backendUrl=process.env.LIGHTHOUSE_E2E_URL || 'http://127.0.0.1:43129';
test.beforeAll(async()=>{
 test.setTimeout(180000);
 const framework=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319');
 fixturePath=path.resolve('native/bin/LighthouseFixture.exe');mkdirSync(path.dirname(fixturePath),{recursive:true});
 execFileSync(path.join(framework,'csc.exe'),['/nologo',`/out:${fixturePath}`,'/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',`/reference:${path.join(framework,'WPF/UIAutomationClient.dll')}`,`/reference:${path.join(framework,'WPF/UIAutomationTypes.dll')}`,`/reference:${path.join(framework,'WPF/WindowsBase.dll')}`,path.resolve('native/TestFixture.cs')]);
 otherFixturePath=path.resolve('native/bin/LighthouseOtherFixture.exe');copyFileSync(fixturePath,otherFixturePath);
 if(!process.env.LIGHTHOUSE_E2E_URL){
  const backendDir=path.resolve(process.env.LIGHTHOUSE_E2E_BACKEND_DIR||'../backend');
  backend=spawn(process.execPath,['scripts/e2e-server.mjs'],{cwd:backendDir,env:{...process.env,PORT:'43129'},stdio:['pipe','pipe','pipe']});
  backend.stderr.on('data',d=>process.stderr.write(d));
 }
 await expect.poll(async()=>{try{return (await fetch(backendUrl+'/health')).ok;}catch{return false;}},{timeout:150000}).toBe(true);
});
test.afterAll(async()=>{if(backend){backend.stdin.write('stop');await new Promise(resolve=>{backend.once('exit',resolve);setTimeout(()=>{if(backend.exitCode===null)execFileSync('taskkill',['/pid',String(backend.pid),'/t','/f']);resolve();},10000).unref();});}});
async function launch(existingProfile,openFile){
 const profile=existingProfile||mkdtempSync(path.join(tmpdir(),'lighthouse-e2e-'));
 const env={...process.env,LIGHTHOUSE_PROFILE_DIR:profile,LIGHTHOUSE_RECORDINGS_DIR:path.join(profile,'recordings'),LIGHTHOUSE_BACKEND_URL:backendUrl};delete env.ELECTRON_RUN_AS_NODE;
 const executablePath=process.env.LIGHTHOUSE_TEST_EXE;
 const application=await electron.launch({...(executablePath?{executablePath}:{}),args:[...(executablePath?[]:[path.resolve('.')]),...(openFile?[openFile]:[])],env});
 let panel;await expect.poll(async()=>{panel=application.windows().find(p=>p.url().endsWith('/panel.html'));return !!panel;}).toBe(true);
 await expect(panel.locator('#enter')).toBeEnabled();return {application,panel,profile};
}
async function fixture(title,executable=fixturePath,mode){
 const child=spawn(executable,['app',title,...(mode?[mode]:[])],{windowsHide:false,stdio:['ignore','pipe','pipe']});
 const handle=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('Fixture did not open')),15000);createInterface({input:child.stdout}).once('line',line=>{clearTimeout(timeout);resolve(line.trim());});child.once('error',reject);});
 return {child,handle};
}
const drive=(action,handle,id='saveButton')=>execFileSync(fixturePath,[action,handle,id],{windowsHide:true,timeout:15000});
const nativeBridge=()=>process.env.LIGHTHOUSE_TEST_EXE?path.join(path.dirname(process.env.LIGHTHOUSE_TEST_EXE),'resources','native','LighthouseBridge.exe'):path.resolve('native/bin/LighthouseBridge.exe');
if (['1','properties'].includes(process.env.LIGHTHOUSE_PROJECT_E2E)) {
 const { registerProjectTests } = await import('./scripts/project-e2e.mjs');
 registerProjectTests({ launch, backendUrl, nativeBridge });
}
if (process.env.LIGHTHOUSE_LIVE_DRAWING === '1') {
 const { registerLiveTests } = await import('./scripts/live-drawing.mjs');
 registerLiveTests({ launch, nativeBridge, fixture: () => fixturePath });
}
test('native resolver uses geometry to disambiguate identical controls',async()=>{
 const target=await fixture('Duplicate controls fixture',fixturePath,'duplicates');
 try{
  const bridge=nativeBridge();
  const button={automationId:'saveButton',name:'Simpan',controlType:'Button'};
  const locate=locator=>JSON.parse(execFileSync(bridge,['resolve',target.handle,Buffer.from(JSON.stringify(locator)).toString('base64')],{windowsHide:true,timeout:15000,encoding:'utf8'}));
  const ambiguous=locate(button);
  expect(ambiguous.resolved).toBe(false);
  const candidate=JSON.parse(execFileSync(fixturePath,['bounds-at',target.handle,'saveButton','1'],{windowsHide:true,timeout:15000,encoding:'utf8'}));
  const frame=ambiguous.windowBounds;
  const bbox=[(candidate.x-frame.x)/frame.width,(candidate.y-frame.y)/frame.height,candidate.width/frame.width,candidate.height/frame.height];
  const resolved=locate({...button,bbox:JSON.stringify(bbox)});
  expect(resolved.resolved).toBe(true);
  expect(resolved.bounds).toEqual(candidate);
 }finally{target.child.kill();}
});
test('native watcher requires two nearby clicks on the target',async()=>{
 const target=await fixture('Double-click fixture');
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64');
 const locator=encode({automationId:'saveButton',name:'Simpan',controlType:'Button'});
 const child=spawn(nativeBridge(),['watch',target.handle,locator,'doubleClick',encode({button:'left'})],{windowsHide:true,stdio:['ignore','pipe','inherit']});
 const recorder=spawn(nativeBridge(),['record',target.handle],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const events=[];
 const captured=[];
 createInterface({input:child.stdout}).on('line',line=>events.push(JSON.parse(line)));
 createInterface({input:recorder.stdout}).on('line',line=>captured.push(JSON.parse(line)));
 const pair=offset=>execFileSync(fixturePath,['click-pair',target.handle,'saveButton',String(offset)],{windowsHide:true,timeout:15000});
 try{
  await expect.poll(()=>events.some(event=>event.kind==='ready')).toBe(true);
  await expect.poll(()=>captured.some(event=>event.kind==='ready')).toBe(true);
  pair(22);
  await new Promise(resolve=>setTimeout(resolve,250));
  expect(events.some(event=>event.kind==='target-clicked')).toBe(false);
  pair(0);
  await expect.poll(()=>events.filter(event=>event.kind==='target-clicked').length).toBe(1);
  await expect.poll(()=>captured.filter(row=>row.kind==='step').map(row=>row.step.event)).toEqual(['click','click','doubleClick']);
 }finally{child.kill();recorder.kill();target.child.kill();}
});
test('native follow mode reports the control a student used, without screen content',async()=>{
 const target=await fixture('Follow fixture');
 const child=spawn(nativeBridge(),['follow'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const rows=[];
 createInterface({input:child.stdout}).on('line',line=>rows.push(JSON.parse(line.replace(/^\uFEFF/,''))));
 try{
  await new Promise(resolve=>setTimeout(resolve,800));
  drive('click',target.handle,'saveButton');
  // Other input on the PC is reported too; pick the click on the fixture button.
  const fixtureStep=()=>rows.find(row=>row.kind==='step'&&row.step.event==='click'&&row.step.target?.automationId==='saveButton')?.step;
  await expect.poll(()=>Boolean(fixtureStep()),{timeout:10000}).toBe(true);
  const step=fixtureStep();
  expect(step.event).toBe('click');
  expect(step.target.automationId).toBe('saveButton');
  expect(step.capture).toBeUndefined();
  expect(rows.some(row=>row.kind==='enrichment')).toBe(false);
 }finally{child.kill();target.child.kill();}
});
test('Alt+L routes Windows typing to chat even after another app takes focus',async()=>{
 const owner=await launch(),student=await launch();
 let target;
 try{
  const code=await owner.panel.evaluate(async()=> (await window.lighthouse.create({name:'Focus QA',groupName:'Keyboard QA'})).session.group.code);
  const s=student.panel;
  await s.locator('#name').fill('Student QA');await s.locator('#code').fill(code);await s.locator('#enter').click();
  await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(state=>state.hotkey))).toBe(true);
  const figma=process.env.LIGHTHOUSE_FOCUS_FIGMA_HANDLE;
  if(!figma)target=await fixture('Keyboard focus fixture');
  const source=figma||target.handle;
  const c=student.application.windows().find(p=>p.url().endsWith('/chat.html'));
  const chatHandle=await student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat').getNativeWindowHandle().readUInt32LE(0).toString());
  for(const [state,text] of [['new','how do i'],['background','how do ihow do i']]){
   drive('focus',source);
   await test.step('Type into '+state+' chat',async()=>drive('ask-keys',source,chatHandle));
   await expect(c.locator('#question')).toHaveValue(text,{timeout:2000});
   await expect(c.locator('#context')).toHaveText(figma?'msedge':'LighthouseFixture');
   await expect.poll(()=>c.locator('#question').evaluate(q=>q.scrollLeft)).toBe(0);
   if(figma)await c.screenshot({path:test.info().outputPath('figma-alt-l-'+state+'.png')});
  }
  await c.keyboard.press('Escape');
  await expect.poll(()=>student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat').isVisible())).toBe(false);
 }finally{
  target?.child.kill();
  for(const client of [student,owner]){
   const proc=client.application.process();
   if(proc.exitCode===null)execFileSync('taskkill',['/pid',String(proc.pid),'/t','/f'],{stdio:'ignore'});
  }
 }
});

test('cursor-first session: full recording, role isolation, Alt+L context, live target and close',async()=>{
 test.setTimeout(180000);
 const owner=await launch(),student=await launch();let target,other,copy;
 try{
  const a=owner.panel,s=student.panel;
  await a.locator('#create-tab').click();await a.locator('#name').fill('Asisten E2E');await a.locator('#group-name').fill('Praktikum E2E');await a.locator('#enter').click();
  const bar=owner.application.windows().find(p=>p.url().endsWith('/toolbar.html'));
  await expect(bar.locator('#record')).toBeVisible();
  await expect(bar.locator('#copy')).toHaveText(/^[A-Z0-9]{8}$/);
  const code=await bar.locator('#copy').innerText();
  await s.locator('#name').fill('Mahasiswa E2E');await s.locator('#code').fill('ZZZZZZZZ');await s.locator('#enter').click();await expect(s.locator('#error')).toContainText(/not found|tidak ditemukan/i);
  await s.locator('#code').fill(code);await s.locator('#enter').click();
  await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(s=>s.hotkey))).toBe(true);
  expect(await student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse').isVisible())).toBe(false);
  target=await fixture('Lighthouse Test Assistant');other=await fixture('Lighthouse Other Application',otherFixturePath);copy=await fixture('Lighthouse Test Student');
  await bar.locator('#record').click();await expect(bar.locator('#record-label')).toHaveText('Recording');
  drive('click',target.handle);await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.uploaded))).toBeGreaterThan(0);
  const first=await bar.evaluate(()=>window.lighthouse.state().then(s=>s.captured));
  drive('click',other.handle);await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.uploaded))).toBeGreaterThan(first);
  await bar.locator('#pause').click();await expect(bar.locator('#record-label')).toHaveText('Paused');
  const pausedTime=await bar.evaluate(()=>window.lighthouse.state().then(s=>s.recordElapsedMs));
  const pausedClock=await bar.locator('#clock').innerText();
  await bar.waitForTimeout(2200);
  expect(await bar.evaluate(()=>window.lighthouse.state().then(s=>s.recordElapsedMs))).toBe(pausedTime);
  await expect(bar.locator('#clock')).toHaveText(pausedClock);
  await bar.screenshot({path:'test-results/recorder-paused.png'});
  const paused=await bar.evaluate(()=>window.lighthouse.state().then(s=>s.captured));drive('click',target.handle);expect(await bar.evaluate(()=>window.lighthouse.state().then(s=>s.captured))).toBe(paused);
  await bar.locator('#resume').click();await expect(bar.locator('#record-label')).toHaveText('Recording');drive('type',target.handle,'studentInput');await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.lastEvent))).toBe('type');
  await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.recordElapsedMs))).toBeGreaterThan(pausedTime);
  await bar.locator('#stop').click();await expect(bar.locator('#record')).toBeVisible();
  await student.application.evaluate(({BrowserWindow,screen})=>{
   const w=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat');
   w.once('show',()=>{globalThis.chatOpeningPosition={bounds:w.getBounds(),cursor:screen.getCursorScreenPoint(),area:screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea};});
  });
  drive('move',copy.handle);drive('click',copy.handle);drive('hotkey','0');
  const c=student.application.windows().find(p=>p.url().endsWith('/chat.html'));
  await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(s=>({triggered:s.hotkeyAt>0,error:s.chatError})))).toEqual({triggered:true,error:''});
  await expect.poll(()=>student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat').isVisible())).toBe(true);
  await expect.poll(()=>student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Buddy').isVisible())).toBe(false);
  await expect(c.locator('#context')).toHaveText('LighthouseFixture');await expect(c.locator('#question')).toBeFocused();
  await expect(c.locator('body')).toHaveClass(/compact/);
  await expect(c.locator('.reply-card')).toBeHidden();
  await c.screenshot({path:'test-results/cursor-pill.png'});
  await c.locator('#question').fill('te');
  await expect.poll(()=>c.locator('#ask-form').evaluate(el=>el.getBoundingClientRect().width)).toBeLessThan(60);
  await c.screenshot({path:'test-results/cursor-pill-typed.png'});
  await c.locator('#question').fill('Bagaimana langkah selanjutnya?');
  await expect.poll(()=>c.locator('#ask-form').evaluate(el=>el.getBoundingClientRect().width)).toBeGreaterThan(150);
  const pos=await student.application.evaluate(()=>globalThis.chatOpeningPosition);
  expect(pos.bounds.x).toBeGreaterThanOrEqual(pos.area.x);expect(pos.bounds.x+pos.bounds.width).toBeLessThanOrEqual(pos.area.x+pos.area.width);expect(Math.abs(pos.bounds.x-pos.cursor.x)).toBeLessThan(400);
  await c.locator('#question').fill(process.env.LIGHTHOUSE_E2E_URL?'Bagaimana caranya menyimpan dokumen saya?':'Simpan');await c.locator('#question').press('Enter');
  await expect(c.locator('.target-found, .continue-step').last()).toBeVisible({timeout:70000});
  const appSwitch=c.getByRole('button',{name:'Continue step'});
  if(await appSwitch.isVisible()){
   await expect(c.locator('#messages')).toContainText('LighthouseOtherFixture');
   expect(await s.evaluate(()=>window.lighthouse.state().then(s=>s.guidePoint))).toBeNull();
   drive('focus',other.handle);drive('hotkey','0');
   await expect(c.locator('#context')).toHaveText('LighthouseOtherFixture');
   await appSwitch.click();
  }else if(process.env.LIGHTHOUSE_E2E_URL){
   await expect(c.locator('.message.assistant').last()).toHaveAttribute('data-source','ai');
   expect(Number(await c.locator('.message.assistant').last().getAttribute('data-deltas'))).toBeGreaterThan(0);
   await expect(c.locator('.message.assistant').last()).toHaveAttribute('data-streaming','false');
  }
  await expect(c.locator('.target-found')).toBeVisible();
  await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(s=>!!s.guidePoint))).toBe(true);
  await expect.poll(()=>student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Buddy').isVisible())).toBe(true);
  expect(await student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Highlight').isVisible())).toBe(false);

  await c.screenshot({path:'test-results/cursor-chat.png'});await bar.screenshot({path:'test-results/recorder-toolbar.png'});
  await c.keyboard.press('Escape');expect(await student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat').isVisible())).toBe(false);
  drive('hide',target.handle);drive('hide',other.handle);drive('hide',copy.handle);drive('focus',copy.handle);drive('hotkey','0');await expect(c.locator('#question')).toBeFocused();
  await c.locator('#question').fill('Simpan');await c.locator('#question').press('Enter');await expect(c.locator('.message.assistant').last()).toHaveAttribute('data-streaming','false',{timeout:100000});
  expect(await student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Highlight').isVisible())).toBe(false);
  await bar.locator('#group').click();await expect(a.locator('#group-code')).toHaveText(code);a.once('dialog',d=>d.accept());await a.locator('#close-group').click();await expect(a.locator('#welcome')).toBeVisible();
  await c.evaluate(()=>window.lighthouse.hideChat());await expect.poll(()=>student.application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Lighthouse Chat').isVisible())).toBe(false);
  drive('focus',copy.handle);drive('hotkey','0');await expect(c.locator('#question')).toBeFocused();
  await c.locator('#question').fill('Simpan');await c.locator('#question').press('Enter');await expect(c.locator('.message.failed').last()).toContainText(/closed|ditutup/i);
 }finally{for(const client of [owner,student,...(typeof previewClient!=='undefined'&&previewClient?[previewClient]:[])]){const p=client.application.process();if(p.exitCode===null)try{execFileSync('taskkill',['/pid',String(p.pid),'/t','/f'],{stdio:'ignore'});}catch{}}target?.child.kill();other?.child.kill();copy?.child.kill();}
});


test('offline action queue survives process crash and uploads once after restart',async()=>{
 let owner=await launch(),target;
 try{
  await owner.panel.locator('#create-tab').click();await owner.panel.locator('#name').fill('Recovery');await owner.panel.locator('#group-name').fill('Recovery E2E');await owner.panel.locator('#enter').click();
  let bar=owner.application.windows().find(p=>p.url().endsWith('/toolbar.html'));
  target=await fixture('Lighthouse Recovery Fixture');
  await owner.application.evaluate(()=>{const original=globalThis.fetch;globalThis.fetch=(url,options)=>String(url).endsWith('/steps')?Promise.reject(new Error('Simulated offline')):original(url,options);});
  await bar.locator('#record').click();await expect(bar.locator('#record-label')).toHaveText('Recording');drive('click',target.handle);
  await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.captured))).toBeGreaterThan(0);
  await bar.evaluate(()=>window.lighthouse.pause());
  const saved=await bar.evaluate(()=>window.lighthouse.state());expect(saved.pending).toBeGreaterThan(0);expect(saved.uploaded).toBe(0);
  const profile=owner.profile, crashed=owner.application.process();
  const exited=new Promise(resolve=>crashed.once('close',resolve));
  execFileSync('taskkill',['/pid',String(crashed.pid),'/t','/f'],{stdio:'ignore'});
  await exited;
  // Windows can briefly retain Chromium's profile lock after forced termination.
  for(let attempt=0;;attempt++){
   try{owner=await launch(profile);break;}
   catch(error){
    if(attempt>=2||!String(error).includes('Lock file can not be created! Error code: 32'))throw error;
    await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
   }
  }
  bar=owner.application.windows().find(p=>p.url().endsWith('/toolbar.html'));
  const restored=await bar.evaluate(()=>window.lighthouse.state());console.log('Recovery status',JSON.stringify({error:restored.recordError,captured:restored.captured,pending:restored.pending,role:restored.session?.role}));expect(restored.recording).toBe(false);expect(restored.recordingId).toBe(saved.recordingId);expect(restored.captured).toBe(saved.captured);
  await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.pending)),{timeout:20000}).toBe(0);
  expect((await bar.evaluate(()=>window.lighthouse.state())).uploaded).toBe(saved.captured);
  await bar.evaluate(()=>window.lighthouse.stop());
 }finally{target?.child.kill();const proc=owner.application.process();if(proc.exitCode===null)try{execFileSync('taskkill',['/pid',String(proc.pid),'/t','/f'],{stdio:'ignore'});}catch{}}
});


test('portable session, local management, shortcuts and native drag/scroll guidance',async()=>{
 test.setTimeout(180000);let owner=await launch(),student=await launch(),target,copy,previewClient;
 try{
  const a=owner.panel,s=student.panel;await a.evaluate(()=>document.fonts.ready);expect(await a.locator('body').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('Quicksand');await a.screenshot({path:'test-results/welcome.png'});await a.locator('#create-tab').click();await a.locator('#name').fill('Gesture assistant');await a.locator('#create-prompt-limit').fill('2');await a.locator('#enter').click();
  const bar=owner.application.windows().find(p=>p.url().endsWith('/toolbar.html'));const code=await bar.locator('#copy').innerText();
  await s.locator('#name').fill('Gesture student');await s.locator('#code').fill(code);await s.locator('#enter').click();
  target=await fixture('Gesture assistant',fixturePath,'canvas');copy=await fixture('Gesture student',fixturePath,'canvas');
  await bar.locator('#record').click();await expect(bar.locator('#record-label')).toHaveText('Recording');
  drive('drag',target.handle,'practiceCanvas');await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.lastEvent))).toBe('dragDrop');
  drive('scroll',target.handle,'practiceCanvas');await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.lastEvent))).toBe('scroll');
  await bar.locator('#stop').click();await expect(bar.locator('#record')).toBeVisible();
  const archive=(await bar.evaluate(()=>window.lighthouse.state())).lastExport;
  const profileCrypto=localCrypto(owner.profile,path.resolve('native/bin/LighthouseBridge.exe'));
  const encrypted=readFileSync(archive);
  expect(encrypted.subarray(0,3).toString()).toBe('LH2');
  const file=JSON.parse(profileCrypto.decrypt(encrypted));expect(file.format).toBe('lighthouse-recording');expect(file.steps.map(s=>s.event)).toEqual(['dragDrop','scroll']);expect(file.steps[0].motion.points.length).toBeGreaterThan(2);expect(file.steps[0].motion.start[0]).toBeCloseTo(.25,1);
  // Stop opens Manage class; the assistant panel must not cover the student's practice window.
  await owner.panel.evaluate(()=>window.lighthouse.hidePanel());
  const mixedDpi=process.env.LIGHTHOUSE_TEST_MIXED_DPI==='1';
  if(mixedDpi){
   const desktop=await student.application.evaluate(({screen})=>{
    const primary=screen.getPrimaryDisplay();
    return {left:screen.getAllDisplays().some(d=>d.bounds.x<primary.bounds.x&&d.scaleFactor!==primary.scaleFactor),
     seam:screen.dipToScreenPoint({x:primary.bounds.x,y:primary.bounds.y+120})};
   });
   expect(desktop.left).toBe(true);
   const move=(x)=>execFileSync(fixturePath,['move-to',copy.handle,String(x),String(desktop.seam.y),'540','620'],{windowsHide:true,timeout:15000});
   const initialX=desktop.seam.x-240;
   move(initialX);
   const canvas=JSON.parse(drive('bounds',copy.handle,'practiceCanvas'));
   move(Math.round(initialX+desktop.seam.x-canvas.x-canvas.width/2));
  }
  drive('focus',copy.handle);drive('hotkey','0');const c=student.application.windows().find(p=>p.url().endsWith('/chat.html'));await expect(c.locator('#question')).toBeFocused();
  await c.locator('#question').fill('Practice canvas');await c.locator('#question').press('Enter');await expect(c.locator('.target-found')).toContainText('drag');
  if(mixedDpi){
   const canvas=JSON.parse(drive('bounds',copy.handle,'practiceCanvas'));
   const motion=file.steps[0].motion;
   const expected=await student.application.evaluate(({screen},{canvas,start,end})=>[start,end].map(([x,y])=>{
    const point=screen.screenToDipPoint({x:Math.round(canvas.x+canvas.width*x),y:Math.round(canvas.y+canvas.height*y)});
    return {...point,display:screen.getDisplayNearestPoint(point).id};
   }),{canvas,start:motion.start,end:motion.end});
   expect(expected[0].display).not.toBe(expected[1].display);
   const markerPages=student.application.windows().filter(page=>page.url().endsWith('/marker.html'));
   await expect.poll(async()=>(await Promise.all(markerPages.map(page=>page.locator('circle').count()))).filter(Boolean).length).toBe(2);
   for(const [index,selector] of ['.pt-start','.pt-end-core'].entries()){
    const page=(await Promise.all(markerPages.map(async candidate=>await candidate.locator(selector).count()?candidate:undefined))).find(Boolean);
    expect(page).toBeDefined();
    await expect.poll(async()=>{
     const actual=await page.locator(selector).evaluate(circle=>({x:window.screenX+Number(circle.getAttribute('cx')),y:window.screenY+Number(circle.getAttribute('cy'))}));
     return Math.max(Math.abs(actual.x-expected[index].x),Math.abs(actual.y-expected[index].y));
    }).toBeLessThanOrEqual(2);
   }
  }
  drive('click',copy.handle,'saveButton');expect(await s.evaluate(()=>window.lighthouse.state().then(s=>s.guidePoint))).not.toBeNull();
  drive('drag',copy.handle,'practiceCanvas');await expect(c.locator('.target-found').first()).toHaveText('Gesture observed');
  await expect(c.locator('.target-found').last()).toContainText('Scroll');
  await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(s=>s.guidePoint))).not.toBeNull();
  drive('scroll',copy.handle,'practiceCanvas');await expect.poll(()=>s.evaluate(()=>window.lighthouse.state().then(s=>s.guidePoint))).toBeNull();
  await a.evaluate(()=>window.lighthouse.showPanel());await a.locator('#manage-nav').click();await expect(a.locator('#management')).toBeVisible();await a.locator('#refresh-management').click();
  await expect(a.locator('#group-prompt-limit')).toHaveValue('2');
  await expect(a.locator('#management-members')).toContainText('Gesture student');
  await expect(a.locator('#management-members')).toContainText('1 of 2 prompts used');
  // Both recorded steps are done and the recording is stopped, so the student is finished.
  await expect(a.locator('#management-members')).toContainText('Finished');
  await a.locator('#group-prompt-limit').fill('3');
  await a.locator('#class-prompt-form button').click();
  await expect(a.locator('#management-members')).toContainText('1 of 3 prompts used');
  await a.locator('.member-row').filter({hasText:'Gesture student'}).click();
  await expect(a.locator('#management-questions')).toContainText('Practice canvas');
  await a.locator('#student-limit').fill('5');
  await a.locator('#student-limit-form button').click();
  await expect(a.locator('#detail-limit-usage')).toHaveText('1 of 5 prompts used');
  await a.screenshot({path:'test-results/management.png'});
  await a.locator('#shortcuts-nav').click();await expect(a.locator('#shortcut-list')).toContainText('Alt + Shift + R');await a.screenshot({path:'test-results/shortcuts.png'});await a.locator('#shortcuts-back').click();
  await owner.application.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},archive);
  await a.evaluate(()=>window.lighthouse.chooseImport());await expect(a.locator('#import-page')).toBeVisible();await expect(a.locator('#import-name')).not.toBeEmpty();
  const sharedArchive=path.join(owner.profile,'shared.lighthouse');
  await owner.application.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},sharedArchive);
  await a.locator('#archive-passphrase').fill('test passphrase for sharing');
  await a.locator('#share-recording').click();
  await expect(a.locator('#archive-password-note')).toHaveText('Encrypted copy saved.');
  expect(readFileSync(sharedArchive).subarray(0,4).toString()).toBe('LHS1');
  await a.locator('#confirm-import').click();await expect(a.locator('#management')).toBeVisible();expect((await bar.evaluate(()=>window.lighthouse.state())).uploaded).toBe(2);
  await student.application.evaluate(()=>{const original=globalThis.fetch;globalThis.fetch=async(url,options)=>{const response=await original(url,options);if(String(url).endsWith('/v1/guide'))await new Promise(resolve=>{globalThis.releaseGuide=resolve;});return response;};});
  await c.evaluate(()=>{window.cancelResult='pending';void window.lighthouse.guide({question:'Practice canvas'}).then(()=>window.cancelResult='unexpected').catch(e=>window.cancelResult=e.message);});
  await expect.poll(()=>student.application.evaluate(()=>typeof globalThis.releaseGuide)).toBe('function');await c.evaluate(()=>window.lighthouse.hideChat());await student.application.evaluate(()=>globalThis.releaseGuide());await expect.poll(()=>c.evaluate(()=>window.cancelResult)).toContain('cancelled');expect(await s.evaluate(()=>window.lighthouse.state().then(s=>s.guidePoint))).toBeNull();
  await a.evaluate(()=>window.lighthouse.hidePanel());await bar.locator('#record').click();await expect(bar.locator('#record-label')).toHaveText('Recording');drive('stroke',target.handle,'practiceCanvas');await expect.poll(()=>bar.evaluate(()=>window.lighthouse.state().then(s=>s.lastEvent))).toBe('dragDrop');await bar.locator('#stop').click();await expect(bar.locator('#record')).toBeVisible();const closed=JSON.parse(profileCrypto.decrypt(readFileSync((await bar.evaluate(()=>window.lighthouse.state())).lastExport))).steps[0];expect(closed.event).toBe('dragDrop');expect(closed.motion.points.length).toBeGreaterThan(5);expect(closed.motion.start[0]).toBeCloseTo(closed.motion.end[0],1);
  previewClient=await launch(undefined,sharedArchive);
  await expect(previewClient.panel.locator('#import-page')).toBeVisible();
  await expect(previewClient.panel.locator('#unlock-recording')).toBeVisible();
  await previewClient.panel.locator('#archive-passphrase').fill('test passphrase for sharing');
  await previewClient.panel.locator('#unlock-recording').click();
  await expect(previewClient.panel.locator('#import-facts')).toContainText('2 actions');
  await expect(previewClient.panel.locator('#confirm-import')).toBeDisabled();
  await owner.application.evaluate(()=>{globalThis.fetch=()=>Promise.reject(new Error('Offline'));});const cache=await a.evaluate(()=>window.lighthouse.management());expect(cache.offline).toBe(true);expect(cache.questions.some(q=>q.question==='Practice canvas')).toBe(true);
 }finally{for(const client of [owner,student,...(typeof previewClient!=='undefined'&&previewClient?[previewClient]:[])]){const p=client.application.process();if(p.exitCode===null)try{execFileSync('taskkill',['/pid',String(p.pid),'/t','/f'],{stdio:'ignore'});}catch{}}target?.child.kill();copy?.child.kill();}
});


test('cursor preferences persist and opening a recording shows preview before import',async()=>{
 let client=await launch();try{
  await client.panel.locator('#settings-header').click();await expect(client.panel.locator('#settings-page')).toBeVisible();await client.panel.getByRole('button',{name:'Diamond',exact:true}).click();await client.panel.getByRole('button',{name:'Purple',exact:true}).click();await expect(client.panel.locator('#preview-cursor')).toHaveAttribute('fill','#8056d9');
  const buddy=client.application.windows().find(w=>w.url().endsWith('/buddy.html'));await expect(buddy.locator('#cursor-shape')).toHaveAttribute('fill','#8056d9');
  const profile=client.profile;execFileSync('taskkill',['/pid',String(client.application.process().pid),'/t','/f'],{stdio:'ignore'});
  const archive=path.join(profile,'Preview.lighthouse');const {writeFileSync}=await import('node:fs');writeFileSync(archive,JSON.stringify({format:'lighthouse-recording',version:1,name:'Latihan pertama',createdAt:Date.now(),steps:[{eventId:crypto.randomUUID(),event:'click',target:{automationId:'save',name:'Simpan',controlType:'Button'},window:{process:'fixture',title:'Practice'},timestamp:Date.now(),enrichment:false}]}));
  client=await launch(profile,archive);await expect(client.panel.locator('#import-page')).toBeVisible();await expect(client.panel.locator('#import-name')).toHaveText('Latihan pertama');await expect(client.panel.locator('#confirm-import')).toBeDisabled();expect(await client.panel.evaluate(()=>window.lighthouse.cursor())).toEqual({color:'#8056d9',shape:'diamond'});
  await client.panel.screenshot({path:'test-results/import-preview.png'});
 }finally{const p=client.application.process();if(p.exitCode===null)try{execFileSync('taskkill',['/pid',String(p.pid),'/t','/f'],{stdio:'ignore'});}catch{}}
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {RecorderStore} from './dist/recorder-store.js';
import {verifyOutcome} from './dist/outcome.js';
import {decryptSharedRecording,encryptSharedRecording,isSharedRecording} from './dist/shared-recording.js';
test('journal survives restart and ignores interrupted temporary replacement',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'lighthouse-journal-'));const file=path.join(dir,'state');
 const encrypt=s=>Buffer.from(s).map(b=>b^121);const decrypt=b=>b.map(v=>v^121).toString();
 try{const value={schemaVersion:1,groupId:'group',recordingId:'recording',queue:[{eventId:'event',enrichment:false}],captured:1,uploaded:0,elapsedMs:400,stopRequested:true};
 new RecorderStore(file,encrypt,decrypt).save(value);
 assert.ok(!readFileSync(file).toString().includes('recording'));
 writeFileSync(file+'.tmp','incomplete');assert.deepEqual(new RecorderStore(file,encrypt,decrypt).load(),value);
 new RecorderStore(file,encrypt,decrypt).save({...value,queue:[],uploaded:1});assert.equal(new RecorderStore(file,encrypt,decrypt).load().uploaded,1);
 writeFileSync(file,encrypt(JSON.stringify({...value,elapsedMs:-1})));assert.throws(()=>new RecorderStore(file,encrypt,decrypt).load());
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('click alone never verifies outcome; only changed observed state does',()=>{
 const e={automationId:'toggle',role:'CheckBox',name:'Enable',enabled:true,selected:null,checkedValue:false,expanded:null};
 const pre={elements:[e]},post={elements:[{...e,checkedValue:true}]};
 assert.equal(verifyOutcome(pre,pre,pre),'unverifiable');
 assert.equal(verifyOutcome(null,post,post),'unverifiable');
 assert.equal(verifyOutcome(pre,post,pre),'not-observed');
 assert.equal(verifyOutcome(pre,post,post),'observed');
});

test('observed target state is independent of unrelated controls',()=>{
 const checkbox=(id,checkedValue)=>({automationId:id,role:'CheckBox',name:id,enabled:true,selected:null,checkedValue,expanded:null});
 const pre={elements:[checkbox('target',false),checkbox('other',false)]};
 const post={elements:[checkbox('target',true),checkbox('other',true)]};
 assert.equal(verifyOutcome(pre,post,{elements:[checkbox('target',true),checkbox('other',false)]},{automationId:'target'}),'observed');
 assert.equal(verifyOutcome(pre,post,{elements:[checkbox('target',false),checkbox('other',true)]},{automationId:'target'}),'not-observed');
});

import {portableSchema,mergeEvent} from './dist/portable.js';
test('portable files validate before import and merge enrichments without secrets',()=>{
 const step={eventId:'c1c5a0d1-cfa1-42b8-8d18-3b34d2c054f1',event:'dragDrop',target:{automationId:'canvas',name:'Canvas',controlType:'Pane'},window:{process:'fixture',title:'Practice'},timestamp:1,motion:{start:[.2,.2],end:[.8,.8]},enrichment:false};
 const data={format:'lighthouse-recording',version:1,name:'Lesson',createdAt:1,steps:[step]};
 assert.equal(portableSchema.parse(JSON.parse(JSON.stringify(data))).steps[0].event,'dragDrop');
 assert.equal(portableSchema.safeParse({...data,steps:[{...step,window:{process:'chrome',title:'Example',url:'https://example.com'}}]}).success,true);
 assert.equal(portableSchema.safeParse({...data,token:'secret'}).success,false);
 assert.equal(portableSchema.safeParse({...data,steps:[step,step]}).success,false);
 assert.equal(portableSchema.safeParse({...data,steps:[{...step,typedText:'secret'}]}).success,false);
 assert.equal(portableSchema.safeParse({...data,steps:[{...step,motion:{start:[-1,0],end:[1,1]}}]}).success,false);
 const events=[];mergeEvent(events,step);mergeEvent(events,{...step,enrichment:true,capture:{postState:{elements:[]}}});assert.equal(events.length,1);assert.equal(events[0].enrichment,false);assert.deepEqual(events[0].capture.postState.elements,[]);
});

test('encrypted copies require the correct passphrase and reject tampering',async()=>{
 const contents=JSON.stringify({name:'Private lesson'});
 const passphrase='a long test passphrase';
 const payload=await encryptSharedRecording(contents,passphrase);
 assert.equal(isSharedRecording(payload),true);
 assert.equal(payload.includes(Buffer.from(contents)),false);
 assert.equal(await decryptSharedRecording(payload,passphrase),contents);
 await assert.rejects(decryptSharedRecording(payload,'wrong test passphrase'),/Incorrect passphrase/);
 const tampered=Buffer.from(payload);
 tampered[tampered.length-1]^=1;
 await assert.rejects(decryptSharedRecording(tampered,passphrase),/damaged recording/);
});

import {DEFAULT_CAPTURE_RULES,StudentSyncStore,allowedMqttUrl,applyEnrichment,emptyStudentCache,hasSeqGap,loadCaptureRules,mergeSteps,shouldCaptureStep} from './dist/sync-store.js';
test('capture rules filter distraction apps, respect allowlists and origins, and fall back safely on bad JSON',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'lighthouse-rules-'));
 try{
  assert.deepEqual(loadCaptureRules(path.join(dir,'missing.json')),DEFAULT_CAPTURE_RULES);
  const bad=path.join(dir,'bad.json');writeFileSync(bad,'{not-json');
  assert.deepEqual(loadCaptureRules(bad),DEFAULT_CAPTURE_RULES);
  assert.equal(shouldCaptureStep({window:{process:'Zoom.exe'}},DEFAULT_CAPTURE_RULES),false);
  assert.equal(shouldCaptureStep({window:{process:'Notepad.exe'}},DEFAULT_CAPTURE_RULES),false);
  assert.equal(shouldCaptureStep({window:{process:'Lighthouse.exe'}},DEFAULT_CAPTURE_RULES),false);
  assert.equal(shouldCaptureStep({window:{process:'LighthouseFixture.exe'}},DEFAULT_CAPTURE_RULES),true);
  assert.equal(shouldCaptureStep({window:{process:'Figma.exe'}},DEFAULT_CAPTURE_RULES),true);
  const customFile=path.join(dir,'rules.json');
  writeFileSync(customFile,JSON.stringify({allowProcesses:['figma','chrome'],denyProcesses:['slack'],allowOrigins:['https://www.figma.com'],denyOrigins:['youtube.com']}));
  const custom=loadCaptureRules(customFile);
  assert.equal(shouldCaptureStep({window:{process:'code.exe'}},custom),false);
  assert.equal(shouldCaptureStep({window:{process:'chrome.exe',url:'https://www.figma.com/file/123'}},custom),true);
  assert.equal(shouldCaptureStep({window:{process:'chrome.exe',url:'https://www.youtube.com/watch?v=1'}},custom),false);
  assert.equal(shouldCaptureStep({window:{process:'chrome.exe',url:null}},custom),true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('student sync store encrypts examLock/followQueue and merges steps/enrichments with gap detection',async()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'lighthouse-sync-'));const file=path.join(dir,'student-sync.enc');
 const encrypt=s=>Buffer.from(s).map(b=>b^73);const decrypt=b=>b.map(v=>v^73).toString();
 try{
  assert.equal(allowedMqttUrl('mqtt://remote.example:1883'),null);
  assert.equal(allowedMqttUrl('mqtts://remote.example:8883'),'mqtts://remote.example:8883');
  assert.equal(allowedMqttUrl('mqtt://localhost:1883'),'mqtt://localhost:1883');
  const first=mergeSteps([],[{stepId:'s2',eventId:'e2',seq:2},{stepId:'s1',eventId:'e1',seq:1}]);
  assert.deepEqual(first.steps.map(s=>s.seq),[1,2]);assert.equal(first.lastSeq,2);assert.equal(first.added,2);
  const dup=mergeSteps(first.steps,[{stepId:'s1',eventId:'e1',seq:1,capture:{postState:{windowTitle:'After'}}},{stepId:'s3',eventId:'e3',seq:3}]);
  assert.equal(dup.added,1);assert.equal(dup.lastSeq,3);assert.equal(dup.steps[0].capture.postState.windowTitle,'After');
  assert.equal(hasSeqGap(3,4),false);assert.equal(hasSeqGap(3,5),true);
  const enriched=applyEnrichment(dup.steps,'e2',{windowTitle:'Done'});
  assert.equal(enriched?.[1].capture.postState.windowTitle,'Done');
  const relabeled=applyEnrichment(enriched,'e2',undefined,{automationId:'',name:'Polygon',controlType:'MenuItem'});
  assert.equal(relabeled?.[1].target.name,'Polygon');
  assert.equal(relabeled?.[1].capture.postState.windowTitle,'Done');
  const upgraded=mergeSteps([{stepId:'s4',eventId:'e4',seq:4,target:{automationId:'__document__',name:'Canvas',controlType:'Document'}}],[{stepId:'s4',eventId:'e4',seq:4,target:{automationId:'',name:'Polygon',controlType:'MenuItem'}}]);
  assert.equal(upgraded.steps[0].target.name,'Polygon');
  assert.equal(applyEnrichment(dup.steps,'missing',{}),null);
  const cache={...emptyStudentCache('g1',{examLock:true,inboxSince:99}),recordingId:'r1',recordingStatus:'recording',steps:enriched,lastSeq:3,nextSeq:3,lastFollowedStepId:'s2',cursorStepId:'s2',followQueue:[{stepId:'s2',at:100}]};
  const store=new StudentSyncStore(file,encrypt,decrypt);
  await store.saveAsync(cache);
  assert.ok(!readFileSync(file).toString().includes('Done'));
  const loaded=store.load();
  assert.equal(loaded.examLock,true);assert.equal(loaded.inboxSince,99);assert.equal(loaded.followQueue.length,1);assert.equal(loaded.lastFollowedStepId,'s2');
  await store.clearAsync();
  assert.equal(store.load(),undefined);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

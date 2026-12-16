const $=id=>document.getElementById(id),api=window.lighthouse;let mode='join',current,busy=false,page='home',classroom,selectedMember;
function setMode(value){mode=value;for(const kind of ['join','create']){$(`${kind}-tab`).setAttribute('aria-selected',String(kind===mode));$(`${kind}-fields`).hidden=kind!==mode;}$('enter').replaceChildren(document.createTextNode(mode==='join'?'Join ':'Create group '),Object.assign(document.createElement('span'),{textContent:'\u2197'}));$('entry-note').textContent=mode==='join'?'Your lab assistant sees your name, local IP, questions, and how far you are in the tutorial. Lighthouse checks your clicks against the assistant\'s steps on this PC; what you type or see is never sent.':'Record a demonstration session. Typed text is never stored.';$('error').textContent='';}
function renderUpdate(u){
 if(!u)return;
 const status=$('update-status'),btn=$('check-update');
 const working=u.stage==='checking'||u.stage==='downloading'||u.stage==='verifying'||u.stage==='installing';
 if(u.stage==='checking')status.textContent='Checking for updates...';
 else if(u.stage==='downloading')status.textContent='Downloading v'+(u.latest||'')+'... '+(u.progress||0)+'%';
 else if(u.stage==='verifying')status.textContent='Verifying installer integrity...';
 else if(u.stage==='installing')status.textContent='Installing v'+(u.latest||'')+' & restarting...';
 else if(u.error)status.textContent=u.error;
 else if(!u.checkedAt)status.textContent='Not checked yet';
 else if(u.available)status.textContent='Update ready: v'+u.latest;
 else if(u.latest)status.textContent='Up to date (v'+u.latest+')';
 else status.textContent='Not checked yet';
 btn.disabled=working;
 if(u.stage==='downloading')btn.textContent='Downloading '+(u.progress||0)+'%';
 else if(u.stage==='verifying')btn.textContent='Verifying...';
 else if(u.stage==='installing')btn.textContent='Installing...';
 else if(u.stage==='checking')btn.textContent='Checking...';
 else if(u.available&&u.downloadUrl)btn.textContent='Install v'+u.latest;
 else btn.textContent='Check for updates';
 btn.classList.toggle('primary',Boolean(u.available&&u.downloadUrl&&!working));
 btn.classList.toggle('secondary',!Boolean(u.available&&u.downloadUrl&&!working));
}
function state(s){current=s;if(s.version)$('app-version').textContent='Lighthouse v'+s.version;if(s.update)renderUpdate(s.update);$('recordings-nav').hidden=s.session?.role!=='assistant';$('settings-nav').hidden=false;$('manage-nav').hidden=s.session?.role!=='assistant';if(page!=='home')return;$('welcome').hidden=!!s.session;$('room').hidden=!s.session;if(!s.session)return;const owner=s.session.role==='assistant';$('role').textContent=owner?'LAB ASSISTANT':'CONNECTED';$('group-title').textContent=s.session.group.name;$('group-code').textContent=s.session.group.code;$('close-group').hidden=!owner;$('ask-setting').hidden=!owner;$('return-recorder').hidden=!owner;$('open-chat').hidden=owner;$('ask-help').hidden=owner;$('ask-help-label').textContent=s.helpRequested?'Cancel request for the assistant':'Ask the assistant to come to my desk';$('ask-help').classList.toggle('active',Boolean(s.helpRequested));$('hotkey-note').textContent=owner?'Activity is recorded only while Record is active.':s.hotkey?'Press Alt + L in any application.':'Alt + L is in use by another app. Open chat from here.';}
async function act(fn){if(busy)return;busy=true;$('error').textContent='';$('enter').disabled=true;try{await fn();}catch(e){$('error').textContent=e.message.replace(/^Error invoking remote method '[^']+': Error: /,'');}finally{busy=false;$('enter').disabled=false;}}
function readLimit(id){const value=$(id).value.trim();return value===''?null:Number(value);}
async function refresh(){if(!current?.session)return;const g=await api.group();$('member-count').textContent=`${g.members.length} ${g.members.length===1?'person':'people'} in this group`;$('members').replaceChildren(...g.members.map(m=>{const el=document.createElement('span');el.className='person';el.textContent=m.name;return el;}));$('exam-lock').checked=g.group.askEnabled===false;$('ask-setting').classList.toggle('on',g.group.askEnabled===false);$('exam-note').textContent=g.group.askEnabled===false?'On: students get no answers and no guidance. Turn it off when the graded work is over.':'Turn on for graded work. Students get no answers and no guidance until you turn it off.';
 const note=$('student-prompt-usage'),usage=g.promptUsage;
 note.hidden=g.role!=='student'||!usage;
 if(usage)note.textContent=g.group.askEnabled===false?'Exam Lock is on. Lighthouse is paused for now.':usage.limit===null?'No prompt limit':Math.max(0,usage.limit-usage.used)+' of '+usage.limit+' prompts left';}
$('join-tab').onclick=()=>setMode('join');$('create-tab').onclick=()=>setMode('create');
$('entry').onsubmit=e=>{e.preventDefault();act(async()=>{const input={name:$('name').value.trim()};state(await (mode==='join'?api.join({...input,code:$('code').value.trim().toUpperCase()}):api.create({...input,groupName:$('group-name').value.trim()||'Lab Session',promptLimit:readLimit('create-prompt-limit')})));await refresh();});};
$('copy-code').onclick=()=>act(async()=>{await api.copy();$('copy-label').textContent='Copied';setTimeout(()=>$('copy-label').textContent='Copy',1600);});
$('leave').onclick=()=>act(async()=>state(await api.leave()));$('close-group').onclick=()=>act(async()=>{if(confirm('Close session for all members?'))state(await api.close());});
$('exam-lock').onchange=()=>act(async()=>{const locked=$('exam-lock').checked;await api.settings({askEnabled:!locked});$('ask-setting').classList.toggle('on',locked);await refresh();});
$('open-chat').onclick=()=>act(async()=>{await api.hidePanel();await api.openChat();});$('return-recorder').onclick=()=>api.hidePanel();$('ask-help').onclick=()=>act(async()=>{await api.toggleHelp();state(await api.state());});$('window-close').onclick=()=>api.hidePanel();$('window-minimize').onclick=()=>void api.windowControl({action:'minimize'});$('window-maximize').onclick=()=>void api.windowControl({action:'maximize'}).then(windowState);$('windowbar')?.addEventListener('dblclick',event=>{if(event.target===event.currentTarget)void api.windowControl({action:'maximize'}).then(windowState);});function windowState(s){const max=Boolean(s?.maximized);document.body.classList.toggle('maximized',max);$('window-maximize').title=max?'Restore':'Maximize';$('window-maximize').setAttribute('aria-label',max?'Restore':'Maximize');}api.onWindowState(windowState);
api.onState(s=>{
 const changed=current?.session?.group.groupId!==s.session?.group.groupId;
 state(s);
 if(changed&&!document.hidden)void refresh().catch(()=>{});
});
act(async()=>{state(await api.state());await refresh();});
setInterval(()=>{if(!document.hidden&&!busy)refresh().catch(()=>{});},5000);

function navigate(value){page=value;for(const id of ['welcome','room','management','member-detail','progress-map','part-detail','step-detail','shortcuts-page','import-page','settings-page','recordings-page'])$(id).hidden=true;if(value==='home'){if(current)state(current);}else $(value).hidden=false;}
function initials(name){return name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase();}
function renderMember(member){selectedMember=member;const field=$('student-limit');field.value=member.promptLimitOverride??'';renderMemberProgress(member);if(typeof renderStudentInsights==='function')renderStudentInsights(member.memberId);const rich=Boolean(classroom?.classroom?.recording);for(const id of ['detail-progress','detail-sampled-at','legacy-question-head','management-questions'])$(id).hidden=rich;const questions=classroom.questions.filter(q=>q.memberId===member.memberId);$('detail-avatar').textContent=initials(member.name);$('detail-name').textContent=member.name;$('detail-ip').textContent='Local IP '+(member.device?.localIps?.join(', ')||'not available yet');$('detail-count').textContent=questions.length+(questions.length===1?' question':' questions');$('management-questions').replaceChildren(...questions.map(q=>{const card=document.createElement('button');card.type='button';card.className='question-item';const time=document.createElement('time');time.textContent=new Date(q.at).toLocaleString('en-US',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});const text=document.createElement('p');text.textContent=q.question;const hint=document.createElement('small');hint.textContent=q.answer?'View answer':'Answer not saved yet';const answer=document.createElement('p');answer.className='question-answer';answer.hidden=true;answer.textContent=q.answer||'Detailed answer is not available for this question yet.';card.append(time,text,hint,answer);card.onclick=()=>{answer.hidden=!answer.hidden;card.classList.toggle('expanded',!answer.hidden);};return card;}));if(!questions.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No questions from this student yet.';$('management-questions').append(empty);}navigate('member-detail');}
const blockers={app:'App needs attention',page:'Page needs attention',target:'Target unavailable',lost:'Target changed'};
function studentProgress(member){
 const rich=typeof studentView==='function'&&view()?.recording?studentView(member.memberId):null;
 if(rich&&!member.left){
  const where=rich.current>=0&&rich.current<view().steps.length?stepName(rich.current):'';
  const state=rich.status==='stuck'?(rich.reasons[0]?.text||labels().stuck):rich.status==='caughtUp'?'Caught up with the assistant':rich.status==='done'?'Finished':rich.status==='slow'&&view().recording.live?`${rich.behindSteps} steps behind you`:labels()[rich.status];
  return [state,where].filter(Boolean).join(' \u00b7 ');
 }
 const progress=member.guideProgress;
 if(member.left)return 'Left the group';
 if(!progress)return 'No tutorial activity yet';
 const minutes=Math.floor(Math.max(0,Date.now()-progress.at)/60_000);
 const waiting=minutes>=2?'Waiting '+minutes+' min':'Waiting for action';
 const state=progress.state==='blocked'?blockers[progress.reason]||'Needs attention':progress.state==='completed'?'Completed':waiting;
 return [state,'Step '+progress.seq,progress.target,progress.app].filter(Boolean).join(' \u00b7 ');
}
function usageText(member){
 const used=member.promptsUsed??0,limit=member.promptLimitOverride??classroom.group?.promptLimit??null;
 return limit===null?used+' prompts used / unlimited':used+' of '+limit+' prompts used';
}
function renderMemberProgress(member){
 const progress=member.guideProgress;
 $('detail-progress').textContent=studentProgress(member);
 $('detail-sampled-at').textContent=progress?'Last update '+new Date(progress.at).toLocaleTimeString():'';
 $('detail-limit-usage').textContent=usageText(member);
 $('student-limit-form').hidden=Boolean(member.left);
}
async function management(){
 classroom=await api.management();
 $('management-status').textContent=(classroom.offline?'Offline - local cache':'Synced')+' / '+new Date(classroom.savedAt).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
 const groupLimit=$('group-prompt-limit');
 if(!groupLimit.dataset.edited)groupLimit.value=classroom.group?.promptLimit??'';
 const stuckField=$('stuck-minutes');
 if(!stuckField.dataset.edited)stuckField.value=classroom.classroom?.thresholds?.stuckMinutes??classroom.group?.stuckMinutes??'';
 const members=classroom.members.filter(m=>m.role==='student');
 for(const q of classroom.questions)if(!members.some(m=>m.memberId===q.memberId))members.push({memberId:q.memberId,name:q.name,device:q.device,left:true});
 members.sort((a,b)=>Number(b.guideProgress?.state==='blocked')-Number(a.guideProgress?.state==='blocked')||(b.guideProgress?.at??0)-(a.guideProgress?.at??0));
 $('management-members').replaceChildren(...members.map(member=>{
  const row=document.createElement('button');row.className='member-row';
  const avatar=document.createElement('span');avatar.className='avatar';avatar.textContent=initials(member.name);
  const info=document.createElement('span');info.className='member-info';
  const name=document.createElement('strong');name.textContent=member.name;
  const progress=document.createElement('small');progress.className='member-progress';
  progress.dataset.blocked=String(member.guideProgress?.state==='blocked');progress.textContent=studentProgress(member);
  info.append(name,progress);
  const count=document.createElement('span');count.className='question-count';count.textContent=usageText(member);
  const arrow=document.createElement('span');arrow.textContent='›';row.append(avatar,info,count,arrow);
  row.onclick=()=>renderMember(member);return row;
 }));
 if(!members.length)$('management-members').textContent='No students yet. Share the group code to get started.';
 if(page==='member-detail'&&selectedMember){
  const latest=members.find(member=>member.memberId===selectedMember.memberId);
  if(latest){selectedMember=latest;renderMemberProgress(latest);renderStudentInsights(latest.memberId);}
 }
 renderClassroom();if(page==='progress-map')renderProgressMap();if(page==='part-detail')renderPart();if(page==='step-detail')renderStep();
 const currentState=await api.state();
 $('session-summary').hidden=!currentState.lastExport;
 $('session-summary-text').textContent=currentState.uploaded+' actions / encrypted local archive';
}
$('stuck-minutes').oninput=()=>{$('stuck-minutes').dataset.edited='true';};
$('stuck-form').onsubmit=event=>{
 event.preventDefault();
 void act(async()=>{
  await api.settings({stuckMinutes:Number($('stuck-minutes').value)});
  delete $('stuck-minutes').dataset.edited;
  await management();
 });
};
$('group-prompt-limit').oninput=()=>{$('group-prompt-limit').dataset.edited='true';};
$('class-prompt-form').onsubmit=event=>{
 event.preventDefault();
 void act(async()=>{
  await api.settings({promptLimit:readLimit('group-prompt-limit')});
  delete $('group-prompt-limit').dataset.edited;
  await management();
 });
};
$('student-limit-form').onsubmit=event=>{
 event.preventDefault();
 if(!selectedMember)return;
 void act(async()=>{
  await api.setStudentLimit({memberId:selectedMember.memberId,promptLimit:readLimit('student-limit')});
  await management();
 });
};
$('member-back').onclick=()=>navigate('management');
$('manage-nav').onclick=()=>act(async()=>{navigate('management');await management();});$('recordings-nav').onclick=()=>act(showRecordings);$('settings-nav').onclick=()=>act(openSettings);$('manage-back').onclick=()=>navigate('home');$('refresh-management').onclick=()=>act(management);$('recordings-back').onclick=()=>navigate('home');$('recordings-open-folder').onclick=()=>act(()=>api.openRecordings());$('open-recordings').onclick=()=>act(()=>api.openRecordings());$('import-recording').onclick=()=>act(showRecordings);$('recordings-import').onclick=()=>act(async()=>{previewBack='recordings-page';await api.chooseImport();});
$('shortcuts-nav').onclick=()=>act(async()=>{navigate('shortcuts-page');const rows=await api.shortcuts();$('shortcut-list').replaceChildren(...rows.map(s=>{const row=document.createElement('div');row.className='shortcut-row';const label=document.createElement('span');label.textContent=s.label+(s.available===false?' (in use by another app)':'');const key=document.createElement('kbd');key.textContent=s.key;row.append(label,key);return row;}));});$('shortcuts-back').onclick=()=>navigate('home');
setInterval(()=>{if(['management','member-detail','progress-map','part-detail','step-detail'].includes(page)&&!document.hidden&&!busy)management().catch(()=>{});},10000);

api.onShortcuts(()=>$('shortcuts-nav').click());

api.onManagement(()=>{navigate('management');void management().catch(e=>$('error').textContent=e.message);});

api.onPanel(()=>{navigate('home');void refresh().catch(()=>{});});

let previewBack='home';
async function showImport(){
 const s=await api.state(),p=s.importPreview;
 if(!p)return;
 navigate('import-page');
 const locked=Boolean(p.locked),canShare=!locked&&s.session?.role==='assistant';
 $('archive-passphrase').value='';
 $('recording-password').hidden=!locked&&!canShare;
 $('unlock-recording').hidden=!locked;
 $('share-recording').hidden=!canShare;
 $('archive-password-note').textContent=locked?'Enter the passphrase provided by the sender.':'Use a passphrase of at least 12 characters. Give it to the recipient separately.';
 $('import-name').textContent=locked?'Encrypted recording':p.name;
 $('import-file').textContent=p.fileName;
 $('import-facts').textContent=locked?'':p.actions+' actions / '+p.apps.join(', ')+' / '+new Date(p.createdAt).toLocaleDateString('en-US');
 const ready=!locked&&s.session?.role==='assistant'&&!s.recordingId;
 $('confirm-import').hidden=locked;
 $('confirm-import').disabled=!ready;
 $('import-context').textContent=locked?'':ready?'Will be added to '+s.session.group.name+'. Original recording remains intact.':s.recordingId?'Stop the active recording before importing.':'Create a group as an assistant first, then reopen this file.';
 if(locked)$('archive-passphrase').focus();
}
$('unlock-recording').onclick=()=>act(async()=>{
 const passphrase=$('archive-passphrase').value;
 $('archive-passphrase').value='';
 await api.unlockRecording(passphrase);
});
$('share-recording').onclick=()=>act(async()=>{
 const passphrase=$('archive-passphrase').value;
 $('archive-passphrase').value='';
 const result=await api.shareRecording(passphrase);
 if(result.saved)$('archive-password-note').textContent='Encrypted copy saved.';
});
api.onImportPreview(()=>{void showImport();});$('confirm-import').onclick=()=>act(()=>api.confirmImport());$('import-back').onclick=()=>act(async()=>{await api.closeRecordingPreview();$('archive-passphrase').value='';if(previewBack==='recordings-page')await showRecordings();else navigate('home');});

async function showRecordings(){
 const rows=await api.recordings();navigate('recordings-page');const list=$('recordings-list');list.className='recording-list';list.replaceChildren();
 if(!rows.length){const empty=document.createElement('p');empty.className='empty-state';empty.textContent='No recordings yet. Record a demonstration and click Stop to save automatically, or import a file from another laptop.';list.append(empty);return;}
 for(const r of rows){
  const card=document.createElement('article');card.className='recording-card';
  const open=document.createElement('button');open.className='recording-open';open.setAttribute('aria-label','View details for '+r.name);
  const title=document.createElement('strong');title.textContent=r.name;
  const meta=document.createElement('div');meta.className='recording-meta';
  for(const text of [new Date(r.createdAt).toLocaleDateString('en-US'),r.actions+' actions',(r.sizeBytes/1024).toFixed(1)+' KB']){const item=document.createElement('span');item.textContent=text;meta.append(item);}
  const hint=document.createElement('span');hint.className='recording-hint';hint.textContent='View details';open.append(title,meta,hint);
  open.onclick=()=>act(async()=>{previewBack='recordings-page';await api.previewRecording(r.fileName);});
  const remove=document.createElement('button');remove.className='text-button danger';remove.textContent='Delete';remove.setAttribute('aria-label','Delete '+r.name);
  remove.onclick=()=>act(async()=>{if(confirm('Delete recording file '+r.name+' from this laptop? Recordings already uploaded to the class will not be deleted.')){await api.deleteRecording(r.fileName);await showRecordings();}});
  card.append(open,remove);list.append(card);
 }
}
let appearance;const cursorShapes={arrow:'M8 5 26 17 18 19 14 27Z',triangle:'M16 5 28 26 4 26Z',diamond:'M16 3 28 16 16 29 4 16Z'};
function drawCursor(){const el=$('preview-cursor');el.setAttribute('d',cursorShapes[appearance.shape]);el.setAttribute('fill',appearance.color);for(const b of $('cursor-shapes').children)b.setAttribute('aria-pressed',String(b.dataset.shape===appearance.shape));for(const b of $('cursor-colors').children)b.setAttribute('aria-pressed',String(b.dataset.color===appearance.color));}
async function changeCursor(values){appearance=await api.setCursor({...appearance,...values});drawCursor();}
async function openSettings(){appearance=await api.cursor();navigate('settings-page');$('island-enabled').checked=(await api.islandPref({})).enabled;$('cursor-shapes').replaceChildren(...Object.entries(cursorShapes).map(([name,d])=>{const b=document.createElement('button');b.dataset.shape=name;b.title={arrow:'Arrow',triangle:'Triangle',diamond:'Diamond'}[name];b.setAttribute('aria-label',b.title);b.innerHTML='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="'+d+'"/></svg><span>'+b.title+'</span>';b.onclick=()=>act(()=>changeCursor({shape:name}));return b;}));$('cursor-colors').replaceChildren(...[['#3380ff','Blue'],['#8056d9','Purple'],['#d95170','Rose'],['#d18422','Amber'],['#263348','Dark']].map(([color,name])=>{const b=document.createElement('button');b.dataset.color=color;b.title=name;b.setAttribute('aria-label',name);const swatch=document.createElement('span');swatch.className='color-swatch';swatch.dataset.color=color;swatch.setAttribute('aria-hidden','true');swatch.style.setProperty('--swatch-color',color);b.append(swatch);b.onclick=()=>act(()=>changeCursor({color}));return b;}));drawCursor();} $('settings-back').onclick=()=>navigate('home');$('island-enabled').onchange=()=>act(async()=>{$('island-enabled').checked=(await api.islandPref({enabled:$('island-enabled').checked})).enabled;});

$('settings-header').onclick=()=>act(openSettings);

$('check-update').onclick=()=>act(async()=>{
 const existing=current?.update;
 if(existing?.available&&existing?.downloadUrl){
  await api.installUpdate();
  return;
 }
 $('update-status').textContent='Checking for updates...';
 const result=await api.checkUpdate();
 state({...current,update:result});
 if(result?.available&&result?.downloadUrl&&!current?.recordingId){
  await api.installUpdate();
 }
});
$('open-update').onclick=()=>act(()=>api.openUpdate());

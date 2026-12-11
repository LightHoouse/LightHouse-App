// Assistant classroom dashboard. Long lessons are grouped into parts (sections
// of the tutorial) so a one-hour recording with hundreds of steps stays readable.
// Loaded after panel.js and shares its helpers ($, api, act, navigate, initials).
let mapFilter='all',selectedStep=null,selectedPart=null,stepBack='progress-map';
const statusLabel={done:'Done',caughtUp:'Caught up',onTrack:'On track',slow:'Slow',stuck:'Stuck',idle:'Not started'};
const reasonLabel={start:'Start of the recording',app:'Switched app',document:'Opened a different file or page',pause:'Pause in the recording',manual:'Started by you'};
const modeLabel={guide:'Pointed with the blue cursor',explain:'Explained in chat',clarify:'Asked the student to clarify',unanswered:'No answer saved'};
function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function duration(ms){if(ms===null||ms===undefined)return '-';const total=Math.round(ms/1000);const h=Math.floor(total/3600),m=Math.floor(total/60)%60,s=total%60;return h?`${h}h ${String(m).padStart(2,'0')}m`:m?`${m}m ${String(s).padStart(2,'0')}s`:`${s}s`;}
function clock(at){return new Date(at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});}
function view(){return classroom?.classroom||null;}
function studentView(memberId){return view()?.students.find(s=>s.memberId===memberId)||null;}
function pill(status){return el('span','status-pill '+status,statusLabel[status]||status);}
function card(title,subtitle){const box=el('section','dash-card');if(title){const head=el('div','dash-card-head');head.append(el('h3','',title));if(subtitle)head.append(el('small','muted',subtitle));box.append(head);}return box;}
function bar(parts,total){const wrap=el('div','stack-bar');for(const [kind,value] of parts){if(!value)continue;const piece=el('span','seg '+kind);piece.style.flexGrow=String(value);piece.title=`${statusLabel[kind]||kind}: ${value}`;wrap.append(piece);}if(!total)wrap.append(el('span','seg empty'));return wrap;}
function partAt(index){const v=view();if(!v)return null;return v.parts.find(p=>index>=p.start&&index<=p.end)||null;}
function partLabel(p){return `Part ${p.index+1} · ${p.name}`;}
/** "Part 3 · Login button · step 4 of 18" for a planned step index. */
function stepName(index,withLabel=true){
 const v=view(),step=v?.steps[index],p=partAt(index);
 if(!step)return '';
 const where=p?`Part ${p.index+1}, step ${index-p.start+1} of ${p.end-p.start+1}`:`Step ${index+1}`;
 return withLabel?`${where} · ${step.label}`:where;
}
function doneLabel(v){return v.recording?.live?'Caught up':'Done';}

function questionCard(q,showName){
 const box=el('button','q-card '+q.mode);box.type='button';
 const head=el('div','q-head');
 if(showName)head.append(el('strong','',q.name));
 head.append(el('time','',clock(q.at)));
 const ctx=el('div','q-context');
 ctx.append(el('span','chip step',q.askedOnStep!==null?'Asked on '+stepName(q.askedOnStep):'Asked before starting'));
 if(q.app)ctx.append(el('span','chip app','in '+q.app));
 const answer=el('p','q-answer',q.answer||'No answer was saved for this question.');answer.hidden=true;
 const moved=q.pointedToStep!==null&&q.pointedToStep!==q.askedOnStep?' → '+stepName(q.pointedToStep,false):'';
 box.append(head,el('p','q-text',q.text),ctx,el('small','q-outcome',modeLabel[q.mode]+moved+' · tap to see the answer'),answer);
 box.onclick=()=>{answer.hidden=!answer.hidden;box.classList.toggle('open',!answer.hidden);};
 return box;
}
function limitsCard(v){
 const l=v.limits,c=card('Question limits',l.askEnabled?(l.groupLimit===null?'no class limit':l.groupLimit+' per student'):'questions paused');
 const grid=el('div','kpi-grid three');
 for(const [label,value,sub,kind] of [['Questions asked',String(l.used),'by active students',''],['Reached limit',String(l.atLimit),'cannot ask more',l.atLimit?'alert':''],['Almost out',String(l.nearLimit),'25% or less left','']]){const box=el('div','kpi '+kind);box.append(el('small','',label),el('strong','',value),el('small','muted',sub));grid.append(box);}
 c.append(grid);
 const peak=Math.max(1,...l.top.map(s=>s.used));
 for(const s of l.top.filter(s=>s.used>0)){
  const row=el('button','hbar-row wide');row.type='button';row.onclick=()=>openStudent(s.memberId);
  const track=el('span','hbar-track');const full=s.limit!==null&&s.used>=s.limit;const fill=el('span','hbar-fill '+(full?'stuck':'question'));
  fill.style.width=(s.limit?Math.min(100,s.used/s.limit*100):s.used/peak*100)+'%';track.append(fill);
  row.append(el('span','hbar-label',s.name),track,el('span','hbar-value',s.limit===null?s.used+' used':s.used+'/'+s.limit));c.append(row);
 }
 if(!l.askEnabled)c.append(el('p','muted','Students cannot send questions right now. Turn on "Allow student questions" on the home page.'));
 return c;
}

/** Horizontal rows, one per part: where every student is right now. */
function partsCard(v,title='Students per part'){
 const c=card(title,`${v.parts.length} parts · ${v.recording.steps} steps`);
 const peak=Math.max(1,v.doneCount,...v.parts.map(p=>p.here));
 for(const p of v.parts){
  const row=el('button','part-row'+(v.bottleneck?.part===p.index?' hot':''));row.type='button';row.onclick=()=>openPart(p.index);
  const name=el('span','part-name');name.append(el('b','',String(p.index+1)),el('span','',p.name));if(p.live)name.append(el('span','live-tag','LIVE'));
  const track=el('span','part-track');const stack=el('span','part-stack');stack.style.width=(p.here/peak*100)+'%';
  for(const [kind,n] of [['stuck',p.stuck],['slow',p.slow],['onTrack',p.onTrack]]){if(!n)continue;const seg=el('span','seg '+kind);seg.style.flexGrow=String(n);seg.title=`${statusLabel[kind]}: ${n}`;stack.append(seg);}
  track.append(stack);
  const meta=el('span','part-meta');meta.append(el('strong','',p.here?String(p.here):'–'),el('small','muted',`${p.steps} steps`));
  row.append(name,track,meta);c.append(row);
 }
 const row=el('button','part-row done-row');row.type='button';row.onclick=()=>openProgressMap('done');
 const name=el('span','part-name');name.append(el('b','','✓'),el('span','',doneLabel(v)));
 const track=el('span','part-track');const stack=el('span','part-stack');stack.style.width=(v.doneCount/peak*100)+'%';const seg=el('span','seg done');seg.style.flexGrow='1';if(v.doneCount)stack.append(seg);track.append(stack);
 const meta=el('span','part-meta');meta.append(el('strong','',String(v.doneCount)));
 row.append(name,track,meta);c.append(row);
 c.append(el('small','muted chart-caption',`Bars show how many students are in each part right now. Parts are made automatically when the assistant switches app or file, or pauses for ${v.thresholds.partGapSeconds}s or more.`));
 return c;
}

function renderClassroom(){
 const v=view(),root=$('class-overview');
 if(!root)return;
 root.replaceChildren();
 if(!v||!v.recording){root.append(el('p','empty-state','Record a demonstration to see class progress here.'));return;}
 const s=v.summary,livePart=v.parts.at(-1);
 const rec=card();rec.classList.add('rec-card');
 const live=el('span','live-dot');live.hidden=!v.recording.live;
 rec.append(el('span','eyebrow',v.recording.live?'RECORDING · LIVE':'TUTORIAL'),el('strong','',v.recording.name),el('small','muted',`${v.parts.length} parts · ${v.recording.steps} steps · started ${clock(v.recording.createdAt)} · ${s.active} students`));
 if(v.recording.live&&livePart){
  const now=el('div','rec-now');now.append(el('small','muted','You are recording'),el('strong','',partLabel(livePart)));
  const split=el('button','secondary compact-action',v.recording.splitPending?'Starts at your next action':'Start new part');split.type='button';split.disabled=v.recording.splitPending;
  split.onclick=()=>act(async()=>{await api.newPart();await management();});
  now.append(split);rec.append(now);
 }
 rec.prepend(live);root.append(rec);

 const kpis=el('div','kpi-grid');
 const kpi=(label,value,sub,kind,onClick)=>{const box=el(onClick?'button':'div','kpi '+(kind||''));box.append(el('small','',label),el('strong','',value),el('small','muted',sub));if(onClick){box.type='button';box.onclick=onClick;}kpis.append(box);};
 kpi('Average progress',Math.round(s.averageProgress*100)+'%',v.recording.live?'of the steps recorded so far':`of ${v.recording.steps} steps`);
 kpi('Stuck',String(s.stuck),`no progress for ${v.thresholds.stuckMinutes}+ min`,s.stuck?'alert':'',()=>openProgressMap('stuck'));
 kpi(doneLabel(v),`${v.doneCount} / ${s.active}`,v.recording.live?'waiting for your next step':s.fastestDoneMs?'fastest '+duration(s.fastestDoneMs):'nobody finished yet','',()=>openProgressMap('done'));
 kpi('Questions',String(s.recentQuestions),'in the last 10 min');
 root.append(kpis);

 const status=card('Student status',`${s.active} active students`);
 const doneKind=v.recording.live?'caughtUp':'done';
 status.append(bar([[doneKind,v.doneCount],['onTrack',s.onTrack],['slow',s.slow],['stuck',s.stuck],['idle',s.idle]],s.active));
 const legend=el('div','legend-grid');
 for(const [kind,value] of [[doneKind,v.doneCount],['onTrack',s.onTrack],['slow',s.slow],['stuck',s.stuck]]){const row=el('span','legend-row');row.append(el('i','dot '+kind),el('span','',statusLabel[kind]),el('strong','',String(value)),el('small','muted',s.active?Math.round(value/s.active*100)+'%':'0%'));legend.append(row);}
 status.append(legend);root.append(status);

 const per=partsCard(v);
 if(v.bottleneck){
  const step=v.steps[v.bottleneck.index],p=v.parts[v.bottleneck.part];
  const note=el('button','bottleneck');note.type='button';
  note.append(el('span','eyebrow',`BOTTLENECK · PART ${p.index+1}`),el('strong','',p.name),el('span','',`${v.bottleneck.stuck} of ${v.bottleneck.onStep} students in this part are stuck. Hardest step: ${stepName(step.index,false).replace(/^Part \d+, /,'')}, ${step.label}.`),el('span','link','Open part'));
  note.onclick=()=>openPart(p.index);per.append(note);
 }
 root.append(per);

 const needs=v.students.filter(st=>!st.left&&st.status==='stuck');
 const help=card('Needs help now','longest without progress first');
 if(!needs.length)help.append(el('p','muted',`Nobody is stuck. A student is flagged after ${v.thresholds.stuckMinutes} min without progress, when the guide cannot find the button on their screen, or when they ask you to come.`));
 for(const st of needs.slice(0,8))help.append(studentRow(st));
 const mapLink=el('button','text-button','Progress map →');mapLink.type='button';mapLink.onclick=()=>openProgressMap('all');help.append(mapLink);
 root.append(help);

 const recent=card('Latest questions','what students asked and where they were');
 if(!v.questions.length)recent.append(el('p','muted','No questions yet.'));
 for(const q of v.questions.slice(0,5))recent.append(questionCard(q,true));
 root.append(recent,limitsCard(v));
 const trend=card('Last 20 minutes','stuck, finished and questions per 2 min');
 trend.append(timelineChart(v.timeline,doneLabel(v)));
 root.append(trend);

 const announce=el('form','announce-form');
 const input=el('input');input.id='announce-text';input.maxLength=500;input.placeholder='Send announcement to class';input.setAttribute('aria-label','Announcement');
 const send=el('button','secondary compact-action','Send');send.type='submit';
 announce.append(input,send);
 announce.onsubmit=event=>{event.preventDefault();const text=input.value.trim();if(!text)return;void act(async()=>{await api.announce({text});input.value='';$('management-status').textContent='Announcement sent to the class';});};
 root.append(announce);
}

function studentRow(st){
 const row=el('button','help-row');row.type='button';
 const info=el('span','member-info');
 const sub=[st.current>=0&&st.current<view().steps.length?stepName(st.current):'',st.ip&&('PC '+st.ip)].filter(Boolean).join(' · ');
 info.append(el('strong','',st.name),el('small','muted',sub));if(st.reasons?.length)info.append(el('small','why '+st.reasons[0].kind,st.reasons.map(r=>r.text).join(' · ')));
 const meter=el('span','help-meter');const fill=el('span','');fill.style.width=Math.min(100,(st.sinceMs||0)/(view().thresholds.stuckMs*2)*100)+'%';meter.append(fill);
 const right=el('span','help-right');right.append(el('span','help-time',duration(st.sinceMs)),meter);
 row.append(el('span','avatar',initials(st.name)),info,right);
 row.onclick=()=>openStudent(st.memberId);
 return row;
}

function timelineChart(points,doneText){
 const peak=Math.max(1,...points.map(p=>Math.max(p.stuck,p.done,p.questions)));
 const box=el('div','line-chart');
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 200 80');svg.setAttribute('preserveAspectRatio','none');
 const x=i=>i/(points.length-1)*200,y=v=>76-v/peak*70;
 points.forEach((p,i)=>{const rect=document.createElementNS(ns,'rect');const w=200/points.length*.55;rect.setAttribute('x',String(x(i)-w/2));rect.setAttribute('y',String(y(p.questions)));rect.setAttribute('width',String(w));rect.setAttribute('height',String(76-y(p.questions)));rect.setAttribute('class','q-bar');svg.append(rect);});
 for(const [key,cls] of [['stuck','stuck-line'],['done','done-line']]){const line=document.createElementNS(ns,'polyline');line.setAttribute('points',points.map((p,i)=>`${x(i)},${y(p[key])}`).join(' '));line.setAttribute('class',cls);svg.append(line);}
 box.append(svg);
 const axis=el('div','chart-axis');axis.append(el('span','',clock(points[0].at)),el('span','',clock(points[Math.floor(points.length/2)].at)),el('span','','now'));
 const legend=el('div','chart-legend');legend.append(el('span','key stuck','Stuck'),el('span','key done',doneText),el('span','key questions','Questions'));
 box.append(axis,legend);
 return box;
}

function openProgressMap(filter){mapFilter=filter||'all';navigate('progress-map');renderProgressMap();}
function renderProgressMap(){
 const v=view(),root=$('progress-map-body');if(!root)return;root.replaceChildren();
 if(!v||!v.recording){root.append(el('p','empty-state','No tutorial progress yet.'));return;}
 const active=v.students.filter(s=>!s.left),doneKey=v.recording.live?'caughtUp':'done';
 const counts={all:active.length,stuck:active.filter(s=>s.status==='stuck').length,slow:active.filter(s=>s.status==='slow').length,done:active.filter(s=>s.status==='done'||s.status==='caughtUp').length};
 const tabs=$('map-tabs');tabs.replaceChildren(...['all','stuck','slow','done'].map(key=>{const b=el('button','map-tab',`${key==='all'?'All':key==='done'?doneLabel(v):statusLabel[key]} ${counts[key]}`);b.type='button';b.setAttribute('aria-selected',String(mapFilter===key));b.onclick=()=>{mapFilter=key;renderProgressMap();};return b;}));

 const legendParts=card('Parts',`${v.parts.length} parts · tap one for its steps`);
 const list=el('div','part-legend');
 for(const p of v.parts){const b=el('button','part-chip'+(v.bottleneck?.part===p.index?' hot':''));b.type='button';b.onclick=()=>openPart(p.index);b.append(el('b','',String(p.index+1)),el('span','',p.name),el('small','',`${p.steps}`));if(p.live)b.append(el('span','live-tag','LIVE'));list.append(b);}
 legendParts.append(list);root.append(legendParts);

 const grid=card('Students × parts','each square is one part; the fill shows how much of it is done');
 const head=el('div','map-row map-head');head.append(el('span','map-name','Part'));
 const cells=el('span','map-cells');
 v.parts.forEach(p=>{const b=el('button','map-col'+(v.bottleneck?.part===p.index?' highlight':''));b.type='button';b.title=`${partLabel(p)} · ${p.steps} steps`;b.append(el('small','',String(p.index+1)));b.onclick=()=>openPart(p.index);cells.append(b);});
 head.append(cells,el('span','map-time','Time'));grid.append(head);
 const groups=[['stuck','Stuck'],['slow','Slow'],['onTrack','On track'],[doneKey,doneLabel(v)],['idle','Not started']];
 for(const [status,label] of groups){
  const filterKey=status==='caughtUp'?'done':status;
  if(mapFilter!=='all'&&mapFilter!==filterKey)continue;
  const members=active.filter(s=>s.status===status);if(!members.length)continue;
  grid.append(el('div','map-group '+status,`${label} · ${members.length}`));
  for(const st of members){
   const row=el('button','map-row');row.type='button';row.onclick=()=>openStudent(st.memberId);
   const cellsRow=el('span','map-cells');
   st.partCells.forEach((c,i)=>{const cell=el('i','pcell '+c.state);cell.title=`${partLabel(v.parts[i])}: ${Math.round(c.fraction*100)}% done`;const fill=el('b');fill.style.width=Math.round(c.fraction*100)+'%';cell.append(fill);cellsRow.append(cell);});
   const time=st.status==='done'||st.status==='caughtUp'?duration(st.stepTimes.reduce((a,b)=>a+(b||0),0)):duration(st.sinceMs);
   row.append(el('span','map-name',st.name),cellsRow,el('span','map-time '+status,time));
   grid.append(row);
  }
 }
 const foot=el('div','map-row map-foot');foot.append(el('span','map-name','Students here'));const footCells=el('span','map-cells');v.parts.forEach(p=>footCells.append(el('small','map-count',String(p.here))));foot.append(footCells,el('span','map-time',`${counts.done} ${doneLabel(v).toLowerCase()}`));grid.append(foot);
 root.append(grid);
 const legend=card('Legend');const keys=el('div','legend-grid');
 for(const [cls,text] of [['done','Part complete'],['todo','Not started'],['onTrack','In this part, on track'],['slow',`Slow (${duration(v.thresholds.slowMs)}+ on one step)`],['stuck',`Stuck (${duration(v.thresholds.stuckMs)}+ on one step)`]]){const row=el('span','legend-row');const cell=el('i','pcell '+cls);const fill=el('b');fill.style.width=cls==='done'?'100%':cls==='todo'?'0%':'50%';cell.append(fill);row.append(cell,el('span','',text));keys.append(row);}
 legend.append(keys);root.append(legend);
}

function openPart(index){selectedPart=index;navigate('part-detail');renderPart();}
function renderPart(){
 const v=view(),root=$('part-detail-body');if(!root||!v||selectedPart===null)return;const p=v.parts[selectedPart];if(!p)return;root.replaceChildren();
 $('part-eyebrow').textContent=`PART ${p.index+1} OF ${v.parts.length}${p.live?' · LIVE':''}`;$('part-title').textContent=p.name;
 const info=card();
 info.append(el('span','eyebrow','ABOUT THIS PART'),el('p','',`${p.steps} steps in ${p.app||'the recorded app'}. ${reasonLabel[p.reason]||''}${p.custom?'':' · named automatically'}.`));
 const rename=el('form','announce-form');const input=el('input');input.value=p.custom?p.name:'';input.placeholder=p.autoName;input.maxLength=80;input.setAttribute('aria-label','Part name');
 const save=el('button','secondary compact-action','Rename');save.type='submit';rename.append(input,save);
 rename.onsubmit=event=>{event.preventDefault();void act(async()=>{await api.partAction({recordingId:v.recording.recordingId,action:'rename',stepId:p.startStepId,name:input.value.trim()});await management();renderPart();});};
 info.append(rename);
 const tools=el('div','part-tools');
 if(p.index>0){const merge=el('button','text-button','Merge into previous part');merge.type='button';merge.onclick=()=>act(async()=>{await api.partAction({recordingId:v.recording.recordingId,action:'merge',stepId:p.startStepId});await management();openPart(p.index-1);});tools.append(merge);}
 const nav=el('div','step-nav');if(p.index>0){const prev=el('button','text-button','← Part '+p.index);prev.type='button';prev.onclick=()=>openPart(p.index-1);nav.append(prev);}if(p.index<v.parts.length-1){const next=el('button','text-button','Part '+(p.index+2)+' →');next.type='button';next.onclick=()=>openPart(p.index+1);nav.append(next);}
 info.append(tools,nav);root.append(info);

 const kpis=el('div','kpi-grid three');
 for(const [label,value,sub,kind] of [['Students here',String(p.here),`${p.stuck} stuck · ${p.slow} slow`,p.stuck?'alert':''],['Typical time',duration(p.medianMs),'sum of step medians',''],['Questions',String(p.questions),'asked in this part','']]){const box=el('div','kpi '+kind);box.append(el('small','',label),el('strong','',value),el('small','muted',sub));kpis.append(box);}
 root.append(kpis);

 const stepsCard=card('Steps in this part','students on each step now · typical time per step');
 const inside=v.steps.slice(p.start,p.end+1),peak=Math.max(1,...inside.map(s=>s.onStep)),medPeak=Math.max(1,...inside.map(s=>s.medianMs||0));
 for(const step of inside){
  const row=el('div','pstep'+(v.bottleneck?.index===step.index?' hot':''));
  const open=el('button','pstep-main');open.type='button';open.onclick=()=>openStep(step.index,'part-detail');
  open.append(el('b','',String(step.index-p.start+1)),el('span','pstep-label',step.label));
  const here=el('span','pstep-here');const stack=el('span','part-stack');stack.style.width=(step.onStep/peak*100)+'%';for(const [kind,n] of [['stuck',step.stuck],['slow',step.slow],['onTrack',step.onStep-step.stuck-step.slow]]){if(n<=0)continue;const seg=el('span','seg '+kind);seg.style.flexGrow=String(n);stack.append(seg);}here.append(stack);
  const med=el('span','pstep-med');const t=el('span','hbar-track');const f=el('span','hbar-fill');f.style.width=((step.medianMs||0)/medPeak*100)+'%';t.append(f);med.append(t,el('small','',duration(step.medianMs)));
  open.append(here,el('strong','pstep-count',step.onStep?String(step.onStep):''),med);
  row.append(open);
  const split=el('button','pstep-split','Split here');split.type='button';split.title='Start a new part at this step';
  if(step.index>p.start)split.onclick=()=>act(async()=>{await api.partAction({recordingId:v.recording.recordingId,action:'split',stepId:step.stepId});await management();renderPart();});
  else{split.disabled=true;split.classList.add('placeholder');split.setAttribute('aria-hidden','true');split.tabIndex=-1;}
  row.append(split);
  stepsCard.append(row);
 }
 root.append(stepsCard);

 const here=v.students.filter(s=>!s.left&&s.part===p.index&&!['done','caughtUp','idle'].includes(s.status));
 const list=card('Students in this part',`${here.length} students, longest first`);
 if(!here.length)list.append(el('p','muted','No students in this part right now.'));
 for(const st of here)list.append(studentRow(st));
 root.append(list);
 const qs=v.questions.filter(q=>q.askedOnStep!==null&&q.askedOnStep>=p.start&&q.askedOnStep<=p.end);
 const qcard=card('Questions in this part',`${qs.length} questions`);
 if(!qs.length)qcard.append(el('p','muted','No questions in this part yet.'));
 for(const q of qs.slice(0,8))qcard.append(questionCard(q,true));
 root.append(qcard);
}

function openStep(index,back='progress-map'){selectedStep=index;stepBack=back;navigate('step-detail');renderStep();}
function renderStep(){
 const v=view(),root=$('step-detail-body');if(!root||!v||selectedStep===null)return;const step=v.steps[selectedStep];if(!step)return;root.replaceChildren();
 const p=partAt(step.index);
 $('step-eyebrow').textContent=p?`PART ${p.index+1} · ${p.name.toUpperCase()} · STEP ${step.index-p.start+1} OF ${p.end-p.start+1}`:`STEP ${step.index+1}`;$('step-title').textContent=step.label;
 const rec=card();rec.append(el('span','eyebrow','RECORDED ACTION'),el('p','',step.instruction),el('small','muted',step.app?'In '+step.app:''));
 if(p){const strip=el('div','step-strip');for(let i=p.start;i<=p.end;i++)strip.append(el('i','cell '+(i<step.index?'done':i===step.index?'stuck':'todo')));rec.append(strip);}
 const nav=el('div','step-nav');
 if(step.index>0){const prev=el('button','text-button','← Previous step');prev.type='button';prev.onclick=()=>openStep(step.index-1,stepBack);nav.append(prev);}
 if(p){const part=el('button','text-button','All steps in Part '+(p.index+1));part.type='button';part.onclick=()=>openPart(p.index);nav.append(part);}
 if(step.index<v.steps.length-1){const next=el('button','text-button','Next step →');next.type='button';next.onclick=()=>openStep(step.index+1,stepBack);nav.append(next);}
 rec.append(nav);root.append(rec);

 const kpis=el('div','kpi-grid three');
 const slower=step.medianMs&&v.summary.usualStepMs?step.medianMs/v.summary.usualStepMs:null;
 for(const [label,value,sub,kind] of [['On this step',String(step.onStep),`${step.stuck} stuck`,''],['Median time',duration(step.medianMs),slower?`${slower.toFixed(1)}x the usual step`:'not enough data yet',slower&&slower>1.5?'alert':''],['Questions',String(step.questions),'from students','']]){const box=el('div','kpi '+kind);box.append(el('small','',label),el('strong','',value),el('small','muted',sub));kpis.append(box);}
 root.append(kpis);

 const hist=card('Time spent on this step','minutes; students who moved on vs still here');
 const chart=el('div','column-chart');const peak=Math.max(1,...step.timeBuckets.map(b=>b.movedOn+b.onTrack+b.slow+b.stuck));
 for(const b of step.timeBuckets){const col=el('div','col');const total=b.movedOn+b.onTrack+b.slow+b.stuck;col.append(el('span','col-value',total?String(total):''));const stack=el('span','col-stack');stack.style.height=(total/peak*100)+'%';for(const [kind,n] of [['stuck',b.stuck],['slow',b.slow],['onTrack',b.onTrack],['moved',b.movedOn]]){if(!n)continue;const seg=el('span','seg '+kind);seg.style.flexGrow=String(n);stack.append(seg);}col.append(stack,el('span','col-label',b.label+' min'));chart.append(col);}
 hist.append(chart);
 const legend=el('div','chart-legend');legend.append(el('span','key moved','Moved on'),el('span','key onTrack','Here, on track'),el('span','key slow','Slow'),el('span','key stuck','Stuck'));hist.append(legend);root.append(hist);

 if(p){
  const med=card(`Median time per step in Part ${p.index+1}`,'highlighted = this step');
  const inside=v.steps.slice(p.start,p.end+1),medPeak=Math.max(1,...inside.map(s=>s.medianMs||0));
  for(const s of inside){const row=el('button','hbar-row wide'+(s.index===step.index?' active':''));row.type='button';row.onclick=()=>openStep(s.index,stepBack);const track=el('span','hbar-track');const fill=el('span','hbar-fill'+(s.index===step.index?' stuck':''));fill.style.width=((s.medianMs||0)/medPeak*100)+'%';track.append(fill);row.append(el('span','hbar-label',`${s.index-p.start+1}. ${s.label}`),track,el('span','hbar-value',duration(s.medianMs)));med.append(row);}
  root.append(med);
 }

 const qs=card('Questions on this step',`${step.questions} questions`);
 if(!step.topQuestions.length)qs.append(el('p','muted','No questions on this step yet.'));
 const qPeak=Math.max(1,...step.topQuestions.map(q=>q.count));
 for(const q of step.topQuestions){const row=el('div','q-row');const track=el('span','hbar-track');const fill=el('span','hbar-fill question');fill.style.width=(q.count/qPeak*100)+'%';track.append(fill);const top=el('div','q-top');top.append(el('span','',`"${q.text.replace(/^["'\u201c]+|["'\u201d]+$/g,'')}"`),el('strong','',q.count+'x'));row.append(top,track);qs.append(row);}
 const stepQuestions=v.questions.filter(q=>q.askedOnStep===step.index||(q.askedOnStep===null&&q.pointedToStep===step.index));
 for(const q of stepQuestions.slice(0,6))qs.append(questionCard(q,true));
 root.append(qs);

 const here=v.students.filter(s=>!s.left&&s.current===step.index&&!['done','caughtUp','idle'].includes(s.status));
 const list=card('Students on this step',`${here.length} students, longest first`);
 if(!here.length)list.append(el('p','muted','No students on this step right now.'));
 for(const st of here){const row=el('button','help-row');row.type='button';row.onclick=()=>openStudent(st.memberId);const info=el('span','member-info');info.append(el('strong','',st.name),el('small','muted',st.ip?'PC '+st.ip:''));row.append(el('span','avatar',initials(st.name)),info,pill(st.status),el('span','help-time',duration(st.sinceMs)));list.append(row);}
 root.append(list);

 const push=el('button','primary wide',`Show guide to ${here.length} students ↗`);push.type='button';push.disabled=!here.length;
 push.onclick=()=>act(async()=>{const result=await api.pushGuide({memberIds:here.map(s=>s.memberId),stepId:step.stepId});$('management-status').textContent=`Guide sent to ${result.sent} students`;});
 const explained=el('button','secondary wide',step.explainedAt?`Explained to class at ${clock(step.explainedAt)}`:'Mark as explained to class →');explained.type='button';
 explained.onclick=()=>act(async()=>{await api.stepExplained({stepId:step.stepId});await management();renderStep();});
 root.append(push,explained,el('p','muted privacy-note','The guide sends a blue cursor to this step on every selected student\'s screen. They still do the clicking.'));
}

function openStudent(memberId){
 const member=classroom.members.find(m=>m.memberId===memberId)||{memberId,name:studentView(memberId)?.name||'Student',left:true};
 renderMember(member);
}
function renderStudentInsights(memberId){
 const v=view(),st=studentView(memberId),root=$('student-insights');if(!root)return;root.replaceChildren();
 if(!v||!st||!v.recording)return;
 if(st.status==='stuck'||st.status==='slow'){
  const banner=el('div','stuck-banner '+st.status);
  const step=v.steps[st.current];
  banner.append(el('span','eyebrow',st.status==='stuck'?'NEEDS HELP':'SLOWER THAN USUAL'),el('strong','',duration(st.sinceMs)+' on '+stepName(st.current,false)),el('p','',step?`${step.label}. ${step.instruction}`:''));
  if(st.reasons.length){const list=el('ul','why-list');list.append(el('li','why-title','Why Lighthouse flagged this'));for(const r of st.reasons)list.append(el('li','why '+r.kind,r.text));banner.append(list);}
  root.append(banner);
 }else if(st.status==='caughtUp'){
  const banner=el('div','stuck-banner ok');banner.append(el('span','eyebrow','CAUGHT UP'),el('strong','','Finished every step you recorded so far'),el('p','','They are waiting for your next step. This does not count as stuck.'));root.append(banner);
 }
 const p=st.part>=0?v.parts[st.part]:null;
 const prog=card('Progress by part',Math.round(st.progress*100)+'% of steps');
 const strip=el('div','part-strip');
 st.partCells.forEach((c,i)=>{const cell=el('i','pcell '+c.state);cell.title=`${partLabel(v.parts[i])}: ${Math.round(c.fraction*100)}% done`;const fill=el('b');fill.style.width=Math.round(c.fraction*100)+'%';cell.append(fill);strip.append(cell);});
 prog.append(strip,el('small','muted',p&&st.status!=='caughtUp'&&st.status!=='done'?`Now in ${partLabel(p)}, step ${st.stepInPart+1} of ${p.steps} · class average ${Math.round(v.summary.averageProgress*100)}%`:`${st.completed} of ${v.steps.length} steps done · class average ${Math.round(v.summary.averageProgress*100)}%`));
 root.append(prog);

 const times=card('Time per part vs class','bar = this student, tick = typical time for the class');
 const peak=Math.max(1,...st.partTimes.map(t=>t||0),...v.parts.map(p=>p.medianMs||0));
 v.parts.forEach((part,i)=>{
  const value=st.partTimes[i];if(value===null&&i>st.part)return;
  const row=el('div','vs-row');const label=el('div','vs-label');label.append(el('strong','','Part '+(i+1)),el('small','muted',part.name));
  const track=el('span','hbar-track');const kind=i===st.part&&!['done','caughtUp'].includes(st.status)?st.status:value!==null&&part.medianMs&&value>part.medianMs*1.5?'slow':'onTrack';
  const fill=el('span','hbar-fill '+kind);fill.style.width=((value||0)/peak*100)+'%';track.append(fill);
  if(part.medianMs){const tick=el('span','hbar-tick');tick.style.left=(part.medianMs/peak*100)+'%';track.append(tick);}
  row.append(label,track,el('span','hbar-value',duration(value)));times.append(row);
 });
 root.append(times);

 const left=st.promptLimit===null?'no limit':Math.max(0,st.promptLimit-st.promptsUsed)+' of '+st.promptLimit+' left';
 const asked=card('Questions',st.questions+' asked · '+left);
 if(!st.recentQuestions.length)asked.append(el('p','muted','No questions from this student yet.'));
 for(const q of st.recentQuestions)asked.append(questionCard(q,false));
 root.append(asked);
 const history=card('Activity history','newest first');
 const list=el('ol','timeline');
 for(const item of st.history.filter(item=>item.kind!=='entered').concat(st.history.filter(item=>item.kind==='entered').slice(0,6)).sort((a,b)=>b.at-a.at)){const li=el('li','tl-item '+item.kind);li.append(el('time','',clock(item.at)),el('strong','',item.title.replace(/Step (\d+)/,(m,n)=>stepName(Number(n)-1,false))));if(item.detail)li.append(el('small','muted',item.detail));list.append(li);}
 if(!st.history.length)list.append(el('li','muted','No activity yet.'));
 history.append(list);root.append(history);

 const actions=el('div','student-actions');
 const step=v.steps[Math.min(Math.max(st.current,0),v.steps.length-1)];
 const send=el('button','primary wide',`Send the guide for ${stepName(step.index,false)} to ${st.name.split(' ')[0]} ↗`);send.type='button';send.disabled=st.left||['done','caughtUp'].includes(st.status);
 send.onclick=()=>act(async()=>{await api.pushGuide({memberIds:[st.memberId],stepId:step.stepId});$('detail-sampled-at').textContent='Guide sent';});
 const coming=el('button','secondary wide',st.comingAt?`On the way since ${clock(st.comingAt)}`:`I'll go to their desk${st.ip?' (PC '+st.ip+')':''} →`);coming.type='button';coming.disabled=st.left;
 coming.onclick=()=>act(async()=>{await api.studentComing({memberId:st.memberId});await management();});
 const helped=el('button','text-button','Mark as helped');helped.type='button';
 helped.onclick=()=>act(async()=>{await api.studentHelped({memberId:st.memberId});await management();});
 actions.append(send,coming,helped);root.append(actions);
}

$('open-progress-map').onclick=()=>openProgressMap('all');
$('progress-map-back').onclick=()=>navigate('management');
$('part-back').onclick=()=>navigate('progress-map');
$('step-back').onclick=()=>{if(stepBack==='part-detail'&&selectedPart!==null){navigate('part-detail');renderPart();}else navigate(stepBack);};
api.onProgressMap(()=>act(async()=>{await management();openProgressMap('all');}));
api.onOpenStudent(memberId=>act(async()=>{await management();openStudent(memberId);}));

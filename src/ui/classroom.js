// Assistant classroom dashboard: class status, progress map, step detail and
// the extended student detail. Loaded after panel.js and shares its helpers.
let mapFilter='all',selectedStep=null;
const statusLabel={done:'Done',onTrack:'On track',slow:'Slow',stuck:'Stuck',idle:'Not started'};
const blockerLabel={app:'App not open',page:'Wrong page',target:'Target not found',lost:'Target changed'};
function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function duration(ms){if(ms===null||ms===undefined)return '-';const total=Math.round(ms/1000);const m=Math.floor(total/60),s=total%60;return m?`${m}m ${String(s).padStart(2,'0')}s`:`${s}s`;}
function clock(at){return new Date(at).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});}
function view(){return classroom?.classroom||null;}
function studentView(memberId){return view()?.students.find(s=>s.memberId===memberId)||null;}
function pill(status){return el('span','status-pill '+status,statusLabel[status]||status);}
function card(title,subtitle){const box=el('section','dash-card');if(title){const head=el('div','dash-card-head');head.append(el('h3','',title));if(subtitle)head.append(el('small','muted',subtitle));box.append(head);}return box;}
function bar(parts,total){const wrap=el('div','stack-bar');for(const [kind,value] of parts){if(!value)continue;const piece=el('span','seg '+kind);piece.style.flexGrow=String(value);piece.title=`${statusLabel[kind]||kind}: ${value}`;wrap.append(piece);}if(!total)wrap.append(el('span','seg empty'));return wrap;}

const modeLabel={guide:'Pointed with the blue cursor',explain:'Explained in chat',clarify:'Asked the student to clarify',unanswered:'No answer saved'};
function stepName(index){const step=view()?.steps[index];return step?`Step ${index+1} · ${step.label}`:'';}
function questionCard(q,showName){
 const box=el('button','q-card '+q.mode);box.type='button';
 const head=el('div','q-head');
 if(showName)head.append(el('strong','',q.name));
 head.append(el('time','',clock(q.at)));
 const ctx=el('div','q-context');
 ctx.append(el('span','chip step',q.askedOnStep!==null?'Asked on '+stepName(q.askedOnStep):'Asked before starting a step'));
 if(q.app)ctx.append(el('span','chip app','in '+q.app));
 const answer=el('p','q-answer',q.answer||'No answer was saved for this question.');answer.hidden=true;
 const moved=q.pointedToStep!==null&&q.pointedToStep!==q.askedOnStep?' → '+stepName(q.pointedToStep):'';
 const outcome=el('small','q-outcome',modeLabel[q.mode]+moved+' · tap to see the answer');
 box.append(head,el('p','q-text',q.text),ctx,outcome,answer);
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
function renderClassroom(){
 const v=view(),root=$('class-overview');
 if(!root)return;
 root.replaceChildren();
 if(!v||!v.recording){root.append(el('p','empty-state','Record a demonstration to see class progress here.'));return;}
 const s=v.summary;
 const rec=card();rec.classList.add('rec-card');
 const live=el('span','live-dot');live.hidden=!v.recording.live;
 rec.append(el('span','eyebrow',v.recording.live?'ACTIVE RECORDING · LIVE':'TUTORIAL'),el('strong','',v.recording.name),el('small','muted',`${v.recording.steps} steps · started ${clock(v.recording.createdAt)} · ${s.active} students active`));
 rec.prepend(live);root.append(rec);

 const kpis=el('div','kpi-grid');
 const kpi=(label,value,sub,kind,onClick)=>{const box=el(onClick?'button':'div','kpi '+(kind||''));box.append(el('small','',label),el('strong','',value),el('small','muted',sub));if(onClick){box.type='button';box.onclick=onClick;}kpis.append(box);};
 kpi('Average progress',Math.round(s.averageProgress*100)+'%',`about step ${Math.max(1,Math.round(s.averageProgress*v.recording.steps))} of ${v.recording.steps}`);
 kpi('Stuck',String(s.stuck),`over ${v.thresholds.stuckMinutes} min on one step`,s.stuck?'alert':'',()=>openProgressMap('stuck'));
 kpi('Done',`${s.done} / ${s.active}`,s.fastestDoneMs?'fastest '+duration(s.fastestDoneMs):'nobody finished yet','',()=>openProgressMap('done'));
 kpi('Questions',String(s.recentQuestions),'in the last 10 min');
 root.append(kpis);

 const status=card('Student status',`${s.active} active students`);
 status.append(bar([['done',s.done],['onTrack',s.onTrack],['slow',s.slow],['stuck',s.stuck]],s.active));
 const legend=el('div','legend-grid');
 for(const [kind,value] of [['done',s.done],['onTrack',s.onTrack],['slow',s.slow],['stuck',s.stuck]]){const row=el('span','legend-row');row.append(el('i','dot '+kind),el('span','',statusLabel[kind]),el('strong','',String(value)),el('small','muted',s.active?Math.round(value/s.active*100)+'%':'0%'));legend.append(row);}
 status.append(legend);root.append(status);

 const per=card('Students per step','where each student is now, by status');
 const chart=el('div','column-chart');
 const peak=Math.max(1,v.doneCount,...v.perStep.map(p=>p.onTrack+p.slow+p.stuck));
 const column=(label,parts,index,highlight,name)=>{
  const col=el('button','col'+(highlight?' highlight':''));col.type='button';
  const totalHere=parts.reduce((sum,[,n])=>sum+n,0);
  col.append(el('span','col-value',String(totalHere)));
  const stack=el('span','col-stack');stack.style.height=(totalHere/peak*100)+'%';
  for(const [kind,n] of parts){if(!n)continue;const seg=el('span','seg '+kind);seg.style.flexGrow=String(n);stack.append(seg);}
  col.append(stack,el('span','col-label',label));
  col.title=(name?label+': '+name:label)+' · '+totalHere+' students';col.onclick=index===null?()=>openProgressMap('done'):()=>openStep(index);
  chart.append(col);
 };
 v.perStep.forEach(p=>column('Step '+(p.index+1),[['stuck',p.stuck],['slow',p.slow],['onTrack',p.onTrack]],p.index,v.bottleneck?.index===p.index,v.steps[p.index]?.label));
 column('Done',[['done',v.doneCount]],null,false);
 per.append(chart,el('small','muted chart-caption','Each bar is one step of the recorded tutorial, in order. Hover a bar to see the step, click it for details.'));
 if(v.bottleneck){
  const step=v.steps[v.bottleneck.index];
  const note=el('button','bottleneck');note.type='button';
  note.append(el('span','eyebrow',`BOTTLENECK · STEP ${step.index+1}`),el('span','',`${step.label}. ${v.bottleneck.onStep} students here, ${v.bottleneck.stuck} stuck.${v.bottleneck.medianMs?` Median ${duration(v.bottleneck.medianMs)}`:''}${v.bottleneck.usualMs?`, usually ${duration(v.bottleneck.usualMs)}.`:''}`),el('span','link','Open'));
  note.onclick=()=>openStep(step.index);per.append(note);
 }
 root.append(per);

 const needs=v.students.filter(st=>!st.left&&st.status==='stuck');
 const help=card('Needs help now','sorted by longest stuck');
 if(!needs.length)help.append(el('p','muted','Nobody is stuck right now.'));
 for(const st of needs.slice(0,8))help.append(studentRow(st));
 const mapLink=el('button','text-button','Progress map →');mapLink.type='button';mapLink.onclick=()=>openProgressMap('all');help.append(mapLink);
 root.append(help);

 const recent=card('Latest questions','what students asked and where they were');
 if(!v.questions.length)recent.append(el('p','muted','No questions yet.'));
 for(const q of v.questions.slice(0,5))recent.append(questionCard(q,true));
 root.append(recent,limitsCard(v));
 const trend=card('Last 20 minutes','stuck, done (cumulative) and questions per 2 min');
 trend.append(timelineChart(v.timeline));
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
 const avatar=el('span','avatar',initials(st.name));
 const info=el('span','member-info');
 const sub=[st.current>=0&&st.current<view().steps.length?stepName(st.current):'',st.ip&&('PC '+st.ip)].filter(Boolean).join(' · ');
 info.append(el('strong','',st.name),el('small','muted',sub));if(st.reasons?.length)info.append(el('small','why '+st.reasons[0].kind,st.reasons.map(r=>r.text).join(' · ')));
 const time=el('span','help-time',duration(st.sinceMs));
 const meter=el('span','help-meter');const fill=el('span','');fill.style.width=Math.min(100,(st.sinceMs||0)/(view().thresholds.stuckMs*2)*100)+'%';meter.append(fill);
 const right=el('span','help-right');right.append(time,meter);
 row.append(avatar,info,right);
 row.onclick=()=>openStudent(st.memberId);
 return row;
}

function timelineChart(points){
 const peak=Math.max(1,...points.map(p=>Math.max(p.stuck,p.done,p.questions)));
 const box=el('div','line-chart');
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 200 80');svg.setAttribute('preserveAspectRatio','none');
 const x=i=>i/(points.length-1)*200,y=v=>76-v/peak*70;
 points.forEach((p,i)=>{const rect=document.createElementNS(ns,'rect');const w=200/points.length*.55;rect.setAttribute('x',String(x(i)-w/2));rect.setAttribute('y',String(y(p.questions)));rect.setAttribute('width',String(w));rect.setAttribute('height',String(76-y(p.questions)));rect.setAttribute('class','q-bar');svg.append(rect);});
 for(const [key,cls] of [['stuck','stuck-line'],['done','done-line']]){const line=document.createElementNS(ns,'polyline');line.setAttribute('points',points.map((p,i)=>`${x(i)},${y(p[key])}`).join(' '));line.setAttribute('class',cls);svg.append(line);}
 box.append(svg);
 const axis=el('div','chart-axis');axis.append(el('span','',clock(points[0].at)),el('span','',clock(points[Math.floor(points.length/2)].at)),el('span','','now'));
 const legend=el('div','chart-legend');legend.append(el('span','key stuck','Stuck'),el('span','key done','Done'),el('span','key questions','Questions'));
 box.append(axis,legend);
 return box;
}

function openProgressMap(filter){mapFilter=filter||'all';navigate('progress-map');renderProgressMap();}
function renderProgressMap(){
 const v=view(),root=$('progress-map-body');if(!root)return;root.replaceChildren();
 if(!v||!v.recording){root.append(el('p','empty-state','No tutorial progress yet.'));return;}
 const active=v.students.filter(s=>!s.left);
 const counts={all:active.length,stuck:active.filter(s=>s.status==='stuck').length,slow:active.filter(s=>s.status==='slow').length,done:active.filter(s=>s.status==='done').length};
 const tabs=$('map-tabs');tabs.replaceChildren(...['all','stuck','slow','done'].map(key=>{const b=el('button','map-tab',`${key==='all'?'All':statusLabel[key]} ${counts[key]}`);b.type='button';b.setAttribute('aria-selected',String(mapFilter===key));b.onclick=()=>{mapFilter=key;renderProgressMap();};return b;}));
 const grid=card('Students × steps','each row is a student; tap a step header for details');
 const head=el('div','map-row map-head');head.append(el('span','map-name','Average time'));
 const medians=v.steps.map(s=>s.medianMs||0),peak=Math.max(1,...medians);
 const cells=el('span','map-cells');
 v.steps.forEach((step,i)=>{const b=el('button','map-col'+(v.bottleneck?.index===i?' highlight':''));b.type='button';b.title=`Step ${i+1}: ${step.label} (median ${duration(step.medianMs)})`;const h=el('span','map-col-bar');h.style.height=Math.max(8,medians[i]/peak*100)+'%';b.append(h,el('small','','Step '+(i+1)));b.onclick=()=>openStep(i);cells.append(b);});
 head.append(cells,el('span','map-time','Time'));grid.append(head);
 const groups=[['stuck','Stuck'],['slow','Slow'],['onTrack','On track'],['done','Done'],['idle','Not started']];
 for(const [status,label] of groups){
  if(mapFilter!=='all'&&mapFilter!==status)continue;
  const members=active.filter(s=>s.status===status);if(!members.length)continue;
  grid.append(el('div','map-group '+status,`${label} · ${members.length}`));
  for(const st of members){
   const row=el('button','map-row');row.type='button';row.onclick=()=>openStudent(st.memberId);
   const cellsRow=el('span','map-cells');for(const c of st.cells)cellsRow.append(el('i','cell '+c));
   row.append(el('span','map-name',st.name),cellsRow,el('span','map-time '+status,status==='done'?duration(st.stepTimes.reduce((a,b)=>a+(b||0),0)):duration(st.sinceMs)));
   grid.append(row);
  }
 }
 const foot=el('div','map-row map-foot');foot.append(el('span','map-name','On this step'));const footCells=el('span','map-cells');v.steps.forEach(step=>footCells.append(el('small','map-count',String(step.onStep))));foot.append(footCells,el('span','map-time',`${counts.done} done`));grid.append(foot);
 root.append(grid);
 const legend=card('Legend');const keys=el('div','legend-grid');for(const [cls,text] of [['done','Complete'],['todo','Not yet'],['onTrack','Now: on track'],['slow',`Slow (${duration(v.thresholds.slowMs)} - ${duration(v.thresholds.stuckMs)})`],['stuck',`Stuck (over ${duration(v.thresholds.stuckMs)})`]]){const row=el('span','legend-row');row.append(el('i','cell '+cls),el('span','',text));keys.append(row);}legend.append(keys);root.append(legend);
}

function openStep(index){selectedStep=index;navigate('step-detail');renderStep();}
function renderStep(){
 const v=view(),root=$('step-detail-body');if(!root||!v||selectedStep===null)return;const step=v.steps[selectedStep];if(!step)return;root.replaceChildren();
 $('step-eyebrow').textContent=`STEP ${step.index+1} OF ${v.steps.length}`;$('step-title').textContent=step.label;
 const rec=card();rec.append(el('span','eyebrow','RECORDED ACTION'),el('p','',step.instruction),el('small','muted',step.app?'In '+step.app:''));
 const strip=el('div','step-strip');v.steps.forEach((_,i)=>strip.append(el('i','cell '+(i<step.index?'done':i===step.index?'stuck':'todo'))));rec.append(strip);
 const nav=el('div','step-nav');if(step.index>0){const prev=el('button','text-button','← Step '+step.index);prev.type='button';prev.onclick=()=>openStep(step.index-1);nav.append(prev);}if(step.index<v.steps.length-1){const next=el('button','text-button','Step '+(step.index+2)+' →');next.type='button';next.onclick=()=>openStep(step.index+1);nav.append(next);}rec.append(nav);root.append(rec);

 const kpis=el('div','kpi-grid three');
 const slower=step.medianMs&&v.summary.usualStepMs?step.medianMs/v.summary.usualStepMs:null;
 for(const [label,value,sub,kind] of [['On this step',String(step.onStep),`${step.stuck} stuck`,''],['Median time',duration(step.medianMs),slower?`${slower.toFixed(1)}x the usual step`:'not enough data',slower&&slower>1.5?'alert':''],['Questions',String(step.questions),'from students','']]){const box=el('div','kpi '+kind);box.append(el('small','',label),el('strong','',value),el('small','muted',sub));kpis.append(box);}
 root.append(kpis);

 const hist=card(`Time on step ${step.index+1}`,'minutes; moved on vs still here');
 const chart=el('div','column-chart');const peak=Math.max(1,...step.timeBuckets.map(b=>b.movedOn+b.onTrack+b.slow+b.stuck));
 for(const b of step.timeBuckets){const col=el('div','col');const total=b.movedOn+b.onTrack+b.slow+b.stuck;col.append(el('span','col-value',total?String(total):''));const stack=el('span','col-stack');stack.style.height=(total/peak*100)+'%';for(const [kind,n] of [['stuck',b.stuck],['slow',b.slow],['onTrack',b.onTrack],['moved',b.movedOn]]){if(!n)continue;const seg=el('span','seg '+kind);seg.style.flexGrow=String(n);stack.append(seg);}col.append(stack,el('span','col-label',b.label));chart.append(col);}
 hist.append(chart);
 const legend=el('div','chart-legend');legend.append(el('span','key moved','Moved on'),el('span','key onTrack','Here, on track'),el('span','key slow','Slow'),el('span','key stuck','Stuck'));hist.append(legend);root.append(hist);

 const med=card('Median time per step','bright = this step');
 const medPeak=Math.max(1,...v.steps.map(s=>s.medianMs||0));
 for(const s of v.steps){const row=el('button','hbar-row'+(s.index===step.index?' active':''));row.type='button';row.onclick=()=>openStep(s.index);const track=el('span','hbar-track');const fill=el('span','hbar-fill'+(s.index===step.index?' stuck':''));fill.style.width=((s.medianMs||0)/medPeak*100)+'%';track.append(fill);row.title=s.label;row.append(el('span','hbar-label','Step '+(s.index+1)),track,el('span','hbar-value',duration(s.medianMs)));med.append(row);}
 root.append(med);

 const qs=card('Questions on this step',`${step.questions} questions`);
 if(!step.topQuestions.length)qs.append(el('p','muted','No questions on this step yet.'));
 const qPeak=Math.max(1,...step.topQuestions.map(q=>q.count));
 for(const q of step.topQuestions){const row=el('div','q-row');const track=el('span','hbar-track');const fill=el('span','hbar-fill question');fill.style.width=(q.count/qPeak*100)+'%';track.append(fill);const top=el('div','q-top');top.append(el('span','',`"${q.text.replace(/^["'\u201c]+|["'\u201d]+$/g,'')}"`),el('strong','',q.count+'x'));row.append(top,track);qs.append(row);}
 const stepQuestions=v.questions.filter(q=>q.askedOnStep===step.index||(q.askedOnStep===null&&q.pointedToStep===step.index));
 for(const q of stepQuestions.slice(0,6))qs.append(questionCard(q,true));
 root.append(qs);

 const here=v.students.filter(s=>!s.left&&s.current===step.index&&s.status!=='done');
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
  banner.append(el('span','eyebrow',st.status==='stuck'?'NEEDS HELP':'SLOWER THAN USUAL'),el('strong','',duration(st.sinceMs)+' on '+stepName(st.current)),el('p','',step?step.instruction:''));
  if(st.reasons.length){const list=el('ul','why-list');list.append(el('li','why-title','Why Lighthouse flagged this'));for(const r of st.reasons)list.append(el('li','why '+r.kind,r.text));banner.append(list);}
  root.append(banner);
 }
 const prog=card('Recording progress',Math.round(st.progress*100)+'%');
 const strip=el('div','step-strip large');st.cells.forEach((c,i)=>{const cell=el('i','cell '+c);cell.title='Step '+(i+1);strip.append(cell);});prog.append(strip,el('small','muted',`${st.completed} of ${v.steps.length} steps done · class average ${Math.round(v.summary.averageProgress*100)}%`));
 root.append(prog);

 const times=card('Time per step vs class','bar = this student, tick = class median');
 const peak=Math.max(1,...st.stepTimes.map(t=>t||0),...v.steps.map(s=>s.medianMs||0),st.sinceMs||0);
 v.steps.forEach((step,i)=>{
  const value=i===st.current&&st.status!=='done'?st.sinceMs:st.stepTimes[i];
  if(value===null&&i>st.current)return;
  const row=el('div','vs-row');const label=el('div','vs-label');label.append(el('strong','','Step '+(i+1)),el('small','muted',step.label));
  const track=el('span','hbar-track');const kind=i===st.current?st.status:value!==null&&step.medianMs&&value>step.medianMs*2?'slow':'onTrack';
  const fill=el('span','hbar-fill '+kind);fill.style.width=((value||0)/peak*100)+'%';track.append(fill);
  if(step.medianMs){const tick=el('span','hbar-tick');tick.style.left=(step.medianMs/peak*100)+'%';track.append(tick);}
  row.append(label,track,el('span','hbar-value',duration(value)));times.append(row);
 });
 root.append(times);

 const left=st.promptLimit===null?'no limit':Math.max(0,st.promptLimit-st.promptsUsed)+' of '+st.promptLimit+' left';
 const asked=card('Questions',st.questions+' asked · '+left);
 if(!st.recentQuestions.length)asked.append(el('p','muted','No questions from this student yet.'));
 for(const q of st.recentQuestions)asked.append(questionCard(q,false));
 root.append(asked);
 const history=card('Activity history','steps and questions, newest first');
 const list=el('ol','timeline');
 for(const item of st.history){const li=el('li','tl-item '+item.kind);li.append(el('time','',clock(item.at)),el('strong','',item.title));if(item.detail)li.append(el('small','muted',item.detail));list.append(li);}
 if(!st.history.length)list.append(el('li','muted','No activity yet.'));
 history.append(list);root.append(history);

 const actions=el('div','student-actions');
 const step=v.steps[Math.min(Math.max(st.current,0),v.steps.length-1)];
 const send=el('button','primary wide',`Send Step ${step.index+1} guide to ${st.name.split(' ')[0]} ↗`);send.type='button';send.disabled=st.left||st.status==='done';
 send.onclick=()=>act(async()=>{await api.pushGuide({memberIds:[st.memberId],stepId:step.stepId});$('detail-sampled-at').textContent='Guide sent';});
 const coming=el('button','secondary wide',st.comingAt?`On the way since ${clock(st.comingAt)}`:`I'll go to their desk${st.ip?' (PC '+st.ip+')':''} →`);coming.type='button';coming.disabled=st.left;
 coming.onclick=()=>act(async()=>{await api.studentComing({memberId:st.memberId});await management();});
 const helped=el('button','text-button','Mark as helped');helped.type='button';
 helped.onclick=()=>act(async()=>{await api.studentHelped({memberId:st.memberId});await management();});
 actions.append(send,coming,helped);root.append(actions);
}

$('open-progress-map').onclick=()=>openProgressMap('all');
$('progress-map-back').onclick=()=>navigate('management');
$('step-back').onclick=()=>navigate('progress-map');
api.onProgressMap(()=>act(async()=>{await management();openProgressMap('all');}));
api.onOpenStudent(memberId=>act(async()=>{await management();openStudent(memberId);}));

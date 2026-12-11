// Status island: a small notch at the top of the screen that expands on hover.
// Everything shown here comes from the main process; there is no placeholder data.
const $=id=>document.getElementById(id);
const api=window.lighthouse;
let data=null,tab='',receivedAt=Date.now(),open=false;

function el(tag,className,text){const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;}
function initials(name){return String(name||'?').trim().split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase()||'?';}
function since(ms){if(ms===null||ms===undefined)return '';const total=Math.max(0,Math.round((ms+(Date.now()-receivedAt))/1000));const m=Math.floor(total/60),s=total%60;return m?`${m}m ${String(s).padStart(2,'0')}s`:`${s}s`;}
function ago(at){const m=Math.max(0,Math.round((Date.now()-at)/60000));return m<1?'just now':m===1?'1 min ago':`${m} min ago`;}
function clockTime(ms){const total=Math.max(0,Math.floor(ms/1000));const h=Math.floor(total/3600),m=Math.floor(total/60)%60,s=total%60;return (h?h+':'+String(m).padStart(2,'0'):String(m).padStart(2,'0'))+':'+String(s).padStart(2,'0');}
function now(){return new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});}
function action(label,command,kind='',key='',extra={}){const b=el('button','act '+kind,label);b.type='button';if(key)b.append(el('kbd','',key));b.onclick=()=>void api.islandAction({command,...extra});return b;}
function quotaBar(prompt,askEnabled){
 const box=el('div','quota-box'),bar=el('div','quota'),fill=el('span');let label,detail;
 if(!askEnabled){label='Questions paused';detail='Your assistant turned questions off for now.';bar.classList.add('out');fill.style.width='100%';}
 else if(!prompt||prompt.limit===null){label='Unlimited questions';detail=prompt?`${prompt.used} asked so far`:'';fill.style.width='100%';}
 else{const left=Math.max(0,prompt.limit-prompt.used);label=`${left} of ${prompt.limit} questions left`;detail=left?`${prompt.used} used. Continue step and Next step do not use the limit.`:'Limit reached. Ask your assistant to raise it.';fill.style.width=(prompt.limit?left/prompt.limit*100:0)+'%';if(!left)bar.classList.add('out');else if(left/prompt.limit<=.25)bar.classList.add('low');}
 bar.append(fill);const row=el('div','row');row.append(el('b','',label));box.append(row,bar);if(detail)box.append(el('small','dim',detail));
 return box;
}

const assistantTabs={
 recording:{label:'Recording',show:()=>Boolean(data.recording?.active),render(main,actions){
  const r=data.recording,row=el('div','row');row.append(el('b','big',r.paused?'Paused':clockTime(r.elapsedMs+(Date.now()-receivedAt))),el('small','dim',`${r.captured} actions captured`));
  main.append(row);
  main.append(el('p','note',r.part?`Now recording ${r.part}. Lighthouse starts a new part by itself when you switch app or file.`:'Every click, drag and shortcut you make becomes a tutorial step for students.'));
  actions.append(action(r.paused?'Resume':'Pause','record-toggle','primary',data.keys.record),action('Stop and save','record-stop','',data.keys.stop));
 }},
 class:{label:'Class',show:()=>true,render(main,actions){
  const c=data.class;
  if(!c||!c.recordingName){main.append(el('p','empty','Record a demonstration to start tracking class progress.'));actions.append(action('Manage class','dashboard','primary',data.keys.dashboard));return;}
  const s=c.summary,k=el('div','kpis');
  for(const [kind,label,value] of [['stuck','Stuck',s.stuck],['slow','Slow',s.slow],['onTrack','On track',s.onTrack],['done',c.live?'Caught up':'Done',`${c.doneCount}/${s.active}`]]){const box=el('div','kpi '+kind);box.append(el('b','',String(value)),el('small','',label));k.append(box);}
  main.append(k);
  const peak=Math.max(1,c.doneCount,...c.parts.map(p=>p.here));
  const steps=el('div','steps');
  const column=(label,parts,hot,name)=>{const col=el('div','step'+(hot?' hot':''));const stack=el('div','stack');const total=parts.reduce((sum,[,n])=>sum+n,0);stack.style.height=Math.max(6,total/peak*100)+'%';for(const [kind,n] of parts){if(!n)continue;const seg=el('span','seg-'+kind);seg.style.flexGrow=String(n);stack.append(seg);}col.title=(name?`Step ${label}: ${name}`:label)+` · ${total} students`;col.append(el('em','',total?String(total):''),stack,el('small','',label));steps.append(col);};
  c.parts.forEach(p=>column(String(p.index+1),[['stuck',p.stuck],['slow',p.slow],['onTrack',p.onTrack]],c.bottleneck?.part===p.index,p.name+(p.live?' (live)':'')));
  column(c.live?'Caught up':'Done',[['done',c.doneCount]],false);
  main.append(steps,el('small','axis',`Students in each part of the lesson (${c.parts.length} parts). Hover a bar for its name.`));
  const note=el('p','note');
  if(c.bottleneck){note.append(el('b','hot',`Part ${c.bottleneck.part+1} · ${c.bottleneck.partName}`),document.createTextNode(` · step ${c.bottleneck.stepInPart} of ${c.bottleneck.partSteps}: ${c.bottleneck.label} · ${c.bottleneck.stuck} stuck`));}
  else note.textContent=`Average progress ${Math.round(s.averageProgress*100)}%. Students are flagged as stuck after ${c.stuckMinutes} min on one step.`;
  main.append(note);
  actions.append(action('Manage class','dashboard','primary',data.keys.dashboard),action('Progress map','progress-map','',data.keys.map));
 }},
 help:{label:'Needs help',badge:()=>data.class?.needsHelp?.length||0,show:()=>Boolean(data.class?.recordingName),render(main,actions){
  const c=data.class,people=c.needsHelp;
  if(!people.length){main.append(el('p','empty',`Nobody needs help. Students are flagged after ${c.stuckMinutes} min on one step, when the guide cannot find a button on their screen, or when they ask you to come to their desk.`));}
  else{
   const list=el('div','people');
   for(const p of people){const row=el('button','person');row.type='button';row.onclick=()=>void api.islandAction({command:'student',memberId:p.memberId});
    const info=el('span','who');info.append(el('span','name',p.name),el('span','where',p.partName?`Part ${p.part} · ${p.partName} · step ${p.stepInPart} of ${p.partSteps}`:`Step ${p.step} · ${p.stepLabel}`),el('span','reason',p.reason));
    row.append(el('span','avatar',initials(p.name)),info);if(p.help)row.append(el('span','flag','WANTS YOU'));row.append(el('span','since',since(p.sinceMs)));list.append(row);}
   main.append(list);
  }
  actions.append(action('Progress map','progress-map','primary',data.keys.map));
 }},
 questions:{label:'Questions',show:()=>Boolean(data.class?.recordingName),render(main,actions){
  const qs=data.class.questions;
  if(!qs.length)main.append(el('p','empty','No questions yet. Questions appear here with the step and app the student was on.'));
  for(const q of qs){const row=el('div','qrow');const head=el('div','qhead');head.append(el('b','',q.name),el('span','chip',q.part?`Part ${q.part} · step ${q.stepInPart}`:q.step?`step ${q.step}`:'before starting'),...(q.app?[el('span','chip',q.app)]:[]),el('span','dim',ago(q.at)));row.append(head,el('p','qtext',q.text));main.append(row);}
  actions.append(action('All questions','dashboard','primary',data.keys.dashboard));
 }},
 limits:{label:'Limits',show:()=>Boolean(data.class?.limits),render(main,actions){
  const l=data.class.limits,k=el('div','kpis three');
  for(const [kind,label,value] of [['',l.askEnabled?'Class limit':'Questions',l.askEnabled?(l.groupLimit===null?'None':String(l.groupLimit)):'Paused'],['stuck','Reached limit',String(l.atLimit)],['slow','Almost out',String(l.nearLimit)]]){const box=el('div','kpi '+kind);box.append(el('b','',value),el('small','',label));k.append(box);}
  main.append(k);
  const list=el('div','bars');const peak=Math.max(1,...l.top.map(s=>s.used));
  for(const s of l.top.filter(s=>s.used>0).slice(0,3)){const row=el('div','bar-row');const track=el('span','track');const fill=el('span',s.limit!==null&&s.used>=s.limit?'full':'');fill.style.width=(s.limit?Math.min(100,s.used/s.limit*100):s.used/peak*100)+'%';track.append(fill);row.append(el('span','label',s.name),track,el('span','value',s.limit===null?`${s.used}`:`${s.used}/${s.limit}`));list.append(row);}
  if(!list.children.length)list.append(el('p','empty',`${l.used} questions asked so far.`));
  main.append(list);
  actions.append(action('Change limits','dashboard','primary',data.keys.dashboard));
 }},
};
const studentTabs={
 now:{label:'My step',show:()=>true,render(main,actions){
  const st=data.student;
  if(data.examLock){const pace=el('div','pace lock');pace.append(el('b','','Exam Lock is on'),el('small','','Lighthouse gives no answers or guidance during graded work. You can still ask your assistant to come.'));main.append(pace);actions.append(action(st.helpRequested?'Cancel request':'Ask assistant to come','help',st.helpRequested?'warn':'',data.keys.help));return;}
  if(st.step){
   const pt=st.step.part,row=el('div','row');
   const tiles=el('div','kpis three');
   const left=!st.askEnabled?'Paused':st.prompt&&st.prompt.limit!==null?`${Math.max(0,st.prompt.limit-st.prompt.used)} left`:'Unlimited';
   for(const [kind,label,value] of [['',pt?'Part':'Lesson',pt?`${pt.index} of ${pt.total}${st.step.live?'+':''}`:`${st.step.total} steps`],['onTrack','Step',pt?`${pt.step} of ${pt.steps}`:`${st.step.current} of ${st.step.total}`],['','Questions',left]]){const box=el('div','kpi '+kind);box.append(el('b','',value),el('small','',label));tiles.append(box);}
   row.append(el('b','',pt?pt.name:'This lesson'),el('small','status',st.caughtUp?'Caught up with your assistant':st.helpRequested?'Assistant is coming':st.guiding?'Follow the blue cursor':'Waiting for you'));
   const strip=el('div','strip');const count=pt?pt.steps:st.step.total,at=pt?pt.step:st.step.current;for(let i=0;i<count;i++)strip.append(el('i',i<at-1?'done':i===at-1?'now':''));
   const f=st.follow;
   if(f&&f.live&&f.done>=0){const pace=el('div','pace '+(f.behind===0?'ok':f.behindMs>=180000?'far':f.behindMs>=120000?'warn':'ok'));pace.append(el('b','',f.behind===0?'You are keeping up with your assistant':`${f.behind} step${f.behind===1?'':'s'} behind your assistant`),el('small','',f.behind===0?'Lighthouse will tell you when the next step is ready.':`About ${Math.max(1,Math.round(f.behindMs/60000))} min behind. Press ${data.keys.ask} and ask what to do next.`));main.append(pace);}
   main.append(tiles,row,strip,el('p','note',st.instruction||'Press Next step to continue, or ask a question if you are unsure.'));
  }else if(st.follow?.live){
   const pace=el('div','pace warn');pace.append(el('b','',`Your assistant is in ${st.follow.assistantApp||'the lesson app'}, Part ${st.follow.assistantPart}`),el('small','',`Open it and follow along. Lighthouse shows here how far you are. If you fall behind, press ${data.keys.ask} and ask.`));main.append(pace);
  }else main.append(el('p','empty',st.following?`Follow your assistant as usual. If you fall behind, press ${data.keys.ask} and ask; the blue cursor shows you where to click.`:`Press ${data.keys.ask} in any app and ask how to do the next step. The blue cursor shows you where to click.`));
  if(st.following)main.append(el('small','dim privacy','Lighthouse matches your clicks to the lesson on this PC and only shares how far you are.'));
  actions.append(action('Ask','ask','primary',data.keys.ask));
  if(st.step)actions.append(action('Next step','next','',data.keys.next));
  actions.append(action(st.helpRequested?'Cancel request':'Ask assistant to come','help',st.helpRequested?'warn':'',data.keys.help));
 }},
 questions:{label:'Questions',show:()=>true,render(main,actions){
  const st=data.student;
  main.append(quotaBar(st.prompt,st.askEnabled));
  if(st.lastQuestion){const row=el('div','qrow');row.append(el('small','dim','Your last question'),el('p','qtext',st.lastQuestion));main.append(row);}
  actions.append(action('Ask','ask','primary',data.keys.ask));
 }},
};

function tabsFor(){if(!data)return [];const set=data.role==='assistant'?assistantTabs:studentTabs;return Object.entries(set).filter(([,t])=>t.show());}

function renderCollapsed(){
 const dot=$('c-dot'),text=$('c-text'),right=$('c-right');right.replaceChildren();dot.className='dot';
 if(!data){text.textContent='Lighthouse';dot.classList.add('idle');return;}
 if(data.examLock&&!(data.role==='assistant'&&data.recording?.active)){dot.classList.add('lock');text.textContent=data.role==='assistant'?'Exam Lock on':'Exam Lock';right.textContent=data.role==='assistant'&&data.class?.summary?`${data.class.summary.active} students`:'';return;}
 if(data.role==='assistant'){
  if(data.recording?.active){dot.classList.add(data.recording.paused?'warn':'rec');text.textContent=`${data.recording.paused?'Paused':'REC'} ${clockTime(data.recording.elapsedMs+(data.recording.paused?0:Date.now()-receivedAt))}`;right.textContent=`${data.recording.captured} steps`;return;}
  const c=data.class;
  if(!c||!c.recordingName){dot.classList.add('idle');text.textContent=data.group.name;return;}
  dot.classList.add(c.summary.stuck?'alert':c.summary.slow?'warn':'ok');
  text.textContent=c.summary.stuck?`${c.summary.stuck} stuck · ${c.summary.done}/${c.summary.active} done`:`${c.summary.done}/${c.summary.active} done`;
  const peak=Math.max(1,...c.parts.map(p=>p.here));
  for(const p of c.parts.slice(-12)){const bar=el('i');const total=p.here;bar.style.height=Math.max(2,total/peak*14)+'px';if(p.stuck)bar.style.background='#d2665c';else if(p.slow)bar.style.background='#ffc857';right.append(bar);}
  return;
 }
 const st=data.student;
 if(st.helpRequested)dot.classList.add('warn');else if(st.follow?.live&&st.follow.behindMs>=180000)dot.classList.add('alert');else if(st.follow?.live&&st.follow.behindMs>=120000)dot.classList.add('warn');else if(st.guiding||st.follow?.live)dot.classList.add('ok');
 text.textContent=st.helpRequested?'Assistant is coming':st.caughtUp||(st.follow?.live&&st.follow.behind===0)?'Keeping up':st.follow?.live&&st.follow.behind>0?`${st.follow.behind} step${st.follow.behind===1?'':'s'} behind`:st.step?.part?`Part ${st.step.part.index} · step ${st.step.part.step}/${st.step.part.steps}`:st.step?`Step ${st.step.current} of ${st.step.total}`:data.group.name;
 if(!st.askEnabled)right.textContent='paused';
 else if(st.prompt&&st.prompt.limit!==null)right.textContent=`${Math.max(0,st.prompt.limit-st.prompt.used)} left`;
}

function renderExpanded(){
 const tabs=tabsFor();if(!tabs.length)return;
 if(!tabs.some(([key])=>key===tab))tab=tabs[0][0];
 const strip=$('tabs');strip.replaceChildren(...tabs.map(([key,t])=>{const b=el('button','tab',t.label);b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-selected',String(key===tab));const count=t.badge?.();if(count)b.append(el('span','badge',String(count)));b.onclick=()=>{tab=key;renderExpanded();$('page').scrollTop=0;};return b;}));
 const main=$('page'),actions=$('actions');main.replaceChildren();actions.replaceChildren();
 $('x-title').textContent=data.group.name;
 $('x-sub').textContent=data.role==='assistant'?(data.class?.recordingName?`${data.class.recordingName}${data.class.live?' · live':''}`:'Lab assistant'):'Student';
 $('x-time').textContent=now();
 $('x-dot').className=$('c-dot').className;
 tabs.find(([key])=>key===tab)[1].render(main,actions);
 main.classList.toggle('fits',main.scrollHeight<=main.clientHeight+1);
}

function render(){renderCollapsed();if(!open)return;const main=$('page'),top=main.scrollTop;renderExpanded();main.scrollTop=top;}
document.documentElement.addEventListener('mouseenter',()=>void api.islandHover(true));
document.documentElement.addEventListener('mouseleave',()=>void api.islandHover(false));
document.addEventListener('keydown',event=>{if(!open)return;const tabs=tabsFor().map(([key])=>key);const i=tabs.indexOf(tab);if(event.key==='ArrowRight'){tab=tabs[Math.min(tabs.length-1,i+1)];renderExpanded();}if(event.key==='ArrowLeft'){tab=tabs[Math.max(0,i-1)];renderExpanded();}});
api.onIsland(payload=>{data=payload;receivedAt=Date.now();if(payload?.size){document.documentElement.style.setProperty('--collapsed-w',payload.size.width+'px');document.documentElement.style.setProperty('--collapsed-h',payload.size.height+'px');}render();});
api.onIslandMode(mode=>{open=Boolean(mode.open);if(open)renderExpanded();document.body.classList.toggle('open',open);});
setInterval(()=>{if(data)render();},1000);

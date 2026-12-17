const $ = id => document.getElementById(id);
const api = window.lighthouse;
const measure = document.createElement('canvas').getContext('2d');
let busy = false, activeRequest, autoNextTimer, autoRetryTimer, autoRetryCount = 0, canContinueStep = false;
function clearAutoNext(){if(autoNextTimer){clearTimeout(autoNextTimer);autoNextTimer=undefined;}if(autoRetryTimer){clearTimeout(autoRetryTimer);autoRetryTimer=undefined;}}
const plain = text => String(text || '').replace(/\*\*([^*]+)\*\*/g, '$1');
function scrollBottom() {
  const box = $('messages');
  if (!box) return;
  box.scrollTop = box.scrollHeight;
}
function setGuiding(active) {
  document.body.classList.toggle('guiding', Boolean(active));
}
let queuedFit;
function fit(){
  if(!queuedFit)queuedFit=new Promise((resolve,reject)=>requestAnimationFrame(()=>{
    queuedFit=undefined;
    fitToContent().then(resolve,reject);
  }));
  return queuedFit;
}
function fitToContent() {
  measure.font = getComputedStyle($('question')).font;
  // Include the pill's horizontal padding, borders and caret so the first
  // letter stays visible while the textarea grows with the draft.
  const width = Math.ceil(Math.min(260, Math.max(36, measure.measureText($('question').value || $('question').placeholder).width + 30)));
  document.documentElement.style.setProperty('--pill-width', width + 'px');
  const contentHeight = [...$('messages').children].reduce((sum, el) => sum + el.getBoundingClientRect().height + 12, 0);
  const extraHeight = document.body.classList.contains('guiding') ? 66 : 105;
  return Promise.resolve(api.expandChat({expanded: !document.body.classList.contains('compact'), width, height: contentHeight + extraHeight})).then(() => {
    scrollBottom();
    requestAnimationFrame(scrollBottom);
    setTimeout(scrollBottom, 60);
  });
}
function message(text, kind) {
  const row = document.createElement('div'); row.className = `message ${kind}`;
  row.textContent = plain(text); $('messages').append(row); scrollBottom(); return row;
}
function targetHint(result) {
  return result.event === 'dragDrop' ? 'Press, hold, and drag along the blue cursor' : result.event === 'keypress' ? 'Press ' + result.shortcut : result.event === 'scroll' ? (result.shortcut ? result.shortcut + ' + scroll along the blue cursor' : 'Scroll in the direction of the blue cursor') : 'Click the target pointed to by the blue cursor';
}
function scheduleAutoRetry(row){
 if(autoRetryTimer)clearTimeout(autoRetryTimer);
 if(!canContinueStep)return;
 if(autoRetryCount>=25){
  canContinueStep=false;
  const hint=row.querySelector('.continue-hint');
  if(hint)hint.textContent='Target not found yet — switch to the right view or ask again.';
  void fit();
  return;
 }
 autoRetryTimer=setTimeout(async()=>{
  autoRetryTimer=undefined;
  if(!canContinueStep||busy)return;
  autoRetryCount++;
  try{
   const guided=await api.guide({continueGuide:true});
   if(!canContinueStep||busy)return;
   if(guided&&guided.resolved){
    canContinueStep=false;autoRetryCount=0;
    row.querySelectorAll('.continue-hint,.response-note').forEach(el=>el.remove());
    const label=document.createElement('span');label.className='target-found';label.textContent=targetHint(guided);row.append(label);
    setGuiding(true);void fit();
    return;
   }
   if(guided&&guided.canContinue){
     if(guided.reason){
       let note=row.querySelector('.response-note');
       if(!note){note=document.createElement('div');note.className='response-note';row.append(note);}
       note.textContent=guided.reason;void fit();
     }
     scheduleAutoRetry(row);
   }
   else{canContinueStep=false;row.querySelectorAll('.continue-hint').forEach(el=>el.remove());}
  }catch{canContinueStep=false;}
 },1200);
}
function addContinue(row,result){
 canContinueStep=Boolean(result&&result.canContinue);
 if(!canContinueStep)return;
 autoRetryCount=0;
 const hint=document.createElement('span');
 hint.className='target-found continue-hint';
 hint.textContent='Waiting for target to appear...';
 row.append(hint);
 scheduleAutoRetry(row);
}
async function advanceStep(continueGuide=false) {
  clearAutoNext();
  if (busy) return;
  canContinueStep=false;
  $('messages').querySelectorAll('.continue-hint').forEach(el=>el.remove());
  busy = true; $('send').disabled = true;
  try {
    const guided = await api.guide(continueGuide?{continueGuide:true}:{next:true});
    if (guided && guided.caughtUp) {
      setGuiding(false);
      message(guided.message, 'assistant notice');
    } else if (guided && guided.done) {
      setGuiding(false);
      message(guided.drawing ? 'All recorded actions were detected. Compare the shapes, positions and colors with the reference.' : 'Done! You have completed all steps from the assistant.', 'assistant');
    } else if (guided && guided.resolved) {
      setGuiding(true);
      const row = message(guided.instruction || guided.message || 'Follow the blue cursor for the next step.', 'assistant');
      const label = document.createElement('span'); label.className = 'target-found'; label.textContent = targetHint(guided); row.append(label);
    } else if (guided && (guided.reason||guided.answerMode==='clarify')) {
      setGuiding(false);
      const row = message(guided.instruction || guided.message || 'Continue to the next step.', 'assistant');
      if(guided.reason){const note=document.createElement('div');note.className='response-note';note.textContent=guided.reason;row.append(note);}
      addContinue(row,guided);
    } else {
      setGuiding(false);
    }
  } catch(error) { setGuiding(false);message(error.message.replace(/^Error invoking remote method '[^']+': Error: /,''),'assistant failed'); }
  finally {
    busy = false; $('send').disabled = false;
    await fit();
    if (!document.body.classList.contains('guiding')) $('question').focus();
  }
}
async function ask() {
  clearAutoNext();
  const question = $('question').value.trim();
  if (busy) return;
  if (!question) {
    if (canContinueStep) void advanceStep(true);
    return;
  }
  canContinueStep = false;
  $('messages').querySelectorAll('.continue-hint').forEach(el=>el.remove());
  busy = true; $('send').disabled = true; document.body.classList.remove('compact');
  message(question, 'user'); $('question').value = '';
  const pending = message('', 'assistant pending');pending.setAttribute('aria-label','Lighthouse is thinking');const dots=document.createElement('span');dots.className='thinking-dots';dots.setAttribute('aria-hidden','true');for(let i=0;i<3;i++)dots.append(document.createElement('i'));pending.append(dots);
  const requestId = crypto.randomUUID(); activeRequest = {requestId, pending, text:''};
  try {
    await fit();
    const result = await api.guide({question, requestId});
    pending.removeAttribute('aria-label');pending.classList.remove('pending'); pending.textContent = plain(result.message || result.instruction);
    if (result.reason) { const note=document.createElement('div'); note.className='response-note'; note.textContent=result.reason; pending.append(note); }
    addContinue(pending,result);
    let resolved = !!result.resolved;
    if (resolved) { const label=document.createElement('span'); label.className='target-found'; label.textContent=targetHint(result); pending.append(label); }
    else if (result.answerMode === 'explain') {
      try {
        const guided = await api.guide({next: true});
        if (guided && guided.resolved) { resolved = true; const label=document.createElement('span'); label.className='target-found'; label.textContent=targetHint(guided); pending.append(label); }
        else if (guided) {
          const hint=guided.reason||(guided.canContinue?guided.message:'');
          if(hint){const note=document.createElement('div'); note.className='response-note'; note.textContent=hint; pending.append(note);}
          addContinue(pending,guided);
        }
      } catch {}
    }
    pending.dataset.source = result.source || ''; pending.dataset.resolved = String(resolved);
    setGuiding(resolved);
  } catch (error) {
    setGuiding(false);
    pending.removeAttribute('aria-label');pending.classList.remove('pending'); pending.classList.add('failed');
    pending.textContent = error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
  } finally {
    pending.dataset.streaming='false'; activeRequest=undefined; busy=false; $('send').disabled=false;
    void fit(); scrollBottom(); if (!document.body.classList.contains('guiding')) $('question').focus();
  }
}
api.onDelta(event => {
  if (!activeRequest || event.requestId !== activeRequest.requestId) return;
  const current=activeRequest; current.text+=event.text; current.pending.textContent=plain(current.text);
  current.pending.removeAttribute('aria-label');current.pending.classList.remove('pending'); current.pending.dataset.streaming='true';
  current.pending.dataset.deltas=String(Number(current.pending.dataset.deltas || 0)+1);
  void fit();
});
$('question').addEventListener('input',()=>{void fit();});
$('ask-form').onsubmit=event=>{event.preventDefault();void ask();};
$('question').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void ask();}};
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'){clearAutoNext();void api.hideChat();}
  else if(event.altKey&&(event.key==='ArrowUp'||event.key==='ArrowDown')){
    event.preventDefault();
    const box=$('messages');
    if(box&&box.children.length){
      document.body.classList.remove('compact');
      void fit();
      box.scrollBy({top:event.key==='ArrowUp'?-140:140,behavior:'smooth'});
    }
  }
});
api.onScroll(event=>{
  const direction=event?.direction==='up'?'up':'down';
  const box=$('messages');
  if(!box||!box.children.length)return;
  document.body.classList.remove('compact');
  box.scrollBy({top:direction==='up'?-140:140,behavior:'smooth'});
  void fit();
});
function setExam(locked){document.body.classList.toggle('exam',Boolean(locked));$('question').disabled=Boolean(locked);$('question').placeholder=locked?'Exam Lock is on':'Ask something...';void fit();}
api.onExam(state=>setExam(state?.locked));
// Prepare the hidden composer before the first Windows activation. Waiting
// for a paint or a timeout here can drop the first key after Alt+L.
$('question').focus();
api.onChatOpen(state=>{
  clearAutoNext();
  setGuiding(false);
  setExam(state?.examLock);
  $('question').focus();
  document.body.classList.toggle('compact',$('messages').children.length===0);
  $('context').textContent=state.context;
  void fit();
});
window.addEventListener('focus',()=>{if(!document.body.classList.contains('guiding'))$('question').focus();});
document.fonts.ready.then(fit);

api.onTarget(event=>{const label=[...document.querySelectorAll('.target-found')].at(-1);if(event.status==='size'){
  if(label)label.textContent=event.text;
  scrollBottom();void fit();return;
}
if(label)label.textContent=event.status==='prerequisite-clicked'?'Tab switched — continuing step...':event.status==='clicked'?'Target clicked':event.status==='gesture'?'Gesture observed':'Target changed.';scrollBottom();if(event.status==='prerequisite-clicked'){clearAutoNext();autoNextTimer=setTimeout(()=>{void advanceStep(true);},300);}else if(event.status==='clicked'||event.status==='gesture'){clearAutoNext();autoNextTimer=setTimeout(()=>{void advanceStep();},180);}else{setGuiding(false);if(event.canContinue&&label)addContinue(label.parentElement,event);void fit();}});

api.onPlacement(position=>{document.body.classList.toggle('above',position.above);document.body.classList.toggle('left',position.left);});

api.onNotice(notice=>{
  document.body.classList.remove('compact');
  message(notice.text, 'assistant notice' + (notice.kind === 'announcement' ? ' announcement' : ''));
  void fit();
});
api.onRemoteGuide(event=>{
  document.body.classList.remove('compact');
  if(event&&event.seq){message('Your assistant sent you the guide for this step.','assistant notice');void advanceStep();return;}
  if(canContinueStep){void advanceStep(true);return;}
  void advanceStep();
});

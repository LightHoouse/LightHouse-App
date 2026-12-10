const shapes={arrow:'M8 5 26 17 18 19 14 27Z',triangle:'M16 5 28 26 4 26Z',diamond:'M16 3 28 16 16 29 4 16Z'};
function render(value){const shape=document.getElementById('cursor-shape');shape.setAttribute('d',shapes[value.shape]||shapes.arrow);shape.setAttribute('fill',value.color);}
function renderBubble(data){
  const cursor=document.querySelector('.buddy');
  const positioned=Number.isFinite(data?.cursorX)&&Number.isFinite(data?.cursorY);
  cursor.style.left=positioned?data.cursorX+'px':'';
  cursor.style.top=positioned?data.cursorY+'px':'';
  cursor.style.right=positioned?'auto':'';
  cursor.style.bottom=positioned?'auto':'';
  const box=document.getElementById('bubble');
  const text=document.getElementById('bubble-text');
  const step=document.getElementById('bubble-step');
  if(!data||!data.text){
    box.hidden=true;
    document.body.classList.remove('has-bubble','flip-left','flip-up');
    return;
  }
  text.textContent=data.text;
  if(data.total>0&&data.step>0){
    step.textContent=`${data.step}/${data.total}`;
    step.hidden=false;
  }else{
    step.hidden=true;
  }
  document.body.classList.add('has-bubble');
  document.body.classList.toggle('flip-left',Boolean(data.flipLeft));
  document.body.classList.toggle('flip-up',Boolean(data.flipUp));
  box.hidden=false;
}
window.lighthouse.cursor().then(render);window.lighthouse.onCursor(render);
window.lighthouse.onBuddyBubble(renderBubble);

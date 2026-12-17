// Convert the live Windows UIA snapshot with Lighthouse's own target matcher.
import { execFileSync } from 'node:child_process';
import { matchStudentElement } from '../dist/target-match.js';
const [handle,kind,frame]=process.argv.slice(2);
const {elements}=JSON.parse(execFileSync('native/bin/LighthouseBridge.exe',['snapshot',handle],
  {windowsHide:true,encoding:'utf8',timeout:15000}));
const [x,y,right,bottom]=JSON.parse(frame);
const box={x,y,width:right-x,height:bottom-y};
const menu=kind==='menu';
const names = menu ? ['Rectangle','Ellipse','Line'] :
  kind==='Paint' ? ['Pencil','Oval','Rectangle','Triangle','Line','Five-point star'] :
  kind==='add' ? ['Add new page'] : ['Frame','Move','Rectangle','Shape tools','Text'];
const tools={};
for (const name of names){
  const match=matchStudentElement({name,automationId:'',controlType:menu?'RadioButton':'Button'},
    elements.filter(e=>e.enabled&&e.name===name&&e.boundsNorm&&(menu||kind==='add'||
      (kind==='Paint'?e.boundsNorm[1]<.20:e.boundsNorm[1]>.87))),box);
  if(!match || match.matchedName!==name)throw Error('Missing live control '+name);
  const b=match.bounds;
  tools[name]=[Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)];
}
console.log(JSON.stringify(tools));

// Check Lighthouse's point resolver against two independent live Windows UIA snapshots.
// No click injection. Retain only design controls, never document or tab names.
import { execFileSync } from 'node:child_process'
import { matchStudentElement } from '../dist/target-match.js'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const [handle,probe]=process.argv.slice(2)
assert(/^\d+$/.test(handle)&&/^[a-z0-9-]+$/.test(probe))
const bridge='../demo/lighthouse-0.3.63/win-unpacked/resources/native/LighthouseBridge.exe'
const run=(...a)=>JSON.parse(execFileSync(bridge,a,{encoding:'utf8',windowsHide:true,timeout:30000}))
const allowed=/^(?:Font (family|size: [\d.]+ px|style)|Align (left|right|center|top|middle|bottom|horizontal centers|vertical centers)|Horizontal constraints|Vertical constraints|Lock aspect ratio|Type settings|Auto width|Auto height|Fixed size|Create component|Create link|Select matching layers|Apply variable|Apply blend mode|Apply styles and variables|Add (fill|stroke|effect|auto layout|layout guide|export setting|grid|interaction)|Remove|Toggle visibility|Hide|Constraints|Rotate 90. right|Flip (horizontal|vertical)|Color|Solid color hex: [A-F0-9]{6}|(?:Typography|Fill|Stroke|Effects), Apply styles(?: and variables)?|Prototype view|Present|Design|Prototype|Direction|Horizontal|Vertical|Wrap|Hug contents|Fill container|Fixed width|Fixed height|Clip content|Mask|Use as mask|Group selection|Frame selection|Distribute horizontal spacing|Distribute vertical spacing|Tidy up|Move|Frame|Rectangle|Text|Shape tools|Type tools|Region tools|Pen|Comment|More actions|Auto layout|Absolute position|Ignore auto layout|Lock|Unlock|Effects|Stroke|Fill)$/i
function capture(){
 const {windowTitle,elements}=run('snapshot',handle)
 assert(/Untitled.*Figma/.test(windowTitle))
 return elements.filter(e=>e.enabled&&e.boundsNorm&&allowed.test(e.name))
}
const ref=capture(),live=capture()
const rows=[]
for(const el of ref){
 const matches=live.filter(e=>e.name===el.name&&e.role===el.role)
 const match=matchStudentElement({name:el.name,controlType:el.role,automationId:''},live,{x:0,y:0,width:1,height:1})
 const ok=matches.length===1&&match&&matches[0].boundsNorm.every((v,i)=>v===match.bboxNorm[i])
 rows.push({name:el.name,role:el.role,duplicates:matches.length,state:matches.length>1?'ambiguous':!matches.length?'missing':ok?'matched':'wrong',strategy:match?.strategy})
}
const out='../demo/class-qa'
fs.mkdirSync(out,{recursive:true})
fs.writeFileSync(out+'/panel-'+probe+'.json',JSON.stringify(rows,null,2))
console.log(probe,rows.length,rows.filter(r=>r.state==='matched').length,rows.filter(r=>r.state!=='matched').map(r=>r.name))

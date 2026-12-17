// Assemble a clean evidence directory without including temporary files or logs.
// Usage: node scripts/collect-drawings.mjs DEST ORIGINAL [RECHECK ...]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { allProjects } from './extended-projects.mjs';
import { recordingFor } from './project-desktop.mjs';

const [out,initial,...reruns]=process.argv.slice(2);
assert(initial && out);
const dirs=[initial,...reruns];
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const approved=dirs.map(dir=>new Map(json(path.join(dir,'audit.json')).map(r=>[r.id,r])));
const sources=allProjects.map(({id})=>{
  const index=approved.findLastIndex(m=>m.has(id));
  assert(index>=0,'No verified run for project '+id);
  return dirs[index];
});
fs.mkdirSync(out);
fs.mkdirSync(path.join(out,'awal'));
fs.mkdirSync(path.join(out,'rekaman'));
const suffixes=['png','plan.json','desktop.json','ai.json','passed.json','contrast.json'];
function copy(dir,dest,id){
  for(const suffix of suffixes){
    const src=path.join(dir,id+'.'+suffix);
    if(suffix==='contrast.json'&&!fs.existsSync(src))continue;
    fs.copyFileSync(src,path.join(dest,id+'.'+suffix));
  }
}
for(const p of allProjects){
  const id=String(p.id).padStart(3,'0');
  const source=sources[p.id-1];
  copy(source,out,id);
  if(source!==initial)copy(initial,path.join(out,'awal'),id);
  const extra=reruns.filter(dir=>dir!==source&&fs.existsSync(path.join(dir,id+'.passed.json')));
  for (const [i,dir] of extra.entries()){
    const sub=path.join(out,'ulang-'+(i+1));
    fs.mkdirSync(sub,{recursive:true});
    copy(dir,sub,id);
  }
  const lesson=recordingFor(p);
  fs.writeFileSync(path.join(out,'rekaman',id+' - '+p.name.replaceAll(' / ',' - ')+'.lighthouse'),JSON.stringify(lesson));
}
console.log('Collected',sources.length,'verified results including',sources.filter(d=>d!==initial).length,'visual reruns');

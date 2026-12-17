// Rebuild an offline report from completed desktop runs and their audited images.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {allProjects} from './extended-projects.mjs';
import {recordingFor} from './project-desktop.mjs';
const dir=process.argv[2];
const load=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
const out=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
const audit=load('audit.json');
const rows=[['ID','Aplikasi','Proyek','Aksi','Objek','Percobaan AI','Waktu AI terakhir (ms)','Langkah AI','Progres server','Koreksi warna','Uji ulang visual','SHA-256 PNG']];
const events=[['ID','Proyek','Nomor aksi','Jenis','Langkah','Waktu UTC']];
const data=audit.map(r=>{
 const id=String(r.id).padStart(3,'0');
 const plan=load(id+'.plan.json'),attempts=load(id+'.ai.json'),desktop=load(id+'.desktop.json');
 const corrections=fs.existsSync(path.join(dir,id+'.contrast.json'))?load(id+'.contrast.json'):[];
 const previous=path.join(dir,'awal',id+'.png');
 const original=fs.existsSync(previous)?fs.readFileSync(previous).toString('base64'):null;
 if(original){
  const prior=load('awal/'+id+'.ai.json');
  for(let n=1;fs.existsSync(path.join(dir,'ulang-'+n,id+'.ai.json'));n++)prior.push(...load('ulang-'+n+'/'+id+'.ai.json'));
  attempts.unshift(...prior.map(a=>({...a,retest:true})));
 }
 const img=fs.readFileSync(path.join(dir,id+'.png'));
 assert.equal(createHash('sha256').update(img).digest('hex'),r.sha256);
 const project=allProjects[r.id-1];
 assert.deepEqual(project.objects,plan.objects);
 const steps=recordingFor(project).steps;
 assert.equal(steps.length,r.confirmed);
 const ai=attempts.at(-1);
 assert.equal(ai.seq,1);
 rows.push([id,r.app,r.name,r.confirmed,r.objects,attempts.length,ai.ms,plan.actions[0].target,'100%',corrections.length,original?'Ya':'Tidak',r.sha256]);
 let objIndex=-1;
 const actions=plan.actions.map((a,n)=>{
  const step=steps[n];
  assert.equal(a.event,step.event);
  assert.equal(a.target,step.target.name);
  assert.deepEqual(a.motion,step.motion);
  let label;
  if(a.event==='click')label='Pilih '+a.target;
  if(a.event==='dragDrop'){
   const {tool,x,y,w,h}=plan.objects[++objIndex];
   label='Tarik '+tool+' ('+x+', '+y+') → ('+(x+w)+', '+(y+h)+')';
  }
  if(a.event==='type')label='Ketik contoh “'+plan.objects[objIndex].text+'”';
  if(a.event==='keypress')label='Tekan '+a.key;
  assert(label);
  events.push([id,r.name,n+1,a.event,label,new Date(desktop.times[n]).toISOString()]);
  return label;
 });
 return {...r,actions,attempts,corrections,original,img:img.toString('base64')};
});
const csv=arr=>'\ufeff'+arr.map(row=>row.map(s=>'"'+String(s).replaceAll('"','""')+'"').join(',')).join('\r\n');
out('proyek.csv',csv(rows));
out('aksi.csv',csv(events));
const html=fs.readFileSync(new URL('./production-report.html',import.meta.url),'utf8');
out('Lighthouse-200.html',html.replace('/*RESULTS*/',()=>JSON.stringify(data).replaceAll('<','\\u003c')));
console.log('Verified',data.length,'projects,',events.length-1,'steps,',data.filter(r=>r.original).length,'visual reruns,',data.filter(r=>r.corrections.length).length,'with stroke correction');

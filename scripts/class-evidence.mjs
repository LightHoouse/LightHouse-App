// Generate an offline report from measured results. No company or student data.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { redactText } from '../dist/redact.js'
const dir='../demo/class-qa/'
const read=file=>JSON.parse(fs.readFileSync(dir+file,'utf8'))
const optional=file=>fs.existsSync(dir+file)?read(file):null
const {cases}=read('../Lighthouse-201-300/skenario.json')
const {results,stats,version}=read('load.json')
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const num=x=>Number(x).toLocaleString('id-ID')
const image=(file,alt)=>'<img loading="lazy" alt="'+esc(alt)+'" src="data:image/png;base64,'+fs.readFileSync(dir+file).toString('base64')+'">'
const rows=cases.map(p=>{
 const load=results.find(r=>r.id===p.id)
 const guide=optional(p.id+'.guide.json')
 const ai=optional('ai/'+p.id+'.ai.json')
 const labels=p.steps.map(redactText)
 if(guide)assert(guide.id===p.id&&guide.steps===p.steps.length&&guide.name===p.name&&guide.passed)
 if(load)assert(load.steps===p.steps.length&&load.count===load.done&&load.redacted===labels.filter((s,i)=>s!==p.steps[i]).length)
 if(ai)assert(ai.id===p.id&&(!ai.ok||(ai.actual===ai.expected&&ai.total===p.steps.length&&ai.source==='ai')))
 return {...p,load,guide,ai,labels}
})
const panels=fs.readdirSync(dir).filter(f=>/^panel-.*\.json$/.test(f)).map(f=>[f.slice(6,-5),read(f)])
const nGuide=rows.filter(r=>r.guide).length
const nAI=rows.filter(r=>r.ai?.ok).length
const masked=results.filter(r=>r.redacted)
const photos=[
 ['Teks dan perataan',['font-menu','font-24','font-italic','font-original']],
 ['Lebar, ketebalan dan opacity garis',['line-initial','line-changed','line-reset']],
 ['Frame, radius, fill dan efek',['frame-initial','frame-color','frame-effect','frame-shadow-custom','frame-reset']],
 ['Tab Prototype',['prototype']],
 ['Auto Layout, padding, komponen dan dua varian',['auto-layout','padding','component','variant-set','restored']]
]
const controls=panels.flatMap(([,list])=>list)
const ambiguous=controls.filter(row=>row.state==='ambiguous')
const sum=fn=>results.reduce((s,r)=>s+fn(r),0)
const csv=[['ID','Aplikasi','Proyek','Langkah','Dua klien simulasi','Pilihan AI','Langkah target','Langkah AI','Respons AI (ms)','Sesi mahasiswa','Selesai','Label tersamarkan','Kanvas penuh']]
for(const p of rows)csv.push([p.id,p.app,p.name,p.steps.length,p.guide?'Lulus':'Belum terverifikasi',p.ai?.ok?'Cocok':p.ai?'Meleset':'Belum ada',p.ai?.expected,p.ai?.actual,p.ai?.ms,p.load?.count,p.load?.done,p.load?.redacted,'Belum diuji'])
fs.writeFileSync(dir+'hasil.csv','\ufeff'+csv.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n'))
const cell=(value,label)=>'<div><b>'+esc(value)+'</b>'+esc(label)+'</div>'
const html=`<!doctype html><html lang="id"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Uji kelas Lighthouse</title>
<style>body{font:16px/1.55 system-ui;color:#143044;background:#f3f6f8;margin:0 auto;padding:24px;max-width:1040px}h1{font-size:clamp(27px,4vw,42px);line-height:1.2}h2{font-size:22px}section,details,.grid div{background:white;padding:16px;border:1px solid #dce4ec;border-radius:12px;margin:12px 0}summary{cursor:pointer;font-weight:650}img{display:block;max-width:100%;margin:14px auto}table{border-collapse:collapse;width:100%}th,td{text-align:left;border-bottom:1px solid #e4ebf1;padding:8px}b{font-size:26px;color:#087363;display:block}small{color:#416174}input,select{font:inherit;padding:10px;max-width:100%;border-radius:6px;border:1px solid #9bb2bc}mark{background:#ffedbe}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px}section{overflow:auto}li{padding:3px}</style>
<small>LIGHTHOUSE ${esc(version)} · WINDOWS · SATU LAPTOP</small><h1>Uji kelas dan panduan 201–300</h1>
<div class=grid>${cell(nGuide+'/100','Alur dua klien')}${cell(nAI+'/100','Pilihan langkah AI tepat')}${cell(results.length+'/100','Uji beban kelas')}${cell(num(sum(r=>r.count*r.steps)),'Langkah diterima')}</div>
<p>Dua profil Lighthouse memakai kontrol simulasi untuk memeriksa urutan panduan dan posisi kursor. AI produksi menjawab satu pertanyaan terarah per proyek dengan nama langkah yang disebutkan. Uji beban memakai klien HTTP, backend lokal dan dashboard asisten asli. Ketiganya terpisah. Hasil ini belum memverifikasi gambar akhir di Figma atau Paint untuk tiap proyek.</p>
<section><h2>Pengiriman progres serentak</h2>
<table><thead><tr><th>Mahasiswa</th><th>Proyek</th><th>Permintaan</th><th>Median</th><th>P95</th><th>Maks.</th></tr></thead><tbody>${[30,40,50].map(n=>{
 const s=stats['follow-'+n]
 return s?'<tr><td>'+n+'</td><td>'+results.filter(r=>r.count===n).length+'</td><td>'+num(s.requests)+'</td><td>'+s.median+' ms</td><td>'+s.p95+' ms</td><td>'+s.max+' ms</td></tr>':''
}).join('')}</tbody></table><p>Setiap permintaan berisi maksimal 10 langkah. P95 menunjukkan waktu yang mencakup 95% permintaan. Uji ini tidak mengukur latensi internet, MQTT, atau AI serentak.</p>
${[30,40,50].map(n=>fs.existsSync(dir+'class-'+n+'.png')?'<details><summary>Dashboard '+n+' mahasiswa</summary>'+image('class-'+n+'.png','Dashboard kelas '+n)+'</details>':'').join('')}</section>
<section><h2>Figma di Windows</h2>
<p>Uji visual terpisah di halaman QA dengan mouse dan keyboard. Buka tiap bagian untuk membandingkan gambar. Tab Prototype diperiksa sampai panel terbuka. Navigasi dan animasi belum diuji.</p>
${photos.map(([title,files])=>'<details><summary>'+title+'</summary>'+files.filter(file=>fs.existsSync(dir+file+'.png')).map(file=>image(file+'.png',file)).join('')+'</details>').join('')}
<h3>Pencocokan kontrol</h3>
<p>Dua pembacaan UI Automation dibandingkan lewat pencocokan nama, peran dan posisi Lighthouse. Kontrol yang cocok belum tentu sudah diklik atau menghasilkan perubahan visual. Setiap tampilan dihitung terpisah. ${controls.filter(r=>r.state==='matched').length} dari ${controls.length} kemunculan cocok secara unik. ${ambiguous.length} ambigu karena nama dan peran berulang. Nama terkait meliputi ${esc([...new Set(ambiguous.map(r=>r.name))].join(', '))}.</p>
${panels.map(([name,entries])=>'<details><summary>'+esc(name)+' · '+entries.filter(r=>r.state==='matched').length+'/'+entries.length+' cocok</summary><ul>'+entries.map(e=>'<li>'+esc(e.name)+' · '+esc(e.role)+' · '+esc(e.state)+'</li>').join('')+'</ul></details>').join('')}</section>
<h2>Rincian per proyek</h2><p>Filter privasi menyamarkan ${sum(r=>r.redacted)} label pada ${masked.length} proyek. Langkah ini ditandai kuning. Periksa nilai warna di panduan sebelum memakainya untuk mengajar.</p>
<input type=search id=q placeholder="Cari ID, proyek, kontrol" aria-label="Pencarian"> <select id=f aria-label="Filter"><option value="">Semua</option><option>Figma</option><option>Paint</option><option>Tersamarkan</option><option>AI meleset</option></select>
<main>${rows.map(p=>`<details data-filter="${p.app} ${p.load?.redacted?'Tersamarkan':''} ${p.ai&&!p.ai.ok?'AI meleset':''}"><summary>${p.id} · ${p.app} · ${esc(p.name)} · ${p.steps.length} langkah</summary>
<p>${esc(p.topic)} · Dua klien ${p.guide?'lulus':'belum terverifikasi'} · Kelas ${p.load?p.load.done+'/'+p.load.count:'belum diuji'}</p>
<p>AI ${p.ai?esc(p.ai.actual)+' / target '+p.ai.expected+' · '+p.ai.ms+' ms':'belum diuji'}</p>
<p>${esc(p.ai?.question)}<br>${esc(p.ai?.explanation)}</p>
<ol>${p.steps.map((s,i)=>'<li>'+(p.labels[i]!==s?'<mark>'+esc(s)+' → '+esc(p.labels[i])+'</mark>':esc(s))+'</li>').join('')}</ol><p>Target visual yang perlu diuji — ${esc(p.expected)}</p></details>`).join('')}</main>
<script>const q=document.querySelector('#q'),f=document.querySelector('#f');q.oninput=f.onchange=()=>{const term=q.value.trim().toLowerCase();for(const d of document.querySelectorAll('main details')){const hit=/^[23][0-9]{2}$/.test(term)?d.querySelector('summary').textContent.startsWith(term+' '):d.textContent.toLowerCase().includes(term);d.hidden=!d.dataset.filter.includes(f.value)||!hit}}</script></html>`
fs.writeFileSync(dir+'Lighthouse-QA.html',html)
console.log({nGuide,nAI,load:results.length,total:sum(r=>r.steps*r.count),masked:masked.length})

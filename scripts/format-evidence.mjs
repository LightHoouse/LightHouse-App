import fs from 'node:fs'
import path from 'node:path'
const [root,...dirs]=process.argv.slice(2)
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const reports=dirs.map(dir=>{
 const folder=path.join(root,dir)
 const ev=JSON.parse(fs.readFileSync(path.join(folder,'events.json')))
 const get=k=>ev.find(([t])=>k===t)?.[1]
 const rows=ev.filter(([t,name])=>(t==='student'||t==='observed')&&typeof name==='string')
 const student=get('dashboard')?.[0]
 const count=get('recorded')??0
 const pass=count>0&&get('source')==='ai'&&!get('error')&&rows.length===count&&student?.completed===count&&student?.progress===1&&student?.status==='done'
 const pictures=fs.readdirSync(folder).filter(f=>/^step-\d+\.png$/.test(f)).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))
 const images=['before.png','guide.png',...pictures,'chat.png','dashboard.png'].filter(f=>fs.existsSync(path.join(folder,f)))
 return `<article><h2>${escape(dir)} · ${pass?'Selesai':'Terhenti'}</h2>
 <p>${ev.filter(([t,v])=>['owner','student'].includes(t)&&v?.version).map(([t,v])=>escape((t==='owner'?'Asisten':'Mahasiswa')+' '+v.version+(v.packaged?' (.exe)':' (sumber)'))).join(' · ')}</p>
 <p>Rekaman asisten ${count} langkah · Dashboard ${student?.completed??0}/${count} · Sumber panduan awal ${escape(get('source')??'belum terkonfirmasi')}</p>
 ${get('error')?'<p>'+escape(get('error').split('\n')[0])+'</p>':''}
 <ol>${rows.map(([,name,x,y,a,b])=>'<li>'+escape(name)+' ('+x+', '+y+') '+(a==null?'':(a?'aktif':'mati')+' → '+(b?'aktif':'mati'))+'</li>').join('')}</ol>
 <p>${escape(get('chat')??'')}</p>
 ${images.map(f=>'<figure><figcaption>'+escape(f)+'</figcaption><img alt="'+escape(f)+'" src="data:image/png;base64,'+fs.readFileSync(path.join(folder,f)).toString('base64')+'"></figure>').join('')}
 </article>`
})
fs.writeFileSync(path.join(root,'Lighthouse.html'),`<!doctype html><html lang=id><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Lighthouse · Bukti uji format</title>
<style>body{margin:auto;padding:24px;max-width:1080px;font:16px/1.5 system-ui;background:#f4f7fb;color:#16334a}article{margin:24px 0;background:white;border-radius:16px;padding:24px}figure{margin:16px 0}img{max-width:100%}figcaption{color:#146d66}p{white-space:pre-line}</style>
<h1>Lighthouse · Uji kontrol teks</h1>
<p>Dua klien desktop di satu laptop. Asisten merekam klik pada teks yang sudah dipilih. AI produksi memulai panduan. Skrip mengklik posisi kursor Lighthouse dan aplikasi mahasiswa mendeteksi klik. Angka dashboard hanya berlaku untuk langkah yang terekam pada sesi itu. Uji ini mencakup bagian dari skenario, bukan seluruh proyek 201–300.</p>${reports.join('')}</html>`)

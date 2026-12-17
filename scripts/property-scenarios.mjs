// Run from app with node scripts/property-scenarios.mjs
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cases = []
const colors = ['164E63','4338CA','9F1239','166534','854D0E']
const variants = [
  ['Masuk kelas','Akses ruang','Kode kelas','Lanjut'],
  ['Nota transaksi','Pembayaran','Rp 85.000','Unduh'],
  ['Galeri foto','Album Juni','12 foto','Lihat'],
  ['Tiket kereta','Bandung','KA 102','Pilih'],
  ['Janji dokter','Poli mata','09.30 WIB','Pesan']
]
const suites = [
  ['Tipografi', 'Judul undangan|Nominal utama|Sampul album|Papan tujuan|Nama poli', [
    'Pilih Judul|Font family → Inter|Font style → Italic|Font size → 32|Letter spacing → 2%|Line height → 44|Text alignment → Right|Text alignment → Center|Pilih Detail|Font style → Bold|Text decoration → Underline|Text alignment → Center',
    'Judul miring di tengah dengan tinggi baris 44. Detail tebal bergaris bawah. Kotak keduanya tidak berpindah.']],
  ['Perataan teks','Petunjuk masuk|Catatan kasir|Deskripsi album|Syarat perjalanan|Instruksi pasien', [
    'Pilih Detail|Text resizing → Fixed size|H → 108|Font size → 16|Line height → 22|Ganti isi Detail dengan “{d}. Periksa kembali informasi ini sebelum melanjutkan ke halaman berikutnya. Simpan salinan untuk keperluan pribadi.”|Text alignment → Left|Text alignment → Right|Text alignment → Justify|Vertical alignment → Bottom|Vertical alignment → Middle|Pilih Judul|Text alignment → Left',
    'Paragraf rata kiri-kanan kecuali baris terakhir dan berada di tengah vertikal. Judul rata kiri.']],
  ['Posisi objek','Indikator modul|Tahap pembayaran|Navigasi foto|Status transit|Urutan antrean', [
    'Buat Ellipse A 24×24 di (48,212)|Fill A → #{c}|Duplikasi A menjadi B|X B → 130|Y B → 220|Duplikasi B menjadi C|X C → 288|Y C → 208|Pilih A, B dan C di Layers|Align top|Distribute horizontal spacing|Pilih B|H → 32|Pilih A, B dan C|Align bottom|Align vertical centers',
    'Pusat ketiga titik segaris horizontal, jarak tepi sama dan B lebih tinggi 8 px.']],
  ['Ukuran dan rotasi','Kartu pelajar|Stempel lunas|Bingkai foto|Label bagasi|Kartu pasien', [
    'Buat Rectangle Tag di (100,196) ukuran 100×48|Fill → #{c}|Matikan penguncian rasio jika aktif lalu isi W → {w}|H → 56|Corner radius → 12|Independent corners → aktif|Top left → 0|Bottom right → 0|Rotation → {r}°|Opacity → 80%|Pilih Tag dan Judul|Align horizontal centers',
    'Tag miring {r}°, dua sudut berlawanan tajam. Pusat horizontal Tag dan Judul sama.']],
  ['Fill dan gradient','Pita kelas|Pita struk|Pita koleksi|Pita peron|Pita jadwal', [
    'Buat Rectangle Pita di (32,196) ukuran 336×60|Buka swatch Fill|Tipe → Linear gradient|Pilih stop pertama|Hex → #{c}|Pilih stop terakhir|Hex → E0F2FE|Alpha stop terakhir → 100%|Tutup editor warna|Corner radius → 14|Tambah Stroke|Stroke → #{c}|Weight → 2|Position → Inside',
    'Pita bergradasi dari warna tema ke biru muda, garis tepi 2 px berada di dalam dan sudut membulat.']],
  ['Efek','Kartu tugas|Bukti bayar|Thumbnail|Kartu rute|Kartu konsultasi', [
    'Buat Rectangle Ubin di (48,198) ukuran 304×52|Fill → E2E8F0|Corner radius → 16|Tambah Effects → Drop shadow|Buka pengaturan Drop shadow|Y → 6|Blur → 12|Tutup pengaturan|Tambah efek kedua → Inner shadow|Buka pengaturan Inner shadow|Blur → 4|Tutup pengaturan|Matikan visibilitas Drop shadow|Nyalakan kembali Drop shadow',
    'Ada bayangan luar di bawah dan bayangan di sisi dalam. Hanya bayangan luar hilang saat dimatikan.']],
  ['Blur dan transparansi','Avatar siswa|Segel nota|Sorotan foto|Penanda transit|Avatar dokter', [
    'Buat Ellipse Halo 64×64 di (168,192)|Fill → #{c}|Tambah Effects → Layer blur|Atur Blur → 8|Tutup pengaturan|Opacity → 55%|Duplikasi Halo menjadi Inti|Hapus efek pada Inti|Opacity → 100%|W → 40|H → 40|X → 180|Y → 204',
    'Inti tajam tepat di tengah lingkaran buram, efek pada Halo tetap aktif.']],
  ['Layers','Identitas peserta|Kode pembayaran|Tanda air|Nomor kursi|Kode antrean', [
    'Pilih Judul dan Detail|Group selection|Rename group → Info {d}|Lock group|Klik area Judul di kanvas|Pilih grup lewat Layers|Unlock group|Hide group|Show group|Pilih grup Info {d}|Ungroup|Pilih Detail|Rename → Nilai {d}|Text alignment → Right',
    'Klik tidak mengedit grup terkunci. Kedua teks kembali terlihat sebagai saudara. Hanya Nilai rata kanan.']],
  ['Auto Layout horizontal','Pilihan sesi|Jenis pembayaran|Filter album|Kelas kursi|Jenis layanan', [
    'Buat teks auto width “{a}” di (40,206)|Font size → 16|Buat teks auto width “Batal” di (220,206)|Font size → 16|Pilih dua teks baru|Add auto layout|Direction → Horizontal|Gap → {g}|Horizontal padding → 16|Vertical padding → 10|Width → Hug contents|Height → Hug contents|Tambah Fill → E0F2FE|Corner radius → 20|Ganti teks Batal menjadi “Kembali”',
    'Dua label sebaris. Wadah melebar mengikuti Kembali dengan gap {g} px dan padding kiri kanan 16 px.']],
  ['Auto Layout vertikal','Ringkasan modul|Rincian biaya|Metadata foto|Rincian rute|Rincian resep', [
    'Pilih Judul dan Detail|Add auto layout|Direction → Vertical|W wadah → 336|Height → Hug contents|Gap → {g}|Horizontal padding → 16|Vertical padding → 12|X wadah → 32|Y wadah → 32|Pilih Judul|Width → Fill container|Pilih Detail|Width → Fill container|Pilih wadah|W → 300',
    'Lebar dua anak berubah menjadi 268 px. Urutan Judul lalu Detail dan gap {g} px tetap.']],
  ['Komponen','Tombol masuk|Tombol cetak|Tombol buka|Tombol beli|Tombol daftar', [
    'Buat teks auto width “{a}” di (40,206)|Font size → 16|Add auto layout|Horizontal padding → 16|Vertical padding → 8|Tambah Fill → E0F2FE|Rename wadah → Aksi {d}|Create component|Tarik instance dari Assets ke (220,206) dalam frame|Ganti teks instance jadi “Batal”|Pilih komponen utama|Corner radius → 16|Fill → DCFCE7|Pilih instance',
    'Instance mewarisi warna hijau muda dan radius 16 sambil mempertahankan teks Batal. Label utama tetap {a}.']],
  ['Variants','Status kehadiran|Status transfer|Status unggah|Status tiket|Status kunjungan', [
    'Buat Rectangle Status 84×32 di (48,198)|Fill → #{c}|Corner radius → 16|Create component|Rename → Status {d}|Add variant|Ubah nama properti varian menjadi Kondisi|Pilih varian pertama|Kondisi → Aktif|Pilih varian kedua|Kondisi → Redup|Opacity → 40%|Tarik instance Status dari Assets ke (246,212) di frame awal|Kondisi instance → Redup|Kondisi instance → Aktif',
    'Instance meredup lalu kembali pekat tanpa berpindah. Set memiliki dua nilai Kondisi.']],
  ['Prototype','Buka kelas|Buka bukti|Buka album|Buka tiket|Buka jadwal', [
    'Pilih frame awal|Duplikasi frame ke kanan di luar frame awal|Rename salinan → Tujuan {d}|Pilih Judul salinan|Ganti teks menjadi “{a} berhasil”|Pilih Detail frame awal|Buka tab Prototype|Tarik konektor Detail ke frame Tujuan|Trigger → On click|Action → Navigate to frame Tujuan|Animation → {anim}|Duration → {ms} ms|Tutup dialog interaksi|Pilih frame awal|Buka Preview dari frame awal|Klik teks {d} di Preview',
    'Preview berpindah ke judul “{a} berhasil” dengan transisi {anim}. Frame awal tetap menampilkan judul semula.']],
  ['Constraints','Header kelas|Header invoice|Header album|Header tiket|Header pasien', [
    'Pilih Judul|Horizontal constraints → Left and right|Vertical constraints → Top|Pilih Detail|Horizontal constraints → Center|Vertical constraints → Top|Buat Ellipse 24×24 di (344,240)|Fill → #{c}|Horizontal constraints → Right|Vertical constraints → Bottom|Pilih frame awal|W → {wide}|H → 380',
    'Judul tetap berjarak 32 px dari kedua sisi. Detail tetap di tengah. Lingkaran berjarak 32 px dari kanan dan 36 px dari bawah.']],
  ['Mask','Lencana kelas|Logo toko|Foto profil|Logo operator|Logo klinik', [
    'Buat Ellipse Mask 72×72 di (164,192)|Fill → D9D9D9|Buat Rectangle Dasar 100×80 di (150,188)|Fill → #{c}|Buat Rectangle Strip 120×16 di (140,220)|Fill → FFFFFF|Pilih Mask, Dasar dan Strip|Use as mask|Pilih Strip lewat Layers|Rotation → {r}°|Pilih Dasar lewat Layers|Opacity → 85%',
    'Lencana bulat memotong ujung strip miring dan persegi. Judul serta Detail tidak ikut terpotong.']],
  ['Tombol dan teks','Masuk kelas lengkap|Simpan nota|Bagikan album|Konfirmasi kursi|Buat janji', [
    'Buat teks auto width “{a}” di (120,200)|Font family → Inter|Font style → Bold|Font size → 18|Text alignment → Center|Fill teks → FFFFFF|Add auto layout|W wadah → 240|H wadah → 56|Alignment wadah → Center center|X → 80|Y → 200|Corner radius → 16|Tambah Fill wadah → #{c}|Tambah Effects → Drop shadow|Pilih teks tombol|Ganti isi menjadi “{a} sekarang”',
    'Tombol berbayang berukuran 240×56, sudut 16 px. Label putih tebal tetap tepat di tengah setelah diperpanjang.']]
]
const base = [
  'Pilih Frame di toolbar','Tarik frame di area kosong','Rename frame → {name}','W frame → 400','H frame → 300','Fill frame → FFFFFF',
  'Pilih Text di toolbar','Tarik kotak teks Judul dari (32,32) ke (368,88)','Ketik “{title}” lalu akhiri edit','Rename layer → Judul','Font family → Inter','Font size → {size}','Font style → Bold','Text alignment → Center','Vertical alignment → Middle','Fill teks → #{c}',
  'Pilih Text di toolbar','Tarik kotak teks Detail dari (32,100) ke (368,148)','Ketik “{d}” lalu akhiri edit','Rename layer → Detail','Font family → Inter','Font size → 18','Font style → Regular','Fill teks → 1E293B','Text alignment → Center'
]
function add(app, topic, name, vars, actions, check) {
  const expand = s => s.replace(/\{(\w+)\}/g, (_,key) => vars[key] ?? assert.fail(key))
  const steps = actions.map(expand)
  const id = 201 + cases.length
  assert(steps.length >= 30 && steps.length <= 60 && steps.every(s=>s.trim()), String(id))
  cases.push({id, app, topic, name, steps, expected:expand(check), status:'Belum diuji'})
}
for (const [topic,names,[actions,check]] of suites) {
  variants.forEach(([context,title,d,a],i)=>{
    const name = context + ' / ' + names.split('|')[i]
    const vars = {name,title,d,a,c:colors[i],size:24+i*2,w:140+i*12,r:[8,-12,15,-18,20][i],
      g:8+i*2,wide:480+i*20,anim:i%2?'Smart animate':'Dissolve',ms:200+i*50}
    add('Figma',topic,name,vars,[...base,...actions.split('|')],check)
  })
}
const paint = [
  ['Format teks','Pilih Text|Tarik kotak (100,290)–(700,390)|Font → Arial|Ukuran → 24|Aktifkan Italic|Aktifkan Underline|Rata kanan|Ketik “{a}”|Pilih seluruh teks dalam kotak|Rata tengah|Matikan Italic|Klik di luar kotak',
   'Baris ketiga berada di tengah, bergaris bawah dan tegak. Judul tetap tebal dan detail tetap rata kiri.'],
  ['Kuas dan warna','Pilih Brushes → Calligraphy brush|Pilih Size terkecil|Pilih warna {color}|Tarik garis (140,310)–(320,310)|Pilih Brushes → Airbrush|Pilih Size terbesar|Semprot sepanjang (480,310)–(660,310)|Pilih Color picker|Ambil warna dari garis pertama|Pilih Pencil|Tarik garis (320,310)–(480,310)',
   'Goresan kaligrafi dan semprotan memiliki tekstur berbeda. Garis pensil penghubung memakai warna sampel {color}.'],
  ['Crop dan resize','Pilih Select → Rectangle|Seleksi dari (40,40) sampai (760,440) dengan ukuran 720×400|Klik Crop|Buka Resize and skew|Pilih Pixels|Pastikan Maintain aspect ratio aktif|Isi Horizontal → {width}|Konfirmasi OK|Pilih Select → Rectangle|Seleksi seluruh gambar dengan Ctrl+A|Tekan Esc',
   'Kanvas menjadi {width}×{height} px. Bingkai utuh dengan margin simetris dan kedua teks terbaca tanpa distorsi.'],
  ['Rotasi dan refleksi','Pilih Shapes → Right arrow|Pilih Fill → Solid color|Atur warna sekunder → {color}|Tarik panah dalam area (330,282)–(470,342)|Klik luar bentuk|Pilih Select → Rectangle|Seleksi persegi (320,232)–(480,392)|Rotate right 90°|Flip vertical|Rotate left 90°|Klik di luar seleksi',
   'Panah {color} mengarah ke kiri di tengah bawah. Bingkai dan kedua baris teks tetap pada orientasi awal.']
]
const poster = [
  'Pilih Shapes → Rectangle','Outline → Solid color','Fill → No fill','Pilih Size 3 px','Pilih warna utama {color}','Tarik bingkai (60,60)–(740,420)','Klik di luar bingkai',
  'Pilih Text','Tarik kotak judul (100,82)–(700,152)','Font → Arial','Ukuran → {size}','Aktifkan Bold','Rata tengah','Ketik “{title}”','Klik di luar kotak',
  'Pilih Text','Tarik kotak detail (100,164)–(700,222)','Ukuran → 18','Pastikan Bold mati dan pilih Regular bila tersedia','Rata kiri','Pilih warna hitam','Ketik “{d}”','Klik di luar kotak'
]
for (const [topic,actions,check] of paint) {
  variants.forEach(([context,title,d,a],i)=>{
    const vars = {title,d,a,size:24+i*2,color:['biru','merah','hijau','ungu','oranye'][i],width:540+i*36,height:300+i*20}
    add('Paint',topic,context+' / '+topic,vars,[...poster,...actions.split('|')],check)
  })
}
assert.equal(cases.length,100)
assert.equal(cases.filter(x=>x.app==='Figma').length,80)
for (const pick of [x=>x.name,x=>JSON.stringify(x.steps),x=>JSON.stringify(x.steps).replace(/“[^”]*”/g,'').replace(/Rename[^"]*/g,'')]) {
  assert.equal(new Set(cases.map(pick)).size,100)
}
const setup = {
  Figma:'Gunakan halaman QA kosong, zoom 100%, tab Design. Koordinat dihitung dari kiri atas frame. Gunakan panel kanan untuk properti. Lepas kunci rasio saat memasukkan W dan H terpisah. Pilih layer melalui Layers bila tertutup.',
  Paint:'Gunakan Paint Windows 11, kanvas putih baru 800×480 px, zoom 100%, format awal reguler tanpa dekorasi. Koordinat relatif terhadap kanvas. Atur format saat kotak teks masih aktif. Gunakan status bar untuk ukuran seleksi.'
}
const rule = 'Rekam panduan di Lighthouse lalu ikuti dari kanvas baru. Cocokkan target layer, nilai kontrol dan perubahan kanvas tiap langkah. Di Figma cek judul tebal dan rata tengah sebelum mengubah Detail. Di Paint cek judul tebal di tengah dan detail hitam rata kiri. Simpan bukti sebelum dan sesudah serta progres akhir asisten. Tandai gagal jika target salah, langkah hilang, hasil berbeda atau progres belum 100%. Catat kontrol yang tidak tersedia sebagai terblokir.'
const out = fileURLToPath(new URL('../../demo/Lighthouse-201-300/',import.meta.url))
mkdirSync(out,{recursive:true})
const rows = cases.flatMap(x=>x.steps.map((s,i)=>[x.id,x.app,x.topic,x.name,i+1,s,i===0?setup[x.app]:'',i===x.steps.length-1?x.expected:'',x.status,'']))
const csv = [['ID','Aplikasi','Fokus','Proyek','No','Aksi','Persiapan','Hasil akhir','Status','Catatan'],...rows]
writeFileSync(out+'aksi.csv','\ufeff'+csv.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n'))
const json = JSON.stringify({setup,rule,cases},null,2)
writeFileSync(out+'skenario.json',json)
writeFileSync(out+'Lighthouse-201-300.html',readFileSync(new URL('property-scenarios.html',import.meta.url),'utf8').replace('/*DATA*/',()=>json))
for (const app of ['Figma','Paint']) {
  const lengths = cases.filter(x=>x.app===app).map(x=>x.steps.length)
  console.log(app,lengths.length,Math.min(...lengths),Math.max(...lengths),lengths.reduce((a,b)=>a+b))
}
console.log(rows.length)


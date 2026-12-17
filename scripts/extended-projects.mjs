import { projects, scenes } from './drawing-projects.mjs';
import { recordingFor } from './project-desktop.mjs';
import assert from 'node:assert/strict';

const shape = tool => (x,y,w,h) => ({tool,x,y,w,h});
const r=shape('Rectangle'), l=shape('Line'), o=shape('Oval'), t=shape('Triangle');
const subjects = [
  ['Bus', [r(210,425,580,178), o(275,565,82,82),o(640,565,82,82),r(245,455,90,62),r(360,455,90,62),r(475,455,90,62),r(630,449,95,123),l(673,450,0,120)]],
  ['Kapal', [l(215,565,578,0),l(215,565,90,91),l(305,656,405,0),l(710,656,83,-91),r(380,490,215,75),t(430,403,102,84),o(421,509,35,35),o(516,509,35,35)]],
  ['Jam meja', [o(388,426,224,216),t(385,627,64,48),t(551,627,64,48),l(500,534,-64,-40),l(500,534,57,-72),o(489,523,22,22),r(462,400,76,20)]],
  ['Kamera', [r(314,457,372,183),o(430,478,142,142),o(457,505,88,88),r(440,413,121,44),r(333,433,55,24),o(606,481,38,38),l(320,533,100,0),l(580,533,100,0)]],
  ['Piala', [r(402,417,196,116),o(431,483,138,102),r(476,584,48,49),r(410,633,180,34),o(335,431,68,76),o(598,431,68,76),{...r(456,435,88,90),tool:'Five-point star'}]],
];
const paint=scenes.flatMap(([scene, background])=>subjects.map(([subject,parts])=>({
  name:subject+' di '+scene,app:'Paint',objects:[...background,...parts],
})));
const text=(text,x,y,w=220)=>({...r(x,y,w,35),tool:'Text',text});
const repeat=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).flat();
const domains=['Energi','Suhu','Langkah','Tidur','Bacaan','Air','Latihan','Tabungan','Belajar','Penjualan'];
const figma=domains.flatMap((topic,i)=>{
 const n=4+i%3, h=95+i*13;
 const header=[shape('Frame')(20,20,960,660),text(topic,70,65),l(70,117,850,0)];
 const screens=[
   ['Grafik mingguan',[text('Minggu ini',70,150),l(110,565,760,0),l(110,210,0,355),
     ...repeat(7,k=>{const v=50+(37*k+21*i)%258;return r(148+k*98,565-v,55,v)})]],
   ['Target harian',[text('Target hari ini',80,164),r(80,232,790,36),r(80,300,210+56*i,49),
     o(90,410,114,114),text(String(25+i*7)+' persen',264,455),l(80,565,790,0),text('Ubah target',80,598)]],
   ['Perbandingan',[text('Sebelumnya',126,165),text('Sekarang',570,165),l(483,154,0,453),
     r(124,560-h,235,h),r(571,560-(330-h),235,330-h),l(92,560,790,0),text('Ringkasan',96,600)]],
   ['Riwayat',[text('Riwayat',75,147),...repeat(n,k=>[o(80,215+k*68,36,36),
     r(155,219+k*68,184+(k*83+i*47)%380,22),l(74,267+k*68,805,0)])]],
   ['Tren bulanan',[text('Per bulan',75,149),l(84,573,810,0),...repeat(6,k=>{
     const y=j=>250+(i*29+j*59)%236;
     return l(112+k*118,y(k),118,y(k+1)-y(k));
   }),text('Januari',82,600),text('Juli',795,600,106)]],
 ];
 return screens.map(([name,parts])=>({name:topic+' / '+name,app:'Figma',
   objects:[...header,...parts].map(a=>a.tool==='Oval'?{...a,tool:'Ellipse'}:a)}));
});
export const allProjects=[...projects,...figma,...paint].map((p,i)=>({...p,id:i+1}));
const signatures=new Set();
for(const p of allProjects){
  const {steps}=recordingFor(p);
  assert(steps.length>=20,p.name+' only '+steps.length);
  signatures.add(JSON.stringify(steps.map(({event,target,motion,key})=>[event,target.name,motion,key])));
  for(const a of p.objects)assert(a.x+a.w<=1000&&a.y+a.h<=700&&a.x+a.w>=0&&a.y+a.h>=0,p.name);
}
assert.equal(signatures.size,200);

const svg = document.getElementById('canvas');
const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text != null) node.textContent = text;
  return node;
}
function addBadge(x, y, label) {
  const w = Math.max(40, label.length * 7 + 14);
  x = Math.max(w / 2, Math.min(x, window.innerWidth - w / 2));
  y = Math.max(10, Math.min(y, window.innerHeight - 10));
  svg.append(
    el('rect', { class: 'tag-bg', x: x - w / 2, y: y - 10, width: w, height: 20, rx: 6, ry: 6 }),
    el('text', { class: 'tag-text', x, y }, label),
  );
}
let markers;
function renderMarkers() {
  svg.replaceChildren();
  const {start,end,path}=markers??{};
  if(start&&end){
    const points=(path?.length ? path : [start,end]).map(p=>p.x+','+p.y).join(' ');
    svg.append(el('polyline',{class:'guide-line',fill:'none','stroke-linejoin':'round',points}));
  }
  if(start){
    svg.append(el('circle',{class:'pt-start',cx:start.x,cy:start.y,r:7}));
    addBadge(start.x,start.y-20,'Start');
  }
  if(end){
    svg.append(el('circle',{class:'pt-end-ring',cx:end.x,cy:end.y,r:10}),el('circle',{class:'pt-end-core',cx:end.x,cy:end.y,r:3.5}));
    addBadge(end.x,end.y+22,'End');
  }
}
window.addEventListener('resize',renderMarkers);
window.lighthouse?.onMarker?.(data=>{markers=data;renderMarkers();});

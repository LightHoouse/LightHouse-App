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
  svg.append(
    el('rect', { class: 'tag-bg', x: x - w / 2, y: y - 10, width: w, height: 20, rx: 6, ry: 6 }),
    el('text', { class: 'tag-text', x, y }, label),
  );
}
window.lighthouse?.onMarker?.((data) => {
  svg.replaceChildren();
  if (!data || ![data.sx, data.sy, data.ex, data.ey].every(Number.isFinite)) return;
  const { sx, sy, ex, ey } = data;
  svg.append(
    el('line', { class: 'guide-line', x1: sx, y1: sy, x2: ex, y2: ey }),
    el('circle', { class: 'pt-start', cx: sx, cy: sy, r: 7 }),
    el('circle', { class: 'pt-end-ring', cx: ex, cy: ey, r: 10 }),
    el('circle', { class: 'pt-end-core', cx: ex, cy: ey, r: 3.5 }),
  );
  addBadge(sx, sy - 20, 'Mulai');
  addBadge(ex, ey + 22, 'Akhir');
});

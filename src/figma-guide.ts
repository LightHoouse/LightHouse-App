type Snapshot = { elements?: { name?: string; boundsNorm?: number[]; checkedValue?: boolean | null; selected?: boolean | null; role?: string }[]; visibleNames?: string[] };

export function figmaZoom(snapshot?: Snapshot): number | undefined {
  for (const label of [...(snapshot?.visibleNames ?? []), ...(snapshot?.elements ?? []).map(e => e.name)]) {
    const m = label?.match(/^([\d.]+)%,? zoom and view options$/i);
    if (m && Number(m[1]) > 0) return Number(m[1]);
  }
}

export function isFigma(step: any): boolean {
  return /^figma(?:\.exe)?$/i.test(step?.window?.process ?? step?.process ?? step?.app ?? '');
}

export function drawingPlan(steps: any[]): boolean {
  return steps.some(s => isFigma(s) && s.event === 'dragDrop');
}

// The bridge appends the selected shape's dimensions to post-drag labels.
// Old recordings have only the pointer path, which cannot recover snapped sizes.
export function recordedSize(step: any) {
  if (!isFigma(step) || step.event !== 'dragDrop' || step.target?.automationId !== 'react-page') return;
  const post: Snapshot | undefined = step.capture?.postState;
  const label = post?.visibleNames?.at(-1);
  const match = label?.match(/^Figma size (Rectangle|Ellipse|Polygon|Star|Line|Arrow) ([0-9]{1,7}(?:\.[0-9]{1,4})?) ([0-9]{1,7}(?:\.[0-9]{1,4})?)(?: X(-?\d{1,7}(?:\.\d{1,4})?) Y(-?\d{1,7}(?:\.\d{1,4})?))?$/);
  if (match) return { label, tool: match[1], width: match[2], height: match[3], x: match[4], y: match[5] };
}

// A color picker drag can also be reported as react-page. Only infer a
// drawing tool from the current toolbar or an uninterrupted selection.
export function shapeTool(step: any, steps: any[]): string | undefined {
  if (!isFigma(step) || step.event !== 'dragDrop' || step.target?.automationId !== 'react-page') return;
  const pre = step.capture?.preState;
  if ([pre, step.capture?.postState].some(state => state?.elements?.some((e: any) => e.name === 'Color picker reticle'))) return;
  const shape = /^(Rectangle|Ellipse|Polygon|Star|Line|Arrow)$/i;
  const active = pre?.elements?.find((e:any) => shape.test(e.name) &&
    e.role !== 'RadioButton' && (e.checkedValue || e.selected));
  if (active) return active.name;
  for (let i = steps.findIndex(s => s === step || (step.stepId && s.stepId === step.stepId)) - 1; i >= 0; i--) {
    const prev = steps[i];
    if (!isFigma(prev) || prev.event !== 'scroll') {
      if (isFigma(prev) && prev.event === 'click' && shape.test(prev.target?.name)) return prev.target.name;
      break;
    }
  }
}

export function drawingBlocker(step: any, tool: string, live: Snapshot): string | undefined {
  const wanted = figmaZoom(step.capture?.preState) ?? figmaZoom(step.capture?.postState);
  const current = figmaZoom(live);
  if (wanted && (!current || Math.abs(wanted - current) > 0.5)) {
    return 'Set Figma zoom to ' + wanted + '% before drawing ' + tool +
      (current ? ' (currently ' + current + '%).' : '. Open the Design panel so zoom is visible.') +
      ' Pan the canvas to align the drawing with the start marker.';
  }
  if (!live.elements?.some(e => e.name === tool && (e.checkedValue || e.selected) && e.role !== 'RadioButton')) {
    return 'Select ' + tool + ' in Figma Shape tools before dragging. Close the menu after selecting it.';
  }
}

// The guide cursor can jump to a question's answer. It is never evidence
// that the student has completed the intervening drawing steps.
export function firstMissing(steps: { stepId: string }[], completed: string[] = []): number {
  const seen = new Set(completed);
  const at = steps.findIndex(s => !seen.has(s.stepId));
  return at === -1 ? steps.length : at;
}

// The Hue slider moves with the picker. Use its normalized bounds as a
// reference frame so this works with both panel-local and page-local traces.
export function pickerMotion(step: any, live: Snapshot) {
  if (!isFigma(step) || step.event !== 'dragDrop' || !step.motion) return;
  const before: Snapshot | undefined = step.capture?.preState;
  if (!before?.elements?.some(e => e.name === 'Color picker reticle')) return;
  const anchor = (state: Snapshot) => state.elements?.find(e => e.role === 'Slider' && e.name === 'Hue')?.boundsNorm;
  const from = anchor(before), to = anchor(live);
  const box = step.capture?.details?.bboxNorm;
  if (!to || !live.elements?.some(e => e.name === 'Color picker reticle')) return null;
  if (!from || !box || ![from,to,box].every(b=>b.length===4 && b.every(Number.isFinite) && b[2]>0 && b[3]>0)) return;
  const map = (v:number[]) => [0,1].map(i =>
    to[i] + (box[i] + box[i+2]*v[i] - from[i]) * to[i+2]/from[i+2]);
  const {start,end,points} = step.motion;
  const result = {start:map(start),end:map(end),points:points?.map(map)};
  if ([result.start,result.end,...(result.points ?? [])].some(p=>p.some((n:number)=>!Number.isFinite(n)||n<0||n>1))) return null;
  return result;
}

// A viewport resize changes normalized coordinates, but not Figma document units.
// Use the toolbar's physical scale around the center of the page. Panning is
// independent of display scale and must be checked in document coordinates.
export function shapeMotion(step: any, live: Snapshot) {
  const anchor = (s?: Snapshot) => s?.elements?.find(e =>
    e.name === 'Shape tools' && e.role === 'Button')?.boundsNorm;
  const from = anchor(step.capture?.preState), to = anchor(live);
  const box = step.capture?.details?.bboxNorm;
  if (!from || !to || !box || !step.motion ||
      ![from,to,box].every(b => b.length === 4 && b.every(Number.isFinite) && b[2]>0 && b[3]>0)) return;
  const map = (p: number[]) => [0,1].map(i =>
    0.5 + (box[i] + box[i+2]*p[i] - 0.5) * to[i+2]/from[i+2]);
  const {start,end,points} = step.motion;
  const result = {start:map(start),end:map(end),points:points?.map(map)};
  if ([result.start,result.end,...(result.points ?? [])].some(p=>p.some((n:number)=>!Number.isFinite(n)||n<0||n>1))) return null;
  return result;
}

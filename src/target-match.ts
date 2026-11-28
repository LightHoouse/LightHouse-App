export type TargetSpec = { automationId: string; name: string; controlType: string };
export type SnapshotElement = {
  automationId?: string;
  role?: string;
  name?: string;
  enabled?: boolean;
  selected?: boolean | null;
  checkedValue?: boolean | null;
  expanded?: boolean | null;
  boundsNorm?: number[] | null;
};
export type WindowBounds = { x: number; y: number; width: number; height: number };

const COARSE_ROLES = new Set(['Window', 'Document', 'Pane', 'Custom']);
const INTERACTIVE_ROLES = new Set([
  'Button',
  'ListItem',
  'ToggleButton',
  'CheckBox',
  'RadioButton',
  'MenuItem',
  'TabItem',
  'SplitButton',
  'Hyperlink',
  'ComboBox',
]);

function elementKey(el: SnapshotElement): string {
  const id = (el.automationId || '').trim();
  if (id) return `id:${id}`;
  return `rn:${(el.role || '').trim().toLowerCase()}|${(el.name || '').trim().toLowerCase()}`;
}

export function isCoarseTarget(step: any): boolean {
  const role = String(step?.target?.controlType || '');
  if (COARSE_ROLES.has(role)) return true;
  const bbox = step?.capture?.details?.bboxNorm;
  if (Array.isArray(bbox) && bbox.length === 4 && bbox.every((v: unknown) => typeof v === 'number' && Number.isFinite(v))) {
    const area = bbox[2] * bbox[3];
    if (area >= 0.5 || (bbox[2] >= 0.75 && bbox[3] >= 0.75)) return true;
  }
  return false;
}

/**
 * When a recorded click landed on a coarse container (like "Untitled - Paint" Window)
 * because the app's UIA tree didn't return the inner toolbar button from FromPoint,
 * infer the actual clicked control by diffing preState vs postState elements
 * (e.g. "Rectangle" became selected: true or checkedValue: true).
 */
export function inferActivatedTarget(step: any): TargetSpec | null {
  if (!step || !['click', 'doubleClick', 'rightClick'].includes(String(step.event || ''))) return null;
  if (!isCoarseTarget(step)) return null;
  const post: SnapshotElement[] = Array.isArray(step?.capture?.postState?.elements) ? step.capture.postState.elements : [];
  if (!post.length) return null;
  const pre: SnapshotElement[] = Array.isArray(step?.capture?.preState?.elements) ? step.capture.preState.elements : [];
  const preMap = new Map<string, SnapshotElement>();
  for (const el of pre) preMap.set(elementKey(el), el);

  const candidates: Array<{ score: number; target: TargetSpec }> = [];
  for (const el of post) {
    const name = String(el?.name || '').trim();
    const automationId = String(el?.automationId || '').trim();
    const role = String(el?.role || '').trim();
    if (!name && !automationId) continue;
    const prev = preMap.get(elementKey(el));
    const becameSelected = el.selected === true && prev?.selected !== true;
    const becameChecked = el.checkedValue === true && prev?.checkedValue !== true;
    const becameExpanded = el.expanded === true && prev?.expanded !== true;
    if (!becameSelected && !becameChecked && !becameExpanded) continue;
    let score = becameSelected || becameChecked ? 100 : 50;
    if (INTERACTIVE_ROLES.has(role)) score += 20;
    if (name) score += 10;
    if (automationId) score += 5;
    candidates.push({ score, target: { automationId, name, controlType: role || 'Button' } });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].target;
}

/**
 * Match a target against the student's live UIA snapshot JSON (elements + boundsNorm)
 * and convert its normalized bounds into exact screen coordinates on the student's window.
 */
export function matchStudentElement(
  target: TargetSpec,
  elements: SnapshotElement[] | undefined,
  windowBounds: WindowBounds | null | undefined,
): { bounds: WindowBounds; bboxNorm: number[]; strategy: string } | null {
  if (!Array.isArray(elements) || !elements.length || !windowBounds || windowBounds.width <= 0 || windowBounds.height <= 0) {
    return null;
  }
  const wantId = (target.automationId || '').trim().toLowerCase();
  const wantName = (target.name || '').trim().toLowerCase();
  const wantRole = (target.controlType || '').trim().toLowerCase();
  if (!wantId && !wantName) return null;

  let best: { score: number; area: number; el: SnapshotElement; bboxNorm: number[]; strategy: string } | null = null;
  for (const el of elements) {
    const b = el?.boundsNorm;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(v => typeof v === 'number' && Number.isFinite(v)) || b[2] <= 0 || b[3] <= 0) {
      continue;
    }
    const id = (el.automationId || '').trim().toLowerCase();
    const name = (el.name || '').trim().toLowerCase();
    const role = (el.role || '').trim().toLowerCase();

    let score = 0;
    let strategy = '';
    if (wantId && id && id === wantId) {
      score = 120;
      strategy = 'snapshot-automationId';
    } else if (wantName && name && name === wantName && wantRole && role === wantRole) {
      score = 100;
      strategy = 'snapshot-role-name';
    } else if (wantName && name && name === wantName) {
      score = 85;
      strategy = 'snapshot-name';
    } else if (wantName && name && wantName.length >= 3 && (name.includes(wantName) || wantName.includes(name))) {
      score = 60;
      strategy = 'snapshot-name-partial';
    } else {
      continue;
    }

    if (el.enabled !== false) score += 10;
    if (INTERACTIVE_ROLES.has(el.role || '')) score += 10;
    const area = b[2] * b[3];
    if (area > 0.5) score -= 40;

    if (!best || score > best.score || (score === best.score && area < best.area)) {
      best = { score, area, el, bboxNorm: b, strategy };
    }
  }
  if (!best) return null;
  const [nx, ny, nw, nh] = best.bboxNorm;
  return {
    strategy: best.strategy,
    bboxNorm: best.bboxNorm,
    bounds: {
      x: windowBounds.x + nx * windowBounds.width,
      y: windowBounds.y + ny * windowBounds.height,
      width: Math.max(24, nw * windowBounds.width),
      height: Math.max(24, nh * windowBounds.height),
    },
  };
}

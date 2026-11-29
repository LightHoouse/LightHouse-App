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

  const clickPt: number[] | null = Array.isArray(step?.pointNorm) && step.pointNorm.length === 2 && step.pointNorm.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)) ? step.pointNorm : null;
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
    // Skip newly-rendered checkboxes (e.g. layer "Toggle visibility") that did not exist before the click.
    if (!prev && becameChecked && role === 'CheckBox') continue;
    // When we have the exact click point and element bounds, reject distant side-effects (e.g. sidebar layers).
    if (clickPt && Array.isArray(el.boundsNorm) && el.boundsNorm.length === 4) {
      const [nx, ny, nw, nh] = el.boundsNorm;
      const dx = Math.max(nx - clickPt[0], 0, clickPt[0] - (nx + nw));
      const dy = Math.max(ny - clickPt[1], 0, clickPt[1] - (ny + nh));
      if (Math.hypot(dx, dy) > 0.15) continue;
    }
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

/**
 * Find the currently active/selected tool name from preState (e.g. "Rectangle", "Polygon", "Pencil")
 * so dragDrop instructions can say what shape/tool is being drawn instead of "Drag pada Untitled - Paint."
 */
export function detectActiveTool(step: any): string {
  const pre: SnapshotElement[] = Array.isArray(step?.capture?.preState?.elements) ? step.capture.preState.elements : [];
  for (const el of pre) {
    const name = String(el?.name || '').trim();
    if (!name) continue;
    if (el.selected === true || el.checkedValue === true) {
      if (INTERACTIVE_ROLES.has(String(el.role || ''))) return name;
    }
  }
  return '';
}

/**
 * Returns true when a step is a stray click on a whole Window/Document with no
 * activated UIA control and no recorded pointNorm (e.g. clicking empty canvas to deselect).
 */
export function isMeaninglessCoarseClick(step: any, inferred: TargetSpec | null): boolean {
  if (!step || !['click', 'doubleClick'].includes(String(step.event || ''))) return false;
  if (inferred) return false;
  if (Array.isArray(step.pointNorm) && step.pointNorm.length === 2) return false;
  return isCoarseTarget(step);
}

/**
 * Build a clear Indonesian step instruction for auto-advance steps so the user
 * never sees robotic messages like "Klik Untitled - Paint." or "Drag pada Untitled - Paint."
 */
export function buildStepInstruction(step: any, inferred: TargetSpec | null, fallbackSay: string): string {
  const event = String(step?.event || '');
  if (inferred?.name) {
    return `Pilih ${inferred.name}.`;
  }
  if (event === 'dragDrop') {
    const tool = detectActiveTool(step);
    return tool
      ? `Tarik di kanvas untuk menggambar ${tool} mengikuti arah kursor biru.`
      : 'Tarik di area kerja mengikuti arah kursor biru.';
  }
  if (event === 'keypress') {
    const shortcut = [...(Array.isArray(step?.modifiers) ? step.modifiers : []), step?.key || ''].filter(Boolean).join(' + ');
    if (shortcut) return `Tekan ${shortcut}.`;
  }
  if (fallbackSay && fallbackSay.trim()) return fallbackSay;
  const rawName = String(step?.target?.name || '').trim();
  const targetName = rawName && !isCoarseTarget(step) ? rawName : '';
  if (event === 'scroll') {
    const dir = step?.direction === 'up' ? 'atas' : 'bawah';
    return targetName ? `Scroll ke ${dir} pada ${targetName}.` : `Scroll ke ${dir} mengikuti arah kursor biru.`;
  }
  if (event === 'rightClick') return targetName ? `Klik kanan ${targetName}.` : 'Klik kanan target yang ditunjuk.';
  if (event === 'doubleClick') return targetName ? `Klik dua kali ${targetName}.` : 'Klik dua kali target yang ditunjuk.';
  if (event === 'type') return targetName ? `Ketik pada ${targetName}.` : 'Ketik pada kolom yang ditunjuk.';
  return targetName ? `Klik ${targetName}.` : 'Klik target yang ditunjuk.';
}

function isUndoStep(step: any): boolean {
  if (String(step?.event || '') !== 'keypress') return false;
  const key = String(step?.key || '').toUpperCase();
  const mods = Array.isArray(step?.modifiers) ? step.modifiers.map((m: unknown) => String(m).toLowerCase()) : [];
  return key === 'Z' && (mods.includes('control') || mods.includes('ctrl') || mods.includes('meta'));
}

function isLauncherProcess(processName: string): boolean {
  return /^(searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|explorer)$/i.test(processName || '');
}

/**
 * Plan the entire recorded session ONCE into a clean, accurate step flow:
 * 1. Filter to the active app (skipping Windows Search launcher steps when already inside the app).
 * 2. Prune undone dragDrop actions (a dragDrop followed by Ctrl+Z before the next dragDrop).
 * 3. Before every dragDrop on a coarse canvas, ensure the exact tool active in preState
 *    (e.g. Rectangle, Rounded rectangle, Triangle, Right triangle) is selected right before it,
 *    replacing stray/mistaken clicks (like an accidental Polygon click) and deduplicating repeats.
 */
export function normalizeStepFlow(rawSteps: any[], activeProcess = ''): any[] {
  if (!Array.isArray(rawSteps) || !rawSteps.length) return [];
  const proc = (activeProcess || '').toLowerCase();
  const inApp = proc && !isLauncherProcess(proc)
    ? rawSteps.filter(s => String(s?.window?.process || '').toLowerCase() === proc)
    : [];
  const source = inApp.length ? inApp : rawSteps;

  // Step 1: prune undone drags (dragDrop + subsequent Ctrl+Z before next dragDrop)
  const kept: any[] = [];
  for (const step of source) {
    if (isUndoStep(step)) {
      let lastDragIdx = -1;
      for (let i = kept.length - 1; i >= 0; i--) {
        if (kept[i]?.event === 'dragDrop') { lastDragIdx = i; break; }
      }
      if (lastDragIdx >= 0) {
        // Also drop the immediately preceding tool-select click if it only set up the undone drag
        let cutFrom = lastDragIdx;
        if (cutFrom > 0 && kept[cutFrom - 1]?.event !== 'dragDrop' && isCoarseTarget(kept[cutFrom - 1])) {
          cutFrom -= 1;
        }
        kept.splice(cutFrom);
        continue;
      }
    }
    kept.push(step);
  }

  // Step 2: align tool selection before every coarse dragDrop & drop stray/duplicate coarse clicks
  const planned: any[] = [];
  let lastSelectedTool = '';
  for (let i = 0; i < kept.length; i++) {
    const step = kept[i];
    const inferred = inferActivatedTarget(step);
    if (isMeaninglessCoarseClick(step, inferred)) continue;

    if (step.event === 'dragDrop' && isCoarseTarget(step)) {
      const requiredTool = detectActiveTool(step);
      if (requiredTool) {
        // If previous planned step was a coarse tool-select click for a DIFFERENT tool
        // (e.g. assistant accidentally clicked Polygon before drawing Rounded rectangle),
        // replace it with the tool that was actually used for this dragDrop.
        const prev = planned[planned.length - 1];
        if (prev && prev._forcedTool && prev._forcedTool.toLowerCase() !== requiredTool.toLowerCase()) {
          planned.pop();
          lastSelectedTool = '';
        }
        if (lastSelectedTool.toLowerCase() !== requiredTool.toLowerCase()) {
          planned.push({
            ...step,
            event: 'click',
            motion: null,
            pointNorm: null,
            _forcedTarget: { automationId: '', name: requiredTool, controlType: 'Button' },
            _forcedTool: requiredTool,
          });
          lastSelectedTool = requiredTool;
        }
      }
      planned.push(step);
      continue;
    }

    if (inferred?.name) {
      // Skip duplicate consecutive selection of the exact same tool
      if (lastSelectedTool.toLowerCase() === inferred.name.toLowerCase()) continue;
      // If the very next dragDrop uses a DIFFERENT tool, don't emit this mistaken tool click
      let nextDragTool = '';
      for (let j = i + 1; j < kept.length; j++) {
        if (kept[j]?.event === 'dragDrop') { nextDragTool = detectActiveTool(kept[j]); break; }
        if (inferActivatedTarget(kept[j])?.name) break;
      }
      if (nextDragTool && nextDragTool.toLowerCase() !== inferred.name.toLowerCase()) continue;
      planned.push({ ...step, _forcedTarget: inferred, _forcedTool: inferred.name });
      lastSelectedTool = inferred.name;
      continue;
    }

    if (step.event === 'scroll') {
      const prev = planned[planned.length - 1];
      if (prev && prev.event === 'scroll' && (prev.direction || '') === (step.direction || '') && String(prev.window?.process || '').toLowerCase() === String(step.window?.process || '').toLowerCase()) {
        continue;
      }
    }

    planned.push(step);
  }
  return planned;
}

const FRIENDLY_APPS: Record<string, string> = {
  mspaint: 'Paint',
  code: 'VS Code',
  chrome: 'Google Chrome',
  msedge: 'Microsoft Edge',
  brave: 'Brave',
  firefox: 'Firefox',
  opera: 'Opera',
  vivaldi: 'Vivaldi',
  notepad: 'Notepad',
  figma: 'Figma',
  winword: 'Microsoft Word',
  excel: 'Microsoft Excel',
  powerpnt: 'Microsoft PowerPoint',
  windowsterminal: 'Terminal',
  cmd: 'Command Prompt',
  powershell: 'PowerShell',
};

export function friendlyAppName(processName: string): string {
  const clean = (processName || '').replace(/\.exe$/i, '').trim();
  const key = clean.toLowerCase();
  if (FRIENDLY_APPS[key]) return FRIENDLY_APPS[key];
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'aplikasi';
}

export function cleanBrowserTitle(title: string): string {
  return (title || '')
    .replace(/\s*[-–—|]\s*(Google Chrome|Microsoft Edge|Brave|Mozilla Firefox|Opera|Vivaldi|Arc|Chromium)(\s*[-–—|].*)?$/i, '')
    .trim();
}

export function buildLaunchGuidance(stepWindow: { process?: string; title?: string; url?: string | null }): string {
  const appName = friendlyAppName(stepWindow?.process || '');
  const url = typeof stepWindow?.url === 'string' ? stepWindow.url.trim() : '';
  const pageTitle = cleanBrowserTitle(stepWindow?.title || '');
  if (url) {
    return `${appName} belum terbuka. Buka browser dan kunjungi ${url} dulu, lalu tekan Alt+L lagi.`;
  }
  if (/^(chrome|msedge|brave|firefox|opera|vivaldi|arc)$/i.test((stepWindow?.process || '').replace(/\.exe$/i, '')) && pageTitle) {
    return `${appName} belum terbuka. Buka browser ke halaman "${pageTitle}" dulu, lalu tekan Alt+L lagi.`;
  }
  return `${appName} belum terbuka. Buka ${appName} dulu, lalu tekan Alt+L lagi.`;
}

function titleTokens(text: string): Set<string> {
  return new Set(
    (text || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !['the', 'and', 'for', 'with', 'new', 'tab', 'page', 'home', 'untitled'].includes(w)),
  );
}

export function browserPageMismatch(
  stepWindow: { title?: string; url?: string | null },
  studentWindow: { title?: string },
): { mismatch: boolean; expectedLabel: string } {
  const expectedTitle = cleanBrowserTitle(stepWindow?.title || '');
  const expectedUrl = typeof stepWindow?.url === 'string' ? stepWindow.url.trim() : '';
  const expectedLabel = expectedUrl || expectedTitle;
  if (!expectedLabel) return { mismatch: false, expectedLabel: '' };

  const currentTitle = cleanBrowserTitle(studentWindow?.title || '');
  const blankPage = /^(new tab|tab baru|start page|about:blank|untitled|home|speed dial)?$/i.test(currentTitle);
  if (blankPage) return { mismatch: true, expectedLabel };

  const expTokens = titleTokens(expectedTitle || expectedUrl);
  const curTokens = titleTokens(currentTitle);
  if (!expTokens.size || !curTokens.size) return { mismatch: false, expectedLabel };

  for (const tok of expTokens) {
    if (curTokens.has(tok)) return { mismatch: false, expectedLabel };
  }
  return { mismatch: true, expectedLabel };
}




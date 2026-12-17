import { drawingPlan, figmaZoom, isFigma, shapeTool } from './figma-guide.js';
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

// Design tools (e.g. Figma) reuse one toolbar slot for sibling tools, renaming the button
// to whichever sub-tool is currently active (e.g. "Rectangle" on student's PC vs "Ellipse" on assistant's).
const SIBLING_TOOL_GROUPS: string[][] = [
  ['rectangle', 'line', 'arrow', 'ellipse', 'polygon', 'triangle', 'star', 'shape tools', 'image/video'],
  ['move', 'hand tool', 'scale', 'move tools'],
  ['frame', 'section', 'slice', 'region tools'],
  ['pen', 'pencil', 'creation tools'],
];

function sameToolGroup(wantName: string, candidateName: string): boolean {
  if (!wantName || !candidateName) return false;
  for (const group of SIBLING_TOOL_GROUPS) {
    const wantIn = group.some((g) => wantName === g || wantName.startsWith(g + ' '));
    if (!wantIn) continue;
    const candIn = group.some((g) => candidateName === g || candidateName.startsWith(g + ' '));
    if (candIn) return true;
  }
  return false;
}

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
  // Cannot diff state transitions without a preState snapshot; otherwise already-selected tabs (e.g. Figma "Design") look newly clicked.
  if (!pre.length) return null;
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
    if (!prev) continue;
    const becameSelected = el.selected === true && prev.selected !== true;
    const becameChecked = el.checkedValue === true && prev.checkedValue !== true;
    const becameExpanded = el.expanded === true && prev.expanded !== true;
    if (!becameSelected && !becameChecked && !becameExpanded) continue;
    // When we have the exact click point and element bounds, reject distant side-effects (e.g. sidebar layers or Design tab).
    if (clickPt && Array.isArray(el.boundsNorm) && el.boundsNorm.length === 4) {
      const [nx, ny, nw, nh] = el.boundsNorm;
      const dx = Math.max(nx - clickPt[0], 0, clickPt[0] - (nx + nw));
      const dy = Math.max(ny - clickPt[1], 0, clickPt[1] - (ny + nh));
      if (Math.hypot(dx, dy) > 0.08) continue;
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
  recordedBounds?: number[] | null,
): { bounds: WindowBounds; bboxNorm: number[]; strategy: string; matchedName: string } | null {
  if (!Array.isArray(elements) || !elements.length || !windowBounds || windowBounds.width <= 0 || windowBounds.height <= 0) {
    return null;
  }
  const wantId = (target.automationId || '').trim().toLowerCase();
  const wantName = (target.name || '').trim().toLowerCase();
  const wantRole = (target.controlType || '').trim().toLowerCase();
  if (!wantId && !wantName) return null;

  const leaders: { score: number; el: SnapshotElement; bboxNorm: number[]; strategy: string }[] = [];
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
    } else if (wantName.startsWith('solid color hex:')) {
      if (!name.startsWith('solid color hex:')) continue;
      // Match swatch above snapshot-name-partial so the adjacent "Color" ComboBox never wins by substring.
      score = b[1] > 0.40 ? 75 : 68;
      strategy = 'snapshot-color-swatch';
    } else if (wantName && name && wantName.length >= 3 && (name.includes(wantName) || wantName.includes(name))) {
      score = 60;
      strategy = 'snapshot-name-partial';
    } else if (wantName && name && sameToolGroup(wantName, name) && INTERACTIVE_ROLES.has(el.role || '') && b[2] * b[3] < 0.05) {
      score = 45;
      strategy = 'snapshot-tool-group';
    } else {
      continue;
    }

    if (el.enabled !== false) score += 10;
    if (INTERACTIVE_ROLES.has(el.role || '')) score += 10;
    const area = b[2] * b[3];
    if (area > 0.5) score -= 40;

    if (leaders.length && score < leaders[0].score) continue;
    if (leaders.length && score > leaders[0].score) leaders.length = 0;
    leaders.push({ score, el, bboxNorm: b, strategy });
  }
  if (!leaders.length) return null;
  let best = leaders[0];
  if (leaders.length > 1) {
    // A repeated label (e.g. Figma Fill vs Selection colors) needs a unique
    // hit at the recorded center. UIA enumeration order and area are unstable.
    if (!Array.isArray(recordedBounds) || recordedBounds.length !== 4 ||
        !recordedBounds.every(Number.isFinite)) return null;
    const [x, y, w, h] = recordedBounds;
    if (w <= 0 || h <= 0) return null;
    const hits = leaders.filter(({ bboxNorm: [left, top, width, height] }) =>
      Math.abs(x + w / 2 - left - width / 2) < Math.min(w, width) / 2 &&
      Math.abs(y + h / 2 - top - height / 2) < Math.min(h, height) / 2);
    if (hits.length !== 1) return null;
    best = hits[0];
  }
  const [nx, ny, nw, nh] = best.bboxNorm;
  return {
    strategy: best.strategy,
    matchedName: String(best.el.name || '').trim(),
    bboxNorm: best.bboxNorm,
    bounds: {
      x: windowBounds.x + nx * windowBounds.width,
      y: windowBounds.y + ny * windowBounds.height,
      width: Math.max(1, nw * windowBounds.width),
      height: Math.max(1, nh * windowBounds.height),
    },
  };
}

const NAV_TAB_ROLES = new Set(['TabItem', 'RadioButton', 'ToggleButton', 'Button']);
const IGNORED_TAB_NAMES = /^(align\s|bold$|italic$|underline$|strikethrough$|close$|minimize$|maximize$|restore$|back$|forward$|reload$|refresh$|help$|mute$|play$|pause$)/i;

/**
 * When a recorded target cannot be found on the student's live screen, diff active
 * tabs/mode switches in the assistant's snapshot vs the student's live snapshot.
 * Works generically across any app (e.g. Figma Agents vs File, Design vs Dev Mode,
 * Word Home vs Insert, VS Code Search vs Explorer) without app-specific hardcoding.
 */
export function findPrerequisiteTab(
  step: any,
  studentElements: SnapshotElement[] | undefined,
  windowBounds: WindowBounds | null | undefined,
): { target: TargetSpec; name: string; bounds: WindowBounds; bboxNorm: number[] } | null {
  if (!step || !Array.isArray(studentElements) || !studentElements.length) return null;
  if (!windowBounds || windowBounds.width <= 0 || windowBounds.height <= 0) return null;
  const pre: SnapshotElement[] = Array.isArray(step?.capture?.preState?.elements) ? step.capture.preState.elements : [];
  const post: SnapshotElement[] = Array.isArray(step?.capture?.postState?.elements) ? step.capture.postState.elements : [];
  const assistantEls = pre.length ? pre : post;
  if (!assistantEls.length) return null;

  const targetNameLower = String(step?.target?.name || '').trim().toLowerCase();
  const targetBbox: number[] | null =
    Array.isArray(step?.capture?.details?.bboxNorm) && step.capture.details.bboxNorm.length === 4
      ? step.capture.details.bboxNorm
      : null;
  const targetPt: number[] | null =
    Array.isArray(step?.pointNorm) && step.pointNorm.length === 2
      ? step.pointNorm
      : targetBbox
        ? [targetBbox[0] + targetBbox[2] / 2, targetBbox[1] + targetBbox[3] / 2]
        : null;

  const isActive = (el: SnapshotElement) => el.selected === true || el.checkedValue === true || el.expanded === true;
  const isInactive = (el: SnapshotElement) => el.selected === false || el.checkedValue === false || el.expanded === false;

  const studentByName = new Map<string, SnapshotElement[]>();
  const studentActiveRegions: Array<{ cx: number; cy: number; role: string }> = [];
  for (const el of studentElements) {
    const b = el?.boundsNorm;
    if (!Array.isArray(b) || b.length !== 4 || b[2] <= 0 || b[3] <= 0) continue;
    const role = String(el.role || '');
    if (!NAV_TAB_ROLES.has(role)) continue;
    const name = String(el.name || '').trim();
    if (name) {
      const key = name.toLowerCase();
      const arr = studentByName.get(key) || [];
      arr.push(el);
      studentByName.set(key, arr);
    }
    if (isActive(el) && b[2] * b[3] < 0.08) {
      studentActiveRegions.push({ cx: b[0] + b[2] / 2, cy: b[1] + b[3] / 2, role });
    }
  }

  let best: { score: number; target: TargetSpec; name: string; bboxNorm: number[] } | null = null;
  for (const aEl of assistantEls) {
    if (!isActive(aEl)) continue;
    const role = String(aEl.role || '');
    if (!NAV_TAB_ROLES.has(role)) continue;
    const name = String(aEl.name || '').trim();
    if (!name || name.length < 2 || name.length > 40) continue;
    if (IGNORED_TAB_NAMES.test(name)) continue;
    const key = name.toLowerCase();
    if (key === targetNameLower) continue;

    const candidates = studentByName.get(key);
    if (!candidates || !candidates.length) continue;

    for (const sEl of candidates) {
      if (sEl.enabled === false) continue;
      if (isActive(sEl)) continue;
      // Require explicit inactive state (selected=false or checkedValue=false)
      if (!isInactive(sEl)) continue;
      const b = sEl.boundsNorm;
      if (!Array.isArray(b) || b.length !== 4 || b[2] <= 0 || b[3] <= 0) continue;
      if (b[2] * b[3] >= 0.08) continue;

      const cx = b[0] + b[2] / 2;
      const cy = b[1] + b[3] / 2;
      let score = 0;
      if (role === 'TabItem') score += 35;
      else if (role === 'RadioButton' || role === 'ToggleButton') score += 20;
      else score += 10;

      const inLeftNav = b[0] < 0.15;
      const inTopNav = b[1] < 0.18;
      const inBottomNav = b[1] > 0.85;
      if (inLeftNav || inTopNav || inBottomNav) score += 25;

      // Strong signal: another tab/radio in the same nearby bar is currently active on student's PC
      const hasActiveSibling = studentActiveRegions.some(
        (act) => Math.hypot(act.cx - cx, act.cy - cy) < 0.22,
      );
      if (hasActiveSibling) score += 25;

      // Prefer tabs on the same side as the missing target
      if (targetPt) {
        if (targetPt[0] < 0.30 && inLeftNav) score += 40;
        else if (targetPt[0] > 0.70 && b[0] > 0.65) score += 35;
        else if (targetPt[1] < 0.25 && inTopNav) score += 35;
      }

      // Require at least a navigation/tab signal so random buttons aren't picked
      if (score < 45) continue;

      if (!best || score > best.score) {
        best = {
          score,
          name,
          bboxNorm: b,
          target: {
            automationId: String(sEl.automationId || ''),
            name,
            controlType: String(sEl.role || 'Button'),
          },
        };
      }
    }
  }

  if (!best) return null;
  const [nx, ny, nw, nh] = best.bboxNorm;
  return {
    target: best.target,
    name: best.name,
    bboxNorm: best.bboxNorm,
    bounds: {
      x: windowBounds.x + nx * windowBounds.width,
      y: windowBounds.y + ny * windowBounds.height,
      width: Math.max(1, nw * windowBounds.width),
      height: Math.max(1, nh * windowBounds.height),
    },
  };
}

/**
 * Find the currently active/selected tool name from preState (e.g. "Rectangle", "Polygon", "Pencil")
 * so dragDrop instructions can say what shape/tool is being drawn instead of "Drag pada Untitled - Paint."
 */
function isPaintStep(step:any):boolean {
  return /^mspaint(?:\.exe)?$/i.test(String(step?.window?.process || ''));
}

const NON_DRAW_TOOLS = new Set(['move', 'hand tool', 'scale', 'move tools', 'shape tools', 'region tools', 'creation tools']);
const KNOWN_DRAW_TOOLS = new Set([...SIBLING_TOOL_GROUPS.flat().filter(t => !NON_DRAW_TOOLS.has(t)), 'text']);
const PAINT_TOOLS = new Set([
  'select', 'brushes', 'pencil', 'fill', 'text', 'eraser', 'colour picker', 'color picker', 'magnifier',
  'line', 'curve', 'oval', 'rectangle', 'rounded rectangle', 'polygon', 'triangle', 'right triangle',
  'diamond', 'pentagon', 'hexagon', 'right arrow', 'left arrow', 'up arrow', 'down arrow',
  'four-point star', 'five-point star', 'six-point star', 'rounded rectangular callout',
  'oval callout', 'cloud callout', 'heart', 'lightning',
]);

export function detectActiveTool(step: any): string {
  const paint = isPaintStep(step);
  let fallback = '';
  const pre: SnapshotElement[] = Array.isArray(step?.capture?.preState?.elements) ? step.capture.preState.elements : [];
  for (const el of pre) {
    const name = String(el?.name || '').trim();
    if (!name) continue;
    if (el.selected === true || el.checkedValue === true) {
      if (!INTERACTIVE_ROLES.has(String(el.role || ''))) continue;
      if (!paint && KNOWN_DRAW_TOOLS.has(name.toLowerCase())) return name;
      if (paint) {
        if (PAINT_TOOLS.has(name.toLowerCase())) return name;
        // Paint also marks the current palette colour and text formatting as active.
        // Keep unfamiliar and localized tool names as a fallback.
        if (!/^(?:colou?r [12]\b|(?:left|right|center|centre) align|bold$|italic$|underline$|strikethrough$|background fill$)/i.test(name)) {
          fallback ||= name;
        }
      }
    }
  }
  return fallback;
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
    return `Select ${inferred.name}.`;
  }
  if (event === 'dragDrop') {
    const tool = detectActiveTool(step);
    return tool
      ? `Drag on the canvas to draw ${tool} following the blue cursor.`
      : 'Drag on the workspace following the blue cursor.';
  }
  if (event === 'keypress') {
    const shortcut = [...(Array.isArray(step?.modifiers) ? step.modifiers : []), step?.key || ''].filter(Boolean).join(' + ');
    if (shortcut) return `Press ${shortcut}.`;
  }
  if (event === 'scroll' && step.modifiers?.length) {
    const dir = step.direction === 'up' ? 'up' : 'down';
    return 'Hold ' + step.modifiers.join(' + ') + ' and scroll ' + dir + ' once at the blue cursor.';
  }
  if (fallbackSay && fallbackSay.trim()) return fallbackSay;
  const rawName = String(step?.target?.name || '').trim();
  const targetName = rawName && !isCoarseTarget(step) ? rawName : '';
  if (event === 'scroll') {
    const dir = step?.direction === 'up' ? 'up' : 'down';
    return targetName ? `Scroll ${dir} on ${targetName}.` : `Scroll ${dir} following the blue cursor.`;
  }
  if (event === 'rightClick') return targetName ? `Right-click ${targetName}.` : 'Right-click the pointed target.';
  if (event === 'doubleClick') return targetName ? `Double-click ${targetName}.` : 'Double-click the pointed target.';
  if (event === 'type') return targetName ? `Type into ${targetName}.` : 'Type into the pointed field.';
  return targetName ? `Click ${targetName}.` : 'Click the pointed target.';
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
 * 1. Skip leading Windows launcher steps when the first app is already active.
 * 2. Prune immediately undone Paint drag actions.
 * 3. Before every dragDrop on a coarse canvas, ensure the exact tool active in preState
 *    (e.g. Rectangle, Rounded rectangle, Triangle, Right triangle) is selected right before it,
 *    replacing stray/mistaken clicks (like an accidental Polygon click) and deduplicating repeats.
 */
export function normalizeStepFlow(rawSteps: any[], activeProcess = ''): any[] {
  if (!Array.isArray(rawSteps) || !rawSteps.length) return [];
  const proc = (activeProcess || '').toLowerCase();
  const firstApp = rawSteps.findIndex(step => !isLauncherProcess(String(step?.window?.process || '')));
  const alreadyInFirstApp = firstApp >= 0 && proc === String(rawSteps[firstApp]?.window?.process || '').toLowerCase();
  const source = alreadyInFirstApp ? rawSteps.slice(firstApp) : rawSteps;

  const kept: any[] = [];
  for (const step of source) {
    if (isPaintStep(step) && isMeaninglessCoarseClick(step, inferActivatedTarget(step))) continue;
    const previous = kept.at(-1);
    if (isPaintStep(step) && isPaintStep(previous) && isUndoStep(step) && previous.event === 'dragDrop') {
      kept.pop();
      continue;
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

    if (i > 0 && step.window?.process !== kept[i - 1]?.window?.process) lastSelectedTool = '';
    if (isPaintStep(step) && step.event === 'click' && !inferred &&
        PAINT_TOOLS.has(String(step.target?.name || '').trim().toLowerCase())) {
      lastSelectedTool = step.target.name.trim();
    }
    if (isPaintStep(step) && step.event === 'dragDrop' && isCoarseTarget(step)) {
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

    if (isPaintStep(step) && inferred?.name) {
      // Skip duplicate consecutive selection of the exact same tool
      if (lastSelectedTool.toLowerCase() === inferred.name.toLowerCase()) continue;
      // If the very next dragDrop uses a DIFFERENT tool, don't emit this mistaken tool click
      let nextDragTool = '';
      for (let j = i + 1; j < kept.length; j++) {
        if (!isPaintStep(kept[j])) break;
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
      // A wheel notch can change the canvas scale or pan it. Never merge
      // modified wheel events, or measured Figma wheel events.
      if (!step.modifiers?.length && !prev?.modifiers?.length &&
          !(/^figma(?:\.exe)?$/i.test(step.window?.process) && (step.scrollDelta || prev?.scrollDelta)) &&
          prev && prev.event === 'scroll' && (prev.direction || '') === (step.direction || '') && String(prev.window?.process || '').toLowerCase() === String(step.window?.process || '').toLowerCase()) {
        continue;
      }
    }

    if (step.event === 'type') {
      const prev = planned[planned.length - 1];
      if (
        prev &&
        prev.event === 'type' &&
        String(prev.window?.process || '').toLowerCase() === String(step.window?.process || '').toLowerCase() &&
        String(prev.target?.name || '').toLowerCase() === String(step.target?.name || '').toLowerCase() &&
        String(prev.target?.automationId || '').toLowerCase() === String(step.target?.automationId || '').toLowerCase()
      ) {
        continue;
      }
    }

    planned.push(step);
  }
  // In Figma a wheel gesture is a way to reach a view. When the next
  // shape carries a measured zoom, the drawing guard checks that value.
  // Keep scrolling in menus, other apps, or when the zoom is unknown.
  if (!drawingPlan(planned)) return planned;
  const canvas = (step:any) => ['react-page','RootWebArea'].includes(step?.target?.automationId);
  const hidden = new Set<number>();
  let nextAction = planned.length, lastAction = -1;
  for (let i = planned.length - 1; i >= 0; i--) {
    const step = planned[i];
    if (!isFigma(step) || step.event !== 'scroll' || !canvas(step)) {
      if (lastAction < 0) lastAction = i;
      nextAction = i;
      continue;
    }
    const next = planned[nextAction];
    if (!next) {
      hidden.add(i);
      continue;
    }
    if (!step.modifiers?.includes('Control') || !isFigma(next)) continue;
    const onlyViewing = next.event === 'click' && canvas(next) &&
      nextAction === lastAction;
    const checkedAtDrag = figmaZoom(next.capture?.preState) && shapeTool(next, planned);
    if (onlyViewing || checkedAtDrag) hidden.add(i);
  }
  return planned.filter((_, i) => !hidden.has(i));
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
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'the app';
}

export function cleanBrowserTitle(title: string): string {
  return (title || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+and\s+\d+\s+more\s+pages?/gi, '')
    .replace(/\s*[-–—|]\s*(Google Chrome|Chrome|Microsoft\s*Edge|Edge|Brave|Mozilla Firefox|Firefox|Opera|Vivaldi|Arc|Chromium)(\s*[-–—|].*)?$/i, '')
    .trim();
}

export function buildLaunchGuidance(stepWindow: { process?: string; title?: string; url?: string | null }): string {
  const appName = friendlyAppName(stepWindow?.process || '');
  const url = typeof stepWindow?.url === 'string' ? stepWindow.url.trim() : '';
  const pageTitle = cleanBrowserTitle(stepWindow?.title || '');
  if (url) {
    return `${appName} is not open yet. Open your browser and visit ${url} first, then press Alt+L again.`;
  }
  if (/^(chrome|msedge|brave|firefox|opera|vivaldi|arc)$/i.test((stepWindow?.process || '').replace(/\.exe$/i, '')) && pageTitle) {
    return `${appName} is not open yet. Open your browser to "${pageTitle}" first, then press Alt+L again.`;
  }
  return `${appName} is not open yet. Open ${appName} first, then press Alt+L again.`;
}

const STOP_TITLE_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'new', 'tab', 'page', 'pages', 'more', 'home', 'untitled',
  'edge', 'microsoft', 'chrome', 'google', 'brave', 'firefox', 'mozilla', 'opera', 'safari', 'personal', 'work',
]);

function titleTokens(text: string): Set<string> {
  return new Set(
    (text || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 3 && !STOP_TITLE_TOKENS.has(w)),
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




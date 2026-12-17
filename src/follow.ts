// Matches a student's own clicks against the assistant's recorded steps, on
// the student's PC. Most students follow the assistant without asking
// Lighthouse anything; this is how the class view still knows where they are.
// Only the id of a matched step ever leaves the PC.

import { recordedSize, shapeTool } from './figma-guide.js';

export type FollowTarget = { automationId?: string; name?: string; controlType?: string };
export type FollowStep = { motion?: {start:number[];end:number[]}; direction?:string; stepId: string; seq: number; event: string; target?: FollowTarget; window?: { process?: string; url?: string | null }; key?: string; modifiers?: string[] };
export type FollowEvent = { figmaSize?: string; motion?: {start:number[];end:number[]}; direction?:string; event: string; target?: FollowTarget; window?: { process?: string; url?: string | null }; key?: string; modifiers?: string[] };

export const FOLLOW_LOOKAHEAD = 12;
const CANVAS_LOOKAHEAD = 3;
const browsers = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'vivaldi', 'arc', 'safari']);

export function appKey(process = ''): string {
  const key = process.replace(/\.exe$/i, '').toLowerCase();
  return browsers.has(key) ? 'browser' : key;
}
const norm = (text = '') => text.toLowerCase().replace(/\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
const isCanvas = (t?: FollowTarget) => !t || t.automationId === '__document__' || (!t.automationId && !norm(t.name)) || norm(t.name) === 'canvas';

function eventsMatch(recorded: FollowStep, seen: FollowEvent): boolean {
  if (recorded.event === seen.event) {
    if (recorded.event !== 'keypress') return true;
    return recorded.key === seen.key && [...(recorded.modifiers ?? [])].sort().join('+') === [...(seen.modifiers ?? [])].sort().join('+');
  }
  // A double-click in the recording is often done as two clicks, and vice versa.
  return (recorded.event === 'doubleClick' && seen.event === 'click') || (recorded.event === 'click' && seen.event === 'doubleClick');
}

function targetsMatch(recorded?: FollowTarget, seen?: FollowTarget): boolean {
  if (!recorded || !seen) return false;
  const typeOk = !recorded.controlType || !seen.controlType || recorded.controlType === seen.controlType;
  if (recorded.automationId && seen.automationId && recorded.automationId !== '__document__') return recorded.automationId === seen.automationId && typeOk;
  const a = norm(recorded.name), b = norm(seen.name);
  return Boolean(a) && a === b && typeOk;
}

/**
 * Returns the index of the recorded step this event completes, or -1.
 * Students may skip a few steps (scrolls, optional clicks), so the search looks
 * ahead a little; it never goes backwards.
 */
export function matchFollow(plan: FollowStep[], position: number, seen: FollowEvent, lookahead = FOLLOW_LOOKAHEAD): number {
  const app = appKey(seen.window?.process);
  // Everyone scrolls all the time; a scroll says nothing about progress.
  if (!app) return -1;
  // Figma canvas events reuse react-page. A later drag is not evidence
  // for missing tool selections, and a picker drag isn't a shape.
  if (app === 'figma' && plan.some(s => s.motion && appKey(s.window?.process) === app)) {
    const next = plan[position + 1];
    if (!next || appKey(next.window?.process) !== app || !eventsMatch(next, seen)) return -1;
    if (seen.event === 'scroll') {
      return next.direction === seen.direction &&
        [...(next.modifiers ?? [])].sort().join('+') === [...(seen.modifiers ?? [])].sort().join('+') ? position + 1 : -1;
    }
    if (next.motion) {
      const tool = shapeTool(next, plan);
      if (tool) {
        const expected = recordedSize(next);
        if (expected) {
          if (seen.figmaSize !== expected.label && !(expected.x == null && seen.figmaSize?.startsWith(expected.label+' X'))) return -1;
          if (expected.x != null && seen.motion && targetsMatch(next.target, seen.target)) return position + 1;
        } else if (!seen.figmaSize?.startsWith('Figma size ' + tool + ' ')) return -1;
      }
      const actual = seen.motion;
      if (!actual || !targetsMatch(next.target, seen.target)) return -1;
      for (const axis of [0, 1]) {
        const size = next.motion.end[axis] - next.motion.start[axis];
        const delta = actual.end[axis] - actual.start[axis];
        if (Math.abs(size - delta) > Math.max(.003, Math.abs(size) * .08) ||
            Math.abs(next.motion.start[axis] - actual.start[axis]) > .01) return -1;
      }
      return position + 1;
    }
    return seen.event === 'keypress' || targetsMatch(next.target, seen.target) ? position + 1 : -1;
  }
  if (seen.event === 'scroll') return -1;
  const shortcut = seen.event === 'keypress';
  const canvas = !shortcut && isCanvas(seen.target);
  const limit = Math.min(plan.length - 1, position + (canvas ? CANVAS_LOOKAHEAD : lookahead));
  for (let i = position + 1; i <= limit; i++) {
    const step = plan[i];
    if (appKey(step.window?.process) !== app || !eventsMatch(step, seen)) continue;
    if (shortcut || (canvas ? isCanvas(step.target) && step.event === 'dragDrop' : targetsMatch(step.target, seen.target))) return i;
  }
  return -1;
}

/** True when the event happened in one of the apps used by the tutorial. */
export function inTutorialApp(plan: FollowStep[], seen: FollowEvent): boolean {
  const app = appKey(seen.window?.process);
  return Boolean(app) && plan.some(step => appKey(step.window?.process) === app);
}

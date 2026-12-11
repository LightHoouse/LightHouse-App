// Matches a student's own clicks against the assistant's recorded steps, on
// the student's PC. Most students follow the assistant without asking
// Lighthouse anything; this is how the class view still knows where they are.
// Only the id of a matched step ever leaves the PC.

export type FollowTarget = { automationId?: string; name?: string; controlType?: string };
export type FollowStep = { stepId: string; seq: number; event: string; target?: FollowTarget; window?: { process?: string; url?: string | null }; key?: string; modifiers?: string[] };
export type FollowEvent = { event: string; target?: FollowTarget; window?: { process?: string; url?: string | null }; key?: string; modifiers?: string[] };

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
  if (!app || seen.event === 'scroll') return -1;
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

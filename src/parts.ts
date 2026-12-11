// Splits a tutorial into parts while it is still being recorded.
// Lessons often run for an hour and produce hundreds of steps; parts group them
// into the sections an assistant actually teaches ("Frame", "Login button").
// Parts are derived from the steps on every read, so they update live as new
// steps arrive, and assistant edits (split, merge, rename) are stored as marks.

export type PartStep = { stepId: string; seq: number; process?: string; title?: string; url?: string | null; timestamp?: number; label?: string };
export type PartMark = { split?: boolean; merge?: boolean; name?: string };
export type Part = { index: number; startStepId: string; start: number; end: number; name: string; autoName: string; custom: boolean; reason: 'start' | 'app' | 'document' | 'pause' | 'manual'; app: string };

export const DEFAULT_PART_GAP_SECONDS = 60;
const MIN_AUTO_PART_STEPS = 2;
const launchers = /^(explorer|searchhost|searchapp|startmenuexperiencehost|shellexperiencehost|lockapp|textinputhost)$/i;
const browsers = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|safari)$/i;

const appNames: Record<string, string> = { excel: 'Excel', winword: 'Word', powerpnt: 'PowerPoint', mspaint: 'Paint', code: 'VS Code', figma: 'Figma', photoshop: 'Photoshop', chrome: 'Chrome', msedge: 'Edge', firefox: 'Firefox', brave: 'Brave', notepad: 'Notepad', windowsterminal: 'Terminal' };
export function appLabel(process = ''): string {
  const key = process.replace(/\.exe$/i, '').toLowerCase();
  return appNames[key] ?? (key ? key[0].toUpperCase() + key.slice(1) : '');
}

/** The document or site a step happened in, used to notice when the assistant moves on. */
export function documentOf(step: PartStep): string {
  const process = (step.process || '').replace(/\.exe$/i, '');
  if (browsers.test(process) && step.url) {
    try { return new URL(step.url).hostname.replace(/^www\./, ''); } catch { /* fall back to the title */ }
  }
  const segments = (step.title || '').replace(/^[*●•]\s*/, '').replace(/\(\d+\)/g, '').split(/\s+[-–—|]\s+/).map(s => s.trim()).filter(Boolean);
  const app = appLabel(process).toLowerCase();
  while (segments.length > 1 && (segments.at(-1)!.toLowerCase().includes(app) || /^(google chrome|microsoft edge|mozilla firefox|brave|visual studio code|microsoft (?:excel|word|powerpoint|edge))$/i.test(segments.at(-1)!))) segments.pop();
  return (segments.at(-1) || '').slice(0, 60);
}

function nameFor(step: PartStep): string {
  const app = appLabel(step.process), doc = documentOf(step);
  if (!doc || doc.toLowerCase() === app.toLowerCase()) return app || 'Tutorial';
  return app ? `${app} · ${doc}` : doc;
}

export function buildParts(steps: PartStep[], marks: Record<string, PartMark> = {}, gapSeconds = DEFAULT_PART_GAP_SECONDS): Part[] {
  if (!steps.length) return [];
  const gapMs = Math.max(10, Math.min(900, gapSeconds || DEFAULT_PART_GAP_SECONDS)) * 1000;
  const starts: { at: number; reason: Part['reason'] }[] = [{ at: 0, reason: 'start' }];
  let context = { process: (steps[0].process || '').toLowerCase(), doc: documentOf(steps[0]) };
  for (let i = 1; i < steps.length; i++) {
    const step = steps[i], previous = steps[i - 1], mark = marks[step.stepId];
    const process = (step.process || '').toLowerCase();
    let reason: Part['reason'] | null = null;
    if (mark?.split) reason = 'manual';
    else if (!mark?.merge) {
      if (!launchers.test(process) && process && process !== context.process) reason = 'app';
      else if (!launchers.test(process) && documentOf(step) && documentOf(step) !== context.doc) reason = 'document';
      else if (step.timestamp && previous.timestamp && step.timestamp - previous.timestamp >= gapMs) reason = 'pause';
    }
    if (!launchers.test(process) && process) context = { process, doc: documentOf(step) || context.doc };
    if (reason) starts.push({ at: i, reason });
  }
  // A quick detour (one click in another window) should not become its own part.
  for (let i = starts.length - 1; i >= 1; i--) {
    const size = (starts[i + 1]?.at ?? steps.length) - starts[i].at;
    const isLast = i === starts.length - 1;
    if (starts[i].reason !== 'manual' && size < MIN_AUTO_PART_STEPS && !isLast) starts.splice(i, 1);
  }
  const seen = new Set<string>();
  const action = (step?: PartStep) => (step?.label || '').replace(/^(Click|Double-click|Right-click|Drag on|Drag|Press|Type into|Scroll|Use shortcut on|Use)\s+/i, '').trim();
  return starts.map((start, index) => {
    const end = (starts[index + 1]?.at ?? steps.length) - 1;
    const first = steps[start.at];
    const custom = marks[first.stepId]?.name?.trim();
    // Several parts in the same file: describe each one by what happens in it.
    const context = nameFor(first), firstAction = action(first), lastAction = action(steps[end]);
    const doc = documentOf(first) || appLabel(first.process) || 'Tutorial';
    const autoName = !seen.has(context) || !firstAction ? context : firstAction === lastAction || start.at === end ? `${doc}: ${firstAction}` : `${doc}: ${firstAction} → ${lastAction}`;
    seen.add(context);
    return { index, startStepId: first.stepId, start: start.at, end, name: custom || autoName, autoName, custom: Boolean(custom), reason: start.reason, app: appLabel(first.process) };
  });
}

/** Index of the part containing a planned step index. */
export function partOf(parts: Part[], stepIndex: number): number {
  if (stepIndex < 0) return -1;
  for (const part of parts) if (stepIndex >= part.start && stepIndex <= part.end) return part.index;
  return parts.length ? parts.length - 1 : -1;
}

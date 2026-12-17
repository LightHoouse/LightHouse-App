import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic, writeAtomicAsync } from './local-files.js';

export type MqttGrant = {
  url: string;
  clientId: string;
  username: string;
  token: string;
  expiresAt: number;
  ca?: string;
  topics: { steps: string; state: string; broadcast: string; inbox: string };
};

export type CaptureRules = {
  allowProcesses?: string[];
  denyProcesses: string[];
  allowOrigins?: string[];
  denyOrigins?: string[];
};

export const DEFAULT_CAPTURE_RULES: CaptureRules = {
  denyProcesses: ['zoom', 'slack', 'discord', 'whatsapp', 'telegram', 'teams', 'ms-teams', 'spotify', 'signal', 'line', 'notepad', 'lighthouse'],
};

const normProcess = (value: string) => value.trim().toLowerCase().replace(/\.exe$/, '');
const stringList = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : undefined;

export function allowedMqttUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    const local = ['127.0.0.1', 'localhost'].includes(parsed.hostname);
    return parsed.protocol === 'mqtts:' || parsed.protocol === 'wss:' || (local && (parsed.protocol === 'mqtt:' || parsed.protocol === 'ws:')) ? parsed.toString() : null;
  } catch { return null; }
}

export function loadCaptureRules(file: string): CaptureRules {
  if (!existsSync(file)) return DEFAULT_CAPTURE_RULES;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_CAPTURE_RULES;
    return {
      allowProcesses: stringList(raw.allowProcesses),
      denyProcesses: stringList(raw.denyProcesses) ?? DEFAULT_CAPTURE_RULES.denyProcesses,
      allowOrigins: stringList(raw.allowOrigins),
      denyOrigins: stringList(raw.denyOrigins),
    };
  } catch { return DEFAULT_CAPTURE_RULES; }
}

function originMatches(rawUrl: string, patterns: string[]): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const origin = parsed.origin.toLowerCase();
    return patterns.some(entry => {
      const clean = entry.trim().toLowerCase();
      if (!clean) return false;
      if (clean.includes('://')) {
        try { return new URL(clean).origin.toLowerCase() === origin; } catch { return false; }
      }
      const target = clean.replace(/^www\./, '');
      return host === target || host.endsWith('.' + target);
    });
  } catch { return false; }
}

export function shouldCaptureStep(step: { window?: { process?: string; url?: string | null } }, rules: CaptureRules): boolean {
  const proc = normProcess(step.window?.process || '');
  if (!proc) return true;
  if (rules.allowProcesses?.length && !rules.allowProcesses.some(p => normProcess(p) === proc)) return false;
  if (rules.denyProcesses.some(p => normProcess(p) === proc)) return false;
  // shortcut: only filters browser steps when the native recorder exposes window.url; desktop apps and missing URLs pass through.
  const url = step.window?.url;
  if (typeof url === 'string' && url) {
    if (rules.allowOrigins?.length && !originMatches(url, rules.allowOrigins)) return false;
    if (rules.denyOrigins?.length && originMatches(url, rules.denyOrigins)) return false;
  }
  return true;
}

export type FollowQueueItem = { stepId: string; at: number };
export type StudentCache = {
  schemaVersion: 1;
  groupId: string;
  recordingId: string;
  recordingStatus: string;
  nextSeq: number;
  lastSeq: number;
  steps: any[];
  examLock: boolean;
  inboxSince: number;
  lastFollowedStepId: string;
  followQueue: FollowQueueItem[];
  cursorStepId: string;
  observedIds?: string[];
};

export function emptyStudentCache(groupId: string, preserve?: Pick<StudentCache, 'examLock' | 'inboxSince'>): StudentCache {
  return {
    schemaVersion: 1,
    groupId,
    recordingId: '',
    recordingStatus: '',
    nextSeq: 0,
    lastSeq: 0,
    steps: [],
    examLock: preserve?.examLock === true,
    inboxSince: preserve?.inboxSince ?? 0,
    lastFollowedStepId: '',
    followQueue: [],
    cursorStepId: '',
  };
}

export function hasSeqGap(lastSeq: number, incomingSeq: number): boolean {
  return Number.isInteger(incomingSeq) && incomingSeq > lastSeq + 1;
}

const COARSE_ROLES = new Set(['Window', 'Document', 'Pane', 'Custom', 'Group', 'ToolBar', 'Image']);
export function mergeSteps(existing: any[], incoming: any[]): { steps: any[]; lastSeq: number; added: number } {
  const bySeq = new Map<number, any>();
  for (const step of existing) if (typeof step?.seq === 'number' && step.seq > 0) bySeq.set(step.seq, step);
  let added = 0;
  for (const step of incoming) {
    if (typeof step?.seq !== 'number' || step.seq <= 0 || typeof step?.stepId !== 'string') continue;
    const prev = bySeq.get(step.seq);
    if (!prev) { bySeq.set(step.seq, step); added++; }
    else {
      const upgradedTarget = step.target?.name && step.target.name !== 'Canvas' && (prev.target?.automationId === '__document__' || prev.target?.name === 'Canvas' || COARSE_ROLES.has(prev.target?.controlType)) ? step.target : undefined;
      const upgradedPost = step.capture?.postState && !prev.capture?.postState ? step.capture : undefined;
      if (upgradedTarget || upgradedPost) {
        bySeq.set(step.seq, { ...prev, ...step, ...(upgradedTarget ? { target: upgradedTarget } : {}), ...(upgradedPost ? { capture: { ...prev.capture, ...upgradedPost } } : {}) });
      }
    }
  }
  const steps = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(0, 2000);
  return { steps, lastSeq: steps.length ? steps[steps.length - 1].seq : 0, added };
}

export function applyEnrichment(steps: any[], eventId: string, postState?: any, target?: any): any[] | null {
  const index = steps.findIndex(step => step?.eventId === eventId);
  if (index < 0 || (!postState && !target)) return null;
  const copy = steps.slice();
  const prev = copy[index];
  copy[index] = {
    ...prev,
    ...(postState ? { capture: { ...(prev.capture || {}), postState } } : {}),
    ...(target ? { target } : {}),
  };
  return copy;
}

export class StudentSyncStore {
  private pending: Promise<void> = Promise.resolve();
  constructor(private file: string, private encrypt: (text: string) => Buffer, private decrypt: (data: Buffer) => string) {}
  save(value: StudentCache) { mkdirSync(path.dirname(this.file), { recursive: true }); writeAtomic(this.file, this.encrypt(JSON.stringify(value))); }
  clear() { rmSync(this.file, { force: true }); }
  saveAsync(value: StudentCache) {
    const contents = JSON.stringify(value);
    return this.run(async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeAtomicAsync(this.file, this.encrypt(contents));
    });
  }
  clearAsync() { return this.run(() => rm(this.file, { force: true })); }
  private run(operation: () => Promise<void>) {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => {});
    return result;
  }
  load(): StudentCache | undefined {
    if (!existsSync(this.file)) return;
    const v = JSON.parse(this.decrypt(readFileSync(this.file)));
    if (
      v?.schemaVersion !== 1 || typeof v.groupId !== 'string' || typeof v.recordingId !== 'string' ||
      typeof v.recordingStatus !== 'string' || typeof v.examLock !== 'boolean' ||
      typeof v.lastFollowedStepId !== 'string' || typeof v.cursorStepId !== 'string' ||
      ![v.nextSeq, v.lastSeq, v.inboxSince].every((n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0) ||
      (v.observedIds !== undefined && (!Array.isArray(v.observedIds) || v.observedIds.some((id: unknown) => typeof id !== 'string'))) ||
      !Array.isArray(v.steps) || v.steps.some((s: any) => typeof s?.seq !== 'number' || typeof s?.stepId !== 'string') ||
      !Array.isArray(v.followQueue) || v.followQueue.some((q: any) => typeof q?.stepId !== 'string' || typeof q?.at !== 'number' || !Number.isFinite(q.at))
    ) throw new Error('Invalid student sync cache');
    return v;
  }
}

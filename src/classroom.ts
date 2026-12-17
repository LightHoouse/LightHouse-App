// Classroom analytics for the assistant dashboard.
// Turns raw guide acknowledgements, questions and the normalized tutorial plan
// into per-student progress, per-step timing and a short class timeline.
import { buildParts, partOf, DEFAULT_PART_GAP_SECONDS, type Part } from './parts.js';

/** Default minutes on one step before a student counts as stuck. Assistants can change it per class. */
export const DEFAULT_STUCK_MINUTES = 3;
export function thresholdsFor(stuckMinutes?: number | null) {
  const minutes = Number.isInteger(stuckMinutes) && stuckMinutes! >= 1 && stuckMinutes! <= 60 ? stuckMinutes! : DEFAULT_STUCK_MINUTES;
  const stuckMs = minutes * 60_000;
  return { stuckMs, slowMs: Math.round(stuckMs * 2 / 3) };
}

export type StudentStatus = 'done' | 'caughtUp' | 'onTrack' | 'slow' | 'stuck' | 'idle';
export type Cell = 'done' | 'onTrack' | 'slow' | 'stuck' | 'todo';

type Ack = { memberId: string; stepId: string; at: number; resolved?: boolean; interaction?: string; blockedBy?: string };
type Question = { memberId: string; name?: string; stepId?: string | null; contextStepId?: string | null; activeProcess?: string | null; question: string; answer?: string | null; answerMode?: string; source?: string; at: number; answeredAt?: number };
export type QuestionView = { memberId: string; name: string; text: string; at: number; askedOnStep: number | null; pointedToStep: number | null; app: string; mode: 'guide' | 'explain' | 'clarify' | 'unanswered'; answer: string | null };
export type StuckReason = { kind: 'time' | 'blocked' | 'help' | 'questions' | 'idle'; text: string };
type Student = {
  memberId: string; name: string; device?: { localIps?: string[] } | null; peerIp?: string | null; joinedAt?: number; leftAt?: number;
  promptsUsed?: number; promptLimitOverride?: number; guideProgress?: { stepId?: string; seq?: number; state?: string; reason?: string | null; at?: number } | null;
  helpRequestedAt?: number; helpedAt?: number; assistantComingAt?: number; lastActiveAt?: number; followAt?: number;
};
export type ClassroomRaw = {
  now: number;
  group: { promptLimit: number | null; askEnabled?: boolean; stuckMinutes?: number | null; explainedSteps?: Record<string, number> };
  recording: { recordingId: string; name: string; status: string; createdAt: number; process?: string } | null;
  students: Student[]; acks: Ack[]; questions: Question[]; announcements: { announcementId: string; text: string; at: number }[];
};
export type PlanStep = { stepId: string; seq: number; event: string; label: string; instruction: string; app: string; process?: string; title?: string; url?: string | null; timestamp?: number };
export type PartCell = { state: Cell; fraction: number };
export type PartView = Part & { steps: number; live: boolean; here: number; onTrack: number; slow: number; stuck: number; questions: number; medianMs: number | null; hardestStep: number | null };

export type HistoryItem = { at: number; kind: 'stuck' | 'question' | 'entered' | 'started' | 'help' | 'helped' | 'coming'; title: string; detail?: string };
export type StudentView = {
  memberId: string; name: string; ip: string; left: boolean; status: StudentStatus; reason: string | null;
  current: number; completed: number; progress: number; sinceMs: number | null; lastActivity: number | null;
  stepTimes: (number | null)[]; cells: Cell[]; questions: number; promptsUsed: number; promptLimit: number | null;
  helpRequestedAt: number | null; helpedAt: number | null; comingAt: number | null; history: HistoryItem[];
  reasons: StuckReason[]; questionsHere: number; recentQuestions: QuestionView[];
  part: number; partCells: PartCell[]; partTimes: (number | null)[]; stepInPart: number;
  behindSteps: number; behindMs: number | null; timeOnStep: number | null; lastActiveAt: number | null; tracked: boolean;
};
export type StepView = PlanStep & {
  index: number; medianMs: number | null; onStep: number; stuck: number; slow: number; questions: number;
  explainedAt: number | null; topQuestions: { text: string; count: number }[];
  timeBuckets: { label: string; movedOn: number; onTrack: number; slow: number; stuck: number }[];
};
export type ClassroomView = {
  now: number;
  recording: { recordingId: string; name: string; live: boolean; createdAt: number; steps: number } | null;
  summary: { active: number; averageProgress: number; done: number; caughtUp: number; onTrack: number; slow: number; stuck: number; idle: number;
    recentQuestions: number; fastestDoneMs: number | null; usualStepMs: number | null };
  bottleneck: { index: number; part: number; stuck: number; onStep: number; medianMs: number | null; usualMs: number | null } | null;
  perStep: { index: number; onTrack: number; slow: number; stuck: number }[];
  parts: PartView[];
  doneCount: number;
  steps: StepView[]; students: StudentView[];
  timeline: { at: number; stuck: number; done: number; questions: number }[];
  questions: QuestionView[];
  limits: { groupLimit: number | null; askEnabled: boolean; used: number; atLimit: number; nearLimit: number; unlimited: number; top: { memberId: string; name: string; used: number; limit: number | null }[] };
  announcements: { announcementId: string; text: string; at: number }[];
  thresholds: { stuckMs: number; slowMs: number; stuckMinutes: number; partGapSeconds: number };
};

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Maps every recorded step (by seq) onto the planned step that covers it. */
function planIndexer(plan: PlanStep[], rawSteps: { stepId: string; seq: number }[]) {
  const byStep = new Map<string, number>();
  plan.forEach((step, index) => byStep.set(step.stepId, index));
  for (const raw of rawSteps) {
    if (byStep.has(raw.stepId)) continue;
    let index = 0;
    for (let i = 0; i < plan.length; i++) if (plan[i].seq <= raw.seq) index = i;
    byStep.set(raw.stepId, index);
  }
  return (stepId?: string | null) => (stepId && byStep.has(stepId) ? byStep.get(stepId)! : -1);
}

const normalizeQuestion = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s"']/gu, ' ').replace(/\s+/g, ' ').trim();

export function buildClassroom(raw: ClassroomRaw, plan: PlanStep[], rawSteps: { stepId: string; seq: number }[]): ClassroomView {
  const now = raw.now;
  const { stuckMs: STUCK_MS, slowMs: SLOW_MS } = thresholdsFor(raw.group.stuckMinutes);
  const indexOf = planIndexer(plan, rawSteps);
  const total = plan.length;
  const drawing = plan.some(s => s.event === 'dragDrop' && /^figma(?:\.exe)?$/i.test(s.process ?? s.app));
  const included = new Set(plan.map(s => s.stepId));
  const live = raw.recording?.status === 'recording';
  const partGapSeconds = DEFAULT_PART_GAP_SECONDS;
  const parts = buildParts(plan, partGapSeconds);
  const acksByMember = new Map<string, Ack[]>();
  for (const ack of raw.acks) {
    if (!acksByMember.has(ack.memberId)) acksByMember.set(ack.memberId, []);
    acksByMember.get(ack.memberId)!.push(ack);
  }
  const appName = (process?: string | null) => (process || '').replace(/\.exe$/i, '');
  const toQuestionView = (q: Question): QuestionView => {
    const asked = indexOf(q.contextStepId ?? null), pointed = indexOf(q.stepId ?? null);
    const mode = q.answerMode === 'guide' || q.answerMode === 'explain' || q.answerMode === 'clarify' ? q.answerMode : 'unanswered';
    return { memberId: q.memberId, name: q.name ?? '', text: q.question, at: q.at, askedOnStep: asked >= 0 ? asked : null, pointedToStep: pointed >= 0 ? pointed : null, app: appName(q.activeProcess) || (pointed >= 0 ? plan[pointed].app : ''), mode: q.answer || mode !== 'unanswered' ? mode : 'unanswered', answer: q.answer ?? null };
  };
  const questionStep = (q: Question) => { const asked = indexOf(q.contextStepId ?? null); return asked >= 0 ? asked : indexOf(q.stepId ?? null); };
  const questionsByMember = new Map<string, Question[]>();
  for (const q of raw.questions) {
    if (!questionsByMember.has(q.memberId)) questionsByMember.set(q.memberId, []);
    questionsByMember.get(q.memberId)!.push(q);
  }

  // Per-student entered/completed timestamps per planned step.
  const timing = new Map<string, { entered: (number | null)[]; completed: (number | null)[] }>();
  const students: StudentView[] = raw.students.map(student => {
    const entered: (number | null)[] = Array(total).fill(null);
    const completed: (number | null)[] = Array(total).fill(null);
    const acks = (acksByMember.get(student.memberId) ?? []).slice().sort((a, b) => a.at - b.at);
    let lastAt: number | null = null, lastBlocked: string | null = null, lastCompletedAt: number | null = null;
    for (const ack of acks) {
      if (drawing && (!ack.stepId || !included.has(ack.stepId))) continue;
      const index = indexOf(ack.stepId);
      if (index < 0) continue;
      // Steps the student did on their own arrive as "followed": they started when the previous step ended.
      if (entered[index] === null) entered[index] = ack.interaction === 'followed' ? Math.min(ack.at, lastCompletedAt ?? ack.at) : ack.at;
      if (ack.interaction && completed[index] === null) { completed[index] = ack.at; lastCompletedAt = ack.at; }
      lastAt = ack.at; lastBlocked = ack.resolved === false ? ack.blockedBy ?? 'target' : null;
    }
    // Moving to a later step means the earlier ones were finished (or skipped) by then.
    if (!drawing) for (let i = total - 2; i >= 0; i--) {
      if (completed[i] !== null) continue;
      const later = [entered[i + 1], completed[i + 1]].filter((v): v is number => v !== null);
      if (later.length) completed[i] = Math.min(...later);
    }
    timing.set(student.memberId, { entered, completed });

    const tracked = acks.length > 0 || Boolean(student.followAt) || Boolean(student.lastActiveAt);
    let through = -1;
    for (let i = 0; i < total; i++) if (completed[i] !== null) through = i;
    if (drawing) {
      const missing = completed.indexOf(null);
      through = (missing < 0 ? total : missing) - 1;
    }
    const progressIndex = indexOf(student.guideProgress?.stepId);
    let current = tracked ? Math.min(total - 1, through + 1) : -1;
    if (!drawing && progressIndex > current && student.guideProgress?.state !== 'completed' && (student.guideProgress?.at ?? 0) >= (lastCompletedAt ?? 0)) current = progressIndex;
    const done = total > 0 && through === total - 1;
    if (done) current = total;
    let completedCount = completed.filter(v => v !== null).length;
    // A step cannot be started before the assistant recorded it (students who caught up wait for it).
    const recordedAt = current >= 0 && current < total ? plan[current].timestamp ?? null : null;
    const startedAt = current >= 0 && current < total ? entered[current] ?? lastCompletedAt ?? lastAt ?? student.joinedAt ?? null : null;
    const since = startedAt !== null && recordedAt !== null && recordedAt <= now ? Math.max(startedAt, recordedAt) : startedAt;
    const timeOnStep = since !== null ? Math.max(0, now - since) : null;
    // During a live lesson, "behind" means how long ago the assistant did the step this student still has to do.
    const behindSteps = current >= 0 && !done ? total - current : 0;
    const behindMs = live && current >= 0 && !done && recordedAt !== null ? Math.max(0, now - Math.max(recordedAt, student.joinedAt ?? 0)) : null;
    const sinceMs = live ? behindMs : timeOnStep;
    const inactiveMs = student.lastActiveAt ? Math.max(0, now - student.lastActiveAt) : null;
    const blocked = student.guideProgress?.state === 'blocked' && progressIndex === current ? student.guideProgress.reason ?? lastBlocked : null;
    const left = Boolean(student.leftAt);
    let status: StudentStatus;
    if (done) status = live ? 'caughtUp' : 'done';
    else if (current < 0) status = 'idle';
    else if (blocked || student.helpRequestedAt || (sinceMs ?? 0) >= STUCK_MS) status = 'stuck';
    else if ((sinceMs ?? 0) >= SLOW_MS) status = 'slow';
    else status = 'onTrack';
    // Someone who is clicking away and only a step or two behind probably did a step differently; do not raise an alarm.
    if (live && status === 'stuck' && !blocked && !student.helpRequestedAt && behindSteps <= 2 && inactiveMs !== null && inactiveMs < 60_000) status = 'slow';
    if (left && status !== 'done' && status !== 'caughtUp') status = 'idle';
    const blockedText: Record<string, string> = { app: 'The app from the tutorial is not open on their PC', page: 'Their browser is on a different page', target: 'Lighthouse could not find the button on their screen', lost: 'The button moved or disappeared before they clicked it' };
    const memberQuestions = questionsByMember.get(student.memberId) ?? [];
    const questionsHere = current >= 0 ? memberQuestions.filter(q => questionStep(q) === current).length : 0;
    const reasons: StuckReason[] = [];
    if (status !== 'done' && status !== 'caughtUp' && status !== 'idle') {
      const minutes = Math.floor((sinceMs ?? 0) / 60000);
      if (live && (sinceMs ?? 0) >= SLOW_MS) reasons.push({ kind: 'time', text: `${minutes} min behind you · ${behindSteps} step${behindSteps === 1 ? '' : 's'} to catch up` });
      else if ((sinceMs ?? 0) >= STUCK_MS) reasons.push({ kind: 'time', text: `No progress for ${minutes} min (limit ${STUCK_MS / 60000} min)` });
      else if ((sinceMs ?? 0) >= SLOW_MS) reasons.push({ kind: 'time', text: `On this step for ${minutes} min, slower than the ${Math.round(SLOW_MS / 60000)} min warning` });
      if (live && inactiveMs !== null && inactiveMs >= STUCK_MS) reasons.push({ kind: 'idle', text: `No clicks in the tutorial app for ${Math.floor(inactiveMs / 60000)} min` });
      if (blocked) reasons.push({ kind: 'blocked', text: blockedText[blocked] ?? 'The guide could not continue on their screen' });
      if (student.helpRequestedAt) reasons.push({ kind: 'help', text: 'Asked you to come to their desk' });
      if (questionsHere >= 2) reasons.push({ kind: 'questions', text: `Asked ${questionsHere} questions on this step` });
    }

    const cells: Cell[] = plan.map((_, i) => {
      if (done || completed[i] !== null && i !== current) return 'done';
      if (i === current) return status === 'idle' ? 'todo' : status === 'done' || status === 'caughtUp' ? 'done' : status;
      return !drawing && i < current ? 'done' : 'todo';
    });
    completedCount = cells.filter(c => c === 'done').length;
    const stepTimes = plan.map((_, i) => entered[i] !== null && completed[i] !== null ? Math.max(0, completed[i]! - entered[i]!) : null);
    const part = done ? parts.length - 1 : partOf(parts, current);
    const partCells: PartCell[] = parts.map(p => {
      const size = p.end - p.start + 1;
      const finished = cells.slice(p.start, p.end + 1).filter(c => c === 'done').length;
      const here = current >= p.start && current <= p.end && !done;
      return { state: finished === size ? 'done' : here ? cells[current] : finished ? 'onTrack' : 'todo', fraction: size ? finished / size : 0 };
    });
    const partTimes = parts.map(p => {
      let sum = 0, any = false;
      for (let i = p.start; i <= p.end; i++) if (stepTimes[i] !== null) { sum += stepTimes[i]!; any = true; }
      if (!done && current >= p.start && current <= p.end && timeOnStep !== null) { sum += timeOnStep; any = true; }
      return any ? sum : null;
    });
    const stepInPart = part >= 0 && !done ? current - parts[part].start : -1;

    const questions = questionsByMember.get(student.memberId) ?? [];
    const history: HistoryItem[] = [];
    if (student.joinedAt) history.push({ at: student.joinedAt, kind: 'started', title: 'Joined the class' });
    entered.forEach((at, i) => { if (at !== null) history.push({ at, kind: 'entered', title: `Entered Step ${i + 1}`, detail: plan[i].label }); });
    for (const q of questions) {
      const index = questionStep(q);
      history.push({ at: q.at, kind: 'question', title: index >= 0 ? `Asked on Step ${index + 1}` : 'Asked a question', detail: q.question });
    }
    if (student.helpRequestedAt) history.push({ at: student.helpRequestedAt, kind: 'help', title: 'Asked for the assistant' });
    if (student.assistantComingAt) history.push({ at: student.assistantComingAt, kind: 'coming', title: 'Assistant is on the way' });
    if (student.helpedAt) history.push({ at: student.helpedAt, kind: 'helped', title: 'Marked as helped' });
    if (status === 'stuck' && sinceMs !== null) history.push({ at: now, kind: 'stuck', title: `Still on Step ${current + 1}`, detail: live ? `${Math.round(sinceMs / 60000)} min behind you` : `${Math.round(sinceMs / 60000)} min without progress` });
    history.sort((a, b) => b.at - a.at);

    return {
      memberId: student.memberId, name: student.name,
      ip: student.device?.localIps?.[0] ?? student.peerIp ?? '',
      left, status, reason: blocked, current, completed: completedCount,
      progress: total ? completedCount / total : 0, sinceMs, lastActivity: lastAt,
      stepTimes, cells, questions: questions.length, promptsUsed: student.promptsUsed ?? 0,
      promptLimit: student.promptLimitOverride ?? raw.group.promptLimit ?? null,
      helpRequestedAt: student.helpRequestedAt ?? null, helpedAt: student.helpedAt ?? null, comingAt: student.assistantComingAt ?? null,
      history: history.slice(0, 40),
      reasons, questionsHere, recentQuestions: memberQuestions.slice().sort((a, b) => b.at - a.at).slice(0, 20).map(toQuestionView),
      part, partCells, partTimes, stepInPart,
      behindSteps, behindMs, timeOnStep, lastActiveAt: student.lastActiveAt ?? null, tracked,
    };
  });

  const active = students.filter(s => !s.left);
  const count = (status: StudentStatus) => active.filter(s => s.status === status).length;
  const questionsByStep = new Map<number, Question[]>();
  for (const q of raw.questions) {
    const index = questionStep(q);
    if (index < 0) continue;
    if (!questionsByStep.has(index)) questionsByStep.set(index, []);
    questionsByStep.get(index)!.push(q);
  }

  const bucketEdges = [0, 1, 2, 3, 4, 5, 6].map(m => m * 60_000);
  const steps: StepView[] = plan.map((step, index) => {
    const times = students.map(s => s.stepTimes[index]).filter((v): v is number => v !== null);
    const here = active.filter(s => s.current === index && s.status !== 'done' && s.status !== 'caughtUp' && s.status !== 'idle');
    const grouped = new Map<string, { text: string; count: number }>();
    for (const q of questionsByStep.get(index) ?? []) {
      const key = normalizeQuestion(q.question);
      if (!key) continue;
      const entry = grouped.get(key) ?? { text: q.question.trim(), count: 0 };
      entry.count++;
      grouped.set(key, entry);
    }
    const timeBuckets = bucketEdges.map((start, i) => {
      const end = i === bucketEdges.length - 1 ? Infinity : bucketEdges[i + 1];
      const inBucket = (ms: number | null) => ms !== null && ms >= start && ms < end;
      return {
        label: end === Infinity ? `${start / 60000}+` : `${start / 60000}-${end / 60000}`,
        movedOn: times.filter(inBucket).length,
        onTrack: here.filter(s => s.status === 'onTrack' && inBucket(s.sinceMs)).length,
        slow: here.filter(s => s.status === 'slow' && inBucket(s.sinceMs)).length,
        stuck: here.filter(s => s.status === 'stuck' && inBucket(s.sinceMs)).length,
      };
    }).slice(0, bucketEdges.length);
    return {
      ...step, index, medianMs: median(times), onStep: here.length,
      stuck: here.filter(s => s.status === 'stuck').length, slow: here.filter(s => s.status === 'slow').length,
      questions: (questionsByStep.get(index) ?? []).length,
      explainedAt: raw.group.explainedSteps?.[step.stepId] ?? null,
      topQuestions: [...grouped.values()].sort((a, b) => b.count - a.count).slice(0, 5),
      timeBuckets,
    };
  });

  const medians = steps.map(s => s.medianMs).filter((v): v is number => v !== null);
  const usualStepMs = median(medians);
  let bottleneck: ClassroomView['bottleneck'] = null;
  const partViews: PartView[] = parts.map(p => {
    const inside = steps.slice(p.start, p.end + 1);
    const known = inside.map(s => s.medianMs).filter((v): v is number => v !== null);
    const hardest = inside.filter(s => s.stuck > 0).sort((a, b) => b.stuck - a.stuck)[0];
    const here = active.filter(s => s.part === p.index && s.status !== 'done' && s.status !== 'caughtUp' && s.status !== 'idle');
    return { ...p, steps: inside.length, live: live && p.index === parts.length - 1,
      here: here.length, onTrack: here.filter(s => s.status === 'onTrack').length, slow: here.filter(s => s.status === 'slow').length, stuck: here.filter(s => s.status === 'stuck').length,
      questions: inside.reduce((sum, s) => sum + s.questions, 0), medianMs: known.length ? known.reduce((a, b) => a + b, 0) : null, hardestStep: hardest ? hardest.index : null };
  });
  // The bottleneck is the part with the most stuck students, then the hardest step inside it.
  const worstPart = partViews.filter(p => p.stuck > 0).sort((a, b) => b.stuck - a.stuck || b.here - a.here)[0];
  if (worstPart) {
    const step = steps.slice(worstPart.start, worstPart.end + 1).sort((a, b) => b.stuck - a.stuck || b.onStep - a.onStep)[0];
    bottleneck = { index: step.index, part: worstPart.index, stuck: worstPart.stuck, onStep: worstPart.here, medianMs: step.medianMs, usualMs: usualStepMs };
  }

  const doneTimes = students.filter(s => s.status === 'done' || s.status === 'caughtUp').map(s => {
    const t = timing.get(s.memberId)!;
    const start = t.entered.find(v => v !== null) ?? null;
    const end = t.completed[total - 1];
    return start !== null && end !== null ? end - start : null;
  }).filter((v): v is number => v !== null);

  // Last 20 minutes in 2-minute buckets.
  const timeline = Array.from({ length: 10 }, (_, i) => {
    const at = now - (9 - i) * 120_000;
    let stuck = 0, done = 0;
    for (const s of active) {
      const t = timing.get(s.memberId)!;
      if (total && t.completed[total - 1] !== null && t.completed[total - 1]! <= at) { done++; continue; }
      for (let k = 0; k < total; k++) {
        const start = t.entered[k];
        if (start === null || start > at) continue;
        const end = t.completed[k] ?? Infinity;
        if (at < end && at - start >= STUCK_MS) { stuck++; break; }
      }
    }
    const questions = raw.questions.filter(q => q.at > at - 120_000 && q.at <= at).length;
    return { at, stuck, done, questions };
  });

  return {
    now,
    recording: raw.recording ? { recordingId: raw.recording.recordingId, name: raw.recording.name, live, createdAt: raw.recording.createdAt, steps: total } : null,
    summary: {
      active: active.length,
      averageProgress: active.length ? active.reduce((sum, s) => sum + s.progress, 0) / active.length : 0,
      done: count('done'), caughtUp: count('caughtUp'), onTrack: count('onTrack'), slow: count('slow'), stuck: count('stuck'), idle: count('idle'),
      recentQuestions: raw.questions.filter(q => q.at >= now - 10 * 60_000).length,
      fastestDoneMs: doneTimes.length ? Math.min(...doneTimes) : null,
      usualStepMs,
    },
    bottleneck,
    perStep: plan.map((_, index) => ({
      index,
      onTrack: active.filter(s => s.current === index && s.status === 'onTrack').length,
      slow: active.filter(s => s.current === index && s.status === 'slow').length,
      stuck: active.filter(s => s.current === index && s.status === 'stuck').length,
    })),
    doneCount: count('done') + count('caughtUp'),
    parts: partViews,
    steps,
    students: students.sort((a, b) => rank(a) - rank(b) || (b.sinceMs ?? 0) - (a.sinceMs ?? 0)),
    timeline,
    questions: raw.questions.slice().sort((a, b) => b.at - a.at).slice(0, 50).map(toQuestionView),
    limits: (() => {
      const counted = active.map(s => ({ memberId: s.memberId, name: s.name, used: s.promptsUsed, limit: s.promptLimit }));
      return {
        groupLimit: raw.group.promptLimit ?? null, askEnabled: raw.group.askEnabled !== false,
        used: counted.reduce((sum, s) => sum + s.used, 0),
        atLimit: counted.filter(s => s.limit !== null && s.used >= s.limit).length,
        nearLimit: counted.filter(s => s.limit !== null && s.used < s.limit && s.limit - s.used <= Math.max(1, Math.ceil(s.limit * 0.25))).length,
        unlimited: counted.filter(s => s.limit === null).length,
        top: counted.slice().sort((a, b) => b.used - a.used).slice(0, 5),
      };
    })(),
    announcements: raw.announcements,
    thresholds: { stuckMs: STUCK_MS, slowMs: SLOW_MS, stuckMinutes: STUCK_MS / 60_000, partGapSeconds },
  };
}

function rank(student: StudentView) {
  if (student.left) return 9;
  return { stuck: 0, slow: 1, onTrack: 2, caughtUp: 3, idle: 4, done: 5 }[student.status];
}

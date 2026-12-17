import { networkInterfaces } from "node:os";
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { portableStepSchema, mergeEvent } from "./portable.js";
import {
  app,
  dialog,
  shell,
  BrowserWindow,
  ipcMain,
  screen,
  safeStorage,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  clipboard,
} from "electron";
import { isProfileEncrypted, localCrypto } from "./local-crypto.js";
import { writeAtomic } from "./local-files.js";
import { encryptSharedRecording } from "./shared-recording.js";
import {
  announceSchema,
  classroomSettingsSchema,
  createGroupSchema,
  isBrowser,
  joinGroupSchema,
  keyLabel,
  memberActionSchema,
  overrideLimitSchema,
  pushGuideSchema,
  sameApp,
  stepActionSchema,
  stepVerbs,
  type Session,
  type UpdateInfo,
  type WindowInfo,
} from "./schemas.js";
import {
  downloadAndInstallUpdate,
  fetchLatestUpdate,
  openOfficialUpdateUrl,
} from "./updates.js";
import {
  LockedRecording,
  encryptLegacyRecordings as encryptLegacyRecordingFiles,
  listRecordings as listRecordingFiles,
  maxArchiveBytes,
  readRecording as readRecordingFile,
  recordingsDirectory as getRecordingsDirectory,
  writeRecordingArchive,
} from "./recording-archive.js";
import { MqttSyncController } from "./mqtt-sync.js";
import { NativeClient } from "./native-client.js";
import { shapeMotion, pickerMotion, recordedSize, drawingPlan, firstMissing, shapeTool, drawingBlocker, isFigma, figmaZoom } from "./figma-guide.js";
import { verifyOutcome } from "./outcome.js";
import {
  inferActivatedTarget,
  matchStudentElement,
  findPrerequisiteTab,
  buildStepInstruction,
  isMeaninglessCoarseClick,
  normalizeStepFlow,
  buildLaunchGuidance,
  browserPageMismatch,
  friendlyAppName,
} from "./target-match.js";
import { RecorderStore } from "./recorder-store.js";
import {
  DEFAULT_CAPTURE_RULES,
  StudentSyncStore,
  applyEnrichment,
  emptyStudentCache,
  hasSeqGap,
  loadCaptureRules,
  mergeSteps,
  shouldCaptureStep,
  type CaptureRules,
  type MqttGrant,
  type StudentCache,
} from "./sync-store.js";
import { placeChat, dockChatAway, type DockCorner } from "./chat-placement.js";
import { redactDeep, redactText } from "./redact.js";
import {
  buildClassroom,
  type ClassroomRaw,
  type PlanStep,
} from "./classroom.js";
import { buildParts, partOf } from "./parts.js";
import { matchFollow, inTutorialApp } from "./follow.js";
import {
  cursorTip,
  fitAround,
  placeGuideBuddy,
  pointAlongPath,
  dragPath,
  pointInRect,
  toDip,
  type Point,
  type Rect,
} from "./guide-geometry.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import {
  readFileSync,
  existsSync,
  unlinkSync,
  rmSync,
} from "node:fs";
const dir = path.dirname(fileURLToPath(import.meta.url));
const apiBase =
  process.env.LIGHTHOUSE_BACKEND_URL || "https://lighthouse-be.yanzz.dev";
const endpoint = new URL(apiBase);
if (
  endpoint.protocol !== "https:" &&
  !(
    endpoint.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(endpoint.hostname)
  )
)
  throw new Error("Backend requires HTTPS");
if (process.env.LIGHTHOUSE_PROFILE_DIR)
  app.setPath("userData", process.env.LIGHTHOUSE_PROFILE_DIR);
let session: Session | undefined,
  panel: BrowserWindow,
  toolbar: BrowserWindow,
  chat: BrowserWindow,
  marker: BrowserWindow,
  endMarker: BrowserWindow,
  buddy: BrowserWindow,
  tray: Tray;
let recorder: ChildProcess | undefined,
  recordingId = "",
  recording = false,
  queue: unknown[] = [],
  upload: Promise<void> | undefined,
  captured = 0,
  uploaded = 0,
  recordError = "",
  recordElapsedMs = 0,
  recordActiveSince = 0;
let quitting = false,
  hotkey = false,
  studentContext: WindowInfo | undefined,
  lastSeq = 0,
  lastRecording = "";
let lastEvent = "",
  guideStatus = "idle",
  stopRequested = false,
  recordingScope = "";
let journal: RecorderStore, syncStore: StudentSyncStore | undefined;
let captureRules: CaptureRules = DEFAULT_CAPTURE_RULES,
  studentCache: StudentCache | undefined,
  syncSaveTimer: ReturnType<typeof setTimeout> | undefined,
  cachedPlanProcess = "";
let catchUpPromise: Promise<{ added: number; online: boolean }> | undefined,
  lastInboxPollAt = 0,
  lastFollowPollAt = 0;
const seenInboxIds = new Set<string>();
const rulesFile = () =>
  path.join(app.getPath("userData"), "capture-rules.json");
let storage: ReturnType<typeof localCrypto>,
  deviceId = "";
function deviceInfo(groupScope: string) {
  const hash = createHmac("sha256", deviceId).update(groupScope).digest("hex");
  const scopedId =
    hash.slice(0, 8) +
    "-" +
    hash.slice(8, 12) +
    "-4" +
    hash.slice(13, 16) +
    "-8" +
    hash.slice(17, 20) +
    "-" +
    hash.slice(20, 32);
  return {
    deviceId: scopedId,
    localIps: [
      ...new Set(
        Object.values(networkInterfaces()).flatMap((rows) =>
          (rows || [])
            .filter(
              (r) =>
                r.family === "IPv4" &&
                !r.internal &&
                /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(
                  r.address,
                ),
            )
            .map((r) => r.address),
        ),
      ),
    ].slice(0, 8),
  };
}
function decryptLocal(data: Buffer) {
  return isProfileEncrypted(data)
    ? storage.decrypt(data)
    : safeStorage.decryptString(data);
}
let stopping: Promise<void> | undefined;
let recorderSaveTimer: ReturnType<typeof setTimeout> | undefined;
let uploadTimer: ReturnType<typeof setTimeout> | undefined;
let permanentSyncError = false,
  importing = false,
  sendFailures = 0,
  nextUploadAt = 0,
  rejectedSteps = 0,
  inFlight = 0;
let recordedEvents: any[] = [],
  lastExport = "",
  shortcutRows: { key: string; label: string; available?: boolean }[] = [],
  lastAction: any = null;
let updateInfo: UpdateInfo = {
  current: app.getVersion(),
  latest: null,
  available: false,
  checkedAt: null,
  stage: "idle",
};
let updateInFlight = false;
async function persistRecorder() {
  if (recorderSaveTimer) clearTimeout(recorderSaveTimer);
  recorderSaveTimer = undefined;
  if (!session || !journal || !recordingId) return;
  await journal.saveAsync({
    schemaVersion: 1,
    groupId: session.group.groupId,
    recordingId,
    queue,
    events: recordedEvents,
    captured,
    uploaded,
    elapsedMs: elapsedRecording(),
    stopRequested,
    importing,
  });
}
function scheduleRecorderSave() {
  if (recorderSaveTimer) return;
  recorderSaveTimer = setTimeout(() => {
    void persistRecorder().catch(() => {
      recordError = "Local storage failed. Recording paused.";
      void pause().catch(() => {});
      update();
    });
  }, 750);
}
function scheduleUpload() {
  if (uploadTimer || permanentSyncError || Date.now() < nextUploadAt) return;
  uploadTimer = setTimeout(() => {
    uploadTimer = undefined;
    if (recordingId && !stopRequested) void flush().catch(() => {});
  }, 500);
}
function enqueueStep(step: any) {
  if (step.enrichment && step.capture?.postState) {
    const queued = queue.findIndex(
      (entry: any) => entry.eventId === step.eventId && !entry.enrichment,
    );
    if (queued >= inFlight) {
      const prevTarget = (queue[queued] as any)?.target;
      const keepTarget =
        prevTarget &&
        !prevTarget.automationId &&
        prevTarget.name &&
        prevTarget.name !== "Canvas"
          ? prevTarget
          : step.target;
      queue[queued] = { ...step, target: keepTarget, enrichment: false };
      return;
    }
  }
  queue.push(step);
}
let hotkeyAt = 0,
  chatError = "";
let shortcutHelper: ChildProcess | undefined;
let chatAnchor = { x: 0, y: 0 };
let guidePoint: { x: number; y: number } | undefined,
  guideAvoidRect:
    | { x: number; y: number; width: number; height: number }
    | undefined,
  inGuideSession = false,
  dockedCorner: DockCorner = "bottom-right",
  guideWatcher: ChildProcess | undefined,
  buddyPosition: { x: number; y: number } | undefined;
let buddyBubble: { text: string; step: number; total: number } | undefined,
  buddyFlip = "";
function sendBuddyBubble(
  flipLeft = false,
  flipUp = false,
  cursorX?: number,
  cursorY?: number,
) {
  if (!buddy || buddy.isDestroyed()) return;
  buddy.webContents.send(
    "buddy:bubble",
    buddyBubble ? { ...buddyBubble, flipLeft, flipUp, cursorX, cursorY } : null,
  );
}
let chatSize = { expanded: false, width: 116, height: 180 };
let chatPlacement = "",
  guideVersion = 0,
  lastStepId = "",
  guideAbort: AbortController | undefined;
let cachedPlan:
    | { recordingId: string; steps: any[]; index: number }
    | undefined,
  preloadPromise: Promise<void> | undefined;
let pendingGuideCommand: any;
let conversation: { role: "user" | "assistant"; content: string }[] = [];
let pendingFile: string | undefined,
  importPreview: any = null;
let unlockedRecording:
  | Awaited<ReturnType<typeof readRecording>>["data"]
  | undefined;
let cursorAppearance = { color: "#3380ff", shape: "arrow" };
let selectedDisplayId = "primary";
function availableDisplays() {
  const all = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  return all.map((d, i) => {
    const r = screen.dipToScreenRect(null, d.bounds);
    return {
      id: String(d.id),
      primary: d.id === primaryId,
      label: `Display ${i + 1}${d.id === primaryId ? " (Primary)" : ""} · ${r.width}x${r.height}`,
      bounds: r,
    };
  });
}
function activeDisplayFilter() {
  const all = availableDisplays();
  if (all.length <= 1 || selectedDisplayId === "all") return undefined;
  if (selectedDisplayId === "primary")
    return all.find((d) => d.primary) || all[0];
  return (
    all.find((d) => d.id === selectedDisplayId) ||
    all.find((d) => d.primary) ||
    all[0]
  );
}
function fileArgument(args: string[]) {
  return args.find(
    (a) => path.isAbsolute(a) && a.toLowerCase().endsWith(".lighthouse"),
  );
}
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.exit(0);
app.on("second-instance", (_event, args) => {
  const file = fileArgument(args);
  if (file && panel)
    void previewRecording(file).catch((e) =>
      dialog.showErrorBox("Unable to open recording", e.message),
    );
  else if (panel) showPanel();
});
app.setAppUserModelId("com.lighthouse.labassistant");
let gesturePath: { points: Point[]; started: number } | undefined;
let activeGuideGeometry:
  | { bounds: Rect; step: any; normalized?: number[] | null }
  | undefined;
let lastBuddyBounds = "",
  lastChatBounds = "";
function setBuddyBoundsIfChanged(
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const key = `${x},${y},${width},${height}`;
  if (key === lastBuddyBounds) return;
  lastBuddyBounds = key;
  buddy.setBounds({ x, y, width, height });
}
function sizeChat(expanded: boolean, composerWidth = 116, replyHeight = 180) {
  chatSize = { expanded, width: composerWidth, height: replyHeight };
  const refPoint = guideAvoidRect
    ? {
        x: guideAvoidRect.x + guideAvoidRect.width / 2,
        y: guideAvoidRect.y + guideAvoidRect.height / 2,
      }
    : chatAnchor;
  const area = screen.getDisplayNearestPoint(refPoint).workArea;
  const requested = {
    width: expanded ? 350 : Math.max(52, Math.min(280, composerWidth + 16)),
    height: expanded ? Math.max(120, Math.min(330, replyHeight)) : 50,
  };
  const placed =
    inGuideSession || guideAvoidRect
      ? dockChatAway(area, requested, guideAvoidRect, dockedCorner)
      : placeChat(chatAnchor, area, requested);
  if ("corner" in placed) dockedCorner = placed.corner as DockCorner;
  const bKey = `${placed.bounds.x},${placed.bounds.y},${placed.bounds.width},${placed.bounds.height}`;
  if (bKey !== lastChatBounds) {
    lastChatBounds = bKey;
    chat.setBounds(placed.bounds);
  }
  const key = `${placed.above}:${placed.left}`;
  if (key !== chatPlacement) {
    chatPlacement = key;
    chat.webContents.send("chat:placement", {
      above: placed.above,
      left: placed.left,
    });
  }
}

const execute = promisify(execFile);
const nativePath = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "native/LighthouseBridge.exe")
    : path.join(dir, "../native/bin/LighthouseBridge.exe");
const nativeClient = new NativeClient(nativePath);
const webPreferences = {
  preload: path.join(dir, "preload.cjs"),
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
};
function secure(w: BrowserWindow) {
  w.setMenu(null);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
}
function save() {
  const p = path.join(app.getPath("userData"), "membership.enc");
  if (session) writeAtomic(p, storage.encrypt(JSON.stringify(session)));
  else if (existsSync(p)) unlinkSync(p);
}
class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
async function responseError(response: Response) {
  const data = await response.json().catch(() => null);
  return new ApiError(
    response.status,
    typeof data?.error === "string"
      ? data.error
      : "Request failed (HTTP " + response.status + ").",
  );
}
function isPermanentFailure(error: unknown) {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    ![408, 425, 429].includes(error.status)
  );
}
async function api(route: string, body?: unknown) {
  const timeoutMs =
    route === "/v1/guide" ? 75000 : route.includes("/steps") ? 30000 : 15000;
  const r = await fetch(apiBase + route, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(session ? { authorization: `Bearer ${session.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw await responseError(r);
  return r.json();
}
function native(args: string[]) {
  return nativeClient.request(args);
}
function elapsedRecording() {
  return (
    recordElapsedMs +
    (recording ? Math.max(0, performance.now() - recordActiveSince) : 0)
  );
}
function freezeRecording() {
  recordElapsedMs = elapsedRecording();
  recording = false;
  recordingScope = "";
}
function state() {
  const displays = availableDisplays();
  return {
    version: app.getVersion(),
    update: updateInfo,
    lastExport,
    importPreview,
    session: session ? { role: session.role, group: session.group } : null,
    recording,
    recordingId,
    captured,
    uploaded,
    pending: queue.length,
    recordError,
    recordElapsedMs: elapsedRecording(),
    recordingScope,
    hotkey,
    lastEvent,
    lastAction,
    hotkeyAt,
    chatError,
    guideStatus,
    guidePoint: guidePoint || null,
    helpRequested,
    examLock,
    displays,
    selectedDisplayId: displays.length > 1 ? selectedDisplayId : "all",
  };
}
async function checkForUpdate() {
  if (updateInFlight) return updateInfo;
  updateInfo = { ...updateInfo, stage: "checking", error: undefined };
  update();
  updateInfo = await fetchLatestUpdate(app.getVersion());
  update();
  return updateInfo;
}
async function installLatestUpdate() {
  if (updateInFlight) return { installing: true };
  updateInFlight = true;
  try {
    if (!updateInfo.checkedAt || !updateInfo.available || !updateInfo.downloadUrl) {
      updateInfo = await fetchLatestUpdate(app.getVersion());
      update();
    }
    if (!updateInfo.available) {
      return { upToDate: true, update: updateInfo };
    }
    return await downloadAndInstallUpdate(
      updateInfo,
      recordingId,
      (patch) => {
        updateInfo = { ...updateInfo, ...patch };
        update();
      },
      () => {
        void quit();
      },
    );
  } catch (err: any) {
    updateInfo = {
      ...updateInfo,
      stage: "error",
      error: err?.message || "Update failed. Try Official downloads.",
    };
    update();
    throw err;
  } finally {
    updateInFlight = false;
  }
}
async function openOfficialUpdate() {
  return openOfficialUpdateUrl(recordingId);
}
function update() {
  for (const w of [panel, toolbar, chat])
    if (w && !w.isDestroyed()) w.webContents.send("lab:state", state());
  sendIsland();
}
function setChatPassThrough(pass: boolean) {
  if (!chat || chat.isDestroyed()) return;
  try {
    chat.setIgnoreMouseEvents(pass, { forward: true });
  } catch {
    chat.setIgnoreMouseEvents(pass);
  }
}
function hideGuide(keepSession = false) {
  gesturePath = undefined;
  activeGuideGeometry = undefined;
  guideStatus = "dismissed";
  guidePoint = undefined;
  buddyBubble = undefined;
  buddyFlip = "";
  sendBuddyBubble();
  if (!keepSession) {
    inGuideSession = false;
    dockedCorner = "bottom-right";
    guideAvoidRect = undefined;
    setChatPassThrough(false);
  }
  const observer = guideWatcher;
  guideWatcher = undefined;
  observer?.kill();
  hideDragMarkers();
}
function hideChat() {
  guideVersion++;
  guideAbort?.abort();
  if (chat && !chat.isDestroyed()) chat.hide();
  hideGuide();
  if (
    !quitting &&
    session?.role === "student" &&
    panel &&
    !panel.isDestroyed() &&
    !panel.isVisible() &&
    buddy &&
    !buddy.isDestroyed()
  )
    buddy.showInactive();
}
function showManagement() {
  showPanel();
  panel.webContents.send("lab:management-open");
}
function showPanel() {
  panel.show();
  panel.focus();
  panel.webContents.send("lab:panel-open");
  update();
}
async function flush() {
  if (upload) return upload;
  const route = "/v1/recordings/" + recordingId + "/steps";
  let supportsBatch = true;
  let supportsDelta = true;
  upload = (async () => {
    while (queue.length) {
      const step = queue[0] as any;
      const batch = [];
      if (importing && supportsBatch) {
        for (const entry of queue.slice(0, 20)) {
          const candidate = [...batch, entry];
          if (Buffer.byteLength(JSON.stringify({ steps: candidate })) > 450_000)
            break;
          batch.push(entry);
        }
      }
      const size = batch.length > 1 ? batch.length : 1;
      inFlight = size;
      const isTargetOnly = Boolean(
        step.enrichment && step.target && !step.window && !step.capture?.postState,
      );
      try {
        if (size > 1) await api(route + "/batch", { steps: batch });
        else if (isTargetOnly)
          await api(route, {
            eventId: step.eventId,
            enrichment: true,
            target: step.target,
          });
        else if (supportsDelta && step.enrichment && step.capture?.postState)
          await api(route, {
            eventId: step.eventId,
            enrichment: true,
            postState: step.capture.postState,
          });
        else await api(route, step);
      } catch (error) {
        if (error instanceof ApiError) {
          if (size > 1 && [400, 404, 413, 422].includes(error.status)) {
            supportsBatch = false;
            continue;
          }
          if (
            size === 1 &&
            supportsDelta &&
            step.enrichment &&
            !isTargetOnly &&
            error.status === 400
          ) {
            supportsDelta = false;
            continue;
          }
          if (size === 1 && [400, 413, 422].includes(error.status)) {
            queue.shift();
            rejectedSteps++;
            scheduleRecorderSave();
            update();
            continue;
          }
        }
        throw error;
      } finally {
        inFlight = 0;
      }
      const sent = queue.splice(0, size) as { enrichment?: boolean }[];
      uploaded += sent.filter((entry) => !entry.enrichment).length;
      recordError = rejectedSteps ? rejectionNotice() : "";
      sendFailures = 0;
      nextUploadAt = 0;
      scheduleRecorderSave();
      update();
    }
  })();
  try {
    await upload;
    permanentSyncError = false;
  } catch (error) {
    permanentSyncError = isPermanentFailure(error);
    nextUploadAt =
      Date.now() + Math.min(60000, 1000 * 2 ** Math.min(++sendFailures, 6));
    recordError = permanentSyncError
      ? "Sync paused. Pending actions are saved locally. " +
        (error as Error).message
      : "Reconnecting...";
    await persistRecorder();
    update();
    throw error;
  } finally {
    upload = undefined;
  }
}
function rejectionNotice() {
  return (
    rejectedSteps +
    " actions were rejected by the server. The local archive contains the original actions."
  );
}
async function startRecorder() {
  const picked = activeDisplayFilter();
  const recArgs = picked
    ? [
        "record-all",
        String(picked.bounds.x),
        String(picked.bounds.y),
        String(picked.bounds.width),
        String(picked.bounds.height),
      ]
    : ["record-all"];
  recordError = "";
  recorder = spawn(nativePath(), recArgs, {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const child = recorder;
  await new Promise<void>((resolve, reject) => {
    let ready = false;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Recorder did not respond."));
    }, 10000);
    createInterface({ input: child.stdout! }).on("line", (line) => {
      try {
        const row = JSON.parse(line.replace(/^\uFEFF/, ""));
        if (row.kind === "ready") {
          ready = true;
          clearTimeout(timer);
          recordActiveSince = performance.now();
          recording = true;
          update();
          resolve();
        }
        if (row.kind === "recording-scope" && recorder === child) {
          recordingScope = row.process
            ? friendlyAppName(row.process)
            : "Protected or unavailable window";
          update();
        }
        if (row.kind === "step" || row.kind === "enrichment") {
          const clickCrop =
            row.kind === "step" && typeof row.step?.clickCrop === "string"
              ? row.step.clickCrop
              : "";
          const { clickCrop: _omitCrop, ...rawStep } = row.step || {};
          const validated = portableStepSchema.safeParse({
            ...rawStep,
            enrichment: row.kind === "enrichment",
          });
          if (!validated.success) {
            recordError =
              "A recording action had invalid data and was skipped.";
            update();
            return;
          }
          const capturedEvent = redactDeep(validated.data);
          if (!shouldCaptureStep(capturedEvent, captureRules)) return;
          if (row.kind === "step" && captured >= 2000) {
            void pause().catch(() => {});
            recordError =
              "Recording reached 2000 steps. Stop to save this lesson.";
            update();
            return;
          }
          const commitCaptured = () => {
            enqueueStep(capturedEvent);
            mergeEvent(recordedEvents, capturedEvent);
            if (row.kind === "step") {
              captured++;
              lastEvent = row.step.event;
              lastAction = {
                event: row.step.event,
                key: row.step.key || null,
                modifiers: row.step.modifiers || [],
                timestamp: row.step.timestamp || Date.now(),
              };
            }
            scheduleRecorderSave();
            update();
            scheduleUpload();
          };
          // Commit immediately so enrichments and fast follow-up clicks stay in strict order;
          // patch the step label asynchronously once vision responds.
          commitCaptured();
          if (clickCrop && session?.role === "assistant") {
            const owner = session;
            const stepEventId = capturedEvent.eventId;
            const stepRecordingId = recordingId;
            void api("/v1/vision/label-click", {
              imageBase64: clickCrop,
              process: capturedEvent.window.process,
              windowTitle: capturedEvent.window.title,
            })
              .then((labeled: any) => {
                const name =
                  typeof labeled?.label === "string"
                    ? labeled.label.trim().slice(0, 80)
                    : "";
                if (!name || session !== owner) return;
                const rawType =
                  typeof labeled?.controlType === "string"
                    ? labeled.controlType
                    : "Button";
                const controlType = [
                  "Button",
                  "MenuItem",
                  "TabItem",
                  "ListItem",
                ].includes(rawType)
                  ? rawType
                  : "Button";
                const nextTarget = { automationId: "", name, controlType };
                if (recordingId !== stepRecordingId) {
                  // Recording already stopped while vision was in flight; patch the server record directly.
                  void api("/v1/recordings/" + stepRecordingId + "/steps", {
                    eventId: stepEventId,
                    enrichment: true,
                    target: nextTarget,
                  }).catch(() => {});
                  return;
                }
                const local = recordedEvents.find(
                  (e: any) => e.eventId === stepEventId,
                );
                if (local) local.target = nextTarget;
                const queued = queue.findIndex(
                  (e: any) => e.eventId === stepEventId && !e.enrichment,
                );
                if (queued >= inFlight) {
                  (queue[queued] as any).target = nextTarget;
                } else {
                  queue.push({
                    eventId: stepEventId,
                    enrichment: true,
                    target: nextTarget,
                  });
                }
                scheduleRecorderSave();
                update();
                if (stopRequested) void flush().catch(() => {});
                else scheduleUpload();
              })
              .catch((error: unknown) => {
                console.warn(
                  "[vision-label]",
                  error instanceof Error ? error.message : String(error),
                );
              });
          }
        }
        if (row.kind === "error") {
          recordError = row.error;
          update();
          if (!ready) {
            clearTimeout(timer);
            reject(new Error(row.error));
          }
        }
      } catch {
        recordError = "Local storage failed. Recording paused.";
        void pause().catch(() => {});
        update();
      }
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("Windows recorder is unavailable."));
    });
    child.on("exit", () => {
      if (recorder === child) {
        recorder = undefined;
        freezeRecording();
        if (ready) recordError = "Recording paused. Click resume.";
        update();
      }
      if (!ready) {
        clearTimeout(timer);
        reject(new Error("Recorder failed to start."));
      }
    });
  });
}
async function pause() {
  const child = recorder;
  recorder = undefined;
  freezeRecording();
  update();
  if (child) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 2000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.stdin?.on("error", () => {});
      child.stdin?.write("stop\n");
    });
  }
  await persistRecorder();
}
async function stop(saveArchive = true) {
  if (stopping) return stopping;
  stopping = (async () => {
    if (!recordingId) return;
    stopRequested = true;
    await pause();
    let archiveError = "";
    if (saveArchive && !importing) {
      try {
        await archiveRecording();
      } catch {
        archiveError =
          "Recording synced, but the encrypted local archive could not be saved.";
      }
    }
    await flush();
    try {
      await api("/v1/recordings/" + recordingId + "/stop", {});
    } catch (error) {
      permanentSyncError = isPermanentFailure(error);
      throw error;
    }
    recordingId = "";
    stopRequested = false;
    importing = false;
    recordedEvents = [];
    queue = [];
    permanentSyncError = false;
    recordError = archiveError || (rejectedSteps ? rejectionNotice() : "");
    await journal.clearAsync();
    update();
    if (archiveError) throw new Error(archiveError);
  })();
  try {
    await stopping;
  } finally {
    stopping = undefined;
  }
}
async function record() {
  if (session?.role !== "assistant")
    throw new Error("Only assistants can record.");
  if (recordingId) throw new Error("Stop the current recording first.");
  captureRules = loadCaptureRules(rulesFile());
  const name =
    "Session " +
    new Date().toLocaleString("en-US", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const r = await api("/v1/recordings", { name, process: "*" });
  recordingId = r.recordingId;
  recordElapsedMs = 0;
  recordActiveSince = 0;
  captured = uploaded = 0;
  queue = [];
  recordedEvents = [];
  stopRequested = false;
  importing = false;
  rejectedSteps = 0;
  sendFailures = 0;
  nextUploadAt = 0;
  await persistRecorder();
  await startRecorder();
  return state();
}
function encryptLegacyRecordings() {
  encryptLegacyRecordingFiles(app.getPath("userData"), storage);
}
function recordingsDirectory() {
  return getRecordingsDirectory(app.getPath("userData"));
}
function readRecording(file: string, passphrase?: unknown) {
  return readRecordingFile(file, storage, passphrase);
}
function listRecordings() {
  return listRecordingFiles(app.getPath("userData"), storage);
}
async function archiveRecording() {
  if (!recordedEvents.length) return;
  const file = path.join(recordingsDirectory(), recordingId + ".lighthouse");
  if (lastExport === file) return;
  lastExport = await writeRecordingArchive(
    app.getPath("userData"),
    recordingId,
    recordedEvents,
    storage,
  );
}
async function previewRecording(file?: string, passphrase?: unknown) {
  if (!file) {
    const picked = await dialog.showOpenDialog(panel, {
      title: "Open recording",
      properties: ["openFile"],
      filters: [
        { name: "Lighthouse recording", extensions: ["lighthouse", "json"] },
      ],
    });
    if (picked.canceled) return;
    file = picked.filePaths[0];
  }
  unlockedRecording = undefined;
  try {
    const { data, shared } = await readRecording(file, passphrase);
    if (shared) unlockedRecording = data;
    importPreview = {
      name: data.name,
      fileName: path.basename(file),
      actions: data.steps.length,
      createdAt: data.createdAt,
      apps: [...new Set(data.steps.map((step) => step.window.process))],
    };
  } catch (error) {
    if (!(error instanceof LockedRecording)) throw error;
    importPreview = { locked: true, fileName: path.basename(file) };
  }
  pendingFile = file;
  showPanel();
  update();
  panel.webContents.send("lab:import-preview");
  return importPreview;
}
async function shareRecording(passphrase: unknown) {
  if (session?.role !== "assistant" || !pendingFile || importPreview?.locked)
    throw new Error("Open a recording to share first.");
  const owner = session,
    file = pendingFile;
  const data = unlockedRecording ?? (await readRecording(file)).data;
  const payload = await encryptSharedRecording(
    JSON.stringify(data),
    passphrase,
  );
  if (payload.length > maxArchiveBytes)
    throw new Error("Recording archive exceeds 32 MB.");
  const selected = await dialog.showSaveDialog(panel, {
    title: "Save encrypted recording",
    defaultPath: path.basename(file, path.extname(file)) + "-shared.lighthouse",
    filters: [
      { name: "Encrypted Lighthouse recording", extensions: ["lighthouse"] },
    ],
  });
  if (selected.canceled || !selected.filePath) return { saved: false };
  if (
    path.resolve(selected.filePath).toLowerCase() ===
    path.resolve(file).toLowerCase()
  )
    throw new Error("Choose a filename different from the original recording.");
  if (session !== owner || pendingFile !== file)
    throw new Error("Recording or group changed.");
  writeAtomic(selected.filePath, payload);
  return { saved: true };
}
async function importRecording(selectedFile?: string) {
  if (session?.role !== "assistant")
    throw new Error("Import is only available for assistants.");
  if (recordingId) throw new Error("Stop the active session before importing.");
  const picked = selectedFile
    ? { canceled: false, filePaths: [selectedFile] }
    : await dialog.showOpenDialog(panel, {
        title: "Import Lighthouse recording",
        properties: ["openFile"],
        filters: [
          { name: "Lighthouse recording", extensions: ["lighthouse", "json"] },
        ],
      });
  if (picked.canceled) return { cancelled: true };
  const data =
    (selectedFile === pendingFile && unlockedRecording) ||
    (await readRecording(picked.filePaths[0])).data;
  const recording = await api("/v1/recordings", {
    name: data.name,
    process: "*",
  });
  recordingId = recording.recordingId;
  recordedEvents = data.steps.map((e) => ({
    ...e,
    eventId: randomUUID(),
    enrichment: false,
  }));
  queue = [...recordedEvents];
  captured = queue.length;
  uploaded = 0;
  recordElapsedMs = 0;
  stopRequested = true;
  importing = true;
  rejectedSteps = 0;
  sendFailures = 0;
  nextUploadAt = 0;
  await persistRecorder();
  update();
  await stop(false);
  return { ok: true };
}
function managementFile(groupId: string) {
  return path.join(app.getPath("userData"), "management-" + groupId + ".enc");
}
async function clearSessionData() {
  mqttSync.reset();
  if (syncSaveTimer) {
    clearTimeout(syncSaveTimer);
    syncSaveTimer = undefined;
  }
  if (session) rmSync(managementFile(session.group.groupId), { force: true });
  await journal.clearAsync();
  await syncStore?.clearAsync();
  studentCache = undefined;
  seenInboxIds.clear();
  followPlan = undefined;
  followIndex = -1;
  followQueue = [];
  cachedPlan = undefined;
  cachedPlanProcess = "";
  preloadPromise = undefined;
  catchUpPromise = undefined;
  recordedEvents = [];
  queue = [];
  captured = 0;
  uploaded = 0;
  lastExport = "";
  pendingFile = undefined;
  importPreview = null;
  unlockedRecording = undefined;
  pendingGuideCommand = undefined;
}
async function management() {
  if (session?.role !== "assistant")
    throw new Error("Class management is only available for assistants.");
  const owner = session;
  const file = managementFile(owner.group.groupId);
  try {
    const [group, activity, classroom] = await Promise.all([
      api("/v1/group"),
      api("/v1/activity"),
      classroomView().catch(() => null),
    ]);
    const data = {
      group: group.group,
      members: group.members,
      questions: activity.questions,
      classroom,
      savedAt: Date.now(),
      offline: false,
    };
    if (session !== owner) throw new Error("Group changed.");
    writeAtomic(file, storage.encrypt(JSON.stringify(data)));
    return data;
  } catch (error) {
    if (session === owner && existsSync(file))
      return { ...JSON.parse(decryptLocal(readFileSync(file))), offline: true };
    throw error;
  }
}
const classroomPlans = new Map<
  string,
  { key: string; plan: PlanStep[]; raw: { stepId: string; seq: number }[] }
>();
async function classroomView() {
  const raw = (await api("/v1/classroom")) as ClassroomRaw & {
    recording: (ClassroomRaw["recording"] & { nextSeq?: number }) | null;
  };
  if (!raw.recording) return buildClassroom(raw, [], []);
  const recordingId = raw.recording.recordingId,
    key = `${raw.recording.nextSeq ?? 0}:${raw.recording.status}`;
  let cached = classroomPlans.get(recordingId);
  if (!cached || cached.key !== key) {
    const data = await api(`/v1/recordings/${recordingId}/steps?compact=1`);
    const rows: any[] = Array.isArray(data?.steps) ? data.steps : [];
    const plan = normalizeStepFlow(rows, "").map((step: any): PlanStep => {
      const target =
        step.target?.name ||
        step.target?.automationId ||
        step.target?.controlType ||
        "";
      const label =
        step.event === "keypress"
          ? `Press ${[...(step.modifiers || []), step.key].filter(Boolean).join("+")}`
          : `${stepVerbs[step.event] || "Use"} ${target}`.trim();
      return {
        stepId: step.stepId,
        seq: step.seq,
        event: step.event,
        label,
        instruction: buildStepInstruction(
          step,
          inferActivatedTarget(step),
          label + ".",
        ),
        app: friendlyAppName(step.window?.process || ""),
        process: step.window?.process || "",
        title: step.window?.title || "",
        url: step.window?.url ?? null,
        timestamp: Number(step.timestamp) || undefined,
      };
    });
    cached = {
      key,
      plan,
      raw: rows.map((row) => ({ stepId: row.stepId, seq: row.seq })),
    };
    classroomPlans.set(recordingId, cached);
  }
  return buildClassroom(raw, cached.plan, cached.raw);
}

// Students poll a small inbox for announcements and assistant nudges.
let inboxSince = 0,
  inboxBusy = false,
  helpRequested = false,
  caughtUp = false,
  caughtUpSeq = 0,
  examLock = false;
// Follow-along: matches the student's own clicks to the recorded steps on this PC.
let follower: ChildProcess | undefined,
  followRestart: ReturnType<typeof setTimeout> | undefined;
let followPlan:
    | { recordingId: string; steps: any[]; nextSeq: number; live: boolean }
    | undefined,
  followIndex = -1,
  followQueue: { stepId: string; at: number }[] = [],
  followActiveAt = 0,
  followSentActiveAt = 0,
  followSentAt = 0,
  followFlushTimer: ReturnType<typeof setTimeout> | undefined,
  followRefreshing = false;
function startFollower() {
  if (
    session?.role !== "student" ||
    follower ||
    quitting ||
    process.platform !== "win32"
  )
    return;
  const child = spawn(nativePath(), ["follow"], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  follower = child;
  createInterface({ input: child.stdout! }).on("line", (line) => {
    try {
      const row = JSON.parse(line.replace(/^\uFEFF/, ""));
      if (row.kind === "step" && follower === child) onFollowEvent(row.step);
    } catch {}
  });
  child.on("exit", () => {
    if (follower !== child) return;
    follower = undefined;
    if (session?.role === "student" && !quitting)
      followRestart = setTimeout(startFollower, 5000);
  });
  child.on("error", () => {});
  void refreshFollowPlan();
}
function stopFollower() {
  if (followRestart) clearTimeout(followRestart);
  followRestart = undefined;
  const child = follower;
  follower = undefined;
  try {
    child?.stdin?.write("\n");
  } catch {}
  child?.kill();
  followPlan = undefined;
  followIndex = -1;
  followQueue = [];
  followActiveAt = 0;
  followSentActiveAt = 0;
}
function ensureStudentCache(groupId: string): StudentCache {
  if (studentCache && studentCache.groupId === groupId) return studentCache;
  studentCache = emptyStudentCache(groupId, { examLock, inboxSince });
  return studentCache;
}
function saveStudentCache(immediate = false): Promise<void> {
  if (syncSaveTimer) {
    clearTimeout(syncSaveTimer);
    syncSaveTimer = undefined;
  }
  if (
    !syncStore ||
    !studentCache ||
    session?.role !== "student" ||
    studentCache.groupId !== session.group.groupId
  )
    return Promise.resolve();
  const snapshot: StudentCache = {
    ...studentCache,
    examLock,
    inboxSince,
    followQueue: [...followQueue],
  };
  studentCache = snapshot;
  if (immediate) return syncStore.saveAsync(snapshot).catch(() => {});
  syncSaveTimer = setTimeout(() => {
    syncSaveTimer = undefined;
    if (syncStore && studentCache)
      void syncStore.saveAsync(studentCache).catch(() => {});
  }, 500);
  return Promise.resolve();
}
function switchCacheRecording(recId: string, status = "") {
  if (session?.role !== "student") return;
  const cache = ensureStudentCache(session.group.groupId);
  if (cache.recordingId === recId) {
    if (status) cache.recordingStatus = status;
    return;
  }
  studentCache = {
    ...emptyStudentCache(session.group.groupId, { examLock, inboxSince }),
    recordingId: recId,
    recordingStatus: status,
  };
  cachedPlan = undefined;
  cachedPlanProcess = "";
  followPlan = undefined;
  followIndex = -1;
  followQueue = [];
  lastRecording = "";
  lastStepId = "";
  lastSeq = 0;
}
function rebuildStudentPlans(activeProcess = "", anchorStep?: any) {
  const cache = studentCache;
  if (!cache || !cache.recordingId || !cache.steps.length) {
    followPlan = undefined;
    cachedPlan = undefined;
    sendIsland();
    return;
  }
  const followSteps = normalizeStepFlow(cache.steps, "");
  followPlan = {
    recordingId: cache.recordingId,
    steps: followSteps,
    nextSeq: Math.max(cache.nextSeq, cache.lastSeq),
    live: cache.recordingStatus === "recording",
  };
  followIndex = cache.lastFollowedStepId
    ? followSteps.findIndex((s) => s.stepId === cache.lastFollowedStepId)
    : -1;
  const proc = activeProcess || cachedPlanProcess;
  cachedPlanProcess = proc;
  const keepId =
    anchorStep?.stepId ??
    (cachedPlan?.recordingId === cache.recordingId && cachedPlan.index >= 0
      ? cachedPlan.steps[cachedPlan.index]?.stepId
      : undefined) ??
    (cache.cursorStepId || undefined);
  const planned = proc ? normalizeStepFlow(cache.steps, proc) : followSteps;
  let idx = keepId ? planned.findIndex((s) => s.stepId === keepId) : -1;
  if (idx < 0 && anchorStep?.seq != null)
    idx = planned.findIndex((s) => s.seq >= Number(anchorStep.seq));
  if (idx < 0 && keepId && lastSeq > 0)
    idx = planned.findIndex((s) => s.seq >= lastSeq);
  if (idx < 0 && anchorStep) idx = 0;
  cachedPlan = {
    recordingId: cache.recordingId,
    steps: planned,
    index: planned.length ? Math.min(idx, planned.length - 1) : -1,
  };
  if (buddyBubble && cachedPlan.index >= 0) {
    buddyBubble = {
      ...buddyBubble,
      step: cachedPlan.index + 1,
      total: cachedPlan.steps.length,
    };
    const [fl, fu, x, y] = buddyFlip.split(":");
    sendBuddyBubble(
      fl === "true",
      fu === "true",
      x === undefined ? undefined : Number(x),
      y === undefined ? undefined : Number(y),
    );
  }
  sendIsland();
}
function applyExamLock(locked: boolean, notify: boolean) {
  if (locked === examLock) return;
  examLock = locked;
  if (locked) {
    hideGuide();
    pendingGuideCommand = undefined;
  }
  if (chat && !chat.isDestroyed())
    chat.webContents.send("chat:exam", { locked });
  if (notify && chat && !chat.isDestroyed() && chat.isVisible())
    chatNotice(
      locked
        ? "Exam Lock is on. Lighthouse is paused until your lab assistant turns it off."
        : "Exam Lock is off. You can ask Lighthouse again.",
      "announcement",
    );
  if (session?.role === "student") {
    ensureStudentCache(session.group.groupId);
    void saveStudentCache(true);
  }
  update();
}
async function notifyNewStepIfCaughtUp() {
  if (!caughtUp || !studentCache || studentCache.lastSeq <= caughtUpSeq) return;
  caughtUp = false;
  await ensureChatOpen();
  chat.webContents.send("chat:notice", {
    text:
      "Your assistant recorded a new step. Press " +
      keyLabel("Alt+Shift+N") +
      " to continue.",
    kind: "announcement",
  });
  update();
}
function catchUpRecording(
  recId: string,
  activeProcess = "",
  anchorStep?: any,
): Promise<{ added: number; online: boolean }> {
  if (!recId || session?.role !== "student")
    return Promise.resolve({ added: 0, online: false });
  if (examLock) return Promise.resolve({ added: 0, online: true });
  if (
    studentCache?.recordingId === recId &&
    studentCache.steps.length &&
    (activeProcess || anchorStep)
  )
    rebuildStudentPlans(activeProcess, anchorStep);
  const owner = session;
  const prev = catchUpPromise;
  const run = (prev ? prev.catch(() => undefined) : Promise.resolve()).then(
    async () => {
      if (session !== owner || examLock) return { added: 0, online: true };
      try {
        const after =
          studentCache?.recordingId === recId ? studentCache.lastSeq : 0;
        const data = await api(
          `/v1/recordings/${recId}/steps?compact=1${after > 0 ? "&afterSeq=" + after : ""}`,
        );
        if (session !== owner) return { added: 0, online: false };
        const rows = Array.isArray(data?.steps) ? data.steps : [];
        const cache =
          studentCache?.recordingId === recId
            ? studentCache
            : {
                ...emptyStudentCache(owner.group.groupId, {
                  examLock,
                  inboxSince,
                }),
                recordingId: recId,
              };
        const merged = mergeSteps(cache.steps, rows);
        studentCache = {
          ...cache,
          steps: merged.steps,
          lastSeq: merged.lastSeq,
          nextSeq: Math.max(cache.nextSeq, merged.lastSeq),
        };
        rebuildStudentPlans(activeProcess, anchorStep);
        void saveStudentCache();
        if (merged.added) void notifyNewStepIfCaughtUp();
        return { added: merged.added, online: true };
      } catch (error) {
        if (error instanceof ApiError && error.status === 423) {
          applyExamLock(true, true);
          return { added: 0, online: true };
        }
        return { added: 0, online: false };
      }
    },
  );
  catchUpPromise = run.finally(() => {
    if (catchUpPromise === run) catchUpPromise = undefined;
  });
  return run;
}
function rememberInboxId(id: unknown) {
  if (typeof id !== "string" || !id) return true;
  if (seenInboxIds.has(id)) return false;
  seenInboxIds.add(id);
  if (seenInboxIds.size > 500) {
    const oldest = seenInboxIds.values().next().value;
    if (oldest) seenInboxIds.delete(oldest);
  }
  return true;
}
async function handleInboxItems(announcements: any[], nudges: any[]) {
  let changed = false;
  for (const announcement of announcements) {
    if (!rememberInboxId(announcement?.announcementId)) continue;
    if (typeof announcement?.at === "number")
      inboxSince = Math.max(inboxSince, announcement.at);
    changed = true;
    await ensureChatOpen();
    chatNotice(
      "Announcement from your assistant: " + announcement.text,
      "announcement",
    );
  }
  for (const nudge of nudges) {
    if (!rememberInboxId(nudge?.nudgeId)) continue;
    if (typeof nudge?.at === "number")
      inboxSince = Math.max(inboxSince, nudge.at);
    changed = true;
    if (nudge.kind === "coming") {
      await ensureChatOpen();
      chatNotice("Your lab assistant is coming to your desk.", "announcement");
      helpRequested = false;
      continue;
    }
    if (nudge.kind !== "guide") continue;
    hideGuide(true);
    if (cachedPlan && cachedPlan.recordingId === nudge.recordingId) {
      const index = cachedPlan.steps.findIndex(
        (step) => step.stepId === nudge.stepId || step.seq >= nudge.seq,
      );
      cachedPlan.index = Math.max(
        -1,
        (index < 0 ? cachedPlan.steps.length : index) - 1,
      );
    } else {
      cachedPlan = undefined;
      lastRecording = nudge.recordingId;
      lastSeq = Math.max(0, nudge.seq - 1);
      if (typeof nudge.recordingId === "string")
        void catchUpRecording(nudge.recordingId);
    }
    await ensureChatOpen();
    chat.webContents.send("chat:remote-guide", { seq: nudge.seq });
  }
  if (changed) {
    void saveStudentCache();
    update();
  }
}
function syncFromServer() {
  void pollInbox();
  void refreshFollowPlan().then(() => flushFollow(true));
}
const mqttSync = new MqttSyncController({
  getSession: () => session,
  isQuitting: () => quitting,
  saveSession: () => save(),
  fetchGrant: () =>
    api("/v1/mqtt").catch((error: unknown) =>
      error instanceof ApiError && [404, 501].includes(error.status)
        ? { unsupported: true }
        : null,
    ),
  onConnect: () => syncFromServer(),
  onMessage: (topic, payload, grant) => handleMqttMessage(topic, payload, grant),
});
function stopMqtt() {
  mqttSync.stop();
}
function startMqtt() {
  return mqttSync.start();
}
function handleMqttMessage(topic: string, raw: Buffer, grant: MqttGrant) {
  let msg: any;
  try {
    msg = JSON.parse(raw.toString("utf8"));
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object" || session?.role !== "student") return;
  if (topic === grant.topics.state) {
    if (msg.closed === true) {
      stopMqtt();
      applyExamLock(true, false);
      if (chat && !chat.isDestroyed() && chat.isVisible())
        chatNotice("Your assistant closed this group.", "announcement");
      return;
    }
    if (typeof msg.askEnabled === "boolean") {
      applyExamLock(!msg.askEnabled, true);
      if (islandStudent)
        islandStudent = { ...islandStudent, askEnabled: msg.askEnabled };
    }
    const latestId =
      typeof msg.latestRecordingId === "string" ? msg.latestRecordingId : "";
    const nextSeq = Number(msg.nextSeq || 0);
    const status =
      typeof msg.recordingStatus === "string" ? msg.recordingStatus : "";
    if (latestId && nextSeq > 0) {
      switchCacheRecording(latestId, status);
      const cache = ensureStudentCache(session.group.groupId);
      cache.nextSeq = Math.max(cache.nextSeq, nextSeq);
      if (followPlan) followPlan.live = status === "recording";
      if (islandStudent)
        islandStudent = { ...islandStudent, live: status === "recording" };
      void saveStudentCache();
      sendIsland();
      if (!examLock && cache.lastSeq < nextSeq) void catchUpRecording(latestId);
    }
    return;
  }
  if (topic === grant.topics.steps) {
    if (examLock) return;
    if (
      msg.kind === "step" &&
      msg.step &&
      typeof msg.step.recordingId === "string" &&
      typeof msg.step.seq === "number"
    ) {
      switchCacheRecording(msg.step.recordingId, "recording");
      const cache = ensureStudentCache(session.group.groupId);
      cache.nextSeq = Math.max(cache.nextSeq, msg.step.seq);
      // Avoid advancing lastSeq past a missing step; backfill contiguous history via ?afterSeq=.
      if (hasSeqGap(cache.lastSeq, msg.step.seq)) {
        void catchUpRecording(msg.step.recordingId);
        return;
      }
      const merged = mergeSteps(cache.steps, [msg.step]);
      studentCache = {
        ...cache,
        steps: merged.steps,
        lastSeq: merged.lastSeq,
        nextSeq: Math.max(cache.nextSeq, merged.lastSeq),
      };
      rebuildStudentPlans();
      void saveStudentCache();
      if (merged.added) void notifyNewStepIfCaughtUp();
    } else if (
      msg.kind === "enrichment" &&
      typeof msg.recordingId === "string" &&
      typeof msg.eventId === "string" &&
      (msg.postState || msg.target)
    ) {
      const cache = studentCache;
      if (cache && cache.recordingId === msg.recordingId) {
        const updated = applyEnrichment(
          cache.steps,
          msg.eventId,
          msg.postState,
          msg.target,
        );
        if (updated) {
          studentCache = { ...cache, steps: updated };
          rebuildStudentPlans();
          void saveStudentCache();
        }
      }
    }
    return;
  }
  if (
    topic === grant.topics.broadcast &&
    msg.kind === "announcement" &&
    msg.announcement
  ) {
    void handleInboxItems([msg.announcement], []);
    return;
  }
  if (topic === grant.topics.inbox) {
    if (msg.kind === "nudge" && msg.nudge)
      void handleInboxItems([], [msg.nudge]);
    else if (msg.kind === "helped") {
      helpRequested = false;
      update();
    }
  }
}
async function refreshFollowPlan() {
  if (session?.role !== "student" || followRefreshing) return;
  followRefreshing = true;
  lastFollowPollAt = Date.now();
  const owner = session;
  try {
    const group = await api("/v1/group");
    if (session !== owner) return;
    if (group.group?.askEnabled === false) {
      applyExamLock(true, true);
      return;
    }
    const rec = (group.recordings || [])
      .filter((r: any) => Number(r.nextSeq || 0) > 0)
      .sort((a: any, b: any) => b.createdAt - a.createdAt)[0];
    if (!rec) {
      if (studentCache?.recordingId) {
        studentCache = emptyStudentCache(owner.group.groupId, {
          examLock,
          inboxSince,
        });
        rebuildStudentPlans();
        void saveStudentCache();
      }
      return;
    }
    switchCacheRecording(rec.recordingId, rec.status);
    const cache = ensureStudentCache(owner.group.groupId);
    cache.nextSeq = Math.max(cache.nextSeq, Number(rec.nextSeq));
    if (!examLock && cache.lastSeq < Number(rec.nextSeq)) {
      await catchUpRecording(rec.recordingId);
    } else {
      if (followPlan) followPlan.live = rec.status === "recording";
      sendIsland();
      void saveStudentCache();
    }
  } catch {
  } finally {
    followRefreshing = false;
  }
}
function markObserved(step: any) {
  if (!studentCache || !step.stepId || studentCache.recordingId !== step.recordingId) return;
  const ids = studentCache.observedIds ??= [];
  if (!ids.includes(step.stepId)) ids.push(step.stepId);
  void saveStudentCache();
}
function onFollowEvent(step: any) {
  const plan = followPlan;
  if (!plan || !plan.steps.length) return;
  if (inTutorialApp(plan.steps, step))
    followActiveAt = Number(step.timestamp) || Date.now();
  const drawing = drawingPlan(plan.steps);
  // The same click also arrives from the passive recorder. During guidance
  // only the dedicated watcher knows whether it hit the expected target.
  if (drawing && (guideWatcher || pendingGuideCommand || inGuideSession)) return;
  const position = drawing ? firstMissing(plan.steps, studentCache?.observedIds) - 1 : followIndex;
  const next = matchFollow(plan.steps, position, step, drawing ? 1 : undefined);
  if (next <= position) return;
  followIndex = next;
  const matched = plan.steps[next];
  markObserved(matched);
  followQueue.push({
    stepId: matched.stepId,
    at: Number(step.timestamp) || Date.now(),
  });
  if (followQueue.length > 200) followQueue.splice(0, followQueue.length - 200);
  if (studentCache && studentCache.recordingId === plan.recordingId) {
    studentCache.lastFollowedStepId = matched.stepId;
    void saveStudentCache();
  }
  // Keep "Next step" and the AI context in line with where the student really is.
  if (!guideWatcher) {
    lastRecording = plan.recordingId;
    lastSeq = matched.seq;
    lastStepId = matched.stepId;
    if (cachedPlan && cachedPlan.recordingId === plan.recordingId) {
      const index = cachedPlan.steps.findIndex(
        (s) => s.stepId === matched.stepId,
      );
      if (index > cachedPlan.index) cachedPlan.index = index;
    }
  }
  if (followFlushTimer) clearTimeout(followFlushTimer);
  followFlushTimer = setTimeout(() => {
    followFlushTimer = undefined;
    void flushFollow();
  }, 2000);
  sendIsland();
}
async function flushFollow(force = false) {
  const plan = followPlan;
  if (session?.role !== "student" || !plan) return;
  const activeChanged = followActiveAt > followSentActiveAt;
  if (
    !followQueue.length &&
    !(activeChanged && (force || Date.now() - followSentAt >= 30000))
  )
    return;
  const steps = followQueue.splice(0, 50);
  try {
    await api("/v1/follow", {
      recordingId: plan.recordingId,
      steps,
      activeAt: followActiveAt || null,
      clientNow: Date.now(),
    });
    followSentAt = Date.now();
    followSentActiveAt = followActiveAt;
    void saveStudentCache();
  } catch {
    followQueue.unshift(...steps);
  }
}
/** How far the student is from the assistant during a live recording. */
function followStatus() {
  const plan = followPlan;
  if (!plan || !plan.steps.length) return null;
  const guided =
    cachedPlan && cachedPlan.recordingId === plan.recordingId
      ? cachedPlan.steps[cachedPlan.index]?.stepId
      : undefined;
  const guidedIndex = guided
    ? plan.steps.findIndex((s) => s.stepId === guided)
    : -1;
  const done = drawingPlan(plan.steps)
    ? firstMissing(plan.steps, studentCache?.observedIds) - 1
    : Math.max(followIndex, guidedIndex);
  const behind = plan.steps.length - 1 - done;
  const next = plan.steps[Math.min(plan.steps.length - 1, done + 1)];
  return {
    live: plan.live,
    done,
    total: plan.steps.length,
    behind: Math.max(0, behind),
    behindMs:
      behind > 0 && next?.timestamp
        ? Math.max(0, Date.now() - Number(next.timestamp))
        : 0,
    app: friendlyAppName(next?.window?.process || ""),
    assistantApp: friendlyAppName(plan.steps.at(-1)?.window?.process || ""),
    assistantPart: (() => {
      const parts = buildParts(
        plan.steps.map((s) => ({
          stepId: s.stepId,
          seq: s.seq,
          process: s.window?.process,
          title: s.window?.title,
          url: s.window?.url ?? null,
          timestamp: Number(s.timestamp) || undefined,
          label: s.target?.name || "",
        })),
      );
      return parts.length;
    })(),
  };
}
function chatNotice(text: string, kind = "notice") {
  if (!chat || chat.isDestroyed()) return;
  chat.webContents.send("chat:notice", { text, kind });
}
async function ensureChatOpen() {
  if (!chat || chat.isDestroyed() || session?.role !== "student") return;
  if (!chat.isVisible()) await openChat();
}
async function pollInbox() {
  if (session?.role !== "student" || inboxBusy) return;
  inboxBusy = true;
  lastInboxPollAt = Date.now();
  const owner = session;
  try {
    const inbox = await api("/v1/inbox?since=" + inboxSince);
    if (session !== owner) return;
    applyExamLock(inbox.examLock === true, Boolean(inboxSince));
    if (!inboxSince) {
      inboxSince = inbox.now;
      helpRequested = Boolean(inbox.helpRequestedAt);
      void saveStudentCache();
      return;
    }
    helpRequested = Boolean(inbox.helpRequestedAt);
    if (caughtUp && cachedPlan) {
      const group = await api("/v1/group").catch(() => null);
      const rec = (group?.recordings || []).find(
        (r: any) => r.recordingId === cachedPlan!.recordingId,
      );
      if (rec && Number(rec.nextSeq || 0) > caughtUpSeq) {
        caughtUp = false;
        await ensureChatOpen();
        chat.webContents.send("chat:notice", {
          text:
            "Your assistant recorded a new step. Press " +
            keyLabel("Alt+Shift+N") +
            " to continue.",
          kind: "announcement",
        });
      }
    }
    await handleInboxItems(
      Array.isArray(inbox.announcements) ? inbox.announcements : [],
      Array.isArray(inbox.nudges) ? inbox.nudges : [],
    );
    update();
  } catch {
  } finally {
    inboxBusy = false;
  }
}
async function toggleHelp() {
  if (session?.role !== "student") return;
  const result = await api("/v1/help", { cancel: helpRequested });
  helpRequested = result.requested;
  await ensureChatOpen();
  chatNotice(
    helpRequested
      ? "Your lab assistant has been asked to come to your desk. Keep trying while you wait."
      : "You cancelled the request for your assistant.",
    "notice",
  );
  update();
}
function nextStepShortcut() {
  if (session?.role !== "student") return;
  void ensureChatOpen().then(() =>
    chat.webContents.send("chat:remote-guide", {}),
  );
}
// Status island: a notch at the top of the primary display. Collapsed it shows
// one line of live status; on hover it expands with class or student details.
const islandSize = {
  collapsed: { width: 230, height: 34 },
  expanded: { width: 500, height: 290 },
};
let island: BrowserWindow | undefined,
  islandEnabled = true,
  islandOpen = false,
  islandHoverTimer: ReturnType<typeof setTimeout> | undefined;
let islandClass: any = null,
  islandStudent: {
    prompt: { used: number; limit: number | null } | null;
    askEnabled: boolean;
    live: boolean;
  } | null = null,
  islandFetchedAt = 0,
  islandBusy = false;
function islandPrefFile() {
  return path.join(app.getPath("userData"), "island.json");
}
function islandBounds(open: boolean) {
  const display = screen.getPrimaryDisplay().bounds,
    size = open ? islandSize.expanded : islandSize.collapsed;
  return {
    x: Math.round(display.x + (display.width - size.width) / 2),
    y: display.y,
    width: size.width,
    height: size.height,
  };
}
function islandShouldShow() {
  return islandEnabled && Boolean(session) && !quitting;
}
function recordToggle() {
  return (
    recording
      ? pause()
      : recordingId
        ? stopRequested
          ? Promise.reject(new Error("Session is finishing."))
          : startRecorder()
        : record()
  ).catch((e) => {
    recordError = e.message;
    update();
  });
}
function islandPayload() {
  if (!session) return null;
  const plan =
    cachedPlan && cachedPlan.recordingId === lastRecording
      ? cachedPlan
      : undefined;
  return {
    role: session.role,
    group: { name: session.group.name },
    size: islandSize.collapsed,
    examLock:
      session.role === "assistant"
        ? islandClass?.limits?.askEnabled === false
        : examLock,
    keys: {
      ask: keyLabel("Alt+L"),
      next: keyLabel("Alt+Shift+N"),
      help: keyLabel("Alt+Shift+H"),
      dashboard: keyLabel("Alt+Shift+M"),
      map: keyLabel("Alt+Shift+P"),
      record: keyLabel("Alt+Shift+R"),
      stop: keyLabel("Alt+Shift+S"),
    },
    recording:
      session.role === "assistant" && recordingId
        ? {
            active: true,
            paused: !recording,
            elapsedMs: elapsedRecording(),
            captured,
            part: islandClass?.parts?.at?.(-1)?.name ?? "",
          }
        : null,
    class: session.role === "assistant" ? islandClass : null,
    student:
      session.role === "student"
        ? {
            step:
              plan && plan.steps.length
                ? studentPartInfo(plan)
                : followPlan && followPlan.steps.length && followIndex >= 0
                  ? studentPartInfo({
                      steps: followPlan.steps,
                      index: Math.min(
                        followPlan.steps.length - 1,
                        followIndex + 1,
                      ),
                    })
                  : null,
            caughtUp,
            follow: followStatus(),
            following: Boolean(follower),
            guiding: Boolean(guidePoint),
            helpRequested,
            askEnabled: islandStudent?.askEnabled !== false && !examLock,
            examLock,
            prompt: islandStudent?.prompt ?? null,
            instruction: buddyBubble?.text ?? "",
            lastQuestion:
              [...conversation]
                .reverse()
                .find((turn) => turn.role === "user")
                ?.content?.slice(0, 140) ?? "",
          }
        : null,
  };
}
function studentPartInfo(plan: { steps: any[]; index: number }) {
  const current = Math.min(plan.steps.length, Math.max(1, plan.index + 1));
  const parts = buildParts(
    plan.steps.map((s) => ({
      stepId: s.stepId,
      seq: s.seq,
      process: s.window?.process,
      title: s.window?.title,
      url: s.window?.url ?? null,
      timestamp: Number(s.timestamp) || undefined,
      label: s.target?.name || "",
    })),
  );
  const p = parts[partOf(parts, current - 1)];
  return {
    current,
    total: plan.steps.length,
    part: p
      ? {
          index: p.index + 1,
          total: parts.length,
          name: p.name,
          step: current - p.start,
          steps: p.end - p.start + 1,
        }
      : null,
    live: islandStudent?.live === true,
  };
}
function sendIsland() {
  if (island && !island.isDestroyed() && island.isVisible())
    island.webContents.send("island:data", islandPayload());
}
function syncIsland() {
  if (!island || island.isDestroyed()) return;
  if (!islandShouldShow()) {
    islandOpen = false;
    island.hide();
    return;
  }
  island.setBounds(islandBounds(islandOpen));
  island.setAlwaysOnTop(true, "screen-saver");
  if (!island.isVisible()) island.showInactive();
  sendIsland();
}
function setIslandHover(hovering: boolean) {
  if (islandHoverTimer) clearTimeout(islandHoverTimer);
  islandHoverTimer = setTimeout(
    () => {
      islandHoverTimer = undefined;
      if (
        !island ||
        island.isDestroyed() ||
        hovering === islandOpen ||
        !islandShouldShow()
      )
        return;
      islandOpen = hovering;
      if (hovering) {
        island.setBounds(islandBounds(true));
        island.webContents.send("island:mode", { open: true });
        void refreshIsland(true);
      } else {
        island.webContents.send("island:mode", { open: false });
        setTimeout(() => {
          if (!islandOpen && island && !island.isDestroyed())
            island.setBounds(islandBounds(false));
        }, 240);
      }
    },
    hovering ? 90 : 320,
  );
}
async function refreshIsland(force = false) {
  if (!islandShouldShow() || islandBusy) return;
  if (
    !force &&
    Date.now() - islandFetchedAt <
      (islandOpen
        ? 5000
        : session?.role === "student" && mqttSync.isConnected()
          ? 30000
          : 15000)
  )
    return;
  islandBusy = true;
  const owner = session!;
  try {
    if (owner.role === "assistant") {
      const view = await classroomView();
      if (session !== owner) return;
      islandClass = view.recording
        ? {
            recordingName: view.recording.name,
            live: view.recording.live,
            summary: view.summary,
            perStep: view.perStep,
            doneCount: view.doneCount,
            stuckMinutes: view.thresholds.stuckMinutes,
            bottleneck: view.bottleneck
              ? {
                  index: view.bottleneck.index,
                  label: view.steps[view.bottleneck.index]?.label ?? "",
                  stuck: view.bottleneck.stuck,
                  part: view.bottleneck.part,
                  partName: view.parts[view.bottleneck.part]?.name ?? "",
                  stepInPart:
                    view.bottleneck.index -
                    (view.parts[view.bottleneck.part]?.start ?? 0) +
                    1,
                  partSteps: view.parts[view.bottleneck.part]?.steps ?? 0,
                }
              : null,
            needsHelp: view.students
              .filter((s) => !s.left && s.status === "stuck")
              .slice(0, 6)
              .map((s) => ({
                memberId: s.memberId,
                name: s.name,
                step: s.current + 1,
                part: s.part + 1,
                partName: view.parts[s.part]?.name ?? "",
                stepInPart: s.stepInPart + 1,
                partSteps: view.parts[s.part]?.steps ?? 0,
                stepLabel: view.steps[s.current]?.label ?? "",
                sinceMs: s.sinceMs,
                help: Boolean(s.helpRequestedAt),
                reason: s.reasons[0]?.text ?? "",
              })),
            questions: view.questions.slice(0, 4).map((q) => {
              const part =
                q.askedOnStep === null
                  ? undefined
                  : view.parts.find(
                      (p) =>
                        q.askedOnStep! >= p.start && q.askedOnStep! <= p.end,
                    );
              return {
                name: q.name,
                text: q.text,
                at: q.at,
                step: q.askedOnStep === null ? null : q.askedOnStep + 1,
                part: part ? part.index + 1 : null,
                stepInPart:
                  part && q.askedOnStep !== null
                    ? q.askedOnStep - part.start + 1
                    : null,
                app: q.app,
                mode: q.mode,
              };
            }),
            limits: view.limits,
            steps: view.steps.length,
            stepLabels: view.steps.map((step) => step.label),
            parts: view.parts.map((p) => ({
              index: p.index,
              name: p.name,
              steps: p.steps,
              here: p.here,
              stuck: p.stuck,
              slow: p.slow,
              onTrack: p.onTrack,
              live: p.live,
            })),
            caughtUp: view.summary.caughtUp,
          }
        : {
            recordingName: "",
            summary: view.summary,
            perStep: [],
            parts: [],
            caughtUp: 0,
            doneCount: 0,
            stuckMinutes: view.thresholds.stuckMinutes,
            bottleneck: null,
            needsHelp: [],
            questions: [],
            limits: view.limits,
            steps: 0,
          };
    } else {
      const group = await api("/v1/group");
      if (session !== owner) return;
      const rec =
        (group.recordings || []).find(
          (r: any) =>
            r.recordingId === (cachedPlan?.recordingId || lastRecording),
        ) ?? (group.recordings || [])[0];
      islandStudent = {
        prompt: group.promptUsage ?? null,
        askEnabled: group.group?.askEnabled !== false,
        live: rec?.status === "recording",
      };
    }
    islandFetchedAt = Date.now();
    sendIsland();
  } catch {
  } finally {
    islandBusy = false;
  }
}
function setIslandEnabled(enabled: boolean) {
  islandEnabled = enabled;
  writeAtomic(islandPrefFile(), JSON.stringify({ enabled }));
  syncIsland();
  if (enabled) void refreshIsland(true);
  return { enabled };
}
function islandAction(input: any) {
  const command = typeof input?.command === "string" ? input.command : "";
  if (session?.role === "assistant") {
    if (command === "dashboard") return showManagement();
    if (command === "progress-map") {
      showPanel();
      panel.webContents.send("lab:progress-map");
      return;
    }
    if (
      command === "student" &&
      typeof input.memberId === "string" &&
      /^[0-9a-f-]{36}$/i.test(input.memberId)
    ) {
      showPanel();
      panel.webContents.send("lab:open-student", input.memberId);
      return;
    }
    if (command === "record-toggle") return void recordToggle();
    if (command === "record-stop")
      return void stop()
        .then(showManagement)
        .catch((e) => {
          recordError = e.message;
          update();
        });
  }
  if (session?.role === "student") {
    if (command === "ask")
      return void openChat().catch((error) => {
        chatError = error.message;
        update();
      });
    if (command === "next") return nextStepShortcut();
    if (command === "help")
      return void toggleHelp().catch((error) => {
        chatError = error.message;
        update();
      });
  }
  throw new Error("Unknown island action.");
}
function scrollChat(direction: "up" | "down") {
  if (!chat || chat.isDestroyed() || !chat.isVisible()) return;
  chat.webContents.send("chat:scroll", { direction });
}
function setupShortcuts() {
  shortcutRows = [];
  const register = (key: string, label: string, fn: () => void) => {
    const available = globalShortcut.register(key, fn);
    shortcutRows.push({ key: keyLabel(key), label, available });
  };
  register("Alt+G", "Open group / manage class", showPanel);
  register("Alt+H", "Hide panel and helper", () => {
    panel.hide();
    hideChat();
  });
  register("Alt+Shift+K", "View shortcuts", () => {
    showPanel();
    panel.webContents.send("lab:shortcuts");
  });
  register("Alt+Shift+I", "Show / hide status island", () => {
    setIslandEnabled(!islandEnabled);
  });
  if (session?.role === "assistant") {
    register("Alt+Shift+M", "Open class dashboard", showManagement);
    register("Alt+Shift+P", "Open progress map", () => {
      showPanel();
      panel.webContents.send("lab:progress-map");
    });
  }
  if (session?.role === "student") {
    register("Alt+Shift+N", "Continue to the next step", nextStepShortcut);
    register("Alt+Shift+H", "Ask the assistant to come to your desk", () => {
      void toggleHelp().catch((error) => {
        chatError = error.message;
        update();
      });
    });
  }
  if (session?.role === "assistant") {
    register("Alt+Shift+R", "Start / pause / resume recording", () => {
      void recordToggle();
    });
    register("Alt+Shift+S", "Stop and save recording", () => {
      void stop()
        .then(showManagement)
        .catch((e) => {
          recordError = e.message;
          update();
        });
    });
    register("Alt+Shift+O", "Open recordings folder", () => {
      void shell.openPath(recordingsDirectory());
    });
  }
  if (session?.role === "student") {
    shortcutRows.push({
      key: keyLabel("Alt+L"),
      label: "Open / close chat",
      available: hotkey,
    });
    if (process.platform !== "win32") {
      register("Alt+Up", "Scroll chat history up", () => scrollChat("up"));
      register("Alt+Down", "Scroll chat history down", () =>
        scrollChat("down"),
      );
    } else
      shortcutRows.push({
        key: "Alt + Up / Down",
        label: "Scroll chat history",
        available: hotkey,
      });
  }
  shortcutRows.push(
    { key: "Enter", label: "Send question (in chat)" },
    { key: "Esc", label: "Close chat / cancel guide" },
  );
}
function forceFocusChat(nativeHotkey = false) {
  if (!chat || chat.isDestroyed() || !chat.isVisible()) return;
  chat.moveTop();
  chat.focus();
  chat.webContents.focus();
  if (!nativeHotkey && !chat.isFocused()) {
    try {
      const buf = chat.getNativeWindowHandle();
      const hwnd =
        buf.length >= 8
          ? buf.readBigInt64LE(0).toString()
          : String(buf.readInt32LE(0));
      void execute(nativePath(), ["focus-window", hwnd], {
        windowsHide: true,
        timeout: 1500,
      })
        .then(() => {
          if (chat && !chat.isDestroyed() && chat.isVisible()) {
            chat.focus();
            chat.webContents.focus();
          }
        })
        .catch(() => {});
    } catch {}
  }
}
async function openChat(capturedContext?: WindowInfo, fromChat?: boolean) {
  if (!session || session.role !== "student") {
    showPanel();
    return;
  }
  // The always-on-top bubble can still be visible while Figma owns input.
  // Only toggle it closed when the shortcut came from the chat itself.
  if (chat.isVisible() && (fromChat ?? chat.isFocused())) {
    hideChat();
    return;
  }
  const pointer = screen.getCursorScreenPoint();
  // Capture the foreground window before opening chat, within the hotkey callback.
  if (fromChat !== undefined || capturedContext) studentContext = capturedContext;
  else
    try {
      studentContext = (await native(["foreground"])) || undefined;
    } catch {
      studentContext = undefined;
    }
  chatAnchor = pointer;
  sizeChat(false);
  // The question surface owns the top layer while it is open. The helper cursor
  // is hidden for this interaction so it cannot sit over the composer or reply.
  buddy.hide();
  setChatPassThrough(false);
  chat.setAlwaysOnTop(true, "screen-saver");
  chat.webContents.send("chat:open", {
    context: studentContext?.process || "Desktop",
    examLock,
  });
  chat.show();
  forceFocusChat(fromChat !== undefined);
  if (fromChat === undefined) setTimeout(() => forceFocusChat(), 80);
  update();
}
function syncRole() {
  mqttSync.reset();
  lastInboxPollAt = 0;
  lastFollowPollAt = 0;
  const sameStudent = Boolean(
    session?.role === "student" &&
    studentCache?.groupId === session.group.groupId,
  );
  if (session?.role === "student") {
    if (!sameStudent) {
      inboxSince = 0;
      examLock = false;
      seenInboxIds.clear();
      followQueue = [];
      followIndex = -1;
      followPlan = undefined;
      cachedPlan = undefined;
      cachedPlanProcess = "";
      studentCache = emptyStudentCache(session.group.groupId);
    }
    startFollower();
    void startMqtt();
  } else {
    stopFollower();
    inboxSince = 0;
    examLock = false;
    seenInboxIds.clear();
    studentCache = undefined;
  }
  scheduleBuddy();
  helpRequested = false;
  caughtUp = false;
  caughtUpSeq = 0;
  islandClass = null;
  islandStudent = null;
  islandFetchedAt = 0;
  syncIsland();
  void refreshIsland(true);
  globalShortcut.unregisterAll();
  shortcutHelper?.kill();
  shortcutHelper = undefined;
  hotkey = false;
  if (session?.role === "student") {
    if (
      process.platform !== "win32" &&
      globalShortcut.register("Alt+L", () => {
        if (Date.now() - hotkeyAt < 400) return;
        hotkeyAt = Date.now();
        void openChat().catch((error) => {
          chatError = error.message;
          update();
        });
      })
    ) {
      hotkey = true;
    } else {
      const args = ["hotkey"];
      if (process.platform === "win32") {
        args.push(chat.getNativeWindowHandle().readUInt32LE(0).toString(), String(process.pid));
      }
      const child = spawn(nativePath(), args, {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      shortcutHelper = child;
      createInterface({ input: child.stdout! }).on("line", (line) => {
        try {
          const row = JSON.parse(line.replace(/^\uFEFF/, ""));
          if (row.kind === "ready") {
            hotkey = true;
            const row = shortcutRows.find((r) => r.key === keyLabel("Alt+L"));
            if (row) row.available = true;
            const scroll = shortcutRows.find(
              (r) => r.key === "Alt + Up / Down",
            );
            if (scroll) scroll.available = true;
            update();
          }
          if (row.kind === "hotkey" && Date.now() - hotkeyAt >= 250) {
            hotkeyAt = Date.now();
            void openChat(row.context || undefined, row.fromChat).catch((error) => {
              chatError = error.message;
              update();
            });
          }
          if (row.kind === "chat-scroll" && (!chat || !chat.isFocused()))
            scrollChat(row.direction === "up" ? "up" : "down");
        } catch {}
      });
      child.on("error", () => {
        hotkey = false;
        update();
      });
      child.on("exit", () => {
        if (shortcutHelper === child) {
          hotkey = false;
          update();
        }
      });
    }
  }
  toolbar.hide();
  chat.hide();
  buddy.hide();
  hideGuide();
  if (session?.role === "assistant") {
    panel.hide();
    toolbar.showInactive();
  } else if (session?.role === "student") {
    panel.hide();
  } else showPanel();
  setupShortcuts();
  tray.setToolTip(
    session ? `Lighthouse · ${session.group.name}` : "Lighthouse",
  );
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Lighthouse", enabled: false },
      { label: "Group", click: showPanel },
      ...(session?.role === "student"
        ? [
            {
              label: `Ask Lighthouse · ${process.platform === "darwin" ? "Option+L" : "Alt+L"}`,
              click: () => {
                void openChat();
              },
            },
          ]
        : []),
      { type: "separator" },
      {
        label: "Quit Lighthouse",
        click: () => {
          void quit();
        },
      },
    ]),
  );
  update();
}
async function quit() {
  if (recordingId) {
    try {
      await stop();
    } catch {
      await persistRecorder().catch(() => {});
    }
  }
  if (session?.role === "student" && studentCache) await saveStudentCache(true);
  stopMqtt();
  quitting = true;
  app.quit();
}
async function guideStream(
  body: unknown,
  requestId: string,
  requestSignal?: AbortSignal,
) {
  const signal = requestSignal
    ? AbortSignal.any([requestSignal, AbortSignal.timeout(150000)])
    : AbortSignal.timeout(150000);
  const response = await fetch(apiBase + "/v1/guide", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session!.token}`,
    },
    body: JSON.stringify({ ...(body as object), stream: true }),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  if (!response.headers.get("content-type")?.includes("application/x-ndjson"))
    return response.json();
  if (!response.body) throw new Error("Empty response.");
  const decoder = new TextDecoder();
  let buffer = "",
    result: any,
    total = 0;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.type === "delta") {
      if (typeof event.text !== "string" || (total += event.text.length) > 4000)
        throw new Error("Invalid response.");
      chat.webContents.send("chat:delta", { requestId, text: event.text });
    } else if (event.type === "result") result = event.command;
    else if (event.type === "error")
      throw new Error(event.message || "Response interrupted.");
  };
  for await (const chunk of response.body as any) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > 65536) throw new Error("Response too large.");
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      consume(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
    }
  }
  buffer += decoder.decode();
  consume(buffer);
  if (!result) throw new Error("Response interrupted. Please try again.");
  return result;
}
function projectGuidePoint(point: Point) {
  return toDip(point, (physical) => screen.screenToDipPoint(physical));
}
function hideDragMarkers() {
  for (const overlay of [marker, endMarker])
    if (overlay && !overlay.isDestroyed()) overlay.hide();
}
function showDragMarkers(path: Point[]) {
  const start = path[0], end = path[path.length - 1];
  const startDisplay = screen.getDisplayNearestPoint(start),
    endDisplay = screen.getDisplayNearestPoint(end);
  const separate = startDisplay.id !== endDisplay.id;
  function show(
    overlay: BrowserWindow,
    display: Electron.Display,
    startPoint: Point | null,
    endPoint: Point | null,
  ) {
    if (!overlay || overlay.isDestroyed()) return;
    const points = separate ? [startPoint, endPoint].filter((p): p is Point => p !== null) : path;
    const bounds = fitAround(points, display.bounds, 60, 42);
    const relative = (point: Point | null) =>
      point ? { x: point.x - bounds.x, y: point.y - bounds.y } : null;
    overlay.setBounds(bounds);
    overlay.setAlwaysOnTop(true, "screen-saver");
    overlay.webContents.send("marker:drag", {
      path: separate ? [] : path.map(relative),
      start: relative(startPoint),
      end: relative(endPoint),
    });
    if (!overlay.isVisible()) overlay.showInactive();
  }
  show(marker, startDisplay, start, separate ? null : end);
  if (separate) show(endMarker, endDisplay, null, end);
  else if (endMarker && !endMarker.isDestroyed()) endMarker.hide();
}
function updateGuideGeometry(
  bounds: Rect,
  step: any,
  normalized?: number[] | null,
) {
  if (
    ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    throw new Error("Unable to point at the element yet.");
  }
  activeGuideGeometry = { bounds, step, normalized };
  const point = (v: readonly number[]) => pointInRect(bounds, v);
  const tip = projectGuidePoint(
    pointInRect(bounds, normalized?.length === 2 ? normalized : undefined),
  );
  guidePoint = { x: tip.x - cursorTip.x, y: tip.y - cursorTip.y };
  let points: Point[] | undefined;
  const drag = step.event === "dragDrop" && step.motion;
  if (drag) {
    points = dragPath(bounds, step.motion);
    showDragMarkers(points.map(projectGuidePoint));
  } else {
    hideDragMarkers();
    if (step.event === "scroll")
      points = [
        point(normalized ?? [0.5, 0.5]),
        point([normalized?.[0] ?? 0.5, Math.max(0, Math.min(1,
          (normalized?.[1] ?? 0.5) + (step.direction === "up" ? -0.15 : 0.15)))]),
      ];
  }
  gesturePath = points
    ? { points, started: gesturePath?.started ?? performance.now() }
    : undefined;
  const anchors = points?.map(projectGuidePoint) ?? [tip];
  const x = Math.min(...anchors.map((p) => p.x)) - cursorTip.x,
    y = Math.min(...anchors.map((p) => p.y)) - cursorTip.y;
  guideAvoidRect = {
    x,
    y,
    width: Math.max(...anchors.map((p) => p.x)) - x + 44,
    height: Math.max(...anchors.map((p) => p.y)) - y + 44,
  };
  if (chat && !chat.isDestroyed() && chat.isVisible())
    sizeChat(chatSize.expanded, chatSize.width, chatSize.height);
}
function refreshGuideDisplays() {
  const geometry = activeGuideGeometry;
  if (geometry)
    updateGuideGeometry(geometry.bounds, geometry.step, geometry.normalized);
}
function reportGuideProgress(
  command: any,
  sessionAtStart: Session | undefined,
  resolved: boolean,
  strategy: string | null,
  extra: Record<string, unknown> = {},
) {
  const previous: Promise<unknown> =
    command.progressRequest ?? Promise.resolve();
  command.progressRequest = previous
    .then(() => {
      if (session !== sessionAtStart) return;
      return api("/v1/ack", {
        cmdId: command.cmdId,
        stepId: command.step.stepId,
        resolved,
        strategy,
        ...extra,
      });
    })
    .catch(() => {});
}
async function observeOutcome(
  target: WindowInfo,
  command: any,
  sessionAtStart: Session | undefined,
  interaction = "target-clicked",
) {
  let outcome: "observed" | "not-observed" | "unverifiable" = "unverifiable";
  await new Promise((resolve) => setTimeout(resolve, 500));
  try {
    const { preState, postState } = command.step.capture ?? {};
    if (preState && postState && session === sessionAtStart) {
      outcome = verifyOutcome(
        preState,
        postState,
        await native(["snapshot", target.handle]),
        command.step.target,
      );
      if (outcome === "not-observed") {
        await new Promise((resolve) => setTimeout(resolve, 650));
        if (session === sessionAtStart)
          outcome = verifyOutcome(
            preState,
            postState,
            await native(["snapshot", target.handle]),
            command.step.target,
          );
      }
    }
  } catch {
    outcome = "unverifiable";
  }
  if (session === sessionAtStart)
    reportGuideProgress(command, sessionAtStart, true, null, {
      interaction,
      outcome,
    });
}
function contextualLocator(target: object, step: any) {
  const details = step.capture?.details;
  return {
    ...target,
    ancestors: JSON.stringify(
      details?.ancestors?.map((entry: { name: string }) => entry.name) ?? [],
    ),
    bbox: JSON.stringify(details?.bboxNorm ?? []),
  };
}
function watchTarget(
  target: WindowInfo,
  locator: object,
  action: string,
  command: any,
  overrides?: {
    pointNorm?: number[] | null;
    bboxNorm?: number[] | null;
    forceWindowBounds?: boolean;
    isPrerequisite?: boolean;
  },
): Promise<void> {
  const sessionAtStart = session;
  const effPointNorm =
    overrides && "pointNorm" in overrides
      ? overrides.pointNorm
      : command.step.pointNorm || null;
  const effBboxNorm =
    overrides && "bboxNorm" in overrides
      ? overrides.bboxNorm
      : command.step.capture?.details?.bboxNorm || null;
  const child = spawn(
    nativePath(),
    [
      "watch",
      target.handle,
      Buffer.from(
        JSON.stringify(contextualLocator(locator, command.step)),
      ).toString("base64"),
      action,
      Buffer.from(
        JSON.stringify({
          ...command.step.motion,
          precisePicker: Boolean(command.picker),
          preciseShape: Boolean(command.shapeTool),
          expectedSize: command.shapeTool ? recordedSize(command.step)?.label : undefined,
          pointNorm: effPointNorm,
          bboxNorm: effBboxNorm,
          forceWindowBounds: overrides?.forceWindowBounds === true,
          direction: command.step.direction || "",
          button: command.step.button || "left",
          modifiers: command.step.modifiers || [],
          key: command.step.key || "",
        }),
      ).toString("base64"),
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  guideWatcher = child;
  guideStatus = "watching";
  return new Promise((resolve, reject) => {
    let ready = false;
    const timer = setTimeout(() => {
      if (!ready) {
        child.kill();
        reject(new Error("Mouse helper is not ready yet. Please try again."));
      }
    }, 10000);
    createInterface({ input: child.stdout! }).on("line", (line) => {
      try {
        if (guideWatcher !== child) return;
        const event = JSON.parse(line.replace(/^\uFEFF/, ""));
        if (event.kind === "ready") {
          ready = true;
          clearTimeout(timer);
          resolve();
          return;
        }
        if (event.kind === "size-mismatch") {
          const size = recordedSize(command.step);
          if (!size || !buddyBubble) return;
          const text = "Select " + size.tool + " and set W " + size.width + " and H " + size.height +
            (size.x != null ? ", X " + size.x + " and Y " + size.y : "") + " in Design.";
          if (buddyBubble.text === text) return;
          gesturePath = undefined;
          activeGuideGeometry = undefined;
          hideDragMarkers();
          buddyBubble = { ...buddyBubble, text };
          sendBuddyBubble();
          chat.webContents.send("chat:target", { status: "size", text });
          reportGuideProgress(command, sessionAtStart, false, null, { blockedBy: "target" });
          return;
        }
        if (event.kind === "target-position") {
          updateGuideGeometry(event.bounds, command.step, effPointNorm);
        } else if (
          event.kind === "target-clicked" ||
          event.kind === "gesture-completed" ||
          event.kind === "target-lost" ||
          event.kind === "error"
        ) {
          const ok =
            event.kind === "target-clicked" ||
            event.kind === "gesture-completed";
          const isPrereq = overrides?.isPrerequisite === true;
          hideGuide(ok || event.kind === "target-lost");
          guideStatus = event.kind;
          if (ok && isPrereq) {
            pendingGuideCommand = command;
          } else if (ok) {
            markObserved(command.step);
            reportGuideProgress(command, sessionAtStart, true, null, {
              interaction: event.kind,
            });
            void observeOutcome(
              target,
              command,
              sessionAtStart,
              event.kind,
            ).catch(() => {});
          } else {
            pendingGuideCommand = command;
            reportGuideProgress(command, sessionAtStart, false, null, {
              blockedBy: "lost",
            });
          }
          chat.webContents.send("chat:target", {
            status:
              ok && isPrereq
                ? "prerequisite-clicked"
                : event.kind === "target-clicked"
                  ? "clicked"
                  : event.kind === "gesture-completed"
                    ? "gesture"
                    : "lost",
            canContinue: !ok || isPrereq,
          });
        }
      } catch {}
    });
    child.on("error", () => {
      clearTimeout(timer);
      if (!ready) reject(new Error("Mouse helper is unavailable."));
      if (guideWatcher === child) {
        hideGuide();
        guideStatus = "watch-error";
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (!ready) reject(new Error("Mouse helper failed to start."));
      if (guideWatcher === child) {
        hideGuide();
        guideStatus = "watch-exit-" + code;
      }
    });
  });
}
function preloadRecordingPlan(
  recId: string,
  activeProcess: string,
  currentStep: any,
) {
  if (!recId) return;
  preloadPromise = catchUpRecording(recId, activeProcess, currentStep).then(
    () => {},
  );
}
async function guide(input: any) {
  if (session?.role !== "student")
    throw new Error("Join as a student to ask questions.");
  if (examLock)
    throw new Error(
      "Exam Lock is on. Lighthouse is paused until your lab assistant turns it off.",
    );
  const question =
    typeof input?.question === "string"
      ? input.question.trim().slice(0, 1000)
      : "";
  const continuing = input?.continueGuide === true;
  if (continuing && !pendingGuideCommand)
    throw new Error("Open a tutorial step first.");
  if (!question && !input?.next && !continuing)
    throw new Error("Type your question first.");
  if (question) pendingGuideCommand = undefined;
  const sessionAtStart = session;
  // The chat UI schedules an automatic "next" after a gesture. A manual
  // next request can arrive in the same 900 ms window; do not let the second
  // request replace the native watcher that is already waiting for input.
  if (input?.next && guideWatcher)
    throw new Error("The previous step is not finished yet.");
  hideGuide(Boolean(input?.next || continuing || inGuideSession));
  const requestVersion = ++guideVersion;
  guideAbort?.abort();
  const requestAbort = new AbortController();
  guideAbort = requestAbort;
  if (input?.next && preloadPromise) {
    try {
      await preloadPromise;
    } catch {}
  }
  if (requestVersion !== guideVersion || requestAbort.signal.aborted) {
    throw new Error("Question cancelled.");
  }
  let context = studentContext;
  let snapshot: any = { visibleNames: [], elements: [] };
  let command: any = continuing ? pendingGuideCommand : undefined;
  // An explanation or clarification can temporarily clear the guidance cursor.
  // Resume from the observed steps even after a question about a later object.
  if (input?.next && !cachedPlan && studentCache && drawingPlan(studentCache.steps) &&
      (!lastRecording || studentCache.recordingId === lastRecording)) {
    rebuildStudentPlans(context?.process);
  }
  const usePreloaded = Boolean(
    !command &&
    input?.next &&
    cachedPlan &&
    (!lastRecording || cachedPlan.recordingId === lastRecording),
  );
  if (continuing) {
    const fg: WindowInfo | null = await native(["foreground"]).catch(() => null);
    if (fg && !/^lighthouse(\.exe)?$/i.test(fg.process || "")) {
      studentContext = fg;
      context = fg;
    }
    command = { ...command, step: command.originalStep ?? command.step, cmdId: randomUUID(), progressRequest: undefined };
  } else if (usePreloaded) {
    const nextIdx = drawingPlan(cachedPlan!.steps)
      ? firstMissing(cachedPlan!.steps, studentCache?.observedIds)
      : cachedPlan!.index + 1;
    let online = true;
    if (nextIdx >= cachedPlan!.steps.length) {
      const caught = await catchUpRecording(
        cachedPlan!.recordingId,
        context?.process || "",
      );
      if (examLock)
        throw new Error(
          "Exam Lock is on. Lighthouse is paused until your lab assistant turns it off.",
        );
      if (!cachedPlan)
        return { done: true, message: "No recorded steps are available yet." };
      online = caught.online;
      if (caught.added) caughtUp = false;
    }
    if (nextIdx >= cachedPlan!.steps.length && online) {
      try {
        const group = await api("/v1/group");
        const rec = (group?.recordings || []).find(
          (r: any) => r.recordingId === cachedPlan!.recordingId,
        );
        if (rec?.status === "recording") {
          cachedPlan!.index = nextIdx - 1;
          caughtUp = true;
          caughtUpSeq = cachedPlan!.steps.at(-1)?.seq ?? 0;
          hideGuide(false);
          update();
          return {
            caughtUp: true,
            message:
              "You are caught up with your assistant. Lighthouse will tell you when the next step is ready.",
          };
        }
      } catch {
        online = false;
      }
    }
    if (nextIdx >= cachedPlan!.steps.length) {
      cachedPlan!.index = online ? nextIdx : nextIdx - 1;
      hideGuide(false);
      if (!online && studentCache?.recordingStatus === "recording") {
        caughtUp = true;
        caughtUpSeq = studentCache.lastSeq;
        update();
        return {
          caughtUp: true,
          message:
            "Offline — showing saved steps so far. Lighthouse will sync new steps when reconnected.",
        };
      }
      chatAnchor = screen.getCursorScreenPoint();
      if (chat && !chat.isDestroyed() && chat.isVisible())
        sizeChat(chatSize.expanded, chatSize.width, chatSize.height);
      return {
        done: true,
        drawing: drawingPlan(cachedPlan!.steps),
        message: online
          ? "You have reached the end of the recording."
          : "Offline — reached the last saved step. Reconnect to check for newer steps.",
      };
    }
    const nextStep = cachedPlan!.steps[nextIdx];
    cachedPlan!.index = nextIdx;
    caughtUp = false;
    command = {
      cmdId: randomUUID(),
      source: "recording",
      explanation: "",
      mode: "guide",
      step: nextStep,
      say: "",
      total: cachedPlan!.steps.length,
    };
  } else {
    cachedPlan = undefined;
    if (context) {
      const windows: WindowInfo[] = await native(["windows"]);
      if (!windows.some((w) => w.handle === context!.handle))
        context = undefined;
    }
    snapshot = context
      ? await native(["snapshot", context.handle])
      : { visibleNames: [], elements: [] };
    const rawElements = Array.isArray(snapshot.elements) ? snapshot.elements : [];
    const prioritizedElements = [...rawElements].sort((a: any, b: any) => {
      const rank = (el: any) => {
        if (el?.selected === true || el?.checkedValue === true || el?.expanded === true) return 0;
        const r = String(el?.role || "");
        if (r === "TabItem" || r === "MenuItem" || r === "RadioButton" || r === "ToggleButton") return 1;
        if (r === "Button" && el?.name) return 2;
        if (el?.name) return 3;
        return 4;
      };
      return rank(a) - rank(b);
    });
    const visibleElements = prioritizedElements.slice(0, 200).map((element: any) => ({
      automationId:
        typeof element?.automationId === "string"
          ? element.automationId.slice(0, 300)
          : "",
      role:
        typeof element?.role === "string" ? element.role.slice(0, 80) : "",
      name:
        typeof element?.name === "string" ? element.name.slice(0, 300) : "",
      enabled: element?.enabled === true,
      selected:
        typeof element?.selected === "boolean" ? element.selected : null,
      checkedValue:
        typeof element?.checkedValue === "boolean"
          ? element.checkedValue
          : null,
      expanded:
        typeof element?.expanded === "boolean" ? element.expanded : null,
      boundsNorm:
        Array.isArray(element?.boundsNorm) &&
        element.boundsNorm.length === 4
          ? element.boundsNorm
          : null,
    }));
    let afterSeq = input?.next ? lastSeq : 0;
    for (let skip = 0; skip < 6; skip++) {
      try {
        command = await guideStream(
          {
            ...(input?.next && lastRecording
              ? { recordingId: lastRecording }
              : {}),
            question: skip === 0 ? question : "",
            history: conversation.slice(-8),
            ...(lastStepId ? { currentStepId: lastStepId } : {}),
            afterSeq,
            visibleNames: (snapshot.visibleNames || []).slice(0, 200).map((name: unknown) =>
              typeof name === "string" ? redactText(name) : "",
            ),
            visibleElements: redactDeep(visibleElements),
            activeProcess: context?.process || "",
          },
          skip === 0 && typeof input?.requestId === "string"
            ? input.requestId.slice(0, 80)
            : "",
          requestAbort.signal,
        );
      } catch (error) {
        if (requestAbort.signal.aborted || requestVersion !== guideVersion)
          throw new Error("Question cancelled.");
        throw error;
      }
      if (requestVersion !== guideVersion || requestAbort.signal.aborted) {
        throw new Error("Question cancelled.");
      }
      if (
        !input?.next ||
        command.done ||
        !command.step ||
        !isMeaninglessCoarseClick(
          command.step,
          inferActivatedTarget(command.step),
        )
      )
        break;
      afterSeq = command.step.seq;
      lastSeq = command.step.seq;
      lastRecording = command.step.recordingId;
      lastStepId = command.step.stepId;
    }
  }
  if (guideAbort === requestAbort) guideAbort = undefined;
  if (question && command.explanation) {
    conversation.push(
      { role: "user", content: question },
      { role: "assistant", content: command.explanation },
    );
    conversation = conversation.slice(-8);
  }
  const keep =
    Boolean(input?.next || continuing || inGuideSession) &&
    !command.done &&
    command.answerMode !== "explain" &&
    command.answerMode !== "clarify";
  hideGuide(keep);
  if (command.answerMode === "explain" || command.answerMode === "clarify")
    return {
      message: command.explanation,
      source: command.source,
      resolved: false,
      answerMode: command.answerMode,
    };
  if (command.done) {
    if (studentCache && drawingPlan(studentCache.steps) &&
        (!lastRecording || studentCache.recordingId === lastRecording)) {
      const steps = normalizeStepFlow(studentCache.steps, context?.process ?? "");
      if (firstMissing(steps, studentCache.observedIds) < steps.length) {
        rebuildStudentPlans(context?.process);
        return { resolved: false, reason: "Some drawing steps are still missing. Use Next step to resume." };
      }
    }
    chatAnchor = screen.getCursorScreenPoint();
    if (chat && !chat.isDestroyed() && chat.isVisible())
      sizeChat(chatSize.expanded, chatSize.width, chatSize.height);
    return {
      done: true,
      message: "You have reached the end of the recording.",
    };
  }
  if (!continuing && !usePreloaded && command.step?.recordingId) {
    preloadRecordingPlan(
      command.step.recordingId,
      context?.process || command.step.window?.process || "",
      command.step,
    );
  }
  let target: WindowInfo | undefined =
    context && sameApp(command.step.window.process, context.process)
      ? context
      : undefined;
  let matches: WindowInfo[] = [];
  if (!target) {
    const windows: WindowInfo[] = await native(["windows"]);
    matches = windows.filter((w) =>
      sameApp(command.step.window.process, w.process),
    );
    const titleHint = (command.step.window.title || "")
      .split(/[-|—]/)[0]
      .trim()
      .toLowerCase();
    const titleMatch = titleHint
      ? matches.filter((w) => w.title.toLowerCase().includes(titleHint))
      : [];
    const openWindow =
      titleMatch.length === 1
        ? titleMatch[0]
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (openWindow) {
      hideGuide();
      pendingGuideCommand = command;
      reportGuideProgress(command, sessionAtStart, false, null, {
        blockedBy: "app",
      });
      return {
        message:
          "Switch to " +
          friendlyAppName(openWindow.process) +
          " — Lighthouse will continue automatically.",
        resolved: false,
        answerMode: "clarify",
        canContinue: true,
      };
    }
  }
  let effectiveTarget = command.step.target;
  let effectivePointNorm: number[] | null =
    Array.isArray(command.step.pointNorm) && command.step.pointNorm.length === 2
      ? command.step.pointNorm
      : null;
  let effectiveBboxNorm: number[] | null =
    command.step.capture?.details?.bboxNorm || null;
  const inferred =
    command.step._forcedTarget ||
    (target ? inferActivatedTarget(command.step) : null);
  let resolution: any = target
    ? await native([
        "resolve",
        target.handle,
        Buffer.from(
          JSON.stringify(
            contextualLocator(inferred || command.step.target, command.step),
          ),
        ).toString("base64"),
      ])
    : {
        resolved: false,
        reason:
          matches.length > 1
            ? "Multiple app windows are open. Focus the window you are using and Lighthouse will continue automatically."
            : buildLaunchGuidance(command.step.window),
      };
  let targetSnapshot = snapshot;
  const ensureTargetSnapshot = async () => {
    if (
      target &&
      (!Array.isArray(targetSnapshot?.elements) ||
        !targetSnapshot.elements.length ||
        target.handle !== context?.handle)
    ) {
      targetSnapshot = await native(["snapshot", target.handle]).catch(() => ({
        visibleNames: [],
        elements: [],
      }));
    }
    return targetSnapshot;
  };
  // A direct question can arrive before the local plan. Tool inference
  // for older recordings needs the preceding selection and wheel events.
  if (isFigma(command.step) && command.step.event === "dragDrop" && preloadPromise) {
    await preloadPromise;
    if (requestVersion !== guideVersion || session !== sessionAtStart) throw new Error("Question cancelled.");
  }
  const recordingSteps = studentCache?.recordingId === command.step.recordingId
    ? studentCache?.steps ?? [] : [];
  const tool = shapeTool(command.step, recordingSteps);
  if (target && tool) {
    // AI streaming may have taken seconds. Validate the current toolbar
    // rather than the snapshot sent with the original question.
    const live = await native(["snapshot", target.handle]).catch(() => ({}));
    if (requestVersion !== guideVersion) throw new Error("Question cancelled.");
    const motion = shapeMotion(command.step, live);
    const reason = drawingBlocker(command.step, tool, live) ||
      (motion === null ? "Enlarge the Figma window to fit the drawing at this zoom." : undefined);
    if (reason) {
      pendingGuideCommand = command;
      reportGuideProgress(command, sessionAtStart, false, null, { blockedBy: "target" });
      return { resolved: false, canContinue: true, event: command.step.event,
        instruction: "Before drawing " + tool, reason };
    }
    command.shapeTool = tool;
    if (motion && resolution.windowBounds) {
      command = { ...command, originalStep: command.step, step: { ...command.step, motion } };
      effectiveBboxNorm = [0,0,1,1];
      effectivePointNorm = null;
      resolution = { ...resolution, strategy:"window-bbox", resolved:true, bounds:resolution.windowBounds };
    }
  }
  let toolGroupNote = "";
  if (target && inferred) {
    if (resolution.resolved) {
      effectiveTarget = inferred;
      effectivePointNorm = null;
      effectiveBboxNorm = null;
    } else {
      const snap = await ensureTargetSnapshot();
      const fromSnap = matchStudentElement(
        inferred,
        snap.elements,
        resolution.windowBounds,
      );
      if (fromSnap) {
        effectiveTarget = inferred;
        effectivePointNorm = null;
        effectiveBboxNorm = fromSnap.bboxNorm;
        if (
          fromSnap.strategy === "snapshot-tool-group" &&
          fromSnap.matchedName &&
          inferred.name &&
          fromSnap.matchedName.toLowerCase() !== inferred.name.toLowerCase()
        ) {
          toolGroupNote = `Click "${fromSnap.matchedName}" (or its dropdown arrow) and select "${inferred.name}".`;
        }
        resolution = {
          resolved: true,
          strategy: fromSnap.strategy,
          bounds: fromSnap.bounds,
          windowBounds: resolution.windowBounds,
        };
      } else {
        resolution = await native([
          "resolve",
          target.handle,
          Buffer.from(
            JSON.stringify(
              contextualLocator(command.step.target, command.step),
            ),
          ).toString("base64"),
        ]);
      }
    }
  }
  let prerequisiteNote = "";
  let isPrerequisite = false;
  if (target && !resolution.resolved) {
    const snap = await ensureTargetSnapshot();
    const fromSnap = matchStudentElement(
      command.step.target,
      snap.elements,
      resolution.windowBounds,
      command.step.capture?.details?.bboxNorm,
    );
    if (fromSnap) {
      effectiveBboxNorm = fromSnap.bboxNorm;
      const wantName = String(command.step.target?.name || "").trim();
      if (
        fromSnap.strategy === "snapshot-tool-group" &&
        fromSnap.matchedName &&
        wantName &&
        fromSnap.matchedName.toLowerCase() !== wantName.toLowerCase()
      ) {
        toolGroupNote = `Click "${fromSnap.matchedName}" (or its dropdown arrow) and select "${wantName}".`;
      } else if (fromSnap.strategy === "snapshot-color-swatch" && wantName) {
        const wantHex = wantName.replace(/^solid color hex:\s*#?/i, "").trim();
        const curHex = String(fromSnap.matchedName || "")
          .replace(/^solid color hex:\s*#?/i, "")
          .trim();
        toolGroupNote = `Click the fill color swatch${curHex ? ` (#${curHex})` : ""}${wantHex ? ` to pick #${wantHex}` : ""}.`;
      }
      resolution = {
        resolved: true,
        strategy: fromSnap.strategy,
        bounds: fromSnap.bounds,
        windowBounds: resolution.windowBounds,
      };
    } else {
      const prereq = findPrerequisiteTab(
        command.step,
        snap.elements,
        resolution.windowBounds,
      );
      if (prereq) {
        isPrerequisite = true;
        prerequisiteNote = `Switch to "${prereq.name}" first so the target becomes visible.`;
        effectiveTarget = prereq.target;
        effectivePointNorm = null;
        effectiveBboxNorm = prereq.bboxNorm;
        resolution = {
          resolved: true,
          strategy: "prerequisite-tab",
          bounds: prereq.bounds,
          windowBounds: resolution.windowBounds,
        };
      }
    }
  }
  if (target && !isPrerequisite && isFigma(command.step) && command.step.event === "dragDrop" &&
      command.step.capture?.preState?.elements?.some((e:any) => e.name === "Color picker reticle")) {
    const live = await native(["snapshot", target.handle]).catch(() => ({}));
    if (requestVersion !== guideVersion) throw new Error("Question cancelled.");
    const motion = pickerMotion(command.step, live);
    if (motion === null || (motion && !resolution.windowBounds)) {
      pendingGuideCommand = command;
      reportGuideProgress(command, sessionAtStart, false, null, { blockedBy: "target" });
      return { resolved:false, canContinue:true, event:"dragDrop", reason:"Open the Figma color picker and keep it visible." };
    }
    if (motion) {
      command = { ...command, originalStep: command.step, step: { ...command.step, motion }, picker: true };
      effectiveBboxNorm = [0,0,1,1];
      effectivePointNorm = null;
      resolution = { ...resolution, strategy:"window-bbox", resolved:true, bounds:resolution.windowBounds };
    }
  }
  const pageCheck =
    target && isBrowser(command.step.window.process)
      ? browserPageMismatch(command.step.window, target)
      : { mismatch: false, expectedLabel: "" };
  if (pageCheck.mismatch) {
    resolution = {
      resolved: false,
      reason: `You are not on the right page yet. Open ${pageCheck.expectedLabel} in your browser and Lighthouse will continue automatically.`,
    };
  }
  if (
    !effectiveBboxNorm &&
    Array.isArray(effectivePointNorm) &&
    effectivePointNorm.length === 2 &&
    effectivePointNorm.every((v) => typeof v === "number" && Number.isFinite(v)) &&
    resolution.windowBounds &&
    resolution.windowBounds.width > 0 &&
    resolution.windowBounds.height > 0
  ) {
    const halfW = Math.min(0.05, 22 / resolution.windowBounds.width);
    const halfH = Math.min(0.05, 22 / resolution.windowBounds.height);
    effectiveBboxNorm = [
      Math.max(0, Math.min(1 - halfW * 2, effectivePointNorm[0] - halfW)),
      Math.max(0, Math.min(1 - halfH * 2, effectivePointNorm[1] - halfH)),
      Math.min(1, halfW * 2),
      Math.min(1, halfH * 2),
    ];
  }
  const bbox = effectiveBboxNorm;
  const allowBbox =
    ["dragDrop", "scroll"].includes(command.step.event) ||
    Array.isArray(effectivePointNorm) ||
    (Array.isArray(bbox) && bbox.length === 4);
  const useBbox =
    allowBbox &&
    !pageCheck.mismatch &&
    Array.isArray(bbox) &&
    bbox.length === 4 &&
    bbox.every((v: unknown) => typeof v === "number" && Number.isFinite(v)) &&
    resolution.windowBounds &&
    resolution.windowBounds.width > 0 &&
    resolution.windowBounds.height > 0 &&
    (!resolution.resolved ||
      (resolution.strategy === "document-viewport" &&
        command.step.event !== "dragDrop" &&
        command.step.event !== "scroll" &&
        (bbox[2] < 0.85 || bbox[3] < 0.85)));
  if (useBbox) {
    const wb = resolution.windowBounds;
    resolution = {
      resolved: true,
      strategy: "window-bbox",
      bounds: {
        x: wb.x + bbox[0] * wb.width,
        y: wb.y + bbox[1] * wb.height,
        width: Math.max(1, bbox[2] * wb.width),
        height: Math.max(1, bbox[3] * wb.height),
      },
    };
  }
  const size = tool && recordedSize(command.step);
  const clearSay =
    prerequisiteNote ||
    (isFigma(command.step) && command.step.event === "scroll" && command.step.modifiers?.includes("Control") &&
      figmaZoom(command.step.capture?.postState) &&
      "Ctrl + scroll " + command.step.direction + " near the drawing. Target zoom " + figmaZoom(command.step.capture.postState) + "%.") ||
    (command.picker && "Drag from Start along the blue path to End in the color picker.") ||
    (size && "Draw " + tool + " from Start to End. Check W " + size.width + " and H " + size.height + " in Design.") ||
    (tool && "Draw " + tool + " from Start to End. Align the canvas first.") ||
    toolGroupNote ||
    buildStepInstruction(command.step, inferred, command.say);
  if (resolution.resolved) {
    updateGuideGeometry(
      resolution.bounds,
      isPrerequisite ? { ...command.step, event: "click", motion: null } : command.step,
      effectivePointNorm,
    );
    inGuideSession = true;
    const plan =
      cachedPlan && cachedPlan.recordingId === command.step.recordingId
        ? cachedPlan
        : undefined;
    buddyBubble = {
      text: clearSay || command.explanation || "Follow the blue cursor.",
      step: plan ? plan.index + 1 : Number(command.step.seq || 1),
      total: plan ? plan.steps.length : Number(command.total || 0),
    };
    buddyFlip = "";
    sendBuddyBubble();
    buddy.setAlwaysOnTop(true, "screen-saver");
    // Do not expose the guide until the native hook has installed its
    // low-level listener. The promise resolves on the native `ready` event,
    // while the child continues watching in the background until the gesture
    // completes or hideGuide() cancels it. This removes the race where a fast
    // wheel event arrived during the old 150 ms readiness window.
    reportGuideProgress(
      command,
      sessionAtStart,
      true,
      resolution.strategy || null,
    );
    if (
      !effectiveBboxNorm &&
      resolution.bounds &&
      resolution.windowBounds &&
      resolution.windowBounds.width > 0 &&
      resolution.windowBounds.height > 0
    ) {
      const wb = resolution.windowBounds;
      const rb = resolution.bounds;
      effectiveBboxNorm = [
        Math.max(0, Math.min(1, (rb.x - wb.x) / wb.width)),
        Math.max(0, Math.min(1, (rb.y - wb.y) / wb.height)),
        Math.max(0.01, Math.min(1, rb.width / wb.width)),
        Math.max(0.01, Math.min(1, rb.height / wb.height)),
      ];
    }
    const watcher = watchTarget(
      target!,
      effectiveTarget,
      isPrerequisite ? "click" : command.step.event,
      command,
      {
        pointNorm: effectivePointNorm,
        bboxNorm: effectiveBboxNorm,
        forceWindowBounds:
          resolution.strategy === "window-bbox" ||
          resolution.strategy === "prerequisite-tab" ||
          String(resolution.strategy || "").startsWith("snapshot-"),
        isPrerequisite,
      },
    );
    try {
      await watcher;
    } catch (error) {
      hideGuide();
      reportGuideProgress(command, sessionAtStart, false, null, {
        blockedBy: "lost",
      });
      throw error;
    }
    pendingGuideCommand = isPrerequisite ? command : undefined;
    setChatPassThrough(true);
    if (!isPrerequisite) {
      lastSeq = command.step.seq;
      lastRecording = command.step.recordingId;
      lastStepId = command.step.stepId;
      if (studentCache && studentCache.recordingId === command.step.recordingId) {
        studentCache.cursorStepId = command.step.stepId;
        void saveStudentCache();
      }
    }
  } else {
    hideGuide(inGuideSession);
    pendingGuideCommand = command;
    reportGuideProgress(command, sessionAtStart, false, null, {
      blockedBy: !target ? "app" : pageCheck.mismatch ? "page" : "target",
    });
  }
  return {
    message: command.explanation || clearSay,
    instruction: clearSay,
    resolved: Boolean(resolution.resolved),
    canContinue: !resolution.resolved,
    reason: resolution.reason || "",
    event: command.step.event,
    shortcut: [...(command.step.modifiers || []), command.step.key || ""]
      .filter(Boolean)
      .join(" + "),
    source: command.source,
    seq: command.step.seq,
    total: command.total,
  };
}
app.whenReady().then(async () => {
  storage = localCrypto(app.getPath("userData"), nativePath());
  encryptLegacyRecordings();
  const profile = app.getPath("userData");
  const encryptedDevice = path.join(profile, "device-id.enc");
  const legacyDevice = path.join(profile, "device-id");
  if (existsSync(encryptedDevice))
    deviceId = storage.decrypt(readFileSync(encryptedDevice));
  else {
    deviceId = existsSync(legacyDevice)
      ? readFileSync(legacyDevice, "utf8").trim()
      : randomUUID();
    writeAtomic(encryptedDevice, storage.encrypt(deviceId));
  }
  if (existsSync(legacyDevice)) unlinkSync(legacyDevice);
  try {
    const p = path.join(app.getPath("userData"), "membership.enc");
    if (existsSync(p)) session = JSON.parse(decryptLocal(readFileSync(p)));
  } catch {}

  captureRules = loadCaptureRules(rulesFile());
  syncStore = new StudentSyncStore(
    path.join(app.getPath("userData"), "student-sync.enc"),
    (s) => storage.encrypt(s),
    (b) => decryptLocal(b),
  );
  try {
    const saved = syncStore.load();
    if (
      saved &&
      session?.role === "student" &&
      saved.groupId === session.group.groupId
    ) {
      studentCache = saved;
      examLock = saved.examLock;
      inboxSince = saved.inboxSince;
      followQueue = [...saved.followQueue];
      if (saved.cursorStepId) {
        lastRecording = saved.recordingId;
        lastStepId = saved.cursorStepId;
        lastSeq =
          saved.steps.find((s) => s.stepId === saved.cursorStepId)?.seq ?? 0;
      }
      rebuildStudentPlans();
    }
  } catch {}
  journal = new RecorderStore(
    path.join(app.getPath("userData"), "recorder.enc"),
    (s) => storage.encrypt(s),
    (b) => decryptLocal(b),
  );
  try {
    const saved = journal.load();
    if (
      saved &&
      session?.role === "assistant" &&
      saved.groupId === session.group.groupId
    ) {
      recordingId = saved.recordingId;
      queue = saved.queue;
      recordedEvents =
        saved.events || saved.queue.filter((e: any) => !e.enrichment);
      captured = saved.captured;
      uploaded = saved.uploaded;
      recordElapsedMs = saved.elapsedMs;
      stopRequested = saved.stopRequested;
      importing = saved.importing === true;
      if (recordingId) recordError = "Recording recovered. Resume when ready.";
    }
  } catch {
    recordError = "Local recording could not be read.";
  }
  try {
    const value = JSON.parse(
      readFileSync(path.join(app.getPath("userData"), "cursor.json"), "utf8"),
    );
    if (
      /^#[0-9a-fA-F]{6}$/.test(value.color) &&
      ["arrow", "triangle", "diamond"].includes(value.shape)
    )
      cursorAppearance = value;
  } catch {}
  const shared = {
    icon: path.join(dir, "ui/logo-mark.png"),
    frame: false,
    show: false,
    webPreferences,
  };
  panel = new BrowserWindow({
    ...shared,
    width: 520,
    height: 700,
    minWidth: 460,
    minHeight: 560,
    resizable: true,
    maximizable: true,
    minimizable: true,
    backgroundColor: "#f7f8fa",
  });
  panel.on("maximize", () =>
    panel.webContents.send("lab:window-state", { maximized: true }),
  );
  panel.on("unmaximize", () =>
    panel.webContents.send("lab:window-state", { maximized: false }),
  );
  toolbar = new BrowserWindow({
    ...shared,
    width: 400,
    height: 76,
    resizable: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
  });
  chat = new BrowserWindow({
    ...shared,
    width: 380,
    height: 430,
    resizable: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
  });
  chat.on("blur", () => {
    if (chat && !chat.isDestroyed() && chat.isVisible() && chatSize.expanded) {
      chat.setAlwaysOnTop(true, "screen-saver");
    }
  });
  const markerOptions = {
    ...shared,
    width: 100,
    height: 50,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
  };
  marker = new BrowserWindow(markerOptions);
  marker.setIgnoreMouseEvents(true);
  endMarker = new BrowserWindow(markerOptions);
  endMarker.setIgnoreMouseEvents(true);
  island = new BrowserWindow({
    ...shared,
    ...islandBounds(false),
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
  });
  try {
    const value = JSON.parse(readFileSync(islandPrefFile(), "utf8"));
    if (typeof value.enabled === "boolean") islandEnabled = value.enabled;
  } catch {}
  buddy = new BrowserWindow({
    ...shared,
    width: 44,
    height: 44,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
  });
  buddy.setIgnoreMouseEvents(true);
  buddy.setAlwaysOnTop(true, "screen-saver");
  [panel, toolbar, chat, marker, endMarker, buddy, island].forEach(secure);
  for (const w of [panel, toolbar, chat])
    w.on("close", (e) => {
      if (!quitting) {
        e.preventDefault();
        w.hide();
      }
    });
  const handle = (
    name: string,
    allowed: () => BrowserWindow[],
    fn: (input: any) => unknown,
  ) =>
    ipcMain.handle(name, async (e, input) => {
      if (
        !allowed().some((w) => w.webContents === e.sender) ||
        e.senderFrame !== e.sender.mainFrame
      )
        throw new Error("Invalid sender");
      return fn(input);
    });
  const all = () => [panel, toolbar, chat],
    manage = () => [panel, toolbar];
  handle(
    "lab:cursor",
    () => [panel, buddy],
    () => cursorAppearance,
  );
  handle(
    "lab:set-cursor",
    () => [panel],
    (value) => {
      if (
        !value ||
        !/^#[0-9a-fA-F]{6}$/.test(value.color) ||
        !["arrow", "triangle", "diamond"].includes(value.shape)
      )
        throw new Error("Invalid cursor option.");
      cursorAppearance = { color: value.color, shape: value.shape };
      writeAtomic(
        path.join(app.getPath("userData"), "cursor.json"),
        JSON.stringify(cursorAppearance),
      );
      buddy.webContents.send("lab:cursor", cursorAppearance);
      return cursorAppearance;
    },
  );
  handle(
    "lab:choose-import",
    () => [panel],
    () => previewRecording(),
  );
  handle(
    "lab:unlock-recording",
    () => [panel],
    (passphrase) => {
      if (!pendingFile || !importPreview?.locked)
        throw new Error("Choose an encrypted recording first.");
      return previewRecording(pendingFile, passphrase);
    },
  );
  handle("lab:share-recording", () => [panel], shareRecording);
  handle(
    "lab:close-recording-preview",
    () => [panel],
    () => {
      pendingFile = undefined;
      importPreview = null;
      unlockedRecording = undefined;
    },
  );
  handle(
    "lab:confirm-import",
    () => [panel],
    async () => {
      if (!pendingFile) throw new Error("Choose a recording first.");
      await importRecording(pendingFile);
      pendingFile = undefined;
      importPreview = null;
      unlockedRecording = undefined;
      showManagement();
      update();
      return state();
    },
  );
  handle("lab:management", () => [panel], management);
  handle(
    "lab:announce",
    () => [panel],
    (input) => {
      if (session?.role !== "assistant")
        throw new Error("Only assistants can send announcements.");
      return api("/v1/classroom/announce", announceSchema.parse(input));
    },
  );
  handle(
    "lab:push-guide",
    () => [panel],
    (input) => {
      if (session?.role !== "assistant")
        throw new Error("Only assistants can send guides.");
      return api("/v1/classroom/guide", pushGuideSchema.parse(input));
    },
  );
  handle(
    "lab:student-helped",
    () => [panel],
    (input) =>
      api(
        "/v1/classroom/students/" +
          memberActionSchema.parse(input).memberId +
          "/helped",
        {},
      ),
  );
  handle(
    "lab:student-coming",
    () => [panel],
    (input) =>
      api(
        "/v1/classroom/students/" +
          memberActionSchema.parse(input).memberId +
          "/coming",
        {},
      ),
  );
  handle(
    "lab:step-explained",
    () => [panel],
    (input) => api("/v1/classroom/explained", stepActionSchema.parse(input)),
  );
  handle(
    "lab:toggle-help",
    () => [panel, chat],
    () => toggleHelp().then(() => ({ requested: helpRequested })),
  );
  handle(
    "lab:recordings",
    () => [panel],
    () => listRecordings(),
  );
  handle(
    "lab:delete-recording",
    () => [panel],
    (fileName) => {
      if (
        typeof fileName !== "string" ||
        path.basename(fileName) !== fileName ||
        !fileName.toLowerCase().endsWith(".lighthouse")
      )
        throw new Error("Invalid recording filename.");
      const file = path.join(recordingsDirectory(), fileName);
      if (!existsSync(file)) throw new Error("Recording not found.");
      unlinkSync(file);
      return listRecordings();
    },
  );
  handle(
    "lab:preview-recording",
    () => [panel],
    (fileName) => {
      if (
        typeof fileName !== "string" ||
        path.basename(fileName) !== fileName ||
        !fileName.toLowerCase().endsWith(".lighthouse")
      )
        throw new Error("Invalid recording filename.");
      return previewRecording(path.join(recordingsDirectory(), fileName));
    },
  );
  handle(
    "lab:import",
    () => [panel],
    () => importRecording(),
  );
  handle("lab:open-recordings", manage, () =>
    shell.openPath(recordingsDirectory()),
  );
  handle("lab:shortcuts", all, () => shortcutRows);
  handle("lab:state", all, state);
  handle("lab:check-update", all, checkForUpdate);
  handle("lab:install-update", () => [panel], installLatestUpdate);
  handle("lab:open-update", () => [panel], openOfficialUpdate);
  handle("lab:group", all, () => api("/v1/group"));
  handle(
    "lab:create",
    () => [panel],
    async (input) => {
      if (session) throw new Error("Leave your current group first.");
      session = await api("/v1/groups", {
        ...createGroupSchema.parse(input),
        device: deviceInfo(randomUUID()),
      });
      save();
      syncRole();
      return state();
    },
  );
  handle(
    "lab:join",
    () => [panel],
    async (input) => {
      if (session) throw new Error("Leave your current group first.");
      const request = joinGroupSchema.parse(input);
      session = await api("/v1/join", {
        ...request,
        device: deviceInfo(request.code),
      });
      save();
      lastSeq = 0;
      lastRecording = "";
      lastStepId = "";
      cachedPlan = undefined;
      cachedPlanProcess = "";
      preloadPromise = undefined;
      studentCache = undefined;
      syncStore?.clear();
      syncRole();
      return state();
    },
  );
  handle("lab:leave", manage, async () => {
    if (recordingId) await stop();
    try {
      await api("/v1/leave", {});
    } catch (error) {
      if (!(error instanceof ApiError) || ![401, 410].includes(error.status))
        throw error;
    }
    await clearSessionData();
    session = undefined;
    conversation = [];
    lastStepId = "";
    cachedPlan = undefined;
    preloadPromise = undefined;
    save();
    syncRole();
    return state();
  });
  handle("lab:close", manage, async () => {
    if (recordingId) await stop();
    await api("/v1/group/close", {});
    await clearSessionData();
    session = undefined;
    conversation = [];
    lastStepId = "";
    cachedPlan = undefined;
    preloadPromise = undefined;
    save();
    syncRole();
    return state();
  });
  handle("lab:settings", manage, (input) =>
    api("/v1/group/settings", classroomSettingsSchema.parse(input)),
  );
  handle(
    "lab:student-limit",
    () => [panel],
    (input) => {
      const { memberId, promptLimit } = overrideLimitSchema.parse(input);
      return api("/v1/group/students/" + memberId + "/prompt-limit", {
        promptLimit,
      });
    },
  );
  handle("lab:copy", manage, () => {
    if (session) clipboard.writeText(session.group.code);
  });
  handle("lab:record", () => [toolbar], record);
  handle(
    "lab:pause",
    () => [toolbar],
    async () => {
      await pause();
      return state();
    },
  );
  handle("lab:set-display", manage, (id) => {
    if (
      typeof id === "string" &&
      (id === "all" ||
        id === "primary" ||
        availableDisplays().some((d) => d.id === id))
    ) {
      selectedDisplayId = id;
      update();
    }
    return state();
  });
  handle(
    "lab:resume",
    () => [toolbar],
    async () => {
      if (stopRequested)
        throw new Error("Session is finishing. Waiting for sync.");
      if (!recordingId || recording) throw new Error("No paused recording.");
      await startRecorder();
      return state();
    },
  );
  handle(
    "lab:stop",
    () => [toolbar],
    async () => {
      await stop();
      showManagement();
      return state();
    },
  );
  handle(
    "lab:chat-size",
    () => [chat],
    (input) =>
      sizeChat(
        input?.expanded === true,
        Number.isFinite(input?.width) ? input.width : 116,
        Number.isFinite(input?.height) ? input.height : 180,
      ),
  );
  handle(
    "lab:window",
    () => [panel],
    (input) => {
      const action = input?.action;
      if (action === "minimize") panel.minimize();
      else if (action === "maximize") {
        if (panel.isMaximized()) panel.unmaximize();
        else panel.maximize();
      } else if (action === "close") panel.hide();
      return { maximized: panel.isMaximized() };
    },
  );
  handle(
    "lab:island-hover",
    () => [island!],
    (hovering) => {
      setIslandHover(hovering === true);
    },
  );
  handle("lab:island-action", () => [island!], islandAction);
  handle(
    "lab:island-pref",
    () => [panel],
    (input) =>
      typeof input?.enabled === "boolean"
        ? setIslandEnabled(input.enabled)
        : { enabled: islandEnabled },
  );
  handle("lab:guide", () => [chat], guide);
  handle(
    "lab:open-chat",
    () => [panel],
    () => openChat(),
  );
  handle("lab:hide-chat", () => [chat], hideChat);
  handle("lab:show-panel", all, showPanel);
  handle(
    "lab:hide-panel",
    () => [panel],
    () => panel.hide(),
  );
  handle("lab:quit", manage, quit);
  await Promise.all([
    panel.loadFile(path.join(dir, "ui/panel.html")),
    toolbar.loadFile(path.join(dir, "ui/toolbar.html")),
    chat.loadFile(path.join(dir, "ui/chat.html")),
    marker.loadFile(path.join(dir, "ui/marker.html")),
    endMarker.loadFile(path.join(dir, "ui/marker.html")),
    buddy.loadFile(path.join(dir, "ui/buddy.html")),
    island.loadFile(path.join(dir, "ui/island.html")),
  ]);
  const work = screen.getPrimaryDisplay().workArea;
  toolbar.setPosition(
    Math.round(work.x + (work.width - 400) / 2),
    Math.max(
      work.y + 18,
      screen.getPrimaryDisplay().bounds.y + islandSize.collapsed.height + 12,
    ),
  );
  tray = new Tray(nativeImage.createFromPath(path.join(dir, "ui/tray.png")));
  tray.on("click", () => {
    if (session?.role === "assistant") toolbar.show();
    else showPanel();
  });
  screen.on("display-metrics-changed", () => {
    refreshGuideDisplays();
    syncIsland();
  });
  screen.on("display-added", syncIsland);
  screen.on("display-removed", syncIsland);
  screen.on("display-added", refreshGuideDisplays);
  screen.on("display-removed", refreshGuideDisplays);
  syncRole();
  const openedFile = fileArgument(process.argv);
  if (openedFile)
    void previewRecording(openedFile).catch((e) =>
      dialog.showErrorBox("Unable to open recording", e.message),
    );
  setInterval(() => {
    if (session?.role === "assistant") void management().catch(() => {});
  }, 30000).unref();
  setInterval(() => {
    if (!mqttSync.isConnected() || Date.now() - lastInboxPollAt >= 60_000)
      void pollInbox();
  }, 8000).unref();
  setInterval(() => {
    const work =
      !mqttSync.isConnected() || Date.now() - lastFollowPollAt >= 60_000
        ? refreshFollowPlan()
        : Promise.resolve();
    void work.then(() => flushFollow());
    if (
      session?.role === "student" &&
      mqttSync.isIdle() &&
      Date.now() >= mqttSync.getNextRetryAt()
    )
      void startMqtt();
  }, 15000).unref();
  setInterval(() => {
    void refreshIsland();
  }, 5000).unref();
  setInterval(() => {
    if (
      recordingId &&
      !upload &&
      !permanentSyncError &&
      Date.now() >= nextUploadAt
    ) {
      if (stopRequested) void stop().catch(() => {});
      else if (queue.length) void flush().catch(() => {});
    }
  }, 5000).unref();
});
let buddyTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleBuddy() {
  if (buddyTimer) clearTimeout(buddyTimer);
  buddyTimer = undefined;
  if (quitting || session?.role !== "student") return;
  buddyTimer = setTimeout(
    () => {
      buddyTimer = undefined;
      tickBuddy();
      scheduleBuddy();
    },
    guidePoint ? 20 : 75,
  ).unref();
}
function tickBuddy() {
  if (
    quitting ||
    !panel ||
    panel.isDestroyed() ||
    !chat ||
    chat.isDestroyed() ||
    !buddy ||
    buddy.isDestroyed()
  )
    return;
  if (session?.role !== "student" || panel.isFocused()) {
    buddy.hide();
    buddyPosition = undefined;
    return;
  }
  const p = screen.getCursorScreenPoint();
  if (chat.isVisible()) {
    if (
      !guidePoint &&
      !inGuideSession &&
      (p.x !== chatAnchor.x || p.y !== chatAnchor.y)
    ) {
      chatAnchor = p;
      sizeChat(chatSize.expanded, chatSize.width, chatSize.height);
    }
    if (!guidePoint) {
      buddy.hide();
      buddyPosition = undefined;
      return;
    }
  }
  // A guide can advance during a native call. Use one snapshot for this frame.
  const point = guidePoint;
  const path = gesturePath;
  if (point) {
    const phase = path
      ? Math.min(1, ((performance.now() - path.started) % 2200) / 1500)
      : 0;
    const tip = path
      ? projectGuidePoint(pointAlongPath(path.points, phase))
      : { x: point.x + cursorTip.x, y: point.y + cursorTip.y };
    if (guidePoint !== point || gesturePath !== path) return;
    const display = screen.getDisplayNearestPoint(tip);
    const placement = placeGuideBuddy(
      tip,
      display.bounds,
      Boolean(buddyBubble),
    );
    const key = [
      placement.flipLeft,
      placement.flipUp,
      placement.cursorX,
      placement.cursorY,
    ].join(":");
    if (key !== buddyFlip) {
      buddyFlip = key;
      sendBuddyBubble(
        placement.flipLeft,
        placement.flipUp,
        placement.cursorX,
        placement.cursorY,
      );
    }
    const { x, y, width, height } = placement.bounds;
    setBuddyBoundsIfChanged(x, y, width, height);
    buddyPosition = undefined;
  } else {
    const area = screen.getDisplayNearestPoint(p).workArea;
    const target = {
      x: Math.max(area.x, Math.min(p.x + 19, area.x + area.width - 44)),
      y: Math.max(area.y, Math.min(p.y + 9, area.y + area.height - 44)),
    };
    if (
      !buddyPosition ||
      Math.hypot(target.x - buddyPosition.x, target.y - buddyPosition.y) > 600
    ) {
      buddyPosition = target;
    } else {
      const dx = target.x - buddyPosition.x,
        dy = target.y - buddyPosition.y;
      buddyPosition.x += Math.abs(dx) < 0.6 ? dx : dx * 0.25;
      buddyPosition.y += Math.abs(dy) < 0.6 ? dy : dy * 0.25;
    }
    setBuddyBoundsIfChanged(
      Math.round(buddyPosition.x),
      Math.round(buddyPosition.y),
      44,
      44,
    );
  }
  if (!buddy.isVisible()) buddy.showInactive();
}

app.on("window-all-closed", () => {});
app.on("before-quit", (event) => {
  if (!quitting) {
    event.preventDefault();
    void quit();
    return;
  }
  stopMqtt();
  globalShortcut.unregisterAll();
  nativeClient.close();
  shortcutHelper?.kill();
  guideWatcher?.kill();
  recorder?.kill();
  stopFollower();
});

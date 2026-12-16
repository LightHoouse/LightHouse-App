import { z } from "zod";
import type { MqttGrant } from "./sync-store.js";

export const displayNameSchema = z.string().trim().min(1).max(120);
export const limitSchema = z.number().int().min(0).max(1000).nullable();

export const createGroupSchema = z
  .object({
    name: displayNameSchema,
    groupName: displayNameSchema.optional(),
    promptLimit: limitSchema.optional(),
  })
  .strict();

export const joinGroupSchema = z
  .object({
    name: displayNameSchema,
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{8}$/),
  })
  .strict();

export const classroomSettingsSchema = z
  .object({
    askEnabled: z.boolean().optional(),
    promptLimit: limitSchema.optional(),
    stuckMinutes: z.number().int().min(1).max(60).optional(),
  })
  .strict();

export const overrideLimitSchema = z
  .object({ memberId: z.string().uuid(), promptLimit: limitSchema })
  .strict();

export const announceSchema = z
  .object({ text: z.string().trim().min(1).max(400) })
  .strict();

export const pushGuideSchema = z
  .object({
    memberIds: z.array(z.string().uuid()).min(1).max(200),
    stepId: z.string().uuid(),
  })
  .strict();

export const memberActionSchema = z
  .object({ memberId: z.string().uuid() })
  .strict();

export const stepActionSchema = z
  .object({ stepId: z.string().uuid() })
  .strict();

export type Session = {
  token: string;
  role: string;
  group: { groupId: string; name: string; code: string };
  mqtt?: MqttGrant;
};

export type WindowInfo = { handle: string; title: string; process: string };

export type UpdateInfo = {
  current: string;
  latest: string | null;
  available: boolean;
  checkedAt: number | null;
  assetName?: string | null;
  downloadUrl?: string | null;
  checksumUrl?: string | null;
  assetSize?: number | null;
  stage?: "idle" | "checking" | "downloading" | "verifying" | "installing" | "error";
  progress?: number;
  error?: string;
};

export const stepVerbs: Record<string, string> = {
  click: "Click",
  doubleClick: "Double-click",
  rightClick: "Right-click",
  scroll: "Scroll",
  dragDrop: "Drag on",
  keypress: "Use shortcut in",
  type: "Type in",
};

const browserPattern =
  /^(?:chrome|msedge|brave|firefox|opera|vivaldi|arc|safari|chromium|waterfox|zen|com\.google\.chrome|com\.brave\.browser|com\.microsoft\.edgemac|org\.mozilla\.firefox|com\.apple\.safari|company\.thebrowser\.browser|com\.operasoftware\.opera|com\.vivaldi\.vivaldi)(?:\.exe)?$/i;

export function isBrowser(processName: string): boolean {
  return browserPattern.test((processName || "").trim());
}

export function sameApp(recorded: string, candidate: string): boolean {
  const a = (recorded || "").toLowerCase(),
    b = (candidate || "").toLowerCase();
  return a === b || (isBrowser(a) && isBrowser(b));
}

export function keyLabel(key: string): string {
  return (
    process.platform === "darwin" ? key.replaceAll("Alt", "Option") : key
  ).replaceAll("+", " + ");
}

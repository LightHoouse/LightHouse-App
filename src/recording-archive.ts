import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { portableSchema } from "./portable.js";
import { isProfileEncrypted } from "./local-crypto.js";
import {
  decryptSharedRecording,
  isSharedRecording,
} from "./shared-recording.js";
import { writeAtomic, writeAtomicAsync } from "./local-files.js";

export const maxArchiveBytes = 32_000_000;

export class LockedRecording extends Error {}

export type ProfileCrypto = {
  encrypt: (text: string) => Buffer;
  decrypt: (data: Buffer) => string;
};

export type RecordingSummary = {
  fileName: string;
  name: string;
  createdAt: number;
  actions: number;
  sizeBytes: number;
  apps: string[];
};

const recordingMetadata = new Map<
  string,
  { stamp: string; metadata: RecordingSummary }
>();

export function recordingsDirectory(userDataPath: string): string {
  const folder =
    process.env.LIGHTHOUSE_RECORDINGS_DIR ||
    path.join(userDataPath, "Recordings");
  mkdirSync(folder, { recursive: true });
  return folder;
}

// Recordings saved before 0.3.35 were plain JSON. Re-encrypt them in place with the profile key.
export function encryptLegacyRecordings(
  userDataPath: string,
  storage: ProfileCrypto,
) {
  try {
    const directory = recordingsDirectory(userDataPath);
    if (!existsSync(directory)) return;
    for (const name of readdirSync(directory)) {
      if (!name.toLowerCase().endsWith(".lighthouse")) continue;
      const file = path.join(directory, name);
      try {
        const raw = readFileSync(file);
        if (isProfileEncrypted(raw) || raw.length > maxArchiveBytes) continue;
        const text = raw.toString("utf8");
        if (JSON.parse(text)?.format !== "lighthouse-recording") continue;
        writeAtomic(file, storage.encrypt(text));
      } catch {}
    }
  } catch {}
}

export async function readRecording(
  file: string,
  storage: ProfileCrypto,
  passphrase?: unknown,
) {
  const info = await stat(file);
  if (!info.isFile() || info.size > maxArchiveBytes)
    throw new Error("Choose a recording file smaller than 32 MB.");
  const raw = await readFile(file);
  if (raw.length > maxArchiveBytes)
    throw new Error("File is too large (max 32 MB).");
  const shared = isSharedRecording(raw);
  if (shared && passphrase === undefined)
    throw new LockedRecording("Enter the passphrase for this recording.");
  const sharedContent = shared
    ? await decryptSharedRecording(raw, passphrase)
    : undefined;
  let content: unknown;
  try {
    content = JSON.parse(
      sharedContent ??
        (isProfileEncrypted(raw) ? storage.decrypt(raw) : raw.toString("utf8")),
    );
  } catch {
    if (isProfileEncrypted(raw))
      throw new Error(
        "This recording could not be decrypted with the current Lighthouse profile.",
      );
    throw new Error("Invalid or unsupported recording format.");
  }
  const result = portableSchema.safeParse(content);
  if (!result.success)
    throw new Error("Invalid or unsupported recording format.");
  return { data: result.data, sizeBytes: info.size, shared };
}

export async function listRecordings(
  userDataPath: string,
  storage: ProfileCrypto,
): Promise<RecordingSummary[]> {
  const folder = recordingsDirectory(userDataPath);
  const rows: RecordingSummary[] = [];
  const existing = new Set<string>();
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".lighthouse"))
      continue;
    try {
      const file = path.join(folder, entry.name);
      existing.add(file);
      const details = await stat(file);
      const stamp = details.mtimeMs + ":" + details.size;
      const cached = recordingMetadata.get(file);
      if (cached?.stamp === stamp) {
        rows.push(cached.metadata);
        continue;
      }
      const { data, sizeBytes } = await readRecording(file, storage);
      const metadata: RecordingSummary = {
        fileName: entry.name,
        name: data.name,
        createdAt: data.createdAt,
        actions: data.steps.length,
        sizeBytes,
        apps: [...new Set(data.steps.map((step) => step.window.process))],
      };
      recordingMetadata.set(file, { stamp, metadata });
      rows.push(metadata);
    } catch {}
  }
  for (const cached of recordingMetadata.keys())
    if (!existing.has(cached)) recordingMetadata.delete(cached);
  return rows.sort((left, right) => right.createdAt - left.createdAt);
}

export async function writeRecordingArchive(
  userDataPath: string,
  recordingId: string,
  recordedEvents: any[],
  storage: ProfileCrypto,
): Promise<string> {
  const file = path.join(
    recordingsDirectory(userDataPath),
    recordingId + ".lighthouse",
  );
  const createdAt = recordedEvents[0].timestamp;
  const data = portableSchema.parse({
    format: "lighthouse-recording",
    version: 1,
    name: ("Session " + new Date(createdAt).toLocaleString("en-US")).slice(
      0,
      120,
    ),
    createdAt,
    steps: recordedEvents,
  });
  const payload = storage.encrypt(JSON.stringify(data));
  if (payload.length > maxArchiveBytes)
    throw new Error("Recording archive exceeds 32 MB.");
  await writeAtomicAsync(file, payload);
  return file;
}

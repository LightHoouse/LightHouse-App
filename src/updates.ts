import { shell } from "electron";
import type { UpdateInfo } from "./schemas.js";

const RELEASES_API =
  "https://api.github.com/repos/LightHoouse/LightHouse-App/releases/latest";
const RELEASES_WEB =
  "https://github.com/LightHoouse/LightHouse-App/releases/latest";

export async function fetchLatestUpdate(current: string): Promise<UpdateInfo> {
  try {
    const response = await fetch(RELEASES_API, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "Lighthouse-App",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("release lookup failed");
    const release = (await response.json()) as any;
    const latest =
      typeof release.tag_name === "string"
        ? release.tag_name.replace(/^v/, "")
        : null;
    return {
      current,
      latest,
      available: Boolean(
        latest &&
          /^\d+\.\d+\.\d+$/.test(latest) &&
          latest
            .split(".")
            .reduce(
              (r: number, n: string, i: number) =>
                r ||
                Math.sign(
                  Number(n) - Number(current.split("-")[0].split(".")[i]),
                ),
              0,
            ) > 0,
      ),
      checkedAt: Date.now(),
    };
  } catch {
    return {
      current,
      latest: null,
      available: false,
      checkedAt: Date.now(),
      error: "Failed to check for updates. Please try again.",
    };
  }
}

export async function openOfficialUpdateUrl(recordingId: string) {
  if (recordingId) throw new Error("Finish the recording before upgrading.");
  await shell.openExternal(RELEASES_WEB);
  return { openedBrowser: true };
}

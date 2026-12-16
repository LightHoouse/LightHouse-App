import { app, shell } from "electron";
import { spawn } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { UpdateInfo } from "./schemas.js";

const RELEASES_API =
  "https://api.github.com/repos/LightHoouse/LightHouse-App/releases/latest";
const RELEASES_WEB =
  "https://github.com/LightHoouse/LightHouse-App/releases/latest";
const ALLOWED_DOWNLOAD_PREFIX =
  "https://github.com/LightHoouse/LightHouse-App/releases/download/";

function pickPlatformAsset(assets: any[]): {
  assetName: string | null;
  downloadUrl: string | null;
  checksumUrl: string | null;
  assetSize: number | null;
} {
  const list = Array.isArray(assets) ? assets : [];
  const checksum = list.find(
    (a) =>
      typeof a?.name === "string" &&
      a.name.toLowerCase() === "sha256sums.txt" &&
      typeof a?.browser_download_url === "string",
  );
  let chosen: any = null;
  if (process.platform === "win32") {
    chosen =
      list.find(
        (a) =>
          typeof a?.name === "string" &&
          /^lighthouse.*setup.*\.exe$/i.test(a.name) &&
          typeof a?.browser_download_url === "string",
      ) ||
      list.find(
        (a) =>
          typeof a?.name === "string" &&
          /^lighthouse.*\.exe$/i.test(a.name) &&
          typeof a?.browser_download_url === "string",
      );
  } else if (process.platform === "darwin") {
    chosen =
      list.find(
        (a) =>
          typeof a?.name === "string" &&
          /^lighthouse.*\.dmg$/i.test(a.name) &&
          typeof a?.browser_download_url === "string",
      ) ||
      list.find(
        (a) =>
          typeof a?.name === "string" &&
          /^lighthouse.*\.zip$/i.test(a.name) &&
          typeof a?.browser_download_url === "string",
      );
  }
  return {
    assetName: chosen?.name ?? null,
    downloadUrl: chosen?.browser_download_url ?? null,
    checksumUrl: checksum?.browser_download_url ?? null,
    assetSize: typeof chosen?.size === "number" ? chosen.size : null,
  };
}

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
    const asset = pickPlatformAsset(release.assets);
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
      ...asset,
      stage: "idle",
      progress: 0,
    };
  } catch {
    return {
      current,
      latest: null,
      available: false,
      checkedAt: Date.now(),
      stage: "error",
      error: "Failed to check for updates. Please try again.",
    };
  }
}

export async function openOfficialUpdateUrl(recordingId: string) {
  if (recordingId) throw new Error("Finish the recording before upgrading.");
  await shell.openExternal(RELEASES_WEB);
  return { openedBrowser: true };
}

function parseExpectedSha256(content: string, assetName: string): string | null {
  const target = assetName.toLowerCase();
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (m && path.basename(m[2].trim()).toLowerCase() === target) {
      return m[1].toLowerCase();
    }
  }
  return null;
}

export async function downloadAndInstallUpdate(
  info: UpdateInfo,
  recordingId: string,
  onProgress: (patch: Partial<UpdateInfo>) => void,
  onWillQuit: () => void,
): Promise<{ installing?: boolean; openedInstaller?: boolean }> {
  if (recordingId) throw new Error("Finish the recording before upgrading.");
  if (!info.available || !info.downloadUrl || !info.assetName) {
    throw new Error("No direct update package available yet.");
  }
  if (!info.downloadUrl.startsWith(ALLOWED_DOWNLOAD_PREFIX)) {
    throw new Error("Untrusted update download URL.");
  }

  const updateDir = path.join(app.getPath("temp"), "lighthouse-updates");
  fs.mkdirSync(updateDir, { recursive: true });
  const safeName = path.basename(info.assetName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const finalPath = path.join(updateDir, safeName);
  const partPath = `${finalPath}.part`;

  onProgress({ stage: "downloading", progress: 0, error: undefined });

  const response = await fetch(info.downloadUrl, {
    headers: { "user-agent": "Lighthouse-App" },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (HTTP ${response.status}).`);
  }

  const totalBytes =
    Number(response.headers.get("content-length")) || info.assetSize || 0;
  const hash = crypto.createHash("sha256");
  const writer = fs.createWriteStream(partPath);
  const reader = response.body.getReader();

  let downloaded = 0;
  let lastReported = -1;
  let lastAt = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      hash.update(value);
      downloaded += value.byteLength;
      if (!writer.write(value)) {
        await new Promise<void>((resolve) => writer.once("drain", resolve));
      }
      const pct =
        totalBytes > 0
          ? Math.min(99, Math.floor((downloaded / totalBytes) * 100))
          : 0;
      const now = Date.now();
      if (pct !== lastReported && (now - lastAt >= 150 || pct >= 99)) {
        lastReported = pct;
        lastAt = now;
        onProgress({ stage: "downloading", progress: pct });
      }
    }
    await new Promise<void>((resolve, reject) => {
      writer.on("error", reject);
      writer.end(() => resolve());
    });
  } catch (err) {
    writer.destroy();
    try {
      fs.unlinkSync(partPath);
    } catch {}
    throw err;
  }

  const actualSha256 = hash.digest("hex").toLowerCase();
  fs.renameSync(partPath, finalPath);

  if (
    info.checksumUrl &&
    info.checksumUrl.startsWith(ALLOWED_DOWNLOAD_PREFIX)
  ) {
    onProgress({ stage: "verifying", progress: 100 });
    const sumRes = await fetch(info.checksumUrl, {
      headers: { "user-agent": "Lighthouse-App" },
      signal: AbortSignal.timeout(8000),
    });
    if (sumRes.ok) {
      const expected = parseExpectedSha256(await sumRes.text(), info.assetName);
      if (expected && expected !== actualSha256) {
        try {
          fs.unlinkSync(finalPath);
        } catch {}
        throw new Error("Downloaded installer failed SHA-256 verification.");
      }
    }
  }

  onProgress({ stage: "installing", progress: 100 });

  if (process.platform === "win32") {
    const installDir = app.isPackaged
      ? path.dirname(process.execPath)
      : path.join(
          process.env.LOCALAPPDATA || app.getPath("appData"),
          "Programs",
          "Lighthouse",
        );
    const scriptPath = path.join(updateDir, "apply-update.cmd");
    const pid = process.pid;
    const script = [
      "@echo off",
      "setlocal",
      "set /a tries=0",
      ":wait_loop",
      `tasklist /FI "PID eq ${pid}" 2>nul | find "${pid}" >nul`,
      "if not errorlevel 1 (",
      "  set /a tries+=1",
      "  if %tries% LSS 20 (",
      "    timeout /t 1 /nobreak >nul",
      "    goto wait_loop",
      "  )",
      `  taskkill /PID ${pid} /T /F >nul 2>&1`,
      ")",
      "taskkill /IM LighthouseBridge.exe /F >nul 2>&1",
      "timeout /t 1 /nobreak >nul",
      `"${finalPath}" /S /D=${installDir}`,
      "timeout /t 1 /nobreak >nul",
      `if exist "${path.join(installDir, "Lighthouse.exe")}" start "" "${path.join(installDir, "Lighthouse.exe")}"`,
      `del /f /q "${finalPath}" >nul 2>&1`,
      'del /f /q "%~f0" >nul 2>&1',
      "",
    ].join("\r\n");
    fs.writeFileSync(scriptPath, script, "utf8");
    const child = spawn(process.env.ComSpec || "cmd.exe", ["/c", scriptPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    setTimeout(onWillQuit, 200);
    return { installing: true };
  }

  await shell.openPath(finalPath);
  return { openedInstaller: true };
}

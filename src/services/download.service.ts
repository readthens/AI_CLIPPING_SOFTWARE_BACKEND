import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { probeDurationSec } from "../utils/ffmpeg.js";
import { storageRoots } from "./storage.service.js";

interface DownloadResult {
  objectKey: string;
  localPath: string;
  durationSec?: number;
  downloader: "yt-dlp" | "ffmpeg-copy" | "ffmpeg-reencode";
}

function runProcess(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(stderr || `${command} exited with code ${code}`));
    });
  });
}

function runCapture(command: string, args: string[]) {
  return new Promise<{ ok: boolean }>((resolve) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "ignore", "ignore"],
    });
    child.on("error", () => resolve({ ok: false }));
    child.on("close", (code) => resolve({ ok: code === 0 }));
  });
}

function ensureHttpUrl(input: string) {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Invalid URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only http/https URLs are allowed.");
  }
  return parsed.toString();
}

export async function downloadVideoFromUrl(
  sourceUrl: string,
): Promise<DownloadResult> {
  const safeUrl = ensureHttpUrl(sourceUrl);
  const roots = storageRoots();
  await mkdir(roots.UPLOAD_ROOT, { recursive: true });

  const objectKey = `${randomUUID()}_import.mp4`;
  const targetPath = path.join(roots.UPLOAD_ROOT, objectKey);

  const ytDlpExists = await runCapture("yt-dlp", ["--version"]);
  if (ytDlpExists.ok) {
    try {
      await runProcess("yt-dlp", [
        "-o",
        targetPath,
        "--merge-output-format",
        "mp4",
        "--no-playlist",
        safeUrl,
      ]);
      const durationSec = await probeDurationSec(targetPath).catch(() => 0);
      return {
        objectKey,
        localPath: targetPath,
        durationSec: durationSec > 0 ? Math.round(durationSec) : undefined,
        downloader: "yt-dlp",
      };
    } catch {
      // Continue to ffmpeg fallback.
    }
  }

  try {
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      safeUrl,
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      targetPath,
    ]);
    const durationSec = await probeDurationSec(targetPath).catch(() => 0);
    return {
      objectKey,
      localPath: targetPath,
      durationSec: durationSec > 0 ? Math.round(durationSec) : undefined,
      downloader: "ffmpeg-copy",
    };
  } catch {
    await runProcess("ffmpeg", [
      "-y",
      "-i",
      safeUrl,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      targetPath,
    ]);
    const durationSec = await probeDurationSec(targetPath).catch(() => 0);
    return {
      objectKey,
      localPath: targetPath,
      durationSec: durationSec > 0 ? Math.round(durationSec) : undefined,
      downloader: "ffmpeg-reencode",
    };
  }
}

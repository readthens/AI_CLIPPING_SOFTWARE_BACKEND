import { spawn } from "node:child_process";
function run(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} exited with status ${code}`));
    });
  });
}

function runCapture(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let errors = "";

    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      errors += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(output.trim());
        return;
      }
      reject(new Error(errors || `${command} exited with status ${code}`));
    });
  });
}

export async function probeDurationSec(inputPath: string) {
  const output = await runCapture("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=noprint_wrappers=1:nokey=1",
    inputPath,
  ]);
  const parsed = Number.parseFloat(output);
  return Number.isFinite(parsed) ? parsed : 0;
}

function filterForAspect(aspect: "9:16" | "1:1" | "16:9") {
  if (aspect === "1:1") {
    return "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080";
  }
  if (aspect === "16:9") {
    return "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080";
  }
  return "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920";
}

export async function renderSubclip(params: {
  inputPath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
  aspect: "9:16" | "1:1" | "16:9";
}) {
  const duration = Math.max(0.1, params.endSec - params.startSec);
  const videoFilter = filterForAspect(params.aspect);

  await run("ffmpeg", [
    "-y",
    "-ss",
    params.startSec.toFixed(2),
    "-i",
    params.inputPath,
    "-t",
    duration.toFixed(2),
    "-vf",
    videoFilter,
    "-af",
    "loudnorm=I=-16:TP=-1.5:LRA=11,afftdn",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    params.outputPath,
  ]);
}

export async function createFallbackClip(outputPath: string, aspect: "9:16" | "1:1" | "16:9") {
  const size = aspect === "9:16" ? "1080x1920" : aspect === "1:1" ? "1080x1080" : "1920x1080";
  await run("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${size}:d=6`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    outputPath,
  ]);
}

export function buildRenderedFileName(
  clipId: string,
  aspect: "9:16" | "1:1" | "16:9",
) {
  const safeAspect = aspect.replace(":", "x");
  return `${clipId}_${safeAspect}.mp4`;
}

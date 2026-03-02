import { createWriteStream } from "node:fs";
import { mkdir, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";

const STORAGE_ROOT = path.resolve(process.cwd(), "storage");
const UPLOAD_ROOT = path.join(STORAGE_ROOT, "uploads");
const RENDER_ROOT = path.join(STORAGE_ROOT, "renders");

export function storageRoots() {
  return {
    STORAGE_ROOT,
    UPLOAD_ROOT,
    RENDER_ROOT,
  };
}

export async function ensureStorageRoots() {
  await Promise.all([
    mkdir(STORAGE_ROOT, { recursive: true }),
    mkdir(UPLOAD_ROOT, { recursive: true }),
    mkdir(RENDER_ROOT, { recursive: true }),
  ]);
}

function safeFilename(filename: string) {
  return filename.replace(/[^\w.-]+/g, "_");
}

export async function saveUpload(file: MultipartFile) {
  await ensureStorageRoots();
  const originalName = file.filename || "video.mp4";
  const extension = path.extname(originalName) || ".mp4";
  const basename = path.basename(originalName, extension) || "video";
  const key = `${randomUUID()}_${safeFilename(basename)}${extension}`;
  const targetPath = path.join(UPLOAD_ROOT, key);
  let bytes = 0;
  file.file.on("data", (chunk: Buffer | string) => {
    bytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
  });

  try {
    await pipeline(file.file, createWriteStream(targetPath));
  } catch (error) {
    await unlink(targetPath).catch(() => undefined);
    throw error;
  }

  return {
    objectKey: key,
    localPath: targetPath,
    bytes,
  };
}

export function uploadPathFromKey(objectKey: string) {
  return path.join(UPLOAD_ROOT, objectKey);
}

export async function ensureRenderDir(clipId: string) {
  const dir = path.join(RENDER_ROOT, clipId);
  await mkdir(dir, { recursive: true });
  return dir;
}

export function publicPathFromAbsolute(targetPath: string) {
  const relative = targetPath.replace(STORAGE_ROOT, "").replaceAll("\\", "/");
  return relative.startsWith("/") ? relative : `/${relative}`;
}

export function storageRootAbsolute() {
  return STORAGE_ROOT;
}

export function buildPublicStorageUrl(targetPath: string) {
  if (!env.PUBLIC_STORAGE_BASE_URL) return null;
  const cleanBase = env.PUBLIC_STORAGE_BASE_URL.replace(/\/$/, "");
  return `${cleanBase}${publicPathFromAbsolute(targetPath)}`;
}

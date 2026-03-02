import path from "node:path";
import type { Prisma, PrismaClient } from "@prisma/client";
import { consumeCredits } from "./billing.service.js";
import {
  buildRenderedFileName,
  createFallbackClip,
  probeDurationSec,
  renderSubclip,
} from "../utils/ffmpeg.js";
import { calculateViralityScore } from "./virality.service.js";
import { latestKeywords, trendOverlapScore } from "./trend.service.js";
import {
  buildPublicStorageUrl,
  ensureRenderDir,
  publicPathFromAbsolute,
  uploadPathFromKey,
} from "./storage.service.js";
import { downloadVideoFromUrl } from "./download.service.js";
import type { ClipAspect } from "../types/contracts.js";
import type {
  RenderClipJobData,
  VideoProcessingJobData,
} from "../queue/queues.js";

function chunkDuration(totalDuration: number, count: number) {
  const base = totalDuration / count;
  return Math.max(14, Math.min(45, Math.round(base)));
}

function generateBoundaries(
  windowStartSec: number,
  windowEndSec: number,
  count: number,
) {
  const totalDuration = Math.max(1, windowEndSec - windowStartSec);
  const clipLength = chunkDuration(totalDuration, count);
  const maxStart = Math.max(0, totalDuration - clipLength - 1);
  const stride = Math.max(1, maxStart / Math.max(1, count - 1));

  return Array.from({ length: count }).map((_, index) => {
    const relativeStart = Math.max(0, Math.round(index * stride));
    const relativeEnd = Math.min(totalDuration, relativeStart + clipLength);
    const startSec = windowStartSec + relativeStart;
    const endSec = windowStartSec + relativeEnd;
    return { startSec, endSec };
  });
}

function mockTranscript(
  title: string,
  index: number,
  prompt?: string,
): string {
  const base = [
    "Here is the high-impact lesson from this segment.",
    "Most creators get this part wrong and lose retention.",
    "The next tip is what drives watch time and conversions.",
    "Apply this exact framework to get better short-form performance.",
  ];
  const picked = base[index % base.length];
  return `${title}. ${picked}${prompt ? ` User intent: ${prompt}.` : ""}`;
}

async function setJobStage(
  prisma: PrismaClient,
  jobId: string,
  stage: "ingest" | "transcribe" | "highlight" | "assemble" | "caption" | "reframe" | "audio" | "render" | "publish" | "done" | "failed",
  progress: number,
  status: "queued" | "processing" | "done" | "failed",
  error?: string,
) {
  await prisma.processingJob.update({
    where: { id: jobId },
    data: {
      stage,
      status,
      progress,
      error,
    },
  });
}

function jsonObject(input: Prisma.JsonValue | null | undefined) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {} as Prisma.JsonObject;
  }
  return { ...(input as Prisma.JsonObject) };
}

export async function processVideoJob(
  prisma: PrismaClient,
  payload: VideoProcessingJobData,
) {
  const job = await prisma.processingJob.findUnique({
    where: { id: payload.jobId },
    include: { video: true },
  });
  if (!job) return;
  let metadata = jsonObject(job.metadata);

  try {
    await setJobStage(prisma, payload.jobId, "ingest", 5, "processing");
    let activeVideo = job.video;

    if (
      activeVideo.sourceType === "url" &&
      activeVideo.sourceUrl &&
      !activeVideo.objectKey
    ) {
      const downloaded = await downloadVideoFromUrl(activeVideo.sourceUrl);
      activeVideo = await prisma.video.update({
        where: { id: activeVideo.id },
        data: {
          objectKey: downloaded.objectKey,
          durationSec: downloaded.durationSec,
          processingStatus: "processing",
        },
      });
      await prisma.processingJob.update({
        where: { id: payload.jobId },
        data: {
          metadata: (metadata = {
            ...metadata,
            downloader: downloaded.downloader,
            sourceUrl: activeVideo.sourceUrl,
          }),
        },
      });
      await setJobStage(prisma, payload.jobId, "ingest", 14, "processing");
    }

    const totalDurationSec =
      activeVideo.durationSec && activeVideo.durationSec > 0
        ? activeVideo.durationSec
        : 600;
    const rawWindowStartSec =
      payload.windowStartSec !== undefined ? Math.floor(payload.windowStartSec) : 0;
    const clampedWindowStartSec = Math.max(
      0,
      Math.min(rawWindowStartSec, Math.max(0, totalDurationSec - 1)),
    );
    const rawWindowEndSec =
      payload.windowEndSec !== undefined
        ? Math.floor(payload.windowEndSec)
        : totalDurationSec;
    const clampedWindowEndSec = Math.max(
      clampedWindowStartSec + 1,
      Math.min(rawWindowEndSec, totalDurationSec),
    );
    const activeDurationSec = Math.max(
      1,
      clampedWindowEndSec - clampedWindowStartSec,
    );
    await prisma.processingJob.update({
      where: { id: payload.jobId },
      data: {
        metadata: (metadata = {
          ...metadata,
          clipWindow: {
            startSec: clampedWindowStartSec,
            endSec: clampedWindowEndSec,
          },
          effectiveDurationSec: activeDurationSec,
        }),
      },
    });

    const estimatedCost = Math.max(1, Math.ceil(activeDurationSec / 60));
    await consumeCredits({
      prisma,
      workspaceId: payload.workspaceId,
      cost: estimatedCost,
      reason: "video_processing",
      refType: "processing_job",
      refId: payload.jobId,
    });

    await setJobStage(prisma, payload.jobId, "transcribe", 20, "processing");
    const keywords = await latestKeywords(prisma);

    await prisma.clip.deleteMany({
      where: { videoId: payload.videoId },
    });

    await setJobStage(prisma, payload.jobId, "highlight", 35, "processing");
    const requestedClipCount = Math.max(1, payload.requestedClipCount || 10);
    const boundaries = generateBoundaries(
      clampedWindowStartSec,
      clampedWindowEndSec,
      requestedClipCount,
    );

    await setJobStage(prisma, payload.jobId, "assemble", 55, "processing");
    for (let i = 0; i < boundaries.length; i += 1) {
      const boundary = boundaries[i];
      const transcript = mockTranscript(activeVideo.title, i, payload.prompt);
      const trendFit = trendOverlapScore(transcript, keywords);
      const virality = calculateViralityScore({
        transcript,
        trendOverlap: trendFit,
        paceScore: 68 + (i % 4) * 7,
        clarity: 70 + (i % 3) * 6,
        sentimentPeak: 64 + (i % 5) * 5,
      });

      const clip = await prisma.clip.create({
        data: {
          workspaceId: payload.workspaceId,
          videoId: payload.videoId,
          jobId: payload.jobId,
          rank: i + 1,
          title: `Clip ${i + 1}: ${activeVideo.title}`,
          startSec: boundary.startSec,
          endSec: boundary.endSec,
          ctaText: "Follow for more high-performing short content ideas.",
          viralityScore: virality as unknown as Prisma.InputJsonValue,
          renderStatus: "queued",
        },
      });

      const cueCount = 3;
      const cueDuration = (boundary.endSec - boundary.startSec) / cueCount;
      await prisma.captionCue.createMany({
        data: Array.from({ length: cueCount }).map((_, cueIndex) => ({
          clipId: clip.id,
          position: cueIndex,
          startSec: boundary.startSec + cueIndex * cueDuration,
          endSec: boundary.startSec + (cueIndex + 1) * cueDuration,
          text:
            cueIndex === 0
              ? "Hook: this part keeps viewers watching."
              : cueIndex === cueCount - 1
                ? "CTA: follow for the next part."
                : transcript,
          styleJson: {
            preset: "dynamic-bold",
            highlightWords: true,
          },
        })),
      });
    }

    await setJobStage(prisma, payload.jobId, "caption", 70, "processing");
    await setJobStage(prisma, payload.jobId, "reframe", 82, "processing");
    await setJobStage(prisma, payload.jobId, "audio", 92, "processing");

    await prisma.video.update({
      where: { id: payload.videoId },
      data: {
        processingStatus: "done",
      },
    });
    await setJobStage(prisma, payload.jobId, "done", 100, "done");
  } catch (error) {
    await prisma.processingJob.update({
      where: { id: payload.jobId },
      data: {
        stage: "failed",
        status: "failed",
        error: error instanceof Error ? error.message : "Processing failed",
      },
    });
    await prisma.video.update({
      where: { id: payload.videoId },
      data: {
        processingStatus: "failed",
      },
    });
    throw error;
  }
}

function normalizeAspect(aspect: ClipAspect) {
  if (aspect === "1:1") return "1:1";
  if (aspect === "16:9") return "16:9";
  return "9:16";
}

export async function renderClipJob(
  prisma: PrismaClient,
  payload: RenderClipJobData,
) {
  const clip = await prisma.clip.findUnique({
    where: { id: payload.clipId },
    include: { video: true },
  });
  if (!clip) return;

  await prisma.clip.update({
    where: { id: clip.id },
    data: {
      renderStatus: "processing",
    },
  });

  try {
    const renderDir = await ensureRenderDir(clip.id);
    const outputs: Array<{
      aspect: ClipAspect;
      outputPath: string;
      publicPath: string;
      publicUrl: string | null;
    }> = [];

    for (const aspect of payload.aspects) {
      const fileName = path.basename(
        buildRenderedFileName(clip.id, normalizeAspect(aspect)),
      );
      const outputPath = path.join(renderDir, fileName);

      if (clip.video.objectKey) {
        const inputPath = uploadPathFromKey(clip.video.objectKey);
        await renderSubclip({
          inputPath,
          outputPath,
          startSec: clip.startSec,
          endSec: clip.endSec,
          aspect: normalizeAspect(aspect),
        });
      } else {
        await createFallbackClip(outputPath, normalizeAspect(aspect));
      }

      outputs.push({
        aspect,
        outputPath,
        publicPath: `/storage${publicPathFromAbsolute(outputPath)}`,
        publicUrl: buildPublicStorageUrl(outputPath),
      });
    }

    await prisma.clip.update({
      where: { id: clip.id },
      data: {
        renderStatus: "done",
        renderOutputs: outputs,
      },
    });
  } catch (error) {
    await prisma.clip.update({
      where: { id: clip.id },
      data: {
        renderStatus: "failed",
      },
    });
    throw error;
  }
}

export async function hydrateVideoDuration(prisma: PrismaClient, videoId: string) {
  const video = await prisma.video.findUnique({
    where: { id: videoId },
  });
  if (!video?.objectKey || video.durationSec) return;

  try {
    const duration = await probeDurationSec(uploadPathFromKey(video.objectKey));
    if (duration > 0) {
      await prisma.video.update({
        where: { id: video.id },
        data: {
          durationSec: Math.round(duration),
        },
      });
    }
  } catch {
    // Ignore ffprobe failures and continue with default estimated duration.
  }
}

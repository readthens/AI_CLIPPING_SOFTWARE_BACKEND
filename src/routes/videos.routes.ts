import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { saveUpload } from "../services/storage.service.js";
import { probeDurationSec } from "../utils/ffmpeg.js";

const importUrlSchema = z.object({
  url: z.string().url(),
  title: z.string().min(1).max(200).optional(),
  prompt: z.string().max(500).optional(),
  windowStartSec: z.number().min(0).optional(),
  windowEndSec: z.number().min(1).optional(),
}).superRefine((body, context) => {
  if (
    body.windowStartSec !== undefined &&
    body.windowEndSec !== undefined &&
    body.windowEndSec <= body.windowStartSec
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "windowEndSec must be greater than windowStartSec.",
      path: ["windowEndSec"],
    });
  }
});

function fieldValue(
  fields: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const raw = fields?.[key] as
    | undefined
    | { value?: unknown }
    | Array<{ value?: unknown }>;
  if (Array.isArray(raw)) {
    if (raw[0]?.value === undefined) return undefined;
    return String(raw[0].value);
  }
  if (raw && typeof raw === "object" && "value" in raw && raw.value !== undefined) {
    return String(raw.value);
  }
  return undefined;
}

const videosRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post("/videos/upload", { preHandler: fastify.authenticate }, async (request, reply) => {
    const file = await request.file();
    if (!file) {
      return reply.badRequest("Missing uploaded video file.");
    }

    const saved = await saveUpload(file);
    let durationSec: number | null = null;
    try {
      durationSec = Math.round(await probeDurationSec(saved.localPath));
    } catch {
      durationSec = null;
    }

    const title = fieldValue(file.fields, "title") || file.filename || "Untitled Upload";
    const prompt = fieldValue(file.fields, "prompt");
    const rawWindowStartSec = fieldValue(file.fields, "windowStartSec");
    const rawWindowEndSec = fieldValue(file.fields, "windowEndSec");
    const windowStartSec =
      rawWindowStartSec !== undefined
        ? Number.parseFloat(rawWindowStartSec)
        : undefined;
    const windowEndSec =
      rawWindowEndSec !== undefined
        ? Number.parseFloat(rawWindowEndSec)
        : undefined;
    if (rawWindowStartSec !== undefined && !Number.isFinite(windowStartSec)) {
      return reply.badRequest("windowStartSec must be a valid number.");
    }
    if (rawWindowEndSec !== undefined && !Number.isFinite(windowEndSec)) {
      return reply.badRequest("windowEndSec must be a valid number.");
    }
    if (
      windowStartSec !== undefined &&
      windowEndSec !== undefined &&
      windowEndSec <= windowStartSec
    ) {
      return reply.badRequest("windowEndSec must be greater than windowStartSec.");
    }

    const metadata =
      windowStartSec !== undefined || windowEndSec !== undefined
        ? {
            clipWindow: {
              startSec: windowStartSec,
              endSec: windowEndSec,
            },
          }
        : undefined;

    const video = await fastify.prisma.video.create({
      data: {
        workspaceId: request.auth.workspaceId,
        uploadedByUserId: request.auth.userId,
        title,
        sourceType: "upload",
        objectKey: saved.objectKey,
        durationSec: durationSec ?? undefined,
        processingStatus: "queued",
      },
    });

    const job = await fastify.prisma.processingJob.create({
      data: {
        workspaceId: request.auth.workspaceId,
        videoId: video.id,
        requestedClipCount: 10,
        prompt,
        stage: "ingest",
        status: "queued",
        metadata,
      },
    });

    await fastify.queues.processingQueue.add(
      "process-video",
      {
        jobId: job.id,
        videoId: video.id,
        workspaceId: request.auth.workspaceId,
        requestedClipCount: 10,
        prompt,
        windowStartSec,
        windowEndSec,
      },
      {
        removeOnComplete: true,
        removeOnFail: false,
      },
    );

    return reply.code(201).send({
      videoId: video.id,
      jobId: job.id,
      message: "Upload accepted. Processing started.",
    });
  });

  fastify.post("/videos/import-url", { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = importUrlSchema.parse(request.body);

    const metadata =
      body.windowStartSec !== undefined || body.windowEndSec !== undefined
        ? {
            clipWindow: {
              startSec: body.windowStartSec,
              endSec: body.windowEndSec,
            },
          }
        : undefined;

    const video = await fastify.prisma.video.create({
      data: {
        workspaceId: request.auth.workspaceId,
        uploadedByUserId: request.auth.userId,
        title: body.title ?? "Imported Video URL",
        sourceType: "url",
        sourceUrl: body.url,
        processingStatus: "queued",
      },
    });

    const job = await fastify.prisma.processingJob.create({
      data: {
        workspaceId: request.auth.workspaceId,
        videoId: video.id,
        requestedClipCount: 10,
        prompt: body.prompt,
        stage: "ingest",
        status: "queued",
        metadata,
      },
    });

    await fastify.queues.processingQueue.add("process-video", {
      jobId: job.id,
      videoId: video.id,
      workspaceId: request.auth.workspaceId,
      requestedClipCount: 10,
      prompt: body.prompt,
      windowStartSec: body.windowStartSec,
      windowEndSec: body.windowEndSec,
    });

    return reply.code(201).send({
      videoId: video.id,
      jobId: job.id,
      message:
        "URL import registered. Clip analysis queued. Remote download workers can be attached later.",
    });
  });
};

export default videosRoutes;

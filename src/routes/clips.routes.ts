import type { FastifyPluginAsync } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import type { ClipAspect } from "../types/contracts.js";

const clipEditSchema = z.object({
  startSec: z.number().min(0).optional(),
  endSec: z.number().min(0).optional(),
  ctaText: z.string().max(220).optional(),
  stylePreset: z.string().max(80).optional(),
  styleOptions: z
    .object({
      linesPerPage: z.union([z.literal(1), z.literal(3)]).optional(),
      position: z.enum(["auto", "top", "middle", "bottom"]).optional(),
      animation: z
        .enum([
          "none",
          "bounce",
          "underline",
          "box",
          "pop",
          "scale",
          "slide-left",
          "slide-up",
        ])
        .optional(),
      fontFamily: z.string().max(80).optional(),
      fontColor: z.string().max(30).optional(),
      fontSize: z.number().min(12).max(120).optional(),
      fontCase: z.enum(["uppercase", "as-typed"]).optional(),
      strokeColor: z.string().max(30).optional(),
      strokeThickness: z.number().min(0).max(20).optional(),
      highlightKeywords: z.boolean().optional(),
      emojiBoost: z.boolean().optional(),
      speakerCentering: z.boolean().optional(),
      montageMode: z.enum(["contiguous", "gold-nuggets"]).optional(),
      smoothTransitions: z.boolean().optional(),
      aiHook: z.boolean().optional(),
      addBRoll: z.boolean().optional(),
    })
    .optional(),
  captionCues: z
    .array(
      z.object({
        startSec: z.number().min(0),
        endSec: z.number().min(0),
        text: z.string().min(1).max(180),
      }),
    )
    .optional(),
}).superRefine((body, context) => {
  if (
    body.startSec !== undefined &&
    body.endSec !== undefined &&
    body.endSec <= body.startSec
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "endSec must be greater than startSec.",
      path: ["endSec"],
    });
  }

  if (!body.captionCues) return;
  for (let index = 0; index < body.captionCues.length; index += 1) {
    const cue = body.captionCues[index];
    if (cue.endSec <= cue.startSec) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Caption cue endSec must be greater than startSec.",
        path: ["captionCues", index, "endSec"],
      });
    }
  }
});

const renderSchema = z.object({
  aspects: z.array(z.enum(["9:16", "1:1", "16:9"])).min(1).max(3).optional(),
});

function clipAspectToDb(aspect: ClipAspect) {
  if (aspect === "1:1") return "ratio_1_1";
  if (aspect === "16:9") return "ratio_16_9";
  return "ratio_9_16";
}

const clipsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/videos/:videoId/clips",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { videoId } = request.params as { videoId: string };

      const video = await fastify.prisma.video.findUnique({
        where: { id: videoId },
      });
      if (!video || video.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("Video not found.");
      }

      const clips = await fastify.prisma.clip.findMany({
        where: {
          videoId,
          workspaceId: request.auth.workspaceId,
        },
        include: {
          captionCues: {
            orderBy: { position: "asc" },
          },
          publishTasks: {
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: {
          rank: "asc",
        },
      });

      return {
        videoId,
        count: clips.length,
        clips,
      };
    },
  );

  fastify.patch(
    "/clips/:clipId/edit",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { clipId } = request.params as { clipId: string };
      const body = clipEditSchema.parse(request.body);

      const clip = await fastify.prisma.clip.findUnique({
        where: { id: clipId },
      });
      if (!clip || clip.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("Clip not found.");
      }
      const nextStartSec = body.startSec ?? clip.startSec;
      const nextEndSec = body.endSec ?? clip.endSec;
      if (nextEndSec <= nextStartSec) {
        return reply.badRequest("endSec must be greater than startSec.");
      }

      const updated = await fastify.prisma.$transaction(
        async (tx: Prisma.TransactionClient) => {
          if (body.captionCues) {
            await tx.captionCue.deleteMany({
              where: { clipId },
            });
            if (body.captionCues.length > 0) {
              await tx.captionCue.createMany({
                data: body.captionCues.map((cue, index) => ({
                  clipId,
                  position: index,
                  startSec: cue.startSec,
                  endSec: cue.endSec,
                  text: cue.text,
                  styleJson: {
                    preset: body.stylePreset ?? "dynamic-bold",
                    options: body.styleOptions ?? {},
                  },
                })),
              });
            }
          }

          return tx.clip.update({
            where: { id: clipId },
            data: {
              startSec: body.startSec,
              endSec: body.endSec,
              ctaText: body.ctaText,
            },
            include: {
              captionCues: {
                orderBy: { position: "asc" },
              },
            },
          });
        },
      );

      return {
        message: "Clip updated.",
        clip: updated,
      };
    },
  );

  fastify.post(
    "/clips/:clipId/render",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { clipId } = request.params as { clipId: string };
      const body = renderSchema.parse(request.body ?? {});
      const aspects = [...new Set(body.aspects ?? ["9:16"])] as ClipAspect[];

      const clip = await fastify.prisma.clip.findUnique({
        where: { id: clipId },
      });
      if (!clip || clip.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("Clip not found.");
      }

      await fastify.prisma.clip.update({
        where: { id: clipId },
        data: {
          renderStatus: "queued",
          renderOutputs: {
            aspects: aspects.map((aspect) => clipAspectToDb(aspect)),
          },
        },
      });

      await fastify.queues.renderQueue.add("render-clip", {
        clipId,
        workspaceId: request.auth.workspaceId,
        aspects,
      });

      return {
        message: "Render queued.",
        clipId,
        aspects,
      };
    },
  );
};

export default clipsRoutes;

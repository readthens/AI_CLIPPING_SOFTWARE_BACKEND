import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { SocialPlatform } from "../types/contracts.js";

const publishBodySchema = z.object({
  scheduledAt: z.string().datetime().optional(),
});

const publishRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    "/publish/:clipId/:platform",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const params = request.params as { clipId: string; platform: SocialPlatform };
      if (!["youtube", "tiktok", "instagram"].includes(params.platform)) {
        return reply.badRequest("Invalid platform.");
      }

      const body = publishBodySchema.parse(request.body ?? {});
      const clip = await fastify.prisma.clip.findUnique({
        where: { id: params.clipId },
      });
      if (!clip || clip.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("Clip not found.");
      }

      const socialAccount = await fastify.prisma.socialAccount.findUnique({
        where: {
          workspaceId_platform: {
            workspaceId: request.auth.workspaceId,
            platform: params.platform,
          },
        },
      });

      const task = await fastify.prisma.publishTask.create({
        data: {
          workspaceId: request.auth.workspaceId,
          clipId: clip.id,
          socialAccountId: socialAccount?.id,
          platform: params.platform,
          status: "queued",
          scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : undefined,
        },
      });

      await fastify.queues.publishQueue.add("publish-clip", {
        publishTaskId: task.id,
        workspaceId: request.auth.workspaceId,
        platform: params.platform,
      });

      return reply.code(201).send({
        publishTaskId: task.id,
        status: task.status,
        platform: task.platform,
      });
    },
  );
};

export default publishRoutes;

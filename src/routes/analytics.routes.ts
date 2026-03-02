import type { FastifyPluginAsync } from "fastify";

const analyticsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get(
    "/analytics/clips/:clipId",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { clipId } = request.params as { clipId: string };
      const clip = await fastify.prisma.clip.findUnique({
        where: { id: clipId },
        include: {
          video: {
            select: {
              id: true,
              title: true,
            },
          },
        },
      });
      if (!clip || clip.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("Clip not found.");
      }

      const score = (clip.viralityScore ?? {}) as Record<string, unknown>;
      const why = {
        hook: score.hookStrength ?? null,
        pace: score.paceScore ?? null,
        trendFit: score.trendFit ?? null,
        clarity: score.clarity ?? null,
        reason: score.reason ?? "Generated from transcript, pacing and trend overlap.",
      };

      return {
        clipId: clip.id,
        video: clip.video,
        virality: score,
        whyThisClip: why,
      };
    },
  );
};

export default analyticsRoutes;

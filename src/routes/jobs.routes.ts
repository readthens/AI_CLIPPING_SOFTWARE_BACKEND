import type { FastifyPluginAsync } from "fastify";

const jobsRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get("/jobs/:jobId", { preHandler: fastify.authenticate }, async (request, reply) => {
    const params = request.params as { jobId: string };
    const job = await fastify.prisma.processingJob.findUnique({
      where: { id: params.jobId },
      include: {
        video: {
          select: {
            id: true,
            title: true,
            processingStatus: true,
          },
        },
      },
    });

    if (!job || job.workspaceId !== request.auth.workspaceId) {
      return reply.notFound("Job not found.");
    }

    return {
      id: job.id,
      stage: job.stage,
      status: job.status,
      progress: job.progress,
      error: job.error,
      video: job.video,
      updatedAt: job.updatedAt,
    };
  });
};

export default jobsRoutes;

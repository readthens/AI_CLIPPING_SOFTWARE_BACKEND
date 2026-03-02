import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { creditsFromGcashCents, grantCredits } from "../services/billing.service.js";
import { ingestLatestTrends } from "../services/trend.service.js";

const approveSchema = z.object({
  approve: z.boolean(),
  notes: z.string().max(300).optional(),
});

const ownerOverrideSchema = z.object({
  workspaceId: z.string().min(2),
  enabled: z.boolean(),
});

const adminRoutes: FastifyPluginAsync = async (fastify) => {
  const adminGuard = fastify.requireWorkspaceRole(["owner", "admin"]);

  fastify.get("/admin/gcash/pending", { preHandler: adminGuard }, async (request) => {
    const pending = await fastify.prisma.gcashRequest.findMany({
      where: {
        workspaceId: request.auth.workspaceId,
        status: "pending",
      },
      orderBy: {
        createdAt: "asc",
      },
    });
    return { pending };
  });

  fastify.post(
    "/admin/gcash/:requestId/approve",
    { preHandler: adminGuard },
    async (request, reply) => {
      const params = request.params as { requestId: string };
      const body = approveSchema.parse(request.body);

      const row = await fastify.prisma.gcashRequest.findUnique({
        where: { id: params.requestId },
      });
      if (!row || row.workspaceId !== request.auth.workspaceId) {
        return reply.notFound("GCash request not found.");
      }
      if (row.status !== "pending") {
        return reply.badRequest("Request already processed.");
      }

      const status = body.approve ? "approved" : "rejected";
      const updated = await fastify.prisma.gcashRequest.update({
        where: { id: row.id },
        data: {
          status,
          notes: body.notes ?? row.notes,
          reviewedByUserId: request.auth.userId,
          reviewedAt: new Date(),
        },
      });

      let creditsAdded = 0;
      if (body.approve) {
        creditsAdded = creditsFromGcashCents(row.amountCents);
        if (creditsAdded > 0) {
          await grantCredits({
            prisma: fastify.prisma,
            workspaceId: row.workspaceId,
            delta: creditsAdded,
            reason: "gcash_topup_approved",
            refType: "gcash_request",
            refId: row.id,
          });
        }
      }

      await fastify.prisma.adminAction.create({
        data: {
          actorUserId: request.auth.userId,
          workspaceId: row.workspaceId,
          action: body.approve ? "gcash_approve" : "gcash_reject",
          payload: {
            requestId: row.id,
            amountCents: row.amountCents,
            creditsAdded,
          },
        },
      });

      return {
        requestId: updated.id,
        status: updated.status,
        creditsAdded,
      };
    },
  );

  fastify.post(
    "/admin/trends/refresh",
    { preHandler: adminGuard },
    async () => {
      const result = await ingestLatestTrends(fastify.prisma);
      return {
        message: "Trend snapshots refreshed.",
        result,
      };
    },
  );

  fastify.post(
    "/admin/workspace/owner-override",
    { preHandler: adminGuard },
    async (request, reply) => {
      if (request.auth.role !== "owner") {
        return reply.forbidden("Only workspace owners can toggle owner override.");
      }
      const body = ownerOverrideSchema.parse(request.body);
      if (body.workspaceId !== request.auth.workspaceId) {
        return reply.forbidden("Cannot modify another workspace.");
      }

      const workspace = await fastify.prisma.workspace.update({
        where: {
          id: body.workspaceId,
        },
        data: {
          ownerOverrideUnlimited: body.enabled,
        },
      });

      await fastify.prisma.adminAction.create({
        data: {
          actorUserId: request.auth.userId,
          workspaceId: workspace.id,
          action: "owner_override_toggle",
          payload: { enabled: body.enabled },
        },
      });

      return {
        workspaceId: workspace.id,
        ownerOverrideUnlimited: workspace.ownerOverrideUnlimited,
      };
    },
  );
};

export default adminRoutes;

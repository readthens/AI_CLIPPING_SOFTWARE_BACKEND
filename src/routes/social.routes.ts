import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { SocialPlatform } from "../types/contracts.js";

const connectSchema = z.object({
  platform: z.enum(["youtube", "tiktok", "instagram"]),
  handle: z.string().min(1).max(120).optional(),
  platformAccountId: z.string().min(1).max(120).optional(),
  accessToken: z.string().min(6),
  refreshToken: z.string().min(6).optional(),
  tokenExpiresAt: z.string().datetime().optional(),
});

function encodeSecret(value: string) {
  return Buffer.from(value, "utf8").toString("base64");
}

const socialRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get("/social/accounts", { preHandler: fastify.authenticate }, async (request) => {
    const accounts = await fastify.prisma.socialAccount.findMany({
      where: {
        workspaceId: request.auth.workspaceId,
      },
      select: {
        id: true,
        platform: true,
        handle: true,
        tokenExpiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    return { accounts };
  });

  fastify.post("/social/accounts/connect", { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = connectSchema.parse(request.body);
    const resolvedHandle = body.handle ?? body.platformAccountId;

    const account = await fastify.prisma.socialAccount.upsert({
      where: {
        workspaceId_platform: {
          workspaceId: request.auth.workspaceId,
          platform: body.platform as SocialPlatform,
        },
      },
      update: {
        handle: resolvedHandle,
        accessTokenEnc: encodeSecret(body.accessToken),
        refreshTokenEnc: body.refreshToken
          ? encodeSecret(body.refreshToken)
          : undefined,
        tokenExpiresAt: body.tokenExpiresAt
          ? new Date(body.tokenExpiresAt)
          : undefined,
      },
      create: {
        workspaceId: request.auth.workspaceId,
        platform: body.platform as SocialPlatform,
        handle: resolvedHandle,
        accessTokenEnc: encodeSecret(body.accessToken),
        refreshTokenEnc: body.refreshToken
          ? encodeSecret(body.refreshToken)
          : undefined,
        tokenExpiresAt: body.tokenExpiresAt
          ? new Date(body.tokenExpiresAt)
          : undefined,
      },
    });

    return reply.code(201).send({
      id: account.id,
      platform: account.platform,
      handle: account.handle,
      connected: true,
    });
  });
};

export default socialRoutes;

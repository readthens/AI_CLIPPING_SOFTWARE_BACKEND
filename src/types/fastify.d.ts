import type { MembershipRole, PrismaClient } from "@prisma/client";
import type { Queue } from "bullmq";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Redis } from "ioredis";
import type {
  PublishClipJobData,
  RenderClipJobData,
  VideoProcessingJobData,
} from "../queue/queues.js";

interface AuthContext {
  userId: string;
  clerkUserId: string;
  email?: string;
  workspaceId: string;
  role: MembershipRole;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext;
    rawBody?: string | Buffer;
  }

  interface FastifyInstance {
    prisma: PrismaClient;
    redis: Redis;
    authenticate: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
    requireWorkspaceRole: (
      roles: MembershipRole[],
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    queues: {
      processingQueue: Queue<VideoProcessingJobData>;
      renderQueue: Queue<RenderClipJobData>;
      publishQueue: Queue<PublishClipJobData>;
    };
  }
}

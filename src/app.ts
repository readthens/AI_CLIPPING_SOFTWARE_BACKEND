import Fastify from "fastify";
import { Prisma } from "@prisma/client";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import sensible from "@fastify/sensible";
import fastifyRawBody from "fastify-raw-body";
import fastifyStatic from "@fastify/static";
import { ZodError } from "zod";
import { env } from "./config/env.js";
import authPlugin from "./plugins/auth.js";
import prismaPlugin from "./plugins/prisma.js";
import queuePlugin from "./plugins/queues.js";
import redisPlugin from "./plugins/redis.js";
import routes from "./routes/index.js";
import { ensureStorageRoots, storageRootAbsolute } from "./services/storage.service.js";
import {
  ensureDailyTrendSnapshot,
  startTrendIngestionScheduler,
} from "./services/trend.service.js";

export async function buildApp() {
  await ensureStorageRoots();
  let stopTrendScheduler: (() => void) | null = null;

  const app = Fastify({
    logger: {
      level: env.NODE_ENV === "production" ? "info" : "debug",
    },
    bodyLimit: env.MAX_UPLOAD_MB * 1024 * 1024,
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
  });
  await app.register(sensible);
  await app.register(fastifyRawBody, {
    field: "rawBody",
    global: false,
    encoding: "utf8",
    runFirst: true,
  });
  await app.register(multipart, {
    limits: {
      fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
      files: 1,
    },
  });
  await app.register(prismaPlugin);
  await app.register(redisPlugin);
  await app.register(queuePlugin);
  await app.register(authPlugin);
  await app.register(fastifyStatic, {
    root: storageRootAbsolute(),
    prefix: "/storage/",
    decorateReply: false,
  });

  app.get("/health", async () => {
    return {
      status: "ok",
      service: "rebai-backend",
      now: new Date().toISOString(),
    };
  });

  app.get("/ready", async (_, reply) => {
    const [dbCheck, redisCheck] = await Promise.allSettled([
      app.prisma.$queryRaw`SELECT 1`,
      app.redis.ping(),
    ]);

    const dbReady = dbCheck.status === "fulfilled";
    const redisReady =
      redisCheck.status === "fulfilled" && redisCheck.value === "PONG";
    const ready = dbReady && redisReady;

    return reply.code(ready ? 200 : 503).send({
      status: ready ? "ready" : "not_ready",
      checks: {
        database: dbReady ? "ok" : "failed",
        redis: redisReady ? "ok" : "failed",
      },
      now: new Date().toISOString(),
    });
  });

  await app.register(routes);

  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({
      error: "NotFound",
      message: `Route ${request.method} ${request.url} was not found.`,
    });
  });

  app.setErrorHandler((error, request, reply) => {
    if (reply.sent) return;

    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: "ValidationError",
        message: "Invalid request payload.",
        issues: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return reply.code(409).send({
          error: "Conflict",
          message: "A record with the same unique value already exists.",
        });
      }
      if (error.code === "P2025") {
        return reply.code(404).send({
          error: "NotFound",
          message: "Requested record was not found.",
        });
      }
      if (error.code === "P2003") {
        return reply.code(400).send({
          error: "BadRequest",
          message: "Related record is missing or invalid.",
        });
      }
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;
    const errorMessage =
      error instanceof Error ? error.message : "Request failed.";

    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send({
        error: "RequestError",
        message: errorMessage,
      });
    }

    request.log.error({ err: error }, "Unhandled request error.");
    return reply.code(500).send({
      error: "InternalServerError",
      message: "Unexpected server error.",
    });
  });

  app.addHook("onReady", async () => {
    await ensureDailyTrendSnapshot(app.prisma);
    stopTrendScheduler = startTrendIngestionScheduler(app.prisma, app.log);
  });

  app.addHook("onClose", async () => {
    if (stopTrendScheduler) {
      stopTrendScheduler();
      stopTrendScheduler = null;
    }
  });

  return app;
}

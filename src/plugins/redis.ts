import fp from "fastify-plugin";
import { Redis } from "ioredis";
import { env } from "../config/env.js";

export default fp(async (fastify) => {
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  let redisErrorLogged = false;
  redis.on("error", (error) => {
    if (!redisErrorLogged) {
      redisErrorLogged = true;
      fastify.log.error({ err: error }, "Redis connection error.");
    }
  });
  redis.on("ready", () => {
    redisErrorLogged = false;
  });

  fastify.decorate("redis", redis);

  fastify.addHook("onClose", async () => {
    try {
      await redis.quit();
    } catch {
      redis.disconnect();
    }
  });
});

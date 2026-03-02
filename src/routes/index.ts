import type { FastifyPluginAsync } from "fastify";
import adminRoutes from "./admin.routes.js";
import analyticsRoutes from "./analytics.routes.js";
import billingRoutes from "./billing.routes.js";
import clipsRoutes from "./clips.routes.js";
import jobsRoutes from "./jobs.routes.js";
import publishRoutes from "./publish.routes.js";
import socialRoutes from "./social.routes.js";
import videosRoutes from "./videos.routes.js";
import webhooksRoutes from "./webhooks.routes.js";

const routes: FastifyPluginAsync = async (fastify) => {
  await fastify.register(webhooksRoutes, { prefix: "/v1" });
  await fastify.register(videosRoutes, { prefix: "/v1" });
  await fastify.register(jobsRoutes, { prefix: "/v1" });
  await fastify.register(clipsRoutes, { prefix: "/v1" });
  await fastify.register(publishRoutes, { prefix: "/v1" });
  await fastify.register(socialRoutes, { prefix: "/v1" });
  await fastify.register(billingRoutes, { prefix: "/v1" });
  await fastify.register(analyticsRoutes, { prefix: "/v1" });
  await fastify.register(adminRoutes, { prefix: "/v1" });
};

export default routes;

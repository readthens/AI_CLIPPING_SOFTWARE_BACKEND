import fp from "fastify-plugin";
import { appQueues, closeQueues } from "../queue/queues.js";

export default fp(async (fastify) => {
  fastify.decorate("queues", appQueues);

  fastify.addHook("onClose", async () => {
    await closeQueues();
  });
});

import { buildApp } from "./app.js";
import { env } from "./config/env.js";

async function start() {
  const app = await buildApp();
  let shuttingDown = false;
  const shutdown = async (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Shutting down API server.");
    try {
      await app.close();
    } catch (error) {
      app.log.error({ err: error }, "Error while shutting down server.");
    }
    process.exit(exitCode);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("unhandledRejection", (error) => {
    app.log.error({ err: error }, "Unhandled promise rejection.");
    void shutdown("unhandledRejection", 1);
  });
  process.on("uncaughtException", (error) => {
    app.log.error({ err: error }, "Uncaught exception.");
    void shutdown("uncaughtException", 1);
  });

  try {
    await app.listen({
      host: "0.0.0.0",
      port: env.PORT,
    });
  } catch (error) {
    app.log.error(error);
    await shutdown("listen-failure", 1);
  }
}

start();

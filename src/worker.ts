import { Worker } from "bullmq";
import { PrismaClient } from "@prisma/client";
import {
  QUEUE_NAMES,
  createQueueConnection,
  type PublishClipJobData,
  type RenderClipJobData,
  type VideoProcessingJobData,
} from "./queue/queues.js";
import { processPublishJob } from "./services/publish.service.js";
import { processVideoJob, renderClipJob } from "./services/processing.service.js";
import { ensureDailyTrendSnapshot } from "./services/trend.service.js";

const prisma = new PrismaClient();

async function startWorkers() {
  await ensureDailyTrendSnapshot(prisma);

  const processingWorker = new Worker<VideoProcessingJobData>(
    QUEUE_NAMES.PROCESS_VIDEO,
    async (job) => processVideoJob(prisma, job.data),
    {
      connection: createQueueConnection(),
      concurrency: 2,
    },
  );

  const renderWorker = new Worker<RenderClipJobData>(
    QUEUE_NAMES.RENDER_CLIP,
    async (job) => renderClipJob(prisma, job.data),
    {
      connection: createQueueConnection(),
      concurrency: 2,
    },
  );

  const publishWorker = new Worker<PublishClipJobData>(
    QUEUE_NAMES.PUBLISH_CLIP,
    async (job) => processPublishJob(prisma, job.data),
    {
      connection: createQueueConnection(),
      concurrency: 3,
    },
  );

  const workers = [processingWorker, renderWorker, publishWorker];
  await Promise.all(workers.map((worker) => worker.waitUntilReady()));

  for (const worker of workers) {
    worker.on("completed", (job) => {
      console.log(`[worker] completed ${worker.name}:${job.id}`);
    });
    worker.on("failed", (job, error) => {
      console.error(`[worker] failed ${worker.name}:${job?.id}`, error);
    });
    worker.on("error", (error) => {
      console.error(`[worker] error ${worker.name}`, error);
    });
  }
  console.log("[worker] all queues ready");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] shutting down (${signal})`);
    await Promise.allSettled(workers.map((worker) => worker.close()));
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("unhandledRejection", (error) => {
    console.error("[worker] unhandledRejection", error);
    void shutdown("unhandledRejection");
  });
  process.on("uncaughtException", (error) => {
    console.error("[worker] uncaughtException", error);
    void shutdown("uncaughtException");
  });
}

startWorkers().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});

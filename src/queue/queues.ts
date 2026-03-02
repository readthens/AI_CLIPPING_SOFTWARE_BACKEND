import { Queue } from "bullmq";
import { Redis } from "ioredis";
import type { ClipAspect, SocialPlatform } from "../types/contracts.js";
import { env } from "../config/env.js";

export const QUEUE_NAMES = {
  PROCESS_VIDEO: "process-video",
  RENDER_CLIP: "render-clip",
  PUBLISH_CLIP: "publish-clip",
} as const;

export interface VideoProcessingJobData {
  jobId: string;
  videoId: string;
  workspaceId: string;
  requestedClipCount: number;
  prompt?: string;
  windowStartSec?: number;
  windowEndSec?: number;
}

export interface RenderClipJobData {
  clipId: string;
  workspaceId: string;
  aspects: ClipAspect[];
}

export interface PublishClipJobData {
  publishTaskId: string;
  workspaceId: string;
  platform: SocialPlatform;
}

export function createQueueConnection() {
  const connection = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });
  let queueErrorLogged = false;
  connection.on("error", (error) => {
    if (!queueErrorLogged) {
      queueErrorLogged = true;
      console.error("[queue-redis] connection error", error.message);
    }
  });
  connection.on("ready", () => {
    queueErrorLogged = false;
  });
  return connection;
}

const queueConnection = createQueueConnection();

export const appQueues = {
  processingQueue: new Queue<VideoProcessingJobData>(QUEUE_NAMES.PROCESS_VIDEO, {
    connection: queueConnection,
  }),
  renderQueue: new Queue<RenderClipJobData>(QUEUE_NAMES.RENDER_CLIP, {
    connection: queueConnection,
  }),
  publishQueue: new Queue<PublishClipJobData>(QUEUE_NAMES.PUBLISH_CLIP, {
    connection: queueConnection,
  }),
};

export async function closeQueues() {
  await Promise.all([
    appQueues.processingQueue.close(),
    appQueues.renderQueue.close(),
    appQueues.publishQueue.close(),
  ]);
  await queueConnection.quit();
}

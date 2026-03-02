import { createReadStream } from "node:fs";
import { google } from "googleapis";
import { env } from "../config/env.js";

interface PublishBaseInput {
  accessToken: string;
  refreshToken?: string;
  handle?: string | null;
  title: string;
  description: string;
  localFilePath: string;
  publicFileUrl?: string | null;
}

function safeJsonParse(input: string) {
  try {
    return JSON.parse(input) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function readJsonResponse(response: Response) {
  const text = await response.text();
  return safeJsonParse(text);
}

function assertResponseOk(response: Response, payload: Record<string, unknown>) {
  if (response.ok) return;
  throw new Error(
    `HTTP ${response.status}: ${
      (payload.error as string) ||
      (payload.message as string) ||
      JSON.stringify(payload)
    }`,
  );
}

export async function publishToYouTube(input: PublishBaseInput) {
  const oauth2Client = new google.auth.OAuth2(
    env.YOUTUBE_CLIENT_ID || undefined,
    env.YOUTUBE_CLIENT_SECRET || undefined,
  );
  oauth2Client.setCredentials({
    access_token: input.accessToken,
    refresh_token: input.refreshToken,
  });

  const youtube = google.youtube({
    version: "v3",
    auth: oauth2Client,
  });

  const response = await youtube.videos.insert({
    part: ["snippet", "status"],
    requestBody: {
      snippet: {
        title: input.title.slice(0, 95),
        description: `${input.description}\n\n#shorts`,
        tags: ["shorts", "rebai", "ai video"],
      },
      status: {
        privacyStatus: "public",
      },
    },
    media: {
      body: createReadStream(input.localFilePath),
    },
  });

  const videoId = response.data.id;
  if (!videoId) {
    throw new Error("YouTube did not return a video id.");
  }
  return videoId;
}

export async function publishToTikTok(input: PublishBaseInput) {
  if (!input.publicFileUrl) {
    throw new Error(
      "TikTok publish requires a public video URL. Set PUBLIC_STORAGE_BASE_URL.",
    );
  }

  const initResponse = await fetch(
    "https://open.tiktokapis.com/v2/post/publish/video/init/",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${input.accessToken}`,
      },
      body: JSON.stringify({
        post_info: {
          title: input.title.slice(0, 150),
          privacy_level: "PUBLIC_TO_EVERYONE",
          disable_comment: false,
          disable_duet: false,
          disable_stitch: false,
        },
        source_info: {
          source: "PULL_FROM_URL",
          video_url: input.publicFileUrl,
        },
      }),
    },
  );
  const initPayload = await readJsonResponse(initResponse);
  assertResponseOk(initResponse, initPayload);

  const data = (initPayload.data as Record<string, unknown> | undefined) ?? {};
  const publishId =
    (data.publish_id as string | undefined) ||
    (data.post_id as string | undefined) ||
    (initPayload.publish_id as string | undefined);

  if (!publishId) {
    throw new Error(`Unexpected TikTok response: ${JSON.stringify(initPayload)}`);
  }

  return publishId;
}

function sleep(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function publishToInstagram(input: PublishBaseInput) {
  if (!input.publicFileUrl) {
    throw new Error(
      "Instagram publish requires a public video URL. Set PUBLIC_STORAGE_BASE_URL.",
    );
  }
  const igUserId = input.handle?.trim();
  if (!igUserId) {
    throw new Error(
      "Instagram account handle must be your IG User ID for Graph publishing.",
    );
  }

  const graphBase = `https://graph.facebook.com/${env.INSTAGRAM_GRAPH_VERSION}`;
  const createUrl = new URL(`${graphBase}/${igUserId}/media`);
  createUrl.searchParams.set("media_type", "REELS");
  createUrl.searchParams.set("video_url", input.publicFileUrl);
  createUrl.searchParams.set("caption", input.description.slice(0, 2100));
  createUrl.searchParams.set("access_token", input.accessToken);

  const createResponse = await fetch(createUrl, { method: "POST" });
  const createPayload = await readJsonResponse(createResponse);
  assertResponseOk(createResponse, createPayload);

  const creationId = createPayload.id as string | undefined;
  if (!creationId) {
    throw new Error(
      `Instagram creation id missing: ${JSON.stringify(createPayload)}`,
    );
  }

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const statusUrl = new URL(`${graphBase}/${creationId}`);
    statusUrl.searchParams.set("fields", "status_code,status");
    statusUrl.searchParams.set("access_token", input.accessToken);
    const statusResponse = await fetch(statusUrl, { method: "GET" });
    const statusPayload = await readJsonResponse(statusResponse);
    assertResponseOk(statusResponse, statusPayload);
    const statusCode =
      (statusPayload.status_code as string | undefined) ||
      (statusPayload.status as string | undefined);
    if (statusCode === "FINISHED" || statusCode === "READY") {
      break;
    }
    if (statusCode === "ERROR") {
      throw new Error(
        `Instagram media container processing failed: ${JSON.stringify(
          statusPayload,
        )}`,
      );
    }
    await sleep(3500);
  }

  const publishUrl = new URL(`${graphBase}/${igUserId}/media_publish`);
  publishUrl.searchParams.set("creation_id", creationId);
  publishUrl.searchParams.set("access_token", input.accessToken);

  const publishResponse = await fetch(publishUrl, { method: "POST" });
  const publishPayload = await readJsonResponse(publishResponse);
  assertResponseOk(publishResponse, publishPayload);
  const remoteId = publishPayload.id as string | undefined;
  if (!remoteId) {
    throw new Error(
      `Instagram publish id missing: ${JSON.stringify(publishPayload)}`,
    );
  }

  return remoteId;
}

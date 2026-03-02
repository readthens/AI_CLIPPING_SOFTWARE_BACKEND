import type { PrismaClient, SocialPlatform } from "@prisma/client";
import { env } from "../config/env.js";

const DEFAULT_TREND_KEYWORDS = [
  "storytime",
  "hot take",
  "watch this",
  "before and after",
  "3-step framework",
  "mistakes to avoid",
  "do this instead",
  "beginner guide",
  "challenge",
  "unexpected result",
];

type LoggerLike = {
  info: (payload: unknown, message?: string) => void;
  warn: (payload: unknown, message?: string) => void;
  error: (payload: unknown, message?: string) => void;
};

async function fetchJson(url: string) {
  const response = await fetch(url, {
    headers: {
      "user-agent": "RebAITrendBot/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}`);
  }
  return response.json() as Promise<unknown>;
}

function stripStopWords(text: string) {
  const stop = new Set([
    "the",
    "and",
    "that",
    "this",
    "with",
    "from",
    "your",
    "video",
    "shorts",
    "reels",
    "tiktok",
    "instagram",
    "youtube",
  ]);
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !stop.has(token));
}

function topKeywordsFromTexts(texts: string[], limit = 20) {
  const counter = new Map<string, number>();
  for (const text of texts) {
    for (const token of stripStopWords(text)) {
      counter.set(token, (counter.get(token) ?? 0) + 1);
    }
  }
  return [...counter.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([token]) => token);
}

function toHashtags(keywords: string[]) {
  return keywords.map((word) => word.replace(/\s+/g, ""));
}

async function fetchGoogleTrendsKeywords() {
  try {
    const raw = await fetch("https://trends.google.com/trends/api/dailytrends?hl=en-US&tz=-480&geo=US&ns=15", {
      headers: {
        "user-agent": "RebAITrendBot/1.0",
      },
    });
    if (!raw.ok) return [];
    const text = await raw.text();
    const cleaned = text.replace(/^\)\]\}',?\n/, "");
    const json = JSON.parse(cleaned) as {
      default?: {
        trendingSearchesDays?: Array<{
          trendingSearches?: Array<{
            title?: { query?: string };
          }>;
        }>;
      };
    };
    const day = json.default?.trendingSearchesDays?.[0];
    const queries =
      day?.trendingSearches
        ?.map((entry) => entry.title?.query)
        .filter((item): item is string => Boolean(item)) ?? [];
    return queries.slice(0, 25);
  } catch {
    return [];
  }
}

async function fetchRedditKeywords(subreddit: string) {
  try {
    const json = (await fetchJson(
      `https://www.reddit.com/r/${subreddit}/hot.json?limit=30`,
    )) as {
      data?: { children?: Array<{ data?: { title?: string } }> };
    };
    const titles =
      json.data?.children
        ?.map((child) => child.data?.title)
        .filter((item): item is string => Boolean(item)) ?? [];
    return topKeywordsFromTexts(titles, 18);
  } catch {
    return [];
  }
}

async function fetchYouTubeTrendingKeywords() {
  if (!env.YOUTUBE_API_KEY) return [];
  try {
    const response = (await fetchJson(
      `https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&regionCode=US&maxResults=25&key=${encodeURIComponent(env.YOUTUBE_API_KEY)}`,
    )) as {
      items?: Array<{ snippet?: { title?: string; tags?: string[] } }>;
    };

    const titles = response.items
      ?.map((item) => item.snippet?.title)
      .filter((item): item is string => Boolean(item)) ?? [];
    const tags = response.items?.flatMap((item) => item.snippet?.tags ?? []) ?? [];
    return topKeywordsFromTexts([...titles, ...tags], 24);
  } catch {
    return [];
  }
}

function mergeKeywords(...groups: string[][]) {
  const unique = new Set<string>();
  for (const group of groups) {
    for (const item of group) {
      const clean = item.trim().toLowerCase();
      if (!clean) continue;
      unique.add(clean);
    }
  }
  return Array.from(unique).slice(0, 30);
}

async function upsertDailySnapshot(params: {
  prisma: PrismaClient;
  platform: SocialPlatform | null;
  keywords: string[];
  notes: string;
}) {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const existing = await params.prisma.trendSnapshot.findFirst({
    where: {
      platform: params.platform,
      date: {
        gte: dayStart,
        lt: dayEnd,
      },
    },
  });

  if (existing) {
    return params.prisma.trendSnapshot.update({
      where: { id: existing.id },
      data: {
        keywords: params.keywords,
        hashtags: toHashtags(params.keywords),
        notes: params.notes,
      },
    });
  }

  return params.prisma.trendSnapshot.create({
    data: {
      date: dayStart,
      platform: params.platform,
      keywords: params.keywords,
      hashtags: toHashtags(params.keywords),
      notes: params.notes,
    },
  });
}

export async function ingestLatestTrends(prisma: PrismaClient) {
  const [google, redditShorts, redditTikTok, redditInstagram, youtube] =
    await Promise.all([
      fetchGoogleTrendsKeywords(),
      fetchRedditKeywords("shorts"),
      fetchRedditKeywords("TikTok"),
      fetchRedditKeywords("Instagram"),
      fetchYouTubeTrendingKeywords(),
    ]);

  const baseKeywords = mergeKeywords(
    google,
    redditShorts,
    youtube,
    DEFAULT_TREND_KEYWORDS,
  );
  const youtubeKeywords = mergeKeywords(youtube, baseKeywords);
  const tiktokKeywords = mergeKeywords(redditTikTok, google, baseKeywords);
  const instagramKeywords = mergeKeywords(
    redditInstagram,
    google,
    baseKeywords,
  );

  await Promise.all([
    upsertDailySnapshot({
      prisma,
      platform: null,
      keywords: baseKeywords,
      notes:
        "Aggregated trends from Google Trends, Reddit hot feeds, and optional YouTube API.",
    }),
    upsertDailySnapshot({
      prisma,
      platform: "youtube",
      keywords: youtubeKeywords,
      notes: "YouTube-weighted trend snapshot.",
    }),
    upsertDailySnapshot({
      prisma,
      platform: "tiktok",
      keywords: tiktokKeywords,
      notes: "TikTok-weighted trend snapshot.",
    }),
    upsertDailySnapshot({
      prisma,
      platform: "instagram",
      keywords: instagramKeywords,
      notes: "Instagram-weighted trend snapshot.",
    }),
  ]);

  return {
    baseKeywords: baseKeywords.length,
    youtubeKeywords: youtubeKeywords.length,
    tiktokKeywords: tiktokKeywords.length,
    instagramKeywords: instagramKeywords.length,
  };
}

export async function ensureDailyTrendSnapshot(prisma: PrismaClient) {
  const latest = await prisma.trendSnapshot.findFirst({
    where: {
      platform: null,
    },
    orderBy: {
      date: "desc",
    },
  });
  if (!latest) {
    await ingestLatestTrends(prisma);
    return prisma.trendSnapshot.findFirstOrThrow({
      where: { platform: null },
      orderBy: { date: "desc" },
    });
  }
  return latest;
}

export async function latestKeywords(
  prisma: PrismaClient,
  platform?: SocialPlatform,
) {
  const latest = await prisma.trendSnapshot.findFirst({
    where: {
      platform: platform ?? null,
    },
    orderBy: {
      date: "desc",
    },
  });

  if (!latest) {
    const seeded = await ensureDailyTrendSnapshot(prisma);
    return seeded.keywords;
  }

  return latest.keywords;
}

export function trendOverlapScore(text: string, keywords: string[]) {
  if (!text.trim().length || keywords.length === 0) {
    return 0;
  }
  const lower = text.toLowerCase();
  const hits = keywords.filter((keyword) => lower.includes(keyword.toLowerCase()));
  return Math.round((hits.length / keywords.length) * 100);
}

export function startTrendIngestionScheduler(
  prisma: PrismaClient,
  logger: LoggerLike,
) {
  if (!env.TREND_INGESTION_ENABLED) {
    logger.info({ enabled: false }, "Trend ingestion scheduler disabled.");
    return () => undefined;
  }

  const run = async () => {
    try {
      const result = await ingestLatestTrends(prisma);
      logger.info(result, "Trend ingestion completed.");
    } catch (error) {
      logger.error({ err: error }, "Trend ingestion failed.");
    }
  };

  void run();
  const intervalMs = env.TREND_REFRESH_MINUTES * 60 * 1000;
  const timer = setInterval(() => {
    void run();
  }, intervalMs);

  return () => clearInterval(timer);
}

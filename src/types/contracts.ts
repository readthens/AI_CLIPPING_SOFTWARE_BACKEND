export type PlanTier = "starter" | "pro" | "business";

export type JobStage =
  | "ingest"
  | "transcribe"
  | "highlight"
  | "assemble"
  | "caption"
  | "reframe"
  | "audio"
  | "render"
  | "publish"
  | "done"
  | "failed";

export type ClipAspect = "9:16" | "1:1" | "16:9";

export type SocialPlatform = "youtube" | "tiktok" | "instagram";

export interface CreditLedgerEntryContract {
  workspaceId: string;
  delta: number;
  reason: string;
  refType?: string;
  refId?: string;
  createdAt: Date;
}

export interface ViralityScore {
  overall: number;
  hookStrength: number;
  sentimentPeak: number;
  paceScore: number;
  trendFit: number;
  clarity: number;
  reason: string;
}

export const SUPPORTED_CAPTION_LANGUAGES = [
  "English",
  "Spanish",
  "Portuguese",
  "French",
  "German",
  "Italian",
] as const;

export const PLAN_CAPABILITIES = {
  starter: {
    monthlyCredits: 120,
    brandTemplates: 1,
    socialAccounts: 3,
    teamSeats: 1,
    multiAspect: ["9:16"] as ClipAspect[],
    aiBroll: false,
    scheduler: false,
    customFonts: false,
    speechEnhancement: true,
  },
  pro: {
    monthlyCredits: 360,
    brandTemplates: 2,
    socialAccounts: 6,
    teamSeats: 2,
    multiAspect: ["9:16", "1:1", "16:9"] as ClipAspect[],
    aiBroll: true,
    scheduler: true,
    customFonts: true,
    speechEnhancement: true,
  },
  business: {
    monthlyCredits: 4000,
    brandTemplates: 20,
    socialAccounts: 20,
    teamSeats: 50,
    multiAspect: ["9:16", "1:1", "16:9"] as ClipAspect[],
    aiBroll: true,
    scheduler: true,
    customFonts: true,
    speechEnhancement: true,
  },
} satisfies Record<PlanTier, Record<string, unknown>>;

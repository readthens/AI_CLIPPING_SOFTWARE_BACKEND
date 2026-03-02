import { PlanTier, PrismaClient, Prisma } from "@prisma/client";

const prisma = new PrismaClient();

const PLAN_ROWS: Array<{
  tier: PlanTier;
  monthlyPriceCents: number;
  annualPriceCents: number;
  creditsPerMonth: number;
  features: Prisma.InputJsonValue;
}> = [
  {
    tier: "starter",
    monthlyPriceCents: 900,
    annualPriceCents: 8400,
    creditsPerMonth: 120,
    features: {
      socialAccounts: 3,
      brandTemplates: 1,
      aiBroll: false,
      multiAspect: ["9:16"],
      teamSeats: 1,
    },
  },
  {
    tier: "pro",
    monthlyPriceCents: 1400,
    annualPriceCents: 13200,
    creditsPerMonth: 360,
    features: {
      socialAccounts: 6,
      brandTemplates: 2,
      aiBroll: true,
      multiAspect: ["9:16", "1:1", "16:9"],
      teamSeats: 2,
    },
  },
  {
    tier: "business",
    monthlyPriceCents: 4900,
    annualPriceCents: 58800,
    creditsPerMonth: 4000,
    features: {
      socialAccounts: 20,
      brandTemplates: 20,
      aiBroll: true,
      multiAspect: ["9:16", "1:1", "16:9"],
      teamSeats: 20,
      apiAccess: true,
    },
  },
];

const TREND_KEYWORDS = [
  "storytime",
  "before and after",
  "mistakes to avoid",
  "3-step framework",
  "behind the scenes",
  "controversial opinion",
  "case study",
  "how i did it",
  "do this instead",
  "secret tactic",
];

async function main() {
  for (const plan of PLAN_ROWS) {
    await prisma.plan.upsert({
      where: { tier: plan.tier },
      update: plan,
      create: plan,
    });
  }

  const today = new Date();
  const dayStart = new Date(today);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const existing = await prisma.trendSnapshot.findFirst({
    where: {
      date: {
        gte: dayStart,
        lt: dayEnd,
      },
      platform: null,
    },
  });

  if (!existing) {
    await prisma.trendSnapshot.create({
      data: {
        date: dayStart,
        platform: null,
        keywords: TREND_KEYWORDS,
        hashtags: TREND_KEYWORDS.map((item) => item.replace(/\s+/g, "")),
        notes: "Default trend seed for virality scoring bootstrap.",
      },
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
    console.log("Database seeded.");
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });

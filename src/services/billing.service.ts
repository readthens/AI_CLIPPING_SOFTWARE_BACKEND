import type { PrismaClient } from "@prisma/client";
import { PLAN_CAPABILITIES, type PlanTier } from "../types/contracts.js";

export function creditsFromGcashCents(amountCents: number) {
  const packs = Math.floor(amountCents / 600);
  return packs * 100;
}

export function planCredits(tier: PlanTier) {
  return PLAN_CAPABILITIES[tier].monthlyCredits as number;
}

export async function grantCredits(params: {
  prisma: PrismaClient;
  workspaceId: string;
  delta: number;
  reason: string;
  refType?: string;
  refId?: string;
}) {
  if (params.delta === 0) return;
  await params.prisma.$transaction([
    params.prisma.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        delta: params.delta,
        reason: params.reason,
        refType: params.refType,
        refId: params.refId,
      },
    }),
    params.prisma.workspace.update({
      where: { id: params.workspaceId },
      data: {
        creditsBalance: {
          increment: params.delta,
        },
      },
    }),
  ]);
}

export async function consumeCredits(params: {
  prisma: PrismaClient;
  workspaceId: string;
  cost: number;
  reason: string;
  refType?: string;
  refId?: string;
}) {
  if (params.cost <= 0) return;
  const workspace = await params.prisma.workspace.findUnique({
    where: { id: params.workspaceId },
    select: { creditsBalance: true, ownerOverrideUnlimited: true },
  });

  if (!workspace) {
    throw new Error("Workspace not found.");
  }

  if (!workspace.ownerOverrideUnlimited && workspace.creditsBalance < params.cost) {
    throw new Error("Insufficient credits.");
  }

  if (workspace.ownerOverrideUnlimited) {
    await params.prisma.creditLedgerEntry.create({
      data: {
        workspaceId: params.workspaceId,
        delta: 0,
        reason: `${params.reason}: owner override`,
        refType: params.refType,
        refId: params.refId,
      },
    });
    return;
  }

  await grantCredits({
    prisma: params.prisma,
    workspaceId: params.workspaceId,
    delta: -params.cost,
    reason: params.reason,
    refType: params.refType,
    refId: params.refId,
  });
}

export async function ensureMonthlyGrant(params: {
  prisma: PrismaClient;
  workspaceId: string;
  tier: PlanTier;
}) {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const existing = await params.prisma.creditLedgerEntry.findFirst({
    where: {
      workspaceId: params.workspaceId,
      reason: `monthly_plan_grant:${params.tier}`,
      createdAt: {
        gte: monthStart,
      },
    },
  });

  if (existing) return;

  await grantCredits({
    prisma: params.prisma,
    workspaceId: params.workspaceId,
    delta: planCredits(params.tier),
    reason: `monthly_plan_grant:${params.tier}`,
  });
}

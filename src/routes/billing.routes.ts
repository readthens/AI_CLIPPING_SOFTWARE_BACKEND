import type { FastifyPluginAsync } from "fastify";
import Stripe from "stripe";
import { z } from "zod";
import { creditsFromGcashCents, planCredits } from "../services/billing.service.js";

const stripeTopupSchema = z.object({
  packs: z.number().int().min(1).max(100).default(1),
});

const gcashSchema = z.object({
  amountCents: z.number().int().min(100),
  reference: z.string().min(3).max(100),
  receiptUrl: z.string().url().optional(),
  notes: z.string().max(300).optional(),
});

const billingRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.get("/billing/usage", { preHandler: fastify.authenticate }, async (request) => {
    const workspace = await fastify.prisma.workspace.findUnique({
      where: { id: request.auth.workspaceId },
      select: {
        id: true,
        plan: true,
        creditsBalance: true,
        trialEndsAt: true,
        ownerOverrideUnlimited: true,
      },
    });
    if (!workspace) {
      return {
        workspaceId: request.auth.workspaceId,
        plan: "starter",
        creditsBalance: 0,
        monthlyUsed: 0,
      };
    }

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const monthEntries = await fastify.prisma.creditLedgerEntry.findMany({
      where: {
        workspaceId: request.auth.workspaceId,
        createdAt: {
          gte: monthStart,
        },
      },
      select: {
        delta: true,
      },
    });

    const monthlyUsed = monthEntries
      .filter((entry: { delta: number }) => entry.delta < 0)
      .reduce(
        (sum: number, entry: { delta: number }) => sum + Math.abs(entry.delta),
        0,
      );

    return {
      workspaceId: workspace.id,
      plan: workspace.plan,
      creditsBalance: workspace.creditsBalance,
      monthlyIncludedCredits: planCredits(workspace.plan),
      monthlyUsed,
      ownerOverrideUnlimited: workspace.ownerOverrideUnlimited,
      trialEndsAt: workspace.trialEndsAt,
      gcashHint: "GCash top-ups are manually reviewed and credited after approval.",
    };
  });

  fastify.post("/billing/topup/stripe", { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = stripeTopupSchema.parse(request.body ?? {});
    const credits = body.packs * 100;
    const amountCents = body.packs * 600;

    if (!process.env.STRIPE_SECRET_KEY) {
      return reply.send({
        mode: "mock",
        checkoutUrl: `${process.env.APP_URL ?? "http://localhost:3000"}/billing?mock_stripe=1&packs=${body.packs}`,
        credits,
        amountCents,
      });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      success_url: `${process.env.APP_URL ?? "http://localhost:3000"}/dashboard/billing?stripe=success`,
      cancel_url: `${process.env.APP_URL ?? "http://localhost:3000"}/dashboard/billing?stripe=cancel`,
      line_items: [
        {
          quantity: body.packs,
          price_data: {
            currency: "usd",
            product_data: {
              name: "Credit Top-up",
              description: "100 credits per pack",
            },
            unit_amount: 600,
          },
        },
      ],
      metadata: {
        workspaceId: request.auth.workspaceId,
        credits: String(credits),
      },
    });

    return reply.send({
      mode: "live",
      checkoutUrl: session.url,
      sessionId: session.id,
      credits,
      amountCents,
    });
  });

  fastify.post("/billing/topup/gcash-request", { preHandler: fastify.authenticate }, async (request, reply) => {
    const body = gcashSchema.parse(request.body);
    const impliedCredits = creditsFromGcashCents(body.amountCents);

    const row = await fastify.prisma.gcashRequest.create({
      data: {
        workspaceId: request.auth.workspaceId,
        userId: request.auth.userId,
        amountCents: body.amountCents,
        reference: body.reference,
        receiptUrl: body.receiptUrl,
        notes: body.notes,
        status: "pending",
      },
    });

    return reply.code(201).send({
      requestId: row.id,
      status: row.status,
      impliedCredits,
      message: "GCash request created. Admin approval is required before credits are added.",
    });
  });
};

export default billingRoutes;

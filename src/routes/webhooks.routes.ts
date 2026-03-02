import type { FastifyPluginAsync } from "fastify";
import Stripe from "stripe";
import { grantCredits } from "../services/billing.service.js";

const webhooksRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post("/webhooks/stripe", { config: { rawBody: true } }, async (request, reply) => {
    if (!process.env.STRIPE_SECRET_KEY) {
      return reply.send({ ok: true, mode: "mock", message: "Stripe is not configured." });
    }

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const signature = request.headers["stripe-signature"];
    let event: Stripe.Event;

    if (process.env.STRIPE_WEBHOOK_SECRET) {
      if (typeof signature !== "string") {
        return reply.code(400).send({ error: "Missing Stripe webhook signature." });
      }
      try {
        const rawBody = request.rawBody;
        if (typeof rawBody !== "string" && !Buffer.isBuffer(rawBody)) {
          return reply.code(400).send({
            error: "Raw request body is required for Stripe signature verification.",
          });
        }
        event = stripe.webhooks.constructEvent(
          rawBody,
          signature,
          process.env.STRIPE_WEBHOOK_SECRET,
        );
      } catch (error) {
        request.log.error(error);
        return reply.code(400).send({ error: "Invalid Stripe webhook signature." });
      }
    } else {
      event = request.body as Stripe.Event;
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const workspaceId = session.metadata?.workspaceId;
      const credits = Number.parseInt(session.metadata?.credits ?? "0", 10);

      if (workspaceId && Number.isFinite(credits) && credits > 0) {
        await grantCredits({
          prisma: fastify.prisma,
          workspaceId,
          delta: credits,
          reason: "stripe_topup_completed",
          refType: "stripe_checkout_session",
          refId: session.id,
        });
      }
    }

    if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      const subscription = event.data.object as Stripe.Subscription;
      const customerId =
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer?.id;
      const firstItem = subscription.items?.data?.[0];
      const periodStart = firstItem?.current_period_start
        ? new Date(firstItem.current_period_start * 1000)
        : undefined;
      const periodEnd = firstItem?.current_period_end
        ? new Date(firstItem.current_period_end * 1000)
        : undefined;

      if (customerId) {
        const workspaceId =
          subscription.metadata?.workspaceId || "webhook-workspace";
        await fastify.prisma.workspace.upsert({
          where: { id: workspaceId },
          update: {},
          create: {
            id: workspaceId,
            name: "Webhook Workspace",
            creditsBalance: 0,
          },
        });

        await fastify.prisma.subscription.upsert({
          where: {
            stripeSubscriptionId: subscription.id,
          },
          update: {
            stripeCustomerId: customerId,
            status: subscription.status,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
          },
          create: {
            workspaceId,
            planTier: "starter",
            stripeCustomerId: customerId,
            stripeSubscriptionId: subscription.id,
            status: subscription.status,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
          },
        });
      }
    }

    return reply.send({ received: true });
  });
};

export default webhooksRoutes;

import type { MembershipRole } from "@prisma/client";
import fp from "fastify-plugin";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { env, isProduction } from "../config/env.js";
import { ensureMonthlyGrant } from "../services/billing.service.js";

function readBearerToken(authorizationHeader?: string) {
  if (!authorizationHeader) return null;
  const [scheme, token] = authorizationHeader.trim().split(/\s+/, 2);
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

function normalizeRole(input?: string): MembershipRole {
  if (input === "owner" || input === "admin" || input === "member") {
    return input;
  }
  return "owner";
}

function workspaceFromPayload(payload: JWTPayload, fallback?: string) {
  const withExtras = payload as JWTPayload & Record<string, unknown>;
  const fromOrg = withExtras.org_id;
  const fromWorkspace = withExtras.workspace_id;
  const candidate =
    (typeof fromWorkspace === "string" && fromWorkspace) ||
    (typeof fromOrg === "string" && fromOrg) ||
    fallback;
  return candidate ?? "demo-workspace";
}

export default fp(async (fastify) => {
  const jwks = env.CLERK_JWKS_URL
    ? createRemoteJWKSet(new URL(env.CLERK_JWKS_URL))
    : null;

  fastify.decorate("authenticate", async (request, reply) => {
    const token = readBearerToken(request.headers.authorization);
    const headerWorkspaceId = request.headers["x-workspace-id"];
    const workspaceId =
      typeof headerWorkspaceId === "string"
        ? headerWorkspaceId
        : "demo-workspace";
    const requestedRole = normalizeRole(
      typeof request.headers["x-workspace-role"] === "string"
        ? request.headers["x-workspace-role"]
        : undefined,
    );

    let clerkUserId =
      typeof request.headers["x-user-id"] === "string"
        ? request.headers["x-user-id"]
        : "demo-user";
    let email =
      typeof request.headers["x-user-email"] === "string"
        ? request.headers["x-user-email"]
        : undefined;
    let resolvedWorkspaceId = workspaceId;

    if (token && jwks) {
      try {
        const verified = await jwtVerify(token, jwks, {
          audience: env.CLERK_JWT_AUDIENCE || undefined,
        });
        clerkUserId = String(verified.payload.sub);
        const maybeEmail = verified.payload.email;
        if (typeof maybeEmail === "string") {
          email = maybeEmail;
        }
        resolvedWorkspaceId = workspaceFromPayload(
          verified.payload,
          workspaceId,
        );
      } catch {
        if (isProduction) {
          return reply.unauthorized("Invalid Clerk token.");
        }
      }
    } else if (isProduction) {
      return reply.unauthorized(
        "Authentication token is required in production.",
      );
    }

    const user = await fastify.prisma.user.upsert({
      where: { clerkUserId },
      update: {
        email,
      },
      create: {
        clerkUserId,
        email,
      },
    });

    const workspace = await fastify.prisma.workspace.upsert({
      where: { id: resolvedWorkspaceId },
      update: {},
      create: {
        id: resolvedWorkspaceId,
        name: "New Workspace",
        ownerUserId: user.id,
        plan: "starter",
        creditsBalance: env.TRIAL_CREDITS,
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
      },
    });

    await ensureMonthlyGrant({
      prisma: fastify.prisma,
      workspaceId: workspace.id,
      tier: workspace.plan,
    });

    const membership = await fastify.prisma.membership.upsert({
      where: {
        userId_workspaceId: {
          userId: user.id,
          workspaceId: resolvedWorkspaceId,
        },
      },
      update: {},
      create: {
        userId: user.id,
        workspaceId: resolvedWorkspaceId,
        role: requestedRole,
      },
    });

    request.auth = {
      userId: user.id,
      clerkUserId,
      email: user.email ?? undefined,
      workspaceId: resolvedWorkspaceId,
      role: membership.role,
    };
  });

  fastify.decorate("requireWorkspaceRole", (roles: MembershipRole[]) => {
    return async (request, reply) => {
      await fastify.authenticate(request, reply);
      if (!roles.includes(request.auth.role)) {
        return reply.forbidden("Insufficient workspace permissions.");
      }
    };
  });
});

/**
 * Plan Access — Subscription plan gating helpers
 * ================================================
 * Determines which Business OS features a client may use.
 *
 * Dashboard plans:  free (0) < starter (1) < business (2) < professional (3)
 * Hosting plans:    basic (1) < pro (2) < ecommerce (3) < ecommerce-pro (4)
 *
 * The two products are independent. A client may have a dashboard plan, a
 * hosting plan, both, or neither. Access checks accept either requirement and
 * grant the feature when EITHER product includes it.
 *
 * A client's "effective plan" is the stored plan ONLY while the matching
 * Paystack subscription is active. If the subscription is absent, cancelled or
 * expired, that product is treated as inactive.
 */

import { jsonResponse } from "./responses.js";

export const PLAN_TIERS = {
  free: 0,
  starter: 1,
  business: 2,
  professional: 3,
  // Kept for legacy stored values only — no longer sold or selectable.
  // Same tier as Business so existing Growth customers keep their features.
  growth: 2,
  enterprise: 4,
};

export const PLAN_NAMES = {
  free: "Free",
  starter: "Starter",
  business: "Business",
  professional: "Professional",
  growth: "Growth (legacy)",
  enterprise: "Enterprise (legacy)",
};

export const HOSTING_TIERS = {
  "hosting-basic": 1,
  "hosting-pro": 2,
  "hosting-ecommerce": 3,
  "hosting-ecommerce-pro": 4,
};

export const HOSTING_NAMES = {
  "hosting-basic": "Basic Hosting",
  "hosting-pro": "Pro Hosting",
  "hosting-ecommerce": "E-commerce Hosting",
  "hosting-ecommerce-pro": "E-commerce Pro Hosting",
};

/**
 * Hosting tiers that include the full dashboard feature set. E-commerce Pro is
 * sold with every My Business OS feature, so it is treated as a Professional
 * entitlement for feature access, seats and AI quotas — without changing the
 * client's stored dashboard plan or billing.
 */
export const HOSTING_EQUIVALENT_PLAN = {
  "hosting-ecommerce-pro": "professional",
};

// Includes the owner. Team access itself starts at Business.
export const SEAT_LIMITS = {
  free: 1,
  starter: 1,
  business: 10,
  professional: 25,
  growth: 1,
  enterprise: 50,
};

/**
 * Effective dashboard plan for a client row.
 * A plan is active when it's a paid tier (anything above "free") with an expiry
 * still in the future. We deliberately do NOT require a stored subscription code:
 * the verify fallback can activate a plan (webhook already ran) without a
 * retrievable Paystack code, and gating must treat that as an active subscription.
 * Otherwise the client is on the Free tier.
 */
export function getEffectivePlan(client) {
  if (!client) return "free";
  const expires = client.plan_expires_at ? new Date(client.plan_expires_at).getTime() : null;
  const active = client.plan !== "free" && expires !== null && expires > Date.now();
  return active ? client.plan || "free" : "free";
}

/** Effective hosting plan, or null when no active hosting subscription exists. */
export function getEffectiveHostingPlan(client) {
  if (!client || !client.hosting_plan) return null;
  const expires = client.hosting_expires_at
    ? new Date(client.hosting_expires_at).getTime()
    : null;
  const active = expires !== null && expires > Date.now();
  return active ? client.hosting_plan : null;
}

export function getPlanTier(plan) {
  return PLAN_TIERS[plan] ?? PLAN_TIERS.free;
}

/**
 * Effective plan for feature gating. E-commerce Pro hosting bundles every
 * dashboard feature, so it maps to Professional for access, seats and quotas
 * while the client's billing plan stays untouched.
 */
export function getEntitlementPlan(client) {
  const osPlan = getEffectivePlan(client);
  const hostingPlan = getEffectiveHostingPlan(client);
  const equivalent = hostingPlan ? HOSTING_EQUIVALENT_PLAN[hostingPlan] : null;
  return getPlanTier(equivalent) > getPlanTier(osPlan) ? equivalent : osPlan;
}

export function getHostingTier(plan) {
  return HOSTING_TIERS[plan] ?? 0;
}

export function canAccessPlan(client, minPlan) {
  return getPlanTier(getEntitlementPlan(client)) >= getPlanTier(minPlan);
}

export function canAccessHosting(client, minHostingPlan) {
  return getHostingTier(getEffectiveHostingPlan(client)) >= getHostingTier(minHostingPlan);
}

/**
 * True when the dashboard plan OR the hosting plan satisfies the requirement.
 * `hosting` is optional; `plan` may be omitted for hosting-only features.
 */
export function canAccess(client, requirement = {}) {
  const { plan, hosting } = requirement;
  if (plan && canAccessPlan(client, plan)) return true;
  if (hosting && canAccessHosting(client, hosting)) return true;
  return false;
}

/**
 * Build a 403 response explaining which plan is required.
 */
export function planAccessDenied(minPlan) {
  const name = HOSTING_NAMES[minPlan] || PLAN_NAMES[minPlan] || minPlan;
  return jsonResponse(
    {
      success: false,
      error: `This feature requires ${name}.`,
      required_plan: minPlan,
    },
    403
  );
}

/** 403 for a requirement that may be satisfied by either product. */
export function accessDenied(requirement = {}) {
  const names = [];
  if (requirement.plan) names.push(PLAN_NAMES[requirement.plan] || requirement.plan);
  if (requirement.hosting) names.push(HOSTING_NAMES[requirement.hosting] || requirement.hosting);
  const label = names.length ? names.join(" or ") : "a higher plan";
  return jsonResponse(
    {
      success: false,
      error: `This feature requires ${label}.`,
      required_plan: requirement.plan || null,
      required_hosting: requirement.hosting || null,
    },
    403
  );
}

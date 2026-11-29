import assert from "node:assert/strict";
import {
  PLAN_TIERS,
  HOSTING_TIERS,
  getPlanTier,
  getHostingTier,
  canAccess,
  getEffectiveHostingPlan,
  getEntitlementPlan,
  canAccessPlan,
  SEAT_LIMITS,
} from "./lib/planAccess.js";
import { FEATURE_MIN_PLAN, FEATURE_MIN_HOSTING } from "./config/constants.js";
import { PLAN_DAILY_LIMITS, dailyLimit } from "./handlers/image-studio.js";
import { handlePricing, handleHostingPricing, productFromPlanName } from "./handlers/paystack.js";

assert.equal(PLAN_TIERS.starter, 1, "starter is tier 1");
assert.equal(PLAN_TIERS.business, 2, "business is tier 2");
assert.equal(PLAN_TIERS.professional, 3, "professional is tier 3");
assert.equal(PLAN_TIERS.growth, 2, "legacy growth keeps the business tier");
assert.equal(FEATURE_MIN_PLAN.inventory_edits, "business", "inventory is Business+");
assert.equal(FEATURE_MIN_PLAN.order_shipping, "professional", "shipping status is Professional");
assert.equal(FEATURE_MIN_HOSTING.order_shipping, "hosting-ecommerce-pro", "shipping is E-commerce Pro hosting");
assert.ok(getPlanTier("professional") > getPlanTier("business"));
assert.ok(getPlanTier("business") > getPlanTier("starter"));
assert.equal(SEAT_LIMITS.business, 10, "Business includes 10 seats");
assert.equal(SEAT_LIMITS.professional, 25, "Professional includes 25 seats");
assert.equal(SEAT_LIMITS.growth, 1, "Legacy Growth has no extra team seats");
assert.equal(PLAN_DAILY_LIMITS.free, 10, "Free has 10 images/day");
assert.equal(PLAN_DAILY_LIMITS.professional, 250, "Professional has 250 images/day");
assert.equal(dailyLimit({}, "starter"), 25, "Starter quota is plan-aware");
assert.equal(dailyLimit({ IMAGE_STUDIO_DAILY_LIMIT: "7" }, "professional"), 7, "env override wins");

assert.equal(HOSTING_TIERS["hosting-basic"], 1);
assert.equal(HOSTING_TIERS["hosting-pro"], 2);
assert.equal(HOSTING_TIERS["hosting-ecommerce"], 3);
assert.equal(HOSTING_TIERS["hosting-ecommerce-pro"], 4);
assert.ok(getHostingTier("hosting-ecommerce-pro") > getHostingTier("hosting-ecommerce"));

const future = new Date(Date.now() + 86_400_000).toISOString();
const hostingOnly = {
  plan: "free",
  plan_expires_at: null,
  hosting_plan: "hosting-ecommerce",
  hosting_expires_at: future,
};
const hostingPro = {
  plan: "free",
  plan_expires_at: null,
  hosting_plan: "hosting-ecommerce-pro",
  hosting_expires_at: future,
};
const expiredHosting = {
  plan: "free",
  plan_expires_at: null,
  hosting_plan: "hosting-pro",
  hosting_expires_at: new Date(Date.now() - 1000).toISOString(),
};

assert.equal(getEffectiveHostingPlan(hostingOnly), "hosting-ecommerce");
assert.equal(getEffectiveHostingPlan(expiredHosting), null, "expired hosting is inactive");
assert.equal(canAccess(hostingOnly, { plan: "starter" }), false, "hosting never grants a dashboard plan");
assert.equal(canAccess(hostingOnly, { plan: "starter", hosting: "hosting-ecommerce" }), true);
assert.equal(canAccess(hostingOnly, { hosting: "hosting-pro" }), true);
assert.equal(canAccess(hostingOnly, { hosting: "hosting-ecommerce-pro" }), false);
assert.equal(canAccess(hostingPro, { hosting: "hosting-ecommerce-pro" }), true);
assert.equal(canAccess(hostingPro, { plan: "business", hosting: "hosting-ecommerce-pro" }), true);
assert.equal(canAccess(hostingPro, { plan: "business" }), true, "E-commerce Pro includes every dashboard feature");
assert.equal(canAccess(hostingPro, { plan: "professional" }), true);
assert.equal(canAccess(hostingOnly, { plan: "professional" }), false, "E-commerce does not include the full dashboard");
assert.equal(getEntitlementPlan(hostingPro), "professional");
assert.equal(SEAT_LIMITS[getEntitlementPlan(hostingPro)], 25, "E-commerce Pro gets Professional seats");
assert.equal(dailyLimit({}, getEntitlementPlan(hostingPro)), 250, "E-commerce Pro gets Professional AI quota");
assert.equal(canAccessPlan(hostingPro, "business"), true, "Business-level tools are included");

const osPlans = await (await handlePricing()).json();
const hostingPlans = await (await handleHostingPricing()).json();
const osPrice = Object.fromEntries(osPlans.data.map((p) => [p.id, p.monthlyPrice]));
const hostingPrice = Object.fromEntries(hostingPlans.data.map((p) => [p.id, p.monthlyPrice]));

assert.equal(osPlans.data.length, 4, "exactly four dashboard plans");
assert.deepEqual(osPrice, { free: 0, starter: 49, business: 249, professional: 549 });
assert.equal(hostingPlans.data.length, 4, "exactly four hosting plans");
assert.deepEqual(hostingPrice, {
  "hosting-basic": 99,
  "hosting-pro": 199,
  "hosting-ecommerce": 399,
  "hosting-ecommerce-pro": 799,
});
assert.ok(
  hostingPlans.data.every((p) => p.monthlyBillingText === "Billed monthly"),
  "hosting is billed monthly"
);

assert.equal(productFromPlanName("My Grafix E-commerce Pro Hosting (ZAR monthly)"), "hosting");
assert.equal(productFromPlanName("My Grafix E-commerce Hosting (ZAR monthly)"), "hosting");
assert.equal(productFromPlanName("My Grafix Basic Hosting (ZAR monthly)"), "hosting");
assert.equal(productFromPlanName("Business OS Business (ZAR monthly)"), "os");
assert.equal(productFromPlanName("Business OS Professional (ZAR monthly)"), "os");

console.log("pricing gate checks passed");

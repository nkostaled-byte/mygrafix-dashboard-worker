import assert from "node:assert/strict";
import { PLAN_TIERS, getPlanTier, SEAT_LIMITS } from "./lib/planAccess.js";
import { FEATURE_MIN_PLAN } from "./config/constants.js";
import { PLAN_DAILY_LIMITS, dailyLimit } from "./handlers/image-studio.js";

assert.equal(PLAN_TIERS.growth, 2, "growth sits between starter and business");
assert.equal(PLAN_TIERS.business, 3, "business tier moved up");
assert.equal(PLAN_TIERS.professional, 4, "professional tier moved up");
assert.equal(FEATURE_MIN_PLAN.inventory_edits, "business", "inventory is Business+");
assert.equal(FEATURE_MIN_PLAN.order_shipping, "professional", "shipping status is Professional");
assert.ok(getPlanTier("professional") > getPlanTier("business"));
assert.ok(getPlanTier("business") > getPlanTier("growth"));
assert.ok(getPlanTier("growth") > getPlanTier("starter"));
assert.equal(SEAT_LIMITS.business, 10, "Business includes 10 seats");
assert.equal(SEAT_LIMITS.professional, 25, "Professional includes 25 seats");
assert.equal(SEAT_LIMITS.growth, 1, "Growth has no extra team seats");
assert.equal(PLAN_DAILY_LIMITS.free, 10, "Free has 10 images/day");
assert.equal(PLAN_DAILY_LIMITS.professional, 250, "Professional has 250 images/day");
assert.equal(dailyLimit({}, "starter"), 25, "Starter quota is plan-aware");
assert.equal(dailyLimit({ IMAGE_STUDIO_DAILY_LIMIT: "7" }, "professional"), 7, "env override wins");

console.log("pricing gate checks passed");

import assert from "node:assert/strict";
import { buildOrderStatusEmail } from "./lib/email.js";

const client = {
  business_name: "Nonise Florist",
  website_url: "https://noniseflorist.com",
  phone: "+27 82 321 8905",
};
const order = { reference: "NF-2026-1234", total: 500 };
const customer = { name: "Test Customer", email: "test@example.com" };

for (const status of [
  "paid",
  "processing",
  "ready",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "refunded",
]) {
  const html = buildOrderStatusEmail(client, order, customer, status);
  assert.ok(html.includes("NF-2026-1234"), `${status} email has reference`);
  assert.ok(
    html.includes("/track-order?ref=NF-2026-1234"),
    `${status} email has tracking link`
  );
}

const fallback = buildOrderStatusEmail(client, order, customer, "unknown-status");
assert.ok(fallback.includes("Order update"), "unknown status uses generic copy");

console.log("order status email checks passed");

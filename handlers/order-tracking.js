/**
 * Public Order Tracking
 * =====================
 * GET /api/public/order?clientId=...&reference=...&email=...
 *
 * Returns a limited order summary only when the email matches the customer on
 * the order. This is the endpoint behind the storefront /track-order page.
 */

import { jsonResponse, rateLimitResponse } from "../lib/responses.js";
import { supabaseFetch } from "../lib/supabase.js";
import { loadClient } from "../services/clientService.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { IP_RATE_LIMIT } from "../config/constants.js";
import { generateRequestId } from "../lib/utils.js";

export async function handlePublicOrder(request, env) {
  const requestId = generateRequestId();
  const url = new URL(request.url);
  const clientId = (url.searchParams.get("clientId") || "").trim();
  const reference = (url.searchParams.get("reference") || "").trim();
  const email = (url.searchParams.get("email") || "").trim().toLowerCase();

  if (!clientId || !reference || !email) {
    return jsonResponse(
      { success: false, error: "clientId, reference and email are required." },
      400
    );
  }

  const ipAddress = request.headers.get("CF-Connecting-IP") || "unknown";
  const limit = await checkRateLimit(env, `track:ip:${ipAddress}`, IP_RATE_LIMIT);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);

  const client = await loadClient(env, clientId, { requestId });
  if (!client || !client.active) {
    return jsonResponse({ success: false, error: "Order not found." }, 404);
  }

  const orders = await supabaseFetch(
    env,
    `orders?client_id=eq.${encodeURIComponent(clientId)}&order_number=eq.${encodeURIComponent(
      reference
    )}&select=id,order_number,status,status_updated_at,total,items,fulfillment,created_at,customer_id,customer_name`,
    { requestId }
  );
  const order = orders && orders[0];
  if (!order) {
    return jsonResponse({ success: false, error: "Order not found." }, 404);
  }

  const customers = await supabaseFetch(
    env,
    `customers?id=eq.${encodeURIComponent(order.customer_id)}&client_id=eq.${encodeURIComponent(
      clientId
    )}&select=email,name`,
    { requestId }
  );
  const customer = customers && customers[0];
  if (!customer || !customer.email || customer.email.toLowerCase() !== email) {
    return jsonResponse({ success: false, error: "Order not found." }, 404);
  }

  return jsonResponse({
    success: true,
    order: {
      reference: order.order_number,
      status: order.status,
      statusUpdatedAt: order.status_updated_at,
      total: order.total,
      items: order.items,
      fulfillment: order.fulfillment,
      placedAt: order.created_at,
      customerName: customer.name || order.customer_name || "",
    },
  });
}

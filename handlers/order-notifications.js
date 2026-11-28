/**
 * External Store Order Notifications
 * ==================================
 * POST /api/order-notifications
 *
 * Called server-to-server by another store (Nonise Florist) after a payment
 * succeeds. Sends a confirmation to the customer and a new-order alert to the
 * client's owner. Requires the shared x-order-notify-secret header.
 */

import { jsonResponse } from "../lib/responses.js";
import { generateRequestId, parseJsonBody } from "../lib/utils.js";
import { EMAIL_REGEX } from "../config/constants.js";
import { supabaseFetch } from "../lib/supabase.js";
import { loadClient } from "../services/clientService.js";
import { findOrCreateCustomer } from "../services/customerService.js";
import { logEmail } from "../services/submissionService.js";
import {
  buildExternalOrderCustomerEmail,
  buildExternalOrderOwnerEmail,
  buildFromAddress,
  sendEmail,
} from "../lib/email.js";

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function clip(value, maxLength) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function parseItemLine(line) {
  const text = String(line ?? "").trim();
  const match = text.match(/^(\d+)\s*x\s+(.+)$/i);
  return match
    ? { name: match[2].trim(), quantity: Math.max(1, Number(match[1]) || 1), price: 0 }
    : { name: text, quantity: 1, price: 0 };
}

export async function handleOrderNotification(request, env) {
  const requestId = generateRequestId();
  const secret = String(env.ORDER_NOTIFY_SECRET || "");
  if (!secret) {
    console.error(`[${requestId}] ORDER_NOTIFY_SECRET is not configured.`);
    return jsonResponse(
      { success: false, error: "Notification channel is not configured." },
      500
    );
  }

  const provided = request.headers.get("x-order-notify-secret") || "";
  if (!timingSafeEqual(provided, secret)) {
    return jsonResponse({ success: false, error: "Unauthorized." }, 401);
  }

  const payload = await parseJsonBody(request);
  if (!payload) {
    return jsonResponse({ success: false, error: "Invalid or missing JSON body." }, 400);
  }

  const clientId = clip(payload.clientId, 80);
  const rawOrder = payload.order && typeof payload.order === "object" ? payload.order : null;
  const rawCustomer =
    rawOrder?.customer && typeof rawOrder.customer === "object" ? rawOrder.customer : {};

  const email = clip(rawCustomer.email, 200);
  const reference = clip(rawOrder?.reference, 120);
  const total = Number(rawOrder?.total);

  if (
    !clientId ||
    !rawOrder ||
    !reference ||
    !EMAIL_REGEX.test(email) ||
    !Number.isFinite(total) ||
    total < 0
  ) {
    return jsonResponse(
      {
        success: false,
        error: "clientId, order.reference, order.customer.email and order.total are required.",
      },
      400
    );
  }

  let client;
  try {
    client = await loadClient(env, clientId, { requestId });
  } catch (error) {
    console.error(`[${requestId}] Could not load client:`, error?.message || error);
    return jsonResponse({ success: false, error: "Could not load client." }, 500);
  }

  if (!client) return jsonResponse({ success: false, error: "Unknown client." }, 404);
  if (!client.active) {
    return jsonResponse({ success: false, error: "Client account is inactive." }, 403);
  }

  const order = {
    reference,
    total,
    paidAt: clip(rawOrder.paidAt, 80),
    items: Array.isArray(rawOrder.items)
      ? rawOrder.items.slice(0, 40).map((item) => clip(item, 200)).filter(Boolean)
      : [],
    fulfillment: clip(rawOrder.fulfillment, 200),
    schedule: clip(rawOrder.schedule, 200),
    recipient: clip(rawOrder.recipient, 500),
    cardMessage: clip(rawOrder.cardMessage, 500),
    notes: clip(rawOrder.notes, 1000),
    customer: {
      name: clip(rawCustomer.name, 120),
      email,
      phone: clip(rawCustomer.phone, 50),
    },
  };

  // Record the paid order so the dashboard can move it through the shipping
  // statuses and the customer can track it. PayFast retries must not duplicate.
  let dbOrder = null;
  try {
    const existing = await supabaseFetch(
      env,
      `orders?client_id=eq.${encodeURIComponent(clientId)}&order_number=eq.${encodeURIComponent(reference)}&select=id,status`,
      { requestId }
    );
    if (existing && existing.length) {
      return jsonResponse({ success: true, duplicate: true, orderId: existing[0].id });
    }

    const dbCustomer = await findOrCreateCustomer(env, clientId, order.customer, { requestId });
    const items = order.items.map(parseItemLine);
    const notes = [
      order.schedule && `Schedule: ${order.schedule}`,
      order.recipient && `Recipient: ${order.recipient}`,
      order.cardMessage && `Gift card: ${order.cardMessage}`,
      order.notes,
    ]
      .filter(Boolean)
      .join("\n");

    const [created] = await supabaseFetch(env, "orders", {
      method: "POST",
      body: JSON.stringify({
        client_id: clientId,
        customer_id: dbCustomer.id,
        customer_name: order.customer.name,
        order_number: reference,
        status: "paid",
        subtotal: total,
        tax: 0,
        total,
        payment_method: "online",
        items,
        items_count: items.reduce((sum, item) => sum + item.quantity, 0),
        fulfillment: order.fulfillment || null,
        notes: notes || null,
      }),
      requestId,
    });
    dbOrder = created;
  } catch (error) {
    // A storage failure must not stop the customer's confirmation email.
    console.error(`[${requestId}] Could not record paid order:`, error?.message || error);
  }

  const from = buildFromAddress(client);
  const replyTo = client.reply_email || undefined;
  const customerSubject = `Order confirmed - ${reference}`;
  const ownerSubject = `New paid order ${reference}`;

  const [customerResult, ownerResult] = await Promise.all([
    sendEmail(env, {
      to: order.customer.email,
      from,
      replyTo,
      subject: customerSubject,
      html: buildExternalOrderCustomerEmail(client, order),
    }).catch((error) => {
      console.error(`[${requestId}] Customer email failed:`, error?.message || error);
      return null;
    }),
    client.owner_email
      ? sendEmail(env, {
          to: client.owner_email,
          from,
          replyTo,
          subject: ownerSubject,
          html: buildExternalOrderOwnerEmail(client, order),
        }).catch((error) => {
          console.error(`[${requestId}] Owner email failed:`, error?.message || error);
          return null;
        })
      : Promise.resolve(null),
  ]);

  await Promise.all([
    logEmail(
      env,
      {
        clientId,
        relatedType: "order",
        relatedId: dbOrder?.id || null,
        recipient: order.customer.email,
        subject: customerSubject,
        resendId: customerResult?.id || null,
      },
      { requestId }
    ),
    client.owner_email
      ? logEmail(
          env,
          {
            clientId,
            relatedType: "order",
            relatedId: dbOrder?.id || null,
            recipient: client.owner_email,
            subject: ownerSubject,
            resendId: ownerResult?.id || null,
          },
          { requestId }
        )
      : Promise.resolve(),
  ]);

  const customerEmailed = Boolean(customerResult?.id);
  const ownerEmailed = Boolean(ownerResult?.id);
  const anySent = customerEmailed || ownerEmailed;

  return jsonResponse(
    { success: anySent, customerEmailed, ownerEmailed },
    anySent ? 200 : 502
  );
}

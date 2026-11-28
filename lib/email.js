/**
 * Email Content Builders + Resend Integration
 * ============================================
 * All email-related functionality: content generation and sending via Resend.
 */

import { FORM_COPY, DEFAULT_FORM_COPY } from "../config/constants.js";
import { escapeHtml, formatMoney } from "./utils.js";

// ==================================================
// EMAIL CONTENT BUILDERS
// ==================================================

export function getFormCopy(formName) {
  const key = String(formName || "").toLowerCase().trim();
  return FORM_COPY[key] || DEFAULT_FORM_COPY;
}

export function buildFromAddress(client) {
  const name = escapeHtml(client.business_name || "My Grafix Media");
  return `${name} <mail@mygrafixmedia.com>`;
}

function buildFieldsHtml(fields) {
  if (!fields || Object.keys(fields).length === 0) {
    return "";
  }

  const rows = Object.entries(fields)
    .map(
      ([key, value]) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:600;color:#333;">${escapeHtml(key)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;color:#555;">${escapeHtml(formatFieldValue(value))}</td>
        </tr>`
    )
    .join("");

  return `
    <table style="width:100%;border-collapse:collapse;margin-top:16px;">
      ${rows}
    </table>`;
}

function formatFieldValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function buildEmailShell(client, bodyHtml, footerHtml) {
  const businessName = escapeHtml(client.business_name || "");
  const primaryColor = escapeHtml(client.primary_color || "#111111");
  const secondaryColor = escapeHtml(client.secondary_color || "#f5f5f5");
  const logoUrl = client.logo_url ? escapeHtml(client.logo_url) : "";

  return `
  <div style="font-family:Arial, Helvetica, sans-serif;max-width:600px;margin:0 auto;background:${secondaryColor};padding:24px;">
    <div style="background:#ffffff;border-radius:8px;overflow:hidden;">
      <div style="background:${primaryColor};padding:20px;text-align:center;">
        ${logoUrl ? `<img src="${logoUrl}" alt="${businessName}" style="max-height:48px;margin-bottom:8px;">` : ""}
        <h1 style="color:#ffffff;font-size:20px;margin:0;">${businessName}</h1>
      </div>
      <div style="padding:24px;">
        ${bodyHtml}
      </div>
      <div style="padding:16px 24px;text-align:center;color:#999;font-size:11px;line-height:1.6;">
        ${footerHtml || "Powered by My Grafix Forms<br>Secure Forms Platform &mdash; Built by My Grafix Media"}
      </div>
    </div>
  </div>`;
}

export function buildCustomerEmail(client, formName, customer, fields, context) {
  const copy = getFormCopy(formName);

  const body = `
    <h2 style="margin-top:0;">${escapeHtml(copy.heading)}</h2>
    <p>Hi ${escapeHtml(customer.name)}, ${escapeHtml(copy.intro)}</p>
    ${buildFieldsHtml(fields)}
    <p style="margin-top:24px;color:#888;font-size:12px;">Reference: ${escapeHtml(context.submissionId)}</p>
  `;

  return buildEmailShell(client, body);
}

export function buildOwnerEmail(client, formName, customer, fields, context) {
  const metaFields = {
    "Submission ID": context.submissionId,
    "Submission Time": context.receivedAt,
    "Client ID": context.clientId,
    "Form Name": formName,
    ...(context.website ? { Website: context.website } : {}),
    "IP Address": context.ipAddress,
    Browser: context.userAgent,
  };

  const body = `
    <h2 style="margin-top:0;">New ${escapeHtml(formName)} submission</h2>
    <p><strong>Name:</strong> ${escapeHtml(customer.name)}</p>
    <p><strong>Email:</strong> ${escapeHtml(customer.email)}</p>
    ${buildFieldsHtml(fields)}
    <h3 style="margin-top:24px;">Submission Details</h3>
    ${buildFieldsHtml(metaFields)}
  `;

  return buildEmailShell(client, body);
}

function buildLineItemsHtml(lineItems) {
  const rows = lineItems
    .map(
      (li) => `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;color:#333;">${escapeHtml(li.product.name)} &times; ${li.qty}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;color:#555;text-align:right;">${formatMoney(li.lineTotal)}</td>
        </tr>`
    )
    .join("");

  return `<table style="width:100%;border-collapse:collapse;margin-top:16px;">${rows}</table>`;
}

export function buildOrderCustomerEmail(client, order, lineItems, customer) {
  const body = `
    <h2 style="margin-top:0;">Order Confirmed</h2>
    <p>Hi ${escapeHtml(customer.name)}, thanks for your order! Here's a summary:</p>
    ${buildLineItemsHtml(lineItems)}
    <p style="margin-top:16px;font-weight:600;">Total: ${formatMoney(order.total)}</p>
    <p style="margin-top:24px;color:#888;font-size:12px;">Order reference: ${escapeHtml(order.order_number)}</p>
  `;
  return buildEmailShell(client, body);
}

export function buildOrderOwnerEmail(client, order, lineItems, customer) {
  const body = `
    <h2 style="margin-top:0;">New order ${escapeHtml(order.order_number)}</h2>
    <p><strong>Customer:</strong> ${escapeHtml(customer.name)} (${escapeHtml(customer.email)})</p>
    ${buildLineItemsHtml(lineItems)}
    <p style="margin-top:16px;font-weight:600;">Total: ${formatMoney(order.total)}</p>
  `;
  return buildEmailShell(client, body);
}

// ==================================================
// EXTERNAL STORE ORDER NOTIFICATIONS
// (e.g. Nonise Florist paying through PayFast)
// ==================================================

function buildOrderItemsHtml(items) {
  const lines = (Array.isArray(items) ? items : [])
    .map((item) => String(item ?? "").trim())
    .filter(Boolean);
  if (!lines.length) return "";

  return `<ul style="margin:16px 0;padding-left:20px;color:#333;line-height:1.7;">
    ${lines.map((line) => `<li style="padding:3px 0;">${escapeHtml(line)}</li>`).join("")}
  </ul>`;
}

function buildOrderDetailsHtml(order) {
  const rows = [
    ["Fulfilment", order.fulfillment],
    ["Date / window", order.schedule],
    ["Recipient", order.recipient],
    ["Gift card", order.cardMessage],
    ["Notes", order.notes],
  ].filter(([, value]) => value);

  if (!rows.length) return "";

  return `<table style="width:100%;border-collapse:collapse;margin-top:16px;">
    ${rows
      .map(
        ([label, value]) => `<tr>
          <td style="padding:6px 12px 6px 0;vertical-align:top;font-weight:600;color:#333;white-space:nowrap;">${escapeHtml(label)}</td>
          <td style="padding:6px 0;color:#555;">${escapeHtml(value)}</td>
        </tr>`
      )
      .join("")}
  </table>`;
}

function orderFooter(client) {
  const name = escapeHtml(client.business_name || "");
  const website = client.website_url
    ? ` &middot; <a href="${escapeHtml(client.website_url)}" style="color:#999;">${escapeHtml(client.website_url)}</a>`
    : "";
  return `${name}${website}`;
}

export function buildExternalOrderCustomerEmail(client, order) {
  const customer = order.customer || {};
  const body = `
    <h2 style="margin-top:0;">Order confirmed</h2>
    <p>Hi ${escapeHtml(customer.name || "there")}, thank you for your order. Your payment has been received and we are preparing your flowers.</p>
    <p style="margin:12px 0;"><strong>Order reference:</strong> ${escapeHtml(order.reference)}</p>
    ${buildOrderItemsHtml(order.items)}
    <p style="margin-top:16px;font-weight:600;">Total paid: ${formatMoney(order.total)}</p>
    ${buildOrderDetailsHtml(order)}
    <p style="margin-top:24px;">If anything looks wrong, reply to this email${client.phone ? ` or WhatsApp ${escapeHtml(client.phone)}` : ""}.</p>
  `;
  return buildEmailShell(client, body, orderFooter(client));
}

const ORDER_STATUS_COPY = {
  pending: ["Order received", "We have your order and will confirm it shortly."],
  new: ["Order received", "We have your order and will confirm it shortly."],
  paid: ["Payment received", "Thank you. Your payment is confirmed and we are preparing your order."],
  processing: ["We are preparing your order", "Your flowers are being arranged by our studio team."],
  ready: ["Your order is ready", "Your order is ready for collection or dispatch."],
  out_for_delivery: ["Your order is on its way", "Your order has left the studio and is on its way to you."],
  delivered: ["Your order has been delivered", "We hope everything arrived beautifully. Thank you for choosing us."],
  completed: ["Your order is complete", "Thank you for shopping with us."],
  cancelled: ["Your order was cancelled", "Your order has been cancelled. If this was unexpected, please contact us."],
  refunded: ["Your order was refunded", "Your refund has been processed. Please allow a few business days for it to reflect."],
};

export function buildOrderStatusEmail(client, order, customer, status) {
  const [heading, copy] = ORDER_STATUS_COPY[status] || [
    "Order update",
    "Your order status has been updated.",
  ];
  const reference = order.reference || order.order_number || "";
  const website = (client.website_url || "").replace(/\/+$/, "");
  const trackUrl = website
    ? `${website}/track-order?ref=${encodeURIComponent(reference)}`
    : "";
  const body = `
    <h2 style="margin-top:0;">${escapeHtml(heading)}</h2>
    <p>Hi ${escapeHtml(customer.name || "there")}, ${escapeHtml(copy)}</p>
    <p style="margin:12px 0;"><strong>Order reference:</strong> ${escapeHtml(reference)}</p>
    ${order.total !== undefined ? `<p><strong>Order total:</strong> ${formatMoney(order.total)}</p>` : ""}
    ${
      trackUrl
        ? `<p style="margin:24px 0;"><a href="${escapeHtml(trackUrl)}" style="background:#2F1B2E;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;">Track your order</a></p>
           <p style="font-size:12px;color:#888;">You will need the email address used at checkout to view the status.</p>`
        : ""
    }
    <p style="margin-top:24px;">If anything looks wrong, reply to this email${client.phone ? ` or WhatsApp ${escapeHtml(client.phone)}` : ""}.</p>
  `;
  return buildEmailShell(client, body, orderFooter(client));
}

export function buildExternalOrderOwnerEmail(client, order) {
  const customer = order.customer || {};
  const body = `
    <h2 style="margin-top:0;">New paid order ${escapeHtml(order.reference)}</h2>
    <p><strong>Customer:</strong> ${escapeHtml(customer.name || "")} (${escapeHtml(customer.email || "")})</p>
    ${customer.phone ? `<p><strong>Phone:</strong> ${escapeHtml(customer.phone)}</p>` : ""}
    ${buildOrderItemsHtml(order.items)}
    <p style="margin-top:16px;font-weight:600;">Total paid: ${formatMoney(order.total)}</p>
    ${buildOrderDetailsHtml(order)}
    ${order.paidAt ? `<p style="margin-top:16px;color:#888;font-size:12px;">Paid at: ${escapeHtml(order.paidAt)}</p>` : ""}
  `;
  return buildEmailShell(client, body, orderFooter(client));
}

export function buildBookingCustomerEmail(client, booking, service, customer) {
  const body = `
    <h2 style="margin-top:0;">Booking Confirmed</h2>
    <p>Hi ${escapeHtml(customer.name)}, your booking is confirmed:</p>
    <p><strong>Service:</strong> ${escapeHtml(service.name)}</p>
    <p><strong>Time:</strong> ${escapeHtml(new Date(booking.start_time).toLocaleString())}</p>
  `;
  return buildEmailShell(client, body);
}

export function buildBookingOwnerEmail(client, booking, service, customer) {
  const body = `
    <h2 style="margin-top:0;">New booking: ${escapeHtml(service.name)}</h2>
    <p><strong>Customer:</strong> ${escapeHtml(customer.name)} (${escapeHtml(customer.email)})</p>
    <p><strong>Time:</strong> ${escapeHtml(new Date(booking.start_time).toLocaleString())}</p>
  `;
  return buildEmailShell(client, body);
}

export function buildInvoiceEmail(client, invoice) {
  const body = `
    <h2 style="margin-top:0;">Invoice ${escapeHtml(invoice.invoice_number)}</h2>
    <p>Hi ${escapeHtml(invoice.customer.name)}, please find your invoice attached as a PDF.</p>
    <p><strong>Amount due:</strong> ${formatMoney(invoice.total)}</p>
    ${invoice.due_at ? `<p><strong>Due date:</strong> ${escapeHtml(new Date(invoice.due_at).toLocaleDateString())}</p>` : ""}
    ${invoice.pdf_url ? `<p style="margin-top:16px;"><a href="${escapeHtml(invoice.pdf_url)}" style="color:#111;">View / download invoice</a></p>` : ""}
  `;
  return buildEmailShell(client, body);
}

// ==================================================
// RESEND EMAIL SENDER
// ==================================================

/**
 * Send an email via Resend API.
 * @param {object} env
 * @param {{ to: string, from: string, replyTo?: string, subject: string, html: string, attachments?: Array }} params
 * @returns {Promise<object>} Resend API response
 */
export async function sendEmail(env, { to, from, replyTo, subject, html, attachments }) {
  const body = {
    from,
    to,
    subject,
    html,
  };

  if (replyTo) {
    body.reply_to = replyTo;
  }

  if (attachments && attachments.length) {
    body.attachments = attachments;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Resend API error (${response.status}) sending to ${to}: ${errorText}`);
  }

  return response.json();
}


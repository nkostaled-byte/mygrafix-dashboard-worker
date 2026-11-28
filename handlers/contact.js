/**
 * Public Contact Form
 * ===================
 * POST /api/contact
 *
 * Sends a marketing-site enquiry to the My Grafix inbox. Rate limited by IP;
 * the sender's email is used as Reply-To.
 */

import { jsonResponse, rateLimitResponse } from "../lib/responses.js";
import { parseJsonBody, generateRequestId, escapeHtml } from "../lib/utils.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { EMAIL_REGEX, IP_RATE_LIMIT } from "../config/constants.js";
import { sendEmail } from "../lib/email.js";

const MAX = {
  name: 120,
  businessName: 200,
  email: 200,
  phone: 50,
  subject: 200,
  message: 5000,
};

function clip(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

export async function handleContact(request, env) {
  const requestId = generateRequestId();
  const ipAddress = request.headers.get("CF-Connecting-IP") || "unknown";

  const limit = await checkRateLimit(env, `contact:ip:${ipAddress}`, IP_RATE_LIMIT);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);

  const payload = await parseJsonBody(request);
  if (!payload) {
    return jsonResponse({ success: false, error: "Invalid or missing JSON body." }, 400);
  }

  const name = clip(payload.name, MAX.name);
  const businessName = clip(payload.businessName, MAX.businessName);
  const email = clip(payload.email, MAX.email).toLowerCase();
  const phone = clip(payload.phone, MAX.phone);
  const subject = clip(payload.subject, MAX.subject) || "General enquiry";
  const message = clip(payload.message, MAX.message);

  if (!name || !message || !EMAIL_REGEX.test(email)) {
    return jsonResponse(
      { success: false, error: "Name, a valid email address and a message are required." },
      400
    );
  }

  const to = env.CONTACT_EMAIL || "designmygrafix@gmail.com";
  const from = "My Business OS <mail@mygrafixmedia.com>";
  const html = `
    <h2 style="margin-top:0;">New website enquiry</h2>
    <p><strong>Name:</strong> ${escapeHtml(name)}</p>
    <p><strong>Business:</strong> ${escapeHtml(businessName || "—")}</p>
    <p><strong>Email:</strong> ${escapeHtml(email)}</p>
    <p><strong>Phone:</strong> ${escapeHtml(phone || "—")}</p>
    <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
    <hr style="border:none;border-top:1px solid #eee;margin:16px 0;" />
    <p style="white-space:pre-wrap;line-height:1.6;">${escapeHtml(message)}</p>
  `;

  try {
    await sendEmail(env, {
      to,
      from,
      replyTo: email,
      subject: `My Business OS enquiry: ${subject}`,
      html,
    });
  } catch (error) {
    console.error(`[${requestId}] Contact email failed:`, error?.message || error);
    return jsonResponse(
      { success: false, error: "Could not send your message right now. Please email us directly." },
      502
    );
  }

  return jsonResponse({ success: true });
}

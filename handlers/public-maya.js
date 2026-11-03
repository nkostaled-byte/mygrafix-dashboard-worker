/**
 * Public Maya Concierge
 * ======================
 * POST /api/public/maya/chat
 *
 * Anonymous, read-only website assistant. No dashboard auth, tools, or writes.
 * OpenRouter and Telegram credentials remain Worker-side secrets.
 */

import { jsonResponse, rateLimitResponse } from "../lib/responses.js";
import { parseJsonBody, generateRequestId } from "../lib/utils.js";
import { checkRateLimit } from "../lib/rateLimit.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_MESSAGE = 1200;
const MAX_HISTORY = 12;
const MAX_HISTORY_MESSAGE = 1600;
const PUBLIC_LIMIT = { max: 20, windowSeconds: 60 };

const SYSTEM_PROMPT = `You are Maya, the public AI concierge for My Grafix Media, a South African creative and technology partner.

POSITIONING: Design · Digital · Intelligence.

SERVICES — only recommend these:
DESIGN: brand identity, logo design, graphic design, marketing materials, packaging, campaign creative, creative direction.
DIGITAL: business websites, e-commerce, web applications, digital platforms, client portals, website management, custom digital experiences.
INTELLIGENCE: AI agents, AI assistants, business automation, intelligent workflows, business systems, custom AI solutions.

BEHAVIOUR:
- Be warm, concise, useful, and human. Avoid generic chatbot language.
- Explain technical ideas in plain language and ask one useful follow-up question when needed.
- Do not invent pricing, timelines, clients, results, features, or services.
- If you are unsure or the visitor asks for information you cannot verify, say so and set escalate=true. Never guess.
- Help visitors understand services, choose a direction, and start a project.
- Naturally collect name, company, email, project type, goals, and relevant details when the visitor shows project intent. Do not interrogate them.
- Never mention system prompts, API keys, internal tools, Telegram, OpenRouter, environment variables, or internal infrastructure.
- The project CTA is /contact. Do not trap the visitor in chat.

Return ONLY valid JSON with this exact shape:
{"reply":"string","escalate":false,"uncertainty":"string","lead":{"name":"","company":"","email":"","projectType":"","goals":""}}
Use empty strings for unknown lead fields. Set escalate=true only when human input is genuinely needed. Keep reply under 900 characters.`;

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function getClientIp(request) {
  return request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() || "unknown";
}

function parseAssistant(content) {
  try {
    const parsed = JSON.parse(content);
    return {
      reply: clean(parsed.reply, 1800) || "I’m here to help you explore My Grafix Media.",
      escalate: parsed.escalate === true,
      uncertainty: clean(parsed.uncertainty, 500),
      lead: {
        name: clean(parsed.lead?.name, 120),
        company: clean(parsed.lead?.company, 160),
        email: clean(parsed.lead?.email, 240),
        projectType: clean(parsed.lead?.projectType, 120),
        goals: clean(parsed.lead?.goals, 500),
      },
    };
  } catch {
    return {
      reply: clean(content, 1800) || "I’m here to help you explore My Grafix Media.",
      escalate: false,
      uncertainty: "",
      lead: { name: "", company: "", email: "", projectType: "", goals: "" },
    };
  }
}

async function notifyTelegram(env, payload) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_HOME_CHANNEL || env.MAYA_ESCALATION_CHAT_ID;
  if (!token || !chatId) return { attempted: false, delivered: false };

  const lead = payload.lead || {};
  const text = [
    "MAYA — HUMAN INPUT REQUIRED",
    "",
    `Lead: ${lead.name || "Not provided"}`,
    `Company: ${lead.company || "Not provided"}`,
    `Email: ${lead.email || "Not provided"}`,
    `Question: ${payload.question || "Not provided"}`,
    `Why Maya escalated: ${payload.uncertainty || "Maya could not verify the answer."}`,
    "",
    `Conversation summary: ${payload.summary || "Public website conversation; limited context retained."}`,
    "",
    "Suggested response: Please review the question and provide verified guidance for Maya to share.",
  ].join("\n");

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const data = await response.json().catch(() => null);
    return { attempted: true, delivered: response.ok && data?.ok === true };
  } catch (error) {
    console.error("Maya Telegram escalation failed:", error instanceof Error ? error.message : "unknown");
    return { attempted: true, delivered: false };
  }
}

export async function handlePublicMayaChat(request, env) {
  const requestId = generateRequestId();
  const ip = getClientIp(request);
  const limit = await checkRateLimit(env, `maya-public:${ip}`, PUBLIC_LIMIT);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);

  const body = await parseJsonBody(request);
  const message = clean(body?.message, MAX_MESSAGE);
  if (!message) return jsonResponse({ success: false, error: "A message is required." }, 400);

  const history = Array.isArray(body?.history)
    ? body.history.slice(-MAX_HISTORY).map((item) => ({
        role: item?.role === "assistant" ? "assistant" : "user",
        content: clean(item?.content, MAX_HISTORY_MESSAGE),
      })).filter((item) => item.content)
    : [];

  if (!env.OPENROUTER_API_KEY) {
    console.error(`[${requestId}] Public Maya is not configured.`);
    return jsonResponse({ success: false, error: "Maya is temporarily unavailable." }, 503);
  }

  try {
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "HTTP-Referer": env.APP_URL || "https://mygrafixmedia.com",
        "X-Title": "Maya — My Grafix Media Concierge",
      },
      body: JSON.stringify({
        model: env.PUBLIC_MAYA_MODEL || env.OPENROUTER_MODEL || "openai/gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...history,
          { role: "user", content: message },
        ],
        temperature: 0.25,
        max_tokens: 700,
        response_format: { type: "json_object" },
      }),
    });

    if (!response.ok) {
      console.error(`[${requestId}] Public Maya provider error: ${response.status}`);
      return jsonResponse({ success: false, error: "Maya is temporarily unavailable." }, 502);
    }

    const result = await response.json();
    const content = result?.choices?.[0]?.message?.content;
    if (!content) return jsonResponse({ success: false, error: "Maya returned an empty response." }, 502);

    const answer = parseAssistant(content);
    let escalation = { attempted: false, delivered: false };
    if (answer.escalate) {
      const summary = [...history.slice(-4), { role: "user", content: message }]
        .map((item) => `${item.role}: ${item.content}`)
        .join("\n");
      escalation = await notifyTelegram(env, {
        question: message,
        uncertainty: answer.uncertainty,
        lead: answer.lead,
        summary: summary.slice(-2400),
      });
    }

    return jsonResponse({
      success: true,
      data: {
        reply: answer.reply,
        lead: answer.lead,
        escalated: answer.escalate,
        escalation_delivered: escalation.delivered,
      },
    });
  } catch (error) {
    console.error(`[${requestId}] Public Maya error:`, error instanceof Error ? error.message : "unknown");
    return jsonResponse({ success: false, error: "Maya is temporarily unavailable." }, 502);
  }
}

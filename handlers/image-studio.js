/**
 * Image Studio Handler
 * =====================
 * AI image generation for every authenticated My Business OS user.
 *
 * Endpoints:
 *   GET  /api/image-studio/usage
 *   GET  /api/image-studio/history?limit=24
 *   POST /api/image-studio/generate
 *   GET  /api/image-studio/images/:id/file
 *   GET  /api/image-studio/images/:id/download
 *
 * Security model:
 *   - Every request is authenticated with a Supabase JWT (verified server-side).
 *   - The user id always comes from the verified token (claims.sub), never the body.
 *   - The daily quota is reserved atomically in Postgres (Africa/Johannesburg).
 *   - Generated images live in R2 and are only served through this Worker.
 *   - Image reads require either an authenticated owner request or a short-lived
 *     HMAC token scoped to that image and user.
 */

import { jsonResponse, rateLimitResponse } from "../lib/responses.js";
import { parseJsonBody } from "../lib/utils.js";
import { verifySupabaseJwt, resolveClientId } from "../lib/auth.js";
import { checkRateLimit } from "../lib/rateLimit.js";
import { supabaseFetch } from "../lib/supabase.js";
import { createImageAccessToken, verifyImageAccessToken } from "../lib/imageStudioToken.js";
import { CORS_HEADERS, IMAGE_STUDIO_RATE_LIMIT } from "../config/constants.js";
import { loadClient } from "../services/clientService.js";
import { getEntitlementPlan } from "../lib/planAccess.js";

const DEFAULT_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const DEFAULT_DAILY_LIMIT = 10;
export const PLAN_DAILY_LIMITS = {
  free: 10,
  starter: 25,
  growth: 50,
  business: 100,
  professional: 250,
  enterprise: 500,
};
const MAX_DAILY_LIMIT = 1000;
const MAX_PROMPT_LENGTH = 1200;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const PROVIDER_TIMEOUT_MS = 90_000;
const HISTORY_DEFAULT = 24;
const HISTORY_MAX = 50;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STYLE_KEYS = [
  "photorealistic",
  "cinematic",
  "minimalist",
  "3d-render",
  "illustration",
  "editorial",
  "product-photography",
  "luxury",
  "abstract",
  "custom",
];

const STYLE_PROMPTS = {
  photorealistic:
    "Photorealistic photography with natural lighting, accurate textures, lifelike depth of field, and true-to-life colours.",
  cinematic:
    "Cinematic film still with dramatic lighting, atmospheric depth, rich colour grading, and a wide-screen mood.",
  minimalist:
    "Minimalist composition with generous negative space, clean geometry, a restrained palette, and simple elegant forms.",
  "3d-render":
    "High-end 3D render with physically based materials, soft studio lighting, subtle reflections, and crisp product-grade detail.",
  illustration:
    "Refined digital illustration with confident linework, harmonious colours, and a distinctly artistic finish.",
  editorial:
    "Editorial campaign photography with art-directed styling, sophisticated lighting, and magazine-quality composition.",
  "product-photography":
    "Professional product photography with seamless studio lighting, precise highlights, a clean background, and commercial sharpness.",
  luxury:
    "Luxury visual language with premium materials, refined lighting, deep contrast, and understated opulence.",
  abstract:
    "Abstract artistic composition with expressive shapes, layered colour fields, and a contemporary gallery sensibility.",
  custom: "",
};

const ASPECT_DIMENSIONS = {
  "1:1": { width: 1024, height: 1024 },
  "4:5": { width: 896, height: 1120 },
  "3:4": { width: 864, height: 1152 },
  "9:16": { width: 640, height: 1152 },
  "16:9": { width: 1152, height: 640 },
};

function error(message, status = 400) {
  return jsonResponse({ success: false, error: message }, status);
}

export function dailyLimit(env, plan = "free") {
  // An explicit env override still wins for support/ops.
  const override = Number(env.IMAGE_STUDIO_DAILY_LIMIT);
  const configured =
    Number.isFinite(override) && override > 0
      ? override
      : PLAN_DAILY_LIMITS[plan] ?? DEFAULT_DAILY_LIMIT;
  return Math.min(MAX_DAILY_LIMIT, Math.max(1, Math.floor(configured)));
}

function modelName(env) {
  return env.IMAGE_STUDIO_MODEL || DEFAULT_MODEL;
}

async function authenticate(request, env) {
  const claims = await verifySupabaseJwt(request, env);
  if (!claims) return { error: error("Unauthorized.", 401) };

  const clientId = await resolveClientId(env, claims.sub);
  if (!clientId) {
    return { error: error("Complete your business setup before using Image Studio.", 403) };
  }

  let plan = "free";
  try {
    plan = getEntitlementPlan(await loadClient(env, clientId));
  } catch {
    // Fall back to the Free quota rather than blocking Image Studio entirely.
  }
  return { userId: claims.sub, clientId, plan };
}

function serializeUsage(result) {
  if (!result) return null;
  return {
    limit: Number(result.limit ?? DEFAULT_DAILY_LIMIT),
    used: Number(result.used ?? 0),
    remaining: Number(result.remaining ?? 0),
    usageDate: result.usage_date || result.usageDate || null,
    resetAt: result.reset_at || result.resetAt || null,
  };
}

function serializeGeneration(row, urls) {
  return {
    id: row.id,
    prompt: row.prompt,
    style: row.style,
    aspectRatio: row.aspect_ratio || row.aspectRatio,
    createdAt: row.created_at || row.createdAt,
    fileUrl: urls.fileUrl,
    downloadUrl: urls.downloadUrl,
  };
}

async function buildImageUrls(request, env, userId, imageId) {
  const origin = new URL(request.url).origin;
  const [inlineToken, downloadToken] = await Promise.all([
    createImageAccessToken(env, { imageId, userId }),
    createImageAccessToken(env, { imageId, userId, download: true }),
  ]);
  return {
    fileUrl: `${origin}/api/image-studio/images/${imageId}/file?token=${encodeURIComponent(inlineToken)}`,
    downloadUrl: `${origin}/api/image-studio/images/${imageId}/download?token=${encodeURIComponent(downloadToken)}`,
  };
}

async function getUsage(env, userId, limit) {
  const result = await supabaseFetch(env, "get_image_generation_usage", {
    method: "POST",
    isRpc: true,
    body: JSON.stringify({
      p_auth_user_id: userId,
      p_limit: limit,
    }),
  });
  return serializeUsage(result);
}

async function reserveQuota(env, { userId, clientId, prompt, style, aspectRatio, requestId, limit }) {
  const body = JSON.stringify({
    p_auth_user_id: userId,
    p_client_id: clientId,
    p_prompt: prompt,
    p_style: style,
    p_aspect_ratio: aspectRatio,
    p_request_id: requestId,
    p_limit: limit,
  });

  try {
    return await supabaseFetch(env, "reserve_image_generation", {
      method: "POST",
      isRpc: true,
      body,
    });
  } catch (err) {
    // A concurrent duplicate request can lose the unique-constraint race.
    // Retry once: the function then returns the existing generation.
    const message = String(err?.message || "");
    if (message.includes("duplicate key") || message.includes("23505") || err?.statusCode === 409) {
      return await supabaseFetch(env, "reserve_image_generation", {
        method: "POST",
        isRpc: true,
        body,
      });
    }
    throw err;
  }
}

async function markCompleted(env, payload) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await supabaseFetch(env, "complete_image_generation", {
        method: "POST",
        isRpc: true,
        body: JSON.stringify(payload),
      });
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function markFailed(env, { generationId, userId, message }) {
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await supabaseFetch(env, "fail_image_generation", {
          method: "POST",
          isRpc: true,
          body: JSON.stringify({
            p_generation_id: generationId,
            p_auth_user_id: userId,
            p_error: String(message || "Generation failed.").slice(0, 500),
          }),
        });
        return;
      } catch (err) {
        if (attempt === 1) throw err;
      }
    }
  } catch (err) {
    console.error("Image Studio: failed to refund quota:", err?.message || "unknown error");
  }
}

function buildPrompt(prompt, style) {
  const styleLine = STYLE_PROMPTS[style] || "";
  const parts = [
    prompt.trim(),
    styleLine,
    "Compose a polished, professional image suitable for business marketing.",
    "Do not include text, watermarks, logos, UI elements, or readable labels unless explicitly requested.",
  ].filter(Boolean);
  return parts.join(" ");
}

function bufferFromBase64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 === 1) return null;
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function normalizeGeneratedImage(result) {
  if (result && typeof result.image === "string") {
    const bytes = bufferFromBase64(result.image);
    return bytes ? bytes.buffer : null;
  }
  if (result instanceof ReadableStream) {
    return await new Response(result).arrayBuffer();
  }
  if (result instanceof ArrayBuffer) return result;
  if (ArrayBuffer.isView(result)) {
    return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
  }
  return null;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Image provider timed out.")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runImageModel(env, { prompt, aspectRatio }) {
  const dimensions = ASPECT_DIMENSIONS[aspectRatio] || ASPECT_DIMENSIONS["1:1"];
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(dimensions.width));
  form.append("height", String(dimensions.height));

  const formResponse = new Response(form);
  const result = await withTimeout(
    env.AI.run(modelName(env), {
      multipart: {
        body: formResponse.body,
        contentType: formResponse.headers.get("content-type"),
      },
    }),
    PROVIDER_TIMEOUT_MS
  );

  return await normalizeGeneratedImage(result);
}

// ==================================================
// ENDPOINTS
// ==================================================

export async function handleImageStudioUsage(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  try {
    const usage = await getUsage(env, auth.userId, dailyLimit(env, auth.plan));
    return jsonResponse({ success: true, data: usage }, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    console.error("Image Studio usage failed:", err?.message || "unknown error");
    return error("Usage information is unavailable right now. Please try again.", 503);
  }
}

export async function handleImageStudioHistory(request, env, url) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  const requested = Number(url.searchParams.get("limit") || HISTORY_DEFAULT);
  const limit = Number.isFinite(requested)
    ? Math.min(HISTORY_MAX, Math.max(1, Math.floor(requested)))
    : HISTORY_DEFAULT;

  try {
    const rows = await supabaseFetch(
      env,
      `image_generations?auth_user_id=eq.${encodeURIComponent(auth.userId)}&status=eq.completed&select=id,prompt,style,aspect_ratio,created_at&order=created_at.desc&limit=${limit}`
    );

    const items = await Promise.all(
      (rows || []).map(async (row) => {
        const urls = await buildImageUrls(request, env, auth.userId, row.id);
        return serializeGeneration(row, urls);
      })
    );

    return jsonResponse({ success: true, data: { items } }, 200, { "Cache-Control": "no-store" });
  } catch (err) {
    console.error("Image Studio history failed:", err?.message || "unknown error");
    return error("Your generation history is unavailable right now. Please try again.", 503);
  }
}

export async function handleImageStudioGenerate(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  if (!env.AI) return error("Image generation is not configured. Please contact support.", 503);
  if (!env.R2_BUCKET) return error("Image storage is not configured. Please contact support.", 503);

  const limit = dailyLimit(env, auth.plan);

  const body = await parseJsonBody(request);
  if (!body) return error("Invalid or missing JSON body.");

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 3) return error("Please describe the image you want to create.");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return error(`Your prompt must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  }

  const style = typeof body.style === "string" ? body.style.trim().toLowerCase() : "";
  if (!STYLE_KEYS.includes(style)) return error("Please choose a valid image style.");

  const aspectRatio = typeof body.aspectRatio === "string" ? body.aspectRatio.trim() : "";
  if (!ASPECT_DIMENSIONS[aspectRatio]) return error("Please choose a valid aspect ratio.");

  const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
  if (!UUID_REGEX.test(requestId)) return error("A valid request id is required.");

  const rate = await checkRateLimit(env, `image-studio-generate:${auth.userId}`, IMAGE_STUDIO_RATE_LIMIT);
  if (!rate.allowed) return rateLimitResponse(rate.retryAfter);

  let reservation;
  try {
    reservation = await reserveQuota(env, {
      userId: auth.userId,
      clientId: auth.clientId,
      prompt,
      style,
      aspectRatio,
      requestId,
      limit,
    });
  } catch (err) {
    console.error("Image Studio quota reservation failed:", err?.message || "unknown error");
    return error("Image Studio is unavailable right now. Please try again.", 503);
  }

  if (!reservation) return error("Image Studio is unavailable right now. Please try again.", 503);

  if (reservation.status === "limit_reached") {
    return jsonResponse(
      {
        success: false,
        error: `You've used all ${limit} image generations for today. Your daily allowance resets at midnight.`,
        data: serializeUsage(reservation),
      },
      429
    );
  }

  if (reservation.status === "duplicate") {
    if (reservation.generation_status === "completed") {
      try {
        const rows = await supabaseFetch(
          env,
          `image_generations?id=eq.${encodeURIComponent(reservation.generation_id)}&auth_user_id=eq.${encodeURIComponent(auth.userId)}&select=id,prompt,style,aspect_ratio,created_at`
        );
        const row = rows?.[0];
        if (row) {
          const urls = await buildImageUrls(request, env, auth.userId, row.id);
          const usage = await getUsage(env, auth.userId, limit);
          return jsonResponse({ success: true, data: { generation: serializeGeneration(row, urls), usage } });
        }
      } catch (err) {
        console.error("Image Studio duplicate lookup failed:", err?.message || "unknown error");
      }
      return error("This image has already been generated. Refresh your history to view it.", 409);
    }

    if (reservation.generation_status === "pending") {
      return error("This image is already being generated. Please wait a moment.", 409);
    }

    return error("This generation attempt did not complete. Please try again.", 409);
  }

  const generationId = reservation.generation_id;
  const usage = serializeUsage(reservation);
  let storageKey = null;
  let uploaded = false;

  try {
    const imageBuffer = await runImageModel(env, {
      prompt: buildPrompt(prompt, style),
      aspectRatio,
    });
    if (!(imageBuffer instanceof ArrayBuffer) || imageBuffer.byteLength === 0) {
      throw new Error("The image provider returned an empty image.");
    }
    if (imageBuffer.byteLength > MAX_IMAGE_BYTES) {
      throw new Error("The generated image exceeded the maximum file size.");
    }

    storageKey = `clients/${auth.clientId}/image-studio/${auth.userId}/${generationId}.png`;
    await env.R2_BUCKET.put(storageKey, imageBuffer, {
      httpMetadata: {
        contentType: "image/png",
        cacheControl: "private, max-age=0, no-store",
      },
    });
    uploaded = true;

    const completed = await markCompleted(env, {
      p_generation_id: generationId,
      p_auth_user_id: auth.userId,
      p_storage_key: storageKey,
      p_content_type: "image/png",
      p_file_size: imageBuffer.byteLength,
      p_model: modelName(env),
    });

    if (!completed?.success) {
      await env.R2_BUCKET.delete(storageKey).catch(() => {});
      uploaded = false;
      await markFailed(env, {
        generationId,
        userId: auth.userId,
        message: "Could not save generation metadata.",
      });
      return error("The image could not be saved. Please try again.", 502);
    }
  } catch (err) {
    console.error("Image Studio generation failed:", err?.message || "unknown error");
    if (uploaded && storageKey) {
      await env.R2_BUCKET.delete(storageKey).catch(() => {});
    }
    await markFailed(env, {
      generationId,
      userId: auth.userId,
      message: err?.message || "Generation failed.",
    });
    return error("The image could not be generated right now. Please try again.", 502);
  }

  try {
    const urls = await buildImageUrls(request, env, auth.userId, generationId);
    return jsonResponse({
      success: true,
      data: {
        generation: serializeGeneration(
          { id: generationId, prompt, style, aspect_ratio: aspectRatio, created_at: new Date().toISOString() },
          urls
        ),
        usage,
      },
    });
  } catch (err) {
    console.error("Image Studio signing failed:", err?.message || "unknown error");
    return error("The image was generated but could not be prepared for preview. Refresh your history to view it.", 500);
  }
}

export async function handleImageStudioImage(request, env, url, imageId, download) {
  if (!env.R2_BUCKET) return error("Image storage is not configured.", 503);

  let userId = null;
  const token = url.searchParams.get("token");

  if (token) {
    const payload = await verifyImageAccessToken(env, token, { imageId, download });
    if (payload) userId = payload.userId;
  }

  if (!userId) {
    const claims = await verifySupabaseJwt(request, env);
    if (!claims) {
      return error(token ? "This image link has expired. Please refresh the page." : "Unauthorized.", 401);
    }
    userId = claims.sub;
  }

  let row;
  try {
    const rows = await supabaseFetch(
      env,
      `image_generations?id=eq.${encodeURIComponent(imageId)}&select=id,auth_user_id,storage_key,content_type,status`
    );
    row = rows?.[0];
  } catch (err) {
    console.error("Image Studio image lookup failed:", err?.message || "unknown error");
    return error("The image could not be loaded right now.", 503);
  }

  if (!row || row.auth_user_id !== userId) {
    return error("Image not found.", 404);
  }
  if (row.status !== "completed" || !row.storage_key) {
    return error("Image not found.", 404);
  }
  if (!row.storage_key.startsWith("clients/") || !row.storage_key.includes(`/image-studio/${userId}/`)) {
    return error("Image not found.", 404);
  }

  let object;
  try {
    object = await env.R2_BUCKET.get(row.storage_key);
  } catch (err) {
    console.error("Image Studio R2 read failed:", err?.message || "unknown error");
    return error("The image could not be loaded right now.", 503);
  }
  if (!object) return error("Image not found.", 404);

  const filename = `my-business-os-image-${String(imageId).slice(0, 8)}.png`;
  const headers = {
    ...CORS_HEADERS,
    "Content-Type": object.httpMetadata?.contentType || row.content_type || "image/png",
    "Content-Length": String(object.size),
    "Cache-Control": "private, max-age=0, no-store",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
    "X-Content-Type-Options": "nosniff",
  };

  return new Response(object.body, { status: 200, headers });
}

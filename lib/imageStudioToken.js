/**
 * Image Studio access tokens
 * ==========================
 * Short-lived HMAC-signed tokens that authorise reading one generated image
 * for one user. Used for <img> previews and downloads, where the browser
 * cannot attach an Authorization header.
 *
 * Token payload: { i: imageId, u: userId, e: expiryEpochSeconds, d: 0|1 }
 * The token is scoped to the image, owner and purpose, so it cannot be
 * replayed against a different image or a different user.
 */

const encoder = new TextEncoder();
const DEFAULT_TTL_SECONDS = 60 * 60; // 1 hour

function base64UrlEncode(bytes) {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToStd(value) {
  const std = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (std.length % 4)) % 4;
  return std + "=".repeat(padLength);
}

function base64UrlDecode(value) {
  const binary = atob(base64UrlToStd(value));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Resolve the signing secret. A dedicated secret is recommended; we fall
 * back to existing server-only secrets so the feature works without extra
 * deployment steps on this project.
 */
function getSigningSecret(env) {
  return env.IMAGE_STUDIO_SIGNING_KEY || env.SUPABASE_JWT_SECRET || env.SUPABASE_SERVICE_ROLE_KEY || "";
}

async function sign(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(payload));
}

async function constantTimeEqual(a, b) {
  try {
    return crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b));
  } catch {
    const aBytes = encoder.encode(a);
    const bBytes = encoder.encode(b);
    if (aBytes.length !== bBytes.length) return false;
    let diff = 0;
    for (let i = 0; i < aBytes.length; i++) diff |= aBytes[i] ^ bBytes[i];
    return diff === 0;
  }
}

/**
 * Create a signed token for one image.
 *
 * @param {object} env
 * @param {{ imageId: string, userId: string, ttlSeconds?: number, download?: boolean }} params
 * @returns {Promise<string>}
 */
export async function createImageAccessToken(env, { imageId, userId, ttlSeconds = DEFAULT_TTL_SECONDS, download = false }) {
  const secret = getSigningSecret(env);
  if (!secret) throw new Error("Image Studio signing key is not configured.");

  const expiry = Math.floor(Date.now() / 1000) + Math.max(60, Number(ttlSeconds) || DEFAULT_TTL_SECONDS);
  const payloadJson = JSON.stringify({ i: imageId, u: userId, e: expiry, d: download ? 1 : 0 });
  const payload = base64UrlEncode(encoder.encode(payloadJson));
  const signature = base64UrlEncode(await sign(secret, payload));
  return `${payload}.${signature}`;
}

/**
 * Verify a signed token and return its payload, or null.
 *
 * @param {object} env
 * @param {string} token
 * @param {{ imageId: string, download: boolean }} expected
 * @returns {Promise<{ userId: string, expiresAt: number }|null>}
 */
export async function verifyImageAccessToken(env, token, { imageId, download }) {
  const secret = getSigningSecret(env);
  if (!secret || typeof token !== "string") return null;

  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;

  const payload = token.slice(0, separator);
  const presentedSignature = token.slice(separator + 1);
  if (!payload || !presentedSignature) return null;

  const expectedSignature = base64UrlEncode(await sign(secret, payload));
  if (!(await constantTimeEqual(expectedSignature, presentedSignature))) return null;

  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
  } catch {
    return null;
  }

  if (!data || data.i !== imageId) return null;
  if (Boolean(data.d) !== Boolean(download)) return null;
  if (!data.u || typeof data.u !== "string") return null;
  if (!data.e || Number(data.e) < Math.floor(Date.now() / 1000)) return null;

  return { userId: data.u, expiresAt: Number(data.e) };
}

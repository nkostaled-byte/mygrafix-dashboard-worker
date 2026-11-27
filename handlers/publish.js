/**
 * Site Publish Handler
 * ====================
 * POST /api/publish — start one site build for the authenticated client.
 * GET  /api/publish — report whether the dashboard should show the control.
 *
 * Dashboard saves only write to Supabase, so this is the single place a build
 * is started. Batch-friendly by design: one call covers every pending edit.
 */

import { jsonResponse } from "../lib/responses.js";
import { verifySupabaseJwt, resolveUserRole } from "../lib/auth.js";
import { supabaseFetch } from "../lib/supabase.js";
import { generateRequestId } from "../lib/utils.js";

// A second click, or ten saves in a row, should not queue ten builds.
const DEBOUNCE_MS = 2 * 60 * 1000;
const HOOK_TIMEOUT_MS = 10_000;

async function authenticate(request, env) {
  const claims = await verifySupabaseJwt(request, env);
  if (!claims) return { error: jsonResponse({ success: false, error: "Unauthorized." }, 401) };

  const resolved = await resolveUserRole(env, claims.sub);
  if (!resolved) {
    return {
      error: jsonResponse(
        { success: false, error: "No client account linked to this login." },
        403
      ),
    };
  }

  // Publishing changes the public site, so it follows the settings permission
  // boundary rather than the staff-operational one.
  if (resolved.role === "staff") {
    return { error: jsonResponse({ success: false, error: "Insufficient permissions." }, 403) };
  }

  return { clientId: resolved.clientId };
}

async function loadClientSite(env, clientId, requestId) {
  try {
    const rows = await supabaseFetch(
      env,
      `client_sites?client_id=eq.${encodeURIComponent(clientId)}&select=*`,
      { requestId }
    );
    return (rows && rows[0]) || null;
  } catch (err) {
    // Table not migrated yet: behave like "no site configured" instead of 500.
    console.error(`[${requestId}] client_sites unavailable:`, err.message);
    return null;
  }
}

async function loadWebsiteUrl(env, clientId, requestId) {
  const rows = await supabaseFetch(
    env,
    `clients?client_id=eq.${encodeURIComponent(clientId)}&select=website_url`,
    { requestId }
  );
  return (rows && rows[0] && rows[0].website_url) || "";
}

/**
 * GET /api/publish
 *
 * `hasWebsite` is the gate: inventory-only accounts have no website_url and
 * never see a publish control, so they never build anything.
 */
export async function handleGetPublishStatus(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  const requestId = generateRequestId();
  const [site, websiteUrl] = await Promise.all([
    loadClientSite(env, auth.clientId, requestId),
    loadWebsiteUrl(env, auth.clientId, requestId),
  ]);

  return jsonResponse({
    success: true,
    data: {
      hasWebsite: Boolean(websiteUrl),
      siteUrl: websiteUrl,
      configured: Boolean(site && site.deploy_hook_url),
      lastPublishedAt: (site && site.last_published_at) || null,
      hasUnpublishedChanges: Boolean(site && site.has_unpublished_changes),
    },
  });
}

/**
 * POST /api/publish
 */
export async function handlePublishSite(request, env) {
  const auth = await authenticate(request, env);
  if (auth.error) return auth.error;

  const requestId = generateRequestId();
  const site = await loadClientSite(env, auth.clientId, requestId);

  if (!site || !site.deploy_hook_url) {
    return jsonResponse(
      { success: false, error: "No website deploy hook is configured for this account." },
      400
    );
  }

  const lastPublished = site.last_published_at ? Date.parse(site.last_published_at) : 0;
  if (lastPublished && Date.now() - lastPublished < DEBOUNCE_MS) {
    return jsonResponse({
      success: true,
      data: {
        skipped: true,
        reason: "debounced",
        lastPublishedAt: site.last_published_at,
      },
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HOOK_TIMEOUT_MS);
  let hookResponse;
  try {
    hookResponse = await fetch(site.deploy_hook_url, {
      method: "POST",
      signal: controller.signal,
    });
  } catch (err) {
    console.error(`[${requestId}] Deploy hook failed:`, err.message);
    return jsonResponse({ success: false, error: "Could not reach the build service." }, 502);
  } finally {
    clearTimeout(timer);
  }

  if (!hookResponse.ok) {
    console.error(`[${requestId}] Deploy hook returned ${hookResponse.status}`);
    return jsonResponse(
      { success: false, error: `Build service returned ${hookResponse.status}.` },
      502
    );
  }

  const publishedAt = new Date().toISOString();
  await supabaseFetch(
    env,
    `client_sites?client_id=eq.${encodeURIComponent(auth.clientId)}`,
    {
      method: "PATCH",
      prefer: "return=minimal",
      body: JSON.stringify({
        last_published_at: publishedAt,
        has_unpublished_changes: false,
      }),
      requestId,
    }
  );

  return jsonResponse({ success: true, data: { publishedAt, skipped: false } });
}

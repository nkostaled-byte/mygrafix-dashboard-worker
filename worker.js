/**
 * My Grafix Worker — Entry Point (Router)
 * =========================================
 *
 * This file is the single entry point for the Cloudflare Worker.
 * It routes requests to the appropriate handler modules.
 *
 * Architecture:
 *   worker.js          → Router (this file)
 *   config/            → Constants
 *   lib/               → Shared utilities (supabase, auth, responses, etc.)
 *   services/          → Data access layer
 *   handlers/          → Request handlers
 *
 * All Supabase communication goes through ONE helper: lib/supabase.js
 * The only exception is GET /api/debug/supabase which uses raw fetch().
 */

import { handleOptions, jsonResponse } from "./lib/responses.js";
import { generateRequestId } from "./lib/utils.js";
import { handleSubmission } from "./handlers/forms.js";
import { handlePublicSite, handlePublicAvailability } from "./handlers/public.js";
import { handlePublicOrder } from "./handlers/order-tracking.js";
import { handleContact } from "./handlers/contact.js";
import { handleDashboardRoute } from "./handlers/dashboard.js";
import { handleClaimAccount, handleRelinkAccount, handleClaimStatus, handleGetClientSettings, handleUpdateClientSettings } from "./handlers/claim.js";
import { handleSearch } from "./handlers/search.js";
import { handleUpload } from "./handlers/upload.js";
import { handlePublishSite, handleGetPublishStatus } from "./handlers/publish.js";
import { handleCreateOrder } from "./handlers/orders.js";
import { handleOrderNotification } from "./handlers/order-notifications.js";
import { handleCreateBooking } from "./handlers/bookings.js";
import {
  handlePaystackCheckout,
  handlePaystackVerify,
  handlePaystackStatus,
  handlePaystackCancel,
  handlePaystackWebhook,
  handlePricing,
  handleHostingPricing,
} from "./handlers/paystack.js";
import { handleCreateInvoice, handleSendInvoice, handleDownloadInvoicePdf } from "./handlers/invoices.js";
import { handleExport } from "./handlers/export.js";
import { handleLeadsRoute } from "./handlers/leads.js";
import { handleHealth, handleDebugSupabase } from "./handlers/debug.js";
import { handleAiChat } from "./handlers/ai.js";
import { handleAiConfirm } from "./handlers/ai-confirm.js";
import { handleGenerateProductImage, handleSaveProductImage } from "./handlers/product-image-ai.js";
import {
  handleImageStudioUsage,
  handleImageStudioHistory,
  handleImageStudioGenerate,
  handleImageStudioImage,
} from "./handlers/image-studio.js";
import { handleUploadSocialImage } from "./handlers/social-image-upload.js";
import { handlePublicMayaChat } from "./handlers/public-maya.js";
import {
  handleListNotifications,
  handleMarkNotificationRead,
  handleMarkAllNotificationsRead,
  handleDeleteNotification,
} from "./handlers/notifications.js";

export default {
  async fetch(request, env) {
    // CORS preflight
    if (request.method === "OPTIONS") {
      return handleOptions();
    }

    const url = new URL(request.url);
    const requestId = generateRequestId();

    // Log incoming request (minimal when DEBUG=false)
    if (env.DEBUG === "true" || env.DEBUG === true) {
      console.log(`[${requestId}] ${request.method} ${url.pathname}${url.search}`);
    }

    try {
      // ---- Health & Debug ----
      if (request.method === "GET" && url.pathname === "/api/health") {
        return await handleHealth(request, env);
      }

      if (request.method === "GET" && url.pathname === "/api/debug/supabase") {
        return await handleDebugSupabase(request, env);
      }

      // ---- Public endpoints ----
      if (request.method === "GET" && url.pathname === "/api/public/site") {
        return await handlePublicSite(url, env);
      }

      if (request.method === "GET" && url.pathname === "/api/public/order") {
        return await handlePublicOrder(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/contact") {
        return await handleContact(request, env);
      }

      if (request.method === "GET" && url.pathname === "/api/public/availability") {
        return await handlePublicAvailability(url, env);
      }

      // ---- Dashboard CRUD ----
      if (url.pathname.startsWith("/api/dashboard/")) {
        if (["GET", "POST", "PUT", "DELETE"].includes(request.method)) {
          return await handleDashboardRoute(request, env, url);
        }
        return jsonResponse({ success: false, error: "Method not allowed." }, 405);
      }

      // ---- Claim account ----
      if (request.method === "GET" && url.pathname === "/api/claim-account/status") {
        return await handleClaimStatus(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/claim-account") {
        return await handleClaimAccount(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/claim-account/relink") {
        return await handleRelinkAccount(request, env);
      }

      if (request.method === "PUT" && url.pathname === "/api/client-settings") {
        return await handleUpdateClientSettings(request, env);
      }

      if (request.method === "GET" && url.pathname === "/api/client-settings") {
        return await handleGetClientSettings(request, env);
      }

      // ---- Search ----
      if (request.method === "GET" && url.pathname === "/api/search") {
        return await handleSearch(request, env);
      }

      // ---- Upload ----
      if (["POST", "DELETE"].includes(request.method) && url.pathname === "/api/upload") {
        return await handleUpload(request, env, url);
      }

      // ---- Site publish ----
      if (url.pathname === "/api/publish") {
        if (request.method === "POST") return await handlePublishSite(request, env);
        if (request.method === "GET") return await handleGetPublishStatus(request, env);
        return jsonResponse({ success: false, error: "Method not allowed." }, 405);
      }

      // ---- Orders ----
      if (request.method === "POST" && url.pathname === "/api/orders") {
        return await handleCreateOrder(request, env);
      }

      // ---- Paid-order emails from external stores (Nonise Florist) ----
      if (request.method === "POST" && url.pathname === "/api/order-notifications") {
        return await handleOrderNotification(request, env);
      }

      // ---- Bookings ----
      if (request.method === "POST" && url.pathname === "/api/bookings") {
        return await handleCreateBooking(request, env);
      }

      // ---- Invoices ----
      const invoiceIdMatch = url.pathname.match(/^\/api\/invoices\/([0-9a-fA-F-]+)\/([a-z]+)$/);
      if (invoiceIdMatch) {
        const [, invoiceId, action] = invoiceIdMatch;
        if (request.method === "POST" && action === "send") {
          return await handleSendInvoice(request, env, invoiceId);
        }
        if (request.method === "GET" && action === "pdf") {
          return await handleDownloadInvoicePdf(request, env, invoiceId);
        }
      }

      if (request.method === "POST" && url.pathname === "/api/invoices") {
        return await handleCreateInvoice(request, env);
      }

      // ---- Export ----
      const exportMatch = url.pathname.match(/^\/api\/export\/([a-z_]+)$/);
      if (request.method === "GET" && exportMatch) {
        return await handleExport(request, env, exportMatch[1]);
      }

      // ---- Paystack subscriptions ----
      if (request.method === "GET" && url.pathname === "/api/pricing") {
        return await handlePricing();
      }

      if (request.method === "GET" && url.pathname === "/api/pricing/hosting") {
        return await handleHostingPricing();
      }

      if (request.method === "POST" && url.pathname === "/api/paystack/checkout") {
        return await handlePaystackCheckout(request, env);
      }

      if (request.method === "GET" && url.pathname === "/api/paystack/verify") {
        return await handlePaystackVerify(request, env);
      }

      if (request.method === "GET" && url.pathname === "/api/paystack/status") {
        return await handlePaystackStatus(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/paystack/cancel") {
        return await handlePaystackCancel(request, env);
      }

      if (request.method === "POST" && url.pathname === "/api/paystack/webhook") {
        return await handlePaystackWebhook(request, env);
      }

      // ---- Notifications ----
      if (url.pathname === "/api/notifications" && request.method === "GET") {
        return await handleListNotifications(request, env);
      }
      if (url.pathname === "/api/notifications" && request.method === "PATCH") {
        return await handleMarkAllNotificationsRead(request, env);
      }
      const notifIdMatch = url.pathname.match(/^\/api\/notifications\/([0-9a-fA-F-]+)$/);
      if (notifIdMatch) {
        const [, notifId] = notifIdMatch;
        if (request.method === "PATCH") {
          return await handleMarkNotificationRead(request, env, notifId);
        }
        if (request.method === "DELETE") {
          return await handleDeleteNotification(request, env, notifId);
        }
      }

      // ---- Leads / CRM ----
      if (url.pathname.startsWith("/api/leads")) {
        return await handleLeadsRoute(request, env, url);
      }

      // ---- Public Maya Concierge ----
      if (request.method === "POST" && url.pathname === "/api/public/maya/chat") {
        return await handlePublicMayaChat(request, env);
      }

      // ---- AI Chat ----
      if (request.method === "POST" && url.pathname === "/api/ai/chat") {
        return await handleAiChat(request, env);
      }

      // ---- AI Action Confirmation ----
      if (request.method === "POST" && url.pathname === "/api/ai/confirm") {
        return await handleAiConfirm(request, env);
      }

      // ---- AI Product Images ----
      if (request.method === "POST" && url.pathname === "/api/ai/generate-product-image") {
        return await handleGenerateProductImage(request, env);
      }
      if (request.method === "POST" && url.pathname === "/api/ai/save-product-image") {
        return await handleSaveProductImage(request, env);
      }

      // ---- Maya Social Image Upload ----
      if (request.method === "POST" && url.pathname === "/api/ai/upload-social-image") {
        return await handleUploadSocialImage(request, env);
      }

      // ---- Image Studio ----
      if (request.method === "GET" && url.pathname === "/api/image-studio/usage") {
        return await handleImageStudioUsage(request, env);
      }
      if (request.method === "GET" && url.pathname === "/api/image-studio/history") {
        return await handleImageStudioHistory(request, env, url);
      }
      if (request.method === "POST" && url.pathname === "/api/image-studio/generate") {
        return await handleImageStudioGenerate(request, env);
      }
      const imageStudioFileMatch = url.pathname.match(
        /^\/api\/image-studio\/images\/([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/(file|download)$/i
      );
      if (request.method === "GET" && imageStudioFileMatch) {
        const [, imageId, action] = imageStudioFileMatch;
        return await handleImageStudioImage(request, env, url, imageId, action === "download");
      }

      // ---- Form submissions (catch-all POST) ----
      if (request.method === "POST") {
        return await handleSubmission(request, env);
      }

      // ---- Fallback ----
      return jsonResponse({ success: false, error: "Method Not Allowed" }, 405);
    } catch (err) {
      console.error(`[${requestId}] Unhandled error:`, err.message);
      return jsonResponse(
        {
          success: false,
          error: err instanceof Error ? err.message : "Unknown error",
        },
        500
      );
    }
  },
};

/**
 * My Grafix Worker — Shared Constants
 * ======================================
 * Central place for all configuration constants used across the worker.
 */

// ==================================================
// CORS
// ==================================================

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

// ==================================================
// VALIDATION
// ==================================================

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const VALID_STATUSES = ["received", "pending", "confirmed", "cancelled", "completed"];

// ==================================================
// RATE LIMITING
// ==================================================

export const IP_RATE_LIMIT = { max: 20, windowSeconds: 60 };
export const CLIENT_RATE_LIMIT = { max: 60, windowSeconds: 60 };
export const AI_PRODUCT_IMAGE_RATE_LIMIT = { max: 10, windowSeconds: 60 };
export const DEFAULT_AI_PRODUCT_IMAGE_LIMIT = 20;

// Image Studio: abuse guard only. The hard 10/day cap is enforced atomically
// in Postgres (see image_studio_migration.sql), not in KV.
export const IMAGE_STUDIO_RATE_LIMIT = { max: 6, windowSeconds: 60 };

// ==================================================
// UPLOADS
// ==================================================

export const ALLOWED_UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export const EXTENSION_BY_TYPE = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB
export const ALLOWED_UPLOAD_FOLDERS = ["logos", "profile", "products", "gallery"];

// ==================================================
// FORM COPY (email templates per form type)
// ==================================================

export const FORM_COPY = {
  booking: {
    subject: "Booking Confirmed",
    heading: "Booking Confirmed",
    intro: "Your booking has been confirmed. Here's a summary:",
  },
  contact: {
    subject: "We've received your enquiry",
    heading: "Thanks for reaching out",
    intro: "We've received your enquiry. Here's a summary:",
  },
  quote: {
    subject: "Your quotation request has been received",
    heading: "Quote Request Received",
    intro: "Your quotation request has been received. Here's a summary:",
  },
  reservation: {
    subject: "Your reservation request has been received",
    heading: "Reservation Received",
    intro: "Your reservation request has been received. Here's a summary:",
  },
};

export const DEFAULT_FORM_COPY = {
  subject: "Your submission has been received",
  heading: "Submission Received",
  intro: "We've received your submission. Here's a summary:",
};

// ==================================================
// CSV EXPORT
// ==================================================

export const EXPORTABLE_TABLES = {
  customers: { filename: "customers", dateColumn: "created_at" },
  submissions: { filename: "submissions", dateColumn: "created_at" },
  orders: { filename: "orders", dateColumn: "created_at" },
  products: { filename: "products", dateColumn: "created_at" },
  bookings: { filename: "bookings", dateColumn: "start_time" },
  invoices: { filename: "invoices", dateColumn: "issued_at" },
  leads: { filename: "leads", dateColumn: "created_at" },
};

// ==================================================
// ALLOWED DASHBOARD RESOURCES
// ==================================================

export const ALLOWED_DASHBOARD_RESOURCES = [
  "products", "customers", "bookings", "orders",
  "invoices", "submissions", "services", "staff", "team_members",
  "gallery", "reviews", "clients",
];

// ==================================================
// PLAN GATING
// ==================================================

// Minimum subscription plan required to access each dashboard resource.
// Mirrors the plan feature tiers shown on the pricing page.
// The Free tier includes Orders, Customers and Bookings.
export const RESOURCE_MIN_PLAN = {
  orders: "free",
  customers: "free",
  bookings: "free",
  products: "starter",
  services: "starter",
  submissions: "starter",
  gallery: "growth",
  reviews: "growth",
  staff: "business",
  team_members: "business",
  invoices: "business",
  clients: "free",
};

// Minimum plan for miscellaneous dashboard features not tied to a resource.
export const FEATURE_MIN_PLAN = {
  metrics: "free", // Overview dashboard KPI cards (available on Free)
  team_invite: "business", // Team Members & Staff Access
  csv_export: "growth", // Reports & Exports
  inventory_edits: "business", // Inventory Tracking
  order_shipping: "professional", // Shipping status & customer tracking
};

// ==================================================
// PDF CONSTANTS
// ==================================================

export const PDF_PAGE_WIDTH = 595;  // A4 in points
export const PDF_PAGE_HEIGHT = 842;
export const PDF_MARGIN = 50;
export const PDF_LINE_Y_THRESHOLD = 140; // bottom margin before items get cut

// ==================================================
// TIMEOUTS & RETRIES
// ==================================================

export const SUPABASE_TIMEOUT_MS = 20_000;  // 20 seconds
export const MAX_RETRIES = 2;
export const RETRY_BASE_DELAY_MS = 100;

// ==================================================
// VERSION
// ==================================================

export const WORKER_VERSION = "1.0.0";


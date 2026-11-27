/**
 * Self-check for POST/GET /api/publish (run: node test-publish.mjs)
 *
 * Covers the behaviour that matters: no hook configured, the debounce window,
 * a successful build trigger, and a failing build service.
 */

import http from "node:http";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { handlePublishSite, handleGetPublishStatus } from "./handlers/publish.js";

const SECRET = "test-secret";
const SUB = "user-1";
const CLIENT_ID = "nonise-florist";
const HOOK = "https://hook.example/deploy";

function b64url(value) {
  return Buffer.from(value).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeToken() {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify({ sub: SUB, exp: Math.floor(Date.now() / 1000) + 3600 }));
  const signature = crypto.createHmac("sha256", SECRET).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${b64url(signature)}`;
}

const scenario = { site: null, hookStatus: 200 };
const supabaseRequests = [];
let hookCalls = 0;

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const url = new URL(req.url, "http://localhost");
    supabaseRequests.push({ method: req.method, path: url.pathname, query: url.search, body });
    const send = (status, payload) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(payload === null ? "" : JSON.stringify(payload));
    };

    if (url.pathname === "/rest/v1/clients" && url.searchParams.has("auth_user_id")) {
      return send(200, [{ client_id: CLIENT_ID }]);
    }
    if (url.pathname === "/rest/v1/clients") {
      return send(200, [{ website_url: "https://noniseflorist.com" }]);
    }
    if (url.pathname === "/rest/v1/team_members") return send(200, []);
    if (url.pathname === "/rest/v1/client_sites" && req.method === "GET") {
      return send(200, scenario.site ? [scenario.site] : []);
    }
    if (url.pathname === "/rest/v1/client_sites" && req.method === "PATCH") {
      return send(204, null);
    }
    return send(404, { message: "not found" });
  });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (url.startsWith(base)) return realFetch(input, init);
  hookCalls += 1;
  return new Response("", { status: scenario.hookStatus });
};

const env = {
  SUPABASE_URL: base,
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  SUPABASE_JWT_SECRET: SECRET,
};

const token = makeToken();

function publishRequest() {
  return new Request("https://api.local/api/publish", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
}

function patches() {
  return supabaseRequests.filter((r) => r.method === "PATCH" && r.path === "/rest/v1/client_sites");
}

let failures = 0;
async function check(label, fn) {
  try {
    await fn();
    console.log(`PASS  ${label}`);
  } catch (err) {
    failures += 1;
    console.error(`FAIL  ${label}\n      ${err.message}`);
  }
}

await check("rejects an account with no deploy hook", async () => {
  scenario.site = null;
  const response = await handlePublishSite(publishRequest(), env);
  const json = await response.json();
  assert.equal(response.status, 400);
  assert.match(json.error, /deploy hook/i);
  assert.equal(hookCalls, 0);
});

await check("skips a second publish inside the debounce window", async () => {
  scenario.site = {
    client_id: CLIENT_ID,
    deploy_hook_url: HOOK,
    last_published_at: new Date().toISOString(),
    has_unpublished_changes: true,
  };
  const response = await handlePublishSite(publishRequest(), env);
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.data.skipped, true);
  assert.equal(hookCalls, 0);
  assert.equal(patches().length, 0);
});

await check("triggers exactly one build and clears the dirty flag", async () => {
  scenario.site = {
    client_id: CLIENT_ID,
    deploy_hook_url: HOOK,
    last_published_at: null,
    has_unpublished_changes: true,
  };
  hookCalls = 0;
  const before = patches().length;
  const response = await handlePublishSite(publishRequest(), env);
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.data.skipped, false);
  assert.equal(hookCalls, 1);
  assert.equal(patches().length, before + 1);

  const body = JSON.parse(patches().at(-1).body);
  assert.equal(body.has_unpublished_changes, false);
  assert.ok(!Number.isNaN(Date.parse(body.last_published_at)));
});

await check("reports a failing build service and keeps the dirty flag", async () => {
  scenario.site = {
    client_id: CLIENT_ID,
    deploy_hook_url: HOOK,
    last_published_at: null,
    has_unpublished_changes: true,
  };
  scenario.hookStatus = 500;
  hookCalls = 0;
  const before = patches().length;
  const response = await handlePublishSite(publishRequest(), env);
  const json = await response.json();
  assert.equal(response.status, 502);
  assert.match(json.error, /500/);
  assert.equal(hookCalls, 1);
  assert.equal(patches().length, before);
  scenario.hookStatus = 200;
});

await check("GET status exposes the website gate", async () => {
  scenario.site = {
    client_id: CLIENT_ID,
    deploy_hook_url: HOOK,
    last_published_at: null,
    has_unpublished_changes: true,
  };
  const response = await handleGetPublishStatus(
    new Request("https://api.local/api/publish", { headers: { Authorization: `Bearer ${token}` } }),
    env
  );
  const json = await response.json();
  assert.equal(response.status, 200);
  assert.equal(json.data.hasWebsite, true);
  assert.equal(json.data.configured, true);
  assert.equal(json.data.hasUnpublishedChanges, true);
});

server.close();
if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall publish checks passed");

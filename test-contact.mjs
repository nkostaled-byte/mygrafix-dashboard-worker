import assert from "node:assert/strict";
import { handleContact } from "./handlers/contact.js";

const CONTACT_EMAIL = "designmygrafix@gmail.com";
const calls = [];

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url;
  if (url === "https://api.resend.com/emails") {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ id: "email-1" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return realFetch(input, init);
};

const env = { RESEND_API_KEY: "test-key", CONTACT_EMAIL };

const response = await handleContact(
  new Request("https://api.local/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Test User",
      businessName: "Test Business",
      email: "visitor@example.com",
      phone: "+27 82 000 0000",
      subject: "Sales & Pricing",
      message: "Please tell me more.",
    }),
  }),
  env
);

assert.equal(response.status, 200);
const json = await response.json();
assert.equal(json.success, true);
assert.equal(calls.length, 1);
assert.equal(calls[0].to, CONTACT_EMAIL);
assert.equal(calls[0].reply_to, "visitor@example.com");
assert.match(calls[0].subject, /Sales & Pricing/);
assert.match(calls[0].html, /Test User/);
assert.match(calls[0].html, /Please tell me more/);

const invalid = await handleContact(
  new Request("https://api.local/api/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Test", email: "not-an-email", message: "Hi" }),
  }),
  env
);
assert.equal(invalid.status, 400);

console.log("contact form checks passed");

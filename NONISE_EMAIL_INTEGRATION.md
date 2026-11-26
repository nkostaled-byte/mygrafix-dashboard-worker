# Nonise Florist order emails

Paid Nonise orders now send two emails through the shared My Grafix Worker:

- the customer gets an order confirmation;
- Nonise gets a new-paid-order alert at the client's `owner_email`.

The flow is:

```
PayFast ITN -> nonise-florist-api Worker -> POST /api/order-notifications
             (My Grafix Worker) -> Resend -> customer + owner
```

## 1. Add the client in Supabase

Run `add_nonise_client.sql` in the Supabase SQL editor. It creates the
`nonise-florist` client with Nonise branding, logo, contact details and
`owner_email = noniseflorist@gmail.com`.

## 2. Set the shared secret

Generate one long random value and set it on both Workers.

```bash
# My Grafix Worker
cd mygrafix-dashboard-worker
npx wrangler secret put ORDER_NOTIFY_SECRET
npx wrangler deploy

# Nonise API Worker
cd ../nonise-florist/api-worker
npx wrangler secret put ORDER_NOTIFY_SECRET
npx wrangler deploy
```

`RESEND_API_KEY`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must already be
configured on the My Grafix Worker.

## 3. Test

```bash
curl -X POST https://mygrafix-dashboard-worker.mygrafix.workers.dev/api/order-notifications \
  -H "Content-Type: application/json" \
  -H "x-order-notify-secret: YOUR_SECRET" \
  -d '{
    "clientId": "nonise-florist",
    "order": {
      "reference": "NF-TEST-1",
      "total": 350,
      "paidAt": "2026-11-26T14:00:00.000Z",
      "items": ["1x 10 Roses (Pink)", "R100 local delivery"],
      "fulfillment": "delivery",
      "schedule": "2026-11-27 Morning (8:30 AM - 12:30 PM)",
      "recipient": "Jane Doe 0820000000 1 Test Road, Pietermaritzburg",
      "cardMessage": "Happy birthday",
      "notes": "",
      "customer": {
        "name": "John Doe",
        "email": "customer@example.com",
        "phone": "0821111111"
      }
    }
  }'
```

The response reports `customerEmailed` and `ownerEmailed`.

## Notes

- Emails are sent only for `payment_status=COMPLETE`; PayFast sandbox payments
  skip them so test orders never reach real customers.
- The sender is currently `hello@mygrafixmedia.online` (the verified Resend
  domain) with **Nonise Florist** as the display name, and replies go to
  `noniseflorist@gmail.com`. To send from `@noniseflorist.com`, verify the
  domain in Resend and change `buildFromAddress()` in `lib/email.js`.
- Email sends are logged in `email_log` with `related_type = 'order'` and a
  NULL `related_id` because these orders do not live in the `orders` table.
- Watch delivery with `npx wrangler tail` on either Worker.

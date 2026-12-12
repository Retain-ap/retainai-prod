# My day, website requests and merchant invoice alerts

Mateo asked Claude to build a private owner app for his mum's new cleaning business (JuValie Fresh and Clean) and to use RetainAI as its CRM rather than build a separate one. RetainAI already had contacts, appointments, Stripe Connect invoices and an installable app, so the work went into RetainAI and helps every workspace.

## Changed (PR into `deploy`)

- **My day** (`frontend/src/components/MyDay.jsx`, `myDay.js`): a phone-first owner screen in the sidebar under Today, and a PWA shortcut. It shows today's bookings and the week's count, new website requests (Call, Email, Done), clients and new this month, money paid this month and waiting to be paid (owner only, from `/api/stripe/invoices`), and the website form link.
- **Website requests** (`backend/app_intake.py`): owners turn on a form link (`/api/intake/settings`). A website POSTs JSON or form data to `/api/intake/<form_id>`; the request becomes or updates a contact tagged `website` / `new request` and raises an in-app notification. Public, no cookies, CORS `*`, honeypot, 5/hour per IP and 60/day per workspace. No consent is recorded and nothing is sent to the visitor. Purged with the account.
- **Merchant invoice alerts** (`backend/merchant_invoice_alerts.py`): Connect events `invoice.paid`, `invoice.payment_failed` and `invoice.overdue` for a connected account now raise an owner notification, once per event id. They still never touch RetainAI billing. Optional `STRIPE_CONNECT_WEBHOOK_SECRET` for a separate Connect endpoint.
- `serialize_invoice` adds `created` and `paid_at`.

## Checks

486 backend tests, 418 frontend tests, lint and build passed locally. My day rendered at 390px and 1280px with sample data.

## Still open

- Render: set `STRIPE_CONNECT_WEBHOOK_SECRET` and add a Connect webhook endpoint in Stripe for the three invoice events, if the existing endpoint does not already receive connected-account events.
- Create the JuValie workspace, connect its Stripe, turn on the form link and give it to the website.

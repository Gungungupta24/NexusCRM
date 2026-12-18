# NexusCRM

A multi-tenant SaaS CRM and sales automation platform. Companies manage employees, customers,
leads, a Kanban sales pipeline, follow-up tasks and their subscription in isolated workspaces on
shared infrastructure.

**[▶ Live demo](https://nexus-crm-xi-sable.vercel.app)**

| Demo login (fictional data) | Password | What you see |
|---|---|---|
| `karan.admin@codeforge.test` | `Password@123` | Admin of a **Pro** organization: analytics, automatic lead assignment |
| `priya@codeforge.test` | `Password@123` | Employee: only her own leads, deals and tasks |
| `asha.admin@brightwave.test` | `Password@123` | Admin of a **Free** organization: upgrade with a Razorpay **test** payment |

The demo runs on free hosting: after about 15 minutes without visitors the API sleeps, and the
first request then takes up to a minute. Payments are in Razorpay test mode (no real money);
emails are off, so invitations show their link in the app.

![Dashboard of a Pro organization](docs/images/dashboard.png)

## Features

- **Organizations and roles:** sign up, create an organization, invite people with single-use
  links (48 h), admin and employee roles, deactivation instead of deletion. One account can belong
  to several organizations.
- **Customers and leads:** search, filters, notes, lead statuses, conversion of a lead into a
  customer, archiving. Employees only see their own records.
- **Sales pipeline:** Kanban board with drag and drop (optimistic updates), deal history, exact
  money handling (`Decimal`, BigInt sums in the browser).
- **Follow-up tasks:** linked to a customer or lead, due dates, overdue view, scheduled reminders,
  in-app notifications (and email when SMTP is configured).
- **Automatic lead assignment:** new leads go to the active employee with the fewest active leads
  (background queue).
- **Analytics:** won value per month (in the viewer's time zone), conversion rates, lead sources,
  deals by stage, employee performance; every chart also as a table.
- **Plans and payments:** Free and Pro (₹499 for 30 days, one-time), plan limits, Razorpay
  Orders + Checkout + webhook, expiry handling.

![Sales analytics](docs/images/analytics.png)

## Architecture

```mermaid
flowchart LR
    browser["Browser (React SPA)"] -->|"/api/* same origin"| vercel["Vercel<br/>static + rewrite"]
    vercel -->|"secret header"| api["Render: Express API<br/>+ BullMQ workers"]
    api --> pg[("Neon PostgreSQL")]
    api --> redis[("Redis Cloud")]
    api <-->|"orders / webhook"| rzp["Razorpay (test)"]
```

Request pipeline, database diagram, payment sequence and background jobs:
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**. All endpoints:
**[docs/API.md](docs/API.md)**. Deployment: **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

## Interesting problems solved

- **Tenant isolation enforced in three layers.** Every tenant route sits behind one membership
  middleware; every query filters by the verified organization id; and composite foreign keys
  `(organizationId, id)` make the database refuse cross-tenant references. A test discovers all
  registered routes, fails if one lacks a permission entry, and sends another organization's ids
  to every route.
- **A payment is applied exactly once.** The browser's verification and Razorpay's webhook both
  end in one function that locks the payment row, then the subscription row; a paid payment is
  never applied again, and webhook event ids are stored in the same transaction. A test forces
  two payments to overlap to prove no days are lost.
- **Queues that can lose jobs without losing work.** PostgreSQL is the source of truth
  (`allocationStatus = PENDING`, `reminderVersion`); jobs only signal. Versioned job ids make
  outdated reminders harmless, and a 15-minute sweep re-queues anything missed. Redis being down
  never fails a request.
- **Real client IPs behind three proxies.** In production, measured with forged headers:
  `X-Forwarded-For` can be faked through Vercel and no hop count fixes that, so the API only
  accepts requests carrying Vercel's secret header and reads the visitor from the `Forwarded`
  header Vercel always rewrites. Login is additionally limited per email.
- **Free hosting only.** No free background worker exists on Render, so the same workers run
  inside the API process, and the platform's health check uses an endpoint that doesn't wake the
  database.
- **Tests that test the tests.** Key safety rules were checked with mutations (each rule removed in
  memory, the suite must fail), which exposed a race test that never actually raced.

## Tech stack

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, React Router 8 (lazy routes), TanStack Query 5,
  React Hook Form + Zod, dnd-kit, Recharts
- **Backend:** Node.js 24, Express 5 (ES modules), Zod 4, JWT in an HttpOnly cookie, bcrypt, helmet
- **Database:** PostgreSQL (Neon) with Prisma 7
- **Cache, rate limits, queues:** Redis (ioredis, BullMQ)
- **Payments:** Razorpay (plain `fetch`, no SDK), test mode only
- **Email:** Nodemailer over SMTP (optional)
- **Testing:** Vitest + Supertest: 178 tests, integration tests against a real PostgreSQL test
  database
- **Hosting:** Vercel (frontend), Render (API + workers), Neon, Redis Cloud: all free plans

## Local setup

Prerequisites: Node.js 22.18+ (24 recommended), a PostgreSQL database (e.g. Neon), and a Redis
instance with `noeviction` (e.g. Redis Cloud).

```bash
# Backend
cd backend
cp .env.example .env        # then fill in real values
npm install                 # also generates the Prisma client
npm run db:deploy           # apply migrations
npm run db:seed             # optional: fictional demo data
npm run dev                 # http://localhost:3000
npm run dev:worker          # second terminal: lead assignment, reminders, plan expiry

# Frontend (third terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

Health check: `GET http://localhost:3000/api/v1/health`

Reminder emails are optional: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and
`EMAIL_FROM` in `backend/.env` and restart the worker. Check the settings with
`npm run email:test -- you@example.com`. Without them, reminders appear only in the app.

## Plans and payments

| | Free | Pro |
|---|---|---|
| Price | ₹0 | ₹499 for 30 days, one-time |
| Active members | 3 | 20 |
| Active customers / leads | 50 / 100 | unlimited |
| Automatic lead assignment, task reminders, sales analytics | no | yes |

Prices and limits live in `backend/src/config/plans.js`. Payments are optional: put Razorpay
**test** keys into `backend/.env` (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`) and restart the API.
Live keys are refused.

For the webhook, create one in the Razorpay dashboard for
`https://<public address>/api/v1/webhooks/razorpay` with the events `payment.captured` and
`payment.failed`, and put its secret into `RAZORPAY_WEBHOOK_SECRET`. It needs a public address;
on localhost the app works without it.

## Demo data

The seed creates two fictional organizations. All users share the password `Password@123`
(set `SEED_USER_PASSWORD` to change it). `npm run db:seed` for development; for production,
`npm run db:seed:production` (reads `backend/.env.production`, refuses to run otherwise).

| Organization | Plan | Users |
|---|---|---|
| Brightwave Digital | Free | asha.admin@brightwave.test (admin), ravi@brightwave.test, neha@codeforge.test |
| Codeforge Labs | Pro (30 days) | karan.admin@codeforge.test (admin), neha@codeforge.test, arjun@codeforge.test, priya@codeforge.test, vikram@codeforge.test (deactivated) |

## Tests

Integration tests need a **separate** PostgreSQL database (they empty all tables). Create
`backend/.env.test`:
```
DATABASE_URL=postgresql://...test-database...
DIRECT_URL=postgresql://...test-database-direct...
```
```bash
cd backend
npm run test:db:migrate     # apply migrations to the test database
npm test                    # unit + integration tests (about 45 minutes against a remote database)
npm run test:unit           # unit tests only (no database needed)
```
The test helpers refuse to run if `.env.test` points at the development database from `.env`.

## Deployment

Step-by-step guide, free-plan behaviour and production settings:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

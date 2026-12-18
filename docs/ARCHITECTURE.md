# NexusCRM architecture

The diagrams are Mermaid: GitHub renders them as charts.

## 1. System overview

```mermaid
flowchart LR
    browser["Browser<br/>React 19 SPA"]

    subgraph vercel["Vercel (free)"]
        static["Static files<br/>(Vite build)"]
        rewrite["/api/* rewrite<br/>+ secret header<br/>+ Forwarded: for=visitor"]
    end

    subgraph render["Render web service (free)"]
        api["Express 5 API<br/>/api/v1"]
        workers["BullMQ workers<br/>(same process,<br/>RUN_WORKER_IN_API)"]
    end

    neon[("Neon PostgreSQL<br/>Prisma 7")]
    redis[("Redis Cloud<br/>cache · rate limits · queues")]
    razorpay["Razorpay<br/>(test mode)"]

    browser -->|"pages"| static
    browser -->|"/api/v1/... (cookie)"| rewrite
    rewrite -->|"HTTPS"| api
    api --> neon
    api --> redis
    workers --> neon
    workers <-->|"jobs"| redis
    api -->|"orders, payment lookups"| razorpay
    razorpay -->|"webhook (signed)"| api
    browser -->|"Checkout popup"| razorpay
```

- **One origin for the browser.** The browser only talks to the Vercel domain; Vercel forwards
  `/api/*` to Render. So the session cookie is first-party (`HttpOnly; Secure; SameSite=Lax`),
  and an `Origin` check blocks cross-site requests (CSRF).
- **API only through the website.** Vercel adds a secret header to every `/api` request; the API
  refuses requests without it (except `/health` and the Razorpay webhook). Behind that gate the
  visitor's IP is read from the `Forwarded` header Vercel writes, because `X-Forwarded-For` can
  be forged through Vercel (measured, see `DEPLOYMENT.md`).
- **Workers.** Lead allocation, task reminders and plan-expiry checks run as BullMQ workers. On
  the free plan they run inside the API process; locally (and on a paid plan) `worker.js` runs
  them as a separate process. PostgreSQL is the source of truth, jobs only signal: a sweep every
  15 minutes re-queues anything a lost job missed.

## 2. Request pipeline (Express)

```mermaid
flowchart TD
    req["Request"] --> helmet["helmet<br/>security headers"]
    helmet --> cors["cors<br/>allowed origins"]
    cors --> webhook{"/webhooks/razorpay?"}
    webhook -->|yes| raw["raw body → signature check → payment"]
    webhook -->|no| gate["proxyGate<br/>secret header, visitor IP"]
    gate --> json["express.json + cookieParser"]
    json --> origin["originCheck<br/>CSRF"]
    origin --> rl["apiRateLimit<br/>per user or IP"]
    rl --> auth["requireAuth<br/>JWT cookie → userId"]
    auth --> tenant["requireTenant<br/>active member of :organizationId?<br/>else 404"]
    tenant --> role["requireRole('ADMIN')<br/>(admin routes)"]
    role --> validate["validate (Zod)<br/>body, params, query"]
    validate --> controller["controller → service"]
    controller --> db["Prisma: every query<br/>filtered by organizationId"]
```

Every tenant route is mounted under `/api/v1/organizations/:organizationId/...` on one router, so
none can skip the membership check. `tests/integration/security.test.js` reads all registered
routes and fails if one is missing from its permission table; it then sends another
organization's ids to every route and checks that nothing leaks or changes.

## 3. Database (multi-tenant schema)

Every tenant table has `organizationId`. References between tenant tables are composite foreign
keys `(organizationId, xId) → (organizationId, id)`, so the database itself refuses a deal that
points at another organization's customer. People inside an organization are referenced through
`OrganizationMember`, never `User`. Nothing is hard-deleted: members are deactivated, customers
and leads archived.

```mermaid
erDiagram
    User ||--o{ OrganizationMember : "joins as"
    User ||--o{ Organization : "created"
    Organization ||--o{ OrganizationMember : has
    Organization ||--|| Subscription : has
    Organization ||--o{ Invitation : sends
    Organization ||--o{ Customer : owns
    Organization ||--o{ Lead : owns
    Organization ||--o{ Deal : owns
    Organization ||--o{ Task : owns
    Organization ||--o{ Notification : owns
    Organization ||--o{ Payment : owns
    Organization ||--o{ AuditLog : records
    OrganizationMember ||--o{ Invitation : "invited by"
    OrganizationMember ||--o{ Lead : "assigned"
    OrganizationMember ||--o{ Deal : "assigned"
    OrganizationMember ||--o{ Task : "assigned"
    OrganizationMember ||--o{ Notification : receives
    OrganizationMember ||--o{ Payment : "started"
    Customer ||--o{ CustomerNote : has
    Customer ||--o{ Deal : has
    Customer |o--o{ Task : "about"
    Lead |o--o{ Task : "about"
    Lead |o--o| Customer : "converted to"
    Subscription ||--o{ Payment : "paid by"
    Organization |o--o{ ProcessedWebhookEvent : "webhook events"

    Organization {
        uuid id PK
        string name
        string slug UK
        bool autoAllocationEnabled
    }
    OrganizationMember {
        uuid id PK
        uuid organizationId FK
        uuid userId FK
        enum role "ADMIN | EMPLOYEE"
        bool isActive
    }
    Lead {
        uuid id PK
        uuid organizationId FK
        enum status "NEW … CONVERTED, LOST"
        enum allocationStatus "PENDING, ASSIGNED …"
        timestamptz archivedAt
    }
    Deal {
        uuid id PK
        uuid organizationId FK
        decimal amount "14,2"
        enum stage "NEW … WON, LOST"
        timestamptz closedAt
    }
    Task {
        uuid id PK
        uuid organizationId FK
        enum status "PENDING … CANCELLED"
        timestamptz dueDate
        timestamptz reminderAt
        int reminderVersion
    }
    Subscription {
        uuid id PK
        uuid organizationId UK
        enum plan "FREE | PRO"
        timestamptz expiresAt
    }
    Payment {
        uuid id PK
        string razorpayOrderId UK
        string razorpayPaymentId UK
        int amountInPaise
        enum status "CREATED | PAID | FAILED"
    }
```

Money is never a float: `Deal.amount` is `Decimal(14,2)` (sent as a string), `Payment` stores
integer paise. IDs are UUIDv7, timestamps `timestamptz` in UTC.

## 4. Pro payment (Razorpay, test mode)

```mermaid
sequenceDiagram
    actor Admin
    participant Web as React app
    participant API as Express API
    participant DB as PostgreSQL
    participant RZP as Razorpay

    Admin->>Web: Upgrade to Pro
    Web->>API: POST /payments/create-order
    API->>DB: reuse an unpaid order younger than 24 h?
    API->>RZP: create order (price from config/plans.js, never from the request)
    API->>DB: Payment CREATED
    API-->>Web: order id, key id
    Web->>RZP: Checkout popup, test payment
    RZP-->>Web: payment id + signature
    Web->>API: POST /payments/verify
    API->>API: check signature, amount, currency, order id
    API->>DB: applyPayment: lock payment row, then subscription row,<br/>PAID → extend Pro by 30 days (once)
    RZP->>API: webhook payment.captured (signed)
    API->>DB: same applyPayment + event id stored in the same transaction
    Note over API,DB: Both paths end in applyPayment. A PAID payment is never applied again,<br/>so the browser and the webhook together still add 30 days once.
```

## 5. Background jobs

| Queue | Producer | What the worker does | Safety net |
|---|---|---|---|
| `lead-allocation` | lead created without assignee (Pro + auto-assignment on) | assigns the active employee with the fewest active leads (row lock + member lock) | `Lead.allocationStatus = PENDING` in PostgreSQL; sweep every 15 min |
| `follow-up-reminders` | task with `reminderAt` (Pro) | in-app notification (and email if SMTP is set) | job id `<taskId>-<reminderVersion>`: a changed task makes old jobs harmless; sweep re-queues due reminders |
| `subscriptions` | scheduler, hourly | marks expired plans, warns admins before expiry | Pro access is checked on every request, never by this job |

Redis being down never fails a request: enqueueing has a 3-second timeout, the cache falls back
to PostgreSQL, rate limits fail open, and the sweeps catch up later.

## 6. Caching

Cache-aside per organization (`tenant:{organizationId}:...`, versioned per scope). Every committed
change that affects a dashboard figure bumps the version after the transaction, so stale numbers
are never served; responses carry `X-Cache: HIT | MISS | BYPASS`.

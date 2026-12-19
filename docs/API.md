# NexusCRM API

Base path: `/api/v1`. In production the browser calls it on the website's own domain (Vercel
forwards it to the API); direct calls to the API host are refused.

## Conventions

- **Auth:** an `HttpOnly` session cookie (`nexus_session`, a JWT holding the user id and the
  user's token version), set by `/auth/login`, `/auth/register` and a password reset. A password
  reset raises the token version, which ends every session issued before it (`401`). State-changing requests must come from an allowed
  `Origin` (CSRF protection).
- **Tenant routes** live under `/organizations/:organizationId/...`. The caller must be an
  **active member** of that organization, otherwise `404` (the organization's existence isn't
  revealed); a deactivated member gets `403 MEMBERSHIP_INACTIVE`.
- **Access** below: *member* = admins and employees; *admin* = admins only (`403` for
  employees). Employees additionally see only their own records (see *Visibility*).
- **Input** (body, params, query) is validated with Zod: `400 VALIDATION_ERROR` with details.
- **Responses**
  ```json
  { "success": true, "data": { ... }, "meta": { "page": 1, "pageSize": 20, "total": 57, "totalPages": 3 } }
  { "success": false, "error": { "code": "LEAD_ALREADY_CONVERTED", "message": "...", "details": { } } }
  ```
  `meta` only on lists (`?page=&pageSize=`). Money: `Deal.amount` is a string with two decimals,
  payments are integer paise. Timestamps are ISO 8601 in UTC.
- **Rate limits** (Redis, `429 RATE_LIMITED` with `Retry-After`): 300 requests per minute per
  user (per IP when logged out); login 50 per IP and 10 per IP + email per 15 minutes, plus 50 per
  email per hour; registration 20 per IP per hour; reset emails 10 per IP per 15 minutes and 3 per
  email per hour; reset confirmations 20 per IP per 15 minutes; invitation lookups 60 per IP per 15 minutes;
  payment orders 20 per organization per 15 minutes.

## Public and account routes

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | – | PostgreSQL and Redis status (`200` / `503`) |
| GET | `/health/live` | – | liveness only, touches no dependency |
| POST | `/auth/register` | – | create an account, starts a session |
| POST | `/auth/login` | – | start a session |
| POST | `/auth/logout` | – | end the session |
| GET | `/auth/me` | session | user and their memberships |
| POST | `/auth/password-reset/request` | – | `{ email }`: always `202`, whether or not the account exists; an existing account gets an email with a single-use link (`/reset-password#token=…`, 30 min; a newer request retires older links) |
| POST | `/auth/password-reset/confirm` | – | `{ token, password }` (new-password rules as on registration): sets the password, ends all other sessions, starts a new one; `400 INVALID_RESET_TOKEN` if the link is unknown, used or expired |
| GET | `/invitations/:token` | – | preview an invitation (organization, role, expiry) |
| POST | `/invitations/:token/accept` | session | join the organization (single use, 48 h; the account's email must be the invited one, else `403 INVITATION_EMAIL_MISMATCH`) |
| GET | `/organizations` | session | organizations the user belongs to |
| POST | `/organizations` | session | create an organization (creator becomes admin, Free plan) |
| POST | `/webhooks/razorpay` | Razorpay signature | `payment.captured`, `payment.failed` |

## Tenant routes: `/organizations/:organizationId/...`

### Organization, members, invitations
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/` | member | the organization and your membership |
| PATCH | `/` | admin | rename, description, automatic lead assignment on/off |
| GET | `/members` | admin | members (filter, paginate) |
| PATCH | `/members/:memberId` | admin | change role, deactivate or reactivate |
| POST | `/invitations` | admin | create an invite link (counts against the member limit) |
| GET | `/invitations` | admin | pending invitations |
| POST | `/invitations/:invitationId/revoke` | admin | revoke an invitation |

### Customers and leads
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/customers` | member | list, search, filter by status |
| POST | `/customers` | member | create (`403 PLAN_LIMIT_REACHED` at the plan's limit) |
| GET | `/customers/:customerId` | member | details |
| PATCH | `/customers/:customerId` | member | edit (only changed fields) |
| DELETE | `/customers/:customerId` | admin | archive (`409 CUSTOMER_HAS_OPEN_DEALS` while deals are open); cancels its open tasks |
| GET | `/customers/:customerId/notes` | member | notes |
| POST | `/customers/:customerId/notes` | member | add a note |
| GET | `/leads` | member | list, search, filter |
| POST | `/leads` | admin | create (plan limit); unassigned + auto-assignment → queued |
| GET | `/leads/:leadId` | member | details |
| PATCH | `/leads/:leadId` | member | edit (employees: status only) |
| POST | `/leads/:leadId/assign` | admin | assign to a member or unassign; moves the previous employee's open tasks |
| POST | `/leads/:leadId/allocate` | admin | automatic assignment now (Pro) |
| POST | `/leads/:leadId/convert` | member | convert into a customer (once; the lead becomes read-only; `409 DUPLICATE_EMAIL` if an active customer has its email) |
| DELETE | `/leads/:leadId` | admin | archive; cancels its open tasks |

Contact rules for customers and leads:
- A new record needs an `email` or a `phone` (else `400 VALIDATION_ERROR` on both fields). An edit
  that touches them may not remove the last one; older records without either stay editable.
- `phone` is optional but must look like a number: digits, spaces, `+` only at the start, `-`,
  `(`, `)`, `.`, with 7 to 15 digits. It is stored as typed.
- An email may be used by only one active customer, and by only one open lead, per organization
  (letter case ignored): `409 DUPLICATE_EMAIL` with `details: [{ path: "email" }]`. Archived
  records and converted leads may repeat it.

### Deals (pipeline)
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/deals` | member | list, filter |
| POST | `/deals` | member | create (employees: for themselves and their customers) |
| GET | `/deals/board` | member | Kanban columns with totals |
| GET | `/deals/:dealId` | member | details |
| PATCH | `/deals/:dealId` | member | edit (assigning = admin) |
| PATCH | `/deals/:dealId/stage` | member | move to another stage (sets/clears `closedAt`, writes history) |
| GET | `/deals/:dealId/activity` | member | stage and amount history |
| DELETE | `/deals/:dealId` | admin | delete |

### Tasks and notifications
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/tasks` | member | list, filter (open, overdue, …) |
| POST | `/tasks` | member | create, optionally about a customer or lead, with a reminder (Pro) |
| GET | `/tasks/:taskId` | member | details |
| PATCH | `/tasks/:taskId` | member | edit, complete, reopen (assigning = admin) |
| DELETE | `/tasks/:taskId` | admin | delete |
| GET | `/notifications` | member | your notifications and unread count |
| PATCH | `/notifications/read-all` | member | mark all as read |
| PATCH | `/notifications/:notificationId/read` | member | mark one as read |

### Analytics and billing
| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/analytics/dashboard` | member | key figures and recent activity (cached) |
| GET | `/analytics/sales?timeZone=Asia/Kolkata` | member, Pro | won value per month, conversion, lead sources, deals by stage, pipeline value |
| GET | `/analytics/employees` | admin, Pro | per-employee performance |
| GET | `/subscription` | admin | plan, expiry, usage against limits |
| GET | `/payments` | admin | payment history |
| POST | `/payments/create-order` | admin | Razorpay order for Pro (price from the server's plan config) |
| POST | `/payments/verify` | admin | verify the Checkout result and activate Pro |

## Visibility for employees

| Records | An employee sees |
|---|---|
| Leads | leads assigned to them |
| Customers | created by them, converted from their lead, or with a deal or task assigned to them |
| Deals | deals assigned to them |
| Tasks | tasks assigned to them |
| Analytics | their own figures; activity on records they can open |

A record outside this scope answers `404`, the same as one that doesn't exist.

## Common error codes

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_RESET_TOKEN` | invalid body, params or query; unusable password reset link |
| 401 | `UNAUTHORIZED`, `INVALID_CREDENTIALS` | no, expired or ended (password reset) session, wrong login |
| 403 | `FORBIDDEN`, `MEMBERSHIP_INACTIVE`, `PRO_REQUIRED`, `PLAN_LIMIT_REACHED`, `INVITATION_EMAIL_MISMATCH`, `INVALID_ORIGIN`, `DIRECT_ACCESS_FORBIDDEN` | role, deactivated member, Free plan, plan limit reached, wrong account for an invitation, foreign origin, call around the website |
| 404 | `NOT_FOUND` | doesn't exist or outside your scope or organization |
| 409 | `LEAD_ALREADY_CONVERTED`, `CUSTOMER_HAS_OPEN_DEALS`, `RECORD_ARCHIVED`, `DUPLICATE_EMAIL`, … | the record's state forbids the change, or the email is already used |
| 429 | `RATE_LIMITED` | too many requests (`Retry-After`) |

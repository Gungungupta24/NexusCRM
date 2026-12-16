# NexusCRM

A multi-tenant SaaS CRM and sales automation platform: organizations manage employees, customers, leads, a sales pipeline, follow-up tasks and subscriptions in isolated workspaces on shared infrastructure.


## Tech stack
- **Frontend:** React 19, Vite 8, Tailwind CSS 4, TanStack Query, dnd-kit
- **Backend:** Node.js 24, Express 5 (ES modules), Zod
- **Database:** PostgreSQL (Neon) with Prisma 7
- **Cache and queues:** Redis (ioredis, BullMQ)
- **Email:** Nodemailer over SMTP (optional)
- **Payments:** Razorpay, test mode (Day 8)
- **Testing:** Vitest and Supertest

## Local setup

Prerequisites: Node.js 22.18+ (24 recommended), a PostgreSQL database (e.g. Neon), and a Redis instance with `noeviction` (e.g. Redis Cloud).

```bash
# Backend
cd backend
cp .env.example .env        # then fill in real values
npm install                 # also generates the Prisma client
npm run db:deploy           # apply migrations
npm run db:seed             # optional: fictional demo data
npm run dev                 # http://localhost:3000
npm run dev:worker          # second terminal: automatic lead assignment and task reminders

# Frontend (third terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

Health check: `GET http://localhost:3000/api/v1/health`

Reminder emails are optional: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM` in `backend/.env` and restart the worker. Check the settings with `npm run email:test -- you@example.com`. Without them, reminders appear only in the app.

## Demo data (development only)
The seed creates two fictional organizations. All users share the password `Password@123`.

| Organization | Plan | Users |
|---|---|---|
| Brightwave Digital | Free | asha.admin@brightwave.test (admin), ravi@brightwave.test, neha@codeforge.test |
| Codeforge Labs | Pro (30 days) | karan.admin@codeforge.test (admin), neha@codeforge.test, arjun@codeforge.test, priya@codeforge.test, vikram@codeforge.test (deactivated) |

## Tests
Integration tests need a **separate** PostgreSQL database (they empty all tables). Create `backend/.env.test`:
```
DATABASE_URL=postgresql://...test-database...
DIRECT_URL=postgresql://...test-database-direct...
```
```bash
cd backend
npm run test:db:migrate     # apply migrations to the test database
npm test                    # unit + integration tests
npm run test:unit           # unit tests only (no database needed)
```
The test helpers refuse to run if `.env.test` points at the development database from `.env`.



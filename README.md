# NexusCRM

A multi-tenant SaaS CRM and sales automation platform: organizations manage employees, customers, leads, a sales pipeline, follow-up tasks and subscriptions in isolated workspaces on shared infrastructure.

> Status: in development (Day 2 of 10, authentication and multi-tenancy). See [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md).

## Tech stack
- **Frontend:** React 19, Vite 8, Tailwind CSS 4
- **Backend:** Node.js 24, Express 5 (ES modules), Zod
- **Database:** PostgreSQL (Neon) with Prisma 7
- **Cache and queues:** Redis (ioredis; BullMQ from Day 5)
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

# Frontend (second terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

Health check: `GET http://localhost:3000/api/v1/health`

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

Full documentation (architecture, API reference, ER diagram, deployment) arrives on Day 10.

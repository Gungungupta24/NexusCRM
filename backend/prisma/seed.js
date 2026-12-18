// Development seed data: two fictional organizations with admins, employees,
// customers, leads, deals, tasks and notifications.
//
// Run with:  npm run db:seed
//
// Safe to re-run: if the seed organizations already exist it does nothing.
// Refuses to run when NODE_ENV=production, unless started with --production on purpose:
//   npm run db:seed:production   (reads backend/.env.production; adds the demo data once)
//
// Organizations:
//   Brightwave Digital (FREE) - a marketing agency, at the Free seat limit (3 members).
//   Codeforge Labs (PRO, 30 days) - a software company with auto-allocation enabled,
//     including one deactivated employee and two unassigned leads for Day 5 testing.
// Neha belongs to BOTH organizations, which demonstrates multi-organization membership.
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import bcrypt from "bcrypt";
import { PrismaClient } from "../src/generated/prisma/client.ts";

if (process.env.NODE_ENV === "production" && !process.argv.includes("--production")) {
  console.error("Refusing to seed: NODE_ENV is 'production'. Use npm run db:seed:production to add the demo data on purpose.");
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// Demo-only password for fictional accounts. Override with SEED_USER_PASSWORD if you like.
const SEED_PASSWORD = process.env.SEED_USER_PASSWORD || "Password@123";
const BCRYPT_ROUNDS = 12;

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days) => new Date(Date.now() + days * DAY);

const USERS = {
  asha: { name: "Asha Verma", email: "asha.admin@brightwave.test" },
  ravi: { name: "Ravi Kumar", email: "ravi@brightwave.test" },
  neha: { name: "Neha Sharma", email: "neha@codeforge.test" },
  karan: { name: "Karan Mehta", email: "karan.admin@codeforge.test" },
  arjun: { name: "Arjun Nair", email: "arjun@codeforge.test" },
  priya: { name: "Priya Iyer", email: "priya@codeforge.test" },
  vikram: { name: "Vikram Rao", email: "vikram@codeforge.test" },
};

async function upsertUsers(passwordHash) {
  const users = {};
  for (const [key, user] of Object.entries(USERS)) {
    users[key] = await prisma.user.upsert({
      where: { email: user.email },
      update: {},
      create: { ...user, passwordHash },
    });
  }
  return users;
}

// Creates one organization and all of its data inside a single transaction,
// so a failure never leaves a half-seeded organization behind.
async function seedOrganization({ org, plan, members, customers, leads, deals, tasks }) {
  return prisma.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        name: org.name,
        slug: org.slug,
        description: org.description,
        autoAllocationEnabled: org.autoAllocationEnabled ?? false,
        createdById: members[0].user.id,
      },
    });
    const organizationId = organization.id;

    await tx.subscription.create({
      data: {
        organizationId,
        plan,
        status: "ACTIVE",
        startsAt: new Date(),
        expiresAt: plan === "PRO" ? daysFromNow(30) : null,
      },
    });

    // memberByKey.asha -> OrganizationMember row
    const memberByKey = {};
    for (const member of members) {
      memberByKey[member.key] = await tx.organizationMember.create({
        data: {
          organizationId,
          userId: member.user.id,
          role: member.role,
          isActive: member.isActive ?? true,
        },
      });
    }
    const adminId = memberByKey[members[0].key].id;

    const customerRows = [];
    for (const customer of customers) {
      customerRows.push(
        await tx.customer.create({
          data: { organizationId, createdByMemberId: adminId, ...customer },
        }),
      );
    }

    const leadRows = [];
    for (const { assignedTo, convertedToCustomer, ...lead } of leads) {
      leadRows.push(
        await tx.lead.create({
          data: {
            organizationId,
            createdByMemberId: adminId,
            assignedMemberId: assignedTo ? memberByKey[assignedTo].id : null,
            allocationStatus: assignedTo ? "ASSIGNED" : "NOT_REQUESTED",
            ...(convertedToCustomer !== undefined
              ? { convertedCustomerId: customerRows[convertedToCustomer].id, convertedAt: daysFromNow(-3) }
              : {}),
            ...lead,
          },
        }),
      );
    }

    for (const { customer, assignedTo, ...deal } of deals) {
      await tx.deal.create({
        data: {
          organizationId,
          customerId: customerRows[customer].id,
          assignedMemberId: memberByKey[assignedTo].id,
          createdByMemberId: adminId,
          ...deal,
        },
      });
    }

    for (const { assignedTo, customer, lead, ...task } of tasks) {
      await tx.task.create({
        data: {
          organizationId,
          assignedMemberId: memberByKey[assignedTo].id,
          createdByMemberId: adminId,
          customerId: customer !== undefined ? customerRows[customer].id : null,
          leadId: lead !== undefined ? leadRows[lead].id : null,
          ...task,
        },
      });
    }

    // One welcome notification per active member.
    await tx.notification.createMany({
      data: members
        .filter((member) => member.isActive !== false)
        .map((member) => ({
          organizationId,
          memberId: memberByKey[member.key].id,
          type: "SYSTEM",
          title: `Welcome to ${org.name}`,
          message: "This is sample data created by the development seed script.",
          deduplicationKey: `seed-welcome:${memberByKey[member.key].id}`,
        })),
    });

    return organization;
  }, { maxWait: 10_000, timeout: 60_000 }); // many sequential writes to a remote DB exceed the 5s default
}

async function main() {
  const existing = await prisma.organization.count({
    where: { slug: { in: ["brightwave-digital", "codeforge-labs"] } },
  });
  if (existing > 0) {
    console.log("Seed organizations already exist; nothing to do.");
    return;
  }

  const passwordHash = await bcrypt.hash(SEED_PASSWORD, BCRYPT_ROUNDS);
  const u = await upsertUsers(passwordHash);

  await seedOrganization({
    org: {
      name: "Brightwave Digital",
      slug: "brightwave-digital",
      description: "A digital marketing agency (fictional).",
    },
    plan: "FREE",
    members: [
      { key: "asha", user: u.asha, role: "ADMIN" },
      { key: "ravi", user: u.ravi, role: "EMPLOYEE" },
      { key: "neha", user: u.neha, role: "EMPLOYEE" },
    ],
    customers: [
      { name: "Sunrise Bakery", email: "orders@sunrisebakery.test", phone: "+91 90000 10001", companyName: "Sunrise Bakery", address: "12 MG Road, Pune" },
      { name: "Lotus Yoga Studio", email: "hello@lotusyoga.test", phone: "+91 90000 10002", companyName: "Lotus Yoga" },
      { name: "Metro Fitness", email: "contact@metrofitness.test", companyName: "Metro Fitness Pvt Ltd", status: "INACTIVE" },
      { name: "Green Leaf Cafe", email: "team@greenleaf.test", phone: "+91 90000 10004", companyName: "Green Leaf Cafe" },
      { name: "Urban Threads", email: "sales@urbanthreads.test", companyName: "Urban Threads" },
    ],
    leads: [
      { name: "Kavya Joshi", email: "kavya@pixelshoes.test", companyName: "Pixel Shoes", source: "WEBSITE", priority: "HIGH", status: "NEW", assignedTo: "ravi" },
      { name: "Rohan Das", email: "rohan@brewhouse.test", companyName: "Brew House", source: "REFERRAL", priority: "MEDIUM", status: "CONTACTED", assignedTo: "neha" },
      { name: "Sneha Pillai", phone: "+91 90000 30001", companyName: "Petal Florists", source: "SOCIAL_MEDIA", priority: "LOW", status: "QUALIFIED", assignedTo: "ravi" },
      { name: "Imran Sheikh", email: "imran@quickfix.test", companyName: "QuickFix Repairs", source: "DIRECT", priority: "MEDIUM", status: "LOST", assignedTo: "neha" },
      { name: "Green Leaf Cafe (lead)", email: "team@greenleaf.test", companyName: "Green Leaf Cafe", source: "WEBSITE", priority: "HIGH", status: "CONVERTED", assignedTo: "ravi", convertedToCustomer: 3 },
      { name: "Tara Kapoor", phone: "+91 90000 30002", companyName: "Kapoor Interiors", source: "OTHER", priority: "MEDIUM", status: "NEW" },
    ],
    deals: [
      { customer: 0, assignedTo: "ravi", title: "Social media package - 6 months", amount: "90000.00", stage: "PROPOSAL", expectedClosingDate: daysFromNow(14) },
      { customer: 1, assignedTo: "neha", title: "Website redesign", amount: "45000.00", stage: "NEGOTIATION", expectedClosingDate: daysFromNow(7) },
      { customer: 3, assignedTo: "ravi", title: "Launch campaign", amount: "60000.00", stage: "WON", closedAt: daysFromNow(-20) },
      { customer: 4, assignedTo: "neha", title: "SEO retainer", amount: "30000.00", stage: "LOST", closedAt: daysFromNow(-40) },
    ],
    tasks: [
      { assignedTo: "ravi", customer: 0, title: "Send revised proposal", dueDate: daysFromNow(2), reminderAt: daysFromNow(1) },
      { assignedTo: "neha", lead: 1, title: "Follow-up call with Brew House", dueDate: daysFromNow(-1), status: "PENDING" },
      { assignedTo: "ravi", customer: 3, title: "Collect campaign feedback", dueDate: daysFromNow(-5), status: "COMPLETED", completedAt: daysFromNow(-4) },
    ],
  });

  await seedOrganization({
    org: {
      name: "Codeforge Labs",
      slug: "codeforge-labs",
      description: "A software development company (fictional).",
      autoAllocationEnabled: true,
    },
    plan: "PRO",
    members: [
      { key: "karan", user: u.karan, role: "ADMIN" },
      { key: "neha", user: u.neha, role: "EMPLOYEE" },
      { key: "arjun", user: u.arjun, role: "EMPLOYEE" },
      { key: "priya", user: u.priya, role: "EMPLOYEE" },
      { key: "vikram", user: u.vikram, role: "EMPLOYEE", isActive: false },
    ],
    customers: [
      { name: "Northwind Logistics", email: "it@northwind.test", phone: "+91 90000 20001", companyName: "Northwind Logistics", address: "Hitech City, Hyderabad" },
      { name: "Bluepeak Finance", email: "cto@bluepeak.test", companyName: "Bluepeak Finance" },
      { name: "Medicare Plus", email: "admin@medicareplus.test", phone: "+91 90000 20003", companyName: "Medicare Plus Clinics" },
      { name: "EduSpark", email: "founders@eduspark.test", companyName: "EduSpark Learning" },
      { name: "Old Client Co", email: "info@oldclient.test", companyName: "Old Client Co", archivedAt: daysFromNow(-10) },
    ],
    leads: [
      { name: "Farah Khan", email: "farah@retailhub.test", companyName: "RetailHub", source: "WEBSITE", priority: "HIGH", status: "NEW", assignedTo: "arjun" },
      { name: "Dev Patel", email: "dev@agrotech.test", companyName: "AgroTech", source: "REFERRAL", priority: "MEDIUM", status: "CONTACTED", assignedTo: "priya" },
      { name: "Leena George", phone: "+91 90000 30003", companyName: "TravelNest", source: "SOCIAL_MEDIA", priority: "MEDIUM", status: "QUALIFIED", assignedTo: "neha" },
      { name: "Sameer Gupta", email: "sameer@fleetgo.test", companyName: "FleetGo", source: "DIRECT", priority: "LOW", status: "NEW", assignedTo: "arjun" },
      { name: "Bluepeak Finance (lead)", email: "cto@bluepeak.test", companyName: "Bluepeak Finance", source: "REFERRAL", priority: "HIGH", status: "CONVERTED", assignedTo: "priya", convertedToCustomer: 1 },
      { name: "Anil Menon", phone: "+91 90000 30004", companyName: "Menon Exports", source: "OTHER", priority: "LOW", status: "LOST", assignedTo: "neha" },
      { name: "Riya Sen", email: "riya@cloudkitchen.test", companyName: "CloudKitchen", source: "WEBSITE", priority: "HIGH", status: "NEW" },
      { name: "Vivek Bose", email: "vivek@solargrid.test", companyName: "SolarGrid", source: "WEBSITE", priority: "MEDIUM", status: "NEW" },
    ],
    deals: [
      { customer: 0, assignedTo: "arjun", title: "Fleet tracking dashboard", amount: "450000.00", stage: "NEGOTIATION", expectedClosingDate: daysFromNow(10) },
      { customer: 1, assignedTo: "priya", title: "Loan origination portal", amount: "780000.00", stage: "WON", closedAt: daysFromNow(-15) },
      { customer: 2, assignedTo: "neha", title: "Patient booking app", amount: "320000.00", stage: "PROPOSAL", expectedClosingDate: daysFromNow(21) },
      { customer: 3, assignedTo: "arjun", title: "LMS customization", amount: "150000.00", stage: "CONTACTED" },
      { customer: 0, assignedTo: "priya", title: "Warehouse API integration", amount: "200000.00", stage: "WON", closedAt: daysFromNow(-50) },
      { customer: 2, assignedTo: "neha", title: "Analytics add-on", amount: "95000.00", stage: "LOST", closedAt: daysFromNow(-35) },
    ],
    tasks: [
      { assignedTo: "arjun", customer: 0, title: "Prepare final quote", dueDate: daysFromNow(3), reminderAt: daysFromNow(2) },
      { assignedTo: "priya", lead: 1, title: "Demo for AgroTech", dueDate: daysFromNow(1), status: "IN_PROGRESS" },
      { assignedTo: "neha", customer: 2, title: "Share proposal document", dueDate: daysFromNow(-2) },
    ],
  });

  console.log("Seed complete: 2 organizations, 7 users.");
  console.log(`All seed users share the demo password: ${SEED_PASSWORD}`);
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

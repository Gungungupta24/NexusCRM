// The production gate in front of the API (middleware/proxyGate.js). No database or Redis.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { createProxyGate, PROXY_SECRET_HEADER, requestIp } from "../src/middleware/proxyGate.js";

const SECRET = "s".repeat(40);

function appWith(secret) {
  const app = express();
  app.set("trust proxy", 2); // as in production
  app.use(createProxyGate(secret));
  app.get("/api/v1/health/live", (_req, res) => res.json({ ok: true }));
  app.get("/api/v1/whoami", (req, res) => res.json({ ip: requestIp(req), secretSeen: req.get(PROXY_SECRET_HEADER) ?? null }));
  app.use(errorHandler);
  return app;
}

describe("proxy gate", () => {
  const gated = appWith(SECRET);

  it("refuses direct requests: no secret, a wrong one, or one of another length", async () => {
    for (const value of [undefined, "s".repeat(39) + "x", "short"]) {
      const req = request(gated).get("/api/v1/whoami");
      const res = await (value === undefined ? req : req.set(PROXY_SECRET_HEADER, value));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("DIRECT_ACCESS_FORBIDDEN");
    }
  });

  it("lets the health checks of the hosting platform through without the secret", async () => {
    expect((await request(gated).get("/api/v1/health/live")).status).toBe(200);
  });

  it("behind the gate, counts the first X-Forwarded-For entry (the visitor, as Vercel sets it)", async () => {
    const res = await request(gated)
      .get("/api/v1/whoami")
      .set(PROXY_SECRET_HEADER, SECRET)
      .set("X-Forwarded-For", "203.0.113.7, 76.76.21.1, 104.23.1.1");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ip: "203.0.113.7", secretSeen: null }); // the secret goes no further
  });

  it("falls back to req.ip when the first entry is not an IP address", async () => {
    const res = await request(gated).get("/api/v1/whoami").set(PROXY_SECRET_HEADER, SECRET).set("X-Forwarded-For", "garbage, 76.76.21.1, 104.23.1.1");
    expect(res.body.ip).toBe("76.76.21.1"); // what Express's trust proxy picks
  });

  it("does nothing without a secret (development and tests): req.ip decides", async () => {
    const res = await request(appWith(undefined)).get("/api/v1/whoami").set("X-Forwarded-For", "203.0.113.7, 10.0.0.1");
    expect(res.status).toBe(200);
    expect(res.body.ip).toBe("203.0.113.7"); // trust proxy 2: socket + 10.0.0.1 trusted
  });
});

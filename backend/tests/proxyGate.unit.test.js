// The production gate in front of the API (middleware/proxyGate.js). No database or Redis.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { createProxyGate, forwardedFor, PROXY_SECRET_HEADER, requestIp } from "../src/middleware/proxyGate.js";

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

  it("behind the gate, counts the visitor from Forwarded; forged X-Forwarded-For and X-Vercel-Forwarded-For don't count", async () => {
    // As measured live: Vercel always writes Forwarded itself, but passes a forged X-Forwarded-For
    // or X-Vercel-Forwarded-For on unchanged.
    const res = await request(gated)
      .get("/api/v1/whoami")
      .set(PROXY_SECRET_HEADER, SECRET)
      .set("X-Forwarded-For", "9.9.9.1, 13.234.1.1, 172.70.1.1")
      .set("X-Vercel-Forwarded-For", "9.9.9.3")
      .set("Forwarded", "for=203.0.113.7;host=nexuscrm-api.onrender.com;proto=https");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ip: "203.0.113.7", secretSeen: null }); // the secret goes no further
  });

  it("ignores Forwarded on direct requests: they are refused before it is read", async () => {
    const res = await request(gated).get("/api/v1/whoami").set("Forwarded", "for=203.0.113.7");
    expect(res.status).toBe(403);
  });

  it("reads the for= address of the last Forwarded element, in the formats RFC 7239 allows", () => {
    expect(forwardedFor("for=203.0.113.7;host=x;proto=https")).toBe("203.0.113.7");
    expect(forwardedFor('For="203.0.113.7:4711"')).toBe("203.0.113.7");
    expect(forwardedFor('for="[2001:db8::1]:443"')).toBe("2001:db8::1");
    expect(forwardedFor("for=9.9.9.9, for=203.0.113.7")).toBe("203.0.113.7");
    expect(forwardedFor("proto=https;for=203.0.113.7")).toBe("203.0.113.7");
    for (const bad of [undefined, "", "for=unknown", "for=_hidden", "host=x;proto=https", "for=999.1.1.1"]) {
      expect(forwardedFor(bad)).toBeNull();
    }
  });

  it("falls back to req.ip when Forwarded is missing or not an address", async () => {
    const res = await request(gated).get("/api/v1/whoami").set(PROXY_SECRET_HEADER, SECRET).set("Forwarded", "for=unknown").set("X-Forwarded-For", "203.0.113.9, 10.0.0.1");
    expect(res.body.ip).toBe("203.0.113.9"); // trust proxy 2 in this test app
  });

  it("does nothing without a secret (development and tests): req.ip decides", async () => {
    const res = await request(appWith(undefined)).get("/api/v1/whoami").set("X-Forwarded-For", "203.0.113.7, 10.0.0.1");
    expect(res.status).toBe(200);
    expect(res.body.ip).toBe("203.0.113.7"); // trust proxy 2: socket + 10.0.0.1 trusted
  });
});

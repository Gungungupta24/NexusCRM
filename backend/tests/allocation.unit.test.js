// Pure rules: who gets the lead, and which IP a request counts for. No services needed.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/config/redis.js", () => ({ redis: {} }));
const { pickLeastLoaded } = await import("../src/modules/leads/allocation.service.js");
const { clientIp } = await import("../src/middleware/rateLimit.js");

const person = (id, activeLeads, day) => ({ id, activeLeads, joinedAt: new Date(Date.UTC(2026, 0, day)) });

describe("pickLeastLoaded", () => {
  it("prefers the fewest active leads", () => {
    expect(pickLeastLoaded([person("a", 3, 1), person("b", 1, 2), person("c", 2, 3)]).id).toBe("b");
  });
  it("breaks ties by join date, then by id, whatever the input order", () => {
    expect(pickLeastLoaded([person("a", 1, 5), person("b", 1, 2)]).id).toBe("b");
    expect(pickLeastLoaded([person("b", 1, 2), person("a", 1, 2)]).id).toBe("a");
    expect(pickLeastLoaded([person("a", 1, 2), person("b", 1, 2)]).id).toBe("a");
  });
  it("returns null when nobody is eligible", () => {
    expect(pickLeastLoaded([])).toBeNull();
  });
});

describe("clientIp", () => {
  it("keeps IPv4, unwraps mapped IPv4 and groups IPv6 by /64", () => {
    expect(clientIp("203.0.113.7")).toBe("203.0.113.7");
    expect(clientIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientIp("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientIp("2001:0db8:1:2:bbbb:c:d:e")).toBe("2001:db8:1:2::/64");
    expect(clientIp("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientIp("::1")).toBe("0:0:0:0::/64");
  });
});

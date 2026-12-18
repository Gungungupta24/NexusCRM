import { z } from "zod";

// An IANA zone name such as "Asia/Kolkata" or "UTC" (browsers send aliases like "Asia/Calcutta"
// too; PostgreSQL knows those as well). The pattern refuses offsets like "+05:30": PostgreSQL
// reads those POSIX-style, with the sign reversed.
const ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

function isKnownTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export const salesQuerySchema = z.object({
  timeZone: z
    .string()
    .max(64)
    .regex(ZONE_PATTERN, "Unknown time zone")
    .refine(isKnownTimeZone, "Unknown time zone")
    .default("UTC"),
});

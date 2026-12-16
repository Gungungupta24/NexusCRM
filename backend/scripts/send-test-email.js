// Checks the SMTP settings in .env by sending one real email:
//   npm run email:test -- you@example.com
import { emailEnabled, sendEmail } from "../src/config/mailer.js";

const to = process.argv[2];
if (!to?.includes("@")) {
  console.error("Usage: npm run email:test -- you@example.com");
  process.exit(1);
}
if (!emailEnabled) {
  console.error("SMTP_HOST is not set in backend/.env, so emails are turned off.");
  process.exit(1);
}
try {
  await sendEmail({ to, subject: "NexusCRM test email", text: "SMTP works. Task reminders can now be sent by email." });
  console.log("The mail server accepted the email. Check the inbox, and the spam folder.");
} catch (error) {
  // code and response only: enough to find the problem, without dumping the settings.
  console.error(`Sending failed: ${error.code ?? "ERROR"} ${error.response ?? error.message}`);
  process.exitCode = 1;
}

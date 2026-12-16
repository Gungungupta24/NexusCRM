// Outgoing email over SMTP (Nodemailer). Optional: check `emailEnabled` before sending.
import nodemailer from "nodemailer";
import { env } from "./env.js";

export const emailEnabled = Boolean(env.SMTP_HOST);

const transport = emailEnabled
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465, // TLS from the first byte; other ports upgrade with STARTTLS
      requireTLS: Boolean(env.SMTP_USER), // never send the password over an unencrypted connection
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
      // The defaults are minutes long; a hanging mail server must not block the worker.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    })
  : null;

// Plain text only, so user input (task titles, names) can't inject HTML into the email.
export async function sendEmail({ to, subject, text }) {
  // An address object, not a string: a string would be parsed and could hold several addresses.
  await transport.sendMail({ from: env.EMAIL_FROM, to: { name: "", address: to }, subject, text });
}

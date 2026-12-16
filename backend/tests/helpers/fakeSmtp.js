// Import this FIRST in tests about emails (before anything that loads config/env.js).
// A tiny SMTP server on this machine: the real Nodemailer code runs, but nothing leaves the
// computer. `emails` holds what was "sent"; set `smtp.reject` to make the server refuse emails.
import { createServer } from "node:net";

export const emails = [];
export const smtp = { reject: false };

const server = createServer((socket) => {
  let buffer = "";
  let message = null; // the email being received, while in DATA mode
  let recipients = [];
  const reply = (line) => socket.write(`${line}\r\n`);
  socket.setEncoding("utf8");
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\r\n")) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (message) {
        if (line === ".") {
          emails.push({ to: recipients, raw: message.join("\n") });
          [message, recipients] = [null, []];
          reply("250 queued");
        } else message.push(line);
        continue;
      }
      const command = line.split(" ")[0].toUpperCase();
      if (command === "RCPT") recipients.push(line.match(/<(.+)>/)[1]);
      if (command === "MAIL" && smtp.reject) reply("451 try again later");
      else if (command === "DATA") {
        message = [];
        reply("354 go ahead");
      } else if (command === "QUIT") socket.end("221 bye\r\n");
      else reply("250 ok");
    }
  });
  reply("220 fake.test ESMTP");
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
process.env.SMTP_HOST = "127.0.0.1";
process.env.SMTP_PORT = String(server.address().port);
process.env.SMTP_USER = "";
process.env.SMTP_PASSWORD = "";
process.env.EMAIL_FROM = "NexusCRM <no-reply@example.test>";

export const closeFakeSmtp = () => new Promise((resolve) => server.close(resolve));

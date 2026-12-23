// Render every transactional email with sample data into email-previews/ (gitignored).
// Run: npm run preview:emails   (Node 22.18+ / 23.6+ strips TypeScript types natively)
// Nothing is sent: a test sender captures each message.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as email from "../netlify/functions/_lib/email.ts";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "email-previews");
mkdirSync(out, { recursive: true });
const sent = [];
email.setEmailSenderForTests(async (p) => (sent.push(p), { sent: true }));

await email.sendWorkspaceInviteEmail({ to: "a@example.com", inviterName: "Maya", workspaceName: "Oak Block", role: "editor", acceptUrl: "https://corkfolk.com/accept-invite.html?token=sample" });
await email.sendStorySubmittedEmail({ to: "a@example.com", byline: "Samir", boardTitle: "Oak Block Stories", boardUrl: "https://corkfolk.com/b/oak-block" });
await email.sendNewStoryForReviewEmail({ to: "a@example.com", byline: "Samir", boardTitle: "Oak Block Stories", quote: "We planted twelve trees on the corner lot in 1998.", adminUrl: "https://corkfolk.com/b/oak-block/admin" });
await email.sendStoryPublishedEmail({ to: "a@example.com", byline: "Samir", boardTitle: "Oak Block Stories", boardUrl: "https://corkfolk.com/b/oak-block" });
await email.sendChangesRequestedEmail({ to: "a@example.com", byline: "Samir", boardTitle: "Oak Block Stories", note: "Could you add the neighborhood name to the place field?", submitUrl: "https://corkfolk.com/b/oak-block/submit" });
await email.sendStoryDeclinedEmail({ to: "a@example.com", byline: "Samir", boardTitle: "Oak Block Stories", reason: "This submission appears to be a duplicate of an existing story." });
await email.sendTakedownConfirmationEmail({ to: "a@example.com", boardTitle: "Oak Block Stories", status: "received" });
await email.sendTakedownConfirmationEmail({ to: "a@example.com", boardTitle: "Oak Block Stories", status: "completed" });
await email.sendTakedownNoticeToOwnerEmail({ to: "a@example.com", boardTitle: "Oak Block Stories", adminUrl: "https://corkfolk.com/b/oak-block/admin", reason: "Please remove my photo from the second story." });
await email.sendUsageAlertEmail({ to: "a@example.com", scopeLabel: "Oak Block Stories", metric: "stories", thresholdPct: 80, currentValue: 20, limitValue: 25 });
await email.sendUsageAlertEmail({ to: "a@example.com", scopeLabel: "Oak Block Stories", metric: "stories", thresholdPct: 100, currentValue: 25, limitValue: 25 });
await email.sendEarlyAccessConfirmationEmail({ to: "a@example.com", name: "Maya" });
await email.sendEarlyAccessInviteEmail({ to: "a@example.com", name: "Maya", signInUrl: "https://corkfolk.com/login.html" });

const links = [];
sent.forEach((m, i) => {
  const name = `${String(i + 1).padStart(2, "0")}-${m.template}`;
  writeFileSync(join(out, `${name}.html`), m.html);
  writeFileSync(join(out, `${name}.txt`), `Subject: ${m.subject}\n\n${m.text}`);
  links.push(`<li><a href="${name}.html">${m.subject}</a> (<a href="${name}.txt">text</a>)</li>`);
});
writeFileSync(join(out, "index.html"), `<!doctype html><meta charset="utf-8"><title>Email previews</title><ul>${links.join("")}</ul>`);
console.log(`Wrote ${sent.length} previews to ${out}/index.html`);

export interface EmailPayload {
  to: string;
  subject: string;
  text: string;
  html: string;
  template: string;
}

export interface EmailSendResult {
  sent: boolean;
  skipped?: boolean;
  id?: string;
  error?: string;
}

export type EmailSender = (payload: EmailPayload) => Promise<EmailSendResult>;

let testEmailSender: EmailSender | null = null;

export function setEmailSenderForTests(sender: EmailSender | null): void {
  testEmailSender = sender;
}

export function getAppBaseUrl(): string {
  const raw =
    process.env.ALLOWED_ORIGIN?.trim() ||
    process.env.URL?.trim() ||
    "https://corkfolk.com";
  return raw.replace(/\/+$/, "");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendTransactionalEmail(
  payload: EmailPayload
): Promise<EmailSendResult> {
  const to = String(payload.to || "").trim();
  if (!to) {
    return { sent: false, skipped: true, error: "Missing recipient" };
  }

  if (testEmailSender) {
    return testEmailSender({ ...payload, to });
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    console.info(`[email] RESEND_API_KEY not configured; skipping ${payload.template}`);
    return { sent: false, skipped: true };
  }

  const from =
    process.env.EMAIL_FROM?.trim() || "Corkfolk <noreply@corkfolk.com>";
  // Replies go to a real, monitored inbox instead of the no-reply sender.
  const replyTo = process.env.EMAIL_REPLY_TO?.trim() || "";

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!res.ok) {
      console.error(`[email] Provider error (${res.status}) for ${payload.template}`);
      return {
        sent: false,
        error: data.message || `Email provider returned ${res.status}`,
      };
    }

    return { sent: true, id: data.id };
  } catch (err) {
    console.error(`[email] Network error sending ${payload.template}`);
    return {
      sent: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

// ---------------------------------------------------------------------------
// Shared branded layout. Email-safe: tables, inline styles, explicit colours,
// no web fonts, no background images, no tracking pixels.
// ---------------------------------------------------------------------------

const C = {
  paper: "#FCFAF5",
  card: "#FFFFFF",
  ink: "#1E2A30",
  deep: "#0B4A5E",
  ocean: "#0E7490",
  muted: "#5B6A72",
  line: "#E7ECEE", // rgba(11,74,94,.1) flattened on white, for clients without rgba
};
const SERIF = "Georgia, 'Newsreader', 'Times New Roman', serif";
const SANS = "Arial, Helvetica, 'Inter', sans-serif";
export const EMAIL_LOGO_URL = "https://corkfolk.com/email/corkfolk-wordmark.png";
export const EMAIL_CONTACT = "corkfolk@someshbhardwaj.dev";
export const EMAIL_PRIVACY_URL = "https://corkfolk.com/privacy.html";
const TAGLINE = "Corkfolk, stories pinned where they happened";

export interface EmailLayoutOptions {
  preheader: string;
  heading: string;
  /** Already-safe HTML. Escape every dynamic value before building it. */
  bodyHtml: string;
  cta?: { label: string; url: string };
  /** Why the person got this email. Plain text; escaped here. */
  footerNote: string;
}

/** A paragraph of body copy. Pass already-escaped HTML. */
export function emailParagraph(html: string): string {
  return `<p style="margin:0 0 16px 0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.ink};">${html}</p>`;
}

/** A soft quoted box, e.g. for a reason someone gave. Pass already-escaped HTML. */
export function emailQuote(html: string): string {
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px 0;">` +
    `<tr><td style="padding:12px 16px;background-color:${C.paper};border-left:3px solid ${C.ocean};font-family:${SANS};font-size:15px;line-height:22px;color:${C.ink};">${html}</td></tr></table>`
  );
}

function strong(value: string): string {
  return `<strong style="color:${C.deep};">${escapeHtml(value)}</strong>`;
}

export function renderEmailLayout(opts: EmailLayoutOptions): string {
  const cta = opts.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px 0;">` +
      `<tr><td align="center" bgcolor="${C.ocean}" style="background-color:${C.ocean};border-radius:6px;padding:12px 24px;">` +
      `<a href="${escapeHtml(opts.cta.url)}" target="_blank" style="font-family:${SANS};font-size:16px;font-weight:bold;line-height:20px;color:#FFFFFF;text-decoration:none;display:inline-block;">${escapeHtml(opts.cta.label)}</a>` +
      `</td></tr></table>` +
      `<p style="margin:0 0 8px 0;font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">If the button does not work, copy this link into your browser:<br>` +
      `<a href="${escapeHtml(opts.cta.url)}" style="color:${C.ocean};word-break:break-all;">${escapeHtml(opts.cta.url)}</a></p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<title>${escapeHtml(opts.heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:${C.paper};color:${C.ink};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.paper};opacity:0;">${escapeHtml(opts.preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.paper}" style="background-color:${C.paper};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">
<tr><td align="left" style="padding:0 8px 20px 8px;">
<img src="${EMAIL_LOGO_URL}" width="160" height="40" alt="Corkfolk" style="display:block;border:0;outline:none;text-decoration:none;height:40px;width:160px;font-family:${SERIF};font-size:24px;color:${C.deep};">
</td></tr>
<tr><td bgcolor="${C.card}" style="background-color:${C.card};border:1px solid ${C.line};border-radius:10px;padding:32px;">
<h1 style="margin:0 0 20px 0;font-family:${SERIF};font-size:26px;line-height:32px;font-weight:normal;color:${C.deep};">${escapeHtml(opts.heading)}</h1>
${opts.bodyHtml}
${cta}
</td></tr>
<tr><td style="padding:24px 8px 0 8px;font-family:${SANS};font-size:12px;line-height:18px;color:${C.muted};">
<p style="margin:0 0 8px 0;font-family:${SERIF};font-size:14px;color:${C.deep};">${TAGLINE}</p>
<p style="margin:0 0 8px 0;">${escapeHtml(opts.footerNote)}</p>
<p style="margin:0;">Questions? Write to <a href="mailto:${EMAIL_CONTACT}" style="color:${C.ocean};">${EMAIL_CONTACT}</a>. <a href="${EMAIL_PRIVACY_URL}" style="color:${C.ocean};">Privacy</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Plain-text twin of the layout. */
export function renderEmailText(opts: {
  heading: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  footerNote: string;
}): string {
  const parts = [opts.heading, "", ...opts.paragraphs.flatMap((p) => [p, ""])];
  if (opts.cta) parts.push(`${opts.cta.label}: ${opts.cta.url}`, "");
  parts.push(
    "--",
    TAGLINE,
    opts.footerNote,
    `Questions? Write to ${EMAIL_CONTACT}`,
    `Privacy: ${EMAIL_PRIVACY_URL}`
  );
  return parts.join("\n") + "\n";
}

export async function sendWorkspaceInviteEmail(params: {
  to: string;
  inviterName: string;
  workspaceName: string;
  role: string;
  acceptUrl: string;
}): Promise<EmailSendResult> {
  const subject = `You're invited to ${params.workspaceName} on Corkfolk`;
  const heading = "You're invited";
  const cta = { label: "Accept the invite", url: params.acceptUrl };
  const footerNote = `You got this email because ${params.inviterName} invited this address to a Corkfolk workspace.`;
  const ignore = "Not expecting this? You can safely ignore it and nothing will change.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      `${params.inviterName} would like you to join "${params.workspaceName}" on Corkfolk as ${params.role}.`,
      ignore,
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `${params.inviterName} invited you to join ${params.workspaceName}.`,
    heading,
    bodyHtml: emailParagraph(
      `${strong(params.inviterName)} would like you to join ${strong(params.workspaceName)} on Corkfolk as ${strong(params.role)}.`
    ),
    cta,
    footerNote: `${footerNote} ${ignore}`,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "workspace-invite" });
}

export async function sendStoryPublishedEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  boardUrl: string;
}): Promise<EmailSendResult> {
  const subject = `Your story was published on ${params.boardTitle}`;
  const heading = "Your story is up";
  const cta = { label: "See it on the board", url: params.boardUrl };
  const footerNote = "You got this email because you shared a story on a Corkfolk board.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      `Hi ${params.byline},`,
      `Good news. Your story on "${params.boardTitle}" has been reviewed and is now pinned for everyone to read. Thank you for sharing it.`,
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `Your story on ${params.boardTitle} is now published.`,
    heading,
    bodyHtml:
      emailParagraph(`Hi ${escapeHtml(params.byline)},`) +
      emailParagraph(
        `Good news. Your story on ${strong(params.boardTitle)} has been reviewed and is now pinned for everyone to read. Thank you for sharing it.`
      ),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "story-published" });
}

export async function sendTakedownConfirmationEmail(params: {
  to: string;
  boardTitle: string;
  status: "received" | "completed";
  decision?: "hidden" | "kept" | "replied" | "removed";
  note?: string | null;
}): Promise<EmailSendResult> {
  const isCompleted = params.status === "completed";
  const decision = params.decision;
  const noteText = String(params.note || "").trim();

  let subject = `We received your edit or removal request for ${params.boardTitle}`;
  let heading = "We got your request";
  let lead = `Thanks for letting us know. We have passed your edit or removal request for "${params.boardTitle}" to the board owner. We aim to decide within 48 hours, and the story may be hidden straight away while we look.`;
  let leadHtml = `Thanks for letting us know. We have passed your edit or removal request for ${strong(params.boardTitle)} to the board owner. We aim to decide within 48 hours, and the story may be hidden straight away while we look.`;

  if (decision === "kept") {
    subject = `Update on your takedown request for ${params.boardTitle}`;
    heading = "Update on your request";
    lead = `A reviewer looked at your request for "${params.boardTitle}" and decided to keep the story.`;
    leadHtml = `A reviewer looked at your request for ${strong(params.boardTitle)} and decided to keep the story.`;
  } else if (decision === "replied") {
    subject = `Reply to your takedown request for ${params.boardTitle}`;
    heading = "Reply to your request";
    lead = `The board team sent a reply about your request for "${params.boardTitle}".`;
    leadHtml = `The board team sent a reply about your request for ${strong(params.boardTitle)}.`;
  } else if (isCompleted) {
    subject = `Your edit or removal request on ${params.boardTitle} is complete`;
    heading = "Your request is done";
    lead = `The edit or removal you asked for on "${params.boardTitle}" has been made.`;
    leadHtml = `The edit or removal you asked for on ${strong(params.boardTitle)} has been made.`;
  }

  const footerNote = "You got this email because you asked for a story to be edited or removed on Corkfolk.";
  const paragraphs = [lead];
  if (noteText) {
    paragraphs.push(`Note from the reviewer: ${noteText}`);
  }
  paragraphs.push("If anything still looks wrong, just reply or write to us.");

  const text = renderEmailText({
    heading,
    paragraphs,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: isCompleted
      ? `Your request for ${params.boardTitle} is complete.`
      : `Update on your request for ${params.boardTitle}.`,
    heading,
    bodyHtml:
      emailParagraph(leadHtml) +
      (noteText ? emailQuote(escapeHtml(noteText)) : "") +
      emailParagraph("If anything still looks wrong, just reply or write to us."),
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "takedown-confirmation" });
}

export async function sendTakedownNoticeToOwnerEmail(params: {
  to: string;
  boardTitle: string;
  adminUrl: string;
  reason: string;
}): Promise<EmailSendResult> {
  const subject = `Edit or removal request received for ${params.boardTitle}`;
  const heading = "Someone asked for a change";
  const cta = { label: "Review in Board admin", url: params.adminUrl };
  const footerNote = "You got this email because you look after this board on Corkfolk.";
  const please = "Please take a look soon. The person who asked is waiting to hear back.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      `Someone has asked for a story on "${params.boardTitle}" to be edited or removed.`,
      `Their reason: ${params.reason}`,
      please,
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `A story on ${params.boardTitle} needs your review.`,
    heading,
    bodyHtml:
      emailParagraph(`Someone has asked for a story on ${strong(params.boardTitle)} to be edited or removed. Here is their reason:`) +
      emailQuote(escapeHtml(params.reason)) +
      emailParagraph(please),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "takedown-owner-notice" });
}

export async function sendUsageAlertEmail(params: {
  to: string;
  scopeLabel: string;
  metric: string;
  thresholdPct: number;
  currentValue: number;
  limitValue: number;
}): Promise<EmailSendResult> {
  const pctLabel = params.thresholdPct >= 100 ? "100% limit reached" : `${params.thresholdPct}% usage alert`;
  const subject = `Corkfolk ${pctLabel}: ${params.scopeLabel}`;
  const full = params.thresholdPct >= 100;
  const heading = full ? "You've reached your limit" : "Heads up on usage";
  const pct = Number(params.thresholdPct);
  const counts = `${Number(params.currentValue)} of ${Number(params.limitValue)}`;
  const footerNote = "You got this email because you manage this workspace or board on Corkfolk.";
  const next = "You can check usage any time in your workspace or board admin.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      `${params.scopeLabel} has used ${pct}% of its ${params.metric} limit (${counts}).`,
      next,
    ],
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `${params.scopeLabel} is at ${pct}% of its ${params.metric} limit.`,
    heading,
    bodyHtml:
      emailParagraph(
        `${strong(params.scopeLabel)} has used <strong>${pct}%</strong> of its ${escapeHtml(params.metric)} limit (${counts}).`
      ) + emailParagraph(next),
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "usage-alert" });
}

export async function sendStorySubmittedEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  boardUrl: string;
}): Promise<EmailSendResult> {
  const subject = `We got your story for ${params.boardTitle}`;
  const heading = "Story received";
  const cta = { label: "View the board", url: params.boardUrl };
  const footerNote = `You got this email because you submitted a story to ${params.boardTitle} on Corkfolk.`;
  const text = renderEmailText({
    heading,
    paragraphs: [
      `Hi ${params.byline},`,
      `Thank you for sharing your story for "${params.boardTitle}".`,
      "An editor will review it before it goes up on the board. We will email you again once it is published or if anything needs a quick tweak.",
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `Thanks for sharing your story for ${params.boardTitle}.`,
    heading,
    bodyHtml:
      emailParagraph(`Hi ${escapeHtml(params.byline)},`) +
      emailParagraph(`Thank you for sharing your story for ${strong(params.boardTitle)}.`) +
      emailParagraph(
        "An editor will review it before it goes up on the board. We will email you again once it is published or if anything needs a quick tweak."
      ),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "story-submitted" });
}

export async function sendNewStoryForReviewEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  quote: string;
  adminUrl: string;
}): Promise<EmailSendResult> {
  const subject = `New story waiting for review on ${params.boardTitle}`;
  const heading = "New story to review";
  const cta = { label: "Review in Board admin", url: params.adminUrl };
  const footerNote = `You got this email because you are an Owner or Editor of ${params.boardTitle} on Corkfolk.`;
  const text = renderEmailText({
    heading,
    paragraphs: [
      `${params.byline} shared a new story for "${params.boardTitle}".`,
      `"${params.quote}"`,
      "Open Board admin to approve it, ask for changes, or decline it.",
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `${params.byline} submitted a story on ${params.boardTitle}.`,
    heading,
    bodyHtml:
      emailParagraph(`${strong(params.byline)} shared a new story for ${strong(params.boardTitle)}.`) +
      emailQuote(escapeHtml(params.quote)) +
      emailParagraph("Open Board admin to approve it, ask for changes, or decline it."),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "new-story-for-review" });
}

export async function sendChangesRequestedEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  note: string;
  storyUrl?: string;
}): Promise<EmailSendResult> {
  const subject = `A quick edit is needed for your story on ${params.boardTitle}`;
  const heading = "Changes requested";
  const cta = params.storyUrl ? { label: "View your story", url: params.storyUrl } : undefined;
  const footerNote = `You got this email because you submitted a story to ${params.boardTitle} on Corkfolk.`;
  const noteText = params.note.trim() || "An editor asked for a small update before publishing.";
  const replyLine = params.storyUrl
    ? "Use the link below to open your story and make the change. It will go back to the editors for another look."
    : "Reply to this email with your updated wording or details, and an editor will update your submission.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      `Hi ${params.byline},`,
      `An editor looked at your story for "${params.boardTitle}" and asked for a small change before it goes live:`,
      noteText,
      replyLine,
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `An editor asked for a small change to your story on ${params.boardTitle}.`,
    heading,
    bodyHtml:
      emailParagraph(`Hi ${escapeHtml(params.byline)},`) +
      emailParagraph(
        `An editor looked at your story for ${strong(params.boardTitle)} and asked for a small change before it goes live:`
      ) +
      emailQuote(escapeHtml(noteText)) +
      emailParagraph(replyLine),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "changes-requested" });
}

export async function sendStoryDeclinedEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  reason?: string;
  storyUrl?: string;
}): Promise<EmailSendResult> {
  const subject = `Update on your story for ${params.boardTitle}`;
  const heading = "Your story was not published";
  const footerNote = `You got this email because you submitted a story to ${params.boardTitle} on Corkfolk.`;
  const reasonText = (params.reason || "").trim();
  const paragraphs = [
    `Hi ${params.byline},`,
    `Thank you for taking the time to share your story for "${params.boardTitle}". The board editors decided not to publish this submission.`,
  ];
  if (reasonText) paragraphs.push(`Note from the editor: ${reasonText}`);
  const followUp = params.storyUrl
    ? "You can still open your story with the link below. If you have questions, just reply to this email."
    : "If you have questions, just reply to this email.";
  paragraphs.push(followUp);
  const cta = params.storyUrl ? { label: "View your story", url: params.storyUrl } : undefined;

  const text = renderEmailText({
    heading,
    paragraphs,
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: `Update on your story submission for ${params.boardTitle}.`,
    heading,
    bodyHtml:
      emailParagraph(`Hi ${escapeHtml(params.byline)},`) +
      emailParagraph(
        `Thank you for taking the time to share your story for ${strong(params.boardTitle)}. The board editors decided not to publish this submission.`
      ) +
      (reasonText ? emailQuote(escapeHtml(reasonText)) : "") +
      emailParagraph(escapeHtml(followUp)),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "story-declined" });
}

export async function sendEarlyAccessConfirmationEmail(params: {
  to: string;
  name?: string | null;
}): Promise<EmailSendResult> {
  const subject = "You're on the Corkfolk early access list";
  const heading = "We saved your spot";
  const greeting = params.name?.trim() ? `Hi ${params.name.trim()},` : "Hi there,";
  const footerNote = "You got this email because you asked for early access on corkfolk.com.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      greeting,
      "Thanks for asking for early access to Corkfolk. We are letting a small number of groups in at a time and will send your invite as soon as a spot opens.",
      "If you did not request this, you can safely ignore this email.",
    ],
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: "Thanks for asking for early access to Corkfolk.",
    heading,
    bodyHtml:
      emailParagraph(escapeHtml(greeting)) +
      emailParagraph(
        "Thanks for asking for early access to Corkfolk. We are letting a small number of groups in at a time and will send your invite as soon as a spot opens."
      ) +
      emailParagraph("If you did not request this, you can safely ignore this email."),
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "early-access-confirmation" });
}

export async function sendEarlyAccessInviteEmail(params: {
  to: string;
  name?: string | null;
  signInUrl: string;
}): Promise<EmailSendResult> {
  const subject = "You're invited to the Corkfolk beta";
  const heading = "Welcome to Corkfolk";
  const greeting = params.name?.trim() ? `Hi ${params.name.trim()},` : "Hi there,";
  const cta = { label: "Sign in to Corkfolk", url: params.signInUrl };
  const footerNote = "You got this email because you requested early access to Corkfolk.";
  const text = renderEmailText({
    heading,
    paragraphs: [
      greeting,
      "You're invited to the Corkfolk beta. Sign in with this email address to get started.",
      "Not expecting this? You can safely ignore this email.",
    ],
    cta,
    footerNote,
  });
  const html = renderEmailLayout({
    preheader: "You're invited to the Corkfolk beta.",
    heading,
    bodyHtml:
      emailParagraph(escapeHtml(greeting)) +
      emailParagraph(escapeHtml("You're invited to the Corkfolk beta. Sign in with this email address to get started.")) +
      emailParagraph("Not expecting this? You can safely ignore this email."),
    cta,
    footerNote,
  });

  return sendTransactionalEmail({ to: params.to, subject, text, html, template: "early-access-invite" });
}

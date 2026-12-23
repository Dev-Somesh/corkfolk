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

function escapeHtml(value: string): string {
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

export async function sendWorkspaceInviteEmail(params: {
  to: string;
  inviterName: string;
  workspaceName: string;
  role: string;
  acceptUrl: string;
}): Promise<EmailSendResult> {
  const subject = `You're invited to ${params.workspaceName} on Corkfolk`;
  const text =
    `${params.inviterName} invited you to join "${params.workspaceName}" as ${params.role} on Corkfolk.\n\n` +
    `Accept your invite: ${params.acceptUrl}\n\n` +
    `If you weren't expecting this invite, you can ignore this email.`;
  const html =
    `<p><strong>${escapeHtml(params.inviterName)}</strong> invited you to join <strong>${escapeHtml(params.workspaceName)}</strong> as <strong>${escapeHtml(params.role)}</strong> on Corkfolk.</p>` +
    `<p><a href="${escapeHtml(params.acceptUrl)}">Accept invite</a></p>` +
    `<p style="color:#5b6a72;font-size:13px">If you weren't expecting this invite, you can ignore this email.</p>`;

  return sendTransactionalEmail({
    to: params.to,
    subject,
    text,
    html,
    template: "workspace-invite",
  });
}

export async function sendStoryPublishedEmail(params: {
  to: string;
  byline: string;
  boardTitle: string;
  boardUrl: string;
}): Promise<EmailSendResult> {
  const subject = `Your story was published on ${params.boardTitle}`;
  const text =
    `Hi ${params.byline},\n\n` +
    `Good news: your story on "${params.boardTitle}" has been reviewed and published.\n\n` +
    `View the board: ${params.boardUrl}\n`;
  const html =
    `<p>Hi ${escapeHtml(params.byline)},</p>` +
    `<p>Good news: your story on <strong>${escapeHtml(params.boardTitle)}</strong> has been reviewed and published.</p>` +
    `<p><a href="${escapeHtml(params.boardUrl)}">View the board</a></p>`;

  return sendTransactionalEmail({
    to: params.to,
    subject,
    text,
    html,
    template: "story-published",
  });
}

export async function sendTakedownConfirmationEmail(params: {
  to: string;
  boardTitle: string;
  status: "received" | "completed";
}): Promise<EmailSendResult> {
  const isCompleted = params.status === "completed";
  const subject = isCompleted
    ? `Your edit or removal request on ${params.boardTitle} is complete`
    : `We received your edit or removal request for ${params.boardTitle}`;
  const text = isCompleted
    ? `Your requested edit or removal on "${params.boardTitle}" has been completed.\n`
    : `We received your edit or removal request for "${params.boardTitle}". The board owner has been notified and will review it promptly.\n`;
  const html = isCompleted
    ? `<p>Your requested edit or removal on <strong>${escapeHtml(params.boardTitle)}</strong> has been completed.</p>`
    : `<p>We received your edit or removal request for <strong>${escapeHtml(params.boardTitle)}</strong>. The board owner has been notified and will review it promptly.</p>`;

  return sendTransactionalEmail({
    to: params.to,
    subject,
    text,
    html,
    template: "takedown-confirmation",
  });
}

export async function sendTakedownNoticeToOwnerEmail(params: {
  to: string;
  boardTitle: string;
  adminUrl: string;
  reason: string;
}): Promise<EmailSendResult> {
  const subject = `Edit or removal request received for ${params.boardTitle}`;
  const text =
    `Someone submitted an edit or removal request for a story on "${params.boardTitle}".\n\n` +
    `Reason: ${params.reason}\n\n` +
    `Review in Board admin: ${params.adminUrl}\n`;
  const html =
    `<p>Someone submitted an edit or removal request for a story on <strong>${escapeHtml(params.boardTitle)}</strong>.</p>` +
    `<p><strong>Reason:</strong> ${escapeHtml(params.reason)}</p>` +
    `<p><a href="${escapeHtml(params.adminUrl)}">Review in Board admin</a></p>`;

  return sendTransactionalEmail({
    to: params.to,
    subject,
    text,
    html,
    template: "takedown-owner-notice",
  });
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
  const text =
    `${params.scopeLabel} has reached ${params.thresholdPct}% of its ${params.metric} limit ` +
    `(${params.currentValue} / ${params.limitValue}).\n\n` +
    `Open your workspace or board admin to review usage.\n`;
  const html =
    `<p><strong>${escapeHtml(params.scopeLabel)}</strong> has reached <strong>${params.thresholdPct}%</strong> of its ${escapeHtml(params.metric)} limit (${params.currentValue} / ${params.limitValue}).</p>` +
    `<p>Open your workspace or board admin to review usage.</p>`;

  return sendTransactionalEmail({
    to: params.to,
    subject,
    text,
    html,
    template: "usage-alert",
  });
}

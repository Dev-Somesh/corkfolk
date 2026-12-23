import { afterEach, describe, expect, it } from "vitest";
import {
  sendStoryPublishedEmail,
  sendTakedownConfirmationEmail,
  sendTakedownNoticeToOwnerEmail,
  sendUsageAlertEmail,
  sendWorkspaceInviteEmail,
  setEmailSenderForTests,
  type EmailPayload,
} from "../netlify/functions/_lib/email";

describe("G1: Transactional email provider & templates", () => {
  const savedKey = process.env.RESEND_API_KEY;

  afterEach(() => {
    setEmailSenderForTests(null);
    if (savedKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = savedKey;
  });

  it("skips gracefully without throwing when RESEND_API_KEY is unset", async () => {
    delete process.env.RESEND_API_KEY;
    const res = await sendWorkspaceInviteEmail({
      to: "alex@example.com",
      inviterName: "Sam",
      workspaceName: "Harborview",
      role: "editor",
      acceptUrl: "https://corkfolk.com/workspace.html",
    });
    expect(res.sent).toBe(false);
    expect(res.skipped).toBe(true);
  });

  it("formats workspace invite, story published, takedown confirmation, and usage alert emails", async () => {
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (payload) => {
      sent.push(payload);
      return { sent: true, id: `msg-${sent.length}` };
    });

    await sendWorkspaceInviteEmail({
      to: "invitee@example.com",
      inviterName: "Maya",
      workspaceName: "Oak Block",
      role: "editor",
      acceptUrl: "https://corkfolk.com/accept-invite.html?token=abc",
    });
    await sendStoryPublishedEmail({
      to: "author@example.com",
      byline: "Samir",
      boardTitle: "Oak Block Stories",
      boardUrl: "https://corkfolk.com/b/oak-block",
    });
    await sendTakedownConfirmationEmail({
      to: "requester@example.com",
      boardTitle: "Oak Block Stories",
      status: "received",
    });
    await sendTakedownNoticeToOwnerEmail({
      to: "owner@example.com",
      boardTitle: "Oak Block Stories",
      adminUrl: "https://corkfolk.com/b/oak-block/admin",
      reason: "Please remove my photo",
    });
    await sendUsageAlertEmail({
      to: "owner@example.com",
      scopeLabel: "Oak Block Stories",
      metric: "stories",
      thresholdPct: 80,
      currentValue: 20,
      limitValue: 25,
    });

    expect(sent.map((m) => m.template)).toEqual([
      "workspace-invite",
      "story-published",
      "takedown-confirmation",
      "takedown-owner-notice",
      "usage-alert",
    ]);
    expect(sent[0].text).toContain("accept-invite.html?token=abc");
    expect(sent[1].subject).toContain("Oak Block Stories");
    expect(sent[2].subject).toContain("Oak Block Stories");
    expect(sent[3].text).toContain("Please remove my photo");
    expect(sent[4].subject).toContain("80% usage alert");
  });
});

import { afterEach, describe, expect, it } from "vitest";
import {
  sendStoryPublishedEmail,
  sendTakedownNoticeToOwnerEmail,
  sendWorkspaceInviteEmail,
  setEmailSenderForTests,
  type EmailPayload,
} from "../netlify/functions/_lib/email";

function capture() {
  const sent: EmailPayload[] = [];
  setEmailSenderForTests(async (p) => {
    sent.push(p);
    return { sent: true };
  });
  return sent;
}

describe("Branded email layout", () => {
  afterEach(() => setEmailSenderForTests(null));

  it("escapes dynamic values so names cannot inject HTML", async () => {
    const sent = capture();
    await sendWorkspaceInviteEmail({
      to: "a@example.com",
      inviterName: "<script>alert(1)</script>",
      workspaceName: '"><img src=x onerror=alert(1)>',
      role: "editor",
      acceptUrl: 'https://corkfolk.com/accept?x="><b>',
    });
    await sendTakedownNoticeToOwnerEmail({
      to: "o@example.com",
      boardTitle: "Board",
      adminUrl: "https://corkfolk.com/admin",
      reason: "<script>steal()</script>",
    });
    for (const m of sent) {
      expect(m.html).not.toContain("<script>");
      expect(m.html).not.toContain("<img src=x");
    }
    expect(sent[0].html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(sent[0].html).not.toContain('x="><b>');
    expect(sent[1].html).toContain("&lt;script&gt;steal()&lt;/script&gt;");
  });

  it("uses the shared layout with logo, button, footer and a plain-text twin", async () => {
    const sent = capture();
    await sendStoryPublishedEmail({
      to: "a@example.com",
      byline: "Samir",
      boardTitle: "Oak Block Stories",
      boardUrl: "https://corkfolk.com/b/oak-block",
    });
    const { html, text } = sent[0];
    expect(html).toContain('src="https://corkfolk.com/email/corkfolk-wordmark.png"');
    expect(html).toContain('alt="Corkfolk"');
    expect(html).toContain('bgcolor="#0E7490"');
    expect(html).toContain("Corkfolk, stories pinned where they happened");
    expect(html).toContain("mailto:corkfolk@someshbhardwaj.dev");
    expect(html).toContain("https://corkfolk.com/privacy.html");
    expect(html).not.toContain("—");
    expect(text).toContain("https://corkfolk.com/b/oak-block");
    expect(text).toContain("Hi Samir,");
    expect(text).not.toContain("<");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { sendWorkspaceInviteEmail } from "../netlify/functions/_lib/email";

const saved = { ...process.env };
const invite = {
  to: "alex@example.com",
  inviterName: "Sam",
  workspaceName: "Harborview",
  role: "editor",
  acceptUrl: "https://corkfolk.com/accept-invite.html",
};

function mockResend() {
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ id: "msg-1" }), { status: 200 });
  }));
  return calls;
}

describe("Email reply-to", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...saved };
  });

  it("sends reply_to when EMAIL_REPLY_TO is set", async () => {
    process.env.RESEND_API_KEY = "test-key";
    process.env.EMAIL_FROM = "Corkfolk <hello@corkfolk.com>";
    process.env.EMAIL_REPLY_TO = "corkfolk@someshbhardwaj.dev";
    const calls = mockResend();
    const res = await sendWorkspaceInviteEmail(invite);
    expect(res.sent).toBe(true);
    expect(calls[0].from).toBe("Corkfolk <hello@corkfolk.com>");
    expect(calls[0].reply_to).toBe("corkfolk@someshbhardwaj.dev");
  });

  it("omits reply_to when EMAIL_REPLY_TO is unset", async () => {
    process.env.RESEND_API_KEY = "test-key";
    delete process.env.EMAIL_REPLY_TO;
    const calls = mockResend();
    await sendWorkspaceInviteEmail(invite);
    expect("reply_to" in calls[0]).toBe(false);
  });
});

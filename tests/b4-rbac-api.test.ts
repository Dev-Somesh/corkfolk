import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import {
  setDbPoolForTests,
  type DbClient,
  type DbPoolLike,
} from "../netlify/functions/_lib/db";
import { FREE_TIER_LIMITS } from "../netlify/functions/_lib/entitlements";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import boardsCreateHandler from "../netlify/functions/boards-create";
import boardsGetHandler from "../netlify/functions/boards-get";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import workspaceInvitesHandler from "../netlify/functions/workspace-invites";
import workspacesHandler from "../netlify/functions/workspaces";

const ctx = {} as Context;
const WS_ID = "40000000-0000-4000-8000-000000000001";
const BOARD_ID = "10000000-0000-4000-8000-000000000001";

function createMockDb() {
  const now = new Date().toISOString();
  const state = {
    accounts: [
      { user_id: "owner-1", email: "owner@example.com", display_name: "Owner", plan_tier: "free", status: "active", last_active_at: now, created_at: now, updated_at: now },
      { user_id: "admin-1", email: "admin1@example.com", display_name: "Admin 1", plan_tier: "free", status: "active", last_active_at: now, created_at: now, updated_at: now },
      { user_id: "admin-2", email: "admin2@example.com", display_name: "Admin 2", plan_tier: "free", status: "active", last_active_at: now, created_at: now, updated_at: now },
      { user_id: "contrib-1", email: "contrib@example.com", display_name: "Contrib", plan_tier: "free", status: "active", last_active_at: now, created_at: now, updated_at: now },
      { user_id: "viewer-1", email: "viewer@example.com", display_name: "Viewer", plan_tier: "free", status: "active", last_active_at: now, created_at: now, updated_at: now },
    ],
    workspaces: [
      { id: WS_ID, name: "Harborview", slug: "harborview", owner_user_id: "owner-1", plan_key: "free", status: "active", is_personal: false, grace_until: null, created_at: now },
    ],
    workspace_members: [
      { workspace_id: WS_ID, user_id: "owner-1", role: "owner", invited_by: "owner-1", created_at: now },
      { workspace_id: WS_ID, user_id: "admin-1", role: "admin", invited_by: "owner-1", created_at: now },
      { workspace_id: WS_ID, user_id: "admin-2", role: "admin", invited_by: "owner-1", created_at: now },
      { workspace_id: WS_ID, user_id: "contrib-1", role: "contributor", invited_by: "owner-1", created_at: now },
      { workspace_id: WS_ID, user_id: "viewer-1", role: "viewer", invited_by: "owner-1", created_at: now },
    ],
    boards: [
      {
        id: BOARD_ID,
        slug: "harbor-stories",
        title: "Harbor Stories",
        tagline: "Stories",
        story_noun: "story",
        template_key: "community",
        visibility: "unlisted",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        workspace_id: WS_ID,
        created_by: "owner-1",
        created_at: now,
        updated_at: now,
      },
    ],
    board_members: [
      { board_id: BOARD_ID, user_id: "owner-1", role: "owner" },
    ],
    board_roles: [
      { board_id: BOARD_ID, slug: "member", label: "Member", plural: "Members", form_label: null, icon: "✦", tone: 0, sort_order: 0 },
    ],
    stories: [
      { id: "st-1", board_id: BOARD_ID, role_slug: "member", status: "published", created_by: "contrib-1" },
    ],
    audit_log: [] as any[],
  };

  const client: DbClient = {
    async query(sql: string, params: unknown[] = []) {
      const q = sql.replace(/\s+/g, " ").trim();

      if (/^BEGIN|^COMMIT|^ROLLBACK|^SET LOCAL/i.test(q)) {
        return { rows: [], rowCount: 0 } as any;
      }
      if (/FROM public\.accounts WHERE user_id = \$1/i.test(q)) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? [acc] : [], rowCount: acc ? 1 : 0 } as any;
      }
      if (/INSERT INTO public\.accounts/i.test(q)) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? [acc] : [], rowCount: acc ? 1 : 0 } as any;
      }
      if (/FROM public\.staff_users/i.test(q)) {
        return { rows: [], rowCount: 0 } as any;
      }
      if (/SELECT status FROM public\.workspaces WHERE id = \$1/i.test(q)) {
        const ws = state.workspaces.find((w) => w.id === params[0]);
        return { rows: ws ? [{ status: ws.status }] : [], rowCount: ws ? 1 : 0 } as any;
      }
      if (/SELECT id FROM public\.workspaces WHERE owner_user_id = \$1 AND is_personal = true/i.test(q)) {
        const ws = state.workspaces.find((w) => w.owner_user_id === params[0] && w.is_personal);
        return { rows: ws ? [{ id: ws.id }] : [], rowCount: ws ? 1 : 0 } as any;
      }
      if (/SELECT wm\.role, w\.status AS workspace_status/i.test(q)) {
        const ws = state.workspaces.find((w) => w.id === params[0]);
        const mem = state.workspace_members.find((m) => m.workspace_id === params[0] && m.user_id === params[1]);
        if (!ws || !mem) return { rows: [], rowCount: 0 } as any;
        return { rows: [{ role: mem.role, workspace_status: ws.status }], rowCount: 1 } as any;
      }
      if (/FROM public\.workspaces w JOIN public\.workspace_members wm/i.test(q)) {
        const ws = state.workspaces.find((w) => w.id === params[0] || w.slug === params[0]);
        const mem = ws ? state.workspace_members.find((m) => m.workspace_id === ws.id && m.user_id === params[1]) : null;
        if (!ws || !mem) return { rows: [], rowCount: 0 } as any;
        return { rows: [{ ...ws, my_role: mem.role }], rowCount: 1 } as any;
      }
      if (/SELECT role FROM public\.workspace_members WHERE workspace_id = \$1.*AND user_id = \$2/i.test(q)) {
        const mem = state.workspace_members.find((m) => m.workspace_id === params[0] && m.user_id === params[1]);
        return { rows: mem ? [{ role: mem.role }] : [], rowCount: mem ? 1 : 0 } as any;
      }
      if (/FROM public\.boards b JOIN public\.accounts a/i.test(q)) {
        const b = state.boards.find((x) => x.slug === params[0]);
        if (!b) return { rows: [], rowCount: 0 } as any;
        return { rows: [{ ...b, owner_status: "active" }], rowCount: 1 } as any;
      }
      if (/SELECT b\.id, b\.slug, b\.status, b\.created_by, a\.status AS owner_status FROM public\.boards b/i.test(q)) {
        const b = state.boards.find((x) => x.slug === params[0]);
        if (!b) return { rows: [], rowCount: 0 } as any;
        return { rows: [{ id: b.id, slug: b.slug, status: b.status, created_by: b.created_by, owner_status: "active" }], rowCount: 1 } as any;
      }
      if (/FROM public\.boards b LEFT JOIN public\.board_members bm/i.test(q)) {
        const b = state.boards.find((x) => x.slug === params[0]);
        if (!b) return { rows: [], rowCount: 0 } as any;
        const bm = state.board_members.find((m) => m.board_id === b.id && m.user_id === params[1]);
        return { rows: [{ ...b, member_role: bm?.role ?? null, owner_status: "active" }], rowCount: 1 } as any;
      }
      if (/UPDATE public\.stories SET status = 'archived'/i.test(q)) {
        let count = 0;
        for (const s of state.stories) {
          if (s.created_by === params[1]) {
            s.status = "archived";
            count++;
          }
        }
        return { rows: [], rowCount: count } as any;
      }
      if (/DELETE FROM public\.workspace_members/i.test(q)) {
        const before = state.workspace_members.length;
        state.workspace_members = state.workspace_members.filter(
          (m) => !(m.workspace_id === params[0] && m.user_id === params[1])
        );
        return { rows: [], rowCount: before - state.workspace_members.length } as any;
      }
      if (/SELECT id, (?:slug, )?(?:status, )?workspace_id FROM public\.boards WHERE slug = \$1/i.test(q)) {
        const b = state.boards.find((x) => x.slug === params[0]);
        return { rows: b ? [{ id: b.id, slug: b.slug, status: b.status, workspace_id: b.workspace_id }] : [], rowCount: b ? 1 : 0 } as any;
      }
      if (/SELECT role FROM public\.board_members WHERE board_id = \$1 AND user_id = \$2/i.test(q)) {
        const bm = state.board_members.find((m) => m.board_id === params[0] && m.user_id === params[1]);
        return { rows: bm ? [{ role: bm.role }] : [], rowCount: bm ? 1 : 0 } as any;
      }
      if (/UPDATE public\.boards SET/i.test(q)) {
        const b = state.boards.find((x) => x.id === params[0]);
        if (!b) return { rows: [], rowCount: 0 } as any;
        if (q.includes("status = $2")) b.status = String(params[1]) as any;
        return { rows: [b], rowCount: 1 } as any;
      }
      if (/SELECT slug, label, plural, form_label, icon, tone, sort_order FROM public\.board_roles/i.test(q)) {
        return { rows: state.board_roles.filter((r) => r.board_id === params[0]), rowCount: 1 } as any;
      }
      if (/INSERT INTO public\.audit_log/i.test(q)) {
        state.audit_log.push(params);
        return { rows: [], rowCount: 1 } as any;
      }
      if (/DELETE FROM public\.boards WHERE id = \$1/i.test(q)) {
        const before = state.boards.length;
        state.boards = state.boards.filter((b) => b.id !== params[0]);
        return { rows: [], rowCount: before - state.boards.length } as any;
      }
      if (/FROM public\.plan_entitlements/i.test(q) || /FROM public\.usage_counters/i.test(q)) {
        return { rows: [{ limit_value: FREE_TIER_LIMITS.boards, value: 0 }], rowCount: 1 } as any;
      }
      return { rows: [], rowCount: 0 } as any;
    },
    release() {},
  };

  const pool: DbPoolLike = {
    async connect() {
      return client;
    },
    async query(sql: string, params?: unknown[]) {
      return client.query(sql, params);
    },
  };

  return { state, pool };
}

describe("B4 API RBAC & lifecycle rules", () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
    setDbPoolForTests(mock.pool);
    setRateLimiterForTests(async () => ({ allowed: true, count: 1, limit: 100 }));
    setTurnstileVerifierForTests(async () => true);
    setJwtVerifierForTests(async (token: string) => {
      const userMap: Record<string, { sub: string; email: string; email_verified: boolean; name: string }> = {
        "tok-owner": { sub: "owner-1", email: "owner@example.com", email_verified: true, name: "Owner" },
        "tok-admin": { sub: "admin-1", email: "admin1@example.com", email_verified: true, name: "Admin 1" },
        "tok-contrib": { sub: "contrib-1", email: "contrib@example.com", email_verified: true, name: "Contrib" },
        "tok-viewer": { sub: "viewer-1", email: "viewer@example.com", email_verified: true, name: "Viewer" },
      };
      if (!userMap[token]) throw new Error("Invalid token");
      return userMap[token];
    });
  });

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(null);
    resetRateLimitsForTests();
  });

  it("Admin cannot change another Admin's role", async () => {
    const res = await workspacesHandler(
      new Request(`https://corkfolk.test/api/workspaces/${WS_ID}/members/admin-2`, {
        method: "PATCH",
        headers: {
          Authorization: "Bearer tok-admin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ role: "viewer" }),
      }),
      ctx
    );
    expect(res.status).toBe(403);
  });

  it("Contributor cannot invite a member by email or link", async () => {
    const res = await workspaceInvitesHandler(
      new Request(`https://corkfolk.test/api/workspaces/${WS_ID}/invites`, {
        method: "POST",
        headers: {
          Authorization: "Bearer tok-contrib",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "newbie@example.com", role: "viewer" }),
      }),
      ctx
    );
    expect(res.status).toBe(403);
  });

  it("Viewer cannot create a board in a workspace", async () => {
    const res = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok-viewer",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          slug: "viewer-attempt-board",
          title: "Viewer Attempt",
          workspaceId: WS_ID,
        }),
      }),
      ctx
    );
    expect(res.status).toBe(403);
  });

  it("Admin can archive a board, but only Owner can delete a board", async () => {
    const archiveRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer tok-admin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "archived" }),
      }),
      ctx
    );
    expect(archiveRes.status).toBe(200);
    expect(mock.state.boards[0].status).toBe("archived");

    const ownerDeleteNoConfirm = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        method: "DELETE",
        headers: {
          Authorization: "Bearer tok-owner",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmSlug: "wrong-slug" }),
      }),
      ctx
    );
    expect(ownerDeleteNoConfirm.status).toBe(400);

    const adminDeleteRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        method: "DELETE",
        headers: {
          Authorization: "Bearer tok-admin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmSlug: "harbor-stories" }),
      }),
      ctx
    );
    expect(adminDeleteRes.status).toBe(403);
    expect(mock.state.boards.length).toBe(1);

    const ownerDeleteRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        method: "DELETE",
        headers: {
          Authorization: "Bearer tok-owner",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirmSlug: "harbor-stories" }),
      }),
      ctx
    );
    expect(ownerDeleteRes.status).toBe(200);
    expect(mock.state.boards.length).toBe(0);
  });

  it("Admin cannot lift a board suspension (403)", async () => {
    mock.state.boards[0].status = "suspended";
    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer tok-admin",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "active" }),
      }),
      ctx
    );
    expect(res.status).toBe(403);
    expect(mock.state.boards[0].status).toBe("suspended");
  });

  it("Archived board is 404 to public, visible to members, and refuses submissions", async () => {
    mock.state.boards[0].status = "archived";

    const publicRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories"),
      ctx
    );
    expect(publicRes.status).toBe(404);

    const memberRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories", {
        headers: { Authorization: "Bearer tok-viewer" },
      }),
      ctx
    );
    expect(memberRes.status).toBe(200);
    expect(memberRes.headers.get("Cache-Control")).toBe("private, no-store");

    const submitRes = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/harbor-stories/stories", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok-owner",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Archived board test quote",
          byline: "Tester",
          placeName: "Lisbon",
          region: "Europe",
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true,
            personConsentStatus: "yes",
          },
        }),
      }),
      ctx
    );
    expect(submitRes.status).toBe(403);
  });

  it("boards-create without workspaceId still checks personal workspace plan policy", async () => {
    mock.state.workspaces.push({
      id: "40000000-0000-4000-8000-000000000099",
      name: "Personal",
      slug: "personal-owner",
      owner_user_id: "owner-1",
      plan_key: "free",
      status: "read_only",
      is_personal: true,
      grace_until: null,
      created_at: new Date().toISOString(),
    });
    mock.state.workspace_members.push({
      workspace_id: "40000000-0000-4000-8000-000000000099",
      user_id: "owner-1",
      role: "owner",
      invited_by: "owner-1",
      created_at: new Date().toISOString(),
    });

    const res = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok-owner",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          slug: "read-only-personal-board",
          title: "Read Only Personal",
        }),
      }),
      ctx
    );
    expect(res.status).toBe(403);
  });

  it("Removing a member rejects storyAction=delete (400) and supports storyAction=archive", async () => {
    const badRes = await workspacesHandler(
      new Request(
        `https://corkfolk.test/api/workspaces/${WS_ID}/members/contrib-1?storyAction=delete`,
        {
          method: "DELETE",
          headers: { Authorization: "Bearer tok-owner" },
        }
      ),
      ctx
    );
    expect(badRes.status).toBe(400);

    const res = await workspacesHandler(
      new Request(
        `https://corkfolk.test/api/workspaces/${WS_ID}/members/contrib-1?storyAction=archive`,
        {
          method: "DELETE",
          headers: { Authorization: "Bearer tok-owner" },
        }
      ),
      ctx
    );
    expect(res.status).toBe(200);
    expect(mock.state.stories[0].status).toBe("archived");
  });
});

import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setStorageAdapterForTests, type StorageAdapter } from "../netlify/functions/_lib/storage";
import { runCleanupMedia } from "../netlify/functions/cleanup-media";
import meHandler, {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from "../netlify/functions/me";

const ctx = {} as Context;

describe("G3, G4 & G8: Account export/deletion, Terms acceptance, and ip_hash retention", () => {
  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setStorageAdapterForTests(null);
  });

  it("G4: returns needsTermsAcceptance=true until current Terms & Privacy versions are accepted", async () => {
    setJwtVerifierForTests(async () => ({
      sub: "user-1",
      email: "user@example.com",
      email_verified: true,
      name: "User",
    }));

    let termsVersion: string | null = null;
    let privacyVersion: string | null = null;
    let termsAcceptedAt: string | null = null;

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "user-1",
                  email: "user@example.com",
                  display_name: "User",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                  created_at: "2026-12-19T00:00:00Z",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("SELECT terms_version, privacy_version, terms_accepted_at")) {
            return {
              rows: [
                {
                  terms_version: termsVersion,
                  privacy_version: privacyVersion,
                  terms_accepted_at: termsAcceptedAt,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.accounts SET terms_version")) {
            termsVersion = String(params[1]);
            privacyVersion = String(params[2]);
            termsAcceptedAt = new Date().toISOString();
            return {
              rows: [
                {
                  terms_version: termsVersion,
                  privacy_version: privacyVersion,
                  terms_accepted_at: termsAcceptedAt,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const beforeRes = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(beforeRes.status).toBe(200);
    const beforeData = (await beforeRes.json()) as { needsTermsAcceptance: boolean };
    expect(beforeData.needsTermsAcceptance).toBe(true);

    const badAccept = await meHandler(
      new Request("https://corkfolk.test/api/me/accept-terms", {
        method: "POST",
        headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ termsVersion: "old", privacyVersion: "old" }),
      }),
      ctx
    );
    expect(badAccept.status).toBe(409);

    const okAccept = await meHandler(
      new Request("https://corkfolk.test/api/me/accept-terms", {
        method: "POST",
        headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
        body: JSON.stringify({
          termsVersion: CURRENT_TERMS_VERSION,
          privacyVersion: CURRENT_PRIVACY_VERSION,
        }),
      }),
      ctx
    );
    expect(okAccept.status).toBe(200);

    const afterRes = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    const afterData = (await afterRes.json()) as { needsTermsAcceptance: boolean };
    expect(afterData.needsTermsAcceptance).toBe(false);
  });

  it("G3: exports account data, blocks deletion if user owns a shared workspace, and deletes solo account + purges media + audit-logs", async () => {
    setJwtVerifierForTests(async () => ({
      sub: "user-1",
      email: "user@example.com",
      email_verified: true,
      name: "User",
    }));

    const deletedKeys: string[] = [];
    setStorageAdapterForTests({
      createSignedUploadUrl: async () => ({ url: "", expiresAt: "" }),
      getObjectBuffer: async () => Buffer.alloc(0),
      putPublicObject: async () => "",
      deleteObjects: async (keys) => {
        deletedKeys.push(...keys);
      },
    } as StorageAdapter);

    let hasSharedWorkspace = true;
    const auditActions: string[] = [];

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "user-1",
                  email: "user@example.com",
                  display_name: "User",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                  created_at: "2026-12-19T00:00:00Z",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.workspaces w JOIN public.workspace_members wm")) {
            return { rows: [{ id: "ws-1", name: "Personal", slug: "personal" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.boards WHERE created_by = $1")) {
            return { rows: [{ id: "b-1", slug: "my-board", title: "My Board" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.stories s JOIN public.boards b")) {
            return { rows: [], rowCount: 0 };
          }
          if (s.includes("WHERE w.owner_user_id = $1 AND EXISTS")) {
            return {
              rows: hasSharedWorkspace ? ([{ id: "ws-shared", name: "Shared" }] as unknown as T[]) : [],
              rowCount: hasSharedWorkspace ? 1 : 0,
            };
          }
          if (s.includes("FROM public.story_media sm JOIN public.boards b")) {
            return {
              rows: [{ raw_key: null, display_key: "public/b1/m1/display.webp", thumb_key: "public/b1/m1/thumb.webp" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("INSERT INTO public.platform_audit_log")) {
            auditActions.push(String(params[0] ?? "account.deleted"));
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const exportRes = await meHandler(
      new Request("https://corkfolk.test/api/me/export", {
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(exportRes.status).toBe(200);
    const exportData = (await exportRes.json()) as { ownedBoards: unknown[]; workspaces: unknown[] };
    expect(exportData.workspaces).toHaveLength(1);
    expect(exportData.ownedBoards).toHaveLength(1);

    const blockedDelete = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        method: "DELETE",
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(blockedDelete.status).toBe(409);

    hasSharedWorkspace = false;
    const okDelete = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        method: "DELETE",
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(okDelete.status).toBe(200);
    expect(deletedKeys).toEqual(["public/b1/m1/display.webp", "public/b1/m1/thumb.webp"]);
    expect(auditActions).toHaveLength(1);
  });

  it("G8: scheduled daily cleanup anonymises ip_hash on consent_records, early_access_signups, and takedown_requests after 12 months", async () => {
    const queries: string[] = [];
    const mockDb: DbClient = {
      async query<T extends Record<string, unknown>>(sql: string) {
        queries.push(sql.replace(/\s+/g, " ").trim());
        return { rows: [] as T[], rowCount: 0 };
      },
    };
    const mockStorage = { deleteObjects: async () => {} } as unknown as StorageAdapter;

    await runCleanupMedia(mockDb, mockStorage);

    expect(queries.some((q) => q.includes("UPDATE public.consent_records SET ip_hash = NULL"))).toBe(true);
    expect(queries.some((q) => q.includes("UPDATE public.early_access_signups SET ip_hash = NULL"))).toBe(true);
    expect(queries.some((q) => q.includes("UPDATE public.takedown_requests SET ip_hash = NULL"))).toBe(true);
  });
});

import fs from "node:fs";
import path from "node:path";
import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import boardsGetHandler from "../netlify/functions/boards-get";

const ctx = {} as Context;

describe("A2: Unlisted share links via get_board_by_slug RPC", () => {
  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
  });

  it("loads an unlisted board via get_board_by_slug($1) even when direct table RLS returns 0 rows, and forces allowIndexing=false", async () => {
    const queries: Array<{ sql: string; params?: unknown[] }> = [];

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params?: unknown[]) {
          queries.push({ sql, params });

          if (sql.includes("public.get_board_by_slug($1)")) {
            if (params?.[0] === "my-unlisted-board") {
              return {
                rows: [
                  {
                    data: {
                      board: {
                        id: "10000000-0000-4000-8000-000000000099",
                        slug: "my-unlisted-board",
                        title: "Unlisted Share Board",
                        tagline: "shared by exact link",
                        story_noun: "story",
                        template_key: "community",
                        visibility: "unlisted",
                        status: "active",
                        allow_indexing: true,
                        map_active_label: "Has stories",
                        map_inactive_label: "No stories yet",
                      },
                      roles: [
                        {
                          slug: "member",
                          label: "Member",
                          plural: "Members",
                          form_label: null,
                          icon: "✦",
                          tone: 0,
                          sort_order: 0,
                        },
                      ],
                      stories: [
                        {
                          id: "30000000-0000-4000-8000-000000000099",
                          role_slug: "member",
                          quote: "Unlisted published quote",
                          teaser: "Unlisted teaser",
                          full_story: "Unlisted full story",
                          byline: "Alex",
                          place_name: "Cork",
                          country_name: "Ireland",
                          country_iso: "IE",
                          region: "Europe",
                          lat: 51.8985,
                          lng: -8.4756,
                          external_img: null,
                          photo_caption: "Cork harbour",
                          youtube_id: null,
                          card_shape: "shape-notebook",
                          card_tape: "t0",
                          card_width: 240,
                          display_url: "https://cdn.corkfolk.test/display.webp",
                          thumb_url: "https://cdn.corkfolk.test/thumb.webp",
                        },
                      ],
                    },
                  } as unknown as T,
                ],
                rowCount: 1,
              };
            }
            return { rows: [{ data: null } as unknown as T], rowCount: 1 };
          }

          // Simulate RLS blocking direct table SELECT for unlisted/private boards
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/my-unlisted-board"),
      ctx
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.board.slug).toBe("my-unlisted-board");
    expect(body.board.visibility).toBe("unlisted");
    expect(body.board.allowIndexing).toBe(false);
    expect(body.board.roles).toHaveLength(1);
    expect(body.program.Ireland.stories).toHaveLength(1);
    expect(body.program.Ireland.stories[0].img).toBe(
      "https://cdn.corkfolk.test/display.webp"
    );
    expect(body.program.Ireland.stories[0].thumb).toBe(
      "https://cdn.corkfolk.test/thumb.webp"
    );

    const rpcCall = queries.find((q) => q.sql.includes("get_board_by_slug"));
    expect(rpcCall?.params).toEqual(["my-unlisted-board"]);
    // Should not fall back to direct table queries when RPC succeeds
    expect(queries.some((q) => q.sql.includes("FROM public.boards"))).toBe(false);
  });

  it("returns 404 when get_board_by_slug($1) returns null and direct RLS query returns 0 rows", async () => {
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("public.get_board_by_slug($1)")) {
            return { rows: [{ data: null } as unknown as T], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-or-missing"),
      ctx
    );
    expect(res.status).toBe(404);
  });

  it("0003_unlisted_board_rpc.sql defines SECURITY DEFINER get_board_by_slug with strict filters and zero PII leakage", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../db/migrations/0003_unlisted_board_rpc.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.get_board_by_slug(p_slug text)");
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = public");
    expect(sql).toContain("b.slug = p_slug");
    expect(sql).toContain("b.visibility IN ('public', 'unlisted')");
    expect(sql).toContain("b.status = 'active'");
    expect(sql).toContain("s.status = 'published'");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.get_board_by_slug(text) TO corkfolk_app");

    expect(sql).not.toContain("consent_records");
    expect(sql).not.toContain("ip_hash");
    expect(sql).not.toContain("contact_email");
    expect(sql).not.toContain("audit_log");
    expect(sql).not.toContain("platform_alerts");
    expect(sql).not.toContain("invite_links");
  });
});

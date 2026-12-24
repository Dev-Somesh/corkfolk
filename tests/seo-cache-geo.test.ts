import fs from "node:fs";
import path from "node:path";
import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import boardsGetHandler from "../netlify/functions/boards-get";

const ctx = {} as Context;
const rootDir = process.cwd();

function readRootFile(relPath: string): string {
  return fs.readFileSync(path.resolve(rootDir, relPath), "utf8");
}

describe("G1: Public board CDN caching & immutable asset cache headers", () => {
  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
  });

  it("sets public SWR Cache-Control for public boards", async () => {
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("public.get_board_by_slug($1)")) {
            return {
              rows: [
                {
                  data: {
                    board: {
                      id: "10000000-0000-4000-8000-000000000001",
                      slug: "public-board",
                      title: "Public Board",
                      tagline: "stories, pinned where they happened",
                      story_noun: "story",
                      template_key: "community",
                      visibility: "public",
                      status: "active",
                      allow_indexing: true,
                      map_active_label: "Has stories",
                      map_inactive_label: "No stories yet",
                    },
                    roles: [],
                    stories: [],
                  },
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/public-board"),
      ctx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=0, must-revalidate"
    );
    expect(res.headers.get("netlify-cdn-cache-control")).toBe(
      "public, durable, max-age=60, stale-while-revalidate=300"
    );
    expect(res.headers.get("netlify-cache-tag")).toBe(
      "board-10000000-0000-4000-8000-000000000001"
    );
  });

  it("strictly enforces private, no-store Cache-Control for unlisted boards", async () => {
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("public.get_board_by_slug($1)")) {
            return {
              rows: [
                {
                  data: {
                    board: {
                      id: "10000000-0000-4000-8000-000000000002",
                      slug: "unlisted-board",
                      title: "Unlisted Board",
                      tagline: "shared by exact link",
                      story_noun: "story",
                      template_key: "community",
                      visibility: "unlisted",
                      status: "active",
                      allow_indexing: false,
                      map_active_label: "Has stories",
                      map_inactive_label: "No stories yet",
                    },
                    roles: [],
                    stories: [],
                  },
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/unlisted-board"),
      ctx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("strictly enforces private, no-store Cache-Control for private boards", async () => {
    setJwtVerifierForTests(async () => ({
      sub: "user-1",
      email: "owner@corkfolk.test",
      email_verified: true,
      name: "Owner",
    }));

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("set_config")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "user-1",
                  email: "owner@corkfolk.test",
                  display_name: "Owner",
                  company_name: null,
                  plan_tier: "free",
                  status: "active",
                  billing_ref: null,
                  max_boards: null,
                  max_stories_per_board: null,
                  max_media_per_board: null,
                  max_storage_bytes: null,
                  max_editors_per_board: null,
                  last_active_at: new Date().toISOString(),
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("public.get_board_by_slug($1)")) {
            return { rows: [{ data: null } as unknown as T], rowCount: 1 };
          }
          if (sql.includes("FROM public.boards b")) {
            return {
              rows: [
                {
                  id: "10000000-0000-4000-8000-000000000003",
                  slug: "private-board",
                  title: "Private Board",
                  tagline: "members only",
                  story_noun: "story",
                  template_key: "family",
                  visibility: "private",
                  status: "active",
                  allow_indexing: false,
                  map_active_label: "Has stories",
                  map_inactive_label: "No stories yet",
                  owner_status: "active",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.board_members")) {
            return { rows: [{ role: "owner" } as unknown as T], rowCount: 1 };
          }
          if (sql.includes("FROM public.board_roles")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM public.stories")) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-board", {
        headers: { Authorization: "Bearer valid-token" },
      }),
      ctx
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("configures immutable Cache-Control headers for /assets/* and /vendor/* in netlify.toml while keeping existing headers", () => {
    const toml = readRootFile("netlify.toml");

    expect(toml).toMatch(
      /\[\[headers\]\]\s*for\s*=\s*"\/assets\/\*"\s*\[headers\.values\]\s*Cache-Control\s*=\s*"public, max-age=31536000, immutable"/
    );
    expect(toml).toMatch(
      /\[\[headers\]\]\s*for\s*=\s*"\/vendor\/\*"\s*\[headers\.values\]\s*Cache-Control\s*=\s*"public, max-age=31536000, immutable"/
    );
    expect(toml).toContain('Strict-Transport-Security = "max-age=31536000; includeSubDomains"');
    expect(toml).toContain('X-Robots-Tag = "noindex"');
    // /api/boards/:slug is routed by boards-get's own config.path, not a netlify.toml rewrite.
    expect(toml).not.toContain('to = "/.netlify/functions/boards-get"');
    expect(readRootFile("netlify/functions/boards-get.ts")).toContain('path: "/api/boards/:slug"');
  });
});

describe("G3, G4 & G5: GoatCounter events, SEO metadata, robots, sitemap, and llms.txt", () => {
  it("defines public/llms.txt and public/llms-full.txt accurately with no em dashes", () => {
    const llms = readRootFile("public/llms.txt");
    const llmsFull = readRootFile("public/llms-full.txt");

    for (const doc of [llms, llmsFull]) {
      expect(doc).toContain("# Corkfolk");
      expect(doc).toContain("https://corkfolk.com/");
      expect(doc).toContain("https://corkfolk.com/board.html");
      expect(doc).toContain("https://corkfolk.com/map.html");
      expect(doc).toContain("https://corkfolk.com/guide.html");
      expect(doc).toContain("https://corkfolk.com/privacy.html");
      expect(doc).toContain("https://corkfolk.com/terms.html");
      expect(doc.toLowerCase()).toContain("consent");
      expect(doc.toLowerCase()).toContain("early access");
      expect(doc).toContain("EXIF");
      expect(doc).not.toContain("—");
      expect(doc).not.toContain("&mdash;");
    }
    expect(llms).toContain("https://corkfolk.com/llms-full.txt");
  });

  it("configures public/robots.txt for /, AI crawlers, and private/admin disallow rules", () => {
    const robots = readRootFile("public/robots.txt");

    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Allow: /");
    expect(robots).toContain("Sitemap: https://corkfolk.com/sitemap.xml");

    for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"]) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }

    for (const disallowed of [
      "/admin.html",
      "/superadmin",
      "/login.html",
      "/create.html",
      "/submit.html",
      "/api/",
    ]) {
      expect(robots).toContain(`Disallow: ${disallowed}`);
    }
  });

  it("includes all six public pages in public/sitemap.xml", () => {
    const sitemap = readRootFile("public/sitemap.xml");

    for (const loc of [
      "https://corkfolk.com/",
      "https://corkfolk.com/board.html",
      "https://corkfolk.com/map.html",
      "https://corkfolk.com/guide.html",
      "https://corkfolk.com/privacy.html",
      "https://corkfolk.com/terms.html",
    ]) {
      expect(sitemap).toContain(`<loc>${loc}</loc>`);
    }
  });

  it("adds per-page SEO tags, keeps noindex, and adds JSON-LD on public pages", () => {
    const pages = [
      { file: "board.html", url: "https://corkfolk.com/board.html", jsonLdType: '"WebApplication"' },
      { file: "map.html", url: "https://corkfolk.com/map.html", jsonLdType: '"WebApplication"' },
      { file: "guide.html", url: "https://corkfolk.com/guide.html", jsonLdType: '"HowTo"' },
      { file: "privacy.html", url: "https://corkfolk.com/privacy.html", jsonLdType: null },
      { file: "terms.html", url: "https://corkfolk.com/terms.html", jsonLdType: null },
    ];

    for (const page of pages) {
      const html = readRootFile(page.file);
      expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html).toContain(`<link rel="canonical" href="${page.url}" />`);
      expect(html).toContain('property="og:title"');
      expect(html).toContain('property="og:description"');
      expect(html).toContain(`<meta property="og:url" content="${page.url}" />`);
      expect(html).toContain('<meta property="og:image" content="https://corkfolk.com/og-image.jpg" />');
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
      if (page.jsonLdType) {
        expect(html).toContain('type="application/ld+json"');
        expect(html).toContain(page.jsonLdType);
      }
      expect(html).not.toContain("—");
      expect(html).not.toContain("&mdash;");
    }
  });

  it("wires GoatCounter cookieless funnel events on index.html, create.js, and submit.js", () => {
    const indexHtml = readRootFile("index.html");
    const createJs = readRootFile("src/pages/create.js");
    const submitJs = readRootFile("src/pages/submit.js");

    expect(indexHtml).toContain("early-access-submit");
    expect(indexHtml).toContain("demo-board-open");
    expect(indexHtml).toContain("demo-map-open");
    expect(createJs).toContain("board-create");
    expect(submitJs).toContain("story-submit");
  });
});

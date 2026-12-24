import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

async function loadPlaywright() {
  return await import("playwright");
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

function resolveDistFile(pathname) {
  let clean = decodeURIComponent(pathname.split("?")[0]);
  if (clean === "/") clean = "/index.html";
  else if (clean === "/superadmin") clean = "/superadmin.html";
  else if (/^\/b\/[^/]+\/map\/?$/.test(clean)) clean = "/map.html";
  else if (/^\/b\/[^/]+\/submit(\/[^/]+)?\/?$/.test(clean)) clean = "/submit.html";
  else if (/^\/b\/[^/]+\/admin\/?$/.test(clean)) clean = "/admin.html";
  else if (/^\/b\/[^/]+\/?$/.test(clean)) clean = "/board.html";

  const candidate = path.resolve(DIST_DIR, "." + clean);
  if (!candidate.startsWith(DIST_DIR)) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  return null;
}

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const filePath = resolveDistFile(req.url || "/");
      if (!filePath) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

function makeMockSession(email = "host@corkfolk.test") {
  return JSON.stringify({
    access_token: "mock.jwt.token",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "u-host-1", email, name: "Host User" },
  });
}

async function runSmoke() {
  if (!fs.existsSync(path.join(DIST_DIR, "board.html"))) {
    console.log("[smoke] dist/ missing, running npm run build...");
    execSync("npm run build", { cwd: ROOT_DIR, stdio: "inherit" });
  }

  const { chromium } = await loadPlaywright();
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  const mockBoardPayload = {
    board: {
      slug: "harbor-voices",
      title: "Harbor Voices",
      tagline: "stories pinned by neighbors",
      storyNoun: "story",
      template: "community",
      visibility: "public",
      allowIndexing: false,
      mapActiveLabel: "Has stories",
      mapInactiveLabel: "No stories yet",
      roles: [
        { id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 },
        { id: "volunteer", slug: "volunteer", label: "Volunteer", plural: "Volunteers", icon: "🤝", tone: 1 },
      ],
    },
    program: {
      Portugal: {
        label: "Portugal",
        iso: "620",
        region: "Europe",
        lat: 38.7223,
        lng: -9.1393,
        coords: [-9.1393, 38.7223],
        stories: [
          {
            id: "30000000-0000-4000-8000-000000000001",
            role: "member",
            q: "Baking bread before sunrise at the harbor",
            text: "Every morning at 5am the ovens warm the street.",
            full: "Every morning at 5am the ovens warm the street and neighbors gather.",
            by: "Ada K.",
            place: "Lisbon",
            country: "Portugal",
            iso: "620",
            region: "Europe",
            coords: [-9.1393, 38.7223],
            img: "",
            thumb: "",
            cap: "",
            video: "",
            shape: "shape-notebook",
            tape: "t0",
            cardWidth: 240,
          },
        ],
      },
    },
  };

  async function attachGuards(page, { allowFileModuleMissing = false } = {}) {
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (
          allowFileModuleMissing &&
          (text.includes("ERR_FILE_NOT_FOUND") ||
            text.includes("from origin 'null' has been blocked by CORS policy") ||
            text === "Failed to load resource: net::ERR_FAILED")
        ) {
          return;
        }
        consoleErrors.push(text);
      }
    });

    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (
        url.startsWith("https://fonts.googleapis.com/") ||
        url.startsWith("https://fonts.gstatic.com/") ||
        url.startsWith("https://gc.zgo.at/")
      ) {
        return route.fulfill({ status: 200, contentType: "text/css", body: "" });
      }
      return route.continue();
    });

    return { pageErrors, consoleErrors };
  }

  try {
    // 1. file:// demo mode for board.html and map.html
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page, {
        allowFileModuleMissing: true,
      });

      const boardFileUrl = pathToFileURL(path.join(ROOT_DIR, "board.html")).href;
      await page.goto(boardFileUrl, { waitUntil: "load" });
      await page.waitForSelector(".frame-wrap");
      const cardCount = await page.locator(".frame-wrap").count();
      assert.ok(cardCount > 0, "file:// board.html must render demo cards");
      await page.locator("#btnPauseSway").click();
      await page.locator(".frame-wrap").first().click({ force: true });
      await page.waitForSelector("#modal[open]");
      await page.locator("#mClose").click();
      assert.equal(pageErrors.length, 0, `file:// board.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `file:// board.html consoleErrors: ${consoleErrors.join("; ")}`);

      const mapFileUrl = pathToFileURL(path.join(ROOT_DIR, "map.html")).href;
      await page.goto(mapFileUrl, { waitUntil: "load" });
      await page.waitForSelector("svg#map path.country");
      const servedCount = await page.locator("svg#map path.country.served").count();
      assert.ok(servedCount > 0, "file:// map.html must highlight served countries");
      await page.locator("#btnHowTo").click();
      await page.waitForSelector("#helpPanel[open]");
      await page.locator("#dismissHelp").click();
      assert.equal(pageErrors.length, 0, `file:// map.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `file:// map.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS file:// demo mode (board.html & map.html)");
    }

    // 2. HTTP dist/ board.html (demo + live mode)
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/boards/harbor-voices") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(mockBoardPayload),
          });
        }
        return route.fulfill({ status: 404, body: "{}" });
      });

      // Demo mode over HTTP
      await page.goto(`${baseUrl}/board.html`, { waitUntil: "networkidle" });
      await page.waitForSelector("main#main-content");
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector(".frame-wrap");

      // Pin a story in demo mode
      await page.locator("#btnPin").click();
      await page.waitForSelector("#pinModal[open]");
      await page.locator("#pmQuote").fill("A fresh demo story pinned in smoke test");
      await page.locator("#pmName").fill("Sam R.");
      await page.locator("#pmLocation").fill("Kyoto, Japan");
      await page.locator("#pmSubmit").click();
      await page.locator("#pinModal").waitFor({ state: "hidden" });

      // Live mode over HTTP (/b/harbor-voices)
      await page.goto(`${baseUrl}/b/harbor-voices`, { waitUntil: "networkidle" });
      await page.waitForSelector(".frame-wrap");
      const titleText = await page.locator("#boardTitleText").textContent();
      assert.match(titleText || "", /Harbor Voices/);
      await page.locator("#btnPauseSway").click();
      await page.locator(".frame-wrap").first().click({ force: true });
      await page.waitForSelector("#modal[open]");
      assert.equal(
        await page.locator("#mActions").isVisible(),
        false,
        "Public viewer must not see edit/delete controls in live mode"
      );
      await page.locator("#mClose").click();

      assert.equal(pageErrors.length, 0, `board.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `board.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS board.html (HTTP demo & live)");
    }

    // 3. HTTP dist/ map.html (live mode)
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      await page.route("**/api/boards/harbor-voices", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(mockBoardPayload),
        });
      });

      await page.goto(`${baseUrl}/b/harbor-voices/map`, { waitUntil: "networkidle" });
      await page.waitForSelector("main#main-content");
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector("svg#map path.country.served");
      await page.locator("#btnHowTo").click();
      await page.waitForSelector("#helpPanel[open]");
      await page.locator("#dismissHelp").click();

      assert.equal(pageErrors.length, 0, `map.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `map.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS map.html (HTTP live)");
    }

    // 4. login.html
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      await page.goto(`${baseUrl}/login.html?next=/create.html`, {
        waitUntil: "networkidle",
      });
      assert.equal(await page.locator("main#main-content").count(), 1);
      assert.equal(await page.locator("h1").count(), 1);
      const configNoticeVisible = await page.locator("#configNotice").isVisible();
      const loginEmailVisible = await page.locator("#loginEmail").isVisible();
      assert.equal(configNoticeVisible || loginEmailVisible, true);
      if (loginEmailVisible) {
        await page.locator("#loginEmail").fill("not-an-email");
        await page.locator("#magicSubmitBtn").click();
        const ariaInvalid = await page.locator("#loginEmail").getAttribute("aria-invalid");
        assert.equal(ariaInvalid, "true");
      }

      assert.equal(pageErrors.length, 0, `login.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `login.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS login.html");
    }

    // 5. create.html
    {
      const context = await browser.newContext();
      await context.addInitScript((sess) => {
        localStorage.setItem("corkfolk.auth.session", sess);
      }, makeMockSession());
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      let createdPayload = null;
      await page.route("**/api/me", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            account: { userId: "u-host-1", email: "host@corkfolk.test", displayName: "Host User", isSuperAdmin: false },
            activeWorkspace: { id: "ws-1", name: "Personal", slug: "personal", role: "owner", isPersonal: true },
          }),
        });
      });
      await page.route("**/api/workspaces", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ workspaces: [{ id: "ws-1", name: "Personal", is_personal: true }] }),
        });
      });

      await page.route("**/api/boards", async (route) => {
        if (route.request().method() === "POST") {
          createdPayload = JSON.parse(route.request().postData() || "{}");
          return route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              board: { id: "b-1", slug: createdPayload.slug, title: createdPayload.title },
            }),
          });
        }
        return route.continue();
      });

      await page.route("**/api/boards/*/admin/stories", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            board: { id: "b-1", slug: "harborview-stories", title: "Harborview Stories", visibility: "unlisted", roles: [] },
            roles: [],
            members: [],
            stories: [],
            invites: [],
            quota: {
              stories: { used: 0, limit: 25, pct: 0 },
              media: { used: 0, limit: 25, pct: 0 },
              storageBytes: { used: 0, limit: 26214400, pct: 0 },
              editors: { used: 0, limit: 2, pct: 0 },
              warning80: false,
            },
            quotaWarning: false,
            alerts: [],
          }),
        });
      });

      await page.route("**/api/boards/*/members", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ members: [], editorCount: 0, maxEditors: 2 }),
        });
      });

      await page.goto(`${baseUrl}/create.html`, { waitUntil: "networkidle" });
      assert.equal(await page.locator("main#main-content").count(), 1);
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector("#createBoardForm:not([hidden])");

      await page.locator("#boardTitle").fill("Harborview Stories!");
      const autoSlug = await page.locator("#boardSlug").inputValue();
      assert.equal(autoSlug, "harborview-stories");

      await Promise.all([
        page.waitForURL("**/b/harborview-stories/admin**"),
        page.locator("#createSubmitBtn").click(),
      ]);
      assert.equal(createdPayload.slug, "harborview-stories");

      assert.equal(pageErrors.length, 0, `create.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `create.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS create.html");
    }

    // 6. submit.html
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      let submittedBody = null;
      await page.route("**/api/boards/harbor-voices", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(mockBoardPayload),
        });
      });
      await page.route("**/api/boards/harbor-voices/stories", async (route) => {
        submittedBody = JSON.parse(route.request().postData() || "{}");
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            story: { id: "s-new-1", status: "pending_review" },
          }),
        });
      });

      await page.goto(`${baseUrl}/b/harbor-voices/submit/invite-token-xyz`, {
        waitUntil: "networkidle",
      });
      assert.equal(await page.locator("main#main-content").count(), 1);
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector("#roleSlug option[value='member']", {
        state: "attached",
      });

      await page.locator("#quote").fill("Walking the pier at dusk");
      await page.locator("#byline").fill("Mateo V.");
      await page.locator("#placeName").fill("Lisbon");
      await page.locator("#region").selectOption("Europe");
      await page.locator("#shareStory").check();
      await page.locator("#shareName").check();
      await page.locator("#shareMedia").check();
      await page.locator("#reviewedWording").check();
      await page.locator("#noPrivateDetails").check();
      await page.locator("#personConsentStatus").selectOption("yes");

      await page.locator("#submitStoryBtn").click();
      await page.waitForSelector("#successPanel:not([hidden])");
      assert.equal(submittedBody.inviteToken, "invite-token-xyz");

      assert.equal(pageErrors.length, 0, `submit.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `submit.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS submit.html");
    }

    // 7. admin.html
    {
      const context = await browser.newContext();
      await context.addInitScript((sess) => {
        localStorage.setItem("corkfolk.auth.session", sess);
      }, makeMockSession());
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      const adminStoryId = "30000000-0000-4000-8000-000000000099";
      let approvedCalled = false;

      await page.route("**/api/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/me") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              account: { userId: "u-host-1", email: "host@corkfolk.test", displayName: "Host User", isSuperAdmin: false },
              activeWorkspace: { id: "ws-1", name: "Personal", slug: "personal", role: "owner", isPersonal: true },
            }),
          });
        }
        if (url.pathname === "/api/boards/harbor-voices/admin/stories") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              board: {
                id: "b-1",
                slug: "harbor-voices",
                title: "Harbor Voices",
                tagline: "stories pinned",
                storyNoun: "story",
                visibility: "unlisted",
                allowIndexing: false,
                mapActiveLabel: "Has stories",
                mapInactiveLabel: "No stories yet",
                currentUserRole: "owner",
                roles: mockBoardPayload.board.roles,
              },
              roles: mockBoardPayload.board.roles,
              members: [
                {
                  userId: "u-host-1",
                  email: "host@corkfolk.test",
                  displayName: "Host",
                  role: "owner",
                  status: "active",
                },
              ],
              stories: [
                {
                  id: adminStoryId,
                  status: "pending_review",
                  roleSlug: "member",
                  quote: "Pending story for moderation",
                  byline: "Elena",
                  placeName: "Porto",
                  region: "Europe",
                  consent: {
                    id: "c-1",
                    subjectName: "Elena M.",
                    contactEmail: "elena@example.test",
                    isMinor: false,
                    guardianConfirmed: false,
                    checklist: {
                      shareStory: true,
                      shareName: true,
                      shareMedia: true,
                      reviewedWording: true,
                      noPrivateDetails: true,
                    },
                    consentVersion: "v1",
                  },
                },
              ],
              invites: [
                {
                  id: "inv-1",
                  label: "Spring cohort",
                  isActive: true,
                  submissionCount: 1,
                  maxSubmissions: 10,
                },
              ],
              quota: {
                stories: { used: 20, limit: 25, pct: 80 },
                media: { used: 5, limit: 25, pct: 20 },
                storageBytes: { used: 1048576, limit: 26214400, pct: 4 },
                editors: { used: 1, limit: 2, pct: 50 },
                warning80: true,
              },
              quotaWarning: true,
              alerts: [],
            }),
          });
        }
        if (url.pathname === "/api/boards/harbor-voices/members") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              members: [
                {
                  userId: "u-host-1",
                  email: "host@corkfolk.test",
                  displayName: "Host",
                  role: "owner",
                  status: "active",
                },
              ],
              editorCount: 0,
              maxEditors: 2,
            }),
          });
        }
        if (url.pathname === `/api/stories/${adminStoryId}/review`) {
          approvedCalled = true;
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              story: { id: adminStoryId, status: "published" },
            }),
          });
        }
        return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });

      await page.goto(`${baseUrl}/b/harbor-voices/admin`, { waitUntil: "networkidle" });
      assert.equal(await page.locator("main#main-content").count(), 1);
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector("#adminWorkspace:not([hidden])");
      assert.equal(await page.locator("#quotaWarningBanner").isVisible(), true);

      // View consent dialog
      await page.locator("#storyDetail button:has-text('View consent record')").click();
      await page.waitForSelector("#consentDialog[open]");
      await page.locator("#consentDialog [data-close-dialog='consentDialog']").first().click();

      // Approve story
      await Promise.all([
        page.waitForResponse((r) => r.url().includes("/review")),
        page.locator("#storyDetail button:has-text('Approve')").click(),
      ]);
      assert.equal(approvedCalled, true);

      // Switch through tabs
      await page.locator("#tabInvites").click();
      assert.equal(await page.locator("#panelInvites").isVisible(), true);
      await page.locator("#tabMembers").click();
      assert.equal(await page.locator("#panelMembers").isVisible(), true);
      await page.locator("#tabSettings").click();
      assert.equal(await page.locator("#panelSettings").isVisible(), true);

      assert.equal(pageErrors.length, 0, `admin.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `admin.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS admin.html");
    }

    // 8. superadmin.html (403 check + full CEO dashboard)
    {
      // 403 non-superadmin state
      const ctx403 = await browser.newContext();
      await ctx403.addInitScript((sess) => {
        localStorage.setItem("corkfolk.auth.session", sess);
      }, makeMockSession("outsider@corkfolk.test"));
      const page403 = await ctx403.newPage();
      const guards403 = await attachGuards(page403);
      await page403.route("**/api/superadmin/**", async (route) => {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "FORBIDDEN", message: "Super admin access required." } }),
        });
      });
      await page403.goto(`${baseUrl}/superadmin.html`, { waitUntil: "networkidle" });
      await page403.waitForSelector("#forbiddenPanel:not([hidden])");
      assert.equal(guards403.pageErrors.length, 0);
      await ctx403.close();

      // Full Super Admin state
      const context = await browser.newContext();
      await context.addInitScript((sess) => {
        localStorage.setItem("corkfolk.auth.session", sess);
      }, makeMockSession("ceo@corkfolk.test"));
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = await attachGuards(page);

      let acked = false;
      await page.route("**/api/me", async (route) => {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            account: { userId: "u-host-1", email: "ceo@corkfolk.test", displayName: "Sam Admin", isSuperAdmin: true },
            activeWorkspace: { id: "ws-1", name: "Corkfolk HQ", slug: "hq", role: "owner", isPersonal: false },
          }),
        });
      });
      await page.route("**/api/superadmin/**", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/superadmin/overview") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              totals: { users: 12, boards: 5, stories: 42, pendingStories: 3 },
              capacity: {
                db: { usedBytes: 860 * 1024 * 1024, capBytes: 1024 ** 3, pct: 80.1 },
                storage: { usedBytes: 1024 * 1024 * 500, capBytes: 5 * 1024 ** 3, pct: 9.8 },
                egress: { usedBytes: 1024 * 1024 * 250, capBytes: 5 * 1024 ** 3, pct: 4.9 },
              },
              alerts: [
                {
                  id: "60000000-0000-4000-8000-000000000001",
                  scope: "platform",
                  alert_key: "platform_db_80",
                  severity: "warning",
                  message: "Platform database size reached 80% of cap.",
                  acknowledged_at: acked ? new Date().toISOString() : null,
                },
              ],
              auditLog: [
                {
                  id: "au-1",
                  actor_email: "ceo@corkfolk.test",
                  action: "board.suspend",
                  target_type: "board",
                  target_id: "b-1",
                  meta: {},
                  created_at: new Date().toISOString(),
                },
              ],
            }),
          });
        }
        if (url.pathname === "/api/superadmin/users") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              users: [
                {
                  user_id: "u-1",
                  email: "host@corkfolk.test",
                  display_name: "Host User",
                  company_name: "Harbor Org",
                  plan_tier: "pro",
                  status: "active",
                  board_count: 1,
                  story_count: 10,
                  storage_bytes_used: 1048576,
                },
              ],
            }),
          });
        }
        if (url.pathname === "/api/superadmin/boards") {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              boards: [
                {
                  id: "b-1",
                  slug: "harbor-voices",
                  title: "Harbor Voices",
                  visibility: "public",
                  status: "active",
                  allow_indexing: false,
                  story_count: 10,
                  media_count: 2,
                  storage_bytes_used: 1048576,
                  created_by: "u-1",
                  owner_email: "host@corkfolk.test",
                  quota: { stories: { used: 10, limit: 500, pct: 2 } },
                },
              ],
            }),
          });
        }
        if (url.pathname === "/api/superadmin/alerts/60000000-0000-4000-8000-000000000001/ack") {
          acked = true;
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ alert: { id: "60000000-0000-4000-8000-000000000001" } }),
          });
        }
        return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });

      await page.goto(`${baseUrl}/superadmin.html`, { waitUntil: "networkidle" });
      assert.equal(await page.locator("main#main-content").count(), 1);
      assert.equal(await page.locator("h1").count(), 1);
      await page.waitForSelector("#saWorkspace:not([hidden])");
      // Capacity: database and photo storage gauges on the overview, photo traffic in the alerts card.
      assert.equal(await page.locator("#ovStats .sa-stat .sa-bar").count(), 2);
      assert.equal(await page.locator("#capacityGauges .sa-gauge").count(), 3);

      await page.locator("#alertsFeed button:has-text('Acknowledge')").click();
      assert.equal(acked, true);

      // One sidebar holds every section; the header has no app nav links.
      assert.equal(await page.locator("#cf-chrome-header .cf-nav-link").count(), 0);
      await page.locator("#saNav [data-section='boards']").click();
      assert.equal(await page.locator("#panelBoards").isVisible(), true);
      await page.locator("#saNav [data-section='takedowns']").click();
      assert.equal(await page.locator("#panelTakedown").isVisible(), true);
      await page.locator("#saNav [data-section='audit']").click();
      assert.equal(await page.locator("#panelAudit").isVisible(), true);

      assert.equal(pageErrors.length, 0, `superadmin.html pageErrors: ${pageErrors.join("; ")}`);
      assert.equal(consoleErrors.length, 0, `superadmin.html consoleErrors: ${consoleErrors.join("; ")}`);
      await context.close();
      console.log("[smoke] PASS superadmin.html");
    }
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.env.VITEST) {
  const { describe, it } = await import("vitest");
  describe("Playwright headless browser smoke tests", () => {
    it("verifies all 7 pages in file:// demo and mocked dist/ HTTP modes", async () => {
      await runSmoke();
    }, 60_000);
  });
} else {
  runSmoke().catch((err) => {
    console.error("[smoke] FAILED:", err);
    process.exit(1);
  });
}

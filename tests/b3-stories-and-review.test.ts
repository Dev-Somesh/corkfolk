import { describe, it, expect } from "vitest";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const DIST = path.join(process.cwd(), "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

function startDistServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let reqPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
      if (reqPath === "/") reqPath = "/index.html";
      const filePath = path.join(DIST, reqPath);
      if (!filePath.startsWith(DIST) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("B3: Story submission, minor/guardian consent, board full/dead invite, and admin review", () => {
  it("enforces minor guardian fields, person consent status, board full draft, and typed delete confirmation", async () => {
    const { server, baseUrl } = (await startDistServer()) as { server: http.Server; baseUrl: string };
    const browser = await chromium.launch({ headless: true });

    const mockBoard = {
      board: {
        slug: "family-board",
        title: "Family Board",
        tagline: "stories",
        storyNoun: "story",
        roles: [{ id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 }],
      },
      program: {},
    };

    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();

      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (url.includes("/api/boards/dead-board")) {
          return route.fulfill({
            status: 404,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "NOT_FOUND", message: "Board not found." } }),
          });
        }
        if (url.includes("/api/boards/family-board/stories")) {
          return route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "QUOTA_EXCEEDED", message: "This board has reached its 50 story limit." } }),
          });
        }
        if (url.includes("/api/stories/other-story")) {
          return route.fulfill({
            status: 403,
            contentType: "application/json",
            body: JSON.stringify({
              error: {
                code: "NOT_STORY_OWNER",
                message: "You can only edit stories you submitted.",
                details: { story: { id: "other-story", quote: "Someone else quote", byline: "Other", placeName: "Rome", region: "Europe" } },
              },
            }),
          });
        }
        if (url.includes("/api/boards/family-board")) {
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(mockBoard) });
        }
        if (url.includes("/api/")) {
          return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
        }
        if (url.startsWith(baseUrl) || url.startsWith("data:") || url.startsWith("blob:")) {
          return route.continue();
        }
        return route.abort();
      });

      // 1. Dead invite link / missing board
      await page.goto(`${baseUrl}/submit.html?b=dead-board&t=expired123`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#inviteDeadPanel:not([hidden])");
      expect(await page.locator("#inviteDeadHeading").textContent()).toContain("no longer works");

      // 2. Submit form: minor guardian fields & person consent status & board full draft
      await page.goto(`${baseUrl}/submit.html?b=family-board&t=valid123`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#submitStoryForm:not([hidden])");

      await page.locator("#isMinor").check();
      await page.waitForSelector("#guardianRow:not([hidden])");
      expect(await page.locator("#guardianName").getAttribute("required")).not.toBeNull();
      expect(await page.locator("#guardianRelationship").getAttribute("required")).not.toBeNull();
      expect(await page.locator("#guardianMethod").getAttribute("required")).not.toBeNull();

      await page.locator("#personConsentStatus").selectOption("not_sure");
      expect(await page.locator("#personConsentWarning").isVisible()).toBe(true);

      await page.locator("#personConsentStatus").selectOption("yes");
      expect(await page.locator("#personConsentWarning").isVisible()).toBe(false);

      // Fill required fields and trigger board-full 402 response
      await page.locator("#quote").fill("A warm memory from Naples");
      await page.locator("#byline").fill("Rosa M.");
      await page.locator("#placeName").fill("Naples, Italy");
      await page.locator("#region").selectOption("Europe");
      await page.locator("#guardianName").fill("Maria M.");
      await page.locator("#guardianRelationship").fill("Mother");
      await page.locator("#guardianMethod").selectOption("in_person");
      await page.locator("#guardianConfirmed").check();
      await page.locator("#shareStory").check();
      await page.locator("#shareName").check();
      await page.locator("#shareMedia").check();
      await page.locator("#reviewedWording").check();
      await page.locator("#noPrivateDetails").check();

      await page.locator("#submitStoryBtn").click();
      await page.waitForSelector("#boardFullPanel:not([hidden])");
      await page.locator("#saveDraftBtn").click();
      expect(await page.locator("#saveDraftBtn").textContent()).toContain("Draft saved");

      // Reload and verify draft loads back without consent/guardian/email
      await page.goto(`${baseUrl}/submit.html?b=family-board&t=valid123`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#submitStoryForm:not([hidden])");
      expect(await page.locator("#quote").inputValue()).toBe("A warm memory from Naples");
      expect(await page.locator("#byline").inputValue()).toBe("Rosa M.");
      expect(await page.locator("#shareStory").isChecked()).toBe(false);
      expect(await page.locator("#isMinor").isChecked()).toBe(false);
      expect(await page.locator("#contactEmail").inputValue()).toBe("");

      // 3. Edit denied when opening someone else's story
      await page.evaluate(() => {
        localStorage.setItem(
          "corkfolk.auth.session",
          JSON.stringify({ access_token: "h.mock-token.s", expires_at: Math.floor(Date.now() / 1000) + 3600 })
        );
      });
      await page.goto(`${baseUrl}/submit.html?b=family-board&edit=other-story`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#editDeniedPanel:not([hidden])");
      expect(await page.locator("#editDeniedHeading").textContent()).toContain("only edit stories you submitted");

      // 4. Admin page delete dialog typed confirmation check
      await page.goto(`${baseUrl}/admin.html`, { waitUntil: "domcontentloaded" });
      expect(await page.locator('#storyStatusFilters [data-status-filter="pending_review"]').textContent()).toMatch(/^Waiting/);
      expect(await page.locator('#storyStatusFilters [data-status-filter="published"]').textContent()).toMatch(/^Approved/);
      expect(await page.locator('#storyStatusFilters [data-status-filter="rejected"]').textContent()).toMatch(/^Declined/);

      await page.evaluate(() => {
        const dlg = document.getElementById("deleteStoryDialog") as HTMLDialogElement;
        dlg.showModal();
      });
      expect(await page.locator("#confirmDeleteStoryBtn").isDisabled()).toBe(true);
      await page.locator("#deleteConfirmInput").fill("DELETE");
      expect(await page.locator("#confirmDeleteStoryBtn").isDisabled()).toBe(false);

      await context.close();
    } finally {
      await browser.close();
      server.close();
    }
  }, 60_000);
});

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
      if (/^\/b\/[^/]+\/map\/?$/.test(reqPath)) reqPath = "/map.html";
      else if (/^\/b\/[^/]+\/?$/.test(reqPath)) reqPath = "/board.html";
      else if (reqPath === "/") reqPath = "/index.html";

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

describe("B2: Board & Map UI, story panel navigation, empty states, and phone map", () => {
  it("renders empty live board with step cards and hides filters; supports story panel keyboard navigation", async () => {
    const { server, baseUrl } = (await startDistServer()) as { server: http.Server; baseUrl: string };
    const browser = await chromium.launch({ headless: true });

    const emptyBoard = {
      board: {
        slug: "empty-board",
        title: "Our Family Kitchen",
        tagline: "stories pinned where they happened",
        storyNoun: "story",
        template: "community",
        visibility: "public",
        allowIndexing: false,
        mapActiveLabel: "Has stories",
        mapInactiveLabel: "No stories yet",
        roles: [{ id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 }],
      },
      program: {},
    };

    const populatedBoard = {
      board: { ...emptyBoard.board, slug: "family-board", title: "Riverside Reunion" },
      program: {
        Italy: {
          label: "Italy",
          iso: "IT",
          region: "Europe",
          lat: 41.9,
          lng: 12.5,
          coords: [12.5, 41.9],
          stories: [
            {
              id: "s1",
              role: "member",
              q: "Grandma's kitchen in Naples",
              text: "Pasta every Sunday.",
              full: "Pasta every Sunday with the whole family.",
              by: "Rosa",
              place: "Naples, Italy",
              country: "Italy",
              iso: "IT",
              region: "Europe",
              coords: [12.5, 41.9],
              img: "",
              thumb: "",
              cap: "",
              video: "",
              shape: "shape-notebook",
              tape: "t0",
              cardWidth: 240,
            },
            {
              id: "s2",
              role: "member",
              q: "Lost our way in Venice",
              text: "Found a bakery instead.",
              full: "Found a bakery instead of the canal.",
              by: "Ana",
              place: "Venice, Italy",
              country: "Italy",
              iso: "IT",
              region: "Europe",
              coords: [12.3, 45.4],
              img: "",
              thumb: "",
              cap: "",
              video: "",
              shape: "shape-sticky",
              tape: "t1",
              cardWidth: 240,
            },
          ],
        },
        Japan: {
          label: "Japan",
          iso: "JP",
          region: "Asia",
          lat: 35.6,
          lng: 139.7,
          coords: [139.7, 35.6],
          stories: [
            {
              id: "s3",
              role: "member",
              q: "Morning train from Kyoto",
              text: "Matcha on the platform.",
              full: "Matcha on the platform before sunrise.",
              by: "Kenji",
              place: "Kyoto, Japan",
              country: "Japan",
              iso: "JP",
              region: "Asia",
              coords: [135.7, 35.0],
              img: "",
              thumb: "",
              cap: "",
              video: "",
              shape: "shape-polaroid",
              tape: "t2",
              cardWidth: 240,
            },
          ],
        },
      },
    };

    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (url.includes("/api/boards/no-country-board")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              board: { ...emptyBoard.board, slug: "no-country-board", title: "No Country Board" },
              program: {
                __Nowhereville: {
                  label: "Nowhereville",
                  region: "Europe",
                  lat: 48.8566,
                  lng: 2.3522,
                  coords: [2.3522, 48.8566],
                  stories: [
                    {
                      id: "s-nocountry",
                      role: "member",
                      q: "Exact coords only",
                      text: "Should not pin",
                      full: "Should not pin",
                      by: "Alex",
                      place: "Nowhereville",
                      country: "",
                      iso: "",
                      region: "Europe",
                      coords: [2.3522, 48.8566],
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
            }),
          });
        }
        if (url.includes("/api/boards/empty-board")) {
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(emptyBoard) });
        }
        if (url.includes("/api/boards/family-board")) {
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(populatedBoard) });
        }
        if (url.includes("/api/")) {
          return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
        }
        if (url.startsWith(baseUrl) || url.startsWith("data:") || url.startsWith("blob:")) {
          return route.continue();
        }
        return route.abort();
      });

      // 1. Empty board
      await page.goto(`${baseUrl}/b/empty-board`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#emptyBoardSteps.show");
      expect(await page.locator("#boardFilterControls").isVisible()).toBe(false);
      expect(await page.locator(".frame-wrap").count()).toBe(0);

      // 2. Empty map
      await page.goto(`${baseUrl}/b/empty-board/map`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#mapEmptyOverlay.show");
      expect(await page.locator("#panelCountryName").textContent()).toBe("Nothing here yet");
      expect(await page.locator("#panelCountChip").textContent()).toBe("0 countries");

      // 3. Populated board + Story panel Prev/Next & keyboard
      await page.goto(`${baseUrl}/b/family-board`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".frame-wrap");
      expect(await page.locator(".frame-wrap").count()).toBe(3);

      await page.locator(".frame-wrap").first().click({ force: true });
      await page.waitForSelector("#modal[open]");
      expect(await page.locator("#mCounter").textContent()).toBe("Story 1 of 3");
      expect(await page.locator("#mConsentText").textContent()).toContain("Shared with consent");
      expect(await page.locator("#mTakedown").getAttribute("href")).toContain("/takedown.html");

      await page.keyboard.press("ArrowRight");
      expect(await page.locator("#mCounter").textContent()).toBe("Story 2 of 3");

      await page.keyboard.press("ArrowLeft");
      expect(await page.locator("#mCounter").textContent()).toBe("Story 1 of 3");

      await page.keyboard.press("Escape");
      expect(await page.locator("#modal").evaluate((el: HTMLDialogElement) => el.open)).toBe(false);

      // 4. Populated map (desktop + phone)
      await page.goto(`${baseUrl}/b/family-board/map`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#countryBadges .country-badge");
      expect(await page.locator("#countryBadges .country-badge").count()).toBe(2);
      expect(await page.locator("#mapKicker").textContent()).toBe("3 stories across 2 countries");

      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      expect(await page.locator("#btnWholeWorld").isVisible()).toBe(true);

      // 5. Map with exact lat/lng but no country match must NOT place any pin
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${baseUrl}/b/no-country-board/map`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#mapEmptyOverlay.show");
      expect(await page.locator("#countryBadges .country-badge").count()).toBe(0);

      await context.close();
    } finally {
      await browser.close();
      server.close();
    }
  }, 60_000);
});

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

const ALL_PAGES = [
  "/",
  "/board.html",
  "/map.html",
  "/guide.html",
  "/privacy.html",
  "/terms.html",
  "/login.html",
  "/create.html",
  "/submit.html",
  "/admin.html",
  "/workspace.html",
  "/superadmin.html",
  "/accept-invite.html",
  "/takedown.html",
];

const APP_PAGES = new Set([
  "/login.html",
  "/create.html",
  "/submit.html",
  "/admin.html",
  "/workspace.html",
  "/superadmin.html",
  "/accept-invite.html",
  "/takedown.html",
]);

function startStaticServer() {
  return new Promise((resolvePromise) => {
    const server = http.createServer((req, res) => {
      const reqPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
      let filePath = path.join(DIST, reqPath === "/" ? "index.html" : reqPath);
      if (!filePath.startsWith(DIST)) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolvePromise({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

export async function runAllPagesAudit() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    for (const vp of [
      { name: "mobile", width: 390, height: 844 },
      { name: "desktop", width: 1280, height: 800 },
    ]) {
      for (const route of ALL_PAGES) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
        });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", (err) => pageErrors.push(err.message));

        await page.route("**/*", (routeReq) => {
          const url = routeReq.request().url();
          if (url.startsWith(baseUrl) || url.startsWith("data:") || url.startsWith("blob:")) {
            return routeReq.continue();
          }
          if (url.includes("/api/")) {
            return routeReq.fulfill({
              status: 401,
              contentType: "application/json",
              body: JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }),
            });
          }
          return routeReq.abort();
        });

        await page.goto(`${baseUrl}${route}`, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(250);

        const metrics = await page.evaluate((isAppPage) => {
          const overflowPx = Math.max(
            0,
            document.documentElement.scrollWidth - document.documentElement.clientWidth
          );
          const mains = document.querySelectorAll("main").length;
          const h1s = document.querySelectorAll("h1").length;
          const skip = document.querySelector("a.skip-link");
          const skipHref = skip?.getAttribute("href") || "";
          const skipTargetOk = skipHref.startsWith("#")
            ? Boolean(document.getElementById(skipHref.slice(1)))
            : false;

          const headings = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).filter(
            (el) => el.offsetParent !== null
          );
          const skippedHeadings = [];
          let prev = 0;
          for (const h of headings) {
            const level = Number(h.tagName.slice(1));
            if (prev > 0 && level > prev + 1) {
              skippedHeadings.push(`${prev}->${level} (${h.textContent.trim().slice(0, 30)})`);
            }
            prev = level;
          }

          const missingAlt = Array.from(document.querySelectorAll("img"))
            .filter((i) => !i.hasAttribute("alt"))
            .map((i) => i.getAttribute("src") || "img");

          const unlabeledInputs = Array.from(document.querySelectorAll("input,select,textarea"))
            .filter((el) => {
              const style = getComputedStyle(el);
              if (el.type === "hidden" || style.display === "none") return false;
              const id = el.id;
              const hasFor = id ? Boolean(document.querySelector(`label[for="${CSS.escape(id)}"]`)) : false;
              const wrapped = Boolean(el.closest("label"));
              const aria = Boolean(
                el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")
              );
              return !(hasFor || wrapped || aria);
            })
            .map((el) => el.id || el.name || el.tagName);

          const unsafeBlank = Array.from(document.querySelectorAll('a[target="_blank"]'))
            .filter((a) => !(a.getAttribute("rel") || "").toLowerCase().includes("noopener"))
            .map((a) => a.getAttribute("href") || "a");

          const tinyTargets = [];
          for (const el of document.querySelectorAll(".proto-banner a, .cf-nav-link, button, input[type='submit']")) {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.right < 0 || r.left > window.innerWidth) continue;
            if (r.height < 24) {
              tinyTargets.push(`${el.tagName}:${el.textContent.trim().slice(0, 20)}=${Math.round(r.width)}x${Math.round(r.height)}`);
            }
          }

          let stickyHeaderTooTall = false;
          let wordmarkMissingDims = false;
          if (isAppPage) {
            const hdr = document.querySelector(".cf-header");
            if (hdr) {
              const cs = getComputedStyle(hdr);
              if (window.innerWidth <= 640 && cs.position === "sticky") {
                stickyHeaderTooTall = true;
              }
            }
            const wm = document.querySelector('img[src*="corkfolk-wordmark"]');
            if (wm && (!wm.hasAttribute("width") || !wm.hasAttribute("height"))) {
              wordmarkMissingDims = true;
            }
          }

          return {
            overflowPx,
            mains,
            h1s,
            hasSkip: Boolean(skip),
            skipTargetOk,
            skippedHeadings,
            missingAlt,
            unlabeledInputs,
            unsafeBlank,
            tinyTargets,
            stickyHeaderTooTall,
            wordmarkMissingDims,
          };
        }, APP_PAGES.has(route));

        assert.equal(pageErrors.length, 0, `${vp.name} ${route} pageErrors: ${pageErrors.join("; ")}`);
        assert.equal(metrics.overflowPx, 0, `${vp.name} ${route} overflowPx=${metrics.overflowPx}`);
        assert.equal(metrics.mains, 1, `${vp.name} ${route} <main> count=${metrics.mains}`);
        assert.equal(metrics.h1s, 1, `${vp.name} ${route} <h1> count=${metrics.h1s}`);
        assert.equal(metrics.hasSkip, true, `${vp.name} ${route} missing skip link`);
        assert.equal(metrics.skipTargetOk, true, `${vp.name} ${route} broken skip target`);
        assert.deepEqual(metrics.skippedHeadings, [], `${vp.name} ${route} skipped headings`);
        assert.deepEqual(metrics.missingAlt, [], `${vp.name} ${route} missing alt`);
        assert.deepEqual(metrics.unlabeledInputs, [], `${vp.name} ${route} unlabeled inputs`);
        assert.deepEqual(metrics.unsafeBlank, [], `${vp.name} ${route} unsafe target=_blank`);
        assert.deepEqual(metrics.tinyTargets, [], `${vp.name} ${route} tiny touch targets`);
        assert.equal(metrics.stickyHeaderTooTall, false, `${vp.name} ${route} sticky mobile header`);
        assert.equal(metrics.wordmarkMissingDims, false, `${vp.name} ${route} wordmark missing dims`);

        await context.close();
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.env.VITEST) {
  const { describe, it } = await import("vitest");
  describe("All 11 pages security, accessibility & responsive audit", () => {
    it("audits all 11 built pages at 390x844 mobile and 1280x800 desktop", async () => {
      await runAllPagesAudit();
    }, 90_000);
  });
} else {
  runAllPagesAudit().catch((err) => {
    console.error("[audit-all-pages] FAILED:", err);
    process.exit(1);
  });
}

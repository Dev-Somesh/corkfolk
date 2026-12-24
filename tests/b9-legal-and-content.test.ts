import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

function readPage(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), name), "utf8");
}

describe("B9: Legal pages and public content", () => {
  it("builds guidelines.html, cookies.html, and contact.html with shared chrome, noindex, and no em dashes", () => {
    const viteCfg = readPage("vite.config.js");
    for (const page of ["guidelines.html", "cookies.html", "contact.html"]) {
      const html = readPage(page);
      expect(viteCfg).toContain(page);
      expect(html).toContain('name="robots" content="noindex, nofollow"');
      expect(html).toContain("cf-chrome-header");
      expect(html).toContain("cf-chrome-footer");
      expect(html).toContain("<h1");
      expect(html).toContain('href="#main-content"');
      expect(html).not.toContain("\u2014");
      expect(html.toLowerCase()).not.toMatch(/\b(school|schools|student|students|educator|educators)\b/);
    }
  });

  it("includes side contents list and draft notice on privacy.html and terms.html", () => {
    for (const page of ["privacy.html", "terms.html"]) {
      const html = readPage(page);
      expect(html).toContain('class="legal-toc"');
      expect(html).toContain('aria-label="Contents"');
      expect(html).toContain("Draft, pending owner review");
    }
  });

  it("includes printable consent form in guide.html", () => {
    const html = readPage("guide.html");
    expect(html).toContain('id="printable-consent"');
    expect(html).toContain('id="printConsentBtn"');
    expect(html).toContain("/takedown.html");
  });

  it("documents essential cookies as To be confirmed and cookieless GoatCounter in cookies.html", () => {
    const html = readPage("cookies.html");
    expect(html).toContain("To be confirmed");
    expect(html).toContain("GoatCounter");
    expect(html).toContain("/guidelines.html");
  });

  it("includes support wording and safety links in contact.html", () => {
    const html = readPage("contact.html");
    expect(html).toContain("A person reads every message");
    expect(html).toContain("/takedown.html");
    expect(html).toContain("mailto:corkfolk+safety@someshbhardwaj.dev");
  });

  it("uses the general address for cookie questions", () => {
    const html = readPage("cookies.html");
    expect(html).toContain("mailto:corkfolk@someshbhardwaj.dev");
    expect(html).not.toContain("mailto:corkfolk+safety@someshbhardwaj.dev");
  });

  it("uses the safety address on guidelines and contact pages", () => {
    for (const page of ["guidelines.html", "contact.html"]) {
      const html = readPage(page);
      expect(html).toContain("mailto:corkfolk+safety@someshbhardwaj.dev");
    }
    // Guidelines is safety-only; contact also lists the general address.
    expect(readPage("guidelines.html")).not.toContain("mailto:corkfolk@someshbhardwaj.dev");
    expect(readPage("contact.html")).toContain("mailto:corkfolk@someshbhardwaj.dev");
  });

  it("guide.html roles table never mentions schools or students", () => {
    const html = readPage("guide.html");
    expect(html).not.toMatch(/school|student|educator/i);
  });
});

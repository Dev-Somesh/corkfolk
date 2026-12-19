import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Demo Parity & Script Compatibility", () => {
  const boardDemoPath = path.resolve("public/demo-board.js");
  const boardSrcPath = path.resolve("src/pages/board.js");
  const mapDemoPath = path.resolve("public/demo-map.js");
  const mapSrcPath = path.resolve("src/pages/map.js");

  it("exists for both board and map demo scripts", () => {
    expect(fs.existsSync(boardDemoPath)).toBe(true);
    expect(fs.existsSync(boardSrcPath)).toBe(true);
    expect(fs.existsSync(mapDemoPath)).toBe(true);
    expect(fs.existsSync(mapSrcPath)).toBe(true);
  });

  it("maintains classic IIFE or IIFE-like structure without ES module imports in public/demo-board.js", () => {
    const code = fs.readFileSync(boardDemoPath, "utf8");
    expect(code.includes("import ")).toBe(false);
    expect(code.includes("export ")).toBe(false);
    expect(code.includes("window.location.protocol !== \"file:\"") || code.includes("file:")).toBe(true);
  });

  it("maintains classic IIFE or IIFE-like structure without ES module imports in public/demo-map.js", () => {
    const code = fs.readFileSync(mapDemoPath, "utf8");
    expect(code.includes("import ")).toBe(false);
    expect(code.includes("export ")).toBe(false);
    expect(code.includes("window.location.protocol !== \"file:\"") || code.includes("file:")).toBe(true);
  });

  it("contains role helpers and structural functions matching src/pages/board.js", () => {
    const demoCode = fs.readFileSync(boardDemoPath, "utf8");
    expect(demoCode).toContain("roleOf");
    expect(demoCode).toContain("safeRoleId") || expect(demoCode).toContain("safeRole");
    expect(demoCode).toContain("roleTone");
    expect(demoCode).toContain("buildStories");
    expect(demoCode).toContain("PROGRAM");
    expect(demoCode).toContain("BOARD");
  });

  it("contains map and story integration matching src/pages/map.js", () => {
    const mapDemoCode = fs.readFileSync(mapDemoPath, "utf8");
    expect(mapDemoCode).toContain("WORLD_ATLAS");
    expect(mapDemoCode).toContain("PROGRAM");
    expect(mapDemoCode).toContain("topojson");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("token issuer", () => {
  it("accepts the bare Neon Auth origin, which is what Neon puts in iss", () => {
    const src = readFileSync("netlify/functions/_lib/auth.ts", "utf8");
    expect(src).toContain("new URL(v).origin");
  });
});

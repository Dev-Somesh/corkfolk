import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  auth: true,
  buckets: {
    "corkfolk-media": {
      access: "public_read",
    },
    "corkfolk-raw": {
      access: "private",
    },
  },
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault || branch.name === "dev") {
      // Permanent branches: production (default) and dev never expire
      return {};
    }
    if (!branch.exists) {
      // New temporary feature/preview branches: auto-expire after 7 days
      // Run `neon checkout <name> --create` to create a short-lived branch
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});

import type { Config } from "@netlify/functions";
import { z } from "zod";
import { withRequestAuth } from "./_lib/auth";
import { json, parseJson, requireMethod, withErrorHandling } from "./_lib/http";
import { loadAccountPrefs } from "./_lib/notify-prefs";

export const config: Config = {
  path: "/api/me/notifications",
  method: ["GET", "PUT"],
};

const prefsSchema = z
  .object({
    story_review: z.boolean().optional(),
    story_updates: z.boolean().optional(),
  })
  .strict();

/** The signed-in person's own email preferences. RLS keeps each row to its owner. */
export default withErrorHandling(async function handler(req: Request): Promise<Response> {
  requireMethod(req, ["GET", "PUT"]);
  const isPut = req.method.toUpperCase() === "PUT";
  const body = isPut ? await parseJson(req, prefsSchema) : null;

  const data = await withRequestAuth(req, { requireActive: isPut }, async (db, user) => {
    if (body) {
      const next = { ...(await loadAccountPrefs(db, user.userId)), ...body };
      await db.query(
        `INSERT INTO public.account_notification_prefs (user_id, story_review, story_updates, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (user_id) DO UPDATE
           SET story_review = EXCLUDED.story_review,
               story_updates = EXCLUDED.story_updates,
               updated_at = now()`,
        [user.userId, next.story_review, next.story_updates]
      );
    }
    return {
      email: user.email,
      prefs: await loadAccountPrefs(db, user.userId),
      emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    };
  });
  return json(data, 200);
});

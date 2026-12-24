import { notifySuperAdmins } from "./_lib/superadmin-notify";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { withServiceContext } from "./_lib/db";
import {
  errorResponse,
  getClientIp,
  hashIp,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
} from "./_lib/http";
import { consumeRateLimit, verifyTurnstile } from "./_lib/turnstile";
import { sendEarlyAccessConfirmationEmail } from "./_lib/email";

export const config: Config = {
  path: "/api/early-access",
  method: "POST",
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => {
      const clean = typeof v === "string" ? v.trim() : "";
      return clean ? clean : null;
    });

const earlyAccessSchema = z.object({
  email: z.string().trim().email().max(254),
  name: optionalText(120),
  audience: z.string().trim().min(1, "Please choose who the board would be for.").max(120),
  roles: optionalText(240),
  size: optionalText(80),
  timing: optionalText(80),
  idea: optionalText(2000),
  company: z.string().max(200).optional(), // honeypot
  turnstileToken: z.string().trim().max(4096).optional(),
});

interface EarlyAccessRow extends Record<string, unknown> {
  id: string;
  created_at: string;
  is_first_signup?: boolean;
}

export default async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);
    const body = await parseJson(req, earlyAccessSchema);

    // Honeypot check: quietly succeed for bots without storing noise
    if (body.company && body.company.trim().length > 0) {
      return json({ ok: true, id: null }, 201);
    }

    const clientIp = getClientIp(req);
    const ipHash = hashIp(clientIp);
    const normalizedEmail = body.email.toLowerCase();

    await consumeRateLimit(`early-access:ip:${ipHash}`, 5, 3600);
    await consumeRateLimit(
      `early-access:email:${sha256Hex(normalizedEmail)}`,
      3,
      3600
    );
    await verifyTurnstile(body.turnstileToken, clientIp);

    const rawUa = req.headers.get("user-agent")?.trim() ?? "";
    const userAgent = rawUa ? rawUa.slice(0, 512) : null;

    const inserted = await withServiceContext(async (db) => {
      const res = await db.query<EarlyAccessRow>(
        `INSERT INTO public.early_access_signups (
           email, name, audience, roles, size, timing, idea, ip_hash, user_agent
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, created_at, NOT EXISTS (
           SELECT 1
           FROM public.early_access_signups e
           WHERE lower(e.email) = $1
             AND e.id <> public.early_access_signups.id
         ) AS is_first_signup`,
        [
          normalizedEmail,
          body.name ?? null,
          body.audience,
          body.roles ?? null,
          body.size ?? null,
          body.timing ?? null,
          body.idea ?? null,
          ipHash,
          userAgent,
        ]
      );
      return res.rows[0];
    });

    if (inserted?.is_first_signup === true) {
      await sendEarlyAccessConfirmationEmail({
        to: normalizedEmail,
        name: body.name ?? null,
      }).catch(() => {});
      await notifySuperAdmins(
        "early_access_signups",
        "Someone new asked for early access. You can invite them from Early access in Super Admin."
      );
    }

    return json(
      {
        ok: true,
        id: inserted?.id ?? null,
        createdAt: inserted?.created_at ?? null,
      },
      201
    );
  } catch (err) {
    return errorResponse(err);
  }
}

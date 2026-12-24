import crypto from "node:crypto";
import type { Context } from "@netlify/functions";
import { ZodError, type z } from "zod";

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "INVITE_ONLY"
  | "INVITE_INVALID"
  | "TERMS_REQUIRED"
  | "NOT_STORY_OWNER"
  | "NOT_FOUND"
  | "CONFLICT"
  | "QUOTA_EXCEEDED"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "UNPROCESSABLE"
  | "METHOD_NOT_ALLOWED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...(extraHeaders ?? {}),
  };
  return new Response(JSON.stringify(data), { status, headers });
}

interface PgErrorLike {
  code?: unknown;
  constraint?: unknown;
  detail?: unknown;
}

export function redactLogText(raw: string): string {
  return String(raw || "")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .slice(0, 300);
}

export function errorResponse(err: unknown, requestId?: string): Response {
  if (err instanceof ApiError) {
    const payload: {
      error: {
        code: ApiErrorCode;
        message: string;
        details?: Record<string, unknown>;
      };
    } = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    if (err.details !== undefined) {
      payload.error.details = err.details;
    }
    return json(payload, err.status);
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const pathPrefix = first?.path?.length ? `${first.path.join(".")}: ` : "";
    return json(
      {
        error: {
          code: "BAD_REQUEST" satisfies ApiErrorCode,
          message: first
            ? `${pathPrefix}${first.message}`
            : "Invalid request payload.",
          details: {
            issues: err.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
              code: issue.code,
            })),
          },
        },
      },
      400
    );
  }

  if (err && typeof err === "object" && "code" in err) {
    const pgErr = err as PgErrorLike;
    const pgCode = typeof pgErr.code === "string" ? pgErr.code : "";
    if (pgCode === "23505") {
      return json(
        {
          error: {
            code: "CONFLICT" satisfies ApiErrorCode,
            message: "A record with this identifier already exists.",
          },
        },
        409
      );
    }
    if (pgCode === "23503") {
      return json(
        {
          error: {
            code: "BAD_REQUEST" satisfies ApiErrorCode,
            message: "Referenced resource does not exist.",
          },
        },
        400
      );
    }
    if (pgCode === "23514" || pgCode === "22P02") {
      return json(
        {
          error: {
            code: "BAD_REQUEST" satisfies ApiErrorCode,
            message: "Invalid input value or constraint violation.",
          },
        },
        400
      );
    }
  }

  const reqId = requestId || crypto.randomUUID();
  const errName = err instanceof Error ? err.name : typeof err;
  const errMsg = redactLogText(err instanceof Error ? err.message : String(err));
  console.error(
    JSON.stringify({
      level: "error",
      ts: new Date().toISOString(),
      requestId: reqId,
      event: "api.internal_error",
      errorName: errName,
      message: errMsg,
    })
  );

  const webhookUrl = process.env.ERROR_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `[corkfolk] 500 ${errName} (requestId=${reqId})`,
        requestId: reqId,
        errorName: errName,
        ts: new Date().toISOString(),
      }),
    }).catch(() => {});
  }

  return json(
    {
      error: {
        code: "INTERNAL_ERROR" satisfies ApiErrorCode,
        message: "Internal server error.",
        requestId: reqId,
      },
    },
    500,
    { "X-Request-Id": reqId }
  );
}

export function withErrorHandling<Args extends unknown[]>(
  fn: (...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args): Promise<Response> => {
    const req = args[0];
    const requestId =
      (req instanceof Request ? req.headers.get("x-nf-request-id")?.trim() : "") ||
      crypto.randomUUID();
    try {
      if (req instanceof Request) {
        const method = req.method.toUpperCase();
        if (method === "GET" || method === "HEAD") {
          const cl = req.headers.get("content-length");
          const te = req.headers.get("transfer-encoding");
          if ((cl !== null && Number(cl) > 0) || Boolean(te)) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              `${method} requests must not include a request body.`
            );
          }
        }
      }
      const res = await fn(...args);
      if (!res.headers.has("X-Request-Id")) {
        res.headers.set("X-Request-Id", requestId);
      }
      return res;
    } catch (err) {
      try {
        const res = errorResponse(err, requestId);
        if (!res.headers.has("X-Request-Id")) {
          res.headers.set("X-Request-Id", requestId);
        }
        return res;
      } catch {
        return new Response(
          JSON.stringify({
            error: {
              code: "INTERNAL_ERROR" satisfies ApiErrorCode,
              message: "Internal server error.",
            },
          }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
            },
          }
        );
      }
    }
  };
}

export function requireMethod(req: Request, allowed: string[]): void {
  const method = req.method.toUpperCase();
  const normalized = allowed.map((m) => m.toUpperCase());
  if (!normalized.includes(method)) {
    throw new ApiError(
      405,
      "METHOD_NOT_ALLOWED",
      `Method ${method} is not allowed. Allowed: ${normalized.join(", ")}.`
    );
  }
  if (method === "GET" || method === "HEAD") {
    const cl = req.headers.get("content-length");
    const te = req.headers.get("transfer-encoding");
    if ((cl !== null && Number(cl) > 0) || Boolean(te)) {
      throw new ApiError(
        400,
        "BAD_REQUEST",
        `${method} requests must not include a request body.`
      );
    }
  }
}

export async function parseRawJson(
  req: Request,
  maxBytes = 262144
): Promise<unknown> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds ${maxBytes} bytes.`
      );
    }
  }

  let buf: ArrayBuffer;
  try {
    buf = await req.arrayBuffer();
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Unable to read request body.");
  }

  if (buf.byteLength > maxBytes) {
    throw new ApiError(
      413,
      "PAYLOAD_TOO_LARGE",
      `Request body exceeds ${maxBytes} bytes.`
    );
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(buf).trim();
  if (!rawText) {
    throw new ApiError(400, "BAD_REQUEST", "Request body must be valid JSON.");
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Malformed JSON request body.");
  }
}

export async function parseJson<T>(
  req: Request,
  schema: z.ZodType<T>,
  maxBytes = 262144
): Promise<T> {
  const parsed = await parseRawJson(req, maxBytes);
  return schema.parse(parsed);
}

export function extractRouteParams(
  req: Request,
  context: Partial<Pick<Context, "params">> | undefined,
  pattern: RegExp,
  keys: string[]
): Record<string, string> {
  const ctxParams = context?.params;
  if (ctxParams && keys.length > 0) {
    const out: Record<string, string> = {};
    let allPresent = true;
    for (const key of keys) {
      const val = ctxParams[key];
      if (typeof val === "string" && val.length > 0) {
        out[key] = val;
      } else {
        allPresent = false;
        break;
      }
    }
    if (allPresent) {
      return out;
    }
  }

  let pathname: string;
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Invalid request URL.");
  }

  const match = pathname.match(pattern);
  if (!match) {
    throw new ApiError(400, "BAD_REQUEST", "Missing required route parameters.");
  }

  const result: Record<string, string> = {};
  for (let i = 0; i < keys.length; i++) {
    const rawGroup = match[i + 1];
    if (!rawGroup) {
      throw new ApiError(400, "BAD_REQUEST", `Missing route parameter: ${keys[i]}.`);
    }
    try {
      const decoded = decodeURIComponent(rawGroup).trim();
      if (!decoded) {
        throw new ApiError(400, "BAD_REQUEST", `Empty route parameter: ${keys[i]}.`);
      }
      result[keys[i]] = decoded;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(400, "BAD_REQUEST", `Invalid route parameter encoding: ${keys[i]}.`);
    }
  }

  return result;
}

export function getClientIp(req: Request): string {
  const nfIp = req.headers.get("x-nf-client-connection-ip")?.trim();
  if (nfIp) return nfIp;

  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }

  return "0.0.0.0";
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

const MIN_SECRET_LENGTH = 32;

function normalizeSecret(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (
    !trimmed ||
    /^change-me/i.test(trimmed) ||
    trimmed.length < MIN_SECRET_LENGTH
  ) {
    return "";
  }
  return trimmed;
}

function isExplicitDevMode(): boolean {
  return process.env.CORKFOLK_DEV === "1";
}

function getIpHashSalt(): string {
  const salt = normalizeSecret(process.env.IP_HASH_SALT);
  if (!salt) {
    if (!isExplicitDevMode()) {
      throw new ApiError(
        500,
        "INTERNAL_ERROR",
        "Server IP hash salt is not configured."
      );
    }
    return "corkfolk-dev-salt";
  }
  return salt;
}

export function hashIp(ip: string): string {
  const salt = getIpHashSalt();
  return sha256Hex(`${salt}:${ip}`);
}

export interface MediaFinalizeTokenPayload {
  mediaId: string;
  boardId: string;
  inviteId: string | null;
  exp: number;
}

function getMediaTokenSecret(): string {
  const secret =
    normalizeSecret(process.env.MEDIA_TOKEN_SECRET) ||
    normalizeSecret(process.env.IP_HASH_SALT);
  if (!secret) {
    if (!isExplicitDevMode()) {
      throw new ApiError(
        500,
        "INTERNAL_ERROR",
        "Server media token secret is not configured."
      );
    }
    return "corkfolk-dev-salt";
  }
  return secret;
}

export function signMediaFinalizeToken(payload: {
  mediaId: string;
  boardId: string;
  inviteId?: string | null;
  exp: number;
}): string {
  const normalized: MediaFinalizeTokenPayload = {
    mediaId: payload.mediaId,
    boardId: payload.boardId,
    inviteId: payload.inviteId ?? null,
    exp: payload.exp,
  };
  const encodedPayload = Buffer.from(JSON.stringify(normalized), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", getMediaTokenSecret())
    .update(encodedPayload)
    .digest("base64url");
  return `${encodedPayload}.${sig}`;
}

export function verifyMediaFinalizeToken(
  token: string
): MediaFinalizeTokenPayload {
  if (typeof token !== "string" || !token.includes(".")) {
    throw new ApiError(403, "FORBIDDEN", "Invalid media finalize token.");
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ApiError(403, "FORBIDDEN", "Invalid media finalize token.");
  }

  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getMediaTokenSecret())
    .update(encodedPayload)
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new ApiError(403, "FORBIDDEN", "Invalid media finalize token signature.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    );
  } catch {
    throw new ApiError(403, "FORBIDDEN", "Malformed media finalize token.");
  }

  if (!parsed || typeof parsed !== "object") {
    throw new ApiError(403, "FORBIDDEN", "Malformed media finalize token.");
  }

  const obj = parsed as Record<string, unknown>;
  const mediaId = typeof obj.mediaId === "string" ? obj.mediaId : "";
  const boardId = typeof obj.boardId === "string" ? obj.boardId : "";
  const inviteId =
    obj.inviteId === null || obj.inviteId === undefined
      ? null
      : typeof obj.inviteId === "string"
        ? obj.inviteId
        : null;
  const exp = typeof obj.exp === "number" ? obj.exp : NaN;

  if (!mediaId || !boardId || !Number.isFinite(exp)) {
    throw new ApiError(403, "FORBIDDEN", "Incomplete media finalize token.");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (exp <= nowSec) {
    throw new ApiError(403, "FORBIDDEN", "Media finalize token has expired.");
  }

  return { mediaId, boardId, inviteId, exp };
}

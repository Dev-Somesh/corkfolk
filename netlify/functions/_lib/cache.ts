import crypto from "node:crypto";
import { purgeCache } from "@netlify/functions";
import { redactLogText } from "./http";

export type CachePurger = (tags: string[]) => Promise<void>;

let testPurger: CachePurger | null = null;

export function setCachePurgerForTests(purger: CachePurger | null): void {
  testPurger = purger;
}

export function boardCacheTag(boardId: string): string {
  return `board-${boardId.trim()}`;
}

export interface PurgeBoardCacheOptions {
  req?: Request;
  requestId?: string;
  source?: string;
}

function resolveRequestId(options?: PurgeBoardCacheOptions): string {
  const explicit = options?.requestId?.trim();
  if (explicit) return explicit;
  const nfId = options?.req?.headers.get("x-nf-request-id")?.trim();
  if (nfId) return nfId;
  const reqId = options?.req?.headers.get("x-request-id")?.trim();
  if (reqId) return reqId;
  return crypto.randomUUID();
}

/**
 * Purges Netlify CDN cache entries tagged for one or more boards.
 * Never throws: a purge failure is logged with the request ID and must not
 * undo a delete, takedown, or visibility change.
 */
export async function purgeBoardCache(
  boardIds: string | string[],
  options?: PurgeBoardCacheOptions
): Promise<void> {
  const rawList = Array.isArray(boardIds) ? boardIds : [boardIds];
  const tags = Array.from(
    new Set(
      rawList
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean)
        .map(boardCacheTag)
    )
  );
  if (tags.length === 0) return;

  const requestId = resolveRequestId(options);
  const source = options?.source?.trim() || "unknown";

  try {
    if (testPurger) {
      await testPurger(tags);
    } else {
      await purgeCache({ tags });
    }
  } catch (err) {
    const message = redactLogText(
      err instanceof Error ? err.message : String(err)
    );
    console.error(
      `[cache-purge] requestId=${requestId} source=${source} tags=${tags.join(",")} error=${message}`
    );
  }
}

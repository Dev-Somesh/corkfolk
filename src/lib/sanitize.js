/**
 * Sanitization, URL validation, and card-style helpers shared across Corkfolk pages.
 */

export const ALLOWED_SHAPES = new Set([
  "shape-sticky",
  "shape-polaroid",
  "shape-torn",
  "shape-ticket",
  "shape-postcard",
  "shape-tag",
  "shape-rounded",
  "shape-notebook",
  "shape-circle",
  "shape-arch",
]);

export const ALLOWED_TAPES = new Set(["t0", "t1", "t2", "t3"]);

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape text for safe HTML attribute and text-node interpolation. */
export function esc(str) {
  return String(str ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/** Allow only https: image URLs or safe raster/inline SVG data: image URIs. */
export function safeImgUrl(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return s;
  if (/^data:image\/svg\+xml(?:;utf8)?,/i.test(s)) return s;
  try {
    const origin =
      typeof location !== "undefined" &&
      location.origin &&
      location.origin !== "null"
        ? location.origin
        : undefined;
    const u = origin ? new URL(s, origin) : new URL(s);
    if (u.protocol === "https:") return u.href;
  } catch {
    /* fall through */
  }
  return "";
}

/** Extract an 11-character YouTube video ID from watch, share, embed, or shorts URLs. */
export function youtubeId(url) {
  if (!url) return null;
  const m = String(url).match(
    /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/))([\w-]{11})/
  );
  return m ? m[1] : null;
}

/** Convert a Google Drive share link to a thumbnail URL, or validate an https: image URL. */
export function resolvePhotoUrl(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (
      u.protocol === "https:" &&
      (u.hostname === "drive.google.com" ||
        u.hostname.endsWith(".drive.google.com"))
    ) {
      const pathMatch = u.pathname.match(/\/file\/d\/([\w-]+)/);
      const queryId = u.searchParams.get("id");
      const id = pathMatch
        ? pathMatch[1]
        : queryId && /^[\w-]+$/.test(queryId)
          ? queryId
          : null;
      return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w1000` : null;
    }
  } catch {
    /* fall through to safeImgUrl */
  }
  return safeImgUrl(trimmed) || null;
}

/**
 * Create a URL-safe slug while preserving Unicode letters and digits.
 * Avoids reserving "all" (used by UI filter tabs) by mapping it to "all-role".
 */
export function slugify(text, fallback = "item") {
  const cleaned = String(text ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const fb = String(fallback || "item").trim().toLowerCase() || "item";
  const slug = cleaned || fb;
  return slug === "all" ? "all-role" : slug;
}

/** Return a whitelisted card shape class, defaulting to "shape-notebook". */
export function safeShape(v) {
  return ALLOWED_SHAPES.has(v) ? v : "shape-notebook";
}

/** Return a whitelisted tape style class, defaulting to "t0". */
export function safeTape(v) {
  return ALLOWED_TAPES.has(v) ? v : "t0";
}

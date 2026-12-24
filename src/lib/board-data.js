/**
 * Board data loader with live API mode (?b=slug or /b/:slug) and
 * offline/file:// demo fallback (window.BOARD + window.PROGRAM).
 */

const STORY_SHAPES = [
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
];

const DEFAULT_ROLE = {
  id: "member",
  label: "Member",
  plural: "Members",
  icon: "🙂",
  tone: 0,
};

function detectSlugFromLocation() {
  if (typeof window === "undefined" || !window.location) return "";
  const params = new URLSearchParams(window.location.search || "");
  const fromQuery = params.get("b");
  if (fromQuery && fromQuery.trim()) return fromQuery.trim();

  const pathMatch = (window.location.pathname || "").match(/^\/b\/([^/]+)/);
  if (pathMatch && pathMatch[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return pathMatch[1].trim();
    }
  }
  return "";
}

function buildHelpers(board, program) {
  const roles =
    Array.isArray(board?.roles) && board.roles.length > 0
      ? board.roles
      : [DEFAULT_ROLE];

  const roleOf = (id) =>
    roles.find((r) => r.id === id || r.slug === id) || roles[0];

  const safeRoleId = (id) => {
    const role = roleOf(id);
    return role.id || role.slug || DEFAULT_ROLE.id;
  };

  const roleTone = (id) =>
    "tone-" + (Math.abs(Number(roleOf(id).tone) || 0) % 4);

  const storyMeta = {};
  let globalIdx = 0;
  Object.keys(program || {}).forEach((k) => {
    const stories = program[k]?.stories || [];
    stories.forEach((s, si) => {
      storyMeta[`${k}\0${si}`] = {
        globalIdx,
        shape: s?.shape || STORY_SHAPES[globalIdx % STORY_SHAPES.length],
        tape: s?.tape || `t${globalIdx % 4}`,
      };
      globalIdx++;
    });
  });

  const getStoryMeta = (countryKey, storyIdx) =>
    storyMeta[`${countryKey}\0${storyIdx}`] || {
      globalIdx: 0,
      shape: "shape-notebook",
      tape: "t0",
    };

  return { roleOf, safeRoleId, roleTone, getStoryMeta };
}

/**
 * Load board settings, stories grouped by country/place, and role/meta helpers.
 * Fetches GET /api/boards/:slug when a slug is provided or present in the URL;
 * otherwise falls back to window.BOARD and window.PROGRAM (demo mode).
 */
export async function loadBoardData({ slug, accessToken } = {}) {
  const resolvedSlug = String(slug || "").trim() || detectSlugFromLocation();

  if (resolvedSlug) {
    const headers = { Accept: "application/json" };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    const res = await fetch(
      `/api/boards/${encodeURIComponent(resolvedSlug)}`,
      { headers }
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      const err = new Error(
        errBody?.error?.message || `Failed to load board (${res.status}).`
      );
      err.status = res.status;
      err.code = errBody?.error?.code;
      err.requestId = String(errBody?.error?.requestId || errBody?.requestId || res.headers?.get?.("x-request-id") || "");
      throw err;
    }

    const data = await res.json();
    const board = data?.board || {};
    const program = data?.program || {};
    return {
      mode: "live",
      board,
      program,
      helpers: buildHelpers(board, program),
    };
  }

  const board =
    (typeof window !== "undefined" && window.BOARD) ||
    (typeof BOARD !== "undefined" ? BOARD : null);
  const program =
    (typeof window !== "undefined" && window.PROGRAM) ||
    (typeof PROGRAM !== "undefined" ? PROGRAM : null);

  if (!board || !program) {
    throw new Error("Demo board data (stories.js) is not loaded.");
  }

  return {
    mode: "demo",
    board,
    program,
    helpers: buildHelpers(board, program),
  };
}

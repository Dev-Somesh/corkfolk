/**
 * Where to send someone after sign-in, from the /api/me response.
 * Reads the top-level isSuperAdmin, and account.isSuperAdmin for older responses.
 */
export function resolveDestination(hasExplicitNext, safeNext, meData) {
  // Super Admins go to the internal dashboard, unless they were heading to a specific
  // page other than the default board creator.
  const isSuperAdmin = Boolean(meData?.isSuperAdmin ?? meData?.account?.isSuperAdmin);
  if (isSuperAdmin && (!hasExplicitNext || safeNext.startsWith("/create.html"))) {
    return "/superadmin.html";
  }
  if (hasExplicitNext) return safeNext;
  if (meData && Array.isArray(meData.workspaces) && meData.workspaces.length > 0) {
    return "/workspace.html";
  }
  return safeNext;
}

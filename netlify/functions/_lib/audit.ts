import { withServiceContext } from "./db";

/**
 * Writes one row to platform_audit_log for a workspace people change.
 * Fills every NOT NULL column (actor_user_id, actor_email, action, target_type, target_id).
 * Call it inside the request transaction callback: if this write fails it throws,
 * and the caller's transaction rolls back, so no change goes unlogged.
 */
export async function writeWorkspaceAudit(input: {
  actorUserId: string;
  actorEmail: string | null | undefined;
  action: string;
  targetType: string;
  targetId: string;
  workspaceId: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  await withServiceContext(async (svc) => {
    await svc.query(
      `INSERT INTO public.platform_audit_log (
         actor_user_id, actor_email, action, target_type, target_id, meta
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        input.actorUserId,
        input.actorEmail || "",
        input.action,
        input.targetType,
        input.targetId,
        JSON.stringify({ workspaceId: input.workspaceId, ...(input.meta || {}) }),
      ]
    );
  });
}

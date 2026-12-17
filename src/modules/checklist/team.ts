import type { Knex } from 'knex';

/**
 * Team structure: an USTA linked to a MASTER (by RAHBAR/ADMIN) is supervised by
 * that master only — other masters cannot decide their STOP checkpoints.
 *
 * The link binds only while the linked master can actually act (ACTIVE, not
 * deleted, still a MASTER of the job's branch); otherwise the STOP would be stuck
 * forever, so null is returned and any branch master may decide (four-eyes still
 * applies). Shared by the decision guard and the checklist view so the UI hides
 * the buttons exactly when the server would refuse.
 */
export async function activeTeamMasterId(
  conn: Knex | Knex.Transaction,
  submitterId: number,
  branchId: number,
): Promise<number | null> {
  const linked = await conn('users as u')
    .select('m.id as master_id')
    .join('users as m', 'm.id', 'u.master_id')
    .join('roles as r', 'r.id', 'm.role_id')
    .where('u.id', submitterId)
    .where('m.status', 'ACTIVE')
    .whereNull('m.deleted_at')
    .where('r.code', 'MASTER')
    .where('m.branch_id', branchId)
    .first();
  return linked ? Number(linked.master_id) : null;
}

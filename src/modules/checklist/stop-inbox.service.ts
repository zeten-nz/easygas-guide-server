import { db } from '../../config/database';
import { jobsBranchScope } from '../../rbac/permissions';
import type { AuthUser } from '../../types/auth';
import { activeTeamMasterId } from './team';

export interface PendingStopItem {
  jobId: number;
  jobStepId: number;
  stepName: string;
  stepOrder: number;
  vehicle: { make: string | null; model: string | null; plateNumber: string | null };
  submittedByName: string;
  submittedAt: Date;
  attempt: number;
  measurements: { name: string; unit: string; kind: string; value: number | null; valueText: string | null; withinRange: boolean | null }[];
  photoIds: number[];
}

/**
 * The Master's approval inbox: PENDING STOP checkpoints this actor may decide
 * RIGHT NOW — same rules as approve/reject (branch scope, never their own work,
 * and a linked USTA's STOP only for that USTA's master). Oldest first.
 */
export async function listPendingStops(actor: AuthUser): Promise<PendingStopItem[]> {
  const scope = jobsBranchScope(actor);
  const rows = await db('stop_approvals as sa')
    .join('job_steps as js', 'js.id', 'sa.job_step_id')
    .join('checklist_steps as cs', 'cs.id', 'js.step_id')
    .join('jobs as j', 'j.id', 'sa.job_id')
    .leftJoin('vehicles as v', 'v.id', 'j.vehicle_id')
    .join('users as s', 's.id', 'sa.submitted_by')
    .where('sa.status', 'PENDING')
    .where('js.status', 'WAITING_APPROVAL')
    .whereNot('sa.submitted_by', actor.id)
    .where((w) => w.whereNull('js.completed_by').orWhereNot('js.completed_by', actor.id))
    .modify((q) => {
      if (scope !== null) q.where('j.branch_id', scope);
    })
    .orderBy('sa.submitted_at', 'asc')
    .limit(50)
    .select(
      'sa.job_id',
      'sa.job_step_id',
      'sa.submitted_by',
      'sa.submitted_at',
      'sa.attempt',
      'j.branch_id',
      'cs.name as step_name',
      'cs.sort_order',
      'v.make',
      'v.model',
      'v.plate_number',
      's.first_name',
      's.last_name',
    );

  const items: PendingStopItem[] = [];
  for (const r of rows) {
    const team = await activeTeamMasterId(db, r.submitted_by, r.branch_id);
    if (team !== null && team !== actor.id) continue;

    const measurements = await db('step_measurements as sm')
      .join('checklist_step_measurements as m', 'm.id', 'sm.measurement_id')
      .where({ 'sm.job_step_id': r.job_step_id, 'sm.attempt': r.attempt })
      .orderBy('m.id')
      .select('m.name', 'm.unit', 'm.kind', 'sm.value', 'sm.value_text', 'sm.is_within_range');
    const photos = await db('job_photos')
      .where({ job_step_id: r.job_step_id, attempt: r.attempt, status: 'READY' })
      .orderBy('id')
      .limit(4)
      .pluck('id');

    items.push({
      jobId: r.job_id,
      jobStepId: r.job_step_id,
      stepName: r.step_name,
      stepOrder: r.sort_order,
      vehicle: { make: r.make ?? null, model: r.model ?? null, plateNumber: r.plate_number ?? null },
      submittedByName: `${r.first_name} ${r.last_name}`.trim(),
      submittedAt: r.submitted_at,
      attempt: r.attempt,
      measurements: measurements.map((m) => ({
        name: m.name,
        unit: m.unit,
        kind: m.kind ?? 'NUMBER',
        value: m.value === null ? null : Number(m.value),
        valueText: m.value_text ?? null,
        withinRange: m.is_within_range === null ? null : Boolean(m.is_within_range),
      })),
      photoIds: photos.map(Number),
    });
  }
  return items;
}

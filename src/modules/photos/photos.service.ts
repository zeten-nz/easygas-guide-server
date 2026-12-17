import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import { db } from '../../config/database';
import { ApiError } from '../../utils/errors';
import { logAudit } from '../audit/audit.service';
import { logger } from '../../utils/logger';
import { jobsBranchScope } from '../../rbac/permissions';
import { isWorkable } from '../jobs/job-cycle';
import { canExecuteJob } from '../jobs/assignment.service';
import { getStorageProvider } from '../../storage';
import { StorageError } from '../../storage/storage.provider';
import { inspectImage, type ImageMime } from '../../utils/image';
import type { AuthUser } from '../../types/auth';

interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB (§34 upload size limits)
export const MAX_PHOTOS_PER_ATTEMPT = 10;

/**
 * Content sniffing — kept for backward compatibility with the signature flow
 * and existing tests. Prefer inspectImage() which also bounds dimensions.
 */
export function detectImageType(buffer: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const info = inspectImage(buffer);
  return 'mime' in info ? info.mime : null;
}

const EXT_BY_MIME: Record<ImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

async function loadScopedJob(actor: AuthUser, jobId: number) {
  const scope = jobsBranchScope(actor);
  const job = await db('jobs').where({ id: jobId }).first();
  if (!job || (scope !== null && job.branch_id !== scope)) {
    throw ApiError.notFound('Ish topilmadi');
  }
  return job;
}

export interface PhotoDetail {
  id: number;
  attempt: number;
  /** Named photo slot this evidence satisfies (null for unnamed evidence). */
  slotId: number | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: Date;
}

/** Maps a low-level image inspection error to the client-facing ApiError. */
function assertImage(buffer: Buffer): { mime: ImageMime } {
  if (buffer.length > MAX_PHOTO_BYTES) {
    throw new ApiError(422, 'FILE_TOO_LARGE', 'Fayl juda katta (maksimum 10 MB)');
  }
  const info = inspectImage(buffer);
  if ('error' in info) {
    if (info.error === 'IMAGE_TOO_LARGE') {
      throw new ApiError(422, 'IMAGE_TOO_LARGE', "Rasm o'lchami juda katta (piksel chegarasidan oshib ketdi)");
    }
    throw new ApiError(422, 'INVALID_FILE_TYPE', 'Faqat JPEG, PNG yoki WebP rasm fayllari qabul qilinadi');
  }
  return { mime: info.mime };
}

/**
 * Phase 10B safe evidence upload — a two-transaction state machine with the
 * storage write BETWEEN the transactions (a DB transaction can never span
 * object storage):
 *
 *   TX1: lock JOB then step (job-first — the canonical order used across the
 *        codebase), re-validate workable state / step PENDING / attempt / count
 *        limit, INSERT the row as PENDING, audit PHOTO_UPLOAD_STARTED.
 *   PUT: write the object, then stat() it and verify the stored size.
 *   TX2: lock JOB then step again (same job-first order), re-validate the SAME
 *        attempt still PENDING, then flip PENDING→READY (+ready_at) and audit
 *        PHOTO_UPLOAD_READY.
 *
 * Both transactions acquire locks in the SAME order — jobs → job_steps → the
 * photo row — and audit (audit_chain_heads) is always last, so concurrent uploads
 * can never form a lock cycle. (An earlier version locked job_steps first in TX1
 * and only took the jobs lock implicitly via the INSERT's FK, the opposite of
 * TX2's jobs→job_steps, which deadlocked under concurrency.)
 *
 * Invariants:
 *  - The completion gate counts only READY rows, so a crash between TX1 and TX2
 *    leaves a PENDING row that never counts as evidence (reconciliation cleans
 *    it). No row becomes READY before its object is written and size-verified;
 *    an object can still be lost or altered externally AFTER it is READY, which
 *    is why completion re-checks existence+size (assertReadyEvidenceObjects) and
 *    reconciliation re-verifies periodically.
 *  - A storage failure marks the row FAILED (no valid evidence) and rethrows.
 *  - If the workflow moved on (cancel/complete/reopen/new attempt) before TX2,
 *    the row is marked FAILED(SUPERSEDED) and the just-written object deleted —
 *    attempt-1 evidence can never satisfy attempt 2.
 */
export async function uploadStepPhoto(
  actor: AuthUser,
  jobId: number,
  jobStepId: number,
  file: { buffer: Buffer; originalname: string },
  meta: RequestMeta,
  slotId: number | null = null,
): Promise<PhotoDetail> {
  const job = await loadScopedJob(actor, jobId);
  if (!isWorkable(job)) {
    throw ApiError.conflict("Foto yuklash uchun ish ish jarayonida bo'lishi kerak", 'JOB_NOT_IN_PROGRESS');
  }

  const { mime } = assertImage(file.buffer);
  const hash = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const storageKey = `photos/${jobId}/${jobStepId}/${crypto.randomUUID()}.${EXT_BY_MIME[mime]}`;
  const size = file.buffer.length;

  // ---- TX1: register PENDING under the job+step lock (JOB FIRST) ----
  const registered = await db.transaction(async (trx) => {
    // Lock the JOB row FIRST — the canonical job→step order used everywhere else
    // (completion, checklist, stop). Previously TX1 locked job_steps first and
    // only acquired the jobs lock implicitly (and later) via the job_photos
    // INSERT's foreign key (S on jobs). That is the OPPOSITE order from TX2
    // (jobs→job_steps), so two concurrent uploads deadlocked: TX1 held X job_steps
    // and waited S jobs while TX2 held X jobs and waited X job_steps. Locking the
    // job first makes both paths job→step and removes the cycle. Re-validate the
    // job is workable UNDER the lock (not only via the pre-transaction read).
    const jobRow = await trx('jobs').where({ id: jobId }).forUpdate().first();
    if (!jobRow || !isWorkable(jobRow)) {
      throw ApiError.conflict("Foto yuklash uchun ish ish jarayonida bo'lishi kerak", 'JOB_NOT_IN_PROGRESS');
    }
    // Same gate as complete/edit/remove: an upload can REPLACE a slot's photo
    // (the old file is deleted), so only the job's executor may upload.
    if (!canExecuteJob(actor, jobRow)) {
      throw ApiError.forbidden('Bu ish sizga biriktirilmagan');
    }

    const checklist = await trx('job_checklists').where({ job_id: jobId }).first();
    if (!checklist) throw ApiError.notFound('Bu ishga checklist biriktirilmagan');

    const jobStep = await trx('job_steps')
      .where({ id: jobStepId, job_checklist_id: checklist.id })
      .forUpdate()
      .first();
    if (!jobStep) throw ApiError.notFound('Bosqich topilmadi');
    if (jobStep.status !== 'PENDING') {
      throw ApiError.conflict("Yuborilgan/yakunlangan bosqichga foto qo'shib bo'lmaydi", 'STEP_NOT_PENDING');
    }
    const attempt = jobStep.attempt as number;

    // Named photo slots: a step that defines slots only accepts photos bound
    // to one of ITS slots, so every requirement is satisfied by the shot it names.
    const stepSlotIds = (await trx('checklist_step_photo_slots')
      .where({ step_id: jobStep.step_id })
      .pluck('id')) as number[];
    if (stepSlotIds.length > 0 && slotId === null) {
      throw new ApiError(422, 'PHOTO_SLOT_REQUIRED', 'Rasm qaysi talab uchun ekanini tanlang');
    }
    if (slotId !== null && !stepSlotIds.includes(slotId)) {
      throw ApiError.badRequest("Noto'g'ri foto talabi", 'INVALID_PHOTO_SLOT');
    }

    // Only READY (or in-flight PENDING) rows of THIS attempt count toward the limit.
    // A photo for an already-covered slot REPLACES that slot's photo, so the
    // photo being replaced does not count against the limit.
    const [{ c: existing }] = (await trx('job_photos')
      .where({ job_step_id: jobStepId, attempt })
      .whereIn('status', ['PENDING', 'READY'])
      .modify((q) => {
        if (slotId !== null) q.whereNot((w) => w.where({ status: 'READY', slot_id: slotId }));
      })
      .count({ c: '*' })) as [{ c: number | string }];
    if (Number(existing) >= MAX_PHOTOS_PER_ATTEMPT) {
      throw ApiError.conflict(`Bir urinish uchun ko'pi bilan ${MAX_PHOTOS_PER_ATTEMPT} ta rasm yuklash mumkin`, 'PHOTO_LIMIT');
    }

    const [newId] = await trx('job_photos').insert({
      job_id: jobId,
      job_step_id: jobStepId,
      attempt,
      slot_id: slotId,
      status: 'PENDING',
      storage_key: storageKey,
      original_name: file.originalname.slice(0, 255),
      mime_type: mime,
      content_type: mime,
      size_bytes: size,
      hash,
      created_by: actor.id,
    });

    await logAudit(
      {
        userId: actor.id,
        action: 'PHOTO_UPLOAD_STARTED',
        entityType: 'job_photo',
        entityId: newId,
        newValue: { jobId, jobStepId, attempt, mime, sizeBytes: size, ...(slotId !== null ? { slotId } : {}) },
        ...meta,
      },
      trx,
    );

    return { id: newId as number, attempt };
  });

  // ---- STORAGE PUT + verify (outside any transaction) ----
  try {
    const stat = await getStorageProvider().put(storageKey, file.buffer, { contentType: mime, sha256: hash });
    if (stat.size !== size) {
      throw new StorageError('IO', `Stored size ${stat.size} != expected ${size}`);
    }
  } catch (err) {
    await markPhotoFailed(registered.id, err instanceof StorageError ? `STORAGE_${err.kind}` : 'STORAGE_WRITE', actor, meta);
    logger.error({ err, photoId: registered.id }, 'Photo storage write failed');
    throw new ApiError(502, 'STORAGE_UNAVAILABLE', "Faylni saqlashda xatolik — qayta urinib ko'ring");
  }

  // ---- TX2: finalize READY (or supersede if the workflow moved on) ----
  const finalized = await db.transaction(async (trx) => {
    // Same job-first order as TX1 (jobs → job_steps → the photo row) so the two
    // transactions can never form a lock cycle. Re-validate job state, step,
    // attempt and the PENDING photo row all under these locks.
    const jobRow = await trx('jobs').where({ id: jobId }).forUpdate().first();
    const jobStep = await trx('job_steps').where({ id: jobStepId }).forUpdate().first();
    const row = await trx('job_photos').where({ id: registered.id }).forUpdate().first();
    if (!row || row.status !== 'PENDING') {
      return { ok: false as const };
    }
    const stillValid =
      jobRow && isWorkable(jobRow) && jobStep && jobStep.status === 'PENDING' && jobStep.attempt === registered.attempt;

    if (!stillValid) {
      await trx('job_photos')
        .where({ id: registered.id })
        .update({ status: 'FAILED', failed_at: trx.fn.now(), failure_reason: 'SUPERSEDED' });
      await logAudit(
        {
          userId: actor.id,
          action: 'PHOTO_UPLOAD_FAILED',
          entityType: 'job_photo',
          entityId: registered.id,
          newValue: { jobId, jobStepId, reason: 'SUPERSEDED' },
          ...meta,
        },
        trx,
      );
      return { ok: false as const };
    }

    await trx('job_photos').where({ id: registered.id }).update({ status: 'READY', ready_at: trx.fn.now() });

    // Slot replacement: the slot's previous photo of this attempt is removed so
    // it does not keep occupying storage; its object is deleted after commit.
    const replaced = slotId === null
      ? []
      : ((await trx('job_photos')
          .where({ job_step_id: jobStepId, attempt: registered.attempt, slot_id: slotId, status: 'READY' })
          .whereNot({ id: registered.id })
          .forUpdate()
          .select('id', 'storage_key')) as { id: number; storage_key: string }[]);
    for (const old of replaced) {
      await trx('job_photos')
        .where({ id: old.id })
        .update({ status: 'REMOVED', failed_at: trx.fn.now(), failure_reason: 'REPLACED' });
      await logAudit(
        {
          userId: actor.id,
          action: 'PHOTO_REPLACED',
          entityType: 'job_photo',
          entityId: old.id,
          newValue: { jobId, jobStepId, slotId, replacedBy: registered.id },
          ...meta,
        },
        trx,
      );
    }

    await logAudit(
      {
        userId: actor.id,
        action: 'PHOTO_UPLOAD_READY',
        entityType: 'job_photo',
        entityId: registered.id,
        newValue: { jobId, jobStepId, attempt: registered.attempt, sizeBytes: size, hash },
        ...meta,
      },
      trx,
    );
    return { ok: true as const, replacedKeys: replaced.map((r) => r.storage_key) };
  });

  if (finalized.ok) {
    for (const key of finalized.replacedKeys) {
      await getStorageProvider()
        .delete(key)
        .catch((err) => logger.warn({ err, storageKey: key }, 'Replaced photo object delete failed (reconciliation will catch it)'));
    }
  }

  if (!finalized.ok) {
    // The workflow moved on: the object we wrote is not referenced by valid
    // evidence, so it is safe to remove (best-effort; failure is logged only).
    await getStorageProvider()
      .delete(storageKey)
      .catch((err) => logger.warn({ err, storageKey }, 'Orphan photo object delete failed (reconciliation will catch it)'));
    throw ApiError.conflict('Bosqich holati o\'zgardi — rasm qabul qilinmadi', 'STEP_STATE_CHANGED');
  }

  const detail = await db('job_photos')
    .select('job_photos.*', 'users.first_name', 'users.last_name')
    .join('users', 'users.id', 'job_photos.created_by')
    .where('job_photos.id', registered.id)
    .first();
  return {
    id: detail.id,
    attempt: detail.attempt,
    slotId: detail.slot_id ?? null,
    originalName: detail.original_name,
    mimeType: detail.mime_type,
    sizeBytes: detail.size_bytes,
    uploadedByName: `${detail.first_name} ${detail.last_name}`,
    createdAt: detail.created_at,
  };
}

async function markPhotoFailed(id: number, reason: string, actor: AuthUser, meta: RequestMeta): Promise<void> {
  await db.transaction(async (trx) => {
    const row = await trx('job_photos').where({ id }).forUpdate().first();
    if (!row || row.status !== 'PENDING') return;
    await trx('job_photos')
      .where({ id })
      .update({ status: 'FAILED', failed_at: trx.fn.now(), failure_reason: reason.slice(0, 60) });
    await logAudit(
      {
        userId: actor.id,
        action: 'PHOTO_UPLOAD_FAILED',
        entityType: 'job_photo',
        entityId: id,
        newValue: { reason: reason.slice(0, 60) },
        ...meta,
      },
      trx,
    );
  });
}

/** Lists READY photos (the only ones that are real evidence). */
export async function listStepPhotos(actor: AuthUser, jobId: number, jobStepId: number): Promise<PhotoDetail[]> {
  await loadScopedJob(actor, jobId);
  const rows = await db('job_photos')
    .select('job_photos.*', 'users.first_name', 'users.last_name')
    .join('users', 'users.id', 'job_photos.created_by')
    .where({ 'job_photos.job_id': jobId, 'job_photos.job_step_id': jobStepId, 'job_photos.status': 'READY' })
    .orderBy('job_photos.id');
  return rows.map((row: Record<string, any>) => ({
    id: row.id,
    attempt: row.attempt,
    slotId: row.slot_id ?? null,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    uploadedByName: `${row.first_name} ${row.last_name}`,
    createdAt: row.created_at,
  }));
}

/** Streams a READY photo's bytes — same job authorization as any job read. */
export async function getPhotoStream(
  actor: AuthUser,
  jobId: number,
  jobStepId: number,
  photoId: number,
): Promise<{ stream: Readable; mimeType: string; sizeBytes: number }> {
  await loadScopedJob(actor, jobId);
  const photo = await db('job_photos')
    .where({ id: photoId, job_id: jobId, job_step_id: jobStepId, status: 'READY' })
    .first();
  if (!photo) throw ApiError.notFound('Rasm topilmadi');
  try {
    const stream = await getStorageProvider().getStream(photo.storage_key);
    return { stream, mimeType: photo.mime_type, sizeBytes: photo.size_bytes };
  } catch (err) {
    if (err instanceof StorageError && err.kind === 'NOT_FOUND') {
      throw ApiError.notFound('Rasm topilmadi');
    }
    throw err;
  }
}

/**
 * Remove a photo while its step is still being worked on (or edited): the
 * row becomes REMOVED and the stored object is deleted, so a wrong shot never
 * keeps occupying storage. Done/submitted steps stay untouchable.
 */
export async function removeStepPhoto(
  actor: AuthUser,
  jobId: number,
  jobStepId: number,
  photoId: number,
  meta: RequestMeta,
): Promise<void> {
  await loadScopedJob(actor, jobId);

  const storageKey = await db.transaction(async (trx) => {
    const job = await trx('jobs').where({ id: jobId }).forUpdate().first();
    if (!job || !isWorkable(job)) {
      throw ApiError.conflict("Rasmni o'chirish uchun ish ish jarayonida bo'lishi kerak", 'JOB_NOT_IN_PROGRESS');
    }
    if (!canExecuteJob(actor, job)) {
      throw ApiError.forbidden('Bu ish sizga biriktirilmagan');
    }
    const checklist = await trx('job_checklists').where({ job_id: jobId }).first();
    const jobStep = checklist
      ? await trx('job_steps').where({ id: jobStepId, job_checklist_id: checklist.id }).forUpdate().first()
      : undefined;
    if (!jobStep) throw ApiError.notFound('Bosqich topilmadi');
    if (jobStep.status !== 'PENDING') {
      throw ApiError.conflict("Yuborilgan/yakunlangan bosqich rasmini o'chirib bo'lmaydi", 'STEP_NOT_PENDING');
    }
    const photo = await trx('job_photos')
      .where({ id: photoId, job_step_id: jobStepId, attempt: jobStep.attempt, status: 'READY' })
      .forUpdate()
      .first();
    if (!photo) throw ApiError.notFound('Rasm topilmadi');

    await trx('job_photos')
      .where({ id: photo.id })
      .update({ status: 'REMOVED', failed_at: trx.fn.now(), failure_reason: 'REMOVED_BY_USER' });
    await logAudit(
      {
        userId: actor.id,
        action: 'PHOTO_REMOVED',
        entityType: 'job_photo',
        entityId: photo.id,
        oldValue: { status: 'READY' },
        newValue: { jobId, jobStepId, slotId: photo.slot_id ?? null },
        ...meta,
      },
      trx,
    );
    return photo.storage_key as string;
  });

  await getStorageProvider()
    .delete(storageKey)
    .catch((err) => logger.warn({ err, storageKey }, 'Removed photo object delete failed (reconciliation will catch it)'));
}

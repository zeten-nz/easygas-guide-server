import { Router } from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { requireAuth } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/permission.middleware';
import { validate } from '../../middleware/validate.middleware';
import { requestMeta } from '../audit/audit.service';
import {
  cancelJobSchema,
  createJobSchema,
  installationSchema,
  jobIdParamsSchema,
  listJobsQuerySchema,
} from './jobs.validators';
import { z } from 'zod';
import * as service from './jobs.service';
import * as completionService from './completion.service';
import * as assignmentService from './assignment.service';
import * as jobEvidence from '../photos/job-evidence.service';
import { ApiError } from '../../utils/errors';
import type { ListJobsQuery } from './jobs.validators';

const signatureUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

/**
 * Jobs are NOT generic CRUD:
 * - no generic PATCH (core identity is immutable; status moves only through
 *   the explicit transition endpoints below),
 * - no DELETE (service history is permanent).
 */
export const jobsRouter = Router();

jobsRouter.use(requireAuth);

jobsRouter.get(
  '/',
  requirePermission('jobs.view'),
  validate({ query: listJobsQuerySchema }),
  async (req: Request, res: Response) => {
    const result = await service.listJobs(req.user!, req.query as unknown as ListJobsQuery);
    res.json(result);
  },
);

// Phase 10D "my assigned jobs" — MUST be declared before '/:id' so 'mine' is
// not captured as an id param.
jobsRouter.get('/mine', requirePermission('jobs.view'), async (req: Request, res: Response) => {
  const page = req.query.page ? Number(req.query.page) : undefined;
  const pageSize = req.query.pageSize ? Number(req.query.pageSize) : undefined;
  res.json(await assignmentService.listMyJobs(req.user!, { page, pageSize }));
});

// Phase 11C — responsible technicians (with jobs in scope) for the completed-job
// list filter. Bounded + searchable; branch-scoped; declared before '/:id'.
const techQuery = z.object({
  search: z.string().trim().max(100).optional(),
  id: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
jobsRouter.get('/technicians', requirePermission('jobs.view'), validate({ query: techQuery }), async (req: Request, res: Response) => {
  const q = req.query as unknown as { search?: string; id?: number; limit?: number };
  res.json(await assignmentService.listResponsibleTechnicians(req.user!, q));
});

jobsRouter.get(
  '/:id',
  requirePermission('jobs.view'),
  validate({ params: jobIdParamsSchema }),
  async (req: Request, res: Response) => {
    const job = await service.getJob(req.user!, Number(req.params.id));
    res.json({ job });
  },
);

// Phase 10D assignment / responsibility.
const assignBody = z.object({ technicianId: z.coerce.number().int().positive(), reason: z.string().trim().max(500).optional() });
const unassignBody = z.object({ reason: z.string().trim().max(500).optional() });

jobsRouter.get('/:id/assignment', requirePermission('jobs.view'), validate({ params: jobIdParamsSchema }), async (req: Request, res: Response) => {
  res.json({ history: await assignmentService.getAssignmentHistory(req.user!, Number(req.params.id)) });
});

jobsRouter.get('/:id/assignment/candidates', requirePermission('jobs.assign'), validate({ params: jobIdParamsSchema }), async (req: Request, res: Response) => {
  res.json({ candidates: await assignmentService.listCandidates(req.user!, Number(req.params.id)) });
});

jobsRouter.post('/:id/assign', requirePermission('jobs.assign'), validate({ params: jobIdParamsSchema, body: assignBody }), async (req: Request, res: Response) => {
  await assignmentService.reassign(req.user!, Number(req.params.id), req.body.technicianId, req.body.reason, requestMeta(req));
  res.json({ message: 'Texnik biriktirildi' });
});

jobsRouter.post('/:id/unassign', requirePermission('jobs.assign'), validate({ params: jobIdParamsSchema, body: unassignBody }), async (req: Request, res: Response) => {
  await assignmentService.unassign(req.user!, Number(req.params.id), req.body.reason, requestMeta(req));
  res.json({ message: 'Biriktiruv bekor qilindi' });
});

jobsRouter.post(
  '/',
  requirePermission('jobs.create'),
  validate({ body: createJobSchema }),
  async (req: Request, res: Response) => {
    const job = await service.createJob(req.user!, req.body, requestMeta(req));
    res.status(201).json({ job });
  },
);

jobsRouter.post(
  '/:id/start',
  requirePermission('jobs.create'),
  validate({ params: jobIdParamsSchema }),
  async (req: Request, res: Response) => {
    const job = await service.startJob(req.user!, Number(req.params.id), requestMeta(req));
    res.json({ job, message: 'Ish boshlandi' });
  },
);

/**
 * Dedicated §13 installation endpoint — NOT a generic job PATCH: only the
 * installation fields are writable, and only while DRAFT/IN_PROGRESS.
 */
jobsRouter.patch(
  '/:id/installation',
  requirePermission('jobs.create'),
  validate({ params: jobIdParamsSchema, body: installationSchema }),
  async (req: Request, res: Response) => {
    const job = await service.updateInstallation(req.user!, Number(req.params.id), req.body, requestMeta(req));
    res.json({ job, message: "O'rnatish ma'lumotlari saqlandi" });
  },
);

/**
 * §22–23 completion flow. Explicit endpoints only — status, actors and
 * timestamps are always server-derived; the completion gate runs inside the
 * close transaction and cannot be bypassed by any client-sent flags.
 */
jobsRouter.get(
  '/:id/completion',
  requirePermission('jobs.view'),
  validate({ params: jobIdParamsSchema }),
  async (req: Request, res: Response) => {
    const jobId = Number(req.params.id);
    const job = await service.getJob(req.user!, jobId); // branch scope (404)
    const readiness = await completionService.validateJobCompletion(jobId);
    const signature = await completionService.getSignature(req.user!, jobId);
    res.json({ readiness, signature, jobStatus: job.status });
  },
);

jobsRouter.post(
  '/:id/signature',
  requirePermission('checklist.execute'),
  validate({ params: jobIdParamsSchema }),
  signatureUpload.single('signature'),
  async (req: Request, res: Response) => {
    if (!req.file) {
      throw new ApiError(422, 'NO_FILE', "Imzo fayli yuborilmadi ('signature' maydoni)");
    }
    // Phase 10D: the client may submit the summary digest it displayed; the
    // server recomputes the authoritative digest and rejects a stale one.
    const submittedDigest = typeof req.body?.summaryDigest === 'string' ? req.body.summaryDigest : undefined;
    const signature = await completionService.saveSignature(
      req.user!,
      Number(req.params.id),
      { buffer: req.file.buffer },
      requestMeta(req),
      submittedDigest,
    );
    // The signature is the job's last act: with closeAfter=true (the app always
    // sends it) the job closes right here when everything else is done
    // (null = still open, readiness says what is left).
    const closeAfter = req.body?.closeAfter === 'true' || req.body?.closeAfter === true;
    const closedAs = closeAfter
      ? await completionService.closeAfterSignature(req.user!, Number(req.params.id), requestMeta(req))
      : null;
    res.status(201).json({ signature, closedAs, message: 'Mijoz imzosi saqlandi' });
  },
);

// Phase 10D §23: the server-built signable completion summary + its canonical
// digest (the customer sees the human-readable summary and signs THIS digest).
jobsRouter.get('/:id/signable-summary', requirePermission('jobs.view'), validate({ params: jobIdParamsSchema }), async (req: Request, res: Response) => {
  const jobId = Number(req.params.id);
  await service.getJob(req.user!, jobId); // branch scope (404)
  const summary = await completionService.getSignableSummary(jobId);
  if (!summary) throw new ApiError(404, 'NOT_FOUND', 'Ish topilmadi');
  res.json(summary);
});

// Phase 10D: the stored immutable completion snapshot for a cycle (history view).
jobsRouter.get('/:id/completion-snapshot', requirePermission('jobs.view'), validate({ params: jobIdParamsSchema }), async (req: Request, res: Response) => {
  const jobId = Number(req.params.id);
  await service.getJob(req.user!, jobId); // branch scope (404)
  const cycle = req.query.cycle ? Number(req.query.cycle) : undefined;
  const snapshot = await completionService.getCompletionSnapshotFor(jobId, cycle);
  if (!snapshot) throw new ApiError(404, 'NOT_FOUND', 'Snapshot topilmadi');
  res.json(snapshot);
});

// Phase 11C: job-level photo-evidence listing for completed-job review. Truthful
// per-photo provenance (cycle derived only from snapshots, status, attempt,
// uploader-vs-assigned), bounded pagination. Downloads still go through the
// existing READY-only step file endpoint — this adds no bypass. (jobs.view;
// branch-scoped 404 inside the service.)
const jobPhotosQuery = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cycle: z.coerce.number().int().positive().optional(),
  jobStepId: z.coerce.number().int().positive().optional(),
});
jobsRouter.get('/:id/photos', requirePermission('jobs.view'), validate({ params: jobIdParamsSchema, query: jobPhotosQuery }), async (req: Request, res: Response) => {
  const q = req.query as unknown as { page: number; limit: number; cycle?: number; jobStepId?: number };
  res.json(await jobEvidence.listJobPhotos(req.user!, Number(req.params.id), q));
});

jobsRouter.get(
  '/:id/signature/file',
  requirePermission('jobs.view'),
  validate({ params: jobIdParamsSchema }),
  async (req: Request, res: Response) => {
    const { stream, mimeType, sizeBytes } = await completionService.getSignatureStream(req.user!, Number(req.params.id));
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(sizeBytes));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="signature-${req.params.id}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Imzo topilmadi' } });
      else res.destroy();
    });
    stream.pipe(res);
  },
);

jobsRouter.post(
  '/:id/complete',
  requirePermission('jobs.close'),
  validate({ params: jobIdParamsSchema }),
  async (req: Request, res: Response) => {
    const jobId = Number(req.params.id);
    await completionService.closeJob(req.user!, jobId, requestMeta(req));
    const job = await service.getJob(req.user!, jobId);
    res.json({ job, message: 'Ish muvaffaqiyatli yakunlandi' });
  },
);

/** §24: COMPLETED → REOPENED with a mandatory persisted reason (SIFAT/ADMIN). */
jobsRouter.post(
  '/:id/reopen',
  requirePermission('jobs.reopen'),
  validate({ params: jobIdParamsSchema, body: cancelJobSchema }),
  async (req: Request, res: Response) => {
    const jobId = Number(req.params.id);
    await completionService.reopenJob(req.user!, jobId, req.body.reason, requestMeta(req));
    const job = await service.getJob(req.user!, jobId);
    res.json({ job, message: 'Ish qayta ochildi — tuzatish jarayoni boshlandi' });
  },
);

jobsRouter.post(
  '/:id/cancel',
  requirePermission('jobs.create'),
  validate({ params: jobIdParamsSchema, body: cancelJobSchema }),
  async (req: Request, res: Response) => {
    const job = await service.cancelJob(req.user!, Number(req.params.id), req.body.reason, requestMeta(req));
    res.json({ job, message: 'Ish bekor qilindi' });
  },
);

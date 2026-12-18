import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireAuth } from '../../middleware/auth.middleware';
import { requirePermission } from '../../middleware/permission.middleware';
import { listPendingStops } from './stop-inbox.service';

/** GET /stops/pending — the Master's approval inbox (STOPs this actor may decide now). */
export const stopsInboxRouter = Router();

stopsInboxRouter.use(requireAuth);

stopsInboxRouter.get('/pending', requirePermission('stops.approve'), async (req: Request, res: Response) => {
  const stops = await listPendingStops(req.user!);
  res.json({ stops, total: stops.length });
});

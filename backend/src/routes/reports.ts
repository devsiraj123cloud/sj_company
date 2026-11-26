import { Router } from 'express';
import { z } from 'zod';
import reportService from '../services/reportService';
import { asyncHandler } from '../utils/asyncHandler';
import { validateBody } from '../middleware/validate';
import { authenticateJwt, AuthRequest } from '../middleware/auth';

const router = Router();

const createReportSchema = z.object({
  driverId: z.string().min(1),
  vehicleId: z.string().min(1),
  reportDate: z.string().min(1),
  startingKm: z.number().optional().nullable(),
  endingKm: z.number().optional().nullable(),
  distanceKm: z.number().optional().nullable(),
  startingTime: z.string().optional().nullable(),
  endingTime: z.string().optional().nullable(),
  adminNotes: z.string().optional().nullable(),
  requiresReview: z.boolean().optional(),
});

const correctReportSchema = z.object({
  startingKm: z.number().optional(),
  endingKm: z.number().optional(),
  distanceKm: z.number().optional(),
  startingTime: z.string().optional(),
  endingTime: z.string().optional(),
  vehicleId: z.string().optional(),
  adminNotes: z.string().optional(),
});

router.use(authenticateJwt);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { date, driverId, vehicleId, status, requiresReview, page, limit } = req.query as any;
    const result = await reportService.getReports({
      date,
      driverId,
      vehicleId,
      status,
      requiresReview: requiresReview === 'true' ? true : requiresReview === 'false' ? false : undefined,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 20,
    });
    res.json(result);
  })
);

router.get(
  '/review',
  asyncHandler(async (_req, res) => {
    const reviews = await reportService.getPendingReviews();
    res.json(reviews);
  })
);

router.post(
  '/',
  validateBody(createReportSchema),
  asyncHandler(async (req, res) => {
    const report = await reportService.createReport(req.body);
    res.status(201).json(report);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const report = await reportService.getReportById(req.params.id);
    res.json(report);
  })
);

router.put(
  '/:id/approve',
  asyncHandler(async (req: AuthRequest, res) => {
    const report = await reportService.approveReport(req.params.id, req.user!.id);
    res.json(report);
  })
);

router.put(
  '/:id/reject',
  validateBody(z.object({ reason: z.string().min(1, 'Rejection reason is required') })),
  asyncHandler(async (req: AuthRequest, res) => {
    const report = await reportService.rejectReport(req.params.id, req.user!.id, req.body.reason);
    res.json(report);
  })
);

router.put(
  '/:id/correct',
  validateBody(correctReportSchema),
  asyncHandler(async (req: AuthRequest, res) => {
    const report = await reportService.correctReport(req.params.id, {
      ...req.body,
      reviewedBy: req.user!.id,
    });
    res.json(report);
  })
);

export default router;

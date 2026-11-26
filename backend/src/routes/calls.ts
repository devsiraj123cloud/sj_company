import { Router } from 'express';
import { z } from 'zod';
import prisma from '../config/database';
import {
  initiateCall,
  handleCallWebhook,
  getTodayCallSummary,
  cancelPendingRetries,
} from '../services/callService';
import { asyncHandler } from '../utils/asyncHandler';
import { validateBody } from '../middleware/validate';
import { authenticateJwt } from '../middleware/auth';

const router = Router();

const initiateCallSchema = z.object({
  driverId: z.string().min(1),
  mobileNumber: z.string().min(10),
  reportDate: z.string().min(1), // YYYY-MM-DD
});

// Plivo webhook callback — public, verified by auth or plivo signature
router.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    await handleCallWebhook(req.body);
    res.status(200).send('<Response></Response>');
  })
);

// Protected routes below
router.use(authenticateJwt);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { date, driverId, status, page, limit } = req.query as any;
    const pageNum = page ? parseInt(page, 10) : 1;
    const limitNum = limit ? parseInt(limit, 10) : 20;
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};
    if (driverId) where.driverId = driverId;
    if (status) where.callStatus = status;
    if (date) {
      const d = new Date(date);
      const startOfDay = new Date(d.setHours(0, 0, 0, 0));
      const endOfDay = new Date(d.setHours(23, 59, 59, 999));
      where.reportDate = { gte: startOfDay, lte: endOfDay };
    }

    const [calls, total] = await Promise.all([
      prisma.callRecord.findMany({
        where,
        skip,
        take: limitNum,
        orderBy: { createdAt: 'desc' },
        include: { driver: true },
      }),
      prisma.callRecord.count({ where }),
    ]);

    res.json({
      calls,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    });
  })
);

router.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    const summary = await getTodayCallSummary();
    res.json(summary);
  })
);

router.post(
  '/initiate',
  validateBody(initiateCallSchema),
  asyncHandler(async (req, res) => {
    const { driverId, mobileNumber, reportDate } = req.body;
    const callRecord = await initiateCall(driverId, mobileNumber, reportDate);
    res.status(201).json(callRecord);
  })
);

router.post(
  '/cancel-retry',
  validateBody(z.object({ driverId: z.string(), reportDate: z.string() })),
  asyncHandler(async (req, res) => {
    const { driverId, reportDate } = req.body;
    cancelPendingRetries(driverId, reportDate);
    res.json({ message: 'Retries cancelled if any were pending' });
  })
);

export default router;

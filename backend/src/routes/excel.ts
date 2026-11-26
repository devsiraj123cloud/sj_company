import { Router } from 'express';
import prisma from '../config/database';
import { syncReportToExcel } from '../services/excelService';
import { asyncHandler } from '../utils/asyncHandler';
import { authenticateJwt } from '../middleware/auth';

const router = Router();

router.use(authenticateJwt);

router.post(
  '/sync/:reportId',
  asyncHandler(async (req, res) => {
    const result = await syncReportToExcel(req.params.reportId);
    res.json(result);
  })
);

router.get(
  '/logs',
  asyncHandler(async (_req, res) => {
    const logs = await prisma.excelSyncLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        report: {
          include: { driver: true, vehicle: true },
        },
      },
    });
    res.json(logs);
  })
);

router.post(
  '/sync-all',
  asyncHandler(async (_req, res) => {
    const approvedReports = await prisma.dailyReport.findMany({
      where: {
        status: 'APPROVED',
        excelSyncLogs: {
          none: { status: 'SUCCESS' },
        },
      },
      take: 20,
    });

    const results = [];
    for (const report of approvedReports) {
      const resSync = await syncReportToExcel(report.id);
      results.push(resSync);
    }

    res.json({
      attempted: approvedReports.length,
      results,
    });
  })
);

export default router;

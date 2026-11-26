import { Router } from 'express';
import multer from 'multer';
import prisma from '../config/database';
import gpsService from '../services/gpsService';
import { asyncHandler } from '../utils/asyncHandler';
import { authenticateJwt, AuthRequest } from '../middleware/auth';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.use(authenticateJwt);

router.post(
  '/import',
  upload.single('file'),
  asyncHandler(async (req: AuthRequest, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No GPS file uploaded' });
    }

    const importedBy = req.user?.name || 'Admin';
    const result = await gpsService.importGpsFile(
      req.file.buffer,
      req.file.originalname,
      importedBy
    );

    res.status(201).json(result);
  })
);

router.get(
  '/imports',
  asyncHandler(async (_req, res) => {
    const imports = await prisma.gpsImport.findMany({
      orderBy: { importedAt: 'desc' },
      include: {
        _count: { select: { gpsRecords: true } },
      },
    });
    res.json(imports);
  })
);

router.get(
  '/compare',
  asyncHandler(async (req, res) => {
    const dateStr = (req.query.date as string) || new Date().toISOString().split('T')[0];
    const comparison = await gpsService.compareWithReports(dateStr);
    res.json(comparison);
  })
);

export default router;

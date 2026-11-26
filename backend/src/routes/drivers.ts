import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import driverService from '../services/driverService';
import { asyncHandler } from '../utils/asyncHandler';
import { validateBody } from '../middleware/validate';
import { authenticateJwt } from '../middleware/auth';
import prisma from '../config/database';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

const createDriverSchema = z.object({
  name: z.string().min(2, 'Name is required'),
  mobileNumber: z.string().min(10, 'Valid 10-digit mobile number required'),
  whatsappNumber: z.string().optional(),
  notes: z.string().optional(),
  assignedVehicleId: z.string().optional(),
});

const updateDriverSchema = z.object({
  name: z.string().min(2).optional(),
  mobileNumber: z.string().min(10).optional(),
  whatsappNumber: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  assignedVehicleId: z.string().optional(),
});

// All driver routes are protected
router.use(authenticateJwt);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { search, status, page, limit } = req.query as any;
    const result = await driverService.getDrivers({
      search,
      status,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 20,
    });
    res.json(result);
  })
);

router.post(
  '/',
  validateBody(createDriverSchema),
  asyncHandler(async (req, res) => {
    const driver = await driverService.createDriver(req.body);
    res.status(201).json(driver);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const driver = await driverService.getDriverById(req.params.id);
    res.json(driver);
  })
);

router.put(
  '/:id',
  validateBody(updateDriverSchema),
  asyncHandler(async (req, res) => {
    const driver = await driverService.updateDriver(req.params.id, req.body);
    res.json(driver);
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const driver = await driverService.deactivateDriver(req.params.id);
    res.json({ message: 'Driver deactivated successfully', driver });
  })
);

router.post(
  '/import',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No Excel file uploaded' });
    }
    const result = await driverService.importFromExcel(req.file.buffer);
    res.json(result);
  })
);

router.post(
  '/:id/assign-vehicle',
  validateBody(z.object({ vehicleId: z.string().min(1) })),
  asyncHandler(async (req, res) => {
    const assignment = await driverService.assignVehicle(req.params.id, req.body.vehicleId);
    res.json(assignment);
  })
);

router.get(
  '/:id/reports',
  asyncHandler(async (req, res) => {
    const reports = await prisma.dailyReport.findMany({
      where: { driverId: req.params.id },
      orderBy: { reportDate: 'desc' },
      include: { vehicle: true },
    });
    res.json(reports);
  })
);

router.get(
  '/:id/calls',
  asyncHandler(async (req, res) => {
    const calls = await prisma.callRecord.findMany({
      where: { driverId: req.params.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json(calls);
  })
);

export default router;

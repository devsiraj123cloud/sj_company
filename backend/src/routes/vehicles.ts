import { Router } from 'express';
import { z } from 'zod';
import vehicleService from '../services/vehicleService';
import { asyncHandler } from '../utils/asyncHandler';
import { validateBody } from '../middleware/validate';
import { authenticateJwt } from '../middleware/auth';
import prisma from '../config/database';

const router = Router();

const createVehicleSchema = z.object({
  registrationNumber: z.string().min(4, 'Registration number is required'),
  make: z.string().min(2, 'Make is required'),
  model: z.string().min(1, 'Model is required'),
  year: z.number().int().min(1990).max(new Date().getFullYear() + 1),
  status: z.enum(['ACTIVE', 'INACTIVE', 'MAINTENANCE']).optional(),
  notes: z.string().optional(),
});

const updateVehicleSchema = z.object({
  make: z.string().min(2).optional(),
  model: z.string().min(1).optional(),
  year: z.number().int().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'MAINTENANCE']).optional(),
  notes: z.string().optional(),
});

router.use(authenticateJwt);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { search, status, page, limit } = req.query as any;
    const result = await vehicleService.getVehicles({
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
  validateBody(createVehicleSchema),
  asyncHandler(async (req, res) => {
    const vehicle = await vehicleService.createVehicle(req.body);
    res.status(201).json(vehicle);
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const vehicle = await vehicleService.getVehicleById(req.params.id);
    res.json(vehicle);
  })
);

router.put(
  '/:id',
  validateBody(updateVehicleSchema),
  asyncHandler(async (req, res) => {
    const vehicle = await vehicleService.updateVehicle(req.params.id, req.body);
    res.json(vehicle);
  })
);

router.get(
  '/:id/reports',
  asyncHandler(async (req, res) => {
    const reports = await prisma.dailyReport.findMany({
      where: { vehicleId: req.params.id },
      orderBy: { reportDate: 'desc' },
      include: { driver: true },
    });
    res.json(reports);
  })
);

export default router;

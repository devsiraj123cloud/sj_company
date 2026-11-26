import { Router } from 'express';
import { z } from 'zod';
import authService from '../services/authService';
import { asyncHandler } from '../utils/asyncHandler';
import { validateBody } from '../middleware/validate';
import { authenticateJwt, AuthRequest } from '../middleware/auth';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Password is required'),
});

router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const result = await authService.login(email, password);
    res.json(result);
  })
);

router.get(
  '/me',
  authenticateJwt,
  asyncHandler(async (req: AuthRequest, res) => {
    const user = await authService.getMe(req.user!.id);
    res.json(user);
  })
);

export default router;
